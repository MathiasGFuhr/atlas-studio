import crypto from 'node:crypto'
import { getDb } from '../../db/database'
import type { LtxPresetRuntimeId } from '../../../shared/aiStudio/ltx23Provisioning'
import {
  DEFAULT_RUNPOD_SELECTION_STRATEGY,
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  getWorkflowMinimumVramGb,
  type GpuTelemetrySummary,
  type GpuValidationStatus,
  type RunpodActiveGpuEnvironment,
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
  storageMode: 'reuse_active_pod' | 'network_volume' | 'global_volume' | 'ephemeral_other_dc'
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
    useNetworkVolume: false,
    preferredStorageName: 'AtlasStudio-LTX23',
    useGlobalVolume: true,
    preferredGlobalVolumeName: 'AtlasStudio-LTX23-Global',
    workflowPreset: 'ltx-2.3-hq-a',
    minVramGb: getWorkflowMinimumVramGb('ltx-2.3-hq-a'),
    selectedGpu: null,
    dataCenterId: null,
    storageMode: 'none',
    storageId: null,
    storageName: null,
    storageCapacityGb: null,
    storageUsage: null,
    storageSummary: null,
    storageFallbackReason: null,
    presentModels: [],
    missingModels: [],
    realHourlyPriceUsd: null,
    accruedCostUsd: null,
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
    activeEnvironments: [],
    activeGpuCount: 0,
    aggregateHourlyCostUsd: 0,
    aggregateAccruedCostUsd: 0,
  }
}

function summarizeActiveEnvironments(environments: RunpodActiveGpuEnvironment[]): {
  activeGpuCount: number
  aggregateHourlyCostUsd: number
  aggregateAccruedCostUsd: number
} {
  let activeGpuCount = 0
  let totalHourly = 0
  let totalAccrued = 0
  const billedPodIds = new Set<string>()
  const accruedPodIds = new Set<string>()
  for (const env of environments) {
    const isActivePhase = env.preparationPhase !== 'idle' && env.preparationPhase !== 'error'
    if (isActivePhase || Boolean(env.podId)) {
      activeGpuCount += 1
    }
    const podKey = env.podId ? `pod:${env.podId}` : `run:${env.runId}`
    if (env.hourlyPriceUsd != null && Number.isFinite(env.hourlyPriceUsd) && env.hourlyPriceUsd > 0) {
      // Evita somar duas vezes o mesmo podId se compartilhado em transição breve
      if (!billedPodIds.has(podKey)) {
        billedPodIds.add(podKey)
        totalHourly += env.hourlyPriceUsd
      }
    }
    if (env.accruedCostUsd != null && Number.isFinite(env.accruedCostUsd) && env.accruedCostUsd > 0) {
      if (!accruedPodIds.has(podKey)) {
        accruedPodIds.add(podKey)
        totalAccrued += env.accruedCostUsd
      }
    }
  }
  return {
    activeGpuCount,
    aggregateHourlyCostUsd: Number(totalHourly.toFixed(2)),
    aggregateAccruedCostUsd: Number(totalAccrued.toFixed(4)),
  }
}

/**
 * Armazena métricas reais de execução/validação de GPUs RunPod no SQLite (sem inventar benchmarks)
 * e mantém o estado ao vivo compartilhado entre Configurações > RunPod e a Central de Produção,
 * suportando múltiplos ambientes GPU simultâneos isolados por produção (`environmentsByRun`).
 */
export class RunpodGpuTelemetryStore {
  private liveState: RunpodGpuSelectionLiveState = createInitialLiveState()
  private readonly environmentsByRun = new Map<string, RunpodActiveGpuEnvironment>()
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
        .filter((r) => r.storage_mode === 'network_volume' || r.storage_mode === 'global_volume')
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

