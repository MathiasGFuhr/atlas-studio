import { describe, expect, it } from 'vitest'
import { NEURAL_ACTION_LANES } from '../../../../shared/neural/actions/common'
import { NEURAL_ACTION_SPECS, parseNeuralProductionAction } from '../../../../shared/neural/productionActions'
import { NEURAL_ACTION_FAMILIES, familyFor } from './index'

describe('registro de famílias de ações Neural', () => {
  it('cada contrato tem exatamente um serviço responsável, e vice-versa', () => {
    const specs = NEURAL_ACTION_SPECS.map(s => s.kind)
    const owned = NEURAL_ACTION_FAMILIES.flatMap(f => [...f.kinds])
    expect(new Set(specs).size).toBe(specs.length)
    expect([...owned].sort()).toEqual([...specs].sort())
    expect(new Set(NEURAL_ACTION_FAMILIES.map(f => f.id)).size).toBe(NEURAL_ACTION_FAMILIES.length)
    for (const kind of specs) expect(familyFor({ kind }).kinds).toContain(kind)
  })
  it('contratos declaram faixa válida, efeito e motivo; campos financeiros pertencem ao dono', () => {
    for (const s of NEURAL_ACTION_SPECS) {
      expect(NEURAL_ACTION_LANES).toContain(s.lane)
      expect(s.catalog.reason.length).toBeGreaterThan(10)
      for (const f of s.fields) if (/usd|credit|cost|budget|consent/i.test(f.name)) expect(f.ownerOnly, `${s.kind}.${f.name}`).toBe(true)
      if (s.blank) for (const key of Object.keys(s.blank.action)) if (key !== 'kind') expect(s.fields.map(f => f.name)).toContain(key)
    }
  })
  it('recusa chaves extras em qualquer contrato', () => {
    for (const s of NEURAL_ACTION_SPECS) expect(parseNeuralProductionAction({ kind: s.kind, __proto: 1, rawTool: 'x' })).toBeNull()
  })
})
