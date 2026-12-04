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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-scene-frame-batch.db'),
}))

import {
  FlowSceneAndBrollService,
  resolveFlowVideoPollTimeoutMs,
} from './FlowSceneAndBrollService'
import { evaluateFlowPilotCompatibility } from './flowPilotSelectorCompatHooks'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import type { SceneFrameVisualQcEvaluator } from './ReferenceVisualQcService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import { buildArtistProjectDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import { evaluateSceneFrameLtx25Eligibility } from '../../../shared/aiStudio/sceneFrameQcGate'
import type {
  FlowImageSubmitRequest,
  FlowProviderModelOption,
  FlowVideoSubmitRequest,
} from '../../../shared/flowVideo'

function makeUniquePng(tag: string): Buffer {
  const basePng = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  )
  return Buffer.concat([basePng, Buffer.from(`atlas-framebatch-${tag}`, 'utf8')])
}

function writeUniquePng(filePath: string, tag: string): { filePath: string; sha256: string } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = makeUniquePng(tag)
  fs.writeFileSync(filePath, buf)
  return { filePath, sha256: crypto.createHash('sha256').update(buf).digest('hex') }
}

async function waitForBatch(
  predicate: () => boolean,
  timeoutMs = 10_000,
): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error(`Timeout aguardando condição do lote de frames após ${timeoutMs}ms`)
}

function createDynamicMockFlowProvider(opts: {
  capturedSubmits: FlowImageSubmitRequest[]
  capturedVideoSubmits?: FlowVideoSubmitRequest[]
  getCreditsPerImage?: () => number
  getCreditsPerVideo?: () => number | null
  getFlowBalance?: () => number
  maxConcurrency?: number
  videoModelsOverride?: () => FlowProviderModelOption[]
  onSubmit?: (req: FlowImageSubmitRequest, seq: number) => Promise<void> | void
  onVideoSubmit?: (req: FlowVideoSubmitRequest, seq: number) => Promise<void> | void
  failSubmitOnceWith?: (seq: number) => string | null
  failVideoSubmitOnceWith?: (seq: number) => string | null
  runSelftestOverride?: () => Promise<{
    passed: boolean
    busyWithRunningJob?: boolean
    checks: Array<{ name: string; passed: boolean; detail?: string }>
    message?: string
  }>
  getJobOverride?: (id: string) => Promise<{
    externalJobId: string
    status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'
    stageLabel?: string | null
    creditsUsed?: number | null
    modelUsed?: string | null
    errorMessage?: string | null
    assets?: Array<{
      id: string
      uri: string
      mimeType: string
      fileName?: string
      metadata?: Record<string, unknown>
    }>
  } | null>
}) {
  let seq = 0
  let videoSeq = 0
  let submitAttemptSeq = 0
  let videoAttemptSeq = 0
  const getCredits = () => (opts.getCreditsPerImage ? opts.getCreditsPerImage() : 2)
  const getVideoCredits = () => (opts.getCreditsPerVideo ? opts.getCreditsPerVideo() : 0)
  const getBalance = () => (opts.getFlowBalance ? opts.getFlowBalance() : 10000)

  const makeModels = (): FlowProviderModelOption[] => {
    const credits = getCredits()
    return [
      {
        id: 'Nano Banana 2.1',
        label: 'Nano Banana 2.1',
        supportsImage: true,
        credits,
        pricingStatus: credits === 0 ? 'confirmed_free' : 'confirmed_paid',
        aspectRatios: ['16:9', '1:1', '9:16'],
        discoveredFromProvider: true,
      },
    ]
  }

  const makeVideoModels = (): FlowProviderModelOption[] => {
    if (opts.videoModelsOverride) return opts.videoModelsOverride()
    const vCredits = getVideoCredits()
    return [
      {
        id: 'Veo 3.1 - Lite [Lower Priority]',
        label: 'Veo 3.1 - Lite [Lower Priority]',
        supportsVideo: true,
        credits: vCredits ?? undefined,
        pricingStatus:
          vCredits === 0 ? 'confirmed_free' : vCredits != null ? 'confirmed_paid' : 'unknown',
        durations: [6, 8],
        aspectRatios: ['16:9', '9:16'],
        resolutions: ['720p'],
        discoveredFromProvider: true,
      },
    ]
  }

  return {
    id: 'flowpilot-framebatch-mock',
    kind: 'local_http' as const,
    isMock: false,
    label: 'FlowPilot FrameBatch Mock',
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
      if (opts.runSelftestOverride) return opts.runSelftestOverride()
      return { passed: true, checks: [{ name: 'ingredients_attach', passed: true, detail: 'ok' }] }
    },
    async runDoctor() {
      return {
        chromeRunning: true,
        connected: true,
        signedIn: true,
        profileDir: null,
        message: 'OK',
        acceptUploadRights: false,
      }
    },
    async capabilities() {
      const models = makeModels()
      const videoModels = makeVideoModels()
      return {
        providerId: 'flowpilot',
        providerKind: 'local_http' as const,
        providerLabel: 'FlowPilot FrameBatch Mock',
        isMock: false,
        connected: true,
        authenticated: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights: false,
        busyWithRunningJob: false,
        chromeRunning: true,
        flowPilotVersion: '0.1.5',
        flowProjects: [{ id: 'flow-proj-batch-1', title: 'Atlas Batch Test' }],
        credits: { flowBalance: { credits: getBalance() } },
        maxConcurrency: opts.maxConcurrency ?? 1,
        maxReferenceImages: 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: false,
        priorities: [],
        directVideo: {
          supported: videoModels.length > 0,
          supportsReferenceImages: false,
          models: videoModels,
          discoveredModels: videoModels,
          durations: [6, 8],
          aspectRatios: ['16:9', '9:16'],
          resolutions: ['720p'],
        },
        image: {
          supported: true,
          supportsReferenceImages: true,
          models,
          discoveredModels: models,
          aspectRatios: ['16:9', '1:1', '9:16'],
          maxVariants: 4,
        },
        imageToVideo: {
          supported: videoModels.length > 0,
          supportsReferenceImages: false,
          models: videoModels,
          discoveredModels: videoModels,
          durations: [6, 8],
          aspectRatios: ['16:9', '9:16'],
          resolutions: ['720p'],
        },
        discoveredAt: new Date().toISOString(),
        error: null,
      }
    },
    async getCredits() {
      return { flowBalance: { credits: getBalance() } }
    },
    async submitImage(req: FlowImageSubmitRequest) {
      submitAttemptSeq += 1
      const transientErr = opts.failSubmitOnceWith?.(submitAttemptSeq)
      if (transientErr) {
        throw new Error(transientErr)
      }
      for (const r of req.references) {
        if (!r.uploadRightsConsented) {
          throw new Error(`Upload rights missing for ${r.name}`)
        }
        if (!flowImagesRegistry.isKnownImagePath(r.localPath)) {
          throw new Error(`Acesso negado fora do flowImagesRegistry: ${r.localPath}`)
        }
        if (!fs.existsSync(r.localPath)) {
          throw new Error(`Arquivo inexistente em disco: ${r.localPath}`)
        }
      }
      seq += 1
      opts.capturedSubmits.push(req)
      if (opts.onSubmit) await opts.onSubmit(req, seq)
      return {
        externalJobId: `fp-batch-job-${seq}`,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: req.flowProjectId ?? 'flow-proj-batch-1',
        resolvedFlowProjectTitle: req.flowNewProjectTitle ?? 'Atlas Batch Test',
      }
    },
    async submitVideo(req: FlowVideoSubmitRequest) {
      videoAttemptSeq += 1
      const transientErr = opts.failVideoSubmitOnceWith?.(videoAttemptSeq)
      if (transientErr) {
        throw new Error(transientErr)
      }
      if (req.sourceImagePath) {
        if (!flowImagesRegistry.isKnownImagePath(req.sourceImagePath)) {
          throw new Error(`Frame inicial fora do flowImagesRegistry: ${req.sourceImagePath}`)
        }
        if (!fs.existsSync(req.sourceImagePath)) {
          throw new Error(`Frame inicial inexistente em disco: ${req.sourceImagePath}`)
        }
      }
      videoSeq += 1
      opts.capturedVideoSubmits?.push(req)
      if (opts.onVideoSubmit) await opts.onVideoSubmit(req, videoSeq)
      return {
        externalJobId: `fp-broll-vid-${videoSeq}`,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: req.flowProjectId ?? 'flow-proj-batch-1',
      }
    },
    async getJob(id: string) {
      if (opts.getJobOverride) {
        const custom = await opts.getJobOverride(id)
        if (custom) return custom
      }
      const isVideo = id.startsWith('fp-broll-vid-')
      if (isVideo) {
        const vCredits = getVideoCredits() ?? 0
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: vCredits,
          modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
          assets: [
            {
              id: `media-${id}`,
              uri: `/jobs/${id}/files/0`,
              mimeType: 'video/mp4',
              fileName: `${id}.mp4`,
              metadata: { mediaId: `media-${id}`, modelUsed: 'Veo 3.1 - Lite [Lower Priority]' },
            },
          ],
        }
      }
      const credits = getCredits()
      return {
        externalJobId: id,
        status: 'completed' as const,
        creditsUsed: credits,
        modelUsed: 'Nano Banana 2.1',
        assets: [
          {
            id: `media-${id}`,
            uri: `/jobs/${id}/files/0`,
            mimeType: 'image/png',
            fileName: `${id}.png`,
            metadata: { mediaId: `media-${id}`, modelUsed: 'Nano Banana 2.1' },
          },
        ],
      }
    },
    async downloadAsset(asset: { mimeType?: string }, targetPath: string) {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true })
      if (asset?.mimeType === 'video/mp4' || targetPath.endsWith('.mp4')) {
        fs.writeFileSync(
          targetPath,
          Buffer.from(`00000018667479706d703432000000006d70343269736f6d-video-${videoSeq}`, 'utf8'),
        )
        return { filePath: targetPath, mimeType: 'video/mp4' }
      }
      fs.writeFileSync(targetPath, makeUniquePng(`generated-${seq}-${Date.now()}`))
      return { filePath: targetPath, mimeType: 'image/png' }
    },
    async ensureSafeAcceptUploadRightsFalse() {
      return undefined
    },
  }
}

