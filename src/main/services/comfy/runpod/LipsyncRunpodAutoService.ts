import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { comfyRunpodProxyUrl, normalizeRunpodAggregateUsd, normalizeRunpodConcurrentPods, type ComfyConfig } from '../../../../shared/comfy'
import { calculateRequiredPodDiskPlan, clampRunpodMaxUsdPerHour, planIntelligentRunpodGpuSelection, revalidateGpuPriceBeforeProvisioning } from '../../../../shared/runpodGpuSelection'
import { getOfficialLtxDockerImage, getVerifiedLtxModelManifest } from '../../../../shared/aiStudio/ltx23Provisioning'
import { inspectAndProvisionLtxPod } from '../../aiStudio/Ltx23PodProvisioningService'
import { ComfyClient } from '../ComfyClient'
import type { ComfyBatchSetup } from '../comfyStore'
import { summarizeGpuType } from './mapRunpodV2'
import { RunpodApiError, type RunpodClientV2, type RunpodV2Pod } from './RunpodClientV2'
import { ManagedRunpodGoneError, isDefiniteRunpodCreateRejection, isRunpodNotFound, runpodLeaseStopAt, terminateRunpodVerified } from './runpodLifecycleSafety'

export type ManagedLipsyncLease = {
  batchId: string; name: string; podId: string | null; account: string; cost: number
  createdAt: number; deadline: number; state: 'creating' | 'active' | 'uncertain' | 'cleanup'
}
type Client = Pick<RunpodClientV2, 'listPods' | 'getPod' | 'listGpuTypes' | 'listDataCenters' | 'createPod' | 'terminatePod' | 'setPodStopAt' | 'execPod' | 'getPodLogs'>
type Dependencies = {
  getConfig(): ComfyConfig
  getApiKey(): string
  getHfToken(): string
  canStoreAuth(): boolean
  readLeases(): ManagedLipsyncLease[]
  writeLeases(leases: ManagedLipsyncLease[]): void
  createClient(key: string): Client
  /** Injectable only for local tests. */
  createComfy?: (url: string, auth: string) => ComfyClient
  provision?: typeof inspectAndProvisionLtxPod
  wait?: (ms: number) => Promise<void>
  now?: () => number
  log?: (event: string, detail: Record<string, unknown>) => void
  /** A exclusão só foi confirmada em uma nova tentativa, depois de o lote já ter terminado. */
  onLateRelease?: (batchId: string) => void
}
const MAX_LIFETIME_MS = 180 * 60_000
// Limita Pods efetivamente contratados que falham na partida, não as recusas de capacidade.
const MAX_STARTUP_FAILURES = 3
const isActive = (pod: RunpodV2Pod) => !['EXITED', 'STOPPED', 'TERMINATED', 'DELETED'].includes(String(pod.status ?? '').toUpperCase())
const message = (error: unknown) => error instanceof Error ? error.message : String(error)
const accountHash = (key: string) => createHash('sha256').update(key).digest('hex')
const capacityRejected = (e: unknown) => e instanceof RunpodApiError && [400, 409, 422].includes(e.status) && /capacity|available|availability|supply|no gpu|gpu.*ocupad|sem capacidade|no instance/i.test(e.message)
class RecoverablePodStartupError extends Error {}
const hostMountFailure = (logs: string) => /failed to mount volumes?/i.test(logs) && /not available on this machine/i.test(logs)
const hostImagePullFailure = (logs: string) => /failed to pull image|error pulling image|image pull failed/i.test(logs) && /bad record mac|tls handshake timeout|connection reset|unexpected eof|i\/o timeout|network is unreachable/i.test(logs)

/**
 * One paid Pod per explicit LipSync batch. Local Pod workspace only; never mounts account storage.
 * All POST intentions are persisted before dispatch. Unknown outcomes block further rentals.
 * A native remote deadline bounds cost even if Electron loses power or network.
 */
