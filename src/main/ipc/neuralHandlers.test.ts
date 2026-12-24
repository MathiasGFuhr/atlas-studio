import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../db/database'
import { IPC } from '../../shared/types'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input?: unknown) => Promise<unknown>>(),
  getSession: vi.fn(),
}))
let activeDb: AppDatabase

vi.mock('electron', () => ({
  ipcMain: { handle: (name: string, handler: (event: unknown, input?: unknown) => Promise<unknown>) => {
    if (mocks.handlers.has(name)) throw new Error('duplicate channel')
    mocks.handlers.set(name, handler)
  } },
}))
vi.mock('../db/database', () => ({
  getDb: () => activeDb,
  requestDatabasePersistSoon: () => true,
  flushDatabasePersist: () => undefined,
}))
vi.mock('../services/supabase/atlasSupabase', () => ({
  getAtlasSupabase: () => ({ auth: { getSession: mocks.getSession } }),
}))

import { createIsolatedTestDb } from '../services/aiStudio/aiStudioTestDb'
import { registerNeuralHandlers } from './neuralHandlers'

function session(id: string | null) {
  mocks.getSession.mockResolvedValue({ data: { session: id ? { user: { id } } : null }, error: null })
}
const get = () => mocks.handlers.get(IPC.neural.getSnapshot)!({})
const set = (input: unknown) => mocks.handlers.get(IPC.neural.setEnabled)!({}, input)

