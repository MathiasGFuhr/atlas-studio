import { describe, expect, it } from 'vitest'
import { decodeBrainIndices, loadBrainAnatomy } from './brainAnatomy'

describe('anatomia local Neural', () => {
  it('decodifica os deltas sem aceitar referências fora da malha', () => {
    expect([...decodeBrainIndices(Uint8Array.from([2, 2, 3]), 3, 3)]).toEqual([1, 2, 0])
    expect(() => decodeBrainIndices(Uint8Array.from([6]), 1, 3)).toThrow()
    expect(() => decodeBrainIndices(Uint8Array.from([128]), 1, 3)).toThrow()
  })
  it('decodifica as três estruturas e valida os filamentos incluídos no app', async () => {
    const parts = await loadBrainAnatomy()
    expect(parts.map(p => [p.name, p.positions.length / 3, p.indices.length])).toEqual([
      ['cortex',75132,450768], ['cerebellum',24000,144000], ['stem',7998,48000],
    ])
    expect(parts[0].filaments.length).toBeGreaterThan(60000)
  })
})
