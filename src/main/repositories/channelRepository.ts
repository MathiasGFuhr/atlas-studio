import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { getDb } from '../db/database'
import type {
  Channel,
  ChannelVideo,
  ChannelVideoStatus,
  ChannelVideoWriteInput,
  TitleStrengthAnalysis,
  VideoListFilters,
} from '../../shared/types'
import { isProjectType } from '../../shared/types'
import { hydrateStoredTitleAnalysis } from '../../shared/antigravity/titleAnalysis'
import { normalizeLanguageCode } from '../../shared/shortsLanguage'
import { localImageUrl } from '../services/media/localImageUrl'
import { removeChannelMedia, removeVideoThumbnailFile } from '../services/storage/channelMedia'
import { folderExists } from '../services/storage/projectFolders'

type ChannelRow = {
  id: string
  name: string
  description: string
  avatar_path: string | null
  niche_id: string | null
  youtube_url: string | null
  language?: string | null
  color: string | null
  channel_type: string | null
  active: number
  folder_path: string | null
  created_at: string
  updated_at: string
  niche_name?: string | null
  video_count?: number
}

type VideoRow = {
  id: string
  channel_id: string
  title: string
  description: string
  thumbnail_path: string | null
  scheduled_date: string
  status: string
  script_id: string | null
  project_id: string | null
  publication_kind?: string | null
  shorts_job_id?: string | null
  shorts_clip_id?: string | null
  shorts_export_path?: string | null
  project_name?: string | null
  title_score: number | null
  title_analysis: string | null
  title_analyzed_at: string | null
  project_folder_path: string | null
  created_at: string
  updated_at: string
  channel_name?: string | null
  channel_type?: string | null
  channel_color?: string | null
}

const VIDEO_STATUSES: ChannelVideoStatus[] = ['colocando', 'editando', 'agendando', 'publicado']

function videoFilterClause(filters: VideoListFilters): { whereSql: string; params: unknown[] } {
  let whereSql = 'WHERE 1=1'
  const params: unknown[] = []
  if (filters.channelId) {
    whereSql += ' AND v.channel_id = ?'
    params.push(filters.channelId)
  }
  if (filters.projectId) {
    whereSql += ' AND v.project_id = ?'
    params.push(filters.projectId)
  }
  if (filters.from) {
    whereSql += ' AND v.scheduled_date >= ?'
    params.push(filters.from)
  }
  if (filters.to) {
    whereSql += ' AND v.scheduled_date <= ?'
    params.push(filters.to)
  }
  if (filters.status && VIDEO_STATUSES.includes(filters.status)) {
    whereSql += ' AND v.status = ?'
    params.push(filters.status)
  }
  if (filters.excludeStatus && VIDEO_STATUSES.includes(filters.excludeStatus)) {
    whereSql += ' AND v.status != ?'
    params.push(filters.excludeStatus)
  }
  return { whereSql, params }
}

function normalizeVideoStatus(value: string): ChannelVideoStatus {
  if (value === 'planejado') return 'colocando'
  if (value === 'gravado') return 'editando'
  return VIDEO_STATUSES.includes(value as ChannelVideoStatus) ? (value as ChannelVideoStatus) : 'colocando'
}

function parseTitleAnalysis(value: string | null, title?: string): TitleStrengthAnalysis | null {
  if (!value?.trim()) return null
  try {
    return hydrateStoredTitleAnalysis(JSON.parse(value) as unknown, title)
  } catch {
    return null
  }
}

