import { useMemo, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import type {
  AiStudioIpcProvidersHealth,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import { getAtlasApi } from '../../../lib/api'
import { LocalImageThumb } from '../AiStudioMediaPreview'
import {
  StudioButton,
  StudioCardGenerationProgressOverlay,
  StudioCollapsible,
  StudioSegmentedControl,
} from './studioDesign'
import {
  buildSceneViewModels,
  computeComfyMediaCounters,
  formatDurationHuman,
  formatLtxPresetFullLabel,
  formatLtxPresetShortLabel,
  describeComfyConcurrency,
  isComfyGenerationBusy,
  isJobActiveStatus,
  requiresManualBillingConfirmation,
  resolveSceneCardProgress,
  resolveSceneFrameStatusUi,
  resolveSceneVideoStatusUi,
  translateJobStatus,
  translateJobToolName,
  translateLiveActivity,
  type StudioModuleId,
  type StudioSceneViewModel,
} from './studioDomain'
import { resolveProductionLtxPreset, type LtxOperationalPresetId } from '@shared/aiStudio/ltxVersionCatalog'
import { LaneStrip, SectionRuler, type LaneSceneState } from './StudioLaneStrip'
import { StudioResourceMonitor } from './StudioResourceMonitor'
import { StudioUnifiedBrollBatchPanel } from './StudioUnifiedBrollBatchPanel'
import { RunpodGpuSelectionPanel } from '../../settings/RunpodGpuSelectionPanel'
import { formatScoreTime } from './StudioScoreSheet'
import { buildStudioScore } from './studioScore'
import { AmbientLight, ProgressRail, toneTextClass } from './studioScoreParts'
import { StudioManualFlowComfyPanel } from './StudioManualFlowComfyPanel'
import { StudioComfyTargetPicker } from './StudioComfyTargetPicker'
import { isManualFlowMode } from '@shared/aiStudio/manualFlowMode'

const NUMBER_PT = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })
const LANE_ROW =
  'grid grid-cols-[minmax(0,17rem)_minmax(0,1fr)_3.5rem_11rem] items-center gap-x-5 2xl:grid-cols-[minmax(0,24rem)_minmax(0,1fr)_3.5rem_12rem]'

