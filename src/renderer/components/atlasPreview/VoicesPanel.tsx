import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, Pause, Play, Scissors } from 'lucide-react'
import { splitVoiceTurn, voiceLabel, type PreviewTurnVoice, type PreviewVoiceTurn } from '../../../shared/atlasPreview/voices'
import { Button } from './controls'
import { buttonNames } from './voicesView'
import type { PreviewVoicesState } from './usePreviewVoices'

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

interface VoicesPanelProps {
  state: PreviewVoicesState
  /** Nulo no cantor solo: a lista serve para achar onde a plateia canta. */
  secondaryChannelId: string | null
  audience: boolean
  primary: string
  secondary: string
  masterUrl: string
  /** Produção iniciada: a lista vira registro. */
  readOnly?: boolean
  disabled?: boolean
}

/** Lista de versos: ouvir, corrigir e confirmar quem canta. */
export function VoicesPanel({ state, secondaryChannelId, audience, primary, secondary, masterUrl, readOnly = false, disabled = false }: VoicesPanelProps) {
  const { voices, busy, error } = state
  const audio = useRef<HTMLAudioElement>(null)
  const stopAt = useRef(Infinity)
  const [playing, setPlaying] = useState<string | null>(null)
  const [time, setTime] = useState(0)
  const [open, setOpen] = useState(false)
  const names = { primary, secondary }, short = buttonNames(primary, secondary)
  const locked = disabled || busy
  const solo = secondaryChannelId === null
  const choices: PreviewTurnVoice[] = [...(solo ? ['primary' as const] : ['primary' as const, 'secondary' as const, 'both' as const]), ...(audience ? ['crowd' as const] : [])]
  const everyone = solo ? 'Só o cantor na música toda' : 'Os dois juntos na música toda'

  // O aviso do navegador chega de 4 em 4 por segundo; a cada quadro o trecho para no ponto certo.
  useEffect(() => {
    if (!playing) return
    let frame = 0
    const follow = () => {
      const el = audio.current
      if (el) {
        setTime(el.currentTime)
        if (el.currentTime >= stopAt.current) { el.pause(); setPlaying(null); return }
      }
      frame = requestAnimationFrame(follow)
    }
    frame = requestAnimationFrame(follow)
    return () => cancelAnimationFrame(frame)
  }, [playing])

  if (!voices) return null
  const current = voices.secondaryChannelId === secondaryChannelId
  const status = current ? voices.status : 'idle'
  const turns = current ? voices.turns : []
  const doubts = turns.filter((t) => t.doubt).length
  if (readOnly && !turns.length) return null

  const toggle = (turn: PreviewVoiceTurn) => {
    const el = audio.current
    if (!el) return
    if (playing === turn.id) { el.pause(); setPlaying(null); return }
    // Pausado no meio do trecho: continua de onde parou.
    if (el.currentTime < turn.start || el.currentTime >= turn.end - 0.05) el.currentTime = turn.start
    stopAt.current = turn.end
    setPlaying(turn.id)
    void el.play().catch(() => setPlaying(null))
  }
  const joinCrowd = (id: string) => state.save(turns.map((t) => (t.id === id ? { ...t, withCrowd: !t.withCrowd, doubt: null } : t)), false)
  const choose = (id: string, voice: PreviewTurnVoice) => state.save(turns.map((t) => (t.id === id ? { ...t, voice, ...(voice === 'crowd' ? { withCrowd: false } : {}), doubt: null } : t)), false)
  const split = (turn: PreviewVoiceTurn) => {
    audio.current?.pause()
    setPlaying(null)
    state.save(splitVoiceTurn(turns, turn.id, Math.round(time * 100) / 100), false)
  }
  const canSplit = (turn: PreviewVoiceTurn) => splitVoiceTurn(turns, turn.id, time).length > turns.length
  const showList = turns.length > 0 && status !== 'listening' && (status === 'review' || open)
  const listen = <Button secondary={turns.length > 0} disabled={locked} onClick={() => state.listen(secondaryChannelId)}>{turns.length ? 'Ouvir de novo' : status === 'failed' ? 'Tentar de novo' : 'Ouvir a música'}</Button>
  const manual = <Button secondary disabled={locked} onClick={() => state.manual(secondaryChannelId)}>{busy ? 'Aguarde…' : 'Marcar à mão'}</Button>
  const together = <Button secondary disabled={locked} onClick={() => state.together(secondaryChannelId)}>{everyone}</Button>

  return (
    <section className="ap-voices" aria-labelledby="ap-voices-title">
      <audio ref={audio} src={masterUrl} preload="metadata" onEnded={() => setPlaying(null)} />
      <div className="ap-voices-head">
        <h2 id="ap-voices-title">Quem canta</h2>
        {status === 'review' && <p>{doubts ? `${doubts} ${doubts === 1 ? 'trecho para conferir' : 'trechos para conferir'}.` : 'Ouça alguns trechos e confirme.'}</p>}
        {(status === 'confirmed' || readOnly) && <p><Check size={14} aria-hidden="true" /> {turns.length ? 'Confirmado.' : solo ? 'O cantor canta a música toda.' : 'Os dois cantam juntos na música toda.'}</p>}
        {(status === 'confirmed' || readOnly) && turns.length > 0 && <button type="button" className="ap-link" aria-expanded={open} onClick={() => setOpen((v) => !v)}>{open ? 'Esconder a lista' : 'Ver a lista'}</button>}
      </div>
      {(error || (current && voices.error)) && <div role="alert" className="ap-error">{error || voices.error}</div>}

      {status === 'listening' && <div className="ap-notice-line ap-status-work" role="status">
        <p><Loader2 size={14} className="ap-spin" /> <strong>Ouvindo a música para descobrir quem canta.</strong> Costuma levar alguns minutos; pode sair desta tela.</p>
        <Button secondary disabled={busy} onClick={state.cancel}>Cancelar</Button>
      </div>}

      {!readOnly && (status === 'idle' || status === 'failed') && <>
        <p className="ap-hint">{solo ? 'O Antigravity ouve a música e marca onde só a plateia canta. Nesses trechos o vídeo mostra o público cantando. O áudio é enviado ao Google.' : 'O Antigravity ouve a música e marca quem canta cada verso. O áudio é enviado ao Google.'}</p>
        <div className="ap-stage-toolbar">{listen}{manual}{together}</div>
      </>}

      {showList && status === 'review' && !readOnly && !solo && voices.source === 'antigravity' && !voices.pitchChecked && <p className="ap-hint">O Atlas não conseguiu conferir pela voz. Ouça os trechos antes de confirmar.</p>}
      {showList && <ol className="ap-voices-list">
        {turns.map((turn) => {
          const here = time >= turn.start && time < turn.end
          return <li key={turn.id} className={here && time > 0 ? 'ap-voice-now' : undefined}>
            <button type="button" className="ap-voice-play" aria-label={`${playing === turn.id ? 'Pausar' : 'Ouvir'} de ${clock(turn.start)} a ${clock(turn.end)}`} onClick={() => toggle(turn)}>
              {playing === turn.id ? <Pause size={14} /> : <Play size={14} />}<span>{clock(turn.start)}</span>
            </button>
            <div className="ap-voice-text">
              <p>{turn.text || (turn.spoken ? 'Fala' : 'Trecho sem letra')}</p>
              {turn.doubt && <p className="ap-voice-doubt"><strong>Conferir.</strong> {turn.doubt}</p>}
              {!readOnly && here && canSplit(turn) && <button type="button" className="ap-link" disabled={locked} onClick={() => split(turn)}><Scissors size={13} /> Dividir aqui, em {clock(time)}</button>}
            </div>
            {readOnly ? <span className="ap-voice-who">{voiceLabel(turn.voice, short)}{turn.withCrowd ? ' e plateia' : ''}</span>
              : <div className="ap-voice-pick" role="group" aria-label={`Quem canta em ${clock(turn.start)}`}>
                {choices.map((voice) => <button key={voice} type="button" aria-pressed={turn.voice === voice} title={voiceLabel(voice, names)} disabled={locked} onClick={() => choose(turn.id, voice)}>{voiceLabel(voice, short)}</button>)}
                {audience && turn.voice !== 'crowd' && <button type="button" aria-pressed={!!turn.withCrowd} title="A plateia canta junto neste trecho" disabled={locked} onClick={() => joinCrowd(turn.id)}>+ Plateia</button>}
              </div>}
          </li>
        })}
      </ol>}

      {!readOnly && status === 'review' && <div className="ap-stage-toolbar">
        <Button disabled={locked} onClick={() => state.save(turns, true)}><Check size={15} /> Está certo</Button>{together}{listen}
      </div>}
      {!readOnly && status === 'confirmed' && !turns.length && <div className="ap-stage-toolbar">{listen}{manual}</div>}
    </section>
  )
}
