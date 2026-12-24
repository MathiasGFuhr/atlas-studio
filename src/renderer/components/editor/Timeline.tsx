import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  Eye,
  EyeOff,
  Film,
  GripVertical,
  Lock,
  Monitor,
  Music2,
  Smartphone,
  Sparkles,
  Trash2,
  Type,
  Unlock,
  Volume2,
  VolumeX,
} from 'lucide-react'
import {
  formatDuration,
  formatTimecode,
  type EditorAsset,
  type EditorClip,
  type EditorTimeline,
  type EditorTrack,
  type EditorTrackKind,
} from '@shared/editor/types'
import {
  clientXToTimelineTime,
  collectShortSnapCandidates,
  dragShortEndHandle,
  dragShortRegion,
  dragShortStartHandle,
  timelineRangePixelBox,
  type ShortSelectionRange,
  type TimelineRangeExportFormat,
} from '@shared/editor/shortSelection'
import {
  addTrack,
  clipDuration,
  clipEnd,
  findClip,
  findTrack,
  isTrackRemovable,
  moveClip,
  moveTrack,
  removeTrack,
  snapCandidates,
  snapTime,
  timelineDuration,
  trimClip,
  updateTrack,
} from '@shared/editor/timelineOps'
import {
  beatSnap,
  projectMusicGrid,
  snapClipStartToMusic,
  snapTimeToMusic,
  visibleBeats,
  type BeatSnap,
  type EditorMusicGrid,
} from '@shared/editor/musicGrid'
import type { AtlasMotionProperties } from '@shared/editor/atlasMotion'
import type { PlaybackStore } from '../../lib/editor/playbackStore'
import {
  EDITOR_ASSET_DRAG_TYPE,
  EDITOR_EFFECT_DRAG_TYPE,
  EDITOR_MOTION_PRESET_DRAG_TYPE,
  EDITOR_TEXT_DRAG_TYPE,
} from '../../lib/editor/editorMedia'
import { cn } from '../../lib/utils'
import { TimelineClipView } from './TimelineClipView'
import { TimelineNavigator } from './TimelineNavigator'
import { DownbeatGuides, MUSIC_LANE_HEIGHT, MusicLaneMarks, musicLaneLabel } from './TimelineMusicLane'
import type { MusicGridStatus } from '../../hooks/useEditorMusicGrid'
import { TIMELINE_MIN_ZOOM, TIMELINE_MAX_ZOOM, TIMELINE_HEADER_WIDTH, TIMELINE_TAIL, timelineDragDelta, edgeScrollSpeed, rulerLabel, resolveTimelineWheel, isManualTimelineScroll } from '../../lib/editor/timelineNavigation'
export { TIMELINE_MIN_ZOOM, TIMELINE_MAX_ZOOM, TIMELINE_HEADER_WIDTH } from '../../lib/editor/timelineNavigation'

const RULER_HEIGHT = 34
const SHORT_RULER_HEIGHT = 40
const ROW_HEIGHT: Record<EditorTrackKind, number> = { video: 64, audio: 58, effect: 40, text: 42 }
const COMPACT_HEIGHT: Record<EditorTrackKind, number> = { video: 46, audio: 46, effect: 32, text: 34 }
const SNAP_PX = 8
const DRAG_THRESHOLD_PX = 3
const RULER_STEPS = [0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]

type DragMode = 'move' | 'trim-start' | 'trim-end'

type DragState = {
  mode: DragMode
  origin: EditorClip
  base: EditorTimeline
  pointerX: number
  pointerY: number
  scrollLeft: number
  targetStart: number
  candidates: number[]
  beats: BeatSnap
  started: boolean
  newTrackAbove: boolean
}

type DropHint = { trackId: string | null; time: number; zone?: 'top' | 'bottom' }

type MarqueeState = {
  x1: number
  y1: number
  x2: number
  y2: number
  additive: boolean
  baseIds: string[]
}

function rectsIntersect(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}

function clipIdsInClientRect(
  root: HTMLElement,
  box: { left: number; top: number; right: number; bottom: number },
): string[] {
  const ids: string[] = []
  for (const node of root.querySelectorAll('[data-clip-id]')) {
    const id = node.getAttribute('data-clip-id')
    if (!id) continue
    const rect = node.getBoundingClientRect()
    if (rectsIntersect(box, rect)) ids.push(id)
  }
  return ids
}

const Playhead = memo(function Playhead({
  store,
  zoom,
  scrollLeft,
  onScrubStart,
}: {
  store: PlaybackStore
  zoom: number
  scrollLeft: number
  onScrubStart: (event: ReactPointerEvent) => void
}) {
  const lineRef = useRef<HTMLDivElement>(null)
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom

  useLayoutEffect(() => {
    const update = () => {
      if (lineRef.current) {
        lineRef.current.style.transform = `translateX(${store.getTime() * zoomRef.current}px)`
      }
    }
    update()
    return store.subscribe(update)
  }, [store, zoom])

  return (
    <div
      className="pointer-events-none absolute bottom-0 top-0 z-[45] overflow-hidden"
      style={{ left: TIMELINE_HEADER_WIDTH, right: 0, clipPath: `inset(0 0 0 ${Math.max(0, scrollLeft)}px)` }}
    >
      <div ref={lineRef} className="absolute bottom-0 top-0 will-change-transform">
        <div
          onPointerDown={onScrubStart}
          title="Arrastar cursor de reprodução"
          className="pointer-events-auto sticky top-0 z-10 -ml-[12px] flex h-[32px] w-[25px] cursor-ew-resize justify-center"
        >
          <div
            className="h-[15px] w-[15px] bg-accent shadow-sm"
            style={{
              clipPath: 'polygon(0 0, 100% 0, 100% 55%, 50% 100%, 0 55%)',
            }}
          />
        </div>
        <div className="pointer-events-none absolute bottom-0 left-0 top-0 w-px bg-accent" />
      </div>
    </div>
  )
})

function resolveRulerMajorStep(zoom: number): number {
  return RULER_STEPS.find((step) => step * zoom >= 78) ?? RULER_STEPS[RULER_STEPS.length - 1]
}

const Ruler = memo(function Ruler({ zoom, from, to }: { zoom: number; from: number; to: number }) {
  const major = resolveRulerMajorStep(zoom)
  const minor = (major * zoom) / 5 >= 8 ? major / 5 : major / 2
  const ticks: Array<{ time: number; isMajor: boolean }> = []
  const start = Math.max(0, Math.floor(from / minor) * minor)
  for (let time = start; time <= to + minor; time += minor) {
    const rounded = Math.round(time * 1000) / 1000
    ticks.push({
      time: rounded,
      isMajor: Math.abs(rounded / major - Math.round(rounded / major)) < 1e-6,
    })
    if (ticks.length > 2000) break
  }
  return (
    <>
      {ticks.map((tick) => (
        <div
          key={tick.time}
          className="pointer-events-none absolute inset-y-0"
          style={{ left: TIMELINE_HEADER_WIDTH + tick.time * zoom }}
        >
          {tick.isMajor ? (
            <div className="h-full border-l border-border-strong pl-1.5 pt-1 font-mono text-[11px] tabular-nums leading-none text-muted">
              {rulerLabel(tick.time, major)}
            </div>
          ) : (
            <div className="absolute bottom-0 h-1.5 w-px bg-border" />
          )}
        </div>
      ))}
    </>
  )
})

const TRACK_REORDER_DRAG_TYPE = 'application/x-atlas-track-reorder'

