/**
 * Governador global de despacho para o Google Flow (FlowPilot), compartilhado por TODAS as produções.
 *
 * Fatos medidos (auditoria 30/11/2026, FlowPilot 0.1.5):
 *  - O FlowPilot executa no máximo 1 geração por vez (imagem e vídeo somados), com uma única aba/perfil;
 *    `POST /jobs` nunca recusa: enfileira em ordem de chegada (FIFO) e o lock fica preso durante TODA a
 *    renderização remota (até 15 min imagem / 30 min vídeo).
 *  - Portanto "mais concorrência" não acelera o Flow: o ganho real vem de (1) nunca deixar o FlowPilot ocioso
 *    entre jobs (manter 1 job pronto na fila dele enquanto o anterior renderiza), (2) tirar QC/download/preflight
 *    do caminho crítico e (3) não colocar um vídeo Veo de até 30 min na frente de imagens prontas.
 *
 * Este governador:
 *  - limita os envios em voo (submetidos e ainda não concluídos) com capacidade ADAPTATIVA (1..max): sobe só após
 *    sucessos consecutivos estáveis e cai imediatamente diante de rate limit / sessão ocupada / falha de conexão;
 *  - escolhe o próximo pedido por prioridade (manual > lote > fundo) com ENVELHECIMENTO (sem starvation) e
 *    rodízio justo entre produções (nenhum projeto monopoliza o provedor);
 *  - segura vídeos enquanto houver imagens prontas, com proteção anti-starvation para o vídeo;
 *  - aplica esfriamento global do provedor em rate limit, sem consumir tentativas de ninguém;
 *  - ignora (sem rejeitar) pedidos de produções pausadas, que voltam a concorrer ao retomar.
 *
 * Não persiste promessas: cada produtor (lote de referências, lote de frames, fila manual) já persiste o próprio
 * estado e se re-registra após reinicialização. O governador é a arbitragem em processo.
 */

import type { FlowErrorCategory } from './flowErrorTaxonomy'
import type { FlowCostKey } from '../../../shared/flowRealCostGuard'

export type FlowWorkKind = 'image' | 'video'
export type FlowWorkPriority = 'manual' | 'batch' | 'background'

export interface FlowDispatchRequest {
  runId: string
  kind: FlowWorkKind
  priority: FlowWorkPriority
  /** Chave única do alvo (ex.: `run:ref:ref-01-cantor`, `run:frame:12`, `run:broll:12`). */
  targetKey: string
  label?: string
  /** Cancela a espera (pausa/cancelamento do produtor). */
  signal?: { readonly aborted: boolean }
  /**
   * Modelo/tipo/saídas do envio. Com uma trava de crédito configurada, o envio só é concedido se o custo REAL
   * esperado couber no orçamento autorizado da produção; sem `costKey`, nada muda (compatível com produtores antigos).
   */
  costKey?: FlowCostKey
}

/** Razão de créditos reais (ver `src/shared/flowCreditLedger.ts`) visto pelo governador. */
export interface FlowCreditGate {
  canSubmit(runId: string, costKey: FlowCostKey): { ok: true } | { ok: false; reason: string; detail: string }
  recordSubmit(input: { jobId: string; runId: string; costKey: FlowCostKey; atMs: number }): void
  recordFinish(input: { jobId: string; atMs: number; submittedToFlow: boolean }): void
}

/** Envio recusado por orçamento/prova de custo: afeta só a produção do pedido; as demais seguem. */
export class FlowCreditBlockedError extends Error {
  readonly code = 'FLOW_CREDIT_BUDGET_BLOCKED'
  constructor(
    readonly runId: string,
    readonly reason: string,
    detail: string,
  ) {
    super(detail)
  }
}

