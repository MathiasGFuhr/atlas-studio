import { randomUUID } from 'node:crypto'
import type { AppDatabase } from './database'
import { backupSqliteFile, isBackupSettingEnabled } from './backup'
import { shortsProjectNameFromFileName } from '../../shared/shortsProject'
import { normalizeShortsClip, type ShortsClip, type ShortsJobStatus, type TranscriptCue, type VideoProbeInfo } from '../../shared/shorts'
import {
  mergeSameSourceSnapshots,
  planShortsProjectConsolidation,
  type ShortsProjectSnapshot,
} from '../../shared/shortsProjectIdentity'
import {
  languageFieldsFromResolution,
  resolveContentLanguage,
} from '../../shared/shortsLanguage'
import {
  findUnequivocalMusicProject,
  resolveMusicProjectName,
  type MusicProjectMatchCandidate,
} from '../../shared/musicVideoProject'

type SchemaStepResult = {
  historyCreated: number
  musicCreated: number
  musicVideosLinked?: number
  musicProjectsFromVideos?: number
  shortsDuplicatesFound?: number
  shortsDuplicatesRemoved?: number
}

type SchemaStep = {
  version: number
  name: string
  /** Só copiar o .db quando o passo muda estrutura de forma relevante. */
  backup: boolean
  up: (database: AppDatabase) => SchemaStepResult
}

/**
 * Passos incrementais. Nunca recriar o banco só porque a versão do app mudou.
 * Passos já aplicados (schema_migrations) não rodam de novo.
 */
const SCHEMA_STEPS: SchemaStep[] = [
  {
    version: 1,
    name: 'incremental-base',
    backup: false,
    up: applyIncrementalBase,
  },
  {
    version: 2,
    name: 'channel-video-pipeline-status',
    backup: false,
    up: applyChannelVideoPipelineStatus,
  },
  {
    version: 3,
    name: 'channel-video-project-folder',
    backup: false,
    up: applyChannelVideoProjectFolder,
  },
  {
    version: 4,
    name: 'shorts-studio-jobs',
    backup: false,
    up: applyShortsJobs,
  },
  {
    version: 5,
    name: 'shorts-custom-duration',
    backup: false,
    up: applyShortsCustomDuration,
  },
  {
    version: 6,
    name: 'chat-agent-model-overrides',
    backup: false,
    up: applyChatAgentModelOverrides,
  },
  {
    version: 7,
    name: 'shorts-project-name',
    backup: false,
    up: applyShortsProjectName,
  },
  {
    version: 8,
    name: 'music-video-project-link',
    backup: false,
    up: applyMusicVideoProjectLink,
  },
  {
    version: 9,
    name: 'shorts-content-language',
    backup: false,
    up: applyShortsContentLanguage,
  },
  {
    version: 10,
    name: 'shorts-project-source-dedup',
    backup: true,
    up: applyShortsProjectDedup,
  },
  {
    version: 11,
    name: 'shorts-audiovisual-analysis-mode',
    backup: false,
    up: applyShortsAnalysisMode,
  },
  {
    version: 12,
    name: 'shorts-vertical-framing',
    backup: false,
    up: applyShortsVerticalFraming,
  },
  {
    version: 13,
    name: 'quick-prompt-tabs',
    backup: false,
    up: applyQuickPromptTabs,
  },
  {
    version: 14,
    name: 'channel-folder',
    backup: false,
    up: applyChannelFolder,
  },
  {
    version: 15,
    name: 'quick-prompt-public',
    backup: false,
    up: applyQuickPromptPublic,
  },
  {
    version: 16,
    name: 'shorts-logo-watermark',
    backup: false,
    up: applyShortsLogoWatermark,
  },
  {
    version: 17,
    name: 'lipsync-refs',
    backup: false,
    up: applyLipSyncRefs,
  },
  {
    version: 18,
    name: 'lipsync-refs-project',
    backup: false,
    up: applyLipSyncRefsProject,
  },
  {
    version: 19,
    name: 'lipsync-refs-status',
    backup: false,
    up: applyLipSyncRefsStatus,
  },
  {
    version: 20,
    name: 'lipsync-refs-subject',
    backup: false,
    up: applyLipSyncRefsSubject,
  },
  {
    version: 21,
    name: 'lipsync-refs-lyrics',
    backup: false,
    up: applyLipSyncRefsLyrics,
  },
  {
    version: 22,
    name: 'lipsync-refs-audio',
    backup: false,
    up: applyLipSyncRefsAudio,
  },
  {
    version: 23,
    name: 'comfy-queue',
    backup: false,
    up: applyComfyQueue,
  },
  {
    version: 24,
    name: 'projects-song-lyrics',
    backup: false,
    up: applyProjectsSongLyrics,
  },
  { version: 25, name: 'retired-module-25', backup: false, up: noopSchemaStep },
  { version: 26, name: 'retired-module-26', backup: false, up: noopSchemaStep },
  { version: 27, name: 'retired-module-27', backup: false, up: noopSchemaStep },
  { version: 28, name: 'remove-retired-image-integration', backup: false, up: noopSchemaStep },
  { version: 29, name: 'atlas-flow-projects', backup: false, up: noopSchemaStep },
  { version: 30, name: 'atlas-flow-project-refs', backup: false, up: noopSchemaStep },
  { version: 31, name: 'atlas-flow-download-folder', backup: false, up: noopSchemaStep },
  { version: 32, name: 'atlas-flow-ref-synced', backup: false, up: noopSchemaStep },
  { version: 33, name: 'atlas-flow-project-prompts', backup: false, up: noopSchemaStep },
  { version: 34, name: 'atlas-flow-prompt-send', backup: false, up: noopSchemaStep },
  { version: 35, name: 'atlas-flow-image-settings', backup: false, up: noopSchemaStep },
  { version: 36, name: 'remove-atlas-flow', backup: false, up: noopSchemaStep },
  {
    version: 37,
    name: 'music-track-captions',
    backup: false,
    up: applyMusicTrackCaptions,
  },
  { version: 38, name: 'google-flow-projects', backup: false, up: noopSchemaStep },
  { version: 39, name: 'google-flow-references', backup: false, up: noopSchemaStep },
  { version: 40, name: 'google-flow-project-prompt', backup: false, up: noopSchemaStep },
  { version: 41, name: 'google-flow-image-settings', backup: false, up: noopSchemaStep },
  { version: 42, name: 'google-flow-refs-sync-and-cards', backup: false, up: noopSchemaStep },
  {
    version: 43,
    name: 'video-editor-projects',
    backup: false,
    up: applyVideoEditorProjects,
  },
  {
    version: 44,
    name: 'editor-music-link',
    backup: false,
    up: applyEditorMusicLink,
  },
  {
    version: 45,
    name: 'editor-channel-link',
    backup: false,
    up: applyEditorChannelLink,
  },
  { version: 46, name: 'atlas-flow-v1-schema', backup: false, up: noopSchemaStep },
  { version: 47, name: 'flow-result-approved-at', backup: false, up: noopSchemaStep },
  {
    version: 48,
    name: 'project-workspace',
    backup: false,
    up: applyProjectWorkspace,
  },
  { version: 49, name: 'flow-reference-role', backup: false, up: noopSchemaStep },
  { version: 50, name: 'flow-hidden-outputs', backup: false, up: noopSchemaStep },
  { version: 51, name: 'flow-result-lipsync-sent-at', backup: false, up: noopSchemaStep },
  {
    version: 52,
    name: 'flow-lipsync-studio',
    backup: false,
    up: applyFlowLipSyncStudio,
  },
  {
    version: 53,
    name: 'flow-video-studio',
    backup: false,
    up: applyFlowVideoStudio,
  },
  {
    version: 54,
    name: 'flowpilot-real-integration',
    backup: true,
    up: applyFlowPilotIntegration,
  },
  {
    version: 55,
    name: 'flow-redesign-status-and-trash',
    backup: true,
    up: applyFlowRedesignStatusAndTrash,
  },
  {
    version: 56,
    name: 'flow-perf-indexes',
    backup: true,
    up: applyFlowPerfIndexes,
  },
  {
    version: 57,
    name: 'flow-internal-app-settings',
    backup: false,
    up: applyFlowInternalAppSettings,
  },
  {
    version: 58,
    name: 'ai-studio-foundation',
    backup: true,
    up: applyAiStudioFoundation,
  },
  {
    version: 59,
    name: 'ai-studio-personal-intelligence-and-budget-ledger',
    backup: true,
    up: applyAiStudioPersonalIntelligenceAndBudgetLedger,
  },
  {
    version: 60,
    name: 'ai-studio-visual-dependency-and-poc4a-gates',
    backup: true,
    up: applyAiStudioVisualDependencyAndPoc4aGates,
  },
  {
    version: 61,
    name: 'ai-studio-persistent-async-jobs',
    backup: true,
    up: applyAiStudioPersistentAsyncJobs,
  },
  {
    version: 62,
    name: 'ai-studio-approval-revocation',
    backup: true,
    up: applyAiStudioApprovalRevocation,
  },
  {
    version: 63,
    name: 'music-intelligence-engine',
    backup: true,
    up: applyMusicIntelligenceEngine,
  },
  {
    version: 64,
    name: 'ai-studio-production-orchestrator-and-caps',
    backup: true,
    up: applyAiStudioProductionOrchestratorAndCaps,
  },
  {
    version: 65,
    name: 'ai-studio-permanent-artist-identity',
    backup: true,
    up: applyAiStudioPermanentArtistIdentity,
  },
  {
    version: 66,
    name: 'ai-studio-reference-batches',
    backup: true,
    up: applyAiStudioReferenceBatches,
  },
  {
    version: 67,
    name: 'ai-studio-scene-frame-batches',
    backup: true,
    up: applyAiStudioSceneFrameBatches,
  },
  {
    version: 68,
    name: 'ai-studio-runpod-temp-pods',
    backup: true,
    up: applyAiStudioRunpodTempPods,
  },
  {
    version: 69,
    name: 'ai-studio-production-queues-and-flow-bindings',
    backup: true,
    up: applyAiStudioProductionQueuesAndFlowBindings,
  },
  {
    version: 70,
    name: 'ai-studio-scene-distribution-and-production-config',
    backup: true,
    up: applyAiStudioSceneDistributionAndProductionConfig,
  },
  {
    version: 71,
    name: 'editor-ai-original-snapshot-and-manual-edits',
    backup: true,
    up: applyEditorAiOriginalSnapshotAndManualEdits,
  },
  {
    version: 72,
    name: 'runpod-gpu-metrics-and-validation',
    backup: true,
    up: applyRunpodGpuMetricsAndValidation,
  },
  {
    version: 73,
    name: 'ai-studio-comfy-scene-batches',
    backup: true,
    up: applyAiStudioComfySceneBatches,
  },
  {
    version: 74,
    name: 'ai-studio-runpod-production-bindings',
    backup: true,
    up: applyAiStudioRunpodProductionBindings,
  },
  {
    version: 75,
    name: 'ai-studio-storyboard-phase-state',
    backup: true,
    up: applyAiStudioStoryboardPhaseState,
  },
  {
    version: 76,
    name: 'shorts-calendar-publications',
    backup: true,
    up: applyShortsCalendarPublications,
  },
  {
    version: 77,
    name: 'flow-reference-consent-provenance',
    backup: true,
    up: applyFlowReferenceConsentProvenance,
  },
  {
    version: 78,
    name: 'channel-language',
    backup: true,
    up: applyChannelLanguage,
  },
  {
    version: 79,
    name: 'ai-model-usage',
    backup: true,
    up: applyAiModelUsage,
  },
  {
    version: 80,
    name: 'music-inbox',
    backup: true,
    up: applyMusicInbox,
  },
  {
    version: 81,
    name: 'music-compilations',
    backup: true,
    up: applyMusicCompilations,
  },
]

