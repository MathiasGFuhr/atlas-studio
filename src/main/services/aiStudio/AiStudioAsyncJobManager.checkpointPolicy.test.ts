import os from 'node:os'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'

let activeDb: AppDatabase | null = null
const flushOptsSeen: Array<boolean | 'immediate' | undefined> = []

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => os.tmpdir(),
  getDatabasePath: () => path.join(os.tmpdir(), 'atlas-checkpoint-policy-test.db'),
}))

vi.mock('./dbMutationSerializer', async (importOriginal) => {
  const original = await importOriginal<typeof import('./dbMutationSerializer')>()
  return {
    ...original,
    withSerializedDbMutation: <T,>(fn: () => T | Promise<T>, opts: { flush?: boolean | 'immediate' } = {}) => {
      flushOptsSeen.push(opts.flush)
      return original.withSerializedDbMutation(fn, opts)
    },
  }
})

import {
  AiStudioAsyncJobManager,
  BROADCAST_JOB_CHECKPOINTS,
  MAX_PERSISTED_JOB_CHECKPOINTS,
  appendBoundedCheckpoint,
  isProgressOnlyCheckpoint,
  toBroadcastJobRecord,
} from './AiStudioAsyncJobManager'
import { createIsolatedTestDb } from './aiStudioTestDb'

async function newJob(manager: AiStudioAsyncJobManager, suffix: string) {
  return manager.createOrResumeJob({
    requestId: `req_${suffix}`,
    ownerUserId: 'local_default',
    projectId: 'proj_1',
    runId: 'run_1',
    toolName: 'comfy_lipsync',
    sceneNumber: 3,
  })
}