export interface FlowDispatchLease {
  readonly id: string
  readonly runId: string
  readonly kind: FlowWorkKind
  readonly priority: FlowWorkPriority
  readonly targetKey: string
  readonly grantedAtMs: number
  readonly waitedMs: number
  /**
   * Libera o slot. `category` (falha) alimenta a capacidade adaptativa e o esfriamento. `submittedToFlow=false`
   * (falhou antes do clique de envio) libera a reserva de crédito na hora; o padrão conservador é `true`.
   */
  release(outcome: { ok: boolean; category?: FlowErrorCategory | null; submittedToFlow?: boolean }): void
}

export interface FlowDispatchGovernorOptions {
  minCapacity?: number
  maxCapacity?: number
  initialCapacity?: number
  /** Sucessos consecutivos sem falha de infraestrutura para subir a capacidade em +1. */
  successesToGrow?: number
  maxVideosInFlight?: number
  /** Um vídeo esperando há mais que isto passa à frente de imagens (anti-starvation). */
  videoMaxHoldMs?: number
  /** Depois de N imagens concedidas desde o último vídeo, um vídeo pendente é liberado. */
  videoAfterImages?: number
  /** A cada `agingStepMs` de espera, o pedido sobe um degrau de prioridade. */
  agingStepMs?: number
  /** Sobrescreve tempos de esfriamento global do provedor por categoria (ex.: valores curtos em testes). */
  cooldownMsByCategory?: Partial<Record<FlowErrorCategory, number>>
  now?: () => number
  /** Agendador de reavaliação (testes podem injetar). */
  setTimer?: (fn: () => void, ms: number) => unknown
  creditGate?: FlowCreditGate | null
}

interface Waiter {
  seq: number
  req: FlowDispatchRequest
  enqueuedAtMs: number
  resolve: (lease: FlowDispatchLease) => void
  reject: (err: Error) => void
}

interface ActiveLease {
  id: string
  runId: string
  kind: FlowWorkKind
  priority: FlowWorkPriority
  targetKey: string
  label?: string
  grantedAtMs: number
  costKey?: FlowCostKey
}

const PRIORITY_RANK: Record<FlowWorkPriority, number> = { manual: 0, batch: 1, background: 2 }

export class FlowDispatchAbortedError extends Error {
  readonly code = 'FLOW_DISPATCH_ABORTED'
  constructor(message = 'Espera pelo Google Flow cancelada (produção pausada ou cancelada).') {
    super(message)
  }
}

export interface FlowDispatchSnapshot {
  capacity: number
  minCapacity: number
  maxCapacity: number
  inFlight: Array<{ runId: string; kind: FlowWorkKind; priority: FlowWorkPriority; targetKey: string; label?: string; runningMs: number }>
  waiting: Array<{ runId: string; kind: FlowWorkKind; priority: FlowWorkPriority; targetKey: string; label?: string; waitingMs: number; heldReason: string | null }>
  providerCooldownUntilMs: number | null
  providerCooldownReason: FlowErrorCategory | null
  pausedRuns: string[]
  metrics: {
    granted: number
    succeeded: number
    failed: number
    transientFailures: number
    consecutiveSuccesses: number
    avgWaitMs: number | null
    avgHoldMsImage: number | null
    avgHoldMsVideo: number | null
  }
}

const INFRA_SHRINK_CATEGORIES = new Set<FlowErrorCategory>([
  'rate_limit',
  'session_busy',
  'connection_failure',
  'temporarily_unavailable',
])

const COOLDOWN_MS_BY_CATEGORY: Partial<Record<FlowErrorCategory, number>> = {
  rate_limit: 90_000,
  temporarily_unavailable: 15_000,
  connection_failure: 10_000,
}

function rollingAvg(list: number[]): number | null {
  if (list.length === 0) return null
  return Math.round(list.reduce((a, b) => a + b, 0) / list.length)
}

export class FlowDispatchGovernor {
  private readonly minCapacity: number
  private readonly maxCapacity: number
  private capacity: number
  private readonly successesToGrow: number
  private readonly maxVideosInFlight: number
  private readonly videoMaxHoldMs: number
  private readonly videoAfterImages: number
  private readonly agingStepMs: number
  private readonly cooldownMsByCategory: Partial<Record<FlowErrorCategory, number>>
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private creditGate: FlowCreditGate | null

