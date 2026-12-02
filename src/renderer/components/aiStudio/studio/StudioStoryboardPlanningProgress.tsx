import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Circle,
  Clapperboard,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import {
  StudioButton,
  StudioProgressBar,
  StudioStatusBadge,
} from './studioDesign'
import type { StoryboardPlanningViewModel } from './studioDomain'

export function StudioStoryboardPlanningProgress({
  vm,
  variant,
  isReplanning = false,
  onOpenReferences,
  onRetryPlan,
  retryBusy = false,
}: {
  vm: StoryboardPlanningViewModel
  variant: 'top_banner' | 'empty_state'
  isReplanning?: boolean
  onOpenReferences?: () => void
  onRetryPlan?: () => void
  retryBusy?: boolean
}) {
  const tone =
    vm.mode === 'failed'
      ? 'danger'
      : vm.mode === 'waiting_references' && !vm.isReferenceBatchRunning
        ? 'warning'
        : 'active'

  const headingTitle =
    vm.mode === 'failed'
      ? 'Falha no planejamento do storyboard'
      : vm.mode === 'waiting_references'
        ? 'Aguardando referências visuais mínimas'
        : isReplanning
          ? 'Replanejando storyboard em andamento'
          : 'Planejando storyboard cinematográfico'

  const percentLabel = vm.percent !== null ? `${vm.percent}%` : undefined

  if (variant === 'top_banner') {
    const borderTone =
      tone === 'danger'
        ? 'border-danger/35 bg-danger/8'
        : tone === 'warning'
          ? 'border-warning/35 bg-warning/8'
          : 'border-accent/35 bg-accent/8'

    return (
      <section
        data-testid="storyboard-planning-top-banner"
        className={`rounded-xl border p-3.5 shadow-card ${borderTone}`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {vm.mode === 'failed' ? (
              <AlertTriangle className="h-4 w-4 shrink-0 text-danger" />
            ) : (
              <Loader2
                className={`h-4 w-4 shrink-0 animate-spin ${
                  tone === 'warning' ? 'text-warning' : 'text-accent'
                }`}
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold text-text">{headingTitle}</span>
                {vm.currentStepLabel ? (
                  <StudioStatusBadge
                    compact
                    pulsing={vm.mode === 'planning' || vm.isReferenceBatchRunning}
                    label={vm.currentStepLabel}
                    tone={tone}
                  />
                ) : null}
              </div>
              {vm.detailMessage ? (
                <p className="mt-0.5 truncate text-[11px] text-muted">{vm.detailMessage}</p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {vm.percent !== null ? (
              <span
                data-testid="storyboard-planning-top-percent"
                className="text-xs font-semibold tabular-nums text-text"
              >
                {vm.percent}%
              </span>
            ) : null}
            {vm.mode === 'failed' && onRetryPlan ? (
              <StudioButton
                variant="secondary"
                size="xs"
                loading={retryBusy}
                onClick={onRetryPlan}
              >
                <RefreshCw className="h-3 w-3" />
                Tentar novamente
              </StudioButton>
            ) : null}
          </div>
        </div>

        {vm.mode !== 'failed' ? (
          <div className="mt-2.5">
            <StudioProgressBar
              percent={vm.percent}
              indeterminate={vm.indeterminate}
              tone={tone}
              size="sm"
            />
          </div>
        ) : null}

        {vm.counters.length > 0 ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            {vm.counters.map((counter) => (
              <span
                key={counter.key}
                data-testid={`storyboard-counter-${counter.key}`}
                className="inline-flex items-center rounded-md border border-border-soft bg-card/80 px-2 py-0.5 text-[11px] font-medium tabular-nums text-text-soft"
              >
                {counter.label}
              </span>
            ))}
          </div>
        ) : null}

        {vm.steps.length > 0 ? (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {vm.steps.map((step) => (
              <span
                key={step.id}
                data-step-id={step.id}
                data-step-status={step.status}
                className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                  step.status === 'done'
                    ? 'border-success/30 bg-success/10 text-success'
                    : step.status === 'active'
                      ? tone === 'warning'
                        ? 'border-warning/40 bg-warning/15 text-warning'
                        : 'border-accent/40 bg-accent/15 text-accent'
                      : 'border-border-soft bg-elevated/40 text-muted-2'
                }`}
              >
                {step.status === 'done' ? (
                  <CheckCircle2 className="h-2.5 w-2.5 shrink-0" />
                ) : step.status === 'active' ? (
                  <Loader2 className="h-2.5 w-2.5 shrink-0 animate-spin" />
                ) : (
                  <Circle className="h-2 w-2 shrink-0 opacity-60" />
                )}
                <span>{step.label}</span>
              </span>
            ))}
          </div>
        ) : null}

        {vm.errorMessage ? (
          <p className="mt-2 text-[11px] text-danger">{vm.errorMessage}</p>
        ) : null}
      </section>
    )
  }

  // variant === 'empty_state'
  return (
    <section
      data-testid="storyboard-planning-empty-state"
      className="mx-auto w-full max-w-3xl rounded-2xl border border-border-soft bg-card p-6 shadow-card"
    >
      <div className="flex flex-col items-center text-center">
        <div
          className={`flex h-12 w-12 items-center justify-center rounded-xl border ${
            vm.mode === 'failed'
              ? 'border-danger/35 bg-danger/10 text-danger'
              : tone === 'warning'
                ? 'border-warning/35 bg-warning/10 text-warning'
                : 'border-accent/35 bg-accent/10 text-accent'
          }`}
        >
          {vm.mode === 'failed' ? (
            <AlertTriangle className="h-5 w-5" />
          ) : vm.mode === 'planning' || vm.isReferenceBatchRunning ? (
            <Loader2 className="h-5 w-5 animate-spin" />
          ) : (
            <Clapperboard className="h-5 w-5" />
          )}
        </div>

        <h3 className="mt-3 text-base font-semibold text-text">{headingTitle}</h3>

        {vm.currentStepLabel ? (
          <div className="mt-2">
            <StudioStatusBadge
              pulsing={vm.mode === 'planning' || vm.isReferenceBatchRunning}
              label={vm.currentStepLabel}
              tone={tone}
            />
          </div>
        ) : null}

        {vm.detailMessage ? (
          <p className="mt-2 max-w-xl text-xs leading-relaxed text-muted">{vm.detailMessage}</p>
        ) : null}
      </div>

      {/* Barra de progresso (real com % quando confiável, ou indeterminada com etapa visível) */}
      {vm.mode !== 'failed' ? (
        <div className="mt-5">
          <StudioProgressBar
            percent={vm.percent}
            indeterminate={vm.indeterminate}
            tone={tone}
            size="md"
            label={vm.currentStepLabel || 'Processando storyboard'}
            valueLabel={percentLabel}
          />
        </div>
      ) : null}

      {/* Contadores reais observáveis */}
      {vm.counters.length > 0 ? (
        <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {vm.counters.map((counter) => (
            <div
              key={counter.key}
              data-testid={`storyboard-empty-counter-${counter.key}`}
              className="rounded-lg border border-border-soft bg-elevated/55 px-3 py-2 text-center"
            >
              <span className="block text-sm font-semibold tabular-nums text-text">
                {counter.done} de {counter.total}
              </span>{' '}
              <span className="mt-0.5 block text-[11px] text-muted">
                {counter.key === 'references'
                  ? 'referências aprovadas'
                  : counter.key === 'scenes'
                    ? 'cenas planejadas'
                    : 'prompts gerados'}
              </span>
            </div>
          ))}
        </div>
      ) : null}

      {/* Etapas visíveis do pipeline de Storyboard */}
      {vm.steps.length > 0 ? (
        <div className="mt-5 rounded-xl border border-border-soft bg-elevated/35 p-3.5">
          <div className="mb-2.5 text-[11px] font-semibold uppercase tracking-wide text-muted-2">
            Etapas do planejamento
          </div>
          <ol className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {vm.steps.map((step) => (
              <li
                key={step.id}
                data-step-id={step.id}
                data-step-status={step.status}
                className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                  step.status === 'done'
                    ? 'border-success/25 bg-success/8 text-text'
                    : step.status === 'active'
                      ? tone === 'warning'
                        ? 'border-warning/35 bg-warning/12 font-semibold text-text'
                        : 'border-accent/35 bg-accent/12 font-semibold text-text'
                      : 'border-border-soft/70 bg-card/50 text-muted'
                }`}
              >
                {step.status === 'done' ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                ) : step.status === 'active' ? (
                  <Loader2
                    className={`h-3.5 w-3.5 shrink-0 animate-spin ${
                      tone === 'warning' ? 'text-warning' : 'text-accent'
                    }`}
                  />
                ) : (
                  <Circle className="h-3 w-3 shrink-0 text-muted-2/70" />
                )}
                <span className="leading-snug">{step.label}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {vm.activeSpecialists.length > 0 ? (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-1.5">
          {vm.activeSpecialists.map((spec) => (
            <span
              key={spec}
              className="rounded-full border border-border-soft bg-elevated/60 px-2.5 py-0.5 text-[10px] font-medium text-muted"
            >
              {spec}
            </span>
          ))}
        </div>
      ) : null}

      {vm.errorMessage ? (
        <div className="mt-4 rounded-lg border border-danger/30 bg-danger/10 px-3.5 py-2.5 text-xs text-danger">
          {vm.errorMessage}
        </div>
      ) : null}

      {(vm.mode === 'waiting_references' && onOpenReferences) ||
      (vm.mode === 'failed' && onRetryPlan) ? (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          {vm.mode === 'waiting_references' && onOpenReferences ? (
            <StudioButton variant="secondary" onClick={onOpenReferences}>
              Acompanhar referências visuais
              <ArrowRight className="h-3.5 w-3.5" />
            </StudioButton>
          ) : null}
          {vm.mode === 'failed' && onRetryPlan ? (
            <StudioButton variant="primary" loading={retryBusy} onClick={onRetryPlan}>
              <RefreshCw className="h-3.5 w-3.5" />
              Tentar planejar novamente
            </StudioButton>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}
