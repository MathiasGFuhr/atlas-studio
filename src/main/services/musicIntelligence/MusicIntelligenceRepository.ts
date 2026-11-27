import { getDb } from '../../db/database'
import { withSerializedDbMutation } from '../aiStudio/dbMutationSerializer'
import {
  MUSIC_INTELLIGENCE_ANALYSIS_VERSION,
  MUSIC_INTELLIGENCE_SCHEMA_VERSION,
  MusicIntelligenceReportSchema,
  type MusicIntelligenceReport,
} from '../../../shared/musicIntelligence/types'

/**
 * Repositório SQLite + Cache em 5 Camadas do Motor de Inteligência Musical (Seções 26 e 28).
 *
 * Camadas independentes de cache:
 * - `acoustic`: chaveada por `(audioHash, stemMode, analyzerVersion)`
 * - `stems`: chaveada por `(audioHash, stemVersion)`
 * - `alignment`: chaveada por `(audioHash, lyricsHash, captionsHash, alignerVersion)`
 * - `interpretation`: chaveada por `(audioHash, alignmentHash, promptVersion, modelId)`
 * - `segmentation`: chaveada por `(audioHash, interpretationHash, configHash, manualOverridesHash)`
 *
 * Todas as mutações passam pelo `withSerializedDbMutation` (Single-Writer do Atlas).
 */

export type IntelligenceCacheLayer =
  | 'acoustic'
  | 'stems'
  | 'alignment'
  | 'interpretation'
  | 'segmentation'

const MAX_REPORT_HISTORY = 8

function ensureTables() {
  const db = getDb()
  db.exec(`
    CREATE TABLE IF NOT EXISTS music_intelligence_reports (
      track_id TEXT PRIMARY KEY,
      project_id TEXT,
      audio_hash TEXT NOT NULL,
      schema_version INTEGER NOT NULL DEFAULT 1,
      analysis_version TEXT NOT NULL DEFAULT '1.0.0',
      report_json TEXT NOT NULL,
      history_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_music_intel_reports_project
      ON music_intelligence_reports(project_id, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_music_intel_reports_hash
      ON music_intelligence_reports(audio_hash);

    CREATE TABLE IF NOT EXISTS music_intelligence_cache (
      layer TEXT NOT NULL,
      cache_key TEXT NOT NULL,
      audio_hash TEXT NOT NULL,
      analyzer_version TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (layer, cache_key)
    );
    CREATE INDEX IF NOT EXISTS idx_music_intel_cache_hash
      ON music_intelligence_cache(audio_hash, layer);
  `)
}

