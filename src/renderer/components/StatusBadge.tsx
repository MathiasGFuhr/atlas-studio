import { cn } from '../lib/utils'
import { statusLabel } from '../lib/utils'

const tones: Record<string, string> = {
  pronto: 'text-success bg-success-subtle border-success/25',
  em_revisao: 'text-caution bg-caution-subtle border-caution/25',
  rascunho: 'text-muted bg-elevated border-border-soft',
  erro: 'text-danger bg-danger-subtle border-danger/25',
  ativo: 'text-success bg-success-subtle border-success/25',
  colocando: 'text-muted bg-elevated border-border-soft',
  editando: 'text-caution bg-caution-subtle border-caution/25',
  agendando: 'text-info bg-info-subtle border-info/25',
  publicado: 'text-success bg-success-subtle border-success/25',
}

const dots: Record<string, string> = {
  pronto: 'bg-success',
  em_revisao: 'bg-caution',
  rascunho: 'bg-muted-2',
  erro: 'bg-danger',
  ativo: 'bg-success',
  colocando: 'bg-muted-2',
  editando: 'bg-caution',
  agendando: 'bg-info',
  publicado: 'bg-success',
}

export function StatusBadge({
  status,
  label,
  className,
}: {
  status: string
  label?: string
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-medium',
        tones[status] ?? tones.rascunho,
        className,
      )}
    >
      <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', dots[status] ?? dots.rascunho)} />
      {label ?? statusLabel(status)}
    </span>
  )
}
