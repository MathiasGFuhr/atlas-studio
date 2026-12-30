import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { resolveAgenticContextScopes } from '../../../shared/editor/agenticChatContext'
import { createEmptyClaudeStatus } from '../../../shared/agents/claude'
import * as nativeFlow from './EditorAtlasFlowService'
import type { EditorAtlasFlowPlanSummary, ChatTurnEvent } from '../../../shared/editor/editorChatTurn'
import type { EditorProject } from '../../../shared/editor/types'

/**
 * Motor Agêntico Unificado do Atlas AI Director — testes de integração da conversa contínua:
 * 1. Contexto inteligente sob demanda (conversas simples não carregam toda a produção).
 * 2. Sequência de 7 turnos reais com continuidade de histórico + separação consultar × executar.
 * 3. Solicitação combinada (criação de recurso + inserção na timeline) conduzida pelo modelo,
 *    sem bypass por roteador rígido de palavras-chave.
 * 4. `historyHints` usa a intenção real dos turnos anteriores (nunca mapeamento fixo).
 */

const state = vi.hoisted(() => ({
  projects: new Map<string, EditorProject>(),
  listAssetsCalls: 0,
  listSnapshotsCalls: 0,
  mcpSessionOpts: [] as Array<{
    consultationTurn?: boolean
    interactiveChat?: boolean
    maxToolCalls?: number
    maxConsecutiveIdenticalCalls?: number
  }>,
  simulatedToolExecs: [] as Array<{ toolName: string; status: 'ok' | 'error'; durationMs: number; timestamp: string }>,
}))

vi.mock('../../repositories/editorRepository', () => ({
  editorRepository: {
    getProject: (id: string) => state.projects.get(id) ?? null,
    listAssets: () => {
      state.listAssetsCalls += 1
      return []
    },
    listTimelineSnapshots: () => {
      state.listSnapshotsCalls += 1
      return [{ snapshotId: 'snap-rev1', version: 1, label: 'Antes da tipografia', createdAt: '2026-12-14T00:00:00.000Z' }]
    },
    updateProject: (id: string, patch: { timeline?: EditorProject['timeline'] }) => {
      const cur = state.projects.get(id)
      if (!cur) return null
      const next: EditorProject = {
        ...cur,
        timeline: patch.timeline ?? cur.timeline,
        timelineVersion: (cur.timelineVersion ?? 1) + 1,
      }
      state.projects.set(id, next)
      return next
    },
  },
}))

vi.mock('../../repositories/aiStudioRepository', () => ({
  aiStudioRepository: {
    listAllRuns: () => [],
    listStoryboardScenes: () => [],
    getVisualDependencyGraph: () => null,
    getLatestVisualBible: () => null,
    getProjectOwnerUserId: () => 'local_default',
  },
}))

vi.mock('../../repositories/settingsRepository', () => ({
  settingsRepository: { get: () => ({ defaultEditingDirectorProvider: 'claude' }) },
}))

vi.mock('../../repositories/musicRepository', () => ({
  musicRepository: { get: () => null },
}))

