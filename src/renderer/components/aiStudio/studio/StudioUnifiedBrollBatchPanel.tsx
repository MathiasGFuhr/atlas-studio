import { useEffect, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Image as ImageIcon,
  Mic,
  Pause,
  Play,
  Radio,
  ShieldCheck,
  Sparkles,
  Square,
  Video,
} from 'lucide-react'
import type {
  SceneFrameBatchQueueName,
  SceneFrameBatchQueueState,
  SceneFrameBatchQueueStatus,
  SceneFrameBatchRecord,
} from '@shared/aiStudio/ipcTypes'
import { StudioButton, StudioProgressBar, StudioStatusBadge, type StudioTone } from './studioDesign'
import {
  formatCredits,
  formatDurationHuman,
  type StudioSceneViewModel,
} from './studioDomain'
import { formatAiStudioUserFacingError } from '@shared/userFacingError'

export interface StudioUnifiedBrollBatchPanelProps {
  batch: SceneFrameBatchRecord | null
  sceneVms: StudioSceneViewModel[]
  busy: boolean
  onStartAll?: () => void
  onPause: () => void
  onResume: () => void
  onCancel: () => void
  /** Quando true, exibe sempre que houver cenas B-roll ou lote salvo (topo do Storyboard e Produção de Mídia). */
  alwaysShowWhenHasBroll?: boolean
}

function queueStatusVisual(
  status: SceneFrameBatchQueueStatus,
  queueName: SceneFrameBatchQueueName,
): { label: string; tone: StudioTone; pulsing: boolean } {
  switch (status) {
    case 'active':
      return {
        label:
          queueName === 'images'
            ? 'Gerando'
            : queueName === 'qc'
              ? 'Avaliando'
              : queueName === 'downloads'
                ? 'Baixando'
                : queueName === 'brollVideos'
                  ? 'Enviando'
                  : 'Preparando',
        tone: 'active',
        pulsing: true,
      }
    case 'waiting_provider':
      return {
        label: queueName === 'brollVideos' ? 'Aguardando Veo' : 'Aguardando Flow',
        tone: 'warning',
        pulsing: true,
      }
    case 'completed':
      return { label: 'Concluída', tone: 'success', pulsing: false }
    case 'paused':
      return { label: 'Pausada', tone: 'warning', pulsing: false }
    case 'error':
      return { label: 'Atenção', tone: 'danger', pulsing: false }
    case 'idle':
    default:
      return { label: 'Em espera', tone: 'neutral', pulsing: false }
  }
}

