import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../../db/database'

const mocks = vi.hoisted(() => ({ owner: vi.fn(), station: vi.fn(), accessor: vi.fn(), broker: vi.fn(), config: vi.fn() }))
let activeDb: AppDatabase
vi.mock('../../../db/database', () => ({ getDb: () => activeDb, requestDatabasePersistSoon: () => true, flushDatabasePersist: () => undefined }))
vi.mock('../NeuralIdentity', () => ({ resolveNeuralOwner: mocks.owner }))
vi.mock('../../security/ownerStationGate', () => ({ ownerStationGate: { assertAllowed: mocks.station } }))
vi.mock('../../../ipc/aiStudioHandlers', () => ({ getAiStudioOrchestrator: mocks.accessor }))
vi.mock('../../aiStudio/mcp/atlasCentralBroker', () => ({ getActiveElectronCentralBroker: mocks.broker }))
vi.mock('../../comfy/comfyStore', () => ({ sqliteComfyStore: { getConfig: mocks.config } }))

import { aiStudioRepository } from '../../../repositories/aiStudioRepository'
import { createIsolatedTestDb, makeTinyPng } from '../../aiStudio/aiStudioTestDb'
import { defaultAiStudioAsyncJobManager } from '../../aiStudio/AiStudioAsyncJobManager'
import { persistentProductionQueueStore } from '../../aiStudio/PersistentProductionQueueStore'
import { setNeuralEnabled } from '../NeuralAccessPolicy'
import { NEURAL_MEDIA_SPECS, type NeuralMediaAction } from '../../../../shared/neural/actions/media'
import { defaultRunpodPilotWatchdog } from '../../aiStudio/RunpodPilotWatchdog'
import { GpuLeaseService } from './gpuLeaseService'
import { mediaFamily } from './media'
import { NeuralNoEffectError } from './types'

const owner = 'owner-a'
const scope = { ownerUserId: owner, projectId: 'project-a' }
const requestId = 'neural-production-11111111-1111-4111-8111-111111111111'
const now = '2026-12-23T08:00:00.000Z'
const current = async () => undefined
let dir = ''
let runId = ''
let batchStatus = 'running'
let batchError: string | null = null
let clientRequestId: string | undefined
const free = { maxCreditsPerJob: 0, maxCreditsTotal: 0 }

