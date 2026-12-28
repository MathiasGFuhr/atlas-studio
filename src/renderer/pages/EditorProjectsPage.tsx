import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { productionOrigin, productionPath } from '@shared/productionCenter'
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Film,
  FolderOpen,
  GripVertical,
  Loader2,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserRound,
} from 'lucide-react'
import {
  EDITOR_ASPECTS,
  EDITOR_ASPECT_LABEL,
  EDITOR_DEFAULT_ASPECT,
  formatDuration,
  type EditorAspect,
  type EditorProject,
} from '@shared/editor/types'
import type { Channel } from '@shared/types'
import type { SupervisedDirectorSessionState } from '@shared/creativeEngine/sessionContracts'
import { PageHeader } from '../components/PageHeader'
import { PageShell } from '../components/PageShell'
import { Button } from '../components/Button'
import { Card } from '../components/Card'
import { Input } from '../components/Input'
import { ConfirmDialog, Modal } from '../components/Modal'
import { useToast } from '../components/Toast'
import { useOptionalActiveProject } from '../hooks/useActiveProject'
import { getAtlasApi } from '../lib/api'
import { cn, formatRelativeDate } from '../lib/utils'
import { EDITOR_OTHER_GROUP_ID, editorGalleryPath } from '../lib/editorNavigation'

const OTHER_GROUP_ID = EDITOR_OTHER_GROUP_ID

type SingerGroup = {
  id: string
  name: string
  projects: EditorProject[]
  coverUrl: string | null
}

function matchesQuery(project: EditorProject, query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return (
    project.name.toLowerCase().includes(q) ||
    (project.musicName?.toLowerCase().includes(q) ?? false) ||
    (project.channelName?.toLowerCase().includes(q) ?? false)
  )
}

function editedLabel(iso: string) {
  const relative = formatRelativeDate(iso)
  if (relative.startsWith('Hoje')) return 'Editado hoje'
  if (relative === 'Ontem') return 'Editado ontem'
  return `Editado ${relative}`
}

function displayName(project: EditorProject) {
  return project.name.trim() || project.musicName?.trim() || 'Sem nome'
}

function folderBaseName(folderPath: string) {
  const cleaned = folderPath.replace(/[\\/]+$/, '')
  const parts = cleaned.split(/[/\\]/).filter(Boolean)
  return parts[parts.length - 1]?.trim() || ''
}

function groupProjects(projects: EditorProject[]): SingerGroup[] {
  const map = new Map<string, SingerGroup>()
  for (const project of projects) {
    const id = project.channelId?.trim() || OTHER_GROUP_ID
    const name = project.channelName?.trim() || (id === OTHER_GROUP_ID ? 'Sem cantor' : 'Cantor')
    const current = map.get(id)
    if (current) {
      current.projects.push(project)
      if (!current.coverUrl && project.coverUrl) current.coverUrl = project.coverUrl
    } else {
      map.set(id, {
        id,
        name,
        projects: [project],
        coverUrl: project.coverUrl ?? null,
      })
    }
  }
  return [...map.values()]
    .map((group) => ({
      ...group,
      projects: [...group.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
      coverUrl:
        group.coverUrl ??
        [...group.projects].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).find((item) => item.coverUrl)
          ?.coverUrl ??
        null,
    }))
    .sort((a, b) => {
      if (a.id === OTHER_GROUP_ID) return 1
      if (b.id === OTHER_GROUP_ID) return -1
      return a.name.localeCompare(b.name, 'pt-BR')
    })
}

function CoverImage({
  url,
  className,
  priority = false,
}: {
  url: string | null
  className?: string
  priority?: boolean
}) {
  if (!url) {
    return (
      <div className={cn('flex h-full w-full items-center justify-center bg-cinema-stage', className)}>
        <Film className="h-10 w-10 text-muted-2" />
      </div>
    )
  }
  return (
    <img
      src={url}
      alt=""
      className={cn('h-full w-full object-cover', className)}
      style={{ imageRendering: 'auto' }}
      draggable={false}
      loading={priority ? 'eager' : 'lazy'}
      fetchPriority={priority ? 'high' : 'low'}
      decoding="async"
    />
  )
}