vi.mock('./editorMcpSession', async () => {
  const actual = await vi.importActual<typeof import('./editorMcpSession')>('./editorMcpSession')
  return {
    ...actual,
    createScopedEditorMcpSession: (opts: Parameters<typeof actual.createScopedEditorMcpSession>[0]) => {
      state.mcpSessionOpts.push({
        consultationTurn: opts.consultationTurn,
        interactiveChat: opts.interactiveChat,
        maxToolCalls: opts.maxToolCalls,
        maxConsecutiveIdenticalCalls: opts.maxConsecutiveIdenticalCalls,
      })
      const policy = actual.buildEditorMcpSessionToolPolicy(opts)
      return {
        attached: true,
        serverName: 'atlas_editor',
        mcpConfigPath: path.join(os.tmpdir(), 'fake-mcp.json'),
        mcpServers: { atlas_editor: { command: 'node', args: ['fake.mjs'], env: {} } },
        exposedTools: policy.allowedTools ?? [],
        reason: null,
        callBrokerRpc: async (rpcReq: { method: string; id?: string | number | null; params?: Record<string, unknown> }) => {
          if (rpcReq.method === 'tools/list') {
            return {
              jsonrpc: '2.0' as const,
              id: rpcReq.id ?? 1,
              result: {
                tools: (policy.allowedTools ?? []).map((name) => ({
                  name,
                  description: `Ferramenta ${name}`,
                  inputSchema: { type: 'object', properties: {} },
                })),
              },
            }
          }
          const called = String(rpcReq.params?.name ?? '')
          state.simulatedToolExecs.push({
            toolName: called,
            status: 'ok',
            durationMs: 12,
            timestamp: new Date().toISOString(),
          })
          return {
            jsonrpc: '2.0' as const,
            id: rpcReq.id ?? 2,
            result: {
              isError: false,
              content: [{ type: 'text', text: JSON.stringify({ status: 'ok', tool: called }) }],
            },
          }
        },
        getToolExecutions: () => [...state.simulatedToolExecs],
        buildTelemetry: () => ({
          attached: true,
          serverName: 'atlas_editor',
          exposedToolsCount: policy.allowedTools?.length ?? 0,
          exposedToolsSample: (policy.allowedTools ?? []).slice(0, 10),
          invokedTools: [...state.simulatedToolExecs],
          reason: null,
        }),
        cleanup: () => {},
      }
    },
  }
})

let tempRoot = ''
vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
}))

import { EditorConversationStore } from './EditorConversationStore'
import { EditorAiDirectorService } from './EditorAiDirectorService'
import { defaultCinematicExpansionOrchestrator } from '../creativeEngine/CinematicExpansionOrchestrator'

function seedProject(): EditorProject {
  const project: EditorProject = {
    id: 'ed-unified-1',
    name: 'Festa no Céu',
    musicName: 'Festa no Céu',
    channelName: 'Daniel de Jesus',
    timeline: {
      aspect: '16:9',
      fps: 24,
      tracks: [
        { id: 't-video', kind: 'video', name: 'Vídeo', muted: false, locked: false, hidden: false },
        { id: 't-audio', kind: 'audio', name: 'Áudio Master', muted: false, locked: true, hidden: false },
      ],
      clips: [],
      watermarks: [],
    },
    timelineVersion: 1,
    musicProjectId: null,
    musicTrackId: null,
    channelId: null,
    duration: 180,
    lastExportPath: null,
    createdAt: '2026-12-14T00:00:00.000Z',
    updatedAt: '2026-12-14T00:00:00.000Z',
  }
  state.projects.set(project.id, project)
  return project
}

