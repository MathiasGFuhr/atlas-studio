import path from 'node:path'
import { safeStorage } from 'electron'
import { getDb } from '../../db/database'
import type {
  ComfyApiWorkflow,
  ComfyBatch,
  ComfyBatchStatus,
  ComfyConfig,
  ComfyJob,
  ComfyJobStatus,
  ComfyOutputFile,
  ComfyWorkflowMapping,
} from '../../../shared/comfy'
import {
  getBuiltInComfyWorkflowTemplate,
  isComfyBuiltInPreset,
  normalizeComfyConfig,
} from '../../../shared/comfy'
import type { LtxPresetRuntimeId } from '../../../shared/aiStudio/ltx23Provisioning'
import {
  decodeRunpodSecret,
  encodeRunpodSecret,
  type RunpodSecretCodec,
} from './runpod/runpodSecretStore'
import {
  decodeRunpodS3Secrets,
  encodeRunpodS3Secrets,
  type RunpodS3SecretBundle,
} from './runpod/runpodS3SecretStore'
import type { RunpodS3Credentials } from './runpod/RunpodS3Client'

export type ComfyJobPatch = Partial<
  Pick<ComfyJob, 'status' | 'promptId' | 'outputPath' | 'error' | 'attempts' | 'seed' | 'createdAt' | 'imagePath' | 'audioPath' | 'prompt' | 'duration'>
> & { output?: ComfyOutputFile | null }

export type StoredComfyJob = ComfyJob & { output: ComfyOutputFile | null }

export type ComfyBatchSetup = {
  baseUrl: string
  workflow: ComfyApiWorkflow
  mapping: ComfyWorkflowMapping
  queueSize: number
  trimToAudio: boolean
  /** Opcional: recorte vertical centralizado 1920×1088 -> 1920×1080 (HQ-B). */
  cropTo1080p?: boolean
  /** False somente para uma nova versão solicitada explicitamente de uma cena. */
  reuseExistingOutputs?: boolean
  managedRunpod?: { preset: LtxPresetRuntimeId }
  /** O Pod da URL manual deste lote já foi apagado; cenas restantes precisam de outra conexão. */
  podReleased?: boolean
}
export interface ComfyStore {
  getConfig(): ComfyConfig
  getWorkflow(): ComfyApiWorkflow | null
  createBatch(batch: ComfyBatch, jobs: ComfyJob[], setup?: ComfyBatchSetup): void
  addJob?(job: ComfyJob): void
  getBatchSetup?(id: string): ComfyBatchSetup | null
  updateBatchSetup?(id: string, setup: ComfyBatchSetup, auth: string): void
  getBatch(id: string): ComfyBatch | null
  latestBatch(): ComfyBatch | null
  activeBatches(): ComfyBatch[]
  updateBatch(id: string, patch: Partial<Pick<ComfyBatch, 'status' | 'lastError' | 'outputDir'>>): void
  listJobs(batchId: string): StoredComfyJob[]
  updateJob(id: string, patch: ComfyJobPatch): void
}

const CONFIG_KEY = 'comfyConfig'
const WORKFLOW_KEY = 'comfyWorkflowJson'
const CUSTOM_WORKFLOW_NAME_KEY = 'comfyCustomWorkflowName'
/** Legacy plaintext — migrado para encrypted quando safeStorage estiver disponível. */
const RUNPOD_API_KEY = 'comfyRunpodApiKey'
const RUNPOD_API_KEY_ENC = 'comfyRunpodApiKeyEnc'
const COMFY_HTTP_AUTH = 'comfyHttpAuth'
const COMFY_HTTP_AUTH_ENC = 'comfyHttpAuthEnc'
const COMFY_HF_TOKEN = 'comfyHfToken'
const COMFY_HF_TOKEN_ENC = 'comfyHfTokenEnc'

function runpodSecretCodec(): RunpodSecretCodec | null {
  try {
    return {
      isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
      encryptString: (plain) => safeStorage.encryptString(plain),
      decryptString: (buffer) => safeStorage.decryptString(buffer),
    }
  } catch {
    return null
  }
}

type BatchRow = {
  id: string
  project_id: string | null
  output_dir: string
  status: string
  last_error: string | null
  created_at: string
  updated_at: string
}

