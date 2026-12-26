import { z } from 'zod'
import type { PreviewCaption } from './contracts'

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,96}$/)
export const MAX_VOICE_TURNS = 400
/** Abaixo disso, uma troca de cantor deixaria o clipe picado. */
const MIN_TAKE = 2.5
const JOIN_GAP = 1.5
const MIN_SPLIT = 0.5

export const PreviewVoiceSchema = z.enum(['primary', 'secondary', 'both'])
export type PreviewVoice = z.infer<typeof PreviewVoiceSchema>

export const PreviewVoiceTurnSchema = z.object({
  id,
  start: z.number().finite().min(0),
  end: z.number().finite().positive(),
  voice: PreviewVoiceSchema,
  spoken: z.boolean(),
  text: z.string().max(400),
  doubt: z.string().max(200).nullable(),
}).strict().refine((t) => t.end > t.start, 'O trecho precisa terminar depois de começar.')
export type PreviewVoiceTurn = z.infer<typeof PreviewVoiceTurnSchema>

export interface PreviewVoiceSnapshot {
  previewId: string
  /** Dupla para a qual a lista vale. */
  secondaryChannelId: string | null
  status: 'idle' | 'listening' | 'review' | 'confirmed' | 'failed'
  source: 'antigravity' | 'manual' | null
  /** A voz isolada permitiu conferir a resposta da IA. */
  pitchChecked: boolean
  turns: PreviewVoiceTurn[]
  error: string | null
}

export const PreviewVoiceSaveInputSchema = z.object({
  previewId: id,
  turns: z.array(PreviewVoiceTurnSchema).max(MAX_VOICE_TURNS),
  confirmed: z.boolean(),
}).strict()
export type PreviewVoiceSaveInput = z.infer<typeof PreviewVoiceSaveInputSchema>

export interface PreviewVoiceNames { primary: string; secondary: string }
export interface PreviewVoiceTake { start: number; end: number; voice: PreviewVoice }

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()

function whoSings(raw: unknown, names: PreviewVoiceNames): PreviewVoice | null {
  const said = ` ${plain(String(raw ?? ''))} `
  if (/ (juntos|juntas|ambos|ambas|os dois|as duas|dupla|todos|both) /.test(said)) return 'both'
  const has = (name: string) => Boolean(name) && said.includes(` ${name} `)
  const full = { primary: plain(names.primary), secondary: plain(names.secondary) }
  const first = { primary: full.primary.split(' ')[0], secondary: full.secondary.split(' ')[0] }
  const sameFirst = first.primary === first.secondary
  const primary = has(full.primary) || (!sameFirst && has(first.primary))
  const secondary = has(full.secondary) || (!sameFirst && has(first.secondary))
  if (primary && secondary) return 'both'
  return primary ? 'primary' : secondary ? 'secondary' : null
}

const NAME_TITLES = new Set(['mc', 'dj', 'dr', 'dra', 'pr', 'pra', 'pastor', 'pastora', 'padre', 'irmao', 'irma', 'cantor', 'cantora', 'ministro', 'ministra', 'banda'])
const nameKey = (name: string) => plain(name).split(' ').find((word) => !NAME_TITLES.has(word)) ?? ''

/** O texto cita este cantor, e não o outro da dupla? Só palavras inteiras; o primeiro nome precisa de maiúscula ("Sol" não é "sol"). */
export function mentionsSinger(text: string, name: string, other: string): boolean {
  const full = plain(name), mine = plain(other)
  if (!full) return false
  const said = ` ${plain(text)} `
  if ((mine.includes(full) ? said.replaceAll(` ${mine} `, ' ') : said).includes(` ${full} `) && full.includes(' ')) return true
  const key = nameKey(name)
  if (!key || key === nameKey(other)) return false
  return (text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? []).some((word) => plain(word) === key && word[0] !== word[0].toLowerCase())
}

/** Quem canta segundo o texto novo de uma cena; se ele não deixa claro, vale quem já cantava. */
export function voiceFromText(text: string, names: PreviewVoiceNames, current: PreviewVoice): PreviewVoice {
  const primary = mentionsSinger(text, names.primary, names.secondary), secondary = mentionsSinger(text, names.secondary, names.primary)
  return primary === secondary ? current : primary ? 'primary' : 'secondary'
}

type HeardTurn = Omit<PreviewVoiceTurn, 'id'>
/** Vozes diferentes ao mesmo tempo viram Juntos; sobra pequena de um verso no outro é só imprecisão da IA. */
function withoutOverlaps(found: HeardTurn[]): HeardTurn[] {
  const queue = [...found], out: HeardTurn[] = []
  const order = () => queue.sort((a, b) => a.start - b.start || b.end - a.end)
  while (order().length) {
    const a = queue.shift()!, b = queue[0]
    if (!b || b.start >= a.end) { out.push(a); continue }
    queue.shift()
    if (b.start > a.start) out.push({ ...a, end: b.start })
    const until = Math.min(a.end, b.end), nested = b.end <= a.end
    const together = a.voice !== b.voice && (nested || until - b.start >= MIN_TAKE)
    if (!together) queue.push(b)
    else {
      queue.push({ start: b.start, end: until, voice: 'both', spoken: a.spoken && b.spoken, text: [...new Set([a.text, b.text])].filter(Boolean).join(' / ').slice(0, 400), doubt: 'A IA ouviu os dois ao mesmo tempo.' })
      if (b.end > until) queue.push({ ...b, start: until })
    }
    if (a.end > b.end) queue.push({ ...a, start: b.end, doubt: a.voice === b.voice ? a.doubt : a.doubt ?? 'A IA misturou os tempos neste ponto.' })
  }
  return out
}

