import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it, vi } from 'vitest'

/**
 * Group commit assíncrono do banco: `requestDatabasePersistSoon` grava no disco sem o caminho
 * síncrono (export + fsync + rename bloqueando a thread principal), e o serializador de mutações
 * usa esse caminho no fim da janela do group commit. `flush: 'immediate'` continua síncrono.
 */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-db-persist-soon-'))
const dbPath = path.join(root, 'user-data', 'atlas-soon.db')
let currentDbPath = dbPath

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => process.cwd(),
    getPath: () => path.join(root, 'user-data'),
  },
}))

vi.mock('../paths', async (importOriginal) => {
  const original = await importOriginal<typeof import('../paths')>()
  return {
    ...original,
    getUserDataPath: () => path.join(root, 'user-data'),
    getDatabasePath: () => currentDbPath,
  }
})

import {
  flushDatabasePersist,
  getDatabasePersistMetrics,
  getDb,
  initDatabase,
  requestDatabasePersistSoon,
  resetDatabasePersistMetricsForTests,
} from './database'
import {
  drainPendingDbMutations,
  withSerializedDbMutation,
} from '../services/aiStudio/dbMutationSerializer'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function waitFor(predicate: () => boolean, timeoutMs = 3_000) {
  const startedAt = Date.now()
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error('timeout aguardando condição')
    await sleep(10)
  }
}

function fileHasMarker(marker: string): boolean {
  return fs.existsSync(dbPath) && fs.readFileSync(dbPath).includes(Buffer.from(marker))
}

describe('database — gravação assíncrona em breve (group commit)', () => {
  afterAll(() => {
    try {
      fs.rmSync(root, { recursive: true, force: true })
    } catch {
      /* Windows pode segurar o arquivo; diretório é temporário */
    }
  })

  it('requestDatabasePersistSoon grava no disco sem chamar o flush síncrono', async () => {
    await initDatabase(path.join(root, 'workspace'))
    const db = getDb()
    db.exec('CREATE TABLE IF NOT EXISTS soon_probe (id INTEGER PRIMARY KEY, marker TEXT NOT NULL)')
    flushDatabasePersist()

    resetDatabasePersistMetricsForTests()
    db.prepare('INSERT INTO soon_probe (marker) VALUES (?)').run('marker-soon-001')
    expect(requestDatabasePersistSoon()).toBe(true)
    // Não grava de forma síncrona dentro da chamada.
    expect(getDatabasePersistMetrics().writeToDiskCount).toBe(0)

    await waitFor(() => fileHasMarker('marker-soon-001'))
    // O arquivo troca de nome um instante antes de a gravação ser contada.
    await waitFor(() => getDatabasePersistMetrics().writeToDiskCount >= 1)
  })

  it("'immediate' com falha no disco: a gravação é refeita sozinha, sem depender de outra escrita", async () => {
    const write = vi.spyOn(fs, 'writeSync').mockImplementation(() => { throw new Error('ENOSPC: no space left on device') })
    try {
      await withSerializedDbMutation(
        () => { getDb().prepare('INSERT INTO soon_probe (marker) VALUES (?)').run('marker-retry-001') },
        { flush: 'immediate' },
      )
    } finally {
      write.mockRestore()
    }
    expect(fileHasMarker('marker-retry-001')).toBe(false)
    await waitFor(() => fileHasMarker('marker-retry-001'))
  })

  it('várias chamadas seguidas viram uma única gravação', async () => {
    const db = getDb()
    await sleep(50)
    resetDatabasePersistMetricsForTests()
    for (let i = 0; i < 20; i += 1) {
      db.prepare('INSERT INTO soon_probe (marker) VALUES (?)').run(`marker-burst-${i}`)
      requestDatabasePersistSoon()
    }
    await waitFor(() => fileHasMarker('marker-burst-19'))
    await sleep(50)
    expect(getDatabasePersistMetrics().writeToDiskCount).toBeLessThanOrEqual(2)
  })

  it('o group commit do serializador termina no disco e o flush imediato continua síncrono', async () => {
    const db = getDb()
    await withSerializedDbMutation(() => {
      db.prepare('INSERT INTO soon_probe (marker) VALUES (?)').run('marker-group-commit')
    })
    await waitFor(() => fileHasMarker('marker-group-commit'))

    await withSerializedDbMutation(
      () => {
        db.prepare('INSERT INTO soon_probe (marker) VALUES (?)').run('marker-immediate')
      },
      { flush: 'immediate' },
    )
    // Gravado antes de a promessa resolver.
    expect(fileHasMarker('marker-immediate')).toBe(true)
    await drainPendingDbMutations()
  })

  it('persistência adiada continua no arquivo original ao abrir outro perfil SQLite', async () => {
    const original = getDb()
    original.prepare('INSERT INTO soon_probe (marker) VALUES (?)').run('profile-one-pending')
    requestDatabasePersistSoon()
    const second = path.join(root, 'profile-two', 'atlas-soon.db')
    currentDbPath = second
    try {
      await initDatabase(path.join(root, 'second-workspace'))
      getDb().exec('CREATE TABLE IF NOT EXISTS profile_two_probe (id TEXT PRIMARY KEY)')
      getDb().prepare('INSERT INTO profile_two_probe VALUES (?)').run('profile-two-only')
      flushDatabasePersist()
      await waitFor(() => fileHasMarker('profile-one-pending'))
      expect(fs.readFileSync(second).includes(Buffer.from('profile-two-only'))).toBe(true)
      expect(fs.readFileSync(second).includes(Buffer.from('profile-one-pending'))).toBe(false)
      expect(fs.readFileSync(dbPath).includes(Buffer.from('profile-two-only'))).toBe(false)
    } finally {
      currentDbPath = dbPath
    }
  })

})
