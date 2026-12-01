/**
 * Recuperação de performance vocal reprovada no Atlas LipSync QC — planejamento puro (sem I/O, sem GPU).
 *
 * Fluxo: intervalo problemático → causa provável → conferência do áudio enviado, offsets, duração e FPS →
 * estratégia (prompt e/ou parâmetros) → nova versão → nova avaliação → seleção da versão aprovada.
 *
 * Garantias:
 * - Só reprovação com evidência (perfil calibrado para o modelo) leva a regenerar; inconclusivo, falha do avaliador
 *   ou não avaliado vão para revisão humana, nunca para nova geração automática.
 * - Nenhuma estratégia é repetida para a mesma cena; esgotada a escada (ou o teto de tentativas) → revisão humana.
 * - Entrada técnica inconsistente (áudio/duração/offset/FPS) é corrigida antes: regenerar com a mesma entrada errada
 *   não resolve.
 * - Execução real exige QC em `enforce` validado E autorização de GPU paga; até lá o plano é só registrado.
 * - Versões anteriores nunca são apagadas nem substituídas; a seleção escolhe entre versões existentes.
 */

import type { LipSyncQcEvaluation, LipSyncQcFindingCode, LipSyncQcProbableCause, LipSyncQcStatus } from './lipSyncQc'
import { diagnoseLipSyncFindings, effectiveLipSyncQcStatus } from './lipSyncQc'

export type LipSyncRecoveryStrategy =
  /** Aplica o motor especializado de performance (o prompt atual ainda é o antigo) + nova seed. */
  | 'specialized_prompt_new_seed'
  /** Mesmo prompt (já especializado), nova seed: deslocamento/articulação vieram da amostragem do modelo. */
  | 'same_prompt_new_seed'

export type LipSyncRecoveryDecision = 'no_action' | 'regenerate' | 'fix_inputs_first' | 'human_review'

export interface LipSyncRecoveryTechnicalInputs {
  /** Duração do WAV de geração enviado (s). */
  generationAudioSec: number | null
  /** Duração injetada no workflow (`floor(áudio)+1`). */
  injectedDurationSec: number | null
  /** Duração do vídeo baixado (s). */
  videoDurationSec: number | null
  syncOffsetSec: number | null
  fps: number | null
  /** Deriva entre a faixa de áudio do vídeo e o WAV de geração (ms), medida no QC técnico. */
  audioDriftMs: number | null
}

export interface LipSyncRecoveryAttempt {
  assetVersion: number
  strategy: LipSyncRecoveryStrategy | 'initial'
  lipSyncStatus: LipSyncQcStatus
}

export interface LipSyncRecoveryInputCheck {
  check: 'audio_present' | 'injected_duration_covers_audio' | 'video_duration' | 'sync_offset' | 'fps' | 'audio_drift'
  ok: boolean
  detail: string
}

export interface LipSyncRecoveryPlan {
  decision: LipSyncRecoveryDecision
  reason: string
  probableCause: LipSyncQcProbableCause
  problematicIntervals: Array<{ startSec: number; endSec: number; code: LipSyncQcFindingCode }>
  inputChecks: LipSyncRecoveryInputCheck[]
  strategy: LipSyncRecoveryStrategy | null
  promptAction: 'apply_specialized_engine' | 'keep_current' | null
  parameterAction: 'new_seed' | null
  attemptsUsed: number
  maxAttempts: number
  requiresPaidGpu: boolean
  /** true só quando QC em `enforce` validado + GPU autorizada + decisão `regenerate`. */
  executableNow: boolean
  blockers: string[]
}

export const LIPSYNC_RECOVERY_DEFAULT_MAX_ATTEMPTS = 2
const MAX_AUDIO_DRIFT_MS = 80
const MAX_SYNC_OFFSET_SEC = 1.5

export function checkLipSyncRecoveryInputs(t: LipSyncRecoveryTechnicalInputs): LipSyncRecoveryInputCheck[] {
  const checks: LipSyncRecoveryInputCheck[] = []
  const audio = t.generationAudioSec
  checks.push({
    check: 'audio_present',
    ok: audio != null && audio > 0.2,
    detail: audio != null ? `WAV de geração ${audio.toFixed(2)} s` : 'WAV de geração ausente',
  })
  if (audio != null && t.injectedDurationSec != null)
    checks.push({
      check: 'injected_duration_covers_audio',
      ok: t.injectedDurationSec + 1e-6 >= audio,
      detail: `duração injetada ${t.injectedDurationSec} s × áudio ${audio.toFixed(2)} s`,
    })
  if (audio != null && t.videoDurationSec != null && t.fps)
    checks.push({
      check: 'video_duration',
      // O vídeo é cortado na duração do áudio; tolera 2 quadros.
      ok: t.videoDurationSec + 2 / t.fps >= audio,
      detail: `vídeo ${t.videoDurationSec.toFixed(2)} s × áudio ${audio.toFixed(2)} s`,
    })
  if (t.syncOffsetSec != null)
    checks.push({
      check: 'sync_offset',
      ok: t.syncOffsetSec >= 0 && t.syncOffsetSec <= MAX_SYNC_OFFSET_SEC,
      detail: `syncOffsetSec ${t.syncOffsetSec}`,
    })
  if (t.fps != null)
    checks.push({ check: 'fps', ok: t.fps >= 23.9 && t.fps <= 30.1, detail: `${t.fps} fps` })
  if (t.audioDriftMs != null)
    checks.push({
      check: 'audio_drift',
      ok: Math.abs(t.audioDriftMs) <= MAX_AUDIO_DRIFT_MS,
      detail: `deriva ${t.audioDriftMs} ms (limite ${MAX_AUDIO_DRIFT_MS})`,
    })
  return checks
}

