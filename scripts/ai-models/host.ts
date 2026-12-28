/**
 * Serviço local dos modelos gratuitos: FreeLLMAPI sem painel, sem agendadores e com uma única rota.
 * O Atlas comanda pela entrada padrão; quando ela fecha, o serviço encerra.
 */
import './quiet'
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import readline from 'node:readline'
import 'freellm/env.js'
import { createApp } from 'freellm/app.js'
import { getDb, getUnifiedApiKey, initDb, setSetting } from 'freellm/db/index.js'
import { encrypt } from 'freellm/lib/crypto.js'
import { clearLogs } from 'freellm/lib/server-logs.js'
import { getSyncState, syncCatalog } from 'freellm/services/catalog-sync.js'
import { clearAllCooldowns } from 'freellm/services/ratelimit.js'
import { installEgressFence, type FencedProvider, type Upstream } from './egressFence'

type HostIn =
  | { t: 'init'; dbPath: string; masterKey: string; token: string; keys: { provider: FencedProvider; key: string }[] }
  | { t: 'sync'; id: string }
  | { t: 'models'; id: string; provider: FencedProvider }

type DirectProvider = 'cerebras' | 'sambanova'
const DIRECT_ENDPOINTS: Readonly<Record<DirectProvider, string>> = {
  cerebras: 'https://api.cerebras.ai/v1/chat/completions',
  sambanova: 'https://api.sambanova.ai/v1/chat/completions',
}
const DIRECT_MODELS: Readonly<Record<DirectProvider, readonly string[]>> = {
  cerebras: ['qwen-3.8-27b', 'gpt-oss-120b'],
  sambanova: ['gemma-4-31B-it', 'gpt-oss-120b', 'GLM-5.3', 'MiniMax-M3.1-Flash'],
}
const isDirectProvider = (provider: FencedProvider): provider is DirectProvider =>
  provider === 'cerebras' || provider === 'sambanova'

const MAX_BODY_BYTES = 6 * 1024 * 1024
const MAX_MESSAGES = 80
const MAX_TOOLS = 64
const MAX_IMAGES_PER_MESSAGE = 4
const DATA_IMAGE_RE = /^data:image\/(?:jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=\s]+$/
const directKeys = new Map<DirectProvider, string>()
let active: FencedProvider | null = null
let ready = false
let upstream: Upstream | null = null
installEgressFence(() => active, (value) => { upstream = value })

const send = (message: object): boolean => process.stdout.write(`@@${JSON.stringify(message)}\n`)
const catalogState = (): { catalogVersion: string | null; lastSyncMs: number | null } => {
  const { appliedVersion, lastSyncMs } = getSyncState()
  return { catalogVersion: appliedVersion, lastSyncMs }
}

/** O FreeLLMAPI anota erros dos provedores, que podem citar o pedido. Apagar também do diário do banco. */
function forgetTexts(): void {
  const db = getDb()
  db.prepare('DELETE FROM request_attempts').run()
  db.prepare('UPDATE requests SET error = NULL WHERE error IS NOT NULL').run()
  db.prepare('UPDATE api_keys SET last_health_error = NULL WHERE last_health_error IS NOT NULL').run()
  db.prepare('DELETE FROM model_probe_status').run()
  clearLogs()
  db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').all()
}

function replaceKeys(keys: { provider: FencedProvider; key: string }[]): void {
  directKeys.clear()
  const db = getDb()
  db.exec('BEGIN')
  db.prepare('DELETE FROM api_keys').run()
  const insert = db.prepare(
    "INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled) VALUES (?, '', ?, ?, ?, 'unknown', 1)",
  )
  for (const { provider, key } of keys) {
    if (isDirectProvider(provider)) {
      directKeys.set(provider, key)
      continue
    }
    const sealed = encrypt(key)
    insert.run(provider, sealed.encrypted, sealed.iv, sealed.authTag)
  }
  db.exec('COMMIT')
}

function reply(res: http.ServerResponse, status: number, code: string): void {
  res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify({ error: { code } }))
}

function sameToken(header: string | undefined, token: string): boolean {
  const digest = (value: string): Buffer => crypto.createHash('sha256').update(value).digest()
  return crypto.timingSafeEqual(digest(header ?? ''), digest(`Bearer ${token}`))
}

async function readBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length
    if (size > MAX_BODY_BYTES) return null
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    return null
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function cleanUserContent(content: unknown): string | Array<Record<string, unknown>> | null {
  if (typeof content === 'string') return content
  if (!Array.isArray(content) || content.length === 0 || content.length > 16) return null
  const parts: Array<Record<string, unknown>> = []
  let images = 0
  for (const part of content) {
    if (!isPlainRecord(part)) return null
    if (part.type === 'text' && typeof part.text === 'string') {
      parts.push({ type: 'text', text: part.text })
    } else if (part.type === 'image_url' && isPlainRecord(part.image_url) && typeof part.image_url.url === 'string') {
      const url = part.image_url.url.trim()
      if (!DATA_IMAGE_RE.test(url)) return null
      images += 1
      if (images > MAX_IMAGES_PER_MESSAGE) return null
      parts.push({ type: 'image_url', image_url: { url } })
    } else {
      return null
    }
  }
  return parts
}

