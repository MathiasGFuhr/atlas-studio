import { z } from 'zod'
import { VoiceAudioMetaSchema, type VoiceAudioMeta } from '../voice/voiceInput'
import { MAX_STORY_OBJECTS } from './storyObjects'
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
      properties: { presentation: { type: 'string', enum: ['show', 'dvd', 'studio', 'clip', 'solo', 'acoustic'] }, withBand: { type: 'boolean' }, audience: { type: 'boolean' } },
    },
  },
}

const record = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' ? (value as Record<string, unknown>) : {})

/** Ajusta tamanhos e tempos da resposta da IA; o essencial em branco mantém o que já existia ou é recusado. */
export function normalizeConceptIdea(raw: unknown, duration: number, current: PreviewConceptIdea | null): PreviewConceptIdea {
  const source = record(raw)
  const field = (key: Exclude<keyof PreviewConceptIdea, 'moments' | 'objects'>, max: number, essential = false) => {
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
  return PreviewConceptIdeaSchema.parse({
    title: field('title', 120, true), story: field('story', 1500, true), mood: field('mood', 500),
    wardrobeSinger: field('wardrobeSinger', 1000, true), wardrobeSecond: field('wardrobeSecond', 1000), wardrobeBand: field('wardrobeBand', 1800),
    scenery: field('scenery', 900, true), props: field('props', 500), lighting: field('lighting', 500), palette: field('palette', 300),
    camera: field('camera', 600), audience: field('audience', 500), moments, ...(objects ? { objects } : {}),
  })
}
