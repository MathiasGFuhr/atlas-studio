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
  recoverLegacyLipsyncTabs,
  type ActiveProjectsState,
} from '@shared/activeProjects'
import { isComfyBatchInProgress } from '@shared/comfy'
import { productionPath, productionOrigin, productionTab } from '@shared/productionCenter'
import { MUSIC_FLOW_STUDIO_PATH, MUSIC_LIPSYNC_PATH } from '@shared/workspaceCapabilities'
import type { Channel, Project } from '@shared/types'
import { getAtlasApi } from '../lib/api'
import { onChannelsChanged } from '../lib/channelEvents'
import { readLipsyncProjectId, writeLipsyncProjectId } from '../lib/flowPromptSource'
import { onProjectsChanged } from '../lib/projectEvents'
import { useComfyQueue } from './useComfyQueue'
import { EMPTY_LIPSYNC_TABS, persistLipsyncTabs, readLegacyTabs, readLipsyncTabs } from '../lib/lipsyncProjectTabs'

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
  openLipsyncProject: (projectId: string, options?: { syncRoute?: boolean }) => void
  closeTab: (projectId: string) => void
  refreshProjects: () => Promise<Project[]>
  comfyStatusFor: (projectId: string) => ProjectComfyStatus | null
  isProjectProtectedFromClose: (projectId: string) => boolean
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
  try { return readLipsyncTabs(window.localStorage) ?? EMPTY_LIPSYNC_TABS } catch { return EMPTY_LIPSYNC_TABS }
}

function writeStoredState(state: ActiveProjectsState): void {
  try { persistLipsyncTabs(window.localStorage, state) } catch { /* armazenamento indisponível */ }
  writeLipsyncProjectId(state.activeProjectId)
}

