import crypto from 'node:crypto'
import fs from 'node:fs'
import type {
  AiStudioIpcStoryboardScene,
  BrollVideoBatchItemStatus,
  FlowAccountCapabilitiesSnapshot,
  ReferenceBatchApprovalMode,
  RemoteFlowJobReconciliationState,
  RemoteJobReconciliationSnapshot,
  SceneFrameBatchItemState,
  SceneFrameBatchLivePhase,
  SceneFrameBatchQueueName,
  SceneFrameBatchQueueState,
  SceneFrameBatchRecord,
  SceneFrameBatchScope,
  SceneFrameBatchWatchdogJob,
} from '../../../shared/aiStudio/ipcTypes'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '../../../shared/aiStudio/flowImageModels'
import {
  isLegacyArtificialFlowFinancialBlock,
  matchFlowModelOption,
} from '../../../shared/aiStudio/flowAccountCapabilities'
import { evaluateSceneFrameLtx25Eligibility } from '../../../shared/aiStudio/sceneFrameQcGate'
import { isImageFileDecodable } from './imageDecodability'
import {
  planIntelligentImageCorrection,
  type PriorSceneVersionEvidence,
} from '../../../shared/aiStudio/autonomousRecovery'
import {
  detectPerformanceContentInBroll,
  resolveStoryboardSceneCategory,
  type StoryboardSceneCategory,
} from '../../../shared/aiStudio/storyboardEngine'
import type { AiStudioCostLedgerEntry, AiStudioSceneAssetRecord } from '../../../shared/aiStudio/types'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { logger } from '../logging/logger'
import type { FlowProviderJobResult } from '../flow/video/FlowProvider'
import type { FlowProjectMediaInspection } from '../../../shared/flowVideo'
import { defaultAiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import type { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { withSerializedDbMutation } from './dbMutationSerializer'
import {
  isLowerPriorityVideoModel,
  resolveFlowImagePollTimeoutMs,
  resolveFlowVideoPollTimeoutMs,
  type ReconciledLedgerFlowJobOutcome,
  type SubmittedBrollVideoJobContext,
  type SubmittedSceneFrameJobContext,
  isValidVideoCreditBudget,
} from './FlowSceneAndBrollService'
import {
  isFlowTimeoutOrPostSubmitUncertainError,
  buildFlowProjectUrl,
  extractFlowProjectIdFromText,
} from './remoteFlowReconciliation'
import {
  decideSceneFrameRepairStrategy,
  type SceneFrameVisualQcEvaluator,
  type SurgicalEditTargetRefKind,
} from './ReferenceVisualQcService'
import { classifyFlowError } from '../flow/flowErrorTaxonomy'
import { sharedBackground4kUpgradeCoordinator } from '../flow/background4kUpgradeCoordinator'
import {
  FlowDispatchAbortedError,
  getSharedFlowDispatchGovernor,
  flowTargetKey,
  type FlowDispatchGovernor,
  type FlowDispatchLease,
} from '../flow/FlowDispatchGovernor'
import { mapProviderTimingsToStagePatch, sharedFlowStageTimings } from '../flow/flowStageTimings'
import {
  classifySceneImageRequirements,
  evaluateProductionStoryboardPhaseState,
  isSceneAuthorizedTextToVideo,
  type ProductionStoryboardPhaseState,
} from '../../../shared/aiStudio/storyboardPhaseMachine'

const DEFAULT_REMOTE_RECONCILIATION_INTERVAL_MS = 90_000
const MAX_PROCESSING_RECONCILIATION_ATTEMPTS = 24
const MAX_INDETERMINATE_RECONCILIATION_ATTEMPTS_WHEN_IDLE = 2

function safeDiskFileExists(localPath: string): boolean {
  try {
    return Boolean(localPath && fs.existsSync(localPath))
  } catch {
    return false
  }
}

function safeDiskFileSize(localPath: string, recordedSize: number): number {
  try {
    if (localPath && fs.existsSync(localPath)) {
      return fs.statSync(localPath).size
    }
  } catch {
    /* fallback to recorded size */
  }
  return recordedSize > 0 ? recordedSize : 0
}

export interface SceneFrameBatchCallbacks {
  onBatchUpdated?: (batch: SceneFrameBatchRecord) => void
  /** Disparado automaticamente quando a Barreira de Conclusão das Imagens desta produção é satisfeita (Fase 3 → Fase 4). */
  onImageBarrierSatisfied?: (
    runId: string,
    ownerUserId: string,
    phaseState: ProductionStoryboardPhaseState,
  ) => void
  /** Preparação local paralela de performance (corte WAV + validação LTX) durante a Fase de Imagens — SEM GPU / SEM despacho remoto. */
  preparePerformanceSceneLocally?: (input: {
    runId: string
    ownerUserId: string
    sceneNumber: number
    sceneId: string
  }) => Promise<{ preparedAudio?: boolean; note?: string } | void>
  ensureProjectWorkspaceFolder: (projectId: string, runId: string) => string
  syncOfficialSingerSheet: (
    runId: string,
    projectId: string,
    channelId: string | null,
    ownerUserId: string,
  ) => void
  isAnotherFlowImageFlowActive?: (runId: string) => boolean
  /** Exclusão mútua fina por cena: evita duplicar quando uma solicitação manual está atendendo esta cena. */
  isTargetClaimedExternally?: (runId: string, kind: 'image' | 'video', sceneNumber: number) => boolean
  refreshAccountCapabilitiesBeforeBatch?: () => Promise<FlowAccountCapabilitiesSnapshot | null>
  /** Delay entre submissões consecutivas ao Google Flow (ms) para respeitar rate limit real. */
  interSceneDelayMs?: number
  /** Habilita upgrade automático 4K em segundo plano em testes (em produção é sempre ativo por padrão). */
  enableAuto4kUpgrade?: boolean
  /** Backoff inicial (ms) para erros transitórios / rate limit 429 (sobrescrevível em testes). */
  rateLimitBaseBackoffMs?: number
  /** Intervalo de polling do Watchdog para jobs remotos (ms; sobrescrevível em testes). */
  watchdogPollIntervalMs?: number
  /** Intervalo de consulta periódica ao projeto Google Flow para reconciliação pós-timeout (ms; sobrescrevível em testes). */
  remoteReconciliationIntervalMs?: number
  /**
   * Intervalo (ms) para reler a capacidade real do FlowPilot durante o lote. Sem isso, um lote iniciado com o
   * FlowPilot ainda subindo/indisponível ficava preso em 1 raia até o fim da produção.
   */
  providerCapacityRefreshIntervalMs?: number
}

interface TrackedReconciliationTarget {
  requestId: string
  providerJobId: string
  jobId: string | null
  kind: 'frame_image' | 'broll_video'
  sceneNumber: number
  sceneId: string
  flowProjectId: string | null
  flowProjectUrl: string | null
  startFrameFileName: string | null
  model: string | null
  isLowerPriority: boolean
  submittedAt: string
  lastCheckedAt: string
  nextCheckAtMs: number
  attempts: number
  lastState: RemoteFlowJobReconciliationState
  summary: string
  supportsProjectInspection: boolean
  ledgerEntry: AiStudioCostLedgerEntry
}

interface TrackedWatchdogJob {
  providerJobId: string
  requestId: string
  jobId: string | null
  kind: 'frame_image' | 'broll_video'
  sceneNumber: number
  sceneId: string
  model: string | null
  isLowerPriority: boolean
  status: SceneFrameBatchWatchdogJob['status']
  submittedAt: string
  submittedAtMs: number
  lastCheckedAt: string | null
  timeoutMs: number
  recoveredFromUncertain: boolean
  stageLabel: string
  nextPollAtMs: number
  consecutivePollErrors: number
  frameContext?: SubmittedSceneFrameJobContext
  videoContext?: SubmittedBrollVideoJobContext
  ledgerEntry?: AiStudioCostLedgerEntry
  /** Slot do governador global multiprojeto (liberado assim que o job remoto termina, ANTES de download e QC). */
  generationFinished?: boolean
  /** Timestamp em ms do término da geração remota no Flow (antes do download do FlowPilot). */
  generationFinishedAtMs?: number
  dispatchLease?: FlowDispatchLease | null
}

type PendingDownloadTask =
  | {
    id: string
    kind: 'frame_image'
    sceneNumber: number
    sceneId: string
    providerJobId: string
    remoteJob: FlowProviderJobResult
    context: SubmittedSceneFrameJobContext
    attempts: number
  }
  | {
    id: string
    kind: 'broll_video'
    sceneNumber: number
    sceneId: string
    providerJobId: string
    remoteJob: FlowProviderJobResult
    context: SubmittedBrollVideoJobContext
    attempts: number
  }
  | {
    id: string
    kind: 'recovered_frame_image'
    sceneNumber: number
    sceneId: string
    providerJobId: string
    remoteJob: FlowProviderJobResult
    recoveredRemoteMediaId?: string | null
    flowProjectId?: string | null
    ledgerEntry: AiStudioCostLedgerEntry
    jobId: string | null
    attempts: number
  }
  | {
    id: string
    kind: 'recovered_broll_video'
    sceneNumber: number
    sceneId: string
    providerJobId: string
    remoteJob: FlowProviderJobResult
    recoveredRemoteMediaId?: string | null
    flowProjectId?: string | null
    ledgerEntry: AiStudioCostLedgerEntry
    jobId: string | null
    attempts: number
  }

interface MultiQueueRuntimeTelemetry {
  /** Cenas aguardando vaga real no governador global (na fila, ainda não submetidas — não simula geração ativa na UI). */
  waitingGovernorImageScenes: Set<number>
  submittingImageScenes: Set<number>
  submittingVideoScenes: Set<number>
  activeQcScenes: Set<number>
  watchdogJobs: Map<string, TrackedWatchdogJob>
  reconciliationTargets: Map<string, TrackedReconciliationTarget>
  reconciliationInProgress: boolean
  downloadQueue: PendingDownloadTask[]
  activeDownloads: Map<string, PendingDownloadTask>
  downloadFailedCount: number
  providerMaxConcurrency: number
  externalRemoteBusyCount: number
  ltxPrepActive: boolean
}

function asStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.map((v) => String(v ?? '').trim()).filter(Boolean)
}

function resolveSceneCode(scene: AiStudioIpcStoryboardScene, category: StoryboardSceneCategory): string {
  const fromAttr = typeof scene.attributes?.sceneId === 'string' ? scene.attributes.sceneId.trim() : ''
  if (fromAttr) return fromAttr
  const prefix =
    category === 'NARRATIVE_BROLL' ? 'B' : category === 'INSTRUMENTAL_PERFORMANCE' ? 'I' : 'V'
  return `${prefix}${String(scene.sceneNumber).padStart(2, '0')}`
}

function formatShortElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  const m = Math.floor(safe / 60)
  const s = safe % 60
  if (m <= 0) return `${s}s`
  return `${m}m ${String(s).padStart(2, '0')}s`
}

function getLatestFrameAssetMap(
  runId: string,
  ownerUserId: string,
): Map<number, AiStudioSceneAssetRecord> {
  const assets = aiStudioRepository
    .listSceneAssetsByRun(runId, ownerUserId)
    .filter((a) => a.assetRole === 'frame_image')
    .sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
  const byScene = new Map<number, AiStudioSceneAssetRecord[]>()
  for (const a of assets) {
    const arr = byScene.get(a.sceneNumber) ?? []
    arr.push(a)
    byScene.set(a.sceneNumber, arr)
  }
  const map = new Map<number, AiStudioSceneAssetRecord>()
  for (const [sceneNum, list] of byScene) {
    // Seção 3: verifica TODAS as versões existentes — se já existe uma versão aprovada e válida em disco
    // (ex.: I04 v1 aprovada antes de importação manual pendente v2), reaproveita sem gerar novamente!
    const validApproved = list.find((a) => isFrameApprovedAndValid(a))
    map.set(sceneNum, validApproved ?? list[0]!)
  }
  return map
}

function getLatestBrollVideoAssetMap(
  runId: string,
  ownerUserId: string,
): Map<number, AiStudioSceneAssetRecord> {
  const assets = aiStudioRepository
    .listSceneAssetsByRun(runId, ownerUserId)
    .filter((a) => a.assetRole === 'broll_video')
    .sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
  const map = new Map<number, AiStudioSceneAssetRecord>()
  for (const a of assets) {
    if (!map.has(a.sceneNumber)) {
      map.set(a.sceneNumber, a)
    }
  }
  return map
}

function isFrameApprovedAndValid(asset: AiStudioSceneAssetRecord | null | undefined): boolean {
  if (!asset || asset.approvalStatus !== 'approved') return false
  if (!asset.localPath || !fs.existsSync(asset.localPath)) return false
  if (!isImageFileDecodable(asset.localPath).decodable) return false
  return evaluateSceneFrameLtx25Eligibility(asset).allowed
}

function isFramePendingOnDisk(asset: AiStudioSceneAssetRecord | null | undefined): boolean {
  if (!asset || asset.approvalStatus !== 'pending') return false
  return Boolean(asset.localPath && fs.existsSync(asset.localPath))
}

function isBrollVideoCompletedOnDisk(asset: AiStudioSceneAssetRecord | null | undefined): boolean {
  if (!asset || asset.approvalStatus === 'rejected') return false
  return Boolean(asset.localPath && fs.existsSync(asset.localPath))
}

function isVideoDoneStatus(status?: BrollVideoBatchItemStatus): boolean {
  return status === 'completed' || status === 'skipped_already_completed'
}

function isFrameDoneStatus(status: SceneFrameBatchItemState['status']): boolean {
  return status === 'approved' || status === 'skipped_already_approved'
}

function buildSceneFramePromptRepair(
  originalPrompt: string,
  rejectionReasons: string[],
  correctedPromptFromQc?: string | null,
): string {
  const qcPrompt = correctedPromptFromQc?.trim() || ''
  if (qcPrompt.length >= 40) return qcPrompt

  const cleanReasons = rejectionReasons
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join('; ')
  if (!cleanReasons) return originalPrompt
  const base = originalPrompt.replace(/\s*CRITICAL FRAME QC CORRECTION:.*$/i, '').trim()
  return `${base} CRITICAL FRAME QC CORRECTION: strictly fix prior defects (${cleanReasons}); keep exact facial identity, hair, beard, non-mirrored tattoos from official CharacterSheet, Visual Bible wardrobe, official microphone/instruments and clean LipSync-safe framing.`
}

function pushActivity(
  batch: SceneFrameBatchRecord,
  entry: { sceneNumber: number | null; sceneId: string; phase: SceneFrameBatchLivePhase; message: string },
): void {
  const list = [...(batch.recentActivity ?? [])]
  list.unshift({
    atIso: new Date().toISOString(),
    ...entry,
  })
  batch.recentActivity = list.slice(0, 30)
}

function findNextQueuedScene(
  batch: SceneFrameBatchRecord,
  latestFrames: Map<number, AiStudioSceneAssetRecord>,
  latestVideos: Map<number, AiStudioSceneAssetRecord>,
  excludeSceneNumber?: number | null,
  imageBarrierSatisfied?: boolean,
): { sceneNumber: number; sceneId: string; kind: 'broll_video' | 'frame' } | null {
  const autoChain = batch.autoChainBrollVideos !== false

  // 1. Próxima cena pendente de frame (FASE 2 — Images First: todas as imagens obrigatórias concluem antes de vídeos)
  for (const sceneNum of batch.orderedSceneNumbers) {
    if (excludeSceneNumber != null && sceneNum === excludeSceneNumber) continue
    const item = batch.items[String(sceneNum)]
    if (!item) continue
    if (isFrameApprovedAndValid(latestFrames.get(sceneNum))) continue
    if (
      item.status === 'approved' ||
      item.status === 'skipped_already_approved' ||
      item.status === 'cancelled' ||
      item.status === 'rejected' ||
      item.status === 'failed' ||
      (batch.approvalMode === 'guided' && item.status === 'waiting_human_approval')
    ) {
      continue
    }
    return { sceneNumber: sceneNum, sceneId: item.sceneId, kind: 'frame' }
  }

  // 2. Próxima cena B-roll elegível SOMENTE após a Barreira de Conclusão das Imagens desta produção (FASE 4 — Videos Second)
  const barrierOpen =
    imageBarrierSatisfied !== undefined
      ? imageBarrierSatisfied
      : Boolean(batch.storyboardPhaseState?.barrier.satisfied)
  if (autoChain && barrierOpen) {
    for (const sceneNum of batch.orderedSceneNumbers) {
      if (excludeSceneNumber != null && sceneNum === excludeSceneNumber) continue
      const item = batch.items[String(sceneNum)]
      if (!item || item.category !== 'NARRATIVE_BROLL') continue
      if (isBrollVideoCompletedOnDisk(latestVideos.get(sceneNum))) continue
      if (item.videoStatus === 'ready_to_generate') {
        return { sceneNumber: sceneNum, sceneId: item.sceneId, kind: 'broll_video' }
      }
    }
  }
  return null
}

function serializeWatchdogJobs(
  watchdogJobs?: Map<string, TrackedWatchdogJob>,
): SceneFrameBatchWatchdogJob[] {
  if (!watchdogJobs || watchdogJobs.size === 0) return []
  const nowMs = Date.now()
  return [...watchdogJobs.values()].map((j) => ({
    providerJobId: j.providerJobId,
    requestId: j.requestId,
    jobId: j.jobId,
    kind: j.kind,
    sceneNumber: j.sceneNumber,
    sceneId: j.sceneId,
    model: j.model,
    isLowerPriority: j.isLowerPriority,
    status: j.status,
    submittedAt: j.submittedAt,
    lastCheckedAt: j.lastCheckedAt,
    timeoutMs: j.timeoutMs,
    elapsedSec: Math.max(0, Math.round((nowMs - j.submittedAtMs) / 1000)),
    recoveredFromUncertain: j.recoveredFromUncertain,
    stageLabel: j.stageLabel,
  }))
}

function serializeReconcilingJobs(
  targets?: Map<string, TrackedReconciliationTarget>,
): RemoteJobReconciliationSnapshot[] {
  if (!targets || targets.size === 0) return []
  return [...targets.values()].map((t) => ({
    state: t.lastState,
    kind: t.kind,
    sceneNumber: t.sceneNumber,
    sceneId: t.sceneId,
    providerJobId: t.providerJobId,
    requestId: t.requestId,
    flowProjectId: t.flowProjectId,
    flowProjectUrl: t.flowProjectUrl,
    remoteMediaId: null,
    startFrameFileName: t.startFrameFileName,
    lastCheckedAt: t.lastCheckedAt,
    nextCheckAt: Number.isFinite(t.nextCheckAtMs) ? new Date(t.nextCheckAtMs).toISOString() : null,
    attempts: t.attempts,
    summary: t.summary,
    canSafelyResubmit: false,
  }))
}

function buildQueuesSnapshot(
  batch: SceneFrameBatchRecord,
  latestFrames: Map<number, AiStudioSceneAssetRecord>,
  runtime?: MultiQueueRuntimeTelemetry,
  phaseState?: ProductionStoryboardPhaseState | null,
): Record<SceneFrameBatchQueueName, SceneFrameBatchQueueState> {
  const nowIso = new Date().toISOString()
  const autoChain = batch.autoChainBrollVideos !== false
  const isRunning = batch.status === 'running'
  const isPaused = batch.status === 'paused' || batch.status === 'waiting_human_approval'
  const barrierSatisfied =
    phaseState !== undefined && phaseState !== null
      ? phaseState.barrier.satisfied
      : Boolean(batch.storyboardPhaseState?.barrier.satisfied)

  const watchdogList: Array<{
    kind: 'frame_image' | 'broll_video'
    sceneNumber: number
    sceneId: string
    isLowerPriority: boolean
    submittedAtMs: number
    timeoutMs: number
    generationFinished?: boolean
  }> = runtime
    ? [...runtime.watchdogJobs.values()]
    : (batch.remoteWatchdogJobs ?? []).map((wj) => ({
      kind: wj.kind,
      sceneNumber: wj.sceneNumber,
      sceneId: wj.sceneId,
      isLowerPriority: wj.isLowerPriority,
      submittedAtMs: Number.isFinite(Date.parse(wj.submittedAt))
        ? Date.parse(wj.submittedAt)
        : Date.now() - wj.elapsedSec * 1000,
      timeoutMs: wj.timeoutMs,
      generationFinished: false,
    }))
  const activeImageWatchdog = watchdogList.filter((j) => j.kind === 'frame_image' && !j.generationFinished)
  const downloadingImageWatchdog = watchdogList.filter((j) => j.kind === 'frame_image' && j.generationFinished)
  const activeVideoWatchdog = watchdogList.filter((j) => j.kind === 'broll_video')

  const activeImageSceneIds: string[] = []
  if (runtime) {
    for (const num of runtime.submittingImageScenes) {
      const id = batch.items[String(num)]?.sceneId
      if (id && !activeImageSceneIds.includes(id)) activeImageSceneIds.push(id)
    }
    for (const j of activeImageWatchdog) {
      if (!activeImageSceneIds.includes(j.sceneId)) activeImageSceneIds.push(j.sceneId)
    }
  } else {
    for (const num of batch.orderedSceneNumbers) {
      const it = batch.items[String(num)]
      if (it?.status === 'generating') activeImageSceneIds.push(it.sceneId)
    }
  }

  let queuedImagesCount = 0
  let queuedQcCount = 0
  let readyVideosCount = 0
  let waitingFrameVideosCount = 0
  let ltxTotalPerf = 0
  let ltxReadyPerf = 0
  let ltxBlockedPerf = 0
  let ltxWaitingPerf = 0

  for (const num of batch.orderedSceneNumbers) {
    const it = batch.items[String(num)]
    if (!it) continue
    const latestFrame = latestFrames.get(num) ?? null
    const inActiveImage =
      runtime?.submittingImageScenes.has(num) ||
      activeImageWatchdog.some((j) => j.sceneNumber === num)
    const inActiveQc = runtime?.activeQcScenes.has(num) ?? false
    const inFrameDownload = runtime
      ? downloadingImageWatchdog.some((j) => j.sceneNumber === num) ||
        runtime.downloadQueue.some(
        (d) =>
          (d.kind === 'frame_image' || d.kind === 'recovered_frame_image') &&
          d.sceneNumber === num,
      ) ||
      [...runtime.activeDownloads.values()].some(
        (d) =>
          (d.kind === 'frame_image' || d.kind === 'recovered_frame_image') &&
          d.sceneNumber === num,
      )
      : false

    if (
      !isFrameDoneStatus(it.status) &&
      it.status !== 'rejected' &&
      it.status !== 'failed' &&
      it.status !== 'cancelled' &&
      !(batch.approvalMode === 'guided' && it.status === 'waiting_human_approval')
    ) {
      if (isFramePendingOnDisk(latestFrame)) {
        if (!inActiveQc) queuedQcCount += 1
      } else if (!inActiveImage && !inFrameDownload) {
        queuedImagesCount += 1
      }
    }

    if (it.category === 'NARRATIVE_BROLL' && autoChain) {
      if (it.videoStatus === 'ready_to_generate') readyVideosCount += 1
      else if (it.videoStatus === 'waiting_approved_frame') waitingFrameVideosCount += 1
    }

    if (it.category === 'VOCAL_PERFORMANCE' || it.category === 'INSTRUMENTAL_PERFORMANCE') {
      ltxTotalPerf += 1
      if (it.ltxPrepStatus === 'ready') ltxReadyPerf += 1
      else if (it.ltxPrepStatus === 'blocked') ltxBlockedPerf += 1
      else ltxWaitingPerf += 1
    }
  }

  const activeQcSceneIds = runtime
    ? [...runtime.activeQcScenes]
      .map((n) => batch.items[String(n)]?.sceneId)
      .filter((v): v is string => Boolean(v))
    : batch.orderedSceneNumbers
      .map((n) => batch.items[String(n)])
      .filter((it): it is SceneFrameBatchItemState =>
        Boolean(it && (it.status === 'qc_reviewing' || it.status === 'evaluating_existing')),
      )
      .map((it) => it.sceneId)

  const activeVideoSceneIds: string[] = []
  if (runtime) {
    for (const num of runtime.submittingVideoScenes) {
      const id = batch.items[String(num)]?.sceneId
      if (id && !activeVideoSceneIds.includes(id)) activeVideoSceneIds.push(id)
    }
    for (const j of activeVideoWatchdog) {
      if (!activeVideoSceneIds.includes(j.sceneId)) activeVideoSceneIds.push(j.sceneId)
    }
  } else {
    for (const num of batch.orderedSceneNumbers) {
      const it = batch.items[String(num)]
      if (it?.category === 'NARRATIVE_BROLL' && it.videoStatus === 'generating') {
        activeVideoSceneIds.push(it.sceneId)
      }
    }
  }

  const activeDownloadSceneIds = runtime
    ? [
        ...new Set([
          ...downloadingImageWatchdog.map((j) => j.sceneId),
          ...[...runtime.activeDownloads.values()].map((d) => d.sceneId),
        ]),
      ]
    : []
  const queuedDownloadsCount = runtime?.downloadQueue.length ?? 0
  const activeDownloadsCount = activeDownloadSceneIds.length
  const downloadedMediaCount = batch.downloadedMediaCount ?? 0

  const singleSlotBlockedByVideo =
    Boolean(runtime) &&
    (runtime?.providerMaxConcurrency ?? 1) <= 1 &&
    (activeVideoWatchdog.length > 0 || (runtime?.externalRemoteBusyCount ?? 0) > 0) &&
    activeImageSceneIds.length === 0 &&
    queuedImagesCount > 0

  const imagesStatus: SceneFrameBatchQueueState['status'] =
    activeImageSceneIds.length > 0
      ? 'active'
      : isRunning && singleSlotBlockedByVideo
        ? 'waiting_provider'
        : batch.approvedCount >= batch.totalTargets && batch.totalTargets > 0
          ? 'completed'
          : isPaused && queuedImagesCount > 0
            ? 'paused'
            : batch.rejectedCount > 0 && queuedImagesCount === 0
              ? 'error'
              : queuedImagesCount > 0 && isRunning
                ? 'active'
                : 'idle'

  const imagesDetail =
    activeImageSceneIds.length > 0
      ? `Gerando ${activeImageSceneIds.join(', ')} no Google Flow`
      : singleSlotBlockedByVideo && isRunning
        ? `Aguardando liberação da sessão FlowPilot (${activeVideoWatchdog.map((v) => v.sceneId).join(', ') || 'job remoto'} ativo) · ${queuedImagesCount} na fila`
        : batch.approvedCount >= batch.totalTargets && batch.totalTargets > 0
          ? `${batch.approvedCount}/${batch.totalTargets} frames concluídos`
          : queuedImagesCount > 0
            ? `${queuedImagesCount} frame(s) aguardando geração (${batch.generatedCount}/${batch.totalTargets} gerados)`
            : `${batch.generatedCount}/${batch.totalTargets} frames gerados`

  const qcStatus: SceneFrameBatchQueueState['status'] =
    activeQcSceneIds.length > 0
      ? 'active'
      : batch.approvedCount >= batch.totalTargets && batch.totalTargets > 0
        ? 'completed'
        : isPaused && queuedQcCount > 0
          ? 'paused'
          : batch.rejectedCount > 0 && queuedQcCount === 0 && queuedImagesCount === 0
            ? 'error'
            : 'idle'

  const qcDetail =
    activeQcSceneIds.length > 0
      ? `Avaliando qualidade visual de ${activeQcSceneIds.join(', ')} em paralelo`
      : queuedQcCount > 0
        ? `${queuedQcCount} frame(s) em disco aguardando inspeção QC`
        : batch.approvedCount >= batch.totalTargets && batch.totalTargets > 0
          ? `Todos os ${batch.approvedCount} frames aprovados`
          : `${batch.approvedCount}/${batch.totalTargets} aprovados${batch.rejectedCount > 0 ? ` · ${batch.rejectedCount} reprovado(s)` : ''}`

  const totalBroll = autoChain ? (batch.brollTotalScenes ?? 0) : 0
  const completedVideos = batch.brollVideosCompletedCount ?? 0
  const pausedVideos = batch.brollVideosPausedCount ?? 0
  const errorVideos = batch.brollVideosErrorCount ?? 0

  const reconcilingVideoTargets = runtime
    ? [...runtime.reconciliationTargets.values()].filter((t) => t.kind === 'broll_video')
    : (batch.remoteReconcilingJobs ?? []).filter(
      (r) => r.kind === 'broll_video' && (r.state === 'processing' || r.state === 'indeterminate'),
    )
  const reconcilingVideosCount = reconcilingVideoTargets.length
  const reconcilingVideoSceneIds = reconcilingVideoTargets.map((t) => t.sceneId)
  const singleSlotBusyWithImageForVideo =
    Boolean(runtime) &&
    (runtime?.providerMaxConcurrency ?? 1) <= 1 &&
    (activeImageSceneIds.length > 0 ||
      runtime?.reconciliationInProgress ||
      (runtime?.externalRemoteBusyCount ?? 0) > 0) &&
    activeVideoWatchdog.length === 0 &&
    (runtime?.submittingVideoScenes.size ?? 0) === 0 &&
    readyVideosCount > 0

  const brollVideosStatus: SceneFrameBatchQueueState['status'] =
    !autoChain || totalBroll === 0
      ? 'idle'
      : runtime && runtime.submittingVideoScenes.size > 0
        ? 'active'
        : activeVideoWatchdog.length > 0 ||
            activeVideoSceneIds.length > 0 ||
            (isRunning && reconcilingVideosCount > 0)
          ? 'waiting_provider'
          : completedVideos >= totalBroll
            ? 'completed'
            : !barrierSatisfied
              ? 'idle'
              : isPaused && completedVideos < totalBroll
                ? 'paused'
                : isRunning && readyVideosCount > 0
                  ? 'active'
                  : isRunning && waitingFrameVideosCount > 0
                    ? 'idle'
                    : pausedVideos > 0 && completedVideos < totalBroll
                      ? 'paused'
                      : errorVideos > 0 && readyVideosCount === 0
                        ? 'error'
                        : 'idle'

  const firstActiveVideoWatch = activeVideoWatchdog[0] ?? null
  const nonReconcilingPausedVideos = Math.max(0, pausedVideos - reconcilingVideosCount)
  const brollVideosDetail = !autoChain
    ? 'Encadeamento automático desativado'
    : totalBroll === 0
      ? 'Sem cenas B-roll narrativas no escopo'
      : firstActiveVideoWatch
        ? `Aguardando Veo${firstActiveVideoWatch.isLowerPriority ? ' Lower Priority' : ''} (${firstActiveVideoWatch.sceneId} · ${formatShortElapsed(Math.round((Date.now() - firstActiveVideoWatch.submittedAtMs) / 1000))}${firstActiveVideoWatch.timeoutMs > 0 && Number.isFinite(firstActiveVideoWatch.timeoutMs) ? ` / máx. ${Math.round(firstActiveVideoWatch.timeoutMs / 60_000)}m` : ''})`
        : runtime && runtime.submittingVideoScenes.size > 0
          ? `Submetendo ${activeVideoSceneIds.join(', ')} ao Google Flow`
          : completedVideos >= totalBroll
            ? `${completedVideos}/${totalBroll} vídeos B-roll concluídos`
            : !barrierSatisfied
              ? `Aguardando conclusão das imagens${readyVideosCount > 0 ? ` · ${readyVideosCount} preparado(s)` : ''}${completedVideos > 0 ? ` · ${completedVideos}/${totalBroll} preservado(s)` : ''}`
              : isRunning && runtime?.reconciliationInProgress && reconcilingVideoSceneIds.length > 0
                ? `Reconciliando ${reconcilingVideoSceneIds.join(', ')} no Google Flow · ${completedVideos}/${totalBroll} concluídos${readyVideosCount > 0 ? ` · ${readyVideosCount} pronto(s)` : ''}`
                : `${completedVideos}/${totalBroll} concluídos${readyVideosCount > 0 ? ` · ${readyVideosCount} preparado(s)` : ''}${waitingFrameVideosCount > 0 ? ` · ${waitingFrameVideosCount} aguardando frame` : ''}${reconcilingVideosCount > 0 ? ` · ${reconcilingVideosCount} reconciliando` : ''}${nonReconcilingPausedVideos > 0 ? ` · ${nonReconcilingPausedVideos} pausado(s)` : ''}`

  const downloadsStatus: SceneFrameBatchQueueState['status'] =
    activeDownloadsCount > 0 || queuedDownloadsCount > 0
      ? 'active'
      : batch.status === 'completed'
        ? 'completed'
        : (runtime?.downloadFailedCount ?? 0) > 0
          ? 'error'
          : 'idle'

  const downloadsDetail =
    activeDownloadSceneIds.length > 0
      ? `Baixando e validando ${activeDownloadSceneIds.join(', ')}`
      : queuedDownloadsCount > 0
        ? `${queuedDownloadsCount} mídia(s) aguardando download`
        : `${downloadedMediaCount} mídia(s) validada(s)${(batch.recoveredJobsCount ?? 0) > 0 ? ` · ${batch.recoveredJobsCount} recuperado(s) pelo Watchdog` : ''}`

  const ltxStatus: SceneFrameBatchQueueState['status'] =
    runtime?.ltxPrepActive
      ? 'active'
      : ltxTotalPerf === 0
        ? 'idle'
        : ltxReadyPerf >= ltxTotalPerf
          ? 'completed'
          : ltxBlockedPerf > 0 && ltxWaitingPerf === 0
            ? 'error'
            : 'idle'

  const ltxDetail =
    ltxTotalPerf === 0
      ? 'Sem cenas de performance no escopo'
      : `${ltxReadyPerf}/${ltxTotalPerf} performance(s) preparada(s) localmente para ComfyUI${ltxBlockedPerf > 0 ? ` · ${ltxBlockedPerf} bloqueada(s)` : ''}`

  return {
    images: {
      name: 'images',
      label: 'Geração de imagens',
      status: imagesStatus,
      activeCount: activeImageSceneIds.length,
      queuedCount: queuedImagesCount,
      completedCount: batch.generatedCount,
      failedCount: batch.rejectedCount,
      pausedCount: 0,
      totalCount: batch.totalTargets,
      currentSceneIds: activeImageSceneIds,
      detailLabel: imagesDetail,
      updatedAt: nowIso,
    },
    qc: {
      name: 'qc',
      label: 'Controle de qualidade',
      status: qcStatus,
      activeCount: activeQcSceneIds.length,
      queuedCount: queuedQcCount,
      completedCount: batch.approvedCount,
      failedCount: batch.rejectedCount,
      pausedCount: 0,
      totalCount: batch.totalTargets,
      currentSceneIds: activeQcSceneIds,
      detailLabel: qcDetail,
      updatedAt: nowIso,
    },
    brollVideos: {
      name: 'brollVideos',
      label: 'Vídeos Veo (B-roll)',
      status: brollVideosStatus,
      activeCount: activeVideoSceneIds.length,
      queuedCount: readyVideosCount + waitingFrameVideosCount,
      completedCount: completedVideos,
      failedCount: errorVideos,
      pausedCount: pausedVideos,
      totalCount: totalBroll,
      currentSceneIds: activeVideoSceneIds,
      detailLabel: brollVideosDetail,
      updatedAt: nowIso,
    },
    downloads: {
      name: 'downloads',
      label: 'Download e validação',
      status: downloadsStatus,
      activeCount: activeDownloadsCount,
      queuedCount: queuedDownloadsCount,
      completedCount: downloadedMediaCount,
      failedCount: runtime?.downloadFailedCount ?? 0,
      pausedCount: 0,
      totalCount: Math.max(
        downloadedMediaCount + activeDownloadsCount + queuedDownloadsCount,
        batch.totalTargets + totalBroll,
      ),
      currentSceneIds: activeDownloadSceneIds,
      detailLabel: downloadsDetail,
      updatedAt: nowIso,
    },
    ltxPrep: {
      name: 'ltxPrep',
      label: 'Preparo ComfyUI',
      status: ltxStatus,
      activeCount: runtime?.ltxPrepActive ? 1 : 0,
      queuedCount: ltxWaitingPerf,
      completedCount: ltxReadyPerf,
      failedCount: ltxBlockedPerf,
      pausedCount: 0,
      totalCount: ltxTotalPerf,
      currentSceneIds: [],
      detailLabel: ltxDetail,
      updatedAt: nowIso,
    },
  }
}

