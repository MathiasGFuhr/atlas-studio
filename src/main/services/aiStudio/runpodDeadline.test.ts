import { describe, expect, it } from 'vitest'
import { ComfyUnreachableError } from '../comfy/ComfyClient'
import {
  ComfyLipsyncExecutionService,
  awaitGlobalVolumeWriteBack,
  isTransientRunpodApiFailure,
  parseGlobalVolumeWriteBackProbe,
  retryTransientRunpodCall,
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

describe('queda passageira da API da RunPod', () => {
  it('separa falha passageira (espera e tenta de novo) de chave inválida (falha na hora)', () => {
    for (const msg of [
      'RUNPOD_API_STALLED: validação das credenciais sem resposta da RunPod em 45s.',
      '[RUNPOD_SERVICE_UNAVAILABLE] Serviço indisponível: Não foi possível alcançar a API do RunPod: The operation was aborted due to timeout',
      'A API do RunPod respondeu 503',
      'fetch failed',
    ]) {
      expect(isTransientRunpodApiFailure(msg), msg).toBe(true)
    }
    for (const msg of [
      '[RUNPOD_INVALID_TOKEN] Chave inválida: 401',
      '[RUNPOD_INSUFFICIENT_PERMISSIONS] Sem permissão',
      '[RUNPOD_NOT_CONFIGURED] Sem chave',
    ]) {
      expect(isTransientRunpodApiFailure(msg), msg).toBe(false)
    }
  })

  it('espera e segue sozinho quando a RunPod volta (como às 14:43 e 14:47), avisando cada espera', async () => {
    let calls = 0
    const waits: string[] = []
    const res = await retryTransientRunpodCall(
      async () => {
        calls += 1
        if (calls < 3) throw new Error('[RUNPOD_SERVICE_UNAVAILABLE] Não foi possível alcançar a API do RunPod: The operation was aborted due to timeout')
        return 'ok'
      },
      { delaysMs: [1, 1, 1], onRetry: (i) => waits.push(`${i.attempt}/${i.totalAttempts}`) },
    )
    expect(res).toBe('ok')
    expect(calls).toBe(3)
    expect(waits).toEqual(['1/4', '2/4'])
  })

  it('não insiste com chave inválida, desiste depois das esperas e para se a produção for pausada', async () => {
    let invalidCalls = 0
    await expect(
      retryTransientRunpodCall(async () => {
        invalidCalls += 1
        throw new Error('[RUNPOD_INVALID_TOKEN] Chave inválida')
      }, { delaysMs: [1, 1] }),
    ).rejects.toThrow('RUNPOD_INVALID_TOKEN')
    expect(invalidCalls).toBe(1)

    let downCalls = 0
    await expect(
      retryTransientRunpodCall(async () => {
        downCalls += 1
        throw new Error('RUNPOD_API_STALLED: sem resposta')
      }, { delaysMs: [1, 1] }),
    ).rejects.toThrow('RUNPOD_API_STALLED')
    expect(downCalls).toBe(3)

    await expect(
      retryTransientRunpodCall(async () => {
        throw new Error('RUNPOD_API_STALLED: sem resposta')
      }, { delaysMs: [1, 1], shouldStop: () => 'paused_by_user' }),
    ).rejects.toThrow(/RUNPOD_WAIT_ABORTED: paused_by_user/)
  })
})

describe('"Meu ComfyUI": link que oscila (túnel localtunnel/ngrok)', () => {
  const tunnelClient = (failures: number) => {
    let calls = 0
    return {
      get calls() {
        return calls
      },
      systemStatsRaw: async () => {
        calls += 1
        if (calls <= failures) throw new ComfyUnreachableError('O ComfyUI respondeu 502 em /system_stats.')
        return { system: { comfyui_version: '0.48.0' }, devices: [] }
      },
    }
  }

  it('um 502 passageiro do túnel não derruba o lote: espera e segue quando o link volta', async () => {
    const client = tunnelClient(2)
    const svc = new ComfyLipsyncExecutionService({
      createComfyClient: () => client as never,
      getRunpodApiKey: () => '',
      comfyDirectTransientRetryDelaysMs: [1, 1, 1],
    })
    const pre = await svc.preflightRunpodAndComfy({ comfyBaseUrlOverride: 'https://silly-bikes-bake.loca.lt' })
    expect(pre.comfyReachable).toBe(true)
    expect(pre.comfyDirectUrlAvailable).toBe(true)
    expect(client.calls).toBe(3)
  })

  it('link que continua fora do ar depois das esperas é informado com o erro real', async () => {
    const client = tunnelClient(99)
    const svc = new ComfyLipsyncExecutionService({
      createComfyClient: () => client as never,
      getRunpodApiKey: () => '',
      comfyDirectTransientRetryDelaysMs: [1, 1],
    })
    const pre = await svc.preflightRunpodAndComfy({ comfyBaseUrlOverride: 'https://silly-bikes-bake.loca.lt' })
    expect(pre.comfyReachable).toBe(false)
    expect(pre.error).toMatch(/502 em \/system_stats/)
    expect(client.calls).toBe(3)
  })
})