/** Versão lógica do schema: sempre o último passo de SCHEMA_STEPS. */
export const CURRENT_SCHEMA_VERSION = SCHEMA_STEPS[SCHEMA_STEPS.length - 1].version

/**
 * Migrações incrementais do schema. Sempre aditivas: nenhuma tabela,
 * coluna ou linha existente é removida.
 */
export function migrateSchema(
  database: AppDatabase,
  options: { dbFilePath?: string } = {},
): {
  historyCreated: number
  musicCreated: number
  musicVideosLinked: number
  musicProjectsFromVideos: number
  shortsDuplicatesFound: number
  shortsDuplicatesRemoved: number
  schemaVersion: number
  backedUp: boolean
} {
  ensureMigrationsTable(database)
  const from = getAppliedSchemaVersion(database)
  let historyCreated = 0
  let musicCreated = 0
  let musicVideosLinked = 0
  let musicProjectsFromVideos = 0
  let shortsDuplicatesFound = 0
  let shortsDuplicatesRemoved = 0
  let backedUp = false

  const pendingSteps = SCHEMA_STEPS.filter((step) => step.version > from)
  if (pendingSteps.length > 0 && options.dbFilePath && pendingSteps.some((step) => step.backup)) {
    const targetVersion = pendingSteps[pendingSteps.length - 1]!.version
    const copied = backupSqliteFile({
      dbFilePath: options.dbFilePath,
      enabled: readBackupEnabled(database),
      reason: `schema-${from}-to-${targetVersion}`,
    })
    if (copied) backedUp = true
  }

  for (const step of pendingSteps) {
    let inTx = false
    try {
      database.exec('BEGIN TRANSACTION')
      inTx = true
    } catch {
      inTx = false
    }
    try {
      const created = step.up(database)
      historyCreated += created.historyCreated
      musicCreated += created.musicCreated
      musicVideosLinked += created.musicVideosLinked ?? 0
      musicProjectsFromVideos += created.musicProjectsFromVideos ?? 0
      shortsDuplicatesFound += created.shortsDuplicatesFound ?? 0
      shortsDuplicatesRemoved += created.shortsDuplicatesRemoved ?? 0
      recordSchemaVersion(database, step.version, step.name)
      if (inTx) {
        database.exec('COMMIT')
        inTx = false
      }
    } catch (err) {
      if (inTx) {
        try {
          database.exec('ROLLBACK')
        } catch {
          /* ignore rollback error */
        }
      }
      throw err
    }
  }

  return {
    historyCreated,
    musicCreated,
    musicVideosLinked,
    musicProjectsFromVideos,
    shortsDuplicatesFound,
    shortsDuplicatesRemoved,
    schemaVersion: getAppliedSchemaVersion(database),
    backedUp,
  }
}

export function getAppliedSchemaVersion(database: AppDatabase): number {
  ensureMigrationsTable(database)
  const row = database.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as
    | { v: number | null }
    | undefined
  return Number(row?.v ?? 0)
}

function ensureMigrationsTable(database: AppDatabase) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `)
}

function recordSchemaVersion(database: AppDatabase, version: number, name: string) {
  database
    .prepare(
      'INSERT OR REPLACE INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)',
    )
    .run(version, name, new Date().toISOString())
}

function readBackupEnabled(database: AppDatabase): boolean {
  const row = database.prepare('SELECT value FROM settings WHERE key = ?').get('backupEnabled') as
    | { value: string }
    | undefined
  if (!row) return true
  try {
    return isBackupSettingEnabled(JSON.parse(row.value))
  } catch {
    return isBackupSettingEnabled(row.value)
  }
}

function applyShortsAnalysisMode(database: AppDatabase): SchemaStepResult {
  ensureColumn(database, 'shorts_jobs', 'analysis_mode', 'TEXT')
  return { historyCreated: 0, musicCreated: 0 }
}

function applyShortsVerticalFraming(database: AppDatabase): SchemaStepResult {
  ensureColumn(database, 'shorts_jobs', 'framing_track_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(database, 'shorts_jobs', 'framing_settings_json', "TEXT NOT NULL DEFAULT '{}'")
  return { historyCreated: 0, musicCreated: 0 }
}

function applyShortsLogoWatermark(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'shorts_jobs')) return { historyCreated: 0, musicCreated: 0 }
  ensureColumn(database, 'shorts_jobs', 'logo_settings_json', "TEXT NOT NULL DEFAULT '{}'")
  return { historyCreated: 0, musicCreated: 0 }
}

function applyLipSyncRefs(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS lipsync_refs (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL DEFAULT '',
      prompt TEXT NOT NULL DEFAULT '',
      image_path TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
  database.exec(
    'CREATE INDEX IF NOT EXISTS idx_lipsync_refs_sort ON lipsync_refs(sort_order, created_at DESC)',
  )
  return { historyCreated: 0, musicCreated: 0 }
}

function applyLipSyncRefsProject(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'lipsync_refs')) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'lipsync_refs', 'project_id', 'TEXT')
  database.exec('CREATE INDEX IF NOT EXISTS idx_lipsync_refs_project ON lipsync_refs(project_id)')
  return { historyCreated: 0, musicCreated: 0 }
}

function applyLipSyncRefsSubject(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'lipsync_refs')) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'lipsync_refs', 'subject', "TEXT NOT NULL DEFAULT 'singer'")
  database.exec(
    `UPDATE lipsync_refs
     SET subject = 'singer'
     WHERE subject IS NULL OR TRIM(subject) = '' OR subject NOT IN ('singer', 'band')`,
  )
  database.exec('CREATE INDEX IF NOT EXISTS idx_lipsync_refs_subject ON lipsync_refs(subject)')
  return { historyCreated: 0, musicCreated: 0 }
}

function applyLipSyncRefsLyrics(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'lipsync_refs')) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'lipsync_refs', 'lyrics', "TEXT NOT NULL DEFAULT ''")
  return { historyCreated: 0, musicCreated: 0 }
}

function applyLipSyncRefsAudio(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'lipsync_refs')) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'lipsync_refs', 'audio_path', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(database, 'lipsync_refs', 'audio_duration', 'REAL')
  return { historyCreated: 0, musicCreated: 0 }
}

function applyComfyQueue(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS comfy_batches (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      output_dir TEXT NOT NULL,
      status TEXT NOT NULL,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
  database.exec(`
    CREATE TABLE IF NOT EXISTS comfy_jobs (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      ref_id TEXT NOT NULL,
      scene_number INTEGER NOT NULL,
      image_path TEXT NOT NULL,
      audio_path TEXT NOT NULL,
      prompt TEXT NOT NULL DEFAULT '',
      duration INTEGER NOT NULL,
      seed INTEGER NOT NULL,
      status TEXT NOT NULL,
      prompt_id TEXT,
      output_json TEXT,
      output_path TEXT,
      error TEXT,
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
  database.exec('CREATE INDEX IF NOT EXISTS idx_comfy_batches_created ON comfy_batches(created_at)')
  database.exec('CREATE INDEX IF NOT EXISTS idx_comfy_jobs_batch ON comfy_jobs(batch_id, scene_number)')
  return { historyCreated: 0, musicCreated: 0 }
}

function noopSchemaStep(): SchemaStepResult {
  return { historyCreated: 0, musicCreated: 0 }
}

function applyMusicTrackCaptions(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'music_tracks')) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'music_tracks', 'captions_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(database, 'music_tracks', 'captions_language', 'TEXT')
  return { historyCreated: 0, musicCreated: 0 }
}

function applyEditorMusicLink(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'editor_projects')) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'editor_projects', 'music_project_id', 'TEXT')
  ensureColumn(database, 'editor_projects', 'music_track_id', 'TEXT')
  database.exec(
    'CREATE INDEX IF NOT EXISTS idx_editor_projects_music ON editor_projects(music_project_id)',
  )
  return { historyCreated: 0, musicCreated: 0 }
}

function applyEditorChannelLink(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'editor_projects')) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'editor_projects', 'channel_id', 'TEXT')
  database.exec(
    'CREATE INDEX IF NOT EXISTS idx_editor_projects_channel ON editor_projects(channel_id)',
  )
  // Projetos já ligados a música herdam o cantor do projeto de música.
  try {
    database.exec(`
      UPDATE editor_projects
      SET channel_id = (
        SELECT p.channel_id FROM projects p WHERE p.id = editor_projects.music_project_id
      )
      WHERE (channel_id IS NULL OR TRIM(channel_id) = '')
        AND music_project_id IS NOT NULL
        AND TRIM(music_project_id) != ''
    `)
  } catch {
    /* projetos/channels podem não existir neste banco de teste */
  }
  return { historyCreated: 0, musicCreated: 0 }
}

function applyVideoEditorProjects(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS editor_projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      timeline_json TEXT NOT NULL DEFAULT '{}',
      last_export_path TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
  database.exec(`
    CREATE TABLE IF NOT EXISTS editor_assets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      origin TEXT NOT NULL DEFAULT 'file',
      name TEXT NOT NULL,
      source_path TEXT NOT NULL,
      duration REAL NOT NULL DEFAULT 0,
      width INTEGER NOT NULL DEFAULT 0,
      height INTEGER NOT NULL DEFAULT 0,
      fps REAL NOT NULL DEFAULT 0,
      has_audio INTEGER NOT NULL DEFAULT 0,
      proxy_status TEXT NOT NULL DEFAULT 'none',
      proxy_path TEXT,
      thumbs_path TEXT,
      thumbs_count INTEGER NOT NULL DEFAULT 0,
      thumbs_tile_width INTEGER NOT NULL DEFAULT 0,
      waveform_path TEXT,
      created_at TEXT NOT NULL
    )
  `)
  database.exec(
    'CREATE INDEX IF NOT EXISTS idx_editor_assets_project ON editor_assets(project_id, created_at)',
  )
  return { historyCreated: 0, musicCreated: 0 }
}

