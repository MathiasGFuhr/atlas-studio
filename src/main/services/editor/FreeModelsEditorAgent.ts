/**
 * Executor agêntico do Editor para os modelos gratuitos (Groq e Cloudflare).
 *
 * Conecta o loop de function calling OpenAI-compatível diretamente ao Broker Central MCP
 * da sessão do Editor (`ScopedEditorMcpSession.callBrokerRpc`), dando a Groq e Cloudflare
 * acesso aos mesmos acessórios e travas de segurança de Claude, Codex e Antigravity
 * (timeline, Code Lab, Blender, tipografia, stock, Flow, prévia e inspeção visual),
 * otimizado para pedidos focados um por vez (ex.: intro, encerramento, transição, trecho).
 */
import type { ProviderTokenUsage } from '../../../shared/agents/providerTokenUsage'
import {
  AI_PROVIDERS,
  modelSupportsVision,
  type AiProviderId,
} from '../../../shared/aiModels/contracts'
import { describeMcpToolActivity } from '../../../shared/editor/agenticChatContext'
import type { AiModelsHub } from '../aiModels/AiModelsHub'
import type {
  FreeModelChatMessage,
  FreeModelToolSpec,
  FreeModelUserContentPart,
} from '../aiModels/ModelServiceManager'
import type { ScopedEditorMcpSession } from './editorMcpSession'

const DEFAULT_MAX_LLM_STEPS = 10
const MAX_COMPLETION_TOKENS = 4096
const MAX_TOOL_DESCRIPTION_CHARS = 380
const MAX_PROP_DESCRIPTION_CHARS = 160
const MAX_TOOL_RESULT_CHARS = 14_000
const MAX_IMAGES_PER_STEP = 3
const MAX_SINGLE_IMAGE_BASE64_CHARS = 650_000
const MAX_TOTAL_IMAGE_BASE64_CHARS = 1_600_000
const ALLOWED_IMAGE_MIME_RE = /^image\/(?:jpeg|jpg|png|webp)$/i

interface McpListToolEntry {
  name: string
  description?: string
  inputSchema?: Record<string, unknown>
}

interface McpContentBlock {
  type?: string
  text?: string
  data?: string
  mimeType?: string
}

export interface FreeModelsEditorTurnInput {
  aiModelsHub: Pick<AiModelsHub, 'completeChatWithFailover'>
  provider: AiProviderId | 'free_auto'
  model?: string | null
  prompt: string
  userText: string
  mcpSession: ScopedEditorMcpSession | null
  maxSteps?: number
  signal?: AbortSignal
  onProviderReady?: () => void
  onStepLabel?: (label: string) => void
  onTextDelta?: (delta: string) => void
}

export interface FreeModelsEditorTurnResult {
  text: string
  providerUsed: AiProviderId
  modelUsed: string
  tokenUsage: ProviderTokenUsage | null
  stepsExecuted: number
  aborted?: boolean
}

function compactSchemaNode(node: unknown, depth = 0): unknown {
  if (depth > 6 || node === null || typeof node !== 'object') return node
  if (Array.isArray(node)) return node.slice(0, 24).map((item) => compactSchemaNode(item, depth + 1))
  const obj = node as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(obj)) {
    if (key === '$schema' || key === '$id') continue
    if (key === 'description' && typeof value === 'string') {
      out[key] =
        value.length > MAX_PROP_DESCRIPTION_CHARS
          ? `${value.slice(0, MAX_PROP_DESCRIPTION_CHARS - 1).trimEnd()}…`
          : value
      continue
    }
    out[key] = compactSchemaNode(value, depth + 1)
  }
  return out
}

export function convertMcpToolsToOpenAi(tools: readonly McpListToolEntry[]): FreeModelToolSpec[] {
  const result: FreeModelToolSpec[] = []
  for (const tool of tools) {
    if (!tool?.name || typeof tool.name !== 'string') continue
    const rawDesc = typeof tool.description === 'string' ? tool.description.trim() : ''
    const description =
      rawDesc.length > MAX_TOOL_DESCRIPTION_CHARS
        ? `${rawDesc.slice(0, MAX_TOOL_DESCRIPTION_CHARS - 1).trimEnd()}…`
        : rawDesc
    const compacted = compactSchemaNode(tool.inputSchema ?? { type: 'object', properties: {} })
    const parameters: Record<string, unknown> =
      compacted && typeof compacted === 'object' && !Array.isArray(compacted)
        ? { type: 'object', ...(compacted as Record<string, unknown>) }
        : { type: 'object', properties: {} }
    if (!('properties' in parameters)) {
      parameters.properties = {}
    }
    result.push({
      type: 'function',
      function: {
        name: tool.name,
        ...(description ? { description } : {}),
        parameters,
      },
    })
  }
  return result
}

