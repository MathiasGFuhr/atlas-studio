import type { RunpodClientV2 } from '../comfy/runpod/RunpodClientV2'
import { logger } from '../logging/logger'
import { isRunpodNotFound, runpodHardDeadlineMs, runpodLeaseStopAt } from '../comfy/runpod/runpodLifecycleSafety'
type LeaseClient = Pick<RunpodClientV2, 'getPod' | 'stopPod'> & Partial<Pick<RunpodClientV2, 'setPodStopAt'>>

/**
 * Watchdog independente de orçamento e tempo para Pods RunPod iniciados pelo piloto do AI Studio
 * (Ordem de Execução §5 e §7).
 *
 * Garantias:
 * - Jamais desliga um Pod que já estava `RUNNING` antes do piloto (`startedByPilot === false`).
 * - Aplica deadline rígido local de orçamento (`maxUsd`) e tempo (`maxMinutes`) com margem conservadora
 *   (desliga preventivamente ao atingir 88% do teto de US$ ou o prazo limite).
 * - Registra handlers de encerramento (`SIGINT`, `SIGTERM`, `beforeExit`) para impedir que a parada do agente
 *   deixe recurso pago ligado indefinidamente.
 * - Usa exclusivamente `action: "stop"` (via `client.stopPod`), nunca `terminate`/`delete`, e confirma
 *   o estado final no provedor.
 */

export interface PilotPodLease {
  podId: string
  podName: string
  startedByPilot: boolean
  costPerHr: number
  maxUsd: number
  maxMinutes: number
  startedAtMs: number
  stoppedAtIso: string | null
  stopVerified: boolean
  estimatedUsdAccrued: number
  stopReason: string | null
  remoteStopAt?: string | null
}

export class RunpodPilotWatchdog {
  private readonly leases = new Map<
    string,
    {
      lease: PilotPodLease
      client: LeaseClient
      timer: ReturnType<typeof setInterval> | null
      stopping: Promise<PilotPodLease> | null
      renewing: boolean
    }
  >()
  private hooksInstalled = false
  private readonly verifyIntervalMs: number

  constructor(options?: { verifyIntervalMs?: number }) {
    this.verifyIntervalMs = options?.verifyIntervalMs ?? 2_500
  }

  private installProcessHooks(): void {
    if (this.hooksInstalled) return
    this.hooksInstalled = true
    const emergencyStop = (reason: string) => {
      void this.stopAllPilotStartedPods(reason).catch(() => undefined)
    }
    process.once('SIGINT', () => emergencyStop('process_sigint'))
    process.once('SIGTERM', () => emergencyStop('process_sigterm'))
    process.once('beforeExit', () => emergencyStop('process_before_exit'))
  }

  /** Calcula o custo estimado acumulado (USD) com cobrança mínima conservadora de 1 minuto. */
  estimateCostUsd(lease: Pick<PilotPodLease, 'costPerHr' | 'startedAtMs' | 'startedByPilot'>, nowMs = Date.now()): number {
    if (!lease.startedByPilot || lease.costPerHr <= 0) return 0
    const elapsedSec = Math.max(60, Math.ceil((nowMs - lease.startedAtMs) / 1000))
    return Number(((elapsedSec / 3600) * lease.costPerHr).toFixed(4))
  }

  /** Registra um Pod sob supervisão do watchdog. Retorna o lease ativo. */
  registerPod(input: {
    podId: string
    podName: string
    startedByPilot: boolean
    costPerHr: number
    maxUsd: number
    maxMinutes?: number
    client: LeaseClient
    remoteStopAt?: string | null
    onBudgetExceeded?: (lease: PilotPodLease) => void
  }): PilotPodLease {
    this.installProcessHooks()
    const id = input.podId.trim()
    const existing = this.leases.get(id)
    if (existing && !existing.lease.stopVerified) {
      return existing.lease
    }

    const conservativeMaxMinutes =
      input.maxMinutes !== undefined
        ? input.maxMinutes
        : Number.POSITIVE_INFINITY

    const lease: PilotPodLease = {
      podId: id,
      podName: input.podName,
      startedByPilot: input.startedByPilot,
      costPerHr: Math.max(0, input.costPerHr),
      maxUsd: Math.max(0, input.maxUsd),
      maxMinutes: conservativeMaxMinutes,
      startedAtMs: Date.now(),
      stoppedAtIso: null,
      stopVerified: false,
      estimatedUsdAccrued: 0,
      stopReason: null,
      remoteStopAt: input.remoteStopAt ?? null,
    }

    const entry = {
      lease,
      client: input.client,
      timer: null as ReturnType<typeof setInterval> | null,
      stopping: null as Promise<PilotPodLease> | null,
      renewing: false,
    }

    if (lease.startedByPilot) {
      entry.timer = setInterval(() => {
        const nowMs = Date.now()
        lease.estimatedUsdAccrued = this.estimateCostUsd(lease, nowMs)
        const elapsedMin = (nowMs - lease.startedAtMs) / 60_000
        const budgetCeiling = lease.maxUsd * 0.88
        const hasTimeLimit = Number.isFinite(lease.maxMinutes) && lease.maxMinutes > 0
        if (
          (lease.maxUsd > 0 && lease.estimatedUsdAccrued >= budgetCeiling) ||
          (hasTimeLimit && elapsedMin >= lease.maxMinutes)
        ) {
          const reason =
            hasTimeLimit && elapsedMin >= lease.maxMinutes
              ? `watchdog_time_deadline_${lease.maxMinutes}m`
              : `watchdog_budget_deadline_${lease.estimatedUsdAccrued.toFixed(2)}_of_${lease.maxUsd.toFixed(2)}`
          logger.warn('ai_studio.runpod_watchdog.deadline_triggered', {
            podId: lease.podId,
            reason,
            estimatedUsdAccrued: lease.estimatedUsdAccrued,
          })
          input.onBudgetExceeded?.(lease)
          void this.stopPilotPod(lease.podId, reason)
          return
        }
        // O prazo remoto só é renovado enquanto este processo supervisiona um Pod próprio.
        const deadline = runpodHardDeadlineMs(lease)
        const currentExpiry = Date.parse(lease.remoteStopAt ?? '')
        if (entry.client.setPodStopAt && lease.remoteStopAt && !entry.renewing && !entry.stopping &&
            currentExpiry - nowMs <= 10 * 60_000 && deadline > currentExpiry && deadline > nowMs) {
          const stopAt = runpodLeaseStopAt(nowMs, deadline)
          if (Date.parse(stopAt) > currentExpiry + 60_000) {
            entry.renewing = true
            void entry.client.setPodStopAt(lease.podId, stopAt).then(() => {
              lease.remoteStopAt = stopAt
            }).catch((error) => {
              logger.warn('ai_studio.runpod_watchdog.remote_lease_renew_failed', { podId: lease.podId, message: error instanceof Error ? error.message : String(error) })
            }).finally(() => { entry.renewing = false })
          }
        }
      }, 15_000)
      entry.timer.unref?.()
    }

    this.leases.set(id, entry)
    return lease
  }

