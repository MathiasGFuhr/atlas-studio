import { createHash } from 'node:crypto'
import { getDb } from '../../db/database'
import { listNeuralEditors } from './NeuralOwnership'

/** Local projection of canonical AI Studio async jobs and cost ledger records.
 * These are NOT receipts from the remote provider, and manual Flow/RunPod
 * routes may not be represented. Never acquire, cancel, reconcile or retry. */
export interface NeuralExternalEvidence {
  status: 'no_records' | 'pending' | 'uncertain' | 'recorded_terminal' | 'unavailable'
  asyncCount: number | null
  ledgerCount: number | null
  pendingCount: number | null
  uncertainCount: number | null
  digest?: string
}
const unavailable = (): NeuralExternalEvidence => ({status:'unavailable',asyncCount:null,ledgerCount:null,pendingCount:null,uncertainCount:null})
const LIMIT = 250
const PENDING = new Set(['queued','running','awaiting_provider','downloading','reconciling'])
const TERMINAL_LEDGER = new Set(['committed','released'])

/** Must be invoked under Continuity opt-in. This also independently verifies
 * editor ownership and detects inconsistent attribution; never exposes raw
 * provider/request IDs, result JSON, cost, prompts or credentials. */
export function readNeuralExternalEvidence(owner: string, editorProjectId: string): NeuralExternalEvidence {
  try {
    const project = listNeuralEditors(owner).find(p => p.id === editorProjectId)
    if (!project) return unavailable()
    const db = getDb()
    const joined = 'JOIN ai_studio_runs r ON r.id = t.run_id WHERE r.editor_project_id = ? AND r.owner_user_id = ? AND r.project_id = ?'
    const scope = [editorProjectId, owner, project.musicProjectId]
    for (const table of ['ai_studio_async_jobs','ai_studio_cost_ledger']) {
      if (db.prepare(`SELECT 1 FROM ${table} t ${joined} AND (t.owner_user_id IS NOT r.owner_user_id OR t.project_id IS NOT r.project_id) LIMIT 1`).get(...scope)) return unavailable()
    }
    const asyncRows = db.prepare(`SELECT t.job_id,t.request_id,t.run_id,t.status,t.provider_job_id,t.cancel_requested_at,t.reconciled_at,t.created_at,t.updated_at
      FROM ai_studio_async_jobs t ${joined} ORDER BY t.job_id LIMIT ${LIMIT + 1}`).all(...scope)
    const ledgerRows = db.prepare(`SELECT t.id,t.request_id,t.run_id,t.status,t.provider_job_id,t.created_at,t.updated_at
      FROM ai_studio_cost_ledger t ${joined} ORDER BY t.id LIMIT ${LIMIT + 1}`).all(...scope)
    if (asyncRows.length > LIMIT || ledgerRows.length > LIMIT) return unavailable()
    // Unknown statuses are not interpreted as completed. Failures without
    // a recorded reconciliation remain uncertain.
    let pendingCount = 0, uncertainCount = 0
    for (const row of asyncRows) {
      const status = String(row.status)
      if (PENDING.has(status)) pendingCount++
      else if (status !== 'completed' && !(['failed','cancelled'].includes(status) && typeof row.reconciled_at === 'string' && row.reconciled_at.length > 0)) uncertainCount++
    }
    for (const row of ledgerRows) {
      const status = String(row.status)
      if (status === 'reserved') pendingCount++
      else if (!TERMINAL_LEDGER.has(status)) uncertainCount++
    }
    const status = uncertainCount ? 'uncertain' : pendingCount ? 'pending' : asyncRows.length || ledgerRows.length ? 'recorded_terminal' : 'no_records'
    const digest = createHash('sha256').update(JSON.stringify([asyncRows,ledgerRows])).digest('hex')
    return {status,asyncCount:asyncRows.length,ledgerCount:ledgerRows.length,pendingCount,uncertainCount,digest}
  } catch {
    return unavailable()
  }
}
