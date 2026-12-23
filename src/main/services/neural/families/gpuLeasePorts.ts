import { createHash } from 'node:crypto'
import { flushDatabasePersist } from '../../../db/database'
import { normalizeRunpodAggregateUsd, normalizeRunpodConcurrentPods } from '../../../../shared/comfy'
import { clampRunpodMaxUsdPerHour } from '../../../../shared/runpodGpuSelection'
import { defaultComfyLipsyncService } from '../../aiStudio/ComfyLipsyncExecutionService'
import { getActiveElectronCentralBroker } from '../../aiStudio/mcp/atlasCentralBroker'
import { defaultRunpodPilotWatchdog } from '../../aiStudio/RunpodPilotWatchdog'
import { sqliteComfyStore } from '../../comfy/comfyStore'
import { RunpodClientV2 } from '../../comfy/runpod/RunpodClientV2'

export type GpuLeaseClient = Pick<RunpodClientV2, 'listPods' | 'getPod' | 'listGpuTypes' | 'createPod' | 'setPodStopAt' | 'stopPod' | 'terminatePod'>
export type GpuLeaseSession = { podId: string; podName: string; runId: string; gpuType: string; costPerHr: number; password: string }
export type GpuSupervision = { setMaxMinutes(minutes: number): void }
/** Every external dependency of the lease service. Tests inject a fake; nothing here is reachable from the renderer. */
export interface GpuLeasePorts {
  now(): number
  wait(ms: number): Promise<void>
  /** Delay between read-backs while the provider confirms a termination. */
  verifyDelayMs?: number
  hasKey(): boolean
  /** Account is a one-way hash used to detect a changed RunPod key; the key itself never leaves this port. */
  open(): { client: GpuLeaseClient; account: string }
  limits(): { usdPerHour: number; pods: number; aggregateUsdPerHour: number; pendingUsdPerHour: number[] }
  assertWritable(): void
  flush(): void
  /** Makes the LipSync executor find the Pod's own password (RAM only) and treat the Pod as owned by the run. */
  attach(session: GpuLeaseSession): void
  detach(podId: string, runId: string): void
  supervise(input: { podId: string; podName: string; costPerHr: number; maxUsd: number; maxMinutes: number; client: GpuLeaseClient }): GpuSupervision
  isSupervised(podId: string): boolean
  /** Lets the canonical watchdog confirm that a Pod it still tracks is off. */
  settle(podId: string): void
}

const session = (s: Omit<GpuLeaseSession, 'password'>, authToken: string) => ({
  // Empty URL on purpose: the executor must still run its own readiness, model and price checks before using the Pod.
  comfyUrl: '', authToken, runpodClient: null, startedPodId: null, createdTempPodId: null, createdTempPodName: null,
  selectedPod: { id: s.podId, name: s.podName, status: 'RUNNING', gpuType: s.gpuType, costPerHr: s.costPerHr, comfyUrl: null },
  provisioningReport: null, leaseAccruedUsdAtStart: 0, ownerRunId: s.runId,
})
export const defaultGpuLeasePorts: GpuLeasePorts = {
  now: Date.now,
  wait: ms => new Promise(resolve => setTimeout(resolve, ms)),
  hasKey: () => Boolean(sqliteComfyStore.getRunpodApiKey().trim()),
  open() {
    const apiKey = sqliteComfyStore.getRunpodApiKey().trim()
    if (!apiKey) throw new Error('Salve a chave RunPod nas Configurações.')
    return { client: new RunpodClientV2({ apiKey }), account: createHash('sha256').update(apiKey).digest('hex') }
  },
  limits() {
    const config = sqliteComfyStore.getConfig()
    return {
      usdPerHour: clampRunpodMaxUsdPerHour(config.runpodMaxUsdPerHour),
      pods: normalizeRunpodConcurrentPods(config.runpodMaxConcurrentPods),
      aggregateUsdPerHour: normalizeRunpodAggregateUsd(config.runpodMaxAggregateUsdPerHour),
      // Contracts of the LipSync tab whose Pod is not visible at the provider yet.
      pendingUsdPerHour: sqliteComfyStore.readManagedRunpodLeases().filter(l => !l.podId).map(l => l.cost),
    }
  },
  assertWritable() {
    const broker = getActiveElectronCentralBroker()
    if (!broker || broker.ownerKind !== 'electron_main' || !broker.url.startsWith('ipc:')) throw new Error('O Atlas não está com a escrita da produção neste processo.')
  },
  flush: flushDatabasePersist,
  attach: s => defaultComfyLipsyncService.assignPodOwnership(s.podId, s.runId, session(s, 'Bearer ' + s.password)),
  detach(podId, runId) {
    // runpodClient/startedPodId/createdTempPodId are null: this only clears in-memory ownership, no provider call.
    void defaultComfyLipsyncService.teardownRetainedSession(
      session({ podId, podName: podId, runId, gpuType: '', costPerHr: 0 }, ''),
      { reason: 'neural_gpu_lease_closed', preserveRunEnvironment: true }).catch(() => undefined)
  },
  supervise({ client, ...input }) {
    // setPodStopAt is withheld: the watchdog may stop the Pod but must never renew the approved remote deadline.
    const lease = defaultRunpodPilotWatchdog.registerPod({ ...input, startedByPilot: true,
      client: { getPod: id => client.getPod(id), stopPod: id => client.stopPod(id) } })
    return { setMaxMinutes: value => { lease.maxMinutes = value } }
  },
  isSupervised: podId => defaultRunpodPilotWatchdog.listLeases().some(l => l.podId === podId && !l.stopVerified),
  settle: podId => { void defaultRunpodPilotWatchdog.stopPilotPod(podId, 'neural_gpu_lease_closed').catch(() => undefined) },
}
