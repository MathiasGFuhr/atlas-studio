import { insertTextClip, MAX_CLIP_VOLUME } from '../editor/timelineOps'
import type { EditorAsset, EditorTimeline } from '../editor/types'
import type { PreviewCaption, PreviewProject } from './contracts'
import { SHOW_FADE, songOffsets } from './show'
import { projectTimeline } from './timeline'
import type { PreviewVideoFile } from './videoProduction'

export const CAPTION_TRACK = { id: 'captions', kind: 'text' as const, name: 'Legenda', muted: false, hidden: false, locked: false }

/** Legenda sóbria no rodapé, editável no Editor. `offset`: onde a música começa na timeline. */
export function addPreviewCaptions(timeline: EditorTimeline, captions: readonly PreviewCaption[] | undefined, duration: number, offset = 0): EditorTimeline {
  let next = timeline
  for (const c of captions ?? []) {
    if (c.end <= c.start || c.start >= duration) continue
    const result = insertTextClip(next, 'classic-bold', { trackId: CAPTION_TRACK.id, start: offset + c.start, duration: Math.min(c.end, duration) - c.start, exactStart: true, title: c.text, subtitle: '' })
    next = result.timeline
    const clip = next.clips.find((x) => x.id === result.clipId)
    if (clip?.text) { clip.text.yPercent = 88; clip.text.motionId = null; clip.text.align = 'center'; clip.text.titleStyle = { fontSizePercent: 3.5, color: '#ffffff', textTransform: 'none' }; clip.text.showPlate = false }
  }
  return next
}

export interface ShowPart { project: PreviewProject; videos: ReadonlyMap<string, PreviewVideoFile>; /** Ajuste para todas as músicas soarem na mesma altura. */ gainDb?: number }

/** As músicas em sequência, sem se cruzar: a imagem apaga no fim de cada uma e acende no começo da próxima. */
export function showTimeline(parts: readonly ShowPart[]): { timeline: EditorTimeline; assets: Map<string, EditorAsset> } {
  const offsets = songOffsets(parts.map((p) => p.project.duration)), assets = new Map<string, EditorAsset>()
  let timeline: EditorTimeline | null = null
  for (const [i, { project, videos, gainDb = 0 }] of parts.entries()) {
    const offset = offsets[i]!, song = projectTimeline(project, videos), master = `master-${project.id}`
    for (const [id, asset] of song.assets) assets.set(id === 'master' ? master : id, id === 'master' ? { ...asset, id: master } : asset)
    const clips = song.timeline.clips.flatMap((c) => {
      const start = offset + c.start
      if (c.id === 'master') return [{ ...c, id: master, assetId: master, start, fadeIn: SHOW_FADE.soundIn, fadeOut: SHOW_FADE.soundOut, volume: Math.min(MAX_CLIP_VOLUME, 10 ** (gainDb / 20)) }]
      // Cena escondida atrás de outra não tem vídeo e não entra.
      if (!videos.has(c.id)) return []
      const end = c.start + c.outPoint - c.inPoint
      return [{
        ...c, start, ...(c.syncAnchorSec === undefined ? {} : { syncAnchorSec: offset + c.syncAnchorSec }),
        fadeIn: Math.max(0, SHOW_FADE.imageIn - c.start), fadeOut: Math.max(0, end - (project.duration - SHOW_FADE.imageOut)),
      }]
    })
    timeline = timeline ? { ...timeline, clips: [...timeline.clips, ...clips] } : { ...song.timeline, tracks: [CAPTION_TRACK, ...song.timeline.tracks], clips }
    timeline = addPreviewCaptions(timeline, project.captions, project.duration, offset)
  }
  if (!timeline) throw new Error('O show não tem músicas.')
  return { timeline, assets }
}
