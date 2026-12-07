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
  estimateModelCredits,
  resolveScopedReferences,
  toRefSnapshot,
  validateSceneBeforeSubmit,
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
import { ConfirmDialog, Modal } from '../Modal'
import { useToast } from '../Toast'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import { FlowComposer } from './FlowComposer'
import { FlowLeftRail, type FlowEditorRailTab } from './FlowLeftRail'
import type { FlowMediaViewerItem } from './MediaViewer'
import { ResultGallery } from './ResultGallery'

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
}) {
  const api = getAtlasApi()
  const { push, pushError } = useToast()

  const [selectedBatchId, setSelectedBatchId] = useState<string | null>(null)
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [composerDirty, setComposerDirty] = useState(false)
  const [confirmBackOpen, setConfirmBackOpen] = useState(false)

  const [batchEditorOpen, setBatchEditorOpen] = useState(false)
  const [jobsDrawerMode, setJobsDrawerMode] = useState<'queue' | 'history' | null>(null)
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false)
  const [previewTarget, setPreviewTarget] = useState<FlowMediaViewerItem | null>(null)

  const [imageBrowserTarget, setImageBrowserTarget] = useState<
    | { kind: 'approved_source'; sceneId: string }
    | { kind: 'scene_ref'; sceneId: string }
    | null
  >(null)

  const [confirmStartOpen, setConfirmStartOpen] = useState(false)
  const [pendingStartSceneIds, setPendingStartSceneIds] = useState<string[] | undefined>(undefined)
  const [pendingRegenerate, setPendingRegenerate] = useState<{
    sceneId: string
    target: 'auto' | 'image' | 'video'
  } | null>(null)
  const [busyAction, setBusyAction] = useState(false)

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

  useEffect(() => {
    pendingSettingsRef.current = activeBatchDefaultSettingsRef.current
  }, [activeBatch?.id])

  const capabilities: FlowProviderCapabilities | null = workspace?.capabilities ?? null
  const projectImages = useMemo(() => workspace?.images ?? [], [workspace])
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

  const applyBatchLocally = useCallback((updated: FlowVideoBatch | null | undefined) => {
    const curr = workspaceRef.current
    if (!updated || !curr) return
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
      images: scenes.filter((s) => s.mode === 'image_only').length,
      videos: scenes.filter((s) => s.mode !== 'image_only').length,
      references: projectImages.length,
      downloads: workspace?.batches.reduce(
        (acc, b) => acc + b.scenes.reduce((a, s) => a + s.assets.length, 0),
        0,
      ) ?? 0,
      library: projectImages.filter((i) => i.approvalStatus === 'approved' || i.reusable).length,
      trash: trashCount,
    }
  }, [activeBatch, projectImages, workspace])

  // Pre-start validation + credit summary
  const preStartSummary = useMemo(() => {
    if (!activeBatch || !capabilities) return null
    const targetIds = pendingStartSceneIds
      ? new Set(pendingStartSceneIds)
      : pendingRegenerate
        ? new Set([pendingRegenerate.sceneId])
        : null
    const scenes = activeBatch.scenes.filter((s) => {
      if (targetIds && !targetIds.has(s.id)) return false
      if (pendingRegenerate) return true
      return s.status === 'draft' || s.status === 'paused' || s.status === 'failed' || s.status === 'cancelled'
    })
    const errors: string[] = []
    if (capabilities.requiresFlowProjectSelection) {
      const mode = activeBatch.flowProjectMode ?? 'unspecified'
      if (mode === 'unspecified' || (mode === 'existing' && !activeBatch.flowProjectId)) {
        errors.push(
          'Selecione um projeto destino no Google Flow (Configurações → Destino no Google Flow) antes de iniciar geração real.',
        )
      }
    }
    const unconsentedMap = new Map<string, FlowProjectImageItem>()
    let estimatedCreditsTotal = 0
    let hasAllEstimates = scenes.length > 0
    for (const scene of scenes) {
      const scoped = resolveScopedReferences({
        projectImages,
        batchOverride: activeBatch.batchRefOverrides,
        sceneOverride: scene.refOverrides,
        promptTexts: [scene.imagePrompt, scene.motionPrompt, scene.videoPrompt],
      })
      for (const eff of scoped.effective) {
        const img = imagesById.get(eff.item.id)
        if (img && !img.uploadRightsConsented) {
          unconsentedMap.set(img.id, img)
        }
      }
      if (scene.useApprovedImageId) {
        const src = imagesById.get(scene.useApprovedImageId)
        if (src && !src.uploadRightsConsented) {
          unconsentedMap.set(src.id, src)
        }
      }
      const issues = validateSceneBeforeSubmit({
        scene,
        effectiveRefs: scoped.effective,
        approvedImagesById: imagesById,
        capabilities,
      })
      for (const issue of issues) {
        if (issue.severity === 'error') {
          errors.push(`Cena ${String(scene.sceneNumber).padStart(2, '0')}: ${issue.message}`)
        }
      }
      if (scene.mode === 'image_only') {
        const imgModel =
          capabilities.image.models.find((m) => m.id === scene.settings.imageModel) ??
          capabilities.image.models[0]
        const est = estimateModelCredits(imgModel, scene.settings, scene.settings.imageVariants)
        if (est === null) hasAllEstimates = false
        else estimatedCreditsTotal += est
      } else if (scene.mode === 'direct_video') {
        const model =
          capabilities.directVideo.models.find((m) => m.id === scene.settings.videoModel) ??
          capabilities.directVideo.models[0]
        const est = estimateModelCredits(model, scene.settings, 1)
        if (est === null) hasAllEstimates = false
        else estimatedCreditsTotal += est
      } else {
        if (!scene.useApprovedImageId) {
          const imgModel =
            capabilities.image.models.find((m) => m.id === scene.settings.imageModel) ??
            capabilities.image.models[0]
          const imgEst = estimateModelCredits(imgModel, scene.settings, scene.settings.imageVariants)
          if (imgEst === null) hasAllEstimates = false
          else estimatedCreditsTotal += imgEst
        }
        const vidModel =
          capabilities.imageToVideo.models.find((m) => m.id === scene.settings.videoModel) ??
          capabilities.imageToVideo.models[0]
        const vidEst = estimateModelCredits(vidModel, scene.settings, 1)
        if (vidEst === null) hasAllEstimates = false
        else estimatedCreditsTotal += vidEst
      }
    }

    return {
      total: scenes.length,
      errors,
      unconsentedRefs: Array.from(unconsentedMap.values()),
      estimatedCredits:
        hasAllEstimates
          ? estimatedCreditsTotal
          : estimatedCreditsTotal > 0
            ? estimatedCreditsTotal
            : null,
    }
  }, [activeBatch, capabilities, pendingStartSceneIds, pendingRegenerate, projectImages, imagesById])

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

  async function handleExportProject() {
    if (!activeBatch) return
    if (activeBatch.scenes.every((s) => s.assets.length === 0)) {
      onSelectRailTab('downloads')
      return
    }
    try {
      const res = await api.flowVideo.exportBatch({
        batchId: activeBatch.id,
        includeMetadata: true,
      })
      if (res) {
        push(`${res.exportedFiles.length} arquivo(s) exportado(s).`, 'success')
      }
    } catch (err) {
      pushError(err, 'Falha ao exportar lote.')
    }
  }

  function openStartConfirmation(onlySceneIds?: string[]) {
    setPendingRegenerate(null)
    setPendingStartSceneIds(onlySceneIds)
    setConfirmStartOpen(true)
  }

  async function handleConfirmStart() {
    if (!activeBatch || !capabilities) return
    setBusyAction(true)
    try {
      if (pendingRegenerate) {
        await api.flowVideo.regenerateScene({
          sceneId: pendingRegenerate.sceneId,
          target: pendingRegenerate.target,
          confirmedPaidRun: !capabilities.isMock,
        })
      } else {
        await api.flowVideo.startBatch({
          batchId: activeBatch.id,
          onlySceneIds: pendingStartSceneIds,
          confirmedPaidRun: !capabilities.isMock,
        })
      }
      setConfirmStartOpen(false)
      setPendingStartSceneIds(undefined)
      setPendingRegenerate(null)
      await refreshWorkspace(activeBatch.id)
      push(
        capabilities.isMock
          ? 'Geração iniciada em Modo Simulado (Dev).'
          : 'Geração iniciada no FlowPilot.',
        'success',
      )
    } catch (err) {
      pushError(err, 'Não foi possível iniciar a geração.')
    } finally {
      setBusyAction(false)
    }
  }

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
      if (item) snapshots[id] = toRefSnapshot(item)
    }
    const updatedBatch = await api.flowVideo.addScene({
      batchId: activeBatch.id,
      mode: input.mode,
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

    if (capabilities?.isMock) {
      try {
        const started = await api.flowVideo.startBatch({
          batchId: updatedBatch.id,
          onlySceneIds: [createdScene.id],
          confirmedPaidRun: false,
        })
        applyBatchLocally(started)
      } catch (err) {
        pushError(err, 'Falha ao iniciar geração simulada.')
      }
    } else {
      openStartConfirmation([createdScene.id])
    }
  }

  const handleRegenerateScene = useCallback(
    async (sceneId: string, target: 'auto' | 'image' | 'video') => {
      const caps = capabilitiesRef.current
      if (!caps) return
      if (caps.isMock) {
        try {
          await api.flowVideo.regenerateScene({
            sceneId,
            target,
            confirmedPaidRun: false,
          })
          await refreshWorkspace(activeBatchRef.current?.id)
        } catch (err) {
          pushError(err, 'Falha ao regenerar cena.')
        }
        return
      }
      setPendingStartSceneIds(undefined)
      setPendingRegenerate({ sceneId, target })
      setConfirmStartOpen(true)
    },
    [api, pushError, refreshWorkspace],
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
      const updated = await api.flowVideo.approveSceneImage({ sceneId, assetId })
      applyBatchLocally(updated)
    },
    [api, applyBatchLocally],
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
    async (assetId: string) => {
      const saved = await api.flowVideo.exportAsset({ assetId })
      if (saved) push(`Salvo em ${saved}`, 'success')
    },
    [api, push],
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
        : 'Vínculo Flow pendente'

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
                <Play className="h-3 w-3 text-accent" /> Ativo
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSettingsDrawerOpen(true)}
            className="hidden items-center gap-1.5 rounded-lg border border-border-soft bg-elevated/70 px-2.5 py-1 text-xs text-muted transition hover:border-border hover:bg-hover hover:text-text xl:inline-flex"
            title="Configurar destino no Google Flow"
          >
            <FolderKanban className="h-3.5 w-3.5 text-accent" />
            <span className="max-w-[180px] truncate">{flowTargetLabel}</span>
          </button>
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
            title="Configurações do projeto"
          >
            <Settings className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Configurações</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportProject()}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-soft bg-elevated px-2.5 text-xs font-medium text-text transition hover:border-border hover:bg-hover"
            title="Exportar resultados e metadados"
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
                  projectImages={projectImages}
                  capabilities={capabilities}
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
                  images={projectImages}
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
                const candidates = activeBatch.scenes.filter(
                  (s) => s.status === 'draft' || s.status === 'failed' || s.status === 'cancelled',
                )
                if (candidates.length === 0) return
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
                      s.status === 'draft' || s.status === 'failed' || s.status === 'cancelled'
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
            surfaceTab={railTab === 'images' ? 'images' : 'videos'}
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
          })
          applyBatchLocally(updated)
          push(`${entries.length} cena(s) adicionada(s) ao lote.`, 'success')
        }}
        onAddEmptyScene={async (mode) => {
          if (!activeBatch) return
          const updated = await api.flowVideo.addScene({ batchId: activeBatch.id, mode })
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
          const candidates = activeBatch.scenes.filter(
            (s) => s.status === 'draft' || s.status === 'failed' || s.status === 'cancelled',
          )
          if (candidates.length === 0) return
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
              s.status === 'draft' || s.status === 'failed' || s.status === 'cancelled'
                ? { ...s, settings: { ...s.settings, ...targetSettings } }
                : s,
            ),
          })
          push(`Configuração aplicada a ${candidates.length} cena(s).`, 'success')
        }}
        onMoveScene={async (sceneId, dir) => {
          if (!activeBatch) return
          const ids = activeBatch.scenes.map((s) => s.id)
          const idx = ids.indexOf(sceneId)
          const target = idx + dir
          if (idx < 0 || target < 0 || target >= ids.length) return
          ;[ids[idx], ids[target]] = [ids[target]!, ids[idx]!]
          await api.flowVideo.reorderScenes({ batchId: activeBatch.id, orderedSceneIds: ids })
          await refreshWorkspace(activeBatch.id)
        }}
        onDuplicateScene={async (sceneId) => {
          await api.flowVideo.duplicateScene(sceneId)
          await refreshWorkspace(activeBatch?.id)
        }}
        onTrashScene={async (sceneId) => {
          const next = await api.flowVideo.softDeleteScene(sceneId)
          if (next) onWorkspaceChange(next)
          push('Cena movida para a Lixeira.', 'success')
        }}
        onStartBatch={() => openStartConfirmation(undefined)}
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
          openStartConfirmation(
            activeBatch.scenes.filter((s) => s.status === 'failed').map((s) => s.id),
          )
        }}
        onPickApprovedImage={(sceneId) =>
          setImageBrowserTarget({ kind: 'approved_source', sceneId })
        }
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
        onStartBatch={() => openStartConfirmation(undefined)}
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
          openStartConfirmation(
            activeBatch.scenes.filter((s) => s.status === 'failed').map((s) => s.id),
          )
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
              void api.flowVideo
                .approveSceneImage({ sceneId, assetId })
                .then(() => refreshWorkspace(activeBatch?.id))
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
              void api.flowVideo
                .exportAsset({ assetId })
                .then((saved) => {
                  if (saved) push(`Exportado para ${saved}`, 'success')
                })
                .catch((e) => pushError(e, 'Falha ao exportar arquivo.'))
            }}
          />
        </Suspense>
      )}

      {/* Reference / Approved image picker for scenes */}
      {imageBrowserTarget && (
        <Suspense fallback={null}>
          <FlowApprovedImagesBrowserModal
            open={Boolean(imageBrowserTarget)}
            title={
              imageBrowserTarget?.kind === 'approved_source'
                ? 'Escolher imagem aprovada (startFrame)'
                : 'Anexar referência à cena'
            }
            images={projectImages}
            onlyApproved={imageBrowserTarget?.kind === 'approved_source'}
            onClose={() => setImageBrowserTarget(null)}
            onSelect={(item) => {
              if (!imageBrowserTarget || !activeBatch) return
              if (imageBrowserTarget.kind === 'approved_source') {
                void api.flowVideo
                  .updateScene({
                    sceneId: imageBrowserTarget.sceneId,
                    patch: { useApprovedImageId: item.id },
                  })
                  .then(() => refreshWorkspace(activeBatch.id))
                push('Imagem aprovada vinculada à cena.', 'success')
              } else {
                const scene = activeBatch.scenes.find((s) => s.id === imageBrowserTarget.sceneId)
                if (!scene) return
                const nextSnapshots = {
                  ...(scene.refOverrides.snapshots ?? {}),
                  [item.id]: toRefSnapshot(item),
                }
                void api.flowVideo
                  .updateScene({
                    sceneId: scene.id,
                    patch: {
                      refOverrides: {
                        includeIds: [...new Set([...scene.refOverrides.includeIds, item.id])],
                        excludeIds: scene.refOverrides.excludeIds.filter((id) => id !== item.id),
                        snapshots: nextSnapshots,
                      },
                    },
                  })
                  .then(() => refreshWorkspace(activeBatch.id))
              }
            }}
          />
        </Suspense>
      )}

      {/* Pre-start Confirmation Modal (Real Credit Guard) */}
      <Modal
        open={confirmStartOpen}
        title={capabilities?.isMock ? 'Iniciar Geração (Modo Simulado)' : 'Confirmar Geração no Google Flow'}
        size="md"
        onClose={() => {
          setConfirmStartOpen(false)
          setPendingRegenerate(null)
        }}
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setConfirmStartOpen(false)
                setPendingRegenerate(null)
              }}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              variant="primary"
              disabled={
                busyAction ||
                !preStartSummary ||
                preStartSummary.total === 0 ||
                preStartSummary.errors.length > 0
              }
              onClick={() => void handleConfirmStart()}
            >
              {busyAction
                ? 'Iniciando…'
                : capabilities?.isMock
                  ? 'Executar no Modo Simulado'
                  : 'Confirmar e gerar'}
            </Button>
          </div>
        }
      >
        {preStartSummary && (
          <div className="space-y-3 text-xs">
            <div className="space-y-1.5 rounded-xl border border-border-soft bg-topbar/75 p-3.5">
              <p>
                <strong>Cenas a executar:</strong> {preStartSummary.total}
              </p>
              <p>
                <strong>Provedor:</strong>{' '}
                <span className={capabilities?.isMock ? 'text-caution font-semibold' : 'text-accent font-semibold'}>
                  {capabilities?.providerLabel}
                </span>
              </p>
              {!capabilities?.isMock && activeBatch && (
                <p>
                  <strong>Projeto destino no Flow:</strong>{' '}
                  {activeBatch.flowProjectMode === 'create_new'
                    ? `Criar novo ("${activeBatch.flowProjectTitle || workspace.projectName}")`
                    : activeBatch.flowProjectId
                      ? activeBatch.flowProjectTitle || activeBatch.flowProjectId
                      : 'Pendente'}
                </p>
              )}
              {!capabilities?.isMock && preStartSummary.estimatedCredits !== null && (
                <p>
                  <strong>Estimativa de créditos:</strong>{' '}
                  <span className="font-semibold tabular-nums text-accent">
                    ~{preStartSummary.estimatedCredits} crédito(s)
                  </span>
                </p>
              )}
            </div>

            {!capabilities?.isMock && (
              <p className="rounded-xl border border-caution/30 bg-caution/10 p-3 text-caution">
                Esta ação enviará pedidos reais ao controlador FlowPilot/MCP configurado e poderá consumir créditos da sua conta Google Flow.
              </p>
            )}

            {preStartSummary.unconsentedRefs.length > 0 && (
              <div className="space-y-2 rounded-xl border border-caution/30 bg-caution/10 p-3">
                <p className="font-semibold text-caution">
                  Consentimento explícito de direitos de upload (por referência):
                </p>
                <div className="space-y-1.5">
                  {preStartSummary.unconsentedRefs.map((refItem) => (
                    <div
                      key={refItem.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-soft bg-card px-2.5 py-1.5"
                    >
                      <span className="truncate text-xs text-text">
                        {refItem.name}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.flowVideo.updateImageMeta({
                            imageId: refItem.id,
                            patch: { uploadRightsConsented: true },
                          })
                          await refreshWorkspace(activeBatch?.id)
                        }}
                        className="shrink-0 rounded-md border border-accent/40 bg-accent/12 px-2.5 py-1 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
                      >
                        Autorizar direitos
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {preStartSummary.errors.length > 0 && (
              <div className="space-y-1 rounded-xl border border-danger/30 bg-danger/10 p-3 text-danger">
                <p className="font-semibold">Corrija antes de continuar:</p>
                <ul className="list-disc space-y-0.5 pl-4">
                  {preStartSummary.errors.map((err, idx) => (
                    <li key={idx}>{err}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </Modal>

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
