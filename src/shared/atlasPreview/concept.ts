import { z } from 'zod'
import { VoiceAudioMetaSchema, type VoiceAudioMeta } from '../voice/voiceInput'
import { PRESENTATION_IDS } from './presentations'
import { MAX_STORY_OBJECTS } from './storyObjects'
import { MAX_STORY_PLACES } from './storyPlaces'
import { PreviewAutomaticConfigSchema, PreviewConceptIdeaSchema, type PreviewAutomaticConfig, type PreviewConceptIdea } from './contracts'

const previewId = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/)

export interface PreviewConceptMessage {
  id: string
  role: 'user' | 'assistant'
  text: string
  createdAt: string
  voiceAudio?: VoiceAudioMeta
}

export interface PreviewConceptSnapshot {
  previewId: string
  config: PreviewAutomaticConfig | null
  idea: PreviewConceptIdea | null
  /** Escolhas em vigor quando a IA escreveu a ideia: revelam uma ideia desatualizada. */
  ideaConfig: PreviewAutomaticConfig | null
  /** Ideia antes da última resposta da IA, para desfazer. */
  previous: PreviewConceptIdea | null
  messages: PreviewConceptMessage[]
  provider: string | null
  /** O que a IA realmente recebeu sobre a música. */
  basis: string[]
  stage: 'music' | 'idea' | null
  error: string | null
}

export const PreviewConceptSaveInputSchema = z.object({
  previewId,
  config: PreviewAutomaticConfigSchema,
  idea: PreviewConceptIdeaSchema.nullable(),
}).strict()
export type PreviewConceptSaveInput = z.infer<typeof PreviewConceptSaveInputSchema>

/** Sem `text`, a IA apresenta uma ideia nova; com `text`, conversa e ajusta a ideia atual. */
export const PreviewConceptAskInputSchema = PreviewConceptSaveInputSchema.extend({
  text: z.string().trim().min(1).max(4000).optional(),
  voiceAudio: VoiceAudioMetaSchema.nullable().optional(),
}).strict()
export type PreviewConceptAskInput = z.infer<typeof PreviewConceptAskInputSchema>

/** A ideia foi escrita para outra formação, apresentação, banda ou plateia. */
export function conceptOutdated(idea: PreviewAutomaticConfig | null, now: PreviewAutomaticConfig): boolean {
  return Boolean(idea) && (['presentation', 'formation', 'secondaryChannelId', 'withBand', 'audience'] as const).some((key) => idea![key] !== now[key])
}

const text = { type: 'string' } as const
const ideaProperties = {
  title: text, story: text, mood: text, wardrobeSinger: text, wardrobeSecond: text, wardrobeBand: text, scenery: text,
  props: text, lighting: text, palette: text, camera: text, audience: text,
  objects: {
    type: 'array',
    items: { type: 'object', additionalProperties: false, required: ['name', 'english', 'look'], properties: { name: text, english: text, look: text } },
  },
  moments: {
    type: 'array',
    items: {
      type: 'object', additionalProperties: false, required: ['start', 'end', 'title', 'idea'],
      properties: { start: { type: 'number' }, end: { type: 'number' }, title: text, idea: text },
    },
  },
} as const

export const PREVIEW_CONCEPT_AI_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['reply', 'official', 'idea', 'settings'],
  properties: {
    reply: text,
    /** Roupa que aparece nas fotos oficiais: serve só para conferir que a ideia não a copiou. */
    official: { type: 'object', additionalProperties: false, required: ['singer', 'second', 'band'], properties: { singer: text, second: text, band: text } },
    idea: { type: 'object', additionalProperties: false, required: Object.keys(ideaProperties), properties: ideaProperties },
    settings: {
      type: 'object', additionalProperties: false, required: ['presentation', 'withBand', 'audience'],
      properties: { presentation: { type: 'string', enum: [...PRESENTATION_IDS] }, withBand: { type: 'boolean' }, audience: { type: 'boolean' } },
    },
  },
}

const freeIdeaProperties = {
  format: text, ...ideaProperties,
  places: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'look'], properties: { name: text, look: text } } },
} as const
/** No formato livre a IA esboça ideias diferentes antes de escrever a escolhida: por isso `drafts` vem primeiro. */
const FREE_CONCEPT_AI_SCHEMA = {
  ...PREVIEW_CONCEPT_AI_SCHEMA, required: ['drafts', ...PREVIEW_CONCEPT_AI_SCHEMA.required],
  properties: {
    drafts: { type: 'array', items: text },
    ...PREVIEW_CONCEPT_AI_SCHEMA.properties,
    idea: { type: 'object', additionalProperties: false, required: Object.keys(freeIdeaProperties), properties: freeIdeaProperties },
  },
}
export const conceptAiSchema = (free: boolean) => (free ? FREE_CONCEPT_AI_SCHEMA : PREVIEW_CONCEPT_AI_SCHEMA)

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {})

/**
 * Fecha os buracos dos momentos: cada cena busca o momento que cobre o meio do corte
 * (`automaticDirection`), e o buraco deixava a cena sem direção nenhuma, sem aviso.
 * O primeiro começa em 0, o último termina na duração, buraco interno estica o anterior
 * e sobreposição é cortada no início do seguinte.
 */
