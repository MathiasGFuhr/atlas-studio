import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../../db/database'
const mocks = vi.hoisted(() => ({ owner: vi.fn(), station: vi.fn() }))
let activeDb: AppDatabase
vi.mock('../../../db/database', async original => ({ ...await original<typeof import('../../../db/database')>(),
  getDb: () => activeDb, requestDatabasePersistSoon: () => true }))
vi.mock('../NeuralIdentity', () => ({ resolveNeuralOwner: mocks.owner }))
vi.mock('../../security/ownerStationGate', () => ({ ownerStationGate: { assertAllowed: mocks.station } }))
import { createIsolatedTestDb } from '../../aiStudio/aiStudioTestDb'
import { RunpodApiError, type RunpodCreatePodRequest, type RunpodV2Pod } from '../../comfy/runpod/RunpodClientV2'
import { summarizeV2Pod } from '../../comfy/runpod/mapRunpodV2'
import { LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY } from '../../../../shared/aiStudio/ltx23Provisioning'
import { NEURAL_GPU_TYPES, type NeuralGpuAction } from '../../../../shared/neural/actions/gpu'
import { parseNeuralProductionAction } from '../../../../shared/neural/productionActions'
import { planIntelligentRunpodGpuSelection } from '../../../../shared/runpodGpuSelection'
import { ComfyLipsyncExecutionService } from '../../aiStudio/ComfyLipsyncExecutionService'
import { RunpodTempPodRegistry } from '../../aiStudio/RunpodTempPodRegistry'
import { setNeuralEnabled } from '../NeuralAccessPolicy'
import { defaultComfyLipsyncService } from '../../aiStudio/ComfyLipsyncExecutionService'
import { defaultGpuLeasePorts, type GpuLeasePorts } from './gpuLeasePorts'
import { GpuLeaseService, NEURAL_LEASE_POD_PREFIX } from './gpuLeaseService'
import { NeuralNoEffectError } from './types'

const scope = { ownerUserId: 'owner-a', projectId: 'project-a' }
const T0 = Date.parse('2026-12-23T12:00:00.000Z')
const uuid = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const request = (n: number) => 'neural-production-' + uuid(n)
const nameOf = (n: number) => NEURAL_LEASE_POD_PREFIX + uuid(n)
const rent = (over: Partial<Extract<NeuralGpuAction, { kind: 'rent_lipsync_gpu' }>> = {}): NeuralGpuAction =>
  ({ kind: 'rent_lipsync_gpu', runId: 'run-a', gpuType: 'NVIDIA L40S', minutes: 60, maxMinutes: 90, maxUsdPerHour: 1, maxUsd: 2, ...over })
const ok = async () => undefined