function recomputeFrameBatchCounters(
  batch: SceneFrameBatchRecord,
  latestFrames: Map<number, AiStudioSceneAssetRecord>,
  latestVideos: Map<number, AiStudioSceneAssetRecord>,
  scenesByNum?: Map<number, AiStudioIpcStoryboardScene>,
  runtime?: MultiQueueRuntimeTelemetry,
  phaseState?: ProductionStoryboardPhaseState | null,
): void {
  const autoChain = batch.autoChainBrollVideos !== false
  const barrierSatisfied =
    phaseState !== undefined && phaseState !== null
      ? phaseState.barrier.satisfied
      : Boolean(batch.storyboardPhaseState?.barrier.satisfied)
  const reqByScene = new Map(
    (phaseState?.barrier.sceneRequirements ?? []).map((r) => [r.sceneNumber, r]),
  )
  let completedCount = 0
  let generatedCount = 0
  let approvedCount = 0
  let rejectedCount = 0
  let pendingCount = 0

  let brollTotalScenes = 0
  let brollFramesPendingCount = 0
  let brollFramesApprovedCount = 0
  let brollVideosGeneratingCount = 0
  let brollVideosCompletedCount = 0
  let brollVideosErrorCount = 0
  let brollVideosPausedCount = 0

  let ltxReadyScenesCount = 0
  let ltxTotalPerformanceScenes = 0

  for (const sceneNum of batch.orderedSceneNumbers) {
    const item = batch.items[String(sceneNum)]
    if (!item) continue
    const latest = latestFrames.get(sceneNum) ?? null
    const latestVideo = latestVideos.get(sceneNum) ?? null
    const sceneRow = scenesByNum?.get(sceneNum) ?? null

    if (latest) {
      item.latestAssetId = latest.id
      item.latestVersion = latest.version
      const qc =
        latest.qcReport && typeof latest.qcReport === 'object'
          ? (latest.qcReport as Record<string, unknown>)
          : null
      if (typeof qc?.overallScore === 'number') {
        item.lastQcScore = Math.round(qc.overallScore)
      }
      if (typeof qc?.summary === 'string' && qc.summary.trim()) {
        item.lastQcSummary = qc.summary.trim()
      }
      if (Array.isArray(qc?.rejectionReasons)) {
        item.lastQcRejectionReasons = qc.rejectionReasons
          .map((r) => String(r ?? '').trim())
          .filter(Boolean)
      }

      // Sincroniza decisões manuais feitas diretamente nos cartões do Storyboard
      if (isFrameApprovedAndValid(latest) && item.status !== 'skipped_already_approved') {
        item.status = 'approved'
        item.lastError = null
      } else if (
        latest.approvalStatus === 'rejected' &&
        (item.status === 'waiting_human_approval' ||
          item.status === 'approved' ||
          item.status === 'skipped_already_approved')
      ) {
        item.status = 'rejected'
      }
    }

    const sceneReq = reqByScene.get(sceneNum) ?? null
    if (sceneReq && !sceneReq.requiresInitialFrame) {
      item.status = 'skipped_already_approved'
      item.framePipelineStage = 'approved'
      item.lastError = null
    }

    if (latest && latest.localPath && fs.existsSync(latest.localPath)) {
      generatedCount += 1
    }

    // Fila 5: Preparação local paralela para ComfyUI (performances vocais/instrumentais — sem GPU antecipada)
    if (item.category === 'VOCAL_PERFORMANCE' || item.category === 'INSTRUMENTAL_PERFORMANCE') {
      ltxTotalPerformanceScenes += 1
      if (isFrameApprovedAndValid(latest) || (sceneReq && !sceneReq.requiresInitialFrame)) {
        const durSec =
          sceneRow && sceneRow.editEndSec > sceneRow.editStartSec
            ? Number((sceneRow.editEndSec - sceneRow.editStartSec).toFixed(1))
            : null
        item.ltxPrepStatus = 'ready'
        if (!item.ltxPrepNote || item.ltxPrepNote.startsWith('Aguardando') || item.ltxPrepNote.startsWith('Bloqueada')) {
          item.ltxPrepNote =
            durSec != null
              ? `Frame aprovado · recorte de áudio ${durSec}s preparado para ComfyUI`
              : 'Frame aprovado e preparado para ComfyUI'
        }
        ltxReadyScenesCount += 1
      } else if (item.status === 'rejected' || latest?.approvalStatus === 'rejected') {
        item.ltxPrepStatus = 'blocked'
        item.ltxPrepNote = 'Bloqueada: frame reprovado no QC visual'
      } else {
        item.ltxPrepStatus = 'waiting_frame'
        item.ltxPrepNote = 'Aguardando frame inicial aprovado'
      }
    } else {
      item.ltxPrepStatus = 'not_applicable'
      item.ltxPrepNote = null
    }

    // Sincronização do estado de vídeo B-roll (FASE 2 prepara; FASE 4 dispara após Barreira de Imagens)
    if (item.category === 'NARRATIVE_BROLL') {
      brollTotalScenes += 1
      if (latestVideo) {
        item.latestVideoAssetId = latestVideo.id
        item.latestVideoVersion = latestVideo.version
      }

      const isAuthorizedT2v = Boolean(sceneReq?.isAuthorizedTextToVideo || (sceneRow && isSceneAuthorizedTextToVideo(sceneRow)))
      const isExistingMediaDone = sceneReq?.reason === 'existing_approved_media'
      const frameApprovedNow =
        isAuthorizedT2v ||
        isExistingMediaDone ||
        isFrameApprovedAndValid(latest) ||
        isFrameDoneStatus(item.status)
      const videoCompletedNow = isBrollVideoCompletedOnDisk(latestVideo) || isExistingMediaDone

      if (videoCompletedNow) {
        if (item.videoStatus !== 'skipped_already_completed') {
          item.videoStatus = 'completed'
        }
        item.videoDownloadStatus = 'downloaded'
        item.videoPipelineStage = 'approved'
        item.lastVideoError = null
        item.lastVideoErrorCode = null
        item.videoReconciliation = null
        const qc =
          latestVideo?.qcReport && typeof latestVideo.qcReport === 'object'
            ? (latestVideo.qcReport as Record<string, unknown>)
            : null
        if (typeof qc?.remoteMediaId === 'string' && qc.remoteMediaId.trim()) {
          item.videoRemoteMediaId = qc.remoteMediaId.trim()
        }
        if (typeof qc?.flowProjectId === 'string' && qc.flowProjectId.trim()) {
          item.videoFlowProjectId = qc.flowProjectId.trim()
        }
      } else if (
        item.videoStatus !== 'generating' &&
        item.videoStatus !== 'error' &&
        item.videoStatus !== 'paused_needs_intervention' &&
        item.videoStatus !== 'cancelled'
      ) {
        if (autoChain && frameApprovedNow) {
          item.videoStatus = 'ready_to_generate'
          item.videoPipelineStage = barrierSatisfied ? 'queued' : 'waiting_dependencies'
          if (
            (item.videoAttempts ?? 0) === 0 &&
            (item.lastVideoErrorCode === 'GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE' ||
              item.lastVideoErrorCode === 'FLOW_SESSION_BUSY' ||
              item.lastVideoErrorCode === 'FLOW_SELFTEST_TRANSIENT_ERROR')
          ) {
            item.lastVideoError = null
            item.lastVideoErrorCode = null
          }
        } else {
          item.videoStatus = 'waiting_approved_frame'
          item.videoPipelineStage = 'waiting_dependencies'
        }
      }

      if (frameApprovedNow) {
        brollFramesApprovedCount += 1
      } else {
        brollFramesPendingCount += 1
      }

      if (item.videoStatus === 'generating') {
        brollVideosGeneratingCount += 1
      } else if (isVideoDoneStatus(item.videoStatus)) {
        brollVideosCompletedCount += 1
      } else if (item.videoStatus === 'error') {
        brollVideosErrorCount += 1
      } else if (item.videoStatus === 'paused_needs_intervention') {
        brollVideosPausedCount += 1
      }
    } else if (!item.videoStatus) {
      item.videoStatus = 'not_applicable'
    }

    if (item.status === 'approved' || item.status === 'skipped_already_approved') {
      approvedCount += 1
      const brollNeedsVideo = item.category === 'NARRATIVE_BROLL' && autoChain
      if (!brollNeedsVideo || isVideoDoneStatus(item.videoStatus)) {
        completedCount += 1
      }
    } else if (item.status === 'waiting_human_approval') {
      completedCount += 1
    } else if (item.status === 'rejected' || item.status === 'failed') {
      rejectedCount += 1
    } else if (
      item.status === 'pending' ||
      item.status === 'evaluating_existing' ||
      item.status === 'generating' ||
      item.status === 'qc_reviewing'
    ) {
      pendingCount += 1
    }
  }

  batch.totalTargets = batch.orderedSceneNumbers.length
  batch.completedCount = completedCount
  batch.generatedCount = generatedCount
  batch.approvedCount = approvedCount
  batch.rejectedCount = rejectedCount
  batch.pendingCount = pendingCount

  batch.brollTotalScenes = brollTotalScenes
  batch.brollFramesPendingCount = brollFramesPendingCount
  batch.brollFramesApprovedCount = brollFramesApprovedCount
  batch.brollVideosGeneratingCount = brollVideosGeneratingCount
  batch.brollVideosCompletedCount = brollVideosCompletedCount
  batch.brollVideosErrorCount = brollVideosErrorCount
  batch.brollVideosPausedCount = brollVideosPausedCount

  batch.ltxReadyScenesCount = ltxReadyScenesCount
  batch.ltxTotalPerformanceScenes = ltxTotalPerformanceScenes
  if (phaseState !== undefined) {
    batch.storyboardPhaseState = phaseState
  }
  if (runtime) {
    batch.providerMaxConcurrency = runtime.providerMaxConcurrency
    batch.remoteWatchdogJobs = serializeWatchdogJobs(runtime.watchdogJobs)
    batch.remoteReconcilingJobs = serializeReconcilingJobs(runtime.reconciliationTargets)
  }
  batch.queues = buildQueuesSnapshot(batch, latestFrames, runtime, phaseState)
}

function isRateLimitOrTransientFlowError(code: string, message: string): boolean {
  if (
    code === 'FLOW_SESSION_BUSY' ||
    code === 'FLOW_SELFTEST_TRANSIENT_ERROR' ||
    code === 'FLOW_RATE_LIMITED' ||
    code === 'RATE_LIMITED' ||
    code === 'FLOW_POLL_TRANSPORT_ERROR' ||
    code === 'FLOWPILOT_START_FAILED' ||
    code === 'FLOWPILOT_SERVICE_UNAVAILABLE'
  ) {
    return true
  }
  return /\b429\b|rate\s*limit|too\s*many\s*requests|temporarily\s*unavailable|quota\s*exceeded|sess[aã]o\s*(?:chrome|flow)\s*ocupada|job_running|job\s+est[aá]\s+em\s+execu[cç][aã]o|falha\s+tempor[aá]ria\s+de\s+comunica[cç][aã]o/i.test(
    message,
  )
}

function isAccountOrHardPauseError(code: string): boolean {
  return (
    code === 'FLOW_IMAGE_MODEL_UNAVAILABLE' ||
    code === 'FLOW_INSUFFICIENT_CREDITS' ||
    code === 'FLOW_PLAN_BENEFIT_EXHAUSTED' ||
    code === 'FLOW_SESSION_NOT_AUTHENTICATED' ||
    code === 'FLOWPILOT_INCOMPATIBILITY_DETECTED' ||
    code === 'FLOW_COMPAT_BLOCKED_PERSISTENT' ||
    code === 'GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE'
  )
}

/** Campos opcionais gravados no payload do lote; ausentes em todos os lotes que não os pedem. */
type SceneFrameBatchWithBudget = SceneFrameBatchRecord & {
  videoCreditBudget?: { maxCreditsPerJob: number; maxCreditsTotal: number }
  clientRequestId?: string
}

function isVideoGlobalSessionError(code: string): boolean {
  return (
    code.startsWith('CREDIT_BUDGET_') ||
    code === 'FLOW_SESSION_NOT_AUTHENTICATED' ||
    code === 'FLOWPILOT_INCOMPATIBILITY_DETECTED' ||
    code === 'FLOW_COMPAT_BLOCKED_PERSISTENT' ||
    code === 'GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE'
  )
}

function isVideoPerScenePauseError(code: string): boolean {
  return (
    code === 'BROLL_APPROVED_FRAME_REQUIRED' ||
    code === 'BROLL_FRAME_REJECTED_BLOCKED' ||
    code === 'FLOW_VIDEO_MODEL_UNAVAILABLE' ||
    code === 'FLOW_INSUFFICIENT_CREDITS' ||
    code === 'FLOW_PLAN_BENEFIT_EXHAUSTED' ||
    code === 'FREE_MODALITY_UNAVAILABLE' ||
    code === 'UNCERTAIN_REMOTE_JOB_NEEDS_RECONCILIATION' ||
    code === 'MANDATORY_SCENE_REFERENCE_MISSING' ||
    code === 'TEXT_ONLY_PERFORMANCE_GENERATION_FORBIDDEN' ||
    code === 'SCENE_LINKED_REFERENCES_NOT_RESOLVED' ||
    code === 'REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL' ||
    code === 'CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED'
  )
}

/**
 * Motor persistente multi-fila (não-bloqueante) de Geração Automática do Storyboard + B-roll + Watchdog:
 *
 * Separa operacionalmente 5 filas independentes:
 * 1. `images`: Geração de imagens/frames iniciais (com hierarquia de ingredientes oficiais e anti-starvation).
 * 2. `qc`: Controle de qualidade visual multimodal (roda em paralelo sem depender do FlowPilot/Chrome).
 * 3. `brollVideos`: Geração de vídeos B-roll no Veo/Google Flow (timeout 30 min Lower Priority, monitoramento assíncrono).
 * 4. `downloads`: Download, validação técnica (`ffprobe`/binário) e recuperação automática de mídias concluídas.
 * 5. `ltxPrep`: Preparação não-bloqueante das performances vocais/instrumentais para ComfyUI LTX-2.5.
 *
 * Watchdog & Reconciliação Automática:
 * - Consulta o status real remoto (`GET /jobs/:id`) antes de qualquer retentativa.
 * - Nunca cancela nem duplica um job ainda em execução ou já concluído remotamente (ex.: Veo Lower Priority).
 * - Recupera downloads pendentes automaticamente e reconcilia o ledger de custo.
 */
/** Envios de vídeo B-roll aceitos e nunca renderizados pelo Flow antes de retirar a cena da fila. */
export const MAX_BROLL_VIDEO_NOT_RENDERED_STRIKES = 2
/**
 * Teto TOTAL (persistido no item, sobrevive a retomadas e reinícios) de envios aceitos e nunca renderizados
 * pelo Flow para o mesmo B-roll. Retomadas manuais ou automáticas não reabrem a cena além deste limite.
 */
export const MAX_BROLL_VIDEO_TOTAL_NOT_RENDERED_STRIKES = 4

export class SceneFrameBatchService {
  private readonly executor: AtlasToolsExecutor
  private readonly sceneFrameQcOverride?: SceneFrameVisualQcEvaluator | null
  private readonly callbacks: SceneFrameBatchCallbacks
  private readonly governor: FlowDispatchGovernor
  private readonly activeRunners = new Map<string, { pauseRequested: boolean; cancelRequested: boolean }>()
  /** Telemetria em voo por produção para exclusão mútua por cena com gerações manuais. */
  private readonly activeRuntimes = new Map<string, MultiQueueRuntimeTelemetry>()
  /**
   * Envios ao provedor em andamento, compartilhados entre executores do mesmo lote. Um executor encerrado
   * (pausa, erro, reativação) pode deixar um envio `void` ainda em voo; sem este registro o executor seguinte
   * via a cena como pronta e enviava de novo (B02 de "Abba, Pai": tentativas 7, 8 e 9 duplicadas).
   */
  private readonly providerDispatchesInFlight = new Map<string, Promise<void>>()
  /** Produções com início/retomada de lote em andamento (single-flight entre o clique e o executor estar ativo). */
  private readonly runsBeingLaunched = new Map<string, Promise<SceneFrameBatchRecord>>()
  /** Temporizadores de retomada automática para pausas transitórias (com backoff e teto seguro). */
  private readonly autoResumeTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly autoResumeBaseDelayMs: number
  private readonly maxAutoResumeAttempts: number

  private cancelAutoResumeTimer(runId: string): void {
    const existing = this.autoResumeTimers.get(runId)
    if (existing) {
      clearTimeout(existing)
      this.autoResumeTimers.delete(runId)
    }
  }

  private scheduleTransientAutoResume(
    batch: SceneFrameBatchRecord,
    runId: string,
    ownerUserId: string,
    reason: string,
  ): void {
    if (this.maxAutoResumeAttempts <= 0) return
    if (batch.pauseReason === 'user' || batch.pauseReason === 'needs_attention') return
    const nextAttempt = (batch.autoResumeAttempts ?? 0) + 1
    if (nextAttempt > this.maxAutoResumeAttempts) {
      batch.nextAutoResumeAt = null
      batch.lastStopReasonDetail = `Limite de ${this.maxAutoResumeAttempts} retomadas automáticas atingido (${reason}).`
      logger.warn('ai_studio.flow_pipeline.batch_auto_resume_exhausted', {
        runId,
        batchId: batch.batchId,
        kind: 'scene_frame_batch',
        attempts: batch.autoResumeAttempts ?? 0,
        reason,
      })
      return
    }
    this.cancelAutoResumeTimer(runId)
    const delayMs = Math.min(
      5 * 60_000,
      Math.max(15, Math.round(this.autoResumeBaseDelayMs * Math.pow(2, nextAttempt - 1))),
    )
    batch.autoResumeAttempts = nextAttempt
    batch.nextAutoResumeAt = new Date(Date.now() + delayMs).toISOString()
    batch.lastStopReasonDetail = `${reason} — retomada automática #${nextAttempt}/${this.maxAutoResumeAttempts} agendada em ${Math.max(1, Math.round(delayMs / 1000))}s.`
    logger.info('ai_studio.flow_pipeline.batch_pause_or_resume', {
      runId,
      batchId: batch.batchId,
      kind: 'scene_frame_batch',
      action: 'auto_resume_scheduled',
      pauseReason: batch.pauseReason,
      reason,
      attempt: nextAttempt,
      maxAttempts: this.maxAutoResumeAttempts,
      delayMs,
    })
    const timer = setTimeout(() => {
      this.autoResumeTimers.delete(runId)
      const latest = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
      if (!latest || latest.status !== 'paused') return
      if (latest.pauseReason === 'user' || latest.pauseReason === 'needs_attention') return
      if (this.activeRunners.has(runId)) return
      logger.info('ai_studio.flow_pipeline.batch_pause_or_resume', {
        runId,
        batchId: latest.batchId,
        kind: 'scene_frame_batch',
        action: 'auto_resume_executing',
        attempt: nextAttempt,
      })
      void this.resumeBatch(runId, ownerUserId).catch((err) => {
        logger.warn('ai_studio.flow_pipeline.batch_auto_resume_failed', {
          runId,
          batchId: latest.batchId,
          kind: 'scene_frame_batch',
          attempt: nextAttempt,
          error: err instanceof Error ? err.message : String(err),
        })
      })
    }, delayMs)
    timer.unref?.()
    this.autoResumeTimers.set(runId, timer)
  }

  private dispatchKey(runId: string, kind: 'image' | 'video', sceneNum: number): string {
    return `${runId}:${kind}:${sceneNum}`
  }

  private isProviderDispatchInFlight(runId: string, kind: 'image' | 'video', sceneNum: number): boolean {
    return this.providerDispatchesInFlight.has(this.dispatchKey(runId, kind, sceneNum))
  }

  /** Registra o envio; devolve null quando outro executor já está enviando a mesma cena. */
  private claimProviderDispatch(
    runId: string,
    kind: 'image' | 'video',
    sceneNum: number,
  ): { release: () => void } | null {
    const key = this.dispatchKey(runId, kind, sceneNum)
    if (this.providerDispatchesInFlight.has(key)) return null
    let release!: () => void
    const settled = new Promise<void>((resolve) => {
      release = () => {
        if (this.providerDispatchesInFlight.get(key) === settled) this.providerDispatchesInFlight.delete(key)
        resolve()
      }
    })
    this.providerDispatchesInFlight.set(key, settled)
    return { release }
  }

  /** Aguarda envios ainda em voo de executores anteriores antes de reconciliar (o ID remoto já estará gravado). */
  private async waitForRunDispatchesToSettle(runId: string, maxWaitMs = 180_000): Promise<void> {
    const pending = [...this.providerDispatchesInFlight.entries()]
      .filter(([key]) => key.startsWith(`${runId}:`))
      .map(([, p]) => p)
    if (pending.length === 0) return
    await Promise.race([
      Promise.allSettled(pending),
      new Promise<void>((resolve) => setTimeout(resolve, maxWaitMs)),
    ])
  }

  constructor(opts: {
    executor: AtlasToolsExecutor
    sceneFrameQc?: SceneFrameVisualQcEvaluator | null
    callbacks: SceneFrameBatchCallbacks
    governor?: FlowDispatchGovernor
    autoResumeBaseDelayMs?: number
    maxAutoResumeAttempts?: number
  }) {
    this.executor = opts.executor
    this.sceneFrameQcOverride = opts.sceneFrameQc
    this.callbacks = opts.callbacks
    this.governor = opts.governor ?? getSharedFlowDispatchGovernor()
    this.autoResumeBaseDelayMs = opts.autoResumeBaseDelayMs ?? 30_000
    this.maxAutoResumeAttempts = Math.max(0, Math.min(10, Math.floor(opts.maxAutoResumeAttempts ?? 5)))
  }

  isBatchRunning(runId: string): boolean {
    return this.activeRunners.has(runId)
  }

  /** Verifica se o frame desta cena específica está em geração/download/QC/watchdog dentro do lote. */
  isSceneImageInFlightForRun(runId: string, sceneNumber: number): boolean {
    if (this.isProviderDispatchInFlight(runId, 'image', sceneNumber)) return true
    const rt = this.activeRuntimes.get(runId)
    if (!rt) return false
    return (
      rt.submittingImageScenes.has(sceneNumber) ||
      rt.activeQcScenes.has(sceneNumber) ||
      [...rt.watchdogJobs.values()].some((j) => j.kind === 'frame_image' && j.sceneNumber === sceneNumber) ||
      [...rt.reconciliationTargets.values()].some((t) => t.kind === 'frame_image' && t.sceneNumber === sceneNumber) ||
      rt.downloadQueue.some(
        (d) => (d.kind === 'frame_image' || d.kind === 'recovered_frame_image') && d.sceneNumber === sceneNumber,
      ) ||
      [...rt.activeDownloads.values()].some(
        (d) => (d.kind === 'frame_image' || d.kind === 'recovered_frame_image') && d.sceneNumber === sceneNumber,
      )
    )
  }

  /** Verifica se o vídeo B-roll desta cena específica está em geração/download/watchdog dentro do lote. */
  isSceneVideoInFlightForRun(runId: string, sceneNumber: number): boolean {
    if (this.isProviderDispatchInFlight(runId, 'video', sceneNumber)) return true
    const rt = this.activeRuntimes.get(runId)
    if (!rt) return false
    return (
      rt.submittingVideoScenes.has(sceneNumber) ||
      [...rt.watchdogJobs.values()].some((j) => j.kind === 'broll_video' && j.sceneNumber === sceneNumber) ||
      [...rt.reconciliationTargets.values()].some((t) => t.kind === 'broll_video' && t.sceneNumber === sceneNumber) ||
      rt.downloadQueue.some(
        (d) => (d.kind === 'broll_video' || d.kind === 'recovered_broll_video') && d.sceneNumber === sceneNumber,
      ) ||
      [...rt.activeDownloads.values()].some(
        (d) => (d.kind === 'broll_video' || d.kind === 'recovered_broll_video') && d.sceneNumber === sceneNumber,
      )
    )
  }

  /**
   * Avalia a máquina de fases e a Barreira de Conclusão das Imagens desta produção
   * usando os registros persistidos no SQLite e arquivos físicos reais em disco.
   */
  private computeBatchPhaseState(
    batch: SceneFrameBatchRecord,
    scenesByNum?: Map<number, AiStudioIpcStoryboardScene>,
  ): ProductionStoryboardPhaseState | null {
    try {
      const run = aiStudioRepository.getRun(batch.runId)
      if (!run) return null
      const allScenes = scenesByNum
        ? [...scenesByNum.values()]
        : aiStudioRepository.listStoryboardScenes(batch.runId, batch.ownerUserId)
      // Regra inegociável "Imagens Primeiro, Vídeos Depois":
      // Em produções autônomas (`autonomous_bounded`), a barreira exige 100% das cenas obrigatórias
      // da produção (incluindo performances), jamais permitindo bypass via `scope: 'broll_only'`.
      // Somente em escopo manual explícito `broll_only` fora do modo autônomo avalia apenas o recorte.
      const scenesForBarrier =
        batch.scope === 'broll_only' && run.autonomyLevel !== 'autonomous_bounded'
          ? allScenes.filter((s) => batch.orderedSceneNumbers.includes(s.sceneNumber))
          : allScenes
      const allAssets = aiStudioRepository.listSceneAssetsByRun(batch.runId, batch.ownerUserId)
      let comfyBatch = null
      try {
        comfyBatch = aiStudioRepository.getLatestComfySceneBatchByRun(batch.runId, batch.ownerUserId)
      } catch {
        comfyBatch = null
      }
      return evaluateProductionStoryboardPhaseState({
        run,
        scenes: scenesForBarrier,
        assets: allAssets,
        frameBatch: batch,
        comfyBatch,
        fileExists: safeDiskFileExists,
        getFileSize: safeDiskFileSize,
        isImageDecodable: (p) => isImageFileDecodable(p).decodable,
      })
    } catch {
      return null
    }
  }

  private persistAndNotify(
    batch: SceneFrameBatchRecord,
    latestFrames: Map<number, AiStudioSceneAssetRecord>,
    latestVideos: Map<number, AiStudioSceneAssetRecord>,
    scenesByNum?: Map<number, AiStudioIpcStoryboardScene>,
    runtime?: MultiQueueRuntimeTelemetry,
  ): SceneFrameBatchRecord {
    batch.updatedAt = new Date().toISOString()
    const phaseState = this.computeBatchPhaseState(batch, scenesByNum)
    recomputeFrameBatchCounters(batch, latestFrames, latestVideos, scenesByNum, runtime, phaseState)
    aiStudioRepository.saveSceneFrameBatch(batch)
    if (phaseState) {
      aiStudioRepository.updateRunStoryboardPhase(batch.runId, phaseState)
      if (batch.status === 'running') {
        const pendingImages =
          phaseState.barrier.imagesWaitingGenerationCount +
          phaseState.barrier.imagesGeneratingCount +
          phaseState.barrier.imagesCorrectingCount +
          phaseState.barrier.imagesEvaluatingCount
        if (!phaseState.barrier.satisfied && pendingImages > 0) {
          this.governor.registerRunPhase(batch.runId, 'images', pendingImages)
        } else if (phaseState.barrier.satisfied) {
          this.governor.registerRunPhase(batch.runId, 'videos', 0)
        } else {
          this.governor.unregisterRunPhase(batch.runId)
        }
      } else {
        this.governor.unregisterRunPhase(batch.runId)
      }
    }
    try {
      this.callbacks.onBatchUpdated?.(batch)
    } catch {
      /* ignore listener errors */
    }
    return batch
  }