/** Fake of the shared orchestrator: writes the same canonical records, reaches no provider. */
const fake = {
  getFlowAccountCapabilities: vi.fn(), enqueueGeneration: vi.fn(), startSceneFrameBatch: vi.fn(), startReferenceBatch: vi.fn(),
  authorizeProductionBudget: vi.fn(), preparePerformanceBatchPlan: vi.fn(), enqueueLipsyncBatch: vi.fn(),
}
const account = (pricingStatus: string) => ({
  connected: true, authenticated: true, discoveredLive: true,
  imageModels: [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', pricingStatus }], videoModels: [{ id: 'Veo Livre', label: 'Veo Livre', pricingStatus }],
})
const frameBatch = (id: string, items: Record<string, unknown>) => activeDb.prepare(`INSERT OR REPLACE INTO ai_studio_scene_frame_batches
  (batch_id,owner_user_id,project_id,run_id,status,payload_json,started_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`).run(id, owner, scope.projectId, runId, batchStatus,
  JSON.stringify({ batchId: id, clientRequestId, errorMessage: batchError, ownerUserId: owner, projectId: scope.projectId, runId, status: batchStatus, items, orderedSceneNumbers: [1, 2, 3] }), now, new Date().toISOString())
const scene = (sceneNumber: number, sceneKind: 'vocal_lipsync' | 'broll') => ({
  sceneNumber, sceneKind, intervalClass: 'x', requiresLipSync: sceneKind !== 'broll', editStartSec: sceneNumber, editEndSec: sceneNumber + 4,
  genStartSec: sceneNumber, genEndSec: sceneNumber + 4, syncOffsetSec: 0, flowPrompt: 'Prompt do frame número ' + sceneNumber,
  veoPrompt: 'Prompt do vídeo ' + sceneNumber, ltxPrompt: 'Prompt ltx', attributes: { sceneId: 'S0' + sceneNumber, category: sceneKind === 'broll' ? 'NARRATIVE_BROLL' : 'VOCAL_PERFORMANCE' },
})
function asset(sceneNumber: number, assetRole: 'frame_image' | 'lipsync_video' | 'broll_video', approvalStatus: 'approved' | 'pending' = 'approved') {
  const localPath = path.join(dir, `${assetRole}-${sceneNumber}.png`)
  fs.writeFileSync(localPath, makeTinyPng())
  aiStudioRepository.saveSceneAsset({ ownerUserId: owner, projectId: scope.projectId, runId, sceneNumber, sceneId: 'S0' + sceneNumber, assetRole, localPath,
    sha256: 'a'.repeat(64), fileSize: fs.statSync(localPath).size, mimeType: 'image/png', provider: 'teste', approvalStatus, lockedByHuman: approvalStatus === 'approved' })
}
const setConfig = (patch: Record<string, unknown>) => {
  const run = aiStudioRepository.getRun(runId)!
  aiStudioRepository.updateRunStatus(runId, { productionConfig: { ...run.productionConfig, ...patch } as never })
}
const setCap = (approvedMaxRunpodUsd: number) => setConfig({ paidBudgetAuthorization: { authorized: true, approvedMaxRunpodUsd, approvedMaxFlowCredits: null } })
async function run(action: NeuralMediaAction, assertCurrent: () => Promise<void> = current) {
  const { fingerprint } = await mediaFamily.preview(scope, action)
  return mediaFamily.dispatch(scope, action, fingerprint, requestId, assertCurrent)
}
const starts = () => [fake.enqueueGeneration, fake.startSceneFrameBatch, fake.startReferenceBatch, fake.authorizeProductionBudget, fake.enqueueLipsyncBatch]
  .reduce((n, f) => n + f.mock.calls.length, 0)

beforeEach(async () => {
  vi.stubEnv('ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS', '')
  vi.stubEnv('ATLAS_AI_STUDIO_MOCK_EXTERNAL', '')
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'neural-media-'))
  activeDb = await createIsolatedTestDb()
  for (const id of [scope.projectId, 'project-b']) activeDb.prepare('INSERT INTO projects(id,name,folder_path,created_at,updated_at) VALUES (?,?,?,?,?)').run(id, id, dir, now, now)
  setNeuralEnabled(owner, { expectedAccountId: owner, enabled: true })
  mocks.owner.mockReset().mockResolvedValue(owner)
  mocks.station.mockReset().mockResolvedValue(undefined)
  mocks.accessor.mockReset().mockReturnValue(fake)
  mocks.broker.mockReset().mockReturnValue({ ownerKind: 'electron_main', url: 'ipc:atlas' })
  mocks.config.mockReset().mockReturnValue({ runpodMaxUsdPerHour: 1, aiStudioComfyMode: 'runpod_auto', aiStudioComfyUrl: '', runpodUseNetworkVolume: false })
  batchStatus = 'running'
  batchError = null
  clientRequestId = undefined
  runId = aiStudioRepository.createRun({ ownerUserId: owner, projectId: scope.projectId, brollModel: 'Veo Livre', imageModel: 'Nano Banana Pro',
    productionConfig: { flowModality: 'free_only' } as never }).id
  aiStudioRepository.updateRunStatus(runId, { status: 'producing' })
  aiStudioRepository.saveStoryboardScenes({ ownerUserId: owner, runId, projectId: scope.projectId, scenes: [scene(1, 'vocal_lipsync'), scene(2, 'broll'), scene(3, 'vocal_lipsync')] })
  Object.values(fake).forEach(f => f.mockReset())
  fake.getFlowAccountCapabilities.mockResolvedValue(account('confirmed_free'))
  fake.startSceneFrameBatch.mockImplementation(async (_r: string, _o: string, input: { clientRequestId?: string }) => { clientRequestId = input.clientRequestId; frameBatch('framebatch_1', { 1: { status: 'pending' } }) })
  fake.enqueueGeneration.mockImplementation(async (id: string, _o: string, input: { kind: string; sceneNumber: number; requestId: string }) => {
    activeDb.prepare(`INSERT INTO ai_studio_async_jobs(job_id,request_id,owner_user_id,project_id,run_id,tool_name,scene_number,status,created_at,updated_at)
      VALUES ('ajob_1',?,?,?,?,?,?,'running',?,?)`).run(input.requestId, owner, scope.projectId, id, input.kind === 'broll_video' ? 'flow_generate_broll' : 'flow_generate_image', input.sceneNumber, now, now)
    return { queuedTaskId: 'ajob_1', requestId: input.requestId, queue: 'flow_image' }
  })
  fake.authorizeProductionBudget.mockImplementation(async (id: string, _o: string, input: { approvedMaxRunpodUsd: number; note: string }) => {
    setConfig({ paidBudgetAuthorization: { authorized: true, ...input } })
    aiStudioRepository.recordDecisionEvent({ ownerUserId: owner, projectId: scope.projectId, runId: id, targetKind: 'approval', targetId: id, decision: 'approved', reason: input.note, diff: { approvedMaxRunpodUsd: input.approvedMaxRunpodUsd } })
  })
  fake.preparePerformanceBatchPlan.mockResolvedValue({ ready: [{ sceneNumber: 1 }, { sceneNumber: 3 }], estimate: { gpu: { selected: { gpuId: 'GPU X', costPerHr: 0.8 } } } })
  fake.enqueueLipsyncBatch.mockImplementation(async (id: string, _o: string, input: { authorizationId: string }) => {
    const item = persistentProductionQueueStore.enqueueItem({ id: 'fila_1', queueKind: 'comfy_lipsync', ownerUserId: owner, projectId: scope.projectId, runId: id,
      payload: { authorization: { authorizationId: input.authorizationId } } })
    return { queuedTaskId: item.id }
  })
})
afterEach(() => { vi.unstubAllEnvs(); fs.rmSync(dir, { recursive: true, force: true }) })