/** Escada de estratégias por causa; cada degrau é usado no máximo uma vez por cena. */
function strategyLadder(cause: LipSyncQcProbableCause, promptAlreadySpecialized: boolean): LipSyncRecoveryStrategy[] {
  switch (cause) {
    case 'singer_not_singing':
    case 'weak_articulation_or_model_limit':
      return promptAlreadySpecialized ? ['same_prompt_new_seed'] : ['specialized_prompt_new_seed', 'same_prompt_new_seed']
    case 'lip_timing_offset':
      return promptAlreadySpecialized ? ['same_prompt_new_seed'] : ['same_prompt_new_seed', 'specialized_prompt_new_seed']
    default:
      return []
  }
}

export function planLipSyncRecovery(input: {
  evaluation: Pick<LipSyncQcEvaluation, 'status' | 'findings' | 'profileCalibrated' | 'mode' | 'diagnosis'> | null
  /** Origem do prompt da versão avaliada (`qcReport.promptProvenance.source`). */
  promptSource: string | null
  technical: LipSyncRecoveryTechnicalInputs
  previousAttempts: LipSyncRecoveryAttempt[]
  enforcementValidated: boolean
  paidGpuAuthorized: boolean
  maxAttempts?: number
}): LipSyncRecoveryPlan {
  const maxAttempts = input.maxAttempts ?? LIPSYNC_RECOVERY_DEFAULT_MAX_ATTEMPTS
  const attemptsUsed = input.previousAttempts.filter((a) => a.strategy !== 'initial').length
  const ev = input.evaluation
  const status: LipSyncQcStatus = ev ? effectiveLipSyncQcStatus(ev) : 'not_evaluated'
  const findings = ev?.findings ?? []
  const diagnosis = ev?.diagnosis ?? diagnoseLipSyncFindings(findings, status)
  const problematicIntervals = findings
    .filter((f) => f.severity === 'fail' || f.severity === 'warn')
    .map((f) => ({ startSec: f.startSec, endSec: f.endSec, code: f.code }))
  const inputChecks = checkLipSyncRecoveryInputs(input.technical)
  const base = {
    probableCause: diagnosis.probableCause,
    problematicIntervals,
    inputChecks,
    attemptsUsed,
    maxAttempts,
  }
  const idle = (decision: LipSyncRecoveryDecision, reason: string): LipSyncRecoveryPlan => ({
    ...base,
    decision,
    reason,
    strategy: null,
    promptAction: null,
    parameterAction: null,
    requiresPaidGpu: false,
    executableNow: false,
    blockers: [],
  })

  if (status === 'approved') return idle('no_action', 'Lipsync aprovado.')
  if (status !== 'rejected')
    return idle(
      status === 'not_evaluated' || status === 'regenerating' ? 'no_action' : 'human_review',
      `Resultado ${status}: sem evidência suficiente, nenhuma regeneração automática.`,
    )
  if (!ev?.profileCalibrated)
    return idle('human_review', 'Reprovação sem perfil calibrado para este modelo: decisão fica com a revisão humana.')

  const failedChecks = inputChecks.filter((c) => !c.ok)
  if (failedChecks.length > 0)
    return idle(
      'fix_inputs_first',
      `Entrada técnica inconsistente (${failedChecks.map((c) => c.check).join(', ')}): corrigir áudio/duração/offset antes de gerar de novo.`,
    )

  if (diagnosis.probableCause === 'mouth_hidden_or_face_lost' || diagnosis.probableCause === 'none')
    return idle('human_review', diagnosis.recommendedAction || 'Causa não tratável por nova geração automática.')

  const specialized = input.promptSource === 'specialized_at_dispatch' || input.promptSource === 'stored_specialized'
  const used = new Set(input.previousAttempts.map((a) => a.strategy))
  const next = strategyLadder(diagnosis.probableCause, specialized).find((s) => !used.has(s)) ?? null
  if (!next || attemptsUsed >= maxAttempts)
    return idle(
      'human_review',
      `Estratégias esgotadas (${attemptsUsed}/${maxAttempts} tentativas): registrar como limitação do modelo e pedir revisão humana.`,
    )

  const blockers: string[] = []
  if (!input.enforcementValidated || ev.mode !== 'enforce')
    blockers.push('Atlas LipSync QC em modo observação: correção automática ainda não ativada.')
  if (!input.paidGpuAuthorized) blockers.push('Regeneração exige autorização de GPU paga.')
  return {
    ...base,
    decision: 'regenerate',
    reason: diagnosis.recommendedAction,
    strategy: next,
    promptAction: next === 'specialized_prompt_new_seed' ? 'apply_specialized_engine' : 'keep_current',
    parameterAction: 'new_seed',
    requiresPaidGpu: true,
    executableNow: blockers.length === 0,
    blockers,
  }
}

export interface LipSyncVersionCandidate {
  assetVersion: number
  approvalStatus: string
  lipSyncStatus: LipSyncQcStatus
  lockedByHuman?: boolean
}

/**
 * Versão a usar: aprovação humana travada vence; depois a mais recente com lipsync aprovado e sem reprovação
 * técnica/visual; senão mantém a ativa atual (null). Nunca apaga nem substitui arquivos.
 */
export function selectApprovedLipSyncVersion(candidates: LipSyncVersionCandidate[]): number | null {
  const human = candidates.filter((c) => c.lockedByHuman && c.approvalStatus === 'approved')
  if (human.length) return Math.max(...human.map((c) => c.assetVersion))
  const ok = candidates.filter((c) => c.lipSyncStatus === 'approved' && c.approvalStatus !== 'rejected')
  return ok.length ? Math.max(...ok.map((c) => c.assetVersion)) : null
}
