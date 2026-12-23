import type { RunpodClientV2 } from './RunpodClientV2'
import { isRunpodNotFound, terminateRunpodVerified } from './runpodLifecycleSafety'

/** Pod escolhido pelo usuário (URL manual) cujo clipe terminou e que precisa ser apagado. */
export type ManualPodCleanupEntry = {
  podId: string
  batchId: string | null
  baseUrl: string
  /** Só apaga depois deste instante: um novo lote no mesmo Pod cancela o encerramento. */
  dueAt: number
  createdAt: number
  attempts: number
}

type Client = Pick<RunpodClientV2, 'getPod' | 'terminatePod'>

export type ManualPodCleanupDeps = {
  getApiKey(): string
  createClient(apiKey: string): Client
  /** Há outro lote, ou o Clipe com IA, usando este Pod agora? */
  isPodInUse(podId: string): boolean | Promise<boolean>
  /** O ComfyUI ainda responde? Diferencia "já apagado" de "Pod de outra conta RunPod". */
  isComfyReachable(baseUrl: string): Promise<boolean>
  read(): ManualPodCleanupEntry[]
  write(entries: ManualPodCleanupEntry[]): void
  notify(entry: ManualPodCleanupEntry, message: string | null): void
  onDeleted(entry: ManualPodCleanupEntry): void
  log(event: string, data: Record<string, unknown>): void
  now?: () => number
  verify?: { attempts?: number; delayMs?: number }
}

/** Folga para o próximo lote do mesmo clipe (ex.: cenas extras) reaproveitar a GPU. */
export const MANUAL_POD_GRACE_MS = 2 * 60_000
const SWEEP_MS = 30_000
const MAX_BACKOFF_MS = 10 * 60_000
/** Depois disso o Pod pode ter outro uso; o Atlas para de tentar e mantém o aviso. */
const MAX_AGE_MS = 12 * 60 * 60_000

export class ManualPodCleanup {
  private timer: ReturnType<typeof setInterval> | null = null
  private sweeping: Promise<void> | null = null
  private readonly now: () => number

  constructor(private readonly deps: ManualPodCleanupDeps) {
    this.now = deps.now ?? Date.now
  }

  schedule(input: { podId: string; batchId: string | null; baseUrl: string }) {
    const now = this.now()
    const entry: ManualPodCleanupEntry = { ...input, createdAt: now, dueAt: now + MANUAL_POD_GRACE_MS, attempts: 0 }
    this.deps.write([...this.deps.read().filter((row) => row.podId !== input.podId), entry])
    this.deps.notify(entry, 'GPU: clipe concluído. O Pod será desligado e apagado em 2 minutos.')
    this.deps.log('comfy.manual_pod.delete_scheduled', { podId: input.podId, batchId: input.batchId })
    this.start()
  }

  /** Retoma encerramentos pendentes ao abrir o Atlas. */
  start() {
    if (this.timer || !this.deps.read().length) return
    this.timer = setInterval(() => void this.sweep(), SWEEP_MS)
    this.timer.unref?.()
  }

  stop() {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  sweep(): Promise<void> {
    this.sweeping ??= this.runSweep().finally(() => {
      this.sweeping = null
      if (!this.deps.read().length) this.stop()
    })
    return this.sweeping
  }

  private async runSweep() {
    for (const entry of this.deps.read()) {
      if (entry.dueAt > this.now()) continue
      try {
        await this.process(entry)
      } catch (error) {
        this.retryLater(entry, `GPU ainda ligada: não foi possível apagar o Pod ${entry.podId}. O Atlas tenta de novo sozinho.`, error)
      }
    }
  }

  private async process(entry: ManualPodCleanupEntry) {
    if (await this.deps.isPodInUse(entry.podId)) {
      // O lote que está usando o Pod agenda o encerramento quando terminar.
      this.remove(entry)
      this.deps.notify(entry, null)
      this.deps.log('comfy.manual_pod.delete_deferred_in_use', { podId: entry.podId })
      return
    }
    const apiKey = this.deps.getApiKey().trim()
    if (!apiKey) {
      this.retryLater(entry, `Atenção: o Pod ${entry.podId} continua ligado e cobrando. Salve a chave da RunPod em Configurações para o Atlas apagar.`)
      return
    }
    const client = this.deps.createClient(apiKey)
    try {
      await client.getPod(entry.podId)
    } catch (error) {
      if (!isRunpodNotFound(error)) throw error
      if (await this.deps.isComfyReachable(entry.baseUrl)) {
        // 404 com o servidor respondendo: a chave salva é de outra conta. Nunca informar como apagado.
        this.retryLater(entry, `Atenção: o Pod ${entry.podId} continua ligado e cobrando. A chave RunPod salva no Atlas é de outra conta e não enxerga esse Pod. Troque a chave em Configurações ou apague o Pod no site da RunPod.`)
        return
      }
      this.finish(entry)
      return
    }
    if (await terminateRunpodVerified(client, entry.podId, this.deps.verify)) this.finish(entry)
    else this.retryLater(entry, `GPU: a RunPod ainda não confirmou que o Pod ${entry.podId} foi apagado. O Atlas tenta de novo sozinho.`)
  }

  private finish(entry: ManualPodCleanupEntry) {
    this.remove(entry)
    this.deps.onDeleted(entry)
    this.deps.notify(entry, 'GPU desligada e apagada na RunPod.')
    this.deps.log('comfy.manual_pod.deleted', { podId: entry.podId, batchId: entry.batchId })
  }

  private retryLater(entry: ManualPodCleanupEntry, message: string, error?: unknown) {
    const attempts = entry.attempts + 1
    this.deps.log('comfy.manual_pod.delete_pending', {
      podId: entry.podId, attempts, reason: message, error: error instanceof Error ? error.message : undefined,
    })
    this.deps.notify(entry, message)
    if (this.now() - entry.createdAt > MAX_AGE_MS) { this.remove(entry); return }
    const dueAt = this.now() + Math.min(MAX_BACKOFF_MS, SWEEP_MS * 2 ** Math.min(attempts, 5))
    // Um novo agendamento do mesmo Pod durante a espera prevalece.
    this.deps.write(this.deps.read().map((row) => this.same(row, entry) ? { ...row, attempts, dueAt } : row))
  }

  private remove(entry: ManualPodCleanupEntry) {
    this.deps.write(this.deps.read().filter((row) => !this.same(row, entry)))
  }

  private same(a: ManualPodCleanupEntry, b: ManualPodCleanupEntry) {
    return a.podId === b.podId && a.createdAt === b.createdAt
  }
}
