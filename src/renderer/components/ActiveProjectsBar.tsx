import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Check, FolderOpen, Loader2, Plus, Search, X } from 'lucide-react'
import { findProjectByFolder, isStudioProjectBarRoute } from '@shared/activeProjects'
import { MUSIC_LIPSYNC_PATH } from '@shared/workspaceCapabilities'
import { useActiveProject } from '../hooks/useActiveProject'
import { getAtlasApi } from '../lib/api'
import { notifyProjectsChanged } from '../lib/projectEvents'
import { cn } from '../lib/utils'
import { useToast } from './Toast'
import { ProductionNavigation } from './production/ProductionNavigation'
import { productionPath } from '@shared/productionCenter'
import { LayoutDashboard } from 'lucide-react'
import {
  EMPTY_PROJECT_FORM,
  ProjectEditorModal,
  folderNameFromPath,
  type ProjectFormValues,
} from './ProjectEditorModal'

function normalizePathKey(value: string): string {
  return value.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
}

function inferChannelFromFolder(
  folder: string,
  channels: Array<{ id: string; name: string; folderPath?: string | null }>,
): string | null {
  const target = normalizePathKey(folder)
  if (!target) return null
  let best: { id: string; len: number } | null = null
  for (const channel of channels) {
    const chFolder = channel.folderPath ? normalizePathKey(channel.folderPath) : ''
    if (!chFolder) continue
    if (target === chFolder || target.startsWith(`${chFolder}/`)) {
      if (!best || chFolder.length > best.len) {
        best = { id: channel.id, len: chFolder.length }
      }
    }
  }
  if (best) return best.id
  const parts = target.split('/').filter(Boolean)
  const parentName = parts.length >= 2 ? parts[parts.length - 2] : ''
  if (!parentName) return null
  return channels.find((entry) => entry.name.trim().toLowerCase() === parentName)?.id ?? null
}

/**
 * Faixa persistente da produção LipSync, disponível nas telas do Estúdio.
 * Abrir um vídeo no Editor ou uma faixa de áudio nunca adiciona uma aba.
 */
