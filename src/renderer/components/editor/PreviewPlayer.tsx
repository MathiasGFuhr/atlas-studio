import {
  forwardRef,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
} from 'react'
import { resolveAnimationStyle } from '@shared/editor/animationsCatalog'
import { buildParametricColorGradeCssFilter } from '@shared/creativeEngine/hyperframesAndExport'
import { clipCssFilter, clipEffectOverlays } from '@shared/editor/effectsCatalog'
import {
  AtlasMotion,
  defaultPropertiesForModel,
  ensureMotionModelLoaded,
  motionModelMetaById,
  normalizeMotionProperties,
  releaseCanvasMemory,
  type AtlasMotionProperties,
} from '@shared/editor/atlasMotion'
import { aspectRatioValue, type EditorAsset, type EditorClip, type EditorTimeline } from '@shared/editor/types'
import {
  clipDuration,
  clipEnd,
  isEffectClip,
  isMotionTextClip,
  isPlaceholderClip,
  isTextClip,
  sourceTimeAt,
  timelineDuration,
} from '@shared/editor/timelineOps'
import {
  EDITOR_SCENE_SLOT_STATUS_LABELS,
  resolveEffectiveClipSlotStatus,
} from '@shared/editor/progressiveEdit'
import { watermarkCssPosition } from '@shared/editor/watermark'
import { previewDriftTolerance, type PlaybackStore } from '../../lib/editor/playbackStore'
import {
  assetFallbackPlaybackUrl,
  assetPlaybackUrl,
} from '../../lib/editor/editorMedia'
import {
  MotionTitleLayer,
  type AuditionMotionState,
  type BackdropMediaElement,
} from './MotionTitleOverlay'
import { TextOverlay } from './TextOverlay'

/** Clipes montados um pouco antes de entrar, para o corte não piscar preto. */
const PRELOAD_AHEAD = 2.5
const KEEP_BEHIND = 0.5

type MediaEl = HTMLVideoElement | HTMLAudioElement | HTMLImageElement

type MediaEntry = {
  clip: EditorClip
  el: MediaEl
  visible: boolean
  audible: boolean
  syncCritical: boolean
  playPending: boolean
}

type TransitionStyle = {
  opacity: number
  transform: string
  filter: string
  clipPath: string
}

const IDENTITY_TRANSITION: TransitionStyle = {
  opacity: 1,
  transform: '',
  filter: '',
  clipPath: '',
}

export type PreviewScaleOption = 'fit' | '0.75' | '0.5'

export type PreviewPlayerHandle = {
  captureFramePng: () => Promise<{ blob: Blob; width: number; height: number } | null>
}

function resolveSnapshotDimensions(aspect: EditorTimeline['aspect']): { width: number; height: number } {
  if (aspect === '9:16') return { width: 1080, height: 1920 }
  if (aspect === '1:1') return { width: 1080, height: 1080 }
  return { width: 1920, height: 1080 }
}

function nearKey(timeline: EditorTimeline, time: number): string {
  const from = time - KEEP_BEHIND
  const to = time + PRELOAD_AHEAD
  return timeline.clips
    .filter(
      (clip) =>
        !isEffectClip(clip) && !isTextClip(clip) && clip.start <= to && clipEnd(clip) >= from,
    )
    .map((clip) => clip.id)
    .sort()
    .join('|')
}

function activeTextKey(timeline: EditorTimeline, time: number): string {
  return timeline.clips
    .filter(
      (clip) =>
        isTextClip(clip) && !isMotionTextClip(clip) && clip.start <= time && time < clipEnd(clip),
    )
    .map((clip) => clip.id)
    .join('|')
}

/** Efeitos das faixas `effect` ativos no tempo (faixa de baixo → cima). */
function activeEffectStack(timeline: EditorTimeline, time: number) {
  const stacked: Array<{ id: string; intensity?: number }> = []
  for (let index = timeline.tracks.length - 1; index >= 0; index -= 1) {
    const track = timeline.tracks[index]
    if (!track || track.kind !== 'effect' || track.hidden) continue
    for (const clip of timeline.clips) {
      if (clip.trackId !== track.id || !isEffectClip(clip)) continue
      if (clip.start <= time && time < clipEnd(clip) && clip.effects?.length) {
        stacked.push(...clip.effects)
      }
    }
  }
  return stacked
}

function activeOverlayKey(timeline: EditorTimeline, time: number): string {
  const stack = activeEffectStack(timeline, time)
  if (stack.length === 0) return ''
  return stack.map((item) => item.id).join('|')
}

function activeEffectCss(timeline: EditorTimeline, time: number): string {
  return clipCssFilter(activeEffectStack(timeline, time))
}