/** In-memory provider: no network. */
class FakeRunpod {
  pods = new Map<string, RunpodV2Pod>()
  price = 0.8
  creates: RunpodCreatePodRequest[] = []
  patches: string[] = []
  terminations: string[] = []
  createMode: 'ok' | 'lost' | 'rejected' | 'never-sent' = 'ok'
  patchMode: 'ok' | 'lost' | 'ignored' | 'rejected' = 'ok'
  terminateMode: 'ok' | 'ignored' = 'ok'
  readsFail = false
  mutate: (pod: RunpodV2Pod) => RunpodV2Pod = p => p
  async listGpuTypes() { return [{ id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: this.price, community: 0.5 }, availability: 'HIGH' }] }
  async listPods() { return [...this.pods.values()] }
  async getPod(id: string) {
    if (this.readsFail) throw new Error('rede')
    const pod = this.pods.get(id)
    if (!pod) throw new RunpodApiError('inexistente', 404)
    return { ...pod }
  }
  async createPod(body: RunpodCreatePodRequest) {
    this.creates.push(body)
    if (this.createMode === 'rejected') throw new RunpodApiError('sem capacidade', 400)
    if (this.createMode === 'never-sent') throw new Error('rede')
    const pod = this.mutate({ id: 'pod-' + this.creates.length, name: body.name, status: 'RUNNING', cost: this.price, gpu: { id: body.gpu.id, count: 1, memory: 48 }, stopAt: body.stopAt, ports: body.ports, cloud: 'SECURE' })
    this.pods.set(pod.id, pod)
    if (this.createMode === 'lost') throw new Error('conexão perdida')
    return pod
  }
  async setPodStopAt(id: string, stopAt: string) {
    this.patches.push(stopAt)
    if (this.patchMode === 'rejected') throw new RunpodApiError('recusado', 422)
    if (this.patchMode !== 'ignored') this.pods.get(id)!.stopAt = stopAt
    if (this.patchMode === 'lost') throw new Error('rede')
    return this.pods.get(id)!
  }
  async stopPod(id: string) { return this.getPod(id) }
  async terminatePod(id: string) {
    this.terminations.push(id)
    const pod = await this.getPod(id)
    if (this.terminateMode === 'ok') this.pods.delete(id)
    return pod
  }
}
let provider: FakeRunpod
let clock: number
let account: string
let limits: ReturnType<GpuLeasePorts['limits']>
let attached: Map<string, string>
let supervised: Set<string>
let ceilings: number[]
const ports = (): GpuLeasePorts => ({
  now: () => clock, wait: ok, verifyDelayMs: 0, hasKey: () => true, open: () => ({ client: provider, account }), limits: () => limits,
  assertWritable: () => undefined, flush: () => undefined,
  attach: s => { attached.set(s.podId, s.password) }, detach: id => { attached.delete(id) },
  supervise: s => { supervised.add(s.podId); ceilings.push(s.maxMinutes); return { setMaxMinutes: m => { ceilings.push(m) } } },
  isSupervised: id => supervised.has(id), settle: id => { supervised.delete(id) },
})
let service: GpuLeaseService
const registry = new RunpodTempPodRegistry()
async function run(action: NeuralGpuAction, n: number, check: () => Promise<void> = ok, s = service) {
  return s.dispatch(scope, action, (await s.preview(scope, action)).fingerprint, request(n), check)
}
function production(runId: string, projectId = scope.projectId, owner = scope.ownerUserId) {
  const at = new Date(T0).toISOString()
  activeDb.prepare('INSERT OR IGNORE INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(projectId, projectId, null, at, at)
  activeDb.prepare("INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,status,created_at,updated_at) VALUES (?,?,?,?,'producing',?,?)").run(runId, owner, projectId, null, at, at)
}
function job(status: string, runId = 'run-a') {
  activeDb.prepare("INSERT INTO ai_studio_async_jobs(job_id,request_id,owner_user_id,project_id,run_id,tool_name,status,created_at,updated_at) VALUES ('j','r',?,?,?,'comfy_generate_lipsync',?,'x','x')")
    .run(scope.ownerUserId, scope.projectId, runId, status)
}

describe('GPU Neural: aluguel, ajuste e encerramento com provedor simulado', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    production('run-a'); production('run-b'); production('run-x', 'project-x', 'owner-b')
    setNeuralEnabled('owner-a', { expectedAccountId: 'owner-a', enabled: true })
    mocks.owner.mockReset().mockResolvedValue('owner-a')
    mocks.station.mockReset().mockResolvedValue(undefined)
    for (const name of ['ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS', 'ATLAS_AI_STUDIO_MOCK_EXTERNAL', 'ATLAS_ISOLATED_TEST_INSTANCE']) vi.stubEnv(name, '')
    provider = new FakeRunpod(); clock = T0; account = 'conta-1'
    limits = { usdPerHour: 1.11, pods: 3, aggregateUsdPerHour: 3.33, pendingUsdPerHour: [] }
    attached = new Map(); supervised = new Set(); ceilings = []
    service = new GpuLeaseService(ports())
  })

  it('contrato: GPUs iguais às canônicas, limites estritos e campos somente do dono', () => {
    expect(NEURAL_GPU_TYPES).toEqual(LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY)
    expect(parseNeuralProductionAction(rent())).toEqual(rent())
    for (const bad of [{ gpuType: 'NVIDIA H100' }, { maxUsd: 5.01 }, { maxUsdPerHour: 1.12 }, { minutes: 14 }, { maxMinutes: 181 }, { maxUsd: 1.005 }, { maxUsd: NaN }, { podId: 'x' }])
      expect(parseNeuralProductionAction({ ...rent(), ...bad })).toBeNull()
  })
  it('aluga com prazo remoto, nome do pedido e limites pela tarifa máxima; relê antes de afirmar', async () => {
    const action = rent({ maxUsd: 1 }) // 0.88 h at US$ 1/h = 52 min
    const plan = await service.preview(scope, action)
    expect(plan.detail.length).toBeLessThanOrEqual(16)
    expect(plan.detail.join('\n')).toMatch(/NÃO cobre armazenamento.*rede nem tributos/)
    expect(plan.detail.join('\n')).toContain('52 min (reduzido pelo teto de compute)')
    expect(provider.creates).toHaveLength(0)
    await expect(run(action, 1)).resolves.toEqual({ kind: 'observed', evidenceId: nameOf(1) })
    const body = provider.creates[0]
    expect(body).toMatchObject({ name: nameOf(1), cloud: 'SECURE', gpu: { id: 'NVIDIA L40S', count: 1 }, stopAt: new Date(T0 + 52 * 60_000).toISOString() })
    expect(body.mounts?.network ?? body.mounts?.global).toBeUndefined()
    expect(registry.get(nameOf(1))).toMatchObject({ podId: 'pod-1', state: 'running', runId: 'run-a', batchRequestId: request(1) })
    expect(attached.get('pod-1')).toBe(body.env?.COMFYUI_PASSWORD)
    expect(ceilings.at(-1)).toBe(52)
    // The password never reaches the database.
    expect(JSON.stringify(activeDb.prepare('SELECT * FROM app_settings').all()) + JSON.stringify(registry.get(nameOf(1)))).not.toContain(body.env!.COMFYUI_PASSWORD)
    await expect(service.reconcile(scope, action, nameOf(1))).resolves.toBe('completed')
    expect((await service.status(scope))[0].value).not.toMatch(/pod-1|atlas-pilot/)
  })
  it('o Pod alugado é o candidato de reuso da mesma produção no executor canônico, e de nenhuma outra', async () => {
    await run(rent(), 1)
    const executor = new ComfyLipsyncExecutionService({ tempPodRegistry: registry })
    const plan = (busyFor: string) => planIntelligentRunpodGpuSelection({ workflowPreset: 'ltx-2.3-hq-a', maxUsdPerHour: 1.11, strategy: 'balanced_performance',
      pods: [...provider.pods.values()].map(summarizeV2Pod), gpuCatalog: [], networkVolumes: [], dataCenters: [], atlasManagedPodIds: ['pod-1'], busyPodIds: executor.collectBusyPodIds(busyFor) })
    expect(plan('run-a').selected).toMatchObject({ mode: 'reuse_active_pod', podId: 'pod-1' })
    expect(plan('run-b').candidates.some(c => c.podId === 'pod-1')).toBe(false)
  })
  it('recusa outro dono, outro projeto, estação e produção pausada sem consultar ou contratar', async () => {
    const quote = vi.spyOn(provider, 'listGpuTypes')
    await expect(service.preview(scope, rent({ runId: 'run-x' }))).rejects.toThrow()
    await expect(service.preview({ ...scope, projectId: 'project-x' }, rent({ runId: 'run-x' }))).rejects.toThrow()
    activeDb.prepare("UPDATE ai_studio_runs SET status='paused' WHERE id='run-b'").run()
    await expect(service.preview(scope, rent({ runId: 'run-b' }))).rejects.toThrow('pausada')
    mocks.owner.mockResolvedValue('owner-b')
    await expect(service.preview(scope, rent())).rejects.toThrow()
    mocks.owner.mockResolvedValue('owner-a'); mocks.station.mockRejectedValue(new Error('estação'))
    await expect(service.preview(scope, rent())).rejects.toThrow('estação')
    expect(quote).not.toHaveBeenCalled()
  })
  it('recusa tarifa acima do teto, teto insuficiente, tempo incoerente e ambiente bloqueado', async () => {
    provider.price = 1.05
    await expect(service.preview(scope, rent())).rejects.toThrow('acima do teto')
    provider.price = 0.8
    limits.usdPerHour = 0.7
    await expect(service.preview(scope, rent())).rejects.toThrow('acima do teto')
    limits.usdPerHour = 1.11
    await expect(service.preview(scope, rent({ maxUsd: 0.2 }))).rejects.toThrow('tempo mínimo')
    await expect(service.preview(scope, rent({ minutes: 90, maxMinutes: 60 }))).rejects.toThrow('tempo máximo')
    vi.stubEnv('ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS', '1')
    await expect(service.preview(scope, rent())).rejects.toThrow('bloqueada')
  })
  it('mudança de tarifa, limites da conta, autorização revogada e recusa do provedor: nenhum efeito', async () => {
    const plan = await service.preview(scope, rent())
    provider.price = 0.81
    await expect(service.dispatch(scope, rent(), plan.fingerprint, request(1), ok)).rejects.toBeInstanceOf(NeuralNoEffectError)
    provider.price = 0.8
    limits = { ...limits, aggregateUsdPerHour: 0.5 }
    await expect(run(rent(), 2)).rejects.toBeInstanceOf(NeuralNoEffectError)
    limits = { ...limits, aggregateUsdPerHour: 3.33 }
    let calls = 0
    await expect(run(rent(), 3, async () => { if (++calls === 2) throw new Error('revogado') })).rejects.toBeInstanceOf(NeuralNoEffectError)
    expect(registry.get(nameOf(3))?.state).toBe('never_created')
    expect(provider.creates).toHaveLength(0)
    provider.createMode = 'rejected'
    await expect(run(rent(), 4)).rejects.toBeInstanceOf(NeuralNoEffectError)
    expect(registry.get(nameOf(4))?.state).toBe('never_created')
    expect(attached.size).toBe(0)
  })
  it('pedidos simultâneos para a mesma produção criam um único Pod', async () => {
    const { fingerprint } = await service.preview(scope, rent())
    const results = await Promise.allSettled([1, 2, 3].map(n => service.dispatch(scope, rent(), fingerprint, request(n), ok)))
    expect(results.map(r => r.status)).toEqual(['fulfilled', 'rejected', 'rejected'])
    expect((results[1] as PromiseRejectedResult).reason).toBeInstanceOf(NeuralNoEffectError)
    expect(provider.creates).toHaveLength(1)
  })
  it('resposta perdida após o POST: incerto, bloqueia novos aluguéis e recupera pelo nome sem reenviar', async () => {
    provider.createMode = 'lost'
    await expect(run(rent(), 1)).rejects.not.toBeInstanceOf(NeuralNoEffectError)
    expect(registry.get(nameOf(1))).toMatchObject({ state: 'creating', podId: null })
    await expect(service.preview(scope, rent({ runId: 'run-b' }))).rejects.toThrow('sem confirmação')
    await expect(service.recover(scope, rent(), request(2))).resolves.toBeNull()
    await expect(service.recover(scope, rent(), request(1))).resolves.toEqual({ kind: 'observed', evidenceId: nameOf(1) })
    expect(attached.has('pod-1')).toBe(true)
    expect(provider.creates).toHaveLength(1)
  })
  it('POST que não chegou ao provedor não vira evidência', async () => {
    provider.createMode = 'never-sent'
    await expect(run(rent(), 1)).rejects.toThrow('sem confirmação')
    await expect(service.recover(scope, rent(), request(1))).resolves.toBeNull()
  })
  it('após reinício a senha não existe mais: o Pod recuperado é excluído e o resultado é falha', async () => {
    provider.createMode = 'lost'
    await expect(run(rent(), 1)).rejects.toThrow()
    activeDb.prepare('DELETE FROM ai_studio_runpod_temp_pods').run() // receipt not persisted before the crash
    activeDb.prepare("DELETE FROM app_settings WHERE key LIKE 'atlas_neural:v1:gpu_lease:%'").run()
    const restarted = new GpuLeaseService(ports())
    await expect(restarted.recover(scope, rent(), request(1))).resolves.toEqual({ kind: 'submitted', evidenceId: nameOf(1) })
    expect(provider.pods.size).toBe(0)
    await expect(restarted.reconcile(scope, rent(), nameOf(1))).resolves.toBe('failed')
    expect(provider.creates).toHaveLength(1)
  })
  it('sem eco do prazo remoto: regrava e relê; se não confirmar, exclui o Pod', async () => {
    provider.mutate = p => ({ ...p, stopAt: null })
    await expect(run(rent(), 1)).resolves.toMatchObject({ kind: 'observed' })
    expect(provider.patches).toHaveLength(1)
    provider.patchMode = 'ignored'
    await expect(run(rent({ runId: 'run-b' }), 2)).resolves.toMatchObject({ kind: 'submitted' })
    expect(provider.pods.has('pod-2')).toBe(false)
    expect(registry.get(nameOf(2))?.state).toBe('terminated')
    await expect(service.reconcile(scope, rent({ runId: 'run-b' }), nameOf(2))).resolves.toBe('failed')
  })
  it('GPU, tarifa ou volume diferentes do aprovado excluem o Pod na hora', async () => {
    let n = 0
    for (const wrong of [{ cost: 1.2 }, { cost: null }, { gpu: { id: 'NVIDIA A40', count: 1 } }, { mounts: { network: [{ volumeId: 'v' }] } }]) {
      provider.mutate = p => ({ ...p, ...wrong })
      await expect(run(rent(), ++n)).resolves.toMatchObject({ kind: 'submitted' })
      expect(provider.pods.size).toBe(0)
      expect(attached.size).toBe(0)
    }
  })
  it('exclusão não confirmada nunca é dada como encerrada e bloqueia novo aluguel', async () => {
    provider.mutate = p => ({ ...p, cost: 1.2 }); provider.terminateMode = 'ignored'
    await expect(run(rent(), 1)).resolves.toMatchObject({ kind: 'submitted' })
    clock = Date.now()
    expect(registry.get(nameOf(1))?.state).toBe('termination_failed')
    await expect(service.preview(scope, rent({ runId: 'run-b' }))).rejects.toThrow('sem confirmação')
    provider.pods.clear()
    await expect(service.reconcile(scope, rent(), nameOf(1))).resolves.toBe('failed')
  })
  it('estende e encurta só dentro do limite aprovado, com releitura do provedor', async () => {
    await run(rent(), 1)
    const adjust = (totalMinutes: number): NeuralGpuAction => ({ kind: 'adjust_gpu_lease', leaseId: nameOf(1), totalMinutes })
    await expect(service.preview(scope, adjust(91))).rejects.toThrow('limite já aprovado')
    await expect(service.preview(scope, adjust(60))).rejects.toThrow('diferente')
    await expect(run(adjust(90), 2)).resolves.toMatchObject({ kind: 'observed' })
    const until = new Date(T0 + 90 * 60_000).toISOString()
    expect(provider.pods.get('pod-1')?.stopAt).toBe(until)
    expect(registry.get(nameOf(1))?.expiresAt).toBe(until)
    expect(ceilings.at(-1)).toBe(90)
    provider.patchMode = 'rejected'
    await expect(run(adjust(30), 3)).rejects.toBeInstanceOf(NeuralNoEffectError)
    provider.patchMode = 'lost'
    await expect(run(adjust(40), 4)).resolves.toMatchObject({ kind: 'observed' }) // read-back decides
    provider.patchMode = 'ignored'
    await expect(run(adjust(50), 5)).rejects.not.toBeInstanceOf(NeuralNoEffectError)
    await expect(service.recover(scope, adjust(50), request(5))).resolves.toBeNull()
    provider.pods.get('pod-1')!.stopAt = new Date(T0 + 50 * 60_000).toISOString()
    await expect(service.recover(scope, adjust(50), request(5))).resolves.toMatchObject({ kind: 'observed' })
    clock = T0 + 45 * 60_000
    await expect(service.preview(scope, adjust(44))).rejects.toThrow('já passou')
    job('running')
    await expect(service.preview(scope, adjust(48))).rejects.toThrow('LipSync em andamento')
    await expect(service.preview(scope, adjust(80))).resolves.toBeTruthy()
  })
  it('encerra só Pod exclusivo e ocioso; relê o estado final', async () => {
    await run(rent(), 1)
    const stop: NeuralGpuAction = { kind: 'terminate_gpu_lease', leaseId: nameOf(1) }
    const plan = await service.preview(scope, stop)
    // A job starts between preview and dispatch.
    job('running')
    await expect(service.dispatch(scope, stop, plan.fingerprint, request(2), ok)).rejects.toBeInstanceOf(NeuralNoEffectError)
    activeDb.prepare('DELETE FROM ai_studio_async_jobs').run()
    // A job starts during the last authorization check.
    let checks = 0
    await expect(service.dispatch(scope, stop, plan.fingerprint, request(3), async () => { if (++checks === 2) job('queued') })).rejects.toBeInstanceOf(NeuralNoEffectError)
    activeDb.prepare('DELETE FROM ai_studio_async_jobs').run()
    // Another production is bound to the same Pod.
    activeDb.prepare("INSERT INTO ai_studio_runpod_production_bindings(run_id,owner_user_id,project_id,pod_id,created_at,updated_at) VALUES ('run-x','owner-b','project-x','pod-1','x','x')").run()
    await expect(service.preview(scope, stop)).rejects.toThrow('outra produção')
    activeDb.prepare('DELETE FROM ai_studio_runpod_production_bindings').run()
    await expect(run(stop, 4, async () => { throw new Error('revogado') })).rejects.toBeInstanceOf(NeuralNoEffectError)
    account = 'conta-2'
    await expect(run(stop, 5)).rejects.toBeInstanceOf(NeuralNoEffectError)
    account = 'conta-1'
    provider.pods.get('pod-1')!.name = 'outro-pod'
    await expect(run(stop, 6)).rejects.toBeInstanceOf(NeuralNoEffectError)
    provider.pods.get('pod-1')!.name = nameOf(1)
    expect(provider.terminations).toHaveLength(0)
    await expect(run(stop, 7)).resolves.toEqual({ kind: 'observed', evidenceId: nameOf(1) })
    expect(provider.terminations).toEqual(['pod-1'])
    expect(registry.get(nameOf(1))?.state).toBe('terminated')
    expect(attached.size + supervised.size).toBe(0)
    await expect(service.recover(scope, stop, request(7))).resolves.toMatchObject({ kind: 'observed' })
    await expect(service.recover(scope, stop, request(8))).resolves.toBeNull()
  })
  it('encerramento sem confirmação fica pendente e só conclui com a leitura do provedor', async () => {
    await run(rent(), 1)
    const stop: NeuralGpuAction = { kind: 'terminate_gpu_lease', leaseId: nameOf(1) }
    provider.terminateMode = 'ignored'
    await expect(run(stop, 2)).resolves.toMatchObject({ kind: 'submitted' })
    await expect(service.reconcile(scope, stop, nameOf(1))).resolves.toBe('pending')
    clock = T0 + 11 * 60_000
    await expect(service.reconcile(scope, stop, nameOf(1))).resolves.toBe('unknown')
    provider.pods.clear()
    await expect(service.reconcile(scope, stop, nameOf(1))).resolves.toBe('completed')
    expect(provider.terminations).toHaveLength(1)
  })
  it('Pod manual, de outra produção ou ainda administrado pela fila não é encerrável', async () => {
    const stop = (leaseId: string): NeuralGpuAction => ({ kind: 'terminate_gpu_lease', leaseId })
    await expect(service.preview(scope, stop('meu-pod'))).rejects.toThrow('não pertence')
    const add = (podName: string, podId: string, runId: string, projectId: string, ownerUserId: string) => {
      registry.recordCreating({ podName, ownerUserId, projectId, runId, batchRequestId: null, maxLifetimeMinutes: 10 })
      registry.markRunning(podName, { podId })
    }
    add('atlas-pilot-temp-ltx23-x', 'px', 'run-x', 'project-x', 'owner-b')
    await expect(service.preview(scope, stop('atlas-pilot-temp-ltx23-x'))).rejects.toThrow('não pertence')
    add('atlas-pilot-temp-ltx23-b', 'pb', 'run-b', 'project-a', 'owner-a')
    supervised.add('pb')
    await expect(service.preview(scope, stop('atlas-pilot-temp-ltx23-b'))).rejects.toThrow('fila de LipSync')
    supervised.clear()
    await expect(service.preview(scope, stop('atlas-pilot-temp-ltx23-b'))).resolves.toBeTruthy()
  })
  it('no prazo aprovado o Pod é excluído sem depender da tela', async () => {
    vi.useFakeTimers({ now: T0 })
    try {
      await run(rent(), 1)
      clock = T0 + 61 * 60_000
      await vi.advanceTimersByTimeAsync(61 * 60_000)
      expect(provider.pods.size).toBe(0)
      expect(registry.get(nameOf(1))?.state).toBe('terminated')
    } finally { vi.useRealTimers() }
  })
  it('opções e situação são locais e só mostram o que é elegível', async () => {
    const spies = (['listPods', 'getPod', 'listGpuTypes'] as const).map(m => vi.spyOn(provider, m))
    expect((await service.options(scope)).map(o => o.action.kind)).toEqual(['rent_lipsync_gpu', 'rent_lipsync_gpu'])
    await service.status(scope)
    spies.forEach(s => expect(s).not.toHaveBeenCalled())
    await run(rent(), 1)
    const options = await service.options(scope)
    expect(options.map(o => o.action.kind)).toEqual(['adjust_gpu_lease', 'terminate_gpu_lease', 'rent_lipsync_gpu'])
    for (const o of options) expect(parseNeuralProductionAction(o.action)).toEqual(o.action)
    await expect(new GpuLeaseService(ports()).options(scope)).resolves.toHaveLength(2) // after restart: terminate + the other run
  })
  it('portas reais: a senha chega ao executor, sem URL pronta, e a liberação não chama o provedor', () => {
    type Internals = { activeManagedSessions: Map<string, { authToken: string; comfyUrl: string }>; podOwnerRunByPodId: Map<string, string> }
    const executor = defaultComfyLipsyncService as unknown as Internals
    defaultGpuLeasePorts.attach({ podId: 'pod-z', podName: nameOf(9), runId: 'run-a', gpuType: 'NVIDIA L40S', costPerHr: 0.8, password: 'segredo' })
    // An empty URL keeps the executor's own readiness and model checks; it only borrows the token.
    expect(executor.activeManagedSessions.get('pod-z')).toMatchObject({ authToken: 'Bearer segredo', comfyUrl: '' })
    expect(defaultComfyLipsyncService.collectBusyPodIds('run-b')).toContain('pod-z')
    expect(defaultComfyLipsyncService.collectBusyPodIds('run-a')).not.toContain('pod-z')
    defaultGpuLeasePorts.detach('pod-z', 'run-a')
    expect(executor.activeManagedSessions.has('pod-z') || executor.podOwnerRunByPodId.has('pod-z')).toBe(false)
  })
  it('portas reais: o vigia pode parar o Pod, mas não renovar o prazo remoto', async () => {
    vi.useFakeTimers({ now: T0 })
    try {
      const calls = vi.spyOn(provider, 'setPodStopAt')
      const pod = await provider.createPod({ name: nameOf(9), gpu: { id: 'NVIDIA L40S' }, stopAt: new Date(T0 + 15 * 60_000).toISOString() })
      const stop = vi.spyOn(provider, 'stopPod').mockImplementation(async id => { provider.pods.get(id)!.status = 'EXITED'; return provider.pods.get(id)! })
      const supervision = defaultGpuLeasePorts.supervise({ podId: pod.id, podName: nameOf(9), costPerHr: 1, maxUsd: 2, maxMinutes: 60, client: provider })
      supervision.setMaxMinutes(15)
      await vi.advanceTimersByTimeAsync(14 * 60_000)
      expect(stop).not.toHaveBeenCalled()
      expect(defaultGpuLeasePorts.isSupervised(pod.id)).toBe(true)
      await vi.advanceTimersByTimeAsync(2 * 60_000)
      expect(stop).toHaveBeenCalledTimes(1)
      expect(calls).not.toHaveBeenCalled()
      expect(defaultGpuLeasePorts.isSupervised(pod.id)).toBe(false)
    } finally { vi.useRealTimers() }
  })
})