function cleanToolCalls(raw: unknown): Array<Record<string, unknown>> | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 32) return null
  const out: Array<Record<string, unknown>> = []
  for (const item of raw) {
    if (!isPlainRecord(item) || typeof item.id !== 'string' || !item.id.trim() || item.type !== 'function') return null
    if (!isPlainRecord(item.function) || typeof item.function.name !== 'string' || !item.function.name.trim()) return null
    if (typeof item.function.arguments !== 'string') return null
    out.push({
      id: item.id,
      type: 'function',
      function: { name: item.function.name, arguments: item.function.arguments },
    })
  }
  return out
}

function cleanMessages(raw: unknown): Array<Record<string, unknown>> | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_MESSAGES) return null
  const clean: Array<Record<string, unknown>> = []
  for (const item of raw) {
    if (!isPlainRecord(item)) return null
    const role = item.role
    if (role === 'system') {
      if (typeof item.content !== 'string') return null
      clean.push({ role, content: item.content })
    } else if (role === 'user') {
      const content = cleanUserContent(item.content)
      if (content === null) return null
      clean.push({ role, content })
    } else if (role === 'assistant') {
      const content = item.content === null || item.content === undefined ? null : typeof item.content === 'string' ? item.content : undefined
      if (content === undefined) return null
      const toolCalls = item.tool_calls === undefined ? undefined : cleanToolCalls(item.tool_calls)
      if (item.tool_calls !== undefined && !toolCalls) return null
      if (content === null && !toolCalls) return null
      clean.push({ role, content, ...(toolCalls ? { tool_calls: toolCalls } : {}) })
    } else if (role === 'tool') {
      if (typeof item.tool_call_id !== 'string' || !item.tool_call_id.trim() || typeof item.content !== 'string') return null
      const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : undefined
      clean.push({ role, tool_call_id: item.tool_call_id, content: item.content, ...(name ? { name } : {}) })
    } else {
      return null
    }
  }
  return clean
}

function cleanTools(raw: unknown): Array<Record<string, unknown>> | null {
  if (!Array.isArray(raw) || raw.length > MAX_TOOLS) return null
  const out: Array<Record<string, unknown>> = []
  for (const item of raw) {
    if (!isPlainRecord(item) || item.type !== 'function' || !isPlainRecord(item.function)) return null
    const fn = item.function
    if (typeof fn.name !== 'string' || !/^[A-Za-z0-9_.-]{1,64}$/.test(fn.name)) return null
    const description = typeof fn.description === 'string' ? fn.description.slice(0, 1200) : undefined
    const parameters = isPlainRecord(fn.parameters) ? fn.parameters : { type: 'object', properties: {} }
    out.push({
      type: 'function',
      function: {
        name: fn.name,
        ...(description ? { description } : {}),
        parameters,
      },
    })
  }
  return out
}

/** Corpo refeito só com campos OpenAI permitidos pelo Atlas: texto, imagens data-URI e ferramentas. */
function cleanBody(raw: unknown): { provider: FencedProvider; rawModel: string; body: Record<string, unknown> } | null {
  if (!isPlainRecord(raw)) return null
  const { model, messages, max_tokens: maxTokens, tools, tool_choice: toolChoice, temperature } = raw
  const provider =
    typeof model === 'string'
      ? /^(groq|cerebras|sambanova|cloudflare|google|mistral|openrouter):./.exec(model)?.[1]
      : undefined
  if (!provider || typeof maxTokens !== 'number' || !Number.isInteger(maxTokens) || maxTokens < 1 || maxTokens > 32_768) return null
  const rawModel = (model as string).slice(provider.length + 1)
  if (!rawModel) return null
  const clean = cleanMessages(messages)
  if (!clean) return null
  const body: Record<string, unknown> = { model, messages: clean, max_tokens: maxTokens, stream: false }
  if (tools !== undefined) {
    const cleanedTools = cleanTools(tools)
    if (!cleanedTools) return null
    if (cleanedTools.length > 0) body.tools = cleanedTools
  }
  if (toolChoice !== undefined) {
    if (toolChoice !== 'auto' && toolChoice !== 'none' && toolChoice !== 'required') return null
    if (body.tools) body.tool_choice = toolChoice
  }
  if (temperature !== undefined) {
    if (typeof temperature !== 'number' || !Number.isFinite(temperature) || temperature < 0 || temperature > 2) return null
    body.temperature = temperature
  }
  return { provider: provider as FencedProvider, rawModel, body }
}

