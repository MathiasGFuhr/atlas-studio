import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../../db/database'
import { migrateSchema } from '../../../db/migrations'

const require = createRequire(import.meta.url)
const initSqlJs = require('sql.js') as typeof import('sql.js')

let activeDb: AppDatabase | null = null
let persistCount = 0

vi.mock('../../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
}))

vi.mock('../../../paths', () => ({
  getUserDataPath: () => os.tmpdir(),
}))

import { projectRepository } from '../../../repositories/projectRepository'
import { flowVideoRepository } from '../../../repositories/flowVideoRepository'
import { flowImagesRegistry, invalidateFlowImagesCache } from '../../../repositories/flowImagesRegistry'
import { FlowVideoQueueService } from './FlowVideoQueueService'
import { FlowPilotHttpProvider } from './FlowPilotHttpProvider'

const BASE_TABLES = `
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    project_type TEXT NOT NULL DEFAULT 'music',
    folder_path TEXT,
    channel_id TEXT,
    workspace TEXT NOT NULL DEFAULT 'music',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
    avatar_path TEXT NOT NULL DEFAULT '', niche_id TEXT, youtube_url TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT '#35e58b', active INTEGER NOT NULL DEFAULT 1,
    folder_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS channel_videos (
    id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', thumbnail_path TEXT NOT NULL DEFAULT '',
    scheduled_date TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'colocando',
    script_id TEXT, title_score REAL, title_analysis TEXT, title_analyzed_at TEXT,
    project_folder_path TEXT, project_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS niches (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, default_language TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '', skill_path TEXT NOT NULL,
    scripts_path TEXT NOT NULL DEFAULT '', memory_path TEXT NOT NULL,
    thumbnail TEXT, active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS scripts (
    id TEXT PRIMARY KEY, niche_id TEXT NOT NULL, title TEXT NOT NULL,
    topic TEXT NOT NULL, language TEXT NOT NULL, content TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL, folder_path TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS music_tracks (
    id TEXT PRIMARY KEY, project_id TEXT, channel_id TEXT, name TEXT NOT NULL,
    original_path TEXT NOT NULL, preview_path TEXT NOT NULL, duration REAL NOT NULL DEFAULT 0,
    cut_mode TEXT NOT NULL DEFAULT 'automatico', cuts_json TEXT NOT NULL DEFAULT '[]',
    captions_json TEXT NOT NULL DEFAULT '[]', captions_language TEXT,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS quick_prompts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'custom',
    text TEXT NOT NULL, tab_id TEXT, project_id TEXT, is_public INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`

async function createBenchDb(): Promise<AppDatabase> {
  const SQL = await initSqlJs({
    locateFile: () => require.resolve('sql.js/dist/sql-wasm.wasm'),
  })
  const raw = new SQL.Database()
  raw.run(BASE_TABLES)
  const db: AppDatabase = {
    exec(sql: string) {
      raw.run(sql)
    },
    prepare(sql: string) {
      return {
        run(...params: unknown[]) {
          raw.run(sql, params as never[])
        },
        get(...params: unknown[]) {
          const stmt = raw.prepare(sql)
          stmt.bind(params as never[])
          const row = stmt.step() ? (stmt.getAsObject() as Record<string, unknown>) : undefined
          stmt.free()
          return row
        },
        all(...params: unknown[]) {
          const stmt = raw.prepare(sql)
          stmt.bind(params as never[])
          const rows: Record<string, unknown>[] = []
          while (stmt.step()) rows.push(stmt.getAsObject() as Record<string, unknown>)
          stmt.free()
          return rows
        },
      }
    },
    persist() {
      persistCount += 1
    },
    close() {
      raw.close()
    },
  }
  migrateSchema(db, os.tmpdir())
  return db
}

function pct(values: number[], p: number): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const idx = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
  return Number(sorted[idx]!.toFixed(2))
}

/**
 * Critérios de desempenho EXPLÍCITOS do benchmark (executado sob demanda: `ATLAS_RUN_PERF_BENCHMARKS=1`).
 * São orçamentos de latência medidos sobre a mediana/p95 de repetições, nunca timeouts inflados. Valores medidos em
 * máquina ociosa: listProjectSummaries p50 ≈ 4 ms; snapshot (100 cenas/500 assets) p50 ≈ 23 ms, p95 ≈ 190 ms;
 * capabilities full cold ≈ 515 ms (inclui 350 ms de /doctor simulado); capabilities warm ≈ 0 ms.
 */
const PERF_BUDGETS = {
  listProjectSummariesP50Ms: 25,
  listProjectSummariesP95Ms: 120,
  workspaceSnapshotP50Ms: 120,
  workspaceSnapshotP95Ms: 700,
  capabilitiesWarmP95Ms: 5,
  capabilitiesFullColdMs: 1500,
} as const