  /** Encerra SOMENTE se o Pod foi iniciado pelo piloto e verifica o estado final no provedor. */
  async stopPilotPod(podId: string, reason: string): Promise<PilotPodLease | null> {
    const entry = this.leases.get(podId.trim())
    if (!entry) return null
    if (entry.stopping) return entry.stopping

    const run = (async () => {
      if (entry.timer) {
        clearInterval(entry.timer)
        entry.timer = null
      }
      entry.lease.estimatedUsdAccrued = this.estimateCostUsd(entry.lease)

      if (!entry.lease.startedByPilot) {
        // Regra inegociável (§5): nunca desligar pod que já estava em uso antes do piloto!
        entry.lease.stopReason = `preserved_preexisting_pod:${reason}`
        entry.lease.stopVerified = false
        return entry.lease
      }

      if (entry.lease.stoppedAtIso && entry.lease.stopVerified) {
        return entry.lease
      }

      try {
        await entry.client.stopPod(entry.lease.podId)
      } catch (error) {
        logger.warn('ai_studio.runpod_watchdog.stop_error', {
          podId: entry.lease.podId,
          message: error instanceof Error ? error.message : String(error),
        })
      }

      // Verifica estado final no provedor (até 15 checagens × 2,5 s = 37,5 s)
      let verified = false
      for (let attempt = 0; attempt < 15; attempt += 1) {
        try {
          const pod = await entry.client.getPod(entry.lease.podId)
          const st = String(
            (pod as { status?: string; desiredStatus?: string } | null)?.status ??
              (pod as { desiredStatus?: string } | null)?.desiredStatus ??
              '',
          ).toUpperCase()
          if (st === 'EXITED' || st === 'STOPPED' || st === 'TERMINATED') {
            verified = true
            break
          }
        } catch (error) {
          if (isRunpodNotFound(error)) { verified = true; break }
        }
        await new Promise((r) => setTimeout(r, this.verifyIntervalMs))
      }

      entry.lease.stoppedAtIso = verified ? new Date().toISOString() : null
      entry.lease.stopVerified = verified
      entry.lease.stopReason = reason
      entry.lease.estimatedUsdAccrued = this.estimateCostUsd(entry.lease)
      logger.info('ai_studio.runpod_watchdog.stopped', {
        podId: entry.lease.podId,
        reason,
        stopVerified: verified,
        estimatedUsdAccrued: entry.lease.estimatedUsdAccrued,
      })
      // Se a API oscilar, mantenha supervisão e custo em andamento; não declare encerrado.
      if (!verified && entry.lease.startedByPilot) {
        entry.timer = setInterval(() => { void this.stopPilotPod(podId, reason) }, 60_000)
        entry.timer.unref?.()
      }
      return entry.lease
    })()

    entry.stopping = run.finally(() => {
      entry.stopping = null
    })
    return entry.stopping
  }

  async stopAllPilotStartedPods(reason: string): Promise<PilotPodLease[]> {
    const results: PilotPodLease[] = []
    for (const [podId, entry] of this.leases.entries()) {
      if (entry.lease.startedByPilot && !entry.lease.stopVerified) {
        const res = await this.stopPilotPod(podId, reason)
        if (res) results.push(res)
      }
    }
    return results
  }

  listLeases(): PilotPodLease[] {
    return [...this.leases.values()].map((e) => ({
      ...e.lease,
      estimatedUsdAccrued: e.lease.stoppedAtIso
        ? e.lease.estimatedUsdAccrued
        : this.estimateCostUsd(e.lease),
    }))
  }
}

export const defaultRunpodPilotWatchdog = new RunpodPilotWatchdog()
