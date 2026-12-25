import { useSyncExternalStore } from 'react'
import { Captions, Pause, Play } from 'lucide-react'
import { displayImage, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { PlaybackStore } from '../../lib/editor/playbackStore'
import { Button } from './controls'

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

export function PlayerBar({ store, duration, captions, onCaptions }: { store: PlaybackStore; duration: number; captions: boolean | null; onCaptions: () => void }) {
  const time = useSyncExternalStore(store.subscribe, store.getTime, store.getTime)
  const playing = useSyncExternalStore(store.subscribe, store.isPlaying, store.isPlaying)
  return (
    <div className="ap-playbar">
      <button type="button" className="ap-play" aria-label={playing ? 'Pausar o clipe' : 'Tocar o clipe'} onClick={() => store.toggle()}>{playing ? <Pause size={18} /> : <Play size={18} />}</button>
      <span className="ap-time">{clock(time)} / {clock(duration)}</span>
      <input type="range" aria-label="Posição na música" aria-valuetext={clock(time)} min={0} max={duration} step={0.1} value={Math.min(time, duration)} onChange={(e) => store.seek(Number(e.target.value))} />
      {captions !== null && <Button secondary aria-pressed={captions} onClick={onCaptions}><Captions size={14} /> {captions ? 'Esconder letra' : 'Mostrar letra'}</Button>}
    </div>
  )
}

/** Sem isto, um trecho vazio aparece como tela preta e parece defeito. */
export function GapOverlay({ scenes, store }: { scenes: readonly PreviewScene[]; store: PlaybackStore }) {
  const inGap = () => !scenes.some((s) => s.start <= store.getTime() && store.getTime() < s.end && displayImage(s))
  return useSyncExternalStore(store.subscribe, inGap, inGap) ? <div className="ap-player-gap">Trecho ainda sem imagem</div> : null
}
