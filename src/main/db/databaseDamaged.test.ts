import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

/** Um arquivo de banco vazio ou cortado nunca vira um banco novo por cima: os projetos sumiriam sem aviso. */
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-db-danificado-'))
let dbPath = path.join(root, 'atlas.db')

vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => process.cwd(), getPath: () => root } }))
vi.mock('../paths', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../paths')>()),
  getUserDataPath: () => root,
  getDatabasePath: () => dbPath,
}))

import { flushDatabasePersist, getDb, initDatabase } from './database'

afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

describe('database — arquivo danificado', () => {
  it('abre um arquivo íntegro já existente', async () => {
    await initDatabase(root)
    getDb().prepare('INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)').run('marca', 'x'.repeat(20_000))
    getDb().persist()
    flushDatabasePersist()
    await initDatabase(root)
    expect(getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get('marca')).toBeTruthy()
  })

  it.each([
    ['vazio', () => Buffer.alloc(0)],
    ['cortado no meio', () => fs.readFileSync(path.join(root, 'atlas.db')).subarray(0, 8192)],
    ['que não é um banco', () => Buffer.alloc(4096, 7)],
  ])('recusa um arquivo %s e o deixa como está', async (_nome, conteudo) => {
    const bytes = Buffer.from(conteudo())
    dbPath = path.join(root, `danificado-${bytes.length}-${bytes[0] ?? 'n'}.db`)
    fs.writeFileSync(dbPath, bytes)
    await expect(initDatabase(root)).rejects.toThrow(/banco de dados.*danificado.*backup/is)
    expect(fs.readFileSync(dbPath).equals(bytes)).toBe(true)
    dbPath = path.join(root, 'atlas.db')
  })
})
