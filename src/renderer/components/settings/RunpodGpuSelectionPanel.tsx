import { useCallback, useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  Globe,
  HardDrive,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import type { LtxPresetRuntimeId } from '@shared/aiStudio/ltx23Provisioning'
import {
  DEFAULT_RUNPOD_SELECTION_STRATEGY,
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  RUNPOD_MIN_CONFIGURABLE_USD_PER_HOUR,
  RUNPOD_SELECTION_STRATEGIES,
  RUNPOD_SELECTION_STRATEGY_LABELS,
  clampRunpodMaxUsdPerHour,
  type GpuValidationStatus,
  type RunpodGpuSelectionLiveState,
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
    badgeClass: 'border-border bg-bg/50 text-muted',
  },
  evaluating_catalog: {
    label: 'Consultando catálogo RunPod',
    badgeClass: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
    pulse: true,
  },
  waiting_gpu_availability: {
    label: 'Aguardando GPU elegível',
    badgeClass: 'border-amber-500/40 bg-amber-500/15 text-amber-300',
    pulse: true,
  },
  revalidating_price: {
    label: 'Revalidando preço em tempo real',
    badgeClass: 'border-sky-500/40 bg-sky-500/15 text-sky-300',
    pulse: true,
  },
  provisioning_pod: {
    label: 'Provisionando Pod RunPod',
    badgeClass: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300',
    pulse: true,
  },
  validating_environment: {
    label: 'Validando CUDA, drivers e ComfyUI',
    badgeClass: 'border-indigo-500/40 bg-indigo-500/15 text-indigo-300',
    pulse: true,
  },
  installing_dependencies: {
    label: 'Instalando dependências ausentes',
    badgeClass: 'border-violet-500/40 bg-violet-500/15 text-violet-300',
    pulse: true,
  },
  downloading_models: {
    label: 'Baixando modelos verificados',
    badgeClass: 'border-cyan-500/40 bg-cyan-500/15 text-cyan-300',
    pulse: true,
  },
  ready: {
    label: 'Ambiente pronto',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
  },
  rendering: {
    label: 'Renderizando no ComfyUI',
    badgeClass: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300',
    pulse: true,
  },
  error: {
    label: 'Atenção necessária',
    badgeClass: 'border-rose-500/40 bg-rose-500/15 text-rose-300',
  },
}

