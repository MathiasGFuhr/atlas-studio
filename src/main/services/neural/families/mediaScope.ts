/** Shared fences of the media family: ownership, environment, conflicts and request tags.
 * Everything here is a local read. */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { getDb } from '../../../db/database'
import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { defaultAiStudioAsyncJobManager } from '../../aiStudio/AiStudioAsyncJobManager'
import { getActiveElectronCentralBroker } from '../../aiStudio/mcp/atlasCentralBroker'
import { ownerStationGate } from '../../security/ownerStationGate'
import { requireNeuralEnabled } from '../NeuralAccessPolicy'
import { resolveNeuralOwner } from '../NeuralIdentity'
import { listNeuralScopeTargets, resolveNeuralTarget } from '../NeuralOwnership'
import type { AiStudioRun } from '../../../../shared/aiStudio/types'
import type { NeuralProductionScope } from '../../../../shared/neural/productionActions'
import { NeuralNoEffectError } from './types'

export const mediaHash = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')
export const onDisk = (file: string | null | undefined): boolean => {
  try { return !!file && fs.statSync(file).size > 0 } catch { return false }
}
export function refuse(message: string): never { throw new NeuralNoEffectError(message) }

/** The app and the UI share one in-memory orchestrator. Never build or import another instance:
 * its paused runs, batch runners and ComfyUI coordinator would be separate and could duplicate work. */
export async function sharedOrchestrator() {
  return (await import('../../../ipc/aiStudioHandlers')).getAiStudioOrchestrator()
}

export async function verifyMediaScope(scope: NeuralProductionScope) {
  await ownerStationGate.assertAllowed()
  requireNeuralEnabled(await resolveNeuralOwner(), scope.ownerUserId)
  return resolveNeuralTarget(listNeuralScopeTargets(scope.ownerUserId), 'project', scope.projectId)
}
export async function mediaRun(scope: NeuralProductionScope, runId: string): Promise<AiStudioRun> {
  const target = await verifyMediaScope(scope)
  const run = aiStudioRepository.getRun(runId)
  if (!run || run.id !== runId || run.ownerUserId !== scope.ownerUserId || run.projectId !== scope.projectId ||
      run.channelId !== target.channelId) refuse('Produção não encontrada neste projeto e nesta conta.')
  return run
}
export async function listMediaRuns(scope: NeuralProductionScope): Promise<AiStudioRun[]> {
  const target = await verifyMediaScope(scope)
  const rows = getDb().prepare(`SELECT id FROM ai_studio_runs WHERE owner_user_id = ? AND project_id = ? AND channel_id IS ?
    ORDER BY updated_at DESC LIMIT 4`).all(scope.ownerUserId, scope.projectId, target.channelId)
  return rows.map(r => aiStudioRepository.getRun(String(r.id))).filter((r): r is AiStudioRun => r !== null)
}

const on = (value: string | undefined): boolean => ['1', 'true'].includes((value ?? '').toLowerCase())
/** Conditions common to every action that starts generation. */
export function assertRunCanGenerate(run: AiStudioRun): void {
  const broker = getActiveElectronCentralBroker()
  if (!broker || broker.ownerKind !== 'electron_main' || !broker.url.startsWith('ipc:')) refuse('O aplicativo Atlas principal não está no controle das gerações.')
  if (on(process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS) || on(process.env.ATLAS_AI_STUDIO_MOCK_EXTERNAL)) refuse('Geração externa bloqueada neste ambiente.')
  if (run.autonomyLevel === 'autonomous_bounded') refuse('Produção no Modo Autônomo: quem conduz as gerações é o próprio Atlas.')
  if (!['planning', 'producing', 'review', 'recoverable_error'].includes(run.status)) refuse('A produção não está em uma etapa que permita gerar mídia.')
  if (run.lastCheckpointStep === 'paused_by_user' || run.productionState === 'paused') refuse('A produção está pausada. Retome-a antes de gerar.')
  if (defaultAiStudioAsyncJobManager.isNewTaskDispatchCancelledForRun(run.id)) refuse('Novos trabalhos desta produção estão cancelados.')
}

const DONE_JOB = "('completed','failed','cancelled')"
/** Paused and uncertain work also blocks: starting more could override a pause or duplicate a charge.
 * waiting_human_approval does not block, because nothing is being generated. */
export function assertNoMediaConflict(scope: NeuralProductionScope): void {
  const db = getDb()
  const has = (sql: string): boolean => !!db.prepare(sql).get(scope.projectId)
  if (has(`SELECT 1 FROM ai_studio_async_jobs WHERE project_id = ? AND (status IS NULL OR status NOT IN ${DONE_JOB}) LIMIT 1`) ||
      has(`SELECT 1 FROM ai_studio_production_queues WHERE project_id = ? AND (status IS NULL OR status NOT IN ('completed','failed','cancelled','partial_error')) LIMIT 1`)) {
    refuse('Já há geração em andamento, pausada ou interrompida neste projeto.')
  }
  if (has(`SELECT 1 FROM ai_studio_cost_ledger WHERE project_id = ? AND (status IS NULL OR status NOT IN ('committed','released')) LIMIT 1`)) {
    refuse('Há um custo reservado ou incerto neste projeto. Reconcilie-o antes de gerar.')
  }
  for (const table of ['ai_studio_reference_batches', 'ai_studio_scene_frame_batches', 'ai_studio_comfy_scene_batches']) {
    if (has(`SELECT 1 FROM ${table} WHERE project_id = ? AND (status IS NULL OR status NOT IN
      ('completed','failed','cancelled','partial_error','budget_exhausted','waiting_human_approval')) LIMIT 1`)) {
      refuse('Há um lote em execução ou pausado neste projeto.')
    }
  }
}

export const requestTag = (requestId: string): string => `Atlas Neural · ${requestId}`
export function findMediaRequest(scope: NeuralProductionScope, runId: string, reason: string): Record<string, unknown> | null {
  const row = getDb().prepare(`SELECT diff_json FROM ai_studio_decision_events
    WHERE owner_user_id = ? AND project_id = ? AND run_id = ? AND target_kind = 'approval' AND reason = ? LIMIT 1`)
    .get(scope.ownerUserId, scope.projectId, runId, reason)
  if (!row) return null
  try {
    const diff: unknown = JSON.parse(String(row.diff_json))
    return diff && typeof diff === 'object' ? diff as Record<string, unknown> : {}
  } catch { return {} }
}
/** Codes that the orchestrator raises while validating, before it creates a job or a queue item. */
const PRECHECK = /^(BUDGET_LIMIT_REACHED|COMFY_URL_MISSING|LTX_[A-Z_]+|SCENE_FRAME_[A-Z_]+|MANDATORY_ARTIST_REFERENCE_MISSING|BROLL_[A-Z_]+|CREDIT_BUDGET_[A-Z_]+|REQUEST_ALREADY_REGISTERED|IMAGES_BARRIER_NOT_SATISFIED|PAID_GPU_AUTHORIZATION_REQUIRED)\b/
export function rethrowPrecheck(err: unknown): never {
  const code = PRECHECK.exec(err instanceof Error ? err.message : '')?.[1]
  if (code) refuse(`O Atlas recusou o pedido antes de iniciar (${code}). Verifique a produção.`)
  throw err
}
