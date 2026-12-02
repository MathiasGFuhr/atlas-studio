import { Cpu, HardDrive, RefreshCw, Sparkles, Wallet } from 'lucide-react'
import type {
  AiStudioIpcProvidersHealth,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import {
  resolveRunBrollModel,
  resolveRunReferenceImageModel,
  resolveRunSceneImageModel,
} from '@shared/aiStudio/types'
import { useFlowAccountCapabilities } from '../../../lib/flowAccountCapabilitiesStore'
import {
  StudioButton,
  StudioCollapsible,
  StudioMetricTile,
  StudioPanel,
  StudioStatusBadge,
} from './studioDesign'
import { formatDurationHuman, formatLtxPresetFullLabel, formatLtxPresetShortLabel, formatUsd } from './studioDomain'

export function StudioResourceMonitor({
  snapshot,
  providersHealth,
  compact = false,
  onRefreshProviders,
  refreshingProviders = false,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  providersHealth?: AiStudioIpcProvidersHealth | null
  compact?: boolean
  onRefreshProviders?: () => void
  refreshingProviders?: boolean
}) {
  const { capabilities, loading: loadingFlow, refresh: refreshFlow } = useFlowAccountCapabilities({
    autoLoad: true,
    selectedImageModelId: snapshot.run.imageModel,
  })

  const consumption = snapshot.consumptionSummary
  const estimates = snapshot.storyboardEstimates
  const reconciliation = snapshot.generationCounters

  const balanceCredits =
    capabilities?.flowBalanceCredits ?? consumption?.flowBalanceCredits ?? null
  const creditsConfirmedAtlas =
    consumption?.flowCreditsConfirmedAtlas ?? consumption?.flowCreditsConsumed ?? 0
  const creditsEstimatedAtlas = consumption?.flowCreditsEstimatedAtlas ?? 0
  const unattributedBalanceDelta = consumption?.flowUnattributedBalanceDelta ?? 0
  const creditsReserved = consumption?.flowCreditsReserved ?? 0
  const imagesCount = consumption?.imagesGeneratedCount ?? 0
  const videosCount = consumption?.videosGeneratedCount ?? 0
  const regenCount = consumption?.regenerationsCount ?? 0
  const gpuSeconds = consumption?.gpuSecondsTotal ?? 0
  const runpodUsd = consumption?.runpodUsdConsumed ?? 0
  const runpodReserved = consumption?.runpodUsdReserved ?? 0

  const refImageModelLabel = resolveRunReferenceImageModel(snapshot.run, 'Padrão da conta')
  const sceneImageModelLabel = resolveRunSceneImageModel(snapshot.run, 'Padrão da conta')
  const videoModelLabel = resolveRunBrollModel(snapshot.run, 'Automático (Veo)')

  const activePod = providersHealth?.runpodComfy.pod
  const latestLease = snapshot.watchdogLeases[0]
  const gpuLabel = activePod?.gpuType || latestLease?.podName || 'Sem GPU ativa no momento'

  const existingVolume =
    providersHealth?.runpodComfy.ltx25VolumePlan?.existingAtlasVolume ??
    providersHealth?.runpodComfy.ltx25VolumePlan?.existingNetworkVolumes?.[0] ??
    null

  const freeModalities = capabilities?.benefits.freeModalities ?? []

  return (
    <StudioPanel
      title={
        <span className="inline-flex items-center gap-2">
          <Wallet className="h-4 w-4 text-accent" />
          Monitoramento de custos e recursos
        </span>
      }
      subtitle="Consumo real apurado, previsão de cenas restantes e infraestrutura conectada."
      actions={
        <div className="flex items-center gap-2">
          <StudioButton
            variant="subtle"
            size="xs"
            loading={loadingFlow || refreshingProviders}
            onClick={() => {
              void refreshFlow({ forceRefresh: true })
              onRefreshProviders?.()
            }}
          >
            <RefreshCw className="h-3 w-3" />
            Atualizar saldos
          </StudioButton>
        </div>
      }
    >
      {/* Métricas principais */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
        <StudioMetricTile
          label="Saldo da conta Flow"
          value={balanceCredits != null ? `${balanceCredits} créd.` : '—'}
          hint={
            capabilities?.connected && capabilities.authenticated
              ? `${capabilities.planName ? `${capabilities.planName} · ` : ''}${capabilities.accountLabel} · informativo`
              : 'Conecte o Google Flow para ver o saldo'
          }
          tone={balanceCredits != null ? 'active' : 'neutral'}
        />
        <StudioMetricTile
          label="Créditos usados (confirmados)"
          value={`${creditsConfirmedAtlas} créd.`}
          hint={
            creditsEstimatedAtlas > 0
              ? `+ ~${creditsEstimatedAtlas} estimados`
              : creditsReserved > 0
                ? `+ ${creditsReserved} em andamento`
                : 'Atribuído ao Atlas'
          }
          tone="neutral"
        />
        <StudioMetricTile
          label="Mídias geradas"
          value={`${imagesCount} img · ${videosCount} víd`}
          hint={regenCount > 0 ? `${regenCount} regenerações` : 'Sem regenerações'}
        />
        <StudioMetricTile
          label="Custo de GPU (efetivo)"
          value={formatUsd(runpodUsd)}
          hint={
            runpodReserved > 0
              ? `+ ${formatUsd(runpodReserved)} em reserva`
              : `ComfyUI ${formatLtxPresetShortLabel(snapshot.run.lipsyncWorkflowPreset)}`
          }
          tone="neutral"
        />
        <StudioMetricTile
          label="Tempo de GPU"
          value={gpuSeconds > 0 ? formatDurationHuman(gpuSeconds) : '0s'}
          hint={gpuLabel}
        />
        <StudioMetricTile
          label="Previsão restante"
          value={
            estimates
              ? estimates.allFlowConfirmedFree
                ? '0 créd. (gratuito)'
                : estimates.totalEstimatedFlowCredits != null
                  ? `${estimates.totalEstimatedFlowCredits} créd.`
                  : 'Sem estimativa ainda'
              : 'Sem storyboard'
          }
          hint={
            estimates
              ? estimates.hasUnknownFlowCost && estimates.totalEstimatedFlowCredits == null
                ? `O Flow ainda não informou o preço de alguns modelos · ~${Math.round(estimates.estimatedGpuMinutes)} min GPU`
                : `~${Math.round(estimates.estimatedGpuMinutes)} min GPU previstos`
              : 'Planeje cenas para estimar'
          }
          tone={estimates?.allFlowConfirmedFree ? 'success' : 'neutral'}
        />
      </div>

      {/* Modelos ativos, modalidades gratuitas e infraestrutura */}
      {!compact ? (
        <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
          <div className="rounded-lg border border-border-soft bg-elevated/40 p-3">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-text">
              <span className="inline-flex items-center gap-1.5">
                <Sparkles className="h-3.5 w-3.5 text-accent" />
                Modelos Google Flow
              </span>
              {capabilities?.benefits.lowerPriorityAvailable ? (
                <StudioStatusBadge compact label="Lower Priority" tone="success" />
              ) : null}
            </div>
            <dl className="mt-2 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Referências:</dt>
                <dd className="truncate font-medium text-text">{refImageModelLabel}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Imagens das cenas:</dt>
                <dd className="truncate font-medium text-text">{sceneImageModelLabel}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Vídeo B-roll:</dt>
                <dd className="truncate font-medium text-text">{videoModelLabel}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Modalidades gratuitas:</dt>
                <dd className="truncate text-success">
                  {freeModalities.length > 0
                    ? `${freeModalities.length} confirmada${freeModalities.length > 1 ? 's' : ''}`
                    : 'Nenhuma confirmada'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-lg border border-border-soft bg-elevated/40 p-3">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-text">
              <span className="inline-flex items-center gap-1.5">
                <Cpu className="h-3.5 w-3.5 text-info" />
                GPU & ComfyUI LTX-2.3
              </span>
              <StudioStatusBadge
                compact
                label={activePod ? activePod.status : 'Standby'}
                tone={activePod ? 'active' : 'neutral'}
              />
            </div>
            <dl className="mt-2 space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">GPU:</dt>
                <dd className="truncate font-medium text-text">{gpuLabel}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Jobs ComfyUI:</dt>
                <dd className="tabular-nums font-medium text-text">
                  {consumption?.comfyJobsCount ?? 0}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Workflow:</dt>
                <dd className="font-medium text-text">
                  {formatLtxPresetFullLabel(snapshot.run.lipsyncWorkflowPreset)}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-lg border border-border-soft bg-elevated/40 p-3">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-text">
              <span className="inline-flex items-center gap-1.5">
                <HardDrive className="h-3.5 w-3.5 text-muted" />
                Network Volume RunPod
              </span>
              <StudioStatusBadge
                compact
                label={existingVolume ? 'Disponível' : 'Não detectado'}
                tone={existingVolume ? 'success' : 'neutral'}
              />
            </div>
            <p className="mt-2 text-[11px] leading-relaxed text-muted">
              {existingVolume
                ? `${existingVolume.name || existingVolume.id} · ${existingVolume.sizeGb ?? '?'} GB (${existingVolume.dataCenter || 'região padrão'})`
                : 'Nenhum volume persistente consultado. Atualize os provedores nas configurações para verificar volumes no RunPod.'}
            </p>
          </div>
        </div>
      ) : null}

      {/* Reconciliação técnica em painel expansível (preserva data-testid) */}
      {reconciliation ? (
        <div className="mt-3">
          <StudioCollapsible
            testId="generation-counters-reconciliation"
            title="Auditoria detalhada de contadores e previsão"
            subtitle={reconciliation.summaryText}
            badge={
              <StudioStatusBadge
                compact
                label={reconciliation.reconciled ? 'Reconciliado' : 'Verificar'}
                tone={reconciliation.reconciled ? 'success' : 'warning'}
              />
            }
          >
            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-muted">Referências planejadas</div>
                <div className="mt-0.5 font-semibold tabular-nums text-text">
                  {reconciliation.uniqueApprovedReferencesCount} /{' '}
                  {reconciliation.uniquePlannedReferencesCount} aprovadas
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted">Gerações confirmadas</div>
                <div className="mt-0.5 font-semibold tabular-nums text-text">
                  {reconciliation.totalCommittedImageGenerations} ({reconciliation.totalRegenerationsCount} reger.)
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted">Tentativas falhas / liberadas</div>
                <div className="mt-0.5 font-semibold tabular-nums text-text">
                  {reconciliation.totalFailedOrReleasedAttempts}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-muted">Créditos históricos confirmados</div>
                <div className="mt-0.5 font-semibold tabular-nums text-text">
                  {reconciliation.totalConfirmedCreditsAcrossRun} créd.
                </div>
              </div>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 border-t border-border-soft pt-3 text-[11px] sm:grid-cols-3">
              <div>
                <div className="text-muted">Consumo confirmado (Atlas)</div>
                <div className="font-semibold tabular-nums text-text">
                  {creditsConfirmedAtlas} créd.
                </div>
              </div>
              <div>
                <div className="text-muted">Consumo estimado (catálogo)</div>
                <div className="font-semibold tabular-nums text-text">
                  {creditsEstimatedAtlas} créd.
                </div>
              </div>
              <div>
                <div className="text-muted">Variação externa sem atribuição</div>
                <div className="font-semibold tabular-nums text-muted">
                  {unattributedBalanceDelta > 0
                    ? `${unattributedBalanceDelta} créd. (uso externo na conta)`
                    : '0 créd.'}
                </div>
              </div>
            </div>
            <p className="mt-1.5 text-[10px] text-muted-2">
              Variações do saldo global da conta Google compartilhada nunca são contabilizadas como gasto do Atlas nem bloqueiam a produção.
            </p>
            {estimates ? (
              <div className="mt-2 border-t border-border-soft pt-2 text-[11px] text-muted">
                <span className="font-medium text-text">Separação Previsão vs. Efetivo: </span>
                {estimates.flowCostSummaryLabel} ({estimates.framesToGenerateCount} frames ·{' '}
                {estimates.ltxVideosToGenerateCount} vídeos LTX-2.3 · {estimates.veoVideosToGenerateCount}{' '}
                B-rolls Veo).
              </div>
            ) : null}
          </StudioCollapsible>
        </div>
      ) : null}
    </StudioPanel>
  )
}