function resolveTransitionOutStyle(clip: EditorClip, local: number, duration: number): TransitionStyle {
  const trans = clip.transitionOut
  if (!trans || !(trans.duration > 0) || !(duration > 0)) return IDENTITY_TRANSITION
  const transDur = Math.min(trans.duration, duration * 0.5)
  const startAt = duration - transDur
  if (local <= startAt || transDur <= 0) return IDENTITY_TRANSITION

  const p = Math.max(0, Math.min(1, (local - startAt) / transDur))
  const eased = 1 - (1 - p) * (1 - p)
  const id = trans.id

  if (id === 'slide-left' || id === 'whip-pan') {
    return { opacity: 1 - p * 0.15, transform: `translateX(${(-eased * 100).toFixed(2)}%)`, filter: '', clipPath: '' }
  }
  if (id === 'slide-up') {
    return { opacity: 1 - p * 0.15, transform: `translateY(${(-eased * 100).toFixed(2)}%)`, filter: '', clipPath: '' }
  }
  if (id === 'wipe-left') {
    return { opacity: 1, transform: '', filter: '', clipPath: `inset(0 ${(eased * 100).toFixed(1)}% 0 0)` }
  }
  if (id === 'wipe-right') {
    return { opacity: 1, transform: '', filter: '', clipPath: `inset(0 0 0 ${(eased * 100).toFixed(1)}%)` }
  }
  if (id === 'wipe-up') {
    return { opacity: 1, transform: '', filter: '', clipPath: `inset(0 0 ${(eased * 100).toFixed(1)}% 0)` }
  }
  if (id === 'wipe-down' || id === 'directional' || id === 'directional-wipe') {
    return { opacity: 1, transform: '', filter: '', clipPath: `inset(${(eased * 100).toFixed(1)}% 0 0 0)` }
  }
  if (id === 'horizontal-open') {
    const half = (eased * 50).toFixed(1)
    return { opacity: 1, transform: '', filter: '', clipPath: `inset(0 ${half}% 0 ${half}%)` }
  }
  if (id === 'vertical-open') {
    const half = (eased * 50).toFixed(1)
    return { opacity: 1, transform: '', filter: '', clipPath: `inset(${half}% 0 ${half}% 0)` }
  }
  if (id === 'circle-open' || id === 'circle-iris' || id === 'circle-crop') {
    return { opacity: 1, transform: '', filter: '', clipPath: `circle(${((1 - eased) * 75).toFixed(1)}% at 50% 50%)` }
  }
  if (id === 'cross-zoom' || id === 'simple-zoom' || id === 'dreamy-zoom' || id === 'zoom-circles') {
    return {
      opacity: 1 - eased,
      transform: `scale(${(1 + eased * 0.45).toFixed(3)})`,
      filter: id === 'dreamy-zoom' ? `blur(${(eased * 6).toFixed(1)}px)` : '',
      clipPath: '',
    }
  }
  if (id === 'fade-grayscale') {
    return { opacity: 1 - eased, transform: '', filter: `grayscale(${eased.toFixed(2)})`, clipPath: '' }
  }
  if (id === 'flash-fade' || id === 'overexposure') {
    return {
      opacity: 1 - eased,
      transform: '',
      filter: `brightness(${(1 + Math.sin(p * Math.PI) * 1.1).toFixed(2)})`,
      clipPath: '',
    }
  }
  if (id === 'defocus') {
    return { opacity: 1 - eased, transform: '', filter: `blur(${(eased * 12).toFixed(1)}px)`, clipPath: '' }
  }
  if (id === 'glitch-displace' || id === 'glitch-bands' || id === 'glitch-flicker' || id === 'glitch-memories' || id === 'datamosh') {
    const jitter = Math.sin(p * Math.PI * 10) * 3 * (1 - p)
    return {
      opacity: 1 - eased,
      transform: `translateX(${jitter.toFixed(1)}%)`,
      filter: `contrast(${(1 + p * 0.5).toFixed(2)}) saturate(${(1 + p).toFixed(2)})`,
      clipPath: '',
    }
  }
  if (id === 'rotate-scale' || id === 'swirl' || id === 'vortex' || id === 'pinwheel') {
    return {
      opacity: 1 - eased,
      transform: `rotate(${(eased * 22).toFixed(1)}deg) scale(${(1 - eased * 0.35).toFixed(3)})`,
      filter: '',
      clipPath: '',
    }
  }
  return { opacity: 1 - eased, transform: '', filter: '', clipPath: '' }
}

function applyVisualStyle(
  el: MediaEl,
  clip: EditorClip,
  visible: boolean,
  time: number,
  bypassEffects: boolean,
) {
  if (el instanceof HTMLAudioElement) return
  const duration = clipDuration(clip)
  const local = time - clip.start
  const anim = visible
    ? resolveAnimationStyle(clip.animation, local, duration)
    : { opacity: 0, transform: '', filter: '', clipPath: '' }
  const trans = visible ? resolveTransitionOutStyle(clip, local, duration) : IDENTITY_TRANSITION
  let fadeOpacity = 1
  if (visible && duration > 0) {
    const fadeIn = Math.max(0, Math.min(clip.fadeIn || 0, duration * 0.5))
    const fadeOut = Math.max(0, Math.min(clip.fadeOut || 0, duration * 0.5))
    if (fadeIn > 0 && local >= 0 && local < fadeIn) {
      fadeOpacity *= Math.max(0, Math.min(1, local / fadeIn))
    }
    if (fadeOut > 0 && local > duration - fadeOut && local <= duration) {
      fadeOpacity *= Math.max(0, Math.min(1, (duration - local) / fadeOut))
    }
  }
  const opacity = visible
    ? Math.max(0, Math.min(1, clip.opacity * fadeOpacity * anim.opacity * trans.opacity))
    : 0
  const scale = Number.isFinite(clip.scale) ? clip.scale : 1
  const scalePart = scale === 1 ? '' : `scale(${scale})`
  const transforms = [scalePart, anim.transform, trans.transform].filter(Boolean)
  const gradeFilter = visible && !bypassEffects ? buildParametricColorGradeCssFilter(clip.colorGrade) : ''
  const effectFilter = visible && !bypassEffects ? clipCssFilter(clip.effects) : ''
  const filters = [gradeFilter, effectFilter, anim.filter, trans.filter].filter(Boolean)
  el.style.opacity = String(opacity)
  el.style.transform = transforms.join(' ')
  el.style.transformOrigin = 'center center'
  el.style.filter = filters.join(' ')
  el.style.clipPath = trans.clipPath || anim.clipPath || 'none'
}