  private readonly waiters: Waiter[] = []
  private readonly active = new Map<string, ActiveLease>()
  private readonly pausedRuns = new Set<string>()
  private readonly lastGrantAtByRun = new Map<string, number>()
  private seq = 0
  private leaseSeq = 0
  private consecutiveSuccesses = 0
  private imagesSinceLastVideo = 0
  private cooldownUntilMs = 0
  private cooldownReason: FlowErrorCategory | null = null
  private cooldownStreak = 0
  private timerArmedForMs = 0
  private granted = 0
  private succeeded = 0
  private failed = 0
  private transientFailures = 0
  private readonly waitSamples: number[] = []
  private readonly holdSamples: Record<FlowWorkKind, number[]> = { image: [], video: [] }

  constructor(opts: FlowDispatchGovernorOptions = {}) {
    this.minCapacity = Math.max(1, Math.floor(opts.minCapacity ?? 1))
    this.maxCapacity = Math.max(this.minCapacity, Math.floor(opts.maxCapacity ?? 2))
    this.capacity = Math.min(this.maxCapacity, Math.max(this.minCapacity, Math.floor(opts.initialCapacity ?? this.minCapacity)))
    this.successesToGrow = Math.max(1, Math.floor(opts.successesToGrow ?? 3))
    this.maxVideosInFlight = Math.max(1, Math.floor(opts.maxVideosInFlight ?? 1))
    this.videoMaxHoldMs = Math.max(0, opts.videoMaxHoldMs ?? 15 * 60_000)
    this.videoAfterImages = Math.max(1, Math.floor(opts.videoAfterImages ?? 8))
    this.agingStepMs = Math.max(1_000, opts.agingStepMs ?? 3 * 60_000)
    this.cooldownMsByCategory = { ...COOLDOWN_MS_BY_CATEGORY, ...(opts.cooldownMsByCategory ?? {}) }
    this.now = opts.now ?? Date.now
    this.creditGate = opts.creditGate ?? null
    this.setTimer =
      opts.setTimer ??
      ((fn, ms) => {
        const t = setTimeout(fn, ms)
        ;(t as { unref?: () => void }).unref?.()
        return t
      })
  }

  /** Aguarda um slot do provedor. Nunca rejeita por ocupação: só por cancelamento do produtor. */
  acquire(req: FlowDispatchRequest): Promise<FlowDispatchLease> {
    if (req.signal?.aborted) return Promise.reject(new FlowDispatchAbortedError())
    return new Promise<FlowDispatchLease>((resolve, reject) => {
      this.waiters.push({ seq: ++this.seq, req, enqueuedAtMs: this.now(), resolve, reject })
      this.pump()
    })
  }

  /** Liga (ou desliga com `null`) a prova de custo real por produção. */
  setCreditGate(gate: FlowCreditGate | null): void {
    this.creditGate = gate
    this.pump()
  }

  /** Há um envio em voo ou aguardando para este alvo (deduplicação entre lote e pedidos manuais). */
  isTargetBusy(targetKey: string): boolean {
    for (const a of this.active.values()) if (a.targetKey === targetKey) return true
    return this.waiters.some((w) => w.req.targetKey === targetKey)
  }

  hasPendingImageWork(): boolean {
    return this.waiters.some((w) => w.req.kind === 'image' && !this.pausedRuns.has(w.req.runId))
  }

  pauseRun(runId: string): void {
    this.pausedRuns.add(runId)
  }

  resumeRun(runId: string): void {
    this.pausedRuns.delete(runId)
    this.pump()
  }

  isRunPaused(runId: string): boolean {
    return this.pausedRuns.has(runId)
  }

