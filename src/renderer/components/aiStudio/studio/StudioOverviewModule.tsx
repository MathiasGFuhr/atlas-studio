import { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  DollarSign,
  Film,
  Layers,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import type {
  AiStudioIpcProvidersHealth,
  AiStudioIpcWorkspaceSnapshot,
  AiStudioProductionCostEstimate,
} from '@shared/aiStudio/ipcTypes'
import { getAtlasApi } from '../../../lib/api'
import {
  StudioButton,
  StudioMetricTile,
  StudioPanel,
  StudioProgressBar,
  StudioStatusBadge,
} from './studioDesign'
import {
  buildSceneViewModels,
  computeProductionProgress,
  formatCredits,
  formatDurationHuman,
  formatUsd,
  requiresManualBillingConfirmation,
  translateFinalizationMode,
  translateLiveActivity,
  type StudioModuleId,
} from './studioDomain'
import { StudioResourceMonitor } from './StudioResourceMonitor'

export function StudioOverviewModule({
  snapshot,
  providersHealth,
  onNavigateModule,
  onSnapshotChange,
  onNotify,
  onRefreshProviders,
  refreshingProviders = false,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  providersHealth: AiStudioIpcProvidersHealth | null
  onNavigateModule: (moduleId: StudioModuleId) => void
  onSnapshotChange?: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify?: (msg: string, tone?: 'ok' | 'error') => void
  onRefreshProviders: () => void
  refreshingProviders?: boolean
}) {
  const api = getAtlasApi()
  const progress = computeProductionProgress(snapshot)
  const live = translateLiveActivity(snapshot)
  const sceneVms = buildSceneViewModels(snapshot)
  const [costEstimate, setCostEstimate] = useState<AiStudioProductionCostEstimate | null>(null)
  const [budgetMaxUsdInput, setBudgetMaxUsdInput] = useState<string>('')
  const [authorizingBudget, setAuthorizingBudget] = useState(false)

  useEffect(() => {
    let cancelled = false
    if (typeof api.aiStudio?.getProductionCostEstimate !== 'function') return
    void api.aiStudio
      .getProductionCostEstimate(snapshot.run.id)
      .then((est) => {
        if (cancelled) return
        setCostEstimate(est)
        if (!budgetMaxUsdInput) {
          const suggested =
            est.authorization?.approvedMaxRunpodUsd ??
            (est.estimatedRunpodUsd != null
              ? Number((est.consumedRunpodUsd + est.estimatedRunpodUsd * 1.25).toFixed(2))
              : null)
          if (suggested != null && suggested > 0) {
            setBudgetMaxUsdInput(suggested.toFixed(2))
          }
        }
      })
      .catch(() => {
        /* leitura opcional */
      })
    return () => {
      cancelled = true
    }
  }, [
    api,
    snapshot.run.id,
    snapshot.storyboardScenes.length,
    snapshot.sceneAssets.length,
    snapshot.run.lastCheckpointStep,
    snapshot.run.productionConfig?.paidBudgetAuthorization?.authorizedAtIso,
  ])

  async function handleAuthorizeBudget() {
    setAuthorizingBudget(true)
    try {
      const parsedUsd = Number(budgetMaxUsdInput.replace(',', '.'))
      const approvedMaxRunpodUsd =
        Number.isFinite(parsedUsd) && parsedUsd >= 0 ? parsedUsd : undefined
      const res = await api.aiStudio.authorizeProductionBudget({
        runId: snapshot.run.id,
        approvedMaxRunpodUsd,
      })
      onSnapshotChange?.(res.snapshot)
      const freshEst = await api.aiStudio.getProductionCostEstimate(snapshot.run.id)
      setCostEstimate(freshEst)
      onNotify?.(
        approvedMaxRunpodUsd != null
          ? `Orçamento contínuo autorizado até US$ ${approvedMaxRunpodUsd.toFixed(2)}. A produção continuará automaticamente dentro do limite.`
          : 'Orçamento contínuo autorizado para esta produção.',
      )
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setAuthorizingBudget(false)
    }
  }

  const rejectedFrames = sceneVms.filter((s) => s.frameStatus === 'rejected')
  const failedJobs = snapshot.asyncJobs.filter((j) => j.status === 'failed').slice(0, 4)
  const uncertainCount = useMemo(
    () => snapshot.costLedger.filter(requiresManualBillingConfirmation).length,
    [snapshot.costLedger],
  )
  const isConceptsActivelyProcessing = Boolean(
    snapshot.activeOperations?.some((op) => op.kind === 'creative_concepts' && op.status === 'running'),
  )
  const visibleRunError = isConceptsActivelyProcessing ? null : snapshot.run.errorMessage
  const needsHumanAttention =
    rejectedFrames.length > 0 ||
    failedJobs.length > 0 ||
    uncertainCount > 0 ||
    Boolean(visibleRunError)

  const creditsConsumed = snapshot.consumptionSummary?.flowCreditsConsumed ?? 0
  // Visual Renaissance (H4): mesma regra do monitor de custos — o número principal é o confirmado pelo controle de custo
  // real; o registrado pela produção aparece como dica quando os dois diferem (antes: "75 créd." aqui e "0 créd." abaixo).
  const creditsConfirmed = snapshot.consumptionSummary?.flowCreditsConfirmedAtlas ?? creditsConsumed
  const runpodUsd = snapshot.consumptionSummary?.runpodUsdConsumed ?? 0

  return (
    <div className="flex flex-col gap-5">
      {/* Banner de Atividade Atual em Linguagem Humana — Visual Renaissance (H5): é o painel de destaque da tela
          (filete dourado, título serifado); o resto da Visão Geral fica em segundo plano. */}
      <section className="relative flex flex-wrap items-center justify-between gap-4 overflow-hidden rounded-2xl border border-gold-line bg-card px-6 py-5 shadow-card">
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-gold/70 to-transparent"
        />
        <div className="flex min-w-0 flex-1 items-start gap-4">
          <div
            className={`mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
              live.tone === 'danger'
                ? 'border-danger/35 bg-danger-subtle/70 text-danger'
                : live.tone === 'warning'
                  ? 'border-caution/35 bg-caution-subtle/70 text-caution'
                  : live.isActive
                    ? 'border-accent/40 bg-accent-subtle/70 text-accent'
                    : 'border-border-soft bg-elevated text-accent'
            }`}
          >
            <Activity className={`h-4 w-4 ${live.isActive ? 'animate-pulse' : ''}`} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-caption font-semibold uppercase tracking-kicker text-gold">
                {live.isActive ? 'Agora' : 'Situação da produção'}
              </span>
              <StudioStatusBadge
                compact
                label={translateFinalizationMode(
                  snapshot.finalizationMode ?? snapshot.run.productionConfig?.finalizationMode,
                )}
                tone="neutral"
              />
            </div>
            <p className="mt-2 font-display text-title-lg text-text">{live.headline}</p>
            <p className="mt-1 text-body text-muted">{live.detail}</p>
            {snapshot.nextStepLabel ? (
              <p className="mt-2 text-body-sm text-muted-2">
                Próxima etapa: <span className="font-medium text-text">{snapshot.nextStepLabel}</span>
              </p>
            ) : null}
          </div>
        </div>

        <StudioButton
          variant="primary"
          size="md"
          onClick={() => onNavigateModule(live.targetModule)}
        >
          {live.nextActionLabel}
          <ArrowRight className="h-3.5 w-3.5" />
        </StudioButton>
      </section>

      {/* Indicadores principais */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StudioMetricTile
          label="Progresso real"
          value={`${progress.overallPercent}%`}
          hint={`${progress.stages.filter((s) => s.status === 'done').length} de ${progress.stages.length} frentes concluídas · ${progress.stages.filter((s) => s.status === 'in_progress').length} em andamento`}
          tone="active"
        />
        <StudioMetricTile
          label="Mídias concluídas"
          value={`${progress.completedMediaCount} / ${progress.totalPlannedMediaCount || '—'}`}
          hint={`${progress.approvedRefsCount}/${progress.totalGeneratableRefsCount} refs · ${progress.framesDoneCount}/${progress.totalScenesCount} frames · ${progress.videosDoneCount}/${progress.totalScenesCount} vídeos`}
        />
        {/* Visual Renaissance (H4): custo é informação, não alerta — números neutros e um rótulo só por grandeza. */}
        <StudioMetricTile
          label="Créditos do Flow (confirmados)"
          value={formatCredits(creditsConfirmed)}
          hint={
            creditsConfirmed !== creditsConsumed
              ? `${formatCredits(creditsConsumed)} registrados · confirmação pendente`
              : snapshot.consumptionSummary?.flowBalanceCredits != null
                ? `Saldo da conta: ${snapshot.consumptionSummary.flowBalanceCredits} créd.`
                : 'Nesta produção'
          }
          tone="neutral"
        />
        <StudioMetricTile
          label="Custo de GPU"
          value={formatUsd(runpodUsd)}
          hint={
            (snapshot.consumptionSummary?.gpuSecondsTotal ?? 0) > 0
              ? `Tempo acumulado: ${formatDurationHuman(snapshot.consumptionSummary?.gpuSecondsTotal)}`
              : 'Nenhuma sessão de GPU até agora'
          }
          tone="neutral"
        />
      </section>

      {/* Autorização de orçamento contínuo e estimativa real de custos */}
      {costEstimate &&
      (costEstimate.requiresBudgetAuthorization ||
        costEstimate.budgetLimitReached ||
        costEstimate.authorization?.authorized ||
        costEstimate.performanceScenesPending > 0) ? (
        <StudioPanel
          title={
            <span className="inline-flex items-center gap-2">
              <DollarSign className="h-4 w-4 text-accent" />
              Orçamento e controle de custos desta produção
            </span>
          }
          subtitle="Uma única autorização habilita a execução contínua dentro do orçamento aprovado, sem pedir confirmação a cada cena e sem nunca ultrapassar o limite."
        >
          <div
            data-testid="production-budget-panel"
            className="flex flex-col gap-3 text-xs sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                {costEstimate.budgetLimitReached ? (
                  <StudioStatusBadge compact label="Limite de orçamento atingido" tone="danger" />
                ) : costEstimate.authorization?.authorized ? (
                  <StudioStatusBadge compact label="Orçamento contínuo autorizado" tone="success" />
                ) : (
                  <StudioStatusBadge compact label="Aguardando autorização de orçamento" tone="warning" />
                )}
                <span className="text-muted tabular-nums">
                  Performances pendentes: <strong className="text-text">{costEstimate.performanceScenesPending}</strong> ·
                  Estimativa GPU: <strong className="text-text">{formatUsd(costEstimate.estimatedRunpodUsd ?? 0)}</strong>
                  {costEstimate.estimatedFlowCredits > 0
                    ? ` · Flow estimado: ${formatCredits(costEstimate.estimatedFlowCredits)}`
                    : ' · Flow: gratuito'}
                </span>
              </div>
              <div className="text-[11px] text-muted-2">
                Consumido até agora: {formatUsd(costEstimate.consumedRunpodUsd)}
                {costEstimate.authorization?.approvedMaxRunpodUsd != null
                  ? ` · Limite aprovado: ${formatUsd(costEstimate.authorization.approvedMaxRunpodUsd)} · Saldo restante: ${formatUsd(costEstimate.remainingRunpodUsd ?? 0)}`
                  : ''}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 text-[11px] text-muted">
                <span>Limite (US$):</span>
                <input
                  type="number"
                  min={0}
                  step="0.25"
                  value={budgetMaxUsdInput}
                  onChange={(e) => setBudgetMaxUsdInput(e.target.value)}
                  className="h-8 w-24 rounded-lg border border-border-soft bg-input px-2 text-xs tabular-nums text-text focus:border-accent"
                />
              </label>
              <StudioButton
                variant={costEstimate.authorization?.authorized && !costEstimate.budgetLimitReached ? 'secondary' : 'primary'}
                size="sm"
                loading={authorizingBudget}
                testId="btn-authorize-production-budget"
                onClick={() => void handleAuthorizeBudget()}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                {costEstimate.budgetLimitReached
                  ? 'Atualizar limite e continuar'
                  : costEstimate.authorization?.authorized
                    ? 'Ajustar orçamento'
                    : 'Autorizar orçamento contínuo'}
              </StudioButton>
            </div>
          </div>
        </StudioPanel>
      ) : null}

      {/* Painel de atenção (somente quando há ação humana ou erro) */}
      {needsHumanAttention ? (
        <StudioPanel
          title={
            <span className="inline-flex items-center gap-2 text-caution">
              <ShieldAlert className="h-4 w-4" />
              Itens que requerem sua atenção
            </span>
          }
          subtitle="Intervenções recomendadas para manter a fidelidade visual e destravar o fluxo."
        >
          <div className="space-y-2.5">
            {visibleRunError ? (
              <div className="flex items-start justify-between gap-3 rounded-lg border border-danger/30 bg-danger-subtle/60 px-3.5 py-2.5 text-xs text-danger">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{visibleRunError.replace(/^\[[A-Z0-9_]+\]\s*/i, '').trim()}</span>
                </div>
                <StudioButton
                  variant="subtle"
                  size="xs"
                  onClick={() =>
                    onNavigateModule(
                      snapshot.run.lastCheckpointStep === 'music_analysis_ok_concepts_failed' ||
                        snapshot.run.lastCheckpointStep === 'concepts_incomplete'
                        ? 'direction'
                        : 'production',
                    )
                  }
                >
                  {snapshot.run.lastCheckpointStep === 'music_analysis_ok_concepts_failed' ||
                  snapshot.run.lastCheckpointStep === 'concepts_incomplete'
                    ? 'Ir para Direção Criativa'
                    : 'Ver fila'}
                </StudioButton>
              </div>
            ) : null}

            {rejectedFrames.length > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-caution/30 bg-caution-subtle/50 px-3.5 py-2.5 text-xs">
                <div className="min-w-0 text-text">
                  <span className="font-semibold text-caution">
                    {rejectedFrames.length} frame{rejectedFrames.length > 1 ? 's' : ''} reprovado
                    {rejectedFrames.length > 1 ? 's' : ''} pelo controle de qualidade:
                  </span>{' '}
                  <span className="text-muted">
                    {rejectedFrames.map((s) => s.sceneId).join(', ')}. Bloqueados para o LTX-2.3 até regeneração.
                  </span>
                </div>
                <StudioButton
                  variant="secondary"
                  size="xs"
                  onClick={() => onNavigateModule('storyboard')}
                >
                  Abrir no Storyboard
                </StudioButton>
              </div>
            ) : null}

            {uncertainCount > 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-caution/30 bg-caution-subtle/50 px-3.5 py-2.5 text-xs">
                <span className="text-text">
                  {uncertainCount} operação{uncertainCount > 1 ? 'ões' : ''} externa
                  {uncertainCount > 1 ? 's' : ''} aguardando confirmação de status na Central de Produção.
                </span>
                <StudioButton
                  variant="secondary"
                  size="xs"
                  onClick={() => onNavigateModule('production')}
                >
                  Reconciliar
                </StudioButton>
              </div>
            ) : null}
          </div>
        </StudioPanel>
      ) : null}

      {/* Progresso das 11 Frentes da Produção */}
      <StudioPanel
        title={
          <span className="inline-flex items-center gap-2">
            <Layers className="h-4 w-4 text-accent" />
            Progresso detalhado da produção
          </span>
        }
        subtitle="Clique em qualquer frente para abrir diretamente o módulo correspondente."
      >
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {progress.stages.map((stage) => {
            const tone =
              stage.status === 'done'
                ? 'success'
                : stage.status === 'in_progress'
                  ? 'active'
                  : stage.status === 'warning'
                    ? 'warning'
                    : stage.status === 'error'
                      ? 'danger'
                      : 'neutral'
            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => onNavigateModule(stage.moduleId)}
                className="group flex flex-col gap-2.5 rounded-lg border border-border-soft bg-elevated/45 p-3 text-left transition-colors hover:border-border-strong hover:bg-elevated"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-semibold text-text group-hover:text-accent transition-colors">
                    {stage.label}
                  </span>
                  {stage.status === 'done' ? (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                  ) : stage.status === 'in_progress' ? (
                    <Clock className="h-3.5 w-3.5 shrink-0 animate-pulse text-accent" />
                  ) : (
                    <span className="text-[11px] tabular-nums text-muted-2">{stage.percent}%</span>
                  )}
                </div>
                <StudioProgressBar percent={stage.percent} tone={tone} size="xs" />
                <div className="truncate text-[11px] text-muted">{stage.detail}</div>
              </button>
            )
          })}
        </div>
      </StudioPanel>

      {/* Atalhos rápidos + Resumo de Recursos */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-12">
          <StudioResourceMonitor
            snapshot={snapshot}
            providersHealth={providersHealth}
            compact
            onRefreshProviders={onRefreshProviders}
            refreshingProviders={refreshingProviders}
          />
        </div>
      </div>

      {/* Atividade recente do lote de referências (se existir) */}
      {(snapshot.referenceBatch?.recentActivity?.length ?? 0) > 0 ? (
        <StudioPanel
          title={
            <span className="inline-flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent" />
              Últimas atividades registradas
            </span>
          }
          actions={
            <StudioButton variant="ghost" size="xs" onClick={() => onNavigateModule('references')}>
              Ver todas as referências
            </StudioButton>
          }
        >
          <div className="divide-y divide-border-soft">
            {snapshot.referenceBatch!.recentActivity!.slice(0, 5).map((entry, idx) => (
              <div
                key={`${entry.refId}-${entry.atIso}-${idx}`}
                className="flex items-center justify-between gap-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <span className="font-medium text-text">{entry.label}:</span>{' '}
                  <span className="text-muted">{entry.message}</span>
                </div>
                <span className="shrink-0 tabular-nums text-[11px] text-muted-2">
                  {new Date(entry.atIso).toLocaleTimeString('pt-BR', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </span>
              </div>
            ))}
          </div>
        </StudioPanel>
      ) : null}

      {/* Aviso discreto quando ainda não há editor montado mas já existem cenas */}
      {snapshot.editorProject ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-soft bg-elevated/40 px-4 py-3 text-xs">
          <div className="flex items-center gap-2.5 text-text">
            <Film className="h-4 w-4 text-accent" />
            <span>
              Timeline nativa pronta: <strong>{snapshot.editorProject.name}</strong> (v
              {snapshot.editorProject.version} · {snapshot.editorProject.clipCount} clipes).
            </span>
          </div>
          <StudioButton variant="secondary" size="xs" onClick={() => onNavigateModule('editing')}>
            Abrir módulo de Edição
          </StudioButton>
        </div>
      ) : null}
    </div>
  )
}
