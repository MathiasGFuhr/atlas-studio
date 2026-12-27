import { Pause, Play } from 'lucide-react'
import type { SongPlayer } from '../../hooks/useSongPlayer'

export function songTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds))
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`
}

/** Botão de ouvir e, na música que está tocando, a barra para avançar. */
export function SongPreview({ player, trackId, name, duration }: { player: SongPlayer; trackId: string; name: string; duration: number }) {
  const active = player.trackId === trackId
  const playing = active && player.playing
  return (
    <>
      <button
        type="button"
        onClick={() => void player.toggle(trackId)}
        aria-label={`${playing ? 'Pausar' : 'Ouvir'} ${name}`}
        className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
      >
        {playing ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
      </button>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-text" title={name}>{name}</p>
        {active ? (
          <div className="flex items-center gap-2 text-xs text-muted tabular-nums">
            <span>{songTime(player.time)}</span>
            <input
              type="range"
              min={0}
              max={Math.max(1, duration)}
              step={1}
              value={Math.min(player.time, Math.max(1, duration))}
              onChange={(event) => player.seek(Number(event.target.value))}
              aria-label={`Posição em ${name}`}
              className="h-1 min-w-0 flex-1 accent-[var(--color-accent)]"
            />
            <span>{songTime(duration)}</span>
          </div>
        ) : (
          <p className="text-xs text-muted tabular-nums">{songTime(duration)}</p>
        )}
      </div>
    </>
  )
}
