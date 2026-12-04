import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCircle2,
  Clapperboard,
  Columns2,
  Film,
  GanttChart,
  Image as ImageIcon,
  LayoutGrid,
  LayoutList,
  List,
  Maximize2,
  Pause,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Upload,
  Video,
  XCircle,
} from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import { resolveRunBrollModel, resolveRunSceneImageModel } from '@shared/aiStudio/types'
import { STORYBOARD_CATEGORY_META } from '@shared/aiStudio/storyboardEngine'
import { getAtlasApi } from '../../../lib/api'
import { useFlowAccountCapabilities } from '../../../lib/flowAccountCapabilitiesStore'
import {
  ImageZoomCompareModal,
  LocalImageThumb,
  toLocalAtlasMediaUrl,
} from '../AiStudioMediaPreview'
import {
  StudioButton,
  StudioCardGenerationProgressOverlay,
  StudioCollapsible,
  StudioDrawer,
  StudioEmptyState,
  StudioMetricTile,
  StudioSegmentedControl,
  StudioStatusBadge,
} from './studioDesign'
import {
  buildSceneViewModels,
  buildStoryboardPlanningViewModel,
  fileBasename,
  filterSceneViewModels,
  formatTimecode,
  resolveSceneCardProgress,
  resolveSceneFrameStatusUi,
  resolveSceneVideoStatusUi,
  type StoryboardFilterKey,
  type StudioSceneViewModel,
} from './studioDomain'
import { StudioStoryboardPlanningProgress } from './StudioStoryboardPlanningProgress'
import { StudioUnifiedBrollBatchPanel } from './StudioUnifiedBrollBatchPanel'

type StoryboardViewMode = 'grid' | 'list' | 'timeline' | 'detailed'
type InspectorMediaTab = 'frame' | 'video' | 'compare'

const PAGE_STEP = 24

const FILTER_CHIPS: Array<{ id: StoryboardFilterKey; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'singer', label: 'Cantor' },
  { id: 'band', label: 'Banda' },
  { id: 'broll', label: 'B-roll' },
  { id: 'waiting', label: 'Aguardando geração' },
  { id: 'running', label: 'Em execução' },
  { id: 'approved', label: 'Aprovadas' },
  { id: 'rejected', label: 'Rejeitadas' },
  { id: 'error', label: 'Com erro' },
]

function categoryColorClasses(category: StudioSceneViewModel['category']): {
  bar: string
  tone: 'active' | 'info' | 'warning'
  label: string
} {
  if (category === 'VOCAL_PERFORMANCE') {
    return { bar: 'bg-accent/80 border-accent', tone: 'active', label: 'Cantor' }
  }
  if (category === 'INSTRUMENTAL_PERFORMANCE') {
    return { bar: 'bg-info/75 border-info', tone: 'info', label: 'Banda' }
  }
  return { bar: 'bg-warning/75 border-warning', tone: 'warning', label: 'B-roll' }
}

function assetStatusMeta(status: StudioSceneViewModel['frameStatus']): {
  label: string
  tone: 'neutral' | 'active' | 'success' | 'warning' | 'danger'
} {
  switch (status) {
    case 'approved':
      return { label: 'Aprovado', tone: 'success' }
    case 'running':
      return { label: 'Gerando', tone: 'active' }
    case 'rejected':
      return { label: 'Rejeitado', tone: 'danger' }
    case 'error':
      return { label: 'Erro', tone: 'danger' }
    case 'pending':
      return { label: 'Em revisão', tone: 'warning' }
    case 'missing':
    default:
      return { label: 'Pendente', tone: 'neutral' }
  }
}