function buildFallbackQueues(
  batch: SceneFrameBatchRecord | null,
  sceneVms: StudioSceneViewModel[],
): Record<SceneFrameBatchQueueName, SceneFrameBatchQueueState> {
  const nowIso = new Date().toISOString()
  const totalScenes = batch?.totalTargets ?? sceneVms.length
  const framesGenerated = batch?.generatedCount ?? sceneVms.filter((s) => Boolean(s.latestFrame)).length
  const framesApproved =
    batch?.approvedCount ??
    sceneVms.filter((s) => s.frameStatus === 'approved' && s.frameEligibility.allowed).length
  const framesRejected =
    batch?.rejectedCount ?? sceneVms.filter((s) => s.frameStatus === 'rejected').length
  const framesPendingQc = sceneVms.filter((s) => s.frameStatus === 'pending').length

  const brollVms = sceneVms.filter((s) => s.category === 'NARRATIVE_BROLL')
  const totalBroll = batch?.brollTotalScenes ?? brollVms.length
  const brollCompleted =
    batch?.brollVideosCompletedCount ??
    brollVms.filter((s) => Boolean(s.latestVideo) && s.videoStatus !== 'rejected').length
  const brollGenerating =
    batch?.brollVideosGeneratingCount ?? brollVms.filter((s) => s.videoStatus === 'running').length
  const brollPaused = batch?.brollVideosPausedCount ?? 0
  const brollErrors = batch?.brollVideosErrorCount ?? 0

  const perfVms = sceneVms.filter(
    (s) => s.category === 'VOCAL_PERFORMANCE' || s.category === 'INSTRUMENTAL_PERFORMANCE',
  )
  const ltxTotal = batch?.ltxTotalPerformanceScenes ?? perfVms.length
  const ltxReady =
    batch?.ltxReadyScenesCount ??
    perfVms.filter((s) => s.frameStatus === 'approved' && s.frameEligibility.allowed).length

  const downloadedCount = batch?.downloadedMediaCount ?? framesGenerated + brollCompleted

  return {
    images: {
      name: 'images',
      label: 'Geração de imagens',
      status:
        framesApproved >= totalScenes && totalScenes > 0
          ? 'completed'
          : batch?.status === 'running' && batch.currentPhase === 'generating'
            ? 'active'
            : batch?.status === 'paused'
              ? 'paused'
              : 'idle',
      activeCount: batch?.status === 'running' && batch.currentPhase === 'generating' ? 1 : 0,
      queuedCount: Math.max(0, totalScenes - framesGenerated),
      completedCount: framesGenerated,
      failedCount: framesRejected,
      pausedCount: 0,
      totalCount: totalScenes,
      currentSceneIds: [],
      detailLabel:
        framesApproved >= totalScenes && totalScenes > 0
          ? `${framesApproved}/${totalScenes} frames concluídos`
          : `${framesGenerated}/${totalScenes} gerados · ${Math.max(0, totalScenes - framesGenerated)} pendente(s)`,
      updatedAt: nowIso,
    },
    qc: {
      name: 'qc',
      label: 'Controle de qualidade',
      status:
        framesApproved >= totalScenes && totalScenes > 0
          ? 'completed'
          : batch?.status === 'running' &&
            (batch.currentPhase === 'qc_reviewing' || batch.currentPhase === 'evaluating_existing')
            ? 'active'
            : 'idle',
      activeCount: 0,
      queuedCount: framesPendingQc,
      completedCount: framesApproved,
      failedCount: framesRejected,
      pausedCount: 0,
      totalCount: totalScenes,
      currentSceneIds: [],
      detailLabel:
        framesPendingQc > 0
          ? `${framesPendingQc} frame(s) aguardando inspeção QC`
          : `${framesApproved}/${totalScenes} aprovados${framesRejected > 0 ? ` · ${framesRejected} reprovado(s)` : ''}`,
      updatedAt: nowIso,
    },
    brollVideos: {
      name: 'brollVideos',
      label: 'Vídeos Veo (B-roll)',
      status:
        totalBroll === 0
          ? 'idle'
          : brollGenerating > 0
            ? 'waiting_provider'
            : brollCompleted >= totalBroll
              ? 'completed'
              : batch?.status === 'running' &&
                  totalBroll - brollCompleted - brollPaused - brollErrors > 0
                ? 'active'
                : brollPaused > 0
                  ? 'paused'
                  : brollErrors > 0
                    ? 'error'
                    : 'idle',
      activeCount: brollGenerating,
      queuedCount: Math.max(0, totalBroll - brollCompleted - brollGenerating - brollPaused),
      completedCount: brollCompleted,
      failedCount: brollErrors,
      pausedCount: brollPaused,
      totalCount: totalBroll,
      currentSceneIds: [],
      detailLabel:
        totalBroll === 0
          ? 'Sem cenas B-roll narrativas'
          : `${brollCompleted}/${totalBroll} concluídos${brollPaused > 0 ? ` · ${brollPaused} em reconciliação/pausa` : ''}`,
      updatedAt: nowIso,
    },
    downloads: {
      name: 'downloads',
      label: 'Download e validação',
      status: batch?.status === 'completed' ? 'completed' : 'idle',
      activeCount: 0,
      queuedCount: 0,
      completedCount: downloadedCount,
      failedCount: 0,
      pausedCount: 0,
      totalCount: Math.max(downloadedCount, totalScenes + totalBroll),
      currentSceneIds: [],
      detailLabel: `${downloadedCount} mídia(s) validada(s) em disco`,
      updatedAt: nowIso,
    },
    ltxPrep: {
      name: 'ltxPrep',
      label: 'Preparo LTX-2.3',
      status: ltxTotal === 0 ? 'idle' : ltxReady >= ltxTotal ? 'completed' : 'idle',
      activeCount: 0,
      queuedCount: Math.max(0, ltxTotal - ltxReady),
      completedCount: ltxReady,
      failedCount: 0,
      pausedCount: 0,
      totalCount: ltxTotal,
      currentSceneIds: [],
      detailLabel:
        ltxTotal === 0
          ? 'Sem cenas de performance'
          : `${ltxReady}/${ltxTotal} performance(s) pronta(s) p/ GPU`,
      updatedAt: nowIso,
    },
  }
}

