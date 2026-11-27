import { useMemo, useState } from 'react'
import { Ban, Check, Plus, Search, Trash2, X } from 'lucide-react'
import {
  EDITOR_TRANSITIONS,
  EDITOR_TRANSITION_CATEGORY_LABEL,
  EDITOR_TRANSITION_CATEGORY_ORDER,
  editorTransitionById,
  editorTransitionsByCategory,
  type EditorTransitionCategory,
  type EditorTransitionId,
} from '@shared/editor/transitionsCatalog'
import { formatTimecode } from '@shared/editor/types'
import { cn } from '../../lib/utils'

type CategoryFilter = EditorTransitionCategory | 'all'

export type AppliedTransitionItem = {
  clipId: string
  clipLabel: string
  transitionId: string
  transitionLabel: string
  start: number
  end: number
  duration: number
  locked: boolean
}

type Props = {
  activeTransitionId?: string | null
  appliedTransitions?: AppliedTransitionItem[]
  fps?: number
  onPickTransition?: (id: EditorTransitionId) => void
  onClearTransition?: () => void
  onRemoveClipTransition?: (clipId: string) => void
  onClearAllTransitions?: () => void
  onFocusClip?: (clipId: string, time: number) => void
}

export function TransitionsLibraryPanel({
  activeTransitionId,
  appliedTransitions = [],
  fps = 30,
  onPickTransition,
  onClearTransition,
  onRemoveClipTransition,
  onClearAllTransitions,
  onFocusClip,
}: Props) {
  const [category, setCategory] = useState<CategoryFilter>('all')
  const [query, setQuery] = useState('')
  const items = useMemo(() => {
    const base = category === 'all' ? EDITOR_TRANSITIONS : editorTransitionsByCategory(category)
    const q = query.trim().toLowerCase()
    if (!q) return base
    return base.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.glName.toLowerCase().includes(q),
    )
  }, [category, query])

  const transitionCount = appliedTransitions.length

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-[43px] shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <span className="text-xs font-semibold text-text">Transições</span>
        <span className="text-[11px] tabular-nums text-muted-2">{items.length} itens</span>
      </div>

      <div className="shrink-0 space-y-2 border-b border-border-soft px-3 pb-2.5 pt-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-2" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Pesquisar transição…"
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

        <div className="flex items-center gap-1.5">
          <select
            value={category}
            onChange={(event) => setCategory(event.target.value as CategoryFilter)}
            aria-label="Filtrar coleção de transições"
            className="min-w-0 flex-1 rounded-[4px] border border-border bg-input px-2 py-1.5 text-[11px] text-text outline-none focus:border-accent"
          >
            <option value="all">Todas as coleções ({EDITOR_TRANSITIONS.length})</option>
            {EDITOR_TRANSITION_CATEGORY_ORDER.map((id) => (
              <option key={id} value={id}>
                {EDITOR_TRANSITION_CATEGORY_LABEL[id]} ({editorTransitionsByCategory(id).length})
              </option>
            ))}
          </select>

          {transitionCount > 0 && onClearAllTransitions ? (
            <button
              type="button"
              title="Remover todas as transições da timeline"
              onClick={onClearAllTransitions}
              className="inline-flex h-[29px] shrink-0 items-center gap-1 rounded-[4px] border border-danger/30 bg-danger/10 px-2 text-[10px] font-semibold text-danger hover:bg-danger/20"
            >
              <Trash2 className="h-3 w-3" />
              Limpar ({transitionCount})
            </button>
          ) : null}
        </div>
      </div>

      {transitionCount > 0 ? (
        <div className="max-h-32 shrink-0 space-y-1 overflow-y-auto border-b border-border-soft bg-elevated/35 px-3 py-2">
          <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-2">
            Aplicadas na timeline ({transitionCount})
          </p>
          {appliedTransitions.map((item) => (
            <div
              key={item.clipId}
              className="flex items-center gap-1.5 rounded-[4px] border border-border-soft bg-card px-2 py-1"
            >
              <button
                type="button"
                title="Ir para esta transição na timeline"
                onClick={() => onFocusClip?.(item.clipId, Math.max(item.start, item.end - item.duration))}
                className="min-w-0 flex-1 text-left hover:text-accent"
              >
                <p className="truncate text-[10px] font-semibold text-text">
                  {editorTransitionById(item.transitionId)?.label ?? item.transitionLabel} · {item.duration.toFixed(1)}s
                </p>
                <p className="truncate text-[9px] tabular-nums text-muted-2">
                  {item.clipLabel} · {formatTimecode(item.end, fps)}
                  {item.locked ? ' · faixa travada' : ''}
                </p>
              </button>
              {onRemoveClipTransition ? (
                <button
                  type="button"
                  disabled={item.locked}
                  title={item.locked ? 'Destrave a faixa para remover' : 'Remover esta transição'}
                  onClick={() => onRemoveClipTransition(item.clipId)}
                  className="flex h-5 w-5 shrink-0 items-center justify-center rounded text-muted-2 hover:bg-danger/15 hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <X className="h-3 w-3" />
                </button>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 pb-3 pt-2">
        {items.length === 0 ? (
          <p className="py-8 text-center text-[11px] text-muted-2">Nenhuma transição encontrada.</p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {onClearTransition ? (
              <button
                type="button"
                title="Remover transição do clipe selecionado"
                onClick={onClearTransition}
                className={cn(
                  'flex flex-col items-center justify-center gap-1.5 rounded-[5px] border px-2.5 py-3 text-center transition-colors',
                  !activeTransitionId
                    ? 'border-accent/60 bg-elevated text-text'
                    : 'border-border bg-card text-muted-2 hover:border-danger/40 hover:bg-danger/10 hover:text-danger',
                )}
              >
                <Ban className="h-4 w-4" />
                <span className="text-[11px] font-semibold">Nenhuma</span>
                <span className="text-[9px] leading-tight opacity-75">Corte seco</span>
              </button>
            ) : null}
            {items.map((item) => {
              const active = activeTransitionId === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  title={active ? `${item.label} — ativa (clique para remover)` : item.description}
                  aria-pressed={active}
                  onClick={() => onPickTransition?.(item.id)}
                  className={cn(
                    'group flex min-w-0 flex-col overflow-hidden rounded-[5px] border bg-card text-left transition-colors',
                    active
                      ? 'border-accent ring-1 ring-accent/45'
                      : 'border-border hover:border-border-strong',
                  )}
                >
                  <div
                    className="relative flex aspect-video w-full items-center justify-center overflow-hidden bg-overlay"
                    style={{
                      backgroundImage:
                        'linear-gradient(115deg, rgba(43,66,99,0.75) 0%, rgba(43,66,99,0.75) 47%, rgba(53,191,155,0.45) 50%, rgba(28,39,49,0.92) 53%, rgba(28,39,49,0.92) 100%)',
                    }}
                  >
                    <span className="pointer-events-none absolute left-1.5 top-1.5 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[9px] font-medium text-white/90">
                      {item.defaultDuration.toFixed(1)}s
                    </span>
                    {active ? (
                      <span className="pointer-events-none absolute right-1.5 top-1.5 rounded-[3px] bg-accent px-1.5 py-0.5 text-[9px] font-semibold text-on-accent">
                        Ativa
                      </span>
                    ) : null}
                    <span className="px-2 text-center text-[10px] font-medium text-white/80 line-clamp-2">
                      {item.description}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 px-2 py-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[11px] font-semibold leading-tight text-text">
                        {item.label}
                      </p>
                      <p className="mt-0.5 truncate text-[10px] leading-tight text-muted-2">
                        {EDITOR_TRANSITION_CATEGORY_LABEL[item.category]}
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
                </button>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
