/**
 * Proteção de CUSTO REAL das gerações no Google Flow.
 *
 * Por que existe: em 01/12/2026 o catálogo do FlowPilot (`GET /models`) listava "Nano Banana Pro" com 0 crédito
 * e o próprio FlowPilot registrou `credits: 0` em cada job, mas o saldo real da conta caiu 55 créditos em 5 jobs.
 * Catálogo e contador interno não são prova de custo. A única prova é o saldo lido no painel do Flow
 * (`GET /credits?flow=1` → `flowBalance.credits`) antes e depois de cada geração.
 *
 * O que faz (sem dependências do Electron, utilizável no processo principal, em scripts e em testes):
 * - `preflight`: lê o saldo real ANTES de enviar; estima o custo pelo MAIOR valor entre o catálogo e o que já
 *   foi observado de verdade para o mesmo modelo/saídas; bloqueia se o saldo não puder ser lido ou se o custo
 *   estimado não couber no orçamento autorizado restante.
 * - `settle`: lê o saldo DEPOIS, calcula o custo real, registra a observação (aprendizado por modelo), registra
 *   divergência catálogo × real e sinaliza estouro de orçamento para quem chamou interromper o lote.
 *
 * Sintaxe só "apagável" (sem enum/namespace/parameter properties) para o Node executar o .ts diretamente.
 */

export type FlowCostKey = { model: string; kind: 'image' | 'video'; outputs?: number; durationSec?: number }

export type FlowCostObservation = {
  key: string
  realCost: number
  catalogCost: number | null
  balanceBefore: number
  balanceAfter: number
  jobId: string | null
  at: string
}

export type FlowCostDivergence = FlowCostObservation & { reason: 'catalog_understated' | 'catalog_overstated' }

export type FlowCostStoreData = {
  version: 1
  observations: FlowCostObservation[]
  /** Maior custo real já observado por chave (modelo|tipo|saídas|duração). */
  observedMax: Record<string, number>
  divergences: FlowCostDivergence[]
}

export interface FlowCostStore {
  load(): FlowCostStoreData
  save(data: FlowCostStoreData): void
}

export type FlowBalanceReader = () => Promise<number | null>

export type FlowBudget = {
  /** Créditos autorizados pelo usuário para esta sessão/lote (0 = só gratuito comprovado). */
  authorized: number
  /** Já consumido de verdade dentro deste orçamento. */
  spent: number
}

export type PreflightResult =
  | { ok: true; balanceBefore: number; expectedCost: number; basis: 'observed' | 'catalog' | 'unknown_assumed_free_probe' }
  | { ok: false; reason: 'balance_unreadable' | 'over_budget' | 'unknown_cost_without_budget'; detail: string; balanceBefore: number | null; expectedCost: number | null }

export type SettleResult = {
  realCost: number | null
  balanceAfter: number | null
  divergence: FlowCostDivergence | null
  /** true quando o gasto acumulado passou do autorizado: quem chamou deve parar o lote. */
  overBudget: boolean
  /** true quando o saldo pós-job não pôde ser lido: tratar como bloqueio até reconciliar. */
  unverified: boolean
}

export function emptyFlowCostStore(): FlowCostStoreData {
  return { version: 1, observations: [], observedMax: {}, divergences: [] }
}

export function flowCostKey(k: FlowCostKey): string {
  return [k.model.trim().toLowerCase(), k.kind, `o${k.outputs ?? 1}`, k.kind === 'video' ? `d${k.durationSec ?? 0}` : ''].join('|')
}

/**
 * O Flow pode debitar com ATRASO (medido em 01/12: jobs de imagem com 4 saídas mostraram saldo intacto logo após
 * terminar e o débito apareceu minutos depois). Por isso o custo só é liquidado quando o saldo para de mudar.
 */
export type FlowSettleWindow = {
  /** Espera mínima antes de considerar o saldo final. */
  minWaitMs: number
  /** Intervalo entre leituras. */
  pollMs: number
  /** Leituras iguais consecutivas exigidas (depois da espera mínima). */
  stableReads: number
  /** Desiste depois disso e marca o custo como não verificado. */
  maxWaitMs: number
}

export const DEFAULT_SETTLE_WINDOW: FlowSettleWindow = { minWaitMs: 90_000, pollMs: 20_000, stableReads: 3, maxWaitMs: 6 * 60_000 }

export class FlowRealCostGuard {
  private readonly readBalance: FlowBalanceReader
  private readonly store: FlowCostStore
  private readonly now: () => Date
  private readonly sleep: (ms: number) => Promise<void>
  private readonly window: FlowSettleWindow
  private budget: FlowBudget