  /** Cancela as esperas (não os envios já feitos) de uma produção. */
  cancelWaiting(runId: string, predicate?: (req: FlowDispatchRequest) => boolean): number {
    let cancelled = 0
    for (let i = this.waiters.length - 1; i >= 0; i -= 1) {
      const w = this.waiters[i]!
      if (w.req.runId === runId && (!predicate || predicate(w.req))) {
        this.waiters.splice(i, 1)
        cancelled += 1
        w.reject(new FlowDispatchAbortedError())
      }
    }
    if (cancelled > 0) this.pump()
    return cancelled
  }

  getCapacity(): number {
    return this.capacity
  }

  /**
   * Sincroniza com a capacidade explicitamente reportada pelo provedor (ex.: FlowPilot multi-aba
   * ou ambiente de teste com `maxConcurrency > 1`). Nunca reduz abaixo de `minCapacity` nem
   * ignora rate limit ativo (`cooldownUntilMs`).
   */
  syncProviderReportedCapacity(reportedMax: number): void {
    const clean = Math.max(1, Math.min(4, Math.floor(reportedMax)))
    if (clean > this.capacity && this.cooldownUntilMs <= this.now()) {
      this.capacity = Math.min(Math.max(this.maxCapacity, clean), clean)
      this.pump()
    }
  }

  getSnapshot(): FlowDispatchSnapshot {
    const nowMs = this.now()
    return {
      capacity: this.capacity,
      minCapacity: this.minCapacity,
      maxCapacity: this.maxCapacity,
      inFlight: [...this.active.values()].map((a) => ({
        runId: a.runId,
        kind: a.kind,
        priority: a.priority,
        targetKey: a.targetKey,
        label: a.label,
        runningMs: nowMs - a.grantedAtMs,
      })),
      waiting: this.waiters.map((w) => ({
        runId: w.req.runId,
        kind: w.req.kind,
        priority: w.req.priority,
        targetKey: w.req.targetKey,
        label: w.req.label,
        waitingMs: nowMs - w.enqueuedAtMs,
        heldReason: this.heldReason(w, nowMs),
      })),
      providerCooldownUntilMs: this.cooldownUntilMs > nowMs ? this.cooldownUntilMs : null,
      providerCooldownReason: this.cooldownUntilMs > nowMs ? this.cooldownReason : null,
      pausedRuns: [...this.pausedRuns],
      metrics: {
        granted: this.granted,
        succeeded: this.succeeded,
        failed: this.failed,
        transientFailures: this.transientFailures,
        consecutiveSuccesses: this.consecutiveSuccesses,
        avgWaitMs: rollingAvg(this.waitSamples),
        avgHoldMsImage: rollingAvg(this.holdSamples.image),
        avgHoldMsVideo: rollingAvg(this.holdSamples.video),
      },
    }
  }

  private heldReason(w: Waiter, nowMs: number): string | null {
    if (this.pausedRuns.has(w.req.runId)) return 'Produção pausada'
    if (this.cooldownUntilMs > nowMs) return 'Provedor esfriando após limite/instabilidade'
    if (this.active.size >= this.capacity) return 'Aguardando provedor (capacidade em uso)'
    if (w.req.kind === 'video' && !this.videoMayGo(w, nowMs)) return 'Vídeo aguardando: imagens prontas têm prioridade'
    return null
  }

  private videosInFlight(): number {
    let n = 0
    for (const a of this.active.values()) if (a.kind === 'video') n += 1
    return n
  }

  private videoMayGo(w: Waiter, nowMs: number): boolean {
    if (this.videosInFlight() >= this.maxVideosInFlight) return false
    const imagesWaiting = this.waiters.some(
      (o) => o !== w && o.req.kind === 'image' && !this.pausedRuns.has(o.req.runId),
    )
    if (!imagesWaiting) return true
    if (nowMs - w.enqueuedAtMs >= this.videoMaxHoldMs) return true
    return this.imagesSinceLastVideo >= this.videoAfterImages
  }

  private effectiveRank(w: Waiter, nowMs: number): number {
    const aged = Math.floor((nowMs - w.enqueuedAtMs) / this.agingStepMs)
    return PRIORITY_RANK[w.req.priority] - aged
  }

