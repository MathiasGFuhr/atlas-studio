import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  FolderOpen,
  Lock,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Settings2,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '@shared/aiStudio/flowImageModels'
import { MUSIC_AI_STUDIO_PATH } from '@shared/workspaceCapabilities'
import type {
  AiStudioIpcProvidersHealth,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import {
  resolveRunBrollModel,
  resolveRunReferenceImageModel,
  resolveRunSceneImageModel,
  type AiStudioAutonomyLevel,
  type AiStudioFinalizationMode,
  type AiStudioGenerationMode,
  type AiStudioProductionFormat,
} from '@shared/aiStudio/types'
import { isAutomaticFlowGenerationEnabled } from '@shared/aiStudio/types'
import type { AgentModelsBundle } from '@shared/agents/types'
import {
  EDITING_DIRECTOR_PROVIDER_LABELS,
  type EditingDirectorProvider,
} from '@shared/agents/claude'
import {
  formatAiStudioDirectorProviderLabel,
  getLtxCutDurationBounds,
  normalizeBrollResolutionStrategy,
  resolveEffectiveStageDirector,
  validateLipsyncCutDurationConfig,
  type AiStudioBrollResolutionStrategy,
  type AiStudioDirectorProvider,
  type AiStudioLipsyncCutDurationConfig,
} from '@shared/aiStudio/productionDirectorConfig'
import { canonicalizeFlowModelName, matchFlowModelOption } from '@shared/aiStudio/flowAccountCapabilities'
import { resolveProductionLtxPreset, type LtxOperationalPresetId } from '@shared/aiStudio/ltxVersionCatalog'
import { runUsesManualFlow } from '@shared/aiStudio/manualFlowMode'
import {
  ATLAS_FREE_PROVIDER_IDS,
  isFreeAtlasAiProvider,
} from '@shared/ai/providers'
import { getAtlasApi } from '../../../lib/api'
import { useFlowAccountCapabilities } from '../../../lib/flowAccountCapabilitiesStore'
import { LocalImageThumb } from '../AiStudioMediaPreview'
import { FlowAccountCapabilitiesPanel } from '../FlowAccountCapabilitiesPanel'
import {
  StudioButton,
  StudioCollapsible,
  StudioDrawer,
  StudioModal,
  StudioStatusBadge,
} from './studioDesign'
import {
  HUB_NO_CHANNEL_GROUP_ID,
  buildSceneViewModels,
  computeProductionProgress,
  countManualFlowScenesToGenerate,
  findActiveOperation,
  formatElapsedFromIso,
  formatTimecode,
  getStudioModuleAvailability,
  isJobActiveStatus,
  pickProductionThumbnailPath,
  translateAutonomyLevel,
  translateProductionFormat,
  translateProductionState,
  type StudioModuleId,
} from './studioDomain'
import { StudioOverviewModule } from './StudioOverviewModule'
import { StudioMusicAnalysisModule } from './StudioMusicAnalysisModule'
import { StudioCreativeDirectionModule } from './StudioCreativeDirectionModule'
import { StudioReferencesModule } from './StudioReferencesModule'
import { StudioStoryboardModule } from './StudioStoryboardModule'
import { StudioMediaProductionModule } from './StudioMediaProductionModule'
import { StudioManualFlowWorkspaceModule } from './StudioManualFlowWorkspaceModule'
import { resolveManualFlowStartStep, type ManualFlowStep } from './manualFlowStep'
import { StudioEditingModule } from './StudioEditingModule'
import { StudioExportModule } from './StudioExportModule'
import { StudioResourceMonitor } from './StudioResourceMonitor'

const WORKSPACE_MODULES: Array<{
  id: StudioModuleId
  label: string
}> = [
  { id: 'overview', label: 'Visão Geral' },
  { id: 'music', label: 'Análise Musical' },
  { id: 'direction', label: 'Direção Criativa' },
  { id: 'references', label: 'Referências Visuais' },
  { id: 'storyboard', label: 'Storyboard' },
  { id: 'flow_kit', label: 'Criar no Flow' },
  { id: 'production', label: 'Produção de Mídia' },
  { id: 'editing', label: 'Edição' },
  { id: 'export', label: 'Exportação' },
]

/** Publica a altura do cabeçalho fixo para os módulos encostarem nele o que também é fixo. */
function trackHeaderHeight(header: HTMLDivElement | null) {
  const root = header?.parentElement
  if (!header || !root) return
  const observer = new ResizeObserver(() =>
    root.style.setProperty('--studio-header-h', `${header.offsetHeight}px`),
  )
  observer.observe(header)
  return () => observer.disconnect()
}

export function StudioWorkspaceShell({
  snapshot,
  loading,
  onSnapshotChange,
  onSync,
  onNotify,
  onScrollTop,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  loading: boolean
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onSync: () => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onScrollTop?: () => void
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()

  const [activeModule, setActiveModule] = useState<StudioModuleId>('overview')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [pauseBusy, setPauseBusy] = useState(false)
  const [finalizeBusy, setFinalizeBusy] = useState(false)
  const [confirmFinalizeOpen, setConfirmFinalizeOpen] = useState(false)
  const [providersHealth, setProvidersHealth] = useState<AiStudioIpcProvidersHealth | null>(null)
  const [checkingHealth, setCheckingHealth] = useState(false)
  const [savingSettings, setSavingSettings] = useState(false)
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [deleteDiskFolder, setDeleteDiskFolder] = useState(false)
  const [deletingRun, setDeletingRun] = useState(false)

  // Campos editáveis do drawer de configurações (3 modelos Google Flow independentes + ComfyUI + automação)
  const [cfgRefImageModel, setCfgRefImageModel] = useState(
    resolveRunReferenceImageModel(snapshot.run),
  )
  const [cfgSceneImageModel, setCfgSceneImageModel] = useState(
    resolveRunSceneImageModel(snapshot.run),
  )
  const [cfgBrollModel, setCfgBrollModel] = useState(resolveRunBrollModel(snapshot.run))
  const [cfgFlowDownloadQuality, setCfgFlowDownloadQuality] = useState<'original' | '1080p' | '4k'>(
    snapshot.run.productionConfig?.flowDownloadQuality ?? 'original',
  )
  const [cfgAutonomy, setCfgAutonomy] = useState<AiStudioAutonomyLevel>(snapshot.run.autonomyLevel)
  const [cfgFinalizationMode, setCfgFinalizationMode] = useState<AiStudioFinalizationMode>(
    snapshot.finalizationMode ??
      snapshot.run.productionConfig?.finalizationMode ??
      (snapshot.run.autonomyLevel === 'autonomous_bounded' ? 'auto_export' : 'review_before_export'),
  )
  const [cfgLtxPreset, setCfgLtxPreset] = useState<LtxOperationalPresetId>(
    resolveProductionLtxPreset(snapshot.run.lipsyncWorkflowPreset),
  )
  const initialStageDirector = resolveEffectiveStageDirector(
    snapshot.run.productionConfig,
    'creative_direction',
  )
  const [cfgPrimaryAiProvider, setCfgPrimaryAiProvider] = useState<AiStudioDirectorProvider>(
    initialStageDirector.provider,
  )
  const [cfgPrimaryAiModel, setCfgPrimaryAiModel] = useState<string>(
    initialStageDirector.model ?? '',
  )
  const [cfgPrimaryAiEffort, setCfgPrimaryAiEffort] = useState<string>(
    initialStageDirector.effort ?? '',
  )
  const [cfgEditingDirectorProvider, setCfgEditingDirectorProvider] =
    useState<EditingDirectorProvider>(
      snapshot.editingDirectorProvider ??
        snapshot.run.productionConfig?.editingDirectorProvider ??
        initialStageDirector.provider,
    )
  const [cfgRequestedFormat, setCfgRequestedFormat] = useState<AiStudioProductionFormat>(
    snapshot.run.requestedFormat,
  )
  const [cfgLipsyncCutDuration, setCfgLipsyncCutDuration] =
    useState<AiStudioLipsyncCutDurationConfig>(
      snapshot.run.productionConfig?.lipsyncCutDuration ?? {
        mode: 'intelligent',
        targetDurationSec: null,
        maxDurationSec: null,
      },
    )
  const [cfgBrollStrategy, setCfgBrollStrategy] = useState<AiStudioBrollResolutionStrategy>(
    normalizeBrollResolutionStrategy(
      snapshot.run.productionConfig?.brollResolutionStrategy,
      'editor_ai',
    ),
  )
  const [agentModelsBundle, setAgentModelsBundle] = useState<AgentModelsBundle | null>(null)
  const [cfgSceneMode, setCfgSceneMode] = useState<AiStudioGenerationMode>(
    snapshot.run.sceneGenerationMode ?? 'automatic',
  )
  const [cfgReferenceMode, setCfgReferenceMode] = useState<AiStudioGenerationMode>(
    snapshot.run.referenceGenerationMode ?? 'automatic',
  )

  useEffect(() => {
    // Com a gaveta aberta, uma atualização da produção não pode desfazer o que está sendo escolhido.
    if (settingsOpen) return
    setCfgRefImageModel(resolveRunReferenceImageModel(snapshot.run))
    setCfgSceneImageModel(resolveRunSceneImageModel(snapshot.run))
    setCfgBrollModel(resolveRunBrollModel(snapshot.run))
    setCfgFlowDownloadQuality(snapshot.run.productionConfig?.flowDownloadQuality ?? 'original')
    setCfgAutonomy(snapshot.run.autonomyLevel)
    setCfgFinalizationMode(
      snapshot.finalizationMode ??
        snapshot.run.productionConfig?.finalizationMode ??
        (snapshot.run.autonomyLevel === 'autonomous_bounded' ? 'auto_export' : 'review_before_export'),
    )
    setCfgLtxPreset(resolveProductionLtxPreset(snapshot.run.lipsyncWorkflowPreset))
    const resolvedDir = resolveEffectiveStageDirector(
      snapshot.run.productionConfig,
      'creative_direction',
    )
    setCfgPrimaryAiProvider(resolvedDir.provider)
    setCfgPrimaryAiModel(resolvedDir.model ?? '')
    setCfgPrimaryAiEffort(resolvedDir.effort ?? '')
    setCfgEditingDirectorProvider(
      snapshot.editingDirectorProvider ??
        snapshot.run.productionConfig?.editingDirectorProvider ??
        resolvedDir.provider,
    )
    setCfgRequestedFormat(snapshot.run.requestedFormat)
    setCfgLipsyncCutDuration(
      snapshot.run.productionConfig?.lipsyncCutDuration ?? {
        mode: 'intelligent',
        targetDurationSec: null,
        maxDurationSec: null,
      },
    )
    setCfgBrollStrategy(
      normalizeBrollResolutionStrategy(
        snapshot.run.productionConfig?.brollResolutionStrategy,
        'editor_ai',
      ),
    )
    setCfgSceneMode(snapshot.run.sceneGenerationMode ?? 'automatic')
    setCfgReferenceMode(snapshot.run.referenceGenerationMode ?? 'automatic')
  }, [
    settingsOpen,
    snapshot.run.imageModel,
    snapshot.run.productionConfig?.referenceImageModel,
    snapshot.run.productionConfig?.sceneImageModel,
    snapshot.run.productionConfig?.flowDownloadQuality,
    snapshot.run.productionConfig?.primaryAiDirector,
    snapshot.run.productionConfig?.lipsyncCutDuration,
    snapshot.run.productionConfig?.brollResolutionStrategy,
    snapshot.run.productionConfig?.editingDirectorProvider,
    snapshot.editingDirectorProvider,
    snapshot.run.requestedFormat,
    snapshot.run.brollModel,
    snapshot.run.autonomyLevel,
    snapshot.finalizationMode,
    snapshot.run.productionConfig?.finalizationMode,
    snapshot.run.lipsyncWorkflowPreset,
    snapshot.run.sceneGenerationMode,
    snapshot.run.referenceGenerationMode,
  ])

  useEffect(() => {
    if (!settingsOpen || agentModelsBundle || !api.agents?.getCapabilities) return
    void api.agents
      .getCapabilities()
      .then((bundle) => setAgentModelsBundle(bundle))
      .catch(() => undefined)
  }, [settingsOpen, agentModelsBundle, api])

  const manualFlow = runUsesManualFlow(snapshot.run)
  // No modo manual, Referências, Storyboard e Kit de Prompts viram uma aba só: "Criar no Flow".
  const visibleModules = useMemo(
    () =>
      WORKSPACE_MODULES.filter((m) =>
        manualFlow ? m.id !== 'references' && m.id !== 'storyboard' : m.id !== 'flow_kit',
      ),
    [manualFlow],
  )
  const [manualFlowStep, setManualFlowStep] = useState<ManualFlowStep | null>(null)
  useEffect(() => {
    if (activeModule === 'flow_kit' && !manualFlow) setActiveModule('storyboard')
    if (manualFlow && (activeModule === 'references' || activeModule === 'storyboard')) {
      setManualFlowStep(activeModule === 'references' ? 'references' : 'scenes')
      setActiveModule('flow_kit')
    }
  }, [activeModule, manualFlow])

  const {
    capabilities,
    loading: loadingFlow,
    refreshingInBackground: refreshingFlowBg,
    imageModelsResponse,
    refresh: refreshFlow,
  } = useFlowAccountCapabilities({
    autoLoad: true,
    selectedImageModelId: resolveRunReferenceImageModel(snapshot.run),
  })

  const refreshProvidersHealth = useCallback(async () => {
    setCheckingHealth(true)
    try {
      const h = await api.aiStudio.checkProvidersHealth()
      setProvidersHealth(h)
    } catch {
      /* silencioso para não poluir toast */
    } finally {
      setCheckingHealth(false)
    }
  }, [api])

  // Consulta inicial leve de provedores quando o usuário abre Configurações ou Produção de Mídia
  useEffect(() => {
    if ((settingsOpen || activeModule === 'production') && !providersHealth && !checkingHealth) {
      void refreshProvidersHealth()
    }
  }, [settingsOpen, activeModule, providersHealth, checkingHealth, refreshProvidersHealth])

  const progress = useMemo(() => computeProductionProgress(snapshot), [snapshot])
  // Aba "Criar no Flow": cenas já resolvidas no Flow, pela mesma regra do kit e do card "Cenas".
  const manualFlowScenesDone = useMemo(
    () => (manualFlow ? progress.totalScenesCount - countManualFlowScenesToGenerate(buildSceneViewModels(snapshot)) : 0),
    [manualFlow, progress.totalScenesCount, snapshot],
  )
  const coverPath = useMemo(() => pickProductionThumbnailPath(snapshot), [snapshot])
  const stateMeta = useMemo(
    () => translateProductionState(snapshot.run.productionState),
    [snapshot.run.productionState],
  )

  const activeJobsCount = useMemo(
    () => snapshot.asyncJobs.filter((j) => isJobActiveStatus(j.status)).length,
    [snapshot.asyncJobs],
  )
  const isFinalized = snapshot.run.productionState === 'exported'
  const isActiveWork =
    !isFinalized &&
    ((snapshot.activeOperations?.length ?? 0) > 0 ||
      activeJobsCount > 0 ||
      snapshot.referenceBatch?.status === 'running' ||
      snapshot.sceneFrameBatch?.status === 'running' ||
      Boolean(snapshot.storyboardPlanning?.active) ||
      stateMeta.tone === 'active')
  const isPaused = snapshot.run.productionState === 'paused'

  const elapsedLabel = useMemo(
    () => formatElapsedFromIso(snapshot.run.createdAt, snapshot.run.updatedAt, isActiveWork),
    [snapshot.run.createdAt, snapshot.run.updatedAt, isActiveWork],
  )

  const moduleAvailability = useMemo(
    () => getStudioModuleAvailability(snapshot, progress),
    [snapshot, progress],
  )

  const handleSelectModule = useCallback(
    (next: StudioModuleId) => {
      const targetId: StudioModuleId =
        manualFlow && (next === 'references' || next === 'storyboard') ? 'flow_kit' : next
      const availability = moduleAvailability[targetId]
      if (availability && !availability.unlocked) {
        if (availability.lockReason) {
          onNotify(availability.lockReason)
        }
        return
      }
      if (manualFlow && (next === 'references' || next === 'storyboard')) {
        setManualFlowStep(next === 'references' ? 'references' : 'scenes')
        setActiveModule('flow_kit')
      } else {
        setActiveModule(next)
      }
      onScrollTop?.()
    },
    [onScrollTop, manualFlow, moduleAvailability, onNotify],
  )

  async function handleTogglePause() {
    setPauseBusy(true)
    try {
      const next = isPaused
        ? await api.aiStudio.resumeRun(snapshot.run.id)
        : await api.aiStudio.pauseRun(snapshot.run.id)
      onSnapshotChange(next)
      onNotify(isPaused ? 'Produção retomada.' : 'Produção pausada.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setPauseBusy(false)
    }
  }

  const executeFinalizeProduction = useCallback(async () => {
    setFinalizeBusy(true)
    try {
      const next = await api.aiStudio.finalizeRun(snapshot.run.id)
      onSnapshotChange(next)
      setConfirmFinalizeOpen(false)
      onNotify(`Produção "${snapshot.project.name}" finalizada (100%) e movida para Projetos finalizados.`)
      const targetGroup = snapshot.run.channelId?.trim() || HUB_NO_CHANNEL_GROUP_ID
      navigate(`${MUSIC_AI_STUDIO_PATH}?cantor=${encodeURIComponent(targetGroup)}&aba=finalizados`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setFinalizeBusy(false)
    }
  }, [api, navigate, onNotify, onSnapshotChange, snapshot.project.name, snapshot.run.channelId, snapshot.run.id])

  const handleRequestFinalizeProduction = useCallback(() => {
    if (isActiveWork) {
      setConfirmFinalizeOpen(true)
      return
    }
    void executeFinalizeProduction()
  }, [executeFinalizeProduction, isActiveWork])

  const handleReopenProduction = useCallback(async () => {
    setFinalizeBusy(true)
    try {
      const next = await api.aiStudio.reopenRun(snapshot.run.id)
      onSnapshotChange(next)
      onNotify(`Produção "${snapshot.project.name}" reaberta para Em produção.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setFinalizeBusy(false)
    }
  }, [api, onNotify, onSnapshotChange, snapshot.project.name, snapshot.run.id])

  const cfgCutBounds = useMemo(() => getLtxCutDurationBounds(cfgLtxPreset), [cfgLtxPreset])
  const cfgCutValidation = useMemo(
    () => validateLipsyncCutDurationConfig(cfgLipsyncCutDuration, cfgLtxPreset),
    [cfgLipsyncCutDuration, cfgLtxPreset],
  )
  const cfgPrimarySnapshot = useMemo(() => {
    if (!agentModelsBundle) return null
    if (cfgPrimaryAiProvider === 'claude') return agentModelsBundle.claude ?? null
    if (cfgPrimaryAiProvider === 'codex') return agentModelsBundle.codex ?? null
    if (cfgPrimaryAiProvider === 'antigravity') return agentModelsBundle.antigravity ?? null
    return null
  }, [agentModelsBundle, cfgPrimaryAiProvider])
  const cfgPrimaryEfforts = useMemo(() => {
    const modelInfo = cfgPrimarySnapshot?.models.find((m) => m.id === cfgPrimaryAiModel)
    if (modelInfo?.reasoningEfforts?.length) return modelInfo.reasoningEfforts
    return cfgPrimarySnapshot?.supportsReasoningEffort ? (cfgPrimarySnapshot.reasoningEfforts ?? []) : []
  }, [cfgPrimarySnapshot, cfgPrimaryAiModel])

  async function handleSaveSettings() {
    if (!cfgCutValidation.ok) {
      onNotify(cfgCutValidation.message, 'error')
      return
    }
    setSavingSettings(true)
    try {
      const next = await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        requestedFormat: cfgRequestedFormat,
        primaryAiDirector: {
          provider: cfgPrimaryAiProvider,
          model: cfgPrimaryAiModel.trim() || null,
          effort:
            cfgPrimaryEfforts.length > 0 && cfgPrimaryAiEffort.trim()
              ? cfgPrimaryAiEffort.trim()
              : null,
        },
        editingDirectorProvider: cfgEditingDirectorProvider,
        lipsyncCutDuration: cfgCutValidation.normalized,
        brollResolutionStrategy: cfgBrollStrategy,
        referenceImageModel: cfgRefImageModel.trim() || null,
        sceneImageModel: cfgSceneImageModel.trim() || null,
        brollModel: cfgBrollModel.trim() || null,
        flowDownloadQuality: cfgFlowDownloadQuality,
        autonomyLevel: cfgAutonomy,
        finalizationMode: cfgFinalizationMode,
        lipsyncWorkflowPreset: cfgLtxPreset,
        sceneGenerationMode: cfgSceneMode,
        referenceGenerationMode: cfgReferenceMode,
      })
      onSnapshotChange(next)
      onNotify(
        'Configurações atualizadas para esta produção; mídias existentes preservadas.',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingSettings(false)
    }
  }

  async function handleReviewMemory(memoryId: string, decision: 'confirmed' | 'dismissed') {
    try {
      const next = await api.aiStudio.reviewMemory({
        runId: snapshot.run.id,
        memoryId,
        decision,
      })
      onSnapshotChange(next)
      onNotify(decision === 'confirmed' ? 'Preferência confirmada.' : 'Preferência descartada.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    }
  }

  function getModuleIndicator(id: StudioModuleId): {
    count?: string
    dot?: 'done' | 'active' | 'warning'
  } {
    switch (id) {
      case 'music': {
        const musicRunning =
          (Boolean(findActiveOperation(snapshot, 'music_analysis')) &&
            snapshot.musicAnalysisProgress?.stage !== 'completed') ||
          (snapshot.run.productionState === 'analyzing' &&
            !findActiveOperation(snapshot, 'creative_concepts') &&
            snapshot.musicAnalysisProgress?.stage !== 'completed') ||
          Boolean(
            snapshot.musicAnalysisProgress &&
              snapshot.musicAnalysisProgress.stage !== 'completed' &&
              snapshot.musicAnalysisProgress.stage !== 'failed',
          )
        const musicQcFailed =
          snapshot.track?.musicQualityReport?.passed === false ||
          snapshot.musicAnalysisProgress?.stage === 'failed'
        return {
          dot: musicRunning
            ? 'active'
            : musicQcFailed || (snapshot.track?.cuts.length && snapshot.musicStructureReview?.needsConfirmation)
              ? 'warning'
              : snapshot.track && snapshot.track.cuts.length > 0
                ? 'done'
                : undefined,
        }
      }
      case 'direction': {
        const directionRunning = Boolean(
          findActiveOperation(snapshot, 'art_direction') ||
            findActiveOperation(snapshot, 'creative_concepts'),
        )
        return {
          dot: directionRunning
            ? 'active'
            : snapshot.visualBible
              ? 'done'
              : snapshot.concepts.length > 0
                ? 'warning'
                : undefined,
        }
      }
      case 'references':
        return {
          count:
            progress.totalGeneratableRefsCount > 0
              ? `${progress.approvedRefsCount}/${progress.totalGeneratableRefsCount}`
              : undefined,
          dot:
            snapshot.referenceBatch?.status === 'running' ||
            Boolean(findActiveOperation(snapshot, 'references'))
              ? 'active'
              : progress.totalGeneratableRefsCount > 0 &&
                  progress.approvedRefsCount === progress.totalGeneratableRefsCount
                ? 'done'
                : undefined,
        }
      case 'storyboard':
        return {
          count: progress.totalScenesCount > 0 ? String(progress.totalScenesCount) : undefined,
          dot:
            snapshot.storyboardPlanning?.active ||
            snapshot.sceneFrameBatch?.status === 'running' ||
            Boolean(findActiveOperation(snapshot, 'storyboard'))
              ? 'active'
              : progress.totalScenesCount > 0
                ? 'done'
                : undefined,
        }
      case 'flow_kit': {
        const refsPending = progress.totalGeneratableRefsCount - progress.approvedRefsCount
        return {
          count:
            progress.totalScenesCount > 0
              ? `${manualFlowScenesDone}/${progress.totalScenesCount}`
              : progress.totalGeneratableRefsCount > 0
                ? `${progress.approvedRefsCount}/${progress.totalGeneratableRefsCount}`
                : undefined,
          dot: snapshot.storyboardPlanning?.active
            ? 'active'
            : progress.totalScenesCount > 0 && manualFlowScenesDone === progress.totalScenesCount && refsPending === 0
              ? 'done'
              : undefined,
        }
      }
      case 'production': {
        const prodActive = Boolean(
          activeJobsCount > 0 ||
            findActiveOperation(snapshot, 'scene_frames') ||
            findActiveOperation(snapshot, 'broll_videos') ||
            findActiveOperation(snapshot, 'comfy_performances') ||
            findActiveOperation(snapshot, 'quality_control'),
        )
        return {
          count: activeJobsCount > 0 ? String(activeJobsCount) : undefined,
          dot: prodActive ? 'active' : undefined,
        }
      }
      case 'editing': {
        const editingStage = progress.stages.find((s) => s.id === 'editing')
        return {
          dot: findActiveOperation(snapshot, 'editing')
            ? 'active'
            : editingStage?.status === 'done'
              ? 'done'
              : snapshot.editorProject
                ? 'active'
                : undefined,
        }
      }
      case 'export':
        return {
          dot: findActiveOperation(snapshot, 'export')
            ? 'active'
            : snapshot.sceneAssets.some((a) => a.assetRole === 'preview_export')
              ? 'done'
              : undefined,
        }
      case 'overview':
      default:
        return {}
    }
  }

  const availableImageModels = imageModelsResponse.models.filter((m) => m.availableInFlow)
  const availableVideoModels = (capabilities?.videoModels ?? []).filter((m) => m.availableInAccount)

  return (
    <div className="flex min-h-full w-full min-w-0 flex-col">
      {/* Cabeçalho fixo + Navegação principal única (sem duplicação) */}
      <div ref={trackHeaderHeight} className="sticky top-0 z-20 bg-bg/72 backdrop-blur-2xl">
        {/* Linha 1: Cabeçalho da produção em linha única no desktop */}
        <div className="mx-auto flex w-full max-w-[1600px] min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-4 pb-3 pt-3 lg:flex-nowrap lg:px-7">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                const targetGroup = snapshot.run.channelId?.trim() || HUB_NO_CHANNEL_GROUP_ID
                const tabSuffix = isFinalized ? '&aba=finalizados' : ''
                navigate(`${MUSIC_AI_STUDIO_PATH}?cantor=${encodeURIComponent(targetGroup)}${tabSuffix}`)
              }}
              title="Voltar para produções do cantor"
              aria-label="Voltar para produções do cantor"
              className="-ml-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-elevated hover:text-text"
            >
              <ArrowLeft className="h-4 w-4" />
            </button>

            {coverPath ? (
              <LocalImageThumb
                filePath={coverPath}
                alt=""
                thumbWidth={240}
                className="mr-1.5 hidden h-11 w-[78px] shrink-0 rounded-lg object-cover md:block"
              />
            ) : null}

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-3">
                <h1 className="font-display min-w-0 truncate text-[21px] leading-7 text-text">
                  {snapshot.project.name}
                </h1>
                <StudioStatusBadge
                  compact
                  label={stateMeta.shortLabel}
                  tone={stateMeta.tone}
                  pulsing={isActiveWork}
                />
                {snapshot.conceptLock?.locked ? (
                  <span
                    data-testid="workspace-concept-lock-badge"
                    title={`${snapshot.conceptLock.activeConceptTitle ? `Conceito: ${snapshot.conceptLock.activeConceptTitle} · ` : ''}${snapshot.conceptLock.reasonMessage}`}
                    className="hidden shrink-0 items-center gap-1 text-xs font-medium text-muted xl:inline-flex"
                  >
                    <Lock className="h-3 w-3 shrink-0 text-gold" />
                    <span>Travado</span>
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5 truncate text-xs text-muted">
                <span className="truncate">{snapshot.project.channelName || 'Sem artista'}</span>
                <span className="text-muted-2">·</span>
                <span className="shrink-0 tabular-nums">
                  {snapshot.track?.duration ? formatTimecode(snapshot.track.duration) : 'Sem áudio'}
                </span>
                <span className="text-muted-2">·</span>
                <span className="shrink-0">{translateProductionFormat(snapshot.run.requestedFormat)}</span>
                <span className="hidden text-muted-2 lg:inline">·</span>
                <span data-testid="workspace-header-ai-director" className="hidden truncate lg:inline">
                  {(() => {
                    const eff = resolveEffectiveStageDirector(
                      snapshot.run.productionConfig,
                      'creative_direction',
                    )
                    return `${formatAiStudioDirectorProviderLabel(eff.provider)}${eff.model ? ` (${eff.model})` : ''}`
                  })()}
                </span>
                <span className="hidden text-muted-2 xl:inline">·</span>
                <span className="hidden shrink-0 items-center gap-1 tabular-nums xl:inline-flex">
                  {elapsedLabel}
                </span>
              </div>
            </div>
          </div>

          {/* Progresso compacto + Controles operacionais em linha única */}
          <div className="flex shrink-0 items-center gap-2">
            <div
              role="progressbar"
              aria-label="Progresso da produção"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress.overallPercent}
              className={`mr-2 hidden text-[20px] font-semibold tabular-nums leading-7 md:block ${
                stateMeta.tone === 'danger' ? 'text-danger' : 'text-text'
              }`}
            >
              {progress.overallPercent}%
            </div>

            {isActiveWork || isPaused ? (
              <StudioButton
                variant={isPaused ? 'primary' : 'secondary'}
                size="xs"
                loading={pauseBusy}
                onClick={() => void handleTogglePause()}
              >
                {isPaused ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
                {isPaused ? 'Retomar' : 'Pausar'}
              </StudioButton>
            ) : null}

            {!isFinalized ? (
              <StudioButton
                variant={progress.overallPercent >= 95 ? 'primary' : 'secondary'}
                size="xs"
                testId="btn-workspace-finalize"
                loading={finalizeBusy}
                onClick={handleRequestFinalizeProduction}
                title="Marcar projeto como finalizado (100%) e mover para Projetos finalizados"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Finalizar
              </StudioButton>
            ) : (
              <StudioButton
                variant="secondary"
                size="xs"
                testId="btn-workspace-reopen"
                loading={finalizeBusy}
                onClick={() => void handleReopenProduction()}
                title="Reabrir projeto e retornar para Em produção"
              >
                <RotateCcw className="h-3 w-3" />
                Reabrir
              </StudioButton>
            )}

            <StudioButton
              variant="subtle"
              size="xs"
              loading={loading}
              onClick={onSync}
              title="Sincronizar estado da produção"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span className="hidden xl:inline">Sincronizar</span>
            </StudioButton>

            <StudioButton
              variant="subtle"
              size="xs"
              onClick={() => setSettingsOpen(true)}
              title="Configurações e provedores da produção"
            >
              <Settings2 className="h-3.5 w-3.5" />
              <span className="hidden lg:inline">Configurações</span>
            </StudioButton>
          </div>
        </div>

        {/* Linha 2: os 8 módulos na ordem da produção; o trilho de cada um mostra quanto já andou */}
        <nav
          aria-label="Módulos da produção"
          className="mx-auto w-full max-w-[1600px] px-4 lg:px-7"
        >
          <div className="flex items-stretch gap-1 overflow-x-auto pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {visibleModules.map((mod) => {
              const active = activeModule === mod.id
              const availability = moduleAvailability[mod.id]
              const locked = Boolean(availability && !availability.unlocked && !active)
              const ind = getModuleIndicator(mod.id)
              const stages = progress.stages.filter((stage) =>
                mod.id === 'flow_kit'
                  ? stage.moduleId === 'references' || stage.moduleId === 'storyboard' || stage.id === 'frames'
                  : stage.moduleId === mod.id,
              )
              const percent =
                mod.id === 'overview'
                  ? progress.overallPercent
                  : stages.length > 0
                    ? Math.round(
                        stages.reduce(
                          (sum, stage) =>
                            sum +
                            // No Flow manual, a etapa de frames conta as cenas já resolvidas no Flow (mesma regra do contador).
                            (mod.id === 'flow_kit' && stage.id === 'frames' && progress.totalScenesCount > 0
                              ? Math.round((manualFlowScenesDone / progress.totalScenesCount) * 100)
                              : stage.percent),
                          0,
                        ) / stages.length,
                      )
                    : 0
              const needsAttention = Boolean(ind.dot) && ind.dot !== 'done' && ind.dot !== 'active'
              return (
                <button
                  key={mod.id}
                  type="button"
                  data-testid={`studio-nav-${mod.id}`}
                  data-locked={locked ? 'true' : 'false'}
                  disabled={locked}
                  aria-disabled={locked || undefined}
                  aria-current={active ? 'page' : undefined}
                  title={
                    locked && availability?.lockReason
                      ? `Bloqueado · ${availability.lockReason}`
                      : `${mod.label}, ${percent}%`
                  }
                  onClick={() => handleSelectModule(mod.id)}
                  className={`group relative flex h-11 flex-auto items-center gap-2 overflow-hidden whitespace-nowrap rounded-xl px-3 pb-1 text-left text-body-sm font-semibold transition-colors focus-visible:-outline-offset-2 ${
                    active
                      ? 'bg-elevated text-text shadow-card'
                      : locked
                        ? 'cursor-not-allowed text-muted-2 opacity-45'
                        : 'text-muted hover:bg-card hover:text-text'
                  }`}
                >
                  {locked ? <Lock className="h-3 w-3 shrink-0 opacity-75" aria-hidden="true" /> : null}
                  <span>{mod.label}</span>
                  {ind.count ? (
                    <span className={`text-xs tabular-nums ${active ? 'text-muted' : 'text-muted-2'}`}>{ind.count}</span>
                  ) : null}
                  {ind.dot === 'active' && !active ? (
                    <span className="h-1.5 w-1.5 rounded-full bg-accent animate-pulse-dot">
                      <span className="sr-only">em andamento</span>
                    </span>
                  ) : null}
                  <span
                    aria-hidden
                    className={`absolute inset-x-3 bottom-1.5 h-[3px] overflow-hidden rounded-full ${active ? 'bg-hover' : 'bg-border-soft'}`}
                  >
                    <span
                      className={`block h-full rounded-full ${needsAttention ? 'bg-caution' : active ? 'bg-accent' : 'bg-accent/55'}`}
                      style={{ width: `${percent}%` }}
                    />
                  </span>
                </button>
              )
            })}
          </div>
        </nav>
      </div>

      {/* Área de conteúdo do módulo ativo */}
      <div className="mx-auto w-full max-w-[1600px] min-w-0 flex-1 px-4 pb-20 pt-6 lg:px-7">
        {activeModule === 'overview' ? (
          <StudioOverviewModule
            snapshot={snapshot}
            providersHealth={providersHealth}
            onNavigateModule={handleSelectModule}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onRefreshProviders={() => void refreshProvidersHealth()}
            refreshingProviders={checkingHealth}
          />
        ) : null}

        {activeModule === 'music' ? (
          <StudioMusicAnalysisModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onOpenDirection={() => handleSelectModule('direction')}
          />
        ) : null}

        {activeModule === 'direction' ? (
          <StudioCreativeDirectionModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onOpenReferences={() => handleSelectModule('references')}
            onOpenMusic={() => handleSelectModule('music')}
          />
        ) : null}

        {activeModule === 'references' ? (
          <StudioReferencesModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onOpenStoryboard={() => handleSelectModule('storyboard')}
          />
        ) : null}

        {activeModule === 'storyboard' ? (
          <StudioStoryboardModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onOpenReferences={() => handleSelectModule('references')}
          />
        ) : null}

        {activeModule === 'flow_kit' && manualFlow ? (
          <StudioManualFlowWorkspaceModule
            snapshot={snapshot}
            step={
              manualFlowStep ??
              resolveManualFlowStartStep({
                approvedRefs: progress.approvedRefsCount,
                totalRefs: progress.totalGeneratableRefsCount,
                totalScenes: progress.totalScenesCount,
              })
            }
            onStepChange={(next) => {
              setManualFlowStep(next)
              onScrollTop?.()
            }}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onOpenProduction={() => handleSelectModule('production')}
          />
        ) : null}

        {activeModule === 'production' ? (
          <StudioMediaProductionModule
            snapshot={snapshot}
            providersHealth={providersHealth}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onNavigateModule={handleSelectModule}
            onRefreshProviders={() => void refreshProvidersHealth()}
            refreshingProviders={checkingHealth}
          />
        ) : null}

        {activeModule === 'editing' ? (
          <StudioEditingModule
            snapshot={snapshot}
            onSnapshotChange={onSnapshotChange}
            onNotify={onNotify}
            onOpenExport={() => handleSelectModule('export')}
          />
        ) : null}

        {activeModule === 'export' ? (
          <StudioExportModule
            snapshot={snapshot}
            onNotify={onNotify}
            onSync={onSync}
            onFinalizeProject={handleRequestFinalizeProduction}
            onReopenProject={() => void handleReopenProduction()}
            finalizingProject={finalizeBusy}
          />
        ) : null}
      </div>

      {/* Modal de confirmação para finalizar enquanto há tarefas em andamento */}
      <StudioModal
        open={confirmFinalizeOpen}
        testId="modal-workspace-finalize"
        maxWidth="max-w-lg"
        title="Finalizar produção agora?"
        subtitle={snapshot.project.name}
        onClose={() => {
          if (!finalizeBusy) setConfirmFinalizeOpen(false)
        }}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <StudioButton
              variant="secondary"
              size="sm"
              disabled={finalizeBusy}
              onClick={() => setConfirmFinalizeOpen(false)}
            >
              Cancelar
            </StudioButton>
            <StudioButton
              variant="primary"
              size="sm"
              loading={finalizeBusy}
              onClick={() => void executeFinalizeProduction()}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Finalizar (100%)
            </StudioButton>
          </div>
        }
      >
        <div className="space-y-3 text-xs text-muted">
          <p className="leading-relaxed text-text">
            Esta produção ainda possui tarefas em andamento ou na fila. Ao confirmar, elas serão encerradas com
            segurança, o progresso ficará em <strong>100%</strong> e o projeto irá para a aba{' '}
            <strong>Projetos finalizados</strong>.
          </p>
          <div className="rounded-lg border border-border-soft bg-elevated/60 p-3 text-[11px] leading-relaxed">
            Nenhuma mídia ou arquivo será removido, e você poderá reabrir a produção depois se precisar.
          </div>
        </div>
      </StudioModal>

      {/* Drawer lateral — Configurações da Produção e Infraestrutura */}
      <StudioDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        widthClass="w-full max-w-[560px]"
        testId="production-settings-drawer"
        title="Configurações da produção"
        subtitle={`${snapshot.project.name} · ${translateAutonomyLevel(snapshot.run.autonomyLevel)}`}
        footer={
          <>
            <div className="flex items-center gap-2">
              {snapshot.run.workspaceFolderPath ? (
                <StudioButton
                  variant="subtle"
                  size="xs"
                  onClick={() => void api.system.openPath(snapshot.run.workspaceFolderPath!)}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Pasta do projeto
                </StudioButton>
              ) : null}
              {snapshot.project.channelId ? (
                <StudioButton
                  variant="subtle"
                  size="xs"
                  onClick={() => {
                    setSettingsOpen(false)
                    navigate(`/canais/${snapshot.project.channelId}/identidade`)
                  }}
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  Identidade
                </StudioButton>
              ) : null}
            </div>
            <StudioButton
              variant="primary"
              size="xs"
              loading={savingSettings}
              onClick={() => void handleSaveSettings()}
            >
              Salvar alterações
            </StudioButton>
          </>
        }
      >
        <div className="space-y-4">
          {/* IA Diretora, Formato e Cortes LipSync desta produção */}
          <div className="space-y-3 rounded-xl border border-border-soft bg-elevated/40 p-4 text-xs">
            <h4 className="font-semibold text-text">IA diretora, formato e cortes LipSync</h4>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] text-muted">IA principal da produção</label>
                <select
                  data-testid="workspace-settings-primary-ai-provider"
                  value={cfgPrimaryAiProvider}
                  onChange={(e) => {
                    const nextProv = e.target.value as AiStudioDirectorProvider
                    setCfgPrimaryAiProvider(nextProv)
                    const nextSnap =
                      nextProv === 'claude'
                        ? agentModelsBundle?.claude
                        : nextProv === 'codex'
                          ? agentModelsBundle?.codex
                          : nextProv === 'antigravity'
                            ? agentModelsBundle?.antigravity
                            : null
                    setCfgPrimaryAiModel(nextSnap?.currentModel || nextSnap?.models[0]?.id || '')
                    setCfgPrimaryAiEffort(nextSnap?.currentReasoningEffort || '')
                  }}
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
                >
                  <optgroup label="Assistentes conectados">
                    <option value="claude">Claude (Anthropic)</option>
                    <option value="codex">Codex (OpenAI)</option>
                    <option value="antigravity">Antigravity (Google)</option>
                  </optgroup>
                  <optgroup label="Modelos gratuitos (API)">
                    {ATLAS_FREE_PROVIDER_IDS.map((prov) => (
                      <option key={prov} value={prov}>
                        {formatAiStudioDirectorProviderLabel(prov)}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-muted">Modelo da IA</label>
                <select
                  data-testid="workspace-settings-primary-ai-model"
                  value={cfgPrimaryAiModel}
                  disabled={isFreeAtlasAiProvider(cfgPrimaryAiProvider)}
                  onChange={(e) => setCfgPrimaryAiModel(e.target.value)}
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text disabled:opacity-60"
                >
                  <option value="">
                    {isFreeAtlasAiProvider(cfgPrimaryAiProvider)
                      ? 'Automático (Hub de Modelos gratuitos)'
                      : 'Padrão da conta'}
                  </option>
                  {cfgPrimaryAiModel &&
                  !(cfgPrimarySnapshot?.models ?? []).some((m) => m.id === cfgPrimaryAiModel) ? (
                    <option value={cfgPrimaryAiModel}>{cfgPrimaryAiModel}</option>
                  ) : null}
                  {(cfgPrimarySnapshot?.models ?? []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {cfgPrimaryEfforts.length > 0 ? (
              <div>
                <label className="mb-1 block text-[11px] text-muted">Esforço de raciocínio</label>
                <select
                  data-testid="workspace-settings-primary-ai-effort"
                  value={cfgPrimaryAiEffort}
                  onChange={(e) => setCfgPrimaryAiEffort(e.target.value)}
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
                >
                  <option value="">Padrão do modelo</option>
                  {cfgPrimaryEfforts.map((ef) => (
                    <option key={ef.id} value={ef.id}>
                      {ef.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] text-muted">Diretor de edição</label>
                <select
                  data-testid="workspace-settings-editing-director"
                  value={cfgEditingDirectorProvider}
                  onChange={(e) =>
                    setCfgEditingDirectorProvider(e.target.value as EditingDirectorProvider)
                  }
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
                >
                  <optgroup label="Assistentes conectados">
                    {(['claude', 'codex', 'antigravity'] as const).map((prov) => (
                      <option key={prov} value={prov}>
                        {EDITING_DIRECTOR_PROVIDER_LABELS[prov]}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="Modelos gratuitos (API)">
                    {ATLAS_FREE_PROVIDER_IDS.map((prov) => (
                      <option key={prov} value={prov}>
                        {EDITING_DIRECTOR_PROVIDER_LABELS[prov]}
                      </option>
                    ))}
                  </optgroup>
                  <option value="manual">{EDITING_DIRECTOR_PROVIDER_LABELS.manual}</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-muted">Formato da produção</label>
                <select
                  data-testid="workspace-settings-format"
                  value={cfgRequestedFormat}
                  onChange={(e) =>
                    setCfgRequestedFormat(e.target.value as AiStudioProductionFormat)
                  }
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
                >
                  <option value="live_show">Show ao vivo / DVD</option>
                  <option value="hybrid">Híbrido (Performance + Narrativa)</option>
                  <option value="narrative">Clipe narrativo</option>
                  <option value="acoustic">Sessão acústica</option>
                  <option value="studio">Performance em estúdio</option>
                  <option value="cinematic">Cinematográfico</option>
                  <option value="documentary">Documental</option>
                  <option value="ai_decides">IA decide</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] text-muted">Duração dos cortes LipSync</label>
                <select
                  data-testid="workspace-settings-lipsync-cut-mode"
                  value={cfgLipsyncCutDuration.mode}
                  onChange={(e) =>
                    setCfgLipsyncCutDuration(
                      e.target.value === 'custom'
                        ? {
                            mode: 'custom',
                            targetDurationSec:
                              cfgLipsyncCutDuration.targetDurationSec ?? cfgCutBounds.defaultTargetSec,
                            maxDurationSec: cfgLipsyncCutDuration.maxDurationSec ?? null,
                          }
                        : { mode: 'intelligent', targetDurationSec: null, maxDurationSec: null },
                    )
                  }
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
                >
                  <option value="intelligent">
                    Inteligente — IA decide (catálogo até {cfgCutBounds.maxValidatedSec} s)
                  </option>
                  <option value="custom">Personalizada (catálogo {cfgCutBounds.minSec}–{cfgCutBounds.maxValidatedSec} s)</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-muted">B-rolls cinematográficos</label>
                <select
                  data-testid="workspace-settings-broll-strategy"
                  value={cfgBrollStrategy}
                  onChange={(e) =>
                    setCfgBrollStrategy(
                      e.target.value === 'initial_batch' ? 'initial_batch' : 'editor_ai',
                    )
                  }
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
                >
                  <option value="editor_ai">Criação e seleção no Editor com IA</option>
                  <option value="initial_batch">Lote inicial no storyboard</option>
                </select>
              </div>
            </div>

            {cfgLipsyncCutDuration.mode === 'custom' ? (
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-border-soft bg-input/50 p-2.5">
                <label className="space-y-1 text-[11px]">
                  <span className="block text-muted">Alvo (s)</span>
                  <input
                    type="number"
                    min={cfgCutBounds.minSec}
                    max={cfgCutBounds.maxValidatedSec}
                    step={0.5}
                    data-testid="workspace-settings-lipsync-cut-target"
                    value={cfgLipsyncCutDuration.targetDurationSec ?? cfgCutBounds.defaultTargetSec}
                    onChange={(e) => {
                      const val = Number(e.target.value)
                      setCfgLipsyncCutDuration((prev) => ({
                        ...prev,
                        mode: 'custom',
                        targetDurationSec: Number.isFinite(val) ? val : null,
                      }))
                    }}
                    className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs tabular-nums text-text"
                  />
                </label>
                <label className="space-y-1 text-[11px]">
                  <span className="block text-muted">Máximo rígido (s)</span>
                  <input
                    type="number"
                    min={cfgCutBounds.minSec}
                    max={cfgCutBounds.maxValidatedSec}
                    step={0.5}
                    placeholder={`Até ${cfgCutBounds.maxValidatedSec} s`}
                    data-testid="workspace-settings-lipsync-cut-max"
                    value={cfgLipsyncCutDuration.maxDurationSec ?? ''}
                    onChange={(e) => {
                      const raw = e.target.value.trim()
                      const val = raw ? Number(raw) : null
                      setCfgLipsyncCutDuration((prev) => ({
                        ...prev,
                        mode: 'custom',
                        maxDurationSec: val != null && Number.isFinite(val) ? val : null,
                      }))
                    }}
                    className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs tabular-nums text-text"
                  />
                </label>
              </div>
            ) : null}

            {!cfgCutValidation.ok ? (
              <p className="text-[11px] text-danger">{cfgCutValidation.message}</p>
            ) : null}
          </div>

          {/* Modelos e automação */}
          <div className="space-y-3 rounded-xl border border-border-soft bg-elevated/40 p-4 text-xs">
            <h4 className="font-semibold text-text">Provedores e automação desta música</h4>

            <div>
              <label className="mb-1 block text-[11px] text-muted">
                A. Modelo de referências visuais (Google Flow)
              </label>
              <select
                data-testid="workspace-settings-ref-image-model"
                value={
                  availableImageModels.find(
                    (m) =>
                      m.id === cfgRefImageModel ||
                      canonicalizeFlowModelName(m.id) === canonicalizeFlowModelName(cfgRefImageModel),
                  )?.id ?? cfgRefImageModel
                }
                onChange={(e) => setCfgRefImageModel(e.target.value)}
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                {availableImageModels.length > 0 ? (
                  <>
                    {cfgRefImageModel &&
                    !availableImageModels.some(
                      (m) =>
                        m.id === cfgRefImageModel ||
                        canonicalizeFlowModelName(m.id) ===
                          canonicalizeFlowModelName(cfgRefImageModel),
                    ) ? (
                      <option value={cfgRefImageModel}>
                        {cfgRefImageModel} (configurado na produção)
                      </option>
                    ) : null}
                    {availableImageModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                        {m.pricingStatus === 'confirmed_free'
                          ? ' — Gratuito (0 créd.)'
                          : m.pricingStatus === 'confirmed_paid' && m.credits != null
                            ? ` — ${m.credits} créd.`
                            : ''}
                      </option>
                    ))}
                  </>
                ) : (
                  <option value={cfgRefImageModel || DEFAULT_AI_STUDIO_IMAGE_MODEL}>
                    {cfgRefImageModel || DEFAULT_AI_STUDIO_IMAGE_MODEL}
                  </option>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-muted">
                B. Modelo de imagens das cenas / frames (Google Flow)
              </label>
              <select
                data-testid="workspace-settings-scene-image-model"
                value={
                  availableImageModels.find(
                    (m) =>
                      m.id === cfgSceneImageModel ||
                      canonicalizeFlowModelName(m.id) ===
                        canonicalizeFlowModelName(cfgSceneImageModel),
                  )?.id ?? cfgSceneImageModel
                }
                onChange={(e) => setCfgSceneImageModel(e.target.value)}
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                {availableImageModels.length > 0 ? (
                  <>
                    {cfgSceneImageModel &&
                    !availableImageModels.some(
                      (m) =>
                        m.id === cfgSceneImageModel ||
                        canonicalizeFlowModelName(m.id) ===
                          canonicalizeFlowModelName(cfgSceneImageModel),
                    ) ? (
                      <option value={cfgSceneImageModel}>
                        {cfgSceneImageModel} (configurado na produção)
                      </option>
                    ) : null}
                    {availableImageModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                        {m.pricingStatus === 'confirmed_free'
                          ? ' — Gratuito (0 créd.)'
                          : m.pricingStatus === 'confirmed_paid' && m.credits != null
                            ? ` — ${m.credits} créd.`
                            : ''}
                      </option>
                    ))}
                  </>
                ) : (
                  <option value={cfgSceneImageModel || DEFAULT_AI_STUDIO_IMAGE_MODEL}>
                    {cfgSceneImageModel || DEFAULT_AI_STUDIO_IMAGE_MODEL}
                  </option>
                )}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-muted">
                C. Modelo de vídeos B-roll (Google Flow)
              </label>
              <select
                data-testid="workspace-settings-broll-model"
                value={
                  (cfgBrollModel && matchFlowModelOption(cfgBrollModel, availableVideoModels)?.id) ||
                  cfgBrollModel
                }
                onChange={(e) => setCfgBrollModel(e.target.value)}
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                <option value="">Automático da conta</option>
                {cfgBrollModel && !matchFlowModelOption(cfgBrollModel, availableVideoModels) ? (
                  <option value={cfgBrollModel}>{cfgBrollModel} (configurado na produção)</option>
                ) : null}
                {availableVideoModels.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                    {m.isLowerPriority ? ' · Lower Priority' : ''}
                    {m.pricingStatus === 'confirmed_free'
                      ? ' — Gratuito (0 créd.)'
                      : m.pricingStatus === 'confirmed_paid' && m.minCredits != null
                        ? ` — ${m.minCredits === m.maxCredits ? `${m.minCredits}` : `${m.minCredits}–${m.maxCredits}`} créd.`
                        : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-muted">
                Qualidade de download dos vídeos B-roll
              </label>
              <select
                data-testid="workspace-settings-flow-quality"
                value={cfgFlowDownloadQuality}
                onChange={(e) =>
                  setCfgFlowDownloadQuality(
                    e.target.value === '4k'
                      ? '4k'
                      : e.target.value === '1080p'
                        ? '1080p'
                        : 'original',
                  )
                }
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                <option value="original">720p Original (sem upscale adicional)</option>
                <option value="1080p">1080p Full HD (upscale da conta)</option>
                <option value="4k">4K Ultra HD (upscale da conta)</option>
              </select>
              <p className="mt-1 text-[10px] text-muted-2">
                Alterar modelos ou resolução afeta apenas futuras gerações e regenerações; nenhuma mídia já gerada é apagada ou substituída.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-muted">
                Preset ComfyUI LTX-2.3 (futuras gerações e regenerações)
              </label>
              <select
                data-testid="workspace-settings-ltx-preset"
                value={cfgLtxPreset}
                onChange={(e) =>
                  setCfgLtxPreset(resolveProductionLtxPreset(e.target.value))
                }
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                <option value="ltx-2.3-hq-a">
                  LTX-2.3 High Quality HQ-A · 1600×896 (Padrão aprovado · 48 GB+ VRAM FP8)
                </option>
                <option value="ltx-2.3-hq-b">
                  LTX-2.3 HQ-B Cinematic · 1920×1088 (Full HD+ · 48 GB+ VRAM FP8)
                </option>
                <option value="ltx-2.3-hq-c">
                  LTX-2.3 HQ-C Ultra Cinematic DEV · 1600×896 (Experimental · 30 steps · 48 GB+ VRAM FP8)
                </option>
                <option value="ltx-2.3">
                  LTX-2.3 Original · 1280×704 (Referência Positiva · LipSync validado)
                </option>
              </select>
              <p className="mt-1 text-[10px] text-muted-2">
                Alterar o preset afeta apenas próximas gerações e regenerações; mídias anteriores permanecem intactas.
              </p>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-muted">Modo de automação</label>
              <select
                value={cfgAutonomy}
                onChange={(e) => setCfgAutonomy(e.target.value as AiStudioAutonomyLevel)}
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                <option value="step_by_step">Modo Manual (controle etapa a etapa)</option>
                <option value="concept_and_refs">Modo Guiado (aprovações configuradas)</option>
                <option value="autonomous_bounded">Modo Autônomo (execução contínua após escolha do conceito)</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-muted">
                Como deseja finalizar seu videoclipe?
              </label>
              <select
                data-testid="workspace-settings-finalization-mode"
                value={cfgFinalizationMode}
                onChange={(e) =>
                  setCfgFinalizationMode(
                    e.target.value === 'auto_export' ? 'auto_export' : 'review_before_export',
                  )
                }
                className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
              >
                <option value="auto_export">
                  Exportação automática (IA monta, valida e exporta o MP4 final)
                </option>
                <option value="review_before_export">
                  Revisar antes de exportar (IA monta e libera no Editor para ajustes)
                </option>
              </select>
              <p className="mt-1 text-[10px] text-muted-2">
                Independente do nível de automação. Alterar não invalida mídias existentes.
              </p>
            </div>

            {!isAutomaticFlowGenerationEnabled() ? (
              <p className="rounded-lg border border-border-soft bg-elevated/40 px-3 py-2 text-[11px] text-muted" data-testid="settings-generation-mode">
                O Atlas faz a análise, a direção e o storyboard e entrega os prompts de cada cena na aba Criar no Flow. Você gera no Google Flow e salva os arquivos na pasta 00_Flow do projeto; o Atlas importa sozinho e leva as performances para o ComfyUI com o prompt já preenchido.
              </p>
            ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="settings-generation-mode">
              <div>
                <label className="mb-1 block text-[11px] text-muted">Cenas no Google Flow</label>
                <select
                  value={cfgSceneMode}
                  onChange={(e) => setCfgSceneMode(e.target.value as AiStudioGenerationMode)}
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
                >
                  <option value="automatic">Atlas gera (automático)</option>
                  <option value="manual_flow">Eu gero no Flow (kit de prompts)</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-muted">Referências no Google Flow</label>
                <select
                  value={cfgReferenceMode}
                  onChange={(e) => setCfgReferenceMode(e.target.value as AiStudioGenerationMode)}
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
                >
                  <option value="automatic">Atlas gera (automático)</option>
                  <option value="manual_flow">Eu gero no Flow (kit de prompts)</option>
                </select>
              </div>
            </div>
            )}
          </div>

          {/* Conta Google Flow conectada (reutiliza painel oficial preservando data-testid) */}
          <FlowAccountCapabilitiesPanel
            capabilities={capabilities}
            loading={loadingFlow}
            refreshingInBackground={refreshingFlowBg}
            onRefresh={() => void refreshFlow({ forceRefresh: true })}
            compact
            effectiveConsumedCredits={snapshot.consumptionSummary?.flowCreditsConsumed ?? null}
            forecastLabel={snapshot.storyboardEstimates?.flowCostSummaryLabel ?? null}
            forecastStatus={
              snapshot.storyboardEstimates?.allFlowConfirmedFree
                ? 'confirmed_free'
                : snapshot.storyboardEstimates?.hasUnknownFlowCost
                  ? 'unknown'
                  : snapshot.storyboardEstimates
                    ? 'confirmed_paid'
                    : undefined
            }
          />

          {/* Diagnóstico de provedores */}
          <StudioCollapsible
            title="Diagnóstico de provedores (IAs, FlowPilot e RunPod)"
            defaultOpen={false}
          >
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-muted">FlowPilot (Google Flow)</span>
                <StudioStatusBadge
                  compact
                  label={providersHealth?.flowPilot.healthy ? 'Conectado' : 'Não verificado'}
                  tone={providersHealth?.flowPilot.healthy ? 'success' : 'neutral'}
                />
              </div>
              <div className="flex items-center justify-between">
                <span className="text-muted">RunPod / ComfyUI LTX-2.3</span>
                <StudioStatusBadge
                  compact
                  label={
                    providersHealth?.runpodComfy.runpodApiKeyAvailable
                      ? providersHealth.runpodComfy.pod
                        ? `Pod ${providersHealth.runpodComfy.pod.status}`
                        : 'Chave configurada'
                      : 'Não configurado'
                  }
                  tone={providersHealth?.runpodComfy.runpodApiKeyAvailable ? 'info' : 'neutral'}
                />
              </div>
              {providersHealth?.aiDirectors && providersHealth.aiDirectors.length > 0 ? (
                providersHealth.aiDirectors.map((ai) => (
                  <div key={ai.provider} className="space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted">{ai.label}</span>
                      <StudioStatusBadge
                        compact
                        label={ai.connected && ai.authenticated ? 'Conectado' : 'Offline'}
                        tone={ai.connected && ai.authenticated ? 'success' : 'neutral'}
                      />
                    </div>
                    {ai.limitationNote ? (
                      <p className="text-[10px] text-warning">{ai.limitationNote}</p>
                    ) : null}
                  </div>
                ))
              ) : (
                <div className="flex items-center justify-between">
                  <span className="text-muted">Antigravity (Agentes IA)</span>
                  <StudioStatusBadge
                    compact
                    label={providersHealth?.antigravity.available ? 'Ativo' : 'Verificar'}
                    tone={providersHealth?.antigravity.available ? 'success' : 'warning'}
                  />
                </div>
              )}
              <div className="pt-1 text-right">
                <StudioButton
                  variant="subtle"
                  size="xs"
                  loading={checkingHealth}
                  onClick={() => void refreshProvidersHealth()}
                >
                  <RefreshCw className="h-3 w-3" />
                  Verificar provedores agora
                </StudioButton>
              </div>
            </div>
          </StudioCollapsible>

          {/* Resumo compacto de recursos */}
          <StudioResourceMonitor
            snapshot={snapshot}
            providersHealth={providersHealth}
            compact
            onRefreshProviders={() => void refreshProvidersHealth()}
            refreshingProviders={checkingHealth}
          />

          {/* Memórias aprendidas */}
          {snapshot.memories.length > 0 ? (
            <StudioCollapsible
              title={`Preferências aprendidas (${snapshot.memories.length})`}
              subtitle="Decisões salvas para melhorar futuras produções deste artista."
            >
              <div className="space-y-2">
                {snapshot.memories.slice(0, 10).map((mem) => (
                  <div
                    key={mem.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border-soft bg-input/60 px-2.5 py-2 text-[11px]"
                  >
                    <div className="min-w-0">
                      <div className="truncate font-medium text-text">{mem.memoryKey}</div>
                      <div className="truncate text-muted-2">{mem.category}</div>
                    </div>
                    {mem.status === 'candidate' ? (
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          onClick={() => void handleReviewMemory(mem.id, 'confirmed')}
                          className="rounded p-1 text-success hover:bg-hover"
                          title="Confirmar preferência"
                        >
                          <Check className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleReviewMemory(mem.id, 'dismissed')}
                          className="rounded p-1 text-danger hover:bg-hover"
                          title="Descartar"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ) : (
                      <StudioStatusBadge
                        compact
                        label={mem.status === 'confirmed' ? 'Ativa' : 'Ignorada'}
                        tone={mem.status === 'confirmed' ? 'success' : 'neutral'}
                      />
                    )}
                  </div>
                ))}
              </div>
            </StudioCollapsible>
          ) : null}

          {/* Zona de perigo — excluir produção atual */}
          <div className="rounded-xl border border-danger/30 bg-danger-subtle/30 p-3.5">
            <div className="text-xs font-semibold text-danger">Zona de perigo</div>
            <p className="mt-1 text-[11px] leading-relaxed text-muted">
              Remove esta produção do Atlas Studio (identidade permanente do artista sempre preservada).
            </p>
            <div className="mt-3">
              <StudioButton
                variant="danger"
                size="xs"
                onClick={() => {
                  setDeleteDiskFolder(false)
                  setDeleteModalOpen(true)
                }}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir esta produção
              </StudioButton>
            </div>
          </div>
        </div>
      </StudioDrawer>

      <StudioModal
        open={deleteModalOpen}
        maxWidth="max-w-lg"
        title="Excluir produção"
        subtitle={snapshot.project.name}
        onClose={() => {
          if (!deletingRun) setDeleteModalOpen(false)
        }}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <StudioButton
              variant="secondary"
              size="sm"
              disabled={deletingRun}
              onClick={() => setDeleteModalOpen(false)}
            >
              Cancelar
            </StudioButton>
            <StudioButton
              variant="danger"
              size="sm"
              loading={deletingRun}
              onClick={async () => {
                setDeletingRun(true)
                try {
                  const res = await api.aiStudio.deleteRun({
                    runId: snapshot.run.id,
                    deleteDiskFolder,
                  })
                  setDeleteModalOpen(false)
                  setSettingsOpen(false)
                  onNotify(
                    res.trashedDiskFolder
                      ? `Produção "${res.projectName}" excluída e pasta enviada para a Lixeira.`
                      : `Produção "${res.projectName}" excluída (arquivos locais preservados).`,
                  )
                  navigate(MUSIC_AI_STUDIO_PATH)
                } catch (err) {
                  onNotify(err instanceof Error ? err.message : String(err), 'error')
                } finally {
                  setDeletingRun(false)
                }
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Excluir produção
            </StudioButton>
          </div>
        }
      >
        <div className="space-y-3 text-xs text-muted">
          <p className="leading-relaxed text-text">
            Confirma a exclusão da produção <strong>{snapshot.project.name}</strong>? A identidade permanente do
            artista (CharacterSheet/BandSheet) será mantida intacta.
          </p>
          {snapshot.run.workspaceFolderPath ? (
            <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border-soft bg-input/60 p-3">
              <input
                type="checkbox"
                checked={deleteDiskFolder}
                onChange={(e) => setDeleteDiskFolder(e.target.checked)}
                className="mt-0.5 h-3.5 w-3.5 accent-danger"
              />
              <span className="min-w-0 flex-1 space-y-1">
                <span className="block font-medium text-text">
                  Também enviar a pasta local para a Lixeira
                </span>
                <span className="block break-all text-[11px] text-muted-2">
                  {snapshot.run.workspaceFolderPath}
                </span>
              </span>
            </label>
          ) : null}
        </div>
      </StudioModal>
    </div>
  )
}
