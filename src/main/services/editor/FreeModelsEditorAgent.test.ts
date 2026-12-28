import { describe, expect, it, vi } from 'vitest'
import type { FreeModelFailoverCompletionInput, FreeModelCompletionResult } from '../aiModels/AiModelsHub'
import type { ScopedEditorMcpSession } from './editorMcpSession'
import { convertMcpToolsToOpenAi, runFreeModelsEditorTurn } from './FreeModelsEditorAgent'

function okCompletion(partial: Partial<FreeModelCompletionResult> = {}): FreeModelCompletionResult {
  return {
    ok: true,
    outcome: 'ok',
    reasonCode: null,
    message: 'Groq respondeu.',
    providerUsed: 'groq',
    modelUsed: 'qwen/qwen3.8-27b',
    content: null,
    toolCalls: [],
    finishReason: 'stop',
    inputTokens: 100,
    outputTokens: 40,
    durationMs: 320,
    ...partial,
  }
}

describe('FreeModelsEditorAgent', () => {
  it('converte ferramentas MCP para OpenAI removendo $schema e compactando descrições', () => {
    const converted = convertMcpToolsToOpenAi([
      {
        name: 'execute_creative_code',
        description: 'A'.repeat(500),
        inputSchema: {
          $schema: 'http://json-schema.org/draft-07/schema#',
          type: 'object',
          properties: {
            htmlSource: { type: 'string', description: 'B'.repeat(240) },
          },
          required: ['htmlSource'],
        },
      },
    ])
    expect(converted).toHaveLength(1)
    expect(converted[0].function.name).toBe('execute_creative_code')
    expect(converted[0].function.description!.length).toBeLessThanOrEqual(380)
    expect(converted[0].function.parameters).not.toHaveProperty('$schema')
    const prop = (converted[0].function.parameters.properties as Record<string, { description: string }>).htmlSource
    expect(prop.description.length).toBeLessThanOrEqual(160)
  })

  it('executa loop completo de ferramentas com Code Lab, visão de prévia, compactação de imagens e timeline_apply_patch', async () => {
    const callsSeen: FreeModelFailoverCompletionInput[] = []
    const completeChatWithFailover = vi.fn(async (input: FreeModelFailoverCompletionInput) => {
      callsSeen.push(structuredClone({ ...input, onProviderSwitched: undefined }))
      if (callsSeen.length === 1) {
        return okCompletion({
          toolCalls: [
            { id: 't1', type: 'function', function: { name: 'execute_creative_code', arguments: '{"title":"Intro"}' } },
          ],
          finishReason: 'tool_calls',
        })
      }
      if (callsSeen.length === 2) {
        // Simula troca automática de Groq para Cloudflare no meio do turno!
        input.onProviderSwitched?.({ from: 'groq', to: 'cloudflare', reason: 'limite diário do Atlas atingido' })
        return okCompletion({
          providerUsed: 'cloudflare',
          modelUsed: '@cf/qwen/qwen3.8-27b',
          switchedFrom: 'groq',
          toolCalls: [
            { id: 't2', type: 'function', function: { name: 'timeline_apply_patch', arguments: '{"operations":[]}' } },
          ],
          finishReason: 'tool_calls',
        })
      }
      return okCompletion({
        providerUsed: 'cloudflare',
        modelUsed: '@cf/qwen/qwen3.8-27b',
        content: 'Pronto! Criei a intro no Code Lab e coloquei na abertura da timeline.',
      })
    })

    const callBrokerRpc = vi.fn(async (req: { method: string; params?: Record<string, unknown> }) => {
      if (req.method === 'tools/list') {
        return {
          jsonrpc: '2.0' as const,
          id: 1,
          result: {
            tools: [
              { name: 'execute_creative_code', description: 'Cria animação original.', inputSchema: { type: 'object', properties: { title: { type: 'string' } } } },
              { name: 'timeline_apply_patch', description: 'Edita a timeline.', inputSchema: { type: 'object', properties: { operations: { type: 'array' } } } },
            ],
          },
        }
      }
      if (req.params?.name === 'execute_creative_code') {
        return {
          jsonrpc: '2.0' as const,
          id: 2,
          result: {
            isError: false,
            content: [
              { type: 'text', text: JSON.stringify({ status: 'ok', data: { editorAssetId: 'asset-intro-1' } }) },
              { type: 'image', data: 'AQIDBA==', mimeType: 'image/jpeg' },
            ],
          },
        }
      }
      return {
        jsonrpc: '2.0' as const,
        id: 3,
        result: {
          isError: false,
          content: [{ type: 'text', text: JSON.stringify({ status: 'ok', data: { version: 4 } }) }],
        },
      }
    })

    const mcpSession = {
      attached: true,
      serverName: 'atlas_editor',
      mcpConfigPath: null,
      mcpServers: null,
      exposedTools: ['execute_creative_code', 'timeline_apply_patch'],
      reason: null,
      callBrokerRpc,
      getToolExecutions: () => [],
      buildTelemetry: () => ({ attached: true, serverName: 'atlas_editor', exposedToolsCount: 2, exposedToolsSample: [], invokedTools: [], reason: null }),
      cleanup: () => undefined,
    } satisfies ScopedEditorMcpSession

    const labels: string[] = []
    const deltas: string[] = []
    const res = await runFreeModelsEditorTurn({
      aiModelsHub: { completeChatWithFailover },
      provider: 'free_auto',
      prompt: 'Contexto base do editor',
      userText: 'Faz a intro do vídeo',
      mcpSession,
      onStepLabel: (label) => labels.push(label),
      onTextDelta: (delta) => deltas.push(delta),
    })

    expect(res.text).toContain('Criei a intro')
    expect(res.providerUsed).toBe('cloudflare')
    expect(res.modelUsed).toBe('@cf/qwen/qwen3.8-27b')
    expect(res.stepsExecuted).toBe(3)
    expect(res.tokenUsage).toEqual({
      inputTokens: 300,
      outputTokens: 120,
      cachedInputTokens: null,
      cacheWriteTokens: null,
      reasoningTokens: null,
      totalTokens: 420,
    })
    expect(labels.some((l) => l.includes('Groq') && l.includes('Cloudflare'))).toBe(true)
    expect(deltas).toEqual([res.text])

    // Passo 2 recebeu a imagem retornada pelo Code Lab em mensagem user multimodal
    const step2Msgs = callsSeen[1].messages
    const visionMsgStep2 = step2Msgs.find((m) => m.role === 'user' && Array.isArray(m.content))
    expect(visionMsgStep2).toBeTruthy()
    // Passo 3 compactou a imagem antiga para não acumular cota
    const step3Msgs = callsSeen[2].messages
    const visionMsgStep3 = step3Msgs.find((m) => m.role === 'user' && Array.isArray(m.content))
    expect(visionMsgStep3).toBeUndefined()
  })

  it('recupera de argumentos JSON inválidos da IA sem derrubar o turno', async () => {
    const callsSeen: FreeModelFailoverCompletionInput[] = []
    const completeChatWithFailover = vi.fn(async (input: FreeModelFailoverCompletionInput) => {
      callsSeen.push(structuredClone({ ...input, onProviderSwitched: undefined }))
      if (callsSeen.length === 1) {
        return okCompletion({
          providerUsed: 'cloudflare',
          modelUsed: '@cf/qwen/qwen3.8-27b',
          toolCalls: [{ id: 'bad1', type: 'function', function: { name: 'get_timeline', arguments: '{invalido' } }],
          finishReason: 'tool_calls',
        })
      }
      return okCompletion({ providerUsed: 'cloudflare', modelUsed: '@cf/qwen/qwen3.8-27b', content: 'Corrigido, timeline conferida.' })
    })
    const callBrokerRpc = vi.fn(async () => ({
      jsonrpc: '2.0' as const,
      id: 1,
      result: { tools: [{ name: 'get_timeline', description: 'Lê timeline', inputSchema: { type: 'object', properties: {} } }] },
    }))
    const mcpSession = {
      attached: true,
      serverName: 'atlas_editor',
      mcpConfigPath: null,
      mcpServers: null,
      exposedTools: ['get_timeline'],
      reason: null,
      callBrokerRpc,
      getToolExecutions: () => [],
      buildTelemetry: () => ({ attached: true, serverName: 'atlas_editor', exposedToolsCount: 1, exposedToolsSample: [], invokedTools: [], reason: null }),
      cleanup: () => undefined,
    } satisfies ScopedEditorMcpSession

    const res = await runFreeModelsEditorTurn({
      aiModelsHub: { completeChatWithFailover },
      provider: 'cloudflare',
      prompt: 'Sistema',
      userText: 'Olha a timeline',
      mcpSession,
    })

    expect(res.text).toBe('Corrigido, timeline conferida.')
    const toolErrMsg = callsSeen[1].messages.find((m) => m.role === 'tool')
    expect(toolErrMsg && toolErrMsg.role === 'tool' ? toolErrMsg.content : '').toContain('INVALID_TOOL_ARGUMENTS_JSON')
  })

  it('omite imagens para modelo sem visão e respeita cancelamento por AbortSignal', async () => {
    const callsSeen: FreeModelFailoverCompletionInput[] = []
    const completeChatWithFailover = vi.fn(async (input: FreeModelFailoverCompletionInput) => {
      callsSeen.push(structuredClone({ ...input, onProviderSwitched: undefined }))
      if (callsSeen.length === 1) {
        return okCompletion({
          providerUsed: 'groq',
          modelUsed: 'openai/gpt-oss-20b',
          toolCalls: [{ id: 't1', type: 'function', function: { name: 'inspect_render', arguments: '{}' } }],
        })
      }
      return okCompletion({ providerUsed: 'groq', modelUsed: 'openai/gpt-oss-20b', content: 'Análise concluída pelos sinais técnicos.' })
    })
    const callBrokerRpc = vi.fn(async (req: { method: string }) => {
      if (req.method === 'tools/list') {
        return { jsonrpc: '2.0' as const, id: 1, result: { tools: [{ name: 'inspect_render', description: 'Inspeciona', inputSchema: { type: 'object', properties: {} } }] } }
      }
      return {
        jsonrpc: '2.0' as const,
        id: 2,
        result: {
          content: [
            { type: 'text', text: '{"status":"ok","decodeOk":true}' },
            { type: 'image', data: 'AQIDBA==', mimeType: 'image/jpeg' },
          ],
        },
      }
    })
    const mcpSession = {
      attached: true,
      serverName: 'atlas_editor',
      mcpConfigPath: null,
      mcpServers: null,
      exposedTools: ['inspect_render'],
      reason: null,
      callBrokerRpc,
      getToolExecutions: () => [],
      buildTelemetry: () => ({ attached: true, serverName: 'atlas_editor', exposedToolsCount: 1, exposedToolsSample: [], invokedTools: [], reason: null }),
      cleanup: () => undefined,
    } satisfies ScopedEditorMcpSession

    const res = await runFreeModelsEditorTurn({
      aiModelsHub: { completeChatWithFailover },
      provider: 'groq',
      model: 'openai/gpt-oss-20b',
      prompt: 'Sistema',
      userText: 'Revise o render',
      mcpSession,
    })
    expect(res.text).toContain('sinais técnicos')
    expect(callsSeen[1].messages.some((m) => m.role === 'user' && Array.isArray(m.content))).toBe(false)

    const ac = new AbortController()
    ac.abort()
    const cancelled = await runFreeModelsEditorTurn({
      aiModelsHub: { completeChatWithFailover },
      provider: 'groq',
      prompt: 'Sistema',
      userText: 'Cancela',
      mcpSession: null,
      signal: ac.signal,
    })
    expect(cancelled.aborted).toBe(true)
  })
})
