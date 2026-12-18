import type { EditorAsset, EditorTimeline } from './types'
import type { MusicCaption } from '../musicAnalysis'
import type { TranscriptCue } from '../shorts'

/** Map the linked song's actual audible source interval into the exported Short.
 * Do not infer lyrics from unrelated assets or the absolute editor playhead. */
export function captionsFromShortTimeline(
  timeline: Pick<EditorTimeline, 'tracks' | 'clips'>,
  assets: Pick<EditorAsset, 'id' | 'kind' | 'sourcePath'>[],
  song: { originalPath: string; previewPath: string; captions: MusicCaption[] } | null,
): TranscriptCue[] {
  if (!song) return []
  const key = (value: string) => value.trim().replace(/\\/g, '/').toLowerCase()
  const paths = new Set([song.originalPath, song.previewPath].map(key).filter(Boolean))
  const audioIds = new Set(assets.filter((asset) => asset.kind === 'audio' && paths.has(key(asset.sourcePath))).map((asset) => asset.id))
  const audibleTracks = new Set(timeline.tracks.filter((track) => track.kind === 'audio' && !track.muted).map((track) => track.id))
  const cues: TranscriptCue[] = []
  for (const clip of timeline.clips) {
    if (!audioIds.has(clip.assetId) || !audibleTracks.has(clip.trackId) || clip.muted || clip.volume <= 0) continue
    for (const caption of song.captions) {
      const start = Math.max(caption.start, clip.inPoint)
      const end = Math.min(caption.end, clip.outPoint)
      if (end <= start || !caption.text.trim()) continue
      cues.push({ start: clip.start + start - clip.inPoint, end: clip.start + end - clip.inPoint, text: caption.text.trim() })
    }
  }
  return cues.sort((a, b) => a.start - b.start)
}
