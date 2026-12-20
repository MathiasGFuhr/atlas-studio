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
    expect(mocks.handlers.size).toBe(15)
    expect(await get()).toEqual({ accountId: null, enabled: false, personalMemoryCounts: null })
    await expect(set({ expectedAccountId: 'owner-a', enabled: true })).rejects.toThrow()
  })

  it('não autoriza a ativação se a conta mudou ou se o renderer tenta fornecer proprietário', async () => {
    session('owner-b')
    await expect(set({ expectedAccountId: 'owner-a', enabled: true })).rejects.toThrow()
    await expect(set({ expectedAccountId: 'owner-b', enabled: true, ownerUserId: 'owner-a' })).rejects.toThrow()
    expect(await get()).toMatchObject({ accountId: 'owner-b', enabled: false })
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

  it('falha fechado quando a leitura da sessão falhar', async () => {
    mocks.getSession.mockRejectedValue(new Error('offline'))
    expect(await get()).toEqual({ accountId: null, enabled: false, personalMemoryCounts: null })
    await expect(set({ expectedAccountId: 'owner-a', enabled: true })).rejects.toThrow()
  })
})
