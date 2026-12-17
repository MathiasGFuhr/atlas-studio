import { describe, expect, it, vi } from 'vitest'
import { RunpodApiError, RunpodClientV2 } from './RunpodClientV2'
import { summarizeGlobalVolume, summarizeV2Pod, v2PodToCandidate } from './mapRunpodV2'
import { decodeRunpodSecret, encodeRunpodSecret } from './runpodSecretStore'
import { refreshRunpodInfraStatus } from './refreshRunpodStatus'
import { pickRunpodComfyPod } from '../../../../shared/comfy'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

describe('RunpodClientV2', () => {
  it('envia o prazo de segurança no start e na renovação remota', async () => {
    const calls: Array<{ path: string; method: string; body: unknown }> = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ path: new URL(String(input)).pathname, method: init?.method ?? 'GET', body: JSON.parse(String(init?.body ?? '{}')) })
      return jsonResponse({ id: 'p', status: 'RUNNING' })
    })
    const client = new RunpodClientV2({ apiKey: 'k', fetchFn: fetchFn as unknown as typeof fetch, maxRetries: 0 })
    const stopAt = new Date(1_800_000_000_000).toISOString()
    await client.startPod('p', { stopAt })
    await client.setPodStopAt('p', stopAt)
    expect(calls).toEqual([
      { path: '/v2/pods/p/action', method: 'POST', body: { action: 'start', stopAt } },
      { path: '/v2/pods/p', method: 'PATCH', body: { stopAt } },
    ])
  })

  it('lista pods com GET /v2/pods e nunca envia POST', async () => {
    const calls: Array<{ method: string; url: string; hasAuth: boolean }> = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      const headers = new Headers(init?.headers)
      calls.push({ method, url, hasAuth: headers.get('Authorization') === 'Bearer secret-key-value' })
      if (url.includes('/v2/pods')) {
        return jsonResponse({
          pods: [
            {
              id: 'podabc12345',
              name: 'ComfyUI LTX',
              status: 'RUNNING',
              ports: ['8188/http', '22/tcp'],
              gpu: { id: 'NVIDIA GeForce RTX 4090' },
              dataCenterId: 'US-KS-2',
              cost: 0.44,
              cloud: 'SECURE',
            },
          ],
          pagination: { nextCursor: null, hasNextPage: false },
        })
      }
      return jsonResponse({ title: 'not found', status: 404 }, 404)
    })

    const client = new RunpodClientV2({
      apiKey: 'secret-key-value',
      fetchFn: fetchFn as unknown as typeof fetch,
      maxRetries: 0,
    })
    const pods = await client.listPods()
    expect(pods).toHaveLength(1)
    expect(pods[0].id).toBe('podabc12345')
    expect(calls.every((call) => call.method === 'GET')).toBe(true)
    expect(calls.every((call) => call.hasAuth)).toBe(true)
    expect(calls.some((call) => call.url.includes('/v2/pods'))).toBe(true)
  })

  it('trata 401 como chave inválida sem vazar o corpo com token', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ title: 'Unauthorized Bearer leaked-token-xyz', status: 401 }, 401),
    )
    const client = new RunpodClientV2({
      apiKey: 'bad-key',
      fetchFn: fetchFn as unknown as typeof fetch,
      maxRetries: 0,
    })
    await expect(client.testApiKey()).rejects.toMatchObject({
      name: 'RunpodApiError',
      status: 401,
      message: 'Chave da API do RunPod inválida.',
    })
  })

  it('consulta catálogo de GPUs com AVAILABILITY + product=POD', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      expect(url).toContain('/v2/catalog/gpus')
      expect(url).toContain('include=AVAILABILITY')
      expect(url).toContain('product=POD')
      return jsonResponse({
        gpus: [{ id: 'NVIDIA GeForce RTX 4090', name: 'RTX 4090', memory: 24, price: { secure: 0.44 } }],
      })
    })
    const client = new RunpodClientV2({
      apiKey: 'k',
      fetchFn: fetchFn as unknown as typeof fetch,
      maxRetries: 0,
    })
    const gpus = await client.listGpuTypes()
    expect(gpus[0].id).toContain('4090')
  })

  it('faz backoff em 429 e depois sucede (ainda só GET)', async () => {
    let hits = 0
    const fetchFn = vi.fn(async () => {
      hits += 1
      if (hits === 1) return jsonResponse({ title: 'rate', status: 429 }, 429)
      return jsonResponse({ pods: [], pagination: { nextCursor: null, hasNextPage: false } })
    })
    const client = new RunpodClientV2({
      apiKey: 'k',
      fetchFn: fetchFn as unknown as typeof fetch,
      maxRetries: 2,
      timeoutMs: 5_000,
    })
    await expect(client.listPods()).resolves.toEqual([])
    expect(hits).toBe(2)
  })

  it('lê logs SSE de container via GET /v2/pods/{id}/logs sem travar e consulta billing real', async () => {
    const encoder = new TextEncoder()
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/v2/pods/pod-sse-1/logs')) {
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                'id: 2026-11-27T10:00:01Z\ndata: {"source":"container","line":"Starting container","ts":"2026-11-27T10:00:01Z"}\n\n' +
                  'id: 2026-11-27T10:00:02Z\ndata: {"source":"container","line":"COMFYUI_PASSWORD is not set, so ComfyUI was not started.","ts":"2026-11-27T10:00:02Z"}\n\n',
              ),
            )
            // Simula stream SSE keep-alive aberto (não chama controller.close())
          },
        })
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        })
      }
      if (url.includes('/v2/billing/pods')) {
        return jsonResponse({
          records: [
            {
              podId: 'pod-sse-1',
              gpuAmount: 0.04,
              cpuAmount: 0,
              diskAmount: 0.005,
              totalAmount: 0.045,
            },
          ],
        })
      }
      return jsonResponse({}, 404)
    })

    const client = new RunpodClientV2({
      apiKey: 'secret-key',
      fetchFn: fetchFn as unknown as typeof fetch,
      maxRetries: 0,
    })
    const logs = await client.getPodLogs('pod-sse-1', { source: 'container', tail: 50, maxWaitMs: 900 })
    expect(logs.map((l) => l.line)).toEqual([
      'Starting container',
      'COMFYUI_PASSWORD is not set, so ComfyUI was not started.',
    ])
    const billing = await client.listPodBilling({ lastN: 24, bucketSize: 'hour' })
    expect(billing.records?.[0]?.totalAmount).toBe(0.045)
  })

  it('cria Network Volume via POST /v2/network-volumes usando campo dataCenter da API v2', async () => {
    const seen: Array<{ method: string; url: string; body: Record<string, unknown> }> = []
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({
        method: String(init?.method ?? 'GET'),
        url: String(input),
        body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
      })
      return jsonResponse({ id: 'nv-atlas-70gb', name: 'AtlasStudio-LTX25', size: 70, dataCenter: 'US-NC-2' })
    })
    const client = new RunpodClientV2({
      apiKey: 'secret-key',
      fetchFn: fetchFn as unknown as typeof fetch,
      maxRetries: 0,
    })
    const created = await client.createNetworkVolume({
      name: 'AtlasStudio-LTX25',
      size: 70,
      dataCenter: 'US-NC-2',
    })
    expect(created).toEqual({ id: 'nv-atlas-70gb', name: 'AtlasStudio-LTX25', size: 70, dataCenter: 'US-NC-2' })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({
      method: 'POST',
      url: 'https://api.runpod.io/v2/network-volumes',
      body: { name: 'AtlasStudio-LTX25', size: 70, dataCenter: 'US-NC-2' },
    })
  })
})

