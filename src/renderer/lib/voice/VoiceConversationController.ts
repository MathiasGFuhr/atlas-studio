import {
  BargeInDetector,
  SPOKEN_APPROVAL_NOTICE,
  SpeechEndpointDetector,
  VOICE_CONVERSATION_OFF,
  encodeWavMono16,
  isLikelyEcho,
  isSpokenApproval,
  reduceVoiceConversation,
  type VoiceConversationEvent,
  type VoiceConversationState,
} from '@shared/voice/voiceConversation'
import { toSpeakableText } from '@shared/voice/speakableText'
import {
  isNoSpeechMessage,
  type VoiceAudioMeta,
  type VoiceInputStatus,
  type VoiceTranscribeRequest,
  type VoiceTranscribeResult,
} from '@shared/voice/voiceInput'
import { claimVoiceConversation, releaseVoiceConversation } from './activeConversation'
import { MIC_SAMPLE_RATE, type MicCapture, type MicFrame, type openMicCapture } from './micCapture'
import { cleanVoiceError, friendlyMicError } from './micErrors'
import type { SpeechOutput } from './speechOutput'

export interface VoiceConversationReply {
  text: string
  /** A resposta deixou algo que só um clique confirma. */
  needsClick?: boolean
}

export interface VoiceConversationDeps {
  status: () => Promise<VoiceInputStatus>
  transcribe: (request: VoiceTranscribeRequest) => Promise<VoiceTranscribeResult>
  deleteClip: (path: string) => Promise<unknown>
  /** Envia para a IA do chat aberto. Rejeita quando o envio falha. */
  send: (text: string, audio: VoiceAudioMeta | null) => Promise<VoiceConversationReply>
  /** Há uma confirmação por clique aguardando no chat? */
  approvalPending: () => boolean
  openMic: typeof openMicCapture
  speech: SpeechOutput
}

const PRE_ROLL_MS = 450
/** Depois de falar, ignora a cauda da voz da IA que ainda sai do alto-falante. */
const AFTER_SPEECH_GUARD_MS = 300
/** Janela em que uma transcrição igual ao que a IA disse é tratada como eco. */
const ECHO_WINDOW_MS = 1500
const NOT_HEARD_NOTICE = 'Não entendi. Pode repetir?'
const CLICK_NOTICE = 'Para continuar, confirme com um clique na tela.'
const NO_VOICE_NOTICE = 'Não consegui ler em voz alta. A resposta está no texto da conversa.'

export class VoiceConversationController {
  private state = VOICE_CONVERSATION_OFF
  private readonly listeners = new Set<() => void>()
  private readonly levelListeners = new Set<(level: number, speaking: boolean) => void>()
  /** Muda a cada início ou encerramento; respostas de uma sessão antiga são descartadas. */
  private session = 0
  private mic: MicCapture | null = null
  private readonly endpoint = new SpeechEndpointDetector()
  private readonly bargeIn = new BargeInDetector()
  private chunks: Float32Array[] = []
  private chunksMs = 0
  private guardMs = 0
  private listeningMs = 0
  private echoSuspect = false
  private lastSpoken = ''
  private unsent: { text: string; audio: VoiceAudioMeta | null } | null = null

  constructor(private readonly deps: VoiceConversationDeps) {}

  getState = (): VoiceConversationState => this.state

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  subscribeLevel = (listener: (level: number, speaking: boolean) => void): (() => void) => {
    this.levelListeners.add(listener)
    return () => this.levelListeners.delete(listener)
  }

  start = async (): Promise<void> => {
    if (!this.dispatch({ type: 'START' })) return
    const session = ++this.session
    this.unsent = null
    this.lastSpoken = ''
    claimVoiceConversation(this, this.stop)
    try {
      const status = await this.deps.status()
      if (session !== this.session) return
      if (!status.ready) {
        this.fail(status.detail ?? 'O motor local de transcrição ainda não foi preparado.')
        return
      }
      if (!(await this.ensureMic(session))) return
      this.listen()
      this.dispatch({ type: 'MIC_READY' })
    } catch (err) {
      if (session === this.session) this.fail(friendlyMicError(err))
    }
  }

