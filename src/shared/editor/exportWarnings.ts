import { lipSyncDriftSec } from './lipSyncAnchor'
import { clipDuration, isEffectClip, isPlaceholderClip } from './timelineOps'
import type { EditorTimeline } from './types'

export type ExportWarnings = {
  /** Trechos em que nada aparece na tela. */
  gaps: Array<{ start: number; end: number }>
  outOfSync: Array<{ clipId: string; start: number; drift: number }>
}

const round = (value: number) => Math.round(value * 1000) / 1000

/** O que merece conferência antes de gerar o arquivo. Não bloqueia: tela preta pode ser intencional. */
export function exportWarnings(timeline: EditorTimeline, range?: { start: number; end: number } | null): ExportWarnings {
  const hidden = new Set(timeline.tracks.filter((track) => track.hidden).map((track) => track.id))
  const end = (clip: EditorTimeline['clips'][number]) => clip.start + clipDuration(clip)
  const from = range?.start ?? 0
  const to = range?.end ?? Math.max(0, ...timeline.clips.map(end))
  const shown = timeline.clips.filter((clip) => !hidden.has(clip.trackId) && !isEffectClip(clip) && !isPlaceholderClip(clip))
  const audio = new Set(timeline.tracks.filter((track) => track.kind === 'audio').map((track) => track.id))
  const picture = shown.filter((clip) => !audio.has(clip.trackId)).sort((a, b) => a.start - b.start)
  const tolerance = 1.5 / Math.max(1, timeline.fps)

  const gaps: ExportWarnings['gaps'] = []
  let cursor = from
  for (const clip of picture) {
    if (clip.start >= to) break
    if (clip.start - cursor > tolerance) gaps.push({ start: round(cursor), end: round(clip.start) })
    cursor = Math.max(cursor, end(clip))
  }
  if (to - cursor > tolerance) gaps.push({ start: round(cursor), end: round(to) })

  const outOfSync = picture
    .filter((clip) => clip.start < to && end(clip) > from && lipSyncDriftSec(clip))
    .map((clip) => ({ clipId: clip.id, start: clip.start, drift: lipSyncDriftSec(clip) }))
  return { gaps, outOfSync }
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
const listed = (items: string[]) => items.slice(0, 3).join(', ') + (items.length > 3 ? ` e mais ${items.length - 3}` : '')

export function describeExportWarnings({ gaps, outOfSync }: ExportWarnings): string[] {
  return [
    ...(gaps.length
      ? [`${gaps.length} ${gaps.length === 1 ? 'trecho sem imagem' : 'trechos sem imagem'} (tela preta): ${listed(gaps.map((g) => `${clock(g.start)}–${clock(g.end)}`))}.`]
      : []),
    ...(outOfSync.length
      ? [`${outOfSync.length} ${outOfSync.length === 1 ? 'clipe de canto' : 'clipes de canto'} fora de sincronia: ${listed(outOfSync.map((c) => clock(c.start)))}.`]
      : []),
  ]
}
