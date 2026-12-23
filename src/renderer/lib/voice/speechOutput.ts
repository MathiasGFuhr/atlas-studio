import { pickPortugueseVoice, splitSpeechChunks } from '@shared/voice/speakableText'

export type SpeechOutcome = 'done' | 'cancelled' | 'failed'

export interface SpeechOutput {
  speak: (text: string) => Promise<SpeechOutcome>
  cancel: () => void
}

const VOICES_WAIT_MS = 1500
const START_TIMEOUT_MS = 6000

async function loadVoices(synth: SpeechSynthesis): Promise<SpeechSynthesisVoice[]> {
  const ready = synth.getVoices()
  if (ready.length > 0) return ready
  await new Promise<void>((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      synth.removeEventListener('voiceschanged', finish)
      resolve()
    }
    const timer = setTimeout(finish, VOICES_WAIT_MS)
    synth.addEventListener('voiceschanged', finish)
  })
  return synth.getVoices()
}

/** Leitura em voz alta com as vozes instaladas no Windows (Web Speech). Nada sai do computador com voz local. */
export function createSpeechOutput(): SpeechOutput {
  let run = 0
  let finishCurrent: ((outcome: SpeechOutcome) => void) | null = null

  const cancel = () => {
    run += 1
    if (typeof window !== 'undefined' && window.speechSynthesis && finishCurrent) window.speechSynthesis.cancel()
    finishCurrent?.('cancelled')
    finishCurrent = null
  }

  const speakChunk = (synth: SpeechSynthesis, text: string, voice: SpeechSynthesisVoice | null) =>
    new Promise<SpeechOutcome>((resolve) => {
      // A referência viva evita que o Chromium descarte a fala antes do evento de término.
      const utterance = new SpeechSynthesisUtterance(text)
      utterance.lang = voice?.lang ?? 'pt-BR'
      if (voice) utterance.voice = voice
      let timer = setTimeout(() => finish('failed'), START_TIMEOUT_MS)
      const finish = (outcome: SpeechOutcome) => {
        clearTimeout(timer)
        utterance.onstart = null
        utterance.onend = null
        utterance.onerror = null
        if (finishCurrent === finish) finishCurrent = null
        resolve(outcome)
      }
      finishCurrent = finish
      utterance.onstart = () => {
        clearTimeout(timer)
        timer = setTimeout(() => finish('failed'), 8000 + text.length * 160)
      }
      utterance.onend = () => finish('done')
      utterance.onerror = () => finish('failed')
      synth.speak(utterance)
    })

  return {
    cancel,
    async speak(text) {
      cancel()
      const mine = run
      const synth = typeof window === 'undefined' ? undefined : window.speechSynthesis
      if (!synth) return 'failed'
      const voices = await loadVoices(synth)
      if (mine !== run) return 'cancelled'
      if (voices.length === 0) return 'failed'
      const voice = pickPortugueseVoice(voices)
      for (const chunk of splitSpeechChunks(text)) {
        const outcome = await speakChunk(synth, chunk, voice)
        if (mine !== run) return 'cancelled'
        if (outcome !== 'done') {
          synth.cancel()
          return outcome
        }
      }
      return 'done'
    },
  }
}
