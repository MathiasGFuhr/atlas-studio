import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Clapperboard, FolderOpen, Pencil, Plus, Search, Trash2 } from 'lucide-react'
import type { Channel, Project, ProjectType } from '@shared/types'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { Card } from '../components/Card'
import { Button } from '../components/Button'
import { MusicPublicationCard } from '../components/MusicPublicationCard'
import { ConfirmDialog } from '../components/Modal'
import {
  EMPTY_PROJECT_FORM,
  ProjectEditorModal,
  projectToFormValues,
  type ProjectFormValues,
} from '../components/ProjectEditorModal'
import { getAtlasApi } from '../lib/api'
import { notifyProjectsChanged, onProjectsChanged } from '../lib/projectEvents'
import { notifyVideosChanged, onVideosChanged } from '../lib/videoEvents'
import { useToast } from '../components/Toast'
import { useDebouncedValue } from '../hooks/useDebouncedValue'
import { ENVIRONMENTS, environmentBreadcrumb, projectPath } from '../lib/environments'
import { cn, formatRelativeDate } from '../lib/utils'
import { MUSIC_TRACKS_PATH, MUSIC_LIPSYNC_PATH, MUSIC_FLOW_STUDIO_PATH, MUSIC_PROMPTS_PATH, MUSIC_COVERS_PATH } from '@shared/workspaceCapabilities'

type ProjectListTab = 'all' | 'active' | 'published' | 'music' | 'videos'

function hasLinkedVideo(project: Project) {
  return Boolean(project.scheduledVideoId)
}

/**
 * Lista de projetos musicais.
 */
