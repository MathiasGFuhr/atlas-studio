import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type DragEvent as ReactDragEvent,
} from 'react'
import {
  Bookmark,
  Heart,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import {
  AtlasMotion,
  ATLAS_MOTION_GENRES,
  defaultPropertiesForModel,
  ensureMotionModelLoaded,
  motionCatalog,
  motionModelMetaById,
  normalizeMotionProperties,
  parseMotionPresetJson,
  releaseCanvasMemory,
  type AtlasMotionGenre,
  type AtlasMotionKind,
  type AtlasMotionModelMeta,
  type AtlasMotionProperties,
  type AtlasMotionSavedPreset,
} from '@shared/editor/atlasMotion'
import { ensureMotionFontLoaded } from '../../lib/editor/atlasMotion/fontCache'
import {
  buildThumbCacheKey,
  getCachedMotionThumbnail,
  requestMotionThumbnail,
} from '../../lib/editor/atlasMotion/thumbnailCache'
import { motionUserLibraryStore } from '../../lib/editor/atlasMotion/userLibraryStore'
import {
  EDITOR_MOTION_PRESET_DRAG_TYPE,
  EDITOR_TEXT_DRAG_TYPE,
} from '../../lib/editor/editorMedia'
import { cn } from '../../lib/utils'

export type MotionSelectionPayload = {
  templateId: string
  properties?: Partial<AtlasMotionProperties>
  presetId?: string | null
  presetName?: string | null
}

type LibraryTab = 'Todos' | AtlasMotionGenre | 'Favoritos' | 'Salvos'
type KindFilter = 'Todos' | AtlasMotionKind

const KIND_FILTERS: ReadonlyArray<{ id: KindFilter; label: string }> = [
  { id: 'Todos', label: 'Todos' },
  { id: 'Abertura', label: 'Aberturas' },
  { id: 'Encerramento', label: 'Encerramentos' },
  { id: 'Créditos', label: 'Créditos' },
]

const CARD_FOOTER_HEIGHT = 48
const GRID_GAP = 10
const GRID_PADDING_X = 12
const GRID_PADDING_Y = 8
const OVERSCAN_ROWS = 3
const HOVER_CANVAS_W = 320
const HOVER_CANVAS_H = 180

const STAGE_BG_STYLE = {
  backgroundImage:
    'radial-gradient(circle at 50% 38%, rgba(34, 46, 66, 0.55), rgba(11, 14, 19, 0.98) 78%), repeating-conic-gradient(rgba(255,255,255,0.02) 0% 25%, transparent 0% 50%)',
  backgroundSize: '100% 100%, 14px 14px',
} as const

/**
 * Canvas efêmero montado APENAS no card sob o cursor (1 por vez em toda a biblioteca).
 * Reproduz a animação real do AtlasMotion e libera o buffer ao sair com o mouse.
 */
function HoverMotionPreview({
  templateId,
  customProps,
  restartToken,
}: {
  templateId: string
  customProps?: Partial<AtlasMotionProperties> | null
  restartToken: number
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    canvas.width = HOVER_CANVAS_W
    canvas.height = HOVER_CANVAS_H
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    let cancelled = false
    let rafId = 0

    const meta = motionModelMetaById(templateId)
    const base = defaultPropertiesForModel(meta?.options)
    const props = customProps ? normalizeMotionProperties(customProps, base) : base
    const duration = Math.max(0.5, props.duration || 7)

    void (async () => {
      const ok = await ensureMotionModelLoaded(templateId)
      if (!ok || cancelled) return
      if (props.font) {
        await ensureMotionFontLoaded(props.font)
      }
      if (cancelled) return

      const origin = performance.now()
      const tick = (now: number) => {
        if (cancelled) return
        const elapsed = ((now - origin) / 1000) % duration
        const seconds = Math.min(duration - 0.02, Math.max(0.04, elapsed))
        AtlasMotion.renderAt(ctx, templateId, props, seconds)
        rafId = requestAnimationFrame(tick)
      }
      rafId = requestAnimationFrame(tick)
    })()

    return () => {
      cancelled = true
      if (rafId) cancelAnimationFrame(rafId)
      releaseCanvasMemory(canvas)
    }
  }, [customProps, restartToken, templateId])

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 h-full w-full object-contain"
    />
  )
}

