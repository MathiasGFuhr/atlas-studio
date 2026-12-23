/** GPU leases for one production. Reuses the canonical RunPod client, temporary Pod registry, watchdog,
 * price validation and verified termination; it never changes the preferred Pod or the global ComfyUI URL. */
import { createHash } from 'node:crypto'
import { getDb } from '../../../db/database'
import { NEURAL_GPU_MIN_MINUTES, NEURAL_GPU_TYPES, type NeuralGpuAction } from '../../../../shared/neural/actions/gpu'
import type { NeuralProductionEvidence, NeuralProductionOption, NeuralProductionPreview, NeuralProductionScope,
  NeuralProductionStatusLine } from '../../../../shared/neural/productionActions'
import { generateSecureComfyPassword, getOfficialLtxDockerImage, getVerifiedLtxModelManifest, isTemporaryPilotPodName,
  LTX_2_3_TEMPORARY_POD_NAME_PREFIX } from '../../../../shared/aiStudio/ltx23Provisioning'
import { calculateRequiredPodDiskPlan, revalidateGpuPriceBeforeProvisioning } from '../../../../shared/runpodGpuSelection'
import { withTrackedExternalWait } from '../../aiStudio/dbMutationSerializer'
import { RunpodTempPodRegistry, type RunpodTempPodRecord } from '../../aiStudio/RunpodTempPodRegistry'
import { summarizeGpuType } from '../../comfy/runpod/mapRunpodV2'
import type { RunpodV2Pod } from '../../comfy/runpod/RunpodClientV2'
import { isDefiniteRunpodCreateRejection, isRunpodNotFound, isRunpodTerminated, runpodHardDeadlineMs,
  terminateRunpodVerified } from '../../comfy/runpod/runpodLifecycleSafety'
import { logger } from '../../logging/logger'
import { ownerStationGate } from '../../security/ownerStationGate'
import { requireNeuralEnabled } from '../NeuralAccessPolicy'
import { resolveNeuralOwner } from '../NeuralIdentity'
import { listNeuralScopeTargets, resolveNeuralTarget } from '../NeuralOwnership'
import type { GpuLeaseClient, GpuLeasePorts, GpuSupervision } from './gpuLeasePorts'
import { NeuralNoEffectError, type NeuralReconcileOutcome } from './types'

type Rent = Extract<NeuralGpuAction, { kind: 'rent_lipsync_gpu' }>
type Adjust = Extract<NeuralGpuAction, { kind: 'adjust_gpu_lease' }>
type Terminate = Extract<NeuralGpuAction, { kind: 'terminate_gpu_lease' }>
/** Approved limits of a lease; the registry has no columns for them. No credential is stored. */
type LeaseRecord = {
  version: 1; requestId: string; account: string; state: 'pending' | 'active' | 'aborted'
  startedAtMs: number; stopAtMs: number; hardDeadlineMs: number; rate: number; maxUsd: number; gpuType: string
  adjust?: { requestId: string; stopAtMs: number }
}
const REQUEST = /^neural-production-([0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})$/i
export const NEURAL_LEASE_POD_PREFIX = LTX_2_3_TEMPORARY_POD_NAME_PREFIX + 'neural-'
const LEASE_KEY = 'atlas_neural:v1:gpu_lease:'
const TERMINATE_KEY = 'atlas_neural:v1:gpu_terminate:'
const ACTIVE_JOBS = ['queued', 'running', 'awaiting_provider', 'downloading', 'reconciling']
const LIVE_RUNS = ['planning', 'producing', 'review']
const MINUTE = 60_000
/** After this, an unconfirmed termination no longer counts as work in progress and the owner may close the record. */
const SETTLING_MS = 10 * MINUTE
const deny = (message: string): never => { throw new Error(message) }
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const usd = (value: number) => 'US$ ' + value.toFixed(2).replace('.', ',')
const when = (ms: number) => new Date(ms).toLocaleString('pt-BR')
const off = (pod: RunpodV2Pod) => ['EXITED', 'STOPPED', 'TERMINATED', 'DELETED'].includes(String(pod.status ?? '').toUpperCase())
const isOpen = (row: RunpodTempPodRecord) => ['creating', 'running', 'terminating', 'termination_failed'].includes(row.state)
const shortGpu = (id: string | null) => String(id ?? 'GPU').replace(/^NVIDIA /, '')
const paidBlocked = () => ['ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS', 'ATLAS_AI_STUDIO_MOCK_EXTERNAL', 'ATLAS_ISOLATED_TEST_INSTANCE']
  .some(name => ['1', 'true'].includes((process.env[name] ?? '').toLowerCase()))