function TrackHeader({
  track,
  canRemove,
  removalBlocked,
  reorderHint,
  onPatch,
  onRemove,
  onReorderDragStart,
  onReorderDragOver,
  onReorderDrop,
  onReorderDragEnd,
}: {
  track: EditorTrack
  canRemove: boolean
  removalBlocked: boolean
  reorderHint: 'before' | 'after' | null
  onPatch: (patch: Partial<Pick<EditorTrack, 'muted' | 'locked' | 'hidden'>>) => void
  onRemove: () => void
  onReorderDragStart: (event: ReactDragEvent<HTMLElement>) => void
  onReorderDragOver: (event: ReactDragEvent<HTMLElement>) => void
  onReorderDrop: (event: ReactDragEvent<HTMLElement>) => void
  onReorderDragEnd: () => void
}) {
  const movable = track.kind !== 'audio'
  const Icon =
    track.kind === 'effect'
      ? Sparkles
      : track.kind === 'text'
        ? Type
        : track.kind === 'video'
          ? Film
          : Music2
  const button =
    'flex h-5 w-5 items-center justify-center rounded text-muted-2 transition-colors hover:bg-hover hover:text-text'
  const laneAccent =
    track.kind === 'effect'
      ? 'border-l-[3px] border-l-track-fx'
      : track.kind === 'text'
        ? 'border-l-[3px] border-l-track-text'
        : track.kind === 'audio'
          ? 'border-l-[3px] border-l-track-audio'
          : 'border-l-[3px] border-l-track-video'
  return (
    <div
      className={cn(
        'group/track relative flex h-full items-center gap-1 border-r border-border-soft bg-sidebar px-1.5',
        laneAccent,
      )}
      title={movable ? undefined : 'Faixa de áudio principal'}
      onDragOver={onReorderDragOver}
      onDrop={onReorderDrop}
      onDragEnd={onReorderDragEnd}
    >
      {reorderHint === 'before' ? (
        <span className="pointer-events-none absolute inset-x-1 top-0 z-10 h-0.5 rounded-full bg-accent" />
      ) : null}
      {reorderHint === 'after' ? (
        <span className="pointer-events-none absolute inset-x-1 bottom-0 z-10 h-0.5 rounded-full bg-accent" />
      ) : null}
      {movable ? (
        <button
          type="button"
          draggable
          title="Arraste para reordenar"
          aria-label={`Reordenar ${track.name}`}
          className="flex h-5 w-3.5 shrink-0 cursor-grab items-center justify-center rounded text-muted-2 hover:bg-hover hover:text-text active:cursor-grabbing"
          onDragStart={onReorderDragStart}
          onDragEnd={onReorderDragEnd}
        >
          <GripVertical className="h-3 w-3" aria-hidden />
        </button>
      ) : (
        <span className="w-3.5 shrink-0" aria-hidden />
      )}
      <Icon
        className={cn(
          'h-3.5 w-3.5 shrink-0',
          track.kind === 'effect'
            ? 'text-track-fx'
            : track.kind === 'text'
              ? 'text-track-text'
              : track.kind === 'audio'
                ? 'text-track-audio'
                : 'text-track-video',
        )}
      />
      <span className="min-w-0 flex-1 truncate text-xs font-medium text-text">
        {track.name}
      </span>
      {track.kind !== 'effect' && track.kind !== 'text' ? (
        <button
          type="button"
          title={track.muted ? 'Ativar som da faixa' : 'Silenciar faixa'}
          className={cn(button, track.muted && 'text-warning')}
          onClick={() => onPatch({ muted: !track.muted })}
        >
          {track.muted ? <VolumeX className="h-3 w-3" /> : <Volume2 className="h-3 w-3" />}
        </button>
      ) : null}
      {track.kind === 'video' || track.kind === 'effect' || track.kind === 'text' ? (
        <button
          type="button"
          title={track.hidden ? 'Mostrar faixa' : 'Ocultar faixa'}
          className={cn(button, track.hidden && 'text-warning')}
          onClick={() => onPatch({ hidden: !track.hidden })}
        >
          {track.hidden ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
        </button>
      ) : null}
      <button
        type="button"
        title={track.locked ? 'Destravar faixa' : 'Bloquear faixa'}
        className={cn(button, track.locked && 'text-warning')}
        onClick={() => onPatch({ locked: !track.locked })}
      >
        {track.locked ? <Lock className="h-3 w-3" /> : <Unlock className="h-3 w-3" />}
      </button>
      {canRemove ? (
        <button
          type="button"
          title={removalBlocked ? 'Destrave os itens bloqueados para remover a faixa' : 'Remover faixa'}
          className={cn(
            button,
            'opacity-0 transition-opacity group-hover/track:opacity-100 focus:opacity-100 hover:text-danger',
            'disabled:cursor-not-allowed disabled:hover:text-muted-2',
          )}
          disabled={removalBlocked}
          onClick={onRemove}
        >
          <Trash2 className="h-3 w-3" />
        </button>
      ) : null}
    </div>
  )
}

export type TimelineShortSelectionProps = {
  range: ShortSelectionRange
  format?: TimelineRangeExportFormat
  onChange: (next: ShortSelectionRange) => void
}

export type TimelineMusic = { source: EditorMusicGrid | null; status: MusicGridStatus }

export function Timeline({
  timeline,
  assets,
  store,
  zoom,
  onZoomChange,
  selectedIds,
  onSelect,
  snapping,
  onCommit,
  onInteractionConflict,
  onDropAsset,
  onDropFiles,
  onDropEffect,
  onDropText,
  onRemoveTransition,
  shortSelection,
  music,
}: {
  timeline: EditorTimeline
  assets: Map<string, EditorAsset>
  store: PlaybackStore
  zoom: number
  onZoomChange: (zoom: number) => void
  selectedIds: string[]
  onSelect: (ids: string[]) => void
  snapping: boolean
  onCommit: (next: EditorTimeline) => void
  onInteractionConflict?: () => void
  onDropAsset: (assetId: string, trackId: string | null, time: number) => void
  onDropFiles: (files: File[], trackId: string | null, time: number) => void
  onDropEffect?: (effectId: string, trackId: string | null, time: number) => void
  onDropText?: (
    payload: { templateId: string; properties?: Partial<AtlasMotionProperties> },
    trackId: string | null,
    time: number,
  ) => void
  onRemoveTransition?: (clipId: string) => void
  shortSelection?: TimelineShortSelectionProps | null
  /** Ausente quando as batidas estão desligadas. */
  music?: TimelineMusic | null
}) {
  const scrollerRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const topDropRef = useRef<HTMLDivElement>(null)
  const shortRulerRowRef = useRef<HTMLDivElement>(null)
  const rowRefs = useRef(new Map<string, HTMLDivElement>())
  const dragRef = useRef<DragState | null>(null)
  const draftRef = useRef<EditorTimeline | null>(null)
  const marqueeRef = useRef<MarqueeState | null>(null)
  const marqueeActiveRef = useRef(false)
  const anchorRef = useRef<{ time: number; offset: number } | null>(null)
  const prevZoomRef = useRef(zoom)
  const prevShortOpenRef = useRef(Boolean(shortSelection))
  const [following, setFollowing] = useState(true)
  const followingRef = useRef(true)
  const expectedScrollLeftRef = useRef(0)
  const [compact, setCompact] = useState(false)
  const [creatingTopTrack, setCreatingTopTrack] = useState(false)
  const onInteractionConflictRef = useRef(onInteractionConflict)
  onInteractionConflictRef.current = onInteractionConflict
  const [draft, setDraft] = useState<EditorTimeline | null>(null)
  const [marquee, setMarquee] = useState<MarqueeState | null>(null)
  const [scrollLeft, setScrollLeft] = useState(0)
  const [viewWidth, setViewWidth] = useState(800)
  const [dropHint, setDropHint] = useState<DropHint | null>(null)
  const [snapLineTime, setSnapLineTime] = useState<number | null>(null)
  const [shortDragMode, setShortDragMode] = useState<'start' | 'end' | 'region' | null>(null)
  const [reorderDragId, setReorderDragId] = useState<string | null>(null)
  const [reorderHint, setReorderHint] = useState<{ overId: string; edge: 'before' | 'after' } | null>(null)
  const scrollRafRef = useRef(0)
  const pendingScrollLeftRef = useRef(0)
  const activePointerCleanupRef = useRef<(() => void) | null>(null)

  const stopFollowing = useCallback(() => {
    if (!followingRef.current) return
    followingRef.current = false
    setFollowing(false)
  }, [])

  // Remember the actual clamped position for programmatic moves, not the requested value.
  const writeViewportLeft = useCallback((node: HTMLDivElement, left: number) => {
    node.scrollLeft = left
    expectedScrollLeftRef.current = node.scrollLeft
  }, [])

  const observeViewport = useCallback((node: HTMLDivElement) => {
    if (isManualTimelineScroll(node.scrollLeft, expectedScrollLeftRef.current)) {
      expectedScrollLeftRef.current = node.scrollLeft
      stopFollowing()
    }
  }, [stopFollowing])

  const stickyHeightRef = useRef(RULER_HEIGHT)
  stickyHeightRef.current = RULER_HEIGHT + (music && music.status !== 'no-music' ? MUSIC_LANE_HEIGHT : 0)
  const shortSelectionRef = useRef(shortSelection ?? null)
  shortSelectionRef.current = shortSelection ?? null

  const isShortOpen = Boolean(shortSelection)
  useEffect(() => {
    if (isShortOpen && !prevShortOpenRef.current) {
      requestAnimationFrame(() => {
        const node = scrollerRef.current
        const row = shortRulerRowRef.current
        if (!node || !row) return
        const visible = node.getBoundingClientRect()
        const target = row.getBoundingClientRect()
        const top = visible.top + stickyHeightRef.current
        const bottom = visible.top + node.clientHeight
        // Reveal the vertical row without jumping to the start of a wide timeline.
        if (target.bottom > bottom) node.scrollTop += target.bottom - bottom
        else if (target.top < top) node.scrollTop += target.top - top
      })
    }
    prevShortOpenRef.current = isShortOpen
  }, [isShortOpen])

  useEffect(() => {
    return () => {
      activePointerCleanupRef.current?.()
      activePointerCleanupRef.current = null
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current)
      scrollRafRef.current = 0
    }
  }, [])

  const timelineRef = useRef(timeline)
  timelineRef.current = timeline
  const selectedIdsRef = useRef(selectedIds)
  selectedIdsRef.current = selectedIds
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const snappingRef = useRef(snapping)
  snappingRef.current = snapping
  const onCommitRef = useRef(onCommit)
  onCommitRef.current = onCommit
  const onSelectRef = useRef(onSelect)
  onSelectRef.current = onSelect

  const view = draft ?? timeline
  const musicSource = music?.source ?? null
  const musicGrid = useMemo(() => (musicSource ? projectMusicGrid(view, musicSource) : null), [musicSource, view])
  const musicGridRef = useRef(musicGrid)
  musicGridRef.current = musicGrid
  const assetsRef = useRef(assets)
  assetsRef.current = assets
  const showMusicLane = Boolean(music && music.status !== 'no-music')
  const duration = timelineDuration(view)
  const laneWidth = Math.max((duration + TIMELINE_TAIL) * zoom, viewWidth - TIMELINE_HEADER_WIDTH, 1)
  const selected = useMemo(() => new Set(selectedIds), [selectedIds])
  const gridStepPx = Math.max(24, resolveRulerMajorStep(zoom) * zoom)

  const clipsByTrack = useMemo(() => {
    const map = new Map<string, EditorClip[]>()
    for (const clip of view.clips) {
      const list = map.get(clip.trackId) ?? []
      list.push(clip)
      map.set(clip.trackId, list)
    }
    return map
  }, [view.clips])

  useEffect(() => {
    const node = scrollerRef.current
    if (!node) return
    const measure = () => setViewWidth(node.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const timeFromClientX = useCallback((clientX: number) => {
    const rect = contentRef.current?.getBoundingClientRect()
    if (!rect) return 0
    return Math.max(0, (clientX - rect.left - TIMELINE_HEADER_WIDTH) / zoomRef.current)
  }, [])

  const trackAtClientY = useCallback((clientY: number): string | null => {
    for (const [trackId, node] of rowRefs.current) {
      const rect = node.getBoundingClientRect()
      if (clientY >= rect.top && clientY < rect.bottom) return trackId
    }
    return null
  }, [])

  const isAboveTracks = useCallback((clientY: number) => {
    const zone = topDropRef.current
    if (!zone) return false
    const rect = zone.getBoundingClientRect()
    return clientY >= rect.top && clientY < rect.bottom
  }, [])

  useEffect(() => {
    const node = scrollerRef.current
    if (!node) return
    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey) {
        event.preventDefault()
        if (dragRef.current || event.deltaY === 0) return
        const rect = node.getBoundingClientRect()
        const visible = Math.max(1, node.clientWidth - TIMELINE_HEADER_WIDTH)
        const offset = Math.min(visible, Math.max(0, event.clientX - rect.left - TIMELINE_HEADER_WIDTH))
        const time = (node.scrollLeft + offset) / zoomRef.current
        const factor = event.deltaY < 0 ? 1.15 : 1 / 1.15
        const next = Math.max(TIMELINE_MIN_ZOOM, Math.min(TIMELINE_MAX_ZOOM, zoomRef.current * factor))
        if (next === zoomRef.current) return
        stopFollowing()
        anchorRef.current = { time, offset }
        onZoomChange(next)
        return
      }
      const next = resolveTimelineWheel({
        deltaX: event.deltaX, deltaY: event.deltaY, deltaMode: event.deltaMode,
        shiftKey: event.shiftKey,
      }, node)
      event.preventDefault()
      if (next.left !== node.scrollLeft) {
        stopFollowing()
        writeViewportLeft(node, next.left)
      }
      if (next.top !== node.scrollTop) node.scrollTop = next.top
    }
    node.addEventListener('wheel', onWheel, { passive: false })
    return () => {
      node.removeEventListener('wheel', onWheel)
    }
  }, [onZoomChange, stopFollowing, writeViewportLeft])

  useLayoutEffect(() => {
    const node = scrollerRef.current
    if (!node) return

    const visible = Math.max(1, node.clientWidth - TIMELINE_HEADER_WIDTH)
    const anchor = anchorRef.current
    const prevZoom = prevZoomRef.current

    if (anchor) {
      anchorRef.current = null
      writeViewportLeft(node, Math.max(0, anchor.time * zoom - anchor.offset))
    } else if (prevZoom !== zoom && prevZoom > 0) {
      const cursor = store.getTime()
      const cursorOffset = cursor * prevZoom - node.scrollLeft
      const offset = cursorOffset >= 0 && cursorOffset <= visible ? cursorOffset : visible / 2
      const anchorTime = (node.scrollLeft + offset) / prevZoom
      writeViewportLeft(node, Math.max(0, anchorTime * zoom - offset))
    }

    prevZoomRef.current = zoom
    const maxScroll = Math.max(0, node.scrollWidth - node.clientWidth)
    if (node.scrollLeft > maxScroll) writeViewportLeft(node, maxScroll)
    expectedScrollLeftRef.current = node.scrollLeft
    setScrollLeft(node.scrollLeft)
  }, [zoom, laneWidth, store, writeViewportLeft])

  useEffect(
    () =>
      store.subscribe(() => {
        const node = scrollerRef.current
        if (!node || !followingRef.current || !store.isPlaying() || activePointerCleanupRef.current) return
        // The native scrollbar may already have moved before onScroll is delivered.
        observeViewport(node)
        if (!followingRef.current) return
        const x = store.getTime() * zoomRef.current
        const visible = node.clientWidth - TIMELINE_HEADER_WIDTH
        if (x < node.scrollLeft || x > node.scrollLeft + visible - 24) {
          writeViewportLeft(node, Math.max(0, x - 48))
        }
      }),
    [store, observeViewport, writeViewportLeft],
  )

  const navigate = useCallback((left: number) => {
    const node = scrollerRef.current
    if (!node) return
    stopFollowing()
    writeViewportLeft(node, left)
  }, [stopFollowing, writeViewportLeft])
  const centerCursor = useCallback(() => {
    const node = scrollerRef.current
    if (node) writeViewportLeft(node, Math.max(0, store.getTime() * zoomRef.current - (node.clientWidth - TIMELINE_HEADER_WIDTH) / 2))
  }, [store, writeViewportLeft])
  const toggleFollow = useCallback(() => {
    // Explicit re-enable accepts the current viewport even if a native scroll
    // event from the preceding manual movement is still queued.
    const node = scrollerRef.current
    if (node) expectedScrollLeftRef.current = node.scrollLeft
    followingRef.current = !followingRef.current
    setFollowing(followingRef.current)
  }, [])
  const toggleCompact = useCallback(() => setCompact(v => !v), [])

  const edgeScroll = useCallback((clientX: number) => {
    const node = scrollerRef.current
    if (!node) return false
    const rect = node.getBoundingClientRect()
    const before = node.scrollLeft
    writeViewportLeft(node, before + edgeScrollSpeed(clientX, rect.left + TIMELINE_HEADER_WIDTH, rect.left + node.clientWidth))
    return before !== node.scrollLeft
  }, [writeViewportLeft])

  const startScrub = useCallback(
    (event: ReactPointerEvent) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      activePointerCleanupRef.current?.()
      store.pause()
      store.seek(timeFromClientX(event.clientX))
      let x = event.clientX
      let frame = 0
      const tick = () => {
        if (edgeScroll(x)) store.seek(timeFromClientX(x))
        frame = requestAnimationFrame(tick)
      }
      const move = (e: PointerEvent) => { x = e.clientX; store.seek(timeFromClientX(x)) }
      const up = () => {
        cancelAnimationFrame(frame)
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        window.removeEventListener('blur', up)
        activePointerCleanupRef.current = null
      }
      activePointerCleanupRef.current = up
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
      window.addEventListener('blur', up)
      frame = requestAnimationFrame(tick)
    },
    [store, timeFromClientX, edgeScroll],
  )

  const startPan = useCallback((event: ReactPointerEvent) => {
    if (event.button !== 0 && event.button !== 1) return
    const node = scrollerRef.current
    if (!node) return
    const rect = node.getBoundingClientRect()
    if (event.clientX < rect.left + TIMELINE_HEADER_WIDTH) return
    event.preventDefault()
    event.stopPropagation()
    activePointerCleanupRef.current?.()
    const button = event.button
    const startX = event.clientX
    const startY = event.clientY
    const startScroll = node.scrollLeft
    const startTop = node.scrollTop
    let panning = false
    const target = event.currentTarget
    try {
      target.setPointerCapture(event.pointerId)
    } catch {
      /* ignore */
    }

    const move = (e: PointerEvent) => {
      if (!panning && Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD_PX) return
      panning = true
      stopFollowing()
      writeViewportLeft(node, Math.max(0, startScroll - (e.clientX - startX)))
      node.scrollTop = Math.max(0, startTop - (e.clientY - startY))
    }
    const detach = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('blur', up)
      activePointerCleanupRef.current = null
    }
    const up = (e: Event) => {
      try {
        if ('pointerId' in e && typeof (e as PointerEvent).pointerId === 'number') {
          target.releasePointerCapture((e as PointerEvent).pointerId)
        }
      } catch {
        /* already released */
      }
      if (e.type === 'pointerup' && !panning && button === 0) {
        store.pause()
        store.seek(timeFromClientX((e as PointerEvent).clientX))
      }
      detach()
    }
    activePointerCleanupRef.current = detach
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('blur', up)
  }, [store, timeFromClientX, stopFollowing, writeViewportLeft])

  const contentPointFromClient = useCallback((clientX: number, clientY: number) => {
    const rect = contentRef.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return { x: clientX - rect.left, y: clientY - rect.top }
  }, [])

  const startMarqueeOrClick = useCallback(
    (event: ReactPointerEvent) => {
      if (event.button !== 0) return
      if (event.target !== event.currentTarget) return
      event.preventDefault()
      event.stopPropagation()

      const additive = event.shiftKey || event.ctrlKey || event.metaKey
      const origin = contentPointFromClient(event.clientX, event.clientY)
      const baseIds = additive ? [...selectedIdsRef.current] : []
      marqueeActiveRef.current = false
      marqueeRef.current = {
        x1: origin.x,
        y1: origin.y,
        x2: origin.x,
        y2: origin.y,
        additive,
        baseIds,
      }
      activePointerCleanupRef.current?.()

      const move = (e: PointerEvent) => {
        const state = marqueeRef.current
        const root = contentRef.current
        if (!state || !root) return
        const point = contentPointFromClient(e.clientX, e.clientY)
        const dx = Math.abs(point.x - state.x1)
        const dy = Math.abs(point.y - state.y1)
        if (!marqueeActiveRef.current) {
          if (dx < DRAG_THRESHOLD_PX && dy < DRAG_THRESHOLD_PX) return
          marqueeActiveRef.current = true
        }
        const next: MarqueeState = { ...state, x2: point.x, y2: point.y }
        marqueeRef.current = next
        setMarquee(next)

        const rootRect = root.getBoundingClientRect()
        const left = rootRect.left + Math.min(next.x1, next.x2)
        const right = rootRect.left + Math.max(next.x1, next.x2)
        const top = rootRect.top + Math.min(next.y1, next.y2)
        const bottom = rootRect.top + Math.max(next.y1, next.y2)
        const hit = clipIdsInClientRect(root, { left, top, right, bottom })
        if (next.additive) {
          const merged = new Set(next.baseIds)
          for (const id of hit) merged.add(id)
          onSelectRef.current([...merged])
        } else {
          onSelectRef.current(hit)
        }
      }

      const up = (e: Event) => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        window.removeEventListener('blur', up)
        const wasMarquee = marqueeActiveRef.current
        marqueeRef.current = null
        marqueeActiveRef.current = false
        setMarquee(null)
        activePointerCleanupRef.current = null
        if (!wasMarquee && e.type === 'pointerup') {
          if (!additive) onSelectRef.current([])
          store.pause()
          if (e instanceof PointerEvent) store.seek(timeFromClientX(e.clientX))
        }
      }

      activePointerCleanupRef.current = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        window.removeEventListener('blur', up)
        marqueeRef.current = null
        marqueeActiveRef.current = false
        setMarquee(null)
        activePointerCleanupRef.current = null
      }
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
      window.addEventListener('blur', up)
    },
    [contentPointFromClient, store, timeFromClientX],
  )

  const musicSourceRef = useRef(musicSource)
  musicSourceRef.current = musicSource
  const sectionStarts = useCallback(() => musicGridRef.current?.sections.map((section) => section.start) ?? [], [])

  /** Clicar na faixa da música leva o cursor exatamente à batida mais próxima. */
  const seekToBeat = useCallback((event: ReactPointerEvent) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    const time = timeFromClientX(event.clientX)
    const grid = musicGridRef.current
    store.pause()
    store.seek(grid ? snapTime(time, visibleBeats(grid, zoomRef.current), Number.POSITIVE_INFINITY) : time)
  }, [store, timeFromClientX])

  const handleClipPointerDown = useCallback(
    (event: ReactPointerEvent, clip: EditorClip, mode: DragMode) => {
      if (event.button !== 0) return
      event.stopPropagation()
      store.pause()
      const currentSelected = selectedIdsRef.current
      if (event.shiftKey || event.ctrlKey || event.metaKey) {
        onSelectRef.current(
          currentSelected.includes(clip.id)
            ? currentSelected.filter((id) => id !== clip.id)
            : [...currentSelected, clip.id],
        )
        return
      }
      if (!currentSelected.includes(clip.id) || currentSelected.length > 1) {
        onSelectRef.current([clip.id])
      }
      const baseTimeline = timelineRef.current
      const track = findTrack(baseTimeline, clip.trackId)
      if (!track || track.locked || clip.locked) return
      event.preventDefault()

      activePointerCleanupRef.current?.()
      // Mover a própria música leva as batidas junto, e mover um LipSync até a batida o tiraria da voz.
      const ignoresBeats = mode === 'move' &&
        (clip.assetId === musicSourceRef.current?.assetId || assetsRef.current.get(clip.assetId)?.origin === 'lipsync')
      dragRef.current = {
        mode,
        origin: clip,
        base: baseTimeline,
        pointerX: event.clientX,
        pointerY: event.clientY,
        scrollLeft: scrollerRef.current?.scrollLeft ?? 0,
        targetStart: clip.start,
        candidates: snapCandidates(baseTimeline, clip.id, [store.getTime(), ...sectionStarts()]),
        beats: beatSnap(ignoresBeats ? null : musicGridRef.current, zoomRef.current),
        started: false,
        newTrackAbove: false,
      }

      let last = { clientX: event.clientX, clientY: event.clientY }
      let frame = 0
      const update = (e: {clientX: number; clientY: number}) => {
        const drag = dragRef.current
        if (!drag) return
        if (
          !drag.started &&
          Math.abs(e.clientX - drag.pointerX) < DRAG_THRESHOLD_PX &&
          Math.abs(e.clientY - drag.pointerY) < DRAG_THRESHOLD_PX
        ) {
          return
        }
        drag.started = true
        const currentZoom = zoomRef.current
        const dx = timelineDragDelta(e.clientX, drag.pointerX, scrollerRef.current?.scrollLeft ?? 0, drag.scrollLeft, currentZoom)
        const threshold = SNAP_PX / currentZoom
        const snap = snappingRef.current
        let next: EditorTimeline
        let activeSnap: number | null = null
        if (drag.mode === 'move') {
          const rawStart = Math.max(0, drag.origin.start + dx)
          const dur = clipDuration(drag.origin)
          const start = snap ? snapClipStartToMusic(rawStart, dur, drag.candidates, threshold, drag.beats) : rawStart
          if (snap) {
            if (Math.abs(start - rawStart) > 1e-6) {
              const hits = (time: number) => [drag.candidates, drag.beats.points].some((list) => list.some((c) => Math.abs(c - time) < 1e-3))
              if (hits(start)) activeSnap = start
              else if (hits(start + dur)) activeSnap = start + dur
            }
          }
          const hitTrack = trackAtClientY(e.clientY)
          drag.newTrackAbove = !hitTrack && track.kind !== 'audio' && isAboveTracks(e.clientY)
          drag.targetStart = start
          setCreatingTopTrack(drag.newTrackAbove)
          const trackId = hitTrack ?? drag.origin.trackId
          next = moveClip(drag.base, drag.origin.id, { start, trackId })
        } else if (drag.mode === 'trim-start') {
          drag.newTrackAbove = false
          const rawTime = drag.origin.start + dx
          const time = snap ? snapTimeToMusic(rawTime, drag.candidates, threshold, drag.beats) : rawTime
          if (snap && Math.abs(time - rawTime) > 1e-6) activeSnap = time
          next = trimClip(drag.base, drag.origin.id, 'start', time)
        } else {
          drag.newTrackAbove = false
          const rawTime = clipEnd(drag.origin) + dx
          const time = snap ? snapTimeToMusic(rawTime, drag.candidates, threshold, drag.beats) : rawTime
          if (snap && Math.abs(time - rawTime) > 1e-6) activeSnap = time
          next = trimClip(drag.base, drag.origin.id, 'end', time)
        }
        setSnapLineTime((prev) => (prev === activeSnap ? prev : activeSnap))
        draftRef.current = next
        setDraft(next)
      }

      const move = (e: PointerEvent) => {
        last = { clientX: e.clientX, clientY: e.clientY }
        update(last)
      }
      const tick = () => {
        if (dragRef.current?.started && edgeScroll(last.clientX)) update(last)
        frame = requestAnimationFrame(tick)
      }
      const finish = (commit: boolean) => {
        cancelAnimationFrame(frame)
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', cancel)
        window.removeEventListener('blur', cancel)
        window.removeEventListener('keydown', keydown, true)
        activePointerCleanupRef.current = null
        const drag = dragRef.current
        let result = draftRef.current
        dragRef.current = null
        draftRef.current = null
        setDraft(null)
        setSnapLineTime(null)
        setCreatingTopTrack(false)
        if (!commit || !drag?.started || !result) return
        if (timelineRef.current !== drag.base) {
          onInteractionConflictRef.current?.()
          return
        }
        if (drag.newTrackAbove && drag.mode === 'move') {
          const kind = findTrack(drag.base, drag.origin.trackId)?.kind
          if (kind === 'effect' || kind === 'text' || kind === 'video') {
            const created = addTrack(drag.base, kind)
            result = moveClip(created.timeline, drag.origin.id, {
              start: drag.targetStart, trackId: created.trackId,
            })
          }
        }
        if (result !== drag.base) onCommitRef.current(result)
      }
      const up = (e: PointerEvent) => { move(e); finish(true) }
      const cancel = () => finish(false)
      const keydown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault(); e.stopImmediatePropagation(); cancel()
        }
      }
      activePointerCleanupRef.current = cancel
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', cancel)
      window.addEventListener('blur', cancel)
      window.addEventListener('keydown', keydown, true)
      frame = requestAnimationFrame(tick)
    },
    [isAboveTracks, store, trackAtClientY, edgeScroll, sectionStarts],
  )

  const startShortDrag = useCallback(
    (event: ReactPointerEvent, mode: 'start' | 'end' | 'region') => {
      if (event.button !== 0) return
      const currentShort = shortSelectionRef.current
      if (!currentShort) return
      const content = contentRef.current
      if (!content) return
      event.preventDefault()
      event.stopPropagation()
      activePointerCleanupRef.current?.()
      store.pause()

      const originRange = { ...currentShort.range }
      const baseTimeline = timelineRef.current
      const totalDur = timelineDuration(baseTimeline)
      const fps = baseTimeline.fps
      const candidates = collectShortSnapCandidates(baseTimeline, store.getTime())
      const originRect = content.getBoundingClientRect()
      const originPointerTime = clientXToTimelineTime(
        event.clientX,
        originRect.left,
        TIMELINE_HEADER_WIDTH,
        zoomRef.current,
      )
      setShortDragMode(mode)

      if (mode === 'start') {
        store.seek(originRange.start)
      } else if (mode === 'end') {
        store.seek(originRange.end)
      }

      let lastEmitted = originRange
      const target = event.currentTarget
      try {
        target.setPointerCapture(event.pointerId)
      } catch {
        /* ignore */
      }

      const move = (e: PointerEvent) => {
        const scroller = scrollerRef.current
        if (scroller) {
          const sRect = scroller.getBoundingClientRect()
          const leftEdge = sRect.left + TIMELINE_HEADER_WIDTH + 28
          const rightEdge = sRect.right - 28
          if (e.clientX < leftEdge) {
            writeViewportLeft(scroller, Math.max(0, scroller.scrollLeft - Math.min(24, leftEdge - e.clientX)))
          } else if (e.clientX > rightEdge) {
            const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth)
            writeViewportLeft(scroller, Math.min(maxScroll, scroller.scrollLeft + Math.min(24, e.clientX - rightEdge)))
          }
        }

        const rect = contentRef.current?.getBoundingClientRect()
        if (!rect) return
        const currentZoom = zoomRef.current
        const pointerTime = clientXToTimelineTime(
          e.clientX,
          rect.left,
          TIMELINE_HEADER_WIDTH,
          currentZoom,
        )
        const thresholdSec = SNAP_PX / currentZoom
        const snap = snappingRef.current

        const result =
          mode === 'start'
            ? dragShortStartHandle({
                range: lastEmitted,
                rawStartSec: pointerTime,
                totalDuration: totalDur,
                fps,
                snapping: snap,
                candidates,
                thresholdSec,
              })
            : mode === 'end'
              ? dragShortEndHandle({
                  range: lastEmitted,
                  rawEndSec: pointerTime,
                  totalDuration: totalDur,
                  fps,
                  snapping: snap,
                  candidates,
                  thresholdSec,
                })
              : dragShortRegion({
                  originRange,
                  deltaSec: pointerTime - originPointerTime,
                  totalDuration: totalDur,
                  fps,
                  snapping: snap,
                  candidates,
                  thresholdSec,
                })

        setSnapLineTime((prev) => (prev === result.snappedTime ? prev : result.snappedTime))
        if (
          Math.abs(result.range.start - lastEmitted.start) > 1e-6 ||
          Math.abs(result.range.end - lastEmitted.end) > 1e-6
        ) {
          lastEmitted = result.range
          shortSelectionRef.current?.onChange(result.range)
          store.seek(mode === 'end' ? result.range.end : result.range.start)
        }
      }

      const detach = () => {
        window.removeEventListener('pointermove', move)
        window.removeEventListener('pointerup', up)
        window.removeEventListener('pointercancel', up)
        window.removeEventListener('blur', up)
        setShortDragMode(null)
        setSnapLineTime(null)
        activePointerCleanupRef.current = null
      }

      const up = (e: Event) => {
        try {
          if ('pointerId' in e && typeof (e as PointerEvent).pointerId === 'number') {
            target.releasePointerCapture((e as PointerEvent).pointerId)
          }
        } catch {
          /* already released */
        }
        detach()
      }

      activePointerCleanupRef.current = detach
      window.addEventListener('pointermove', move)
      window.addEventListener('pointerup', up)
      window.addEventListener('pointercancel', up)
      window.addEventListener('blur', up)
    },
    [store, writeViewportLeft],
  )

  const acceptsDrop = (event: ReactDragEvent) =>
    event.dataTransfer.types.includes(EDITOR_ASSET_DRAG_TYPE) ||
    event.dataTransfer.types.includes(EDITOR_EFFECT_DRAG_TYPE) ||
    event.dataTransfer.types.includes(EDITOR_TEXT_DRAG_TYPE) ||
    event.dataTransfer.types.includes(EDITOR_MOTION_PRESET_DRAG_TYPE) ||
    event.dataTransfer.types.includes('Files')

  const dropTimeFromClientX = (clientX: number) => {
    const raw = timeFromClientX(clientX)
    if (!snappingRef.current) return raw
    const threshold = SNAP_PX / zoomRef.current
    const candidates = snapCandidates(timelineRef.current, null, [store.getTime(), ...sectionStarts()])
    return snapTimeToMusic(raw, candidates, threshold, beatSnap(musicGridRef.current, zoomRef.current))
  }

  const handleDragOver = (
    event: ReactDragEvent,
    trackId: string | null,
    zone?: 'top' | 'bottom',
  ) => {
    if (!acceptsDrop(event)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'copy'
    const time = dropTimeFromClientX(event.clientX)
    setDropHint((current) =>
      current &&
      current.trackId === trackId &&
      current.zone === zone &&
      Math.abs(current.time - time) < 0.02
        ? current
        : { trackId, time, zone },
    )
  }

  const handleDrop = (event: ReactDragEvent, trackId: string | null) => {
    if (!acceptsDrop(event)) return
    event.preventDefault()
    setDropHint(null)
    const time = dropTimeFromClientX(event.clientX)
    const presetJson = event.dataTransfer.getData(EDITOR_MOTION_PRESET_DRAG_TYPE)
    if (presetJson) {
      try {
        const parsed = JSON.parse(presetJson) as {
          templateId?: string
          properties?: Partial<AtlasMotionProperties>
        }
        if (parsed.templateId) {
          onDropText?.({ templateId: parsed.templateId, properties: parsed.properties }, trackId, time)
          return
        }
      } catch {
        /* fallback */
      }
    }
    const textTemplateId = event.dataTransfer.getData(EDITOR_TEXT_DRAG_TYPE)
    if (textTemplateId) {
      onDropText?.({ templateId: textTemplateId }, trackId, time)
      return
    }
    const effectId = event.dataTransfer.getData(EDITOR_EFFECT_DRAG_TYPE)
    if (effectId) {
      onDropEffect?.(effectId, trackId, time)
      return
    }
    const assetId = event.dataTransfer.getData(EDITOR_ASSET_DRAG_TYPE)
    if (assetId) {
      onDropAsset(assetId, trackId, time)
      return
    }
    const files = Array.from(event.dataTransfer.files ?? [])
    if (files.length > 0) onDropFiles(files, trackId, time)
  }

  const clearReorder = useCallback(() => {
    setReorderDragId(null)
    setReorderHint(null)
  }, [])

  const beginTrackReorder = useCallback((trackId: string, event: ReactDragEvent<HTMLElement>) => {
    if (findTrack(timeline, trackId)?.kind === 'audio') {
      event.preventDefault()
      return
    }
    event.dataTransfer.setData(TRACK_REORDER_DRAG_TYPE, trackId)
    event.dataTransfer.effectAllowed = 'move'
    setReorderDragId(trackId)
  }, [timeline])

  const updateTrackReorderHint = useCallback(
    (overId: string, event: ReactDragEvent<HTMLElement>) => {
      const types = Array.from(event.dataTransfer.types)
      const isReorder =
        Boolean(reorderDragId) || types.includes(TRACK_REORDER_DRAG_TYPE)
      if (!isReorder) return
      if (reorderDragId === overId) {
        setReorderHint(null)
        return
      }
      event.preventDefault()
      event.dataTransfer.dropEffect = 'move'
      const rect = event.currentTarget.getBoundingClientRect()
      const edge = event.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
      setReorderHint({ overId, edge })
    },
    [reorderDragId],
  )

  const commitTrackReorder = useCallback(
    (overId: string, event: ReactDragEvent<HTMLElement>) => {
      event.preventDefault()
      event.stopPropagation()
      const draggedId =
        event.dataTransfer.getData(TRACK_REORDER_DRAG_TYPE) || reorderDragId || ''
      const hint =
        reorderHint && reorderHint.overId === overId
          ? reorderHint
          : {
              overId,
              edge:
                event.clientY <
                event.currentTarget.getBoundingClientRect().top +
                  event.currentTarget.getBoundingClientRect().height / 2
                  ? ('before' as const)
                  : ('after' as const),
            }
      clearReorder()
      if (!draggedId || draggedId === overId) return
      const overTrack = findTrack(timeline, overId)
      if (!overTrack) return

      let beforeTrackId: string | null
      if (overTrack.kind === 'audio') {
        beforeTrackId = null
      } else if (hint.edge === 'before') {
        beforeTrackId = overId
      } else {
        const index = timeline.tracks.findIndex((track) => track.id === overId)
        const next = timeline.tracks.slice(index + 1).find((track) => track.kind !== 'audio')
        beforeTrackId = next?.id ?? null
      }
      const next = moveTrack(timeline, draggedId, beforeTrackId)
      if (next !== timeline) onCommit(next)
    },
    [clearReorder, onCommit, reorderDragId, reorderHint, timeline],
  )

  const from = scrollLeft / zoom
  const to = (scrollLeft + viewWidth - TIMELINE_HEADER_WIDTH) / zoom
  const kindCounts = useMemo(() => {
    const counts: Partial<Record<EditorTrackKind, number>> = {}
    for (const track of view.tracks) {
      counts[track.kind] = (counts[track.kind] ?? 0) + 1
    }
    return counts
  }, [view.tracks])

  const shortBox = useMemo(
    () => (shortSelection ? timelineRangePixelBox(shortSelection.range, zoom) : null),
    [shortSelection, zoom],
  )
  const shortDurationSec = shortSelection
    ? Math.max(0, shortSelection.range.end - shortSelection.range.start)
    : 0

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col overflow-hidden">
    <div
      ref={scrollerRef}
      onPointerDownCapture={event => { if (event.button === 1) startPan(event) }}
      onScroll={(event) => {
        observeViewport(event.currentTarget)
        pendingScrollLeftRef.current = event.currentTarget.scrollLeft
        if (scrollRafRef.current) return
        scrollRafRef.current = requestAnimationFrame(() => {
          scrollRafRef.current = 0
          setScrollLeft(pendingScrollLeftRef.current)
        })
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropHint(null)
      }}
      data-testid="timeline-scroll-viewport"
      className="atlas-timeline-scroll relative min-h-0 min-w-0 w-full flex-1 overflow-auto overscroll-contain bg-night"
    >
      <div
        ref={contentRef}
        className="relative flex min-h-full flex-col"
        style={{ width: TIMELINE_HEADER_WIDTH + laneWidth }}
      >
        <div
          className="sticky top-0 z-40 flex border-b border-border-soft bg-topbar"
          style={{ height: RULER_HEIGHT, width: TIMELINE_HEADER_WIDTH + laneWidth }}
        >
          <div
            className="sticky left-0 z-50 flex shrink-0 items-center border-r border-border-soft bg-sidebar px-3 text-xs font-medium tracking-[0.06em] text-muted-2"
            style={{ width: TIMELINE_HEADER_WIDTH }}
            title="Roda do mouse: subir/descer faixas · Shift + roda: navegar no tempo · Ctrl + roda: zoom"
          >
            Faixas
          </div>
          <div
            className="relative cursor-pointer"
            style={{ width: laneWidth }}
            onPointerDown={startScrub}
          />
          <div className="pointer-events-none absolute inset-0 overflow-hidden" style={{ left: TIMELINE_HEADER_WIDTH }}>
            <div className="absolute inset-0" style={{ transform: `translateX(${-TIMELINE_HEADER_WIDTH}px)` }}>
              <Ruler zoom={zoom} from={from} to={to} />
              {(timeline.musicalCuts ?? [])
                .filter((cut) => cut.timeSec >= from - 1 && cut.timeSec <= to + 1)
                .map((cut, idx) => (
                  <div
                    key={`${cut.timeSec}-${idx}`}
                    title={`${cut.label || 'Corte musical'} (${formatDuration(cut.timeSec)})`}
                    className="pointer-events-none absolute bottom-0 top-0"
                    style={{ left: TIMELINE_HEADER_WIDTH + cut.timeSec * zoom }}
                  >
                    <div
                      className={cn(
                        'h-full w-px',
                        cut.kind === 'section'
                          ? 'bg-white/70'
                          : cut.kind === 'vocal_entry'
                            ? 'bg-accent/70'
                            : 'bg-info/45',
                      )}
                    />
                    {cut.kind === 'section' && cut.label && !musicGrid?.sections.length ? (
                      <span className="absolute bottom-0.5 left-1 whitespace-nowrap rounded border border-gold-line bg-night/90 px-1.5 py-px text-[10px] font-medium leading-tight text-gold-hi">
                        {cut.label}
                      </span>
                    ) : null}
                  </div>
                ))}
            </div>
          </div>
        </div>

        {showMusicLane && music ? (
          <div
            data-testid="timeline-music-lane"
            className="sticky z-40 flex shrink-0 border-b border-border-soft bg-topbar"
            style={{ top: RULER_HEIGHT, height: MUSIC_LANE_HEIGHT, width: TIMELINE_HEADER_WIDTH + laneWidth }}
          >
            <div
              className="sticky left-0 z-50 flex shrink-0 items-center border-r border-border-soft bg-sidebar px-3 text-xs text-muted"
              style={{ width: TIMELINE_HEADER_WIDTH }}
              title="Batidas medidas no áudio e seções marcadas na música. Traço alto: primeiro tempo do compasso."
              aria-live="polite"
            >
              <span className="truncate">{musicLaneLabel(music.status, musicGrid?.bpm ?? null)}</span>
            </div>
            <div
              className="relative cursor-pointer overflow-hidden"
              style={{ width: laneWidth }}
              title="Clique para levar o cursor à batida mais próxima"
              onPointerDown={seekToBeat}
            >
              {musicGrid ? <MusicLaneMarks grid={musicGrid} zoom={zoom} from={from - 1} to={to + 1} /> : null}
            </div>
          </div>
        ) : null}

        {/* Faixa compacta de soltar acima das faixas */}
        <div
          ref={topDropRef}
          className={cn(
            'group relative flex h-[26px] shrink-0 items-center border-b border-dashed border-border-soft/60 transition-colors',
            creatingTopTrack || (dropHint?.trackId === null && dropHint.zone === 'top')
              ? 'bg-accent-subtle/40'
              : 'bg-night',
          )}
          style={{ width: TIMELINE_HEADER_WIDTH + laneWidth }}
          title="Solte mídia, texto ou efeito aqui para criar uma camada superior"
          onDragOver={(event) => handleDragOver(event, null, 'top')}
          onDrop={(event) => handleDrop(event, null)}
        >
          <div
            className="sticky left-0 z-50 flex h-full shrink-0 items-center border-r border-border-soft bg-sidebar px-3 text-[10px] font-medium tracking-[0.06em] text-muted-2/75"
            style={{ width: TIMELINE_HEADER_WIDTH }}
          >
            + Camada topo
          </div>
          <div
            className="flex h-full items-center"
            style={{ width: laneWidth }}
            onPointerDown={startMarqueeOrClick}
          >
            <span className="pointer-events-none px-3 text-[10px] text-muted-2 opacity-0 transition-opacity group-hover:opacity-80">
              Solte aqui para criar nova faixa acima ou arraste para seleção em área
            </span>
          </div>
        </div>

        {view.tracks.map((track, idx) => {
          const clips = clipsByTrack.get(track.id) ?? []
          const height = (compact ? COMPACT_HEIGHT : ROW_HEIGHT)[track.kind]
          const hint = dropHint && dropHint.trackId === track.id ? dropHint : null
          return (
            <div
              key={track.id}
              ref={(node) => {
                if (node) rowRefs.current.set(track.id, node)
                else rowRefs.current.delete(track.id)
              }}
              className={cn(
                'relative flex shrink-0 border-b border-border-soft/70',
                hint ? 'bg-accent-subtle/20' : idx % 2 === 0 ? 'bg-bg' : 'bg-input',
              )}
              style={{ height, width: TIMELINE_HEADER_WIDTH + laneWidth }}
            >
              <div
                className="sticky left-0 z-50 shrink-0 bg-sidebar shadow-[3px_0_10px_rgba(0,0,0,0.28)]"
                style={{ width: TIMELINE_HEADER_WIDTH }}
              >
                <TrackHeader
                  track={track}
                  canRemove={
                    track.kind === 'effect' || track.kind === 'text'
                      ? true
                      : (kindCounts[track.kind] ?? 0) > 1
                  }
                  removalBlocked={!isTrackRemovable(track, clips)}
                  reorderHint={
                    reorderHint?.overId === track.id && reorderDragId !== track.id
                      ? reorderHint.edge
                      : null
                  }
                  onPatch={(patch) => onCommitRef.current(updateTrack(timelineRef.current, track.id, patch))}
                  onRemove={() => onCommitRef.current(removeTrack(timelineRef.current, track.id))}
                  onReorderDragStart={(event) => beginTrackReorder(track.id, event)}
                  onReorderDragOver={(event) => updateTrackReorderHint(track.id, event)}
                  onReorderDrop={(event) => commitTrackReorder(track.id, event)}
                  onReorderDragEnd={clearReorder}
                />
              </div>
              <div
                className={cn('relative overflow-hidden', track.hidden && 'opacity-45')}
                style={{
                  width: laneWidth,
                  backgroundImage:
                    'linear-gradient(90deg, rgba(255, 255, 255, 0.032) 1px, transparent 1px)',
                  backgroundSize: `${gridStepPx}px 100%`,
                }}
                onPointerDown={startMarqueeOrClick}
                onDragOver={(event) => handleDragOver(event, track.id)}
                onDrop={(event) => handleDrop(event, track.id)}
              >
                {clips.filter(clip => selected.has(clip.id) || (clipEnd(clip) >= from - 4 && clip.start <= to + 4)).map((clip) => (
                  <TimelineClipView
                    key={clip.id}
                    clip={clip}
                    asset={assets.get(clip.assetId)}
                    zoom={zoom}
                    height={height}
                    selected={selected.has(clip.id)}
                    locked={track.locked || Boolean(clip.locked)}
                    inView={clipEnd(clip) >= from - 4 && clip.start <= to + 4}
                    onPointerDown={handleClipPointerDown}
                    onRemoveTransition={onRemoveTransition}
                  />
                ))}
                {hint ? (
                  <div
                    className="pointer-events-none absolute inset-y-1 w-0.5 rounded bg-accent"
                    style={{ left: hint.time * zoom }}
                  />
                ) : null}
              </div>
            </div>
          )
        })}

        {/* Régua dedicada de seleção de trecho (controle temporal — não é faixa de mídia) */}
        {shortSelection && shortBox ? (() => {
          const isWidescreenRange = shortSelection.format === '16:9'
          const rangeLabel = isWidescreenRange ? 'Trecho 16:9' : 'Seleção Short'
          const rangeBadge = isWidescreenRange ? '16:9' : '9:16'
          const rangeNoun = isWidescreenRange ? 'trecho 16:9' : 'Short'
          return (
          <div
            ref={shortRulerRowRef}
            data-testid="short-selection-ruler"
            className="relative flex shrink-0 border-b border-accent/40 bg-elevated"
            style={{ height: SHORT_RULER_HEIGHT, width: TIMELINE_HEADER_WIDTH + laneWidth }}
          >
            <div
              className="sticky left-0 z-50 flex h-full shrink-0 items-center justify-between gap-1.5 border-r border-accent/35 border-l-2 border-l-accent bg-sidebar px-2 shadow-[3px_0_10px_rgba(0,0,0,0.32)]"
              style={{ width: TIMELINE_HEADER_WIDTH }}
              title={`Régua temporal de seleção de ${rangeNoun} (não é faixa de mídia)`}
            >
              <div className="flex min-w-0 items-center gap-1.5">
                {isWidescreenRange ? (
                  <Monitor className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                ) : (
                  <Smartphone className="h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
                )}
                <div className="min-w-0 leading-tight">
                  <div className="truncate text-[10px] font-semibold text-accent">{rangeLabel}</div>
                  <div className="truncate font-mono text-[9px] tabular-nums text-muted">
                    {formatTimecode(shortDurationSec, view.fps)}
                  </div>
                </div>
              </div>
              <span className="shrink-0 rounded-[3px] border border-accent/35 bg-accent/15 px-1 py-0.5 text-[8px] font-bold tracking-wide text-accent">
                {rangeBadge}
              </span>
            </div>

            <div
              className="relative h-full select-none overflow-visible"
              style={{
                width: laneWidth,
                backgroundImage:
                  'linear-gradient(90deg, rgba(255, 255, 255, 0.05) 1px, transparent 1px)',
                backgroundSize: `${gridStepPx}px 100%`,
              }}
              onPointerDown={(event) => {
                if (event.button !== 0 || event.target !== event.currentTarget) return
                event.preventDefault()
                event.stopPropagation()
                store.pause()
                store.seek(timeFromClientX(event.clientX))
              }}
            >
              {/* Regiões externas discretamente escurecidas */}
              <div
                className="pointer-events-none absolute bottom-0 left-0 top-0 bg-bg/50"
                style={{ width: shortBox.leftPx }}
              />
              <div
                className="pointer-events-none absolute bottom-0 right-0 top-0 bg-bg/50"
                style={{ left: shortBox.rightPx }}
              />

              {/* Região destacada arrastável (preserva duração) */}
              <div
                data-testid="short-selection-region"
                role="slider"
                aria-label={`Região selecionada para ${rangeNoun}`}
                aria-valuemin={0}
                aria-valuemax={duration}
                aria-valuenow={shortSelection.range.start}
                title={`Arraste para mover o intervalo (${formatTimecode(shortSelection.range.start, view.fps)} → ${formatTimecode(shortSelection.range.end, view.fps)} · ${formatTimecode(shortDurationSec, view.fps)})`}
                onPointerDown={(event) => startShortDrag(event, 'region')}
                className={cn(
                  'absolute bottom-[4px] top-[4px] z-10 flex items-center justify-center overflow-hidden rounded-[4px] border-y-2 border-accent transition-colors',
                  shortDragMode === 'region'
                    ? 'cursor-grabbing bg-accent/32 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.55)]'
                    : 'cursor-grab bg-accent/20 hover:bg-accent/28',
                )}
                style={{ left: shortBox.leftPx, width: shortBox.widthPx }}
              >
                {shortBox.widthPx >= 175 ? (
                  <span className="pointer-events-none flex items-center gap-1.5 whitespace-nowrap rounded-full bg-night/80 px-2 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-accent">
                    <span>{formatTimecode(shortSelection.range.start, view.fps)}</span>
                    <span className="text-accent/60">→</span>
                    <span>{formatTimecode(shortSelection.range.end, view.fps)}</span>
                    <span className="text-text/85">({formatTimecode(shortDurationSec, view.fps)})</span>
                  </span>
                ) : shortBox.widthPx >= 64 ? (
                  <span className="pointer-events-none whitespace-nowrap rounded-full bg-night/80 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-accent">
                    {formatTimecode(shortDurationSec, view.fps)}
                  </span>
                ) : null}
              </div>

              {/* Marcador arrastável de INÍCIO */}
              <div
                data-testid="short-handle-start"
                role="slider"
                aria-label={`Marcador de início do ${rangeNoun}`}
                aria-valuemin={0}
                aria-valuemax={shortSelection.range.end}
                aria-valuenow={shortSelection.range.start}
                title={`Arrastar início do ${rangeNoun} (${formatTimecode(shortSelection.range.start, view.fps)})`}
                onPointerDown={(event) => startShortDrag(event, 'start')}
                className="group/handle absolute bottom-0 top-0 z-20 flex w-[20px] -translate-x-1/2 cursor-ew-resize items-center justify-center"
                style={{ left: shortBox.leftPx }}
              >
                <div
                  className={cn(
                    'flex h-[32px] w-[11px] items-center justify-center rounded-l-[4px] rounded-r-[2px] border border-on-accent/20 bg-accent shadow-[0_0_10px_rgba(255,90,54,0.5)] transition-transform',
                    shortDragMode === 'start'
                      ? 'scale-105 bg-accent-hover ring-2 ring-accent/50'
                      : 'group-hover/handle:scale-105 group-hover/handle:bg-accent-hover',
                  )}
                >
                  <div className="flex gap-[2px]">
                    <span className="h-3.5 w-[1.5px] rounded-full bg-on-accent/80" />
                    <span className="h-3.5 w-[1.5px] rounded-full bg-on-accent/80" />
                  </div>
                </div>
                {shortDragMode === 'start' ? (
                  <span className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-accent px-1.5 py-0.5 font-mono text-[9px] font-bold tabular-nums text-on-accent shadow-md">
                    {formatTimecode(shortSelection.range.start, view.fps)}
                  </span>
                ) : null}
              </div>

              {/* Marcador arrastável de FIM */}
              <div
                data-testid="short-handle-end"
                role="slider"
                aria-label={`Marcador de fim do ${rangeNoun}`}
                aria-valuemin={shortSelection.range.start}
                aria-valuemax={duration}
                aria-valuenow={shortSelection.range.end}
                title={`Arrastar fim do ${rangeNoun} (${formatTimecode(shortSelection.range.end, view.fps)})`}
                onPointerDown={(event) => startShortDrag(event, 'end')}
                className="group/handle absolute bottom-0 top-0 z-20 flex w-[20px] -translate-x-1/2 cursor-ew-resize items-center justify-center"
                style={{ left: shortBox.rightPx }}
              >
                <div
                  className={cn(
                    'flex h-[32px] w-[11px] items-center justify-center rounded-l-[2px] rounded-r-[4px] border border-on-accent/20 bg-accent shadow-[0_0_10px_rgba(255,90,54,0.5)] transition-transform',
                    shortDragMode === 'end'
                      ? 'scale-105 bg-accent-hover ring-2 ring-accent/50'
                      : 'group-hover/handle:scale-105 group-hover/handle:bg-accent-hover',
                  )}
                >
                  <div className="flex gap-[2px]">
                    <span className="h-3.5 w-[1.5px] rounded-full bg-on-accent/80" />
                    <span className="h-3.5 w-[1.5px] rounded-full bg-on-accent/80" />
                  </div>
                </div>
                {shortDragMode === 'end' ? (
                  <span className="pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-accent px-1.5 py-0.5 font-mono text-[9px] font-bold tabular-nums text-on-accent shadow-md">
                    {formatTimecode(shortSelection.range.end, view.fps)}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
          )
        })() : null}

        <div
          className={cn(
            'group relative flex h-[18px] shrink-0 items-center border-b border-dashed border-border-soft/60 transition-colors',
            dropHint?.trackId === null && dropHint.zone === 'bottom'
              ? 'bg-accent-subtle/40'
              : 'bg-night',
          )}
          style={{ width: TIMELINE_HEADER_WIDTH + laneWidth }}
          onDragOver={(event) => handleDragOver(event, null, 'bottom')}
          onDrop={(event) => handleDrop(event, null)}
        >
          <div
            className="sticky left-0 z-50 flex h-full shrink-0 items-center border-r border-border-soft bg-sidebar px-3 text-[10px] font-medium tracking-[0.06em] text-muted-2/75"
            style={{ width: TIMELINE_HEADER_WIDTH }}
          >
            + Nova faixa
          </div>
          <div
            className="flex h-full items-center"
            style={{ width: laneWidth }}
            onPointerDown={startMarqueeOrClick}
          >
            <span className="pointer-events-none px-3 text-[10px] text-muted-2 opacity-0 transition-opacity group-hover:opacity-80">
              Solte aqui para adicionar nova faixa na base
            </span>
          </div>
        </div>

        <div
          className="relative min-h-[36px] flex-1 cursor-grab active:cursor-grabbing"
          style={{ width: TIMELINE_HEADER_WIDTH + laneWidth }}
          title="Arraste para mover a visualização da timeline"
          onPointerDown={startPan}
        />

        {/* Linhas verticais de limite de Shorts atravessando todas as faixas da timeline */}
        {shortSelection && shortBox ? (
          <div
            data-testid="short-selection-guides"
            className="pointer-events-none absolute bottom-0 top-0 z-[34] overflow-hidden"
            style={{ left: TIMELINE_HEADER_WIDTH, right: 0 }}
          >
            <div
              className="absolute bottom-0 bg-accent/[0.055]"
              style={{ top: stickyHeightRef.current, left: shortBox.leftPx, width: shortBox.widthPx }}
            />
            <div
              className="absolute bottom-0 top-0 w-[1.5px] bg-accent/95"
              style={{ left: shortBox.leftPx }}
            >
              <span className="sticky top-0 inline-block rounded-br-[3px] bg-accent px-1 py-[1px] text-[8px] font-bold leading-none text-on-accent">
                IN
              </span>
            </div>
            <div
              className="absolute bottom-0 top-0 w-[1.5px] bg-accent/95"
              style={{ left: shortBox.rightPx }}
            >
              <span className="sticky top-0 inline-block -translate-x-full rounded-bl-[3px] bg-accent px-1 py-[1px] text-[8px] font-bold leading-none text-on-accent">
                OUT
              </span>
            </div>
          </div>
        ) : null}

        {musicGrid ? (
          <div className="pointer-events-none absolute bottom-0 z-20 overflow-hidden" style={{ top: stickyHeightRef.current, left: TIMELINE_HEADER_WIDTH, right: 0 }}>
            <DownbeatGuides grid={musicGrid} zoom={zoom} from={from - 1} to={to + 1} />
          </div>
        ) : null}

        {snapLineTime !== null ? (
          <div
            className="pointer-events-none absolute bottom-0 top-0 z-30 w-px bg-amber-400/90 shadow-[0_0_6px_rgba(251,191,36,0.75)]"
            style={{ left: TIMELINE_HEADER_WIDTH + snapLineTime * zoom }}
          />
        ) : null}

        <Playhead store={store} zoom={zoom} scrollLeft={scrollLeft} onScrubStart={startScrub} />

        {marquee ? (
          <div
            className="pointer-events-none absolute z-40 rounded-sm border border-accent bg-accent/15"
            style={{
              left: Math.min(marquee.x1, marquee.x2),
              top: Math.min(marquee.y1, marquee.y2),
              width: Math.abs(marquee.x2 - marquee.x1),
              height: Math.abs(marquee.y2 - marquee.y1),
            }}
          />
        ) : null}
      </div>
    </div>
      <TimelineNavigator timeline={view} totalWidth={laneWidth} visibleWidth={Math.max(1,viewWidth - TIMELINE_HEADER_WIDTH)}
        scrollLeft={scrollLeft} zoom={zoom} following={following} compact={compact}
        onScroll={navigate} onCenter={centerCursor} onToggleFollow={toggleFollow} onToggleCompact={toggleCompact}/>
    </div>
  )
}