describe('Motor Agêntico Unificado — contexto sob demanda e fluxo conduzido pelo modelo', () => {
  beforeEach(() => {
    state.projects.clear()
    state.listAssetsCalls = 0
    state.listSnapshotsCalls = 0
    state.mcpSessionOpts.length = 0
    state.simulatedToolExecs.length = 0
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-unified-agent-'))
  })

  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('resolveAgenticContextScopes mantém saudações e preferências leves e carrega contexto só sob demanda', () => {
    expect(resolveAgenticContextScopes({ userText: 'Olá, está funcionando?', mode: 'consult' })).toEqual(['chat_light'])
    expect(resolveAgenticContextScopes({ userText: 'O que você consegue fazer?', mode: 'consult' })).toEqual(['chat_light'])
    expect(resolveAgenticContextScopes({ userText: 'Gostei da segunda.', mode: 'consult' })).toEqual(['chat_light'])
    expect(resolveAgenticContextScopes({ userText: 'O que você faria para melhorar este videoclipe?', mode: 'consult' })).toContain('music')
    expect(resolveAgenticContextScopes({ userText: 'Agora altere somente a tipografia.', mode: 'execute' })).toContain('edit')
    expect(resolveAgenticContextScopes({ userText: 'Crie B-rolls no Flow com as referências do cantor', mode: 'execute' })).toContain('visual_flow')
    expect(resolveAgenticContextScopes({ userText: 'Revise a sincronia e tela preta no preview', mode: 'consult' })).toContain('review')
  })

  it('executa a conversa contínua de 7 turnos com contexto, ferramentas dinâmicas, limites anti-loop sem bloqueio artificial de consulta', async () => {
    seedProject()
    const capturedPrompts: string[] = []
    const projectChanges: string[] = []

    const claudeStatus = {
      ...createEmptyClaudeStatus(),
      connected: true,
      authenticated: true,
      activeModality: 'claude_cli' as const,
      authState: 'connected' as const,
    }

    const claudeService = {
      getStatus: () => claudeStatus,
      healthCheck: async () => claudeStatus,
      runAuthorizedPrompt: vi.fn(async (req: { prompt: string; onTextDelta?: (d: string) => void }) => {
        capturedPrompts.push(req.prompt)
        state.simulatedToolExecs.length = 0
        const currentUserLine =
          req.prompt.split(/MENSAGEM ATUAL DO USUÁRIO:\s*|Mensagem do usuário:\s*/).pop()?.trim() ?? req.prompt

        if (currentUserLine.includes('Olá, está funcionando?')) {
          req.onTextDelta?.('Sim, estou funcionando!')
          return { text: 'Sim, estou funcionando! Como posso ajudar no videoclipe?', modality: 'claude_cli' as const, requestedModel: 'sonnet', canonicalModel: 'claude-sonnet', costNote: null }
        }
        if (currentUserLine.includes('Me dê três ideias de abertura')) {
          return {
            text: '1. Fade minimalista em ouro.\n2. Luz entrando por fresta com título serifado animado.\n3. Corte seco rítmico no primeiro acorde.',
            modality: 'claude_cli' as const,
            requestedModel: 'sonnet',
            canonicalModel: 'claude-sonnet',
            costNote: null,
          }
        }
        if (currentUserLine.includes('Gostei da segunda.')) {
          return {
            text: 'Ótima escolha — a segunda ideia (luz entrando por fresta com título serifado animado). Posso criar essa abertura e inseri-la no início da timeline?',
            modality: 'claude_cli' as const,
            requestedModel: 'sonnet',
            canonicalModel: 'claude-sonnet',
            costNote: null,
          }
        }
        if (currentUserLine.includes('Pode executar.') || currentUserLine.includes('continua de onde parou')) {
          state.simulatedToolExecs.push(
            { toolName: 'execute_creative_code', status: 'ok', durationMs: 420, timestamp: new Date().toISOString() },
            { toolName: 'timeline_apply_patch', status: 'ok', durationMs: 45, timestamp: new Date().toISOString() },
          )
          const cur = state.projects.get('ed-unified-1')!
          state.projects.set('ed-unified-1', { ...cur, timelineVersion: (cur.timelineVersion ?? 1) + 1 })
          return {
            text: 'Criei a abertura da segunda ideia no sandbox e inseri nos primeiros 4 segundos da timeline.',
            modality: 'claude_cli' as const,
            requestedModel: 'sonnet',
            canonicalModel: 'claude-sonnet',
            costNote: null,
          }
        }
        if (currentUserLine.includes('Agora altere somente a tipografia.')) {
          state.simulatedToolExecs.push({ toolName: 'timeline_apply_patch', status: 'ok', durationMs: 32, timestamp: new Date().toISOString() })
          const cur = state.projects.get('ed-unified-1')!
          state.projects.set('ed-unified-1', { ...cur, timelineVersion: (cur.timelineVersion ?? 1) + 1 })
          return {
            text: 'Alterei somente a tipografia da abertura para Playfair Display preservando posição e duração.',
            modality: 'claude_cli' as const,
            requestedModel: 'sonnet',
            canonicalModel: 'claude-sonnet',
            costNote: null,
          }
        }
        if (currentUserLine.includes('Desfaça essa última alteração.')) {
          state.simulatedToolExecs.push(
            { toolName: 'timeline_list_snapshots', status: 'ok', durationMs: 12, timestamp: new Date().toISOString() },
            { toolName: 'timeline_rollback', status: 'ok', durationMs: 25, timestamp: new Date().toISOString() },
          )
          const cur = state.projects.get('ed-unified-1')!
          state.projects.set('ed-unified-1', { ...cur, timelineVersion: (cur.timelineVersion ?? 1) + 1 })
          return {
            text: 'Desfiz a última alteração restaurando a revisão anterior da timeline.',
            modality: 'claude_cli' as const,
            requestedModel: 'sonnet',
            canonicalModel: 'claude-sonnet',
            costNote: null,
          }
        }
        return {
          text: 'Analisei a estrutura atual e sugiro trabalhar dinâmica de ritmo no refrão.',
          modality: 'claude_cli' as const,
          requestedModel: 'sonnet',
          canonicalModel: 'claude-sonnet',
          costNote: null,
        }
      }),
    }

    const service = new EditorAiDirectorService({ claudeService }, new EditorConversationStore(tempRoot))
    service.setSessionListeners({
      onProjectChanged: (ev) => projectChanges.push(ev.message),
    })

    // Turno 1: saudação simples → rota leve, zero MCP, zero carregamento pesado.
    const t1 = await service.sendChatMessage({ projectId: 'ed-unified-1', provider: 'claude', userText: 'Olá, está funcionando?' })
    expect(t1.ok).toBe(true)
    expect(t1.mode).toBe('consult')
    expect(t1.scopes).toEqual(['chat_light'])
    expect(t1.timelineMutated).toBe(false)
    expect(state.mcpSessionOpts).toHaveLength(0)
    expect(state.listAssetsCalls).toBe(0)

    // Turno 2: consulta de melhoria → o modelo responde sem mutar, mesmo com MCP disponível.
    const t2 = await service.sendChatMessage({ projectId: 'ed-unified-1', provider: 'claude', userText: 'O que você faria para melhorar este videoclipe?' })
    expect(t2.ok).toBe(true)
    expect(t2.mode).toBe('consult')
    expect(t2.timelineMutated).toBe(false)
    expect(state.mcpSessionOpts.at(-1)?.consultationTurn).toBe(false)
    expect(state.mcpSessionOpts.at(-1)?.maxToolCalls).toBe(400)

    // Turno 3: pedir 3 ideias → consulta natural sem disparar edição.
    const t3 = await service.sendChatMessage({ projectId: 'ed-unified-1', provider: 'claude', userText: 'Me dê três ideias de abertura.' })
    expect(t3.ok).toBe(true)
    expect(t3.mode).toBe('consult')
    expect(t3.timelineMutated).toBe(false)
    expect(state.mcpSessionOpts.at(-1)?.consultationTurn).toBe(false)

    // Turno 4: "Gostei da segunda." → motor agêntico com histórico e ferramentas, sem alterar timeline no roteiro simulado.
    const mcpCountBeforeT4 = state.mcpSessionOpts.length
    const t4 = await service.sendChatMessage({ projectId: 'ed-unified-1', provider: 'claude', userText: 'Gostei da segunda.' })
    expect(t4.ok).toBe(true)
    expect(t4.mode).toBe('consult')
    expect(t4.timelineMutated).toBe(false)
    expect(state.mcpSessionOpts).toHaveLength(mcpCountBeforeT4 + 1)
    expect(capturedPrompts.at(-1)).toContain('Luz entrando por fresta')

    // Turno 5: "Pode executar." → execute + MCP completo + combinação execute_creative_code + timeline_apply_patch!
    const t5 = await service.sendChatMessage({ projectId: 'ed-unified-1', provider: 'claude', userText: 'Pode executar.' })
    expect(t5.ok).toBe(true)
    expect(t5.mode).toBe('execute')
    expect(t5.timelineMutated).toBe(true)
    expect(t5.intent).toBe('creative_resource')
    expect(state.mcpSessionOpts.at(-1)?.consultationTurn).toBe(false)
    expect(state.mcpSessionOpts.at(-1)?.maxToolCalls).toBe(400)
    expect(state.mcpSessionOpts.at(-1)?.maxConsecutiveIdenticalCalls).toBe(4)
    expect(t5.toolsInvoked?.map((t) => t.toolName)).toEqual(['execute_creative_code', 'timeline_apply_patch'])
    expect(capturedPrompts.at(-1)).toContain('Gostei da segunda.')

    // Turno 6: "Agora altere somente a tipografia." → execute, conduzido pelo modelo (NÃO sequestrado por template!).
    const t6 = await service.sendChatMessage({ projectId: 'ed-unified-1', provider: 'claude', userText: 'Agora altere somente a tipografia.' })
    expect(t6.ok).toBe(true)
    expect(t6.mode).toBe('execute')
    expect(t6.timelineMutated).toBe(true)
    expect(capturedPrompts.at(-1)).toContain('execute_creative_code(ok)')

    // Turno 7: "Desfaça essa última alteração." → execute com snapshots no contexto + timeline_rollback!
    const t7 = await service.sendChatMessage({ projectId: 'ed-unified-1', provider: 'claude', userText: 'Desfaça essa última alteração.' })
    expect(t7.ok).toBe(true)
    expect(t7.mode).toBe('execute')
    expect(t7.timelineMutated).toBe(true)
    expect(t7.toolsInvoked?.map((t) => t.toolName)).toEqual(['timeline_list_snapshots', 'timeline_rollback'])
    expect(capturedPrompts.at(-1)).toContain('snap-rev1')

    // O pedido contextual não precisa passar pela heurística: retoma no mesmo turno, inclusive em assisted.
    const continuation = await service.sendChatMessage({
      projectId: 'ed-unified-1', provider: 'claude', autonomyMode: 'assisted',
      userText: 'continua de onde parou',
    })
    expect(continuation.ok).toBe(true)
    expect(continuation.mode).toBe('consult')
    expect(continuation.timelineMutated).toBe(true)
    expect(service.getConversation('ed-unified-1').messages.at(-1)?.mode).toBe('execute')
    expect(state.mcpSessionOpts.at(-1)).toMatchObject({ consultationTurn: false, interactiveChat: true, maxToolCalls: 400 })
    expect(capturedPrompts.at(-1)).toContain('EDIÇÃO CONVERSACIONAL COM APLICAÇÃO DIRETA')
    expect(capturedPrompts.at(-1)).toContain('timeline_apply_patch')

    // Editor foi notificado para atualizar timeline ao vivo nas mutações.
    expect(projectChanges.length).toBeGreaterThanOrEqual(3)

    // Histórico persistido contém todos os 8 pares (16 mensagens) com `toolIntent` real (não 'timeline_review' fixo!).
    const conv = service.getConversation('ed-unified-1')
    expect(conv.messages).toHaveLength(16)
    const assistantIntents = conv.messages.filter((m) => m.role === 'assistant').map((m) => m.toolIntent)
    expect(assistantIntents).toContain('creative_resource')
    expect(assistantIntents.filter((i) => i === 'timeline_review')).toHaveLength(0)
  })

  it('solicitação combinada (criar recurso + inserir na timeline) passa pelo modelo com MCP em vez de template fixo', async () => {
    seedProject()
    const claudeStatus = {
      ...createEmptyClaudeStatus(),
      connected: true,
      authenticated: true,
      activeModality: 'claude_cli' as const,
      authState: 'connected' as const,
    }
    let receivedPrompt = ''
    const claudeService = {
      getStatus: () => claudeStatus,
      healthCheck: async () => claudeStatus,
      runAuthorizedPrompt: vi.fn(async (req: { prompt: string }) => {
        receivedPrompt = req.prompt
        state.simulatedToolExecs.push(
          { toolName: 'execute_creative_code', status: 'ok', durationMs: 380, timestamp: new Date().toISOString() },
          { toolName: 'timeline_apply_patch', status: 'ok', durationMs: 30, timestamp: new Date().toISOString() },
        )
        const cur = state.projects.get('ed-unified-1')!
        state.projects.set('ed-unified-1', { ...cur, timelineVersion: (cur.timelineVersion ?? 1) + 1 })
        return {
          text: 'Criei a abertura animada original no sandbox e inseri na timeline de 0s a 4s.',
          modality: 'claude_cli' as const,
          requestedModel: 'sonnet',
          canonicalModel: 'claude-sonnet',
          costNote: null,
        }
      }),
    }

    const service = new EditorAiDirectorService({ claudeService }, new EditorConversationStore(tempRoot))
    const res = await service.sendChatMessage({
      projectId: 'ed-unified-1',
      provider: 'claude',
      userText: 'Crie uma abertura cinematográfica original com partículas douradas e insira nos primeiros 4 segundos da timeline.',
    })
    expect(res.ok).toBe(true)
    expect(claudeService.runAuthorizedPrompt).toHaveBeenCalledTimes(1)
    expect(receivedPrompt).toContain('execute_creative_code')
    expect(receivedPrompt).toContain('timeline_apply_patch')
    expect(res.timelineMutated).toBe(true)
    expect(res.toolsInvoked?.map((t) => t.toolName)).toEqual(['execute_creative_code', 'timeline_apply_patch'])
  })

  it.each([
    { autonomyMode: 'assisted', count: 4, shouldQueue: false },
    { autonomyMode: 'autonomous_direction', count: 3, shouldQueue: true },
    { autonomyMode: 'autonomous_direction', count: 9, shouldQueue: false },
  ])('prepara $count B-rolls pelo botão em $autonomyMode usando a produção', async ({ autonomyMode, count, shouldQueue }) => {
    const project = seedProject()
    const claudeStatus = {
      ...createEmptyClaudeStatus(),
      connected: true,
      authenticated: true,
      activeModality: 'claude_cli' as const,
      authState: 'connected' as const,
    }
    const orchestrator = defaultCinematicExpansionOrchestrator
    let plan: EditorAtlasFlowPlanSummary | null = null
    vi.spyOn(nativeFlow,'getPendingEditorAtlasFlowPlan').mockImplementation(()=>plan)
    const confirm=vi.spyOn(nativeFlow,'confirmPendingEditorAtlasFlowPlan').mockImplementation(async()=>{plan=null;return {status:'ok',requestId:'confirmed'}})
    const resume=vi.spyOn(orchestrator,'resumeSession')
    const claudeService = {
      getStatus: () => claudeStatus,
      healthCheck: async () => claudeStatus,
      runAuthorizedPrompt: vi.fn(async (_req: { prompt: string }) => {
        const now = new Date().toISOString()
        state.simulatedToolExecs.push({
          toolName: 'atlas_flow_plan', status: 'ok', durationMs: 20, timestamp: now,
        })
        plan = {id:'planned-broll',editorProjectId:project.id,flowProjectId:'flow',createdAt:now,sceneCount:count,scenes:[]}
        return { text: 'Plano salvo.', modality: 'claude_cli' as const, requestedModel: 'sonnet', canonicalModel: 'claude-sonnet', costNote: null }
      }),
    }
    const service = new EditorAiDirectorService({ claudeService }, new EditorConversationStore(tempRoot))
    const events: ChatTurnEvent[] = []
    service.setChatTurnListener((event) => events.push(event))
    const ack = service.startChatTurn({
      projectId: project.id,
      clientMessageId: 'prepare-broll-button',
      userText: '',
      provider: 'claude',
      autonomyMode,
      action: { kind: 'prepare_broll' },
    })
    expect(ack.ok).toBe(true)
    await vi.waitFor(() => expect(events.at(-1)?.phase).toBe('completed'))

    const prompt = claudeService.runAuthorizedPrompt.mock.calls[0]?.[0].prompt
    expect(prompt).toContain(project.name)
    expect(prompt).toContain('atlas_flow_plan')
    expect(prompt).not.toContain('timeline_apply_patch')
    expect(prompt).not.toContain('pode gerar')
    if (shouldQueue) {
      expect(confirm).toHaveBeenCalledOnce()
      expect(resume).not.toHaveBeenCalled()
      expect(events.at(-1)?.text).toContain('Geração registrada no Atlas Flow')
    } else {
      expect(confirm).not.toHaveBeenCalled()
      expect(resume).not.toHaveBeenCalled()
      expect(events.at(-1)?.text).toContain(`Gerar ${count} B-rolls`)
    }
  })

  it('executa pedido focado no modo grátis automático (free_auto) com todas as ferramentas MCP do Editor', async () => {
    const project = seedProject()
    let step = 0
    const completeChatWithFailover = vi.fn(async () => {
      step += 1
      if (step === 1) {
        return {
          ok: true,
          outcome: 'ok' as const,
          reasonCode: null,
          message: 'Groq respondeu.',
          providerUsed: 'groq' as const,
          modelUsed: 'qwen/qwen3.8-27b',
          content: null,
          toolCalls: [
            { id: 'c1', type: 'function' as const, function: { name: 'execute_creative_code', arguments: '{}' } },
            { id: 'c2', type: 'function' as const, function: { name: 'timeline_apply_patch', arguments: '{}' } },
          ],
          finishReason: 'tool_calls',
          inputTokens: 80,
          outputTokens: 30,
          durationMs: 250,
        }
      }
      return {
        ok: true,
        outcome: 'ok' as const,
        reasonCode: null,
        message: 'Google Gemini respondeu.',
        providerUsed: 'google' as const,
        modelUsed: 'gemini-3.8-flash',
        switchedFrom: 'groq' as const,
        content: 'Intro criada e inserida na abertura da timeline.',
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 120,
        outputTokens: 25,
        durationMs: 180,
      }
    })
    const aiModelsHub = {
      getSnapshot: vi.fn(),
      getEditorReadiness: vi.fn(() => ({ ready: true, detail: 'Modo grátis automático · 98/100 pedidos hoje (Groq → Google Gemini)' })),
      completeChat: vi.fn(),
      completeChatWithFailover,
    }
    const service = new EditorAiDirectorService({ aiModelsHub }, new EditorConversationStore(tempRoot))
    const res = await service.sendChatMessage({
      projectId: project.id,
      userText: 'Faz a intro do vídeo',
      provider: 'free_auto',
      autonomyMode: 'autonomous_direction',
    })
    expect(res.ok).toBe(true)
    expect(res.providerUsed).toBe('free_auto')
    expect(res.replyText).toContain('Intro criada')
    expect(res.toolsInvoked?.map((t) => t.toolName)).toEqual(['execute_creative_code', 'timeline_apply_patch'])
    expect(completeChatWithFailover).toHaveBeenCalledTimes(2)
  })

  it('configura supervisão de inatividade ampliada (25 min), teto de 120 min e retomada automática ao usar Antigravity com MCP no Editor', async () => {
    const project = seedProject()
    const capturedOpts: Array<{
      timeoutMs?: number
      inactivityTimeoutMs?: number
      maxWallClockMs?: number
      maxResumeAttempts?: number
      mcpServers?: Record<string, unknown>
    }> = []

    const antigravityService = {
      getStatus: () => ({
        connected: true,
        authenticated: true,
        authState: 'connected' as const,
        version: '1.6.0',
        runtimePath: 'C:/fake/agy.exe',
        message: 'Conectado',
        lastCheckedAt: new Date().toISOString(),
      }),
      runMediaStructuredPrompt: vi.fn(),
      runAgenticChatTurn: vi.fn(async (opts: {
        timeoutMs?: number
        inactivityTimeoutMs?: number
        maxWallClockMs?: number
        maxResumeAttempts?: number
        mcpServers?: Record<string, unknown>
      }) => {
        capturedOpts.push(opts)
        return {
          text: 'Intro cinematográfica aplicada na timeline.',
          conversationId: 'conv-agy-ed-1',
          modelUsed: 'gemini-4-neon-xhigh',
          tokenUsage: null,
        }
      }),
    }

    const service = new EditorAiDirectorService(
      { antigravityService },
      new EditorConversationStore(tempRoot),
    )

    const res = await service.sendChatMessage({
      projectId: project.id,
      userText: 'Faz uma edição de nível absurdo para a intro desse vídeo',
      provider: 'antigravity',
      autonomyMode: 'autonomous_direction',
    })

    expect(res.ok).toBe(true)
    expect(res.providerUsed).toBe('antigravity')
    expect(capturedOpts).toHaveLength(1)
    expect(capturedOpts[0]?.timeoutMs).toBe(120 * 60 * 1000)
    expect(capturedOpts[0]?.inactivityTimeoutMs).toBe(25 * 60 * 1000)
    expect(capturedOpts[0]?.maxWallClockMs).toBe(120 * 60 * 1000)
    expect(capturedOpts[0]?.maxResumeAttempts).toBe(1)
    expect(capturedOpts[0]?.mcpServers).toBeTruthy()
  })
})
