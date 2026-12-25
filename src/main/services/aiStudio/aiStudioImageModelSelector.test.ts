import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'
import { seedReviewedMusicTrack } from './reviewedMusicTestFixture'

let activeDb: AppDatabase | null = null
let tempRoot = ''
let diskFull = false

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => {
    if (diskFull) throw new Error('ENOSPC: no space left on device')
  },
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-img-models.db'),
}))

import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AiStudioArtDirectionService } from './AiStudioArtDirectionService'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import type {
  ReferenceVisualQcEvaluator,
  SceneFrameVisualQcEvaluator,
} from './ReferenceVisualQcService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { settingsRepository } from '../../repositories/settingsRepository'
import type { AntigravityService } from '../antigravity/AntigravityService'
import type { FlowProviderModelOption } from '../../../shared/flowVideo'
import {
  buildAiStudioImageModelCatalog,
  estimateCreditsPerImageForModel,
  resolveStrictRequestedImageModel,
} from '../../../shared/aiStudio/flowImageModels'

const PNG_1X1 = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)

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
          visualConceptSummary: 'Sessão acústica em estúdio de madeira natural com luz quente.',
          geographyAndFloorPlan: 'Sala única de madeira com tapete central e janela lateral.',
          materialsAndPalette: ['madeira clara', 'linho cru', 'luz quente 2700K'],
          lightingDirection: 'Luz suave de janela balanceada por abajur quente.',
          plausibleOpticsAndFramings: ['50mm f/2.0 no cantor'],
          singerWardrobeLook: 'Camisa de linho grafite com manga dobrada.',
          participatingRegisteredMembers: [],
          microphoneSpec: {
            needed: true,
            label: 'Condensador Vintage',
            description: 'Condensador escovado em pedestal fino.',
          },
          instrumentsAndLineupNote: 'Artista solo acústico.',
          stagePositionsRule: 'Cantor no centro do tapete.',
          cameraRules: ['Medium Close-Up limpo'],
          continuityRules: ['Preservar rosto e tatuagem no pescoço esquerdo'],
          primaryScenarioLabel: 'Estúdio Madeira — Principal',
          scenarioPerspectives: [
            { slug: 'frontal', label: 'Perspectiva 1 — Frontal', cameraAngleDescription: 'Frontal do cantor.' },
            { slug: 'esq', label: 'Perspectiva 2 — Esquerda', cameraAngleDescription: '45 graus esquerda.' },
            { slug: 'dir', label: 'Perspectiva 3 — Direita', cameraAngleDescription: '45 graus direita.' },
            { slug: 'amplo', label: 'Perspectiva 4 — Contraplano', cameraAngleDescription: 'Plano amplo.' },
          ],
          complementaryRefs: [],
        }
      }
      const refMatches = [...opts.prompt.matchAll(/refId="([^"]+)"/g)].map((m) => m[1]!)
      return {
        prompts: refMatches.map((refId) => ({
          refId,
          plannedPrompt: `Photorealistic 35mm cinema reference for ${refId} inside warm acoustic wood studio, natural light, strict identity continuity, no text.`,
          plannedPromptPtSummary: `Referência visual para ${refId}.`,
          continuityRules: ['Manter continuidade visual da Bíblia'],
        })),
      }
    },
  } as unknown as AntigravityService
}