describe('mapRunpodV2', () => {
  it('mapeia ports configuradas para o seletor de Comfy', () => {
    const candidate = v2PodToCandidate({
      id: 'cdde0r2vynph2r',
      name: 'ComfyUI',
      status: 'RUNNING',
      ports: ['8188/http', '22/tcp'],
      gpu: { id: 'NVIDIA GeForce RTX 4090' },
      dataCenterId: 'US-KS-2',
      cost: 0.5,
    })
    expect(pickRunpodComfyPod([candidate])).toEqual({
      id: 'cdde0r2vynph2r',
      name: 'ComfyUI',
      port: 8188,
    })
    expect(
      summarizeV2Pod({
        id: 'cdde0r2vynph2r',
        name: 'ComfyUI',
        status: 'RUNNING',
        ports: ['8188/http'],
      }).comfyProxyUrl,
    ).toBe('https://cdde0r2vynph2r-8188.proxy.runpod.net')
  })
})

describe('runpodSecretStore', () => {
  it('cifra quando o codec está disponível e migra plaintext', () => {
    const codec = {
      isEncryptionAvailable: () => true,
      encryptString: (plain: string) => Buffer.from(`enc:${plain}`),
      decryptString: (buffer: Buffer) => buffer.toString('utf8').replace(/^enc:/, ''),
    }
    const encoded = encodeRunpodSecret(' minha-chave ', codec)
    expect(encoded).toEqual({ mode: 'encrypted', value: Buffer.from('enc:minha-chave').toString('base64') })
    const decoded = decodeRunpodSecret(encoded.mode === 'encrypted' ? encoded.value : null, null, codec)
    expect(decoded).toEqual({ apiKey: 'minha-chave', shouldMigrateToEncrypted: false })

    const fromPlain = decodeRunpodSecret(null, 'antiga', codec)
    expect(fromPlain).toEqual({ apiKey: 'antiga', shouldMigrateToEncrypted: true })
  })

  it('mantém plaintext explícito se a criptografia não estiver disponível', () => {
    expect(encodeRunpodSecret('chave', null)).toEqual({ mode: 'plaintext', value: 'chave' })
  })
})

