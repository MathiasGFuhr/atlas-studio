import { describe, expect, it, vi } from 'vitest'
import { resolveGlobalModelLibrary } from './globalModelLibrary'

describe('biblioteca persistente de modelos', () => {
  it('reutiliza o volume existente sem criar outro', async () => {
    const existing = { id: 'volume-a', name: 'Atlas Models' }
    const client = { listGlobalVolumes: vi.fn(async () => [existing]), createGlobalVolume: vi.fn() }
    expect(await resolveGlobalModelLibrary(client, { name: 'atlas models', acceptStorageCost: false })).toEqual({ volume: existing, created: false })
    expect(client.createGlobalVolume).not.toHaveBeenCalled()
  })
  it('não cria sem consentimento e não escolhe um volume ambíguo', async () => {
    const client = { listGlobalVolumes: vi.fn(async () => [] as { id: string; name: string }[]), createGlobalVolume: vi.fn() }
    await expect(resolveGlobalModelLibrary(client, { name: 'Atlas', acceptStorageCost: false })).rejects.toThrow('Confirme')
    client.listGlobalVolumes.mockResolvedValue([{ id: 'a', name: 'Atlas' }, { id: 'b', name: 'Atlas' }])
    await expect(resolveGlobalModelLibrary(client, { name: 'Atlas', acceptStorageCost: true })).rejects.toThrow('ID exato')
    expect(client.createGlobalVolume).not.toHaveBeenCalled()
  })
  it('cria somente após confirmação', async () => {
    const volume = { id: 'created', name: 'Atlas' }
    const client = { listGlobalVolumes: vi.fn(async () => []), createGlobalVolume: vi.fn(async () => volume) }
    expect(await resolveGlobalModelLibrary(client, { name: 'Atlas', acceptStorageCost: true })).toEqual({ volume, created: true })
    expect(client.createGlobalVolume).toHaveBeenCalledExactlyOnceWith({ name: 'Atlas' })
  })
})
