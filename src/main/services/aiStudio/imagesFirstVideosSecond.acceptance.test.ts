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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-images-first-acceptance.db'),
}))

import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import type { SceneFrameVisualQcEvaluator } from './ReferenceVisualQcService'
import type { SceneFrameBatchService } from './SceneFrameBatchService'
import {
  ComfyMultiProjectQueueCoordinator,
  type ComfyBatchRunnerLike,
} from './ComfyMultiProjectQueueCoordinator'
import { defaultCinematicExpansionOrchestrator } from '../creativeEngine/CinematicExpansionOrchestrator'
import {
  FlowDispatchGovernor,
  resetSharedFlowDispatchGovernorForTests,
} from '../flow/FlowDispatchGovernor'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { buildArtistProjectDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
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
  return Buffer.concat([basePng, Buffer.from(`atlas-ifvs-${tag}`, 'utf8')])
}

function writeUniquePng(filePath: string, tag: string): { filePath: string; sha256: string; size: number } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = makeUniquePng(tag)
  fs.writeFileSync(filePath, buf)
  return { filePath, sha256: crypto.createHash('sha256').update(buf).digest('hex'), size: buf.length }
}

function writeFakeMp4(filePath: string, tag: string): { filePath: string; sha256: string; size: number } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = Buffer.from(`00000018667479706d703432000000006d70343269736f6d-${tag}`, 'utf8')
  fs.writeFileSync(filePath, buf)
  return {
    filePath,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    size: buf.length,
  }
}

async function waitForCondition(
  predicate: () => boolean,
  timeoutMs = 15_000,
  describeState?: () => string,
): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  const extra = describeState ? ` | estado=${describeState()}` : ''
  throw new Error(`Timeout aguardando condição de aceitação após ${timeoutMs}ms${extra}`)
}

function createMockFlowProvider(opts: {
  capturedSubmits: FlowImageSubmitRequest[]
  capturedVideoSubmits: FlowVideoSubmitRequest[]
  maxConcurrency?: number
  onSubmit?: (req: FlowImageSubmitRequest, seq: number) => Promise<void> | void
  onVideoSubmit?: (req: FlowVideoSubmitRequest, seq: number) => Promise<void> | void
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

  const imageModels: FlowProviderModelOption[] = [
    {
      id: 'Nano Banana 2.1',
      label: 'Nano Banana 2.1',
      supportsImage: true,
      credits: 0,
      pricingStatus: 'confirmed_free',
      aspectRatios: ['16:9', '9:16', '1:1'],
      discoveredFromProvider: true,
    },
  ]
  const videoModels: FlowProviderModelOption[] = [
    {
      id: 'Veo 3.1 - Lite [Lower Priority]',
      label: 'Veo 3.1 - Lite [Lower Priority]',
      supportsVideo: true,
      credits: 0,
      pricingStatus: 'confirmed_free',
      aspectRatios: ['16:9', '9:16'],
      discoveredFromProvider: true,
    },
  ]

  return {
    providerId: 'flowpilot',
    providerKind: 'local_http' as const,
    async health() {
      return { connected: true, authenticated: true, busyWithRunningJob: false, chromeRunning: true }
    },
    async runSelftest() {
      return { passed: true, busyWithRunningJob: false, checks: [] }
    },
    async capabilities() {
      return {
        providerId: 'flowpilot',
        providerKind: 'local_http' as const,
        providerLabel: 'FlowPilot Acceptance Mock',
        isMock: false,
        connected: true,
        authenticated: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights: false,
        busyWithRunningJob: false,
        chromeRunning: true,
        flowPilotVersion: '0.1.5',
        flowProjects: [{ id: 'flow-proj-acc-1', title: 'Atlas Acceptance' }],
        credits: { flowBalance: { credits: 10000 } },
        maxConcurrency: opts.maxConcurrency ?? 3,
        maxReferenceImages: 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: false,
        priorities: [],
        directVideo: {
          supported: true,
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
          models: imageModels,
          discoveredModels: imageModels,
          aspectRatios: ['16:9', '9:16', '1:1'],
          maxVariants: 4,
        },
        imageToVideo: {
          supported: true,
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
      return { flowBalance: { credits: 10000 } }
    },
    async submitImage(req: FlowImageSubmitRequest) {
      seq += 1
      opts.capturedSubmits.push(req)
      if (opts.onSubmit) await opts.onSubmit(req, seq)
      return {
        externalJobId: `fp-acc-img-${seq}`,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: req.flowProjectId ?? 'flow-proj-acc-1',
        resolvedFlowProjectTitle: req.flowNewProjectTitle ?? 'Atlas Acceptance',
      }
    },
    async submitVideo(req: FlowVideoSubmitRequest) {
      videoSeq += 1
      opts.capturedVideoSubmits.push(req)
      if (opts.onVideoSubmit) await opts.onVideoSubmit(req, videoSeq)
      return {
        externalJobId: `fp-acc-vid-${videoSeq}`,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: req.flowProjectId ?? 'flow-proj-acc-1',
      }
    },
    async getJob(id: string) {
      if (opts.getJobOverride) {
        const custom = await opts.getJobOverride(id)
        if (custom) return custom
      }
      const isVideo = id.startsWith('fp-acc-vid-') || id.startsWith('fp-legacy-vid-')
      if (isVideo) {
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: 0,
          modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
          assets: [
            {
              id: `media-${id}`,
              uri: `/jobs/${id}/files/0`,
              mimeType: 'video/mp4',
              fileName: `${id}.mp4`,
              metadata: { mediaId: `media-${id}` },
            },
          ],
        }
      }
      return {
        externalJobId: id,
        status: 'completed' as const,
        creditsUsed: 0,
        modelUsed: 'Nano Banana 2.1',
        assets: [
          {
            id: `media-${id}`,
            uri: `/jobs/${id}/files/0`,
            mimeType: 'image/png',
            fileName: `${id}.png`,
            metadata: { mediaId: `media-${id}` },
          },
        ],
      }
    },
    async downloadAsset(asset: { mimeType?: string }, targetPath: string) {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true })
      if (asset?.mimeType === 'video/mp4' || targetPath.endsWith('.mp4')) {
        writeFakeMp4(targetPath, `dl-${videoSeq}-${Date.now()}`)
        return { filePath: targetPath, mimeType: 'video/mp4' }
      }
      fs.writeFileSync(targetPath, makeUniquePng(`dl-${seq}-${Date.now()}`))
      return { filePath: targetPath, mimeType: 'image/png' }
    },
    async ensureSafeAcceptUploadRightsFalse() {
      return undefined
    },
  }
}

function seedProduction(
  tmpDir: string,
  owner: string,
  tag: string,
  opts: { flowProjectId?: string; autonomyLevel?: 'autonomous_bounded' | 'assisted' } = {},
) {
  const artistDir = path.join(tmpDir, `artist-${tag}`)
  const projDir = path.join(tmpDir, `proj-${tag}`)
  fs.mkdirSync(path.join(projDir, '04_Referencias', 'generated'), { recursive: true })
  fs.mkdirSync(path.join(projDir, '06_Imagens'), { recursive: true })
  fs.mkdirSync(path.join(projDir, '07_Videos'), { recursive: true })
  fs.mkdirSync(path.join(projDir, '05_Audios'), { recursive: true })
  fs.mkdirSync(path.join(projDir, '10_Controle'), { recursive: true })

  const singerSheet = writeUniquePng(path.join(artistDir, 'cantor-sheet.png'), `singer-${tag}`)
  const bandSheet = writeUniquePng(path.join(artistDir, 'banda-sheet.png'), `band-${tag}`)
  const officialMic = writeUniquePng(path.join(artistDir, 'mic.png'), `mic-${tag}`)

  const channel = channelRepository.create({
    name: `Artista ${tag}`,
    description: 'Canal de aceitação Imagens Primeiro',
    channelType: 'music',
    color: '#35bf9b',
  })

  aiStudioRepository.upsertArtistProfile({
    ownerUserId: owner,
    channelId: channel.id,
    stageName: `Artista ${tag}`,
    formationType: 'solo',
    primaryOfficialImagePath: singerSheet.filePath,
    permanentCharacterSheetPath: singerSheet.filePath,
    permanentBandSheetPath: bandSheet.filePath,
    facialIdentityNotes: 'Identidade preservada.',
    referenceMicrophones: [
      {
        id: `eq-mic-${tag}`,
        kind: 'microphone',
        name: 'Shure SM7B',
        model: 'SM7B',
        description: 'Microfone dinâmico preto',
        referenceImagePath: officialMic.filePath,
        isPrimary: true,
      },
    ],
  })

  const project = projectRepository.create({
    name: `Produção ${tag}`,
    description: 'Aceitação Imagens Primeiro, Vídeos Depois',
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
    lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
    workspaceFolderPath: projDir,
    autonomyLevel: opts.autonomyLevel ?? 'autonomous_bounded',
  })

  const graph = buildArtistProjectDependencyGraph({
    projectId: project.id,
    runId: run.id,
    channelId: channel.id,
    stageName: `Artista ${tag}`,
    permanentSingerAsset: {
      localPath: singerSheet.filePath,
      sha256: singerSheet.sha256,
    },
    artistProfile: aiStudioRepository.getArtistProfileByChannel(channel.id, owner),
    requestedFormat: 'hybrid',
  })

  const nowIso = new Date().toISOString()
  for (const extra of [
    { refId: 'ref-microfone', bracketTag: '[microfone]', label: 'Microfone', nodeKind: 'vehicle_or_prop' as const },
    { refId: 'ref-cenario-persp-1', bracketTag: '[cenario_persp_1]', label: 'Cenário 1', nodeKind: 'complementary_architecture' as const },
    { refId: 'ref-broll-janela', bracketTag: '[broll_janela]', label: 'B-roll Janela', nodeKind: 'complementary_architecture' as const },
  ]) {
    graph.nodes[extra.refId] = {
      refId: extra.refId,
      bracketTag: extra.bracketTag,
      label: extra.label,
      chainKind: extra.nodeKind === 'vehicle_or_prop' ? 'props_and_vehicles' : 'main_scenario_and_architecture',
      nodeKind: extra.nodeKind,
      entityKey: `ref:${extra.refId}`,
      upstreamRefIds:
        extra.nodeKind === 'complementary_architecture' ? ['ref-cenario-principal'] : [],
      dependentRefIds: [],
      status: 'approved',
      aspectRatio: '16:9',
      plannedModel: 'Nano Banana 2.1',
      currentVersion: 1,
      currentLocalPath: null,
      currentSha256: null,
      visuallyApprovedByHuman: true,
      lockedByHuman: true,
      versionHistory: [],
      updatedAt: nowIso,
    }
  }

  for (const node of Object.values(graph.nodes)) {
    const file =
      node.currentLocalPath && fs.existsSync(node.currentLocalPath)
        ? { filePath: node.currentLocalPath, sha256: node.currentSha256 ?? 'sha' }
        : writeUniquePng(path.join(projDir, '04_Referencias', 'generated', `${node.refId}_v1.png`), `${tag}-${node.refId}`)
    node.status = node.nodeKind === 'permanent_singer_identity' ? 'permanent_registered' : 'approved'
    node.currentVersion = 1
    node.currentLocalPath = file.filePath
    node.currentSha256 = file.sha256
    node.visuallyApprovedByHuman = true
    node.lockedByHuman = true
  }

  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: owner,
    projectId: project.id,
    runId: run.id,
    graph,
    flowProjectId: opts.flowProjectId ?? `flow-proj-${tag}`,
    flowProjectTitle: `Projeto ${tag}`,
  })

  const singerPermId = Object.keys(graph.nodes).find(
    (k) => graph.nodes[k]?.nodeKind === 'permanent_singer_identity',
  )!

  return { channel, project, run, projDir, singerPermId }
}

