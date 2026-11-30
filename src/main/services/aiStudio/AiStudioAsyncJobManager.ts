import { randomUUID } from 'node:crypto'
import { getDb } from '../../db/database'
import { withSerializedDbMutation } from './dbMutationSerializer'

export type AiStudioAsyncJobStatus =
  | 'queued'
  | 'running'
  | 'awaiting_provider'
  | 'downloading'
  | 'reconciling'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'interrupted_recoverable'

export interface AiStudioAsyncJobCheckpoint {
  step: string
  atIso: string
  progressPercent: number
  detail?: string
}

export interface AiStudioAsyncJobRecord {
  jobId: string
  requestId: string
  ownerUserId: string
  projectId: string
  runId: string
  toolName: string
  targetRefId: string | null
  sceneNumber: number | null
  providerJobId: string | null
  status: AiStudioAsyncJobStatus
  progressPercent: number
  stageLabel: string
  lastCheckpoint: string | null
  checkpoints: AiStudioAsyncJobCheckpoint[]
  result: Record<string, unknown> | null
  errorCode: string | null
  errorMessage: string | null
  cancelRequestedAt: string | null
  reconciledAt: string | null
  createdAt: string
  updatedAt: string
}

export type AsyncJobUpdateListener = (job: AiStudioAsyncJobRecord) => void

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function mapJobRow(row: Record<string, unknown>): AiStudioAsyncJobRecord {
  return {
    jobId: String(row.job_id),
    requestId: String(row.request_id),
    ownerUserId: String(row.owner_user_id ?? 'local_default'),
    projectId: String(row.project_id),
    runId: String(row.run_id),
    toolName: String(row.tool_name),
    targetRefId: row.target_ref_id != null ? String(row.target_ref_id) : null,
    sceneNumber: row.scene_number != null ? Number(row.scene_number) : null,
    providerJobId: row.provider_job_id != null ? String(row.provider_job_id) : null,
    status: String(row.status) as AiStudioAsyncJobStatus,
    progressPercent: Number(row.progress_percent ?? 0),
    stageLabel: String(row.stage_label ?? ''),
    lastCheckpoint: row.last_checkpoint != null ? String(row.last_checkpoint) : null,
    checkpoints: parseJsonSafe<AiStudioAsyncJobCheckpoint[]>(row.checkpoints_json, []),
    result: parseJsonSafe<Record<string, unknown> | null>(row.result_json, null),
    errorCode: row.error_code != null ? String(row.error_code) : null,
    errorMessage: row.error_message != null ? String(row.error_message) : null,
    cancelRequestedAt: row.cancel_requested_at != null ? String(row.cancel_requested_at) : null,
    reconciledAt: row.reconciled_at != null ? String(row.reconciled_at) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  }
}

/**
 * Gerenciador de Jobs Assíncronos Persistentes do Atlas AI Studio (Seção 7):
 * - Persistência independente em `ai_studio_async_jobs` (SQLite v61).
 * - Rastreia `jobId`, `status`, `checkpoints`, `progressPercent`, `cancelamento de novas tarefas`,
 *   `recuperação pós-reinicialização` e `reconciliação` sem bloquear o Broker Central nem a UI.
 */
export class AiStudioAsyncJobManager {
  private readonly listeners = new Set<AsyncJobUpdateListener>()
  private readonly cancelledRuns = new Set<string>()

  subscribe(listener: AsyncJobUpdateListener): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emitUpdate(job: AiStudioAsyncJobRecord): void {
    for (const listener of this.listeners) {
      try {
        listener(job)
      } catch {
        /* listener isolado nunca interrompe o motor */
      }
    }
    try {
      const electronMod = require('electron') as {
        BrowserWindow?: { getAllWindows?: () => Array<{ isDestroyed: () => boolean; webContents: { send: (ch: string, p: unknown) => void } }> }
      }
      const wins = electronMod?.BrowserWindow?.getAllWindows?.() ?? []
      for (const win of wins) {
        if (!win.isDestroyed()) {
          win.webContents.send('aiStudio:asyncJobUpdated', job)
        }
      }
    } catch {
      /* fora do Electron (CLI/testes) */
    }
  }

  isNewTaskDispatchCancelledForRun(runId: string): boolean {
    return this.cancelledRuns.has(runId.trim())
  }

  clearRunCancellationFlag(runId: string): void {
    this.cancelledRuns.delete(runId.trim())
  }

  getJob(jobId: string): AiStudioAsyncJobRecord | null {
    const row = getDb()
      .prepare('SELECT * FROM ai_studio_async_jobs WHERE job_id = ?')
      .get(jobId.trim()) as Record<string, unknown> | undefined
    return row ? mapJobRow(row) : null
  }