export function ProjectsPage({ projectType }: { projectType: ProjectType }) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push, pushError } = useToast()
  const env = ENVIRONMENTS[projectType]

  const [projects, setProjects] = useState<Project[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [query, setQuery] = useState('')
  const [tab, setTab] = useState<ProjectListTab>('all')
  const [channelFilter, setChannelFilter] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [editing, setEditing] = useState<Project | null>(null)
  const [deleting, setDeleting] = useState<Project | null>(null)
  const [form, setForm] = useState<ProjectFormValues>(EMPTY_PROJECT_FORM)
  const [saving, setSaving] = useState(false)
  const [pendingThumb, setPendingThumb] = useState<string | null>(null)
  const [pendingThumbPreview, setPendingThumbPreview] = useState<string | null>(null)

  const searchQuery = useDebouncedValue(query, 200)
  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    const [projectList, channelList] = await Promise.all([
      api.projects.list({ projectType, query: searchQuery || undefined }),
      api.channels.list({ channelType: projectType }),
    ])
    if (seq !== loadSeq.current) return
    setProjects(projectList)
    setChannels(channelList)
  }, [api, projectType, searchQuery])

  useEffect(() => {
    void load().catch((error) => pushError(error, 'Não foi possível carregar os projetos.'))
  }, [load, pushError])

  useEffect(() => {
    const refresh = () => {
      void load().catch((error) => pushError(error, 'Não foi possível atualizar os projetos.'))
    }
    const stopProjects = onProjectsChanged(refresh)
    const stopVideos = onVideosChanged(refresh)
    return () => {
      stopProjects()
      stopVideos()
    }
  }, [load, pushError])

  const publishedProjects = useMemo(
    () => projects.filter((project) => project.scheduledVideoStatus === 'publicado'),
    [projects],
  )
  const activeProjects = useMemo(
    () => projects.filter((project) => project.scheduledVideoStatus !== 'publicado'),
    [projects],
  )
  const musicProjects = useMemo(
    () => projects.filter((project) => !hasLinkedVideo(project)),
    [projects],
  )
  const videoProjects = useMemo(
    () => projects.filter((project) => hasLinkedVideo(project)),
    [projects],
  )
  const visibleProjects =
    tab === 'published'
      ? publishedProjects
      : tab === 'music'
        ? musicProjects
        : tab === 'videos'
          ? videoProjects
          : tab === 'active' ? activeProjects : projects
  const filteredProjects = visibleProjects.filter(project => !channelFilter || (channelFilter === '__none' ? !project.channelId : project.channelId === channelFilter))

  useEffect(() => {
    setTab('all')
    setChannelFilter('')
  }, [projectType])

  function openCreate() {
    setEditing(null)
    setForm(EMPTY_PROJECT_FORM)
    setPendingThumb(null)
    setPendingThumbPreview(null)
    setModalOpen(true)
  }

  function openEdit(project: Project) {
    setEditing(project)
    setForm(projectToFormValues(project))
    setPendingThumb(null)
    setPendingThumbPreview(null)
    setModalOpen(true)
  }

  function closeModal() {
    setModalOpen(false)
    setEditing(null)
    setForm(EMPTY_PROJECT_FORM)
    setPendingThumb(null)
    setPendingThumbPreview(null)
  }

  async function pickThumbnail() {
    const file = await api.dialog.selectImage({ projectId: editing?.id, title: 'Imagem do projeto' })
    if (!file) return
    const preview = await api.dialog.readImageDataUrl(file)
    setPendingThumb(file)
    setPendingThumbPreview(preview)
  }

  async function saveProject() {
    if (!form.name.trim()) {
      push('Informe o nome do projeto.', 'error')
      return
    }
    if (editing?.scheduledVideoId) {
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
      if (editing) {
        if (editing.scheduledVideoId) {
          const updatedVideo = await api.videos.update(editing.scheduledVideoId, {
            title: form.publicationTitle.trim(),
            description: form.publicationDescription,
            scheduledDate: form.scheduledDate,
            status: form.publicationStatus,
          })
          if (!updatedVideo) throw new Error('Publicação não encontrada.')
          if (pendingThumb) {
            await api.videos.setThumbnail(editing.scheduledVideoId, pendingThumb)
          }
          notifyVideosChanged()
        }
        const updated = await api.projects.update(editing.id, {
          name: form.name.trim(),
          description: form.description.trim(),
          channelId: form.channelId || null,
        })
        if (!updated) throw new Error('Projeto não encontrado.')
        closeModal()
        push(
          editing.scheduledVideoId ? 'Projeto e publicação atualizados.' : 'Projeto atualizado.',
          'success',
        )
        notifyProjectsChanged()
        await load()
        return
      }
      const project = await api.projects.create({
        name: form.name.trim(),
        description: form.description.trim(),
        projectType,
        channelId: form.channelId || null,
      })
      closeModal()
      notifyProjectsChanged()
      navigate(projectPath(projectType, project.id))
    } catch (error) {
      pushError(error, 'Falha ao salvar projeto')
    } finally {
      setSaving(false)
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    try {
      await api.projects.remove(deleting.id, {
        alsoRemovePublication: Boolean(deleting.scheduledVideoId),
      })
      push(
        deleting.scheduledVideoId
          ? 'Projeto e publicação removidos.'
          : 'Projeto removido.',
        'success',
      )
      setDeleting(null)
      notifyProjectsChanged()
      await load()
    } catch (error) {
      pushError(error, 'Falha ao remover projeto')
    }
  }

  return (
    <PageShell>
      <PageHeader
        breadcrumb={environmentBreadcrumb(projectType)}
        title="Projetos"
        subtitle="Escolha um projeto para acessar todas as ferramentas de produção."
      />

      <div data-tour="page-actions" className="mb-5 flex flex-wrap items-center gap-3">
        <div className="relative min-w-0 flex-1 sm:min-w-[240px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Buscar projeto de ${env.label}...`}
            className="h-10 w-full rounded-xl border border-border bg-input pl-10 pr-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/55 focus:outline-none"
          />
        </div>
        <select aria-label="Filtrar por cantor" value={channelFilter} onChange={e=>setChannelFilter(e.target.value)} className="h-10 max-w-[240px] rounded-xl border border-border bg-input px-3 text-sm text-text">
          <option value="">Todos os cantores</option>
          {channels.map(channel=><option key={channel.id} value={channel.id}>{channel.name}</option>)}
          <option value="__none">Sem cantor</option>
        </select>
        <select aria-label="Ferramentas e arquivos avulsos" value="" onChange={event=>{if(event.target.value)navigate(event.target.value)}} className="h-10 max-w-[240px] rounded-xl border border-border bg-input px-3 text-sm text-text">
          <option value="">Ferramentas avulsas</option>
          <option value={MUSIC_TRACKS_PATH}>Cortes por cantor</option>
          <option value="/editor">Projetos do editor</option>
          <option value={MUSIC_LIPSYNC_PATH}>LipSync</option>
          <option value={MUSIC_FLOW_STUDIO_PATH}>Atlas Flow</option>
          <option value={MUSIC_PROMPTS_PATH}>Biblioteca de prompts</option>
          <option value={MUSIC_COVERS_PATH}>Capas</option>
          <option value="/shorts">Shorts Studio</option>
        </select>
        <Button
          icon={<Plus className="h-4 w-4" />}
          onClick={openCreate}
        >
          Novo projeto
        </Button>
      </div>

      <div role="group" aria-label="Filtrar projetos por status ou tipo" className="mb-5 flex flex-wrap gap-1.5">
        {([
          {id:'all',label:'Todos',count:projects.length},
          {id:'active',label:'Em produção',count:activeProjects.length},
          {id:'videos',label:'Vídeos',count:videoProjects.length},
          {id:'music',label:'Músicas',count:musicProjects.length},
          {id:'published',label:'Publicados',count:publishedProjects.length},
        ] as const).map(item=><button key={item.id} type="button" aria-pressed={tab===item.id} onClick={()=>setTab(item.id)}
          className={cn('inline-flex min-h-9 items-center gap-2 rounded-lg px-3 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-accent',tab===item.id?'bg-elevated text-text':'text-muted hover:bg-hover hover:text-text')}>
          {item.label}<span className="tabular-nums text-muted">{item.count}</span>
        </button>)}
      </div>

      {filteredProjects.length === 0 ? (
        <Card className="flex flex-col items-center py-14 text-center">
          {tab === 'videos' ? (
            <Clapperboard className="h-8 w-8 text-muted-2" />
          ) : (
            <env.icon className="h-8 w-8 text-muted-2" />
          )}
          <p className="mt-3 text-sm font-medium text-text">
            {query || channelFilter
              ? 'Nenhum projeto encontrado'
              : tab === 'published'
                ? 'Nenhum projeto publicado'
                : tab === 'videos'
                  ? 'Nenhum vídeo neste ambiente'
                  : tab === 'music'
                    ? 'Nenhum projeto de música ainda'
                    : `Nenhum projeto de ${env.label} ainda`}
          </p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-muted">
            {tab === 'published'
              ? 'Quando o vídeo do projeto for marcado como Publicado, ele sai do calendário e da agenda e o projeto aparece aqui.'
              : tab === 'videos'
                ? 'Quando o projeto tiver uma publicação no canal, ele aparece aqui como vídeo, separado das faixas.'
                : env.description}
          </p>
          {!query && tab !== 'published' && tab !== 'videos' ? (
            <Button
              className="mt-5"
              icon={<Plus className="h-4 w-4" />}
              onClick={openCreate}
            >
              Criar primeiro projeto
            </Button>
          ) : null}
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredProjects.map((project) => (
            <Card
              key={project.id}
              className="flex cursor-pointer flex-col gap-3 transition-colors hover:border-border-strong"
              onClick={() => navigate(projectPath(projectType, project.id))}
            >
              {hasLinkedVideo(project) ? (
                <MusicPublicationCard
                  bare
                  compact
                  title={project.scheduledVideoTitle || project.name}
                  description={project.scheduledVideoDescription}
                  thumbnailDataUrl={project.scheduledVideoThumbnailDataUrl}
                  channelName={project.scheduledVideoChannelName || project.channelName}
                  scheduledDate={project.scheduledDate}
                  status={project.scheduledVideoStatus}
                />
              ) : (
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-subtle text-accent">
                    <env.icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate font-display text-lg leading-snug text-ivory">{project.name}</h3>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-muted">
                      {project.description || 'Sem descrição'}
                    </p>
                    <p className="mt-1.5 truncate text-xs text-muted-2">
                      {project.channelName ? `Canal: ${project.channelName}` : 'Sem canal vinculado'}
                    </p>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between text-xs text-muted">
                <span>
                  {`${project.trackCount ?? 0} ${(project.trackCount ?? 0) === 1 ? 'faixa' : 'faixas'}`}
                </span>
                <span>{formatRelativeDate(project.updatedAt)}</span>
              </div>

              <div className="flex items-center gap-1.5 text-xs text-muted-2">
                <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {project.projectFolderPath || 'Nenhuma pasta vinculada'}
                </span>
              </div>

              <div className="mt-auto flex justify-end gap-2">
                <Button
                  variant="ghost"
                  className="h-9 px-3 text-xs"
                  icon={<Trash2 className="h-3.5 w-3.5" />}
                  onClick={(e) => {
                    e.stopPropagation()
                    setDeleting(project)
                  }}
                >
                  Excluir
                </Button>
                <Button
                  variant="secondary"
                  className="h-9 px-3 text-xs"
                  icon={<Pencil className="h-3.5 w-3.5" />}
                  onClick={(e) => {
                    e.stopPropagation()
                    openEdit(project)
                  }}
                >
                  Editar
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      <ProjectEditorModal
        open={modalOpen}
        projectType={projectType}
        channels={channels}
        editing={editing}
        form={form}
        saving={saving}
        thumbPreviewSrc={pendingThumbPreview || editing?.scheduledVideoThumbnailDataUrl}
        onChange={(patch) => setForm((f) => ({ ...f, ...patch }))}
        onPickThumbnail={editing?.scheduledVideoId ? () => void pickThumbnail() : undefined}
        onClose={closeModal}
        onSubmit={() => void saveProject()}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Excluir projeto?"
        message={
          deleting?.scheduledVideoId
            ? 'Este projeto possui um vídeo no canal. Excluir o projeto também remove esse registro. Os arquivos físicos não serão apagados.'
            : 'O projeto será removido do Atlas. Os arquivos da pasta do projeto não serão apagados.'
        }
        confirmLabel={deleting?.scheduledVideoId ? 'Excluir projeto e publicação' : 'Excluir projeto'}
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleting(null)}
      />
    </PageShell>
  )
}
