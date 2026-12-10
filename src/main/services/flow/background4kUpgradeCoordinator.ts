/**
 * Coordenador global único (process-wide, concorrência = 1) para upgrades automáticos 4K
 * de imagens geradas no Google Flow.
 *
 * Motivação (forense 10/12/2026):
 * Antes, 4 filas independentes (FlowSceneAndBrollService, SceneFrameBatchService,
 * FlowReferenceGenerationService e FlowVideoQueueService) enfileiravam dezenas de jobs
 * `POST /media/download` simultâneos durante a geração ativa de imagens/vídeos — causando
 * 32 downloads acumulados na fila, 189 avisos `background_4k_upgrade_skipped`, colisões
 * de foco com o `submitGate` e `lane_stagnant_timeout`.
 *
 * Garantias:
 * - Concorrência estrita = 1 em todo o processo Atlas Studio;
 * - Deduplicação global por `remoteMediaId` (nunca agenda dois downloads 4K para a mesma mídia);
 * - Prioridade absoluta às criações ativas: enquanto houver gerações em andamento ou aguardando
 *   no `FlowDispatchGovernor`, cede a vez em intervalos curtos antes de abrir o viewer 4K;
 * - Erros nunca bloqueiam o próximo item nem interferem em gerações principais.
 */
import { getSharedFlowDispatchGovernor } from './FlowDispatchGovernor'

export interface Background4kTaskOptions {
  /** Chave de deduplicação (preferencialmente `remoteMediaId`). */
  dedupeKey: string
  /** Função que executa o upgrade 4K (deve ser segura contra exceções). */
  run: () => Promise<void>
  /** Verificador opcional adicional de cancelamento antes de iniciar. */
  isCancelled?: () => boolean
}

export interface Background4kCoordinatorOptions {
  /** Sobrescrita opcional para testes: retorna true enquanto gerações ativas devem ter prioridade. */
  isGenerationBusy?: () => boolean
  /** Intervalo de espera ao ceder vez a gerações ativas (ms). */
  yieldPollMs?: number
  /** Janela máxima contínua cedendo vez antes de executar 1 item 4K (evita starvation total). */
  maxYieldWaitMs?: number
  /** Pausa breve entre downloads 4K consecutivos para aliviar Chrome/FlowPilot (ms). */
  interTaskCooldownMs?: number
  /** Janela de deduplicação pós-execução para evitar re-agendamento imediato pelo mesmo mediaId (ms). */
  dedupeCooldownMs?: number
}

export class Background4kUpgradeCoordinator {
  private readonly activeOrQueuedKeys = new Set<string>()
  private readonly recentlyCompletedAt = new Map<string, number>()
  private readonly queue: Background4kTaskOptions[] = []
  private activeRunning = false
  private readonly isGenerationBusyFn: () => boolean
  private readonly yieldPollMs: number
  private readonly maxYieldWaitMs: number
  private readonly interTaskCooldownMs: number
  private readonly dedupeCooldownMs: number

  constructor(opts: Background4kCoordinatorOptions = {}) {
    const isTest = process.env.VITEST === 'true'
    this.isGenerationBusyFn =
      opts.isGenerationBusy ??
      (() => {
        try {
          const snap = getSharedFlowDispatchGovernor().getSnapshot()
          return snap.inFlight.length > 0 || snap.waiting.length > 0
        } catch {
          return false
        }
      })
    this.yieldPollMs = opts.yieldPollMs ?? (isTest ? 0 : 3_000)
    this.maxYieldWaitMs = opts.maxYieldWaitMs ?? (isTest ? 0 : 45_000)
    this.interTaskCooldownMs = opts.interTaskCooldownMs ?? (isTest ? 0 : 1_500)
    this.dedupeCooldownMs = opts.dedupeCooldownMs ?? (isTest ? 0 : 30_000)
  }

  enqueue(task: Background4kTaskOptions): boolean {
    const key = task.dedupeKey?.trim()
    if (!key) return false
    if (this.activeOrQueuedKeys.has(key)) return false
    if (this.dedupeCooldownMs > 0) {
      const doneAt = this.recentlyCompletedAt.get(key)
      if (doneAt !== undefined && Date.now() - doneAt < this.dedupeCooldownMs) {
        return false
      }
    }
    this.activeOrQueuedKeys.add(key)
    this.queue.push({ ...task, dedupeKey: key })
    this.drain()
    return true
  }

  getStats(): { pending: number; active: boolean; scheduledTotal: number } {
    return {
      pending: this.queue.length,
      active: this.activeRunning,
      scheduledTotal: this.activeOrQueuedKeys.size,
    }
  }

  resetForTests(): void {
    this.activeOrQueuedKeys.clear()
    this.recentlyCompletedAt.clear()
    this.queue.length = 0
    this.activeRunning = false
  }

  private drain(): void {
    if (this.activeRunning || this.queue.length === 0) return
    const next = this.queue.shift()
    if (!next) return
    if (next.isCancelled?.()) {
      this.activeOrQueuedKeys.delete(next.dedupeKey)
      this.drain()
      return
    }
    this.activeRunning = true
    void this.runSingle(next).finally(() => {
      this.activeOrQueuedKeys.delete(next.dedupeKey)
      if (this.dedupeCooldownMs > 0) {
        this.recentlyCompletedAt.set(next.dedupeKey, Date.now())
      }
      this.activeRunning = false
      if (this.queue.length > 0) {
        if (this.interTaskCooldownMs > 0) {
          const t = setTimeout(() => this.drain(), this.interTaskCooldownMs)
          t.unref?.()
        } else {
          this.drain()
        }
      }
    })
  }

  private async runSingle(task: Background4kTaskOptions): Promise<void> {
    try {
      if (this.yieldPollMs > 0 && this.maxYieldWaitMs > 0) {
        const deadline = Date.now() + this.maxYieldWaitMs
        while (Date.now() < deadline && this.isGenerationBusyFn()) {
          if (task.isCancelled?.()) {
            return
          }
          await new Promise((r) => setTimeout(r, this.yieldPollMs))
        }
      }
      if (task.isCancelled?.()) {
        return
      }
      await task.run()
    } catch {
      /* background 4K upgrade never propagates unhandled rejections */
    }
  }
}

export const sharedBackground4kUpgradeCoordinator = new Background4kUpgradeCoordinator()
