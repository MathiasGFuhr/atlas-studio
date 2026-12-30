import type { EditorAiUsage } from '../../../shared/editor/editorAiUsage'
/**
 * Executor da edição do clipe inteiro em etapas.
 *
 * Roda dentro de UM turno do chat (um botão de parar, um projeto por vez), mas abre uma
 * sessão nova do provedor por etapa através do motor agêntico existente (`runTurn`). Não há
 * segundo orquestrador: aqui só ficam a ordem das etapas, a persistência e o relato final.
 */

import {
  buildStageBriefing,
  buildStagedEditPlan,
  buildStagedPlanningBriefing,
  describeStagedEditOutcome,
  describeStagedEditPlan,
  nextStagedEditStage,
  parseLowestCreativeScore,
  stageLabel,
  type StagedEditJob,
} from '../../../shared/editor/stagedEdit'
import { auditDirectorTemporalReview, type DirectorTemporalReview } from '../../../shared/creativeEngine/directorTemporalReview'
import { CREATIVE_TARGET_SCORE } from '../../../shared/editor/creativeExcellence'
import type { ChatTurnExecutionContext, ChatTurnOutcome } from './EditorChatTurnManager'
import type { EditorStageContext } from '../../../shared/editor/agenticChatContext'
import type { StagedEditJobStore } from './StagedEditJobStore'
import type { VideoUniquenessAudit } from '../../../shared/editor/videoUniqueness'

/** Sessão inicial e uma continuação por trecho ou por revisão ainda incompleta. */
const MAX_PASSES_PER_RUN = 2
/** O refinamento insiste mais: nota abaixo da meta ou repetição de outro vídeo pedem nova passagem. */
const MAX_REFINEMENT_PASSES = 3
/** Mensagem do broker para `SESSION_TOOL_CALL_LIMIT_EXCEEDED` (chega resumida na telemetria). */
const TOOL_LIMIT_RE = /Limite de execução desta sessão atingido/i

export interface StagedEditRunnerDeps {
  store: StagedEditJobStore
  /** Observador opcional, sem autoridade sobre o job. */
  onCheckpoint?: (job: StagedEditJob, boundary: 'working' | 'terminal') => void
  getTimelineVersion: () => number | null
  getPreviewTarget: () => { revision: number; durationSec: number; fps: number; requireAudio: boolean } | null
  /** Salva a timeline atual antes da primeira alteração e devolve o id do snapshot. */
  saveInitialSnapshot: (jobId: string) => string | null
  /** Compara a montagem atual com os outros vídeos do Atlas. */
  auditUniqueness?: () => VideoUniquenessAudit | null
  recordAssistant: (message: { turnId: string; text: string; error?: string | null; cancelled?: boolean; aiUsage?: EditorAiUsage }) => void
  /** Um turno do motor agêntico. `label` nulo = não gravar a resposta no histórico. */
  runTurn: (
    ctx: ChatTurnExecutionContext,
    input: { briefing: string; userText: string; readOnly: boolean; label: string | null; stage: EditorStageContext },
  ) => Promise<ChatTurnOutcome>
}

export type StagedEditRunInput =
  | { kind: 'start'; projectId: string; request: string; durationSec: number }
  | { kind: 'resume'; job: StagedEditJob; note: string }

function childContext(
  ctx: ChatTurnExecutionContext,
  suffix: string,
  prefix: string,
  delta: ChatTurnExecutionContext['delta'],
): ChatTurnExecutionContext {
  return {
    ...ctx,
    // Sufixo próprio: a bolha pendente do turno só some quando a resposta final é gravada.
    turnId: `${ctx.turnId}:${suffix}`,
    stage: (stage, message) => ctx.stage(stage, message ? `${prefix} · ${message}` : prefix),
    delta,
  }
}

