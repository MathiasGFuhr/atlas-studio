import {
  Profiler,
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Download,
  FolderKanban,
  ListChecks,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  Settings,
} from 'lucide-react'
import { isFlowPerfEnabled, recordFlowPerfEvent } from '@shared/flowPerf'
import type { FlowBridgeStatus, FlowProjectSnapshot } from '@shared/flowStudio'
import {
  toRefSnapshot,
  EMPTY_REF_OVERRIDE,
  createExactReferenceSelection,
  resolveVideoSceneReferences,
  flowSurfaceScenes,
  type FlowProjectImageItem,
  type FlowProviderCapabilities,
  type FlowVideoBatch,
  type FlowVideoBatchMode,
  type FlowVideoGenerationSettings,
  type FlowVideoScene,
  type FlowVideoSceneMode,
  type FlowVideoWorkspaceSnapshot,
} from '@shared/flowVideo'
import type { Project } from '@shared/types'
import { Button } from '../Button'
import { ConfirmDialog } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import { FlowComposer, type FlowComposerHandle } from './FlowComposer'
import { FlowLeftRail, type FlowEditorRailTab } from './FlowLeftRail'
import type { FlowMediaViewerItem } from './MediaViewer'
import { ResultGallery } from './ResultGallery'
import { DirectFlowGenerationQueue, executeDirectFlowGeneration, getFlowGenerationBlocker, getFlowBulkSceneIds, type FlowGenerationRequest } from './flowDirectGeneration'
import { FlowDownloadDialog, readDeclaredPlan } from './FlowDownloadDialog'
import { FlowPreparationPanel } from './FlowPreparationPanel'
import { selectedFlowBatchAssetIds, canRequestFlow4k, getBulkFlowImageSelections, getRemainingFlowImageSelections, type FlowDownloadTask } from '@shared/flowAssetDownload'

const FlowApprovedImagesBrowserModal = lazy(() =>
  import('./FlowApprovedImagesBrowserModal').then((m) => ({
    default: m.FlowApprovedImagesBrowserModal,
  })),
)
const BatchEditor = lazy(() =>
  import('./BatchEditor').then((m) => ({ default: m.BatchEditor })),
)
const FlowReferencesPanel = lazy(() =>
  import('./FlowReferencesPanel').then((m) => ({ default: m.FlowReferencesPanel })),
)
const FlowSettingsDrawer = lazy(() =>
  import('./FlowSettingsDrawer').then((m) => ({ default: m.FlowSettingsDrawer })),
)
const FlowDownloadsSubTab = lazy(() =>
  import('./FlowSubTabs').then((m) => ({ default: m.FlowDownloadsSubTab })),
)
const FlowLibrarySubTab = lazy(() =>
  import('./FlowSubTabs').then((m) => ({ default: m.FlowLibrarySubTab })),
)
const FlowTrashView = lazy(() =>
  import('./FlowTrashView').then((m) => ({ default: m.FlowTrashView })),
)
const JobsDrawer = lazy(() =>
  import('./JobsDrawer').then((m) => ({ default: m.JobsDrawer })),
)
const MediaViewer = lazy(() =>
  import('./MediaViewer').then((m) => ({ default: m.MediaViewer })),
)

const LazyTabFallback = (
  <div className="flex h-48 items-center justify-center">
    <div className="h-5 w-5 animate-spin rounded-full border-2 border-white/15 border-t-accent" />
  </div>
)
import { getProviderConnectionBadge } from './flowDesignHelpers'

