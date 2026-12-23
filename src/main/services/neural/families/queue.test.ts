import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../../db/database'
const mocks = vi.hoisted(() => ({ owner: vi.fn(), station: vi.fn(), broker: vi.fn(), live: {} as Record<string, any> }))
let activeDb: AppDatabase
vi.mock('../../../db/database', () => ({ getDb: () => activeDb, requestDatabasePersistSoon: () => true, flushDatabasePersist: () => undefined }))
vi.mock('../NeuralIdentity', () => ({ resolveNeuralOwner: mocks.owner }))
vi.mock('../../security/ownerStationGate', () => ({ ownerStationGate: { assertAllowed: mocks.station } }))
vi.mock('../../aiStudio/mcp/atlasCentralBroker', () => ({ getActiveElectronCentralBroker: mocks.broker }))
// The canonical orchestrator is replaced by a fake that only writes the same canonical rows.
vi.mock('../../../ipc/aiStudioHandlers', () => ({ getAiStudioOrchestrator: () => mocks.live }))

import { createIsolatedTestDb } from '../../aiStudio/aiStudioTestDb'
import { aiStudioRepository as repo } from '../../../repositories/aiStudioRepository'
import { setNeuralEnabled } from '../NeuralAccessPolicy'
import type { AiStudioProductionConfig } from '../../../../shared/aiStudio/types'
import type { ReferenceBatchRecord } from '../../../../shared/aiStudio/ipcTypes'
import type { NeuralQueueAction } from '../../../../shared/neural/actions/queue'
import { NeuralNoEffectError } from './types'
import { queueFamily } from './queue'

const owner = 'owner-a', scope = { ownerUserId: owner, projectId: 'project-a' }, now = '2026-12-23T08:00:00.000Z'
const ok = async () => undefined
let runId = '', dir = ''
const config = (cap: number | null, flow = 'free_only') => ({ flowModality: flow,
  ...(cap === null ? {} : { paidBudgetAuthorization: { authorized: true, approvedMaxRunpodUsd: cap } }) }) as unknown as AiStudioProductionConfig
function item(id: string, over: Record<string, unknown> = {}, cap: number | null = 2, run = runId) {
  const row = { id, queue_kind: 'comfy_lipsync', owner_user_id: owner, project_id: scope.projectId, run_id: run, priority: 100, status: 'paused',
    payload_json: JSON.stringify({ spec: { workflowPreset: 'ltx' }, scenes: [1, 2], ...(cap === null ? {} : { authorization: { maxRunpodBudgetUsd: cap } }) }), created_at: now, updated_at: now, ...over }
  activeDb.prepare(`INSERT INTO ai_studio_production_queues(${Object.keys(row).join(',')}) VALUES (${Object.keys(row).map(() => '?').join(',')})`).run(...Object.values(row) as any[])
}
const setItem = (id: string, status: string) => activeDb.prepare('UPDATE ai_studio_production_queues SET status=? WHERE id=?').run(status, id)
function batch(over: Partial<ReferenceBatchRecord> = {}) {
  return repo.saveReferenceBatch({ batchId: 'batch-a', ownerUserId: owner, projectId: scope.projectId, runId, approvalMode: 'manual_review', status: 'running', currentRefId: null,
    currentStageLabel: 'x', maxRetriesPerRef: 1, orderedRefIds: [], items: {}, totalTargets: 4, completedCount: 1, approvedCount: 1, rejectedCount: 0, pendingCount: 3,
    creditsUsedInBatch: 0, imagesGeneratedInBatch: 1, startedAt: now, elapsedMs: 0, lastResumedAt: null, pausedAt: null, finishedAt: null, errorMessage: null, updatedAt: now, ...over } as ReferenceBatchRecord)
}
const pause = () => repo.updateRunStatus(runId, { status: 'paused' as never, productionState: 'paused' as never, lastCheckpointStep: 'paused_by_user' })
async function dispatch(action: NeuralQueueAction, check = ok) {
  const preview = await queueFamily.preview(scope, action)
  return queueFamily.dispatch(scope, action, preview.fingerprint, 'neural-production-x', check)
}

