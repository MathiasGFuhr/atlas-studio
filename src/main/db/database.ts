import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { getDatabasePath } from '../paths'
import { seedIfEmpty } from './seed'
import { migrateSchema } from './migrations'
import { logger } from '../services/logging/logger'

const require = createRequire(import.meta.url)
// sql.js is CommonJS — load at runtime to avoid ESM __dirname breakage when bundled
const initSqlJs = require('sql.js') as typeof import('sql.js')

type SqlJsDatabase = import('sql.js').Database

export type Stmt = {
  run: (...params: unknown[]) => void
  get: (...params: unknown[]) => Record<string, unknown> | undefined
  all: (...params: unknown[]) => Record<string, unknown>[]
}

export type AppDatabase = {
  exec: (sql: string) => void
  prepare: (sql: string) => Stmt
  persist: () => void
}

let db: AppDatabase | null = null
let raw: SqlJsDatabase | null = null
let flushPendingPersist: (() => void) | null = null
let requestPersistSoonImpl: (() => void) | null = null

/** Atraso para agrupar várias escritas SQL num único export/gravação em disco. */
const PERSIST_DEBOUNCE_TEST_MS = 250
const PERSIST_DEBOUNCE_PROD_MS = 800

/** Teto do intervalo entre gravações quando o banco é grande (o fechamento do app sempre grava na hora). */
const PERSIST_ADAPTIVE_MAX_MS = 4_000
/** O export do sql.js bloqueia o processo principal; entre duas gravações ele fica livre ~95% do tempo. */
const PERSIST_EXPORT_DUTY_FACTOR = 20

/**
 * Group commit assíncrono: espaça os exports integrais pelo custo do último export
 * (a thread principal fica livre ~90% do tempo) e nunca espera mais que o teto.
 */
const PERSIST_SOON_DUTY_FACTOR = 10
const PERSIST_SOON_MAX_MS = 1_000

function resolvePersistSoonDelayMs(lastExportMs = 0): number {
  if (process.env.VITEST === 'true') return 0
  return Math.min(PERSIST_SOON_MAX_MS, Math.round(lastExportMs * PERSIST_SOON_DUTY_FACTOR))
}

function resolvePersistDebounceMs(lastExportMs = 0): number {
  if (process.env.VITEST === 'true') return PERSIST_DEBOUNCE_TEST_MS
  return Math.max(
    PERSIST_DEBOUNCE_PROD_MS,
    Math.min(PERSIST_ADAPTIVE_MAX_MS, Math.round(lastExportMs * PERSIST_EXPORT_DUTY_FACTOR)),
  )
}

function exportDatabaseZeroCopy(database: SqlJsDatabase): Buffer {
  const exported = database.export()
  return Buffer.from(exported.buffer, exported.byteOffset, exported.byteLength)
}