function applyProjectsSongLyrics(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'projects')) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'projects', 'song_lyrics', "TEXT NOT NULL DEFAULT ''")
  return { historyCreated: 0, musicCreated: 0 }
}

function applyLipSyncRefsStatus(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'lipsync_refs')) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'lipsync_refs', 'status', "TEXT NOT NULL DEFAULT 'active'")
  database.exec(
    `UPDATE lipsync_refs SET status = 'active' WHERE status IS NULL OR TRIM(status) = ''`,
  )
  database.exec('CREATE INDEX IF NOT EXISTS idx_lipsync_refs_status ON lipsync_refs(status)')
  return { historyCreated: 0, musicCreated: 0 }
}

function applyQuickPromptTabs(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS quick_prompt_tabs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
  database.exec(
    'CREATE INDEX IF NOT EXISTS idx_quick_prompt_tabs_sort ON quick_prompt_tabs(sort_order, name)',
  )

  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'quick_prompts')) {
    return { historyCreated: 0, musicCreated: 0 }
  }

  ensureColumn(database, 'quick_prompts', 'tab_id', 'TEXT')
  database.exec('CREATE INDEX IF NOT EXISTS idx_quick_prompts_tab ON quick_prompts(tab_id)')
  backfillQuickPromptTabs(database)
  return { historyCreated: 0, musicCreated: 0 }
}

