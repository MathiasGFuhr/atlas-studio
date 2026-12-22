/**
 * Contrato e utilitários puros para o despachante de cenas ComfyUI com concorrência controlada
 * (máximo 3 gerações simultâneas por produção, com separação explícita entre geração e importação).
 */

import type { LtxSupportedVersion } from './ltxPerformancePromptEngine'

export const DEFAULT_COMFY_SCENE_CONCURRENCY = 3
export const MIN_COMFY_SCENE_CONCURRENCY = 1
export const MAX_COMFY_SCENE_CONCURRENCY = 3

/** Estados explícitos e persistidos de cada cena na fila de geração ComfyUI. */
export type ComfySceneDispatchState =
  | 'queued'
  | 'preparing'
  | 'generating'
  | 'importing'
  | 'completed'
  | 'failed'
  | 'paused'
  | 'cancelled'

export const COMFY_SCENE_STATE_LABELS = {
  queued: 'Na fila',
  preparing: 'Preparando',
  generating: 'Gerando no ComfyUI',
  importing: 'Importando para o Atlas',
  completed: 'Concluído',
  failed: 'Falhou',
  paused: 'Pausada',
  cancelled: 'Cancelada',
} as const satisfies Record<ComfySceneDispatchState, string>

export type ComfySceneBatchStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'partial_error'
  | 'failed'
  | 'cancelled'

export interface ComfySceneBatchItemState {
  sceneNumber: number
  sceneId: string
  requestId: string
  /** Posição estável na fila original da produção. */
  orderIndex: number
  state: ComfySceneDispatchState
  /** Progresso real (0–100) quando disponível; `null` quando indeterminado (jamais inventado). */
  progressPercent: number | null
  stageLabel: string
  providerJobId: string | null
  assetId: string | null
  localPath: string | null
  attempts: number
  errorCode: string | null
  errorMessage: string | null
  queuedAt: string
  startedAt: string | null
  generatingStartedAt: string | null
  importingStartedAt: string | null
  completedAt: string | null
  updatedAt: string
}

export interface ComfySceneBatchRecord {
  batchId: string
  batchRequestId: string
  ownerUserId: string
  projectId: string
  runId: string
  workflowPreset: LtxSupportedVersion
  /** Limite máximo de gerações simultâneas no ComfyUI para esta produção (padrão 3). */
  maxConcurrency: number
  status: ComfySceneBatchStatus
  orderedSceneNumbers: number[]
  items: Record<string, ComfySceneBatchItemState>
  totalCount: number
  /** Cenas ocupando slot de geração (`preparing` + `generating`, máximo `maxConcurrency`). */
  activeGeneratingCount: number
  /** Cenas em preparação/provisionamento de Pod (`preparing` — ainda não renderizando no ComfyUI). */
  preparingCount?: number
  /** Cenas efetivamente renderizando na GPU (`generating`). */
  renderingCount?: number
  /** Cenas em download/importação (`importing`) — não ocupam slot de geração. */
  importingCount: number
  /** Total em andamento (`preparing` + `generating` + `importing`). */
  inProgressCount: number
  queuedCount: number
  completedCount: number
  failedCount: number
  pausedCount: number
  cancelledCount: number
  podId: string | null
  gpuType: string | null
  startedAt: string
  pausedAt: string | null
  finishedAt: string | null
  updatedAt: string
}

export function clampComfySceneConcurrency(raw: number | null | undefined): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_COMFY_SCENE_CONCURRENCY
  }
  const rounded = Math.floor(raw)
  if (rounded < MIN_COMFY_SCENE_CONCURRENCY) return MIN_COMFY_SCENE_CONCURRENCY
  if (rounded > MAX_COMFY_SCENE_CONCURRENCY) return MAX_COMFY_SCENE_CONCURRENCY
  return rounded
}

/** Retorna `true` para estados que efetivamente ocupam um dos 3 slots de geração no ComfyUI. */
export function isComfySceneGeneratingSlotState(state: ComfySceneDispatchState): boolean {
  return state === 'preparing' || state === 'generating'
}

/** Retorna `true` para estados ainda em curso (não elegíveis para novo disparo duplicado). */
export function isComfySceneInFlightOrQueuedState(state: ComfySceneDispatchState): boolean {
  return state === 'queued' || state === 'preparing' || state === 'generating' || state === 'importing'
}

