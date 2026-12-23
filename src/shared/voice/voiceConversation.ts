/** Regras puras da conversa por voz: estados, detecção de fala por silêncio, eco e aprovação falada. */

export type VoiceConversationPhase =
  | 'off'
  | 'starting'
  | 'listening'
  | 'transcribing'
  | 'thinking'
  | 'speaking'
  | 'error'

export interface VoiceConversationState {
  phase: VoiceConversationPhase
  /** Microfone silenciado pelo usuário. A resposta em andamento continua. */
  muted: boolean
  /** Última fala entendida. */
  heard: string
  /** Aviso que não interrompe a conversa. */
  notice: string | null
  error: string | null
}

export const VOICE_CONVERSATION_OFF: VoiceConversationState = {
  phase: 'off',
  muted: false,
  heard: '',
  notice: null,
  error: null,
}

export type VoiceConversationEvent =
  | { type: 'START' }
  | { type: 'MIC_READY' }
  | { type: 'UTTERANCE_END' }
  | { type: 'NOT_HEARD'; notice: string | null }
  | { type: 'TRANSCRIBED'; text: string }
  | { type: 'REPLY'; notice?: string | null }
  | { type: 'SPEECH_DONE'; notice?: string | null }
  | { type: 'INTERRUPT' }
  | { type: 'SET_MUTED'; muted: boolean }
  | { type: 'FAIL'; error: string }
  | { type: 'RESEND' }
  | { type: 'STOP' }

/** Evento fora de hora (resposta atrasada, clique duplo) devolve o mesmo estado. */
export function reduceVoiceConversation(
  state: VoiceConversationState,
  event: VoiceConversationEvent,
): VoiceConversationState {
  const { phase } = state
  switch (event.type) {
    case 'STOP':
      return phase === 'off' ? state : VOICE_CONVERSATION_OFF
    case 'START':
      return phase === 'off' || phase === 'error' ? { ...VOICE_CONVERSATION_OFF, phase: 'starting' } : state
    case 'MIC_READY':
      return phase === 'starting' ? { ...state, phase: 'listening' } : state
    case 'UTTERANCE_END':
      return phase === 'listening' && !state.muted ? { ...state, phase: 'transcribing', notice: null } : state
    case 'NOT_HEARD':
      return phase === 'transcribing' ? { ...state, phase: 'listening', notice: event.notice } : state
    case 'TRANSCRIBED':
      return phase === 'transcribing' ? { ...state, phase: 'thinking', heard: event.text, notice: null } : state
    case 'REPLY':
      return phase === 'thinking' ? { ...state, phase: 'speaking', notice: event.notice ?? null } : state
    case 'SPEECH_DONE':
      return phase === 'speaking' ? { ...state, phase: 'listening', notice: event.notice ?? state.notice } : state
    case 'INTERRUPT':
      return phase === 'speaking' ? { ...state, phase: 'listening' } : state
    case 'SET_MUTED':
      return phase === 'off' || phase === 'error' || state.muted === event.muted ? state : { ...state, muted: event.muted }
    case 'FAIL':
      return phase === 'off' || phase === 'error'
        ? state
        : { ...state, phase: 'error', muted: false, notice: null, error: event.error }
    case 'RESEND':
      return phase === 'error' && state.heard ? { ...state, phase: 'thinking', error: null } : state
  }
}

const END_SILENCE_MS = 1200
const START_SPEECH_MS = 150
const MIN_VOICED_MS = 280
const MAX_UTTERANCE_MS = 120_000
const NOISE_WINDOW_MS = 2500

export type EndpointSignal = 'speech_start' | 'speech_end' | 'speech_discarded' | null

/** Encontra início e fim da fala pelo nível do microfone, acompanhando o ruído do ambiente. */
export class SpeechEndpointDetector {
  private floor = 0.006
  private speaking = false
  private loudMs = 0
  private voicedMs = 0
  private silenceMs = 0
  private utteranceMs = 0
  private recent: Array<{ level: number; ms: number }> = []

  get isSpeaking(): boolean {
    return this.speaking
  }

  /** Mantém o ruído aprendido e esquece a fala em andamento. */
  reset(options: { alreadySpeaking?: boolean } = {}): void {
    this.speaking = options.alreadySpeaking === true
    this.loudMs = 0
    this.voicedMs = this.speaking ? MIN_VOICED_MS : 0
    this.silenceMs = 0
    this.utteranceMs = 0
    this.recent = []
  }

