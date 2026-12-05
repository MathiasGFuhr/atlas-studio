/**
 * Telemetria granular por etapa do pipeline Google Flow / FlowPilot (Seção 3 + Otimização v6.8).
 *
 * Mede separadamente:
 * - promptPrepMs: preparo/trava de identidade e resolução de aliases do prompt
 * - ingredientsPrepMs: seleção hierárquica + otimização/validação local de ingredientes
 * - uploadMs: envio / aceitação de direitos + submissão POST /jobs ao FlowPilot
 * - providerWaitMs: tempo aguardando slot no FlowDispatchGovernor
 * - submitGateWaitMs: fila no submitGate do FlowPilot
 * - focusAcquireMs: aquisição segura de foco (bringToFront + readiness)
 * - clearComposerMs: limpeza e verificação do composer clássico
 * - applySettingsMs: configuração do modelo/proporção/saídas
 * - referencesAttachMs: localização e anexo de todas as referências no composer
 * - referenceUploadMs: tempo efetivo de upload (0 quando 100% reutilizado)
 * - fillPromptMs: preenchimento do prompt no composer
 * - gridSettleMs: estabilização da grade (0 quando pulada sem novos uploads)
 * - submitMs: clique e confirmação objetiva da submissão
 * - preSubmitTotalMs: total pré-envio no driver do FlowPilot
 * - generationMs: tempo de processamento remoto (submit → completed)
 * - downloadMs: download e validação técnica da mídia final
 * - qcMs: avaliação visual multimodal (em paralelo fora do lock do provedor)
 * - persistMs: persistência em SQLite + artefatos de controle
 */
import type { FlowProviderJobTimings } from './video/FlowProvider'

export type FlowStageTargetKind =
  | 'reference'
  | 'frame'
  | 'broll_video'
  | 'flow_studio_image'
  | 'flow_studio_video'

export type FlowStageKey =
  | 'promptPrepMs'
  | 'ingredientsPrepMs'
  | 'uploadMs'
  | 'providerWaitMs'
  | 'submitGateWaitMs'
  | 'focusAcquireMs'
  | 'clearComposerMs'
  | 'applySettingsMs'
  | 'referencesAttachMs'
  | 'referenceUploadMs'
  | 'fillPromptMs'
  | 'gridSettleMs'
  | 'submitMs'
  | 'preSubmitTotalMs'
  | 'generationMs'
  | 'detectLagMs'
  | 'downloadStartLagMs'
  | 'downloadMs'
  | 'saveToAtlasMs'
  | 'persistMs'
  | 'uiNotifyMs'
  | 'qcQueueWaitMs'
  | 'qcMs'
  | 'flowToAtlasVisibleMs'

export type FlowReconciliationDecision =
  | 'generated_new'
  | 'reused_approved'
  | 'reused_saved_in_atlas'
  | 'reused_downloaded_awaiting_qc'
  | 'reconciled_existing_flow_job'
  | 'redownloaded_completed_job'

export type FlowStageOutcome = 'approved' | 'rejected' | 'failed' | 'completed'

export interface FlowStageTimestamps {
  submittedAt?: string
  flowCompletedAt?: string
  detectedAt?: string
  downloadStartedAt?: string
  downloadFinishedAt?: string
  savedToAtlasAt?: string
  dbPersistedAt?: string
  uiNotifiedAt?: string
  qcStartedAt?: string
  qcFinishedAt?: string
}

export interface FlowStageTimingSample {
  recordedAt: string
  runId: string
  targetKind: FlowStageTargetKind
  targetId: string
  providerJobId?: string
  promptPrepMs?: number
  ingredientsPrepMs?: number
  uploadMs?: number
  providerWaitMs?: number
  submitGateWaitMs?: number
  focusAcquireMs?: number
  clearComposerMs?: number
  applySettingsMs?: number
  referencesAttachMs?: number
  referenceUploadMs?: number
  fillPromptMs?: number
  gridSettleMs?: number
  submitMs?: number
  preSubmitTotalMs?: number
  generationMs?: number
  detectLagMs?: number
  downloadStartLagMs?: number
  downloadMs?: number
  saveToAtlasMs?: number
  persistMs?: number
  uiNotifyMs?: number
  qcQueueWaitMs?: number
  qcMs?: number
  flowToAtlasVisibleMs?: number
  totalMs?: number
  referencesTotalCount?: number
  referencesReusedCount?: number
  referencesUploadedCount?: number
  outcome?: FlowStageOutcome
  retryAttempt?: number
  reconciliationDecision?: FlowReconciliationDecision
  timestamps?: FlowStageTimestamps
}

export interface FlowStageAggregateStats {
  count: number
  avgMs: number
  p50Ms: number
  p95Ms: number
  maxMs: number
}