export function EditorProjectsPage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { push, pushError } = useToast()

  const [projects, setProjects] = useState<EditorProject[] | null>(null)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [searchParams, setSearchParams] = useSearchParams()
  const groupId = searchParams.get('cantor')
  // Projeto de onde a galeria foi aberta: mantém as abas dele no topo e o caminho de volta.
  const originId = searchParams.get('producao')
  const originName = useOptionalActiveProject()?.projects.find((item) => item.id === originId)?.name

  const [creating, setCreating] = useState(false)
  const [createName, setCreateName] = useState('')
  const [createAspect, setCreateAspect] = useState<EditorAspect>(EDITOR_DEFAULT_ASPECT)
  const [createChannelId, setCreateChannelId] = useState('')
  const [channels, setChannels] = useState<Channel[]>([])

  const [renaming, setRenaming] = useState<EditorProject | null>(null)
  const [renameValue, setRenameValue] = useState('')
  const [renameChannelId, setRenameChannelId] = useState('')
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [draggingIds, setDraggingIds] = useState<string[]>([])
  const [dropTargetChannelId, setDropTargetChannelId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<EditorProject | null>(null)
  const [deletingGroup, setDeletingGroup] = useState<SingerGroup | null>(null)
  const [menuId, setMenuId] = useState<string | null>(null)
  const [directorSessionsByProject, setDirectorSessionsByProject] = useState<
    Record<string, SupervisedDirectorSessionState>
  >({})

  const load = useCallback(async () => {
    const list = await api.editor.list()
    setProjects(list)
  }, [api])

  useEffect(() => {
    void load().catch((error) => {
      console.error('[atlas] falha ao listar projetos do editor', error)
      pushError(error, 'Não foi possível carregar os projetos do editor')
      setProjects([])
    })
  }, [load, pushError])

  useEffect(() => {
    void api.channels
      .list({ channelType: 'music' })
      .then((list) => setChannels(list.filter((channel) => channel.active !== false)))
      .catch((error) => console.error('[atlas] falha ao listar cantores', error))
  }, [api])

  useEffect(() => {
    if (api.editor?.listActiveDirectorSessions) {
      void api.editor
        .listActiveDirectorSessions()
        .then((sessions) => {
          const map: Record<string, SupervisedDirectorSessionState> = {}
          for (const s of sessions) {
            if (s.status === 'running' || s.status === 'paused') {
              map[s.projectId] = s
            }
          }
          setDirectorSessionsByProject(map)
        })
        .catch(() => undefined)
    }
    const off = api.editor?.onDirectorSessionChanged
      ? api.editor.onDirectorSessionChanged((state) => {
          setDirectorSessionsByProject((prev) => {
            const next = { ...prev }
            if (state.status === 'running' || state.status === 'paused') {
              next[state.projectId] = state
            } else {
              delete next[state.projectId]
            }
            return next
          })
        })
      : null
    return () => {
      off?.()
    }
  }, [api])

  useEffect(() => {
    if (!menuId) return
    function onPointerDown() {
      setMenuId(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [menuId])

  const filtered = useMemo(
    () => (projects ?? []).filter((project) => matchesQuery(project, query)),
    [projects, query],
  )
  const groups = useMemo(() => groupProjects(filtered), [filtered])
  const activeGroup = useMemo(
    () => (groupId ? groups.find((group) => group.id === groupId) ?? null : null),
    [groupId, groups],
  )

  useEffect(() => {
    // Confere contra todos os projetos: uma busca sem resultado não pode tirar você do cantor.
    if (groupId && projects && !projects.some((item) => (item.channelId?.trim() || OTHER_GROUP_ID) === groupId)) {
      setSearchParams(originId ? { producao: originId } : {}, { replace: true })
    }
    setSelectedIds([])
  }, [groupId, groups, originId, projects, setSearchParams])

  function openProject(project: EditorProject) {
    const path = `/editor/${project.id}`
    navigate(project.musicProjectId ? productionOrigin(path, project.musicProjectId) : path, {
      state: { voltar: editorGalleryPath(project.channelId?.trim() || OTHER_GROUP_ID, originId) },
    })
  }

  function openCreate() {
    setCreateName('')
    setCreateAspect(EDITOR_DEFAULT_ASPECT)
    const preferred =
      (groupId && groupId !== OTHER_GROUP_ID ? groupId : '') ||
      channels[0]?.id ||
      ''
    setCreateChannelId(preferred)
    setCreating(true)
  }

  useEffect(() => {
    if (creating) setCreateAspect(EDITOR_DEFAULT_ASPECT)
  }, [creating])

  async function pickNameFromFolder() {
    try {
      const folder = await api.dialog.selectFolder({
        title: 'Escolher pasta da música',
      })
      if (!folder) return
      const name = folderBaseName(folder)
      if (!name) {
        push('Não foi possível ler o nome da pasta.', 'error')
        return
      }
      setCreateName(name)
      push(`Nome vinculado: ${name}`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível escolher a pasta')
    }
  }

  async function confirmCreate() {
    const name = createName.trim()
    if (!name) {
      push('Informe o nome do projeto (ex.: nome da música).', 'error')
      return
    }
    if (!createChannelId.trim()) {
      push('Escolha um cantor para o projeto.', 'error')
      return
    }
    setBusy(true)
    try {
      const project = await api.editor.create({
        name,
        aspect: createAspect,
        channelId: createChannelId.trim(),
      })
      setCreating(false)
      push('Projeto criado.', 'success')
      openProject(project)
    } catch (error) {
      pushError(error, 'Falha ao criar o projeto')
    } finally {
      setBusy(false)
    }
  }

  async function saveRename() {
    if (!renaming) return
    const name = renameValue.trim()
    if (!name) {
      push('Informe o nome do projeto.', 'error')
      return
    }
    const nextChannelId = renameChannelId.trim() || null
    try {
      const updated = await api.editor.update(renaming.id, { name, channelId: nextChannelId })
      if (updated) {
        setProjects((current) =>
          (current ?? []).map((item) => (item.id === updated.id ? { ...item, ...updated } : item)),
        )
      }
      setRenaming(null)
      push('Projeto atualizado.', 'success')
    } catch (error) {
      pushError(error, 'Falha ao atualizar o projeto')
    }
  }

  function toggleSelected(id: string) {
    setSelectedIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }

  async function assignProjectsToChannel(projectIds: string[], targetChannelId: string | null, targetLabel: string) {
    if (projectIds.length === 0) return
    setBusy(true)
    try {
      const updatedList: EditorProject[] = []
      for (const id of projectIds) {
        const updated = await api.editor.update(id, { channelId: targetChannelId })
        if (updated) updatedList.push(updated)
      }
      const map = new Map(updatedList.map((item) => [item.id, item]))
      setProjects((current) =>
        (current ?? []).map((item) => (map.has(item.id) ? { ...item, ...map.get(item.id)! } : item)),
      )
      setSelectedIds([])
      setDraggingIds([])
      setDropTargetChannelId(null)
      push(
        updatedList.length === 1
          ? `Projeto vinculado a ${targetLabel}.`
          : `${updatedList.length} projetos vinculados a ${targetLabel}.`,
        'success',
      )
    } catch (error) {
      pushError(error, 'Falha ao vincular projetos ao cantor')
    } finally {
      setBusy(false)
    }
  }

  async function confirmDelete() {
    if (!deleting) return
    try {
      await api.editor.remove(deleting.id)
      setProjects((current) => (current ?? []).filter((item) => item.id !== deleting.id))
      setDeleting(null)
      push('Projeto excluído.', 'success')
    } catch (error) {
      pushError(error, 'Falha ao excluir o projeto')
    }
  }

  async function confirmDeleteGroup() {
    if (!deletingGroup) return
    const targets = deletingGroup.projects
    setBusy(true)
    try {
      for (const project of targets) {
        await api.editor.remove(project.id)
      }
      const removed = new Set(targets.map((item) => item.id))
      setProjects((current) => (current ?? []).filter((item) => !removed.has(item.id)))
      setDeletingGroup(null)
      push(
        targets.length === 1 ? 'Projeto excluído.' : `${targets.length} projetos excluídos.`,
        'success',
      )
    } catch (error) {
      pushError(error, 'Falha ao excluir os projetos')
    } finally {
      setBusy(false)
    }
  }

  const showingProjects = Boolean(activeGroup)
  return (
    <PageShell>
      <button
        type="button"
        onClick={() => navigate(originId ? productionPath(originId, 'editor') : '/musica')}
        className="mb-3 inline-flex max-w-full items-center gap-2 text-xs text-muted hover:text-text"
      >
        <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden />
        <span className="truncate">{originId ? `Voltar para ${originName ?? 'o projeto'}` : 'Projetos'}</span>
      </button>
      <PageHeader
        breadcrumb={
          activeGroup ? `Atlas / Editor / ${activeGroup.name}` : 'Atlas / Editor'
        }
        title={activeGroup ? activeGroup.name : 'Editor'}
        subtitle={
          activeGroup
            ? 'Projetos de edição deste cantor.'
            : 'Escolha o cantor para ver as edições — ou crie um projeto novo.'
        }
      />

      <div className="mb-5 flex flex-wrap items-center gap-3">
        {activeGroup ? (
          <Button
            variant="secondary"
            icon={<ArrowLeft className="h-4 w-4" />}
            onClick={() => navigate(editorGalleryPath(null, originId))}
          >
            Cantores
          </Button>
        ) : null}
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-2" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={activeGroup ? 'Buscar projeto ou música...' : 'Buscar cantor ou música...'}
            className="h-10 w-full rounded-xl border border-border bg-input pl-10 pr-3 text-sm text-text placeholder:text-muted-2 focus:border-accent/55 focus:outline-none"
          />
        </div>
        <Button icon={<Plus className="h-4 w-4" />} disabled={busy} onClick={openCreate}>
          Novo projeto
        </Button>
      </div>

      {projects === null ? (
        <div className="flex items-center justify-center gap-2 py-20 text-sm text-muted">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando projetos...
        </div>
      ) : filtered.length === 0 ? (
        <Card className="flex flex-col items-center py-16 text-center">
          <Film className="h-10 w-10 text-muted-2" />
          <p className="mt-3 text-sm font-medium text-text">
            {query ? 'Nenhum resultado encontrado' : 'Nenhum projeto de edição ainda.'}
          </p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-muted">
            {query
              ? 'Tente buscar por cantor ou nome da música.'
              : 'Crie um projeto com o nome da música, ou deixe o Comfy criar automaticamente.'}
          </p>
          {!query ? (
            <Button className="mt-5" icon={<Plus className="h-4 w-4" />} disabled={busy} onClick={openCreate}>
              Criar primeiro projeto
            </Button>
          ) : null}
        </Card>
      ) : !showingProjects ? (
        <>
          <p className="mb-4 text-xs text-muted-2">
            {groups.length} {groups.length === 1 ? 'cantor' : 'cantores'} · {filtered.length}{' '}
            {filtered.length === 1 ? 'projeto' : 'projetos'}
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {groups.map((group, index) => (
              <Card
                key={group.id}
                padding="none"
                className="group/card relative overflow-hidden transition-colors hover:border-border-strong"
              >
                <button
                  type="button"
                  onClick={() => navigate(editorGalleryPath(group.id, originId))}
                  className="block w-full text-left"
                >
                  <div className="relative aspect-[16/10] overflow-hidden bg-cinema-stage">
                    <CoverImage url={group.coverUrl} priority={index < 4} />
                    <div className="absolute inset-0 bg-gradient-to-t from-cinema-stage/95 via-cinema-stage/25 to-transparent" />
                    <div className="absolute bottom-0 left-0 right-0 p-3.5">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border-strong/70 bg-cinema-stage/85 text-ivory">
                          {group.id === OTHER_GROUP_ID ? (
                            <FolderOpen className="h-4 w-4" />
                          ) : (
                            <UserRound className="h-4 w-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-display text-base leading-tight text-ivory">{group.name}</p>
                          <p className="mt-0.5 text-xs tabular-nums text-ivory/80">
                            {group.projects.length}{' '}
                            {group.projects.length === 1 ? 'projeto' : 'projetos'}
                          </p>
                        </div>
                      </div>
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  title="Excluir projetos"
                  onClick={(event) => {
                    event.stopPropagation()
                    setDeletingGroup(group)
                  }}
                  className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft bg-cinema-stage/85 text-ivory opacity-0 transition-opacity hover:border-danger hover:bg-danger hover:text-on-accent group-hover/card:opacity-100"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </Card>
            ))}
          </div>
        </>
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-2">
              {activeGroup!.projects.length}{' '}
              {activeGroup!.projects.length === 1 ? 'projeto' : 'projetos'}
              {selectedIds.length > 0 ? ` · ${selectedIds.length} selecionado(s)` : ' · arraste ou selecione para mover de cantor'}
            </p>
            <div className="flex items-center gap-2">
              {activeGroup!.projects.length > 1 ? (
                <button
                  type="button"
                  onClick={() =>
                    setSelectedIds(
                      selectedIds.length === activeGroup!.projects.length
                        ? []
                        : activeGroup!.projects.map((item) => item.id),
                    )
                  }
                  className="text-xs font-medium text-accent hover:underline"
                >
                  {selectedIds.length === activeGroup!.projects.length ? 'Limpar seleção' : 'Selecionar todos'}
                </button>
              ) : null}
            </div>
          </div>

          {channels.length > 0 ? (
            <div className="mb-4 rounded-xl border border-border-soft bg-surface p-3">
              <p className="mb-2 text-xs font-medium text-muted">
                {selectedIds.length > 0
                  ? 'Arraste os selecionados ou clique no cantor para vincular:'
                  : 'Arraste qualquer projeto para um cantor abaixo:'}
              </p>
              <div className="flex flex-wrap gap-2">
                {channels.map((channel) => {
                  const isCurrent = activeGroup!.id === channel.id
                  const isOver = dropTargetChannelId === channel.id
                  return (
                    <button
                      key={channel.id}
                      type="button"
                      disabled={busy || (selectedIds.length === 0 && draggingIds.length === 0) || isCurrent}
                      onDragOver={(event) => {
                        if (isCurrent) return
                        event.preventDefault()
                        setDropTargetChannelId(channel.id)
                      }}
                      onDragLeave={() => {
                        if (dropTargetChannelId === channel.id) setDropTargetChannelId(null)
                      }}
                      onDrop={(event) => {
                        event.preventDefault()
                        if (isCurrent) return
                        const ids = draggingIds.length > 0 ? draggingIds : selectedIds
                        void assignProjectsToChannel(ids, channel.id, channel.name)
                      }}
                      onClick={() => {
                        if (selectedIds.length > 0 && !isCurrent) {
                          void assignProjectsToChannel(selectedIds, channel.id, channel.name)
                        }
                      }}
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all',
                        isOver
                          ? 'scale-[1.03] border-accent bg-accent-subtle text-accent ring-2 ring-accent/40'
                          : isCurrent
                            ? 'border-border-soft bg-surface/50 text-muted-2 opacity-50'
                            : selectedIds.length > 0
                              ? 'border-border bg-surface text-text hover:border-accent/60 hover:bg-accent-subtle/40'
                              : 'border-border-soft bg-surface text-muted',
                      )}
                    >
                      <UserRound className="h-3.5 w-3.5" />
                      {channel.name}
                    </button>
                  )
                })}
                {activeGroup!.id !== OTHER_GROUP_ID ? (
                  <button
                    type="button"
                    disabled={busy || (selectedIds.length === 0 && draggingIds.length === 0)}
                    onDragOver={(event) => {
                      event.preventDefault()
                      setDropTargetChannelId(OTHER_GROUP_ID)
                    }}
                    onDragLeave={() => {
                      if (dropTargetChannelId === OTHER_GROUP_ID) setDropTargetChannelId(null)
                    }}
                    onDrop={(event) => {
                      event.preventDefault()
                      const ids = draggingIds.length > 0 ? draggingIds : selectedIds
                      void assignProjectsToChannel(ids, null, 'Sem cantor')
                    }}
                    onClick={() => {
                      if (selectedIds.length > 0) {
                        void assignProjectsToChannel(selectedIds, null, 'Sem cantor')
                      }
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-all',
                      dropTargetChannelId === OTHER_GROUP_ID
                        ? 'scale-[1.03] border-accent bg-accent-subtle text-accent ring-2 ring-accent/40'
                        : selectedIds.length > 0
                          ? 'border-border bg-surface text-text hover:border-accent/60'
                          : 'border-border-soft bg-surface text-muted',
                    )}
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Sem cantor
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {activeGroup!.projects.map((project, index) => {
              const menuOpen = menuId === project.id
              const isSelected = selectedIds.includes(project.id)
              return (
                <Card
                  key={project.id}
                  padding="none"
                  draggable
                  onDragStart={(event) => {
                    const ids = isSelected && selectedIds.length > 0 ? selectedIds : [project.id]
                    setDraggingIds(ids)
                    event.dataTransfer.effectAllowed = 'move'
                    event.dataTransfer.setData('text/plain', ids.join(','))
                  }}
                  onDragEnd={() => {
                    setDraggingIds([])
                    setDropTargetChannelId(null)
                  }}
                  className={cn(
                    'group/card overflow-hidden transition-colors hover:border-border-strong',
                    isSelected && 'border-accent/70 ring-2 ring-accent/40',
                  )}
                >
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => openProject(project)}
                      className="block w-full text-left"
                    >
                      <div className="relative aspect-video overflow-hidden bg-cinema-stage">
                        <CoverImage url={project.coverUrl ?? null} priority={index < 4} />
                        {directorSessionsByProject[project.id] ? (
                          <span
                            data-testid={`editor-project-ai-badge-${project.id}`}
                            className={cn(
                              'absolute left-2 top-2 z-10 inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-semibold text-ivory',
                              directorSessionsByProject[project.id]?.status === 'running'
                                ? 'border-accent/70 bg-cinema-stage/90'
                                : 'border-warning/70 bg-cinema-stage/90',
                            )}
                          >
                            {directorSessionsByProject[project.id]?.status === 'running' ? (
                              <Loader2 className="h-3 w-3 animate-spin text-accent" />
                            ) : null}
                            {directorSessionsByProject[project.id]?.status === 'running'
                              ? 'IA editando'
                              : 'IA pausada'}
                          </span>
                        ) : null}
                        <span className="absolute bottom-2 left-2 rounded-md border border-border-soft/70 bg-cinema-stage/90 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-ivory">
                          {formatDuration(project.duration)}
                        </span>
                        <span className="absolute bottom-2 right-2 rounded-md border border-border-soft/70 bg-cinema-stage/90 px-2 py-0.5 font-mono text-xs font-semibold text-ivory">
                          {project.timeline.aspect}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      title={isSelected ? 'Desmarcar projeto' : 'Selecionar projeto'}
                      onClick={(event) => {
                        event.stopPropagation()
                        toggleSelected(project.id)
                      }}
                      className={cn(
                        'absolute left-2 top-2 z-10 flex h-7 w-7 items-center justify-center rounded-lg border transition-all',
                        isSelected
                          ? 'border-accent bg-accent text-on-accent opacity-100'
                          : 'border-border-strong bg-cinema-stage/85 text-ivory opacity-0 hover:border-ivory/70 group-hover/card:opacity-100',
                      )}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                    <span
                      title="Arraste para vincular a um cantor"
                      className="pointer-events-none absolute left-10 top-2 z-10 flex h-7 items-center rounded-lg border border-border-soft bg-cinema-stage/85 px-1.5 text-ivory opacity-0 transition-opacity group-hover/card:opacity-100"
                    >
                      <GripVertical className="h-3.5 w-3.5" />
                    </span>
                    <button
                      type="button"
                      title="Excluir projeto"
                      onClick={(event) => {
                        event.stopPropagation()
                        setDeleting(project)
                      }}
                      className="absolute right-2 top-2 z-10 flex h-8 w-8 items-center justify-center rounded-lg border border-border-soft bg-cinema-stage/85 text-ivory opacity-0 transition-opacity hover:border-danger hover:bg-danger hover:text-on-accent group-hover/card:opacity-100"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex items-start gap-2 px-3 py-3">
                    <button
                      type="button"
                      onClick={() => openProject(project)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-sm font-semibold text-ivory">{displayName(project)}</p>
                      {project.musicName &&
                      project.musicName.trim().toLowerCase() !== displayName(project).toLowerCase() ? (
                        <p className="mt-0.5 truncate text-xs text-muted">{project.musicName}</p>
                      ) : null}
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-2">
                        <span>{editedLabel(project.updatedAt)}</span>
                        {project.lastExportExists ? (
                          <span
                            data-testid={`editor-project-exported-badge-${project.id}`}
                            className="inline-flex items-center gap-1 font-medium text-success"
                          >
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden />
                            Já exportado
                          </span>
                        ) : null}
                      </div>
                    </button>

                    <div className="relative" onPointerDown={(event) => event.stopPropagation()}>
                      <button
                        type="button"
                        title="Mais opções"
                        onClick={() => setMenuId(menuOpen ? null : project.id)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-text"
                      >
                        <MoreHorizontal className="h-4 w-4" />
                      </button>
                      {menuOpen ? (
                        <div className="absolute right-0 z-10 mt-1 w-44 overflow-hidden rounded-xl border border-border bg-elevated shadow-card">
                          <button
                            type="button"
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-text hover:bg-hover"
                            onClick={() => {
                              setMenuId(null)
                              setRenaming(project)
                              setRenameValue(displayName(project))
                              setRenameChannelId(project.channelId ?? '')
                            }}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Editar / Cantor
                          </button>
                          <button
                            type="button"
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-danger hover:bg-hover"
                            onClick={() => {
                              setMenuId(null)
                              setDeleting(project)
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Excluir
                          </button>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </Card>
              )
            })}
          </div>
        </>
      )}

      <Modal
        open={creating}
        title="Novo projeto de edição"
        onClose={() => !busy && setCreating(false)}
        footer={
          <>
            <Button variant="secondary" disabled={busy} onClick={() => setCreating(false)}>
              Cancelar
            </Button>
            <Button
              disabled={busy || channels.length === 0 || !createChannelId.trim()}
              onClick={() => void confirmCreate()}
            >
              {busy ? 'Criando...' : 'Criar e abrir'}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div>
            <label htmlFor="editor-project-channel" className="mb-1.5 block text-xs font-medium text-muted">
              Cantor
            </label>
            {channels.length === 0 ? (
              <p className="rounded-xl border border-border-soft bg-elevated px-3 py-3 text-xs text-muted">
                Nenhum cantor cadastrado. Crie um canal em Canais antes de abrir o Editor.
              </p>
            ) : (
              <select
                id="editor-project-channel"
                value={createChannelId}
                onChange={(event) => setCreateChannelId(event.target.value)}
                className="h-11 w-full rounded-xl border border-border bg-input px-3.5 text-sm text-text focus:border-accent/50 focus:outline-none"
              >
                <option value="">Selecione o cantor...</option>
                {channels.map((channel) => (
                  <option key={channel.id} value={channel.id}>
                    {channel.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label htmlFor="editor-project-name" className="text-xs font-medium text-muted">
                Nome (música ou como preferir)
              </label>
              <button
                type="button"
                disabled={busy}
                onClick={() => void pickNameFromFolder()}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-semibold text-accent hover:bg-accent-subtle disabled:opacity-50"
              >
                <FolderOpen className="h-3.5 w-3.5" />
                Buscar da pasta
              </button>
            </div>
            <Input
              id="editor-project-name"
              value={createName}
              placeholder="Ex.: Quando Tudo Passar"
              onChange={(event) => setCreateName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void confirmCreate()
                }
              }}
              autoFocus
            />
            <p className="mt-1.5 text-xs text-muted-2">
              Escolha a pasta da música para preencher o nome automaticamente.
            </p>
          </div>
          <div>
            <p className="mb-2 text-xs font-medium text-muted">Formato</p>
            <div className="grid grid-cols-3 gap-2">
              {EDITOR_ASPECTS.map((aspect) => (
                <button
                  key={aspect}
                  type="button"
                  onClick={() => setCreateAspect(aspect)}
                  className={cn(
                    'rounded-xl border px-2 py-2.5 text-center transition-colors',
                    createAspect === aspect
                      ? 'border-accent/60 bg-accent-subtle text-accent'
                      : 'border-border-soft text-muted hover:border-border-strong hover:text-text',
                  )}
                >
                  <span className="block text-xs font-semibold">{aspect}</span>
                  <span className="mt-0.5 block text-xs opacity-80">{EDITOR_ASPECT_LABEL[aspect]}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      </Modal>

      <Modal
        open={Boolean(renaming)}
        title="Editar projeto e vincular cantor"
        onClose={() => setRenaming(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRenaming(null)}>
              Cancelar
            </Button>
            <Button onClick={() => void saveRename()}>Salvar</Button>
          </>
        }
      >
        <div className="space-y-4">
          <Input
            id="editor-project-rename"
            label="Nome do projeto"
            value={renameValue}
            onChange={(event) => setRenameValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                void saveRename()
              }
            }}
          />
          <div>
            <label htmlFor="editor-project-edit-channel" className="mb-1.5 block text-xs font-medium text-muted">
              Cantor vinculado
            </label>
            <select
              id="editor-project-edit-channel"
              value={renameChannelId}
              onChange={(event) => setRenameChannelId(event.target.value)}
              className="h-11 w-full rounded-xl border border-border bg-input px-3.5 text-sm text-text focus:border-accent/50 focus:outline-none"
            >
              <option value="">Sem cantor</option>
              {channels.map((channel) => (
                <option key={channel.id} value={channel.id}>
                  {channel.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleting)}
        title="Excluir projeto de edição?"
        message={
          deleting
            ? `Tem certeza que deseja excluir “${displayName(deleting)}”? A timeline e os assets serão removidos. Os arquivos originais no disco não são apagados.`
            : ''
        }
        confirmLabel="Excluir projeto"
        onConfirm={() => void confirmDelete()}
        onClose={() => setDeleting(null)}
      />

      <ConfirmDialog
        open={Boolean(deletingGroup)}
        title={
          deletingGroup && deletingGroup.projects.length === 1
            ? 'Excluir projeto de edição?'
            : 'Excluir projetos deste cantor?'
        }
        message={
          deletingGroup
            ? deletingGroup.projects.length === 1
              ? `Tem certeza que deseja excluir “${displayName(deletingGroup.projects[0])}”? A timeline e os assets serão removidos. Os arquivos originais no disco não são apagados.`
              : `Tem certeza que deseja excluir os ${deletingGroup.projects.length} projetos de “${deletingGroup.name}”? As timelines serão removidas. Os arquivos originais no disco não são apagados.`
            : ''
        }
        confirmLabel={
          deletingGroup && deletingGroup.projects.length === 1 ? 'Excluir projeto' : 'Excluir projetos'
        }
        onConfirm={() => void confirmDeleteGroup()}
        onClose={() => setDeletingGroup(null)}
      />
    </PageShell>
  )
}
