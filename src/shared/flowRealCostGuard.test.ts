import { describe, expect, it } from 'vitest'
import { FlowRealCostGuard, flowCostKey, memoryFlowCostStore } from './flowRealCostGuard'

const PRO = { model: 'Nano Banana Pro', kind: 'image' as const, outputs: 4 }
const NB21 = { model: 'Nano Banana 2.1', kind: 'image' as const, outputs: 4 }
const FAST = { model: 'Veo 3.1 - Fast', kind: 'video' as const, outputs: 1, durationSec: 8 }
const WINDOW = { minWaitMs: 60, pollMs: 20, stableReads: 3, maxWaitMs: 400 }

/** Conta simulada do Flow: saldo mutável e relógio virtual (sleep não espera de verdade). */
function account(initial: number) {
  const state = { balance: initial as number | null, clock: 0, pending: [] as Array<{ at: number; amount: number }> }
  return {
    state,
    readBalance: async () => state.balance,
    sleep: async (ms: number) => {
      state.clock += ms
      for (const p of state.pending.filter((x) => x.at <= state.clock)) {
        if (state.balance != null) state.balance -= p.amount
      }
      state.pending = state.pending.filter((x) => x.at > state.clock)
    },
    chargeNow(amount: number) {
      if (state.balance != null) state.balance -= amount
    },
    chargeLater(amount: number, afterMs: number) {
      state.pending.push({ at: state.clock + afterMs, amount })
    },
  }
}

function guardFor(acc: ReturnType<typeof account>, authorized: number, store = memoryFlowCostStore()) {
  return new FlowRealCostGuard({ readBalance: acc.readBalance, sleep: acc.sleep, store, budget: { authorized, spent: 0 }, settleWindow: WINDOW })
}

describe('FlowRealCostGuard', () => {
  it('reproduz o incidente de 01/12: catálogo diz 0, saldo real cai, o lote para e o custo é aprendido', async () => {
    const acc = account(10236)
    const store = memoryFlowCostStore()
    const guard = guardFor(acc, 0, store)
    const pre = await guard.preflight(PRO, 0)
    expect(pre.ok).toBe(true)
    if (!pre.ok) return
    acc.chargeNow(25)
    const res = await guard.settle({ key: PRO, catalogCost: 0, balanceBefore: pre.balanceBefore, jobId: 'job-1' })
    expect(res.realCost).toBe(25)
    expect(res.overBudget).toBe(true)
    expect(res.divergence?.reason).toBe('catalog_understated')
    expect(store.load().observedMax[flowCostKey(PRO)]).toBe(25)

    // Próxima tentativa com o mesmo modelo: o custo observado vence o catálogo e bloqueia sem orçamento.
    const pre2 = await guardFor(acc, 0, store).preflight(PRO, 0)
    expect(pre2.ok).toBe(false)
    if (!pre2.ok) expect(pre2.reason).toBe('over_budget')
  })

  it('captura o débito ATRASADO do Flow (saldo intacto logo após o job, cobrança minutos depois)', async () => {
    const acc = account(10181)
    const guard = guardFor(acc, 0)
    const pre = await guard.preflight(NB21, 0)
    if (!pre.ok) throw new Error('esperado ok')
    acc.chargeLater(10, 50) // aparece só depois de 50 ms virtuais, antes do fim da janela mínima
    const res = await guard.settle({ key: NB21, catalogCost: 0, balanceBefore: pre.balanceBefore, balanceAfterHint: 10181 })
    expect(res.realCost).toBe(10)
    expect(res.overBudget).toBe(true)
    expect(res.divergence?.reason).toBe('catalog_understated')
  })

  it('não começa enquanto o saldo ainda está mudando (débito atrasado de um job anterior)', async () => {
    const acc = account(10141)
    acc.chargeLater(15, 10)
    const guard = guardFor(acc, 120)
    const pre = await guard.preflight(FAST, 10)
    expect(pre.ok).toBe(true)
    if (pre.ok) expect(pre.balanceBefore).toBe(10126)
  })

  it('bloqueia quando o saldo real não pode ser lido', async () => {
    const acc = account(0)
    acc.state.balance = null
    const pre = await guardFor(acc, 120).preflight(FAST, 10)
    expect(pre.ok).toBe(false)
    if (!pre.ok) expect(pre.reason).toBe('balance_unreadable')
  })

  it('respeita o teto autorizado acumulado (120) com custo real medido', async () => {
    const acc = account(1000)
    const guard = guardFor(acc, 120)
    let done = 0
    for (;;) {
      const pre = await guard.preflight(FAST, 10)
      if (!pre.ok) {
        expect(pre.reason).toBe('over_budget')
        break
      }
      acc.chargeNow(10)
      const res = await guard.settle({ key: FAST, catalogCost: 10, balanceBefore: pre.balanceBefore })
      expect(res.realCost).toBe(10)
      done++
    }
    expect(done).toBe(12)
    expect(guard.spent).toBe(120)
    expect(guard.remaining).toBe(0)
  })

  it('usa o maior custo entre catálogo e observado', async () => {
    const store = memoryFlowCostStore()
    store.save({ version: 1, observations: [], observedMax: { [flowCostKey(FAST)]: 15 }, divergences: [] })
    const pre = await guardFor(account(500), 14, store).preflight(FAST, 10)
    expect(pre.ok).toBe(false)
    if (!pre.ok) expect(pre.expectedCost).toBe(15)
  })

  it('não conta crédito negativo quando o saldo sobe e marca não verificado sem saldo legível', async () => {
    const acc = account(100)
    const guard = guardFor(acc, 0)
    const pre = await guard.preflight(NB21, 0)
    if (!pre.ok) throw new Error('esperado ok')
    acc.state.balance = 300
    const res = await guard.settle({ key: NB21, catalogCost: 0, balanceBefore: pre.balanceBefore })
    expect(res.realCost).toBe(0)
    expect(res.overBudget).toBe(false)

    const acc2 = account(100)
    const g2 = guardFor(acc2, 10)
    const p2 = await g2.preflight(FAST, 10)
    if (!p2.ok) throw new Error('esperado ok')
    acc2.state.balance = null
    const r2 = await g2.settle({ key: FAST, catalogCost: 10, balanceBefore: p2.balanceBefore, balanceAfterHint: null })
    expect(r2.unverified).toBe(true)
    expect(r2.overBudget).toBe(true)
  })
})
