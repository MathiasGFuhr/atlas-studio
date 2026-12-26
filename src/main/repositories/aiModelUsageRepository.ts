import { randomUUID } from 'node:crypto'
import type { AiProviderId, AiUsageEntry } from '../../shared/aiModels/contracts'
import { getDb, requestDatabasePersistSoon } from '../db/database'

const MAX_ROWS = 50
const COLUMNS = `id, created_at AS createdAt, task_id AS taskId, provider, requested_model AS requestedModel,
  served_by AS servedBy, data_class AS dataClass, outcome, reason_code AS reasonCode,
  input_tokens AS inputTokens, output_tokens AS outputTokens, duration_ms AS durationMs, cost_class AS costClass`

function persistSoon(): void {
  if (!requestDatabasePersistSoon()) getDb().persist()
}

/** Registro de uso dos modelos gratuitos. Nunca recebe o pedido nem a resposta. */
export const aiModelUsageRepository = {
  record(entry: Omit<AiUsageEntry, 'id'>): AiUsageEntry {
    const saved: AiUsageEntry = { id: randomUUID(), ...entry }
    getDb()
      .prepare(
        `INSERT INTO ai_model_usage (id, created_at, task_id, provider, requested_model, served_by, data_class,
           outcome, reason_code, input_tokens, output_tokens, duration_ms, cost_class)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        saved.id, saved.createdAt, saved.taskId, saved.provider, saved.requestedModel, saved.servedBy, saved.dataClass,
        saved.outcome, saved.reasonCode, saved.inputTokens, saved.outputTokens, saved.durationMs, saved.costClass,
      )
    persistSoon()
    return saved
  },

  listRecent(limit = MAX_ROWS): AiUsageEntry[] {
    const rows = Math.min(MAX_ROWS, Math.max(1, Math.trunc(limit)))
    return getDb()
      .prepare(`SELECT ${COLUMNS} FROM ai_model_usage ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(rows) as unknown as AiUsageEntry[]
  },

  /** Pedidos que saíram para o provedor no dia local de `now`. */
  countSentToday(provider: AiProviderId, now: Date): number {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate())
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const row = getDb()
      .prepare(
        `SELECT COUNT(*) AS total FROM ai_model_usage
         WHERE provider = ? AND created_at >= ? AND created_at < ?
           AND outcome <> 'blocked' AND COALESCE(reason_code, '') <> 'service_unavailable'`,
      )
      .get(provider, start.toISOString(), end.toISOString()) as { total: number }
    return row.total
  },

  purgeOlderThan(cutoffIso: string): number {
    const old = getDb().prepare('SELECT COUNT(*) AS total FROM ai_model_usage WHERE created_at < ?').get(cutoffIso) as { total: number }
    if (old.total === 0) return 0
    getDb().prepare('DELETE FROM ai_model_usage WHERE created_at < ?').run(cutoffIso)
    persistSoon()
    return old.total
  },
}