export interface FlowStageThroughputSummary {
  approvedCount: number
  rejectedCount: number
  failedCount: number
  retryCount: number
  referencesTotalCount: number
  referencesReusedCount: number
  referencesUploadedCount: number
  approvedImagesPerMinute: number | null
  windowMinutes: number | null
}

export interface FlowStageTimingsSnapshot {
  sampleCount: number
  byStage: Record<FlowStageKey, FlowStageAggregateStats>
  byTargetKind: Record<FlowStageTargetKind, { count: number; avgTotalMs: number | null }>
  summary: FlowStageThroughputSummary
  recent: FlowStageTimingSample[]
}

const STAGE_KEYS: readonly FlowStageKey[] = [
  'promptPrepMs',
  'ingredientsPrepMs',
  'uploadMs',
  'providerWaitMs',
  'submitGateWaitMs',
  'focusAcquireMs',
  'clearComposerMs',
  'applySettingsMs',
  'referencesAttachMs',
  'referenceUploadMs',
  'fillPromptMs',
  'gridSettleMs',
  'submitMs',
  'preSubmitTotalMs',
  'generationMs',
  'detectLagMs',
  'downloadStartLagMs',
  'downloadMs',
  'saveToAtlasMs',
  'persistMs',
  'uiNotifyMs',
  'qcQueueWaitMs',
  'qcMs',
  'flowToAtlasVisibleMs',
]

function sanitizeMs(v: number | null | undefined): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return undefined
  return Math.round(v)
}

function sanitizeCount(v: number | null | undefined): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return undefined
  return Math.floor(v)
}

/** Mapeia telemetria do driver do FlowPilot (recibo `atlas-image`) para o formato de `FlowStageTimingSample`. */
export function mapProviderTimingsToStagePatch(
  timings?: FlowProviderJobTimings | null,
): Partial<
  Pick<
    FlowStageTimingSample,
    | 'submitGateWaitMs'
    | 'focusAcquireMs'
    | 'clearComposerMs'
    | 'applySettingsMs'
    | 'referencesAttachMs'
    | 'referenceUploadMs'
    | 'fillPromptMs'
    | 'gridSettleMs'
    | 'submitMs'
    | 'preSubmitTotalMs'
    | 'generationMs'
    | 'referencesTotalCount'
    | 'referencesReusedCount'
    | 'referencesUploadedCount'
  >
> {
  if (!timings || typeof timings !== 'object') return {}
  const out: ReturnType<typeof mapProviderTimingsToStagePatch> = {}
  const setMs = <K extends keyof typeof out>(key: K, raw: number | null | undefined) => {
    const v = sanitizeMs(raw)
    if (v !== undefined) (out as Record<string, number>)[key] = v
  }
  const setCount = <K extends keyof typeof out>(key: K, raw: number | null | undefined) => {
    const v = sanitizeCount(raw)
    if (v !== undefined) (out as Record<string, number>)[key] = v
  }
  setMs('submitGateWaitMs', timings.gateWaitMs)
  setMs('focusAcquireMs', timings.focusAcquireMs)
  setMs('clearComposerMs', timings.clearComposerMs)
  setMs('applySettingsMs', timings.applySettingsMs)
  setMs('referencesAttachMs', timings.referencesAttachMs)
  setMs('referenceUploadMs', timings.referenceUploadMs)
  setMs('fillPromptMs', timings.fillPromptMs)
  setMs('gridSettleMs', timings.gridSettleMs)
  setMs('submitMs', timings.submitMs)
  setMs('preSubmitTotalMs', timings.preSubmitTotalMs)
  setMs('generationMs', timings.generationMs)
  setCount('referencesTotalCount', timings.referencesTotalCount)
  setCount('referencesReusedCount', timings.referencesReusedCount)
  setCount('referencesUploadedCount', timings.referencesUploadedCount)
  return out
}

function computeStats(values: number[]): FlowStageAggregateStats {
  if (values.length === 0) return { count: 0, avgMs: 0, p50Ms: 0, p95Ms: 0, maxMs: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  const sum = sorted.reduce((acc, n) => acc + n, 0)
  const mid = Math.floor(sorted.length / 2)
  const p50 = sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
  const p95Idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(sorted.length * 0.95) - 1))
  const p95 = sorted[p95Idx]!
  return {
    count: sorted.length,
    avgMs: Math.round(sum / sorted.length),
    p50Ms: p50,
    p95Ms: p95,
    maxMs: sorted[sorted.length - 1]!,
  }
}

export class FlowStageTimingsRecorder {
  private readonly samples: FlowStageTimingSample[] = []
  private readonly maxSamples: number

  constructor(maxSamples = 120) {
    this.maxSamples = Math.max(10, maxSamples)
  }

