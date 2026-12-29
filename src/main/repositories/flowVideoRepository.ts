import { validFlowMusicTiming } from '../../shared/flowMusic'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { getDb } from '../db/database'
import { assertPreservedFlowSceneNumbers } from '../../shared/flowPreparation'
import {
  DEFAULT_VIDEO_GENERATION_SETTINGS,
  EMPTY_REF_OVERRIDE,
  flowSceneMatchesSurface,
  flowSurfaceScenes,
  type FlowSceneSurface,
  type FlowBatchImportEntry,
  type FlowImageApprovalStatus,
  type FlowRefScopeOverride,
  type FlowRefSnapshot,
  type FlowTrashedAssetItem,
  type FlowTrashedSceneItem,
  type FlowVideoApprovalPolicy,
  type FlowVideoAsset,
  type FlowVideoAssetKind,
  type FlowVideoBatch,
  type FlowVideoBatchFlowProjectMode,
  type FlowVideoBatchMode,
  type FlowVideoBatchRunState,
  type FlowVideoBatchWaitPolicy,
  type FlowVideoGenerationSettings,
  type FlowVideoJob,
  type FlowVideoJobStatus,
  type FlowVideoJobStep,
  type FlowVideoScene,
  type FlowVideoSceneMode,
  type FlowVideoSceneStatus,
} from '../../shared/flowVideo'

type BatchRow = {
  id: string
  project_id: string
  title: string
  mode: string
  approval_policy: string
  batch_wait_policy: string
  concurrency: number
  provider_id: string
  flow_project_mode?: string | null
  flow_project_id?: string | null
  flow_project_title?: string | null
  batch_ref_overrides_json: string | null
  default_settings_json: string | null
  status: string
  created_at: string
  updated_at: string
}

type SceneRow = {
  id: string
  batch_id: string
  project_id: string
  scene_number: number
  sort_order: number
  mode: string
  image_prompt: string | null
  motion_prompt: string | null
  video_prompt: string | null
  status: string
  use_approved_image_id: string | null
  selected_image_asset_id: string | null
  selected_video_asset_id: string | null
  ref_overrides_json: string | null
  settings_json: string | null
  active_job_id: string | null
  error_message: string | null
  deleted_at?: string | null
  created_at: string
  updated_at: string
}

type JobRow = {
  id: string
  batch_id: string
  scene_id: string
  project_id: string
  step: string
  status: string
  idempotency_key: string
  provider_id: string
  is_mock: number
  external_job_id: string | null
  request_payload_json: string | null
  refs_snapshot_json: string | null
  error_message: string | null
  reconciliation_required: number
  created_at: string
  updated_at: string
  finished_at: string | null
}

