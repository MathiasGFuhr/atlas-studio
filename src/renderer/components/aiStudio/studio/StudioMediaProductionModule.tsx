import { useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Cpu,
  Film,
  Image as ImageIcon,
  Layers,
  Mic,
  Music,
  Pause,
  Play,
  ShieldCheck,
  Sparkles,
  Square,
  Video,
} from 'lucide-react'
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
  StudioPanel,
  StudioProgressBar,
  StudioSegmentedControl,
  StudioStatusBadge,
} from './studioDesign'
import {
  buildSceneViewModels,
  computeComfyMediaCounters,
  formatDurationHuman,
  formatLtxPresetFullLabel,
  formatLtxPresetShortLabel,
  formatTimecode,
  isJobActiveStatus,
  requiresManualBillingConfirmation,
  resolveSceneCardProgress,
  resolveSceneFrameStatusUi,
  resolveSceneVideoStatusUi,
  translateJobStatus,
  translateJobToolName,
  translateLiveActivity,
  type StudioModuleId,
} from './studioDomain'
import { resolveProductionLtxPreset, type LtxOperationalPresetId } from '@shared/aiStudio/ltxVersionCatalog'
import { StudioResourceMonitor } from './StudioResourceMonitor'
import { StudioPerformanceQcPanel } from './StudioPerformanceQcPanel'
import { StudioUnifiedBrollBatchPanel } from './StudioUnifiedBrollBatchPanel'
import { RunpodGpuSelectionPanel } from '../../settings/RunpodGpuSelectionPanel'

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
  const [allowTempPod, setAllowTempPod] = useState(false)
  const [useNetworkVolume, setUseNetworkVolume] = useState(true)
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
          : `Lote ComfyUI ${activeLtxShortLabel} iniciado para ${res.sceneCount} cena(s) (${label}) com até 3 gerações simultâneas.`,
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
        `Lote ${activeLtxShortLabel} iniciado: ${res.queued.sceneCount} performance(s) com até 3 gerações simultâneas e QC audiovisual.`,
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

  const lanes = [
    {
      id: 'flow_frames',
      title: 'Google Flow — Frames iniciais',
      icon: ImageIcon,
      done: frameBatch ? frameBatch.approvedCount : framesReadyCount,
      total: frameBatch ? frameBatch.totalTargets : sceneVms.length,
      running: frameBatchRunning || snapshot.queueStatus.flow_image.running,
      queued: frameBatchRunning ? frameBatch.pendingCount : snapshot.queueStatus.flow_image.queued,
      nextLabel: frameBatchRunning
        ? `Atual: ${frameBatch?.currentSceneId ?? '—'}${frameBatch?.nextSceneId ? ` · Próxima: ${frameBatch.nextSceneId}` : ''}`
        : pendingFrames[0]
          ? `Próxima pendente: ${pendingFrames[0].sceneId} (${pendingFrames.length} restantes)`
          : 'Todos os frames aprovados',
      errorsCount: frameBatch
        ? frameBatch.rejectedCount
        : failedJobs.filter(
            (j) => j.toolName.includes('frame') || j.toolName === 'flow_generate_image',
          ).length,
      action: frameBatchRunning ? (
        <div className="flex flex-wrap gap-1.5">
          <StudioButton
            variant="secondary"
            size="xs"
            loading={busyAction === 'frames-pause'}
            onClick={() => void handlePauseUnifiedFrameBatch()}
          >
            <Pause className="h-3 w-3" />
            Pausar
          </StudioButton>
          <StudioButton
            variant="danger"
            size="xs"
            loading={busyAction === 'frames-cancel'}
            onClick={() => void handleCancelUnifiedFrameBatch()}
          >
            Cancelar
          </StudioButton>
        </div>
      ) : frameBatchPaused && pendingFrames.length > 0 ? (
        <div className="flex flex-wrap gap-1.5">
          <StudioButton
            variant="primary"
            size="xs"
            loading={busyAction === 'frames-resume'}
            onClick={() => void handleResumeUnifiedFrameBatch()}
          >
            <Play className="h-3 w-3" />
            Retomar lote
          </StudioButton>
          <StudioButton
            variant="danger"
            size="xs"
            loading={busyAction === 'frames-cancel'}
            onClick={() => void handleCancelUnifiedFrameBatch()}
          >
            Cancelar
          </StudioButton>
        </div>
      ) : pendingFrames.length > 0 ? (
        <StudioButton
          variant="primary"
          size="xs"
          loading={busyAction === 'frames-batch'}
          onClick={() => void handleStartUnifiedFrameBatch()}
        >
          <Sparkles className="h-3 w-3" />
          Gerar todos os frames automaticamente
        </StudioButton>
      ) : (
        <StudioStatusBadge compact label="Concluído" tone="success" />
      ),
    },
    {
      id: 'comfy_vocal',
      title: `ComfyUI ${activeLtxShortLabel} — Performance vocal`,
      icon: Mic,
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
              : 'Aguardando aprovação dos frames vocais',
      errorsCount:
        comfyCounters.failedCount +
        failedJobs.filter((j) => j.toolName.includes('lipsync') || j.toolName.includes('comfy'))
          .length,
      action:
        eligibleVocalForLtx.length > 0 ? (
          <StudioButton
            variant="primary"
            size="xs"
            loading={busyAction === 'ltx-vocal'}
            onClick={() => void handleEnqueueLtxBatch('vocal', eligibleVocalForLtx)}
          >
            <Cpu className="h-3 w-3" />
            Gerar lote vocal ({eligibleVocalForLtx.length})
          </StudioButton>
        ) : (
          <StudioButton variant="subtle" size="xs" onClick={() => onNavigateModule('storyboard')}>
            Ver cenas vocais
          </StudioButton>
        ),
    },
    {
      id: 'comfy_band',
      title: `ComfyUI ${activeLtxShortLabel} — Performance instrumental`,
      icon: Music,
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
            variant="primary"
            size="xs"
            loading={busyAction === 'ltx-banda'}
            onClick={() => void handleEnqueueLtxBatch('banda', eligibleBandForLtx)}
          >
            <Cpu className="h-3 w-3" />
            Gerar lote banda ({eligibleBandForLtx.length})
          </StudioButton>
        ) : (
          <StudioButton variant="subtle" size="xs" onClick={() => onNavigateModule('storyboard')}>
            Ver cenas da banda
          </StudioButton>
        ),
    },
    {
      id: 'flow_veo',
      title: 'Veo — B-roll narrativo',
      icon: Video,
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
            ? `Cadeia automática: Frame → QC → Vídeo (${pendingBrolls.length} pendente(s) · ${downloadQuality === 'original' ? '720p' : downloadQuality.toUpperCase()})`
            : brollScenes.length === 0
              ? 'Sem cenas B-roll planejadas'
              : 'Todos os vídeos B-roll concluídos',
      errorsCount:
        (frameBatch?.brollVideosErrorCount ?? 0) +
        (frameBatch?.brollVideosPausedCount ?? 0) +
        failedJobs.filter((j) => j.toolName.includes('video') || j.toolName.includes('broll')).length,
      action: frameBatchRunning ? (
        <StudioStatusBadge compact label="Cadeia automática ativa" tone="active" pulsing />
      ) : frameBatchPaused && pendingBrolls.length > 0 ? (
        <StudioButton
          variant="primary"
          size="xs"
          loading={busyAction === 'frames-resume'}
          onClick={() => void handleResumeUnifiedFrameBatch()}
        >
          <Play className="h-3 w-3" />
          Retomar B-roll
        </StudioButton>
      ) : pendingBrolls.length > 0 ? (
        <StudioButton
          variant="primary"
          size="xs"
          testId="btn-automate-broll-chain"
          loading={busyAction === 'brolls'}
          onClick={() => void handleEnqueueBrolls()}
        >
          <Sparkles className="h-3 w-3" />
          Automatizar B-roll ({pendingBrolls.length})
        </StudioButton>
      ) : (
        <StudioStatusBadge compact label="Concluído" tone="success" />
      ),
    },
    {
      id: 'qc_lane',
      title: 'Controle de qualidade visual',
      icon: ShieldCheck,
      done: qcCleanCount,
      total: Math.max(qcTotalProduced, 1),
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
        <StudioButton variant="subtle" size="xs" onClick={() => onNavigateModule('storyboard')}>
          Revisar no Storyboard
          <ArrowRight className="h-3 w-3" />
        </StudioButton>
      ),
    },
    {
      id: 'editing_lane',
      title: 'Edição e montagem nativa',
      icon: Film,
      done: (() => {
        const prog = snapshot.editorProject?.progressiveSummary
        if (!snapshot.editorProject) return 0
        if (prog) return prog.qcApprovedCount + prog.manuallyEditedCount
        return vocalDoneCount + bandDoneCount + brollDoneCount
      })(),
      total: Math.max(
        snapshot.editorProject?.progressiveSummary?.totalPlannedScenes ?? sceneVms.length,
        1,
      ),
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
        <StudioButton variant="secondary" size="xs" onClick={() => onNavigateModule('editing')}>
          Abrir Edição
          <ArrowRight className="h-3 w-3" />
        </StudioButton>
      ),
    },
  ]

  return (
    <div className="flex flex-col gap-5">
      {/* Cabeçalho de comando das filas */}
      <section className="rounded-xl border border-border-soft bg-card p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border-soft bg-elevated text-accent">
              <Activity className={`h-4 w-4 ${live.isActive ? 'animate-pulse' : ''}`} />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-text">Central de Produção de Mídia</h2>
                <StudioStatusBadge
                  compact
                  label={
                    comfyCounters.inProgressCount > 0
                      ? `${comfyCounters.inProgressCount} em andamento`
                      : activeJobs.length > 0
                        ? `${activeJobs.length} em execução`
                        : isPaused
                          ? 'Pausada'
                          : 'Pronta para disparo'
                  }
                  tone={
                    comfyCounters.inProgressCount > 0 || activeJobs.length > 0
                      ? 'active'
                      : isPaused
                        ? 'warning'
                        : 'neutral'
                  }
                  pulsing={comfyCounters.inProgressCount > 0 || activeJobs.length > 0}
                />
              </div>
              <p className="mt-1 text-xs text-muted">{live.headline}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <StudioButton
              variant="secondary"
              size="sm"
              loading={busyAction === 'pause-resume'}
              onClick={() => void handlePauseOrResume()}
            >
              {isPaused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
              {isPaused ? 'Retomar produção' : 'Pausar produção'}
            </StudioButton>
            <StudioButton
              variant="danger"
              size="sm"
              disabled={activeJobs.length === 0 && !comfyBatchRunning && !frameBatchRunning}
              loading={busyAction === 'cancel-queue'}
              onClick={() => void handleCancelQueue()}
            >
              <Square className="h-3.5 w-3.5" />
              Cancelar fila
            </StudioButton>
          </div>
        </div>

        {/* Opções de execução GPU / Download — Visual Renaissance H1: infraestrutura recolhida em "Opções avançadas";
            o resumo mostra as escolhas atuais e a ação principal continua visível. */}
        <div className="mt-3.5 flex flex-wrap items-start justify-between gap-3 border-t border-border-soft pt-3 text-xs">
          <details data-testid="production-advanced-options" className="min-w-0 flex-1">
            <summary className="cursor-pointer select-none py-1 text-[11px] font-medium text-muted hover:text-text">
              Opções avançadas · {activeLtxPreset === 'ltx-2.3' ? 'LTX-2.3 Original' : 'LTX-2.3 HQ-A'} · download{' '}
              {downloadQuality === 'original' ? '720p original' : downloadQuality === '1080p' ? '1080p' : '4K'}
              {allowTempPod ? ' · GPU temporária permitida' : ''}
            </summary>
          <div className="mt-3 flex flex-wrap items-center gap-4">
            <label className="flex cursor-pointer items-center gap-2 text-muted hover:text-text">
              <input
                type="checkbox"
                data-testid="allow-temp-runpod-pod"
                checked={allowTempPod}
                onChange={(e) => setAllowTempPod(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-accent"
              />
              <span>Permitir criar Pod temporário RunPod para lotes {activeLtxShortLabel}</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-muted hover:text-text">
              <input
                type="checkbox"
                checked={useNetworkVolume}
                onChange={(e) => setUseNetworkVolume(e.target.checked)}
                className="h-3.5 w-3.5 rounded accent-accent"
              />
              <span>Usar Network Volume persistente</span>
            </label>
            <label
              className="flex items-center gap-2 text-muted"
              title="Alterar o preset aplica-se apenas a futuras gerações e regenerações; mídias anteriores não são apagadas."
            >
              <span className="text-[11px] font-medium text-text">Preset LTX-2.3:</span>
              <select
                aria-label="Preset LTX-2.3 para futuras gerações"
                data-testid="production-ltx-preset-select"
                value={activeLtxPreset}
                disabled={busyAction === 'ltx-preset'}
                onChange={(e) =>
                  void handleChangeLtxPreset(
                    e.target.value === 'ltx-2.3' ? 'ltx-2.3' : 'ltx-2.3-hq-a',
                  )
                }
                className="h-7 rounded-md border border-border-soft bg-input px-2 text-[11px] font-medium text-text focus:border-accent disabled:opacity-50"
              >
                <option value="ltx-2.3-hq-a">LTX-2.3 HQ-A (1600×896 · Padrão)</option>
                <option value="ltx-2.3">LTX-2.3 Original (1280×704)</option>
              </select>
            </label>
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-muted">Download B-roll:</span>
              <select
                aria-label="Qualidade de download B-roll"
                value={downloadQuality}
                onChange={(e) => setDownloadQuality(e.target.value as 'original' | '1080p' | '4k')}
                className="h-7 rounded-md border border-border-soft bg-input px-2 text-[11px] text-text"
              >
                <option value="original">720p Original (0 créd. upscale)</option>
                <option value="1080p">1080p (Upscale pago)</option>
                <option value="4k">4K (Upscale pago)</option>
              </select>
            </div>
          </div>
          </details>
          <StudioButton
            variant="primary"
            size="xs"
            data-testid="generate-all-performances"
            loading={busyAction === 'ltx-all'}
            onClick={() => void handleGenerateAllPerformances()}
          >
            <Cpu className="h-3 w-3" />
            Gerar todas as performances
          </StudioButton>
        </div>

        {/* Painel unificado em 2 fases: Fase 1 Imagens → Barreira → Fase 2 Vídeos (Flow + ComfyUI) */}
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
        />
      </section>

      {/* 6 Filas Independentes */}
      <section className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-3">
        {lanes.map((lane) => {
          const Icon = lane.icon
          const pct = lane.total > 0 ? Math.round((lane.done / lane.total) * 100) : 0
          return (
            <div
              key={lane.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-border-soft bg-card p-4 shadow-card"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-soft bg-elevated text-accent">
                      <Icon className="h-3.5 w-3.5" />
                    </div>
                    <h3 className="text-xs font-semibold text-text">{lane.title}</h3>
                  </div>
                  {lane.running ? (
                    <StudioStatusBadge compact label="Executando" tone="active" pulsing />
                  ) : lane.errorsCount > 0 ? (
                    <StudioStatusBadge
                      compact
                      label={`${lane.errorsCount} aviso${lane.errorsCount > 1 ? 's' : ''}`}
                      tone="danger"
                    />
                  ) : pct >= 100 && lane.total > 0 ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />
                  ) : null}
                </div>

                <div className="mt-3">
                  <StudioProgressBar
                    percent={lane.total > 0 ? pct : null}
                    indeterminate={lane.running && lane.total === 0}
                    tone={lane.errorsCount > 0 ? 'warning' : pct >= 100 && lane.total > 0 ? 'success' : 'active'}
                    label={`${lane.done} concluído(s) · ${Math.max(0, lane.total - lane.done)} pendente(s)`}
                    valueLabel={lane.total > 0 ? `${pct}%` : undefined}
                  />
                </div>

                <p className="mt-2.5 text-[11px] leading-relaxed text-muted">{lane.nextLabel}</p>
                {lane.queued > 0 ? (
                  <div className="mt-1 text-[10px] text-info tabular-nums">
                    {lane.queued} tarefa(s) aguardando na fila deste provedor
                  </div>
                ) : null}
              </div>

              <div className="flex items-center justify-end border-t border-border-soft pt-3">
                {lane.action}
              </div>
            </div>
          )
        })}
      </section>

      {/* Cards ao vivo de geração de imagens e vídeos (exibição imediata + barra de progresso central) */}
      {sceneVms.length > 0 ? (
        <StudioPanel
          title={
            <span className="inline-flex items-center gap-2">
              <Layers className="h-4 w-4 text-accent" />
              Mídias da Produção ({activeMediaCards.length > 0 ? `${activeMediaCards.length} em andamento · ` : ''}{sceneVms.length} cenas)
            </span>
          }
          subtitle="Cada imagem é exibida imediatamente no card assim que salva no Atlas, mesmo enquanto o QC ou o vídeo seguem em andamento."
          actions={
            <div className="flex items-center gap-2">
              <StudioSegmentedControl
                size="xs"
                value={mediaCardsScope}
                onChange={setMediaCardsScope}
                options={[
                  { value: 'active', label: 'Em andamento', count: activeMediaCards.length },
                  { value: 'all', label: 'Todas', count: sceneVms.length },
                ]}
              />
              <StudioButton variant="subtle" size="xs" onClick={() => onNavigateModule('storyboard')}>
                Abrir Storyboard
                <ArrowRight className="h-3 w-3" />
              </StudioButton>
            </div>
          }
        >
          {comfyCounters.hasComfyWork ? (
            <div
              data-testid="comfy-media-counters"
              className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-soft bg-elevated/60 px-3 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center gap-3 tabular-nums">
                <span className="inline-flex items-center gap-1.5 font-medium text-text">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      comfyCounters.inProgressCount > 0 ? 'animate-pulse bg-accent' : 'bg-muted-2/50'
                    }`}
                  />
                  Em andamento: <strong className="text-accent">{comfyCounters.inProgressCount}</strong>
                  <span className="text-[11px] font-normal text-muted">
                    ({comfyCounters.generatingCount}/{comfyCounters.maxConcurrency} ComfyUI
                    {comfyCounters.importingCount > 0 ? ` · ${comfyCounters.importingCount} importando` : ''})
                  </span>
                </span>
                <span className="text-border-strong">·</span>
                <span className="font-medium text-text">
                  Na fila: <strong className="text-info">{comfyCounters.queuedCount}</strong>
                </span>
                <span className="text-border-strong">·</span>
                <span className="font-medium text-text">
                  Concluídas: <strong className="text-success">{comfyCounters.completedCount}</strong>
                </span>
                {comfyCounters.pausedCount > 0 ? (
                  <>
                    <span className="text-border-strong">·</span>
                    <span className="font-medium text-warning">
                      Pausadas: <strong>{comfyCounters.pausedCount}</strong>
                    </span>
                  </>
                ) : null}
                {comfyCounters.failedCount > 0 ? (
                  <>
                    <span className="text-border-strong">·</span>
                    <span className="font-medium text-danger">
                      Falharam: <strong>{comfyCounters.failedCount}</strong>
                    </span>
                  </>
                ) : null}
              </div>
              <span className="text-[11px] text-muted">
                Concorrência controlada: até {comfyCounters.maxConcurrency} cenas gerando simultaneamente
              </span>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {visibleMediaCards.map(({ vm, progress, batchItem, comfyItem }) => {
              const isBatchActiveScene =
                frameBatchRunning && frameBatch?.currentSceneNumber === vm.sceneNumber
              const frameUi = resolveSceneFrameStatusUi(vm, batchItem, isBatchActiveScene)
              const videoUi = resolveSceneVideoStatusUi(
                vm,
                batchItem,
                frameBatch ? frameBatch.autoChainBrollVideos !== false : true,
                comfyItem,
              )
              const showRealComfyProgressBar = Boolean(
                comfyItem &&
                  typeof comfyItem.progressPercent === 'number' &&
                  Number.isFinite(comfyItem.progressPercent) &&
                  (comfyItem.state === 'preparing' ||
                    comfyItem.state === 'generating' ||
                    comfyItem.state === 'importing'),
              )
              return (
                <article
                  key={vm.scene.id}
                  data-testid={`production-media-card-${vm.sceneNumber}`}
                  onClick={() => onNavigateModule('storyboard')}
                  className={`group flex cursor-pointer flex-col overflow-hidden rounded-xl border bg-elevated/45 transition-colors ${
                    progress
                      ? 'border-accent/60 ring-1 ring-accent/25'
                      : comfyItem?.state === 'failed'
                        ? 'border-danger/60'
                        : 'border-border-soft hover:border-border-strong'
                  }`}
                >
                  <div className="relative aspect-[16/9] w-full overflow-hidden border-b border-border-soft bg-[#090e13]">
                    {vm.latestFrame?.localPath ? (
                      <LocalImageThumb
                        key={`${vm.latestFrame.id}-${vm.latestFrame.sha256}`}
                        filePath={vm.latestFrame.localPath}
                        alt={`Frame ${vm.sceneId}`}
                        thumbWidth={360}
                        className="h-full w-full object-cover"
                      />
                    ) : !progress ? (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-muted-2">
                        <ImageIcon className="h-5 w-5 opacity-40" />
                        <span className="text-[10px]">Aguardando geração</span>
                      </div>
                    ) : null}

                    {progress ? (
                      <StudioCardGenerationProgressOverlay
                        testId={`production-card-progress-${vm.sceneNumber}`}
                        label={progress.label}
                        sublabel={progress.sublabel}
                        percent={progress.percent}
                        tone={progress.tone}
                        hasMediaBehind={Boolean(vm.latestFrame?.localPath)}
                      />
                    ) : null}

                    <div className="absolute left-2 top-2 z-20 flex items-center gap-1">
                      <span className="rounded-md bg-overlay/85 px-2 py-0.5 text-[11px] font-semibold tabular-nums text-text backdrop-blur-sm">
                        {vm.sceneId}
                      </span>
                    </div>
                    <span className="absolute bottom-2 right-2 z-20 rounded bg-overlay/85 px-1.5 py-0.5 text-[10px] tabular-nums text-text">
                      {formatTimecode(vm.scene.editStartSec, true)} · {vm.editDurationSec.toFixed(1)}s
                    </span>
                  </div>

                  <div className="flex flex-1 flex-col gap-1.5 p-2.5">
                    <div className="truncate text-[11px] font-medium text-text">
                      {vm.lyricExcerpt || vm.musicalSection}
                    </div>
                    {showRealComfyProgressBar && comfyItem ? (
                      <div data-testid={`production-card-bar-${vm.sceneNumber}`} className="pt-0.5">
                        <StudioProgressBar
                          percent={Math.max(0, Math.min(100, Math.round(comfyItem.progressPercent ?? 0)))}
                          tone={comfyItem.state === 'importing' ? 'info' : 'active'}
                          label={videoUi?.label ?? comfyItem.stageLabel}
                          valueLabel={`${Math.max(0, Math.min(100, Math.round(comfyItem.progressPercent ?? 0)))}%`}
                        />
                      </div>
                    ) : null}
                    {comfyItem?.state === 'failed' && comfyItem.errorMessage ? (
                      <div className="truncate text-[10px] text-danger" title={comfyItem.errorMessage}>
                        {comfyItem.errorMessage}
                      </div>
                    ) : null}
                    <div className="mt-auto flex flex-wrap items-center justify-between gap-1 pt-1 text-[10px]">
                      <span className="text-muted-2">
                        {vm.videoEngine === 'flow_veo3' ? 'Veo 3' : 'LTX-2.3'}
                      </span>
                      <div className="flex flex-wrap items-center justify-end gap-1">
                        <StudioStatusBadge compact label={frameUi.label} tone={frameUi.tone} pulsing={frameUi.pulsing} />
                        {videoUi ? (
                          <StudioStatusBadge compact label={videoUi.label} tone={videoUi.tone} pulsing={videoUi.pulsing} />
                        ) : null}
                      </div>
                    </div>
                  </div>
                </article>
              )
            })}
          </div>
          {mediaCardsScope === 'all' && sceneVms.length > visibleMediaCards.length ? (
            <div className="mt-3 text-center">
              <StudioButton variant="subtle" size="xs" onClick={() => onNavigateModule('storyboard')}>
                Ver todas as {sceneVms.length} cenas no Storyboard
                <ArrowRight className="h-3 w-3" />
              </StudioButton>
            </div>
          ) : null}
        </StudioPanel>
      ) : null}

      {/* Reconciliação de jobs incertos (somente se existir) */}
      {uncertainEntries.length > 0 ? (
        <StudioPanel
          title={
            <span className="inline-flex items-center gap-2 text-warning">
              <AlertTriangle className="h-4 w-4" />
              Operações aguardando confirmação ({uncertainEntries.length})
            </span>
          }
          subtitle="Confirme o desfecho no provedor externo para liberar a reserva contábil."
        >
          <div className="space-y-2">
            {uncertainEntries.map((entry) => (
              <div
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/30 bg-warning-subtle/40 px-3.5 py-2.5 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-text">
                    {translateJobToolName(entry.toolName)}
                    {entry.sceneNumber != null ? ` · Cena ${entry.sceneNumber}` : ''}
                  </div>
                  <div className="text-[11px] text-muted">
                    Reserva: {entry.reservedCredits} créd. / US$ {entry.reservedUsd.toFixed(2)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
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
                </div>
              </div>
            ))}
          </div>
        </StudioPanel>
      ) : null}

      {/* QC técnico, visual e de lipsync por performance vocal (recolhido por padrão) */}
      <StudioPerformanceQcPanel sceneVms={sceneVms} />

      {/* Seleção Inteligente de GPU RunPod, Datacenter, Preço Real, Preparação e Downloads */}
      <RunpodGpuSelectionPanel
        mode="production"
        runId={snapshot.run.id}
        workflowPreset={activeLtxPreset === 'ltx-2.3' ? 'ltx-2.3' : 'ltx-2.3-hq-a'}
      />

      {/* Monitor de recursos completo */}
      <StudioResourceMonitor
        snapshot={snapshot}
        providersHealth={providersHealth}
        onRefreshProviders={onRefreshProviders}
        refreshingProviders={refreshingProviders}
      />

      {/* Histórico técnico de tarefas em painel expansível */}
      <StudioCollapsible
        title="Histórico de execuções e fila assíncrona"
        subtitle={`${snapshot.asyncJobs.length} tarefa(s) registrada(s) nesta produção`}
        badge={
          failedJobs.length > 0 ? (
            <StudioStatusBadge compact label={`${failedJobs.length} falha(s)`} tone="danger" />
          ) : undefined
        }
      >
        {snapshot.asyncJobs.length === 0 ? (
          <p className="text-xs text-muted">Nenhuma tarefa de geração disparada até o momento.</p>
        ) : (
          <div className="max-h-72 divide-y divide-border-soft overflow-y-auto">
            {snapshot.asyncJobs.slice(0, 40).map((job) => {
              const st = translateJobStatus(job.status)
              const elapsedSec = Math.max(
                0,
                Math.round((Date.parse(job.updatedAt) - Date.parse(job.createdAt)) / 1000),
              )
              return (
                <div
                  key={job.jobId}
                  className="flex flex-wrap items-center justify-between gap-3 py-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <Layers className="h-3.5 w-3.5 shrink-0 text-muted-2" />
                      <span className="truncate font-medium text-text">
                        {translateJobToolName(job.toolName)}
                        {job.sceneNumber != null ? ` · Cena ${job.sceneNumber}` : ''}
                        {job.targetRefId ? ` · ${job.targetRefId}` : ''}
                      </span>
                    </div>
                    {job.errorMessage ? (
                      <div className="mt-0.5 truncate text-[11px] text-danger">{job.errorMessage}</div>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="text-[11px] tabular-nums text-muted-2">
                      {elapsedSec > 0 ? formatDurationHuman(elapsedSec) : '—'}
                    </span>
                    <StudioStatusBadge compact label={st.label} tone={st.tone} pulsing={st.active} />
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </StudioCollapsible>
    </div>
  )
}
