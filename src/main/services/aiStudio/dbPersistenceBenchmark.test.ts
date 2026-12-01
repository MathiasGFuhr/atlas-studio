import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { afterAll, describe, expect, it, vi } from 'vitest'

/**
 * BENCHMARK LOCAL SIMULADO (não é medição de produção).
 * Banco sql.js real (database.ts + migrações) gravado num diretório temporário, inflado com linhas de
 * enchimento até ~8–9 MB (tamanho do banco piloto em 30/11/2026). Simula as escritas de checkpoint de
 * UM ciclo de geração de imagem (3 transições de status + 15 checkpoints de progresso) com:
 *  - política ANTIGA: cada mutação faz flush integral imediato (`{ flush: 'immediate' }`), checkpoints sem limite;
 *  - política NOVA: `recordCheckpoint` atual (group commit em transições, debounce em progresso, limite de 60).
 * Mede exports integrais reais (`getDatabasePersistMetrics`) e os contadores do serializador.
 */

const benchRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-db-persist-bench-'))
const benchDbPath = path.join(benchRoot, 'user-data', 'atlas-bench.db')

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => process.cwd(),
    getPath: () => path.join(benchRoot, 'user-data'),
  },
}))

vi.mock('../../paths', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../paths')>()
  return {
    ...original,
    getUserDataPath: () => path.join(benchRoot, 'user-data'),
    getDatabasePath: () => benchDbPath,
  }
})

import {
  flushDatabasePersist,
  getDatabasePersistMetrics,
  getDb,
  initDatabase,
  resetDatabasePersistMetricsForTests,
} from '../../db/database'
import {
  drainPendingDbMutations,
  getDbMutationSerializerMetrics,
  resetDbMutationSerializerMetricsForTests,
  withSerializedDbMutation,
} from './dbMutationSerializer'
import {
  AiStudioAsyncJobManager,
  type AiStudioAsyncJobCheckpoint,
  type AiStudioAsyncJobStatus,
} from './AiStudioAsyncJobManager'

const TARGET_DB_BYTES = 8.5 * 1024 * 1024
const PROGRESS_CHECKPOINTS = 15

type Step = { status?: AiStudioAsyncJobStatus; providerJobId?: string; checkpoint: string; progress: number; label: string }

function imageCycleSteps(tag: string): Step[] {
  const steps: Step[] = [{ status: 'running', checkpoint: 'dispatch_started', progress: 2, label: 'Iniciando' }]
  for (let i = 0; i < 7; i += 1) steps.push({ checkpoint: `prepare_${i}`, progress: 3 + i, label: 'Preparando prompt/referências' })
  steps.push({ status: 'awaiting_provider', providerJobId: `prov_${tag}`, checkpoint: 'provider_submitted', progress: 12, label: 'Aguardando provedor' })
  for (let i = 0; i < PROGRESS_CHECKPOINTS - 7; i += 1) steps.push({ checkpoint: 'provider_polling', progress: 15 + i * 8, label: 'Gerando imagem' })
  steps.push({ status: 'downloading', checkpoint: 'download_started', progress: 95, label: 'Baixando resultado' })
  return steps
}

