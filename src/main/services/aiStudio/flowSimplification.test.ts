import crypto from 'node:crypto'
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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-flow-simplification-test.db'),
}))

import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import type {
  ReferenceVisualQcEvaluator,
  ReferenceVisualQcInput,
  ReferenceVisualQcResult,
  SceneFrameVisualQcEvaluator,
} from './ReferenceVisualQcService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import type { FlowProviderJobResult } from '../flow/video/FlowProvider'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'
import { resetFlowPreflightCacheForTests } from '../flow/flowPreflightCache'
import { invalidateFlowSelftestCache } from '../flow/flowPilotIdleGate'
import { resetFlowSessionProbesForTest } from '../flow/flowSessionArbitrator'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'

function makeBaseFlowProbeMethods(profileDir: string) {
  return {
    async getHealth() {
      const rev = getDefaultFlowCompatStore().getActiveRevision()
      return {
        ok: true,
        version: '0.1.5',
        compatHeader: rev,
        atlasCompat: { hookVersion: '6.1.0', headerValue: rev, activeRules: [], unmatchedRules: [] },
      }
    },
    async runSelftest() {
      return { passed: true, checks: [{ name: 'ingredients_attach', passed: true, detail: 'ok' }] }
    },
    async runDoctor() {
      return {
        chromeRunning: true,
        connected: true,
        signedIn: true,
        profileDir,
        message: 'OK',
        acceptUploadRights: false,
      }
    },
    async getStatus() {
      return {
        providerId: 'flowpilot',
        kind: 'local_http' as const,
        label: 'FlowPilot',
        isMock: false,
        connected: true,
        authenticated: true,
        message: 'ok',
      }
    },
  }
}
import {
  buildFlowAccountCapabilitiesSnapshot,
  canonicalizeFlowModelName,
  extractFlowModelNotice,
  isLegacyArtificialFlowFinancialBlock,
  matchFlowModelOption,
  resolveStrictVideoModelForAccount,
} from '../../../shared/aiStudio/flowAccountCapabilities'
import {
  buildAiStudioImageModelCatalog,
  resolveStrictRequestedImageModel,
} from '../../../shared/aiStudio/flowImageModels'
import {
  resolveRunBrollModel,
  resolveRunReferenceImageModel,
  resolveRunSceneImageModel,
} from '../../../shared/aiStudio/types'
import type {
  VisualDependencyGraphState,
  VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { buildCreateRunPayload, DEFAULT_CREATION_PREFERENCES } from '../../../renderer/components/aiStudio/studio/studioDomain'
import { ensureAiStudioProjectLayout } from './projectWorkspaceLayout'

function makeUniquePng(tag: string): Buffer {
  const base = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  )
  const payload = Buffer.from(`tag\0${tag}`, 'utf8')
  const len = Buffer.alloc(4)
  len.writeUInt32BE(payload.length, 0)
  const type = Buffer.from('tEXt', 'ascii')
  const crc = Buffer.alloc(4)
  return Buffer.concat([
    base.subarray(0, base.length - 12),
    len,
    type,
    payload,
    crc,
    base.subarray(base.length - 12),
  ])
}

async function waitFor(predicate: () => boolean, timeoutMs = 8_000, stepMs = 15): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, stepMs))
  }
  throw new Error(`Timeout (${timeoutMs}ms) esperando condição no teste de simplificação Google Flow`)
}

function makeApprovingRefQc(): ReferenceVisualQcEvaluator {
  return {
    async evaluateReferenceImage(input: ReferenceVisualQcInput): Promise<ReferenceVisualQcResult> {
      return {
        report: {
          inspectedAt: new Date().toISOString(),
          refId: input.node.refId,
          inspectedVersion: input.version,
          inspectedSha256: input.generatedSha256,
          decision: 'approved',
          overallScore: 96,
          identityConsistencyScore: 97,
          wardrobeConsistencyScore: 95,
          environmentConsistencyScore: 96,
          visualQualityScore: 95,
          summary: 'Aprovado no QC visual.',
          rejectionReasons: [],
          checkedCriteria: [],
          recommendedPromptPatch: null,
          inspectedBy: 'antigravity_multimodal_qc',
          comparedReferences: [],
        },
        correctedPrompt: null,
      }
    },
  }
}

function makeApprovingFrameQc(): SceneFrameVisualQcEvaluator {
  return {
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
          overallScore: 95,
          artistDecharacterized: false,
          blocksLtx25: false,
          summary: 'Frame aprovado.',
          rejectionReasons: [],
          checkedCriteria: [],
          recommendedPromptPatch: null,
          inspectedBy: 'antigravity_multimodal_scene_qc',
          comparedReferences: [],
        },
        correctedPrompt: null,
      }
    },
  }
}

function makeRefNode(refId: string, label: string, prompt: string, plannedModel = 'Nano Banana Pro'): VisualReferenceDependencyNode {
  const now = new Date().toISOString()
  return {
    refId,
    label,
    entityKey: refId,
    nodeKind: 'scenario_perspective',
    category: 'cenario',
    role: label,
    upstreamRefIds: [],
    downstreamRefIds: [],
    status: 'pending',
    lockedForProduction: false,
    visuallyApprovedByHuman: false,
    lockedByHuman: false,
    currentVersion: 0,
    currentLocalPath: null,
    currentRelativePath: null,
    currentSha256: null,
    currentFileSize: null,
    currentMimeType: null,
    flowImageMetaId: null,
    externalJobId: null,
    sourceOrigins: [],
    plannedPrompt: prompt,
    plannedPromptPtSummary: label,
    plannedModel,
    aspectRatio: '16:9',
    versionHistory: [],
    staleUpstream: false,
    staleNotices: [],
    createdAt: now,
    updatedAt: now,
  }
}

function seedTwoRefProduction(opts: {
  owner: string
  title: string
  flowProjectId: string
  referenceImageModel?: string
  sceneImageModel?: string
  brollModel?: string
}) {
  const ch = channelRepository.create({ name: `Artista ${opts.title}`, color: '#6366f1' })
  const projDir = path.join(tempRoot, `proj-${opts.title}-${Date.now()}-${Math.random().toString(16).slice(2, 6)}`)
  ensureAiStudioProjectLayout(projDir)
  const proj = projectRepository.create({
    name: opts.title,
    projectType: 'music',
    channelId: ch.id,
    projectFolderPath: projDir,
  })
  const refModel = opts.referenceImageModel ?? 'Nano Banana Pro'
  const sceneModel = opts.sceneImageModel ?? 'Nano Banana 2.1'
  const brollModel = opts.brollModel ?? 'Veo 3.1 - Fast'
  const run = aiStudioRepository.createRun({
    ownerUserId: opts.owner,
    projectId: proj.id,
    channelId: ch.id,
    workspaceFolderPath: projDir,
    imageModel: refModel,
    brollModel,
    productionConfig: {
      referenceImageModel: refModel,
      sceneImageModel: sceneModel,
      flowModality: 'auto',
      flowDownloadQuality: 'original',
    },
    autonomyLevel: 'autonomous_bounded',
    productionState: 'reference_review',
    language: 'pt-BR',
  })
  const nodeA = makeRefNode('ref-a', 'Cenário A', 'Wide warm wooden acoustic stage in golden sunlight, 35mm cinematic, no people.', refModel)
  const nodeB = makeRefNode('ref-b', 'Cenário B', 'Close textured wooden room corner with soft morning light, 50mm lens, no people.', refModel)
  const graph: VisualDependencyGraphState = {
    projectId: proj.id,
    runId: run.id,
    schemaVersion: '1.0.0',
    nodes: { 'ref-a': nodeA, 'ref-b': nodeB },
    scenes: {},
    updatedAt: new Date().toISOString(),
  }
  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: opts.owner,
    projectId: proj.id,
    runId: run.id,
    graph,
    flowProjectId: opts.flowProjectId,
    flowProjectTitle: `Atlas — ${opts.title}`,
  })
  return { channel: ch, project: proj, run, projDir }
}

