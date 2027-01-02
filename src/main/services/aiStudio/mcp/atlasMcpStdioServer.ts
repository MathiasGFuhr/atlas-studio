import type { Readable, Writable } from 'node:stream'
import { AtlasToolsExecutor, type ExecutionAuthContext } from '../AtlasToolsExecutor'
import {
  defaultCreativeToolkitService,
  type CreativeMcpExtensionProvider,
} from '../../creativeEngine/CreativeToolkitService'
import { createCreativeRuntimeMcpExtension } from '../../creativeRuntime/CreativeRuntimeMcpExtension'
import { serializeBoundedStdioJsonRpcLine } from './stdioProxy'

const INLINE_IMAGE_DATA_URL_RX = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{256,}/g
const OMITTED_INLINE_IMAGE_NOTE = '[omitted inline image data URL; inspect previewFramePath or mcpImages]'

function stripInlineImageDataUrls<T>(value: T, depth = 0): T {
  if (depth > 16 || value === null || value === undefined) return value
  if (typeof value === 'string') {
    if (value.length < 280 || !value.includes('data:image/')) return value
    return value.replace(INLINE_IMAGE_DATA_URL_RX, OMITTED_INLINE_IMAGE_NOTE) as T
  }
  if (Array.isArray(value)) {
    let changed = false
    const next = value.map((item) => {
      const sanitized = stripInlineImageDataUrls(item, depth + 1)
      if (sanitized !== item) changed = true
      return sanitized
    })
    return (changed ? next : value) as T
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>
    let changed = false
    const next: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(obj)) {
      const sanitized = stripInlineImageDataUrls(v, depth + 1)
      if (sanitized !== v) changed = true
      next[k] = sanitized
    }
    return (changed ? next : value) as T
  }
  return value
}

export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

export interface McpAuditEvent {
  ts: string
  direction: 'request' | 'response'
  latencyMs?: number
  payload: unknown
}

export const ATLAS_MCP_PROTOCOL_VERSION = '2025-03-26'

/**
 * Servidor MCP local sobre Stdio (JSON-RPC 2.0, newline-delimited conforme especificação MCP),
 * expondo o catálogo tipado do `AtlasToolsExecutor` para o Antigravity sem expor portas externas.
 */
export class AtlasMcpStdioServer {
  private readonly extensions: CreativeMcpExtensionProvider[]

  constructor(
    private readonly executor: AtlasToolsExecutor = new AtlasToolsExecutor(),
    private readonly hooks?: {
      authContext?: ExecutionAuthContext
      extensions?: CreativeMcpExtensionProvider[]
      onAfterToolCall?: (toolName: string) => void | Promise<void>
      onAuditEvent?: (event: McpAuditEvent) => void
    },
  ) {
    this.extensions = hooks?.extensions ?? [
      defaultCreativeToolkitService.createMcpExtension(),
      createCreativeRuntimeMcpExtension(),
    ]
  }

  listAllDescriptors() {
    return [
      ...this.executor.listDescriptors(),
      ...this.extensions.flatMap((ext) => ext.listDescriptors()),
    ]
  }