type AssetRow = {
  id: string
  project_id: string
  batch_id: string
  scene_id: string
  job_id: string | null
  kind: string
  version: number
  file_path: string
  mime_type: string
  file_size: number | null
  is_mock: number
  approval_status: string
  source_image_asset_id: string | null
  metadata_json: string | null
  deleted_at?: string | null
  created_at: string
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function normalizeOverride(raw: string | null | undefined): FlowRefScopeOverride {
  const parsed = parseJson<Partial<FlowRefScopeOverride>>(raw, {})
  return {
    ...(parsed.selectionMode === 'exact' ? { selectionMode: 'exact' as const } : {}),
    ...(parsed.videoOnly === true ? { videoOnly: true } : {}),
    ...(parsed.editorReferenceLock === true ? { editorReferenceLock: true, ...(parsed.editorStartFrameSnapshot ? { editorStartFrameSnapshot: parsed.editorStartFrameSnapshot } : {}) } : {}),
    includeIds: Array.isArray(parsed.includeIds) ? parsed.includeIds.map(String).filter(Boolean) : [],
    excludeIds: Array.isArray(parsed.excludeIds) ? parsed.excludeIds.map(String).filter(Boolean) : [],
    snapshots:
      parsed.snapshots && typeof parsed.snapshots === 'object' ? parsed.snapshots : {},
  }
}

function normalizeSettings(raw: string | null | undefined): FlowVideoGenerationSettings {
  const parsed = parseJson<Partial<FlowVideoGenerationSettings>>(raw, {})
  return {
    ...(validFlowMusicTiming(parsed.musicTiming) ? { musicTiming: parsed.musicTiming } : {}),
    imageModel: typeof parsed.imageModel === 'string' && parsed.imageModel ? parsed.imageModel : null,
    videoModel: typeof parsed.videoModel === 'string' && parsed.videoModel ? parsed.videoModel : null,
    durationSec:
      typeof parsed.durationSec === 'number' && Number.isFinite(parsed.durationSec)
        ? parsed.durationSec
        : null,
    aspectRatio:
      typeof parsed.aspectRatio === 'string' && parsed.aspectRatio
        ? parsed.aspectRatio
        : DEFAULT_VIDEO_GENERATION_SETTINGS.aspectRatio,
    resolution: typeof parsed.resolution === 'string' && parsed.resolution ? parsed.resolution : null,
    imageVariants:
      typeof parsed.imageVariants === 'number' && Number.isFinite(parsed.imageVariants)
        ? Math.max(1, Math.min(4, Math.floor(parsed.imageVariants)))
        : 1,
    priority: parsed.priority === 'high' ? 'high' : 'normal',
    maxCreditsPerJob:
      typeof parsed.maxCreditsPerJob === 'number' && Number.isFinite(parsed.maxCreditsPerJob)
        ? parsed.maxCreditsPerJob
        : null,
  }
}

function mapAsset(row: AssetRow): FlowVideoAsset {
  return {
    id: row.id,
    projectId: row.project_id,
    batchId: row.batch_id,
    sceneId: row.scene_id,
    jobId: row.job_id ?? null,
    kind: (row.kind as FlowVideoAssetKind) || 'direct_video',
    version: Number(row.version) || 1,
    filePath: row.file_path,
    mimeType: row.mime_type || 'application/octet-stream',
    fileSize: row.file_size != null ? Number(row.file_size) : null,
    isMock: Boolean(row.is_mock),
    approvalStatus:
      row.approval_status === 'approved' || row.approval_status === 'rejected'
        ? row.approval_status
        : 'pending',
    sourceImageAssetId: row.source_image_asset_id ?? null,
    metadata: parseJson<Record<string, unknown>>(row.metadata_json, {}),
    createdAt: row.created_at,
  }
}

function mapJob(row: JobRow): FlowVideoJob {
  return {
    id: row.id,
    batchId: row.batch_id,
    sceneId: row.scene_id,
    projectId: row.project_id,
    step: row.step === 'image' ? 'image' : 'video',
    status: (row.status as FlowVideoJobStatus) || 'queued',
    idempotencyKey: row.idempotency_key,
    providerId: row.provider_id,
    isMock: Boolean(row.is_mock),
    externalJobId: row.external_job_id ?? null,
    refsSnapshot: parseJson<FlowRefSnapshot[]>(row.refs_snapshot_json, []),
    errorMessage: row.error_message ?? null,
    reconciliationRequired: Boolean(row.reconciliation_required),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at ?? null,
  }
}

function mapScene(row: SceneRow, assets: FlowVideoAsset[], jobs: FlowVideoJob[]): FlowVideoScene {
  return {
    id: row.id,
    batchId: row.batch_id,
    projectId: row.project_id,
    sceneNumber: Number(row.scene_number),
    sortOrder: Number(row.sort_order),
    mode:
      row.mode === 'image_then_animate'
        ? 'image_then_animate'
        : row.mode === 'image_only'
          ? 'image_only'
          : 'direct_video',
    imagePrompt: row.image_prompt ?? '',
    motionPrompt: row.motion_prompt ?? '',
    videoPrompt: row.video_prompt ?? '',
    status: (row.status as FlowVideoSceneStatus) || 'draft',
    useApprovedImageId: row.use_approved_image_id ?? null,
    selectedImageAssetId: row.selected_image_asset_id ?? null,
    selectedVideoAssetId: row.selected_video_asset_id ?? null,
    refOverrides: normalizeOverride(row.ref_overrides_json),
    settings: normalizeSettings(row.settings_json),
    activeJobId: row.active_job_id ?? null,
    errorMessage: row.error_message ?? null,
    assets,
    jobs,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

export const flowVideoRepository = {
  listBatches(projectId: string): FlowVideoBatch[] {
    const rows = getDb()
      .prepare(`SELECT * FROM flow_video_batches WHERE project_id = ? ORDER BY updated_at DESC`)
      .all(projectId) as BatchRow[]
    return rows.map((row) => this.hydrateBatch(row))
  },

  getBatch(batchId: string): FlowVideoBatch | null {
    const row = getDb()
      .prepare(`SELECT * FROM flow_video_batches WHERE id = ?`)
      .get(batchId) as BatchRow | undefined
    return row ? this.hydrateBatch(row) : null
  },

  hydrateBatch(row: BatchRow): FlowVideoBatch {
    const db = getDb()
    const sceneRows = db
      .prepare(
        `SELECT * FROM flow_video_scenes WHERE batch_id = ? AND deleted_at IS NULL ORDER BY sort_order ASC, scene_number ASC`,
      )
      .all(row.id) as SceneRow[]
    const assetRows = db
      .prepare(
        `SELECT * FROM flow_video_assets WHERE batch_id = ? AND deleted_at IS NULL ORDER BY version ASC, created_at ASC`,
      )
      .all(row.id) as AssetRow[]
    const jobRows = db
      .prepare(`SELECT * FROM flow_video_jobs WHERE batch_id = ? ORDER BY created_at DESC`)
      .all(row.id) as JobRow[]

    const assetsByScene = new Map<string, FlowVideoAsset[]>()
    for (const a of assetRows) {
      const mapped = mapAsset(a)
      const list = assetsByScene.get(mapped.sceneId) ?? []
      list.push(mapped)
      assetsByScene.set(mapped.sceneId, list)
    }

    const jobsByScene = new Map<string, FlowVideoJob[]>()
    for (const j of jobRows) {
      const mapped = mapJob(j)
      const list = jobsByScene.get(mapped.sceneId) ?? []
      list.push(mapped)
      jobsByScene.set(mapped.sceneId, list)
    }

    return {
      id: row.id,
      projectId: row.project_id,
      title: row.title,
      mode:
        row.mode === 'image_then_animate' || row.mode === 'mixed' || row.mode === 'image_only'
          ? row.mode
          : 'direct_video',
      approvalPolicy: row.approval_policy === 'auto_first_valid' ? 'auto_first_valid' : 'manual',
      batchWaitPolicy: row.batch_wait_policy === 'continue_others' ? 'continue_others' : 'wait_batch',
      concurrency: Math.max(1, Number(row.concurrency) || 1),
      providerId: row.provider_id || 'mcp',
      flowProjectMode:
        row.flow_project_mode === 'existing' || row.flow_project_mode === 'create_new' ||
        row.flow_project_mode === 'automatic' || row.flow_project_mode === 'automatic_review'
          ? row.flow_project_mode
          : 'unspecified',
      flowProjectId: row.flow_project_id ?? null,
      flowProjectTitle: row.flow_project_title ?? null,
      batchRefOverrides: normalizeOverride(row.batch_ref_overrides_json),
      defaultSettings: normalizeSettings(row.default_settings_json),
      status: (row.status as FlowVideoBatchRunState) || 'idle',
      scenes: sceneRows.map((s) =>
        mapScene(s, assetsByScene.get(s.id) ?? [], jobsByScene.get(s.id) ?? []),
      ),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  },

  ensureDefaultBatch(projectId: string): FlowVideoBatch {
    const existing = this.listBatches(projectId)
    if (existing.length > 0) return existing[0]!
    return this.createBatch({ projectId, title: 'Lote Principal' })
  },

  createBatch(input: {
    projectId: string
    title?: string
    mode?: FlowVideoBatchMode
    approvalPolicy?: FlowVideoApprovalPolicy
    batchWaitPolicy?: FlowVideoBatchWaitPolicy
    concurrency?: number
    providerId?: string
    flowProjectMode?: FlowVideoBatchFlowProjectMode
    flowProjectId?: string | null
    flowProjectTitle?: string | null
    defaultSettings?: Partial<FlowVideoGenerationSettings>
  }): FlowVideoBatch {
    const db = getDb()
    const id = randomUUID()
    const now = new Date().toISOString()
    const settings: FlowVideoGenerationSettings = {
      ...DEFAULT_VIDEO_GENERATION_SETTINGS,
      ...(input.defaultSettings ?? {}),
    }
    db.prepare(
      `INSERT INTO flow_video_batches
       (id, project_id, title, mode, approval_policy, batch_wait_policy, concurrency, provider_id, flow_project_mode, flow_project_id, flow_project_title, batch_ref_overrides_json, default_settings_json, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?)`,
    ).run(
      id,
      input.projectId,
      input.title?.trim() || 'Novo Lote',
      input.mode ?? 'direct_video',
      input.approvalPolicy ?? 'manual',
      input.batchWaitPolicy ?? 'wait_batch',
      Math.max(1, Math.floor(input.concurrency ?? 1)),
      input.providerId ?? 'mcp',
      input.flowProjectMode ?? 'unspecified',
      input.flowProjectId ?? null,
      input.flowProjectTitle ?? null,
      JSON.stringify(EMPTY_REF_OVERRIDE),
      JSON.stringify(settings),
      now,
      now,
    )
    db.persist()
    return this.getBatch(id)!
  },

  updateBatch(
    batchId: string,
    patch: Partial<{
      title: string
      mode: FlowVideoBatchMode
      approvalPolicy: FlowVideoApprovalPolicy
      batchWaitPolicy: FlowVideoBatchWaitPolicy
      concurrency: number
      providerId: string
      flowProjectMode: FlowVideoBatchFlowProjectMode
      flowProjectId: string | null
      flowProjectTitle: string | null
      batchRefOverrides: FlowRefScopeOverride
      applyVideoRefsToAllScenes?: boolean
      defaultSettings: FlowVideoGenerationSettings
      status: FlowVideoBatchRunState
    }>,
  ): FlowVideoBatch | null {
    const current = this.getBatch(batchId)
    if (!current) return null
    if (patch.applyVideoRefsToAllScenes && current.scenes.some(scene => scene.mode !== 'image_only' &&
      (['queued', 'generating_image', 'generating_video'].includes(scene.status) || scene.jobs.some(job => job.reconciliationRequired || job.status === 'queued' || job.status === 'running')))) {
      throw new Error('Pause ou conclua os vídeos em andamento antes de aplicar as referências a todas as cenas.')
    }
    const db = getDb()
    const now = new Date().toISOString()
    db.prepare(
      `UPDATE flow_video_batches
       SET title = ?, mode = ?, approval_policy = ?, batch_wait_policy = ?, concurrency = ?, provider_id = ?,
           flow_project_mode = ?, flow_project_id = ?, flow_project_title = ?,
           batch_ref_overrides_json = ?, default_settings_json = ?, status = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      patch.title !== undefined ? patch.title.trim() || current.title : current.title,
      patch.mode ?? current.mode,
      patch.approvalPolicy ?? current.approvalPolicy,
      patch.batchWaitPolicy ?? current.batchWaitPolicy,
      patch.concurrency !== undefined ? Math.max(1, Math.floor(patch.concurrency)) : current.concurrency,
      patch.providerId ?? current.providerId,
      patch.flowProjectMode ?? current.flowProjectMode ?? 'unspecified',
      patch.flowProjectId !== undefined ? patch.flowProjectId : current.flowProjectId ?? null,
      patch.flowProjectTitle !== undefined ? patch.flowProjectTitle : current.flowProjectTitle ?? null,
      JSON.stringify(patch.batchRefOverrides ?? current.batchRefOverrides),
      JSON.stringify(patch.defaultSettings ?? current.defaultSettings),
      patch.status ?? current.status,
      now,
      batchId,
    )
    if (patch.applyVideoRefsToAllScenes) {
      db.prepare(`UPDATE flow_video_scenes SET ref_overrides_json = ?, updated_at = ? WHERE batch_id = ? AND mode != 'image_only' AND deleted_at IS NULL`)
        .run(JSON.stringify(EMPTY_REF_OVERRIDE), now, batchId)
    }
    db.persist()
    return this.getBatch(batchId)
  },

  deleteBatch(batchId: string): boolean {
    const db = getDb()
    const row = db.prepare(`SELECT id FROM flow_video_batches WHERE id = ?`).get(batchId)
    if (!row) return false
    db.prepare(`DELETE FROM flow_video_batches WHERE id = ?`).run(batchId)
    db.persist()
    return true
  },

  getScene(sceneId: string): FlowVideoScene | null {
    const row = getDb()
      .prepare(`SELECT * FROM flow_video_scenes WHERE id = ?`)
      .get(sceneId) as SceneRow | undefined
    if (!row) return null
    const assetRows = getDb()
      .prepare(
        `SELECT * FROM flow_video_assets WHERE scene_id = ? AND deleted_at IS NULL ORDER BY version ASC, created_at ASC`,
      )
      .all(sceneId) as AssetRow[]
    const jobRows = getDb()
      .prepare(`SELECT * FROM flow_video_jobs WHERE scene_id = ? ORDER BY created_at DESC`)
      .all(sceneId) as JobRow[]
    return mapScene(row, assetRows.map(mapAsset), jobRows.map(mapJob))
  },

  addScene(
    batchId: string,
    input: {
      mode?: FlowVideoSceneMode
      surface?: FlowSceneSurface
      imagePrompt?: string
      motionPrompt?: string
      videoPrompt?: string
      useApprovedImageId?: string | null
      refOverrides?: FlowRefScopeOverride
      settings?: Partial<FlowVideoGenerationSettings>
    },
  ): FlowVideoBatch | null {
    const batch = this.getBatch(batchId)
    if (!batch) return null
    const maxSort = batch.scenes.reduce((m, s) => Math.max(m, s.sortOrder), -1)
    const defaultMode: FlowVideoSceneMode =
      input.mode ??
      (batch.mode === 'image_then_animate'
        ? 'image_then_animate'
        : batch.mode === 'image_only'
          ? 'image_only'
          : 'direct_video')
    if (input.surface && !flowSceneMatchesSurface(defaultMode, input.surface)) throw new Error('Modo da cena incompatível com a aba.')
    const maxSceneNum = (input.surface ? flowSurfaceScenes(batch.scenes, input.surface) : batch.scenes).reduce((m, s) => Math.max(m, s.sceneNumber), 0)
    const settings: FlowVideoGenerationSettings = {
      ...batch.defaultSettings,
      ...(input.settings ?? {}),
    }
    const refOverrides = input.refOverrides ?? EMPTY_REF_OVERRIDE
    const now = new Date().toISOString()
    getDb()
      .prepare(
        `INSERT INTO flow_video_scenes
         (id, batch_id, project_id, scene_number, sort_order, mode, image_prompt, motion_prompt, video_prompt, status, use_approved_image_id, ref_overrides_json, settings_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        batch.id,
        batch.projectId,
        maxSceneNum + 1,
        maxSort + 1,
        defaultMode,
        input.imagePrompt ?? '',
        input.motionPrompt ?? '',
        input.videoPrompt ?? '',
        input.useApprovedImageId ?? null,
        JSON.stringify(refOverrides),
        JSON.stringify(settings),
        now,
        now,
      )
    getDb().prepare(`UPDATE flow_video_batches SET updated_at = ? WHERE id = ?`).run(now, batch.id)
    getDb().persist()
    return this.getBatch(batch.id)
  },

  importScenes(
    batchId: string,
    entries: FlowBatchImportEntry[],
    options: { replaceExisting?: boolean; preserveSceneNumbers?: boolean; surface?: FlowSceneSurface } = {},
  ): FlowVideoBatch | null {
    const batch = this.getBatch(batchId)
    if (!batch) return null
    const db = getDb()
    const now = new Date().toISOString()
    const surface = options.surface
    if (surface !== undefined && surface !== 'images' && surface !== 'videos') throw new Error('Aba de importação inválida.')
    const scopedScenes = surface ? flowSurfaceScenes(batch.scenes, surface) : batch.scenes
    const modeFor = (entry: FlowBatchImportEntry): FlowVideoSceneMode => entry.mode ?? (
      surface === 'images' ? 'image_only' : batch.mode === 'image_then_animate' ? 'image_then_animate' :
      surface === 'videos' ? 'direct_video' : batch.mode === 'image_only' ? 'image_only' : 'direct_video')
    if (surface && entries.some(entry => !flowSceneMatchesSurface(modeFor(entry), surface))) {
      throw new Error('A importação contém cenas de outra aba. Nenhuma cena foi alterada.')
    }
    if (surface && !entries.length) return batch

    if (options.preserveSceneNumbers) {
      if (options.replaceExisting) throw new Error('A preparação não permite substituir cenas existentes.')
      // A mesma imagem não deve entrar novamente por outro lote do mesmo projeto.
      const imageOnly = entries.every(entry => modeFor(entry) === 'image_only')
      const directOnly = entries.every(entry => modeFor(entry) === 'direct_video')
      const occupied = (imageOnly
        ? db.prepare(`SELECT scene_number FROM flow_video_scenes WHERE project_id = ? AND deleted_at IS NULL AND mode != 'direct_video'`).all(batch.projectId)
        : directOnly
          ? db.prepare(`SELECT scene_number FROM flow_video_scenes WHERE batch_id = ? AND deleted_at IS NULL AND mode != 'image_only'`).all(batchId)
          : db.prepare(`SELECT scene_number FROM flow_video_scenes WHERE project_id = ? AND deleted_at IS NULL AND (batch_id = ? OR mode != 'direct_video')`).all(batch.projectId, batchId)
      ) as Array<{ scene_number: number }>
      assertPreservedFlowSceneNumbers(entries, occupied.map(row => ({sceneNumber: row.scene_number})))
    }

    if (options.replaceExisting) {
      if (surface) {
        assertPreservedFlowSceneNumbers(entries, [])
        if (scopedScenes.some(scene => ['queued', 'generating_image', 'generating_video', 'paused'].includes(scene.status) || scene.jobs.some(job => job.reconciliationRequired || job.status === 'queued' || job.status === 'running'))) {
          throw new Error('Conclua ou cancele as cenas desta aba antes de substituir. Nenhuma cena foi alterada.')
        }
        // Recuperável pela Lixeira; nunca remove cenas ou arquivos da outra modalidade.
        for (const scene of scopedScenes) db.prepare(`UPDATE flow_video_scenes SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(now, now, scene.id)
      } else db.prepare(`DELETE FROM flow_video_scenes WHERE batch_id = ?`).run(batchId)
    }

    const retained = options.replaceExisting ? (surface ? batch.scenes.filter(scene => !flowSceneMatchesSurface(scene.mode, surface)) : []) : batch.scenes
    const existingCount = retained.reduce((max, scene) => Math.max(max, scene.sortOrder + 1), 0)
    const baseNum = options.replaceExisting
      ? 0
      : scopedScenes.reduce((m, s) => Math.max(m, s.sceneNumber), 0)

    entries.forEach((entry, idx) => {
      const mode = modeFor(entry)
      const sceneNumber = options.preserveSceneNumbers
        ? entry.sceneNumber
        : options.replaceExisting
        ? entry.sceneNumber || idx + 1
        : baseNum + idx + 1
      const settings: FlowVideoGenerationSettings = {
        ...batch.defaultSettings,
        ...(validFlowMusicTiming(entry.musicTiming) ? { musicTiming: entry.musicTiming } : {}),
        ...(entry.durationSec !== undefined ? { durationSec: entry.durationSec } : {}),
        ...(entry.aspectRatio ? { aspectRatio: entry.aspectRatio } : {}),
      }
      db.prepare(
        `INSERT INTO flow_video_scenes
         (id, batch_id, project_id, scene_number, sort_order, mode, image_prompt, motion_prompt, video_prompt, status, ref_overrides_json, settings_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?)`,
      ).run(
        randomUUID(),
        batch.id,
        batch.projectId,
        sceneNumber,
        existingCount + idx,
        mode,
        entry.imagePrompt ?? '',
        entry.motionPrompt ?? '',
        entry.videoPrompt ?? '',
        JSON.stringify(entry.refOverrides?.selectionMode === 'exact' ? entry.refOverrides : EMPTY_REF_OVERRIDE),
        JSON.stringify(settings),
        now,
        now,
      )
    })

    db.prepare(`UPDATE flow_video_batches SET updated_at = ? WHERE id = ?`).run(now, batch.id)
    db.persist()
    return this.getBatch(batch.id)
  },

  updateScene(
    sceneId: string,
    patch: Partial<{
      mode: FlowVideoSceneMode
      imagePrompt: string
      motionPrompt: string
      videoPrompt: string
      status: FlowVideoSceneStatus
      useApprovedImageId: string | null
      selectedImageAssetId: string | null
      selectedVideoAssetId: string | null
      refOverrides: FlowRefScopeOverride
      settings: FlowVideoGenerationSettings
      activeJobId: string | null
      errorMessage: string | null
    }>,
  ): FlowVideoScene | null {
    const current = this.getScene(sceneId)
    if (!current) return null
    const db = getDb()
    const now = new Date().toISOString()
    db.prepare(
      `UPDATE flow_video_scenes
       SET mode = ?, image_prompt = ?, motion_prompt = ?, video_prompt = ?, status = ?,
           use_approved_image_id = ?, selected_image_asset_id = ?, selected_video_asset_id = ?,
           ref_overrides_json = ?, settings_json = ?, active_job_id = ?, error_message = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      patch.mode ?? current.mode,
      patch.imagePrompt !== undefined ? patch.imagePrompt : current.imagePrompt,
      patch.motionPrompt !== undefined ? patch.motionPrompt : current.motionPrompt,
      patch.videoPrompt !== undefined ? patch.videoPrompt : current.videoPrompt,
      patch.status ?? current.status,
      patch.useApprovedImageId !== undefined ? patch.useApprovedImageId : current.useApprovedImageId,
      patch.selectedImageAssetId !== undefined ? patch.selectedImageAssetId : current.selectedImageAssetId,
      patch.selectedVideoAssetId !== undefined ? patch.selectedVideoAssetId : current.selectedVideoAssetId,
      JSON.stringify(patch.refOverrides ?? current.refOverrides),
      JSON.stringify(patch.settings ?? current.settings),
      patch.activeJobId !== undefined ? patch.activeJobId : current.activeJobId,
      patch.errorMessage !== undefined ? patch.errorMessage : current.errorMessage,
      now,
      sceneId,
    )
    db.prepare(`UPDATE flow_video_batches SET updated_at = ? WHERE id = ?`).run(now, current.batchId)
    db.persist()
    return this.getScene(sceneId)
  },

  duplicateScene(sceneId: string, surface?: FlowSceneSurface): FlowVideoBatch | null {
    const scene = this.getScene(sceneId)
    if (!scene) return null
    const batch = this.getBatch(scene.batchId)
    if (!batch) return null
    if (surface && !flowSceneMatchesSurface(scene.mode, surface)) throw new Error('Cena incompatível com a aba.')
    const maxNum = (surface ? flowSurfaceScenes(batch.scenes, surface) : batch.scenes).reduce((m, s) => Math.max(m, s.sceneNumber), 0)
    const maxSort = batch.scenes.reduce((m, s) => Math.max(m, s.sortOrder), -1)
    const now = new Date().toISOString()
    getDb()
      .prepare(
        `INSERT INTO flow_video_scenes
         (id, batch_id, project_id, scene_number, sort_order, mode, image_prompt, motion_prompt, video_prompt, status, use_approved_image_id, ref_overrides_json, settings_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        scene.batchId,
        scene.projectId,
        maxNum + 1,
        maxSort + 1,
        scene.mode,
        scene.imagePrompt,
        scene.motionPrompt,
        scene.videoPrompt,
        scene.useApprovedImageId,
        JSON.stringify(scene.refOverrides),
        JSON.stringify(scene.settings),
        now,
        now,
      )
    getDb().persist()
    return this.getBatch(scene.batchId)
  },

  reorderScenes(batchId: string, orderedSceneIds: string[], surface?: FlowSceneSurface): FlowVideoBatch | null {
    const batch = this.getBatch(batchId)
    if (!batch) return null
    const db = getDb()
    const now = new Date().toISOString()
    if (surface) {
      const scenes = flowSurfaceScenes(batch.scenes, surface)
      const expected = new Set(scenes.map(scene => scene.id))
      if (orderedSceneIds.length !== expected.size || new Set(orderedSceneIds).size !== expected.size || orderedSceneIds.some(id => !expected.has(id))) throw new Error('A ordem deve conter somente todas as cenas da aba atual.')
      // Reordena apenas os espaços da modalidade, conservando números já vinculados a arquivos.
      orderedSceneIds.forEach((id, idx) => db.prepare(`UPDATE flow_video_scenes SET sort_order = ?, updated_at = ? WHERE id = ? AND batch_id = ?`).run(scenes[idx]!.sortOrder, now, id, batchId))
      db.persist()
      return this.getBatch(batchId)
    }
    orderedSceneIds.forEach((id, idx) => {
      db.prepare(
        `UPDATE flow_video_scenes SET sort_order = ?, scene_number = ?, updated_at = ? WHERE id = ? AND batch_id = ?`,
      ).run(idx, idx + 1, now, id, batchId)
    })
    db.persist()
    return this.getBatch(batchId)
  },

  removeScenes(batchId: string, sceneIds: string[]): FlowVideoBatch | null {
    const db = getDb()
    for (const id of sceneIds) {
      db.prepare(`DELETE FROM flow_video_scenes WHERE id = ? AND batch_id = ?`).run(id, batchId)
    }
    const remaining = db
      .prepare(`SELECT id FROM flow_video_scenes WHERE batch_id = ? ORDER BY sort_order ASC, scene_number ASC`)
      .all(batchId) as Array<{ id: string }>
    const now = new Date().toISOString()
    remaining.forEach((row, idx) => {
      db.prepare(`UPDATE flow_video_scenes SET sort_order = ?, scene_number = ?, updated_at = ? WHERE id = ?`).run(
        idx,
        idx + 1,
        now,
        row.id,
      )
    })
    db.persist()
    return this.getBatch(batchId)
  },

  createJob(input: {
    batchId: string
    sceneId: string
    projectId: string
    step: FlowVideoJobStep
    idempotencyKey: string
    providerId: string
    isMock: boolean
    requestPayload: Record<string, unknown>
    refsSnapshot: FlowRefSnapshot[]
  }): FlowVideoJob {
    const db = getDb()
    const existing = db
      .prepare(`SELECT * FROM flow_video_jobs WHERE idempotency_key = ?`)
      .get(input.idempotencyKey) as JobRow | undefined
    if (existing) return mapJob(existing)

    const id = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO flow_video_jobs
       (id, batch_id, scene_id, project_id, step, status, idempotency_key, provider_id, is_mock, request_payload_json, refs_snapshot_json, reconciliation_required, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(
      id,
      input.batchId,
      input.sceneId,
      input.projectId,
      input.step,
      input.idempotencyKey,
      input.providerId,
      input.isMock ? 1 : 0,
      JSON.stringify(input.requestPayload),
      JSON.stringify(input.refsSnapshot),
      now,
      now,
    )
    db.persist()
    return mapJob(db.prepare(`SELECT * FROM flow_video_jobs WHERE id = ?`).get(id) as JobRow)
  },

  updateJob(
    jobId: string,
    patch: Partial<{
      status: FlowVideoJobStatus
      externalJobId: string | null
      errorMessage: string | null
      reconciliationRequired: boolean
      finishedAt: string | null
    }>,
  ): FlowVideoJob | null {
    const row = getDb().prepare(`SELECT * FROM flow_video_jobs WHERE id = ?`).get(jobId) as JobRow | undefined
    if (!row) return null
    const now = new Date().toISOString()
    getDb()
      .prepare(
        `UPDATE flow_video_jobs
         SET status = ?, external_job_id = ?, error_message = ?, reconciliation_required = ?, finished_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        patch.status ?? row.status,
        patch.externalJobId !== undefined ? patch.externalJobId : row.external_job_id,
        patch.errorMessage !== undefined ? patch.errorMessage : row.error_message,
        patch.reconciliationRequired !== undefined
          ? patch.reconciliationRequired
            ? 1
            : 0
          : row.reconciliation_required,
        patch.finishedAt !== undefined ? patch.finishedAt : row.finished_at,
        now,
        jobId,
      )
    getDb().persist()
    return mapJob(getDb().prepare(`SELECT * FROM flow_video_jobs WHERE id = ?`).get(jobId) as JobRow)
  },

  listRunningBatches(): Array<{ id: string; updatedAt: string }> {
    return (getDb().prepare(`SELECT id, updated_at FROM flow_video_batches WHERE status = 'running'`).all() as Array<{ id: string; updated_at: string }>)
      .map((row) => ({ id: row.id, updatedAt: row.updated_at }))
  },

  /** Prompt exato enviado ao provedor neste job. */
  getJobPrompt(jobId: string): string {
    const row = getDb().prepare('SELECT request_payload_json AS payload FROM flow_video_jobs WHERE id = ?').get(jobId) as { payload?: string } | undefined
    try {
      const prompt = (JSON.parse(row?.payload ?? '{}') as { prompt?: unknown }).prompt
      return typeof prompt === 'string' ? prompt.trim() : ''
    } catch {
      return ''
    }
  },

  isExternalJobLinked(externalJobId: string): boolean {
    return Boolean(getDb().prepare('SELECT 1 AS found FROM flow_video_jobs WHERE external_job_id = ? LIMIT 1').get(externalJobId))
  },

  listIncompleteJobs(): FlowVideoJob[] {
    const rows = getDb()
      .prepare(
        `SELECT * FROM flow_video_jobs
         WHERE status IN ('queued', 'running', 'reconciliation_required')
         ORDER BY created_at ASC`,
      )
      .all() as JobRow[]
    return rows.map(mapJob)
  },

  createAsset(input: {
    projectId: string
    batchId: string
    sceneId: string
    jobId: string | null
    kind: FlowVideoAssetKind
    filePath: string
    mimeType: string
    fileSize: number | null
    isMock: boolean
    approvalStatus?: FlowImageApprovalStatus
    sourceImageAssetId?: string | null
    metadata?: Record<string, unknown>
  }): FlowVideoAsset {
    const db = getDb()
    const maxRow = db
      .prepare(
        `SELECT COALESCE(MAX(version), 0) AS max_v FROM flow_video_assets WHERE scene_id = ? AND kind = ?`,
      )
      .get(input.sceneId, input.kind) as { max_v: number }
    const version = (Number(maxRow?.max_v) || 0) + 1
    const id = randomUUID()
    const now = new Date().toISOString()
    db.prepare(
      `INSERT INTO flow_video_assets
       (id, project_id, batch_id, scene_id, job_id, kind, version, file_path, mime_type, file_size, is_mock, approval_status, source_image_asset_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.projectId,
      input.batchId,
      input.sceneId,
      input.jobId,
      input.kind,
      version,
      path.resolve(input.filePath),
      input.mimeType,
      input.fileSize,
      input.isMock ? 1 : 0,
      input.approvalStatus ?? 'pending',
      input.sourceImageAssetId ?? null,
      JSON.stringify(input.metadata ?? {}),
      now,
    )
    db.persist()
    return mapAsset(db.prepare(`SELECT * FROM flow_video_assets WHERE id = ?`).get(id) as AssetRow)
  },

  updateAssetApproval(assetId: string, approvalStatus: FlowImageApprovalStatus): FlowVideoAsset | null {
    const db = getDb()
    const row = db.prepare(`SELECT * FROM flow_video_assets WHERE id = ?`).get(assetId) as AssetRow | undefined
    if (!row) return null
    db.prepare(`UPDATE flow_video_assets SET approval_status = ? WHERE id = ?`).run(approvalStatus, assetId)
    db.persist()
    return mapAsset(db.prepare(`SELECT * FROM flow_video_assets WHERE id = ?`).get(assetId) as AssetRow)
  },

  updateAssetMediaFile(input: {
    assetId: string
    filePath: string
    mimeType: string
    fileSize: number
    metadataPatch?: Record<string, unknown>
  }): FlowVideoAsset | null {
    const db = getDb()
    const row = db.prepare(`SELECT * FROM flow_video_assets WHERE id = ?`).get(input.assetId) as AssetRow | undefined
    if (!row) return null
    const mergedMeta = {
      ...parseJson<Record<string, unknown>>(row.metadata_json, {}),
      ...(input.metadataPatch ?? {}),
    }
    db.prepare(
      `UPDATE flow_video_assets SET file_path = ?, mime_type = ?, file_size = ?, metadata_json = ? WHERE id = ?`,
    ).run(input.filePath, input.mimeType, input.fileSize, JSON.stringify(mergedMeta), input.assetId)
    db.persist()
    return mapAsset(db.prepare(`SELECT * FROM flow_video_assets WHERE id = ?`).get(input.assetId) as AssetRow)
  },

  getAsset(assetId: string): FlowVideoAsset | null {
    const row = getDb().prepare(`SELECT * FROM flow_video_assets WHERE id = ?`).get(assetId) as AssetRow | undefined
    return row ? mapAsset(row) : null
  },

  getActiveImageAssetForReference(projectId: string, assetId: string): { asset: FlowVideoAsset; sceneNumber: number } | null {
    const row = getDb().prepare(
      `SELECT a.*, s.scene_number AS reference_scene_number
       FROM flow_video_assets a JOIN flow_video_scenes s ON s.id = a.scene_id
       WHERE a.id = ? AND a.project_id = ? AND s.project_id = ?
         AND a.kind = 'generated_image' AND a.deleted_at IS NULL AND s.deleted_at IS NULL`,
    ).get(assetId, projectId, projectId) as (AssetRow & { reference_scene_number: number }) | undefined
    return row ? { asset: mapAsset(row), sceneNumber: Number(row.reference_scene_number) } : null
  },

  listProjectAssets(projectId: string): FlowVideoAsset[] {
    const rows = getDb()
      .prepare(`SELECT * FROM flow_video_assets WHERE project_id = ? ORDER BY created_at DESC`)
      .all(projectId) as AssetRow[]
    return rows.map(mapAsset)
  },

  isKnownAssetPath(candidatePath: string): boolean {
    const target = path.resolve(String(candidatePath ?? '').trim()).toLowerCase()
    if (!target) return false
    const row = getDb()
      .prepare(`SELECT 1 AS ok FROM flow_video_assets WHERE LOWER(file_path) = ? LIMIT 1`)
      .get(target) as { ok: number } | undefined
    return Boolean(row)
  },

  softDeleteScene(sceneId: string): FlowVideoScene | null {
    const db = getDb()
    const row = db.prepare(`SELECT * FROM flow_video_scenes WHERE id = ?`).get(sceneId) as SceneRow | undefined
    if (!row) return null
    const now = new Date().toISOString()
    db.prepare(`UPDATE flow_video_scenes SET deleted_at = ?, updated_at = ? WHERE id = ?`).run(now, now, sceneId)
    db.persist()
    return this.getScene(sceneId)
  },

  restoreScene(sceneId: string): FlowVideoScene | null {
    const db = getDb()
    const row = db.prepare(`SELECT * FROM flow_video_scenes WHERE id = ?`).get(sceneId) as SceneRow | undefined
    if (!row) return null
    const now = new Date().toISOString()
    db.prepare(`UPDATE flow_video_scenes SET deleted_at = NULL, updated_at = ? WHERE id = ?`).run(now, sceneId)
    db.persist()
    return this.getScene(sceneId)
  },

  purgeScene(sceneId: string): boolean {
    const db = getDb()
    const row = db.prepare(`SELECT id FROM flow_video_scenes WHERE id = ?`).get(sceneId) as { id: string } | undefined
    if (!row) return false
    db.prepare(`DELETE FROM flow_video_scenes WHERE id = ?`).run(sceneId)
    db.persist()
    return true
  },

  softDeleteAsset(assetId: string): FlowVideoAsset | null {
    const db = getDb()
    const row = db.prepare(`SELECT * FROM flow_video_assets WHERE id = ?`).get(assetId) as AssetRow | undefined
    if (!row) return null
    const now = new Date().toISOString()
    db.prepare(`UPDATE flow_video_assets SET deleted_at = ? WHERE id = ?`).run(now, assetId)
    db.persist()
    return this.getAsset(assetId)
  },

  restoreAsset(assetId: string): FlowVideoAsset | null {
    const db = getDb()
    const row = db.prepare(`SELECT * FROM flow_video_assets WHERE id = ?`).get(assetId) as AssetRow | undefined
    if (!row) return null
    db.prepare(`UPDATE flow_video_assets SET deleted_at = NULL WHERE id = ?`).run(assetId)
    db.persist()
    return this.getAsset(assetId)
  },

  purgeAsset(assetId: string): boolean {
    const db = getDb()
    const row = db.prepare(`SELECT id FROM flow_video_assets WHERE id = ?`).get(assetId) as { id: string } | undefined
    if (!row) return false
    db.prepare(`DELETE FROM flow_video_assets WHERE id = ?`).run(assetId)
    db.persist()
    return true
  },

  listTrashedScenes(projectId: string): FlowTrashedSceneItem[] {
    const db = getDb()
    const rows = db
      .prepare(
        `SELECT s.*, b.title AS batch_title
         FROM flow_video_scenes s
         LEFT JOIN flow_video_batches b ON b.id = s.batch_id
         WHERE s.project_id = ? AND s.deleted_at IS NOT NULL
         ORDER BY s.deleted_at DESC`,
      )
      .all(projectId) as Array<SceneRow & { batch_title?: string | null }>

    return rows.map((row) => {
      const assetRows = db
        .prepare(`SELECT * FROM flow_video_assets WHERE scene_id = ? ORDER BY version ASC, created_at ASC`)
        .all(row.id) as AssetRow[]
      const jobRows = db
        .prepare(`SELECT * FROM flow_video_jobs WHERE scene_id = ? ORDER BY created_at DESC`)
        .all(row.id) as JobRow[]
      return {
        scene: mapScene(row, assetRows.map(mapAsset), jobRows.map(mapJob)),
        batchTitle: row.batch_title?.trim() || 'Lote',
        deletedAt: row.deleted_at || row.updated_at,
      }
    })
  },

  listTrashedAssets(projectId: string): FlowTrashedAssetItem[] {
    const db = getDb()
    const rows = db
      .prepare(
        `SELECT a.*, s.scene_number AS scene_number, b.title AS batch_title
         FROM flow_video_assets a
         LEFT JOIN flow_video_scenes s ON s.id = a.scene_id
         LEFT JOIN flow_video_batches b ON b.id = a.batch_id
         WHERE a.project_id = ? AND a.deleted_at IS NOT NULL AND (s.deleted_at IS NULL OR s.id IS NULL)
         ORDER BY a.deleted_at DESC`,
      )
      .all(projectId) as Array<AssetRow & { scene_number?: number | null; batch_title?: string | null }>

    return rows.map((row) => ({
      asset: mapAsset(row),
      sceneNumber: Number(row.scene_number ?? 1),
      batchTitle: row.batch_title?.trim() || 'Lote',
      deletedAt: row.deleted_at || row.created_at,
    }))
  },

  findProjectCoverImagePath(projectId: string): string | null {
    const db = getDb()
    const imgAssets = db
      .prepare(
        `SELECT file_path FROM flow_video_assets
         WHERE project_id = ? AND deleted_at IS NULL AND kind = 'generated_image'
         ORDER BY created_at DESC LIMIT 8`,
      )
      .all(projectId) as Array<{ file_path: string }>
    for (const row of imgAssets) {
      if (row.file_path && fs.existsSync(row.file_path)) return row.file_path
    }
    const metaImgs = db
      .prepare(
        `SELECT local_path FROM flow_images_meta
         WHERE project_id = ? AND approval_status = 'approved'
         ORDER BY updated_at DESC LIMIT 8`,
      )
      .all(projectId) as Array<{ local_path: string }>
    for (const row of metaImgs) {
      if (row.local_path && fs.existsSync(row.local_path)) return row.local_path
    }
    return null
  },

  listProjectCardAggregates(): Map<
    string,
    {
      sceneCount: number
      imageCount: number
      videoCount: number
      activeBatchStatus: FlowVideoBatch['status'] | null
      flowProjectMode: FlowVideoBatch['flowProjectMode']
      flowProjectId: string | null
      flowProjectTitle: string | null
      coverImagePath: string | null
    }
  > {
    const db = getDb()
    const flowProjectRows = db
      .prepare(`SELECT id FROM projects WHERE workspace = 'flow'`)
      .all() as Array<{ id: string }>
    const flowProjectIds = new Set(flowProjectRows.map((r) => r.id))

    const map = new Map<
      string,
      {
        sceneCount: number
        imageCount: number
        videoCount: number
        activeBatchStatus: FlowVideoBatch['status'] | null
        flowProjectMode: FlowVideoBatch['flowProjectMode']
        flowProjectId: string | null
        flowProjectTitle: string | null
        coverImagePath: string | null
      }
    >()
    if (flowProjectIds.size === 0) {
      return map
    }

    const ensure = (pid: string) => {
      let item = map.get(pid)
      if (!item) {
        item = {
          sceneCount: 0,
          imageCount: 0,
          videoCount: 0,
          activeBatchStatus: null,
          flowProjectMode: 'unspecified',
          flowProjectId: null,
          flowProjectTitle: null,
          coverImagePath: null,
        }
        map.set(pid, item)
      }
      return item
    }

    const batchRows = db
      .prepare(
        `SELECT project_id, status, flow_project_mode, flow_project_id, flow_project_title
         FROM flow_video_batches
         ORDER BY updated_at DESC`,
      )
      .all() as Array<{
      project_id: string
      status: string
      flow_project_mode: string | null
      flow_project_id: string | null
      flow_project_title: string | null
    }>
    const remoteIdsByProject = new Map<string, Set<string>>()
    const remoteTitleByProject = new Map<string, string | null>()
    for (const row of batchRows) {
      if (!flowProjectIds.has(row.project_id)) continue
      const fid = row.flow_project_id?.trim() || null
      if (fid) {
        let set = remoteIdsByProject.get(row.project_id)
        if (!set) {
          set = new Set<string>()
          remoteIdsByProject.set(row.project_id, set)
        }
        set.add(fid)
        if (!remoteTitleByProject.has(row.project_id) && row.flow_project_title?.trim()) {
          remoteTitleByProject.set(row.project_id, row.flow_project_title.trim())
        }
      }
      if (!map.has(row.project_id)) {
        const entry = ensure(row.project_id)
        entry.activeBatchStatus = (row.status as FlowVideoBatchRunState) || 'idle'
        entry.flowProjectMode =
          row.flow_project_mode === 'existing' || row.flow_project_mode === 'create_new' ||
          row.flow_project_mode === 'automatic' || row.flow_project_mode === 'automatic_review'
            ? row.flow_project_mode
            : 'unspecified'
        entry.flowProjectId = fid
        entry.flowProjectTitle = row.flow_project_title ?? null
      }
    }
    for (const [pid, ids] of remoteIdsByProject) {
      if (ids.size !== 1) continue
      const entry = map.get(pid)
      if (!entry || entry.flowProjectId) continue
      entry.flowProjectId = [...ids][0]!
      entry.flowProjectMode = 'existing'
      entry.flowProjectTitle = entry.flowProjectTitle ?? remoteTitleByProject.get(pid) ?? null
    }

    const sceneCounts = db
      .prepare(
        `SELECT project_id, COUNT(*) AS cnt
         FROM flow_video_scenes
         WHERE deleted_at IS NULL
         GROUP BY project_id`,
      )
      .all() as Array<{ project_id: string; cnt: number }>
    for (const row of sceneCounts) {
      if (!flowProjectIds.has(row.project_id)) continue
      ensure(row.project_id).sceneCount = Number(row.cnt || 0)
    }

    const assetCounts = db
      .prepare(
        `SELECT a.project_id, a.kind, COUNT(*) AS cnt
         FROM flow_video_assets a
         JOIN flow_video_scenes s ON s.id = a.scene_id
         WHERE a.deleted_at IS NULL AND s.deleted_at IS NULL
         GROUP BY a.project_id, a.kind`,
      )
      .all() as Array<{ project_id: string; kind: string; cnt: number }>
    for (const row of assetCounts) {
      if (!flowProjectIds.has(row.project_id)) continue
      const entry = ensure(row.project_id)
      if (row.kind === 'generated_image') entry.imageCount += Number(row.cnt || 0)
      else entry.videoCount += Number(row.cnt || 0)
    }

    const coverAssets = db
      .prepare(
        `SELECT project_id, file_path
         FROM flow_video_assets
         WHERE deleted_at IS NULL AND kind = 'generated_image'
         ORDER BY created_at DESC`,
      )
      .all() as Array<{ project_id: string; file_path: string }>
    for (const row of coverAssets) {
      if (!flowProjectIds.has(row.project_id)) continue
      const entry = ensure(row.project_id)
      if (entry.coverImagePath) continue
      if (row.file_path && fs.existsSync(row.file_path)) {
        entry.coverImagePath = row.file_path
      }
    }

    const metaCovers = db
      .prepare(
        `SELECT project_id, local_path
         FROM flow_images_meta
         WHERE approval_status = 'approved'
         ORDER BY updated_at DESC`,
      )
      .all() as Array<{ project_id: string; local_path: string }>
    for (const row of metaCovers) {
      if (!flowProjectIds.has(row.project_id)) continue
      const entry = ensure(row.project_id)
      if (entry.coverImagePath) continue
      if (row.local_path && fs.existsSync(row.local_path)) {
        entry.coverImagePath = row.local_path
      }
    }

    return map
  },

  listAutomaticProjectIds(): string[] {
    return (getDb().prepare(`SELECT DISTINCT project_id FROM flow_video_batches WHERE flow_project_mode = 'automatic' AND flow_project_id IS NULL`).all() as Array<{ project_id: string }>).map(row => row.project_id)
  },

  hasRealProjectWork(projectId: string): boolean {
    return Boolean(getDb().prepare(`SELECT 1 FROM flow_video_jobs WHERE project_id = ? AND is_mock = 0 LIMIT 1`).get(projectId))
  },

  duplicateBatchesToProject(sourceProjectId: string, targetProjectId: string): void {
    const sourceBatches = this.listBatches(sourceProjectId)
    const db = getDb()
    const now = new Date().toISOString()
    for (const batch of [...sourceBatches].reverse()) {
      const newBatchId = randomUUID()
      db.prepare(
        `INSERT INTO flow_video_batches
         (id, project_id, title, mode, approval_policy, batch_wait_policy, concurrency, provider_id, flow_project_mode, flow_project_id, flow_project_title, batch_ref_overrides_json, default_settings_json, status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?, ?)`,
      ).run(
        newBatchId,
        targetProjectId,
        batch.title,
        batch.mode,
        batch.approvalPolicy,
        batch.batchWaitPolicy,
        batch.concurrency,
        batch.providerId,
        'automatic',
        null,
        null,
        JSON.stringify(batch.batchRefOverrides),
        JSON.stringify(batch.defaultSettings),
        now,
        now,
      )
      for (const scene of batch.scenes) {
        db.prepare(
          `INSERT INTO flow_video_scenes
           (id, batch_id, project_id, scene_number, sort_order, mode, image_prompt, motion_prompt, video_prompt, status, use_approved_image_id, ref_overrides_json, settings_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', NULL, ?, ?, ?, ?)`,
        ).run(
          randomUUID(),
          newBatchId,
          targetProjectId,
          scene.sceneNumber,
          scene.sortOrder,
          scene.mode,
          scene.imagePrompt,
          scene.motionPrompt,
          scene.videoPrompt,
          JSON.stringify(scene.refOverrides),
          JSON.stringify(scene.settings),
          now,
          now,
        )
      }
    }
    db.persist()
  },
}
