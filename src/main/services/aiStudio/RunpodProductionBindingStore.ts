import crypto from 'node:crypto'
import { getDb } from '../../db/database'
import type { LtxPresetRuntimeId } from '../../../shared/aiStudio/ltx23Provisioning'
import { resolveProductionLtxPreset } from '../../../shared/aiStudio/ltxVersionCatalog'
import type { RunpodPreparationPhase } from '../../../shared/runpodGpuSelection'

/**
 * Associação persistente e isolada Produção ↔ Ambiente GPU RunPod/ComfyUI (Migração v74).
 *
 * Cada produção possui exatamente um registro ativo (`run_id PRIMARY KEY`) contendo:
 * - ID da produção, projeto, lote e preset LTX
 * - ID do Pod, nome, modelo da GPU, VRAM, datacenter, storage e preço efetivo por hora
 * - Endpoint ComfyUI (apenas URL pública/proxy; jamais persiste senhas ou tokens)
 * - Estado do ambiente e estado de preparação
 * - Jobs enviados (`submittedJobs`), jobs pendentes (`pendingJobs`) e arquivos gerados (`generatedFiles`)
 * - Token transacional de provisionamento (`provisioningAttemptToken`) para impedir criação
 *   duplicada de Pods para a mesma produção em chamadas concorrentes.
 */

export type RunpodProductionEnvironmentState =
  | 'idle'
  | 'waiting_gpu'
  | 'provisioning'
  | 'preparing'
  | 'ready'
  | 'rendering'
  | 'recovering'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'terminated'

export type RunpodBoundSubmittedJob = {
  sceneNumber: number
  sceneId: string
  requestId: string
  providerJobId: string | null
  submittedAt: string
}

export type RunpodBoundPendingJob = {
  sceneNumber: number
  sceneId: string
  requestId: string
}

export type RunpodBoundGeneratedFile = {
  sceneNumber: number
  sceneId: string
  assetId: string | null
  localPath: string
  sha256?: string | null
  recordedAt: string
}

export type RunpodProductionBindingRecord = {
  runId: string
  ownerUserId: string
  projectId: string
  projectName: string | null
  batchId: string | null
  batchRequestId: string | null
  workflowPreset: LtxPresetRuntimeId
  podId: string | null
  podName: string | null
  gpuType: string | null
  vramGb: number | null
  dataCenterId: string | null
  storageMode: 'reuse_active_pod' | 'network_volume' | 'global_volume' | 'ephemeral_other_dc' | 'none'
  storageVolumeId: string | null
  storageVolumeName: string | null
  costPerHr: number | null
  comfyEndpoint: string | null
  environmentState: RunpodProductionEnvironmentState
  preparationPhase: RunpodPreparationPhase
  preparationMessage: string
  submittedJobs: RunpodBoundSubmittedJob[]
  pendingJobs: RunpodBoundPendingJob[]
  generatedFiles: RunpodBoundGeneratedFile[]
  provisioningAttemptToken: string | null
  createdAt: string
  updatedAt: string
  terminatedAt: string | null
}

const ACTIVE_ENV_STATES: readonly RunpodProductionEnvironmentState[] = [
  'waiting_gpu',
  'provisioning',
  'preparing',
  'ready',
  'rendering',
  'recovering',
]

const BUSY_POD_STATES: readonly RunpodProductionEnvironmentState[] = [
  'provisioning',
  'preparing',
  'ready',
  'rendering',
  'recovering',
]

function safeJsonParse<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== 'string' || !raw.trim()) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function sanitizeEndpointUrl(raw: string | null | undefined): string | null {
  const trimmed = String(raw ?? '').trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    parsed.username = ''
    parsed.password = ''
    parsed.searchParams.delete('token')
    parsed.searchParams.delete('password')
    return parsed.toString().replace(/\/+$/, '')
  } catch {
    return trimmed.replace(/[?&](?:token|password)=[^&\s]+/gi, '')
  }
}

