import { describe, expect, it } from 'vitest'
import { getBuiltInComfyWorkflow } from '../../../shared/comfy'
import {
  LTX_2_5_MODEL_MANIFEST,
  buildLtx25RunpodStartCommand,
  isLtx25Workflow,
} from '../../../shared/ltx25Provisioning'
import {
  diagnoseHuggingFaceLtx25Access,
  ensureLtx25ModelsInstalled,
  listMissingLtx25Models,
  normalizeHfToken,
  resolveHuggingFaceSignedUrl,
} from './ltx25AutoProvisioner'

describe('ltx25AutoProvisioner', () => {
  it('identifica corretamente o workflow LTX 2.5 e não confunde com LTX 2.3', () => {
    expect(isLtx25Workflow(getBuiltInComfyWorkflow('ltx-2.5').workflow)).toBe(true)
    expect(isLtx25Workflow(getBuiltInComfyWorkflow('ltx-2.3').workflow)).toBe(false)
  })

  it('gera Start Command do RunPod com os 6 modelos e fallback para /start.sh', () => {
    const cmd = buildLtx25RunpodStartCommand()
    expect(cmd).toContain('HF_TOKEN')
    expect(cmd).toContain('/workspace/runpod-slim/ComfyUI/models')
    expect(cmd).toContain('exec "$s"')
    for (const item of LTX_2_5_MODEL_MANIFEST) {
      expect(cmd).toContain(item.filename)
    }
  })

  it('resolve redirect 302 do Hugging Face com Bearer token para URL assinada do CDN', async () => {
    const seenHeaders: Array<string | null> = []
    const signed = await resolveHuggingFaceSignedUrl(
      'https://huggingface.co/Lightricks/LTX-2.5/resolve/main/vae/ltx-2.5-audio-vae-bf16.safetensors',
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

  it('retorna imediatamente quando todos os 6 modelos já estão no Pod', async () => {
    let installCalls = 0
    const result = await ensureLtx25ModelsInstalled(
      {
        async listModels(folder) {
          return LTX_2_5_MODEL_MANIFEST.filter((m) => m.folder === folder).map((m) => m.filename)
        },
        async queueManagerModelInstall() {
          installCalls += 1
        },
        async startManagerQueue() {
          installCalls += 1
        },
      },
      { hfToken: 'hf_test_token' },
    )

    expect(result.ok).toBe(true)
    expect(result.alreadyPresent).toBe(6)
    expect(result.queued).toBe(0)
    expect(installCalls).toBe(0)
  })

  it('enfileira apenas os modelos ausentes com URL assinada e aguarda ficarem disponíveis', async () => {
    const installed = new Set<string>(
      LTX_2_5_MODEL_MANIFEST.slice(0, 4).map((m) => `${m.folder}/${m.filename}`),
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
      hfToken: 'hf_test_token',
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

  it('normaliza HF_TOKEN colado com Bearer ou aspas externas e diagnostica acesso gated sem expor segredo', async () => {
    expect(normalizeHfToken('  "Bearer hf_abc123"  ')).toBe('hf_abc123')
    expect(normalizeHfToken(" 'hf_clean999' ")).toBe('hf_clean999')

    const inv = await diagnoseHuggingFaceLtx25Access('hf_revoked', async () => new Response('Unauthorized', { status: 401 }))
    expect(inv.ok).toBe(false)
    expect(inv.status).toBe('invalid_token')
    expect(inv.whoamiStatus).toBe(401)
    expect(inv.message).not.toContain('hf_revoked')

    const denied = await diagnoseHuggingFaceLtx25Access('hf_valid_no_license', async (input) => {
      if (String(input).includes('whoami-v2')) {
        return new Response(JSON.stringify({ name: 'atlas_user' }), { status: 200 })
      }
      return new Response(null, {
        status: 403,
        headers: { 'x-error-code': 'GatedRepo', 'x-error-message': 'License not accepted' },
      })
    })
    expect(denied.ok).toBe(false)
    expect(denied.status).toBe('license_or_permission_denied')
    expect(denied.whoamiAccountName).toBe('atlas_user')
    expect(denied.hfErrorCode).toBe('GatedRepo')

    const ok = await diagnoseHuggingFaceLtx25Access('Bearer hf_valid_ok', async (input) => {
      if (String(input).includes('whoami-v2')) {
        return new Response(JSON.stringify({ name: 'atlas_user' }), { status: 200 })
      }
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://cas-bridge.xethub.hf.co/signed' },
      })
    })
    expect(ok.ok).toBe(true)
    expect(ok.status).toBe('ready')
    expect(ok.whoamiAccountName).toBe('atlas_user')
  })
})
