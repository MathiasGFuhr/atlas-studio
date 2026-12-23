import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import type { NeuralProductionOption, NeuralProductionPlanView } from '../../../shared/neural/productionActions'
const mocks = vi.hoisted(() => ({ owner: vi.fn(), station: vi.fn(), session: vi.fn(), dir: '' }))
let activeDb: AppDatabase
vi.mock('electron', () => ({ app: { getPath: () => mocks.dir, isPackaged: false }, BrowserWindow: { fromWebContents: vi.fn() }, dialog: {}, ipcMain: { handle: vi.fn(), on: vi.fn() } }))
vi.mock('../../paths', async original => ({ ...await original<object>(), getUserDataPath: () => mocks.dir }))
vi.mock('../../db/database', () => ({ getDb: () => activeDb, requestDatabasePersistSoon: () => true, flushDatabasePersist: () => undefined }))
vi.mock('./NeuralIdentity', () => ({ resolveNeuralOwner: mocks.owner }))
vi.mock('../security/ownerStationGate', () => ({ ownerStationGate: { assertAllowed: mocks.station } }))
vi.mock('./NeuralActionRuntime', () => ({ assertNeuralActionSession: mocks.session }))

import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { aiStudioRepository as repo } from '../../repositories/aiStudioRepository'
import { setNeuralEnabled } from './NeuralAccessPolicy'
import { NeuralProductionJournal, hashProductionPlan, type ProductionPlan, type ProductionRecord } from './NeuralProductionJournal'
import { deriveMissionStages, planMission, type MissionFacts } from './NeuralMissionPlanner'
import { checkAllNeuralUnresolvedActions, endNeuralMission, getNeuralMission, listNeuralUnresolvedActions, startNeuralMission } from './NeuralMissionRuntime'
import { factualText, productionMemory, rememberRefusal, summarizeProductionMemory } from './NeuralProductionMemory'
import { balanceNeuralOptions, boundedSections, makeProductionInventory, productionProposalPrompt } from './NeuralProductionProposal'
import { queueFamily } from './families/queue'

const owner = 'owner-a', now = '2026-12-23T08:00:00.000Z', query = { expectedAccountId: owner, projectId: 'project-a' }
const zero = { required: 0, approved: 0, review: 0 }
const base: MissionFacts = { runId: 'run-1', paused: false, cancelled: false, concepts: 3, conceptApproved: true, bible: 'approved', referencesPlanned: true,
  references: { required: 2, approved: 2, review: 0 }, scenes: 3, frames: { required: 3, approved: 3, review: 0 }, broll: { required: 1, approved: 1, review: 0 },
  lipsync: { required: 2, approved: 0, review: 0 }, referencesRunning: false, framesRunning: false, lipsyncRunning: false, flowBlocked: null, gpuCapDefined: true,
  timelineClips: 0, exported: false, publication: 'none', uncertainCharges: 0 }
const opt = (action: any): NeuralProductionOption => ({ action, label: action.kind, detail: 'detalhe' })
const lipsync = opt({ kind: 'generate_lipsync', runId: 'run-1', sceneNumbers: [1, 2] })
const pending = (state: string, lane = 'generation') => [{ state, lane } as NeuralProductionPlanView]

describe('planejador de missão', () => {
  it('é determinístico e recomenda só opção disponível da mesma produção', () => {
    const plan = planMission(base, 'export', [lipsync], [], true)
    expect(plan).toEqual(planMission(base, 'export', [lipsync], [], true))
    expect(plan).toMatchObject({ status: 'actionable', next: { stage: 'lipsync', option: { action: lipsync.action } } })
    expect(planMission(base, 'export', [opt({ ...lipsync.action, runId: 'run-2' })], [], true)).toMatchObject({ status: 'manual', next: { option: null } })
  })
  it('para com resultado incerto, cobrança incerta ou histórico ilegível', () => {
    for (const plan of [planMission(base, 'export', [lipsync], pending('uncertain'), true), planMission(base, 'export', [lipsync], pending('started'), true),
      planMission({ ...base, uncertainCharges: 1 }, 'export', [lipsync], [], true), planMission(base, 'export', [lipsync], [], false)])
      expect(plan).toMatchObject({ status: 'stopped', next: { option: null } })
  })
  it('sem teto não sugere gasto; só a definição do teto, preenchida pelo dono', () => {
    const facts = { ...base, gpuCapDefined: false }
    expect(planMission(facts, 'export', [lipsync], [], true)).toMatchObject({ status: 'stopped', next: { option: null, stage: 'lipsync' } })
    const cap = opt({ kind: 'authorize_production_budget', runId: 'run-1', maxRunpodUsd: 1 })
    expect(planMission(facts, 'export', [lipsync, cap], [], true).next.option?.action.kind).toBe('authorize_production_budget')
  })
  it('não sugere outra ação na mesma fila de uma enviada', () => {
    expect(planMission(base, 'export', [lipsync], pending('submitted'), true)).toMatchObject({ status: 'waiting', next: { option: null } })
  })
  it('pausada recomenda retomar; cancelada para; conceito é decisão da pessoa', () => {
    const resume = opt({ kind: 'resume_production', runId: 'run-1' })
    expect(planMission({ ...base, paused: true }, 'export', [lipsync, resume], [], true).next.option?.action.kind).toBe('resume_production')
    expect(planMission({ ...base, paused: true }, 'export', [lipsync], [], true).status).toBe('stopped')
    expect(planMission({ ...base, cancelled: true }, 'export', [lipsync], [], true).status).toBe('stopped')
    const concept = planMission({ ...base, conceptApproved: false }, 'export', [opt({ kind: 'approve_creative_concept', runId: 'run-1', conceptId: 'c' })], [], true)
    expect(concept).toMatchObject({ status: 'manual', next: { stage: 'concept', option: null } })
  })
  it('conclui sem etapas inexistentes e não afirma publicação no YouTube', () => {
    const stages = deriveMissionStages({ ...base, references: zero, lipsync: zero, timelineClips: 3, exported: true, publication: 'published' }, 'publication')
    expect(stages.every(s => s.state === 'done')).toBe(true)
    expect(stages.at(-1)!.reason).toContain('não comprova')
  })
})