  /**
   * Reconcilia o lote persistido em SQLite com os assets reais (frames e vídeos B-roll)
   * e recupera com segurança caso o Atlas tenha sido reiniciado durante uma execução em andamento,
   * preservando qualquer `providerJobId` ativo para reconciliação pelo Watchdog sem duplicação.
   */
  getReconciledBatch(runId: string, ownerUserId: string): SceneFrameBatchRecord | null {
    const batch = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
    if (!batch) return null

    if (batch.autoChainBrollVideos === undefined) {
      batch.autoChainBrollVideos = true
    }
    if (!batch.scope) {
      batch.scope = 'all_scenes'
    }

    const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
    const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
    const allScenes = aiStudioRepository.listStoryboardScenes(runId, ownerUserId)
    const scenesByNum = new Map(allScenes.map((s) => [s.sceneNumber, s]))
    let mutated = false

    // Hidratar identificadores remotos persistidos do ledger para sobreviver a reinícios do Atlas
    const openLedgerEntries = aiStudioRepository
      .listCostLedgerByRun(runId)
      .filter(
        (e) =>
          (e.status === 'uncertain_needs_reconciliation' || e.status === 'reserved') &&
          e.sceneNumber != null &&
          (e.toolName === 'flow_generate_broll' || e.toolName === 'flow_generate_image'),
      )
    const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    for (const entry of openLedgerEntries) {
      const item = batch.items[String(entry.sceneNumber!)]
      if (!item) continue
      const meta = (entry.metadata ?? {}) as Record<string, unknown>
      const persistedFlowProjectId =
        (typeof meta.flowProjectId === 'string' && meta.flowProjectId.trim()) ||
        extractFlowProjectIdFromText(
          typeof meta.remoteErrorMessage === 'string' ? meta.remoteErrorMessage : null,
        ) ||
        graphRec?.flowProjectId?.trim() ||
        null
      const persistedRemoteMediaId =
        typeof meta.remoteMediaId === 'string' && meta.remoteMediaId.trim()
          ? meta.remoteMediaId.trim()
          : null
      if (entry.toolName === 'flow_generate_broll') {
        if (entry.providerJobId && !item.videoProviderJobId) {
          item.videoProviderJobId = entry.providerJobId
          mutated = true
        }
        if (persistedFlowProjectId && !item.videoFlowProjectId) {
          item.videoFlowProjectId = persistedFlowProjectId
          mutated = true
        }
        if (persistedRemoteMediaId && !item.videoRemoteMediaId) {
          item.videoRemoteMediaId = persistedRemoteMediaId
          mutated = true
        }
      } else {
        if (entry.providerJobId && !item.providerJobId) {
          item.providerJobId = entry.providerJobId
          mutated = true
        }
        if (persistedFlowProjectId && !item.frameFlowProjectId) {
          item.frameFlowProjectId = persistedFlowProjectId
          mutated = true
        }
        if (persistedRemoteMediaId && !item.frameRemoteMediaId) {
          item.frameRemoteMediaId = persistedRemoteMediaId
          mutated = true
        }
      }
    }

    if (batch.status === 'running' && !this.activeRunners.has(runId)) {
      const now = new Date().toISOString()
      const refTime = batch.lastResumedAt ?? batch.startedAt
      const delta = Math.max(0, Date.now() - Date.parse(refTime || now))
      if (Number.isFinite(delta) && delta < 86_400_000) {
        batch.elapsedMs += delta
      }
      batch.status = 'paused'
      batch.pauseReason = 'restart_interrupted'
      batch.currentPhase = 'paused'
      batch.pausedAt = now
      batch.currentSceneNumber = null
      batch.currentSceneId = null
      batch.currentStageLabel =
        'Lote pausado após reinicialização do Atlas. Será reconciliado e retomado automaticamente ou clique em Retomar sem duplicar frames ou vídeos.'

      for (const sceneNum of batch.orderedSceneNumbers) {
        const item = batch.items[String(sceneNum)]
        if (!item) continue
        if (
          item.status === 'generating' ||
          item.status === 'qc_reviewing' ||
          item.status === 'evaluating_existing'
        ) {
          const latest = latestFrames.get(sceneNum)
          if (isFrameApprovedAndValid(latest)) {
            item.status = 'approved'
          } else if (batch.approvalMode === 'guided' && isFramePendingOnDisk(latest)) {
            item.status = 'waiting_human_approval'
          } else {
            item.status = 'pending'
          }
          item.updatedAt = now
        }
        if (item.category === 'NARRATIVE_BROLL' && item.videoStatus === 'generating') {
          const latestVid = latestVideos.get(sceneNum)
          const latestFrame = latestFrames.get(sceneNum)
          if (isBrollVideoCompletedOnDisk(latestVid)) {
            item.videoStatus = 'completed'
          } else if (isFrameApprovedAndValid(latestFrame) && batch.autoChainBrollVideos !== false) {
            item.videoStatus = 'ready_to_generate'
          } else {
            item.videoStatus = 'waiting_approved_frame'
          }
          item.updatedAt = now
        }
      }
      mutated = true
    }

    // Reconcilia bloqueios financeiros artificiais LEGADOS do Google Flow em produções existentes,
    // preservando todos os frames/vídeos já concluídos e jamais alterando pausas explícitas do usuário.
    const batchHasLegacyFlowBlock =
      batch.status === 'paused' &&
      batch.pauseReason !== 'user' &&
      isLegacyArtificialFlowFinancialBlock(
        `${batch.errorMessage ?? ''} ${batch.lastStopReasonDetail ?? ''}`,
      )
    if (batchHasLegacyFlowBlock) {
      batch.errorMessage = null
      batch.lastStopReasonDetail = null
      batch.pauseReason = 'restart_interrupted'
      batch.currentStageLabel =
        'Bloqueio financeiro legado do Google Flow removido automaticamente. Pronto para retomar exatamente de onde parou sem duplicar frames ou vídeos.'
      mutated = true
    }
    const reconcileNow = new Date().toISOString()
    for (const sceneNum of batch.orderedSceneNumbers) {
      const item = batch.items[String(sceneNum)]
      if (!item) continue
      const latestFrame = latestFrames.get(sceneNum)
      const latestVid = latestVideos.get(sceneNum)
      const sceneRow = scenesByNum.get(sceneNum)
      if (sceneRow) {
        const canonicalCat = resolveStoryboardSceneCategory(sceneRow)
        const canonicalSceneId = String(sceneRow.attributes?.sceneId ?? '').trim() || item.sceneId
        if (item.category !== canonicalCat || item.sceneId !== canonicalSceneId) {
          item.category = canonicalCat
          item.sceneId = canonicalSceneId
          if (canonicalCat !== 'NARRATIVE_BROLL') {
            item.videoStatus = 'not_applicable'
            item.videoPipelineStage = undefined
            item.videoDownloadStatus = 'idle'
            item.lastVideoError = null
            item.lastVideoErrorCode = null
            item.videoProviderJobId = null
            item.currentVideoJobId = null
            item.videoReconciliation = null
            item.ltxPrepStatus = isFrameApprovedAndValid(latestFrame) ? 'ready' : 'waiting_frame'
          }
          item.updatedAt = reconcileNow
          mutated = true
        }
      }
      if (
        !isFrameApprovedAndValid(latestFrame) &&
        item.status === 'failed' &&
        (isLegacyArtificialFlowFinancialBlock(item.lastError) ||
          batchHasLegacyFlowBlock ||
          /Job anterior incerto.*reconcilie antes|UNCERTAIN_REMOTE_JOB_NEEDS_RECONCILIATION/i.test(
            item.lastError ?? '',
          ))
      ) {
        item.status = 'pending'
        item.lastError = null
        item.updatedAt = reconcileNow
        mutated = true
      }
      if (
        item.category === 'NARRATIVE_BROLL' &&
        !isBrollVideoCompletedOnDisk(latestVid) &&
        (item.videoStatus === 'paused_needs_intervention' || item.videoStatus === 'error') &&
        (isLegacyArtificialFlowFinancialBlock(item.lastVideoError) || batchHasLegacyFlowBlock)
      ) {
        item.videoStatus =
          isFrameApprovedAndValid(latestFrame) && batch.autoChainBrollVideos !== false
            ? 'ready_to_generate'
            : 'waiting_approved_frame'
        item.lastVideoError = null
        item.updatedAt = reconcileNow
        mutated = true
      }
    }

    const beforeSig = JSON.stringify({
      approved: batch.approvedCount,
      generated: batch.generatedCount,
      rejected: batch.rejectedCount,
      pending: batch.pendingCount,
      brollCompleted: batch.brollVideosCompletedCount ?? 0,
      brollPaused: batch.brollVideosPausedCount ?? 0,
      brollError: batch.brollVideosErrorCount ?? 0,
      hasQueues: Boolean(batch.queues),
      statuses: batch.orderedSceneNumbers.map((n) => [
        batch.items[String(n)]?.status,
        batch.items[String(n)]?.videoStatus,
        batch.items[String(n)]?.ltxPrepStatus,
      ]),
    })

    const reconciledPhaseState = this.computeBatchPhaseState(batch, scenesByNum)
    recomputeFrameBatchCounters(
      batch,
      latestFrames,
      latestVideos,
      scenesByNum,
      this.activeRuntimes.get(runId),
      reconciledPhaseState,
    )
    if (reconciledPhaseState) {
      aiStudioRepository.updateRunStoryboardPhase(runId, reconciledPhaseState)
    }

    const allFramesApproved =
      batch.orderedSceneNumbers.length > 0 &&
      (reconciledPhaseState
        ? reconciledPhaseState.barrier.satisfied
        : batch.approvedCount === batch.orderedSceneNumbers.length)
    const allBrollVideosCompleted =
      batch.autoChainBrollVideos === false ||
      (batch.brollTotalScenes ?? 0) === (batch.brollVideosCompletedCount ?? 0)

    if (
      (batch.status === 'waiting_human_approval' || batch.status === 'paused') &&
      allFramesApproved &&
      allBrollVideosCompleted
    ) {
      batch.status = 'completed'
      batch.currentPhase = 'completed'
      batch.finishedAt = new Date().toISOString()
      batch.currentSceneNumber = null
      batch.currentSceneId = null
      batch.nextSceneNumber = null
      batch.nextSceneId = null
      batch.currentStageLabel =
        (batch.brollTotalScenes ?? 0) > 0 && batch.autoChainBrollVideos !== false
          ? `Concluído: ${batch.approvedCount}/${batch.totalTargets} frames aprovados e ${batch.brollVideosCompletedCount}/${batch.brollTotalScenes} vídeos B-roll concluídos.`
          : `Todos os ${batch.totalTargets} frames do storyboard estão concluídos e aprovados.`
      const donePhaseState = this.computeBatchPhaseState(batch, scenesByNum)
      recomputeFrameBatchCounters(batch, latestFrames, latestVideos, scenesByNum, undefined, donePhaseState)
      if (donePhaseState) {
        aiStudioRepository.updateRunStoryboardPhase(runId, donePhaseState)
      }
      mutated = true
    }

    const afterSig = JSON.stringify({
      approved: batch.approvedCount,
      generated: batch.generatedCount,
      rejected: batch.rejectedCount,
      pending: batch.pendingCount,
      brollCompleted: batch.brollVideosCompletedCount ?? 0,
      brollPaused: batch.brollVideosPausedCount ?? 0,
      brollError: batch.brollVideosErrorCount ?? 0,
      hasQueues: Boolean(batch.queues),
      statuses: batch.orderedSceneNumbers.map((n) => [
        batch.items[String(n)]?.status,
        batch.items[String(n)]?.videoStatus,
        batch.items[String(n)]?.ltxPrepStatus,
      ]),
    })

    if (mutated || beforeSig !== afterSig) {
      batch.updatedAt = new Date().toISOString()
      aiStudioRepository.saveSceneFrameBatch(batch)
    }

    return batch
  }

  async startBatch(input: Parameters<SceneFrameBatchService['startBatchUnlocked']>[0]): Promise<SceneFrameBatchRecord> {
    if (this.runsBeingLaunched.has(input.runId)) {
      throw new Error('Já existe um lote automático de frames/B-roll sendo iniciado para esta produção.')
    }
    const promise = this.startBatchUnlocked(input).finally(() => {
      if (this.runsBeingLaunched.get(input.runId) === promise) {
        this.runsBeingLaunched.delete(input.runId)
      }
    })
    this.runsBeingLaunched.set(input.runId, promise)
    return await promise
  }

  private async startBatchUnlocked(input: {
    runId: string
    ownerUserId: string
    approvalMode?: ReferenceBatchApprovalMode
    maxRetriesPerScene?: number
    scope?: SceneFrameBatchScope
    autoChainBrollVideos?: boolean
    /** Protocolo Piloto (Seção 14.3): registra horário da barreira e para sem liberar Fase 2 (Vídeos / GPU). */
    stopAtImageBarrier?: boolean
    /** Teto opcional de créditos por job repassado ao FlowPilot (0 = trava gratuita fail-closed). */
    maxCreditsPerJob?: number
    brollDownloadQuality?: 'original' | '1080p' | '4k'
    /** Lote conduzido pelo orquestrador do Modo Autônomo (pode ser retomado sozinho, com limite). */
    autonomousAdvancerOwned?: boolean
    /** Teto pago aprovado para os vídeos deste lote; persistido no lote e conferido antes de cada envio. */
    videoCreditBudget?: { maxCreditsPerJob: number; maxCreditsTotal: number }
    /** ID do pedido do chamador, persistido no lote para recuperação exata. */
    clientRequestId?: string
  }): Promise<SceneFrameBatchRecord> {
    if (input.videoCreditBudget && !isValidVideoCreditBudget(input.videoCreditBudget)) {
      throw new Error('CREDIT_BUDGET_INVALID: teto de créditos inválido.')
    }
    this.cancelAutoResumeTimer(input.runId)
    if (this.activeRunners.has(input.runId)) {
      throw new Error('Já existe um lote automático de frames/B-roll em execução para esta produção.')
    }
    if (this.callbacks.isAnotherFlowImageFlowActive?.(input.runId)) {
      throw new Error(
        'Já existe outra fila do Google Flow em execução para esta produção. Aguarde ou pause antes de iniciar o lote automático.',
      )
    }

    const run = aiStudioRepository.getRun(input.runId)
    if (!run || run.ownerUserId !== input.ownerUserId) {
      throw new Error('Produção AI Studio não encontrada ou inacessível.')
    }
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto musical não encontrado.')

    this.callbacks.ensureProjectWorkspaceFolder(project.id, run.id)
    this.callbacks.syncOfficialSingerSheet(run.id, project.id, project.channelId, input.ownerUserId)

    const allScenes = aiStudioRepository
      .listStoryboardScenes(run.id, input.ownerUserId)
      .sort((a, b) => a.sceneNumber - b.sceneNumber || a.editStartSec - b.editStartSec)

    const scope: SceneFrameBatchScope = input.scope ?? 'all_scenes'
    const autoChainBrollVideos = input.autoChainBrollVideos !== false
    const brollDownloadQuality = input.brollDownloadQuality ?? 'original'

    const scenes =
      scope === 'broll_only'
        ? allScenes.filter((s) => resolveStoryboardSceneCategory(s) === 'NARRATIVE_BROLL')
        : allScenes

    if (scenes.length === 0) {
      throw new Error(
        scope === 'broll_only'
          ? 'Nenhuma cena B-roll narrativo planejada no storyboard desta produção.'
          : 'Nenhuma cena planejada no storyboard. Planeje o storyboard antes de gerar os frames.',
      )
    }

    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, input.ownerUserId)
    if (!graphRec) {
      throw new Error('Mapa de referências visuais não encontrado para esta produção.')
    }

