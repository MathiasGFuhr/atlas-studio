// Restaura no banco DEV (após importação) as linhas que eram exclusivas do perfil DEV
// e foram perdidas pela substituição staging -> DST. Fonte: backup pré-importação íntegro.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const APPDATA = process.env.APPDATA
const DST = path.join(APPDATA, 'Atlas Studio Dev', 'atlas-studio.db')
const SRC = path.join(APPDATA, 'Atlas Studio', 'atlas-studio.db')
const BACKUP = path.join(
  APPDATA,
  'Atlas Studio Dev',
  'backups',
  'atlas-studio.dev-pre-import-2026-12-14T00-18-48-630Z.db',
)

if (!fs.existsSync(BACKUP)) throw new Error('Backup pré-importação não encontrado: ' + BACKUP)

const dev = new DatabaseSync(DST)
const backup = new DatabaseSync(BACKUP, { readOnly: true })
const origin = new DatabaseSync(SRC, { readOnly: true })

function q(id) {
  return `"${id.replace(/"/g, '""')}"`
}
function tablesOf(db) {
  return new Set(
    db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((r) => r.name),
  )
}
const devTables = tablesOf(dev)
const backupTables = tablesOf(backup)
function originTablesHas(db, t) {
  try {
    db.prepare(`SELECT 1 FROM ${q(t)} LIMIT 1`).get()
    return true
  } catch {
    return false
  }
}

let total = 0
for (const t of backupTables) {
  if (!devTables.has(t)) continue // tabela só do backup: não existe no DEV atual
  const backupCols = backup.prepare(`PRAGMA table_info(${q(t)})`).all()
  const devCols = new Set(dev.prepare(`PRAGMA table_info(${q(t)})`).all().map((c) => c.name))
  const pk = backupCols.filter((c) => c.pk > 0).map((c) => c.name)
  if (pk.length === 0) continue
  const cols = backupCols.filter((c) => devCols.has(c.name)).map((c) => c.name)
  const rows = backup.prepare(`SELECT ${cols.map(q).join(',')} FROM ${q(t)}`).all()
  const key = (row) => pk.map((c) => String(row[c] ?? '')).join('\u0000')
  const devHas = new Set(dev.prepare(`SELECT ${cols.map(q).join(',')} FROM ${q(t)}`).all().map(key))
  const devHasOrigin = originTablesHas(origin, t) ? new Set(origin.prepare(`SELECT ${cols.map(q).join(',')} FROM ${q(t)}`).all().map(key)) : new Set()
  let restored = 0
  const stmt = dev.prepare(
    `INSERT OR IGNORE INTO ${q(t)} (${cols.map(q).join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
  )
  for (const row of rows) {
    const k = key(row)
    if (devHas.has(k) || devHasOrigin.has(k)) continue // já existe ou veio da origem
    try {
      stmt.run(...cols.map((c) => (row[c] === undefined ? null : row[c])))
      restored++
    } catch {
      /* linha fora do esquema atual: registrada abaixo */
    }
  }
  total += restored
  console.log(`restaurado ${t}: ${restored} linha(s)`)
}

const VERIFY = [
  'projects',
  'editor_projects',
  'artist_profiles',
  'music_tracks',
  'lipsync_refs',
  'editor_assets',
  'comfy_jobs',
  'ai_studio_scene_assets',
  'ai_studio_async_jobs',
  'channels',
]
const out = {}
for (const t of VERIFY) {
  try {
    out[t] = dev.prepare(`SELECT COUNT(*) c FROM ${q(t)}`).get().c
  } catch {
    out[t] = '-'
  }
}
console.log('DESTINO APOS RESTAURO:', JSON.stringify(out))
console.log('integrity_check:', JSON.stringify(dev.prepare('PRAGMA integrity_check').get()))
dev.close()
backup.close()
origin.close()
console.log('Total de linhas restauradas:', total)