  record(input: Omit<FlowStageTimingSample, 'recordedAt'> & { recordedAt?: string }): FlowStageTimingSample {
    const sample: FlowStageTimingSample = {
      recordedAt: input.recordedAt ?? new Date().toISOString(),
      runId: input.runId,
      targetKind: input.targetKind,
      targetId: input.targetId,
      ...(input.providerJobId ? { providerJobId: input.providerJobId } : {}),
      promptPrepMs: sanitizeMs(input.promptPrepMs),
      ingredientsPrepMs: sanitizeMs(input.ingredientsPrepMs),
      uploadMs: sanitizeMs(input.uploadMs),
      providerWaitMs: sanitizeMs(input.providerWaitMs),
      submitGateWaitMs: sanitizeMs(input.submitGateWaitMs),
      focusAcquireMs: sanitizeMs(input.focusAcquireMs),
      clearComposerMs: sanitizeMs(input.clearComposerMs),
      applySettingsMs: sanitizeMs(input.applySettingsMs),
      referencesAttachMs: sanitizeMs(input.referencesAttachMs),
      referenceUploadMs: sanitizeMs(input.referenceUploadMs),
      fillPromptMs: sanitizeMs(input.fillPromptMs),
      gridSettleMs: sanitizeMs(input.gridSettleMs),
      submitMs: sanitizeMs(input.submitMs),
      preSubmitTotalMs: sanitizeMs(input.preSubmitTotalMs),
      generationMs: sanitizeMs(input.generationMs),
      detectLagMs: sanitizeMs(input.detectLagMs),
      downloadStartLagMs: sanitizeMs(input.downloadStartLagMs),
      downloadMs: sanitizeMs(input.downloadMs),
      saveToAtlasMs: sanitizeMs(input.saveToAtlasMs),
      persistMs: sanitizeMs(input.persistMs),
      uiNotifyMs: sanitizeMs(input.uiNotifyMs),
      qcQueueWaitMs: sanitizeMs(input.qcQueueWaitMs),
      qcMs: sanitizeMs(input.qcMs),
      flowToAtlasVisibleMs: sanitizeMs(input.flowToAtlasVisibleMs),
      totalMs: sanitizeMs(input.totalMs),
      ...(sanitizeCount(input.referencesTotalCount) !== undefined
        ? { referencesTotalCount: sanitizeCount(input.referencesTotalCount) }
        : {}),
      ...(sanitizeCount(input.referencesReusedCount) !== undefined
        ? { referencesReusedCount: sanitizeCount(input.referencesReusedCount) }
        : {}),
      ...(sanitizeCount(input.referencesUploadedCount) !== undefined
        ? { referencesUploadedCount: sanitizeCount(input.referencesUploadedCount) }
        : {}),
      ...(input.outcome ? { outcome: input.outcome } : {}),
      ...(sanitizeCount(input.retryAttempt) !== undefined
        ? { retryAttempt: sanitizeCount(input.retryAttempt) }
        : {}),
      ...(input.reconciliationDecision ? { reconciliationDecision: input.reconciliationDecision } : {}),
      ...(input.timestamps ? { timestamps: { ...input.timestamps } } : {}),
    }
    this.samples.push(sample)
    if (this.samples.length > this.maxSamples) {
      this.samples.splice(0, this.samples.length - this.maxSamples)
    }
    return sample
  }

  /** Mescla etapas tardias (ex.: download ou QC paralelo) na amostra mais recente do mesmo alvo. */
  patchLatest(
    runId: string,
    targetKind: FlowStageTargetKind,
    targetId: string,
    patch: Partial<
      Pick<
        FlowStageTimingSample,
        | FlowStageKey
        | 'totalMs'
        | 'referencesTotalCount'
        | 'referencesReusedCount'
        | 'referencesUploadedCount'
        | 'outcome'
        | 'retryAttempt'
        | 'reconciliationDecision'
        | 'timestamps'
      >
    >,
  ): void {
    for (let i = this.samples.length - 1; i >= 0; i -= 1) {
      const s = this.samples[i]!
      if (s.runId === runId && s.targetKind === targetKind && s.targetId === targetId) {
        for (const k of STAGE_KEYS) {
          const v = sanitizeMs(patch[k])
          if (v !== undefined) s[k] = v
        }
        const total = sanitizeMs(patch.totalMs)
        if (total !== undefined) s.totalMs = total
        const refsTotal = sanitizeCount(patch.referencesTotalCount)
        if (refsTotal !== undefined) s.referencesTotalCount = refsTotal
        const refsReused = sanitizeCount(patch.referencesReusedCount)
        if (refsReused !== undefined) s.referencesReusedCount = refsReused
        const refsUploaded = sanitizeCount(patch.referencesUploadedCount)
        if (refsUploaded !== undefined) s.referencesUploadedCount = refsUploaded
        if (patch.outcome) s.outcome = patch.outcome
        const retryAttempt = sanitizeCount(patch.retryAttempt)
        if (retryAttempt !== undefined) s.retryAttempt = retryAttempt
        if (patch.reconciliationDecision) s.reconciliationDecision = patch.reconciliationDecision
        if (patch.timestamps) {
          s.timestamps = { ...(s.timestamps ?? {}), ...patch.timestamps }
        }
        return
      }
    }
    this.record({ runId, targetKind, targetId, ...patch })
  }