/** Réplica fiel do recordCheckpoint ANTIGO (checkpoints sem limite, relê o job) com flush imediato. */
async function oldRecordCheckpoint(manager: AiStudioAsyncJobManager, jobId: string, s: Step) {
  return withSerializedDbMutation(
    () => {
      const current = manager.getJob(jobId)!
      const now = new Date().toISOString()
      const entry: AiStudioAsyncJobCheckpoint = { step: s.checkpoint, atIso: now, progressPercent: s.progress }
      getDb()
        .prepare(
          `UPDATE ai_studio_async_jobs
           SET status = ?, progress_percent = ?, stage_label = ?, last_checkpoint = ?,
               checkpoints_json = ?, provider_job_id = ?, updated_at = ?
           WHERE job_id = ?`,
        )
        .run(
          s.status ?? current.status,
          s.progress,
          s.label,
          s.checkpoint,
          JSON.stringify([...current.checkpoints, entry]),
          s.providerJobId ?? current.providerJobId,
          now,
          jobId,
        )
      return manager.getJob(jobId)
    },
    { flush: 'immediate' },
  )
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function settle() {
  await drainPendingDbMutations()
  await sleep(400) // > debounce de 250 ms do database.ts: deixa gravar o que ficou só no debounce
}

async function runScenario(policy: 'old' | 'new', paceMs: number, manager: AiStudioAsyncJobManager, tag: string) {
  const job = await manager.createOrResumeJob({
    requestId: `bench_${policy}_${tag}`,
    ownerUserId: 'local_default',
    projectId: 'proj_bench',
    runId: 'run_bench',
    toolName: 'flow_image',
    sceneNumber: 1,
  })
  await settle()
  resetDatabasePersistMetricsForTests()
  resetDbMutationSerializerMetricsForTests()
  const startedAt = performance.now()
  for (const s of imageCycleSteps(`${policy}_${tag}`)) {
    if (policy === 'old') await oldRecordCheckpoint(manager, job.jobId, s)
    else {
      await manager.recordCheckpoint({
        jobId: job.jobId,
        status: s.status,
        providerJobId: s.providerJobId,
        checkpoint: s.checkpoint,
        progressPercent: s.progress,
        stageLabel: s.label,
      })
    }
    if (paceMs > 0) await sleep(paceMs)
  }
  const loopMs = performance.now() - startedAt
  await settle()
  const persist = getDatabasePersistMetrics()
  const serializer = getDbMutationSerializerMetrics()
  const final = manager.getJob(job.jobId)!
  return {
    policy,
    paceMs,
    fullExportsToDisk: persist.writeToDiskCount,
    totalPersistMs: Math.round(persist.totalPersistMs),
    maxPersistMs: Math.round(persist.maxPersistMs),
    dbBytes: persist.lastDbByteSize,
    serializerFlushCalls: serializer.flushesExecuted,
    serializerImmediate: serializer.flushesImmediate,
    serializerCoalesced: serializer.flushesCoalesced,
    loopMs: Math.round(loopMs),
    finalStatus: final.status,
    finalProviderJobId: final.providerJobId,
  }
}

describe('SIMULATED LOCAL BENCHMARK — persistência sql.js por ciclo de geração de imagem', () => {
  afterAll(() => {
    try {
      fs.rmSync(benchRoot, { recursive: true, force: true })
    } catch {
      /* Windows pode segurar o arquivo; diretório é temporário */
    }
  })

  it('política nova faz menos exports integrais do banco que a antiga (flush imediato por mutação)', async () => {
    expect(path.resolve(benchDbPath).startsWith(path.resolve(os.tmpdir()))).toBe(true)
    await initDatabase(path.join(benchRoot, 'workspace'))
    const db = getDb()

    // Enchimento até ~8,5 MB (dados pseudoaleatórios, sem compressão possível).
    db.exec('CREATE TABLE IF NOT EXISTS bench_filler (id INTEGER PRIMARY KEY, payload TEXT NOT NULL)')
    const rowBytes = 4096
    const rows = Math.ceil(TARGET_DB_BYTES / (rowBytes + 64))
    db.exec('BEGIN')
    const insert = db.prepare('INSERT INTO bench_filler (payload) VALUES (?)')
    for (let i = 0; i < rows; i += 1) insert.run(randomBytes(rowBytes / 2).toString('hex'))
    db.exec('COMMIT')
    flushDatabasePersist()
    const baseBytes = getDatabasePersistMetrics().lastDbByteSize
    expect(baseBytes).toBeGreaterThan(7.5 * 1024 * 1024)

    const manager = new AiStudioAsyncJobManager()
    const results = [
      await runScenario('old', 0, manager, 'burst'),
      await runScenario('new', 0, manager, 'burst'),
      await runScenario('old', 300, manager, 'paced'),
      await runScenario('new', 300, manager, 'paced'),
    ]

    console.log(
      `\n[SIMULATED LOCAL BENCHMARK — not production data] DB ≈ ${(baseBytes / 1024 / 1024).toFixed(2)} MB, ` +
        `cycle = 3 status transitions + ${PROGRESS_CHECKPOINTS} progress checkpoints` +
        `\n  burst = back-to-back writes; paced = 300 ms between writes (> 250 ms debounce, stand-in for 15 s polling)`,
    )
    console.table(results)

    const [oldBurst, newBurst, oldPaced, newPaced] = results
    expect(oldBurst.fullExportsToDisk).toBeGreaterThanOrEqual(18)
    expect(newBurst.fullExportsToDisk).toBeLessThan(oldBurst.fullExportsToDisk)
    expect(newPaced.fullExportsToDisk).toBeLessThanOrEqual(oldPaced.fullExportsToDisk)
    for (const r of results) {
      expect(r.finalStatus).toBe('downloading')
      expect(r.finalProviderJobId).toBe(`prov_${r.policy}_${r.paceMs > 0 ? 'paced' : 'burst'}`)
    }
  }, 180_000)
})
