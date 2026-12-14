import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Context,
  type ReactNode,
} from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  closeProjectTab as reduceCloseProjectTab,
  openProjectInTabs,
  reconcileActiveProjects,
  type ActiveProjectsState,
} from '@shared/activeProjects'
import { isComfyBatchInProgress } from '@shared/comfy'
import { isExportJobInFlight } from '@shared/editor/exportJob'
import type { Channel, Project } from '@shared/types'
import { getAtlasApi } from '../lib/api'
import { onChannelsChanged } from '../lib/channelEvents'
import { readLipsyncProjectId, writeLipsyncProjectId } from '../lib/flowPromptSource'
import { onProjectsChanged } from '../lib/projectEvents'
import { useComfyQueue } from './useComfyQueue'
import { useOptionalEditorExport } from './useEditorExport'

const STORAGE_KEY = 'atlas.workspace.activeProjects.v1'
const CONTEXT_KEY = '__atlasActiveProjectContext__'

export type ProjectComfyStatus = {
  active: boolean
  done: number
  total: number
  hasError: boolean
}

export type ActiveProjectContextValue = {
  projects: Project[]
  channels: Channel[]
  openProjects: Project[]
  activeProjectId: string
  activeProject: Project | null
  loading: boolean
  selectProject: (projectId: string, options?: { syncRoute?: boolean }) => void
  closeTab: (projectId: string) => void
  refreshProjects: () => Promise<Project[]>
  comfyStatusFor: (projectId: string) => ProjectComfyStatus | null
  isProjectProtectedFromClose: (projectId: string) => boolean
  isEditorExportingForProject: (projectId: string) => boolean
  navigateToActiveTrack: (projectId?: string) => Promise<void>
  navigateToActiveEditor: (projectId?: string) => Promise<void>
}

function getActiveProjectContext(): Context<ActiveProjectContextValue | null> {
  const store = globalThis as Record<string, unknown>
  const existing = store[CONTEXT_KEY] as Context<ActiveProjectContextValue | null> | undefined
  if (existing) return existing
  const created = createContext<ActiveProjectContextValue | null>(null)
  store[CONTEXT_KEY] = created
  return created
}

const ActiveProjectContext = getActiveProjectContext()

function readStoredState(): ActiveProjectsState {
  const fallbackId = readLipsyncProjectId()
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) {
      return {
        openProjectIds: fallbackId ? [fallbackId] : [],
        activeProjectId: fallbackId,
      }
    }
    const parsed = JSON.parse(raw) as { openProjectIds?: unknown; activeProjectId?: unknown }
    const openProjectIds = Array.isArray(parsed?.openProjectIds)
      ? parsed.openProjectIds
          .filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0)
          .map((entry) => entry.trim())
      : []
    const activeProjectId =
      typeof parsed?.activeProjectId === 'string' && parsed.activeProjectId.trim()
        ? parsed.activeProjectId.trim()
        : fallbackId
    return { openProjectIds, activeProjectId }
  } catch {
    return {
      openProjectIds: fallbackId ? [fallbackId] : [],
      activeProjectId: fallbackId,
    }
  }
}

function writeStoredState(state: ActiveProjectsState): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    // armazenamento cheio ou indisponível
  }
  writeLipsyncProjectId(state.activeProjectId)
}

