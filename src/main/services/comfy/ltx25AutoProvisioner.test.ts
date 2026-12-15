import { describe, expect, it } from 'vitest'
import { getBuiltInComfyWorkflow } from '../../../shared/comfy'
import {
  LTX_2_3_MODEL_MANIFEST,
  buildLtx23RunpodStartCommand,
  isLtx23Workflow,
} from '../../../shared/ltx25Provisioning'
import {
  diagnoseHuggingFaceLtx25Access,
  ensureLtx25ModelsInstalled,
  launchLtx23ExecDownload,
  listMissingLtx25Models,
  podIdFromRunpodProxyUrl,
  normalizeHfToken,
  resolveHuggingFaceSignedUrl,
} from './ltx25AutoProvisioner'

describe('ltx23AutoProvisioner', () => {
  it('identifica corretamente os workflows oficiais LTX-2.3 HQ-A e LTX-2.3 Original e ignora workflows não-LTX', () => {
    expect(isLtx23Workflow(getBuiltInComfyWorkflow('ltx-2.3-hq-a').workflow)).toBe(true)
    expect(isLtx23Workflow(getBuiltInComfyWorkflow('ltx-2.3').workflow)).toBe(true)
    expect(isLtx23Workflow({ '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: 'sdxl_base.safetensors' } } })).toBe(false)
  })

  it('gera Start Command do RunPod com os 5 modelos públicos LTX-2.3 e fallback para /start.sh', () => {
    const cmd = buildLtx23RunpodStartCommand()
    expect(cmd).toContain('/workspace/runpod-slim/ComfyUI/models')
    expect(cmd).toContain('exec "$s"')
    for (const item of LTX_2_3_MODEL_MANIFEST) {
      expect(cmd).toContain(item.filename)
    }
  })

  it('resolve redirect 302 do Hugging Face com ou sem Bearer token para URL assinada do CDN', async () => {
    const seenHeaders: Array<string | null> = []
    const signed = await resolveHuggingFaceSignedUrl(
      'https://huggingface.co/Lightricks/LTX-2.3-fp8/resolve/main/ltx-2.3-22b-dev-fp8.safetensors',
      'hf_test_token',
      async (_input, init) => {
        seenHeaders.push(new Headers(init?.headers).get('Authorization'))
        return new Response(null, {
          status: 302,
          headers: {
            Location: 'https://us.aws.cdn.hf.co/xet-bridge-us/signed-file?Signature=abc',
          },
        })
      },
    )

    expect(signed).toBe('https://us.aws.cdn.hf.co/xet-bridge-us/signed-file?Signature=abc')
    expect(seenHeaders).toEqual(['Bearer hf_test_token'])
  })

  it('retorna imediatamente quando todos os 5 modelos LTX-2.3 já estão no Pod', async () => {
    let installCalls = 0
    const result = await ensureLtx25ModelsInstalled(
      {
        async listModels(folder) {
          return LTX_2_3_MODEL_MANIFEST.filter((m) => m.folder === folder).map((m) => m.filename)
        },
        async queueManagerModelInstall() {
          installCalls += 1
        },
        async startManagerQueue() {
          installCalls += 1
        },
      },
      { hfToken: '' },
    )

    expect(result.ok).toBe(true)
    expect(result.alreadyPresent).toBe(5)
    expect(result.queued).toBe(0)
    expect(installCalls).toBe(0)
  })

  it('enfileira apenas os modelos LTX-2.3 ausentes (mesmo sem HF_TOKEN) e aguarda ficarem disponíveis', async () => {
    const installed = new Set<string>(
      LTX_2_3_MODEL_MANIFEST.slice(0, 3).map((m) => `${m.folder}/${m.filename}`),
    )
    const queuedPayloads: Array<{ filename: string; save_path: string; url: string }> = []
    let startedQueue = false

    const client = {
      async listModels(folder: string) {
        return [...installed]
          .filter((entry) => entry.startsWith(`${folder}/`))
          .map((entry) => entry.slice(folder.length + 1))
      },
      async queueManagerModelInstall(model: {
        filename: string
        save_path: string
        url: string
      }) {
        queuedPayloads.push(model)
      },
      async startManagerQueue() {
        startedQueue = true
        for (const item of queuedPayloads) {
          installed.add(`${item.save_path}/${item.filename}`)
        }
      },
    }

    const before = await listMissingLtx25Models(client)
    expect(before.missing).toHaveLength(2)

    const result = await ensureLtx25ModelsInstalled(client, {
      hfToken: '',
      pollIntervalMs: 1,
      sleep: async () => undefined,
      fetchFn: async (input) =>
        new Response(null, {
          status: 302,
          headers: {
            Location: `https://us.aws.cdn.hf.co/signed/${encodeURIComponent(String(input))}`,
          },
        }),
    })

    expect(startedQueue).toBe(true)
    expect(queuedPayloads).toHaveLength(2)
    expect(queuedPayloads[0].url).toContain('https://us.aws.cdn.hf.co/signed/')
    expect(result.ok).toBe(true)
    expect(result.queued).toBe(2)
    expect(result.missing).toEqual([])
  })

  it('normaliza HF_TOKEN colado com Bearer ou aspas externas e valida acesso público sem exigir segredo', async () => {
    expect(normalizeHfToken('  "Bearer hf_abc123"  ')).toBe('hf_abc123')
    expect(normalizeHfToken(" 'hf_clean999' ")).toBe('hf_clean999')

    const pub = await diagnoseHuggingFaceLtx25Access('', async () => new Response(null, { status: 302 }))
    expect(pub.ok).toBe(true)
    expect(pub.status).toBe('ready')
    expect(pub.configured).toBe(false)

    const inv = await diagnoseHuggingFaceLtx25Access('hf_revoked', async () => new Response('Unauthorized', { status: 401 }))
    expect(inv.ok).toBe(false)
    expect(inv.status).toBe('invalid_token')
    expect(inv.whoamiStatus).toBe(401)
    expect(inv.message).not.toContain('hf_revoked')

    const denied = await diagnoseHuggingFaceLtx25Access('hf_valid_blocked', async (input) => {
      if (String(input).includes('whoami-v2')) {
        return new Response(JSON.stringify({ name: 'atlas_user' }), { status: 200 })
      }
      return new Response(null, {
        status: 403,
        headers: { 'x-error-code': 'Forbidden', 'x-error-message': 'Blocked' },
      })
    })
    expect(denied.ok).toBe(false)
    expect(denied.status).toBe('license_or_permission_denied')
    expect(denied.whoamiAccountName).toBe('atlas_user')
  })
})

describe('aba Lipsync: modelos LTX-2.3 que o ComfyUI-Manager recusa', () => {
  const managerRejects = {
    async queueManagerModelInstall() {
      throw new Error('Falha ao enfileirar download de ltx-2.3-22b-dev-fp8.safetensors no Pod (HTTP 400: Invalid model install request is detected).')
    },
    async startManagerQueue() {},
  }

  it('lê o ID do Pod do link do proxy da RunPod', () => {
    expect(podIdFromRunpodProxyUrl('https://bakkdk393wxzq6-8188.proxy.runpod.net')).toBe('bakkdk393wxzq6')
    expect(podIdFromRunpodProxyUrl('https://silly-bikes-bake.loca.lt')).toBeNull()
  })

  it('baixa direto no Pod (sem passar pelo Manager) e espera os modelos aparecerem', async () => {
    let downloaded = false
    let managerCalls = 0
    const result = await ensureLtx25ModelsInstalled(
      {
        async listModels(folder) {
          return downloaded ? LTX_2_3_MODEL_MANIFEST.filter((m) => m.folder === folder).map((m) => m.filename) : []
        },
        async queueManagerModelInstall() {
          managerCalls += 1
        },
        async startManagerQueue() {},
        async execDownload(missing) {
          expect(missing).toHaveLength(5)
          downloaded = true
          return true
        },
      },
      { hfToken: 'hf_test', sleep: async () => undefined, pollIntervalMs: 1 },
    )
    expect(result.ok).toBe(true)
    expect(managerCalls).toBe(0)
  })

  it('sem download direto possível, explica a recusa do Manager em vez do HTTP 400 cru', async () => {
    await expect(
      ensureLtx25ModelsInstalled(
        { async listModels() { return [] }, ...managerRejects, async execDownload() { return false } },
        {
          hfToken: 'hf_test',
          sleep: async () => undefined,
          pollIntervalMs: 1,
          // Teste hermético: nunca consulta o Hugging Face real.
          fetchFn: (async () => new Response(null, { status: 200 })) as typeof fetch,
        },
      ),
    ).rejects.toThrow(/não aceita baixar os modelos do LTX-2.3/)
  })

  it('sobe o script em pedaços pela RunPod exec e dispara em segundo plano com o HF_TOKEN', async () => {
    const calls: Array<{ cmd: string; env?: Record<string, string> }> = []
    const ok = await launchLtx23ExecDownload({
      podId: 'bakkdk393wxzq6',
      hfToken: 'hf_test',
      missingFilenames: LTX_2_3_MODEL_MANIFEST.map((m) => m.filename),
      execInPod: async (command, env) => {
        calls.push({ cmd: command[2]!, env })
        return { exitCode: 0, stdout: command[2]!.includes('setsid') ? 'STARTED' : '' }
      },
    })
    expect(ok).toBe(true)
    for (const call of calls) expect(call.cmd.length).toBeLessThan(4_000)
    const last = calls[calls.length - 1]!
    expect(last.cmd).toContain('setsid bash /tmp/atlas_ltx_dl.sh')
    expect(last.env).toEqual({ HF_TOKEN: 'hf_test' })
    const b64 = calls
      .filter((c) => c.cmd.startsWith("printf '%s' '"))
      .map((c) => c.cmd.slice("printf '%s' '".length, c.cmd.indexOf("' >>")))
      .join('')
    const script = Buffer.from(b64, 'base64').toString('utf8')
    expect(script).toContain('ltx-2.3-22b-dev-fp8.safetensors')
    expect(script).toContain('DOWNLOAD_ALREADY_RUNNING')
  })
})
