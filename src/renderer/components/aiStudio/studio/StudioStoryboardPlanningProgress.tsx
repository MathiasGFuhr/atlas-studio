import { StudioButton, StudioProgressBar } from './studioDesign'
import type { StoryboardPlanningViewModel } from './studioDomain'

/**
 * O planejamento do storyboard como lista de etapas: o que já foi feito recua, a etapa atual fica em branco
 * e o que falta espera em cinza. Âmbar e vermelho só quando alguém precisa agir.
 */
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
  const toneText = tone === 'danger' ? 'text-danger' : tone === 'warning' ? 'text-caution' : 'text-text'
  const isMoving = vm.mode === 'planning' || vm.isReferenceBatchRunning

  const headingTitle =
    vm.mode === 'failed'
      ? 'Falha no planejamento do storyboard'
      : vm.mode === 'waiting_references'
        ? 'Aguardando referências visuais mínimas'
        : isReplanning
          ? 'Replanejando storyboard em andamento'
          : 'Planejando storyboard cinematográfico'
  const stepLabel = vm.currentStepLabel && vm.currentStepLabel !== headingTitle ? vm.currentStepLabel : null
  const detail = vm.detailMessage && vm.detailMessage !== headingTitle && vm.detailMessage !== stepLabel ? vm.detailMessage : null

  // Barra real com porcentagem quando confiável; indeterminada só enquanto algo roda de verdade.
  const progressBar =
    vm.mode !== 'failed' && (vm.percent !== null || isMoving) ? (
      <StudioProgressBar
        percent={vm.percent}
        indeterminate={vm.indeterminate}
        size="xs"
        className="[&_*]:rounded-none"
      />
    ) : null

  if (variant === 'top_banner') {
    const currentIndex = vm.steps.findIndex((step) => step.status === 'active')
    return (
      <section data-testid="storyboard-planning-top-banner" className="border-y border-border-strong py-3">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1.5">
          <div className="min-w-0 flex-1">
            <h3 className={`text-body-lg font-semibold ${toneText}`}>{headingTitle}</h3>
            <p className="text-body-sm text-muted">
              {currentIndex >= 0 ? (
                <span className="tabular-nums">
                  Etapa {currentIndex + 1} de {vm.steps.length}
                  {stepLabel ? ': ' : '. '}
                </span>
              ) : null}
              {stepLabel ? <span className="text-text">{stepLabel}</span> : null}
              {stepLabel && detail ? '. ' : null}
              {detail}
            </p>
          </div>
          {vm.percent !== null ? (
            <span data-testid="storyboard-planning-top-percent" className="text-title font-semibold tabular-nums">
              {vm.percent}%
            </span>
          ) : null}
          {vm.mode === 'failed' && onRetryPlan ? (
            <StudioButton variant="secondary" size="sm" loading={retryBusy} onClick={onRetryPlan}>
              Tentar novamente
            </StudioButton>
          ) : null}
        </div>
        {progressBar ? <div className="pt-2.5">{progressBar}</div> : null}
        {vm.counters.length > 0 ? (
          <ul className="flex flex-wrap gap-x-6 gap-y-1 pt-2 text-xs tabular-nums text-muted">
            {vm.counters.map((counter) => (
              <li key={counter.key} data-testid={`storyboard-counter-${counter.key}`}>
                {counter.label}
              </li>
            ))}
          </ul>
        ) : null}
        {vm.errorMessage ? <p className="pt-2 text-body-sm text-danger">{vm.errorMessage}</p> : null}
      </section>
    )
  }

  return (
    <section
      data-testid="storyboard-planning-empty-state"
      className="grid gap-x-16 gap-y-10 pt-2 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]"
    >
      <div className="min-w-0">
        <h2 className="font-display text-balance text-[28px] leading-[1.12]">{headingTitle}</h2>
        {stepLabel ? <p className={`mt-3 text-body-lg font-medium ${toneText}`}>{stepLabel}</p> : null}
        {detail ? <p className="mt-2 max-w-[62ch] text-body leading-relaxed text-muted">{detail}</p> : null}
        {vm.errorMessage ? (
          <p className="mt-3 max-w-[62ch] text-body leading-relaxed text-danger">{vm.errorMessage}</p>
        ) : null}

        {progressBar ? (
          <div className="mt-6 flex items-center gap-4">
            {progressBar}
            {vm.percent !== null ? (
              <span className="shrink-0 text-title font-semibold tabular-nums">{vm.percent}%</span>
            ) : null}
          </div>
        ) : null}

        {vm.counters.length > 0 ? (
          <ul className="mt-6 border-t border-border-strong text-body tabular-nums">
            {vm.counters.map((counter) => (
              <li
                key={counter.key}
                data-testid={`storyboard-empty-counter-${counter.key}`}
                className="border-b border-border py-2 text-muted"
              >
                <strong className="font-semibold text-text">
                  {counter.done} de {counter.total}
                </strong>{' '}
                {counter.key === 'references'
                  ? 'referências aprovadas'
                  : counter.key === 'scenes'
                    ? 'cenas planejadas'
                    : 'prompts gerados'}
              </li>
            ))}
          </ul>
        ) : null}

        {vm.activeSpecialists.length > 0 ? (
          <p className="mt-4 text-body-sm text-muted">Trabalhando agora: {vm.activeSpecialists.join(', ')}.</p>
        ) : null}

        {vm.mode === 'waiting_references' && onOpenReferences ? (
          <div className="mt-6">
            <StudioButton variant="primary" size="md" onClick={onOpenReferences}>
              Acompanhar referências visuais
            </StudioButton>
          </div>
        ) : null}
        {vm.mode === 'failed' && onRetryPlan ? (
          <div className="mt-6">
            <StudioButton variant="primary" size="md" loading={retryBusy} onClick={onRetryPlan}>
              Tentar planejar novamente
            </StudioButton>
          </div>
        ) : null}
      </div>

      {vm.steps.length > 0 ? (
        <div className="min-w-0">
          <h3 className="border-b border-border-strong pb-2 text-body-lg font-semibold">Etapas do planejamento</h3>
          <ol>
            {vm.steps.map((step, index) => (
              <li
                key={step.id}
                data-step-id={step.id}
                data-step-status={step.status}
                aria-current={step.status === 'active' ? 'step' : undefined}
                className={`grid grid-cols-[2rem_minmax(0,1fr)_auto] items-baseline border-b border-border py-2 text-body ${
                  step.status === 'active' ? 'font-semibold text-text' : 'text-muted'
                }`}
              >
                <span className="tabular-nums">{index + 1}</span>
                <span>{step.label}</span>
                <span className={`text-body-sm font-normal ${step.status === 'active' ? toneText : ''}`}>
                  {step.status === 'done' ? 'Feita' : step.status === 'active' ? (isMoving ? 'Agora' : 'Esperando você') : ''}
                </span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  )
}
