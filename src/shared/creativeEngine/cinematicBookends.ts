import { z } from 'zod'
import { assertNoAtlasVideoBranding } from '../editor/brandPolicy'
import { clipEnd, createEditorId, insertTextClip, isPlaceholderClip } from '../editor/timelineOps'
import type { EditorTimeline } from '../editor/types'
import type { RichMusicalEditingMap } from './mediaAndMusicIntelligence'
import type { StockLicenseProvenanceRecord } from './stockAndResearch'

const field = z.string().trim().min(1).max(160)
const seconds = z.number().finite().nonnegative()
const factKey = z.enum(['song', 'artist', 'album', 'event', 'session', 'location', 'label', 'year', 'rights', 'production', 'social', 'musicUrl', 'aiDisclosure', 'visualIdentity', 'logo'])
const creditSchema = z.object({ id: z.string().regex(/^[\w-]{1,72}$/), role: field, name: field })

export const ArtisticMetadataSchema = z.object({
  facts: z.partialRecord(factKey, field).default({}),
  credits: z.array(creditSchema).max(80).default([]),
}).refine(({ credits }) => new Set(credits.map((credit) => credit.id)).size === credits.length, 'IDs de créditos repetidos.')
export type ArtisticMetadata = z.infer<typeof ArtisticMetadataSchema>

const placementSchema = z.object({
  kind: z.enum(['video', 'playlist', 'subscribe', 'channel', 'link']),
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().positive().max(1), height: z.number().positive().max(1),
})
export const YouTubeEndScreenSchema = z.object({ durationSec: z.number().min(5).max(20), placements: z.array(placementSchema).min(1).max(4) })
export type YouTubeEndScreen = z.infer<typeof YouTubeEndScreenSchema>

const partSchema = z.object({
  concept: z.string().trim().min(3).max(600),
  rationale: z.string().trim().min(3).max(600),
  startSec: seconds, endSec: seconds,
  imageIds: z.array(z.string().trim().min(1)).max(20).default([]),
})

export const BOOKEND_FONT_IDS = ['segoe', 'arial', 'georgia', 'times', 'courier', 'verdana', 'trebuchet', 'instrument-serif-regular'] as const
const hex = z.string().regex(/^#[0-9a-f]{6}$/i)
const layerSchema = z.object({
  part: z.enum(['opening', 'ending', 'credits']),
  content: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('fact'), key: factKey }),
    z.object({ kind: z.literal('credit'), id: creditSchema.shape.id, field: z.enum(['role', 'name']) }),
    z.object({ kind: z.literal('artwork'), text: field }),
  ]),
  startSec: seconds, endSec: seconds,
  x: z.number().min(5).max(95), y: z.number().min(6).max(94),
  align: z.enum(['left', 'center', 'right']).default('center'),
  font: z.enum(BOOKEND_FONT_IDS), size: z.number().min(3).max(18), color: hex,
  fadeIn: z.number().min(0).max(3).default(0), fadeOut: z.number().min(0).max(3).default(0),
  /** Travel relative to frame height. Each independent layer has its own timing. */
  travel: z.number().min(-120).max(120).default(0),
})

export const CinematicBookendPlanSchema = z.object({
  identity: z.string().trim().min(3).max(600),
  scope: z.enum(['work', 'album', 'track']).default('work'),
  opening: partSchema,
  ending: partSchema,
  layers: z.array(layerSchema).max(60),
  youtube: YouTubeEndScreenSchema.optional(),
})
export type CinematicBookendPlan = z.infer<typeof CinematicBookendPlanSchema>
export type AppliedCinematicBookends = { plan: CinematicBookendPlan; layerIds: string[] }

const sequenceReview = z.object({
  verdict: z.enum(['approved', 'revise']),
  note: z.string().trim().min(16).max(1000),
  evidenceIds: z.array(z.string().trim().min(1)).min(1).max(20),
})
export const CinematicBookendJudgmentSchema = z.object({ opening: sequenceReview, ending: sequenceReview })
export type CinematicBookendJudgment = z.infer<typeof CinematicBookendJudgmentSchema>

export function verifyCinematicBookendJudgment(plan: CinematicBookendPlan, judgment: CinematicBookendJudgment | null,
  review: import('./directorTemporalReview').DirectorTemporalReview, fps: number): boolean {
  if (!judgment || !review.complete) return false
  const tolerance = 1.01 / fps
  return (['opening', 'ending'] as const).every((kind) => {
    if (judgment[kind].verdict !== 'approved') return false
    const ids = new Set(judgment[kind].evidenceIds)
    const start = Math.max(0, plan[kind].startSec - (kind === 'ending' ? 0.25 : 0))
    const target = Math.min(review.durationSec, plan[kind].endSec + (kind === 'opening' ? 0.25 : 0))
    let coveredUntil = start
    for (const proxy of review.reviewedPreviews) {
      if (ids.has(proxy.inspectedRequestId) && proxy.startSec <= coveredUntil + tolerance && proxy.endSec > coveredUntil) {
        coveredUntil = proxy.endSec
      }
    }
    return coveredUntil >= target - tolerance
  })
}

