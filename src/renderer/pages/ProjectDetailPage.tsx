import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Music2, Plus, Scissors } from 'lucide-react'
import type { Channel, Project, ProjectRemovalItem, ProjectType } from '@shared/types'
import type { MusicTrack } from '@shared/musicAnalysis'
import { formatTimecode } from '@shared/musicAnalysis'
import { PageShell } from '../components/PageShell'
import { AtlasErrorState } from '../components/atlas/AtlasStateView'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { ConfirmDialog } from '../components/Modal'
import {
  EMPTY_PROJECT_FORM,
  ProjectEditorModal,
  projectToFormValues,
  type ProjectFormValues,
} from '../components/ProjectEditorModal'
import { SongLyricsPanel } from '../components/SongLyricsPanel'
import { getAtlasApi } from '../lib/api'
import { notifyProjectsChanged } from '../lib/projectEvents'
import { notifyVideosChanged, onVideosChanged } from '../lib/videoEvents'
import { useToast } from '../components/Toast'
import { ENVIRONMENTS } from '../lib/environments'
import { projectCatalogGroupKey, projectCatalogPath } from '../lib/projectCatalogGroups'
import { ProductionCenter } from '../components/production/ProductionCenter'
import { ProjectHomeRedirect } from '../components/production/ProjectHomeRedirect'
import { productionOrigin, productionTab } from '@shared/productionCenter'
import { useOptionalActiveProject } from '../hooks/useActiveProject'

