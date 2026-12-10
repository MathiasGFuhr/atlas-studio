import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Clapperboard, Pause, Play, Search } from 'lucide-react'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import { STORYBOARD_CATEGORY_META } from '@shared/aiStudio/storyboardEngine'
import { getAtlasApi } from '../../../lib/api'
import { LocalImageThumb } from '../AiStudioMediaPreview'
import {
  StudioButton,
  StudioCardGenerationProgressOverlay,
  StudioEmptyState,
  StudioSegmentedControl,
} from './studioDesign'
import {
  buildSceneViewModels,
  buildStoryboardPlanningViewModel,
  filterSceneViewModels,
  resolveSceneCardProgress,
  resolveSceneFrameStatusUi,
  resolveSceneVideoStatusUi,
  type StoryboardFilterKey,
  type StudioSceneViewModel,
} from './studioDomain'
import { StudioSceneStage } from './StudioSceneStage'
import { StudioScoreSheet, formatScoreTime } from './StudioScoreSheet'
import { SCORE_LANE_LABEL, buildStudioScore, laneForCategory, sceneAtTime, type ScoreSection } from './studioScore'
import { SectionTag, SheetLegend, toneTextClass } from './studioScoreParts'
import { StudioStoryboardPlanningProgress } from './StudioStoryboardPlanningProgress'
import { StudioUnifiedBrollBatchPanel } from './StudioUnifiedBrollBatchPanel'

type StoryboardViewMode = 'grid' | 'list' | 'detailed'

const PAGE_STEP = 24

const FILTER_CHIPS: Array<{ id: StoryboardFilterKey; label: string }> = [
  { id: 'all', label: 'Todas' },
  { id: 'singer', label: 'Voz' },
  { id: 'band', label: 'Banda' },
  { id: 'broll', label: 'B-roll' },
  { id: 'waiting', label: 'Aguardando geração' },
  { id: 'running', label: 'Em execução' },
  { id: 'approved', label: 'Aprovadas' },
  { id: 'rejected', label: 'Rejeitadas' },
  { id: 'error', label: 'Com erro' },
]