function createMockFlowProvider(opts: {
  discoveredModels: FlowProviderModelOption[]
  submittedModels: string[]
  onSubmit?: () => Promise<void> | void
}) {
  let seq = 0
  let balance = 12000

  const provider = {
    id: 'flowpilot-mock-models',
    kind: 'local_http' as const,
    isMock: false,
    label: 'FlowPilot Mock Models',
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
    async getStatus() {
      return {
        providerId: 'flowpilot-mock-models',
        kind: 'local_http' as const,
        label: 'FlowPilot Mock Models',
        isMock: false,
        connected: true,
        authenticated: true,
        message: 'OK',
      }
    },
    async capabilities() {
      return {
        providerId: 'flowpilot-mock-models',
        providerKind: 'local_http' as const,
        providerLabel: 'FlowPilot Mock Models',
        isMock: false,
        connected: true,
        authenticated: true,
        authHint: 'OK',
        supportsCancelJob: true,
        supportsQueuedCancelOnly: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights: false,
        maxConcurrency: 1,
        maxReferenceImages: 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: false,
        priorities: [],
        directVideo: {
          supported: false,
          supportsReferenceImages: false,
          models: [],
          durations: [],
          aspectRatios: [],
          resolutions: [],
        },
        image: {
          supported: true,
          supportsReferenceImages: true,
          models: opts.discoveredModels,
          discoveredModels: opts.discoveredModels,
          aspectRatios: ['16:9', '9:16', '1:1'],
          maxVariants: 4,
        },
        imageToVideo: {
          supported: false,
          models: [],
          durations: [],
          aspectRatios: [],
          resolutions: [],
        },
        credits: {
          monthTotal: 0,
          maxCreditsPerJob: 20,
          monthlyCreditLimit: 1000,
          remaining: 1000,
          flowBalance: { credits: balance, readAt: new Date().toISOString() },
        },
        discoveredAt: new Date().toISOString(),
      }
    },
    async getCredits() {
      return {
        monthTotal: 0,
        maxCreditsPerJob: 20,
        monthlyCreditLimit: 1000,
        remaining: 1000,
        flowBalance: { credits: balance, readAt: new Date().toISOString() },
      }
    },
    async listFlowProjects() {
      return []
    },
    async submitImage(req: { settings?: { imageModel?: string } }) {
      seq += 1
      const chosen = req.settings?.imageModel ?? ''
      opts.submittedModels.push(chosen)
      const matched = opts.discoveredModels.find(
        (m) => m.id.toLowerCase() === chosen.toLowerCase(),
      )
      const cost = typeof matched?.credits === 'number' ? matched.credits : 0
      balance = Math.max(0, balance - cost)
      if (opts.onSubmit) await opts.onSubmit()
      return {
        externalJobId: `fp-mod-${seq}`,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: 'flow-proj-models',
        resolvedFlowProjectTitle: 'Atlas AI Studio — Teste Modelos',
      }
    },
    async submitVideo() {
      throw new Error('Vídeo não deve ser submetido neste teste')
    },
    async getJob(externalJobId: string) {
      const idx = Math.max(0, Number(externalJobId.split('-').pop() || '1') - 1)
      const used = opts.submittedModels[idx] || opts.discoveredModels[0]?.id || 'Nano Banana Pro'
      const matched = opts.discoveredModels.find((m) => m.id.toLowerCase() === used.toLowerCase())
      const cost = typeof matched?.credits === 'number' ? matched.credits : 0
      return {
        externalJobId,
        status: 'completed' as const,
        stageLabel: 'Concluído',
        creditsUsed: cost,
        modelUsed: used,
        assets: [
          {
            id: `media-${externalJobId}`,
            uri: `/jobs/${externalJobId}/files/0`,
            mimeType: 'image/png',
            metadata: { mediaId: `media-${externalJobId}`, modelUsed: used },
          },
        ],
      }
    },
    async downloadAsset(asset: { id: string }, destPath: string) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true })
      const payload = Buffer.concat([PNG_1X1, Buffer.from(`<!--${asset.id}-->`)])
      fs.writeFileSync(destPath, payload)
      return { filePath: destPath, mimeType: 'image/png', fileSize: payload.length }
    },
    async cancelJob() {
      return true
    },
    async ensureSafeAcceptUploadRightsFalse() {
      return false
    },
  }

  return provider
}

async function waitForBatchIdle(
  orchestrator: AiStudioProductionOrchestrator,
  runId: string,
  owner: string,
  timeoutMs = 10_000,
) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const snap = orchestrator.getWorkspaceSnapshot(runId, owner)
    const st = snap.referenceBatch?.status
    if (st && st !== 'running') return snap
    await new Promise((r) => setTimeout(r, 25))
  }
  return orchestrator.getWorkspaceSnapshot(runId, owner)
}

function setupSoloArtistFixture(tmpDir: string, owner: string) {
  const channel = channelRepository.create({
    name: 'Daniel Solo',
    description: 'Artista solo teste',
    channelType: 'music',
  })
  const charSheetPath = path.join(tmpDir, 'CharacterSheet.png')
  fs.writeFileSync(charSheetPath, Buffer.concat([PNG_1X1, Buffer.from('SINGER_SHEET_OFFICIAL')]))

  aiStudioRepository.upsertArtistProfile({
    ownerUserId: owner,
    channelId: channel.id,
    stageName: 'Daniel Solo',
    formationType: 'solo',
    permanentCharacterSheetPath: charSheetPath,
    permanentBandSheetPath: null,
    tattoos: [],
    bandMembers: [],
  })

  return { channel, charSheetPath }
}