describe('contratos de geração em lote', () => {
  it('parsers recusam extras, teto inválido e cenas repetidas ou vazias', () => {
    const parse = (x: Record<string, unknown>) => NEURAL_MEDIA_SPECS.find(s => s.kind === x.kind)!.parse(x)
    expect(parse({ kind: 'generate_lipsync', runId: 'r', sceneNumbers: [3, 1] })).toEqual({ kind: 'generate_lipsync', runId: 'r', sceneNumbers: [1, 3] })
    for (const sceneNumbers of [[], [1, 1], [0], [1.5], Array.from({ length: 25 }, (_, i) => i + 1)]) expect(parse({ kind: 'generate_lipsync', runId: 'r', sceneNumbers })).toBeNull()
    for (const maxRunpodUsd of [0, -1, 1.234, NaN, 201, null]) expect(parse({ kind: 'authorize_production_budget', runId: 'r', maxRunpodUsd })).toBeNull()
    expect(parse({ kind: 'generate_broll', runId: 'r', sceneNumber: null, ...free, model: 'x' })).toBeNull()
    expect(parse({ kind: 'generate_broll', runId: 'r', ...free })).toBeNull()
    for (const caps of [{ maxCreditsPerJob: 1.5 }, { maxCreditsPerJob: -1 }, { maxCreditsTotal: 20001 }, { maxCreditsTotal: '5' }]) expect(parse({ kind: 'generate_broll', runId: 'r', sceneNumber: null, ...free, ...caps })).toBeNull()
  })
})

describe('Flow gratuito', () => {
  const batch = (): NeuralMediaAction => ({ kind: 'generate_scene_frames', runId, sceneNumber: null })
  it('usa o orquestrador compartilhado do aplicativo, sem outra instância', async () => {
    await mediaFamily.preview(scope, batch())
    expect(mocks.accessor).not.toHaveBeenCalled()
    await run(batch())
    expect(mocks.accessor).toHaveBeenCalled()
    expect(fake.startSceneFrameBatch).toHaveBeenCalledTimes(1)
    for (const file of ['media.ts', 'mediaScope.ts', 'mediaFlow.ts', 'mediaGpu.ts']) {
      expect(fs.readFileSync(path.join(__dirname, file), 'utf8')).not.toMatch(/defaultAiStudioOrchestrator|new AiStudioProductionOrchestrator/)
    }
  })
  it('lote de frames: guiado, sem vídeos, com recibo recuperável e sem reenvio', async () => {
    expect(await run(batch())).toEqual({ kind: 'submitted', evidenceId: 'framebatch_1' })
    expect(fake.startSceneFrameBatch).toHaveBeenCalledWith(runId, owner, expect.objectContaining({ approvalMode: 'guided', scope: 'all_scenes', autoChainBrollVideos: false, autonomousAdvancerOwned: false }))
    expect(await mediaFamily.recover!(scope, batch(), requestId)).toEqual({ kind: 'submitted', evidenceId: 'framebatch_1' })
    expect(await mediaFamily.recover!(scope, batch(), requestId.replace(/1$/, '2'))).toBeNull()
    expect(starts()).toBe(1)
  })
  it('reconciliação distingue andamento, revisão humana, falha e outro projeto', async () => {
    const read = () => mediaFamily.reconcile(scope, batch(), 'framebatch_1')
    frameBatch('framebatch_1', { 1: { status: 'generating' } }); expect(await read()).toBe('pending')
    batchStatus = 'waiting_human_approval'
    frameBatch('framebatch_1', { 1: { status: 'waiting_human_approval' } }); expect(await read()).toBe('completed')
    frameBatch('framebatch_1', { 1: { status: 'approved' }, 2: { status: 'failed' } }); expect(await read()).toBe('failed')
    expect(await mediaFamily.reconcile(scope, batch(), 'inexistente')).toBe('unknown')
  })
  it('B-roll em lote só conclui com todos os vídeos prontos', async () => {
    const action: NeuralMediaAction = { kind: 'generate_broll', runId, sceneNumber: null, ...free }
    batchStatus = 'completed'
    frameBatch('framebatch_1', { 2: { status: 'approved', videoStatus: 'ready_to_generate' } })
    expect(await mediaFamily.reconcile(scope, action, 'framebatch_1')).toBe('unknown')
    frameBatch('framebatch_1', { 2: { status: 'approved', videoStatus: 'completed' } })
    expect(await mediaFamily.reconcile(scope, action, 'framebatch_1')).toBe('completed')
  })
  it('B-roll de uma cena exige frame aprovado e nunca autoriza upscale pago', async () => {
    const action: NeuralMediaAction = { kind: 'generate_broll', runId, sceneNumber: 2, ...free }
    await expect(mediaFamily.preview(scope, action)).rejects.toThrow()
    asset(2, 'frame_image')
    expect(await run(action)).toEqual({ kind: 'submitted', evidenceId: 'ajob_1' })
    expect(fake.enqueueGeneration).toHaveBeenCalledWith(runId, owner, expect.objectContaining({ kind: 'broll_video', sceneNumber: 2, downloadQuality: 'original', authorizePaidUpscale: false }))
    expect(await mediaFamily.reconcile(scope, action, 'ajob_1')).toBe('pending')
    activeDb.prepare("UPDATE ai_studio_async_jobs SET status='completed'").run()
    expect(await mediaFamily.reconcile(scope, action, 'ajob_1')).toBe('unknown')
    expect(defaultAiStudioAsyncJobManager.getJob('ajob_1')?.status).toBe('completed')
  })
  it('recusa modalidade paga, preço não confirmado e geração associada a outra', async () => {
    fake.getFlowAccountCapabilities.mockResolvedValue(account('unknown'))
    await expect(run(batch())).rejects.toBeInstanceOf(NeuralNoEffectError)
    expect(starts()).toBe(0)
    fake.getFlowAccountCapabilities.mockResolvedValue(account('confirmed_free'))
    fake.enqueueGeneration.mockResolvedValue({ queuedTaskId: 'x', requestId: 'x', attachedToExisting: true })
    await expect(run({ kind: 'generate_scene_frames', runId, sceneNumber: 1 })).rejects.toBeInstanceOf(NeuralNoEffectError)
    setConfig({ flowModality: 'allow_paid' })
    await expect(mediaFamily.preview(scope, batch())).rejects.toThrow('modalidade gratuita')
  })
  it('recusa outra conta, outro projeto, estação bloqueada, produção autônoma e pausada', async () => {
    await expect(mediaFamily.preview({ ...scope, projectId: 'project-b' }, batch())).rejects.toThrow()
    mocks.owner.mockResolvedValue('owner-b'); await expect(mediaFamily.preview(scope, batch())).rejects.toThrow()
    mocks.owner.mockResolvedValue(owner)
    mocks.station.mockRejectedValue(new Error('x')); await expect(mediaFamily.preview(scope, batch())).rejects.toThrow()
    mocks.station.mockResolvedValue(undefined)
    aiStudioRepository.updateRunStatus(runId, { lastCheckpointStep: 'paused_by_user' }); await expect(mediaFamily.preview(scope, batch())).rejects.toThrow('pausada')
    aiStudioRepository.updateRunStatus(runId, { lastCheckpointStep: 'x', autonomyLevel: 'autonomous_bounded' }); await expect(mediaFamily.preview(scope, batch())).rejects.toThrow('Autônomo')
  })
  it('estado alterado, aprovação revogada ou lote em pausa impedem o início', async () => {
    const { fingerprint } = await mediaFamily.preview(scope, batch())
    await expect(run(batch(), async () => { throw new Error('revogada') })).rejects.toThrow('revogada')
    asset(1, 'frame_image')
    await expect(mediaFamily.dispatch(scope, batch(), fingerprint, requestId, current)).rejects.toBeInstanceOf(NeuralNoEffectError)
    batchStatus = 'paused'; frameBatch('framebatch_0', {})
    await expect(mediaFamily.preview(scope, batch())).rejects.toThrow('pausado')
    expect(starts()).toBe(0)
  })
  it('falha antes do registro é "sem efeito"; falha depois do registro mantém a evidência', async () => {
    fake.startSceneFrameBatch.mockRejectedValueOnce(new Error('recusado'))
    await expect(run(batch())).rejects.toBeInstanceOf(NeuralNoEffectError)
    fake.startSceneFrameBatch.mockImplementationOnce(async () => { clientRequestId = requestId; frameBatch('framebatch_1', {}); throw new Error('depois') })
    expect((await run(batch())).evidenceId).toBe('framebatch_1')
  })
})