export function bookendMasterDuration(timeline: EditorTimeline): number {
  const audioTracks = timeline.tracks.filter((track) => track.kind === 'audio' && !track.muted && !track.hidden)
  const byTrack = audioTracks.map((track) => timeline.clips.filter((clip) => clip.trackId === track.id && clip.role === 'media' && !clip.muted && clip.volume > 0))
  const master = byTrack.find((clips, index) => clips.length && /master|áudio principal|trilha principal/i.test(audioTracks[index]?.name ?? '')) ?? byTrack.find((clips) => clips.length)
  return master ? Math.max(...master.map(clipEnd)) : 0
}

export interface CinematicTitleIdentity { song?: string | null; artist?: string | null; artistMetadata?: ArtisticMetadata }

export function resolveArtisticMetadata(timeline: EditorTimeline, identity?: CinematicTitleIdentity): ArtisticMetadata {
  const saved = ArtisticMetadataSchema.safeParse(timeline.artisticMetadata)
  const base: ArtisticMetadata = saved.success ? saved.data : { facts: {}, credits: [] }
  const fallback = ArtisticMetadataSchema.parse({ facts: {
    ...(identity?.song?.trim() ? { song: identity.song.trim().slice(0, 160) } : {}),
    ...(identity?.artist?.trim() ? { artist: identity.artist.trim().slice(0, 160) } : {}),
  } })
  const artist = ArtisticMetadataSchema.safeParse(identity?.artistMetadata)
  return {
    facts: { ...fallback.facts, ...(artist.success ? artist.data.facts : {}), ...base.facts },
    credits: [...new Map([...(artist.success ? artist.data.credits : []), ...base.credits].map((credit) => [credit.id, credit])).values()],
  }
}

export function buildBookendEvidence(timeline: EditorTimeline, map: RichMusicalEditingMap, captions: readonly { start: number; end: number; text: string }[] = []) {
  const lyrics = [...captions].filter((line) => line.text.trim()).sort((a, b) => a.start - b.start)
  const masterDurationSec = bookendMasterDuration(timeline)
  const sectionStarts = map.sections.map(({ role, startSec, endSec, vocalPresenceRatio }) => ({ role, startSec, endSec, vocalPresenceRatio }))
  return {
    masterDurationSec,
    firstVocal: lyrics[0] ?? null,
    lastVocal: lyrics.at(-1) ?? null,
    beginnings: map.dynamicEvents.filter((event) => event.timeSec < (lyrics[0]?.start ?? sectionStarts[0]?.endSec ?? 0)).slice(0, 8),
    endings: map.dynamicEvents.filter((event) => event.timeSec >= (lyrics.at(-1)?.start ?? sectionStarts.at(-1)?.startSec ?? 0)).slice(-8),
    sections: sectionStarts,
  }
}

export function validateYouTubeEndScreen(guide: YouTubeEndScreen, durationSec: number, aspect: EditorTimeline['aspect']): string[] {
  const errors: string[] = []
  if (durationSec < 25) errors.push('O vídeo precisa ter pelo menos 25 segundos para a tela final do YouTube.')
  if (aspect !== '16:9' && guide.placements.length > 1) errors.push('Confirme o limite de elementos no YouTube Studio para esta proporção. O Atlas aceita um espaço neste formato.')
  for (const [index, box] of guide.placements.entries()) {
    if (box.x + box.width > 1 || box.y + box.height > 1) errors.push(`O espaço ${index + 1} ultrapassa o quadro.`)
    if (guide.placements.slice(0, index).some((other) => box.x < other.x + other.width && box.x + box.width > other.x &&
      box.y < other.y + other.height && box.y + box.height > other.y)) errors.push(`O espaço ${index + 1} sobrepõe outro elemento.`)
  }
  return errors
}