describe('Atlas Studio — Simplificação da Integração Google Flow (11 cenários obrigatórios)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-simplification-'))
    activeDb = await createIsolatedTestDb()
    resetFlowPreflightCacheForTests()
    invalidateFlowSelftestCache()
    resetFlowSessionProbesForTest()
  })

  afterEach(() => {
    resetFlowPreflightCacheForTests()
    invalidateFlowSelftestCache()
    resetFlowSessionProbesForTest()
    activeDb = null
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('Cenário 1: detecção dinâmica de novos modelos não-hardcoded, plano real (ou null quando ausente) e custo desconhecido honesto', () => {
    // 1a. Conta com plano informado, modelos novos nunca vistos e um modelo com custo desconhecido
    const dynImgModels = [
      { id: 'Nano Banana 3 Ultra', label: 'Nano Banana 3 Ultra', supportsImage: true, discoveredFromProvider: true, credits: 0, resolutions: ['1K', '2K'], aspectRatios: ['16:9', '9:16'] },
      { id: 'Imagen 5 Studio', label: 'Imagen 5 Studio', supportsImage: true, discoveredFromProvider: true, credits: undefined, resolutions: ['2K'], aspectRatios: ['16:9'] },
    ]
    const dynVidModels = [
      { id: 'Veo 4 - Cinema [Lower Priority]', label: 'Veo 4 - Cinema [Lower Priority]', supportsVideo: true, discoveredFromProvider: true, credits: 0, durations: [5, 8], resolutions: ['720p', '1080p'] },
      { id: 'Veo 4 - Fast', label: 'Veo 4 - Fast', supportsVideo: true, discoveredFromProvider: true, credits: 15, durations: [5, 8], resolutions: ['720p', '1080p'] },
    ]
    const snapWithPlan = buildFlowAccountCapabilitiesSnapshot({
      trigger: 'manual_refresh',
      connected: true,
      authenticated: true,
      credits: {
        planName: 'Google AI Ultra',
        benefits: ['Lower Priority 0 créditos', '1080p Upscale'],
        flowBalance: { credits: 4500 },
        maxCreditsPerJob: 40,
        monthlyCreditLimit: 12500,
        monthTotal: 300,
        remaining: 12200,
      },
      capabilities: {
        providerId: 'flowpilot',
        providerKind: 'local_http',
        providerLabel: 'FlowPilot',
        isMock: false,
        connected: true,
        authenticated: true,
        supportsCancelJob: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        profileDir: 'C:\\Users\\Test\\.flowpilot\\ultra',
        image: {
          supported: true,
          supportsReferenceImages: true,
          models: dynImgModels,
          discoveredModels: dynImgModels,
          aspectRatios: ['16:9', '9:16'],
          maxVariants: 4,
        },
        directVideo: {
          supported: true,
          supportsReferenceImages: true,
          models: dynVidModels,
          discoveredModels: dynVidModels,
          durations: [5, 8],
          aspectRatios: ['16:9'],
          resolutions: ['720p', '1080p'],
        },
        imageToVideo: {
          supported: true,
          supportsReferenceImages: true,
          models: dynVidModels,
          discoveredModels: dynVidModels,
          durations: [5, 8],
          aspectRatios: ['16:9'],
          resolutions: ['720p', '1080p'],
        },
      } as never,
    })

    expect(snapWithPlan.planName).toBe('Google AI Ultra')
    expect(snapWithPlan.planBenefits).toEqual(['Lower Priority 0 créditos', '1080p Upscale'])
    expect(snapWithPlan.imageModels.map((m) => m.id)).toEqual(['Imagen 5 Studio', 'Nano Banana 3 Ultra'])
    expect(snapWithPlan.videoModels.map((m) => m.id)).toContain('Veo 4 - Cinema [Lower Priority]')
    expect(snapWithPlan.videoModels.map((m) => m.id)).toContain('Veo 4 - Fast')
    // Custo desconhecido NÃO vira 0
    const unknownImg = snapWithPlan.imageModels.find((m) => m.id === 'Imagen 5 Studio')
    expect(unknownImg?.pricingStatus).toBe('unknown')
    expect(unknownImg?.confirmedCredits).toBeNull()

    // Catálogo de UI aceita modelos dinâmicos sem restringir a lista fixa
    const uiCatalog = buildAiStudioImageModelCatalog(snapWithPlan.imageModels.map((m) => ({
      id: m.id,
      label: m.label,
      credits: m.confirmedCredits ?? undefined,
      aspectRatios: m.aspectRatios,
      resolutions: m.resolutions,
    })))
    expect(uiCatalog.map((m) => m.id)).toContain('Nano Banana 3 Ultra')
    expect(uiCatalog.map((m) => m.id)).toContain('Imagen 5 Studio')

    // 1b. Quando o provedor NÃO informa o nome do plano, retorna null (jamais inventa "Pro"/"Ultra")
    const snapNoPlan = buildFlowAccountCapabilitiesSnapshot({
      trigger: 'manual_refresh',
      connected: true,
      authenticated: true,
      credits: { flowBalance: { credits: 120 } },
      capabilities: {
        providerId: 'flowpilot',
        providerKind: 'local_http',
        providerLabel: 'FlowPilot',
        isMock: false,
        connected: true,
        authenticated: true,
        image: {
          supported: true,
          models: [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', discoveredFromProvider: true, credits: 0 }],
          discoveredModels: [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', discoveredFromProvider: true, credits: 0 }],
          aspectRatios: ['16:9'],
          maxVariants: 2,
        },
        directVideo: { supported: false, models: [], durations: [], aspectRatios: [], resolutions: [] },
        imageToVideo: { supported: false, models: [], durations: [], aspectRatios: [], resolutions: [] },
      } as never,
    })
    expect(snapNoPlan.planName).toBeNull()
    expect(snapNoPlan.planBenefits).toEqual([])
  })

  it('Cenário 2: renomeações/avisos do Google (Legacy, Deprecated, datas, New) são reconhecidos sem quebrar seletores e SEM fallback silencioso', () => {
    const providerImages = [
      { id: 'Nano Banana Pro (Legacy)', label: 'Nano Banana Pro (Legacy)', credits: 0, supportsImage: true },
      { id: 'Nano Banana 2.1 · Deprecated Mar 2027', label: 'Nano Banana 2.1 · Deprecated Mar 2027', credits: 2, supportsImage: true },
    ]
    const providerVideos = [
      { id: 'Veo 3.1 - Lite [Lower Priority] (New)', label: 'Veo 3.1 - Lite [Lower Priority] (New)', credits: 0, supportsVideo: true },
      { id: 'Veo 3.1 - Fast (Deprecated - Jun 2027)', label: 'Veo 3.1 - Fast (Deprecated - Jun 2027)', credits: 15, supportsVideo: true },
    ]

    expect(canonicalizeFlowModelName('Nano Banana Pro (Legacy)')).toBe('nano banana pro')
    expect(canonicalizeFlowModelName('Nano Banana Pro Leaving Dec 22')).toBe('nano banana pro')
    expect(extractFlowModelNotice('Nano Banana Pro (Legacy)')).toMatch(/legacy/i)
    expect(extractFlowModelNotice('Nano Banana Pro Leaving Dec 22')).toMatch(/Leaving Dec 22/i)
    expect(extractFlowModelNotice('Nano Banana 2.1 · Deprecated Mar 2027')).toMatch(/Deprecated Mar 2027/i)

    // Match resiliente de modelos renomeados (incluindo sufixo sem parênteses "Leaving Dec 22" do Flow dez/2026)
    const matchedLeaving = matchFlowModelOption('Nano Banana Pro', [
      { id: 'Nano Banana Pro Leaving Dec 22', label: 'Nano Banana Pro Leaving Dec 22', credits: 0, supportsImage: true },
    ])
    expect(matchedLeaving?.id).toBe('Nano Banana Pro Leaving Dec 22')

    // Modelos marcados para saída ("Leaving Dec 22") são omitidos do catálogo ativo quando existem modelos ativos
    const filteredCatalog = buildAiStudioImageModelCatalog(
      [
        { id: 'Nano Banana Pro Leaving Dec 22', label: 'Nano Banana Pro Leaving Dec 22', credits: 0, supportsImage: true, supportsVideo: false, supportsDirectVideo: false, supportsImageToVideo: false, supportsReferenceImages: true, durations: [], aspectRatios: ['16:9'], resolutions: [], maxImageVariants: 4, discoveredFromProvider: true },
        { id: 'Nano Banana 3', label: 'Nano Banana 3', credits: 0, supportsImage: true, supportsVideo: false, supportsDirectVideo: false, supportsImageToVideo: false, supportsReferenceImages: true, durations: [], aspectRatios: ['16:9'], resolutions: [], maxImageVariants: 4, discoveredFromProvider: true },
        { id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', credits: 0, supportsImage: true, supportsVideo: false, supportsDirectVideo: false, supportsImageToVideo: false, supportsReferenceImages: true, durations: [], aspectRatios: ['16:9'], resolutions: [], maxImageVariants: 4, discoveredFromProvider: true },
        { id: 'Nano Banana 2 Lite', label: 'Nano Banana 2 Lite', credits: 0, supportsImage: true, supportsVideo: false, supportsDirectVideo: false, supportsImageToVideo: false, supportsReferenceImages: true, durations: [], aspectRatios: ['16:9'], resolutions: [], maxImageVariants: 4, discoveredFromProvider: true },
      ],
      { discoveredLive: true },
    )
    expect(filteredCatalog.map((m) => m.id)).toEqual([
      'Nano Banana 3',
      'Nano Banana 2.1',
      'Nano Banana 2 Lite',
    ])
    const matchedPro = matchFlowModelOption('Nano Banana Pro', providerImages)
    expect(matchedPro?.id).toBe('Nano Banana Pro (Legacy)')

    const matched21 = matchFlowModelOption('Nano Banana 2.1', providerImages)
    expect(matched21?.id).toBe('Nano Banana 2.1 · Deprecated Mar 2027')

    const strictImg = resolveStrictRequestedImageModel('Nano Banana Pro', providerImages)
    expect(strictImg.ok).toBe(true)
    if (strictImg.ok) {
      expect(strictImg.model.id).toBe('Nano Banana Pro (Legacy)')
    }

    const strictVidLp = resolveStrictVideoModelForAccount('Veo 3.1 - Lite [Lower Priority]', providerVideos)
    expect(strictVidLp.ok).toBe(true)
    if (strictVidLp.ok) {
      expect(strictVidLp.model.id).toBe('Veo 3.1 - Lite [Lower Priority] (New)')
    }

    // ZERO fallback silencioso: modelo diferente ou modalidade diferente (Lower Priority ↔ padrão) JAMAIS casa!
    expect(matchFlowModelOption('Nano Banana 3', providerImages)).toBeNull()
    expect(matchFlowModelOption('Veo 3.1 - Lite', providerVideos)).toBeNull()
    const strictUnavailable = resolveStrictVideoModelForAccount('Veo 3.1 - Lite', providerVideos)
    expect(strictUnavailable.ok).toBe(false)
    if (!strictUnavailable.ok) {
      expect(strictUnavailable.code).toBe('FLOW_VIDEO_MODEL_UNAVAILABLE')
    }
  })

  it('Cenário 3 & 4: seleção independente dos 3 modelos por produção, alteração posterior só para futuras gerações e modelOverride na regeneração individual', async () => {
    const owner = 'owner-3-models'
    const submittedImageModels: Array<{ model: string; prompt: string }> = []
    const submittedVideoModels: string[] = []
    let seq = 0

    const mockProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'FlowPilot Mock',
      ...makeBaseFlowProbeMethods('C:\\Users\\Test\\.flowpilot\\three-models'),
      capabilities: async () => {
        const imgModels = [
          { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, discoveredFromProvider: true, credits: 0, aspectRatios: ['16:9'] },
          { id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, discoveredFromProvider: true, credits: 0, aspectRatios: ['16:9'] },
          { id: 'Nano Banana 3 Ultra', label: 'Nano Banana 3 Ultra', supportsImage: true, discoveredFromProvider: true, credits: 4, aspectRatios: ['16:9'] },
        ]
        const vidModels = [
          { id: 'Veo 3.1 - Fast', label: 'Veo 3.1 - Fast', supportsVideo: true, discoveredFromProvider: true, credits: 15, durations: [6, 8], resolutions: ['720p'] },
          { id: 'Veo 3.1 - Quality', label: 'Veo 3.1 - Quality', supportsVideo: true, discoveredFromProvider: true, credits: 30, durations: [6, 8], resolutions: ['720p'] },
        ]
        return {
          providerId: 'flowpilot',
          providerKind: 'local_http',
          providerLabel: 'FlowPilot Mock',
          isMock: false,
          connected: true,
          authenticated: true,
          profileDir: 'C:\\Users\\Test\\.flowpilot\\three-models',
          image: { supported: true, supportsReferenceImages: true, models: imgModels, discoveredModels: imgModels, aspectRatios: ['16:9'], maxVariants: 4 },
          directVideo: { supported: true, supportsReferenceImages: true, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          imageToVideo: { supported: true, supportsReferenceImages: true, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          credits: { flowBalance: { credits: 2000 } },
          discoveredAt: new Date().toISOString(),
        }
      },
      getCredits: async () => ({ signedIn: true, flowBalance: { credits: 2000 } }),
      listFlowProjects: async () => [{ id: 'fp-3models', title: 'Atlas — ThreeModels', url: 'https://labs.google/fx/project/fp-3models' }],
      listJobs: async () => [],
      submitImage: async (req: { settings?: { imageModel?: string; model?: string }; model?: string; prompt: string }) => {
        seq += 1
        submittedImageModels.push({ model: req.settings?.imageModel || req.settings?.model || req.model || '', prompt: req.prompt })
        return { externalJobId: `img-job-${seq}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-3models' }
      },
      submitVideo: async (req: { settings?: { videoModel?: string; model?: string }; model?: string }) => {
        seq += 1
        submittedVideoModels.push(req.settings?.videoModel || req.settings?.model || req.model || '')
        return { externalJobId: `vid-job-${seq}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-3models' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: id.startsWith('vid-') ? 15 : 0,
        flowProjectId: 'fp-3models',
        finishedAt: new Date().toISOString(),
        assets: [
          {
            id: `media-${id}`,
            uri: `/jobs/${id}/files/0`,
            mimeType: id.startsWith('vid-') ? 'video/mp4' : 'image/png',
            metadata: { mediaId: `media-${id}` },
          },
        ],
      }),
      downloadAsset: async (asset: { mimeType?: string }, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf =
          asset.mimeType === 'video/mp4'
            ? Buffer.from(`fake-mp4-${Date.now()}-${Math.random()}`)
            : makeUniquePng(`${path.basename(dest)}-${Date.now()}-${Math.random()}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: asset.mimeType || 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const flowRefService = new FlowReferenceGenerationService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const flowSceneService = new FlowSceneAndBrollService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      sceneFrameQc: makeApprovingFrameQc(),
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService, flowSceneService }),
      visualQcService: makeApprovingRefQc(),
      sceneFrameQcService: makeApprovingFrameQc(),
      sceneFrameInterSceneDelayMs: 0,
      flowModelsProbeProvider: mockProvider as never,
      flowCapabilitiesCacheFilePath: null,
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 2 }),
    })

    // Verifica helper de criação do formulário Nova produção com 3 modelos distintos
    const createPayload = buildCreateRunPayload({
      projectId: null,
      projectName: 'Clipe 3 Modelos',
      channelId: null,
      audioFilePath: null,
      officialLyrics: '',
      sunoStyle: 'Worship',
      projectFolderPath: path.join(tempRoot, 'three-models-proj'),
      presentationStyle: DEFAULT_CREATION_PREFERENCES.presentationStyle,
      editorialFormat: DEFAULT_CREATION_PREFERENCES.editorialFormat,
      stageOptions: DEFAULT_CREATION_PREFERENCES.stageOptions,
      customNotes: '',
      aspectRatio: '16:9',
      imageModel: 'Nano Banana Pro',
      referenceImageModel: 'Nano Banana Pro',
      sceneImageModel: 'Nano Banana 2.1',
      brollModel: 'Veo 3.1 - Fast',
      autonomyLevel: 'concept_and_refs',
    })
    expect(createPayload.referenceImageModel).toBe('Nano Banana Pro')
    expect(createPayload.sceneImageModel).toBe('Nano Banana 2.1')
    expect(createPayload.brollModel).toBe('Veo 3.1 - Fast')

    const created = await orchestrator.createProductionRun({
      ...createPayload,
      ownerUserId: owner,
    })
    expect(resolveRunReferenceImageModel(created.run)).toBe('Nano Banana Pro')
    expect(resolveRunSceneImageModel(created.run)).toBe('Nano Banana 2.1')
    expect(resolveRunBrollModel(created.run)).toBe('Veo 3.1 - Fast')

    // Sementeia 2 referências + 1 cena B-roll no run criado
    const graph: VisualDependencyGraphState = {
      version: 1,
      generatedAt: new Date().toISOString(),
      nodes: {
        'ref-a': makeRefNode('ref-a', 'Cenário A', 'Warm sunlit stage perspective A, 35mm film, no people.', 'Nano Banana Pro'),
        'ref-b': makeRefNode('ref-b', 'Cenário B', 'Warm sunlit stage perspective B, 50mm film, no people.', 'Nano Banana Pro'),
      },
    }
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: created.project.id,
      runId: created.run.id,
      graph,
      flowProjectId: 'fp-3models',
      flowProjectTitle: 'Atlas — ThreeModels',
    })
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: created.project.id,
      runId: created.run.id,
      scenes: [
        {
          sceneId: 'B01',
          sceneNumber: 1,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'Empty sunlit acoustic sanctuary window, golden dust motes, 35mm cinematic.',
          ltxPrompt: '',
          veoPrompt: 'Gentle slow push-in toward warm sunlit window with floating golden dust.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: [],
          },
        },
      ],
    })

    // 1) Gera ref-a -> usa referenceImageModel ('Nano Banana Pro')
    await orchestrator.enqueueGeneration(created.run.id, owner, {
      kind: 'reference_image',
      referenceId: 'ref-a',
    })
    await waitFor(() => Boolean(aiStudioRepository.getVisualDependencyGraph(created.run.id, owner)?.graph.nodes['ref-a']?.currentLocalPath))
    expect(submittedImageModels[0]?.model).toBe('Nano Banana Pro')
    const refAFileBeforeSwitch = aiStudioRepository.getVisualDependencyGraph(created.run.id, owner)!.graph.nodes['ref-a']!.currentLocalPath!
    expect(fs.existsSync(refAFileBeforeSwitch)).toBe(true)

    // Aprova ref-a para liberar geração de frame da cena B01
    await orchestrator.approveAndLockReference(created.run.id, owner, 'ref-a', 'Referência aprovada na revisão')

    // 2) Gera frame da cena B01 -> usa sceneImageModel ('Nano Banana 2.1')!
    await orchestrator.enqueueGeneration(created.run.id, owner, {
      kind: 'scene_frame',
      sceneNumber: 1,
      sceneId: 'B01',
    })
    await waitFor(() => aiStudioRepository.listSceneAssetsByRun(created.run.id, owner).some((a) => a.assetRole === 'frame_image'))
    expect(submittedImageModels[1]?.model).toBe('Nano Banana 2.1')

    // Aprova frame da cena B01 e gera vídeo B-roll -> usa brollModel ('Veo 3.1 - Fast')!
    const b01Frame = aiStudioRepository.listSceneAssetsByRun(created.run.id, owner).find((a) => a.assetRole === 'frame_image')!
    await orchestrator.reviewSceneAsset(created.run.id, owner, b01Frame.id, 'approved', true)
    await orchestrator.enqueueGeneration(created.run.id, owner, {
      kind: 'broll_video',
      sceneNumber: 1,
      sceneId: 'B01',
    })
    await waitFor(() => aiStudioRepository.listSceneAssetsByRun(created.run.id, owner).some((a) => a.assetRole === 'broll_video'))
    expect(submittedVideoModels[0]).toBe('Veo 3.1 - Fast')

    // 3) Alteração posterior dos modelos -> vale SOMENTE para futuras gerações, preservando ref-a intacta!
    const updatedSnap = orchestrator.updateRunSettings(created.run.id, owner, {
      referenceImageModel: 'Nano Banana 3 Ultra',
      sceneImageModel: 'Nano Banana Pro',
      brollModel: 'Veo 3.1 - Quality',
    })
    expect(resolveRunReferenceImageModel(updatedSnap.run)).toBe('Nano Banana 3 Ultra')
    expect(resolveRunSceneImageModel(updatedSnap.run)).toBe('Nano Banana Pro')
    expect(resolveRunBrollModel(updatedSnap.run)).toBe('Veo 3.1 - Quality')
    expect(fs.existsSync(refAFileBeforeSwitch)).toBe(true)
    expect(updatedSnap.dependencyGraph?.graph.nodes['ref-a']?.currentLocalPath).toBe(refAFileBeforeSwitch)

    // ref-b (geração futura) usa o novo referenceImageModel ('Nano Banana 3 Ultra')
    await orchestrator.enqueueGeneration(created.run.id, owner, {
      kind: 'reference_image',
      referenceId: 'ref-b',
    })
    await waitFor(() => Boolean(aiStudioRepository.getVisualDependencyGraph(created.run.id, owner)?.graph.nodes['ref-b']?.currentLocalPath))
    expect(submittedImageModels[2]?.model).toBe('Nano Banana 3 Ultra')

    // 4) Regeneração individual com modelOverride -> usa 'Nano Banana 2.1' só nesta regeneração sem mudar o padrão!
    await orchestrator.enqueueGeneration(created.run.id, owner, {
      kind: 'reference_image',
      referenceId: 'ref-b',
      modelOverride: 'Nano Banana 2.1',
      requestNewVersion: true,
    })
    await waitFor(() => submittedImageModels.length >= 4)
    expect(submittedImageModels[3]?.model).toBe('Nano Banana 2.1')
    expect(resolveRunReferenceImageModel(aiStudioRepository.getRun(created.run.id)!)).toBe('Nano Banana 3 Ultra')
  })

  it('Cenário 5, 6 & 7: consumo paralelo de terceiros na conta compartilhada, variação de saldo global, custo desconhecido e geração gratuita sem bloqueios', async () => {
    const owner = 'owner-shared-acct'
    const fx = seedTwoRefProduction({
      owner,
      title: 'ContaCompartilhada',
      flowProjectId: 'fp-shared-1',
      referenceImageModel: 'Nano Banana Pro',
    })

    // Saldo global despenca -500 créditos durante a geração por terceiros usando a mesma conta Google!
    let balance = 1000
    let jobSeq = 0
    const provider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'SharedAccountMock',
      ...makeBaseFlowProbeMethods('C:\\Users\\Test\\.flowpilot\\shared'),
      capabilities: async () => {
        const imgModels = [
          { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, discoveredFromProvider: true, credits: undefined, aspectRatios: ['16:9'] },
        ]
        return {
          providerId: 'flowpilot',
          providerKind: 'local_http',
          providerLabel: 'SharedAccountMock',
          isMock: false,
          connected: true,
          authenticated: true,
          profileDir: 'C:\\Users\\Test\\.flowpilot\\shared',
          image: { supported: true, models: imgModels, discoveredModels: imgModels, aspectRatios: ['16:9'], maxVariants: 4 },
          directVideo: { supported: false, models: [], discoveredModels: [], durations: [], aspectRatios: [], resolutions: [] },
          imageToVideo: { supported: false, models: [], discoveredModels: [], durations: [], aspectRatios: [], resolutions: [] },
          credits: { flowBalance: { credits: balance } },
          discoveredAt: new Date().toISOString(),
        }
      },
      getCredits: async () => ({ signedIn: true, flowBalance: { credits: balance } }),
      listFlowProjects: async () => [{ id: 'fp-shared-1', title: 'Atlas — ContaCompartilhada', url: 'https://labs.google/fx/project/fp-shared-1' }],
      listJobs: async () => [],
      submitImage: async () => {
        jobSeq += 1
        if (jobSeq === 1) {
          balance = 500 // Terceiro gastou 500 créditos fora do Atlas DURANTE a geração #1!
        }
        return { externalJobId: `shared-job-${jobSeq}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-shared-1' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        // Job #1 gratuito confirmado (0 créditos), Job #2 sem custo reportado (undefined -> unknown)
        creditsUsed: id === 'shared-job-1' ? 0 : undefined,
        flowProjectId: 'fp-shared-1',
        finishedAt: new Date().toISOString(),
        assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeUniquePng(`${path.basename(dest)}-${Date.now()}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const flowRefService = new FlowReferenceGenerationService({
      provider: provider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService }),
      visualQcService: makeApprovingRefQc(),
      flowModelsProbeProvider: provider as never,
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 1 }),
    })

    await orchestrator.startReferenceBatch(fx.run.id, owner, { approvalMode: 'autonomous' })
    await waitFor(() => orchestrator.getWorkspaceSnapshot(fx.run.id, owner).referenceBatch?.status === 'completed')

    const snap = orchestrator.getWorkspaceSnapshot(fx.run.id, owner)
    expect(snap.referenceBatch?.status).toBe('completed')
    expect(snap.consumptionSummary?.imagesGeneratedCount).toBe(2)
    // CRÍTICO: os 500 créditos gastos por terceiros JAMAIS são contabilizados como consumo do Atlas!
    expect(snap.consumptionSummary?.flowCreditsConfirmedAtlas).toBe(0)
    expect(snap.consumptionSummary?.flowCreditsConsumed).toBe(0)
    expect(snap.consumptionSummary?.flowUnattributedBalanceDelta).toBe(500)
    expect(snap.consumptionSummary?.flowOperationsWithUnknownCost).toBe(1)
  })

  it('Cenário 8: geração paga de vídeo escolhida explicitamente executa autonomamente sem orçamento obrigatório do Flow', async () => {
    const owner = 'owner-paid-video'
    const fx = seedTwoRefProduction({
      owner,
      title: 'PaidVideoBroll',
      flowProjectId: 'fp-paid-vid',
      referenceImageModel: 'Nano Banana Pro',
      sceneImageModel: 'Nano Banana Pro',
      brollModel: 'Veo 3.1 - Fast',
    })
    const framePath = path.join(fx.projDir, '06_Imagens', 'B01_frame_v1.png')
    fs.mkdirSync(path.dirname(framePath), { recursive: true })
    const pngBuf = makeUniquePng('b01-approved-frame')
    fs.writeFileSync(framePath, pngBuf)
    flowImagesRegistry.registerImage({
      projectId: fx.project.id,
      localPath: framePath,
      name: 'B01_frame_v1.png',
      approvalStatus: 'approved',
      sceneNumber: 1,
    })
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      scenes: [
        {
          sceneId: 'B01',
          sceneNumber: 1,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'Warm sunlit stage window',
          ltxPrompt: '',
          veoPrompt: 'Slow cinematic dolly toward sunlit window',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: [] },
        },
      ],
    })
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: framePath,
      relativePath: '06_Imagens/B01_frame_v1.png',
      sha256: crypto.createHash('sha256').update(pngBuf).digest('hex'),
      fileSize: pngBuf.length,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana Pro',
      promptUsed: 'Warm sunlit stage window',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    const submittedModels: string[] = []
    const mockProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'PaidVideoMock',
      ...makeBaseFlowProbeMethods('C:\\Users\\Test\\.flowpilot\\paid-vid'),
      capabilities: async () => {
        const imgModels = [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, discoveredFromProvider: true, credits: 0 }]
        const vidModels = [{ id: 'Veo 3.1 - Fast', label: 'Veo 3.1 - Fast', supportsVideo: true, discoveredFromProvider: true, credits: 15, durations: [6, 8], resolutions: ['720p'] }]
        return {
          providerId: 'flowpilot',
          providerKind: 'local_http',
          providerLabel: 'PaidVideoMock',
          isMock: false,
          connected: true,
          authenticated: true,
          profileDir: 'C:\\Users\\Test\\.flowpilot\\paid-vid',
          image: { supported: true, models: imgModels, discoveredModels: imgModels, aspectRatios: ['16:9'], maxVariants: 4 },
          directVideo: { supported: true, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          imageToVideo: { supported: true, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          credits: { flowBalance: { credits: 500 } },
          discoveredAt: new Date().toISOString(),
        }
      },
      getCredits: async () => ({ signedIn: true, flowBalance: { credits: 500 } }),
      listFlowProjects: async () => [{ id: 'fp-paid-vid', title: 'Atlas — PaidVideoBroll', url: 'https://labs.google/fx/project/fp-paid-vid' }],
      listJobs: async () => [],
      submitVideo: async (req: { settings?: { videoModel?: string; model?: string }; model?: string }) => {
        submittedModels.push(req.settings?.videoModel || req.settings?.model || req.model || '')
        return { externalJobId: 'paid-vid-job-1', acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-paid-vid' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 15,
        flowProjectId: 'fp-paid-vid',
        finishedAt: new Date().toISOString(),
        assets: [{ id: 'vid-m-1', uri: `/jobs/${id}/files/0`, mimeType: 'video/mp4', metadata: { mediaId: 'vid-m-1' } }],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = Buffer.from('fake-mp4-video-content')
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'video/mp4', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const flowSceneService = new FlowSceneAndBrollService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
    })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowSceneService }),
      flowModelsProbeProvider: mockProvider as never,
    })

    // Estimativa de custos: sem cenas ComfyUI pendentes, créditos Flow NUNCA exigem paidBudgetAuthorization!
    const costEst = await orchestrator.getProductionCostEstimate(fx.run.id, owner)
    expect(costEst.requiresBudgetAuthorization).toBe(false)
    expect(costEst.budgetLimitReached).toBe(false)

    // Vídeo pago escolhido pelo usuário executa diretamente sem confirmações repetidas
    const res = await flowSceneService.generateBrollVideo({
      requestId: 'paid-broll-autonomous-1',
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      prompt: 'Slow cinematic dolly toward sunlit window',
      videoModel: 'Veo 3.1 - Fast',
      verifyDomSelectors: false,
    })
    expect(res.status).toBe('ok')
    expect(submittedModels).toEqual(['Veo 3.1 - Fast'])
    expect(aiStudioRepository.getRunConsumptionSummary(fx.run.id).flowCreditsConfirmedAtlas).toBe(15)
  })

  it('Cenário 9: saldo insuficiente real reportado pelo Google Flow na faixa de vídeo B-roll NÃO faz fallback silencioso e mantém frames independentes continuando', async () => {
    const owner = 'owner-real-flow-limit'
    const fx = seedTwoRefProduction({
      owner,
      title: 'RealGoogleLimit',
      flowProjectId: 'fp-real-limit',
      referenceImageModel: 'Nano Banana Pro',
      sceneImageModel: 'Nano Banana 2.1',
      brollModel: 'Veo 3.1 - Fast',
    })

    // Aprova ref-a para liberar cenas
    const refPath = path.join(fx.projDir, '04_Referencias', 'ref-a_v1.png')
    fs.mkdirSync(path.dirname(refPath), { recursive: true })
    const refBuf = makeUniquePng('ref-a-approved')
    fs.writeFileSync(refPath, refBuf)
    flowImagesRegistry.registerImage({
      projectId: fx.project.id,
      localPath: refPath,
      name: 'ref-a_v1.png',
      approvalStatus: 'approved',
    })
    const gRec = aiStudioRepository.getVisualDependencyGraph(fx.run.id, owner)!
    gRec.graph.nodes['ref-a']!.status = 'approved'
    gRec.graph.nodes['ref-a']!.lockedForProduction = true
    gRec.graph.nodes['ref-a']!.currentLocalPath = refPath
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      graph: gRec.graph,
      flowProjectId: 'fp-real-limit',
      flowProjectTitle: 'Atlas — RealGoogleLimit',
    })

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      scenes: [
        {
          sceneId: 'B01',
          sceneNumber: 1,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 5,
          genStartSec: 0,
          genEndSec: 5,
          syncOffsetSec: 0,
          flowPrompt: 'Empty sunlit window scene B01',
          ltxPrompt: '',
          veoPrompt: 'Slow push-in toward window B01',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: [] },
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 5,
          editEndSec: 10,
          genStartSec: 5,
          genEndSec: 10,
          syncOffsetSec: 0,
          flowPrompt: 'Empty golden corridor scene B02',
          ltxPrompt: '',
          veoPrompt: 'Slow tracking shot corridor B02',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: [] },
        },
      ],
    })

    const imgModelsSubmitted: string[] = []
    const vidModelsAttempted: string[] = []
    let imgSeq = 0
    const mockProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'RealLimitMock',
      ...makeBaseFlowProbeMethods('C:\\Users\\Test\\.flowpilot\\real-limit'),
      capabilities: async () => {
        const imgModels = [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, discoveredFromProvider: true, credits: 0 }]
        const vidModels = [
          { id: 'Veo 3.1 - Fast', label: 'Veo 3.1 - Fast', supportsVideo: true, discoveredFromProvider: true, credits: 15, durations: [5, 8], resolutions: ['720p'] },
          { id: 'Veo 3.1 - Lite', label: 'Veo 3.1 - Lite', supportsVideo: true, discoveredFromProvider: true, credits: 5, durations: [5, 8], resolutions: ['720p'] },
        ]
        return {
          providerId: 'flowpilot',
          providerKind: 'local_http',
          providerLabel: 'RealLimitMock',
          isMock: false,
          connected: true,
          authenticated: true,
          profileDir: 'C:\\Users\\Test\\.flowpilot\\real-limit',
          image: { supported: true, models: imgModels, discoveredModels: imgModels, aspectRatios: ['16:9'], maxVariants: 4 },
          directVideo: { supported: true, models: vidModels, discoveredModels: vidModels, durations: [5, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          imageToVideo: { supported: true, models: vidModels, discoveredModels: vidModels, durations: [5, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          credits: { flowBalance: { credits: 5 } },
          discoveredAt: new Date().toISOString(),
        }
      },
      getCredits: async () => ({ signedIn: true, flowBalance: { credits: 5 } }),
      listFlowProjects: async () => [{ id: 'fp-real-limit', title: 'Atlas — RealGoogleLimit', url: 'https://labs.google/fx/project/fp-real-limit' }],
      listJobs: async () => [],
      submitImage: async (req: { settings?: { imageModel?: string; model?: string }; model?: string }) => {
        imgSeq += 1
        imgModelsSubmitted.push(req.settings?.imageModel || req.settings?.model || req.model || '')
        return { externalJobId: `frame-ok-${imgSeq}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-real-limit' }
      },
      submitVideo: async (req: { settings?: { videoModel?: string; model?: string }; model?: string }) => {
        vidModelsAttempted.push(req.settings?.videoModel || req.settings?.model || req.model || '')
        // O próprio Google Flow rejeita o vídeo por saldo insuficiente real!
        throw new Error('Google Flow error: insufficient credits to generate video with Veo 3.1 - Fast')
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 0,
        flowProjectId: 'fp-real-limit',
        finishedAt: new Date().toISOString(),
        assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeUniquePng(`${path.basename(dest)}-${Date.now()}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const flowSceneService = new FlowSceneAndBrollService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      sceneFrameQc: makeApprovingFrameQc(),
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowSceneService }),
      sceneFrameQcService: makeApprovingFrameQc(),
      sceneFrameInterSceneDelayMs: 0,
      sceneFrameRateLimitBaseBackoffMs: 10,
      flowModelsProbeProvider: mockProvider as never,
      flowCapabilitiesCacheFilePath: null,
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 2 }),
    })

    await orchestrator.startSceneFrameBatch(fx.run.id, owner, { approvalMode: 'autonomous', autoChainBrollVideos: true })
    await waitFor(() => {
      const st = orchestrator.getWorkspaceSnapshot(fx.run.id, owner).sceneFrameBatch?.status
      return Boolean(st && st !== 'running')
    }, 8_000)

    const batch = orchestrator.getWorkspaceSnapshot(fx.run.id, owner).sceneFrameBatch!
    // AMBOS os frames independentes concluíram e foram aprovados usando Nano Banana 2.1!
    expect(batch.items['1']?.status).toBe('approved')
    expect(batch.items['2']?.status).toBe('approved')
    expect(imgModelsSubmitted).toEqual(['Nano Banana 2.1', 'Nano Banana 2.1'])

    // Apenas a faixa de vídeo pausou por recusa REAL do Google Flow, SEM fallback silencioso para Veo 3.1 - Lite!
    expect(batch.items['1']?.videoStatus).toBe('paused_needs_intervention')
    expect(batch.items['1']?.lastVideoErrorCode).toBe('FLOW_INSUFFICIENT_CREDITS')
    expect(vidModelsAttempted.every((m) => m === 'Veo 3.1 - Fast')).toBe(true)
  })

  it('Cenário 10: execução simultânea de múltiplas produções com modelos distintos sem bloqueios financeiros artificiais', async () => {
    const owner = 'owner-multi-prod'
    const fxA = seedTwoRefProduction({
      owner,
      title: 'ProdMultiA',
      flowProjectId: 'fp-multi-a',
      referenceImageModel: 'Nano Banana Pro',
    })
    const fxB = seedTwoRefProduction({
      owner,
      title: 'ProdMultiB',
      flowProjectId: 'fp-multi-b',
      referenceImageModel: 'Nano Banana 2.1',
    })

    const submitsByProject = new Map<string, string[]>()
    let seq = 0
    const mockProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'MultiProdMock',
      ...makeBaseFlowProbeMethods('C:\\Users\\Test\\.flowpilot\\multi'),
      capabilities: async () => {
        const imgModels = [
          { id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, discoveredFromProvider: true, credits: 0 },
          { id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, discoveredFromProvider: true, credits: 2 },
        ]
        return {
          providerId: 'flowpilot',
          providerKind: 'local_http',
          providerLabel: 'MultiProdMock',
          isMock: false,
          connected: true,
          authenticated: true,
          profileDir: 'C:\\Users\\Test\\.flowpilot\\multi',
          image: { supported: true, models: imgModels, discoveredModels: imgModels, aspectRatios: ['16:9'], maxVariants: 4 },
          directVideo: { supported: false, models: [], discoveredModels: [], durations: [], aspectRatios: [], resolutions: [] },
          imageToVideo: { supported: false, models: [], discoveredModels: [], durations: [], aspectRatios: [], resolutions: [] },
          credits: { flowBalance: { credits: 1000 } },
          discoveredAt: new Date().toISOString(),
        }
      },
      getCredits: async () => ({ signedIn: true, flowBalance: { credits: 1000 } }),
      listFlowProjects: async () => [
        { id: 'fp-multi-a', title: 'Atlas — ProdMultiA', url: 'https://labs.google/fx/project/fp-multi-a' },
        { id: 'fp-multi-b', title: 'Atlas — ProdMultiB', url: 'https://labs.google/fx/project/fp-multi-b' },
      ],
      listJobs: async () => [],
      submitImage: async (req: { flowProjectId?: string; settings?: { imageModel?: string; model?: string }; model?: string }) => {
        seq += 1
        const pid = req.flowProjectId || 'unknown'
        submitsByProject.set(pid, [...(submitsByProject.get(pid) ?? []), req.settings?.imageModel || req.settings?.model || req.model || ''])
        return { externalJobId: `multi-job-${seq}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: pid }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 0,
        finishedAt: new Date().toISOString(),
        assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeUniquePng(`${path.basename(dest)}-${Date.now()}-${Math.random()}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const flowRefService = new FlowReferenceGenerationService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService }),
      visualQcService: makeApprovingRefQc(),
      flowModelsProbeProvider: mockProvider as never,
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 2 }),
    })

    await Promise.all([
      orchestrator.startReferenceBatch(fxA.run.id, owner, { approvalMode: 'autonomous' }),
      orchestrator.startReferenceBatch(fxB.run.id, owner, { approvalMode: 'autonomous' }),
    ])
    await waitFor(
      () =>
        orchestrator.getWorkspaceSnapshot(fxA.run.id, owner).referenceBatch?.status === 'completed' &&
        orchestrator.getWorkspaceSnapshot(fxB.run.id, owner).referenceBatch?.status === 'completed',
    )

    expect(submitsByProject.get('fp-multi-a')).toEqual(['Nano Banana Pro', 'Nano Banana Pro'])
    expect(submitsByProject.get('fp-multi-b')).toEqual(['Nano Banana 2.1', 'Nano Banana 2.1'])
  })

  it('Cenário 11: reconcilia bloqueios legados do Flow em produções existentes preservando mídias, respeita pausa do usuário, retoma sem duplicar e mantém RunPod USD intacto', async () => {
    const owner = 'owner-legacy-reconcile'

    // 11a. Produção existente bloqueada por FREE_MODALITY_BECAME_PAID com ref-a já aprovada em disco e ref-b pendente
    const fxLegacy = seedTwoRefProduction({
      owner,
      title: 'ProducaoLegadaFlow',
      flowProjectId: 'fp-legacy-1',
      referenceImageModel: 'Nano Banana Pro',
    })
    const existingRefAPath = path.join(fxLegacy.projDir, '04_Referencias', 'ref-a_v1.png')
    fs.mkdirSync(path.dirname(existingRefAPath), { recursive: true })
    const existingBuf = makeUniquePng('legacy-existing-ref-a')
    fs.writeFileSync(existingRefAPath, existingBuf)
    const gRec = aiStudioRepository.getVisualDependencyGraph(fxLegacy.run.id, owner)!
    gRec.graph.nodes['ref-a']!.status = 'approved'
    gRec.graph.nodes['ref-a']!.lockedForProduction = true
    gRec.graph.nodes['ref-a']!.currentVersion = 1
    gRec.graph.nodes['ref-a']!.currentLocalPath = existingRefAPath
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: fxLegacy.project.id,
      runId: fxLegacy.run.id,
      graph: gRec.graph,
      flowProjectId: 'fp-legacy-1',
      flowProjectTitle: 'Atlas — ProducaoLegadaFlow',
    })
    const nowIso = new Date().toISOString()
    aiStudioRepository.updateRunStatus(fxLegacy.run.id, {
      status: 'recoverable_error',
      productionState: 'paused',
      lastCheckpointStep: 'paused_cost_guard',
      errorMessage: '[FREE_MODALITY_BECAME_PAID] A modalidade gratuita passou a cobrar créditos.',
    })
    aiStudioRepository.saveReferenceBatch({
      batchId: 'legacy-batch-1',
      ownerUserId: owner,
      projectId: fxLegacy.project.id,
      runId: fxLegacy.run.id,
      authorizationId: 'auth-legacy',
      approvalMode: 'autonomous',
      status: 'paused',
      currentPhase: 'paused',
      currentRefId: 'ref-b',
      nextRefId: 'ref-b',
      nextRefLabel: 'Cenário B',
      currentStageLabel: 'Pausado por FREE_MODALITY_BECAME_PAID',
      maxRetriesPerRef: 3,
      orderedRefIds: ['ref-a', 'ref-b'],
      items: {
        'ref-a': {
          refId: 'ref-a',
          label: 'Cenário A',
          status: 'approved',
          attempts: 1,
          lastDecisionReason: 'approved',
          lastError: null,
          updatedAt: nowIso,
        },
        'ref-b': {
          refId: 'ref-b',
          label: 'Cenário B',
          status: 'failed',
          attempts: 0,
          lastDecisionReason: 'cost_guard_free_became_paid',
          lastError: '[FREE_MODALITY_BECAME_PAID] passou a cobrar',
          updatedAt: nowIso,
        },
      },
      totalTargets: 2,
      completedCount: 1,
      approvedCount: 1,
      rejectedCount: 0,
      pendingCount: 1,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 1,
      startedWithFreeModality: true,
      startedAt: nowIso,
      elapsedMs: 1000,
      lastResumedAt: null,
      pausedAt: nowIso,
      finishedAt: null,
      errorMessage: '[FREE_MODALITY_BECAME_PAID] passou a cobrar créditos',
      pauseReason: 'needs_attention',
      lastStopReasonDetail: 'FREE_MODALITY_BECAME_PAID',
      updatedAt: nowIso,
    })

    // 11b. Produção pausada explicitamente pelo usuário -> JAMAIS pode ser retomada automaticamente!
    const fxUserPaused = seedTwoRefProduction({
      owner,
      title: 'ProducaoPausadaUsuario',
      flowProjectId: 'fp-user-paused',
    })
    aiStudioRepository.updateRunStatus(fxUserPaused.run.id, {
      productionState: 'paused',
      lastCheckpointStep: 'paused_by_user',
      errorMessage: null,
    })
    aiStudioRepository.saveReferenceBatch({
      batchId: 'user-paused-batch-1',
      ownerUserId: owner,
      projectId: fxUserPaused.project.id,
      runId: fxUserPaused.run.id,
      authorizationId: 'auth-user',
      approvalMode: 'autonomous',
      status: 'paused',
      currentPhase: 'paused',
      currentRefId: null,
      nextRefId: 'ref-a',
      nextRefLabel: 'Cenário A',
      currentStageLabel: 'Pausado pelo usuário',
      maxRetriesPerRef: 3,
      orderedRefIds: ['ref-a', 'ref-b'],
      items: {
        'ref-a': { refId: 'ref-a', label: 'Cenário A', status: 'pending', attempts: 0, lastDecisionReason: null, lastError: null, updatedAt: nowIso },
        'ref-b': { refId: 'ref-b', label: 'Cenário B', status: 'pending', attempts: 0, lastDecisionReason: null, lastError: null, updatedAt: nowIso },
      },
      totalTargets: 2,
      completedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      pendingCount: 2,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 0,
      startedWithFreeModality: true,
      startedAt: nowIso,
      elapsedMs: 1000,
      lastResumedAt: null,
      pausedAt: nowIso,
      finishedAt: null,
      errorMessage: null,
      pauseReason: 'user',
      lastStopReasonDetail: 'Pausa manual',
      updatedAt: nowIso,
    })

    const submittedPrompts: string[] = []
    let seq = 0
    const mockProvider = {
      id: 'flowpilot',
      kind: 'local_http' as const,
      isMock: false,
      label: 'LegacyResumeMock',
      ...makeBaseFlowProbeMethods('C:\\Users\\Test\\.flowpilot\\legacy'),
      capabilities: async () => {
        const imgModels = [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', supportsImage: true, discoveredFromProvider: true, credits: 5 }]
        return {
          providerId: 'flowpilot',
          providerKind: 'local_http',
          providerLabel: 'LegacyResumeMock',
          isMock: false,
          connected: true,
          authenticated: true,
          profileDir: 'C:\\Users\\Test\\.flowpilot\\legacy',
          image: { supported: true, models: imgModels, discoveredModels: imgModels, aspectRatios: ['16:9'], maxVariants: 4 },
          directVideo: { supported: false, models: [], discoveredModels: [], durations: [], aspectRatios: [], resolutions: [] },
          imageToVideo: { supported: false, models: [], discoveredModels: [], durations: [], aspectRatios: [], resolutions: [] },
          credits: { flowBalance: { credits: 1000 } },
          discoveredAt: new Date().toISOString(),
        }
      },
      getCredits: async () => ({ signedIn: true, flowBalance: { credits: 1000 } }),
      listFlowProjects: async () => [{ id: 'fp-legacy-1', title: 'Atlas — ProducaoLegadaFlow', url: 'https://labs.google/fx/project/fp-legacy-1' }],
      listJobs: async () => [],
      submitImage: async (req: { prompt: string }) => {
        seq += 1
        submittedPrompts.push(req.prompt)
        return { externalJobId: `resume-job-${seq}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: 'fp-legacy-1' }
      },
      getJob: async (id: string): Promise<FlowProviderJobResult> => ({
        externalJobId: id,
        status: 'completed',
        creditsUsed: 5,
        flowProjectId: 'fp-legacy-1',
        finishedAt: new Date().toISOString(),
        assets: [{ id: `m-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `m-${id}` } }],
      }),
      downloadAsset: async (_a: unknown, dest: string) => {
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        const buf = makeUniquePng(`${path.basename(dest)}-${Date.now()}`)
        fs.writeFileSync(dest, buf)
        return { filePath: dest, mimeType: 'image/png', fileSize: buf.length }
      },
      cancelJob: async () => true,
      ensureSafeAcceptUploadRightsFalse: async () => false,
    }

    const flowRefService = new FlowReferenceGenerationService({
      provider: mockProvider as never,
      serviceManager: { isHealthy: async () => true, ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }) },
      pollIntervalMs: 5,
      verifyDomSelectorsOnStart: false,
    })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService }),
      visualQcService: makeApprovingRefQc(),
      flowModelsProbeProvider: mockProvider as never,
      flowCapabilitiesCacheFilePath: null,
      flowGovernor: new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 1 }),
    })

    // Ao abrir snapshot / Hub, bloqueio legado é removido automaticamente preservando ref-a!
    const healedSnap = orchestrator.getWorkspaceSnapshot(fxLegacy.run.id, owner)
    expect(healedSnap.run.errorMessage).toBeNull()
    expect(healedSnap.referenceBatch?.errorMessage).toBeNull()
    expect(healedSnap.referenceBatch?.items['ref-a']?.status).toBe('approved')
    expect(healedSnap.referenceBatch?.items['ref-b']?.status).toBe('pending')
    expect(fs.existsSync(existingRefAPath)).toBe(true)

    // Boot recovery retoma a produção legada desbloqueada e IGNORA a produção pausada pelo usuário!
    const bootRes = await orchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: true })
    expect(bootRes.skippedUserPausedRuns).toContain(fxUserPaused.run.id)
    expect(bootRes.resumedReferenceBatches).toContain(fxLegacy.run.id)
    await waitFor(() => orchestrator.getWorkspaceSnapshot(fxLegacy.run.id, owner).referenceBatch?.status === 'completed')

    // ZERO duplicação: apenas ref-b foi enviada (ref-a já aprovada foi preservada!)
    expect(submittedPrompts).toHaveLength(1)
    expect(submittedPrompts[0]).toContain('corner')
    expect(fs.existsSync(existingRefAPath)).toBe(true)

    // 11c. Governança financeira do RunPod USD permanece 100% preservada (não classificada como bloqueio legado do Flow!)
    expect(isLegacyArtificialFlowFinancialBlock('FREE_MODALITY_BECAME_PAID')).toBe(true)
    expect(isLegacyArtificialFlowFinancialBlock('BUDGET_LIMIT_REACHED: RunPod USD')).toBe(false)
    expect(isLegacyArtificialFlowFinancialBlock('BUDGET_AUTHORIZATION_REQUIRED')).toBe(false)
    expect(isLegacyArtificialFlowFinancialBlock('FLOW_INSUFFICIENT_CREDITS')).toBe(false)

    // Produção com cena vocal ComfyUI continua exigindo autorização de orçamento RunPod USD
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: fxLegacy.project.id,
      runId: fxLegacy.run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'Singer closeup',
          ltxPrompt: 'Singing naturally',
          veoPrompt: '',
          attributes: { sceneId: 'V01', category: 'VOCAL_PERFORMANCE', participants: [], instruments: [], referenceIds: [] },
        },
      ],
    })
    const runpodEstimateBeforeAuth = await orchestrator.getProductionCostEstimate(fxLegacy.run.id, owner)
    expect(runpodEstimateBeforeAuth.requiresBudgetAuthorization).toBe(false)
    expect(runpodEstimateBeforeAuth.budgetLimitReached).toBe(false)
    expect(runpodEstimateBeforeAuth.performanceScenesPending).toBe(1)
  })
})
