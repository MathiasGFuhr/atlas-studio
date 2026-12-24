import { z } from 'zod'

/** Vozes neurais da conversa. A primeira é a padrão, escolhida pelo usuário em 23/12/2026. */
export const SPEECH_VOICES = [
  { id: 'en-US-AndrewMultilingualNeural', name: 'Andrew' },
  { id: 'pt-BR-AntonioNeural', name: 'Antonio' },
  { id: 'pt-BR-FranciscaNeural', name: 'Francisca' },
  { id: 'en-US-AvaMultilingualNeural', name: 'Ava' },
] as const

export type SpeechVoiceId = (typeof SPEECH_VOICES)[number]['id']
export const DEFAULT_SPEECH_VOICE: SpeechVoiceId = SPEECH_VOICES[0].id

export const VoiceSpeakRequestSchema = z
  .object({
    text: z.string().trim().min(1).max(1000),
    voice: z.enum(SPEECH_VOICES.map((v) => v.id) as [SpeechVoiceId, ...SpeechVoiceId[]]),
  })
  .strict()

export type VoiceSpeakRequest = z.infer<typeof VoiceSpeakRequestSchema>