function mapRow(row: Record<string, unknown>): RunpodProductionBindingRecord {
  const rawPreset = String(row.workflow_preset ?? 'ltx-2.3-hq-a')
  const workflowPreset: LtxPresetRuntimeId = resolveProductionLtxPreset(rawPreset)
  const rawStorageMode = String(row.storage_mode ?? 'none')
  const storageMode: RunpodProductionBindingRecord['storageMode'] =
    rawStorageMode === 'reuse_active_pod' ||
    rawStorageMode === 'network_volume' ||
    rawStorageMode === 'global_volume' ||
    rawStorageMode === 'ephemeral_other_dc'
      ? rawStorageMode
      : 'none'
  return {
    runId: String(row.run_id),
    ownerUserId: String(row.owner_user_id ?? 'local_default'),
    projectId: String(row.project_id),
    projectName: row.project_name == null ? null : String(row.project_name),
    batchId: row.batch_id == null ? null : String(row.batch_id),
    batchRequestId: row.batch_request_id == null ? null : String(row.batch_request_id),
    workflowPreset,
    podId: row.pod_id == null ? null : String(row.pod_id),
    podName: row.pod_name == null ? null : String(row.pod_name),
    gpuType: row.gpu_type == null ? null : String(row.gpu_type),
    vramGb: row.vram_gb == null ? null : Number(row.vram_gb),
    dataCenterId: row.data_center_id == null ? null : String(row.data_center_id),
    storageMode,
    storageVolumeId: row.storage_volume_id == null ? null : String(row.storage_volume_id),
    storageVolumeName: row.storage_volume_name == null ? null : String(row.storage_volume_name),
    costPerHr: row.cost_per_hr == null ? null : Number(row.cost_per_hr),
    comfyEndpoint: row.comfy_endpoint == null ? null : String(row.comfy_endpoint),
    environmentState: String(row.environment_state ?? 'idle') as RunpodProductionEnvironmentState,
    preparationPhase: String(row.preparation_phase ?? 'idle') as RunpodPreparationPhase,
    preparationMessage: String(row.preparation_message ?? ''),
    submittedJobs: safeJsonParse<RunpodBoundSubmittedJob[]>(row.submitted_jobs_json, []),
    pendingJobs: safeJsonParse<RunpodBoundPendingJob[]>(row.pending_jobs_json, []),
    generatedFiles: safeJsonParse<RunpodBoundGeneratedFile[]>(row.generated_files_json, []),
    provisioningAttemptToken:
      row.provisioning_attempt_token == null ? null : String(row.provisioning_attempt_token),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    terminatedAt: row.terminated_at == null ? null : String(row.terminated_at),
  }
}

export class RunpodProductionBindingStore {
  /** Trava transacional síncrona em memória por produção para impedir criação duplicada de Pod. */
  private readonly inMemoryProvisioningTokens = new Map<string, string>()

  constructor(private readonly now: () => number = () => Date.now()) {}

  private iso(): string {
    return new Date(this.now()).toISOString()
  }

  private ensureTableSafe(): boolean {
    try {
      getDb().exec(`
        CREATE TABLE IF NOT EXISTS ai_studio_runpod_production_bindings (
          run_id TEXT PRIMARY KEY,
          owner_user_id TEXT NOT NULL DEFAULT 'local_default',
          project_id TEXT NOT NULL,
          project_name TEXT,
          batch_id TEXT,
          batch_request_id TEXT,
          workflow_preset TEXT NOT NULL DEFAULT 'ltx-2.3-hq-a',
          pod_id TEXT,
          pod_name TEXT,
          gpu_type TEXT,
          vram_gb REAL,
          data_center_id TEXT,
          storage_mode TEXT NOT NULL DEFAULT 'none',
          storage_volume_id TEXT,
          storage_volume_name TEXT,
          cost_per_hr REAL,
          comfy_endpoint TEXT,
          environment_state TEXT NOT NULL DEFAULT 'idle',
          preparation_phase TEXT NOT NULL DEFAULT 'idle',
          preparation_message TEXT NOT NULL DEFAULT '',
          submitted_jobs_json TEXT NOT NULL DEFAULT '[]',
          pending_jobs_json TEXT NOT NULL DEFAULT '[]',
          generated_files_json TEXT NOT NULL DEFAULT '[]',
          provisioning_attempt_token TEXT,
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          terminated_at TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_ai_studio_runpod_bindings_pod
          ON ai_studio_runpod_production_bindings(pod_id);
        CREATE INDEX IF NOT EXISTS idx_ai_studio_runpod_bindings_state
          ON ai_studio_runpod_production_bindings(environment_state, updated_at DESC);
      `)
      return true
    } catch {
      return false
    }
  }