const MotionModelCard = memo(function MotionModelCard({
  model,
  preset,
  selected,
  isFavorite,
  onSelect,
  onInsert,
  onToggleFavorite,
  onDeletePreset,
}: {
  model: AtlasMotionModelMeta
  preset?: AtlasMotionSavedPreset | null
  selected: boolean
  isFavorite: boolean
  onSelect: () => void
  onInsert: () => void
  onToggleFavorite: () => void
  onDeletePreset?: () => void
}) {
  const customProps = preset?.properties ?? null
  const cacheKey = useMemo(
    () => buildThumbCacheKey(model.id, customProps),
    [customProps, model.id],
  )
  const [thumbUrl, setThumbUrl] = useState<string | null>(() => getCachedMotionThumbnail(cacheKey))
  const [hovered, setHovered] = useState(false)
  const [restartToken, setRestartToken] = useState(0)

  useEffect(() => {
    const cached = getCachedMotionThumbnail(cacheKey)
    if (cached) {
      setThumbUrl(cached)
      return
    }
    setThumbUrl(null)
    return requestMotionThumbnail(model.id, customProps, (url) => {
      setThumbUrl(url)
    })
  }, [cacheKey, customProps, model.id])

  const handleDragStart = useCallback(
    (event: ReactDragEvent<HTMLDivElement>) => {
      if (preset) {
        event.dataTransfer.setData(
          EDITOR_MOTION_PRESET_DRAG_TYPE,
          JSON.stringify({
            presetId: preset.id,
            templateId: preset.templateId,
            properties: preset.properties,
          }),
        )
      }
      event.dataTransfer.setData(EDITOR_TEXT_DRAG_TYPE, model.id)
      event.dataTransfer.effectAllowed = 'copy'
    },
    [model.id, preset],
  )

  const duration = preset?.properties.duration ?? model.options?.duration ?? 7
  const displayName = preset ? preset.name : model.name

  return (
    <div
      role="button"
      tabIndex={0}
      draggable
      onDragStart={handleDragStart}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onClick={() => {
        setRestartToken((n) => n + 1)
        onSelect()
      }}
      onDoubleClick={(event) => {
        event.stopPropagation()
        onInsert()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          onInsert()
        } else if (event.key === ' ') {
          event.preventDefault()
          setRestartToken((n) => n + 1)
          onSelect()
        }
      }}
      title={`${displayName} (${model.id}) — ${model.genre} · ${model.category} · ${model.kind}\nClique para pré-visualizar desde 0:00 · Duplo clique, botão + ou arraste para adicionar à timeline`}
      className={cn(
        'group relative flex min-w-0 flex-col overflow-hidden rounded-[5px] border bg-card text-left transition-colors select-none cursor-grab active:cursor-grabbing outline-none',
        selected
          ? 'border-accent ring-1 ring-accent/45'
          : 'border-border hover:border-border-strong',
      )}
    >
      <div className="relative aspect-video w-full overflow-hidden bg-overlay" style={STAGE_BG_STYLE}>
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt=""
            draggable={false}
            className={cn(
              'pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity duration-150',
              hovered ? 'opacity-0' : 'opacity-100',
            )}
          />
        ) : (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center px-2 text-center">
            <span className="line-clamp-2 text-[10px] font-medium text-white/45">
              {preset?.properties.title || model.options?.title || model.name}
            </span>
          </div>
        )}

        {hovered ? (
          <HoverMotionPreview
            templateId={model.id}
            customProps={customProps}
            restartToken={restartToken}
          />
        ) : null}

        <span className="pointer-events-none absolute left-1.5 top-1.5 flex items-center gap-1 rounded-[3px] bg-black/75 px-1.5 py-0.5 text-[9px] font-medium text-white/90">
          {hovered || selected ? <Play className="h-2.5 w-2.5 fill-current text-accent" /> : null}
          <span>{model.kind}</span>
          <span className="font-mono text-white/60">· {model.id}</span>
        </span>

        <div className="absolute right-1.5 top-1.5 flex items-center gap-1">
          {onDeletePreset ? (
            <button
              type="button"
              title="Excluir modelo salvo"
              onClick={(event) => {
                event.stopPropagation()
                onDeletePreset()
              }}
              className="flex h-5 w-5 items-center justify-center rounded bg-black/75 text-white/75 opacity-0 transition-opacity hover:bg-danger hover:text-white group-hover:opacity-100"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          ) : (
            <button
              type="button"
              title={isFavorite ? 'Remover dos favoritos' : 'Adicionar aos favoritos'}
              onClick={(event) => {
                event.stopPropagation()
                onToggleFavorite()
              }}
              className={cn(
                'flex h-5 w-5 items-center justify-center rounded bg-black/75 transition-opacity',
                isFavorite
                  ? 'text-rose-400 opacity-100'
                  : 'text-white/75 opacity-0 hover:text-white group-hover:opacity-100',
              )}
            >
              <Heart className={cn('h-3 w-3', isFavorite && 'fill-current')} />
            </button>
          )}
        </div>
      </div>

      <div
        className="flex items-center gap-1.5 px-2 py-1.5"
        style={{ height: CARD_FOOTER_HEIGHT }}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-[11px] font-semibold leading-tight text-text">
            {displayName}
          </p>
          <p className="mt-0.5 truncate text-[10px] leading-tight text-muted-2">
            {model.genre} · {model.category} · {duration}s
          </p>
        </div>
        <button
          type="button"
          title="Adicionar à timeline"
          onClick={(event) => {
            event.stopPropagation()
            onInsert()
          }}
          className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded bg-elevated text-accent transition-colors hover:bg-accent hover:text-on-accent"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
})