describe('refreshRunpodInfraStatus', () => {
  it('não marca mutação e detecta URL obsoleta', async () => {
    const fetchFn = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('/v2/pods')) {
        return jsonResponse({
          pods: [
            {
              id: 'novo123456789',
              name: 'Novo',
              status: 'RUNNING',
              ports: ['8188/http'],
              gpu: { id: 'NVIDIA GeForce RTX 4090' },
              dataCenterId: 'US-KS-2',
              cost: 0.4,
            },
          ],
          pagination: { nextCursor: null, hasNextPage: false },
        })
      }
      if (url.includes('/v2/catalog/gpus')) return jsonResponse({ gpus: [] })
      if (url.includes('/v2/network-volumes')) {
        return jsonResponse({ networkVolumes: [], pagination: { nextCursor: null, hasNextPage: false } })
      }
      if (url.includes('/v2/templates')) {
        return jsonResponse({ templates: [], pagination: { nextCursor: null, hasNextPage: false } })
      }
      return jsonResponse({}, 404)
    })

    // Injeta fetch global para createRunpodClient usar o mock via opção? createRunpodClient não aceita fetch.
    // Então testamos o mapper+status com deps e um client indireto: stub getApiKey vazio / com chave
    // usando o cliente real requer mock de fetch global.
    const originalFetch = globalThis.fetch
    globalThis.fetch = fetchFn as unknown as typeof fetch
    try {
      const status = await refreshRunpodInfraStatus({
        getApiKey: () => 'test-key',
        getConfiguredUrl: () => 'https://antigo00000000-8188.proxy.runpod.net',
        getAutoInfraEnabled: () => false,
        testComfy: async () => ({ ok: true, message: 'Conectado ao ComfyUI.' }),
      })
      expect(status.mutationCalls).toBe(0)
      expect(status.apiKeyValid).toBe(true)
      expect(status.urlStale).toBe(true)
      expect(status.suggestedUrl).toBe('https://novo123456789-8188.proxy.runpod.net')
      expect(status.selectedPod?.id).toBe('novo123456789')
      expect(status.autoInfraEnabled).toBe(false)
      expect(fetchFn.mock.calls.every((call) => String((call[1] as RequestInit | undefined)?.method ?? 'GET').toUpperCase() === 'GET')).toBe(
        true,
      )
    } finally {
      globalThis.fetch = originalFetch
    }
  })

  it('funciona sem chave e sem chamar a API', async () => {
    const status = await refreshRunpodInfraStatus({
      getApiKey: () => '',
      getConfiguredUrl: () => '',
      getAutoInfraEnabled: () => false,
      getDryRunStarts: () => true,
      testComfy: async () => ({ ok: false, message: 'n/a' }),
    })
    expect(status.apiKeyPresent).toBe(false)
    expect(status.pods).toEqual([])
    expect(status.dryRunStarts).toBe(true)
    expect(status.mutationCalls).toBe(0)
    expect(status.error).toMatch(/chave/i)
  })

  it('propaga erro de autenticação', async () => {
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async () => jsonResponse({ title: 'nope' }, 401)) as unknown as typeof fetch
    try {
      const status = await refreshRunpodInfraStatus({
        getApiKey: () => 'bad',
        getConfiguredUrl: () => '',
        getAutoInfraEnabled: () => false,
        testComfy: async () => ({ ok: false, message: 'n/a' }),
      })
      expect(status.apiKeyValid).toBe(false)
      expect(status.error).toBe('Chave da API do RunPod inválida.')
    } finally {
      globalThis.fetch = originalFetch
    }
  })
})

