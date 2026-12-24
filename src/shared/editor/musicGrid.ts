import type { EditorMusicalCutMarker } from './progressiveEdit'
import type { EditorTimeline } from './types'
import { clipEnd, snapClipStart, snapTime } from './timelineOps'

/** Batidas e seções medidas na música, no relógio do arquivo de áudio. */
export type EditorMusicGrid = {
  assetId: string
  /** null quando a música não tem batida clara. */
  bpm: number | null
  beats: number[]
  downbeats: number[]
  sections: MusicSection[]
}

export type MusicSection = { start: number; end: number; label: string }

/** A mesma grade na posição em que a música está na timeline. */
export type TimelineMusicGrid = Omit<EditorMusicGrid, 'assetId'>

const BEAT_MIN_PX = 10
const BEAT_SNAP_PX = 6
const PLAYING_CUT_TOLERANCE_SEC = 0.15
const round3 = (value: number) => Math.round(value * 1000) / 1000

/** Só as faixas e os clipes de áudio: é o que identifica a música e muda pouco durante a edição. */
export function audioOnlyTimeline(timeline: EditorTimeline): Pick<EditorTimeline, 'tracks' | 'clips'> {
  const tracks = timeline.tracks.filter((track) => track.kind === 'audio')
  const ids = new Set(tracks.map((track) => track.id))
  return { tracks, clips: timeline.clips.filter((clip) => ids.has(clip.trackId)) }
}

/** Converte para o tempo da timeline. Mover, aparar ou dividir a música leva as batidas junto, sem nova análise. */
export function projectMusicGrid(timeline: EditorTimeline, grid: EditorMusicGrid): TimelineMusicGrid {
  const audible = new Set(timeline.tracks.filter((track) => track.kind === 'audio' && !track.muted).map((track) => track.id))
  const clips = timeline.clips.filter((clip) => clip.assetId === grid.assetId && audible.has(clip.trackId) && !clip.muted)
  const project = (times: number[]) => {
    const values = clips.flatMap((clip) =>
      times.filter((time) => time >= clip.inPoint && time <= clip.outPoint).map((time) => round3(clip.start + time - clip.inPoint)),
    )
    return [...new Set(values)].sort((a, b) => a - b)
  }
  const songEnd = clips.reduce((max, clip) => Math.max(max, clipEnd(clip)), 0)
  const fromTimeline = sectionsFromMarkers(timeline.musicalCuts ?? [], songEnd)
  return {
    bpm: grid.bpm,
    beats: project(grid.beats),
    downbeats: project(grid.downbeats),
    sections: fromTimeline.length ? fromTimeline : clips.flatMap((clip) =>
      grid.sections.flatMap((section) => {
        const start = Math.max(section.start, clip.inPoint)
        const end = Math.min(section.end, clip.outPoint)
        return end > start ? [{ label: section.label, start: round3(clip.start + start - clip.inPoint), end: round3(clip.start + end - clip.inPoint) }] : []
      }),
    ).sort((a, b) => a.start - b.start),
  }
}

function sectionsFromMarkers(markers: EditorMusicalCutMarker[], songEnd: number): MusicSection[] {
  const sorted = markers
    .filter((marker) => (marker.kind === 'section' || marker.kind === 'instrumental') && marker.label && marker.timeSec >= 0)
    .sort((a, b) => a.timeSec - b.timeSec)
  return sorted.flatMap((marker, index) => {
    const end = sorted[index + 1]?.timeSec ?? songEnd
    return end > marker.timeSec ? [{ start: marker.timeSec, end, label: marker.label }] : []
  })
}

function spacing(points: number[]): number {
  return points.length > 1 ? (points[points.length - 1]! - points[0]!) / (points.length - 1) : 0
}

/** Batidas que cabem no zoom atual: todas, só o primeiro tempo do compasso, ou nenhuma. */
export function visibleBeats(grid: TimelineMusicGrid, zoom: number): number[] {
  if (spacing(grid.beats) * zoom >= BEAT_MIN_PX) return grid.beats
  if (spacing(grid.downbeats) * zoom >= BEAT_MIN_PX) return grid.downbeats
  return []
}

export type BeatSnap = { points: number[]; threshold: number }

/** O ímã só puxa para batidas visíveis, e nunca cobre todo o espaço entre elas: sobra lugar para o ajuste livre. */
export function beatSnap(grid: TimelineMusicGrid | null, zoom: number): BeatSnap {
  const points = grid ? visibleBeats(grid, zoom) : []
  return { points, threshold: Math.min(BEAT_SNAP_PX / zoom, spacing(points) * 0.35) }
}

const near = (points: number[], time: number, tolerance: number) => points.some((point) => Math.abs(point - time) <= tolerance)

/** Emendas de clipes, cursor e seções têm prioridade sobre a batida. */
export function snapTimeToMusic(time: number, candidates: number[], threshold: number, beats: BeatSnap): number {
  return near(candidates, time, threshold) ? snapTime(time, candidates, threshold) : snapTime(time, beats.points, beats.threshold)
}

export function snapClipStartToMusic(start: number, duration: number, candidates: number[], threshold: number, beats: BeatSnap): number {
  return near(candidates, start, threshold) || near(candidates, start + duration, threshold)
    ? snapClipStart(start, duration, candidates, threshold)
    : snapClipStart(start, duration, beats.points, beats.threshold)
}

/** Corte feito durante a reprodução: corrige o tempo de reação levando o corte à batida vizinha. */
export function cutTimeOnBeat(time: number, grid: TimelineMusicGrid | null): number {
  if (!grid) return time
  return snapTime(time, grid.beats, Math.min(PLAYING_CUT_TOLERANCE_SEC, spacing(grid.beats) / 2))
}
