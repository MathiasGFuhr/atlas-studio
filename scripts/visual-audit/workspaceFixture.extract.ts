/**
 * Extrai, de uma CÓPIA do banco SQLite, o Hub e os snapshots de workspace do AI Studio exatamente como o
 * processo principal os entrega ao renderer (`listHubData` / `getWorkspaceSnapshot`), para a prévia de auditoria.
 *
 * Garantias: banco carregado em memória (nada é gravado de volta); rede bloqueada no processo inteiro (fetch,
 * http/https, net) — nenhum FlowPilot, RunPod ou Google Flow é contatado; nenhum lote/fila é iniciado.
 */
import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import { createRequire } from 'node:module'
import { it, vi } from 'vitest'
import type { AppDatabase } from '../../src/main/db/database'

const blocked = (what: string) => () => {
  throw new Error(`[visual-audit] rede bloqueada (${what})`)
}
globalThis.fetch = blocked('fetch') as never
http.request = blocked('http.request') as never
http.get = blocked('http.get') as never
https.request = blocked('https.request') as never
https.get = blocked('https.get') as never
net.connect = blocked('net.connect') as never
net.createConnection = blocked('net.createConnection') as never

let activeDb: AppDatabase | null = null
vi.mock('../../src/main/db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
  getUserDataPath: () => process.env.ATLAS_USER_DATA_DIR,
}))

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js') as typeof import('sql.js')

it('extract AI Studio hub + workspaces from a DB copy', async () => {
  const dbCopy = process.env.AUDIT_DB_COPY
  const out = process.env.AUDIT_FIXTURE_OUT
  if (!dbCopy || !out) throw new Error('AUDIT_DB_COPY e AUDIT_FIXTURE_OUT são obrigatórios')
  if (/AtlasStudio-Piloto|Roaming[\\/]+Atlas Studio/i.test(dbCopy)) throw new Error('Use uma CÓPIA do banco, nunca o original')

  const SQL = await initSqlJs({ locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm') })
  const raw = new SQL.Database(fs.readFileSync(dbCopy))
  activeDb = {
    exec: (sql: string) => void raw.run(sql),
    prepare: (sql: string) => ({
      run: (...p: unknown[]) => void raw.run(sql, p as never[]),
      get: (...p: unknown[]) => {
        const s = raw.prepare(sql)
        s.bind(p as never[])
        const row = s.step() ? (s.getAsObject() as Record<string, unknown>) : undefined
        s.free()
        return row
      },
      all: (...p: unknown[]) => {
        const s = raw.prepare(sql)
        s.bind(p as never[])
        const rows: Record<string, unknown>[] = []
        while (s.step()) rows.push(s.getAsObject() as Record<string, unknown>)
        s.free()
        return rows
      },
    }),
    persist() {},
  } as unknown as AppDatabase

  const { migrateSchema } = await import('../../src/main/db/migrations')
  migrateSchema(activeDb)
  const { AiStudioProductionOrchestrator } = await import('../../src/main/services/aiStudio/AiStudioProductionOrchestrator')
  const orch = new AiStudioProductionOrchestrator({
    flowModelsProbeProvider: {
      getHealth: async () => ({ ok: false }) as never,
      capabilities: async () => ({}) as never,
      getCredits: async () => null as never,
    },
    flowCapabilitiesCacheFilePath: null,
  })

  const owners = (activeDb.prepare('SELECT DISTINCT owner_user_id AS o FROM ai_studio_runs').all() as { o: string }[])
    .map((r) => r.o)
    .filter(Boolean)
  const hubs: Record<string, unknown> = {}
  const workspaces: Record<string, unknown> = {}
  const errors: Record<string, string> = {}
  for (const owner of owners) {
    hubs[owner] = orch.listHubData(owner)
    const runs = activeDb.prepare('SELECT id FROM ai_studio_runs WHERE owner_user_id = ?').all(owner) as { id: string }[]
    for (const { id } of runs) {
      try {
        workspaces[id] = orch.getWorkspaceSnapshot(id, owner)
      } catch (e) {
        errors[id] = e instanceof Error ? e.message : String(e)
      }
    }
  }
  // Canais e biblioteca de artistas (identidade visual por canal)
  const { channelRepository } = await import('../../src/main/repositories/channelRepository')
  const channels = channelRepository.list().map((c) => ({ ...c, videoCount: 0 }))
  const artistIdentities: unknown[] = []
  const artistWorkspaces: Record<string, unknown> = {}
  for (const owner of owners) {
    try {
      artistIdentities.push(...(orch.listArtistIdentitySummaries(owner) as unknown[]))
    } catch (e) {
      errors[`artists:${owner}`] = e instanceof Error ? e.message : String(e)
    }
    for (const c of channels) {
      try {
        artistWorkspaces[c.id] = orch.getArtistIdentityWorkspace(c.id, owner)
      } catch (e) {
        errors[`artist:${c.id}`] = e instanceof Error ? e.message : String(e)
      }
    }
  }
  fs.writeFileSync(
    out,
    JSON.stringify(
      { extractedAt: new Date().toISOString(), owners, hubs, workspaces, channels, artistIdentities, artistWorkspaces, errors },
      null,
      1,
    ),
  )
  console.log('[visual-audit] owners', owners.length, 'workspaces', Object.keys(workspaces).length, 'errors', errors)
})
