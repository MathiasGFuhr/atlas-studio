import { describe, expect, it } from 'vitest'
import { LTX_2_5_MODEL_MANIFEST } from '../../../shared/ltx25Provisioning'
import {
  validateComfyIntegrationCredentials,
  validateHuggingFaceLtx25Credentials,
  validateRunpodCredentials,
} from './credentialValidator'

describe('credentialValidator — RunPod e Hugging Face LTX-2.5 (sem criar Pods ou gastar créditos)', () => {
  it('valida os 6 modelos LTX-2.5 e reporta Conectado e autorizado quando todos respondem 200/302', async () => {
    const requestedUrls: string[] = []
    const res = await validateHuggingFaceLtx25Credentials('Bearer hf_valid_ltx25_token', async (input) => {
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
    expect(res.modelsCheckedCount).toBe(LTX_2_5_MODEL_MANIFEST.length)
    expect(res.modelsAuthorizedCount).toBe(6)
    expect(requestedUrls).toHaveLength(1 + 6)
  })

  it('distingue Token inválido ou revogado (401), Licença pendente (403 gated), Permissões insuficientes (403 fine-grained) e Serviço indisponível (503)', async () => {
    const invalid = await validateHuggingFaceLtx25Credentials('hf_revoked', async () => new Response('Unauthorized', { status: 401 }))
    expect(invalid.status).toBe('invalid_token')
    expect(invalid.statusLabel).toBe('Token inválido ou revogado')
    expect(invalid.message).not.toContain('hf_revoked')

    const pending = await validateHuggingFaceLtx25Credentials('hf_ok_no_terms', async (input) => {
      if (String(input).includes('whoami-v2')) {
        return new Response(JSON.stringify({ name: 'mathias', auth: { accessToken: { role: 'read' } } }), { status: 200 })
      }
      if (String(input).includes('Comfy-Org/gemma-4')) {
        return new Response(null, { status: 302, headers: { Location: 'https://cdn.hf.co/ok' } })
      }
      return new Response(null, { status: 403, headers: { 'x-error-code': 'GatedRepo' } })
    })
    expect(pending.status).toBe('license_pending')
    expect(pending.statusLabel).toBe('Licença do modelo pendente')
    expect(pending.modelsAuthorizedCount).toBe(1)

    const insuff = await validateHuggingFaceLtx25Credentials('hf_fg_no_gated', async (input) => {
      if (String(input).includes('whoami-v2')) {
        return new Response(
          JSON.stringify({
            name: 'mathias',
            auth: { accessToken: { role: 'fineGrained', fineGrained: { canReadGatedRepos: false } } },
          }),
          { status: 200 },
        )
      }
      return new Response(null, { status: 403, headers: { 'x-error-code': 'GatedRepo' } })
    })
    expect(insuff.status).toBe('insufficient_permissions')
    expect(insuff.statusLabel).toBe('Permissões insuficientes')

    const down = await validateHuggingFaceLtx25Credentials('hf_ok', async () => new Response('Down', { status: 503 }))
    expect(down.status).toBe('service_unavailable')
    expect(down.statusLabel).toBe('Serviço indisponível')
  })

  it('valida chave RunPod em modo somente leitura distinguindo todos os estados e detectando AtlasStudio-LTX25', async () => {
    const ok = await validateRunpodCredentials('rpa_valid_key', {
      networkVolumeName: 'AtlasStudio-LTX25',
      fetchFn: async (input) => {
        if (String(input).includes('/v2/pods')) {
          return new Response(JSON.stringify({ pods: [{ id: 'pod1' }] }), { status: 200 })
        }
        return new Response(
          JSON.stringify({ networkVolumes: [{ id: 'fjs5vmf8c2', name: 'AtlasStudio-LTX25', size: 70, dataCenter: 'EU-RO-1' }] }),
          { status: 200 },
        )
      },
    })
    expect(ok.ok).toBe(true)
    expect(ok.status).toBe('connected_authorized')
    expect(ok.statusLabel).toBe('Conectado e autorizado')
    expect(ok.atlasVolumeFound).toBe(true)
    expect(ok.atlasVolumeSummary).toContain('70 GB')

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
      hfToken: 'hf_valid',
      fetchFn: async (input) => {
        const u = String(input)
        if (u.includes('/v2/pods')) return new Response(JSON.stringify({ pods: [] }), { status: 200 })
        if (u.includes('/v2/network-volumes')) return new Response(JSON.stringify({ networkVolumes: [] }), { status: 200 })
        if (u.includes('whoami-v2')) return new Response(JSON.stringify({ name: 'user' }), { status: 200 })
        return new Response(null, { status: 302, headers: { Location: 'https://cdn.hf.co/file' } })
      },
    })
    expect(combined.allReadyForLtx25).toBe(true)
  })
})
