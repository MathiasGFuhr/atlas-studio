import { describe, expect, it } from 'vitest'
import { ComfyLipsyncExecutionService } from './ComfyLipsyncExecutionService'

describe('Cotação somente leitura da sessão LTX-2.3 (RunPod — seleção inteligente)', () => {
  it('lista dinamicamente GPUs elegíveis (≤ US$ 1,11/h, ≥ 32 GB, sem lista fixa), descarta GPUs acima do teto, ignora AtlasStudio-LTX25 e não cria nada', async () => {
    const calls: string[] = []
    const fakeClient = {
      listGpuTypes: async () => {
        calls.push('listGpuTypes')
        return [
          { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memory: 32, price: { secure: 0.64 }, availability: 'HIGH' },
          { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memory: 48, price: { secure: 0.77 }, availability: 'MEDIUM' },
          { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 0.5 }, availability: 'HIGH' },
          { id: 'NVIDIA H100 PCIe', name: 'H100', memory: 80, price: { secure: 2.39 }, availability: 'HIGH' },
        ]
      },
      listNetworkVolumes: async () => {
        calls.push('listNetworkVolumes')
        return [
          { id: 'vol-old-25', name: 'AtlasStudio-LTX25', size: 70, dataCenter: 'EU-RO-1' },
          { id: 'vol-1', name: 'AtlasStudio-LTX23', size: 120, dataCenter: 'EU-RO-1' },
        ]
      },
      createPod: async () => {
        throw new Error('a cotação nunca cria Pod')
      },
    }
    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_test_key',
      createRunpodClient: () => fakeClient as never,
    })
    const quote = await svc.quoteLtx25TemporaryGpuSession({ useNetworkVolume: true })
    expect(quote.runpodApiKeyAvailable).toBe(true)
    // Inclui L40S 48 GB (≤ $1.11/h, alto desempenho + excelente custo-benefício), RTX 6000 Ada e Blackwell; descarta H100 > $1.11/h
    expect(quote.gpuOptions.map((g) => g.gpuId)).toEqual([
      'NVIDIA L40S',
      'NVIDIA RTX 6000 Ada Generation',
      'NVIDIA RTX PRO 4500 Blackwell',
    ])
    expect(quote.gpuOptions.every((g) => g.costPerHr <= 1.11)).toBe(true)
    expect(quote.networkVolume).toEqual({ id: 'vol-1', name: 'AtlasStudio-LTX23', sizeGb: 120, dataCenter: 'EU-RO-1' })
    expect(calls.sort()).toEqual(['listGpuTypes', 'listNetworkVolumes'])
  })

  it('erro da API não vaza a chave e não inventa preço', async () => {
    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_secret_key_123',
      createRunpodClient: () =>
        ({
          listGpuTypes: async () => {
            throw new Error('401 unauthorized for rp_secret_key_123')
          },
          listNetworkVolumes: async () => [],
        }) as never,
    })
    const quote = await svc.quoteLtx25TemporaryGpuSession()
    expect(quote.gpuOptions).toEqual([])
    expect(quote.error).toBeTruthy()
    expect(quote.error).not.toContain('rp_secret_key_123')
  })
})
