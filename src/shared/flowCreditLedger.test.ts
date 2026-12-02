import { describe, expect, it } from 'vitest'
import { FlowCreditLedger } from './flowCreditLedger'

const NB21 = { model: 'Nano Banana 2.1', kind: 'image' as const, outputs: 1 }
const PRO = { model: 'Nano Banana Pro', kind: 'image' as const, outputs: 1 }
const VEO = { model: 'Veo 3.1 - Lite [Lower Priority]', kind: 'video' as const, durationSec: 8 }
const MIN = 60_000

function ledgerWith(balance: number, budgets: Record<string, number>) {
  const l = new FlowCreditLedger()
  for (const [run, b] of Object.entries(budgets)) l.setBudget(run, b)
  l.recordBalance({ atMs: 0, balance })
  return l
}

describe('FlowCreditLedger', () => {
  it('nunca libera envio sem leitura real do saldo', () => {
    const l = new FlowCreditLedger()
    l.setBudget('A', 100)
    const d = l.canSubmit('A', NB21)
    expect(d.ok).toBe(false)
    if (!d.ok) expect(d.reason).toBe('no_balance_reading')
  })

  it('custo nunca medido usa o pior caso, não o catálogo: sem orçamento, bloqueia', () => {
    const l = ledgerWith(1000, {})
    const d = l.canSubmit('A', NB21)
    expect(d.ok).toBe(false)
    if (!d.ok) expect(d.reason).toBe('over_budget')
    expect(ledgerWith(1000, { A: 20 }).canSubmit('A', NB21).ok).toBe(true)
  })

  it('custo ainda desconhecido: queda agregada vai inteira para o mais antigo e é corrigida pela próxima queda menor', () => {
    const l = ledgerWith(1000, { A: 100, B: 100 })
    l.recordSubmit({ jobId: 'a1', runId: 'A', costKey: NB21, atMs: 0 })
    l.recordSubmit({ jobId: 'b1', runId: 'B', costKey: NB21, atMs: 1 })
    l.recordFinish({ jobId: 'a1', atMs: MIN, submittedToFlow: true })
    l.recordFinish({ jobId: 'b1', atMs: MIN + 1, submittedToFlow: true })
    // Nunca divide por palpite (o 1º replay real aprendeu "1 crédito" assim): o mais antigo absorve 10.
    expect(l.recordBalance({ atMs: 2 * MIN, balance: 990 }).attributed).toEqual([{ jobId: 'a1', runId: 'A', amount: 10 }])
    l.recordSubmit({ jobId: 'b2', runId: 'B', costKey: NB21, atMs: 3 * MIN })
    l.recordFinish({ jobId: 'b2', atMs: 4 * MIN, submittedToFlow: true })
    // Queda de 5 menor que o aprendido (10) prova que o unitário é 5; vai para o pendente mais antigo (b1).
    expect(l.recordBalance({ atMs: 5 * MIN, balance: 985 }).attributed).toEqual([{ jobId: 'b1', runId: 'B', amount: 5 }])
    expect(l.expectedCost(NB21).cost).toBe(5)
  })

  it('débito atrasado com jobs sobrepostos de produções diferentes é atribuído a cada uma', () => {
    const l = ledgerWith(1000, { A: 100, B: 100 })
    // Custo já aprendido numa medição anterior.
    l.recordSubmit({ jobId: 'w', runId: 'A', costKey: NB21, atMs: -3 * MIN })
    l.recordFinish({ jobId: 'w', atMs: -2 * MIN, submittedToFlow: true })
    l.recordBalance({ atMs: -MIN, balance: 1005 })
    l.recordBalance({ atMs: -MIN + 1, balance: 1000 })
    l.recordSubmit({ jobId: 'a1', runId: 'A', costKey: NB21, atMs: 0 })
    l.recordSubmit({ jobId: 'b1', runId: 'B', costKey: NB21, atMs: 10_000 })
    l.recordFinish({ jobId: 'a1', atMs: 60_000, submittedToFlow: true })
    l.recordFinish({ jobId: 'b1', atMs: 70_000, submittedToFlow: true })
    // Saldo só cai 2 minutos depois, de uma vez: 10 créditos para 2 jobs da mesma chave.
    const r = l.recordBalance({ atMs: 3 * MIN, balance: 990 })
    expect(r.unattributed).toBe(0)
    expect(r.attributed.map((x) => [x.runId, x.amount])).toEqual([
      ['A', 5],
      ['B', 5],
    ])
    expect(l.snapshot().unitCost['nano banana 2.1|image|o1|']).toBe(5)
    expect(l.committed('A')).toEqual({ charged: 10, reserved: 0 })
  })

  it('reserva o custo esperado dos jobs em voo e recusa o envio que estouraria o orçamento', () => {
    const l = ledgerWith(1000, { A: 12 })
    l.recordSubmit({ jobId: 'x', runId: 'A', costKey: NB21, atMs: 0 })
    l.recordFinish({ jobId: 'x', atMs: MIN, submittedToFlow: true })
    l.recordBalance({ atMs: 2 * MIN, balance: 995 }) // aprende 5
    l.recordSubmit({ jobId: 'y', runId: 'A', costKey: NB21, atMs: 3 * MIN })
    // 12 autorizados − 5 cobrados − 5 reservados = 2 < 5
    const d = l.canSubmit('A', NB21)
    expect(d.ok).toBe(false)
    if (!d.ok) expect(d.remaining).toBe(2)
  })

  it('falha antes do clique de envio libera a reserva; falha depois do envio ainda aguarda débito', () => {
    const l = ledgerWith(1000, { A: 40 })
    l.recordSubmit({ jobId: 'pre', runId: 'A', costKey: PRO, atMs: 0 })
    l.recordSubmit({ jobId: 'post', runId: 'A', costKey: PRO, atMs: 0 })
    l.recordFinish({ jobId: 'pre', atMs: 1000, submittedToFlow: false })
    l.recordFinish({ jobId: 'post', atMs: 1000, submittedToFlow: true })
    expect(l.committed('A').reserved).toBe(20)
    const r = l.recordBalance({ atMs: MIN, balance: 990 })
    expect(r.attributed).toEqual([{ jobId: 'post', runId: 'A', amount: 10 }])
  })

  it('sem débito depois da janela de atraso, o job é gratuito comprovado; se a chave voltar a cobrar, reaprende', () => {
    const l = ledgerWith(1000, { A: 100 })
    l.recordSubmit({ jobId: 'f', runId: 'A', costKey: NB21, atMs: 0 })
    l.recordFinish({ jobId: 'f', atMs: MIN, submittedToFlow: true })
    l.recordBalance({ atMs: 12 * MIN, balance: 1000 })
    expect(l.snapshot().jobs[0].settledFree).toBe(true)
    expect(l.expectedCost(NB21)).toEqual({ cost: 0, basis: 'observed' })
    l.recordSubmit({ jobId: 'g', runId: 'A', costKey: NB21, atMs: 13 * MIN })
    l.recordFinish({ jobId: 'g', atMs: 14 * MIN, submittedToFlow: true })
    l.recordBalance({ atMs: 15 * MIN, balance: 995 })
    expect(l.expectedCost(NB21)).toEqual({ cost: 5, basis: 'observed' })
  })

  it('queda de saldo sem job compatível bloqueia envios pagos até revisão humana', () => {
    const l = ledgerWith(1000, { A: 100 })
    const r = l.recordBalance({ atMs: MIN, balance: 935 })
    expect(r.unattributed).toBe(65)
    const d = l.canSubmit('A', VEO)
    expect(d.ok).toBe(false)
    if (!d.ok) expect(d.reason).toBe('unattributed_debits_pending')
    l.acknowledgeUnattributed()
    expect(l.canSubmit('A', VEO).ok).toBe(true)
  })

  it('é idempotente para envios e conclusões repetidas (reconciliação após reinício)', () => {
    const l = ledgerWith(1000, { A: 100 })
    l.recordSubmit({ jobId: 'r', runId: 'A', costKey: NB21, atMs: 0 })
    l.recordSubmit({ jobId: 'r', runId: 'A', costKey: NB21, atMs: 5 })
    l.recordFinish({ jobId: 'r', atMs: 10, submittedToFlow: true })
    l.recordFinish({ jobId: 'r', atMs: 20, submittedToFlow: true })
    const state = l.snapshot()
    expect(state.jobs).toHaveLength(1)
    const restored = new FlowCreditLedger(state)
    expect(restored.recordBalance({ atMs: MIN, balance: 995 }).attributed).toHaveLength(1)
  })
})
