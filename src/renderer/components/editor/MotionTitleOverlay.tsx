import {
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { Move, Pause, Play, Plus, RotateCcw, X } from 'lucide-react'
import {
  AtlasMotion,
  ATLAS_MOTION_LIMITS,
  defaultPropertiesForModel,
  ensureMotionModelLoaded,
  motionModelMetaById,
  normalizeMotionProperties,
  releaseCanvasMemory,
  type AtlasMotionProperties,
} from '@shared/editor/atlasMotion'
import type { EditorClip, EditorTimeline } from '@shared/editor/types'
import { clipEnd, isMotionTextClip } from '@shared/editor/timelineOps'
import type { PlaybackStore } from '../../lib/editor/playbackStore'
import { ensureMotionFontLoaded, onMotionFontsUpdated } from '../../lib/editor/atlasMotion/fontCache'
import { cn } from '../../lib/utils'

export type AuditionMotionState = {
  nonce: number
  templateId: string
  properties: AtlasMotionProperties
  presetId?: string | null
  presetName?: string | null
}

export type BackdropMediaElement = HTMLVideoElement | HTMLImageElement | null

function activeMotionClipsKey(timeline: EditorTimeline, time: number): string {
  const parts: string[] = []
  for (const clip of timeline.clips) {
    if (!isMotionTextClip(clip)) continue
    if (clip.start <= time && time < clipEnd(clip)) {
      parts.push(clip.id)
    }
  }
  return parts.join('|')
}

function resolveDesignUnitScale(frameWidth: number, frameHeight: number): {
  sx: number
  sy: number
} {
  if (frameWidth < 1 || frameHeight < 1) return { sx: 1, sy: 1 }
  const aspectDiff = Math.abs(frameWidth / frameHeight - AtlasMotion.W / AtlasMotion.H)
  if (aspectDiff < 0.02) {
    return { sx: frameWidth / AtlasMotion.W, sy: frameHeight / AtlasMotion.H }
  }
  const s = Math.min(frameWidth / AtlasMotion.W, frameHeight / AtlasMotion.H)
  return { sx: s, sy: s }
}

const MotionClipCanvas = memo(function MotionClipCanvas({
  clip,
  store,
  frameWidth,
  frameHeight,
  getBackdropMedia,
}: {
  clip: EditorClip
  store: PlaybackStore
  frameWidth: number
  frameHeight: number
  getBackdropMedia?: () => BackdropMediaElement
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const clipRef = useRef(clip)
  clipRef.current = clip
  const sizeRef = useRef({ frameWidth, frameHeight })
  sizeRef.current = { frameWidth, frameHeight }
  const backdropRef = useRef(getBackdropMedia)
  backdropRef.current = getBackdropMedia
  const [packReady, setPackReady] = useState(() =>
    Boolean(clip.text && AtlasMotion.hasModel(clip.text.templateId)),
  )
  const [fontTick, setFontTick] = useState(0)

  const templateId = clip.text?.templateId ?? ''
  const fontValue = clip.text?.motion?.font ?? ''

  useEffect(() => {
    if (!templateId) return
    let cancelled = false
    if (AtlasMotion.hasModel(templateId)) {
      setPackReady(true)
    } else {
      setPackReady(false)
      void ensureMotionModelLoaded(templateId).then((ok) => {
        if (!cancelled && ok) setPackReady(true)
      })
    }
    return () => {
      cancelled = true
    }
  }, [templateId])

  useEffect(() => {
    if (!fontValue) return
    let cancelled = false
    void ensureMotionFontLoaded(fontValue).then(() => {
      if (!cancelled) setFontTick((n) => n + 1)
    })
    return () => {
      cancelled = true
    }
  }, [fontValue])

  useEffect(() => onMotionFontsUpdated(() => setFontTick((n) => n + 1)), [])

  const drawCurrentFrame = useCallback(() => {
    const canvas = canvasRef.current
    const currentClip = clipRef.current
    if (!canvas || !currentClip.text) return
    const { frameWidth: fw, frameHeight: fh } = sizeRef.current
    if (fw < 2 || fh < 2) return

    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
    const targetW = Math.max(2, Math.round(fw * dpr))
    const targetH = Math.max(2, Math.round(fh * dpr))
    if (canvas.width !== targetW) canvas.width = targetW
    if (canvas.height !== targetH) canvas.height = targetH

    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    const globalTime = store.getTime()
    if (globalTime < currentClip.start || globalTime >= clipEnd(currentClip)) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, targetW, targetH)
      return
    }

    if (!AtlasMotion.hasModel(currentClip.text.templateId)) {
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, targetW, targetH)
      return
    }

    const meta = motionModelMetaById(currentClip.text.templateId)
    const base = defaultPropertiesForModel(meta?.options)
    const props = currentClip.text.motion
      ? normalizeMotionProperties(currentClip.text.motion, base)
      : base
    const localSeconds = Math.max(0, currentClip.inPoint + (globalTime - currentClip.start))
    const backdrop =
      currentClip.text.templateId === 'V725' && props.useBackdropMedia !== false
        ? (backdropRef.current?.() ?? null)
        : null

    AtlasMotion.renderAt(
      ctx,
      currentClip.text.templateId,
      backdrop ? { ...props, media: backdrop } : props,
      localSeconds,
    )
  }, [store])

  useEffect(() => {
    drawCurrentFrame()
  }, [clip, drawCurrentFrame, fontTick, frameHeight, frameWidth, packReady])

  useEffect(() => store.subscribe(drawCurrentFrame), [drawCurrentFrame, store])

  useEffect(() => {
    const canvas = canvasRef.current
    return () => {
      if (canvas) releaseCanvasMemory(canvas)
    }
  }, [])

  return (
    <canvas
      ref={canvasRef}
      className="pointer-events-none absolute inset-0 z-10 h-full w-full"
    />
  )
})

