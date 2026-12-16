import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CinematicExpansionSessionState } from '../../../shared/creativeEngine/cinematicExpansion'
import type { ChatTurnEvent } from '../../../shared/editor/editorChatTurn'
import type { EditorProject } from '../../../shared/editor/types'

/**
 * Etapa 8B — envio do chat com Optimistic UI no serviço real:
 * ack imediato, mensagem do usuário gravada uma única vez, execução assíncrona por eventos,
 * streaming, cancelamento, erro preservando o texto e rota leve sem carregar a produção.
 */

const state = vi.hoisted(() => ({
  projects: new Map<string, EditorProject>(),
  listAllRunsCalls: 0,
}))

vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    getProject: (id: string) => state.projects.get(id) ?? null,
    listAssets: () => [{ id: 'a1', name: 'Cena 1 — palco' }],
    updateProject: () => null,
  },
}))

vi.mock('../../repositories/aiStudioRepository', () => ({
  aiStudioRepository: {
    listAllRuns: () => {
      state.listAllRunsCalls += 1
      return []
    },
    listStoryboardScenes: () => [],
    getVisualDependencyGraph: () => null,
    getLatestVisualBible: () => null,
    getProjectOwnerUserId: () => 'local_default',
  },
}))

vi.mock('../../repositories/settingsRepository', () => ({ settingsRepository: { get: () => ({}) } }))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { get: () => null } }))
vi.mock('../../repositories/channelRepository', () => ({ channelRepository: { get: () => null, list: () => [] } }))
vi.mock('../../repositories/projectRepository', () => ({ projectRepository: { get: () => null, list: () => [] } }))

let tempRoot = ''
vi.mock('../../paths', () => ({ getUserDataPath: () => tempRoot }))

import { EditorConversationStore } from './EditorConversationStore'
import { EditorAiDirectorService } from './EditorAiDirectorService'
import { defaultCinematicExpansionOrchestrator } from '../creativeEngine/CinematicExpansionOrchestrator'

type PromptRequest = {
  prompt: string
  signal?: AbortSignal
  mcpConfigPath?: string | null
  disallowedTools?: string[]
  onTextDelta?: (d: string) => void
  onProviderReady?: () => void
}

function makeProject(id: string): EditorProject {
  return {
    id,
    name: 'Clipe Teste',
    musicName: 'Canção Teste',
    channelName: 'Artista Teste',
    timeline: {
      aspect: '16:9',
      fps: 30,
      tracks: [{ id: 't1', kind: 'video', name: 'V1', muted: false, locked: false, hidden: false }],
      clips: [{ id: 'c1', assetId: 'a1', trackId: 't1', start: 0, inPoint: 0, outPoint: 5, role: 'media', effects: [] }],
      watermarks: [],
    },
  } as unknown as EditorProject
}

function makeService(runAuthorizedPrompt: (req: PromptRequest) => Promise<{ text: string }>) {
  const claudeService = {
    getStatus: () => ({ connected: true, authenticated: true, authState: 'ready', activeModality: 'claude_cli' }),
    healthCheck: async () => ({}),
    runAuthorizedPrompt: vi.fn(runAuthorizedPrompt),
  }
  const service = new EditorAiDirectorService(
    { claudeService: claudeService as never },
    new EditorConversationStore(path.join(tempRoot, 'conv')),
  )
  const events: ChatTurnEvent[] = []
  service.setChatTurnListener((e) => events.push(e))
  return { service, events, claudeService }
}

const waitFor = async (predicate: () => boolean, timeoutMs = 3000) => {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error('timeout aguardando condição')
    await new Promise((r) => setTimeout(r, 5))
  }
}

