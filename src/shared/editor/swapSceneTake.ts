import { isClipEditable } from './timelineOps'
import type { EditorClip, EditorTimeline } from './types'

/**
 * Passa a usar outro take da mesma cena: os clipes continuam onde estão, com os mesmos
 * cortes e efeitos (todos os takes têm o mesmo trecho de áudio). Takes empilhados no
 * mesmo instante viram um só.
 */
export function swapSceneTake(
  timeline: EditorTimeline,
  input: { takeAssetIds: readonly string[]; assetId: string },
): { timeline: EditorTimeline; swapped: number; blocked: number } {
  const takes = new Set([...input.takeAssetIds, input.assetId])
  const mine = timeline.clips.filter((clip) => takes.has(clip.assetId))
  const editable = mine.filter((clip) => isClipEditable(timeline, clip) && !clip.aiSlot?.manuallyLockedVersion)
  const keep = new Map<string, EditorClip>()
  for (const clip of editable) {
    const place = `${clip.trackId}@${clip.start.toFixed(2)}`
    if (!keep.has(place) || clip.assetId === input.assetId) keep.set(place, clip)
  }
  const kept = new Set([...keep.values()].map((clip) => clip.id))
  const dropped = new Set(editable.filter((clip) => !kept.has(clip.id)).map((clip) => clip.id))
  let swapped = 0
  const clips = timeline.clips.filter((clip) => !dropped.has(clip.id)).map((clip) => {
    if (!kept.has(clip.id) || clip.assetId === input.assetId) return clip
    swapped++
    return { ...clip, assetId: input.assetId }
  })
  return { timeline: { ...timeline, clips }, swapped, blocked: mine.length - editable.length }
}
