import { describe, expect, it } from 'vitest'
import { DEFAULT_COMFY_CONFIG, normalizeComfyConfig, resolveAiStudioOwnComfyUrl } from './comfy'

describe('onde o Clipe com IA gera as performances', () => {
  it('começa no automático (RunPod) e lê configurações antigas sem a escolha como automático', () => {
    expect(DEFAULT_COMFY_CONFIG.aiStudioComfyMode).toBe('runpod_auto')
    const legacy = normalizeComfyConfig({ baseUrl: 'https://old-8188.proxy.runpod.net' })
    expect(legacy.aiStudioComfyMode).toBe('runpod_auto')
    expect(resolveAiStudioOwnComfyUrl(legacy)).toBeNull()
  })

  it('usa o link do usuário só quando "Meu ComfyUI" está escolhido, normalizando a rota colada', () => {
    const own = normalizeComfyConfig({ aiStudioComfyMode: 'own_url', aiStudioComfyUrl: ' abc123-8188.proxy.runpod.net/ ' })
    expect(own.aiStudioComfyUrl).toBe('https://abc123-8188.proxy.runpod.net')
    expect(resolveAiStudioOwnComfyUrl(own)).toBe('https://abc123-8188.proxy.runpod.net')
    expect(resolveAiStudioOwnComfyUrl({ ...own, aiStudioComfyMode: 'runpod_auto' })).toBeNull()
    expect(resolveAiStudioOwnComfyUrl({ aiStudioComfyMode: 'own_url', aiStudioComfyUrl: '' })).toBeNull()
  })
})