  stop = (): void => {
    this.session += 1
    this.unsent = null
    this.deps.speech.cancel()
    this.releaseMic()
    releaseVoiceConversation(this)
    this.dispatch({ type: 'STOP' })
  }

  /** Repete o envio que falhou ou recomeça do microfone. */
  retry = async (): Promise<void> => {
    const pending = this.unsent
    if (!pending) return this.start()
    if (!this.dispatch({ type: 'RESEND' })) return
    const session = ++this.session
    claimVoiceConversation(this, this.stop)
    try {
      if (!(await this.ensureMic(session))) return
    } catch (err) {
      if (session === this.session) this.fail(friendlyMicError(err))
      return
    }
    await this.deliver(session, pending.text, pending.audio)
  }

  /** Cala a IA e volta a ouvir. */
  interrupt = (): void => {
    if (this.state.phase !== 'speaking') return
    this.deps.speech.cancel()
    this.listen({ afterSpeech: true })
    this.dispatch({ type: 'INTERRUPT' })
  }

  setMuted = (muted: boolean): void => {
    if (!this.dispatch({ type: 'SET_MUTED', muted })) return
    this.mic?.setEnabled(!muted)
    this.endpoint.reset()
    this.bargeIn.reset()
    this.clearAudio()
    this.emitLevel(0, false)
  }

  private dispatch(event: VoiceConversationEvent): boolean {
    const next = reduceVoiceConversation(this.state, event)
    if (next === this.state) return false
    this.state = next
    for (const listener of [...this.listeners]) listener()
    return true
  }

  private fail(message: string): void {
    this.session += 1
    this.deps.speech.cancel()
    this.releaseMic()
    releaseVoiceConversation(this)
    this.dispatch({ type: 'FAIL', error: message })
  }

  private releaseMic(): void {
    this.mic?.close()
    this.mic = null
    this.clearAudio()
    this.emitLevel(0, false)
  }

  private clearAudio(): void {
    this.chunks = []
    this.chunksMs = 0
  }

  private emitLevel(level: number, speaking: boolean): void {
    for (const listener of [...this.levelListeners]) listener(level, speaking)
  }

  /** `false` quando a conversa foi encerrada enquanto o Windows abria o microfone. */
  private async ensureMic(session: number): Promise<boolean> {
    if (this.mic) return true
    // Os quadros podem chegar antes de a abertura terminar.
    let mic: MicCapture | null = null
    mic = await this.deps.openMic({
      onFrame: (frame) => {
        if (mic && this.mic === mic) this.handleFrame(frame)
      },
      onEnded: () => {
        if (mic && this.mic === mic) this.fail('O microfone foi desconectado. Conecte-o e tente novamente.')
      },
    })
    if (session !== this.session) {
      mic.close()
      return false
    }
    this.mic = mic
    mic.setEnabled(!this.state.muted)
    return true
  }

  private listen(options: { afterSpeech?: boolean; bargeIn?: boolean } = {}): void {
    this.clearAudio()
    this.endpoint.reset({ alreadySpeaking: options.bargeIn })
    this.guardMs = options.afterSpeech ? AFTER_SPEECH_GUARD_MS : 0
    this.listeningMs = options.afterSpeech ? 0 : ECHO_WINDOW_MS
    this.echoSuspect = options.bargeIn === true
  }