function validationStatusLabel(status: GpuValidationStatus): { label: string; cls: string } {
  switch (status) {
    case 'validated':
      return { label: 'Validada pelo Atlas', cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300' }
    case 'unvalidated':
      return { label: 'Validação técnica pendente', cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300' }
    case 'degraded':
      return { label: 'Desempenho degradado', cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300' }
    case 'rejected_incompatible':
      return { label: 'Incompatível', cls: 'border-rose-500/40 bg-rose-500/15 text-rose-300' }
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

function formatEta(seconds: number | null): string {
  if (seconds == null || !Number.isFinite(seconds) || seconds <= 0) return '—'
  const mins = Math.floor(seconds / 60)
  const secs = Math.round(seconds % 60)
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`
}

export interface RunpodGpuSelectionPanelProps {
  mode: 'settings' | 'production' | 'compact'
  workflowPreset?: LtxPresetRuntimeId
  maxUsdPerHourValue?: string
  onMaxUsdPerHourChange?: (next: string) => void
  strategyValue?: RunpodSelectionStrategy
  onStrategyChange?: (next: RunpodSelectionStrategy) => void
  useNetworkVolumeValue?: boolean
  preferredStorageNameValue?: string
  className?: string
}

export function RunpodGpuSelectionPanel({
  mode,
  workflowPreset,
  maxUsdPerHourValue,
  onMaxUsdPerHourChange,
  strategyValue,
  onStrategyChange,
  useNetworkVolumeValue,
  preferredStorageNameValue,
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
      : liveState?.useNetworkVolume ?? true

  const effectiveStorageName =
    mode === 'settings' && preferredStorageNameValue !== undefined
      ? preferredStorageNameValue.trim() || 'AtlasStudio-LTX23'
      : liveState?.preferredStorageName ?? 'AtlasStudio-LTX23'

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
      })
      setLiveState(res.liveState)
    } catch {
      /* erro já refletido ou silencioso */
    } finally {
      setLoadingPreview(false)
    }
  }, [api, effectiveMaxUsd, effectivePreset, effectiveStorageName, effectiveStrategy, effectiveUseStorage])

  const phase: RunpodPreparationPhase = liveState?.preparationPhase ?? 'idle'
  const phaseMeta = PHASE_META[phase] ?? PHASE_META.idle
  const gpu = liveState?.selectedGpu ?? null
  const dl = liveState?.downloadProgress ?? null
  const isBusyActive = liveState?.source === 'active_execution' && phase !== 'idle' && phase !== 'error'

  if (mode === 'compact') {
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
            <Cpu className="h-3.5 w-3.5 shrink-0 text-accent" />
            <span className="font-semibold text-text">GPU RunPod</span>
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                phaseMeta.badgeClass,
              )}
            >
              {phaseMeta.pulse ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" /> : null}
              {phaseMeta.label}
            </span>
            <span className="text-[11px] text-muted">
              {gpu
                ? `${gpu.displayName}${gpu.vramGb ? ` (${gpu.vramGb} GB)` : ''} · ${liveState?.dataCenterId ?? 'auto'} · ${liveState?.realHourlyPriceUsd != null ? `US$ ${liveState.realHourlyPriceUsd.toFixed(2)}/h` : 'preço n/d'}`
                : `Teto ≤ US$ ${effectiveMaxUsd.toFixed(2)}/h · Storage ${effectiveStorageName}`}
            </span>
            {dl && dl.active ? (
              <span className="rounded-full border border-cyan-500/40 bg-cyan-500/15 px-2 py-0.5 text-[10px] font-semibold text-cyan-300 tabular-nums">
                Download {dl.percent}% ({formatGib(dl.downloadedBytes)} / {formatGib(dl.totalBytes)})
              </span>
            ) : null}
            <span className="ml-auto text-muted">
              {compactOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            </span>
          </button>
          <Button
            variant="secondary"
            className="h-7 shrink-0 px-2.5 py-0 text-[11px]"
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

        {compactOpen ? (
          <div className="mt-3 border-t border-border-soft pt-3">
            <RunpodGpuSelectionBody
              mode="production"
              liveState={liveState}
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
        'rounded-xl border border-border bg-bg/35 p-3.5 space-y-3',
        mode === 'production' && 'border-border-soft bg-card p-4 shadow-card',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-soft bg-elevated text-accent">
            <Sparkles className="h-3.5 w-3.5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-semibold text-text">
                Seleção Inteligente de GPU RunPod (sem lista fixa)
              </p>
              <span
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold',
                  phaseMeta.badgeClass,
                )}
              >
                {phaseMeta.pulse ? <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" /> : null}
                {phaseMeta.label}
              </span>
            </div>
            <p className="text-[11px] text-muted-2">
              Prioridades automáticas: 1) Pod Atlas ativo · 2) Datacenter do Storage compatível · 3) Melhor GPU em outro datacenter (≤ US$ {RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR.toFixed(2)}/h).
            </p>
          </div>
        </div>
        <Button
          variant="secondary"
          className="h-7 shrink-0 px-2.5 py-0 text-[11px]"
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
        <div className="grid gap-3 sm:grid-cols-2 rounded-lg border border-border/70 bg-bg/40 p-3">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-text">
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
              className="h-9 w-full rounded-lg border border-border bg-input px-3 text-xs text-text focus:border-accent"
            />
            <span className="block text-[10px] text-muted-2">
              O Atlas revalida o preço real imediatamente antes de contratar e bloqueia qualquer GPU acima deste teto ou sem preço confirmado.
            </span>
          </label>
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-text">Estratégia de seleção automática</span>
            <select
              data-testid="runpod-selection-strategy-select"
              value={strategyValue ?? DEFAULT_RUNPOD_SELECTION_STRATEGY}
              onChange={(e) => onStrategyChange(e.target.value as RunpodSelectionStrategy)}
              className="h-9 w-full rounded-lg border border-border bg-input px-2.5 text-xs text-text focus:border-accent"
            >
              {RUNPOD_SELECTION_STRATEGIES.map((st) => (
                <option key={st} value={st}>
                  {RUNPOD_SELECTION_STRATEGY_LABELS[st]}
                </option>
              ))}
            </select>
            <span className="block text-[10px] text-muted-2">
              Prefere GPUs ≥ 48 GB quando entregam melhor desempenho e custo-benefício real; aprende com métricas medidas pelo Atlas.
            </span>
          </label>
        </div>
      ) : null}

      <RunpodGpuSelectionBody
        mode={mode}
        liveState={liveState}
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

function RunpodGpuSelectionBody({
  mode,
  liveState,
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
  liveState: RunpodGpuSelectionLiveState | null
  effectiveMaxUsd: number
  effectiveStrategy: RunpodSelectionStrategy
  effectiveUseStorage: boolean
  effectiveStorageName: string
  effectivePreset: LtxPresetRuntimeId
  phaseMeta: { label: string; badgeClass: string; pulse?: boolean }
  expandedDetails: boolean
  onToggleDetails: () => void
}) {
  const gpu = liveState?.selectedGpu ?? null
  const dl = liveState?.downloadProgress ?? null
  const minVramGb = effectivePreset === 'ltx-2.3' ? 24 : 32
  const validationMeta = gpu ? validationStatusLabel(gpu.validationStatus) : null

  return (
    <div className="space-y-3">
      {/* Grade dos 10 campos obrigatórios */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-border/70 bg-bg/40 p-2.5">
          <p className="text-[10px] font-medium uppercase tracking-wide text-muted">Preço máximo / hora</p>
          <p className="mt-1 text-xs font-semibold text-text tabular-nums">
            US$ {effectiveMaxUsd.toFixed(2)}/h
          </p>
          <p className="mt-0.5 text-[10px] text-muted-2">
            Teto absoluto: US$ {RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR.toFixed(2)}/h
          </p>
        </div>

        <div className="rounded-lg border border-border/70 bg-bg/40 p-2.5">
          <p className="text-[10px] font-medium uppercase tracking-wide text-muted">Estratégia automática</p>
          <p className="mt-1 text-xs font-semibold text-text leading-snug">
            {RUNPOD_SELECTION_STRATEGY_LABELS[effectiveStrategy]}
          </p>
          <p className="mt-0.5 text-[10px] text-muted-2">
            {priorityTierLabel(liveState?.selectionPriorityTier ?? null)}
          </p>
        </div>

        <div className="rounded-lg border border-border/70 bg-bg/40 p-2.5">
          <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted">
            <HardDrive className="h-3 w-3" />
            Storage preferencial
          </p>
          <p className="mt-1 text-xs font-semibold text-text truncate" title={liveState?.storageSummary ?? effectiveStorageName}>
            {effectiveUseStorage ? effectiveStorageName : 'Desativado (disco temporário)'}
          </p>
          <p className="mt-0.5 text-[10px] text-muted-2 leading-snug">
            {liveState?.storageSummary ?? 'Protegido: jamais usa AtlasStudio-LTX25 sem autorização.'}
          </p>
        </div>

        <div className="rounded-lg border border-border/70 bg-bg/40 p-2.5">
          <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted">
            <ShieldCheck className="h-3 w-3" />
            Estado da preparação
          </p>
          <p className="mt-1 text-xs font-semibold text-text">{phaseMeta.label}</p>
          <p className="mt-0.5 text-[10px] text-muted-2 leading-snug">
            {liveState?.preparationMessage ?? 'Clique em "Consultar GPUs disponíveis" para verificar o catálogo real.'}
          </p>
        </div>

        <div className="rounded-lg border border-border/70 bg-bg/40 p-2.5">
          <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted">
            <Cpu className="h-3 w-3" />
            GPU selecionada
          </p>
          <p className="mt-1 text-xs font-semibold text-text truncate" title={gpu?.displayName ?? 'Nenhuma selecionada'}>
            {gpu ? gpu.displayName : 'Nenhuma selecionada'}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {validationMeta ? (
              <span className={cn('rounded-full border px-1.5 py-0.5 text-[9px] font-semibold', validationMeta.cls)}>
                {validationMeta.label}
              </span>
            ) : (
              <span className="text-[10px] text-muted-2">Preset {effectivePreset.toUpperCase()}</span>
            )}
          </div>
        </div>

        <div className="rounded-lg border border-border/70 bg-bg/40 p-2.5">
          <p className="flex items-center gap-1 text-[10px] font-medium uppercase tracking-wide text-muted">
            <Globe className="h-3 w-3" />
            Datacenter
          </p>
          <p className="mt-1 text-xs font-semibold text-text">
            {liveState?.dataCenterId ?? (gpu ? 'Automático RunPod' : '—')}
          </p>
          <p className="mt-0.5 text-[10px] text-muted-2">
            {liveState?.storageMode === 'reuse_active_pod'
              ? 'Pod Atlas já ativo'
              : liveState?.storageMode === 'network_volume'
                ? 'Datacenter do storage'
                : liveState?.storageMode === 'ephemeral_other_dc'
                  ? 'Outro datacenter (disco temporário)'
                  : 'Sem restrição fixa de datacenter'}
          </p>
        </div>

        <div className="rounded-lg border border-border/70 bg-bg/40 p-2.5">
          <p className="text-[10px] font-medium uppercase tracking-wide text-muted">VRAM</p>
          <p className="mt-1 text-xs font-semibold text-text tabular-nums">
            {gpu?.vramGb != null ? `${gpu.vramGb} GB` : '—'}
          </p>
          <p className="mt-0.5 text-[10px] text-muted-2">
            Mínimo exigido ({effectivePreset === 'ltx-2.3' ? 'Original' : 'HQ-A'}): {minVramGb} GB
          </p>
        </div>

        <div className="rounded-lg border border-border/70 bg-bg/40 p-2.5">
          <p className="text-[10px] font-medium uppercase tracking-wide text-muted">Preço real / hora</p>
          <p className="mt-1 text-xs font-semibold text-text tabular-nums">
            {liveState?.realHourlyPriceUsd != null
              ? `US$ ${liveState.realHourlyPriceUsd.toFixed(2)}/h`
              : 'Não confirmado'}
          </p>
          <p className="mt-0.5 text-[10px] text-muted-2">
            {liveState?.priceConfirmed
              ? 'Confirmado via API RunPod'
              : 'Nunca contrata sem confirmação'}
          </p>
        </div>
      </div>

      {/* Motivo da escolha */}
      <div className="rounded-lg border border-border/70 bg-bg/35 p-2.5 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold text-text">Motivo da escolha</p>
          {(liveState?.selectionReasons?.length || liveState?.discardedHighlights?.length) ? (
            <button
              type="button"
              onClick={onToggleDetails}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-accent hover:underline"
            >
              {expandedDetails ? 'Ocultar critérios' : 'Ver critérios e descartes'}
              {expandedDetails ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
          ) : null}
        </div>
        <p className="text-[11px] leading-relaxed text-muted">
          {liveState?.selectionReason ??
            'Nenhuma GPU avaliada ainda. O Atlas escolherá automaticamente seguindo Prioridade 1 (reaproveitamento), Prioridade 2 (storage compatível) e Prioridade 3 (outro datacenter).'}
        </p>

        {expandedDetails && liveState ? (
          <div className="space-y-2 border-t border-border/50 pt-2 text-[11px]">
            {liveState.selectionReasons.length > 0 ? (
              <ul className="list-disc space-y-0.5 pl-4 text-muted-2">
                {liveState.selectionReasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            ) : null}

            {liveState.estimatedSessionCost ? (
              <p className="text-[10px] text-muted-2">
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
                <p className="text-[10px] font-semibold text-muted">
                  Candidatos descartados ({liveState.discardedCandidatesCount} · elegíveis: {liveState.eligibleCandidatesCount}):
                </p>
                <ul className="mt-0.5 space-y-0.5 text-[10px] text-muted-2">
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

      {/* Progresso real dos downloads de modelos */}
      <div className="rounded-lg border border-border/70 bg-bg/35 p-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1.5 font-semibold text-text">
            <Download className="h-3.5 w-3.5 text-accent" />
            Progresso dos downloads
          </span>
          {dl ? (
            <span className="tabular-nums text-[11px] text-muted">
              {dl.completedFiles}/{dl.totalFiles} arquivo(s) · {formatGib(dl.downloadedBytes)} / {formatGib(dl.totalBytes)} ({dl.percent}%)
              {dl.active ? ` · ${formatSpeed(dl.speedBytesPerSec)} · ETA ${formatEta(dl.etaSeconds)}` : ''}
            </span>
          ) : (
            <span className="text-[11px] text-muted-2">
              {liveState?.storageMode === 'network_volume'
                ? 'Modelos reutilizados do Network Volume (verificados antes de renderizar).'
                : 'Nenhum download em andamento no momento.'}
            </span>
          )}
        </div>

        {dl ? (
          <>
            <div className="h-2 w-full overflow-hidden rounded-full bg-bg/80">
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
                    className="flex items-center justify-between gap-2 rounded border border-border/60 bg-bg/40 px-2 py-1 text-[10px]"
                  >
                    <span className="truncate text-text" title={f.filename}>
                      {f.filename}
                    </span>
                    <span
                      className={cn(
                        'shrink-0 font-semibold tabular-nums',
                        f.status === 'reused' || f.status === 'verified'
                          ? 'text-emerald-300'
                          : f.status === 'downloading' || f.status === 'verifying'
                            ? 'text-cyan-300'
                            : f.status === 'failed'
                              ? 'text-rose-300'
                              : 'text-muted-2',
                      )}
                    >
                      {f.status === 'reused'
                        ? 'Reutilizado'
                        : f.status === 'verified'
                          ? 'Verificado'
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

      {liveState?.waitingRetryAttempt && liveState.waitingRetryAttempt > 0 && liveState.preparationPhase === 'waiting_gpu_availability' ? (
        <p className="text-[11px] text-amber-300">
          Espera automática ativa (tentativa #{liveState.waitingRetryAttempt})
          {liveState.nextRetryAtIso ? ` · próxima consulta prevista às ${new Date(liveState.nextRetryAtIso).toLocaleTimeString()}` : ''}.
        </p>
      ) : null}

      {liveState?.error ? (
        <p className="text-[11px] text-rose-300" role="alert">
          {liveState.error}
        </p>
      ) : null}

      {mode === 'production' && liveState?.activeProjectName ? (
        <p className="text-[10px] text-muted-2">
          Sessão vinculada à produção: <span className="font-medium text-text">{liveState.activeProjectName}</span>
        </p>
      ) : null}
    </div>
  )
}