const QUEUE_ORDER: Array<{
  key: SceneFrameBatchQueueName
  shortTitle: string
  icon: (className: string) => ReactNode
}> = [
    { key: 'images', shortTitle: 'Imagens', icon: (cls) => <ImageIcon className={cls} /> },
    { key: 'qc', shortTitle: 'Qualidade (QC)', icon: (cls) => <ShieldCheck className={cls} /> },
    { key: 'brollVideos', shortTitle: 'Vídeos Veo', icon: (cls) => <Video className={cls} /> },
    { key: 'downloads', shortTitle: 'Downloads', icon: (cls) => <Download className={cls} /> },
    { key: 'ltxPrep', shortTitle: 'Preparo LTX-2.3', icon: (cls) => <Mic className={cls} /> },
  ]

export function StudioUnifiedBrollBatchPanel({
  batch,
  sceneVms,
  busy,
  onStartAll,
  onPause,
  onResume,
  onCancel,
  alwaysShowWhenHasBroll = true,
}: StudioUnifiedBrollBatchPanelProps) {
  const [nowMs, setNowMs] = useState(() => Date.now())
  const isRunning = batch?.status === 'running'
  const isPaused = batch?.status === 'paused' || batch?.status === 'waiting_human_approval'

  useEffect(() => {
    if (!isRunning) return
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 1_000)
    return () => window.clearInterval(timer)
  }, [isRunning])

  const brollVms = sceneVms.filter((s) => s.category === 'NARRATIVE_BROLL')
  const hasBroll = brollVms.length > 0

  if (!batch && (!alwaysShowWhenHasBroll || !hasBroll)) {
    return null
  }

  const queues = batch?.queues ?? buildFallbackQueues(batch, sceneVms)
  const watchdogJobs = batch?.remoteWatchdogJobs ?? []
  const reconcilingJobs = batch?.remoteReconcilingJobs ?? []

  const totalBroll = batch?.brollTotalScenes ?? brollVms.length
  const brollFramesApproved =
    batch?.brollFramesApprovedCount ??
    brollVms.filter((s) => s.frameStatus === 'approved' && s.frameEligibility.allowed).length
  const brollFramesPending =
    batch?.brollFramesPendingCount ?? Math.max(0, totalBroll - brollFramesApproved)
  const brollVideosCompleted =
    batch?.brollVideosCompletedCount ??
    brollVms.filter((s) => Boolean(s.latestVideo) && s.videoStatus !== 'rejected').length

  const elapsedSec = (() => {
    if (!batch) return 0
    const baseMs = batch.elapsedMs || 0
    if (batch.status === 'running' && batch.lastResumedAt) {
      const parsed = Date.parse(batch.lastResumedAt)
      if (Number.isFinite(parsed) && nowMs > parsed) {
        return Math.max(0, Math.round((baseMs + (nowMs - parsed)) / 1000))
      }
    }
    return Math.max(0, Math.round(baseMs / 1000))
  })()

  const statusMeta = !batch
    ? { label: 'Pronto para automação', tone: 'neutral' as const }
    : batch.status === 'running'
      ? { label: 'Filas ativas', tone: 'active' as const }
      : batch.status === 'completed'
        ? { label: 'Concluído', tone: 'success' as const }
        : batch.status === 'paused'
          ? { label: 'Pausado', tone: 'warning' as const }
          : batch.status === 'waiting_human_approval'
            ? { label: 'Aguardando intervenção', tone: 'warning' as const }
            : batch.status === 'cancelled'
              ? { label: 'Cancelado', tone: 'neutral' as const }
              : { label: 'Com erro', tone: 'danger' as const }

  const reconcilingSceneNums = new Set(
    reconcilingJobs.filter((r) => r.kind === 'broll_video').map((r) => r.sceneNumber),
  )
  const pausedOrErrorItems = batch
    ? Object.values(batch.items).filter(
      (it) =>
        it.category === 'NARRATIVE_BROLL' &&
        (it.videoStatus === 'paused_needs_intervention' || it.videoStatus === 'error') &&
        !reconcilingSceneNums.has(it.sceneNumber) &&
        it.lastVideoError,
    )
    : []

  const hasRemainingWork =
    brollFramesPending > 0 ||
    brollVideosCompleted < totalBroll ||
    sceneVms.some((s) => s.frameStatus !== 'approved')

  return (
    <div
      data-testid="unified-broll-batch-panel"
      className="mt-3.5 rounded-xl border border-border-soft bg-elevated/45 p-3.5"
    >
      {/* Cabeçalho: Motor multi-fila + Controles */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {/* Visual Renaissance H1: nome da tarefa em linguagem de produção; a cadeia técnica foi para "Detalhes técnicos". */}
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-text">
              <Video className="h-3.5 w-3.5 text-accent" />
              Geração automática das cenas
            </span>
            <StudioStatusBadge
              compact
              label={statusMeta.label}
              tone={statusMeta.tone}
              pulsing={isRunning}
            />
          </div>
          <p
            className="mt-1 truncate text-[11px] text-muted"
            title={
              batch?.currentStageLabel
                ? formatAiStudioUserFacingError(batch.currentStageLabel, batch.currentStageLabel)
                : 'Cada etapa anda sozinha: uma cena esperando não trava as outras.'
            }
          >
            {batch?.currentStageLabel
              ? formatAiStudioUserFacingError(batch.currentStageLabel, batch.currentStageLabel)
              : `Um clique gera os quadros que faltam, confere a qualidade, cria os vídeos das ${totalBroll} cenas narrativas e prepara as performances.`}
          </p>
          {batch?.status === 'paused' && batch.nextAutoResumeAt ? (
            <p className="mt-1 text-[11px] font-medium text-warning">
              Retomada automática agendada (tentativa {batch.autoResumeAttempts ?? 1}) — jobs remotos e mídias salvas preservados.
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {isRunning ? (
            <>
              <StudioButton
                variant="secondary"
                size="xs"
                testId="unified-batch-pause"
                loading={busy}
                onClick={onPause}
              >
                <Pause className="h-3 w-3" />
                Pausar
              </StudioButton>
              <StudioButton
                variant="danger"
                size="xs"
                testId="unified-batch-cancel"
                loading={busy}
                onClick={onCancel}
              >
                <Square className="h-3 w-3" />
                Cancelar
              </StudioButton>
            </>
          ) : isPaused ? (
            <>
              <StudioButton
                variant="primary"
                size="xs"
                testId="unified-batch-resume"
                loading={busy}
                onClick={onResume}
              >
                <Play className="h-3 w-3" />
                Retomar
              </StudioButton>
              <StudioButton
                variant="danger"
                size="xs"
                testId="unified-batch-cancel"
                loading={busy}
                onClick={onCancel}
              >
                Cancelar
              </StudioButton>
            </>
          ) : onStartAll && hasRemainingWork ? (
            <StudioButton
              variant="subtle"
              size="xs"
              testId="unified-batch-start"
              loading={busy}
              onClick={onStartAll}
            >
              <Sparkles className="h-3 w-3" />
              Iniciar cadeia automática
            </StudioButton>
          ) : null}
        </div>
      </div>

      {/* Grade das 5 filas independentes com progresso individual */}
      <div
        data-testid="independent-queues-grid"
        className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5"
      >
        {QUEUE_ORDER.map(({ key, shortTitle, icon }) => {
          const lane = queues[key]
          const visual = queueStatusVisual(lane.status, key)
          const denom = Math.max(1, lane.totalCount)
          const pct =
            lane.totalCount > 0
              ? Math.min(100, Math.round((lane.completedCount / denom) * 100))
              : lane.status === 'completed'
                ? 100
                : 0
          const countDisplay =
            key === 'downloads'
              ? `${lane.completedCount}${lane.activeCount > 0 ? ` (+${lane.activeCount})` : ''}`
              : `${lane.completedCount}/${lane.totalCount}`

          return (
            <div
              key={key}
              data-testid={`queue-lane-${key}`}
              className={`rounded-lg border px-2.5 py-2 transition-colors ${lane.status === 'active'
                  ? 'border-accent/40 bg-accent/5'
                  : lane.status === 'waiting_provider'
                    ? 'border-warning/35 bg-warning/5'
                    : lane.status === 'error'
                      ? 'border-danger/35 bg-danger/5'
                      : 'border-border-soft bg-surface/65'
                }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-semibold text-text">
                  {icon(
                    `h-3.5 w-3.5 shrink-0 ${lane.status === 'active'
                      ? 'text-accent'
                      : lane.status === 'completed'
                        ? 'text-success'
                        : lane.status === 'waiting_provider'
                          ? 'text-warning'
                          : 'text-muted-2'
                    }`,
                  )}
                  <span className="truncate">{shortTitle}</span>
                </span>
                <StudioStatusBadge
                  compact
                  label={visual.label}
                  tone={visual.tone}
                  pulsing={visual.pulsing}
                />
              </div>

              <div className="mt-2">
                <StudioProgressBar
                  percent={pct}
                  tone={
                    lane.status === 'completed'
                      ? 'success'
                      : lane.status === 'error'
                        ? 'danger'
                        : lane.status === 'waiting_provider'
                          ? 'warning'
                          : 'active'
                  }
                  size="xs"
                  valueLabel={countDisplay}
                />
              </div>

              <p
                className="mt-1.5 truncate text-[10px] text-muted"
                title={lane.detailLabel}
              >
                {lane.detailLabel}
              </p>
            </div>
          )
        })}
      </div>

      {/* Visual Renaissance H1: acompanhamento de trabalhos remotos fica recolhido em "Detalhes técnicos". */}
      {watchdogJobs.length > 0 || reconcilingJobs.length > 0 || batch?.providerMaxConcurrency ? (
      <details data-testid="technical-queue-details" className="group mt-2.5 rounded-lg border border-border-soft bg-surface/40 px-3 py-2">
        <summary className="cursor-pointer select-none text-[11px] font-medium text-muted hover:text-text">
          Detalhes técnicos
          {watchdogJobs.length + reconcilingJobs.length > 0
            ? ` · ${watchdogJobs.length + reconcilingJobs.length} trabalho(s) remoto(s) acompanhado(s)`
            : ''}
        </summary>
        <p className="mt-2 text-[11px] text-muted-2">
          Cadeia: Imagens → QC → Veo → Download → LTX-2.3
          {batch?.providerMaxConcurrency
            ? ` · FlowPilot: ${batch.providerMaxConcurrency} sessão ativa · QC/Downloads/LTX paralelos`
            : ''}
        </p>
      {/* Monitoramento remoto Watchdog (jobs ativos no Veo / Google Flow sem duplicação) */}
      {watchdogJobs.length > 0 ? (
        <div
          data-testid="watchdog-active-jobs"
          className="mt-2.5 rounded-lg border border-accent/25 bg-surface/75 px-3 py-2 text-[11px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-text">
              <Radio className="h-3.5 w-3.5 text-accent" />
              Watchdog ativo ({watchdogJobs.length} job remoto monitorado sem duplicação)
            </span>
            <span className="text-[10px] text-muted-2">
              Consulta remota individual · demais filas independentes
            </span>
          </div>
          <div className="mt-1.5 space-y-1">
            {watchdogJobs.slice(0, 3).map((wj) => {
              const liveElapsed = (() => {
                const startMs = Date.parse(wj.submittedAt)
                if (isRunning && Number.isFinite(startMs) && nowMs > startMs) {
                  return Math.max(wj.elapsedSec, Math.round((nowMs - startMs) / 1000))
                }
                return wj.elapsedSec
              })()
              const maxMin = Math.max(1, Math.round(wj.timeoutMs / 60_000))
              return (
                <div
                  key={wj.providerJobId}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted"
                >
                  <span className="truncate">
                    <strong className="text-text">{wj.sceneId}</strong> ·{' '}
                    {wj.model || (wj.kind === 'broll_video' ? 'Veo' : 'Google Flow')}
                    {wj.recoveredFromUncertain ? ' · reconciliado' : ''}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-2">
                    {formatDurationHuman(liveElapsed)} / máx. {maxMin}m ·{' '}
                    <code className="text-[10px]">{wj.providerJobId}</code>
                  </span>
                </div>
              )
            })}
          </div>
        </div>
      ) : null}

      {/* Reconciliação periódica automática de jobs remotos no Google Flow (sem travar a fila Veo) */}
      {reconcilingJobs.length > 0 ? (
        <div
          data-testid="remote-reconciling-jobs"
          className="mt-2.5 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-[11px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-warning">
              <Radio className="h-3.5 w-3.5 animate-pulse text-warning" />
              Reconciliação automática no Google Flow ({reconcilingJobs.length} job remoto)
            </span>
            <span className="text-[10px] text-muted-2">
              Consulta periódica sem duplicar · fila Veo e demais cenas continuam normalmente
            </span>
          </div>
          <div className="mt-1.5 space-y-1">
            {reconcilingJobs.slice(0, 4).map((rj) => {
              const stateLabel =
                rj.state === 'processing'
                  ? 'Em processamento no Flow'
                  : rj.state === 'completed'
                    ? 'Concluído (baixando)'
                    : rj.state === 'not_found'
                      ? 'Confirmado ausente (reenfileirado)'
                      : rj.state === 'definitively_failed'
                        ? 'Falha confirmada (reenfileirado)'
                        : 'Aguardando confirmação no Flow'
              return (
                <div
                  key={rj.requestId}
                  className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted"
                  title={rj.summary}
                >
                  <span className="truncate">
                    <strong className="text-text">{rj.sceneId}</strong> · {stateLabel}
                    {rj.attempts > 0 ? ` · ${rj.attempts} verificação(ões)` : ''}
                  </span>
                  {rj.providerJobId ? (
                    <code className="shrink-0 text-[10px] text-muted-2">{rj.providerJobId}</code>
                  ) : null}
                </div>
              )
            })}
          </div>
        </div>
      ) : null}
      </details>
      ) : null}

      {/* Rodapé compacto: métricas operacionais + tempo + consumo real */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border-soft/80 pt-2 text-[11px] text-muted">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            Frames:{' '}
            <strong className="tabular-nums text-text">
              {batch?.approvedCount ?? queues.qc.completedCount}/{batch?.totalTargets ?? queues.images.totalCount}
            </strong>{' '}
            aprovados
          </span>
          {totalBroll > 0 ? (
            <span>
              Cenas narrativas:{' '}
              <strong className="tabular-nums text-success">
                {brollVideosCompleted}/{totalBroll}
              </strong>{' '}
              vídeos
            </span>
          ) : null}
          {(batch?.recoveredJobsCount ?? 0) > 0 ? (
            <span className="text-accent">
              <strong>{batch?.recoveredJobsCount}</strong> vídeo(s) recuperado(s) automaticamente
            </span>
          ) : null}
          {batch?.status === 'completed' ? (
            <span className="inline-flex items-center gap-1 text-success">
              <CheckCircle2 className="h-3 w-3" />
              Todas as filas concluídas
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-4 tabular-nums">
          <span>
            Tempo: <strong className="text-text">{elapsedSec > 0 ? formatDurationHuman(elapsedSec) : '0s'}</strong>
          </span>
          <span>
            Consumo:{' '}
            <strong className="text-text">
              {batch
                ? (batch.startedWithFreeModality || batch.startedWithFreeVideoModality) &&
                  batch.creditsUsedInBatch === 0
                  ? '0 créd. (gratuito)'
                  : formatCredits(batch.creditsUsedInBatch)
                : '0 créd.'}
            </strong>
          </span>
        </div>
      </div>

      {/* Diagnóstico claro de cenas B-roll pausadas/com erro sem travar as demais filas */}
      {pausedOrErrorItems.length > 0 ? (
        <div className="mt-2 rounded-lg border border-warning/30 bg-warning/10 px-3 py-2 text-[11px] text-warning">
          <div className="flex items-center gap-1.5 font-medium">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {pausedOrErrorItems.length} vídeo(s) B-roll pausado(s) ou com erro (demais filas preservadas):
          </div>
          <ul className="mt-1 space-y-0.5 text-text/85">
            {pausedOrErrorItems.slice(0, 3).map((it) => {
              const cleanErr = formatAiStudioUserFacingError(
                it.lastVideoError,
                it.lastVideoError || 'Vídeo pausado aguardando atenção.',
              )
              return (
                <li key={it.sceneNumber} className="truncate" title={cleanErr}>
                  <strong>{it.sceneId}</strong>: {cleanErr}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </div>
  )
}