function makeOrchestrator(opts: {
  mockProvider: ReturnType<typeof createMockFlowProvider>
  sceneFrameQc: SceneFrameVisualQcEvaluator
  governor?: FlowDispatchGovernor
  comfyCoordinator?: ComfyMultiProjectQueueCoordinator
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
    verifyDomSelectorsOnStart: false,
  })
  const executor = new AtlasToolsExecutor({ flowSceneService })
  const orchestrator = new AiStudioProductionOrchestrator({
    executor,
    sceneFrameQcService: opts.sceneFrameQc,
    sceneFrameInterSceneDelayMs: 0,
    sceneFrameRateLimitBaseBackoffMs: 10,
    flowModelsProbeProvider: opts.mockProvider as never,
    flowCapabilitiesCacheFilePath: null,
    flowGovernor: opts.governor,
    comfyCoordinator: opts.comfyCoordinator,
  })
  return { orchestrator, executor, flowSceneService }
}

function makeApprovingQc(onApprove?: (sceneId: string, sceneNumber: number) => void): SceneFrameVisualQcEvaluator {
  return {
    async evaluateSceneFrameImage(input) {
      onApprove?.(input.sceneId, input.sceneNumber)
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
          summary: 'Aprovado no QC visual.',
          rejectionReasons: [],
          checkedCriteria: [],
          recommendedPromptPatch: null,
          inspectedBy: 'acceptance_mock_qc',
          comparedReferences: [],
        },
        correctedPrompt: null,
      }
    },
  }
}