function seedProductionWithReferences(tmpDir: string, owner: string) {
  const artistDir = path.join(tmpDir, 'artist-batch')
  const projDir = path.join(tmpDir, 'proj-batch')
  fs.mkdirSync(path.join(projDir, '04_Referencias', 'generated'), { recursive: true })
  fs.mkdirSync(path.join(projDir, '06_Imagens'), { recursive: true })
  fs.mkdirSync(path.join(projDir, '01_Audio'), { recursive: true })
  fs.mkdirSync(path.join(projDir, '10_Controle'), { recursive: true })

  const singerSheet = writeUniquePng(path.join(artistDir, 'cantor-sheet.png'), 'singer-sheet')
  const bandSheet = writeUniquePng(path.join(artistDir, 'banda-sheet.png'), 'band-sheet')
  const drummerSheet = writeUniquePng(path.join(artistDir, 'marina-sheet.png'), 'drummer-sheet')
  const guitaristSheet = writeUniquePng(path.join(artistDir, 'rafael-sheet.png'), 'guitarist-sheet')
  const officialMic = writeUniquePng(path.join(artistDir, 'mic-oficial.png'), 'mic-oficial')
  const officialDrums = writeUniquePng(path.join(artistDir, 'drums-oficial.png'), 'drums-oficial')

  const channel = channelRepository.create({
    name: 'Lucas Monteiro',
    description: 'Canal de teste do motor de lote de frames',
    channelType: 'music',
    color: '#10b981',
  })

  aiStudioRepository.upsertArtistProfile({
    ownerUserId: owner,
    channelId: channel.id,
    stageName: 'Lucas Monteiro',
    formationType: 'solo_with_band',
    primaryOfficialImagePath: singerSheet.filePath,
    permanentCharacterSheetPath: singerSheet.filePath,
    permanentBandSheetPath: bandSheet.filePath,
    facialIdentityNotes: 'Cabelo castanho ondulado, barba aparada curta.',
    bodyAndAgeNotes: 'Homem de 32 anos, porte atlético.',
    distinctiveMarks: 'Tatuagem geométrica no antebraço direito (nunca espelhar).',
    tattoos: [
      {
        id: 'tat-1',
        description: 'Tatuagem geométrica discreta',
        anatomicalLocation: 'antebraço',
        anatomicalSide: 'right',
        visibilityPolicy: 'preserve_exact',
        neverMirror: true,
      },
    ],
    referenceMicrophones: [
      {
        id: 'eq-mic-1',
        kind: 'microphone',
        name: 'Shure SM7B Vintage',
        model: 'SM7B',
        description: 'Microfone dinâmico preto em pedestal articulado',
        referenceImagePath: officialMic.filePath,
        isPrimary: true,
      },
    ],
    referenceInstruments: [
      {
        id: 'eq-drums-1',
        kind: 'instrument',
        name: 'Bateria Acústica Maple',
        model: 'DW Collectors Maple',
        description: 'Bateria acústica âmbar com pratos dourados',
        referenceImagePath: officialDrums.filePath,
        isPrimary: true,
      },
    ],
    bandMembers: [
      {
        id: 'mem-marina',
        name: 'Marina Costa',
        role: 'Bateria',
        musicalRole: 'Baterista',
        instrument: 'Bateria Acústica Maple',
        officialInstrument: 'Bateria Acústica Maple',
        appearanceNotes: 'Cabelo cacheado preso em coque alto.',
        characterSheetPath: drummerSheet.filePath,
        primaryImagePath: drummerSheet.filePath,
        instrumentReferenceImagePath: officialDrums.filePath,
      },
      {
        id: 'mem-rafael',
        name: 'Rafael Prado',
        role: 'Guitarra',
        musicalRole: 'Guitarrista',
        instrument: 'Telecaster Sunburst',
        officialInstrument: 'Telecaster Sunburst',
        appearanceNotes: 'Cabelo curto escuro, óculos leves.',
        characterSheetPath: guitaristSheet.filePath,
        primaryImagePath: guitaristSheet.filePath,
      },
    ],
  })

  const project = projectRepository.create({
    name: 'Nova Aurora',
    description: 'Produção de teste para geração automática em lote de frames',
    projectType: 'music',
    channelId: channel.id,
    projectFolderPath: projDir,
  })

  const run = aiStudioRepository.createRun({
    ownerUserId: owner,
    projectId: project.id,
    channelId: channel.id,
    imageModel: 'Nano Banana 2.1',
    brollModel: 'Veo 3.1 - Lite [Lower Priority]',
    lipsyncWorkflowPreset: 'ltx-2.5',
    workspaceFolderPath: projDir,
  })

  const graph = buildArtistProjectDependencyGraph({
    projectId: project.id,
    runId: run.id,
    channelId: channel.id,
    stageName: 'Lucas Monteiro',
    permanentSingerAsset: {
      localPath: singerSheet.filePath,
      sha256: singerSheet.sha256,
      fileSize: fs.statSync(singerSheet.filePath).size,
      mimeType: 'image/png',
    },
    permanentCharacterSheetAsset: {
      localPath: singerSheet.filePath,
      sha256: singerSheet.sha256,
      fileSize: fs.statSync(singerSheet.filePath).size,
      mimeType: 'image/png',
    },
    permanentBandAssets: [
      {
        memberId: 'mem-marina',
        name: 'Marina Costa',
        musicalRole: 'Baterista',
        officialInstrument: 'Bateria Acústica Maple',
        localPath: drummerSheet.filePath,
        sha256: drummerSheet.sha256,
        fileSize: fs.statSync(drummerSheet.filePath).size,
        mimeType: 'image/png',
      },
      {
        memberId: 'mem-rafael',
        name: 'Rafael Prado',
        musicalRole: 'Guitarrista',
        officialInstrument: 'Telecaster Sunburst',
        localPath: guitaristSheet.filePath,
        sha256: guitaristSheet.sha256,
        fileSize: fs.statSync(guitaristSheet.filePath).size,
        mimeType: 'image/png',
      },
    ],
  })

  const nowIso = new Date().toISOString()
  graph.nodes['perm-banda-sheet'] = {
    refId: 'perm-banda-sheet',
    bracketTag: '[banda_sheet]',
    label: 'BandSheet Oficial Consolidada — Lucas Monteiro',
    chainKind: 'band_identity_and_ensemble',
    nodeKind: 'permanent_band_identity',
    entityKey: `band:${channel.id}`,
    upstreamRefIds: [],
    dependentRefIds: [],
    status: 'permanent_registered',
    aspectRatio: '16:9',
    plannedModel: 'Nano Banana 2.1',
    currentVersion: 1,
    currentLocalPath: bandSheet.filePath,
    currentSha256: bandSheet.sha256,
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    versionHistory: [],
    updatedAt: nowIso,
  }

  const extraNodes: Array<{
    refId: string
    bracketTag: string
    label: string
    nodeKind: 'vehicle_or_prop' | 'complementary_architecture' | 'stage_master_composition'
  }> = [
      {
        refId: 'ref-microfone',
        bracketTag: '[microfone]',
        label: 'Microfone Shure SM7B Aprovado',
        nodeKind: 'vehicle_or_prop',
      },
      {
        refId: 'ref-plano-geral-palco',
        bracketTag: '[plano_geral_palco]',
        label: 'Plano Geral do Palco — Cantor e Banda Posicionados',
        nodeKind: 'stage_master_composition',
      },
      {
        refId: 'ref-cenario-persp-1',
        bracketTag: '[cenario_persp_1]',
        label: 'Perspectiva 1 — Frontal Cantor',
        nodeKind: 'complementary_architecture',
      },
      {
        refId: 'ref-cenario-persp-2',
        bracketTag: '[cenario_persp_2]',
        label: 'Perspectiva 2 — Bateria',
        nodeKind: 'complementary_architecture',
      },
      {
        refId: 'ref-broll-janela',
        bracketTag: '[broll_janela]',
        label: 'Detalhe Luz na Janela (B-roll)',
        nodeKind: 'complementary_architecture',
      },
    ]

  for (const ext of extraNodes) {
    graph.nodes[ext.refId] = {
      refId: ext.refId,
      bracketTag: ext.bracketTag,
      label: ext.label,
      chainKind:
        ext.nodeKind === 'vehicle_or_prop'
          ? 'props_and_vehicles'
          : ext.nodeKind === 'stage_master_composition' || ext.nodeKind === 'band_ensemble'
            ? 'band_identity_and_ensemble'
            : 'main_scenario_and_architecture',
      nodeKind: ext.nodeKind,
      entityKey: `ref:${ext.refId}`,
      upstreamRefIds:
        ext.nodeKind === 'complementary_architecture' || ext.nodeKind === 'stage_master_composition'
          ? ['ref-cenario-principal']
          : [],
      dependentRefIds: [],
      status: 'planned',
      aspectRatio: '16:9',
      plannedModel: 'Nano Banana 2.1',
      currentVersion: 0,
      currentLocalPath: null,
      currentSha256: null,
      visuallyApprovedByHuman: false,
      lockedByHuman: false,
      versionHistory: [],
      updatedAt: nowIso,
    }
  }

  for (const node of Object.values(graph.nodes)) {
    if (node.nodeKind === 'permanent_singer_identity' || node.nodeKind === 'permanent_band_identity') {
      continue
    }
    const genFile = writeUniquePng(
      path.join(projDir, '04_Referencias', 'generated', `${node.refId}_v1.png`),
      node.refId,
    )
    node.status = 'approved'
    node.visuallyApprovedByHuman = true
    node.lockedByHuman = true
    node.currentVersion = 1
    node.currentLocalPath = genFile.filePath
    node.currentSha256 = genFile.sha256
    node.lastModelUsed = 'Nano Banana 2.1'
  }

  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: owner,
    projectId: project.id,
    runId: run.id,
    graph,
    flowProjectId: 'flow-proj-batch-1',
    flowProjectTitle: 'Atlas Batch Test',
  })

  const singerPermId = Object.keys(graph.nodes).find(
    (k) => graph.nodes[k]?.nodeKind === 'permanent_singer_identity',
  )!
  const bandEnsembleId = Object.keys(graph.nodes).find(
    (k) => graph.nodes[k]?.nodeKind === 'band_ensemble',
  )!

  return { channel, project, run, projDir, graph, singerPermId, bandEnsembleId, singerSheet, drummerSheet, bandSheet, officialDrums }
}

