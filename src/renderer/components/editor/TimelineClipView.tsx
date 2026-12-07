import {
  memo,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { AlertTriangle, Check, Clock, Loader2, Pencil, VolumeX, X } from 'lucide-react'
import { motionModelMetaById } from '@shared/editor/atlasMotion'
import { editorEffectById } from '@shared/editor/effectsCatalog'
import {
  EDITOR_SCENE_SLOT_STATUS_LABELS,
  EDITOR_SCENE_SLOT_STATUS_SHORT_LABELS,
  resolveEffectiveClipSlotStatus,
  type EditorSceneSlotStatus,
} from '@shared/editor/progressiveEdit'
import { editorTextTemplateById } from '@shared/editor/textTemplatesCatalog'
import { editorTransitionById } from '@shared/editor/transitionsCatalog'
import { formatDuration, type EditorAsset, type EditorClip, type EditorWaveform } from '@shared/editor/types'
import {
  clipDuration,
  isEffectClip,
  isMotionTextClip,
  isPlaceholderClip,
  isTextClip,
} from '@shared/editor/timelineOps'
import { loadWaveform } from '../../lib/editor/editorMedia'
import { cn } from '../../lib/utils'

const MAX_THUMB_SLOTS = 180
const MIN_DURATION = 0.001

const ThumbStrip = memo(function ThumbStrip({
  thumbsUrl,
  thumbsCount,
  thumbsTileWidth,
  assetDuration,
  isImage,
  inPoint,
  width,
  height,
  zoom,
}: {
  thumbsUrl: string
  thumbsCount: number
  thumbsTileWidth: number
  assetDuration: number
  isImage: boolean
  inPoint: number
  width: number
  height: number
  zoom: number
}) {
  if (!thumbsUrl || thumbsCount < 1 || thumbsTileWidth < 1) return null
  const scale = height / 64
  let tile = Math.max(10, thumbsTileWidth * scale)
  const slots = Math.ceil(width / tile)
  if (slots > MAX_THUMB_SLOTS) tile = width / MAX_THUMB_SLOTS
  const count = Math.min(MAX_THUMB_SLOTS, Math.ceil(width / tile))
  const stripWidth = thumbsCount * thumbsTileWidth * scale
  const tileDrawn = thumbsTileWidth * scale
  const items: ReactNode[] = []
  for (let index = 0; index < count; index += 1) {
    const x = index * tile
    const time = inPoint + (x + tile / 2) / zoom
    const frame =
      isImage || assetDuration <= 0
        ? 0
        : Math.max(0, Math.min(thumbsCount - 1, Math.floor((time / assetDuration) * thumbsCount)))
    items.push(
      <div
        key={index}
        className="absolute top-0 h-full"
        style={{
          left: x,
          width: Math.ceil(tile),
          backgroundImage: `url("${thumbsUrl}")`,
          backgroundSize: `${stripWidth}px ${height}px`,
          backgroundPosition: `-${frame * tileDrawn}px 0`,
          backgroundRepeat: 'no-repeat',
        }}
      />,
    )
  }
  return <div className="pointer-events-none absolute inset-x-0 bottom-0 top-[18px] overflow-hidden opacity-45">{items}</div>
})

const Waveform = memo(function Waveform({
  asset,
  inPoint,
  outPoint,
  volume,
  muted,
  width,
  height,
}: {
  asset: EditorAsset
  inPoint: number
  outPoint: number
  volume: number
  muted: boolean
  width: number
  height: number
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [waveform, setWaveform] = useState<EditorWaveform | null>(null)

  useEffect(() => {
    let cancelled = false
    void loadWaveform(asset).then((value) => {
      if (!cancelled) setWaveform(value)
    })
    return () => {
      cancelled = true
    }
  }, [asset])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !waveform) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const drawWidth = Math.min(4096, Math.max(1, Math.floor(width * ratio)))
    const drawHeight = Math.max(1, Math.floor(height * ratio))
    if (canvas.width !== drawWidth) canvas.width = drawWidth
    if (canvas.height !== drawHeight) canvas.height = drawHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, drawWidth, drawHeight)
    const mid = drawHeight * 0.58
    // Linha de referência central sutil (-inf dB)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.08)'
    ctx.fillRect(0, Math.round(mid), drawWidth, 1)
    ctx.fillStyle = muted ? 'rgba(148, 163, 184, 0.35)' : 'rgba(53, 191, 155, 0.78)'
    const peaks = waveform.peaks
    const pps = Math.max(1, waveform.peaksPerSecond)
    const duration = Math.max(MIN_DURATION, outPoint - inPoint)
    const volScale = Math.min(1.4, Math.max(0.2, volume))
    const step = drawWidth > 1200 ? 2 : 1
    for (let x = 0; x < drawWidth; x += step) {
      const local = inPoint + (x / drawWidth) * duration
      const index = Math.max(0, Math.min(peaks.length - 1, Math.floor(local * pps)))
      const peak = peaks[index] ?? 0
      const bar = Math.max(1, peak * (drawHeight * 0.66) * volScale)
      ctx.fillRect(x, mid - bar / 2, step, bar)
    }
  }, [height, inPoint, muted, outPoint, volume, waveform, width])

  if (!waveform) return null
  return <canvas ref={canvasRef} className="pointer-events-none absolute inset-0 h-full w-full" />
})

