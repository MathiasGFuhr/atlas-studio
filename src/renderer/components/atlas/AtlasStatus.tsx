import { cn } from '../../lib/utils'
import { ATLAS_TONE_CLASSES, type AtlasTone } from './atlasState'

/**
 * Status único (substitui pílulas, pontos e chips de 5+ formatos — problema C2).
 * Sempre texto + ponto: a cor nunca é a única informação.
 */
export function AtlasStatus({
  tone = 'neutral',
  label,
  pulsing = false,
  quiet = false,
  className,
}: {
  tone?: AtlasTone
  label: string
  /** Ponto pulsando: só para trabalho realmente em andamento. */
  pulsing?: boolean
  /** Sem fundo: para listas densas. */
  quiet?: boolean
  className?: string
}) {
  const t = ATLAS_TONE_CLASSES[tone]
  return (
    <span
      className={cn(
        'inline-flex max-w-full items-center gap-1.5 whitespace-nowrap text-caption font-medium',
        quiet ? t.text : cn('rounded-full border border-transparent px-2.5 py-0.5 leading-4', t.surface, t.border, t.text),
        className,
      )}
    >
      <span aria-hidden className="relative flex h-1.5 w-1.5 shrink-0">
        {pulsing ? <span className={cn('absolute inline-flex h-full w-full animate-ping rounded-full opacity-60', t.dot)} /> : null}
        <span className={cn('relative inline-flex h-1.5 w-1.5 rounded-full', t.dot)} />
      </span>
      <span className="truncate">{label}</span>
    </span>
  )
}
