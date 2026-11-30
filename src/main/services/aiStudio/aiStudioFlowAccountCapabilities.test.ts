import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-flow-caps.db'),
}))

import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AiStudioArtDirectionService } from './AiStudioArtDirectionService'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import type { ReferenceVisualQcEvaluator } from './ReferenceVisualQcService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import type { AntigravityService } from '../antigravity/AntigravityService'
import type { FlowProviderModelOption } from '../../../shared/flowVideo'
import {
  computeProductionCostForecast,
  resolveStrictVideoModelForAccount,
} from '../../../shared/aiStudio/flowAccountCapabilities'

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

interface MutableAccountProfile {
  profileDir: string
  signedIn: boolean
  balanceCredits: number
  maxCreditsPerJob: number
  monthlyCreditLimit: number
  monthTotal: number
  remaining: number
  imageModels: FlowProviderModelOption[]
  videoModels: FlowProviderModelOption[]
}

function makeFakeArtDirectionAntigravity(): AntigravityService {
  return {
    async initialize() {
      return {
        connected: true,
        authenticated: true,
        authState: 'connected',
        version: '1.5.19',
        runtimePath: 'agy.exe',
        message: 'ok',
        lastCheckedAt: new Date().toISOString(),
      }
    },
    async runAiStudioStructuredStep(opts: { schemaFile: string; prompt: string }) {
      if (opts.schemaFile.includes('art-direction-bible')) {
        return {
          visualConceptSummary: 'Sessão acústica em abrigo de madeira com luz natural quente.',
          geographyAndFloorPlan: 'Sala única de madeira com janela lateral e piso rústico.',
          materialsAndPalette: ['madeira natural', 'linho cru', 'luz quente 2700K'],
          lightingDirection: 'Luz natural suave com abajur quente.',
          plausibleOpticsAndFramings: ['50mm f/2.0 no cantor'],
          singerWardrobeLook: 'Camisa de linho natural.',
          participatingRegisteredMembers: [],
          microphoneSpec: {
            needed: true,
            label: 'Condensador Vintage',
            description: 'Condensador escovado em pedestal discreto.',
          },
          instrumentsAndLineupNote: 'Artista solo acústico.',
          stagePositionsRule: 'Cantor no centro.',
          cameraRules: ['Medium Close-Up limpo'],
          continuityRules: ['Preservar fidelidade facial e tatuagem no pescoço'],
          primaryScenarioLabel: 'Abrigo Madeira — Principal',
          scenarioPerspectives: [
            { slug: 'frontal', label: 'Perspectiva 1 — Frontal', cameraAngleDescription: 'Frontal.' },
            { slug: 'esq', label: 'Perspectiva 2 — Esquerda', cameraAngleDescription: '45° esquerda.' },
            { slug: 'dir', label: 'Perspectiva 3 — Direita', cameraAngleDescription: '45° direita.' },
            { slug: 'amplo', label: 'Perspectiva 4 — Contraplano', cameraAngleDescription: 'Plano amplo.' },
          ],
          complementaryRefs: [],
        }
      }
      const refMatches = [...opts.prompt.matchAll(/refId="([^"]+)"/g)].map((m) => m[1]!)
      return {
        prompts: refMatches.map((refId) => ({
          refId,
          plannedPrompt: `Photorealistic 35mm reference for ${refId} inside warm acoustic wooden shelter, strict identity continuity, no text.`,
          plannedPromptPtSummary: `Referência visual para ${refId}.`,
          continuityRules: ['Continuidade da Bíblia Visual'],
        })),
      }
    },
  } as unknown as AntigravityService
}