  private pickNext(nowMs: number): number {
    let bestIdx = -1
    let best: { rank: number; lastGrant: number; seq: number } | null = null
    for (let i = 0; i < this.waiters.length; i += 1) {
      const w = this.waiters[i]!
      if (this.pausedRuns.has(w.req.runId)) continue
      if (w.req.signal?.aborted) continue
      if (w.req.kind === 'video' && !this.videoMayGo(w, nowMs)) continue
      // Um mesmo alvo nunca tem dois envios simultâneos.
      let targetActive = false
      for (const a of this.active.values()) if (a.targetKey === w.req.targetKey) targetActive = true
      if (targetActive) continue
      const cand = {
        rank: this.effectiveRank(w, nowMs),
        lastGrant: this.lastGrantAtByRun.get(w.req.runId) ?? 0,
        seq: w.seq,
      }
      if (
        !best ||
        cand.rank < best.rank ||
        (cand.rank === best.rank && cand.lastGrant < best.lastGrant) ||
        (cand.rank === best.rank && cand.lastGrant === best.lastGrant && cand.seq < best.seq)
      ) {
        best = cand
        bestIdx = i
      }
    }
    return bestIdx
  }

  private armTimer(atMs: number): void {
    const nowMs = this.now()
    if (this.timerArmedForMs > nowMs && this.timerArmedForMs <= atMs) return
    this.timerArmedForMs = atMs
    this.setTimer(() => {
      this.timerArmedForMs = 0
      this.pump()
    }, Math.max(50, atMs - nowMs))
  }

  private pump(): void {
    // Remove esperas abortadas.
    for (let i = this.waiters.length - 1; i >= 0; i -= 1) {
      const w = this.waiters[i]!
      if (w.req.signal?.aborted) {
        this.waiters.splice(i, 1)
        w.reject(new FlowDispatchAbortedError())
      }
    }
    const nowMs = this.now()
    if (this.cooldownUntilMs > nowMs) {
      if (this.waiters.length > 0) this.armTimer(this.cooldownUntilMs)
      return
    }
    while (this.active.size < this.capacity && this.waiters.length > 0) {
      const idx = this.pickNext(nowMs)
      if (idx === -1) break
      const [w] = this.waiters.splice(idx, 1)
      if (this.creditGate && w!.req.costKey) {
        const decision = this.creditGate.canSubmit(w!.req.runId, w!.req.costKey)
        if (!decision.ok) {
          w!.reject(new FlowCreditBlockedError(w!.req.runId, decision.reason, decision.detail))
          continue
        }
      }
      this.grant(w!, nowMs)
    }
    // Reavalia periodicamente: envelhecimento, anti-starvation de vídeo e sinais de aborto.
    if (this.waiters.length > 0) this.armTimer(nowMs + Math.min(this.agingStepMs, 30_000))
  }

  private grant(w: Waiter, nowMs: number): void {
    const id = `fdl-${++this.leaseSeq}`
    const lease: ActiveLease = {
      id,
      runId: w.req.runId,
      kind: w.req.kind,
      priority: w.req.priority,
      targetKey: w.req.targetKey,
      label: w.req.label,
      grantedAtMs: nowMs,
      costKey: w.req.costKey,
    }
    this.active.set(id, lease)
    if (this.creditGate && lease.costKey) {
      this.creditGate.recordSubmit({ jobId: id, runId: lease.runId, costKey: lease.costKey, atMs: nowMs })
    }
    this.lastGrantAtByRun.set(w.req.runId, nowMs)
    this.granted += 1
    if (w.req.kind === 'video') this.imagesSinceLastVideo = 0
    else this.imagesSinceLastVideo += 1
    const waitedMs = nowMs - w.enqueuedAtMs
    this.waitSamples.push(waitedMs)
    if (this.waitSamples.length > 50) this.waitSamples.shift()
    let released = false
    w.resolve({
      id,
      runId: lease.runId,
      kind: lease.kind,
      priority: lease.priority,
      targetKey: lease.targetKey,
      grantedAtMs: nowMs,
      waitedMs,
      release: (outcome) => {
        if (released) return
        released = true
        this.onRelease(lease, outcome)
      },
    })
  }

