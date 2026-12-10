import { useCallback, useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  RefreshCw,
} from 'lucide-react'
import type { LtxPresetRuntimeId } from '@shared/aiStudio/ltx23Provisioning'
import {
  DEFAULT_RUNPOD_SELECTION_STRATEGY,
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  RUNPOD_MIN_CONFIGURABLE_USD_PER_HOUR,
  RUNPOD_SELECTION_STRATEGIES,
  RUNPOD_SELECTION_STRATEGY_LABELS,
  clampRunpodMaxUsdPerHour,
  deriveRunpodMultiGpuPanelSummary,
  getWorkflowMinimumVramGb,
  type GpuValidationStatus,
  type RunpodActiveGpuEnvironment,
  type RunpodGpuSelectionLiveState,
  type RunpodMultiGpuPanelSummary,
  type RunpodPreparationPhase,
  type RunpodSelectionStrategy,
} from '@shared/runpodGpuSelection'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import { Button } from '../Button'

const PHASE_META: Record<
  RunpodPreparationPhase,
  { label: string; badgeClass: string; pulse?: boolean }
> = {
  idle: {
    label: 'Aguardando execução',
    badgeClass: 'border-border-soft bg-elevated text-muted',
  },
  evaluating_catalog: {
    label: 'Consultando catálogo RunPod',
    badgeClass: 'border-info/35 bg-info/12 text-info',
    pulse: true,
  },
  waiting_gpu_availability: {
    label: 'Aguardando GPU elegível',
    badgeClass: 'border-caution/35 bg-caution/12 text-caution',
    pulse: true,
  },
  revalidating_price: {
    label: 'Revalidando preço em tempo real',
    badgeClass: 'border-info/35 bg-info/12 text-info',
    pulse: true,
  },
  provisioning_pod: {
    label: 'Provisionando Pod RunPod',
    badgeClass: 'border-gold/35 bg-gold/12 text-gold',
    pulse: true,
  },
  validating_environment: {
    label: 'Validando CUDA, drivers e ComfyUI',
    badgeClass: 'border-gold/35 bg-gold/12 text-gold',
    pulse: true,
  },
  installing_dependencies: {
    label: 'Instalando dependências ausentes',
    badgeClass: 'border-info/35 bg-info/12 text-info',
    pulse: true,
  },
  downloading_models: {
    label: 'Baixando modelos verificados',
    badgeClass: 'border-accent/35 bg-accent/12 text-accent',
    pulse: true,
  },
  ready: {
    label: 'Ambiente pronto',
    badgeClass: 'border-success/35 bg-success/12 text-success',
  },
  rendering: {
    label: 'Renderizando no ComfyUI',
    badgeClass: 'border-success/35 bg-success/12 text-success',
    pulse: true,
  },
  error: {
    label: 'Atenção necessária',
    badgeClass: 'border-danger/35 bg-danger/12 text-danger',
  },
}

function validationStatusLabel(status: GpuValidationStatus): { label: string; cls: string } {
  switch (status) {
    case 'validated':
      return { label: 'Validada pelo Atlas', cls: 'border-success/35 bg-success/12 text-success' }
    case 'unvalidated':
      return { label: 'Validação técnica pendente', cls: 'border-caution/35 bg-caution/12 text-caution' }
    case 'degraded':
      return { label: 'Desempenho degradado', cls: 'border-caution/35 bg-caution/12 text-caution' }
    case 'rejected_incompatible':
      return { label: 'Incompatível', cls: 'border-danger/35 bg-danger/12 text-danger' }
  }
}

function priorityTierLabel(tier: 1 | 2 | 3 | null): string {
  if (tier === 1) return 'Prioridade 1 — Reaproveitamento de Pod Atlas'
  if (tier === 2) return 'Prioridade 2 — Datacenter do Storage compatível'
  if (tier === 3) return 'Prioridade 3 — Outro datacenter (preparo automático)'
  return 'Automática (Prioridades 1 → 2 → 3)'
}