const leaseName = (requestId: string) => {
  const id = REQUEST.exec(requestId)?.[1]
  return id ? NEURAL_LEASE_POD_PREFIX + id.toLowerCase() : deny('Pedido não reconhecido.')
}
/** The provider must echo the approved deadline; at most 1 s later or 1 min earlier. */
const echoes = (pod: RunpodV2Pod, stopAtMs: number) => {
  const echo = Date.parse(pod.stopAt ?? '')
  return Number.isFinite(echo) && echo <= stopAtMs + 1_000 && echo >= stopAtMs - MINUTE
}
/** Read-only: approved terms of a lease confirmed at the provider, or null. Used by the LipSync preview; changes nothing. */
export function readActiveNeuralLease(podName: string): { startedAtMs: number; stopAtMs: number; rate: number; gpuType: string } | null {
  if (!podName.startsWith(NEURAL_LEASE_POD_PREFIX)) return null
  const value = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(LEASE_KEY + podName)?.value
  try {
    const r = JSON.parse(String(value)) as LeaseRecord | null
    return r?.version === 1 && r.state === 'active' && [r.startedAtMs, r.stopAtMs, r.rate].every(Number.isFinite)
      ? { startedAtMs: r.startedAtMs, stopAtMs: r.stopAtMs, rate: r.rate, gpuType: String(r.gpuType) } : null
  } catch { return null }
}
/** Anything thrown inside happened before any provider mutation. */
async function beforeEffect<T>(work: () => Promise<T>): Promise<T> {
  try { return await work() } catch (error) {
    throw error instanceof NeuralNoEffectError ? error : new NeuralNoEffectError(error instanceof Error ? error.message : 'Ação recusada antes do envio.')
  }
}

export class GpuLeaseService {
  private gate: Promise<unknown> = Promise.resolve()
  private readonly registry: RunpodTempPodRegistry
  /** ComfyUI passwords of leases created by this process. RAM only: a Pod without it cannot serve the production. */
  private readonly passwords = new Map<string, string>()
  private readonly live = new Map<string, { timer: ReturnType<typeof setTimeout>; supervision: GpuSupervision; client: GpuLeaseClient }>()
  constructor(private readonly ports: GpuLeasePorts) { this.registry = new RunpodTempPodRegistry(() => ports.now()) }