export class LipsyncRunpodAutoService {
  private gate: Promise<unknown> = Promise.resolve()
  private timers = new Map<string, ReturnType<typeof setInterval>>()
  private cleanupInFlight = new Map<string, Promise<boolean>>()
  private releaseRetries = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly wait: (ms: number) => Promise<void>
  private readonly now: () => number
  constructor(private readonly deps: Dependencies) {
    this.wait = deps.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
    this.now = deps.now ?? Date.now
  }
  private put(lease: ManagedLipsyncLease) {
    this.deps.writeLeases([...this.deps.readLeases().filter(row => row.batchId !== lease.batchId), lease])
  }
  private remove(id: string) {
    this.deps.writeLeases(this.deps.readLeases().filter(row => row.batchId !== id))
  }
  private lease(batchId: string) { return this.deps.readLeases().find(row => row.batchId === batchId) }
  private stopTimer(batchId: string) {
    const timer = this.timers.get(batchId)
    if (timer) clearInterval(timer)
    this.timers.delete(batchId)
  }
  private requireKey() {
    const key = this.deps.getApiKey().trim()
    if (!key) throw new Error('Salve a chave RunPod nas Configurações para usar GPU automática.')
    return key
  }
  validateStart() {
    const config = this.deps.getConfig()
    this.requireKey()
    if (!config.lipsyncRunpodAutomatic) throw new Error('Ative GPU automática na aba LipSync.')
    if (!this.deps.canStoreAuth()) throw new Error('Armazenamento seguro de senha indisponível neste PC.')
    if (config.workflowPreset === 'custom') throw new Error('GPU automática é compatível com os presets LTX-2.3 oficiais. Use URL manual para workflow personalizado.')
  }
  prepare(batchId: string, setup: ComfyBatchSetup, signal: AbortSignal, progress: (msg: string) => void): Promise<{baseUrl: string; auth: string}> {
    // Serializa a contratação e a reconciliação de custos, não a renderização.
    const next = this.gate.catch(() => undefined).then(() => this.prepareExclusive(batchId, setup, signal, progress))
    this.gate = next.catch(() => undefined)
    return next
  }
  private async prepareExclusive(batchId: string, setup: ComfyBatchSetup, signal: AbortSignal, progress: (msg: string) => void) {
    signal.throwIfAborted()
    this.validateStart()
    if (!setup.managedRunpod) throw new Error('Lote sem perfil automático.')
    if (['1', 'true'].includes(process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS ?? '')) throw new Error('Contratação de GPU bloqueada neste ambiente.')
    const key = this.requireKey(), account = accountHash(key), rp = this.deps.createClient(key)
    const config = this.deps.getConfig(), preset = setup.managedRunpod.preset
    for (const row of this.deps.readLeases().filter(row => row.account === account && row.state !== 'active')) {
      await this.release(row.batchId).catch(() => false)
    }
    if (this.deps.readLeases().some(row => row.account === account && row.state !== 'active')) throw new Error('Há uma contratação ou encerramento RunPod sem confirmação. Aguarde a reconciliação antes de tentar novamente.')
    if (this.lease(batchId)) throw new Error('O projeto já possui uma GPU registrada. Confirme o encerramento antes de tentar novamente.')
    progress('Buscando GPUs disponíveis para o ComfyUI com disco local do Pod…')
    const [catalog, dcs, pods] = await Promise.all([rp.listGpuTypes({ includeAvailability: true }), rp.listDataCenters({ includeGpuAvailability: true }), rp.listPods()])
    signal.throwIfAborted()
    const requiredModels = getVerifiedLtxModelManifest(preset)
    const diskPlan = calculateRequiredPodDiskPlan(requiredModels)
    const remainingBudget = (pods: RunpodV2Pod[], config: ComfyConfig) => {
    const active = pods.filter(isActive)
    const reserved = this.deps.readLeases().filter(row => row.account === account && !active.some(p => p.id === row.podId))
    const slotLimit = normalizeRunpodConcurrentPods(config.runpodMaxConcurrentPods)
    if (active.length + reserved.length >= slotLimit) throw new Error('Limite de GPUs simultâneas atingido. Aguarde um projeto finalizar.')
    if (active.some(p => typeof p.cost !== 'number' || !Number.isFinite(p.cost) || p.cost < 0)) throw new Error('Não foi possível confirmar o custo das GPUs ativas. Nenhuma GPU adicional foi contratada.')
    const remaining = normalizeRunpodAggregateUsd(config.runpodMaxAggregateUsdPerHour) - active.reduce((sum, p) => sum + p.cost!, 0) - reserved.reduce((sum, row) => sum + row.cost, 0)
    const max = Math.min(clampRunpodMaxUsdPerHour(config.runpodMaxUsdPerHour), remaining)
    if (max < 0.1) throw new Error('Orçamento de GPU por hora esgotado.')
    return max
    }
    const max = remainingBudget(pods, config)
    const gpuCatalog = catalog.map(summarizeGpuType)
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: preset, pods: [], gpuCatalog, networkVolumes: [], globalVolumes: [],
      dataCenters: dcs, useNetworkVolume: false, useGlobalVolume: false, maxUsdPerHour: max,
      strategy: config.runpodSelectionStrategy, requiredModels,
    })
    const candidates = plan.candidates.filter(c => c.mode === 'provision_other_datacenter' &&
      !c.globalVolumeId && !c.networkVolumeId && c.confirmedHourlyPriceUsd > 0 && c.confirmedHourlyPriceUsd <= max + 1e-8)
    if (!candidates.length) throw new Error('Nenhuma GPU compatível com o preset e o teto de preço está disponível no momento.')
    const auth = randomBytes(24).toString('hex'), hfToken = this.deps.getHfToken()
    const hardDeadline = this.now() + MAX_LIFETIME_MS
    const remainingCandidates = [...new Map(candidates.map(c => [`${c.gpuId}|${c.cloud}|${c.dataCenterId ?? ''}`, c])).values()]
    let startupFailures = 0
    let lastFailedDc: string | null = null
    let chosen: ManagedLipsyncLease | null = null
    try {
      for (let attempt = 0; attempt < 12 && remainingCandidates.length; attempt++) {
        // Quando o host falhou, tente outro datacenter antes de voltar a ele, se houver opção.
        const alternative: number = lastFailedDc ? remainingCandidates.findIndex(c => c.dataCenterId && c.dataCenterId !== lastFailedDc) : -1
        const [candidate] = remainingCandidates.splice(alternative < 0 ? 0 : alternative, 1)
        if (!candidate) break
        signal.throwIfAborted()
        if (this.requireKey() !== key) throw new Error('A conta RunPod mudou durante a preparação.')
        const [liveCatalog, livePods] = await Promise.all([rp.listGpuTypes({ includeAvailability: true }), rp.listPods()])
        this.validateStart()
        const liveMax = Math.min(max, remainingBudget(livePods, this.deps.getConfig()))
        const live = liveCatalog.map(summarizeGpuType)
        const check = revalidateGpuPriceBeforeProvisioning({ gpuId: candidate.gpuId, cloud: candidate.cloud, liveCatalog: live, maxUsdPerHour: liveMax })
        if (!check.ok || check.confirmedPriceUsd == null || check.confirmedPriceUsd > liveMax) continue
        signal.throwIfAborted()
        if (!this.requireAccountMatches(key)) throw new Error('A conta RunPod mudou durante a preparação.')
        const now = this.now()
        const stopAt = runpodLeaseStopAt(now, hardDeadline)
        const lease: ManagedLipsyncLease = {batchId, account, name: 'atlas-lipsync-auto-' + randomUUID(), podId: null, cost: check.confirmedPriceUsd, createdAt: now, deadline: hardDeadline, state: 'creating'}
        this.put(lease)
        progress(`Contratando ${candidate.gpuDisplayName} · US$ ${lease.cost.toFixed(2)}/h · ${candidate.dataCenterId ?? 'região automática'}…`)
        try {
          const pod = await rp.createPod({ name: lease.name, image: getOfficialLtxDockerImage(preset), gpu: { id: candidate.gpuId, count: 1 }, cloud: candidate.cloud,
            ...(candidate.dataCenterId ? { dataCenterIds: [candidate.dataCenterId] } : {}), disk: diskPlan.containerDiskGb,
            // Volume de disco do próprio Pod em /workspace (não é Global/Network Volume da conta).
            ports: ['8188/http'], startJupyter: false, startSsh: false, mounts: { persistent: { size: diskPlan.workspaceVolumeGb, path: '/workspace' } },
            stopAt, restarts: { policy: 'ON_FAILURE', max: 2 },
            env: { COMFYUI_PASSWORD: auth, ...(hfToken ? { HF_TOKEN: hfToken } : {}) } })
          if (!pod.id || (pod.name && pod.name !== lease.name)) throw new Error('Resposta de criação sem identidade verificável.')
          chosen = { ...lease, podId: pod.id, state: 'active' }
          this.put(chosen)
          signal.throwIfAborted()
          const baseUrl = comfyRunpodProxyUrl(pod.id)
          const comfy = (this.deps.createComfy ?? ((url, token) => new ComfyClient(url, token)))(baseUrl, auth)
          // Não registra o servidor na configuração global: é exclusivo deste lote.
          this.armLease(chosen, rp, key)
          progress('GPU contratada. Aguardando o ComfyUI no disco local do Pod…')
          let ready = false
          let lastStatus = ''
          let sawExpectedRuntime = false
          let lookupFailures = 0
          for (let i = 0; i < 90; i++) {
            signal.throwIfAborted()
            let remote: Awaited<ReturnType<typeof rp.getPod>>
            try {
              remote = await rp.getPod(pod.id)
              lookupFailures = 0
            } catch (error) {
              // Oscilação de rede não descarta uma GPU já paga; erro da própria API ou repetido, sim.
              if (error instanceof RunpodApiError || ++lookupFailures >= 5) throw error
              await new Promise((resolve) => setTimeout(resolve, 3_000))
              continue
            }
            if (typeof remote.cost === 'number' && remote.cost > liveMax + 1e-8) throw new Error('O preço real do Pod excede o limite autorizado.')
            if (remote.name !== lease.name) throw new Error('A identidade do Pod mudou durante a preparação.')
            lastStatus = String(remote.status ?? '').toUpperCase()
            if (!isActive(remote)) throw new Error('A GPU encerrou antes da preparação.')
            if (lastStatus === 'RUNNING' && remote.gpu?.count === 1 && remote.gpu.id === candidate.gpuId && typeof remote.cost === 'number' && remote.cost > 0) {
              sawExpectedRuntime = true
              // Não utilizar um Pod que o provedor devolveu com uma montagem externa inesperada.
              if (remote.mounts?.global?.length || remote.mounts?.network?.length) {
                throw new RecoverablePodStartupError('O RunPod devolveu uma montagem externa não solicitada.')
              }
              if (await comfy.systemStatsRaw().then(() => true, () => false)) { ready = true; break }
            }
            // A interface pode mostrar erro de montagem/pull enquanto a API ainda diz STARTING ou RUNNING.
            if (i % 3 === 0 || lastStatus === 'ERROR') {
              let logs = await rp.getPodLogs(pod.id, {source:'system', tail:40, maxWaitMs:1_800})
              if (!logs.length) logs = await rp.getPodLogs(pod.id, {source:'container', tail:40, maxWaitMs:1_800})
              const logText = logs.map(entry => entry.line).join('\n')
              if (hostMountFailure(logText)) throw new RecoverablePodStartupError('O RunPod não conseguiu preparar o armazenamento local nesta máquina.')
              if (hostImagePullFailure(logText)) throw new RecoverablePodStartupError('O RunPod falhou ao baixar a imagem Docker por instabilidade de rede/TLS na máquina.')
              if (/failed to pull image|error pulling image/i.test(logText) && /manifest unknown|pull access denied|authentication required|unauthorized:|no matching manifest/i.test(logText)) throw new Error('O RunPod não conseguiu acessar a imagem Docker oficial. Confira a disponibilidade da imagem antes de tentar novamente.')
            }
            if (lastStatus === 'ERROR') throw new RecoverablePodStartupError('O RunPod informou falha irrecuperável na partida do Pod (ERROR).')
            await this.wait(5_000)
          }
          if (!ready && ['STARTING', 'PROVISIONING'].includes(lastStatus)) throw new RecoverablePodStartupError('O Pod não conseguiu iniciar no tempo limite.')
          if (!ready && lastStatus === 'RUNNING' && sawExpectedRuntime) throw new RecoverablePodStartupError('O Pod foi marcado como ativo, mas o container do ComfyUI não respondeu no tempo limite.')
          if (!ready) throw new Error('O ComfyUI não confirmou prontidão no prazo. A GPU será encerrada.')
          const result = await (this.deps.provision ?? inspectAndProvisionLtxPod)({
            preset, podId: pod.id, expectedGpuType: candidate.gpuId,
            baseUrl, workflow: setup.workflow, client: comfy, hfToken, allowAutoDependencyInstall: true,
            execInPod: (command, env, timeoutSeconds) => rp.execPod(pod.id, { command, env, timeoutSeconds }),
            abortSignal: signal, checkBudgetOk: () => ({ ok: this.now() < chosen!.deadline && this.requireAccountMatches(key) }),
            onPreparationPhase: (_phase, msg) => progress(msg), onProgress: p => progress(p.stageLabel),
          })
          if (!result.ok) throw new Error(result.message)
          signal.throwIfAborted()
          progress(`GPU pronta: ${candidate.gpuDisplayName}. Modelos verificados no disco local do Pod.`)
          return { baseUrl, auth }
        } catch (error) {
          if (chosen && error instanceof RecoverablePodStartupError) {
            startupFailures++
            lastFailedDc = candidate.dataCenterId ?? null
            progress(`${error.message} Encerrando a GPU antes de buscar outra…`)
            this.deps.log?.('lipsync.runpod.startup_failed', {batchId, podId:chosen.podId, dataCenterId:lastFailedDc, attempt:startupFailures, error:error.message})
            const released = await this.release(batchId).catch(() => false)
            chosen = null
            if (!released) throw new Error(`${error.message} O encerramento do Pod não foi confirmado. Nenhuma outra GPU será contratada até a reconciliação.`)
            signal.throwIfAborted()
            if (startupFailures >= MAX_STARTUP_FAILURES) throw new Error(`${error.message} Limite de três tentativas de partida atingido. Tente novamente mais tarde.`)
            continue
          }
          if (chosen) throw error
          if (capacityRejected(error)) { this.remove(batchId); continue }
          if (isDefiniteRunpodCreateRejection(error)) this.remove(batchId)
          else this.put({ ...lease, state: 'uncertain' })
          throw error
        }
      }
      if (startupFailures) throw new Error('Não foi possível iniciar outra GPU compatível. Tente novamente mais tarde.')
      throw new Error('As GPUs compatíveis ficaram ocupadas antes da contratação. Tente novamente quando houver capacidade.')
    } catch (error) {
      if (chosen) await this.release(batchId).catch(() => undefined)
      throw error
    }
  }
  private armLease(lease: ManagedLipsyncLease, rp: Client, key: string) {
    if (!lease.podId || this.timers.has(lease.batchId)) return
    const podId = lease.podId
    const timer = setInterval(() => {
      if (this.now() >= lease.deadline || !this.requireAccountMatches(key)) { this.stopTimer(lease.batchId); return }
      void rp.setPodStopAt(podId, runpodLeaseStopAt(this.now(), lease.deadline)).catch(e => this.deps.log?.('lipsync.runpod.lease_refresh_failed', { batchId: lease.batchId, error: message(e) }))
    }, 4 * 60_000)
    timer.unref?.()
    this.timers.set(lease.batchId, timer)
  }
  async maintain(batchId: string) {
    const lease = this.lease(batchId)
    const key = this.requireKey()
    if (!lease?.podId || lease.state !== 'active' || lease.account !== accountHash(key)) throw new Error('Vínculo da GPU do projeto indisponível. Não será usado outro Pod automaticamente.')
    if (this.now() >= lease.deadline) { this.stopTimer(batchId); throw new ManagedRunpodGoneError('O prazo máximo de 3 horas da GPU terminou e ela foi apagada.') }
    if (this.timers.has(batchId)) return
    const rp = this.deps.createClient(key)
    const pod = await rp.getPod(lease.podId)
    if (pod.name !== lease.name || !isActive(pod)) throw new ManagedRunpodGoneError('A GPU deste clipe foi desligada pela RunPod.')
    await rp.setPodStopAt(lease.podId, runpodLeaseStopAt(this.now(), lease.deadline))
    this.armLease(lease, rp, key)
  }
  private requireAccountMatches(key: string) { return this.deps.getApiKey().trim() === key }
  release(batchId: string): Promise<boolean> {
    const existing = this.cleanupInFlight.get(batchId)
    if (existing) return existing
    const task = this.releaseInternal(batchId)
      .catch(error => { this.scheduleReleaseRetry(batchId); throw error })
      .then(ok => { if (!ok) this.scheduleReleaseRetry(batchId); return ok })
      .finally(() => this.cleanupInFlight.delete(batchId))
    this.cleanupInFlight.set(batchId, task)
    return task
  }
  /** Exclusão sem confirmação não pode ficar esquecida: insiste até a RunPod confirmar. */
  private scheduleReleaseRetry(batchId: string) {
    if (this.releaseRetries.has(batchId) || !this.lease(batchId)) return
    const timer = setTimeout(() => {
      this.releaseRetries.delete(batchId)
      void this.release(batchId).then(ok => {
        if (!ok) return
        this.deps.log?.('lipsync.runpod.release_confirmed_late', { batchId })
        this.deps.onLateRelease?.(batchId)
      }).catch(() => undefined)
    }, 60_000)
    timer.unref?.()
    this.releaseRetries.set(batchId, timer)
  }
  private async releaseInternal(batchId: string) {
    this.stopTimer(batchId)
    const lease = this.lease(batchId)
    if (!lease) return true
    const key = this.deps.getApiKey().trim()
    if (!key || accountHash(key) !== lease.account) return false
    const rp = this.deps.createClient(key)
    if (!lease.podId) {
      // A resposta pode ter sido perdida. Nunca faça outro POST de criação ou encerre por aproximação.
      if (this.now() - lease.createdAt < 120_000) return false
      const matches = (await rp.listPods()).filter(p => p.name === lease.name)
      if (matches.length > 1) return false
      if (!matches.length) { this.remove(batchId); return true }
      lease.podId = matches[0]!.id
    }
    this.put({ ...lease, state: 'cleanup' })
    try {
      const remote = await rp.getPod(lease.podId)
      if (remote.name !== lease.name) return false
      if (!(await terminateRunpodVerified(rp, lease.podId))) return false
      this.remove(batchId); return true
    } catch (error) {
      if (isRunpodNotFound(error)) { this.remove(batchId); return true }
      return false
    }
  }
  /** App boot never rents GPUs; only cleans previously owned resources. */
  async recoverOrphans(activeIds: ReadonlySet<string> = new Set()) {
    for (const lease of this.deps.readLeases()) {
      if (activeIds.has(lease.batchId) && lease.state === 'active') continue
      await this.release(lease.batchId).catch(() => false)
    }
  }
}