/**
 * Modo de audição imediata ao selecionar um modelo na biblioteca:
 * inicia automaticamente desde 0:00 sobre o preview atual.
 */
const AuditionMotionCanvas = memo(function AuditionMotionCanvas({
  audition,
  frameWidth,
  frameHeight,
  getBackdropMedia,
  onInsert,
  onClose,
}: {
  audition: AuditionMotionState
  frameWidth: number
  frameHeight: number
  getBackdropMedia?: () => BackdropMediaElement
  onInsert?: () => void
  onClose?: () => void
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const propsRef = useRef(audition.properties)
  propsRef.current = audition.properties
  const templateIdRef = useRef(audition.templateId)
  templateIdRef.current = audition.templateId
  const sizeRef = useRef({ frameWidth, frameHeight })
  sizeRef.current = { frameWidth, frameHeight }
  const backdropRef = useRef(getBackdropMedia)
  backdropRef.current = getBackdropMedia

  const [playing, setPlaying] = useState(true)
  const [elapsed, setElapsed] = useState(0)
  const [restartSignal, setRestartSignal] = useState(0)
  const elapsedRef = useRef(0)

  const renderFrameAt = useCallback((seconds: number) => {
    const canvas = canvasRef.current
    if (!canvas) return
    const { frameWidth: fw, frameHeight: fh } = sizeRef.current
    if (fw < 2 || fh < 2) return
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1)
    const targetW = Math.max(2, Math.round(fw * dpr))
    const targetH = Math.max(2, Math.round(fh * dpr))
    if (canvas.width !== targetW) canvas.width = targetW
    if (canvas.height !== targetH) canvas.height = targetH
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    const id = templateIdRef.current
    if (!AtlasMotion.hasModel(id)) return
    const p = propsRef.current
    const backdrop =
      id === 'V725' && p.useBackdropMedia !== false ? (backdropRef.current?.() ?? null) : null
    AtlasMotion.renderAt(ctx, id, backdrop ? { ...p, media: backdrop } : p, seconds)
  }, [])

  // Ao selecionar modelo (nonce novo), reinicia imediatamente de 0:00
  useEffect(() => {
    elapsedRef.current = 0
    setElapsed(0)
    setPlaying(true)
  }, [audition.nonce, audition.templateId])

  useEffect(() => {
    let cancelled = false
    let rafId = 0

    void (async () => {
      const ok = await ensureMotionModelLoaded(audition.templateId)
      if (!ok || cancelled) return
      if (propsRef.current.font) {
        await ensureMotionFontLoaded(propsRef.current.font)
      }
      if (cancelled) return

      if (!playing) {
        renderFrameAt(Math.max(0.03, elapsedRef.current))
        return
      }

      let lastTs = performance.now()
      // Render imediato desde o início (0:00 -> primeiro subquadro visível)
      renderFrameAt(Math.max(0.02, elapsedRef.current))

      const tick = (now: number) => {
        if (cancelled) return
        const dt = Math.min(0.1, Math.max(0, (now - lastTs) / 1000))
        lastTs = now
        const dur = Math.max(0.4, propsRef.current.duration || 7)
        let next = elapsedRef.current + dt
        if (next >= dur) {
          next = next % dur
        }
        elapsedRef.current = next
        renderFrameAt(Math.min(dur - 0.015, Math.max(0.02, next)))
        setElapsed(next)
        rafId = requestAnimationFrame(tick)
      }
      rafId = requestAnimationFrame(tick)
    })()

    return () => {
      cancelled = true
      if (rafId) cancelAnimationFrame(rafId)
    }
  }, [audition.nonce, audition.templateId, playing, renderFrameAt, restartSignal])

  // Re-render imediato ao editar propriedades quando pausado ou redimensionar janela
  useEffect(() => {
    if (audition.properties.font) {
      void ensureMotionFontLoaded(audition.properties.font).then(() => {
        if (!playing) renderFrameAt(Math.max(0.03, elapsedRef.current))
      })
    }
    if (!playing) {
      renderFrameAt(Math.max(0.03, elapsedRef.current))
    }
  }, [audition.properties, frameHeight, frameWidth, playing, renderFrameAt])

  useEffect(() => {
    const canvas = canvasRef.current
    return () => {
      if (canvas) releaseCanvasMemory(canvas)
    }
  }, [])

  const meta = motionModelMetaById(audition.templateId)
  const duration = Math.max(0.4, audition.properties.duration || 7)

  return (
    <>
      <canvas
        ref={canvasRef}
        data-audition-elapsed={elapsed.toFixed(3)}
        className="pointer-events-none absolute inset-0 z-[14] h-full w-full"
      />
      <div
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-2.5 left-1/2 z-[26] flex max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-1.5 rounded-full border border-border-strong bg-sidebar/90 px-2.5 py-1 text-[11px] text-text shadow-lg backdrop-blur-md"
      >
        <span className="rounded bg-accent-subtle px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent">
          {audition.templateId}
        </span>
        <span className="max-w-[140px] truncate font-medium">
          {audition.presetName || meta?.name || audition.templateId}
        </span>
        <span className="font-mono text-[10px] tabular-nums text-muted-2">
          {elapsed.toFixed(1)}s / {duration.toFixed(1)}s
        </span>
        <button
          type="button"
          title={playing ? 'Pausar prévia' : 'Reproduzir prévia'}
          onClick={() => setPlaying((v) => !v)}
          className="flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-text"
        >
          {playing ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
        </button>
        <button
          type="button"
          title="Reiniciar desde 0:00"
          onClick={() => {
            elapsedRef.current = 0
            setElapsed(0)
            setPlaying(true)
            setRestartSignal((n) => n + 1)
          }}
          className="flex h-6 w-6 items-center justify-center rounded-full text-muted hover:bg-hover hover:text-text"
        >
          <RotateCcw className="h-3 w-3" />
        </button>
        {onInsert ? (
          <button
            type="button"
            onClick={onInsert}
            className="flex items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-[10px] font-semibold text-on-accent hover:brightness-110"
          >
            <Plus className="h-3 w-3" />
            <span>Na timeline</span>
          </button>
        ) : null}
        {onClose ? (
          <button
            type="button"
            title="Fechar prévia"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded-full text-muted-2 hover:bg-hover hover:text-text"
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
      </div>
    </>
  )
})

/**
 * Gizmo interativo no preview para mover (x, y) e redimensionar (scale) diretamente no quadro.
 */
const MotionTransformGizmo = memo(function MotionTransformGizmo({
  properties,
  frameWidth,
  frameHeight,
  onPatch,
}: {
  properties: AtlasMotionProperties
  frameWidth: number
  frameHeight: number
  onPatch: (patch: Partial<AtlasMotionProperties>) => void
}) {
  const [snapAxes, setSnapAxes] = useState<{ x: boolean; y: boolean }>({ x: false, y: false })
  const [dragging, setDragging] = useState(false)
  const cleanupRef = useRef<(() => void) | null>(null)
  const onPatchRef = useRef(onPatch)
  onPatchRef.current = onPatch

  useEffect(() => {
    return () => {
      cleanupRef.current?.()
      cleanupRef.current = null
    }
  }, [])

  if (frameWidth < 40 || frameHeight < 40) return null

  const { sx, sy } = resolveDesignUnitScale(frameWidth, frameHeight)
  const centerX = frameWidth / 2 + properties.x * sx
  const centerY = frameHeight / 2 + properties.y * sy

  const boxW = Math.max(96, Math.min(frameWidth * 0.92, 1020 * sx * properties.scale))
  const boxH = Math.max(54, Math.min(frameHeight * 0.85, 360 * sy * properties.scale))

  const startMove = (event: ReactPointerEvent) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    cleanupRef.current?.()

    const originClientX = event.clientX
    const originClientY = event.clientY
    const originX = properties.x
    const originY = properties.y
    setDragging(true)

    const move = (e: PointerEvent) => {
      const dxCss = e.clientX - originClientX
      const dyCss = e.clientY - originClientY
      let nextX = Math.round(originX + dxCss / Math.max(0.01, sx))
      let nextY = Math.round(originY + dyCss / Math.max(0.01, sy))
      const snapX = Math.abs(nextX * sx) < 7
      const snapY = Math.abs(nextY * sy) < 7
      if (snapX) nextX = 0
      if (snapY) nextY = 0
      nextX = Math.max(ATLAS_MOTION_LIMITS.x.min, Math.min(ATLAS_MOTION_LIMITS.x.max, nextX))
      nextY = Math.max(ATLAS_MOTION_LIMITS.y.min, Math.min(ATLAS_MOTION_LIMITS.y.max, nextY))
      setSnapAxes({ x: snapX, y: snapY })
      onPatchRef.current({ x: nextX, y: nextY })
    }

    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      setDragging(false)
      setSnapAxes({ x: false, y: false })
      cleanupRef.current = null
    }

    cleanupRef.current = up
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const startScale = (event: ReactPointerEvent) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    cleanupRef.current?.()

    const stageEl = (event.currentTarget as HTMLElement).closest('[data-preview-stage]')
    const rect = stageEl?.getBoundingClientRect()
    const cxClient = rect ? rect.left + centerX : event.clientX - 80
    const cyClient = rect ? rect.top + centerY : event.clientY - 40
    const startDist = Math.max(24, Math.hypot(event.clientX - cxClient, event.clientY - cyClient))
    const originScale = properties.scale
    setDragging(true)

    const move = (e: PointerEvent) => {
      const dist = Math.max(10, Math.hypot(e.clientX - cxClient, e.clientY - cyClient))
      const raw = originScale * (dist / startDist)
      const clamped = Math.max(
        ATLAS_MOTION_LIMITS.scale.min,
        Math.min(ATLAS_MOTION_LIMITS.scale.max, Math.round(raw * 100) / 100),
      )
      onPatchRef.current({ scale: clamped })
    }

    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      setDragging(false)
      cleanupRef.current = null
    }

    cleanupRef.current = up
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  const cornerClass =
    'pointer-events-auto absolute h-3 w-3 rounded-full border border-white bg-accent shadow-sm transition-transform hover:scale-125'

  return (
    <>
      {snapAxes.x ? (
        <div
          className="pointer-events-none absolute bottom-0 top-0 z-[24] w-px bg-accent/80"
          style={{ left: frameWidth / 2 }}
        />
      ) : null}
      {snapAxes.y ? (
        <div
          className="pointer-events-none absolute left-0 right-0 z-[24] h-px bg-accent/80"
          style={{ top: frameHeight / 2 }}
        />
      ) : null}
      <div
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => {
          e.stopPropagation()
          onPatch({ x: 0, y: 0, scale: 1 })
        }}
        onPointerDown={startMove}
        title="Arraste para mover o título · Alças nos cantos redimensionam · Duplo clique centraliza"
        className={cn(
          'pointer-events-auto absolute z-[25] cursor-move rounded border transition-colors',
          dragging
            ? 'border-accent bg-accent/5'
            : 'border-accent/65 hover:border-accent hover:bg-white/[0.02]',
        )}
        style={{
          left: centerX - boxW / 2,
          top: centerY - boxH / 2,
          width: boxW,
          height: boxH,
        }}
      >
        <div className="pointer-events-none absolute -top-5 left-1/2 flex -translate-x-1/2 items-center gap-1 whitespace-nowrap rounded bg-black/80 px-1.5 py-0.5 text-[9px] font-medium tabular-nums text-white/90">
          <Move className="h-2.5 w-2.5 text-accent" />
          <span>{Math.round(properties.scale * 100)}%</span>
          <span className="text-white/55">
            ({properties.x}, {properties.y})
          </span>
        </div>
        <div
          onPointerDown={startScale}
          className={cn(cornerClass, '-left-1.5 -top-1.5 cursor-nwse-resize')}
        />
        <div
          onPointerDown={startScale}
          className={cn(cornerClass, '-right-1.5 -top-1.5 cursor-nesw-resize')}
        />
        <div
          onPointerDown={startScale}
          className={cn(cornerClass, '-bottom-1.5 -left-1.5 cursor-nesw-resize')}
        />
        <div
          onPointerDown={startScale}
          className={cn(cornerClass, '-bottom-1.5 -right-1.5 cursor-nwse-resize')}
        />
      </div>
    </>
  )
})