  private handleFrame(frame: MicFrame): void {
    const { phase, muted } = this.state
    if (muted) return
    if (phase === 'speaking') {
      this.emitLevel(frame.level, false)
      if (!this.bargeIn.push(frame.level, frame.ms)) return
      this.deps.speech.cancel()
      this.listen({ bargeIn: true })
      this.dispatch({ type: 'INTERRUPT' })
      this.appendAudio(frame)
      return
    }
    if (phase !== 'listening') return
    if (this.guardMs > 0) {
      this.guardMs -= frame.ms
      return
    }
    this.appendAudio(frame)
    const signal = this.endpoint.push(frame.level, frame.ms)
    this.emitLevel(frame.level, this.endpoint.isSpeaking)
    if (signal === 'speech_start' && this.listeningMs < ECHO_WINDOW_MS) this.echoSuspect = true
    this.listeningMs += frame.ms
    if (signal === 'speech_discarded') {
      this.echoSuspect = false
      this.clearAudio()
    } else if (signal === 'speech_end') {
      void this.finishUtterance()
    } else if (!this.endpoint.isSpeaking) {
      while (this.chunks.length > 1 && this.chunksMs - frame.ms >= PRE_ROLL_MS) {
        this.chunks.shift()
        this.chunksMs -= frame.ms
      }
    }
  }

  private appendAudio(frame: MicFrame): void {
    this.chunks.push(frame.samples)
    this.chunksMs += frame.ms
  }

  private async finishUtterance(): Promise<void> {
    const session = this.session
    const audioBytes = encodeWavMono16(this.chunks, MIC_SAMPLE_RATE)
    const durationSec = Math.round(this.chunksMs / 10) / 100
    const echoSuspect = this.echoSuspect
    this.clearAudio()
    this.emitLevel(0, false)
    if (!this.dispatch({ type: 'UTTERANCE_END' })) return

    let result: VoiceTranscribeResult
    try {
      result = await this.deps.transcribe({
        audioBytes,
        mimeType: 'audio/wav',
        durationSec,
        language: 'pt',
        persistAudio: true,
      })
    } catch (err) {
      if (session !== this.session) return
      const message = cleanVoiceError(err, 'Não foi possível transcrever o áudio.')
      if (isNoSpeechMessage(message)) this.resumeListening(NOT_HEARD_NOTICE)
      else this.fail(message)
      return
    }

    const discard = () => {
      if (result.audioPath) void this.deps.deleteClip(result.audioPath).catch(() => undefined)
    }
    if (session !== this.session) {
      discard()
      return
    }
    const text = result.text.trim()
    if (!text || (echoSuspect && isLikelyEcho(text, this.lastSpoken))) {
      discard()
      this.resumeListening(text ? null : NOT_HEARD_NOTICE)
      return
    }
    this.dispatch({ type: 'TRANSCRIBED', text })
    if (this.deps.approvalPending() && isSpokenApproval(text)) {
      discard()
      await this.speak(session, SPOKEN_APPROVAL_NOTICE, SPOKEN_APPROVAL_NOTICE)
      return
    }
    await this.deliver(
      session,
      text,
      result.audioPath
        ? {
            path: result.audioPath,
            durationSec: result.durationSec,
            ...(result.mimeType ? { mimeType: result.mimeType } : {}),
          }
        : null,
    )
  }

  private resumeListening(notice: string | null): void {
    this.listen()
    this.dispatch({ type: 'NOT_HEARD', notice })
  }

  private async deliver(session: number, text: string, audio: VoiceAudioMeta | null): Promise<void> {
    this.unsent = { text, audio }
    let reply: VoiceConversationReply
    try {
      reply = await this.deps.send(text, audio)
    } catch (err) {
      if (session === this.session) this.fail(cleanVoiceError(err, 'Não foi possível enviar a mensagem.'))
      return
    }
    if (session !== this.session) return
    this.unsent = null
    const spoken = [toSpeakableText(reply.text), reply.needsClick ? CLICK_NOTICE : ''].filter(Boolean).join(' ')
    await this.speak(session, spoken, reply.needsClick ? CLICK_NOTICE : null)
  }

  private async speak(session: number, text: string, notice: string | null): Promise<void> {
    this.lastSpoken = text
    this.bargeIn.reset()
    if (!this.dispatch({ type: 'REPLY', notice })) return
    const outcome = text ? await this.deps.speech.speak(text) : 'done'
    if (session !== this.session || outcome === 'cancelled' || this.state.phase !== 'speaking') return
    this.listen({ afterSpeech: true })
    this.dispatch({ type: 'SPEECH_DONE', notice: outcome === 'failed' ? NO_VOICE_NOTICE : null })
  }
}
