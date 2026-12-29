import fs from 'node:fs'
import path from 'node:path'
import { flushDatabasePersist, getDb } from '../../db/database'
import { rememberMoves, type PathMove } from './movedPaths'

const MAX_JSON_BYTES = 50 * 1024 * 1024
const escapeRegex = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Igual ao `lower()` do SQLite, que só conhece ASCII. */
const asciiLower = (text: string) => text.replace(/[A-Z]/g, (c) => c.toLowerCase())
const jsonText = (text: string) => JSON.stringify(text).slice(1, -1)

/** O mesmo caminho como ele aparece guardado: puro, dentro de JSON (uma ou duas vezes), com barras normais e em URL. */
function spellings({ from, to }: PathMove): PathMove[] {
  const forms = [(p: string) => p, jsonText, (p: string) => jsonText(jsonText(p)), (p: string) => p.replace(/\\/g, '/'), encodeURIComponent]
  const seen = new Map<string, string>()
  for (const form of forms) if (!seen.has(form(from))) seen.set(form(from), form(to))
  return [...seen].map(([a, b]) => ({ from: a, to: b }))
}

function rewriter(moves: readonly PathMove[]) {
  const all = moves.flatMap(spellings).map((m) => ({
    needle: asciiLower(m.from),
    // Só o caminho inteiro ou algo dentro dele: "Graça" não pode mudar "Graça 2".
    pattern: new RegExp(`${escapeRegex(m.from)}(?=[\\\\/"&]|%5C|%2F|$)`, 'gi'),
    to: m.to,
  }))
  return {
    needles: [...new Set(all.map((m) => m.needle))],
    apply: (text: string) => all.reduce((out, m) => out.replace(m.pattern, () => m.to), text),
  }
}

function rewriteDatabase(moves: readonly PathMove[]): void {
  const db = getDb(), { needles, apply } = rewriter(moves)
  const quote = (name: string) => `"${name.replace(/"/g, '""')}"`
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => String(t.name))
  db.exec('BEGIN')
  try {
    for (const table of tables) {
      const columns = db.prepare(`PRAGMA table_info(${quote(table)})`).all()
        .filter((c) => !/INT|REAL|BLOB|NUM/i.test(String(c.type))).map((c) => String(c.name))
      if (!columns.length) continue
      const match = columns.flatMap((c) => needles.map(() => `instr(lower(${quote(c)}), ?) > 0`)).join(' OR ')
      const rows = db.prepare(`SELECT rowid AS _atlas_row, ${columns.map(quote).join(', ')} FROM ${quote(table)} WHERE ${match}`).all(...columns.flatMap(() => needles))
      for (const row of rows) for (const column of columns) {
        const value = row[column]
        if (typeof value !== 'string') continue
        const next = apply(value)
        if (next !== value) db.prepare(`UPDATE ${quote(table)} SET ${quote(column)} = ? WHERE rowid = ?`).run(next, row._atlas_row)
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
  // Grava na hora: os arquivos já mudaram de lugar e o banco não pode lembrar do caminho antigo.
  db.persist()
  flushDatabasePersist()
}

function rewriteJsonFiles(root: string, apply: (text: string) => string): void {
  let entries: fs.Dirent[]
  try { entries = fs.readdirSync(root, { withFileTypes: true }) } catch { return }
  for (const entry of entries) {
    const full = path.join(root, entry.name)
    if (entry.isDirectory()) { rewriteJsonFiles(full, apply); continue }
    if (!entry.isFile() || !/\.json(\.bak)?$/i.test(entry.name)) continue
    try {
      if (fs.statSync(full).size > MAX_JSON_BYTES) continue
      const text = fs.readFileSync(full, 'utf8'), next = apply(text)
      if (next === text) continue
      const temp = `${full}.movendo`
      fs.writeFileSync(temp, next)
      fs.renameSync(temp, full)
    } catch { /* um arquivo ilegível não desfaz a mudança dos outros */ }
  }
}

/** Atualiza no banco e nos JSON tudo o que apontava para as pastas movidas. */
export function rewriteStoredPaths(moves: readonly PathMove[], jsonRoots: readonly string[] = []): void {
  if (!moves.length) return
  rewriteDatabase(moves)
  const { apply } = rewriter(moves)
  for (const root of jsonRoots) rewriteJsonFiles(root, apply)
  rememberMoves(moves)
}

/** Primeiro nome livre: "Nome", "Nome (2)"… */
export function freePath(target: string, directory = false): string {
  const { dir, base } = path.parse(target), ext = directory ? '' : path.extname(base), stem = ext ? base.slice(0, -ext.length) : base
  let candidate = target
  for (let i = 2; fs.existsSync(candidate); i += 1) candidate = path.join(dir, `${stem} (${i})${ext}`)
  return candidate
}

/** Move um arquivo ou pasta para dentro de outra, sem sobrescrever, e anota a mudança em `moves`. */
export function moveInto(source: string, folder: string, moves: PathMove[]): void {
  const target = freePath(path.join(folder, path.basename(source)), fs.statSync(source).isDirectory())
  fs.renameSync(source, target)
  moves.push({ from: source, to: target })
}

/** Junta uma pasta em outra e apaga a que ficou vazia. `moves` vale mesmo se um arquivo em uso parar no meio. */
export function mergeFolder(from: string, to: string, moves: PathMove[] = []): void {
  fs.mkdirSync(to, { recursive: true })
  for (const entry of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, entry.name), target = path.join(to, entry.name)
    if (entry.isDirectory() && fs.existsSync(target) && fs.statSync(target).isDirectory()) mergeFolder(source, target, moves)
    else moveInto(source, to, moves)
  }
  fs.rmdirSync(from)
}
