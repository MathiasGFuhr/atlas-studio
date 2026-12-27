import fs from 'node:fs'
import path from 'node:path'
import { Worker } from 'node:worker_threads'
import type { DatabaseBackupStatus } from '../../shared/types'
import { getDatabasePath } from '../paths'
import { settingsRepository } from '../repositories/settingsRepository'
import { logger } from '../services/logging/logger'
import { isBackupSettingEnabled } from './backup'

const BACKUP_EVERY_MS = 3 * 24 * 60 * 60_000
const KEEP_BACKUPS = 3
const FIRST_CHECK_MS = 5 * 60_000
const CHECK_EVERY_MS = 3 * 60 * 60_000
const FILE_PATTERN = /^Atlas-backup-.*\.zip$/

const README = `BACKUP DO ATLAS STUDIO

O que tem aqui: atlas-studio.db, o banco com projetos, textos, cenas, agenda, artistas, financeiro e configurações.
O que não tem: vídeos, imagens e músicas (continuam nas pastas do computador) e as chaves de acesso, por segurança.

Como voltar para este backup:
1. Feche o Atlas Studio.
2. Aperte Windows + R, digite %APPDATA%\\Atlas Studio e aperte Enter.
3. Renomeie o arquivo atlas-studio.db que está lá para atlas-studio-antigo.db (não apague).
4. Extraia o atlas-studio.db deste zip para essa pasta.
5. Abra o Atlas e cadastre de novo, em Configurações, a chave da RunPod e as outras chaves que você usa.
`

/**
 * Roda fora da tela principal. Trabalha só em uma cópia: o banco em uso é apenas lido.
 * Mantido como texto porque o build do Electron gera um arquivo único.
 */
const WORKER = String.raw`
const fs = require('node:fs'), path = require('node:path'), zlib = require('node:zlib')
const { DatabaseSync } = require('node:sqlite')
const { workerData: w, parentPort } = require('node:worker_threads')
const copy = path.join(w.dir, '.copia-' + w.stamp + '.db'), slim = path.join(w.dir, '.enxuto-' + w.stamp + '.db')
const remove = (file) => { for (const f of [file, file + '-journal', file + '-wal', file + '-shm']) fs.rmSync(f, { force: true }) }
const opened = []
const open = (file, options) => { const db = new DatabaseSync(file, options); opened.push(db); return db }
const strip = (value) => {
  if (Array.isArray(value)) return value.map(strip)
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, strip(v)]))
  return typeof value === 'string' && value.length > 5000 && value.startsWith('data:image') ? '' : value
}
try {
  for (let attempt = 0; ; attempt += 1) {
    const before = fs.statSync(w.source)
    fs.writeFileSync(copy, fs.readFileSync(w.source))
    const after = fs.statSync(w.source)
    if (before.mtimeMs === after.mtimeMs && before.size === after.size) break
    if (attempt >= 4) throw new Error('O banco estava sendo gravado. O Atlas tenta de novo mais tarde.')
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1500)
  }
  const db = open(copy, {})
  db.exec('PRAGMA foreign_keys=OFF; PRAGMA journal_mode=MEMORY; BEGIN')
  const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name))
  for (const [table, column] of [['flow_attempts', 'settings_snapshot_json'], ['flow_commands', 'payload_json']]) {
    if (!tables.has(table) || !db.prepare('PRAGMA table_info(' + table + ')').all().some((c) => c.name === column)) continue
    const update = db.prepare('UPDATE ' + table + ' SET ' + column + ' = ? WHERE rowid = ?')
    const read = db.prepare('SELECT ' + column + ' AS value FROM ' + table + ' WHERE rowid = ?')
    for (const { id } of db.prepare('SELECT rowid AS id FROM ' + table + ' WHERE length(' + column + ') > 50000').all()) {
      try { update.run(JSON.stringify(strip(JSON.parse(read.get(id).value))), id) } catch { /* linha fora do formato: fica como está */ }
    }
  }
  for (const table of ['settings', 'app_settings']) {
    if (!tables.has(table)) continue
    for (const { key } of db.prepare('SELECT key FROM ' + table).all()) {
      if (/enc$|auth(:|$)|token|secret|password|api_?key/i.test(key)) db.prepare('DELETE FROM ' + table + ' WHERE key = ?').run(key)
    }
  }
  db.exec('COMMIT')
  db.exec("VACUUM INTO '" + slim.replace(/'/g, "''") + "'")
  db.close()
  const check = open(slim, { readOnly: true })
  const result = check.prepare('PRAGMA quick_check').get()
  check.close()
  if (Object.values(result)[0] !== 'ok') throw new Error('A cópia do banco não passou na verificação.')

  const parts = [], central = []
  let offset = 0
  const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(n); return b }
  const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32LE(n >>> 0); return b }
  const now = new Date()
  const time = u16((now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1))
  const date = u16(((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate())
  for (const [name, data] of [['LEIA-ME.txt', Buffer.from('\ufeff' + w.readme.replace(/\n/g, '\r\n'), 'utf8')], ['atlas-studio.db', fs.readFileSync(slim)]]) {
    const packed = zlib.deflateRawSync(data, { level: 7 }), file = Buffer.from(name)
    const head = Buffer.concat([u16(20), u16(0), u16(8), time, date, u32(zlib.crc32(data)), u32(packed.length), u32(data.length), u16(file.length), u16(0)])
    parts.push(u32(0x04034b50), head, file, packed)
    central.push(Buffer.concat([u32(0x02014b50), u16(20), head, u16(0), u16(0), u16(0), u32(0), u32(offset), file]))
    offset += 30 + file.length + packed.length
  }
  const directory = Buffer.concat(central)
  const end = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(central.length), u16(central.length), u32(directory.length), u32(offset), u16(0)])
  fs.writeFileSync(w.target + '.parcial', Buffer.concat([...parts, directory, end]))
  fs.renameSync(w.target + '.parcial', w.target)
  remove(copy); remove(slim)
  parentPort.postMessage({ ok: true })
} catch (error) {
  for (const db of opened) try { db.close() } catch { /* já fechado */ }
  fs.rmSync(w.target + '.parcial', { force: true })
  remove(copy); remove(slim)
  parentPort.postMessage({ ok: false, error: error && error.message ? error.message : String(error) })
}
`