export function ActiveProjectProvider({ children }: { children: ReactNode }) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const location = useLocation()
  const comfyQueue = useComfyQueue()
  const editorExport = useOptionalEditorExport()

  const [projects, setProjects] = useState<Project[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [loading, setLoading] = useState(true)
  const [state, setState] = useState<ActiveProjectsState>(readStoredState)

  const pathnameRef = useRef(location.pathname)
  pathnameRef.current = location.pathname
  const stateRef = useRef(state)
  stateRef.current = state
  const projectsRef = useRef(projects)
  projectsRef.current = projects

  const busyProjectIds = useMemo(() => comfyQueue.activeProjectIds, [comfyQueue.activeProjectIds])
  const busySet = useMemo(() => new Set(busyProjectIds), [busyProjectIds])
  const busySetRef = useRef(busySet)
  busySetRef.current = busySet

  const comfyStatusByProject = useMemo(() => {
    const map = new Map<string, ProjectComfyStatus>()
    for (const view of comfyQueue.views) {
      const pid = view.batch.projectId?.trim()
      if (!pid) continue
      const active = isComfyBatchInProgress(view.batch.status)
      const prev = map.get(pid)
      if (!prev || (active && !prev.active)) {
        map.set(pid, {
          active,
          done: view.counts.done ?? 0,
          total: view.jobs.length,
          hasError: (view.counts.error ?? 0) > 0,
        })
      }
    }
    return map
  }, [comfyQueue.views])

  const refreshProjects = useCallback(async (): Promise<Project[]> => {
    try {
      const [projectList, channelList] = await Promise.all([
        api.projects.list({ projectType: 'music' }),
        api.channels.list({ channelType: 'music' }),
      ])
      setProjects(projectList)
      setChannels(channelList)
      setState((current) => {
        const reconciled = reconcileActiveProjects(
          current,
          projectList.map((entry) => entry.id),
          comfyQueue.activeProjectIds,
          readLipsyncProjectId(),
        )
        writeStoredState(reconciled)
        return reconciled
      })
      return projectList
    } catch {
      return projectsRef.current
    } finally {
      setLoading(false)
    }
  }, [api, comfyQueue.activeProjectIds])

  useEffect(() => {
    void refreshProjects()
  }, [refreshProjects])

  useEffect(() => {
    const unsubProjects = onProjectsChanged(() => {
      void refreshProjects()
    })
    const unsubChannels = onChannelsChanged(() => {
      void api.channels
        .list({ channelType: 'music' })
        .then(setChannels)
        .catch(() => undefined)
    })
    return () => {
      unsubProjects()
      unsubChannels()
    }
  }, [api, refreshProjects])

  // Mantém projetos que entram em geração no ComfyUI automaticamente visíveis na barra.
  useEffect(() => {
    if (projects.length === 0) return
    setState((current) => {
      const reconciled = reconcileActiveProjects(
        current,
        projects.map((entry) => entry.id),
        busyProjectIds,
        readLipsyncProjectId(),
      )
      if (
        reconciled.activeProjectId === current.activeProjectId &&
        reconciled.openProjectIds.length === current.openProjectIds.length &&
        reconciled.openProjectIds.every((id, index) => id === current.openProjectIds[index])
      ) {
        return current
      }
      writeStoredState(reconciled)
      return reconciled
    })
  }, [projects, busyProjectIds])

  const navigateToActiveTrack = useCallback(
    async (projectId?: string) => {
      const targetId = (projectId ?? stateRef.current.activeProjectId).trim()
      if (!targetId) {
        navigate('/musica/faixas')
        return
      }
      try {
        const tracks = await api.music.list()
        const linked = tracks.find((track) => track.projectId === targetId)
        if (linked) {
          navigate(`/musica/faixas/${linked.id}`)
          return
        }
      } catch {
        // fallback para a lista
      }
      navigate('/musica/faixas')
    },
    [api, navigate],
  )

  const navigateToActiveEditor = useCallback(
    async (projectId?: string) => {
      const targetId = (projectId ?? stateRef.current.activeProjectId).trim()
      if (!targetId) {
        navigate('/editor')
        return
      }
      try {
        const editorProjects = await api.editor.list()
        const linked = editorProjects.find((proj) => proj.musicProjectId === targetId)
        if (linked) {
          navigate(`/editor/${linked.id}`)
          return
        }
      } catch {
        // fallback para a lista
      }
      navigate('/editor')
    },
    [api, navigate],
  )

  const syncRouteForProject = useCallback(
    async (projectId: string) => {
      const pathname = pathnameRef.current
      if (!projectId) return
      if (/^\/musica\/faixas\/[^/]+/.test(pathname)) {
        await navigateToActiveTrack(projectId)
        return
      }
      if (/^\/editor\/[^/]+/.test(pathname)) {
        await navigateToActiveEditor(projectId)
        return
      }
      if (/^\/musica\/projetos\/[^/]+/.test(pathname)) {
        navigate(`/musica/projetos/${projectId}`)
      }
    },
    [navigate, navigateToActiveEditor, navigateToActiveTrack],
  )

  const selectProject = useCallback(
    (projectId: string, options?: { syncRoute?: boolean }) => {
      const id = projectId.trim()
      if (!id) return
      setState((current) => {
        const next = openProjectInTabs(current, id, busySetRef.current)
        if (
          next.activeProjectId === current.activeProjectId &&
          next.openProjectIds.length === current.openProjectIds.length &&
          next.openProjectIds.every((entry, idx) => entry === current.openProjectIds[idx])
        ) {
          return current
        }
        writeStoredState(next)
        return next
      })
      if (options?.syncRoute) {
        void syncRouteForProject(id)
      }
    },
    [syncRouteForProject],
  )

  const closeTab = useCallback(
    (projectId: string) => {
      const id = projectId.trim()
      if (!id) return
      const prevActive = stateRef.current.activeProjectId
      let nextActive = prevActive
      setState((current) => {
        const next = reduceCloseProjectTab(current, id, busySetRef.current)
        nextActive = next.activeProjectId
        writeStoredState(next)
        return next
      })
      if (prevActive === id && nextActive && nextActive !== prevActive) {
        void syncRouteForProject(nextActive)
      }
    },
    [syncRouteForProject],
  )

  const projectsById = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects])

  const openProjects = useMemo(
    () =>
      state.openProjectIds
        .map((id) => projectsById.get(id))
        .filter((entry): entry is Project => Boolean(entry)),
    [state.openProjectIds, projectsById],
  )

  const activeProject = useMemo(
    () => (state.activeProjectId ? (projectsById.get(state.activeProjectId) ?? null) : null),
    [state.activeProjectId, projectsById],
  )

  const comfyStatusFor = useCallback(
    (projectId: string): ProjectComfyStatus | null => comfyStatusByProject.get(projectId) ?? null,
    [comfyStatusByProject],
  )

  const isProjectProtectedFromClose = useCallback(
    (projectId: string) => busySet.has(projectId),
    [busySet],
  )

  const isEditorExportingForProject = useCallback(
    (projectId: string) => {
      if (!editorExport) return false
      const proj = projectsById.get(projectId)
      if (!proj) return false
      const normalized = proj.name.trim().toLowerCase()
      return Object.values(editorExport.jobs).some(
        (job) =>
          isExportJobInFlight(job) &&
          (job.projectId === projectId ||
            (normalized.length > 0 && job.projectName.trim().toLowerCase() === normalized)),
      )
    },
    [editorExport, projectsById],
  )

  const value = useMemo<ActiveProjectContextValue>(
    () => ({
      projects,
      channels,
      openProjects,
      activeProjectId: state.activeProjectId,
      activeProject,
      loading,
      selectProject,
      closeTab,
      refreshProjects,
      comfyStatusFor,
      isProjectProtectedFromClose,
      isEditorExportingForProject,
      navigateToActiveTrack,
      navigateToActiveEditor,
    }),
    [
      projects,
      channels,
      openProjects,
      state.activeProjectId,
      activeProject,
      loading,
      selectProject,
      closeTab,
      refreshProjects,
      comfyStatusFor,
      isProjectProtectedFromClose,
      isEditorExportingForProject,
      navigateToActiveTrack,
      navigateToActiveEditor,
    ],
  )

  return <ActiveProjectContext.Provider value={value}>{children}</ActiveProjectContext.Provider>
}

export function useActiveProject(): ActiveProjectContextValue {
  const ctx = useContext(ActiveProjectContext)
  if (!ctx) throw new Error('useActiveProject deve ser usado dentro de ActiveProjectProvider.')
  return ctx
}

export function useOptionalActiveProject(): ActiveProjectContextValue | null {
  return useContext(ActiveProjectContext)
}