  getJobByRequestId(requestId: string): AiStudioAsyncJobRecord | null {
    const row = getDb()
      .prepare('SELECT * FROM ai_studio_async_jobs WHERE request_id = ?')
      .get(requestId.trim()) as Record<string, unknown> | undefined
    return row ? mapJobRow(row) : null
  }

  listJobsByRun(runId: string, ownerUserId?: string): AiStudioAsyncJobRecord[] {
    const rows = ownerUserId
      ? (getDb()
          .prepare(
            `SELECT * FROM ai_studio_async_jobs
             WHERE run_id = ? AND COALESCE(owner_user_id, 'local_default') = ?
             ORDER BY created_at ASC`,
          )
          .all(runId.trim(), ownerUserId.trim()) as Array<Record<string, unknown>>)
      : (getDb()
          .prepare('SELECT * FROM ai_studio_async_jobs WHERE run_id = ? ORDER BY created_at ASC')
          .all(runId.trim()) as Array<Record<string, unknown>>)
    return rows.map(mapJobRow)
  }

  async createOrResumeJob(input: {
    jobId?: string
    requestId: string
    ownerUserId: string
    projectId: string
    runId: string
    toolName: string
    targetRefId?: string | null
    sceneNumber?: number | null
    initialStageLabel?: string
  }): Promise<AiStudioAsyncJobRecord> {
    if (this.isNewTaskDispatchCancelledForRun(input.runId)) {
      const existing = this.getJobByRequestId(input.requestId)
      if (!existing || existing.status === 'queued') {
        throw new Error(
          `RUN_NEW_TASKS_CANCELLED: Novas tarefas para a run "${input.runId}" foram canceladas pelo usuário.`,
        )
      }
    }

    const job = await withSerializedDbMutation(() => {
      const existing = this.getJobByRequestId(input.requestId)
      const now = new Date().toISOString()
      if (existing) {
        if (existing.status === 'interrupted_recoverable') {
          const cp: AiStudioAsyncJobCheckpoint = {
            step: 'resumed_for_reconciliation',
            atIso: now,
            progressPercent: existing.progressPercent,
            detail: 'Retomando reconciliação segura após interrupção sem duplicar submissão.',
          }
          const nextCheckpoints = [...existing.checkpoints, cp]
          getDb()
            .prepare(
              `UPDATE ai_studio_async_jobs
               SET status = 'reconciling', stage_label = ?, last_checkpoint = ?, checkpoints_json = ?, updated_at = ?
               WHERE job_id = ?`,
            )
            .run('Reconciliando job interrompido', cp.step, JSON.stringify(nextCheckpoints), now, existing.jobId)
          return this.getJob(existing.jobId)!
        }
        return existing
      }

      const jobId = input.jobId?.trim() || `ajob_${randomUUID()}`
      const initialCheckpoint: AiStudioAsyncJobCheckpoint = {
        step: 'job_created',
        atIso: now,
        progressPercent: 0,
        detail: input.initialStageLabel ?? 'Job registrado na fila persistente',
      }
      getDb()
        .prepare(
          `INSERT INTO ai_studio_async_jobs (
             job_id, request_id, owner_user_id, project_id, run_id, tool_name,
             target_ref_id, scene_number, provider_job_id, status, progress_percent,
             stage_label, last_checkpoint, checkpoints_json, result_json,
             error_code, error_message, cancel_requested_at, reconciled_at,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 'queued', 0, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, ?, ?)`,
        )
        .run(
          jobId,
          input.requestId.trim(),
          input.ownerUserId.trim() || 'local_default',
          input.projectId.trim(),
          input.runId.trim(),
          input.toolName.trim(),
          input.targetRefId?.trim() || null,
          input.sceneNumber ?? null,
          input.initialStageLabel ?? 'Na fila',
          initialCheckpoint.step,
          JSON.stringify([initialCheckpoint]),
          now,
          now,
        )
      return this.getJob(jobId)!
    })

    this.emitUpdate(job)
    return job
  }

