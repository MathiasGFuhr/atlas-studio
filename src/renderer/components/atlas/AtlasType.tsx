import type { ReactNode } from 'react'
import { cn } from '../../lib/utils'

/** Kicker: caixa alta, tracking da abertura (0,32 em). `brand` usa a luz dourada. */
export function AtlasKicker({ children, brand = false, className }: { children: ReactNode; brand?: boolean; className?: string }) {
  return (
    <p
      className={cn(
        'text-caption font-semibold uppercase tracking-kicker',
        brand ? 'text-gold' : 'text-muted-2',
        className,
      )}
    >
      {children}
    </p>
  )
}

/**
 * Cabeçalho de página único (problema I4: quatro estilos de título hoje).
 * Serifada como voz da marca no título; Inter no resto. Ações à direita, quebrando para baixo em telas estreitas.
 */
export function AtlasPageHeader({
  kicker,
  title,
  description,
  actions,
  className,
}: {
  kicker?: ReactNode
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <header className={cn('flex flex-wrap items-end justify-between gap-x-8 gap-y-4', className)}>
      <div className="min-w-0 max-w-3xl">
        {kicker ? <AtlasKicker brand>{kicker}</AtlasKicker> : null}
        <h1 className="mt-2 font-display text-display font-normal tracking-[-0.01em] text-text">{title}</h1>
        {description ? <p className="mt-2 text-body-lg text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}

/** Título de seção dentro de uma página. */
export function AtlasSectionTitle({
  title,
  description,
  actions,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-3', className)}>
      <div className="min-w-0">
        <h2 className="text-title font-semibold text-text">{title}</h2>
        {description ? <p className="mt-1 text-body text-muted">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  )
}