function sleepAsync(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** Garante que alterações pendentes do sql.js estejam no arquivo antes de sair. */
export function flushDatabasePersist() {
  flushPendingPersist?.()
}

/**
 * Pede uma gravação em breve SEM bloquear a thread principal com gravação/fsync/rename síncronos
 * (só o export do sql.js continua síncrono). Use no lugar de `flushDatabasePersist()` quando a escrita
 * não precisa estar no disco antes de um efeito externo irreversível. Retorna `false` sem banco aberto.
 */
export function requestDatabasePersistSoon(): boolean {
  if (!requestPersistSoonImpl) return false
  requestPersistSoonImpl()
  return true
}

/**
 * Métricas leves da persistência integral (export do sql.js + gravação/fsync do arquivo).
 * Cada `writeToDisk` exporta o banco INTEIRO de forma síncrona no processo principal; estas métricas
 * permitem observar quantas vezes isso ocorre e quanto custa, sem alterar o comportamento.
 */
export interface DatabasePersistMetrics {
  /** Execuções bem-sucedidas de `writeToDisk` (export integral + gravação). */
  writeToDiskCount: number
  /** Execuções que lançaram erro (export ou gravação). */
  writeToDiskFailures: number
  /** Soma de ms de export+gravação (inclui fsync/rename). */
  totalPersistMs: number
  /** Maior duração individual observada (ms). */
  maxPersistMs: number
  /** Duração da última gravação (ms). */
  lastPersistMs: number
  /** Soma de ms gastos apenas em `database.export()`. */
  totalExportMs: number
  /** Tamanho em bytes do último export gravado. */
  lastDbByteSize: number
  /** ISO da última gravação bem-sucedida. */
  lastPersistAtIso: string | null
}

const persistMetrics: DatabasePersistMetrics = {
  writeToDiskCount: 0,
  writeToDiskFailures: 0,
  totalPersistMs: 0,
  maxPersistMs: 0,
  lastPersistMs: 0,
  totalExportMs: 0,
  lastDbByteSize: 0,
  lastPersistAtIso: null,
}

export function getDatabasePersistMetrics(): DatabasePersistMetrics {
  return { ...persistMetrics }
}

/** Somente testes/benchmarks. */
export function resetDatabasePersistMetricsForTests(): void {
  persistMetrics.writeToDiskCount = 0
  persistMetrics.writeToDiskFailures = 0
  persistMetrics.totalPersistMs = 0
  persistMetrics.maxPersistMs = 0
  persistMetrics.lastPersistMs = 0
  persistMetrics.totalExportMs = 0
  persistMetrics.lastDbByteSize = 0
  persistMetrics.lastPersistAtIso = null
}

function resolveWasmPath(): string {
  let sqlJsDist = ''
  try {
    sqlJsDist = path.join(path.dirname(require.resolve('sql.js/package.json')), 'dist', 'sql-wasm.wasm')
  } catch {
    /* ignore — fallbacks below */
  }

  const appRoot = typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  const candidates = [
    // Empacotado (extraResources)
    path.join(process.resourcesPath ?? '', 'sql-wasm.wasm'),
    // Dev / cwd
    path.join(process.cwd(), 'resources', 'sql-wasm.wasm'),
    path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
    // Resolução via package sql.js (asar ou node_modules)
    sqlJsDist,
    path.join(appRoot, 'resources', 'sql-wasm.wasm'),
    path.join(appRoot, 'node_modules', 'sql.js', 'dist', 'sql-wasm.wasm'),
  ].filter(Boolean)

  for (const candidate of candidates) {
    if (candidate && fs.existsSync(candidate)) return candidate
  }
  return candidates[0] || sqlJsDist
}

export function getDb(): AppDatabase {
  if (!db) throw new Error('Database not initialized')
  return db
}

/**
 * Um arquivo vazio abriria como banco novo (projetos sumidos sem aviso, e o backup passaria a guardar o vazio);
 * um cortado falharia sem explicar. Nos dois casos o arquivo fica intacto para recuperação.
 */
function assertWholeDatabaseFile(data: Buffer, filePath: string): void {
  const header = data.length >= 100 && data.subarray(0, 16).toString('latin1') === 'SQLite format 3\0'
  // O tamanho declarado no cabeçalho só vale quando foi escrito junto com a última alteração.
  const declared = header && data.readUInt32BE(24) === data.readUInt32BE(92)
    ? (data.readUInt16BE(16) === 1 ? 65_536 : data.readUInt16BE(16)) * data.readUInt32BE(28)
    : 0
  if (header && data.length >= declared) return
  throw new Error(
    `O arquivo do banco de dados está danificado (${data.length} bytes) e não foi alterado: ${filePath}\n` +
      'Restaure o backup mais recente (arquivo Atlas-backup-*.zip, o LEIA-ME dele explica como) antes de abrir o Atlas de novo.',
  )
}

export async function initDatabase(workspaceRoot: string): Promise<AppDatabase> {
  const dbFilePath = getDatabasePath()
  fs.mkdirSync(path.dirname(dbFilePath), { recursive: true })

  const wasmPath = resolveWasmPath()
  const SQL = await initSqlJs({
    locateFile: () => wasmPath,
  })

  if (fs.existsSync(dbFilePath)) {
    const fileBuffer = fs.readFileSync(dbFilePath)
    assertWholeDatabaseFile(fileBuffer, dbFilePath)
    raw = new SQL.Database(fileBuffer)
  } else {
    raw = new SQL.Database()
  }

  db = wrapDatabase(raw, dbFilePath)
  db.exec(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      project_type TEXT NOT NULL DEFAULT 'history',
      folder_path TEXT,
      channel_id TEXT,
      workspace TEXT NOT NULL DEFAULT 'music',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_projects_type ON projects(project_type);
    CREATE INDEX IF NOT EXISTS idx_projects_created ON projects(created_at DESC);

    CREATE TABLE IF NOT EXISTS niches (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      default_language TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      skill_path TEXT NOT NULL,
      scripts_path TEXT NOT NULL DEFAULT '',
      memory_path TEXT NOT NULL,
      thumbnail TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS skills (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      path TEXT NOT NULL UNIQUE,
      modified_at TEXT,
      has_references INTEGER NOT NULL DEFAULT 0,
      has_scripts INTEGER NOT NULL DEFAULT 0,
      has_templates INTEGER NOT NULL DEFAULT 0,
      has_tests INTEGER NOT NULL DEFAULT 0,
      has_agents INTEGER NOT NULL DEFAULT 0,
      validation_status TEXT NOT NULL DEFAULT 'valid',
      validation_message TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS scripts (
      id TEXT PRIMARY KEY,
      niche_id TEXT NOT NULL,
      title TEXT NOT NULL,
      topic TEXT NOT NULL,
      language TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL,
      duration_minutes INTEGER,
      output_style TEXT,
      originality_score REAL,
      retention_score REAL,
      naturalness_score REAL,
      similarity_score REAL,
      folder_path TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (niche_id) REFERENCES niches(id)
    );

    CREATE TABLE IF NOT EXISTS script_versions (
      id TEXT PRIMARY KEY,
      script_id TEXT NOT NULL,
      version_number INTEGER NOT NULL,
      content TEXT NOT NULL,
      adjustment_prompt TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (script_id) REFERENCES scripts(id) ON DELETE CASCADE,
      UNIQUE(script_id, version_number)
    );

    CREATE TABLE IF NOT EXISTS generation_runs (
      id TEXT PRIMARY KEY,
      script_id TEXT,
      niche_id TEXT,
      status TEXT NOT NULL,
      error_message TEXT,
      started_at TEXT NOT NULL,
      finished_at TEXT,
      FOREIGN KEY (script_id) REFERENCES scripts(id)
    );

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS channels (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      avatar_path TEXT NOT NULL DEFAULT '',
      niche_id TEXT,
      youtube_url TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#35e58b',
      active INTEGER NOT NULL DEFAULT 1,
      folder_path TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (niche_id) REFERENCES niches(id)
    );

    CREATE TABLE IF NOT EXISTS channel_videos (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      thumbnail_path TEXT NOT NULL DEFAULT '',
      scheduled_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'colocando',
      script_id TEXT,
      title_score REAL,
      title_analysis TEXT,
      title_analyzed_at TEXT,
      project_folder_path TEXT,
      project_id TEXT,
      publication_kind TEXT NOT NULL DEFAULT 'video',
      shorts_job_id TEXT,
      shorts_clip_id TEXT,
      shorts_export_path TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE,
      FOREIGN KEY (script_id) REFERENCES scripts(id)
    );

    CREATE TABLE IF NOT EXISTS channel_prompts (
      id TEXT PRIMARY KEY,
      channel_id TEXT NOT NULL,
      title TEXT NOT NULL,
      content TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (channel_id) REFERENCES channels(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_scripts_niche ON scripts(niche_id);
    CREATE INDEX IF NOT EXISTS idx_scripts_created ON scripts(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_versions_script ON script_versions(script_id);
    CREATE INDEX IF NOT EXISTS idx_skills_path ON skills(path);
    CREATE INDEX IF NOT EXISTS idx_skills_active ON skills(active);
    CREATE INDEX IF NOT EXISTS idx_channels_name ON channels(name);
    CREATE INDEX IF NOT EXISTS idx_videos_channel ON channel_videos(channel_id);
    CREATE INDEX IF NOT EXISTS idx_videos_date ON channel_videos(scheduled_date);
    CREATE INDEX IF NOT EXISTS idx_prompts_channel ON channel_prompts(channel_id);

    CREATE TABLE IF NOT EXISTS music_tracks (
      id TEXT PRIMARY KEY,
      project_id TEXT,
      channel_id TEXT,
      name TEXT NOT NULL,
      original_path TEXT NOT NULL,
      preview_path TEXT NOT NULL,
      duration REAL NOT NULL DEFAULT 0,
      cut_mode TEXT NOT NULL DEFAULT 'automatico',
      cuts_json TEXT NOT NULL DEFAULT '[]',
      captions_json TEXT NOT NULL DEFAULT '[]',
      captions_language TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_music_created ON music_tracks(created_at);

    CREATE TABLE IF NOT EXISTS quick_prompts (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'custom',
      text TEXT NOT NULL,
      tab_id TEXT,
      project_id TEXT,
      is_public INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quick_prompt_tabs (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS quick_prompt_favorites (
      item_id TEXT PRIMARY KEY,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_quick_prompts_project ON quick_prompts(project_id);
    CREATE INDEX IF NOT EXISTS idx_quick_prompts_updated ON quick_prompts(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_quick_prompt_tabs_sort ON quick_prompt_tabs(sort_order, name);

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
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status);
    CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);

    CREATE TABLE IF NOT EXISTS chat_conversations (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL DEFAULT 'Nova conversa',
      project_id TEXT,
      use_project_context INTEGER NOT NULL DEFAULT 0,
      last_agent TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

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
    );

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
    );

    CREATE INDEX IF NOT EXISTS idx_chat_conversations_updated ON chat_conversations(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_chat_messages_conversation ON chat_messages(conversation_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_chat_logs_conversation ON chat_action_logs(conversation_id, created_at);
  `)

  const migrated = migrateSchema(db, { dbFilePath })
  if (migrated.historyCreated > 0 || migrated.musicCreated > 0) {
    console.log(
      `[atlas][db] migração de projetos: ${migrated.historyCreated} roteiro(s) → História, ${migrated.musicCreated} faixa(s) → Música`,
    )
  }
  if (migrated.musicProjectsFromVideos > 0 || migrated.musicVideosLinked > 0) {
    console.log(
      `[atlas][db] vídeos musicais: ${migrated.musicVideosLinked} vinculado(s) a projeto existente, ${migrated.musicProjectsFromVideos} projeto(s) criado(s)`,
    )
  }
  ensureWorkspaceDirs(workspaceRoot)
  seedIfEmpty(db, workspaceRoot)
  ensureDefaultSkillLibrary(db)
  db.persist()
  return db
}

const DEFAULT_SKILL_LIBRARY = path.join(
  process.env.USERPROFILE ?? process.env.HOME ?? '',
  'Documents',
  'ChatGPT',
)

function ensureDefaultSkillLibrary(database: AppDatabase) {
  const row = database.prepare('SELECT value FROM settings WHERE key = ?').get('skillLibraryRoot') as
    | { value: string }
    | undefined
  if (row) return

  const legacy = database.prepare('SELECT value FROM settings WHERE key = ?').get('skillsPath') as
    | { value: string }
    | undefined
  let value = DEFAULT_SKILL_LIBRARY
  if (legacy?.value) {
    try {
      const parsed = JSON.parse(legacy.value) as string
      if (parsed?.trim()) value = parsed
    } catch {
      /* keep default */
    }
  }
  database
    .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    .run('skillLibraryRoot', JSON.stringify(value))
}

// Keep the destination immutable for this wrapper: a debounced/in-flight
// persistence from an older profile must never write into a newly opened DB.
function wrapDatabase(database: SqlJsDatabase, dbFilePath: string): AppDatabase {
  let dirty = false
  let persistTimer: ReturnType<typeof setTimeout> | null = null
  let consecutiveFailures = 0
  let exportSeq = 0
  let committedSeq = 0
  let asyncWriteInFlight = false
  let persistTimerDueAt = 0
  let soonRequested = false
  const MAX_PERSIST_BACKOFF_MS = 30_000

  let lastExportMs = 0
  const recordPersistSuccess = (startedAt: number, exportMs: number, byteLength: number) => {
    lastExportMs = exportMs
    if (exportMs >= 250) {
      logger.warn('db.persist.slow_export', { exportMs: Math.round(exportMs), dbBytes: byteLength })
    }
    const elapsed = performance.now() - startedAt
    persistMetrics.writeToDiskCount += 1
    persistMetrics.totalExportMs += exportMs
    persistMetrics.totalPersistMs += elapsed
    persistMetrics.lastPersistMs = elapsed
    if (elapsed > persistMetrics.maxPersistMs) persistMetrics.maxPersistMs = elapsed
    persistMetrics.lastDbByteSize = byteLength
    persistMetrics.lastPersistAtIso = new Date().toISOString()
  }

  const writeToDiskSync = () => {
    const startedAt = performance.now()
    let data: Buffer
    let exportMs = 0
    const seq = ++exportSeq
    const tmpPath = `${dbFilePath}.sync-${seq}.tmp`
    try {
      data = exportDatabaseZeroCopy(database)
      exportMs = performance.now() - startedAt
      const fd = fs.openSync(tmpPath, 'w')
      try {
        fs.writeSync(fd, data, 0, data.length, 0)
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      let renamed = false
      let lastRenameError: unknown = null
      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          fs.renameSync(tmpPath, dbFilePath)
          renamed = true
          break
        } catch (error) {
          lastRenameError = error
          const code = (error as NodeJS.ErrnoException)?.code
          if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break
          const waitUntil = Date.now() + 25 * (attempt + 1)
          while (Date.now() < waitUntil) {
            /* spin breve no flush síncrono crítico */
          }
        }
      }
      if (!renamed) {
        logger.warn('db.persist.rename_failed', {
          message: lastRenameError instanceof Error ? lastRenameError.message : String(lastRenameError),
        })
        fs.writeFileSync(dbFilePath, data)
        fs.rmSync(tmpPath, { force: true })
      }
      committedSeq = Math.max(committedSeq, seq)
    } catch (error) {
      persistMetrics.writeToDiskFailures += 1
      try {
        fs.rmSync(tmpPath, { force: true })
      } catch {
        /* ignore cleanup */
      }
      throw error
    }
    recordPersistSuccess(startedAt, exportMs, data.length)
  }

  const writeToDiskAsync = async (): Promise<void> => {
    if (!dirty || asyncWriteInFlight) return
    dirty = false
    soonRequested = false
    asyncWriteInFlight = true
    const startedAt = performance.now()
    let seq = 0
    let tmpPath = ''
    try {
      const data = exportDatabaseZeroCopy(database)
      const exportMs = performance.now() - startedAt
      seq = ++exportSeq
      tmpPath = `${dbFilePath}.async-${seq}.tmp`

      const handle = await fs.promises.open(tmpPath, 'w')
      try {
        await handle.writeFile(data)
        await handle.sync()
      } finally {
        await handle.close()
      }

      // Se um flush síncrono mais recente já gravou no disco enquanto escrevíamos, descarta o .tmp antigo.
      if (seq <= committedSeq) {
        await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined)
        consecutiveFailures = 0
        return
      }

      let renamed = false
      let lastRenameError: unknown = null
      for (let attempt = 0; attempt < 5; attempt += 1) {
        if (seq <= committedSeq) {
          await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined)
          consecutiveFailures = 0
          return
        }
        try {
          await fs.promises.rename(tmpPath, dbFilePath)
          renamed = true
          break
        } catch (error) {
          lastRenameError = error
          const code = (error as NodeJS.ErrnoException)?.code
          if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') break
          await sleepAsync(25 * (attempt + 1))
        }
      }

      if (!renamed) {
        if (seq <= committedSeq) {
          await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined)
          consecutiveFailures = 0
          return
        }
        logger.warn('db.persist.rename_failed', {
          message: lastRenameError instanceof Error ? lastRenameError.message : String(lastRenameError),
        })
        await fs.promises.writeFile(dbFilePath, data)
        await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined)
      }

      committedSeq = Math.max(committedSeq, seq)
      consecutiveFailures = 0
      recordPersistSuccess(startedAt, exportMs, data.length)
    } catch (error) {
      dirty = true
      persistMetrics.writeToDiskFailures += 1
      if (tmpPath) {
        await fs.promises.rm(tmpPath, { force: true }).catch(() => undefined)
      }
      consecutiveFailures += 1
      const baseDebounce = resolvePersistDebounceMs()
      const nextDelay = Math.min(
        MAX_PERSIST_BACKOFF_MS,
        baseDebounce * 2 ** Math.min(consecutiveFailures, 7),
      )
      logger.error('db.persist.failed', {
        message: error instanceof Error ? error.message : String(error),
        consecutiveFailures,
        nextRetryMs: nextDelay,
      })
      schedulePersist(nextDelay)
    } finally {
      asyncWriteInFlight = false
      if (dirty && !persistTimer && consecutiveFailures === 0) {
        if (soonRequested) persistSoon()
        else schedulePersist()
      }
    }
  }

  const writeDirtySync = () => {
    if (!dirty && committedSeq >= exportSeq) return
    dirty = false
    try {
      writeToDiskSync()
      consecutiveFailures = 0
    } catch (error) {
      dirty = true
      throw error
    }
  }

  const flush = () => {
    if (persistTimer) {
      clearTimeout(persistTimer)
      persistTimer = null
    }
    soonRequested = false
    consecutiveFailures = 0
    writeDirtySync()
  }

  const armPersistTimer = (delayMs: number) => {
    persistTimerDueAt = Date.now() + delayMs
    persistTimer = setTimeout(() => {
      persistTimer = null
      void writeToDiskAsync()
    }, delayMs)
    // O Electron mantém o processo vivo; o timer não pode segurar o encerramento de testes.
    persistTimer.unref?.()
  }

  const schedulePersist = (delayMs = resolvePersistDebounceMs(lastExportMs)) => {
    dirty = true
    if (persistTimer || asyncWriteInFlight) return
    armPersistTimer(delayMs)
  }

  /** Antecipa o debounce para o group commit, gravando de forma assíncrona. */
  const persistSoon = () => {
    dirty = true
    soonRequested = true
    if (asyncWriteInFlight) return
    // Em backoff de falha, respeita o atraso já agendado.
    if (consecutiveFailures > 0 && persistTimer) return
    const delayMs = resolvePersistSoonDelayMs(lastExportMs)
    if (persistTimer) {
      if (persistTimerDueAt <= Date.now() + delayMs) return
      clearTimeout(persistTimer)
      persistTimer = null
    }
    armPersistTimer(delayMs)
  }

  flushPendingPersist = flush
  requestPersistSoonImpl = persistSoon

  return {
    exec(sql: string) {
      database.run(sql)
      schedulePersist()
    },
    prepare(sql: string): Stmt {
      return {
        run(...params: unknown[]) {
          database.run(sql, params as never[])
          schedulePersist()
        },
        get(...params: unknown[]) {
          const stmt = database.prepare(sql)
          try {
            stmt.bind(params as never[])
            return stmt.step() ? (stmt.getAsObject() as Record<string, unknown>) : undefined
          } finally {
            stmt.free()
          }
        },
        all(...params: unknown[]) {
          const stmt = database.prepare(sql)
          try {
            stmt.bind(params as never[])
            const rows: Record<string, unknown>[] = []
            while (stmt.step()) {
              rows.push(stmt.getAsObject() as Record<string, unknown>)
            }
            return rows
          } finally {
            stmt.free()
          }
        },
      }
    },
    // Agrupa os flush explícitos no mesmo debounce das escritas SQL.
    // flushDatabasePersist() ainda grava na hora ao sair.
    persist: schedulePersist,
  }
}

function ensureWorkspaceDirs(workspaceRoot: string) {
  const dirs = [
    workspaceRoot,
    path.join(workspaceRoot, 'skills'),
    path.join(workspaceRoot, 'projects'),
    path.join(workspaceRoot, 'memory'),
  ]
  for (const dir of dirs) fs.mkdirSync(dir, { recursive: true })
}