export function coverDurationWithMoments<T extends { start: number; end: number }>(
  moments: readonly T[],
  duration: number,
): T[] {
  if (!moments.length || !(duration > 0)) return [...moments]
  const kept: T[] = []
  for (const raw of moments) {
    const start = Math.min(duration, Math.max(0, raw.start))
    const end = Math.min(duration, Math.max(0, raw.end))
    if (end <= start) continue
    if (!kept.length) {
      kept.push({ ...raw, start: 0, end })
      continue
    }
    const prev = kept[kept.length - 1]
    const nextStart = Math.max(start, prev.end)
    if (end <= nextStart) continue
    if (nextStart > prev.end) prev.end = nextStart
    kept.push({ ...raw, start: nextStart, end })
  }
  if (!kept.length) return [{ ...moments[0], start: 0, end: duration }]
  kept[kept.length - 1].end = duration
  return kept
}

/** Ajusta tamanhos e tempos da resposta da IA; o essencial em branco mantém o que já existia ou é recusado. */
export function normalizeConceptIdea(raw: unknown, duration: number, current: PreviewConceptIdea | null): PreviewConceptIdea {
  const source = record(raw)
  const field = (key: Exclude<keyof PreviewConceptIdea, 'moments' | 'objects' | 'places'>, max: number, essential = false) => {
    const value = typeof source[key] === 'string' ? (source[key] as string).trim().slice(0, max).trim() : ''
    if (value || !essential) return value
    if (current?.[key]) return current[key]
    throw new Error('A IA devolveu uma ideia incompleta. Tente novamente.')
  }
  const at = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(Math.min(duration, Math.max(0, value)) * 100) / 100 : 0)
  const moments = (Array.isArray(source.moments) ? source.moments : [])
    .map((item) => {
      const m = record(item)
      return { start: at(m.start), end: at(m.end), title: String(m.title ?? '').trim().slice(0, 80).trim(), idea: String(m.idea ?? '').trim().slice(0, 400).trim() }
    })
    .filter((m) => m.end > m.start && m.idea)
    .sort((a, b) => a.start - b.start)
    .slice(0, 16)
  const covered = coverDurationWithMoments(moments, duration)
  const names = new Set<string>()
  const objects = Array.isArray(source.objects)
    ? source.objects.flatMap((item) => {
        const o = record(item)
        const part = (value: unknown, max: number) => String(value ?? '').trim().slice(0, max).trim()
        const object = { name: part(o.name, 60), english: part(o.english, 60), look: part(o.look, 400) }
        if (!object.name || names.has(object.name.toLowerCase())) return []
        names.add(object.name.toLowerCase())
        return [object]
      }).slice(0, MAX_STORY_OBJECTS)
    : current?.objects
  const placeNames = new Set<string>()
  const listedPlaces = (Array.isArray(source.places) ? source.places : []).flatMap((item) => {
    const p = record(item)
    const place = { name: String(p.name ?? '').trim().slice(0, 60).trim(), look: String(p.look ?? '').trim().slice(0, 500).trim() }
    if (!place.name || !place.look || placeNames.has(place.name.toLowerCase())) return []
    placeNames.add(place.name.toLowerCase())
    return [place]
  }).slice(0, MAX_STORY_PLACES)
  const places = listedPlaces.length ? listedPlaces : current?.places
  const format = field('format', 80) || current?.format
  return PreviewConceptIdeaSchema.parse({
    title: field('title', 120, true), story: field('story', 1500, true), mood: field('mood', 500),
    wardrobeSinger: field('wardrobeSinger', 1000, true), wardrobeSecond: field('wardrobeSecond', 1000), wardrobeBand: field('wardrobeBand', 1800),
    scenery: field('scenery', 900, true), props: field('props', 500), lighting: field('lighting', 500), palette: field('palette', 300),
    camera: field('camera', 600), audience: field('audience', 500), moments: covered, ...(objects ? { objects } : {}), ...(places?.length ? { places } : {}), ...(format ? { format } : {}),
  })
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()

/**
 * Figurino que a ideia deixou de fora. Vira aviso na conversa, não nova tentativa da IA:
 * figurino vazio não é recusa de qualidade, é buraco que a pessoa precisa ver antes de aprovar.
 */
export function missingConceptWardrobe(
  idea: Pick<PreviewConceptIdea, 'wardrobeSecond' | 'wardrobeBand'>,
  config: { withBand: boolean; formation: 'solo' | 'duo' },
  bandMembers: readonly { name: string }[] = [],
): string[] {
  const issues: string[] = []
  if (config.formation === 'duo' && !idea.wardrobeSecond.trim()) issues.push('falta o figurino do segundo cantor')
  if (!config.withBand || !bandMembers.length) return issues
  if (!idea.wardrobeBand.trim()) return [...issues, 'falta o figurino da banda']
  const written = plain(idea.wardrobeBand)
  const missing = bandMembers.filter((m) => m.name.trim() && !written.includes(plain(m.name.trim()))).map((m) => m.name)
  if (missing.length) issues.push(`o figurino da banda não descreve ${missing.join(', ')}`)
  return issues
}
