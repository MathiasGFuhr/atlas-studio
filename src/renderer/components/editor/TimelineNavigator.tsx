import { memo, useMemo, useRef, type PointerEvent } from 'react'
import { Crosshair, LocateFixed, Rows2 } from 'lucide-react'
import { formatDuration, type EditorTimeline } from '@shared/editor/types'
import { clipDuration } from '@shared/editor/timelineOps'
import { cn } from '../../lib/utils'

export const TimelineNavigator = memo(function TimelineNavigator({
  timeline, totalWidth, visibleWidth, scrollLeft, zoom, following, compact,
  onScroll, onCenter, onToggleFollow, onToggleCompact,
}: {
  timeline: EditorTimeline
  totalWidth: number
  visibleWidth: number
  scrollLeft: number
  zoom: number
  following: boolean
  compact: boolean
  onScroll: (left: number) => void
  onCenter: () => void
  onToggleFollow: () => void
  onToggleCompact: () => void
}) {
  const mapRef = useRef<HTMLDivElement>(null)
  const gesture = useRef<{ offset: number; id: number } | null>(null)
  const max = Math.max(0, totalWidth - visibleWidth)
  const span = Math.max(1, totalWidth)
  const segments = useMemo(() => {
    const tracks = new Map(timeline.tracks.map((track, index) => [track.id, { index, kind: track.kind }]))
    return timeline.clips.flatMap(clip => {
      const track = tracks.get(clip.trackId)
      return track ? [{ id: clip.id, start: clip.start, duration: clipDuration(clip), ...track }] : []
    })
  }, [timeline.clips, timeline.tracks])
  const colors = { video: 'bg-track-video', audio: 'bg-track-audio', text: 'bg-track-text', effect: 'bg-track-fx' }
  const move = (event: PointerEvent<HTMLDivElement>) => {
    if (gesture.current?.id !== event.pointerId || !mapRef.current) return
    const rect = mapRef.current.getBoundingClientRect()
    const x = (event.clientX - rect.left) / Math.max(1, rect.width) * span
    onScroll(Math.max(0, Math.min(max, x - gesture.current.offset)))
  }
  const finish = () => { gesture.current = null }
  const btn = 'flex h-7 w-7 shrink-0 items-center justify-center rounded text-muted hover:bg-hover hover:text-text focus-visible:outline focus-visible:outline-accent'
  return (
    <div className="flex h-9 shrink-0 items-center gap-2 border-t border-border-soft bg-topbar px-2">
      <button className={btn} type="button" onClick={onCenter} title="Centralizar cursor de reprodução" aria-label="Centralizar cursor de reprodução"><Crosshair size={16}/></button>
      <button className={cn(btn, following && 'bg-accent-subtle text-accent')} type="button" onClick={onToggleFollow} aria-pressed={following} title={following ? 'Seguir reprodução (pausa ao navegar manualmente)' : 'Retomar acompanhamento da reprodução'} aria-label="Seguir reprodução"><LocateFixed size={16}/></button>
      <button className={cn(btn, compact && 'bg-accent-subtle text-accent')} type="button" onClick={onToggleCompact} aria-pressed={compact} title="Alternar altura das faixas" aria-label="Alternar altura das faixas"><Rows2 size={16}/></button>
      <div ref={mapRef} data-testid="timeline-overview" role="slider" tabIndex={0} aria-label="Navegar pela timeline" aria-valuemin={0} aria-valuemax={Math.round(max / zoom)} aria-valuenow={Math.round(Math.min(max, scrollLeft) / zoom)}
        onPointerDown={event => {
          if (event.button !== 0 || !mapRef.current) return
          event.preventDefault()
          event.currentTarget.focus()
          const rect = mapRef.current.getBoundingClientRect()
          const x = (event.clientX - rect.left) / Math.max(1, rect.width) * span
          gesture.current = { id: event.pointerId, offset: x >= scrollLeft && x <= scrollLeft + visibleWidth ? x - scrollLeft : visibleWidth / 2 }
          event.currentTarget.setPointerCapture(event.pointerId)
          move(event)
        }} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
        onKeyDown={event => {
          let next = scrollLeft
          if (event.key === 'ArrowLeft') next -= visibleWidth / 5
          else if (event.key === 'ArrowRight') next += visibleWidth / 5
          else if (event.key === 'Home') next = 0
          else if (event.key === 'End') next = max
          else return
          event.preventDefault(); event.stopPropagation(); onScroll(Math.max(0, Math.min(max, next)))
        }}
        title="Arraste a janela para navegar sem mover o cursor" className="relative h-6 min-w-16 flex-1 cursor-grab touch-none select-none overflow-hidden rounded border border-border-strong bg-night focus-visible:outline focus-visible:outline-accent active:cursor-grabbing">
        {segments.map(s => {
          const tracks = Math.max(1, timeline.tracks.length)
          return <div key={s.id} className={cn('pointer-events-none absolute opacity-75', colors[s.kind])} style={{ left: `${s.start * zoom / span * 100}%`, width: `${s.duration * zoom / span * 100}%`, top: `${s.index / tracks * 100}%`, height: `${100 / tracks}%` }} />
        })}
        <div className="pointer-events-none absolute inset-y-0 rounded-sm border-2 border-ivory/90 bg-white/15 shadow-sm" style={{ left: `${Math.min(max,scrollLeft) / span * 100}%`, width: `${Math.min(1, visibleWidth / span) * 100}%` }}/>
      </div>
      <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted" title="Intervalo visível">{formatDuration(scrollLeft / zoom)} – {formatDuration((scrollLeft + visibleWidth) / zoom)}</span>
    </div>
  )
})
