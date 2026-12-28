import { describe, expect, it, vi } from 'vitest'
import { loadFinanceLedger, type FinanceLedgerState } from './financeStore'

const empty: FinanceLedgerState = { investments: [], revenues: [], expenses: [] }
const revenue = { id: 'r1', name: 'AdSense', source: 'youtube' as const, amount: 1500, recurrence: 'monthly' as const, notes: '', createdAt: 'a', updatedAt: 'a' }
const old = { ...empty, revenues: [revenue] }
const storage = (value: Record<string, unknown>) => ({ getItem: (key: string) => (key in value ? JSON.stringify(value[key]) : null) })
const api = (stored: FinanceLedgerState | null) => ({ get: vi.fn(async () => stored), save: vi.fn(async (next: FinanceLedgerState) => next) })

describe('leitura do Financeiro', () => {
  it.each(['atlas.finance.ledger.v2', 'atlas.finance.ledger.v1'])('leva os lançamentos antigos de %s para o banco', async (key) => {
    const finance = api(null)
    expect(await loadFinanceLedger(finance, storage({ [key]: old }))).toEqual(old)
    expect(finance.save).toHaveBeenCalledWith(old)
  })

  it('o banco vale mais que a cópia antiga, mesmo vazio', async () => {
    const finance = api(empty)
    expect(await loadFinanceLedger(finance, storage({ 'atlas.finance.ledger.v2': old }))).toEqual(empty)
    expect(finance.save).not.toHaveBeenCalled()
  })

  it('não grava nada quando não há lançamentos', async () => {
    const finance = api(null)
    expect(await loadFinanceLedger(finance, storage({}))).toEqual(empty)
    expect(finance.save).not.toHaveBeenCalled()
  })

  it('repassa a falha do banco para a tela', async () => {
    const finance = { get: vi.fn(async () => { throw new Error('falhou') }), save: vi.fn() }
    await expect(loadFinanceLedger(finance, storage({ 'atlas.finance.ledger.v2': old }))).rejects.toThrow('falhou')
  })
})
