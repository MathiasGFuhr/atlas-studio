import { useState } from 'react'
import { ArrowDown, ArrowUp, X } from 'lucide-react'
import { songTime } from '../musicInbox/SongPreview'
import { moveSong } from './showCreator'

interface SetListItem { id: string; name: string; duration: number }

const iconCls =
  'inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-35 disabled:hover:bg-transparent'

/** Repertório na ordem do show, com o começo de cada música. Tudo funciona pelo teclado. */
export function SetList({ songs, disabled, onOrder, onRemove }: { songs: readonly SetListItem[]; disabled: boolean; onOrder: (ids: string[]) => void; onRemove?: (id: string) => void }) {
  const [moved, setMoved] = useState('')
  let start = 0
  function move(from: number, to: number) {
    onOrder(moveSong(songs.map((s) => s.id), from, to))
    setMoved(`${songs[from]!.name} agora é a ${to + 1}ª música.`)
  }
  return (
    <>
      <ol className="divide-y divide-border-soft">
        {songs.map((song, i) => {
          const at = start
          start += song.duration
          return (
            <li key={song.id} className="flex items-center gap-3 py-2">
              <span className="w-10 shrink-0 text-right text-xs text-muted tabular-nums" title="Quando começa no show">{songTime(at)}</span>
              <span className="min-w-0 flex-1 truncate text-sm font-medium text-text" title={song.name}>{song.name}</span>
              <span className="shrink-0 text-xs text-muted tabular-nums">{songTime(song.duration)}</span>
              <span className="flex shrink-0">
                <button type="button" className={iconCls} disabled={disabled || i === 0} aria-label={`Subir ${song.name}`} onClick={() => move(i, i - 1)}><ArrowUp className="h-4 w-4" aria-hidden="true" /></button>
                <button type="button" className={iconCls} disabled={disabled || i === songs.length - 1} aria-label={`Descer ${song.name}`} onClick={() => move(i, i + 1)}><ArrowDown className="h-4 w-4" aria-hidden="true" /></button>
                {onRemove && <button type="button" className={iconCls} disabled={disabled} aria-label={`Tirar ${song.name} do show`} onClick={() => onRemove(song.id)}><X className="h-4 w-4" aria-hidden="true" /></button>}
              </span>
            </li>
          )
        })}
      </ol>
      <p role="status" className="sr-only">{moved}</p>
    </>
  )
}
