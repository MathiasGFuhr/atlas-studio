/**
 * Governador global de despacho para o Google Flow (FlowPilot), compartilhado por TODAS as produções.
 *
 * O FlowPilot 0.1.5 original usa uma aba. O hook de compatibilidade anuncia a capacidade
 * efetiva das raias por projeto. O governador arbitra o envio; o FlowPilot confirma a execução.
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
export type FlowProductionPhase = 'images' | 'videos' | 'idle'

export interface FlowDispatchRequest {
  runId: string
  kind: FlowWorkKind
  priority: FlowWorkPriority
  /** Chave única do alvo (ex.: `run:ref:ref-01-cantor`, `run:frame:12`, `run:broll:12`). */
  targetKey: string
  projectLane?: string
  label?: string
  /** Indica vídeo lento de baixa prioridade (ex.: Veo Lower Priority) para políticas justas de fila global. */
  isLowerPriority?: boolean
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

export interface ReapedFlowDispatchLease {
  id: string
  runId: string
  kind: FlowWorkKind
  targetKey: string
  projectLane?: string
  label?: string
  isLowerPriority?: boolean
  grantedAtMs: number
  lastHeartbeatAtMs: number
  reapedAtMs: number
  reason: 'max_ttl_exceeded' | 'inactivity_timeout' | 'manual_force_release'
}

