import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { FlowCreditBlockedError, FlowDispatchGovernor } from './FlowDispatchGovernor'
import { createFlowCreditGateRuntime, type FlowBalanceSample } from './flowCreditGateRuntime'

const NB = { model: 'Nano Banana 2.1', kind: 'image' as const, outputs: 1 }
const dirs: string[] = []
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
})

function setup(budgets: Record<string, number>) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'atlas-credit-'))
  dirs.push(dir)
  const storePath = path.join(dir, 'flow-credit-ledger.json')
  let clock = 1_000
  let balance: FlowBalanceSample | null = { balance: 1000, readAtMs: clock }
  const credit = createFlowCreditGateRuntime({ storePath, readBalance: async () => balance, now: () => clock })
  for (const [r, b] of Object.entries(budgets)) credit.setBudget(r, b)
  const gov = new FlowDispatchGovernor({ maxCapacity: 4, initialCapacity: 4, now: () => clock, creditGate: credit.gate, setTimer: () => 0 })
  return {
    credit,
    gov,
    storePath,
    tick: (ms: number) => (clock += ms),
    setBalance: (b: number) => (balance = { balance: b, readAtMs: clock }),
  }
}

describe('trava de crédito no governador', () => {
  it('sem leitura de saldo nada pago é concedido; com leitura e orçamento, concede', async () => {
    const t = setup({ A: 20 })
    await expect(t.gov.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:frame:1', costKey: NB })).rejects.toBeInstanceOf(
      FlowCreditBlockedError,
    )
    await t.credit.sampleNow()
    const lease = await t.gov.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:frame:1', costKey: NB })
    expect(lease.runId).toBe('A')
  })

  it('produção sem orçamento é recusada sem travar a produção vizinha', async () => {
    const t = setup({ A: 100 })
    await t.credit.sampleNow()
    const blocked = t.gov.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'B:frame:1', costKey: NB })
    const ok = t.gov.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:frame:1', costKey: NB })
    await expect(blocked).rejects.toMatchObject({ code: 'FLOW_CREDIT_BUDGET_BLOCKED', runId: 'B' })
    await expect(ok).resolves.toMatchObject({ runId: 'A' })
  })

  it('débito atrasado é atribuído ao lease, persistido em disco e sobrevive a reinício', async () => {
    const t = setup({ A: 100 })
    await t.credit.sampleNow()
    const lease = await t.gov.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:frame:1', costKey: NB })
    t.tick(60_000)
    lease.release({ ok: true })
    t.tick(90_000)
    t.setBalance(995)
    await t.credit.sampleNow()
    const saved = JSON.parse(readFileSync(t.storePath, 'utf8'))
    expect(saved.unitCost['nano banana 2.1|image|o1|']).toBe(5)
    const reopened = createFlowCreditGateRuntime({ storePath: t.storePath, readBalance: async () => null })
    expect(reopened.snapshot().jobs.find((j) => j.runId === 'A')?.charged).toBe(5)
  })

  it('arquivo do razão corrompido não vira razão vazio em silêncio', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'atlas-credit-bad-'))
    dirs.push(dir)
    const storePath = path.join(dir, 'flow-credit-ledger.json')
    writeFileSync(storePath, '{"version":9}')
    expect(() => createFlowCreditGateRuntime({ storePath, readBalance: async () => null })).toThrow(/inválido/)
  })

  it('pedidos sem costKey seguem o comportamento antigo (produtores ainda não ligados)', async () => {
    const t = setup({})
    const lease = await t.gov.acquire({ runId: 'Z', kind: 'image', priority: 'batch', targetKey: 'Z:frame:1' })
    expect(lease.runId).toBe('Z')
  })
})