  getByRunId(runId: string): RunpodProductionBindingRecord | null {
    if (!runId.trim() || !this.ensureTableSafe()) return null
    try {
      const row = getDb()
        .prepare('SELECT * FROM ai_studio_runpod_production_bindings WHERE run_id = ?')
        .get(runId) as Record<string, unknown> | undefined
      return row ? mapRow(row) : null
    } catch {
      return null
    }
  }

  getByPodId(podId: string): RunpodProductionBindingRecord | null {
    if (!podId.trim() || !this.ensureTableSafe()) return null
    try {
      const row = getDb()
        .prepare(
          `SELECT * FROM ai_studio_runpod_production_bindings
           WHERE pod_id = ?
           ORDER BY updated_at DESC
           LIMIT 1`,
        )
        .get(podId) as Record<string, unknown> | undefined
      return row ? mapRow(row) : null
    } catch {
      return null
    }
  }

  listActiveBindings(): RunpodProductionBindingRecord[] {
    if (!this.ensureTableSafe()) return []
    try {
      const placeholders = ACTIVE_ENV_STATES.map(() => '?').join(', ')
      const rows = getDb()
        .prepare(
          `SELECT * FROM ai_studio_runpod_production_bindings
           WHERE environment_state IN (${placeholders})
           ORDER BY created_at ASC`,
        )
        .all(...ACTIVE_ENV_STATES) as Array<Record<string, unknown>>
      return rows.map(mapRow)
    } catch {
      return []
    }
  }

  listAllBindings(limit = 100): RunpodProductionBindingRecord[] {
    if (!this.ensureTableSafe()) return []
    try {
      const safeLimit = Math.max(1, Math.min(500, Math.floor(limit)))
      const rows = getDb()
        .prepare(
          `SELECT * FROM ai_studio_runpod_production_bindings
           ORDER BY updated_at DESC
           LIMIT ?`,
        )
        .all(safeLimit) as Array<Record<string, unknown>>
      return rows.map(mapRow)
    } catch {
      return []
    }
  }

  /** Retorna os IDs de Pods que estão em uso ativo por produções (excluindo opcionalmente `excludeRunId`). */
  listBusyPodIds(excludeRunId?: string | null): string[] {
    if (!this.ensureTableSafe()) return []
    try {
      const placeholders = BUSY_POD_STATES.map(() => '?').join(', ')
      const rows = excludeRunId
        ? (getDb()
            .prepare(
              `SELECT DISTINCT pod_id FROM ai_studio_runpod_production_bindings
               WHERE pod_id IS NOT NULL AND pod_id != ''
                 AND environment_state IN (${placeholders})
                 AND run_id != ?`,
            )
            .all(...BUSY_POD_STATES, excludeRunId) as Array<{ pod_id: string }>)
        : (getDb()
            .prepare(
              `SELECT DISTINCT pod_id FROM ai_studio_runpod_production_bindings
               WHERE pod_id IS NOT NULL AND pod_id != ''
                 AND environment_state IN (${placeholders})`,
            )
            .all(...BUSY_POD_STATES) as Array<{ pod_id: string }>)
      return rows.map((r) => String(r.pod_id)).filter(Boolean)
    } catch {
      return []
    }
  }