    const ledgerAnchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: input.ownerUserId,
      projectId: project.id,
      runId: run.id,
    })

    // 1. Reconciliação prévia obrigatória de jobs pendentes/incertos no FlowPilot antes de qualquer reenvio ou validação
    await this.waitForRunDispatchesToSettle(run.id)
    const preStartReconciliation = await this.executor
      .getFlowSceneService()
      .reconcilePendingLedgerEntriesWithRemoteJobs(run.id)
      .catch(() => null)
    if (preStartReconciliation && preStartReconciliation.checkedLedgerCount > 0) {
      logger.info('ai_studio.scene_frame_batch.pre_start_reconciliation', {
        runId: run.id,
        ...preStartReconciliation,
      })
    }

    // 2. Validação ao vivo obrigatória de modelos (imagem e vídeo) e custos na conta Google Flow antes do lote
    const preBatchCaps = await this.callbacks.refreshAccountCapabilitiesBeforeBatch?.().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err ?? '')
      if (
        msg.includes('FLOW_ACCOUNT_LIVE_VALIDATION_REQUIRED') ||
        msg.includes('FLOW_MODEL_UNAVAILABLE_LIVE')
      ) {
        throw err
      }
      return null
    })
    const chosenRunModel =
      run.productionConfig?.sceneImageModel?.trim() ||
      run.imageModel?.trim() ||
      DEFAULT_AI_STUDIO_IMAGE_MODEL
    const matchedPreBatchModel = preBatchCaps?.discoveredLive
      ? matchFlowModelOption(chosenRunModel, preBatchCaps.imageModels)
      : null
    const startedWithFreeModality = Boolean(
      matchedPreBatchModel?.pricingStatus === 'confirmed_free',
    )

    const chosenVideoModel = run.brollModel?.trim() || ''
    const matchedPreBatchVideoModel = preBatchCaps?.discoveredLive
      ? (chosenVideoModel
        ? matchFlowModelOption(chosenVideoModel, preBatchCaps.videoModels)
        : preBatchCaps.videoModels.find((m) => m.pricingStatus === 'confirmed_free')) ?? null
      : null
    const startedWithFreeVideoModality = Boolean(
      matchedPreBatchVideoModel?.pricingStatus === 'confirmed_free',
    )

    const approvalMode: ReferenceBatchApprovalMode = input.approvalMode ?? 'autonomous'
    const defaultRetries = approvalMode === 'autonomous' ? 5 : 3
    const maxRetriesPerScene = Math.max(1, Math.min(6, Math.floor(input.maxRetriesPerScene ?? defaultRetries)))
    const maxVideoAttempts = 2
    const latestFrames = getLatestFrameAssetMap(run.id, input.ownerUserId)
    const latestVideos = getLatestBrollVideoAssetMap(run.id, input.ownerUserId)
    const allRunAssets = aiStudioRepository.listSceneAssetsByRun(run.id, input.ownerUserId)
    const reqByScene = new Map(
      classifySceneImageRequirements({
        scenes,
        assets: allRunAssets,
        fileExists: safeDiskFileExists,
        getFileSize: safeDiskFileSize,
      }).map((r) => [r.sceneNumber, r]),
    )
    const scenesByNum = new Map(scenes.map((s) => [s.sceneNumber, s]))
    const now = new Date().toISOString()

    const items: Record<string, SceneFrameBatchItemState> = {}
    let hasAnyWork = false

    scenes.forEach((scene, idx) => {
      const category = resolveStoryboardSceneCategory(scene)
      const sceneId = resolveSceneCode(scene, category)
      const latest = latestFrames.get(scene.sceneNumber) ?? null
      const latestVid = latestVideos.get(scene.sceneNumber) ?? null
      const sceneReq = reqByScene.get(scene.sceneNumber) ?? null
      const frameExempt = sceneReq ? !sceneReq.requiresInitialFrame : false
      const alreadyApproved = isFrameApprovedAndValid(latest) || frameExempt
      const isAuthorizedT2v = Boolean(sceneReq?.isAuthorizedTextToVideo)
      const isExistingMedia = sceneReq?.reason === 'existing_approved_media'
      const videoAlreadyDone =
        category === 'NARRATIVE_BROLL' &&
        (isBrollVideoCompletedOnDisk(latestVid) || isExistingMedia)
      const pendingEligibleGuided =
        !frameExempt &&
        approvalMode === 'guided' &&
        isFramePendingOnDisk(latest) &&
        evaluateSceneFrameLtx25Eligibility(latest).qcDecision === 'approved'

      let initialVideoStatus: BrollVideoBatchItemStatus = 'not_applicable'
      if (category === 'NARRATIVE_BROLL') {
        if (videoAlreadyDone) {
          initialVideoStatus = 'skipped_already_completed'
        } else if (autoChainBrollVideos && (alreadyApproved || isAuthorizedT2v)) {
          initialVideoStatus = 'ready_to_generate'
          hasAnyWork = true
        } else {
          initialVideoStatus = 'waiting_approved_frame'
        }
      }

      if (!alreadyApproved && !pendingEligibleGuided) {
        hasAnyWork = true
      }

      const qc =
        latest?.qcReport && typeof latest.qcReport === 'object'
          ? (latest.qcReport as Record<string, unknown>)
          : null

      const decisionReason = frameExempt
        ? sceneReq?.reason === 'authorized_text_to_video'
          ? 'exempt_authorized_text_to_video'
          : sceneReq?.reason === 'existing_approved_media'
            ? 'exempt_existing_approved_media'
            : 'exempt_legacy_approved_video'
        : alreadyApproved
          ? 'Frame já aprovado e salvo no Atlas — pulado sem regenerar.'
          : isFramePendingOnDisk(latest)
            ? 'Frame já salvo no Atlas aguardando QC — será avaliado sem regenerar.'
            : null

      items[String(scene.sceneNumber)] = {
        sceneNumber: scene.sceneNumber,
        sceneId,
        category,
        orderIndex: idx,
        status: alreadyApproved
          ? 'skipped_already_approved'
          : pendingEligibleGuided
            ? 'waiting_human_approval'
            : 'pending',
        attempts: 0,
        maxAttempts: maxRetriesPerScene,
        currentJobId: null,
        providerJobId: null,
        latestAssetId: latest?.id ?? null,
        latestVersion: latest?.version ?? 0,
        lastError: null,
        lastQcScore: typeof qc?.overallScore === 'number' ? Math.round(qc.overallScore) : null,
        lastQcSummary: typeof qc?.summary === 'string' ? qc.summary.trim() : null,
        lastQcRejectionReasons: Array.isArray(qc?.rejectionReasons)
          ? qc.rejectionReasons.map((r) => String(r ?? '').trim()).filter(Boolean)
          : [],
        promptRevisedCount: 0,
        frameDownloadStatus: latest ? 'downloaded' : 'idle',
        videoStatus: initialVideoStatus,
        videoAttempts: 0,
        maxVideoAttempts,
        currentVideoJobId: null,
        videoProviderJobId: null,
        latestVideoAssetId: latestVid?.id ?? null,
        latestVideoVersion: latestVid?.version ?? 0,
        lastVideoError: null,
        lastVideoErrorCode: null,
        videoDownloadStatus: videoAlreadyDone ? 'downloaded' : 'idle',
        ltxPrepStatus:
          category === 'NARRATIVE_BROLL'
            ? 'not_applicable'
            : alreadyApproved
              ? 'ready'
              : 'waiting_frame',
        ltxPrepNote: null,
        framePipelineStage: alreadyApproved
          ? 'approved'
          : isFramePendingOnDisk(latest)
            ? 'saved_in_atlas'
            : 'queued',
        videoPipelineStage:
          category !== 'NARRATIVE_BROLL'
            ? undefined
            : videoAlreadyDone
              ? 'approved'
              : 'waiting_dependencies',
        lastDecisionReason: decisionReason,
        updatedAt: now,
      }
    })

    const hasBrollScenes = scenes.some((s) => resolveStoryboardSceneCategory(s) === 'NARRATIVE_BROLL')
    const batch: SceneFrameBatchRecord = {
      ...(input.autonomousAdvancerOwned ? { autonomousAdvancerOwned: true } : {}),
      batchId: `framebatch_${crypto.randomUUID()}`,
      ownerUserId: input.ownerUserId,
      projectId: project.id,
      runId: run.id,
      authorizationId: ledgerAnchor.id,
      approvalMode,
      scope,
      autoChainBrollVideos: input.stopAtImageBarrier ? false : autoChainBrollVideos,
      ...(input.stopAtImageBarrier ? { stopAtImageBarrier: true } : {}),
      ...(typeof input.maxCreditsPerJob === 'number' && Number.isFinite(input.maxCreditsPerJob) && input.maxCreditsPerJob >= 0
        ? { maxCreditsPerJob: input.maxCreditsPerJob }
        : {}),
      // O teto pago vale só para vídeos: uma imagem que este lote precise refazer continua travada em 0 crédito.
      ...(input.videoCreditBudget ? { videoCreditBudget: { ...input.videoCreditBudget }, maxCreditsPerJob: 0 } : {}),
      ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
      brollDownloadQuality,
      status: hasAnyWork ? 'running' : 'waiting_human_approval',
      currentPhase: hasAnyWork ? 'generating' : 'waiting_human_approval',
      currentSceneNumber: null,
      currentSceneId: null,
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: hasAnyWork
        ? hasBrollScenes && autoChainBrollVideos
          ? 'Fase 1 — Imagens: gerando e validando todas as imagens obrigatórias antes de iniciar os vídeos...'
          : `Fase 1 — Imagens: iniciando geração automática (${approvalMode === 'autonomous' ? 'Modo Autônomo · QC Visual IA' : 'Modo Guiado'})...`
        : 'Todos os frames disponíveis já foram gerados e aguardam revisão humana.',
      maxRetriesPerScene,
      orderedSceneNumbers: scenes.map((s) => s.sceneNumber),
      items,
      totalTargets: scenes.length,
      completedCount: 0,
      generatedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      pendingCount: 0,
      brollTotalScenes: 0,
      brollFramesPendingCount: 0,
      brollFramesApprovedCount: 0,
      brollVideosGeneratingCount: 0,
      brollVideosCompletedCount: 0,
      brollVideosErrorCount: 0,
      brollVideosPausedCount: 0,
      videosGeneratedInBatch: 0,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 0,
      downloadedMediaCount: 0,
      recoveredJobsCount: 0,
      ltxReadyScenesCount: 0,
      ltxTotalPerformanceScenes: 0,
      remoteWatchdogJobs: [],
      startedWithFreeModality,
      startedWithFreeVideoModality,
      startedAt: now,
      elapsedMs: 0,
      lastResumedAt: now,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      recentActivity: [],
      updatedAt: now,
    }

    const initialPhaseState = this.computeBatchPhaseState(batch, scenesByNum)
    recomputeFrameBatchCounters(batch, latestFrames, latestVideos, scenesByNum, undefined, initialPhaseState)
    const allFramesDone = initialPhaseState
      ? initialPhaseState.barrier.satisfied
      : batch.approvedCount === batch.totalTargets
    const allBrollVideosDone =
      !autoChainBrollVideos ||
      (batch.brollTotalScenes ?? 0) === (batch.brollVideosCompletedCount ?? 0)

    if (allFramesDone && !allBrollVideosDone && hasAnyWork) {
      batch.currentStageLabel =
        'Fase 2 — Vídeos: imagens concluídas — iniciando geração automática de vídeos no Google Flow...'
    }

    if (allFramesDone && allBrollVideosDone) {
      batch.status = 'completed'
      batch.currentPhase = 'completed'
      batch.finishedAt = now
      batch.currentStageLabel =
        (batch.brollTotalScenes ?? 0) > 0 && autoChainBrollVideos
          ? `Todos os ${batch.totalTargets} frames e ${batch.brollTotalScenes} vídeo(s) B-roll já estão concluídos. Nenhuma geração necessária.`
          : `Todos os ${batch.totalTargets} frames do storyboard já estão aprovados. Nenhuma geração necessária.`
      return this.persistAndNotify(batch, latestFrames, latestVideos, scenesByNum)
    }

    const firstNext = findNextQueuedScene(batch, latestFrames, latestVideos, null, allFramesDone)
    batch.nextSceneNumber = firstNext?.sceneNumber ?? null
    batch.nextSceneId = firstNext?.sceneId ?? null

    this.persistAndNotify(batch, latestFrames, latestVideos, scenesByNum)

    if (batch.status === 'running') {
      this.launchRunnerLoop(batch)
    }

    return batch
  }

  pauseBatch(runId: string, ownerUserId: string): SceneFrameBatchRecord {
    this.cancelAutoResumeTimer(runId)
    const batch = this.getReconciledBatch(runId, ownerUserId)
    if (!batch) {
      throw new Error('Nenhum lote automático de frames/B-roll encontrado para pausar.')
    }
    batch.nextAutoResumeAt = null
    this.governor.pauseRun(runId)
    this.governor.unregisterRunPhase(runId)
    this.governor.cancelWaiting(runId)
    const runner = this.activeRunners.get(runId)
    const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
    const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
    const scenesByNum = new Map(
      aiStudioRepository.listStoryboardScenes(runId, ownerUserId).map((s) => [s.sceneNumber, s]),
    )
    if (runner) {
      runner.pauseRequested = true
      batch.pauseReason = 'user'
      batch.currentStageLabel =
        'Pausa solicitada — preservando jobs remotos no Google Flow e pausando novas submissões...'
      return this.persistAndNotify(batch, latestFrames, latestVideos, scenesByNum)
    }
    if (batch.status === 'running' || batch.status === 'waiting_human_approval') {
      batch.status = 'paused'
      batch.pauseReason = 'user'
      batch.currentPhase = 'paused'
      batch.pausedAt = new Date().toISOString()
      batch.currentSceneNumber = null
      batch.currentSceneId = null
      batch.currentStageLabel = 'Lote pausado pelo usuário.'
      return this.persistAndNotify(batch, latestFrames, latestVideos, scenesByNum)
    }
    return batch
  }

  /**
   * Início/retomada são assíncronos (reconciliação + validação da conta levam segundos). Dois cliques em
   * "Retomar" nesse intervalo criavam dois executores do mesmo lote, cada um enviando a mesma cena
   * (B02 de "Abba, Pai", 2026-11-30). A segunda chamada agora apenas devolve o estado atual.
   */
  async resumeBatch(runId: string, ownerUserId: string): Promise<SceneFrameBatchRecord> {
    const existing = this.runsBeingLaunched.get(runId)
    if (existing) {
      return await existing
    }
    const promise = this.resumeBatchUnlocked(runId, ownerUserId).finally(() => {
      if (this.runsBeingLaunched.get(runId) === promise) {
        this.runsBeingLaunched.delete(runId)
      }
    })
    this.runsBeingLaunched.set(runId, promise)
    return await promise
  }

  private async resumeBatchUnlocked(runId: string, ownerUserId: string): Promise<SceneFrameBatchRecord> {
    if (this.activeRunners.has(runId)) {
      const cur = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
      if (cur) return cur
    }
    if (this.callbacks.isAnotherFlowImageFlowActive?.(runId)) {
      throw new Error(
        'Já existe outra fila do Google Flow em execução para esta produção. Pause-a antes de retomar o lote.',
      )
    }
    const batch = this.getReconciledBatch(runId, ownerUserId)
    if (!batch) {
      throw new Error('Nenhum lote salvo encontrado para retomar.')
    }
    if (batch.status === 'completed') return batch
    if (batch.status === 'cancelled') {
      throw new Error(
        'Este lote foi cancelado. Clique em "Gerar todos os frames automaticamente" para iniciar um novo lote.',
      )
    }

    this.cancelAutoResumeTimer(runId)
    const run = aiStudioRepository.getRun(runId)
    if (!run) throw new Error('Produção não encontrada para retomar lote.')
    const ledgerAnchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId,
      projectId: run.projectId,
      runId,
    })

    // 0. Envios de um executor anterior ainda em voo terminam antes da reconciliação, para que o job remoto
    // já esteja gravado no ledger e seja monitorado em vez de reenviado.
    await this.waitForRunDispatchesToSettle(runId)

    // 1. Reconciliação prévia obrigatória contra `GET /jobs` do FlowPilot ANTES da validação ao vivo e de qualquer reenvio:
    // vincula jobs que perderam providerJobId, identifica jobs já concluídos/ativos e impede duplicações!
    const preResumeReconciliation = await this.executor
      .getFlowSceneService()
      .reconcilePendingLedgerEntriesWithRemoteJobs(runId)
      .catch(() => null)
    if (preResumeReconciliation && (preResumeReconciliation.checkedLedgerCount > 0 || preResumeReconciliation.activeRemoteJobsCount > 0)) {
      logger.info('ai_studio.scene_frame_batch.pre_resume_reconciliation', {
        runId,
        ...preResumeReconciliation,
      })
    }

    // 2. Validação ao vivo obrigatória de modelos, benefícios, saldo e custos reais da conta conectada
    const preResumeCaps = await this.callbacks.refreshAccountCapabilitiesBeforeBatch?.().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err ?? '')
      if (
        msg.includes('FLOW_ACCOUNT_LIVE_VALIDATION_REQUIRED') ||
        msg.includes('FLOW_MODEL_UNAVAILABLE_LIVE')
      ) {
        throw err
      }
      return null
    })
    const wasPausedForPaidImage =
      (batch.errorMessage ?? '').includes('FREE_MODALITY_BECAME_PAID') ||
      Object.values(batch.items).some((it) => (it.lastError ?? '').includes('FREE_MODALITY_BECAME_PAID'))
    const wasPausedForPaidVideo = Object.values(batch.items).some(
      (it) => it.lastVideoErrorCode === 'FREE_MODALITY_BECAME_PAID',
    )
    const chosenRunModel = (
      run.productionConfig?.sceneImageModel?.trim() ||
      run.imageModel?.trim() ||
      DEFAULT_AI_STUDIO_IMAGE_MODEL
    ).toLowerCase()
    const matchedResumeModel = preResumeCaps?.discoveredLive
      ? preResumeCaps.imageModels.find((m) => m.id.toLowerCase() === chosenRunModel) ?? null
      : null
    if (wasPausedForPaidImage) {
      batch.startedWithFreeModality = false
    } else if (matchedResumeModel?.pricingStatus === 'confirmed_free') {
      batch.startedWithFreeModality = true
    } else if (batch.startedWithFreeModality && matchedResumeModel?.pricingStatus === 'confirmed_paid') {
      batch.startedWithFreeModality = false
    }

    const chosenVideoModel = (run.brollModel?.trim() || '').toLowerCase()
    const matchedResumeVideoModel = preResumeCaps?.discoveredLive
      ? (chosenVideoModel
        ? preResumeCaps.videoModels.find(
          (m) =>
            m.id.toLowerCase() === chosenVideoModel || m.label.toLowerCase() === chosenVideoModel,
        )
        : preResumeCaps.videoModels.find((m) => m.pricingStatus === 'confirmed_free')) ?? null
      : null
    if (wasPausedForPaidVideo) {
      batch.startedWithFreeVideoModality = false
    } else if (matchedResumeVideoModel?.pricingStatus === 'confirmed_free') {
      batch.startedWithFreeVideoModality = true
    } else if (
      batch.startedWithFreeVideoModality &&
      matchedResumeVideoModel?.pricingStatus === 'confirmed_paid'
    ) {
      batch.startedWithFreeVideoModality = false
    }

    const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
    const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
    const scenesByNum = new Map(
      aiStudioRepository.listStoryboardScenes(runId, ownerUserId).map((s) => [s.sceneNumber, s]),
    )
    const autoChain = batch.autoChainBrollVideos !== false
    const now = new Date().toISOString()

    batch.authorizationId = ledgerAnchor.id
    batch.status = 'running'
    batch.pauseReason = null
    batch.nextAutoResumeAt = null
    batch.lastStopReasonDetail = null
    batch.currentPhase = 'watchdog_reconciling'
    batch.pausedAt = null
    batch.finishedAt = null
    batch.errorMessage = null
    batch.lastResumedAt = now
    batch.currentStageLabel =
      'Retomando filas independentes e reconciliando jobs remotos no Google Flow sem duplicação...'

    const allAssetsForResume = aiStudioRepository
      .listSceneAssetsByRun(runId, ownerUserId)
      .filter((a) => a.assetRole === 'frame_image')

    for (const sceneNum of batch.orderedSceneNumbers) {
      const item = batch.items[String(sceneNum)]
      if (!item) continue
      const latest = latestFrames.get(sceneNum) ?? null
      const latestVid = latestVideos.get(sceneNum) ?? null

      if (isFrameApprovedAndValid(latest)) {
        item.status =
          item.status === 'skipped_already_approved' ? 'skipped_already_approved' : 'approved'
        item.latestAssetId = latest!.id
        item.latestVersion = latest!.version
        item.lastError = null
      } else if (
        item.status === 'failed' ||
        item.status === 'rejected' ||
        (batch.approvalMode === 'autonomous' && item.status === 'waiting_human_approval')
      ) {
        // Antes de reenviar um frame previamente reprovado (ex.: V04 com 6 versões ou V11 com 7 versões),
        // analisa o histórico completo de versões e aplica a próxima estratégia inteligente NÃO tentada!
        const sceneRow = scenesByNum.get(sceneNum)
        const sceneVersions = allAssetsForResume
          .filter((a) => a.sceneNumber === sceneNum)
          .sort((a, b) => b.version - a.version)
        const hasRejectedHistory =
          item.status === 'rejected' ||
          sceneVersions.some((v) => v.approvalStatus === 'rejected')

        if (hasRejectedHistory && sceneRow) {
          const attrs = sceneRow.attributes ?? {}
          const priorVersions: PriorSceneVersionEvidence[] = sceneVersions.map((v) => {
            const q = (v.qcReport as Record<string, unknown> | null) ?? {}
            const strategyMatch = String(v.promptUsed ?? '').match(
              /ATLAS AUTONOMOUS CORRECTION STRATEGY \[([^\]]+)\]/i,
            )
            return {
              version: v.version,
              approvalStatus: v.approvalStatus,
              promptUsed: v.promptUsed,
              qcSummary: typeof q.summary === 'string' ? q.summary : null,
              qcRejectionReasons: Array.isArray(q.rejectionReasons)
                ? q.rejectionReasons.map((r) => String(r ?? '').trim()).filter(Boolean)
                : [],
              strategyIdUsed: strategyMatch?.[1] ?? null,
            }
          })
          const strategyPlan = planIntelligentImageCorrection({
            sceneId: item.sceneId,
            sceneNumber: sceneNum,
            sceneCategory: item.category,
            currentPrompt: sceneRow.flowPrompt || '',
            pertinentRefIds: item.adjustedPertinentRefIds ?? asStringList(attrs.referenceIds),
            framing: typeof attrs.framing === 'string' ? attrs.framing : null,
            cameraAngle: typeof attrs.cameraAngle === 'string' ? attrs.cameraAngle : null,
            participants: asStringList(attrs.participants),
            instruments: asStringList(attrs.instruments),
            latestRejectionReasons: item.lastQcRejectionReasons ?? [],
            latestQcSummary: item.lastQcSummary,
            priorVersions,
            triedStrategyIds: item.triedCorrectionStrategyIds ?? [],
          })
          if (strategyPlan.exhausted) {
            item.status = 'rejected'
            item.lastDecisionReason = 'strategies_exhausted'
            item.lastError = strategyPlan.attemptSummary
          } else {
            if (strategyPlan.adjustedPrompt && strategyPlan.adjustedPrompt !== (sceneRow.flowPrompt || '').trim()) {
              aiStudioRepository.updateStoryboardScenePrompt({
                runId,
                sceneNumber: sceneNum,
                flowPrompt: strategyPlan.adjustedPrompt,
              })
              item.promptRevisedCount += 1
            }
            item.lastCorrectionStrategyId = strategyPlan.strategyId
            item.lastCorrectionStrategyLabel = strategyPlan.strategyLabel
            item.triedCorrectionStrategyIds = [
              ...new Set([...(item.triedCorrectionStrategyIds ?? []), strategyPlan.strategyId]),
            ]
            if (strategyPlan.adjustedRefIds.length > 0) {
              item.adjustedPertinentRefIds = strategyPlan.adjustedRefIds
            }
            item.status = 'pending'
            item.attempts = Math.min(item.attempts, Math.max(0, item.maxAttempts - 1))
            item.lastDecisionReason = `resume_strategy:${strategyPlan.strategyId}`
            item.lastError = null
          }
        } else {
          item.status = 'pending'
          item.attempts = Math.min(item.attempts, Math.max(0, item.maxAttempts - 1))
          item.lastError = null
        }
      }

      if (item.category === 'NARRATIVE_BROLL') {
        if (isBrollVideoCompletedOnDisk(latestVid)) {
          item.videoStatus =
            item.videoStatus === 'skipped_already_completed'
              ? 'skipped_already_completed'
              : 'completed'
          item.lastVideoError = null
          item.lastVideoErrorCode = null
        } else if (
          autoChain &&
          isFrameApprovedAndValid(latest) &&
          (item.videoNotRenderedStrikes ?? 0) < MAX_BROLL_VIDEO_TOTAL_NOT_RENDERED_STRIKES &&
          (item.videoStatus === 'paused_needs_intervention' ||
            item.videoStatus === 'error' ||
            item.videoStatus === 'waiting_approved_frame' ||
            !item.videoStatus)
        ) {
          item.videoStatus = 'ready_to_generate'
          item.videoAttempts = Math.min(
            item.videoAttempts ?? 0,
            Math.max(0, (item.maxVideoAttempts ?? 2) - 1),
          )
          item.lastVideoError = null
          item.lastVideoErrorCode = null
        }
      }
      item.updatedAt = now
    }

    this.persistAndNotify(batch, latestFrames, latestVideos, scenesByNum)
    this.launchRunnerLoop(batch)
    return batch
  }

  cancelBatch(runId: string, ownerUserId: string): SceneFrameBatchRecord {
    this.cancelAutoResumeTimer(runId)
    const batch = this.getReconciledBatch(runId, ownerUserId)
    if (!batch) {
      throw new Error('Nenhum lote encontrado para cancelar.')
    }
    batch.nextAutoResumeAt = null
    const runner = this.activeRunners.get(runId)
    if (runner) {
      runner.cancelRequested = true
    }
    const now = new Date().toISOString()
    if (batch.lastResumedAt && batch.status === 'running') {
      const delta = Math.max(0, Date.now() - Date.parse(batch.lastResumedAt))
      if (Number.isFinite(delta)) batch.elapsedMs += delta
    }
    batch.status = 'cancelled'
    batch.currentPhase = 'cancelled'
    batch.currentSceneNumber = null
    batch.currentSceneId = null
    batch.nextSceneNumber = null
    batch.nextSceneId = null
    batch.finishedAt = now
    batch.currentStageLabel =
      'Lote cancelado pelo usuário. Frames já aprovados e vídeos concluídos foram preservados.'

    for (const sceneNum of batch.orderedSceneNumbers) {
      const item = batch.items[String(sceneNum)]
      if (!item) continue
      if (
        item.status === 'pending' ||
        item.status === 'evaluating_existing' ||
        item.status === 'generating' ||
        item.status === 'qc_reviewing'
      ) {
        item.status = 'cancelled'
        item.updatedAt = now
      }
      if (
        item.category === 'NARRATIVE_BROLL' &&
        (item.videoStatus === 'waiting_approved_frame' ||
          item.videoStatus === 'ready_to_generate' ||
          item.videoStatus === 'generating')
      ) {
        item.videoStatus = 'cancelled'
        item.updatedAt = now
      }
    }

    const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
    const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
    const scenesByNum = new Map(
      aiStudioRepository.listStoryboardScenes(runId, ownerUserId).map((s) => [s.sceneNumber, s]),
    )
    return this.persistAndNotify(batch, latestFrames, latestVideos, scenesByNum)
  }

  private launchRunnerLoop(batch: SceneFrameBatchRecord): void {
    if (this.activeRunners.has(batch.runId)) {
      // Nunca dois executores para o mesmo lote: o existente continua dono das filas e dos watchdogs.
      logger.warn('ai_studio.scene_frame_batch.second_runner_prevented', { batchId: batch.batchId, runId: batch.runId })
      return
    }
    const control = { pauseRequested: false, cancelRequested: false }
    this.activeRunners.set(batch.runId, control)

    void this.runMultiQueueCoordinator(batch.batchId, batch.runId, batch.ownerUserId, control)
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        logger.error('ai_studio.scene_frame_batch.crashed', {
          batchId: batch.batchId,
          runId: batch.runId,
          error: msg,
        })
        const latest = aiStudioRepository.getSceneFrameBatch(batch.batchId)
        if (latest && latest.status === 'running') {
          latest.status = 'failed'
          latest.currentPhase = 'failed'
          latest.errorMessage = msg
          latest.currentSceneNumber = null
          latest.currentSceneId = null
          latest.currentStageLabel = `Erro inesperado no lote: ${msg}`
          latest.finishedAt = new Date().toISOString()
          this.persistAndNotify(
            latest,
            getLatestFrameAssetMap(batch.runId, batch.ownerUserId),
            getLatestBrollVideoAssetMap(batch.runId, batch.ownerUserId),
          )
        }
      })
      .finally(() => {
        this.activeRunners.delete(batch.runId)
        this.activeRuntimes.delete(batch.runId)
        this.governor.unregisterRunPhase(batch.runId)
      })
  }

  private addElapsedSlice(batch: SceneFrameBatchRecord): void {
    if (!batch.lastResumedAt) return
    const nowMs = Date.now()
    const fromMs = Date.parse(batch.lastResumedAt)
    if (Number.isFinite(fromMs) && nowMs >= fromMs) {
      batch.elapsedMs += nowMs - fromMs
    }
    batch.lastResumedAt = new Date(nowMs).toISOString()
  }

  /**
   * Coordenador multi-fila não-bloqueante:
   * - Fila 1: `images` (submissão assíncrona de frames no FlowPilot, sem travar durante polling/download/QC)
   * - Fila 2: `qc` (avaliação visual multimodal paralela de frames pendentes em disco ou recém-baixados)
   * - Fila 3: `brollVideos` (submissão assíncrona de vídeos B-roll no Veo com timeout 30 min Lower Priority)
   * - Fila 4: `downloads` (download, validação `ffprobe`/binária e recuperação automática de mídias)
   * - Fila 5: `ltxPrep` (preparação contínua das performances vocais/instrumentais para LTX-2.5)
   * - Watchdog: reconciliação prévia obrigatória + monitoramento individual de cada job remoto sem duplicação.
   */
  private async runMultiQueueCoordinator(
    batchId: string,
    runId: string,
    ownerUserId: string,
    control: { pauseRequested: boolean; cancelRequested: boolean },
  ): Promise<void> {
    const batch = aiStudioRepository.getSceneFrameBatch(batchId)
    if (!batch) return

    const flowSceneService = this.executor.getFlowSceneService()
    const autoChain = batch.autoChainBrollVideos !== false
    const interSceneDelayMs = this.callbacks.interSceneDelayMs ?? 350
    const rateLimitBaseBackoffMs = this.callbacks.rateLimitBaseBackoffMs ?? 12_000
    const watchdogPollIntervalMs =
      this.callbacks.watchdogPollIntervalMs ?? Math.min(flowSceneService.getPollIntervalMs(), 1_000)
    const remoteReconciliationIntervalMs = Math.max(
      20,
      this.callbacks.remoteReconciliationIntervalMs ?? DEFAULT_REMOTE_RECONCILIATION_INTERVAL_MS,
    )

    const capsSnapshot = await flowSceneService
      .getProviderCapabilitiesSnapshot({ forceRefresh: false, probeMode: 'quick' })
      .catch(() => null)
    let isLocalHttpProvider = capsSnapshot?.providerKind === 'local_http'
    const resolveProjectLane = () =>
      isLocalHttpProvider
        ? aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)?.flowProjectId ?? undefined
        : undefined
    const providerMaxConcurrency = Math.min(5, Math.max(1, capsSnapshot?.maxConcurrency ?? 1))
    const providerSameProjectImageConcurrency = Math.min(
      providerMaxConcurrency,
      Math.max(1, capsSnapshot?.sameProjectImageConcurrency ?? 1),
    )
    this.governor.resumeRun(runId)
    if (capsSnapshot?.connected) {
      this.governor.syncProviderReportedCapacity(
        providerMaxConcurrency,
        isLocalHttpProvider ? providerSameProjectImageConcurrency : undefined,
      )
    }

    const runtime: MultiQueueRuntimeTelemetry = {
      waitingGovernorImageScenes: new Set<number>(),
      submittingImageScenes: new Set<number>(),
      submittingVideoScenes: new Set<number>(),
      activeQcScenes: new Set<number>(),
      watchdogJobs: new Map<string, TrackedWatchdogJob>(),
      reconciliationTargets: new Map<string, TrackedReconciliationTarget>(),
      reconciliationInProgress: false,
      downloadQueue: [],
      activeDownloads: new Map<string, PendingDownloadTask>(),
      downloadFailedCount: 0,
      providerMaxConcurrency,
      externalRemoteBusyCount: 0,
      ltxPrepActive: false,
    }
    this.activeRuntimes.set(runId, runtime)

    // Capacidade viva do FlowPilot: relida periodicamente (mais cedo quando o início não encontrou o FlowPilot
    // conectado). Só AJUSTA o teto deste lote; o FlowDispatchGovernor global continua arbitrando as raias reais.
    const capacityRefreshConnectedMs = Math.max(20, this.callbacks.providerCapacityRefreshIntervalMs ?? 60_000)
    const capacityRefreshDisconnectedMs = Math.max(
      20,
      Math.min(capacityRefreshConnectedMs, this.callbacks.providerCapacityRefreshIntervalMs ?? 10_000),
    )
    let lastCapacityRefreshAtMs = Date.now()
    let lastCapacityProbeConnected = Boolean(capsSnapshot?.connected)
    const refreshProviderConcurrency = async (): Promise<void> => {
      const nowMs = Date.now()
      const intervalMs = lastCapacityProbeConnected ? capacityRefreshConnectedMs : capacityRefreshDisconnectedMs
      if (nowMs - lastCapacityRefreshAtMs < intervalMs) return
      lastCapacityRefreshAtMs = nowMs
      const fresh = await flowSceneService
        .getProviderCapabilitiesSnapshot({ forceRefresh: false, probeMode: 'quick' })
        .catch(() => null)
      if (!fresh?.connected) {
        lastCapacityProbeConnected = false
        return
      }
      lastCapacityProbeConnected = true
      isLocalHttpProvider = fresh.providerKind === 'local_http'
      const nextMax = Math.min(5, Math.max(1, fresh.maxConcurrency ?? 1))
      const nextSameProject = Math.min(nextMax, Math.max(1, fresh.sameProjectImageConcurrency ?? 1))
      this.governor.syncProviderReportedCapacity(nextMax, isLocalHttpProvider ? nextSameProject : undefined)
      const previousMax = runtime.providerMaxConcurrency
      if (nextMax === previousMax) return
      runtime.providerMaxConcurrency = nextMax
      batch.providerMaxConcurrency = nextMax
      if (nextMax > 1) {
        // Em multi-raia os jobs de outras produções já são contados pelo governador global.
        runtime.externalRemoteBusyCount = 0
      } else if (runtime.watchdogJobs.size === 0) {
        const externalJobs = await flowSceneService.listActiveRemoteFlowJobs().catch(() => [])
        runtime.externalRemoteBusyCount = externalJobs.length
      }
      logger.info('ai_studio.scene_frame_batch.provider_concurrency_refreshed', {
        runId,
        batchId,
        previousMax,
        nextMax,
        sameProjectImageConcurrency: nextSameProject,
      })
    }

    let barrierSatisfiedNotified = false
    const locallyPreparedPerfScenes = new Set<number>()
    const auto4kUpgradeEnabled =
      isLocalHttpProvider &&
      process.env.ATLAS_DISABLE_AUTO_4K_UPGRADE !== '1' &&
      (process.env.VITEST !== 'true' || this.callbacks.enableAuto4kUpgrade === true) &&
      typeof flowSceneService.upgradeApprovedSceneFrameTo4k === 'function'
    const scheduled4kAssetIds = new Set<string>()

    const enqueueBackground4kUpgrade = (sceneNum: number, assetId: string) => {
      if (!auto4kUpgradeEnabled || scheduled4kAssetIds.has(assetId)) return
      const item = batch.items[String(sceneNum)]
      const resolvedOrigin =
        typeof flowSceneService.resolveSceneFrameFlowOrigin === 'function'
          ? flowSceneService.resolveSceneFrameFlowOrigin({
              ownerUserId,
              runId,
              sceneNumber: sceneNum,
              assetId,
            })
          : null
      const remoteMediaId = item?.frameRemoteMediaId?.trim() || resolvedOrigin?.remoteMediaId || ''
      const flowProjectId = item?.frameFlowProjectId?.trim() || resolvedOrigin?.flowProjectId || resolveProjectLane() || ''
      if (!item || !remoteMediaId || !flowProjectId) return
      scheduled4kAssetIds.add(assetId)
      const sceneId = item.sceneId
      sharedBackground4kUpgradeCoordinator.enqueue({
        dedupeKey: remoteMediaId,
        isCancelled: () => control.cancelRequested,
        run: async () => {
          const res = await flowSceneService.upgradeApprovedSceneFrameTo4k({
            ownerUserId,
            projectId: batch.projectId,
            runId,
            assetId,
            sceneId,
            remoteMediaId,
            flowProjectId,
          })
          if (res.upgraded) {
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId,
              phase: 'auto_approved',
              message: `Frame ${sceneId} atualizado para alta resolução (${res.width}×${res.height}) em segundo plano.`,
            })
            syncAndPersist(true)
          }
        },
      })
    }

    // Backfill 4K ao iniciar/retomar lote: qualquer frame já salvo com resolução < 3000px que possua
    // remoteMediaId + flowProjectId entra automaticamente na fila de upgrade 4K em segundo plano.
    if (auto4kUpgradeEnabled) {
      const existingFramesFor4k = getLatestFrameAssetMap(runId, ownerUserId)
      for (const sceneNum of batch.orderedSceneNumbers) {
        const latestExisting = existingFramesFor4k.get(sceneNum)
        if (!latestExisting || !latestExisting.localPath) continue
        if (Math.max(latestExisting.width ?? 0, latestExisting.height ?? 0) >= 3000) continue
        enqueueBackground4kUpgrade(sceneNum, latestExisting.id)
      }
    }

    const rateLimitBackoffsByImageScene = new Map<number, number>()
    const rateLimitBackoffsByVideoScene = new Map<number, number>()
    const pipelineFallbackRetriesByScene = new Map<number, number>()
    const imageCooldownUntilByScene = new Map<number, number>()
    const videoCooldownUntilByScene = new Map<number, number>()
    const MAX_SURGICAL_EDIT_ATTEMPTS_PER_SCENE = 2
    const surgicalEditAttemptsByScene = new Map<number, number>()
    const pendingSurgicalEditByScene = new Map<
      number,
      {
        sourceMediaId: string
        flowProjectId: string
        instruction: string
        targetRefKinds: SurgicalEditTargetRefKind[]
        failedCategories: string[]
      }
    >()

    let globalProviderCooldownUntilMs = 0
    let lastProviderSubmitAtMs = 0
    let hardPaused = false
    let wakeResolve: (() => void) | null = null

    const wakeCoordinator = () => {
      if (wakeResolve) {
        const fn = wakeResolve
        wakeResolve = null
        // Yield de macrotask (0ms) impede starvation do event loop em retentativas síncronas/microtask
        setTimeout(fn, 0)
      }
    }

    const getScenesMap = () =>
      new Map(
        aiStudioRepository.listStoryboardScenes(runId, ownerUserId).map((s) => [s.sceneNumber, s]),
      )

    const hasAnyInFlightImageWork = (): boolean =>
      runtime.waitingGovernorImageScenes.size > 0 ||
      runtime.submittingImageScenes.size > 0 ||
      runtime.activeQcScenes.size > 0 ||
      [...runtime.watchdogJobs.values()].some((w) => w.kind === 'frame_image') ||
      [...runtime.reconciliationTargets.values()].some((t) => t.kind === 'frame_image') ||
      runtime.downloadQueue.some(
        (d) => d.kind === 'frame_image' || d.kind === 'recovered_frame_image',
      ) ||
      [...runtime.activeDownloads.values()].some(
        (d) => d.kind === 'frame_image' || d.kind === 'recovered_frame_image',
      )

    const evaluateBarrierNow = (): {
      satisfied: boolean
      phaseState: ProductionStoryboardPhaseState | null
    } => {
      const scenesByNum = getScenesMap()
      const phaseState = this.computeBatchPhaseState(batch, scenesByNum)
      if (!phaseState) return { satisfied: false, phaseState: null }
      if (hasAnyInFlightImageWork()) {
        return { satisfied: false, phaseState }
      }
      return { satisfied: phaseState.barrier.satisfied, phaseState }
    }

    const isImageBarrierSatisfiedNow = (): boolean => evaluateBarrierNow().satisfied

    const triggerLocalPerformancePrep = (sceneNum: number) => {
      if (!this.callbacks.preparePerformanceSceneLocally) return
      if (locallyPreparedPerfScenes.has(sceneNum)) return
      const item = batch.items[String(sceneNum)]
      if (!item || item.category === 'NARRATIVE_BROLL') return
      locallyPreparedPerfScenes.add(sceneNum)
      runtime.ltxPrepActive = true
      void this.callbacks
        .preparePerformanceSceneLocally({
          runId,
          ownerUserId,
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
        })
        .then((res) => {
          item.ltxPrepStatus = 'ready'
          if (res?.note) {
            item.ltxPrepNote = res.note
          } else if (res?.preparedAudio) {
            item.ltxPrepNote = 'Áudio WAV + prompt LTX preparados localmente — aguardando barreira de imagens para GPU'
          }
          item.updatedAt = new Date().toISOString()
        })
        .catch((err) => {
          locallyPreparedPerfScenes.delete(sceneNum)
          logger.warn('ai_studio.scene_frame_batch.local_perf_prep_failed', {
            runId,
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            error: err instanceof Error ? err.message : String(err),
          })
        })
        .finally(() => {
          runtime.ltxPrepActive = false
        })
    }

    const syncAndPersist = (updateStageLabel = false) => {
      this.addElapsedSlice(batch)
      const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
      const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
      const scenesByNum = getScenesMap()
      const barrierReadyNow = isImageBarrierSatisfiedNow()

      if (updateStageLabel && batch.status === 'running') {
        const parts: string[] = []
        if (runtime.submittingImageScenes.size > 0) {
          const ids = [...runtime.submittingImageScenes]
            .map((n) => batch.items[String(n)]?.sceneId)
            .filter(Boolean)
          parts.push(`Imagens: ${ids.join(', ')}`)
        } else {
          const imgWatch = [...runtime.watchdogJobs.values()].filter(
            (w) => w.kind === 'frame_image' && !w.generationFinished,
          )
          if (imgWatch.length > 0) {
            parts.push(`Imagens: ${imgWatch.map((w) => w.sceneId).join(', ')}`)
          }
        }
        if (runtime.activeQcScenes.size > 0) {
          const ids = [...runtime.activeQcScenes]
            .map((n) => batch.items[String(n)]?.sceneId)
            .filter(Boolean)
          parts.push(`QC: ${ids.join(', ')}`)
        }
        const vidWatch = [...runtime.watchdogJobs.values()].filter((w) => w.kind === 'broll_video')
        if (vidWatch.length > 0 || runtime.submittingVideoScenes.size > 0) {
          const ids = [
            ...[...runtime.submittingVideoScenes].map((n) => batch.items[String(n)]?.sceneId),
            ...vidWatch.map((w) => w.sceneId),
          ].filter(Boolean)
          parts.push(`Veo: ${[...new Set(ids)].join(', ')}`)
        }
        if (runtime.activeDownloads.size > 0) {
          const ids = [...runtime.activeDownloads.values()].map((d) => d.sceneId)
          parts.push(`Download: ${ids.join(', ')}`)
        }
        if (runtime.reconciliationInProgress || runtime.reconciliationTargets.size > 0) {
          const ids = [...runtime.reconciliationTargets.values()].map((t) => t.sceneId)
          if (ids.length > 0) {
            parts.push(`Reconciliação Flow: ${[...new Set(ids)].join(', ')}`)
          } else if (runtime.reconciliationInProgress) {
            parts.push('Reconciliação Flow')
          }
        }
        if (parts.length > 0) {
          const phasePrefix = barrierReadyNow ? 'Fase 2 (Vídeos)' : 'Fase 1 (Imagens)'
          batch.currentStageLabel = `${phasePrefix} — ${parts.join(' · ')}`
        }
      }

      const nextPlanned = findNextQueuedScene(
        batch,
        latestFrames,
        latestVideos,
        batch.currentSceneNumber,
        barrierReadyNow,
      )
      batch.nextSceneNumber = nextPlanned?.sceneNumber ?? null
      batch.nextSceneId = nextPlanned?.sceneId ?? null
      this.persistAndNotify(batch, latestFrames, latestVideos, scenesByNum, runtime)
    }

    const isSceneImageInFlight = (sceneNum: number): boolean =>
      this.isProviderDispatchInFlight(runId, 'image', sceneNum) ||
      runtime.waitingGovernorImageScenes.has(sceneNum) ||
      runtime.submittingImageScenes.has(sceneNum) ||
      runtime.activeQcScenes.has(sceneNum) ||
      [...runtime.watchdogJobs.values()].some(
        (j) => j.kind === 'frame_image' && j.sceneNumber === sceneNum,
      ) ||
      [...runtime.reconciliationTargets.values()].some(
        (t) => t.kind === 'frame_image' && t.sceneNumber === sceneNum,
      ) ||
      runtime.downloadQueue.some(
        (d) =>
          (d.kind === 'frame_image' || d.kind === 'recovered_frame_image') &&
          d.sceneNumber === sceneNum,
      ) ||
      [...runtime.activeDownloads.values()].some(
        (d) =>
          (d.kind === 'frame_image' || d.kind === 'recovered_frame_image') &&
          d.sceneNumber === sceneNum,
      )

    const isSceneVideoInFlight = (sceneNum: number): boolean =>
      this.isProviderDispatchInFlight(runId, 'video', sceneNum) ||
      runtime.submittingVideoScenes.has(sceneNum) ||
      [...runtime.watchdogJobs.values()].some(
        (j) => j.kind === 'broll_video' && j.sceneNumber === sceneNum,
      ) ||
      [...runtime.reconciliationTargets.values()].some(
        (t) => t.kind === 'broll_video' && t.sceneNumber === sceneNum,
      ) ||
      runtime.downloadQueue.some(
        (d) =>
          (d.kind === 'broll_video' || d.kind === 'recovered_broll_video') &&
          d.sceneNumber === sceneNum,
      ) ||
      [...runtime.activeDownloads.values()].some(
        (d) =>
          (d.kind === 'broll_video' || d.kind === 'recovered_broll_video') &&
          d.sceneNumber === sceneNum,
      )

    const markBrollReadyIfEligible = (
      item: SceneFrameBatchItemState,
      latestVideos: Map<number, AiStudioSceneAssetRecord>,
    ): boolean => {
      if (!autoChain || item.category !== 'NARRATIVE_BROLL') return false
      if (isBrollVideoCompletedOnDisk(latestVideos.get(item.sceneNumber))) {
        item.videoStatus = 'completed'
        return false
      }
      if (
        item.videoStatus === 'generating' ||
        item.videoStatus === 'paused_needs_intervention' ||
        item.videoStatus === 'error'
      ) {
        return false
      }
      item.videoStatus = 'ready_to_generate'
      item.videoPipelineStage = isImageBarrierSatisfiedNow() ? 'queued' : 'waiting_dependencies'
      item.lastVideoError = null
      item.lastVideoErrorCode = null
      return true
    }

    const hasOtherPendingBatchWork = (excludeSceneNum?: number, excludeKind?: 'frame_image' | 'broll_video'): boolean => {
      if (
        runtime.submittingImageScenes.size > 0 ||
        runtime.submittingVideoScenes.size > 0 ||
        runtime.activeQcScenes.size > 0 ||
        runtime.watchdogJobs.size > 0 ||
        runtime.downloadQueue.length > 0 ||
        runtime.activeDownloads.size > 0
      ) {
        return true
      }
      const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
      const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
      for (const n of batch.orderedSceneNumbers) {
        const it = batch.items[String(n)]
        if (!it) continue
        if (!(excludeSceneNum === n && excludeKind === 'frame_image')) {
          if (
            !isFrameApprovedAndValid(latestFrames.get(n)) &&
            it.status !== 'approved' &&
            it.status !== 'skipped_already_approved' &&
            it.status !== 'cancelled' &&
            it.status !== 'rejected' &&
            it.status !== 'failed' &&
            !(batch.approvalMode === 'guided' && it.status === 'waiting_human_approval')
          ) {
            return true
          }
        }
        if (
          autoChain &&
          it.category === 'NARRATIVE_BROLL' &&
          !(excludeSceneNum === n && excludeKind === 'broll_video')
        ) {
          if (
            !isBrollVideoCompletedOnDisk(latestVideos.get(n)) &&
            isFrameApprovedAndValid(latestFrames.get(n)) &&
            it.videoStatus === 'ready_to_generate'
          ) {
            return true
          }
        }
      }
      return false
    }

    const applyReconciliationOutcome = (params: {
      entry: AiStudioCostLedgerEntry
      item: SceneFrameBatchItemState
      sceneNum: number
      isVideo: boolean
      matchedJobId: string | null
      reconciled: ReconciledLedgerFlowJobOutcome
      latestFrames: Map<number, AiStudioSceneAssetRecord>
      isPeriodicCheck?: boolean
    }): void => {
      const { entry, item, sceneNum, isVideo, matchedJobId, reconciled, latestFrames } = params
      const providerJobId = reconciled.providerJobId
      const nowMs = Date.now()
      const nowIso = new Date(nowMs).toISOString()
      const existingTarget = runtime.reconciliationTargets.get(entry.requestId) ?? null
      const modelStr =
        typeof entry.metadata?.model === 'string' && entry.metadata.model.trim()
          ? entry.metadata.model.trim()
          : null
      const createdAtMs = Number.isFinite(Date.parse(entry.createdAt))
        ? Date.parse(entry.createdAt)
        : nowMs
      const timeoutMs = isVideo
        ? resolveFlowVideoPollTimeoutMs(modelStr, flowSceneService.getMaxPollTimeoutOverrideMs())
        : resolveFlowImagePollTimeoutMs(flowSceneService.getMaxPollTimeoutOverrideMs())
      const resolvedFlowProjectId =
        reconciled.flowProjectId ||
        existingTarget?.flowProjectId ||
        (isVideo ? item.videoFlowProjectId : item.frameFlowProjectId) ||
        null
      const resolvedFlowProjectUrl =
        reconciled.flowProjectUrl ||
        existingTarget?.flowProjectUrl ||
        buildFlowProjectUrl(resolvedFlowProjectId)
      const resolvedStartFrameFileName =
        reconciled.startFrameFileName || existingTarget?.startFrameFileName || null

      if (resolvedFlowProjectId) {
        if (isVideo) item.videoFlowProjectId = resolvedFlowProjectId
        else item.frameFlowProjectId = resolvedFlowProjectId
      }

      const makeSnapshot = (
        state: RemoteFlowJobReconciliationState,
        attempts: number,
        nextCheckAt: string | null,
        summary: string,
        remoteMediaId: string | null = null,
      ): RemoteJobReconciliationSnapshot => ({
        requestId: entry.requestId,
        providerJobId,
        kind: isVideo ? 'broll_video' : 'frame_image',
        sceneNumber: sceneNum,
        sceneId: item.sceneId,
        flowProjectId: resolvedFlowProjectId,
        flowProjectUrl: resolvedFlowProjectUrl,
        startFrameFileName: resolvedStartFrameFileName,
        state,
        attempts,
        lastCheckedAt: nowIso,
        nextCheckAt,
        summary,
        remoteMediaId,
        canSafelyResubmit: state === 'not_found' || state === 'definitively_failed',
      })

      const setItemSnapshot = (snap: RemoteJobReconciliationSnapshot | null) => {
        if (isVideo) item.videoReconciliation = snap
        else item.frameReconciliation = snap
      }

      if (
        reconciled.outcome === 'still_running' ||
        (reconciled.outcome === 'transient_error' && entry.status === 'reserved' && !existingTarget)
      ) {
        runtime.reconciliationTargets.delete(entry.requestId)
        const isLowerPriority = isVideo && isLowerPriorityVideoModel(modelStr)
        runtime.watchdogJobs.set(providerJobId, {
          providerJobId,
          requestId: entry.requestId,
          jobId: matchedJobId,
          kind: isVideo ? 'broll_video' : 'frame_image',
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          model: modelStr,
          isLowerPriority,
          status: reconciled.outcome === 'still_running' ? 'running' : 'recovering',
          submittedAt: entry.createdAt,
          submittedAtMs: createdAtMs,
          lastCheckedAt: nowIso,
          timeoutMs,
          recoveredFromUncertain: true,
          stageLabel: isVideo
            ? `Monitorando vídeo ${item.sceneId} ativo remotamente no Veo${isLowerPriority ? ' Lower Priority' : ''} (${providerJobId})`
            : `Monitorando imagem ${item.sceneId} ativa remotamente no Flow (${providerJobId})`,
          nextPollAtMs: nowMs + watchdogPollIntervalMs,
          consecutivePollErrors: reconciled.outcome === 'transient_error' ? 1 : 0,
          ledgerEntry: entry,
        })
        if (isVideo) {
          item.videoStatus = 'generating'
          item.videoPipelineStage =
            reconciled.outcome === 'still_running' ? 'generating_in_flow' : 'reconciling'
          item.videoProviderJobId = providerJobId
          item.lastVideoError = null
          item.lastVideoErrorCode = null
        } else {
          item.status = 'generating'
          item.framePipelineStage =
            reconciled.outcome === 'still_running' ? 'generating_in_flow' : 'reconciling'
          item.providerJobId = providerJobId
          item.lastError = null
        }
        item.lastDecisionReason = 'reconciled_existing_flow_job'
        setItemSnapshot(
          makeSnapshot(
            reconciled.outcome === 'still_running' ? 'processing' : 'indeterminate',
            (existingTarget?.attempts ?? 0) + 1,
            null,
            reconciled.summary,
          ),
        )
        item.updatedAt = nowIso
        batch.currentPhase = 'watchdog_reconciling'
        pushActivity(batch, {
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          phase: 'watchdog_reconciling',
          message: `Watchdog detectou job remoto ativo (${providerJobId}) para ${item.sceneId} — acompanhando sem cancelar nem duplicar.`,
        })
        return
      }

      if (reconciled.outcome === 'ready_for_download') {
        runtime.reconciliationTargets.delete(entry.requestId)
        batch.recoveredJobsCount = (batch.recoveredJobsCount ?? 0) + 1
        const recoveredMediaId =
          reconciled.recoveredRemoteMediaId ??
          (typeof reconciled.remoteJob.assets?.[0]?.metadata?.mediaId === 'string'
            ? reconciled.remoteJob.assets[0].metadata.mediaId
            : null)
        item.lastDecisionReason = 'reconciled_existing_flow_job'
        item.stageTimestamps = {
          ...(item.stageTimestamps ?? {}),
          detectedAt: nowIso,
        }
        if (isVideo) {
          item.videoStatus = 'generating'
          item.videoPipelineStage = 'completed_in_flow'
          item.videoProviderJobId = providerJobId
          if (recoveredMediaId) item.videoRemoteMediaId = recoveredMediaId
          item.videoDownloadStatus = 'downloading'
          item.lastVideoError = null
          item.lastVideoErrorCode = null
          setItemSnapshot(
            makeSnapshot(
              'completed',
              (existingTarget?.attempts ?? 0) + 1,
              null,
              reconciled.summary,
              recoveredMediaId,
            ),
          )
          runtime.downloadQueue.push({
            id: `dl-rec-vid-${providerJobId}`,
            kind: 'recovered_broll_video',
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            providerJobId,
            remoteJob: reconciled.remoteJob,
            recoveredRemoteMediaId: recoveredMediaId,
            flowProjectId: resolvedFlowProjectId,
            ledgerEntry: entry,
            jobId: matchedJobId,
            attempts: 0,
          })
        } else {
          item.status = 'generating'
          item.framePipelineStage = 'completed_in_flow'
          item.providerJobId = providerJobId
          if (recoveredMediaId) item.frameRemoteMediaId = recoveredMediaId
          item.frameDownloadStatus = 'downloading'
          item.lastError = null
          setItemSnapshot(
            makeSnapshot(
              'completed',
              (existingTarget?.attempts ?? 0) + 1,
              null,
              reconciled.summary,
              recoveredMediaId,
            ),
          )
          runtime.downloadQueue.push({
            id: `dl-rec-img-${providerJobId}`,
            kind: 'recovered_frame_image',
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            providerJobId,
            remoteJob: reconciled.remoteJob,
            recoveredRemoteMediaId: recoveredMediaId,
            flowProjectId: resolvedFlowProjectId,
            ledgerEntry: entry,
            jobId: matchedJobId,
            attempts: 0,
          })
        }
        item.updatedAt = nowIso
        pushActivity(batch, {
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          phase: 'watchdog_reconciling',
          message:
            reconciled.recoverySource === 'google_flow_project_media'
              ? `Reconciliação localizou mídia concluída no Google Flow (${recoveredMediaId ?? providerJobId}) para ${item.sceneId} — enfileirada para download automático sem duplicação.`
              : `Watchdog recuperou job remoto já concluído (${providerJobId}) para ${item.sceneId} — enfileirado para download automático sem duplicação.`,
        })
        return
      }

      if (reconciled.outcome === 'not_found_released') {
        runtime.reconciliationTargets.delete(entry.requestId)
        // Job antigo/obsoleto: a cena já tem outro envio ativo; não reabre a cena (senão gera um envio paralelo).
        const isStaleVideoJob =
          isVideo &&
          Boolean(item.videoProviderJobId) &&
          item.videoProviderJobId !== providerJobId &&
          item.videoStatus === 'generating'
        if (isStaleVideoJob) {
          item.updatedAt = nowIso
          pushActivity(batch, {
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            phase: 'watchdog_reconciling',
            message: `Job antigo ${providerJobId} de ${item.sceneId} confirmado ausente no Google Flow; envio atual ${item.videoProviderJobId} segue monitorado (sem reenvio).`,
          })
          return
        }
        if (isVideo) {
          const strikes = (item.videoNotRenderedStrikes ?? 0) + 1
          item.videoNotRenderedStrikes = strikes
          if (strikes >= MAX_BROLL_VIDEO_NOT_RENDERED_STRIKES) {
            // O Flow aceitou e nunca renderizou esta cena repetidas vezes (ex.: B02 de "Abba, Pai": 9 timeouts).
            // Reenviar o mesmo frame/prompt indefinidamente prende a fila de vídeo da produção inteira.
            item.videoStatus = 'error'
            item.videoProviderJobId = null
            item.lastVideoErrorCode = 'BROLL_VIDEO_NEVER_RENDERED'
            item.lastVideoError = `O Google Flow aceitou e não renderizou ${item.sceneId} em ${strikes} envios seguidos (timeout de 30 min e ausência confirmada). A cena saiu da fila para não bloquear as demais; revise o prompt ou o frame antes de reenviar.`
          } else {
            if (isFrameApprovedAndValid(latestFrames.get(sceneNum)) && autoChain) {
              item.videoStatus = 'ready_to_generate'
            }
            item.videoProviderJobId = null
            item.lastVideoError = null
            item.lastVideoErrorCode = null
          }
        } else {
          item.status = 'pending'
          item.providerJobId = null
          item.lastError = null
        }
        setItemSnapshot(
          makeSnapshot(
            'not_found',
            (existingTarget?.attempts ?? 0) + 1,
            null,
            reconciled.summary,
          ),
        )
        item.updatedAt = nowIso
        pushActivity(batch, {
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          phase: 'watchdog_reconciling',
          message: `Reconciliação confirmou ausência do job ${providerJobId} no Google Flow para ${item.sceneId} — reserva liberada (0 cr.) e cena reenfileirada para reenvio seguro.`,
        })
        return
      }

      if (reconciled.outcome === 'failed_released') {
        runtime.reconciliationTargets.delete(entry.requestId)
        if (isVideo) {
          if (isFrameApprovedAndValid(latestFrames.get(sceneNum)) && autoChain) {
            item.videoStatus = 'ready_to_generate'
          }
          item.videoProviderJobId = null
          item.lastVideoError = null
          item.lastVideoErrorCode = null
        } else {
          item.status = 'pending'
          item.providerJobId = null
          item.lastError = null
        }
        setItemSnapshot(
          makeSnapshot(
            'definitively_failed',
            (existingTarget?.attempts ?? 0) + 1,
            null,
            reconciled.summary,
          ),
        )
        item.updatedAt = nowIso
        pushActivity(batch, {
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          phase: 'watchdog_reconciling',
          message: `Reconciliação confirmou falha/cancelamento definitivo do job remoto (${providerJobId}) para ${item.sceneId} — reserva liberada (0 cr.) para nova tentativa segura.`,
        })
        return
      }

      if (reconciled.outcome === 'processing_in_flow') {
        const attempts = (existingTarget?.attempts ?? 0) + 1
        const canContinuePolling =
          reconciled.supportsProjectInspection && attempts < MAX_PROCESSING_RECONCILIATION_ATTEMPTS
        const nextCheckAtMs = nowMs + remoteReconciliationIntervalMs
        const nextCheckAtIso = canContinuePolling ? new Date(nextCheckAtMs).toISOString() : null
        const state: RemoteFlowJobReconciliationState = canContinuePolling
          ? 'processing'
          : 'indeterminate'
        if (canContinuePolling) {
          runtime.reconciliationTargets.set(entry.requestId, {
            requestId: entry.requestId,
            providerJobId,
            jobId: matchedJobId,
            kind: isVideo ? 'broll_video' : 'frame_image',
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            flowProjectId: resolvedFlowProjectId,
            flowProjectUrl: resolvedFlowProjectUrl,
            startFrameFileName: resolvedStartFrameFileName,
            model: modelStr,
            isLowerPriority: isVideo && isLowerPriorityVideoModel(modelStr),
            submittedAt: entry.createdAt,
            lastCheckedAt: nowIso,
            nextCheckAtMs,
            attempts,
            lastState: 'processing',
            summary: reconciled.summary,
            supportsProjectInspection: reconciled.supportsProjectInspection,
            ledgerEntry: entry,
          })
        } else {
          runtime.reconciliationTargets.delete(entry.requestId)
        }
        if (isVideo) {
          item.videoStatus = 'paused_needs_intervention'
          item.videoProviderJobId = providerJobId
          item.lastVideoErrorCode = 'FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW'
          item.lastVideoError = reconciled.summary
        } else {
          item.status = 'failed'
          item.providerJobId = providerJobId
          item.lastError = `[FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW] ${reconciled.summary}`
        }
        setItemSnapshot(makeSnapshot(state, attempts, nextCheckAtIso, reconciled.summary))
        item.updatedAt = nowIso
        if (!existingTarget || existingTarget.lastState !== state) {
          pushActivity(batch, {
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            phase: 'watchdog_reconciling',
            message: canContinuePolling
              ? `Reconciliação detectou ${item.sceneId} ainda em processamento no Google Flow (${providerJobId}) — nova verificação automática agendada sem bloquear a fila Veo.`
              : `Reconciliação preservou ${item.sceneId} sem duplicar após ${attempts} verificações (${providerJobId}).`,
          })
        }
        return
      }

      // timed_out_remote_exists ou transient_error pós-timeout -> fail-closed (indeterminate)
      const attempts = (existingTarget?.attempts ?? 0) + 1
      const otherWorkRemaining = hasOtherPendingBatchWork(
        sceneNum,
        isVideo ? 'broll_video' : 'frame_image',
      )
      const shouldScheduleRecheck =
        reconciled.supportsProjectInspection &&
        (otherWorkRemaining || attempts < MAX_INDETERMINATE_RECONCILIATION_ATTEMPTS_WHEN_IDLE) &&
        attempts < MAX_PROCESSING_RECONCILIATION_ATTEMPTS
      const nextCheckAtMs = nowMs + remoteReconciliationIntervalMs
      const nextCheckAtIso = shouldScheduleRecheck ? new Date(nextCheckAtMs).toISOString() : null
      if (shouldScheduleRecheck) {
        runtime.reconciliationTargets.set(entry.requestId, {
          requestId: entry.requestId,
          providerJobId,
          jobId: matchedJobId,
          kind: isVideo ? 'broll_video' : 'frame_image',
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          flowProjectId: resolvedFlowProjectId,
          flowProjectUrl: resolvedFlowProjectUrl,
          startFrameFileName: resolvedStartFrameFileName,
          model: modelStr,
          isLowerPriority: isVideo && isLowerPriorityVideoModel(modelStr),
          submittedAt: entry.createdAt,
          lastCheckedAt: nowIso,
          nextCheckAtMs,
          attempts,
          lastState: 'indeterminate',
          summary: reconciled.summary,
          supportsProjectInspection: reconciled.supportsProjectInspection,
          ledgerEntry: entry,
        })
      } else {
        runtime.reconciliationTargets.delete(entry.requestId)
      }

      if (isVideo) {
        item.videoStatus = 'paused_needs_intervention'
        item.videoProviderJobId = providerJobId
        item.lastVideoErrorCode = 'FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW'
        item.lastVideoError = reconciled.errorMessage
      } else if (!shouldScheduleRecheck) {
        // Imagens de frame no Google Flow não exigem confirmação manual de cobrança:
        // esgotadas as verificações automáticas sem resultado remoto, libera a reserva e reenfileira a cena.
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: entry.requestId,
          status: 'released',
          actualCredits: 0,
          generatedImagesCount: 0,
          errorCode: 'FLOW_IMAGE_STALE_RESERVATION_RELEASED',
          metadataPatch: {
            autoReleasedAt: nowIso,
            autoReleasedReason: 'scene_frame_reconciliation_exhausted_unblocked',
          },
        })
        item.status = 'pending'
        item.providerJobId = null
        item.lastError = null
        setItemSnapshot(makeSnapshot('not_found', attempts, null, reconciled.summary))
        item.updatedAt = nowIso
        pushActivity(batch, {
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          phase: 'watchdog_reconciling',
          message: `Reserva anterior do frame ${item.sceneId} (${providerJobId}) liberada automaticamente sem exigir confirmação manual — cena pronta para gerar novamente.`,
        })
        return
      } else {
        item.status = 'failed'
        item.providerJobId = providerJobId
        item.lastError = `[FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW] ${reconciled.errorMessage}`
      }
      setItemSnapshot(makeSnapshot('indeterminate', attempts, nextCheckAtIso, reconciled.summary))
      item.updatedAt = nowIso
      if (!existingTarget) {
        pushActivity(batch, {
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          phase: isVideo ? 'broll_video_paused' : 'failed',
          message: shouldScheduleRecheck
            ? `Reconciliação preservou ${item.sceneId} sem duplicar (${providerJobId}) e agendou nova verificação no Google Flow — demais cenas e filas continuam.`
            : `Watchdog preservou ${item.sceneId} sem duplicar (timeout no FlowPilot; resultado pode existir no Google Flow) — demais filas continuam.`,
        })
      }
    }

    const reconcileUncertainAndReservedJobsOnBoot = async () => {
      // Primeiro vincula eventuais entradas sem providerJobId usando GET /jobs (evita duplicações após timeout de submit)
      await flowSceneService
        .reconcilePendingLedgerEntriesWithRemoteJobs(runId)
        .catch(() => undefined)
      const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
      const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
      const candidates = aiStudioRepository
        .listCostLedgerByRun(runId)
        .filter(
          (entry) =>
            (entry.status === 'uncertain_needs_reconciliation' || entry.status === 'reserved') &&
            Boolean(entry.providerJobId?.trim()) &&
            (entry.toolName === 'flow_generate_broll' || entry.toolName === 'flow_generate_image') &&
            entry.sceneNumber != null &&
            batch.orderedSceneNumbers.includes(entry.sceneNumber),
        )
      const asyncJobs = defaultAiStudioAsyncJobManager.listJobsByRun(runId, ownerUserId)
      const seenProviderJobIds = new Set<string>()

      runtime.reconciliationInProgress = candidates.length > 0
      try {
        // Quando há >= 2 jobs incertos no mesmo projeto Google Flow, faz uma única inspeção compartilhada
        // para não enfileirar várias navegações sequenciais no Chrome do FlowPilot durante o boot.
        const sharedInspectionByProject = new Map<string, FlowProjectMediaInspection>()
        const failedSharedInspectionProjects = new Set<string>()
        if (flowSceneService.supportsRemoteProjectInspection()) {
          const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
          const uncertainCountByProject = new Map<string, number>()
          for (const entry of candidates) {
            if (entry.status !== 'uncertain_needs_reconciliation') continue
            const meta = (entry.metadata ?? {}) as Record<string, unknown>
            const projId =
              (typeof meta.flowProjectId === 'string' && meta.flowProjectId.trim()) ||
              extractFlowProjectIdFromText(
                typeof meta.providerErrorMessage === 'string' ? meta.providerErrorMessage : null,
              ) ||
              graphRec?.flowProjectId?.trim() ||
              null
            if (!projId) continue
            uncertainCountByProject.set(projId, (uncertainCountByProject.get(projId) ?? 0) + 1)
          }
          for (const [projId, count] of uncertainCountByProject.entries()) {
            if (count >= 2) {
              const inspected = await flowSceneService.inspectRemoteFlowProject(projId, {
                limit: 100,
              })
              if (inspected) {
                sharedInspectionByProject.set(projId, inspected)
              } else {
                failedSharedInspectionProjects.add(projId)
              }
            }
          }
        }

        for (const entry of candidates) {
          const providerJobId = entry.providerJobId!.trim()
          if (!providerJobId || seenProviderJobIds.has(providerJobId)) continue
          seenProviderJobIds.add(providerJobId)

          const sceneNum = entry.sceneNumber!
          const item = batch.items[String(sceneNum)]
          if (!item) continue
          const isVideo = entry.toolName === 'flow_generate_broll'
          if (
            (isVideo && isBrollVideoCompletedOnDisk(latestVideos.get(sceneNum))) ||
            (!isVideo && isFrameApprovedAndValid(latestFrames.get(sceneNum)))
          ) {
            continue
          }

          const matchedAsyncJob = asyncJobs.find((j) => j.requestId === entry.requestId) ?? null
          const entryMeta = (entry.metadata ?? {}) as Record<string, unknown>
          if (
            !isVideo &&
            entry.status === 'uncertain_needs_reconciliation' &&
            typeof entryMeta.providerErrorMessage === 'string' &&
            /unrecognized_network_response_while_pipelined/i.test(entryMeta.providerErrorMessage)
          ) {
            const releaseIso = new Date().toISOString()
            await withSerializedDbMutation(() => {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId: entry.requestId,
                status: 'released',
                actualCredits: 0,
                generatedImagesCount: 0,
                errorCode: 'FLOW_IMAGE_PIPELINE_CORRELATION_RELEASED',
                metadataPatch: {
                  autoReleasedAt: releaseIso,
                  autoReleasedReason: 'unrecognized_network_response_while_pipelined_recovered',
                },
              })
            })
            item.status = 'pending'
            item.framePipelineStage = 'queued'
            item.providerJobId = null
            item.frameReconciliation = null
            item.lastError = null
            item.lastDecisionReason = 'pipeline_correlation_boot_released'
            item.updatedAt = releaseIso
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'watchdog_reconciling',
              message: `Reserva anterior de correlação de pipeline em ${item.sceneId} (${providerJobId}) liberada automaticamente — cena recolocada na fila.`,
            })
            continue
          }
          const entryProjId =
            (typeof entryMeta.flowProjectId === 'string' && entryMeta.flowProjectId.trim()) ||
            (isVideo ? item.videoFlowProjectId : item.frameFlowProjectId) ||
            aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)?.flowProjectId?.trim() ||
            null
          const preloadedProjectInspection = entryProjId
            ? sharedInspectionByProject.get(entryProjId) ?? null
            : null
          const reconciled = await flowSceneService.recoverOrReconcileLedgerFlowJob({
            ledgerEntry: entry,
            jobId: matchedAsyncJob?.jobId ?? null,
            allowGoogleFlowProjectInspection:
              !entryProjId || !failedSharedInspectionProjects.has(entryProjId),
            preloadedProjectInspection,
          })
          applyReconciliationOutcome({
            entry,
            item,
            sceneNum,
            isVideo,
            matchedJobId: matchedAsyncJob?.jobId ?? null,
            reconciled,
            latestFrames,
          })
        }
      } finally {
        runtime.reconciliationInProgress = false
      }

      if (candidates.length > 0) {
        syncAndPersist(true)
      }
    }

    const runDuePeriodicReconciliations = async (): Promise<boolean> => {
      if (
        control.cancelRequested ||
        control.pauseRequested ||
        hardPaused ||
        runtime.reconciliationInProgress ||
        runtime.reconciliationTargets.size === 0
      ) {
        return false
      }
      const nowMs = Date.now()
      const dueTargets = [...runtime.reconciliationTargets.values()].filter(
        (t) => nowMs >= t.nextCheckAtMs,
      )
      if (dueTargets.length === 0) return false

      runtime.reconciliationInProgress = true
      let checkedAny = false
      try {
        const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
        const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
        const sharedInspectionByProject = new Map<string, FlowProjectMediaInspection>()
        const failedSharedInspectionProjects = new Set<string>()
        if (dueTargets.length >= 2 && flowSceneService.supportsRemoteProjectInspection()) {
          const countByProj = new Map<string, number>()
          for (const t of dueTargets) {
            if (t.flowProjectId) {
              countByProj.set(t.flowProjectId, (countByProj.get(t.flowProjectId) ?? 0) + 1)
            }
          }
          for (const [projId, count] of countByProj.entries()) {
            if (count >= 2) {
              const inspected = await flowSceneService.inspectRemoteFlowProject(projId, {
                limit: 100,
              })
              if (inspected) sharedInspectionByProject.set(projId, inspected)
              else failedSharedInspectionProjects.add(projId)
            }
          }
        }
        for (const target of dueTargets) {
          if (control.cancelRequested || control.pauseRequested || hardPaused) break
          const freshEntry = aiStudioRepository.getCostLedgerByRequestId(target.requestId)
          if (
            !freshEntry ||
            (freshEntry.status !== 'uncertain_needs_reconciliation' &&
              freshEntry.status !== 'reserved')
          ) {
            runtime.reconciliationTargets.delete(target.requestId)
            continue
          }
          const item = batch.items[String(target.sceneNumber)]
          if (!item) {
            runtime.reconciliationTargets.delete(target.requestId)
            continue
          }
          const isVideo = target.kind === 'broll_video'
          if (
            (isVideo && isBrollVideoCompletedOnDisk(latestVideos.get(target.sceneNumber))) ||
            (!isVideo && isFrameApprovedAndValid(latestFrames.get(target.sceneNumber)))
          ) {
            runtime.reconciliationTargets.delete(target.requestId)
            continue
          }
          checkedAny = true
          const preloadedProjectInspection = target.flowProjectId
            ? sharedInspectionByProject.get(target.flowProjectId) ?? null
            : null
          const reconciled = await flowSceneService.recoverOrReconcileLedgerFlowJob({
            ledgerEntry: freshEntry,
            jobId: target.jobId,
            allowGoogleFlowProjectInspection:
              !target.flowProjectId || !failedSharedInspectionProjects.has(target.flowProjectId),
            preloadedProjectInspection,
          })
          applyReconciliationOutcome({
            entry: freshEntry,
            item,
            sceneNum: target.sceneNumber,
            isVideo,
            matchedJobId: target.jobId,
            reconciled,
            latestFrames,
            isPeriodicCheck: true,
          })
        }
      } finally {
        runtime.reconciliationInProgress = false
      }

      if (checkedAny) {
        syncAndPersist(true)
      }
      return checkedAny
    }

    const launchQcEvaluation = (sceneNum: number, asset: AiStudioSceneAssetRecord) => {
      const item = batch.items[String(sceneNum)]
      const sceneRow = getScenesMap().get(sceneNum)
      if (!item || !sceneRow) return

      runtime.activeQcScenes.add(sceneNum)
      const isExistingPreCheck = item.attempts === 0
      const qcStartedAtMs = Date.now()
      const qcStartedAtIso = new Date(qcStartedAtMs).toISOString()
      const savedAtMs = item.stageTimestamps?.savedToAtlasAt
        ? Date.parse(item.stageTimestamps.savedToAtlasAt)
        : NaN
      const qcQueueWaitMs = Number.isFinite(savedAtMs) ? Math.max(0, qcStartedAtMs - savedAtMs) : 0
      item.status = isExistingPreCheck ? 'evaluating_existing' : 'qc_reviewing'
      item.framePipelineStage = 'evaluating_quality'
      item.stageTimestamps = { ...(item.stageTimestamps ?? {}), qcStartedAt: qcStartedAtIso }
      item.updatedAt = qcStartedAtIso
      batch.currentPhase = isExistingPreCheck ? 'evaluating_existing' : 'qc_reviewing'
      batch.currentSceneNumber = sceneNum
      batch.currentSceneId = item.sceneId
      pushActivity(batch, {
        sceneNumber: sceneNum,
        sceneId: item.sceneId,
        phase: item.status,
        message: isExistingPreCheck
          ? `Avaliando qualidade do frame existente v${asset.version} em paralelo sem regenerar.`
          : `Avaliando qualidade do frame v${asset.version} em paralelo (imagem já visível no Atlas).`,
      })
      syncAndPersist(true)

      const attrs = sceneRow.attributes ?? {}
      const pertinentRefIds = asStringList(attrs.referenceIds)
      const participants = asStringList(attrs.participants)
      const instruments = asStringList(attrs.instruments)

      void flowSceneService
        .evaluateExistingSceneFrameQc({
          ownerUserId,
          projectId: batch.projectId,
          runId,
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          asset,
          promptUsed: sceneRow.flowPrompt || asset.promptUsed,
          pertinentRefIds,
          sceneCategory: item.category,
          participants,
          instruments,
          autoApproveOnQcPass: batch.approvalMode === 'autonomous',
          sceneFrameQcOverride: this.sceneFrameQcOverride,
        })
        .then(async (qcResult) => {
          const qcFinishedAtMs = Date.now()
          const qcFinishedAtIso = new Date(qcFinishedAtMs).toISOString()
          const qcMs = Math.max(0, qcFinishedAtMs - qcStartedAtMs)
          item.stageTimestamps = { ...(item.stageTimestamps ?? {}), qcFinishedAt: qcFinishedAtIso }
          sharedFlowStageTimings.patchLatest(runId, 'frame', item.sceneId, {
            qcQueueWaitMs,
            qcMs,
            ...(qcResult.decision === 'approved' || qcResult.decision === 'rejected'
              ? { outcome: qcResult.decision }
              : {}),
            timestamps: { qcStartedAt: qcStartedAtIso, qcFinishedAt: qcFinishedAtIso },
          })
          logger.info('ai_studio.flow_pipeline.qc_timings', {
            runId,
            targetKind: 'frame',
            targetId: item.sceneId,
            qcQueueWaitMs,
            qcMs,
            decision: qcResult.decision,
            overallScore: qcResult.report.overallScore,
          })

          item.lastQcScore = qcResult.report.overallScore
          item.lastQcSummary = qcResult.report.summary
          item.lastQcRejectionReasons = qcResult.report.rejectionReasons
          item.updatedAt = qcFinishedAtIso
          const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)

          if (qcResult.decision === 'evaluator_technical_error') {
            // Seção 4: Falha técnica do avaliador NUNCA reprova a imagem nem dispara regeneração paga!
            // Reavalia a MESMA imagem em disco até o limite seguro de tentativas do avaliador.
            const evalRetries = (item.qcEvaluatorRetries ?? 0) + 1
            item.qcEvaluatorRetries = evalRetries
            if (evalRetries <= 3) {
              item.status = 'pending'
              item.framePipelineStage = 'saved_in_atlas'
              item.lastError = `[QC_EVALUATOR_ERROR] ${qcResult.report.summary}`
              batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
              const evalBackoffMs = rateLimitBaseBackoffMs > 50 ? Math.min(20_000, 3_000 * evalRetries) : 25
              imageCooldownUntilByScene.set(sceneNum, Date.now() + evalBackoffMs)
              pushActivity(batch, {
                sceneNumber: sceneNum,
                sceneId: item.sceneId,
                phase: 'qc_reviewing',
                message: `Falha técnica do avaliador de QC em ${item.sceneId} (${evalRetries}/3) — reavaliando o mesmo frame sem regenerar imagem.`,
              })
            } else {
              item.status = 'failed'
              item.framePipelineStage = 'failed'
              item.lastError = `[QC_EVALUATOR_UNAVAILABLE] Avaliador de QC indisponível após ${evalRetries - 1} tentativa(s) (frame v${asset.version} preservado sem regenerar): ${qcResult.report.summary}`
              pushActivity(batch, {
                sceneNumber: sceneNum,
                sceneId: item.sceneId,
                phase: 'waiting_human_approval',
                message: `Avaliador de QC indisponível para ${item.sceneId} — frame preservado sem gerar duplicata.`,
              })
            }
            return
          }

          if (qcResult.decision === 'inconclusive') {
            // Seção 4: Resultado inconclusivo NÃO é reprovação automática — agenda inspeção complementar
            const evalRetries = (item.qcEvaluatorRetries ?? 0) + 1
            item.qcEvaluatorRetries = evalRetries
            if (evalRetries <= 2) {
              item.status = 'pending'
              item.framePipelineStage = 'saved_in_atlas'
              item.lastError = `[QC_INCONCLUSIVE] ${qcResult.report.summary}`
              pushActivity(batch, {
                sceneNumber: sceneNum,
                sceneId: item.sceneId,
                phase: 'qc_reviewing',
                message: `QC inconclusivo em ${item.sceneId} — agendando análise complementar sobre o mesmo frame sem regenerar.`,
              })
            } else {
              item.status = 'waiting_human_approval'
              item.framePipelineStage = 'saved_in_atlas'
              item.lastError = `[QC_INCONCLUSIVE] ${qcResult.report.summary}`
              pushActivity(batch, {
                sceneNumber: sceneNum,
                sceneId: item.sceneId,
                phase: 'waiting_human_approval',
                message: `QC de ${item.sceneId} permaneceu inconclusivo após análise complementar — frame preservado para revisão.`,
              })
            }
            return
          }

          item.qcEvaluatorRetries = 0

          if (qcResult.decision === 'approved') {
            item.status = batch.approvalMode === 'autonomous' ? 'approved' : 'waiting_human_approval'
            item.framePipelineStage = batch.approvalMode === 'autonomous' ? 'approved' : 'saved_in_atlas'
            item.lastError = null
            enqueueBackground4kUpgrade(sceneNum, asset.id)
            const unlockedBroll =
              batch.approvalMode === 'autonomous' && markBrollReadyIfEligible(item, latestVideos)
            if (batch.approvalMode === 'autonomous' && item.category !== 'NARRATIVE_BROLL') {
              triggerLocalPerformancePrep(sceneNum)
            }
            batch.currentPhase = unlockedBroll
              ? 'ready_for_broll_video'
              : batch.approvalMode === 'autonomous'
                ? 'auto_approved'
                : 'waiting_human_approval'
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: batch.currentPhase,
              message: unlockedBroll
                ? `Frame ${item.sceneId} aprovado pelo QC (${qcResult.report.overallScore}/100) — vídeo preparado (aguardando conclusão das imagens).`
                : batch.approvalMode === 'autonomous'
                  ? `Frame ${item.sceneId} aprovado pelo QC (${qcResult.report.overallScore}/100) e travado.`
                  : `Frame ${item.sceneId} aprovado pelo QC (${qcResult.report.overallScore}/100) — aguardando revisão humana.`,
            })
            return
          }

          // Antes de regenerar (Seções 3 e 7): verifica se existe outra versão anterior APROVADA e válida em disco
          const allSceneFrames = aiStudioRepository
            .listSceneAssetsByRun(runId, ownerUserId)
            .filter((a) => a.sceneNumber === sceneNum && a.assetRole === 'frame_image')
            .sort((a, b) => b.version - a.version)
          const reusableApprovedVersion = allSceneFrames.find(
            (a) => a.id !== asset.id && isFrameApprovedAndValid(a),
          )
          if (reusableApprovedVersion) {
            item.latestAssetId = reusableApprovedVersion.id
            item.latestVersion = reusableApprovedVersion.version
            item.status = batch.approvalMode === 'autonomous' ? 'approved' : 'waiting_human_approval'
            item.framePipelineStage = batch.approvalMode === 'autonomous' ? 'approved' : 'saved_in_atlas'
            item.lastError = null
            item.lastDecisionReason = 'reused_previous_approved_version'
            const unlockedBroll =
              batch.approvalMode === 'autonomous' && markBrollReadyIfEligible(item, latestVideos)
            if (batch.approvalMode === 'autonomous' && item.category !== 'NARRATIVE_BROLL') {
              triggerLocalPerformancePrep(sceneNum)
            }
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: unlockedBroll ? 'ready_for_broll_video' : 'auto_approved',
              message: `Frame ${item.sceneId} v${asset.version} reprovado, mas versão anterior aprovada v${reusableApprovedVersion.version} encontrada e reaproveitada sem nova geração.`,
            })
            return
          }

          // Fase 1 — Reparo cirúrgico automático no Google Flow (0 créditos) para defeitos pontuais com composição aprovada.
          // Falha estrutural (enquadramento/cenário/palco vazio/score < 55) ou após 2 edições cirúrgicas segue para regeneração completa.
          const repairDecision = decideSceneFrameRepairStrategy(qcResult.report)
          const priorSurgicalAttempts = surgicalEditAttemptsByScene.get(sceneNum) ?? 0
          const flowOrigin =
            typeof flowSceneService.resolveSceneFrameFlowOrigin === 'function'
              ? flowSceneService.resolveSceneFrameFlowOrigin({
                  ownerUserId,
                  runId,
                  sceneNumber: sceneNum,
                  assetId: asset.id,
                })
              : { asset, remoteMediaId: null, flowProjectId: null }
          const repairSourceMediaId = item.frameRemoteMediaId?.trim() || flowOrigin.remoteMediaId || ''
          const repairFlowProjectId = item.frameFlowProjectId?.trim() || flowOrigin.flowProjectId || ''
          const canScheduleSurgicalEdit =
            repairDecision.mode === 'surgical_edit' &&
            Boolean(repairDecision.surgicalInstruction) &&
            Boolean(repairSourceMediaId) &&
            Boolean(repairFlowProjectId) &&
            priorSurgicalAttempts < MAX_SURGICAL_EDIT_ATTEMPTS_PER_SCENE &&
            item.attempts < item.maxAttempts &&
            typeof flowSceneService.submitSceneFrameSurgicalEditAsync === 'function'

          if (canScheduleSurgicalEdit) {
            pendingSurgicalEditByScene.set(sceneNum, {
              sourceMediaId: repairSourceMediaId,
              flowProjectId: repairFlowProjectId,
              instruction: repairDecision.surgicalInstruction!,
              targetRefKinds: repairDecision.targetRefKinds,
              failedCategories: repairDecision.failedCategories,
            })
            item.status = 'pending'
            item.framePipelineStage = 'rejected'
            item.lastDecisionReason = `surgical_edit_scheduled:${repairDecision.failedCategories.join(',') || 'localized'}`
            item.lastError = `Defeito pontual detectado pelo QC (${qcResult.report.overallScore}/100) — agendando reparo cirúrgico no Google Flow (${priorSurgicalAttempts + 1}/${MAX_SURGICAL_EDIT_ATTEMPTS_PER_SCENE}) preservando a cena.`
            batch.currentPhase = 'retrying_after_rejection'
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'retrying_after_rejection',
              message: `Reparo cirúrgico no Flow agendado para ${item.sceneId} (corrigindo ${repairDecision.failedCategories.join(', ') || 'detalhe pontual'} sem perder o enquadramento; tentativa ${priorSurgicalAttempts + 1}/${MAX_SURGICAL_EDIT_ATTEMPTS_PER_SCENE}).`,
            })
            return
          }

          // Regeneração Inteligente de Imagens (Seções 5 e 7): analisa histórico completo de versões e seleciona
          // estratégia de correção identificável e distinta (pivô de ângulo, microfone, rebalanceamento de refs, etc.)
          const refreshedScene = getScenesMap().get(sceneNum) ?? sceneRow
          const priorVersions: PriorSceneVersionEvidence[] = allSceneFrames.map((v) => {
            const q = (v.qcReport as Record<string, unknown> | null) ?? {}
            const strategyMatch = String(v.promptUsed ?? '').match(/ATLAS AUTONOMOUS CORRECTION STRATEGY \[([^\]]+)\]/i)
            return {
              version: v.version,
              approvalStatus: v.approvalStatus,
              promptUsed: v.promptUsed,
              qcSummary: typeof q.summary === 'string' ? q.summary : null,
              qcRejectionReasons: Array.isArray(q.rejectionReasons)
                ? q.rejectionReasons.map((r) => String(r ?? '').trim()).filter(Boolean)
                : [],
              strategyIdUsed: strategyMatch?.[1] ?? null,
            }
          })
          const strategyPlan = planIntelligentImageCorrection({
            sceneId: item.sceneId,
            sceneNumber: sceneNum,
            sceneCategory: item.category,
            currentPrompt: refreshedScene.flowPrompt || '',
            pertinentRefIds: item.adjustedPertinentRefIds ?? pertinentRefIds,
            framing: typeof attrs.framing === 'string' ? attrs.framing : null,
            cameraAngle: typeof attrs.cameraAngle === 'string' ? attrs.cameraAngle : null,
            participants,
            instruments,
            latestRejectionReasons: qcResult.report.rejectionReasons,
            latestQcSummary: qcResult.report.summary,
            qcSuggestedPrompt: qcResult.correctedPrompt ?? qcResult.report.recommendedPromptPatch ?? null,
            priorVersions,
            triedStrategyIds: item.triedCorrectionStrategyIds ?? [],
          })

          const repairedPrompt = !strategyPlan.exhausted
            ? strategyPlan.adjustedPrompt
            : buildSceneFramePromptRepair(
                refreshedScene.flowPrompt || '',
                qcResult.report.rejectionReasons,
                qcResult.correctedPrompt ?? qcResult.report.recommendedPromptPatch ?? null,
              )

          if (!strategyPlan.exhausted) {
            item.lastCorrectionStrategyId = strategyPlan.strategyId
            item.lastCorrectionStrategyLabel = strategyPlan.strategyLabel
            item.triedCorrectionStrategyIds = [
              ...new Set([...(item.triedCorrectionStrategyIds ?? []), strategyPlan.strategyId]),
            ]
            if (strategyPlan.adjustedRefIds.length > 0) {
              item.adjustedPertinentRefIds = strategyPlan.adjustedRefIds
            }
          }

          if (repairedPrompt && repairedPrompt !== (refreshedScene.flowPrompt || '').trim()) {
            await withSerializedDbMutation(() => {
              aiStudioRepository.updateStoryboardScenePrompt({
                runId,
                sceneNumber: sceneNum,
                flowPrompt: repairedPrompt,
              })
            })
            item.promptRevisedCount += 1
          }

          if (!strategyPlan.exhausted && item.attempts < item.maxAttempts) {
            item.status = 'pending'
            item.framePipelineStage = 'rejected'
            item.lastDecisionReason = `strategy:${strategyPlan.strategyId}`
            item.lastError =
              item.attempts === 0
                ? `Frame existente reprovado pelo QC (${qcResult.report.overallScore}/100) — aplicando estratégia "${strategyPlan.strategyLabel}".`
                : `QC reprovou tentativa ${item.attempts}/${item.maxAttempts} — aplicando nova estratégia "${strategyPlan.strategyLabel}": ${qcResult.report.rejectionReasons.join('; ')}`
            batch.currentPhase = 'retrying_after_rejection'
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'retrying_after_rejection',
              message: `Aprimorando imagem automaticamente (${item.sceneId}): estratégia "${strategyPlan.strategyLabel}" (${item.attempts + 1}/${item.maxAttempts}).`,
            })
          } else {
            item.status = 'rejected'
            item.framePipelineStage = 'rejected'
            item.lastDecisionReason = strategyPlan.exhausted ? 'strategies_exhausted' : 'max_attempts_reached'
            item.lastError = strategyPlan.exhausted
              ? `Estratégias seguras esgotadas (${(item.triedCorrectionStrategyIds ?? []).join(', ')}): ${qcResult.report.rejectionReasons.join(' | ')}`
              : `Reprovada pelo QC após ${item.attempts} tentativa(s): ${qcResult.report.rejectionReasons.join(' | ')}`
            if (item.category === 'NARRATIVE_BROLL') {
              item.videoStatus = 'waiting_approved_frame'
              item.lastVideoErrorCode = 'BROLL_FRAME_REJECTED_BLOCKED'
              item.lastVideoError = 'Vídeo B-roll bloqueado: frame inicial reprovado pelo QC visual.'
            }
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'waiting_human_approval',
              message: `Cena ${item.sceneId} atingiu limite de recuperação após ${item.attempts} tentativa(s) — vídeo/LTX bloqueado; demais filas continuam.`,
            })
          }
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err)
          // Falha do AVALIADOR de QC é infraestrutura: reavalia a mesma imagem sem regenerar nem perder tentativas.
          item.status = 'pending'
          item.framePipelineStage = 'saved_in_atlas'
          item.lastError = `[QC_ERROR] ${msg}`
          item.updatedAt = new Date().toISOString()
          batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
          pushActivity(batch, {
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            phase: 'qc_reviewing',
            message: `Avaliador de QC indisponível para ${item.sceneId}: ${msg} — reavaliação automática sem regenerar.`,
          })
        })
        .finally(() => {
          runtime.activeQcScenes.delete(sceneNum)
          syncAndPersist(true)
          wakeCoordinator()
        })
    }

    const drainQcQueue = () => {
      if (control.cancelRequested) return
      const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
      const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
      const maxParallelQc = 4

      for (const sceneNum of batch.orderedSceneNumbers) {
        if (runtime.activeQcScenes.size >= maxParallelQc) break
        const item = batch.items[String(sceneNum)]
        if (
          !item ||
          runtime.activeQcScenes.has(sceneNum) ||
          runtime.submittingImageScenes.has(sceneNum) ||
          [...runtime.watchdogJobs.values()].some(
            (w) => w.kind === 'frame_image' && w.sceneNumber === sceneNum,
          ) ||
          item.status === 'approved' ||
          item.status === 'skipped_already_approved' ||
          item.status === 'cancelled' ||
          item.status === 'rejected' ||
          item.status === 'failed' ||
          (batch.approvalMode === 'guided' && item.status === 'waiting_human_approval')
        ) {
          continue
        }

        const latestFrame = latestFrames.get(sceneNum) ?? null
        if (!isFramePendingOnDisk(latestFrame) || !latestFrame) continue

        const eligibility = evaluateSceneFrameLtx25Eligibility(latestFrame)
        if (batch.approvalMode === 'autonomous' && eligibility.qcDecision === 'approved' && eligibility.allowed) {
          aiStudioRepository.updateSceneAssetReview({
            assetId: latestFrame.id,
            approvalStatus: 'approved',
            pilotQcAccepted: true,
          })
          item.status = 'approved'
          item.lastError = null
          item.updatedAt = new Date().toISOString()
          const unlockedBroll = markBrollReadyIfEligible(item, latestVideos)
          if (item.category !== 'NARRATIVE_BROLL') {
            triggerLocalPerformancePrep(sceneNum)
          }
          pushActivity(batch, {
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            phase: unlockedBroll ? 'ready_for_broll_video' : 'auto_approved',
            message: `Frame existente ${item.sceneId} já aprovado pelo QC — travado automaticamente.`,
          })
          syncAndPersist(true)
          continue
        }

        if (eligibility.qcDecision === 'missing') {
          const evalCooldownUntil = imageCooldownUntilByScene.get(sceneNum) ?? 0
          if (Date.now() >= evalCooldownUntil) {
            launchQcEvaluation(sceneNum, latestFrame)
          }
        }
      }
    }

    const runDownloadTask = async (task: PendingDownloadTask) => {
      const item = batch.items[String(task.sceneNumber)]
      if (!item) return
      runtime.activeDownloads.set(task.id, task)
      const isFrame = task.kind === 'frame_image' || task.kind === 'recovered_frame_image'
      const downloadStartedIso = new Date().toISOString()
      item.stageTimestamps = {
        ...(item.stageTimestamps ?? {}),
        downloadStartedAt: downloadStartedIso,
      }
      if (isFrame) {
        item.frameDownloadStatus = 'downloading'
        item.framePipelineStage = 'downloading'
        batch.currentPhase = 'downloading_frame'
      } else {
        item.videoDownloadStatus = 'downloading'
        item.videoPipelineStage = 'downloading'
        batch.currentPhase = 'downloading_broll_video'
      }
      item.updatedAt = downloadStartedIso
      syncAndPersist(true)

      try {
        if (task.kind === 'frame_image') {
          const env = await flowSceneService.completeSceneInitialFrameDownload(
            task.context,
            task.remoteJob,
            { runInlineQc: false },
          )
          const data = (env.data ?? {}) as {
            asset?: AiStudioSceneAssetRecord
            persistedMediaSaved?: boolean
          }
          const isFreeBecamePaidWithSavedAsset =
            env.status !== 'ok' &&
            env.error?.code === 'FREE_MODALITY_BECAME_PAID' &&
            Boolean(data.persistedMediaSaved && data.asset)
          if (env.status !== 'ok' && !isFreeBecamePaidWithSavedAsset) {
            throw new Error(env.error?.message || 'Falha ao baixar/validar frame gerado.')
          }
          if (!data.asset) {
            throw new Error(env.error?.message || 'Falha ao baixar/validar frame gerado.')
          }
          if (typeof env.cost?.confirmedCredits === 'number') {
            batch.creditsUsedInBatch = Number(
              (batch.creditsUsedInBatch + env.cost.confirmedCredits).toFixed(4),
            )
          }
          const savedAtIso = new Date().toISOString()
          batch.imagesGeneratedInBatch += 1
          batch.downloadedMediaCount = (batch.downloadedMediaCount ?? 0) + 1
          item.latestAssetId = data.asset.id
          item.latestVersion = data.asset.version
          item.providerJobId = task.providerJobId
          if (task.context.resolvedBoundFlowProjectId) {
            item.frameFlowProjectId = task.context.resolvedBoundFlowProjectId
          }
          const frameMediaId =
            (typeof task.remoteJob.assets?.[0]?.metadata?.mediaId === 'string' &&
              task.remoteJob.assets[0].metadata.mediaId.trim()) ||
            null
          if (frameMediaId) item.frameRemoteMediaId = frameMediaId
          item.frameReconciliation = null
          item.frameDownloadStatus = 'downloaded'
          item.framePipelineStage = 'saved_in_atlas'
          item.status = 'qc_reviewing'
          item.stageTimestamps = {
            ...(item.stageTimestamps ?? {}),
            downloadFinishedAt: savedAtIso,
            savedToAtlasAt: savedAtIso,
            uiNotifiedAt: savedAtIso,
          }
          item.updatedAt = savedAtIso
          rateLimitBackoffsByImageScene.delete(task.sceneNumber)

          if (isFreeBecamePaidWithSavedAsset) {
            const errMsg = env.error?.message || 'Modalidade gratuita alterada para paga.'
            item.lastDecisionReason = 'saved_before_free_modality_pause'
            hardPaused = true
            batch.status = 'paused'
            batch.pauseReason = 'needs_attention'
            batch.currentPhase = 'paused'
            batch.pausedAt = savedAtIso
            batch.errorMessage = `[FREE_MODALITY_BECAME_PAID] ${errMsg}`
            batch.lastStopReasonDetail = batch.errorMessage
            batch.currentStageLabel = `Frame ${item.sceneId} salvo no Atlas; lote pausado antes das próximas cenas porque a modalidade gratuita mudou para paga.`
            pushActivity(batch, {
              sceneNumber: task.sceneNumber,
              sceneId: item.sceneId,
              phase: 'paused',
              message: batch.currentStageLabel,
            })
            runtime.activeDownloads.delete(task.id)
            syncAndPersist(true)
            wakeCoordinator()
            return
          }

          item.lastDecisionReason = 'generated_and_saved'
          pushActivity(batch, {
            sceneNumber: task.sceneNumber,
            sceneId: item.sceneId,
            phase: 'downloading_frame',
            message: `Frame ${item.sceneId} v${data.asset.version} salvo no Atlas — disponível na interface e enviado para QC paralelo.`,
          })
          runtime.activeDownloads.delete(task.id)
          // Publica imediatamente na UI antes de disparar o QC paralelo.
          syncAndPersist(true)
          drainQcQueue()
          wakeCoordinator()
          return
        }

        if (task.kind === 'recovered_frame_image') {
          const rec = await flowSceneService.completeRecoveredSceneFrameDownload({
            ownerUserId,
            projectId: batch.projectId,
            runId,
            sceneNumber: task.sceneNumber,
            sceneId: item.sceneId,
            ledgerEntry: task.ledgerEntry,
            remoteJob: task.remoteJob,
            recoveredRemoteMediaId: task.recoveredRemoteMediaId ?? null,
            flowProjectId: task.flowProjectId ?? null,
            jobId: task.jobId,
          })
          const savedAtIso = new Date().toISOString()
          batch.creditsUsedInBatch = Number(
            (batch.creditsUsedInBatch + rec.actualCredits).toFixed(4),
          )
          batch.imagesGeneratedInBatch += 1
          batch.downloadedMediaCount = (batch.downloadedMediaCount ?? 0) + 1
          item.latestAssetId = rec.asset.id
          item.latestVersion = rec.asset.version
          item.providerJobId = task.providerJobId
          if (task.flowProjectId) item.frameFlowProjectId = task.flowProjectId
          if (rec.remoteMediaId ?? task.recoveredRemoteMediaId) {
            item.frameRemoteMediaId = rec.remoteMediaId ?? task.recoveredRemoteMediaId ?? null
          }
          item.frameReconciliation = null
          item.frameDownloadStatus = 'downloaded'
          item.framePipelineStage = 'saved_in_atlas'
          item.lastDecisionReason = 'reconciled_existing_flow_job'
          item.status = 'qc_reviewing'
          item.stageTimestamps = {
            ...(item.stageTimestamps ?? {}),
            downloadFinishedAt: savedAtIso,
            savedToAtlasAt: savedAtIso,
            uiNotifiedAt: savedAtIso,
          }
          item.updatedAt = savedAtIso
          pushActivity(batch, {
            sceneNumber: task.sceneNumber,
            sceneId: item.sceneId,
            phase: 'downloading_frame',
            message: `Frame ${item.sceneId} recuperado pelo Watchdog e salvo no Atlas — enviado para QC paralelo.`,
          })
          runtime.activeDownloads.delete(task.id)
          syncAndPersist(true)
          drainQcQueue()
          wakeCoordinator()
          return
        }

        if (task.kind === 'broll_video') {
          const env = await flowSceneService.completeBrollVideoDownload(task.context, task.remoteJob)
          const data = (env.data ?? {}) as {
            asset?: AiStudioSceneAssetRecord
            persistedMediaSaved?: boolean
          }
          const isFreeBecamePaidWithSavedVideo =
            env.status !== 'ok' &&
            env.error?.code === 'FREE_MODALITY_BECAME_PAID' &&
            Boolean(data.persistedMediaSaved && data.asset)
          if (env.status !== 'ok' && !isFreeBecamePaidWithSavedVideo) {
            throw new Error(env.error?.message || 'Falha ao baixar/validar vídeo B-roll.')
          }
          if (!data.asset) {
            throw new Error(env.error?.message || 'Falha ao baixar/validar vídeo B-roll.')
          }
          if (typeof env.cost?.confirmedCredits === 'number') {
            batch.creditsUsedInBatch = Number(
              (batch.creditsUsedInBatch + env.cost.confirmedCredits).toFixed(4),
            )
          }
          const savedAtIso = new Date().toISOString()
          batch.videosGeneratedInBatch = (batch.videosGeneratedInBatch ?? 0) + 1
          batch.downloadedMediaCount = (batch.downloadedMediaCount ?? 0) + 1
          item.latestVideoAssetId = data.asset.id
          item.latestVideoVersion = data.asset.version
          item.videoProviderJobId = task.providerJobId
          const vidFlowProjectId =
            task.context.flowProjectId ||
            (typeof data.asset.qcReport?.flowProjectId === 'string' &&
              data.asset.qcReport.flowProjectId.trim()) ||
            null
          if (vidFlowProjectId) item.videoFlowProjectId = vidFlowProjectId
          const vidRemoteMediaId =
            (typeof data.asset.qcReport?.remoteMediaId === 'string' &&
              data.asset.qcReport.remoteMediaId.trim()) ||
            (typeof task.remoteJob.assets?.[0]?.metadata?.mediaId === 'string' &&
              task.remoteJob.assets[0].metadata.mediaId.trim()) ||
            null
          if (vidRemoteMediaId) item.videoRemoteMediaId = vidRemoteMediaId
          item.videoReconciliation = null
          item.videoDownloadStatus = 'downloaded'
          item.videoPipelineStage = 'saved_in_atlas'
          item.videoStatus = 'completed'
          item.lastVideoError = null
          item.lastVideoErrorCode = null
          item.stageTimestamps = {
            ...(item.stageTimestamps ?? {}),
            downloadFinishedAt: savedAtIso,
            savedToAtlasAt: savedAtIso,
            uiNotifiedAt: savedAtIso,
          }
          item.updatedAt = savedAtIso
          rateLimitBackoffsByVideoScene.delete(task.sceneNumber)

          if (isFreeBecamePaidWithSavedVideo) {
            const errMsg = env.error?.message || 'Modalidade gratuita alterada para paga.'
            item.lastDecisionReason = 'saved_before_free_modality_pause'
            hardPaused = true
            batch.status = 'paused'
            batch.pauseReason = 'needs_attention'
            batch.currentPhase = 'paused'
            batch.pausedAt = savedAtIso
            batch.errorMessage = `[FREE_MODALITY_BECAME_PAID] ${errMsg}`
            batch.lastStopReasonDetail = batch.errorMessage
            batch.currentStageLabel = `Vídeo B-roll ${item.sceneId} salvo no Atlas; lote pausado antes dos próximos vídeos porque a modalidade gratuita mudou para paga.`
            pushActivity(batch, {
              sceneNumber: task.sceneNumber,
              sceneId: item.sceneId,
              phase: 'paused',
              message: batch.currentStageLabel,
            })
            return
          }

          item.lastDecisionReason = 'generated_and_saved'
          batch.currentPhase = 'broll_video_completed'
          pushActivity(batch, {
            sceneNumber: task.sceneNumber,
            sceneId: item.sceneId,
            phase: 'broll_video_completed',
            message: `Vídeo B-roll ${item.sceneId} v${data.asset.version} salvo no Atlas e validado tecnicamente.`,
          })
          return
        }

        if (task.kind === 'recovered_broll_video') {
          const rec = await flowSceneService.completeRecoveredBrollVideoDownload({
            ownerUserId,
            projectId: batch.projectId,
            runId,
            sceneNumber: task.sceneNumber,
            sceneId: item.sceneId,
            ledgerEntry: task.ledgerEntry,
            remoteJob: task.remoteJob,
            recoveredRemoteMediaId: task.recoveredRemoteMediaId ?? null,
            flowProjectId: task.flowProjectId ?? null,
            autoApproveVideoOnComplete: batch.approvalMode === 'autonomous',
            jobId: task.jobId,
          })
          const savedAtIso = new Date().toISOString()
          batch.creditsUsedInBatch = Number(
            (batch.creditsUsedInBatch + rec.actualCredits).toFixed(4),
          )
          batch.videosGeneratedInBatch = (batch.videosGeneratedInBatch ?? 0) + 1
          batch.downloadedMediaCount = (batch.downloadedMediaCount ?? 0) + 1
          item.latestVideoAssetId = rec.asset.id
          item.latestVideoVersion = rec.asset.version
          item.videoProviderJobId = task.providerJobId
          const recFlowProjectId =
            task.flowProjectId ||
            (typeof rec.asset.qcReport?.flowProjectId === 'string' &&
              rec.asset.qcReport.flowProjectId.trim()) ||
            null
          if (recFlowProjectId) item.videoFlowProjectId = recFlowProjectId
          if (rec.remoteMediaId ?? task.recoveredRemoteMediaId) {
            item.videoRemoteMediaId = rec.remoteMediaId ?? task.recoveredRemoteMediaId ?? null
          }
          item.videoReconciliation = null
          item.videoDownloadStatus = 'downloaded'
          item.videoPipelineStage = 'saved_in_atlas'
          item.lastDecisionReason = 'reconciled_existing_flow_job'
          item.videoStatus = 'completed'
          item.lastVideoError = null
          item.lastVideoErrorCode = null
          item.stageTimestamps = {
            ...(item.stageTimestamps ?? {}),
            downloadFinishedAt: savedAtIso,
            savedToAtlasAt: savedAtIso,
            uiNotifiedAt: savedAtIso,
          }
          item.updatedAt = savedAtIso
          batch.currentPhase = 'broll_video_completed'
          pushActivity(batch, {
            sceneNumber: task.sceneNumber,
            sceneId: item.sceneId,
            phase: 'broll_video_completed',
            message: `Vídeo B-roll ${item.sceneId} recuperado pelo Watchdog (${task.providerJobId}) e salvo no Atlas sem duplicação!`,
          })
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        task.attempts += 1
        const maxDownloadAttempts = 4
        if (task.attempts < maxDownloadAttempts && !control.cancelRequested) {
          const retryDelayMs =
            rateLimitBaseBackoffMs > 50
              ? Math.min(8_000, 1_000 * 2 ** (task.attempts - 1))
              : Math.max(15, Math.min(40, rateLimitBaseBackoffMs || 20))
          batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
          if (isFrame) item.framePipelineStage = 'downloading'
          else item.videoPipelineStage = 'downloading'
          pushActivity(batch, {
            sceneNumber: task.sceneNumber,
            sceneId: item.sceneId,
            phase: isFrame ? 'downloading_frame' : 'downloading_broll_video',
            message: `Falha transitória no download de ${item.sceneId} (tentativa ${task.attempts}/${maxDownloadAttempts}) — retentando download em ${retryDelayMs}ms sem regerar mídia: ${msg}`,
          })
          await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
          if (!control.cancelRequested) runtime.downloadQueue.push(task)
        } else {
          runtime.downloadFailedCount += 1
          const ledgerRequestId =
            task.kind === 'frame_image' || task.kind === 'broll_video'
              ? task.context.requestId
              : task.ledgerEntry.requestId
          await withSerializedDbMutation(() => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: ledgerRequestId,
              status: 'uncertain_needs_reconciliation',
              actualCredits: null,
              errorCode: 'FLOW_DOWNLOAD_FAILED',
              metadataPatch: {
                recoverableDownload: true,
                lastDownloadError: msg,
                lastDownloadFailedAt: new Date().toISOString(),
              },
            })
          }).catch(() => undefined)
          if (isFrame) {
            item.frameDownloadStatus = 'error'
            item.framePipelineStage = 'failed'
            item.status = 'failed'
            item.lastDecisionReason = 'download_failed_preserved_for_reconcile'
            item.lastError = `[DOWNLOAD_FAILED] Mídia concluída no Flow (${task.providerJobId}), mas download falhou após ${maxDownloadAttempts} tentativas (preservada para retomada sem regerar): ${msg}`
          } else {
            item.videoDownloadStatus = 'error'
            item.videoPipelineStage = 'failed'
            item.videoStatus = 'paused_needs_intervention'
            item.lastDecisionReason = 'download_failed_preserved_for_reconcile'
            item.lastVideoErrorCode = 'DOWNLOAD_FAILED'
            item.lastVideoError = `Vídeo gerado remotamente (${task.providerJobId}), mas download falhou após ${maxDownloadAttempts} tentativas (preservado sem regerar): ${msg}`
          }
          item.updatedAt = new Date().toISOString()
          pushActivity(batch, {
            sceneNumber: task.sceneNumber,
            sceneId: item.sceneId,
            phase: 'failed',
            message: `Falha no download de ${item.sceneId} (${task.providerJobId}) — job remoto preservado no ledger para reconciliação sem duplicar: ${msg}`,
          })
        }
      } finally {
        runtime.activeDownloads.delete(task.id)
        syncAndPersist(true)
        wakeCoordinator()
      }
    }

    const drainDownloadQueue = () => {
      if (control.cancelRequested) return
      const maxParallelDownloads = 4
      while (runtime.downloadQueue.length > 0 && runtime.activeDownloads.size < maxParallelDownloads) {
        const task = runtime.downloadQueue.shift()!
        void runDownloadTask(task)
      }
    }

    const pollWatchdogJobs = async () => {
      if (runtime.watchdogJobs.size === 0) return
      const nowMs = Date.now()
      const dueJobs = [...runtime.watchdogJobs.values()].filter((w) => nowMs >= w.nextPollAtMs)
      if (dueJobs.length === 0) return

      await Promise.all(
        dueJobs.map(async (wj) => {
          const item = batch.items[String(wj.sceneNumber)]
          const pollRes = await flowSceneService.pollRemoteFlowJob(wj.providerJobId)
          const checkedMs = Date.now()
          wj.lastCheckedAt = new Date(checkedMs).toISOString()

          if (!pollRes.ok) {
            if (pollRes.notFound) {
              runtime.watchdogJobs.delete(wj.providerJobId)
              wj.dispatchLease?.release({ ok: false, category: 'result_missing' })
              const isVideo = wj.kind === 'broll_video'
              await withSerializedDbMutation(() => {
                aiStudioRepository.updateCostLedgerEntryStatus({
                  requestId: wj.requestId,
                  status: 'released',
                  actualCredits: 0,
                  ...(isVideo ? { generatedVideosCount: 0 } : { generatedImagesCount: 0 }),
                  errorCode: 'FLOW_JOB_NOT_FOUND',
                })
              })
              if (item) {
                if (isVideo) {
                  item.videoStatus =
                    (item.videoAttempts ?? 1) < (item.maxVideoAttempts ?? 2)
                      ? 'ready_to_generate'
                      : 'error'
                  item.lastVideoErrorCode = 'FLOW_JOB_NOT_FOUND'
                  item.lastVideoError = `Job remoto ${wj.providerJobId} não encontrado no FlowPilot.`
                } else {
                  item.status = item.attempts < item.maxAttempts ? 'pending' : 'failed'
                  item.lastError = `[FLOW_JOB_NOT_FOUND] Job remoto ${wj.providerJobId} não encontrado.`
                }
                item.updatedAt = wj.lastCheckedAt
              }
              return
            }

            wj.consecutivePollErrors += 1
            const backoffMs = Math.min(
              30_000,
              Math.max(watchdogPollIntervalMs, 1_000) * Math.min(6, wj.consecutivePollErrors),
            )
            wj.nextPollAtMs = checkedMs + backoffMs
            if (item) {
              if (wj.kind === 'frame_image') item.framePipelineStage = 'recovering_connection'
              else item.videoPipelineStage = 'recovering_connection'
            }
            wj.stageLabel = pollRes.rateLimited
              ? `Rate limit ao consultar ${wj.sceneId} (${wj.providerJobId}) — aguardando ${Math.round(backoffMs / 1000)}s`
              : `Recuperando conexão com o Flow para ${wj.sceneId} (${wj.providerJobId})`
            return
          }

          wj.consecutivePollErrors = 0
          const remoteJob = pollRes.job

          if (remoteJob.status === 'completed' && remoteJob.assets && remoteJob.assets.length > 0) {
            runtime.watchdogJobs.delete(wj.providerJobId)
            // Libera o provedor imediatamente antes do download local e do QC (pipeline paralela).
            wj.dispatchLease?.release({ ok: true })
            const detectedIso = new Date(checkedMs).toISOString()
            const flowDoneMs = remoteJob.finishedAt ? Date.parse(remoteJob.finishedAt) : NaN
            const detectLagMs = Number.isFinite(flowDoneMs) ? Math.max(0, checkedMs - flowDoneMs) : undefined
            if (item) {
              if (wj.kind === 'frame_image') item.framePipelineStage = 'completed_in_flow'
              else item.videoPipelineStage = 'completed_in_flow'
              item.stageTimestamps = {
                ...(item.stageTimestamps ?? {}),
                flowCompletedAt: remoteJob.finishedAt ?? detectedIso,
                detectedAt: detectedIso,
              }
              item.updatedAt = detectedIso
            }
            const providerStagePatch = mapProviderTimingsToStagePatch(remoteJob.providerTimings)
            sharedFlowStageTimings.record({
              targetKind: wj.kind === 'frame_image' ? 'frame' : 'broll_video',
              runId,
              targetId: wj.sceneId,
              providerJobId: wj.providerJobId,
              ...providerStagePatch,
              generationMs:
                providerStagePatch.generationMs ??
                Math.max(0, (wj.generationFinishedAtMs ?? checkedMs) - wj.submittedAtMs),
              ...(detectLagMs != null ? { detectLagMs } : {}),
              ...(item && item.attempts > 1 ? { retryAttempt: item.attempts - 1 } : {}),
              timestamps: {
                submittedAt: wj.submittedAt,
                flowCompletedAt:
                  remoteJob.finishedAt ??
                  (wj.generationFinishedAtMs ? new Date(wj.generationFinishedAtMs).toISOString() : detectedIso),
                detectedAt: detectedIso,
              },
            })
            if (wj.kind === 'frame_image') {
              if (wj.frameContext) {
                runtime.downloadQueue.push({
                  id: `dl-img-${wj.providerJobId}`,
                  kind: 'frame_image',
                  sceneNumber: wj.sceneNumber,
                  sceneId: wj.sceneId,
                  providerJobId: wj.providerJobId,
                  remoteJob,
                  context: wj.frameContext,
                  attempts: 0,
                })
              } else if (wj.ledgerEntry) {
                runtime.downloadQueue.push({
                  id: `dl-rec-img-${wj.providerJobId}`,
                  kind: 'recovered_frame_image',
                  sceneNumber: wj.sceneNumber,
                  sceneId: wj.sceneId,
                  providerJobId: wj.providerJobId,
                  remoteJob,
                  ledgerEntry: wj.ledgerEntry,
                  jobId: wj.jobId,
                  attempts: 0,
                })
              }
            } else if (wj.videoContext) {
              runtime.downloadQueue.push({
                id: `dl-vid-${wj.providerJobId}`,
                kind: 'broll_video',
                sceneNumber: wj.sceneNumber,
                sceneId: wj.sceneId,
                providerJobId: wj.providerJobId,
                remoteJob,
                context: wj.videoContext,
                attempts: 0,
              })
            } else if (wj.ledgerEntry) {
              runtime.downloadQueue.push({
                id: `dl-rec-vid-${wj.providerJobId}`,
                kind: 'recovered_broll_video',
                sceneNumber: wj.sceneNumber,
                sceneId: wj.sceneId,
                providerJobId: wj.providerJobId,
                remoteJob,
                ledgerEntry: wj.ledgerEntry,
                jobId: wj.jobId,
                attempts: 0,
              })
            }
            drainDownloadQueue()
            wakeCoordinator()
            return
          }

          if (remoteJob.status === 'failed' || remoteJob.status === 'cancelled') {
            runtime.watchdogJobs.delete(wj.providerJobId)
            const isVideo = wj.kind === 'broll_video'
            const errText = remoteJob.errorMessage || `Job remoto ${remoteJob.status}`
            const rawRemoteErrorCode = ((remoteJob as { errorCode?: string | null }).errorCode ?? '').trim()
            const errClass = classifyFlowError({
              providerErrorCode: rawRemoteErrorCode || null,
              message: errText,
            })
            wj.dispatchLease?.release({
              ok: false,
              category: errClass.category,
            })

            const isDefinitiveProviderRejection =
              errClass.category === 'rate_limit' ||
              errClass.category === 'upload_failure' ||
              errClass.category === 'auth_error' ||
              errClass.category === 'permanent_provider_restriction' ||
              /^(?:rate_limited|credits_exhausted|insufficient_credits|generation_blocked|policy_blocked|references_not_attached|project_not_found)$/i.test(
                rawRemoteErrorCode,
              )

            const isPipelinedCorrelationFallbackForImage =
              !isVideo && /unrecognized_network_response_while_pipelined/i.test(errText)

            if (
              remoteJob.status === 'failed' &&
              !isDefinitiveProviderRejection &&
              !isPipelinedCorrelationFallbackForImage &&
              (isFlowTimeoutOrPostSubmitUncertainError(rawRemoteErrorCode || null, errText) ||
                (!isVideo && wj.generationFinished) ||
                /generation_timeout|did\s+not\s+finish.*30\s+minutes|exists\s+in\s+flow/i.test(errText))
            ) {
              const timeoutExistsCode = 'FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW'
              const resolvedFlowProjectId =
                remoteJob.flowProjectId?.trim() ||
                wj.videoContext?.flowProjectId?.trim() ||
                wj.frameContext?.resolvedBoundFlowProjectId?.trim() ||
                extractFlowProjectIdFromText(errText) ||
                (isVideo ? item?.videoFlowProjectId : item?.frameFlowProjectId) ||
                null
              const resolvedFlowProjectUrl = buildFlowProjectUrl(resolvedFlowProjectId)
              const resolvedStartFrameFileName =
                remoteJob.startFrameFileName?.trim() ||
                wj.videoContext?.startFrameFileName?.trim() ||
                null
              const supportsInspection = flowSceneService.supportsRemoteProjectInspection()
              await withSerializedDbMutation(() => {
                aiStudioRepository.updateCostLedgerEntryStatus({
                  requestId: wj.requestId,
                  status: 'uncertain_needs_reconciliation',
                  actualCredits: null,
                  ...(isVideo ? { generatedVideosCount: 1 } : { generatedImagesCount: 1 }),
                  errorCode: timeoutExistsCode,
                  metadataPatch: {
                    providerErrorMessage: errText,
                    ...(resolvedFlowProjectId ? { flowProjectId: resolvedFlowProjectId } : {}),
                    ...(resolvedFlowProjectUrl ? { flowProjectUrl: resolvedFlowProjectUrl } : {}),
                    ...(resolvedStartFrameFileName
                      ? { startFrameFileName: resolvedStartFrameFileName }
                      : {}),
                    reconciliationState: supportsInspection ? 'processing' : 'indeterminate',
                    reconciliationLastCheckedAt: wj.lastCheckedAt,
                  },
                })
              })
              if (wj.jobId) {
                await defaultAiStudioAsyncJobManager
                  .failJob({
                    jobId: wj.jobId,
                    errorCode: timeoutExistsCode,
                    errorMessage: errText,
                    providerJobId: wj.providerJobId,
                  })
                  .catch(() => undefined)
              }
              if (item) {
                const nextCheckAtMs = checkedMs + remoteReconciliationIntervalMs
                const nextCheckAtIso = supportsInspection
                  ? new Date(nextCheckAtMs).toISOString()
                  : null
                const summary = supportsInspection
                  ? `Timeout de 30 min no FlowPilot (${wj.providerJobId}). Atlas consultará automaticamente o projeto no Google Flow para recuperar ou liberar sem duplicar.`
                  : `Tempo limite de 30 min no FlowPilot (vídeo pode já existir no Google Flow; não duplicado): ${errText}`
                const snap: RemoteJobReconciliationSnapshot = {
                  requestId: wj.requestId,
                  providerJobId: wj.providerJobId,
                  kind: wj.kind,
                  sceneNumber: wj.sceneNumber,
                  sceneId: wj.sceneId,
                  flowProjectId: resolvedFlowProjectId,
                  flowProjectUrl: resolvedFlowProjectUrl,
                  startFrameFileName: resolvedStartFrameFileName,
                  state: supportsInspection ? 'processing' : 'indeterminate',
                  attempts: 0,
                  lastCheckedAt: wj.lastCheckedAt,
                  nextCheckAt: nextCheckAtIso,
                  summary,
                  remoteMediaId: null,
                  canSafelyResubmit: false,
                }
                if (isVideo) {
                  item.videoStatus = 'paused_needs_intervention'
                  if (resolvedFlowProjectId) item.videoFlowProjectId = resolvedFlowProjectId
                  item.videoReconciliation = snap
                  item.lastVideoErrorCode = timeoutExistsCode
                  item.lastVideoError = summary
                } else {
                  item.status = 'failed'
                  if (resolvedFlowProjectId) item.frameFlowProjectId = resolvedFlowProjectId
                  item.frameReconciliation = snap
                  item.lastError = `[${timeoutExistsCode}] ${summary}`
                }
                if (supportsInspection) {
                  const freshLedger = aiStudioRepository.getCostLedgerByRequestId(wj.requestId)
                  if (freshLedger) {
                    runtime.reconciliationTargets.set(wj.requestId, {
                      requestId: wj.requestId,
                      providerJobId: wj.providerJobId,
                      jobId: wj.jobId,
                      kind: wj.kind,
                      sceneNumber: wj.sceneNumber,
                      sceneId: wj.sceneId,
                      flowProjectId: resolvedFlowProjectId,
                      flowProjectUrl: resolvedFlowProjectUrl,
                      startFrameFileName: resolvedStartFrameFileName,
                      model: wj.model,
                      isLowerPriority: wj.isLowerPriority,
                      submittedAt: wj.submittedAt,
                      lastCheckedAt: wj.lastCheckedAt,
                      nextCheckAtMs,
                      attempts: 0,
                      lastState: 'processing',
                      summary,
                      supportsProjectInspection: true,
                      ledgerEntry: freshLedger,
                    })
                  }
                }
                item.updatedAt = wj.lastCheckedAt
                pushActivity(batch, {
                  sceneNumber: wj.sceneNumber,
                  sceneId: wj.sceneId,
                  phase: supportsInspection
                    ? 'watchdog_reconciling'
                    : isVideo
                      ? 'broll_video_paused'
                      : 'failed',
                  message: supportsInspection
                    ? `Timeout de 30 min em ${wj.sceneId} (${wj.providerJobId}) — reconciliação automática no Google Flow agendada sem bloquear a fila Veo.`
                    : `Watchdog pausou apenas ${wj.sceneId} sem duplicar (timeout 30 min no FlowPilot) — demais filas continuam.`,
                })
              }
              wakeCoordinator()
              return
            }

            const isRateLimitedRemoteFailure =
              errClass.category === 'rate_limit' ||
              isRateLimitOrTransientFlowError(rawRemoteErrorCode.toUpperCase(), errText)
            const isAttachmentFailure =
              !isVideo && /references_not_attached|anexad|upload.*ingred/i.test(errText)
            const errCode = isRateLimitedRemoteFailure
              ? 'FLOW_RATE_LIMITED'
              : isVideo
                ? 'FLOW_VIDEO_GENERATION_FAILED'
                : isAttachmentFailure
                  ? 'FLOW_INGREDIENTS_ATTACHMENT_FAILED'
                  : 'FLOW_GENERATION_FAILED'
            await withSerializedDbMutation(() => {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId: wj.requestId,
                status: 'released',
                actualCredits: 0,
                ...(isVideo ? { generatedVideosCount: 0 } : { generatedImagesCount: 0 }),
                errorCode: errCode,
                metadataPatch: { providerErrorMessage: errText },
              })
            })
            if (wj.jobId) {
              await defaultAiStudioAsyncJobManager
                .failJob({
                  jobId: wj.jobId,
                  errorCode: errCode,
                  errorMessage: errText,
                  providerJobId: wj.providerJobId,
                })
                .catch(() => undefined)
            }
            if (item) {
              if (isRateLimitedRemoteFailure) {
                const rlMap = isVideo ? rateLimitBackoffsByVideoScene : rateLimitBackoffsByImageScene
                const rlCount = (rlMap.get(wj.sceneNumber) ?? 0) + 1
                rlMap.set(wj.sceneNumber, rlCount)
                const baseWaitMs =
                  this.callbacks.rateLimitBaseBackoffMs != null
                    ? rateLimitBaseBackoffMs
                    : Math.max(15_000, rateLimitBaseBackoffMs)
                const waitMs = Math.min(3 * 60_000, baseWaitMs * Math.min(4, rlCount))
                const cooldownTargetMs = checkedMs + waitMs
                if (isVideo) {
                  item.videoAttempts = Math.max(0, (item.videoAttempts ?? 1) - 1)
                  item.videoStatus = 'ready_to_generate'
                  item.videoPipelineStage = 'queued'
                  item.videoProviderJobId = null
                  item.videoReconciliation = null
                  item.lastVideoErrorCode = errCode
                  item.lastVideoError = `Limite temporário do Google Flow — retomando automaticamente em ~${Math.round(waitMs / 1000)}s.`
                  videoCooldownUntilByScene.set(wj.sceneNumber, cooldownTargetMs)
                } else {
                  item.attempts = Math.max(0, item.attempts - 1)
                  item.status = 'pending'
                  item.framePipelineStage = 'queued'
                  item.providerJobId = null
                  item.frameReconciliation = null
                  item.lastDecisionReason = 'rate_limited_auto_requeued'
                  item.lastError = `Limite temporário do Google Flow — retomando automaticamente em ~${Math.round(waitMs / 1000)}s.`
                  imageCooldownUntilByScene.set(wj.sceneNumber, cooldownTargetMs)
                }
                batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
                item.updatedAt = wj.lastCheckedAt
                pushActivity(batch, {
                  sceneNumber: wj.sceneNumber,
                  sceneId: wj.sceneId,
                  phase: 'generating',
                  message: `Limite temporário do Google Flow em ${wj.sceneId} (${wj.providerJobId}) — card devolvido à fila sem perder tentativa (retomada automática em ~${Math.round(waitMs / 1000)}s).`,
                })
                syncAndPersist(true)
                wakeCoordinator()
                return
              }
              if (isPipelinedCorrelationFallbackForImage) {
                const fbCount = (pipelineFallbackRetriesByScene.get(wj.sceneNumber) ?? 0) + 1
                pipelineFallbackRetriesByScene.set(wj.sceneNumber, fbCount)
                if (fbCount <= 2) {
                  const waitMs = 3_000
                  item.attempts = Math.max(0, item.attempts - 1)
                  item.status = 'pending'
                  item.framePipelineStage = 'queued'
                  item.providerJobId = null
                  item.frameReconciliation = null
                  item.lastDecisionReason = 'pipeline_correlation_auto_requeued'
                  item.lastError =
                    'Fallback automático de correlação no Google Flow — reenviando em série sem perder tentativa.'
                  imageCooldownUntilByScene.set(wj.sceneNumber, checkedMs + waitMs)
                  batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
                  item.updatedAt = wj.lastCheckedAt
                  pushActivity(batch, {
                    sceneNumber: wj.sceneNumber,
                    sceneId: wj.sceneId,
                    phase: 'generating',
                    message: `Fallback de correlação em ${wj.sceneId} (${wj.providerJobId}) — card devolvido à fila automaticamente sem perder tentativa.`,
                  })
                  syncAndPersist(true)
                  wakeCoordinator()
                  return
                }
              }
              if (isVideo) {
                item.lastVideoErrorCode = errCode
                item.lastVideoError = `[${errCode}] ${errText}`
                item.videoProviderJobId = null
                item.videoStatus =
                  (item.videoAttempts ?? 1) < (item.maxVideoAttempts ?? 2)
                    ? 'ready_to_generate'
                    : 'error'
                item.videoPipelineStage = item.videoStatus === 'ready_to_generate' ? 'queued' : 'failed'
              } else {
                item.lastError = `[${errCode}] ${errText}`
                item.providerJobId = null
                item.status = item.attempts < item.maxAttempts ? 'pending' : 'failed'
                item.framePipelineStage = item.status === 'pending' ? 'queued' : 'failed'
              }
              item.updatedAt = wj.lastCheckedAt
              pushActivity(batch, {
                sceneNumber: wj.sceneNumber,
                sceneId: wj.sceneId,
                phase: 'failed',
                message: `Falha remota em ${wj.sceneId} (${wj.providerJobId}): ${errText} — demais filas continuam.`,
              })
              syncAndPersist(true)
            }
            wakeCoordinator()
            return
          }

          const elapsedMs = checkedMs - wj.submittedAtMs
          if (wj.timeoutMs > 0 && Number.isFinite(wj.timeoutMs) && elapsedMs >= wj.timeoutMs) {
            runtime.watchdogJobs.delete(wj.providerJobId)
            wj.dispatchLease?.release({ ok: false, category: 'remote_result_uncertain' })
            const isVideo = wj.kind === 'broll_video'
            const timeoutCode = isVideo ? 'FLOW_VIDEO_POLL_TIMEOUT' : 'FLOW_POLL_TIMEOUT'
            const resolvedFlowProjectId =
              remoteJob.flowProjectId?.trim() ||
              wj.videoContext?.flowProjectId?.trim() ||
              wj.frameContext?.resolvedBoundFlowProjectId?.trim() ||
              (isVideo ? item?.videoFlowProjectId : item?.frameFlowProjectId) ||
              null
            const resolvedFlowProjectUrl = buildFlowProjectUrl(resolvedFlowProjectId)
            const resolvedStartFrameFileName =
              remoteJob.startFrameFileName?.trim() ||
              wj.videoContext?.startFrameFileName?.trim() ||
              null
            const supportsInspection = flowSceneService.supportsRemoteProjectInspection()
            const timeoutMsg = `Tempo limite (${Math.max(1, Math.round(wj.timeoutMs / 60_000))} min) atingido para ${wj.sceneId} (${wj.providerJobId}). Job remoto preservado para reconciliação automática sem duplicação.`
            await withSerializedDbMutation(() => {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId: wj.requestId,
                status: 'uncertain_needs_reconciliation',
                actualCredits: null,
                ...(isVideo ? { generatedVideosCount: 1 } : { generatedImagesCount: 1 }),
                errorCode: timeoutCode,
                metadataPatch: {
                  watchdogTimeoutAt: wj.lastCheckedAt,
                  timeoutMs: wj.timeoutMs,
                  ...(resolvedFlowProjectId ? { flowProjectId: resolvedFlowProjectId } : {}),
                  ...(resolvedFlowProjectUrl ? { flowProjectUrl: resolvedFlowProjectUrl } : {}),
                  ...(resolvedStartFrameFileName
                    ? { startFrameFileName: resolvedStartFrameFileName }
                    : {}),
                  reconciliationState: supportsInspection ? 'processing' : 'indeterminate',
                  reconciliationLastCheckedAt: wj.lastCheckedAt,
                },
              })
            })
            if (wj.jobId) {
              await defaultAiStudioAsyncJobManager
                .failJob({
                  jobId: wj.jobId,
                  errorCode: timeoutCode,
                  errorMessage: timeoutMsg,
                  providerJobId: wj.providerJobId,
                })
                .catch(() => undefined)
            }
            if (item) {
              const nextCheckAtMs = checkedMs + remoteReconciliationIntervalMs
              const snap: RemoteJobReconciliationSnapshot = {
                requestId: wj.requestId,
                providerJobId: wj.providerJobId,
                kind: wj.kind,
                sceneNumber: wj.sceneNumber,
                sceneId: wj.sceneId,
                flowProjectId: resolvedFlowProjectId,
                flowProjectUrl: resolvedFlowProjectUrl,
                startFrameFileName: resolvedStartFrameFileName,
                state: supportsInspection ? 'processing' : 'indeterminate',
                attempts: 0,
                lastCheckedAt: wj.lastCheckedAt,
                nextCheckAt: supportsInspection ? new Date(nextCheckAtMs).toISOString() : null,
                summary: timeoutMsg,
                remoteMediaId: null,
                canSafelyResubmit: false,
              }
              if (isVideo) {
                item.videoStatus = 'paused_needs_intervention'
                if (resolvedFlowProjectId) item.videoFlowProjectId = resolvedFlowProjectId
                item.videoReconciliation = snap
                item.lastVideoErrorCode = timeoutCode
                item.lastVideoError = timeoutMsg
              } else {
                item.status = 'failed'
                if (resolvedFlowProjectId) item.frameFlowProjectId = resolvedFlowProjectId
                item.frameReconciliation = snap
                item.lastError = `[${timeoutCode}] ${timeoutMsg}`
              }
              if (supportsInspection) {
                const freshLedger = aiStudioRepository.getCostLedgerByRequestId(wj.requestId)
                if (freshLedger) {
                  runtime.reconciliationTargets.set(wj.requestId, {
                    requestId: wj.requestId,
                    providerJobId: wj.providerJobId,
                    jobId: wj.jobId,
                    kind: wj.kind,
                    sceneNumber: wj.sceneNumber,
                    sceneId: wj.sceneId,
                    flowProjectId: resolvedFlowProjectId,
                    flowProjectUrl: resolvedFlowProjectUrl,
                    startFrameFileName: resolvedStartFrameFileName,
                    model: wj.model,
                    isLowerPriority: wj.isLowerPriority,
                    submittedAt: wj.submittedAt,
                    lastCheckedAt: wj.lastCheckedAt,
                    nextCheckAtMs,
                    attempts: 0,
                    lastState: 'processing',
                    summary: timeoutMsg,
                    supportsProjectInspection: true,
                    ledgerEntry: freshLedger,
                  })
                }
              }
              item.updatedAt = wj.lastCheckedAt
              pushActivity(batch, {
                sceneNumber: wj.sceneNumber,
                sceneId: wj.sceneId,
                phase: supportsInspection
                  ? 'watchdog_reconciling'
                  : isVideo
                    ? 'broll_video_paused'
                    : 'failed',
                message: timeoutMsg,
              })
            }
            wakeCoordinator()
            return
          }

          wj.status = remoteJob.status === 'queued' ? 'queued' : 'running'
          const flowPilotDownloading =
            remoteJob.providerRawStatus === 'downloading' ||
            remoteJob.stageLabel === 'Baixando mídia do Flow'
          // Renova o heartbeat do lease global apenas enquanto o provedor responde de forma saudável
          wj.dispatchLease?.touch(
            flowPilotDownloading
              ? 'completed_in_flow'
              : wj.status === 'queued'
                ? 'accepted_by_flow'
                : 'generating_in_flow',
          )
          if (wj.kind === 'frame_image' && flowPilotDownloading && !wj.generationFinished) {
            wj.generationFinished = true
            wj.generationFinishedAtMs = checkedMs
            wj.dispatchLease?.release({ ok: true })
            if (item) {
              const genDoneIso = new Date(checkedMs).toISOString()
              item.stageTimestamps = {
                ...(item.stageTimestamps ?? {}),
                flowCompletedAt: item.stageTimestamps?.flowCompletedAt ?? genDoneIso,
                detectedAt: item.stageTimestamps?.detectedAt ?? genDoneIso,
              }
            }
            wakeCoordinator()
          }
          if (item) {
            const truthfulStage = flowPilotDownloading
              ? 'completed_in_flow'
              : wj.status === 'queued'
                ? 'accepted_by_flow'
                : 'generating_in_flow'
            if (wj.kind === 'frame_image') {
              item.framePipelineStage = truthfulStage
            } else {
              item.videoPipelineStage = truthfulStage
            }
          }
          wj.stageLabel =
            wj.status === 'queued'
              ? `Solicitação aceita pelo Flow — aguardando vaga na fila para ${wj.sceneId} (${wj.providerJobId})`
              : remoteJob.stageLabel ||
                (wj.kind === 'broll_video'
                  ? `Veo${wj.isLowerPriority ? ' Lower Priority' : ''} processando ${wj.sceneId} (${formatShortElapsed(elapsedMs / 1000)})`
                  : `Google Flow gerando frame ${wj.sceneId} (${formatShortElapsed(elapsedMs / 1000)})`)
          // Quando o FlowPilot já concluiu no Flow e está baixando localmente em loopback, encurta o poll para <=350ms.
          const effectivePollMs = flowPilotDownloading
            ? Math.min(watchdogPollIntervalMs, 350)
            : watchdogPollIntervalMs
          wj.nextPollAtMs = checkedMs + effectivePollMs
        }),
      )

      syncAndPersist(true)
    }

    const pickNextImageSceneToSubmit = (): number | null => {
      const nowMs = Date.now()
      const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
      const scenesByNum = getScenesMap()
      const allRunAssets = aiStudioRepository.listSceneAssetsByRun(runId, ownerUserId)
      const reqByScene = new Map(
        classifySceneImageRequirements({
          scenes: [...scenesByNum.values()],
          assets: allRunAssets,
          fileExists: safeDiskFileExists,
          getFileSize: safeDiskFileSize,
        }).map((r) => [r.sceneNumber, r]),
      )
      for (const sceneNum of batch.orderedSceneNumbers) {
        const item = batch.items[String(sceneNum)]
        const sceneRow = scenesByNum.get(sceneNum)
        if (!item || !sceneRow) continue
        const req = reqByScene.get(sceneNum)
        if (req && !req.requiresInitialFrame) continue
        if (isFrameApprovedAndValid(latestFrames.get(sceneNum))) continue
        if (isFramePendingOnDisk(latestFrames.get(sceneNum))) continue
        if (isSceneImageInFlight(sceneNum)) continue
        if (this.callbacks.isTargetClaimedExternally?.(runId, 'image', sceneNum)) continue
        if (
          item.status === 'approved' ||
          item.status === 'skipped_already_approved' ||
          item.status === 'cancelled' ||
          item.status === 'rejected' ||
          item.status === 'failed' ||
          (batch.approvalMode === 'guided' && item.status === 'waiting_human_approval')
        ) {
          continue
        }
        const cooldownUntil = imageCooldownUntilByScene.get(sceneNum) ?? 0
        if (nowMs < cooldownUntil) continue
        return sceneNum
      }
      return null
    }

    const submitImageScene = async (sceneNum: number) => {
      const item = batch.items[String(sceneNum)]
      const sceneRow = getScenesMap().get(sceneNum)
      if (!item || !sceneRow) return
      const dispatchClaim = this.claimProviderDispatch(runId, 'image', sceneNum)
      if (!dispatchClaim) {
        logger.warn('ai_studio.scene_frame_batch.duplicate_dispatch_prevented', { runId, sceneNumber: sceneNum, kind: 'image' })
        return
      }

      runtime.waitingGovernorImageScenes.add(sceneNum)
      let governorLease: FlowDispatchLease | null = null
      let leaseTransferred = false
      let submitFailureCategory: ReturnType<typeof classifyFlowError>['category'] | null = null
      try {
        try {
          governorLease = await this.governor.acquire({
            runId,
            kind: 'image',
            priority: 'batch',
            targetKey: flowTargetKey.frame(runId, sceneNum),
            projectLane: resolveProjectLane(),
            label: `Frame ${item.sceneId}`,
            signal: {
              get aborted() {
                return control.pauseRequested || control.cancelRequested || hardPaused
              },
            },
          })
        } catch (err) {
          if (err instanceof FlowDispatchAbortedError) return
          throw err
        } finally {
          runtime.waitingGovernorImageScenes.delete(sceneNum)
        }
        runtime.submittingImageScenes.add(sceneNum)
        const uncertain = aiStudioRepository.findBlockingUncertainJob({
          runId,
          toolName: 'flow_generate_image',
          sceneNumber: sceneNum,
        })
        if (uncertain) {
          if (uncertain.providerJobId?.trim()) {
            const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
            const rec = await flowSceneService.recoverOrReconcileLedgerFlowJob({
              ledgerEntry: uncertain,
              allowGoogleFlowProjectInspection: true,
            })
            applyReconciliationOutcome({
              entry: uncertain,
              item,
              sceneNum,
              isVideo: false,
              matchedJobId: null,
              reconciled: rec,
              latestFrames,
            })
            if (rec.outcome === 'ready_for_download') {
              drainDownloadQueue()
              syncAndPersist(true)
              return
            }
            if (
              rec.outcome !== 'failed_released' &&
              rec.outcome !== 'not_found_released' &&
              item.status !== 'pending'
            ) {
              syncAndPersist(true)
              return
            }
          } else {
            // Imagens no Google Flow não bloqueiam por reserva contábil órfã sem identificador remoto:
            // libera a reserva automaticamente e segue com a geração do frame.
            await withSerializedDbMutation(() => {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId: uncertain.requestId,
                status: 'released',
                actualCredits: 0,
                generatedImagesCount: 0,
                errorCode: 'FLOW_IMAGE_STALE_RESERVATION_RELEASED',
                metadataPatch: {
                  autoReleasedAt: new Date().toISOString(),
                  autoReleasedReason: 'scene_frame_orphan_reservation_unblocked',
                },
              })
            })
          }
        }

        const attrs = sceneRow.attributes ?? {}
        const pertinentRefIds =
          Array.isArray(item.adjustedPertinentRefIds) && item.adjustedPertinentRefIds.length > 0
            ? item.adjustedPertinentRefIds
            : asStringList(attrs.referenceIds)
        const participants = asStringList(attrs.participants)
        const instruments = asStringList(attrs.instruments)

        const prePlan = flowSceneService.prepareSceneFrameDispatchPlan({
          ownerUserId,
          projectId: batch.projectId,
          runId,
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          prompt: sceneRow.flowPrompt || '',
          pertinentRefIds,
          sceneCategory: item.category,
          participants,
          instruments,
        })
        if (!prePlan.allowed) {
          item.status = 'failed'
          item.lastError = `[${prePlan.errorCode}] ${prePlan.message}`
          if (item.category === 'NARRATIVE_BROLL') {
            item.videoStatus = 'waiting_approved_frame'
            item.lastVideoErrorCode = prePlan.errorCode
            item.lastVideoError = `Vídeo bloqueado: ${prePlan.message}`
          }
          item.updatedAt = new Date().toISOString()
          pushActivity(batch, {
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            phase: 'failed',
            message: `Bloqueio preventivo de continuidade visual: ${prePlan.message}`,
          })
          syncAndPersist(true)
          return
        }

        const run = aiStudioRepository.getRun(runId)!
        const resolvedAspectRatio =
          run.aspectRatio === '9:16' || run.aspectRatio === '1:1' ? run.aspectRatio : '16:9'
        const selectedModel =
          run.productionConfig?.sceneImageModel?.trim() ||
          run.imageModel?.trim() ||
          DEFAULT_AI_STUDIO_IMAGE_MODEL

        item.attempts += 1
        item.status = 'generating'
        item.framePipelineStage = 'preparing_request'
        item.frameDownloadStatus = 'idle'
        item.lastError = null
        item.lastDecisionReason = 'submitted_to_flow'
        const submitNowIso = new Date().toISOString()
        item.stageTimestamps = {
          ...(item.stageTimestamps ?? {}),
          submittedAt: submitNowIso,
        }
        item.updatedAt = submitNowIso
        batch.currentSceneNumber = sceneNum
        batch.currentSceneId = item.sceneId
        batch.currentPhase = item.attempts > 1 ? 'retrying_after_rejection' : 'generating'
        pushActivity(batch, {
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          phase: batch.currentPhase,
          message: `Submetendo frame ${item.sceneId} com ${prePlan.selectedIngredients.length} ingrediente(s) (${prePlan.selectedIngredients.map((i) => i.alias).join(', ')}) — tentativa ${item.attempts}/${item.maxAttempts}.`,
        })
        syncAndPersist(true)

        const requestId = `framebatch-${batch.batchId.slice(0, 12)}-s${sceneNum}-a${item.attempts}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
        defaultAiStudioAsyncJobManager.clearRunCancellationFlag(runId)
        aiStudioRepository.updateRunStatus(runId, {
          status: 'producing',
          productionState: 'generating',
          lastCheckpointStep: `frame_batch_generating_${item.sceneId}`,
          errorMessage: null,
        })
        lastProviderSubmitAtMs = Date.now()

        const pendingSurgical = pendingSurgicalEditByScene.get(sceneNum) ?? null
        if (pendingSurgical) {
          pendingSurgicalEditByScene.delete(sceneNum)
        }

        let submitRes: Awaited<ReturnType<typeof flowSceneService.submitSceneInitialFrameAsync>> | null = null
        if (pendingSurgical && typeof flowSceneService.submitSceneFrameSurgicalEditAsync === 'function') {
          const surgicalAttemptNum = (surgicalEditAttemptsByScene.get(sceneNum) ?? 0) + 1
          surgicalEditAttemptsByScene.set(sceneNum, surgicalAttemptNum)
          pushActivity(batch, {
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            phase: 'retrying_after_rejection',
            message: `Aplicando edição cirúrgica no Flow para ${item.sceneId} (reparo ${surgicalAttemptNum}/${MAX_SURGICAL_EDIT_ATTEMPTS_PER_SCENE} · 0 créditos · preservando enquadramento).`,
          })
          const surgicalRes = await flowSceneService.submitSceneFrameSurgicalEditAsync({
            requestId: `${requestId}-surg`,
            ownerUserId,
            projectId: batch.projectId,
            runId,
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            instruction: pendingSurgical.instruction,
            sourceMediaId: pendingSurgical.sourceMediaId,
            flowProjectId: pendingSurgical.flowProjectId,
            targetRefKinds: pendingSurgical.targetRefKinds,
            sceneCategory: item.category,
            participants,
            instruments,
            imageModel: selectedModel,
            aspectRatio: resolvedAspectRatio,
            maxCreditsPerJob: 0,
            expectedFreeOnly: true,
            autoApproveOnQcPass: batch.approvalMode === 'autonomous',
            allowBusyRemoteJob: true,
            sourceTrigger: 'auto_qc_repair',
          })
          if (surgicalRes.ok) {
            submitRes = surgicalRes
          } else if (surgicalRes.fallbackToFullRegenerate) {
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'retrying_after_rejection',
              message: `Edição cirúrgica indisponível para ${item.sceneId} (${surgicalRes.reason}) — seguindo automaticamente com regeneração completa.`,
            })
          } else {
            submitRes = { ok: false, envelope: surgicalRes.envelope }
          }
        }

        if (!submitRes) {
          submitRes = await flowSceneService.submitSceneInitialFrameAsync({
            requestId,
            ownerUserId,
            projectId: batch.projectId,
            runId,
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            prompt: sceneRow.flowPrompt,
            pertinentRefIds,
            sceneCategory: item.category,
            participants,
            instruments,
            imageModel: selectedModel,
            aspectRatio: resolvedAspectRatio,
            uploadRightsConsented: true,
            expectedFreeOnly:
              run.productionConfig?.flowModality === 'free_only' || batch.maxCreditsPerJob === 0,
            ...(typeof batch.maxCreditsPerJob === 'number' ? { maxCreditsPerJob: batch.maxCreditsPerJob } : {}),
            autoApproveOnQcPass: batch.approvalMode === 'autonomous',
            allowBusyRemoteJob: true,
          })
        }

        if (!submitRes.ok) {
          const errCode = submitRes.envelope.error?.code ?? ''
          const errMsg = submitRes.envelope.error?.message ?? ''
          if (submitRes.envelope.jobId) item.currentJobId = submitRes.envelope.jobId

          if (isAccountOrHardPauseError(errCode)) {
            item.attempts = Math.max(0, item.attempts - 1)
            item.status = 'pending'
            item.framePipelineStage = 'paused'
            item.lastError = `[${errCode}] ${errMsg}`
            item.updatedAt = new Date().toISOString()
            hardPaused = true
            batch.status = 'paused'
            batch.pauseReason =
              errCode === 'FLOW_SESSION_UNAVAILABLE' || errCode === 'FLOW_PROVIDER_UNAVAILABLE'
                ? 'provider_unavailable'
                : 'needs_attention'
            batch.currentPhase = 'paused'
            batch.currentSceneNumber = null
            batch.currentSceneId = null
            batch.pausedAt = new Date().toISOString()
            batch.errorMessage = `[${errCode}] ${errMsg}`
            batch.lastStopReasonDetail = batch.errorMessage
            batch.currentStageLabel =
              errCode === 'FREE_MODALITY_BECAME_PAID' || errCode === 'FREE_MODALITY_UNAVAILABLE'
                ? `Modalidade gratuita indisponível ou alterada — lote pausado sem consumir créditos: ${errMsg}`
                : `Lote pausado para preservar sua conta Google Flow: ${errMsg}`
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'paused',
              message: batch.currentStageLabel,
            })
            syncAndPersist(false)
            return
          }

          if (isRateLimitOrTransientFlowError(errCode, errMsg)) {
            submitFailureCategory = classifyFlowError({ code: errCode, message: errMsg }).category
            const rlCount = rateLimitBackoffsByImageScene.get(sceneNum) ?? 0
            if (rlCount < 6) {
              rateLimitBackoffsByImageScene.set(sceneNum, rlCount + 1)
              item.attempts = Math.max(0, item.attempts - 1)
              item.status = 'pending'
              item.framePipelineStage = 'queued'
              item.updatedAt = new Date().toISOString()
              const waitMs = Math.min(15 * 60_000, rateLimitBaseBackoffMs * 2 ** Math.min(4, rlCount))
              imageCooldownUntilByScene.set(sceneNum, Date.now() + waitMs)
              globalProviderCooldownUntilMs = Math.max(globalProviderCooldownUntilMs, Date.now() + waitMs)
              batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
              pushActivity(batch, {
                sceneNumber: sceneNum,
                sceneId: item.sceneId,
                phase: 'generating',
                message: `Rate limit/sessão ocupada em ${item.sceneId} — aguardando ${Math.round(waitMs / 1000)}s antes de tentar novamente.`,
              })
              syncAndPersist(true)
              return
            }
            item.attempts = Math.max(0, item.attempts - 1)
            item.status = 'pending'
            item.framePipelineStage = 'paused'
            item.lastError = `Rate limit persistente no Google Flow: ${errMsg}`
            hardPaused = true
            batch.status = 'paused'
            batch.pauseReason = 'provider_unavailable'
            batch.currentPhase = 'paused'
            batch.pausedAt = new Date().toISOString()
            batch.errorMessage = errMsg
            batch.lastStopReasonDetail = `[${errCode || 'FLOW_RATE_LIMITED'}] ${errMsg}`
            batch.currentStageLabel =
              'Lote pausado temporariamente para respeitar limite persistente do Google Flow (retomada automática será agendada).'
            syncAndPersist(false)
            return
          }

          submitFailureCategory = classifyFlowError({ code: errCode, message: errMsg }).category
          item.lastError = `[${errCode || 'GENERATION_FAILED'}] ${errMsg}`
          item.updatedAt = new Date().toISOString()
          item.status = item.attempts < item.maxAttempts ? 'pending' : 'failed'
          pushActivity(batch, {
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            phase: 'failed',
            message: item.lastError,
          })
          syncAndPersist(true)
          return
        }

        const ctx = submitRes.context
        item.currentJobId = ctx.jobId
        item.providerJobId = ctx.submittedJobId
        item.framePipelineStage = 'accepted_by_flow'
        if (ctx.resolvedBoundFlowProjectId) {
          item.frameFlowProjectId = ctx.resolvedBoundFlowProjectId
        }
        item.frameReconciliation = null
        item.updatedAt = new Date().toISOString()
        runtime.watchdogJobs.set(ctx.submittedJobId, {
          providerJobId: ctx.submittedJobId,
          requestId: ctx.requestId,
          jobId: ctx.jobId,
          kind: 'frame_image',
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          model: ctx.matchedModelId,
          isLowerPriority: false,
          status: 'queued',
          submittedAt: ctx.submittedAt,
          submittedAtMs: Date.now(),
          lastCheckedAt: null,
          timeoutMs: ctx.timeoutMs,
          recoveredFromUncertain: false,
          stageLabel: `Solicitação aceita pelo Flow — aguardando vaga na fila para ${item.sceneId} (${ctx.submittedJobId})`,
          nextPollAtMs: Date.now(),
          consecutivePollErrors: 0,
          frameContext: ctx,
          dispatchLease: governorLease,
        })
        leaseTransferred = true
        syncAndPersist(true)
      } catch (unexpectedErr) {
        const errMsg = unexpectedErr instanceof Error ? unexpectedErr.message : String(unexpectedErr)
        logger.error('ai_studio.scene_frame_batch.submit_image_unexpected_error', {
          runId,
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          error: errMsg,
        })
        item.attempts = Math.max(item.attempts + 1, item.maxAttempts)
        item.status = 'failed'
        item.framePipelineStage = 'failed'
        item.lastError = `[SUBMIT_IMAGE_UNEXPECTED_ERROR] ${errMsg}`
        item.updatedAt = new Date().toISOString()
        pushActivity(batch, {
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          phase: 'failed',
          message: item.lastError,
        })
        syncAndPersist(true)
      } finally {
        if (!leaseTransferred) {
          governorLease?.release({ ok: submitFailureCategory === null, category: submitFailureCategory })
        }
        runtime.waitingGovernorImageScenes.delete(sceneNum)
        runtime.submittingImageScenes.delete(sceneNum)
        dispatchClaim.release()
        wakeCoordinator()
      }
    }

    const pickNextVideoSceneToSubmit = (): number | null => {
      if (!autoChain) return null
      // REGRA OBRIGATÓRIA "IMAGES FIRST, VIDEOS SECOND" (FASE 3 — BARREIRA DE CONCLUSÃO DAS IMAGENS):
      // Jamais despacha NOVO vídeo enquanto qualquer imagem obrigatória desta produção estiver
      // pendente, em geração, em download, em avaliação QC, em correção ou bloqueada — independente
      // de maxConcurrency (1, 2 ou 3) e do modelo Veo escolhido.
      if (!isImageBarrierSatisfiedNow()) {
        return null
      }
      // Lote com teto pago: um vídeo por vez. O próximo só sai depois de a cobrança do anterior ser registrada.
      if (
        (batch as SceneFrameBatchWithBudget).videoCreditBudget &&
        runtime.submittingVideoScenes.size + runtime.watchdogJobs.size + runtime.downloadQueue.length + runtime.activeDownloads.size > 0
      ) {
        return null
      }
      const nowMs = Date.now()
      const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
      const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
      const scenesByNum = getScenesMap()
      for (const sceneNum of batch.orderedSceneNumbers) {
        const item = batch.items[String(sceneNum)]
        const sceneRow = scenesByNum.get(sceneNum)
        if (!item || !sceneRow || item.category !== 'NARRATIVE_BROLL') continue
        if (isBrollVideoCompletedOnDisk(latestVideos.get(sceneNum))) continue
        if (isSceneVideoInFlight(sceneNum)) continue
        if (this.callbacks.isTargetClaimedExternally?.(runId, 'video', sceneNum)) continue
        const isAuthorizedT2v = isSceneAuthorizedTextToVideo(sceneRow)
        if (!isAuthorizedT2v && !isFrameApprovedAndValid(latestFrames.get(sceneNum))) continue
        if (item.videoStatus !== 'ready_to_generate') continue
        const cooldownUntil = videoCooldownUntilByScene.get(sceneNum) ?? 0
        if (nowMs < cooldownUntil) continue
        return sceneNum
      }
      return null
    }

    const submitVideoScene = async (sceneNum: number) => {
      const item = batch.items[String(sceneNum)]
      const sceneRow = getScenesMap().get(sceneNum)
      if (!item || !sceneRow) return
      // Defesa em profundidade: impede despacho prematuro caso a barreira ainda não esteja satisfeita.
      if (!isImageBarrierSatisfiedNow()) {
        item.videoPipelineStage = 'waiting_dependencies'
        return
      }
      const dispatchClaim = this.claimProviderDispatch(runId, 'video', sceneNum)
      if (!dispatchClaim) {
        logger.warn('ai_studio.scene_frame_batch.duplicate_dispatch_prevented', { runId, sceneNumber: sceneNum, kind: 'video' })
        return
      }

      runtime.submittingVideoScenes.add(sceneNum)
      let governorLease: FlowDispatchLease | null = null
      let leaseTransferred = false
      let submitFailureCategory: ReturnType<typeof classifyFlowError>['category'] | null = null
      try {
        try {
          const runMetaForVideo = aiStudioRepository.getRun(runId)
          const isLowerPriorityVideo =
            /lower\s*priority/i.test(runMetaForVideo?.brollModel ?? '') ||
            batch.startedWithFreeVideoModality === true
          governorLease = await this.governor.acquire({
            runId,
            kind: 'video',
            priority: 'batch',
            targetKey: flowTargetKey.broll(runId, sceneNum),
            projectLane: resolveProjectLane(),
            label: `B-roll ${item.sceneId}`,
            isLowerPriority: isLowerPriorityVideo,
            signal: {
              get aborted() {
                return control.pauseRequested || control.cancelRequested || hardPaused
              },
            },
          })
        } catch (err) {
          if (err instanceof FlowDispatchAbortedError) return
          throw err
        }
        // Revalida a barreira após sair da fila do governador (ex.: usuário invalidou um frame enquanto aguardava vaga).
        if (!isImageBarrierSatisfiedNow()) {
          item.videoPipelineStage = 'waiting_dependencies'
          syncAndPersist(true)
          return
        }
        const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
        const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)

        if (isBrollVideoCompletedOnDisk(latestVideos.get(sceneNum))) {
          item.videoStatus = 'completed'
          item.lastVideoError = null
          item.lastVideoErrorCode = null
          item.updatedAt = new Date().toISOString()
          syncAndPersist(true)
          return
        }

        const isAuthorizedT2v = isSceneAuthorizedTextToVideo(sceneRow)
        const latestFrame = latestFrames.get(sceneNum) ?? null
        if (!isAuthorizedT2v && !isFrameApprovedAndValid(latestFrame)) {
          item.videoStatus = 'waiting_approved_frame'
          item.lastVideoErrorCode = 'BROLL_APPROVED_FRAME_REQUIRED'
          item.lastVideoError = 'Vídeo B-roll aguardando frame inicial aprovado e validado pelo QC.'
          item.updatedAt = new Date().toISOString()
          syncAndPersist(true)
          return
        }

        const uncertain = aiStudioRepository.findBlockingUncertainJob({
          runId,
          toolName: 'flow_generate_broll',
          sceneNumber: sceneNum,
        })
        if (uncertain) {
          if (uncertain.providerJobId?.trim()) {
            const rec = await flowSceneService.recoverOrReconcileLedgerFlowJob({
              ledgerEntry: uncertain,
              allowGoogleFlowProjectInspection: true,
            })
            applyReconciliationOutcome({
              entry: uncertain,
              item,
              sceneNum,
              isVideo: true,
              matchedJobId: null,
              reconciled: rec,
              latestFrames,
            })
            if (rec.outcome === 'ready_for_download') {
              drainDownloadQueue()
              syncAndPersist(true)
              return
            }
            if (rec.outcome !== 'failed_released' && rec.outcome !== 'not_found_released') {
              syncAndPersist(true)
              return
            }
          } else {
            item.videoStatus = 'paused_needs_intervention'
            item.lastVideoErrorCode = 'UNCERTAIN_REMOTE_JOB_NEEDS_RECONCILIATION'
            item.lastVideoError = `Job de vídeo anterior incerto (${uncertain.requestId}) sem ID remoto impede reenvio duplicado; reconcilie antes.`
            item.updatedAt = new Date().toISOString()
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'broll_video_paused',
              message: `Vídeo B-roll ${item.sceneId} pausado: ${item.lastVideoError}`,
            })
            syncAndPersist(true)
            return
          }
        }

        const attrs = sceneRow.attributes ?? {}
        const canonicalSceneCategory = resolveStoryboardSceneCategory(sceneRow)
        const brollContentGuard = detectPerformanceContentInBroll({
          musicalSection: String(attrs.musicalSection ?? ''),
          lyricExcerpt: String(attrs.lyricExcerpt ?? attrs.songExcerpt ?? ''),
          participants: asStringList(attrs.participants),
          instruments: asStringList(attrs.instruments),
          referenceIds: asStringList(attrs.referenceIds),
          framing: String(attrs.framing ?? ''),
          bodyMotion: String(attrs.bodyMotion ?? ''),
          flowPrompt: sceneRow.flowPrompt,
          veoPrompt: sceneRow.veoPrompt,
        })
        if (canonicalSceneCategory !== 'NARRATIVE_BROLL' || brollContentGuard.misclassifiedAs !== 'none') {
          const targetCat =
            canonicalSceneCategory !== 'NARRATIVE_BROLL'
              ? canonicalSceneCategory
              : brollContentGuard.misclassifiedAs === 'VOCAL_PERFORMANCE'
                ? 'VOCAL_PERFORMANCE'
                : 'INSTRUMENTAL_PERFORMANCE'
          logger.warn('ai_studio.scene_frame_batch.broll_video_blocked_performance_scene', {
            runId,
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            targetCategory: targetCat,
            reasons: brollContentGuard.reasons,
          })
          item.category = targetCat
          item.videoStatus = 'not_applicable'
          item.videoPipelineStage = undefined
          item.videoDownloadStatus = 'idle'
          item.lastVideoError = null
          item.lastVideoErrorCode = null
          item.ltxPrepStatus = isFrameApprovedAndValid(latestFrame) ? 'ready' : 'waiting_frame'
          item.updatedAt = new Date().toISOString()
          syncAndPersist(true)
          return
        }
        const pertinentRefIds = asStringList(attrs.referenceIds)
        if (pertinentRefIds.length > 0) {
          const refPlan = flowSceneService.prepareSceneFrameDispatchPlan({
            ownerUserId,
            projectId: batch.projectId,
            runId,
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            prompt: sceneRow.flowPrompt || sceneRow.veoPrompt || '',
            pertinentRefIds,
            sceneCategory: 'NARRATIVE_BROLL',
          })
          if (!refPlan.allowed) {
            item.videoStatus = 'paused_needs_intervention'
            item.lastVideoErrorCode = refPlan.errorCode
            item.lastVideoError = `Referências visuais obrigatórias inválidas para vídeo B-roll: ${refPlan.message}`
            item.updatedAt = new Date().toISOString()
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'broll_video_paused',
              message: `Vídeo B-roll ${item.sceneId} pausado (${refPlan.errorCode}): ${refPlan.message}`,
            })
            syncAndPersist(true)
            return
          }
        }

        const run = aiStudioRepository.getRun(runId)!
        const resolvedAspect = run.aspectRatio === '9:16' ? '9:16' : '16:9'
        const durationSec = Math.max(
          4,
          Math.min(
            8,
            Math.round(
              Math.max(
                sceneRow.genEndSec - sceneRow.genStartSec,
                sceneRow.editEndSec - sceneRow.editStartSec,
              ) || 6,
            ),
          ),
        )
        const videoPrompt = sceneRow.veoPrompt?.trim() || sceneRow.flowPrompt?.trim() || ''
        const maxVideoAttempts = item.maxVideoAttempts ?? 2

        item.videoAttempts = (item.videoAttempts ?? 0) + 1
        item.videoStatus = 'generating'
        item.videoPipelineStage = 'submitting_to_flow'
        item.videoDownloadStatus = 'idle'
        item.lastVideoError = null
        item.lastVideoErrorCode = null
        item.lastDecisionReason = 'submitted_to_flow'
        const submitVidNowIso = new Date().toISOString()
        item.stageTimestamps = {
          ...(item.stageTimestamps ?? {}),
          submittedAt: submitVidNowIso,
        }
        item.updatedAt = submitVidNowIso
        batch.currentSceneNumber = sceneNum
        batch.currentSceneId = item.sceneId
        batch.currentPhase = 'generating_broll_video'
        pushActivity(batch, {
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          phase: 'generating_broll_video',
          message: `Submetendo vídeo B-roll ${item.sceneId} no Veo (${run.brollModel || 'modelo da conta'} · tentativa ${item.videoAttempts}/${maxVideoAttempts}).`,
        })
        syncAndPersist(true)

        const requestId = `brollvid-${batch.batchId.slice(0, 12)}-s${sceneNum}-a${item.videoAttempts}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
        defaultAiStudioAsyncJobManager.clearRunCancellationFlag(runId)
        aiStudioRepository.updateRunStatus(runId, {
          status: 'producing',
          productionState: 'generating',
          lastCheckpointStep: `broll_video_generating_${item.sceneId}`,
          errorMessage: null,
        })
        lastProviderSubmitAtMs = Date.now()

        const videoCreditBudget = (batch as SceneFrameBatchWithBudget).videoCreditBudget
        const submitRes = await flowSceneService.submitBrollVideoAsync({
          requestId,
          ownerUserId,
          projectId: batch.projectId,
          runId,
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          prompt: videoPrompt,
          initialFramePath: isAuthorizedT2v ? undefined : latestFrame!.localPath,
          videoModel: run.brollModel?.trim() || undefined,
          durationSec,
          aspectRatio: resolvedAspect,
          downloadQuality:
            batch.brollDownloadQuality ?? run.productionConfig?.flowDownloadQuality ?? 'original',
          authorizePaidUpscale:
            (batch.brollDownloadQuality ?? run.productionConfig?.flowDownloadQuality ?? 'original') !==
            'original',
          uploadRightsConsented: true,
          expectedFreeOnly: false,
          ...(videoCreditBudget ? { videoCreditBudget: { ...videoCreditBudget, id: batch.batchId } } : {}),
          requireApprovedFrame: !isAuthorizedT2v,
          autoApproveVideoOnComplete: batch.approvalMode === 'autonomous',
          allowBusyRemoteJob: true,
        })

        if (!submitRes.ok) {
          const errCode = submitRes.envelope.error?.code ?? ''
          const errMsg = submitRes.envelope.error?.message ?? ''
          if (submitRes.envelope.jobId) item.currentVideoJobId = submitRes.envelope.jobId

          if (isVideoGlobalSessionError(errCode)) {
            item.videoAttempts = Math.max(0, (item.videoAttempts ?? 1) - 1)
            item.videoStatus = 'ready_to_generate'
            item.videoPipelineStage = 'paused'
            item.lastVideoErrorCode = errCode
            item.lastVideoError = errMsg
            item.updatedAt = new Date().toISOString()
            hardPaused = true
            batch.status = 'paused'
            batch.pauseReason =
              errCode === 'FREE_MODALITY_BECAME_PAID' ||
              errCode === 'FREE_MODALITY_UNAVAILABLE' ||
              errCode === 'FLOW_AUTH_EXPIRED' ||
              errCode === 'FLOW_INSUFFICIENT_CREDITS' ||
              errCode.startsWith('CREDIT_BUDGET_')
                ? 'needs_attention'
                : 'provider_unavailable'
            batch.currentPhase = 'paused'
            batch.currentSceneNumber = null
            batch.currentSceneId = null
            batch.pausedAt = new Date().toISOString()
            batch.errorMessage = `[${errCode}] ${errMsg}`
            batch.lastStopReasonDetail = batch.errorMessage
            batch.currentStageLabel = errCode.startsWith('CREDIT_BUDGET_')
              ? `Lote pausado pelo teto de créditos: ${errMsg}`
              : `Lote pausado por indisponibilidade na sessão do Google Flow: ${errMsg}`
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'paused',
              message: batch.currentStageLabel,
            })
            syncAndPersist(false)
            return
          }

          if (isRateLimitOrTransientFlowError(errCode, errMsg)) {
            submitFailureCategory = classifyFlowError({ code: errCode, message: errMsg }).category
            batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
            const rlCount = rateLimitBackoffsByVideoScene.get(sceneNum) ?? 0
            if (rlCount < 3) {
              rateLimitBackoffsByVideoScene.set(sceneNum, rlCount + 1)
              item.videoAttempts = Math.max(0, (item.videoAttempts ?? 1) - 1)
              item.videoStatus = 'ready_to_generate'
              item.updatedAt = new Date().toISOString()
              const waitMs = rateLimitBaseBackoffMs * (rlCount + 1)
              videoCooldownUntilByScene.set(sceneNum, Date.now() + waitMs)
              globalProviderCooldownUntilMs = Math.max(globalProviderCooldownUntilMs, Date.now() + waitMs)
              pushActivity(batch, {
                sceneNumber: sceneNum,
                sceneId: item.sceneId,
                phase: 'generating_broll_video',
                message: `Sessão ocupada/rate limit ao enviar vídeo ${item.sceneId} — aguardando ${Math.round(waitMs / 1000)}s.`,
              })
              syncAndPersist(true)
              return
            }
            item.videoAttempts = Math.max(0, (item.videoAttempts ?? 1) - 1)
            item.videoStatus = 'paused_needs_intervention'
            item.lastVideoErrorCode = errCode || 'FLOW_RATE_LIMITED'
            item.lastVideoError = `Rate limit persistente no Veo/Google Flow: ${errMsg}`
            item.updatedAt = new Date().toISOString()
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'broll_video_paused',
              message: `Vídeo B-roll ${item.sceneId} pausado por rate limit — demais filas continuam.`,
            })
            syncAndPersist(true)
            return
          }

          if (isVideoPerScenePauseError(errCode)) {
            item.videoAttempts = Math.max(0, (item.videoAttempts ?? 1) - 1)
            item.videoStatus = 'paused_needs_intervention'
            item.lastVideoErrorCode = errCode
            item.lastVideoError = errMsg
            item.updatedAt = new Date().toISOString()
            batch.currentPhase = 'broll_video_paused'
            pushActivity(batch, {
              sceneNumber: sceneNum,
              sceneId: item.sceneId,
              phase: 'broll_video_paused',
              message: `Vídeo B-roll ${item.sceneId} pausado (${errCode}): ${errMsg} — demais filas continuam.`,
            })
            syncAndPersist(true)
            return
          }

          item.lastVideoErrorCode = errCode || 'BROLL_VIDEO_GENERATION_FAILED'
          item.lastVideoError = `[${item.lastVideoErrorCode}] ${errMsg}`
          item.updatedAt = new Date().toISOString()
          item.videoStatus =
            (item.videoAttempts ?? 1) < maxVideoAttempts ? 'ready_to_generate' : 'error'
          pushActivity(batch, {
            sceneNumber: sceneNum,
            sceneId: item.sceneId,
            phase: 'failed',
            message: item.lastVideoError,
          })
          syncAndPersist(true)
          return
        }

        const ctx = submitRes.context
        item.currentVideoJobId = ctx.jobId
        item.videoProviderJobId = ctx.submittedJobId
        item.videoPipelineStage = 'accepted_by_flow'
        if (ctx.flowProjectId) {
          item.videoFlowProjectId = ctx.flowProjectId
        }
        item.videoReconciliation = null
        item.updatedAt = new Date().toISOString()
        runtime.watchdogJobs.set(ctx.submittedJobId, {
          providerJobId: ctx.submittedJobId,
          requestId: ctx.requestId,
          jobId: ctx.jobId,
          kind: 'broll_video',
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          model: ctx.matchedModelId,
          isLowerPriority: ctx.isLowerPriority,
          status: 'queued',
          submittedAt: ctx.submittedAt,
          submittedAtMs: Date.now(),
          lastCheckedAt: null,
          timeoutMs: ctx.timeoutMs,
          recoveredFromUncertain: false,
          stageLabel: `Solicitação Veo aceita — aguardando vaga na fila para ${item.sceneId} (${ctx.submittedJobId})`,
          nextPollAtMs: Date.now(),
          consecutivePollErrors: 0,
          videoContext: ctx,
          dispatchLease: governorLease,
        })
        leaseTransferred = true
        syncAndPersist(true)
      } catch (unexpectedErr) {
        const errMsg = unexpectedErr instanceof Error ? unexpectedErr.message : String(unexpectedErr)
        logger.error('ai_studio.scene_frame_batch.submit_video_unexpected_error', {
          runId,
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          error: errMsg,
        })
        item.videoAttempts = Math.max((item.videoAttempts ?? 0) + 1, item.maxVideoAttempts ?? 2)
        item.videoStatus = 'error'
        item.videoPipelineStage = 'failed'
        item.lastVideoErrorCode = 'SUBMIT_VIDEO_UNEXPECTED_ERROR'
        item.lastVideoError = `[SUBMIT_VIDEO_UNEXPECTED_ERROR] ${errMsg}`
        item.updatedAt = new Date().toISOString()
        pushActivity(batch, {
          sceneNumber: sceneNum,
          sceneId: item.sceneId,
          phase: 'failed',
          message: item.lastVideoError,
        })
        syncAndPersist(true)
      } finally {
        if (!leaseTransferred) {
          governorLease?.release({ ok: submitFailureCategory === null, category: submitFailureCategory })
        }
        runtime.submittingVideoScenes.delete(sceneNum)
        dispatchClaim.release()
        wakeCoordinator()
      }
    }

    await reconcileUncertainAndReservedJobsOnBoot()
    drainDownloadQueue()
    // Preparo local paralelo (sem GPU) para performances cujos frames já estavam aprovados
    if (this.callbacks.preparePerformanceSceneLocally) {
      const initialFrames = getLatestFrameAssetMap(runId, ownerUserId)
      for (const sceneNum of batch.orderedSceneNumbers) {
        const it = batch.items[String(sceneNum)]
        if (it && it.category !== 'NARRATIVE_BROLL' && isFrameApprovedAndValid(initialFrames.get(sceneNum))) {
          triggerLocalPerformancePrep(sceneNum)
        }
      }
    }
    if (runtime.providerMaxConcurrency === 1 && runtime.watchdogJobs.size === 0) {
      const externalJobs = await flowSceneService.listActiveRemoteFlowJobs().catch(() => [])
      runtime.externalRemoteBusyCount = externalJobs.length
    }

    for (;;) {
      if (control.cancelRequested || batch.status === 'cancelled') {
        for (const wj of runtime.watchdogJobs.values()) wj.dispatchLease?.release({ ok: true })
        this.addElapsedSlice(batch)
        batch.status = 'cancelled'
        batch.currentPhase = 'cancelled'
        batch.currentSceneNumber = null
        batch.currentSceneId = null
        batch.nextSceneNumber = null
        batch.nextSceneId = null
        batch.finishedAt = new Date().toISOString()
        batch.currentStageLabel =
          'Lote cancelado pelo usuário. Frames aprovados, vídeos concluídos e jobs remotos existentes preservados.'
        syncAndPersist(false)
        return
      }

      drainDownloadQueue()
      drainQcQueue()
      await pollWatchdogJobs()
      drainDownloadQueue()
      drainQcQueue()

      // FASE 3 — BARREIRA DE CONCLUSÃO DAS IMAGENS (por produção):
      // Verifica se todas as imagens obrigatórias desta produção estão aprovadas e válidas em disco.
      const barrierEval = evaluateBarrierNow()
      if (
        barrierEval.satisfied &&
        !barrierSatisfiedNotified &&
        !control.pauseRequested &&
        !control.cancelRequested &&
        !hardPaused
      ) {
        barrierSatisfiedNotified = true
        if (barrierEval.phaseState) {
          batch.storyboardPhaseState = barrierEval.phaseState
          aiStudioRepository.updateRunStoryboardPhase(runId, barrierEval.phaseState)
        }
        const latestRunForBarrier = aiStudioRepository.getRun(runId)
        const shouldStopAtBarrier =
          Boolean(batch.stopAtImageBarrier) ||
          (latestRunForBarrier?.autonomyLevel === 'step_by_step' && !batch.autonomousAdvancerOwned)
        pushActivity(batch, {
          sceneNumber: null,
          sceneId: 'Barreira de imagens',
          phase: 'ready_for_broll_video',
          message: shouldStopAtBarrier
            ? `Fase 1 (Imagens) concluída (${barrierEval.phaseState?.barrier.imagesApprovedCount ?? batch.approvedCount}/${barrierEval.phaseState?.barrier.requiredImageScenesCount ?? batch.totalTargets}) — barreira de performance satisfeita; aguardando aprovação humana antes da Fase 2 (Vídeos / GPU).`
            : `Fase 1 (Imagens) concluída (${barrierEval.phaseState?.barrier.imagesApprovedCount ?? batch.approvedCount}/${barrierEval.phaseState?.barrier.requiredImageScenesCount ?? batch.totalTargets}) — liberando automaticamente a Fase 2 (Vídeos: Google Flow + ComfyUI).`,
        })
        syncAndPersist(true)
        if (barrierEval.phaseState && !shouldStopAtBarrier) {
          try {
            this.callbacks.onImageBarrierSatisfied?.(runId, ownerUserId, barrierEval.phaseState)
          } catch {
            /* ignore listener error */
          }
        }
      }

      const activeLocalTasks =
        runtime.submittingImageScenes.size +
        runtime.submittingVideoScenes.size +
        runtime.activeQcScenes.size +
        runtime.activeDownloads.size +
        (runtime.reconciliationInProgress ? 1 : 0)

      if (control.pauseRequested || hardPaused) {
        if (runtime.waitingGovernorImageScenes.size > 0) this.governor.cancelWaiting(runId)
        if (activeLocalTasks === 0 && runtime.waitingGovernorImageScenes.size === 0 && runtime.downloadQueue.length === 0) {
          for (const wj of runtime.watchdogJobs.values()) wj.dispatchLease?.release({ ok: true })
          this.addElapsedSlice(batch)
          batch.status = 'paused'
          batch.currentPhase = 'paused'
          batch.currentSceneNumber = null
          batch.currentSceneId = null
          batch.pausedAt = batch.pausedAt ?? new Date().toISOString()
          if (!hardPaused) {
            batch.pauseReason = batch.pauseReason ?? 'user'
            batch.currentStageLabel =
              runtime.watchdogJobs.size > 0 || runtime.reconciliationTargets.size > 0
                ? `Lote pausado pelo usuário. ${runtime.watchdogJobs.size + runtime.reconciliationTargets.size} job(s) remoto(s) preservado(s) no Google Flow para reconciliação ao retomar.`
                : 'Lote pausado pelo usuário. Clique em Retomar para continuar de onde parou.'
          }
          logger.info('ai_studio.flow_pipeline.batch_pause_or_resume', {
            pipeline: 'scene_frames_broll',
            action: 'paused',
            runId,
            batchId: batch.batchId,
            pauseReason: batch.pauseReason ?? (hardPaused ? 'needs_attention' : 'user'),
            detail: batch.lastStopReasonDetail ?? batch.errorMessage ?? null,
          })
          if (hardPaused && batch.pauseReason === 'provider_unavailable') {
            this.scheduleTransientAutoResume(
              batch,
              runId,
              ownerUserId,
              batch.lastStopReasonDetail ?? batch.errorMessage ?? 'provider_unavailable',
            )
          }
          syncAndPersist(false)
          return
        }
      } else {
        await refreshProviderConcurrency()
        const nowMs = Date.now()
        const nextImgScene = pickNextImageSceneToSubmit()
        const nextVidScene = barrierEval.satisfied && !batch.stopAtImageBarrier ? pickNextVideoSceneToSubmit() : null

        if (
          runtime.providerMaxConcurrency === 1 &&
          runtime.watchdogJobs.size === 0 &&
          runtime.externalRemoteBusyCount > 0
        ) {
          const externalJobs = await flowSceneService.listActiveRemoteFlowJobs().catch(() => [])
          runtime.externalRemoteBusyCount = externalJobs.length
        }

        const totalProviderSlotsInUse =
          runtime.waitingGovernorImageScenes.size +
          runtime.submittingImageScenes.size +
          runtime.submittingVideoScenes.size +
          [...runtime.watchdogJobs.values()].filter((job) => !job.generationFinished).length +
          runtime.externalRemoteBusyCount +
          (runtime.reconciliationInProgress ? 1 : 0)

        const hasDueReconciliation = [...runtime.reconciliationTargets.values()].some(
          (t) => nowMs >= t.nextCheckAtMs,
        )
        if (totalProviderSlotsInUse === 0 && hasDueReconciliation) {
          const ranReconciliation = await runDuePeriodicReconciliations()
          if (ranReconciliation) {
            drainDownloadQueue()
            continue
          }
        }

        if (
          nowMs >= globalProviderCooldownUntilMs &&
          (lastProviderSubmitAtMs === 0 || nowMs - lastProviderSubmitAtMs >= interSceneDelayMs) &&
          totalProviderSlotsInUse < runtime.providerMaxConcurrency
        ) {
          // IMAGES FIRST, VIDEOS SECOND:
          // - Na Fase de Imagens (!barrierEval.satisfied): despacha EXCLUSIVAMENTE imagens (0 novos vídeos).
          // - Na Fase de Vídeos (barrierEval.satisfied): todas as imagens obrigatórias já foram aprovadas;
          //   despacha os vídeos B-roll no Flow respeitando a capacidade real e o FlowDispatchGovernor global.
          if (!barrierEval.satisfied) {
            let dispatchedNow = 0
            let imageScene = nextImgScene
            while (
              imageScene != null &&
              totalProviderSlotsInUse + dispatchedNow < runtime.providerMaxConcurrency &&
              (dispatchedNow === 0 || (this.callbacks.interSceneDelayMs ?? 0) === 0)
            ) {
              void submitImageScene(imageScene)
              dispatchedNow += 1
              imageScene = pickNextImageSceneToSubmit()
            }
          } else if (nextVidScene != null) {
            let dispatchedNow = 0
            let videoScene: number | null = nextVidScene
            while (
              videoScene != null &&
              totalProviderSlotsInUse + dispatchedNow < runtime.providerMaxConcurrency &&
              (dispatchedNow === 0 || (this.callbacks.interSceneDelayMs ?? 0) === 0)
            ) {
              void submitVideoScene(videoScene)
              dispatchedNow += 1
              videoScene = pickNextVideoSceneToSubmit()
            }
          }
        }
      }

      const checkNowMs = Date.now()
      const hasPendingCooldown =
        checkNowMs < globalProviderCooldownUntilMs ||
        [...imageCooldownUntilByScene.values()].some((t) => checkNowMs < t) ||
        [...videoCooldownUntilByScene.values()].some((t) => checkNowMs < t)
      const hasActiveReconciliationWork =
        !control.pauseRequested &&
        !hardPaused &&
        (runtime.reconciliationInProgress || runtime.reconciliationTargets.size > 0)
      const hasAnyInFlight =
        runtime.waitingGovernorImageScenes.size > 0 ||
        runtime.submittingImageScenes.size > 0 ||
        runtime.submittingVideoScenes.size > 0 ||
        runtime.activeQcScenes.size > 0 ||
        runtime.watchdogJobs.size > 0 ||
        runtime.downloadQueue.length > 0 ||
        runtime.activeDownloads.size > 0 ||
        runtime.externalRemoteBusyCount > 0 ||
        hasActiveReconciliationWork
      const hasMoreWork =
        !control.pauseRequested &&
        !hardPaused &&
        (pickNextImageSceneToSubmit() != null ||
          (!batch.stopAtImageBarrier && pickNextVideoSceneToSubmit() != null))

      if (!hasAnyInFlight && !hasPendingCooldown && !hasMoreWork) {
        drainQcQueue()
        if (runtime.activeQcScenes.size > 0) {
          await new Promise<void>((resolve) => {
            wakeResolve = resolve
            setTimeout(() => wakeCoordinator(), 50)
          })
          continue
        }

        const latestFrames = getLatestFrameAssetMap(runId, ownerUserId)
        const latestVideos = getLatestBrollVideoAssetMap(runId, ownerUserId)
        const scenesByNum = getScenesMap()
        this.addElapsedSlice(batch)
        batch.currentSceneNumber = null
        batch.currentSceneId = null
        batch.nextSceneNumber = null
        batch.nextSceneId = null
        const finalPhaseState = this.computeBatchPhaseState(batch, scenesByNum)
        recomputeFrameBatchCounters(batch, latestFrames, latestVideos, scenesByNum, runtime, finalPhaseState)

        const hasWaitingHuman = batch.orderedSceneNumbers.some(
          (n) => batch.items[String(n)]?.status === 'waiting_human_approval',
        )
        const failedOrRejectedFrames = batch.orderedSceneNumbers
          .map((n) => batch.items[String(n)])
          .filter((it): it is SceneFrameBatchItemState =>
            Boolean(it && (it.status === 'rejected' || it.status === 'failed')),
          )
        const pausedOrErrorVideos = batch.orderedSceneNumbers
          .map((n) => batch.items[String(n)])
          .filter((it): it is SceneFrameBatchItemState =>
            Boolean(
              it &&
                it.category === 'NARRATIVE_BROLL' &&
                autoChain &&
                (it.videoStatus === 'error' || it.videoStatus === 'paused_needs_intervention'),
            ),
          )
        const allFramesApproved = finalPhaseState
          ? finalPhaseState.barrier.satisfied
          : batch.approvedCount === batch.totalTargets
        const allBrollVideosDone =
          !autoChain ||
          (batch.brollTotalScenes ?? 0) === (batch.brollVideosCompletedCount ?? 0)

        if (allFramesApproved && allBrollVideosDone) {
          const latestRunAtFinish = aiStudioRepository.getRun(runId)
          const shouldStopAtBarrierAtFinish =
            Boolean(batch.stopAtImageBarrier) ||
            (latestRunAtFinish?.autonomyLevel === 'step_by_step' && !batch.autonomousAdvancerOwned)
          batch.status = 'completed'
          batch.currentPhase = 'completed'
          batch.finishedAt = new Date().toISOString()
          batch.currentStageLabel =
            (batch.brollTotalScenes ?? 0) > 0 && autoChain && !shouldStopAtBarrierAtFinish
              ? `Lote concluído: ${batch.approvedCount}/${batch.totalTargets} frames aprovados e ${batch.brollVideosCompletedCount}/${batch.brollTotalScenes} vídeo(s) B-roll concluído(s).`
              : shouldStopAtBarrierAtFinish
                ? `Fase 1 (Imagens) concluída: todos os ${batch.totalTargets} frames aprovados — barreira satisfeita; aguardando aprovação humana antes da Fase 2 (Vídeos / GPU).`
                : `Lote concluído: todos os ${batch.totalTargets} frames do storyboard foram aprovados e travados.`
          pushActivity(batch, {
            sceneNumber: null,
            sceneId: 'Lote completo',
            phase: 'completed',
            message: batch.currentStageLabel,
          })
          // BUG-P08-08: Em lotes somente de performance (0 B-rolls no lote inicial), a última cena
          // aprova no mesmo tick em que hasMoreWork passa a false; garantir persistência e disparo
          // de onImageBarrierSatisfied (exceto quando parado explicitamente na barreira no piloto).
          if (finalPhaseState?.barrier.satisfied && !barrierSatisfiedNotified) {
            barrierSatisfiedNotified = true
            batch.storyboardPhaseState = finalPhaseState
            aiStudioRepository.updateRunStoryboardPhase(runId, finalPhaseState)
            if (!shouldStopAtBarrierAtFinish) {
              try {
                this.callbacks.onImageBarrierSatisfied?.(runId, ownerUserId, finalPhaseState)
              } catch {
                /* ignore listener error */
              }
            }
          }
        } else if (hasWaitingHuman) {
          batch.status = 'waiting_human_approval'
          batch.currentPhase = 'waiting_human_approval'
          batch.pausedAt = new Date().toISOString()
          batch.currentStageLabel =
            'Frames gerados aguardam sua revisão visual. Aprove os frames prontos ou clique em Retomar.'
        } else if (failedOrRejectedFrames.length > 0 || pausedOrErrorVideos.length > 0) {
          batch.status = 'waiting_human_approval'
          batch.currentPhase = 'waiting_human_approval'
          batch.pausedAt = new Date().toISOString()
          const attentionParts: string[] = []
          if (failedOrRejectedFrames.length > 0) {
            attentionParts.push(
              `${failedOrRejectedFrames.length} frame(s) (${failedOrRejectedFrames
                .map((f) => f.sceneId)
                .slice(0, 4)
                .join(', ')})`,
            )
          }
          if (pausedOrErrorVideos.length > 0) {
            attentionParts.push(
              `${pausedOrErrorVideos.length} vídeo(s) B-roll pausado(s)/com erro (${pausedOrErrorVideos
                .map((v) => v.sceneId)
                .slice(0, 4)
                .join(', ')})`,
            )
          }
          batch.currentStageLabel = `Lote concluído com ${batch.approvedCount}/${batch.totalTargets} frames aprovados${(batch.brollTotalScenes ?? 0) > 0 && autoChain ? ` e ${batch.brollVideosCompletedCount}/${batch.brollTotalScenes} vídeo(s) B-roll concluído(s)` : ''}. Requer atenção: ${attentionParts.join(' e ')}.`
          const firstAttention = pausedOrErrorVideos[0] ?? failedOrRejectedFrames[0]!
          pushActivity(batch, {
            sceneNumber: firstAttention.sceneNumber,
            sceneId: firstAttention.sceneId,
            phase: 'waiting_human_approval',
            message: batch.currentStageLabel,
          })
        } else {
          batch.status = 'completed'
          batch.currentPhase = 'completed'
          batch.finishedAt = new Date().toISOString()
          batch.currentStageLabel = `Lote finalizado com ${batch.approvedCount}/${batch.totalTargets} frames aprovados.`
        }

        aiStudioRepository.updateRunStatus(runId, {
          status: 'producing',
          productionState: batch.status === 'completed' ? 'generating' : 'quality_review',
          lastCheckpointStep:
            batch.status === 'completed'
              ? 'scene_frame_batch_completed'
              : `scene_frame_batch_${batch.status}`,
          errorMessage: batch.errorMessage,
        })
        this.persistAndNotify(batch, latestFrames, latestVideos, scenesByNum, runtime)
        return
      }

      const sleepMs = (() => {
        let nextMs = Math.max(15, Math.min(watchdogPollIntervalMs, 500))
        const now = Date.now()
        if (globalProviderCooldownUntilMs > now) {
          nextMs = Math.min(nextMs, Math.max(15, globalProviderCooldownUntilMs - now))
        }
        if (lastProviderSubmitAtMs > 0 && interSceneDelayMs > 0) {
          const remainingDelay = lastProviderSubmitAtMs + interSceneDelayMs - now
          if (remainingDelay > 0) {
            nextMs = Math.min(nextMs, Math.max(15, remainingDelay))
          }
        }
        for (const until of imageCooldownUntilByScene.values()) {
          if (until > now) nextMs = Math.min(nextMs, Math.max(15, until - now))
        }
        for (const until of videoCooldownUntilByScene.values()) {
          if (until > now) nextMs = Math.min(nextMs, Math.max(15, until - now))
        }
        for (const wj of runtime.watchdogJobs.values()) {
          const rem = wj.nextPollAtMs - now
          if (rem <= 0) return 10
          nextMs = Math.min(nextMs, Math.max(15, rem))
        }
        for (const target of runtime.reconciliationTargets.values()) {
          const rem = target.nextCheckAtMs - now
          if (rem <= 0) return 10
          nextMs = Math.min(nextMs, Math.max(15, rem))
        }
        return nextMs
      })()

      await new Promise<void>((resolve) => {
        wakeResolve = resolve
        setTimeout(() => wakeCoordinator(), sleepMs)
      })
    }
  }
}
