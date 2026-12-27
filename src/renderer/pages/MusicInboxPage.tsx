import { useCallback, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Check, Clapperboard, FolderOpen, Music2, Trash2 } from 'lucide-react'
import type { MusicInboxFolder, MusicInboxItem } from '@shared/musicInbox'
import { PageShell } from '../components/PageShell'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { useToast } from '../components/Toast'
import { useConfirm } from '../hooks/useConfirm'
import { useMusicInbox } from '../hooks/useMusicInbox'
import { useSongPlayer } from '../hooks/useSongPlayer'
import { CatalogViewSwitch } from '../components/musicInbox/CatalogViewSwitch'
import { SongPreview } from '../components/musicInbox/SongPreview'
import { getAtlasApi } from '../lib/api'
import { projectPath } from '../lib/environments'
import { previewCatalogGroupKey } from '../lib/atlasPreviewCatalogGroups'
import '../styles/projectCatalog.css'

type Group = MusicInboxFolder & { items: MusicInboxItem[] }

/** Músicas da pasta "A fazer" de cada cantor, esperando virar clipe. */
export function MusicInboxPage() {
  const navigate = useNavigate()
  const { push, pushError } = useToast()
  const { ask, dialog } = useConfirm()
  const { snapshot, loading, error, reload, apply } = useMusicInbox()
  const player = useSongPlayer(useCallback((failure: unknown) => pushError(failure, 'Não foi possível tocar a música.'), [pushError]))
  const [busy, setBusy] = useState(false)

  const pending = useMemo(() => snapshot.items.filter((item) => item.status === 'todo'), [snapshot.items])
  const groups = useMemo<Group[]>(() => {
    const byChannel = new Map<string, Group>(snapshot.folders.map((folder) => [folder.channelId, { ...folder, items: [] }]))
    for (const item of pending) {
      const group = byChannel.get(item.channelId) ?? { channelId: item.channelId, channelName: item.channelName, inboxPath: null, items: [] }
      group.items.push(item)
      byChannel.set(item.channelId, group)
    }
    // Quem tem música esperando vem primeiro.
    return [...byChannel.values()].sort((a, b) => b.items.length - a.items.length || a.channelName.localeCompare(b.channelName, 'pt-BR'))
  }, [snapshot.folders, pending])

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
      message: `“${item.name}” sobe para Projetos e o arquivo vai para a pasta Prontos.`,
      confirmLabel: 'Marcar como pronto',
      onConfirm: () =>
        void run(async () => {
          if (player.trackId === item.trackId) player.stop()
          apply(await getAtlasApi().musicInbox.markDone(item.id))
          push(`${item.name} está em Projetos.`, 'success')
        }, 'Não foi possível concluir o projeto.'),
    })
  }

  function dismiss(item: MusicInboxItem) {
    ask({
      title: 'Tirar da lista',
      message: `O projeto de “${item.name}” é excluído do Atlas. O arquivo continua na pasta e não é importado de novo.`,
      confirmLabel: 'Excluir projeto',
      tone: 'danger',
      onConfirm: () =>
        void run(async () => {
          if (player.trackId === item.trackId) player.stop()
          apply(await getAtlasApi().musicInbox.dismiss(item.id))
        }, 'Não foi possível tirar da lista.'),
    })
  }

  function openFolder(channelId: string) {
    void run(async () => {
      if (!(await getAtlasApi().musicInbox.openFolder(channelId))) push('Não foi possível abrir a pasta.', 'error')
    }, 'Não foi possível abrir a pasta.')
  }

  return (
    <PageShell>
      <div className="artist-catalog-workspace">
        <CatalogViewSwitch pending={pending.length} />
        <header className="catalog-gallery-header">
          <div className="min-w-0">
            <h1>Projetos a fazer</h1>
            <p>Salve a música do Suno na pasta “A fazer” do cantor. Ela aparece aqui sozinha.</p>
          </div>
        </header>

        {snapshot.errors.length > 0 && (
          <div role="alert" className="mb-4 rounded-xl border border-danger/40 bg-danger-subtle px-4 py-3 text-sm text-text">
            <p className="font-medium">Não consegui importar:</p>
            <ul className="mt-1 break-words text-muted">
              {snapshot.errors.map((message) => <li key={message}>{message}</li>)}
            </ul>
          </div>
        )}

        {loading ? (
          <p role="status" className="py-10 text-sm text-muted">Lendo as pastas...</p>
        ) : error ? (
          <Card className="space-y-3 text-sm" role="alert">
            <p>{error}</p>
            <Button variant="secondary" onClick={() => void reload()}>Tentar novamente</Button>
          </Card>
        ) : !groups.length ? (
          <Card className="flex flex-col items-center gap-3 py-12 text-center">
            <Music2 className="h-8 w-8 text-muted-2" aria-hidden="true" />
            <p className="text-sm font-medium text-text">Nenhum cantor cadastrado</p>
            <Button variant="secondary" onClick={() => navigate('/canais')}>Cadastrar cantor</Button>
          </Card>
        ) : (
          <div className="space-y-4">
            {groups.map((group) => (
              <Card key={group.channelId} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate font-display text-base font-semibold text-text">{group.channelName}</h2>
                    <p className="break-all text-xs text-muted-2">{group.inboxPath ?? 'Sem pasta vinculada'}</p>
                  </div>
                  {group.inboxPath ? (
                    <Button variant="secondary" disabled={busy} icon={<FolderOpen className="h-4 w-4" />} onClick={() => openFolder(group.channelId)}>
                      Abrir pasta
                    </Button>
                  ) : (
                    <Link to="/canais" className="text-sm font-medium text-accent underline-offset-4 hover:underline">
                      Vincular pasta em Canais
                    </Link>
                  )}
                </div>
                {group.items.length ? (
                  <ul className="divide-y divide-border-soft" aria-label={`Músicas a fazer de ${group.channelName}`}>
                    {group.items.map((item) => (
                      <li key={item.id} className="flex flex-wrap items-center gap-3 py-3">
                        <div className="flex min-w-0 flex-[1_1_18rem] items-center gap-3">
                          <SongPreview player={player} trackId={item.trackId} name={item.name} duration={item.duration} />
                        </div>
                        {item.fileMissing && <p className="text-xs text-caution">O arquivo saiu da pasta</p>}
                        <div className="ml-auto flex flex-wrap items-center gap-2">
                          <Button icon={<Clapperboard className="h-4 w-4" />} onClick={() => navigate(`/atlas-preview?cantor=${encodeURIComponent(previewCatalogGroupKey(item.channelId))}&musica=${encodeURIComponent(item.projectId)}`)}>
                            Criar clipe
                          </Button>
                          <Button variant="secondary" onClick={() => navigate(projectPath('music', item.projectId))}>Abrir projeto</Button>
                          <Button variant="ghost" disabled={busy} icon={<Check className="h-4 w-4" />} onClick={() => markDone(item)}>Pronto</Button>
                          <Button variant="ghost" disabled={busy} icon={<Trash2 className="h-4 w-4" />} aria-label={`Tirar ${item.name} da lista`} title="Tirar da lista" onClick={() => dismiss(item)} />
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted">Nenhuma música esperando.</p>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>
      {dialog}
    </PageShell>
  )
}