describe('B-roll pago com teto de créditos', () => {
  const action = (maxCreditsPerJob = 10, maxCreditsTotal = 20, sceneNumber: number | null = null): NeuralMediaAction => ({ kind: 'generate_broll', runId, sceneNumber, maxCreditsPerJob, maxCreditsTotal })
  const priced = (credits: number | null, limit: number | null = null) => ({ ...account('confirmed_free'), limits: { maxCreditsPerJob: limit }, videoModels: [{ id: 'Veo Livre', label: 'Veo Livre', availableInAccount: true,
    durations: [4, 8], confirmedCredits: credits, creditsByVariant: {}, pricingStatus: credits === null ? 'unknown' : 'confirmed_paid' }] })
  const charge = (status: string, actual: number | null, attribution = 'confirmed_provider') => activeDb.prepare(`INSERT OR REPLACE INTO ai_studio_cost_ledger
    (id,owner_user_id,project_id,run_id,approval_id,request_id,tool_name,scene_number,status,is_mock,reserved_credits,reserved_usd,actual_credits,provider_job_id,metadata_json,created_at,updated_at)
    VALUES ('l1',?,?,?,'a',?,'flow_generate_broll',2,?,0,10,0,?,'job-1',?,?,?)`).run(owner, scope.projectId, runId, requestId, status, actual, JSON.stringify({ creditBudgetId: 'framebatch_1', creditAttribution: attribution }), now, now)
  beforeEach(() => { asset(2, 'frame_image'); setConfig({ flowModality: 'allow_paid' }); fake.getFlowAccountCapabilities.mockResolvedValue(priced(10)) })
  it('mostra modelo, preço, quantidade, tentativas e pior caso; envia os tetos e o ID', async () => {
    const text = (await mediaFamily.preview(scope, action())).detail.join('\n')
    for (const part of ['Modelo de vídeo: Veo Livre', 'até 10 crédito(s) por vídeo', 'Quantidade: 1', 'até 2', 'Pior caso: 20 créditos', '10 por vídeo e 20 no total']) expect(text).toContain(part)
    await run(action())
    expect(fake.startSceneFrameBatch).toHaveBeenCalledWith(runId, owner, expect.objectContaining({ scope: 'broll_only', clientRequestId: requestId, videoCreditBudget: { maxCreditsPerJob: 10, maxCreditsTotal: 20 } }))
    expect(await mediaFamily.recover!(scope, action(), requestId)).toEqual({ kind: 'submitted', evidenceId: 'framebatch_1' })
  })
  it('uma cena: uma tentativa e o mesmo ID no pedido', async () => {
    await run(action(10, 10, 2))
    expect(fake.enqueueGeneration).toHaveBeenCalledWith(runId, owner, expect.objectContaining({ requestId, videoCreditBudget: { maxCreditsPerJob: 10, maxCreditsTotal: 10 } }))
    expect(await mediaFamily.recover!(scope, action(10, 10, 2), requestId)).toEqual({ kind: 'submitted', evidenceId: 'ajob_1' })
    activeDb.prepare("UPDATE ai_studio_async_jobs SET status='completed'").run()
    charge('committed', 10, 'estimated_catalog'); expect(await mediaFamily.reconcile(scope, action(10, 10, 2), 'ajob_1')).toBe('unknown')
    charge('committed', 10); expect(await mediaFamily.reconcile(scope, action(10, 10, 2), 'ajob_1')).toBe('completed')
    activeDb.prepare("UPDATE ai_studio_async_jobs SET status='failed'").run()
    charge('released', 0); expect(await mediaFamily.reconcile(scope, action(10, 10, 2), 'ajob_1')).toBe('unknown')
  })
  it('recusa preço desconhecido, limites insuficientes, tetos incoerentes e mistura com o modo gratuito', async () => {
    for (const [caps, text] of [[action(9, 100), 'limite informado'], [action(10, 19), 'pior caso'], [action(0, 20), 'dois tetos'], [action(10, 0), 'dois tetos'], [action(0, 0), 'Informe o limite']] as const)
      await expect(mediaFamily.preview(scope, caps)).rejects.toThrow(text)
    fake.getFlowAccountCapabilities.mockResolvedValue(priced(null)); await expect(mediaFamily.preview(scope, action())).rejects.toThrow('não está confirmado')
    fake.getFlowAccountCapabilities.mockResolvedValue(priced(10, 5)); await expect(mediaFamily.preview(scope, action())).rejects.toThrow('FlowPilot')
    setConfig({ flowModality: 'free_only' }); await expect(mediaFamily.preview(scope, action())).rejects.toThrow('modalidade gratuita')
    expect(starts()).toBe(0)
  })
  it('preço alterado entre a revisão e o envio não envia nada', async () => {
    const { fingerprint } = await mediaFamily.preview(scope, action(20, 100))
    fake.getFlowAccountCapabilities.mockResolvedValue(priced(12))
    await expect(mediaFamily.dispatch(scope, action(20, 100), fingerprint, requestId, current)).rejects.toBeInstanceOf(NeuralNoEffectError)
    expect(starts()).toBe(0)
  })
  it('lote parado pelo teto ou com cobrança não confirmada fica para conferência', async () => {
    batchStatus = 'paused'; batchError = '[CREDIT_BUDGET_TOTAL] x'; frameBatch('framebatch_1', {})
    expect(await mediaFamily.reconcile(scope, action(), 'framebatch_1')).toBe('unknown')
    batchStatus = 'completed'; batchError = null; frameBatch('framebatch_1', { 2: { status: 'approved', videoStatus: 'completed' } })
    charge('committed', 12); expect(await mediaFamily.reconcile(scope, action(), 'framebatch_1')).toBe('unknown')
    charge('committed', 10); expect(await mediaFamily.reconcile(scope, action(), 'framebatch_1')).toBe('completed')
  })
  it('a opção aparece com tetos zerados, sem consultar a conta', async () => {
    const option = (await mediaFamily.options!(scope)).find(o => o.action.kind === 'generate_broll')
    expect(option?.action).toMatchObject(free)
    expect(mocks.accessor).not.toHaveBeenCalled()
  })
})

