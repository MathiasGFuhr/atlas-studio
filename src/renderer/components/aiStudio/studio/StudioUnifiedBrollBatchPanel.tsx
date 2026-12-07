import { useEffect, useState } from 'react'
import { Pause, Play } from 'lucide-react'
import type { ComfySceneBatchRecord } from '@shared/aiStudio/comfySceneBatch'
import type { SceneFrameBatchRecord } from '@shared/aiStudio/ipcTypes'
import type {
  ProductionStoryboardPhaseState,
  ProductionVideoPipelineBreakdown,
} from '@shared/aiStudio/storyboardPhaseMachine'
import { formatAiStudioUserFacingError } from '@shared/userFacingError'
import { StudioButton, type StudioTone } from './studioDesign'
import {
  formatCredits,
  formatDurationHuman,
  type StudioSceneViewModel,
} from './studioDomain'
import { AttentionLine, ProgressRail, toneTextClass } from './studioScoreParts'

const PHASE_ROW =
  'grid grid-cols-[7rem_minmax(5rem,13rem)_3.5rem_minmax(0,1fr)] items-center gap-4 border-b border-border py-1.5'

export interface StudioUnifiedBrollBatchPanelProps {
  batch: SceneFrameBatchRecord | null
  sceneVms: StudioSceneViewModel[]
  storyboardPhaseState?: ProductionStoryboardPhaseState | null
  comfySceneBatch?: ComfySceneBatchRecord | null
  busy: boolean
  onStartAll?: () => void
  onPause: () => void
  onResume: () => void
  onCancel: () => void
  /** Quando true, exibe sempre que houver cenas ou lote salvo (topo do Storyboard e Produção de Mídia). */
  alwaysShowWhenHasBroll?: boolean
  /** Resumo em duas colunas. Só mostra os controles do lote se a tela passar `onStartAll`. */
  summary?: boolean
}

interface Phase1ImageView {
  required: number
  exempt: number
  generated: number
  approved: number
  evaluating: number
  correcting: number
  generating: number
  awaiting: number
  blocked: number
  barrierSatisfied: boolean
  blockedScenes: Array<{ sceneNumber: number; sceneId: string; reason: string; recoverable?: boolean }>
}

function buildPhase1Fallback(
  batch: SceneFrameBatchRecord | null,
  sceneVms: StudioSceneViewModel[],
): Phase1ImageView {
  const required = batch?.totalTargets ?? sceneVms.length
  const generated =
    batch?.generatedCount ?? sceneVms.filter((s) => Boolean(s.latestFrame)).length
  const approved =
    batch?.approvedCount ??
    sceneVms.filter((s) => s.frameStatus === 'approved' && s.frameEligibility.allowed).length
  const evaluating = sceneVms.filter((s) => s.frameStatus === 'pending').length
  const correcting =
    batch?.rejectedCount ?? sceneVms.filter((s) => s.frameStatus === 'rejected').length
  const generating = batch
    ? Object.values(batch.items).filter((it) => it.status === 'generating').length
    : 0
  const awaiting = Math.max(0, required - approved - evaluating - correcting - generating)
  return {
    required,
    exempt: 0,
    generated,
    approved,
    evaluating,
    correcting,
    generating,
    awaiting,
    blocked: 0,
    barrierSatisfied: required > 0 && approved >= required,
    blockedScenes: [],
  }
}

function buildFlowVideosFallback(
  batch: SceneFrameBatchRecord | null,
  sceneVms: StudioSceneViewModel[],
): ProductionVideoPipelineBreakdown {
  const brolls = sceneVms.filter((s) => s.category === 'NARRATIVE_BROLL')
  const total = batch?.brollTotalScenes ?? brolls.length
  const approved =
    batch?.brollVideosCompletedCount ??
    brolls.filter((s) => Boolean(s.latestVideo) && s.videoStatus === 'approved').length
  const generating =
    batch?.brollVideosGeneratingCount ??
    brolls.filter((s) => s.videoStatus === 'running').length
  const paused = batch?.brollVideosPausedCount ?? 0
  const failed = batch?.brollVideosErrorCount ?? 0
  const prepared = Math.max(
    0,
    (batch?.brollFramesApprovedCount ??
      brolls.filter((s) => s.frameStatus === 'approved' && s.frameEligibility.allowed).length) -
      approved -
      generating -
      paused -
      failed,
  )
  return {
    total,
    prepared,
    submitted: 0,
    generating,
    downloaded: approved,
    approved,
    paused,
    failed,
  }
}