describe('Etapa 8B — startChatTurn (Optimistic UI no backend)', () => {
  beforeEach(() => {
    state.projects.clear()
    state.listAllRunsCalls = 0
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-chat-turn-'))
    state.projects.set('p1', makeProject('p1'))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* melhor esforço */
    }
  })

  it('devolve o ack sem esperar o provedor e grava a mensagem do usuário uma única vez', async () => {
    let release: (() => void) | null = null
    const { service, events } = makeService(
      (req) =>
        new Promise((resolve) => {
          req.onProviderReady?.()
          req.onTextDelta?.('Olá! ')
          release = () => {
            req.onTextDelta?.('Tudo ótimo.')
            resolve({ text: 'Olá! Tudo ótimo.' })
          }
        }),
    )
    const t0 = performance.now()
    const ack = service.startChatTurn({
      projectId: 'p1',
      clientMessageId: 'cm_1',
      userText: 'oi, tudo bem?',
      provider: 'claude',
      clientSentAtEpochMs: Date.now(),
    })
    const ackMs = performance.now() - t0
    expect(ack.ok).toBe(true)
    expect(ack.route).toBe('conversation_light')
    expect(ack.userMessage?.clientMessageId).toBe('cm_1')
    expect(ackMs).toBeLessThan(100)
    // Nenhum trabalho de provedor aconteceu dentro do ack.
    expect(events).toHaveLength(0)

    // Reenvio do mesmo id (duplo clique / retry) não duplica.
    const dup = service.startChatTurn({ projectId: 'p1', clientMessageId: 'cm_1', userText: 'oi, tudo bem?', provider: 'claude' })
    expect(dup.duplicate).toBe(true)
    expect(dup.turnId).toBe(ack.turnId)
    expect(service.getConversation('p1').messages.filter((m) => m.role === 'user')).toHaveLength(1)

    // Um segundo envio diferente durante o turno ativo é recusado com motivo (o renderer devolve o texto).
    const busy = service.startChatTurn({ projectId: 'p1', clientMessageId: 'cm_2', userText: 'e agora?', provider: 'claude' })
    expect(busy.ok).toBe(false)
    expect(busy.errorCode).toBe('TURN_ALREADY_ACTIVE')

    await waitFor(() => release !== null)
    await waitFor(() => events.some((e) => e.phase === 'streaming'))
    release!()
    await waitFor(() => events.some((e) => e.phase === 'completed'))

    const done = events.find((e) => e.phase === 'completed')!
    expect(done.text).toBe('Olá! Tudo ótimo.')
    expect(done.metrics?.route).toBe('conversation_light')
    expect(done.metrics?.firstTokenMs).not.toBeNull()
    const messages = service.getConversation('p1').messages
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant'])
    expect(messages[1]!.turnId).toBe(ack.turnId)
    expect(messages[1]!.text).toBe('Olá! Tudo ótimo.')
  })

  it('rota leve não carrega a produção nem anexa MCP do editor; sem ferramentas', async () => {
    const { service, events, claudeService } = makeService(async () => ({ text: 'Tem 1 clipe.' }))
    service.startChatTurn({ projectId: 'p1', clientMessageId: 'cm_1', userText: 'Quantos clipes tem a timeline?', provider: 'claude' })
    await waitFor(() => events.some((e) => e.phase === 'completed'))
    expect(state.listAllRunsCalls).toBe(0)
    const req = claudeService.runAuthorizedPrompt.mock.calls[0]![0] as PromptRequest
    expect(req.prompt).toContain('Cena 1 — palco')
    expect(req.prompt).toContain('Quantos clipes tem a timeline?')
    expect(JSON.parse(fs.readFileSync(req.mcpConfigPath!, 'utf8'))).toEqual({ mcpServers: {} })
    expect(req.disallowedTools).toEqual(expect.arrayContaining(['Bash', 'Edit', 'Write']))
  })

  it('cancelamento aborta o provedor e grava a resposta parcial como interrompida', async () => {
    const { service, events } = makeService(
      (req) =>
        new Promise((_resolve, reject) => {
          req.onTextDelta?.('Primeira parte')
          req.signal?.addEventListener('abort', () => reject(new Error('Execução do Claude interrompida')))
        }),
    )
    service.startChatTurn({ projectId: 'p1', clientMessageId: 'cm_1', userText: 'me explique a paleta', provider: 'claude' })
    await waitFor(() => events.some((e) => e.phase === 'streaming'))
    expect(service.cancelChatTurn({ projectId: 'p1' }).ok).toBe(true)
    expect(events.filter((e) => e.phase === 'cancelled')).toHaveLength(1)
    await waitFor(() => service.getConversation('p1').messages.some((m) => m.role === 'assistant'))
    const answer = service.getConversation('p1').messages.find((m) => m.role === 'assistant')!
    expect(answer.cancelled).toBe(true)
    expect(answer.text).toBe('Primeira parte')
    // Após o cancelamento o usuário envia outra mensagem imediatamente.
    const next = service.startChatTurn({ projectId: 'p1', clientMessageId: 'cm_2', userText: 'obrigado', provider: 'claude' })
    expect(next.ok).toBe(true)
  })

  it('erro do provedor vira evento e mensagem de erro; o pedido do usuário permanece no histórico', async () => {
    const { service, events } = makeService(async () => {
      throw new Error('Claude não está conectado')
    })
    service.startChatTurn({ projectId: 'p1', clientMessageId: 'cm_1', userText: 'o que você acha da abertura?', provider: 'claude' })
    await waitFor(() => events.some((e) => e.phase === 'error'))
    expect(events.find((e) => e.phase === 'error')!.error).toContain('Claude não está conectado')
    const messages = service.getConversation('p1').messages
    expect(messages[0]!.text).toBe('o que você acha da abertura?')
    expect(messages[1]!.error).toContain('Claude não está conectado')
    expect(service.getActiveChatTurn('p1')).toBeNull()
  })

  it('recusa mensagem vazia e projeto ausente sem gravar nada', () => {
    const { service } = makeService(async () => ({ text: '' }))
    expect(service.startChatTurn({ projectId: 'p1', clientMessageId: 'cm_1', userText: '   ', provider: 'claude' }).errorCode).toBe('EMPTY_MESSAGE')
    expect(service.startChatTurn({ projectId: '', clientMessageId: 'cm_1', userText: 'oi', provider: 'claude' }).errorCode).toBe('PROJECT_REQUIRED')
    expect(service.getConversation('p1').messages).toHaveLength(0)
  })

  it.each([
    { autonomyMode: 'assisted', insert: false },
    { autonomyMode: 'autonomous_direction', insert: true },
  ])('envia somente o plano selecionado ao Flow sem mensagem ou provedor em $autonomyMode', async ({ autonomyMode, insert }) => {
    const { service, events, claudeService } = makeService(async () => ({ text: 'Resposta inesperada.' }))
    let plan = {
      sessionId: 'flow-plan-p1',
      phase: 'phase_a_planning',
      requests: [{ status: 'planned', selectedModel: 'veo' }],
    } as CinematicExpansionSessionState
    const orchestrator = defaultCinematicExpansionOrchestrator
    const latest = vi.spyOn(orchestrator, 'getLatestSessionForEditorProject').mockImplementation(() => plan)
    const resume = vi.spyOn(orchestrator, 'resumeSession').mockImplementation(() => {
      plan = { ...plan, phase: 'awaiting_flow_jobs' }
      return { session: plan, promise: Promise.resolve(plan) }
    })
    const request = {
      projectId: 'p1',
      clientMessageId: 'broll-button',
      userText: '',
      provider: 'claude',
      autonomyMode,
      action: { kind: 'generate_broll' as const, sessionId: plan.sessionId },
    }

    const stale = service.startChatTurn({
      ...request,
      clientMessageId: 'stale-plan',
      action: { kind: 'generate_broll', sessionId: 'another-project-plan' },
    })
    await waitFor(() => events.some((event) => event.turnId === stale.turnId && event.phase === 'error'))
    expect(resume).not.toHaveBeenCalled()

    const ack = service.startChatTurn(request)
    expect(ack.ok).toBe(true)
    expect(ack.userMessage?.text).toBe('Gerar B-rolls')
    expect(service.getActiveChatTurn('p1')?.action).toEqual(request.action)
    expect(service.startChatTurn(request).duplicate).toBe(true)
    await waitFor(() => events.some((event) => event.turnId === ack.turnId && event.phase === 'completed'))
    expect(latest).toHaveBeenCalledWith('p1')
    expect(resume).toHaveBeenCalledExactlyOnceWith({
      sessionId: plan.sessionId,
      allowFlowNewImages: true,
      autoInsertIntoTimeline: insert,
      artisticReviewDirector: { provider: 'claude', model: null },
    })
    expect(events.find((event) => event.turnId === ack.turnId && event.phase === 'completed')?.result)
      .toMatchObject({ cinematicExpansionSession: { phase: 'awaiting_flow_jobs' } })

    const repeat = service.startChatTurn({ ...request, clientMessageId: 'already-queued' })
    await waitFor(() => events.some((event) => event.turnId === repeat.turnId && event.phase === 'error'))
    expect(resume).toHaveBeenCalledTimes(1)
    expect(claudeService.runAuthorizedPrompt).not.toHaveBeenCalled()
  })
})