function playbackVolume(clip: EditorClip, time: number): number {
  let gain = Math.max(0, clip.volume)
  const local = time - clip.start
  const duration = clipDuration(clip)
  const fadeIn = Math.max(0, Math.min(clip.fadeIn || 0, duration))
  const fadeOut = Math.max(0, Math.min(clip.fadeOut || 0, duration))
  if (fadeIn > 0 && local < fadeIn) gain *= local / fadeIn
  if (fadeOut > 0 && local > duration - fadeOut) {
    gain *= Math.max(0, (duration - local) / fadeOut)
  }
  return Math.max(0, Math.min(1, gain))
}

function syncMedia(
  entry: MediaEntry,
  time: number,
  playing: boolean,
  fps: number,
  bypassEffects: boolean,
  holdLastFrameAtEnd = false,
  hasMasterAudioClock = false,
) {
  const { clip, el } = entry
  const end = clipEnd(clip)
  const atFinalFrame = holdLastFrameAtEnd && !playing && time >= clip.start && Math.abs(time - end) < 0.02
  const active = (clip.start <= time && time < end) || atFinalFrame
  if (el instanceof HTMLImageElement) {
    applyVisualStyle(el, clip, active && entry.visible, time, bypassEffects)
    return
  }
  if (!active) {
    if (!el.paused) el.pause()
    if (el.playbackRate !== 1) el.playbackRate = 1
    entry.playPending = false
    applyVisualStyle(el, clip, false, time, bypassEffects)
    const preCueThreshold = entry.syncCritical ? 0.015 : 0.05
    if (
      clip.start > time &&
      el.readyState >= 1 &&
      !el.seeking &&
      Math.abs(el.currentTime - clip.inPoint) > preCueThreshold
    ) {
      el.currentTime = clip.inPoint
    }
    return
  }
  applyVisualStyle(el, clip, entry.visible, time, bypassEffects)
  el.muted = !entry.audible
  el.volume = playbackVolume(clip, time)
  const target = atFinalFrame
    ? Math.max(clip.inPoint, clip.outPoint - 1 / Math.max(1, fps))
    : sourceTimeAt(clip, time)
  const tolerance = previewDriftTolerance(fps, entry.syncCritical)
  if (playing) {
    if (el.paused) {
      if (el.playbackRate !== 1) el.playbackRate = 1
      if (el.readyState >= 2) {
        const startThreshold = entry.syncCritical ? 0.018 : 0.12
        if (!el.seeking && !entry.playPending && Math.abs(el.currentTime - target) > startThreshold) {
          el.currentTime = target
        }
        if (!entry.playPending && (!entry.syncCritical || !el.seeking)) {
          entry.playPending = true
          void el
            .play()
            .catch(() => undefined)
            .finally(() => {
              entry.playPending = false
            })
        }
      } else if (el.readyState >= 1 && !el.seeking && Math.abs(el.currentTime - target) > 0.45) {
        // Evita abortar o buffer inicial a cada quadro (net::ERR_ABORTED) enquanto o vídeo decodifica
        el.currentTime = target
      }
    } else if (!el.seeking && el.readyState >= 2) {
      const drift = target - el.currentTime
      const absDrift = Math.abs(drift)
      if (entry.syncCritical && el instanceof HTMLVideoElement && !entry.audible) {
        // Phase-lock suave por micro-ajuste de playbackRate (0.92..1.08): trava o vídeo mudo no relógio
        // do áudio dentro de < 15 ms (meio quadro!) sem engasgos de seek contínuo.
        if (absDrift >= 0.14) {
          el.currentTime = target
          if (el.playbackRate !== 1) el.playbackRate = 1
        } else if (absDrift > 0.015) {
          const nextRate = Math.max(0.92, Math.min(1.08, 1 + drift * 2.5))
          if (Math.abs(el.playbackRate - nextRate) > 0.005) el.playbackRate = nextRate
        } else if (el.playbackRate !== 1) {
          el.playbackRate = 1
        }
      } else if (
        absDrift >
        (entry.syncCritical && el instanceof HTMLVideoElement && hasMasterAudioClock ? 0.025 : tolerance)
      ) {
        el.currentTime = target
        if (el.playbackRate !== 1) el.playbackRate = 1
      } else if (el.playbackRate !== 1) {
        el.playbackRate = 1
      }
    }
    return
  }
  if (!el.paused) el.pause()
  if (el.playbackRate !== 1) el.playbackRate = 1
  entry.playPending = false
  if (!el.seeking && el.readyState >= 1 && Math.abs(el.currentTime - target) > 0.5 / fps) {
    el.currentTime = target
  }
}

