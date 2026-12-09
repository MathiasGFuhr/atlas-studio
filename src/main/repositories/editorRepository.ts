import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '../db/database'
import { getEditorRoot } from '../paths'
import { createEmptyTimeline, normalizeTimeline, timelineDuration } from '../../shared/editor/timelineOps'
import type {
  EditorAspect,
  EditorAsset,
  EditorAssetKind,
  EditorAssetOrigin,
  EditorProject,
  EditorProjectPatch,
  EditorProxyStatus,
  EditorTimeline,
} from '../../shared/editor/types'

export function computeEditorTimelineHash(timeline: EditorTimeline): string {
  const normalized = normalizeTimeline(timeline, timeline.aspect)
  return createHash('sha256').update(JSON.stringify(normalized)).digest('hex')
}

type ProjectRow = {
  id: string
  name: string
  timeline_json: string | null
  last_export_path: string | null
  music_project_id: string | null
  music_track_id: string | null
  channel_id: string | null
  ai_original_timeline_json?: string | null
  ai_original_assembled_at?: string | null
  ai_last_assembled_hash?: string | null
  has_manual_edits?: number | null
  timeline_version?: number | null
  created_at: string
  updated_at: string
}

type AssetRow = {
  id: string
  project_id: string
  kind: string
  origin: string
  name: string
  source_path: string
  duration: number
  width: number
  height: number
  fps: number
  has_audio: number
  proxy_status: string
  proxy_path: string | null
  thumbs_path: string | null
  thumbs_count: number
  thumbs_tile_width: number
  waveform_path: string | null
  created_at: string
}

const PROJECT_SELECT = `
  SELECT
    id, name, timeline_json, last_export_path, music_project_id, music_track_id, channel_id,
    ai_original_timeline_json, ai_original_assembled_at, ai_last_assembled_hash, has_manual_edits,
    COALESCE(timeline_version, 1) AS timeline_version,
    created_at, updated_at
  FROM editor_projects
`

const ASSET_SELECT = `
  SELECT
    id, project_id, kind, origin, name, source_path, duration, width, height, fps, has_audio,
    proxy_status, proxy_path, thumbs_path, thumbs_count, thumbs_tile_width, waveform_path, created_at
  FROM editor_assets
`

function parseTimeline(raw: string | null) {
  if (!raw) return createEmptyTimeline()
  try {
    return normalizeTimeline(JSON.parse(raw))
  } catch {
    return createEmptyTimeline()
  }
}