function pruneOlderVisionImages(messages: FreeModelChatMessage[]): void {
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]
    if (msg.role !== 'user' || !Array.isArray(msg.content)) continue
    if (!msg.content.some((part) => part.type === 'image_url')) continue
    const textParts = msg.content
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
    messages[i] = {
      role: 'user',
      content: `${textParts.join('\n') || 'Quadros de inspeção visual.'} [Imagens de passo anterior compactadas para economizar cota.]`,
    }
  }
}

function truncateToolText(text: string): string {
  if (text.length <= MAX_TOOL_RESULT_CHARS) return text
  return (
    `${text.slice(0, MAX_TOOL_RESULT_CHARS)}\n` +
    `[Saída truncada em ${MAX_TOOL_RESULT_CHARS} caracteres para caber na cota gratuita. ` +
    'Se precisar de mais detalhes, use detail="compact" ou filtre por rangeStartSec/rangeEndSec.]'
  )
}

function buildFreeModeSystemPrompt(prompt: string, provider: AiProviderId | 'free_auto'): string {
  const providerName = provider === 'free_auto' ? 'Rodízio automático gratuito' : AI_PROVIDERS[provider].name
  return [
    prompt,
    '',
    `MODO GRÁTIS ATIVO (${providerName} — um pedido focado por vez):`,
    '- Você tem acesso às mesmas ferramentas do Editor (timeline, Remotion, Code Lab, Blender, tipografia, stock, prévia, revisão e Atlas Flow) via chamadas nativas de função.',
    '- Combine leituras independentes em paralelo na mesma resposta para economizar pedidos da cota diária gratuita.',
    '- Ao ler a timeline, prefira `get_timeline` com `detail: "compact"` e filtre `rangeStartSec`/`rangeEndSec` quando trabalhar em um trecho específico (como intro ou encerramento).',
    '- Execute integralmente o pedido focado deste turno (por exemplo: criar a intro, legenda cinética ou trecho editado no `render_remotion_video` ou `execute_creative_code` e já posicioná-lo na timeline com `timeline_apply_patch`).',
    '- Se o usuário pedir para editar um clipe inteiro de vários minutos de uma só vez no modo grátis, execute a primeira entrega de maior impacto ou proponha fazer por partes (intro, verso/refrão, encerramento) para caber no limite diário gratuito.',
  ].join('\n')
}