  async recordCheckpoint(input: {
    jobId: string
    status?: AiStudioAsyncJobStatus
    checkpoint: string
    progressPercent: number
    stageLabel: string
    detail?: string
    providerJobId?: string | null
  }): Promise<AiStudioAsyncJobRecord | null> {
    const updated = await withSerializedDbMutation(() => {
      const current = this.getJob(input.jobId)
      if (!current) return null
      const now = new Date().toISOString()
      const boundedProgress = Math.max(0, Math.min(100, Number(input.progressPercent.toFixed(1))))
      const entry: AiStudioAsyncJobCheckpoint = {
        step: input.checkpoint,
        atIso: now,
        progressPercent: boundedProgress,
        detail: input.detail,
      }
      const nextCheckpoints = [...current.checkpoints, entry]
      const nextStatus = input.status ?? current.status
      const nextProviderId =
        input.providerJobId !== undefined ? input.providerJobId : current.providerJobId

      getDb()
        .prepare(
          `UPDATE ai_studio_async_jobs
           SET status = ?, progress_percent = ?, stage_label = ?, last_checkpoint = ?,
               checkpoints_json = ?, provider_job_id = ?, updated_at = ?
           WHERE job_id = ?`,
        )
        .run(
          nextStatus,
          boundedProgress,
          input.stageLabel,
          input.checkpoint,
          JSON.stringify(nextCheckpoints),
          nextProviderId,
          now,
          current.jobId,
        )
      return this.getJob(current.jobId)
    })

    if (updated) this.emitUpdate(updated)
    return updated
  }

  async completeJob(input: {
    jobId: string
    providerJobId?: string | null
    result?: Record<string, unknown>
    reconciled?: boolean
  }): Promise<AiStudioAsyncJobRecord | null> {
    const updated = await withSerializedDbMutation(() => {
      const current = this.getJob(input.jobId)
      if (!current) return null
      const now = new Date().toISOString()
      const cp: AiStudioAsyncJobCheckpoint = {
        step: input.reconciled ? 'job_reconciled_completed' : 'job_completed',
        atIso: now,
        progressPercent: 100,
        detail: 'Concluído e persistido com sucesso',
      }
      getDb()
        .prepare(
          `UPDATE ai_studio_async_jobs
           SET status = 'completed', progress_percent = 100, stage_label = 'Concluído',
               last_checkpoint = ?, checkpoints_json = ?, provider_job_id = COALESCE(?, provider_job_id),
               result_json = ?, error_code = NULL, error_message = NULL,
               reconciled_at = COALESCE(?, reconciled_at), updated_at = ?
           WHERE job_id = ?`,
        )
        .run(
          cp.step,
          JSON.stringify([...current.checkpoints, cp]),
          input.providerJobId ?? null,
          input.result ? JSON.stringify(input.result) : null,
          input.reconciled ? now : null,
          now,
          current.jobId,
        )
      return this.getJob(current.jobId)
    })
    if (updated) this.emitUpdate(updated)
    return updated
  }

  async failJob(input: {
    jobId: string
    errorCode: string
    errorMessage: string
    recoverable?: boolean
    providerJobId?: string | null
  }): Promise<AiStudioAsyncJobRecord | null> {
    const updated = await withSerializedDbMutation(() => {
      const current = this.getJob(input.jobId)
      if (!current) return null
      const now = new Date().toISOString()
      const nextStatus: AiStudioAsyncJobStatus = input.recoverable
        ? 'interrupted_recoverable'
        : 'failed'
      const cp: AiStudioAsyncJobCheckpoint = {
        step: input.recoverable ? 'job_interrupted_recoverable' : 'job_failed',
        atIso: now,
        progressPercent: current.progressPercent,
        detail: `${input.errorCode}: ${input.errorMessage}`,
      }
      getDb()
        .prepare(
          `UPDATE ai_studio_async_jobs
           SET status = ?, stage_label = ?, last_checkpoint = ?, checkpoints_json = ?,
               provider_job_id = COALESCE(?, provider_job_id),
               error_code = ?, error_message = ?, updated_at = ?
           WHERE job_id = ?`,
        )
        .run(
          nextStatus,
          input.recoverable ? 'Aguardando reconciliação/recuperação' : 'Falhou',
          cp.step,
          JSON.stringify([...current.checkpoints, cp]),
          input.providerJobId ?? null,
          input.errorCode,
          input.errorMessage,
          now,
          current.jobId,
        )
      return this.getJob(current.jobId)
    })
    if (updated) this.emitUpdate(updated)
    return updated
  }