export function recomputeComfySceneBatchCounters(batch: ComfySceneBatchRecord): ComfySceneBatchRecord {
  const ordered = batch.orderedSceneNumbers
    .map((n) => batch.items[String(n)])
    .filter((it): it is ComfySceneBatchItemState => Boolean(it))

  let activeGeneratingCount = 0
  let preparingCount = 0
  let renderingCount = 0
  let importingCount = 0
  let queuedCount = 0
  let completedCount = 0
  let failedCount = 0
  let pausedCount = 0
  let cancelledCount = 0

  for (const item of ordered) {
    switch (item.state) {
      case 'preparing':
        preparingCount += 1
        activeGeneratingCount += 1
        break
      case 'generating':
        renderingCount += 1
        activeGeneratingCount += 1
        break
      case 'importing':
        importingCount += 1
        break
      case 'queued':
        queuedCount += 1
        break
      case 'completed':
        completedCount += 1
        break
      case 'failed':
        failedCount += 1
        break
      case 'paused':
        pausedCount += 1
        break
      case 'cancelled':
        cancelledCount += 1
        break
    }
  }

  batch.totalCount = ordered.length
  batch.activeGeneratingCount = activeGeneratingCount
  batch.preparingCount = preparingCount
  batch.renderingCount = renderingCount
  batch.importingCount = importingCount
  batch.inProgressCount = activeGeneratingCount + importingCount
  batch.queuedCount = queuedCount
  batch.completedCount = completedCount
  batch.failedCount = failedCount
  batch.pausedCount = pausedCount
  batch.cancelledCount = cancelledCount
  batch.updatedAt = new Date().toISOString()
  return batch
}

export function createInitialComfySceneBatch(input: {
  batchId: string
  batchRequestId: string
  ownerUserId: string
  projectId: string
  runId: string
  workflowPreset: LtxSupportedVersion
  maxConcurrency?: number
  status?: ComfySceneBatchStatus
  scenes: Array<{
    sceneNumber: number
    sceneId: string
    requestId: string
    alreadyCompletedAsset?: { assetId: string; localPath: string } | null
  }>
}): ComfySceneBatchRecord {
  const now = new Date().toISOString()
  const orderedSceneNumbers: number[] = []
  const items: Record<string, ComfySceneBatchItemState> = {}
  const initialStatus = input.status ?? 'queued'

  input.scenes.forEach((sc, idx) => {
    const key = String(sc.sceneNumber)
    if (items[key]) return
    orderedSceneNumbers.push(sc.sceneNumber)
    const done = sc.alreadyCompletedAsset
    items[key] = {
      sceneNumber: sc.sceneNumber,
      sceneId: sc.sceneId,
      requestId: sc.requestId,
      orderIndex: idx,
      state: done ? 'completed' : initialStatus === 'paused' ? 'paused' : 'queued',
      progressPercent: done ? 100 : null,
      stageLabel: done
        ? 'Vídeo já salvo no Atlas'
        : initialStatus === 'paused'
          ? 'Pausada pelo usuário'
          : 'Na fila do ComfyUI',
      providerJobId: null,
      assetId: done?.assetId ?? null,
      localPath: done?.localPath ?? null,
      attempts: 0,
      errorCode: null,
      errorMessage: null,
      queuedAt: now,
      startedAt: null,
      generatingStartedAt: null,
      importingStartedAt: null,
      completedAt: done ? now : null,
      updatedAt: now,
    }
  })

  const record: ComfySceneBatchRecord = {
    batchId: input.batchId,
    batchRequestId: input.batchRequestId,
    ownerUserId: input.ownerUserId,
    projectId: input.projectId,
    runId: input.runId,
    workflowPreset: input.workflowPreset,
    maxConcurrency: clampComfySceneConcurrency(input.maxConcurrency),
    status: initialStatus,
    orderedSceneNumbers,
    items,
    totalCount: orderedSceneNumbers.length,
    activeGeneratingCount: 0,
    importingCount: 0,
    inProgressCount: 0,
    queuedCount: 0,
    completedCount: 0,
    failedCount: 0,
    pausedCount: 0,
    cancelledCount: 0,
    podId: null,
    gpuType: null,
    startedAt: now,
    pausedAt: initialStatus === 'paused' ? now : null,
    finishedAt: null,
    updatedAt: now,
  }
  return recomputeComfySceneBatchCounters(record)
}
