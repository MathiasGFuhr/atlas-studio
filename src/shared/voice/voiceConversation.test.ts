import { describe, expect, it } from 'vitest'
import {
  BargeInDetector,
  SpeechEndpointDetector,
  VOICE_CONVERSATION_OFF,
  encodeWavMono16,
  isLikelyEcho,
  isSpokenApproval,
  reduceVoiceConversation,
  type VoiceConversationEvent,
  type VoiceConversationState,
} from './voiceConversation'

const run = (events: VoiceConversationEvent[], from: VoiceConversationState = VOICE_CONVERSATION_OFF) =>
  events.reduce(reduceVoiceConversation, from)

const UNTIL_THINKING: VoiceConversationEvent[] = [
  { type: 'START' },
  { type: 'MIC_READY' },
  { type: 'UTTERANCE_END' },
  { type: 'TRANSCRIBED', text: 'Troca a cena 3' },
]

describe('máquina de estados da conversa por voz', () => {
  it('percorre um turno completo e volta a ouvir', () => {
    const phases: string[] = []
    let state = VOICE_CONVERSATION_OFF
    for (const event of [...UNTIL_THINKING, { type: 'REPLY' }, { type: 'SPEECH_DONE' }] as VoiceConversationEvent[]) {
      state = reduceVoiceConversation(state, event)
      phases.push(state.phase)
    }
    expect(phases).toEqual(['starting', 'listening', 'transcribing', 'thinking', 'speaking', 'listening'])
    expect(state.heard).toBe('Troca a cena 3')
  })

  it('interrompe só enquanto a IA fala', () => {
    expect(run([...UNTIL_THINKING, { type: 'REPLY' }, { type: 'INTERRUPT' }]).phase).toBe('listening')
    expect(run([...UNTIL_THINKING, { type: 'INTERRUPT' }]).phase).toBe('thinking')
  })

  it('ignora eventos atrasados depois de encerrar', () => {
    const off = run([...UNTIL_THINKING, { type: 'STOP' }])
    expect(off).toBe(VOICE_CONVERSATION_OFF)
    for (const event of [{ type: 'REPLY' }, { type: 'SPEECH_DONE' }, { type: 'MIC_READY' }, { type: 'FAIL', error: 'x' }] as VoiceConversationEvent[]) {
      expect(reduceVoiceConversation(off, event)).toBe(off)
    }
  })

  it('silenciado não envia fala, mas a resposta em andamento segue', () => {
    const muted = run([{ type: 'START' }, { type: 'MIC_READY' }, { type: 'SET_MUTED', muted: true }])
    expect(reduceVoiceConversation(muted, { type: 'UTTERANCE_END' })).toBe(muted)
    const speaking = run([...UNTIL_THINKING, { type: 'SET_MUTED', muted: true }, { type: 'REPLY' }])
    expect(speaking).toMatchObject({ phase: 'speaking', muted: true })
  })

  it('erro permite reenviar ou recomeçar', () => {
    const failed = run([...UNTIL_THINKING, { type: 'FAIL', error: 'Sem conexão' }])
    expect(failed).toMatchObject({ phase: 'error', error: 'Sem conexão', heard: 'Troca a cena 3' })
    expect(reduceVoiceConversation(failed, { type: 'RESEND' })).toMatchObject({ phase: 'thinking', error: null })
    expect(reduceVoiceConversation(failed, { type: 'START' })).toMatchObject({ phase: 'starting', error: null, heard: '' })
  })

  it('fala não entendida volta a ouvir com aviso', () => {
    const state = run([{ type: 'START' }, { type: 'MIC_READY' }, { type: 'UTTERANCE_END' }, { type: 'NOT_HEARD', notice: 'Repita' }])
    expect(state).toMatchObject({ phase: 'listening', notice: 'Repita' })
  })
})