const PreviewMediaElement = memo(function PreviewMediaElement({
  clip,
  asset,
  register,
  onReady,
}: {
  clip: EditorClip
  asset: EditorAsset
  register: (clipId: string, el: MediaEl | null) => void
  onReady: () => void
}) {
  const clipHasAlpha = Boolean(clip.creativeMeta?.hasAlpha)
  const primarySrc = assetPlaybackUrl(asset, clipHasAlpha)
  const fallbackSrc = assetFallbackPlaybackUrl(asset, clipHasAlpha)
  const [useFallback, setUseFallback] = useState(false)
  useEffect(() => {
    setUseFallback(false)
  }, [primarySrc])
  const src = useFallback && fallbackSrc ? fallbackSrc : primarySrc
  const isTransparentVideo = Boolean(
    asset.kind === 'video' && (asset.hasAlpha || clipHasAlpha || (src && /\.webm(?:[?#]|$)/i.test(src))),
  )
  const setRef = useCallback(
    (el: MediaEl | null) => {
      register(clip.id, el)
    },
    [clip.id, register],
  )
  const handleVideoError = useCallback(() => {
    if (!useFallback && fallbackSrc) {
      setUseFallback(true)
    }
  }, [fallbackSrc, useFallback])
  if (!src) return null

  const fit = clip.fit === 'cover' ? 'object-cover' : 'object-contain'
  if (asset.kind === 'image') {
    return (
      <img
        ref={setRef}
        src={src}
        alt=""
        decoding="async"
        draggable={false}
        onLoad={onReady}
        onError={handleVideoError}
        className={`pointer-events-none absolute inset-0 h-full w-full ${fit}`}
        style={{ opacity: 0 }}
      />
    )
  }
  if (asset.kind === 'audio') {
    return (
      <audio
        ref={setRef}
        src={src}
        preload="auto"
        onLoadedMetadata={onReady}
        onCanPlay={onReady}
        onCanPlayThrough={onReady}
        onSeeked={onReady}
      />
    )
  }
  return (
    <video
      ref={setRef}
      src={src}
      poster={!isTransparentVideo && clip.inPoint <= 0.15 ? (asset.coverUrl ?? undefined) : undefined}
      preload="auto"
      playsInline
      onLoadedMetadata={onReady}
      onLoadedData={onReady}
      onCanPlay={onReady}
      onCanPlayThrough={onReady}
      onSeeked={onReady}
      onError={handleVideoError}
      className={`pointer-events-none absolute inset-0 h-full w-full ${fit}`}
      style={{ opacity: 0, backgroundColor: 'transparent' }}
    />
  )
})

const FrameOverlaysLayer = memo(function FrameOverlaysLayer({
  timeline,
  store,
  disabled,
}: {
  timeline: EditorTimeline
  store: PlaybackStore
  disabled?: boolean
}) {
  const timelineRef = useRef(timeline)
  timelineRef.current = timeline
  const overlayKey = useSyncExternalStore(store.subscribe, () =>
    activeOverlayKey(timelineRef.current, store.getTime()),
  )
  const overlays = useMemo(() => {
    if (disabled || !overlayKey) return []
    return clipEffectOverlays(activeEffectStack(timeline, store.getTime()))
  }, [disabled, overlayKey, store, timeline])

  if (overlays.length === 0) return null
  return (
    <>
      {overlays.map((overlay, index) => (
        <div
          key={`fx-overlay-${index}-${overlay.animation ?? 'static'}`}
          className="pointer-events-none absolute inset-0 z-[5]"
          style={{
            background: overlay.background,
            backgroundSize: overlay.backgroundSize,
            opacity: overlay.opacity ?? 0.6,
            mixBlendMode: (overlay.mixBlendMode as CSSProperties['mixBlendMode']) || 'screen',
            animationName: overlay.animation,
            animationDuration: overlay.animationDuration || '8s',
            animationTimingFunction: 'linear',
            animationIterationCount: 'infinite',
          }}
        />
      ))}
    </>
  )
})

function activePlaceholderClipAt(
  timeline: EditorTimeline,
  assets: Map<string, EditorAsset>,
  time: number,
): EditorClip | null {
  const visibleVideoIds = new Set(
    timeline.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id),
  )
  let foundPlaceholder: EditorClip | null = null
  for (const clip of timeline.clips) {
    if (clip.role !== 'media' || !visibleVideoIds.has(clip.trackId)) continue
    if (!(clip.start <= time && time < clipEnd(clip))) continue
    if (isPlaceholderClip(clip)) {
      foundPlaceholder = clip
    } else if (assets.has(clip.assetId)) {
      // Existe mídia real cobrindo este instante na composição -> não mostrar slate de espaço reservado
      return null
    }
  }
  return foundPlaceholder
}

const PlaceholderSlateLayer = memo(function PlaceholderSlateLayer({
  timeline,
  assets,
  store,
}: {
  timeline: EditorTimeline
  assets: Map<string, EditorAsset>
  store: PlaybackStore
}) {
  const timelineRef = useRef(timeline)
  timelineRef.current = timeline
  const assetsRef = useRef(assets)
  assetsRef.current = assets
  const activeId = useSyncExternalStore(
    store.subscribe,
    () => activePlaceholderClipAt(timelineRef.current, assetsRef.current, store.getTime())?.id ?? '',
  )
  const clip = useMemo(
    () => (activeId ? timeline.clips.find((c) => c.id === activeId) ?? null : null),
    [activeId, timeline.clips],
  )
  if (!clip?.aiSlot) return null
  const status = resolveEffectiveClipSlotStatus(clip) ?? clip.aiSlot.slotStatus
  const statusLabel = EDITOR_SCENE_SLOT_STATUS_LABELS[status]
  return (
    <div
      data-testid="editor-placeholder-slate"
      className="pointer-events-none absolute inset-0 z-[4] flex flex-col items-center justify-center bg-night/92 px-6 text-center"
    >
      <div className="rounded-xl border border-border bg-card/90 px-5 py-4 shadow-lg backdrop-blur-sm">
        <div className="text-[10px] font-semibold text-muted">
          Montagem Progressiva · Espaço Reservado
        </div>
        <div className="mt-1.5 font-display text-xl text-text">
          Cena {clip.aiSlot.sceneId}
          {clip.aiSlot.musicalSection ? ` · ${clip.aiSlot.musicalSection}` : ''}
        </div>
        <div className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-border-strong bg-elevated px-3 py-1 text-[11px] font-medium text-muted">
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              status === 'processing'
                ? 'animate-pulse bg-accent'
                : status === 'needs_correction'
                  ? 'bg-danger'
                  : 'bg-muted-2'
            }`}
          />
          {statusLabel}
        </div>
        <div className="mt-2 text-[11px] text-muted-2">
          O áudio master segue sincronizado; o vídeo entrará automaticamente neste trecho assim que concluir.
        </div>
      </div>
    </div>
  )
})

const TextOverlayLayer = memo(function TextOverlayLayer({
  timeline,
  store,
  frameWidth,
  frameHeight,
}: {
  timeline: EditorTimeline
  store: PlaybackStore
  frameWidth: number
  frameHeight: number
}) {
  const timelineRef = useRef(timeline)
  timelineRef.current = timeline
  const activeKey = useSyncExternalStore(store.subscribe, () =>
    activeTextKey(timelineRef.current, store.getTime()),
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

  const activeTextClips = useMemo(() => {
    if (!activeKey) return []
    const activeIds = new Set(activeKey.split('|'))
    return timeline.clips
      .filter((clip) => {
        if (!isTextClip(clip) || !activeIds.has(clip.id)) return false
        const track = trackById.get(clip.trackId)
        return Boolean(track && track.kind === 'text' && !track.hidden)
      })
      .sort((a, b) => (trackOrder.get(b.trackId) ?? 0) - (trackOrder.get(a.trackId) ?? 0))
  }, [activeKey, timeline.clips, trackById, trackOrder])

  if (activeTextClips.length === 0) return null
  return (
    <>
      {activeTextClips.map((clip) => (
        <TextOverlay
          key={clip.id}
          clip={clip}
          store={store}
          frameWidth={frameWidth}
          frameHeight={frameHeight}
        />
      ))}
    </>
  )
})

export const PreviewPlayer = forwardRef<
  PreviewPlayerHandle,
  {
    timeline: EditorTimeline
    assets: Map<string, EditorAsset>
    store: PlaybackStore
    previewScale?: PreviewScaleOption
    compareMode?: boolean
    selectedMotionClip?: EditorClip | null
    auditionMotion?: AuditionMotionState | null
    onPatchMotionProperties?: (patch: Partial<AtlasMotionProperties>) => void
    onInsertAuditionToTimeline?: () => void
    onCloseAudition?: () => void
  }
>(function PreviewPlayer(
  {
    timeline,
    assets,
    store,
    previewScale = 'fit',
    compareMode = false,
    selectedMotionClip,
    auditionMotion,
    onPatchMotionProperties,
    onInsertAuditionToTimeline,
    onCloseAudition,
  },
  ref,
) {
  const containerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ width: 0, height: 0 })
  const entries = useRef(new Map<string, MediaEntry>())
  const previewAssetsRef = useRef(assets)
  previewAssetsRef.current = assets
  const wmRefs = useRef(new Map<string, HTMLImageElement>())
  const timelineRef = useRef(timeline)
  timelineRef.current = timeline
  const compareRef = useRef(compareMode)
  compareRef.current = compareMode
  const auditionRef = useRef(auditionMotion)
  auditionRef.current = auditionMotion

  const key = useSyncExternalStore(store.subscribe, () => nearKey(timelineRef.current, store.getTime()))
  const nearIds = useMemo(() => new Set(key ? key.split('|') : []), [key])

  const trackById = useMemo(() => new Map(timeline.tracks.map((track) => [track.id, track])), [timeline.tracks])
  const trackOrder = useMemo(() => {
    const order = new Map<string, number>()
    timeline.tracks.forEach((track, index) => order.set(track.id, index))
    return order
  }, [timeline.tracks])
  const clipById = useMemo(() => new Map(timeline.clips.map((clip) => [clip.id, clip])), [timeline.clips])

  const mounted = useMemo(
    () =>
      timeline.clips
        .filter(
          (clip) =>
            !isEffectClip(clip) && !isTextClip(clip) && nearIds.has(clip.id) && trackById.has(clip.trackId),
        )
        .sort((a, b) => (trackOrder.get(b.trackId) ?? 0) - (trackOrder.get(a.trackId) ?? 0)),
    [nearIds, timeline.clips, trackById, trackOrder],
  )

  const syncAll = useCallback(() => {
    const tl = timelineRef.current
    const time = store.getTime()
    const playing = store.isPlaying()
    const bypass = compareRef.current
    const totalDur = timelineDuration(tl)
    const holdLastFrameAtEnd = !playing && totalDur > 0 && Math.abs(time - totalDur) < 0.02

    // 1º: sincroniza as faixas de áudio com o relógio da timeline
    for (const entry of entries.current.values()) {
      if (entry.el instanceof HTMLAudioElement) {
        syncMedia(entry, time, playing, tl.fps, bypass, holdLastFrameAtEnd)
      }
    }

    // 2º: durante o play, escraviza os vídeos ao relógio real do <audio> tocando nos alto-falantes
    // (elimina a defasagem de 50–120 ms entre performance.now() e o buffer de áudio do Windows).
    let videoClockTime = time
    let hasMasterAudioClock = false
    if (playing) {
      let masterAudio: { clip: EditorClip; el: HTMLAudioElement; span: number } | null = null
      for (const entry of entries.current.values()) {
        if (!(entry.el instanceof HTMLAudioElement)) continue
        if (!entry.audible || entry.el.paused || entry.el.seeking || entry.el.readyState < 2) continue
        const end = clipEnd(entry.clip)
        if (entry.clip.start > time || time >= end) continue
        const span = end - entry.clip.start
        if (!masterAudio || span > masterAudio.span) {
          masterAudio = { clip: entry.clip, el: entry.el, span }
        }
      }
      if (masterAudio) {
        const audioTimelineTime = masterAudio.clip.start + (masterAudio.el.currentTime - masterAudio.clip.inPoint)
        if (Number.isFinite(audioTimelineTime) && Math.abs(audioTimelineTime - time) <= 0.35) {
          videoClockTime = Math.max(0, audioTimelineTime)
          hasMasterAudioClock = true
        }
      }
    }

    // 3º: sincroniza vídeos e imagens contra o relógio real do áudio
    for (const entry of entries.current.values()) {
      if (!(entry.el instanceof HTMLAudioElement)) {
        syncMedia(entry, videoClockTime, playing, tl.fps, bypass, holdLastFrameAtEnd, hasMasterAudioClock)
      }
    }

    if (stageRef.current) {
      const nextFilter = bypass ? '' : activeEffectCss(tl, time)
      if (stageRef.current.style.filter !== nextFilter) {
        stageRef.current.style.filter = nextFilter
      }
    }

    if (tl.watermarks.length > 0 && wmRefs.current.size > 0) {
      const dur = Math.max(0.001, timelineDuration(tl))
      for (const wm of tl.watermarks) {
        const el = wmRefs.current.get(wm.id)
        if (!el) continue
        const style = resolveAnimationStyle(wm.animation, time, dur)
        el.style.opacity = String(Math.max(0, Math.min(1, wm.opacity * style.opacity)))
        el.style.transform = [wm.corner === 'center' ? 'translate(-50%, -50%)' : '', style.transform].filter(Boolean).join(' ')
        el.style.filter = style.filter || ''
      }
    }
  }, [store])

  useEffect(() => store.subscribe(syncAll), [store, syncAll])

  useEffect(() => {
    for (const entry of entries.current.values()) {
      const clip = clipById.get(entry.clip.id)
      const track = clip ? trackById.get(clip.trackId) : undefined
      if (!clip || !track) continue
      entry.clip = clip
      entry.visible = track.kind === 'video' && !track.hidden
      entry.audible = !track.muted && !clip.muted
      const asset = assets.get(clip.assetId)
      entry.syncCritical = Boolean(
        asset && (asset.kind === 'audio' || asset.origin === 'lipsync' || (asset.kind === 'video' && asset.hasAudio)),
      )
    }
    syncAll()
  }, [assets, clipById, compareMode, syncAll, timeline.watermarks, timeline.clips, trackById])

  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    const ratio = aspectRatioValue(timeline.aspect)
    const scaleFactor =
      previewScale === '0.75' ? 0.75 : previewScale === '0.5' ? 0.5 : 1

    const measure = () => {
      const width = node.clientWidth
      const height = node.clientHeight
      if (!width || !height) return
      const availW = Math.max(80, Math.floor(width * scaleFactor))
      const availH = Math.max(80, Math.floor(height * scaleFactor))
      if (availW / availH > ratio) {
        setBox({ width: Math.floor(availH * ratio), height: availH })
      } else {
        setBox({ width: availW, height: Math.floor(availW / ratio) })
      }
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [previewScale, timeline.aspect])

  const register = useCallback(
    (clipId: string, el: MediaEl | null) => {
      if (!el) {
        entries.current.delete(clipId)
        return
      }
      const clip = timelineRef.current.clips.find((item) => item.id === clipId)
      if (!clip) return
      const track = timelineRef.current.tracks.find((item) => item.id === clip.trackId)
      if (el instanceof HTMLVideoElement || el instanceof HTMLAudioElement) {
        el.preservesPitch = true
      }
      const asset = previewAssetsRef.current.get(clip.assetId)
      const entry: MediaEntry = {
        clip,
        el,
        visible: Boolean(track && track.kind === 'video' && !track.hidden),
        audible: Boolean(track && !track.muted && !clip.muted),
        syncCritical: Boolean(
          asset && (asset.kind === 'audio' || asset.origin === 'lipsync' || (asset.kind === 'video' && asset.hasAudio)),
        ),
        playPending: false,
      }
      entries.current.set(clipId, entry)
      syncMedia(
        entry,
        store.getTime(),
        store.isPlaying(),
        timelineRef.current.fps,
        compareRef.current,
      )
    },
    [store],
  )

  const getBackdropMedia = useCallback((): BackdropMediaElement => {
    const time = store.getTime()
    let best: { order: number; el: HTMLVideoElement | HTMLImageElement } | null = null
    for (const entry of entries.current.values()) {
      if (!entry.visible || entry.el instanceof HTMLAudioElement) continue
      if (entry.clip.start <= time && time < clipEnd(entry.clip)) {
        const ord = trackOrder.get(entry.clip.trackId) ?? 999
        if (!best || ord < best.order) {
          best = { order: ord, el: entry.el }
        }
      }
    }
    return best?.el ?? null
  }, [store, trackOrder])

  useImperativeHandle(
    ref,
    () => ({
      captureFramePng: async () => {
        const tl = timelineRef.current
        const time = store.getTime()
        const bypass = compareRef.current
        const { width: W, height: H } = resolveSnapshotDimensions(tl.aspect)

        const outCanvas = document.createElement('canvas')
        outCanvas.width = W
        outCanvas.height = H
        const ctx = outCanvas.getContext('2d')
        if (!ctx) return null

        ctx.fillStyle = '#000000'
        ctx.fillRect(0, 0, W, H)

        // 1. Mídia visível ordenada de baixo para cima
        const activeMediaEntries = [...entries.current.values()]
          .filter(
            (e) =>
              e.visible &&
              !(e.el instanceof HTMLAudioElement) &&
              e.clip.start <= time &&
              time < clipEnd(e.clip),
          )
          .sort(
            (a, b) =>
              (trackOrder.get(b.clip.trackId) ?? 0) - (trackOrder.get(a.clip.trackId) ?? 0),
          )

        const globalFxFilter = bypass ? '' : activeEffectCss(tl, time)

        for (const entry of activeMediaEntries) {
          const mediaEl = entry.el as HTMLVideoElement | HTMLImageElement
          const srcW =
            mediaEl instanceof HTMLVideoElement ? mediaEl.videoWidth : mediaEl.naturalWidth
          const srcH =
            mediaEl instanceof HTMLVideoElement ? mediaEl.videoHeight : mediaEl.naturalHeight
          if (!srcW || !srcH) continue

          const fitScale =
            entry.clip.fit === 'cover' ? Math.max(W / srcW, H / srcH) : Math.min(W / srcW, H / srcH)
          const userScale = Number.isFinite(entry.clip.scale) ? entry.clip.scale : 1
          const drawW = srcW * fitScale * userScale
          const drawH = srcH * fitScale * userScale
          const drawX = (W - drawW) / 2
          const drawY = (H - drawH) / 2

          ctx.save()
          ctx.globalAlpha = Math.max(0, Math.min(1, entry.clip.opacity))
          const gradeFilter = bypass ? '' : buildParametricColorGradeCssFilter(entry.clip.colorGrade)
          const clipFilter = bypass ? '' : clipCssFilter(entry.clip.effects)
          const combinedFilter = [gradeFilter, clipFilter, globalFxFilter].filter(Boolean).join(' ')
          ctx.filter = combinedFilter || 'none'
          ctx.drawImage(mediaEl, drawX, drawY, drawW, drawH)
          ctx.restore()
        }

        // 2. Títulos animados AtlasMotion ativos ou prévia de audição
        const titleCanvas = document.createElement('canvas')
        titleCanvas.width = W
        titleCanvas.height = H
        const titleCtx = titleCanvas.getContext('2d', { alpha: true })

        if (titleCtx) {
          const backdrop = getBackdropMedia()
          const currentAudition = auditionRef.current
          if (currentAudition && !selectedMotionClip) {
            await ensureMotionModelLoaded(currentAudition.templateId)
            const elapsedAttr = containerRef.current
              ?.querySelector('[data-audition-elapsed]')
              ?.getAttribute('data-audition-elapsed')
            const elapsedSec = elapsedAttr ? Math.max(0.04, Number(elapsedAttr)) : 1.2
            const renderProps =
              currentAudition.templateId === 'V725' &&
              currentAudition.properties.useBackdropMedia !== false &&
              backdrop
                ? { ...currentAudition.properties, media: backdrop }
                : currentAudition.properties
            AtlasMotion.renderAt(titleCtx, currentAudition.templateId, renderProps, elapsedSec)
            ctx.drawImage(titleCanvas, 0, 0)
          } else {
            const activeMotionClips = tl.clips
              .filter((clip) => {
                if (!isMotionTextClip(clip) || !(clip.start <= time && time < clipEnd(clip))) {
                  return false
                }
                const tr = trackById.get(clip.trackId)
                return Boolean(tr && tr.kind === 'text' && !tr.hidden)
              })
              .sort(
                (a, b) => (trackOrder.get(b.trackId) ?? 0) - (trackOrder.get(a.trackId) ?? 0),
              )

            for (const clip of activeMotionClips) {
              if (!clip.text) continue
              await ensureMotionModelLoaded(clip.text.templateId)
              const meta = motionModelMetaById(clip.text.templateId)
              const base = defaultPropertiesForModel(meta?.options)
              const props = clip.text.motion
                ? normalizeMotionProperties(clip.text.motion, base)
                : base
              const localSeconds = Math.max(0, clip.inPoint + (time - clip.start))
              const renderProps =
                clip.text.templateId === 'V725' && props.useBackdropMedia !== false && backdrop
                  ? { ...props, media: backdrop }
                  : props
              AtlasMotion.renderAt(titleCtx, clip.text.templateId, renderProps, localSeconds)
              ctx.drawImage(titleCanvas, 0, 0)
            }
          }
          releaseCanvasMemory(titleCanvas)
        }

        // 3. Marcas d'água visíveis
        for (const wm of tl.watermarks) {
          const imgEl = wmRefs.current.get(wm.id)
          if (!imgEl || !imgEl.naturalWidth || !imgEl.naturalHeight) continue
          const drawW = W * wm.scale
          const drawH = (drawW * imgEl.naturalHeight) / imgEl.naturalWidth
          const marginX = W * wm.margin
          const marginY = H * wm.margin
          const drawX =
            wm.corner === 'center' ? (W - drawW) / 2 : wm.corner === 'top-right' || wm.corner === 'bottom-right'
              ? W - marginX - drawW
              : marginX
          const drawY =
            wm.corner === 'center' ? (H - drawH) / 2 : wm.corner === 'bottom-left' || wm.corner === 'bottom-right'
              ? H - marginY - drawH
              : marginY
          ctx.save()
          ctx.globalAlpha = Math.max(0, Math.min(1, wm.opacity))
          ctx.drawImage(imgEl, drawX, drawY, drawW, drawH)
          ctx.restore()
        }

        const blob = await new Promise<Blob | null>((resolve) =>
          outCanvas.toBlob((b) => resolve(b), 'image/png'),
        )
        releaseCanvasMemory(outCanvas)
        return blob ? { blob, width: W, height: H } : null
      },
    }),
    [getBackdropMedia, selectedMotionClip, store, trackById, trackOrder],
  )

  const empty = timeline.clips.length === 0
  const auditionMeta = auditionMotion ? motionModelMetaById(auditionMotion.templateId) : null
  const specialModeTag = auditionMotion
    ? `PRÉVIA · ${auditionMotion.presetName || auditionMeta?.name || auditionMotion.templateId}`
    : compareMode
      ? 'COMPARAÇÃO A/B · ORIGINAL SEM EFEITOS'
      : null

  return (
    <div ref={containerRef} className="relative flex h-full w-full items-center justify-center">
      {specialModeTag ? (
        <span className="pointer-events-none absolute left-2 top-1.5 z-30 rounded border border-gold-line bg-night/90 px-2 py-0.5 text-xs font-medium tracking-wide text-ivory">
          {specialModeTag}
        </span>
      ) : null}

      <div
        data-preview-stage
        onClick={() => {
          if (!empty) store.toggle()
        }}
        title={empty ? undefined : 'Clique para dar play / pausar'}
        className="relative overflow-hidden rounded-[3px] bg-black shadow-[0_12px_40px_rgba(0,0,0,0.68)] ring-1 ring-white/[0.1]"
        style={{ width: box.width, height: box.height, cursor: empty ? 'default' : 'pointer' }}
      >
        <div ref={stageRef} className="absolute inset-0">
          {mounted.map((clip) => {
            const asset = assets.get(clip.assetId)
            if (!asset) return null
            const src = assetPlaybackUrl(asset, Boolean(clip.creativeMeta?.hasAlpha))
            if (!src) return null
            return (
              <PreviewMediaElement
                key={`${clip.id}|${src}`}
                clip={clip}
                asset={asset}
                register={register}
                onReady={syncAll}
              />
            )
          })}
        </div>
        {empty && !auditionMotion ? (
          <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-xs leading-relaxed text-muted-2">
            Arraste vídeos, músicas ou títulos da biblioteca para a timeline para começar.
          </div>
        ) : null}
        <PlaceholderSlateLayer timeline={timeline} assets={assets} store={store} />
        <FrameOverlaysLayer timeline={timeline} store={store} disabled={compareMode} />
        <TextOverlayLayer
          timeline={timeline}
          store={store}
          frameWidth={box.width}
          frameHeight={box.height}
        />
        <MotionTitleLayer
          timeline={timeline}
          store={store}
          frameWidth={box.width}
          frameHeight={box.height}
          selectedMotionClip={selectedMotionClip}
          auditionMotion={auditionMotion}
          getBackdropMedia={getBackdropMedia}
          onPatchMotionProperties={onPatchMotionProperties}
          onInsertAuditionToTimeline={onInsertAuditionToTimeline}
          onCloseAudition={onCloseAudition}
        />
        {timeline.watermarks.map((watermark) => {
          const watermarkAsset = assets.get(watermark.assetId)
          const watermarkSrc =
            watermarkAsset && watermarkAsset.kind === 'image'
              ? assetPlaybackUrl(watermarkAsset) || watermarkAsset.coverUrl || null
              : null
          if (!watermarkSrc) return null
          return (
            <img
              key={watermark.id}
              ref={(el) => {
                if (el) wmRefs.current.set(watermark.id, el)
                else wmRefs.current.delete(watermark.id)
              }}
              src={watermarkSrc}
              alt=""
              draggable={false}
              className="pointer-events-none absolute z-20 object-contain"
              style={{
                width: `${watermark.scale * 100}%`,
                opacity: watermark.opacity,
                transformOrigin: 'center center',
                ...watermarkCssPosition(watermark.corner, watermark.margin * 100),
              }}
            />
          )
        })}
      </div>
    </div>
  )
})