describe('RunpodApiError', () => {
  it('expõe status HTTP', () => {
    const error = new RunpodApiError('falhou', 403)
    expect(error.status).toBe(403)
  })
})

describe('RunPod Global Volumes (REST API v2)', () => {
  it('lista Global Volumes via GET /v2/global-volumes, sumariza mounts.global e envia mounts.global em POST /v2/pods', async () => {
    let capturedCreateBody: Record<string, unknown> | null = null
    const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      const method = (init?.method ?? 'GET').toUpperCase()
      if (method === 'GET' && url.includes('/v2/global-volumes')) {
        return jsonResponse({
          globalVolumes: [
            {
              id: 'cmxhqqtvw000007l48ydr2ere',
              name: 'AtlasStudio-LTX23-Global',
              createdAt: '2026-12-10T15:58:00Z',
            },
          ],
          pagination: { nextCursor: null, hasNextPage: false },
        })
      }
      if (method === 'POST' && url.endsWith('/v2/pods')) {
        capturedCreateBody = JSON.parse(String(init?.body ?? '{}'))
        return jsonResponse({
          id: 'pod-gv-test',
          name: 'atlas-gv',
          status: 'RUNNING',
          ports: ['8188/http'],
          gpu: { id: 'NVIDIA L40S', count: 1, memory: 48 },
          cost: 0.86,
          mounts: { global: [{ volumeId: 'cmxhqqtvw000007l48ydr2ere', path: '/workspace-global' }] },
        })
      }
      return jsonResponse({ title: 'not found' }, 404)
    })

    const client = new RunpodClientV2({
      apiKey: 'k',
      fetchFn: fetchFn as unknown as typeof fetch,
      maxRetries: 0,
    })

    const gvs = await client.listGlobalVolumes()
    expect(gvs).toHaveLength(1)
    expect(summarizeGlobalVolume(gvs[0]!)).toEqual({
      id: 'cmxhqqtvw000007l48ydr2ere',
      name: 'AtlasStudio-LTX23-Global',
      createdAt: '2026-12-10T15:58:00Z',
    })

    const created = await client.createPod({
      name: 'atlas-gv',
      image: 'runpod/comfyui:2.5.0-comfyuiv0.44.0-cuda12.8',
      gpu: { id: 'NVIDIA L40S', count: 1 },
      disk: 75,
      mounts: { global: [{ volumeId: 'cmxhqqtvw000007l48ydr2ere', path: '/workspace-global' }] },
      ports: ['8188/http'],
    })
    expect(capturedCreateBody?.disk).toBe(75)
    expect(capturedCreateBody?.mounts).toEqual({
      global: [{ volumeId: 'cmxhqqtvw000007l48ydr2ere', path: '/workspace-global' }],
    })
    expect(summarizeV2Pod(created).globalMounts).toEqual([
      { volumeId: 'cmxhqqtvw000007l48ydr2ere', path: '/workspace-global' },
    ])
  })
})
