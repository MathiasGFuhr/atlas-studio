import { useEffect, useRef, useState } from 'react'
import { Mic, Pause, Play, X } from 'lucide-react'
import {
  formatVoiceDuration,
  voiceAudioToMediaUrl,
  type VoiceAudioMeta,
} from '@shared/voice/voiceInput'
import './voiceComposer.css'

export function VoiceAudioPlayer({
  audio,
  variant = 'bubble',
  label = 'Áudio',
  onRemove,
  disabled = false,
}: {
  audio: VoiceAudioMeta
  variant?: 'bubble' | 'draft'
  label?: string
  onRemove?: () => void
  disabled?: boolean
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const [playing, setPlaying] = useState(false)
  const [currentSec, setCurrentSec] = useState(0)
  const [durationSec, setDurationSec] = useState(audio.durationSec || 0)
  const [loadFailed, setLoadFailed] = useState(false)

  const src = voiceAudioToMediaUrl(audio.path)

  useEffect(() => {
    setPlaying(false)
    setCurrentSec(0)
    setDurationSec(audio.durationSec || 0)
    setLoadFailed(false)
  }, [audio.path, audio.durationSec])

  function togglePlay() {
    const el = audioRef.current
    if (!el || loadFailed) return
    if (playing) {
      el.pause()
      setPlaying(false)
      return
    }
    void el
      .play()
      .then(() => setPlaying(true))
      .catch(() => {
        setPlaying(false)
        setLoadFailed(true)
      })
  }

  function handleSeek(event: React.MouseEvent<HTMLDivElement>) {
    const el = audioRef.current
    if (!el || loadFailed || durationSec <= 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    if (rect.width <= 0) return
    const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    el.currentTime = ratio * durationSec
    setCurrentSec(el.currentTime)
  }

  const effectiveDuration = durationSec > 0 ? durationSec : audio.durationSec || 0
  const progressPct =
    effectiveDuration > 0 ? Math.max(0, Math.min(100, (currentSec / effectiveDuration) * 100)) : 0

  return (
    <div
      className={`atlas-voice-player ${variant === 'bubble' ? 'atlas-voice-player--bubble' : ''}`}
      data-testid={variant === 'draft' ? 'voice-draft-player' : 'voice-message-player'}
    >
      <audio
        ref={audioRef}
        preload="metadata"
        src={src}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration
          if (Number.isFinite(d) && d > 0) setDurationSec(d)
        }}
        onTimeUpdate={(e) => setCurrentSec(e.currentTarget.currentTime)}
        onEnded={() => {
          setPlaying(false)
          setCurrentSec(0)
        }}
        onPause={() => setPlaying(false)}
        onError={() => {
          setPlaying(false)
          setLoadFailed(true)
        }}
      />
      <button
        type="button"
        className="atlas-voice-player-toggle"
        disabled={loadFailed}
        aria-label={playing ? 'Pausar áudio' : 'Ouvir áudio'}
        title={loadFailed ? 'Arquivo de áudio indisponível' : playing ? 'Pausar' : 'Ouvir áudio'}
        onClick={togglePlay}
      >
        {playing ? <Pause size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
      </button>
      <div className="atlas-voice-player-body">
        <div className="atlas-voice-player-meta">
          <span className="atlas-voice-player-label">
            <Mic size={11} aria-hidden="true" />
            <span>{loadFailed ? `${label} (indisponível)` : label}</span>
          </span>
          <span className="atlas-voice-player-time">
            {playing && currentSec > 0
              ? `${formatVoiceDuration(currentSec)} / ${formatVoiceDuration(effectiveDuration)}`
              : formatVoiceDuration(effectiveDuration)}
          </span>
        </div>
        <div
          className="atlas-voice-player-track"
          role="slider"
          aria-label="Posição do áudio"
          aria-valuemin={0}
          aria-valuemax={Math.round(effectiveDuration)}
          aria-valuenow={Math.round(currentSec)}
          tabIndex={loadFailed ? -1 : 0}
          onClick={handleSeek}
          onKeyDown={(e) => {
            const el = audioRef.current
            if (!el || loadFailed || effectiveDuration <= 0) return
            if (e.key === 'ArrowRight') {
              el.currentTime = Math.min(effectiveDuration, el.currentTime + 2)
              setCurrentSec(el.currentTime)
            } else if (e.key === 'ArrowLeft') {
              el.currentTime = Math.max(0, el.currentTime - 2)
              setCurrentSec(el.currentTime)
            }
          }}
        >
          <div className="atlas-voice-player-fill" style={{ width: `${progressPct}%` }} />
        </div>
      </div>
      {onRemove ? (
        <button
          type="button"
          className="atlas-voice-player-remove"
          disabled={disabled}
          aria-label="Remover áudio gravado"
          title="Remover áudio gravado"
          onClick={onRemove}
        >
          <X size={13} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}