/** Categorias já usadas viram sub-abas; 'custom' continua sem aba. */
function backfillQuickPromptTabs(database: AppDatabase) {
  const rows = database
    .prepare(
      `SELECT id, category, tab_id FROM quick_prompts
       WHERE tab_id IS NULL OR TRIM(tab_id) = ''`,
    )
    .all() as Array<{ id: string; category: string; tab_id: string | null }>

  const insertTab = database.prepare(
    `INSERT INTO quick_prompt_tabs (id, name, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  )
  const assign = database.prepare('UPDATE quick_prompts SET tab_id = ? WHERE id = ?')
  const existing = database.prepare('SELECT id, name FROM quick_prompt_tabs').all() as Array<{
    id: string
    name: string
  }>
  const byName = new Map(existing.map((tab) => [tab.name.trim().toLowerCase(), tab.id]))
  let sortOrder = existing.length
  const now = new Date().toISOString()

  for (const row of rows) {
    const name = String(row.category ?? '').trim()
    if (!name || name.toLowerCase() === 'custom') continue
    const key = name.toLowerCase()
    let tabId = byName.get(key)
    if (!tabId) {
      tabId = randomUUID()
      insertTab.run(tabId, name, sortOrder, now, now)
      byName.set(key, tabId)
      sortOrder += 1
    }
    assign.run(tabId, row.id)
  }
}

function applyChannelVideoPipelineStatus(database: AppDatabase): {
  historyCreated: number
  musicCreated: number
} {
  database.exec(`
    UPDATE channel_videos SET status = 'colocando' WHERE status = 'planejado';
    UPDATE channel_videos SET status = 'editando' WHERE status = 'gravado';
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

function applyChannelVideoProjectFolder(database: AppDatabase): {
  historyCreated: number
  musicCreated: number
} {
  ensureColumn(database, 'channel_videos', 'project_folder_path', 'TEXT')
  return { historyCreated: 0, musicCreated: 0 }
}

function applyChannelFolder(database: AppDatabase): SchemaStepResult {
  const channels = database
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'channels'`)
    .get() as { name: string } | undefined
  if (channels) ensureColumn(database, 'channels', 'folder_path', 'TEXT')
  return { historyCreated: 0, musicCreated: 0 }
}

function applyQuickPromptPublic(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (tables.some((item) => item.name === 'quick_prompts')) {
    ensureColumn(database, 'quick_prompts', 'is_public', 'INTEGER NOT NULL DEFAULT 0')
  }
  return { historyCreated: 0, musicCreated: 0 }
}

function applyShortsJobs(database: AppDatabase): {
  historyCreated: number
  musicCreated: number
} {
  database.exec(`
    CREATE TABLE IF NOT EXISTS shorts_jobs (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      source_path TEXT NOT NULL,
      source_name TEXT NOT NULL,
      profile TEXT NOT NULL DEFAULT 'history',
      clip_count INTEGER NOT NULL DEFAULT 5,
      duration_preset TEXT NOT NULL DEFAULT '20-45',
      aspect_mode TEXT NOT NULL DEFAULT 'center_9_16',
      captions_enabled INTEGER NOT NULL DEFAULT 1,
      probe_json TEXT,
      clips_json TEXT NOT NULL DEFAULT '[]',
      transcript_json TEXT NOT NULL DEFAULT '[]',
      transcript_source TEXT NOT NULL DEFAULT 'none',
      analysis_notes TEXT,
      error_message TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
  database.exec('CREATE INDEX IF NOT EXISTS idx_shorts_jobs_updated ON shorts_jobs(updated_at DESC)')
  database.exec('CREATE INDEX IF NOT EXISTS idx_shorts_jobs_project ON shorts_jobs(project_id)')
  return { historyCreated: 0, musicCreated: 0 }
}

function applyShortsCustomDuration(database: AppDatabase): {
  historyCreated: number
  musicCreated: number
} {
  ensureColumn(database, 'shorts_jobs', 'requested_duration', 'REAL NOT NULL DEFAULT 30')
  ensureColumn(database, 'shorts_jobs', 'duration_mode', "TEXT NOT NULL DEFAULT 'approximate'")
  database.exec(`
    UPDATE shorts_jobs SET requested_duration = 30
    WHERE duration_preset IN ('15-30', '20-45') AND (requested_duration IS NULL OR requested_duration <= 0 OR requested_duration = 30);
    UPDATE shorts_jobs SET requested_duration = 45
    WHERE duration_preset = '30-60';
    UPDATE shorts_jobs SET duration_mode = 'approximate'
    WHERE duration_mode IS NULL OR duration_mode = '';
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

function applyChatAgentModelOverrides(database: AppDatabase): {
  historyCreated: number
  musicCreated: number
} {
  ensureChatTables(database)
  ensureColumn(database, 'chat_conversations', 'model_override', 'TEXT')
  ensureColumn(database, 'chat_conversations', 'effort_override', 'TEXT')
  return { historyCreated: 0, musicCreated: 0 }
}

function applyShortsProjectName(database: AppDatabase): {
  historyCreated: number
  musicCreated: number
} {
  ensureColumn(database, 'shorts_jobs', 'name', "TEXT NOT NULL DEFAULT ''")
  const rows = database.prepare('SELECT id, source_name, name FROM shorts_jobs').all() as Array<{
    id: string
    source_name: string
    name: string
  }>
  const update = database.prepare('UPDATE shorts_jobs SET name = ? WHERE id = ?')
  for (const row of rows) {
    const current = String(row.name ?? '').trim()
    if (current) continue
    update.run(shortsProjectNameFromFileName(row.source_name), row.id)
  }
  return { historyCreated: 0, musicCreated: 0 }
}

function applyShortsContentLanguage(database: AppDatabase): SchemaStepResult {
  ensureColumn(database, 'shorts_jobs', 'content_language', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(database, 'shorts_jobs', 'language_source', "TEXT NOT NULL DEFAULT 'fallback'")
  ensureColumn(database, 'shorts_jobs', 'language_confidence', 'REAL NOT NULL DEFAULT 0')
  ensureColumn(database, 'shorts_jobs', 'language_override', 'TEXT')
  ensureColumn(database, 'shorts_jobs', 'detected_language', 'TEXT')
  ensureColumn(database, 'shorts_jobs', 'transcript_language', 'TEXT')
  backfillShortsContentLanguage(database)
  return { historyCreated: 0, musicCreated: 0 }
}

function backfillShortsContentLanguage(database: AppDatabase) {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  const names = new Set(tables.map((item) => item.name))
  if (!names.has('shorts_jobs')) return

  const hasProjects = names.has('projects')
  const hasChannels = names.has('channels')
  const hasNiches = names.has('niches')
  const hasScripts = names.has('scripts')

  const rows = database
    .prepare(
      `SELECT
        j.id,
        j.source_name,
        j.name,
        j.transcript_json,
        j.project_id,
        j.content_language,
        j.language_override,
        j.transcript_language
        ${hasChannels && hasProjects ? ', c.description AS channel_description' : ''}
        ${hasNiches && hasChannels && hasProjects ? ', n.default_language AS niche_language' : ''}
       FROM shorts_jobs j
       ${hasProjects ? 'LEFT JOIN projects p ON p.id = j.project_id' : ''}
       ${hasChannels && hasProjects ? 'LEFT JOIN channels c ON c.id = p.channel_id' : ''}
       ${hasNiches && hasChannels && hasProjects ? 'LEFT JOIN niches n ON n.id = c.niche_id' : ''}`,
    )
    .all() as Array<{
    id: string
    source_name: string
    name: string | null
    transcript_json: string | null
    project_id: string | null
    content_language: string | null
    language_override: string | null
    transcript_language: string | null
    channel_description?: string | null
    niche_language?: string | null
  }>

  const scriptStmt = hasScripts
    ? database.prepare(
        `SELECT language FROM scripts
         WHERE project_id = ? AND language IS NOT NULL AND TRIM(language) != ''
         LIMIT 1`,
      )
    : null
  const update = database.prepare(
    `UPDATE shorts_jobs SET
      content_language = ?,
      language_source = ?,
      language_confidence = ?,
      detected_language = ?,
      transcript_language = ?
     WHERE id = ?`,
  )

  for (const row of rows) {
    if (String(row.content_language ?? '').trim()) continue
    let transcriptText = ''
    try {
      const parsed = JSON.parse(String(row.transcript_json || '[]')) as unknown
      if (Array.isArray(parsed)) {
        transcriptText = parsed
          .map((item) => {
            if (!item || typeof item !== 'object') return ''
            return String((item as { text?: unknown }).text ?? '').trim()
          })
          .filter(Boolean)
          .join(' ')
      }
    } catch {
      transcriptText = ''
    }
    const script =
      row.project_id && scriptStmt ? (scriptStmt.get(row.project_id) as { language?: string } | undefined) : null
    const resolved = resolveContentLanguage({
      languageOverride: row.language_override,
      transcriptLanguage: row.transcript_language,
      transcriptText,
      channelLanguage: row.channel_description ?? null,
      projectLanguage: script?.language ?? null,
      nicheLanguage: row.niche_language ?? null,
      filename: row.source_name,
      title: row.name ?? '',
    })
    const fields = languageFieldsFromResolution(resolved, {
      languageOverride: row.language_override,
      transcriptLanguage: row.transcript_language,
    })
    update.run(
      fields.contentLanguage,
      fields.languageSource,
      fields.languageConfidence,
      fields.detectedLanguage,
      fields.transcriptLanguage,
      row.id,
    )
  }
}

function parseMigrationJson<T>(value: string | null, fallback: T): T {
  if (!value) return fallback
  try {
    return JSON.parse(value) as T
  } catch {
    return fallback
  }
}

function mapShortsSnapshot(row: {
  id: string
  project_id: string | null
  name: string | null
  source_path: string
  source_name: string
  profile: string
  status: string
  created_at: string
  updated_at: string
  probe_json: string | null
  clips_json: string | null
  transcript_json: string | null
  transcript_source: string | null
  analysis_notes: string | null
}): ShortsProjectSnapshot {
  return {
    id: row.id,
    projectId: row.project_id,
    name: String(row.name ?? '').trim() || shortsProjectNameFromFileName(row.source_name),
    sourcePath: row.source_path,
    sourceName: row.source_name,
    profile: 'music',
    status: (row.status as ShortsJobStatus) || 'draft',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    probe: parseMigrationJson<VideoProbeInfo | null>(row.probe_json, null),
    clips: parseMigrationJson<unknown[]>(row.clips_json, [])
      .map((item, index) => normalizeShortsClip(item, index + 1))
      .filter((item): item is ShortsClip => Boolean(item)),
    transcript: parseMigrationJson<TranscriptCue[]>(row.transcript_json, []),
    transcriptSource: (row.transcript_source as ShortsProjectSnapshot['transcriptSource']) || 'none',
    analysisNotes: row.analysis_notes,
  }
}

function applyShortsProjectDedup(database: AppDatabase): SchemaStepResult {
  return backfillShortsProjectDedup(database)
}

/**
 * Une ShortsProjects do mesmo vídeo-fonte e absorve cards criados a partir de export/preview.
 * Não mescla só por nome. Não apaga MP4 original nem exports.
 */
export function backfillShortsProjectDedup(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'shorts_jobs')) {
    return { historyCreated: 0, musicCreated: 0, shortsDuplicatesFound: 0, shortsDuplicatesRemoved: 0 }
  }

  const rows = database.prepare('SELECT * FROM shorts_jobs').all() as Array<{
    id: string
    project_id: string | null
    name: string | null
    source_path: string
    source_name: string
    profile: string
    status: string
    created_at: string
    updated_at: string
    probe_json: string | null
    clips_json: string | null
    transcript_json: string | null
    transcript_source: string | null
    analysis_notes: string | null
  }>
  const snapshots = rows.map(mapShortsSnapshot)
  const plan = planShortsProjectConsolidation(snapshots)
  if (plan.length === 0) {
    return { historyCreated: 0, musicCreated: 0, shortsDuplicatesFound: 0, shortsDuplicatesRemoved: 0 }
  }

  const byId = new Map(snapshots.map((item) => [item.id, item]))
  const update = database.prepare(
    `UPDATE shorts_jobs SET
      name = ?, project_id = ?, probe_json = ?, clips_json = ?, transcript_json = ?,
      transcript_source = ?, analysis_notes = ?, status = ?, updated_at = ?
     WHERE id = ?`,
  )
  const remove = database.prepare('DELETE FROM shorts_jobs WHERE id = ?')
  const now = new Date().toISOString()
  let removed = 0

  for (const action of plan) {
    if (action.type === 'absorb_export') {
      const parent = byId.get(action.parentId)
      const derived = byId.get(action.derivedId)
      if (!parent || !derived) continue
      const clips = parent.clips.map((clip) =>
        clip.id === action.clipId
          ? { ...clip, exportedPath: clip.exportedPath || action.exportPath, accepted: true }
          : clip,
      )
      const next: ShortsProjectSnapshot = { ...parent, clips }
      byId.set(parent.id, next)
      update.run(
        next.name,
        next.projectId,
        next.probe ? JSON.stringify(next.probe) : null,
        JSON.stringify(next.clips),
        JSON.stringify(next.transcript ?? []),
        next.transcriptSource,
        next.analysisNotes,
        next.status,
        now,
        next.id,
      )
      remove.run(derived.id)
      byId.delete(derived.id)
      removed += 1
      continue
    }

    const keeper = byId.get(action.keeperId)
    if (!keeper) continue
    const duplicates = action.duplicateIds
      .map((id) => byId.get(id))
      .filter((item): item is ShortsProjectSnapshot => Boolean(item))
    if (!duplicates.length) continue
    const next = mergeSameSourceSnapshots(keeper, duplicates)
    byId.set(keeper.id, next)
    update.run(
      next.name,
      next.projectId,
      next.probe ? JSON.stringify(next.probe) : null,
      JSON.stringify(next.clips),
      JSON.stringify(next.transcript ?? []),
      next.transcriptSource,
      next.analysisNotes,
      next.status,
      now,
      next.id,
    )
    for (const duplicate of duplicates) {
      remove.run(duplicate.id)
      byId.delete(duplicate.id)
      removed += 1
    }
  }

  return {
    historyCreated: 0,
    musicCreated: 0,
    shortsDuplicatesFound: removed,
    shortsDuplicatesRemoved: removed,
  }
}

function applyShortsCalendarPublications(database: AppDatabase): SchemaStepResult {
  if (!database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'channel_videos'").get()) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'channel_videos', 'publication_kind', "TEXT NOT NULL DEFAULT 'video'")
  ensureColumn(database, 'channel_videos', 'shorts_job_id', 'TEXT')
  ensureColumn(database, 'channel_videos', 'shorts_clip_id', 'TEXT')
  ensureColumn(database, 'channel_videos', 'shorts_export_path', 'TEXT')
  database.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_videos_short_unique
    ON channel_videos(shorts_job_id, shorts_clip_id)
    WHERE shorts_job_id IS NOT NULL AND shorts_clip_id IS NOT NULL`)
  return { historyCreated: 0, musicCreated: 0 }
}

function applyMusicVideoProjectLink(database: AppDatabase): SchemaStepResult {
  ensureColumn(database, 'channels', 'channel_type', "TEXT NOT NULL DEFAULT 'history'")
  ensureColumn(database, 'projects', 'channel_id', 'TEXT')
  ensureColumn(database, 'channel_videos', 'project_folder_path', 'TEXT')
  ensureColumn(database, 'channel_videos', 'project_id', 'TEXT')
  database.exec(`UPDATE channel_videos SET project_id = NULL WHERE project_id = ''`)
  const result = backfillMusicChannelVideos(database)
  database.exec('CREATE INDEX IF NOT EXISTS idx_videos_project ON channel_videos(project_id)')
  database.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS idx_videos_project_unique ON channel_videos(project_id) WHERE project_id IS NOT NULL',
  )
  return result
}

/**
 * Vídeos musicais sem project_id: vincula a um projeto inequívoco ou cria um novo.
 * Não casa por título parcial. Não cria pasta física. Não toca em História/Shorts.
 */
export function backfillMusicChannelVideos(database: AppDatabase): {
  historyCreated: number
  musicCreated: number
  musicVideosLinked: number
  musicProjectsFromVideos: number
} {
  const hasPublicationKind = (database.prepare('PRAGMA table_info(channel_videos)').all() as Array<{ name: string }>)
    .some((column) => column.name === 'publication_kind')
  const videos = database
    .prepare(
      `SELECT v.id, v.channel_id, v.title, v.project_folder_path, v.created_at, v.updated_at
       FROM channel_videos v
       JOIN channels c ON c.id = v.channel_id
       WHERE c.channel_type = 'music'
         AND (v.project_id IS NULL OR v.project_id = '')
         ${hasPublicationKind ? "AND v.publication_kind != 'short'" : ''}
       ORDER BY v.created_at ASC, v.id ASC`,
    )
    .all() as Array<{
    id: string
    channel_id: string
    title: string
    project_folder_path: string | null
    created_at: string
    updated_at: string
  }>

  if (videos.length === 0) {
    return { historyCreated: 0, musicCreated: 0, musicVideosLinked: 0, musicProjectsFromVideos: 0 }
  }

  const candidates = loadMusicProjectCandidates(database)
  let musicVideosLinked = 0
  let musicProjectsFromVideos = 0

  const insertProject = database.prepare(
    `INSERT INTO projects (id, name, description, project_type, folder_path, channel_id, created_at, updated_at)
     VALUES (?, ?, '', 'music', ?, ?, ?, ?)`,
  )
  const updateVideo = database.prepare('UPDATE channel_videos SET project_id = ? WHERE id = ?')
  const updateProjectChannel = database.prepare(
    'UPDATE projects SET channel_id = ?, updated_at = ? WHERE id = ? AND (channel_id IS NULL OR channel_id = \'\')',
  )

  for (const video of videos) {
    const matched = findUnequivocalMusicProject(
      {
        title: video.title,
        channelId: video.channel_id,
        folderPath: video.project_folder_path,
      },
      candidates,
    )

    if (matched) {
      updateVideo.run(matched.id, video.id)
      if (!matched.channelId) {
        updateProjectChannel.run(video.channel_id, video.updated_at, matched.id)
        matched.channelId = video.channel_id
      }
      matched.linkedVideoId = video.id
      musicVideosLinked += 1
      continue
    }

    const projectId = randomUUID()
    const name = resolveMusicProjectName({ title: video.title })
    const folderTaken = Boolean(
      video.project_folder_path?.trim() &&
        candidates.some(
          (candidate) =>
            candidate.folderPath &&
            candidate.folderPath.trim().toLowerCase() === video.project_folder_path?.trim().toLowerCase(),
        ),
    )
    const folderPath = !folderTaken && video.project_folder_path?.trim() ? video.project_folder_path : null
    insertProject.run(
      projectId,
      name,
      folderPath,
      video.channel_id,
      video.created_at,
      video.updated_at,
    )
    updateVideo.run(projectId, video.id)
    candidates.push({
      id: projectId,
      name,
      channelId: video.channel_id,
      folderPath,
      linkedVideoId: video.id,
    })
    musicProjectsFromVideos += 1
  }

  return {
    historyCreated: 0,
    musicCreated: musicProjectsFromVideos,
    musicVideosLinked,
    musicProjectsFromVideos,
  }
}

function loadMusicProjectCandidates(database: AppDatabase): MusicProjectMatchCandidate[] {
  return (
    database
      .prepare(
        `SELECT p.id, p.name, p.channel_id, p.folder_path,
        (SELECT v.id FROM channel_videos v WHERE v.project_id = p.id LIMIT 1) AS linked_video_id
       FROM projects p
       WHERE p.project_type = 'music'`,
      )
      .all() as Array<{
      id: string
      name: string
      channel_id: string | null
      folder_path: string | null
      linked_video_id: string | null
    }>
  ).map((row) => ({
    id: row.id,
    name: row.name,
    channelId: row.channel_id?.trim() || null,
    folderPath: row.folder_path?.trim() || null,
    linkedVideoId: row.linked_video_id?.trim() || null,
  }))
}

function applyIncrementalBase(database: AppDatabase): {
  historyCreated: number
  musicCreated: number
} {
  ensureColumn(database, 'niches', 'scripts_path', "TEXT NOT NULL DEFAULT ''")
  ensureColumn(database, 'channel_videos', 'title_score', 'REAL')
  ensureColumn(database, 'channel_videos', 'title_analysis', 'TEXT')
  ensureColumn(database, 'channel_videos', 'title_analyzed_at', 'TEXT')
  ensureColumn(database, 'channel_videos', 'project_folder_path', 'TEXT')
  // Backfill só quando a coluna nasce: depois disso, project_id NULL significa
  // “desvinculado de propósito” (ex.: exclusão do projeto no Atlas).
  const addedScriptProjectId = ensureColumn(database, 'scripts', 'project_id', 'TEXT')
  const addedTrackProjectId = ensureColumn(database, 'music_tracks', 'project_id', 'TEXT')
  ensureColumn(database, 'music_tracks', 'captions_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(database, 'music_tracks', 'captions_language', 'TEXT')
  ensureColumn(database, 'channels', 'channel_type', "TEXT NOT NULL DEFAULT 'history'")
  ensureColumn(database, 'projects', 'channel_id', 'TEXT')
  database.exec('CREATE INDEX IF NOT EXISTS idx_scripts_project ON scripts(project_id)')
  database.exec('CREATE INDEX IF NOT EXISTS idx_music_project ON music_tracks(project_id)')
  // Bancos antigos só recebem channel_id no ensureColumn acima. Criar o índice
  // no bootstrap do CREATE TABLE IF NOT EXISTS derruba o app (coluna ainda não existe).
  database.exec('CREATE INDEX IF NOT EXISTS idx_projects_channel ON projects(channel_id)')
  ensureTasksTable(database)
  ensureChatTables(database)
  const created = backfillProjects(database, {
    scripts: addedScriptProjectId,
    tracks: addedTrackProjectId,
  })
  normalizeProjectTypes(database)
  return created
}

function ensureTasksTable(database: AppDatabase) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending',
      priority TEXT NOT NULL DEFAULT 'normal',
      category TEXT NOT NULL DEFAULT 'general',
      due_date TEXT,
      related_type TEXT,
      related_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      completed_at TEXT
    )
  `)
  database.exec('CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status)')
  database.exec('CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date)')
}

function ensureChatTables(database: AppDatabase) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS chat_conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Nova conversa',
      project_id TEXT,
      use_project_context INTEGER NOT NULL DEFAULT 0,
      last_agent TEXT,
      model_override TEXT,
      effort_override TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)
  database.exec(`
    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      agent TEXT,
      content TEXT NOT NULL DEFAULT '',
      actions_json TEXT NOT NULL DEFAULT '[]',
      attachments_json TEXT NOT NULL DEFAULT '[]',
      pending_json TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE
    )
  `)
  database.exec(`
    CREATE TABLE IF NOT EXISTS chat_action_logs (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      message_id TEXT,
      agent TEXT NOT NULL,
      action_name TEXT NOT NULL,
      summary TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY (conversation_id) REFERENCES chat_conversations(id) ON DELETE CASCADE
    )
  `)
  database.exec(
    'CREATE INDEX IF NOT EXISTS idx_chat_conversations_updated ON chat_conversations(updated_at DESC)',
  )
  database.exec(
    'CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation ON chat_messages(conversation_id, created_at)',
  )
  database.exec(
    'CREATE INDEX IF NOT EXISTS idx_chat_logs_conversation ON chat_action_logs(conversation_id, created_at)',
  )
  ensureColumn(database, 'chat_messages', 'attachments_json', "TEXT NOT NULL DEFAULT '[]'")
  ensureColumn(database, 'chat_conversations', 'model_override', 'TEXT')
  ensureColumn(database, 'chat_conversations', 'effort_override', 'TEXT')
}

export function ensureColumn(
  database: AppDatabase,
  table: string,
  column: string,
  definition: string,
): boolean {
  const cols = database.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>
  if (cols.some((c) => c.name === column)) return false
  database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
  return true
}

/**
 * Converte o acervo anterior à coluna `project_id` em projetos.
 * Roda só na primeira vez em que a coluna é criada — não no boot seguinte.
 * Fonte de verdade da lista de projetos: a tabela `projects`.
 * Roteiros/faixas com `project_id` nulo não voltam a virar projeto.
 */
export function backfillProjects(
  database: AppDatabase,
  scope: { scripts: boolean; tracks: boolean } = { scripts: true, tracks: true },
): {
  historyCreated: number
  musicCreated: number
} {
  const historyCreated = scope.scripts ? backfillOrphanScripts(database) : 0
  const musicCreated = scope.tracks ? backfillOrphanTracks(database) : 0
  return { historyCreated, musicCreated }
}

function backfillOrphanScripts(database: AppDatabase): number {
  const orphanScripts = database
    .prepare(
      `SELECT id, title, topic, folder_path, created_at, updated_at
       FROM scripts WHERE project_id IS NULL OR project_id = ''
       ORDER BY created_at ASC`,
    )
    .all() as Array<{
    id: string
    title: string
    topic: string
    folder_path: string | null
    created_at: string
    updated_at: string
  }>

  for (const script of orphanScripts) {
    const projectId = randomUUID()
    database
      .prepare(
        `INSERT INTO projects (id, name, description, project_type, folder_path, created_at, updated_at)
         VALUES (?, ?, ?, 'history', ?, ?, ?)`,
      )
      .run(
        projectId,
        nonEmpty(script.title, 'Projeto de História'),
        nonEmpty(script.topic, ''),
        script.folder_path || null,
        script.created_at,
        script.updated_at,
      )
    database.prepare('UPDATE scripts SET project_id = ? WHERE id = ?').run(projectId, script.id)
  }

  return orphanScripts.length
}

function backfillOrphanTracks(database: AppDatabase): number {
  const orphanTracks = database
    .prepare(
      `SELECT id, name, created_at, updated_at
       FROM music_tracks WHERE project_id IS NULL OR project_id = ''
       ORDER BY created_at ASC`,
    )
    .all() as Array<{ id: string; name: string; created_at: string; updated_at: string }>

  for (const track of orphanTracks) {
    const projectId = randomUUID()
    database
      .prepare(
        `INSERT INTO projects (id, name, description, project_type, folder_path, created_at, updated_at)
         VALUES (?, ?, '', 'music', NULL, ?, ?)`,
      )
      .run(projectId, nonEmpty(track.name, 'Projeto de Música'), track.created_at, track.updated_at)
    database.prepare('UPDATE music_tracks SET project_id = ? WHERE id = ?').run(projectId, track.id)
  }

  return orphanTracks.length
}

function normalizeProjectTypes(database: AppDatabase) {
  database.exec(
    `UPDATE projects SET project_type = 'history'
     WHERE project_type IS NULL OR project_type NOT IN ('history', 'music')`,
  )
}

function nonEmpty(raw: unknown, fallback: string): string {
  const value = String(raw ?? '').trim()
  return value || fallback
}

/** Garante a coluna workspace em projects para manter registros legados do Flow separados dos vídeos. */
function applyProjectWorkspace(database: AppDatabase): SchemaStepResult {
  const tables = database.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as Array<{
    name: string
  }>
  if (!tables.some((item) => item.name === 'projects')) {
    return { historyCreated: 0, musicCreated: 0 }
  }
  ensureColumn(database, 'projects', 'workspace', "TEXT NOT NULL DEFAULT 'music'")
  database.exec(`UPDATE projects SET workspace = 'music' WHERE workspace IS NULL OR TRIM(workspace) = ''`)
  return { historyCreated: 0, musicCreated: 0 }
}

/** Tabelas enxutas da Fase 1 do Flow LipSync Studio (tags de referência + cenas numeradas). */
function applyFlowLipSyncStudio(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS flow_ref_tags (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      alias TEXT NOT NULL DEFAULT '',
      image_paths_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, normalized_name)
    );
    CREATE INDEX IF NOT EXISTS idx_flow_ref_tags_project ON flow_ref_tags(project_id);

    CREATE TABLE IF NOT EXISTS flow_lipsync_scenes (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      scene_number INTEGER NOT NULL,
      prompt TEXT NOT NULL DEFAULT '',
      tag_names_json TEXT NOT NULL DEFAULT '[]',
      extra_image_paths_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending',
      error_message TEXT,
      output_path TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, scene_number)
    );
    CREATE INDEX IF NOT EXISTS idx_flow_lipsync_scenes_project ON flow_lipsync_scenes(project_id, scene_number);
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

/** Tabelas do módulo Atlas Flow Vídeos + registro de aprovação/reutilização da aba Images. */
function applyFlowVideoStudio(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS flow_images_meta (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      local_path TEXT NOT NULL,
      name TEXT NOT NULL DEFAULT '',
      tag_key TEXT,
      ref_type TEXT NOT NULL DEFAULT 'outro',
      origin TEXT NOT NULL DEFAULT 'flow_tag',
      approval_status TEXT NOT NULL DEFAULT 'pending',
      reusable INTEGER NOT NULL DEFAULT 1,
      scene_number INTEGER,
      file_hash TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(project_id, local_path)
    );
    CREATE INDEX IF NOT EXISTS idx_flow_images_meta_project ON flow_images_meta(project_id);

    CREATE TABLE IF NOT EXISTS flow_video_batches (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT 'Lote de Vídeos',
      mode TEXT NOT NULL DEFAULT 'direct_video',
      approval_policy TEXT NOT NULL DEFAULT 'manual',
      batch_wait_policy TEXT NOT NULL DEFAULT 'wait_batch',
      concurrency INTEGER NOT NULL DEFAULT 1,
      provider_id TEXT NOT NULL DEFAULT 'mcp',
      batch_ref_overrides_json TEXT NOT NULL DEFAULT '{}',
      default_settings_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'idle',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_flow_video_batches_project ON flow_video_batches(project_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS flow_video_scenes (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      scene_number INTEGER NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      mode TEXT NOT NULL DEFAULT 'direct_video',
      image_prompt TEXT NOT NULL DEFAULT '',
      motion_prompt TEXT NOT NULL DEFAULT '',
      video_prompt TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      use_approved_image_id TEXT,
      selected_image_asset_id TEXT,
      selected_video_asset_id TEXT,
      ref_overrides_json TEXT NOT NULL DEFAULT '{}',
      settings_json TEXT NOT NULL DEFAULT '{}',
      active_job_id TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (batch_id) REFERENCES flow_video_batches(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_flow_video_scenes_batch ON flow_video_scenes(batch_id, sort_order, scene_number);

    CREATE TABLE IF NOT EXISTS flow_video_jobs (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      scene_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      step TEXT NOT NULL,
      status TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      provider_id TEXT NOT NULL,
      is_mock INTEGER NOT NULL DEFAULT 0,
      external_job_id TEXT,
      request_payload_json TEXT NOT NULL DEFAULT '{}',
      refs_snapshot_json TEXT NOT NULL DEFAULT '[]',
      error_message TEXT,
      reconciliation_required INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT,
      FOREIGN KEY (batch_id) REFERENCES flow_video_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (scene_id) REFERENCES flow_video_scenes(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_flow_video_jobs_scene ON flow_video_jobs(scene_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_flow_video_jobs_status ON flow_video_jobs(status);

    CREATE TABLE IF NOT EXISTS flow_video_assets (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      batch_id TEXT NOT NULL,
      scene_id TEXT NOT NULL,
      job_id TEXT,
      kind TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      file_path TEXT NOT NULL,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      file_size INTEGER,
      is_mock INTEGER NOT NULL DEFAULT 0,
      approval_status TEXT NOT NULL DEFAULT 'pending',
      source_image_asset_id TEXT,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      FOREIGN KEY (batch_id) REFERENCES flow_video_batches(id) ON DELETE CASCADE,
      FOREIGN KEY (scene_id) REFERENCES flow_video_scenes(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_flow_video_assets_scene ON flow_video_assets(scene_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_flow_video_assets_project ON flow_video_assets(project_id, created_at DESC);
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

/** Distingue descoberta passiva de uma decisão explícita, inclusive revogação. */
/** Idioma escolhido no cadastro do canal; vazio até o usuário definir. */
function applyChannelLanguage(database: AppDatabase): SchemaStepResult {
  if (database.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'channels'").get()) {
    ensureColumn(database, 'channels', 'language', "TEXT NOT NULL DEFAULT ''")
  }
  return { historyCreated: 0, musicCreated: 0 }
}

/** Projetos a fazer: músicas baixadas na pasta "A fazer" de cada cantor. */
function applyMusicInbox(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS music_inbox (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      track_id TEXT NOT NULL,
      duration REAL NOT NULL DEFAULT 0,
      file_path TEXT NOT NULL,
      file_size INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('todo', 'done', 'dismissed')),
      created_at TEXT NOT NULL,
      done_at TEXT
    );
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v81 (Aditiva, backup: true):
 * Cria `music_compilations` para persistir o histórico de coletâneas musicais quinzenais,
 * garantindo antirrepetição de faixas/sequências, alternância visual e vínculos com Editor e Calendário.
 */
function applyMusicCompilations(database: AppDatabase): SchemaStepResult {
  database.exec(`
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
    CREATE INDEX IF NOT EXISTS idx_music_compilations_channel_created
      ON music_compilations(channel_id, created_at DESC);
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

/** Registro dos modelos gratuitos: quem respondeu e quanto usou, sem o pedido nem a resposta. */
function applyAiModelUsage(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_model_usage (
      id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      task_id TEXT NOT NULL,
      provider TEXT NOT NULL,
      requested_model TEXT NOT NULL,
      served_by TEXT,
      data_class TEXT NOT NULL,
      outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'failed', 'blocked', 'diverted')),
      reason_code TEXT,
      input_tokens INTEGER,
      output_tokens INTEGER,
      duration_ms INTEGER,
      cost_class TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_model_usage_provider_created
      ON ai_model_usage(provider, created_at);
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

function applyFlowReferenceConsentProvenance(database: AppDatabase): SchemaStepResult {
  ensureColumn(database, 'flow_images_meta', 'rights_review', "TEXT NOT NULL DEFAULT 'legacy'")
  return { historyCreated: 0, musicCreated: 0 }
}

/** Campos adicionais para integração real com FlowPilot (projeto Flow, limites e consentimento de direitos). */
function applyFlowPilotIntegration(database: AppDatabase): SchemaStepResult {
  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>
  const names = new Set(tables.map((t) => t.name))
  if (names.has('flow_images_meta')) {
    ensureColumn(database, 'flow_images_meta', 'upload_rights_consented', 'INTEGER NOT NULL DEFAULT 0')
  }
  if (names.has('flow_video_batches')) {
    ensureColumn(
      database,
      'flow_video_batches',
      'flow_project_mode',
      "TEXT NOT NULL DEFAULT 'unspecified'",
    )
    ensureColumn(database, 'flow_video_batches', 'flow_project_id', 'TEXT')
    ensureColumn(database, 'flow_video_batches', 'flow_project_title', 'TEXT')
  }
  return { historyCreated: 0, musicCreated: 0 }
}

/** Campos aditivos para estado de pausa do projeto no Flow e lixeira reversível de cenas/mídias. */
function applyFlowRedesignStatusAndTrash(database: AppDatabase): SchemaStepResult {
  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>
  const names = new Set(tables.map((t) => t.name))
  if (names.has('projects')) {
    ensureColumn(database, 'projects', 'flow_status', "TEXT NOT NULL DEFAULT 'active'")
  }
  if (names.has('flow_video_scenes')) {
    ensureColumn(database, 'flow_video_scenes', 'deleted_at', 'TEXT')
  }
  if (names.has('flow_video_assets')) {
    ensureColumn(database, 'flow_video_assets', 'deleted_at', 'TEXT')
  }
  return { historyCreated: 0, musicCreated: 0 }
}

/** Índices compostos justificados pelo EXPLAIN QUERY PLAN para evitar full table scans no Atlas Flow. */
function applyFlowPerfIndexes(database: AppDatabase): SchemaStepResult {
  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>
  const names = new Set(tables.map((t) => t.name))
  if (names.has('flow_video_assets')) {
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_flow_video_assets_batch ON flow_video_assets(batch_id, deleted_at, version, created_at);
      CREATE INDEX IF NOT EXISTS idx_flow_video_assets_path_lower ON flow_video_assets(LOWER(file_path));
    `)
  }
  if (names.has('flow_video_jobs')) {
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_flow_video_jobs_batch ON flow_video_jobs(batch_id, created_at DESC);
    `)
  }
  if (names.has('flow_video_scenes')) {
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_flow_video_scenes_trash ON flow_video_scenes(project_id, deleted_at);
    `)
  }
  if (names.has('flow_images_meta')) {
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_flow_images_meta_path_lower ON flow_images_meta(project_id, LOWER(local_path));
    `)
  }
  return { historyCreated: 0, musicCreated: 0 }
}