export function FlowWorkspaceShell({
  projectId,
  workspace,
  loading,
  error,
  snapshot,
  bridgeStatus,
  allProjects,
  railTab,
  onSelectRailTab,
  onBackToProjects,
  onRetryLoad,
  onWorkspaceChange,
  onSnapshotChange,
  onRefreshAll,
  onOpenProviderModal,
  onOpenExtensionModal,
  onConnectFlowPilot,
  onOpenFlowLogin,
  connectingFlowPilot,
  approveWithoutDownloadModal = false,
  referenceImages,
  railCountsOverride,
}: {
  projectId: string
  workspace: FlowVideoWorkspaceSnapshot | null
  loading: boolean
  error: string | null
  snapshot: FlowProjectSnapshot | null
  bridgeStatus: FlowBridgeStatus | null
  allProjects: Project[]
  railTab: FlowEditorRailTab
  onSelectRailTab: (tab: FlowEditorRailTab) => void
  onBackToProjects: () => void
  onRetryLoad: () => void
  onWorkspaceChange: (next: FlowVideoWorkspaceSnapshot) => void
  onSnapshotChange: (next: FlowProjectSnapshot | null) => void
  onRefreshAll: () => Promise<void>
  onOpenProviderModal: () => void
  onOpenExtensionModal: () => void
  onConnectFlowPilot?: () => Promise<void>
  onOpenFlowLogin?: () => Promise<void>
  connectingFlowPilot?: boolean
  approveWithoutDownloadModal?: boolean
  referenceImages?: FlowProjectImageItem[]
  railCountsOverride?: { images?: number; videos?: number }
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()
  /** O Live Director embute esta tela e mantém o cabeçalho completo; o Atlas Flow usa o enxuto. */
  const embeddedInLiveDirector = approveWithoutDownloadModal

  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [composerDirty, setComposerDirty] = useState(false)
  const [confirmBackOpen, setConfirmBackOpen] = useState(false)

  const [batchEditorOpen, setBatchEditorOpen] = useState(false)
  const [jobsDrawerMode, setJobsDrawerMode] = useState<'queue' | 'history' | null>(null)
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false)
  const [previewTarget, setPreviewTarget] = useState<FlowMediaViewerItem | null>(null)
  const [downloadAssetIds, setDownloadAssetIds] = useState<string[] | null>(null)
  const [bulkImage4k, setBulkImage4k] = useState(false)
  const [remainingImagesOnly, setRemainingImagesOnly] = useState(false)
  const [declaredDownloadPlan, setDeclaredDownloadPlan] = useState(readDeclaredPlan)
  const [downloadTasks, setDownloadTasks] = useState<FlowDownloadTask[]>([])
  const [downloadApproval, setDownloadApproval] = useState<{ sceneId: string; assetId: string } | null>(null)

  const [imageBrowserTarget, setImageBrowserTarget] = useState<
    | { kind: 'approved_source'; sceneId: string }
    | { kind: 'scene_ref'; sceneId: string }
    | { kind: 'batch_video_refs'; batchId: string }
    | null
  >(null)

  const composerRef = useRef<FlowComposerHandle>(null)
  const generationQueueRef = useRef(new DirectFlowGenerationQueue())

  const downloadRefreshRef = useRef(0)
  useEffect(() => {
    let cancelled = false
    let reading = false
    async function refresh() {
      if (reading || cancelled) return
      reading = true
      const revision = ++downloadRefreshRef.current
      try {
        const tasks = await api.flowVideo.listDownloadTasks(projectId)
        if (!cancelled && revision === downloadRefreshRef.current) {
          setDownloadTasks(old => JSON.stringify(old) === JSON.stringify(tasks) ? old : tasks)
        }
      } catch { /* o painel pode continuar preservando o último estado conhecido */ }
      finally { reading = false }
    }
    void refresh()
    const timer = window.setInterval(() => void refresh(), 1500)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [api, projectId])

  const titleInputRef = useRef<HTMLInputElement>(null)
  const pendingSettingsRef = useRef<FlowVideoBatch['defaultSettings'] | null>(null)
  const settingsQueueRef = useRef<Promise<void>>(Promise.resolve())
  const settingsSeqRef = useRef(0)

  useEffect(() => {
    setSelectedBatchId(null)
    setEditingTitle(false)
    setBatchEditorOpen(false)
    setJobsDrawerMode(null)
    setSettingsDrawerOpen(false)
    setPreviewTarget(null)
    setDownloadAssetIds(null)
    setDownloadApproval(null)
    setBulkImage4k(false)
    setRemainingImagesOnly(false)
    setDownloadTasks([])
    setComposerDirty(false)
  }, [projectId])

  useEffect(() => {
    if (workspace?.projectName) setTitleDraft(workspace.projectName)
  }, [workspace?.projectName])

  useEffect(() => {
    if (editingTitle) {
      titleInputRef.current?.focus()
      titleInputRef.current?.select()
    }
  }, [editingTitle])

  const activeBatch: FlowVideoBatch | null = useMemo(() => {
    if (!workspace) return null
    if (selectedBatchId) {
      const found = workspace.batches.find((b) => b.id === selectedBatchId)
      if (found) return found
    }
    return workspace.activeBatch ?? workspace.batches[0] ?? null
  }, [workspace, selectedBatchId])

  const activeBatchDefaultSettingsRef = useRef<FlowVideoBatch['defaultSettings'] | null>(
    activeBatch?.defaultSettings ?? null,
  )
  activeBatchDefaultSettingsRef.current = activeBatch?.defaultSettings ?? null
  const batchSurface = railTab === 'images' ? 'images' : 'videos'

  useEffect(() => {
    pendingSettingsRef.current = activeBatchDefaultSettingsRef.current
  }, [activeBatch?.id])

  const capabilities: FlowProviderCapabilities | null = workspace?.capabilities ?? null
  const bulkSelections = useMemo(() => getBulkFlowImageSelections(activeBatch), [activeBatch])
  const canDownloadAll4k = Boolean(bulkSelections && canRequestFlow4k(capabilities?.credits, declaredDownloadPlan))
  const activeDownloads = downloadTasks.filter(task => task.status === 'queued' || task.status === 'running').length
  const openBulk4k = useCallback(() => {
    if (!bulkSelections || !canDownloadAll4k) return
    setDownloadApproval(null)
    setBulkImage4k(true)
    setRemainingImagesOnly(false)
    setDownloadAssetIds(bulkSelections.map(selection => selection.assetId))
  }, [bulkSelections, canDownloadAll4k])

  const remainingSelections = useMemo(() => getRemainingFlowImageSelections(activeBatch, downloadTasks), [activeBatch, downloadTasks])
  const openRemainingImages = useCallback(() => {
    if (!remainingSelections.length) return
    setDownloadApproval(null)
    setBulkImage4k(false)
    setRemainingImagesOnly(true)
    setDownloadAssetIds(remainingSelections.map(selection => selection.assetId))
  }, [remainingSelections])

  const projectImages = useMemo(() => workspace?.images ?? [], [workspace])
  const displayedReferences = useMemo(
    () => referenceImages ?? projectImages,
    [referenceImages, projectImages],
  )
  const imagesById = useMemo(
    () => new Map(projectImages.map((i) => [i.id, i])),
    [projectImages],
  )
  const connBadge = getProviderConnectionBadge(capabilities)

  const workspaceRef = useRef(workspace)
  workspaceRef.current = workspace
  const activeBatchRef = useRef(activeBatch)
  activeBatchRef.current = activeBatch
  const capabilitiesRef = useRef(capabilities)
  capabilitiesRef.current = capabilities
  const onWorkspaceChangeRef = useRef(onWorkspaceChange)
  onWorkspaceChangeRef.current = onWorkspaceChange

  const retryDownload = useCallback((assetId: string) => {
    const scene = workspaceRef.current?.batches.flatMap(batch => batch.scenes).find(scene => scene.assets.some(asset => asset.id === assetId))
    const asset = scene?.assets.find(asset => asset.id === assetId)
    setBulkImage4k(false)
    setRemainingImagesOnly(false)
    setDownloadApproval(scene && asset?.kind === 'generated_image' && asset.approvalStatus === 'pending' ? { sceneId: scene.id, assetId } : null)
    setDownloadAssetIds([assetId])
  }, [])
  const refreshDownloads = useCallback(() => {
    const revision = ++downloadRefreshRef.current
    return api.flowVideo.listDownloadTasks(projectId).then(tasks => {
      if (workspaceRef.current?.projectId === projectId && revision === downloadRefreshRef.current) {
        setDownloadTasks(old => JSON.stringify(old) === JSON.stringify(tasks) ? old : tasks)
      }
    }).catch(() => {})
  }, [api, projectId])

  const applyBatchLocally = useCallback((updated: FlowVideoBatch | null | undefined) => {
    const curr = workspaceRef.current
    if (!updated || !curr || updated.projectId !== curr.projectId) return
    onWorkspaceChangeRef.current({
      ...curr,
      activeBatch: updated,
      batches: curr.batches.some((b) => b.id === updated.id)
        ? curr.batches.map((b) => (b.id === updated.id ? updated : b))
        : [updated, ...curr.batches],
      updatedAt: updated.updatedAt,
    })
  }, [])

  const refreshWorkspace = useCallback(
    async (batchId?: string | null) => {
      const next = await api.flowVideo.getWorkspace({
        projectId,
        activeBatchId: batchId ?? activeBatchRef.current?.id ?? null,
      })
      if (next) onWorkspaceChangeRef.current(next)
    },
    [api, projectId],
  )

  const registerGeneratedReference = useCallback(async (assetId: string) => {
    const item = await api.flowVideo.registerGeneratedReference({ projectId, assetId })
    const current = workspaceRef.current
    if (!current || current.projectId !== projectId || item.projectId !== projectId) {
      throw new Error('O projeto ativo mudou antes de anexar a imagem.')
    }
    const next = { ...current, images: [...current.images.filter(img => img.id !== item.id), item] }
    workspaceRef.current = next
    onWorkspaceChangeRef.current(next)
    return item
  }, [api, projectId])
  const useGeneratedReference = useCallback((assetId: string) => {
    void composerRef.current?.attachGeneratedAsset(assetId)
  }, [])

  const viewerItems = useMemo<FlowMediaViewerItem[]>(() => {
    if (!activeBatch) return []
    const items: FlowMediaViewerItem[] = []
    for (const scene of activeBatch.scenes) {
      for (const asset of scene.assets) {
        const isImg = asset.kind === 'generated_image'
        items.push({
          kind: isImg ? 'image' : 'video',
          title: `Cena ${String(scene.sceneNumber).padStart(2, '0')} · ${isImg ? 'Imagem' : 'Vídeo'} v${asset.version}`,
          filePath: asset.filePath,
          isMock: asset.isMock,
          asset,
          sceneId: scene.id,
          subtitle:
            scene.mode === 'direct_video'
              ? scene.videoPrompt
              : isImg
                ? scene.imagePrompt
                : scene.motionPrompt,
        })
      }
    }
    return items
  }, [activeBatch])

  const activeQueueCount = useMemo(() => {
    if (!activeBatch) return 0
    return activeBatch.scenes.filter(
      (s) =>
        s.status === 'queued' ||
        s.status === 'generating_image' ||
        s.status === 'generating_video' ||
        s.status === 'waiting_image_approval',
    ).length
  }, [activeBatch])

  const railCounts = useMemo(() => {
    const scenes = activeBatch?.scenes ?? []
    const trashCount =
      (workspace?.trashedScenes?.length ?? 0) + (workspace?.trashedAssets?.length ?? 0)
    return {
      images: railCountsOverride?.images ?? scenes.filter((s) => s.mode === 'image_only').length,
      videos: railCountsOverride?.videos ?? scenes.filter((s) => s.mode !== 'image_only').length,
      references: displayedReferences.length,
      downloads: (!embeddedInLiveDirector && activeDownloads) || (workspace?.batches.reduce(
        (acc, b) => acc + b.scenes.reduce((a, s) => a + s.assets.length, 0),
        0,
      ) ?? 0),
      library: projectImages.filter((i) => i.approvalStatus === 'approved' || i.reusable).length,
      trash: trashCount,
    }
  }, [activeBatch, activeDownloads, displayedReferences, embeddedInLiveDirector, projectImages, railCountsOverride, workspace])

  function requestBack() {
    if (composerDirty) {
      setConfirmBackOpen(true)
      return
    }
    onBackToProjects()
  }

  async function commitTitle() {
    setEditingTitle(false)
    const clean = titleDraft.trim()
    if (!clean || clean === workspace?.projectName) {
      setTitleDraft(workspace?.projectName ?? '')
      return
    }
    try {
      await api.projects.update(projectId, { name: clean })
      await refreshWorkspace()
      push('Nome do projeto atualizado.', 'success')
    } catch (err) {
      pushError(err, 'Falha ao renomear projeto.')
    }
  }

  async function toggleProjectStatus() {
    if (!workspace) return
    const nextStatus = workspace.flowStatus === 'paused' ? 'active' : 'paused'
    try {
      await api.projects.update(projectId, { flowStatus: nextStatus })
      if (nextStatus === 'paused' && activeBatch?.status === 'running') {
        await api.flowVideo.pauseBatch(activeBatch.id)
      }
      await refreshWorkspace()
      push(nextStatus === 'paused' ? 'Projeto pausado.' : 'Projeto retomado.', 'success')
    } catch (err) {
      pushError(err, 'Falha ao alterar estado do projeto.')
    }
  }

  function handleExportProject() {
    if (!activeBatch) return
    const ids = selectedFlowBatchAssetIds(activeBatch)
    if (!ids.length) {
      onSelectRailTab('downloads')
      return
    }
    setDownloadAssetIds(ids)
  }

  const startGeneration = useCallback(
    async (request: FlowGenerationRequest, batch = activeBatchRef.current) => {
      const caps = capabilitiesRef.current
      if (!batch || !caps) {
        pushError(new Error('Selecione um lote e conecte o provedor Atlas Flow.'), 'Não foi possível iniciar a geração.')
        return
      }
      const blocker = getFlowGenerationBlocker(batch, caps, workspaceRef.current?.images ?? [], request)
      if (blocker) {
        pushError(new Error(blocker), 'Não foi possível iniciar a geração.')
        return
      }
      await generationQueueRef.current.enqueue(batch.id, request, async () => {
        try {
          const next = await executeDirectFlowGeneration(api.flowVideo, batch.id, request, caps)
          if (!next) throw new Error('A cena ou lote não está mais disponível.')
          // Não substitui o lote/projeto que o usuário abriu enquanto aguardava o aceite.
          if (workspaceRef.current?.projectId === next.projectId && activeBatchRef.current?.id === next.id) {
            applyBatchLocally(next)
          }
          push(caps.isMock ? 'Geração adicionada à fila simulada.' : 'Geração adicionada à fila do Flow.', 'success')
        } catch (err) {
          pushError(err, 'Não foi possível iniciar a geração.')
        }
      })
    },
    [api, applyBatchLocally, push, pushError],
  )

  async function handleSubmitComposer(input: {
    mode: FlowVideoSceneMode
    imagePrompt: string
    motionPrompt: string
    videoPrompt: string
    useApprovedImageId: string | null
    attachedRefIds: string[]
    settings: FlowVideoGenerationSettings
    runImmediately: boolean
  }) {
    if (!activeBatch) return
    const snapshots: Record<string, ReturnType<typeof toRefSnapshot>> = {}
    for (const id of input.attachedRefIds) {
      const item = imagesById.get(id)
      if (!item) throw new Error('Uma referência anexada não está mais disponível no projeto.')
      snapshots[id] = toRefSnapshot(item)
    }
    const updatedBatch = await api.flowVideo.addScene({
      batchId: activeBatch.id,
      mode: input.mode,
      surface: input.mode === 'image_only' ? 'images' : 'videos',
      imagePrompt: input.imagePrompt,
      motionPrompt: input.motionPrompt,
      videoPrompt: input.videoPrompt,
      useApprovedImageId: input.useApprovedImageId,
      refOverrides: {
        includeIds: input.attachedRefIds,
        excludeIds: [],
        snapshots,
      },
      settings: input.settings,
    })
    if (!updatedBatch) return
    const createdScene = updatedBatch.scenes[updatedBatch.scenes.length - 1]
    applyBatchLocally(updatedBatch)

    if (!input.runImmediately || !createdScene) {
      push('Cena salva como rascunho na fila.', 'success')
      return
    }

    await startGeneration({ kind: 'start', onlySceneIds: [createdScene.id] }, updatedBatch)
  }

  const handleGenerateAll = useCallback(
    (sceneIds: string[]) => startGeneration({ kind: 'start', onlySceneIds: sceneIds, bulk: true }),
    [startGeneration],
  )

  const handleRegenerateScene = useCallback(
    (sceneId: string, target: 'auto' | 'image' | 'video') =>
      startGeneration({ kind: 'regenerate', sceneId, target }),
    [startGeneration],
  )

  const handleGalleryUpdateScene = useCallback(
    async (sceneId: string, patch: Partial<FlowVideoScene>) => {
      const updatedScene = await api.flowVideo.updateScene({ sceneId, patch })
      const currBatch = activeBatchRef.current
      if (updatedScene && currBatch) {
        applyBatchLocally({
          ...currBatch,
          scenes: currBatch.scenes.map((s) => (s.id === sceneId ? updatedScene : s)),
        })
      }
    },
    [api, applyBatchLocally],
  )

  const handleGalleryApproveImage = useCallback(
    async (sceneId: string, assetId: string) => {
      if (approveWithoutDownloadModal) {
        try {
          const updated = await api.flowVideo.approveSceneImage({ sceneId, assetId })
          if (!updated) throw new Error('Não foi possível aprovar a imagem.')
          applyBatchLocally(updated)
          push('Versão aprovada. Use "Baixar restantes" quando quiser baixar todas de uma vez.', 'success')
        } catch (err) {
          pushError(err, 'Não foi possível aprovar a imagem.')
        }
        return
      }
      setDownloadApproval({ sceneId, assetId })
      setDownloadAssetIds([assetId])
    },
    [api, applyBatchLocally, approveWithoutDownloadModal, push, pushError],
  )

  const handleGalleryRejectImage = useCallback(
    async (sceneId: string, assetId: string) => {
      const updated = await api.flowVideo.rejectSceneImage({ sceneId, assetId })
      applyBatchLocally(updated)
    },
    [api, applyBatchLocally],
  )

  const handleGallerySelectVideoVersion = useCallback(
    async (sceneId: string, assetId: string) => {
      const updated = await api.flowVideo.selectSceneVideoVersion({ sceneId, assetId })
      applyBatchLocally(updated)
    },
    [api, applyBatchLocally],
  )

  const handleGalleryExportAsset = useCallback(
    async (assetId: string) => { setDownloadAssetIds([assetId]) },
    [],
  )

  const handleGalleryTrashScene = useCallback(
    async (sceneId: string) => {
      const next = await api.flowVideo.softDeleteScene(sceneId)
      if (next) onWorkspaceChangeRef.current(next)
      push('Cena movida para a Lixeira.', 'success')
    },
    [api, push],
  )

  const handleGalleryTrashAsset = useCallback(
    async (assetId: string) => {
      const next = await api.flowVideo.softDeleteAsset(assetId)
      if (next) onWorkspaceChangeRef.current(next)
      push('Versão movida para a Lixeira.', 'success')
    },
    [api, push],
  )

  const handleGalleryConfirmReconciliation = useCallback(
    async (sceneId: string) => {
      await api.flowVideo.confirmReconciliation({
        sceneId,
        confirmedPaidRun: !capabilitiesRef.current?.isMock,
      })
      await refreshWorkspace(activeBatchRef.current?.id)
    },
    [api, refreshWorkspace],
  )

  const handlePickApprovedImage = useCallback(
    (sceneId: string) => setImageBrowserTarget({ kind: 'approved_source', sceneId }),
    [],
  )
  const handlePickSceneRef = useCallback(
    (sceneId: string) => setImageBrowserTarget({ kind: 'scene_ref', sceneId }),
    [],
  )
  const handleOpenBatchEditor = useCallback(() => setBatchEditorOpen(true), [])
  const handleOpenReferencesTab = useCallback(
    () => onSelectRailTab('references'),
    [onSelectRailTab],
  )

  if (loading && !workspace) {
    return (
      <div className="flex h-full flex-col bg-bg">
        <div className="h-[52px] border-b border-border-soft bg-topbar" />
        <div className="flex flex-1 items-center justify-center">
          <div className="flex flex-col items-center gap-3 text-xs text-muted">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-accent border-t-transparent" />
            <span>Abrindo projeto…</span>
          </div>
        </div>
      </div>
    )
  }

  if (error && !workspace) {
    return (
      <div className="flex h-full flex-col items-center justify-center bg-bg p-6 text-center">
        <AlertTriangle className="h-7 w-7 text-danger" />
        <p className="mt-3 text-sm font-semibold text-ivory">Não foi possível abrir este projeto</p>
        <p className="mt-1 max-w-md text-xs text-muted">{error}</p>
        <div className="mt-4 flex items-center gap-2">
          <Button type="button" variant="secondary" onClick={onBackToProjects}>
            Voltar à lista
          </Button>
          <Button
            type="button"
            variant="primary"
            icon={<RefreshCw className="h-3.5 w-3.5" />}
            onClick={onRetryLoad}
          >
            Tentar novamente
          </Button>
        </div>
      </div>
    )
  }

  if (!workspace) return null

  const flowTargetLabel =
    activeBatch?.flowProjectMode === 'create_new'
      ? `Flow: novo (${activeBatch.flowProjectTitle || workspace.projectName})`
      : activeBatch?.flowProjectMode === 'existing' && activeBatch.flowProjectId
        ? `Flow: ${activeBatch.flowProjectTitle || activeBatch.flowProjectId}`
        : activeBatch?.flowProjectMode === 'automatic_review'
          ? 'Flow: vínculo precisa de revisão'
          : 'Flow: sincronização automática pendente'

  return (
    <div className="flex h-full min-h-0 flex-col bg-bg text-text">
      {/* Slim Editor Topbar */}
      <header className="flex h-[52px] shrink-0 items-center justify-between gap-3 border-b border-border-soft bg-topbar px-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            onClick={requestBack}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium text-muted transition hover:bg-hover hover:text-text"
            title="Voltar à lista de projetos"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Projetos</span>
          </button>

          <span className="h-4 w-px bg-border-soft" />

          {editingTitle ? (
            <input
              ref={titleInputRef}
              value={titleDraft}
              onChange={(e) => setTitleDraft(e.target.value)}
              onBlur={() => void commitTitle()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void commitTitle()
                if (e.key === 'Escape') {
                  setTitleDraft(workspace.projectName)
                  setEditingTitle(false)
                }
              }}
              className="h-8 w-48 rounded-lg border border-accent/60 bg-input px-2.5 text-sm font-semibold text-text outline-none sm:w-64"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingTitle(true)}
              className="group flex min-w-0 items-center gap-1.5 rounded-lg px-2 py-1 text-left transition hover:bg-hover"
              title="Clique para renomear o projeto"
            >
              <span className="truncate font-display text-lg leading-none text-ivory">
                {workspace.projectName}
              </span>
              <Pencil className="h-3 w-3 shrink-0 text-muted-2 opacity-0 transition group-hover:opacity-100" />
            </button>
          )}

          <button
            type="button"
            onClick={() => void toggleProjectStatus()}
            className={cn(
              'hidden items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs font-medium transition md:inline-flex',
              workspace.flowStatus === 'paused'
                ? 'border-caution/30 bg-caution/12 text-caution'
                : 'border-border-soft bg-elevated text-muted hover:text-text',
            )}
            title="Alternar estado Ativo / Pausado"
          >
            {workspace.flowStatus === 'paused' ? (
              <>
                <Pause className="h-3 w-3" /> Pausado
              </>
            ) : (
              <>
                <Play className="h-3 w-3 text-muted" /> Ativo
              </>
            )}
          </button>

          {embeddedInLiveDirector && (
            <button
              type="button"
              onClick={() => setSettingsDrawerOpen(true)}
              className="hidden items-center gap-1.5 rounded-lg border border-border-soft bg-elevated/70 px-2.5 py-1 text-xs text-muted transition hover:border-border hover:bg-hover hover:text-text xl:inline-flex"
              title="Configurar destino no Google Flow"
            >
              <FolderKanban className="h-3.5 w-3.5 text-muted" />
              <span className="max-w-[180px] truncate">{flowTargetLabel}</span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenProviderModal}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition hover:border-border-strong',
              connBadge.pillClass,
            )}
            title={capabilities?.authHint ?? 'Configurar conexão FlowPilot / MCP / Simulado'}
          >
            <span className={cn('h-1.5 w-1.5 rounded-full', connBadge.dotClass)} />
            <span className="hidden md:inline">{connBadge.label}</span>
            <span className="md:hidden">{connBadge.shortLabel}</span>
          </button>

          <button
            type="button"
            onClick={() => setJobsDrawerMode('history')}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-hover hover:text-text"
            title="Histórico de execuções"
          >
            <Clock className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Histórico</span>
          </button>

          <button
            type="button"
            onClick={() => setJobsDrawerMode('queue')}
            className="relative inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-hover hover:text-text"
            title="Fila de geração"
          >
            <ListChecks className="h-3.5 w-3.5" />
            <span className="hidden lg:inline">Fila</span>
            {activeQueueCount > 0 && (
              <span className="rounded bg-accent px-1.5 font-mono text-xs font-semibold tabular-nums text-on-accent">
                {activeQueueCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSettingsDrawerOpen(true)}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-hover hover:text-text"
            title={embeddedInLiveDirector ? 'Configurações do projeto' : `Configurações do projeto · destino: ${flowTargetLabel}`}
            aria-label="Configurações do projeto"
          >
            <Settings className="h-3.5 w-3.5" />
            <span className="hidden max-w-[180px] truncate xl:inline">{embeddedInLiveDirector ? 'Configurações' : flowTargetLabel}</span>
          </button>

          {embeddedInLiveDirector && (
            <button type="button" onClick={() => onSelectRailTab('downloads')}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-muted transition hover:bg-hover hover:text-text"
              title="Acompanhar downloads em segundo plano">
              <Download className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Downloads</span>
              {activeDownloads > 0 && <span className="rounded bg-accent px-1.5 font-mono text-xs font-semibold tabular-nums text-on-accent">{activeDownloads}</span>}
            </button>
          )}

          <button
            type="button"
            onClick={handleExportProject}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-2.5 text-xs font-medium text-text transition hover:border-border hover:bg-hover"
            title="Baixar versões selecionadas do lote"
          >
            <Download className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Exportar</span>
          </button>
        </div>
      </header>

      {/* Main Workspace: Left Rail + Central Canvas */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <FlowLeftRail
          activeTab={railTab}
          counts={railCounts}
          onSelectTab={onSelectRailTab}
        />

        <section className="relative flex min-w-0 flex-1 flex-col overflow-hidden bg-bg">
          {!embeddedInLiveDirector && activeBatch?.notice ? (
            <p role="status" className="shrink-0 border-b border-caution/25 bg-caution/10 px-4 py-2 text-xs text-text">
              {activeBatch.notice}
            </p>
          ) : null}
          {/* Disconnected / Auth needed subtle inline notice (non-blocking) */}
          {capabilities && !capabilities.connected && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border-soft bg-surface px-4 py-2 text-xs">
              <span className="text-muted">
                FlowPilot local não conectado — você pode editar prompts e referências normalmente ou ativar o <strong className="text-text">Modo Simulado</strong>.
              </span>
              <div className="flex flex-wrap items-center gap-3">
                {onConnectFlowPilot && !capabilities.isMock && (
                  <button
                    type="button"
                    disabled={connectingFlowPilot}
                    onClick={() => void onConnectFlowPilot()}
                    className="inline-flex items-center gap-1 rounded-lg border border-accent/30 bg-accent/12 px-2.5 py-1 font-medium text-accent transition hover:bg-accent/20 disabled:opacity-60"
                  >
                    <Play className="h-3 w-3" />
                    {connectingFlowPilot ? 'Iniciando FlowPilot…' : 'Iniciar e conectar FlowPilot'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenProviderModal}
                  className="font-medium text-accent hover:underline"
                >
                  Configurar conexão
                </button>
              </div>
            </div>
          )}

          {capabilities && capabilities.connected && !capabilities.authenticated && !capabilities.isMock && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-caution/25 bg-caution/10 px-4 py-2 text-xs">
              <span className="text-text">
                FlowPilot conectado — falta fazer login na conta Google Flow para gerar ou consultar projetos remotos.
              </span>
              <div className="flex flex-wrap items-center gap-3">
                {onOpenFlowLogin && (
                  <button
                    type="button"
                    onClick={() => void onOpenFlowLogin()}
                    className="rounded-lg border border-caution/35 bg-caution/15 px-2.5 py-1 font-medium text-caution transition hover:bg-caution/25"
                  >
                    Abrir login Google (Chrome)
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenProviderModal}
                  className="font-medium text-caution hover:underline"
                >
                  Verificar / Configurar
                </button>
              </div>
            </div>
          )}

          {/* Scrollable Canvas */}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {railTab === 'preparation' && workspace.projectId === projectId && (
              <FlowPreparationPanel
                key={projectId}
                projectId={projectId}
                batches={workspace.batches}
                activeBatch={activeBatch}
                onSelectBatch={setSelectedBatchId}
                onCreateBatch={async () => {
                  const created = await api.flowVideo.createBatch({
                    projectId, title: 'Imagens do roteiro', mode: 'image_only',
                  })
                  if (workspaceRef.current?.projectId !== projectId) return
                  setSelectedBatchId(created.id)
                  await refreshWorkspace(created.id)
                  push('Lote de imagens criado.', 'success')
                }}
                onCreateMusicScenes={async (title, mode, entries) => {
                  if (workspaceRef.current?.projectId !== projectId) throw new Error('Selecione o projeto da música.')
                  const created = await api.flowVideo.createBatch({ projectId, title, mode })
                  const updated = await api.flowVideo.importScenes({ batchId: created.id, entries, preserveSceneNumbers: true })
                  if (!updated) throw new Error('Não foi possível importar os cortes.')
                  if (workspaceRef.current?.projectId !== projectId) return
                  setSelectedBatchId(created.id)
                  await refreshWorkspace(created.id)
                  push(`${entries.length} cenas preparadas sem iniciar geração.`, 'success')
                  onSelectRailTab(mode === 'image_only' ? 'images' : 'videos')
                }}
                onImport={async (entries) => {
                  const batch = activeBatchRef.current
                  if (!batch || batch.projectId !== projectId || workspaceRef.current?.projectId !== projectId) {
                    throw new Error('Selecione um lote deste projeto.')
                  }
                  const updated = await api.flowVideo.importScenes({
                    batchId: batch.id, entries, preserveSceneNumbers: true,
                  })
                  if (!updated) throw new Error('O lote não está mais disponível.')
                  if (workspaceRef.current?.projectId !== projectId) return
                  applyBatchLocally(updated)
                  push(`${entries.length} cena(s) adicionada(s) sem iniciar geração.`, 'success')
                  onSelectRailTab('images')
                }}
              />
            )}
            {(railTab === 'images' || railTab === 'videos') && (
              <Profiler
                id="FlowResultGallery"
                onRender={(_id, phase, actualDuration) => {
                  if (isFlowPerfEnabled() && actualDuration > 8) {
                    recordFlowPerfEvent(`react:ResultGallery:${phase}`, actualDuration, {
                      scenes: activeBatch?.scenes.length ?? 0,
                    })
                  }
                }}
              >
                <ResultGallery
                  surfaceTab={railTab}
                  batch={activeBatch}
                  downloadTasks={downloadTasks}
                  projectImages={projectImages}
                  capabilities={capabilities}
                  onGenerateAll={handleGenerateAll}
                  onDownloadAll4k={canDownloadAll4k ? openBulk4k : undefined}
                  onDownloadRemaining={openRemainingImages}
                  remainingDownloadCount={remainingSelections.length}
                  onUpdateScene={handleGalleryUpdateScene}
                  onApproveImage={handleGalleryApproveImage}
                  onRejectImage={handleGalleryRejectImage}
                  onSelectVideoVersion={handleGallerySelectVideoVersion}
                  onRegenerate={handleRegenerateScene}
                  onExportAsset={handleGalleryExportAsset}
                  onTrashScene={handleGalleryTrashScene}
                  onTrashAsset={handleGalleryTrashAsset}
                  onConfirmReconciliation={handleGalleryConfirmReconciliation}
                  onPreviewMedia={setPreviewTarget}
                  onPickApprovedImage={handlePickApprovedImage}
                  onPickSceneRef={handlePickSceneRef}
                  onUseGeneratedReference={useGeneratedReference}
                  onOpenBatchEditor={handleOpenBatchEditor}
                  onOpenReferencesTab={handleOpenReferencesTab}
                />
              </Profiler>
            )}

            {railTab === 'references' && (
              <Suspense fallback={LazyTabFallback}>
                <FlowReferencesPanel
                  projectId={projectId}
                  snapshot={snapshot}
                  images={displayedReferences}
                  allProjects={allProjects}
                  capabilities={capabilities}
                  bridgeStatus={bridgeStatus}
                  onSnapshotChange={onSnapshotChange}
                  onImagesReload={async () => {
                    await api.flowVideo.syncImages(projectId)
                    await refreshWorkspace(activeBatch?.id)
                  }}
                  onPreviewMedia={setPreviewTarget}
                  onOpenExtensionModal={onOpenExtensionModal}
                />
              </Suspense>
            )}

            {railTab === 'downloads' && (
              <Suspense fallback={LazyTabFallback}>
                <FlowDownloadsSubTab
                  onDownloadAssets={setDownloadAssetIds}
                  downloadTasks={downloadTasks}
                  onRetryDownload={retryDownload}
                  workspace={workspace}
                  onPreviewMedia={setPreviewTarget}
                />
              </Suspense>
            )}

            {railTab === 'library' && (
              <Suspense fallback={LazyTabFallback}>
                <FlowLibrarySubTab
                  workspace={workspace}
                  onWorkspaceChange={onWorkspaceChange}
                  onPreviewMedia={setPreviewTarget}
                />
              </Suspense>
            )}

            {railTab === 'trash' && (
              <Suspense fallback={LazyTabFallback}>
                <FlowTrashView
                  trashedScenes={workspace.trashedScenes ?? []}
                  trashedAssets={workspace.trashedAssets ?? []}
                  onRestoreScene={async (sceneId) => {
                    const next = await api.flowVideo.restoreScene(sceneId)
                    if (next) onWorkspaceChange(next)
                    push('Cena restaurada.', 'success')
                  }}
                  onPurgeScene={async (sceneId) => {
                    const next = await api.flowVideo.purgeScene({ projectId, sceneId })
                    if (next) onWorkspaceChange(next)
                    push('Cena excluída permanentemente.', 'success')
                  }}
                  onRestoreAsset={async (assetId) => {
                    const next = await api.flowVideo.restoreAsset(assetId)
                    if (next) onWorkspaceChange(next)
                    push('Mídia restaurada.', 'success')
                  }}
                  onPurgeAsset={async (assetId) => {
                    const next = await api.flowVideo.purgeAsset({ projectId, assetId })
                    if (next) onWorkspaceChange(next)
                    push('Mídia excluída permanentemente.', 'success')
                  }}
                />
              </Suspense>
            )}
          </div>

          {/* Floating Footer Composer on Images & Videos */}
          {(railTab === 'images' || railTab === 'videos') && (
            <FlowComposer
              ref={composerRef}
              onResolveGeneratedReference={registerGeneratedReference}
              surfaceTab={railTab}
              batch={activeBatch}
              projectImages={projectImages}
              tags={snapshot?.tags ?? []}
              capabilities={capabilities}
              onChangeBatchMode={async (mode: FlowVideoBatchMode) => {
                if (!activeBatch) return
                await api.flowVideo.updateBatch({ batchId: activeBatch.id, patch: { mode } })
                if (mode === 'direct_video' || mode === 'image_then_animate') {
                  await Promise.all(
                    activeBatch.scenes
                      .filter((s) => s.status === 'draft' && s.mode !== 'image_only')
                      .map((s) => api.flowVideo.updateScene({ sceneId: s.id, patch: { mode } })),
                  )
                }
                await refreshWorkspace(activeBatch.id)
              }}
              onChangeDefaultSettings={async (patch) => {
                if (!activeBatch || !workspace) return
                const targetBatchId = activeBatch.id
                const seq = ++settingsSeqRef.current
                const base = pendingSettingsRef.current ?? activeBatch.defaultSettings
                const nextDefaultSettings = { ...base, ...patch }
                pendingSettingsRef.current = nextDefaultSettings

                onWorkspaceChange({
                  ...workspace,
                  activeBatch:
                    workspace.activeBatch?.id === targetBatchId
                      ? { ...workspace.activeBatch, defaultSettings: nextDefaultSettings }
                      : workspace.activeBatch,
                  batches: workspace.batches.map((b) =>
                    b.id === targetBatchId ? { ...b, defaultSettings: nextDefaultSettings } : b,
                  ),
                })

                settingsQueueRef.current = settingsQueueRef.current
                  .catch(() => undefined)
                  .then(async () => {
                    try {
                      const updated = await api.flowVideo.updateBatch({
                        batchId: targetBatchId,
                        patch: { defaultSettings: nextDefaultSettings },
                      })
                      if (updated && settingsSeqRef.current === seq) {
                        applyBatchLocally(updated)
                      }
                    } catch (err) {
                      pushError(err, 'Falha ao salvar configuração do lote.')
                      await refreshWorkspace(targetBatchId)
                    }
                  })
                await settingsQueueRef.current
              }}
              onApplySettingsToPending={async (targetSettings) => {
                if (!activeBatch) return
                const candidates = flowSurfaceScenes(activeBatch.scenes, batchSurface).filter(
                  (s) => s.status === 'draft' || s.status === 'failed' || s.status === 'cancelled',
                )
                if (candidates.length === 0) return
                const candidateIds = new Set(candidates.map(scene => scene.id))
                try {
                  await Promise.all(
                    candidates.map((s) =>
                      api.flowVideo.updateScene({
                        sceneId: s.id,
                        patch: { settings: { ...s.settings, ...targetSettings } },
                      }),
                    ),
                  )
                  applyBatchLocally({
                    ...activeBatch,
                    scenes: activeBatch.scenes.map((s) =>
                      candidateIds.has(s.id)
                        ? { ...s, settings: { ...s.settings, ...targetSettings } }
                        : s,
                    ),
                  })
                  push(`Configuração aplicada a ${candidates.length} cena(s).`, 'success')
                } catch (err) {
                  pushError(err, 'Falha ao atualizar cenas pendentes.')
                }
              }}
              onToggleConsent={async (item: FlowProjectImageItem) => {
                await api.flowVideo.updateImageMeta({
                  imageId: item.id,
                  patch: { uploadRightsConsented: !item.uploadRightsConsented },
                })
                await refreshWorkspace(activeBatch?.id)
              }}
              onSubmitPrompt={handleSubmitComposer}
              onOpenBatchEditor={() => setBatchEditorOpen(true)}
              onOpenReferencesTab={() => onSelectRailTab('references')}
              onDirtyChange={setComposerDirty}
            />
          )}
        </section>
      </div>

      {/* Slide-over Batch Editor (lazy-mounted when open) */}
      {batchEditorOpen && (
        <Suspense fallback={null}>
          <BatchEditor
            open={batchEditorOpen}
            surfaceTab={batchSurface}
            batch={activeBatch}
            projectImages={projectImages}
            capabilities={capabilities}
            onClose={() => setBatchEditorOpen(false)}
        onImportEntries={async (entries, replaceExisting) => {
          if (!activeBatch) return
          const updated = await api.flowVideo.importScenes({
            batchId: activeBatch.id,
            entries,
            replaceExisting,
            surface: batchSurface,
          })
          if (!updated) throw new Error('Lote indisponível.')
          applyBatchLocally(updated)
          if (replaceExisting) await refreshWorkspace(activeBatch.id)
          push(`${entries.length} cena(s) adicionada(s) ao lote.`, 'success')
        }}
        onAddEmptyScene={async (mode) => {
          if (!activeBatch) return
          const updated = await api.flowVideo.addScene({ batchId: activeBatch.id, mode, surface: batchSurface })
          applyBatchLocally(updated)
        }}
        onUpdateScene={async (sceneId, patch) => {
          const updatedScene = await api.flowVideo.updateScene({ sceneId, patch })
          if (updatedScene && activeBatch) {
            applyBatchLocally({
              ...activeBatch,
              scenes: activeBatch.scenes.map((s) => (s.id === sceneId ? updatedScene : s)),
            })
          }
        }}
        onChangeDefaultSettings={async (patch) => {
          if (!activeBatch) return
          const targetBatchId = activeBatch.id
          const seq = ++settingsSeqRef.current
          const base = pendingSettingsRef.current ?? activeBatch.defaultSettings
          const nextDefaultSettings = { ...base, ...patch }
          pendingSettingsRef.current = nextDefaultSettings
          applyBatchLocally({
            ...activeBatch,
            defaultSettings: nextDefaultSettings,
          })
          settingsQueueRef.current = settingsQueueRef.current
            .catch(() => undefined)
            .then(async () => {
              const updated = await api.flowVideo.updateBatch({
                batchId: targetBatchId,
                patch: { defaultSettings: nextDefaultSettings },
              })
              if (updated && settingsSeqRef.current === seq) {
                applyBatchLocally(updated)
              }
            })
          await settingsQueueRef.current
        }}
        onApplySettingsToPending={async (targetSettings) => {
          if (!activeBatch) return
          const candidates = flowSurfaceScenes(activeBatch.scenes, batchSurface).filter(
            (s) => s.status === 'draft' || s.status === 'failed' || s.status === 'cancelled',
          )
          if (candidates.length === 0) return
          const candidateIds = new Set(candidates.map(scene => scene.id))
          await Promise.all(
            candidates.map((s) =>
              api.flowVideo.updateScene({
                sceneId: s.id,
                patch: { settings: { ...s.settings, ...targetSettings } },
              }),
            ),
          )
          applyBatchLocally({
            ...activeBatch,
            scenes: activeBatch.scenes.map((s) =>
              candidateIds.has(s.id)
                ? { ...s, settings: { ...s.settings, ...targetSettings } }
                : s,
            ),
          })
          push(`Configuração aplicada a ${candidates.length} cena(s).`, 'success')
        }}
        onMoveScene={async (sceneId, dir) => {
          if (!activeBatch) return
          const ids = flowSurfaceScenes(activeBatch.scenes, batchSurface).map((s) => s.id)
          const idx = ids.indexOf(sceneId)
          const target = idx + dir
          if (idx < 0 || target < 0 || target >= ids.length) return
          ;[ids[idx], ids[target]] = [ids[target]!, ids[idx]!]
          await api.flowVideo.reorderScenes({ batchId: activeBatch.id, orderedSceneIds: ids, surface: batchSurface })
          await refreshWorkspace(activeBatch.id)
        }}
        onDuplicateScene={async (sceneId) => {
          await api.flowVideo.duplicateScene(sceneId, batchSurface)
          await refreshWorkspace(activeBatch?.id)
        }}
        onTrashScene={async (sceneId) => {
          const next = await api.flowVideo.softDeleteScene(sceneId)
          if (next) onWorkspaceChange(next)
          push('Cena movida para a Lixeira.', 'success')
        }}
        onStartBatch={() => void startGeneration({ kind: 'start', onlySceneIds: getFlowBulkSceneIds(activeBatch, batchSurface), bulk: true })}
        onPauseBatch={async () => {
          if (!activeBatch) return
          await api.flowVideo.pauseBatch(activeBatch.id, flowSurfaceScenes(activeBatch.scenes, batchSurface).map(scene => scene.id))
          await refreshWorkspace(activeBatch.id)
        }}
        onResumeBatch={async () => {
          if (!activeBatch) return
          await api.flowVideo.resumeBatch(activeBatch.id, flowSurfaceScenes(activeBatch.scenes, batchSurface).map(scene => scene.id))
          await refreshWorkspace(activeBatch.id)
        }}
        onCancelPending={async () => {
          if (!activeBatch) return
          await api.flowVideo.cancelPendingOrActive({ batchId: activeBatch.id, sceneIds: flowSurfaceScenes(activeBatch.scenes, batchSurface).map(scene => scene.id) })
          await refreshWorkspace(activeBatch.id)
        }}
        onRetryFailed={() => {
          if (!activeBatch) return
          void startGeneration({
            kind: 'start',
            onlySceneIds: flowSurfaceScenes(activeBatch.scenes, batchSurface).filter((s) => s.status === 'failed').map((s) => s.id),
          })
        }}
        onPickApprovedImage={(sceneId) =>
          setImageBrowserTarget({ kind: 'approved_source', sceneId })
        }
            onPickBatchRefs={() => activeBatch && setImageBrowserTarget({ kind: 'batch_video_refs', batchId: activeBatch.id })}
            onPickSceneRef={(sceneId) =>
              setImageBrowserTarget({ kind: 'scene_ref', sceneId })
            }
          />
        </Suspense>
      )}

      {/* Queue / History Drawer (lazy-mounted when open) */}
      {jobsDrawerMode && (
        <Suspense fallback={null}>
          <JobsDrawer
            open={Boolean(jobsDrawerMode)}
            initialMode={jobsDrawerMode ?? 'queue'}
            workspace={workspace}
            activeBatch={activeBatch}
            capabilities={capabilities}
            onClose={() => setJobsDrawerMode(null)}
        onSelectBatch={(batchId) => setSelectedBatchId(batchId)}
        onCreateBatch={async (title) => {
          const created = await api.flowVideo.createBatch({
            projectId,
            title,
            mode: activeBatch?.mode ?? 'direct_video',
          })
          setSelectedBatchId(created.id)
          await refreshWorkspace(created.id)
          push('Novo lote criado.', 'success')
        }}
        onStartBatch={() => void startGeneration({ kind: 'start' })}
        onPauseBatch={async () => {
          if (!activeBatch) return
          await api.flowVideo.pauseBatch(activeBatch.id)
          await refreshWorkspace(activeBatch.id)
        }}
        onResumeBatch={async () => {
          if (!activeBatch) return
          await api.flowVideo.resumeBatch(activeBatch.id)
          await refreshWorkspace(activeBatch.id)
        }}
        onCancelPending={async () => {
          if (!activeBatch) return
          await api.flowVideo.cancelPendingOrActive({ batchId: activeBatch.id })
          await refreshWorkspace(activeBatch.id)
        }}
        onRetryFailed={() => {
          if (!activeBatch) return
          void startGeneration({
            kind: 'start',
            onlySceneIds: activeBatch.scenes.filter((s) => s.status === 'failed').map((s) => s.id),
          })
        }}
            onConfirmReconciliation={async (sceneId) => {
              await api.flowVideo.confirmReconciliation({
                sceneId,
                confirmedPaidRun: !capabilities?.isMock,
              })
              await refreshWorkspace(activeBatch?.id)
            }}
          />
        </Suspense>
      )}

      {/* Settings Drawer */}
      {settingsDrawerOpen && (
        <Suspense fallback={null}>
          <FlowSettingsDrawer
            open={settingsDrawerOpen}
            workspace={workspace}
            activeBatch={activeBatch}
            capabilities={capabilities}
            onClose={() => setSettingsDrawerOpen(false)}
            onWorkspaceRefresh={onRefreshAll}
            onOpenProviderModal={onOpenProviderModal}
            onOpenExtensionModal={onOpenExtensionModal}
          />
        </Suspense>
      )}

      {/* Media Viewer with Real Zoom */}
      {previewTarget && (
        <Suspense fallback={null}>
          <MediaViewer
            target={previewTarget}
            items={viewerItems}
            onSelectTarget={setPreviewTarget}
            onClose={() => setPreviewTarget(null)}
            onApproveImage={(sceneId, assetId) => {
              setPreviewTarget(null)
              void handleGalleryApproveImage(sceneId, assetId)
            }}
            onRejectImage={(sceneId, assetId) => {
              void api.flowVideo
                .rejectSceneImage({ sceneId, assetId })
                .then(() => refreshWorkspace(activeBatch?.id))
            }}
            onRegenerate={(sceneId, kind) => {
              void handleRegenerateScene(sceneId, kind)
            }}
            onExportAsset={(assetId) => {
              setPreviewTarget(null)
              setDownloadAssetIds([assetId])
            }}
          />
        </Suspense>
      )}

      {downloadAssetIds && <FlowDownloadDialog key={downloadAssetIds.join(',') + (downloadApproval ? ':approve' : '')} projectId={projectId} assetIds={downloadAssetIds} approval={downloadApproval} bulkImage4k={bulkImage4k} remainingImagesOnly={remainingImagesOnly} onDeclaredPlanChange={setDeclaredDownloadPlan} onQueued={refreshDownloads} onApproved={applyBatchLocally} onClose={() => { setDownloadAssetIds(null); setDownloadApproval(null); setBulkImage4k(false); setRemainingImagesOnly(false) }} />}

      {/* Reference / Approved image picker for scenes */}
      {imageBrowserTarget && activeBatch && (() => {
        const target = imageBrowserTarget
        if (target.kind === 'batch_video_refs') {
          if (target.batchId !== activeBatch.id) return null
          return <Suspense fallback={null}>
            <FlowApprovedImagesBrowserModal
              key={`batch-refs:${activeBatch.id}`} open aboveDrawer title="Referências de todos os vídeos do lote"
              images={projectImages} onlyApproved={false}
              multiSelect={{
                initialIds: activeBatch.batchRefOverrides.includeIds,
                automaticLabel: 'Somente tags do prompt',
                maxReferences: capabilities?.maxReferenceImages,
                description: 'A seleção vale para todos os vídeos do lote, inclusive os novos. As referências individuais serão redefinidas; tags do prompt continuam sendo acrescentadas automaticamente.',
                onSave: async ids => {
                  if (activeBatchRef.current?.id !== target.batchId) throw new Error('O lote mudou. Abra novamente.')
                  const items = (ids ?? []).map(id => {
                    const item = workspaceRef.current?.images.find(img => img.id === id)
                    if (!item?.exists || item.approvalStatus === 'rejected') throw new Error('Uma referência foi removida ou rejeitada.')
                    return item
                  })
                  const updated = await api.flowVideo.updateBatch({ batchId: target.batchId, patch: {
                    batchRefOverrides: { ...createExactReferenceSelection(items), videoOnly: true },
                    applyVideoRefsToAllScenes: true,
                  } })
                  if (!updated) throw new Error('Não foi possível aplicar as referências.')
                  if (activeBatchRef.current?.id === target.batchId) applyBatchLocally(updated)
                  push(`${items.length} referência(s) comum(ns) aplicada(s) aos vídeos. Tags automáticas mantidas.`, 'success')
                },
              }}
              onClose={() => setImageBrowserTarget(null)}
              onSelect={() => {}}
            />
          </Suspense>
        }
        const scene = activeBatch.scenes.find(s => s.id === target.sceneId)
        if (!scene) return null
        const scoped = resolveVideoSceneReferences({ projectImages, batchOverride: activeBatch.batchRefOverrides, scene })
        const isReference = target.kind === 'scene_ref'
        return (
          <Suspense fallback={null}>
            <FlowApprovedImagesBrowserModal
              key={target.kind + ':' + scene.id}
              open
              aboveDrawer={batchEditorOpen}
              title={isReference ? `Referências · Cena ${String(scene.sceneNumber).padStart(2, '0')}` : 'Escolher imagem aprovada (startFrame)'}
              images={isReference ? displayedReferences : projectImages}
              onlyApproved={!isReference}
              selectedId={scene.useApprovedImageId}
              multiSelect={isReference ? {
                initialIds: scoped.effective.map(ref => ref.item.id),
                automaticLabel: 'Usar referências do lote e tags',
                description: scene.mode === 'direct_video' ? 'A seleção individual substitui o lote. Tags no prompt ainda são adicionadas; remova as tags para não usar nenhuma referência.' : undefined,
                maxReferences: capabilities?.maxReferenceImages,
                onSave: async (ids) => {
                  const currentBatch = activeBatchRef.current
                  if (currentBatch?.id !== activeBatch.id) throw new Error('O lote foi alterado. Abra a cena novamente.')
                  const currentScene = currentBatch.scenes.find(s => s.id === scene.id)
                  if (!currentScene) throw new Error('A cena não está mais disponível.')
                  if (['queued', 'generating_image', 'generating_video'].includes(currentScene.status)) {
                    throw new Error('Pause ou cancele a fila desta cena antes de alterar as referências.')
                  }
                  const items = (ids ?? []).map(id => {
                    const item = workspaceRef.current?.images.find(img => img.id === id)
                    if (!item?.exists || item.approvalStatus === 'rejected') throw new Error('Uma referência foi removida ou rejeitada. Revise a seleção.')
                    return item
                  })
                  const updated = await api.flowVideo.updateScene({
                    sceneId: scene.id,
                    patch: { refOverrides: ids === null ? EMPTY_REF_OVERRIDE : createExactReferenceSelection(items) },
                  })
                  if (!updated) throw new Error('Não foi possível salvar as referências.')
                  const latest = activeBatchRef.current
                  if (latest?.id === activeBatch.id) applyBatchLocally({
                    ...latest, scenes: latest.scenes.map(s => s.id === updated.id ? updated : s),
                  })
                  push(ids === null ? 'Referências automáticas restauradas.' : ids.length ? `${ids.length} referência(s) salva(s).` : 'Seleção individual vazia. Tags do prompt continuam ativas.', 'success')
                },
              } : undefined}
              onClose={() => setImageBrowserTarget(null)}
              onSelect={(item) => {
                void api.flowVideo.updateScene({
                  sceneId: scene.id,
                  patch: { useApprovedImageId: item.id },
                }).then(() => refreshWorkspace(activeBatch.id))
                push('Imagem aprovada vinculada à cena.', 'success')
              }}
            />
          </Suspense>
        )
      })()}

      {/* Unsaved draft guard */}
      <ConfirmDialog
        open={confirmBackOpen}
        title="Rascunho não enviado"
        message="Você tem um prompt digitado no compositor que ainda não foi adicionado à fila. Deseja voltar para a lista de projetos mesmo assim?"
        confirmLabel="Voltar para Projetos"
        tone="warning"
        onConfirm={() => {
          setConfirmBackOpen(false)
          setComposerDirty(false)
          onBackToProjects()
        }}
        onClose={() => setConfirmBackOpen(false)}
      />
    </div>
  )
}