export function ActiveProjectsBar() {
  const location = useLocation()
  const navigate = useNavigate()
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  const {
    projects,
    channels,
    openProjects,
    activeProjectId,
    activeProject,
    openLipsyncProject,
    closeTab,
    refreshProjects,
    comfyStatusFor,
    isProjectProtectedFromClose,
  } = useActiveProject()

  const [pickerOpen, setPickerOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [createOpen, setCreateOpen] = useState(false)
  const [createForm, setCreateForm] = useState<ProjectFormValues>(EMPTY_PROJECT_FORM)
  const [createSaving, setCreateSaving] = useState(false)

  const pickerRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  const visible = isStudioProjectBarRoute(location.pathname) || Boolean(new URLSearchParams(location.search).get('producao') && (location.pathname.startsWith('/shorts') || location.pathname.startsWith('/canais')))

  const channelsById = useMemo(
    () => new Map(channels.map((channel) => [channel.id, channel])),
    [channels],
  )
  const openIds = useMemo(() => new Set(openProjects.map((entry) => entry.id)), [openProjects])

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase()
    const list = q
      ? projects.filter(
          (project) =>
            project.name.toLowerCase().includes(q) ||
            (project.channelName?.toLowerCase().includes(q) ?? false) ||
            (project.projectFolderPath?.toLowerCase().includes(q) ?? false),
        )
      : projects
    return list.slice(0, 40)
  }, [projects, query])

  useEffect(() => {
    if (!pickerOpen) return
    searchInputRef.current?.focus()
    function onPointerDown(event: MouseEvent) {
      if (pickerRef.current && !pickerRef.current.contains(event.target as Node)) {
        setPickerOpen(false)
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') setPickerOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [pickerOpen])

  if (!visible) return null

  const activeChannel = activeProject?.channelId
    ? (channelsById.get(activeProject.channelId) ?? null)
    : null

  function openForLipSync(id: string) {
    openLipsyncProject(id)
    if (location.pathname !== MUSIC_LIPSYNC_PATH) navigate(MUSIC_LIPSYNC_PATH)
  }

  function openNewProjectModal() {
    setPickerOpen(false)
    setCreateForm({
      ...EMPTY_PROJECT_FORM,
      channelId: activeProject?.channelId ?? '',
    })
    setCreateOpen(true)
  }

  async function handlePickFolder() {
    try {
      const folder = await api.dialog.selectFolder({
        title: 'Pasta exclusiva do projeto (imagens e áudios)',
      })
      if (!folder) return
      const existing = findProjectByFolder(projects, folder)
      if (existing) {
        push(
          `Esta pasta já pertence ao projeto “${existing.name}”. Abrindo o projeto existente para evitar mistura.`,
        )
        setCreateOpen(false)
        openForLipSync(existing.id)
        return
      }
      const inferredChannelId = inferChannelFromFolder(folder, channels)
      setCreateForm((current) => ({
        ...current,
        projectFolderPath: folder,
        name: current.name.trim() && current.projectFolderPath ? current.name : folderNameFromPath(folder),
        channelId: inferredChannelId ?? current.channelId,
      }))
    } catch (error) {
      pushError(error, 'Não foi possível selecionar a pasta.')
    }
  }

  async function handleCreateSubmit() {
    const name = createForm.name.trim()
    const folder = createForm.projectFolderPath.trim()
    if (!name) return
    if (folder) {
      const existing = findProjectByFolder(projects, folder)
      if (existing) {
        push(
          `Esta pasta já pertence ao projeto “${existing.name}”. Escolha outra pasta ou abra o projeto existente.`,
          'error',
        )
        return
      }
    }
    setCreateSaving(true)
    try {
      const created = await api.projects.create({
        name,
        description: createForm.description.trim(),
        projectType: 'music',
        channelId: createForm.channelId || null,
        projectFolderPath: folder || null,
      })
      notifyProjectsChanged()
      await refreshProjects()
      setCreateOpen(false)
      openForLipSync(created.id)
      push(`Projeto “${created.name}” aberto na barra.`, 'success')
    } catch (error) {
      pushError(error, 'Não foi possível criar o projeto.')
    } finally {
      setCreateSaving(false)
    }
  }

  return (
    <>
      <div
        data-testid="active-projects-bar"
        className="relative flex h-10 shrink-0 items-center gap-2 border-b border-border-soft bg-topbar/85 px-4 lg:px-7"
      >
        <div
          role="tablist"
          aria-label="Projetos em andamento"
          className="flex min-w-0 items-center gap-1 overflow-x-auto py-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {openProjects.length === 0 ? (
            <span className="px-1 text-xs text-muted">Nenhum projeto aberto</span>
          ) : (
            openProjects.map((project) => {
              const isActive = project.id === activeProjectId
              const channel = project.channelId ? (channelsById.get(project.channelId) ?? null) : null
              const comfy = comfyStatusFor(project.id)
              const isRunning = Boolean(comfy?.active)
              const locked = isProjectProtectedFromClose(project.id)
              const canClose = !locked
              const tooltipParts = [project.name]
              if (channel?.name) tooltipParts.push(channel.name)
              if (comfy?.active) tooltipParts.push(`ComfyUI ${comfy.done}/${comfy.total}`)
              if (project.projectFolderPath) tooltipParts.push(project.projectFolderPath)

              return (
                <div
                  key={project.id}
                  role="tab"
                  aria-selected={isActive}
                  title={tooltipParts.join(' · ')}
                  onMouseDown={(event) => {
                    if (event.button === 1 && canClose) {
                      event.preventDefault()
                      closeTab(project.id)
                    }
                  }}
                  className={cn(
                    'group flex h-7 shrink-0 items-center gap-1.5 rounded-lg border pl-2.5 pr-1.5 text-xs transition-colors',
                    isActive
                      ? 'border-border bg-card font-medium text-ivory'
                      : 'border-transparent text-muted hover:bg-hover/70 hover:text-text',
                  )}
                >
                  <button
                    type="button"
                    onClick={() => openLipsyncProject(project.id, { syncRoute: true })}
                    className="flex min-w-0 items-center gap-2 text-left focus-visible:outline-none"
                  >
                    {isRunning ? (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin text-accent" aria-hidden />
                    ) : (
                      <span
                        className={cn(
                          'h-2 w-2 shrink-0 rounded-full',
                          !channel?.color && (isActive ? 'bg-accent' : 'bg-muted-2'),
                        )}
                        style={channel?.color ? { backgroundColor: channel.color } : undefined}
                        aria-hidden
                      />
                    )}
                    <span className="max-w-[168px] truncate">{project.name}</span>
                    {comfy?.active ? (
                      <span className="font-mono text-xs tabular-nums text-accent">
                        {comfy.done}/{comfy.total}
                      </span>
                    ) : null}
                  </button>
                  {canClose ? (
                    <button
                      type="button"
                      aria-label={`Fechar aba ${project.name}`}
                      title="Fechar da barra (não apaga o projeto)"
                      onClick={(event) => {
                        event.stopPropagation()
                        closeTab(project.id)
                      }}
                      className={cn(
                        'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted transition-colors hover:bg-hover hover:text-text',
                        !isActive && 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100',
                      )}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  ) : null}
                </div>
              )
            })
          )}
        </div>

        <div ref={pickerRef} className="relative shrink-0">
          <button
            type="button"
            data-testid="active-projects-add-button"
            aria-expanded={pickerOpen}
            aria-haspopup="dialog"
            title="Abrir ou criar um projeto no LipSync"
            onClick={() => {
              setQuery('')
              setPickerOpen((open) => !open)
            }}
            className={cn(
              'inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-xs font-medium transition-colors',
              pickerOpen
                ? 'border-accent/50 bg-accent/10 text-ivory'
                : 'border-border-soft bg-card/60 text-muted hover:border-border hover:bg-hover hover:text-text',
            )}
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Projetos</span>
          </button>

          {pickerOpen ? (
            <div
              role="dialog"
              aria-label="Abrir projeto no LipSync"
              className="atlas-pop [--pop-origin:top_left] absolute left-0 top-[calc(100%+6px)] z-50 w-80 overflow-hidden rounded-xl border border-border-soft bg-elevated shadow-popover"
            >
              <div className="border-b border-border-soft p-2.5">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                  <input
                    ref={searchInputRef}
                    type="text"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Buscar projeto ou artista…"
                    className="h-8 w-full rounded-lg border border-border bg-input pl-8 pr-2.5 text-xs text-text placeholder:text-muted-2 focus:border-accent/60 focus:outline-none"
                  />
                </div>
              </div>

              <div className="max-h-72 overflow-y-auto p-1.5">
                {filteredProjects.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-muted">
                    Nenhum projeto encontrado.
                  </p>
                ) : (
                  <ul className="space-y-0.5">
                    {filteredProjects.map((project) => {
                      const isActive = project.id === activeProjectId
                      const isOpen = openIds.has(project.id)
                      const channel = project.channelId
                        ? (channelsById.get(project.channelId) ?? null)
                        : null
                      const comfy = comfyStatusFor(project.id)
                      return (
                        <li key={project.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setPickerOpen(false)
                              openForLipSync(project.id)
                            }}
                            className={cn(
                              'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors',
                              isActive
                                ? 'bg-accent/12 text-ivory'
                                : 'text-text hover:bg-hover',
                            )}
                          >
                            <span
                              className={cn(
                                'h-2 w-2 shrink-0 rounded-full',
                                !channel?.color && 'bg-muted-2',
                              )}
                              style={channel?.color ? { backgroundColor: channel.color } : undefined}
                              aria-hidden
                            />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium">
                                {project.name}
                              </span>
                              <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-muted">
                                {channel?.name ? <span className="truncate">{channel.name}</span> : null}
                                {project.projectFolderPath ? (
                                  <span className="inline-flex items-center gap-1 truncate text-muted-2">
                                    <FolderOpen className="h-3 w-3 shrink-0" aria-hidden />
                                    pasta vinculada
                                  </span>
                                ) : null}
                              </span>
                            </span>
                            {comfy?.active ? (
                              <span className="shrink-0 font-mono text-xs tabular-nums text-accent">
                                {comfy.done}/{comfy.total}
                              </span>
                            ) : isActive ? (
                              <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                            ) : isOpen ? (
                              <span className="shrink-0 text-xs text-muted-2">Aberto</span>
                            ) : null}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>

              <div className="border-t border-border-soft p-2">
                <button
                  type="button"
                  onClick={openNewProjectModal}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-accent/40 py-1.5 text-xs font-semibold text-accent transition-colors hover:bg-accent/10"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Novo projeto
                </button>
              </div>
            </div>
          ) : null}
        </div>

        {activeProject ? <button type="button" className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border px-2 py-1.5 text-xs font-medium text-text hover:bg-hover" title={`Abrir central de ${activeProject.name}`} onClick={() => navigate(productionPath(activeProject.id))}>
          <LayoutDashboard className="h-3.5 w-3.5 text-accent" aria-hidden/> Central do projeto
        </button> : null}

        {activeProject ? (
          <div className="ml-auto hidden min-w-0 items-center gap-2 text-xs text-muted lg:flex">
            {activeChannel?.name ? (
              <span className="truncate">{activeChannel.name}</span>
            ) : null}
            {activeProject.projectFolderPath ? (
              <span
                className="max-w-[260px] truncate font-mono text-xs text-muted-2"
                title={activeProject.projectFolderPath}
              >
                {activeProject.projectFolderPath}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <ProductionNavigation />

      <ProjectEditorModal
        open={createOpen}
        projectType="music"
        channels={channels}
        editing={null}
        form={createForm}
        saving={createSaving}
        onChange={(patch) => setCreateForm((current) => ({ ...current, ...patch }))}
        onPickFolder={() => void handlePickFolder()}
        onClose={() => {
          if (!createSaving) setCreateOpen(false)
        }}
        onSubmit={() => void handleCreateSubmit()}
      />
    </>
  )
}