const NUMBER_PT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })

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
  const [openSurgicalOnSelect, setOpenSurgicalOnSelect] = useState(false)
  const [hoverSec, setHoverSec] = useState<number | null>(null)
  const [playheadSec, setPlayheadSec] = useState<number | null>(null)
  const topRef = useRef<HTMLDivElement | null>(null)
  const lastOpenedRef = useRef<number | null>(null)

  const [planningBusy, setPlanningBusy] = useState(false)
  const [validatingPrompts, setValidatingPrompts] = useState(false)
  const [frameBatchBusy, setFrameBatchBusy] = useState(false)
  const [sceneBusy, setSceneBusy] = useState<string | null>(null)
  const [savingPrompts, setSavingPrompts] = useState(false)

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

  // ---------- Partitura: a folha navega, a prancha e a cena aberta respondem ----------
  const score = useMemo(() => buildStudioScore(snapshot, sceneVms), [snapshot, sceneVms])
  const sectionByScene = useMemo(
    () => new Map(score.scenes.map((s) => [s.vm.sceneNumber, s.section])),
    [score.scenes],
  )
  const matchIds = useMemo(
    () =>
      filteredScenes.length === sceneVms.length ? null : new Set(filteredScenes.map((vm) => vm.scene.id)),
    [filteredScenes, sceneVms.length],
  )
  /** Cenas visíveis agrupadas pelo trecho da canção em que acontecem. */
  const boardGroups = useMemo(() => {
    const groups: Array<{ section: ScoreSection | null; scenes: StudioSceneViewModel[] }> = []
    for (const vm of paginatedScenes) {
      const section = sectionByScene.get(vm.sceneNumber) ?? null
      const last = groups[groups.length - 1]
      if (last && last.section?.id === section?.id) last.scenes.push(vm)
      else groups.push({ section, scenes: [vm] })
    }
    return groups
  }, [paginatedScenes, sectionByScene])

  const closeScene = useCallback(() => setSelectedSceneNum(null), [])
  const stageOpen = selectedVm != null

  // Abrir leva ao topo da folha; fechar devolve a pessoa à cena em que ela estava.
  useEffect(() => {
    if (stageOpen) {
      topRef.current?.scrollIntoView({ block: 'start' })
      return
    }
    const last = lastOpenedRef.current
    if (last == null) return
    lastOpenedRef.current = null
    const card = topRef.current?.querySelector<HTMLElement>(`[data-testid="storyboard-scene-card-${last}"]`)
    card?.scrollIntoView({ block: 'center' })
    card?.focus({ preventScroll: true })
  }, [stageOpen])
  useEffect(() => {
    if (selectedSceneNum != null) lastOpenedRef.current = selectedSceneNum
  }, [selectedSceneNum])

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

  async function handleSavePrompts(flowPrompt: string, videoPrompt: string) {
    if (!selectedVm) return
    setSavingPrompts(true)
    try {
      const next = await api.aiStudio.updateScenePrompt({
        runId: snapshot.run.id,
        sceneNumber: selectedVm.sceneNumber,
        flowPrompt,
        ...(selectedVm.videoEngine === 'flow_veo3'
          ? { veoPrompt: videoPrompt }
          : { ltxPrompt: videoPrompt }),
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

  async function handleSurgicalEditFrame(
    vm: StudioSceneViewModel,
    instruction: string,
    referenceIds: string[],
  ): Promise<boolean> {
    setSceneBusy(`surgical-${vm.sceneNumber}`)
    try {
      const res = await api.aiStudio.surgicalEditSceneFrame({
        runId: snapshot.run.id,
        sceneNumber: vm.sceneNumber,
        instruction,
        referenceIds: referenceIds.length > 0 ? referenceIds : undefined,
        sourceAssetId: vm.latestFrame?.id,
      })
      onSnapshotChange(res.snapshot)
      onNotify(res.message || `Ajuste cirúrgico concluído em ${vm.sceneId}.`)
      return true
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
      return false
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

  if (sceneVms.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        {planningVm.showTopBanner && !planningVm.replaceEmptyState ? (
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
            icon={<Clapperboard className="h-5 w-5" />}
            title="Storyboard ainda não planejado"
            description="Após aprovar as referências visuais, o Atlas divide a música em cenas vocais, instrumentais e narrativas com cobertura integral e prompts sincronizados."
            action={
              <StudioButton
                variant="primary"
                loading={planningBusy || Boolean(snapshot.storyboardPlanning?.active)}
                onClick={() => void handlePlanStoryboard(false)}
              >
                Planejar Storyboard completo
              </StudioButton>
            }
          />
        )}
      </div>
    )
  }

  const total = sceneVms.length
  const headline =
    framesDone < total
      ? `${framesDone} de ${total} cenas com imagem aprovada`
      : videosDone < total
        ? `Imagens aprovadas. ${videosDone} de ${total} cenas em vídeo`
        : `As ${total} cenas estão em vídeo`
  const distribution = snapshot.storyboardEstimates?.distributionReport ?? null
  const coverage = snapshot.storyboardValidation ?? null

  function describeScene(vm: StudioSceneViewModel) {
    const batchItem = frameBatch?.items?.[String(vm.sceneNumber)] ?? null
    const isBatchActiveScene = frameBatchRunning && frameBatch?.currentSceneNumber === vm.sceneNumber
    return {
      isBatchActiveScene,
      frameUi: resolveSceneFrameStatusUi(vm, batchItem, isBatchActiveScene),
      videoUi: resolveSceneVideoStatusUi(
        vm,
        batchItem,
        frameBatch ? frameBatch.autoChainBrollVideos !== false : true,
      ),
      progress: resolveSceneCardProgress(vm, frameBatch),
    }
  }

  const sceneTime = (vm: StudioSceneViewModel) =>
    `${formatScoreTime(vm.scene.editStartSec)} a ${formatScoreTime(vm.scene.editEndSec)}`

  function renderMedia(
    vm: StudioSceneViewModel,
    progress: ReturnType<typeof resolveSceneCardProgress>,
    width: number,
  ) {
    return (
      <>
        {vm.latestFrame?.localPath ? (
          <LocalImageThumb
            key={`${vm.latestFrame.id}-${vm.latestFrame.sha256}`}
            filePath={vm.latestFrame.localPath}
            alt=""
            thumbWidth={width}
            className="h-full w-full object-cover"
          />
        ) : null}
        {progress ? (
          <StudioCardGenerationProgressOverlay
            testId={`storyboard-card-progress-${vm.sceneNumber}`}
            label={progress.label}
            sublabel={progress.sublabel}
            percent={progress.percent}
            tone={progress.tone}
            hasMediaBehind={Boolean(vm.latestFrame?.localPath)}
            compact
          />
        ) : null}
      </>
    )
  }

  const showMore =
    filteredScenes.length > visibleCount ? (
      <div className="flex items-center gap-3 pt-5">
        <StudioButton variant="secondary" size="sm" onClick={() => setVisibleCount((c) => c + PAGE_STEP)}>
          Mostrar mais cenas
        </StudioButton>
        <StudioButton variant="ghost" size="sm" onClick={() => setVisibleCount(filteredScenes.length)}>
          Mostrar todas as {filteredScenes.length}
        </StudioButton>
      </div>
    ) : null

  return (
    <div ref={topRef} className="flex scroll-mt-[calc(var(--studio-header-h,0px)+12px)] flex-col">
      {planningVm.showTopBanner ? (
        <div className="pb-5">
          <StudioStoryboardPlanningProgress
            vm={planningVm}
            variant="top_banner"
            isReplanning
            onOpenReferences={onOpenReferences}
            onRetryPlan={() => void handlePlanStoryboard(true)}
            retryBusy={planningBusy}
          />
        </div>
      ) : null}

      {!stageOpen ? (
        <header className="flex flex-col gap-4 pb-5 lg:flex-row lg:items-end lg:justify-between">
          <div className="min-w-0">
            <h2 className="font-display text-balance text-[28px] leading-[1.12]">{headline}</h2>
            <p className="mt-2 max-w-[78ch] text-body text-muted">
              {filterCounts.singer} de voz, {filterCounts.band} de banda e {filterCounts.broll} de B-roll, com{' '}
              <span className="tabular-nums">
                {formatScoreTime(plannedDurationSec)} planejados para {formatScoreTime(score.durationSec)} de música
              </span>
              .{' '}
              {coverage ? (
                <span className={coverage.coverageOk ? '' : 'text-caution'}>
                  {coverage.coverageOk ? 'Cobertura integral.' : 'Revisar cobertura.'}{' '}
                </span>
              ) : null}
              {distribution ? (
                <span className={`tabular-nums ${distribution.exactMatch ? '' : 'text-caution'}`}>
                  {distribution.requestedComfyPercent != null
                    ? `Meta ${distribution.requestedComfyPercent}/${distribution.requestedBrollPercent}%, efetivo `
                    : ''}
                  {distribution.effectiveComfyScenes} no ComfyUI ({distribution.effectiveComfyPercent}%) e{' '}
                  {distribution.effectiveBrollScenes} em B-roll ({distribution.effectiveBrollPercent}%).
                </span>
              ) : null}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <StudioButton variant="ghost" size="sm" loading={validatingPrompts} onClick={() => void handleValidatePrompts()}>
              Validar prompts
            </StudioButton>
            <StudioButton
              variant="ghost"
              size="sm"
              disabled={frameBatchRunning || Boolean(snapshot.storyboardPlanning?.active)}
              loading={planningBusy || Boolean(snapshot.storyboardPlanning?.active)}
              onClick={() => void handlePlanStoryboard(true)}
            >
              Replanejar
            </StudioButton>
            {frameBatchRunning || (frameBatchPaused && hasAutoWorkRemaining) ? (
              <StudioButton
                variant="ghost"
                size="sm"
                testId="btn-cancel-frame-batch"
                loading={frameBatchBusy}
                onClick={() => void handleCancelFrameBatch()}
              >
                Cancelar lote
              </StudioButton>
            ) : null}
            {frameBatchRunning ? (
              <StudioButton
                variant="primary"
                size="md"
                testId="btn-pause-frame-batch"
                loading={frameBatchBusy}
                onClick={() => void handlePauseFrameBatch()}
              >
                <Pause className="h-3.5 w-3.5 fill-current" />
                Pausar lote
              </StudioButton>
            ) : frameBatchPaused && hasAutoWorkRemaining ? (
              <StudioButton
                variant="primary"
                size="md"
                testId="btn-resume-frame-batch"
                loading={frameBatchBusy}
                onClick={() => void handleResumeFrameBatch()}
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                Retomar geração automática
              </StudioButton>
            ) : hasAutoWorkRemaining ? (
              <StudioButton
                variant="primary"
                size="md"
                testId="btn-generate-all-frames"
                loading={frameBatchBusy}
                onClick={() => void handleStartAllFramesBatch()}
              >
                Gerar todos os frames automaticamente
              </StudioButton>
            ) : null}
          </div>
        </header>
      ) : null}

      {/* A folha é a navegação: clicar numa cena abre; o filtro recua o que não interessa */}
      <section aria-label="Cenas no tempo da música" className="relative z-[1]">
        <StudioScoreSheet
          compact
          score={score}
          peaks={null}
          waveStatus="idle"
          selectedId={selectedVm?.scene.id ?? null}
          playheadSec={playheadSec}
          hoverSec={hoverSec}
          matchIds={matchIds}
          onHover={setHoverSec}
          onSelect={(sceneId) => {
            const scene = score.scenes.find((s) => s.id === sceneId)
            if (scene) setSelectedSceneNum(scene.vm.sceneNumber)
          }}
          onSeek={(t) => {
            const scene = sceneAtTime(score, t)
            if (scene) setSelectedSceneNum(scene.vm.sceneNumber)
          }}
        />
        {!stageOpen ? <SheetLegend score={score} /> : null}
      </section>

      {selectedVm ? (
        <StudioSceneStage
          key={selectedVm.sceneNumber}
          snapshot={snapshot}
          vm={selectedVm}
          section={sectionByScene.get(selectedVm.sceneNumber) ?? null}
          position={selectedIndex}
          total={filteredScenes.length}
          busyKey={sceneBusy}
          savingPrompts={savingPrompts}
          defaultSurgicalEditOpen={openSurgicalOnSelect}
          onClose={() => {
            setOpenSurgicalOnSelect(false)
            closeScene()
          }}
          onPrev={
            selectedIndex > 0
              ? () => {
                  setOpenSurgicalOnSelect(false)
                  setSelectedSceneNum(filteredScenes[selectedIndex - 1]!.sceneNumber)
                }
              : undefined
          }
          onNext={
            selectedIndex >= 0 && selectedIndex < filteredScenes.length - 1
              ? () => {
                  setOpenSurgicalOnSelect(false)
                  setSelectedSceneNum(filteredScenes[selectedIndex + 1]!.sceneNumber)
                }
              : undefined
          }
          onPlayhead={setPlayheadSec}
          onGenerateFrame={(model) => void handleGenerateFrame(selectedVm, false, model)}
          onSurgicalEditFrame={(instruction, refIds) =>
            handleSurgicalEditFrame(selectedVm, instruction, refIds)
          }
          onGenerateVideo={(model) => void handleGenerateVideo(selectedVm, model)}
          onReview={(assetId, decision) => void handleReviewAsset(assetId, decision)}
          onImportFrame={() => void handleImportManualAsset(selectedVm, 'frame_image')}
          onSavePrompts={(flow, video) => void handleSavePrompts(flow, video)}
        />
      ) : (
        <>
          <div className="pt-6">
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
              summary
            />
          </div>

          {/* Filtros em texto, busca e modo de leitura */}
          <div className="sticky top-[var(--studio-header-h,0px)] z-[15] mt-8 flex flex-wrap items-center gap-x-5 gap-y-2 bg-bg py-3">
            <div role="group" aria-label="Filtrar cenas" className="flex flex-wrap items-center gap-2">
              {FILTER_CHIPS.filter((chip) => filterCounts[chip.id] > 0 || filter === chip.id).map((chip) => {
                const active = filter === chip.id
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFilter(chip.id)}
                    className={`h-8 rounded-full px-3.5 text-[13px] font-semibold transition-colors ${
                      active ? 'bg-text text-tinta' : 'bg-elevated text-text hover:bg-hover'
                    }`}
                  >
                    {chip.label} <span className="tabular-nums opacity-65">{filterCounts[chip.id]}</span>
                  </button>
                )
              })}
            </div>
            <div className="ml-auto flex items-center gap-3">
              <div className="relative w-48">
                <Search
                  aria-hidden
                  className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-2"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  aria-label="Buscar cena"
                  placeholder="Código ou verso"
                  className="h-8 w-full rounded-lg border border-border bg-input pl-8 pr-2 text-body-sm text-text placeholder:text-muted-2 focus:border-accent"
                />
              </div>
              <StudioSegmentedControl
                size="xs"
                value={viewMode}
                onChange={setViewMode}
                options={[
                  { value: 'grid', label: 'Prancha' },
                  { value: 'list', label: 'Lista' },
                  { value: 'detailed', label: 'Detalhada' },
                ]}
              />
            </div>
          </div>

          {filteredScenes.length === 0 ? (
            <div className="flex items-center gap-4 py-10 text-body text-muted">
              Nenhuma cena corresponde a este filtro.
              <StudioButton
                variant="secondary"
                size="sm"
                onClick={() => {
                  setFilter('all')
                  setSearchQuery('')
                }}
              >
                Ver todas as cenas
              </StudioButton>
            </div>
          ) : null}

          {/* PRANCHA: a prova de contato do filme, um trecho da canção por faixa */}
          {viewMode === 'grid' && filteredScenes.length > 0 ? (
            <div className="pb-4">
              {boardGroups.map((group, groupIndex) => (
                <section
                  key={`${group.section?.id ?? 'sem-trecho'}-${groupIndex}`}
                  aria-label={group.section?.label ?? 'Cenas'}
                  className="grid gap-x-6 gap-y-3 py-5 lg:grid-cols-[7rem_minmax(0,1fr)]"
                >
                  <div className="self-start lg:sticky lg:top-[calc(var(--studio-header-h,0px)+64px)]">
                    {group.section ? (
                      <>
                        <SectionTag section={group.section} />
                        <p className="mt-1 text-xs tabular-nums text-muted">
                          {formatScoreTime(group.section.startSec)} a {formatScoreTime(group.section.endSec)}
                        </p>
                      </>
                    ) : (
                      <p className="text-body-sm text-muted">Sem trecho</p>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3 min-[1800px]:grid-cols-4">
                    {group.scenes.map((vm) => {
                      const { frameUi, videoUi, progress, isBatchActiveScene } = describeScene(vm)
                      const isBroll = vm.category === 'NARRATIVE_BROLL'
                      const videoText = (isBroll && videoUi?.bannerText) || videoUi?.label
                      // O encadeamento do B-roll às vezes já começa pela situação do frame.
                      const videoSaysFrame =
                        videoUi?.tone === 'success' || Boolean(videoText?.startsWith(frameUi.label))
                      return (
                        <button
                          key={vm.scene.id}
                          type="button"
                          data-testid={`storyboard-scene-card-${vm.sceneNumber}`}
                          onClick={() => setSelectedSceneNum(vm.sceneNumber)}
                          className="group flex min-w-0 flex-col self-start text-left"
                        >
                          <span
                            className={`relative isolate block aspect-video w-full overflow-hidden rounded-xl outline-offset-2 transition-transform duration-200 ease-out-quint group-hover:-translate-y-1 group-hover:outline-2 group-hover:outline-text/70 ${
                              vm.latestFrame?.localPath || progress ? 'bg-night' : 'border border-border-strong'
                            } ${isBatchActiveScene ? 'outline-2 outline-text' : ''}`}
                          >
                            {renderMedia(vm, progress, 720)}
                          </span>
                          <span className="flex items-baseline justify-between gap-2 pt-2 text-body-sm">
                            <span>
                              <strong className="font-semibold">{vm.sceneId}</strong>{' '}
                              <span
                                className="text-muted"
                                title={vm.videoEngine === 'flow_veo3' ? 'Veo 3 (Google Flow)' : 'LTX-2.3 (ComfyUI)'}
                              >
                                {SCORE_LANE_LABEL[laneForCategory(vm.category)]}
                              </span>
                            </span>
                            <span className="tabular-nums text-muted">
                              {formatScoreTime(vm.scene.editStartSec)}, {NUMBER_PT.format(vm.editDurationSec)} s
                            </span>
                          </span>
                          <span className="line-clamp-2 whitespace-pre-line text-body-sm leading-snug">{vm.lyricExcerpt || vm.framing}</span>
                          <span className="mt-1 block text-xs leading-snug">
                            {videoSaysFrame ? null : (
                              <span title={frameUi.diagnostic ?? undefined} className={toneTextClass(frameUi.tone)}>
                                {frameUi.label}
                              </span>
                            )}
                            {videoUi && videoText ? (
                              <>
                                {videoSaysFrame ? '' : '. '}
                                <span
                                  data-testid={isBroll ? `broll-chain-banner-${vm.sceneNumber}` : undefined}
                                  title={videoUi.diagnostic || videoText}
                                  className={toneTextClass(videoUi.tone)}
                                >
                                  {videoText}
                                </span>
                              </>
                            ) : null}
                          </span>
                        </button>
                      )
                    })}
                  </div>
                </section>
              ))}
              {showMore}
            </div>
          ) : null}

          {/* LISTA */}
          {viewMode === 'list' && filteredScenes.length > 0 ? (
            <div className="overflow-x-auto pb-4">
              <table className="w-full min-w-[860px] border-collapse text-left text-body-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-2 [&>th]:py-2 [&>th]:pr-4 [&>th]:font-normal">
                    <th>Cena</th>
                    <th>Trecho</th>
                    <th>Tempo</th>
                    <th>Verso e plano</th>
                    <th>Motor</th>
                    <th>Frame</th>
                    <th>Vídeo</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedScenes.map((vm) => {
                    const { frameUi, videoUi } = describeScene(vm)
                    const video = videoUi ?? assetStatusMeta(vm.videoStatus)
                    const section = sectionByScene.get(vm.sceneNumber) ?? null
                    return (
                      <tr
                        key={vm.scene.id}
                        onClick={() => setSelectedSceneNum(vm.sceneNumber)}
                        className="cursor-pointer border-b border-border hover:bg-elevated [&>td]:py-1.5 [&>td]:pr-4"
                      >
                        <td>
                          <button
                            type="button"
                            data-testid={`storyboard-scene-card-${vm.sceneNumber}`}
                            className="flex items-center gap-3 text-left"
                          >
                            <span
                              className={`block h-10 w-[71px] shrink-0 overflow-hidden ${
                                vm.latestFrame?.localPath ? 'bg-night' : 'border border-border-strong'
                              }`}
                            >
                              {renderMedia(vm, null, 160)}
                            </span>
                            <span>
                              <strong className="block font-semibold">{vm.sceneId}</strong>
                              <span className="text-xs text-muted">{SCORE_LANE_LABEL[laneForCategory(vm.category)]}</span>
                            </span>
                          </button>
                        </td>
                        <td className="max-w-[8rem]">
                          {section ? (
                            <SectionTag section={section} />
                          ) : (
                            <span className="text-muted">{vm.musicalSection}</span>
                          )}
                        </td>
                        <td className="whitespace-nowrap tabular-nums text-muted">
                          {sceneTime(vm)}
                          <span className="block text-xs">{NUMBER_PT.format(vm.editDurationSec)} s</span>
                        </td>
                        <td className="max-w-xs">
                          <span className="block truncate">{vm.lyricExcerpt.trim().replace(/\s*\n\s*/g, ' / ') || vm.musicalSection}</span>
                          <span className="block truncate text-xs text-muted">
                            {vm.framing}, {vm.focalLength}
                          </span>
                        </td>
                        <td className="whitespace-nowrap text-muted">
                          {vm.videoEngine === 'flow_veo3' ? 'Veo 3' : 'LTX-2.3'}
                        </td>
                        <td className={toneTextClass(frameUi.tone)}>{frameUi.label}</td>
                        <td className={toneTextClass(video.tone)}>{video.label}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
              {showMore}
            </div>
          ) : null}

          {/* DETALHADA */}
          {viewMode === 'detailed' && filteredScenes.length > 0 ? (
            <div className="pb-4">
              {paginatedScenes.map((vm) => {
                const { frameUi, videoUi, progress } = describeScene(vm)
                const video = videoUi ?? assetStatusMeta(vm.videoStatus)
                const section = sectionByScene.get(vm.sceneNumber) ?? null
                return (
                  <article
                    key={vm.scene.id}
                    className="grid gap-x-6 gap-y-3 border-b border-border py-5 md:grid-cols-[minmax(0,4fr)_minmax(0,8fr)]"
                  >
                    <button
                      type="button"
                      data-testid={`storyboard-scene-card-${vm.sceneNumber}`}
                      aria-label={`Abrir a cena ${vm.sceneId}`}
                      onClick={() => setSelectedSceneNum(vm.sceneNumber)}
                      className={`relative block aspect-video self-start overflow-hidden ${
                        vm.latestFrame?.localPath || progress ? 'bg-night' : 'border border-border-strong'
                      }`}
                    >
                      {renderMedia(vm, progress, 640)}
                    </button>
                    <div className="flex min-w-0 flex-col">
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-sm text-muted">
                        <strong className="text-body-lg font-semibold text-text">{vm.sceneId}</strong>
                        {section ? <SectionTag section={section} /> : null}
                        <span>{SCORE_LANE_LABEL[laneForCategory(vm.category)]}</span>
                        <span className="tabular-nums">
                          {sceneTime(vm)}, {NUMBER_PT.format(vm.editDurationSec)} s
                        </span>
                      </div>
                      <p className="mt-2 max-w-[60ch] whitespace-pre-line text-body-lg">
                        {vm.lyricExcerpt || vm.editorialJustification || vm.musicalSection}
                      </p>
                      <p className="mt-1 text-body-sm">
                        <span className={toneTextClass(frameUi.tone)}>{frameUi.label}</span>
                        <span className="text-muted">{videoUi ? '. ' : '. Vídeo: '}</span>
                        <span className={toneTextClass(video.tone)}>{video.label}</span>
                      </p>
                      <dl className="mt-3 grid grid-cols-2 gap-x-5 gap-y-2 text-body-sm xl:grid-cols-4">
                        {(
                          [
                            ['Plano', vm.framing],
                            ['Lente', `${vm.focalLength}, ${vm.cameraAngle}`],
                            ['Câmera', vm.cameraMotion],
                            ['Referências', `${vm.referenceIds.length} vinculadas`],
                          ] as const
                        ).map(([term, value]) => (
                          <div key={term} className="min-w-0">
                            <dt className="text-xs text-muted-2">{term}</dt>
                            <dd className="leading-snug">{value}</dd>
                          </div>
                        ))}
                      </dl>
                      <div className="mt-auto flex flex-wrap items-center gap-2 pt-3">
                        <StudioButton variant="secondary" size="xs" onClick={() => setSelectedSceneNum(vm.sceneNumber)}>
                          Abrir cena
                        </StudioButton>
                        <StudioButton
                          variant="ghost"
                          size="xs"
                          loading={sceneBusy === `frame-${vm.sceneNumber}`}
                          onClick={() => void handleGenerateFrame(vm)}
                        >
                          {vm.latestFrame ? 'Regenerar frame' : 'Gerar frame'}
                        </StudioButton>
                        {vm.latestFrame ? (
                          <StudioButton
                            variant="ghost"
                            size="xs"
                            onClick={() => {
                              setOpenSurgicalOnSelect(true)
                              setSelectedSceneNum(vm.sceneNumber)
                            }}
                          >
                            Ajuste cirúrgico
                          </StudioButton>
                        ) : null}
                        <span className="ml-auto text-xs text-muted">
                          {STORYBOARD_CATEGORY_META[vm.category].engineLabel}
                        </span>
                      </div>
                    </div>
                  </article>
                )
              })}
              {showMore}
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}