export function applyCinematicBookends(timeline: EditorTimeline, input: CinematicBookendPlan, identity?: CinematicTitleIdentity, options: { ignoreLocks?: boolean } = {}) {
  const plan = CinematicBookendPlanSchema.parse(input)
  const { opening, ending } = plan
  const end = bookendMasterDuration(timeline)
  const tolerance = 1 / timeline.fps
  if (!end || opening.startSec !== 0 || Math.abs(ending.endSec - end) > tolerance ||
    opening.endSec <= 0 || ending.startSec >= ending.endSec || opening.endSec > ending.startSec || ending.endSec > end + 0.0001) {
    throw new Error('A abertura deve começar no primeiro quadro e o encerramento deve chegar ao último quadro do master, sem sobrepor as duas sequências.')
  }
  const videoTracks = new Set(timeline.tracks.filter((track) => track.kind === 'video' && !track.hidden).map((track) => track.id))
  for (const part of [opening, ending]) {
    for (const id of part.imageIds) {
      if (!timeline.clips.some((clip) => clip.id === id && videoTracks.has(clip.trackId) && !isPlaceholderClip(clip) &&
        clip.start < part.endSec && clipEnd(clip) > part.startSec)) throw new Error(`O plano ${id} não está disponível no trecho indicado.`)
    }
  }
  if (plan.youtube) {
    const errors = validateYouTubeEndScreen(plan.youtube, end, timeline.aspect)
    if (errors.length) throw new Error(errors.join(' '))
  }

  const known = resolveArtisticMetadata(timeline, identity)
  const byCreditId = new Map(known.credits.map((credit) => [credit.id, credit]))
  const resolved = plan.layers.map((layer) => {
    const bounds = layer.part === 'opening' ? opening : ending
    const duration = layer.endSec - layer.startSec
    if (layer.startSec < bounds.startSec || layer.endSec > bounds.endSec || duration < 0.3 || layer.fadeIn + layer.fadeOut > duration) {
      throw new Error('Camada fora da sequência, com duração insuficiente ou com fades maiores que o intervalo disponível.')
    }
    const content = layer.content
    if (layer.part === 'credits' && content.kind === 'artwork') throw new Error('Os créditos precisam apontar para um dado confirmado no cadastro.')
    const text = content.kind === 'fact' ? known.facts[content.key] : content.kind === 'credit' ? byCreditId.get(content.id)?.[content.field] : content.text
    if (!text) throw new Error('A composição menciona um dado artístico ausente. Preencha-o no cadastro ou omita a camada.')
    assertNoAtlasVideoBranding(text, 'cinematicBookends')
    return { layer, text, duration }
  })
  const previous = new Set(timeline.cinematicBookends?.layerIds ?? [])
  const previousClips = timeline.clips.filter((clip) => previous.has(clip.id) && clip.role === 'text' && Boolean(clip.text?.cinematicMotion))
  if (!options.ignoreLocks && previousClips.some((clip) => clip.locked || timeline.tracks.some((track) => track.id === clip.trackId && track.locked))) {
    throw new Error('Há camadas cinematográficas travadas. A atualização da sequência foi interrompida.')
  }
  const replaceable = new Set(previousClips.map((clip) => clip.id))
  let next: EditorTimeline = { ...timeline, clips: timeline.clips.filter((clip) => !replaceable.has(clip.id)) }
  const layerIds: string[] = []
  if (resolved.length) {
    const existingTrack = previousClips[0]?.trackId
    const trackId = next.tracks.find((track) => track.id === existingTrack && track.kind === 'text' && !track.hidden)?.id ?? createEditorId()
    if (!next.tracks.some((track) => track.id === trackId)) {
      next = { ...next, tracks: [{ id: trackId, name: 'Abertura e créditos', kind: 'text', locked: false, muted: false, hidden: false }, ...next.tracks] }
    }
    for (const { layer, text, duration } of resolved) {
      const added = insertTextClip(next, 'classic-minimal', { trackId, start: layer.startSec, duration, exactStart: true, title: text, subtitle: '' })
      if (!added.clipId) throw new Error('A camada de texto não pôde ser criada.')
      layerIds.push(added.clipId)
      next = { ...added.timeline, clips: added.timeline.clips.map((clip) => clip.id === added.clipId && clip.text ? {
        ...clip, fadeIn: layer.fadeIn, fadeOut: layer.fadeOut,
        text: { ...clip.text, xPercent: layer.x, yPercent: layer.y, align: layer.align, motionId: null, showPlate: false,
          titleStyle: { fontFamily: BOOKEND_FONTS[layer.font], color: layer.color, fontSizePercent: layer.size },
          cinematicMotion: { travelPercent: layer.travel },
        },
      } : clip) }
    }
  }
  return { timeline: { ...next, cinematicBookends: { plan, layerIds } }, layerIds }
}

const BOOKEND_FONTS: Record<(typeof BOOKEND_FONT_IDS)[number], string> = {
  segoe: '"Segoe UI", sans-serif', arial: 'Arial, sans-serif', georgia: 'Georgia, serif',
  times: '"Times New Roman", serif', courier: '"Courier New", monospace', verdana: 'Verdana, sans-serif', trebuchet: '"Trebuchet MS", sans-serif',
  'instrument-serif-regular': '"Instrument Serif", Georgia, serif',
}

export function cinematicAttributionText(records: readonly StockLicenseProvenanceRecord[]): string {
  const seen = new Set<string>()
  return records.filter((record) => {
    if (!record.attributionRequired || seen.has(record.provenanceId)) return false
    seen.add(record.provenanceId)
    return true
  }).map((record) => [record.title, record.attributionText || record.author, record.url, record.license,
    ...(record.modifications ?? []), ...(record.usageRestrictions ?? [])].filter(Boolean).join(' · ')).join('\n')
}
