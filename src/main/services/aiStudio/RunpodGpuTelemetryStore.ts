import crypto from 'node:crypto'
import { getDb } from '../../db/database'
import type { LtxPresetRuntimeId } from '../../../shared/aiStudio/ltx23Provisioning'
import {
  DEFAULT_RUNPOD_SELECTION_STRATEGY,
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  getWorkflowMinimumVramGb,
  type GpuTelemetrySummary,
  type GpuValidationStatus,
  type RunpodGpuSelectionLiveState,
} from '../../../shared/runpodGpuSelection'

export type RunpodGpuMetricOutcome =
  | 'succeeded'
  | 'validated_only'
  | 'failed_compat'
  | 'failed_oom'
  | 'failed_provisioning'
  | 'failed_render'

export type RunpodGpuMetricObservationInput = {
  gpuId: string
  gpuName?: string | null
  workflowPreset: LtxPresetRuntimeId
  dataCenterId?: string | null
  storageMode: 'reuse_active_pod' | 'network_volume' | 'ephemeral_other_dc'
  vramTotalGb?: number | null
  peakVramUsedGb?: number | null
  cudaVersion?: string | null
  driverVersion?: string | null
  computeCapability?: string | null
  comfyuiVersion?: string | null
  pytorchVersion?: string | null
  costPerHr?: number | null
  provisioningSec?: number | null
  downloadSec?: number | null
  renderSec?: number | null
  sceneDurationSec?: number | null
  realSceneCostUsd?: number | null
  outcome: RunpodGpuMetricOutcome
  detail?: string | null
  createdAt?: string
}

type MetricRow = {
  id: string
  gpu_id: string
  gpu_name: string | null
  workflow_preset: string
  data_center_id: string | null
  storage_mode: string
  vram_total_gb: number | null
  peak_vram_used_gb: number | null
  cuda_version: string | null
  driver_version: string | null
  compute_capability: string | null
  comfyui_version: string | null
  pytorch_version: string | null
  cost_per_hr: number | null
  provisioning_sec: number | null
  download_sec: number | null
  render_sec: number | null
  scene_duration_sec: number | null
  real_scene_cost_usd: number | null
  outcome: string
  detail: string | null
  created_at: string
}

function avg(nums: number[]): number | null {
  if (nums.length === 0) return null
  return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(4))
}

function createInitialLiveState(): RunpodGpuSelectionLiveState {
  return {
    updatedAt: new Date().toISOString(),
    source: 'idle',
    maxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
    absoluteMaxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
    strategy: DEFAULT_RUNPOD_SELECTION_STRATEGY,
    useNetworkVolume: true,
    preferredStorageName: 'AtlasStudio-LTX23',
    workflowPreset: 'ltx-2.3-hq-a',
    minVramGb: getWorkflowMinimumVramGb('ltx-2.3-hq-a'),
    selectedGpu: null,
    dataCenterId: null,
    storageMode: 'none',
    storageSummary: null,
    realHourlyPriceUsd: null,
    priceConfirmed: false,
    selectionPriorityTier: null,
    selectionReason: null,
    selectionReasons: [],
    preparationPhase: 'idle',
    preparationMessage: 'Nenhuma consulta ou sessão RunPod executada ainda.',
    waitingRetryAttempt: 0,
    nextRetryAtIso: null,
    downloadProgress: null,
    estimatedSessionCost: null,
    activeRunId: null,
    activeProjectName: null,
    eligibleCandidatesCount: 0,
    discardedCandidatesCount: 0,
    discardedHighlights: [],
    error: null,
  }
}

/**
 * Armazena métricas reais de execução/validação de GPUs RunPod no SQLite (sem inventar benchmarks)
 * e mantém o estado ao vivo compartilhado entre Configurações > RunPod e a Central de Produção.
 */
export class RunpodGpuTelemetryStore {
  private liveState: RunpodGpuSelectionLiveState = createInitialLiveState()
  private readonly listeners = new Set<(state: RunpodGpuSelectionLiveState) => void>()