describe('lote de referências', () => {
  const action = (): NeuralMediaAction => ({ kind: 'generate_reference_batch', runId })
  const node = (status: string) => ({
    refId: 'ARCH', bracketTag: null, label: 'Igreja antiga', chainKind: 'architecture_chain', nodeKind: 'primary_architecture', entityKey: 'arch', upstreamRefIds: [],
    dependentRefIds: [], dependentSceneIds: [], status, visuallyApprovedByHuman: false, lockedByHuman: false, currentVersion: 0, currentLocalPath: null, currentSha256: null,
    externalJobId: null, versionHistory: [], sourceOrigins: [], plannedPrompt: 'Nave de pedra com luz lateral', plannedModel: 'Nano Banana Pro', aspectRatio: '16:9',
  })
  const graph = (status = 'planned') => aiStudioRepository.saveVisualDependencyGraph({ ownerUserId: owner, runId, projectId: scope.projectId,
    graph: { schemaVersion: '1.0.0', runId, projectId: scope.projectId, nodes: { ARCH: node(status) }, updatedAt: now } } as never)
  const batch = (status: string, item: string) => activeDb.prepare(`INSERT OR REPLACE INTO ai_studio_reference_batches
    (batch_id,owner_user_id,project_id,run_id,authorization_id,status,payload_json,started_at,updated_at) VALUES ('refbatch_1',?,?,?,'a',?,?,?,?)`).run(owner, scope.projectId, runId, status,
    JSON.stringify({ batchId: 'refbatch_1', ownerUserId: owner, projectId: scope.projectId, runId, status, clientRequestId, items: { ARCH: { status: item } }, orderedRefIds: ['ARCH'] }), now, now)
  it('mostra os alvos, inicia guiado, recupera e reconcilia', async () => {
    graph()
    fake.startReferenceBatch.mockImplementation(async (_r: string, _o: string, input: { clientRequestId?: string }) => { clientRequestId = input.clientRequestId; batch('running', 'pending') })
    expect((await mediaFamily.preview(scope, action())).detail.join('\n')).toContain('Igreja antiga')
    expect(await run(action())).toEqual({ kind: 'submitted', evidenceId: 'refbatch_1' })
    expect(fake.startReferenceBatch).toHaveBeenCalledWith(runId, owner, { approvalMode: 'guided', maxRetriesPerRef: 2, autonomousAdvancerOwned: false, clientRequestId: requestId })
    expect(await mediaFamily.recover!(scope, action(), requestId)).toEqual({ kind: 'submitted', evidenceId: 'refbatch_1' })
    batch('waiting_human_approval', 'waiting_dependencies'); expect(await mediaFamily.reconcile(scope, action(), 'refbatch_1')).toBe('pending')
    batch('waiting_human_approval', 'waiting_human_approval'); expect(await mediaFamily.reconcile(scope, action(), 'refbatch_1')).toBe('completed')
    batch('budget_exhausted', 'pending'); expect(await mediaFamily.reconcile(scope, action(), 'refbatch_1')).toBe('failed')
    expect(starts()).toBe(1)
  })
  it('sem árvore de referências não há o que gerar', async () => {
    await expect(mediaFamily.preview(scope, action())).rejects.toThrow('árvore')
  })
})

