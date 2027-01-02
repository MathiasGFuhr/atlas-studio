import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import type { Readable, Writable } from 'node:stream'
import util from 'node:util'

export interface LiteJsonRpcRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export interface LiteJsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

export function redirectConsoleToStderr(): void {
  const writeErr = (...args: unknown[]) => {
    process.stderr.write(`${util.format(...args)}\n`)
  }
  console.log = writeErr
  console.info = writeErr
  console.warn = writeErr
}

const DEFAULT_BROKER_RPC_TIMEOUT_MS = 360_000
const LONG_RENDER_BROKER_RPC_TIMEOUT_MS = 1_500_000

/**
 * Acima deste limiar, o transporte stdio omite a cópia duplicada `result.structuredContent`
 * quando `result.content` já traz o JSON textual (evitando dobrar o tamanho da linha JSON-RPC).
 */
export const STDIO_DEDUP_STRUCTURED_CONTENT_THRESHOLD_BYTES = 32 * 1024

/**
 * Teto conservador por linha JSON-RPC no transporte stdio (~900 KiB), ficando abaixo do limite
 * de 1 MiB / 4 MiB de clientes MCP stdio (`agy`, Go/Rust) para nunca derrubar a conexão.
 */
export const DEFAULT_MAX_STDIO_JSONRPC_LINE_BYTES = 900 * 1024

const INLINE_IMAGE_DATA_URL_RX = /data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{256,}/g

export function resolveMaxStdioJsonRpcLineBytes(overrideBytes?: number): number {
  if (typeof overrideBytes === 'number' && Number.isFinite(overrideBytes) && overrideBytes >= 1024) {
    return Math.floor(overrideBytes)
  }
  const fromEnv = Number(process.env.ATLAS_MCP_MAX_STDIO_LINE_BYTES ?? '')
  if (Number.isFinite(fromEnv) && fromEnv >= 64 * 1024) {
    return Math.floor(fromEnv)
  }
  return DEFAULT_MAX_STDIO_JSONRPC_LINE_BYTES
}

function scrubInlineImageDataUrlsInText(text: string): string {
  return text.replace(
    INLINE_IMAGE_DATA_URL_RX,
    '[omitted inline image data URL; inspect previewFramePath or mcpImages]',
  )
}

/**
 * Serializa uma linha JSON-RPC para transporte stdio respeitando o teto seguro de bytes:
 * 1. Em payloads > 32 KiB, remove `structuredContent` duplicado quando `content` já tem texto.
 * 2. Se ainda exceder o teto, remove `data:image/...;base64,...` inline acidental de blocos text.
 * 3. Se ainda exceder, descarta blocos `{ type: 'image' }` excedentes a partir do fim,
 *    preservando os caminhos em disco e registrando `mcpTransportNotice`.
 * 4. Em último caso, devolve um envelope `MCP_STDIO_FRAME_TOO_LARGE` compacto com o mesmo `id`
 *    para nunca estourar o frame nem derrubar a sessão MCP.
 */
