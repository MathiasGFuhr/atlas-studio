import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_COMFY_HTTP_AUTH,
  normalizeComfyConfig,
  podIdFromComfyUrl,
} from '../../../shared/comfy'
import { ComfyClient, clearComfyAuthModeCache } from './ComfyClient'

function jsonResponse(body: unknown, status = 200, headers?: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...(headers ?? {}) },
  })
}

const okStats = {
  system: { comfyui_version: '0.35.0', pytorch_version: '2.10.0', python_version: '3.12.3' },
  devices: [{ name: 'cuda:0 NVIDIA RTX PRO 4500', vram_total: 32 * 1024 ** 3 }],
}

describe('ComfyClient authentication & 401 handling', () => {
  beforeEach(() => {
    clearComfyAuthModeCache()
  })

  it('usa admin:comfyui_password automaticamente por padrão sem o usuário precisar configurar nada', async () => {
    const seen: Array<{ url: string; auth: string | null }> = []
    const expectedBasic = `Basic ${Buffer.from(DEFAULT_COMFY_HTTP_AUTH).toString('base64')}`

    const client = new ComfyClient('https://p6vusb45ycdpu4-8188.proxy.runpod.net', {
      fetchFn: async (input, init) => {
        const headers = new Headers(init?.headers)
        const auth = headers.get('Authorization')
        seen.push({ url: String(input), auth })
        if (auth !== expectedBasic) {
          return new Response('Unauthorized', {
            status: 401,
            headers: { 'WWW-Authenticate': 'Basic realm="ComfyUI"' },
          })
        }
        return jsonResponse(okStats)
      },
    })

    const stats = await client.systemStats()
    expect(stats.ok).toBe(true)
    expect(seen).toEqual([
      {
        url: 'https://p6vusb45ycdpu4-8188.proxy.runpod.net/system_stats',
        auth: expectedBasic,
      },
    ])
  })

  it('faz fallback sem header Authorization se um proxy rejeitar credencial num Pod aberto', async () => {
    const authHeaders: Array<string | null> = []
    const client = new ComfyClient('https://openpod-8188.proxy.runpod.net', {
      fetchFn: async (_input, init) => {
        const auth = new Headers(init?.headers).get('Authorization')
        authHeaders.push(auth)
        if (auth) return new Response('Unauthorized', { status: 401 })
        return jsonResponse(okStats)
      },
    })

    expect((await client.systemStats()).ok).toBe(true)
    expect(authHeaders).toEqual([
      `Basic ${Buffer.from(DEFAULT_COMFY_HTTP_AUTH).toString('base64')}`,
      null,
    ])
  })

  it('explica claramente caso um Pod use senha diferente do padrão admin:comfyui_password', async () => {
    const client = new ComfyClient('https://p6vusb45ycdpu4-8188.proxy.runpod.net', {
      fetchFn: async () =>
        new Response('Unauthorized', {
          status: 401,
          headers: { 'WWW-Authenticate': 'Basic realm="ComfyUI"' },
        }),
    })

    await expect(client.systemStats()).rejects.toThrow(/admin:comfyui_password.*HTTP 401/i)
  })

  it('permite sobrescrever com outra credencial usuario:senha quando informada', async () => {
    const seen: Array<{ url: string; auth: string | null }> = []
    const client = new ComfyClient('https://p6vusb45ycdpu4-8188.proxy.runpod.net', {
      authToken: 'user:outrasenha',
      fetchFn: async (input, init) => {
        const headers = new Headers(init?.headers)
        seen.push({ url: String(input), auth: headers.get('Authorization') })
        return jsonResponse(okStats)
      },
    })

    const stats = await client.systemStats()
    expect(stats.ok).toBe(true)
    expect(seen).toEqual([
      {
        url: 'https://p6vusb45ycdpu4-8188.proxy.runpod.net/system_stats',
        auth: `Basic ${Buffer.from('user:outrasenha').toString('base64')}`,
      },
    ])
  })

  it('extrai usuario:senha embutido na URL sem quebrar o fetch do Node', async () => {
    const seen: Array<{ url: string; auth: string | null }> = []
    const client = new ComfyClient('https://admin:segredo@p6vusb45ycdpu4-8188.proxy.runpod.net', {
      fetchFn: async (input, init) => {
        const headers = new Headers(init?.headers)
        seen.push({ url: String(input), auth: headers.get('Authorization') })
        return jsonResponse(okStats)
      },
    })

    const stats = await client.systemStats()
    expect(stats.ok).toBe(true)
    expect(seen[0]).toEqual({
      url: 'https://p6vusb45ycdpu4-8188.proxy.runpod.net/system_stats',
      auth: `Basic ${Buffer.from('admin:segredo').toString('base64')}`,
    })
  })

  it('preserva ?token= da URL base e reconhece podId com credenciais ou query string', async () => {
    const urls: string[] = []
    const client = new ComfyClient('https://p6vusb45ycdpu4-8188.proxy.runpod.net/?token=abc999', {
      fetchFn: async (input) => {
        urls.push(String(input))
        return jsonResponse({ queue_running: [], queue_pending: [] })
      },
    })

    await client.queue()
    expect(urls).toEqual(['https://p6vusb45ycdpu4-8188.proxy.runpod.net/queue?token=abc999'])
    expect(podIdFromComfyUrl('https://user:pass@p6vusb45ycdpu4-8188.proxy.runpod.net?token=1')).toBe(
      'p6vusb45ycdpu4',
    )
    expect(normalizeComfyConfig({ hasComfyAuth: true }).hasComfyAuth).toBe(true)
    expect(normalizeComfyConfig({}).hasComfyAuth).toBe(false)
  })
})