function mapProject(row: ProjectRow): EditorProject {
  const timeline = parseTimeline(row.timeline_json)
  return {
    id: row.id,
    name: row.name,
    timeline,
    musicProjectId: row.music_project_id?.trim() || null,
    musicTrackId: row.music_track_id?.trim() || null,
    channelId: row.channel_id?.trim() || null,
    duration: timelineDuration(timeline),
    lastExportPath: row.last_export_path?.trim() || null,
    timelineVersion: Math.max(1, Number(row.timeline_version) || 1),
    hasManualEdits: Boolean(row.has_manual_edits),
    hasAiOriginalSnapshot: Boolean(row.ai_original_timeline_json),
    aiOriginalAssembledAt: row.ai_original_assembled_at?.trim() || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function asKind(value: string): EditorAssetKind {
  return value === 'audio' || value === 'image' ? value : 'video'
}

function asOrigin(value: string): EditorAssetOrigin {
  return value === 'lipsync' ? 'lipsync' : 'file'
}

function asProxyStatus(value: string): EditorProxyStatus {
  return value === 'pending' || value === 'ready' || value === 'failed' ? value : 'none'
}

function mapAsset(row: AssetRow): EditorAsset {
  return {
    id: row.id,
    projectId: row.project_id,
    kind: asKind(row.kind),
    origin: asOrigin(row.origin),
    name: row.name,
    sourcePath: row.source_path,
    duration: Number(row.duration) || 0,
    width: Number(row.width) || 0,
    height: Number(row.height) || 0,
    fps: Number(row.fps) || 0,
    hasAudio: Boolean(row.has_audio),
    proxyStatus: asProxyStatus(row.proxy_status),
    proxyPath: row.proxy_path || null,
    thumbsPath: row.thumbs_path || null,
    thumbsCount: Number(row.thumbs_count) || 0,
    thumbsTileWidth: Number(row.thumbs_tile_width) || 0,
    waveformPath: row.waveform_path || null,
    createdAt: row.created_at,
  }
}

/** Caminhos de origem liberados no protocolo atlas-media (consultado a cada requisição de mídia). */
let sourcePathCache: Set<string> | null = null

function invalidateSourcePaths() {
  sourcePathCache = null
}

export type EditorAssetCreateInput = {
  projectId: string
  kind: EditorAssetKind
  origin: EditorAssetOrigin
  name: string
  sourcePath: string
  duration: number
  width: number
  height: number
  fps: number
  hasAudio: boolean
}

export type EditorAssetMediaPatch = Partial<
  Pick<
    EditorAsset,
    'proxyStatus' | 'proxyPath' | 'thumbsPath' | 'thumbsCount' | 'thumbsTileWidth' | 'waveformPath'
  >
>

export const editorRepository = {
  listProjects(): EditorProject[] {
    return (getDb().prepare(`${PROJECT_SELECT} ORDER BY updated_at DESC`).all() as ProjectRow[]).map(
      mapProject,
    )
  },

  getProject(id: string): EditorProject | null {
    const row = getDb().prepare(`${PROJECT_SELECT} WHERE id = ?`).get(id) as ProjectRow | undefined
    return row ? mapProject(row) : null
  },

  createProject(input: {
    name: string
    aspect: EditorAspect
    musicProjectId?: string | null
    musicTrackId?: string | null
    channelId?: string | null
  }): EditorProject {
    const id = randomUUID()
    const now = new Date().toISOString()
    const name = input.name.trim() || 'Novo projeto'
    getDb()
      .prepare(
        `INSERT INTO editor_projects (
           id, name, timeline_json, last_export_path, music_project_id, music_track_id, channel_id, created_at, updated_at
         ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        name,
        JSON.stringify(createEmptyTimeline(input.aspect)),
        input.musicProjectId?.trim() || null,
        input.musicTrackId?.trim() || null,
        input.channelId?.trim() || null,
        now,
        now,
      )
    const created = this.getProject(id)
    if (!created) throw new Error('Falha ao criar o projeto de edição.')
    return created
  },

  findByMusicProjectId(musicProjectId: string): EditorProject | null {
    const id = String(musicProjectId ?? '').trim()
    if (!id) return null
    const row = getDb()
      .prepare(`${PROJECT_SELECT} WHERE music_project_id = ? ORDER BY updated_at DESC LIMIT 1`)
      .get(id) as ProjectRow | undefined
    return row ? mapProject(row) : null
  },

  updateProject(id: string, patch: EditorProjectPatch): EditorProject | null {
    const current = this.getProject(id)
    if (!current) return null
    const currentVersion = Math.max(1, Number(current.timelineVersion) || 1)
    if (
      patch.expectedVersion !== undefined &&
      Number.isFinite(patch.expectedVersion) &&
      patch.expectedVersion !== currentVersion
    ) {
      throw new Error(
        `TIMELINE_VERSION_CONFLICT: revisão esperada ${patch.expectedVersion} diverge da revisão atual ${currentVersion}.`,
      )
    }
    const aiMeta = this.getAiTimelineMeta(id)
    const name = patch.name !== undefined ? patch.name.trim() || current.name : current.name
    const timeline =
      patch.timeline !== undefined ? normalizeTimeline(patch.timeline, current.timeline.aspect) : current.timeline
    const musicProjectId =
      patch.musicProjectId !== undefined
        ? patch.musicProjectId?.trim() || null
        : current.musicProjectId
    const musicTrackId =
      patch.musicTrackId !== undefined ? patch.musicTrackId?.trim() || null : current.musicTrackId
    const channelId =
      patch.channelId !== undefined ? patch.channelId?.trim() || null : current.channelId
    const now = new Date().toISOString()

    let nextHasManualEdits = aiMeta.hasManualEdits
    if (patch.timeline !== undefined && aiMeta.aiLastAssembledHash) {
      const nextHash = computeEditorTimelineHash(timeline)
      if (nextHash !== aiMeta.aiLastAssembledHash) {
        nextHasManualEdits = true
      }
    }
    const nextVersion = patch.timeline !== undefined ? currentVersion + 1 : currentVersion

    try {
      getDb()
        .prepare(
          `UPDATE editor_projects
           SET name = ?, timeline_json = ?, music_project_id = ?, music_track_id = ?, channel_id = ?,
               has_manual_edits = ?, timeline_version = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          name,
          JSON.stringify(timeline),
          musicProjectId,
          musicTrackId,
          channelId,
          nextHasManualEdits ? 1 : 0,
          nextVersion,
          now,
          id,
        )
    } catch {
      getDb()
        .prepare(
          `UPDATE editor_projects
           SET name = ?, timeline_json = ?, music_project_id = ?, music_track_id = ?, channel_id = ?,
               has_manual_edits = ?, updated_at = ?
           WHERE id = ?`,
        )
        .run(
          name,
          JSON.stringify(timeline),
          musicProjectId,
          musicTrackId,
          channelId,
          nextHasManualEdits ? 1 : 0,
          now,
          id,
        )
    }
    return {
      ...current,
      name,
      timeline,
      timelineVersion: nextVersion,
      musicProjectId,
      musicTrackId,
      channelId,
      duration: timelineDuration(timeline),
      hasManualEdits: nextHasManualEdits,
      updatedAt: now,
    }
  },

  /** Salva um snapshot versionado imutável da timeline para undo/rollback auditável (G3 / T44). */
  saveTimelineSnapshot(input: {
    projectId: string
    version: number
    timeline: EditorTimeline
    label: string
    requestId?: string | null
    actor?: 'agent' | 'user' | 'system'
  }): { snapshotId: string; version: number; filePath: string; hash: string; createdAt: string } {
    const dir = path.join(getEditorRoot(), input.projectId, 'snapshots')
    fs.mkdirSync(dir, { recursive: true })
    const createdAt = new Date().toISOString()
    const normalized = normalizeTimeline(input.timeline, input.timeline.aspect)
    const hash = computeEditorTimelineHash(normalized)
    const safeTag = String(input.requestId || randomUUID().slice(0, 8))
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 32)
    const snapshotId = `rev-${String(input.version).padStart(4, '0')}-${safeTag}`
    const filePath = path.join(dir, `${snapshotId}.json`)
    const payload = {
      snapshotId,
      projectId: input.projectId,
      version: input.version,
      label: input.label,
      requestId: input.requestId ?? null,
      actor: input.actor ?? 'system',
      hash,
      createdAt,
      timeline: normalized,
    }
    const tmpPath = `${filePath}.${randomUUID().slice(0, 6)}.tmp`
    fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8')
    fs.renameSync(tmpPath, filePath)
    return { snapshotId, version: input.version, filePath, hash, createdAt }
  },

  listTimelineSnapshots(projectId: string): Array<{
    snapshotId: string
    version: number
    label: string
    actor: string
    hash: string
    createdAt: string
  }> {
    const dir = path.join(getEditorRoot(), projectId, 'snapshots')
    if (!fs.existsSync(dir)) return []
    const items: Array<{
      snapshotId: string
      version: number
      label: string
      actor: string
      hash: string
      createdAt: string
    }> = []
    for (const file of fs.readdirSync(dir)) {
      if (!file.endsWith('.json')) continue
      try {
        const parsed = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as {
          snapshotId?: string
          version?: number
          label?: string
          actor?: string
          hash?: string
          createdAt?: string
        }
        if (parsed.snapshotId && typeof parsed.version === 'number') {
          items.push({
            snapshotId: parsed.snapshotId,
            version: parsed.version,
            label: String(parsed.label ?? ''),
            actor: String(parsed.actor ?? 'system'),
            hash: String(parsed.hash ?? ''),
            createdAt: String(parsed.createdAt ?? ''),
          })
        }
      } catch {
        /* ignora arquivo corrompido */
      }
    }
    return items.sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
  },

  loadTimelineSnapshot(
    projectId: string,
    snapshotIdOrVersion: string | number,
  ): {
    snapshotId: string
    version: number
    label: string
    hash: string
    createdAt: string
    timeline: EditorTimeline
  } | null {
    const dir = path.join(getEditorRoot(), projectId, 'snapshots')
    if (!fs.existsSync(dir)) return null
    const all = this.listTimelineSnapshots(projectId)
    const match =
      typeof snapshotIdOrVersion === 'number'
        ? all.find((s) => s.version === snapshotIdOrVersion)
        : all.find((s) => s.snapshotId === snapshotIdOrVersion)
    if (!match) return null
    const filePath = path.join(dir, `${match.snapshotId}.json`)
    if (!fs.existsSync(filePath)) return null
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
        snapshotId: string
        version: number
        label: string
        hash: string
        createdAt: string
        timeline: EditorTimeline
      }
      return {
        ...parsed,
        timeline: normalizeTimeline(parsed.timeline),
      }
    } catch {
      return null
    }
  },

  getAiTimelineMeta(id: string): {
    hasManualEdits: boolean
    hasAiOriginalSnapshot: boolean
    aiOriginalAssembledAt: string | null
    aiLastAssembledHash: string | null
  } {
    try {
      const row = getDb()
        .prepare(
          `SELECT ai_original_timeline_json, ai_original_assembled_at, ai_last_assembled_hash, has_manual_edits
           FROM editor_projects WHERE id = ?`,
        )
        .get(id) as
        | {
            ai_original_timeline_json: string | null
            ai_original_assembled_at: string | null
            ai_last_assembled_hash: string | null
            has_manual_edits: number | null
          }
        | undefined
      if (!row) {
        return {
          hasManualEdits: false,
          hasAiOriginalSnapshot: false,
          aiOriginalAssembledAt: null,
          aiLastAssembledHash: null,
        }
      }
      return {
        hasManualEdits: Boolean(row.has_manual_edits),
        hasAiOriginalSnapshot: Boolean(row.ai_original_timeline_json),
        aiOriginalAssembledAt: row.ai_original_assembled_at?.trim() || null,
        aiLastAssembledHash: row.ai_last_assembled_hash?.trim() || null,
      }
    } catch {
      return {
        hasManualEdits: false,
        hasAiOriginalSnapshot: false,
        aiOriginalAssembledAt: null,
        aiLastAssembledHash: null,
      }
    }
  },

  /**
   * Registra uma montagem feita pela IA:
   * - Preserva a primeira montagem original da IA como snapshot recuperável (a menos que preserveExistingOriginal=false).
   * - Salva o hash canônico para detectar qualquer alteração manual feita pelo usuário depois.
   */
  recordAiAssembledTimeline(
    id: string,
    timeline: EditorTimeline,
    opts?: { preserveExistingOriginal?: boolean; resetManualEdits?: boolean },
  ): void {
    const normalized = normalizeTimeline(timeline, timeline.aspect)
    const serialized = JSON.stringify(normalized)
    const hash = computeEditorTimelineHash(normalized)
    const now = new Date().toISOString()
    const meta = this.getAiTimelineMeta(id)
    const shouldWriteOriginal = !meta.hasAiOriginalSnapshot || opts?.preserveExistingOriginal === false
    const nextHasManual = opts?.resetManualEdits === false ? (meta.hasManualEdits ? 1 : 0) : 0
    try {
      if (shouldWriteOriginal) {
        getDb()
          .prepare(
            `UPDATE editor_projects
             SET ai_original_timeline_json = ?, ai_original_assembled_at = ?, ai_last_assembled_hash = ?, has_manual_edits = ?
             WHERE id = ?`,
          )
          .run(serialized, now, hash, nextHasManual, id)
      } else {
        getDb()
          .prepare(
            `UPDATE editor_projects
             SET ai_last_assembled_hash = ?, has_manual_edits = ?
             WHERE id = ?`,
          )
          .run(hash, nextHasManual, id)
      }
      getDb().persist()
    } catch {
      /* compatibilidade caso o schema seja anterior à v71 */
    }
  },

  /** Lê a timeline original da IA salva (para atualização progressiva paralela sem perder o snapshot de restauração). */
  getAiOriginalTimeline(id: string): EditorTimeline | null {
    try {
      const row = getDb()
        .prepare(`SELECT ai_original_timeline_json FROM editor_projects WHERE id = ?`)
        .get(id) as { ai_original_timeline_json: string | null } | undefined
      if (!row?.ai_original_timeline_json) return null
      return parseTimeline(row.ai_original_timeline_json)
    } catch {
      return null
    }
  },

  /**
   * Grava uma atualização progressiva da IA no Editor:
   * - Atualiza `timeline_json` sem jamais destruir o flag `has_manual_edits` se o usuário já editou manualmente.
   * - Mantém `ai_original_timeline_json` sincronizado com a montagem pura da IA (para "Restaurar montagem da IA"
   *   restaurar as mídias reais mais recentes sem perder edições manuais enquanto não restaurado).
   * - Quando não houve edição manual, atualiza `ai_last_assembled_hash` para evitar falso positivo de edição manual.
   */
  commitProgressiveTimeline(
    id: string,
    nextTimeline: EditorTimeline,
    aiOriginalTimeline: EditorTimeline,
    opts?: { preserveManualEditsFlag?: boolean },
  ): { version: number; project: EditorProject | null } {
    const normalizedNext = normalizeTimeline(nextTimeline, nextTimeline.aspect)
    const normalizedOriginal = normalizeTimeline(aiOriginalTimeline, aiOriginalTimeline.aspect)
    const meta = this.getAiTimelineMeta(id)
    const nextHash = computeEditorTimelineHash(normalizedNext)
    const origHash = computeEditorTimelineHash(normalizedOriginal)
    const keepManual =
      opts?.preserveManualEditsFlag !== false && (meta.hasManualEdits || nextHash !== origHash)
    const now = new Date().toISOString()

    try {
      getDb()
        .prepare(
          `UPDATE editor_projects
           SET timeline_json = ?,
               ai_original_timeline_json = ?,
               ai_original_assembled_at = COALESCE(ai_original_assembled_at, ?),
               ai_last_assembled_hash = ?,
               has_manual_edits = ?,
               timeline_version = COALESCE(timeline_version, 1) + 1,
               updated_at = ?
           WHERE id = ?`,
        )
        .run(
          JSON.stringify(normalizedNext),
          JSON.stringify(normalizedOriginal),
          now,
          keepManual ? origHash : nextHash,
          keepManual ? 1 : 0,
          now,
          id,
        )
      getDb().persist()
    } catch {
      getDb()
        .prepare(`UPDATE editor_projects SET timeline_json = ?, updated_at = ? WHERE id = ?`)
        .run(JSON.stringify(normalizedNext), now, id)
    }

    let version = 1
    try {
      const row = getDb()
        .prepare(`SELECT COALESCE(timeline_version, 1) AS v FROM editor_projects WHERE id = ?`)
        .get(id) as { v: number } | undefined
      version = Number(row?.v ?? 1)
    } catch {
      version = 1
    }
    return { version, project: this.getProject(id) }
  },

  /** Restaura exatamente a montagem original preservada da IA (sem regenerar mídias). */
  restoreAiOriginalTimeline(id: string): EditorProject | null {
    const row = getDb()
      .prepare(`SELECT ai_original_timeline_json FROM editor_projects WHERE id = ?`)
      .get(id) as { ai_original_timeline_json: string | null } | undefined
    if (!row?.ai_original_timeline_json) return null
    const original = parseTimeline(row.ai_original_timeline_json)
    const serialized = JSON.stringify(original)
    const hash = computeEditorTimelineHash(original)
    const now = new Date().toISOString()
    getDb()
      .prepare(
        `UPDATE editor_projects
         SET timeline_json = ?, ai_last_assembled_hash = ?, has_manual_edits = 0,
             timeline_version = COALESCE(timeline_version, 1) + 1, updated_at = ?
         WHERE id = ?`,
      )
      .run(serialized, hash, now, id)
    getDb().persist()
    return this.getProject(id)
  },

  setLastExport(id: string, outputPath: string) {
    getDb()
      .prepare('UPDATE editor_projects SET last_export_path = ?, updated_at = ? WHERE id = ?')
      .run(outputPath, new Date().toISOString(), id)
  },

  removeProject(id: string): boolean {
    if (!this.getProject(id)) return false
    getDb().prepare('DELETE FROM editor_assets WHERE project_id = ?').run(id)
    getDb().prepare('DELETE FROM editor_projects WHERE id = ?').run(id)
    invalidateSourcePaths()
    return true
  },

  listAssets(projectId: string): EditorAsset[] {
    return (
      getDb().prepare(`${ASSET_SELECT} WHERE project_id = ? ORDER BY created_at ASC`).all(projectId) as AssetRow[]
    ).map(mapAsset)
  },

  getAsset(id: string): EditorAsset | null {
    const row = getDb().prepare(`${ASSET_SELECT} WHERE id = ?`).get(id) as AssetRow | undefined
    return row ? mapAsset(row) : null
  },

  findAssetBySource(projectId: string, sourcePath: string): EditorAsset | null {
    const target = path.resolve(sourcePath).toLowerCase()
    return this.listAssets(projectId).find((asset) => path.resolve(asset.sourcePath).toLowerCase() === target) ?? null
  },

  createAsset(input: EditorAssetCreateInput): EditorAsset {
    const id = randomUUID()
    const now = new Date().toISOString()
    getDb()
      .prepare(
        `INSERT INTO editor_assets (
          id, project_id, kind, origin, name, source_path, duration, width, height, fps, has_audio,
          proxy_status, proxy_path, thumbs_path, thumbs_count, thumbs_tile_width, waveform_path, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'none', NULL, NULL, 0, 0, NULL, ?)`,
      )
      .run(
        id,
        input.projectId,
        input.kind,
        input.origin,
        input.name,
        path.resolve(input.sourcePath),
        input.duration,
        Math.round(input.width),
        Math.round(input.height),
        input.fps,
        input.hasAudio ? 1 : 0,
        now,
      )
    invalidateSourcePaths()
    const created = this.getAsset(id)
    if (!created) throw new Error('Falha ao registrar a mídia.')
    return created
  },

  updateAssetMedia(id: string, patch: EditorAssetMediaPatch): EditorAsset | null {
    const current = this.getAsset(id)
    if (!current) return null
    const next = { ...current, ...patch }
    getDb()
      .prepare(
        `UPDATE editor_assets SET
          proxy_status = ?, proxy_path = ?, thumbs_path = ?, thumbs_count = ?, thumbs_tile_width = ?, waveform_path = ?
        WHERE id = ?`,
      )
      .run(
        next.proxyStatus,
        next.proxyPath,
        next.thumbsPath,
        next.thumbsCount,
        next.thumbsTileWidth,
        next.waveformPath,
        id,
      )
    return this.getAsset(id)
  },

  updateAssetOrigin(id: string, origin: EditorAssetOrigin): EditorAsset | null {
    const current = this.getAsset(id)
    if (!current) return null
    if (current.origin === origin) return current
    getDb().prepare('UPDATE editor_assets SET origin = ? WHERE id = ?').run(origin, id)
    return this.getAsset(id)
  },

  removeAsset(id: string): boolean {
    if (!this.getAsset(id)) return false
    getDb().prepare('DELETE FROM editor_assets WHERE id = ?').run(id)
    invalidateSourcePaths()
    return true
  },

  isKnownSourcePath(resolved: string): boolean {
    if (!sourcePathCache) {
      const rows = getDb().prepare('SELECT source_path FROM editor_assets').all() as Array<{ source_path: string }>
      sourcePathCache = new Set(rows.map((row) => path.resolve(row.source_path).toLowerCase()))
    }
    return sourcePathCache.has(path.resolve(resolved).toLowerCase())
  },
}