export function ActiveProjectProvider({ children }: { children: ReactNode }) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const location = useLocation()
  const comfyQueue = useComfyQueue()

  const [projects, setProjects] = useState<Project[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [loading, setLoading] = useState(true)
  const [state, setState] = useState<ActiveProjectsState>(readStoredState)
  const migrationPendingRef = useRef(true)
  const initializedRef = useRef(false)
  if (!initializedRef.current) {
    initializedRef.current = true
    try { migrationPendingRef.current = readLipsyncTabs(window.localStorage) === null } catch { migrationPendingRef.current = false }
  }
  const migrationPromiseRef = useRef<Promise<ActiveProjectsState> | null>(null)
  const refreshSeq = useRef(0)

  const pathnameRef = useRef(location.pathname)
  pathnameRef.current = location.pathname
  const searchRef = useRef(location.search)
  searchRef.current = location.search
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
    const seq = ++refreshSeq.current
    try {
      const [projectList, channelList] = await Promise.all([
        api.projects.list({ projectType: 'music' }),
        api.channels.list({ channelType: 'music' }),
      ])
      if (seq !== refreshSeq.current) return projectList
      setProjects(projectList)
      setChannels(channelList)
      let recovered: ActiveProjectsState | null = null
      if (migrationPendingRef.current) {
        if (!migrationPromiseRef.current) {
          const legacy = readLegacyTabs(window.localStorage, readLipsyncProjectId())
          migrationPromiseRef.current = legacy.openProjectIds.length || legacy.activeProjectId
            ? Promise.all([api.lipSyncRefs.list({ status: 'active' }), api.comfy.list()])
            .then(([refs, views]) => recoverLegacyLipsyncTabs(
              legacy,
              refs,
              new Set(views.flatMap(view => view.jobs.filter(job => job.status === 'done' && job.outputPath).map(job => job.refId))),
            ))
            .catch(error => { migrationPromiseRef.current = null; throw error })
            : Promise.resolve(EMPTY_LIPSYNC_TABS)
        }
        recovered = await migrationPromiseRef.current
      }
      if (seq !== refreshSeq.current) return projectList
      const migrate = migrationPendingRef.current
      migrationPendingRef.current = false
      setState((current) => {
        const reconciled = reconcileActiveProjects(
          migrate && recovered ? recovered : current,
          projectList.map((entry) => entry.id),
          [...busySetRef.current],
        )
        writeStoredState(reconciled)
        return reconciled
      })
      return projectList
    } catch {
      return projectsRef.current
    } finally {
      if (seq === refreshSeq.current) setLoading(false)
    }
  }, [api])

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
    if (migrationPendingRef.current || projects.length === 0) return
    setState((current) => {
      const reconciled = reconcileActiveProjects(
        current,
        projects.map((entry) => entry.id),
        busyProjectIds,
      )
      if (
        reconciled.activeProjectId === current.activeProjectId &&
        reconciled.openProjectIds.length === current.openProjectIds.length &&
        reconciled.openProjectIds.every((id, index) => id === current.openProjectIds[index]) &&
        JSON.stringify(reconciled.automaticProjectIds ?? []) === JSON.stringify(current.automaticProjectIds ?? [])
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
          navigate(productionOrigin(`/musica/faixas/${linked.id}`,targetId))
          return
        }
      } catch {
        // fallback para a lista
      }
      navigate(productionPath(targetId,'cuts'))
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
        const snapshot = await api.projects.productionGet(targetId)
        const linked = snapshot.data.editorProjectId ?? (snapshot.editors.length === 1 ? snapshot.editors[0]!.id : null)
        if (linked) {
          navigate(productionOrigin(`/editor/${linked}`,targetId))
          return
        }
      } catch {
        // fallback para a lista
      }
      navigate(productionPath(targetId,'editor'))
    },
    [api, navigate],
  )

  const syncRouteForProject = useCallback(
    async (projectId: string) => {
      const pathname = pathnameRef.current
      if (pathname === MUSIC_LIPSYNC_PATH) {
        const origin = new URLSearchParams(searchRef.current).get('producao') ?? ''
        if (origin !== projectId) {
          navigate(projectId ? productionOrigin(MUSIC_LIPSYNC_PATH, projectId) : MUSIC_LIPSYNC_PATH)
        }
        return
      }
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
        navigate(productionPath(projectId, productionTab(new URLSearchParams(searchRef.current).get('aba'))))
        return
      }
      if (pathname === MUSIC_FLOW_STUDIO_PATH) {
        navigate(productionPath(projectId,'flow')); return
      }
      if (new URLSearchParams(searchRef.current).has('producao') && (pathname.startsWith('/shorts') || pathname.startsWith('/canais'))) navigate(productionPath(projectId,'publication'))
    },
    [navigate, navigateToActiveEditor, navigateToActiveTrack],
  )

  const openLipsyncProject = useCallback(
    (projectId: string, options?: { syncRoute?: boolean }) => {
      const id = projectId.trim()
      if (!id) return
      migrationPendingRef.current = false
      setState((current) => {
        const next = openProjectInTabs(current, id, busySetRef.current)
        if (
          next.activeProjectId === current.activeProjectId &&
          next.openProjectIds.length === current.openProjectIds.length &&
          next.openProjectIds.every((entry, idx) => entry === current.openProjectIds[idx]) &&
          JSON.stringify(next.automaticProjectIds ?? []) === JSON.stringify(current.automaticProjectIds ?? [])
        ) {
          return current
        }
        writeStoredState(next)
        return next
      })
      const origin = new URLSearchParams(searchRef.current).get('producao')
      const switchedLipsync = pathnameRef.current === MUSIC_LIPSYNC_PATH && origin !== id
      if (options?.syncRoute !== false && (options?.syncRoute || switchedLipsync)) {
        void syncRouteForProject(id)
      }
    },
    [syncRouteForProject],
  )

  const closeTab = useCallback(
    (projectId: string) => {
      const id = projectId.trim()
      if (!id) return
      const current = stateRef.current
      const next = reduceCloseProjectTab(current, id, busySetRef.current)
      if (next === current) return
      stateRef.current = next
      setState(next)
      writeStoredState(next)
      if (current.activeProjectId === id && next.activeProjectId !== id) {
        void syncRouteForProject(next.activeProjectId)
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

  const value = useMemo<ActiveProjectContextValue>(
    () => ({
      projects,
      channels,
      openProjects,
      activeProjectId: state.activeProjectId,
      activeProject,
      loading,
      openLipsyncProject,
      closeTab,
      refreshProjects,
      comfyStatusFor,
      isProjectProtectedFromClose,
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
      openLipsyncProject,
      closeTab,
      refreshProjects,
      comfyStatusFor,
      isProjectProtectedFromClose,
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
