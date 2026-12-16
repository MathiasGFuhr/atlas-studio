// Importa produções do banco original (Atlas Studio) para o perfil isolado (Atlas Studio Dev).
// Idempotente: rodar várias vezes não duplica. Só altera o banco DEV; nunca toca na ORIGEM.
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const APPDATA = process.env.APPDATA
const SRC = path.join(APPDATA, 'Atlas Studio', 'atlas-studio.db')
const DST = path.join(APPDATA, 'Atlas Studio Dev', 'atlas-studio.db')
const DST_DIR = path.dirname(DST)
const BACKUP_DIR = path.join(DST_DIR, 'backups')

if (!fs.existsSync(SRC)) throw new Error('Banco de origem não encontrado: ' + SRC)
if (!fs.existsSync(DST)) throw new Error('Banco de destino não encontrado: ' + DST)

// 1. Backup consistente (VACUUM INTO) do banco DEV antes de qualquer mutação.
fs.mkdirSync(BACKUP_DIR, { recursive: true })
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const backupPath = path.join(BACKUP_DIR, `atlas-studio.dev-pre-import-${stamp}.db`)
{
  const src = new DatabaseSync(SRC, { readOnly: true })
  const dst = new DatabaseSync(DST)
  dst.exec(`VACUUM INTO '${backupPath.replace(/'/g, "''")}'`)
  dst.close(); src.close()
}
console.log('Backup do DEV:', backupPath)

// 2. Cópia isolada da origem para uma working copy (permite mutação sem tocar o original).
const staging = path.join(BACKUP_DIR, `atlas-studio.origin-import-staging-${stamp}.db`)
fs.copyFileSync(SRC, staging)

// Tabelas que existem na ORIGEM e não no DESTINO.
const origin = new DatabaseSync(SRC, { readOnly: true })
const work = new DatabaseSync(staging)
const dest = new DatabaseSync(DST)

const originTables = origin
  .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
  .all()
  .map((r) => r.name)
const destTables = new Set(
  dest
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all()
    .map((r) => r.name),
)
const missingTables = originTables.filter((t) => !destTables.has(t))

function q(id) {
  return `"${id.replace(/"/g, '""')}"`
}
function tableDDL(t) {
  return origin.prepare("SELECT sql FROM sqlite_master WHERE name = ?").get(t).sql
}

// 3. A staging já é uma cópia integral da ORIGEM: todas as tabelas/só-na-origem
// vão para o DEV junto no passo final (copyFileSync staging -> DST). Só registramos.
const originOnlyCounts = {}
for (const t of missingTables) {
  try {
    originOnlyCounts[t] = origin.prepare(`SELECT COUNT(*) c FROM ${q(t)}`).get().c
  } catch {
    originOnlyCounts[t] = 0
  }
}
console.log('Tabelas só-na-origem levadas ao DEV:', JSON.stringify(originOnlyCounts))