/** Chamada direta OpenAI-compatible para provedores fora do catálogo FreeLLMAPI, sob a mesma cerca de rede. */
async function handleDirectChat(
  res: http.ServerResponse,
  provider: DirectProvider,
  rawModel: string,
  body: Record<string, unknown>,
): Promise<void> {
  const apiKey = directKeys.get(provider)
  if (!apiKey || !DIRECT_MODELS[provider].includes(rawModel)) {
    return reply(res, 502, 'provider_unavailable')
  }
  try {
    const response = await fetch(DIRECT_ENDPOINTS[provider], {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ ...body, model: rawModel }),
    })
    if (response.status === 401) return reply(res, 502, 'provider_authentication_failed')
    if (response.status === 403) return reply(res, 502, 'provider_forbidden')
    if (response.status === 429) return reply(res, 429, 'rate_limit_exceeded')
    if (!response.ok) return reply(res, 502, 'upstream_failed')
    const data = await response.json().catch(() => null)
    if (!isPlainRecord(data)) return reply(res, 502, 'invalid_response')
    const sanitized: Record<string, unknown> = {
      ...(Array.isArray(data.choices) ? { choices: data.choices } : {}),
      ...(isPlainRecord(data.usage) ? { usage: data.usage } : {}),
    }
    res.writeHead(200, {
      'content-type': 'application/json',
      'x-routed-via': `${provider}/${rawModel}`,
    }).end(JSON.stringify(sanitized))
  } catch {
    reply(res, 502, 'upstream_failed')
  }
}

/** Segundos até liberar, vindos do provedor em número ou data. */
function retrySeconds(value: string | null): number | null {
  if (!value) return null
  const seconds = Number.isNaN(Number(value)) ? (Date.parse(value) - Date.now()) / 1000 : Number(value)
  return seconds > 0 ? Math.ceil(seconds) : null
}

/**
 * O FreeLLMAPI troca a causa real por pausas próprias (até 24 h) e responde 429 sem falar com o provedor.
 * O Atlas decide pelas respostas reais, então elas seguem em cabeçalhos próprios.
 */
function reportUpstream(res: http.ServerResponse): void {
  const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => http.ServerResponse
  res.writeHead = ((...args: unknown[]) => {
    res.removeHeader('retry-after')
    if (upstream) res.setHeader('x-atlas-upstream', String(upstream.status))
    const seconds = retrySeconds(upstream?.retryAfter ?? null)
    if (seconds !== null) res.setHeader('retry-after', String(seconds))
    return writeHead(...args)
  }) as typeof res.writeHead
}

async function init(message: Extract<HostIn, { t: 'init' }>): Promise<void> {
  process.env.ENCRYPTION_KEY = message.masterKey
  initDb(message.dbPath)
  getDb().prepare('PRAGMA secure_delete = ON').all()
  setSetting('keyless_defaults', 'skip')
  setSetting('response_cache_enabled', 'false')
  replaceKeys(message.keys)
  forgetTexts()
  const app = createApp()

  const server = http.createServer(async (req, res) => {
    if (!sameToken(req.headers.authorization, message.token)) return reply(res, 401, 'unauthorized')
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') return reply(res, 404, 'not_found')
    const request = cleanBody(await readBody(req))
    if (!request) return reply(res, 400, 'invalid_request')
    if (active) return reply(res, 409, 'busy')
    active = request.provider
    upstream = null
    clearAllCooldowns()
    reportUpstream(res)
    res.once('close', () => {
      active = null
      setImmediate(forgetTexts)
      setTimeout(forgetTexts, 1000).unref() // alcança anotações feitas depois da resposta
    })
    if (isDirectProvider(request.provider)) {
      await handleDirectChat(res, request.provider, request.rawModel, request.body)
      return
    }
    // Cabeçalhos extras ligariam recursos do FreeLLMAPI que guardam a resposta.
    req.headers = { host: '127.0.0.1', 'content-type': 'application/json', authorization: `Bearer ${getUnifiedApiKey()}` }
    Object.assign(req, { body: request.body })
    app(req as never, res as never)
  })
  await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  ready = true
  send({ t: 'ready', port: (server.address() as AddressInfo).port, ...catalogState() })
}

async function handle(message: HostIn): Promise<void> {
  if (message.t === 'init') return init(message)
  if (message.t === 'sync') {
    const result = await syncCatalog(false)
    send({ t: 'sync', id: message.id, ok: result.ok, ...catalogState() })
    return
  }
  if (isDirectProvider(message.provider)) {
    const models = directKeys.has(message.provider) ? [...DIRECT_MODELS[message.provider]] : []
    send({ t: 'models', id: message.id, models })
    return
  }
  const rows = getDb().prepare('SELECT model_id FROM models WHERE platform = ? AND enabled = 1').all(message.provider) as { model_id: string }[]
  send({ t: 'models', id: message.id, models: rows.map((row) => row.model_id) })
}

function fail(): never {
  send({ t: 'fatal', code: 'init_failed' })
  process.exit(1)
}

process.on('uncaughtException', fail)
process.on('unhandledRejection', fail)

const input = readline.createInterface({ input: process.stdin })
let queue: Promise<void> = Promise.resolve()
input.on('line', (line) => {
  queue = queue.then(() => handle(JSON.parse(line) as HostIn)).catch(fail)
})
input.on('close', () => {
  try {
    directKeys.clear()
    if (ready) {
      forgetTexts()
      getDb().close?.()
    }
  } finally {
    process.exit(0)
  }
})
