import { z } from 'zod'
import type { FinanceLedgerState } from '../../shared/finance/ledger'
import { getDb } from '../db/database'

/** Fica no banco para entrar no backup automático. */
const KEY = 'finance.ledger'

const base = { id: z.string().min(1), name: z.string(), amount: z.number().finite(), notes: z.string().default(''), createdAt: z.string(), updatedAt: z.string() }
const recurrence = z.enum(['once', 'monthly'])
const ledgerSchema = z.object({
  investments: z.array(z.object({ ...base, kind: z.enum(['banco', 'acoes', 'fundo', 'cripto', 'outro']) })),
  revenues: z.array(z.object({ ...base, recurrence, source: z.enum(['youtube', 'facebook', 'instagram', 'tiktok', 'distribuicao', 'produtos', 'patrocinio', 'outro']) })),
  expenses: z.array(z.object({
    ...base,
    recurrence,
    category: z.enum(['chatgpt', 'comfy', 'proxy', 'ads', 'ferramentas', 'equipe', 'infra', 'impostos', 'produtos', 'outro']),
    investmentId: z.string().nullable().default(null),
    investmentName: z.string().nullable().default(null),
  })),
  goal: z.object({
    kind: z.enum(['accumulate', 'monthly']),
    mode: z.enum(['estimate_time', 'estimate_investment']),
    amount: z.number().finite().nonnegative(),
    months: z.string(),
    returnPerReal: z.string(),
  }).optional(),
})

export const financeRepository = {
  /** null: nunca gravado no banco (a tela traz os lançamentos do armazenamento antigo). */
  get(): FinanceLedgerState | null {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(KEY) as { value: string } | undefined
    if (!row) return null
    try {
      return ledgerSchema.parse(JSON.parse(row.value))
    } catch {
      throw new Error('Os lançamentos do Financeiro estão danificados no banco. Nada foi alterado.')
    }
  },
  save(input: unknown): FinanceLedgerState {
    const ledger = ledgerSchema.parse(input)
    getDb().prepare('INSERT INTO app_settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(KEY, JSON.stringify(ledger))
    return ledger
  },
}