export function serializeBoundedStdioJsonRpcLine(payload: unknown, maxLineBytes?: number): string {
  const limitBytes = resolveMaxStdioJsonRpcLineBytes(maxLineBytes)
  let line = JSON.stringify(payload)
  const originalBytes = Buffer.byteLength(line, 'utf8')
  if (originalBytes <= Math.min(STDIO_DEDUP_STRUCTURED_CONTENT_THRESHOLD_BYTES, limitBytes)) {
    return line
  }

  const rpc =
    payload && typeof payload === 'object' && !Array.isArray(payload)
      ? (payload as Record<string, unknown>)
      : null
  const resultObj =
    rpc?.result && typeof rpc.result === 'object' && !Array.isArray(rpc.result)
      ? (rpc.result as Record<string, unknown>)
      : null

  let candidate: Record<string, unknown> | null = rpc ? { ...rpc } : null
  let candidateResult: Record<string, unknown> | null = resultObj ? { ...resultObj } : null

  const hasTextContent =
    Array.isArray(candidateResult?.content) &&
    candidateResult.content.some(
      (block) =>
        block &&
        typeof block === 'object' &&
        (block as { type?: unknown }).type === 'text' &&
        typeof (block as { text?: unknown }).text === 'string' &&
        (block as { text: string }).text.length > 0,
    )

  // Etapa 1: remove duplicação de structuredContent em respostas > 32 KiB
  if (candidate && candidateResult && hasTextContent && 'structuredContent' in candidateResult) {
    delete candidateResult.structuredContent
    candidate.result = candidateResult
    line = JSON.stringify(candidate)
    if (Buffer.byteLength(line, 'utf8') <= limitBytes) {
      return line
    }
  } else if (Buffer.byteLength(line, 'utf8') <= limitBytes) {
    return line
  }

  // Etapa 2: remove data:image/...;base64,... inline acidental nos blocos de texto
  if (candidate && candidateResult && Array.isArray(candidateResult.content)) {
    let scrubbed = false
    const nextContent = candidateResult.content.map((block) => {
      if (
        block &&
        typeof block === 'object' &&
        (block as { type?: unknown }).type === 'text' &&
        typeof (block as { text?: unknown }).text === 'string'
      ) {
        const origText = (block as { text: string }).text
        const cleanedText = scrubInlineImageDataUrlsInText(origText)
        if (cleanedText !== origText) {
          scrubbed = true
          return { ...(block as Record<string, unknown>), text: cleanedText }
        }
      }
      return block
    })
    if (scrubbed) {
      candidateResult = { ...candidateResult, content: nextContent }
      candidate.result = candidateResult
      line = JSON.stringify(candidate)
      if (Buffer.byteLength(line, 'utf8') <= limitBytes) {
        return line
      }
    }
  }

  // Etapa 3: descarta blocos de imagem excedentes a partir do fim, mantendo metadados e caminhos
  if (candidate && candidateResult && Array.isArray(candidateResult.content)) {
    const workingContent = [...candidateResult.content]
    let omittedImages = 0
    while (Buffer.byteLength(line, 'utf8') > limitBytes) {
      let lastImgIdx = -1
      for (let i = workingContent.length - 1; i >= 0; i -= 1) {
        const item = workingContent[i]
        if (item && typeof item === 'object' && (item as { type?: unknown }).type === 'image') {
          lastImgIdx = i
          break
        }
      }
      if (lastImgIdx < 0) break
      workingContent.splice(lastImgIdx, 1)
      omittedImages += 1
      const withNotice = [
        ...workingContent,
        {
          type: 'text',
          text: JSON.stringify({
            mcpTransportNotice: `${omittedImages} inline preview image(s) omitted to stay within the MCP stdio frame limit (${limitBytes} bytes); files remain saved on disk.`,
          }),
        },
      ]
      candidateResult = { ...candidateResult, content: withNotice }
      candidate.result = candidateResult
      line = JSON.stringify(candidate)
    }
    if (Buffer.byteLength(line, 'utf8') <= limitBytes) {
      return line
    }
  }

  // Etapa 4: rede de segurança final — resposta estruturada compacta sem quebrar o transporte stdio
  const rpcId = rpc && 'id' in rpc ? (rpc.id as string | number | null) : null
  const fallbackEnvelope = {
    status: 'fatal_error',
    error: {
      code: 'MCP_STDIO_FRAME_TOO_LARGE',
      message: `A resposta excedeu o limite seguro do transporte MCP stdio (${originalBytes} bytes > ${limitBytes} bytes) e foi substituída por este aviso para manter a sessão ativa. Use paginação (offset/limit), filtro de intervalo (rangeStartSec/rangeEndSec) ou detail="compact".`,
      originalBytes,
      maxLineBytes: limitBytes,
    },
  }
  return JSON.stringify({
    jsonrpc: '2.0',
    id: rpcId,
    result: {
      isError: true,
      content: [{ type: 'text', text: JSON.stringify(fallbackEnvelope) }],
    },
  })
}

function resolveBrokerRpcTimeoutMs(request: LiteJsonRpcRequest, explicitTimeoutMs?: number): number {
  if (typeof explicitTimeoutMs === 'number' && Number.isFinite(explicitTimeoutMs) && explicitTimeoutMs > 0) {
    return explicitTimeoutMs
  }
  if (request.method === 'tools/call' && request.params?.name === 'render_remotion_video') {
    return LONG_RENDER_BROKER_RPC_TIMEOUT_MS
  }
  return DEFAULT_BROKER_RPC_TIMEOUT_MS
}