  /**
   * Cancela novas tarefas pendentes (`queued`) de uma run e bloqueia novos disparos subsequentes,
   * sem corromper nem duplicar jobs que já foram submetidos ao provedor externo (`awaiting_provider` / `downloading`).
   */
  async cancelNewAndQueuedTasksForRun(
    runId: string,
    reason = 'Cancelamento de novas tarefas solicitado pelo usuário.',
  ): Promise<{
    cancelledJobIds: string[]
    inFlightProtectedJobIds: string[]
  }> {
    this.cancelledRuns.add(runId.trim())
    const cancelledJobs: AiStudioAsyncJobRecord[] = []
    const inFlightProtectedJobIds: string[] = []

    await withSerializedDbMutation(() => {
      const rows = this.listJobsByRun(runId)
      const now = new Date().toISOString()
      for (const job of rows) {
        if (job.status === 'queued') {
          const cp: AiStudioAsyncJobCheckpoint = {
            step: 'job_cancelled_before_provider_dispatch',
            atIso: now,
            progressPercent: job.progressPercent,
            detail: reason,
          }
          getDb()
            .prepare(
              `UPDATE ai_studio_async_jobs
               SET status = 'cancelled', stage_label = 'Cancelado antes do envio',
                   last_checkpoint = ?, checkpoints_json = ?, cancel_requested_at = ?,
                   error_code = 'CANCELLED_BY_USER', error_message = ?, updated_at = ?
               WHERE job_id = ?`,
            )
            .run(cp.step, JSON.stringify([...job.checkpoints, cp]), now, reason, now, job.jobId)
          const fresh = this.getJob(job.jobId)
          if (fresh) cancelledJobs.push(fresh)
        } else if (
          job.status === 'running' ||
          job.status === 'awaiting_provider' ||
          job.status === 'downloading'
        ) {
          getDb()
            .prepare(
              `UPDATE ai_studio_async_jobs
               SET cancel_requested_at = COALESCE(cancel_requested_at, ?), updated_at = ?
               WHERE job_id = ?`,
            )
            .run(now, now, job.jobId)
          inFlightProtectedJobIds.push(job.jobId)
        }
      }
    })

    for (const cj of cancelledJobs) {
      this.emitUpdate(cj)
    }
    return {
      cancelledJobIds: cancelledJobs.map((j) => j.jobId),
      inFlightProtectedJobIds,
    }
  }

  /**
   * Executado na inicialização do Atlas (`bootAtlasApp`): converte jobs interrompidos por fechamento/queda
   * do aplicativo em `interrupted_recoverable` e marca entradas `reserved` órfãs no `ai_studio_cost_ledger`
   * como `uncertain_needs_reconciliation` quando já possuíam `provider_job_id`, prevenindo duplicidade!
   */
  async recoverInterruptedJobsOnBoot(): Promise<{
    recoveredJobsCount: number
    flaggedLedgerEntriesCount: number
    recoveredJobIds: string[]
  }> {
    const updatedJobs: AiStudioAsyncJobRecord[] = []
    let flaggedLedgerEntriesCount = 0

    await withSerializedDbMutation(() => {
      const db = getDb()
      const now = new Date().toISOString()

      const activeRows = db
        .prepare(
          `SELECT * FROM ai_studio_async_jobs
           WHERE status IN ('queued', 'running', 'awaiting_provider', 'downloading', 'reconciling')`,
        )
        .all() as Array<Record<string, unknown>>

      for (const raw of activeRows) {
        const job = mapJobRow(raw)
        const cp: AiStudioAsyncJobCheckpoint = {
          step: 'recovered_after_atlas_restart',
          atIso: now,
          progressPercent: job.progressPercent,
          detail: job.providerJobId
            ? `Reinicialização detectada com job externo ${job.providerJobId}; aguardando reconciliação sem reenvio.`
            : 'Reinicialização detectada antes de submissão externa.',
        }
        db.prepare(
          `UPDATE ai_studio_async_jobs
           SET status = 'interrupted_recoverable',
               stage_label = 'Interrompido na reinicialização — pronto para reconciliar',
               last_checkpoint = ?, checkpoints_json = ?, updated_at = ?
           WHERE job_id = ?`,
        ).run(cp.step, JSON.stringify([...job.checkpoints, cp]), now, job.jobId)
        const fresh = this.getJob(job.jobId)
        if (fresh) updatedJobs.push(fresh)
      }

      const reservedWithProvider = db
        .prepare(
          `SELECT request_id FROM ai_studio_cost_ledger
           WHERE status = 'reserved' AND provider_job_id IS NOT NULL AND TRIM(provider_job_id) != ''
             AND COALESCE(is_mock, 0) = 0
             AND provider_job_id NOT LIKE 'dryrun-%' AND provider_job_id NOT LIKE 'mock-%'`,
        )
        .all() as Array<{ request_id: string }>

      for (const entry of reservedWithProvider) {
        db.prepare(
          `UPDATE ai_studio_cost_ledger
           SET status = 'uncertain_needs_reconciliation',
               error_code = COALESCE(error_code, 'ATLAS_RESTART_IN_FLIGHT_JOB'),
               updated_at = ?
           WHERE request_id = ?`,
        ).run(now, entry.request_id)
        flaggedLedgerEntriesCount += 1
      }
    })

    for (const j of updatedJobs) {
      this.emitUpdate(j)
    }

    return {
      recoveredJobsCount: updatedJobs.length,
      flaggedLedgerEntriesCount,
      recoveredJobIds: updatedJobs.map((j) => j.jobId),
    }
  }
}

export const defaultAiStudioAsyncJobManager = new AiStudioAsyncJobManager()