function makeOrchestratorWithMocks(opts: {
  mockProvider: ReturnType<typeof createDynamicMockFlowProvider>
  sceneFrameQc: SceneFrameVisualQcEvaluator
  verifyDomSelectorsOnStart?: boolean
}) {
  const flowSceneService = new FlowSceneAndBrollService({
    provider: opts.mockProvider as never,
    serviceManager: {
      isHealthy: async () => true,
      ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
    } as never,
    sceneFrameQc: opts.sceneFrameQc,
    pollIntervalMs: 5,
    maxPollTimeoutMs: 5_000,
    verifyDomSelectorsOnStart: opts.verifyDomSelectorsOnStart ?? false,
  })
  const executor = new AtlasToolsExecutor({
    flowSceneService,
  })
  const orchestrator = new AiStudioProductionOrchestrator({
    executor,
    sceneFrameQcService: opts.sceneFrameQc,
    sceneFrameInterSceneDelayMs: 0,
    sceneFrameRateLimitBaseBackoffMs: 10,
    flowModelsProbeProvider: opts.mockProvider as never,
    flowCapabilitiesCacheFilePath: null,
  })
  return { orchestrator, executor, flowSceneService }
}

describe('SceneFrameBatchService — Geração automática em lote de todos os frames do storyboard', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-frame-batch-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore cleanup */
    }
  })

  it('executa lote autônomo completo: preserva aprovada, avalia pendente por QC sem regerar, gera faltantes com ingredientes oficiais e aprova/trava automaticamente', async () => {
    const owner = 'user-batch-1'
    const { project, run, projDir, singerPermId, bandEnsembleId } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 5,
          genStartSec: 0,
          genEndSec: 5,
          syncOffsetSec: 0,
          flowPrompt: 'Cinematic medium close-up of lead singer singing intimately at wooden stage.',
          ltxPrompt: 'Natural singing motion.',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            instruments: [],
            referenceIds: [singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
          },
        },
        {
          sceneId: 'V02',
          sceneNumber: 2,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 5,
          editEndSec: 10,
          genStartSec: 5,
          genEndSec: 10,
          syncOffsetSec: 0,
          flowPrompt: 'Singer performing with full band on warm wooden stage.',
          ltxPrompt: 'Full band energy.',
          attributes: {
            sceneId: 'V02',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro', 'Banda'],
            instruments: ['Bateria Acústica Maple'],
            referenceIds: [
              singerPermId,
              'perm-banda-sheet',
              'ref-01-cantor',
              'ref-02-cantor-character-sheet',
              bandEnsembleId,
              'ref-plano-geral-palco',
              'ref-cenario-persp-1',
              'ref-microfone',
            ],
          },
        },
        {
          sceneId: 'I03',
          sceneNumber: 3,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 10,
          editEndSec: 15,
          genStartSec: 10,
          genEndSec: 15,
          syncOffsetSec: 0,
          flowPrompt: 'Drummer Marina Costa playing acoustic maple drums on stage.',
          ltxPrompt: 'Steady rhythmic drumming.',
          attributes: {
            sceneId: 'I03',
            category: 'INSTRUMENTAL_PERFORMANCE',
            participants: ['Marina Costa'],
            instruments: ['Bateria Acústica Maple'],
            referenceIds: ['ref-cenario-persp-2'],
          },
        },
        {
          sceneId: 'B04',
          sceneNumber: 4,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 15,
          editEndSec: 20,
          genStartSec: 15,
          genEndSec: 20,
          syncOffsetSec: 0,
          flowPrompt: 'Warm golden light passing through rain droplets on studio window.',
          ltxPrompt: 'Subtle atmospheric shimmer.',
          attributes: {
            sceneId: 'B04',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
      ],
    })

    // V01 já aprovada com QC válido -> DEVE ser preservada sem regerar
    const v01File = writeUniquePng(path.join(projDir, '06_Imagens', 'V01_frame_v1.png'), 'v01-approved')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 1,
      localPath: v01File.filePath,
      relativePath: '06_Imagens/V01_frame_v1.png',
      sha256: v01File.sha256,
      fileSize: fs.statSync(v01File.filePath).size,
      mimeType: 'image/png',
      provider: 'flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'Approved V01',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: {
        decision: 'approved',
        overallScore: 96,
        artistDecharacterized: false,
        blocksLtx25: false,
        summary: 'Aprovado previamente.',
        rejectionReasons: [],
      },
    })

    // V02 já gerada em disco aguardando revisão (pending sem QC) -> DEVE ser avaliada pelo QC antes de regerar
    const v02File = writeUniquePng(path.join(projDir, '06_Imagens', 'V02_frame_v1.png'), 'v02-pending')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 2,
      sceneId: 'V02',
      assetRole: 'frame_image',
      version: 1,
      localPath: v02File.filePath,
      relativePath: '06_Imagens/V02_frame_v1.png',
      sha256: v02File.sha256,
      fileSize: fs.statSync(v02File.filePath).size,
      mimeType: 'image/png',
      provider: 'flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'Pending V02',
      approvalStatus: 'pending',
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const qcInspectedScenes: number[] = []
    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      getCreditsPerImage: () => 2,
    })

    const approvingQc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(input) {
        qcInspectedScenes.push(input.sceneNumber)
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            sceneId: input.sceneId,
            sceneNumber: input.sceneNumber,
            sceneCategory: input.sceneCategory,
            inspectedVersion: input.version,
            inspectedSha256: input.generatedSha256,
            decision: 'approved',
            overallScore: 94,
            artistDecharacterized: false,
            blocksLtx25: false,
            summary: `Cena ${input.sceneId} aprovada com fidelidade total.`,
            rejectionReasons: [],
            checkedCriteria: [],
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

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: approvingQc,
    })

    const started = await orchestrator.startSceneFrameBatch(run.id, owner, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
    })
    expect(started.sceneFrameBatch?.batchId).toMatch(/^framebatch_/)

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return Boolean(snap.sceneFrameBatch && snap.sceneFrameBatch.status !== 'running')
    })

    const finalSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    const batch = finalSnap.sceneFrameBatch!
    expect(batch.status).toBe('completed')
    expect(batch.totalTargets).toBe(4)
    expect(batch.approvedCount).toBe(4)
    expect(batch.rejectedCount).toBe(0)
    expect(batch.pendingCount).toBe(0)
    expect(batch.items['1']?.status).toBe('skipped_already_approved')
    expect(batch.items['2']?.status).toBe('approved')
    expect(batch.items['3']?.status).toBe('approved')
    expect(batch.items['4']?.status).toBe('approved')

    // Apenas I03 e B04 foram submetidas ao Google Flow (V01 preservada, V02 aprovada via QC existente!)
    expect(capturedSubmits).toHaveLength(2)
    expect(batch.imagesGeneratedInBatch).toBe(2)
    expect(batch.creditsUsedInBatch).toBe(4)

    // QC avaliou V02 (existente), I03 (gerada) e B04 (gerada), nunca V01 (já aprovada)
    expect(qcInspectedScenes).toEqual([2, 3, 4])

    // Verifica que I03 enviou ingredientes visuais obrigatórios (CharacterSheet da Marina + instrumento + perspectiva) e aliases 1-para-1!
    const i03Submit = capturedSubmits[0]!
    expect(i03Submit.settings.imageModel).toBe('Nano Banana 2.1')
    expect(i03Submit.references.length).toBeGreaterThanOrEqual(3)
    const i03Aliases = i03Submit.references.map((r) => `[${r.name}]`)
    for (const alias of i03Aliases) {
      expect(i03Submit.prompt).toContain(alias)
    }

    // Verifica que TODOS os 4 frames finais estão aprovados e liberados no SQLite
    for (const sceneNum of [1, 2, 3, 4]) {
      const latest = aiStudioRepository
        .listSceneAssetsByRun(run.id, owner)
        .filter((a) => a.assetRole === 'frame_image' && a.sceneNumber === sceneNum)
        .sort((a, b) => b.version - a.version)[0]
      expect(latest?.approvalStatus).toBe('approved')
      expect(evaluateSceneFrameLtx25Eligibility(latest).allowed).toBe(true)
    }
  })

  it('corrige prompt e retenta quando QC reprova, e bloqueia definitivamente cenas reprovadas para LTX-2.5 sem interromper as próximas', async () => {
    const owner = 'user-batch-2'
    const { project, run, singerPermId } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 5,
          genStartSec: 0,
          genEndSec: 5,
          syncOffsetSec: 0,
          flowPrompt: 'Lead singer singing at microphone in warm studio.',
          ltxPrompt: 'Natural singing.',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            instruments: [],
            referenceIds: [singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
          },
        },
        {
          sceneId: 'V02',
          sceneNumber: 2,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 5,
          editEndSec: 10,
          genStartSec: 5,
          genEndSec: 10,
          syncOffsetSec: 0,
          flowPrompt: 'Lead singer intense close-up singing.',
          ltxPrompt: 'Natural singing.',
          attributes: {
            sceneId: 'V02',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            instruments: [],
            referenceIds: [singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
          },
        },
        {
          sceneId: 'B03',
          sceneNumber: 3,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 10,
          editEndSec: 15,
          genStartSec: 10,
          genEndSec: 15,
          syncOffsetSec: 0,
          flowPrompt: 'Golden sunlight on studio window.',
          ltxPrompt: 'Light shimmer.',
          attributes: {
            sceneId: 'B03',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
      ],
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const attemptsByScene = new Map<number, number>()
    const mockProvider = createDynamicMockFlowProvider({ capturedSubmits })

    const selectiveQc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(input) {
        const count = (attemptsByScene.get(input.sceneNumber) ?? 0) + 1
        attemptsByScene.set(input.sceneNumber, count)
        const shouldApprove =
          input.sceneNumber === 3 || (input.sceneNumber === 1 && count >= 2)
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            sceneId: input.sceneId,
            sceneNumber: input.sceneNumber,
            sceneCategory: input.sceneCategory,
            inspectedVersion: input.version,
            inspectedSha256: input.generatedSha256,
            decision: shouldApprove ? 'approved' : 'rejected',
            overallScore: shouldApprove ? 93 : 28,
            artistDecharacterized: !shouldApprove,
            blocksLtx25: !shouldApprove,
            summary: shouldApprove
              ? 'Identidade preservada.'
              : 'Rosto e barba divergentes do CharacterSheet oficial.',
            rejectionReasons: shouldApprove
              ? []
              : ['Rosto divergente do cantor oficial.', 'Barba fora do CharacterSheet.'],
            checkedCriteria: [],
            recommendedPromptPatch: shouldApprove
              ? null
              : 'Strictly preserve exact facial geometry, hair and beard from official CharacterSheet.',
            inspectedBy: 'antigravity_multimodal_scene_qc',
            comparedReferences: [],
          },
          correctedPrompt: null,
        }
      },
    }

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: selectiveQc,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, {
      approvalMode: 'autonomous',
      maxRetriesPerScene: 2,
      autoChainBrollVideos: false,
    })

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return snap.sceneFrameBatch?.status === 'waiting_human_approval'
    })

    const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    const batch = snap.sceneFrameBatch!
    expect(batch.approvedCount).toBe(2)
    expect(batch.rejectedCount).toBe(1)
    expect(batch.items['1']?.status).toBe('approved')
    expect(batch.items['1']?.attempts).toBe(2)
    expect(batch.items['1']?.promptRevisedCount).toBeGreaterThanOrEqual(1)
    expect(batch.items['2']?.status).toBe('rejected')
    expect(batch.items['2']?.attempts).toBe(2)
    expect(batch.items['3']?.status).toBe('approved')

    const updatedV01 = aiStudioRepository
      .listStoryboardScenes(run.id, owner)
      .find((s) => s.sceneNumber === 1)
    expect(updatedV01?.flowPrompt).toContain('Strictly preserve exact facial geometry')

    // V02 rejeitada JAMAIS é liberada para LTX-2.5!
    const v02Assets = aiStudioRepository
      .listSceneAssetsByRun(run.id, owner)
      .filter((a) => a.assetRole === 'frame_image' && a.sceneNumber === 2)
      .sort((a, b) => b.version - a.version)
    expect(v02Assets.length).toBe(2)
    expect(v02Assets[0]?.approvalStatus).toBe('rejected')
    expect(evaluateSceneFrameLtx25Eligibility(v02Assets[0]).allowed).toBe(false)
  })

  it('bloqueia cena de performance sem CharacterSheet obrigatório antes da submissão (nunca texto puro) e conclui demais cenas', async () => {
    const owner = 'user-batch-3'
    const { project, run, singerPermId, singerSheet } = seedProductionWithReferences(tempRoot, owner)

    // Remove o arquivo do CharacterSheet oficial do disco para forçar bloqueio preventivo real
    fs.unlinkSync(singerSheet.filePath)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 5,
          genStartSec: 0,
          genEndSec: 5,
          syncOffsetSec: 0,
          flowPrompt: 'Lead singer singing alone.',
          ltxPrompt: 'Singing.',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            instruments: [],
            referenceIds: [singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
          },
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
          flowPrompt: 'Studio window rain detail.',
          ltxPrompt: 'Rain.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
      ],
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const mockProvider = createDynamicMockFlowProvider({ capturedSubmits })
    const approvingQc: SceneFrameVisualQcEvaluator = {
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
            summary: 'OK',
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

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: approvingQc,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
    })

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return snap.sceneFrameBatch?.status === 'waiting_human_approval'
    })

    const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    const batch = snap.sceneFrameBatch!
    expect(batch.items['1']?.status).toBe('failed')
    expect(batch.items['1']?.attempts).toBe(0)
    expect(batch.items['2']?.status).toBe('approved')
    expect(capturedSubmits).toHaveLength(1)
  })

  it('persiste no SQLite, recupera após reinício, retoma sem duplicar aprovadas e impede filas duplicadas', async () => {
    const owner = 'user-batch-4'
    const { project, run, projDir } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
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
          flowPrompt: 'B-roll 1 studio light.',
          ltxPrompt: 'Light.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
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
          flowPrompt: 'B-roll 2 studio rain.',
          ltxPrompt: 'Rain.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
      ],
    })

    const b01File = writeUniquePng(path.join(projDir, '06_Imagens', 'B01_frame_v1.png'), 'b01-done')
    const b01Asset = aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: b01File.filePath,
      relativePath: '06_Imagens/B01_frame_v1.png',
      sha256: b01File.sha256,
      fileSize: fs.statSync(b01File.filePath).size,
      mimeType: 'image/png',
      provider: 'flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B-roll 1',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: {
        decision: 'approved',
        overallScore: 95,
        artistDecharacterized: false,
        blocksLtx25: false,
        summary: 'OK',
        rejectionReasons: [],
      },
    })

    const now = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'framebatch_orphaned_restart',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      authorizationId: 'auth-test',
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
      status: 'running',
      currentPhase: 'generating',
      currentSceneNumber: 2,
      currentSceneId: 'B02',
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'Gerando B02 antes do reinício...',
      maxRetriesPerScene: 3,
      orderedSceneNumbers: [1, 2],
      items: {
        '1': {
          sceneNumber: 1,
          sceneId: 'B01',
          category: 'NARRATIVE_BROLL',
          orderIndex: 0,
          status: 'approved',
          attempts: 1,
          maxAttempts: 3,
          currentJobId: null,
          providerJobId: null,
          latestAssetId: b01Asset.id,
          latestVersion: 1,
          lastError: null,
          lastQcScore: 95,
          lastQcSummary: 'OK',
          lastQcRejectionReasons: [],
          promptRevisedCount: 0,
          updatedAt: now,
        },
        '2': {
          sceneNumber: 2,
          sceneId: 'B02',
          category: 'NARRATIVE_BROLL',
          orderIndex: 1,
          status: 'generating',
          attempts: 0,
          maxAttempts: 3,
          currentJobId: null,
          providerJobId: null,
          latestAssetId: null,
          latestVersion: 0,
          lastError: null,
          lastQcScore: null,
          lastQcSummary: null,
          lastQcRejectionReasons: [],
          promptRevisedCount: 0,
          updatedAt: now,
        },
      },
      totalTargets: 2,
      completedCount: 1,
      generatedCount: 1,
      approvedCount: 1,
      rejectedCount: 0,
      pendingCount: 1,
      creditsUsedInBatch: 2,
      imagesGeneratedInBatch: 1,
      startedWithFreeModality: false,
      startedAt: now,
      elapsedMs: 4200,
      lastResumedAt: now,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      recentActivity: [],
      updatedAt: now,
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    let releaseSecondSubmit!: () => void
    const secondSubmitGate = new Promise<void>((resolve) => {
      releaseSecondSubmit = resolve
    })
    let secondSubmitEntered!: () => void
    const secondSubmitEnteredPromise = new Promise<void>((resolve) => {
      secondSubmitEntered = resolve
    })

    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      onSubmit: async () => {
        secondSubmitEntered()
        await secondSubmitGate
      },
    })
    const approvingQc: SceneFrameVisualQcEvaluator = {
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
            summary: 'OK',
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

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: approvingQc,
    })

    const recoveredSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(recoveredSnap.sceneFrameBatch?.status).toBe('paused')
    expect(recoveredSnap.sceneFrameBatch?.items['1']?.status).toBe('approved')
    expect(recoveredSnap.sceneFrameBatch?.items['2']?.status).toBe('pending')

    await orchestrator.resumeSceneFrameBatch(run.id, owner)
    await secondSubmitEnteredPromise

    // Seção 3: solicitação manual para o MESMO alvo já em execução no lote não bloqueia com erro
    // "Pause o lote" — associa-se ao trabalho existente sem duplicar submissões (capturedSubmits permanece 1).
    const attachedFrame = await orchestrator.enqueueGeneration(run.id, owner, {
      kind: 'scene_frame',
      sceneNumber: 2,
    })
    expect(attachedFrame.attachedToExisting).toBe(true)
    expect(attachedFrame.status).toBe('already_in_progress')
    expect(attachedFrame.coexistingWithBatch).toBe(true)

    releaseSecondSubmit()

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return Boolean(snap.sceneFrameBatch && snap.sceneFrameBatch.status !== 'running')
    })

    expect(capturedSubmits).toHaveLength(1)
    const doneSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(doneSnap.sceneFrameBatch?.approvedCount).toBe(2)
    expect(doneSnap.sceneFrameBatch?.imagesGeneratedInBatch).toBe(2)
  })

  it('dois cliques em Retomar nunca criam dois executores nem reenviam a mesma cena (duplicação B02 de Abba, Pai)', async () => {
    const owner = 'user-batch-4-race'
    const { project, run, projDir } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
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
          flowPrompt: 'B-roll 1 studio light.',
          ltxPrompt: 'Light.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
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
          flowPrompt: 'B-roll 2 studio rain.',
          ltxPrompt: 'Rain.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
      ],
    })

    const b01File = writeUniquePng(path.join(projDir, '06_Imagens', 'B01_frame_v1.png'), 'b01-done')
    const b01Asset = aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: b01File.filePath,
      relativePath: '06_Imagens/B01_frame_v1.png',
      sha256: b01File.sha256,
      fileSize: fs.statSync(b01File.filePath).size,
      mimeType: 'image/png',
      provider: 'flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B-roll 1',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: {
        decision: 'approved',
        overallScore: 95,
        artistDecharacterized: false,
        blocksLtx25: false,
        summary: 'OK',
        rejectionReasons: [],
      },
    })

    const now = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'framebatch_dispatch_race',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      authorizationId: 'auth-test',
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
      status: 'running',
      currentPhase: 'generating',
      currentSceneNumber: 2,
      currentSceneId: 'B02',
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'Gerando B02 antes do reinício...',
      maxRetriesPerScene: 3,
      orderedSceneNumbers: [1, 2],
      items: {
        '1': {
          sceneNumber: 1,
          sceneId: 'B01',
          category: 'NARRATIVE_BROLL',
          orderIndex: 0,
          status: 'approved',
          attempts: 1,
          maxAttempts: 3,
          currentJobId: null,
          providerJobId: null,
          latestAssetId: b01Asset.id,
          latestVersion: 1,
          lastError: null,
          lastQcScore: 95,
          lastQcSummary: 'OK',
          lastQcRejectionReasons: [],
          promptRevisedCount: 0,
          updatedAt: now,
        },
        '2': {
          sceneNumber: 2,
          sceneId: 'B02',
          category: 'NARRATIVE_BROLL',
          orderIndex: 1,
          status: 'generating',
          attempts: 0,
          maxAttempts: 3,
          currentJobId: null,
          providerJobId: null,
          latestAssetId: null,
          latestVersion: 0,
          lastError: null,
          lastQcScore: null,
          lastQcSummary: null,
          lastQcRejectionReasons: [],
          promptRevisedCount: 0,
          updatedAt: now,
        },
      },
      totalTargets: 2,
      completedCount: 1,
      generatedCount: 1,
      approvedCount: 1,
      rejectedCount: 0,
      pendingCount: 1,
      creditsUsedInBatch: 2,
      imagesGeneratedInBatch: 1,
      startedWithFreeModality: false,
      startedAt: now,
      elapsedMs: 4200,
      lastResumedAt: now,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      recentActivity: [],
      updatedAt: now,
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    let releaseSecondSubmit!: () => void
    const secondSubmitGate = new Promise<void>((resolve) => {
      releaseSecondSubmit = resolve
    })
    let secondSubmitEntered!: () => void
    const secondSubmitEnteredPromise = new Promise<void>((resolve) => {
      secondSubmitEntered = resolve
    })

    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      onSubmit: async () => {
        secondSubmitEntered()
        await secondSubmitGate
      },
    })
    const approvingQc: SceneFrameVisualQcEvaluator = {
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
            summary: 'OK',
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

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: approvingQc,
    })

    const recoveredSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(recoveredSnap.sceneFrameBatch?.status).toBe('paused')
    expect(recoveredSnap.sceneFrameBatch?.items['1']?.status).toBe('approved')
    expect(recoveredSnap.sceneFrameBatch?.items['2']?.status).toBe('pending')

    // Dois cliques em "Retomar" antes de o primeiro terminar a reconciliação e a validação da conta.
    const [first, second] = await Promise.all([
      orchestrator.resumeSceneFrameBatch(run.id, owner),
      orchestrator.resumeSceneFrameBatch(run.id, owner),
    ])
    expect(first.sceneFrameBatch).toBeTruthy()
    expect(second.sceneFrameBatch).toBeTruthy()
    await secondSubmitEnteredPromise
    await new Promise((resolve) => setTimeout(resolve, 100))
    releaseSecondSubmit()

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return Boolean(snap.sceneFrameBatch && snap.sceneFrameBatch.status !== 'running')
    })

    expect(capturedSubmits).toHaveLength(1)
  })

  it('pausa sem consumir créditos se modalidade gratuita virar paga no meio do lote e aplica backoff em rate limit 429', async () => {
    const owner = 'user-batch-5'
    const { project, run } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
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
          flowPrompt: 'B-roll 1 free.',
          ltxPrompt: 'Light.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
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
          flowPrompt: 'B-roll 2 paid switch check.',
          ltxPrompt: 'Rain.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
      ],
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      getCreditsPerImage: () => 0,
      // Tentativa 1: 429 transitório (aplica backoff e retenta B01 com sucesso)
      // Tentativa 3 (B02): Google Flow informa saldo insuficiente real -> pausa limpa preservando B01!
      failSubmitOnceWith: (attempt) =>
        attempt === 1
          ? 'HTTP 429 Too Many Requests — rate limit'
          : attempt >= 3
            ? 'FLOW_INSUFFICIENT_CREDITS: Google Flow reports insufficient credits for this account.'
            : null,
    })

    const approvingQc: SceneFrameVisualQcEvaluator = {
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
            overallScore: 97,
            artistDecharacterized: false,
            blocksLtx25: false,
            summary: 'OK',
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

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: approvingQc,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
    })

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return snap.sceneFrameBatch?.status === 'paused'
    })

    const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    const batch = snap.sceneFrameBatch!
    expect(batch.status).toBe('paused')
    expect(batch.items['1']?.status).toBe('approved')
    expect(batch.items['2']?.status).toBe('pending')
    expect(batch.errorMessage).toContain('FLOW_INSUFFICIENT_CREDITS')
    expect(batch.creditsUsedInBatch).toBe(0)
    expect(capturedSubmits).toHaveLength(1)
  })

  it('cadeia completa B-roll ponta a ponta (1 clique → Frame → QC → Vídeo Veo automático): preserva aprovada, avalia pendente, regenera reprovada e dispara todos os vídeos B-roll sem novo clique', async () => {
    const owner = 'user-broll-e2e-6'
    const { project, run, projDir } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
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
          flowPrompt: 'Rain droplets slowly sliding on tall warm freijo studio window.',
          ltxPrompt: '',
          veoPrompt: 'Slow atmospheric dolly across raindrops on sunlit wooden window, peaceful light.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'Warm tungsten dust motes floating near library window.',
          ltxPrompt: '',
          veoPrompt: 'Gentle floating dust particles illuminated by warm 2700K sunbeams.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
        {
          sceneId: 'B03',
          sceneNumber: 3,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 12,
          editEndSec: 18,
          genStartSec: 12,
          genEndSec: 18,
          syncOffsetSec: 0,
          flowPrompt: 'Close-up silhouette of warm rain outside glass panes.',
          ltxPrompt: '',
          veoPrompt: 'Soft rain ripples shimmering outside wooden studio window.',
          attributes: {
            sceneId: 'B03',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
      ],
    })

    // B01: frame JÁ aprovado -> não gera frame, mas DEVE disparar vídeo B-roll automaticamente!
    const b01Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'B01_frame_v1.png'), 'b01-preapproved')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: b01Frame.filePath,
      relativePath: '06_Imagens/B01_frame_v1.png',
      sha256: b01Frame.sha256,
      fileSize: fs.statSync(b01Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B01 frame',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: {
        decision: 'approved',
        overallScore: 96,
        artistDecharacterized: false,
        blocksLtx25: false,
        summary: 'Frame B01 aprovado previamente.',
        rejectionReasons: [],
      },
    })

    // B02: frame pendente em disco sem QC -> avalia pelo QC, aprova e dispara vídeo B-roll automaticamente!
    const b02Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'B02_frame_v1.png'), 'b02-pending')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 2,
      sceneId: 'B02',
      assetRole: 'frame_image',
      version: 1,
      localPath: b02Frame.filePath,
      relativePath: '06_Imagens/B02_frame_v1.png',
      sha256: b02Frame.sha256,
      fileSize: fs.statSync(b02Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B02 frame pending',
      approvalStatus: 'pending',
    })

    // B03: sem frame -> gera tentativa 1 (QC reprova) -> repara prompt -> gera tentativa 2 (QC aprova) -> dispara vídeo B-roll!
    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      getCreditsPerImage: () => 2,
      getCreditsPerVideo: () => 0,
    })

    let b03QcCalls = 0
    const brollQc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(input) {
        if (input.sceneNumber === 3) {
          b03QcCalls += 1
          const pass = b03QcCalls >= 2
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              sceneId: input.sceneId,
              sceneNumber: input.sceneNumber,
              sceneCategory: input.sceneCategory,
              inspectedVersion: input.version,
              inspectedSha256: input.generatedSha256,
              decision: pass ? 'approved' : 'rejected',
              overallScore: pass ? 94 : 35,
              artistDecharacterized: false,
              blocksLtx25: !pass,
              summary: pass ? 'Frame B03 corrigido e aprovado.' : 'Iluminação fora da Bíblia Visual.',
              rejectionReasons: pass ? [] : ['Iluminação fria incompatível com a Bíblia Visual.'],
              checkedCriteria: [],
              recommendedPromptPatch: pass
                ? null
                : 'Use warm 2700K golden tungsten light matching [broll_janela] window glass.',
              inspectedBy: 'antigravity_multimodal_scene_qc',
              comparedReferences: [],
            },
            correctedPrompt: null,
          }
        }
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
            summary: `Frame ${input.sceneId} aprovado.`,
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

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: brollQc,
    })

    // 1 único clique em "Gerar todos os frames automaticamente" (autoChainBrollVideos = true por padrão!)
    await orchestrator.startSceneFrameBatch(run.id, owner, {
      approvalMode: 'autonomous',
    })

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return Boolean(snap.sceneFrameBatch && snap.sceneFrameBatch.status !== 'running')
    })

    const finalSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    const batch = finalSnap.sceneFrameBatch!
    expect(batch.status).toBe('completed')
    expect(batch.autoChainBrollVideos).toBe(true)
    expect(batch.brollTotalScenes).toBe(3)
    expect(batch.brollFramesApprovedCount).toBe(3)
    expect(batch.brollFramesPendingCount).toBe(0)
    expect(batch.brollVideosCompletedCount).toBe(3)
    expect(batch.brollVideosErrorCount).toBe(0)
    expect(batch.brollVideosPausedCount).toBe(0)
    expect(batch.videosGeneratedInBatch).toBe(3)

    // Imagens geradas: APENAS as 2 tentativas de B03 (B01 preservada, B02 aprovada via QC existente!)
    expect(capturedSubmits).toHaveLength(2)
    // Vídeos B-roll gerados automaticamente para TODAS as 3 cenas, em modo image_to_video com frame aprovado!
    expect(capturedVideoSubmits).toHaveLength(3)
    expect(capturedVideoSubmits.map((v) => v.sceneId)).toEqual(['B01', 'B02', 'B03'])
    for (const vidReq of capturedVideoSubmits) {
      expect(vidReq.mode).toBe('image_to_video')
      expect(vidReq.sourceImagePath).toBeTruthy()
      expect(vidReq.settings.videoModel).toBe('Veo 3.1 - Lite [Lower Priority]')
    }

    // Todos os 3 vídeos B-roll salvos no SQLite e em disco como aprovados
    for (const sceneNum of [1, 2, 3]) {
      const vid = aiStudioRepository
        .listSceneAssetsByRun(run.id, owner)
        .find((a) => a.sceneNumber === sceneNum && a.assetRole === 'broll_video')
      expect(vid).toBeTruthy()
      expect(vid?.approvalStatus).toBe('approved')
      expect(fs.existsSync(vid!.localPath)).toBe(true)
    }
  })

  it('segurança B-roll: nunca gera vídeo com frame rejeitado e pausa apenas a cena cujo modelo gratuito virou pago sem quebrar o restante da fila', async () => {
    const owner = 'user-broll-safety-7'
    const { project, run, singerPermId } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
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
          flowPrompt: 'B01 rejected frame test.',
          ltxPrompt: '',
          veoPrompt: 'B01 video must NEVER run.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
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
          flowPrompt: 'B02 approved frame, free video model turns paid.',
          ltxPrompt: '',
          veoPrompt: 'B02 video must pause when free turns paid.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
        {
          sceneId: 'V03',
          sceneNumber: 3,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 10,
          editEndSec: 15,
          genStartSec: 10,
          genEndSec: 15,
          syncOffsetSec: 0,
          flowPrompt: 'Lead singer singing intimately in warm wooden studio.',
          ltxPrompt: 'Natural singing.',
          veoPrompt: '',
          attributes: {
            sceneId: 'V03',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            instruments: [],
            referenceIds: [
              singerPermId,
              'ref-01-cantor',
              'ref-02-cantor-character-sheet',
              'ref-cenario-persp-1',
              'ref-microfone',
            ],
          },
        },
      ],
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    let allowB01Approval = false
    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      getCreditsPerImage: () => 2,
      getCreditsPerVideo: () => 20,
      // Após liberação da barreira de imagens: B01 conclui vídeo; B02 (2ª tentativa de vídeo) recebe recusa real de créditos -> pausa APENAS B02!
      failVideoSubmitOnceWith: (attempt) =>
        attempt === 2
          ? 'FLOW_INSUFFICIENT_CREDITS: Google Flow reports insufficient credits for video generation.'
          : null,
    })

    const selectiveQc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(input) {
        // B01 reprova na primeira fase -> barreira de imagens segura TODOS os vídeos (nem B01 nem B02 são enviados)!
        const pass = input.sceneNumber !== 1 || allowB01Approval
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            sceneId: input.sceneId,
            sceneNumber: input.sceneNumber,
            sceneCategory: input.sceneCategory,
            inspectedVersion: input.version,
            inspectedSha256: input.generatedSha256,
            decision: pass ? 'approved' : 'rejected',
            overallScore: pass ? 95 : 20,
            artistDecharacterized: false,
            blocksLtx25: !pass,
            summary: pass ? 'Aprovado.' : 'Reprovado no QC visual.',
            rejectionReasons: pass ? [] : ['Artefato severo na imagem.'],
            checkedCriteria: [],
            recommendedPromptPatch: null,
            inspectedBy: 'antigravity_multimodal_scene_qc',
            comparedReferences: [],
          },
          correctedPrompt: null,
        }
      },
    }

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: selectiveQc,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, {
      approvalMode: 'autonomous',
      maxRetriesPerScene: 1,
    })

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return Boolean(snap.sceneFrameBatch && snap.sceneFrameBatch.status !== 'running')
    })

    const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    const batch = snap.sceneFrameBatch!
    expect(batch.status).toBe('waiting_human_approval')
    expect(batch.storyboardPhaseState?.barrier.satisfied).toBe(false)

    // B01: frame rejeitado -> barreira de imagens mantém TODOS os vídeos retidos (JAMAIS envia B01 ou B02!)
    expect(batch.items['1']?.status).toBe('rejected')
    expect(batch.items['1']?.videoStatus).toBe('waiting_approved_frame')
    expect(batch.items['2']?.status).toBe('approved')
    expect(batch.items['2']?.videoStatus).toBe('ready_to_generate')
    expect(batch.items['3']?.status).toBe('approved')
    expect(capturedVideoSubmits).toHaveLength(0)

    // Fase 2: ao corrigir e aprovar B01, a barreira libera automaticamente -> B01 gera vídeo e B02 pausa isoladamente em FLOW_INSUFFICIENT_CREDITS!
    allowB01Approval = true
    await orchestrator.resumeSceneFrameBatch(run.id, owner)

    await waitForBatch(() => {
      const s = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return Boolean(s.sceneFrameBatch && s.sceneFrameBatch.status !== 'running')
    })

    const afterBatch = orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch!
    expect(afterBatch.storyboardPhaseState?.barrier.satisfied).toBe(true)
    expect(afterBatch.items['1']?.status).toBe('approved')
    expect(afterBatch.items['1']?.videoStatus).toBe('completed')
    expect(afterBatch.items['2']?.status).toBe('approved')
    expect(afterBatch.items['2']?.videoStatus).toBe('paused_needs_intervention')
    expect(afterBatch.items['2']?.lastVideoErrorCode).toBe('FLOW_INSUFFICIENT_CREDITS')
    expect(afterBatch.brollVideosPausedCount).toBe(1)
    expect(afterBatch.items['3']?.status).toBe('approved')
    expect(capturedVideoSubmits).toHaveLength(1)
  })

  it('persiste cadeia B-roll no SQLite, recupera após reinício no meio do vídeo sem duplicar frames/vídeos e bloqueia disparo direto sem frame aprovado', async () => {
    const owner = 'user-broll-restart-8'
    const { project, run, projDir } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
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
          flowPrompt: 'B01 already done frame + video.',
          ltxPrompt: '',
          veoPrompt: 'B01 video already completed.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'B02 frame approved before crash; video interrupted.',
          ltxPrompt: '',
          veoPrompt: 'B02 video should resume cleanly.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
      ],
    })

    // B01: frame aprovado + vídeo concluído em disco
    const b01Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'B01_frame_v1.png'), 'b01-f')
    const b01FrameAsset = aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: b01Frame.filePath,
      relativePath: '06_Imagens/B01_frame_v1.png',
      sha256: b01Frame.sha256,
      fileSize: fs.statSync(b01Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B01',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })
    const b01VidPath = path.join(projDir, '07_Videos', 'B01_broll_v1.mp4')
    fs.mkdirSync(path.dirname(b01VidPath), { recursive: true })
    fs.writeFileSync(b01VidPath, Buffer.from('mp4-b01-done', 'utf8'))
    const b01VidAsset = aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'broll_video',
      version: 1,
      localPath: b01VidPath,
      relativePath: '07_Videos/B01_broll_v1.mp4',
      sha256: crypto.createHash('sha256').update('mp4-b01-done').digest('hex'),
      fileSize: 12,
      mimeType: 'video/mp4',
      provider: 'google_flow_veo',
      modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
      promptUsed: 'B01 video',
      approvalStatus: 'approved',
    })

    // B02: frame aprovado em disco, mas Atlas reiniciou enquanto vídeo estava 'generating'
    const b02Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'B02_frame_v1.png'), 'b02-f')
    const b02FrameAsset = aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 2,
      sceneId: 'B02',
      assetRole: 'frame_image',
      version: 1,
      localPath: b02Frame.filePath,
      relativePath: '06_Imagens/B02_frame_v1.png',
      sha256: b02Frame.sha256,
      fileSize: fs.statSync(b02Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B02',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    const now = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'framebatch_broll_crash_recovery',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      authorizationId: 'auth-test',
      approvalMode: 'autonomous',
      scope: 'broll_only',
      autoChainBrollVideos: true,
      brollDownloadQuality: 'original',
      status: 'running',
      currentPhase: 'generating_broll_video',
      currentSceneNumber: 2,
      currentSceneId: 'B02',
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'Gerando vídeo B-roll da cena B02 antes do fechamento...',
      maxRetriesPerScene: 3,
      orderedSceneNumbers: [1, 2],
      items: {
        '1': {
          sceneNumber: 1,
          sceneId: 'B01',
          category: 'NARRATIVE_BROLL',
          orderIndex: 0,
          status: 'approved',
          attempts: 1,
          maxAttempts: 3,
          currentJobId: null,
          providerJobId: null,
          latestAssetId: b01FrameAsset.id,
          latestVersion: 1,
          lastError: null,
          lastQcScore: 95,
          lastQcSummary: 'OK',
          lastQcRejectionReasons: [],
          promptRevisedCount: 0,
          videoStatus: 'completed',
          videoAttempts: 1,
          maxVideoAttempts: 2,
          latestVideoAssetId: b01VidAsset.id,
          latestVideoVersion: 1,
          updatedAt: now,
        },
        '2': {
          sceneNumber: 2,
          sceneId: 'B02',
          category: 'NARRATIVE_BROLL',
          orderIndex: 1,
          status: 'approved',
          attempts: 1,
          maxAttempts: 3,
          currentJobId: null,
          providerJobId: null,
          latestAssetId: b02FrameAsset.id,
          latestVersion: 1,
          lastError: null,
          lastQcScore: 95,
          lastQcSummary: 'OK',
          lastQcRejectionReasons: [],
          promptRevisedCount: 0,
          videoStatus: 'generating',
          videoAttempts: 0,
          maxVideoAttempts: 2,
          updatedAt: now,
        },
      },
      totalTargets: 2,
      completedCount: 1,
      generatedCount: 2,
      approvedCount: 2,
      rejectedCount: 0,
      pendingCount: 0,
      brollTotalScenes: 2,
      brollFramesApprovedCount: 2,
      brollFramesPendingCount: 0,
      brollVideosGeneratingCount: 1,
      brollVideosCompletedCount: 1,
      brollVideosErrorCount: 0,
      brollVideosPausedCount: 0,
      videosGeneratedInBatch: 1,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 2,
      startedWithFreeModality: false,
      startedWithFreeVideoModality: true,
      startedAt: now,
      elapsedMs: 9000,
      lastResumedAt: now,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      recentActivity: [],
      updatedAt: now,
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    let releaseVideoGate!: () => void
    const videoGate = new Promise<void>((r) => {
      releaseVideoGate = r
    })
    let videoEntered!: () => void
    const videoEnteredPromise = new Promise<void>((r) => {
      videoEntered = r
    })

    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      getCreditsPerVideo: () => 0,
      onVideoSubmit: async () => {
        videoEntered()
        await videoGate
      },
    })
    const approvingQc: SceneFrameVisualQcEvaluator = {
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
            summary: 'OK',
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

    const { orchestrator, flowSceneService } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: approvingQc,
    })

    // 1. Reconciliação após reinício: pausa com segurança e volta B02 para ready_to_generate preservando B01!
    const recovered = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(recovered.sceneFrameBatch?.status).toBe('paused')
    expect(recovered.sceneFrameBatch?.items['1']?.videoStatus).toBe('completed')
    expect(recovered.sceneFrameBatch?.items['2']?.videoStatus).toBe('ready_to_generate')

    // 2. Retomar gera APENAS o vídeo B02 (ZERO regeneração de frame, ZERO duplicação de B01)
    await orchestrator.resumeSceneFrameBatch(run.id, owner)
    await videoEnteredPromise

    // 3. Seção 3: solicitação manual para o MESMO B-roll em execução no lote associa-se sem duplicar nem bloquear!
    const attachedBroll = await orchestrator.enqueueGeneration(run.id, owner, {
      kind: 'broll_video',
      sceneNumber: 2,
    })
    expect(attachedBroll.attachedToExisting).toBe(true)
    expect(attachedBroll.status).toBe('already_in_progress')
    expect(attachedBroll.coexistingWithBatch).toBe(true)

    releaseVideoGate()

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return snap.sceneFrameBatch?.status === 'completed'
    })

    expect(capturedSubmits).toHaveLength(0)
    expect(capturedVideoSubmits).toHaveLength(1)
    expect(capturedVideoSubmits[0]?.sceneId).toBe('B02')

    const finished = orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch!
    expect(finished.brollFramesApprovedCount).toBe(2)
    expect(finished.brollVideosCompletedCount).toBe(2)

    // 4. Segurança direta: chamada direta a generateBrollVideo para cena sem frame aprovado é bloqueada!
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
    })
    const blockedDirect = await flowSceneService.generateBrollVideo({
      requestId: 'req-direct-no-frame',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      approval: anchor,
      sceneNumber: 99,
      sceneId: 'B99',
      prompt: 'Must fail without approved frame',
    })
    expect(blockedDirect.status).toBe('needs_approval')
    expect(blockedDirect.error?.code).toBe('BROLL_APPROVED_FRAME_REQUIRED')
  })

  it('barreira Imagens Primeiro, Vídeos Depois (maxConcurrency=2): conclui frames V02/V03 + QC + preparo ComfyUI antes de liberar vídeo B01 no Veo Watchdog', async () => {
    const owner = 'user-nonblocking-queues-9'
    const { project, run, projDir, singerPermId } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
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
          flowPrompt: 'B01 frame already approved.',
          ltxPrompt: '',
          veoPrompt: 'Slow dolly push-in over wooden library rain window.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
        {
          sceneId: 'V02',
          sceneNumber: 2,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'Lead singer singing intimately in warm wooden studio.',
          ltxPrompt: 'Natural lipsync performance.',
          veoPrompt: '',
          attributes: {
            sceneId: 'V02',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            instruments: [],
            referenceIds: [
              singerPermId,
              'ref-01-cantor',
              'ref-02-cantor-character-sheet',
              'ref-cenario-persp-1',
              'ref-microfone',
            ],
          },
        },
        {
          sceneId: 'V03',
          sceneNumber: 3,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 12,
          editEndSec: 18,
          genStartSec: 12,
          genEndSec: 18,
          syncOffsetSec: 0,
          flowPrompt: 'Lead singer chorus close-up in warm studio light.',
          ltxPrompt: 'Emotional chorus lipsync.',
          veoPrompt: '',
          attributes: {
            sceneId: 'V03',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            instruments: [],
            referenceIds: [
              singerPermId,
              'ref-01-cantor',
              'ref-02-cantor-character-sheet',
              'ref-cenario-persp-1',
              'ref-microfone',
            ],
          },
        },
      ],
    })

    // B01 já tem frame aprovado, mas V02 e V03 ainda precisam de frames -> vídeo B01 SÓ pode disparar após V02 e V03 aprovados!
    const b01Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'B01_frame_v1.png'), 'b01-nb-9')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: b01Frame.filePath,
      relativePath: '06_Imagens/B01_frame_v1.png',
      sha256: b01Frame.sha256,
      fileSize: fs.statSync(b01Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B01',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    let releaseSlowVeo = false
    const timeline: string[] = []
    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      maxConcurrency: 2,
      getCreditsPerImage: () => 2,
      getCreditsPerVideo: () => 0,
      onSubmit: (_req, seq) => {
        timeline.push(`frame_submit:${seq}`)
      },
      onVideoSubmit: () => {
        timeline.push('video_submit:B01')
      },
      getJobOverride: async (id) => {
        if (id.startsWith('fp-broll-vid-') && !releaseSlowVeo) {
          return {
            externalJobId: id,
            status: 'running',
            stageLabel: 'Veo Lower Priority renderizando B01 remotamente...',
          }
        }
        return null
      },
    })

    const approvingQc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(input) {
        timeline.push(`qc_approved:${input.sceneId}`)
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
            summary: 'OK',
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

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: approvingQc,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, { approvalMode: 'autonomous' })

    // Após todas as imagens aprovadas (barreira satisfeita), B01 dispara automaticamente no Veo e entra no Watchdog!
    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      const b = snap.sceneFrameBatch
      return Boolean(
        b &&
        b.status === 'running' &&
        b.items['1']?.videoStatus === 'generating' &&
        (b.remoteWatchdogJobs?.length ?? 0) === 1 &&
        b.items['2']?.status === 'approved' &&
        b.items['3']?.status === 'approved' &&
        b.ltxReadyScenesCount === 2,
      )
    })

    // Prova cronológica: o vídeo B01 SÓ foi submetido DEPOIS da aprovação de V02 e V03!
    const videoIdx = timeline.indexOf('video_submit:B01')
    expect(videoIdx).toBeGreaterThan(timeline.indexOf('qc_approved:V02'))
    expect(videoIdx).toBeGreaterThan(timeline.indexOf('qc_approved:V03'))

    const midSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    const midBatch = midSnap.sceneFrameBatch!
    expect(midBatch.storyboardPhaseState?.barrier.satisfied).toBe(true)
    expect(midBatch.queues?.images.completedCount).toBe(3)
    expect(midBatch.queues?.qc.completedCount).toBe(3)
    expect(midBatch.queues?.brollVideos.status).toBe('waiting_provider')
    expect(midBatch.queues?.ltxPrep.completedCount).toBe(2)
    expect(midBatch.remoteWatchdogJobs?.length).toBe(1)
    expect(midBatch.remoteWatchdogJobs?.[0]?.sceneId).toBe('B01')
    expect(midBatch.remoteWatchdogJobs?.[0]?.isLowerPriority).toBe(true)

    // Agora libera a conclusão remota do vídeo B01 -> Fila de Downloads baixa e conclui tudo!
    releaseSlowVeo = true

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return snap.sceneFrameBatch?.status === 'completed'
    })

    const finalBatch = orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch!
    expect(finalBatch.status).toBe('completed')
    expect(finalBatch.approvedCount).toBe(3)
    expect(finalBatch.brollVideosCompletedCount).toBe(1)
    expect(finalBatch.ltxReadyScenesCount).toBe(2)
    expect(finalBatch.ltxTotalPerformanceScenes).toBe(2)
    expect(capturedSubmits).toHaveLength(2)
    expect(capturedVideoSubmits).toHaveLength(1)
  })

  it('regressão Abba, Pai (B02 ativo no FlowPilot + 409 job_running no selftest): Watchdog acompanha sem duplicar, QC roda em paralelo, recupera MP4 e continua frames', async () => {
    const owner = 'user-abba-b02-watchdog-10'
    const { project, run, projDir, singerPermId } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'B02',
          sceneNumber: 1,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'B02 wide establishing shot.',
          ltxPrompt: '',
          veoPrompt: 'Slow frontal dolly push-in.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
        {
          sceneId: 'B04',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'B04 pending frame already on disk.',
          ltxPrompt: '',
          veoPrompt: 'Rain drops sliding across glass window.',
          attributes: {
            sceneId: 'B04',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
        {
          sceneId: 'V05',
          sceneNumber: 3,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 12,
          editEndSec: 18,
          genStartSec: 12,
          genEndSec: 18,
          syncOffsetSec: 0,
          flowPrompt: 'Lead singer performance frame.',
          ltxPrompt: 'Natural singing.',
          veoPrompt: '',
          attributes: {
            sceneId: 'V05',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            instruments: [],
            referenceIds: [
              singerPermId,
              'ref-01-cantor',
              'ref-02-cantor-character-sheet',
              'ref-cenario-persp-1',
              'ref-microfone',
            ],
          },
        },
      ],
    })

    // B02 já tem frame aprovado e um job remoto Veo Lower Priority `uncertain_needs_reconciliation` AINDA ATIVO no FlowPilot!
    const b02Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'B02_frame_v1.png'), 'b02-abba')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'B02',
      assetRole: 'frame_image',
      version: 1,
      localPath: b02Frame.filePath,
      relativePath: '06_Imagens/B02_frame_v1.png',
      sha256: b02Frame.sha256,
      fileSize: fs.statSync(b02Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B02',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'brollvid-abba-b02-uncertain',
      toolName: 'flow_generate_broll',
      sceneNumber: 1,
      referenceId: 'B02',
      generatedVideosCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: 'fp-remote-b02-abba',
      errorCode: 'FLOW_VIDEO_POLL_TIMEOUT',
      metadata: { sceneId: 'B02', model: 'Veo 3.1 - Lite [Lower Priority]', duration: 6 },
    })

    // B04 tem frame pendente em disco -> QC paralelo deve avaliá-lo e aprová-lo MESMO enquanto B02 roda no Veo!
    const b04Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'B04_frame_v1.png'), 'b04-abba')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 2,
      sceneId: 'B04',
      assetRole: 'frame_image',
      version: 1,
      localPath: b04Frame.filePath,
      relativePath: '06_Imagens/B04_frame_v1.png',
      sha256: b04Frame.sha256,
      fileSize: fs.statSync(b04Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B04',
      approvalStatus: 'pending',
    })

    let b02RemoteDone = false
    let selftestCalledWhileBusy = false
    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      maxConcurrency: 1,
      getCreditsPerImage: () => 2,
      getCreditsPerVideo: () => 0,
      runSelftestOverride: async () => {
        if (!b02RemoteDone) {
          selftestCalledWhileBusy = true
          return {
            passed: false,
            busyWithRunningJob: true,
            checks: [],
            message: 'Selftest indisponível enquanto um job está em execução no FlowPilot.',
          }
        }
        return { passed: true, checks: [{ name: 'ingredients_attach', passed: true, detail: 'ok' }] }
      },
      getJobOverride: async (id) => {
        if (id === 'fp-remote-b02-abba') {
          if (!b02RemoteDone) {
            return {
              externalJobId: id,
              status: 'running',
              stageLabel: 'Veo 3.1 - Lite [Lower Priority] renderizando B02...',
            }
          }
          return {
            externalJobId: id,
            status: 'completed',
            creditsUsed: 0,
            modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
            assets: [
              {
                id: 'media-b02-abba',
                uri: `/jobs/${id}/files/0`,
                mimeType: 'video/mp4',
                fileName: 'b02.mp4',
                metadata: { mediaId: 'media-b02-abba', modelUsed: 'Veo 3.1 - Lite [Lower Priority]' },
              },
            ],
          }
        }
        return null
      },
    })

    const approvingQc: SceneFrameVisualQcEvaluator = {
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
            overallScore: 97,
            artistDecharacterized: false,
            blocksLtx25: false,
            summary: `QC aprovou ${input.sceneId}.`,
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

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: approvingQc,
      verifyDomSelectorsOnStart: true,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, { approvalMode: 'autonomous' })

    // Enquanto B02 AINDA está rodando remotamente (`fp-remote-b02-abba`), o Watchdog o acompanha
    // E a Fila de QC JÁ avalia e aprova B04 em paralelo sem bloquear!
    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      const b = snap.sceneFrameBatch
      return Boolean(
        b &&
        b.status === 'running' &&
        b.items['1']?.videoProviderJobId === 'fp-remote-b02-abba' &&
        b.items['2']?.status === 'approved',
      )
    })

    // Libera conclusão remota de B02 -> Watchdog + Downloads recuperam o MP4 de B02 sem duplicar,
    // depois Fila de Imagens gera V05 e Fila de Vídeos conclui B04!
    b02RemoteDone = true

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return snap.sceneFrameBatch?.status === 'completed'
    })

    const finalBatch = orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch!
    expect(finalBatch.status).toBe('completed')
    expect(finalBatch.errorMessage).toBeNull()
    expect(finalBatch.approvedCount).toBe(3)
    expect(finalBatch.brollVideosCompletedCount).toBe(2)
    expect(finalBatch.ltxReadyScenesCount).toBe(1)

    // B02 JAMAIS foi duplicado em `submitVideo` (somente B04 precisou de novo vídeo!)
    expect(capturedVideoSubmits.map((v) => v.sceneId)).toEqual(['B04'])
    // V05 foi gerado normalmente com ingredientes oficiais após B02 liberar a sessão FlowPilot
    expect(capturedSubmits.map((s) => s.sceneId)).toEqual(['V05'])

    // Ledger de B02 reconciliado de `uncertain_needs_reconciliation` -> `committed` (0 cr.) e MP4 salvo em disco!
    const b02Ledger = aiStudioRepository.getCostLedgerByRequestId('brollvid-abba-b02-uncertain')
    expect(b02Ledger?.status).toBe('committed')
    expect(b02Ledger?.actualCredits).toBe(0)
    const b02Video = aiStudioRepository
      .listSceneAssetsByRun(run.id, owner)
      .find((a) => a.sceneNumber === 1 && a.assetRole === 'broll_video')
    expect(b02Video).toBeTruthy()
    expect(b02Video?.externalJobId).toBe('fp-remote-b02-abba')
    expect(fs.existsSync(b02Video!.localPath)).toBe(true)
    expect(selftestCalledWhileBusy).toBe(false)
  })

  it('Watchdog recupera download pendente de vídeo já concluído remotamente (0 duplicações) e libera ledger de job remoto falho para retentativa segura', async () => {
    const owner = 'user-watchdog-recovery-11'
    const { project, run, projDir } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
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
          flowPrompt: 'B01 already finished remotely.',
          ltxPrompt: '',
          veoPrompt: 'B01 video prompt.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'B02 failed remotely and needs controlled retry.',
          ltxPrompt: '',
          veoPrompt: 'B02 video prompt.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
      ],
    })

    for (const [sceneNum, sceneId] of [
      [1, 'B01'],
      [2, 'B02'],
    ] as const) {
      const f = writeUniquePng(path.join(projDir, '06_Imagens', `${sceneId}_frame_v1.png`), `rec-${sceneId}`)
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner,
        projectId: project.id,
        runId: run.id,
        sceneNumber: sceneNum,
        sceneId,
        assetRole: 'frame_image',
        version: 1,
        localPath: f.filePath,
        relativePath: `06_Imagens/${sceneId}_frame_v1.png`,
        sha256: f.sha256,
        fileSize: fs.statSync(f.filePath).size,
        mimeType: 'image/png',
        provider: 'google_flow_flowpilot',
        modelUsed: 'Nano Banana 2.1',
        promptUsed: sceneId,
        approvalStatus: 'approved',
        pilotQcAccepted: true,
        qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
      })
    }

    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'req-b01-already-done',
      toolName: 'flow_generate_broll',
      sceneNumber: 1,
      referenceId: 'B01',
      generatedVideosCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: 'fp-already-done-b01',
      metadata: { sceneId: 'B01', model: 'Veo 3.1 - Lite [Lower Priority]', duration: 6 },
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'req-b02-remote-failed',
      toolName: 'flow_generate_broll',
      sceneNumber: 2,
      referenceId: 'B02',
      generatedVideosCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: 'fp-failed-b02',
      metadata: { sceneId: 'B02', model: 'Veo 3.1 - Lite [Lower Priority]', duration: 6 },
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      getCreditsPerVideo: () => 0,
      getJobOverride: async (id) => {
        if (id === 'fp-already-done-b01') {
          return {
            externalJobId: id,
            status: 'completed',
            creditsUsed: 0,
            modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
            assets: [
              {
                id: 'media-done-b01',
                uri: `/jobs/${id}/files/0`,
                mimeType: 'video/mp4',
                fileName: 'b01_done.mp4',
              },
            ],
          }
        }
        if (id === 'fp-failed-b02') {
          return {
            externalJobId: id,
            status: 'failed',
            errorMessage: 'Transient Veo backend failure',
          }
        }
        return null
      },
    })

    const approvingQc: SceneFrameVisualQcEvaluator = {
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
            summary: 'OK',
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

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: approvingQc,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, {
      approvalMode: 'autonomous',
      scope: 'broll_only',
    })

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return snap.sceneFrameBatch?.status === 'completed'
    })

    const finalBatch = orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch!
    expect(finalBatch.status).toBe('completed')
    expect(finalBatch.brollVideosCompletedCount).toBe(2)
    expect(finalBatch.recoveredJobsCount).toBe(1)

    // B01 recuperado direto por download (ZERO reenvio duplicado); B02 reconciliado e retentado 1 vez!
    expect(capturedVideoSubmits.map((v) => v.sceneId)).toEqual(['B02'])
    expect(aiStudioRepository.getCostLedgerByRequestId('req-b01-already-done')?.status).toBe('committed')
    expect(aiStudioRepository.getCostLedgerByRequestId('req-b02-remote-failed')?.status).toBe('released')
    expect(aiStudioRepository.getCostLedgerByRequestId('req-b02-remote-failed')?.actualCredits).toBe(0)
  })

  it('sem limite de tempo padrão para Veo (0 = ilimitado, override explícito preservado) e 409 job_running no selftest nunca vira GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE', () => {
    expect(resolveFlowVideoPollTimeoutMs('Veo 3.1 - Lite [Lower Priority]')).toBe(0)
    expect(resolveFlowVideoPollTimeoutMs('Veo 3.1 - Fast')).toBe(0)
    expect(resolveFlowVideoPollTimeoutMs('Veo 3.1 - Lite [Lower Priority]', 90_000)).toBe(90_000)

    const rev = getDefaultFlowCompatStore().getActiveRevision()
    const compatBusy = evaluateFlowPilotCompatibility({
      flowPilotVersion: '0.1.5',
      compatHeaderValue: rev,
      expectedRevision: rev,
      compatDiagnostics: {
        hookVersion: '6.1.0',
        headerValue: rev,
        patchedModules: ['references.js'],
        appliedRules: ['rule-1'],
        unmatchedRules: [],
        healthy: true,
      },
      selftestReport: {
        passed: false,
        busyWithRunningJob: true,
        checks: [],
        message: 'Selftest indisponível enquanto um job está em execução no FlowPilot.',
      },
    })
    expect(compatBusy.compatible).toBe(false)
    expect(compatBusy.errorCode).toBe('FLOW_SESSION_BUSY')
    expect(compatBusy.errorCode).not.toBe('GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE')
  })

  it('Watchdog preserva sem duplicar cena com generation_timeout (30 min no FlowPilot, existe no Google Flow) e continua todas as outras cenas', async () => {
    const owner = 'user-generation-timeout-13'
    const { project, run, projDir, singerPermId } = seedProductionWithReferences(tempRoot, owner)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'B02',
          sceneNumber: 1,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'B02 timed out after 30 min in FlowPilot.',
          ltxPrompt: '',
          veoPrompt: 'B02 video prompt.',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
        {
          sceneId: 'V03',
          sceneNumber: 2,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'V03 singer frame must NOT be blocked by B02 timeout.',
          ltxPrompt: 'Natural singing.',
          veoPrompt: '',
          attributes: {
            sceneId: 'V03',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            instruments: [],
            referenceIds: [
              singerPermId,
              'ref-01-cantor',
              'ref-02-cantor-character-sheet',
              'ref-cenario-persp-1',
              'ref-microfone',
            ],
          },
        },
      ],
    })

    const b02Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'B02_frame_v1.png'), 'b02-gt')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'B02',
      assetRole: 'frame_image',
      version: 1,
      localPath: b02Frame.filePath,
      relativePath: '06_Imagens/B02_frame_v1.png',
      sha256: b02Frame.sha256,
      fileSize: fs.statSync(b02Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B02',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'req-b02-flowpilot-30m-timeout',
      toolName: 'flow_generate_broll',
      sceneNumber: 1,
      referenceId: 'B02',
      generatedVideosCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: '20261130-020246508-9b81',
      metadata: { sceneId: 'B02', model: 'Veo 3.1 - Lite [Lower Priority]', duration: 6 },
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createDynamicMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      getCreditsPerImage: () => 2,
      getCreditsPerVideo: () => 0,
      getJobOverride: async (id) => {
        if (id === '20261130-020246508-9b81') {
          return {
            externalJobId: id,
            status: 'failed',
            errorMessage:
              'Tempo limite excedido aguardando a geração no Google Flow (generation_timeout): Flow did not finish the generation in 30 minutes. The generation was submitted and credits were spent; it exists in Flow: https://flow.google.com/project/0e285bdc-ed3f-46b3-b57f-66a3cc08905a?hl=en',
          }
        }
        return null
      },
    })

    const approvingQc: SceneFrameVisualQcEvaluator = {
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
            summary: 'OK',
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

    const { orchestrator } = makeOrchestratorWithMocks({
      mockProvider,
      sceneFrameQc: approvingQc,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, { approvalMode: 'autonomous' })

    await waitForBatch(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return Boolean(snap.sceneFrameBatch && snap.sceneFrameBatch.status !== 'running')
    })

    const finalBatch = orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch!
    // B02 foi pausada com diagnóstico claro SEM duplicar; V03 seguiu normalmente e ficou pronta para LTX-2.5!
    expect(finalBatch.items['1']?.videoStatus).toBe('paused_needs_intervention')
    expect(finalBatch.items['1']?.lastVideoErrorCode).toBe('FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW')
    expect(finalBatch.items['2']?.status).toBe('approved')
    expect(finalBatch.ltxReadyScenesCount).toBe(1)
    expect(capturedVideoSubmits).toHaveLength(0)
    expect(capturedSubmits.map((s) => s.sceneId)).toEqual(['V03'])
    expect(aiStudioRepository.getCostLedgerByRequestId('req-b02-flowpilot-30m-timeout')?.status).toBe(
      'uncertain_needs_reconciliation',
    )
  })
})