describe('Seletor de Modelo de Geração de Imagens (Nano Banana Pro / Nano Banana 2.1)', { timeout: 20_000 }, () => {
  let tmpDir: string
  const owner = 'user_mathias_models_test'

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-img-models-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('descobre modelos reais via FlowPilot, persiste preferência padrão em Settings, herda na criação, permite override e recalcula estimativa de créditos sem tocar imagens existentes', async () => {
    const fixture = setupSoloArtistFixture(tmpDir, owner)
    const submittedModels: string[] = []
    const discoveredReal: FlowProviderModelOption[] = [
      { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, credits: 5, aspectRatios: ['16:9', '1:1'], discoveredFromProvider: true },
      { id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 2, aspectRatios: ['16:9', '1:1'], discoveredFromProvider: true },
      { id: 'Nano Banana 2 Lite', label: 'Nano Banana 2 Lite', supportsImage: true, credits: 0, aspectRatios: ['16:9', '1:1'], discoveredFromProvider: true },
    ]
    const mockProv = createMockFlowProvider({ discoveredModels: discoveredReal, submittedModels })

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
      flowModelsProbeProvider: mockProv as never,
    })

    // 1. Preferência padrão nas Configurações do Atlas (persistida em SQLite)
    settingsRepository.update({ defaultAiStudioImageModel: 'Nano Banana 2.1' })
    expect(settingsRepository.get().defaultAiStudioImageModel).toBe('Nano Banana 2.1')
    expect(orchestrator.listHubData(owner).defaultImageModel).toBe('Nano Banana 2.1')

    // 2. Descoberta real via FlowPilot (somente leitura, 0 gerações disparadas)
    const modelsRes = await orchestrator.listAvailableFlowImageModels({ forceRefresh: true })
    expect(modelsRes.connected).toBe(true)
    expect(modelsRes.discoveredLive).toBe(true)
    expect(modelsRes.defaultModel).toBe('Nano Banana 2.1')
    expect(modelsRes.models.map((m) => m.id)).toEqual([
      'Nano Banana Pro',
      'Nano Banana 2.1',
      'Nano Banana 2 Lite',
    ])
    expect(modelsRes.models.find((m) => m.id === 'Nano Banana 2.1')?.estimatedCredits).toBe(2)
    expect(modelsRes.models.find((m) => m.id === 'Nano Banana Pro')?.estimatedCredits).toBe(5)
    expect(submittedModels.length).toBe(0)

    // 3. Nova produção sem especificar modelo herda o padrão salvo nas Configurações ('Nano Banana 2.1')
    const runInherited = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Música Herdada',
      channelId: fixture.channel.id,
    })
    expect(runInherited.run.imageModel).toBe('Nano Banana 2.1')

    // 4. Nova produção com seleção individual ('Nano Banana Pro') sobrescreve o padrão apenas para ela
    const runOverride = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Música Override Pro',
      channelId: fixture.channel.id,
      imageModel: 'Nano Banana Pro',
    })
    expect(runOverride.run.imageModel).toBe('Nano Banana Pro')

    // Inicializa conceito + Direção de Arte na produção Override
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: runOverride.run.id,
      projectId: runOverride.project.id,
      slotIndex: 1,
      title: 'Estúdio Madeira',
      format: 'acoustic',
      musicalJustification: 'Acústico.',
      summaryScript: 'Sessão intimista.',
      locations: ['Estúdio Madeira'],
      wardrobeLooks: ['Linho grafite'],
      bandAndMicSetup: 'Solo + condensador.',
      cinematographyLanguage: '35mm.',
      artistMovementDirection: 'Sereno.',
      editingStrategy: 'Lento.',
      researchReferences: [],
      estimatedResources: { vocalScenes: 4, brollScenes: 2, estimatedFlowCredits: 35, estimatedGpuMinutes: 4 },
    })
    seedReviewedMusicTrack(runOverride.run.id, tempRoot)
    await orchestrator.approveConcept(runOverride.run.id, owner, concept.id, 'Aprovado')

    // Gera e aprova ref-01-cantor usando Nano Banana Pro diretamente (sem autorização financeira por etapa)
    await orchestrator.enqueueGeneration(runOverride.run.id, owner, {
      kind: 'reference_image',
      referenceId: 'ref-01-cantor',
    })
    for (let i = 0; i < 60; i += 1) {
      if (orchestrator.getWorkspaceSnapshot(runOverride.run.id, owner).dependencyGraph?.graph.nodes['ref-01-cantor']?.currentLocalPath) break
      await new Promise((r) => setTimeout(r, 20))
    }
    const afterRef01 = await orchestrator.approveAndLockReference(
      runOverride.run.id,
      owner,
      'ref-01-cantor',
      'Aprovado com Nano Banana Pro',
    )
    const ref01Before = afterRef01.dependencyGraph!.graph.nodes['ref-01-cantor']!
    expect(ref01Before.lastModelUsed).toBe('Nano Banana Pro')
    expect(ref01Before.versionHistory[0]?.modelUsed).toBe('Nano Banana Pro')
    expect(afterRef01.dependencyGraph!.graph.nodes['ref-cenario-principal']?.estimatedCredits).toBe(5)

    // 5. Trocar modelo na aba Referências para 'Nano Banana 2.1' ANTES de gerar o restante:
    //    - Atualiza modelo e estimativa de créditos (5 -> 2) SOMENTE nos nós pendentes
    //    - Preserva 100% ref-01-cantor já gerada/aprovada (sem regenerar nem alterar lastModelUsed!)
    const afterSwitch = orchestrator.updateRunSettings(runOverride.run.id, owner, {
      imageModel: 'Nano Banana 2.1',
    })
    expect(afterSwitch.run.imageModel).toBe('Nano Banana 2.1')
    const ref01AfterSwitch = afterSwitch.dependencyGraph!.graph.nodes['ref-01-cantor']!
    expect(ref01AfterSwitch.currentVersion).toBe(1)
    expect(ref01AfterSwitch.currentSha256).toBe(ref01Before.currentSha256)
    expect(ref01AfterSwitch.lastModelUsed).toBe('Nano Banana Pro')
    const cenarioAfterSwitch = afterSwitch.dependencyGraph!.graph.nodes['ref-cenario-principal']!
    expect(cenarioAfterSwitch.plannedModel).toBe('Nano Banana 2.1')
    expect(cenarioAfterSwitch.estimatedCredits).toBe(2)
    expect(submittedModels).toEqual(['Nano Banana Pro'])
  })

  it('propaga o modelo selecionado (Nano Banana 2.1) em Modo Autônomo (todas as referências) e frames iniciais de cena, registrando modelUsed real, e bloqueia troca durante lote ativo', async () => {
    const fixture = setupSoloArtistFixture(tmpDir, owner)
    const submittedModels: string[] = []
    let pauseFirstSubmitRelease: (() => void) | null = null
    let firstSubmitEnteredResolve: (() => void) | null = null
    const firstSubmitEntered = new Promise<void>((resolve) => {
      firstSubmitEnteredResolve = resolve
    })
    let holdFirstSubmit = true

    const discoveredReal: FlowProviderModelOption[] = [
      { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, credits: 5, aspectRatios: ['16:9', '1:1'], discoveredFromProvider: true },
      { id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 2, aspectRatios: ['16:9', '1:1'], discoveredFromProvider: true },
    ]
    const mockProv = createMockFlowProvider({
      discoveredModels: discoveredReal,
      submittedModels,
      onSubmit: async () => {
        if (holdFirstSubmit) {
          holdFirstSubmit = false
          firstSubmitEnteredResolve?.()
          await new Promise<void>((resolve) => {
            pauseFirstSubmitRelease = resolve
          })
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

    const autoPassSceneQc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(input) {
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            sceneId: input.sceneId,
            sceneNumber: input.sceneNumber,
            sceneCategory: input.sceneCategory,
            inspectedVersion: input.version,
            inspectedSha256: input.generatedSha256,
            decision: 'approved',
            overallScore: 96,
            artistDecharacterized: false,
            blocksLtx25: false,
            summary: 'Frame fiel ao artista e ao cenário.',
            rejectionReasons: [],
            checkedCriteria: [
              {
                category: 'facial_identity_hair_beard',
                applicable: true,
                passed: true,
                notes: 'Identidade preservada.',
              },
            ],
            recommendedPromptPatch: null,
            inspectedBy: 'antigravity_multimodal_scene_qc',
            comparedReferences: input.referenceIngredients.map((r) => ({
              refId: r.refId,
              alias: r.alias,
              fileName: r.fileName,
              ingredientType: r.ingredientType,
            })),
          },
          correctedPrompt: null,
        }
      },
    }

    const flowSceneService = new FlowSceneAndBrollService({
      pollIntervalMs: 5,
      maxPollTimeoutMs: 5_000,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: mockProv as never,
      sceneFrameQc: autoPassSceneQc,
    })

    const autoPassQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(input) {
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: input.node.currentVersion,
            inspectedSha256: input.generatedSha256,
            decision: 'approved',
            overallScore: 95,
            summary: 'Aprovado.',
            rejectionReasons: [],
            checkedCriteria: [],
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: input.attemptNumber,
          },
          correctedPrompt: null,
        }
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService, flowSceneService }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeArtDirectionAntigravity()),
      visualQcService: autoPassQc,
      flowModelsProbeProvider: mockProv as never,
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Produção Nano 2.1',
      channelId: fixture.channel.id,
      imageModel: 'Nano Banana 2.1',
      autonomyLevel: 'autonomous_bounded',
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: created.run.id,
      projectId: created.project.id,
      slotIndex: 1,
      title: 'Estúdio 2.1',
      format: 'acoustic',
      musicalJustification: 'Intimista.',
      summaryScript: 'Acústico.',
      locations: ['Estúdio'],
      wardrobeLooks: ['Linho'],
      bandAndMicSetup: 'Solo.',
      cinematographyLanguage: '35mm.',
      artistMovementDirection: 'Calmo.',
      editingStrategy: 'Lento.',
      researchReferences: [],
      estimatedResources: { vocalScenes: 2, brollScenes: 1, estimatedFlowCredits: 20, estimatedGpuMinutes: 2 },
    })
    seedReviewedMusicTrack(created.run.id, tempRoot)
    await orchestrator.approveConcept(created.run.id, owner, concept.id, 'Aprovado')

    // Inicia lote em Modo Autônomo -> tenta trocar modelo no meio do lote -> DEVE BLOQUEAR!
    await orchestrator.startReferenceBatch(created.run.id, owner, {
      approvalMode: 'autonomous',
    })
    await firstSubmitEntered
    expect(() =>
      orchestrator.updateRunSettings(created.run.id, owner, { imageModel: 'Nano Banana Pro' }),
    ).toThrow(/andamento/i)

    // Libera lote -> conclui 100% em Modo Autônomo usando Nano Banana 2.1 em TODAS as referências!
    pauseFirstSubmitRelease?.()
    const batchDone = await waitForBatchIdle(orchestrator, created.run.id, owner)
    expect(batchDone.referenceBatch?.status).toBe('completed')
    expect(submittedModels.length).toBeGreaterThanOrEqual(6)
    expect(submittedModels.every((m) => m === 'Nano Banana 2.1')).toBe(true)

    const genNodes = Object.values(batchDone.dependencyGraph!.graph.nodes).filter(
      (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
    )
    for (const n of genNodes) {
      expect(n.lastModelUsed).toBe('Nano Banana 2.1')
      expect(n.versionHistory[0]?.modelUsed).toBe('Nano Banana 2.1')
      expect(n.autoApprovedByVisualQc).toBe(true)
    }

    // Agora gera frame inicial de cena (V01) usando o MESMO modelo selecionado da produção ('Nano Banana 2.1')!
    const sceneRes = await flowSceneService.generateSceneInitialFrame({
      requestId: `scene-frame-v01-${Date.now()}`,
      ownerUserId: owner,
      projectId: created.project.id,
      runId: created.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Medium close-up of [cantor] singing warmly inside [cenario_principal], natural light, 35mm film.',
      pertinentRefIds: ['ref-01-cantor', 'ref-cenario-principal'],
      verifyDomSelectors: false,
    })
    expect(sceneRes.status).toBe('ok')
    expect(submittedModels[submittedModels.length - 1]).toBe('Nano Banana 2.1')
    const savedFrames = aiStudioRepository
      .listSceneAssetsByRun(created.run.id, owner)
      .filter((a) => a.assetRole === 'frame_image')
    expect(savedFrames.length).toBe(1)
    expect(savedFrames[0]?.modelUsed).toBe('Nano Banana 2.1')

    // Disco cheio na hora da reserva: o frame não é enviado ao Flow.
    const submittedBefore = submittedModels.length
    diskFull = true
    try {
      const refused = await flowSceneService.generateSceneInitialFrame({
        requestId: 'scene-frame-disk-full',
        ownerUserId: owner,
        projectId: created.project.id,
        runId: created.run.id,
        sceneNumber: 1,
        sceneId: 'V01',
        prompt: 'Medium close-up of [cantor] singing warmly inside [cenario_principal], natural light, 35mm film.',
        pertinentRefIds: ['ref-01-cantor', 'ref-cenario-principal'],
        verifyDomSelectors: false,
      })
      expect(submittedModels).toHaveLength(submittedBefore)
      expect(refused.error?.code).toBe('LOCAL_PERSIST_FAILED')
      expect(aiStudioRepository.getCostLedgerByRequestId('scene-frame-disk-full')?.status).toBe('released')
    } finally {
      diskFull = false
    }
  })

  it('FAIL-CLOSED estrito: nunca substitui automaticamente por outro modelo quando o escolhido está indisponível no Google Flow (Referências, Lote Guiado/Autônomo e Frames Iniciais)', async () => {
    const fixture = setupSoloArtistFixture(tmpDir, owner)
    const submittedModels: string[] = []
    // FlowPilot retorna SOMENTE "Nano Banana Pro" — "Nano Banana 2.1" NÃO está disponível!
    const onlyProModels: FlowProviderModelOption[] = [
      { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, credits: 5, aspectRatios: ['16:9', '1:1'], discoveredFromProvider: true },
    ]
    const mockProv = createMockFlowProvider({ discoveredModels: onlyProModels, submittedModels })

    // Validação pura de catálogo + resolver estrito (SEM tabelas fixas de custo e SEM oferecer modelos indisponíveis!)
    const cat = buildAiStudioImageModelCatalog(onlyProModels, { discoveredLive: true })
    expect(cat.find((m) => m.id === 'Nano Banana Pro')?.availableInFlow).toBe(true)
    expect(cat.find((m) => m.id === 'Nano Banana 2.1')).toBeUndefined()
    const catWithSavedUnavailable = buildAiStudioImageModelCatalog(onlyProModels, {
      discoveredLive: true,
      selectedModelId: 'Nano Banana 2.1',
    })
    expect(catWithSavedUnavailable.find((m) => m.id === 'Nano Banana 2.1')?.availableInFlow).toBe(false)
    const strictCheck = resolveStrictRequestedImageModel('Nano Banana 2.1', onlyProModels)
    expect(strictCheck.ok).toBe(false)
    if (!strictCheck.ok) {
      expect(strictCheck.code).toBe('FLOW_IMAGE_MODEL_UNAVAILABLE')
      expect(strictCheck.message).toContain('Nano Banana 2.1')
      expect(strictCheck.message).toContain('Nano Banana Pro')
    }
    const unavailableEstimate = estimateCreditsPerImageForModel('Nano Banana 2.1', catWithSavedUnavailable)
    expect(unavailableEstimate.creditsPerImage).toBeNull()
    expect(unavailableEstimate.pricingStatus).toBe('unknown')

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
    const autoPassSceneQc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(input) {
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            sceneId: input.sceneId,
            sceneNumber: input.sceneNumber,
            sceneCategory: input.sceneCategory,
            inspectedVersion: input.version,
            inspectedSha256: input.generatedSha256,
            decision: 'approved',
            overallScore: 96,
            artistDecharacterized: false,
            blocksLtx25: false,
            summary: 'Frame fiel ao artista e ao cenário.',
            rejectionReasons: [],
            checkedCriteria: [
              {
                category: 'facial_identity_hair_beard',
                applicable: true,
                passed: true,
                notes: 'Identidade preservada.',
              },
            ],
            recommendedPromptPatch: null,
            inspectedBy: 'antigravity_multimodal_scene_qc',
            comparedReferences: input.referenceIngredients.map((r) => ({
              refId: r.refId,
              alias: r.alias,
              fileName: r.fileName,
              ingredientType: r.ingredientType,
            })),
          },
          correctedPrompt: null,
        }
      },
    }

    const flowSceneService = new FlowSceneAndBrollService({
      pollIntervalMs: 5,
      maxPollTimeoutMs: 5_000,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      provider: mockProv as never,
      sceneFrameQc: autoPassSceneQc,
    })

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService, flowSceneService }),
      artDirectionService: new AiStudioArtDirectionService(makeFakeArtDirectionAntigravity()),
      flowModelsProbeProvider: mockProv as never,
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Fail Closed 2.1 Indisponível',
      channelId: fixture.channel.id,
      imageModel: 'Nano Banana 2.1',
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: created.run.id,
      projectId: created.project.id,
      slotIndex: 1,
      title: 'Teste Indisponível',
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
      estimatedResources: { vocalScenes: 2, brollScenes: 1, estimatedFlowCredits: 15, estimatedGpuMinutes: 2 },
    })
    seedReviewedMusicTrack(created.run.id, tempRoot)
    await orchestrator.approveConcept(created.run.id, owner, concept.id, 'Aprovado')

    // 1. Lote em Modo Autônomo pausa imediatamente com erro claro e ZERO envios/créditos
    await orchestrator.startReferenceBatch(created.run.id, owner, {
      approvalMode: 'autonomous',
    })
    const afterAutoFail = await waitForBatchIdle(orchestrator, created.run.id, owner)
    expect(afterAutoFail.referenceBatch?.status).toBe('paused')
    expect(afterAutoFail.referenceBatch?.errorMessage).toContain('FLOW_IMAGE_MODEL_UNAVAILABLE')
    expect(afterAutoFail.referenceBatch?.errorMessage).toContain('Nano Banana 2.1')
    expect(submittedModels.length).toBe(0)

    // 2. Lote em Modo Guiado também pausa imediatamente sem fallback
    await orchestrator.startReferenceBatch(created.run.id, owner, {
      approvalMode: 'guided',
    })
    const afterGuidedFail = await waitForBatchIdle(orchestrator, created.run.id, owner)
    expect(afterGuidedFail.referenceBatch?.status).toBe('paused')
    expect(afterGuidedFail.referenceBatch?.errorMessage).toContain('FLOW_IMAGE_MODEL_UNAVAILABLE')
    expect(submittedModels.length).toBe(0)

    // 3. Frame inicial de cena também bloqueia com FLOW_IMAGE_MODEL_UNAVAILABLE (nunca cai em caps.image.models[0]!)
    // Aprova os nós geráveis manualmente com arquivos distintos + SHA-256 real só para chegar ao check de modelo da cena
    const gRec = aiStudioRepository.getVisualDependencyGraph(created.run.id, owner)!
    for (const node of Object.values(gRec.graph.nodes)) {
      if (node.nodeKind === 'permanent_singer_identity' || node.nodeKind === 'permanent_band_identity') continue
      const dummyPath = path.join(tmpDir, `${node.refId}_dummy.png`)
      const buf = Buffer.concat([PNG_1X1, Buffer.from(`:${node.refId}`)])
      fs.writeFileSync(dummyPath, buf)
      const sha = crypto.createHash('sha256').update(buf).digest('hex')
      node.status = 'approved'
      node.visuallyApprovedByHuman = true
      node.lockedByHuman = true
      node.currentLocalPath = dummyPath
      node.currentSha256 = sha
      node.currentVersion = 1
    }
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: created.project.id,
      runId: created.run.id,
      graph: gRec.graph,
    })

    const sceneFail = await flowSceneService.generateSceneInitialFrame({
      requestId: `scene-fail-21-${Date.now()}`,
      ownerUserId: owner,
      projectId: created.project.id,
      runId: created.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Medium close-up of [cantor] singing warmly inside [cenario_principal], 35mm.',
      pertinentRefIds: ['ref-01-cantor', 'ref-cenario-principal'],
      verifyDomSelectors: false,
    })
    expect(sceneFail.status).toBe('fatal_error')
    expect(sceneFail.error?.code).toBe('FLOW_IMAGE_MODEL_UNAVAILABLE')
    expect(sceneFail.error?.message).toContain('Nano Banana 2.1')
    expect(submittedModels.length).toBe(0)
    expect(aiStudioRepository.getRunConsumptionSummary(created.run.id).flowCreditsConsumed).toBe(0)
  })
})
