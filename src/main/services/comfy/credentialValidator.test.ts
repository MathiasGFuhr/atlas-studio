import { describe, expect, it } from 'vitest'
import { LTX_2_3_MODEL_MANIFEST } from '../../../shared/ltx25Provisioning'
import {
  validateComfyIntegrationCredentials,
  validateHuggingFaceLtx25Credentials,
  validateRunpodCredentials,
} from './credentialValidator'

describe('credentialValidator — RunPod e Hugging Face LTX-2.3 (sem criar Pods ou gastar créditos)', () => {
  it('valida os 5 modelos públicos LTX-2.3 com ou sem HF_TOKEN e reporta Conectado e autorizado quando todos respondem 200/302', async () => {
    const requestedUrls: string[] = []
    const res = await validateHuggingFaceLtx25Credentials('Bearer hf_valid_ltx23_token', async (input) => {
      const url = String(input)
      requestedUrls.push(url)
      if (url.includes('/api/whoami-v2')) {
        return new Response(
          JSON.stringify({ name: 'mathias', auth: { accessToken: { role: 'read' } } }),
          { status: 200 },
        )
      }
      return new Response(null, {
        status: 302,
        headers: { Location: 'https://cas-bridge.xethub.hf.co/signed-model' },
      })
    })

    expect(res.ok).toBe(true)
    expect(res.status).toBe('connected_authorized')
    expect(res.statusLabel).toBe('Conectado e autorizado')
    expect(res.accountName).toBe('mathias')
    expect(res.modelsCheckedCount).toBe(LTX_2_3_MODEL_MANIFEST.length)
    expect(res.modelsAuthorizedCount).toBe(5)
    expect(requestedUrls).toHaveLength(1 + 5)

    // Sem HF_TOKEN: modelos públicos LTX-2.3 ainda passam na validação
    const publicUrls: string[] = []
    const resNoToken = await validateHuggingFaceLtx25Credentials('', async (input) => {
      publicUrls.push(String(input))
      return new Response(null, { status: 302, headers: { Location: 'https://cdn.hf.co/public' } })
    })
    expect(resNoToken.ok).toBe(true)
    expect(resNoToken.configured).toBe(false)
    expect(resNoToken.status).toBe('connected_authorized')
    expect(resNoToken.modelsAuthorizedCount).toBe(5)
    expect(publicUrls).toHaveLength(5)
  })

  it('distingue Token inválido ou revogado (401), Permissões insuficientes (403) e Serviço indisponível (503)', async () => {
    const invalid = await validateHuggingFaceLtx25Credentials('hf_revoked', async () => new Response('Unauthorized', { status: 401 }))
    expect(invalid.status).toBe('invalid_token')
    expect(invalid.statusLabel).toBe('Token inválido ou revogado')
    expect(invalid.message).not.toContain('hf_revoked')

    const insuff = await validateHuggingFaceLtx25Credentials('hf_fg_blocked', async (input) => {
      if (String(input).includes('whoami-v2')) {
        return new Response(
          JSON.stringify({
            name: 'mathias',
            auth: { accessToken: { role: 'fineGrained', fineGrained: { canReadGatedRepos: false } } },
          }),
          { status: 200 },
        )
      }
      return new Response(null, { status: 403, headers: { 'x-error-code': 'Forbidden' } })
    })
    expect(insuff.status).toBe('insufficient_permissions')
    expect(insuff.statusLabel).toBe('Permissões insuficientes')

    const down = await validateHuggingFaceLtx25Credentials('hf_ok', async () => new Response('Down', { status: 503 }))
    expect(down.status).toBe('service_unavailable')
    expect(down.statusLabel).toBe('Serviço indisponível')
  })

  it('valida chave RunPod em modo somente leitura distinguindo todos os estados e detectando AtlasStudio-LTX23', async () => {
    const ok = await validateRunpodCredentials('rpa_valid_key', {
      networkVolumeName: 'AtlasStudio-LTX23',
      fetchFn: async (input) => {
        if (String(input).includes('/v2/pods')) {
          return new Response(JSON.stringify({ pods: [{ id: 'pod1' }] }), { status: 200 })
        }
        return new Response(
          JSON.stringify({ networkVolumes: [{ id: 'nv-ltx23', name: 'AtlasStudio-LTX23', size: 80, dataCenter: 'EU-RO-1' }] }),
          { status: 200 },
        )
      },
    })
    expect(ok.ok).toBe(true)
    expect(ok.status).toBe('connected_authorized')
    expect(ok.statusLabel).toBe('Conectado e autorizado')
    expect(ok.atlasVolumeFound).toBe(true)
    expect(ok.atlasVolumeSummary).toContain('80 GB')

    const inv = await validateRunpodCredentials('rpa_bad', {
      fetchFn: async () => new Response('Unauthorized', { status: 401 }),
    })
    expect(inv.status).toBe('invalid_token')
    expect(inv.statusLabel).toBe('Token inválido ou revogado')

    const perm = await validateRunpodCredentials('rpa_limited', {
      fetchFn: async () => new Response('Forbidden', { status: 403 }),
    })
    expect(perm.status).toBe('insufficient_permissions')
    expect(perm.statusLabel).toBe('Permissões insuficientes')

    const down = await validateRunpodCredentials('rpa_ok', {
      fetchFn: async () => new Response('Bad Gateway', { status: 502 }),
    })
    expect(down.status).toBe('service_unavailable')
    expect(down.statusLabel).toBe('Serviço indisponível')

    const combined = await validateComfyIntegrationCredentials({
      runpodApiKey: 'rpa_valid',
      hfToken: '',
      fetchFn: async (input) => {
        const u = String(input)
        if (u.includes('/v2/pods')) return new Response(JSON.stringify({ pods: [] }), { status: 200 })
        if (u.includes('/v2/network-volumes')) return new Response(JSON.stringify({ networkVolumes: [] }), { status: 200 })
        return new Response(null, { status: 302, headers: { Location: 'https://cdn.hf.co/file' } })
      },
    })
    expect(combined.runpod.ok).toBe(true)
    expect(combined.huggingFace.ok).toBe(true)
    expect(combined.allReadyForLtx25).toBe(true)
  })
})