export async function forwardRpcToCentralBrokerLite(input: {
  brokerUrl: string
  brokerToken: string
  request: LiteJsonRpcRequest
  timeoutMs?: number
}): Promise<LiteJsonRpcResponse> {
  const payloadStr = JSON.stringify(input.request)
  const effectiveTimeoutMs = resolveBrokerRpcTimeoutMs(input.request, input.timeoutMs)
  const isIpc = input.brokerUrl.startsWith('ipc:')

  if (isIpc) {
    const socketPath = input.brokerUrl.slice(4)
    return new Promise<LiteJsonRpcResponse>((resolve, reject) => {
      const req = http.request(
        {
          socketPath,
          path: '/atlas-mcp-rpc',
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payloadStr, 'utf8'),
            Authorization: `Bearer ${input.brokerToken}`,
          },
          timeout: effectiveTimeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as LiteJsonRpcResponse)
            } catch (err) {
              reject(err)
            }
          })
        },
      )
      req.on('timeout', () => {
        req.destroy(new Error('Central IPC broker request timeout'))
      })
      req.on('error', reject)
      req.write(payloadStr)
      req.end()
    })
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs)
  try {
    const res = await fetch(input.brokerUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${input.brokerToken}`,
      },
      body: payloadStr,
      signal: controller.signal,
    })
    return (await res.json()) as LiteJsonRpcResponse
  } finally {
    clearTimeout(timer)
  }
}

export function attachBrokerStdioProxy(opts: {
  brokerUrl: string
  brokerToken: string
  input?: Readable
  output?: Writable
  maxLineBytes?: number
  onEofDrained?: () => void
  onBrokenPipe?: () => void
}): () => void {
  const input = opts.input ?? process.stdin
  const output = opts.output ?? process.stdout
  input.setEncoding('utf8')
  input.resume()

  let buffer = ''
  let chain = Promise.resolve()
  let closed = false

  const writeLine = (payload: unknown) => {
    if (closed) return
    try {
      const line = serializeBoundedStdioJsonRpcLine(payload, opts.maxLineBytes)
      output.write(`${line}\n`)
    } catch {
      closed = true
      opts.onBrokenPipe?.()
    }
  }

  const onOutputError = () => {
    closed = true
    opts.onBrokenPipe?.()
  }

  const onData = (chunk: Buffer | string) => {
    if (closed) return
    buffer += typeof chunk === 'string' ? chunk : chunk.toString('utf8')
    let idx = buffer.indexOf('\n')
    while (idx >= 0) {
      const line = buffer.slice(0, idx).trim()
      buffer = buffer.slice(idx + 1)
      idx = buffer.indexOf('\n')
      if (!line || line.startsWith('Content-Length:')) continue

      chain = chain.then(async () => {
        if (closed) return
        let parsed: LiteJsonRpcRequest
        try {
          parsed = JSON.parse(line) as LiteJsonRpcRequest
        } catch {
          writeLine({
            jsonrpc: '2.0',
            id: null,
            error: { code: -32700, message: 'Parse error' },
          })
          return
        }
        if (parsed.id === undefined) return
        try {
          const res = await forwardRpcToCentralBrokerLite({
            brokerUrl: opts.brokerUrl,
            brokerToken: opts.brokerToken,
            request: parsed,
          })
          writeLine(res)
        } catch (err) {
          writeLine({
            jsonrpc: '2.0',
            id: parsed.id ?? null,
            error: {
              code: -32603,
              message: err instanceof Error ? err.message : String(err),
            },
          })
        }
      })
    }
  }

  let eofTriggered = false
  const onInputEnd = () => {
    if (eofTriggered) return
    eofTriggered = true
    void chain.finally(() => {
      opts.onEofDrained?.()
    })
  }

  output.on('error', onOutputError)
  input.on('data', onData)
  input.on('end', onInputEnd)
  input.on('close', onInputEnd)

  return () => {
    closed = true
    output.off('error', onOutputError)
    input.off('data', onData)
    input.off('end', onInputEnd)
    input.off('close', onInputEnd)
  }
}

export async function runBrokerCliCallLite(
  argv: string[],
  brokerUrl: string,
  brokerToken: string,
): Promise<void> {
  const isList = argv.includes('--list-tools')
  const callIdx = argv.indexOf('--call')
  const toolName = callIdx >= 0 ? (argv[callIdx + 1] ?? '').trim() : ''

  if (!isList && !toolName) {
    throw new Error('Missing tool name after --call')
  }

  let parsedArgs: Record<string, unknown> = {}
  if (!isList) {
    const argsFileIdx = argv.indexOf('--args-file')
    const argsJsonIdx = argv.indexOf('--args')
    if (argsFileIdx >= 0 && argv[argsFileIdx + 1]) {
      parsedArgs = JSON.parse(fs.readFileSync(path.resolve(argv[argsFileIdx + 1]), 'utf8'))
    } else if (argsJsonIdx >= 0 && argv[argsJsonIdx + 1]) {
      parsedArgs = JSON.parse(argv[argsJsonIdx + 1])
    }
  }

  const rpcRequest: LiteJsonRpcRequest = isList
    ? { jsonrpc: '2.0', id: `cli-list-${Date.now()}`, method: 'tools/list' }
    : {
        jsonrpc: '2.0',
        id: `cli-call-${Date.now()}`,
        method: 'tools/call',
        params: { name: toolName, arguments: parsedArgs },
      }

  const response = await forwardRpcToCentralBrokerLite({
    brokerUrl,
    brokerToken,
    request: rpcRequest,
  })
  process.stdout.write(`${JSON.stringify(response)}\n`)
}
