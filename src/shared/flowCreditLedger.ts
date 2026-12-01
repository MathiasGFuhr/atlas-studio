/**
 * Razão de créditos REAIS do Google Flow para várias produções e vários jobs ao mesmo tempo.
 *
 * Por que existe (medido em 01/12/2026, docs/PIPELINE_PERFORMANCE_BASELINE_2026-12-01.md): com 4 produções
 * simultâneas o saldo real caiu 385 créditos em 46 débitos enquanto o FlowPilot registrava `credits: 0` em todos
 * os jobs, e a verificação "saldo antes/depois de cada job" atribuiu só 16 deles. O Flow debita com ATRASO
 * (segundos a minutos depois do fim do job) e, com jobs sobrepostos, o "depois" de um é o "antes" do outro.
 *
 * Como funciona (sem Electron; puro e determinístico para testes):
 * - O chamador informa envios (`recordSubmit`), conclusões (`recordFinish`) e leituras do saldo (`recordBalance`,
 *   vindas de um amostrador periódico independente dos jobs).
 * - Cada QUEDA de saldo é atribuída aos jobs já concluídos e ainda não liquidados, do mais antigo ao mais novo,
 *   dentro da janela de atraso de débito. O custo unitário real é aprendido por chave (modelo|tipo|saídas|duração).
 * - Um job sem débito depois da janela de atraso é liquidado como gratuito (prova real, não catálogo).
 * - Queda que não cabe em nenhum job vira débito NÃO ATRIBUÍDO: bloqueia novos envios pagos até um humano olhar.
 * - Orçamento autorizado POR PRODUÇÃO: um envio só passa se o custo esperado + reservas dos jobs em voo cabem no
 *   restante. Custo desconhecido exige orçamento para o pior caso conhecido da conta.
 *
 * Segurança financeira preservada: nada aqui libera gasto que o guard serial bloquearia; apenas permite que a
 * prova de custo seja feita em paralelo, sem a espera de ~90 s por job.
 */
import { flowCostKey, type FlowCostKey } from './flowRealCostGuard'

export type LedgerJobState = 'in_flight' | 'awaiting_debit' | 'settled' | 'failed_unsubmitted'

export type LedgerJob = {
  jobId: string
  runId: string
  key: string
  submittedAtMs: number
  finishedAtMs: number | null
  state: LedgerJobState
  /** Custo esperado no envio (reserva). */
  reserved: number
  /** Custo real atribuído (só quando `settled` ou parcialmente atribuído). */
  charged: number
  /** true quando a liquidação foi por ausência de débito (gratuito comprovado). */
  settledFree: boolean
}

export type LedgerBalanceSample = { atMs: number; balance: number }

export type LedgerUnattributedDebit = { atMs: number; amount: number; reason: string }

export type FlowCreditLedgerState = {
  version: 1
  jobs: LedgerJob[]
  /** Último saldo amostrado (base para detectar quedas). */
  lastBalance: LedgerBalanceSample | null
  /** Custo unitário real aprendido por chave (maior observado). */
  unitCost: Record<string, number>
  /** Créditos autorizados por produção (runId). Ausente = 0 = só gratuito comprovado. */
  budgets: Record<string, number>
  unattributed: LedgerUnattributedDebit[]
  /** Unattributed reconhecidos por um humano (não bloqueiam mais). */
  acknowledgedUnattributed: number
}

export type LedgerOptions = {
  /** Atraso máximo observado entre o fim do job e o débito (padrão 10 min; medido até ~4 min). */
  maxDebitDelayMs: number
  /** Pior custo conhecido de uma geração de imagem/vídeo quando a chave nunca foi medida. */
  unknownCostAssumption: { image: number; video: number }
}

export const DEFAULT_LEDGER_OPTIONS: LedgerOptions = {
  maxDebitDelayMs: 10 * 60_000,
  unknownCostAssumption: { image: 20, video: 100 },
}

export type SubmitDecision =
  | { ok: true; expectedCost: number; basis: 'observed' | 'unknown_worst_case'; remainingAfter: number }
  | {
      ok: false
      reason: 'over_budget' | 'unattributed_debits_pending' | 'no_balance_reading'
      detail: string
      expectedCost: number | null
      remaining: number
    }

export function emptyLedgerState(): FlowCreditLedgerState {
  return { version: 1, jobs: [], lastBalance: null, unitCost: {}, budgets: {}, unattributed: [], acknowledgedUnattributed: 0 }
}

