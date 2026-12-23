import { z } from 'zod'

export const VOICE_MAX_BYTES = 25 * 1024 * 1024
export const VOICE_MAX_DURATION_SEC = 300

export const VoiceAudioMetaSchema = z
  .object({
    path: z.string().trim().min(1).max(1200),
    durationSec: z.number().finite().min(0).max(VOICE_MAX_DURATION_SEC + 10),
    mimeType: z.string().trim().max(120).optional(),
  })
  .strict()

export type VoiceAudioMeta = z.infer<typeof VoiceAudioMetaSchema>

export interface VoiceTranscribeRequest {
  audioBytes: Uint8Array
  mimeType?: string | null
  durationSec?: number | null
  language?: string | null
  persistAudio?: boolean
}

export interface VoiceTranscribeResult {
  text: string
  language: string | null
  durationSec: number
  audioPath: string | null
  mimeType: string | null
  modelUsed: string | null
  deviceUsed: 'cpu' | 'cuda' | null
  elapsedMs: number
}

export interface VoiceInputStatus {
  ready: boolean
  pythonAvailable: boolean
  fasterWhisperAvailable: boolean
  cachedModels: string[]
  recommendedModel: string
  detail: string | null
}

export const VOICE_NO_SPEECH_MESSAGE =
  'Não foi possível entender fala neste áudio. Fale mais perto do microfone e tente novamente.'

/** O áudio chegou bem, mas não tinha fala aproveitável (silêncio, ruído ou trecho curto demais). */
export function isNoSpeechMessage(message: string): boolean {
  return message.includes(VOICE_NO_SPEECH_MESSAGE) || message.includes('Áudio muito curto')
}

/** Formata duração de áudio em `m:ss` (ex.: `0:07`, `1:23`). */
export function formatVoiceDuration(seconds: number | null | undefined): string {
  const safe = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

/**
 * Combina texto já digitado pelo usuário com o texto transcrito do áudio gravado,
 * evitando duplicações e espaços sobrando.
 */
export function composeVoiceAndText(typedText: string, transcript: string): string {
  const typed = typedText.trim()
  const spoken = transcript.trim()
  if (!typed) return spoken
  if (!spoken) return typed
  if (typed.endsWith(spoken)) return typed
  const needsNewline = typed.includes('\n') || typed.length > 90
  return needsNewline ? `${typed}\n${spoken}` : `${typed} ${spoken}`
}

/**
 * Valida e sanitiza metadados de áudio de voz antes de persistir no histórico da IA,
 * garantindo que somente caminhos autorizados da pasta `voice-notes` sejam aceitos.
 */
export function sanitizeVoiceAudioMeta(
  value: unknown,
  isAllowedPath: (filePath: string) => boolean,
): VoiceAudioMeta | undefined {
  const parsed = VoiceAudioMetaSchema.safeParse(value)
  if (!parsed.success) return undefined
  if (!isAllowedPath(parsed.data.path)) return undefined
  return {
    path: parsed.data.path,
    durationSec: Math.round(parsed.data.durationSec * 100) / 100,
    ...(parsed.data.mimeType ? { mimeType: parsed.data.mimeType } : {}),
  }
}

export function voiceAudioToMediaUrl(filePath: string): string {
  return `atlas-media://local/?p=${encodeURIComponent(filePath)}`
}

export function extFromVoiceMimeType(mimeType: string | null | undefined): string {
  const raw = String(mimeType ?? '').toLowerCase()
  if (raw.includes('ogg')) return '.ogg'
  if (raw.includes('mp4') || raw.includes('m4a') || raw.includes('aac')) return '.m4a'
  if (raw.includes('mpeg') || raw.includes('mp3')) return '.mp3'
  if (raw.includes('wav')) return '.wav'
  return '.webm'
}

export function selectFastVoiceWhisperModel(cachedModels: string[]): string {
  const set = new Set(cachedModels.map((m) => m.trim().toLowerCase()))
  const order = ['small', 'base', 'turbo', 'medium', 'tiny', 'large-v3']
  for (const candidate of order) {
    if (set.has(candidate)) return candidate
  }
  return 'small'
}
