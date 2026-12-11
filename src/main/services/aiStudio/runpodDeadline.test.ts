import { describe, expect, it } from 'vitest'
import {
  awaitGlobalVolumeWriteBack,
  parseGlobalVolumeWriteBackProbe,
  withRunpodDeadline,
} from './ComfyLipsyncExecutionService'
import {
  buildLtx23ExecDownloadCommand,
  LTX_2_3_VERIFIED_MODEL_MANIFEST,
} from '../../../shared/aiStudio/ltx23Provisioning'

describe('withRunpodDeadline', () => {
  it('rejeita com RUNPOD_API_STALLED quando a RunPod não responde no prazo, sem prender o provisionamento', async () => {
    const never = new Promise<string[]>(() => undefined)
    await expect(withRunpodDeadline(never, 'revalidação de preço', 20)).rejects.toThrow(
      /RUNPOD_API_STALLED: revalidação de preço/,
    )
  })

  it('devolve a resposta e o erro originais quando a RunPod responde a tempo', async () => {
    await expect(withRunpodDeadline(Promise.resolve(['L40S']), 'catálogo', 1_000)).resolves.toEqual(['L40S'])
    await expect(withRunpodDeadline(Promise.reject(new Error('HTTP 500')), 'catálogo', 1_000)).rejects.toThrow('HTTP 500')
  })
})

describe('cópia dos modelos para o Global Volume', () => {
  const probe = (o: Record<string, number>, active: 0 | 1) =>
    [
      ...Object.entries({
        COPIED_FROM_GLOBAL: 0,
        VERIFIED_LOCAL: 0,
        REUSED_LOCAL: 0,
        CACHING_TO_GLOBAL: 0,
        CACHED_TO_GLOBAL: 0,
        CACHE_GLOBAL_FAILED: 0,
        ...o,
      }).map(([k, v]) => `${k}=${v}`),
      `ACTIVE=${active}`,
    ].join('\n')

  it('o script do Pod marca o início, o fim e a falha de cada cópia para o volume', () => {
    const script = buildLtx23ExecDownloadCommand(LTX_2_3_VERIFIED_MODEL_MANIFEST, {
      podId: 'w56xlanogozzqb',
      globalVolumeMountPath: '/workspace-global',
    })
    expect(script).toContain('CACHING_TO_GLOBAL')
    expect(script).toContain('CACHED_TO_GLOBAL')
    expect(script).toContain('CACHE_GLOBAL_FAILED')
  })

  it('lê de onde vieram os modelos e quantas cópias ainda faltam', () => {
    expect(
      parseGlobalVolumeWriteBackProbe(probe({ VERIFIED_LOCAL: 5, CACHING_TO_GLOBAL: 5, CACHED_TO_GLOBAL: 3 }, 1)),
    ).toEqual({
      copiedFromGlobal: 0,
      downloaded: 5,
      reusedLocal: 0,
      cachingStarted: 5,
      cached: 3,
      cacheFailed: 0,
      copyActive: true,
    })
    expect(parseGlobalVolumeWriteBackProbe('')).toBeNull()
  })

  it('espera as cópias em andamento terminarem antes de liberar o desligamento do Pod', async () => {
    const answers = [
      probe({ VERIFIED_LOCAL: 5, CACHING_TO_GLOBAL: 5, CACHED_TO_GLOBAL: 2 }, 1),
      probe({ VERIFIED_LOCAL: 5, CACHING_TO_GLOBAL: 5, CACHED_TO_GLOBAL: 4, CACHE_GLOBAL_FAILED: 1 }, 0),
    ]
    let calls = 0
    const client = {
      execPod: async () => ({ stdout: answers[Math.min(calls++, answers.length - 1)] }),
    }
    const res = await awaitGlobalVolumeWriteBack({ client: client as never, podId: 'w56xlanogozzqb', pollMs: 1 })
    expect(calls).toBe(2)
    expect(res).toMatchObject({ cached: 4, cacheFailed: 1, copyActive: false })
  })

  it('não segura o Pod quando nada está sendo copiado, nem além do teto', async () => {
    let calls = 0
    const idle = { execPod: async () => (calls++, { stdout: probe({ COPIED_FROM_GLOBAL: 5 }, 0) }) }
    await expect(
      awaitGlobalVolumeWriteBack({ client: idle as never, podId: 'p1', pollMs: 1 }),
    ).resolves.toMatchObject({ copiedFromGlobal: 5 })
    expect(calls).toBe(1)

    const stuck = { execPod: async () => ({ stdout: probe({ CACHING_TO_GLOBAL: 5 }, 1) }) }
    const res = await awaitGlobalVolumeWriteBack({ client: stuck as never, podId: 'p2', pollMs: 1, maxWaitMs: 20 })
    expect(res?.cachingStarted).toBe(5)
    expect(await awaitGlobalVolumeWriteBack({ client: null, podId: 'p3' })).toBeNull()
  })
})
