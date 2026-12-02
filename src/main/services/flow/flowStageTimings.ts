/**
 * Telemetria granular por etapa do pipeline Google Flow / FlowPilot (Seção 3).
 *
 * Mede separadamente:
 * - promptPrepMs: preparo/trava de identidade e resolução de aliases do prompt
 * - ingredientsPrepMs: seleção hierárquica + otimização/validação local de ingredientes
 * - uploadMs: envio / aceitação de direitos + submissão POST /jobs ao FlowPilot
 * - providerWaitMs: tempo aguardando slot no FlowDispatchGovernor
 * - generationMs: tempo de processamento remoto (submit → completed)
 * - downloadMs: download e validação técnica da mídia final
 * - qcMs: avaliação visual multimodal (em paralelo fora do lock do provedor)
 * - persistMs: persistência em SQLite + artefatos de controle
 */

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
  reconciliationDecision?: FlowReconciliationDecision
  timestamps?: FlowStageTimestamps
}

export interface FlowStageAggregateStats {
  count: number
  avgMs: number
  p50Ms: number
  maxMs: number
}

export interface FlowStageTimingsSnapshot {
  sampleCount: number
  byStage: Record<FlowStageKey, FlowStageAggregateStats>
  byTargetKind: Record<FlowStageTargetKind, { count: number; avgTotalMs: number | null }>
  recent: FlowStageTimingSample[]
}

const STAGE_KEYS: readonly FlowStageKey[] = [
  'promptPrepMs',
  'ingredientsPrepMs',
  'uploadMs',
  'providerWaitMs',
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

function sanitizeMs(v: number | undefined): number | undefined {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return undefined
  return Math.round(v)
}

function computeStats(values: number[]): FlowStageAggregateStats {
  if (values.length === 0) return { count: 0, avgMs: 0, p50Ms: 0, maxMs: 0 }
  const sorted = [...values].sort((a, b) => a - b)
  const sum = sorted.reduce((acc, n) => acc + n, 0)
  const mid = Math.floor(sorted.length / 2)
  const p50 = sorted.length % 2 === 1 ? sorted[mid]! : Math.round((sorted[mid - 1]! + sorted[mid]!) / 2)
  return {
    count: sorted.length,
    avgMs: Math.round(sum / sorted.length),
    p50Ms: p50,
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
      promptPrepMs: sanitizeMs(input.promptPrepMs),
      ingredientsPrepMs: sanitizeMs(input.ingredientsPrepMs),
      uploadMs: sanitizeMs(input.uploadMs),
      providerWaitMs: sanitizeMs(input.providerWaitMs),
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
    patch: Partial<Pick<FlowStageTimingSample, FlowStageKey | 'totalMs' | 'reconciliationDecision' | 'timestamps'>>,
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

    return {
      sampleCount: this.samples.length,
      byStage,
      byTargetKind,
      recent: this.samples.slice(-Math.max(1, recentLimit)),
    }
  }

  resetForTests(): void {
    this.samples.length = 0
  }
}

export const sharedFlowStageTimings = new FlowStageTimingsRecorder()
