import { useCallback, useState } from 'react'
import { Plus, Upload } from 'lucide-react'
import type { Channel } from '@shared/types'
import type { PreviewCatalogSource } from '@shared/atlasPreview/contracts'
import { SHOW_MAX_SONGS } from '@shared/atlasPreview/show'
import { useSongPlayer } from '../../hooks/useSongPlayer'
import { Button } from '../Button'
import { SongPreview, songTime } from '../musicInbox/SongPreview'
import { SetList } from './SetList'
import { showCreatorProblem, songsOfSinger, type SetListSong } from './showCreator'

export interface ShowCreatorPanelProps {
  sources: PreviewCatalogSource[]
  channels: Channel[]
  initialSingerId: string
  busy: boolean
  /** Abre a escolha de arquivo; `null` quando a pessoa desiste. */
  onImport: (channelId: string) => Promise<SetListSong | null>
  onCreate: (input: { name: string; songs: { projectId: string; trackId: string }[]; secondaryChannelId: string | null }) => void
}

const fieldCls =
  'min-h-10 w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-sm text-text placeholder:text-muted-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

/** De 2 a 4 músicas do mesmo cantor, em um vídeo só. */
export function ShowCreatorPanel({ sources, channels, initialSingerId, busy, onImport, onCreate }: ShowCreatorPanelProps) {
  const [singerId, setSingerId] = useState(initialSingerId)
  const [secondId, setSecondId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [songs, setSongs] = useState<SetListSong[]>([])
  const [playFailed, setPlayFailed] = useState(false)
  const player = useSongPlayer(useCallback(() => setPlayFailed(true), []))
  const available = songsOfSinger(sources, singerId, songs.map((s) => s.trackId))
  const singer = channels.find((c) => c.id === singerId)
  const full = songs.length >= SHOW_MAX_SONGS
  const problem = showCreatorProblem({ singerId, secondId, songs })
  const total = songs.reduce((sum, s) => sum + s.duration, 0)

  function chooseSinger(id: string) {
    player.stop()
    setSingerId(id)
    setSongs([])
    if (secondId === id) setSecondId('')
  }
  function add(song: SetListSong) {
    // A lista muda de lugar: a música que tocava ficaria sem botão de pausa.
    if (player.trackId === song.trackId) player.stop()
    setSongs((all) => (all.length >= SHOW_MAX_SONGS || all.some((s) => s.trackId === song.trackId) ? all : [...all, song]))
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 items-end gap-3 md:grid-cols-2">
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="text-xs font-medium text-muted">Quem canta</span>
          <select value={singerId} disabled={busy} onChange={(e) => chooseSinger(e.target.value)} className={fieldCls}>
            <option value="">Escolher cantor</option>
            {channels.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        {secondId === null ? (
          <div><Button type="button" variant="secondary" disabled={busy} icon={<Plus className="h-4 w-4" />} onClick={() => setSecondId('')}>Adicionar cantor</Button></div>
        ) : (
          <div className="flex min-w-0 items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="text-xs font-medium text-muted">Segundo cantor, em todas as músicas</span>
              <select value={secondId} disabled={busy} onChange={(e) => setSecondId(e.target.value)} className={fieldCls}>
                <option value="">Escolher cantor</option>
                {channels.filter((c) => c.id !== singerId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            <Button type="button" variant="ghost" disabled={busy} aria-label="Remover segundo cantor" onClick={() => setSecondId(null)}>Remover</Button>
          </div>
        )}
        <label className="flex min-w-0 flex-col gap-1.5 md:col-span-2">
          <span className="text-xs font-medium text-muted">Nome do show (opcional)</span>
          <input value={name} maxLength={120} disabled={busy} placeholder={singer ? `Show · ${singer.name}` : 'Ex.: Ao vivo na praça'} onChange={(e) => setName(e.target.value)} className={fieldCls} />
        </label>
      </div>

      {singerId && (
        <div className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-2">
          <section aria-labelledby="show-repertorio">
            <div className="flex min-h-9 items-center justify-between gap-3">
              <h3 id="show-repertorio" className="text-sm font-semibold text-text">Repertório</h3>
              {songs.length > 0 && <p className="text-xs text-muted tabular-nums">{songTime(total)} de show</p>}
            </div>
            {songs.length ? (
              <SetList songs={songs.map((s) => ({ ...s, id: s.trackId }))} disabled={busy} onOrder={(ids) => setSongs((all) => ids.flatMap((id) => all.find((s) => s.trackId === id) ?? []))} onRemove={(id) => setSongs((all) => all.filter((s) => s.trackId !== id))} />
            ) : (
              <p className="mt-2 max-w-[52ch] text-sm leading-relaxed text-muted">Escolha de 2 a {SHOW_MAX_SONGS} músicas. A primeira que entrar define o palco, a roupa e a banda, mesmo se você mudar a ordem depois.</p>
            )}
          </section>
          <section aria-labelledby="show-musicas">
            <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
              <h3 id="show-musicas" className="text-sm font-semibold text-text">{full ? `Limite de ${SHOW_MAX_SONGS} músicas` : 'Adicionar música'}</h3>
              <Button type="button" variant="secondary" disabled={busy || full} icon={<Upload className="h-4 w-4" />} onClick={() => void onImport(singerId).then((song) => { if (song) add(song) })}>Importar música</Button>
            </div>
            {playFailed && <p role="alert" className="mt-2 text-xs text-danger">Não foi possível tocar a música.</p>}
            {available.length ? (
              <ul className="mt-1 max-h-72 divide-y divide-border-soft overflow-y-auto pr-1">
                {available.map((song) => (
                  <li key={song.trackId} className="flex items-center gap-3 py-2">
                    <SongPreview player={player} trackId={song.trackId} name={song.name} duration={song.duration} />
                    <Button type="button" variant="secondary" disabled={busy || full} aria-label={`Adicionar ${song.name}`} onClick={() => add(song)}>Adicionar</Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-muted">{songs.length ? 'Não há outra música deste cantor no Atlas.' : 'Este cantor ainda não tem música no Atlas.'} Importe do computador.</p>
            )}
          </section>
        </div>
      )}

      {secondId !== null && <p className="max-w-[70ch] text-xs text-muted">O Antigravity vai ouvir as músicas para descobrir quem canta cada verso. O áudio é enviado ao Google.</p>}

      <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
        {problem && <p id="show-falta" className="text-sm text-muted">{problem}</p>}
        <Button type="button" disabled={busy || problem !== null} aria-describedby={problem ? 'show-falta' : undefined} icon={<Plus className="h-4 w-4" />} onClick={() => { player.stop(); onCreate({ name, secondaryChannelId: secondId, songs: songs.map(({ projectId, trackId }) => ({ projectId, trackId })) }) }}>
          {busy ? 'Aguarde…' : 'Criar show'}
        </Button>
      </div>
    </div>
  )
}
