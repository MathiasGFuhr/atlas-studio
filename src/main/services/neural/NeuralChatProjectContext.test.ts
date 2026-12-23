import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import type { NeuralChatSendInput } from '../../../shared/neural/contracts'

const mocks = vi.hoisted(() => ({ readProject: vi.fn() }))
let activeDb: AppDatabase
vi.mock('../../db/database', () => ({
  getDb: () => activeDb,
  requestDatabasePersistSoon: () => true,
  flushDatabasePersist: () => undefined,
}))
vi.mock('./NeuralProjectContextService', () => ({ readNeuralProjectContext: mocks.readProject }))

import { createIsolatedTestDb } from '../aiStudio/aiStudioTestDb'
import { setNeuralEnabled, setNeuralFeature } from './NeuralAccessPolicy'
import { sendNeuralChat, getNeuralChat, type NeuralChatRuntimeDeps } from './NeuralChatService'

const owner = 'owner-a'
const turn: NeuralChatSendInput = {
  expectedAccountId: owner, scope: 'project', targetId: 'project-a',
  text: 'Qual o estado do projeto?', mode: 'ai', provider: 'claude',
}
const receipt = { attemptedTools: ['get_project'], successfulTools: ['get_project'], unavailableTools: [] }
function replyDeps(): NeuralChatRuntimeDeps {
  return {
    resolveOwner: vi.fn().mockResolvedValue(owner),
    claudeService: {
      getStatus: () => ({ connected: true, activeModality: 'claude_cli', message: 'Conectado' } as never),
      runAuthorizedPrompt: vi.fn().mockResolvedValue({
        text: JSON.stringify({ reply: 'RESPOSTA_DERIVADA_DO_PROJETO', suggestions: [{ title: 'Não guardar', category: 'Ideias', text: 'dados da consulta' }] }),
      }),
    },
  }
}
describe('Neural Chat — integração de contexto por turno', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
    const now = '2026-12-22T12:00:00.000Z'
    activeDb.prepare('INSERT INTO channels(id,name,created_at,updated_at) VALUES (?,?,?,?)').run('artist-a', 'Artist A', now, now)
    activeDb.prepare('INSERT INTO artist_profiles(id,owner_user_id,channel_id,stage_name,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('profile-a', owner, 'artist-a', 'Artist A', now, now)
    activeDb.prepare('INSERT INTO projects(id,name,channel_id,created_at,updated_at) VALUES (?,?,?,?,?)').run('project-a', 'Project A', 'artist-a', now, now)
    activeDb.prepare('INSERT INTO ai_studio_runs(id,owner_user_id,project_id,channel_id,created_at,updated_at) VALUES (?,?,?,?,?,?)').run('run-a', owner, 'project-a', 'artist-a', now, now)
    setNeuralEnabled(owner, { expectedAccountId: owner, enabled: true })
    mocks.readProject.mockReset()
    mocks.readProject.mockResolvedValue({ status: 'ok', text: 'CONTEXTO_PROJETO_EXCLUSIVO', receipt })
  })

  it('sem clique por turno nunca consulta, mesmo com Contexto habilitado', async () => {
    setNeuralFeature(owner, { expectedAccountId: owner, feature: 'context', enabled: true })
    const deps = replyDeps()
    await sendNeuralChat(owner, turn, deps)
    expect(mocks.readProject).not.toHaveBeenCalled()
    expect(deps.claudeService!.runAuthorizedPrompt).toHaveBeenCalledOnce()
  })

  it('nega leitura sem consentimento global, escopo inválido ou sessão resolvida no main', async () => {
    const deps = replyDeps()
    await expect(sendNeuralChat(owner, { ...turn, readProjectContext: true }, deps)).rejects.toThrow()
    setNeuralFeature(owner, { expectedAccountId: owner, feature: 'context', enabled: true })
    await expect(sendNeuralChat(owner, { ...turn, scope: 'user', targetId: null, readProjectContext: true }, deps)).rejects.toThrow()
    await expect(sendNeuralChat(owner, { ...turn, mode: 'local', readProjectContext: true }, deps)).rejects.toThrow()
    await expect(sendNeuralChat(owner, { ...turn, readProjectContext: true }, { ...deps, resolveOwner: undefined })).rejects.toThrow()
    expect(mocks.readProject).not.toHaveBeenCalled()
    expect(deps.claudeService!.runAuthorizedPrompt).not.toHaveBeenCalled()
  })

  it('consulta com clique, exibe recibo, bloqueia sugestão automática e não reenvia resposta derivada', async () => {
    setNeuralFeature(owner, { expectedAccountId: owner, feature: 'context', enabled: true })
    const deps = replyDeps()
    const provider = vi.mocked(deps.claudeService!.runAuthorizedPrompt)
    const result = await sendNeuralChat(owner, { ...turn, readProjectContext: true }, deps)
    expect(provider.mock.calls[0]?.[0].prompt).toContain('CONTEXTO_PROJETO_EXCLUSIVO')
    const assistant = result.chat.messages.at(-1)!
    expect(assistant.projectContextReceipt).toEqual({ status: 'ok', ...receipt })
    expect(assistant.proposals).toBeUndefined()
    await sendNeuralChat(owner, turn, deps)
    expect(mocks.readProject).toHaveBeenCalledOnce()
    expect(provider.mock.calls[1]?.[0].prompt).not.toContain('CONTEXTO_PROJETO_EXCLUSIVO')
    expect(provider.mock.calls[1]?.[0].prompt).not.toContain('RESPOSTA_DERIVADA_DO_PROJETO')
  })

  it('mudança de conta ou revogação durante a consulta impede envio de dados à IA', async () => {
    setNeuralFeature(owner, { expectedAccountId: owner, feature: 'context', enabled: true })
    const deps = replyDeps()
    mocks.readProject.mockImplementationOnce(async () => {
      setNeuralFeature(owner, { expectedAccountId: owner, feature: 'context', enabled: false })
      return { status: 'ok', text: 'PRIVADO', receipt }
    })
    await expect(sendNeuralChat(owner, { ...turn, readProjectContext: true }, deps)).rejects.toThrow()
    expect(deps.claudeService!.runAuthorizedPrompt).not.toHaveBeenCalled()
    expect(getNeuralChat(owner, owner, deps).messages).toHaveLength(0)
  })
})