describe('memória factual e limites do prompt', () => {
  const record = (n: number, state: string, kind = 'pause_production') => ({ state, plan: { id: 'p' + n, createdAt: n, action: { kind }, preview: { title: 'Pausar produção' } } }) as unknown as ProductionRecord
  it('agrega por tipo com motivo, sem IDs nem caminhos', () => {
    const lines = summarizeProductionMemory([record(1, 'observed'), record(2, 'rejected'), record(3, 'proposed')], id => id === 'p2' ? 'teto ausente' : undefined)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('1 efeito comprovado'); expect(lines[0]).toContain('teto ausente'); expect(lines[0]).not.toContain('p2')
    const clean = factualText('Falha em C:\\Users\\Ana Lima\\x.mp4; job 3f2504e0-4f89-41d3-9a0c-0305e82c3301 de ana@x.com em https://h.io/a', 300)
    for (const secret of ['Ana', '3f2504e0', 'x.com', 'h.io']) expect(clean).not.toContain(secret)
  })
  it('reparte opções entre famílias e mantém a ordem', () => {
    const list = (n: number, k: string) => Array.from({ length: n }, (_, i) => opt({ kind: k, n: i }))
    const out = balanceNeuralOptions([list(40, 'a'), list(40, 'b'), list(3, 'c')])
    expect([out.length, ...['a', 'b', 'c'].map(k => out.filter(o => o.label === k).length)]).toEqual([60, 29, 28, 3])
  })
  it('seções e inventário continuam JSON válido dentro do limite', () => {
    const sections = Array.from({ length: 7 }, (_, i) => ({ name: 's' + i, label: 'S' + i, available: true, lines: Array.from({ length: 30 }, () => ({ label: 'l', value: '"x"'.repeat(60) })) }))
    const json = boundedSections(sections as never, 4000)
    expect(json.length).toBeLessThanOrEqual(4000); expect(JSON.parse(json)).toHaveLength(7); expect(json).toContain('lista reduzida')
    const many = makeProductionInventory(Array.from({ length: 60 }, (_, i) => ({ ...opt({ kind: 'generate_scene_frames', runId: 'secret-run', sceneNumber: i + 1 }), detail: 'd'.repeat(500) })))
    const prompt = productionProposalPrompt('continuar', many, sections as never, { memory: ['x'], mission: { text: 'Objetivo', next: many[4].option } })
    expect(prompt.length).toBeLessThan(32_000); expect(prompt).toContain('Opção correspondente: P05'); expect(prompt).not.toContain('secret-run')
  })
})