export const musicIntelligenceRepository = {
  getReport(trackId: string): MusicIntelligenceReport | null {
    ensureTables()
    const row = getDb()
      .prepare('SELECT report_json FROM music_intelligence_reports WHERE track_id = ?')
      .get(trackId) as { report_json: string } | undefined
    if (!row?.report_json) return null
    try {
      const parsed = MusicIntelligenceReportSchema.safeParse(JSON.parse(row.report_json))
      return parsed.success ? parsed.data : null
    } catch {
      return null
    }
  },

  getReportHistory(trackId: string): MusicIntelligenceReport[] {
    ensureTables()
    const row = getDb()
      .prepare('SELECT history_json FROM music_intelligence_reports WHERE track_id = ?')
      .get(trackId) as { history_json: string } | undefined
    if (!row?.history_json) return []
    try {
      const arr = JSON.parse(row.history_json) as unknown
      if (!Array.isArray(arr)) return []
      return arr
        .map((item) => MusicIntelligenceReportSchema.safeParse(item))
        .filter((r): r is { success: true; data: MusicIntelligenceReport } => r.success)
        .map((r) => r.data)
    } catch {
      return []
    }
  },

  async saveReport(
    report: MusicIntelligenceReport,
    opts?: { pushToHistory?: boolean },
  ): Promise<MusicIntelligenceReport> {
    const validated = MusicIntelligenceReportSchema.parse(report)
    return withSerializedDbMutation(() => {
      ensureTables()
      const existing = this.getReport(validated.trackId)
      const history = this.getReportHistory(validated.trackId)
      const nextHistory =
        opts?.pushToHistory !== false && existing && existing.reportId !== validated.reportId
          ? [existing, ...history].slice(0, MAX_REPORT_HISTORY)
          : history

      const now = new Date().toISOString()
      getDb()
        .prepare(
          `INSERT INTO music_intelligence_reports
            (track_id, project_id, audio_hash, schema_version, analysis_version, report_json, history_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(track_id) DO UPDATE SET
             project_id = excluded.project_id,
             audio_hash = excluded.audio_hash,
             schema_version = excluded.schema_version,
             analysis_version = excluded.analysis_version,
             report_json = excluded.report_json,
             history_json = excluded.history_json,
             updated_at = excluded.updated_at`,
        )
        .run(
          validated.trackId,
          validated.projectId ?? null,
          validated.audioHash,
          MUSIC_INTELLIGENCE_SCHEMA_VERSION,
          MUSIC_INTELLIGENCE_ANALYSIS_VERSION,
          JSON.stringify(validated),
          JSON.stringify(nextHistory),
          validated.createdAt || now,
          now,
        )
      return validated
    })
  },

  async restorePreviousReport(trackId: string): Promise<MusicIntelligenceReport | null> {
    return withSerializedDbMutation(() => {
      ensureTables()
      const current = this.getReport(trackId)
      const history = this.getReportHistory(trackId)
      if (history.length === 0) return null
      const [previous, ...rest] = history
      if (!previous) return null
      const updatedHistory = current ? [...rest, current].slice(0, MAX_REPORT_HISTORY) : rest
      const restored: MusicIntelligenceReport = {
        ...previous,
        updatedAt: new Date().toISOString(),
      }
      getDb()
        .prepare(
          `UPDATE music_intelligence_reports
             SET report_json = ?, history_json = ?, updated_at = ?
           WHERE track_id = ?`,
        )
        .run(JSON.stringify(restored), JSON.stringify(updatedHistory), restored.updatedAt, trackId)
      return restored
    })
  },

  getCache<T>(layer: IntelligenceCacheLayer, cacheKey: string): T | null {
    ensureTables()
    const row = getDb()
      .prepare('SELECT payload_json FROM music_intelligence_cache WHERE layer = ? AND cache_key = ?')
      .get(layer, cacheKey) as { payload_json: string } | undefined
    if (!row?.payload_json) return null
    try {
      return JSON.parse(row.payload_json) as T
    } catch {
      return null
    }
  },

  async setCache(
    layer: IntelligenceCacheLayer,
    cacheKey: string,
    audioHash: string,
    analyzerVersion: string,
    payload: unknown,
  ): Promise<void> {
    await withSerializedDbMutation(() => {
      ensureTables()
      getDb()
        .prepare(
          `INSERT INTO music_intelligence_cache (layer, cache_key, audio_hash, analyzer_version, payload_json, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(layer, cache_key) DO UPDATE SET
             audio_hash = excluded.audio_hash,
             analyzer_version = excluded.analyzer_version,
             payload_json = excluded.payload_json,
             updated_at = excluded.updated_at`,
        )
        .run(layer, cacheKey, audioHash, analyzerVersion, JSON.stringify(payload), new Date().toISOString())
    })
  },

  async invalidateLayers(audioHash: string, layers: IntelligenceCacheLayer[]): Promise<void> {
    if (layers.length === 0) return
    await withSerializedDbMutation(() => {
      ensureTables()
      const stmt = getDb().prepare('DELETE FROM music_intelligence_cache WHERE audio_hash = ? AND layer = ?')
      for (const layer of layers) {
        stmt.run(audioHash, layer)
      }
    })
  },
}
