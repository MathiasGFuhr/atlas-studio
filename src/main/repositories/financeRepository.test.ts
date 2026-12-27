import { beforeEach, describe, expect, it, vi } from 'vitest'

const values = vi.hoisted(() => new Map<string, string>())
vi.mock('../db/database', () => ({
  getDb: () => ({
    prepare: () => ({
      get: (key: string) => (values.has(key) ? { value: values.get(key) } : undefined),
      run: (key: string, value: string) => values.set(key, value),
    }),
  }),
}))
import { financeRepository } from './financeRepository'

const revenue = { id: 'r1', name: 'AdSense', source: 'youtube', amount: 1500, recurrence: 'monthly', notes: '', createdAt: 'a', updatedAt: 'a' }
const expense = { id: 'g1', name: 'GPU', category: 'comfy', amount: 90, recurrence: 'once', notes: '', createdAt: 'a', updatedAt: 'a' }

describe('lançamentos do Financeiro no banco', () => {
  beforeEach(() => values.clear())

  it('distingue nunca gravado de vazio', () => {
    expect(financeRepository.get()).toBeNull()
    financeRepository.save({ investments: [], revenues: [], expenses: [] })
    expect(financeRepository.get()).toEqual({ investments: [], revenues: [], expenses: [] })
  })

  it('grava, lê e completa gastos antigos sem conta de origem', () => {
    financeRepository.save({ investments: [], revenues: [revenue], expenses: [expense] })
    expect(financeRepository.get()).toEqual({ investments: [], revenues: [revenue], expenses: [{ ...expense, investmentId: null, investmentName: null }] })
  })

  it('guarda a meta junto e aceita registros de antes dela', () => {
    const goal = { kind: 'monthly' as const, mode: 'estimate_investment' as const, amount: 20_000, months: '', returnPerReal: '1,' }
    financeRepository.save({ investments: [], revenues: [revenue], expenses: [] })
    expect(financeRepository.get()?.goal).toBeUndefined()
    financeRepository.save({ investments: [], revenues: [revenue], expenses: [], goal })
    expect(financeRepository.get()).toMatchObject({ revenues: [revenue], goal })
  })

  it('recusa valor inválido sem mexer no que já estava salvo', () => {
    financeRepository.save({ investments: [], revenues: [revenue], expenses: [] })
    expect(() => financeRepository.save({ investments: [], revenues: [{ ...revenue, amount: Number.NaN }], expenses: [] })).toThrow()
    expect(financeRepository.get()?.revenues).toEqual([revenue])
  })

  it('avisa quando o registro está danificado, em vez de tratá-lo como vazio', () => {
    financeRepository.save({ investments: [], revenues: [revenue], expenses: [] })
    values.set([...values.keys()][0]!, '{"revenues":')
    expect(() => financeRepository.get()).toThrow('danificados')
  })
})
