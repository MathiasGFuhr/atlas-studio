import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Image as ImageIcon,
  Pause,
  Play,
  Radio,
  Sparkles,
  Square,
  Video,
} from 'lucide-react'
import type { ComfySceneBatchRecord } from '@shared/aiStudio/comfySceneBatch'
import type { SceneFrameBatchRecord } from '@shared/aiStudio/ipcTypes'
import type {
  ProductionStoryboardPhaseState,
  ProductionVideoPipelineBreakdown,
} from '@shared/aiStudio/storyboardPhaseMachine'
import { formatAiStudioUserFacingError } from '@shared/userFacingError'
import { StudioButton, StudioProgressBar, StudioStatusBadge, type StudioTone } from './studioDesign'
import {
  formatCredits,
  formatDurationHuman,
  type StudioSceneViewModel,
} from './studioDomain'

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
  if (!batch && !storyboardPhaseState && (!alwaysShowWhenHasBroll || !hasScenes)) {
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

  const phase1Pct =
    phase1.required > 0
      ? Math.min(100, Math.round((phase1.approved / phase1.required) * 100))
      : phase1.barrierSatisfied
        ? 100
        : 0
  const phase2Pct =
    totalVideos > 0
      ? Math.min(100, Math.round((approvedVideos / totalVideos) * 100))
      : phase1.barrierSatisfied
        ? 100
        : 0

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

  const phase1ActiveFocus = !phase1.barrierSatisfied && isRunning
  const phase2ActiveFocus = phase1.barrierSatisfied && !allVideosDone && (isRunning || activeVideos > 0)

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

  return (
    <div
      data-testid="unified-broll-batch-panel"
      className="mt-4 rounded-xl border border-border-soft bg-elevated/45 p-4"
    >
      {/* Cabeçalho: título operacional + controles de execução */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-text">
              <Video className="h-4 w-4 text-accent" />
              Acompanhamento do Storyboard
            </span>
            <StudioStatusBadge
              compact
              label={headerBadge.label}
              tone={headerBadge.tone}
              pulsing={headerBadge.pulsing}
            />
          </div>
          <p
            className="mt-1 truncate text-xs text-muted"
            title={
              phaseState?.barrier.summary ||
              batch?.currentStageLabel ||
              'Primeiro todas as imagens obrigatórias, depois todos os vídeos (Google Flow e ComfyUI em paralelo).'
            }
          >
            {phaseState
              ? `${phaseState.phaseLabel} — ${phaseState.barrier.satisfied ? phaseState.videos.statusLabel : phaseState.barrier.summary}`
              : batch?.currentStageLabel
                ? formatAiStudioUserFacingError(batch.currentStageLabel, batch.currentStageLabel)
                : 'Primeiro todas as imagens obrigatórias; com 100% aprovadas, os vídeos iniciam automaticamente.'}
          </p>
          {batch?.status === 'paused' && batch.nextAutoResumeAt ? (
            <p className="mt-1 text-xs font-medium text-warning">
              Retomada automática agendada (tentativa {batch.autoResumeAttempts ?? 1}) — imagens aprovadas e trabalhos remotos preservados.
            </p>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {isRunning ? (
            <>
              <StudioButton
                variant="secondary"
                size="xs"
                testId="unified-batch-pause"
                loading={busy}
                onClick={onPause}
              >
                <Pause className="h-3.5 w-3.5" />
                Pausar
              </StudioButton>
              <StudioButton
                variant="danger"
                size="xs"
                testId="unified-batch-cancel"
                loading={busy}
                onClick={onCancel}
              >
                <Square className="h-3.5 w-3.5" />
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
                <Play className="h-3.5 w-3.5" />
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
              <Sparkles className="h-3.5 w-3.5" />
              Iniciar geração automática
            </StudioButton>
          ) : null}
        </div>
      </div>

      {/* Estrutura limpa em 2 fases explícitas: FASE 1 — IMAGENS → FASE 2 — VÍDEOS */}
      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
        {/* FASE 1 — IMAGENS */}
        <section
          data-testid="storyboard-phase-1-images"
          className={`rounded-xl border p-3.5 transition-colors ${
            phase1ActiveFocus
              ? 'border-accent/45 bg-surface/80'
              : phase1.blocked > 0 && !phase1.barrierSatisfied
                ? 'border-danger/35 bg-surface/70'
                : 'border-border-soft bg-surface/65'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text">
              <ImageIcon
                className={`h-3.5 w-3.5 shrink-0 ${
                  phase1.barrierSatisfied
                    ? 'text-success'
                    : phase1ActiveFocus
                      ? 'text-accent'
                      : 'text-muted'
                }`}
              />
              FASE 1 — IMAGENS
            </h3>
            <StudioStatusBadge
              compact
              label={phase1Badge.label}
              tone={phase1Badge.tone}
              pulsing={phase1Badge.pulsing}
            />
          </div>

          <div className="mt-2.5">
            <StudioProgressBar
              percent={phase1Pct}
              tone={
                phase1.barrierSatisfied
                  ? 'success'
                  : phase1.blocked > 0
                    ? 'danger'
                    : 'active'
              }
              size="xs"
              valueLabel={`${phase1.approved}/${phase1.required}`}
            />
          </div>

          {phase1.barrierSatisfied ? (
            <p className="mt-2.5 text-xs text-text tabular-nums">
              Concluída: <strong className="text-success">{phase1.approved}/{phase1.required}</strong>.
              {phase1.exempt > 0 ? (
                <span className="ml-1.5 text-muted">
                  ({phase1.exempt} cena(s) sem imagem obrigatória)
                </span>
              ) : null}
            </p>
          ) : (
            <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Imagens necessárias</dt>
                <dd className="font-semibold text-text tabular-nums">{phase1.required}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Geradas</dt>
                <dd className="font-semibold text-text tabular-nums">{phase1.generated}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Aprovadas</dt>
                <dd className="font-semibold text-success tabular-nums">{phase1.approved}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Em avaliação</dt>
                <dd className="font-semibold text-text tabular-nums">{phase1.evaluating}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Em correção</dt>
                <dd
                  className={`font-semibold tabular-nums ${
                    phase1.correcting > 0 ? 'text-warning' : 'text-text'
                  }`}
                >
                  {phase1.correcting}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">Aguardando geração</dt>
                <dd className="font-semibold text-text tabular-nums">
                  {phase1.awaiting + phase1.generating}
                </dd>
              </div>
            </dl>
          )}
        </section>

        {/* FASE 2 — VÍDEOS */}
        <section
          data-testid="storyboard-phase-2-videos"
          className={`rounded-xl border p-3.5 transition-colors ${
            phase2ActiveFocus
              ? 'border-accent/45 bg-surface/80'
              : 'border-border-soft bg-surface/65'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-text">
              <Video
                className={`h-3.5 w-3.5 shrink-0 ${
                  allVideosDone
                    ? 'text-success'
                    : phase2ActiveFocus
                      ? 'text-accent'
                      : 'text-muted'
                }`}
              />
              FASE 2 — VÍDEOS
            </h3>
            <StudioStatusBadge
              compact
              label={phase2Badge.label}
              tone={phase2Badge.tone}
              pulsing={phase2Badge.pulsing}
            />
          </div>

          <div className="mt-2.5">
            <StudioProgressBar
              percent={phase2Pct}
              tone={allVideosDone ? 'success' : phase1.barrierSatisfied ? 'active' : 'neutral'}
              size="xs"
              valueLabel={`${approvedVideos}/${totalVideos}`}
            />
          </div>

          {!phase1.barrierSatisfied ? (
            <div className="mt-2.5 space-y-1.5 text-xs">
              <p className="font-medium text-text">Aguardando conclusão das imagens.</p>
              <div className="space-y-1 text-muted">
                <p data-testid="storyboard-phase-2-flow" className="truncate">
                  <strong className="text-text">Google Flow:</strong>{' '}
                  {formatVideoEngineSummary(flowVideos, false, 'flow')}
                </p>
                <p data-testid="storyboard-phase-2-comfy" className="truncate">
                  <strong className="text-text">ComfyUI:</strong>{' '}
                  {formatVideoEngineSummary(comfyVideos, false, 'comfy')}
                </p>
              </div>
            </div>
          ) : (
            <div className="mt-2.5 space-y-1.5 text-xs">
              <p className="font-medium text-text">
                {allVideosDone
                  ? 'Concluída.'
                  : phaseState?.videos.statusLabel ||
                    (isRunning || flowVideos.generating > 0 || comfyVideos.generating > 0
                      ? 'Em andamento.'
                      : 'Pronto para iniciar vídeos.')}
              </p>
              <div className="space-y-1 text-muted">
                <p data-testid="storyboard-phase-2-flow" className="flex items-center gap-1.5 truncate tabular-nums">
                  <Video className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <strong className="text-text">Google Flow:</strong>
                  <span className="truncate">
                    {formatVideoEngineSummary(flowVideos, true, 'flow')}
                  </span>
                </p>
                <p data-testid="storyboard-phase-2-comfy" className="flex items-center gap-1.5 truncate tabular-nums">
                  <Cpu className="h-3.5 w-3.5 shrink-0 text-muted" />
                  <strong className="text-text">ComfyUI:</strong>
                  <span className="truncate">
                    {formatVideoEngineSummary(comfyVideos, true, 'comfy')}
                  </span>
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Diagnóstico claro de imagens irrecuperáveis bloqueando a barreira (sem falso alarme em auto-correção) */}
      {(() => {
        const unrecoverableBlocked = phase1.blockedScenes.filter((b) => !b.recoverable)
        if (unrecoverableBlocked.length === 0 || phase1.barrierSatisfied) return null
        return (
          <div
            data-testid="storyboard-barrier-blocked-alert"
            className="mt-3 rounded-xl border border-danger/35 bg-danger/10 px-3.5 py-2.5 text-xs text-text"
          >
            <div className="flex items-center gap-1.5 font-semibold text-danger">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {unrecoverableBlocked.length} cena(s) impedindo a liberação dos vídeos (nenhuma GPU contratada):
            </div>
            <ul className="mt-1.5 space-y-1 text-text">
              {unrecoverableBlocked.slice(0, 4).map((b) => (
                <li key={b.sceneNumber} className="truncate" title={b.reason}>
                  <strong>{b.sceneId}</strong>: {b.reason}
                </li>
              ))}
            </ul>
          </div>
        )
      })()}

      {/* Diagnóstico claro de cenas B-roll pausadas/com erro sem travar as demais filas */}
      {pausedOrErrorVideos.length > 0 ? (
        <div className="mt-3 rounded-xl border border-warning/35 bg-warning/10 px-3.5 py-2.5 text-xs text-text">
          <div className="flex items-center gap-1.5 font-semibold text-warning">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {pausedOrErrorVideos.length} vídeo(s) Google Flow pausado(s) ou com erro:
          </div>
          <ul className="mt-1.5 space-y-1 text-text">
            {pausedOrErrorVideos.slice(0, 3).map((it) => {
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

      {/* Watchdog e Reconciliação recolhidos em "Detalhes técnicos" */}
      {watchdogJobs.length > 0 || reconcilingJobs.length > 0 || batch?.providerMaxConcurrency ? (
        <details
          data-testid="technical-queue-details"
          className="group mt-3 rounded-xl border border-border-soft bg-surface/50 px-3.5 py-2.5"
        >
          <summary className="cursor-pointer select-none text-xs font-medium text-muted hover:text-text">
            Detalhes técnicos
            {watchdogJobs.length + reconcilingJobs.length > 0
              ? ` · ${watchdogJobs.length + reconcilingJobs.length} trabalho(s) remoto(s) acompanhado(s)`
              : ''}
          </summary>
          <p className="mt-2 text-xs text-muted">
            Fluxo por produção: Fase 1 (Imagens + QC + preparo local) → Barreira → Fase 2 (Google Flow + ComfyUI em paralelo).
            {batch?.providerMaxConcurrency
              ? ` · FlowPilot: ${batch.providerMaxConcurrency} raia(s) ativa(s).`
              : ''}
          </p>

          {watchdogJobs.length > 0 ? (
            <div
              data-testid="watchdog-active-jobs"
              className="mt-2.5 rounded-lg border border-border-soft bg-surface/80 px-3 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-text">
                  <Radio className="h-3.5 w-3.5 text-accent" />
                  Watchdog ativo ({watchdogJobs.length} job remoto monitorado sem duplicação)
                </span>
                <span className="text-xs text-muted">Consulta remota individual</span>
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
                      className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted"
                    >
                      <span className="truncate">
                        <strong className="text-text">{wj.sceneId}</strong> ·{' '}
                        {wj.model || (wj.kind === 'broll_video' ? 'Veo' : 'Google Flow')}
                        {wj.recoveredFromUncertain ? ' · reconciliado' : ''}
                      </span>
                      <span className="shrink-0 tabular-nums text-muted">
                        {formatDurationHuman(liveElapsed)} / máx. {maxMin}m ·{' '}
                        <code className="text-xs">{wj.providerJobId}</code>
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          ) : null}

          {reconcilingJobs.length > 0 ? (
            <div
              data-testid="remote-reconciling-jobs"
              className="mt-2.5 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-warning">
                  <Radio className="h-3.5 w-3.5 text-warning" />
                  Reconciliação automática no Google Flow ({reconcilingJobs.length} job remoto)
                </span>
                <span className="text-xs text-muted">Consulta periódica sem duplicar</span>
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
                      className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted"
                      title={rj.summary}
                    >
                      <span className="truncate">
                        <strong className="text-text">{rj.sceneId}</strong> · {stateLabel}
                        {rj.attempts > 0 ? ` · ${rj.attempts} verificação(ões)` : ''}
                      </span>
                      {rj.providerJobId ? (
                        <code className="shrink-0 text-xs text-muted">{rj.providerJobId}</code>
                      ) : null}
                    </div>
                  )
                })}
              </div>
            </div>
          ) : null}
        </details>
      ) : null}

      {/* Rodapé compacto: resumo tabular + tempo + consumo real */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border-soft/80 pt-2.5 text-xs text-muted">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span>
            Imagens:{' '}
            <strong className="tabular-nums text-text">
              {phase1.approved}/{phase1.required}
            </strong>
          </span>
          {totalVideos > 0 ? (
            <span>
              Vídeos:{' '}
              <strong className="tabular-nums text-text">
                {approvedVideos}/{totalVideos}
              </strong>
            </span>
          ) : null}
          {(batch?.recoveredJobsCount ?? 0) > 0 ? (
            <span className="text-accent">
              <strong className="tabular-nums">{batch?.recoveredJobsCount}</strong> mídia(s) recuperada(s)
            </span>
          ) : null}
          {allVideosDone ? (
            <span className="inline-flex items-center gap-1 text-success">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Storyboard concluído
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
    </div>
  )
}