  /**
   * Adquire trava transacional idempotente de provisionamento para uma produção.
   * Se já existe uma tentativa de provisionamento em curso em RAM para o mesmo `runId`,
   * devolve `{ acquired: false }` impedindo criação duplicada de Pod.
   */
  tryAcquireProvisioningLock(input: {
    runId: string
    ownerUserId: string
    projectId: string
    projectName?: string | null
    batchId?: string | null
    batchRequestId?: string | null
    workflowPreset?: LtxPresetRuntimeId
  }): { acquired: boolean; token: string | null; existing: RunpodProductionBindingRecord | null } {
    const existing = this.getByRunId(input.runId)
    if (this.inMemoryProvisioningTokens.has(input.runId)) {
      return { acquired: false, token: null, existing }
    }
    const token = crypto.randomUUID()
    this.inMemoryProvisioningTokens.set(input.runId, token)
    const updated = this.upsertBinding({
      runId: input.runId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      projectName: input.projectName ?? existing?.projectName ?? null,
      batchId: input.batchId ?? existing?.batchId ?? null,
      batchRequestId: input.batchRequestId ?? existing?.batchRequestId ?? null,
      workflowPreset: input.workflowPreset ?? existing?.workflowPreset ?? 'ltx-2.3-hq-a',
      environmentState: 'provisioning',
      preparationPhase: 'evaluating_catalog',
      preparationMessage: 'Iniciando seleção e provisionamento isolado de GPU para a produção…',
      provisioningAttemptToken: token,
      terminatedAt: null,
    })
    return { acquired: true, token, existing: updated }
  }

  releaseProvisioningLock(runId: string, token?: string | null): void {
    const current = this.inMemoryProvisioningTokens.get(runId)
    if (!current) return
    if (!token || current === token) {
      this.inMemoryProvisioningTokens.delete(runId)
    }
  }

  hasInMemoryProvisioningLock(runId: string): boolean {
    return this.inMemoryProvisioningTokens.has(runId)
  }

