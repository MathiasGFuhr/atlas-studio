import { useEffect } from 'react'
import { Check, Loader2, Mic, SendHorizontal, X } from 'lucide-react'
import { formatVoiceDuration } from '@shared/voice/voiceInput'
import type { VoiceRecorderStatus } from '../../hooks/useVoiceRecorder'
import './voiceComposer.css'

export function VoiceRecordButton({
  disabled = false,
  size = 'icon',
  label,
  title = 'Gravar mensagem de áudio',
  onClick,
}: {
  disabled?: boolean
  size?: 'icon' | 'lg' | 'labeled'
  label?: string
  title?: string
  onClick: () => void
}) {
  const cls =
    size === 'lg'
      ? 'atlas-voice-btn atlas-voice-btn--lg'
      : size === 'labeled'
        ? 'atlas-voice-btn'
        : 'atlas-voice-btn atlas-voice-btn--icon-only'

  return (
    <button
      type="button"
      className={cls}
      disabled={disabled}
      aria-label={title}
      title={title}
      data-testid="voice-record-btn"
      onClick={onClick}
    >
      <Mic size={size === 'lg' ? 17 : 15} aria-hidden="true" />
      {size === 'labeled' ? <span>{label ?? 'Áudio'}</span> : null}
    </button>
  )
}

export function VoiceRecordingBar({
  status,
  elapsedSec,
  levels,
  compact = false,
  canSendDirect = true,
  onCancel,
  onStopToEdit,
  onSendDirect,
}: {
  status: VoiceRecorderStatus
  elapsedSec: number
  levels: number[]
  compact?: boolean
  canSendDirect?: boolean
  onCancel: () => void
  onStopToEdit: () => void
  onSendDirect?: () => void
}) {
  useEffect(() => {
    if (status !== 'recording' && status !== 'requesting') return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        // Na captura: o mesmo Esc não pode fechar também o painel do chat.
        event.preventDefault()
        event.stopPropagation()
        onCancel()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [status, onCancel])

  if (status === 'idle') return null

  return (
    <div
      className={`atlas-voice-bar ${status === 'recording' ? 'atlas-voice-bar--recording' : ''}`}
      role="status"
      aria-live="polite"
      data-testid="voice-recording-bar"
    >
      <div className="atlas-voice-bar-lead">
        {status === 'requesting' ? (
          <>
            <Loader2 size={14} className="atlas-voice-spin" aria-hidden="true" />
            <span className="atlas-voice-status-text">Abrindo microfone…</span>
          </>
        ) : status === 'transcribing' ? (
          <>
            <Loader2 size={14} className="atlas-voice-spin" aria-hidden="true" />
            <span className="atlas-voice-status-text">Transcrevendo áudio…</span>
          </>
        ) : (
          <>
            <span className="atlas-voice-dot" aria-hidden="true" />
            <span className="atlas-voice-meter" aria-hidden="true">
              {levels.map((lvl, idx) => (
                <span
                  key={idx}
                  className="atlas-voice-meter-bar"
                  style={{ height: `${Math.max(3, Math.round(lvl * 18))}px` }}
                />
              ))}
            </span>
            <span className="atlas-voice-timer">{formatVoiceDuration(elapsedSec)}</span>
          </>
        )}
      </div>

      {status === 'requesting' ? (
        <div className="atlas-voice-actions">
          <button
            type="button"
            className="atlas-voice-action-cancel"
            aria-label="Cancelar"
            onClick={onCancel}
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>
      ) : status === 'recording' ? (
        <div className="atlas-voice-actions">
          <button
            type="button"
            className="atlas-voice-action-cancel"
            aria-label="Cancelar gravação"
            title="Cancelar gravação (Esc)"
            data-testid="voice-cancel-btn"
            onClick={onCancel}
          >
            <X size={14} aria-hidden="true" />
          </button>
          <button
            type="button"
            className="atlas-voice-action-stop"
            aria-label="Parar e transcrever para editar"
            title="Parar e colocar no texto para revisar ou complementar"
            data-testid="voice-transcribe-btn"
            onClick={onStopToEdit}
          >
            <Check size={14} aria-hidden="true" />
            {!compact ? <span>Transcrever</span> : null}
          </button>
          {onSendDirect && canSendDirect ? (
            <button
              type="button"
              className="atlas-voice-action-send"
              aria-label="Enviar áudio agora"
              title="Transcrever e enviar agora"
              data-testid="voice-send-direct-btn"
              onClick={onSendDirect}
            >
              <SendHorizontal size={14} aria-hidden="true" />
              {!compact ? <span>Enviar</span> : null}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

export function VoiceErrorNotice({
  message,
  onDismiss,
}: {
  message: string | null
  onDismiss: () => void
}) {
  if (!message) return null
  return (
    <div role="alert" className="atlas-voice-error" data-testid="voice-error-notice">
      <span>{message}</span>
      <button
        type="button"
        className="atlas-voice-error-close"
        aria-label="Fechar aviso de áudio"
        onClick={onDismiss}
      >
        <X size={13} aria-hidden="true" />
      </button>
    </div>
  )
}