export const MotionTitleLayer = memo(function MotionTitleLayer({
  timeline,
  store,
  frameWidth,
  frameHeight,
  selectedMotionClip,
  auditionMotion,
  getBackdropMedia,
  onPatchMotionProperties,
  onInsertAuditionToTimeline,
  onCloseAudition,
}: {
  timeline: EditorTimeline
  store: PlaybackStore
  frameWidth: number
  frameHeight: number
  selectedMotionClip?: EditorClip | null
  auditionMotion?: AuditionMotionState | null
  getBackdropMedia?: () => BackdropMediaElement
  onPatchMotionProperties?: (patch: Partial<AtlasMotionProperties>) => void
  onInsertAuditionToTimeline?: () => void
  onCloseAudition?: () => void
}) {
  const timelineRef = useRef(timeline)
  timelineRef.current = timeline

  const activeKey = useSyncExternalStore(store.subscribe, () =>
    activeMotionClipsKey(timelineRef.current, store.getTime()),
  )

  const trackById = useMemo(
    () => new Map(timeline.tracks.map((track) => [track.id, track])),
    [timeline.tracks],
  )
  const trackOrder = useMemo(() => {
    const order = new Map<string, number>()
    timeline.tracks.forEach((track, index) => order.set(track.id, index))
    return order
  }, [timeline.tracks])

  const activeMotionClips = useMemo(() => {
    if (!activeKey) return []
    const activeIds = new Set(activeKey.split('|'))
    return timeline.clips
      .filter((clip) => {
        if (!isMotionTextClip(clip) || !activeIds.has(clip.id)) return false
        const track = trackById.get(clip.trackId)
        return Boolean(track && track.kind === 'text' && !track.hidden && !track.locked ? true : track && track.kind === 'text' && !track.hidden)
      })
      .sort((a, b) => (trackOrder.get(b.trackId) ?? 0) - (trackOrder.get(a.trackId) ?? 0))
  }, [activeKey, timeline.clips, trackById, trackOrder])

  const selectedVisibleClip = useMemo(() => {
    if (!selectedMotionClip || !isMotionTextClip(selectedMotionClip)) return null
    const track = trackById.get(selectedMotionClip.trackId)
    if (!track || track.hidden || track.locked) return null
    const activeIds = new Set(activeKey ? activeKey.split('|') : [])
    return activeIds.has(selectedMotionClip.id) ? selectedMotionClip : null
  }, [activeKey, selectedMotionClip, trackById])

  const gizmoProps = useMemo(() => {
    if (selectedVisibleClip?.text) {
      const meta = motionModelMetaById(selectedVisibleClip.text.templateId)
      const base = defaultPropertiesForModel(meta?.options)
      return selectedMotionClip?.text?.motion
        ? normalizeMotionProperties(selectedMotionClip.text.motion, base)
        : base
    }
    if (auditionMotion) {
      return auditionMotion.properties
    }
    return null
  }, [auditionMotion, selectedMotionClip, selectedVisibleClip])

  return (
    <>
      {activeMotionClips.map((clip) => (
        <MotionClipCanvas
          key={clip.id}
          clip={clip}
          store={store}
          frameWidth={frameWidth}
          frameHeight={frameHeight}
          getBackdropMedia={getBackdropMedia}
        />
      ))}

      {auditionMotion && !selectedMotionClip ? (
        <AuditionMotionCanvas
          audition={auditionMotion}
          frameWidth={frameWidth}
          frameHeight={frameHeight}
          getBackdropMedia={getBackdropMedia}
          onInsert={onInsertAuditionToTimeline}
          onClose={onCloseAudition}
        />
      ) : null}

      {gizmoProps && onPatchMotionProperties ? (
        <MotionTransformGizmo
          properties={gizmoProps}
          frameWidth={frameWidth}
          frameHeight={frameHeight}
          onPatch={onPatchMotionProperties}
        />
      ) : null}
    </>
  )
})
