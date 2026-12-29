import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { AlertTriangle, Check, Clapperboard, FolderOpen, Loader2, Plus, Trash2, X } from 'lucide-react'
import type { FlowMusicPlan } from '../../shared/flowMusic'
import {
  inferLiveDirectorCutVocalists,
  resolveLiveDirectorPerformanceRig,
  tightenLiveDirectionForLipSync,
  type LiveDirectorBackgroundTask,
  type LiveDirectorConceptProposal,
  type LiveDirectorProjectPlan,
  type LiveDirectorReference,
  type LiveDirectorReferenceRole,
  type LiveDirectorVocalistSlot,
  type LiveDirectorWorkspaceSnapshot,
} from '../../shared/liveDirector/contracts'
import type { NeuralChatProvider } from '../../shared/neural/contracts'
import type { MusicTrack } from '../../shared/musicAnalysis'
import type { ProjectCatalogCovers } from '../../shared/projectCatalogCover'
import type { Channel, Project } from '../../shared/types'
import { PageShell } from '../components/PageShell'
import { AmbientLight, AttentionLine } from '../components/aiStudio/studio/studioScoreParts'
import type { FlowEditorRailTab } from '../components/flow/FlowLeftRail'
import { LiveDirectorCatalog } from '../components/liveDirector/LiveDirectorCatalog'
import { LiveDirectorCreateModal } from '../components/liveDirector/LiveDirectorCreateModal'
import { LiveDirectorDirectionStep } from '../components/liveDirector/LiveDirectorDirectionStep'
import {
  LiveDirectorFlowGuide,
  type LiveDirectorFlowSendTarget,
} from '../components/liveDirector/LiveDirectorFlowGuide'
import {
  LiveDirectorFlowStudio,
  type LiveDirectorRejectedImageEvent,
} from '../components/liveDirector/LiveDirectorFlowStudio'
import { LiveDirectorLipSyncStudio } from '../components/liveDirector/LiveDirectorLipSyncStudio'
import { LiveDirectorMusicStep } from '../components/liveDirector/LiveDirectorMusicStep'
import { LiveDirectorNeuralDrawer } from '../components/liveDirector/LiveDirectorNeuralDrawer'
import { LiveDirectorStageStep } from '../components/liveDirector/LiveDirectorStageStep'
import {
  LiveDirectorTopBar,
  type LiveDirectorStepId,
  type LiveDirectorStepMeta,
} from '../components/liveDirector/LiveDirectorTopBar'
import { getAtlasApi } from '../lib/api'
import { groupProjectCatalog, projectCatalogGroupKey } from '../lib/projectCatalogGroups'

function cleanError(err: unknown, fallback: string): string {
  if (!(err instanceof Error) || !err.message) return fallback
  return err.message.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '').trim() || fallback
}

function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function describeArtistFormation(cast: LiveDirectorWorkspaceSnapshot['artistCast']): string {
  if (!cast) return ''
  if (cast.bandMembers.length > 0) return `${cast.bandMembers.length} integrante(s) na banda`
  if (cast.formationType === 'band' || cast.bandSheetPath) {
    return cast.bandSheetPath ? 'Banda oficial (BandSheet anexada)' : 'Formação em banda'
  }
  return 'Artista solo'
}

