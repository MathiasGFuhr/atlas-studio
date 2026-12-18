import { EventEmitter } from 'node:events'
import { AsyncLocalStorage } from 'node:async_hooks'
import vm from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { applyQueueConcurrencyPatch, applyRealDriverConcurrencyPatch } from './flowPilotConcurrencyPatch'

const queue = `export class JobQueue extends EventEmitter {
    constructor(jobs, run) {
        super();
        this.tasks = [];
        this.store = { listQueued: () => jobs.filter(j => j.status === "queued"), get: id => jobs.find(j => j.id === id) };
        this.run = run;
    }
    change(id, patch) { return Object.assign(this.store.get(id), patch); }
    async runJob(queued) {
        const job = queued;
        const progress = (status) => {
                this.change(job.id, { status });
        };
        progress("running");
        await this.run(job);
        progress("completed");
    }
    schedule() {}
    stop() { this.stopped = true; }
}`

describe('Fila real injetada no FlowPilot', () => {
  it.each(['video', 'image'] as const)('despacha três jobs de %s e repõe a vaga assim que uma termina', async (type) => {
    const patched = applyQueueConcurrencyPatch(queue)
    expect(patched.matched).toBe(true)
    const ctx = vm.createContext({
      EventEmitter, setTimeout, clearTimeout, setInterval, clearInterval, setImmediate,
      process: { env: { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' } },
      __atlasFlowPilotConcurrency: { maxConcurrency: 3, sameProjectImageConcurrency: 3, sameProjectVideoConcurrency: 3 },
      __atlasFlowPilotLaneKey: (request: { project: string }) => 'p:' + request.project,
    })
    vm.runInContext(patched.source.replace('export class', 'class') + '\nglobalThis.JobQueue = JobQueue', ctx)
    const jobs = Array.from({ length: 5 }, (_, i) => ({ id: String(i + 1), status: 'queued', request: { type, project: 'same-project', outputs: 1 } }))
    const starts: string[] = []
    const release = new Map<string, () => void>()
    const instance = new ctx.JobQueue(jobs, async (job: { id: string }) => {
      starts.push(job.id)
      await new Promise<void>(resolve => release.set(job.id, resolve))
    })
    try {
      instance.schedule()
      await vi.waitFor(() => expect(starts).toEqual(['1', '2', '3']))
      release.get('2')!()
      await vi.waitFor(() => expect(starts).toEqual(['1', '2', '3', '4']))
      expect(jobs.filter(j => j.status === 'running')).toHaveLength(3)
      release.get('1')!()
      await vi.waitFor(() => expect(starts).toEqual(['1', '2', '3', '4', '5']))
      for (const resolve of release.values()) resolve()
      await vi.waitFor(() => expect(jobs.every(j => j.status === 'completed')).toBe(true))
    } finally {
      instance.stop()
      for (const resolve of release.values()) resolve()
    }
  })

  it('respeita limite de segurança do vídeo quando o hook não confirma a identidade', async () => {
    const patched = applyQueueConcurrencyPatch(queue)
    const ctx = vm.createContext({
      EventEmitter, setTimeout, clearTimeout, setInterval, clearInterval, setImmediate,
      process: { env: { ATLAS_FLOWPILOT_MAX_CONCURRENCY: '3' } },
      __atlasFlowPilotConcurrency: { maxConcurrency: 3, sameProjectImageConcurrency: 3, sameProjectVideoConcurrency: 1 },
      __atlasFlowPilotLaneKey: () => 'p:project',
    })
    vm.runInContext(patched.source.replace('export class', 'class') + '\nglobalThis.JobQueue = JobQueue', ctx)
    const jobs = ['1', '2', '3'].map(id => ({ id, status: 'queued', request: { type: 'video', project: 'project', outputs: 1 } }))
    let firstRelease: (() => void) | undefined
    const instance = new ctx.JobQueue(jobs, async (job: { id: string }) => {
      if (job.id === '1') await new Promise<void>(resolve => { firstRelease = resolve })
    })
    try {
      instance.schedule()
      await vi.waitFor(() => expect(firstRelease).toBeDefined())
      expect(jobs.map(j => j.status)).toEqual(['running', 'queued', 'queued'])
      firstRelease!()
      await vi.waitFor(() => expect(jobs.every(j => j.status === 'completed')).toBe(true))
    } finally {
      instance.stop()
      firstRelease?.()
    }
  })
})

function videoResolver() {
  const transformed = applyRealDriverConcurrencyPatch('export class RealFlowDriver {}\nconst PROJECT_PATH_RE = /x/; const MODEL_CACHE_MS = 1; discoverModels;\n')
  const code = transformed.source.slice(transformed.source.indexOf('// Each video result'), transformed.source.indexOf('const __atlasTrackedNetworkCaptures'))
  const als = new AsyncLocalStorage<Record<string, unknown>>()
  const stats = { sameProjectVideoConcurrency: 3, sameProjectVideoFallbacks: 0, sameProjectVideoCorrelated: 0 }
  class FlowPilotError extends Error {
    constructor(public code: string, message: string) { super(message) }
  }
  const ctx = vm.createContext({
    __atlasAls: als, __atlasStats: stats, __atlasNetworkGenTimeoutMs: 1000,
    __atlasStripXssiPrefix: (s: string) => s, __atlasClassifyNetworkError: () => null,
    setTimeout, clearTimeout, setInterval, clearInterval, FlowPilotError,
  })
  vm.runInContext(code + '\nglobalThis.resolveVideo = __atlasResolveCorrelatedVideoResults; globalThis.recordStatus = __atlasRecordVideoStatus;', ctx)
  return { als, stats, ctx }
}

const operation = (name: string, mediaId?: string, done = false) => ({
  operations: [{ operation: { name, done, metadata: { video: { mediaId } } }, status: done ? 'MEDIA_GENERATION_STATUS_SUCCESSFUL' : 'MEDIA_GENERATION_STATUS_ACTIVE' }],
})
const capture = (payload: unknown) => ({ isCorrelated: () => true, responsePromise: Promise.resolve({ ok: true, status: 200, rawText: JSON.stringify(payload) }) })

describe('Identidade do vídeo por operação, não por posição do grid', () => {
  it('identifica vídeos terminados fora de ordem e libera novas submissões sem aguardar o primeiro', async () => {
    const { als, stats, ctx } = videoResolver()
    const lane = { videoPipelineCapable: true, videoCorrelationProven: false, inFlightGenerations: 3, claimedVideoOperations: new Set(), claimedMediaIds: new Set() }
    const page = { waitForTimeout: () => new Promise(resolve => setTimeout(resolve, 5)) }
    const unlock = vi.fn()
    const fallback = vi.fn()
    const pending = ['a', 'b', 'c'].map(name => als.run({ lane, releaseSameProjectSubmitLock: unlock }, () =>
      ctx.resolveVideo(page, {}, { ids: [] }, capture(operation('operation/' + name, 'media-id-' + name)), fallback)))
    await vi.waitFor(() => expect(unlock).toHaveBeenCalledTimes(3))
    for (const name of ['c', 'a', 'b']) ctx.recordStatus(page, JSON.stringify(operation('operation/' + name, undefined, true)))
    const results = await Promise.all(pending)
    expect(results.map(result => result[0].mediaId)).toEqual(['media-id-a', 'media-id-b', 'media-id-c'])
    expect(stats.sameProjectVideoCorrelated).toBe(3)
    expect(fallback).not.toHaveBeenCalled()
  })

  it('usa modo serial se a primeira resposta não oferecer identidade; recusa fallback depois de prova', async () => {
    const { als, stats, ctx } = videoResolver()
    const lane = { videoPipelineCapable: true, videoCorrelationProven: false, inFlightGenerations: 1 }
    const fallback = vi.fn(async () => [{ id: 'legacy' }])
    const result = await als.run({ lane }, () => ctx.resolveVideo({}, {}, {}, capture({}), fallback))
    expect(result).toEqual([{ id: 'legacy' }])
    expect(stats.sameProjectVideoConcurrency).toBe(1)
    lane.videoCorrelationProven = true
    lane.videoPipelineCapable = true
    await expect(als.run({ lane }, () => ctx.resolveVideo({}, {}, {}, capture({}), fallback))).rejects.toMatchObject({ code: 'post_submit_uncertain' })
    expect(fallback).toHaveBeenCalledTimes(1)
  })
})
