import type { ReactNode } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { cn } from '../../lib/utils'
import { AtlasButton } from './AtlasButton'
import { humanizeErrorMessage } from './atlasState'

/**
 * Estados vazio / carregando / erro com um só desenho (problemas E1, E3, E4).
 * Regra: nenhuma área de conteúdo fica em branco — sempre há uma frase e, quando possível, uma ação.
 */
export function AtlasEmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      {icon ? (
        <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-gold-line bg-gold-subtle text-gold-hi">
          {icon}
        </div>
      ) : null}
      <p className="font-display text-title-lg text-text">{title}</p>
      {description ? <p className="mt-2 max-w-md text-body text-muted">{description}</p> : null}
      {action ? <div className="mt-6">{action}</div> : null}
    </div>
  )
}

export function AtlasErrorState({
  title = 'Não foi possível carregar',
  error,
  onRetry,
  details,
  className,
}: {
  title?: ReactNode
  /** Mensagem crua: é humanizada (sem prefixos/códigos internos). */
  error?: string | null
  onRetry?: () => void
  /** Detalhe técnico opcional, recolhido por padrão. */
  details?: string | null
  className?: string
}) {
  return (
    <div role="alert" className={cn('flex flex-col items-center justify-center px-6 py-14 text-center', className)}>
      <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-2xl border border-danger/35 bg-danger-subtle text-danger">
        <AlertTriangle aria-hidden className="h-5 w-5" />
      </div>
      <p className="text-title font-semibold text-text">{title}</p>
      <p className="mt-2 max-w-md text-body text-muted">{humanizeErrorMessage(error)}</p>
      {onRetry ? (
        <AtlasButton className="mt-6" variant="secondary" icon={<RotateCcw aria-hidden className="h-4 w-4" />} onClick={onRetry}>
          Tentar de novo
        </AtlasButton>
      ) : null}
      {details ? (
        <details className="mt-5 max-w-lg text-left">
          <summary className="cursor-pointer text-caption text-muted-2 hover:text-muted">Detalhes técnicos</summary>
          <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-border-soft bg-night p-3 text-caption text-muted-2">
            {details}
          </pre>
        </details>
      ) : null}
    </div>
  )
}

/** Bloco de esqueleto com brilho lento; respeita prefers-reduced-motion (sem animação). */
export function AtlasSkeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn('atlas-skeleton rounded-lg bg-elevated', className)} />
}

/** Carregando com a forma do conteúdo + frase dizendo o que carrega. */
export function AtlasLoadingState({
  label,
  rows = 3,
  className,
}: {
  label: string
  rows?: number
  className?: string
}) {
  return (
    <div role="status" aria-live="polite" className={cn('space-y-4 p-6', className)}>
      <span className="sr-only">{label}</span>
      <AtlasSkeleton className="h-6 w-1/3" />
      <div className="grid grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-4">
        {Array.from({ length: rows }, (_, i) => (
          <AtlasSkeleton key={i} className="h-28" />
        ))}
      </div>
      <p aria-hidden className="text-body-sm text-muted-2">
        {label}
      </p>
    </div>
  )
}
