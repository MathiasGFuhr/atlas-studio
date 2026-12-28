import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { getVoiceNotesDir } from '../audio/VoiceTranscriptionService'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as nativeFlow from './EditorAtlasFlowService'
import type { EditorAtlasFlowPlanSummary } from '../../../shared/editor/editorChatTurn'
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

  it('pede esforço máximo ao Claude nos turnos de edição', async () => {
    const requests: Array<{ effort?: string | null }> = []
    const { service, events } = makeService(async (req) => {
      requests.push(req as { effort?: string | null })
      return { text: 'Pronto.' }
    })
    service.startChatTurn({ projectId: 'p1', clientMessageId: 'cm_1', userText: 'Corte os silêncios e coloque transições no clipe', provider: 'claude' })
    await waitFor(() => events.some((e) => e.phase === 'completed'))
    expect(requests.map((r) => r.effort)).toEqual(['max'])
  })

  it('inventário inequívoco é respondido localmente, sem carregar produção ou consumir IA', async () => {
    const { service, events, claudeService } = makeService(async () => ({ text: 'Não deveria chamar o provedor.' }))
    service.startChatTurn({ projectId: 'p1', clientMessageId: 'cm_1', userText: 'Quantos clipes tem a timeline?', provider: 'claude' })
    await waitFor(() => events.some((e) => e.phase === 'completed'))
    expect(state.listAllRunsCalls).toBe(0)
    expect(claudeService.runAuthorizedPrompt).not.toHaveBeenCalled()
    expect(service.getConversation('p1').messages.at(-1)?.text).toBe('A timeline tem 1 clipe.')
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
    let plan: EditorAtlasFlowPlanSummary | null={id:'flow-plan-p1',editorProjectId:'p1',flowProjectId:'flow',sceneCount:1,createdAt:new Date().toISOString(),scenes:[]}
    const latest=vi.spyOn(nativeFlow,'getPendingEditorAtlasFlowPlan').mockImplementation(()=>plan)
    const confirm=vi.spyOn(nativeFlow,'confirmPendingEditorAtlasFlowPlan').mockImplementation(async()=>{plan=null;return {status:'ok',requestId:'confirmed'}})
    const resume=vi.spyOn(defaultCinematicExpansionOrchestrator,'resumeSession')
    const request = {
      projectId: 'p1',
      clientMessageId: 'broll-button',
      userText: '',
      provider: 'claude',
      autonomyMode,
      action: { kind: 'generate_broll' as const, sessionId: 'flow-plan-p1' },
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
    expect(confirm).toHaveBeenCalledExactlyOnceWith('p1','flow-plan-p1')
    expect(resume).not.toHaveBeenCalled()
    const repeat = service.startChatTurn({ ...request, clientMessageId: 'already-queued' })
    await waitFor(() => events.some((event) => event.turnId === repeat.turnId && event.phase === 'error'))
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(resume).not.toHaveBeenCalled()
    expect(claudeService.runAuthorizedPrompt).not.toHaveBeenCalled()
  })

  it('um "sim" falado não inicia o plano do Flow; o mesmo texto digitado continua valendo', async () => {
    const { service, events, claudeService } = makeService(async () => ({ text: 'Resposta.' }))
    const plan: EditorAtlasFlowPlanSummary = { id: 'flow-plan-p1', editorProjectId: 'p1', flowProjectId: 'flow', sceneCount: 1, createdAt: new Date().toISOString(), scenes: [] }
    vi.spyOn(nativeFlow, 'getPendingEditorAtlasFlowPlan').mockImplementation(() => plan)
    const confirm = vi.spyOn(nativeFlow, 'confirmPendingEditorAtlasFlowPlan').mockImplementation(async () => ({ status: 'ok', requestId: 'r' }))
    confirm.mockClear()
    const saidPlan = () =>
      service.recordAssistantMessage({ projectId: 'p1', text: 'Plano salvo no Atlas Flow, sem iniciar geração: 1 cena.', provider: 'claude', toolIntent: 'flow_visual' })
    const voiceAudio = { path: `${getVoiceNotesDir()}/voice-1.wav`, durationSec: 1 }

    for (const [index, userText] of ['Pode gerar', 'Sim.'].entries()) {
      saidPlan()
      const turn = service.startChatTurn({ projectId: 'p1', clientMessageId: `voz-${index}`, userText, provider: 'claude', voiceAudio })
      await waitFor(() => events.some((event) => event.turnId === turn.turnId && event.phase === 'completed'))
      expect(service.getConversation('p1').messages.at(-1)!.text).toContain('não aprovo por voz')
    }
    expect(confirm).not.toHaveBeenCalled()
    expect(claudeService.runAuthorizedPrompt).not.toHaveBeenCalled()

    saidPlan()
    const typed = service.startChatTurn({ projectId: 'p1', clientMessageId: 'digitado', userText: 'Pode gerar', provider: 'claude' })
    await waitFor(() => events.some((event) => event.turnId === typed.turnId && event.phase === 'completed'))
    expect(confirm).toHaveBeenCalledTimes(1)
  })
})