export function StudioStoryboardModule({
  snapshot,
  onSnapshotChange,
  onNotify,
  onOpenReferences,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onOpenReferences?: () => void
}) {
  const api = getAtlasApi()

  const [viewMode, setViewMode] = useState<StoryboardViewMode>('grid')
  const [filter, setFilter] = useState<StoryboardFilterKey>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [visibleCount, setVisibleCount] = useState(PAGE_STEP)
  const [selectedSceneNum, setSelectedSceneNum] = useState<number | null>(null)
  const [mediaTab, setMediaTab] = useState<InspectorMediaTab>('frame')

  const [planningBusy, setPlanningBusy] = useState(false)
  const [validatingPrompts, setValidatingPrompts] = useState(false)
  const [frameBatchBusy, setFrameBatchBusy] = useState(false)
  const [sceneBusy, setSceneBusy] = useState<string | null>(null)
  const [editFlowPrompt, setEditFlowPrompt] = useState('')
  const [editVideoPrompt, setEditVideoPrompt] = useState('')
  const [savingPrompts, setSavingPrompts] = useState(false)
  const [frameModelOverride, setFrameModelOverride] = useState<string>('')
  const [brollModelOverride, setBrollModelOverride] = useState<string>('')
  const [zoomState, setZoomState] = useState<{ open: boolean; title: string; path: string | null }>({
    open: false,
    title: '',
    path: null,
  })

  const activeSceneImageModel = resolveRunSceneImageModel(snapshot.run)
  const activeBrollModel = resolveRunBrollModel(snapshot.run)
  const { capabilities, imageModelsResponse } = useFlowAccountCapabilities({
    autoLoad: true,
    selectedImageModelId: activeSceneImageModel,
  })
  const availableImageModels = useMemo(
    () => imageModelsResponse.models.filter((m) => m.availableInFlow),
    [imageModelsResponse.models],
  )
  const availableVideoModels = useMemo(
    () => (capabilities?.videoModels ?? []).filter((m) => m.availableInAccount),
    [capabilities?.videoModels],
  )

  useEffect(() => {
    setFrameModelOverride('')
    setBrollModelOverride('')
  }, [selectedSceneNum])

  // Mini player de trecho de áudio dentro do inspetor
  const snippetAudioRef = useRef<HTMLAudioElement | null>(null)
  const [playingSnippet, setPlayingSnippet] = useState(false)

  const sceneVms = useMemo(() => buildSceneViewModels(snapshot), [snapshot])
  const planningVm = useMemo(
    () => buildStoryboardPlanningViewModel(snapshot, planningBusy),
    [snapshot, planningBusy],
  )

  const filterCounts = useMemo(() => {
    const map: Record<StoryboardFilterKey, number> = {
      all: sceneVms.length,
      singer: 0,
      band: 0,
      broll: 0,
      waiting: 0,
      running: 0,
      approved: 0,
      rejected: 0,
      error: 0,
    }
    for (const vm of sceneVms) {
      if (vm.category === 'VOCAL_PERFORMANCE') map.singer += 1
      else if (vm.category === 'INSTRUMENTAL_PERFORMANCE') map.band += 1
      else map.broll += 1

      if (vm.frameStatus === 'missing' || vm.videoStatus === 'missing') map.waiting += 1
      if (vm.activeJob) map.running += 1
      if (vm.videoStatus === 'approved' || (vm.frameStatus === 'approved' && !vm.latestVideo)) {
        map.approved += 1
      }
      if (vm.frameStatus === 'rejected' || vm.videoStatus === 'rejected') map.rejected += 1
      if (vm.frameStatus === 'error' || vm.videoStatus === 'error' || vm.lastFailedJob) map.error += 1
    }
    return map
  }, [sceneVms])

  const filteredScenes = useMemo(
    () => filterSceneViewModels(sceneVms, filter, searchQuery),
    [sceneVms, filter, searchQuery],
  )

  useEffect(() => {
    setVisibleCount(PAGE_STEP)
  }, [filter, searchQuery, viewMode])

  const paginatedScenes = useMemo(
    () => filteredScenes.slice(0, visibleCount),
    [filteredScenes, visibleCount],
  )

  const selectedVm = useMemo(
    () =>
      selectedSceneNum != null
        ? sceneVms.find((s) => s.sceneNumber === selectedSceneNum) ?? null
        : null,
    [sceneVms, selectedSceneNum],
  )
  const selectedIndex = useMemo(
    () =>
      selectedSceneNum != null
        ? filteredScenes.findIndex((s) => s.sceneNumber === selectedSceneNum)
        : -1,
    [filteredScenes, selectedSceneNum],
  )

  const lastLoadedSceneNumRef = useRef<number | null>(null)
  useEffect(() => {
    if (!selectedVm) {
      lastLoadedSceneNumRef.current = null
      return
    }
    if (lastLoadedSceneNumRef.current === selectedVm.sceneNumber) return
    lastLoadedSceneNumRef.current = selectedVm.sceneNumber
    setEditFlowPrompt(selectedVm.scene.flowPrompt || '')
    setEditVideoPrompt(
      selectedVm.videoEngine === 'flow_veo3'
        ? selectedVm.scene.veoPrompt || ''
        : selectedVm.scene.ltxPrompt || '',
    )
    setMediaTab(
      selectedVm.latestFrame && selectedVm.latestVideo
        ? 'compare'
        : selectedVm.latestVideo
          ? 'video'
          : 'frame',
    )
    if (snippetAudioRef.current) {
      snippetAudioRef.current.pause()
      setPlayingSnippet(false)
    }
  }, [selectedVm])

  const masterDurationSec = useMemo(() => {
    if (snapshot.track?.duration && snapshot.track.duration > 0) return snapshot.track.duration
    return sceneVms.reduce((max, s) => Math.max(max, s.scene.editEndSec), 0)
  }, [snapshot.track?.duration, sceneVms])

  const plannedDurationSec = useMemo(
    () => sceneVms.reduce((acc, s) => acc + s.editDurationSec, 0),
    [sceneVms],
  )

  const approvedFramesCount = useMemo(
    () => sceneVms.filter((s) => s.frameStatus === 'approved').length,
    [sceneVms],
  )
  const framesDone = approvedFramesCount
  const videosDone = useMemo(
    () => sceneVms.filter((s) => s.videoStatus === 'approved').length,
    [sceneVms],
  )

  const frameBatch = snapshot.sceneFrameBatch ?? null
  const frameBatchRunning = frameBatch?.status === 'running'
  const frameBatchPaused =
    frameBatch?.status === 'paused' || frameBatch?.status === 'waiting_human_approval'

  const brollPendingVideosCount = useMemo(
    () =>
      sceneVms.filter(
        (s) =>
          s.category === 'NARRATIVE_BROLL' &&
          (!s.latestVideo || s.videoStatus === 'rejected'),
      ).length,
    [sceneVms],
  )

  const hasAutoWorkRemaining = approvedFramesCount < sceneVms.length || brollPendingVideosCount > 0

  async function handleStartAllFramesBatch() {
    setFrameBatchBusy(true)
    try {
      const next = await api.aiStudio.startSceneFrameBatch({
        runId: snapshot.run.id,
        approvalMode: 'autonomous',
        scope: 'all_scenes',
        autoChainBrollVideos: true,
      })
      onSnapshotChange(next)
      onNotify(
        'Automação iniciada: gerando frames com validação visual e encadeando automaticamente os vídeos B-roll aprovados no Veo.',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setFrameBatchBusy(false)
    }
  }

  async function handlePauseFrameBatch() {
    setFrameBatchBusy(true)
    try {
      const next = await api.aiStudio.pauseSceneFrameBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Pausa solicitada para o lote de frames.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setFrameBatchBusy(false)
    }
  }

  async function handleResumeFrameBatch() {
    setFrameBatchBusy(true)
    try {
      const next = await api.aiStudio.resumeSceneFrameBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Lote automático de frames retomado sem duplicar cenas já aprovadas.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setFrameBatchBusy(false)
    }
  }

  async function handleCancelFrameBatch() {
    setFrameBatchBusy(true)
    try {
      const next = await api.aiStudio.cancelSceneFrameBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Lote de frames cancelado. Frames já aprovados foram preservados.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setFrameBatchBusy(false)
    }
  }

  const audioSrc = useMemo(() => {
    const p = snapshot.track?.previewPath || snapshot.track?.originalPath
    return p ? toLocalAtlasMediaUrl(p) : null
  }, [snapshot.track])

  async function handlePlanStoryboard(forceRegenerate: boolean) {
    setPlanningBusy(true)
    try {
      const next = await api.aiStudio.planStoryboard({
        runId: snapshot.run.id,
        forceRegenerate,
      })
      onSnapshotChange(next)
      onNotify(`Storyboard planejado com ${next.storyboardScenes.length} cenas.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setPlanningBusy(false)
    }
  }

  async function handleValidatePrompts() {
    setValidatingPrompts(true)
    try {
      const res = await api.aiStudio.validateRunPrompts(snapshot.run.id)
      if (res.valid) {
        onNotify('Todos os prompts do storyboard passaram na validação cinematográfica.')
      } else {
        onNotify(
          `Validação encontrou ${res.issues.length} ajuste(s) recomendado(s) nos prompts.`,
          'error',
        )
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setValidatingPrompts(false)
    }
  }

  async function handleSavePrompts() {
    if (!selectedVm) return
    setSavingPrompts(true)
    try {
      const next = await api.aiStudio.updateScenePrompt({
        runId: snapshot.run.id,
        sceneNumber: selectedVm.sceneNumber,
        flowPrompt: editFlowPrompt,
        ...(selectedVm.videoEngine === 'flow_veo3'
          ? { veoPrompt: editVideoPrompt }
          : { ltxPrompt: editVideoPrompt }),
      })
      onSnapshotChange(next)
      onNotify(`Prompts da cena ${selectedVm.sceneId} salvos.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSavingPrompts(false)
    }
  }

  async function handleGenerateFrame(
    vm: StudioSceneViewModel,
    requestNewVersion = false,
    modelOverride?: string,
  ) {
    setSceneBusy(`frame-${vm.sceneNumber}`)
    try {
      const queued = await api.aiStudio.enqueueGeneration({
        runId: snapshot.run.id,
        kind: 'scene_frame',
        sceneNumber: vm.sceneNumber,
        sceneId: vm.sceneId,
        pertinentRefIds: vm.referenceIds,
        prompt: vm.scene.flowPrompt || undefined,
        modelOverride: modelOverride?.trim() || undefined,
        priority: 'manual',
        requestNewVersion,
      })
      onNotify(
        queued?.message ||
          `Frame inicial da cena ${vm.sceneId} enfileirado com prioridade manual no Google Flow.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSceneBusy(null)
    }
  }

  async function handleGenerateVideo(vm: StudioSceneViewModel, modelOverride?: string) {
    setSceneBusy(`video-${vm.sceneNumber}`)
    try {
      if (vm.videoEngine === 'flow_veo3') {
        const queued = await api.aiStudio.enqueueGeneration({
          runId: snapshot.run.id,
          kind: 'broll_video',
          sceneNumber: vm.sceneNumber,
          sceneId: vm.sceneId,
          initialFramePath: vm.latestFrame?.localPath,
          prompt: vm.scene.veoPrompt || undefined,
          modelOverride: modelOverride?.trim() || undefined,
          durationSec: Math.max(4, Math.min(8, Math.round(vm.genDurationSec || 6))),
          priority: 'manual',
        })
        onNotify(queued?.message || `B-roll da cena ${vm.sceneId} enfileirado no Google Flow Veo.`)
      } else {
        if (!vm.frameEligibility.allowed || !vm.latestFrame?.localPath) {
          onNotify(
            vm.frameEligibility.reason ||
              'Gere e valide o frame inicial antes de enviar ao ComfyUI LTX-2.3.',
            'error',
          )
          return
        }
        const queued = await api.aiStudio.enqueueGeneration({
          runId: snapshot.run.id,
          kind: 'lipsync_video',
          sceneNumber: vm.sceneNumber,
          sceneId: vm.sceneId,
          imagePath: vm.latestFrame.localPath,
          prompt: vm.scene.ltxPrompt || undefined,
          audioDurationSec: vm.genDurationSec,
          priority: 'manual',
        })
        onNotify(queued?.message || `Performance da cena ${vm.sceneId} enviada ao ComfyUI.`)
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSceneBusy(null)
    }
  }

  async function handleReviewAsset(assetId: string, decision: 'approved' | 'rejected') {
    setSceneBusy(`review-${assetId}`)
    try {
      const next = await api.aiStudio.reviewSceneAsset({
        runId: snapshot.run.id,
        assetId,
        decision,
        lockedByHuman: decision === 'approved',
      })
      onSnapshotChange(next)
      onNotify(decision === 'approved' ? 'Mídia aprovada.' : 'Mídia marcada como rejeitada.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSceneBusy(null)
    }
  }

  async function handleImportManualAsset(
    vm: StudioSceneViewModel,
    assetRole: 'frame_image' | 'lipsync_video' | 'broll_video',
  ) {
    const filePath =
      assetRole === 'frame_image'
        ? await api.dialog.selectImage()
        : (await api.dialog.selectFiles())[0] ?? null
    if (!filePath) return
    setSceneBusy(`import-${vm.sceneNumber}`)
    try {
      const next = await api.aiStudio.importManualSceneAsset({
        runId: snapshot.run.id,
        sceneNumber: vm.sceneNumber,
        assetRole,
        sourceFilePath: filePath,
      })
      onSnapshotChange(next)
      onNotify(`Arquivo importado manualmente para a cena ${vm.sceneId}.`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setSceneBusy(null)
    }
  }

  function handleToggleSceneSnippet(vm: StudioSceneViewModel) {
    const audio = snippetAudioRef.current
    if (!audio) return
    if (playingSnippet) {
      audio.pause()
      setPlayingSnippet(false)
      return
    }
    audio.currentTime = Math.max(0, vm.scene.genStartSec)
    void audio.play().catch(() => {})
    setPlayingSnippet(true)
  }

  if (sceneVms.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {planningVm.showTopBanner ? (
          <StudioStoryboardPlanningProgress
            vm={planningVm}
            variant="top_banner"
            onOpenReferences={onOpenReferences}
            onRetryPlan={() => void handlePlanStoryboard(false)}
            retryBusy={planningBusy}
          />
        ) : null}

        {planningVm.replaceEmptyState ? (
          <StudioStoryboardPlanningProgress
            vm={planningVm}
            variant="empty_state"
            onOpenReferences={onOpenReferences}
            onRetryPlan={() => void handlePlanStoryboard(false)}
            retryBusy={planningBusy}
          />
        ) : (
          <StudioEmptyState
            icon={<Clapperboard className="h-5 w-5 text-accent" />}
            title="Storyboard ainda não planejado"
            description="Após aprovar as referências visuais, o Atlas divide a música em cenas vocais, instrumentais e narrativas com cobertura integral e prompts sincronizados."
            action={
              <StudioButton
                variant="primary"
                loading={planningBusy || Boolean(snapshot.storyboardPlanning?.active)}
                onClick={() => void handlePlanStoryboard(false)}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Planejar Storyboard completo
              </StudioButton>
            }
          />
        )}
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {planningVm.showTopBanner ? (
        <StudioStoryboardPlanningProgress
          vm={planningVm}
          variant="top_banner"
          isReplanning
          onOpenReferences={onOpenReferences}
          onRetryPlan={() => void handlePlanStoryboard(true)}
          retryBusy={planningBusy}
        />
      ) : null}

      {/* Resumo compacto do storyboard */}
      <section className="rounded-xl border border-border-soft bg-card p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-sm font-semibold text-text">
              Storyboard Cinematográfico ({sceneVms.length} cenas)
            </h2>
            {snapshot.storyboardValidation ? (
              <StudioStatusBadge
                compact
                label={
                  snapshot.storyboardValidation.coverageOk
                    ? 'Cobertura integral'
                    : 'Revisar cobertura'
                }
                tone={snapshot.storyboardValidation.coverageOk ? 'success' : 'warning'}
              />
            ) : null}
            {snapshot.storyboardEstimates?.distributionReport ? (
              <StudioStatusBadge
                compact
                label={
                  snapshot.storyboardEstimates.distributionReport.requestedComfyPercent != null
                    ? `Meta ${snapshot.storyboardEstimates.distributionReport.requestedComfyPercent}/${snapshot.storyboardEstimates.distributionReport.requestedBrollPercent}% · Efetivo ${snapshot.storyboardEstimates.distributionReport.effectiveComfyScenes} ComfyUI (${snapshot.storyboardEstimates.distributionReport.effectiveComfyPercent}%) / ${snapshot.storyboardEstimates.distributionReport.effectiveBrollScenes} B-roll (${snapshot.storyboardEstimates.distributionReport.effectiveBrollPercent}%)`
                    : `${snapshot.storyboardEstimates.distributionReport.effectiveComfyScenes} ComfyUI (${snapshot.storyboardEstimates.distributionReport.effectiveComfyPercent}%) / ${snapshot.storyboardEstimates.distributionReport.effectiveBrollScenes} B-roll (${snapshot.storyboardEstimates.distributionReport.effectiveBrollPercent}%)`
                }
                tone={snapshot.storyboardEstimates.distributionReport.exactMatch ? 'info' : 'warning'}
              />
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {frameBatchRunning ? (
              <>
                <StudioButton
                  variant="secondary"
                  size="sm"
                  testId="btn-pause-frame-batch"
                  loading={frameBatchBusy}
                  onClick={() => void handlePauseFrameBatch()}
                >
                  <Pause className="h-3.5 w-3.5" />
                  Pausar lote
                </StudioButton>
                <StudioButton
                  variant="danger"
                  size="sm"
                  testId="btn-cancel-frame-batch"
                  loading={frameBatchBusy}
                  onClick={() => void handleCancelFrameBatch()}
                >
                  <Square className="h-3.5 w-3.5" />
                  Cancelar
                </StudioButton>
              </>
            ) : frameBatchPaused && hasAutoWorkRemaining ? (
              <>
                <StudioButton
                  variant="primary"
                  size="sm"
                  testId="btn-resume-frame-batch"
                  loading={frameBatchBusy}
                  onClick={() => void handleResumeFrameBatch()}
                >
                  <Play className="h-3.5 w-3.5" />
                  Retomar geração automática
                </StudioButton>
                <StudioButton
                  variant="danger"
                  size="sm"
                  testId="btn-cancel-frame-batch"
                  loading={frameBatchBusy}
                  onClick={() => void handleCancelFrameBatch()}
                >
                  Cancelar
                </StudioButton>
              </>
            ) : hasAutoWorkRemaining ? (
              <StudioButton
                variant="primary"
                size="sm"
                testId="btn-generate-all-frames"
                loading={frameBatchBusy}
                onClick={() => void handleStartAllFramesBatch()}
              >
                <Sparkles className="h-3.5 w-3.5" />
                Gerar todos os frames automaticamente
              </StudioButton>
            ) : (
              <StudioStatusBadge
                label={`Todos os ${sceneVms.length} frames e B-rolls concluídos`}
                tone="success"
              />
            )}

            <StudioButton
              variant="subtle"
              size="xs"
              loading={validatingPrompts}
              onClick={() => void handleValidatePrompts()}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              Validar prompts
            </StudioButton>
            <StudioButton
              variant="subtle"
              size="xs"
              disabled={frameBatchRunning || Boolean(snapshot.storyboardPlanning?.active)}
              loading={planningBusy || Boolean(snapshot.storyboardPlanning?.active)}
              onClick={() => void handlePlanStoryboard(true)}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Replanejar
            </StudioButton>
          </div>
        </div>

        {/* Painel unificado em 2 fases: Fase 1 Imagens → Barreira → Fase 2 Vídeos (Flow + ComfyUI) */}
        <StudioUnifiedBrollBatchPanel
          batch={frameBatch}
          sceneVms={sceneVms}
          storyboardPhaseState={snapshot.storyboardPhaseState ?? frameBatch?.storyboardPhaseState ?? null}
          comfySceneBatch={snapshot.comfySceneBatch ?? null}
          busy={frameBatchBusy}
          onPause={() => void handlePauseFrameBatch()}
          onResume={() => void handleResumeFrameBatch()}
          onCancel={() => void handleCancelFrameBatch()}
          alwaysShowWhenHasBroll
        />

        <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <StudioMetricTile
            label="Duração planejada"
            value={formatTimecode(plannedDurationSec)}
            hint={`Master: ${formatTimecode(masterDurationSec)}`}
          />
          <StudioMetricTile
            label="Performance vocal"
            value={`${filterCounts.singer} cenas`}
            hint="ComfyUI LTX-2.3"
            tone="active"
          />
          <StudioMetricTile
            label="Instrumental (Banda)"
            value={`${filterCounts.band} cenas`}
            hint="ComfyUI LTX-2.3"
            tone="info"
          />
          <StudioMetricTile
            label="B-roll narrativo"
            value={`${filterCounts.broll} cenas`}
            hint="Google Flow Veo"
            tone="warning"
          />
          <StudioMetricTile
            label="Frames iniciais"
            value={`${framesDone} / ${sceneVms.length}`}
            hint={filterCounts.rejected > 0 ? `${filterCounts.rejected} rejeitado(s)` : 'Google Flow'}
          />
          <StudioMetricTile
            label="Vídeos prontos"
            value={`${videosDone} / ${sceneVms.length}`}
            hint="Sincronizados"
          />
        </div>
      </section>

      {/* Filtros + Busca + 4 Modos de Visualização */}
      <section className="flex flex-col gap-2.5 rounded-xl border border-border-soft bg-card px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {FILTER_CHIPS.map((chip) => {
            const active = filter === chip.id
            const count = filterCounts[chip.id]
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilter(chip.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? 'bg-accent text-on-accent'
                    : 'bg-elevated/60 text-muted hover:bg-hover hover:text-text'
                }`}
              >
                <span>{chip.label}</span>
                <span className={`tabular-nums text-[10px] ${active ? 'opacity-80' : 'text-muted-2'}`}>
                  {count}
                </span>
              </button>
            )
          })}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-border-soft pt-2.5">
          <div className="relative min-w-[200px] max-w-sm flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por cena (ex: V01), verso da letra, seção ou câmera..."
              className="h-8 w-full rounded-lg border border-border-soft bg-input pl-8 pr-3 text-xs text-text focus:border-accent"
            />
          </div>

          <StudioSegmentedControl
            size="xs"
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'grid', label: 'Grade', icon: <LayoutGrid className="h-3.5 w-3.5" /> },
              { value: 'list', label: 'Lista', icon: <List className="h-3.5 w-3.5" /> },
              { value: 'timeline', label: 'Timeline', icon: <GanttChart className="h-3.5 w-3.5" /> },
              { value: 'detailed', label: 'Detalhada', icon: <LayoutList className="h-3.5 w-3.5" /> },
            ]}
          />
        </div>
      </section>

      {/* MODO 1 — GRADE VISUAL COMPACTA */}
      {viewMode === 'grid' ? (
        <>
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {paginatedScenes.map((vm) => {
              const catMeta = categoryColorClasses(vm.category)
              const isSelected = selectedSceneNum === vm.sceneNumber
              const batchItem = frameBatch?.items?.[String(vm.sceneNumber)] ?? null
              const isBatchActiveScene =
                frameBatchRunning && frameBatch?.currentSceneNumber === vm.sceneNumber
              const frameUi = resolveSceneFrameStatusUi(vm, batchItem, isBatchActiveScene)
              const videoUi = resolveSceneVideoStatusUi(
                vm,
                batchItem,
                frameBatch ? frameBatch.autoChainBrollVideos !== false : true,
              )
              const cardProgress = resolveSceneCardProgress(vm, frameBatch)

              return (
                <article
                  key={vm.scene.id}
                  data-testid={`storyboard-scene-card-${vm.sceneNumber}`}
                  onClick={() => setSelectedSceneNum(vm.sceneNumber)}
                  className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-card shadow-card transition-colors ${
                    isSelected || isBatchActiveScene
                      ? 'border-accent ring-1 ring-accent/40'
                      : 'border-border-soft hover:border-border-strong'
                  }`}
                >
                  {/* Thumbnail lazy (recarrega automaticamente assim que salva no Atlas, sem aguardar QC) */}
                  <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-border-soft bg-[#090e13]">
                    {vm.latestFrame?.localPath ? (
                      <LocalImageThumb
                        key={`${vm.latestFrame.id}-${vm.latestFrame.sha256}`}
                        filePath={vm.latestFrame.localPath}
                        alt={`Frame ${vm.sceneId}`}
                        thumbWidth={360}
                        className="h-full w-full object-cover"
                      />
                    ) : !cardProgress ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-2">
                        <Camera className="h-5 w-5 opacity-40" />
                        <span className="text-[10px]">Frame ainda não gerado</span>
                      </div>
                    ) : null}

                    {cardProgress ? (
                      <StudioCardGenerationProgressOverlay
                        testId={`storyboard-card-progress-${vm.sceneNumber}`}
                        label={cardProgress.label}
                        sublabel={cardProgress.sublabel}
                        percent={cardProgress.percent}
                        tone={cardProgress.tone}
                        hasMediaBehind={Boolean(vm.latestFrame?.localPath)}
                      />
                    ) : null}

                    <div className="absolute left-2 top-2 z-20 flex items-center gap-1.5">
                      <span className="rounded-md bg-overlay/85 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-text backdrop-blur-sm">
                        {vm.sceneId}
                      </span>
                      <StudioStatusBadge compact label={catMeta.label} tone={catMeta.tone} />
                    </div>

                    <span className="absolute bottom-2 right-2 z-20 rounded bg-overlay/85 px-1.5 py-0.5 text-[10px] tabular-nums text-text">
                      {formatTimecode(vm.scene.editStartSec, true)} · {vm.editDurationSec.toFixed(1)}s
                    </span>
                  </div>

                  {/* Corpo enxuto */}
                  <div className="flex flex-1 flex-col gap-2 p-3">
                    <div className="min-w-0">
                      <div className="truncate text-[11px] font-medium text-muted">
                        #{String(vm.sceneNumber).padStart(2, '0')} · {vm.musicalSection}
                      </div>
                      <p className="mt-0.5 line-clamp-2 min-h-[30px] text-xs leading-snug text-text">
                        {vm.lyricExcerpt || vm.framing}
                      </p>
                    </div>

                    {/* Faixa explícita do encadeamento automático B-roll (Frame → Vídeo) */}
                    {vm.category === 'NARRATIVE_BROLL' && videoUi?.bannerText ? (
                      <div
                        data-testid={`broll-chain-banner-${vm.sceneNumber}`}
                        title={videoUi.diagnostic || videoUi.bannerText}
                        className={`flex items-center gap-1.5 rounded-md border px-2 py-1 text-[10px] font-medium ${
                          videoUi.tone === 'success'
                            ? 'border-success/30 bg-success/10 text-success'
                            : videoUi.tone === 'active'
                              ? 'border-accent/40 bg-accent/15 text-accent'
                              : videoUi.tone === 'info'
                                ? 'border-info/35 bg-info/10 text-info'
                                : videoUi.tone === 'warning'
                                  ? 'border-warning/35 bg-warning/10 text-warning'
                                  : 'border-danger/35 bg-danger/10 text-danger'
                        }`}
                      >
                        <Video className={`h-3 w-3 shrink-0 ${videoUi.pulsing ? 'animate-pulse' : ''}`} />
                        <span className="truncate">{videoUi.bannerText}</span>
                      </div>
                    ) : null}

                    <div className="mt-auto flex flex-wrap items-center justify-between gap-1.5 border-t border-border-soft pt-2 text-[10px]">
                      {/* Visual Renaissance: o cartão diz o que a cena é; o motor fica na dica (e na vista em lista). */}
                      <span className="truncate text-muted-2" title={vm.videoEngine === 'flow_veo3' ? 'Veo 3 (Google Flow)' : 'LTX-2.3 (ComfyUI)'}>
                        {vm.videoEngine === 'flow_veo3' ? 'Vídeo narrativo' : 'Performance'}
                      </span>
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <StudioStatusBadge
                          compact
                          label={frameUi.label}
                          tone={frameUi.tone}
                          pulsing={frameUi.pulsing}
                        />
                        {videoUi ? (
                          <StudioStatusBadge
                            compact
                            label={videoUi.label}
                            tone={videoUi.tone}
                            pulsing={videoUi.pulsing}
                          />
                        ) : null}
                      </div>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>

          {filteredScenes.length > visibleCount ? (
            <div className="flex items-center justify-center gap-3 pt-1">
              <StudioButton
                variant="secondary"
                size="sm"
                onClick={() => setVisibleCount((c) => c + PAGE_STEP)}
              >
                Carregar mais cenas ({filteredScenes.length - visibleCount} restantes)
              </StudioButton>
              <StudioButton
                variant="ghost"
                size="sm"
                onClick={() => setVisibleCount(filteredScenes.length)}
              >
                Exibir todas ({filteredScenes.length})
              </StudioButton>
            </div>
          ) : null}
        </>
      ) : null}

      {/* MODO 2 — LISTA COMPACTA */}
      {viewMode === 'list' ? (
        <div className="overflow-hidden rounded-xl border border-border-soft bg-card shadow-card">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border-soft bg-topbar text-[11px] font-medium text-muted">
                  <th className="px-4 py-2.5">Cena</th>
                  <th className="px-3 py-2.5">Categoria</th>
                  <th className="px-3 py-2.5">Tempo</th>
                  <th className="px-3 py-2.5">Trecho / Plano</th>
                  <th className="px-3 py-2.5">Motor</th>
                  <th className="px-3 py-2.5">Frame</th>
                  <th className="px-3 py-2.5">Vídeo</th>
                  <th className="px-4 py-2.5 text-right">Ação</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-soft">
                {paginatedScenes.map((vm) => {
                  const catMeta = categoryColorClasses(vm.category)
                  const batchItem = frameBatch?.items?.[String(vm.sceneNumber)] ?? null
                  const isBatchActiveScene =
                    frameBatchRunning && frameBatch?.currentSceneNumber === vm.sceneNumber
                  const fUi = resolveSceneFrameStatusUi(vm, batchItem, isBatchActiveScene)
                  const vUi = resolveSceneVideoStatusUi(
                    vm,
                    batchItem,
                    frameBatch ? frameBatch.autoChainBrollVideos !== false : true,
                  )
                  const vFallback = assetStatusMeta(vm.videoStatus)
                  return (
                    <tr
                      key={vm.scene.id}
                      data-testid={`storyboard-scene-card-${vm.sceneNumber}`}
                      onClick={() => setSelectedSceneNum(vm.sceneNumber)}
                      className="cursor-pointer transition-colors hover:bg-hover/40"
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
                          <div className="h-9 w-14 shrink-0 overflow-hidden rounded border border-border-soft bg-[#090e13]">
                            {vm.latestFrame?.localPath ? (
                              <LocalImageThumb
                                key={`${vm.latestFrame.id}-${vm.latestFrame.sha256}`}
                                filePath={vm.latestFrame.localPath}
                                alt={vm.sceneId}
                                thumbWidth={140}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full w-full items-center justify-center text-muted-2">
                                <Camera className="h-3.5 w-3.5 opacity-40" />
                              </div>
                            )}
                          </div>
                          <div>
                            <div className="font-semibold tabular-nums text-text">{vm.sceneId}</div>
                            <div className="text-[10px] text-muted-2">#{vm.sceneNumber}</div>
                          </div>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <StudioStatusBadge compact label={catMeta.label} tone={catMeta.tone} />
                      </td>
                      <td className="px-3 py-2.5 tabular-nums text-muted">
                        <div>
                          {formatTimecode(vm.scene.editStartSec, true)} →{' '}
                          {formatTimecode(vm.scene.editEndSec, true)}
                        </div>
                        <div className="text-[10px] text-muted-2">{vm.editDurationSec.toFixed(1)}s</div>
                      </td>
                      <td className="max-w-xs px-3 py-2.5">
                        <div className="truncate text-text">{vm.lyricExcerpt || vm.musicalSection}</div>
                        <div className="truncate text-[10px] text-muted-2">
                          {vm.framing} · {vm.focalLength}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 text-muted">
                        {vm.videoEngine === 'flow_veo3' ? 'Veo 3' : 'LTX-2.3'}
                      </td>
                      <td className="px-3 py-2.5">
                        <StudioStatusBadge compact label={fUi.label} tone={fUi.tone} pulsing={fUi.pulsing} />
                      </td>
                      <td className="px-3 py-2.5">
                        <StudioStatusBadge
                          compact
                          label={vUi ? vUi.label : vFallback.label}
                          tone={vUi ? vUi.tone : vFallback.tone}
                          pulsing={vUi?.pulsing}
                        />
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <StudioButton variant="subtle" size="xs">
                          Inspecionar
                        </StudioButton>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
          {filteredScenes.length > visibleCount ? (
            <div className="border-t border-border-soft p-3 text-center">
              <StudioButton variant="subtle" size="xs" onClick={() => setVisibleCount(filteredScenes.length)}>
                Mostrar todas as {filteredScenes.length} cenas
              </StudioButton>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* MODO 3 — TIMELINE CRONOLÓGICA */}
      {viewMode === 'timeline' ? (
        <div className="rounded-xl border border-border-soft bg-card p-4 shadow-card">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="font-semibold text-text">
              Timeline cronológica da música ({formatTimecode(masterDurationSec)})
            </div>
            <div className="flex items-center gap-3 text-[11px] text-muted">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-accent" />
                Cantor ({filterCounts.singer})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-info" />
                Banda ({filterCounts.band})
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-warning" />
                B-roll ({filterCounts.broll})
              </span>
            </div>
          </div>

          {/* Barra proporcional clicável */}
          <div className="overflow-x-auto pb-2">
            <div className="min-w-[960px]">
              {/* Régua de tempo */}
              <div className="mb-1.5 flex justify-between text-[10px] tabular-nums text-muted-2">
                {[0, 0.25, 0.5, 0.75, 1].map((p) => (
                  <span key={p}>{formatTimecode(masterDurationSec * p)}</span>
                ))}
              </div>
              {/* Faixa de cenas */}
              <div className="flex h-16 w-full gap-0.5 rounded-lg border border-border-soft bg-topbar p-1">
                {sceneVms.map((vm) => {
                  const pct =
                    masterDurationSec > 0
                      ? Math.max(1.2, (vm.editDurationSec / masterDurationSec) * 100)
                      : 100 / Math.max(1, sceneVms.length)
                  const cat = categoryColorClasses(vm.category)
                  const dimmed = !filteredScenes.some((f) => f.sceneNumber === vm.sceneNumber)
                  const selected = selectedSceneNum === vm.sceneNumber

                  return (
                    <button
                      key={vm.scene.id}
                      type="button"
                      onClick={() => setSelectedSceneNum(vm.sceneNumber)}
                      style={{ width: `${pct}%` }}
                      title={`${vm.sceneId} (${formatTimecode(vm.scene.editStartSec, true)} → ${formatTimecode(
                        vm.scene.editEndSec,
                        true,
                      )}) — ${vm.lyricExcerpt || vm.musicalSection}`}
                      className={`group relative flex h-full flex-col items-center justify-between overflow-hidden rounded border px-1 py-1 text-left transition-opacity ${
                        cat.bar
                      } ${dimmed ? 'opacity-20' : 'opacity-90 hover:opacity-100'} ${
                        selected ? 'ring-2 ring-text' : ''
                      }`}
                    >
                      <span className="truncate text-[10px] font-bold tabular-nums text-on-accent">
                        {vm.sceneId}
                      </span>
                      <div className="flex items-center gap-0.5">
                        {vm.latestFrame ? (
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              vm.frameStatus === 'rejected' ? 'bg-danger' : 'bg-on-accent'
                            }`}
                          />
                        ) : null}
                        {vm.latestVideo ? <span className="h-1.5 w-1.5 rounded-full bg-text" /> : null}
                      </div>
                    </button>
                  )
                })}
              </div>
            </div>
          </div>

          <p className="mt-2 text-[11px] text-muted">
            Clique em qualquer bloco na linha do tempo para abrir o inspetor completo da cena, conferir referências, ouvir o trecho de áudio e gerenciar frame/vídeo.
          </p>
        </div>
      ) : null}

      {/* MODO 4 — VISUALIZAÇÃO DETALHADA */}
      {viewMode === 'detailed' ? (
        <div className="space-y-3">
          {paginatedScenes.map((vm) => {
            const catMeta = categoryColorClasses(vm.category)
            const batchItem = frameBatch?.items?.[String(vm.sceneNumber)] ?? null
            const isBatchActiveScene =
              frameBatchRunning && frameBatch?.currentSceneNumber === vm.sceneNumber
            const fUi = resolveSceneFrameStatusUi(vm, batchItem, isBatchActiveScene)
            const vUi = resolveSceneVideoStatusUi(
              vm,
              batchItem,
              frameBatch ? frameBatch.autoChainBrollVideos !== false : true,
            )
            const vFallback = assetStatusMeta(vm.videoStatus)
            const cardProgress = resolveSceneCardProgress(vm, frameBatch)
            return (
              <article
                key={vm.scene.id}
                data-testid={`storyboard-scene-card-${vm.sceneNumber}`}
                className="grid grid-cols-1 gap-4 rounded-xl border border-border-soft bg-card p-4 shadow-card lg:grid-cols-12"
              >
                <div
                  onClick={() => setSelectedSceneNum(vm.sceneNumber)}
                  className="relative aspect-[16/9] cursor-pointer overflow-hidden rounded-lg border border-border-soft bg-[#090e13] lg:col-span-3"
                >
                  {vm.latestFrame?.localPath ? (
                    <LocalImageThumb
                      key={`${vm.latestFrame.id}-${vm.latestFrame.sha256}`}
                      filePath={vm.latestFrame.localPath}
                      alt={vm.sceneId}
                      thumbWidth={400}
                      className="h-full w-full object-cover"
                    />
                  ) : !cardProgress ? (
                    <div className="flex h-full w-full items-center justify-center text-xs text-muted-2">
                      Sem frame inicial
                    </div>
                  ) : null}
                  {cardProgress ? (
                    <StudioCardGenerationProgressOverlay
                      label={cardProgress.label}
                      sublabel={cardProgress.sublabel}
                      percent={cardProgress.percent}
                      tone={cardProgress.tone}
                      hasMediaBehind={Boolean(vm.latestFrame?.localPath)}
                      compact
                    />
                  ) : null}
                </div>

                <div className="flex flex-col justify-between gap-3 lg:col-span-9">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold tabular-nums text-text">
                          {vm.sceneId}
                        </span>
                        <StudioStatusBadge compact label={catMeta.label} tone={catMeta.tone} />
                        <span className="text-xs tabular-nums text-muted">
                          {formatTimecode(vm.scene.editStartSec, true)} →{' '}
                          {formatTimecode(vm.scene.editEndSec, true)} ({vm.editDurationSec.toFixed(1)}s)
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-text">
                        {vm.lyricExcerpt || vm.editorialJustification || vm.musicalSection}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <StudioStatusBadge compact label={`Frame: ${fUi.label}`} tone={fUi.tone} pulsing={fUi.pulsing} />
                      <StudioStatusBadge
                        compact
                        label={`Vídeo: ${vUi ? vUi.label : vFallback.label}`}
                        tone={vUi ? vUi.tone : vFallback.tone}
                        pulsing={vUi?.pulsing}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-[11px] text-muted sm:grid-cols-4">
                    <div>
                      <span className="text-muted-2">Plano:</span> {vm.framing}
                    </div>
                    <div>
                      <span className="text-muted-2">Lente:</span> {vm.focalLength} · {vm.cameraAngle}
                    </div>
                    <div>
                      <span className="text-muted-2">Câmera:</span> {vm.cameraMotion}
                    </div>
                    <div>
                      <span className="text-muted-2">Referências:</span> {vm.referenceIds.length} vinculadas
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-soft pt-2.5">
                    <span className="text-[11px] text-muted-2">
                      {STORYBOARD_CATEGORY_META[vm.category].engineLabel}
                    </span>
                    <div className="flex items-center gap-2">
                      <StudioButton
                        variant="subtle"
                        size="xs"
                        onClick={() => setSelectedSceneNum(vm.sceneNumber)}
                      >
                        Abrir inspetor completo
                      </StudioButton>
                      <StudioButton
                        variant="secondary"
                        size="xs"
                        loading={sceneBusy === `frame-${vm.sceneNumber}`}
                        onClick={() => void handleGenerateFrame(vm)}
                      >
                        <ImageIcon className="h-3.5 w-3.5" />
                        {vm.latestFrame ? 'Regenerar frame' : 'Gerar frame'}
                      </StudioButton>
                    </div>
                  </div>
                </div>
              </article>
            )
          })}
          {filteredScenes.length > visibleCount ? (
            <div className="text-center">
              <StudioButton variant="secondary" size="sm" onClick={() => setVisibleCount((c) => c + PAGE_STEP)}>
                Carregar mais cenas
              </StudioButton>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* INSPETOR LATERAL DA CENA */}
      <StudioDrawer
        open={Boolean(selectedVm)}
        onClose={() => setSelectedSceneNum(null)}
        widthClass="w-full max-w-[600px]"
        testId="scene-inspector-drawer"
        title={selectedVm ? `Cena ${selectedVm.sceneId} — ${selectedVm.musicalSection}` : 'Cena'}
        subtitle={
          selectedVm
            ? `${formatTimecode(selectedVm.scene.editStartSec, true)} → ${formatTimecode(
                selectedVm.scene.editEndSec,
                true,
              )} (${selectedVm.editDurationSec.toFixed(1)}s) · ${
                STORYBOARD_CATEGORY_META[selectedVm.category].engineLabel
              }`
            : undefined
        }
        badge={
          selectedVm ? (
            <StudioStatusBadge
              compact
              label={categoryColorClasses(selectedVm.category).label}
              tone={categoryColorClasses(selectedVm.category).tone}
            />
          ) : undefined
        }
        hasPrev={selectedIndex > 0}
        hasNext={selectedIndex >= 0 && selectedIndex < filteredScenes.length - 1}
        positionLabel={
          selectedIndex >= 0 ? `${selectedIndex + 1} / ${filteredScenes.length}` : undefined
        }
        onPrev={() => {
          if (selectedIndex > 0) setSelectedSceneNum(filteredScenes[selectedIndex - 1]!.sceneNumber)
        }}
        onNext={() => {
          if (selectedIndex >= 0 && selectedIndex < filteredScenes.length - 1) {
            setSelectedSceneNum(filteredScenes[selectedIndex + 1]!.sceneNumber)
          }
        }}
        footer={
          selectedVm ? (
            <>
              <div className="flex items-center gap-1.5">
                <StudioButton
                  variant="subtle"
                  size="xs"
                  loading={sceneBusy === `import-${selectedVm.sceneNumber}`}
                  onClick={() => void handleImportManualAsset(selectedVm, 'frame_image')}
                >
                  <Upload className="h-3.5 w-3.5" />
                  Importar frame
                </StudioButton>
                <StudioButton
                  variant="secondary"
                  size="xs"
                  loading={sceneBusy === `frame-${selectedVm.sceneNumber}`}
                  onClick={() =>
                    void handleGenerateFrame(selectedVm, false, frameModelOverride || undefined)
                  }
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  {selectedVm.latestFrame ? 'Regenerar frame' : 'Gerar frame'}
                </StudioButton>
              </div>
              <StudioButton
                variant="primary"
                size="xs"
                loading={sceneBusy === `video-${selectedVm.sceneNumber}`}
                disabled={
                  frameBatchRunning ||
                  (selectedVm.videoEngine === 'comfy_ltx25' && !selectedVm.frameEligibility.allowed) ||
                  (selectedVm.videoEngine === 'flow_veo3' &&
                    (selectedVm.frameStatus !== 'approved' || !selectedVm.frameEligibility.allowed))
                }
                title={
                  frameBatchRunning
                    ? 'Aguarde ou pause o lote automático em andamento.'
                    : selectedVm.videoEngine === 'flow_veo3' &&
                        (selectedVm.frameStatus !== 'approved' || !selectedVm.frameEligibility.allowed)
                      ? 'Aprove o frame inicial desta cena B-roll antes de gerar o vídeo no Veo.'
                      : selectedVm.videoEngine === 'comfy_ltx25' && !selectedVm.frameEligibility.allowed
                        ? selectedVm.frameEligibility.reason || 'Frame inicial precisa ser aprovado no QC'
                        : undefined
                }
                onClick={() =>
                  void handleGenerateVideo(
                    selectedVm,
                    selectedVm.videoEngine === 'flow_veo3'
                      ? brollModelOverride || undefined
                      : undefined,
                  )
                }
              >
                <Video className="h-3.5 w-3.5" />
                {selectedVm.videoEngine === 'flow_veo3' ? 'Gerar B-roll (Veo)' : 'Animar (LTX-2.3)'}
              </StudioButton>
            </>
          ) : undefined
        }
      >
        {selectedVm ? (
          <div className="space-y-4">
            {/* Alternador Frame / Vídeo / Comparar lado a lado */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <StudioSegmentedControl
                size="xs"
                value={mediaTab}
                onChange={setMediaTab}
                options={[
                  { value: 'frame', label: 'Frame inicial', icon: <ImageIcon className="h-3 w-3" /> },
                  { value: 'video', label: 'Vídeo gerado', icon: <Film className="h-3 w-3" /> },
                  { value: 'compare', label: 'Lado a lado', icon: <Columns2 className="h-3 w-3" /> },
                ]}
              />
              {selectedVm.latestFrame?.localPath ? (
                <StudioButton
                  variant="ghost"
                  size="xs"
                  onClick={() =>
                    setZoomState({
                      open: true,
                      title: `Cena ${selectedVm.sceneId} — Frame inicial`,
                      path: selectedVm.latestFrame!.localPath,
                    })
                  }
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                  Tela cheia
                </StudioButton>
              ) : null}
            </div>

            {/* Área de preview visual */}
            {mediaTab === 'compare' ? (
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div className="overflow-hidden rounded-lg border border-border-soft bg-[#090e13]">
                  <div className="border-b border-border-soft px-2.5 py-1 text-[10px] font-medium text-muted">
                    Frame inicial
                  </div>
                  {selectedVm.latestFrame?.localPath ? (
                    <LocalImageThumb
                      filePath={selectedVm.latestFrame.localPath}
                      alt={`Frame ${selectedVm.sceneId}`}
                      className="aspect-[16/9] w-full object-contain"
                    />
                  ) : (
                    <div className="flex aspect-[16/9] items-center justify-center text-[11px] text-muted-2">
                      Sem frame
                    </div>
                  )}
                </div>
                <div className="overflow-hidden rounded-lg border border-border-soft bg-[#090e13]">
                  <div className="border-b border-border-soft px-2.5 py-1 text-[10px] font-medium text-muted">
                    Vídeo gerado
                  </div>
                  {selectedVm.latestVideo?.localPath ? (
                    <video
                      src={toLocalAtlasMediaUrl(selectedVm.latestVideo.localPath)}
                      controls
                      className="aspect-[16/9] w-full bg-black object-contain"
                    />
                  ) : (
                    <div className="flex aspect-[16/9] items-center justify-center text-[11px] text-muted-2">
                      Sem vídeo gerado
                    </div>
                  )}
                </div>
              </div>
            ) : mediaTab === 'video' ? (
              <div className="relative overflow-hidden rounded-xl border border-border-soft bg-black">
                {selectedVm.latestVideo?.localPath ? (
                  <video
                    src={toLocalAtlasMediaUrl(selectedVm.latestVideo.localPath)}
                    controls
                    className="aspect-[16/9] w-full object-contain"
                  />
                ) : (
                  <div className="flex aspect-[16/9] items-center justify-center text-xs text-muted-2">
                    Vídeo ainda não gerado para a cena {selectedVm.sceneId}.
                  </div>
                )}
                {(() => {
                  const p = resolveSceneCardProgress(selectedVm, frameBatch)
                  return p && p.mediaKind === 'video' ? (
                    <StudioCardGenerationProgressOverlay
                      label={p.label}
                      sublabel={p.sublabel}
                      percent={p.percent}
                      tone={p.tone}
                      hasMediaBehind={Boolean(selectedVm.latestVideo?.localPath)}
                    />
                  ) : null
                })()}
              </div>
            ) : (
              <div className="relative overflow-hidden rounded-xl border border-border-soft bg-[#090e13]">
                {selectedVm.latestFrame?.localPath ? (
                  <LocalImageThumb
                    key={`${selectedVm.latestFrame.id}-${selectedVm.latestFrame.sha256}`}
                    filePath={selectedVm.latestFrame.localPath}
                    alt={`Frame ${selectedVm.sceneId}`}
                    className="max-h-[280px] w-full object-contain"
                    onClick={() =>
                      setZoomState({
                        open: true,
                        title: `Cena ${selectedVm.sceneId} — Frame inicial`,
                        path: selectedVm.latestFrame!.localPath,
                      })
                    }
                  />
                ) : (
                  <div className="flex aspect-[16/9] items-center justify-center text-xs text-muted-2">
                    Frame inicial ainda não gerado.
                  </div>
                )}
                {(() => {
                  const p = resolveSceneCardProgress(selectedVm, frameBatch)
                  return p ? (
                    <StudioCardGenerationProgressOverlay
                      label={p.label}
                      sublabel={p.sublabel}
                      percent={p.percent}
                      tone={p.tone}
                      hasMediaBehind={Boolean(selectedVm.latestFrame?.localPath)}
                    />
                  ) : null
                })()}
              </div>
            )}

            {/* Aprovação / Rejeição rápida do asset ativo */}
            {selectedVm.latestFrame ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-elevated/45 px-3 py-2 text-xs">
                <span className="text-muted">
                  Frame v{selectedVm.latestFrame.version} ({selectedVm.latestFrame.modelUsed || 'Google Flow'})
                </span>
                <div className="flex items-center gap-1.5">
                  <StudioButton
                    variant="danger"
                    size="xs"
                    disabled={selectedVm.latestFrame.approvalStatus === 'rejected'}
                    onClick={() => void handleReviewAsset(selectedVm.latestFrame!.id, 'rejected')}
                  >
                    <XCircle className="h-3.5 w-3.5" />
                    Rejeitar
                  </StudioButton>
                  <StudioButton
                    variant="primary"
                    size="xs"
                    disabled={selectedVm.latestFrame.approvalStatus === 'approved'}
                    onClick={() => void handleReviewAsset(selectedVm.latestFrame!.id, 'approved')}
                  >
                    <Check className="h-3.5 w-3.5" />
                    Aprovar
                  </StudioButton>
                </div>
              </div>
            ) : null}

            {/* Seleção pontual de modelo para regeneração individual (sem alterar o padrão da produção) */}
            <div className="grid grid-cols-1 gap-2.5 rounded-lg border border-border-soft bg-elevated/45 p-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-muted">
                  Modelo Google Flow para este frame
                </label>
                <select
                  data-testid="scene-frame-regen-model-override"
                  value={frameModelOverride}
                  onChange={(e) => setFrameModelOverride(e.target.value)}
                  className="h-8 w-full rounded-lg border border-border-soft bg-input px-2 text-xs text-text focus:border-accent"
                >
                  <option value="">
                    Padrão das cenas ({activeSceneImageModel || 'Nano Banana Pro'})
                  </option>
                  {availableImageModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                      {m.pricingStatus === 'confirmed_free'
                        ? ' — Gratuito'
                        : m.credits != null
                          ? ` — ${m.credits} créd.`
                          : ''}
                    </option>
                  ))}
                </select>
              </div>
              {selectedVm.videoEngine === 'flow_veo3' ? (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted">
                    Modelo Google Flow para este vídeo B-roll
                  </label>
                  <select
                    data-testid="scene-broll-regen-model-override"
                    value={brollModelOverride}
                    onChange={(e) => setBrollModelOverride(e.target.value)}
                    className="h-8 w-full rounded-lg border border-border-soft bg-input px-2 text-xs text-text focus:border-accent"
                  >
                    <option value="">
                      Padrão B-roll ({activeBrollModel || 'Automático da conta'})
                    </option>
                    {availableVideoModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                        {m.isLowerPriority ? ' · Lower Priority' : ''}
                        {m.pricingStatus === 'confirmed_free'
                          ? ' — Gratuito'
                          : m.minCredits != null
                            ? ` — ${m.minCredits} créd.`
                            : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="flex flex-col justify-center rounded-md border border-border-soft/60 bg-input/40 px-2.5 py-1.5 text-[10px] text-muted">
                  <span className="font-medium text-text">Performance ComfyUI LTX-2.3</span>
                  <span>Controlado nas configurações de GPU/RunPod da produção.</span>
                </div>
              )}
            </div>

            {/* Gate de Controle de Qualidade para LTX-2.3 */}
            {selectedVm.latestFrame ? (
              <div
                className={`rounded-lg border p-3 text-xs ${
                  selectedVm.frameEligibility.allowed
                    ? 'border-success/30 bg-accent-subtle/40'
                    : 'border-danger/35 bg-danger-subtle/60'
                }`}
              >
                <div className="flex items-center gap-2 font-semibold">
                  {selectedVm.frameEligibility.allowed ? (
                    <>
                      <ShieldCheck className="h-4 w-4 text-success" />
                      <span className="text-success">
                        Controle de qualidade liberado para produção de vídeo
                      </span>
                    </>
                  ) : (
                    <>
                      <ShieldAlert className="h-4 w-4 text-danger" />
                      <span className="text-danger">
                        Bloqueado pelo controle de qualidade visual
                      </span>
                    </>
                  )}
                </div>
                {selectedVm.frameEligibility.reason ? (
                  <p className="mt-1.5 leading-relaxed text-text">
                    {selectedVm.frameEligibility.reason}
                  </p>
                ) : selectedVm.frameEligibility.qcSummary ? (
                  <p className="mt-1.5 leading-relaxed text-muted">
                    {selectedVm.frameEligibility.qcSummary}
                  </p>
                ) : null}
                {selectedVm.frameEligibility.qcReasons.length > 0 ? (
                  <ul className="mt-1.5 space-y-1 text-[11px] text-danger">
                    {selectedVm.frameEligibility.qcReasons.map((r, i) => (
                      <li key={i}>• {r}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            {/* Trecho de áudio sincronizado da cena */}
            {audioSrc ? (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border-soft bg-elevated/45 px-3 py-2.5">
                <audio
                  ref={snippetAudioRef}
                  src={audioSrc}
                  preload="metadata"
                  onTimeUpdate={(e) => {
                    if (e.currentTarget.currentTime >= selectedVm.scene.genEndSec) {
                      e.currentTarget.pause()
                      setPlayingSnippet(false)
                    }
                  }}
                  onEnded={() => setPlayingSnippet(false)}
                />
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-text">Trecho de áudio da cena</div>
                  <div className="truncate text-[11px] tabular-nums text-muted">
                    {formatTimecode(selectedVm.scene.genStartSec, true)} →{' '}
                    {formatTimecode(selectedVm.scene.genEndSec, true)} ({selectedVm.genDurationSec.toFixed(1)}s)
                    {selectedVm.lyricExcerpt ? ` · "${selectedVm.lyricExcerpt}"` : ''}
                  </div>
                </div>
                <StudioButton
                  variant="secondary"
                  size="xs"
                  onClick={() => handleToggleSceneSnippet(selectedVm)}
                >
                  {playingSnippet ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {playingSnippet ? 'Pausar' : 'Ouvir trecho'}
                </StudioButton>
              </div>
            ) : null}

            {/* Especificação cinematográfica */}
            <div className="rounded-lg border border-border-soft bg-elevated/35 p-3.5">
              <div className="mb-2 text-xs font-semibold text-text">Direção cinematográfica</div>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[11px]">
                <div>
                  <dt className="text-muted-2">Enquadramento</dt>
                  <dd className="text-text">{selectedVm.framing}</dd>
                </div>
                <div>
                  <dt className="text-muted-2">Ângulo e lente</dt>
                  <dd className="text-text">
                    {selectedVm.cameraAngle} · {selectedVm.focalLength}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-2">Movimento de câmera</dt>
                  <dd className="text-text">{selectedVm.cameraMotion}</dd>
                </div>
                <div>
                  <dt className="text-muted-2">Iluminação</dt>
                  <dd className="text-text">{selectedVm.lighting || 'Padrão da Bíblia Visual'}</dd>
                </div>
                {selectedVm.bodyMotion ? (
                  <div className="col-span-2">
                    <dt className="text-muted-2">Performance corporal</dt>
                    <dd className="text-text">{selectedVm.bodyMotion}</dd>
                  </div>
                ) : null}
                {selectedVm.emotionalExpression ? (
                  <div className="col-span-2">
                    <dt className="text-muted-2">Expressão emocional</dt>
                    <dd className="text-text">{selectedVm.emotionalExpression}</dd>
                  </div>
                ) : null}
              </dl>
            </div>

            {/* Referências vinculadas & auditoria de envio */}
            <div className="rounded-lg border border-border-soft bg-elevated/35 p-3.5">
              <div className="text-xs font-semibold text-text">
                Referências vinculadas ({selectedVm.referenceIds.length})
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {selectedVm.referenceLabels.map((lbl, idx) => (
                  <span
                    key={idx}
                    className="rounded-md border border-border-soft bg-card px-2 py-1 text-[11px] text-text"
                  >
                    {lbl}
                  </span>
                ))}
              </div>
              {selectedVm.frameAudits.length > 0 ? (
                <div className="mt-3 border-t border-border-soft pt-2.5">
                  <div className="text-[11px] font-medium text-accent">
                    Último envio auditado ao Google Flow ({selectedVm.frameAudits[0]!.referencesSent.length} ingredientes):
                  </div>
                  <div className="mt-1.5 space-y-1">
                    {selectedVm.frameAudits[0]!.referencesSent.map((r, i) => (
                      <div key={i} className="truncate text-[11px] text-muted">
                        <span className="font-mono text-text">{r.alias || 'ingrediente'}</span> —{' '}
                        {r.fileName || fileBasename(r.originalPath)}
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {/* Prompts editáveis */}
            <StudioCollapsible title="Prompts de geração (Imagem e Vídeo)" defaultOpen={false}>
              <div className="space-y-3">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted">
                    Prompt do frame inicial (Google Flow)
                  </label>
                  <textarea
                    rows={4}
                    value={editFlowPrompt}
                    onChange={(e) => setEditFlowPrompt(e.target.value)}
                    className="w-full rounded-lg border border-border-soft bg-input p-2.5 font-mono text-[11px] leading-relaxed text-text focus:border-accent"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted">
                    {selectedVm.videoEngine === 'flow_veo3'
                      ? 'Prompt de movimento B-roll (Veo 3)'
                      : 'Prompt de animação e performance (ComfyUI LTX-2.3)'}
                  </label>
                  <textarea
                    rows={3}
                    value={editVideoPrompt}
                    onChange={(e) => setEditVideoPrompt(e.target.value)}
                    className="w-full rounded-lg border border-border-soft bg-input p-2.5 font-mono text-[11px] leading-relaxed text-text focus:border-accent"
                  />
                </div>
                <div className="flex justify-end">
                  <StudioButton
                    variant="secondary"
                    size="xs"
                    loading={savingPrompts}
                    onClick={() => void handleSavePrompts()}
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Salvar prompts
                  </StudioButton>
                </div>
              </div>
            </StudioCollapsible>

            {/* Critérios QC */}
            {selectedVm.qcCriteria.length > 0 ? (
              <StudioCollapsible title="Critérios de controle de qualidade da cena">
                <ul className="space-y-1.5 text-xs text-muted">
                  {selectedVm.qcCriteria.map((c, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-accent" />
                      <span>{c}</span>
                    </li>
                  ))}
                </ul>
              </StudioCollapsible>
            ) : null}

            {selectedVm.lastFailedJob?.errorMessage ? (
              <div className="flex items-start gap-2 rounded-lg border border-danger/35 bg-danger-subtle/60 p-3 text-xs text-danger">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>Último erro registrado: {selectedVm.lastFailedJob.errorMessage}</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </StudioDrawer>

      <ImageZoomCompareModal
        open={zoomState.open}
        title={zoomState.title}
        primaryPath={zoomState.path}
        onClose={() => setZoomState((prev) => ({ ...prev, open: false }))}
      />
    </div>
  )
}