describe('teto RunPod', () => {
  const action = (maxRunpodUsd = 5): NeuralMediaAction => ({ kind: 'authorize_production_budget', runId, maxRunpodUsd })
  it('grava, relê e recupera pelo pedido, sem iniciar geração', async () => {
    expect(await run(action())).toEqual({ kind: 'observed', evidenceId: requestId })
    expect(await mediaFamily.recover!(scope, action(), requestId)).toEqual({ kind: 'observed', evidenceId: requestId })
    expect(await mediaFamily.recover!(scope, action(6), requestId)).toBeNull()
    setCap(9)
    expect(await mediaFamily.reconcile(scope, action(), requestId)).toBe('completed')
    expect(starts()).toBe(1)
  })
  it('não confirma o que a releitura não mostra', async () => {
    fake.authorizeProductionBudget.mockResolvedValue(undefined)
    const err = await run(action()).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(Error)
    expect(err).not.toBeInstanceOf(NeuralNoEffectError)
  })
  it('recusa teto abaixo do comprometido, GPU aberta, modo autônomo e aprovação revogada', async () => {
    await expect(run(action(), async () => { throw new Error('revogada') })).rejects.toThrow('revogada')
    const pod = activeDb.prepare(`INSERT INTO ai_studio_runpod_temp_pods(pod_name,run_id,state,created_at,last_activity_at,expires_at,estimated_usd) VALUES (?,?,?,?,?,?,?)`)
    pod.run('p1', runId, 'terminated', now, now, now, 7)
    await expect(mediaFamily.preview(scope, action())).rejects.toThrow('maior')
    pod.run('p0', runId, 'orphan_terminated', now, now, now, 0)
    await expect(mediaFamily.preview(scope, action(20))).resolves.toBeTruthy()
    pod.run('p2', runId, 'terminating', now, now, now, 0)
    await expect(mediaFamily.preview(scope, action(20))).rejects.toThrow('GPU aberta')
    aiStudioRepository.updateRunStatus(runId, { autonomyLevel: 'autonomous_bounded' })
    await expect(mediaFamily.preview(scope, action(20))).rejects.toThrow('Autônomo')
    expect(starts()).toBe(0)
  })
})