export interface FlowDispatchLease {
  readonly id: string
  readonly runId: string
  readonly kind: FlowWorkKind
  readonly priority: FlowWorkPriority
  readonly targetKey: string
  readonly grantedAtMs: number
  readonly waitedMs: number
  readonly ttlMs: number
  /** Renova o heartbeat do lease enquanto a geração remota está comprovadamente ativa/saudável. */
  touch(stage?: string): void
  /** Indica se o lease expirou por inatividade ou teto máximo de posse. */
  isExpired(nowMs?: number): boolean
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
  /**
   * Máximo de gerações de IMAGEM simultâneas na MESMA raia de projeto (`projectLane`).
   * Padrão 1 (compatível com execução serial por projeto); sobe para 4–5 quando o provedor
   * reporta correlação determinística 1:1 por projeto (`sameProjectImageConcurrency`).
   * Vídeos continuam sempre exclusivos por `projectLane`.
   */
  sameProjectImageCapacity?: number
  /** Sucessos consecutivos sem falha de infraestrutura para subir a capacidade em +1. */
  successesToGrow?: number
  maxVideosInFlight?: number
  /** Um vídeo esperando há mais que isto passa à frente de imagens (anti-starvation). */
  videoMaxHoldMs?: number
  /** Depois de N imagens concedidas desde o último vídeo, um vídeo pendente é liberado. */
  videoAfterImages?: number
  /**
   * Janela breve (ms) após o término de uma imagem quando OUTRA produção ainda está ativamente na fase de imagens,
   * evitando que um vídeo Veo lento tome a raia exclusiva do FlowPilot durante o intervalo de reposição (50–1500ms).
   */
  imageRefillGraceMs?: number
  /** A cada `agingStepMs` de espera, o pedido sobe um degrau de prioridade. */
  agingStepMs?: number
  /** Sobrescreve tempos de esfriamento global do provedor por categoria (ex.: valores curtos em testes). */
  cooldownMsByCategory?: Partial<Record<FlowErrorCategory, number>>
  /** Teto máximo de posse de slot para gerações de imagem (padrão 20 min). */
  imageLeaseTtlMs?: number
  /** Teto máximo de posse de slot para gerações de vídeo (padrão 60 min — preserva Veo Lower Priority saudável). */
  videoLeaseTtlMs?: number
  /** Limite sem heartbeat (`touch()`) para imagem antes de colheita automática (padrão 12 min). */
  imageInactivityTtlMs?: number
  /** Limite sem heartbeat (`touch()`) para vídeo antes de colheita automática (padrão 25 min). */
  videoInactivityTtlMs?: number
  /** Callback acionado quando um slot preso/expirado é liberado automaticamente. */
  onLeaseReaped?: (reaped: ReapedFlowDispatchLease) => void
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
  projectLane?: string
  label?: string
  isLowerPriority?: boolean
  grantedAtMs: number
  lastHeartbeatAtMs: number
  maxTtlMs: number
  inactivityTtlMs: number
  stage?: string
  released: boolean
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
  sameProjectImageCapacity: number
  inFlight: Array<{
    id: string
    runId: string
    kind: FlowWorkKind
    priority: FlowWorkPriority
    targetKey: string
    label?: string
    isLowerPriority?: boolean
    runningMs: number
    inactivityMs: number
    stage?: string
    expired: boolean
  }>
  waiting: Array<{ runId: string; kind: FlowWorkKind; priority: FlowWorkPriority; targetKey: string; label?: string; isLowerPriority?: boolean; waitingMs: number; heldReason: string | null }>
  providerCooldownUntilMs: number | null
  providerCooldownReason: FlowErrorCategory | null
  pausedRuns: string[]
  isolatedRuns: Array<{ runId: string; untilMs: number; reason: string }>
  activeImagePhaseRuns?: Array<{ runId: string; pendingImagesCount: number }>
  metrics: {
    granted: number
    succeeded: number
    failed: number
    transientFailures: number
    consecutiveSuccesses: number
    reapedLeases: number
    peakInFlight: number
    peakInFlightImage: number
    avgWaitMs: number | null
    avgRefillGapMs: number | null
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
  rate_limit: 30_000,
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
  private reportedCapacity: number | null = null
  private capacity: number
  private sameProjectImageCapacity: number
  private readonly successesToGrow: number
  private readonly maxVideosInFlight: number
  private readonly videoMaxHoldMs: number
  private readonly videoAfterImages: number
  private readonly imageRefillGraceMs: number
  private readonly agingStepMs: number
  private readonly cooldownMsByCategory: Partial<Record<FlowErrorCategory, number>>
  private readonly imageLeaseTtlMs: number
  private readonly videoLeaseTtlMs: number
  private readonly imageInactivityTtlMs: number
  private readonly videoInactivityTtlMs: number
  private readonly onLeaseReaped?: (reaped: ReapedFlowDispatchLease) => void
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => unknown
  private creditGate: FlowCreditGate | null

  private readonly waiters: Waiter[] = []
  private readonly active = new Map<string, ActiveLease>()
  private readonly pausedRuns = new Set<string>()
  private readonly isolatedRuns = new Map<string, { untilMs: number; reason: string }>()
  private readonly runPhases = new Map<string, { phase: FlowProductionPhase; pendingImagesCount: number; updatedAtMs: number }>()
  private readonly lastGrantSeqByRun = new Map<string, number>()
  private seq = 0
  private leaseSeq = 0
  private grantOrderSeq = 0
  private consecutiveSuccesses = 0
  private reapedLeases = 0
  private imagesSinceLastVideo = 0
  private cooldownUntilMs = 0
  private cooldownReason: FlowErrorCategory | null = null
  private cooldownStreak = 0
  private timerArmedForMs = 0
  private granted = 0
  private succeeded = 0
  private failed = 0
  private transientFailures = 0
  private peakInFlight = 0
  private peakInFlightImage = 0
  private lastImageReleaseAtMs: number | null = null
  private readonly waitSamples: number[] = []
  private readonly refillGapSamples: number[] = []
  private readonly holdSamples: Record<FlowWorkKind, number[]> = { image: [], video: [] }

  constructor(opts: FlowDispatchGovernorOptions = {}) {
    this.minCapacity = Math.max(1, Math.floor(opts.minCapacity ?? 1))
    this.maxCapacity = Math.max(this.minCapacity, Math.floor(opts.maxCapacity ?? 3))
    this.capacity = Math.min(this.maxCapacity, Math.max(this.minCapacity, Math.floor(opts.initialCapacity ?? this.minCapacity)))
    this.sameProjectImageCapacity = Math.min(
      this.maxCapacity,
      Math.max(1, Math.floor(opts.sameProjectImageCapacity ?? 1)),
    )
    this.successesToGrow = Math.max(1, Math.floor(opts.successesToGrow ?? 2))
    this.maxVideosInFlight = Math.max(1, Math.floor(opts.maxVideosInFlight ?? 1))
    this.videoMaxHoldMs = Math.max(0, opts.videoMaxHoldMs ?? 15 * 60_000)
    this.videoAfterImages = Math.max(1, Math.floor(opts.videoAfterImages ?? 8))
    this.imageRefillGraceMs = Math.max(0, Math.floor(opts.imageRefillGraceMs ?? 2_500))
    this.agingStepMs = Math.max(1_000, opts.agingStepMs ?? 3 * 60_000)
    this.cooldownMsByCategory = { ...COOLDOWN_MS_BY_CATEGORY, ...(opts.cooldownMsByCategory ?? {}) }
    this.imageLeaseTtlMs = Math.max(1_000, opts.imageLeaseTtlMs ?? 20 * 60_000)
    this.videoLeaseTtlMs = Math.max(1_000, opts.videoLeaseTtlMs ?? 60 * 60_000)
    this.imageInactivityTtlMs = Math.max(500, opts.imageInactivityTtlMs ?? 12 * 60_000)
    this.videoInactivityTtlMs = Math.max(500, opts.videoInactivityTtlMs ?? 25 * 60_000)
    this.onLeaseReaped = opts.onLeaseReaped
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

  /**
   * Registra a fase operacional atual de uma produção (`images` vs `videos` vs `idle`) para
   * priorização global justa sem barreira global: produções na fase de imagens têm prioridade
   * sobre novos vídeos batch de outras produções, com anti-starvation garantido.
   */
  registerRunPhase(runId: string, phase: FlowProductionPhase, pendingImagesCount = 0): void {
    const normalizedPending = Math.max(0, Math.floor(pendingImagesCount))
    const prev = this.runPhases.get(runId)
    this.runPhases.set(runId, {
      phase,
      pendingImagesCount: normalizedPending,
      updatedAtMs: this.now(),
    })
    if (
      prev?.phase === 'images' &&
      (phase !== 'images' || normalizedPending === 0)
    ) {
      this.pump()
    }
  }

  unregisterRunPhase(runId: string): void {
    if (this.runPhases.delete(runId)) {
      this.pump()
    }
  }

  hasActiveImagePhaseRuns(excludeRunId?: string, nowMs = this.now()): boolean {
    for (const [runId, info] of this.runPhases.entries()) {
      if (excludeRunId && runId === excludeRunId) continue
      if (info.phase !== 'images' || info.pendingImagesCount <= 0) continue
      if (this.pausedRuns.has(runId)) continue
      if (this.isRunIsolated(runId, nowMs)) continue
      return true
    }
    return false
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

  /**
   * Isola temporariamente UMA produção específica após falha própria (ex.: modelo indisponível ou projeto
   * inacessível) sem bloquear nem derrubar a capacidade global para todas as outras produções.
   */
  isolateRun(runId: string, durationMs: number, reason: string): void {
    const untilMs = this.now() + Math.max(1_000, durationMs)
    this.isolatedRuns.set(runId, { untilMs, reason })
    this.armTimer(untilMs)
  }

  clearRunIsolation(runId: string): void {
    if (this.isolatedRuns.delete(runId)) {
      this.pump()
    }
  }

  private isRunIsolated(runId: string, nowMs: number): { untilMs: number; reason: string } | null {
    const entry = this.isolatedRuns.get(runId)
    if (!entry) return null
    if (entry.untilMs <= nowMs) {
      this.isolatedRuns.delete(runId)
      return null
    }
    return entry
  }

  /**
   * Colhe automaticamente slots ocupados por leases expirados (inatividade sem heartbeat ou
   * estouro do teto máximo), impedindo que um worker morto ou job travado prenda a fila global.
   */
  reapExpiredLeases(nowMs = this.now()): ReapedFlowDispatchLease[] {
    const reaped: ReapedFlowDispatchLease[] = []
    for (const [id, lease] of [...this.active.entries()]) {
      const ageMs = nowMs - lease.grantedAtMs
      const inactivityMs = nowMs - lease.lastHeartbeatAtMs
      const reason =
        ageMs > lease.maxTtlMs
          ? 'max_ttl_exceeded'
          : inactivityMs > lease.inactivityTtlMs
            ? 'inactivity_timeout'
            : null
      if (!reason) continue
      lease.released = true
      this.active.delete(id)
      this.reapedLeases += 1
      if (lease.kind === 'image') this.lastImageReleaseAtMs = nowMs
      if (this.creditGate && lease.costKey) {
        this.creditGate.recordFinish({ jobId: id, atMs: nowMs, submittedToFlow: true })
      }
      const entry: ReapedFlowDispatchLease = {
        id,
        runId: lease.runId,
        kind: lease.kind,
        targetKey: lease.targetKey,
        projectLane: lease.projectLane,
        label: lease.label,
        grantedAtMs: lease.grantedAtMs,
        lastHeartbeatAtMs: lease.lastHeartbeatAtMs,
        reapedAtMs: nowMs,
        reason,
      }
      reaped.push(entry)
      try {
        this.onLeaseReaped?.(entry)
      } catch {
        /* ignora falha em listener */
      }
    }
    if (reaped.length > 0) {
      this.pump()
    }
    return reaped
  }

  /** Libera slots órfãos de uma produção específica (ex.: cancelamento explícito ou recuperação de worker morto). */
  releaseActiveForRun(runId: string): ReapedFlowDispatchLease[] {
    const nowMs = this.now()
    const reaped: ReapedFlowDispatchLease[] = []
    for (const [id, lease] of [...this.active.entries()]) {
      if (lease.runId !== runId) continue
      lease.released = true
      this.active.delete(id)
      this.reapedLeases += 1
      if (lease.kind === 'image') this.lastImageReleaseAtMs = nowMs
      if (this.creditGate && lease.costKey) {
        this.creditGate.recordFinish({ jobId: id, atMs: nowMs, submittedToFlow: true })
      }
      const entry: ReapedFlowDispatchLease = {
        id,
        runId: lease.runId,
        kind: lease.kind,
        targetKey: lease.targetKey,
        projectLane: lease.projectLane,
        label: lease.label,
        grantedAtMs: lease.grantedAtMs,
        lastHeartbeatAtMs: lease.lastHeartbeatAtMs,
        reapedAtMs: nowMs,
        reason: 'manual_force_release',
      }
      reaped.push(entry)
      try {
        this.onLeaseReaped?.(entry)
      } catch {
        /* ignora falha em listener */
      }
    }
    if (reaped.length > 0) this.pump()
    return reaped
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

  getSameProjectImageCapacity(): number {
    return Math.min(this.capacity, this.sameProjectImageCapacity)
  }

  /**
   * Sincroniza com a capacidade explicitamente reportada pelo provedor (ex.: FlowPilot multi-aba
   * ou pipeline de imagens no mesmo projeto com correlação 1:1). Nunca reduz abaixo de `minCapacity`
   * nem ignora rate limit ativo (`cooldownUntilMs`).
   */
  syncProviderReportedCapacity(reportedMax: number, reportedSameProjectImageMax?: number): void {
    const limit = Math.min(this.maxCapacity, Math.max(1, Math.floor(reportedMax) || 1))
    const previous = this.reportedCapacity
    const previousSameProject = this.sameProjectImageCapacity
    this.reportedCapacity = limit
    if (reportedSameProjectImageMax !== undefined) {
      this.sameProjectImageCapacity = Math.min(limit, Math.max(1, Math.floor(reportedSameProjectImageMax) || 1))
    } else if (this.sameProjectImageCapacity > limit) {
      this.sameProjectImageCapacity = limit
    }
    const raised =
      (previous === null || previous < limit) ||
      this.sameProjectImageCapacity > previousSameProject
    if (
      this.capacity > limit ||
      (raised && !this.transientFailures && this.cooldownUntilMs <= this.now())
    ) {
      this.capacity = limit
      this.pump()
    } else if (this.sameProjectImageCapacity !== previousSameProject) {
      this.pump()
    }
  }

  getSnapshot(): FlowDispatchSnapshot {
    const nowMs = this.now()
    const activeIsolated: Array<{ runId: string; untilMs: number; reason: string }> = []
    for (const [runId, info] of this.isolatedRuns.entries()) {
      if (info.untilMs > nowMs) activeIsolated.push({ runId, untilMs: info.untilMs, reason: info.reason })
    }
    return {
      capacity: this.capacity,
      minCapacity: this.minCapacity,
      maxCapacity: this.maxCapacity,
      sameProjectImageCapacity: Math.min(this.capacity, this.sameProjectImageCapacity),
      inFlight: [...this.active.values()].map((a) => {
        const runningMs = Math.max(0, nowMs - a.grantedAtMs)
        const inactivityMs = Math.max(0, nowMs - a.lastHeartbeatAtMs)
        return {
          id: a.id,
          runId: a.runId,
          kind: a.kind,
          priority: a.priority,
          targetKey: a.targetKey,
          label: a.label,
          isLowerPriority: a.isLowerPriority,
          runningMs,
          inactivityMs,
          stage: a.stage,
          expired: runningMs > a.maxTtlMs || inactivityMs > a.inactivityTtlMs,
        }
      }),
      waiting: this.waiters.map((w) => ({
        runId: w.req.runId,
        kind: w.req.kind,
        priority: w.req.priority,
        targetKey: w.req.targetKey,
        label: w.req.label,
        isLowerPriority: w.req.isLowerPriority,
        waitingMs: nowMs - w.enqueuedAtMs,
        heldReason: this.heldReason(w, nowMs),
      })),
      providerCooldownUntilMs: this.cooldownUntilMs > nowMs ? this.cooldownUntilMs : null,
      providerCooldownReason: this.cooldownUntilMs > nowMs ? this.cooldownReason : null,
      pausedRuns: [...this.pausedRuns],
      isolatedRuns: activeIsolated,
      activeImagePhaseRuns: [...this.runPhases.entries()]
        .filter(([runId, info]) => info.phase === 'images' && info.pendingImagesCount > 0 && !this.pausedRuns.has(runId) && !this.isRunIsolated(runId, nowMs))
        .map(([runId, info]) => ({ runId, pendingImagesCount: info.pendingImagesCount })),
      metrics: {
        granted: this.granted,
        succeeded: this.succeeded,
        failed: this.failed,
        transientFailures: this.transientFailures,
        consecutiveSuccesses: this.consecutiveSuccesses,
        reapedLeases: this.reapedLeases,
        peakInFlight: this.peakInFlight,
        peakInFlightImage: this.peakInFlightImage,
        avgWaitMs: rollingAvg(this.waitSamples),
        avgRefillGapMs: rollingAvg(this.refillGapSamples),
        avgHoldMsImage: rollingAvg(this.holdSamples.image),
        avgHoldMsVideo: rollingAvg(this.holdSamples.video),
      },
    }
  }

  private heldReason(w: Waiter, nowMs: number): string | null {
    if (this.pausedRuns.has(w.req.runId)) return 'Produção pausada'
    const iso = this.isRunIsolated(w.req.runId, nowMs)
    if (iso) return `Produção isolada temporariamente (${iso.reason})`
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

  private imagesInFlight(): number {
    let n = 0
    for (const a of this.active.values()) if (a.kind === 'image') n += 1
    return n
  }

  private isVideoAntiStarvationDue(w: Waiter, nowMs: number): boolean {
    return nowMs - w.enqueuedAtMs >= this.videoMaxHoldMs || this.imagesSinceLastVideo >= this.videoAfterImages
  }

  private videoMayGo(w: Waiter, nowMs: number): boolean {
    if (this.videosInFlight() >= this.maxVideosInFlight) return false
    // Prioridade manual nunca é retida atrás de imagens de lote (preserva controle imediato do usuário).
    if (w.req.priority === 'manual') return true
    const antiStarvationDue = this.isVideoAntiStarvationDue(w, nowMs)
    const imagesWaiting = this.waiters.some(
      (o) =>
        o !== w &&
        o.req.kind === 'image' &&
        !this.pausedRuns.has(o.req.runId) &&
        !this.isRunIsolated(o.req.runId, nowMs) &&
        !o.req.signal?.aborted,
    )
    if (imagesWaiting) {
      return antiStarvationDue
    }
    // Se outra produção está ativamente na fase de imagens, aguarda uma breve janela de reposição
    // (imageRefillGraceMs) após o último término de imagem (ou enquanto há imagens em voo) antes de
    // conceder um vídeo batch, impedindo que Veo Lower Priority monopolize a raia exclusiva entre imagens consecutivas.
    if (!antiStarvationDue && this.hasActiveImagePhaseRuns(w.req.runId, nowMs)) {
      if (this.imagesInFlight() > 0) {
        return false
      }
      if (
        this.imageRefillGraceMs > 0 &&
        this.lastImageReleaseAtMs !== null &&
        nowMs - this.lastImageReleaseAtMs < this.imageRefillGraceMs
      ) {
        return false
      }
    }
    return true
  }

  private effectiveRank(w: Waiter, nowMs: number): number {
    const aged = Math.floor((nowMs - w.enqueuedAtMs) / this.agingStepMs)
    return PRIORITY_RANK[w.req.priority] - aged
  }

  private pickNext(nowMs: number): number {
    let bestIdx = -1
    let best: { rank: number; kindRank: number; lastGrant: number; seq: number } | null = null
    for (let i = 0; i < this.waiters.length; i += 1) {
      const w = this.waiters[i]!
      if (this.pausedRuns.has(w.req.runId)) continue
      if (this.isRunIsolated(w.req.runId, nowMs)) continue
      if (w.req.signal?.aborted) continue
      if (w.req.kind === 'video' && !this.videoMayGo(w, nowMs)) continue
      // Um mesmo alvo (ex.: mesma cena ou referência) nunca tem dois envios simultâneos.
      const sameTargetActive = [...this.active.values()].some((a) => a.targetKey === w.req.targetKey)
      if (sameTargetActive) continue
      // Isolamento por projectLane:
      // - Vídeos (e qualquer projectLane com vídeo ativo) seguem estritamente exclusivos (1 por vez).
      // - Imagens no mesmo projectLane podem rodar em pipeline até `sameProjectImageCapacity` (ex.: 4–5),
      //   respeitando sempre a capacidade adaptativa corrente (`this.capacity`).
      if (w.req.projectLane) {
        let sameLaneActiveCount = 0
        let sameLaneHasVideo = false
        for (const a of this.active.values()) {
          if (a.projectLane === w.req.projectLane) {
            sameLaneActiveCount += 1
            if (a.kind === 'video') sameLaneHasVideo = true
          }
        }
        if (sameLaneActiveCount > 0) {
          const maxOnLane =
            w.req.kind === 'image' && !sameLaneHasVideo
              ? Math.min(this.capacity, this.sameProjectImageCapacity)
              : 1
          if (sameLaneActiveCount >= maxOnLane) continue
        }
      }
      const kindRank =
        w.req.priority === 'manual'
          ? 0
          : w.req.kind === 'image'
            ? 0
            : this.isVideoAntiStarvationDue(w, nowMs)
              ? -1
              : 1
      const cand = {
        rank: this.effectiveRank(w, nowMs),
        kindRank,
        lastGrant: this.lastGrantSeqByRun.get(w.req.runId) ?? 0,
        seq: w.seq,
      }
      if (
        !best ||
        cand.rank < best.rank ||
        (cand.rank === best.rank && cand.kindRank < best.kindRank) ||
        (cand.rank === best.rank && cand.kindRank === best.kindRank && cand.lastGrant < best.lastGrant) ||
        (cand.rank === best.rank &&
          cand.kindRank === best.kindRank &&
          cand.lastGrant === best.lastGrant &&
          cand.seq < best.seq)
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
    const nowMs = this.now()
    // Colhe leases expirados antes de arbitrar novos slots (evita slot global preso por worker morto).
    for (const [id, lease] of [...this.active.entries()]) {
      const ageMs = nowMs - lease.grantedAtMs
      const inactivityMs = nowMs - lease.lastHeartbeatAtMs
      const reason =
        ageMs > lease.maxTtlMs
          ? 'max_ttl_exceeded'
          : inactivityMs > lease.inactivityTtlMs
            ? 'inactivity_timeout'
            : null
      if (!reason) continue
      lease.released = true
      this.active.delete(id)
      this.reapedLeases += 1
      if (lease.kind === 'image') this.lastImageReleaseAtMs = nowMs
      if (this.creditGate && lease.costKey) {
        this.creditGate.recordFinish({ jobId: id, atMs: nowMs, submittedToFlow: true })
      }
      try {
        this.onLeaseReaped?.({
          id,
          runId: lease.runId,
          kind: lease.kind,
          targetKey: lease.targetKey,
          projectLane: lease.projectLane,
          label: lease.label,
          grantedAtMs: lease.grantedAtMs,
          lastHeartbeatAtMs: lease.lastHeartbeatAtMs,
          reapedAtMs: nowMs,
          reason,
        })
      } catch {
        /* ignore */
      }
    }
    // Remove esperas abortadas.
    for (let i = this.waiters.length - 1; i >= 0; i -= 1) {
      const w = this.waiters[i]!
      if (w.req.signal?.aborted) {
        this.waiters.splice(i, 1)
        w.reject(new FlowDispatchAbortedError())
      }
    }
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
    // Reavalia periodicamente: envelhecimento, expiração de leases ativos, anti-starvation de vídeo, janela de reposição de imagens e sinais de aborto.
    if (this.waiters.length > 0 || this.active.size > 0) {
      let nextCheckMs = nowMs + Math.min(this.agingStepMs, 30_000)
      for (const a of this.active.values()) {
        const expAt = Math.min(a.grantedAtMs + a.maxTtlMs, a.lastHeartbeatAtMs + a.inactivityTtlMs) + 50
        if (expAt < nextCheckMs) nextCheckMs = Math.max(nowMs + 50, expAt)
      }
      if (
        this.imageRefillGraceMs > 0 &&
        this.lastImageReleaseAtMs !== null &&
        this.waiters.some((w) => w.req.kind === 'video' && w.req.priority !== 'manual')
      ) {
        const graceEnd = this.lastImageReleaseAtMs + this.imageRefillGraceMs
        if (graceEnd > nowMs && graceEnd < nextCheckMs) {
          nextCheckMs = Math.max(nowMs + 50, graceEnd)
        }
      }
      for (const w of this.waiters) {
        if (w.req.kind === 'video' && w.req.priority !== 'manual') {
          const antiStarveAt = w.enqueuedAtMs + this.videoMaxHoldMs
          if (antiStarveAt > nowMs && antiStarveAt < nextCheckMs) {
            nextCheckMs = Math.max(nowMs + 50, antiStarveAt)
          }
        }
      }
      this.armTimer(nextCheckMs)
    }
  }

  private grant(w: Waiter, nowMs: number): void {
    const id = `fdl-${++this.leaseSeq}`
    const maxTtlMs = w.req.kind === 'video' ? this.videoLeaseTtlMs : this.imageLeaseTtlMs
    const inactivityTtlMs = w.req.kind === 'video' ? this.videoInactivityTtlMs : this.imageInactivityTtlMs
    const lease: ActiveLease = {
      id,
      runId: w.req.runId,
      kind: w.req.kind,
      priority: w.req.priority,
      targetKey: w.req.targetKey,
      projectLane: w.req.projectLane,
      label: w.req.label,
      isLowerPriority: w.req.isLowerPriority,
      grantedAtMs: nowMs,
      lastHeartbeatAtMs: nowMs,
      maxTtlMs,
      inactivityTtlMs,
      released: false,
      costKey: w.req.costKey,
    }
    this.active.set(id, lease)
    if (this.active.size > this.peakInFlight) this.peakInFlight = this.active.size
    if (lease.kind === 'image') {
      let activeImages = 0
      for (const a of this.active.values()) if (a.kind === 'image') activeImages += 1
      if (activeImages > this.peakInFlightImage) this.peakInFlightImage = activeImages
      if (this.lastImageReleaseAtMs !== null) {
        this.refillGapSamples.push(Math.max(0, nowMs - this.lastImageReleaseAtMs))
        if (this.refillGapSamples.length > 50) this.refillGapSamples.shift()
        this.lastImageReleaseAtMs = null
      }
    }
    if (this.creditGate && lease.costKey) {
      this.creditGate.recordSubmit({ jobId: id, runId: lease.runId, costKey: lease.costKey, atMs: nowMs })
    }
    this.lastGrantSeqByRun.set(w.req.runId, ++this.grantOrderSeq)
    this.granted += 1
    if (w.req.kind === 'video') this.imagesSinceLastVideo = 0
    else this.imagesSinceLastVideo += 1
    const waitedMs = nowMs - w.enqueuedAtMs
    this.waitSamples.push(waitedMs)
    if (this.waitSamples.length > 50) this.waitSamples.shift()
    w.resolve({
      id,
      runId: lease.runId,
      kind: lease.kind,
      priority: lease.priority,
      targetKey: lease.targetKey,
      grantedAtMs: nowMs,
      waitedMs,
      ttlMs: maxTtlMs,
      touch: (stage) => {
        if (lease.released || !this.active.has(id)) return
        lease.lastHeartbeatAtMs = this.now()
        if (stage) lease.stage = stage
      },
      isExpired: (checkNow = this.now()) =>
        lease.released ||
        checkNow - lease.grantedAtMs > lease.maxTtlMs ||
        checkNow - lease.lastHeartbeatAtMs > lease.inactivityTtlMs,
      release: (outcome) => {
        if (lease.released) return
        lease.released = true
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
    if (lease.kind === 'image') {
      this.lastImageReleaseAtMs = nowMs
    }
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
      if (this.consecutiveSuccesses >= this.successesToGrow && this.capacity < (this.reportedCapacity ?? this.maxCapacity)) {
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
          // Deduplicação de rajada: múltiplas falhas simultâneas da mesma onda de rate_limit
          // não devem empilhar o backoff exponencial (ex.: 4x na mesma rajada virando 12 min de silêncio).
          const alreadyCoolingSameCategory =
            nowMs < this.cooldownUntilMs && this.cooldownReason === cat
          if (!alreadyCoolingSameCategory) {
            this.cooldownStreak += 1
            const ms = Math.min(5 * 60_000, base * 2 ** Math.min(4, this.cooldownStreak - 1))
            this.cooldownUntilMs = Math.max(this.cooldownUntilMs, nowMs + ms)
            this.cooldownReason = cat
          }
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
    const maxCapacity = Number.isFinite(envMax) && envMax >= 1 ? Math.min(5, Math.floor(envMax)) : 5
    sharedGovernor = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity,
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