export function StudioMediaProductionModule({
  snapshot,
  providersHealth,
  onSnapshotChange,
  onNotify,
  onNavigateModule,
  onRefreshProviders,
  refreshingProviders = false,
}: {
  snapshot: AiStudioIpcWorkspaceSnapshot
  providersHealth: AiStudioIpcProvidersHealth | null
  onSnapshotChange: (next: AiStudioIpcWorkspaceSnapshot) => void
  onNotify: (msg: string, tone?: 'ok' | 'error') => void
  onNavigateModule: (moduleId: StudioModuleId) => void
  onRefreshProviders: () => void
  refreshingProviders?: boolean
}) {
  const api = getAtlasApi()

  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [allowTempPod, setAllowTempPod] = useState(true)
  const [useNetworkVolume, setUseNetworkVolume] = useState(
    Boolean(snapshot.run.productionConfig?.useNetworkVolume),
  )
  const [downloadQuality, setDownloadQuality] = useState<'original' | '1080p' | '4k'>('original')
  const [mediaCardsScope, setMediaCardsScope] = useState<'active' | 'all'>('active')

  const activeLtxPreset: LtxOperationalPresetId = resolveProductionLtxPreset(snapshot.run.lipsyncWorkflowPreset)
  const activeLtxShortLabel = formatLtxPresetShortLabel(activeLtxPreset)

  async function handleChangeLtxPreset(nextPreset: LtxOperationalPresetId) {
    if (nextPreset === activeLtxPreset) return
    setBusyAction('ltx-preset')
    try {
      const next = await api.aiStudio.updateRunSettings({
        runId: snapshot.run.id,
        lipsyncWorkflowPreset: nextPreset,
      })
      onSnapshotChange(next)
      onNotify(
        `Preset atualizado para ${formatLtxPresetFullLabel(nextPreset)}. Válido para futuras gerações e regenerações; mídias anteriores preservadas.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  const sceneVms = useMemo(() => buildSceneViewModels(snapshot), [snapshot])
  const live = useMemo(() => translateLiveActivity(snapshot), [snapshot])

  const vocalScenes = useMemo(
    () => sceneVms.filter((s) => s.category === 'VOCAL_PERFORMANCE'),
    [sceneVms],
  )
  const bandScenes = useMemo(
    () => sceneVms.filter((s) => s.category === 'INSTRUMENTAL_PERFORMANCE'),
    [sceneVms],
  )
  const brollScenes = useMemo(
    () => sceneVms.filter((s) => s.category === 'NARRATIVE_BROLL'),
    [sceneVms],
  )

  const pendingFrames = useMemo(
    () => sceneVms.filter((s) => s.frameStatus !== 'approved'),
    [sceneVms],
  )
  const framesReadyCount = sceneVms.length - pendingFrames.length
  const frameBatch = snapshot.sceneFrameBatch ?? null
  const frameBatchRunning = frameBatch?.status === 'running'
  const frameBatchPaused =
    frameBatch?.status === 'paused' || frameBatch?.status === 'waiting_human_approval'

  const eligibleVocalForLtx = useMemo(
    () => vocalScenes.filter((s) => s.videoStatus !== 'approved' && s.frameEligibility.allowed),
    [vocalScenes],
  )
  const vocalDoneCount = vocalScenes.filter((s) => s.videoStatus === 'approved').length

  const eligibleBandForLtx = useMemo(
    () => bandScenes.filter((s) => s.videoStatus !== 'approved' && s.frameEligibility.allowed),
    [bandScenes],
  )
  const bandDoneCount = bandScenes.filter((s) => s.videoStatus === 'approved').length

  const pendingBrolls = useMemo(
    () => brollScenes.filter((s) => s.videoStatus !== 'approved'),
    [brollScenes],
  )
  const brollDoneCount = brollScenes.length - pendingBrolls.length

  const qcRejectedScenes = sceneVms.filter(
    (s) => s.frameStatus === 'rejected' || s.videoStatus === 'rejected',
  )
  const qcCleanCount =
    sceneVms.filter((s) => s.frameStatus === 'approved').length +
    sceneVms.filter((s) => s.videoStatus === 'approved').length
  const qcTotalProduced =
    sceneVms.filter((s) => Boolean(s.latestFrame)).length +
    sceneVms.filter((s) => Boolean(s.latestVideo)).length

  const uncertainEntries = useMemo(
    () => snapshot.costLedger.filter(requiresManualBillingConfirmation),
    [snapshot.costLedger],
  )

  const activeJobs = snapshot.asyncJobs.filter((j) => isJobActiveStatus(j.status))
  const failedJobs = snapshot.asyncJobs.filter((j) => j.status === 'failed')
  const isPaused = snapshot.run.productionState === 'paused'
  const comfyBatch = snapshot.comfySceneBatch ?? null
  const comfyBatchRunning =
    comfyBatch?.status === 'running' || comfyBatch?.status === 'queued'
  // Só trava os botões de gerar quando a geração está de fato andando (lote vivo), nunca por um lote travado.
  const generationBusy = isComfyGenerationBusy(snapshot)
  const comfyCounters = useMemo(
    () => computeComfyMediaCounters(sceneVms, comfyBatch),
    [sceneVms, comfyBatch],
  )

  const mediaCardsWithProgress = useMemo(
    () =>
      sceneVms.map((vm) => ({
        vm,
        progress: resolveSceneCardProgress(vm, frameBatch, comfyBatch),
        batchItem: frameBatch?.items?.[String(vm.sceneNumber)] ?? null,
        comfyItem: comfyBatch?.items?.[String(vm.sceneNumber)] ?? null,
      })),
    [sceneVms, frameBatch, comfyBatch],
  )
  const activeMediaCards = useMemo(
    () =>
      mediaCardsWithProgress.filter(
        (entry) =>
          entry.progress !== null ||
          entry.comfyItem?.state === 'failed' ||
          entry.comfyItem?.state === 'paused',
      ),
    [mediaCardsWithProgress],
  )
  const visibleMediaCards =
    mediaCardsScope === 'active' && activeMediaCards.length > 0
      ? activeMediaCards
      : mediaCardsWithProgress.slice(0, 24)

  async function handlePauseOrResume() {
    setBusyAction('pause-resume')
    try {
      const next = isPaused
        ? await api.aiStudio.resumeRun(snapshot.run.id)
        : await api.aiStudio.pauseRun(snapshot.run.id)
      onSnapshotChange(next)
      onNotify(isPaused ? 'Produção retomada.' : 'Produção pausada.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleCancelQueue() {
    setBusyAction('cancel-queue')
    try {
      const res = await api.aiStudio.cancelPendingJobs(snapshot.run.id)
      onSnapshotChange(res.snapshot)
      onNotify(`${res.cancelledCount} tarefa(s) pendente(s) cancelada(s).`)
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleStartUnifiedFrameBatch(scope: 'all_scenes' | 'broll_only' = 'all_scenes') {
    setBusyAction(scope === 'broll_only' ? 'brolls' : 'frames-batch')
    try {
      const next = await api.aiStudio.startSceneFrameBatch({
        runId: snapshot.run.id,
        approvalMode: 'autonomous',
        scope,
        autoChainBrollVideos: true,
        brollDownloadQuality: downloadQuality,
      })
      onSnapshotChange(next)
      onNotify(
        scope === 'broll_only'
          ? 'Automação completa B-roll iniciada: Frame → QC → Vídeo Veo automático.'
          : 'Lote automático iniciado: frames com QC + vídeos B-roll automáticos (motor único compartilhado com o Storyboard).',
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  async function handlePauseUnifiedFrameBatch() {
    setBusyAction('frames-pause')
    try {
      const next = await api.aiStudio.pauseSceneFrameBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Lote de frames pausado.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleResumeUnifiedFrameBatch() {
    setBusyAction('frames-resume')
    try {
      const next = await api.aiStudio.resumeSceneFrameBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Lote de frames retomado sem duplicar cenas já aprovadas.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleCancelUnifiedFrameBatch() {
    setBusyAction('frames-cancel')
    try {
      const next = await api.aiStudio.cancelSceneFrameBatch(snapshot.run.id)
      onSnapshotChange(next)
      onNotify('Lote de frames cancelado.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleEnqueueLtxBatch(
    label: string,
    targets: typeof eligibleVocalForLtx,
  ) {
    if (targets.length === 0) return
    setBusyAction(`ltx-${label}`)
    try {
      const res = await api.aiStudio.enqueueLipsyncBatch({
        runId: snapshot.run.id,
        sceneNumbers: targets.map((t) => t.sceneNumber),
        workflowPreset: activeLtxPreset,
        allowTemporaryPodCreation: allowTempPod,
        terminateTemporaryPodOnFinish: allowTempPod,
        useNetworkVolume,
      })
      const freshSnap = await api.aiStudio.getWorkspace(snapshot.run.id).catch(() => null)
      if (freshSnap) onSnapshotChange(freshSnap)
      onNotify(
        res.sceneCount === 0
          ? `Todas as cenas selecionadas (${label}) já possuem vídeo final salvo no Atlas.`
          : `Lote ComfyUI ${activeLtxShortLabel} iniciado para ${res.sceneCount} cena(s) (${label}) ${describeComfyConcurrency(res.maxConcurrency)}.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  /**
   * "Gerar todas as performances": prepara as cenas pendentes (frames + áudios) e inicia
   * diretamente UMA sessão LTX-2.3 para todas as cenas prontas sem exigir confirmação de orçamento.
   */
  async function handleGenerateAllPerformances() {
    setBusyAction('ltx-all')
    try {
      const plan = await api.aiStudio.preparePerformanceBatch(snapshot.run.id)
      if (plan.ready.length === 0) {
        onNotify(
          plan.blocked.length > 0
            ? `Nenhuma performance pronta. Bloqueadas: ${plan.blocked.map((b) => `${b.sceneId} (${b.reason})`).join('; ')}`
            : 'Todas as performances já têm vídeo aprovado.',
          plan.blocked.length > 0 ? 'error' : undefined,
        )
        return
      }
      const res = await api.aiStudio.enqueueAllPerformances({
        runId: snapshot.run.id,
        confirmPaidGpuCost: true,
        useNetworkVolume,
      })
      const freshSnap = await api.aiStudio.getWorkspace(snapshot.run.id).catch(() => null)
      if (freshSnap) onSnapshotChange(freshSnap)
      onNotify(
        `Lote ${activeLtxShortLabel} iniciado: ${res.queued.sceneCount} performance(s) ${describeComfyConcurrency(res.queued.maxConcurrency)} e QC audiovisual.`,
      )
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  async function handleEnqueueBrolls() {
    await handleStartUnifiedFrameBatch('broll_only')
  }

  async function handleReconcile(
    requestId: string,
    outcome: 'completed_and_billed' | 'never_received_by_provider',
  ) {
    setBusyAction(`reconcile-${requestId}`)
    try {
      const next = await api.aiStudio.reconcileExternalJob({
        runId: snapshot.run.id,
        targetRequestId: requestId,
        providerOutcome: outcome,
        reconciliationNote: 'Reconciliado manualmente pela Central de Produção.',
      })
      onSnapshotChange(next)
      onNotify('Operação reconciliada com sucesso.')
    } catch (err) {
      onNotify(err instanceof Error ? err.message : String(err), 'error')
    } finally {
      setBusyAction(null)
    }
  }

  // ---------- As filas no tempo da música ----------
  const score = useMemo(() => buildStudioScore(snapshot, sceneVms), [snapshot, sceneVms])
  const { frameLane, vocalLane, bandLane, brollLane, qcLane } = useMemo(() => {
    const jobByScene = new Map(mediaCardsWithProgress.map((c) => [c.vm.sceneNumber, c.progress]))
    const build = (vms: StudioSceneViewModel[], read: (vm: StudioSceneViewModel) => LaneSceneState) =>
      new Map(vms.map((vm) => [vm.scene.id, read(vm)]))
    const running = (vm: StudioSceneViewModel, kind: 'image' | 'video'): LaneSceneState | null => {
      const job = jobByScene.get(vm.sceneNumber)
      return job?.active && job.mediaKind === kind ? { state: 'gerando', percent: job.percent } : null
    }
    const isProblem = (status: StudioSceneViewModel['frameStatus']) => status === 'rejected' || status === 'error'
    const readFrame = (vm: StudioSceneViewModel): LaneSceneState =>
      running(vm, 'image') ?? {
        state:
          vm.frameStatus === 'approved'
            ? 'pronta'
            : isProblem(vm.frameStatus)
              ? 'atencao'
              : vm.latestFrame
                ? 'frame'
                : 'planejada',
      }
    const readVideo = (vm: StudioSceneViewModel): LaneSceneState =>
      running(vm, 'video') ?? {
        state:
          vm.videoStatus === 'approved'
            ? 'pronta'
            : isProblem(vm.videoStatus)
              ? 'atencao'
              : vm.frameEligibility.allowed
                ? 'frame'
                : 'planejada',
      }
    const readQc = (vm: StudioSceneViewModel): LaneSceneState => ({
      state:
        vm.frameStatus === 'rejected' || vm.videoStatus === 'rejected'
          ? 'atencao'
          : vm.videoStatus === 'approved'
            ? 'pronta'
            : vm.latestFrame
              ? 'frame'
              : 'planejada',
    })
    return {
      frameLane: build(sceneVms, readFrame),
      vocalLane: build(vocalScenes, readVideo),
      bandLane: build(bandScenes, readVideo),
      brollLane: build(brollScenes, readVideo),
      qcLane: build(sceneVms, readQc),
    }
  }, [mediaCardsWithProgress, sceneVms, vocalScenes, bandScenes, brollScenes])

  const hasScenes = sceneVms.length > 0
  const lanes = [
    {
      id: 'flow_frames',
      title: 'Frames iniciais',
      provider: 'Google Flow',
      scenes: frameLane,
      done: frameBatch ? frameBatch.approvedCount : framesReadyCount,
      total: frameBatch ? frameBatch.totalTargets : sceneVms.length,
      running: frameBatchRunning || snapshot.queueStatus.flow_image.running,
      queued: frameBatchRunning ? frameBatch.pendingCount : snapshot.queueStatus.flow_image.queued,
      nextLabel: frameBatchRunning
        ? `Atual: ${frameBatch?.currentSceneId ?? '—'}${frameBatch?.nextSceneId ? ` · Próxima: ${frameBatch.nextSceneId}` : ''}`
        : pendingFrames[0]
          ? `Próxima pendente: ${pendingFrames[0].sceneId} (${pendingFrames.length} restantes)`
          : hasScenes
            ? 'Todos os frames aprovados'
            : 'Sem cenas planejadas',
      errorsCount: frameBatch
        ? frameBatch.rejectedCount
        : failedJobs.filter(
            (j) => j.toolName.includes('frame') || j.toolName === 'flow_generate_image',
          ).length,
      action: (
        <StudioButton variant="ghost" size="xs" onClick={() => onNavigateModule('storyboard')}>
          Ver frames
        </StudioButton>
      ),
    },
    {
      id: 'comfy_vocal',
      title: 'Performance vocal',
      provider: activeLtxShortLabel,
      scenes: vocalLane,
      done: vocalDoneCount,
      total: vocalScenes.length,
      running: snapshot.queueStatus.comfy_lipsync.running || comfyBatchRunning,
      queued: Math.max(snapshot.queueStatus.comfy_lipsync.queued, comfyCounters.queuedCount),
      nextLabel:
        comfyBatchRunning
          ? `Em andamento: ${comfyCounters.inProgressCount} (máx. ${comfyCounters.maxConcurrency} gerando) · Na fila: ${comfyCounters.queuedCount}`
          : eligibleVocalForLtx.length > 0
            ? `${eligibleVocalForLtx.length} cena(s) com frame aprovado prontas`
            : vocalDoneCount === vocalScenes.length && vocalScenes.length > 0
              ? 'Todas as performances vocais renderizadas'
              : vocalScenes.length === 0
                ? 'Sem cenas vocais planejadas'
                : 'Aguardando aprovação dos frames vocais',
      errorsCount:
        comfyCounters.failedCount +
        failedJobs.filter((j) => j.toolName.includes('lipsync') || j.toolName.includes('comfy'))
          .length,
      action:
        eligibleVocalForLtx.length > 0 ? (
          <StudioButton
            variant="secondary"
            size="xs"
            loading={busyAction === 'ltx-vocal'}
            onClick={() => void handleEnqueueLtxBatch('vocal', eligibleVocalForLtx)}
          >
            Gerar lote vocal ({eligibleVocalForLtx.length})
          </StudioButton>
        ) : (
          <StudioButton variant="ghost" size="xs" onClick={() => onNavigateModule('storyboard')}>
            Ver cenas vocais
          </StudioButton>
        ),
    },
    {
      id: 'comfy_band',
      title: 'Performance da banda',
      provider: activeLtxShortLabel,
      scenes: bandLane,
      done: bandDoneCount,
      total: bandScenes.length,
      running: snapshot.queueStatus.comfy_lipsync.running || comfyBatchRunning,
      queued: 0,
      nextLabel:
        comfyBatchRunning && bandScenes.length > 0
          ? `Fila ComfyUI ativa (máx. ${comfyCounters.maxConcurrency} simultâneas)`
          : eligibleBandForLtx.length > 0
            ? `${eligibleBandForLtx.length} cena(s) da banda prontas para GPU`
            : bandScenes.length === 0
              ? 'Sem cenas instrumentais exclusivas'
              : bandDoneCount === bandScenes.length
                ? 'Todas as cenas da banda renderizadas'
                : 'Aguardando aprovação dos frames instrumentais',
      errorsCount: 0,
      action:
        eligibleBandForLtx.length > 0 ? (
          <StudioButton
            variant="secondary"
            size="xs"
            loading={busyAction === 'ltx-banda'}
            onClick={() => void handleEnqueueLtxBatch('banda', eligibleBandForLtx)}
          >
            Gerar lote da banda ({eligibleBandForLtx.length})
          </StudioButton>
        ) : (
          <StudioButton variant="ghost" size="xs" onClick={() => onNavigateModule('storyboard')}>
            Ver cenas da banda
          </StudioButton>
        ),
    },
    {
      id: 'flow_veo',
      title: 'B-roll narrativo',
      provider: 'Google Flow Veo',
      scenes: brollLane,
      done: brollDoneCount,
      total: brollScenes.length,
      running:
        snapshot.queueStatus.flow_video.running ||
        (frameBatchRunning && frameBatch?.currentPhase === 'generating_broll_video'),
      queued:
        snapshot.queueStatus.flow_video.queued +
        (frameBatchRunning ? (frameBatch?.brollTotalScenes ?? 0) - (frameBatch?.brollVideosCompletedCount ?? 0) : 0),
      nextLabel:
        frameBatchRunning && frameBatch?.currentPhase === 'generating_broll_video'
          ? `Gerando vídeo B-roll ${frameBatch.currentSceneId ?? ''} no Veo...`
          : pendingBrolls[0]
            ? `${pendingBrolls.length} pendente(s) em ${downloadQuality === 'original' ? '720p' : downloadQuality.toUpperCase()}`
            : brollScenes.length === 0
              ? 'Sem cenas B-roll planejadas'
              : 'Todos os vídeos B-roll concluídos',
      errorsCount:
        (frameBatch?.brollVideosErrorCount ?? 0) +
        (frameBatch?.brollVideosPausedCount ?? 0) +
        failedJobs.filter((j) => j.toolName.includes('video') || j.toolName.includes('broll')).length,
      action: frameBatchRunning ? (
        <span className="text-xs text-muted">Encadeado ao lote</span>
      ) : frameBatchPaused && pendingBrolls.length > 0 ? (
        <span className="text-xs text-caution">Pausado com o lote</span>
      ) : pendingBrolls.length > 0 ? (
        <StudioButton
          variant="secondary"
          size="xs"
          testId="btn-automate-broll-chain"
          loading={busyAction === 'brolls'}
          onClick={() => void handleEnqueueBrolls()}
        >
          Automatizar B-roll ({pendingBrolls.length})
        </StudioButton>
      ) : (
        <span className="text-xs text-muted">{brollScenes.length > 0 ? 'Concluído' : ''}</span>
      ),
    },
    {
      id: 'qc_lane',
      title: 'Controle de qualidade',
      provider: 'frames e vídeos',
      scenes: qcLane,
      done: qcCleanCount,
      total: qcTotalProduced,
      running: false,
      queued: 0,
      nextLabel:
        qcRejectedScenes.length > 0
          ? `${qcRejectedScenes.length} item(ns) bloqueado(s): ${qcRejectedScenes.map((s) => s.sceneId).join(', ')}`
          : qcTotalProduced > 0
            ? 'Nenhuma descaracterização ativa detectada'
            : 'Executado automaticamente após cada geração',
      errorsCount: qcRejectedScenes.length,
      action: (
        <StudioButton variant="ghost" size="xs" onClick={() => onNavigateModule('storyboard')}>
          Revisar no Storyboard
        </StudioButton>
      ),
    },
    {
      id: 'editing_lane',
      title: 'Edição e montagem',
      provider: 'timeline nativa',
      scenes: null,
      done: (() => {
        const prog = snapshot.editorProject?.progressiveSummary
        if (!snapshot.editorProject) return 0
        if (prog) return prog.qcApprovedCount + prog.manuallyEditedCount
        return vocalDoneCount + bandDoneCount + brollDoneCount
      })(),
      total: snapshot.editorProject?.progressiveSummary?.totalPlannedScenes ?? sceneVms.length,
      running: snapshot.run.productionState === 'editing',
      queued: 0,
      nextLabel: (() => {
        if (!snapshot.editorProject) return 'Disponível para pré-montagem ou fechamento final'
        const prog = snapshot.editorProject.progressiveSummary
        if (!prog) {
          return `Timeline v${snapshot.editorProject.version} (${snapshot.editorProject.clipCount} clipes)`
        }
        if (prog.readyForFinalExport && (prog.uncoveredGapCount ?? 0) === 0) {
          return `Timeline v${snapshot.editorProject.version} pronta (${prog.totalPlannedScenes} cenas sem lacunas)`
        }
        const parts: string[] = [
          `Timeline v${snapshot.editorProject.version}`,
          `${prog.qcApprovedCount + prog.manuallyEditedCount}/${prog.totalPlannedScenes} definitivos`,
        ]
        const provCount = prog.provisionalFrameClipsCount + prog.placeholderClipsCount
        if (provCount > 0) parts.push(`${provCount} provisório(s)`)
        if (prog.needsCorrectionCount > 0) parts.push(`${prog.needsCorrectionCount} em correção`)
        if ((prog.uncoveredGapCount ?? 0) > 0) parts.push(`${prog.uncoveredGapCount} lacuna(s)`)
        return parts.join(' · ')
      })(),
      errorsCount:
        (snapshot.editorProject?.progressiveSummary?.needsCorrectionCount ?? 0) +
        (snapshot.editorProject?.progressiveSummary?.uncoveredGapCount ?? 0),
      action: (
        <StudioButton variant="ghost" size="xs" onClick={() => onNavigateModule('editing')}>
          Abrir Edição
        </StudioButton>
      ),
    },
  ]

  const runningCount = comfyCounters.inProgressCount > 0 ? comfyCounters.inProgressCount : activeJobs.length
  const headline =
    runningCount > 0
      ? runningCount === 1
        ? '1 mídia em geração agora'
        : `${runningCount} mídias em geração agora`
      : isPaused
        ? 'Produção pausada'
        : hasScenes
          ? 'Pronta para gerar'
          : 'Ainda não há cenas para gerar'
  const showingActiveCards = mediaCardsScope === 'active'
  const onAir = sceneVms.find((vm) => vm.activeJob && vm.latestFrame?.localPath) ?? null
  const onAirPercent = Math.max(0, Math.min(100, Math.round(onAir?.activeJob?.progressPercent ?? 0)))
  const mediaCards = showingActiveCards ? activeMediaCards : visibleMediaCards

  return (
    <div className="relative isolate flex flex-col">
      {onAir ? <AmbientLight path={onAir.latestFrame!.localPath} className="-inset-x-24 -top-56 h-[42rem]" /> : null}
      <header className="flex flex-col gap-4 pb-6 lg:flex-row lg:items-center lg:justify-between">
        {/* A cena que está sendo gerada agora abre a tela */}
        <div className="flex min-w-0 items-center gap-6">
          {onAir ? (
            <button
              type="button"
              title={`Abrir o Storyboard (${onAir.sceneId})`}
              onClick={() => onNavigateModule('storyboard')}
              className="relative aspect-video w-64 shrink-0 overflow-hidden rounded-2xl shadow-modal 2xl:w-80"
            >
              <LocalImageThumb filePath={onAir.latestFrame!.localPath!} alt="" thumbWidth={640} className="h-full w-full object-cover" />
              <span className="absolute left-2.5 top-2.5 rounded-md bg-night/85 px-2 text-[13px] font-bold leading-6">{onAir.sceneId}</span>
              <span className="absolute bottom-3 right-2.5 rounded-md bg-night/85 px-2 text-[13px] font-bold leading-6 tabular-nums">{onAirPercent}%</span>
              <span aria-hidden className="absolute inset-x-0 bottom-0 h-1.5 bg-night/70">
                <span className="block h-full bg-accent transition-[width] duration-300" style={{ width: `${onAirPercent}%` }} />
              </span>
            </button>
          ) : null}
          <div className="min-w-0">
            <h2 className="font-display text-balance text-[30px] leading-[1.1]">{headline}</h2>
            <p className="mt-2 max-w-[60ch] text-body">{live.headline}</p>
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <StudioButton
            variant="ghost"
            size="sm"
            disabled={activeJobs.length === 0 && !comfyBatchRunning && !frameBatchRunning}
            loading={busyAction === 'cancel-queue'}
            onClick={() => void handleCancelQueue()}
          >
            Cancelar fila
          </StudioButton>
          <StudioButton
            variant="secondary"
            size="md"
            loading={busyAction === 'pause-resume'}
            onClick={() => void handlePauseOrResume()}
          >
            {isPaused ? <Play className="h-3.5 w-3.5 fill-current" /> : <Pause className="h-3.5 w-3.5 fill-current" />}
            {isPaused ? 'Retomar produção' : 'Pausar produção'}
          </StudioButton>
          <StudioButton
            variant={hasScenes ? 'primary' : 'secondary'}
            size="md"
            testId="generate-all-performances"
            loading={busyAction === 'ltx-all'}
            disabled={generationBusy}
            title={generationBusy ? 'As performances já estão sendo geradas. Aguarde terminar ou pause a produção.' : undefined}
            onClick={() => void handleGenerateAllPerformances()}
          >
            {generationBusy ? 'Gerando performances…' : 'Gerar todas as performances'}
          </StudioButton>
        </div>
      </header>

      <div className="pb-6">
        <StudioComfyTargetPicker onNotify={onNotify} />
      </div>

      {isManualFlowMode(snapshot.run.sceneGenerationMode) ? (
        <div className="pb-6">
          <StudioManualFlowComfyPanel snapshot={snapshot} onNotify={onNotify} />
        </div>
      ) : null}

      {/* As escolhas que valem para a próxima geração ficam em uma linha; abrir para mudar */}
      <details data-testid="production-advanced-options" className="rounded-2xl bg-card px-5 text-body-sm shadow-card">
        <summary className="cursor-pointer select-none py-2 text-muted hover:text-text">
          Opções de geração: {activeLtxShortLabel}, download em{' '}
          {downloadQuality === 'original' ? '720p original' : downloadQuality === '1080p' ? '1080p' : '4K'},{' '}
          {allowTempPod ? 'GPU temporária permitida' : 'sem GPU temporária'}
        </summary>
        <div className="grid gap-x-10 gap-y-4 pb-5 pt-2 md:grid-cols-2">
          <label
            className="block text-xs text-muted"
            title="Alterar o preset aplica-se apenas a futuras gerações e regenerações; mídias anteriores não são apagadas."
          >
            Preset LTX-2.3 para futuras gerações
            <select
              data-testid="production-ltx-preset-select"
              value={activeLtxPreset}
              disabled={busyAction === 'ltx-preset'}
              onChange={(e) =>
                void handleChangeLtxPreset(resolveProductionLtxPreset(e.target.value))
              }
              className="mt-1 h-9 w-full rounded-lg border border-border bg-input px-2 text-body-sm text-text focus:border-accent disabled:opacity-50"
            >
              <option value="ltx-2.3-hq-a">LTX-2.3 HQ-A (1600×896, padrão)</option>
              <option value="ltx-2.3-hq-b">LTX-2.3 HQ-B Cinematic (1920×1088)</option>
              <option value="ltx-2.3-hq-c">LTX-2.3 HQ-C Ultra Cinematic DEV (Experimental)</option>
              <option value="ltx-2.3">LTX-2.3 Original (1280×704)</option>
            </select>
          </label>
          <label className="block text-xs text-muted">
            Qualidade de download do B-roll
            <select
              value={downloadQuality}
              onChange={(e) => setDownloadQuality(e.target.value as 'original' | '1080p' | '4k')}
              className="mt-1 h-9 w-full rounded-lg border border-border bg-input px-2 text-body-sm text-text focus:border-accent"
            >
              <option value="original">720p original (0 créd. de upscale)</option>
              <option value="1080p">1080p (upscale pago)</option>
              <option value="4k">4K (upscale pago)</option>
            </select>
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 text-text">
            <input
              type="checkbox"
              data-testid="allow-temp-runpod-pod"
              checked={allowTempPod}
              onChange={(e) => setAllowTempPod(e.target.checked)}
              className="h-4 w-4 accent-accent"
            />
            Permitir criar Pod temporário RunPod para lotes {activeLtxShortLabel}
          </label>
          <label className="flex cursor-pointer items-center gap-2.5 text-text">
            <input
              type="checkbox"
              checked={useNetworkVolume}
              onChange={(e) => setUseNetworkVolume(e.target.checked)}
              className="h-4 w-4 accent-accent"
            />
            Usar Network Volume persistente
          </label>
        </div>
      </details>

      {/* Dinheiro com desfecho desconhecido vem antes das filas */}
      {uncertainEntries.length > 0 ? (
        <section className="pt-7" aria-labelledby="production-uncertain">
          <h3 id="production-uncertain" className="text-body-lg font-semibold text-caution">
            {`Operações aguardando confirmação (${uncertainEntries.length})`}
          </h3>
          <p className="pb-2 text-body-sm text-muted">
            Confirme o desfecho no provedor externo para liberar a reserva contábil.
          </p>
          <ul className="mt-2">
            {uncertainEntries.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 border-t border-border-soft py-2.5 text-body-sm first:border-t-0"
              >
                <span className="min-w-0 flex-1 font-medium">
                  {translateJobToolName(entry.toolName)}
                  {entry.sceneNumber != null ? `, cena ${entry.sceneNumber}` : ''}
                </span>
                <span className="tabular-nums text-muted">
                  Reserva de {entry.reservedCredits} créd. e US$ {entry.reservedUsd.toFixed(2)}
                </span>
                <span className="flex items-center gap-2">
                  <StudioButton
                    variant="subtle"
                    size="xs"
                    loading={busyAction === `reconcile-${entry.requestId}`}
                    onClick={() => void handleReconcile(entry.requestId, 'never_received_by_provider')}
                  >
                    Não foi cobrada
                  </StudioButton>
                  <StudioButton
                    variant="secondary"
                    size="xs"
                    loading={busyAction === `reconcile-${entry.requestId}`}
                    onClick={() => void handleReconcile(entry.requestId, 'completed_and_billed')}
                  >
                    Confirmar cobrança
                  </StudioButton>
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* As filas no tempo da música: cada bloco é uma cena, na posição em que ela acontece */}
      <section className="mt-4 rounded-2xl bg-card px-5 pb-4 pt-5 shadow-card" aria-labelledby="production-lanes">
        <div className={`${LANE_ROW} items-end pb-2`}>
          <h3 id="production-lanes" className="text-body-lg font-semibold">
            Filas
          </h3>
          <SectionRuler score={score} />
          <span className="text-right text-xs text-muted-2">Feitas</span>
          <span />
        </div>
        {lanes.map((lane) => (
          <div key={lane.id} className={`${LANE_ROW} border-t border-border-soft py-3 text-body-sm`}>
            <div className="min-w-0">
              <div className="font-semibold">
                {lane.title} <span className="font-normal text-muted">{lane.provider}</span>
              </div>
              <p className="text-xs leading-snug text-muted">
                {lane.running ? <span className="font-medium text-text">Executando. </span> : null}
                {lane.nextLabel}
                {lane.queued > 0 ? `. ${lane.queued} na fila do provedor` : ''}
                {lane.errorsCount > 0 ? (
                  <span className="text-caution">
                    {'. '}
                    {lane.errorsCount} {lane.errorsCount > 1 ? 'avisos' : 'aviso'}
                  </span>
                ) : null}
              </p>
            </div>
            {lane.scenes ? (
              <LaneStrip score={score} scenes={lane.scenes} label={`${lane.title}: ${lane.done} de ${lane.total} concluídas`} />
            ) : (
              <ProgressRail done={lane.done} total={lane.total} label={lane.title} />
            )}
            <span className="text-right tabular-nums">
              {lane.total > 0 ? `${lane.done}/${lane.total}` : <span className="text-muted">sem itens</span>}
            </span>
            <div className="flex justify-end">{lane.action}</div>
          </div>
        ))}
        {hasScenes ? (
          <p className="pt-2 text-xs text-muted">
            Cada bloco é uma cena, na posição em que ela acontece na música. Em cor, feita; cinza, pronta para entrar;
            contorno, por fazer; contorno vermelho, para revisar.
          </p>
        ) : null}
      </section>

      <div className="pt-7">
        <StudioUnifiedBrollBatchPanel
          batch={frameBatch}
          sceneVms={sceneVms}
          storyboardPhaseState={snapshot.storyboardPhaseState ?? frameBatch?.storyboardPhaseState ?? null}
          comfySceneBatch={snapshot.comfySceneBatch ?? null}
          busy={busyAction !== null && busyAction.startsWith('frames')}
          onStartAll={() => void handleStartUnifiedFrameBatch('all_scenes')}
          onPause={() => void handlePauseUnifiedFrameBatch()}
          onResume={() => void handleResumeUnifiedFrameBatch()}
          onCancel={() => void handleCancelUnifiedFrameBatch()}
          alwaysShowWhenHasBroll
          summary
        />
      </div>

      {/* Cada imagem aparece assim que é salva no Atlas, mesmo com o QC ou o vídeo ainda em andamento */}
      {sceneVms.length > 0 ? (
        <section className="pt-10" aria-labelledby="production-media">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pb-3">
            <h3 id="production-media" className="text-body-lg font-semibold">
              Mídias
            </h3>
            {comfyCounters.hasComfyWork ? (
              <p data-testid="comfy-media-counters" className="text-body-sm tabular-nums text-muted">
                <span className="font-medium text-text">{comfyCounters.inProgressCount} em andamento</span> (
                {comfyCounters.generatingCount} de até {comfyCounters.maxConcurrency} no ComfyUI
                {comfyCounters.importingCount > 0 ? `, ${comfyCounters.importingCount} importando` : ''}),{' '}
                {comfyCounters.queuedCount} na fila, {comfyCounters.completedCount} concluídas
                {comfyCounters.pausedCount > 0 ? (
                  <span className="text-caution">, {comfyCounters.pausedCount} pausadas</span>
                ) : null}
                {comfyCounters.failedCount > 0 ? (
                  <span className="text-danger">, {comfyCounters.failedCount} falharam</span>
                ) : null}
              </p>
            ) : null}
            <div className="ml-auto flex items-center gap-2">
              <StudioSegmentedControl
                size="xs"
                value={mediaCardsScope}
                onChange={setMediaCardsScope}
                options={[
                  { value: 'active', label: 'Em andamento', count: activeMediaCards.length },
                  { value: 'all', label: 'Todas', count: sceneVms.length },
                ]}
              />
              <StudioButton variant="ghost" size="xs" onClick={() => onNavigateModule('storyboard')}>
                Abrir Storyboard
              </StudioButton>
            </div>
          </div>

          {mediaCards.length === 0 ? (
            <p className="py-6 text-body text-muted">Nenhuma mídia em geração agora.</p>
          ) : (
            <div className="grid grid-cols-2 gap-x-4 gap-y-6 pt-5 md:grid-cols-3">
              {mediaCards.map(({ vm, progress, batchItem, comfyItem }) => {
                const frameUi = resolveSceneFrameStatusUi(
                  vm,
                  batchItem,
                  frameBatchRunning && frameBatch?.currentSceneNumber === vm.sceneNumber,
                )
                const videoUi = resolveSceneVideoStatusUi(
                  vm,
                  batchItem,
                  frameBatch ? frameBatch.autoChainBrollVideos !== false : true,
                  comfyItem,
                )
                const comfyPercent =
                  comfyItem &&
                  typeof comfyItem.progressPercent === 'number' &&
                  Number.isFinite(comfyItem.progressPercent) &&
                  (comfyItem.state === 'preparing' ||
                    comfyItem.state === 'generating' ||
                    comfyItem.state === 'importing')
                    ? Math.max(0, Math.min(100, Math.round(comfyItem.progressPercent)))
                    : null
                return (
                  <button
                    key={vm.scene.id}
                    type="button"
                    data-testid={`production-media-card-${vm.sceneNumber}`}
                    title={`Abrir o Storyboard (${vm.sceneId})`}
                    onClick={() => onNavigateModule('storyboard')}
                    className="group flex min-w-0 flex-col self-start text-left"
                  >
                    <span
                      className={`relative block aspect-video w-full overflow-hidden rounded-xl outline-offset-2 transition-transform duration-200 ease-out-quint group-hover:-translate-y-1 group-hover:outline-2 group-hover:outline-text/70 ${
                        vm.latestFrame?.localPath || progress ? 'bg-night' : 'border border-border-strong'
                      } ${comfyItem?.state === 'failed' ? 'outline-2 outline-danger' : ''}`}
                    >
                      {vm.latestFrame?.localPath ? (
                        <LocalImageThumb
                          key={`${vm.latestFrame.id}-${vm.latestFrame.sha256}`}
                          filePath={vm.latestFrame.localPath}
                          alt=""
                          thumbWidth={720}
                          className="h-full w-full object-cover"
                        />
                      ) : null}
                      {progress ? (
                        <StudioCardGenerationProgressOverlay
                          testId={`production-card-progress-${vm.sceneNumber}`}
                          label={progress.label}
                          sublabel={progress.sublabel}
                          percent={progress.percent}
                          tone={progress.tone}
                          hasMediaBehind={Boolean(vm.latestFrame?.localPath)}
                          compact
                        />
                      ) : null}
                    </span>
                    <span className="flex items-baseline justify-between gap-2 pt-2 text-body-sm">
                      <span>
                        <strong className="font-semibold">{vm.sceneId}</strong>{' '}
                        <span className="text-muted">{vm.videoEngine === 'flow_veo3' ? 'Veo 3' : 'LTX-2.3'}</span>
                      </span>
                      <span className="tabular-nums text-muted">
                        {formatScoreTime(vm.scene.editStartSec)}, {NUMBER_PT.format(vm.editDurationSec)} s
                      </span>
                    </span>
                    <span className="line-clamp-1 text-body-sm">{vm.lyricExcerpt || vm.musicalSection}</span>
                    {comfyPercent != null && comfyItem && !progress ? (
                      <span data-testid={`production-card-bar-${vm.sceneNumber}`} className="block py-1.5">
                        <ProgressRail done={comfyPercent} total={100} label={videoUi?.label ?? comfyItem.stageLabel} />
                      </span>
                    ) : null}
                    <span className="mt-0.5 block text-xs leading-snug">
                      {videoUi?.tone === 'success' ? null : (
                        <span className={toneTextClass(frameUi.tone)}>{frameUi.label}</span>
                      )}
                      {videoUi ? (
                        <span className={toneTextClass(videoUi.tone)}>
                          {videoUi.tone === 'success' ? '' : '. '}
                          {videoUi.label}
                        </span>
                      ) : null}
                    </span>
                    {comfyItem?.state === 'failed' && comfyItem.errorMessage ? (
                      <span className="line-clamp-2 text-xs text-danger" title={comfyItem.errorMessage}>
                        {comfyItem.errorMessage}
                      </span>
                    ) : null}
                  </button>
                )
              })}
            </div>
          )}
          {!showingActiveCards && sceneVms.length > mediaCards.length ? (
            <div className="pt-5">
              <StudioButton variant="secondary" size="sm" onClick={() => onNavigateModule('storyboard')}>
                Ver todas as {sceneVms.length} cenas no Storyboard
              </StudioButton>
            </div>
          ) : null}
        </section>
      ) : null}

      <div className="flex flex-col gap-10 pt-12">
        {/* Seleção de GPU RunPod, datacenter, preço real, preparação e downloads */}
        <RunpodGpuSelectionPanel
          mode="production"
          runId={snapshot.run.id}
          workflowPreset={activeLtxPreset}
        />

        <StudioResourceMonitor
          snapshot={snapshot}
          providersHealth={providersHealth}
          onRefreshProviders={onRefreshProviders}
          refreshingProviders={refreshingProviders}
        />

        <StudioCollapsible
          title="Histórico de execuções"
          subtitle={`${snapshot.asyncJobs.length} tarefa(s) registrada(s) nesta produção`}
          badge={
            failedJobs.length > 0 ? (
              <span className="text-body-sm font-medium text-danger">{failedJobs.length} falha(s)</span>
            ) : undefined
          }
        >
          {snapshot.asyncJobs.length === 0 ? (
            <p className="text-body-sm text-muted">Nenhuma tarefa de geração disparada até o momento.</p>
          ) : (
            <ul className="max-h-80 overflow-y-auto text-body-sm">
              {snapshot.asyncJobs.slice(0, 40).map((job) => {
                const st = translateJobStatus(job.status)
                const elapsedSec = Math.max(
                  0,
                  Math.round((Date.parse(job.updatedAt) - Date.parse(job.createdAt)) / 1000),
                )
                return (
                  <li
                    key={job.jobId}
                    className="grid grid-cols-[minmax(0,1fr)_6rem_11rem] gap-4 border-b border-border py-1.5 last:border-b-0"
                  >
                    <span className="min-w-0">
                      <span className="block truncate">
                        {translateJobToolName(job.toolName)}
                        <span className="text-muted">
                          {job.sceneNumber != null ? `, cena ${job.sceneNumber}` : ''}
                          {job.targetRefId ? `, ${job.targetRefId}` : ''}
                        </span>
                      </span>
                      {job.errorMessage ? (
                        <span className="block truncate text-xs text-danger" title={job.errorMessage}>
                          {job.errorMessage}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-right tabular-nums text-muted">
                      {elapsedSec > 0 ? formatDurationHuman(elapsedSec) : '—'}
                    </span>
                    <span className={toneTextClass(st.tone)}>{st.label}</span>
                  </li>
                )
              })}
            </ul>
          )}
        </StudioCollapsible>
      </div>
    </div>
  )
}
