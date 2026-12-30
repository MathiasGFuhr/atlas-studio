/**
 * Persistência SQLite (v69) para:
 *  1. Fila global multiprojeto (`ai_studio_production_queues`): pedidos manuais Flow e lotes ComfyUI/RunPod
 *     (com preset LTX congelado, chave de compatibilidade de GPU/Volume, prioridade, tentativas e backoff).
 *  2. Associação inequívoca produção local ↔ projeto remoto Google Flow (`ai_studio_flow_project_bindings`):
 *     ID local, ID remoto, URL remota, conta vinculada, modelo, IDs de jobs/mídias e histórico.
 *
 * Cria as tabelas defensivamente (`CREATE TABLE IF NOT EXISTS`) para compatibilidade com bancos de teste
 * inicializados sem migração completa.
 */

import { getDb } from '../../db/database'

export type PersistentQueueKind = 'flow_image' | 'flow_video' | 'comfy_lipsync'
export type PersistentQueueStatus =
  | 'queued'
  | 'running'
  | 'waiting_retry'
  | 'paused'
  | 'completed'
  | 'partial_error'
  | 'failed'
  | 'cancelled'

export interface PersistentQueueItemRecord<TPayload = Record<string, unknown>> {
  id: string
  queueKind: PersistentQueueKind
  ownerUserId: string
  projectId: string
  runId: string
  jobId: string | null
  requestId: string | null
  targetKey: string | null
  /** Menor número = maior prioridade (ex.: 10 = manual urgente, 50 = alta, 100 = normal, 200 = fundo). */
  priority: number
  status: PersistentQueueStatus
  workflowPreset: string | null
  compatibilityKey: string | null
  attempts: number
  maxAttempts: number
  nextAttemptAt: string | null
  lastError: string | null
  payload: TPayload
  result: Record<string, unknown> | null
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
}

export interface FlowProjectBindingRecord {
  runId: string
  ownerUserId: string
  projectId: string
  flowProjectId: string | null
  flowProjectUrl: string | null
  flowProjectTitle: string | null
  accountId: string | null
  modelConfig: Record<string, unknown>
  jobIds: string[]
  mediaIds: string[]
  history: Array<{ atIso: string; event: string; jobId?: string | null; mediaId?: string | null; detail?: string }>
  createdAt: string
  updatedAt: string
}

let tablesEnsured = false