export const TimelineClipView = memo(function TimelineClipView({
  clip,
  asset,
  zoom,
  height,
  selected,
  locked,
  inView = true,
  onPointerDown,
  onRemoveTransition,
}: {
  clip: EditorClip
  asset: EditorAsset | undefined
  zoom: number
  height: number
  selected: boolean
  locked: boolean
  inView?: boolean
  onPointerDown: (event: ReactPointerEvent, clip: EditorClip, mode: 'move' | 'trim-start' | 'trim-end') => void
  onRemoveTransition?: (clipId: string) => void
}) {
  const duration = clipDuration(clip)
  const width = Math.max(4, duration * zoom)
  const inner = height - 6
  const effect = isEffectClip(clip)
  const text = isTextClip(clip)
  const placeholder = isPlaceholderClip(clip)
  const slotStatus: EditorSceneSlotStatus | null = !effect && !text ? resolveEffectiveClipSlotStatus(clip) : null
  const motionText = isMotionTextClip(clip)
  const motionMeta = motionText && clip.text ? motionModelMetaById(clip.text.templateId) : undefined
  const effectDef = effect && clip.effectId ? editorEffectById(clip.effectId) : undefined
  const textTemplate = text && !motionText && clip.text ? editorTextTemplateById(clip.text.templateId) : undefined
  const transitionDef = clip.transitionOut ? editorTransitionById(clip.transitionOut.id) : undefined
  const kind = asset?.kind ?? 'video'

  // Paleta Atlas Noir NLE coesa (zero roxo ou marrom lamacento)
  const slotTone =
    slotStatus === 'awaiting_generation'
      ? 'bg-input/95 border-dashed border-border-strong text-muted'
      : slotStatus === 'processing'
        ? 'bg-accent-subtle/85 border-accent/70 text-ivory'
        : slotStatus === 'provisional'
          ? 'bg-info-subtle/90 border-info/70 text-ivory'
          : slotStatus === 'qc_approved'
            ? 'bg-[var(--color-track-video-bg)] border-[var(--color-track-video-border)] text-ivory'
            : slotStatus === 'needs_correction'
              ? 'bg-danger-subtle/95 border-danger/85 text-ivory'
              : slotStatus === 'manually_edited'
                ? 'bg-[var(--color-track-text-bg)] border-gold/80 text-ivory'
                : null

  const tone =
    slotTone ??
    (effect
      ? 'bg-[var(--color-track-fx-bg)] border-[var(--color-track-fx-border)] text-ivory'
      : motionText || text
        ? 'bg-[var(--color-track-text-bg)] border-[var(--color-track-text-border)] text-ivory'
        : kind === 'audio'
          ? 'bg-[var(--color-track-audio-bg)] border-[var(--color-track-audio-border)] text-ivory'
          : 'bg-[var(--color-track-video-bg)] border-[var(--color-track-video-border)] text-ivory')

  const topAccentColor = effect
    ? 'bg-[var(--color-track-fx-accent)]'
    : motionText || text
      ? 'bg-[var(--color-track-text-accent)]'
      : kind === 'audio'
        ? 'bg-[var(--color-track-audio-accent)]'
        : 'bg-[var(--color-track-video-accent)]'

  const baseName = effect
    ? effectDef?.label ?? clip.effectId ?? 'Efeito'
    : motionText
      ? `${clip.text?.motion?.title || clip.text?.title || motionMeta?.name || 'Título'}`
      : text
        ? clip.text?.title || textTemplate?.label || 'Texto'
        : placeholder
          ? `${clip.aiSlot?.sceneId || 'Cena'} · ${slotStatus ? EDITOR_SCENE_SLOT_STATUS_LABELS[slotStatus] : 'Aguardando'}`
          : asset?.name ?? 'Mídia ausente'

  const label = effect
    ? `FX · ${baseName}`
    : text
      ? `T · ${baseName}`
      : baseName

  const slotTitleSuffix = slotStatus
    ? ` · ${EDITOR_SCENE_SLOT_STATUS_LABELS[slotStatus]}${clip.aiSlot?.qcNote ? ` (${clip.aiSlot.qcNote})` : ''}`
    : ''

  return (
    <div
      data-clip-id={clip.id}
      data-slot-status={slotStatus ?? undefined}
      title={`${baseName} (${formatDuration(duration)})${slotTitleSuffix}`}
      onPointerDown={(event) => onPointerDown(event, clip, 'move')}
      className={cn(
        'group absolute top-[3px] select-none overflow-hidden rounded-[4px] border',
        tone,
        locked ? 'cursor-not-allowed opacity-70' : 'cursor-grab active:cursor-grabbing',
        selected && 'z-[2] border-ivory ring-1 ring-gold/85 shadow-sm',
        !effect && !text && !placeholder && !asset && 'border-danger/60 bg-danger-subtle',
      )}
      style={{ left: clip.start * zoom, width, height: inner }}
    >
      <span aria-hidden className={cn('pointer-events-none absolute inset-x-0 top-0 z-[2] h-[2px]', topAccentColor)} />
      {inView && !effect && !text && !placeholder && asset && kind !== 'audio' && asset.thumbsUrl ? (
        <ThumbStrip
          thumbsUrl={asset.thumbsUrl}
          thumbsCount={asset.thumbsCount}
          thumbsTileWidth={asset.thumbsTileWidth}
          assetDuration={asset.duration}
          isImage={asset.kind === 'image'}
          inPoint={clip.inPoint}
          width={width}
          height={Math.max(12, inner - 18)}
          zoom={zoom}
        />
      ) : null}
      {inView && !effect && !text && !placeholder && asset && kind === 'audio' ? (
        <Waveform
          asset={asset}
          inPoint={clip.inPoint}
          outPoint={clip.outPoint}
          volume={clip.volume}
          muted={clip.muted}
          width={width}
          height={inner}
        />
      ) : null}

      {width > 22 ? (
        <div className="pointer-events-none relative z-[1] flex items-center gap-1 bg-gradient-to-b from-black/55 to-transparent px-2 pb-1 pt-[4px] text-[11px] font-medium leading-[14px]">
          {!effect && !text && !placeholder && !asset ? (
            <AlertTriangle className="h-3 w-3 shrink-0 text-danger" />
          ) : null}
          {slotStatus === 'needs_correction' ? (
            <AlertTriangle className="h-3 w-3 shrink-0 text-danger" />
          ) : slotStatus === 'processing' ? (
            <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" />
          ) : slotStatus === 'awaiting_generation' ? (
            <Clock className="h-3 w-3 shrink-0 text-muted-2" />
          ) : slotStatus === 'qc_approved' ? (
            <Check className="h-3 w-3 shrink-0 text-success" />
          ) : slotStatus === 'manually_edited' ? (
            <Pencil className="h-2.5 w-2.5 shrink-0 text-[#d8b46e]" />
          ) : null}
          {!effect && !text && !placeholder && clip.muted ? (
            <VolumeX className="h-3 w-3 shrink-0 opacity-75" />
          ) : null}
          <span className="truncate">{label}</span>
          {slotStatus && width > 82 ? (
            <span
              className={cn(
                'shrink-0 rounded-[3px] px-1 py-[1px] text-[9px] font-semibold leading-none',
                slotStatus === 'qc_approved'
                  ? 'bg-success/25 text-success'
                  : slotStatus === 'provisional'
                    ? 'bg-info/25 text-info'
                    : slotStatus === 'processing'
                      ? 'bg-accent/25 text-accent'
                      : slotStatus === 'needs_correction'
                        ? 'bg-danger/30 text-danger'
                        : slotStatus === 'manually_edited'
                          ? 'bg-[#d8b46e]/25 text-[#fff3d1]'
                          : 'bg-white/10 text-muted',
              )}
            >
              {EDITOR_SCENE_SLOT_STATUS_SHORT_LABELS[slotStatus]}
            </span>
          ) : null}
          {width > 145 ? (
            <span className="ml-auto shrink-0 font-normal tabular-nums text-white/65">
              {formatDuration(duration)}
            </span>
          ) : null}
        </div>
      ) : null}

      {clip.transitionOut ? (
        <div
          title={`Transição: ${transitionDef?.label ?? clip.transitionOut.id} (${clip.transitionOut.duration.toFixed(1)}s) — clique no × para remover`}
          onPointerDown={(event) => event.stopPropagation()}
          className="absolute bottom-1 right-2 z-[5] flex max-w-[calc(100%-12px)] items-center gap-1 rounded-[3px] bg-black/65 px-1.5 py-0.5 text-[9px] font-semibold leading-none text-white shadow"
        >
          {width > 64 ? (
            <span className="truncate">{transitionDef?.label ?? clip.transitionOut.id}</span>
          ) : null}
          {!locked && onRemoveTransition ? (
            <button
              type="button"
              title={`Remover transição ${transitionDef?.label ?? clip.transitionOut.id}`}
              onClick={(event) => {
                event.stopPropagation()
                onRemoveTransition(clip.id)
              }}
              className="flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm hover:bg-white/20"
            >
              <X className="h-2.5 w-2.5" />
            </button>
          ) : null}
        </div>
      ) : null}

      {!locked ? (
        <>
          <div
            onPointerDown={(event) => {
              event.stopPropagation()
              onPointerDown(event, clip, 'trim-start')
            }}
            className="absolute inset-y-0 left-0 z-[4] w-[7px] cursor-ew-resize bg-transparent transition-colors hover:bg-white/45"
          />
          <div
            onPointerDown={(event) => {
              event.stopPropagation()
              onPointerDown(event, clip, 'trim-end')
            }}
            className="absolute inset-y-0 right-0 z-[4] w-[7px] cursor-ew-resize bg-transparent transition-colors hover:bg-white/45"
          />
        </>
      ) : null}
    </div>
  )
})