describe('Atlas Neural IPC — identidade resolvida no main process', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    mocks.getSession.mockReset()
    session(null)
    registerNeuralHandlers()
  })

  it('registra os canais uma vez e não consulta conta legada se deslogado', async () => {
    registerNeuralHandlers()
    expect(mocks.handlers.size).toBe(54)
    expect(await get()).toEqual({ accountId: null, enabled: false, personalMemoryCounts: null })
    await expect(set({ expectedAccountId: 'owner-a', enabled: true })).rejects.toThrow()
  })

  it('não autoriza a ativação se a conta mudou ou se o renderer tenta fornecer proprietário', async () => {
    session('owner-b')
    await expect(set({ expectedAccountId: 'owner-a', enabled: true })).rejects.toThrow()
    await expect(set({ expectedAccountId: 'owner-b', enabled: true, ownerUserId: 'owner-a' })).rejects.toThrow()
    expect(await get()).toMatchObject({ accountId: 'owner-b', enabled: false })
  })

  it('ações Neural rejeitam payload livre, proprietário ou confirmação fabricada no IPC', async () => {
    session('owner-a')
    await set({ expectedAccountId: 'owner-a', enabled: true })
    const proposal = mocks.handlers.get(IPC.neural.proposeLockAction)!
    const generic = mocks.handlers.get(IPC.neural.proposeEditorAction)!
    const confirm = mocks.handlers.get(IPC.neural.confirmLockAction)!
    const revoke = mocks.handlers.get(IPC.neural.setActionAccess)!
    const req = { expectedAccountId: 'owner-a', projectId: 'p', editorProjectId: 'e' }
    const plan = { ...req, planId: 'd9428888-122b-4ef7-b16f-79c63e043bb6', planHash: 'a'.repeat(64) }
    await expect(proposal({}, { ...req, clipId: 'c', expectedVersion: 1, tool: 'delete_project' })).rejects.toThrow()
    await expect(proposal({}, { ...req, clipId: 'c', expectedVersion: -1 })).rejects.toThrow()
    await expect(generic({}, { ...req, expectedVersion: 1, action: { op: 'delete_clip', clipId: 'c' } })).rejects.toThrow()
    await expect(generic({}, { ...req, expectedVersion: 1, action: { op: 'set_clip_lock', clipId: 'c', locked: false } })).rejects.toThrow()
    await expect(generic({}, { ...req, expectedVersion: 1, action: { op: 'set_fades', clipId: 'c', fadeIn: 1, fadeOut: 0, rawTool: 'x' } })).rejects.toThrow()
    const pack = mocks.handlers.get(IPC.neural.proposeEditorPackage)!
    const undo = mocks.handlers.get(IPC.neural.undoEditorAction)!
    const fade = { op: 'set_fades', clipId: 'c', fadeIn: 1, fadeOut: 0 }
    await expect(pack({}, { ...req, expectedVersion: 1, actions: [] })).rejects.toThrow()
    await expect(pack({}, { ...req, expectedVersion: 1, actions: [fade, { op: 'delete_clip', clipId: 'c' }] })).rejects.toThrow()
    await expect(pack({}, { ...req, expectedVersion: 1, actions: Array(49).fill(fade) })).rejects.toThrow()
    await expect(undo({}, { ...req, planId: plan.planId, snapshotId: 'other' })).rejects.toThrow()
    await expect(confirm({}, { ...plan, confirmationId: 'forged' })).rejects.toThrow()
    await expect(confirm({}, { ...plan, operation: { op: 'delete' } })).rejects.toThrow()
    await expect(revoke({}, { expectedAccountId: 'owner-a', enabled: true, ownerUserId: 'owner-b' })).rejects.toThrow()
  })

  it('produção Neural não admite tool genérica, orçamento falso, dono ou confirmação fabricada', async () => {
    session('owner-a')
    const q = { expectedAccountId: 'owner-a', projectId: 'p' }
    const propose = mocks.handlers.get(IPC.neural.proposeProductionAction)!
    const confirm = mocks.handlers.get(IPC.neural.confirmProductionAction)!
    const budget = mocks.handlers.get(IPC.neural.planRunPodBudget)!
    await expect(propose({}, { ...q, action: { kind: 'runpod_start', podId: 'x' } })).rejects.toThrow()
    await expect(propose({}, { ...q, action: { kind: 'generate_flow_reference', runId: 'r', referenceId: 'x', cost: 0 } })).rejects.toThrow()
    await expect(budget({}, { ...q, maxUsd: -1, maxMinutes: 60 })).rejects.toThrow()
    await expect(budget({}, { ...q, maxUsd: 5, maxMinutes: 0 })).rejects.toThrow()
    await expect(confirm({}, { ...q, planId: 'd9428888-122b-4ef7-b16f-79c63e043bb6', planHash: 'a'.repeat(64), confirmed: true })).rejects.toThrow()
  })

  it('cada conta preserva sua própria preferência entre trocas de sessão', async () => {
    session('owner-a')
    expect(await set({ expectedAccountId: 'owner-a', enabled: true })).toMatchObject({
      accountId: 'owner-a', enabled: true, personalMemoryCounts: { confirmed: 0, candidate: 0 },
    })
    session('owner-b')
    expect(await get()).toMatchObject({ accountId: 'owner-b', enabled: false })
    session('owner-a')
    expect(await get()).toMatchObject({ accountId: 'owner-a', enabled: true })
    expect(await set({ expectedAccountId: 'owner-a', enabled: false })).toMatchObject({ enabled: false, personalMemoryCounts: null })
  })

  it('biblioteca exige opt-in, identidade real e rejeita owner fornecido pelo renderer', async () => {
    session('owner-a')
    const list = mocks.handlers.get(IPC.neural.listLibrary)!
    const create = mocks.handlers.get(IPC.neural.createMemory)!
    const query = { expectedAccountId: 'owner-a', scope: 'user', targetId: null }
    await expect(list({}, query)).rejects.toThrow()
    await set({ expectedAccountId: 'owner-a', enabled: true })
    await expect(create({}, { ...query, title: 'Regra 1', category: 'Edição', text: 'Cortes limpos', ownerUserId: 'owner-b' })).rejects.toThrow()
    await create({}, { ...query, title: 'Regra 1', category: 'Edição', text: 'Cortes limpos' })
    expect(await list({}, query)).toMatchObject({ total: 1 })
    session('owner-b')
    await expect(list({}, query)).rejects.toThrow()
  })

  it('Continuity exige ativação separada e impede sessão trocada, token inválido e campos de execução', async () => {
    session('owner-a')
    const read = mocks.handlers.get(IPC.neural.getContinuity)!
    const change = mocks.handlers.get(IPC.neural.setContinuityEnabled)!
    const prepare = mocks.handlers.get(IPC.neural.prepareHandoff)!
    const expectedAccountId = 'owner-a'
    const request = { expectedAccountId, editorProjectId: 'mock-project', expectedToken: 'a'.repeat(64) }
    await expect(change({}, { expectedAccountId, enabled: true })).rejects.toThrow()
    await set({ expectedAccountId, enabled: true })
    expect(await read({}, { expectedAccountId })).toEqual({ enabled: false, projects: [] })
    await expect(prepare({}, request)).rejects.toThrow()
    expect(await change({}, { expectedAccountId, enabled: true })).toEqual({ enabled: true, projects: [] })
    await expect(change({}, { expectedAccountId, enabled: true, verifyManagedMedia: 'true' })).rejects.toThrow()
    await expect(change({}, { expectedAccountId, enabled: true, verifyManagedMedia: true, sourcePath: 'C:\\outside.mp4' })).rejects.toThrow()
    expect(await change({}, { expectedAccountId, enabled: true, verifyManagedMedia: true })).toEqual({ enabled: true, verifyManagedMedia: true, projects: [] })
    expect(await change({}, { expectedAccountId, enabled: true, verifyManagedMedia: false })).toEqual({ enabled: true, projects: [] })
    await expect(prepare({}, { ...request, execute: true })).rejects.toThrow()
    await expect(prepare({}, { ...request, expectedToken: 'invalid' })).rejects.toThrow()
    await expect(prepare({}, request)).rejects.toThrow()
    session('owner-b')
    await expect(read({}, { expectedAccountId })).rejects.toThrow()
    await expect(change({}, { expectedAccountId, enabled: false })).rejects.toThrow()
  })

  it('Vision exige confirmação do clique e recusa caminho ou proprietário enviado pelo renderer',async()=>{
    session('owner-a')
    await set({expectedAccountId:'owner-a',enabled:true})
    const inspect=mocks.handlers.get(IPC.neural.inspectVideo)!
    const request={expectedAccountId:'owner-a',editorProjectId:'editor-a',assetId:'asset-a',confirmLocalInspection:true}
    await expect(inspect({}, {...request,confirmLocalInspection:false})).rejects.toThrow()
    await expect(inspect({}, {...request,sourcePath:'/private/unrelated.mp4'})).rejects.toThrow()
    await expect(inspect({},request)).rejects.toThrow()
    await mocks.handlers.get(IPC.neural.setFeature)!({}, {expectedAccountId:'owner-a',feature:'vision',enabled:true})
    await expect(inspect({},request)).rejects.toThrow('Editor não autorizado')
    session('owner-b')
    await expect(inspect({},request)).rejects.toThrow()
  })

  it('Web exige opt-in e clique, tema fixo, cota inteira e identidade; rejects e preview não disparam rede', async()=>{
    session('owner-a')
    await set({expectedAccountId:'owner-a',enabled:true})
    const getWeb=mocks.handlers.get(IPC.neural.getWebResearch)!
    const run=mocks.handlers.get(IPC.neural.runWebResearch)!
    const budget=mocks.handlers.get(IPC.neural.setWebBudget)!
    const create=mocks.handlers.get(IPC.neural.createWebCandidate)!
    const request={expectedAccountId:'owner-a',topic:'lighting'}
    const spy=vi.spyOn(globalThis,'fetch')
    try{
      expect(await getWeb({},request)).toMatchObject({enabled:false,modelTokenLimit:0,cache:null})
      await expect(run({}, {...request,confirmPublicSearch:true})).rejects.toThrow()
      await mocks.handlers.get(IPC.neural.setFeature)!({}, {expectedAccountId:'owner-a',feature:'web',enabled:true})
      expect(await getWeb({},request)).toMatchObject({enabled:true,dailyRequestLimit:2})
      await expect(run({},request)).rejects.toThrow()
      await expect(run({}, {...request,confirmPublicSearch:true,url:'http://localhost'})).rejects.toThrow()
      await expect(run({}, {...request,topic:'private project',confirmPublicSearch:true})).rejects.toThrow()
      await expect(budget({}, {expectedAccountId:'owner-a',dailyRequestLimit:7})).rejects.toThrow()
      await expect(budget({}, {expectedAccountId:'owner-a',dailyRequestLimit:1.5})).rejects.toThrow()
      await budget({}, {expectedAccountId:'owner-a',dailyRequestLimit:3})
      expect(await getWeb({},request)).toMatchObject({dailyRequestLimit:3})
      await expect(create({}, {...request,receipt:'a'.repeat(64),sourceId:'b'.repeat(64),rule:'Regra',url:'https://evil.invalid'})).rejects.toThrow()
      session('owner-b')
      await expect(getWeb({},request)).rejects.toThrow()
      await expect(run({}, {...request,confirmPublicSearch:true})).rejects.toThrow()
      expect(spy).not.toHaveBeenCalled()
    }finally{spy.mockRestore()}
  })

  it('Chat Neural exige opt-in, identidade real e rejeita campos extras ou spoofing', async () => {
    session('owner-a')
    const getChat = mocks.handlers.get(IPC.neural.getChat)!
    const sendChat = mocks.handlers.get(IPC.neural.sendChat)!
    const saveChatMemory = mocks.handlers.get(IPC.neural.saveChatMemory)!
    const clearChat = mocks.handlers.get(IPC.neural.clearChat)!

    await expect(getChat({}, { expectedAccountId: 'owner-a' })).rejects.toThrow()
    await set({ expectedAccountId: 'owner-a', enabled: true })

    expect(await getChat({}, { expectedAccountId: 'owner-a' })).toMatchObject({ messages: [] })
    await expect(
      sendChat({}, { expectedAccountId: 'owner-a', mode: 'local', scope: 'user', targetId: null, text: 'Oi', ownerUserId: 'owner-b' }),
    ).rejects.toThrow()

    const saved = await sendChat({}, {
      expectedAccountId: 'owner-a',
      mode: 'local',
      scope: 'user',
      targetId: null,
      action: 'save_memory',
      text: 'Preferir iluminação quente nos closes.',
      confirmImmediately: true,
    }) as { memoryChanged: boolean; savedCard?: { status: string } }
    expect(saved.memoryChanged).toBe(true)
    expect(saved.savedCard?.status).toBe('confirmed')

    const explicitSave = await saveChatMemory({}, {
      expectedAccountId: 'owner-a',
      scope: 'user',
      targetId: null,
      title: 'Regra de ritmo',
      category: 'Edição',
      text: 'Evitar cortes longos no refrão.',
      confirmImmediately: false,
    }) as { card: { status: string } }
    expect(explicitSave.card.status).toBe('candidate')

    expect(await clearChat({}, { expectedAccountId: 'owner-a' })).toMatchObject({ messages: [] })
    session('owner-b')
    await expect(getChat({}, { expectedAccountId: 'owner-a' })).rejects.toThrow()
  })

  it('Diretor Cinematográfico Neural valida opt-in, schemas estritos e isola métricas/feedback por conta', async () => {
    session('owner-a')
    const getMetrics = mocks.handlers.get(IPC.neural.getCinematographyMetrics)!
    const recordFeedback = mocks.handlers.get(IPC.neural.recordDecisionFeedback)!
    const exportObsidian = mocks.handlers.get(IPC.neural.exportObsidianMarkdown)!

    expect(await getMetrics({}, { expectedAccountId: 'owner-a' })).toMatchObject({ enabled: false, imagesAnalyzedCount: 0 })
    await expect(
      recordFeedback({}, { expectedAccountId: 'owner-a', projectId: 'p1', decision: 'approved', tier: 'user_preference' }),
    ).rejects.toThrow()

    await set({ expectedAccountId: 'owner-a', enabled: true })
    await expect(
      recordFeedback({}, { expectedAccountId: 'owner-a', projectId: 'p1', decision: 'approved', tier: 'user_preference', ownerUserId: 'owner-b' }),
    ).rejects.toThrow()

    const fb = await recordFeedback({}, {
      expectedAccountId: 'owner-a',
      projectId: 'p1',
      decision: 'rejected',
      tier: 'one_off_correction',
      framing: 'wide_shot',
      note: 'Ajuste pontual',
    })
    expect(fb).toMatchObject({ recorded: true, tier: 'one_off_correction', promotedCandidateId: null })
    expect(await getMetrics({}, { expectedAccountId: 'owner-a' })).toMatchObject({
      enabled: true,
      decisionFeedback: { rejected: 1, oneOffCorrections: 1 },
    })
    expect(await exportObsidian({}, { expectedAccountId: 'owner-a', scope: 'user', targetId: null })).toMatchObject({
      exportedCount: 0,
    })

    session('owner-b')
    await expect(exportObsidian({}, { expectedAccountId: 'owner-a', scope: 'user', targetId: null })).rejects.toThrow()
  })

  it('falha fechado quando a leitura da sessão falhar', async () => {
    mocks.getSession.mockRejectedValue(new Error('offline'))
    expect(await get()).toEqual({ accountId: null, enabled: false, personalMemoryCounts: null })
    await expect(set({ expectedAccountId: 'owner-a', enabled: true })).rejects.toThrow()
  })
})
