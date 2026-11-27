import { useMemo, useState, type CSSProperties } from 'react'
import { Check, Plus, Search, X } from 'lucide-react'
import {
  EDITOR_EFFECTS,
  EDITOR_EFFECT_CATEGORY_LABEL,
  EDITOR_EFFECT_CATEGORY_ORDER,
  type EditorEffectCategory,
  type EditorEffectDef,
  type EditorEffectId,
} from '@shared/editor/effectsCatalog'
import { EDITOR_EFFECT_DRAG_TYPE } from '../../lib/editor/editorMedia'
import { cn } from '../../lib/utils'

const PREVIEW_BG =
  'radial-gradient(circle at 24% 34%, rgba(251, 224, 165, 0.55), transparent 52%), radial-gradient(circle at 82% 30%, rgba(145, 196, 249, 0.5), transparent 54%), linear-gradient(155deg, #162333 0%, #243347 48%, #0e141d 100%)'

function EffectPreviewCard({
  effect,
  active,
  onPick,
}: {
  effect: EditorEffectDef
  active?: boolean
  onPick?: (id: EditorEffectId) => void
}) {
  return (
    <div
      role="button"
      tabIndex={0}
      title={
        active
          ? `${effect.label} — ativo na timeline (clique para remover)`
          : `${effect.label} — ${effect.description}`
      }
      aria-pressed={active}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.setData(EDITOR_EFFECT_DRAG_TYPE, effect.id)
        event.dataTransfer.effectAllowed = 'copy'
      }}
      onClick={() => onPick?.(effect.id)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onPick?.(effect.id)
        }
      }}
      className={cn(
        'group flex min-w-0 cursor-grab flex-col overflow-hidden rounded-[5px] border bg-card text-left transition-colors active:cursor-grabbing outline-none',
        active
          ? 'border-accent ring-1 ring-accent/45'
          : 'border-border hover:border-border-strong',
      )}
    >
      <div className="relative aspect-video w-full overflow-hidden bg-overlay">
        <div
          className="absolute inset-0 transition-transform duration-500 group-hover:scale-105"
          style={{
            backgroundImage: PREVIEW_BG,
            backgroundSize: 'cover',
            filter: effect.cssFilter || 'none',
          }}
        />
        {effect.overlay ? (
          <div
            className="pointer-events-none absolute inset-0"
            style={{
              background: effect.overlay.background,
              backgroundSize: effect.overlay.backgroundSize,
              opacity: effect.overlay.opacity ?? 0.55,
              mixBlendMode: (effect.overlay.mixBlendMode as CSSProperties['mixBlendMode']) || 'screen',
              animationName: effect.overlay.animation,
              animationDuration: effect.overlay.animationDuration || '8s',
              animationTimingFunction: 'linear',
              animationIterationCount: 'infinite',
            }}
          />
        ) : null}

        <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[9px] font-medium text-white/90">
          FX{effect.source === 'pixi' ? ' · Pixi' : effect.source === 'react-bits' ? ' · Bits' : ''}
        </span>

        {active ? (
          <span className="pointer-events-none absolute right-1.5 top-1.5 rounded-[3px] bg-accent px-1.5 py-0.5 text-[9px] font-semibold text-on-accent">
            Ativo
          </span>
        ) : null}
      </div>

      <div className="flex items-center gap-1.5 px-2 py-1.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-semibold leading-tight text-text">
            {effect.label}
          </p>
          <p className="mt-0.5 truncate text-[10px] leading-tight text-muted-2">
            {EDITOR_EFFECT_CATEGORY_LABEL[effect.category]}
          </p>
        </div>
        <span
          aria-hidden
          className={cn(
            'ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded transition-colors',
            active
              ? 'bg-accent text-on-accent'
              : 'bg-elevated text-accent group-hover:bg-accent group-hover:text-on-accent',
          )}
        >
          {active ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
        </span>
      </div>
    </div>
  )
}

type Props = {
  activeEffectIds?: string[]
  onPickEffect?: (id: EditorEffectId, options?: { applyToAll?: boolean }) => void
}

export function EffectsLibraryPanel({ activeEffectIds = [], onPickEffect }: Props) {
  const [category, setCategory] = useState<'all' | EditorEffectCategory>('all')
  const [query, setQuery] = useState('')
  const [applyToAll, setApplyToAll] = useState(true)
  const active = useMemo(() => new Set(activeEffectIds), [activeEffectIds])

  const items = useMemo(() => {
    const q = query.trim().toLowerCase()
    return EDITOR_EFFECTS.filter((effect) => {
      if (category !== 'all' && effect.category !== category) return false
      if (!q) return true
      return (
        effect.label.toLowerCase().includes(q) ||
        effect.description.toLowerCase().includes(q) ||
        EDITOR_EFFECT_CATEGORY_LABEL[effect.category].toLowerCase().includes(q)
      )
    })
  }, [category, query])

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-[43px] shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <span className="text-xs font-semibold text-text">Efeitos</span>
        <span className="text-[11px] tabular-nums text-muted-2">{items.length} itens</span>
      </div>

      <div className="shrink-0 space-y-2 border-b border-border-soft px-3 pb-2.5 pt-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-2" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Pesquisar na biblioteca…"
            className="w-full rounded-[4px] border border-border bg-input py-1.5 pl-8 pr-7 text-[11px] text-text outline-none placeholder:text-muted-2 focus:border-accent"
          />
          {query ? (
            <button
              type="button"
              title="Limpar busca"
              onClick={() => setQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-2 hover:text-text"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>

        <select
          value={category}
          onChange={(event) => setCategory(event.target.value as 'all' | EditorEffectCategory)}
          aria-label="Filtrar coleção de efeitos"
          className="w-full rounded-[4px] border border-border bg-input px-2 py-1.5 text-[11px] text-text outline-none focus:border-accent"
        >
          <option value="all">Todas as coleções ({EDITOR_EFFECTS.length})</option>
          {EDITOR_EFFECT_CATEGORY_ORDER.map((id) => (
            <option key={id} value={id}>
              {EDITOR_EFFECT_CATEGORY_LABEL[id]}
            </option>
          ))}
        </select>

        <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[4px] border border-border-soft bg-elevated/60 px-2.5 py-1.5">
          <span className="min-w-0 text-[11px] text-muted">
            Aplicar do início ao fim da timeline
          </span>
          <input
            type="checkbox"
            checked={applyToAll}
            onChange={(event) => setApplyToAll(event.target.checked)}
            className="h-3.5 w-3.5 shrink-0 accent-[var(--color-accent)]"
          />
        </label>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-2">
        {items.length === 0 ? (
          <p className="py-8 text-center text-[11px] text-muted-2">Nenhum efeito encontrado.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {items.map((effect) => (
              <EffectPreviewCard
                key={effect.id}
                effect={effect}
                active={active.has(effect.id)}
                onPick={(id) => onPickEffect?.(id, { applyToAll })}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