const FRAME = 64
function feed(detector: SpeechEndpointDetector, level: number | (() => number), ms: number) {
  const signals: string[] = []
  for (let t = 0; t < ms; t += FRAME) {
    const signal = detector.push(typeof level === 'number' ? level : level(), FRAME)
    if (signal) signals.push(signal)
  }
  return signals
}

describe('fim da fala por silêncio', () => {
  it('espera a pausa terminar antes de enviar', () => {
    const detector = new SpeechEndpointDetector()
    expect(feed(detector, 0.004, 1000)).toEqual([])
    expect(feed(detector, 0.12, 900)).toEqual(['speech_start'])
    expect(feed(detector, 0.004, 700)).toEqual([])
    expect(feed(detector, 0.12, 600)).toEqual([])
    expect(feed(detector, 0.004, 1500)).toEqual(['speech_end'])
  })

  it('descarta estalos e ignora cliques', () => {
    const detector = new SpeechEndpointDetector()
    expect(feed(detector, 0.3, 64)).toEqual([])
    expect(feed(detector, 0.004, 500)).toEqual([])
    expect(feed(detector, 0.3, 192)).toEqual(['speech_start'])
    expect(feed(detector, 0.004, 1500)).toEqual(['speech_discarded'])
  })

  it('não fica preso em ruído constante que começou no meio', () => {
    const detector = new SpeechEndpointDetector()
    feed(detector, 0.004, 500)
    const signals = feed(detector, 0.03, 8000)
    expect(signals[0]).toBe('speech_start')
    expect(signals.slice(1).length).toBeGreaterThan(0)
    expect(feed(detector, 0.03, 5000)).toEqual([])
    expect(feed(detector, 0.2, 640)).toEqual(['speech_start'])
  })
})

describe('interrupção da fala da IA', () => {
  const push = (detector: BargeInDetector, level: number, ms: number) => {
    for (let t = 0; t < ms; t += FRAME) if (detector.push(level, FRAME)) return true
    return false
  }

  it('não se interrompe com a própria voz no alto-falante', () => {
    const detector = new BargeInDetector()
    expect(push(detector, 0.08, 6000)).toBe(false)
    expect(push(detector, 0.01, 800)).toBe(false)
    expect(push(detector, 0.1, 3000)).toBe(false)
  })

  it('para quando o usuário fala mais alto que o eco', () => {
    const detector = new BargeInDetector()
    push(detector, 0.03, 1500)
    expect(push(detector, 0.15, 64)).toBe(false)
    expect(push(detector, 0.15, 400)).toBe(true)
  })
})

describe('eco e aprovação falada', () => {
  it('reconhece trecho da própria IA', () => {
    const spoken = 'Criei uma cena de plateia no refrão com luz quente.'
    expect(isLikelyEcho('cena de plateia no refrão', spoken)).toBe(true)
    expect(isLikelyEcho('agora coloca a banda no refrão', spoken)).toBe(false)
    expect(isLikelyEcho('plateia', spoken)).toBe(false)
  })

  it('separa concordância curta de um pedido', () => {
    for (const text of ['Sim.', 'Pode gerar', 'ok, confirmo', 'Tá certo, manda ver!', 'Aprovado']) {
      expect(isSpokenApproval(text), text).toBe(true)
    }
    for (const text of ['Não', 'Sim, mas troca a cena 3', 'gerar', 'Crie três cenas de plateia', '']) {
      expect(isSpokenApproval(text), text).toBe(false)
    }
  })
})

it('gera WAV PCM mono de 16 bits', () => {
  const wav = encodeWavMono16([new Float32Array([0, 1]), new Float32Array([-1, 2])], 16000)
  const view = new DataView(wav.buffer)
  expect(new TextDecoder().decode(wav.slice(0, 4))).toBe('RIFF')
  expect(view.getUint32(24, true)).toBe(16000)
  expect(view.getUint32(40, true)).toBe(8)
  expect([44, 46, 48, 50].map((at) => view.getInt16(at, true))).toEqual([0, 32767, -32768, 32767])
})