describe('LipSync', () => {
  const action = (sceneNumbers = [1]): NeuralMediaAction => ({ kind: 'generate_lipsync', runId, sceneNumbers })
  beforeEach(() => { asset(1, 'frame_image'); asset(3, 'frame_image') })
  it('exige teto aprovado suficiente', async () => {
    await expect(mediaFamily.preview(scope, action())).rejects.toThrow('teto')
    setCap(0.05)
    await expect(mediaFamily.preview(scope, action())).rejects.toThrow('não cabe')
  })
  it('envia só as cenas escolhidas, com custo estimado, e recupera pelo pedido', async () => {
    setCap(20)
    const result = await run(action([1, 3]))
    expect(fake.enqueueLipsyncBatch).toHaveBeenCalledWith(runId, owner, expect.objectContaining({ authorizationId: requestId, sceneNumbers: [1, 3],
      allowTemporaryPodCreation: true, confirmPaidGpuCost: true, terminateTemporaryPodOnFinish: true, estimatedCostUsd: expect.any(Number) }))
    expect(await mediaFamily.recover!(scope, action([1, 3]), requestId)).toEqual(result)
    expect(await mediaFamily.recover!(scope, action([1, 3]), 'outro')).toBeNull()
    expect(await mediaFamily.reconcile(scope, action([1, 3]), result.evidenceId)).toBe('pending')
    persistentProductionQueueStore.updateItem(result.evidenceId, { status: 'completed' })
    asset(1, 'lipsync_video', 'pending')
    expect(await mediaFamily.reconcile(scope, action([1, 3]), result.evidenceId)).toBe('unknown')
    asset(3, 'lipsync_video', 'pending')
    expect(await mediaFamily.reconcile(scope, action([1, 3]), result.evidenceId)).toBe('completed')
    expect(starts()).toBe(1)
  })
  it('sem cotação, acima da tarifa ou cena não pronta: nada é contratado', async () => {
    setCap(20)
    for (const gpu of [null, { selected: null }, { selected: { gpuId: 'x', costPerHr: 1.05 } }]) {
      fake.preparePerformanceBatchPlan.mockResolvedValueOnce({ ready: [{ sceneNumber: 1 }], estimate: { gpu } })
      await expect(run(action())).rejects.toBeInstanceOf(NeuralNoEffectError)
    }
    fake.preparePerformanceBatchPlan.mockResolvedValueOnce({ ready: [], estimate: { gpu: null } })
    await expect(run(action())).rejects.toBeInstanceOf(NeuralNoEffectError)
    expect(starts()).toBe(0)
  })
  it('teto alterado durante a preparação e aprovação revogada impedem o envio', async () => {
    setCap(20)
    fake.preparePerformanceBatchPlan.mockImplementationOnce(async () => { setCap(30); return { ready: [{ sceneNumber: 1 }], estimate: { gpu: { selected: { gpuId: 'x', costPerHr: 0.5 } } } } })
    await expect(run(action())).rejects.toBeInstanceOf(NeuralNoEffectError)
    await expect(run(action(), async () => { throw new Error('revogada') })).rejects.toThrow('revogada')
    expect(starts()).toBe(0)
  })
  it('recusa do teto no serviço é "sem efeito"; erro desconhecido continua incerto', async () => {
    setCap(20)
    fake.enqueueLipsyncBatch.mockRejectedValueOnce(new Error('BUDGET_LIMIT_REACHED: x'))
    await expect(run(action())).rejects.toBeInstanceOf(NeuralNoEffectError)
    fake.enqueueLipsyncBatch.mockRejectedValueOnce(new Error('conexão perdida'))
    await expect(run(action())).rejects.not.toBeInstanceOf(NeuralNoEffectError)
  })
  it('ComfyUI próprio não contrata GPU nem revela o link', async () => {
    mocks.config.mockReturnValue({ runpodMaxUsdPerHour: 1, aiStudioComfyMode: 'own_url', aiStudioComfyUrl: 'https://comfy-secreto.example' })
    fake.preparePerformanceBatchPlan.mockResolvedValue({ ready: [{ sceneNumber: 1 }], estimate: { gpu: null } })
    expect(JSON.stringify(await mediaFamily.preview(scope, action()))).not.toContain('comfy-secreto')
    await run(action())
    expect(fake.enqueueLipsyncBatch).toHaveBeenCalledWith(runId, owner, expect.objectContaining({ allowTemporaryPodCreation: false, confirmPaidGpuCost: false }))
  })
  it('GPU aberta de outra produção impede novo lote', async () => {
    setCap(20)
    activeDb.prepare(`INSERT INTO ai_studio_runpod_temp_pods(pod_name,run_id,state,created_at,last_activity_at,expires_at) VALUES ('p','outra','running',?,?,?)`).run(now, now, now)
    await expect(mediaFamily.preview(scope, action())).rejects.toThrow('GPU temporária em aberto')
  })
})