function formatGib(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`
}

function formatSpeed(bytesPerSec: number | null): string {
  if (bytesPerSec == null || bytesPerSec <= 0) return '—'
  const mb = bytesPerSec / (1024 * 1024)
  return `${mb.toFixed(1)} MB/s`
}

function formatEta(seconds: number | null, stalled?: boolean): string {
  if (stalled) return 'Verificando / aguardando…'
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '—'
  const mins = Math.floor(seconds / 60)
  const secs = Math.round(seconds % 60)
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
}

function formatEnvStorageLabel(env: RunpodActiveGpuEnvironment): string {
  const idPart = env.storageId ? ` (${env.storageId})` : ''
  const capPart = env.storageCapacityGb != null ? ` · ${env.storageCapacityGb} GB` : ''
  if (env.storageMode === 'global_volume') {
    return env.storageName
      ? `Volume Global: ${env.storageName}${idPart}`
      : `Volume Global${idPart}`
  }
  if (env.storageMode === 'network_volume' || Boolean(env.storageId)) {
    return env.storageName
      ? `Volume persistente: ${env.storageName}${idPart}${capPart}`
      : `Volume persistente${idPart}${capPart}`
  }
  if (env.storageMode === 'reuse_active_pod') {
    return env.storageName ? `Pod Atlas (${env.storageName}${idPart})` : 'Pod Atlas reutilizado'
  }
  if (env.storageMode === 'ephemeral_other_dc') {
    return `Ambiente temporário${capPart}`
  }
  return 'Aguardando ambiente'
}

function formatAccruedUsd(usd: number | null | undefined): string {
  if (usd == null || !Number.isFinite(usd) || usd < 0) return '—'
  return usd < 0.01 && usd > 0 ? `US$ ${usd.toFixed(4)}` : `US$ ${usd.toFixed(2)}`
}

export interface RunpodGpuSelectionPanelProps {
  mode: 'settings' | 'production' | 'compact'
  runId?: string
  workflowPreset?: LtxPresetRuntimeId
  maxUsdPerHourValue?: string
  onMaxUsdPerHourChange?: (next: string) => void
  strategyValue?: RunpodSelectionStrategy
  onStrategyChange?: (next: RunpodSelectionStrategy) => void
  useNetworkVolumeValue?: boolean
  preferredStorageNameValue?: string
  useGlobalVolumeValue?: boolean
  preferredGlobalVolumeNameValue?: string
  className?: string
}

export function RunpodGpuSelectionPanel({
  mode,
  runId,
  workflowPreset,
  maxUsdPerHourValue,
  onMaxUsdPerHourChange,
  strategyValue,
  onStrategyChange,
  useNetworkVolumeValue,
  preferredStorageNameValue,
  useGlobalVolumeValue,
  preferredGlobalVolumeNameValue,
  className,
}: RunpodGpuSelectionPanelProps) {
  const api = getAtlasApi()
  const [liveState, setLiveState] = useState<RunpodGpuSelectionLiveState | null>(null)
  const [loadingPreview, setLoadingPreview] = useState(false)
  const [expandedDetails, setExpandedDetails] = useState(mode !== 'compact')
  const [compactOpen, setCompactOpen] = useState(false)

  useEffect(() => {
    let active = true
    void api.comfy
      .getRunpodGpuSelectionState()
      .then((state) => {
        if (active) setLiveState(state)
      })
      .catch(() => undefined)
    const unsubscribe = api.comfy.onRunpodGpuSelectionUpdated((next) => {
      if (active) setLiveState(next)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [api])

  const effectiveMaxUsd =
    mode === 'settings' && maxUsdPerHourValue !== undefined
      ? clampRunpodMaxUsdPerHour(Number(maxUsdPerHourValue.replace(',', '.')))
      : liveState?.maxUsdPerHour ?? RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR

  const effectiveStrategy: RunpodSelectionStrategy =
    mode === 'settings' && strategyValue
      ? strategyValue
      : liveState?.strategy ?? DEFAULT_RUNPOD_SELECTION_STRATEGY

  const effectiveUseStorage =
    mode === 'settings' && useNetworkVolumeValue !== undefined
      ? useNetworkVolumeValue
      : liveState?.useNetworkVolume ?? false

  const effectiveStorageName =
    mode === 'settings' && preferredStorageNameValue !== undefined
      ? preferredStorageNameValue.trim() || 'AtlasStudio-LTX23'
      : liveState?.preferredStorageName ?? 'AtlasStudio-LTX23'

  const effectiveUseGlobalVolume =
    mode === 'settings' && useGlobalVolumeValue !== undefined
      ? useGlobalVolumeValue
      : liveState?.useGlobalVolume !== false

  const effectiveGlobalVolumeName =
    mode === 'settings' && preferredGlobalVolumeNameValue !== undefined
      ? preferredGlobalVolumeNameValue.trim() || 'AtlasStudio-LTX23-Global'
      : liveState?.preferredGlobalVolumeName ?? 'AtlasStudio-LTX23-Global'

  const effectivePreset: LtxPresetRuntimeId = workflowPreset ?? liveState?.workflowPreset ?? 'ltx-2.3-hq-a'

  const handlePreview = useCallback(async () => {
    setLoadingPreview(true)
    try {
      const res = await api.comfy.previewRunpodGpuSelection({
        targetPreset: effectivePreset,
        maxUsdPerHour: effectiveMaxUsd,
        strategy: effectiveStrategy,
        useNetworkVolume: effectiveUseStorage,
        preferredStorageName: effectiveStorageName,
        useGlobalVolume: effectiveUseGlobalVolume,
        preferredGlobalVolumeName: effectiveGlobalVolumeName,
      })
      setLiveState(res.liveState)
    } catch {
      /* erro já refletido ou silencioso */
    } finally {
      setLoadingPreview(false)
    }
  }, [
    api,
    effectiveGlobalVolumeName,
    effectiveMaxUsd,
    effectivePreset,
    effectiveStorageName,
    effectiveStrategy,
    effectiveUseGlobalVolume,
    effectiveUseStorage,
  ])

  const summary = deriveRunpodMultiGpuPanelSummary(liveState, mode === 'production' ? runId : null)
  const phase: RunpodPreparationPhase = summary.effectivePhase
  const phaseMeta =
    summary.focusedEnv?.recovering || (!runId && summary.anyRecovering && phase === 'evaluating_catalog')
      ? {
          label: 'Recuperação automática',
          badgeClass: 'border-caution/35 bg-caution/12 text-caution',
          pulse: true,
        }
      : (PHASE_META[phase] ?? PHASE_META.idle)
  const gpu = summary.focusedEnv?.gpuId
    ? {
        gpuId: summary.focusedEnv.gpuId,
        displayName: summary.focusedEnv.gpuDisplayName ?? summary.focusedEnv.gpuId,
        vramGb: summary.focusedEnv.vramGb,
        architecture: summary.focusedEnv.architecture,
        validationStatus: summary.focusedEnv.validationStatus,
        podId: summary.focusedEnv.podId,
        podName: summary.focusedEnv.podName,
      }
    : (liveState?.selectedGpu ?? null)
  const dl = summary.focusedEnv?.downloadProgress ?? liveState?.downloadProgress ?? null
  const isBusyActive =
    (summary.activeEnvironments.length > 0 || liveState?.source === 'active_execution') &&
    phase !== 'idle' &&
    phase !== 'error'

  if (mode === 'compact') {
    const hasMulti = summary.activeEnvironments.length > 0
    return (
      <section
        data-testid="runpod-gpu-selection-compact"
        className={cn(
          'rounded-xl border border-border-soft bg-card px-3.5 py-2.5 shadow-card',
          className,
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => setCompactOpen((prev) => !prev)}
            className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-left text-xs"
          >
            <Cpu className="h-3.5 w-3.5 shrink-0 text-muted" />
            <span className="font-semibold text-text">
              {hasMulti ? `GPUs RunPod (${summary.activeGpuCount} ativa${summary.activeGpuCount === 1 ? '' : 's'})` : 'GPU RunPod'}
            </span>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium',
                phaseMeta.badgeClass,
              )}
            >
              {phaseMeta.pulse ? <span className="h-1.5 w-1.5 rounded-full bg-current" /> : null}
              {phaseMeta.label}
            </span>
            <span className="text-xs text-muted tabular-nums">
              {hasMulti
                ? `Agregado ${summary.hasUnknownHourlyPrice && summary.aggregateHourlyCostUsd <= 0 ? 'tarifa pendente' : `US$ ${summary.aggregateHourlyCostUsd.toFixed(2)}/h`}${summary.aggregateAccruedCostUsd > 0 ? ` · Acumulado ${formatAccruedUsd(summary.aggregateAccruedCostUsd)}` : ''} · ${summary.totalRenderingScenes} renderizando · ${summary.totalQueuedScenes} na fila · teto US$ ${effectiveMaxUsd.toFixed(2)}/h/Pod`
                : gpu
                  ? `${gpu.displayName}${gpu.vramGb ? ` (${gpu.vramGb} GB)` : ''} · ${liveState?.dataCenterId ?? 'auto'} · ${liveState?.realHourlyPriceUsd != null ? `US$ ${liveState.realHourlyPriceUsd.toFixed(2)}/h` : 'preço n/d'}`
                  : `Teto ≤ US$ ${effectiveMaxUsd.toFixed(2)}/h por Pod · ${effectiveUseStorage ? `Storage ${effectiveStorageName}` : effectiveUseGlobalVolume ? `Global Volume ${effectiveGlobalVolumeName}` : 'Disco temporário (≥ 48 GB + FP8)'}`}
            </span>
            {dl && dl.active && summary.activeEnvironments.length <= 1 ? (
              <span className="rounded-md border border-accent/35 bg-accent/12 px-2 py-0.5 text-xs font-medium text-accent tabular-nums">
                Download {dl.percent}% ({formatGib(dl.downloadedBytes)} / {formatGib(dl.totalBytes)})
              </span>
            ) : null}
            <span className="ml-auto text-muted">
              {compactOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </span>
          </button>
          <Button
            variant="secondary"
            className="h-8 shrink-0 px-3 py-0 text-xs"
            disabled={loadingPreview}
            onClick={() => {
              setCompactOpen(true)
              void handlePreview()
            }}
          >
            <RefreshCw className={cn('h-3 w-3', loadingPreview && 'animate-spin')} />
            {loadingPreview ? 'Consultando…' : 'Consultar GPUs'}
          </Button>
        </div>

        {hasMulti && !compactOpen ? (
          <div className="mt-2.5 border-t border-border-soft pt-2.5">
            <ActiveRunpodEnvironmentsList
              summary={summary}
              effectiveMaxUsd={effectiveMaxUsd}
              compact
            />
          </div>
        ) : null}

        {compactOpen ? (
          <div className="mt-3 border-t border-border-soft pt-3">
            <RunpodGpuSelectionBody
              mode="production"
              runId={runId}
              liveState={liveState}
              summary={summary}
              effectiveMaxUsd={effectiveMaxUsd}
              effectiveStrategy={effectiveStrategy}
              effectiveUseStorage={effectiveUseStorage}
              effectiveStorageName={effectiveStorageName}
              effectivePreset={effectivePreset}
              phaseMeta={phaseMeta}
              expandedDetails={expandedDetails}
              onToggleDetails={() => setExpandedDetails((v) => !v)}
            />
          </div>
        ) : null}
      </section>
    )
  }

  return (
    <div
      data-testid={mode === 'settings' ? 'runpod-gpu-selection-settings' : 'runpod-gpu-selection-production'}
      className={cn(
        'space-y-4 border-t border-border-strong pt-3',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-body-lg font-semibold text-text">GPU no RunPod</h3>
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium',
                  phaseMeta.badgeClass,
                )}
              >
                {phaseMeta.pulse ? <span className="h-1.5 w-1.5 rounded-full bg-current" /> : null}
                {phaseMeta.label}
              </span>
              {summary.activeGpuCount > 0 ? (
                <span className="rounded-md bg-elevated px-2 py-0.5 text-xs font-medium text-success tabular-nums">
                  {summary.activeGpuCount} ativa{summary.activeGpuCount === 1 ? '' : 's'} ·{' '}
                  {summary.hasUnknownHourlyPrice && summary.aggregateHourlyCostUsd <= 0
                    ? 'tarifa pendente'
                    : `US$ ${summary.aggregateHourlyCostUsd.toFixed(2)}/h`}
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-muted">
              Cada produção usa a própria GPU, até US$ {RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR.toFixed(2)}/h por Pod. A ordem de escolha é Pod Atlas livre, storage compatível e outro datacenter.
            </p>
          </div>
        </div>
        <Button
          variant="secondary"
          className="h-8 shrink-0 px-3 py-0 text-xs"
          disabled={loadingPreview}
          title="Consulta somente leitura de Pods ativos, Network Volumes e preços reais na API RunPod (não contrata GPU)"
          onClick={() => void handlePreview()}
        >
          <RefreshCw className={cn('h-3 w-3', loadingPreview && 'animate-spin')} />
          {loadingPreview ? 'Consultando…' : 'Consultar GPUs disponíveis'}
        </Button>
      </div>

      {/* Controles editáveis apenas em Configurações > RunPod */}
      {mode === 'settings' && onMaxUsdPerHourChange && onStrategyChange ? (
        <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-text">
              Preço máximo por hora (teto absoluto US$ {RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR.toFixed(2)}/h)
            </span>
            <input
              type="number"
              step="0.01"
              min={RUNPOD_MIN_CONFIGURABLE_USD_PER_HOUR}
              max={RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR}
              data-testid="runpod-max-usd-per-hour-input"
              value={maxUsdPerHourValue ?? String(RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR)}
              onChange={(e) => onMaxUsdPerHourChange(e.target.value)}
              className="h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-xs text-text focus:border-accent"
            />
            <span className="block text-xs text-muted">
              O Atlas revalida o preço real imediatamente antes de contratar e bloqueia qualquer GPU acima deste teto ou sem preço confirmado.
            </span>
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-text">Estratégia de seleção automática</span>
            <select
              data-testid="runpod-selection-strategy-select"
              value={strategyValue ?? DEFAULT_RUNPOD_SELECTION_STRATEGY}
              onChange={(e) => onStrategyChange(e.target.value as RunpodSelectionStrategy)}
              className="h-9 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus:border-accent"
            >
              {RUNPOD_SELECTION_STRATEGIES.map((st) => (
                <option key={st} value={st}>
                  {RUNPOD_SELECTION_STRATEGY_LABELS[st]}
                </option>
              ))}
            </select>
            <span className="block text-xs text-muted">
              Prefere GPUs ≥ 48 GB quando entregam melhor desempenho e custo-benefício real; aprende com métricas medidas pelo Atlas.
            </span>
          </label>
        </div>
      ) : null}

      <RunpodGpuSelectionBody
        mode={mode}
        runId={runId}
        liveState={liveState}
        summary={summary}
        effectiveMaxUsd={effectiveMaxUsd}
        effectiveStrategy={effectiveStrategy}
        effectiveUseStorage={effectiveUseStorage}
        effectiveStorageName={effectiveStorageName}
        effectivePreset={effectivePreset}
        phaseMeta={phaseMeta}
        expandedDetails={expandedDetails || isBusyActive}
        onToggleDetails={() => setExpandedDetails((v) => !v)}
      />
    </div>
  )
}

function ActiveRunpodEnvironmentsList({
  summary,
  effectiveMaxUsd,
  focusRunId,
  compact = false,
}: {
  summary: RunpodMultiGpuPanelSummary
  effectiveMaxUsd: number
  focusRunId?: string
  compact?: boolean
}) {
  if (summary.activeEnvironments.length === 0) return null

  return (
    <div
      data-testid="runpod-active-environments-list"
      className={cn('space-y-2', !compact && 'border-t border-border pt-3')}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 font-semibold text-text">
          <Cpu className="h-3.5 w-3.5 text-muted" />
          GPUs ativas ({summary.activeGpuCount})
        </span>
        <span className="tabular-nums text-xs text-muted">
          Custo horário agregado:{' '}
          <strong className="font-semibold text-text">
            {summary.hasUnknownHourlyPrice && summary.aggregateHourlyCostUsd <= 0
              ? 'Tarifa pendente'
              : `US$ ${summary.aggregateHourlyCostUsd.toFixed(2)}/h`}
          </strong>
          {summary.aggregateAccruedCostUsd > 0 ? (
            <>
              {' '}· Acumulado:{' '}
              <strong className="font-semibold text-text">
                {formatAccruedUsd(summary.aggregateAccruedCostUsd)}
              </strong>
            </>
          ) : null}
          <span className="text-muted-2"> · teto individual ≤ US$ {effectiveMaxUsd.toFixed(2)}/h por Pod</span>
        </span>
      </div>

      <div className="space-y-1.5">
        {summary.activeEnvironments.map((env) => {
          const isCurrentRun = Boolean(focusRunId && env.runId === focusRunId)
          const envPhase = env.recovering && env.preparationPhase === 'error' ? 'evaluating_catalog' : env.preparationPhase
          const envPhaseMeta = env.recovering
            ? {
                label: 'Recuperação automática',
                badgeClass: 'border-caution/35 bg-caution/12 text-caution',
                pulse: true,
              }
            : (PHASE_META[envPhase] ?? PHASE_META.idle)
          const envDl = env.downloadProgress

          return (
            <div
              key={env.runId}
              data-testid={`runpod-env-row-${env.runId}`}
              className={cn(
                'space-y-1.5 border-t border-border py-2.5',
              )}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <span className="truncate font-semibold text-text" title={env.projectName}>
                    {env.projectName}
                  </span>
                  {isCurrentRun ? (
                    <span className="rounded border border-accent/35 bg-accent/12 px-1.5 py-0.5 text-xs font-medium text-accent">
                      Esta produção
                    </span>
                  ) : null}
                  <span
                    className={cn(
                      'inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs font-medium',
                      envPhaseMeta.badgeClass,
                    )}
                  >
                    {envPhaseMeta.pulse ? <span className="h-1.5 w-1.5 rounded-full bg-current" /> : null}
                    {envPhaseMeta.label}
                  </span>
                </div>
                <span className="shrink-0 font-semibold text-text tabular-nums">
                  {env.hourlyPriceUsd != null && env.hourlyPriceUsd > 0
                    ? `US$ ${env.hourlyPriceUsd.toFixed(2)}/h`
                    : 'Preço pendente'}
                  {env.accruedCostUsd != null && env.accruedCostUsd > 0
                    ? ` · Acum. ${formatAccruedUsd(env.accruedCostUsd)}`
                    : ''}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted tabular-nums">
                <span className="font-medium text-text">
                  {env.gpuDisplayName ?? env.gpuId ?? 'Selecionando GPU…'}
                  {env.vramGb != null ? ` (${env.vramGb} GB)` : ''}
                </span>
                <span>DC: {env.dataCenterId ?? 'Auto'}</span>
                <span className={cn(env.storageMode === 'network_volume' || env.storageMode === 'global_volume' || env.storageId ? 'font-medium text-success' : undefined)}>
                  {formatEnvStorageLabel(env)}
                </span>
                {env.storageUsage ? (
                  <span>
                    Disco: {formatGib(env.storageUsage.usedBytes)} / {formatGib(env.storageUsage.totalBytes)} ({env.storageUsage.percentUsed.toFixed(0)}%)
                  </span>
                ) : null}
                {(env.presentModels?.length ?? 0) > 0 || (env.missingModels?.length ?? 0) > 0 ? (
                  <span>
                    Modelos: {env.presentModels?.length ?? 0} presentes · {env.missingModels?.length ?? 0} ausentes
                  </span>
                ) : null}
                <span className="text-success">Renderizando: {env.renderingScenesCount}</span>
                <span>Na fila: {env.queuedScenesCount}</span>
                {env.totalScenesCount > 0 ? (
                  <span className="text-muted">
                    Concluídas: {env.completedScenesCount}/{env.totalScenesCount}
                  </span>
                ) : null}
              </div>

              {env.storageFallbackReason && env.storageMode === 'ephemeral_other_dc' ? (
                <p className="text-xs text-caution">
                  Motivo do ambiente temporário: {env.storageFallbackReason}
                </p>
              ) : null}

              {envDl && envDl.active ? (
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-xs text-accent tabular-nums">
                    <span>
                      Download {envDl.completedFiles}/{envDl.totalFiles} · {formatGib(envDl.downloadedBytes)} / {formatGib(envDl.totalBytes)} ({envDl.percent}%)
                    </span>
                    <span>
                      {formatSpeed(envDl.speedBytesPerSec)} · ETA {formatEta(envDl.etaSeconds, envDl.stalled)}
                    </span>
                  </div>
                  <div className="h-1 w-full overflow-hidden bg-input">
                    <div
                      className="h-full rounded-full bg-accent transition-all duration-300"
                      style={{ width: `${Math.max(0, Math.min(100, envDl.percent))}%` }}
                    />
                  </div>
                </div>
              ) : null}

              {env.recovering || env.preparationPhase === 'waiting_gpu_availability' ? (
                <p className="text-xs text-caution">
                  {env.preparationMessage}
                  {env.waitingRetryAttempt > 0 ? ` (tentativa #${env.waitingRetryAttempt})` : ''}
                </p>
              ) : null}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function RunpodGpuSelectionBody({
  mode,
  runId,
  liveState,
  summary,
  effectiveMaxUsd,
  effectiveStrategy,
  effectiveUseStorage,
  effectiveStorageName,
  effectivePreset,
  phaseMeta,
  expandedDetails,
  onToggleDetails,
}: {
  mode: 'settings' | 'production'
  runId?: string
  liveState: RunpodGpuSelectionLiveState | null
  summary: RunpodMultiGpuPanelSummary
  effectiveMaxUsd: number
  effectiveStrategy: RunpodSelectionStrategy
  effectiveUseStorage: boolean
  effectiveStorageName: string
  effectivePreset: LtxPresetRuntimeId
  phaseMeta: { label: string; badgeClass: string; pulse?: boolean }
  expandedDetails: boolean
  onToggleDetails: () => void
}) {
  const focused = summary.focusedEnv
  const gpu = focused?.gpuId
    ? {
        gpuId: focused.gpuId,
        displayName: focused.gpuDisplayName ?? focused.gpuId,
        vramGb: focused.vramGb,
        architecture: focused.architecture,
        validationStatus: focused.validationStatus,
        podId: focused.podId,
        podName: focused.podName,
      }
    : (liveState?.selectedGpu ?? null)
  const dl = focused?.downloadProgress ?? liveState?.downloadProgress ?? null
  const displayDataCenter = focused?.dataCenterId ?? liveState?.dataCenterId ?? null
  const displayStorageId = focused?.storageId ?? liveState?.storageId ?? null
  const displayStorageName = focused?.storageName ?? liveState?.storageName ?? null
  const displayStorageCapacityGb = focused?.storageCapacityGb ?? liveState?.storageCapacityGb ?? null
  const displayStorageUsage = focused?.storageUsage ?? liveState?.storageUsage ?? null
  const displayStorageFallbackReason = focused?.storageFallbackReason ?? liveState?.storageFallbackReason ?? null
  const displayPresentModels = focused?.presentModels?.length
    ? focused.presentModels
    : (liveState?.presentModels ?? [])
  const displayMissingModels = focused?.missingModels?.length
    ? focused.missingModels
    : (liveState?.missingModels ?? [])
  const displayStorageMode =
    (focused?.storageMode ?? liveState?.storageMode ?? 'none') === 'ephemeral_other_dc' && Boolean(displayStorageId)
      ? 'network_volume'
      : (focused?.storageMode ?? liveState?.storageMode ?? 'none')
  const displayStorageSummary = focused?.storageSummary ?? liveState?.storageSummary ?? null
  const displayPriceUsd = focused?.hourlyPriceUsd ?? liveState?.realHourlyPriceUsd ?? null
  const displayAccruedCostUsd = focused?.accruedCostUsd ?? liveState?.accruedCostUsd ?? null
  const displayPriceConfirmed = focused ? focused.priceConfirmed : Boolean(liveState?.priceConfirmed)
  const displayPrepMessage = focused?.preparationMessage || liveState?.preparationMessage || null
  const minVramGb = getWorkflowMinimumVramGb(effectivePreset)
  const validationMeta = gpu ? validationStatusLabel(gpu.validationStatus) : null

  return (
    <div className="space-y-3">
      {/* Visão consolidada Multi-GPU ativa (todas as produções simultâneas + custo horário agregado) */}
      <ActiveRunpodEnvironmentsList
        summary={summary}
        effectiveMaxUsd={effectiveMaxUsd}
        focusRunId={runId}
      />

      {/* Grade dos campos técnicos e financeiros */}
      <div className="grid gap-x-6 gap-y-5 sm:grid-cols-2 lg:grid-cols-4">
        <div className="border-t border-border pt-2">
          <p className="text-xs font-medium text-muted">Preço máximo / Pod</p>
          <p className="mt-1 text-sm font-semibold text-text tabular-nums">
            US$ {effectiveMaxUsd.toFixed(2)}/h
          </p>
          <p className="mt-0.5 text-xs text-muted">
            Teto individual: US$ {RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR.toFixed(2)}/h
          </p>
        </div>

        <div className="border-t border-border pt-2">
          <p className="text-xs font-medium text-muted">Estratégia automática</p>
          <p className="mt-1 text-sm font-semibold text-text leading-snug">
            {RUNPOD_SELECTION_STRATEGY_LABELS[effectiveStrategy]}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {priorityTierLabel(liveState?.selectionPriorityTier ?? null)}
          </p>
        </div>

        <div className="border-t border-border pt-2">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
            Armazenamento / Volume
          </p>
          <p className="mt-1 truncate text-sm font-semibold text-text" title={displayStorageSummary ?? effectiveStorageName}>
            {displayStorageMode === 'global_volume'
              ? `Volume Global · ${displayStorageName ?? 'AtlasStudio-LTX23-Global'}${displayStorageId ? ` · ${displayStorageId}` : ''}`
              : effectiveUseStorage
                ? `${displayStorageName ?? effectiveStorageName}${displayStorageId ? ` · ${displayStorageId}` : ''}`
                : displayStorageName
                  ? `${displayStorageName}${displayStorageId ? ` · ${displayStorageId}` : ''}`
                  : 'Automático (Global Volume / SSD local)'}
          </p>
          <p className="mt-0.5 text-xs leading-snug text-muted tabular-nums">
            {displayStorageUsage
              ? `Ocupação: ${formatGib(displayStorageUsage.usedBytes)} / ${formatGib(displayStorageUsage.totalBytes)} (${displayStorageUsage.percentUsed.toFixed(0)}% · livre ${formatGib(displayStorageUsage.freeBytes)})`
              : displayStorageSummary ??
                (displayStorageCapacityGb != null
                  ? `Capacidade ${displayStorageCapacityGb} GB · Protegido contra AtlasStudio-LTX25.`
                  : 'Protegido: jamais usa AtlasStudio-LTX25 sem autorização.')}
          </p>
          {displayStorageUsage ? (
            <div className="mt-1.5 h-1 w-full overflow-hidden bg-input">
              <div
                className={cn(
                  'h-full rounded-full transition-all duration-300',
                  displayStorageUsage.percentUsed >= 90 ? 'bg-caution' : 'bg-success',
                )}
                style={{ width: `${Math.max(2, Math.min(100, displayStorageUsage.percentUsed))}%` }}
              />
            </div>
          ) : null}
        </div>

        <div className="border-t border-border pt-2">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
            Estado da preparação
          </p>
          <p className="mt-1 text-sm font-semibold text-text">{phaseMeta.label}</p>
          <p className="mt-0.5 text-xs leading-snug text-muted">
            {displayPrepMessage ?? 'Clique em "Consultar GPUs disponíveis" para verificar o catálogo real.'}
          </p>
        </div>

        <div className="border-t border-border pt-2">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
            GPU selecionada
          </p>
          <p className="mt-1 truncate text-sm font-semibold text-text" title={gpu?.displayName ?? 'Nenhuma selecionada'}>
            {gpu ? gpu.displayName : 'Nenhuma selecionada'}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {validationMeta ? (
              <span className={cn('rounded border px-1.5 py-0.5 text-xs font-medium', validationMeta.cls)}>
                {validationMeta.label}
              </span>
            ) : (
              <span className="text-xs text-muted">Preset {effectivePreset.toUpperCase()}</span>
            )}
          </div>
        </div>

        <div className="border-t border-border pt-2">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
            Datacenter
          </p>
          <p className="mt-1 text-sm font-semibold text-text">
            {displayDataCenter ?? (gpu ? 'Automático RunPod' : '—')}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            {displayStorageMode === 'reuse_active_pod'
              ? 'Pod Atlas já ativo'
              : displayStorageMode === 'network_volume'
                ? 'Datacenter do storage'
                : displayStorageMode === 'global_volume'
                  ? 'Qualquer datacenter (Volume Global)'
                  : displayStorageMode === 'ephemeral_other_dc'
                    ? 'Outro datacenter (disco temporário)'
                    : 'Sem restrição fixa de datacenter'}
          </p>
        </div>

        <div className="border-t border-border pt-2">
          <p className="text-xs font-medium text-muted">VRAM</p>
          <p className="mt-1 text-sm font-semibold text-text tabular-nums">
            {gpu?.vramGb != null ? `${gpu.vramGb} GB` : '—'}
          </p>
          <p className="mt-0.5 text-xs text-muted">
            Mínimo exigido ({effectivePreset === 'ltx-2.3' ? 'Original' : 'HQ-A'}): {minVramGb} GB
          </p>
        </div>

        <div className="border-t border-border pt-2">
          <p className="text-xs font-medium text-muted">Tarifa real e acumulado</p>
          <p className="mt-1 text-sm font-semibold text-text tabular-nums">
            {displayPriceUsd != null && displayPriceUsd > 0
              ? `US$ ${displayPriceUsd.toFixed(2)}/h`
              : 'Não confirmado'}
          </p>
          <p className="mt-0.5 text-xs text-muted tabular-nums">
            {displayAccruedCostUsd != null && displayAccruedCostUsd > 0
              ? `Acumulado sessão: ${formatAccruedUsd(displayAccruedCostUsd)}`
              : displayPriceConfirmed
                ? 'Confirmado via API RunPod'
                : 'Nunca contrata sem confirmação'}
          </p>
        </div>
      </div>

      {effectiveUseStorage && displayStorageFallbackReason && displayStorageMode === 'ephemeral_other_dc' ? (
        <div className="border-t border-border pt-2 text-body-sm text-caution">
          <strong className="font-semibold">Volume persistente indisponível nesta sessão:</strong>{' '}
          {displayStorageFallbackReason}
        </div>
      ) : null}

      {/* Motivo da escolha */}
      <div className="space-y-1.5 border-t border-border pt-2">
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs font-semibold text-text">Motivo da escolha</p>
          {(liveState?.selectionReasons?.length || liveState?.discardedHighlights?.length) ? (
            <button
              type="button"
              onClick={onToggleDetails}
              className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
            >
              {expandedDetails ? 'Ocultar critérios' : 'Ver critérios e descartes'}
              {expandedDetails ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </button>
          ) : null}
        </div>
        <p className="text-xs leading-relaxed text-muted">
          {liveState?.selectionReason ??
            'Nenhuma GPU avaliada ainda. O Atlas escolherá automaticamente seguindo Prioridade 1 (reaproveitamento), Prioridade 2 (storage compatível) e Prioridade 3 (outro datacenter).'}
        </p>

        {expandedDetails && liveState ? (
          <div className="space-y-2 border-t border-border-soft pt-2 text-xs">
            {liveState.selectionReasons.length > 0 ? (
              <ul className="list-disc space-y-0.5 pl-4 text-muted">
                {liveState.selectionReasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            ) : null}

            {liveState.estimatedSessionCost ? (
              <p className="text-xs text-muted">
                Custo estimado da sessão: preparo/download US$ {liveState.estimatedSessionCost.prepAndDownloadUsd.toFixed(2)}
                {liveState.estimatedSessionCost.renderUsd != null
                  ? ` + render US$ ${liveState.estimatedSessionCost.renderUsd.toFixed(2)}`
                  : ''}
                {liveState.estimatedSessionCost.storageUsd > 0
                  ? ` + storage US$ ${liveState.estimatedSessionCost.storageUsd.toFixed(2)}`
                  : ''}
                {liveState.estimatedSessionCost.totalUsd != null
                  ? ` ≈ Total US$ ${liveState.estimatedSessionCost.totalUsd.toFixed(2)}`
                  : ''}{' '}
                ({liveState.estimatedSessionCost.basis === 'atlas_real_history'
                  ? 'baseado no histórico real do Atlas'
                  : 'estimativa conservadora — sem benchmark inventado'}).
              </p>
            ) : null}

            {liveState.discardedHighlights.length > 0 ? (
              <div>
                <p className="text-xs font-medium text-muted">
                  Candidatos descartados ({liveState.discardedCandidatesCount} · elegíveis: {liveState.eligibleCandidatesCount}):
                </p>
                <ul className="mt-0.5 space-y-0.5 text-xs text-muted">
                  {liveState.discardedHighlights.map((line, i) => (
                    <li key={i} className="truncate" title={line}>
                      • {line}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Progresso real dos downloads e inventário de modelos */}
      <div className="space-y-2 border-t border-border pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-text">
            Modelos LTX-2.3 e downloads
          </span>
          {dl ? (
            <span className="tabular-nums text-xs text-muted">
              {dl.completedFiles}/{dl.totalFiles} prontos ({dl.reusedFiles} reutilizado(s)) · {formatGib(dl.downloadedBytes)} / {formatGib(dl.totalBytes)} ({dl.percent}%)
              {dl.active ? ` · ${formatSpeed(dl.speedBytesPerSec)} · ETA ${formatEta(dl.etaSeconds, dl.stalled)}` : ''}
            </span>
          ) : (
            <span className="text-xs text-muted">
              {displayPresentModels.length > 0 || displayMissingModels.length > 0
                ? `${displayPresentModels.length} existente(s) · ${displayMissingModels.length} ausente(s)`
                : displayStorageMode === 'global_volume'
                  ? 'Modelos em cache no Global Volume (/workspace-global/models) copiados 1× para o SSD NVMe local.'
                  : displayStorageMode === 'network_volume'
                    ? 'Modelos reutilizados do Network Volume (verificados antes de renderizar).'
                    : 'Nenhum download em andamento no momento.'}
            </span>
          )}
        </div>

        {(displayPresentModels.length > 0 || displayMissingModels.length > 0) && !dl ? (
          <div className="grid gap-2 text-xs sm:grid-cols-2">
            <div>
              <p className="font-semibold text-success">Existentes ({displayPresentModels.length})</p>
              <p className="mt-0.5 break-all text-muted">
                {displayPresentModels.length > 0 ? displayPresentModels.join(', ') : 'Nenhum'}
              </p>
            </div>
            <div>
              <p className="font-semibold text-caution">Ausentes ({displayMissingModels.length})</p>
              <p className="mt-0.5 break-all text-muted">
                {displayMissingModels.length > 0 ? displayMissingModels.join(', ') : 'Nenhum (100% prontos)'}
              </p>
            </div>
          </div>
        ) : null}

        {dl ? (
          <>
            <div className="h-1 w-full overflow-hidden bg-input">
              <div
                className="h-full rounded-full bg-accent transition-all duration-300"
                style={{ width: `${Math.max(0, Math.min(100, dl.percent))}%` }}
              />
            </div>
            {dl.files.length > 0 ? (
              <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {dl.files.map((f) => (
                  <div
                    key={f.id}
                    className="flex items-center justify-between gap-2 border-b border-border py-1.5 text-xs"
                  >
                    <span className="truncate text-text" title={f.filename}>
                      {f.filename}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 font-semibold tabular-nums',
                        f.status === 'reused' || f.status === 'verified'
                          ? 'text-success'
                          : f.status === 'downloading' || f.status === 'verifying'
                            ? 'text-accent'
                            : f.status === 'failed'
                              ? 'text-danger'
                              : 'text-muted',
                      )}
                    >
                      {f.status === 'reused'
                        ? 'Reutilizado'
                        : f.status === 'verified'
                          ? 'Verificado'
                          : f.status === 'verifying'
                            ? 'Verificando…'
                            : f.status === 'failed'
                              ? 'Falhou'
                              : `${f.percent}%`}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        ) : null}
      </div>

      {(focused?.waitingRetryAttempt ?? liveState?.waitingRetryAttempt ?? 0) > 0 &&
      summary.effectivePhase === 'waiting_gpu_availability' ? (
        <p className="text-xs text-caution">
          Espera automática ativa (tentativa #{focused?.waitingRetryAttempt ?? liveState?.waitingRetryAttempt})
          {(focused?.nextRetryAtIso ?? liveState?.nextRetryAtIso)
            ? ` · próxima consulta prevista às ${new Date((focused?.nextRetryAtIso ?? liveState?.nextRetryAtIso)!).toLocaleTimeString()}`
            : ''}.
        </p>
      ) : null}

      {focused?.recovering ? (
        <p className="text-xs text-caution">
          Recuperação automática em andamento — nenhuma intervenção manual necessária: {focused.preparationMessage}
        </p>
      ) : null}

      {summary.shouldShowErrorAlert && summary.effectiveError ? (
        <p className="text-xs text-danger" role="alert">
          {summary.effectiveError}
        </p>
      ) : null}

      {mode === 'production' && (focused?.projectName ?? liveState?.activeProjectName) ? (
        <p className="text-xs text-muted">
          Sessão vinculada à produção:{' '}
          <span className="font-medium text-text">{focused?.projectName ?? liveState?.activeProjectName}</span>
          {focused?.podId ? <span className="ml-1.5 font-mono text-muted">({focused.podId})</span> : null}
        </p>
      ) : null}
    </div>
  )
}
