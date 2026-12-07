import type { ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { formatScoreTime } from './StudioScoreSheet'
import { SCORE_SECTION_COLOR, type ScoreSection, type StudioScore } from './studioScore'
import type { StudioTone } from './studioDesign'

/** Peças da Partitura usadas por mais de um módulo. */

/** Uma linha de aviso: ícone, texto e a ação que resolve. Sem caixa em volta. */
export function AttentionLine({
  tone,
  children,
  action,
  onAction,
  testId,
}: {
  tone: 'caution' | 'danger' | 'neutral'
  children: ReactNode
  action?: string
  onAction?: () => void
  testId?: string
}) {
  const color = tone === 'danger' ? 'text-danger' : tone === 'caution' ? 'text-caution' : 'text-muted'
  return (
    <div data-testid={testId} className="flex items-start gap-3 border-t border-border py-2 text-body-sm">
      <AlertTriangle aria-hidden className={`mt-0.5 h-4 w-4 shrink-0 ${color}`} />
      <div className="min-w-0 flex-1 text-text">{children}</div>
      {action && onAction ? (
        <button
          type="button"
          onClick={onAction}
          className="shrink-0 font-semibold text-text underline decoration-border-strong underline-offset-4 hover:decoration-text"
        >
          {action}
        </button>
      ) : null}
    </div>
  )
}

/** Etiqueta do trecho: o único lugar, fora da folha, em que a interface recebe pigmento. */
export function SectionTag({ section, className = '' }: { section: ScoreSection; className?: string }) {
  return (
    <span
      className={`font-estreita inline-block max-w-full truncate px-2 text-[13px] font-semibold leading-6 text-tinta ${className}`}
      style={{ background: SCORE_SECTION_COLOR[section.kind] }}
      title={section.label}
    >
      {section.label}
    </span>
  )
}

export function SheetLegend({ score }: { score: StudioScore }) {
  const items = [
    { label: 'em vídeo', count: score.counts.pronta, swatch: 'bg-linear-to-r from-trecho-verso from-34% via-trecho-refrao via-34% to-trecho-ponte to-67%' },
    { label: 'gerando', count: score.counts.gerando, swatch: 'bg-linear-to-r from-trecho-refrao from-50% to-border-strong to-50%' },
    { label: 'só frame', count: score.counts.frame, swatch: 'bg-muted' },
    { label: 'planejadas', count: score.counts.planejada, swatch: 'border border-muted' },
    { label: 'para revisar', count: score.counts.atencao, swatch: 'border-2 border-danger' },
  ].filter((item) => item.count > 0)
  if (items.length === 0) return null
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1 pt-2.5 text-xs text-muted">
      <ul className="flex flex-wrap items-center gap-x-5 gap-y-1">
        {items.map((item) => (
          <li key={item.label} className="flex items-center gap-2">
            <span aria-hidden className={`h-2.5 w-4 ${item.swatch}`} />
            <span>
              <strong className="font-semibold tabular-nums text-text">{item.count}</strong> {item.label}
            </span>
          </li>
        ))}
      </ul>
      <span className="tabular-nums">
        <strong className="font-semibold text-text">{formatScoreTime(score.readySec)}</strong> de{' '}
        {formatScoreTime(score.durationSec)} já em vídeo
      </span>
    </div>
  )
}

/** Só o que exige alguém tem cor; o resto da situação é texto. */
export function toneTextClass(tone: StudioTone): string {
  if (tone === 'danger') return 'text-danger'
  if (tone === 'warning') return 'text-caution'
  if (tone === 'active') return 'text-text'
  return 'text-muted'
}

/** Trilho fino de progresso real, o mesmo da faixa de módulos. */
export function ProgressRail({
  done,
  total,
  label,
  className = '',
}: {
  done: number
  total: number
  label: string
  className?: string
}) {
  const percent = total > 0 ? Math.max(0, Math.min(100, (done / total) * 100)) : 0
  return (
    <span
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(percent)}
      className={`block h-1 bg-input ${className}`}
    >
      <span className="block h-full bg-text transition-[width] duration-300 ease-out" style={{ width: `${percent}%` }} />
    </span>
  )
}