export async function runStagedEdit(
  deps: StagedEditRunnerDeps,
  ctx: ChatTurnExecutionContext,
  input: StagedEditRunInput,
): Promise<ChatTurnOutcome> {
  const runTurn: StagedEditRunnerDeps['runTurn'] = async (turnCtx, turnInput) => {
    try {
      const outcome = await deps.runTurn(turnCtx, turnInput)
      return ctx.signal.aborted ? { ...outcome, status: 'cancelled' } : outcome
    } catch (error) {
      return {
        status: ctx.signal.aborted ? 'cancelled' : 'error',
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }
  const failBeforeStart = (error: string, aiUsage?: EditorAiUsage): ChatTurnOutcome => {
    deps.recordAssistant({ turnId: ctx.turnId, text: '', error, aiUsage })
    return { status: 'error', error }
  }

  const checkpoint = (job: StagedEditJob, boundary: 'working' | 'terminal') => {
    try { deps.onCheckpoint?.(job,boundary) } catch { /* checkpoint derivado nunca derruba o Editor */ }
  }
  let job: StagedEditJob
  if (input.kind === 'start') {
    const planning = await runTurn(childContext(ctx, 'plano', 'Planejando as etapas', () => undefined), {
      briefing: buildStagedPlanningBriefing(input.durationSec),
      userText: input.request,
      readOnly: true,
      label: null,
      stage: { kind: 'planning', startSec: 0, endSec: input.durationSec },
    })
    const planningUsage = planning.result?.aiUsage as EditorAiUsage | undefined
    if (planning.status === 'cancelled') {
      const text = 'Planejamento interrompido. Nada foi alterado na timeline.'
      deps.recordAssistant({ turnId: ctx.turnId, text, cancelled: true, aiUsage: planningUsage })
      return { status: 'cancelled', text }
    }
    if (planning.status === 'error') {
      return failBeforeStart(planning.error || 'Não foi possível planejar a edição em etapas.', planningUsage)
    }
    if (planning.result?.mcpAttached !== true) {
      return failBeforeStart(
        'As ferramentas de edição não estão conectadas a este provedor, então a edição em etapas não pode começar. Nada foi alterado.',
        planningUsage,
      )
    }
    const jobId = `staged_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
    const now = new Date().toISOString()
    job = deps.store.save({
      schemaVersion: 1,
      jobId,
      projectId: input.projectId,
      status: 'running',
      request: input.request,
      notes: [],
      ...buildStagedEditPlan(planning.text ?? '', input.durationSec),
      durationSec: input.durationSec,
      initialSnapshotId: deps.saveInitialSnapshot(jobId),
      lastTurnId: ctx.turnId,
      createdAt: now,
      updatedAt: now,
    })
    const planText = describeStagedEditPlan(job)
    ctx.delta(planText)
    deps.recordAssistant({ turnId: `${ctx.turnId}:plano`, text: planText, aiUsage: planningUsage })
  } else {
    const note = input.note.trim()
    job = deps.store.save({
      ...input.job,
      status: 'running',
      notes: note ? [...input.job.notes, note].slice(-5) : input.job.notes,
      lastTurnId: ctx.turnId,
    })
  }

  /**
   * O cancelamento libera o chat antes de o provedor encerrar. Se outro turno já assumiu a
   * edição nesse intervalo, este não grava mais nada por cima.
   */
  checkpoint(job, 'working')
  const persist = (boundary: 'working' | 'terminal' = 'working') => {
    if (deps.store.get(job.projectId)?.lastTurnId === ctx.turnId) {
      job = deps.store.save(job)
      checkpoint(job, boundary)
    }
  }

  const toolsInvoked: unknown[] = []
  const startVersion = deps.getTimelineVersion()
  let providerInfo: Record<string, unknown> = {}
  let interrupted = false
  const auditPreview = (): DirectorTemporalReview | null => {
    const target = deps.getPreviewTarget()
    return target ? auditDirectorTemporalReview({
      ...target,
      editorProjectId: job.projectId,
      receipts: job.previewReceipts ?? [],
    }) : null
  }

  const checkUniqueness = (): string[] => {
    try {
      const audit = deps.auditUniqueness?.()
      job.uniqueness = audit ? { comparedVideos: audit.comparedVideos, repeats: audit.collisions.map((c) => c.message) } : null
    } catch {
      job.uniqueness = null
    }
    return job.uniqueness?.repeats ?? []
  }

  for (let stage = nextStagedEditStage(job); stage && !interrupted; stage = nextStagedEditStage(job)) {
    const label = stageLabel(job, stage)
    ctx.delta(`\n\n${label} · ${stage.title}\n`)
    stage.status = 'running'
    stage.error = null
    stage.hitToolLimit = false
    stage.fromVersion ??= deps.getTimelineVersion()
    const isFinalReview = stage.kind === 'final_review'
    let previewReview = isFinalReview && job.previewReceipts?.length ? auditPreview() : null

    const maxPasses = stage.kind === 'refinement' ? MAX_REFINEMENT_PASSES : MAX_PASSES_PER_RUN
    for (let pass = 1; pass <= maxPasses; pass += 1) {
      if (ctx.signal.aborted) {
        interrupted = true
        break
      }
      const continuation = stage.passes > 0
      stage.passes += 1
      persist()

      const outcome = await runTurn(childContext(ctx, `etapa-${stage.index + 1}-${stage.passes}`, label, ctx.delta), {
        briefing: buildStageBriefing(job, stage, continuation, previewReview?.uncoveredRanges,
          stage.kind === 'refinement' ? checkUniqueness() : []),
        userText: job.request,
        readOnly: Boolean(continuation && previewReview && !previewReview.complete),
        label,
        stage: { kind: stage.kind, startSec: stage.startSec, endSec: stage.endSec, objective: stage.objective },
      })
      const tools = Array.isArray(outcome.result?.toolsInvoked)
        ? (outcome.result.toolsInvoked as Array<{ status?: string; summary?: string }>)
        : []
      toolsInvoked.push(...tools)
      stage.toolCalls += tools.length
      stage.toVersion = deps.getTimelineVersion()
      if (outcome.text?.trim()) stage.summary = outcome.text.trim().slice(0, 700)
      const lowestScore = stage.kind === 'refinement' ? parseLowestCreativeScore(outcome.text) : null
      const { providerUsed, modelUsed } = outcome.result ?? {}
      if (providerUsed) providerInfo = { providerUsed, modelUsed }

      const receipts = [...(job.previewReceipts ?? []), ...(outcome.previewReceipts ?? [])]
      // Somente renders desta revisão e inspeções vinculadas podem contribuir para a auditoria.
      const revision = deps.getPreviewTarget()?.revision
      if (revision != null) {
        const hashes = new Set(receipts.filter(r => r.toolName === 'render_timeline_proxy' &&
          r.timelineRevision === revision && r.editorProjectId === job.projectId).map(r => r.previewSha256))
        job.previewReceipts = receipts.filter(r => r.editorProjectId === job.projectId && Boolean(r.previewSha256) &&
          hashes.has(r.previewSha256) && (r.toolName === 'inspect_render' ||
            (r.toolName === 'render_timeline_proxy' && r.timelineRevision === revision)))
      } else {
        job.previewReceipts = receipts
      }
      if (outcome.status === 'cancelled') {
        stage.status = 'pending'
        interrupted = true
        break
      }
      if (outcome.status === 'error') {
        stage.status = 'failed'
        stage.error = outcome.error || 'Falha desconhecida.'
        interrupted = true
        break
      }
      stage.hitToolLimit = tools.some((t) => t.status === 'error' && TOOL_LIMIT_RE.test(t.summary ?? ''))
      if (isFinalReview) {
        previewReview = auditPreview()
        if (previewReview?.complete) break
      } else if (!stage.hitToolLimit && (lowestScore === null || lowestScore >= CREATIVE_TARGET_SCORE) &&
        (stage.kind !== 'refinement' || checkUniqueness().length === 0)) {
        break
      }
    }
    if (!interrupted && isFinalReview && !previewReview?.complete) {
      stage.status = 'failed'
      const gaps = previewReview?.uncoveredRanges.map((range) => `${range.startSec.toFixed(1)}–${range.endSec.toFixed(1)} s`)
      stage.error = gaps?.length
        ? `Prévia da revisão atual ainda precisa de inspeção em ${gaps.join(', ')}.`
        : 'A evidência de inspeção da prévia da revisão atual está pendente.'
      interrupted = true
    }
    if (stage.status === 'running') stage.status = interrupted ? 'pending' : 'done'
    persist()
  }

  job.status = nextStagedEditStage(job) ? 'paused' : 'completed'
  if (job.status === 'completed') checkUniqueness()
  persist('terminal')

  const text = describeStagedEditOutcome(job)
  const cancelled = ctx.signal.aborted
  deps.recordAssistant({ turnId: ctx.turnId, text, cancelled })
  return {
    status: cancelled ? 'cancelled' : 'completed',
    text,
    result: {
      ...providerInfo,
      appliedToProject: deps.getTimelineVersion() !== startVersion,
      toolsInvoked,
      resolvedIntent: 'direction',
      stagedEdit: { jobId: job.jobId, status: job.status },
    },
  }
}