type VirtualItem =
  | { key: string; kind: 'catalog'; model: AtlasMotionModelMeta }
  | { key: string; kind: 'preset'; model: AtlasMotionModelMeta; preset: AtlasMotionSavedPreset }

export function TextLibraryPanel({
  selectedModelId,
  selectedPresetId,
  onSelectModel,
  onInsertModel,
  onImportPresetError,
  onImportPresetSuccess,
}: {
  selectedModelId?: string | null
  selectedPresetId?: string | null
  onSelectModel: (payload: MotionSelectionPayload) => void
  onInsertModel: (payload: MotionSelectionPayload) => void
  onImportPresetError?: (message: string) => void
  onImportPresetSuccess?: (name: string) => void
}) {
  const [tab, setTab] = useState<LibraryTab>('Todos')
  const [kindFilter, setKindFilter] = useState<KindFilter>('Todos')
  const [subcategory, setSubcategory] = useState<string>('')
  const [query, setQuery] = useState('')
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewport, setViewport] = useState({ width: 320, height: 520 })

  const catalogVersion = useSyncExternalStore(
    motionCatalog.subscribe,
    () => motionCatalog.size(),
  )
  const userLib = useSyncExternalStore(
    motionUserLibraryStore.subscribe,
    motionUserLibraryStore.getSnapshot,
  )

  const genreCounts = useMemo(() => {
    void catalogVersion
    return motionCatalog.genreCounts()
  }, [catalogVersion])

  const activeGenreForScope: AtlasMotionGenre | 'Todos' =
    tab === 'Gospel' || tab === 'Country' || tab === 'Rock' || tab === 'Geral' ? tab : 'Todos'

  const kindCounts = useMemo(() => {
    void catalogVersion
    return motionCatalog.kindCounts(activeGenreForScope)
  }, [activeGenreForScope, catalogVersion])

  const subcategories = useMemo(() => {
    void catalogVersion
    return motionCatalog.categoriesForGenre(activeGenreForScope)
  }, [activeGenreForScope, catalogVersion])

  useEffect(() => {
    if (subcategory && !subcategories.includes(subcategory)) {
      setSubcategory('')
    }
  }, [subcategories, subcategory])

  const items = useMemo<VirtualItem[]>(() => {
    void catalogVersion
    if (tab === 'Salvos') {
      const q = query.trim().toLowerCase()
      const out: VirtualItem[] = []
      for (const preset of userLib.savedPresets) {
        const model = motionModelMetaById(preset.templateId)
        if (!model) continue
        if (kindFilter !== 'Todos' && model.kind !== kindFilter) continue
        if (subcategory && model.category !== subcategory) continue
        if (q) {
          const hay = `${preset.name} ${model.id} ${model.name} ${model.genre} ${model.category} ${preset.properties.title} ${preset.properties.artist}`.toLowerCase()
          if (!hay.includes(q)) continue
        }
        out.push({ key: `preset:${preset.id}`, kind: 'preset', model, preset })
      }
      return out
    }

    const filtered = motionCatalog.filter({
      genre: activeGenreForScope,
      kind: kindFilter,
      category: subcategory,
      query,
      favoriteIds: userLib.favoriteSet,
      favoritesOnly: tab === 'Favoritos',
    })
    return filtered.map((model) => ({ key: model.id, kind: 'catalog', model }))
  }, [
    activeGenreForScope,
    catalogVersion,
    kindFilter,
    query,
    subcategory,
    tab,
    userLib.favoriteSet,
    userLib.savedPresets,
  ])

  useEffect(() => {
    const node = scrollerRef.current
    if (node) {
      node.scrollTop = 0
      setScrollTop(0)
    }
  }, [tab, kindFilter, subcategory, query])

  useEffect(() => {
    const node = scrollerRef.current
    if (!node) return
    const measure = () => {
      setViewport({
        width: Math.max(180, node.clientWidth),
        height: Math.max(160, node.clientHeight),
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const handleImportPresetFile = useCallback(
    async (file: File) => {
      try {
        const text = await file.text()
        const parsed = parseMotionPresetJson(text, motionModelMetaById)
        const model = motionModelMetaById(parsed.templateId)
        const saved = motionUserLibraryStore.savePreset({
          name: parsed.name || `${model?.name ?? parsed.templateId} (Importado)`,
          templateId: parsed.templateId,
          properties: parsed.properties,
        })
        setTab('Salvos')
        onSelectModel({
          templateId: saved.templateId,
          properties: saved.properties,
          presetId: saved.id,
          presetName: saved.name,
        })
        onImportPresetSuccess?.(saved.name)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Falha ao importar preset JSON.'
        onImportPresetError?.(message)
      }
    },
    [onImportPresetError, onImportPresetSuccess, onSelectModel],
  )

  const innerWidth = Math.max(140, viewport.width - GRID_PADDING_X * 2)
  const colWidth = Math.max(64, (innerWidth - GRID_GAP) / 2)
  const thumbHeight = Math.round((colWidth * 9) / 16)
  const cardHeight = thumbHeight + CARD_FOOTER_HEIGHT + 2
  const rowStride = cardHeight + GRID_GAP
  const totalRows = Math.ceil(items.length / 2)
  const totalHeight =
    totalRows > 0 ? totalRows * rowStride - GRID_GAP + GRID_PADDING_Y * 2 : 0

  const startRow = Math.max(0, Math.floor((scrollTop - GRID_PADDING_Y) / rowStride) - OVERSCAN_ROWS)
  const endRow = Math.min(
    totalRows - 1,
    Math.ceil((scrollTop + viewport.height - GRID_PADDING_Y) / rowStride) + OVERSCAN_ROWS,
  )

  const visibleRows: Array<{ rowIndex: number; left: VirtualItem; right?: VirtualItem }> = []
  if (totalRows > 0 && startRow <= endRow) {
    for (let r = startRow; r <= endRow; r += 1) {
      const idx = r * 2
      const left = items[idx]
      if (!left) continue
      visibleRows.push({ rowIndex: r, left, right: items[idx + 1] })
    }
  }

  const tabs: Array<{ id: LibraryTab; label: string; count: number }> = [
    { id: 'Todos', label: 'Todos', count: genreCounts.Todos },
    ...ATLAS_MOTION_GENRES.map((genre) => ({
      id: genre as LibraryTab,
      label: genre,
      count: genreCounts[genre],
    })),
    { id: 'Favoritos', label: 'Favoritos', count: userLib.favoriteIds.length },
    { id: 'Salvos', label: 'Salvos', count: userLib.savedPresets.length },
  ]

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-[43px] shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <span className="text-xs font-semibold text-text">Texto</span>
        <span className="text-[11px] tabular-nums text-muted-2">
          {items.length === genreCounts.Todos && tab === 'Todos'
            ? `${items.length} itens`
            : `${items.length} / ${genreCounts.Todos} itens`}
        </span>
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

        <div className="flex flex-wrap gap-1">
          {tabs.map((item) => {
            const active = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={cn(
                  'inline-flex items-center gap-1 rounded-[4px] px-2 py-1 text-[11px] font-medium transition-colors',
                  active
                    ? 'bg-accent-subtle text-accent font-semibold'
                    : 'text-muted hover:bg-hover hover:text-text',
                )}
              >
                {item.id === 'Favoritos' ? <Heart className="h-2.5 w-2.5" /> : null}
                {item.id === 'Salvos' ? <Bookmark className="h-2.5 w-2.5" /> : null}
                <span>{item.label}</span>
                <span className="tabular-nums text-[9px] opacity-70">{item.count}</span>
              </button>
            )
          })}
        </div>

        <div className="grid grid-cols-4 gap-0.5 rounded-[4px] border border-border-soft bg-input p-0.5">
          {KIND_FILTERS.map((kf) => {
            const active = kindFilter === kf.id
            const count = kindCounts[kf.id]
            return (
              <button
                key={kf.id}
                type="button"
                title={`${kf.label} (${count})`}
                onClick={() => setKindFilter(kf.id)}
                className={cn(
                  'truncate rounded-[3px] px-1 py-1 text-[10px] font-semibold transition-colors',
                  active ? 'bg-accent-subtle text-accent' : 'text-muted-2 hover:text-text',
                )}
              >
                {kf.label}
              </button>
            )
          })}
        </div>

        <div className="flex items-center gap-1.5">
          <select
            value={subcategory}
            onChange={(event) => setSubcategory(event.target.value)}
            aria-label="Filtrar por coleção"
            className="min-w-0 flex-1 rounded-[4px] border border-border bg-input px-2 py-1.5 text-[11px] text-text outline-none focus:border-accent"
          >
            <option value="">Todas as coleções ({subcategories.length})</option>
            {subcategories.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0]
              event.currentTarget.value = ''
              if (file) void handleImportPresetFile(file)
            }}
          />
          <button
            type="button"
            title="Importar modelo personalizado (.json)"
            onClick={() => fileInputRef.current?.click()}
            className="flex h-[29px] shrink-0 items-center gap-1 rounded-[4px] border border-border bg-elevated px-2 text-[10px] font-semibold text-muted hover:bg-hover hover:text-text"
          >
            <Upload className="h-3 w-3" />
            JSON
          </button>
        </div>
      </div>

      <div
        ref={scrollerRef}
        onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        {items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-4 py-10 text-center">
            <p className="text-xs font-medium text-text">
              {tab === 'Favoritos'
                ? 'Nenhum modelo favoritado ainda.'
                : tab === 'Salvos'
                  ? 'Nenhum modelo personalizado salvo.'
                  : 'Nenhum item encontrado.'}
            </p>
            <p className="text-[11px] leading-relaxed text-muted-2">
              {tab === 'Favoritos'
                ? 'Passe o mouse em qualquer modelo e clique no coração para guardar aqui.'
                : tab === 'Salvos'
                  ? 'Personalize um texto no inspetor direito e clique em “Salvar” ou importe um arquivo JSON.'
                  : 'Limpe a busca ou altere a coleção para explorar os 338 modelos.'}
            </p>
          </div>
        ) : (
          <div className="relative w-full" style={{ height: totalHeight }}>
            {visibleRows.map(({ rowIndex, left, right }) => {
              const top = GRID_PADDING_Y + rowIndex * rowStride
              return (
                <div
                  key={`row-${rowIndex}`}
                  className="absolute grid grid-cols-2"
                  style={{
                    top,
                    left: GRID_PADDING_X,
                    right: GRID_PADDING_X,
                    gap: GRID_GAP,
                  }}
                >
                  <MotionModelCard
                    key={left.key}
                    model={left.model}
                    preset={left.kind === 'preset' ? left.preset : null}
                    selected={
                      left.kind === 'preset'
                        ? selectedPresetId === left.preset.id
                        : !selectedPresetId && selectedModelId === left.model.id
                    }
                    isFavorite={userLib.favoriteSet.has(left.model.id)}
                    onSelect={() =>
                      onSelectModel(
                        left.kind === 'preset'
                          ? {
                              templateId: left.preset.templateId,
                              properties: left.preset.properties,
                              presetId: left.preset.id,
                              presetName: left.preset.name,
                            }
                          : { templateId: left.model.id },
                      )
                    }
                    onInsert={() =>
                      onInsertModel(
                        left.kind === 'preset'
                          ? {
                              templateId: left.preset.templateId,
                              properties: left.preset.properties,
                              presetId: left.preset.id,
                              presetName: left.preset.name,
                            }
                          : { templateId: left.model.id },
                      )
                    }
                    onToggleFavorite={() => motionUserLibraryStore.toggleFavorite(left.model.id)}
                    onDeletePreset={
                      left.kind === 'preset'
                        ? () => motionUserLibraryStore.removePreset(left.preset.id)
                        : undefined
                    }
                  />
                  {right ? (
                    <MotionModelCard
                      key={right.key}
                      model={right.model}
                      preset={right.kind === 'preset' ? right.preset : null}
                      selected={
                        right.kind === 'preset'
                          ? selectedPresetId === right.preset.id
                          : !selectedPresetId && selectedModelId === right.model.id
                      }
                      isFavorite={userLib.favoriteSet.has(right.model.id)}
                      onSelect={() =>
                        onSelectModel(
                          right.kind === 'preset'
                            ? {
                                templateId: right.preset.templateId,
                                properties: right.preset.properties,
                                presetId: right.preset.id,
                                presetName: right.preset.name,
                              }
                            : { templateId: right.model.id },
                        )
                      }
                      onInsert={() =>
                        onInsertModel(
                          right.kind === 'preset'
                            ? {
                                templateId: right.preset.templateId,
                                properties: right.preset.properties,
                                presetId: right.preset.id,
                                presetName: right.preset.name,
                              }
                            : { templateId: right.model.id },
                        )
                      }
                      onToggleFavorite={() => motionUserLibraryStore.toggleFavorite(right.model.id)}
                      onDeletePreset={
                        right.kind === 'preset'
                          ? () => motionUserLibraryStore.removePreset(right.preset.id)
                          : undefined
                      }
                    />
                  ) : (
                    <div aria-hidden />
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
