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
      output.write(`${JSON.stringify(payload)}\n`)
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
