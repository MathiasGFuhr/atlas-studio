/**
 * Validação local e benchmark comparativo da otimização de geração de imagens no Google Flow:
 * - Até 3 imagens em geração simultânea real (compartilhadas entre produções), sem simular apenas na UI.
 * - Três etapas independentes em paralelo: (1) Envio e Geração, (2) Download e Importação, (3) QC Visual.
 * - Liberação imediata da vaga de geração ao concluir no Flow (durante `downloading`), antes do download e do QC.
 * - Segurança operacional: zero duplicações, falha de download não regenera imagem, IDs remotos preservados,
 *   exibição imediata na UI após importação (antes do QC), respeito a modelos escolhidos pelo usuário,
 *   dependências entre referências, selftest multi-raia e redução/recuperação adaptativa sob rate limit.
 * - 100% local com SQLite isolado e provedores simulados (0 créditos pagos, 0 chamadas de rede).
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-img-concurrency.db'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { FlowReferenceGenerationService } from './FlowReferenceGenerationService'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'
import { resetFlowPreflightCacheForTests } from '../flow/flowPreflightCache'
import { resetFlowSessionProbesForTest } from '../flow/flowSessionArbitrator'
import type { ReferenceVisualQcEvaluator, SceneFrameVisualQcEvaluator } from './ReferenceVisualQcService'
import type { VisualDependencyGraphState } from '../../../shared/aiStudio/visualDependencyEngine'
import type { FlowImageSubmitRequest, FlowProviderCapabilities, FlowProviderJobResult } from '../../../shared/flowVideo'

function makeUniquePng(tag: string): Buffer {
  const basePng = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  )
  return Buffer.concat([basePng, Buffer.from(`atlas-conc-${tag}-${crypto.randomUUID()}`, 'utf8')])
}

function writeUniquePng(filePath: string, tag: string): { filePath: string; sha256: string } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = makeUniquePng(tag)
  fs.writeFileSync(filePath, buf)
  return { filePath, sha256: crypto.createHash('sha256').update(buf).digest('hex') }
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 15_000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 15))
  }
  throw new Error(`Timeout aguardando condição após ${timeoutMs}ms`)
}

interface ProductionSeed {
  projectId: string
  runId: string
  flowProjectId: string
  folder: string
  model: string
}

function seedProductionForReferences(params: {
  rootDir: string
  owner: string
  label: string
  flowProjectId: string
  referenceImageModel: string
  refIds: string[]
}): ProductionSeed {
  const folder = path.join(params.rootDir, params.label.replace(/\s+/g, '_'))
  fs.mkdirSync(path.join(folder, '04_Referencias'), { recursive: true })
  const charSheet = writeUniquePng(path.join(folder, '04_Referencias', 'official-singer.png'), `${params.label}-singer`)
  const channel = channelRepository.create({
    name: `Canal ${params.label}`,
    description: `Identidade ${params.label}`,
  })
  aiStudioRepository.upsertArtistProfile({
    ownerUserId: params.owner,
    channelId: channel.id,
    artistName: params.label,
    stageName: params.label,
    characterSheetPath: charSheet.filePath,
    singerFacePhotos: [charSheet.filePath],
    singerBodyPhotos: [charSheet.filePath],
    permanentIdentityNotes: `Identidade oficial imutável de ${params.label}`,
  })
  const project = projectRepository.create({
    name: `Clipe ${params.label}`,
    description: `Produção ${params.label}`,
    projectType: 'music',
    channelId: channel.id,
    projectFolderPath: folder,
  })
  const run = aiStudioRepository.createRun({
    ownerUserId: params.owner,
    projectId: project.id,
    channelId: channel.id,
    imageModel: params.referenceImageModel,
    aspectRatio: '16:9',
    autonomyLevel: 'autonomous_bounded',
    workspaceFolderPath: folder,
    productionConfig: {
      referenceImageModel: params.referenceImageModel,
      sceneImageModel: params.referenceImageModel,
    },
  })

  const now = new Date().toISOString()
  const nodes: VisualDependencyGraphState['nodes'] = {
    'perm-singer': {
      refId: 'perm-singer',
      entityKey: 'perm-singer',
      label: `CharacterSheet Oficial — ${params.label}`,
      nodeKind: 'permanent_singer_identity',
      roleCategory: 'singer_identity',
      status: 'permanent_registered',
      upstreamRefIds: [],
      dependentRefIds: [],
      dependentSceneIds: [],
      plannedPrompt: '',
      plannedPromptPtSummary: '',
      plannedModel: params.referenceImageModel,
      aspectRatio: '16:9',
      continuityRules: [],
      currentVersion: 1,
      currentLocalPath: charSheet.filePath,
      currentSha256: charSheet.sha256,
      versionHistory: [],
      qcHistory: [],
      lockedByHuman: true,
      visuallyApprovedByHuman: true,
      createdAt: now,
      updatedAt: now,
    } as unknown as VisualDependencyGraphState['nodes'][string],
  }

  for (const refId of params.refIds) {
    const isDependent = refId.includes('persp')
    const upstreams = isDependent ? ['ref-cenario-principal'] : []
    nodes[refId] = {
      refId,
      entityKey: refId,
      label: `${params.label} · ${refId}`,
      nodeKind: isDependent
        ? 'complementary_architecture'
        : refId.includes('microfone')
          ? 'custom_microphone'
          : 'primary_architecture',
      roleCategory: isDependent
        ? 'scenario_perspective'
        : refId.includes('microfone')
          ? 'microphone'
          : 'scenario_main',
      status: 'planned',
      upstreamRefIds: upstreams,
      dependentRefIds: refId === 'ref-cenario-principal' ? params.refIds.filter((r) => r.includes('persp')) : [],
      dependentSceneIds: [],
      plannedPrompt: `Photorealistic 35mm architectural studio scene for ${params.label} (${refId}) with consistent warm lighting and zero text.`,
      plannedPromptPtSummary: `Referência ${refId} de ${params.label}`,
      plannedModel: params.referenceImageModel,
      aspectRatio: '16:9',
      continuityRules: [`Manter continuidade visual de ${params.label}`],
      currentVersion: 0,
      currentLocalPath: null,
      currentSha256: null,
      versionHistory: [],
      qcHistory: [],
      lockedByHuman: false,
      visuallyApprovedByHuman: false,
      createdAt: now,
      updatedAt: now,
    } as unknown as VisualDependencyGraphState['nodes'][string]
  }

  const graph: VisualDependencyGraphState = {
    schemaVersion: 2,
    projectId: project.id,
    runId: run.id,
    generatedAt: now,
    nodes,
  } as VisualDependencyGraphState

  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: params.owner,
    projectId: project.id,
    runId: run.id,
    graph,
    flowProjectId: params.flowProjectId,
    flowProjectTitle: `Atlas AI Studio — ${params.label}`,
  })

  return {
    projectId: project.id,
    runId: run.id,
    flowProjectId: params.flowProjectId,
    folder,
    model: params.referenceImageModel,
  }
}

function seedProductionForScenes(params: {
  rootDir: string
  owner: string
  label: string
  flowProjectId: string
  sceneImageModel: string
  sceneCount: number
}): ProductionSeed {
  const seed = seedProductionForReferences({
    rootDir: params.rootDir,
    owner: params.owner,
    label: params.label,
    flowProjectId: params.flowProjectId,
    referenceImageModel: params.sceneImageModel,
    refIds: ['ref-cenario-principal'],
  })

  const scenarioPng = writeUniquePng(
    path.join(seed.folder, '04_Referencias', 'ref-cenario-principal_v1.png'),
    `${params.label}-scenario-approved`,
  )
  const regScenario = flowImagesRegistry.registerImage({
    projectId: seed.projectId,
    localPath: scenarioPng.filePath,
    name: `${params.label} cenário principal`,
    tagKey: 'ref-cenario-principal',
    type: 'scenario',
    origin: 'video_generated',
    approvalStatus: 'approved',
    reusable: true,
  })
  flowImagesRegistry.updateImageMeta(regScenario.id, { uploadRightsConsented: true })

  const graphRec = aiStudioRepository.getVisualDependencyGraph(seed.runId, params.owner)!
  const node = graphRec.graph.nodes['ref-cenario-principal']!
  node.status = 'approved'
  node.currentVersion = 1
  node.currentLocalPath = scenarioPng.filePath
  node.currentSha256 = scenarioPng.sha256
  node.lockedByHuman = true
  node.visuallyApprovedByHuman = true
  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: params.owner,
    projectId: seed.projectId,
    runId: seed.runId,
    graph: graphRec.graph,
    flowProjectId: seed.flowProjectId,
    flowProjectTitle: `Atlas AI Studio — ${params.label}`,
  })

  const scenes = Array.from({ length: params.sceneCount }, (_, idx) => {
    const n = idx + 1
    const code = `B${String(n).padStart(2, '0')}`
    return {
      sceneId: code,
      sceneNumber: n,
      sceneKind: 'narrative_broll' as const,
      intervalClass: 'instrumental_or_broll' as const,
      requiresLipSync: false,
      editStartSec: idx * 5,
      editEndSec: (idx + 1) * 5,
      genStartSec: idx * 5,
      genEndSec: (idx + 1) * 5,
      syncOffsetSec: 0,
      flowPrompt: `Photorealistic 35mm cinema still frame for ${params.label} scene ${n} inside approved architectural setting, no text.`,
      ltxPrompt: '',
      attributes: {
        sceneId: code,
        category: 'NARRATIVE_BROLL',
        participants: [],
        instruments: [],
        referenceIds: ['ref-cenario-principal'],
      },
    }
  })

  aiStudioRepository.saveStoryboardScenes({
    ownerUserId: params.owner,
    projectId: seed.projectId,
    runId: seed.runId,
    scenes,
  })

  return seed
}

interface SimulatedJobTelemetry {
  externalJobId: string
  flowProjectId: string
  model: string
  submittedAt: number
  generationDoneAt: number
  providerDownloadDoneAt: number
  generationReleased: boolean
  providerDownloadEnded: boolean
  atlasDownloadStartAt?: number
  atlasDownloadDoneAt?: number
}

interface BenchmarkSummary {
  mode: string
  totalImages: number
  elapsedMs: number
  avgQueueWaitMs: number
  peakSimultaneousGenerations: number
  avgRefillGapMs: number
  avgDownloadMs: number
  avgQcMs: number
  imagesPerHour: number
  generationOverlappedWithDownload: boolean
  qcOverlappedWithGeneration: boolean
}

function createTimedMockFlowProvider(opts: {
  maxConcurrency: number
  sameProjectImageConcurrency?: number
  genMs: number
  providerDownloadMs: number
  atlasDownloadMs: number
  selftestThrowsBusy?: () => boolean
  failDownloadAttemptsForJob?: (jobId: string, attempt: number) => string | null
  failSubmitOnce?: (attempt: number, req: FlowImageSubmitRequest) => string | null
}) {
  let seq = 0
  let submitAttempts = 0
  let activeGenerations = 0
  let peakSimultaneousGenerations = 0
  let activeProviderDownloads = 0
  let generationOverlappedWithDownload = false

  const jobs = new Map<string, SimulatedJobTelemetry>()
  const submittedRequests: Array<{ externalJobId: string; req: FlowImageSubmitRequest; atMs: number }> = []
  const downloadAttemptsByJob = new Map<string, number>()

  const syncJobStates = (now = Date.now()) => {
    for (const rec of jobs.values()) {
      if (!rec.generationReleased && now >= rec.generationDoneAt) {
        rec.generationReleased = true
        activeGenerations = Math.max(0, activeGenerations - 1)
        activeProviderDownloads += 1
      }
      if (rec.generationReleased && !rec.providerDownloadEnded && now >= rec.providerDownloadDoneAt) {
        rec.providerDownloadEnded = true
        activeProviderDownloads = Math.max(0, activeProviderDownloads - 1)
      }
    }
  }

  const getCurrentActiveGenerations = () => {
    syncJobStates()
    return activeGenerations
  }

  const provider = {
    id: 'flowpilot',
    kind: 'local_http' as const,
    isMock: false,
    label: 'FlowPilot Timed Mock',
    async getHealth() {
      const rev = getDefaultFlowCompatStore().getActiveRevision()
      return {
        ok: true,
        version: '0.1.5',
        compatHeader: rev,
        atlasCompat: { hookVersion: '6.1.0', headerValue: rev, activeRules: [], unmatchedRules: [] },
        atlasConcurrency: {
          maxConcurrency: opts.maxConcurrency,
          ...(typeof opts.sameProjectImageConcurrency === 'number'
            ? { sameProjectImageConcurrency: opts.sameProjectImageConcurrency }
            : {}),
          activeLanes: activeGenerations,
          gatePatched: true,
        },
      }
    },
    async runSelftest() {
      if (opts.selftestThrowsBusy?.()) {
        throw new Error('HTTP 409 job_running: A job is using Flow right now')
      }
      return { passed: true, checks: [{ name: 'ingredients_attach', passed: true, detail: 'ok' }] }
    },
    async runDoctor() {
      return {
        chromeRunning: true,
        connected: true,
        signedIn: true,
        profileDir: 'mock-profile-conc',
        message: 'OK',
        acceptUploadRights: false,
      }
    },
    async capabilities(): Promise<FlowProviderCapabilities> {
      const models = [
        {
          id: 'Nano Banana 2.1',
          label: 'Nano Banana 2.1',
          supportsImage: true,
          credits: 0,
          pricingStatus: 'confirmed_free' as const,
          aspectRatios: ['16:9', '9:16', '1:1'],
          discoveredFromProvider: true,
        },
        {
          id: 'Nano Banana Pro',
          label: 'Nano Banana Pro',
          supportsImage: true,
          credits: 0,
          pricingStatus: 'confirmed_free' as const,
          aspectRatios: ['16:9', '9:16', '1:1'],
          discoveredFromProvider: true,
        },
      ]
      return {
        providerId: 'flowpilot',
        providerKind: 'local_http',
        providerLabel: 'FlowPilot Timed Mock',
        isMock: false,
        connected: true,
        authenticated: true,
        authHint: 'OK',
        supportsCancelJob: true,
        supportsQueuedCancelOnly: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights: false,
        busyWithRunningJob: false,
        chromeRunning: true,
        flowPilotVersion: '0.1.5',
        flowProjects: [],
        credits: { flowBalance: { credits: 9000 } },
        maxConcurrency: opts.maxConcurrency,
        ...(typeof opts.sameProjectImageConcurrency === 'number'
          ? { sameProjectImageConcurrency: opts.sameProjectImageConcurrency }
          : {}),
        maxReferenceImages: 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: false,
        priorities: [],
        directVideo: { supported: false, supportsReferenceImages: false, models: [], durations: [], aspectRatios: [], resolutions: [] },
        image: {
          supported: true,
          supportsReferenceImages: true,
          models,
          discoveredModels: models,
          aspectRatios: ['16:9', '9:16', '1:1'],
          maxVariants: 4,
        },
        imageToVideo: { supported: false, models: [], durations: [], aspectRatios: [], resolutions: [] },
        discoveredAt: new Date().toISOString(),
        error: null,
      }
    },
    async getCredits() {
      return { flowBalance: { credits: 9000 } }
    },
    async listFlowProjects() {
      return []
    },
    async submitImage(req: FlowImageSubmitRequest) {
      submitAttempts += 1
      const failErr = opts.failSubmitOnce?.(submitAttempts, req)
      if (failErr) throw new Error(failErr)

      const now = Date.now()
      syncJobStates(now)

      const externalJobId = `fp-conc-${++seq}`
      const flowProjectId = req.flowProjectId ?? 'flow-proj-default'
      const model = req.settings?.imageModel ?? 'Nano Banana 2.1'

      activeGenerations += 1
      if (activeGenerations > peakSimultaneousGenerations) {
        peakSimultaneousGenerations = activeGenerations
      }
      if (activeProviderDownloads > 0) {
        generationOverlappedWithDownload = true
      }

      const telemetry: SimulatedJobTelemetry = {
        externalJobId,
        flowProjectId,
        model,
        submittedAt: now,
        generationDoneAt: now + opts.genMs,
        providerDownloadDoneAt: now + opts.genMs + opts.providerDownloadMs,
        generationReleased: false,
        providerDownloadEnded: false,
      }
      jobs.set(externalJobId, telemetry)
      submittedRequests.push({ externalJobId, req, atMs: now })

      return {
        externalJobId,
        acceptedAt: new Date(now).toISOString(),
        resolvedFlowProjectId: flowProjectId,
        resolvedFlowProjectTitle: req.flowNewProjectTitle ?? flowProjectId,
      }
    },
    async getJob(externalJobId: string): Promise<FlowProviderJobResult> {
      const now = Date.now()
      syncJobStates(now)
      const rec = jobs.get(externalJobId)
      if (!rec) {
        return { externalJobId, status: 'failed', errorCode: 'job_not_found', errorMessage: 'not found' }
      }
      if (now < rec.generationDoneAt) {
        return {
          externalJobId,
          status: 'running',
          providerRawStatus: 'running',
          stageLabel: 'Gerando no Google Flow',
          flowProjectId: rec.flowProjectId,
          modelUsed: rec.model,
        }
      }
      if (now < rec.providerDownloadDoneAt) {
        return {
          externalJobId,
          status: 'running',
          providerRawStatus: 'downloading',
          stageLabel: 'Baixando mídia do Flow',
          flowProjectId: rec.flowProjectId,
          modelUsed: rec.model,
        }
      }
      return {
        externalJobId,
        status: 'completed',
        providerRawStatus: 'done',
        flowProjectId: rec.flowProjectId,
        modelUsed: rec.model,
        creditsUsed: 0,
        finishedAt: new Date(rec.generationDoneAt).toISOString(),
        assets: [
          {
            id: `media-${externalJobId}`,
            uri: `/jobs/${externalJobId}/files/0`,
            mimeType: 'image/png',
            fileName: `${externalJobId}.png`,
            metadata: {
              flowpilotJobId: externalJobId,
              fileIndex: 0,
              mediaId: `media-${externalJobId}`,
              modelUsed: rec.model,
            },
          },
        ],
      }
    },
    async downloadAsset(asset: { id: string; metadata?: Record<string, unknown> }, destPath: string) {
      syncJobStates()
      const jobId = String(asset.metadata?.flowpilotJobId ?? asset.id)
      const attempt = (downloadAttemptsByJob.get(jobId) ?? 0) + 1
      downloadAttemptsByJob.set(jobId, attempt)
      const rec = jobs.get(jobId)
      if (rec && rec.atlasDownloadStartAt == null) rec.atlasDownloadStartAt = Date.now()
      if (activeGenerations > 0) generationOverlappedWithDownload = true

      const injectedErr = opts.failDownloadAttemptsForJob?.(jobId, attempt)
      if (injectedErr) throw new Error(injectedErr)

      await new Promise((r) => setTimeout(r, opts.atlasDownloadMs))
      writeUniquePng(destPath, `${jobId}-a${attempt}`)
      if (rec) rec.atlasDownloadDoneAt = Date.now()
      return { filePath: destPath, mimeType: 'image/png' }
    },
    async downloadExistingMedia(mediaId: string, _flowProjectId: string | undefined, destPath: string) {
      const jobId = mediaId.replace(/^media-/, '')
      const attempt = (downloadAttemptsByJob.get(jobId) ?? 0) + 1
      downloadAttemptsByJob.set(jobId, attempt)
      const injectedErr = opts.failDownloadAttemptsForJob?.(jobId, attempt)
      if (injectedErr) throw new Error(injectedErr)
      await new Promise((r) => setTimeout(r, opts.atlasDownloadMs))
      writeUniquePng(destPath, `${mediaId}-recovered`)
      return { filePath: destPath, mimeType: 'image/png' }
    },
    async ensureSafeAcceptUploadRightsFalse() {
      return false
    },
  }

  const computeMetrics = (elapsedMs: number, qcDurationsMs: number[], governor: FlowDispatchGovernor, qcOverlappedWithGeneration: boolean, mode: string): BenchmarkSummary => {
    const completed = [...jobs.values()].sort((a, b) => a.submittedAt - b.submittedAt)
    const downloadDurations = completed
      .filter((j) => j.atlasDownloadDoneAt != null)
      .map((j) => Math.max(0, j.atlasDownloadDoneAt! - j.generationDoneAt))
    const refillGaps: number[] = []
    for (let i = 0; i < completed.length; i += 1) {
      const cur = completed[i]!
      const prevEnded = completed.slice(0, i).filter((p) => p.generationDoneAt <= cur.submittedAt)
      if (prevEnded.length > 0) {
        const latestGenEnd = Math.max(...prevEnded.map((p) => p.generationDoneAt))
        refillGaps.push(Math.max(0, cur.submittedAt - latestGenEnd))
      }
    }
    const mean = (arr: number[]) => (arr.length ? Math.round(arr.reduce((a, b) => a + b, 0) / arr.length) : 0)
    const govSnap = governor.getSnapshot()
    return {
      mode,
      totalImages: completed.length,
      elapsedMs,
      avgQueueWaitMs: govSnap.metrics.avgWaitMs ?? 0,
      peakSimultaneousGenerations,
      avgRefillGapMs: govSnap.metrics.avgRefillGapMs ?? mean(refillGaps),
      avgDownloadMs: mean(downloadDurations),
      avgQcMs: mean(qcDurationsMs),
      imagesPerHour: Math.round((completed.length * 3_600_000) / Math.max(1, elapsedMs)),
      generationOverlappedWithDownload,
      qcOverlappedWithGeneration,
    }
  }

  return {
    provider,
    jobs,
    submittedRequests,
    downloadAttemptsByJob,
    getCurrentActiveGenerations,
    peakSimultaneousGenerations: () => peakSimultaneousGenerations,
    computeMetrics,
  }
}

describe('Otimização da Geração de Imagens no Google Flow (3 vagas globais + filas paralelas)', () => {
  const owner = 'owner-img-opt-test'

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-img-opt-'))
    activeDb = await createIsolatedTestDb()
    resetFlowPreflightCacheForTests()
    resetFlowSessionProbesForTest()
  })

  afterEach(() => {
    resetFlowPreflightCacheForTests()
    resetFlowSessionProbesForTest()
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('Referências Visuais (3 produções): compara serial (1 vaga) vs paralelo (3 vagas + liberação antes de download/QC), valida dependências, modelos e visibilidade imediata', async () => {
    const runScenario = async (maxConcurrency: 1 | 3) => {
      resetFlowPreflightCacheForTests()
      const mock = createTimedMockFlowProvider({
        maxConcurrency,
        genMs: 510,
        providerDownloadMs: 180,
        atlasDownloadMs: 30,
      })
      const flowRefService = new FlowReferenceGenerationService({
        provider: mock.provider as never,
        pollIntervalMs: 12,
        maxPollTimeoutMs: 10_000,
        verifyDomSelectorsOnStart: false,
        serviceManager: {
          isHealthy: async () => true,
          ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
        },
      })
      const governor = new FlowDispatchGovernor({
        minCapacity: 1,
        maxCapacity: maxConcurrency,
        initialCapacity: maxConcurrency,
      })

      const qcDurations: number[] = []
      let qcOverlappedWithGeneration = false
      const qcApprovedAtByKey = new Map<string, number>()
      const uiSavedBeforeQcKeys = new Set<string>()
      const qcFinishedKeys = new Set<string>()

      const qcService: ReferenceVisualQcEvaluator = {
        async evaluateReferenceImage(inp) {
          const t0 = Date.now()
          if (mock.getCurrentActiveGenerations() > 0) qcOverlappedWithGeneration = true
          await new Promise((r) => setTimeout(r, 220))
          qcDurations.push(Date.now() - t0)
          const key = `${inp.runId}:${inp.node.refId}`
          qcApprovedAtByKey.set(key, Date.now())
          qcFinishedKeys.add(key)
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: inp.node.currentVersion,
              inspectedSha256: inp.generatedSha256,
              decision: 'approved',
              overallScore: 95,
              summary: 'Aprovado',
              rejectionReasons: [],
              checkedCriteria: [],
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: inp.attemptNumber,
            },
            correctedPrompt: null,
          }
        },
      }

      const orchestrator = new AiStudioProductionOrchestrator({
        executor: new AtlasToolsExecutor({ flowRefService }),
        visualQcService: qcService,
        flowGovernor: governor,
        flowModelsProbeProvider: mock.provider,
        callbacks: {
          onRunUpdated: ({ runId }) => {
            const batch = aiStudioRepository.getLatestReferenceBatchByRun(runId, owner)
            const graph = aiStudioRepository.getVisualDependencyGraph(runId, owner)?.graph
            if (!batch || !graph) return
            for (const [refId, item] of Object.entries(batch.items)) {
              const key = `${runId}:${refId}`
              if (
                item.pipelineStage === 'saved_in_atlas' &&
                graph.nodes[refId]?.currentLocalPath &&
                !qcFinishedKeys.has(key)
              ) {
                uiSavedBeforeQcKeys.add(key)
              }
            }
          },
        },
      })

      const prods = [
        seedProductionForReferences({
          rootDir: path.join(tempRoot, `m${maxConcurrency}`),
          owner,
          label: `ProdA-${maxConcurrency}`,
          flowProjectId: `flow-ref-A-${maxConcurrency}`,
          referenceImageModel: 'Nano Banana 2.1',
          refIds: ['ref-cenario-principal', 'ref-microfone', 'ref-cenario-persp-1'],
        }),
        seedProductionForReferences({
          rootDir: path.join(tempRoot, `m${maxConcurrency}`),
          owner,
          label: `ProdB-${maxConcurrency}`,
          flowProjectId: `flow-ref-B-${maxConcurrency}`,
          referenceImageModel: 'Nano Banana Pro',
          refIds: ['ref-cenario-principal', 'ref-microfone', 'ref-cenario-persp-1'],
        }),
        seedProductionForReferences({
          rootDir: path.join(tempRoot, `m${maxConcurrency}`),
          owner,
          label: `ProdC-${maxConcurrency}`,
          flowProjectId: `flow-ref-C-${maxConcurrency}`,
          referenceImageModel: 'Nano Banana 2.1',
          refIds: ['ref-cenario-principal', 'ref-microfone', 'ref-cenario-persp-1'],
        }),
      ]

      const t0 = Date.now()
      await Promise.all(
        prods.map((p) => orchestrator.startReferenceBatch(p.runId, owner, { approvalMode: 'autonomous' })),
      )
      await waitForCondition(
        () => prods.every((p) => aiStudioRepository.getLatestReferenceBatchByRun(p.runId, owner)?.status === 'completed'),
        20_000,
      )
      const elapsedMs = Date.now() - t0

      // Zero duplicações: exatamente 9 submissões para 9 referências (3 produções x 3 refs)
      expect(mock.submittedRequests).toHaveLength(9)

      // Modelos escolhidos pelo usuário estritamente respeitados por produção
      const byProj = new Map<string, string[]>()
      for (const s of mock.submittedRequests) {
        const pid = s.req.flowProjectId!
        const arr = byProj.get(pid) ?? []
        arr.push(s.req.settings?.imageModel ?? '')
        byProj.set(pid, arr)
      }
      expect(byProj.get(prods[0]!.flowProjectId)!.every((m) => m === 'Nano Banana 2.1')).toBe(true)
      expect(byProj.get(prods[1]!.flowProjectId)!.every((m) => m === 'Nano Banana Pro')).toBe(true)
      expect(byProj.get(prods[2]!.flowProjectId)!.every((m) => m === 'Nano Banana 2.1')).toBe(true)

      // Dependência estritamente respeitada: ref-cenario-persp-1 só inicia após ref-cenario-principal aprovada
      for (const p of prods) {
        const mainApprovedAt = qcApprovedAtByKey.get(`${p.runId}:ref-cenario-principal`)!
        const perspSubmit = mock.submittedRequests.find(
          (s) => s.req.flowProjectId === p.flowProjectId && s.req.prompt.includes('ref-cenario-persp-1'),
        )!
        expect(perspSubmit.atMs).toBeGreaterThanOrEqual(mainApprovedAt)
      }

      // Exibição imediata na UI após importação (antes de terminar o QC)
      expect(uiSavedBeforeQcKeys.size).toBeGreaterThanOrEqual(6)

      return mock.computeMetrics(elapsedMs, qcDurations, governor, qcOverlappedWithGeneration, `refs_cap_${maxConcurrency}`)
    }

    const serial = await runScenario(1)
    const parallel = await runScenario(3)

    console.info('[BENCHMARK_REFERENCIAS_VISUAIS]', JSON.stringify({ serial, parallel }))

    expect(serial.peakSimultaneousGenerations).toBe(1)
    expect(parallel.peakSimultaneousGenerations).toBe(3)
    expect(parallel.generationOverlappedWithDownload).toBe(true)
    expect(parallel.qcOverlappedWithGeneration).toBe(true)
    expect(parallel.imagesPerHour).toBeGreaterThan(serial.imagesPerHour * 1.5)
    expect(parallel.elapsedMs).toBeLessThan(serial.elapsedMs)
  }, 30_000)

  it('Referências Visuais: falha de download NÃO regenera imagem (preserva job remoto) e selftest 409 multi-raia não derruba capacidade', async () => {
    let failCountRemaining = 3 // Força falha nas 3 tentativas internas do download de fp-conc-1 (dispara recuperação no lote)
    const mock = createTimedMockFlowProvider({
      maxConcurrency: 3,
      genMs: 40,
      providerDownloadMs: 25,
      atlasDownloadMs: 10,
      selftestThrowsBusy: () => true, // Simula raia aberta de outra produção causando 409 job_running no /selftest
      failDownloadAttemptsForJob: (jobId) => {
        if (jobId === 'fp-conc-1' && failCountRemaining > 0) {
          failCountRemaining -= 1
          return 'ECONNRESET simulated download drop'
        }
        return null
      },
    })

    const flowRefService = new FlowReferenceGenerationService({
      provider: mock.provider as never,
      pollIntervalMs: 10,
      maxPollTimeoutMs: 5_000,
      verifyDomSelectorsOnStart: true, // Ativa selftest para validar deferral multi-raia!
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
    })
    const governor = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 3,
      initialCapacity: 3,
    })
    const approveQc: ReferenceVisualQcEvaluator = {
      async evaluateReferenceImage(inp) {
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            inspectedVersion: inp.node.currentVersion,
            inspectedSha256: inp.generatedSha256,
            decision: 'approved',
            overallScore: 94,
            summary: 'OK',
            rejectionReasons: [],
            checkedCriteria: [],
            inspectedBy: 'antigravity_multimodal_qc',
            attemptNumber: inp.attemptNumber,
          },
          correctedPrompt: null,
        }
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowRefService }),
      visualQcService: approveQc,
      flowGovernor: governor,
      flowModelsProbeProvider: mock.provider,
      referenceBatchInfraRetry: { baseDelayMs: 30, maxDelayMs: 100, maxRetriesPerItem: 4 },
    })

    const prodA = seedProductionForReferences({
      rootDir: path.join(tempRoot, 'dl-recovery'),
      owner,
      label: 'RecoverA',
      flowProjectId: 'flow-rec-A',
      referenceImageModel: 'Nano Banana 2.1',
      refIds: ['ref-cenario-principal', 'ref-microfone'],
    })
    const prodB = seedProductionForReferences({
      rootDir: path.join(tempRoot, 'dl-recovery'),
      owner,
      label: 'RecoverB',
      flowProjectId: 'flow-rec-B',
      referenceImageModel: 'Nano Banana Pro',
      refIds: ['ref-cenario-principal'],
    })

    await Promise.all([
      orchestrator.startReferenceBatch(prodA.runId, owner, { approvalMode: 'autonomous' }),
      orchestrator.startReferenceBatch(prodB.runId, owner, { approvalMode: 'autonomous' }),
    ])

    await waitForCondition(
      () =>
        aiStudioRepository.getLatestReferenceBatchByRun(prodA.runId, owner)?.status === 'completed' &&
        aiStudioRepository.getLatestReferenceBatchByRun(prodB.runId, owner)?.status === 'completed',
      15_000,
    )

    // Exatamente 3 submissões para 3 referências: falha de download re-baixou SEM regenerar!
    expect(mock.submittedRequests).toHaveLength(3)
    // Selftest 409 em modo multi-raia (maxConcurrency=3) não derrubou capacidade nem gerou transient failure
    expect(governor.getCapacity()).toBe(3)
    expect(governor.getSnapshot().metrics.transientFailures).toBe(0)
    // Job remoto original preservado no item recuperado
    const batchA = aiStudioRepository.getLatestReferenceBatchByRun(prodA.runId, owner)!
    const batchB = aiStudioRepository.getLatestReferenceBatchByRun(prodB.runId, owner)!
    const allProviderJobIds = [
      ...Object.values(batchA.items).map((i) => i.providerJobId),
      ...Object.values(batchB.items).map((i) => i.providerJobId),
    ]
    expect(allProviderJobIds).toContain('fp-conc-1')
  }, 20_000)

  it('Frames de Cenas (3 produções): compara serial (1 vaga) vs paralelo (3 vagas + 3 filas separadas), valida UI honesta e modelos escolhidos', async () => {
    const runScenario = async (maxConcurrency: 1 | 3) => {
      resetFlowPreflightCacheForTests()
      const mock = createTimedMockFlowProvider({
        maxConcurrency,
        genMs: 510,
        providerDownloadMs: 180,
        atlasDownloadMs: 30,
      })

      const flowSceneService = new FlowSceneAndBrollService({
        provider: mock.provider as never,
        pollIntervalMs: 12,
        verifyDomSelectorsOnStart: false,
        serviceManager: {
          isHealthy: async () => true,
          ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
        } as never,
      })
      const governor = new FlowDispatchGovernor({
        minCapacity: 1,
        maxCapacity: maxConcurrency,
        initialCapacity: maxConcurrency,
      })

      const qcDurations: number[] = []
      let qcOverlappedWithGeneration = false
      const uiSavedBeforeQcKeys = new Set<string>()
      const qcFinishedKeys = new Set<string>()
      let maxReportedActiveImagesSingleBatch = 0

      const qcService: SceneFrameVisualQcEvaluator = {
        async evaluateSceneFrameImage(inp) {
          const t0 = Date.now()
          if (mock.getCurrentActiveGenerations() > 0) qcOverlappedWithGeneration = true
          await new Promise((r) => setTimeout(r, 220))
          qcDurations.push(Date.now() - t0)
          qcFinishedKeys.add(`${inp.runId}:${inp.sceneNumber}`)
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              sceneId: inp.sceneId,
              sceneNumber: inp.sceneNumber,
              sceneCategory: inp.sceneCategory,
              inspectedVersion: inp.version,
              inspectedSha256: inp.generatedSha256,
              decision: 'approved',
              overallScore: 95,
              artistDecharacterized: false,
              blocksLtx25: false,
              summary: 'Frame aprovado',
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

      const orchestrator = new AiStudioProductionOrchestrator({
        executor: new AtlasToolsExecutor({ flowSceneService }),
        sceneFrameQcService: qcService,
        flowGovernor: governor,
        flowModelsProbeProvider: mock.provider,
        sceneFrameInterSceneDelayMs: 0,
        callbacks: {
          onRunUpdated: ({ runId }) => {
            const batch = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, owner)
            if (!batch) return
            const activeCount = batch.queues?.images?.activeSceneIds?.length ?? 0
            if (activeCount > maxReportedActiveImagesSingleBatch) {
              maxReportedActiveImagesSingleBatch = activeCount
            }
            for (const [sn, item] of Object.entries(batch.items)) {
              const key = `${runId}:${sn}`
              if (item.framePipelineStage === 'saved_in_atlas' && item.latestAssetId && !qcFinishedKeys.has(key)) {
                uiSavedBeforeQcKeys.add(key)
              }
            }
          },
        },
      })

      const prods = [
        seedProductionForScenes({
          rootDir: path.join(tempRoot, `frames-m${maxConcurrency}`),
          owner,
          label: `FrameA-${maxConcurrency}`,
          flowProjectId: `flow-frame-A-${maxConcurrency}`,
          sceneImageModel: 'Nano Banana 2.1',
          sceneCount: 3,
        }),
        seedProductionForScenes({
          rootDir: path.join(tempRoot, `frames-m${maxConcurrency}`),
          owner,
          label: `FrameB-${maxConcurrency}`,
          flowProjectId: `flow-frame-B-${maxConcurrency}`,
          sceneImageModel: 'Nano Banana Pro',
          sceneCount: 3,
        }),
        seedProductionForScenes({
          rootDir: path.join(tempRoot, `frames-m${maxConcurrency}`),
          owner,
          label: `FrameC-${maxConcurrency}`,
          flowProjectId: `flow-frame-C-${maxConcurrency}`,
          sceneImageModel: 'Nano Banana 2.1',
          sceneCount: 3,
        }),
      ]

      const t0 = Date.now()
      await Promise.all(
        prods.map((p) =>
          orchestrator.startSceneFrameBatch(p.runId, owner, { approvalMode: 'autonomous', autoChainBrollVideos: false }),
        ),
      )
      await waitForCondition(
        () => prods.every((p) => aiStudioRepository.getLatestSceneFrameBatchByRun(p.runId, owner)?.status === 'completed'),
        20_000,
      )
      const elapsedMs = Date.now() - t0

      // Zero duplicações: exatamente 9 frames gerados
      expect(mock.submittedRequests).toHaveLength(9)

      // UI honesta: dentro de um mesmo projeto Flow (`local_http`), a UI nunca simula 3 frames gerando ao mesmo tempo
      // enquanto o governador enfileira por `projectLane` (máx 1 ativo gerando por projeto Flow simultaneamente).
      expect(maxReportedActiveImagesSingleBatch).toBeLessThanOrEqual(1)

      // Modelos escolhidos pelo usuário respeitados por produção
      const byProj = new Map<string, string[]>()
      for (const s of mock.submittedRequests) {
        const pid = s.req.flowProjectId!
        const arr = byProj.get(pid) ?? []
        arr.push(s.req.settings?.imageModel ?? '')
        byProj.set(pid, arr)
      }
      expect(byProj.get(prods[0]!.flowProjectId)!.every((m) => m === 'Nano Banana 2.1')).toBe(true)
      expect(byProj.get(prods[1]!.flowProjectId)!.every((m) => m === 'Nano Banana Pro')).toBe(true)
      expect(byProj.get(prods[2]!.flowProjectId)!.every((m) => m === 'Nano Banana 2.1')).toBe(true)

      // Exibição imediata após importação antes do QC concluir
      expect(uiSavedBeforeQcKeys.size).toBeGreaterThanOrEqual(6)

      return mock.computeMetrics(elapsedMs, qcDurations, governor, qcOverlappedWithGeneration, `frames_cap_${maxConcurrency}`)
    }

    const serial = await runScenario(1)
    const parallel = await runScenario(3)

    console.info('[BENCHMARK_FRAMES_CENAS]', JSON.stringify({ serial, parallel }))

    expect(serial.peakSimultaneousGenerations).toBe(1)
    expect(parallel.peakSimultaneousGenerations).toBe(3)
    expect(parallel.generationOverlappedWithDownload).toBe(true)
    expect(parallel.qcOverlappedWithGeneration).toBe(true)
    expect(parallel.imagesPerHour).toBeGreaterThan(serial.imagesPerHour * 1.5)
    expect(parallel.elapsedMs).toBeLessThan(serial.elapsedMs)
  }, 30_000)

  it('Frames de Cenas: lote iniciado com o FlowPilot ainda indisponível relê a capacidade e não fica preso em 1 raia', async () => {
    const runScenario = async (refreshIntervalMs: number) => {
      resetFlowPreflightCacheForTests()
      const mock = createTimedMockFlowProvider({
        maxConcurrency: 3,
        sameProjectImageConcurrency: 3,
        genMs: 400,
        providerDownloadMs: 60,
        atlasDownloadMs: 20,
      })
      const flowSceneService = new FlowSceneAndBrollService({
        provider: mock.provider as never,
        pollIntervalMs: 12,
        verifyDomSelectorsOnStart: false,
        serviceManager: {
          isHealthy: async () => true,
          ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
        } as never,
      })
      // A sondagem feita no início do lote não encontra o FlowPilot (ainda subindo): antes da correção o lote
      // assumia 1 raia até o fim da produção.
      vi.spyOn(flowSceneService, 'getProviderCapabilitiesSnapshot').mockResolvedValueOnce(null)
      const governor = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 3, initialCapacity: 3 })
      const qcService: SceneFrameVisualQcEvaluator = {
        async evaluateSceneFrameImage(inp) {
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              sceneId: inp.sceneId,
              sceneNumber: inp.sceneNumber,
              sceneCategory: inp.sceneCategory,
              inspectedVersion: inp.version,
              inspectedSha256: inp.generatedSha256,
              decision: 'approved',
              overallScore: 95,
              artistDecharacterized: false,
              blocksLtx25: false,
              summary: 'Frame aprovado',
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
      const orchestrator = new AiStudioProductionOrchestrator({
        executor: new AtlasToolsExecutor({ flowSceneService }),
        sceneFrameQcService: qcService,
        flowGovernor: governor,
        flowModelsProbeProvider: mock.provider,
        sceneFrameInterSceneDelayMs: 0,
        sceneFrameProviderCapacityRefreshIntervalMs: refreshIntervalMs,
      })
      const prod = seedProductionForScenes({
        rootDir: path.join(tempRoot, `cap-refresh-${refreshIntervalMs}`),
        owner,
        label: `CapRefresh-${refreshIntervalMs}`,
        flowProjectId: `flow-cap-refresh-${refreshIntervalMs}`,
        sceneImageModel: 'Nano Banana 2.1',
        sceneCount: 6,
      })
      await orchestrator.startSceneFrameBatch(prod.runId, owner, { approvalMode: 'autonomous', autoChainBrollVideos: false })
      await waitForCondition(
        () => aiStudioRepository.getLatestSceneFrameBatchByRun(prod.runId, owner)?.status === 'completed',
        20_000,
      )
      const batch = aiStudioRepository.getLatestSceneFrameBatchByRun(prod.runId, owner)!
      expect(mock.submittedRequests).toHaveLength(6)
      return { peak: mock.peakSimultaneousGenerations(), finalCap: batch.providerMaxConcurrency }
    }

    // Releitura praticamente desligada (1 h): reproduz o comportamento antigo, preso em 1 raia.
    const frozen = await runScenario(3_600_000)
    expect(frozen.peak).toBe(1)
    expect(frozen.finalCap).toBe(1)

    // Releitura ativa: o lote descobre as 3 raias reais e passa a gerar em paralelo.
    const refreshed = await runScenario(30)
    expect(refreshed.finalCap).toBe(3)
    expect(refreshed.peak).toBeGreaterThan(1)
  }, 45_000)

  it('Frames de Cenas: falha transitória de download não regenera e rate limit 429 reduz capacidade e recupera até 3', async () => {
    let rateLimitInjected = false
    let downloadFailsRemaining = 2
    const mock = createTimedMockFlowProvider({
      maxConcurrency: 3,
      genMs: 45,
      providerDownloadMs: 25,
      atlasDownloadMs: 10,
      failSubmitOnce: (attempt) => {
        if (attempt === 2 && !rateLimitInjected) {
          rateLimitInjected = true
          return 'HTTP 429 Too Many Requests — rate limit temporário do Google Flow'
        }
        return null
      },
      failDownloadAttemptsForJob: (jobId) => {
        if (jobId === 'fp-conc-1' && downloadFailsRemaining > 0) {
          downloadFailsRemaining -= 1
          return 'socket hang up during frame download'
        }
        return null
      },
    })

    const flowSceneService = new FlowSceneAndBrollService({
      provider: mock.provider as never,
      pollIntervalMs: 10,
      verifyDomSelectorsOnStart: false,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      } as never,
    })

    const governor = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 3,
      initialCapacity: 3,
      successesToGrow: 2,
      cooldownMsByCategory: { rate_limit: 40 },
    })

    let sawReducedCapacity = false
    const origAcquire = governor.acquire.bind(governor)
    governor.acquire = (req) => {
      if (governor.getCapacity() === 1) sawReducedCapacity = true
      return origAcquire(req).then((lease) => {
        if (governor.getCapacity() === 1) sawReducedCapacity = true
        const origRelease = lease.release.bind(lease)
        lease.release = (outcome) => {
          origRelease(outcome)
          if (governor.getCapacity() === 1) sawReducedCapacity = true
        }
        return lease
      })
    }

    const qcService: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(inp) {
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            sceneId: inp.sceneId,
            sceneNumber: inp.sceneNumber,
            sceneCategory: inp.sceneCategory,
            inspectedVersion: inp.version,
            inspectedSha256: inp.generatedSha256,
            decision: 'approved',
            overallScore: 96,
            artistDecharacterized: false,
            blocksLtx25: false,
            summary: 'Aprovado',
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

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowSceneService }),
      sceneFrameQcService: qcService,
      flowGovernor: governor,
      flowModelsProbeProvider: mock.provider,
      sceneFrameInterSceneDelayMs: 0,
      sceneFrameRateLimitBaseBackoffMs: 25,
    })

    const prods = [
      seedProductionForScenes({
        rootDir: path.join(tempRoot, 'adaptive-frames'),
        owner,
        label: 'AdaptA',
        flowProjectId: 'flow-adapt-A',
        sceneImageModel: 'Nano Banana 2.1',
        sceneCount: 3,
      }),
      seedProductionForScenes({
        rootDir: path.join(tempRoot, 'adaptive-frames'),
        owner,
        label: 'AdaptB',
        flowProjectId: 'flow-adapt-B',
        sceneImageModel: 'Nano Banana 2.1',
        sceneCount: 3,
      }),
      seedProductionForScenes({
        rootDir: path.join(tempRoot, 'adaptive-frames'),
        owner,
        label: 'AdaptC',
        flowProjectId: 'flow-adapt-C',
        sceneImageModel: 'Nano Banana 2.1',
        sceneCount: 3,
      }),
    ]

    await Promise.all(
      prods.map((p) =>
        orchestrator.startSceneFrameBatch(p.runId, owner, { approvalMode: 'autonomous', autoChainBrollVideos: false }),
      ),
    )

    await waitForCondition(
      () => prods.every((p) => aiStudioRepository.getLatestSceneFrameBatchByRun(p.runId, owner)?.status === 'completed'),
      20_000,
    )

    // Exatamente 9 gerações aceitas (nenhuma regeneração causada pelas 2 falhas de download de fp-conc-1!)
    expect(mock.submittedRequests).toHaveLength(9)
    expect(mock.downloadAttemptsByJob.get('fp-conc-1')).toBe(3)
    // Concorrência reduziu para 1 sob 429 e recuperou automaticamente de volta para 3 após sucessos estáveis
    expect(sawReducedCapacity).toBe(true)
    expect(governor.getSnapshot().metrics.transientFailures).toBeGreaterThanOrEqual(1)
    expect(governor.getCapacity()).toBe(3)
  }, 25_000)

  it('Reservas incertas de flow_generate_image (0 créd.) não bloqueiam referências, frames de cena nem geração manual e não interferem entre alvos', async () => {
    const mock = createTimedMockFlowProvider({
      maxConcurrency: 3,
      genMs: 40,
      providerDownloadMs: 15,
      atlasDownloadMs: 10,
    })
    const governor = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 3, initialCapacity: 3 })
    const flowRefService = new FlowReferenceGenerationService({
      provider: mock.provider as never,
      pollIntervalMs: 10,
      maxPollTimeoutMs: 10_000,
      verifyDomSelectorsOnStart: false,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
    })
    const flowSceneService = new FlowSceneAndBrollService({
      provider: mock.provider as never,
      pollIntervalMs: 10,
      maxPollTimeoutMs: 10_000,
      verifyDomSelectorsOnStart: false,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
    })
    const executor = new AtlasToolsExecutor({ flowRefService, flowSceneService })

    // 1. Seed produção de referências + 2 reservas órfãs de flow_generate_image em uncertain_needs_reconciliation (sem providerJobId)
    const refProd = seedProductionForReferences({
      rootDir: path.join(tempRoot, 'unblocked-refs'),
      owner,
      label: 'NoBlockRefs',
      flowProjectId: 'flow-noblock-refs',
      referenceImageModel: 'Nano Banana 2.1',
      refIds: ['ref-look-1', 'ref-look-2', 'ref-look-3'],
    })
    const refAnchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: owner,
      projectId: refProd.projectId,
      runId: refProd.runId,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: refProd.projectId,
      runId: refProd.runId,
      approvalId: refAnchor.id,
      requestId: 'stale-ref-uncertain-1',
      toolName: 'flow_generate_image',
      referenceId: 'ref-look-1',
      sceneNumber: null,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      generatedImagesCount: 1,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: null,
      errorCode: 'SUBMIT_TRANSPORT_TIMEOUT',
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: refProd.projectId,
      runId: refProd.runId,
      approvalId: refAnchor.id,
      requestId: 'stale-scene-uncertain-2',
      toolName: 'flow_generate_image',
      referenceId: null,
      sceneNumber: 1,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      generatedImagesCount: 1,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: null,
      errorCode: 'SUBMIT_TRANSPORT_TIMEOUT',
    })

    // Verifica que findBlockingUncertainJob não cruza referência com cena nem cena com referência
    expect(
      aiStudioRepository.findBlockingUncertainJob({
        runId: refProd.runId,
        toolName: 'flow_generate_image',
        referenceId: 'ref-look-2',
      }),
    ).toBeNull()
    expect(
      aiStudioRepository.findBlockingUncertainJob({
        runId: refProd.runId,
        toolName: 'flow_generate_image',
        sceneNumber: 2,
      }),
    ).toBeNull()

    // consumptionSummary não conta flow_generate_image em uncertainJobsCount
    const refSummaryBefore = aiStudioRepository.getRunConsumptionSummary(refProd.runId)
    expect(refSummaryBefore.uncertainJobsCount).toBe(0)

    const refOrchestrator = new AiStudioProductionOrchestrator({
      executor,
      flowModelsProbeProvider: mock.provider as never,
      flowGovernor: governor,
      visualQcService: {
        async evaluateReferenceImage(inp) {
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              inspectedVersion: inp.node.currentVersion,
              inspectedSha256: inp.generatedSha256,
              decision: 'approved',
              overallScore: 95,
              summary: 'OK',
              rejectionReasons: [],
              checkedCriteria: [],
              inspectedBy: 'antigravity_multimodal_qc',
              attemptNumber: inp.attemptNumber,
            },
            correctedPrompt: null,
          }
        },
      },
    })

    await refOrchestrator.startReferenceBatch(refProd.runId, owner, { approvalMode: 'autonomous' })
    await waitForCondition(
      () => aiStudioRepository.getLatestReferenceBatchByRun(refProd.runId, owner)?.status === 'completed',
      15_000,
    )
    expect(aiStudioRepository.getLatestReferenceBatchByRun(refProd.runId, owner)?.approvedCount).toBe(3)
    expect(aiStudioRepository.getCostLedgerByRequestId('stale-ref-uncertain-1')?.status).toBe('released')

    // 2. Seed produção de frames de cena com reserva órfã de flow_generate_image sem providerJobId
    const sceneProd = seedProductionForScenes({
      rootDir: path.join(tempRoot, 'unblocked-scenes'),
      owner,
      label: 'NoBlockScenes',
      flowProjectId: 'flow-noblock-scenes',
      sceneImageModel: 'Nano Banana 2.1',
      sceneCount: 2,
    })
    const sceneAnchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: owner,
      projectId: sceneProd.projectId,
      runId: sceneProd.runId,
    })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: sceneProd.projectId,
      runId: sceneProd.runId,
      approvalId: sceneAnchor.id,
      requestId: 'stale-frame-uncertain-1',
      toolName: 'flow_generate_image',
      sceneNumber: 1,
      referenceId: null,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      generatedImagesCount: 1,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: null,
      errorCode: 'SUBMIT_TRANSPORT_TIMEOUT',
    })

    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      flowModelsProbeProvider: mock.provider as never,
      flowGovernor: governor,
      sceneFrameQcService: {
        async evaluateSceneFrameImage(inp) {
          return {
            report: {
              inspectedAt: new Date().toISOString(),
              sceneId: inp.sceneId,
              sceneNumber: inp.sceneNumber,
              sceneCategory: inp.sceneCategory,
              inspectedVersion: inp.version,
              inspectedSha256: inp.generatedSha256,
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
      },
      sceneFrameInterSceneDelayMs: 0,
    })

    // reconcileStaleGeneratingRun não força failed por causa de flow_generate_image incerto
    aiStudioRepository.updateRunStatus(sceneProd.runId, {
      status: 'producing',
      productionState: 'generating_references',
      lastCheckpointStep: 'executing_reference_image',
      errorMessage: null,
    })
    const snapRecovered = orchestrator.getWorkspaceSnapshot(sceneProd.runId, owner)
    expect(snapRecovered.run.productionState).not.toBe('failed')
    expect(snapRecovered.consumptionSummary?.uncertainJobsCount).toBe(0)

    await orchestrator.startSceneFrameBatch(sceneProd.runId, owner, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
    })
    await waitForCondition(
      () => aiStudioRepository.getLatestSceneFrameBatchByRun(sceneProd.runId, owner)?.status === 'completed',
      15_000,
    )
    expect(aiStudioRepository.getLatestSceneFrameBatchByRun(sceneProd.runId, owner)?.approvedCount).toBe(2)
    expect(aiStudioRepository.getCostLedgerByRequestId('stale-frame-uncertain-1')?.status).toBe('released')

    // 3. Geração manual (`enqueueManualGeneration`) também não lança erro por reserva incerta de flow_generate_image
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: sceneProd.projectId,
      runId: sceneProd.runId,
      approvalId: sceneAnchor.id,
      requestId: 'stale-manual-frame-uncertain',
      toolName: 'flow_generate_image',
      sceneNumber: 2,
      referenceId: null,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      generatedImagesCount: 1,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: null,
    })
    const manualRes = await orchestrator.enqueueGeneration(sceneProd.runId, owner, {
      kind: 'scene_frame',
      sceneNumber: 2,
      mockMode: true,
    })
    expect(manualRes.requestId).toBeTruthy()
    expect(aiStudioRepository.getCostLedgerByRequestId('stale-manual-frame-uncertain')?.status).toBe('released')
    await waitForCondition(() => {
      const snap = orchestrator.getWorkspaceSnapshot(sceneProd.runId, owner)
      const job = snap.asyncJobs.find((j) => j.jobId === manualRes.queuedTaskId)
      return Boolean(job && (job.status === 'completed' || job.status === 'failed'))
    }, 5_000)
  }, 25_000)

  it('Frames de Cenas na MESMA produção: gera 5 frames simultâneos com fila rolante (terminou 1, entra o próximo), 8/8 aprovados sem duplicação', async () => {
    const owner = 'owner-same-project-5x'
    const prod = seedProductionForScenes({
      rootDir: tempRoot,
      owner,
      label: 'SingleProd5x',
      flowProjectId: 'flow-proj-single-5x',
      sceneImageModel: 'Nano Banana 2.1',
      sceneCount: 8,
    })

    const mock = createTimedMockFlowProvider({
      maxConcurrency: 5,
      sameProjectImageConcurrency: 5,
      genMs: 400,
      providerDownloadMs: 120,
      atlasDownloadMs: 20,
    })
    const governor = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 5,
      initialCapacity: 1,
      successesToGrow: 2,
    })
    const flowRef = new FlowReferenceGenerationService({
      provider: mock.provider as unknown as FlowPilotHttpProvider,
      serviceManager: { ensureStarted: async () => ({ started: true, alreadyRunning: true, installDir: null, logPath: null }), isHealthy: async () => true, stopService: async () => ({ stopped: true, wasRunning: false }) },
      pollIntervalMs: 12,
      verifyDomSelectorsOnStart: false,
    })
    const flowScene = new FlowSceneAndBrollService({
      provider: mock.provider as unknown as FlowPilotHttpProvider,
      serviceManager: { ensureStarted: async () => ({ started: true, alreadyRunning: true, installDir: null, logPath: null }), isHealthy: async () => true, stopService: async () => ({ stopped: true, wasRunning: false }) },
      pollIntervalMs: 12,
      verifyDomSelectorsOnStart: false,
    })
    const executor = new AtlasToolsExecutor({ flowReferenceService: flowRef, flowSceneService: flowScene })
    const qcEvaluated = new Set<number>()
    const qcService: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(inp) {
        qcEvaluated.add(inp.sceneNumber)
        await new Promise((r) => setTimeout(r, 15))
        return {
          report: {
            inspectedAt: new Date().toISOString(),
            sceneId: inp.sceneId,
            sceneNumber: inp.sceneNumber,
            sceneCategory: inp.sceneCategory,
            inspectedVersion: inp.version,
            inspectedSha256: inp.generatedSha256,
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
    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      flowGovernor: governor,
      flowModelsProbeProvider: mock.provider,
      sceneFrameQcService: qcService,
      sceneFrameInterSceneDelayMs: 0,
    })

    await orchestrator.startSceneFrameBatch(prod.runId, owner, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
    })
    await waitForCondition(
      () => aiStudioRepository.getLatestSceneFrameBatchByRun(prod.runId, owner)?.status === 'completed',
      20_000,
    )

    const finalBatch = aiStudioRepository.getLatestSceneFrameBatchByRun(prod.runId, owner)!
    expect(finalBatch.approvedCount).toBe(8)
    expect(mock.submittedRequests).toHaveLength(8)
    expect(qcEvaluated.size).toBe(8)
    // Prova real de 5 frames gerando ao mesmo tempo DENTRO da mesma produção com fila rolante!
    const metrics = mock.computeMetrics(1, [15], governor, false, 'single_prod_5x')
    expect(metrics.peakSimultaneousGenerations).toBe(5)
    expect(governor.getSnapshot().metrics.peakInFlightImage).toBe(5)
    expect(governor.getSameProjectImageCapacity()).toBe(5)
    expect(metrics.generationOverlappedWithDownload).toBe(true)
  }, 25_000)

  it('upgradeApprovedSceneFrameTo4k: eleva frame aprovado para 4K em segundo plano preservando aprovação e nunca corrompendo em erro', async () => {
    const owner = 'owner-4k-upgrade'
    const prod = seedProductionForScenes({
      rootDir: tempRoot,
      owner,
      label: 'Upgrade4K',
      flowProjectId: 'flow-proj-4k',
      sceneImageModel: 'Nano Banana 2.1',
      sceneCount: 1,
    })
    const makeRealValidPng = (w: number, h: number, fillByte: number) => {
      const crcTable = new Uint32Array(256)
      for (let i = 0; i < 256; i++) {
        let c = i
        for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
        crcTable[i] = c >>> 0
      }
      const crc32 = (buf: Buffer) => {
        let c = 0xffffffff
        for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
        return (c ^ 0xffffffff) >>> 0
      }
      const chunk = (type: string, data: Buffer) => {
        const tBuf = Buffer.from(type, 'ascii')
        const lenBuf = Buffer.alloc(4)
        lenBuf.writeUInt32BE(data.length, 0)
        const crcBuf = Buffer.alloc(4)
        crcBuf.writeUInt32BE(crc32(Buffer.concat([tBuf, data])), 0)
        return Buffer.concat([lenBuf, tBuf, data, crcBuf])
      }
      const ihdr = Buffer.alloc(13)
      ihdr.writeUInt32BE(w, 0)
      ihdr.writeUInt32BE(h, 4)
      ihdr[8] = 8
      ihdr[9] = 0 // grayscale 8-bit: compact & valid!
      const raw = Buffer.alloc(h * (1 + w), fillByte)
      for (let y = 0; y < h; y++) raw[y * (1 + w)] = 0 // filter byte = None
      const idat = zlib.deflateSync(raw)
      return Buffer.concat([
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
        chunk('IHDR', ihdr),
        chunk('IDAT', idat),
        chunk('IEND', Buffer.alloc(0)),
      ])
    }
    const baseFile = path.join(prod.folder, '06_Imagens', 'B01_frame_v1.png')
    fs.mkdirSync(path.dirname(baseFile), { recursive: true })
    const origBuf = makeRealValidPng(1376, 768, 0x20)
    fs.writeFileSync(baseFile, origBuf)
    const origSha = crypto.createHash('sha256').update(origBuf).digest('hex')
    const saved = aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: prod.projectId,
      runId: prod.runId,
      sceneNumber: 1,
      sceneId: 'B01',
      assetRole: 'frame_image',
      version: 1,
      localPath: baseFile,
      relativePath: '06_Imagens/B01_frame_v1.png',
      sha256: origSha,
      fileSize: origBuf.length,
      mimeType: 'image/png',
      width: 1376,
      height: 768,
      provider: 'flowpilot',
      modelUsed: 'Nano Banana 2.1',
      approvalStatus: 'approved',
      pilotQcAccepted: true,
    })

    // 1) Se o provedor falhar no download 4K, preserva 100% o frame original aprovado sem erro
    let shouldFail = true
    const fakeProvider = {
      id: 'flowpilot',
      kind: 'local_http',
      async downloadExistingMedia(_mediaId: string, _proj: string, destPath: string) {
        if (shouldFail) throw new Error('4k_temporarily_unavailable')
        const buf4k = makeRealValidPng(3840, 2160, 0x60)
        fs.writeFileSync(destPath, buf4k)
        return { filePath: destPath, mimeType: 'image/png', bytes: buf4k.length }
      },
    }
    const flowScene = new FlowSceneAndBrollService({
      provider: fakeProvider as unknown as FlowPilotHttpProvider,
      serviceManager: { ensureStarted: async () => ({ started: true, alreadyRunning: true, installDir: null, logPath: null }), isHealthy: async () => true, stopService: async () => ({ stopped: true, wasRunning: false }) },
    })

    const failRes = await flowScene.upgradeApprovedSceneFrameTo4k({
      ownerUserId: owner,
      projectId: prod.projectId,
      runId: prod.runId,
      assetId: saved.id,
      sceneId: 'B01',
      remoteMediaId: 'media-4k-1',
      flowProjectId: 'flow-proj-4k',
    })
    expect(failRes.upgraded).toBe(false)
    expect(aiStudioRepository.getSceneAsset(saved.id)?.width).toBe(1376)
    expect(aiStudioRepository.getSceneAsset(saved.id)?.approvalStatus).toBe('approved')

    // 2) Quando 4K está disponível, substitui atomicamente e atualiza dimensões + sha256 preservando aprovação
    shouldFail = false
    const okRes = await flowScene.upgradeApprovedSceneFrameTo4k({
      ownerUserId: owner,
      projectId: prod.projectId,
      runId: prod.runId,
      assetId: saved.id,
      sceneId: 'B01',
      remoteMediaId: 'media-4k-1',
      flowProjectId: 'flow-proj-4k',
    })
    expect(okRes.upgraded).toBe(true)
    expect(okRes.width).toBe(3840)
    expect(okRes.height).toBe(2160)
    const after = aiStudioRepository.getSceneAsset(saved.id)!
    expect(after.width).toBe(3840)
    expect(after.height).toBe(2160)
    expect(after.approvalStatus).toBe('approved')
    expect(after.sha256).not.toBe(origSha)
  })
})
