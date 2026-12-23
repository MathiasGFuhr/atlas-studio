/** Scope proof and pure canonical reads shared by the queue family and the mission planner.
 * Nothing here mutates state, contacts a provider or creates schema. */
import { createHash } from 'node:crypto'
import { getDb } from '../../../db/database'
import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { defaultRunpodTempPodRegistry } from '../../aiStudio/RunpodTempPodRegistry'
import { ownerStationGate } from '../../security/ownerStationGate'
import { requireNeuralEnabled } from '../NeuralAccessPolicy'
import { resolveNeuralOwner } from '../NeuralIdentity'
import { listNeuralScopeTargets, resolveNeuralTarget } from '../NeuralOwnership'
import { isNeuralProductionId, type NeuralProductionScope } from '../../../../shared/neural/productionActions'
import type { AiStudioRun } from '../../../../shared/aiStudio/types'
import type { ReferenceBatchRecord, SceneFrameBatchRecord } from '../../../../shared/aiStudio/ipcTypes'

export class QueueDenied extends Error {}
export function deny(message: string): never { throw new QueueDenied(message) }
export const digest = (value: unknown): string => createHash('sha256').update(JSON.stringify(value)).digest('hex')

export async function verifyScope(scope: NeuralProductionScope): Promise<string | null> {
  await ownerStationGate.assertAllowed()
  requireNeuralEnabled(await resolveNeuralOwner(), scope.ownerUserId)
  return resolveNeuralTarget(listNeuralScopeTargets(scope.ownerUserId), 'project', scope.projectId).channelId
}
export function boundRun(scope: NeuralProductionScope, channelId: string | null, runId: string): AiStudioRun {
  const run = aiStudioRepository.getRun(runId)
  if (!run || run.id !== runId || run.ownerUserId !== scope.ownerUserId || run.projectId !== scope.projectId ||
    run.channelId !== channelId) return deny('Produção não pertence a este projeto ou mudou de vínculo.')
  return run
}
export function listScopeRuns(scope: NeuralProductionScope, channelId: string | null, limit = 6): AiStudioRun[] {
  return getDb().prepare(`SELECT id FROM ai_studio_runs WHERE owner_user_id = ? AND project_id = ? AND channel_id IS ?
    ORDER BY updated_at DESC, id LIMIT ?`).all(scope.ownerUserId, scope.projectId, channelId, limit)
    .flatMap(row => { try { return isNeuralProductionId(row.id) ? [boundRun(scope, channelId, row.id)] : [] } catch { return [] } })
}
export const isRunPaused = (run: AiStudioRun): boolean =>
  run.productionState === 'paused' || run.status === 'paused' || run.lastCheckpointStep === 'paused_by_user'
export const isRunClosed = (run: AiStudioRun): boolean =>
  run.productionState === 'exported' || run.status === 'cancelled' || run.status === 'completed' ||
  run.lastCheckpointStep === 'manually_finalized' || run.lastCheckpointStep === 'cancelled_by_user'
export function runLabel(run: AiStudioRun): string {
  const at = new Date(run.createdAt)
  return Number.isFinite(at.getTime()) ? 'Produção criada em ' + at.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : 'Produção sem data'
}