describe('LipSync na GPU alugada pelo Neural', () => {
  const action = (sceneNumbers = [1]): NeuralMediaAction => ({ kind: 'generate_lipsync', runId, sceneNumbers })
  const rentId = 'neural-production-22222222-2222-4222-8222-222222222222'
  const pods = new Map<string, Record<string, unknown>>()
  let supervised: string[] = []
  let stopAt = ''
  /** Real lease service with a simulated RunPod. */
  async function rent(minutes = 90) {
    const client = {
      listGpuTypes: async () => [{ id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 0.8, community: 0.5 }, availability: 'HIGH' }],
      listPods: async () => [...pods.values()], getPod: async (id: string) => ({ ...pods.get(id) }), setPodStopAt: async (id: string) => pods.get(id), stopPod: async (id: string) => pods.get(id), terminatePod: async (id: string) => pods.get(id),
      createPod: async (body: { name: string; stopAt: string; ports: unknown }) => {
        stopAt = body.stopAt
        const pod = { id: 'pod-1', name: body.name, status: 'RUNNING', cost: 0.8, gpu: { id: 'NVIDIA L40S', count: 1, memory: 48 }, stopAt: body.stopAt, ports: body.ports, cloud: 'SECURE' }
        pods.set('pod-1', pod); return pod
      },
    }
    const service = new GpuLeaseService({ now: Date.now, wait: async () => undefined, verifyDelayMs: 0, hasKey: () => true, open: () => ({ client: client as never, account: 'conta' }),
      limits: () => ({ usdPerHour: 1, pods: 3, aggregateUsdPerHour: 3, pendingUsdPerHour: [] }), assertWritable: () => undefined, flush: () => undefined, attach: () => undefined, detach: () => undefined,
      supervise: s => { supervised.push(s.podId); return { setMaxMinutes: () => undefined } }, isSupervised: id => supervised.includes(id), settle: () => undefined })
    const lease = { kind: 'rent_lipsync_gpu' as const, runId, gpuType: 'NVIDIA L40S' as const, minutes, maxMinutes: 120, maxUsdPerHour: 1, maxUsd: 3 }
    return service.dispatch(scope, lease, (await service.preview(scope, lease)).fingerprint, rentId, current)
  }
  beforeEach(() => {
    asset(1, 'frame_image'); asset(3, 'frame_image'); setCap(20); pods.clear(); supervised = []
    vi.spyOn(defaultRunpodPilotWatchdog, 'listLeases').mockImplementation(() => supervised.map(podId => ({ podId, stopVerified: false })) as never)
  })
  afterEach(() => { vi.restoreAllMocks(); vi.clearAllTimers() })
  it('aluguel seguido de LipSync na mesma produção: reaproveita, informa o prazo e conclui com a GPU aberta', async () => {
    const { evidenceId: pod } = await rent()
    const text = (await mediaFamily.preview(scope, action())).detail.join('\n')
    expect(text).toContain('Reaproveita a GPU já alugada')
    expect(text).toContain(new Date(stopAt).toLocaleString('pt-BR'))
    expect(text).toContain('pode contratar outra GPU')
    expect(text).toContain('não encerra a GPU alugada')
    expect(text).toContain('recortes de áudio')
    // 90 min at the approved US$ 1/h, counted once although the registry also accrues the same pod.
    expect(text).toContain('Já comprometido: US$ 1.50')
    expect(text).not.toContain(pod)
    const result = await run(action())
    expect(fake.enqueueLipsyncBatch).toHaveBeenCalledTimes(1)
    persistentProductionQueueStore.updateItem(result.evidenceId, { status: 'completed' }); asset(1, 'lipsync_video', 'pending')
    expect(await mediaFamily.reconcile(scope, action(), result.evidenceId)).toBe('completed')
    activeDb.prepare(`INSERT INTO ai_studio_runpod_temp_pods(pod_name,run_id,state,created_at,last_activity_at,expires_at) VALUES ('do-lote',?,'running',?,?,?)`).run(runId, now, now, now)
    expect(await mediaFamily.reconcile(scope, action(), result.evidenceId)).toBe('pending')
  })
  it('a prévia não muda com a passagem do tempo', async () => {
    await rent()
    const first = await mediaFamily.preview(scope, action())
    const later = Date.now() + 5 * 60_000
    vi.spyOn(Date, 'now').mockReturnValue(later)
    expect(await mediaFamily.preview(scope, action())).toEqual(first)
  })
  it('prazo restante insuficiente recusa e orienta estender', async () => {
    await rent()
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(stopAt) - 60_000)
    await expect(mediaFamily.preview(scope, action())).rejects.toThrow('Estenda o prazo')
  })
  it('só isenta a GPU ativa desta produção, projeto e conta, ainda vigiada nesta sessão', async () => {
    const { evidenceId: pod } = await rent()
    const refused = () => expect(mediaFamily.preview(scope, action())).rejects.toThrow('GPU temporária em aberto')
    for (const [column, value] of [['run_id', 'outra'], ['project_id', 'project-b'], ['owner_user_id', 'owner-b'], ['state', 'terminating']]) {
      const before = activeDb.prepare(`SELECT ${column} AS v FROM ai_studio_runpod_temp_pods WHERE pod_name = ?`).get(pod)!.v
      activeDb.prepare(`UPDATE ai_studio_runpod_temp_pods SET ${column} = ? WHERE pod_name = ?`).run(value, pod); await refused()
      activeDb.prepare(`UPDATE ai_studio_runpod_temp_pods SET ${column} = ? WHERE pod_name = ?`).run(before, pod)
    }
    await expect(mediaFamily.preview(scope, action())).resolves.toBeTruthy()
    supervised = []; await refused(); supervised = ['pod-1']
    const key = 'atlas_neural:v1:gpu_lease:' + pod
    const saved = String(activeDb.prepare('SELECT value FROM app_settings WHERE key = ?').get(key)!.value)
    activeDb.prepare('UPDATE app_settings SET value = ? WHERE key = ?').run(saved.replace('"active"', '"pending"'), key); await refused()
    activeDb.prepare('UPDATE app_settings SET value = ? WHERE key = ?').run(saved, key)
    activeDb.prepare(`INSERT INTO ai_studio_runpod_temp_pods(pod_name,run_id,state,created_at,last_activity_at,expires_at) VALUES ('p2',?,'running',?,?,?)`).run(runId, now, now, now)
    await refused()
  })
  it('o teto pode subir com a GPU alugada parada, mas não com o lote em andamento', async () => {
    await rent()
    const cap: NeuralMediaAction = { kind: 'authorize_production_budget', runId, maxRunpodUsd: 30 }
    await expect(mediaFamily.preview(scope, { ...cap, maxRunpodUsd: 1 })).rejects.toThrow('maior')
    await expect(mediaFamily.preview(scope, cap)).resolves.toBeTruthy()
    await run(action())
    await expect(mediaFamily.preview(scope, cap)).rejects.toThrow('O teto vem primeiro e o aluguel depois')
  })
})

describe('opções', () => {
  it('lista só o que é elegível, dentro dos limites, sem iniciar nada', async () => {
    asset(1, 'frame_image'); setCap(20)
    const options = await mediaFamily.options!(scope)
    expect(options.length).toBeLessThanOrEqual(12)
    expect(options.map(o => o.action.kind)).toEqual(expect.arrayContaining(['authorize_production_budget', 'generate_scene_frames', 'generate_lipsync']))
    expect(options.map(o => o.action.kind)).not.toContain('generate_reference_batch')
    for (const { action } of options) {
      const spec = NEURAL_MEDIA_SPECS.find(s => s.kind === action.kind)!
      expect(spec.parse(structuredClone(action) as never)).toEqual(action)
      const p = await mediaFamily.preview(scope, action as NeuralMediaAction)
      expect(await mediaFamily.preview(scope, action as NeuralMediaAction)).toEqual(p)
      expect(p.title.length).toBeLessThanOrEqual(160)
      expect(p.detail.length).toBeLessThanOrEqual(16)
      expect(p.detail.join('').length).toBeLessThanOrEqual(8500)
      expect(p.detail.every(l => l.length <= 4500)).toBe(true)
    }
    expect(mocks.accessor).not.toHaveBeenCalled()
    expect(starts()).toBe(0)
  })
})