function ensureTables(): void {
  const db = getDb()
  if (tablesEnsured) {
    // Em testes cada case troca a instância do banco em memória; verificar rapidamente se a tabela existe.
    try {
      db.prepare(`SELECT 1 FROM ai_studio_production_queues LIMIT 1`).get()
      return
    } catch {
      tablesEnsured = false
    }
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_studio_production_queues (
      id TEXT PRIMARY KEY,
      queue_kind TEXT NOT NULL,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      job_id TEXT,
      request_id TEXT,
      target_key TEXT,
      priority INTEGER NOT NULL DEFAULT 100,
      status TEXT NOT NULL DEFAULT 'queued',
      workflow_preset TEXT,
      compatibility_key TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      next_attempt_at TEXT,
      last_error TEXT,
      payload_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      started_at TEXT,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_prod_queues_kind_status
      ON ai_studio_production_queues(queue_kind, status, priority ASC, created_at ASC);
    CREATE INDEX IF NOT EXISTS idx_ai_studio_prod_queues_run
      ON ai_studio_production_queues(run_id, status);

    CREATE TABLE IF NOT EXISTS ai_studio_flow_project_bindings (
      run_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      flow_project_id TEXT,
      flow_project_url TEXT,
      flow_project_title TEXT,
      account_id TEXT,
      model_config_json TEXT NOT NULL DEFAULT '{}',
      job_ids_json TEXT NOT NULL DEFAULT '[]',
      media_ids_json TEXT NOT NULL DEFAULT '[]',
      history_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_flow_bindings_project
      ON ai_studio_flow_project_bindings(project_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_studio_flow_bindings_remote
      ON ai_studio_flow_project_bindings(flow_project_id);
  `)
  tablesEnsured = true
}

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function mapQueueRow<TPayload = Record<string, unknown>>(
  row: Record<string, unknown>,
): PersistentQueueItemRecord<TPayload> {
  return {
    id: String(row.id),
    queueKind: String(row.queue_kind) as PersistentQueueKind,
    ownerUserId: String(row.owner_user_id ?? 'local_default'),
    projectId: String(row.project_id),
    runId: String(row.run_id),
    jobId: row.job_id ? String(row.job_id) : null,
    requestId: row.request_id ? String(row.request_id) : null,
    targetKey: row.target_key ? String(row.target_key) : null,
    priority: Number(row.priority ?? 100),
    status: String(row.status) as PersistentQueueStatus,
    workflowPreset: row.workflow_preset ? String(row.workflow_preset) : null,
    compatibilityKey: row.compatibility_key ? String(row.compatibility_key) : null,
    attempts: Number(row.attempts ?? 0),
    maxAttempts: Number(row.max_attempts ?? 3),
    nextAttemptAt: row.next_attempt_at ? String(row.next_attempt_at) : null,
    lastError: row.last_error ? String(row.last_error) : null,
    payload: safeJsonParse<TPayload>(row.payload_json, {} as TPayload),
    result: row.result_json ? safeJsonParse<Record<string, unknown> | null>(row.result_json, null) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    startedAt: row.started_at ? String(row.started_at) : null,
    finishedAt: row.finished_at ? String(row.finished_at) : null,
  }
}

function mapBindingRow(row: Record<string, unknown>): FlowProjectBindingRecord {
  return {
    runId: String(row.run_id),
    ownerUserId: String(row.owner_user_id ?? 'local_default'),
    projectId: String(row.project_id),
    flowProjectId: row.flow_project_id ? String(row.flow_project_id) : null,
    flowProjectUrl: row.flow_project_url ? String(row.flow_project_url) : null,
    flowProjectTitle: row.flow_project_title ? String(row.flow_project_title) : null,
    accountId: row.account_id ? String(row.account_id) : null,
    modelConfig: safeJsonParse<Record<string, unknown>>(row.model_config_json, {}),
    jobIds: safeJsonParse<string[]>(row.job_ids_json, []),
    mediaIds: safeJsonParse<string[]>(row.media_ids_json, []),
    history: safeJsonParse<FlowProjectBindingRecord['history']>(row.history_json, []),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

export const persistentProductionQueueStore = {
  enqueueItem<TPayload = Record<string, unknown>>(input: {
    id: string
    queueKind: PersistentQueueKind
    ownerUserId: string
    projectId: string
    runId: string
    jobId?: string | null
    requestId?: string | null
    targetKey?: string | null
    priority?: number
    status?: PersistentQueueStatus
    workflowPreset?: string | null
    compatibilityKey?: string | null
    maxAttempts?: number
    payload: TPayload
  }): PersistentQueueItemRecord<TPayload> {
    ensureTables()
    const now = new Date().toISOString()
    getDb()
      .prepare(
        `INSERT INTO ai_studio_production_queues (
          id, queue_kind, owner_user_id, project_id, run_id, job_id, request_id, target_key,
          priority, status, workflow_preset, compatibility_key, attempts, max_attempts,
          next_attempt_at, last_error, payload_json, result_json, created_at, updated_at, started_at, finished_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, NULL, NULL, ?, NULL, ?, ?, NULL, NULL)
        ON CONFLICT(id) DO UPDATE SET
          priority = excluded.priority,
          status = excluded.status,
          payload_json = excluded.payload_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.id,
        input.queueKind,
        input.ownerUserId,
        input.projectId,
        input.runId,
        input.jobId ?? null,
        input.requestId ?? null,
        input.targetKey ?? null,
        Math.round(input.priority ?? 100),
        input.status ?? 'queued',
        input.workflowPreset ?? null,
        input.compatibilityKey ?? null,
        Math.max(1, Math.floor(input.maxAttempts ?? 3)),
        JSON.stringify(input.payload ?? {}),
        now,
        now,
      )
    return this.getItem<TPayload>(input.id)!
  },

  getItem<TPayload = Record<string, unknown>>(id: string): PersistentQueueItemRecord<TPayload> | null {
    ensureTables()
    const row = getDb()
      .prepare(`SELECT * FROM ai_studio_production_queues WHERE id = ?`)
      .get(id) as Record<string, unknown> | undefined
    return row ? mapQueueRow<TPayload>(row) : null
  },

  listItems<TPayload = Record<string, unknown>>(filter?: {
    queueKind?: PersistentQueueKind
    ownerUserId?: string
    runId?: string
    statuses?: PersistentQueueStatus[]
    limit?: number
  }): Array<PersistentQueueItemRecord<TPayload>> {
    ensureTables()
    const clauses: string[] = []
    const params: unknown[] = []
    if (filter?.queueKind) {
      clauses.push('queue_kind = ?')
      params.push(filter.queueKind)
    }
    if (filter?.ownerUserId) {
      clauses.push('owner_user_id = ?')
      params.push(filter.ownerUserId)
    }
    if (filter?.runId) {
      clauses.push('run_id = ?')
      params.push(filter.runId)
    }
    if (filter?.statuses && filter.statuses.length > 0) {
      clauses.push(`status IN (${filter.statuses.map(() => '?').join(', ')})`)
      params.push(...filter.statuses)
    }
    const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
    const limit = Math.max(1, Math.min(500, Math.floor(filter?.limit ?? 200)))
    const rows = getDb()
      .prepare(
        `SELECT * FROM ai_studio_production_queues ${where}
         ORDER BY priority ASC, created_at ASC
         LIMIT ?`,
      )
      .all(...params, limit) as Array<Record<string, unknown>>
    return rows.map((r) => mapQueueRow<TPayload>(r))
  },

  updateItem(
    id: string,
    patch: {
      status?: PersistentQueueStatus
      priority?: number
      attempts?: number
      nextAttemptAt?: string | null
      lastError?: string | null
      result?: Record<string, unknown> | null
      startedAt?: string | null
      finishedAt?: string | null
      payload?: Record<string, unknown>
    },
  ): PersistentQueueItemRecord | null {
    ensureTables()
    const cur = this.getItem(id)
    if (!cur) return null
    const now = new Date().toISOString()
    getDb()
      .prepare(
        `UPDATE ai_studio_production_queues
         SET status = ?, priority = ?, attempts = ?, next_attempt_at = ?, last_error = ?,
             payload_json = ?, result_json = ?, started_at = ?, finished_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? cur.status,
        patch.priority !== undefined ? Math.round(patch.priority) : cur.priority,
        patch.attempts !== undefined ? Math.max(0, Math.floor(patch.attempts)) : cur.attempts,
        patch.nextAttemptAt !== undefined ? patch.nextAttemptAt : cur.nextAttemptAt,
        patch.lastError !== undefined ? patch.lastError : cur.lastError,
        patch.payload !== undefined ? JSON.stringify(patch.payload) : JSON.stringify(cur.payload),
        patch.result !== undefined ? (patch.result ? JSON.stringify(patch.result) : null) : (cur.result ? JSON.stringify(cur.result) : null),
        patch.startedAt !== undefined ? patch.startedAt : cur.startedAt,
        patch.finishedAt !== undefined ? patch.finishedAt : cur.finishedAt,
        now,
        id,
      )
    return this.getItem(id)
  },

  /**
   * Recuperação de boot: itens que estavam `running` quando o Atlas fechou voltam para `queued`
   * (ou ficam marcados para reconciliação pelo seu `requestId` já salvo), nunca perdidos.
   */
  recoverRunningItemsOnBoot(queueKind?: PersistentQueueKind): PersistentQueueItemRecord[] {
    ensureTables()
    const running = this.listItems({ queueKind, statuses: ['running'], limit: 200 })
    const now = new Date().toISOString()
    const recovered: PersistentQueueItemRecord[] = []
    for (const item of running) {
      const updated = this.updateItem(item.id, {
        status: 'queued',
        lastError: item.lastError ?? 'Interrompido durante reinicialização do Atlas — restaurado na fila para reconciliação.',
        nextAttemptAt: now,
      })
      if (updated) recovered.push(updated)
    }
    return recovered
  },

  /** Associação inequívoca produção local ↔ projeto remoto Google Flow (Seção 4). */
  upsertFlowProjectBinding(input: {
    runId: string
    ownerUserId: string
    projectId: string
    flowProjectId?: string | null
    flowProjectUrl?: string | null
    flowProjectTitle?: string | null
    accountId?: string | null
    modelConfig?: Record<string, unknown>
    appendJobId?: string | null
    appendMediaId?: string | null
    historyEvent?: { event: string; jobId?: string | null; mediaId?: string | null; detail?: string }
  }): FlowProjectBindingRecord {
    ensureTables()
    const now = new Date().toISOString()
    const existing = this.getFlowProjectBinding(input.runId)
    const jobIds = [...(existing?.jobIds ?? [])]
    if (input.appendJobId && !jobIds.includes(input.appendJobId)) jobIds.push(input.appendJobId)
    const mediaIds = [...(existing?.mediaIds ?? [])]
    if (input.appendMediaId && !mediaIds.includes(input.appendMediaId)) mediaIds.push(input.appendMediaId)
    const history = [...(existing?.history ?? [])]
    if (input.historyEvent) {
      history.push({ atIso: now, ...input.historyEvent })
      if (history.length > 200) history.splice(0, history.length - 200)
    }
    const modelConfig = {
      ...(existing?.modelConfig ?? {}),
      ...(input.modelConfig ?? {}),
    }
    getDb()
      .prepare(
        `INSERT INTO ai_studio_flow_project_bindings (
          run_id, owner_user_id, project_id, flow_project_id, flow_project_url, flow_project_title,
          account_id, model_config_json, job_ids_json, media_ids_json, history_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(run_id) DO UPDATE SET
          flow_project_id = COALESCE(excluded.flow_project_id, flow_project_id),
          flow_project_url = COALESCE(excluded.flow_project_url, flow_project_url),
          flow_project_title = COALESCE(excluded.flow_project_title, flow_project_title),
          account_id = COALESCE(excluded.account_id, account_id),
          model_config_json = excluded.model_config_json,
          job_ids_json = excluded.job_ids_json,
          media_ids_json = excluded.media_ids_json,
          history_json = excluded.history_json,
          updated_at = excluded.updated_at`,
      )
      .run(
        input.runId,
        input.ownerUserId,
        input.projectId,
        input.flowProjectId ?? existing?.flowProjectId ?? null,
        input.flowProjectUrl ?? existing?.flowProjectUrl ?? null,
        input.flowProjectTitle ?? existing?.flowProjectTitle ?? null,
        input.accountId ?? existing?.accountId ?? null,
        JSON.stringify(modelConfig),
        JSON.stringify(jobIds.slice(-300)),
        JSON.stringify(mediaIds.slice(-500)),
        JSON.stringify(history),
        existing?.createdAt ?? now,
        now,
      )
    return this.getFlowProjectBinding(input.runId)!
  },

  getFlowProjectBinding(runId: string): FlowProjectBindingRecord | null {
    ensureTables()
    const row = getDb()
      .prepare(`SELECT * FROM ai_studio_flow_project_bindings WHERE run_id = ?`)
      .get(runId) as Record<string, unknown> | undefined
    return row ? mapBindingRow(row) : null
  },

  findOtherRunBoundToFlowProject(flowProjectId: string, excludeRunId: string): FlowProjectBindingRecord | null {
    ensureTables()
    const row = getDb()
      .prepare(`SELECT * FROM ai_studio_flow_project_bindings WHERE flow_project_id = ? AND run_id != ? LIMIT 1`)
      .get(flowProjectId, excludeRunId) as Record<string, unknown> | undefined
    return row ? mapBindingRow(row) : null
  },

  /** Lista todos os vínculos canônicos associados a um projeto remoto do Google Flow (sem LIMIT 1). */
  listBindingsForFlowProject(flowProjectId: string): FlowProjectBindingRecord[] {
    ensureTables()
    const clean = flowProjectId.trim()
    if (!clean) return []
    const rows = getDb()
      .prepare(`SELECT * FROM ai_studio_flow_project_bindings WHERE LOWER(TRIM(flow_project_id)) = LOWER(TRIM(?))`)
      .all(clean) as Array<Record<string, unknown>>
    return rows.map(mapBindingRow)
  },

  /** Lista produções recentes com possíveis lotes persistidos para recuperação segura no boot. */
  listRecentRunsForBootRecovery(limit = 50): Array<{
    id: string
    ownerUserId: string
    autonomyLevel: string
    productionState: string
    lastCheckpointStep: string | null
  }> {
    const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)))
    const rows = getDb()
      .prepare(
        `SELECT id, owner_user_id, autonomy_level, production_state, last_checkpoint_step
         FROM ai_studio_runs
         ORDER BY updated_at DESC
         LIMIT ?`,
      )
      .all(safeLimit) as Array<Record<string, unknown>>
    return rows.map((r) => ({
      id: String(r.id),
      ownerUserId: String(r.owner_user_id ?? 'local_default'),
      autonomyLevel: String(r.autonomy_level ?? 'concept_and_refs'),
      productionState: String(r.production_state ?? 'draft'),
      lastCheckpointStep: r.last_checkpoint_step ? String(r.last_checkpoint_step) : null,
    }))
  },
}
