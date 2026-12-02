import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'
import { AtlasKicker } from './AtlasType'

/**
 * Superfície padrão. `feature` = o foco da tela (no máximo um por tela — problema H5: hoje tudo tem o mesmo peso);
 * recebe o filete dourado da marca no topo.
 */
export function AtlasPanel({
  kicker,
  title,
  actions,
  feature = false,
  padded = true,
  children,
  className,
}: {
  kicker?: ReactNode
  title?: ReactNode
  actions?: ReactNode
  feature?: boolean
  padded?: boolean
  children?: ReactNode
  className?: string
}) {
  const hasHeader = Boolean(kicker || title || actions)
  return (
    <section
      className={cn(
        'relative overflow-hidden rounded-2xl border bg-card shadow-card',
        feature ? 'border-gold-line' : 'border-border-soft',
        className,
      )}
    >
      {feature ? (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-gold/70 to-transparent"
        />
      ) : null}
      {hasHeader ? (
        <header className={cn('flex flex-wrap items-start justify-between gap-3', padded ? 'px-6 pt-5' : 'px-6 py-5')}>
          <div className="min-w-0">
            {kicker ? <AtlasKicker brand={feature}>{kicker}</AtlasKicker> : null}
            {title ? (
              <h3 className={cn('font-semibold text-text', kicker ? 'mt-1.5' : '', feature ? 'text-title-lg font-display font-normal' : 'text-title')}>
                {title}
              </h3>
            ) : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
        </header>
      ) : null}
      {children !== undefined ? <div className={cn(padded && 'p-6', padded && hasHeader && 'pt-4')}>{children}</div> : null}
    </section>
  )
}

/** Número de destaque: valor grande, rótulo legível (≥ 12 px), contexto opcional. */
export function AtlasMetric({
  label,
  value,
  context,
  className,
}: {
  label: ReactNode
  value: ReactNode
  context?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <p className="truncate text-body-sm text-muted">{label}</p>
      <p className="mt-1 truncate text-title-lg font-semibold tabular-nums text-text">{value}</p>
      {context ? <p className="mt-1 truncate text-caption text-muted-2">{context}</p> : null}
    </div>
  )
}
