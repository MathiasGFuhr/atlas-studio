import { splitSpeechChunks } from '@shared/voice/speakableText'
import { DEFAULT_SPEECH_VOICE, SPEECH_VOICES, type SpeechVoiceId, type VoiceSpeakRequest } from '@shared/voice/voiceSpeech'

export type SpeechOutcome = 'done' | 'cancelled' | 'failed'

export interface SpeechOutput {
  speak: (text: string) => Promise<SpeechOutcome>
  cancel: () => void
}

/** O serviço pode levar segundos por trecho: dois adiantados evitam silêncio entre as frases. */
const AHEAD = 2
const VOICE_KEY = 'atlas.voice.speech'

export function getSpeechVoice(): SpeechVoiceId {
  try {
    const saved = localStorage.getItem(VOICE_KEY)
    return SPEECH_VOICES.find((v) => v.id === saved)?.id ?? DEFAULT_SPEECH_VOICE
  } catch {
    return DEFAULT_SPEECH_VOICE
  }
}

export function setSpeechVoice(voice: SpeechVoiceId): void {
  try {
    localStorage.setItem(VOICE_KEY, voice)
  } catch {
    /* sem armazenamento, vale a voz padrão */
  }
}

/** A primeira frase vai sozinha para a IA começar a falar logo. */
export function speechQueue(text: string): string[] {
  const first = /^.{1,200}?[.!?…](?=\s)/su.exec(text.trim())?.[0]
  return first ? [first, ...splitSpeechChunks(text.trim().slice(first.length), 260)] : splitSpeechChunks(text, 260)
}

/** Lê em voz alta com a voz neural escolhida, já preparando as próximas frases enquanto a atual toca. */
export function createSpeechOutput(synthesize: (request: VoiceSpeakRequest) => Promise<Uint8Array>): SpeechOutput {
  let run = 0
  let stopCurrent: (() => void) | null = null

  const cancel = () => {
    run += 1
    stopCurrent?.()
    stopCurrent = null
  }

  const play = (bytes: Uint8Array) =>
    new Promise<SpeechOutcome>((resolve) => {
      const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'audio/mpeg' }))
      const audio = new Audio(url)
      const finish = (outcome: SpeechOutcome) => {
        audio.onended = null
        audio.onerror = null
        audio.pause()
        URL.revokeObjectURL(url)
        resolve(outcome)
      }
      stopCurrent = () => finish('cancelled')
      audio.onended = () => finish('done')
      audio.onerror = () => finish('failed')
      audio.play().catch(() => finish('failed'))
    })

  return {
    cancel,
    async speak(text) {
      cancel()
      const mine = run
      // A interrupção também vale enquanto a primeira frase ainda está sendo gerada.
      const cancelled = new Promise<null>((resolve) => {
        stopCurrent = () => resolve(null)
      })
      const voice = getSpeechVoice()
      const queue = speechQueue(text)
      const ready: Array<Promise<Uint8Array>> = []
      const prepareUpTo = (last: number) => {
        while (ready.length <= last && ready.length < queue.length) {
          const audio = synthesize({ text: queue[ready.length]!, voice })
          // O erro é tratado quando chega a vez do trecho.
          audio.catch(() => undefined)
          ready.push(audio)
        }
      }
      for (let i = 0; i < queue.length; i++) {
        prepareUpTo(i + AHEAD)
        let bytes: Uint8Array | null
        try {
          bytes = await Promise.race([ready[i]!, cancelled])
        } catch {
          return mine === run ? 'failed' : 'cancelled'
        }
        if (mine !== run || !bytes) return 'cancelled'
        const outcome = await play(bytes)
        if (mine !== run) return 'cancelled'
        if (outcome !== 'done') return outcome
      }
      return 'done'
    },
  }
}