export type QueueItem = {
  id: string; kind: string; runId: string; status: string; priority: number; createdAt: string
  /** Null for legacy single tasks, which carry no frozen GPU spec or cap. */
  comfy: null | { scenes: number; ownEndpoint: boolean; capUsd: number | null; estimateUsd: number | null; preset: string }
}
const positive = (x: unknown): number | null => typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : null
function queueTableReady(): boolean {
  return !!getDb().prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='ai_studio_production_queues'").get()
}
export const WAITING = ['queued', 'waiting_retry', 'paused'] as const
export function listQueueItems(scope: NeuralProductionScope, runId: string, statuses: readonly string[] = [...WAITING, 'running']): QueueItem[] {
  if (!queueTableReady()) return []
  return getDb().prepare(`SELECT * FROM ai_studio_production_queues WHERE owner_user_id = ? AND project_id = ? AND run_id = ?
    AND status IN (${statuses.map(() => '?').join(',')}) ORDER BY priority, created_at, id LIMIT 200`)
    .all(scope.ownerUserId, scope.projectId, runId, ...statuses).map(row => {
      let payload: Record<string, any> = {}
      try { payload = JSON.parse(String(row.payload_json ?? '{}')) ?? {} } catch { /* treated as a task without a cap */ }
      const spec = payload.spec && typeof payload.spec === 'object' ? payload.spec : null
      return { id: String(row.id), kind: String(row.queue_kind), runId: String(row.run_id), status: String(row.status),
        priority: Number(row.priority), createdAt: String(row.created_at),
        comfy: row.queue_kind === 'comfy_lipsync' && spec ? {
          scenes: Array.isArray(payload.scenes) ? payload.scenes.length : 0,
          ownEndpoint: typeof spec.comfyBaseUrl === 'string' && !!spec.comfyBaseUrl.trim() && spec.allowTemporaryPodCreation !== true,
          capUsd: positive(payload.authorization?.maxRunpodBudgetUsd), estimateUsd: positive(payload.authorization?.estimatedCostUsd),
          preset: String(row.workflow_preset ?? spec.workflowPreset ?? 'não informado').slice(0, 60),
        } : null }
    })
}
/** resumeRun drains the shared ComfyUI queue, so another production's waiting batch could start with it. */
export function hasOtherWaitingComfy(runId: string): boolean {
  return queueTableReady() && !!getDb().prepare(`SELECT 1 FROM ai_studio_production_queues WHERE queue_kind = 'comfy_lipsync'
    AND run_id <> ? AND status IN ('queued','waiting_retry') LIMIT 1`).get(runId)
}
export type BatchSide = 'reference' | 'scene_frame'
export function latestBatch(side: 'reference', scope: NeuralProductionScope, runId: string): ReferenceBatchRecord | null
export function latestBatch(side: 'scene_frame', scope: NeuralProductionScope, runId: string): SceneFrameBatchRecord | null
export function latestBatch(side: BatchSide, scope: NeuralProductionScope, runId: string): ReferenceBatchRecord | SceneFrameBatchRecord | null
export function latestBatch(side: BatchSide, scope: NeuralProductionScope, runId: string): ReferenceBatchRecord | SceneFrameBatchRecord | null {
  const batch = side === 'reference' ? aiStudioRepository.getLatestReferenceBatchByRun(runId, scope.ownerUserId)
    : aiStudioRepository.getLatestSceneFrameBatchByRun(runId, scope.ownerUserId)
  return batch && batch.runId === runId && batch.projectId === scope.projectId && batch.ownerUserId === scope.ownerUserId ? batch : null
}
export function uncertainEntries(scope: NeuralProductionScope, runId: string) {
  return aiStudioRepository.listCostLedgerByRun(runId).filter(e => e.status === 'uncertain_needs_reconciliation' && !e.isMock &&
    e.ownerUserId === scope.ownerUserId && e.projectId === scope.projectId)
}
/** The production-wide GPU ceiling chosen by the owner in the production settings. */
export function gpuCap(run: AiStudioRun): number | null {
  const auth = run.productionConfig?.paidBudgetAuthorization
  return auth?.authorized === true ? positive(auth.approvedMaxRunpodUsd) : null
}
export function gpuSpending(runId: string): { registeredUsd: number; effectiveUsd: number } {
  const c = aiStudioRepository.getRunConsumptionSummary(runId)
  const registeredUsd = c.runpodUsdConsumed + c.runpodUsdReserved
  // An open Pod accrues every second: used for the limit check, never shown or fingerprinted.
  return { registeredUsd, effectiveUsd: Math.max(registeredUsd, defaultRunpodTempPodRegistry.sumEstimatedUsdByRunId(runId).totalEstimatedUsd) }
}
/** flowModality is the only Flow restriction the canonical services enforce on every submission
 * (maxCreditsPerJob=0). approvedMaxFlowCredits is informative, so it is not accepted as a cap. */
export function flowFreeReason(run: AiStudioRun, brollQuality?: string): string | null {
  if (run.productionConfig?.flowModality !== 'free_only') return 'O Flow desta produção não está restrito a modalidades gratuitas, e o Atlas não aplica um teto de créditos por lote. Ajuste a produção ou retome por ela.'
  if ((brollQuality ?? run.productionConfig?.flowDownloadQuality ?? 'original') !== 'original') return 'O download ampliado do Flow pode ser cobrado. Use a qualidade original ou retome pela própria produção.'
  return null
}
