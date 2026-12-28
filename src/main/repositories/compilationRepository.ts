import { randomUUID } from 'node:crypto'
import { getDb, requestDatabasePersistSoon } from '../db/database'
import {
  COMPILATION_DEFAULT_FADE_SEC,
  COMPILATION_DEFAULT_TRACK_GAP_SEC,
  computeCompilationTrackTimestamps,
  emptyCompilationReleaseState,
  type CompilationRecord,
  type CompilationReleaseState,
  type CompilationStatus,
  type CompilationTrackItem,
  type CompilationVisualMode,
  type CompilationVisualPresetId,
} from '../../shared/compilations'

export type CompilationRow = {
  id: string
  channel_id: string
  channel_name?: string | null
  name: string
  status: string
  visual_mode: string
  visual_preset: string
  show_track_titles: number
  track_gap_sec: number
  fade_sec: number
  tracks_json: string
  total_duration_sec: number
  selected_title: string
  description: string
  hashtags: string
  tags: string
  release_state_json: string
  selected_thumb_path: string | null
  single_image_path: string | null
  editor_project_id: string | null
  scheduled_video_id: string | null
  scheduled_date: string | null
  notes: string
  created_at: string
  updated_at: string
}

const VALID_STATUSES: readonly CompilationStatus[] = ['draft', 'ready', 'scheduled', 'published']
const VALID_VISUAL_MODES: readonly CompilationVisualMode[] = ['single_image', 'per_track_image']
const VALID_PRESETS: readonly CompilationVisualPresetId[] = [
  'cinema_breathing',
  'warm_glow',
  'vintage_film',
  'minimal_clean',
]

function persistSoon() {
  if (!requestDatabasePersistSoon()) getDb().persist()
}

function normalizeStatus(value: string | null | undefined): CompilationStatus {
  return VALID_STATUSES.includes(value as CompilationStatus) ? (value as CompilationStatus) : 'draft'
}

function normalizeVisualMode(value: string | null | undefined): CompilationVisualMode {
  return VALID_VISUAL_MODES.includes(value as CompilationVisualMode) ? (value as CompilationVisualMode) : 'single_image'
}

function normalizePreset(value: string | null | undefined): CompilationVisualPresetId {
  return VALID_PRESETS.includes(value as CompilationVisualPresetId) ? (value as CompilationVisualPresetId) : 'cinema_breathing'
}

function parseTracks(raw: string | null | undefined, gapSec: number): { tracks: CompilationTrackItem[]; totalDurationSec: number } {
  try {
    const parsed = JSON.parse(raw || '[]') as unknown
    if (!Array.isArray(parsed)) return { tracks: [], totalDurationSec: 0 }
    const valid = parsed.flatMap((entry) => {
      if (!entry || typeof entry !== 'object') return []
      const item = entry as Record<string, unknown>
      const trackId = String(item.trackId ?? '').trim()
      const title = String(item.title ?? '').trim()
      const audioPath = String(item.audioPath ?? '').trim()
      const durationSec = Number(item.durationSec)
      if (!trackId || !title || !audioPath) return []
      return [
        {
          trackId,
          projectId: typeof item.projectId === 'string' && item.projectId.trim() ? item.projectId.trim() : null,
          title,
          audioPath,
          durationSec: Number.isFinite(durationSec) && durationSec > 0 ? durationSec : 0,
          imagePath: typeof item.imagePath === 'string' && item.imagePath.trim() ? item.imagePath.trim() : null,
        },
      ]
    })
    return computeCompilationTrackTimestamps(valid, gapSec)
  } catch {
    return { tracks: [], totalDurationSec: 0 }
  }
}

function parseReleaseState(raw: string | null | undefined): CompilationReleaseState {
  const base = emptyCompilationReleaseState()
  if (!raw?.trim()) return base
  try {
    const parsed = JSON.parse(raw) as Partial<CompilationReleaseState>
    return {
      ...base,
      ...parsed,
      titles: Array.isArray(parsed.titles) ? parsed.titles : [],
      hashtags: Array.isArray(parsed.hashtags) ? parsed.hashtags : [],
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      rejectedTitles: Array.isArray(parsed.rejectedTitles) ? parsed.rejectedTitles : [],
      rejectedDescriptions: Array.isArray(parsed.rejectedDescriptions) ? parsed.rejectedDescriptions : [],
      thumbArts: Array.isArray(parsed.thumbArts) ? parsed.thumbArts : [],
    }
  } catch {
    return base
  }
}

export type StoredCompilation = Omit<
  CompilationRecord,
  'selectedThumbUrl' | 'singleImageUrl' | 'editorProjectExists'
>