  constructor(opts: {
    readBalance: FlowBalanceReader
    store: FlowCostStore
    budget: FlowBudget
    now?: () => Date
    sleep?: (ms: number) => Promise<void>
    settleWindow?: Partial<FlowSettleWindow>
  }) {
    this.readBalance = opts.readBalance
    this.store = opts.store
    this.budget = { ...opts.budget }
    this.now = opts.now ?? (() => new Date())
    this.sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)))
    this.window = { ...DEFAULT_SETTLE_WINDOW, ...(opts.settleWindow ?? {}) }
  }

  /** Lê o saldo até estabilizar (débito atrasado do Flow). `null` se nunca estabilizar ou não puder ser lido. */
  async readSettledBalance(): Promise<number | null> {
    const w = this.window
    let waited = 0
    if (w.minWaitMs > 0) {
      await this.sleep(w.minWaitMs)
      waited += w.minWaitMs
    }
    let last: number | null = null
    let same = 0
    for (;;) {
      const v = await this.safeRead()
      if (v != null) {
        same = last != null && v === last ? same + 1 : 1
        last = v
        if (same >= w.stableReads) return v
      }
      if (waited >= w.maxWaitMs) return null
      await this.sleep(w.pollMs)
      waited += w.pollMs
    }
  }

  get remaining(): number {
    return Math.max(0, this.budget.authorized - this.budget.spent)
  }

  get spent(): number {
    return this.budget.spent
  }

  /** Custo esperado: o maior entre catálogo e o observado de verdade (nunca confia só no catálogo). */
  expectedCost(key: FlowCostKey, catalogCost: number | null): { cost: number | null; basis: 'observed' | 'catalog' | null } {
    const observed = this.store.load().observedMax[flowCostKey(key)]
    const hasObs = typeof observed === 'number'
    const hasCat = typeof catalogCost === 'number' && Number.isFinite(catalogCost)
    if (hasObs && hasCat) return observed >= (catalogCost as number) ? { cost: observed, basis: 'observed' } : { cost: catalogCost, basis: 'catalog' }
    if (hasObs) return { cost: observed, basis: 'observed' }
    if (hasCat) return { cost: catalogCost, basis: 'catalog' }
    return { cost: null, basis: null }
  }

  async preflight(key: FlowCostKey, catalogCost: number | null): Promise<PreflightResult> {
    // O saldo de partida também precisa estar estável: um débito atrasado de outro job seria atribuído a este.
    const balanceBefore = await this.readSettledBalanceQuick()
    if (balanceBefore == null) {
      return { ok: false, reason: 'balance_unreadable', detail: 'Saldo real do Flow ilegível; nenhuma geração sem prova de custo.', balanceBefore: null, expectedCost: null }
    }
    const { cost, basis } = this.expectedCost(key, catalogCost)
    if (cost == null) {
      // Custo desconhecido: só segue se houver orçamento para o pior caso conhecido da conta (não há) → exige orçamento > 0.
      if (this.remaining <= 0) {
        return { ok: false, reason: 'unknown_cost_without_budget', detail: `Custo de "${key.model}" desconhecido e nenhum crédito autorizado.`, balanceBefore, expectedCost: null }
      }
      return { ok: true, balanceBefore, expectedCost: 0, basis: 'unknown_assumed_free_probe' }
    }
    // Catálogo diz 0 mas o real nunca foi medido: permitido como sonda, e o settle interrompe se cobrar.
    if (cost > this.remaining) {
      return { ok: false, reason: 'over_budget', detail: `Custo esperado ${cost} > restante autorizado ${this.remaining}.`, balanceBefore, expectedCost: cost }
    }
    return { ok: true, balanceBefore, expectedCost: cost, basis: basis ?? 'catalog' }
  }

  /**
   * Registra o resultado. `balanceAfterHint` pode vir do próprio job (FlowPilot devolve `balance`), mas só é
   * usado se o saldo não puder ser relido do painel — e nesse caso o resultado é marcado como não verificado.
   */
  async settle(input: { key: FlowCostKey; catalogCost: number | null; balanceBefore: number; jobId?: string | null; balanceAfterHint?: number | null }): Promise<SettleResult> {
    const read = await this.readSettledBalance()
    const balanceAfter = read ?? (typeof input.balanceAfterHint === 'number' ? input.balanceAfterHint : null)
    if (balanceAfter == null) {
      return { realCost: null, balanceAfter: null, divergence: null, overBudget: true, unverified: true }
    }
    // Saldo pode subir (renovação mensal, compra): nunca conta custo negativo.
    const realCost = Math.max(0, input.balanceBefore - balanceAfter)
    this.budget.spent += realCost
    const data = this.store.load()
    const keyStr = flowCostKey(input.key)
    const obs: FlowCostObservation = {
      key: keyStr,
      realCost,
      catalogCost: input.catalogCost,
      balanceBefore: input.balanceBefore,
      balanceAfter,
      jobId: input.jobId ?? null,
      at: this.now().toISOString(),
    }
    data.observations.push(obs)
    data.observedMax[keyStr] = Math.max(data.observedMax[keyStr] ?? 0, realCost)
    let divergence: FlowCostDivergence | null = null
    if (typeof input.catalogCost === 'number' && realCost !== input.catalogCost) {
      divergence = { ...obs, reason: realCost > input.catalogCost ? 'catalog_understated' : 'catalog_overstated' }
      data.divergences.push(divergence)
    }
    this.store.save(data)
    return { realCost, balanceAfter, divergence, overBudget: this.budget.spent > this.budget.authorized, unverified: read == null }
  }

  /** Antes de enviar: duas leituras iguais separadas por `pollMs` (sem a espera mínima). */
  private async readSettledBalanceQuick(): Promise<number | null> {
    let last = await this.safeRead()
    for (let waited = 0; waited <= this.window.maxWaitMs; waited += this.window.pollMs) {
      await this.sleep(this.window.pollMs)
      const v = await this.safeRead()
      if (v != null && v === last) return v
      last = v
    }
    return null
  }

  private async safeRead(): Promise<number | null> {
    try {
      const v = await this.readBalance()
      return typeof v === 'number' && Number.isFinite(v) ? v : null
    } catch {
      return null
    }
  }
}

/** Store em memória (testes e chamadas avulsas). */
export function memoryFlowCostStore(initial?: FlowCostStoreData): FlowCostStore {
  let data = initial ? structuredClone(initial) : emptyFlowCostStore()
  return {
    load: () => data,
    save: (next) => {
      data = next
    },
  }
}