  private onRelease(
    lease: ActiveLease,
    outcome: { ok: boolean; category?: FlowErrorCategory | null; submittedToFlow?: boolean },
  ): void {
    this.active.delete(lease.id)
    const nowMs = this.now()
    if (this.creditGate && lease.costKey) {
      this.creditGate.recordFinish({ jobId: lease.id, atMs: nowMs, submittedToFlow: outcome.submittedToFlow ?? true })
    }
    const hold = this.holdSamples[lease.kind]
    hold.push(nowMs - lease.grantedAtMs)
    if (hold.length > 50) hold.shift()
    if (outcome.ok) {
      this.succeeded += 1
      this.consecutiveSuccesses += 1
      this.cooldownStreak = 0
      if (this.consecutiveSuccesses >= this.successesToGrow && this.capacity < this.maxCapacity) {
        this.capacity += 1
        this.consecutiveSuccesses = 0
      }
    } else {
      this.failed += 1
      const cat = outcome.category ?? null
      if (cat && INFRA_SHRINK_CATEGORIES.has(cat)) {
        this.transientFailures += 1
        this.consecutiveSuccesses = 0
        this.capacity = this.minCapacity
        const base = this.cooldownMsByCategory[cat]
        if (base) {
          this.cooldownStreak += 1
          const ms = Math.min(15 * 60_000, base * 2 ** Math.min(4, this.cooldownStreak - 1))
          this.cooldownUntilMs = Math.max(this.cooldownUntilMs, nowMs + ms)
          this.cooldownReason = cat
        }
      } else if (cat && cat !== 'qc_rejection' && cat !== 'invalid_request') {
        // Falhas técnicas comuns não derrubam a capacidade, mas zeram a sequência de estabilidade.
        this.consecutiveSuccesses = 0
      }
    }
    this.pump()
  }
}

/** Instância única do processo: todas as produções disputam o MESMO FlowPilot. */
let sharedGovernor: FlowDispatchGovernor | null = null

export function getSharedFlowDispatchGovernor(): FlowDispatchGovernor {
  if (!sharedGovernor) {
    const envMax = Number(process.env.ATLAS_FLOW_MAX_IN_FLIGHT)
    // Raias de projeto no FlowPilot (flowPilotConcurrencyPatch): +1 pronto na fila para não haver ociosidade.
    const flowPilotLanes = Math.max(1, Math.min(4, Math.floor(Number(process.env.ATLAS_FLOWPILOT_MAX_CONCURRENCY ?? '1')) || 1))
    sharedGovernor = new FlowDispatchGovernor({
      minCapacity: 1,
      // 2 = um job renderizando + um pronto na fila do FlowPilot (elimina a ociosidade entre jobs).
      // Acima disso o FlowPilot só acumula fila cega e perde a capacidade de reordenar prioridades.
      maxCapacity: Number.isFinite(envMax) && envMax >= 1 ? Math.min(5, Math.floor(envMax)) : flowPilotLanes + 1,
      initialCapacity: 1,
    })
  }
  return sharedGovernor
}

/** Somente testes. */
export function resetSharedFlowDispatchGovernorForTests(next?: FlowDispatchGovernor): void {
  sharedGovernor = next ?? null
}

/** Chaves canônicas de alvo (mesmas no lote e no pedido manual). */
export const flowTargetKey = {
  reference: (runId: string, refId: string) => `${runId}:ref:${refId}`,
  frame: (runId: string, sceneNumber: number) => `${runId}:frame:${sceneNumber}`,
  broll: (runId: string, sceneNumber: number) => `${runId}:broll:${sceneNumber}`,
}