/** Tela de um projeto musical: faixas do cortador e publicação vinculada. */
export function ProjectDetailPage({ projectType }: { projectType: ProjectType }) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { id } = useParams<{ id: string }>()
  const { push, pushError } = useToast()
  const env = ENVIRONMENTS.music
  const openProject = useOptionalActiveProject()?.openLipsyncProject

  const [project, setProject] = useState<Project | null>(null)
  const [channels, setChannels] = useState<Channel[]>([])
  const [tracks, setTracks] = useState<MusicTrack[]>([])
  const [loading, setLoading] = useState(true)
  const [importing, setImporting] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [removalItems, setRemovalItems] = useState<ProjectRemovalItem[]>([])
  const [editOpen, setEditOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState<ProjectFormValues>(EMPTY_PROJECT_FORM)
  const [pendingThumb, setPendingThumb] = useState<string | null>(null)
  const [pendingThumbPreview, setPendingThumbPreview] = useState<string | null>(null)

  const currentIdRef = useRef(id)
  currentIdRef.current = id

  const load = useCallback(async () => {
    if (!id) return
    // Ao abrir outro projeto no meio do carregamento, a resposta antiga é descartada.
    const stale = () => currentIdRef.current !== id
    setLoading(true)
    try {
      const found = await api.projects.get(id)
      if (stale()) return
      if (!found) {
        push('Projeto não encontrado.', 'error')
        navigate(env.basePath, { replace: true })
        return
      }
      const [channelList, trackList] = await Promise.all([
        api.channels.list({ channelType: 'music' }),
        api.music.list({ projectId: found.id }),
      ])
      if (stale()) return
      setProject(found)
      setChannels(channelList)
      setTracks(trackList)
    } catch (error) {
      if (!stale()) pushError(error, 'Não foi possível carregar o projeto.')
    } finally {
      if (!stale()) setLoading(false)
    }
  }, [api, env.basePath, id, navigate, push, pushError])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    return onVideosChanged(() => {
      void load()
    })
  }, [load])

  async function importTrack() {
    if (!project) return
    setImporting(true)
    try {
      const track = await api.music.import(project.id)
      if (!track) return
      push('Música importada. Abrindo o editor de cortes.', 'success')
      navigate(productionOrigin(`/musica/faixas/${track.id}`,project.id))
    } catch (error) {
      pushError(error, 'Falha ao importar a música')
    } finally {
      setImporting(false)
    }
  }

  function openEdit() {
    if (!project) return
    setForm(projectToFormValues(project))
    setPendingThumb(null)
    setPendingThumbPreview(null)
    setEditOpen(true)
  }

  function closeEdit() {
    setEditOpen(false)
    setPendingThumb(null)
    setPendingThumbPreview(null)
  }

  async function pickThumbnail() {
    const file = await api.dialog.selectImage({ projectId: project?.id, title: 'Imagem do projeto' })
    if (!file) return
    const preview = await api.dialog.readImageDataUrl(file)
    setPendingThumb(file)
    setPendingThumbPreview(preview)
  }

  async function saveProject() {
    if (!project) return
    if (!form.name.trim()) {
      push('Informe o nome do projeto.', 'error')
      return
    }
    if (project.scheduledVideoId) {
      if (!form.publicationTitle.trim()) {
        push('Informe o título da publicação.', 'error')
        return
      }
      if (!form.scheduledDate) {
        push('Escolha a data da publicação.', 'error')
        return
      }
    }
    setSaving(true)
    try {
      if (project.scheduledVideoId) {
        const updatedVideo = await api.videos.update(project.scheduledVideoId, {
          title: form.publicationTitle.trim(),
          description: form.publicationDescription,
          scheduledDate: form.scheduledDate,
          status: form.publicationStatus,
        })
        if (!updatedVideo) throw new Error('Publicação não encontrada.')
        if (pendingThumb) {
          await api.videos.setThumbnail(project.scheduledVideoId, pendingThumb)
        }
        notifyVideosChanged()
      }

      const updated = await api.projects.update(project.id, {
        name: form.name.trim(),
        description: form.description.trim(),
        channelId: form.channelId || null,
        // Só vai se mudou aqui, para não desfazer uma letra salva em outra tela.
        ...(form.songLyrics !== (project.songLyrics ?? '') ? { songLyrics: form.songLyrics } : {}),
      })
      if (!updated) throw new Error('Projeto não encontrado.')
      setProject(updated)
      closeEdit()
      notifyProjectsChanged()
      push(
        project.scheduledVideoId ? 'Projeto e publicação atualizados.' : 'Projeto atualizado.',
        'success',
      )
      if (project.scheduledVideoId) await load()
    } catch (error) {
      pushError(error, 'Falha ao salvar projeto')
    } finally {
      setSaving(false)
    }
  }

  async function askDelete() {
    if (!project) return
    try {
      setRemovalItems(await api.projects.removalItems(project.id))
      setConfirmDelete(true)
    } catch (error) {
      pushError(error, 'Não foi possível conferir o que sai junto com o projeto.')
    }
  }

  async function removeProject() {
    if (!project) return
    setConfirmDelete(false)
    try {
      await api.projects.remove(project.id, {
        alsoRemovePublication: Boolean(project.scheduledVideoId),
      })
      notifyProjectsChanged()
      push(
        project.scheduledVideoId ? 'Projeto e publicação removidos.' : 'Projeto removido.',
        'success',
      )
      navigate(channels.some(channel => projectCatalogGroupKey(project) === `channel:${channel.id}`) ? projectCatalogPath(projectCatalogGroupKey(project)) : env.basePath, { replace: true })
    } catch (error) {
      pushError(error, 'Falha ao remover projeto')
    }
  }

  useEffect(() => { if (project && project.id === id) openProject?.(project.id) }, [project?.id, id, openProject])

  if (loading && (!project || project.id !== id)) {
    return <div className="p-8 text-sm text-muted">Carregando projeto...</div>
  }
  if (!project || project.id !== id) {
    return <AtlasErrorState title="Não foi possível abrir o projeto" onRetry={() => void load()} />
  }

  if (productionTab(params.get('aba')) === 'overview') return <ProjectHomeRedirect project={project} />

  return (
    <PageShell>
      <ProductionCenter key={project.id} project={project} tracks={tracks}
        onBack={()=>navigate(projectCatalogPath(projectCatalogGroupKey(project)))} onEdit={openEdit} onDelete={()=>void askDelete()} onChange={setProject}
        cuts={<div className="space-y-4">
          <SongLyricsPanel
            lyrics={project.songLyrics ?? ''}
            onSave={async (lyrics) => {
              const updated = await api.projects.update(project.id, { songLyrics: lyrics })
              if (!updated) throw new Error('Projeto não encontrado.')
              setProject(updated)
              notifyProjectsChanged()
              push('Letra da música salva.', 'success')
            }}
          />

          <div data-tour="page-actions" className="flex items-center justify-between">
            <h2 className="font-display text-xl tracking-tight text-ivory">Faixas do projeto</h2>
            <Button
              icon={<Plus className="h-4 w-4" />}
              disabled={importing}
              onClick={() => void importTrack()}
            >
              {importing ? 'Importando...' : 'Importar música'}
            </Button>
          </div>

          {tracks.length === 0 ? (
            <EmptyState
              icon={<Music2 className="h-8 w-8 text-muted-2" />}
              title="Nenhuma faixa neste projeto"
              message="Importe uma música para o Atlas analisar o áudio e montar os cortes."
            />
          ) : (
            <div className="space-y-3">
              {tracks.map((track) => (
                <Card
                  key={track.id}
                  padding="sm"
                  className="flex cursor-pointer items-center gap-3 transition-colors hover:border-border-strong"
                  onClick={() => navigate(productionOrigin(`/musica/faixas/${track.id}`,project.id))}
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-subtle text-accent">
                    <Scissors className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-medium text-ivory">{track.name}</div>
                    <div className="font-mono text-xs tabular-nums text-muted-2">
                      {formatTimecode(track.duration)} · {track.cuts.length}{' '}
                      {track.cuts.length === 1 ? 'corte' : 'cortes'}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
</div>}
      />

      <ProjectEditorModal
        open={editOpen}
        projectType={projectType}
        channels={channels}
        editing={project}
        form={form}
        saving={saving}
        thumbPreviewSrc={pendingThumbPreview || project.scheduledVideoThumbnailDataUrl}
        onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
        onPickThumbnail={() => void pickThumbnail()}
        onClose={closeEdit}
        onSubmit={() => void saveProject()}
      />

      <ConfirmDialog
        open={confirmDelete}
        title="Excluir projeto?"
        message={
          project.scheduledVideoId
            ? 'O projeto, o vídeo dele no canal e tudo o que foi feito a partir dele saem do Atlas. A pasta do projeto não é apagada.'
            : 'O projeto e tudo o que foi feito a partir dele saem do Atlas. A pasta do projeto não é apagada.'
        }
        details={removalItems}
        confirmLabel={project.scheduledVideoId ? 'Excluir projeto e publicação' : 'Excluir projeto'}
        onConfirm={() => void removeProject()}
        onClose={() => setConfirmDelete(false)}
      />
    </PageShell>
  )
}

function EmptyState({
  icon,
  title,
  message,
}: {
  icon: ReactNode
  title: string
  message: string
}) {
  return (
    <Card className="flex flex-col items-center py-12 text-center">
      {icon}
      <p className="mt-3 text-sm font-medium text-text">{title}</p>
      <p className="mt-1 max-w-md text-xs leading-relaxed text-muted">{message}</p>
    </Card>
  )
}
