import { useCallback, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Trash2 } from 'lucide-react'
import type { MusicInboxItem, MusicInboxSnapshot } from '@shared/musicInbox'
import type { ProjectRemovalItem } from '@shared/types'
import { Button } from '../Button'
import { Card } from '../Card'
import { ClipChoice } from '../ClipChoice'
import { useToast } from '../Toast'
import { useConfirm } from '../../hooks/useConfirm'
import { useSongPlayer } from '../../hooks/useSongPlayer'
import { getAtlasApi } from '../../lib/api'
import { projectPath } from '../../lib/environments'
import { SongPreview } from './SongPreview'

/** Músicas da pasta "A fazer" do cantor que ainda não viraram clipe. */
export function NewSongs({ items, canMakeClip, onChange }: { items: MusicInboxItem[]; canMakeClip: boolean; onChange: (next: MusicInboxSnapshot) => void }) {
  const { push, pushError } = useToast()
  const { ask, dialog } = useConfirm()
  const player = useSongPlayer(useCallback((failure: unknown) => pushError(failure, 'Não foi possível tocar a música.'), [pushError]))
  const [busy, setBusy] = useState(false)

  async function run(action: () => Promise<void>, fallback: string) {
    if (busy) return
    setBusy(true)
    try {
      await action()
    } catch (failure) {
      pushError(failure, fallback)
    } finally {
      setBusy(false)
    }
  }

  function markDone(item: MusicInboxItem) {
    ask({
      title: 'Marcar como pronto',
      message: `“${item.name}” vai para Prontos, o projeto e o arquivo.`,
      confirmLabel: 'Marcar como pronto',
      onConfirm: () =>
        void run(async () => {
          if (player.trackId === item.trackId) player.stop()
          onChange(await getAtlasApi().musicInbox.markDone(item.id))
          push(`${item.name} está em Prontos.`, 'success')
        }, 'Não foi possível concluir o projeto.'),
    })
  }

  async function dismiss(item: MusicInboxItem) {
    let details: ProjectRemovalItem[]
    try {
      details = await getAtlasApi().projects.removalItems(item.projectId)
    } catch (failure) {
      pushError(failure, 'Não foi possível conferir o que sai junto com o projeto.')
      return
    }
    ask({
      title: 'Tirar da lista',
      details,
      message: `O projeto de “${item.name}” e tudo o que foi feito a partir dele saem do Atlas. O arquivo continua na pasta e não é importado de novo.`,
      confirmLabel: 'Excluir projeto',
      tone: 'danger',
      onConfirm: () =>
        void run(async () => {
          if (player.trackId === item.trackId) player.stop()
          onChange(await getAtlasApi().musicInbox.dismiss(item.id))
        }, 'Não foi possível tirar da lista.'),
    })
  }

  return (
    <Card className="mb-6">
      <ul className="divide-y divide-border-soft" aria-label="Músicas novas">
        {items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
            <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-3">
              <SongPreview player={player} trackId={item.trackId} name={item.name} duration={item.duration} />
            </div>
            {item.fileMissing && <p className="text-xs text-caution">O arquivo saiu da pasta</p>}
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {canMakeClip && <ClipChoice project={{ id: item.projectId, channelId: item.channelId }} />}
              <Link to={projectPath('music', item.projectId)} className="px-2 text-sm font-medium text-muted underline-offset-4 hover:text-text hover:underline">Abrir projeto</Link>
              <Button variant="ghost" disabled={busy} icon={<Check className="h-4 w-4" />} onClick={() => markDone(item)}>Pronto</Button>
              <Button variant="ghost" disabled={busy} icon={<Trash2 className="h-4 w-4" />} aria-label={`Tirar ${item.name} da lista`} title="Tirar da lista" onClick={() => void dismiss(item)} />
            </div>
          </li>
        ))}
      </ul>
      {dialog}
    </Card>
  )
}
