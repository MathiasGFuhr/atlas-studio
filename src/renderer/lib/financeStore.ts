import type { FinanceExpense, FinanceLedgerState } from '@shared/finance/ledger'

export type { FinanceLedgerState } from '@shared/finance/ledger'

/** Até a 2.0.138 os lançamentos ficavam só aqui, fora do backup. A cópia antiga não é apagada. */
const LEGACY_KEYS = ['atlas.finance.ledger.v2', 'atlas.finance.ledger.v1']

type FinanceApi = {
  get: () => Promise<FinanceLedgerState | null>
  save: (ledger: FinanceLedgerState) => Promise<FinanceLedgerState>
}

function readLegacy(storage: Pick<Storage, 'getItem'>): FinanceLedgerState | null {
  const raw = LEGACY_KEYS.map((key) => storage.getItem(key)).find(Boolean)
  if (!raw) return null
  const parsed = JSON.parse(raw) as Partial<FinanceLedgerState>
  return {
    investments: Array.isArray(parsed.investments) ? parsed.investments : [],
    revenues: Array.isArray(parsed.revenues) ? parsed.revenues : [],
    expenses: Array.isArray(parsed.expenses)
      ? parsed.expenses.map((item: FinanceExpense) => ({
          ...item,
          investmentId: item.investmentId ?? null,
          investmentName: item.investmentName ?? null,
        }))
      : [],
  }
}

export async function loadFinanceLedger(
  api: FinanceApi,
  storage: Pick<Storage, 'getItem'> = localStorage,
): Promise<FinanceLedgerState> {
  const stored = await api.get()
  if (stored) return stored
  const legacy = readLegacy(storage)
  return legacy ? api.save(legacy) : { investments: [], revenues: [], expenses: [] }
}
