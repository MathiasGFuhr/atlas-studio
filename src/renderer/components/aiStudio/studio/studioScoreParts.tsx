import { useEffect, useId, useState, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { toLocalAtlasMediaUrl } from '../AiStudioMediaPreview'
import { formatScoreTime } from './StudioScoreSheet'
import { SCORE_SECTION_COLOR, type ScoreSection, type StudioScore } from './studioScore'
import type { StudioTone } from './studioDesign'

/** Peças da Luz ambiente usadas por mais de um módulo. */

/**
 * A luz do frame em cena, desfocada atrás do palco. Guarda o frame anterior para a cor trocar sem apagar.
 * O elemento pai precisa de `relative isolate`. A curva de tom limita os claros a 27%: o texto por cima
 * continua legível mesmo com um frame branco.
 */
export function AmbientLight({ path, className = '' }: { path: string | null; className?: string }) {
  const toneId = useId().replace(/[^a-zA-Z0-9]/g, '')
  const [layers, setLayers] = useState<string[]>(path ? [path] : [])
  useEffect(() => {
    if (path) setLayers((prev) => (prev[prev.length - 1] === path ? prev : [...prev.slice(-1), path]))
  }, [path])
  return (
    <div aria-hidden className={`atlas-ambient ${className}`}>
      <svg className="absolute h-0 w-0">
        <filter id={toneId} colorInterpolationFilters="sRGB">
          <feComponentTransfer>
            {(['R', 'G', 'B'] as const).map((channel) => {
              const Func = `feFunc${channel}` as const
              return <Func key={channel} type="table" tableValues="0.04 0.2 0.25 0.265 0.27" />
            })}
          </feComponentTransfer>
        </filter>
      </svg>
      <div className="absolute inset-0" style={{ filter: `blur(72px) saturate(2.2) url(#${toneId})` }}>
        {layers.map((layer) => (
          <img
            key={layer}
            src={toLocalAtlasMediaUrl(layer, 160)}
            alt=""
            decoding="async"
            draggable={false}
          />
        ))}
      </div>
    </div>
  )
}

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
    <div data-testid={testId} className="flex items-start gap-3 rounded-xl bg-card px-4 py-2.5 text-body-sm shadow-card">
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
      className={`font-estreita inline-block max-w-full truncate rounded-md px-2 text-[13px] font-bold leading-6 text-tinta ${className}`}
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
            <span aria-hidden className={`h-2.5 w-4 rounded-[3px] ${item.swatch}`} />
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
      className={`block h-1.5 overflow-hidden rounded-full bg-elevated ${className}`}
    >
      <span className="block h-full rounded-full bg-accent transition-[width] duration-300 ease-out" style={{ width: `${percent}%` }} />
    </span>
  )
}