type JobRow = {
  id: string
  batch_id: string
  ref_id: string
  scene_number: number
  image_path: string
  audio_path: string
  prompt: string
  duration: number
  seed: number
  status: string
  prompt_id: string | null
  output_json: string | null
  output_path: string | null
  error: string | null
  attempts: number
  created_at: string
  updated_at: string
}

function readSetting(key: string): string | null {
  const row = getDb().prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined
  return row?.value ?? null
}

function writeSetting(key: string, value: string) {
  getDb().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, value)
}

function mapBatch(row: BatchRow): ComfyBatch {
  return {
    id: row.id,
    projectId: row.project_id,
    outputDir: row.output_dir,
    status: row.status as ComfyBatchStatus,
    lastError: row.last_error,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function parseOutput(raw: string | null): ComfyOutputFile | null {
  if (!raw) return null
  try {
    return JSON.parse(raw) as ComfyOutputFile
  } catch {
    return null
  }
}

function mapJob(row: JobRow): StoredComfyJob {
  return {
    id: row.id,
    batchId: row.batch_id,
    refId: row.ref_id,
    sceneNumber: Number(row.scene_number),
    imagePath: row.image_path,
    audioPath: row.audio_path,
    prompt: row.prompt,
    duration: Number(row.duration),
    seed: Number(row.seed),
    status: row.status as ComfyJobStatus,
    promptId: row.prompt_id,
    outputPath: row.output_path,
    error: row.error,
    attempts: Number(row.attempts) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    output: parseOutput(row.output_json),
  }
}

const MANUAL_POD_CLEANUP_KEY = 'comfyManualPodCleanup'
const RUNPOD_S3_CREDS = 'comfyRunpodS3Creds'
const RUNPOD_S3_CREDS_ENC = 'comfyRunpodS3CredsEnc'

export const sqliteComfyStore: ComfyStore & {
  saveConfig(config: ComfyConfig): ComfyConfig
  saveWorkflow(workflow: ComfyApiWorkflow, customName?: string): void
  getCustomWorkflow(): { workflow: ComfyApiWorkflow; name: string } | null
  getRunpodApiKey(): string
  saveRunpodApiKey(apiKey: string): void
  getComfyAuthToken(): string
  getComfyAuthTokenSafe(): string
  getBatchComfyAuth(id: string): string | null
  saveComfyAuthToken(token: string): void
  getHfToken(): string
  getHfTokenSafe(): string
  saveHfToken(token: string): void
  getRunpodS3Credentials(): RunpodS3Credentials | null
  saveRunpodS3Credentials(creds: RunpodS3SecretBundle | null): void
  hasRunpodS3Credentials(): boolean
  readManagedRunpodLeases(): import("./runpod/LipsyncRunpodAutoService").ManagedLipsyncLease[]
  writeManagedRunpodLeases(leases: import("./runpod/LipsyncRunpodAutoService").ManagedLipsyncLease[]): void
  canStoreManagedRunpodAuth(): boolean
  readManualPodCleanup(): import('./runpod/ManualPodCleanup').ManualPodCleanupEntry[]
  writeManualPodCleanup(entries: import('./runpod/ManualPodCleanup').ManualPodCleanupEntry[]): void
} = {
  readManualPodCleanup() {
    try {
      const parsed = JSON.parse(readSetting(MANUAL_POD_CLEANUP_KEY) ?? '[]') as unknown
      return Array.isArray(parsed) ? parsed : []
    } catch {
      return []
    }
  },

  writeManualPodCleanup(entries) {
    writeSetting(MANUAL_POD_CLEANUP_KEY, JSON.stringify(entries))
    getDb().persist()
  },

  getConfig() {
    const raw = readSetting(CONFIG_KEY)
    const hasRunpodApiKey = Boolean(this.getRunpodApiKey())
    const hasComfyAuth = Boolean(this.getComfyAuthToken())
    const hasHfToken = Boolean(this.getHfToken())
    if (!raw) return normalizeComfyConfig({ hasRunpodApiKey, hasComfyAuth, hasHfToken })
    try {
      const saved = JSON.parse(raw) as Partial<ComfyConfig> & { runpodManualPodPolicy?: string }
      return normalizeComfyConfig({
        ...saved,
        // Configuração anterior à regra "terminou, desliga e apaga": vale a regra nova até o usuário mudar a chave.
        runpodAutoStopManualPod: saved.runpodManualPodPolicy === 'delete' ? saved.runpodAutoStopManualPod : true,
        hasRunpodApiKey,
        hasComfyAuth,
        hasHfToken,
      })
    } catch {
      return normalizeComfyConfig({ hasRunpodApiKey, hasComfyAuth, hasHfToken })
    }
  },

  saveConfig(config) {
    const next = normalizeComfyConfig({
      ...config,
      hasRunpodApiKey: Boolean(this.getRunpodApiKey()),
      hasComfyAuth: Boolean(this.getComfyAuthToken()),
      hasHfToken: Boolean(this.getHfToken()),
    })
    writeSetting(
      CONFIG_KEY,
      JSON.stringify({
        baseUrl: next.baseUrl,
        queueSize: next.queueSize,
        durationPadding: next.durationPadding,
        trimToAudio: next.trimToAudio,
        cropTo1080p: Boolean(next.cropTo1080p),
        workflowPreset: next.workflowPreset,
        workflowName: next.workflowName,
        workflowMapping: next.workflowMapping,
        runpodAutoInfraEnabled: next.runpodAutoInfraEnabled,
        lipsyncRunpodAutomatic: next.lipsyncRunpodAutomatic,
        runpodAutoStopManualPod: next.runpodAutoStopManualPod,
        runpodManualPodPolicy: 'delete',
        runpodPreferredPodId: next.runpodPreferredPodId,
        runpodDryRunStarts: next.runpodDryRunStarts,
        runpodUseNetworkVolume: next.runpodUseNetworkVolume,
        runpodNetworkVolumeName: next.runpodNetworkVolumeName,
        runpodNetworkVolumeId: next.runpodNetworkVolumeId ?? '',
        runpodUseGlobalVolume: next.runpodUseGlobalVolume,
        runpodGlobalVolumeName: next.runpodGlobalVolumeName,
        runpodGlobalVolumeId: next.runpodGlobalVolumeId ?? '',
        runpodMaxUsdPerHour: next.runpodMaxUsdPerHour,
        runpodMaxConcurrentPods: next.runpodMaxConcurrentPods,
        runpodMaxAggregateUsdPerHour: next.runpodMaxAggregateUsdPerHour,
        runpodRequirePersistentModels: next.runpodRequirePersistentModels,
        runpodSelectionStrategy: next.runpodSelectionStrategy,
        aiStudioComfyMode: next.aiStudioComfyMode,
        aiStudioComfyUrl: next.aiStudioComfyUrl,
      }),
    )
    return next
  },

  getRunpodApiKey() {
    const decoded = decodeRunpodSecret(
      readSetting(RUNPOD_API_KEY_ENC),
      readSetting(RUNPOD_API_KEY),
      runpodSecretCodec(),
    )
    if (decoded.shouldMigrateToEncrypted && decoded.apiKey) {
      this.saveRunpodApiKey(decoded.apiKey)
    }
    return decoded.apiKey
  },

  saveRunpodApiKey(apiKey) {
    const encoded = encodeRunpodSecret(apiKey, runpodSecretCodec())
    const db = getDb()
    if (encoded.mode === 'absent') {
      db.prepare('DELETE FROM settings WHERE key = ?').run(RUNPOD_API_KEY)
      db.prepare('DELETE FROM settings WHERE key = ?').run(RUNPOD_API_KEY_ENC)
      return
    }
    if (encoded.mode === 'encrypted') {
      writeSetting(RUNPOD_API_KEY_ENC, encoded.value)
      db.prepare('DELETE FROM settings WHERE key = ?').run(RUNPOD_API_KEY)
      return
    }
    writeSetting(RUNPOD_API_KEY, encoded.value)
    db.prepare('DELETE FROM settings WHERE key = ?').run(RUNPOD_API_KEY_ENC)
  },

  getComfyAuthToken() {
    const decoded = decodeRunpodSecret(
      readSetting(COMFY_HTTP_AUTH_ENC),
      readSetting(COMFY_HTTP_AUTH),
      runpodSecretCodec(),
    )
    if (decoded.shouldMigrateToEncrypted && decoded.apiKey) {
      this.saveComfyAuthToken(decoded.apiKey)
    }
    return decoded.apiKey
  },

  getComfyAuthTokenSafe() {
    try {
      return this.getComfyAuthToken()
    } catch {
      return ''
    }
  },

  saveComfyAuthToken(token) {
    const encoded = encodeRunpodSecret(token, runpodSecretCodec())
    const db = getDb()
    if (encoded.mode === 'absent') {
      db.prepare('DELETE FROM settings WHERE key = ?').run(COMFY_HTTP_AUTH)
      db.prepare('DELETE FROM settings WHERE key = ?').run(COMFY_HTTP_AUTH_ENC)
      return
    }
    if (encoded.mode === 'encrypted') {
      writeSetting(COMFY_HTTP_AUTH_ENC, encoded.value)
      db.prepare('DELETE FROM settings WHERE key = ?').run(COMFY_HTTP_AUTH)
      return
    }
    writeSetting(COMFY_HTTP_AUTH, encoded.value)
    db.prepare('DELETE FROM settings WHERE key = ?').run(COMFY_HTTP_AUTH_ENC)
  },

  getHfToken() {
    const decoded = decodeRunpodSecret(
      readSetting(COMFY_HF_TOKEN_ENC),
      readSetting(COMFY_HF_TOKEN),
      runpodSecretCodec(),
    )
    if (decoded.shouldMigrateToEncrypted && decoded.apiKey) {
      this.saveHfToken(decoded.apiKey)
    }
    return decoded.apiKey
  },

  getHfTokenSafe() {
    try {
      return this.getHfToken()
    } catch {
      return ''
    }
  },

  saveHfToken(token) {
    const encoded = encodeRunpodSecret(token, runpodSecretCodec())
    const db = getDb()
    if (encoded.mode === 'absent') {
      db.prepare('DELETE FROM settings WHERE key = ?').run(COMFY_HF_TOKEN)
      db.prepare('DELETE FROM settings WHERE key = ?').run(COMFY_HF_TOKEN_ENC)
      return
    }
    if (encoded.mode === 'encrypted') {
      writeSetting(COMFY_HF_TOKEN_ENC, encoded.value)
      db.prepare('DELETE FROM settings WHERE key = ?').run(COMFY_HF_TOKEN)
      return
    }
    writeSetting(COMFY_HF_TOKEN, encoded.value)
    db.prepare('DELETE FROM settings WHERE key = ?').run(COMFY_HF_TOKEN_ENC)
  },

  getRunpodS3Credentials() {
    const decoded = decodeRunpodS3Secrets(
      readSetting(RUNPOD_S3_CREDS_ENC),
      readSetting(RUNPOD_S3_CREDS),
      runpodSecretCodec(),
    )
    if (decoded.shouldMigrateToEncrypted && decoded.credentials) {
      this.saveRunpodS3Credentials(decoded.credentials)
    }
    return decoded.credentials
  },

  saveRunpodS3Credentials(creds) {
    const encoded = encodeRunpodS3Secrets(creds, runpodSecretCodec())
    const db = getDb()
    if (encoded.mode === 'absent') {
      db.prepare('DELETE FROM settings WHERE key = ?').run(RUNPOD_S3_CREDS)
      db.prepare('DELETE FROM settings WHERE key = ?').run(RUNPOD_S3_CREDS_ENC)
      return
    }
    if (encoded.mode === 'encrypted') {
      writeSetting(RUNPOD_S3_CREDS_ENC, encoded.value)
      db.prepare('DELETE FROM settings WHERE key = ?').run(RUNPOD_S3_CREDS)
      return
    }
    writeSetting(RUNPOD_S3_CREDS, encoded.value)
    db.prepare('DELETE FROM settings WHERE key = ?').run(RUNPOD_S3_CREDS_ENC)
  },

  hasRunpodS3Credentials() {
    return Boolean(this.getRunpodS3Credentials())
  },

  getWorkflow() {
    const config = this.getConfig()
    if (isComfyBuiltInPreset(config.workflowPreset)) {
      return getBuiltInComfyWorkflowTemplate(config.workflowPreset).workflow
    }
    const raw = readSetting(WORKFLOW_KEY)
    if (!raw) return null
    try {
      return JSON.parse(raw) as ComfyApiWorkflow
    } catch {
      return null
    }
  },

  getCustomWorkflow() {
    const raw = readSetting(WORKFLOW_KEY)
    if (!raw) return null
    try {
      const workflow = JSON.parse(raw) as ComfyApiWorkflow
      const name = readSetting(CUSTOM_WORKFLOW_NAME_KEY) || 'workflow.json'
      return { workflow, name }
    } catch {
      return null
    }
  },

  saveWorkflow(workflow, customName) {
    writeSetting(WORKFLOW_KEY, JSON.stringify(workflow))
    if (customName?.trim()) {
      writeSetting(CUSTOM_WORKFLOW_NAME_KEY, customName.trim())
    }
  },

  readManagedRunpodLeases() {
    const raw = readSetting('comfyManagedRunpodLeases')
    return raw ? JSON.parse(raw) : []
  },
  writeManagedRunpodLeases(leases) {
    writeSetting('comfyManagedRunpodLeases', JSON.stringify(leases))
    getDb().persist()
  },
  canStoreManagedRunpodAuth() {
    return Boolean(runpodSecretCodec()?.isEncryptionAvailable())
  },
  updateBatchSetup(id, setup, auth) {
    const encoded = encodeRunpodSecret(auth, runpodSecretCodec())
    if (auth && encoded.mode !== 'encrypted') throw new Error('Armazenamento seguro indisponível para a GPU automática.')
    writeSetting('comfyBatchAuth:' + id, encoded.mode === 'encrypted' ? encoded.value : '')
    writeSetting('comfyBatchSetup:' + id, JSON.stringify(setup))
    getDb().persist()
  },

  getBatchComfyAuth(id) {
    const raw = readSetting('comfyBatchAuth:' + id)
    if (raw === null) return null // lote anterior à fixação de credenciais
    if (!raw) return ''
    if (raw === 'CURRENT_CONFIG_ONLY') {
      if (this.getBatchSetup?.(id)?.baseUrl !== this.getConfig().baseUrl) throw new Error('Altere a conexão para o servidor original deste lote: armazenamento seguro de credenciais indisponível.')
      return this.getComfyAuthToken()
    }
    const decoded = decodeRunpodSecret(raw, null, runpodSecretCodec()).apiKey
    if (!decoded) throw new Error('Credencial deste lote indisponível neste computador. Revise a conexão.')
    return decoded
  },

  getBatchSetup(id) {
    const raw = readSetting('comfyBatchSetup:' + id)
    if (!raw) return null
    const setup = JSON.parse(raw) as ComfyBatchSetup
    if ((!setup.baseUrl && !setup.managedRunpod) || !setup.workflow || !setup.mapping) throw new Error('Configuração do lote ComfyUI inválida; revise o servidor do projeto.')
    return setup
  },

  createBatch(batch, jobs, setup) {
    const db = getDb()
    // Persiste o servidor e o workflow antes da fila: não deixe um lote novo sem vínculo.
    if (setup) {
      const auth = setup.managedRunpod ? '' : this.getComfyAuthToken()
      const encoded = encodeRunpodSecret(auth, runpodSecretCodec())
      writeSetting('comfyBatchAuth:' + batch.id, encoded.mode === 'encrypted' ? encoded.value : encoded.mode === 'plaintext' ? 'CURRENT_CONFIG_ONLY' : '')
      writeSetting('comfyBatchSetup:' + batch.id, JSON.stringify(setup))
    }
    db.prepare(
      `INSERT INTO comfy_batches (id, project_id, output_dir, status, last_error, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(batch.id, batch.projectId, batch.outputDir, batch.status, batch.lastError, batch.createdAt, batch.updatedAt)
    const insert = db.prepare(
      `INSERT INTO comfy_jobs (id, batch_id, ref_id, scene_number, image_path, audio_path, prompt, duration, seed,
         status, prompt_id, output_json, output_path, error, attempts, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, 0, ?, ?)`,
    )
    for (const job of jobs) {
      insert.run(
        job.id,
        job.batchId,
        job.refId,
        job.sceneNumber,
        job.imagePath,
        job.audioPath,
        job.prompt,
        job.duration,
        job.seed,
        job.status,
        job.outputPath,
        job.createdAt,
        job.updatedAt,
      )
    }
  },

  addJob(job) {
    getDb()
      .prepare(
        `INSERT INTO comfy_jobs (id, batch_id, ref_id, scene_number, image_path, audio_path, prompt, duration, seed,
           status, prompt_id, output_json, output_path, error, attempts, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, NULL, 0, ?, ?)`,
      )
      .run(
        job.id,
        job.batchId,
        job.refId,
        job.sceneNumber,
        job.imagePath,
        job.audioPath,
        job.prompt,
        job.duration,
        job.seed,
        job.status,
        job.outputPath,
        job.createdAt,
        job.updatedAt,
      )
  },

  getBatch(id) {
    const row = getDb().prepare('SELECT * FROM comfy_batches WHERE id = ?').get(id) as BatchRow | undefined
    return row ? mapBatch(row) : null
  },

  latestBatch() {
    const row = getDb()
      .prepare('SELECT * FROM comfy_batches ORDER BY created_at DESC LIMIT 1')
      .get() as BatchRow | undefined
    return row ? mapBatch(row) : null
  },

  activeBatches() {
    return (
      getDb()
        .prepare("SELECT * FROM comfy_batches WHERE status IN ('running', 'paused') ORDER BY created_at ASC")
        .all() as BatchRow[]
    ).map(mapBatch)
  },

  updateBatch(id, patch) {
    const current = this.getBatch(id)
    if (!current) return
    getDb()
      .prepare('UPDATE comfy_batches SET status = ?, last_error = ?, output_dir = ?, updated_at = ? WHERE id = ?')
      .run(
        patch.status ?? current.status,
        patch.lastError !== undefined ? patch.lastError : current.lastError,
        patch.outputDir ?? current.outputDir,
        new Date().toISOString(),
        id,
      )
  },

  listJobs(batchId) {
    return (
      getDb()
        .prepare('SELECT * FROM comfy_jobs WHERE batch_id = ? ORDER BY scene_number ASC')
        .all(batchId) as JobRow[]
    ).map(mapJob)
  },

  updateJob(id, patch) {
    const row = getDb().prepare('SELECT * FROM comfy_jobs WHERE id = ?').get(id) as JobRow | undefined
    if (!row) return
    const current = mapJob(row)
    const output = patch.output !== undefined ? patch.output : current.output
    getDb()
      .prepare(
        `UPDATE comfy_jobs
         SET image_path = ?, audio_path = ?, prompt = ?, duration = ?, seed = ?,
             status = ?, prompt_id = ?, output_json = ?, output_path = ?, error = ?, attempts = ?, created_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.imagePath ?? current.imagePath,
        patch.audioPath ?? current.audioPath,
        patch.prompt ?? current.prompt,
        patch.duration ?? current.duration,
        patch.seed ?? current.seed,
        patch.status ?? current.status,
        patch.promptId !== undefined ? patch.promptId : current.promptId,
        output ? JSON.stringify(output) : null,
        patch.outputPath !== undefined ? patch.outputPath : current.outputPath,
        patch.error !== undefined ? patch.error : current.error,
        patch.attempts ?? current.attempts,
        patch.createdAt ?? current.createdAt,
        new Date().toISOString(),
        id,
      )
  },
}

/** Somente jobs realmente baixados, não registros recriados ao reaproveitar um vídeo.
 * O caminho completo e o projeto impedem confundir versões ou cantores. */
export function listDownloadedLipSyncSources(projectId: string): Map<string, { sceneNumber: number; audioPath: string }> {
  const rows = getDb().prepare(`
    SELECT j.output_path, j.audio_path, j.scene_number
    FROM comfy_jobs j JOIN comfy_batches b ON b.id = j.batch_id
    WHERE b.project_id = ? AND j.status = 'done' AND j.prompt_id IS NOT NULL
      AND j.output_path IS NOT NULL AND j.audio_path IS NOT NULL
    ORDER BY j.updated_at ASC
  `).all(projectId) as Array<{ output_path: string; audio_path: string; scene_number: number }>
  const result = new Map<string, { sceneNumber: number; audioPath: string }>()
  for (const row of rows) {
    if (row.output_path.trim() && row.audio_path.trim() && row.scene_number > 0) {
      result.set(path.resolve(row.output_path).toLowerCase(), { sceneNumber: row.scene_number, audioPath: row.audio_path })
    }
  }
  return result
}

/** Prompt e imagem de cada vídeo que o projeto já gerou, para identificar os takes na tela. */
export function listComfyOutputs(projectId: string): Array<{ outputPath: string; prompt: string; imagePath: string }> {
  return getDb()
    .prepare(
      `SELECT j.output_path AS outputPath, j.prompt AS prompt, j.image_path AS imagePath
         FROM comfy_jobs j JOIN comfy_batches b ON b.id = j.batch_id
        WHERE b.project_id = ? AND j.output_path IS NOT NULL ORDER BY j.created_at`,
    )
    .all(projectId) as Array<{ outputPath: string; prompt: string; imagePath: string }>
}