  upsertBinding(input: {
    runId: string
    ownerUserId?: string
    projectId?: string
    projectName?: string | null
    batchId?: string | null
    batchRequestId?: string | null
    workflowPreset?: LtxPresetRuntimeId
    podId?: string | null
    podName?: string | null
    gpuType?: string | null
    vramGb?: number | null
    dataCenterId?: string | null
    storageMode?: RunpodProductionBindingRecord['storageMode']
    storageVolumeId?: string | null
    storageVolumeName?: string | null
    costPerHr?: number | null
    comfyEndpoint?: string | null
    environmentState?: RunpodProductionEnvironmentState
    preparationPhase?: RunpodPreparationPhase
    preparationMessage?: string
    submittedJobs?: RunpodBoundSubmittedJob[]
    pendingJobs?: RunpodBoundPendingJob[]
    generatedFiles?: RunpodBoundGeneratedFile[]
    provisioningAttemptToken?: string | null
    terminatedAt?: string | null
  }): RunpodProductionBindingRecord | null {
    if (!input.runId.trim() || !this.ensureTableSafe()) return null
    const existing = this.getByRunId(input.runId)
    const now = this.iso()

    const ownerUserId = input.ownerUserId ?? existing?.ownerUserId ?? 'local_default'
    const projectId = input.projectId ?? existing?.projectId ?? input.runId
    const projectName = input.projectName !== undefined ? input.projectName : (existing?.projectName ?? null)
    const batchId = input.batchId !== undefined ? input.batchId : (existing?.batchId ?? null)
    const batchRequestId =
      input.batchRequestId !== undefined ? input.batchRequestId : (existing?.batchRequestId ?? null)
    const workflowPreset = input.workflowPreset ?? existing?.workflowPreset ?? 'ltx-2.3-hq-a'
    const podId = input.podId !== undefined ? input.podId : (existing?.podId ?? null)
    const podName = input.podName !== undefined ? input.podName : (existing?.podName ?? null)
    const gpuType = input.gpuType !== undefined ? input.gpuType : (existing?.gpuType ?? null)
    const vramGb = input.vramGb !== undefined ? input.vramGb : (existing?.vramGb ?? null)
    const dataCenterId = input.dataCenterId !== undefined ? input.dataCenterId : (existing?.dataCenterId ?? null)
    const storageMode = input.storageMode ?? existing?.storageMode ?? 'none'
    const storageVolumeId =
      input.storageVolumeId !== undefined ? input.storageVolumeId : (existing?.storageVolumeId ?? null)
    const storageVolumeName =
      input.storageVolumeName !== undefined ? input.storageVolumeName : (existing?.storageVolumeName ?? null)
    const costPerHr = input.costPerHr !== undefined ? input.costPerHr : (existing?.costPerHr ?? null)
    const comfyEndpoint =
      input.comfyEndpoint !== undefined
        ? sanitizeEndpointUrl(input.comfyEndpoint)
        : (existing?.comfyEndpoint ?? null)
    const environmentState = input.environmentState ?? existing?.environmentState ?? 'idle'
    const preparationPhase = input.preparationPhase ?? existing?.preparationPhase ?? 'idle'
    const preparationMessage = input.preparationMessage ?? existing?.preparationMessage ?? ''
    const submittedJobs = input.submittedJobs ?? existing?.submittedJobs ?? []
    const pendingJobs = input.pendingJobs ?? existing?.pendingJobs ?? []
    const generatedFiles = input.generatedFiles ?? existing?.generatedFiles ?? []
    const provisioningAttemptToken =
      input.provisioningAttemptToken !== undefined
        ? input.provisioningAttemptToken
        : (existing?.provisioningAttemptToken ?? null)
    const terminatedAt = input.terminatedAt !== undefined ? input.terminatedAt : (existing?.terminatedAt ?? null)

    try {
      getDb()
        .prepare(
          `INSERT INTO ai_studio_runpod_production_bindings (
            run_id, owner_user_id, project_id, project_name, batch_id, batch_request_id, workflow_preset,
            pod_id, pod_name, gpu_type, vram_gb, data_center_id, storage_mode, storage_volume_id,
            storage_volume_name, cost_per_hr, comfy_endpoint, environment_state, preparation_phase,
            preparation_message, submitted_jobs_json, pending_jobs_json, generated_files_json,
            provisioning_attempt_token, created_at, updated_at, terminated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(run_id) DO UPDATE SET
            owner_user_id = excluded.owner_user_id,
            project_id = excluded.project_id,
            project_name = excluded.project_name,
            batch_id = excluded.batch_id,
            batch_request_id = excluded.batch_request_id,
            workflow_preset = excluded.workflow_preset,
            pod_id = excluded.pod_id,
            pod_name = excluded.pod_name,
            gpu_type = excluded.gpu_type,
            vram_gb = excluded.vram_gb,
            data_center_id = excluded.data_center_id,
            storage_mode = excluded.storage_mode,
            storage_volume_id = excluded.storage_volume_id,
            storage_volume_name = excluded.storage_volume_name,
            cost_per_hr = excluded.cost_per_hr,
            comfy_endpoint = excluded.comfy_endpoint,
            environment_state = excluded.environment_state,
            preparation_phase = excluded.preparation_phase,
            preparation_message = excluded.preparation_message,
            submitted_jobs_json = excluded.submitted_jobs_json,
            pending_jobs_json = excluded.pending_jobs_json,
            generated_files_json = excluded.generated_files_json,
            provisioning_attempt_token = excluded.provisioning_attempt_token,
            updated_at = excluded.updated_at,
            terminated_at = excluded.terminated_at`,
        )
        .run(
          input.runId,
          ownerUserId,
          projectId,
          projectName,
          batchId,
          batchRequestId,
          workflowPreset,
          podId,
          podName,
          gpuType,
          vramGb,
          dataCenterId,
          storageMode,
          storageVolumeId,
          storageVolumeName,
          costPerHr,
          comfyEndpoint,
          environmentState,
          preparationPhase,
          preparationMessage.slice(0, 500),
          JSON.stringify(submittedJobs.slice(-200)),
          JSON.stringify(pendingJobs.slice(-200)),
          JSON.stringify(generatedFiles.slice(-200)),
          provisioningAttemptToken,
          existing?.createdAt ?? now,
          now,
          terminatedAt,
        )
      return this.getByRunId(input.runId)
    } catch {
      return null
    }
  }