const RUN_PERF_BENCHMARKS = process.env.ATLAS_RUN_PERF_BENCHMARKS === '1'

interface FixtureScale {
  projects: number
  refs: number
  scenes: number
  assetsPerScene: number
  /** Latência simulada das rotas HTTP do FlowPilot (somente o benchmark usa valores realistas). */
  simulateHttpLatency: boolean
}

const DETERMINISTIC_SCALE: FixtureScale = {
  projects: 4,
  refs: 12,
  scenes: 12,
  assetsPerScene: 5,
  simulateHttpLatency: false,
}
const BENCHMARK_SCALE: FixtureScale = {
  projects: 10,
  refs: 50,
  scenes: 100,
  assetsPerScene: 5,
  simulateHttpLatency: true,
}

async function runFlowPerfScenario(scale: FixtureScale) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-prof-'))
  activeDb = await createBenchDb()
  try {
    const refPaths: string[] = []
    const pngBytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    ])
    for (let r = 0; r < scale.refs; r++) {
      const rp = path.join(tmpDir, `ref-${r}.png`)
      fs.writeFileSync(rp, Buffer.concat([pngBytes, Buffer.from(`ref-${r}`)]))
      refPaths.push(rp)
    }

    const projects: string[] = []
    for (let p = 0; p < scale.projects; p++) {
      const folder = path.join(tmpDir, `proj-${p}`)
      fs.mkdirSync(folder, { recursive: true })
      const created = projectRepository.create({
        name: `Projeto Flow ${p + 1}`,
        projectType: 'music',
        workspace: 'flow',
        projectFolderPath: folder,
      })
      projects.push(created.id)
    }

    const mainProjectId = projects[0]!
    for (let r = 0; r < scale.refs; r++) {
      flowImagesRegistry.registerImage({
        projectId: mainProjectId,
        localPath: refPaths[r]!,
        name: `Ref ${r}`,
        tagKey: r < 4 ? ['cantor', 'banda', 'cenario', 'microfone'][r]! : `ref${r}`,
        type: 'cantor',
        origin: 'flow_tag',
        approvalStatus: 'approved',
        reusable: true,
      })
    }

    const batch = flowVideoRepository.createBatch({
      projectId: mainProjectId,
      title: `Lote Stress ${scale.scenes} Cenas`,
      mode: 'image_then_animate',
      providerId: 'mock',
    })
    const entries = Array.from({ length: scale.scenes }, (_, idx) => ({
      sceneNumber: idx + 1,
      mode: 'image_then_animate' as const,
      imagePrompt: `[cantor] cena ${idx + 1} em estúdio escuro`,
      motionPrompt: `Zoom lento cena ${idx + 1}`,
    }))
    const populated = flowVideoRepository.importScenes(batch.id, entries)!

    const sampleAssetFile = path.join(tmpDir, 'sample-asset.png')
    fs.writeFileSync(sampleAssetFile, pngBytes)
    for (const sc of populated.scenes) {
      for (let a = 0; a < scale.assetsPerScene; a++) {
        flowVideoRepository.createAsset({
          projectId: mainProjectId,
          batchId: batch.id,
          sceneId: sc.id,
          jobId: null,
          kind: a < scale.assetsPerScene - 1 ? 'generated_image' : 'animated_video',
          filePath: sampleAssetFile,
          mimeType: a < scale.assetsPerScene - 1 ? 'image/png' : 'video/mp4',
          fileSize: 2048,
          isMock: true,
          approvalStatus: a === 0 ? 'approved' : 'pending',
        })
      }
    }

    const planQueries = {
      batches_by_project: `EXPLAIN QUERY PLAN SELECT * FROM flow_video_batches WHERE project_id = '${mainProjectId}' ORDER BY updated_at DESC`,
      scenes_by_batch: `EXPLAIN QUERY PLAN SELECT * FROM flow_video_scenes WHERE batch_id = '${batch.id}' AND deleted_at IS NULL ORDER BY sort_order ASC, scene_number ASC`,
      assets_by_batch: `EXPLAIN QUERY PLAN SELECT * FROM flow_video_assets WHERE batch_id = '${batch.id}' AND deleted_at IS NULL ORDER BY version ASC, created_at ASC`,
      jobs_by_batch: `EXPLAIN QUERY PLAN SELECT * FROM flow_video_jobs WHERE batch_id = '${batch.id}' ORDER BY created_at DESC`,
      known_asset_path: `EXPLAIN QUERY PLAN SELECT 1 FROM flow_video_assets WHERE LOWER(file_path) = 'd:\\\\x.png' LIMIT 1`,
      images_meta_project: `EXPLAIN QUERY PLAN SELECT * FROM flow_images_meta WHERE project_id = '${mainProjectId}'`,
      images_meta_lookup: `EXPLAIN QUERY PLAN SELECT * FROM flow_images_meta WHERE project_id = '${mainProjectId}' AND LOWER(local_path) = 'd:\\\\x.png'`,
      trashed_scenes: `EXPLAIN QUERY PLAN SELECT s.* FROM flow_video_scenes s WHERE s.project_id = '${mainProjectId}' AND s.deleted_at IS NOT NULL ORDER BY s.deleted_at DESC`,
      trashed_assets: `EXPLAIN QUERY PLAN SELECT a.* FROM flow_video_assets a WHERE a.project_id = '${mainProjectId}' AND a.deleted_at IS NOT NULL ORDER BY a.deleted_at DESC`,
    }
    const plans: Record<string, string[]> = {}
    for (const [k, sql] of Object.entries(planQueries)) {
      const rows = activeDb.prepare(sql).all() as Array<{ detail?: string }>
      plans[k] = rows.map((r) => r.detail || JSON.stringify(r))
    }

    const httpCounts: Record<string, number> = {}
    const delay = (ms: number) =>
      scale.simulateHttpLatency ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve()
    const fpProvider = new FlowPilotHttpProvider(
      () => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'tok-test' }),
      {
        fetchImpl: async (input, init) => {
          const u = new URL(String(input))
          const key = `${init?.method ?? 'GET'} ${u.pathname}`
          httpCounts[key] = (httpCounts[key] ?? 0) + 1
          if (u.pathname === '/health') {
            await delay(4)
            return new Response(JSON.stringify({ ok: true, version: '0.1.5' }), { status: 200 })
          }
          if (u.pathname === '/config') {
            await delay(4)
            return new Response(JSON.stringify({ acceptUploadRights: false }), { status: 200 })
          }
          if (u.pathname === '/doctor') {
            await delay(350)
            return new Response(JSON.stringify({ chromeRunning: true, connected: true, signedIn: true }), { status: 200 })
          }
          if (u.pathname === '/models') {
            await delay(60)
            return new Response(JSON.stringify([{ name: 'Veo 3.1 - Fast', kind: 'video', ratios: ['16:9', '9:16'], durations: [8], resolutions: ['720p'] }]), { status: 200 })
          }
          if (u.pathname === '/projects') {
            await delay(60)
            return new Response(JSON.stringify([{ id: 'fp-1', title: 'Flow 1', url: 'https://labs.google/fx' }]), { status: 200 })
          }
          if (u.pathname === '/credits') {
            await delay(40)
            return new Response(JSON.stringify({ monthTotal: 20, maxCreditsPerJob: 50, monthlyCreditLimit: 1000, remaining: 980 }), { status: 200 })
          }
          return new Response('{}', { status: 200 })
        },
      },
    )

    const svc = new FlowVideoQueueService({ baseOutputRoot: tmpDir })
    ;(svc as unknown as { flowpilotProvider: FlowPilotHttpProvider }).flowpilotProvider = fpProvider
    activeDb.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('flow_video_provider', 'flowpilot')`).run()

    persistCount = 0
    const listTimes: number[] = []
    let listCount = 0
    for (let i = 0; i < 15; i++) {
      const t0 = performance.now()
      const res = svc.listProjectSummaries()
      listTimes.push(performance.now() - t0)
      if (i === 0) listCount = res.length
    }

    const syncTimes: number[] = []
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now()
      flowImagesRegistry.syncProjectImagesIfStale(mainProjectId, 5_000)
      syncTimes.push(performance.now() - t0)
    }

    const wsTimes: number[] = []
    let wsSceneCount = 0
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now()
      const ws = await svc.getWorkspaceSnapshot(mainProjectId, batch.id)
      wsTimes.push(performance.now() - t0)
      if (i === 0) {
        wsSceneCount =
          (ws as { activeBatch?: { scenes?: unknown[] } | null } | null)?.activeBatch?.scenes?.length ?? 0
      }
    }
    const persistDuringReads = persistCount

    const capsQuickT0 = performance.now()
    const quickCaps = await fpProvider.capabilities({ forceRefresh: true, probeMode: 'quick' })
    const capsQuickColdMs = Number((performance.now() - capsQuickT0).toFixed(2))
    const quickHttpCounts = { ...httpCounts }

    const capsFullT0 = performance.now()
    await fpProvider.capabilities({ forceRefresh: true, probeMode: 'full' })
    const capsFullColdMs = Number((performance.now() - capsFullT0).toFixed(2))

    const httpBeforeWarm = JSON.stringify(httpCounts)
    const capsWarmTimes: number[] = []
    for (let i = 0; i < 10; i++) {
      const t0 = performance.now()
      await fpProvider.capabilities({ probeMode: 'quick' })
      capsWarmTimes.push(performance.now() - t0)
    }
    const warmCallsHitNetwork = JSON.stringify(httpCounts) !== httpBeforeWarm

    return {
      populatedScenes: populated.scenes.length,
      listCount,
      wsSceneCount,
      quickConnected: quickCaps.connected,
      quickHttpCounts,
      httpCounts,
      plans,
      persistDuringReads,
      warmCallsHitNetwork,
      listTimes,
      syncTimes,
      wsTimes,
      capsQuickColdMs,
      capsFullColdMs,
      capsWarmTimes,
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  }
}

describe('Atlas Flow Performance — estrutura determinística (independe da carga da máquina)', () => {
  afterEach(() => {
    invalidateFlowImagesCache()
    activeDb?.close()
    activeDb = null
  })

  it('usa índices (sem SCAN), não persiste durante leituras e o cache quente não toca a rede', async () => {
    const m = await runFlowPerfScenario(DETERMINISTIC_SCALE)
    expect(m.populatedScenes).toBe(DETERMINISTIC_SCALE.scenes)
    expect(m.wsSceneCount).toBe(DETERMINISTIC_SCALE.scenes)
    expect(m.listCount).toBeGreaterThanOrEqual(1)
    expect(m.quickConnected).toBe(true)
    expect(m.quickHttpCounts['POST /doctor'] ?? 0).toBe(0)
    expect(m.persistDuringReads).toBe(0)
    expect(m.warmCallsHitNetwork).toBe(false)
    for (const [queryName, detailLines] of Object.entries(m.plans)) {
      const joined = detailLines.join(' | ')
      expect(joined, `Expected index usage for ${queryName}: ${joined}`).toMatch(/USING.*INDEX|SEARCH/)
      expect(joined, `Unexpected full table SCAN for ${queryName}: ${joined}`).not.toMatch(/\bSCAN\b/)
    }
  })
})

/**
 * Benchmark de desempenho (100 cenas + 500 assets + 50 refs). Sujeito à carga da máquina: roda SOB DEMANDA
 * (`ATLAS_RUN_PERF_BENCHMARKS=1 node node_modules/vitest/vitest.mjs run FlowPerfBenchmark`), em máquina ociosa, e
 * falha apenas se os orçamentos explícitos de `PERF_BUDGETS` forem excedidos. O timeout cobre o seeding do cenário
 * (centenas de inserções) e não afrouxa nenhum critério medido.
 */
describe.skipIf(!RUN_PERF_BENCHMARKS)('Atlas Flow Performance Benchmark (sob demanda, com orçamentos explícitos)', () => {
  afterEach(() => {
    invalidateFlowImagesCache()
    activeDb?.close()
    activeDb = null
  })

  it(
    'respeita os orçamentos de latência com 100 cenas, 500 assets e 50 refs',
    async () => {
      const m = await runFlowPerfScenario(BENCHMARK_SCALE)
      const profile = {
        listProjectSummaries: { p50: pct(m.listTimes, 50), p95: pct(m.listTimes, 95) },
        syncProjectImagesWarm: { p50: pct(m.syncTimes.slice(1), 50), p95: pct(m.syncTimes.slice(1), 95) },
        workspaceSnapshot: { p50: pct(m.wsTimes, 50), p95: pct(m.wsTimes, 95) },
        capabilitiesQuickColdMs: m.capsQuickColdMs,
        capabilitiesFullColdMs: m.capsFullColdMs,
        capabilitiesWarm: { p50: pct(m.capsWarmTimes, 50), p95: pct(m.capsWarmTimes, 95) },
        budgets: PERF_BUDGETS,
      }
      console.log('[FLOW_PERF_PROFILE]', JSON.stringify(profile, null, 2))
      expect(profile.listProjectSummaries.p50).toBeLessThanOrEqual(PERF_BUDGETS.listProjectSummariesP50Ms)
      expect(profile.listProjectSummaries.p95).toBeLessThanOrEqual(PERF_BUDGETS.listProjectSummariesP95Ms)
      expect(profile.workspaceSnapshot.p50).toBeLessThanOrEqual(PERF_BUDGETS.workspaceSnapshotP50Ms)
      expect(profile.workspaceSnapshot.p95).toBeLessThanOrEqual(PERF_BUDGETS.workspaceSnapshotP95Ms)
      expect(profile.capabilitiesWarm.p95).toBeLessThanOrEqual(PERF_BUDGETS.capabilitiesWarmP95Ms)
      expect(profile.capabilitiesFullColdMs).toBeLessThanOrEqual(PERF_BUDGETS.capabilitiesFullColdMs)
    },
    120_000,
  )
})