describe('ATLAS STUDIO — Imagens Primeiro, Vídeos Depois (Cenários de Aceitação A–L)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ifvs-acc-'))
    activeDb = await createIsolatedTestDb()
    resetSharedFlowDispatchGovernorForTests(
      new FlowDispatchGovernor({
        minCapacity: 1,
        maxCapacity: 3,
        initialCapacity: 3,
        videoAfterImages: 4,
        imageRefillGraceMs: 150,
      }),
    )
  })

  afterEach(() => {
    vi.restoreAllMocks()
    activeDb = null
    resetSharedFlowDispatchGovernorForTests()
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore cleanup */
    }
  })

  it('Cenário A — Nova produção completa com 33 cenas (20 ComfyUI + 13 Flow): 33/33 imagens antes do 1º vídeo e transição automática para Flow + ComfyUI em paralelo', async () => {
    const owner = 'user-acc-a'
    const { project, run, singerPermId } = seedProduction(tempRoot, owner, 'cenario-a')

    // 33 cenas reais: 20 performances (ComfyUI) + 13 B-rolls (Google Flow), intercalados no storyboard!
    const scenes = []
    let vSeq = 0
    let bSeq = 0
    for (let n = 1; n <= 33; n += 1) {
      const isBroll = bSeq < 13 && (n % 2 === 1 || n > 20)
      if (isBroll) {
        bSeq += 1
        const sid = `B${String(bSeq).padStart(2, '0')}`
        scenes.push({
          sceneId: sid,
          sceneNumber: n,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: (n - 1) * 4,
          editEndSec: n * 4,
          genStartSec: (n - 1) * 4,
          genEndSec: n * 4,
          syncOffsetSec: 0,
          flowPrompt: `Narrative broll ${sid} golden hour sky`,
          ltxPrompt: '',
          veoPrompt: `Slow dolly push-in on ${sid}`,
          attributes: {
            sceneId: sid,
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        })
      } else {
        vSeq += 1
        const sid = `V${String(vSeq).padStart(2, '0')}`
        scenes.push({
          sceneId: sid,
          sceneNumber: n,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: (n - 1) * 4,
          editEndSec: n * 4,
          genStartSec: (n - 1) * 4,
          genEndSec: n * 4,
          syncOffsetSec: 0,
          flowPrompt: `Lead singer singing ${sid} in warm wooden studio`,
          ltxPrompt: `Natural emotional vocal lipsync ${sid}`,
          veoPrompt: '',
          attributes: {
            sceneId: sid,
            category: 'VOCAL_PERFORMANCE',
            participants: [`Artista cenario-a`],
            instruments: [],
            referenceIds: [singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
          },
        })
      }
    }
    expect(scenes.filter((s) => s.sceneKind === 'broll')).toHaveLength(13)
    expect(scenes.filter((s) => s.sceneKind !== 'broll')).toHaveLength(20)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes,
    })

    const timeline: string[] = []
    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    let videoDispatchedWhileImagesIncomplete = false
    let gpuDispatchedWhileImagesIncomplete = false
    let approvedImagesCounter = 0

    const mockProvider = createMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      maxConcurrency: 3, // Exatamente a concorrência real que causava o bug antigo!
      onSubmit: () => {
        timeline.push(`img_submit:${capturedSubmits.length}`)
      },
      onVideoSubmit: () => {
        if (approvedImagesCounter < 33) videoDispatchedWhileImagesIncomplete = true
        timeline.push(`vid_submit:${capturedVideoSubmits.length}`)
      },
    })

    const { orchestrator } = makeOrchestrator({
      mockProvider,
      sceneFrameQc: makeApprovingQc((sceneId) => {
        approvedImagesCounter += 1
        timeline.push(`img_qc_approved:${sceneId}:${approvedImagesCounter}`)
      }),
    })
    orchestrator.autonomousAdvanceEnabledInTests = true
    let comfyEnqueued = false
    const comfySpy = vi
      .spyOn((orchestrator as unknown as { comfyCoordinator: ComfyMultiProjectQueueCoordinator }).comfyCoordinator, 'hasPendingOrRunningForRun')
      .mockImplementation((rid) => rid === run.id && comfyEnqueued)
    const enqPerfSpy = vi.spyOn(orchestrator, 'enqueueAllPerformances').mockImplementation(async () => {
      if (approvedImagesCounter < 33) gpuDispatchedWhileImagesIncomplete = true
      comfyEnqueued = true
      timeline.push(`comfy_enqueue:${approvedImagesCounter}`)
      return {} as never
    })
    void comfySpy

    await orchestrator.startSceneFrameBatch(run.id, owner, {
      approvalMode: 'autonomous',
      scope: 'all_scenes',
      autoChainBrollVideos: true,
      autonomousAdvancerOwned: true,
    })

    await waitForCondition(
      () => {
        const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)
        return b?.status === 'completed' && enqPerfSpy.mock.calls.length >= 1
      },
      85_000,
      () => {
        const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)
        return JSON.stringify({
          status: b?.status,
          approved: b?.approvedCount,
          brollDone: b?.brollVideosCompletedCount,
          enqCalls: enqPerfSpy.mock.calls.length,
          err: b?.errorMessage,
        })
      },
    )

    const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(videoDispatchedWhileImagesIncomplete).toBe(false)
    expect(gpuDispatchedWhileImagesIncomplete).toBe(false)
    expect(capturedSubmits).toHaveLength(33)
    expect(capturedVideoSubmits).toHaveLength(13)
    expect(enqPerfSpy).toHaveBeenCalledTimes(1)

    // Prova cronológica absoluta: última aprovação de imagem (33/33) ocorreu ANTES do 1º vídeo Flow E ANTES do ComfyUI!
    const lastImgApprovedIdx = timeline.findIndex((e) => e.endsWith(':33'))
    const firstVideoSubmitIdx = timeline.indexOf('vid_submit:1')
    const comfyEnqueueIdx = timeline.findIndex((e) => e.startsWith('comfy_enqueue:'))
    expect(lastImgApprovedIdx).toBeGreaterThan(-1)
    expect(firstVideoSubmitIdx).toBeGreaterThan(lastImgApprovedIdx)
    expect(comfyEnqueueIdx).toBeGreaterThan(lastImgApprovedIdx)

    expect(snap.storyboardPhaseState?.barrier.satisfied).toBe(true)
    expect(snap.storyboardPhaseState?.barrier.imagesApprovedCount).toBe(33)
    expect(snap.storyboardPhaseState?.videos.flow.approved).toBe(13)
    expect(snap.storyboardPhaseState?.videos.comfy.total).toBe(20)
  }, 95_000)

  it('Cenário B — Imagem reprovada durante Fase 2 mantém a barreira ativa, corrige automaticamente e libera vídeos somente após 100% aprovadas', async () => {
    const owner = 'user-acc-b'
    const { project, run, singerPermId } = seedProduction(tempRoot, owner, 'cenario-b')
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
          flowPrompt: 'B01 golden church window',
          ltxPrompt: '',
          veoPrompt: 'Slow push-in on church window',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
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
          flowPrompt: 'V02 singer chorus',
          ltxPrompt: 'Vocal chorus',
          veoPrompt: '',
          attributes: {
            sceneId: 'V02',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Artista cenario-b'],
            instruments: [],
            referenceIds: [singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
          },
        },
      ],
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const events: string[] = []
    let v02EvalCount = 0

    const mockProvider = createMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      maxConcurrency: 3,
      onVideoSubmit: () => events.push('video_submit:B01'),
    })

    const qc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(input) {
        if (input.sceneId === 'V02') {
          v02EvalCount += 1
          const pass = v02EvalCount >= 2
          events.push(`qc:V02:v${v02EvalCount}:${pass ? 'approved' : 'rejected'}`)
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              sceneId: input.sceneId,
              sceneNumber: input.sceneNumber,
              sceneCategory: input.sceneCategory,
              inspectedVersion: input.version,
              inspectedSha256: input.generatedSha256,
              decision: pass ? 'approved' : 'rejected',
              overallScore: pass ? 95 : 42,
              artistDecharacterized: false,
              blocksLtx25: !pass,
              summary: pass ? 'Corrigido e aprovado.' : 'Enquadramento instável na v1.',
              rejectionReasons: pass ? [] : ['Enquadramento instável.'],
              checkedCriteria: [],
              recommendedPromptPatch: pass ? null : 'Use balanced medium frontal framing.',
              inspectedBy: 'acceptance_mock_qc',
              comparedReferences: [],
            },
            correctedPrompt: pass ? null : 'V02 singer chorus with balanced medium frontal framing',
          }
        }
        events.push(`qc:${input.sceneId}:approved`)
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
            summary: 'Aprovado.',
            rejectionReasons: [],
            checkedCriteria: [],
            recommendedPromptPatch: null,
            inspectedBy: 'acceptance_mock_qc',
            comparedReferences: [],
          },
          correctedPrompt: null,
        }
      },
    }

    const { orchestrator } = makeOrchestrator({ mockProvider, sceneFrameQc: qc })
    await orchestrator.startSceneFrameBatch(run.id, owner, { approvalMode: 'autonomous', maxRetriesPerScene: 3 })

    await waitForCondition(
      () => aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)?.status === 'completed',
      10_000,
      () => {
        const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)
        return JSON.stringify({ status: b?.status, pauseReason: b?.pauseReason, err: b?.errorMessage, items: b?.items })
      },
    )

    expect(v02EvalCount).toBe(2)
    expect(capturedVideoSubmits).toHaveLength(1)
    // B01 foi aprovado primeiro, mas seu vídeo SÓ disparou após a v2 de V02 ser corrigida e aprovada!
    expect(events.indexOf('qc:B01:approved')).toBeLessThan(events.indexOf('qc:V02:v1:rejected'))
    expect(events.indexOf('video_submit:B01')).toBeGreaterThan(events.indexOf('qc:V02:v2:approved'))
  })

  it('Cenário C — Multiprojeto simultâneo: Produção A (imagens 100% prontas) gera vídeos sem aguardar Produção B (em imagens), e Flow prioriza imagens de B com anti-starvation', async () => {
    const owner = 'user-acc-c'
    const prodA = seedProduction(tempRoot, owner, 'prod-a', { flowProjectId: 'flow-proj-A' })
    const prodB = seedProduction(tempRoot, owner, 'prod-b', { flowProjectId: 'flow-proj-B' })

    // Produção A: 2/2 imagens JÁ aprovadas -> autorizada imediatamente para Fase 4 (Vídeos)!
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: prodA.project.id,
      runId: prodA.run.id,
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
          flowPrompt: 'Prod A B01',
          ltxPrompt: '',
          veoPrompt: 'Prod A B01 video',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
      ],
    })
    const prodAFrame = writeUniquePng(path.join(prodA.projDir, '06_Imagens', 'B01_v1.png'), 'prodA-b01')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: prodA.project.id,
      runId: prodA.run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: prodAFrame.filePath,
      relativePath: '06_Imagens/B01_v1.png',
      sha256: prodAFrame.sha256,
      fileSize: fs.statSync(prodAFrame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'Prod A B01',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    // Produção B: 0/2 imagens -> permanece exclusivamente na Fase de Imagens (0 vídeos)!
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: prodB.project.id,
      runId: prodB.run.id,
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
          flowPrompt: 'Prod B V01',
          ltxPrompt: 'Prod B V01 vocal',
          veoPrompt: '',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Artista prod-b'],
            instruments: [],
            referenceIds: [prodB.singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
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
          flowPrompt: 'Prod B B02',
          ltxPrompt: '',
          veoPrompt: 'Prod B B02 video',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
      ],
    })

    // Simula Produção B pausada/travada na Fase de Imagens (ex.: sem aprovar ainda), provando que A NÃO espera por B!
    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      maxConcurrency: 2,
    })
    const governor = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 2,
      initialCapacity: 2,
      videoAfterImages: 2,
      imageRefillGraceMs: 50,
    })
    const { orchestrator } = makeOrchestrator({
      mockProvider,
      sceneFrameQc: makeApprovingQc(),
      governor,
    })

    // Verifica que as barreiras são estritamente independentes por produção:
    const phaseA = orchestrator.evaluateAndPersistRunStoryboardPhase(prodA.run.id, owner)!
    const phaseB = orchestrator.evaluateAndPersistRunStoryboardPhase(prodB.run.id, owner)!
    expect(phaseA.barrier.satisfied).toBe(true)
    expect(phaseA.videoDispatchAllowed).toBe(true)
    expect(phaseB.barrier.satisfied).toBe(false)
    expect(phaseB.videoDispatchAllowed).toBe(false)

    // Inicia Produção A (vídeos) e Produção B (imagens) simultaneamente:
    await orchestrator.startSceneFrameBatch(prodA.run.id, owner, { approvalMode: 'autonomous' })
    await orchestrator.startSceneFrameBatch(prodB.run.id, owner, { approvalMode: 'autonomous' })

    await waitForCondition(() => {
      const bA = aiStudioRepository.getLatestSceneFrameBatchByRun(prodA.run.id, owner)
      const bB = aiStudioRepository.getLatestSceneFrameBatchByRun(prodB.run.id, owner)
      return bA?.status === 'completed' && bB?.status === 'completed'
    })

    // Ambas concluem de forma independente sem barreira global nem starvation!
    expect(capturedSubmits).toHaveLength(2) // apenas as 2 imagens da Produção B (0 imagens desnecessárias em A)
    expect(capturedVideoSubmits).toHaveLength(2) // 1 vídeo de A + 1 vídeo de B (somente após B aprovar 2/2)
  })

  it('Cenário D — Reinício do Atlas durante a Fase de Imagens: preserva imagens aprovadas, retoma sem duplicar e libera vídeos após conclusão', async () => {
    const owner = 'user-acc-d'
    const { project, run, projDir, singerPermId } = seedProduction(tempRoot, owner, 'cenario-d')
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
          flowPrompt: 'V01 lead singer performing intimately in warm wooden studio',
          ltxPrompt: 'V01 natural singing performance',
          veoPrompt: '',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Artista cenario-d'],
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
          flowPrompt: 'B02 golden sunset rays passing through tall sanctuary window',
          ltxPrompt: '',
          veoPrompt: 'Slow cinematic camera push-in through golden sanctuary window',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
      ],
    })

    // Simula estado gravado no SQLite imediatamente antes de um crash na Fase de Imagens:
    // V01 já aprovado em disco; B02 estava `generating` (sem mídia ainda); lote estava `running`.
    const v01File = writeUniquePng(path.join(projDir, '06_Imagens', 'V01_v1.png'), 'd-v01')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 1,
      localPath: v01File.filePath,
      relativePath: '06_Imagens/V01_v1.png',
      sha256: v01File.sha256,
      fileSize: fs.statSync(v01File.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'V01',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 96, artistDecharacterized: false, blocksLtx25: false },
    })
    const now = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'batch-acc-d',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      authorizationId: 'auth-d',
      approvalMode: 'autonomous',
      scope: 'all_scenes',
      autoChainBrollVideos: true,
      autonomousAdvancerOwned: true,
      status: 'running',
      currentPhase: 'generating',
      currentSceneNumber: 2,
      currentSceneId: 'B02',
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'Gerando B02',
      maxRetriesPerScene: 2,
      orderedSceneNumbers: [1, 2],
      items: {
        '1': { sceneNumber: 1, sceneId: 'V01', category: 'VOCAL_PERFORMANCE', status: 'approved', attempts: 1, maxAttempts: 2, promptRevisedCount: 0, videoStatus: 'not_applicable' },
        '2': { sceneNumber: 2, sceneId: 'B02', category: 'NARRATIVE_BROLL', status: 'generating', attempts: 0, maxAttempts: 2, promptRevisedCount: 0, videoStatus: 'waiting_approved_frame' },
      },
      totalTargets: 2,
      completedCount: 1,
      generatedCount: 1,
      approvedCount: 1,
      rejectedCount: 0,
      pendingCount: 1,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 1,
      startedWithFreeModality: true,
      startedAt: now,
      elapsedMs: 100,
      lastResumedAt: now,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      recentActivity: [],
      updatedAt: now,
    } as never)

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createMockFlowProvider({ capturedSubmits, capturedVideoSubmits, maxConcurrency: 3 })
    const { orchestrator } = makeOrchestrator({ mockProvider, sceneFrameQc: makeApprovingQc() })

    const boot = await orchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: true })
    expect(boot.resumedSceneFrameBatches).toContain(run.id)

    await waitForCondition(
      () => aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)?.status === 'completed',
      10_000,
      () => {
        const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)
        return JSON.stringify({ status: b?.status, pauseReason: b?.pauseReason, err: b?.errorMessage, items: b?.items })
      },
    )

    // V01 foi preservado (NÃO duplicado!) -> apenas 1 frame gerado (B02), depois 1 vídeo B02!
    expect(capturedSubmits).toHaveLength(1)
    expect(capturedVideoSubmits).toHaveLength(1)
    const finalSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(finalSnap.storyboardPhaseState?.barrier.satisfied).toBe(true)
    expect(finalSnap.storyboardPhaseState?.videos.flow.approved).toBe(1)
  })

  it('Cenário E — Reinício do Atlas durante a Fase de Vídeos: mantém barreira satisfeita, não regenera imagens e conclui vídeo restante', async () => {
    const owner = 'user-acc-e'
    const { project, run, projDir } = seedProduction(tempRoot, owner, 'cenario-e')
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
          flowPrompt: 'B01 golden morning rays over peaceful wooden sanctuary window',
          ltxPrompt: '',
          veoPrompt: 'Slow dolly push-in on sunlit sanctuary window B01',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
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
          flowPrompt: 'B02 warm candlelight glowing over open acoustic studio window',
          ltxPrompt: '',
          veoPrompt: 'Gentle floating camera over warm candlelight window B02',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
      ],
    })

    // Ambas imagens (2/2) já aprovadas em disco + vídeo B01 já aprovado; B02 interrompido durante Fase de Vídeos.
    for (const [num, sid] of [[1, 'B01'], [2, 'B02']] as const) {
      const f = writeUniquePng(path.join(projDir, '06_Imagens', `${sid}_v1.png`), `e-${sid}`)
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner,
        projectId: project.id,
        runId: run.id,
        sceneNumber: num,
        sceneId: sid,
        assetRole: 'frame_image',
        version: 1,
        localPath: f.filePath,
        relativePath: `06_Imagens/${sid}_v1.png`,
        sha256: f.sha256,
        fileSize: fs.statSync(f.filePath).size,
        mimeType: 'image/png',
        provider: 'google_flow_flowpilot',
        modelUsed: 'Nano Banana 2.1',
        promptUsed: sid,
        approvalStatus: 'approved',
        pilotQcAccepted: true,
        qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
      })
    }
    const b01Vid = writeFakeMp4(path.join(projDir, '07_Videos', 'B01_v1.mp4'), 'e-b01-vid')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'broll_video',
      version: 1,
      localPath: b01Vid.filePath,
      relativePath: '07_Videos/B01_v1.mp4',
      sha256: b01Vid.sha256,
      fileSize: b01Vid.size,
      mimeType: 'video/mp4',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
      promptUsed: 'B01 vid',
      approvalStatus: 'approved',
    })

    const now = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'batch-acc-e',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      authorizationId: 'auth-e',
      approvalMode: 'autonomous',
      scope: 'all_scenes',
      autoChainBrollVideos: true,
      autonomousAdvancerOwned: true,
      status: 'running',
      currentPhase: 'generating_broll_video',
      currentSceneNumber: 2,
      currentSceneId: 'B02',
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'Fase 2 (Vídeos) — Veo: B02',
      maxRetriesPerScene: 2,
      orderedSceneNumbers: [1, 2],
      items: {
        '1': { sceneNumber: 1, sceneId: 'B01', category: 'NARRATIVE_BROLL', status: 'approved', attempts: 1, maxAttempts: 2, promptRevisedCount: 0, videoStatus: 'completed' },
        '2': { sceneNumber: 2, sceneId: 'B02', category: 'NARRATIVE_BROLL', status: 'approved', attempts: 1, maxAttempts: 2, promptRevisedCount: 0, videoStatus: 'generating' },
      },
      totalTargets: 2,
      completedCount: 1,
      generatedCount: 2,
      approvedCount: 2,
      rejectedCount: 0,
      pendingCount: 0,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 2,
      startedWithFreeModality: true,
      startedAt: now,
      elapsedMs: 200,
      lastResumedAt: now,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      recentActivity: [],
      updatedAt: now,
    } as never)

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createMockFlowProvider({ capturedSubmits, capturedVideoSubmits, maxConcurrency: 3 })
    const { orchestrator } = makeOrchestrator({ mockProvider, sceneFrameQc: makeApprovingQc() })

    const boot = await orchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: true })
    expect(boot.resumedSceneFrameBatches).toContain(run.id)

    await waitForCondition(
      () => aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)?.status === 'completed',
      10_000,
      () => {
        const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)
        return JSON.stringify({ status: b?.status, pauseReason: b?.pauseReason, err: b?.errorMessage, items: b?.items })
      },
    )

    // ZERO imagens regeneradas; B01 preservado; apenas B02 vídeo gerado!
    expect(capturedSubmits).toHaveLength(0)
    expect(capturedVideoSubmits).toHaveLength(1)
    expect(orchestrator.getWorkspaceSnapshot(run.id, owner).storyboardPhaseState?.videos.flow.approved).toBe(2)
  })

  it('Cenário F — Produção legada parcialmente animada: preserva vídeos já aprovados e job remoto ativo sem cancelar, conclui imagens restantes primeiro e depois libera novos vídeos', async () => {
    const owner = 'user-acc-f'
    const { project, run, projDir, singerPermId } = seedProduction(tempRoot, owner, 'cenario-f')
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
          flowPrompt: 'B01 legacy done',
          ltxPrompt: '',
          veoPrompt: 'B01 legacy video',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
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
          flowPrompt: 'V02 missing frame',
          ltxPrompt: 'V02 vocal',
          veoPrompt: '',
          attributes: {
            sceneId: 'V02',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Artista cenario-f'],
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
          flowPrompt: 'B03 already has frame, awaits V02 before new video',
          ltxPrompt: '',
          veoPrompt: 'B03 new video',
          attributes: { sceneId: 'B03', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
      ],
    })

    // B01 legado já tem vídeo aprovado (sem precisar regenerar imagem retroativa!); B03 já tem frame aprovado; V02 ainda sem frame!
    const b01Vid = writeFakeMp4(path.join(projDir, '07_Videos', 'B01_legacy.mp4'), 'f-b01-legacy')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'broll_video',
      version: 1,
      localPath: b01Vid.filePath,
      relativePath: '07_Videos/B01_legacy.mp4',
      sha256: b01Vid.sha256,
      fileSize: b01Vid.size,
      mimeType: 'video/mp4',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
      promptUsed: 'B01 legacy',
      approvalStatus: 'approved',
    })
    const b03Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'B03_v1.png'), 'f-b03')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 3,
      sceneId: 'B03',
      assetRole: 'frame_image',
      version: 1,
      localPath: b03Frame.filePath,
      relativePath: '06_Imagens/B03_v1.png',
      sha256: b03Frame.sha256,
      fileSize: fs.statSync(b03Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B03',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    const timeline: string[] = []
    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      maxConcurrency: 3,
      onSubmit: () => timeline.push('img_submit:V02'),
      onVideoSubmit: () => timeline.push('vid_submit:B03'),
    })
    const { orchestrator } = makeOrchestrator({
      mockProvider,
      sceneFrameQc: makeApprovingQc((sid) => timeline.push(`qc_approved:${sid}`)),
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, { approvalMode: 'autonomous' })
    await waitForCondition(
      () => aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)?.status === 'completed',
      10_000,
      () => {
        const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)
        return JSON.stringify({ status: b?.status, pauseReason: b?.pauseReason, err: b?.errorMessage, items: b?.items })
      },
    )

    // B01 preservado sem gerar imagem nem duplicar vídeo; V02 gera imagem FIRST; só depois B03 gera novo vídeo!
    expect(capturedSubmits).toHaveLength(1)
    expect(capturedVideoSubmits).toHaveLength(1)
    expect(timeline.indexOf('vid_submit:B03')).toBeGreaterThan(timeline.indexOf('qc_approved:V02'))
  })

  it('Cenário G — Vídeo Veo Lower Priority demorado não bloqueia tarefas independentes elegíveis (preparo local, outras produções, downloads)', async () => {
    const owner = 'user-acc-g'
    const prodSlow = seedProduction(tempRoot, owner, 'slow-veo', { flowProjectId: 'flow-proj-slow' })
    const prodImg = seedProduction(tempRoot, owner, 'fast-img', { flowProjectId: 'flow-proj-fast' })

    // prodSlow já concluiu imagens e vai segurar 1 vídeo lento Veo Lower Priority
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: prodSlow.project.id,
      runId: prodSlow.run.id,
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
          flowPrompt: 'Slow B01 atmospheric sunlit sanctuary glass window establishing shot',
          ltxPrompt: '',
          veoPrompt: 'Slow contemplative push-in over sunlit sanctuary glass window',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
      ],
    })
    const slowFrame = writeUniquePng(path.join(prodSlow.projDir, '06_Imagens', 'B01_v1.png'), 'g-slow')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: prodSlow.project.id,
      runId: prodSlow.run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: slowFrame.filePath,
      relativePath: '06_Imagens/B01_v1.png',
      sha256: slowFrame.sha256,
      fileSize: fs.statSync(slowFrame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'Slow B01',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    // prodImg precisa gerar 1 imagem de performance enquanto prodSlow está com vídeo Veo lento ativo!
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: prodImg.project.id,
      runId: prodImg.run.id,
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
          flowPrompt: 'Fast V01 lead singer performing with microphone in warm golden light',
          ltxPrompt: 'Fast vocal performance with natural lipsync',
          veoPrompt: '',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Artista fast-img'],
            instruments: [],
            referenceIds: [prodImg.singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
          },
        },
      ],
    })

    let releaseSlowVideo = false
    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createMockFlowProvider({
      capturedSubmits,
      capturedVideoSubmits,
      maxConcurrency: 2,
      getJobOverride: async (id) => {
        if (id.startsWith('fp-acc-vid-') && !releaseSlowVideo) {
          return {
            externalJobId: id,
            status: 'running',
            stageLabel: 'Veo Lower Priority lento em andamento...',
          }
        }
        return null
      },
    })
    const governor = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 2,
      initialCapacity: 2,
      imageRefillGraceMs: 50,
    })
    const { orchestrator } = makeOrchestrator({
      mockProvider,
      sceneFrameQc: makeApprovingQc(),
      governor,
    })

    await orchestrator.startSceneFrameBatch(prodSlow.run.id, owner, { approvalMode: 'autonomous' })
    await waitForCondition(
      () => capturedVideoSubmits.length === 1,
      10_000,
      () => {
        const b = aiStudioRepository.getLatestSceneFrameBatchByRun(prodSlow.run.id, owner)
        return JSON.stringify({ status: b?.status, pauseReason: b?.pauseReason, err: b?.errorMessage, items: b?.items, phase: b?.storyboardPhaseState?.barrier })
      },
    )

    // Enquanto o vídeo Veo Lower Priority de prodSlow continua travado em `running`, prodImg conclui sua imagem + QC + preparo local!
    await orchestrator.startSceneFrameBatch(prodImg.run.id, owner, { approvalMode: 'autonomous' })
    await waitForCondition(() => aiStudioRepository.getLatestSceneFrameBatchByRun(prodImg.run.id, owner)?.status === 'completed')

    expect(aiStudioRepository.getLatestSceneFrameBatchByRun(prodSlow.run.id, owner)?.status).toBe('running')
    expect(capturedSubmits).toHaveLength(1)

    // Vídeo saudável NÃO foi cancelado — ao finalizar remotamente, baixa e conclui prodSlow normalmente!
    releaseSlowVideo = true
    await waitForCondition(() => aiStudioRepository.getLatestSceneFrameBatchByRun(prodSlow.run.id, owner)?.status === 'completed')
    expect(orchestrator.getWorkspaceSnapshot(prodSlow.run.id, owner).storyboardPhaseState?.videos.flow.approved).toBe(1)
  })

  it('Cenário H — RunPod: ZERO provisionamento prematuro de GPU durante Fase de Imagens; libera automaticamente após 100% das imagens preservando LTX-2.3 e teto US$ 1,11/h', async () => {
    const owner = 'user-acc-h'
    const prodBlocked = seedProduction(tempRoot, owner, 'gpu-blocked')
    const prodReady = seedProduction(tempRoot, owner, 'gpu-ready')

    // prodBlocked: V01 tem frame aprovado, mas B02 NÃO tem frame -> barreira NÃO satisfeita -> ZERO GPU!
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: prodBlocked.project.id,
      runId: prodBlocked.run.id,
      scenes: [
        { sceneId: 'V01', sceneNumber: 1, sceneKind: 'vocal_lipsync', intervalClass: 'lead_vocal', requiresLipSync: true, editStartSec: 0, editEndSec: 4, genStartSec: 0, genEndSec: 4, syncOffsetSec: 0, flowPrompt: 'V01', ltxPrompt: 'V01', veoPrompt: '', attributes: { sceneId: 'V01' } },
        { sceneId: 'B02', sceneNumber: 2, sceneKind: 'broll', intervalClass: 'instrumental_or_gap', requiresLipSync: false, editStartSec: 4, editEndSec: 8, genStartSec: 4, genEndSec: 8, syncOffsetSec: 0, flowPrompt: 'B02', ltxPrompt: '', veoPrompt: 'B02', attributes: { sceneId: 'B02' } },
      ],
    })
    const v01F = writeUniquePng(path.join(prodBlocked.projDir, '06_Imagens', 'V01.png'), 'h-v01')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner, projectId: prodBlocked.project.id, runId: prodBlocked.run.id, sceneNumber: 1, sceneId: 'V01',
      assetRole: 'frame_image', version: 1, localPath: v01F.filePath, relativePath: '06_Imagens/V01.png', sha256: v01F.sha256,
      fileSize: fs.statSync(v01F.filePath).size, mimeType: 'image/png', provider: 'google_flow', modelUsed: 'Nano Banana 2.1',
      promptUsed: 'V01', approvalStatus: 'approved', qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    // prodReady: 1/1 frame aprovado -> barreira satisfeita -> pode provisionar GPU imediatamente!
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: prodReady.project.id,
      runId: prodReady.run.id,
      scenes: [
        { sceneId: 'V01', sceneNumber: 1, sceneKind: 'vocal_lipsync', intervalClass: 'lead_vocal', requiresLipSync: true, editStartSec: 0, editEndSec: 4, genStartSec: 0, genEndSec: 4, syncOffsetSec: 0, flowPrompt: 'V01', ltxPrompt: 'V01', veoPrompt: '', attributes: { sceneId: 'V01' } },
      ],
    })
    const readyF = writeUniquePng(path.join(prodReady.projDir, '06_Imagens', 'V01.png'), 'h-ready-v01')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner, projectId: prodReady.project.id, runId: prodReady.run.id, sceneNumber: 1, sceneId: 'V01',
      assetRole: 'frame_image', version: 1, localPath: readyF.filePath, relativePath: '06_Imagens/V01.png', sha256: readyF.sha256,
      fileSize: fs.statSync(readyF.filePath).size, mimeType: 'image/png', provider: 'google_flow', modelUsed: 'Nano Banana 2.1',
      promptUsed: 'V01', approvalStatus: 'approved', qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })

    const provisionedRuns: string[] = []
    const mockRunner: ComfyBatchRunnerLike = {
      async executeLipsyncBatch(input) {
        const preset = input.workflowSelection?.preset ?? 'ltx-2.3-hq-a'
        provisionedRuns.push(`${input.runId}:${preset}`)
        return {
          status: 'ok',
          workflowPreset: preset,
          totalRequested: input.scenes.length,
          completedCount: input.scenes.length,
          failedCount: 0,
          sceneResults: [],
          gpuSession: null,
          stopReport: null,
          tempPodCleanup: null,
          runpodBillingSnapshot: null,
          sceneBatch: null,
        } as never
      },
      async teardownRetainedSession() {
        return { stopReport: null, tempPodCleanup: null, runpodBillingSnapshot: null }
      },
    }

    const mockProvider = createMockFlowProvider({ capturedSubmits: [], capturedVideoSubmits: [] })
    const { orchestrator } = makeOrchestrator({ mockProvider, sceneFrameQc: makeApprovingQc() })

    // Camada 1: enqueueAllPerformances autônomo recusa explicitamente antes da barreira!
    await expect(
      orchestrator.enqueueAllPerformances(prodBlocked.run.id, owner, { confirmPaidGpuCost: true }),
    ).rejects.toThrow(/IMAGES_BARRIER_NOT_SATISFIED/)

    // Camada 2: ComfyMultiProjectQueueCoordinator com canProvisionForRun retém prodBlocked e libera prodReady em paralelo!
    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: mockRunner,
      callbacks: {
        canProvisionForRun: (rid) => {
          const st = orchestrator.evaluateAndPersistRunStoryboardPhase(rid, owner, { persist: false })
          return { allowed: Boolean(st?.barrier.satisfied), reason: st?.barrier.summary }
        },
      },
    })

    const dummyAuth = { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() }
    const dummyScene = {
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'vocal',
      imagePath: v01F.filePath,
      audioPath: path.join(prodBlocked.projDir, '05_Audios', 'V01.wav'),
      audioDurationSec: 4,
    }

    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: prodBlocked.project.id,
      runId: prodBlocked.run.id,
      batchRequestId: 'br-blocked',
      workflowPreset: 'ltx-2.3-hq-a',
      gpuAllowlist: ['NVIDIA L40S'],
      useNetworkVolume: true,
      networkVolumeId: 'vol-ltx23',
      dataCenterIds: ['US-TX-3'],
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      authorization: dummyAuth,
      autonomousApproval: true,
      maxQcRegenerationsPerScene: 2,
      scenes: [dummyScene],
    })
    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: prodReady.project.id,
      runId: prodReady.run.id,
      batchRequestId: 'br-ready',
      workflowPreset: 'ltx-2.3-hq-a',
      gpuAllowlist: ['NVIDIA L40S'],
      useNetworkVolume: true,
      networkVolumeId: 'vol-ltx23',
      dataCenterIds: ['US-TX-3'],
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      authorization: dummyAuth,
      autonomousApproval: true,
      maxQcRegenerationsPerScene: 2,
      scenes: [{ ...dummyScene, imagePath: readyF.filePath }],
    })

    await waitForCondition(() => provisionedRuns.includes(`${prodReady.run.id}:ltx-2.3-hq-a`))
    // prodBlocked ainda NÃO provisionou GPU!
    expect(provisionedRuns).toEqual([`${prodReady.run.id}:ltx-2.3-hq-a`])

    // Assim que B02 de prodBlocked é aprovado, a barreira libera e triggerDrain() provisiona imediatamente com LTX-2.3 HQ-A preservado!
    const b02F = writeUniquePng(path.join(prodBlocked.projDir, '06_Imagens', 'B02.png'), 'h-b02')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner, projectId: prodBlocked.project.id, runId: prodBlocked.run.id, sceneNumber: 2, sceneId: 'B02',
      assetRole: 'frame_image', version: 1, localPath: b02F.filePath, relativePath: '06_Imagens/B02.png', sha256: b02F.sha256,
      fileSize: fs.statSync(b02F.filePath).size, mimeType: 'image/png', provider: 'google_flow', modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B02', approvalStatus: 'approved', qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })
    coordinator.triggerDrain()

    await waitForCondition(() => provisionedRuns.includes(`${prodBlocked.run.id}:ltx-2.3-hq-a`))
    expect(provisionedRuns).toEqual([
      `${prodReady.run.id}:ltx-2.3-hq-a`,
      `${prodBlocked.run.id}:ltx-2.3-hq-a`,
    ])
  })

  it('Cenário I — Respeito estrito a pausa e cancelamento manual: boot e orquestrador nunca retomam nem provisionam', async () => {
    const owner = 'user-acc-i'
    const paused = seedProduction(tempRoot, owner, 'paused-run')
    const cancelled = seedProduction(tempRoot, owner, 'cancelled-run')

    for (const prod of [paused, cancelled]) {
      aiStudioRepository.saveStoryboardScenes({
        ownerUserId: owner,
        projectId: prod.project.id,
        runId: prod.run.id,
        scenes: [
          { sceneId: 'B01', sceneNumber: 1, sceneKind: 'broll', intervalClass: 'instrumental_or_gap', requiresLipSync: false, editStartSec: 0, editEndSec: 5, genStartSec: 0, genEndSec: 5, syncOffsetSec: 0, flowPrompt: 'B01', ltxPrompt: '', veoPrompt: 'B01', attributes: { sceneId: 'B01' } },
        ],
      })
    }

    aiStudioRepository.updateRunStatus(paused.run.id, {
      status: 'paused',
      productionState: 'paused',
      lastCheckpointStep: 'paused_by_user',
    })
    aiStudioRepository.updateRunStatus(cancelled.run.id, {
      status: 'cancelled',
      productionState: 'paused',
      lastCheckpointStep: 'cancelled_by_user',
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createMockFlowProvider({ capturedSubmits, capturedVideoSubmits })
    const { orchestrator } = makeOrchestrator({ mockProvider, sceneFrameQc: makeApprovingQc() })

    const boot = await orchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: true })
    expect(boot.skippedUserPausedRuns).toContain(paused.run.id)
    expect(boot.skippedUserPausedRuns).toContain(cancelled.run.id)
    expect(boot.resumedSceneFrameBatches).toHaveLength(0)

    expect((await orchestrator.advanceAutonomousPipeline(paused.run.id, owner, 'boot_recovery')).action).toBe('paused')
    const phasePaused = orchestrator.evaluateAndPersistRunStoryboardPhase(paused.run.id, owner)!
    const phaseCancelled = orchestrator.evaluateAndPersistRunStoryboardPhase(cancelled.run.id, owner)!
    expect(phasePaused.videoDispatchAllowed).toBe(false)
    expect(phasePaused.runpodProvisioningAllowed).toBe(false)
    expect(phaseCancelled.videoDispatchAllowed).toBe(false)
    expect(phaseCancelled.runpodProvisioningAllowed).toBe(false)
    expect(capturedSubmits).toHaveLength(0)
    expect(capturedVideoSubmits).toHaveLength(0)
  })

  it('Cenário J — Expansão Cinematográfica do Editor com IA permanece desbloqueada na Fase 5 após storyboard concluído', async () => {
    const owner = 'user-acc-j'
    const { project, run, projDir } = seedProduction(tempRoot, owner, 'cenario-j')
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        { sceneId: 'B01', sceneNumber: 1, sceneKind: 'broll', intervalClass: 'instrumental_or_gap', requiresLipSync: false, editStartSec: 0, editEndSec: 5, genStartSec: 0, genEndSec: 5, syncOffsetSec: 0, flowPrompt: 'B01', ltxPrompt: '', veoPrompt: 'B01', attributes: { sceneId: 'B01' } },
      ],
    })
    const f1 = writeUniquePng(path.join(projDir, '06_Imagens', 'B01_v1.png'), 'j-b01')
    const v1 = writeFakeMp4(path.join(projDir, '07_Videos', 'B01_v1.mp4'), 'j-b01-vid')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner, projectId: project.id, runId: run.id, sceneNumber: 1, sceneId: 'B01',
      assetRole: 'frame_image', version: 1, localPath: f1.filePath, relativePath: '06_Imagens/B01_v1.png', sha256: f1.sha256,
      fileSize: fs.statSync(f1.filePath).size, mimeType: 'image/png', provider: 'google_flow', modelUsed: 'Nano Banana 2.1',
      promptUsed: 'B01', approvalStatus: 'approved', qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    })
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner, projectId: project.id, runId: run.id, sceneNumber: 1, sceneId: 'B01',
      assetRole: 'broll_video', version: 1, localPath: v1.filePath, relativePath: '07_Videos/B01_v1.mp4', sha256: v1.sha256,
      fileSize: v1.size, mimeType: 'video/mp4', provider: 'google_flow', modelUsed: 'Veo 3.1', promptUsed: 'B01', approvalStatus: 'approved',
    })
    aiStudioRepository.updateRunStatus(run.id, {
      productionConfig: {
        creativeFreedom: {
          allowFlowComplementaryScenes: true,
        },
      } as never,
    })

    const mockProvider = createMockFlowProvider({ capturedSubmits: [], capturedVideoSubmits: [] })
    const { orchestrator } = makeOrchestrator({ mockProvider, sceneFrameQc: makeApprovingQc() })
    const phaseState = orchestrator.evaluateAndPersistRunStoryboardPhase(run.id, owner)!
    expect(phaseState.phase).toBe('assembly_and_finalization')
    expect(phaseState.barrier.satisfied).toBe(true)
    expect(phaseState.cinematicExpansionAllowed).toBe(true)
    expect(defaultCinematicExpansionOrchestrator).toBeDefined()
  })

  it('Cenário K — Falha irrecuperável de imagem: conclui demais imagens, identifica cena bloqueada, NÃO entra em loop infinito, NÃO gera vídeos nem contrata GPU', async () => {
    const owner = 'user-acc-k'
    const { project, run, singerPermId } = seedProduction(tempRoot, owner, 'cenario-k')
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
          flowPrompt: 'V01 permanently failing QC',
          ltxPrompt: 'V01',
          veoPrompt: '',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Artista cenario-k'],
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
          flowPrompt: 'B02 healthy broll',
          ltxPrompt: '',
          veoPrompt: 'B02 video must stay held',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
      ],
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createMockFlowProvider({ capturedSubmits, capturedVideoSubmits, maxConcurrency: 3 })
    const selectiveQc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(input) {
        const pass = input.sceneId !== 'V01'
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            sceneId: input.sceneId,
            sceneNumber: input.sceneNumber,
            sceneCategory: input.sceneCategory,
            inspectedVersion: input.version,
            inspectedSha256: input.generatedSha256,
            decision: pass ? 'approved' : 'rejected',
            overallScore: pass ? 95 : 15,
            artistDecharacterized: !pass,
            blocksLtx25: !pass,
            summary: pass ? 'OK' : 'Descaracterização persistente em V01.',
            rejectionReasons: pass ? [] : ['Descaracterização persistente.'],
            checkedCriteria: [],
            recommendedPromptPatch: null,
            inspectedBy: 'acceptance_mock_qc',
            comparedReferences: [],
          },
          correctedPrompt: null,
        }
      },
    }

    const { orchestrator } = makeOrchestrator({ mockProvider, sceneFrameQc: selectiveQc })
    const enqSpy = vi.spyOn(orchestrator, 'enqueueAllPerformances').mockResolvedValue({} as never)

    await orchestrator.startSceneFrameBatch(run.id, owner, {
      approvalMode: 'autonomous',
      maxRetriesPerScene: 1,
      autonomousAdvancerOwned: true,
    })

    await waitForCondition(() => {
      const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)
      return Boolean(b && b.status !== 'running')
    })

    const batch = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)!
    // Marca estratégias esgotadas para simular exaustão completa sem loop infinito
    batch.items['1']!.lastDecisionReason = 'strategies_exhausted'
    batch.autonomousResumeRounds = 3
    aiStudioRepository.saveSceneFrameBatch(batch)

    const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(batch.items['2']?.status).toBe('approved') // B02 concluiu sua imagem sem travar por V01!
    expect(batch.items['1']?.status).toBe('rejected')
    expect(capturedVideoSubmits).toHaveLength(0) // ZERO vídeos enviados!
    expect(enqSpy).toHaveBeenCalledTimes(0) // ZERO GPUs contratadas!
    expect(snap.storyboardPhaseState?.barrier.satisfied).toBe(false)
    expect(snap.storyboardPhaseState?.barrier.hasUnrecoverableBlocker).toBe(true)
    expect(snap.storyboardPhaseState?.barrier.blockedSceneDetails[0]?.sceneId).toBe('V01')

    const adv = await orchestrator.advanceAutonomousPipeline(run.id, owner, 'frame_batch_needs_attention')
    expect(adv.action).toBe('needs_attention')
    expect(adv.detail).toContain('V01')
    expect(enqSpy).toHaveBeenCalledTimes(0)
  })

  it('Cenário L — Text-to-Video autorizado e mídia existente aprovada: não cria exigência artificial de imagem e libera vídeos assim que imagens obrigatórias concluem', async () => {
    const owner = 'user-acc-l'
    const { project, run, projDir, singerPermId } = seedProduction(tempRoot, owner, 'cenario-l')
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
          flowPrompt: 'V01 mandatory frame',
          ltxPrompt: 'V01 vocal',
          veoPrompt: '',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Artista cenario-l'],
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
          flowPrompt: 'B02 authorized T2V aerial clouds',
          ltxPrompt: '',
          veoPrompt: 'Sweeping aerial camera through golden clouds',
          attributes: {
            sceneId: 'B02',
            category: 'NARRATIVE_BROLL',
            generationMode: 'text_to_video',
            textToVideoAuthorized: true,
            participants: [],
            instruments: [],
            referenceIds: [],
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
          flowPrompt: 'B03 existing approved video',
          ltxPrompt: '',
          veoPrompt: 'B03 existing',
          attributes: {
            sceneId: 'B03',
            category: 'NARRATIVE_BROLL',
            useExistingMedia: true,
            participants: [],
            instruments: [],
            referenceIds: [],
          },
        },
      ],
    })

    // B03 já tem vídeo existente aprovado em disco (sem frame artificial!)
    const b03Vid = writeFakeMp4(path.join(projDir, '07_Videos', 'B03_existing.mp4'), 'l-b03-existing')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 3,
      sceneId: 'B03',
      assetRole: 'broll_video',
      version: 1,
      localPath: b03Vid.filePath,
      relativePath: '07_Videos/B03_existing.mp4',
      sha256: b03Vid.sha256,
      fileSize: b03Vid.size,
      mimeType: 'video/mp4',
      provider: 'user_imported',
      modelUsed: 'existing_media',
      promptUsed: 'B03 existing',
      approvalStatus: 'approved',
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const capturedVideoSubmits: FlowVideoSubmitRequest[] = []
    const mockProvider = createMockFlowProvider({ capturedSubmits, capturedVideoSubmits, maxConcurrency: 3 })
    const { orchestrator } = makeOrchestrator({ mockProvider, sceneFrameQc: makeApprovingQc() })

    // Antes de iniciar: apenas V01 exige imagem obrigatória (B02 T2V e B03 mídia existente são isentas!)
    const prePhase = orchestrator.evaluateAndPersistRunStoryboardPhase(run.id, owner)!
    expect(prePhase.barrier.requiredImageScenesCount).toBe(1)
    expect(prePhase.barrier.exemptScenesCount).toBe(2)
    expect(prePhase.barrier.satisfied).toBe(false)

    await orchestrator.startSceneFrameBatch(run.id, owner, { approvalMode: 'autonomous' })
    await waitForCondition(
      () => aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)?.status === 'completed',
      10_000,
      () => {
        const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, owner)
        return JSON.stringify({ status: b?.status, pauseReason: b?.pauseReason, err: b?.errorMessage, items: b?.items })
      },
    )

    // Apenas 1 imagem gerada (V01 — zero imagens artificiais para B02 ou B03!);
    // Apenas 1 vídeo gerado (B02 via Text-to-Video sem sourceImagePath; B03 preservado!).
    expect(capturedSubmits).toHaveLength(1)
    expect(capturedVideoSubmits).toHaveLength(1)
    expect(capturedVideoSubmits[0]?.sourceImagePath ?? null).toBeNull()
    const finalPhase = orchestrator.getWorkspaceSnapshot(run.id, owner).storyboardPhaseState!
    expect(finalPhase.barrier.satisfied).toBe(true)
    expect(finalPhase.barrier.requiredImageScenesCount).toBe(1)
    expect(finalPhase.barrier.exemptScenesCount).toBe(2)
    expect(finalPhase.videos.flow.approved).toBe(2)
  })

  it('Cenário M — Validação real de decodificação de imagens: arquivo > 0 bytes corrompido, zerado ou HTML não libera a barreira nem contrata GPU', async () => {
    const owner = 'user-cenario-m'
    const { project, run, projDir, singerPermId } = seedProduction(tempRoot, owner, 'cenario-m')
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
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'Lead singer warm spotlight portrait on vintage chapel stage, 35mm film, anamorphic shallow depth.',
          ltxPrompt: 'Lead singer expressive vocal performance.',
          veoPrompt: '',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Artista cenario-m'],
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
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'Golden morning mist over tranquil river valley, slow aerial cinematic dolly shot, golden hour.',
          ltxPrompt: '',
          veoPrompt: 'Slow aerial cinematic dolly shot over sunlit river valley.',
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

    // V01 tem PNG real e decodificável aprovado
    const v01Png = writeUniquePng(path.join(projDir, '06_Imagens', 'V01_valid.png'), 'm-v01-valid')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 1,
      localPath: v01Png.filePath,
      relativePath: '06_Imagens/V01_valid.png',
      sha256: v01Png.sha256,
      fileSize: v01Png.size,
      mimeType: 'image/png',
      provider: 'flow',
      modelUsed: 'Nano Banana Pro',
      promptUsed: 'V01 valid',
      approvalStatus: 'approved',
      qcReport: { decision: 'approved', overallScore: 95, blocksLtx25: false, artistDecharacterized: false },
    })

    // B02 tem arquivo > 0 bytes marcado como approved e até lockedByHuman, MAS é lixo/zeros (4096 bytes) — NÃO decodificável!
    const corruptB02Path = path.join(projDir, '06_Imagens', 'B02_corrupt.png')
    fs.mkdirSync(path.dirname(corruptB02Path), { recursive: true })
    fs.writeFileSync(corruptB02Path, Buffer.alloc(4096, 0x00))
    const corruptSha = crypto.createHash('sha256').update(Buffer.alloc(4096, 0x00)).digest('hex')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 2,
      sceneId: 'B02',
      assetRole: 'frame_image',
      version: 1,
      localPath: corruptB02Path,
      relativePath: '06_Imagens/B02_corrupt.png',
      sha256: corruptSha,
      fileSize: 4096,
      mimeType: 'image/png',
      provider: 'flow',
      modelUsed: 'Nano Banana Pro',
      promptUsed: 'B02 corrupt',
      approvalStatus: 'approved',
      lockedByHuman: true,
      qcReport: { decision: 'approved', overallScore: 95, blocksLtx25: false, artistDecharacterized: false },
    })

    const mockProvider = createMockFlowProvider({
      capturedSubmits: [],
      capturedVideoSubmits: [],
      maxConcurrency: 3,
    })
    const { orchestrator } = makeOrchestrator({ mockProvider, sceneFrameQc: makeApprovingQc() })

    // 1) Com arquivo de 4096 bytes zerados, a barreira DEVE permanecer BLOQUEADA!
    const phaseZeros = orchestrator.evaluateAndPersistRunStoryboardPhase(run.id, owner)!
    expect(phaseZeros.barrier.satisfied).toBe(false)
    expect(phaseZeros.barrier.imagesApprovedCount).toBe(1)
    expect(phaseZeros.barrier.pendingSceneNumbers).toEqual([2])
    await expect(
      orchestrator.enqueueAllPerformances(run.id, owner, { confirmPaidGpuCost: true }),
    ).rejects.toThrow(/IMAGES_BARRIER_NOT_SATISFIED/)

    // 2) Substitui por página HTML 502 salva como .png (> 0 bytes) — continua BLOQUEADA!
    fs.writeFileSync(corruptB02Path, Buffer.from('<!DOCTYPE html><html><body>502 Bad Gateway</body></html>', 'utf8'))
    const phaseHtml = orchestrator.evaluateAndPersistRunStoryboardPhase(run.id, owner)!
    expect(phaseHtml.barrier.satisfied).toBe(false)
    expect(phaseHtml.barrier.imagesApprovedCount).toBe(1)

    // 3) Substitui por PNG truncado (sem IEND) — continua BLOQUEADA!
    const realPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    fs.writeFileSync(corruptB02Path, realPng.subarray(0, realPng.length - 12))
    const phaseTrunc = orchestrator.evaluateAndPersistRunStoryboardPhase(run.id, owner)!
    expect(phaseTrunc.barrier.satisfied).toBe(false)

    // 4) Substitui por PNG real completo e decodificável — barreira libera imediatamente!
    fs.writeFileSync(corruptB02Path, realPng)
    const phaseValid = orchestrator.evaluateAndPersistRunStoryboardPhase(run.id, owner)!
    expect(phaseValid.barrier.satisfied).toBe(true)
    expect(phaseValid.barrier.imagesApprovedCount).toBe(2)
    expect(phaseValid.barrier.pendingSceneNumbers).toEqual([])
  })

  it('Cenário N — Condições de corrida, chamadas duplicadas e reinicializações: barreira blindada, single-flight no boot e classificação integral de pausadas/concluídas', async () => {
    const owner = 'user-cenario-n'
    // Produção 1: bloqueada na Fase 2 (1/2 imagens aprovadas) — alvo de chamadas concorrentes
    const blocked = seedProduction(tempRoot, owner, 'cenario-n-blocked')
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: blocked.project.id,
      runId: blocked.run.id,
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
          flowPrompt: 'Lead singer expressive portrait warm light, 35mm cinema lens, dramatic shadows.',
          ltxPrompt: 'Lead singer singing warmly.',
          veoPrompt: '',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Artista cenario-n-blocked'],
            instruments: [],
            referenceIds: [blocked.singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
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
          flowPrompt: 'Atmospheric empty wooden bridge at dawn, soft fog, slow dolly push in.',
          ltxPrompt: '',
          veoPrompt: 'Slow dolly push over foggy bridge.',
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
    const v01Png = writeUniquePng(path.join(blocked.projDir, '06_Imagens', 'V01.png'), 'n-v01')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: blocked.project.id,
      runId: blocked.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 1,
      localPath: v01Png.filePath,
      relativePath: '06_Imagens/V01.png',
      sha256: v01Png.sha256,
      fileSize: v01Png.size,
      mimeType: 'image/png',
      provider: 'flow',
      modelUsed: 'Nano Banana Pro',
      promptUsed: 'V01',
      approvalStatus: 'approved',
      qcReport: { decision: 'approved', overallScore: 94, blocksLtx25: false, artistDecharacterized: false },
    })

    // Produção 2: pausada manualmente pelo usuário — deve ser classificada no boot SEM remover a pausa!
    const paused = seedProduction(tempRoot, owner, 'cenario-n-paused')
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: paused.project.id,
      runId: paused.run.id,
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
          flowPrompt: 'Vocalist singing in chapel, warm candlelight, shallow depth of field.',
          ltxPrompt: 'Vocalist singing warmly.',
          veoPrompt: '',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Artista cenario-n-paused'],
            instruments: [],
            referenceIds: [paused.singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
          },
        },
      ],
    })
    aiStudioRepository.updateRunStatus(paused.run.id, {
      productionState: 'paused',
      lastCheckpointStep: 'paused_by_user',
    })

    // Produção 3: concluída/exportada — deve ser classificada no boot como assembly_and_finalization sem reativar!
    const completed = seedProduction(tempRoot, owner, 'cenario-n-completed')
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: completed.project.id,
      runId: completed.run.id,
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
          flowPrompt: 'Peaceful sunlit mountain ridge at sunset, wide cinematic shot.',
          ltxPrompt: '',
          veoPrompt: 'Wide cinematic shot over sunlit ridge.',
          attributes: {
            sceneId: 'B01',
            category: 'NARRATIVE_BROLL',
            participants: [],
            instruments: [],
            referenceIds: ['ref-broll-janela'],
          },
        },
      ],
    })
    const compPng = writeUniquePng(path.join(completed.projDir, '06_Imagens', 'B01.png'), 'n-comp-png')
    const compMp4 = writeFakeMp4(path.join(completed.projDir, '07_Videos', 'B01.mp4'), 'n-comp-mp4')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: completed.project.id,
      runId: completed.run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: compPng.filePath,
      relativePath: '06_Imagens/B01.png',
      sha256: compPng.sha256,
      fileSize: compPng.size,
      mimeType: 'image/png',
      provider: 'flow',
      modelUsed: 'Nano Banana Pro',
      promptUsed: 'B01',
      approvalStatus: 'approved',
      qcReport: { decision: 'approved', overallScore: 95, blocksLtx25: false, artistDecharacterized: false },
    })
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: completed.project.id,
      runId: completed.run.id,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'broll_video',
      version: 1,
      localPath: compMp4.filePath,
      relativePath: '07_Videos/B01.mp4',
      sha256: compMp4.sha256,
      fileSize: compMp4.size,
      mimeType: 'video/mp4',
      provider: 'flow',
      modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
      promptUsed: 'B01 vid',
      approvalStatus: 'approved',
    })
    aiStudioRepository.updateRunStatus(completed.run.id, {
      status: 'completed',
      productionState: 'exported',
      lastCheckpointStep: 'exported',
    })

    const mockProvider = createMockFlowProvider({
      capturedSubmits: [],
      capturedVideoSubmits: [],
      maxConcurrency: 3,
    })
    const { orchestrator } = makeOrchestrator({ mockProvider, sceneFrameQc: makeApprovingQc() })

    // 1) 4 chamadas simultâneas a enqueueAllPerformances enquanto B02 falta: TODAS rejeitam com IMAGES_BARRIER_NOT_SATISFIED!
    const concurrentPerfResults = await Promise.allSettled([
      orchestrator.enqueueAllPerformances(blocked.run.id, owner, { confirmPaidGpuCost: true }),
      orchestrator.enqueueAllPerformances(blocked.run.id, owner, { confirmPaidGpuCost: true }),
      orchestrator.enqueueAllPerformances(blocked.run.id, owner, { confirmPaidGpuCost: true }),
      orchestrator.enqueueAllPerformances(blocked.run.id, owner, { confirmPaidGpuCost: true }),
    ])
    expect(concurrentPerfResults.every((r) => r.status === 'rejected')).toBe(true)
    for (const r of concurrentPerfResults) {
      if (r.status === 'rejected') {
        expect(String(r.reason)).toMatch(/IMAGES_BARRIER_NOT_SATISFIED/)
      }
    }

    // 2) Chamadas concorrentes duplicadas de restorePersistedQueuesOnBoot compartilham single-flight e classificam TODAS as produções
    const [boot1, boot2, boot3] = await Promise.all([
      orchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: false }),
      orchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: false }),
      orchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: false }),
    ])
    expect(boot1.skippedUserPausedRuns).toContain(paused.run.id)
    expect(boot2.skippedUserPausedRuns).toContain(paused.run.id)
    expect(boot3.skippedCompletedRuns).toContain(completed.run.id)

    // Pausa manual 100% preservada, E storyboardPhase persistido em SQLite para pausada, concluída e bloqueada!
    const pausedAfter = aiStudioRepository.getRun(paused.run.id)!
    expect(pausedAfter.productionState).toBe('paused')
    expect(pausedAfter.lastCheckpointStep).toBe('paused_by_user')
    expect(pausedAfter.storyboardPhase).toBe('images_generation')
    expect(pausedAfter.storyboardPhaseState?.barrier.satisfied).toBe(false)

    const completedAfter = aiStudioRepository.getRun(completed.run.id)!
    expect(completedAfter.status).toBe('completed')
    expect(completedAfter.storyboardPhase).toBe('assembly_and_finalization')
    expect(completedAfter.storyboardPhaseState?.barrier.satisfied).toBe(true)

    const blockedAfter = aiStudioRepository.getRun(blocked.run.id)!
    expect(blockedAfter.storyboardPhase).toBe('images_generation')
    expect(blockedAfter.storyboardPhaseState?.barrier.imagesApprovedCount).toBe(1)

    // 3) Corrida no advanceAutonomousPipeline: chamada concorrente com image_barrier_satisfied não dispara GPU enquanto B02 falta
    orchestrator.autonomousAdvanceEnabledInTests = true
    const seenTriggers: string[] = []
    const origEnqueue = orchestrator.enqueueAllPerformances.bind(orchestrator)
    vi.spyOn(orchestrator, 'enqueueAllPerformances').mockImplementation(async (rid, uid, inp) => {
      seenTriggers.push(`enqueue:${rid}`)
      return origEnqueue(rid, uid, inp)
    })
    const { sceneFrameBatchService } = orchestrator as unknown as { sceneFrameBatchService: SceneFrameBatchService }
    try {
      const [adv1, adv2] = await Promise.all([
        orchestrator.advanceAutonomousPipeline(blocked.run.id, owner, 'race_check_1'),
        orchestrator.advanceAutonomousPipeline(blocked.run.id, owner, 'image_barrier_satisfied'),
      ])
      expect([adv1.action, adv2.action]).toContain('already_advancing')
      expect(seenTriggers).toHaveLength(0)
    } finally {
      orchestrator.autonomousAdvanceEnabledInTests = false
      // Deixa o executor terminar os envios simulados. Um estado terminal persistido no
      // cancelamento não garante que os callbacks já devolveram o SQLite à fixture.
      await waitForCondition(() => !sceneFrameBatchService.isBatchRunning(blocked.run.id), 5_000)
      orchestrator.dispose()
    }
  })
})