/** Cria tabela interna app_settings isolada de AppSettings (não vaza tokens internos para o renderer). */
function applyFlowInternalAppSettings(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

/** Tabelas fundacionais e aditivas do Atlas AI Studio (Fase 02 — contratos, aprovações, storyboard e idempotência). */
function applyAiStudioFoundation(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS artist_profiles (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL UNIQUE,
      stage_name TEXT NOT NULL,
      facial_identity_notes TEXT NOT NULL DEFAULT '',
      body_and_age_notes TEXT NOT NULL DEFAULT '',
      distinctive_marks TEXT NOT NULL DEFAULT '',
      base_photo_paths_json TEXT NOT NULL DEFAULT '[]',
      band_members_json TEXT NOT NULL DEFAULT '[]',
      durable_preferences_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_artist_profiles_channel ON artist_profiles(channel_id);

    CREATE TABLE IF NOT EXISTS ai_studio_runs (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      channel_id TEXT,
      track_id TEXT,
      suno_style TEXT NOT NULL DEFAULT '',
      requested_format TEXT NOT NULL DEFAULT 'ai_decides',
      aspect_ratio TEXT NOT NULL DEFAULT '16:9',
      autonomy_level TEXT NOT NULL DEFAULT 'concept_and_refs',
      requested_broll_count INTEGER,
      status TEXT NOT NULL DEFAULT 'draft',
      approved_concept_id TEXT,
      active_visual_bible_version INTEGER,
      knowledge_bundle_hash TEXT,
      workspace_folder_path TEXT,
      last_checkpoint_step TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_runs_project ON ai_studio_runs(project_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS ai_studio_concepts (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      slot_index INTEGER NOT NULL,
      title TEXT NOT NULL,
      format TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL DEFAULT 'proposed',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES ai_studio_runs(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_concepts_run ON ai_studio_concepts(run_id, slot_index);

    CREATE TABLE IF NOT EXISTS ai_studio_visual_bibles (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      locked_reference_ids_json TEXT NOT NULL DEFAULT '[]',
      approved_by TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(run_id, version),
      FOREIGN KEY (run_id) REFERENCES ai_studio_runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_studio_scenes (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      scene_number INTEGER NOT NULL,
      scene_kind TEXT NOT NULL,
      interval_class TEXT NOT NULL,
      requires_lipsync INTEGER NOT NULL DEFAULT 0,
      edit_start REAL NOT NULL,
      edit_end REAL NOT NULL,
      gen_start REAL NOT NULL,
      gen_end REAL NOT NULL,
      sync_offset_sec REAL NOT NULL DEFAULT 0,
      payload_json TEXT NOT NULL DEFAULT '{}',
      flow_prompt TEXT NOT NULL DEFAULT '',
      ltx_prompt TEXT NOT NULL DEFAULT '',
      veo_prompt TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'planned',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES ai_studio_runs(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_scenes_run ON ai_studio_scenes(run_id, scene_kind, scene_number);

    CREATE TABLE IF NOT EXISTS ai_studio_approvals (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      concept_id TEXT,
      scope TEXT NOT NULL,
      allow_paid_generation INTEGER NOT NULL DEFAULT 0,
      max_flow_credits REAL,
      max_runpod_usd REAL,
      max_retries_per_scene INTEGER NOT NULL DEFAULT 2,
      allowed_tools_json TEXT NOT NULL DEFAULT '[]',
      approved_by TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL,
      revoked_at TEXT,
      FOREIGN KEY (run_id) REFERENCES ai_studio_runs(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_approvals_project ON ai_studio_approvals(project_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS ai_studio_idempotency (
      request_id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      response_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_idempotency_project ON ai_studio_idempotency(project_id, created_at DESC);
  `)

  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>
  const names = new Set(tables.map((t) => t.name))
  if (names.has('editor_projects')) {
    ensureColumn(database, 'editor_projects', 'timeline_version', 'INTEGER NOT NULL DEFAULT 1')
  }
  if (names.has('flow_images_meta')) {
    ensureColumn(database, 'flow_images_meta', 'locked_at', 'TEXT')
  }
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v59 (Aditiva, backup: true):
 * 1. Isolamento explícito por usuário (`owner_user_id`), artista (`channel_id`) e projeto (`project_id`).
 * 2. Atlas Personal Intelligence (`ai_studio_memory_items`, `ai_studio_decision_events`, `ai_studio_research_sources`).
 * 3. Ledger cumulativo de orçamento e reconciliação de falhas externas (`ai_studio_cost_ledger`), impedindo gastos concorrentes acima do teto e cobrança duplicada em estados incertos.
 */
function applyAiStudioPersonalIntelligenceAndBudgetLedger(database: AppDatabase): SchemaStepResult {
  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>
  const names = new Set(tables.map((t) => t.name))

  const scopedTables = [
    'artist_profiles',
    'ai_studio_runs',
    'ai_studio_concepts',
    'ai_studio_visual_bibles',
    'ai_studio_scenes',
    'ai_studio_approvals',
    'ai_studio_idempotency',
  ]
  for (const tbl of scopedTables) {
    if (names.has(tbl)) {
      ensureColumn(database, tbl, 'owner_user_id', "TEXT NOT NULL DEFAULT 'local_default'")
    }
  }

  if (names.has('ai_studio_runs')) {
    ensureColumn(database, 'ai_studio_runs', 'user_creative_notes', "TEXT NOT NULL DEFAULT ''")
    ensureColumn(database, 'ai_studio_runs', 'agent_conversation_id', 'TEXT')
  }

  if (names.has('ai_studio_idempotency')) {
    database.exec(`
      CREATE INDEX IF NOT EXISTS idx_ai_studio_idempotency_scope
      ON ai_studio_idempotency(owner_user_id, project_id, request_id);
    `)
  }

  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_studio_research_sources (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      title TEXT NOT NULL,
      url TEXT NOT NULL,
      accessed_at TEXT NOT NULL,
      access_mode TEXT NOT NULL,
      verified_observation TEXT NOT NULL,
      original_adaptation TEXT NOT NULL,
      untrusted_sanitized INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      FOREIGN KEY (run_id) REFERENCES ai_studio_runs(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_research_run
      ON ai_studio_research_sources(owner_user_id, project_id, run_id);

    CREATE TABLE IF NOT EXISTS ai_studio_memory_items (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      scope TEXT NOT NULL,
      channel_id TEXT,
      project_id TEXT,
      category TEXT NOT NULL,
      memory_key TEXT NOT NULL,
      memory_value_json TEXT NOT NULL DEFAULT '{}',
      source_kind TEXT NOT NULL DEFAULT 'explicit_feedback',
      source_ref_id TEXT,
      status TEXT NOT NULL DEFAULT 'candidate',
      user_reviewed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_memory_lookup
      ON ai_studio_memory_items(owner_user_id, scope, channel_id, project_id, status);

    CREATE TABLE IF NOT EXISTS ai_studio_decision_events (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      run_id TEXT,
      channel_id TEXT,
      target_kind TEXT NOT NULL,
      target_id TEXT NOT NULL,
      decision TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      diff_json TEXT NOT NULL DEFAULT '{}',
      actor TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_decisions_lookup
      ON ai_studio_decision_events(owner_user_id, project_id, channel_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS ai_studio_cost_ledger (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      approval_id TEXT NOT NULL,
      request_id TEXT NOT NULL UNIQUE,
      tool_name TEXT NOT NULL,
      scene_number INTEGER,
      status TEXT NOT NULL,
      is_mock INTEGER NOT NULL DEFAULT 0,
      reserved_credits REAL NOT NULL DEFAULT 0,
      reserved_usd REAL NOT NULL DEFAULT 0,
      actual_credits REAL,
      actual_usd REAL,
      provider_job_id TEXT,
      error_code TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (approval_id) REFERENCES ai_studio_approvals(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_cost_approval
      ON ai_studio_cost_ledger(approval_id, status);
    CREATE INDEX IF NOT EXISTS idx_ai_studio_cost_project
      ON ai_studio_cost_ledger(owner_user_id, project_id, run_id, status);
  `)

  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v60 (Aditiva, backup: true):
 * 1. Motor de dependências visuais (`ai_studio_reference_graphs`) rastreando linhagem, hashes, versões, origens e invalidação não-destrutiva.
 * 2. Limites granulares de aprovação para PoC-4A (`max_references`, `max_generated_images`, `allowed_reference_ids_json`) em `ai_studio_approvals`.
 * 3. Contabilização por referência e quantidade de imagens geradas em `ai_studio_cost_ledger`.
 */
function applyAiStudioVisualDependencyAndPoc4aGates(database: AppDatabase): SchemaStepResult {
  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>
  const names = new Set(tables.map((t) => t.name))

  if (names.has('ai_studio_approvals')) {
    ensureColumn(database, 'ai_studio_approvals', 'max_references', 'INTEGER')
    ensureColumn(database, 'ai_studio_approvals', 'max_generated_images', 'INTEGER')
    ensureColumn(database, 'ai_studio_approvals', 'allowed_reference_ids_json', "TEXT NOT NULL DEFAULT '[]'")
  }

  if (names.has('ai_studio_cost_ledger')) {
    ensureColumn(database, 'ai_studio_cost_ledger', 'reference_id', 'TEXT')
    ensureColumn(database, 'ai_studio_cost_ledger', 'generated_images_count', 'INTEGER NOT NULL DEFAULT 0')
    ensureColumn(database, 'ai_studio_cost_ledger', 'provider_quoted_credits', 'REAL')
    ensureColumn(database, 'ai_studio_cost_ledger', 'metadata_json', "TEXT NOT NULL DEFAULT '{}'")
  }

  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_studio_reference_graphs (
      run_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      graph_json TEXT NOT NULL,
      flow_project_id TEXT,
      flow_project_title TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_ref_graphs_project
      ON ai_studio_reference_graphs(owner_user_id, project_id);
  `)

  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v61 (Aditiva, backup: true):
 * Persistência independente de jobs assíncronos do Atlas AI Studio (`ai_studio_async_jobs`)
 * com checkpoints, progresso, cancelamento seguro de novas tarefas, recuperação pós-boot e reconciliação.
 */
function applyAiStudioApprovalRevocation(database: AppDatabase): SchemaStepResult {
  // Aditiva e não destrutiva: nenhuma autorização, reserva ou custo existente é alterado.
  ensureColumn(database, 'ai_studio_approvals', 'expires_at', 'TEXT')
  ensureColumn(database, 'ai_studio_approvals', 'revoked_by', 'TEXT')
  ensureColumn(database, 'ai_studio_approvals', 'revoke_reason', 'TEXT')
  ensureColumn(database, 'ai_studio_approvals', 'supersedes_approval_id', 'TEXT')
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_ai_studio_approvals_run_state
      ON ai_studio_approvals(owner_user_id, project_id, run_id, revoked_at);
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

function applyAiStudioPersistentAsyncJobs(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_studio_async_jobs (
      job_id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL UNIQUE,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      tool_name TEXT NOT NULL,
      target_ref_id TEXT,
      scene_number INTEGER,
      provider_job_id TEXT,
      status TEXT NOT NULL DEFAULT 'queued',
      progress_percent REAL NOT NULL DEFAULT 0,
      stage_label TEXT NOT NULL DEFAULT '',
      last_checkpoint TEXT,
      checkpoints_json TEXT NOT NULL DEFAULT '[]',
      result_json TEXT,
      error_code TEXT,
      error_message TEXT,
      cancel_requested_at TEXT,
      reconciled_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_async_jobs_run
      ON ai_studio_async_jobs(owner_user_id, project_id, run_id, status);
    CREATE INDEX IF NOT EXISTS idx_ai_studio_async_jobs_status
      ON ai_studio_async_jobs(status, updated_at DESC);
  `)

  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v63 (Aditiva, backup: true):
 * Persistência e cache em camadas do Motor de Inteligência Musical (estudo musical,
 * segmentos versionados em samples, histórico de regenerações e cache por camada).
 */
function applyMusicIntelligenceEngine(database: AppDatabase): SchemaStepResult {
  database.exec(`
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
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v64 (Aditiva, backup: true):
 * 1. Tetos cumulativos granulares de vídeos Veo (`max_veo_videos`), jobs ComfyUI (`max_comfy_jobs`)
 *    e delegação experimental restrita (`allow_pilot_qc_delegation`) em `ai_studio_approvals`.
 * 2. Contadores de vídeos/jobs ComfyUI em `ai_studio_cost_ledger`.
 * 3. Máquina de estados persistente, seleção de modelos/perfil LTX por execução e link ao editor em `ai_studio_runs`.
 * 4. Tabela `ai_studio_scene_assets` para frames iniciais, vídeos lipsync, B-rolls, QC, hashes e proveniência.
 */
function applyAiStudioProductionOrchestratorAndCaps(database: AppDatabase): SchemaStepResult {
  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>
  const names = new Set(tables.map((t) => t.name))

  if (names.has('ai_studio_approvals')) {
    ensureColumn(database, 'ai_studio_approvals', 'max_veo_videos', 'INTEGER')
    ensureColumn(database, 'ai_studio_approvals', 'max_comfy_jobs', 'INTEGER')
    ensureColumn(database, 'ai_studio_approvals', 'allow_pilot_qc_delegation', 'INTEGER NOT NULL DEFAULT 0')
  }

  if (names.has('ai_studio_cost_ledger')) {
    ensureColumn(database, 'ai_studio_cost_ledger', 'generated_videos_count', 'INTEGER NOT NULL DEFAULT 0')
    ensureColumn(database, 'ai_studio_cost_ledger', 'comfy_jobs_count', 'INTEGER NOT NULL DEFAULT 0')
  }

  if (names.has('ai_studio_runs')) {
    ensureColumn(database, 'ai_studio_runs', 'production_state', "TEXT NOT NULL DEFAULT 'draft'")
    ensureColumn(database, 'ai_studio_runs', 'lipsync_workflow_preset', "TEXT NOT NULL DEFAULT 'ltx-2.3'")
    ensureColumn(database, 'ai_studio_runs', 'image_model', "TEXT NOT NULL DEFAULT 'Nano Banana Pro'")
    ensureColumn(database, 'ai_studio_runs', 'broll_model', "TEXT NOT NULL DEFAULT 'Veo 3.1 - Lite [Lower Priority]'")
    ensureColumn(database, 'ai_studio_runs', 'official_lyrics', "TEXT NOT NULL DEFAULT ''")
    ensureColumn(database, 'ai_studio_runs', 'language', "TEXT NOT NULL DEFAULT 'pt'")
    ensureColumn(database, 'ai_studio_runs', 'pilot_mode', 'INTEGER NOT NULL DEFAULT 0')
    ensureColumn(database, 'ai_studio_runs', 'editor_project_id', 'TEXT')
  }

  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_studio_scene_assets (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      scene_number INTEGER NOT NULL,
      scene_id TEXT NOT NULL,
      asset_role TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      local_path TEXT NOT NULL,
      relative_path TEXT,
      sha256 TEXT NOT NULL,
      file_size INTEGER NOT NULL DEFAULT 0,
      mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
      width INTEGER,
      height INTEGER,
      duration_sec REAL,
      fps REAL,
      provider TEXT NOT NULL DEFAULT 'manual_import',
      model_used TEXT,
      external_job_id TEXT,
      prompt_used TEXT NOT NULL DEFAULT '',
      credits_used REAL,
      usd_used REAL,
      source_origins_json TEXT NOT NULL DEFAULT '[]',
      qc_report_json TEXT,
      approval_status TEXT NOT NULL DEFAULT 'pending',
      pilot_qc_accepted INTEGER NOT NULL DEFAULT 0,
      locked_by_human INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_scene_assets_run
      ON ai_studio_scene_assets(owner_user_id, project_id, run_id, scene_number, asset_role);
  `)

  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v65 (Aditiva, backup: true):
 * 1. Estende `artist_profiles` com `identity_payload_json` preservando 100% dos registros existentes
 *    (CharacterSheet permanente protegido, fotos oficiais faciais/corporais, tatuagens estruturadas,
 *    identidade musical, preferências de figurino, instrumentos, microfones, formação e avaliações).
 * 2. Cria `ai_studio_generation_reference_audits` para auditar todas as referências efetivamente
 *    enviadas ao Google Flow por geração, impedindo mistura entre artistas e preservando linhagem.
 */
function applyAiStudioPermanentArtistIdentity(database: AppDatabase): SchemaStepResult {
  const tables = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as Array<{ name: string }>
  const names = new Set(tables.map((t) => t.name))

  if (names.has('artist_profiles')) {
    ensureColumn(database, 'artist_profiles', 'identity_payload_json', "TEXT NOT NULL DEFAULT '{}'")
  }

  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_studio_generation_reference_audits (
      id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      channel_id TEXT,
      artist_profile_id TEXT,
      request_id TEXT NOT NULL,
      target_kind TEXT NOT NULL,
      target_ref_or_scene_id TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'google_flow_flowpilot',
      references_sent_json TEXT NOT NULL DEFAULT '[]',
      cross_artist_check_passed INTEGER NOT NULL DEFAULT 1,
      official_priority_enforced INTEGER NOT NULL DEFAULT 1,
      missing_mandatory_warnings_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_gen_ref_audits_run
      ON ai_studio_generation_reference_audits(owner_user_id, run_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_ai_studio_gen_ref_audits_channel
      ON ai_studio_generation_reference_audits(owner_user_id, channel_id, created_at DESC);
  `)

  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v66 (Aditiva, backup: true):
 * Cria `ai_studio_reference_batches` para persistência da fila de geração automática de referências
 * em lote (Etapa 4C), permitindo pausar, retomar após reinicialização do Atlas, cancelar e auditar
 * progresso/reprovações sem duplicar gerações já concluídas ou aprovadas.
 */
function applyAiStudioReferenceBatches(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_studio_reference_batches (
      batch_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      authorization_id TEXT NOT NULL,
      approval_mode TEXT NOT NULL DEFAULT 'guided',
      status TEXT NOT NULL DEFAULT 'running',
      current_ref_id TEXT,
      current_stage_label TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_ref_batches_run
      ON ai_studio_reference_batches(owner_user_id, run_id, updated_at DESC);
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v67 (Aditiva, backup: true):
 * Cria `ai_studio_scene_frame_batches` para persistência da fila de geração automática
 * de todos os frames iniciais do storyboard, permitindo pausar, retomar após reinicialização,
 * cancelar e auditar QC/retentativas sem duplicar gerações já aprovadas.
 */
function applyAiStudioSceneFrameBatches(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_studio_scene_frame_batches (
      batch_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      authorization_id TEXT NOT NULL DEFAULT '',
      approval_mode TEXT NOT NULL DEFAULT 'autonomous',
      status TEXT NOT NULL DEFAULT 'running',
      current_scene_number INTEGER,
      current_scene_id TEXT,
      current_stage_label TEXT NOT NULL DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_scene_frame_batches_run
      ON ai_studio_scene_frame_batches(owner_user_id, run_id, updated_at DESC);
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v68 (Aditiva, backup: true):
 * Cria `ai_studio_runpod_temp_pods`, o registro persistente dos Pods temporários criados pelo Atlas.
 * O registro é gravado ANTES da criação (nome único) e atualizado com o ID, heartbeat e encerramento,
 * permitindo reconhecer e encerrar com segurança Pods órfãos após queda ou reinício do Atlas
 * (somente Pods cuja propriedade está comprovada por este registro; Pods manuais nunca são tocados).
 */
function applyAiStudioRunpodTempPods(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_studio_runpod_temp_pods (
      pod_name TEXT PRIMARY KEY,
      pod_id TEXT,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT,
      run_id TEXT,
      batch_request_id TEXT,
      gpu_type TEXT,
      cost_per_hr REAL,
      state TEXT NOT NULL DEFAULT 'creating',
      jobs_json TEXT NOT NULL DEFAULT '[]',
      atlas_pid INTEGER,
      created_at TEXT NOT NULL,
      last_activity_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      finished_at TEXT,
      estimated_usd REAL NOT NULL DEFAULT 0,
      detail TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_runpod_temp_pods_state
      ON ai_studio_runpod_temp_pods(state, last_activity_at);
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v69 (Aditiva, backup: true):
 * 1. Cria `ai_studio_production_queues` para persistir filas globais multiprojeto (pedidos manuais Flow
 *    e lotes de renderização ComfyUI/RunPod com preset LTX, compatibilidade de GPU/Volume, prioridade e
 *    autorização explícita), sobrevivendo a reinicializações do Atlas sem duplicação.
 * 2. Cria `ai_studio_flow_project_bindings` para registrar a associação inequívoca entre cada produção local
 *    e seu projeto remoto no Google Flow (ID, URL, conta vinculada, configuração de modelo e histórico).
 */
function applyAiStudioProductionQueuesAndFlowBindings(database: AppDatabase): SchemaStepResult {
  database.exec(`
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
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v70 (Aditiva, backup: true):
 * Adiciona colunas opcionais (NULL para produções existentes) em `ai_studio_runs` para
 * persistir a distribuição percentual personalizada de cenas por quantidade (`requested_comfy_scene_percent`,
 * `requested_broll_scene_percent`) e as configurações estruturadas da tela Nova produção (`production_config_json`).
 */
function applyAiStudioSceneDistributionAndProductionConfig(database: AppDatabase): SchemaStepResult {
  ensureColumn(database, 'ai_studio_runs', 'requested_comfy_scene_percent', 'INTEGER')
  ensureColumn(database, 'ai_studio_runs', 'requested_broll_scene_percent', 'INTEGER')
  ensureColumn(database, 'ai_studio_runs', 'production_config_json', 'TEXT')
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v71 (Aditiva, backup: true):
 * Preserva a montagem original realizada pela IA em `editor_projects` como uma versão recuperável
 * (`ai_original_timeline_json`, `ai_original_assembled_at`) e protege alterações manuais do usuário
 * contra sobrescrita automática (`ai_last_assembled_hash`, `has_manual_edits`).
 */
function applyEditorAiOriginalSnapshotAndManualEdits(database: AppDatabase): SchemaStepResult {
  ensureColumn(database, 'editor_projects', 'ai_original_timeline_json', 'TEXT')
  ensureColumn(database, 'editor_projects', 'ai_original_assembled_at', 'TEXT')
  ensureColumn(database, 'editor_projects', 'ai_last_assembled_hash', 'TEXT')
  ensureColumn(database, 'editor_projects', 'has_manual_edits', 'INTEGER NOT NULL DEFAULT 0')
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v72 (Aditiva, backup: true):
 * Cria a tabela `runpod_gpu_metrics` para registrar histórico real de validação técnica,
 * provisionamento, renderização, VRAM e custo por cena concluída por modelo de GPU e preset,
 * aprimorando progressivamente a classificação inteligente sem inventar benchmarks.
 */
function applyRunpodGpuMetricsAndValidation(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS runpod_gpu_metrics (
      id TEXT PRIMARY KEY,
      gpu_id TEXT NOT NULL,
      gpu_name TEXT,
      workflow_preset TEXT NOT NULL,
      data_center_id TEXT,
      storage_mode TEXT NOT NULL DEFAULT 'ephemeral_other_dc',
      vram_total_gb REAL,
      peak_vram_used_gb REAL,
      cuda_version TEXT,
      driver_version TEXT,
      compute_capability TEXT,
      comfyui_version TEXT,
      pytorch_version TEXT,
      cost_per_hr REAL,
      provisioning_sec REAL,
      download_sec REAL,
      render_sec REAL,
      scene_duration_sec REAL,
      real_scene_cost_usd REAL,
      outcome TEXT NOT NULL,
      detail TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_runpod_gpu_metrics_gpu_preset
      ON runpod_gpu_metrics(gpu_id, workflow_preset, created_at DESC);
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v73 (Aditiva, backup: true):
 * Cria a tabela `ai_studio_comfy_scene_batches` para persistir o estado individual de cada cena
 * na fila de concorrência controlada do ComfyUI (`queued`, `preparing`, `generating`, `importing`,
 * `completed`, `failed`, `paused`, `cancelled`), permitindo restauração ao recarregar/voltar à tela.
 */
function applyAiStudioComfySceneBatches(database: AppDatabase): SchemaStepResult {
  database.exec(`
    CREATE TABLE IF NOT EXISTS ai_studio_comfy_scene_batches (
      batch_id TEXT PRIMARY KEY,
      owner_user_id TEXT NOT NULL DEFAULT 'local_default',
      project_id TEXT NOT NULL,
      run_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'queued',
      payload_json TEXT NOT NULL,
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ai_studio_comfy_scene_batches_run
      ON ai_studio_comfy_scene_batches(run_id, updated_at DESC);
  `)
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v74 (Aditiva, backup: true):
 * Cria `ai_studio_runpod_production_bindings` para persistir a associação isolada por produção
 * entre cada execução (`run_id`) e seu ambiente RunPod/ComfyUI dedicado (Pod, GPU, VRAM,
 * datacenter, storage, preço/h, endpoint ComfyUI, jobs enviados/pendentes, arquivos gerados,
 * estado de preparação e trava transacional de provisionamento), permitindo múltiplos Pods
 * simultâneos e recuperação integral após reinicialização.
 */
function applyAiStudioRunpodProductionBindings(database: AppDatabase): SchemaStepResult {
  database.exec(`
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
  return { historyCreated: 0, musicCreated: 0 }
}

/**
 * Migração v75 (Aditiva, backup: true):
 * Adiciona colunas opcionais em `ai_studio_runs` (`storyboard_phase`, `storyboard_phase_json`)
 * para persistir a máquina de fases por produção e a Barreira de Conclusão das Imagens
 * ("Images First, Videos Second"), garantindo retomada automática idempotente após reinicialização.
 */
function applyAiStudioStoryboardPhaseState(database: AppDatabase): SchemaStepResult {
  ensureColumn(database, 'ai_studio_runs', 'storyboard_phase', 'TEXT')
  ensureColumn(database, 'ai_studio_runs', 'storyboard_phase_json', 'TEXT')
  return { historyCreated: 0, musicCreated: 0 }
}