function buildComfyVideosFallback(
  batch: SceneFrameBatchRecord | null,
  sceneVms: StudioSceneViewModel[],
  comfySceneBatch: ComfySceneBatchRecord | null | undefined,
): ProductionVideoPipelineBreakdown {
  const perfs = sceneVms.filter(
    (s) => s.category === 'VOCAL_PERFORMANCE' || s.category === 'INSTRUMENTAL_PERFORMANCE',
  )
  const total = comfySceneBatch?.totalCount ?? batch?.ltxTotalPerformanceScenes ?? perfs.length
  const approved =
    comfySceneBatch?.completedCount ??
    perfs.filter((s) => Boolean(s.latestVideo) && s.videoStatus === 'approved').length
  const generating =
    comfySceneBatch?.activeGeneratingCount ??
    perfs.filter((s) => s.videoStatus === 'running').length
  const submitted =
    comfySceneBatch && (comfySceneBatch.status === 'running' || comfySceneBatch.status === 'queued')
      ? comfySceneBatch.queuedCount
      : 0
  const paused = comfySceneBatch?.pausedCount ?? 0
  const failed = comfySceneBatch?.failedCount ?? 0
  const preparedFrames =
    batch?.ltxReadyScenesCount ??
    perfs.filter((s) => s.frameStatus === 'approved' && s.frameEligibility.allowed).length
  const prepared = Math.max(0, preparedFrames - approved - generating - submitted - paused - failed)
  return {
    total,
    prepared,
    submitted,
    generating,
    downloaded: approved,
    approved,
    paused,
    failed,
  }
}

function formatVideoEngineSummary(
  progress: ProductionVideoPipelineBreakdown,
  barrierSatisfied: boolean,
  engine: 'flow' | 'comfy',
): string {
  if (progress.total === 0) {
    return engine === 'flow'
      ? 'Nenhuma cena B-roll prevista neste storyboard.'
      : 'Nenhuma cena de performance prevista neste storyboard.'
  }
  if (progress.approved >= progress.total) {
    return `Concluído (${progress.approved}/${progress.total} aprovados).`
  }
  if (!barrierSatisfied) {
    const parts: string[] = []
    if (progress.approved > 0) parts.push(`${progress.approved} preservado(s)`)
    if (progress.generating > 0) parts.push(`${progress.generating} remoto(s) ativo(s)`)
    if (progress.prepared > 0) {
      parts.push(
        engine === 'comfy'
          ? `${progress.prepared} preparado(s) localmente`
          : `${progress.prepared} preparado(s)`,
      )
    }
    return parts.length > 0
      ? `Aguardando conclusão das imagens · ${parts.join(' · ')}`
      : 'Aguardando conclusão das imagens.'
  }

  const details: string[] = []
  if (progress.prepared > 0) details.push(`${progress.prepared} preparado(s)`)
  if (progress.submitted > 0) details.push(`${progress.submitted} enviado(s)`)
  if (progress.generating > 0) details.push(`${progress.generating} em geração`)
  if (progress.downloaded > progress.approved) {
    details.push(`${progress.downloaded} baixado(s)`)
  }
  details.push(`${progress.approved}/${progress.total} aprovado(s)`)
  if (progress.paused > 0) details.push(`${progress.paused} pausado(s)`)
  if (progress.failed > 0) details.push(`${progress.failed} com atenção`)
  return details.join(' · ')
}