describe('AiStudioAsyncJobManager — política de checkpoints', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    flushOptsSeen.length = 0
  })

  it('appendBoundedCheckpoint preserva o primeiro checkpoint e os mais recentes', () => {
    let list = [{ step: 'job_created', atIso: 't0', progressPercent: 0 }]
    for (let i = 1; i <= 200; i += 1) {
      list = appendBoundedCheckpoint(list, { step: `poll_${i}`, atIso: `t${i}`, progressPercent: i / 2 })
    }
    expect(list).toHaveLength(MAX_PERSISTED_JOB_CHECKPOINTS)
    expect(list[0].step).toBe('job_created')
    expect(list[1].step).toBe(`poll_${200 - (MAX_PERSISTED_JOB_CHECKPOINTS - 2)}`)
    expect(list.at(-1)?.step).toBe('poll_200')
  })

  it('isProgressOnlyCheckpoint distingue progresso de transições/terminais/providerJobId', () => {
    const cur = { status: 'awaiting_provider' as const, providerJobId: 'p1' }
    expect(isProgressOnlyCheckpoint(cur, {})).toBe(true)
    expect(isProgressOnlyCheckpoint(cur, { status: 'awaiting_provider', providerJobId: 'p1' })).toBe(true)
    expect(isProgressOnlyCheckpoint(cur, { status: 'downloading' })).toBe(false)
    expect(isProgressOnlyCheckpoint(cur, { providerJobId: 'p2' })).toBe(false)
    expect(isProgressOnlyCheckpoint({ status: 'running', providerJobId: null }, { providerJobId: 'p1' })).toBe(false)
    expect(isProgressOnlyCheckpoint({ status: 'failed', providerJobId: null }, {})).toBe(false)
  })

  it('progresso usa flush:false; transição de status e 1º providerJobId mantêm flush padrão', async () => {
    const manager = new AiStudioAsyncJobManager()
    const job = await newJob(manager, 'policy')
    flushOptsSeen.length = 0

    await manager.recordCheckpoint({ jobId: job.jobId, status: 'running', checkpoint: 'started', progressPercent: 5, stageLabel: 'Iniciando' })
    await manager.recordCheckpoint({ jobId: job.jobId, checkpoint: 'poll', progressPercent: 10, stageLabel: 'Polling' })
    await manager.recordCheckpoint({ jobId: job.jobId, checkpoint: 'submitted', progressPercent: 12, stageLabel: 'Enviado', providerJobId: 'prov_1' })
    await manager.recordCheckpoint({ jobId: job.jobId, checkpoint: 'poll', progressPercent: 20, stageLabel: 'Polling', providerJobId: 'prov_1' })
    await manager.recordCheckpoint({ jobId: job.jobId, status: 'running', checkpoint: 'poll', progressPercent: 30, stageLabel: 'Polling' })

    expect(flushOptsSeen).toEqual([undefined, false, undefined, false, false])
    const fresh = manager.getJob(job.jobId)!
    expect(fresh.status).toBe('running')
    expect(fresh.providerJobId).toBe('prov_1')
    expect(fresh.progressPercent).toBe(30)
  })

  it('escala para flush durável quando o estado em memória ficou desatualizado', async () => {
    const manager = new AiStudioAsyncJobManager()
    const job = await newJob(manager, 'stale')
    await manager.recordCheckpoint({ jobId: job.jobId, status: 'running', checkpoint: 'started', progressPercent: 5, stageLabel: 'x' })
    // Outro escritor muda o status direto no banco (cache em memória ainda diz 'running').
    activeDb!.prepare(`UPDATE ai_studio_async_jobs SET status = 'awaiting_provider' WHERE job_id = ?`).run(job.jobId)
    flushOptsSeen.length = 0
    await manager.recordCheckpoint({ jobId: job.jobId, status: 'running', checkpoint: 'back', progressPercent: 6, stageLabel: 'y' })
    // 1ª chamada com flush:false (prévia), depois o pedido de group commit padrão para a transição real.
    expect(flushOptsSeen).toEqual([false, undefined])
    expect(manager.getJob(job.jobId)!.status).toBe('running')
  })

  it('limita checkpoints persistidos, mantém job_created e nunca perde status/providerJobId/erro/resultado', async () => {
    const manager = new AiStudioAsyncJobManager()
    const job = await newJob(manager, 'cap')
    await manager.recordCheckpoint({ jobId: job.jobId, status: 'awaiting_provider', checkpoint: 'submitted', progressPercent: 10, stageLabel: 'Enviado', providerJobId: 'prov_cap' })
    for (let i = 0; i < 150; i += 1) {
      await manager.recordCheckpoint({ jobId: job.jobId, checkpoint: `poll_${i}`, progressPercent: 10 + i * 0.5, stageLabel: 'Polling' })
    }
    const mid = manager.getJob(job.jobId)!
    expect(mid.checkpoints).toHaveLength(MAX_PERSISTED_JOB_CHECKPOINTS)
    expect(mid.checkpoints[0].step).toBe('job_created')
    expect(mid.checkpoints.at(-1)?.step).toBe('poll_149')
    expect(mid.providerJobId).toBe('prov_cap')
    expect(mid.status).toBe('awaiting_provider')

    await manager.failJob({ jobId: job.jobId, errorCode: 'E_X', errorMessage: 'falhou', recoverable: true })
    const failed = manager.getJob(job.jobId)!
    expect(failed.status).toBe('interrupted_recoverable')
    expect(failed.errorCode).toBe('E_X')
    expect(failed.providerJobId).toBe('prov_cap')
    expect(failed.checkpoints).toHaveLength(MAX_PERSISTED_JOB_CHECKPOINTS)
    expect(failed.checkpoints[0].step).toBe('job_created')

    await manager.completeJob({ jobId: job.jobId, result: { file: 'a.mp4' } })
    const done = manager.getJob(job.jobId)!
    expect(done.status).toBe('completed')
    expect(done.result).toEqual({ file: 'a.mp4' })
    expect(done.checkpoints.at(-1)?.step).toBe('job_completed')
    expect(done.checkpoints[0].step).toBe('job_created')
  })

  it('registro retornado por recordCheckpoint é idêntico ao relido do banco', async () => {
    const manager = new AiStudioAsyncJobManager()
    const job = await newJob(manager, 'roundtrip')
    const returned = await manager.recordCheckpoint({ jobId: job.jobId, status: 'running', checkpoint: 'c1', progressPercent: 33.333, stageLabel: 'L', detail: 'd' })
    expect(returned).toEqual(manager.getJob(job.jobId))
  })

  it('broadcast IPC leva só os últimos checkpoints, preservando os demais campos', () => {
    const checkpoints = Array.from({ length: 40 }, (_, i) => ({ step: `s${i}`, atIso: `t${i}`, progressPercent: i }))
    const job = {
      jobId: 'j', requestId: 'r', ownerUserId: 'o', projectId: 'p', runId: 'run', toolName: 't',
      targetRefId: null, sceneNumber: 1, providerJobId: 'prov', status: 'failed' as const,
      progressPercent: 40, stageLabel: 'Falhou', lastCheckpoint: 's39', checkpoints,
      result: { a: 1 }, errorCode: 'E', errorMessage: 'm', cancelRequestedAt: null, reconciledAt: null,
      createdAt: 'c', updatedAt: 'u',
    }
    const slim = toBroadcastJobRecord(job)
    expect(slim.checkpoints).toHaveLength(BROADCAST_JOB_CHECKPOINTS)
    expect(slim.checkpoints.at(-1)?.step).toBe('s39')
    expect({ ...slim, checkpoints: [] }).toEqual({ ...job, checkpoints: [] })
    expect(job.checkpoints).toHaveLength(40)
  })
})