  getSnapshot(recentLimit = 15): FlowStageTimingsSnapshot {
    const byStage = {} as Record<FlowStageKey, FlowStageAggregateStats>
    for (const key of STAGE_KEYS) {
      const vals: number[] = []
      for (const s of this.samples) {
        const v = s[key]
        if (typeof v === 'number') vals.push(v)
      }
      byStage[key] = computeStats(vals)
    }

    const byTargetKind: FlowStageTimingsSnapshot['byTargetKind'] = {
      reference: { count: 0, avgTotalMs: null },
      frame: { count: 0, avgTotalMs: null },
      broll_video: { count: 0, avgTotalMs: null },
      flow_studio_image: { count: 0, avgTotalMs: null },
      flow_studio_video: { count: 0, avgTotalMs: null },
    }
    for (const kind of [
      'reference',
      'frame',
      'broll_video',
      'flow_studio_image',
      'flow_studio_video',
    ] as const) {
      const subset = this.samples.filter((s) => s.targetKind === kind)
      const totals = subset.map((s) => s.totalMs).filter((n): n is number => typeof n === 'number')
      byTargetKind[kind] = {
        count: subset.length,
        avgTotalMs: totals.length > 0 ? Math.round(totals.reduce((a, b) => a + b, 0) / totals.length) : null,
      }
    }

    let approvedCount = 0
    let rejectedCount = 0
    let failedCount = 0
    let retryCount = 0
    let referencesTotalCount = 0
    let referencesReusedCount = 0
    let referencesUploadedCount = 0
    let approvedImageCount = 0
    let minImageTs = Infinity
    let maxImageTs = -Infinity

    for (const s of this.samples) {
      if (s.outcome === 'approved') approvedCount += 1
      else if (s.outcome === 'rejected') rejectedCount += 1
      else if (s.outcome === 'failed') failedCount += 1
      if (typeof s.retryAttempt === 'number' && s.retryAttempt > 0) retryCount += 1
      if (typeof s.referencesTotalCount === 'number') referencesTotalCount += s.referencesTotalCount
      if (typeof s.referencesReusedCount === 'number') referencesReusedCount += s.referencesReusedCount
      if (typeof s.referencesUploadedCount === 'number') referencesUploadedCount += s.referencesUploadedCount

      const isImage =
        s.targetKind === 'reference' ||
        s.targetKind === 'frame' ||
        s.targetKind === 'flow_studio_image'
      if (isImage && s.outcome === 'approved') {
        approvedImageCount += 1
        const startCandidate = Date.parse(s.timestamps?.submittedAt ?? s.recordedAt)
        const endCandidate = Date.parse(
          s.timestamps?.qcFinishedAt ?? s.timestamps?.dbPersistedAt ?? s.recordedAt,
        )
        if (Number.isFinite(startCandidate)) minImageTs = Math.min(minImageTs, startCandidate)
        if (Number.isFinite(endCandidate)) maxImageTs = Math.max(maxImageTs, endCandidate)
      }
    }

    let windowMinutes: number | null = null
    let approvedImagesPerMinute: number | null = null
    if (approvedImageCount > 0 && Number.isFinite(minImageTs) && Number.isFinite(maxImageTs)) {
      const spanMs = Math.max(0, maxImageTs - minImageTs)
      if (spanMs >= 1000) {
        windowMinutes = Number((spanMs / 60_000).toFixed(3))
        approvedImagesPerMinute = Number((approvedImageCount / (spanMs / 60_000)).toFixed(2))
      }
    }

    return {
      sampleCount: this.samples.length,
      byStage,
      byTargetKind,
      summary: {
        approvedCount,
        rejectedCount,
        failedCount,
        retryCount,
        referencesTotalCount,
        referencesReusedCount,
        referencesUploadedCount,
        approvedImagesPerMinute,
        windowMinutes,
      },
      recent: this.samples.slice(-Math.max(1, recentLimit)),
    }
  }

  resetForTests(): void {
    this.samples.length = 0
  }
}

export const sharedFlowStageTimings = new FlowStageTimingsRecorder()