  push(level: number, frameMs: number): EndpointSignal {
    if (!this.speaking) {
      const threshold = Math.max(0.014, this.floor * 2.6)
      if (level < threshold) {
        this.loudMs = Math.max(0, this.loudMs - frameMs)
        this.floor += (level - this.floor) * (level < this.floor ? 0.3 : 0.04)
        return null
      }
      this.loudMs += frameMs
      if (this.loudMs < START_SPEECH_MS) return null
      this.speaking = true
      this.voicedMs = this.loudMs
      this.utteranceMs = this.loudMs
      this.silenceMs = 0
      this.recent = []
      return 'speech_start'
    }

    this.utteranceMs += frameMs
    this.recent.push({ level, ms: frameMs })
    let windowMs = this.recent.reduce((sum, item) => sum + item.ms, 0)
    while (windowMs - this.recent[0]!.ms >= NOISE_WINDOW_MS) windowMs -= this.recent.shift()!.ms
    // Fala tem pausas entre sílabas; um nível que nunca cai é ruído constante (ventilador, ar-condicionado).
    if (windowMs >= NOISE_WINDOW_MS) {
      this.floor = Math.max(this.floor, Math.min(...this.recent.map((item) => item.level)))
    }
    if (level >= Math.max(0.01, this.floor * 1.8)) {
      this.voicedMs += frameMs
      this.silenceMs = 0
    } else {
      this.silenceMs += frameMs
    }
    if (this.silenceMs < END_SILENCE_MS && this.utteranceMs < MAX_UTTERANCE_MS) return null
    const enough = this.voicedMs >= MIN_VOICED_MS
    this.reset()
    return enough ? 'speech_end' : 'speech_discarded'
  }
}

/**
 * Percebe o usuário falando por cima da IA. As vozes do Windows podem tocar fora do cancelamento de eco do
 * microfone, então o nível do próprio alto-falante é medido no começo da fala e só algo bem mais alto interrompe.
 */
export class BargeInDetector {
  private elapsedMs = 0
  private echoPeak = 0
  private loudMs = 0

  reset(): void {
    this.elapsedMs = 0
    this.echoPeak = 0
    this.loudMs = 0
  }

  push(level: number, frameMs: number): boolean {
    this.elapsedMs += frameMs
    if (this.elapsedMs <= 900) {
      this.echoPeak = Math.max(this.echoPeak, level)
      return false
    }
    if (level >= Math.max(0.035, this.echoPeak * 1.7)) {
      this.loudMs += frameMs
      return this.loudMs >= 240
    }
    this.loudMs = Math.max(0, this.loudMs - frameMs)
    this.echoPeak = Math.max(level, this.echoPeak * 0.9985)
    return false
  }
}

function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean)
}

/** A transcrição é só um pedaço do que a IA acabou de dizer? */
export function isLikelyEcho(transcript: string, spokenByAi: string): boolean {
  const heard = words(transcript)
  const said = words(spokenByAi)
  if (heard.length < 3 || said.length < 3) return false
  const pairs = new Set(said.slice(1).map((word, i) => `${said[i]} ${word}`))
  const matched = heard.slice(1).filter((word, i) => pairs.has(`${heard[i]} ${word}`)).length
  return matched / (heard.length - 1) >= 0.75
}

const APPROVAL_CORE = new Set(
  ('sim yes ok okay okey certo claro confirmo confirma confirmado confirmar aprovo aprova aprovado aprovar autorizo ' +
    'autoriza autorizado autorizar beleza bora manda mande pode positivo perfeito isso vai').split(' '),
)
const APPROVAL_FILLER = new Set(
  ('com certeza por favor em frente tudo todos todas agora ja entao ai la la o a os as eu quero ver mandar fazer faz faca ' +
    'executar executa execute gerar gera gere criar cria crie iniciar inicia comecar comeca seguir segue aplicar aplica ' +
    'enviar envia continuar continua cena cenas video videos plano geracao mesmo ta esta bom').split(' '),
)

/** Fala curta que só concorda ("sim", "pode gerar", "confirmo"). Ela nunca vale como aprovação. */
export function isSpokenApproval(text: string): boolean {
  const list = words(text)
  if (list.length === 0 || list.length > 8) return false
  return list.some((w) => APPROVAL_CORE.has(w)) && list.every((w) => APPROVAL_CORE.has(w) || APPROVAL_FILLER.has(w))
}

export const SPOKEN_APPROVAL_NOTICE = 'Por segurança, eu não aprovo por voz. Clique no botão de confirmação na tela.'

/** WAV PCM 16 bits mono. */
export function encodeWavMono16(chunks: readonly Float32Array[], sampleRate: number): Uint8Array {
  const length = chunks.reduce((sum, chunk) => sum + chunk.length, 0)
  const bytes = new Uint8Array(44 + length * 2)
  const view = new DataView(bytes.buffer)
  const ascii = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i))
  }
  ascii(0, 'RIFF')
  view.setUint32(4, 36 + length * 2, true)
  ascii(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  ascii(36, 'data')
  view.setUint32(40, length * 2, true)
  let offset = 44
  for (const chunk of chunks) {
    for (const sample of chunk) {
      const clamped = Math.max(-1, Math.min(1, sample))
      view.setInt16(offset, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true)
      offset += 2
    }
  }
  return bytes
}