export function StudioUnifiedBrollBatchPanel({
  batch,
  sceneVms,
  storyboardPhaseState,
  comfySceneBatch,
  busy,
  onStartAll,
  onPause,
  onResume,
  onCancel,
  alwaysShowWhenHasBroll = true,
  summary = false,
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

  const hasScenes = sceneVms.length > 0
  // Sem cenas e sem lote não há o que resumir, mesmo que o estado das fases já exista zerado.
  if (!batch && (!hasScenes || (!storyboardPhaseState && !alwaysShowWhenHasBroll))) {
    return null
  }

  const phaseState = storyboardPhaseState ?? batch?.storyboardPhaseState ?? null
  const phase1: Phase1ImageView = phaseState
    ? {
        required: phaseState.barrier.requiredImageScenesCount,
        exempt: phaseState.barrier.exemptScenesCount,
        generated: phaseState.barrier.imagesAvailableCount,
        approved: phaseState.barrier.imagesApprovedCount,
        evaluating: phaseState.barrier.imagesEvaluatingCount,
        correcting: phaseState.barrier.imagesCorrectingCount,
        generating: phaseState.barrier.imagesGeneratingCount,
        awaiting: phaseState.barrier.imagesWaitingGenerationCount,
        blocked: phaseState.barrier.imagesBlockedUnrecoverableCount,
        barrierSatisfied: phaseState.barrier.satisfied,
        blockedScenes: phaseState.barrier.blockedSceneDetails,
      }
    : buildPhase1Fallback(batch, sceneVms)

  const flowVideos: ProductionVideoPipelineBreakdown =
    phaseState?.videos.flow ?? buildFlowVideosFallback(batch, sceneVms)
  const comfyVideos: ProductionVideoPipelineBreakdown =
    phaseState?.videos.comfy ?? buildComfyVideosFallback(batch, sceneVms, comfySceneBatch)

  const totalVideos = flowVideos.total + comfyVideos.total
  const approvedVideos = flowVideos.approved + comfyVideos.approved
  const activeVideos =
    flowVideos.generating +
    flowVideos.submitted +
    comfyVideos.generating +
    comfyVideos.submitted
  const allVideosDone =
    phase1.barrierSatisfied && (totalVideos === 0 || approvedVideos >= totalVideos)

  const watchdogJobs = batch?.remoteWatchdogJobs ?? []
  const reconcilingJobs = batch?.remoteReconcilingJobs ?? []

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

  const phase1Badge: { label: string; tone: StudioTone; pulsing: boolean } =
    phase1.barrierSatisfied
      ? { label: 'Concluída', tone: 'success', pulsing: false }
      : phase1.blocked > 0 && !isRunning
        ? { label: 'Bloqueada', tone: 'danger', pulsing: false }
        : isPaused
          ? { label: 'Pausada', tone: 'warning', pulsing: false }
          : isRunning || phase1.generating > 0 || phase1.evaluating > 0
            ? { label: 'Em andamento', tone: 'active', pulsing: true }
            : { label: 'Pronta', tone: 'neutral', pulsing: false }

  const phase2Badge: { label: string; tone: StudioTone; pulsing: boolean } =
    !phase1.barrierSatisfied
      ? { label: 'Aguardando imagens', tone: 'neutral', pulsing: false }
      : allVideosDone
        ? { label: 'Concluída', tone: 'success', pulsing: false }
        : isPaused && activeVideos === 0
          ? { label: 'Pausada', tone: 'warning', pulsing: false }
          : activeVideos > 0 || isRunning
            ? { label: 'Em andamento', tone: 'active', pulsing: true }
            : flowVideos.failed + comfyVideos.failed > 0
              ? { label: 'Com atenção', tone: 'warning', pulsing: false }
              : { label: 'Liberada', tone: 'neutral', pulsing: false }

  const headerBadge: { label: string; tone: StudioTone; pulsing: boolean } =
    allVideosDone
      ? { label: 'Concluído', tone: 'success', pulsing: false }
      : !batch && !phaseState
        ? { label: 'Pronto', tone: 'neutral', pulsing: false }
        : batch?.status === 'cancelled'
          ? { label: 'Cancelado', tone: 'neutral', pulsing: false }
          : batch?.status === 'failed'
            ? { label: 'Com erro', tone: 'danger', pulsing: false }
            : isPaused
              ? {
                  label:
                    batch?.status === 'waiting_human_approval'
                      ? 'Aguardando intervenção'
                      : 'Pausado',
                  tone: 'warning',
                  pulsing: false,
                }
              : !phase1.barrierSatisfied
                ? isRunning
                  ? { label: 'Fase 1 · Imagens', tone: 'active', pulsing: true }
                  : { label: 'Fase 1 · Imagens', tone: 'neutral', pulsing: false }
                : activeVideos > 0 || isRunning
                  ? { label: 'Fase 2 · Vídeos', tone: 'active', pulsing: true }
                  : { label: 'Fase 2 · Vídeos', tone: 'neutral', pulsing: false }

  const reconcilingSceneNums = new Set(
    reconcilingJobs.filter((r) => r.kind === 'broll_video').map((r) => r.sceneNumber),
  )
  const pausedOrErrorVideos = batch
    ? Object.values(batch.items).filter(
        (it) =>
          it.category === 'NARRATIVE_BROLL' &&
          (it.videoStatus === 'paused_needs_intervention' || it.videoStatus === 'error') &&
          !reconcilingSceneNums.has(it.sceneNumber) &&
          it.lastVideoError,
      )
    : []

  const hasRemainingWork =
    !phase1.barrierSatisfied || approvedVideos < totalVideos

  const unrecoverableBlocked = phase1.barrierSatisfied
    ? []
    : phase1.blockedScenes.filter((b) => !b.recoverable)

  // Só as contagens que existem agora; zeros não viram informação.
  const phase1Parts = [
    phase1.generating > 0 ? `${phase1.generating} gerando` : null,
    phase1.evaluating > 0 ? `${phase1.evaluating} em avaliação` : null,
    phase1.correcting > 0 ? `${phase1.correcting} em correção` : null,
    phase1.awaiting > 0 ? `${phase1.awaiting} aguardando geração` : null,
    phase1.exempt > 0 ? `${phase1.exempt} sem imagem obrigatória` : null,
  ].filter(Boolean)

  const statusSentence = phaseState
    ? phaseState.barrier.satisfied
      ? phaseState.videos.statusLabel
      : phaseState.barrier.summary
    : batch?.currentStageLabel
      ? formatAiStudioUserFacingError(batch.currentStageLabel, batch.currentStageLabel)
      : 'Primeiro todas as imagens obrigatórias. Com 100% aprovadas, os vídeos iniciam automaticamente.'

  const creditsLabel = batch
    ? (batch.startedWithFreeModality || batch.startedWithFreeVideoModality) && batch.creditsUsedInBatch === 0
      ? '0 créd. (gratuito)'
      : formatCredits(batch.creditsUsedInBatch)
    : '0 créd.'

  const controls =
    isRunning || isPaused || (onStartAll && hasRemainingWork) ? (
      <span className="flex items-center gap-2">
              {isRunning ? (
                <StudioButton variant="secondary" size="xs" testId="unified-batch-pause" loading={busy} onClick={onPause}>
                  <Pause className="h-3.5 w-3.5" />
                  Pausar
                </StudioButton>
              ) : isPaused ? (
                <StudioButton variant="secondary" size="xs" testId="unified-batch-resume" loading={busy} onClick={onResume}>
                  <Play className="h-3.5 w-3.5" />
                  Retomar
                </StudioButton>
              ) : (
                <StudioButton variant="secondary" size="xs" testId="unified-batch-start" loading={busy} onClick={onStartAll}>
                  Iniciar geração automática
                </StudioButton>
              )}
              {isRunning || isPaused ? (
                <StudioButton variant="ghost" size="xs" testId="unified-batch-cancel" loading={busy} onClick={onCancel}>
                  Cancelar
                </StudioButton>
              ) : null}
            </span>
    ) : null

  return (
    <section data-testid="unified-broll-batch-panel" aria-label="Andamento da geração">
      {summary ? (
        <div className="grid gap-x-8 gap-y-3 pb-4 text-body-sm md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
          <div data-testid="storyboard-phase-1-images" className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 pb-1.5">
              <span className="font-semibold">Imagens</span>
              <span className="tabular-nums">
                {phase1.approved} de {phase1.required}
              </span>
            </div>
            <ProgressRail done={phase1.approved} total={phase1.required} label="Imagens aprovadas" />
            <p className="pt-1.5 text-muted" title={statusSentence}>
              <span className={`font-medium ${toneTextClass(phase1Badge.tone)}`}>{phase1Badge.label}</span>
              {phase1Parts.length > 0 ? <span className="tabular-nums">. {phase1Parts.join(', ')}</span> : null}
            </p>
          </div>
          <div data-testid="storyboard-phase-2-videos" className="min-w-0">
            <div className="flex items-baseline justify-between gap-3 pb-1.5">
              <span className="font-semibold">Vídeos</span>
              <span className="tabular-nums">
                {approvedVideos} de {totalVideos}
              </span>
            </div>
            <ProgressRail done={approvedVideos} total={totalVideos} label="Vídeos aprovados" />
            <p className="pt-1.5 text-muted">
              <span className={`font-medium ${toneTextClass(phase2Badge.tone)}`}>{phase2Badge.label}</span>.{' '}
              <span
                data-testid="storyboard-phase-2-flow"
                className="tabular-nums"
                title={formatVideoEngineSummary(flowVideos, phase1.barrierSatisfied, 'flow')}
              >
                Google Flow {flowVideos.approved}/{flowVideos.total}
              </span>
              ,{' '}
              <span
                data-testid="storyboard-phase-2-comfy"
                className="tabular-nums"
                title={formatVideoEngineSummary(comfyVideos, phase1.barrierSatisfied, 'comfy')}
              >
                ComfyUI {comfyVideos.approved}/{comfyVideos.total}
              </span>
            </p>
          </div>
          <dl className="grid auto-rows-min grid-cols-[auto_auto] gap-x-4 gap-y-1 tabular-nums">
            <dt className="text-muted">Tempo do lote</dt>
            <dd className="text-right">{elapsedSec > 0 ? formatDurationHuman(elapsedSec) : '0s'}</dd>
            <dt className="text-muted">Consumo</dt>
            <dd className="text-right">{creditsLabel}</dd>
            {(batch?.recoveredJobsCount ?? 0) > 0 ? (
              <>
                <dt className="text-muted">Recuperadas</dt>
                <dd className="text-right">{batch?.recoveredJobsCount}</dd>
              </>
            ) : null}
            {onStartAll && controls ? <dd className="col-span-2 pt-1">{controls}</dd> : null}
          </dl>
        </div>
      ) : (
        <>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 pb-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-body-lg font-semibold">
            Imagens, depois vídeos
            <span className={`ml-3 text-body-sm font-medium ${toneTextClass(headerBadge.tone)}`}>
              {headerBadge.label}
            </span>
          </h3>
          <p className="truncate text-body-sm text-muted" title={statusSentence}>
            {statusSentence}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-4 text-body-sm tabular-nums text-muted">
          {(batch?.recoveredJobsCount ?? 0) > 0 ? (
            <span>
              <strong className="font-semibold text-text">{batch?.recoveredJobsCount}</strong> mídia(s) recuperada(s)
            </span>
          ) : null}
          <span>
            Tempo <strong className="font-semibold text-text">{elapsedSec > 0 ? formatDurationHuman(elapsedSec) : '0s'}</strong>
          </span>
          <span>
            Consumo <strong className="font-semibold text-text">{creditsLabel}</strong>
          </span>
          {controls}
        </div>
      </div>

      <div className="border-t border-border-strong text-body-sm">
        <div data-testid="storyboard-phase-1-images" className={PHASE_ROW}>
          <span className="font-semibold">Imagens</span>
          <ProgressRail done={phase1.approved} total={phase1.required} label="Imagens aprovadas" />
          <span className="tabular-nums">
            {phase1.approved}/{phase1.required}
          </span>
          <span className="min-w-0 text-muted">
            <span className={`font-medium ${toneTextClass(phase1Badge.tone)}`}>{phase1Badge.label}</span>
            {phase1Parts.length > 0 ? <span className="tabular-nums">. {phase1Parts.join(', ')}</span> : null}
          </span>
        </div>
        <div data-testid="storyboard-phase-2-videos" className={PHASE_ROW}>
          <span className="font-semibold">Vídeos</span>
          <ProgressRail done={approvedVideos} total={totalVideos} label="Vídeos aprovados" />
          <span className="tabular-nums">
            {approvedVideos}/{totalVideos}
          </span>
          <span className={`min-w-0 font-medium ${toneTextClass(phase2Badge.tone)}`}>{phase2Badge.label}</span>
        </div>
        {(
          [
            ['storyboard-phase-2-flow', 'Google Flow', flowVideos, 'flow'],
            ['storyboard-phase-2-comfy', 'ComfyUI', comfyVideos, 'comfy'],
          ] as const
        ).map(([testId, label, progress, engine]) => (
          <div key={testId} data-testid={testId} className={PHASE_ROW}>
            <span className="pl-4 text-muted">{label}</span>
            <ProgressRail done={progress.approved} total={progress.total} label={`Vídeos aprovados no ${label}`} />
            <span className="tabular-nums text-muted">
              {progress.approved}/{progress.total}
            </span>
            <span className="min-w-0 tabular-nums text-muted">
              {formatVideoEngineSummary(progress, phase1.barrierSatisfied, engine)}
            </span>
          </div>
        ))}
      </div>
        </>
      )}

      {batch?.status === 'paused' && batch.nextAutoResumeAt ? (
        <p className="pt-2 text-body-sm text-caution">
          Retomada automática agendada (tentativa {batch.autoResumeAttempts ?? 1}). Imagens aprovadas e trabalhos remotos preservados.
        </p>
      ) : null}

      {unrecoverableBlocked.length > 0 ? (
        <AttentionLine tone="danger" testId="storyboard-barrier-blocked-alert">
          <span className="font-semibold">
            {unrecoverableBlocked.length} cena(s) impedindo a liberação dos vídeos. Nenhuma GPU foi contratada.
          </span>
          <ul className="mt-1 text-muted">
            {unrecoverableBlocked.slice(0, 4).map((b) => (
              <li key={b.sceneNumber} title={b.reason}>
                <strong className="font-semibold text-text">{b.sceneId}</strong>: {b.reason}
              </li>
            ))}
          </ul>
        </AttentionLine>
      ) : null}

      {pausedOrErrorVideos.length > 0 ? (
        <AttentionLine tone="caution">
          <span className="font-semibold">
            {pausedOrErrorVideos.length} vídeo(s) do Google Flow pausado(s) ou com erro
          </span>
          <ul className="mt-1 text-muted">
            {pausedOrErrorVideos.slice(0, 3).map((it) => {
              const cleanErr = formatAiStudioUserFacingError(
                it.lastVideoError,
                it.lastVideoError || 'Vídeo pausado aguardando atenção.',
              )
              return (
                <li key={it.sceneNumber} title={cleanErr}>
                  <strong className="font-semibold text-text">{it.sceneId}</strong>: {cleanErr}
                </li>
              )
            })}
          </ul>
        </AttentionLine>
      ) : null}

      {watchdogJobs.length > 0 || reconcilingJobs.length > 0 || batch?.providerMaxConcurrency ? (
        <details data-testid="technical-queue-details" className="py-2 text-xs text-muted">
          <summary className="w-fit cursor-pointer select-none font-medium hover:text-text">
            Detalhes técnicos
            {watchdogJobs.length + reconcilingJobs.length > 0
              ? `, ${watchdogJobs.length + reconcilingJobs.length} trabalho(s) remoto(s) acompanhado(s)`
              : ''}
          </summary>
          <p className="mt-2 max-w-[90ch]">
            A produção gera e avalia todas as imagens, prepara os vídeos localmente e só então envia ao Google Flow e ao
            ComfyUI em paralelo.
            {batch?.providerMaxConcurrency ? ` FlowPilot com ${batch.providerMaxConcurrency} raia(s) ativa(s).` : ''}
          </p>

          {watchdogJobs.length > 0 ? (
            <div data-testid="watchdog-active-jobs" className="mt-3">
              <div className="font-medium text-text">
                Watchdog ativo: {watchdogJobs.length} job remoto monitorado sem duplicação
              </div>
              {watchdogJobs.slice(0, 3).map((wj) => {
                const startMs = Date.parse(wj.submittedAt)
                const liveElapsed =
                  isRunning && Number.isFinite(startMs) && nowMs > startMs
                    ? Math.max(wj.elapsedSec, Math.round((nowMs - startMs) / 1000))
                    : wj.elapsedSec
                const maxMin = Math.max(1, Math.round(wj.timeoutMs / 60_000))
                return (
                  <div key={wj.providerJobId} className="flex flex-wrap justify-between gap-2 border-b border-border py-1">
                    <span className="truncate">
                      <strong className="font-semibold text-text">{wj.sceneId}</strong>{' '}
                      {wj.model || (wj.kind === 'broll_video' ? 'Veo' : 'Google Flow')}
                      {wj.recoveredFromUncertain ? ', reconciliado' : ''}
                    </span>
                    <span className="shrink-0 tabular-nums">
                      {formatDurationHuman(liveElapsed)} de no máximo {maxMin}m <code>{wj.providerJobId}</code>
                    </span>
                  </div>
                )
              })}
            </div>
          ) : null}

          {reconcilingJobs.length > 0 ? (
            <div data-testid="remote-reconciling-jobs" className="mt-3">
              <div className="font-medium text-caution">
                Reconciliação automática no Google Flow: {reconcilingJobs.length} job remoto, consulta periódica sem duplicar
              </div>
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
                    title={rj.summary}
                    className="flex flex-wrap justify-between gap-2 border-b border-border py-1"
                  >
                    <span className="truncate">
                      <strong className="font-semibold text-text">{rj.sceneId}</strong> {stateLabel}
                      {rj.attempts > 0 ? `, ${rj.attempts} verificação(ões)` : ''}
                    </span>
                    {rj.providerJobId ? <code className="shrink-0">{rj.providerJobId}</code> : null}
                  </div>
                )
              })}
            </div>
          ) : null}
        </details>
      ) : null}
    </section>
  )
}