  recordSubmittedJob(
    runId: string,
    job: { sceneNumber: number; sceneId: string; requestId: string; providerJobId?: string | null },
  ): RunpodProductionBindingRecord | null {
    const existing = this.getByRunId(runId)
    if (!existing) return null
    const submitted = [...existing.submittedJobs]
    const idx = submitted.findIndex((j) => j.requestId === job.requestId)
    const entry: RunpodBoundSubmittedJob = {
      sceneNumber: job.sceneNumber,
      sceneId: job.sceneId,
      requestId: job.requestId,
      providerJobId: job.providerJobId ?? null,
      submittedAt: this.iso(),
    }
    if (idx >= 0) submitted[idx] = entry
    else submitted.push(entry)
    return this.upsertBinding({
      runId,
      submittedJobs: submitted,
      environmentState: 'rendering',
      preparationPhase: 'rendering',
    })
  }

  setPendingJobs(runId: string, pendingJobs: RunpodBoundPendingJob[]): RunpodProductionBindingRecord | null {
    const existing = this.getByRunId(runId)
    if (!existing) return null
    return this.upsertBinding({ runId, pendingJobs })
  }

  recordGeneratedFile(
    runId: string,
    file: {
      sceneNumber: number
      sceneId: string
      assetId?: string | null
      localPath: string
      sha256?: string | null
    },
  ): RunpodProductionBindingRecord | null {
    const existing = this.getByRunId(runId)
    if (!existing) return null
    const files = [...existing.generatedFiles]
    if (!files.some((f) => f.localPath === file.localPath && f.sceneNumber === file.sceneNumber)) {
      files.push({
        sceneNumber: file.sceneNumber,
        sceneId: file.sceneId,
        assetId: file.assetId ?? null,
        localPath: file.localPath,
        sha256: file.sha256 ?? null,
        recordedAt: this.iso(),
      })
    }
    const pending = existing.pendingJobs.filter((p) => p.sceneNumber !== file.sceneNumber)
    return this.upsertBinding({
      runId,
      generatedFiles: files,
      pendingJobs: pending,
    })
  }

  markTerminated(
    runId: string,
    options: { finalState?: 'completed' | 'terminated' | 'paused' | 'failed'; detail?: string } = {},
  ): RunpodProductionBindingRecord | null {
    this.inMemoryProvisioningTokens.delete(runId)
    const existing = this.getByRunId(runId)
    if (!existing) return null
    const finalState = options.finalState ?? 'terminated'
    return this.upsertBinding({
      runId,
      environmentState: finalState,
      preparationPhase: finalState === 'failed' ? 'error' : 'idle',
      preparationMessage: options.detail ?? existing.preparationMessage,
      provisioningAttemptToken: null,
      terminatedAt: finalState === 'paused' ? null : this.iso(),
    })
  }

  deleteByRunId(runId: string): void {
    this.inMemoryProvisioningTokens.delete(runId)
    if (!this.ensureTableSafe()) return
    try {
      getDb().prepare('DELETE FROM ai_studio_runpod_production_bindings WHERE run_id = ?').run(runId)
    } catch {
      /* ignore */
    }
  }

  resetInMemoryLocksForTest(): void {
    this.inMemoryProvisioningTokens.clear()
  }
}

export const defaultRunpodProductionBindingStore = new RunpodProductionBindingStore()

