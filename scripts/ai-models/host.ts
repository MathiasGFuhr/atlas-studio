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

const MAX_BODY_BYTES = 256 * 1024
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
  const db = getDb()
  db.exec('BEGIN')
  db.prepare('DELETE FROM api_keys').run()
  const insert = db.prepare(
    "INSERT INTO api_keys (platform, label, encrypted_key, iv, auth_tag, status, enabled) VALUES (?, '', ?, ?, ?, 'unknown', 1)",
  )
  for (const { provider, key } of keys) {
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

/** Corpo refeito só com o que a fase 1 permite: texto, sem anexos nem campos extras. */
function cleanBody(raw: unknown): { provider: FencedProvider; body: object } | null {
  const { model, messages, max_tokens: maxTokens } = (raw ?? {}) as { model?: unknown; messages?: unknown; max_tokens?: unknown }
  const provider = typeof model === 'string' ? /^(groq|cloudflare):./.exec(model)?.[1] : undefined
  if (!provider || !Array.isArray(messages) || messages.length === 0 || !Number.isInteger(maxTokens)) return null
  const clean = messages.map((message: { role?: unknown; content?: unknown } | null) => ({ role: message?.role, content: message?.content }))
  if (!clean.every(({ role, content }) => (role === 'system' || role === 'user') && typeof content === 'string')) return null
  return { provider: provider as FencedProvider, body: { model, messages: clean, max_tokens: maxTokens, stream: false } }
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
    if (ready) {
      forgetTexts()
      getDb().close?.()
    }
  } finally {
    process.exit(0)
  }
})