export function LiveDirectorPage() {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const artistKeyParam = searchParams.get('cantor')
  const selectedProjectId = searchParams.get('show') ?? ''

  const [projects, setProjects] = useState<Project[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [loadingCatalog, setLoadingCatalog] = useState(true)
  const [coverResults, setCoverResults] = useState<{ scope: string; byId: ProjectCatalogCovers }>({
    scope: '',
    byId: {},
  })
  const [showCreateProject, setShowCreateProject] = useState(false)
  const [newProjectName, setNewProjectName] = useState('')
  const [newProjectChannelId, setNewProjectChannelId] = useState('')
  const [newProjectSecondaryChannelId, setNewProjectSecondaryChannelId] = useState('')
  const [newProjectLyrics, setNewProjectLyrics] = useState('')
  const [tracks, setTracks] = useState<MusicTrack[]>([])
  const [selectedTrackId, setSelectedTrackId] = useState('')
  const [musicPlan, setMusicPlan] = useState<FlowMusicPlan | null>(null)
  const [musicProgress, setMusicProgress] = useState<string | null>(null)
  const [workspace, setWorkspace] = useState<LiveDirectorWorkspaceSnapshot | null>(null)
  const [step, setStep] = useState<LiveDirectorStepId>('music')
  const [flowStudioTarget, setFlowStudioTarget] = useState<{
    batchId: string | null
    tab: FlowEditorRailTab
    nonce: number
  }>({ batchId: null, tab: 'images', nonce: 0 })
  const [autoStartFlow, setAutoStartFlow] = useState<boolean>(() => {
    try {
      const saved = window.localStorage.getItem('atlas:liveDirector:autoStartFlow')
      return saved === null ? true : saved === '1'
    } catch {
      return true
    }
  })

  function toggleAutoStartFlow(next: boolean) {
    setAutoStartFlow(next)
    try {
      window.localStorage.setItem('atlas:liveDirector:autoStartFlow', next ? '1' : '0')
    } catch {
      /* storage opcional */
    }
  }

  const [provider, setProvider] = useState<NeuralChatProvider>('antigravity')
  const [language, setLanguage] = useState<'pt' | 'en' | 'es' | 'auto'>('pt')
  const [maxCutSec, setMaxCutSec] = useState<number>(15)
  const [userBrief, setUserBrief] = useState('')
  const [extraNotes, setExtraNotes] = useState('')
  const [selectedScene, setSelectedScene] = useState<{ layer: 'A' | 'B'; id: string } | null>(null)
  const [refineText, setRefineText] = useState('')
  const [previews, setPreviews] = useState<Record<string, string>>({})
  const [localBusyState, setLocalBusyState] = useState<{ projectId: string | null; key: string } | null>(null)
  const [backgroundTasks, setBackgroundTasks] = useState<LiveDirectorBackgroundTask[]>([])
  const [separatingInstrumental, setSeparatingInstrumental] = useState(false)
  const [instrumentalError, setInstrumentalError] = useState('')
  const [neuralDrawerOpen, setNeuralDrawerOpen] = useState(false)
  const [neuralPrefill, setNeuralPrefill] = useState('')
  const [neuralPrefillImage, setNeuralPrefillImage] = useState<{
    sceneNumber: number
    version: number
    filePath: string
  } | null>(null)
  const [rejectedPromptBar, setRejectedPromptBar] = useState<{
    event: LiveDirectorRejectedImageEvent
    thumbUrl: string | null
    reason: string
    scope: 'artist' | 'user' | 'project'
    saving: boolean
  } | null>(null)
  const [loadingProject, setLoadingProject] = useState(false)
  const [deleteTarget, setDeleteTarget] = useState<Project | null>(null)
  const [deletingShow, setDeletingShow] = useState(false)
  const [deleteError, setDeleteError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const loadSeqRef = useRef(0)
  const preserveNoticeOnSwitchRef = useRef(false)
  const activeProjectIdRef = useRef(selectedProjectId)
  activeProjectIdRef.current = selectedProjectId
  const requestedPreviewPathsRef = useRef<Set<string>>(new Set())
  const silentSyncInFlightRef = useRef(false)
  const silentSyncQueuedRef = useRef(false)

  const setBusy = useCallback((nextKey: string | null, scopedProjectId?: string | null) => {
    const targetPid = scopedProjectId === undefined ? activeProjectIdRef.current || null : scopedProjectId
    setLocalBusyState((curr) => {
      if (nextKey) return { projectId: targetPid, key: nextKey }
      if (!curr) return null
      if (scopedProjectId !== undefined && curr.projectId !== scopedProjectId) return curr
      return null
    })
  }, [])

  const runningTasksForShow = useMemo(
    () => backgroundTasks.filter((t) => t.projectId === selectedProjectId && t.status === 'running'),
    [backgroundTasks, selectedProjectId],
  )
  const activeTasksByProjectId = useMemo(() => {
    const map: Record<string, LiveDirectorBackgroundTask[]> = {}
    for (const task of backgroundTasks) {
      if (task.status !== 'running') continue
      if (!map[task.projectId]) map[task.projectId] = []
      map[task.projectId]!.push(task)
    }
    return map
  }, [backgroundTasks])
  const effectiveSeparatingInstrumental =
    separatingInstrumental || runningTasksForShow.some((t) => t.kind === 'instrumental')
  const primaryRemoteTask = runningTasksForShow.find((t) => t.kind !== 'instrumental') ?? null
  const localBusyForShow =
    localBusyState && (!localBusyState.projectId || localBusyState.projectId === selectedProjectId)
      ? localBusyState.key
      : null
  const busy = localBusyForShow ?? primaryRemoteTask?.busyKey ?? null
  const effectiveMusicProgress =
    musicProgress ?? (runningTasksForShow.find((t) => t.kind === 'analyze')?.label ?? null)

  const refreshActiveShowSilently = useCallback(
    async (projectId: string) => {
      if (!projectId || activeProjectIdRef.current !== projectId) return
      try {
        const ws = await api.liveDirector.getWorkspace(projectId)
        if (activeProjectIdRef.current !== projectId) return
        setWorkspace(ws)
        if (ws.musicPlan) {
          setMusicPlan(ws.musicPlan)
          setMaxCutSec(ws.musicPlan.maxCutSec)
        }
        setSelectedScene((curr) => {
          if (curr) return curr
          const firstA = ws.plan.direction?.layerA[0]
          return firstA ? { layer: 'A', id: firstA.id } : null
        })
      } catch {
        /* mantém estado atual em caso de leitura concorrente */
      }
    },
    [api],
  )

  // Hidrata e acompanha em tempo real TODAS as tarefas em andamento do Live Director no processo principal.
  useEffect(() => {
    let active = true
    if (typeof api.liveDirector.listTasks === 'function') {
      void api.liveDirector
        .listTasks()
        .then((tasks) => {
          if (active && Array.isArray(tasks)) {
            setBackgroundTasks(tasks.filter((t) => t.status === 'running'))
          }
        })
        .catch(() => undefined)
    }
    const unsubscribe =
      typeof api.liveDirector.onTaskEvent === 'function'
        ? api.liveDirector.onTaskEvent((task) => {
            if (!active) return
            setBackgroundTasks((prev) => {
              const filtered = prev.filter((item) => !(item.projectId === task.projectId && item.kind === task.kind))
              return task.status === 'running' ? [...filtered, task] : filtered
            })
            if (task.projectId !== activeProjectIdRef.current) return
            if (task.status === 'completed') {
              if (task.kind === 'instrumental') {
                setSeparatingInstrumental(false)
                setInstrumentalError('')
              }
              if (task.kind === 'flow_send') {
                setFlowStudioTarget((prev) => ({ ...prev, nonce: prev.nonce + 1 }))
              }
              void refreshActiveShowSilently(task.projectId)
              if (task.message) setNotice(task.message)
            } else if (task.status === 'failed') {
              if (task.kind === 'instrumental') {
                setSeparatingInstrumental(false)
                if (task.error) setInstrumentalError(task.error)
              }
              if (task.error) setError(task.error)
            }
          })
        : undefined
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [api, refreshActiveShowSilently])

  // Carrega lista de projetos musicais e canais/cantores disponíveis (com avatar real para a galeria).
  useEffect(() => {
    let active = true
    setLoadingCatalog(true)
    void Promise.all([api.projects.list({ workspace: 'music' }), api.channels.list({ channelType: 'music' })])
      .then(([list, channelList]) => {
        if (!active) return
        setProjects(list)
        setChannels(channelList)
      })
      .catch(() => {
        if (active) setError('Não foi possível listar os cantores e shows musicais.')
      })
      .finally(() => {
        if (active) setLoadingCatalog(false)
      })
    return () => {
      active = false
    }
  }, [api])

  const catalogGroups = useMemo(() => groupProjectCatalog(projects, channels), [projects, channels])
  const selectedCatalogGroup = useMemo(
    () => (artistKeyParam !== null ? catalogGroups.find((g) => g.key === artistKeyParam) ?? null : null),
    [catalogGroups, artistKeyParam],
  )
  const catalogScope = artistKeyParam ?? ''

  // Carrega capas reais dos shows apenas para o cantor aberto na galeria (igual à tela Projetos).
  useEffect(() => {
    if (selectedProjectId || !selectedCatalogGroup?.projects.length || typeof api.projects.catalogCovers !== 'function') {
      return
    }
    let cancelled = false
    const ids = selectedCatalogGroup.projects.map((p) => p.id)
    void (async () => {
      try {
        for (let i = 0; i < ids.length; i += 12) {
          if (cancelled) break
          const covers = await api.projects.catalogCovers(ids.slice(i, i + 12))
          if (cancelled) break
          setCoverResults((prev) => ({
            scope: catalogScope,
            byId: { ...(prev.scope === catalogScope ? prev.byId : {}), ...covers },
          }))
        }
      } catch {
        /* prévia ausente não bloqueia o catálogo */
      }
    })()
    return () => {
      cancelled = true
    }
  }, [api, catalogScope, selectedCatalogGroup, selectedProjectId])

  const loadProjectState = useCallback(
    async (projectId: string) => {
      if (!projectId) return
      const seq = ++loadSeqRef.current
      setLoadingProject(true)
      setError('')
      try {
        const [trackList, wsInitial] = await Promise.all([
          api.music.list({ projectId }),
          api.liveDirector.getWorkspace(projectId),
        ])
        if (seq !== loadSeqRef.current) return
        let ws = wsInitial
        if (ws.plan.flowLinks.referencesBatchId || ws.plan.flowLinks.framesBatchId || ws.plan.flowLinks.videosBatchId) {
          const synced = await api.liveDirector.syncFlowApproved(projectId).catch(() => null)
          if (seq !== loadSeqRef.current) return
          if (synced) ws = synced.workspace
        }
        const refreshedProjects = await api.projects.list({ workspace: 'music' })
        if (seq !== loadSeqRef.current) return
        setProjects(refreshedProjects)
        setTracks(trackList)
        setWorkspace(ws)
        if (Array.isArray(ws.activeTasks)) {
          setBackgroundTasks((prev) => [
            ...prev.filter((t) => t.projectId !== projectId),
            ...ws.activeTasks!.filter((t) => t.status === 'running'),
          ])
        }
        const ready =
          ws.providers.find((p) => p.id === 'antigravity' && p.ready) ??
          ws.providers.find((p) => p.ready)
        if (ready) setProvider(ready.id)
        const trackId =
          ws.plan.trackId && trackList.some((t) => t.id === ws.plan.trackId)
            ? ws.plan.trackId
            : trackList[0]?.id ?? ''
        setSelectedTrackId(trackId)
        setUserBrief(ws.plan.concept?.userBrief ?? '')
        const firstA = ws.plan.direction?.layerA[0]
        setSelectedScene(firstA ? { layer: 'A', id: firstA.id } : null)
        if (ws.musicPlan && ws.musicPlan.trackId === trackId) {
          setMusicPlan(ws.musicPlan)
          setMaxCutSec(ws.musicPlan.maxCutSec)
        } else if (trackId) {
          const snap = await api.flowVideo.getMusicPlan(projectId, trackId).catch(() => null)
          if (seq !== loadSeqRef.current) return
          setMusicPlan(snap?.plan ?? null)
        } else {
          setMusicPlan(null)
        }
      } catch (err) {
        if (seq !== loadSeqRef.current) return
        setError(err instanceof Error ? err.message : 'Não foi possível carregar o Live Director deste projeto.')
      } finally {
        if (seq === loadSeqRef.current) setLoadingProject(false)
      }
    },
    [api],
  )

  useEffect(() => {
    if (!selectedProjectId) {
      ++loadSeqRef.current
      setLoadingProject(false)
      setWorkspace(null)
      setTracks([])
      setSelectedTrackId('')
      setMusicPlan(null)
      setSelectedScene(null)
      return
    }
    // Zera imediatamente qualquer estado do projeto anterior para nunca misturar dados entre shows.
    setSeparatingInstrumental(false)
    setRejectedPromptBar(null)
    setWorkspace(null)
    setTracks([])
    setSelectedTrackId('')
    setMusicPlan(null)
    setSelectedScene(null)
    setUserBrief('')
    setExtraNotes('')
    setRefineText('')
    setFlowStudioTarget((prev) => ({ batchId: null, tab: 'images', nonce: prev.nonce + 1 }))
    if (preserveNoticeOnSwitchRef.current) {
      preserveNoticeOnSwitchRef.current = false
    } else {
      setNotice('')
    }
    void loadProjectState(selectedProjectId)
  }, [selectedProjectId, loadProjectState])

  useEffect(() => {
    if (!selectedProjectId || !selectedTrackId) {
      setMusicPlan(null)
      return
    }
    if (workspace?.musicPlan && workspace.musicPlan.trackId === selectedTrackId) {
      setMusicPlan(workspace.musicPlan)
      return
    }
    let active = true
    void api.flowVideo
      .getMusicPlan(selectedProjectId, selectedTrackId)
      .then((snap) => {
        if (active) setMusicPlan(snap?.plan ?? null)
      })
      .catch(() => {
        if (active) setMusicPlan(null)
      })
    return () => {
      active = false
    }
  }, [api, selectedProjectId, selectedTrackId, workspace?.musicPlan])

  // Limpa cache de previews em memória ao trocar de show (evita vazamento de base64 entre shows).
  useEffect(() => {
    requestedPreviewPathsRef.current.clear()
    setPreviews({})
  }, [selectedProjectId])

  // Prévia de imagens locais das referências importadas e das fichas oficiais do cantor/banda (sem loop O(N²)).
  useEffect(() => {
    const pathsToLoad: string[] = []
    for (const ref of workspace?.plan.references ?? []) {
      if (ref.filePath) pathsToLoad.push(ref.filePath)
    }
    const cast = workspace?.artistCast
    if (cast?.characterSheetPath) pathsToLoad.push(cast.characterSheetPath)
    if (cast?.primaryPhotoPath) pathsToLoad.push(cast.primaryPhotoPath)
    if (cast?.bandSheetPath) pathsToLoad.push(cast.bandSheetPath)
    const secondaryCast = workspace?.secondaryArtistCast
    if (secondaryCast?.characterSheetPath) pathsToLoad.push(secondaryCast.characterSheetPath)
    if (secondaryCast?.primaryPhotoPath) pathsToLoad.push(secondaryCast.primaryPhotoPath)

    let active = true
    for (const imgPath of pathsToLoad) {
      if (requestedPreviewPathsRef.current.has(imgPath)) continue
      requestedPreviewPathsRef.current.add(imgPath)
      void api.dialog
        .readImageDataUrl(imgPath)
        .then((url) => {
          if (active && url) setPreviews((prev) => (prev[imgPath] === url ? prev : { ...prev, [imgPath]: url }))
        })
        .catch(() => {
          requestedPreviewPathsRef.current.delete(imgPath)
        })
    }
    return () => {
      active = false
    }
  }, [api, workspace?.plan.references, workspace?.artistCast, workspace?.secondaryArtistCast])

  const plan = workspace?.plan ?? null
  const activeTrack = useMemo(() => tracks.find((t) => t.id === selectedTrackId) ?? null, [tracks, selectedTrackId])
  const activeProvider = workspace?.providers.find((p) => p.id === provider) ?? null

  const updatePlanLocal = useCallback((nextPlan: LiveDirectorProjectPlan) => {
    setWorkspace((prev) => (prev ? { ...prev, plan: nextPlan } : prev))
  }, [])

  const persistPlan = useCallback(
    async (nextPlan: LiveDirectorProjectPlan, okMsg?: string) => {
      try {
        const saved = await api.liveDirector.savePlan(nextPlan.projectId, nextPlan)
        if (activeProjectIdRef.current !== nextPlan.projectId) return
        setWorkspace((prev) => (prev ? { ...prev, plan: saved } : prev))
        if (okMsg) setNotice(okMsg)
      } catch (err) {
        if (activeProjectIdRef.current === nextPlan.projectId) {
          setError(cleanError(err, 'Não foi possível salvar as alterações do show.'))
        }
      }
    },
    [api],
  )

  const handleSelectTrack = useCallback(
    async (nextTrackId: string) => {
      setSelectedTrackId(nextTrackId)
      if (!selectedProjectId || !nextTrackId) return
      const targetProjectId = selectedProjectId
      const targetTrack = tracks.find((t) => t.id === nextTrackId)
      if (plan && targetTrack && plan.trackId !== nextTrackId) {
        try {
          await api.liveDirector.savePlan(targetProjectId, {
            ...plan,
            trackId: nextTrackId,
            trackName: targetTrack.name,
            durationSec: targetTrack.duration,
          })
          const fresh = await api.liveDirector.getWorkspace(targetProjectId)
          if (activeProjectIdRef.current !== targetProjectId) return
          setWorkspace(fresh)
          setMusicPlan(fresh.musicPlan)
        } catch {
          /* mantém seleção local caso o save falhe */
        }
      }
    },
    [api, plan, selectedProjectId, tracks],
  )

  function openCreateShowModal(preferredChannelId: string | null) {
    setNewProjectName('')
    setNewProjectLyrics('')
    setNewProjectChannelId(preferredChannelId ?? '')
    setNewProjectSecondaryChannelId('')
    setShowCreateProject(true)
  }

  function goToArtistsGallery() {
    setError('')
    setNotice('')
    setSearchParams({})
  }

  function goToArtistShows(groupKey: string) {
    setError('')
    setNotice('')
    setSearchParams({ cantor: groupKey })
  }

  function openShowInStudio(project: Project, groupKey?: string) {
    const key = groupKey ?? projectCatalogGroupKey(project)
    setStep('music')
    setSearchParams({ cantor: key, show: project.id })
  }

  function selectShowById(projectId: string) {
    if (!projectId) return
    const target = projects.find((p) => p.id === projectId)
    const key = target ? projectCatalogGroupKey(target) : artistKeyParam ?? 'unassigned'
    setSearchParams({ cantor: key, show: projectId })
  }

  async function createMusicProject() {
    const name = newProjectName.trim()
    if (!name || busy) return
    setBusy('create_project')
    setError('')
    setNotice('')
    try {
      const created = await api.projects.create({
        name,
        projectType: 'music',
        channelId: newProjectChannelId || null,
        workspace: 'music',
      })
      if (newProjectLyrics.trim()) {
        await api.projects.update(created.id, { songLyrics: newProjectLyrics.trim() })
      }
      const cleanSecondaryId =
        newProjectSecondaryChannelId && newProjectSecondaryChannelId !== newProjectChannelId
          ? newProjectSecondaryChannelId
          : null
      if (cleanSecondaryId) {
        const wsInit = await api.liveDirector.getWorkspace(created.id)
        await api.liveDirector.savePlan(created.id, {
          ...wsInit.plan,
          secondaryChannelId: cleanSecondaryId,
        })
      }
      const list = await api.projects.list({ workspace: 'music' })
      setProjects(list)
      setNewProjectName('')
      setNewProjectSecondaryChannelId('')
      setNewProjectLyrics('')
      setShowCreateProject(false)
      setStep('music')
      preserveNoticeOnSwitchRef.current = true
      const secondaryChName = cleanSecondaryId
        ? channels.find((c) => c.id === cleanSecondaryId)?.name ?? null
        : null
      setNotice(
        secondaryChName
          ? `Novo show em dueto "${created.name}" (feat. ${secondaryChName}) criado! Agora clique em "Subir" para escolher o MP3/WAV da música.`
          : `Novo show "${created.name}" criado 100% zerado! Agora clique em "Subir" para escolher o MP3/WAV da música.`,
      )
      setSearchParams({ cantor: projectCatalogGroupKey(created), show: created.id })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível criar o projeto musical.')
    } finally {
      setBusy(null)
    }
  }

  async function changeProjectChannel(channelId: string) {
    if (!selectedProjectId || busy) return
    setBusy('change_channel')
    setError('')
    setNotice('')
    try {
      const nextChannelId = channelId || null
      const channelChanged = nextChannelId !== (plan?.channelId ?? null)
      const hadStaleContent = Boolean(
        channelChanged &&
          plan &&
          (plan.concept ||
            plan.conceptProposals.length > 0 ||
            plan.direction ||
            plan.references.some((r) => !r.filePath)),
      )
      await api.projects.update(selectedProjectId, { channelId: nextChannelId })
      if (plan) {
        const nextSecondaryId =
          plan.secondaryChannelId && plan.secondaryChannelId === nextChannelId ? null : (plan.secondaryChannelId ?? null)
        await api.liveDirector.savePlan(
          selectedProjectId,
          hadStaleContent
            ? {
                ...plan,
                channelId: nextChannelId,
                secondaryChannelId: nextSecondaryId,
                concept: null,
                conceptProposals: [],
                references: plan.references.filter((r) => r.source === 'uploaded' && Boolean(r.filePath)),
                direction: null,
                flowLinks: { referencesBatchId: null, framesBatchId: null, videosBatchId: null, batchMaps: [] },
              }
            : { ...plan, channelId: nextChannelId, secondaryChannelId: nextSecondaryId },
        )
      }
      if (hadStaleContent) setSelectedScene(null)
      const [list, ws] = await Promise.all([
        api.projects.list({ workspace: 'music' }),
        api.liveDirector.getWorkspace(selectedProjectId),
      ])
      setProjects(list)
      setWorkspace(ws)
      setSearchParams(
        { cantor: nextChannelId ? `channel:${nextChannelId}` : 'unassigned', show: selectedProjectId },
        { replace: true },
      )
      const cast = ws.artistCast
      const resetNote = hadStaleContent
        ? ' Conceito e prompts do cantor anterior foram limpos — clique em "Propor 3 conceitos com IA" para gerar para este cantor.'
        : ''
      setNotice(
        cast
          ? cast.hasProfile
            ? `Cantor "${cast.stageName}" vinculado (${describeArtistFormation(cast)}).${resetNote}`
            : `Canal "${cast.stageName}" vinculado (sem ficha de identidade cadastrada ainda — você pode subir fotos prontas na Etapa 2).${resetNote}`
          : 'Cantor desvinculado deste projeto.',
      )
    } catch (err) {
      setError(cleanError(err, 'Não foi possível alterar o cantor deste projeto.'))
    } finally {
      setBusy(null)
    }
  }

  async function changeSecondaryChannel(secondaryId: string) {
    if (!selectedProjectId || !plan || busy) return
    const nextSecondaryId = secondaryId && secondaryId !== (plan.channelId ?? '') ? secondaryId : null
    if (nextSecondaryId === (plan.secondaryChannelId ?? null)) return
    setBusy('change_secondary_channel')
    setError('')
    setNotice('')
    try {
      const nextChannelObj = nextSecondaryId ? channels.find((c) => c.id === nextSecondaryId) ?? null : null
      const cleanedRefs = nextSecondaryId
        ? plan.references.filter((r) => r.role !== 'co_singer' || r.source === 'uploaded')
        : plan.references.filter((r) => r.role !== 'co_singer' || (r.source === 'uploaded' && Boolean(r.filePath)))
      let nextAssignments = nextSecondaryId ? { ...(plan.cutVocalAssignments ?? {}) } : undefined
      if (nextSecondaryId && musicPlan && selectedProject?.songLyrics?.trim()) {
        const inferred = inferLiveDirectorCutVocalists({
          lyrics: selectedProject.songLyrics,
          cuts: musicPlan.cuts,
          primarySingerName: workspace?.artistCast?.stageName,
          secondarySingerName: nextChannelObj?.name,
          existingAssignments: plan.cutVocalAssignments,
          overwriteExisting: Boolean(plan.secondaryChannelId && plan.secondaryChannelId !== nextSecondaryId),
        })
        nextAssignments = inferred.assignments
      }
      await api.liveDirector.savePlan(selectedProjectId, {
        ...plan,
        secondaryChannelId: nextSecondaryId,
        references: cleanedRefs,
        cutVocalAssignments: nextAssignments,
      })
      const ws = await api.liveDirector.getWorkspace(selectedProjectId)
      setWorkspace(ws)
      const secCast = ws.secondaryArtistCast ?? null
      setNotice(
        secCast
          ? secCast.hasProfile
            ? `Modo Dueto ativado com "${secCast.stageName}"! As duas CharacterSheets foram vinculadas — clique em "Completar kit" ou "Propor 3 conceitos" para incluir os dois no palco.`
            : `2º cantor "${secCast.stageName}" vinculado em modo Dueto (sem CharacterSheet cadastrada ainda — você pode subir fotos prontas na Etapa 2).`
          : '2º cantor removido — show voltou ao modo solo.',
      )
    } catch (err) {
      setError(cleanError(err, 'Não foi possível alterar o 2º cantor deste show.'))
    } finally {
      setBusy(null)
    }
  }

  function changeCutVocalist(cutNumber: number, slot: LiveDirectorVocalistSlot | '') {
    if (!plan) return
    const nextAssignments: Record<number, LiveDirectorVocalistSlot> = { ...(plan.cutVocalAssignments ?? {}) }
    if (!slot) {
      delete nextAssignments[cutNumber]
    } else {
      nextAssignments[cutNumber] = slot
    }
    const nextDirection = plan.direction
      ? {
          ...plan.direction,
          layerA: plan.direction.layerA.map((s) =>
            s.cutNumber === cutNumber && s.requiresLipSync
              ? { ...s, vocalist: slot || 'primary' }
              : s,
          ),
        }
      : null
    void persistPlan({
      ...plan,
      cutVocalAssignments: nextAssignments,
      direction: nextDirection,
    })
  }

  function autoDetectCutVocalistsFromLyrics(overrideLyrics?: string) {
    if (!plan || !musicPlan) return
    const lyrics = overrideLyrics ?? selectedProject?.songLyrics ?? ''
    const res = inferLiveDirectorCutVocalists({
      lyrics,
      cuts: musicPlan.cuts,
      primarySingerName: workspace?.artistCast?.stageName,
      secondarySingerName: workspace?.secondaryArtistCast?.stageName,
      existingAssignments: plan.cutVocalAssignments,
      overwriteExisting: true,
    })
    if (!res.hasSpeakerTags) {
      setNotice(
        `Nenhuma marcação de cantor encontrada na letra. Use [Nome], [${workspace?.artistCast?.stageName ?? 'Cantor 1'}], [${workspace?.secondaryArtistCast?.stageName ?? 'Cantor 2'}] ou [Juntos] na letra.`,
      )
      return
    }
    const nextDirection = plan.direction
      ? {
          ...plan.direction,
          layerA: plan.direction.layerA.map((s) =>
            s.requiresLipSync && res.assignments[s.cutNumber]
              ? { ...s, vocalist: res.assignments[s.cutNumber] }
              : s,
          ),
        }
      : null
    void persistPlan(
      {
        ...plan,
        cutVocalAssignments: res.assignments,
        direction: nextDirection,
      },
      res.matchedCount > 0
        ? `Divisão de dueto detectada automaticamente pela letra em ${res.matchedCount} corte(s)!`
        : 'Marcações lidas na letra, mas nenhum trecho bateu com os cortes atuais — ajuste manualmente ao lado de cada corte.',
    )
  }

  async function saveProjectLyrics(nextLyrics: string) {
    if (!selectedProjectId || busy) return
    setBusy('save_lyrics')
    setError('')
    try {
      await api.projects.update(selectedProjectId, { songLyrics: nextLyrics.trim() || '' })
      const updatedProjects = await api.projects.list({ workspace: 'music' })
      setProjects(updatedProjects)
      if (plan && musicPlan && workspace?.secondaryArtistCast && nextLyrics.trim()) {
        autoDetectCutVocalistsFromLyrics(nextLyrics)
      } else {
        setNotice('Letra oficial salva neste show.')
      }
    } catch (err) {
      setError(cleanError(err, 'Não foi possível salvar a letra da música.'))
    } finally {
      setBusy(null)
    }
  }

  async function clearStaleConcept(reproposeAfter: boolean) {
    if (!plan || !selectedProjectId || busy) return
    setBusy(reproposeAfter ? 'concepts' : 'clear_concept')
    setError('')
    setNotice('')
    try {
      const cleared: LiveDirectorProjectPlan = {
        ...plan,
        concept: null,
        conceptProposals: [],
        references: plan.references.filter((r) => r.source === 'uploaded' && Boolean(r.filePath)),
        direction: null,
        flowLinks: { referencesBatchId: null, framesBatchId: null, videosBatchId: null, batchMaps: [] },
      }
      const saved = await api.liveDirector.savePlan(selectedProjectId, cleared)
      setSelectedScene(null)
      setWorkspace((prev) => (prev ? { ...prev, plan: saved } : prev))
      if (reproposeAfter && selectedTrackId && musicPlan && activeProvider?.ready) {
        const next = await api.liveDirector.proposeConcepts({
          projectId: selectedProjectId,
          trackId: selectedTrackId,
          provider,
          ...(userBrief.trim() ? { userBrief: userBrief.trim() } : {}),
        })
        setWorkspace(next)
        const name = next.artistCast?.stageName
        setNotice(
          `${next.plan.conceptProposals.length} novos conceitos gerados${name ? ` para ${name}` : ''}. Escolha um abaixo para aplicar os prompts compatíveis.`,
        )
      } else {
        setNotice('Conceito e prompts anteriores limpos. Agora gere novos conceitos compatíveis com o cantor selecionado.')
      }
    } catch (err) {
      setError(cleanError(err, 'Não foi possível limpar e regerar os conceitos deste show.'))
    } finally {
      setBusy(null)
    }
  }

  async function importTrack() {
    if (!selectedProjectId || busy) return
    const targetProjectId = selectedProjectId
    setBusy('import_track', targetProjectId)
    setError('')
    setNotice('')
    try {
      const filePath = await api.dialog.selectAudio({ projectId: targetProjectId })
      if (!filePath) return
      const res = await api.liveDirector.importTrack({
        projectId: targetProjectId,
        filePath,
        autoSeparateInstrumental: true,
      })
      const [updatedTracks, updatedProjects] = await Promise.all([
        api.music.list({ projectId: targetProjectId }),
        api.projects.list({ workspace: 'music' }),
      ])
      if (activeProjectIdRef.current !== targetProjectId) return
      setTracks(updatedTracks)
      setProjects(updatedProjects)
      setWorkspace(res.workspace)
      setMusicPlan(res.workspace.musicPlan)
      setSelectedTrackId(res.trackId)
      const willAutoSeparate =
        res.workspace.demucsAvailable && res.workspace.plan.instrumentalAudio.status !== 'ready'
      setNotice(
        willAutoSeparate
          ? `Música "${res.trackName}" importada! Separando Áudio 2 (sem vocal) automaticamente em segundo plano — você já pode analisar os cortes ou trocar de aba.`
          : `Música "${res.trackName}" importada! Downloads vinculados à própria pasta da música: ${res.folderPath}`,
      )
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(cleanError(err, 'Não foi possível importar a música.'))
      }
    } finally {
      setBusy(null, targetProjectId)
    }
  }

  async function chooseProjectFolder() {
    if (!selectedProjectId || busy) return
    setBusy('choose_folder')
    setError('')
    setNotice('')
    try {
      const picked = await api.dialog.selectFolder({
        projectId: selectedProjectId,
        title: 'Escolher pasta do show (onde as imagens serão baixadas)',
      })
      if (!picked) return
      await api.projects.update(selectedProjectId, { projectFolderPath: picked })
      const updatedProjects = await api.projects.list({ workspace: 'music' })
      setProjects(updatedProjects)
      setNotice(`Pasta do show atualizada: ${picked}`)
    } catch (err) {
      setError(cleanError(err, 'Não foi possível alterar a pasta do show.'))
    } finally {
      setBusy(null)
    }
  }

  async function analyzeMusic() {
    if (!selectedProjectId || !selectedTrackId || busy) return
    const targetProjectId = selectedProjectId
    const targetTrackId = selectedTrackId
    setBusy('analyze', targetProjectId)
    setMusicProgress(`Analisando áudio original, letra e cortes naturais (teto até ${maxCutSec}s)…`)
    setError('')
    setNotice('')
    try {
      const next = await api.liveDirector.analyzeMusic({
        projectId: targetProjectId,
        trackId: targetTrackId,
        language,
        maxCutSec,
        autoSeparateInstrumental: true,
      })
      if (activeProjectIdRef.current !== targetProjectId) return
      setWorkspace(next)
      if (next.musicPlan) setMusicPlan(next.musicPlan)
      const analyzed = next.musicPlan
      setNotice(
        analyzed
          ? `Análise concluída (teto ${analyzed.maxCutSec}s): ${analyzed.cuts.length} cortes naturais (${analyzed.bpm ? `${analyzed.bpm} BPM` : 'BPM estimado'}).`
          : 'Análise concluída.',
      )
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(err instanceof Error ? err.message : 'Falha na análise musical.')
      }
    } finally {
      setMusicProgress(null)
      setBusy(null, targetProjectId)
    }
  }

  async function proposeConcepts() {
    if (!selectedProjectId || !selectedTrackId || busy) return
    const targetProjectId = selectedProjectId
    setBusy('concepts', targetProjectId)
    setError('')
    setNotice('')
    try {
      const next = await api.liveDirector.proposeConcepts({
        projectId: targetProjectId,
        trackId: selectedTrackId,
        provider,
        ...(userBrief.trim() ? { userBrief: userBrief.trim() } : {}),
      })
      if (activeProjectIdRef.current !== targetProjectId) return
      setWorkspace(next)
      setNotice(`${next.plan.conceptProposals.length} conceitos de show sugeridos. Escolha um para montar o palco e as referências.`)
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(err instanceof Error ? err.message : 'Não foi possível propor conceitos de show.')
      }
    } finally {
      setBusy(null, targetProjectId)
    }
  }

  async function applyProposal(proposal: LiveDirectorConceptProposal) {
    if (!plan || busy) return
    setBusy('apply_concept')
    setError('')
    try {
      // Preserva apenas referências enviadas manualmente pelo usuário (nunca imagens flow_generated do conceito anterior).
      const uploadedRefs = plan.references.filter((r) => r.source === 'uploaded' && Boolean(r.filePath))
      const uploadedRoles = new Set(uploadedRefs.map((r) => r.role))
      const plannedRefs: LiveDirectorReference[] = proposal.suggestedReferences
        .filter((item) => !uploadedRoles.has(item.role))
        .map((item, idx) => ({
          id: `ref-${Date.now().toString(36)}-${idx}`,
          role: item.role,
          label: item.label,
          prompt: item.prompt,
          filePath: null,
          source: 'flow_planned',
          approved: false,
        }))
      const conceptChanged = proposal.id !== plan.concept?.id
      const stageSuggestion = proposal.suggestedReferences.find((r) => r.role === 'stage')?.prompt ?? ''
      const inferredRig = resolveLiveDirectorPerformanceRig(
        {
          atmosphere: proposal.atmosphere,
          wardrobeSummary: proposal.wardrobeSummary,
          micRig: proposal.micRig,
          singerInstrument: proposal.singerInstrument,
        },
        stageSuggestion,
      )
      await persistPlan(
        {
          ...plan,
          concept: {
            id: proposal.id,
            title: proposal.title,
            venue: proposal.venue,
            atmosphere: proposal.atmosphere,
            wardrobeSummary: proposal.wardrobeSummary,
            bandLineup: proposal.bandLineup,
            lightingPalette: proposal.lightingPalette,
            userBrief: userBrief.trim(),
            approved: true,
            micRig: inferredRig.micRig,
            singerInstrument: inferredRig.singerInstrument,
          },
          references: [...uploadedRefs, ...plannedRefs],
          ...(conceptChanged ? { direction: null } : {}),
        },
        conceptChanged
          ? `Conceito "${proposal.title}" aplicado com ${plannedRefs.length} referências base. Gere as pranchas e o Palco com Todos primeiro e depois crie a Direção na Etapa 3 já ancorada neste palco.`
          : `Conceito "${proposal.title}" aplicado com ${plannedRefs.length} prompts de referência prontos para o Atlas Flow.`,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível aplicar o conceito.')
    } finally {
      setBusy(null)
    }
  }

  async function uploadReferences() {
    if (!plan || busy) return
    setBusy('upload_refs')
    setError('')
    try {
      const paths = await api.dialog.selectImages({ projectId: plan.projectId })
      if (!paths.length) return
      const added: LiveDirectorReference[] = paths.map((filePath, idx) => {
        const baseName = filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || `Referência ${idx + 1}`
        const lower = baseName.toLowerCase()
        const role: LiveDirectorReferenceRole = /microf|\bmic\b/.test(lower)
          ? 'microphone'
          : /cenario|venue|local/.test(lower)
            ? 'venue'
            : /palco|stage|arena/.test(lower)
              ? 'stage'
              : /banda|band|musico/.test(lower)
                ? 'band'
                : /guit|viol|bater|inst/.test(lower)
                  ? 'instrument'
                  : /plateia|crowd|public/.test(lower)
                    ? 'audience'
                    : /duet|feat|participa|cantor.?2|singer.?2|co.?singer/.test(lower)
                      ? 'co_singer'
                      : 'singer'
        return {
          id: `ref-up-${Date.now().toString(36)}-${idx}`,
          role,
          label: baseName,
          prompt: '',
          filePath,
          source: 'uploaded',
          approved: true,
        }
      })
      await persistPlan(
        {
          ...plan,
          concept:
            plan.concept ??
            {
              id: `concept-${Date.now().toString(36)}`,
              title: `Show ao Vivo — ${plan.projectName}`,
              venue: userBrief.trim() || 'Palco definido pelas imagens de referência importadas',
              atmosphere: 'Show ao vivo cinematográfico multicâmera',
              wardrobeSummary: 'Conforme referências importadas',
              bandLineup: 'Cantor(a) e banda conforme referências',
              lightingPalette: 'Iluminação dinâmica reagindo à música',
              userBrief: userBrief.trim(),
              approved: true,
            },
          references: [...plan.references, ...added],
        },
        `${added.length} imagem(ns) de referência adicionada(s).`,
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível importar imagens.')
    } finally {
      setBusy(null)
    }
  }

  async function generateDirection() {
    if (!selectedProjectId || !selectedTrackId || busy) return
    const targetProjectId = selectedProjectId
    setBusy('direction', targetProjectId)
    setError('')
    setNotice('')
    try {
      const next = await api.liveDirector.generateDirection({
        projectId: targetProjectId,
        trackId: selectedTrackId,
        provider,
        ...(extraNotes.trim() ? { extraNotes: extraNotes.trim() } : {}),
      })
      if (activeProjectIdRef.current !== targetProjectId) return
      setWorkspace(next)
      const firstA = next.plan.direction?.layerA[0]
      if (firstA) setSelectedScene({ layer: 'A', id: firstA.id })
      setNotice(
        `Direção criada: ${next.plan.direction?.layerA.length ?? 0} cortes na Camada A (100% LipSync) + ${next.plan.direction?.layerB.length ?? 0} cenas de show na Camada B.`,
      )
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(err instanceof Error ? err.message : 'Não foi possível gerar a direção em duas camadas.')
      }
    } finally {
      setBusy(null, targetProjectId)
    }
  }

  async function refineSelectedScene() {
    if (!plan || !selectedScene || !refineText.trim() || busy) return
    const targetProjectId = plan.projectId
    setBusy('refine', targetProjectId)
    setError('')
    setNotice('')
    try {
      const next = await api.liveDirector.refineScene({
        projectId: targetProjectId,
        provider,
        layer: selectedScene.layer,
        sceneId: selectedScene.id,
        instruction: refineText.trim(),
      })
      if (activeProjectIdRef.current !== targetProjectId) return
      setWorkspace(next)
      setRefineText('')
      setNotice('Cena ajustada cirurgicamente sem alterar o restante do show.')
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(err instanceof Error ? err.message : 'Não foi possível ajustar esta cena.')
      }
    } finally {
      setBusy(null, targetProjectId)
    }
  }

  async function applyStandardReferenceKit() {
    if (!plan || busy) return
    setBusy('kit_refs')
    setError('')
    setNotice('')
    try {
      const cast = workspace?.artistCast ?? null
      const secondaryCast = workspace?.secondaryArtistCast ?? null
      const isDuet = Boolean(secondaryCast)
      const artistName = cast?.stageName || 'the lead singer'
      const coArtistName = secondaryCast?.stageName || ''
      const concept = plan.concept
      const venue = concept?.venue || userBrief.trim() || 'an atmospheric outdoor live concert stage at golden hour'
      const lighting = concept?.lightingPalette || 'warm golden-hour natural sunlight transitioning into intimate amber stage lights'
      const wardrobe = concept?.wardrobeSummary || concept?.bandLineup || 'organic tailored live concert wardrobe matching the show aesthetic'
      const hasBand = Boolean(cast?.formationType === 'band' || cast?.bandSheetPath || (cast?.bandMembers.length ?? 0) > 0)
      const tattoosNote = cast?.distinctiveMarks
        ? ` Preserve exact permanent tattoos and distinctive marks faithfully (NEVER mirror or flip): ${cast.distinctiveMarks}.`
        : ''
      const coTattoosNote = secondaryCast?.distinctiveMarks
        ? ` Preserve exact permanent tattoos and distinctive marks faithfully (NEVER mirror or flip): ${secondaryCast.distinctiveMarks}.`
        : ''
      const stamp = Date.now().toString(36)
      const rig = resolveLiveDirectorPerformanceRig(concept)
      const stageSingerAction =
        rig.singerInstrument === 'acoustic_guitar'
          ? 'plays his acoustic guitar on a leather strap while singing into the attached custom stage microphone mounted on a fixed center-stage stand'
          : rig.singerInstrument === 'electric_guitar'
            ? 'plays his electric guitar on a strap while singing into the attached custom stage microphone mounted on a fixed center-stage stand'
            : rig.micRig === 'stand_fixed'
              ? 'sings (vocals only, NO guitar) into the attached custom stage microphone mounted on a fixed center-stage stand'
              : 'sings (vocals only, NO guitar) holding the attached custom wireless handheld microphone in hand (NO mic stand)'
      const duetStageLine =
        rig.micRig === 'stand_fixed'
          ? `At front stage side-by-side in locked positions, ${artistName} (viewer-left front mark, matching Singer 1 Look CharacterSheet strictly) and ${coArtistName} (viewer-right front mark, matching Singer 2 Look CharacterSheet strictly) sing together in live duet into matching custom stage microphones mounted on fixed stands (NEVER swap sides or blend their identities).`
          : `At front stage side-by-side in locked positions, ${artistName} (viewer-left front mark, matching Singer 1 Look CharacterSheet strictly) and ${coArtistName} (viewer-right front mark, matching Singer 2 Look CharacterSheet strictly) sing together in live duet holding matching custom wireless handheld microphones in hand (NO mic stands, NEVER swap sides or blend their identities).`
      const kit: LiveDirectorReference[] = [
        {
          id: `ref-sheet-singer-${stamp}`,
          role: 'singer',
          label: `CharacterSheet · ${artistName} (Look do Show)`,
          prompt: `Photorealistic multi-view studio CharacterSheet turnaround of ${artistName} on a pure clean white studio background (#FFFFFF). Show four aligned full-clarity views side by side: full-body front view, three-quarter standing view, side profile view, and crisp chest-up close-up portrait. Match the attached official CharacterSheet strictly for exact facial identity, hair/beard, age, skin tone, and body proportions.${tattoosNote} Dress ${artistName} in the exact live concert show outfit: ${wardrobe}. Even soft studio lighting, zero stage background, ultra-sharp editorial wardrobe texture, 35mm photography.`,
          filePath: null,
          source: 'flow_planned',
          approved: false,
        },
        ...(isDuet
          ? [
              {
                id: `ref-sheet-cosinger-${stamp}`,
                role: 'co_singer' as const,
                label: `CharacterSheet · ${coArtistName} (2º Cantor · Look do Show)`,
                prompt: `Photorealistic multi-view studio CharacterSheet turnaround of ${coArtistName} on a pure clean white studio background (#FFFFFF). Show four aligned full-clarity views side by side: full-body front view, three-quarter standing view, side profile view, and crisp chest-up close-up portrait. Match the attached official CharacterSheet of ${coArtistName} strictly for exact facial identity, hair/beard, age, skin tone, and body proportions.${coTattoosNote} Dress ${coArtistName} in a coordinated yet distinct live concert duet outfit matching the show aesthetic: ${wardrobe}. Even soft studio lighting, zero stage background, ultra-sharp editorial wardrobe texture, 35mm photography.`,
                filePath: null,
                source: 'flow_planned' as const,
                approved: false,
              },
            ]
          : []),
        ...(hasBand
          ? [
              {
                id: `ref-sheet-band-${stamp}`,
                role: 'band' as const,
                label: `CharacterSheet · Banda de ${artistName} (Look do Show)`,
                prompt: `Photorealistic studio Band CharacterSheet on a pure clean white studio background (#FFFFFF), showing the exact official band members and instruments from the attached BandSheet in coordinated live concert wardrobe (${wardrobe}). Present the full band standing cleanly spaced in full-body front view plus upper-body detail framing so every musician's face, hair, outfit, and instrument are unmistakably readable. Match the attached official BandSheet strictly without inventing extra musicians. Soft even studio lighting, pure white backdrop, zero stage clutter, 35mm photography.`,
                filePath: null,
                source: 'flow_planned' as const,
                approved: false,
              },
            ]
          : []),
        {
          id: `ref-sheet-mic-${stamp}`,
          role: 'microphone',
          label: 'CharacterSheet · Microfone Personalizado (Fundo Branco)',
          prompt: `Photorealistic studio product CharacterSheet of ONLY a custom vintage-meets-modern live concert stage microphone designed for this show (brushed aged bronze and matte dark steel body with subtly engraved metallic mesh grille and refined low-profile mount). Show four clean orthographic product angles arranged neatly on a PURE SOLID WHITE STUDIO BACKGROUND (#FFFFFF): front view, three-quarter angle, side profile, and macro close-up of the capsule grille. ONLY the microphone — NO hands, NO people, NO singer, NO stage, NO cables or clutter, pure solid white background, crisp studio product photography.`,
          filePath: null,
          source: 'flow_planned' as const,
          approved: false,
        },
        {
          id: `ref-sheet-venue-${stamp}`,
          role: 'venue',
          label: 'Cenário / Local do Show (Palco Base)',
          prompt: `Photorealistic wide architectural establishing photograph of the concert venue and stage ready for the show: ${venue}. Show the complete stage geometry, deck materials, surrounding landscape/architecture, seating layout, and lighting setup in the exact concert atmosphere: ${lighting}. EMPTY stage set — NO singer, NO musicians, NO crowd yet, establishing pure spatial geography, stage proportions, and lighting mood, 24mm cinematic architectural concert photography.`,
          filePath: null,
          source: 'flow_planned' as const,
          approved: false,
        },
        {
          id: `ref-master-stage-${stamp}`,
          role: 'stage',
          label: isDuet
            ? `Palco com Todos — Dueto (${artistName} + ${coArtistName})`
            : 'Palco com Todos (Cantor + Banda + Microfone + Cenário)',
          prompt: `Photorealistic wide establishing live concert photograph placing EVERYONE together inside the exact approved concert venue and stage: ${venue}. ${
            isDuet
              ? duetStageLine
              : `At center stage, ${artistName} (matching the attached Look CharacterSheet exactly) ${stageSingerAction}.`
          }${hasBand ? ' Behind and flanking them on the stage deck, the complete official band (matching the attached Band Look CharacterSheet outfits and instruments exactly) plays live together in fixed, clearly readable stage positions.' : ''} An engaged, realistic mixed-age live audience faces the stage. Lighting and atmosphere: ${lighting}. Cinematic 28mm wide establishing concert frame locking exact spatial blocking of ${isDuet ? 'both singers and every band member' : 'singer and every band member'}, no floating text.`,
          filePath: null,
          source: 'flow_planned' as const,
          approved: false,
        },
      ]
      const preservedRefs = plan.references.filter((r) => Boolean(r.filePath))
      const coveredRoles = new Set(preservedRefs.map((r) => r.role))
      const missingKit = kit.filter((item) => !coveredRoles.has(item.role))
      await persistPlan(
        { ...plan, references: [...preservedRefs, ...missingKit] },
        missingKit.length > 0
          ? `Kit atualizado (${preservedRefs.length} imagem(ns) já aprovada(s) preservada(s) + ${missingKit.length} prompt(s) adicionado(s)): 1º gere Sheets + Cenário, aprove e sincronize; 2º gere o Palco com Todos unindo as 4 pranchas aprovadas!`
          : 'Todas as 5 referências-base (Sheets + Cenário + Palco com Todos) já possuem imagem aprovada!',
      )
    } catch (err) {
      setError(cleanError(err, 'Não foi possível montar o kit padrão de CharacterSheets.'))
    } finally {
      setBusy(null)
    }
  }

  async function sendToFlow(
    target: LiveDirectorFlowSendTarget,
    options?: { forceAutoStart?: boolean },
  ) {
    if (!plan || busy) return
    const targetProjectId = plan.projectId
    const shouldAutoStart = Boolean(autoStartFlow || options?.forceAutoStart)
    setBusy(`flow_${target}`, targetProjectId)
    setError('')
    setNotice('')
    try {
      const isVideoTarget = target === 'layerB_videos'
      const res = await api.liveDirector.sendToFlow({
        projectId: targetProjectId,
        target,
        autoStart: shouldAutoStart,
      })
      if (activeProjectIdRef.current !== targetProjectId) return
      setWorkspace((prev) => (prev ? { ...prev, plan: res.plan } : prev))
      setFlowStudioTarget((prev) => ({
        batchId: res.batchId,
        tab: isVideoTarget ? 'videos' : 'images',
        nonce: prev.nonce + 1,
      }))
      setStep('frames')

      const startedCount = res.startedCount ?? 0
      if (res.autoStartError) {
        setError(res.autoStartError)
      }
      setNotice(
        startedCount > 0
          ? isVideoTarget
            ? `Animação iniciada automaticamente no Estúdio Flow (aba Vídeos) para ${startedCount} B-roll(s)!`
            : `Geração iniciada automaticamente no Google Flow para ${startedCount} imagem(ns)! Acompanhe na galeria abaixo (suas imagens anteriores continuam salvas).`
          : isVideoTarget
            ? `${res.sceneCount} B-roll(s) da Camada B enviado(s) para a aba Vídeos do Estúdio Flow com o frame aprovado já vinculado!`
            : res.sceneCount === 0
              ? 'Essas cenas já estão na galeria abaixo — suas imagens anteriores foram preservadas.'
              : target === 'references_sheets'
                ? `${res.sceneCount} prancha(s) base adicionada(s) à galeria única do show (mantendo todas as imagens anteriores).`
                : target === 'references_stage'
                  ? `Palco com Todos adicionado à galeria única do show com as pranchas aprovadas anexadas!`
                  : `${res.sceneCount} cena(s) adicionada(s) à galeria única do show (mantendo todas as imagens anteriores).`,
      )
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(cleanError(err, 'Não foi possível enviar para o Estúdio Flow.'))
      }
    } finally {
      setBusy(null, targetProjectId)
    }
  }

  async function tightenLipSyncFramesAndSyncFlow() {
    if (!plan || !plan.direction || busy) return
    const targetProjectId = plan.projectId
    const tightened = tightenLiveDirectionForLipSync(plan, {
      primarySingerName: workspace?.artistCast?.stageName,
      secondarySingerName: workspace?.secondaryArtistCast?.stageName,
    })
    if (tightened.updatedCutNumbers.length === 0) {
      setNotice('Todos os cortes LipSync já estão enquadrados de perto (peito/ombros para cima).')
      return
    }
    setBusy('tighten_lipsync', targetProjectId)
    setError('')
    setNotice('')
    try {
      const saved = await api.liveDirector.savePlan(targetProjectId, tightened.plan)
      if (activeProjectIdRef.current !== targetProjectId) return
      setWorkspace((prev) => (prev ? { ...prev, plan: saved } : prev))
      const res = await api.liveDirector.sendToFlow({
        projectId: targetProjectId,
        target: 'layerA_frames',
        autoStart: autoStartFlow,
      })
      if (activeProjectIdRef.current !== targetProjectId) return
      setWorkspace((prev) => (prev ? { ...prev, plan: res.plan } : prev))
      setFlowStudioTarget((prev) => ({
        batchId: res.batchId,
        tab: 'images',
        nonce: prev.nonce + 1,
      }))
      if (res.autoStartError) setError(res.autoStartError)
      const count = tightened.updatedCutNumbers.length
      setNotice(
        (res.startedCount ?? 0) > 0
          ? `${count} corte(s) LipSync aproximado(s) para peito/ombros para cima e regeneração iniciada no Flow para ${res.startedCount} cena(s) (closes já bons foram preservados)!`
          : `${count} corte(s) LipSync aproximado(s) para peito/ombros para cima e atualizado(s) in-place no Estúdio Flow (closes já bons foram preservados).`,
      )
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(cleanError(err, 'Não foi possível aproximar e atualizar os cortes LipSync no Estúdio Flow.'))
      }
    } finally {
      setBusy(null, targetProjectId)
    }
  }

  async function syncFlowApproved(silentIfEmpty = false) {
    if (!plan) return
    const targetProjectId = plan.projectId
    // Sync silencioso em background (ao aprovar cards ou sair da Etapa 4) nunca trava cliques do usuário
    // e coalesciona aprovações rápidas em sequência sem perder nenhuma.
    if (silentIfEmpty) {
      if (silentSyncInFlightRef.current) {
        silentSyncQueuedRef.current = true
        return
      }
      silentSyncInFlightRef.current = true
      try {
        do {
          silentSyncQueuedRef.current = false
          const res = await api.liveDirector.syncFlowApproved(targetProjectId)
          if (activeProjectIdRef.current !== targetProjectId) return
          setWorkspace(res.workspace)
          const total = res.syncedReferences + res.syncedLayerA + res.syncedLayerB + res.syncedVideos
          if (total > 0) {
            const refreshedProjects = await api.projects.list({ workspace: 'music' }).catch(() => null)
            if (refreshedProjects && activeProjectIdRef.current === targetProjectId) setProjects(refreshedProjects)
            setNotice(
              `Sincronizado do Estúdio Flow: ${res.syncedReferences} referência(s), ${res.syncedLayerA} frame(s) Camada A, ${res.syncedLayerB} frame(s) Camada B${res.syncedVideos > 0 ? ` e ${res.syncedVideos} vídeo(s)` : ''}.`,
            )
          }
        } while (silentSyncQueuedRef.current && activeProjectIdRef.current === targetProjectId)
      } catch {
        /* sync silencioso não bloqueia o usuário; botão manual continua disponível */
      } finally {
        silentSyncInFlightRef.current = false
      }
      return
    }
    if (busy) return
    setBusy('sync_flow')
    setError('')
    try {
      const res = await api.liveDirector.syncFlowApproved(targetProjectId)
      if (activeProjectIdRef.current !== targetProjectId) return
      setWorkspace(res.workspace)
      const refreshedProjects = await api.projects.list({ workspace: 'music' })
      if (activeProjectIdRef.current === targetProjectId) setProjects(refreshedProjects)
      const total = res.syncedReferences + res.syncedLayerA + res.syncedLayerB + res.syncedVideos
      if (total > 0) {
        setNotice(
          `Sincronizado do Estúdio Flow: ${res.syncedReferences} referência(s), ${res.syncedLayerA} frame(s) Camada A, ${res.syncedLayerB} frame(s) Camada B${res.syncedVideos > 0 ? ` e ${res.syncedVideos} vídeo(s)` : ''}.`,
        )
      } else {
        const nextDir = res.workspace.plan.direction
        const totalFrames = (nextDir?.layerA.length ?? 0) + (nextDir?.layerB.length ?? 0)
        const linkedFrames =
          (nextDir?.layerA ?? []).filter((s) => Boolean(s.frameImagePath)).length +
          (nextDir?.layerB ?? []).filter((s) => Boolean(s.frameImagePath)).length
        setNotice(
          totalFrames > 0 && linkedFrames >= totalFrames
            ? `Todos os ${linkedFrames} frames aprovados já estão sincronizados neste show.`
            : 'Nenhuma imagem nova aprovada encontrada no Estúdio Flow ainda. Aprove as imagens geradas na galeria abaixo e sincronize novamente.',
        )
      }
    } catch (err) {
      if (activeProjectIdRef.current === targetProjectId) {
        setError(cleanError(err, 'Não foi possível sincronizar imagens aprovadas do Estúdio Flow.'))
      }
    } finally {
      setBusy(null)
    }
  }

  function openEmbeddedFlow(batchId: string | null, tab: FlowEditorRailTab = 'images') {
    setFlowStudioTarget((prev) => ({
      batchId,
      tab,
      nonce: prev.nonce + 1,
    }))
    setStep('frames')
  }

  function navigateStep(next: LiveDirectorStepId) {
    if (next !== step) {
      setNotice('')
      setError('')
    }
    if (
      step === 'frames' &&
      next !== 'frames' &&
      plan &&
      (plan.flowLinks.referencesBatchId || plan.flowLinks.framesBatchId || plan.flowLinks.videosBatchId) &&
      !busy
    ) {
      void syncFlowApproved(true)
    }
    setStep(next)
  }

  async function separateInstrumentalDemucs() {
    if (!plan || !selectedTrackId || effectiveSeparatingInstrumental) return
    if (busy && busy !== 'analyze') return
    const targetProjectId = plan.projectId
    setSeparatingInstrumental(true)
    setInstrumentalError('')
    setError('')
    setNotice('')
    try {
      const next = await api.liveDirector.prepareInstrumental({
        projectId: targetProjectId,
        trackId: selectedTrackId,
      })
      if (activeProjectIdRef.current !== targetProjectId) return
      setWorkspace(next)
      setNotice(next.plan.instrumentalAudio.detail)
    } catch (err) {
      if (activeProjectIdRef.current !== targetProjectId) return
      const msg = cleanError(err, 'Não foi possível separar o instrumental sem vocal.')
      setInstrumentalError(msg)
      setError(msg)
    } finally {
      if (activeProjectIdRef.current === targetProjectId) {
        setSeparatingInstrumental(false)
      }
    }
  }

  async function uploadInstrumentalAudio() {
    if (!plan || !selectedTrackId || busy) return
    setBusy('upload_inst')
    setError('')
    setNotice('')
    try {
      const filePath = await api.dialog.selectAudio({ projectId: plan.projectId })
      if (!filePath) return
      const next = await api.liveDirector.prepareInstrumental({
        projectId: plan.projectId,
        trackId: selectedTrackId,
        uploadedFilePath: filePath,
      })
      setWorkspace(next)
      setNotice(next.plan.instrumentalAudio.detail)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível vincular o arquivo instrumental.')
    } finally {
      setBusy(null)
    }
  }

  async function clearInstrumentalUpload() {
    if (!plan || !selectedTrackId || busy) return
    setBusy('clear_inst')
    setError('')
    try {
      const next = await api.liveDirector.prepareInstrumental({
        projectId: plan.projectId,
        trackId: selectedTrackId,
        clearUploaded: true,
      })
      setWorkspace(next)
      setNotice('Arquivo instrumental removido.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível remover o instrumental.')
    } finally {
      setBusy(null)
    }
  }

  const inspectedA = useMemo(
    () => (selectedScene?.layer === 'A' ? plan?.direction?.layerA.find((s) => s.id === selectedScene.id) ?? null : null),
    [plan?.direction?.layerA, selectedScene],
  )
  const inspectedB = useMemo(
    () => (selectedScene?.layer === 'B' ? plan?.direction?.layerB.find((s) => s.id === selectedScene.id) ?? null : null),
    [plan?.direction?.layerB, selectedScene],
  )

  // Detecta se o conceito ou prompts atualmente salvos ainda citam OUTRO cantor cadastrado (ignorando os dois cantores ativos em dueto).
  const mismatchedArtistName = useMemo(() => {
    const activeCast = workspace?.artistCast
    const secondaryCast = workspace?.secondaryArtistCast ?? null
    if (!activeCast || !plan) return null
    const activeChannelIds = new Set(
      [activeCast.channelId, secondaryCast?.channelId, plan.secondaryChannelId].filter((v): v is string => Boolean(v)),
    )
    const activeNorms = [activeCast.stageName, secondaryCast?.stageName]
      .filter((v): v is string => Boolean(v))
      .map(normalizeSearchText)
    const corpus = normalizeSearchText(
      [
        plan.concept?.title,
        plan.concept?.venue,
        plan.concept?.bandLineup,
        plan.concept?.wardrobeSummary,
        ...plan.conceptProposals.flatMap((p) => [
          p.title,
          p.bandLineup,
          p.wardrobeSummary,
          ...p.suggestedReferences.map((r) => `${r.label} ${r.prompt}`),
        ]),
        ...plan.references.map((r) => `${r.label} ${r.prompt}`),
      ]
        .filter(Boolean)
        .join(' '),
    )
    if (!corpus) return null
    for (const ch of channels) {
      if (activeChannelIds.has(ch.id)) continue
      const norm = normalizeSearchText(ch.name)
      if (norm.length >= 4 && !activeNorms.some((activeNorm) => activeNorm.includes(norm)) && corpus.includes(norm)) {
        return ch.name
      }
    }
    return null
  }, [workspace?.artistCast, workspace?.secondaryArtistCast, plan, channels])

  const selectedProject = useMemo(
    () => projects.find((p) => p.id === selectedProjectId) ?? null,
    [projects, selectedProjectId],
  )

  const activeArtistGroupKey = useMemo(() => {
    if (selectedProject) return projectCatalogGroupKey(selectedProject)
    return artistKeyParam ?? 'unassigned'
  }, [selectedProject, artistKeyParam])

  const activeArtistGroup = useMemo(
    () => catalogGroups.find((g) => g.key === activeArtistGroupKey) ?? null,
    [catalogGroups, activeArtistGroupKey],
  )

  const activeArtistProjects = useMemo(
    () => (activeArtistGroup ? activeArtistGroup.projects : projects),
    [activeArtistGroup, projects],
  )

  const activeArtistName =
    activeArtistGroup?.name ?? workspace?.artistCast?.stageName ?? 'Shows do cantor'

  // Luz ambiente: projeta sutilmente as cores do Palco com Todos (ou do cantor) no fundo da mesa.
  const ambientBackdropPath = useMemo(() => {
    const stageApproved = plan?.references.find((r) => r.role === 'stage' && r.filePath)?.filePath
    if (stageApproved) return stageApproved
    const venueApproved = plan?.references.find((r) => r.role === 'venue' && r.filePath)?.filePath
    if (venueApproved) return venueApproved
    const cast = workspace?.artistCast
    return cast?.characterSheetPath || cast?.primaryPhotoPath || null
  }, [plan?.references, workspace?.artistCast])

  const steps = useMemo<LiveDirectorStepMeta[]>(() => {
    const cutsCount = musicPlan?.cuts.length ?? 0
    const instReady = plan?.instrumentalAudio.status === 'ready'
    const refsTotal = plan?.references.length ?? 0
    const refsApproved = (plan?.references ?? []).filter((r) => Boolean(r.filePath)).length
    const aCount = plan?.direction?.layerA.length ?? 0
    const bCount = plan?.direction?.layerB.length ?? 0
    const effectiveCutsCount = cutsCount > 0 ? cutsCount : aCount
    const totalFrames = aCount + bCount
    const approvedFrames =
      (plan?.direction?.layerA ?? []).filter((s) => Boolean(s.frameImagePath) || s.approved).length +
      (plan?.direction?.layerB ?? []).filter((s) => Boolean(s.frameImagePath) || s.approved).length
    const aReady = (plan?.direction?.layerA ?? []).filter((s) => Boolean(s.frameImagePath)).length

    return [
      {
        id: 'music',
        num: '1',
        label: 'Música',
        hint:
          effectiveCutsCount > 0
            ? `${effectiveCutsCount} cortes${instReady ? ' · Áudio 2 ok' : ''}`
            : 'Analisar faixa',
        ready: Boolean(musicPlan || aCount > 0),
      },
      {
        id: 'concept',
        num: '2',
        label: 'Palco e Elenco',
        hint: refsTotal > 0 ? `${refsApproved}/${refsTotal} refs` : plan?.concept ? 'Conceito ativo' : 'Definir palco',
        ready: Boolean(plan?.concept && refsApproved > 0),
      },
      {
        id: 'direction',
        num: '3',
        label: 'Direção',
        hint: aCount > 0 ? `${aCount} A + ${bCount} B` : 'Roteiro A + B',
        ready: Boolean(plan?.direction),
      },
      {
        id: 'frames',
        num: '4',
        label: 'Estúdio Flow',
        hint:
          totalFrames > 0
            ? `${approvedFrames}/${totalFrames} frames`
            : refsTotal > 0
              ? `${refsApproved}/${refsTotal} refs`
              : 'Gerar imagens',
        ready: Boolean(totalFrames > 0 && approvedFrames >= totalFrames),
      },
      {
        id: 'videos',
        num: '5',
        label: 'LipSync e Vídeos',
        hint: aReady > 0 ? `${aReady} pronto(s)` : 'RunPod + Veo 3',
        ready: Boolean(aReady > 0),
      },
    ]
  }, [musicPlan, plan])

  const createModal = (
    <LiveDirectorCreateModal
      open={showCreateProject}
      projects={projects}
      channels={channels}
      name={newProjectName}
      channelId={newProjectChannelId}
      secondaryChannelId={newProjectSecondaryChannelId}
      lyrics={newProjectLyrics}
      busy={busy === 'create_project'}
      onChangeName={setNewProjectName}
      onChangeChannelId={setNewProjectChannelId}
      onChangeSecondaryChannelId={setNewProjectSecondaryChannelId}
      onChangeLyrics={setNewProjectLyrics}
      onClose={() => setShowCreateProject(false)}
      onSubmit={() => void createMusicProject()}
    />
  )

  useEffect(() => {
    if (!deleteTarget || deletingShow) return
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setDeleteTarget(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [deleteTarget, deletingShow])

  async function confirmDeleteShow() {
    if (!deleteTarget || deletingShow) return
    const target = deleteTarget
    setDeletingShow(true)
    setDeleteError('')
    setError('')
    try {
      const res = await api.liveDirector.deleteShow(target.id)
      const remaining = projects.filter((p) => p.id !== target.id)
      setProjects(remaining)
      setCoverResults((prev) => {
        if (!prev.byId[target.id]) return prev
        const nextById = { ...prev.byId }
        delete nextById[target.id]
        return { ...prev, byId: nextById }
      })
      setDeleteTarget(null)
      setDeleteError('')
      if (selectedProjectId === target.id) {
        const artistKey = projectCatalogGroupKey(target)
        setWorkspace(null)
        setTracks([])
        setSelectedTrackId('')
        setSelectedScene(null)
        setNeuralDrawerOpen(false)
        setRejectedPromptBar(null)
        const nextParams = new URLSearchParams()
        nextParams.set('artista', artistKey)
        setSearchParams(nextParams)
      }
      const cleanedParts = [
        ...(res.removedFolderFiles > 0 ? [`${res.removedFolderFiles} arquivo(s)`] : []),
        ...(res.removedFolderDirs > 0 ? [`${res.removedFolderDirs} subpasta(s)`] : []),
      ]
      setNotice(
        `Show "${res.projectName}" excluído por completo${cleanedParts.length > 0 ? ` (${cleanedParts.join(' e ')} do Atlas removidos)` : ''}. Pasta e música original preservadas.`,
      )
    } catch (err) {
      const msg = cleanError(err, 'Não foi possível excluir este show.')
      setDeleteError(msg)
      setError(msg)
    } finally {
      setDeletingShow(false)
    }
  }

  const deleteModal = deleteTarget ? (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="ld-delete-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
      onClick={() => {
        if (!deletingShow) {
          setDeleteTarget(null)
          setDeleteError('')
        }
      }}
    >
      <div
        className="w-full max-w-lg rounded-2xl border border-border bg-elevated p-6 shadow-popover space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-danger/15 text-danger">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 id="ld-delete-title" className="font-display text-lg font-semibold text-text">
                Excluir show “{deleteTarget.name}”?
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-muted">
                Esta ação remove tudo que o Atlas criou para este show e não pode ser desfeita.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={deletingShow}
            aria-label="Fechar confirmação"
            onClick={() => {
              setDeleteTarget(null)
              setDeleteError('')
            }}
            className="rounded-lg p-1 text-muted hover:bg-hover hover:text-text disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {deleteError && (
          <div
            role="alert"
            className="rounded-xl border border-danger/40 bg-danger/15 px-3.5 py-2.5 text-xs font-medium text-danger"
          >
            {deleteError}
          </div>
        )}

        <div className="space-y-2.5 text-xs">
          <div className="rounded-xl border border-success/25 bg-success/10 px-3.5 py-2.5 text-text">
            <div className="flex items-center gap-2 font-semibold text-success">
              <FolderOpen className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Fica preservado no seu computador</span>
            </div>
            <p className="mt-1 text-muted">
              A <strong>pasta do show</strong> e o <strong>arquivo original da música</strong> continuam intactos.
            </p>
            {deleteTarget.projectFolderPath && (
              <p className="mt-1 truncate font-mono text-2xs text-muted-2" title={deleteTarget.projectFolderPath}>
                {deleteTarget.projectFolderPath}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-danger/25 bg-danger/10 px-3.5 py-2.5 text-text">
            <div className="flex items-center gap-2 font-semibold text-danger">
              <Trash2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>Será apagado permanentemente</span>
            </div>
            <p className="mt-1 leading-relaxed text-muted">
              Cadastro do show, plano do Live Director, lotes/imagens/vídeos do Flow, previews internos, fila LipSync,
              projeto vinculado no Editor e arquivos/subpastas gerados pelo Atlas dentro da pasta (<code className="text-text">1.jpg…</code>,{' '}
              <code className="text-text">videos/</code>, <code className="text-text">lipsync/</code>,{' '}
              <code className="text-text">live-director-*</code>).
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={deletingShow}
            onClick={() => setDeleteTarget(null)}
            className="inline-flex h-9 items-center justify-center rounded-lg border border-border-soft bg-card px-4 text-xs font-medium text-text transition-colors hover:bg-hover disabled:opacity-45"
          >
            Cancelar
          </button>
          <button
            type="button"
            disabled={deletingShow}
            onClick={() => void confirmDeleteShow()}
            className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg bg-danger px-4 text-xs font-semibold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
          >
            {deletingShow ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Excluindo…</span>
              </>
            ) : (
              <>
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Excluir tudo (manter música e pasta)</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  ) : null

  const handleFlowImageRejected = useCallback(
    (evt: LiveDirectorRejectedImageEvent) => {
      setRejectedPromptBar({
        event: evt,
        thumbUrl: previews[evt.filePath] ?? null,
        reason: '',
        scope: plan?.channelId ? 'artist' : 'user',
        saving: false,
      })
      if (!previews[evt.filePath]) {
        void api.dialog
          .readImageDataUrl(evt.filePath)
          .then((url) => {
            if (!url) return
            setPreviews((prev) => ({ ...prev, [evt.filePath]: url }))
            setRejectedPromptBar((curr) =>
              curr && curr.event.filePath === evt.filePath ? { ...curr, thumbUrl: url } : curr,
            )
          })
          .catch(() => undefined)
      }
    },
    [api, plan?.channelId, previews],
  )

  async function saveRejectedImageToNeural() {
    if (!plan || !rejectedPromptBar || rejectedPromptBar.saving) return
    const reason = rejectedPromptBar.reason.trim()
    if (reason.length < 3) return
    setRejectedPromptBar((curr) => (curr ? { ...curr, saving: true } : curr))
    setError('')
    try {
      const { event, scope } = rejectedPromptBar
      const title =
        `Evitar (Cena ${event.sceneNumber}): ${reason}`.length > 74
          ? `${`Evitar (Cena ${event.sceneNumber}): ${reason}`.slice(0, 71).trim()}…`
          : `Evitar (Cena ${event.sceneNumber}): ${reason}`
      const snap = await api.liveDirector.saveNeuralRule({
        projectId: plan.projectId,
        scope,
        category: 'Erro evitado',
        title,
        text: reason,
        confirmImmediately: true,
        rejectedImagePath: event.filePath,
        rejectedSceneNumber: event.sceneNumber,
      })
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              neuralContextAvailable: snap.enabled,
              neuralConfirmedCount: snap.confirmedCount,
              neuralCandidateCount: snap.candidateCount,
            }
          : prev,
      )
      setRejectedPromptBar(null)
      setNotice(
        `Regra anti-erro da Cena ${String(event.sceneNumber).padStart(2, '0')} salva no Atlas Neural! A IA vai evitar isso nos próximos prompts.`,
      )
    } catch (err) {
      setError(cleanError(err, 'Não foi possível salvar essa correção no Atlas Neural.'))
      setRejectedPromptBar((curr) => (curr ? { ...curr, saving: false } : curr))
    }
  }

  // Visão 1 e 2: Galeria de Cantores → Shows do Cantor (mesmo padrão da tela Projetos).
  if (!selectedProjectId) {
    return (
      <PageShell key={catalogScope || 'live-director-artists'}>
        <div className="w-full min-w-0 space-y-4">
          {error && (
            <AttentionLine tone="danger" action="Fechar" onAction={() => setError('')}>
              {error}
            </AttentionLine>
          )}
          {notice && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-xl bg-success/10 px-4 py-2.5 text-body-sm text-text"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Check className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                <span className="min-w-0 break-words">{notice}</span>
              </div>
              <button
                type="button"
                aria-label="Dispensar aviso"
                onClick={() => setNotice('')}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}
          <LiveDirectorCatalog
            groups={catalogGroups}
            selectedGroupKey={artistKeyParam}
            loading={loadingCatalog}
            coversById={coverResults.scope === catalogScope ? coverResults.byId : {}}
            activeTasksByProjectId={activeTasksByProjectId}
            onSelectArtist={goToArtistShows}
            onBackToArtists={goToArtistsGallery}
            onOpenShow={openShowInStudio}
            onCreateShow={(channelId) => openCreateShowModal(channelId)}
            onDeleteShow={(proj) => {
              setDeleteError('')
              setDeleteTarget(proj)
            }}
            onGoToChannels={() => navigate('/canais')}
          />
        </div>
        {createModal}
        {deleteModal}
      </PageShell>
    )
  }

  // Visão 3: Mesa do Show no Live Director (5 etapas).
  return (
    <PageShell className="relative">
      <div className="relative isolate mx-auto w-full min-w-0 max-w-[1440px]">
        <AmbientLight path={ambientBackdropPath} className="-inset-x-24 -top-56 h-[34rem]" />

        <div className="relative z-10 min-w-0 space-y-5">
          <LiveDirectorTopBar
            artistName={activeArtistName}
            projects={activeArtistProjects}
            selectedProjectId={selectedProjectId}
            selectedProject={selectedProject}
            channels={channels}
            tracks={tracks}
            selectedTrackId={selectedTrackId}
            workspace={workspace}
            plan={plan}
            provider={provider}
            busy={busy}
            step={step}
            steps={steps}
            onBackToArtists={goToArtistsGallery}
            onBackToArtistShows={() => goToArtistShows(activeArtistGroupKey)}
            onSelectProject={selectShowById}
            onOpenCreateProject={() => openCreateShowModal(plan?.channelId ?? selectedProject?.channelId ?? null)}
            onChangeChannel={(id) => void changeProjectChannel(id)}
            onChangeSecondaryChannel={(id) => void changeSecondaryChannel(id)}
            onSelectProvider={setProvider}
            onChooseProjectFolder={() => void chooseProjectFolder()}
            onOpenNeuralDrawer={() => {
              setNeuralPrefill('')
              setNeuralPrefillImage(null)
              setNeuralDrawerOpen(true)
            }}
            onDeleteCurrentShow={() => {
              if (selectedProject) {
                setDeleteError('')
                setDeleteTarget(selectedProject)
              }
            }}
            onNavigateStep={navigateStep}
          />

          {/* Faixa calma de execução contínua em segundo plano no processo principal */}
          {runningTasksForShow.length > 0 && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-accent/25 bg-card px-4 py-2.5 text-body-sm text-text shadow-card"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-accent" aria-hidden="true" />
                <span className="min-w-0 break-words font-medium text-text">
                  {runningTasksForShow.map((t) => t.label).join(' · ')}
                </span>
              </div>
              <span className="text-xs text-muted">
                Continua rodando em segundo plano se você sair desta aba ou trocar de show.
              </span>
            </div>
          )}

          {/* Mensagens de retorno limpas e descartáveis */}
          {error && (
            <AttentionLine
              tone="danger"
              action="Fechar"
              onAction={() => setError('')}
            >
              {error}
            </AttentionLine>
          )}

          {notice && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-xl bg-success/10 px-4 py-2.5 text-body-sm text-text"
            >
              <div className="flex min-w-0 items-center gap-2">
                <Check className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                <span className="min-w-0 break-words">{notice}</span>
              </div>
              <button
                type="button"
                aria-label="Dispensar aviso"
                onClick={() => setNotice('')}
                className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted transition-colors hover:bg-hover hover:text-text"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Estado de carregamento limpo ao trocar ou abrir um show */}
          {loadingProject && (
            <div className="flex items-center justify-center gap-3 rounded-2xl bg-card px-6 py-16 text-body-sm text-muted shadow-card">
              <Loader2 className="h-5 w-5 animate-spin text-accent" aria-hidden="true" />
              <span>Carregando show selecionado…</span>
            </div>
          )}

          {/* Estado vazio quando nenhum show musical foi encontrado */}
          {!loadingProject && !plan && (
            <div className="flex flex-col items-center justify-center rounded-2xl bg-card px-6 py-14 text-center shadow-card">
              <Clapperboard className="h-9 w-9 text-muted-2" aria-hidden="true" />
              <h2 className="mt-3 text-body-lg font-semibold text-text">Show não encontrado</h2>
              <p className="mt-1 max-w-md text-body-sm text-muted">
                Volte para a galeria de cantores ou crie um novo show para começar.
              </p>
              <button
                type="button"
                className="mt-4 inline-flex h-10 items-center justify-center gap-2 rounded-xl bg-accent px-4 text-body-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover"
                onClick={() => openCreateShowModal(activeArtistGroup?.channelId ?? null)}
              >
                <Plus className="h-4 w-4" aria-hidden="true" />
                <span>Criar novo show</span>
              </button>
            </div>
          )}

          {/* ETAPA 1 — MÚSICA E CORTES */}
          {!loadingProject && step === 'music' && plan && (
            <LiveDirectorMusicStep
              plan={plan}
              musicPlan={musicPlan}
              tracks={tracks}
              activeTrack={activeTrack}
              selectedProjectId={selectedProjectId}
              selectedTrackId={selectedTrackId}
              primarySingerName={workspace?.artistCast?.stageName}
              secondarySingerName={workspace?.secondaryArtistCast?.stageName ?? null}
              songLyrics={selectedProject?.songLyrics ?? ''}
              language={language}
              maxCutSec={maxCutSec}
              demucsAvailable={Boolean(workspace?.demucsAvailable)}
              separatingInstrumental={effectiveSeparatingInstrumental}
              instrumentalError={instrumentalError}
              musicProgress={effectiveMusicProgress}
              busy={busy}
              onSelectTrack={(id) => void handleSelectTrack(id)}
              onChangeLanguage={setLanguage}
              onChangeMaxCutSec={setMaxCutSec}
              onImportTrack={() => void importTrack()}
              onAnalyzeMusic={() => void analyzeMusic()}
              onSeparateDemucs={() => void separateInstrumentalDemucs()}
              onUploadInstrumental={() => void uploadInstrumentalAudio()}
              onClearInstrumental={() => void clearInstrumentalUpload()}
              onChangeCutVocalist={changeCutVocalist}
              onAutoDetectVocalists={() => autoDetectCutVocalistsFromLyrics()}
              onSaveLyrics={(text) => void saveProjectLyrics(text)}
              onNextStep={() => navigateStep('concept')}
            />
          )}

          {/* ETAPA 2 — PALCO, ELENCO E BÍBLIA VISUAL */}
          {!loadingProject && step === 'concept' && plan && (
            <LiveDirectorStageStep
              workspace={workspace}
              plan={plan}
              channels={channels}
              previews={previews}
              userBrief={userBrief}
              hasMusicPlan={Boolean(musicPlan)}
              providerReady={Boolean(activeProvider?.ready)}
              mismatchedArtistName={mismatchedArtistName}
              busy={busy}
              onChangeUserBrief={setUserBrief}
              onChangeSecondaryChannel={(id) => void changeSecondaryChannel(id)}
              onProposeConcepts={() => void proposeConcepts()}
              onUploadReferences={() => void uploadReferences()}
              onApplyProposal={(proposal) => void applyProposal(proposal)}
              onClearStaleConcept={(andPropose) => void clearStaleConcept(andPropose)}
              onApplyStandardKit={() => void applyStandardReferenceKit()}
              onSendToFlow={(target) => void sendToFlow(target)}
              onSyncFlow={() => void syncFlowApproved()}
              onUpdatePlanLocal={updatePlanLocal}
              onPersistPlan={(next, okMsg) => void persistPlan(next, okMsg)}
              onGoToDirection={() => navigateStep('direction')}
            />
          )}

          {/* ETAPA 3 — MESA DE DIREÇÃO MULTICÂMERA (CAMADAS A + B) */}
          {!loadingProject && step === 'direction' && plan && (
            <LiveDirectorDirectionStep
              workspace={workspace}
              plan={plan}
              hasMusicPlan={Boolean(musicPlan)}
              providerReady={Boolean(activeProvider?.ready)}
              busy={busy}
              extraNotes={extraNotes}
              selectedScene={selectedScene}
              inspectedA={inspectedA}
              inspectedB={inspectedB}
              refineText={refineText}
              onChangeExtraNotes={setExtraNotes}
              onSelectScene={setSelectedScene}
              onChangeRefineText={setRefineText}
              onGenerateDirection={() => void generateDirection()}
              onRefineScene={() => void refineSelectedScene()}
              onUpdatePlanLocal={updatePlanLocal}
              onPersistPlan={(next, okMsg) => void persistPlan(next, okMsg)}
              onSaveNeuralFromRefine={(text) => {
                setNeuralPrefill(text)
                setNeuralPrefillImage(null)
                setNeuralDrawerOpen(true)
              }}
              onGoToFlow={() => navigateStep('frames')}
            />
          )}

          {/* ETAPA 4 — ESTÚDIO ATLAS FLOW EMBUTIDO DENTRO DO LIVE DIRECTOR */}
          {!loadingProject && step === 'frames' && plan && (
            <section className="min-w-0 space-y-4">
              <LiveDirectorFlowGuide
                plan={plan}
                busy={busy}
                autoStartFlow={autoStartFlow}
                onToggleAutoStartFlow={toggleAutoStartFlow}
                onSendToFlow={(target) => void sendToFlow(target)}
                onSyncApproved={() => void syncFlowApproved()}
                onGoToStep={(targetStep) => navigateStep(targetStep)}
                onOpenFlowTab={(tab) =>
                  openEmbeddedFlow(
                    plan.flowLinks.framesBatchId ??
                      plan.flowLinks.referencesBatchId ??
                      plan.flowLinks.videosBatchId ??
                      null,
                    tab,
                  )
                }
                onOpenNeuralErrorLog={() => {
                  setNeuralPrefill('')
                  setNeuralPrefillImage(null)
                  setNeuralDrawerOpen(true)
                }}
                onTightenLipSyncFrames={() => void tightenLipSyncFramesAndSyncFlow()}
              />

              {/* Faixa rápida: aparece automaticamente ao clicar Rejeitar em qualquer imagem do Flow */}
              {rejectedPromptBar && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void saveRejectedImageToNeural()
                  }}
                  className="flex flex-wrap items-center gap-3 rounded-2xl bg-card p-3 shadow-card ring-1 ring-accent/40"
                >
                  <div className="h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-night">
                    {rejectedPromptBar.thumbUrl ? (
                      <img
                        src={rejectedPromptBar.thumbUrl}
                        alt={`Cena ${rejectedPromptBar.event.sceneNumber} rejeitada`}
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center text-xs text-muted-2">
                        C{rejectedPromptBar.event.sceneNumber}
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 basis-56">
                    <p className="text-xs font-semibold text-text">
                      Cena {String(rejectedPromptBar.event.sceneNumber).padStart(2, '0')} (v{rejectedPromptBar.event.version}) rejeitada — ensinar ao Atlas Neural?
                    </p>
                    <input
                      type="text"
                      autoFocus
                      className="mt-1 h-9 w-full rounded-lg border border-border-soft bg-input px-3 text-body-sm text-text placeholder:text-muted-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                      value={rejectedPromptBar.reason}
                      disabled={rejectedPromptBar.saving}
                      onChange={(e) =>
                        setRejectedPromptBar((curr) => (curr ? { ...curr, reason: e.target.value } : curr))
                      }
                      placeholder="Ex.: imagem muito de longe (deforma olhos no LipSync) / cantor fora do palco / plateia de costas…"
                    />
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {[
                        {
                          label: 'Rosto longe (LipSync / olhos)',
                          text: 'Imagem ficou muito de longe para LipSync (rosto pequeno deforma os olhos no LTX-2.3) — enquadrar fechado do peito/ombros para cima em 75–105mm sem tentar mostrar toda a banda.',
                        },
                        {
                          label: 'Plateia de costas',
                          text: 'Plateia apareceu de costas para o palco — usar contra-plano com palco atrás da câmera para rostos da plateia.',
                        },
                        {
                          label: 'Cantor fora do palco',
                          text: 'Cantor ficou abaixo ou fora da borda do palco — cortar sempre acima da borda frontal em planos próximos.',
                        },
                      ].map((chip) => (
                        <button
                          key={chip.label}
                          type="button"
                          disabled={rejectedPromptBar.saving}
                          onClick={() =>
                            setRejectedPromptBar((curr) => (curr ? { ...curr, reason: chip.text } : curr))
                          }
                          className="rounded-md border border-border-soft bg-elevated px-2 py-0.5 text-2xs font-medium text-muted transition-colors hover:border-accent/50 hover:text-text disabled:opacity-45"
                        >
                          + {chip.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <select
                    aria-label="Onde aplicar regra anti-erro"
                    className="h-9 max-w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
                    value={rejectedPromptBar.scope}
                    disabled={rejectedPromptBar.saving}
                    onChange={(e) =>
                      setRejectedPromptBar((curr) =>
                        curr ? { ...curr, scope: e.target.value as 'artist' | 'user' | 'project' } : curr,
                      )
                    }
                  >
                    {plan.channelId && <option value="artist">Sempre para {activeArtistName}</option>}
                    <option value="user">Todos os meus shows</option>
                    <option value="project">Só este show</option>
                  </select>
                  <button
                    type="submit"
                    disabled={rejectedPromptBar.saving || rejectedPromptBar.reason.trim().length < 3}
                    className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-accent px-3.5 text-body-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:opacity-45"
                  >
                    {rejectedPromptBar.saving ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Ensinar ao Neural</span>
                  </button>
                  <button
                    type="button"
                    aria-label="Fechar aviso de imagem rejeitada"
                    onClick={() => setRejectedPromptBar(null)}
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-text"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </form>
              )}

              <LiveDirectorFlowStudio
                projectId={plan.projectId}
                activeBatchId={
                  flowStudioTarget.batchId ??
                  plan.flowLinks.framesBatchId ??
                  plan.flowLinks.referencesBatchId ??
                  plan.flowLinks.videosBatchId ??
                  null
                }
                initialTab={flowStudioTarget.tab}
                reloadNonce={flowStudioTarget.nonce}
                curatedReferencePaths={[
                  ...plan.references.map((r) => r.filePath).filter((p): p is string => Boolean(p)),
                  ...(workspace?.artistCast?.characterSheetPath ? [workspace.artistCast.characterSheetPath] : []),
                  ...(workspace?.artistCast?.primaryPhotoPath ? [workspace.artistCast.primaryPhotoPath] : []),
                  ...(workspace?.artistCast?.bandSheetPath ? [workspace.artistCast.bandSheetPath] : []),
                  ...(workspace?.secondaryArtistCast?.characterSheetPath ? [workspace.secondaryArtistCast.characterSheetPath] : []),
                  ...(workspace?.secondaryArtistCast?.primaryPhotoPath ? [workspace.secondaryArtistCast.primaryPhotoPath] : []),
                ]}
                onBack={() => navigateStep(plan.direction ? 'direction' : 'concept')}
                onApprovedImagesChanged={() => void syncFlowApproved(true)}
                onImageRejected={handleFlowImageRejected}
              />
            </section>
          )}

          {/* ETAPA 5 — LIPSYNC 100% (CAMADA A) + B-ROLLS (CAMADA B) */}
          {!loadingProject && step === 'videos' && plan && (
            <LiveDirectorLipSyncStudio
              key={plan.projectId}
              projectId={plan.projectId}
              projectName={plan.projectName}
              projectFolderPath={selectedProject?.projectFolderPath ?? null}
              trackId={selectedTrackId}
              plan={plan}
              activeTasks={runningTasksForShow}
              onWorkspaceChange={setWorkspace}
              onAnimateFlowBRolls={() => sendToFlow('layerB_videos', { forceAutoStart: true })}
              onOpenFlowVideos={(batchId) =>
                openEmbeddedFlow(
                  batchId ??
                    plan.flowLinks.framesBatchId ??
                    plan.flowLinks.referencesBatchId ??
                    plan.flowLinks.videosBatchId ??
                    null,
                  'videos',
                )
              }
              onOpenEditor={(editorProjectId) => navigate(`/editor/${editorProjectId}`)}
            />
          )}
        </div>
      </div>
      {createModal}
      {deleteModal}
      {selectedProjectId && (
        <LiveDirectorNeuralDrawer
          open={neuralDrawerOpen}
          projectId={selectedProjectId}
          artistName={activeArtistName}
          hasChannel={Boolean(plan?.channelId ?? selectedProject?.channelId)}
          prefillText={neuralPrefill}
          prefillImage={neuralPrefillImage}
          onClose={() => setNeuralDrawerOpen(false)}
          onOpenFullNeural={() => navigate('/neural')}
          onCountsChanged={(counts) =>
            setWorkspace((prev) => {
              if (!prev) return prev
              if (
                prev.neuralContextAvailable === counts.enabled &&
                prev.neuralConfirmedCount === counts.confirmedCount &&
                prev.neuralCandidateCount === counts.candidateCount
              ) {
                return prev
              }
              return {
                ...prev,
                neuralContextAvailable: counts.enabled,
                neuralConfirmedCount: counts.confirmedCount,
                neuralCandidateCount: counts.candidateCount,
              }
            })
          }
        />
      )}
    </PageShell>
  )
}