  async handleMessage(msg: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const startedAt = Date.now()
    this.hooks?.onAuditEvent?.({
      ts: new Date(startedAt).toISOString(),
      direction: 'request',
      payload: msg,
    })

    if (!msg || typeof msg !== 'object' || typeof msg.method !== 'string') {
      const invalid: JsonRpcResponse = {
        jsonrpc: '2.0',
        id: msg?.id ?? null,
        error: { code: -32600, message: 'Invalid JSON-RPC request' },
      }
      this.hooks?.onAuditEvent?.({
        ts: new Date().toISOString(),
        direction: 'response',
        latencyMs: Date.now() - startedAt,
        payload: invalid,
      })
      return invalid
    }

    // Notificações JSON-RPC (sem id) não recebem resposta
    if (msg.id === undefined) {
      return null
    }

    let response: JsonRpcResponse
    try {
      if (msg.method === 'initialize') {
        const requestedVersion =
          typeof msg.params?.protocolVersion === 'string'
            ? msg.params.protocolVersion
            : ATLAS_MCP_PROTOCOL_VERSION
        response = {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: requestedVersion,
            capabilities: {
              tools: { listChanged: false },
            },
            serverInfo: {
              name: 'atlas-ai-studio-mcp',
              version: '2.0.0',
            },
          },
        }
      } else if (msg.method === 'ping') {
        response = { jsonrpc: '2.0', id: msg.id, result: {} }
      } else if (msg.method === 'tools/list') {
        const tools = this.listAllDescriptors().map((d) => ({
          name: d.name,
          description: d.description,
          inputSchema: d.inputJsonSchema,
          annotations: {
            readOnlyHint: d.readOnly,
            destructiveHint: d.paidExternal,
            idempotentHint: d.readOnly,
            openWorldHint: d.paidExternal,
          },
        }))
        response = {
          jsonrpc: '2.0',
          id: msg.id,
          result: { tools },
        }
      } else if (msg.method === 'tools/call') {
        const name = typeof msg.params?.name === 'string' ? msg.params.name.trim() : ''
        const args = msg.params?.arguments ?? {}
        if (!name) {
          response = {
            jsonrpc: '2.0',
            id: msg.id,
            error: { code: -32602, message: 'Missing tool name in tools/call' },
          }
        } else {
          const extHandler = this.extensions.find((ext) => ext.canHandle(name))
          const envelope = extHandler
            ? await extHandler.execute(name, args, this.hooks?.authContext)
            : await this.executor.execute(name, args, this.hooks?.authContext)
          await this.hooks?.onAfterToolCall?.(name)
          const isError =
            envelope.status === 'fatal_error' ||
            envelope.status === 'retryable_error' ||
            envelope.status === 'conflict' ||
            envelope.status === 'needs_approval' ||
            envelope.status === 'auth_expired'
          const mcpImages = Array.isArray(envelope.mcpImages) ? envelope.mcpImages : []
          const rawSanitizedEnvelope =
            mcpImages.length > 0
              ? {
                  ...envelope,
                  mcpImages: undefined,
                  imageAttachmentsCount: mcpImages.length,
                }
              : envelope
          const sanitizedEnvelope = stripInlineImageDataUrls(rawSanitizedEnvelope)
          const contentBlocks: Array<
            | { type: 'text'; text: string }
            | { type: 'image'; data: string; mimeType: string }
          > = [
            {
              type: 'text',
              text: JSON.stringify(sanitizedEnvelope),
            },
          ]
          for (const img of mcpImages) {
            if (img?.dataBase64 && img?.mimeType) {
              contentBlocks.push({
                type: 'image',
                data: img.dataBase64,
                mimeType: img.mimeType,
              })
            }
          }
          response = {
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              isError,
              content: contentBlocks,
              structuredContent: sanitizedEnvelope,
            },
          }
        }
      } else {
        response = {
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32601, message: `Method not found: ${msg.method}` },
        }
      }
    } catch (error) {
      response = {
        jsonrpc: '2.0',
        id: msg.id,
        error: {
          code: -32603,
          message: error instanceof Error ? error.message : String(error),
        },
      }
    }

    this.hooks?.onAuditEvent?.({
      ts: new Date().toISOString(),
      direction: 'response',
      latencyMs: Date.now() - startedAt,
      payload: response,
    })
    return response
  }

  attachStreams(input: Readable, output: Writable): () => void {
    let buffer = ''
    let chain = Promise.resolve()

    const onData = (chunk: Buffer | string) => {
      buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      let newlineIdx = buffer.indexOf('\n')
      while (newlineIdx >= 0) {
        const line = buffer.slice(0, newlineIdx).trim()
        buffer = buffer.slice(newlineIdx + 1)
        newlineIdx = buffer.indexOf('\n')
        if (!line || line.startsWith('Content-Length:')) continue

        // Serializa execução para evitar corrida de escrita no SQLite em lote de tool calls simultâneos
        chain = chain.then(async () => {
          try {
            const parsed = JSON.parse(line) as JsonRpcRequest
            const response = await this.handleMessage(parsed)
            if (response) {
              output.write(`${serializeBoundedStdioJsonRpcLine(response)}\n`)
            }
          } catch {
            output.write(
              `${JSON.stringify({
                jsonrpc: '2.0',
                id: null,
                error: { code: -32700, message: 'Parse error' },
              })}\n`,
            )
          }
        })
      }
    }
    input.on('data', onData)
    return () => {
      input.off('data', onData)
    }
  }
}