export async function runFreeModelsEditorTurn(
  input: FreeModelsEditorTurnInput,
): Promise<FreeModelsEditorTurnResult> {
  const maxSteps = Math.max(1, Math.min(20, Math.floor(input.maxSteps ?? DEFAULT_MAX_LLM_STEPS)))
  const requestedModel = input.model?.trim() || null
  let activeProvider: AiProviderId | null = input.provider === 'free_auto' ? null : input.provider
  let activeModel =
    requestedModel ||
    (activeProvider ? AI_PROVIDERS[activeProvider].defaultEditorModel : AI_PROVIDERS.groq.defaultEditorModel)

  let openAiTools: FreeModelToolSpec[] = []
  let rpcId = 1

  if (input.mcpSession?.attached && typeof input.mcpSession.callBrokerRpc === 'function') {
    const listRes = await input.mcpSession.callBrokerRpc(
      { jsonrpc: '2.0', id: rpcId++, method: 'tools/list' },
      input.signal,
    )
    const rawTools = (listRes.result as { tools?: McpListToolEntry[] } | undefined)?.tools
    if (Array.isArray(rawTools)) {
      openAiTools = convertMcpToolsToOpenAi(rawTools)
    }
  }

  const messages: FreeModelChatMessage[] = [
    { role: 'system', content: buildFreeModeSystemPrompt(input.prompt, input.provider) },
    { role: 'user', content: input.userText.trim() || 'Execute o pedido da conversa atual.' },
  ]

  let reportedAnyTokens = false
  let totalInputTokens = 0
  let totalOutputTokens = 0
  let stepsExecuted = 0
  let disableToolsNextStep = false
  let executedAnyTool = false
  let signaledReady = false

  const buildTokenUsage = (): ProviderTokenUsage | null =>
    reportedAnyTokens
      ? {
          inputTokens: totalInputTokens,
          outputTokens: totalOutputTokens,
          cachedInputTokens: null,
          cacheWriteTokens: null,
          reasoningTokens: null,
          totalTokens: totalInputTokens + totalOutputTokens,
        }
      : null

  const onProviderSwitched = (info: { from: AiProviderId; to: AiProviderId; reason: string }) => {
    input.onStepLabel?.(
      `${AI_PROVIDERS[info.from].name} (${info.reason}) → continuando com ${AI_PROVIDERS[info.to].name}`,
    )
  }

  for (let step = 1; step <= maxSteps; step += 1) {
    if (input.signal?.aborted) {
      return {
        text: '',
        providerUsed: activeProvider ?? 'groq',
        modelUsed: activeModel,
        tokenUsage: buildTokenUsage(),
        stepsExecuted,
        aborted: true,
      }
    }

    if (!signaledReady) {
      signaledReady = true
      input.onProviderReady?.()
    }

    const useTools = !disableToolsNextStep && openAiTools.length > 0
    const preferredProvider: AiProviderId | 'free_auto' = activeProvider ?? input.provider
    const modelForPreferred =
      preferredProvider === 'free_auto'
        ? null
        : step === 1
          ? requestedModel
          : activeModel

    const completion = await input.aiModelsHub.completeChatWithFailover({
      preferredProvider,
      model: modelForPreferred,
      taskId: step === 1 ? 'editor.chat' : 'editor.tool_step',
      dataClass: 'internal',
      messages,
      maxTokens: MAX_COMPLETION_TOKENS,
      ...(useTools ? { tools: openAiTools, toolChoice: 'auto' as const } : {}),
      temperature: 0.25,
      signal: input.signal,
      onProviderSwitched,
    })

    stepsExecuted += 1
    activeProvider = completion.providerUsed
    activeModel = completion.modelUsed || activeModel

    if (completion.inputTokens !== null || completion.outputTokens !== null) {
      reportedAnyTokens = true
      totalInputTokens += completion.inputTokens ?? 0
      totalOutputTokens += completion.outputTokens ?? 0
    }

    if (completion.aborted || input.signal?.aborted) {
      return {
        text: completion.content?.trim() ?? '',
        providerUsed: activeProvider,
        modelUsed: activeModel,
        tokenUsage: buildTokenUsage(),
        stepsExecuted,
        aborted: true,
      }
    }

    if (!completion.ok) {
      const partialNote = executedAnyTool
        ? ' As alterações já executadas antes da interrupção foram preservadas na timeline.'
        : ''
      throw new Error(`${completion.message}${partialNote}`)
    }

    if (completion.toolCalls.length === 0) {
      const finalText = (completion.content ?? '').trim()
      if (finalText) input.onTextDelta?.(finalText)
      return {
        text: finalText,
        providerUsed: activeProvider,
        modelUsed: activeModel,
        tokenUsage: buildTokenUsage(),
        stepsExecuted,
      }
    }

    // Há chamadas de ferramenta: registra resposta da IA e executa cada ferramenta no Broker Central.
    messages.push({
      role: 'assistant',
      content: completion.content,
      tool_calls: completion.toolCalls,
    })

    pruneOlderVisionImages(messages)

    const stepVisionParts: FreeModelUserContentPart[] = []
    let stepImageBase64Chars = 0
    let stepImageCount = 0
    const canAttachVision = modelSupportsVision(activeProvider, activeModel)

    for (const call of completion.toolCalls) {
      if (input.signal?.aborted) {
        return {
          text: '',
          providerUsed: activeProvider,
          modelUsed: activeModel,
          tokenUsage: buildTokenUsage(),
          stepsExecuted,
          aborted: true,
        }
      }

      const toolName = call.function.name
      input.onStepLabel?.(describeMcpToolActivity(toolName))

      let parsedArgs: Record<string, unknown> | null = null
      const rawArgs = call.function.arguments?.trim() || '{}'
      try {
        const parsed = JSON.parse(rawArgs) as unknown
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          parsedArgs = parsed as Record<string, unknown>
        }
      } catch {
        parsedArgs = null
      }

      if (!parsedArgs) {
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: toolName,
          content: JSON.stringify({
            status: 'fatal_error',
            error: {
              code: 'INVALID_TOOL_ARGUMENTS_JSON',
              message: 'Os argumentos enviados para a ferramenta não formam um objeto JSON válido. Corrija e tente novamente.',
            },
          }),
        })
        continue
      }

      if (!input.mcpSession?.callBrokerRpc) {
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name: toolName,
          content: JSON.stringify({
            status: 'fatal_error',
            error: { code: 'BROKER_UNAVAILABLE', message: 'Broker MCP indisponível nesta sessão.' },
          }),
        })
        disableToolsNextStep = true
        continue
      }

      executedAnyTool = true
      let toolText = ''
      try {
        const rpcRes = await input.mcpSession.callBrokerRpc(
          {
            jsonrpc: '2.0',
            id: rpcId++,
            method: 'tools/call',
            params: { name: toolName, arguments: parsedArgs },
          },
          input.signal,
        )

        if (rpcRes.error) {
          toolText = JSON.stringify({
            status: 'fatal_error',
            error: { code: String(rpcRes.error.code), message: rpcRes.error.message },
          })
        } else {
          const resultObj = rpcRes.result as
            | { isError?: boolean; content?: McpContentBlock[]; structuredContent?: Record<string, unknown> }
            | undefined
          const blocks = Array.isArray(resultObj?.content) ? resultObj.content : []
          const texts: string[] = []
          for (const block of blocks) {
            if (block.type === 'text' && typeof block.text === 'string') {
              texts.push(block.text)
            } else if (
              canAttachVision &&
              block.type === 'image' &&
              typeof block.data === 'string' &&
              typeof block.mimeType === 'string' &&
              ALLOWED_IMAGE_MIME_RE.test(block.mimeType) &&
              stepImageCount < MAX_IMAGES_PER_STEP &&
              block.data.length <= MAX_SINGLE_IMAGE_BASE64_CHARS &&
              stepImageBase64Chars + block.data.length <= MAX_TOTAL_IMAGE_BASE64_CHARS
            ) {
              stepImageCount += 1
              stepImageBase64Chars += block.data.length
              stepVisionParts.push({
                type: 'image_url',
                image_url: { url: `data:${block.mimeType};base64,${block.data}` },
              })
            }
          }
          toolText = texts.join('\n') || JSON.stringify(resultObj?.structuredContent ?? { status: 'ok' })

          if (
            toolText.includes('SESSION_TOOL_CALL_LIMIT_EXCEEDED') ||
            toolText.includes('SESSION_TOOL_LOOP_DETECTED')
          ) {
            disableToolsNextStep = true
          }
        }
      } catch (err) {
        if (input.signal?.aborted) {
          return {
            text: '',
            providerUsed: activeProvider,
            modelUsed: activeModel,
            tokenUsage: buildTokenUsage(),
            stepsExecuted,
            aborted: true,
          }
        }
        toolText = JSON.stringify({
          status: 'fatal_error',
          error: {
            code: 'TOOL_EXECUTION_FAILED',
            message: err instanceof Error ? err.message : String(err),
          },
        })
      }

      messages.push({
        role: 'tool',
        tool_call_id: call.id,
        name: toolName,
        content: truncateToolText(toolText),
      })
    }

    if (stepVisionParts.length > 0) {
      messages.push({
        role: 'user',
        content: [
          {
            type: 'text',
            text: `Quadros visuais retornados pelas ferramentas deste passo (${stepVisionParts.length} imagem(ns)) para você inspecionar e continuar o pedido.`,
          },
          ...stepVisionParts,
        ],
      })
    }
  }

  // Atingiu o teto de passos do modo grátis: faz 1 fechamento curto sem ferramentas para resumir o que foi feito.
  pruneOlderVisionImages(messages)
  messages.push({
    role: 'user',
    content:
      'Você atingiu o limite de passos deste turno no modo grátis. Responda agora ao usuário em português resumindo claramente o que já foi executado na timeline e o que pode ser pedido no próximo comando, se faltar algo.',
  })

  const wrapUp = await input.aiModelsHub.completeChatWithFailover({
    preferredProvider: activeProvider ?? input.provider,
    model: activeProvider ? activeModel : null,
    taskId: 'editor.chat',
    dataClass: 'internal',
    messages,
    maxTokens: 1024,
    temperature: 0.25,
    signal: input.signal,
    onProviderSwitched,
  })
  stepsExecuted += 1
  activeProvider = wrapUp.providerUsed
  if (wrapUp.inputTokens !== null || wrapUp.outputTokens !== null) {
    reportedAnyTokens = true
    totalInputTokens += wrapUp.inputTokens ?? 0
    totalOutputTokens += wrapUp.outputTokens ?? 0
  }
  const summaryText =
    (wrapUp.ok && wrapUp.content?.trim()) ||
    'Executei as etapas possíveis neste turno do modo grátis. Confira a timeline e peça o próximo ajuste se quiser continuar.'
  input.onTextDelta?.(summaryText)
  return {
    text: summaryText,
    providerUsed: activeProvider,
    modelUsed: wrapUp.modelUsed || activeModel,
    tokenUsage: buildTokenUsage(),
    stepsExecuted,
  }
}