function kindOf(key: string): 'image' | 'video' {
  return key.split('|')[1] === 'video' ? 'video' : 'image'
}

export class FlowCreditLedger {
  private s: FlowCreditLedgerState
  private readonly opts: LedgerOptions

  constructor(state?: FlowCreditLedgerState, opts?: Partial<LedgerOptions>) {
    this.s = state ? structuredClone(state) : emptyLedgerState()
    this.opts = { ...DEFAULT_LEDGER_OPTIONS, ...(opts ?? {}) }
  }

  snapshot(): FlowCreditLedgerState {
    return structuredClone(this.s)
  }

  setBudget(runId: string, authorizedCredits: number): void {
    this.s.budgets[runId] = Math.max(0, Math.floor(authorizedCredits))
  }

  /** Gasto real atribuído + reservas ainda abertas da produção. */
  committed(runId: string): { charged: number; reserved: number } {
    let charged = 0
    let reserved = 0
    for (const j of this.s.jobs) {
      if (j.runId !== runId) continue
      charged += j.charged
      if (j.state === 'in_flight' || j.state === 'awaiting_debit') reserved += Math.max(0, j.reserved - j.charged)
    }
    return { charged, reserved }
  }

  remaining(runId: string): number {
    const { charged, reserved } = this.committed(runId)
    return Math.max(0, (this.s.budgets[runId] ?? 0) - charged - reserved)
  }

  pendingUnattributed(): number {
    const total = this.s.unattributed.reduce((a, d) => a + d.amount, 0)
    return Math.max(0, total - this.s.acknowledgedUnattributed)
  }

  acknowledgeUnattributed(): void {
    this.s.acknowledgedUnattributed = this.s.unattributed.reduce((a, d) => a + d.amount, 0)
  }

  /** Custo esperado: aprendido de verdade; nunca o catálogo sozinho (o catálogo disse 0 e cobrou 5). */
  expectedCost(costKey: FlowCostKey): { cost: number; basis: 'observed' | 'unknown_worst_case' } {
    const key = flowCostKey(costKey)
    const learned = this.s.unitCost[key]
    if (typeof learned === 'number') return { cost: learned, basis: 'observed' }
    return { cost: this.opts.unknownCostAssumption[kindOf(key)], basis: 'unknown_worst_case' }
  }

  canSubmit(runId: string, costKey: FlowCostKey): SubmitDecision {
    const { cost, basis } = this.expectedCost(costKey)
    const remaining = this.remaining(runId)
    if (cost > 0 && this.pendingUnattributed() > 0) {
      return {
        ok: false,
        reason: 'unattributed_debits_pending',
        detail: `Há ${this.pendingUnattributed()} crédito(s) debitados sem job correspondente; envios pagos bloqueados até revisão humana.`,
        expectedCost: cost,
        remaining,
      }
    }
    if (this.s.lastBalance == null) {
      return { ok: false, reason: 'no_balance_reading', detail: 'Saldo real do Flow ainda não lido; nenhuma geração sem prova de custo.', expectedCost: cost, remaining }
    }
    if (cost > remaining) {
      return {
        ok: false,
        reason: 'over_budget',
        detail:
          basis === 'observed'
            ? `Custo real esperado ${cost} > restante autorizado ${remaining} desta produção.`
            : `Custo de "${costKey.model}" ainda não medido; o pior caso (${cost}) não cabe no restante autorizado (${remaining}).`,
        expectedCost: cost,
        remaining,
      }
    }
    return { ok: true, expectedCost: cost, basis, remainingAfter: remaining - cost }
  }

  recordSubmit(input: { jobId: string; runId: string; costKey: FlowCostKey; atMs: number }): void {
    if (this.s.jobs.some((j) => j.jobId === input.jobId)) return // idempotente
    this.s.jobs.push({
      jobId: input.jobId,
      runId: input.runId,
      key: flowCostKey(input.costKey),
      submittedAtMs: input.atMs,
      finishedAtMs: null,
      state: 'in_flight',
      reserved: this.expectedCost(input.costKey).cost,
      charged: 0,
      settledFree: false,
    })
  }

  /**
   * `submittedToFlow=false`: falhou antes do clique de envio (nada pode ter sido cobrado) → reserva liberada.
   * Caso contrário o job aguarda o débito, mesmo que tenha falhado depois do envio (o Flow pode cobrar).
   */
  recordFinish(input: { jobId: string; atMs: number; submittedToFlow: boolean }): void {
    const j = this.s.jobs.find((x) => x.jobId === input.jobId)
    if (!j || j.finishedAtMs != null) return
    j.finishedAtMs = input.atMs
    j.state = !input.submittedToFlow ? 'failed_unsubmitted' : j.charged > 0 ? 'settled' : 'awaiting_debit'
    if (!input.submittedToFlow) j.reserved = 0
  }