describe('Neural — filas e produção', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    for (const id of ['project-a', 'project-b']) activeDb.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(id, id, null, now, now)
    dir = mkdtempSync(path.join(tmpdir(), 'neural-queue-'))
    runId = repo.createRun({ ownerUserId: owner, projectId: scope.projectId, autonomyLevel: 'guided' as never, workspaceFolderPath: dir, productionConfig: config(3) }).id
    // Proves ownership of the second project; its run must never be reachable from the first.
    repo.createRun({ ownerUserId: owner, projectId: 'project-b' })
    setNeuralEnabled(owner, { expectedAccountId: owner, enabled: true })
    mocks.owner.mockReset().mockResolvedValue(owner); mocks.station.mockReset().mockResolvedValue(undefined)
    mocks.broker.mockReset().mockReturnValue({ ownerKind: 'electron_main', url: 'ipc://atlas' })
    mocks.live = {
      pauseRun: vi.fn(async () => { pause() }),
      resumeRun: vi.fn(async () => { repo.updateRunStatus(runId, { status: 'draft', productionState: 'producing' as never, lastCheckpointStep: 'resumed' }) }),
      cancelPendingJobs: vi.fn(async () => { activeDb.prepare("UPDATE ai_studio_production_queues SET status='cancelled' WHERE run_id=?").run(runId) }),
      pauseReferenceBatch: vi.fn(() => batch({ status: 'paused', pauseReason: 'user' })),
      resumeReferenceBatch: vi.fn(async () => batch({ status: 'running', lastResumedAt: '2026-12-23T09:00:00.000Z' })),
      cancelReferenceBatch: vi.fn(() => batch({ status: 'cancelled' })),
      setComfyQueuePriority: vi.fn((id: string, p: number) => activeDb.prepare('UPDATE ai_studio_production_queues SET priority=? WHERE id=?').run(p, id)),
      cancelComfyQueueItem: vi.fn((id: string) => setItem(id, 'cancelled')),
      reconcileExternalJob: vi.fn(async (_r: string, _o: string, i: any) => repo.reconcileCostLedgerEntry(i)),
    }
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('pausa a produção pela instância viva e comprova relendo o estado', async () => {
    expect(await dispatch({ kind: 'pause_production', runId })).toMatchObject({ kind: 'observed' })
    expect(mocks.live.pauseRun).toHaveBeenCalledExactlyOnceWith(runId, owner)
    await expect(queueFamily.preview(scope, { kind: 'pause_production', runId })).rejects.toThrow('já está pausada')
  })
  it('nega outro projeto, outra conta e ausência do processo principal', async () => {
    const action = { kind: 'pause_production', runId } as const
    await expect(queueFamily.preview({ ...scope, projectId: 'project-b' }, action)).rejects.toThrow()
    await expect(queueFamily.preview({ ...scope, ownerUserId: 'owner-b' }, action)).rejects.toThrow()
    mocks.broker.mockReturnValue(null)
    await expect(queueFamily.preview(scope, action)).rejects.toThrow()
    expect(mocks.live.pauseRun).not.toHaveBeenCalled()
  })
  it('autorização revogada ou estado alterado antes do envio é recusa comprovada', async () => {
    item('item-1', { status: 'queued' })
    const action = { kind: 'cancel_pending_jobs', runId } as const
    await expect(dispatch(action, async () => { throw Error('revogada') })).rejects.toBeInstanceOf(NeuralNoEffectError)
    const { fingerprint } = await queueFamily.preview(scope, action)
    await expect(queueFamily.dispatch(scope, action, fingerprint, 'r', async () => { setItem('item-1', 'completed') })).rejects.toBeInstanceOf(NeuralNoEffectError)
    expect(mocks.live.cancelPendingJobs).not.toHaveBeenCalled()
  })
  it('cancelamento avisa sobre cobrança do que já foi enviado', async () => {
    item('item-1', { status: 'queued' })
    expect((await queueFamily.preview(scope, { kind: 'cancel_pending_jobs', runId })).detail.join(' ')).toContain('pode terminar e ser cobrado')
    expect((await dispatch({ kind: 'cancel_pending_jobs', runId })).kind).toBe('observed')
  })
  it('exceção depois do início e efeito não comprovado ficam incertos, sem repetição', async () => {
    mocks.live.pauseRun.mockRejectedValueOnce(Error('caiu'))
    await expect(dispatch({ kind: 'pause_production', runId })).rejects.not.toBeInstanceOf(NeuralNoEffectError)
    mocks.live.pauseRun.mockResolvedValueOnce(undefined)
    await expect(dispatch({ kind: 'pause_production', runId })).rejects.not.toBeInstanceOf(NeuralNoEffectError)
    expect(await queueFamily.recover!(scope, { kind: 'pause_production', runId }, 'neural-production-x')).toBeNull()
    expect(mocks.live.pauseRun).toHaveBeenCalledTimes(2)
  })

  it('retoma mostrando lotes, teto e modo; e só com teto aplicável', async () => {
    pause(); item('item-1'); batch({ status: 'paused' })
    const action = { kind: 'resume_production', runId } as const
    const text = (await queueFamily.preview(scope, action)).detail.join('\n')
    expect(text).toContain('2 cena(s)'); expect(text).toContain('US$ 3.00'); expect(text).toContain('0 crédito'); expect(text).toContain('Modo guiado')
    expect((await dispatch(action)).kind).toBe('observed')
  })
  it('avisa sobre avanço autônomo', async () => {
    repo.updateRunStatus(runId, { autonomyLevel: 'autonomous_bounded' }); pause()
    expect((await queueFamily.preview(scope, { kind: 'resume_production', runId })).detail.join(' ')).toContain('pode seguir sozinho')
  })
  it('recusa retomada sem teto, com teto de lote ausente ou maior, Flow pago e fila de outra produção', async () => {
    const action = { kind: 'resume_production', runId } as const
    pause(); item('item-1')
    repo.updateRunStatus(runId, { productionConfig: config(null) })
    await expect(queueFamily.preview(scope, action)).rejects.toThrow('sem teto')
    repo.updateRunStatus(runId, { productionConfig: config(1) })
    await expect(queueFamily.preview(scope, action)).rejects.toThrow('teto')
    repo.updateRunStatus(runId, { productionConfig: config(3) })
    item('item-2', {}, null)
    await expect(queueFamily.preview(scope, action)).rejects.toThrow('teto próprio')
    setItem('item-2', 'cancelled')
    item('other', { status: 'queued', project_id: 'project-b' }, 1, 'run-other')
    await expect(queueFamily.preview(scope, action)).rejects.toThrow('outra produção')
    setItem('other', 'cancelled')
    batch({ status: 'paused' }); repo.updateRunStatus(runId, { productionConfig: config(3, 'any') })
    await expect(queueFamily.preview(scope, action)).rejects.toThrow('gratuitas')
    expect(mocks.live.resumeRun).not.toHaveBeenCalled()
  })

  it('pausa de lote com envio em andamento fica enviada e é conciliada pelo estado do lote', async () => {
    batch()
    const action = { kind: 'pause_reference_batch', runId, batchId: 'batch-a' } as const
    mocks.live.pauseReferenceBatch.mockImplementationOnce(() => batch({ status: 'running', pauseReason: 'user' }))
    const evidence = await dispatch(action)
    expect(evidence.kind).toBe('submitted')
    expect(await queueFamily.reconcile(scope, action, evidence.evidenceId)).toBe('pending')
    batch({ status: 'paused', pauseReason: 'user' })
    expect(await queueFamily.reconcile(scope, action, evidence.evidenceId)).toBe('completed')
    batch({ status: 'completed' })
    expect(await queueFamily.reconcile(scope, action, evidence.evidenceId)).toBe('failed')
    expect(await queueFamily.reconcile(scope, action, 'outra')).toBe('unknown')
    expect(mocks.live.pauseReferenceBatch).toHaveBeenCalledOnce()
  })
  it('retomada de lote que falha antes de iniciar é recusa; depois de iniciar é incerta', async () => {
    batch({ status: 'paused' })
    const action = { kind: 'resume_reference_batch', runId, batchId: 'batch-a' } as const
    mocks.live.resumeReferenceBatch.mockRejectedValueOnce(Error('sem conta'))
    await expect(dispatch(action)).rejects.toBeInstanceOf(NeuralNoEffectError)
    mocks.live.resumeReferenceBatch.mockImplementationOnce(async () => { batch({ status: 'running', lastResumedAt: '2026-12-23T10:00:00.000Z' }); throw Error('caiu') })
    await expect(dispatch(action)).rejects.not.toBeInstanceOf(NeuralNoEffectError)
  })
  it('retoma e cancela o lote atual; lote antigo é negado', async () => {
    batch({ status: 'paused' })
    expect((await dispatch({ kind: 'resume_reference_batch', runId, batchId: 'batch-a' })).kind).toBe('observed')
    expect((await dispatch({ kind: 'cancel_reference_batch', runId, batchId: 'batch-a' })).kind).toBe('observed')
    await expect(queueFamily.preview(scope, { kind: 'cancel_reference_batch', runId, batchId: 'batch-old' })).rejects.toThrow('atual')
  })

  it('prioridade e cancelamento só em item próprio que ainda aguarda', async () => {
    item('item-1', { status: 'queued' }); item('item-b', { status: 'queued', owner_user_id: 'owner-b' }); item('item-r', { status: 'running' })
    expect((await dispatch({ kind: 'set_comfy_queue_priority', runId, itemId: 'item-1', level: 'high' })).kind).toBe('observed')
    expect((await dispatch({ kind: 'cancel_comfy_queue_item', runId, itemId: 'item-1' })).kind).toBe('observed')
    for (const itemId of ['item-b', 'item-r']) await expect(queueFamily.preview(scope, { kind: 'cancel_comfy_queue_item', runId, itemId })).rejects.toThrow()
  })

  function uncertain(actual: boolean) {
    repo.reserveCostLedgerEntry({ ownerUserId: owner, projectId: scope.projectId, runId, requestId: 'req-1', toolName: 'flow_generate_image', sceneNumber: 1, isMock: false,
      reservedCredits: 0, reservedUsd: 0, initialStatus: 'uncertain_needs_reconciliation', providerJobId: 'provider-1',
      metadata: actual ? { creditAttribution: 'confirmed_provider', confirmedProviderCredits: 0 } : {} })
  }
  function media(content = 'imagem') {
    const file = path.join(dir, 'frame.png'); writeFileSync(file, content)
    repo.saveSceneAsset({ ownerUserId: owner, projectId: scope.projectId, runId, sceneNumber: 1, sceneId: 's1', assetRole: 'frame_image', localPath: file,
      sha256: createHash('sha256').update('imagem').digest('hex'), fileSize: 6, mimeType: 'image/png', provider: 'google_flow', externalJobId: 'provider-1' } as never)
  }
  const reconcile = { kind: 'reconcile_external_job', targetRequestId: 'req-1' } as const
  it('concilia só com job, custo e mídia íntegra comprovados', async () => {
    uncertain(true); media()
    expect((await dispatch({ ...reconcile, runId })).kind).toBe('observed')
    expect(mocks.live.reconcileExternalJob.mock.calls[0][2]).toMatchObject({ providerOutcome: 'completed_and_billed', actualCredits: 0, providerJobId: 'provider-1' })
  })
  it('recusa conciliação sem custo confirmado, sem mídia ou com arquivo alterado', async () => {
    uncertain(true)
    await expect(queueFamily.preview(scope, { ...reconcile, runId })).rejects.toThrow('mídia')
    media('trocada')
    await expect(queueFamily.preview(scope, { ...reconcile, runId })).rejects.toThrow('alterada')
    activeDb.prepare("UPDATE ai_studio_cost_ledger SET metadata_json='{}' WHERE request_id='req-1'").run()
    await expect(queueFamily.preview(scope, { ...reconcile, runId })).rejects.toThrow('cobrado')
    expect(mocks.live.reconcileExternalJob).not.toHaveBeenCalled()
  })
  it('opções e estado são curtos, elegíveis e sem identificadores', async () => {
    batch(); item('item-1', { status: 'queued' })
    const options = await queueFamily.options!(scope)
    expect(options.map(o => o.action.kind)).toEqual(['pause_production', 'cancel_pending_jobs', 'pause_reference_batch', 'cancel_reference_batch', 'set_comfy_queue_priority', 'cancel_comfy_queue_item'])
    const visible = JSON.stringify([options.map(o => [o.label, o.detail]), await queueFamily.status!(scope)])
    for (const secret of [runId, 'batch-a', 'item-1', dir]) expect(visible).not.toContain(secret)
  })
})