function mapRow(row: CompilationRow): StoredCompilation {
  const trackGapSec = Number.isFinite(Number(row.track_gap_sec)) ? Number(row.track_gap_sec) : COMPILATION_DEFAULT_TRACK_GAP_SEC
  const fadeSec = Number.isFinite(Number(row.fade_sec)) ? Number(row.fade_sec) : COMPILATION_DEFAULT_FADE_SEC
  const parsedTracks = parseTracks(row.tracks_json, trackGapSec)
  return {
    id: row.id,
    channelId: row.channel_id,
    channelName: row.channel_name?.trim() || '',
    name: row.name,
    status: normalizeStatus(row.status),
    visualMode: normalizeVisualMode(row.visual_mode),
    visualPreset: normalizePreset(row.visual_preset),
    showTrackTitles: Number(row.show_track_titles) !== 0,
    trackGapSec,
    fadeSec,
    tracks: parsedTracks.tracks,
    totalDurationSec: parsedTracks.totalDurationSec || Number(row.total_duration_sec) || 0,
    selectedTitle: row.selected_title ?? '',
    description: row.description ?? '',
    hashtags: row.hashtags ?? '',
    tags: row.tags ?? '',
    releaseState: parseReleaseState(row.release_state_json),
    selectedThumbPath: row.selected_thumb_path?.trim() || null,
    singleImagePath: row.single_image_path?.trim() || null,
    editorProjectId: row.editor_project_id?.trim() || null,
    scheduledVideoId: row.scheduled_video_id?.trim() || null,
    scheduledDate: row.scheduled_date?.trim() || null,
    notes: row.notes ?? '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

const SELECT_SQL = `
  SELECT mc.*, c.name AS channel_name
  FROM music_compilations mc
  LEFT JOIN channels c ON c.id = mc.channel_id
`

function ensureTable() {
  getDb().exec(`
    CREATE TABLE IF NOT EXISTS music_compilations (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      visual_mode TEXT NOT NULL DEFAULT 'single_image',
      visual_preset TEXT NOT NULL DEFAULT 'cinema_breathing',
      show_track_titles INTEGER NOT NULL DEFAULT 1,
      track_gap_sec REAL NOT NULL DEFAULT 1.2,
      fade_sec REAL NOT NULL DEFAULT 1.5,
      tracks_json TEXT NOT NULL DEFAULT '[]',
      total_duration_sec REAL NOT NULL DEFAULT 0,
      selected_title TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      hashtags TEXT NOT NULL DEFAULT '',
      tags TEXT NOT NULL DEFAULT '',
      release_state_json TEXT NOT NULL DEFAULT '{}',
      selected_thumb_path TEXT,
      single_image_path TEXT,
      editor_project_id TEXT,
      scheduled_video_id TEXT,
      scheduled_date TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `)
}

export type CompilationCreateInput = {
  channelId: string
  name: string
  status?: CompilationStatus
  visualMode: CompilationVisualMode
  visualPreset?: CompilationVisualPresetId
  showTrackTitles?: boolean
  trackGapSec?: number
  fadeSec?: number
  tracks: ReadonlyArray<Omit<CompilationTrackItem, 'position' | 'startSec'>>
  selectedTitle?: string
  description?: string
  hashtags?: string
  tags?: string
  releaseState?: CompilationReleaseState
  selectedThumbPath?: string | null
  singleImagePath?: string | null
  scheduledDate?: string | null
  notes?: string
}

export type CompilationUpdatePatch = Partial<{
  name: string
  status: CompilationStatus
  visualMode: CompilationVisualMode
  visualPreset: CompilationVisualPresetId
  showTrackTitles: boolean
  trackGapSec: number
  fadeSec: number
  tracks: ReadonlyArray<Omit<CompilationTrackItem, 'position' | 'startSec'>>
  selectedTitle: string
  description: string
  hashtags: string
  tags: string
  releaseState: CompilationReleaseState
  selectedThumbPath: string | null
  singleImagePath: string | null
  editorProjectId: string | null
  scheduledVideoId: string | null
  scheduledDate: string | null
  notes: string
}>

export const compilationRepository = {
  listByChannel(channelId: string): StoredCompilation[] {
    ensureTable()
    const rows = getDb()
      .prepare(`${SELECT_SQL} WHERE mc.channel_id = ? ORDER BY mc.created_at DESC`)
      .all(channelId) as CompilationRow[]
    return rows.map(mapRow)
  },

  get(id: string): StoredCompilation | null {
    ensureTable()
    const row = getDb().prepare(`${SELECT_SQL} WHERE mc.id = ?`).get(id) as CompilationRow | undefined
    return row ? mapRow(row) : null
  },

  create(input: CompilationCreateInput): StoredCompilation {
    ensureTable()
    const id = randomUUID()
    const now = new Date().toISOString()
    const trackGapSec = input.trackGapSec ?? COMPILATION_DEFAULT_TRACK_GAP_SEC
    const fadeSec = input.fadeSec ?? COMPILATION_DEFAULT_FADE_SEC
    const computed = computeCompilationTrackTimestamps(input.tracks, trackGapSec)
    getDb()
      .prepare(
        `INSERT INTO music_compilations (
          id, channel_id, name, status, visual_mode, visual_preset, show_track_titles,
          track_gap_sec, fade_sec, tracks_json, total_duration_sec,
          selected_title, description, hashtags, tags, release_state_json,
          selected_thumb_path, single_image_path, editor_project_id,
          scheduled_video_id, scheduled_date, notes, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.channelId,
        input.name.trim() || 'Coletânea',
        normalizeStatus(input.status),
        normalizeVisualMode(input.visualMode),
        normalizePreset(input.visualPreset),
        input.showTrackTitles === false ? 0 : 1,
        trackGapSec,
        fadeSec,
        JSON.stringify(computed.tracks),
        computed.totalDurationSec,
        input.selectedTitle?.trim() ?? '',
        input.description ?? '',
        input.hashtags ?? '',
        input.tags ?? '',
        JSON.stringify(input.releaseState ?? emptyCompilationReleaseState()),
        input.selectedThumbPath?.trim() || null,
        input.singleImagePath?.trim() || null,
        input.scheduledDate?.trim() || null,
        input.notes ?? '',
        now,
        now,
      )
    persistSoon()
    return this.get(id)!
  },

  update(id: string, patch: CompilationUpdatePatch): StoredCompilation | null {
    ensureTable()
    const current = this.get(id)
    if (!current) return null
    const trackGapSec = patch.trackGapSec !== undefined ? patch.trackGapSec : current.trackGapSec
    const fadeSec = patch.fadeSec !== undefined ? patch.fadeSec : current.fadeSec
    const rawTracks = patch.tracks !== undefined ? patch.tracks : current.tracks
    const computed = computeCompilationTrackTimestamps(rawTracks, trackGapSec)
    const now = new Date().toISOString()

    getDb()
      .prepare(
        `UPDATE music_compilations SET
          name = ?, status = ?, visual_mode = ?, visual_preset = ?, show_track_titles = ?,
          track_gap_sec = ?, fade_sec = ?, tracks_json = ?, total_duration_sec = ?,
          selected_title = ?, description = ?, hashtags = ?, tags = ?, release_state_json = ?,
          selected_thumb_path = ?, single_image_path = ?, editor_project_id = ?,
          scheduled_video_id = ?, scheduled_date = ?, notes = ?, updated_at = ?
        WHERE id = ?`,
      )
      .run(
        patch.name !== undefined ? patch.name.trim() || current.name : current.name,
        patch.status !== undefined ? normalizeStatus(patch.status) : current.status,
        patch.visualMode !== undefined ? normalizeVisualMode(patch.visualMode) : current.visualMode,
        patch.visualPreset !== undefined ? normalizePreset(patch.visualPreset) : current.visualPreset,
        patch.showTrackTitles !== undefined ? (patch.showTrackTitles ? 1 : 0) : current.showTrackTitles ? 1 : 0,
        trackGapSec,
        fadeSec,
        JSON.stringify(computed.tracks),
        computed.totalDurationSec,
        patch.selectedTitle !== undefined ? patch.selectedTitle : current.selectedTitle,
        patch.description !== undefined ? patch.description : current.description,
        patch.hashtags !== undefined ? patch.hashtags : current.hashtags,
        patch.tags !== undefined ? patch.tags : current.tags,
        JSON.stringify(patch.releaseState !== undefined ? patch.releaseState : current.releaseState),
        patch.selectedThumbPath !== undefined ? patch.selectedThumbPath?.trim() || null : current.selectedThumbPath,
        patch.singleImagePath !== undefined ? patch.singleImagePath?.trim() || null : current.singleImagePath,
        patch.editorProjectId !== undefined ? patch.editorProjectId?.trim() || null : current.editorProjectId,
        patch.scheduledVideoId !== undefined ? patch.scheduledVideoId?.trim() || null : current.scheduledVideoId,
        patch.scheduledDate !== undefined ? patch.scheduledDate?.trim() || null : current.scheduledDate,
        patch.notes !== undefined ? patch.notes : current.notes,
        now,
        id,
      )
    persistSoon()
    return this.get(id)
  },

  remove(id: string): boolean {
    ensureTable()
    const current = this.get(id)
    if (!current) return false
    getDb().prepare('DELETE FROM music_compilations WHERE id = ?').run(id)
    persistSoon()
    return true
  },
}