  /** Amostra do saldo real. Retorna as atribuições feitas nesta amostra. */
  recordBalance(sample: LedgerBalanceSample): { attributed: Array<{ jobId: string; runId: string; amount: number }>; unattributed: number } {
    const prev = this.s.lastBalance
    this.s.lastBalance = sample
    const out = { attributed: [] as Array<{ jobId: string; runId: string; amount: number }>, unattributed: 0 }
    if (prev && sample.balance < prev.balance) {
      let drop = prev.balance - sample.balance
      // Candidatos: jobs enviados ANTES desta amostra e ainda sem débito, na ordem de conclusão (FIFO).
      const candidates = this.s.jobs
        .filter((j) => (j.state === 'awaiting_debit' || j.state === 'in_flight') && j.charged === 0 && j.submittedAtMs <= sample.atMs)
        .sort((a, b) => (a.finishedAtMs ?? Infinity) - (b.finishedAtMs ?? Infinity) || a.submittedAtMs - b.submittedAtMs)
      // O Flow debita na ordem em que os jobs terminam: o mais antigo pendente é sempre o primeiro candidato.
      // 1ª passada: custo unitário já aprendido (pode cobrir vários jobs numa queda agregada).
      for (const j of candidates) {
        if (drop <= 0) break
        const unit = this.s.unitCost[j.key]
        if (typeof unit !== 'number' || unit <= 0 || unit > drop) continue
        this.charge(j, unit, out)
        drop -= unit
      }
      // 2ª passada (aprendizado): o restante vai INTEIRO para o pendente mais antigo ainda não cobrado cuja chave
      // não tem custo aprendido, ou cujo custo aprendido é maior que a queda (prova de que o unitário é menor),
      // ou que foi aprendida como gratuita e voltou a cobrar. Nunca divide uma queda entre vários jobs por palpite.
      while (drop > 0) {
        const j = candidates.find((c) => {
          if (c.charged > 0) return false
          const unit = this.s.unitCost[c.key]
          return typeof unit !== 'number' || unit === 0 || unit > drop
        })
        if (!j) break
        const prevUnit = this.s.unitCost[j.key]
        this.charge(j, drop, out)
        this.s.unitCost[j.key] = typeof prevUnit === 'number' && prevUnit > 0 ? Math.min(prevUnit, drop) : drop
        drop = 0
      }
      if (drop > 0) {
        this.s.unattributed.push({ atMs: sample.atMs, amount: drop, reason: 'queda de saldo sem job pendente compatível' })
        out.unattributed = drop
      }
    }
    this.expireFreeJobs(sample.atMs)
    return out
  }

  /** Quantas gerações em voo/aguardando débito existem (para o amostrador saber se precisa continuar lendo). */
  openJobs(): number {
    return this.s.jobs.filter((j) => j.state === 'in_flight' || j.state === 'awaiting_debit').length
  }

  /** Remove jobs liquidados há mais de `keepMs` (o estado persistido não cresce sem limite). */
  compact(nowMs: number, keepMs = 24 * 60 * 60_000): void {
    this.s.jobs = this.s.jobs.filter((j) => j.state === 'in_flight' || j.state === 'awaiting_debit' || (j.finishedAtMs ?? nowMs) > nowMs - keepMs)
  }

  private charge(j: LedgerJob, amount: number, out: { attributed: Array<{ jobId: string; runId: string; amount: number }> }): void {
    j.charged += amount
    if (j.state === 'awaiting_debit') j.state = 'settled'
    out.attributed.push({ jobId: j.jobId, runId: j.runId, amount })
  }

  private expireFreeJobs(nowMs: number): void {
    for (const j of this.s.jobs) {
      if (j.state !== 'awaiting_debit' || j.finishedAtMs == null) continue
      if (nowMs - j.finishedAtMs < this.opts.maxDebitDelayMs) continue
      j.state = 'settled'
      if (j.charged === 0) {
        j.settledFree = true
        // Gratuito comprovado só reduz o aprendido se nunca houve cobrança desta chave.
        if (typeof this.s.unitCost[j.key] !== 'number') this.s.unitCost[j.key] = 0
      }
    }
  }
}