  private ensureTableSafe(): boolean {
    try {
      getDb().exec(`
        CREATE TABLE IF NOT EXISTS runpod_gpu_metrics (
          id TEXT PRIMARY KEY,
          gpu_id TEXT NOT NULL,
          gpu_name TEXT,
          workflow_preset TEXT NOT NULL,
          data_center_id TEXT,
          storage_mode TEXT NOT NULL DEFAULT 'ephemeral_other_dc',
          vram_total_gb REAL,
          peak_vram_used_gb REAL,
          cuda_version TEXT,
          driver_version TEXT,
          compute_capability TEXT,
          comfyui_version TEXT,
          pytorch_version TEXT,
          cost_per_hr REAL,
          provisioning_sec REAL,
          download_sec REAL,
          render_sec REAL,
          scene_duration_sec REAL,
          real_scene_cost_usd REAL,
          outcome TEXT NOT NULL,
          detail TEXT,
          created_at TEXT NOT NULL
        );
      `)
      return true
    } catch {
      return false
    }
  }

  recordObservation(obs: RunpodGpuMetricObservationInput): boolean {
    const gpuId = obs.gpuId.trim()
    if (!gpuId) return false
    if (!this.ensureTableSafe()) return false
    try {
      getDb()
        .prepare(
          `INSERT INTO runpod_gpu_metrics (
            id, gpu_id, gpu_name, workflow_preset, data_center_id, storage_mode,
            vram_total_gb, peak_vram_used_gb, cuda_version, driver_version, compute_capability,
            comfyui_version, pytorch_version, cost_per_hr, provisioning_sec, download_sec,
            render_sec, scene_duration_sec, real_scene_cost_usd, outcome, detail, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          crypto.randomUUID(),
          gpuId,
          obs.gpuName?.trim() || gpuId,
          obs.workflowPreset,
          obs.dataCenterId?.trim() || null,
          obs.storageMode,
          obs.vramTotalGb ?? null,
          obs.peakVramUsedGb ?? null,
          obs.cudaVersion?.trim() || null,
          obs.driverVersion?.trim() || null,
          obs.computeCapability?.trim() || null,
          obs.comfyuiVersion?.trim() || null,
          obs.pytorchVersion?.trim() || null,
          obs.costPerHr ?? null,
          obs.provisioningSec ?? null,
          obs.downloadSec ?? null,
          obs.renderSec ?? null,
          obs.sceneDurationSec ?? null,
          obs.realSceneCostUsd ?? null,
          obs.outcome,
          obs.detail ? obs.detail.slice(0, 500) : null,
          obs.createdAt ?? new Date().toISOString(),
        )
      return true
    } catch {
      return false
    }
  }

  /**
   * Agrega métricas reais persistidas pelo Atlas para o preset informado.
   * Chaves retornadas em lowercase (`gpuId.toLowerCase()` e `gpuName.toLowerCase()`).
   */
  getAggregatedMetrics(workflowPreset: LtxPresetRuntimeId): Record<string, GpuTelemetrySummary> {
    if (!this.ensureTableSafe()) return {}
    let rows: MetricRow[] = []
    try {
      rows = getDb()
        .prepare(
          `SELECT * FROM runpod_gpu_metrics
           WHERE workflow_preset = ?
           ORDER BY created_at DESC
           LIMIT 500`,
        )
        .all(workflowPreset) as MetricRow[]
    } catch {
      return {}
    }

    const grouped = new Map<string, MetricRow[]>()
    for (const row of rows) {
      const key = row.gpu_id.trim().toLowerCase()
      if (!key) continue
      const list = grouped.get(key) ?? []
      list.push(row)
      grouped.set(key, list)
    }

    const result: Record<string, GpuTelemetrySummary> = {}
    for (const [key, list] of grouped.entries()) {
      const sampleCount = list.length
      const successRows = list.filter((r) => r.outcome === 'succeeded' || r.outcome === 'validated_only')
      const renderSuccessRows = list.filter((r) => r.outcome === 'succeeded')
      const compatFailRows = list.filter((r) => r.outcome === 'failed_compat')
      const oomRows = list.filter((r) => r.outcome === 'failed_oom')
      const failureRows = list.filter(
        (r) =>
          r.outcome === 'failed_compat' ||
          r.outcome === 'failed_oom' ||
          r.outcome === 'failed_provisioning' ||
          r.outcome === 'failed_render',
      )

      const renderSecs = renderSuccessRows
        .map((r) => Number(r.render_sec))
        .filter((n) => Number.isFinite(n) && n > 0)
      const provWithStorage = list
        .filter((r) => r.storage_mode === 'network_volume')
        .map((r) => Number(r.provisioning_sec))
        .filter((n) => Number.isFinite(n) && n > 0)
      const provWithoutStorage = list
        .filter((r) => r.storage_mode === 'ephemeral_other_dc')
        .map((r) => Number(r.provisioning_sec))
        .filter((n) => Number.isFinite(n) && n > 0)
      const sceneCosts = renderSuccessRows
        .map((r) => {
          if (typeof r.real_scene_cost_usd === 'number' && r.real_scene_cost_usd > 0) {
            return r.real_scene_cost_usd
          }
          if (
            typeof r.render_sec === 'number' &&
            r.render_sec > 0 &&
            typeof r.cost_per_hr === 'number' &&
            r.cost_per_hr > 0
          ) {
            return (r.render_sec / 3600) * r.cost_per_hr
          }
          return NaN
        })
        .filter((n) => Number.isFinite(n) && n > 0)
      const peakVrams = list
        .map((r) => Number(r.peak_vram_used_gb))
        .filter((n) => Number.isFinite(n) && n > 0)

      const successRate = sampleCount > 0 ? Number((successRows.length / sampleCount).toFixed(4)) : null

      let validationStatus: GpuValidationStatus = 'unvalidated'
      if (compatFailRows.length >= 1 && successRows.length === 0) {
        validationStatus = 'rejected_incompatible'
      } else if (oomRows.length >= 2 && (successRate ?? 0) < 0.35) {
        validationStatus = 'rejected_incompatible'
      } else if (renderSuccessRows.length >= 1 && (successRate ?? 0) >= 0.6) {
        validationStatus = 'validated'
      } else if (successRows.length >= 1 && (successRate ?? 0) >= 0.5) {
        validationStatus = 'validated'
      } else if (failureRows.length >= 2 && (successRate ?? 0) < 0.5) {
        validationStatus = 'degraded'
      }

      const latestSuccess = successRows[0] ?? list[0]
      const summary: GpuTelemetrySummary = {
        gpuId: list[0]!.gpu_id,
        workflowPreset,
        sampleCount,
        successCount: successRows.length,
        failureCount: failureRows.length,
        oomCount: oomRows.length,
        compatFailureCount: compatFailRows.length,
        successRate,
        avgRenderSecPerScene: avg(renderSecs),
        avgProvisioningSecWithStorage: avg(provWithStorage),
        avgProvisioningSecWithoutStorage: avg(provWithoutStorage),
        avgRealCostPerSceneUsd: avg(sceneCosts),
        avgPeakVramGb: avg(peakVrams),
        validationStatus,
        lastValidatedAt: latestSuccess?.created_at ?? null,
        lastDriverVersion: latestSuccess?.driver_version ?? null,
        lastCudaVersion: latestSuccess?.cuda_version ?? null,
        lastComfyVersion: latestSuccess?.comfyui_version ?? null,
      }

      result[key] = summary
      const nameKey = list[0]?.gpu_name?.trim().toLowerCase()
      if (nameKey && !result[nameKey]) {
        result[nameKey] = summary
      }
    }

    return result
  }

  getLiveState(): RunpodGpuSelectionLiveState {
    return structuredClone(this.liveState)
  }

  updateLiveState(patch: Partial<RunpodGpuSelectionLiveState>): RunpodGpuSelectionLiveState {
    this.liveState = {
      ...this.liveState,
      ...patch,
      absoluteMaxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
      updatedAt: new Date().toISOString(),
    }
    const snap = this.getLiveState()
    for (const listener of this.listeners) {
      try {
        listener(snap)
      } catch {
        /* ignore subscriber errors */
      }
    }
    return snap
  }

  resetLiveStateForTest(): void {
    this.liveState = createInitialLiveState()
  }

  subscribe(listener: (state: RunpodGpuSelectionLiveState) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
}

export const defaultRunpodGpuTelemetryStore = new RunpodGpuTelemetryStore()
