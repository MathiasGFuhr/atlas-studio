import { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  AudioLines,
  Ear,
  Hand,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  RotateCcw,
  Volume2,
} from 'lucide-react'
import type { VoiceConversationPhase, VoiceConversationState } from '@shared/voice/voiceConversation'
import type { useVoiceConversation } from '../../hooks/useVoiceConversation'
import { SPEECH_VOICES, type SpeechVoiceId } from '@shared/voice/voiceSpeech'
import { getSpeechVoice, setSpeechVoice } from '../../lib/voice/speechOutput'
import './voiceComposer.css'

type VoiceConversationHandle = ReturnType<typeof useVoiceConversation>

const PHASE_LABEL: Record<Exclude<VoiceConversationPhase, 'off'>, string> = {
  starting: 'Abrindo microfone…',
  listening: 'Ouvindo',
  transcribing: 'Transcrevendo…',
  thinking: 'Pensando…',
  speaking: 'Falando',
  error: 'A conversa parou',
}

function phaseHint(state: VoiceConversationState): string | null {
  if (state.notice) return state.notice
  if (state.phase === 'listening') {
    return state.muted ? 'Ative o microfone para continuar.' : 'Fale normalmente. Eu envio quando você fizer uma pausa.'
  }
  if (state.phase === 'speaking') {
    return state.muted ? null : 'Fale por cima ou clique em Interromper.'
  }
  return null
}

function PhaseIcon({ state }: { state: VoiceConversationState }) {
  if (state.phase === 'error') return <AlertCircle size={16} aria-hidden="true" />
  if (state.phase === 'speaking') return <Volume2 size={16} aria-hidden="true" />
  if (state.phase === 'listening') {
    return state.muted ? <MicOff size={16} aria-hidden="true" /> : <Ear size={16} aria-hidden="true" />
  }
  return <Loader2 size={16} className="atlas-voice-spin" aria-hidden="true" />
}

/** Assina o nível do microfone aqui para o chat inteiro não renderizar a cada quadro de áudio. */
function LevelMeter({ controller }: { controller: VoiceConversationHandle['controller'] }) {
  const [level, setLevel] = useState(0)
  useEffect(() => controller.subscribeLevel((next) => setLevel(next)), [controller])
  const strength = Math.min(1, level * 9)
  return (
    <span className="atlas-voice-meter" aria-hidden="true">
      {[0.45, 0.75, 1, 0.75, 0.45].map((weight, index) => (
        <span
          key={index}
          className="atlas-voice-meter-bar"
          style={{ height: `${Math.max(3, Math.round(strength * weight * 18))}px` }}
        />
      ))}
    </span>
  )
}

export function VoiceConversationButton({
  conversation,
  disabled = false,
}: {
  conversation: VoiceConversationHandle
  disabled?: boolean
}) {
  const ref = useRef<HTMLButtonElement>(null)
  const { returnFocusRef } = conversation
  useEffect(() => {
    if (!returnFocusRef.current) return
    returnFocusRef.current = false
    ref.current?.focus({ preventScroll: true })
  }, [returnFocusRef])

  return (
    <button
      ref={ref}
      type="button"
      className="atlas-voice-btn atlas-voice-btn--icon-only"
      disabled={disabled}
      aria-label="Conversar por voz"
      title="Conversar por voz: fale e ouça a resposta"
      data-testid="voice-conversation-btn"
      onClick={() => void conversation.controller.start()}
    >
      <AudioLines size={16} aria-hidden="true" />
    </button>
  )
}

export function VoiceConversationPanel({ conversation }: { conversation: VoiceConversationHandle }) {
  const { controller, state, isActive, returnFocusRef } = conversation
  const endRef = useRef<HTMLButtonElement>(null)
  const [voice, setVoice] = useState(getSpeechVoice)

  useEffect(() => {
    if (!isActive) return
    endRef.current?.focus({ preventScroll: true })
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      // Na captura: o mesmo Esc não pode fechar também o painel do chat.
      event.preventDefault()
      event.stopPropagation()
      controller.stop()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      // O painel levou o foco embora: o botão de conversa o recebe de volta.
      returnFocusRef.current = document.activeElement === document.body
    }
  }, [controller, isActive, returnFocusRef])

  if (state.phase === 'off') return null
  const mutedListening = state.phase === 'listening' && state.muted
  const hint = phaseHint(state)

  return (
    <div
      role="group"
      aria-label="Conversa por voz"
      className="atlas-voice-talk"
      data-testid="voice-conversation-panel"
      data-phase={state.phase}
    >
      <div className="atlas-voice-talk-head">
        <span className="atlas-voice-talk-icon">
          <PhaseIcon state={state} />
        </span>
        <span className="atlas-voice-talk-phase" role="status">
          {mutedListening ? 'Microfone silenciado' : PHASE_LABEL[state.phase]}
        </span>
        {state.phase === 'listening' && !state.muted ? <LevelMeter controller={controller} /> : null}
        <select
          className="atlas-voice-talk-voice"
          aria-label="Voz da IA"
          title="Voz da IA. O texto da resposta é enviado à Microsoft para virar fala."
          value={voice}
          onChange={(e) => {
            const next = e.target.value as SpeechVoiceId
            setVoice(next)
            setSpeechVoice(next)
          }}
        >
          {SPEECH_VOICES.map((v) => (
            <option key={v.id} value={v.id}>
              {v.name}
            </option>
          ))}
        </select>
      </div>
      {state.heard ? (
        <p className="atlas-voice-talk-heard" title={state.heard}>
          Você disse: {state.heard}
        </p>
      ) : null}
      {state.error ? (
        <p role="alert" className="atlas-voice-talk-error">
          {state.error}
        </p>
      ) : hint ? (
        <p className="atlas-voice-talk-hint">{hint}</p>
      ) : null}
      <div className="atlas-voice-talk-actions">
        {state.phase === 'speaking' ? (
          <button
            type="button"
            className="atlas-voice-action-send"
            data-testid="voice-conversation-interrupt"
            onClick={controller.interrupt}
          >
            <Hand size={14} aria-hidden="true" />
            <span>Interromper</span>
          </button>
        ) : null}
        {state.phase === 'error' ? (
          <button
            type="button"
            className="atlas-voice-action-send"
            data-testid="voice-conversation-retry"
            onClick={() => void controller.retry()}
          >
            <RotateCcw size={14} aria-hidden="true" />
            <span>Tentar de novo</span>
          </button>
        ) : (
          <button
            type="button"
            className="atlas-voice-action-stop"
            data-testid="voice-conversation-mute"
            onClick={() => controller.setMuted(!state.muted)}
          >
            {state.muted ? <Mic size={14} aria-hidden="true" /> : <MicOff size={14} aria-hidden="true" />}
            <span>{state.muted ? 'Ativar microfone' : 'Silenciar'}</span>
          </button>
        )}
        <button
          ref={endRef}
          type="button"
          className="atlas-voice-action-stop"
          title="Encerrar conversa por voz (Esc)"
          data-testid="voice-conversation-end"
          onClick={controller.stop}
        >
          <PhoneOff size={14} aria-hidden="true" />
          <span>Encerrar</span>
        </button>
      </div>
    </div>
  )
}