  private notifyListeners(): RunpodGpuSelectionLiveState {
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

  private syncTopLevelFromEnvironments(preferredRunId?: string | null): void {
    const list = [...this.environmentsByRun.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    const { activeGpuCount, aggregateHourlyCostUsd, aggregateAccruedCostUsd } = summarizeActiveEnvironments(list)
    const primary =
      (preferredRunId ? this.environmentsByRun.get(preferredRunId) : null) ??
      list[0] ??
      null

    if (primary) {
      this.liveState = {
        ...this.liveState,
        source: 'active_execution',
        workflowPreset: primary.workflowPreset,
        minVramGb: getWorkflowMinimumVramGb(primary.workflowPreset),
        selectedGpu: primary.gpuId
          ? {
              gpuId: primary.gpuId,
              displayName: primary.gpuDisplayName ?? primary.gpuId,
              vramGb: primary.vramGb,
              architecture: primary.architecture,
              validationStatus: primary.validationStatus,
              podId: primary.podId,
              podName: primary.podName,
            }
          : this.liveState.selectedGpu,
        dataCenterId: primary.dataCenterId ?? this.liveState.dataCenterId,
        storageMode: primary.storageMode,
        storageId: primary.storageId ?? this.liveState.storageId ?? null,
        storageName: primary.storageName ?? this.liveState.storageName ?? null,
        storageCapacityGb: primary.storageCapacityGb ?? this.liveState.storageCapacityGb ?? null,
        storageUsage: primary.storageUsage !== undefined ? primary.storageUsage : (this.liveState.storageUsage ?? null),
        storageSummary: primary.storageSummary ?? this.liveState.storageSummary,
        storageFallbackReason:
          primary.storageFallbackReason !== undefined
            ? primary.storageFallbackReason
            : (this.liveState.storageFallbackReason ?? null),
        presentModels: primary.presentModels ?? this.liveState.presentModels ?? [],
        missingModels: primary.missingModels ?? this.liveState.missingModels ?? [],
        realHourlyPriceUsd: primary.hourlyPriceUsd ?? this.liveState.realHourlyPriceUsd,
        accruedCostUsd: primary.accruedCostUsd !== undefined ? primary.accruedCostUsd : (this.liveState.accruedCostUsd ?? null),
        priceConfirmed: primary.priceConfirmed,
        preparationPhase: primary.preparationPhase,
        preparationMessage: primary.preparationMessage,
        waitingRetryAttempt: primary.waitingRetryAttempt,
        nextRetryAtIso: primary.nextRetryAtIso,
        downloadProgress: primary.downloadProgress,
        activeRunId: primary.runId,
        activeProjectName: primary.projectName,
        error: primary.recovering ? null : primary.error,
        activeEnvironments: list,
        activeGpuCount,
        aggregateHourlyCostUsd,
        aggregateAccruedCostUsd,
        absoluteMaxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
        updatedAt: new Date().toISOString(),
      }
    } else {
      this.liveState = {
        ...this.liveState,
        source: this.liveState.source === 'active_execution' ? 'idle' : this.liveState.source,
        preparationPhase: this.liveState.source === 'active_execution' ? 'idle' : this.liveState.preparationPhase,
        downloadProgress: null,
        activeRunId: null,
        activeProjectName: null,
        activeEnvironments: [],
        activeGpuCount: 0,
        aggregateHourlyCostUsd: 0,
        aggregateAccruedCostUsd: 0,
        absoluteMaxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
        updatedAt: new Date().toISOString(),
      }
    }
  }

  listRunEnvironments(): RunpodActiveGpuEnvironment[] {
    return structuredClone([...this.environmentsByRun.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt)))
  }

  /**
   * Atualiza o estado isolado do ambiente GPU de uma produção específica sem sobrescrever
   * os demais ambientes ativos simultaneamente.
   */
  upsertRunEnvironment(
    runId: string,
    patch: Partial<RunpodActiveGpuEnvironment> & { projectId?: string; projectName?: string },
  ): RunpodGpuSelectionLiveState {
    const now = new Date().toISOString()
    const existing = this.environmentsByRun.get(runId)
    const next: RunpodActiveGpuEnvironment = {
      runId,
      projectId: patch.projectId ?? existing?.projectId ?? runId,
      projectName: patch.projectName ?? existing?.projectName ?? runId,
      batchId: patch.batchId !== undefined ? patch.batchId : (existing?.batchId ?? null),
      podId: patch.podId !== undefined ? patch.podId : (existing?.podId ?? null),
      podName: patch.podName !== undefined ? patch.podName : (existing?.podName ?? null),
      gpuId: patch.gpuId !== undefined ? patch.gpuId : (existing?.gpuId ?? null),
      gpuDisplayName: patch.gpuDisplayName !== undefined ? patch.gpuDisplayName : (existing?.gpuDisplayName ?? null),
      vramGb: patch.vramGb !== undefined ? patch.vramGb : (existing?.vramGb ?? null),
      architecture: patch.architecture ?? existing?.architecture ?? 'unknown',
      validationStatus: patch.validationStatus ?? existing?.validationStatus ?? 'unvalidated',
      dataCenterId: patch.dataCenterId !== undefined ? patch.dataCenterId : (existing?.dataCenterId ?? null),
      storageMode: patch.storageMode ?? existing?.storageMode ?? 'none',
      storageId: patch.storageId !== undefined ? patch.storageId : (existing?.storageId ?? null),
      storageName: patch.storageName !== undefined ? patch.storageName : (existing?.storageName ?? null),
      storageCapacityGb:
        patch.storageCapacityGb !== undefined ? patch.storageCapacityGb : (existing?.storageCapacityGb ?? null),
      storageUsage: patch.storageUsage !== undefined ? patch.storageUsage : (existing?.storageUsage ?? null),
      storageSummary: patch.storageSummary !== undefined ? patch.storageSummary : (existing?.storageSummary ?? null),
      storageFallbackReason:
        patch.storageFallbackReason !== undefined
          ? patch.storageFallbackReason
          : (existing?.storageFallbackReason ?? null),
      presentModels: patch.presentModels !== undefined ? patch.presentModels : (existing?.presentModels ?? []),
      missingModels: patch.missingModels !== undefined ? patch.missingModels : (existing?.missingModels ?? []),
      hourlyPriceUsd: patch.hourlyPriceUsd !== undefined ? patch.hourlyPriceUsd : (existing?.hourlyPriceUsd ?? null),
      accruedCostUsd: patch.accruedCostUsd !== undefined ? patch.accruedCostUsd : (existing?.accruedCostUsd ?? null),
      priceConfirmed: patch.priceConfirmed ?? existing?.priceConfirmed ?? false,
      comfyEndpoint: patch.comfyEndpoint !== undefined ? patch.comfyEndpoint : (existing?.comfyEndpoint ?? null),
      workflowPreset: patch.workflowPreset ?? existing?.workflowPreset ?? 'ltx-2.3-hq-a',
      preparationPhase: patch.preparationPhase ?? existing?.preparationPhase ?? 'evaluating_catalog',
      preparationMessage: patch.preparationMessage ?? existing?.preparationMessage ?? '',
      waitingRetryAttempt: patch.waitingRetryAttempt ?? existing?.waitingRetryAttempt ?? 0,
      nextRetryAtIso: patch.nextRetryAtIso !== undefined ? patch.nextRetryAtIso : (existing?.nextRetryAtIso ?? null),
      downloadProgress: patch.downloadProgress !== undefined ? patch.downloadProgress : (existing?.downloadProgress ?? null),
      renderingScenesCount: patch.renderingScenesCount ?? existing?.renderingScenesCount ?? 0,
      queuedScenesCount: patch.queuedScenesCount ?? existing?.queuedScenesCount ?? 0,
      importingScenesCount: patch.importingScenesCount ?? existing?.importingScenesCount ?? 0,
      completedScenesCount: patch.completedScenesCount ?? existing?.completedScenesCount ?? 0,
      totalScenesCount: patch.totalScenesCount ?? existing?.totalScenesCount ?? 0,
      recovering: patch.recovering ?? existing?.recovering ?? false,
      error: patch.error !== undefined ? patch.error : (existing?.error ?? null),
      startedAt: existing?.startedAt ?? now,
      updatedAt: now,
    }
    this.environmentsByRun.set(runId, next)
    this.syncTopLevelFromEnvironments(runId)
    return this.notifyListeners()
  }

  /** Remove o ambiente GPU de uma produção encerrada preservando todos os demais ambientes ativos. */
  removeRunEnvironment(runId: string, finalMessage?: string): RunpodGpuSelectionLiveState {
    this.environmentsByRun.delete(runId)
    this.syncTopLevelFromEnvironments(null)
    if (this.environmentsByRun.size === 0 && finalMessage) {
      this.liveState = {
        ...this.liveState,
        preparationMessage: finalMessage,
        updatedAt: new Date().toISOString(),
      }
    }
    return this.notifyListeners()
  }

  getLiveState(): RunpodGpuSelectionLiveState {
    const list = [...this.environmentsByRun.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    const { activeGpuCount, aggregateHourlyCostUsd, aggregateAccruedCostUsd } = summarizeActiveEnvironments(list)
    return structuredClone({
      ...this.liveState,
      activeEnvironments: list,
      activeGpuCount,
      aggregateHourlyCostUsd,
      aggregateAccruedCostUsd,
    })
  }

  updateLiveState(patch: Partial<RunpodGpuSelectionLiveState>): RunpodGpuSelectionLiveState {
    // Se outra produção ainda está ativa em `environmentsByRun`, jamais deixa uma atualização
    // global apagar `source: 'active_execution'` ou esconder as GPUs ativas!
    const hasActiveEnvs = this.environmentsByRun.size > 0
    const nextSource =
      hasActiveEnvs && patch.source === 'idle' ? 'active_execution' : (patch.source ?? this.liveState.source)
    const list = [...this.environmentsByRun.values()].sort((a, b) => a.startedAt.localeCompare(b.startedAt))
    const { activeGpuCount, aggregateHourlyCostUsd, aggregateAccruedCostUsd } = summarizeActiveEnvironments(list)
    this.liveState = {
      ...this.liveState,
      ...patch,
      source: nextSource,
      activeEnvironments: patch.activeEnvironments ?? list,
      activeGpuCount: patch.activeGpuCount ?? activeGpuCount,
      aggregateHourlyCostUsd: patch.aggregateHourlyCostUsd ?? aggregateHourlyCostUsd,
      aggregateAccruedCostUsd: patch.aggregateAccruedCostUsd ?? aggregateAccruedCostUsd,
      absoluteMaxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
      updatedAt: new Date().toISOString(),
    }
    return this.notifyListeners()
  }

  resetLiveStateForTest(): void {
    this.environmentsByRun.clear()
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