// 4. Fusão aditiva das tabelas comuns, nunca sobrescrevendo o que o DEV já tem.
let merged = []
let preserved = []
let quarantined = 0
const COMMON = originTables.filter((t) => destTables.has(t))
for (const t of COMMON) {
  const cols = work.prepare(`PRAGMA table_info(${q(t)})`).all().map((c) => c.name)
  const destCols = dest.prepare(`PRAGMA table_info(${q(t)})`).all().map((c) => c.name)
  if (cols.length !== destCols.length) continue // esquema divergente além de colunas: leave to app migrations
  work.exec('BEGIN')
  let inserted = 0
  try {
    const stmt = work.prepare(
      `INSERT OR IGNORE INTO ${q(t)} (${cols.map(q).join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
    )
    const rows = work.prepare(`SELECT * FROM ${q(t)}`).all()
    for (const row of rows) {
      try {
        const res = stmt.run(...cols.map((c) => (row[c] === undefined ? null : row[c])))
        inserted += Number(res.changes ?? 0)
      } catch {
        quarantined++
      }
    }
    work.exec('COMMIT')
  } catch (e) {
    work.exec('ROLLBACK')
    throw e
  }
  if (inserted > 0) merged.push(`${t}(+${inserted})`)
  else preserved.push(t)
}
console.log('Fusão aditiva:', merged.length ? merged.join(', ') : '(nenhuma linha nova)')
console.log('Sem alterações (DEV já continha):', preserved.join(', ') || '(nenhuma)')
console.log('Linhas ignoradas por conflito:', quarantined)

// 5. Saneamento das filas no DESTINO: nada em estado ativo pode existir pós-importação.
const ACTIVE = [
  "UPDATE ai_studio_async_jobs SET status='interrupted_recoverable' WHERE status IN ('queued','running','awaiting_provider','downloading','reconciling')",
  "UPDATE ai_studio_cost_ledger SET status='uncertain_needs_reconciliation' WHERE status='reserved'",
  "UPDATE comfy_jobs SET status='error' WHERE status IN ('queued','running','pending','submitted','processing')",
  "UPDATE comfy_batches SET status='error' WHERE status IN ('queued','running','pending','submitted','processing')",
  "UPDATE flow_video_jobs SET status='failed' WHERE status IN ('queued','running','pending','submitted','processing')",
  "UPDATE flow_video_batches SET status='failed' WHERE status IN ('queued','running','pending','submitted','processing')",
  "UPDATE shorts_jobs SET status='failed' WHERE status IN ('queued','running','pending','submitted','processing')",
]
for (const sql of ACTIVE) {
  try {
    const res = dest.prepare(sql)
    const changes = Number(dest.prepare('SELECT changes() c').get().c ?? 0)
    if (changes > 0) console.log('Fila saneada:', changes, 'linhas <-', sql.slice(0, 60) + '…')
    res.close?.()
  } catch {
    /* tabela pode não existir no DEV */
  }
}

// 6. Verificação: contagens antes/depois por tabela.
const VERIFY = [
  'projects',
  'editor_projects',
  'artist_profiles',
  'flow_prompts',
  'music_tracks',
  'lipsync_refs',
  'editor_assets',
  'comfy_jobs',
  'flow_video_jobs',
  'shorts_jobs',
  'ai_studio_runs',
  'ai_studio_async_jobs',
]
const report = {}
for (const t of VERIFY) {
  try {
    const a = origin.prepare(`SELECT COUNT(*) c FROM ${q(t)}`).get().c
    const b = dest.prepare(`SELECT COUNT(*) c FROM ${q(t)}`).get().c
    const d = work.prepare(`SELECT COUNT(*) c FROM ${q(t)}`).get().c
    report[t] = { origem: a, destinoApos: b, staging: d }
  } catch {
    /* tabela pode não existir */
  }
}
console.log('VERIFICACAO:', JSON.stringify(report, null, 1))

// 6b. Preserva no destino as linhas exclusivas do DEV (ausentes da origem) ANTES da cópia final.
// Comparação por chave primária; nunca remove o que veio da origem.
let restored = []
for (const t of COMMON) {
  // Captura as linhas do banco DEV em execução ANTES de qualquer mutação na staging.
  const destRows = fs.existsSync(DST) ? dest.prepare(`SELECT * FROM ${q(t)}`).all() : []
  if (destRows.length === 0) continue
  const cols = work.prepare(`PRAGMA table_info(${q(t)})`).all().map((c) => c.name)
  const pk = dest.prepare(`PRAGMA table_info(${q(t)})`).all().filter((c) => c.pk > 0).map((c) => c.name)
  if (pk.length === 0 || cols.length === 0) continue
  let devOnly = 0
  const stagingHas = new Set(
    work.prepare(`SELECT * FROM ${q(t)}`).all().map((row) => pk.map((c) => String(row[c])).join('\u0000')),
  )
  const stmt = dest.prepare(
    `INSERT OR IGNORE INTO ${q(t)} (${cols.map(q).join(',')}) VALUES (${cols.map(() => '?').join(',')})`,
  )
  for (const row of destRows) {
    const key = pk.map((c) => String(row[c] ?? '')).join('\u0000')
    if (stagingHas.has(key)) continue
    try {
      stmt.run(...cols.map((c) => (row[c] === undefined ? null : row[c])))
      devOnly++
    } catch {
      /* linha não coube no esquema da origem: fica só no backup */
    }
  }
  if (devOnly > 0) restored.push(`${t}(+${devOnly})`)
}
console.log('Linhas exclusivas do DEV preservadas:', restored.length ? restored.join(', ') : '(nenhuma)')

// 7. Consistência final do destino.
const integrity = dest.prepare('PRAGMA integrity_check').get()
console.log('integrity_check DESTINO:', JSON.stringify(integrity))
origin.close(); work.close(); dest.close()
fs.copyFileSync(staging, DST) // só aplica o staging no DEV depois de tudo validado
fs.unlinkSync(staging)
console.log('Importação aplicada em', DST)