function listBackups(dir: string): Array<{ path: string; createdAt: number; size: number }> {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((name) => FILE_PATTERN.test(name)).map((name) => {
    const file = path.join(dir, name)
    const stat = fs.statSync(file)
    return { path: file, createdAt: stat.mtimeMs, size: stat.size }
  }).sort((a, b) => b.createdAt - a.createdAt)
}

/** Cópia compactada do banco a cada 3 dias; guarda as 3 mais novas. */
export class AutomaticBackupService {
  private running: Promise<void> | null = null
  private lastError: string | null = null
  private timers: Array<ReturnType<typeof setTimeout>> = []

  constructor(private readonly deps: { source: () => string; enabled: () => boolean; now?: () => number }) {}

  private get dir(): string {
    return path.join(path.dirname(this.deps.source()), 'backups', 'automaticos')
  }

  status(): DatabaseBackupStatus {
    const files = listBackups(this.dir)
    const last = files[0]
    return {
      folder: this.dir,
      enabled: this.deps.enabled(),
      running: this.running !== null,
      lastAt: last ? new Date(last.createdAt).toISOString() : null,
      lastSizeBytes: last?.size ?? null,
      count: files.length,
      nextAt: last ? new Date(last.createdAt + BACKUP_EVERY_MS).toISOString() : null,
      error: this.lastError,
    }
  }

  start(): void {
    if (process.env.VITEST === 'true') return
    const check = () => void this.runIfDue().catch(() => undefined)
    const first = setTimeout(check, FIRST_CHECK_MS)
    const every = setInterval(check, CHECK_EVERY_MS)
    first.unref?.()
    every.unref?.()
    this.timers = [first, every]
  }

  stop(): void {
    for (const timer of this.timers) clearTimeout(timer)
    this.timers = []
  }

  async runIfDue(): Promise<boolean> {
    const last = listBackups(this.dir)[0]
    if (!this.deps.enabled() || (last && (this.deps.now?.() ?? Date.now()) - last.createdAt < BACKUP_EVERY_MS)) return false
    await this.run()
    return true
  }

  async run(): Promise<DatabaseBackupStatus> {
    this.running ??= this.create().finally(() => { this.running = null })
    await this.running
    return this.status()
  }

  private async create(): Promise<void> {
    fs.mkdirSync(this.dir, { recursive: true })
    // Restos de uma cópia interrompida no meio (computador desligado).
    for (const name of fs.readdirSync(this.dir)) if (/^\.(copia|enxuto)-.*\.db|\.zip\.parcial$/.test(name)) fs.rmSync(path.join(this.dir, name), { force: true })
    const stamp = new Date().toLocaleString('sv-SE').replace(' ', '_').replace(/:/g, '-')
    const target = path.join(this.dir, `Atlas-backup-${stamp}.zip`)
    try {
      await new Promise<void>((resolve, reject) => {
        const worker = new Worker(WORKER, { eval: true, workerData: { source: this.deps.source(), dir: this.dir, target, stamp, readme: README } })
        worker.once('message', (result: { ok: boolean; error?: string }) => (result.ok ? resolve() : reject(new Error(result.error))))
        worker.once('error', reject)
        worker.once('exit', () => reject(new Error('A cópia do banco foi interrompida.')))
        worker.unref()
      })
      this.lastError = null
      for (const old of listBackups(this.dir).slice(KEEP_BACKUPS)) fs.rmSync(old.path, { force: true })
      logger.info('database.backup.done', { sizeBytes: fs.statSync(target).size })
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      logger.warn('database.backup.failed', { error: this.lastError })
      throw error
    }
  }
}

export const automaticBackupService = new AutomaticBackupService({
  source: getDatabasePath,
  enabled: () => isBackupSettingEnabled(settingsRepository.get().backupEnabled),
})