function createDynamicMockFlowProvider(opts: {
  getProfile: () => MutableAccountProfile
  submittedImageModels: string[]
  submittedVideoModels: string[]
  onAfterImageSubmit?: (count: number) => void
}) {
  let seq = 0
  const jobMeta = new Map<string, { modelUsed: string; creditsUsed: number }>()

  return {
    id: 'flowpilot-dynamic-mock',
    kind: 'local_http' as const,
    isMock: false,
    label: 'FlowPilot Dynamic Mock',
    async getHealth() {
      const activeRev = getDefaultFlowCompatStore().getActiveRevision()
      return {
        ok: true,
        version: '0.1.5',
        compatHeader: activeRev,
        atlasCompat: {
          hookVersion: '6.1.0',
          headerValue: activeRev,
          latestKnownRevision: activeRev,
          patchedModules: ['settings-apply.js'],
          appliedRules: ['settingsApply.ensureClassicComposerFailClosed'],
          unmatchedRules: [],
          healthy: true,
        },
      }
    },
    async runDoctor() {
      const p = opts.getProfile()
      return {
        chromeRunning: true,
        connected: true,
        signedIn: p.signedIn,
        profileDir: p.profileDir,
        message: p.signedIn ? 'Signed in' : 'Signed out',
      }
    },
    async getCredits() {
      const p = opts.getProfile()
      return {
        monthTotal: p.monthTotal,
        maxCreditsPerJob: p.maxCreditsPerJob,
        monthlyCreditLimit: p.monthlyCreditLimit,
        remaining: p.remaining,
        flowBalance: { credits: p.balanceCredits, readAt: new Date().toISOString() },
      }
    },
    async capabilities() {
      const p = opts.getProfile()
      const imgList = p.imageModels.map((m) => ({ ...m, discoveredFromProvider: true }))
      const vidList = p.videoModels.map((m) => ({ ...m, discoveredFromProvider: true }))
      return {
        providerId: 'flowpilot-dynamic-mock',
        providerKind: 'local_http' as const,
        providerLabel: 'FlowPilot Dynamic Mock',
        isMock: false,
        connected: true,
        authenticated: p.signedIn,
        authHint: 'ok',
        supportsCancelJob: true,
        supportsQueuedCancelOnly: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights: false,
        busyWithRunningJob: false,
        chromeRunning: true,
        profileDir: p.profileDir,
        flowPilotVersion: '0.1.5',
        flowProjects: [{ id: 'proj-dyn-1', name: 'Projeto Dinâmico' }],
        credits: {
          monthTotal: p.monthTotal,
          maxCreditsPerJob: p.maxCreditsPerJob,
          monthlyCreditLimit: p.monthlyCreditLimit,
          remaining: p.remaining,
          flowBalance: { credits: p.balanceCredits, readAt: new Date().toISOString() },
        },
        maxConcurrency: 1,
        maxReferenceImages: 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: false,
        priorities: [],
        directVideo: {
          supported: p.signedIn,
          supportsReferenceImages: true,
          models: vidList,
          discoveredModels: vidList,
          durations: [4, 6, 8],
          aspectRatios: ['16:9', '9:16'],
          resolutions: ['720p', '1080p'],
          defaultDuration: 8,
          defaultAspectRatio: '16:9',
          defaultResolution: '720p',
          defaultModel: vidList[0]?.id,
        },
        imageToVideo: {
          supported: p.signedIn,
          supportsReferenceImages: true,
          models: vidList,
          discoveredModels: vidList,
          durations: [4, 6, 8],
          aspectRatios: ['16:9', '9:16'],
          resolutions: ['720p', '1080p'],
          defaultDuration: 8,
          defaultAspectRatio: '16:9',
          defaultResolution: '720p',
          defaultModel: vidList[0]?.id,
        },
        image: {
          supported: p.signedIn,
          supportsReferenceImages: true,
          models: imgList,
          discoveredModels: imgList,
          aspectRatios: ['16:9', '9:16', '1:1'],
          defaultAspectRatio: '16:9',
          defaultModel: imgList[0]?.id,
          maxVariants: 4,
          defaultVariants: 1,
        },
      }
    },
    async listFlowProjects() {
      return [{ id: 'proj-dyn-1', title: 'Projeto Dinâmico' }]
    },
    async submitImage(req: { settings?: { model?: string }; flowNewProjectTitle?: string }) {
      seq += 1
      const externalJobId = `dyn-img-${seq}`
      const modelUsed = req.settings?.model ?? 'UNKNOWN'
      opts.submittedImageModels.push(modelUsed)
      const p = opts.getProfile()
      const found = p.imageModels.find((m) => m.id === modelUsed)
      const cost = typeof found?.credits === 'number' ? found.credits : 0
      p.balanceCredits = Math.max(0, p.balanceCredits - cost)
      jobMeta.set(externalJobId, { modelUsed, creditsUsed: cost })
      opts.onAfterImageSubmit?.(opts.submittedImageModels.length)
      return {
        externalJobId,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: 'proj-dyn-1',
        resolvedFlowProjectTitle: req.flowNewProjectTitle ?? 'Projeto Dinâmico',
      }
    },
    async submitVideo(req: { settings?: { model?: string }; flowNewProjectTitle?: string }) {
      seq += 1
      const externalJobId = `dyn-vid-${seq}`
      opts.submittedVideoModels.push(req.settings?.model ?? 'UNKNOWN')
      jobMeta.set(externalJobId, { modelUsed: req.settings?.model ?? 'UNKNOWN', creditsUsed: 0 })
      return {
        externalJobId,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: 'proj-dyn-1',
        resolvedFlowProjectTitle: req.flowNewProjectTitle ?? 'Projeto Dinâmico',
      }
    },
    async getJob(externalJobId: string) {
      const meta = jobMeta.get(externalJobId) ?? { modelUsed: 'Nano Banana Pro', creditsUsed: 0 }
      return {
        externalJobId,
        status: 'completed' as const,
        stageLabel: 'Concluído',
        creditsUsed: meta.creditsUsed,
        modelUsed: meta.modelUsed,
        assets: [
          {
            id: `media-${externalJobId}`,
            uri: `/jobs/${externalJobId}/files/0`,
            mimeType: 'image/png',
            metadata: { mediaId: `media-${externalJobId}`, modelUsed: meta.modelUsed },
          },
        ],
      }
    },
    async downloadAsset(asset: { id: string }, destinationPath: string) {
      fs.mkdirSync(path.dirname(destinationPath), { recursive: true })
      const payload = Buffer.concat([PNG_1X1, Buffer.from(`<!--${asset.id}-->`)])
      fs.writeFileSync(destinationPath, payload)
      return { filePath: destinationPath, mimeType: 'image/png', fileSize: payload.length }
    },
    async cancelJob() {
      return true
    },
    async ensureSafeAcceptUploadRightsFalse() {
      return false
    },
  }
}