function mapChannel(row: ChannelRow): Channel {
  return {
    id: row.id,
    name: row.name,
    description: row.description ?? '',
    avatarPath: row.avatar_path ?? '',
    avatarDataUrl: localImageUrl(row.avatar_path),
    nicheId: row.niche_id ?? null,
    nicheName: row.niche_name ?? null,
    youtubeUrl: row.youtube_url ?? '',
    language: row.language ?? '',
    color: row.color || '#35e58b',
    channelType: 'music',
    active: Number(row.active) === 1,
    folderPath: row.folder_path?.trim() ? row.folder_path : null,
    folderExists: folderExists(row.folder_path),
    videoCount: Number(row.video_count ?? 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapVideo(row: VideoRow): ChannelVideo {
  const status = normalizeVideoStatus(row.status)
  return {
    id: row.id,
    channelId: row.channel_id,
    title: row.title,
    description: row.description ?? '',
    thumbnailPath: row.thumbnail_path ?? '',
    thumbnailDataUrl: localImageUrl(row.thumbnail_path),
    scheduledDate: row.scheduled_date,
    status,
    publicationKind: row.publication_kind === 'short' ? 'short' : 'video',
    shortsJobId: row.shorts_job_id ?? null,
    shortsClipId: row.shorts_clip_id ?? null,
    shortsExportPath: row.shorts_export_path ?? null,
    scriptId: row.script_id ?? null,
    projectId: row.project_id?.trim() ? row.project_id : null,
    projectName: row.project_name ?? null,
    projectFolderPath: row.project_folder_path?.trim() || (row.publication_kind === 'short' && row.shorts_export_path ? path.dirname(row.shorts_export_path) : null),
    folderExists: folderExists(row.project_folder_path?.trim() || (row.publication_kind === 'short' && row.shorts_export_path ? path.dirname(row.shorts_export_path) : null)),
    titleScore: row.title_score == null ? null : Number(row.title_score),
    titleAnalysis: parseTitleAnalysis(row.title_analysis, row.title),
    titleAnalyzedAt: row.title_analyzed_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    channelName: row.channel_name ?? null,
    channelType: isProjectType(row.channel_type) ? row.channel_type : null,
    channelColor: row.channel_color ?? null,
  }
}

export const channelRepository = {
  list(filters?: { query?: string; channelType?: Channel['channelType'] }): Channel[] {
    const db = getDb()
    let sql = `
      SELECT c.*, n.name AS niche_name,
        (SELECT COUNT(*) FROM channel_videos v WHERE v.channel_id = c.id) AS video_count
      FROM channels c
      LEFT JOIN niches n ON n.id = c.niche_id
      WHERE 1=1
    `
    const params: unknown[] = []
    if (filters?.channelType) {
      sql += ' AND c.channel_type = ?'
      params.push(filters.channelType)
    }
    if (filters?.query) {
      sql += ' AND (c.name LIKE ? OR c.description LIKE ?)'
      params.push(`%${filters.query}%`, `%${filters.query}%`)
    }
    sql += ' ORDER BY c.name ASC'
    return (db.prepare(sql).all(...params) as ChannelRow[]).map(mapChannel)
  },

  existsOfType(type: Channel['channelType']): boolean {
    const db = getDb()
    if (type === 'music') {
      const row = db
        .prepare(`SELECT 1 AS ok FROM channels WHERE channel_type = 'music' LIMIT 1`)
        .get() as { ok: number } | undefined
      return Boolean(row)
    }
    const row = db
      .prepare(
        `SELECT 1 AS ok FROM channels WHERE channel_type IS NULL OR channel_type != 'music' LIMIT 1`,
      )
      .get() as { ok: number } | undefined
    return Boolean(row)
  },

  get(id: string): Channel | null {
    const row = getDb()
      .prepare(
        `SELECT c.*, n.name AS niche_name,
          (SELECT COUNT(*) FROM channel_videos v WHERE v.channel_id = c.id) AS video_count
         FROM channels c
         LEFT JOIN niches n ON n.id = c.niche_id
         WHERE c.id = ?`,
      )
      .get(id) as ChannelRow | undefined
    return row ? mapChannel(row) : null
  },

  create(
    input: Omit<
      Channel,
      'id' | 'createdAt' | 'updatedAt' | 'avatarDataUrl' | 'videoCount' | 'nicheName' | 'folderExists'
    >,
  ): Channel {
    const id = randomUUID()
    const timestamp = new Date().toISOString()
    getDb()
      .prepare(
        `INSERT INTO channels (id, name, description, avatar_path, niche_id, youtube_url, color, channel_type, active, folder_path, language, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.name.trim(),
        input.description ?? '',
        input.avatarPath ?? '',
        input.nicheId || null,
        input.youtubeUrl ?? '',
        input.color || '#35e58b',
        'music',
        input.active ? 1 : 0,
        input.folderPath?.trim() || null,
        normalizeLanguageCode(input.language) ?? '',
        timestamp,
        timestamp,
      )
    return this.get(id)!
  },

  update(
    id: string,
    patch: Partial<
      Omit<Channel, 'id' | 'createdAt' | 'avatarDataUrl' | 'videoCount' | 'nicheName' | 'folderExists'>
    >,
  ): Channel | null {
    const current = this.get(id)
    if (!current) return null
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() }
    getDb()
      .prepare(
        `UPDATE channels SET
          name = ?, description = ?, avatar_path = ?, niche_id = ?, youtube_url = ?,
          color = ?, channel_type = ?, active = ?, folder_path = ?, language = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(
        next.name.trim(),
        next.description ?? '',
        next.avatarPath ?? '',
        next.nicheId || null,
        next.youtubeUrl ?? '',
        next.color || '#35e58b',
        'music',
        next.active ? 1 : 0,
        next.folderPath?.trim() || null,
        normalizeLanguageCode(next.language) ?? '',
        next.updatedAt,
        id,
      )
    return this.get(id)
  },

  remove(id: string): boolean {
    const current = this.get(id)
    if (!current) return false
    const videos = this.listVideos({ channelId: id })
    const db = getDb()
    db.prepare('DELETE FROM channel_videos WHERE channel_id = ?').run(id)
    db.prepare('DELETE FROM channel_prompts WHERE channel_id = ?').run(id)
    db.prepare('UPDATE projects SET channel_id = NULL WHERE channel_id = ?').run(id)
    // ATLAS-QA-026: evita referências órfãs em projetos do Editor e perfis de artista ao remover canal/cantor
    try {
      db.prepare('UPDATE editor_projects SET channel_id = NULL WHERE channel_id = ?').run(id)
    } catch {
      /* tabela opcional em bancos parciais de teste */
    }
    try {
      db.prepare('DELETE FROM artist_profiles WHERE channel_id = ?').run(id)
    } catch {
      /* tabela opcional em bancos parciais de teste */
    }
    try {
      db.prepare('DELETE FROM music_compilations WHERE channel_id = ?').run(id)
    } catch {
      /* tabela opcional em bancos parciais de teste */
    }
    db.prepare('DELETE FROM channels WHERE id = ?').run(id)
    for (const video of videos) {
      removeVideoThumbnailFile(video.thumbnailPath)
    }
    removeChannelMedia(id)
    return true
  },

  listVideos(filters: VideoListFilters = {}): ChannelVideo[] {
    const db = getDb()
    const { whereSql, params } = videoFilterClause(filters)
    let sql = `
      SELECT v.*, c.name AS channel_name, c.channel_type AS channel_type, c.color AS channel_color,
        p.name AS project_name
      FROM channel_videos v
      LEFT JOIN channels c ON c.id = v.channel_id
      LEFT JOIN projects p ON p.id = v.project_id
      ${whereSql}
      ORDER BY v.scheduled_date ASC, v.created_at ASC
    `
    const queryParams = [...params]
    if (filters.limit != null) {
      sql += ' LIMIT ?'
      queryParams.push(Math.max(1, Math.min(filters.limit, 200)))
    }
    return (db.prepare(sql).all(...queryParams) as VideoRow[]).map(mapVideo)
  },

  countVideos(filters: VideoListFilters = {}): number {
    const { whereSql, params } = videoFilterClause(filters)
    const row = getDb()
      .prepare(`SELECT COUNT(*) AS c FROM channel_videos v ${whereSql}`)
      .get(...params) as { c: number } | undefined
    return Number(row?.c ?? 0)
  },

  listRecentTitles(channelId: string, opts?: { excludeVideoId?: string; limit?: number }): string[] {
    const limit = Math.max(1, Math.min(opts?.limit ?? 20, 40))
    const rows = getDb()
      .prepare(
        `SELECT id, title FROM channel_videos
         WHERE channel_id = ?
         ORDER BY scheduled_date DESC, updated_at DESC
         LIMIT ?`,
      )
      .all(channelId, limit) as Array<{ id: string; title: string }>
    return rows
      .filter((row) => row.id !== opts?.excludeVideoId)
      .map((row) => row.title.trim())
      .filter(Boolean)
  },

  listRecentDescriptions(
    channelId: string,
    opts?: { excludeVideoId?: string; excludeProjectId?: string; limit?: number },
  ): string[] {
    const limit = Math.max(1, Math.min(opts?.limit ?? 8, 20))
    const rows = getDb()
      .prepare(
        `SELECT id, project_id, description FROM channel_videos
         WHERE channel_id = ?
           AND COALESCE(publication_kind, 'video') <> 'short'
           AND TRIM(COALESCE(description, '')) <> ''
         ORDER BY scheduled_date DESC, updated_at DESC
         LIMIT ?`,
      )
      .all(channelId, limit + 4) as Array<{ id: string; project_id: string | null; description: string }>
    return rows
      .filter((row) => row.id !== opts?.excludeVideoId && (!opts?.excludeProjectId || row.project_id !== opts.excludeProjectId))
      .map((row) => row.description.trim())
      .filter(Boolean)
      .slice(0, limit)
  },

  getVideo(id: string): ChannelVideo | null {
    const row = getDb()
      .prepare(
        `SELECT v.*, c.name AS channel_name, c.channel_type AS channel_type, c.color AS channel_color,
          p.name AS project_name
         FROM channel_videos v
         LEFT JOIN channels c ON c.id = v.channel_id
         LEFT JOIN projects p ON p.id = v.project_id
         WHERE v.id = ?`,
      )
      .get(id) as VideoRow | undefined
    return row ? mapVideo(row) : null
  },

  getVideoByProjectId(projectId: string): ChannelVideo | null {
    const id = projectId.trim()
    if (!id) return null
    const row = getDb()
      .prepare(
        `SELECT v.*, c.name AS channel_name, c.channel_type AS channel_type, c.color AS channel_color,
          p.name AS project_name
         FROM channel_videos v
         LEFT JOIN channels c ON c.id = v.channel_id
         LEFT JOIN projects p ON p.id = v.project_id
         WHERE v.project_id = ?
         LIMIT 1`,
      )
      .get(id) as VideoRow | undefined
    return row ? mapVideo(row) : null
  },

  getVideoByShort(jobId: string, clipId: string): ChannelVideo | null {
    const row = getDb().prepare(
      `SELECT v.*, c.name AS channel_name, c.channel_type AS channel_type, c.color AS channel_color
       FROM channel_videos v LEFT JOIN channels c ON c.id = v.channel_id
       WHERE v.shorts_job_id = ? AND v.shorts_clip_id = ? AND v.publication_kind = 'short' LIMIT 1`,
    ).get(jobId, clipId) as VideoRow | undefined
    return row ? mapVideo(row) : null
  },

  createVideo(input: ChannelVideoWriteInput): ChannelVideo {
    if (!this.get(input.channelId)) {
      throw new Error('Canal não encontrado')
    }
    const id = randomUUID()
    const timestamp = new Date().toISOString()
    const status = normalizeVideoStatus(input.status)
    getDb()
      .prepare(
        `INSERT INTO channel_videos
          (id, channel_id, title, description, thumbnail_path, scheduled_date, status, script_id, project_id, project_folder_path, created_at, updated_at, publication_kind, shorts_job_id, shorts_clip_id, shorts_export_path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.channelId,
        input.title.trim(),
        input.description ?? '',
        input.thumbnailPath ?? '',
        input.scheduledDate,
        status,
        input.scriptId || null,
        input.publicationKind === 'short' ? null : input.projectId?.trim() || null,
        input.projectFolderPath?.trim() || null,
        timestamp,
        timestamp,
        input.publicationKind === 'short' ? 'short' : 'video',
        input.publicationKind === 'short' ? input.shortsJobId || null : null,
        input.publicationKind === 'short' ? input.shortsClipId || null : null,
        input.publicationKind === 'short' ? input.shortsExportPath || null : null,
      )
    return this.getVideo(id)!
  },

  updateVideo(
    id: string,
    patch: Partial<Omit<ChannelVideo, 'id' | 'channelId' | 'createdAt' | 'thumbnailDataUrl' | 'folderExists'>>,
  ): ChannelVideo | null {
    const current = this.getVideo(id)
    if (!current) return null
    const next = { ...current, ...patch, updatedAt: new Date().toISOString() }
    if (patch.title && patch.title.trim() !== current.title) {
      next.titleScore = null
      next.titleAnalysis = null
      next.titleAnalyzedAt = null
    }
    const status = normalizeVideoStatus(next.status)
    getDb()
      .prepare(
        `UPDATE channel_videos SET
          title = ?, description = ?, thumbnail_path = ?, scheduled_date = ?,
          status = ?, script_id = ?, project_folder_path = ?, title_score = ?, title_analysis = ?, title_analyzed_at = ?, updated_at = ?, shorts_export_path = ?
         WHERE id = ?`,
      )
      .run(
        next.title.trim(),
        next.description ?? '',
        next.thumbnailPath ?? '',
        next.scheduledDate,
        status,
        next.scriptId || null,
        next.projectFolderPath?.trim() || null,
        next.titleScore ?? null,
        next.titleAnalysis ? JSON.stringify(next.titleAnalysis) : null,
        next.titleAnalyzedAt ?? null,
        next.updatedAt,
        current.publicationKind === 'short' ? next.shortsExportPath ?? null : null,
        id,
      )
    return this.getVideo(id)
  },

  removeVideo(id: string): boolean {
    const current = this.getVideo(id)
    if (!current) return false
    getDb().prepare('DELETE FROM channel_videos WHERE id = ?').run(id)
    removeVideoThumbnailFile(current.thumbnailPath)
    return true
  },
}