describe('missão persistida e recuperação', () => {
  let runId = ''
  const dirs: string[] = []
  afterAll(() => { for (const d of dirs) try { rmSync(d, { recursive: true, force: true }) } catch { /* the journal keeps its file open on Windows */ } })
  // The runtime opens one journal per process: every test shares this temporary folder.
  mocks.dir = mkdtempSync(path.join(tmpdir(), 'neural-mission-')); dirs.push(mocks.dir)
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    for (const id of ['project-a', 'project-b']) {
      activeDb.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run(id, id, null, now, now)
      const run = repo.createRun({ ownerUserId: owner, projectId: id })
      if (id === 'project-a') runId = run.id
    }
    setNeuralEnabled(owner, { expectedAccountId: owner, enabled: true })
    mocks.owner.mockReset().mockResolvedValue(owner); mocks.station.mockReset().mockResolvedValue(undefined); mocks.session.mockReset().mockResolvedValue('session-1')
  })
  it('cria, relê do banco, replaneja pelo estado observado e encerra', async () => {
    const view = await startNeuralMission({ ...query, target: 'export', note: 'clipe', runId: null })
    expect(view.plan).toMatchObject({ status: 'manual', next: { stage: 'concept', option: null } })
    expect(view.mission!.log).toEqual([])
    await expect(startNeuralMission({ ...query, target: 'export', note: '', runId: null })).rejects.toThrow('já tem uma missão')
    repo.updateRunStatus(runId, { status: 'paused' as never, productionState: 'paused' as never, lastCheckpointStep: 'paused_by_user' })
    const again = await getNeuralMission(query)
    expect(again.mission!.id).toBe(view.mission!.id)
    expect(again.mission!.log).toMatchObject([{ stage: 'concept', from: 'ready', to: 'blocked' }])
    expect((await getNeuralMission({ ...query, projectId: 'project-b' })).mission).toBeNull()
    await expect(endNeuralMission({ ...query, missionId: 'outra' })).rejects.toThrow()
    expect((await endNeuralMission({ ...query, missionId: view.mission!.id })).mission).toBeNull()
  })
  it('exige escolha entre produções e nega outra conta', async () => {
    repo.createRun({ ownerUserId: owner, projectId: 'project-a' })
    await expect(startNeuralMission({ ...query, target: 'export', note: '', runId: null })).rejects.toThrow('Escolha')
    mocks.owner.mockResolvedValue('owner-b')
    await expect(getNeuralMission(query)).rejects.toThrow()
    await expect(listNeuralUnresolvedActions({ expectedAccountId: owner })).rejects.toThrow()
  })
  it('lista pendentes de todos os projetos e verifica tudo sem reenviar', async () => {
    const journal = new NeuralProductionJournal(path.join(mocks.dir, 'atlas-neural-production-authorization.sqlite'))
    const { randomUUID } = await import('node:crypto')
    for (const [projectId, submitted] of [['project-a', true], ['project-b', false]] as const) {
      const createdAt = Date.now() - 60 * 60_000
      const draft: Omit<ProductionPlan, 'hash'> = { id: randomUUID(), scope: { ownerUserId: owner, projectId }, generation: 'session-0',
        action: { kind: 'pause_reference_batch', runId, batchId: 'batch-a' }, preview: { title: 'Pausar lote', detail: ['x'], fingerprint: 'a'.repeat(64) }, createdAt, expiresAt: createdAt + 300_000 }
      const plan = { ...draft, hash: hashProductionPlan(draft) }
      await journal.create({ plan, state: 'proposed' })
      await journal.transition(plan.scope, plan.id, 'proposed', { plan, state: 'started' })
      if (submitted) await journal.transition(plan.scope, plan.id, 'started', { plan, state: 'submitted', evidence: { kind: 'submitted', evidenceId: 'ev-1' } })
    }
    const dispatch = vi.spyOn(queueFamily, 'dispatch'), reconcile = vi.spyOn(queueFamily, 'reconcile').mockResolvedValue('completed')
    expect((await listNeuralUnresolvedActions({ expectedAccountId: owner })).items).toHaveLength(2)
    const first = checkAllNeuralUnresolvedActions({ expectedAccountId: owner })
    await expect(checkAllNeuralUnresolvedActions({ expectedAccountId: owner })).rejects.toThrow('em andamento')
    expect(await first).toMatchObject({ checked: 2, resolved: 1, notVerified: 0, items: [{ projectId: 'project-b', plan: { state: 'started' } }] })
    expect(reconcile).toHaveBeenCalledOnce(); expect(dispatch).not.toHaveBeenCalled()
    // Without the action session the check proves nothing and changes nothing.
    mocks.session.mockRejectedValue(Error('sessão'))
    expect(await checkAllNeuralUnresolvedActions({ expectedAccountId: owner })).toMatchObject({ checked: 1, resolved: 0, notVerified: 1 })
  })
  it('guarda o motivo de recusa por conta', () => {
    rememberRefusal(owner, 'p1', 'O teto não foi definido.')
    const rec = [{ state: 'rejected', plan: { id: 'p1', createdAt: 1, action: { kind: 'resume_production' }, preview: { title: 'Retomar' } } }] as unknown as ProductionRecord[]
    expect(productionMemory(owner, rec)[0]).toContain('O teto não foi definido.')
    expect(productionMemory('owner-b', rec)[0]).not.toContain('teto')
  })
})