  private exclusive<T>(work: () => Promise<T>): Promise<T> {
    const next = this.gate.then(() => withTrackedExternalWait(work))
    this.gate = next.catch(() => undefined)
    return next
  }
  private async verify(scope: NeuralProductionScope) {
    await ownerStationGate.assertAllowed()
    const owner = requireNeuralEnabled(await resolveNeuralOwner(), scope.ownerUserId)
    return resolveNeuralTarget(listNeuralScopeTargets(owner), 'project', scope.projectId)
  }
  private readSetting<T>(key: string): T | null {
    const value = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key)?.value
    if (typeof value !== 'string') return null
    try { return JSON.parse(value) as T } catch { return null }
  }
  private writeSetting(key: string, value: unknown) {
    getDb().prepare('INSERT INTO app_settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key, JSON.stringify(value))
  }
  private lease(name: string): LeaseRecord | null {
    const r = this.readSetting<LeaseRecord>(LEASE_KEY + name)
    return r?.version === 1 && [r.startedAtMs, r.stopAtMs, r.hardDeadlineMs, r.rate, r.maxUsd].every(Number.isFinite) ? r : null
  }
  private saveLease(name: string, record: LeaseRecord) { this.writeSetting(LEASE_KEY + name, record) }

  // ---- local evidence -------------------------------------------------------------------------
  private runs(scope: NeuralProductionScope, channelId: string | null) {
    return getDb().prepare(`SELECT id, status, production_state, last_checkpoint_step, created_at FROM ai_studio_runs
      WHERE owner_user_id = ? AND project_id = ? AND channel_id IS ? ORDER BY updated_at DESC, id LIMIT 12`)
      .all(scope.ownerUserId, scope.projectId, channelId)
  }
  /** Every reason that makes a new lease useless or unsafe for this run, from local tables only. */
  private assertRentable(scope: NeuralProductionScope, channelId: string | null, runId: string): string {
    const run = this.runs(scope, channelId).find(r => r.id === runId)
    if (!run) return deny('Produção não encontrada neste projeto.')
    if (!LIVE_RUNS.includes(String(run.status)) || ['paused', 'exported'].includes(String(run.production_state)) ||
      ['paused_by_user', 'manually_finalized', 'cancelled_by_user'].includes(String(run.last_checkpoint_step))) deny('A produção está pausada ou encerrada; a GPU não seria usada.')
    const open = this.registry.listOpen()
    if (open.some(r => r.runId === runId)) deny('Esta produção já tem uma GPU registrada.')
    if (open.some(r => r.state === 'termination_failed' || r.detail.startsWith('Criação incerta:'))) deny('Há uma contratação ou encerramento RunPod sem confirmação.')
    this.assertNoWork(runId, true)
    return String(run.created_at)
  }
  private assertNoWork(runId: string, renting = false) {
    const db = getDb()
    const jobs = db.prepare(`SELECT status FROM ai_studio_async_jobs WHERE run_id = ? AND tool_name = 'comfy_generate_lipsync'
      AND (status IS NULL OR status NOT IN ('completed','failed','cancelled'))`).all(runId)
    if (jobs.some(j => !renting || ACTIVE_JOBS.includes(String(j.status)))) deny('Há um LipSync em andamento ou não conciliado nesta produção.')
    if (db.prepare(`SELECT 1 FROM ai_studio_comfy_scene_batches WHERE run_id = ?
      AND (status IS NULL OR status NOT IN ('completed','partial_error','failed','cancelled','paused')) LIMIT 1`).get(runId)) deny('Há um lote de LipSync ativo nesta produção.')
  }
  /** Exclusive ownership: one registry row, and no binding of the Pod to any other owner, project or run. */
  private assertExclusive(row: RunpodTempPodRecord) {
    const db = getDb()
    if (db.prepare('SELECT 1 FROM ai_studio_runpod_temp_pods WHERE pod_id = ? AND pod_name <> ? LIMIT 1').get(row.podId, row.podName) ||
      db.prepare(`SELECT 1 FROM ai_studio_runpod_production_bindings WHERE pod_id = ?
        AND (owner_user_id IS NOT ? OR project_id IS NOT ? OR run_id IS NOT ?) LIMIT 1`).get(row.podId, row.ownerUserId, row.projectId, row.runId))
      deny('O Pod também está associado a outra produção.')
  }
  private scopedRow(scope: NeuralProductionScope, channelId: string | null, name: string): RunpodTempPodRecord {
    const row = isTemporaryPilotPodName(name) ? this.registry.get(name) : null
    if (!row || row.ownerUserId !== scope.ownerUserId || row.projectId !== scope.projectId || !row.runId ||
      !getDb().prepare('SELECT 1 FROM ai_studio_runs WHERE id = ? AND owner_user_id = ? AND project_id = ? AND channel_id IS ?')
        .get(row.runId, scope.ownerUserId, scope.projectId, channelId)) return deny('GPU não pertence a esta produção.')
    return row
  }
  private adjustable(scope: NeuralProductionScope, channelId: string | null, name: string) {
    const row = this.scopedRow(scope, channelId, name)
    const record = this.lease(name)
    if (row.state !== 'running' || !row.podId || record?.state !== 'active' || !this.live.has(name)) return deny('Só é possível ajustar uma GPU alugada pelo Neural nesta sessão do Atlas.')
    this.assertExclusive(row)
    return { row, record, podId: row.podId, runId: row.runId! }
  }
  private terminable(scope: NeuralProductionScope, channelId: string | null, name: string) {
    const row = this.scopedRow(scope, channelId, name)
    if (!['running', 'terminating', 'termination_failed'].includes(row.state) || !row.podId) return deny('Não há Pod identificado para encerrar.')
    const record = this.lease(name)
    // A canonical temporary Pod still supervised by its own batch belongs to that batch.
    if (!record && this.ports.isSupervised(row.podId)) deny('O Pod ainda é administrado pela fila de LipSync.')
    this.assertExclusive(row)
    this.assertNoWork(row.runId!)
    return { row, record, podId: row.podId, runId: row.runId! }
  }

  // ---- previews -------------------------------------------------------------------------------
  private limits(a: Rent, rate = Math.min(a.maxUsdPerHour, this.ports.limits().usdPerHour)) {
    if (a.minutes > a.maxMinutes) deny('O tempo inicial não pode passar do tempo máximo.')
    // Worst case: the deadline is computed with the highest accepted rate, never with the (lower) current quote.
    const hardMinutes = Math.floor(runpodHardDeadlineMs({ startedAtMs: 0, maxMinutes: a.maxMinutes, maxUsd: a.maxUsd, costPerHr: rate }) / MINUTE)
    const minutes = Math.min(a.minutes, hardMinutes)
    if (minutes < NEURAL_GPU_MIN_MINUTES) deny('O teto informado não cobre o tempo mínimo de ' + NEURAL_GPU_MIN_MINUTES + ' minutos.')
    return { rate, minutes, hardMinutes }
  }
  private async previewRent(scope: NeuralProductionScope, a: Rent, client: Pick<GpuLeaseClient, 'listGpuTypes'>) {
    const target = await this.verify(scope)
    if (paidBlocked()) deny('Contratação de GPU bloqueada neste ambiente.')
    const createdAt = this.assertRentable(scope, target.channelId, a.runId)
    const limits = this.limits(a)
    // Read-only catalog call, made only for a proposal the person asked to review and again right before the POST.
    const catalog = (await client.listGpuTypes({ includeAvailability: true })).map(summarizeGpuType)
    const price = revalidateGpuPriceBeforeProvisioning({ gpuId: a.gpuType, cloud: 'SECURE', liveCatalog: catalog, maxUsdPerHour: limits.rate })
    const quote = price.ok && price.confirmedPriceUsd !== null && price.confirmedPriceUsd <= limits.rate + 1e-9 ? price.confirmedPriceUsd : deny(price.message)
    const disk = calculateRequiredPodDiskPlan(getVerifiedLtxModelManifest())
    const preview: NeuralProductionPreview = {
      title: 'Alugar 1 GPU RunPod para esta produção',
      detail: [
        `Produção criada em ${when(Date.parse(createdAt))} · GPU ${shortGpu(a.gpuType)} · Secure Cloud`,
        `Tarifa consultada agora: ${usd(quote)}/hora. Se mudar antes do envio, nada é contratado. Tarifa máxima aceita: ${usd(limits.rate)}/hora.`,
        `Tempo inicial: ${limits.minutes} min${limits.minutes < a.minutes ? ' (reduzido pelo teto de compute)' : ''}. Pode ser estendido até ${limits.hardMinutes} min, com nova confirmação.`,
        `Teto de compute aprovado: ${usd(a.maxUsd)}, com 12% de margem. Compute máximo no tempo inicial: ${usd(limits.minutes / 60 * limits.rate)}.`,
        'O prazo é enviado ao RunPod junto com o pedido: a GPU para nele mesmo com o Atlas fechado.',
        `O teto NÃO cobre armazenamento (${disk.containerDiskGb + disk.workspaceVolumeGb} GB de disco do Pod), rede nem tributos. Com o Atlas fechado, o disco pode continuar sendo cobrado após a parada, até o Atlas abrir ou você excluir o Pod no painel.`,
        'A cobrança começa na criação, inclusive durante a partida e o download dos modelos.',
        'Uso: só o LipSync desta produção no modo de GPU automática reaproveita este Pod. A aba LipSync avulsa, URL fixa do ComfyUI ou Pods escolhidos à mão não o usam, e nesses casos o aluguel ficaria ocioso.',
        'Autorize antes um teto RunPod na produção que cubra este aluguel e uma possível segunda GPU: sem ele, o LipSync do Neural não começa.',
        'Alugar não inicia o LipSync. Se o Pod falhar na preparação, a fila pode contratar outra GPU pelas regras e teto da própria produção.',
        'Fechar ou reiniciar o Atlas encerra o vínculo: na próxima abertura o Pod é excluído, não reaproveitado.',
        'No fim do prazo o Pod e seu disco são excluídos. Se o prazo remoto, a GPU ou a tarifa não forem comprovados após a criação, o Pod é excluído imediatamente, com possível cobrança mínima.',
      ],
      fingerprint: hash(['rent', scope, a, limits, quote, disk]),
    }
    return { preview, quote, disk, channelId: target.channelId, ...limits }
  }
  private async previewAdjust(scope: NeuralProductionScope, a: Adjust) {
    const target = await this.verify(scope)
    const found = this.adjustable(scope, target.channelId, a.leaseId)
    const { record, runId } = found
    const stopAtMs = record.startedAtMs + a.totalMinutes * MINUTE
    const extending = stopAtMs > record.stopAtMs
    if (stopAtMs === record.stopAtMs) deny('Informe um prazo diferente do atual.')
    if (stopAtMs > record.hardDeadlineMs) deny('O novo prazo passa do limite já aprovado para esta GPU.')
    if (stopAtMs <= this.ports.now() + MINUTE) deny('O novo prazo já passou. Para desligar agora, encerre a GPU.')
    if (extending && paidBlocked()) deny('Extensão de GPU bloqueada neste ambiente.')
    if (!extending) this.assertNoWork(runId)
    const preview: NeuralProductionPreview = {
      title: extending ? 'Estender a GPU alugada' : 'Encurtar o prazo da GPU alugada',
      detail: [
        `GPU ${shortGpu(record.gpuType)} · contratada em ${when(record.startedAtMs)}`,
        `Prazo atual: ${when(record.stopAtMs)}. Novo prazo: ${when(stopAtMs)} (${a.totalMinutes} min desde a contratação).`,
        `Limite já aprovado: ${when(record.hardDeadlineMs)}, teto de compute ${usd(record.maxUsd)}. Este ajuste não aumenta o teto.`,
        `Compute máximo até o novo prazo: ${usd(a.totalMinutes / 60 * record.rate)}. Não inclui armazenamento, rede nem tributos.`,
        'O novo prazo é gravado no RunPod e relido antes de ser dado como certo.',
      ],
      fingerprint: hash(['adjust', scope, a, record.requestId, record.stopAtMs, record.hardDeadlineMs, record.rate]),
    }
    return { ...found, preview, stopAtMs }
  }
  private async previewTerminate(scope: NeuralProductionScope, a: Terminate) {
    const target = await this.verify(scope)
    const found = this.terminable(scope, target.channelId, a.leaseId)
    const { row, record } = found
    const preview: NeuralProductionPreview = {
      title: 'Encerrar e excluir a GPU desta produção',
      detail: [
        `GPU ${shortGpu(row.gpuType)} · registrada em ${when(Date.parse(row.createdAt))} · ${record ? 'alugada pelo Neural' : 'Pod temporário da fila, sem supervisão ativa'}`,
        'O Pod e o disco dele são excluídos sem volta, inclusive modelos baixados e vídeos ainda não importados pelo Atlas. Volumes permanentes da conta não são tocados.',
        'Nenhum LipSync ativo e nenhuma outra produção associada a este Pod nos registros do Atlas. Trabalhos enviados por fora do Atlas não são visíveis aqui.',
        'O encerramento só é dado como certo depois de relido no RunPod. A cobrança já acumulada permanece.',
      ],
      fingerprint: hash(['terminate', scope, a, row.podId, row.state, row.createdAt]),
    }
    return { ...found, preview }
  }
  async preview(scope: NeuralProductionScope, action: NeuralGpuAction): Promise<NeuralProductionPreview> {
    if (action.kind === 'rent_lipsync_gpu') return (await this.previewRent(scope, action, this.ports.open().client)).preview
    return (action.kind === 'adjust_gpu_lease' ? await this.previewAdjust(scope, action) : await this.previewTerminate(scope, action)).preview
  }

  // ---- lifecycle ------------------------------------------------------------------------------
  /** Local stop at the approved deadline, independent of the remote one, followed by deletion of the disk. */
  private arm(name: string, podId: string, record: LeaseRecord, client: GpuLeaseClient) {
    const previous = this.live.get(name)
    if (previous) clearTimeout(previous.timer)
    const minutes = (record.stopAtMs - record.startedAtMs) / MINUTE
    const supervision = previous?.supervision ?? this.ports.supervise({ podId, podName: name, costPerHr: record.rate, maxUsd: record.maxUsd, maxMinutes: minutes, client })
    supervision.setMaxMinutes(minutes)
    const timer = setTimeout(() => {
      void this.exclusive(async () => {
        const row = this.registry.get(name)
        if (row && isOpen(row)) await this.release(row, client, 'Prazo aprovado da GPU Neural atingido.')
      }).catch(() => undefined)
    }, Math.max(0, record.stopAtMs - this.ports.now()) + 5_000)
    timer.unref?.()
    this.live.set(name, { timer, supervision, client })
  }
  /** Deletes the Pod, reads the result back and only then records it. Never claims an unverified stop. */
  private async release(row: RunpodTempPodRecord, client: GpuLeaseClient, reason: string): Promise<boolean> {
    const podId = row.podId!
    const verified = await terminateRunpodVerified(client, podId, { delayMs: this.ports.verifyDelayMs })
    this.finish(row, verified, verified ? reason + ' Encerramento confirmado na RunPod.' : reason + ' Encerramento solicitado, ainda não confirmado.')
    return verified
  }
  private finish(row: RunpodTempPodRecord, verified: boolean, detail: string) {
    this.registry.markFinished(row.podId!, { verified, detail })
    const live = this.live.get(row.podName)
    if (live) clearTimeout(live.timer)
    this.live.delete(row.podName)
    this.passwords.delete(row.podName)
    // Unsupervised from here on: the canonical orphan sweep retries an unconfirmed termination.
    this.ports.detach(row.podId!, row.runId!)
    this.ports.settle(row.podId!)
    getDb().persist()
  }
  private capacity(pods: RunpodV2Pod[], quote: number, ownName: string) {
    const limits = this.ports.limits()
    const active = pods.filter(p => !off(p))
    if (active.some(p => typeof p.cost !== 'number' || !Number.isFinite(p.cost) || p.cost < 0)) deny('Não foi possível confirmar o custo das GPUs já ativas.')
    const pending = [...limits.pendingUsdPerHour,
      ...this.registry.listOpen().filter(r => r.state === 'creating' && r.podName !== ownName).map(r => r.costPerHr ?? limits.usdPerHour)]
    if (active.length + pending.length >= limits.pods) deny('Limite de GPUs simultâneas atingido.')
    if (active.reduce((sum, p) => sum + p.cost!, 0) + pending.reduce((sum, c) => sum + c, 0) + quote > limits.aggregateUsdPerHour + 1e-9) deny('Limite de gasto por hora da conta atingido.')
  }
  async dispatch(scope: NeuralProductionScope, action: NeuralGpuAction, fingerprint: string, requestId: string,
    assertCurrent: () => Promise<void>): Promise<NeuralProductionEvidence> {
    return this.exclusive(() => {
      if (action.kind === 'rent_lipsync_gpu') return this.rent(scope, action, fingerprint, requestId, assertCurrent)
      if (action.kind === 'adjust_gpu_lease') return this.adjust(scope, action, fingerprint, requestId, assertCurrent)
      return this.terminate(scope, action, fingerprint, requestId, assertCurrent)
    })
  }
  private async rent(scope: NeuralProductionScope, a: Rent, fingerprint: string, requestId: string, assertCurrent: () => Promise<void>): Promise<NeuralProductionEvidence> {
    const { client, plan, name, record, password } = await beforeEffect(async () => {
      const name = leaseName(requestId)
      if (this.registry.get(name)) deny('Este pedido já foi enviado.')
      this.ports.assertWritable()
      const { client, account } = this.ports.open()
      const [plan, pods] = await Promise.all([this.previewRent(scope, a, client), client.listPods()])
      if (plan.preview.fingerprint !== fingerprint) deny('Tarifa ou dados da GPU mudaram.')
      if (pods.some(p => p.name === name)) deny('Este pedido já existe na RunPod.')
      const password = generateSecureComfyPassword(28)
      await assertCurrent()
      // From here to the POST there is no provider read; local state is checked again after the awaits above.
      this.assertRentable(scope, plan.channelId, a.runId)
      this.capacity(pods, plan.quote, name)
      const startedAtMs = this.ports.now()
      const record: LeaseRecord = { version: 1, requestId, account, state: 'pending', startedAtMs, stopAtMs: startedAtMs + plan.minutes * MINUTE,
        hardDeadlineMs: startedAtMs + plan.hardMinutes * MINUTE, rate: plan.rate, maxUsd: a.maxUsd, gpuType: a.gpuType }
      this.registry.recordCreating({ podName: name, ownerUserId: scope.ownerUserId, projectId: scope.projectId, runId: a.runId,
        batchRequestId: requestId, gpuType: a.gpuType, costPerHr: plan.quote, maxLifetimeMinutes: plan.minutes })
      try {
        this.saveLease(name, record)
        getDb().persist()
        this.ports.flush()
        await assertCurrent()
      } catch (error) {
        this.registry.markNeverCreated(name, 'Autorização ou registro local indisponível antes do envio.')
        throw error
      }
      return { client, plan, name, record, password }
    })
    this.passwords.set(name, password)
    let created: RunpodV2Pod
    try {
      created = await client.createPod({
        name, image: getOfficialLtxDockerImage(), gpu: { id: a.gpuType, count: 1 }, cloud: 'SECURE',
        stopAt: new Date(record.stopAtMs).toISOString(), restarts: { policy: 'ON_FAILURE', max: 2 },
        disk: plan.disk.containerDiskGb, mounts: { persistent: { size: plan.disk.workspaceVolumeGb, path: '/workspace' } },
        ports: ['8188/http'], startJupyter: false, startSsh: false, env: { COMFYUI_PASSWORD: password },
      })
    } catch (error) {
      if (isDefiniteRunpodCreateRejection(error)) {
        this.passwords.delete(name)
        this.registry.markNeverCreated(name, 'A RunPod recusou a contratação.')
        throw new NeuralNoEffectError('A RunPod recusou a contratação; nenhuma GPU foi criada.')
      }
      return this.uncertainRent(name)
    }
    if (!created?.id || (created.name && created.name !== name)) return this.uncertainRent(name)
    return this.settleRent(name, created.id, created.cost ?? plan.quote, record, client)
  }
  private uncertainRent(name: string): never {
    // The name is unique: the canonical sweep and recover() both find the Pod by it. No second POST is ever made.
    this.registry.markCreationUncertain(name, 'resposta da RunPod não recebida.')
    getDb().persist()
    logger.warn('atlas_neural.gpu_lease.create_uncertain', { podName: name })
    throw new Error('Contratação sem confirmação da RunPod.')
  }
  /** Proves identity, GPU, rate and remote deadline by reading the Pod back; otherwise deletes it. */
  private async settleRent(name: string, podId: string, cost: number, record: LeaseRecord, client: GpuLeaseClient): Promise<NeuralProductionEvidence> {
    this.registry.markRunning(name, { podId, gpuType: record.gpuType, costPerHr: cost })
    this.arm(name, podId, record, client)
    getDb().persist()
    const row = this.registry.get(name)!
    const password = this.passwords.get(name)
    let pod: RunpodV2Pod | null = null
    let problem: string | null = password ? null : 'A senha do Pod se perdeu; ele não atenderia a produção.'
    for (let attempt = 0; attempt < 4 && !(pod?.gpu?.id && typeof pod.cost === 'number') && !problem; attempt += 1) {
      if (attempt) await this.ports.wait(2_000)
      try { pod = await client.getPod(podId) } catch (error) { if (isRunpodNotFound(error)) problem = 'O Pod deixou de existir.' }
    }
    if (!pod && !problem) throw new Error('GPU criada, mas ainda não relida na RunPod.')
    if (pod && !problem) {
      if (pod.name !== name) throw new Error('A identidade do Pod não confere.')
      if (off(pod)) problem = 'O Pod encerrou na partida.'
      else if (pod.gpu?.id !== record.gpuType || pod.gpu.count !== 1) problem = 'A GPU entregue não é a aprovada.'
      else if (typeof pod.cost !== 'number' || pod.cost > record.rate + 1e-9) problem = 'A tarifa real não foi comprovada dentro do máximo aprovado.'
      else if (pod.mounts?.network?.length || pod.mounts?.global?.length) problem = 'O Pod veio com um volume não solicitado.'
      else if (!echoes(pod, record.stopAtMs)) {
        try {
          await client.setPodStopAt(podId, new Date(record.stopAtMs).toISOString())
          if (!echoes(await client.getPod(podId), record.stopAtMs)) problem = 'A RunPod não confirmou o prazo de parada.'
        } catch { problem = 'A RunPod não confirmou o prazo de parada.' }
      }
    }
    if (problem) {
      this.saveLease(name, { ...record, state: 'aborted' })
      const verified = await this.release(row, client, problem)
      logger.warn('atlas_neural.gpu_lease.aborted', { podName: name, reason: problem, verified })
      return { kind: 'submitted', evidenceId: name }
    }
    const costPerHr = pod!.cost ?? cost
    this.registry.markRunning(name, { podId, costPerHr })
    this.saveLease(name, { ...record, state: 'active' })
    this.ports.attach({ podId, podName: name, runId: row.runId!, gpuType: record.gpuType, costPerHr, password: password! })
    getDb().persist()
    return { kind: 'observed', evidenceId: name }
  }
  private async adjust(scope: NeuralProductionScope, a: Adjust, fingerprint: string, requestId: string, assertCurrent: () => Promise<void>): Promise<NeuralProductionEvidence> {
    const { plan, client } = await beforeEffect(async () => {
      if (!REQUEST.test(requestId)) deny('Pedido não reconhecido.')
      this.ports.assertWritable()
      const first = await this.previewAdjust(scope, a)
      const client = this.ownClient(first.record)
      const pod = await client.getPod(first.podId)
      if (pod.name !== a.leaseId || off(pod)) deny('O Pod não está ativo na RunPod.')
      if (typeof pod.cost === 'number' && pod.cost > first.record.rate + 1e-9) deny('A tarifa do Pod passou do máximo aprovado.')
      await assertCurrent()
      const plan = await this.previewAdjust(scope, a)
      if (plan.preview.fingerprint !== fingerprint) deny('Os dados da GPU mudaram.')
      this.saveLease(a.leaseId, { ...plan.record, adjust: { requestId, stopAtMs: plan.stopAtMs } })
      getDb().persist()
      await assertCurrent()
      return { plan, client }
    })
    try {
      await client.setPodStopAt(plan.podId, new Date(plan.stopAtMs).toISOString())
    } catch (error) {
      if (isDefiniteRunpodCreateRejection(error)) throw new NeuralNoEffectError('A RunPod recusou o novo prazo; o anterior continua valendo.')
      // Lost response: the read below decides.
    }
    if (await this.confirmAdjust(a.leaseId, plan.podId, plan.stopAtMs, client)) return { kind: 'observed', evidenceId: a.leaseId }
    // Whichever deadline the provider kept, the local stop uses the earlier one.
    this.arm(a.leaseId, plan.podId, { ...plan.record, stopAtMs: Math.min(plan.record.stopAtMs, plan.stopAtMs) }, client)
    throw new Error('Novo prazo sem confirmação da RunPod.')
  }
  private async confirmAdjust(name: string, podId: string, stopAtMs: number, client: GpuLeaseClient): Promise<boolean> {
    const pod = await client.getPod(podId).catch(() => null)
    const record = this.lease(name)
    if (!pod || !record || pod.name !== name || off(pod) || !echoes(pod, stopAtMs)) return false
    const next = { ...record, stopAtMs }
    this.saveLease(name, next)
    // The registry only knows how to extend; the canonical sweep and the diagnostics read this same column.
    getDb().prepare('UPDATE ai_studio_runpod_temp_pods SET expires_at = ? WHERE pod_name = ? AND pod_id = ?').run(new Date(stopAtMs).toISOString(), name, podId)
    if (this.live.has(name)) this.arm(name, podId, next, client)
    getDb().persist()
    return true
  }
  private ownClient(record: LeaseRecord | null): GpuLeaseClient {
    const { client, account } = this.ports.open()
    if (record && record.account !== account) deny('A chave RunPod mudou desde a contratação.')
    return client
  }
  private async terminate(scope: NeuralProductionScope, a: Terminate, fingerprint: string, requestId: string, assertCurrent: () => Promise<void>): Promise<NeuralProductionEvidence> {
    const { plan, client, gone } = await beforeEffect(async () => {
      if (!REQUEST.test(requestId)) deny('Pedido não reconhecido.')
      this.ports.assertWritable()
      const first = await this.previewTerminate(scope, a)
      const client = this.ownClient(first.record)
      const pod = await client.getPod(first.podId).catch(error => { if (isRunpodNotFound(error)) return null; throw error })
      if (pod && pod.name !== a.leaseId) deny('A identidade do Pod não confere.')
      if (pod?.locked) deny('O Pod está protegido contra exclusão na RunPod.')
      this.writeSetting(TERMINATE_KEY + a.leaseId, { requestId })
      getDb().persist()
      await assertCurrent()
      // Jobs or associations may have appeared during the awaits: this is the last check before the effect.
      const plan = await this.previewTerminate(scope, a)
      if (plan.preview.fingerprint !== fingerprint) deny('Os dados da GPU mudaram.')
      await assertCurrent()
      this.assertNoWork(plan.runId)
      this.assertExclusive(plan.row)
      return { plan, client, gone: !pod || isRunpodTerminated(pod) }
    })
    if (gone) {
      this.finish(plan.row, true, 'O Pod já não existia na RunPod.')
      return { kind: 'observed', evidenceId: a.leaseId }
    }
    const verified = await this.release(plan.row, client, 'Encerrado a pedido do proprietário pelo Atlas Neural.')
    return { kind: verified ? 'observed' : 'submitted', evidenceId: a.leaseId }
  }

  // ---- evidence -------------------------------------------------------------------------------
  private async isGone(row: RunpodTempPodRecord, client: GpuLeaseClient): Promise<boolean | null> {
    try {
      const pod = await client.getPod(row.podId!)
      return pod.name !== row.podName ? null : isRunpodTerminated(pod)
    } catch (error) { if (isRunpodNotFound(error)) return true; throw error }
  }
  async reconcile(scope: NeuralProductionScope, action: NeuralGpuAction, evidenceId: string): Promise<NeuralReconcileOutcome> {
    const target = await this.verify(scope)
    const row = this.scopedRow(scope, target.channelId, evidenceId)
    const record = this.lease(evidenceId)
    if (action.kind === 'rent_lipsync_gpu' ? row.runId !== action.runId : action.leaseId !== evidenceId) return 'unknown'
    if (action.kind === 'adjust_gpu_lease') return 'unknown'
    const ended: NeuralReconcileOutcome = action.kind === 'terminate_gpu_lease' ? 'completed' : record?.state === 'active' ? 'completed' : 'failed'
    if (action.kind === 'rent_lipsync_gpu' && record?.state === 'active') return 'completed'
    if (!isOpen(row)) return ended
    if (!row.podId) return 'unknown'
    const gone = await this.isGone(row, this.ownClient(record))
    if (gone) {
      this.finish(row, true, 'Encerramento confirmado na RunPod durante a conferência.')
      return ended
    }
    return gone === false && this.ports.now() - Date.parse(row.lastActivityAt) < SETTLING_MS ? 'pending' : 'unknown'
  }
  /** Finds this exact request by its unique Pod name or by the stored request ID. Never creates, extends or repeats. */
  async recover(scope: NeuralProductionScope, action: NeuralGpuAction, requestId: string): Promise<NeuralProductionEvidence | null> {
    if (!REQUEST.test(requestId)) return null
    return this.exclusive(async () => {
      const target = await this.verify(scope)
      if (action.kind === 'rent_lipsync_gpu') return this.recoverRent(scope, target.channelId, action, requestId)
      const row = this.scopedRow(scope, target.channelId, action.leaseId)
      const record = this.lease(action.leaseId)
      if (!row.podId) return null
      if (action.kind === 'adjust_gpu_lease') {
        const asked = record?.adjust
        return asked?.requestId === requestId && await this.confirmAdjust(action.leaseId, row.podId, asked.stopAtMs, this.ownClient(record))
          ? { kind: 'observed', evidenceId: action.leaseId } : null
      }
      if (this.readSetting<{ requestId?: string }>(TERMINATE_KEY + action.leaseId)?.requestId !== requestId) return null
      if (isOpen(row)) {
        if (!await this.isGone(row, this.ownClient(record))) return null
        this.finish(row, true, 'Encerramento confirmado na RunPod durante a recuperação.')
      }
      return { kind: 'observed', evidenceId: action.leaseId }
    })
  }
  private async recoverRent(scope: NeuralProductionScope, channelId: string | null, a: Rent, requestId: string): Promise<NeuralProductionEvidence | null> {
    const name = leaseName(requestId)
    let row = this.registry.get(name)
    if (row) this.scopedRow(scope, channelId, name)
    let record = this.lease(name)
    if (row && record?.state === 'active') return { kind: 'observed', evidenceId: name }
    // Already found and closed by the canonical sweep or by a previous attempt.
    if (row?.podId && (!isOpen(row) || record?.state === 'aborted')) return { kind: 'submitted', evidenceId: name }
    const client = this.ownClient(record)
    const matches = (await client.listPods()).filter(p => p.name === name)
    if (matches.length > 1) return null
    const podId = matches[0]?.id ?? row?.podId
    if (!podId) return null
    if (!this.runs(scope, channelId).some(r => r.id === a.runId)) return null
    if (!row || !record) {
      // Local receipt lost: rebuild it from the approved action so the Pod can be identified and deleted.
      const { rate, minutes, hardMinutes } = this.limits(a, a.maxUsdPerHour)
      const startedAtMs = this.ports.now()
      record ??= { version: 1, requestId, account: this.ports.open().account, state: 'pending', startedAtMs, stopAtMs: startedAtMs + minutes * MINUTE,
        hardDeadlineMs: startedAtMs + hardMinutes * MINUTE, rate, maxUsd: a.maxUsd, gpuType: a.gpuType }
      row ??= this.registry.recordCreating({ podName: name, ownerUserId: scope.ownerUserId, projectId: scope.projectId, runId: a.runId,
        batchRequestId: requestId, gpuType: a.gpuType, costPerHr: null, maxLifetimeMinutes: minutes })
      this.saveLease(name, record)
    }
    return this.settleRent(name, podId, matches[0]?.cost ?? row.costPerHr ?? record.rate, record, client)
  }

  // ---- read-only listings: local registers only, no provider call ------------------------------
  private openRows(scope: NeuralProductionScope) {
    return this.registry.listOpen().filter(r => r.ownerUserId === scope.ownerUserId && r.projectId === scope.projectId)
  }
  async options(scope: NeuralProductionScope): Promise<NeuralProductionOption[]> {
    const { channelId } = await this.verify(scope)
    if (!this.ports.hasKey()) return []
    const options: NeuralProductionOption[] = []
    for (const row of this.openRows(scope).slice(0, 4)) {
      const gpu = shortGpu(row.gpuType)
      try {
        const { record } = this.adjustable(scope, channelId, row.podName)
        const current = Math.round((record.stopAtMs - record.startedAtMs) / MINUTE)
        const limit = Math.floor((record.hardDeadlineMs - record.startedAtMs) / MINUTE)
        options.push({ action: { kind: 'adjust_gpu_lease', leaseId: row.podName, totalMinutes: current },
          label: 'Ajustar prazo da GPU ' + gpu, detail: `Prazo atual: ${current} min desde a contratação. Limite aprovado: ${limit} min.` })
      } catch { /* not adjustable */ }
      try {
        this.terminable(scope, channelId, row.podName)
        options.push({ action: { kind: 'terminate_gpu_lease', leaseId: row.podName }, label: 'Encerrar GPU ' + gpu, detail: 'Exclui o Pod e o disco dele; o encerramento é conferido na RunPod.' })
      } catch { /* shared, busy or not identified */ }
    }
    if (paidBlocked()) return options
    const usdPerHour = this.ports.limits().usdPerHour
    for (const run of this.runs(scope, channelId).slice(0, 4)) {
      const runId = String(run.id)
      try {
        this.assertRentable(scope, channelId, runId)
        options.push({ action: { kind: 'rent_lipsync_gpu', runId, gpuType: NEURAL_GPU_TYPES[0], minutes: 60, maxMinutes: 90, maxUsdPerHour: usdPerHour, maxUsd: 2 },
          label: 'Alugar GPU para o LipSync', detail: `Produção criada em ${when(Date.parse(String(run.created_at)))}. Pago. A tarifa atual é consultada na prévia; ajuste GPU, tempo e teto antes de confirmar.` })
      } catch { /* paused, busy or already leased */ }
    }
    return options
  }
  async status(scope: NeuralProductionScope): Promise<NeuralProductionStatusLine[]> {
    await this.verify(scope)
    return this.openRows(scope).filter(r => r.podName.startsWith(NEURAL_LEASE_POD_PREFIX)).slice(0, 4).map(row => {
      const record = this.lease(row.podName)
      const state = row.state === 'running' ? (record?.state === 'active' ? 'confirmada na contratação' : 'aguardando conferência')
        : row.state === 'creating' ? 'contratação sem confirmação' : 'encerramento sem confirmação'
      return { label: 'GPU alugada pelo Neural', value: `${shortGpu(row.gpuType)} · ${state} · prazo ${when(record?.stopAtMs ?? Date.parse(row.expiresAt))} · registro local, sem consulta ao provedor` }
    })
  }
}