/** Ajusta tempos e nomes da resposta da IA que ouviu a música. */
export function normalizeVoiceTurns(raw: unknown, names: PreviewVoiceNames, duration: number): PreviewVoiceTurn[] {
  const round = (value: number) => Math.round(Math.min(duration, Math.max(0, value)) * 100) / 100
  const found = (Array.isArray(raw) ? raw : []).flatMap((item) => {
    const r = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>
    if (typeof r.start !== 'number' || typeof r.end !== 'number' || !Number.isFinite(r.start) || !Number.isFinite(r.end)) return []
    const who = whoSings(r.quem, names)
    const unsure = typeof r.confianca === 'number' && r.confianca < 0.8
    return [{
      start: round(r.start), end: round(r.end), voice: who ?? ('both' as const), spoken: r.tipo === 'fala',
      text: String(r.texto ?? '').trim().slice(0, 400), doubt: who === null ? 'A IA não identificou a voz.' : unsure ? 'A IA não teve certeza.' : null,
    }]
  }).filter((turn) => turn.end > turn.start).slice(0, MAX_VOICE_TURNS)
  const turns = withoutOverlaps(found)
    .slice(0, MAX_VOICE_TURNS)
    .map((turn, i) => ({ id: `v${i + 1}`, ...turn }))
  if (!turns.length) throw new Error('A IA não devolveu quem canta. Tente de novo ou marque à mão.')
  return turns
}

/** Ponto de partida para marcar à mão. */
export function turnsFromCaptions(captions: PreviewCaption[]): PreviewVoiceTurn[] {
  return captions.filter((c) => c.end > c.start).slice(0, MAX_VOICE_TURNS)
    .map((c, i) => ({ id: `c${i + 1}`, start: c.start, end: c.end, voice: 'both', spoken: false, text: c.text.slice(0, 400), doubt: null }))
}

export function splitVoiceTurn(turns: PreviewVoiceTurn[], turnId: string, at: number): PreviewVoiceTurn[] {
  if (turns.length >= MAX_VOICE_TURNS) return turns
  return turns.flatMap((turn) => {
    if (turn.id !== turnId || at - turn.start < MIN_SPLIT || turn.end - at < MIN_SPLIT) return [turn]
    let n = 2
    while (turns.some((other) => other.id === `${turnId}-${n}`)) n++
    return [{ ...turn, end: at }, { ...turn, id: `${turnId}-${n}`, start: at }]
  })
}

/** Trechos que as cenas podem mostrar: troca rápida demais vira os dois juntos. */
export function voiceTakes(turns: PreviewVoiceTurn[]): PreviewVoiceTake[] {
  const groups: PreviewVoiceTake[][] = []
  for (const { start, end, voice } of [...turns].sort((a, b) => a.start - b.start)) {
    const group = groups.at(-1)
    if (group && start - group.at(-1)!.end <= JOIN_GAP) group.push({ start, end, voice })
    else groups.push([{ start, end, voice }])
  }
  const length = (take: PreviewVoiceTake | undefined) => (take ? take.end - take.start : Infinity)
  const merge = (group: PreviewVoiceTake[], i: number) => {
    const [a, b] = [group[i], group[i + 1]]
    group.splice(i, 2, { start: a.start, end: Math.max(a.end, b.end), voice: a.voice === b.voice ? a.voice : 'both' })
  }
  for (const group of groups) {
    // Versos seguidos da mesma voz contam juntos antes de julgar o que é curto.
    for (let i = group.length - 2; i >= 0; i--) if (group[i].voice === group[i + 1].voice) merge(group, i)
    while (group.length > 1) {
      const short = group.reduce((best, take, i) => (length(take) < length(group[best]) ? i : best), 0)
      if (length(group[short]) >= MIN_TAKE - 1e-6) break
      merge(group, length(group[short - 1]) <= length(group[short + 1]) ? short - 1 : short)
      for (let i = group.length - 2; i >= 0; i--) if (group[i].voice === group[i + 1].voice) merge(group, i)
    }
  }
  return groups.flat()
}

export const voiceLabel = (voice: PreviewVoice, names: PreviewVoiceNames): string => (voice === 'both' ? 'Juntos' : names[voice])

/** Uma linha por trecho, para a IA e para leitura. */
export function describeVoices(turns: PreviewVoiceTurn[], names: PreviewVoiceNames): string {
  return voiceTakes(turns).map((take) => `${take.start.toFixed(1)}-${take.end.toFixed(1)}s ${voiceLabel(take.voice, names)}`).join('\n')
}

/** Quem canta por mais tempo no intervalo; sem informação, os dois. */
export function voiceAt(takes: PreviewVoiceTake[], start: number, end: number): PreviewVoice {
  const time = { primary: 0, secondary: 0, both: 0 }
  for (const take of takes) time[take.voice] += Math.max(0, Math.min(end, take.end) - Math.max(start, take.start))
  const best = (Object.keys(time) as PreviewVoice[]).reduce((a, b) => (time[b] > time[a] ? b : a))
  return time[best] > 0 ? best : 'both'
}