function setupArtistFixture(tmpDir: string, ownerUserId: string) {
  const channel = channelRepository.create({
    name: 'Daniel Teste Dinâmico',
    description: 'Artista solo teste',
    channelType: 'music',
  })
  const sheetPath = path.join(tmpDir, 'daniel-sheet.png')
  fs.writeFileSync(sheetPath, Buffer.concat([PNG_1X1, Buffer.from('SINGER_SHEET_DYN')]))
  aiStudioRepository.upsertArtistProfile({
    ownerUserId,
    channelId: channel.id,
    stageName: 'Daniel de Jesus',
    formationType: 'solo',
    permanentCharacterSheetPath: sheetPath,
    permanentBandSheetPath: null,
    tattoos: [],
    bandMembers: [],
  })
  return { channel, sheetPath }
}

async function waitForBatchIdle(orchestrator: AiStudioProductionOrchestrator, runId: string, owner: string) {
  const deadline = Date.now() + 15_000
  while (Date.now() < deadline) {
    const snap = orchestrator.getWorkspaceSnapshot(runId, owner)
    const status = snap.referenceBatch?.status
    if (status && status !== 'running') {
      return snap
    }
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error('Timeout aguardando lote de referências estabilizar')
}

function makeApproveAllQc(): ReferenceVisualQcEvaluator {
  return {
    async evaluateReferenceImage(input) {
      return {
        report: {
          inspectedAt: new Date().toISOString(),
          inspectedVersion: input.node.currentVersion,
          inspectedSha256: input.generatedSha256,
          decision: 'approved',
          overallScore: 96,
          summary: `QC aprovou ${input.node.refId} (96/100).`,
          rejectionReasons: [],
          checkedCriteria: [],
          inspectedBy: 'antigravity_multimodal_qc',
          attemptNumber: input.attemptNumber,
        },
        correctedPrompt: null,
      }
    },
  }
}

describe('Detecção Dinâmica Universal de Modelos, Custos e Benefícios do Google Flow', { timeout: 25_000 }, () => {
  const owner = 'user-flow-dyn-test'
  let tmpDir = ''

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-dyn-caps-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    try {
      activeDb?.close()
    } catch {
      /* ignore */
    }
    activeDb = null
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('Conta A (imagens 0 cr. + Lower Priority 0 cr. + Omni) vs Conta B (paga, sem Lower Priority, sem Omni) + detecção de troca de conta + orçamento 0 cr. separado de quantidade', async () => {
    const fixture = setupArtistFixture(tmpDir, owner)
    const submittedImageModels: string[] = []
    const submittedVideoModels: string[] = []

    const accountA: MutableAccountProfile = {
      profileDir: 'C:\\Users\\Alice\\.flowpilot\\chrome-profile-ultra',
      signedIn: true,
      balanceCredits: 12464,
      maxCreditsPerJob: 20,
      monthlyCreditLimit: 1000,
      monthTotal: 20,
      remaining: 980,
      imageModels: [
        { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, credits: 0, aspectRatios: ['16:9', '9:16', '1:1'] },
        { id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, aspectRatios: ['16:9', '9:16', '1:1'] },
        { id: 'Nano Banana 2 Lite', label: 'Nano Banana 2 Lite', supportsImage: true, credits: 0, aspectRatios: ['16:9', '9:16'] },
      ],
      videoModels: [
        {
          id: 'Veo 3.1 - Lite [Lower Priority]',
          label: 'Veo 3.1 - Lite [Lower Priority]',
          supportsVideo: true,
          credits: { '4s': 0, '6s': 0, '8s': 0 },
          durations: [4, 6, 8],
          resolutions: ['720p', '1080p'],
          aspectRatios: ['16:9', '9:16'],
        },
        {
          id: 'Veo 3.1 - Lite',
          label: 'Veo 3.1 - Lite',
          supportsVideo: true,
          credits: 5,
          durations: [4, 6, 8],
          resolutions: ['720p', '1080p'],
          aspectRatios: ['16:9', '9:16'],
        },
        {
          id: 'Omni 1.2 Flash',
          label: 'Omni 1.2 Flash',
          supportsVideo: true,
          credits: 24,
          durations: [6, 8],
          resolutions: ['720p', '1080p'],
          aspectRatios: ['16:9'],
        },
      ],
    }

    const accountB: MutableAccountProfile = {
      profileDir: 'C:\\Users\\Bob\\.flowpilot\\chrome-profile-standard',
      signedIn: true,
      balanceCredits: 320,
      maxCreditsPerJob: 15,
      monthlyCreditLimit: 500,
      monthTotal: 180,
      remaining: 320,
      imageModels: [
        { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, credits: 4, aspectRatios: ['16:9', '1:1'] },
      ],
      videoModels: [
        {
          id: 'Veo 3.1 - Lite',
          label: 'Veo 3.1 - Lite',
          supportsVideo: true,
          credits: 10,
          durations: [4, 6, 8],
          resolutions: ['720p'],
          aspectRatios: ['16:9'],
        },
      ],
    }

    let currentProfile = accountA
    const mockProv = createDynamicMockFlowProvider({
      getProfile: () => currentProfile,
      submittedImageModels,
      submittedVideoModels,
    })

    const flowRefService = new FlowReferenceGenerationService({
      pollIntervalMs: 5,
      maxPollTimeoutMs: 5_000,
      verifyDomSelectorsOnStart: false,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: mockProv as never,
    })
    const flowSceneService = new FlowSceneAndBrollService({
      pollIntervalMs: 5,
      maxPollTimeoutMs: 5_000,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: mockProv as never,
    })

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService, flowSceneService }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeArtDirectionAntigravity()),
      visualQcService: makeApproveAllQc(),
      flowModelsProbeProvider: mockProv as never,
    })

    // 1. Sondagem na inicialização com Conta A
    const capsA = await orchestrator.getFlowAccountCapabilities({ trigger: 'startup', forceRefresh: true })
    expect(capsA.connected).toBe(true)
    expect(capsA.authenticated).toBe(true)
    expect(capsA.discoveredLive).toBe(true)
    expect(capsA.flowBalanceCredits).toBe(12464)
    expect(capsA.limits.maxCreditsPerJob).toBe(20)
    expect(capsA.limits.monthlyCreditLimit).toBe(1000)
    expect(capsA.limits.remainingMonthlyCredits).toBe(980)
    expect(capsA.benefits.lowerPriorityAvailable).toBe(true)
    expect(capsA.benefits.lowerPriorityFreeModels).toContain('Veo 3.1 - Lite [Lower Priority]')
    expect(capsA.benefits.omniAvailable).toBe(true)
    expect(capsA.benefits.omniModels).toContain('Omni 1.2 Flash')
    expect(capsA.benefits.hasConfirmedFreeImageModels).toBe(true)
    expect(capsA.benefits.hasConfirmedFreeVideoModels).toBe(true)
    expect(capsA.benefits.freeModalities.map((m) => m.id)).toEqual(
      expect.arrayContaining(['Nano Banana Pro', 'Nano Banana 2.1', 'Veo 3.1 - Lite [Lower Priority]']),
    )
    expect(capsA.benefits.paidModalities.map((m) => m.id)).toEqual(
      expect.arrayContaining(['Veo 3.1 - Lite', 'Omni 1.2 Flash']),
    )
    expect(capsA.resolutions.upscaleOptions[0]?.confirmedUpscaleCredits).toBe(0)
    expect(capsA.resolutions.upscaleOptions[1]?.quality).toBe('1080p')

    // Previsão de 17 imagens na Conta A: 0 créd. (gratuito confirmado) — NUNCA 85 créditos fixos!
    const forecastA = computeProductionCostForecast({
      pendingImagesCount: 17,
      imageModelCredits: 0,
      imagePricingStatus: 'confirmed_free',
    })
    expect(forecastA.knownPendingCredits).toBe(0)
    expect(forecastA.allConfirmedFree).toBe(true)
    expect(forecastA.hasUnknownCost).toBe(false)
    expect(forecastA.summaryLabel).toContain('0 créd.')

    // Cria produção na Conta A -> herda Lower Priority gratuito (porque existe na conta!) e estima 0 cr. nas referências
    const runA = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Abba Pai Gratuito',
      channelId: fixture.channel.id,
      imageModel: 'Nano Banana Pro',
    })
    expect(runA.run.brollModel).toBe('Veo 3.1 - Lite [Lower Priority]')

    const conceptA = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: runA.run.id,
      projectId: runA.project.id,
      slotIndex: 1,
      title: 'Abrigo de Madeira',
      format: 'acoustic',
      musicalJustification: 'Intimista.',
      summaryScript: 'Sessão acústica.',
      locations: ['Abrigo'],
      wardrobeLooks: ['Linho'],
      bandAndMicSetup: 'Solo.',
      cinematographyLanguage: '35mm.',
      artistMovementDirection: 'Calmo.',
      editingStrategy: 'Lento.',
      researchReferences: [],
      estimatedResources: { vocalScenes: 2, brollScenes: 1, estimatedFlowCredits: 0, estimatedGpuMinutes: 2 },
    })
    const afterConceptA = await orchestrator.approveConcept(runA.run.id, owner, conceptA.id, 'Aprovado')
    const graphNodesA = Object.values(afterConceptA.dependencyGraph!.graph.nodes).filter(
      (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
    )
    expect(graphNodesA.length).toBeGreaterThanOrEqual(6)
    expect(graphNodesA.every((n) => n.estimatedCredits === 0)).toBe(true)

    // Executa lote autônomo completo diretamente (sem autorização manual ou teto) com 0 créditos consumidos!
    await orchestrator.startReferenceBatch(runA.run.id, owner, { approvalMode: 'autonomous' })
    const doneA = await waitForBatchIdle(orchestrator, runA.run.id, owner)
    expect(doneA.referenceBatch?.status).toBe('completed')
    expect(doneA.referenceBatch?.startedWithFreeModality).toBe(true)
    expect(submittedImageModels.length).toBe(graphNodesA.length)
    expect(accountA.balanceCredits).toBe(12464) // ZERO créditos consumidos!

    // 2. Troca para Conta B (sem Lower Priority, sem Omni, imagens a 4 cr., vídeo a 10 cr.)
    currentProfile = accountB
    const capsB = await orchestrator.getFlowAccountCapabilities({
      trigger: 'account_switch',
      forceRefresh: true,
    })
    expect(capsB.accountChangedSinceLastCheck).toBe(true)
    expect(capsB.flowBalanceCredits).toBe(320)
    expect(capsB.benefits.lowerPriorityAvailable).toBe(false)
    expect(capsB.benefits.omniAvailable).toBe(false)
    expect(capsB.benefits.hasConfirmedFreeImageModels).toBe(false)
    expect(capsB.benefits.hasConfirmedFreeVideoModels).toBe(false)
    expect(capsB.imageModels.map((m) => m.id)).toEqual(['Nano Banana Pro'])
    expect(capsB.imageModels[0]?.confirmedCredits).toBe(4)
    expect(capsB.videoModels.map((m) => m.id)).toEqual(['Veo 3.1 - Lite'])
    expect(capsB.videoModels[0]?.confirmedCredits).toBe(10)

    // Previsão de 10 imagens na Conta B: 40 créditos reais (NUNCA 50 fixos!)
    const forecastB = computeProductionCostForecast({
      pendingImagesCount: 10,
      imageModelCredits: capsB.imageModels[0]!.confirmedCredits,
      imagePricingStatus: capsB.imageModels[0]!.pricingStatus,
    })
    expect(forecastB.knownPendingCredits).toBe(40)
    expect(forecastB.allConfirmedFree).toBe(false)
    expect(forecastB.hasUnknownCost).toBe(false)

    // Nova produção na Conta B NÃO recebe Lower Priority inexistente — recebe apenas modelo real da Conta B!
    const runB = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Produção Conta Padrão',
      channelId: fixture.channel.id,
      imageModel: 'Nano Banana Pro',
    })
    expect(runB.run.brollModel).toBe('Veo 3.1 - Lite')
    expect(runB.run.brollModel.toLowerCase()).not.toContain('lower priority')
  })

  it('SEGURANÇA: pausa imediatamente o lote se modalidade gratuita passar a cobrar (FREE_MODALITY_BECAME_PAID) no meio da produção, sem consumir créditos', async () => {
    const fixture = setupArtistFixture(tmpDir, owner)
    const submittedImageModels: string[] = []
    const submittedVideoModels: string[] = []

    const mutableProfile: MutableAccountProfile = {
      profileDir: 'C:\\Users\\Test\\.flowpilot\\chrome-profile',
      signedIn: true,
      balanceCredits: 1000,
      maxCreditsPerJob: 20,
      monthlyCreditLimit: 1000,
      monthTotal: 0,
      remaining: 1000,
      imageModels: [
        { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, credits: 0, aspectRatios: ['16:9'] },
      ],
      videoModels: [],
    }

    const mockProv = createDynamicMockFlowProvider({
      getProfile: () => mutableProfile,
      submittedImageModels,
      submittedVideoModels,
      // Após a 1ª imagem gratuita ser gerada, a conta passa a cobrar 5 créditos pelo Nano Banana Pro!
      onAfterImageSubmit: (count) => {
        if (count === 1) {
          mutableProfile.imageModels = [
            { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, credits: 5, aspectRatios: ['16:9'] },
          ]
        }
      },
    })

    const flowRefService = new FlowReferenceGenerationService({
      pollIntervalMs: 5,
      maxPollTimeoutMs: 5_000,
      verifyDomSelectorsOnStart: false,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: mockProv as never,
    })

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeArtDirectionAntigravity()),
      visualQcService: makeApproveAllQc(),
      flowModelsProbeProvider: mockProv as never,
    })

    const run = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Mid-Batch Free To Paid',
      channelId: fixture.channel.id,
      imageModel: 'Nano Banana Pro',
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.run.id,
      projectId: run.project.id,
      slotIndex: 1,
      title: 'Teste Proteção',
      format: 'acoustic',
      musicalJustification: 'Teste.',
      summaryScript: 'Teste.',
      locations: ['Estúdio'],
      wardrobeLooks: ['Linho'],
      bandAndMicSetup: 'Solo.',
      cinematographyLanguage: '35mm.',
      artistMovementDirection: 'Calmo.',
      editingStrategy: 'Lento.',
      researchReferences: [],
      estimatedResources: { vocalScenes: 2, brollScenes: 1, estimatedFlowCredits: 0, estimatedGpuMinutes: 2 },
    })
    await orchestrator.approveConcept(run.run.id, owner, concept.id, 'Aprovado')

    await orchestrator.startReferenceBatch(run.run.id, owner, { approvalMode: 'autonomous' })
    const pausedSnap = await waitForBatchIdle(orchestrator, run.run.id, owner)

    // 1ª imagem foi gratuita e permanece aprovada; na 2ª, modalidade passou a cobrar -> PAUSA IMEDIATA com 0 créditos gastos!
    expect(pausedSnap.referenceBatch?.status).toBe('paused')
    expect(pausedSnap.referenceBatch?.errorMessage ?? '').toMatch(/FREE_MODALITY_BECAME_PAID|passou a cobrar|gratuita/i)
    expect(submittedImageModels.length).toBe(1)
    expect(mutableProfile.balanceCredits).toBe(1000)

    const approvedCount = Object.values(pausedSnap.dependencyGraph!.graph.nodes).filter(
      (n) =>
        n.nodeKind !== 'permanent_singer_identity' &&
        n.nodeKind !== 'permanent_band_identity' &&
        n.status === 'approved',
    ).length
    expect(approvedCount).toBe(1)
  })

  it('SEGURANÇA VÍDEO B-ROLL: NUNCA faz fallback automático de Lower Priority gratuito para modalidade paga + diferencia custo 0 confirmado de custo desconhecido (PROVIDER_COST_NOT_IDENTIFIED)', async () => {
    const fixture = setupArtistFixture(tmpDir, owner)
    const submittedImageModels: string[] = []
    const submittedVideoModels: string[] = []

    // Conta tem apenas modelos PAGOS de vídeo (sem Lower Priority) e um modelo de imagem com custo DESCONHECIDO (`credits: undefined`)!
    const profileNoLowerPriority: MutableAccountProfile = {
      profileDir: 'C:\\Users\\NoLP\\.flowpilot\\chrome-profile',
      signedIn: true,
      balanceCredits: 500,
      maxCreditsPerJob: 20,
      monthlyCreditLimit: 500,
      monthTotal: 0,
      remaining: 500,
      imageModels: [
        { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, credits: undefined, aspectRatios: ['16:9'] },
      ],
      videoModels: [
        { id: 'Veo 3.1 - Lite', label: 'Veo 3.1 - Lite', supportsVideo: true, credits: 5, durations: [4, 6, 8], resolutions: ['720p'] },
        { id: 'Veo 3.1 - Fast', label: 'Veo 3.1 - Fast', supportsVideo: true, credits: 10, durations: [4, 6, 8], resolutions: ['720p'] },
      ],
    }

    // Validação pura do resolver estrito de vídeo
    const pureRes = resolveStrictVideoModelForAccount(
      'Veo 3.1 - Lite [Lower Priority]',
      profileNoLowerPriority.videoModels,
      { durationSec: 8, expectedFreeOnly: false },
    )
    expect(pureRes.ok).toBe(false)
    if (!pureRes.ok) {
      expect(pureRes.code).toBe('FREE_MODALITY_UNAVAILABLE')
    }

    const pureExpectedFree = resolveStrictVideoModelForAccount(
      undefined,
      profileNoLowerPriority.videoModels,
      { durationSec: 8, expectedFreeOnly: true },
    )
    expect(pureExpectedFree.ok).toBe(false)
    if (!pureExpectedFree.ok) {
      expect(pureExpectedFree.code).toBe('FREE_MODALITY_UNAVAILABLE')
    }

    // Validação pura da previsão de custo desconhecido vs zero confirmado
    const unknownForecast = computeProductionCostForecast({
      pendingImagesCount: 5,
      imageModelCredits: null,
      imagePricingStatus: 'unknown',
    })
    expect(unknownForecast.knownPendingCredits).toBeNull()
    expect(unknownForecast.hasUnknownCost).toBe(true)
    expect(unknownForecast.allConfirmedFree).toBe(false)

    const mockProv = createDynamicMockFlowProvider({
      getProfile: () => profileNoLowerPriority,
      submittedImageModels,
      submittedVideoModels,
    })

    const flowRefService = new FlowReferenceGenerationService({
      pollIntervalMs: 5,
      maxPollTimeoutMs: 5_000,
      verifyDomSelectorsOnStart: false,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: mockProv as never,
    })
    const flowSceneService = new FlowSceneAndBrollService({
      pollIntervalMs: 5,
      maxPollTimeoutMs: 5_000,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: mockProv as never,
    })

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService, flowSceneService }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeArtDirectionAntigravity()),
      visualQcService: makeApproveAllQc(),
      flowModelsProbeProvider: mockProv as never,
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Teste Fail-Closed Vídeo e Custo Desconhecido',
      channelId: fixture.channel.id,
      imageModel: 'Nano Banana Pro',
      brollModel: 'Veo 3.1 - Lite [Lower Priority]',
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: created.run.id,
      projectId: created.project.id,
      slotIndex: 1,
      title: 'Teste Fail Closed',
      format: 'acoustic',
      musicalJustification: 'Teste.',
      summaryScript: 'Teste.',
      locations: ['Estúdio'],
      wardrobeLooks: ['Linho'],
      bandAndMicSetup: 'Solo.',
      cinematographyLanguage: '35mm.',
      artistMovementDirection: 'Calmo.',
      editingStrategy: 'Lento.',
      researchReferences: [],
      estimatedResources: { vocalScenes: 2, brollScenes: 1, estimatedFlowCredits: 0, estimatedGpuMinutes: 2 },
    })
    await orchestrator.approveConcept(created.run.id, owner, concept.id, 'Aprovado')

    // 1) Tentar B-roll com Lower Priority indisponível na conta -> BLOQUEIA sem fallback para Veo 3.1 - Lite pago!
    const approvedB01FramePath = path.join(tempRoot, 'b01-approved-frame.png')
    fs.writeFileSync(approvedB01FramePath, PNG_1X1)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: created.project.id,
      runId: created.run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: approvedB01FramePath,
      relativePath: '06_Imagens/B01_frame_v1.png',
      sha256: 'a'.repeat(64),
      fileSize: PNG_1X1.length,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana Pro',
      promptUsed: 'B01 approved start frame',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })
    const brollRes = await flowSceneService.generateBrollVideo({
      requestId: 'req-broll-no-lp',
      ownerUserId: owner,
      projectId: created.project.id,
      runId: created.run.id,
      approval: aiStudioRepository.ensureRunExecutionLedgerAnchor({
        ownerUserId: owner,
        projectId: created.project.id,
        runId: created.run.id,
      }),
      sceneNumber: 1,
      sceneId: 'B01',
      prompt: 'Slow cinematic dolly through sunlit wooden shelter, dust motes in warm air.',
      videoModel: 'Veo 3.1 - Lite [Lower Priority]',
      verifyDomSelectors: false,
    })
    expect(brollRes.status).toBe('needs_approval')
    expect(brollRes.error?.code).toBe('FREE_MODALITY_UNAVAILABLE')
    expect(brollRes.data?.noAutomaticFallbackApplied).toBe(true)
    expect(submittedVideoModels.length).toBe(0)

    // 2) Tentar gerar imagem com modelo cujo custo real NÃO foi identificado (`credits: undefined`) -> BLOQUEIA com PROVIDER_COST_NOT_IDENTIFIED!
    const unknownImgRes = await flowRefService.executeAuthorizedReferenceGeneration({
      requestId: 'req-unknown-cost-img',
      ownerUserId: owner,
      projectId: created.project.id,
      runId: created.run.id,
      referenceId: 'ref-cenario-principal',
      prompt: 'Empty wooden shelter studio interior, warm sunlight, 35mm film, no people.',
      imageModel: 'Nano Banana Pro',
      verifyDomSelectors: false,
    })
    expect(unknownImgRes.status).toBe('fatal_error')
    expect(unknownImgRes.error?.code).toBe('PROVIDER_COST_NOT_IDENTIFIED')
    expect(submittedImageModels.length).toBe(0)
    expect(profileNoLowerPriority.balanceCredits).toBe(500)
  })
})
