/**
 * Vida do serviço local dos modelos gratuitos: inicia no primeiro uso, encerra parado e nunca reenvia um pedido.
 * O serviço é comandado pela entrada padrão; se o Atlas cair, ela fecha e ele encerra sozinho.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { AI_LIMITS, type AiProviderId } from '../../../shared/aiModels/contracts'
import {
  silentProcessManager,
  type ManagedProcessHandle,
  type SilentSpawnSpec,
} from '../process/SilentProcessManager'
import type { AiModelsSecretStore } from './AiModelsSecretStore'

const START_TIMEOUT_MS = 30_000 // a primeira partida, com o antivírus lendo o arquivo, já levou 10 s
const COMMAND_TIMEOUT_MS = 25_000
const STOP_TIMEOUT_MS = 3_000

export interface CatalogState {
  catalogVersion: string | null
  lastSyncMs: number | null
}

export interface FreeModelToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export type FreeModelUserContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } }

export type FreeModelChatMessage =
  | { role: 'system'; content: string }
  | { role: 'user'; content: string | FreeModelUserContentPart[] }
  | { role: 'assistant'; content: string | null; tool_calls?: FreeModelToolCall[] }
  | { role: 'tool'; tool_call_id: string; name?: string; content: string }

export interface FreeModelToolSpec {
  type: 'function'
  function: {
    name: string
    description?: string
    parameters: Record<string, unknown>
  }
}

export interface ServiceReply {
  status: number
  servedBy: string | null
  /** O que o provedor respondeu. 0: o pedido saiu e não voltou; null: não saiu. */
  upstreamStatus: number | null
  retryAfterMs: number | null
  errorCode: string | null
  content: string | null
  inputTokens: number | null
  outputTokens: number | null
  toolCalls?: FreeModelToolCall[]
  finishReason?: string | null
}

export interface ChatInput {
  provider: AiProviderId
  model: string
  messages: FreeModelChatMessage[]
  maxTokens: number
  tools?: FreeModelToolSpec[]
  toolChoice?: 'auto' | 'none' | 'required'
  temperature?: number
  timeoutMs?: number
  signal?: AbortSignal
}

export interface ModelService {
  ensureStarted(): Promise<CatalogState>
  activeModels(provider: AiProviderId): Promise<string[]>
  syncCatalog(): Promise<CatalogState & { ok: boolean }>
  chat(input: ChatInput): Promise<ServiceReply>
  stop(): Promise<void>
  forget(): Promise<void>
}

export class ModelServiceError extends Error {
  constructor(readonly code: 'service_unavailable' | 'timeout' | 'aborted') {
    super(code)
    this.name = 'ModelServiceError'
  }
}

type HostMessage =
  | ({ t: 'ready'; port: number } & CatalogState)
  | ({ t: 'sync'; id: string; ok: boolean } & CatalogState)
  | { t: 'models'; id: string; models: string[] }
  | { t: 'fatal'; code: string }

interface Waiter {
  resolve: (message: HostMessage) => void
  reject: (error: Error) => void
}

interface Session {
  handle: ManagedProcessHandle
  token: string
  port: number
  catalog: CatalogState
  waiting: Map<string, Waiter>
  exited: Promise<void>
}

interface ManagerDeps {
  store: AiModelsSecretStore
  dataDir: string
  bundlePath: string
  spawnImpl?: SilentSpawnSpec['spawnImpl']
  fetchImpl?: typeof fetch
  idleStopMs?: number
  requestTimeoutMs?: number
}

export class ModelServiceManager implements ModelService {
  private session: Session | null = null
  private starting: Promise<Session> | null = null
  private idleTimer: NodeJS.Timeout | null = null
  private busy = 0

  constructor(private readonly deps: ManagerDeps) {}

  async ensureStarted(): Promise<CatalogState> {
    return this.whileBusy(async () => {
      const session = await this.getSession()
      const { lastSyncMs, catalogVersion } = session.catalog
      const stale = !catalogVersion || lastSyncMs === null || Date.now() - lastSyncMs > AI_LIMITS.catalogMaxAgeMs
      // Catálogo fora do ar não impede o uso do último aplicado.
      if (stale) await this.syncCatalog().catch(() => undefined)
      return session.catalog
    })
  }

  async activeModels(provider: AiProviderId): Promise<string[]> {
    return this.whileBusy(async () => {
      const reply = await this.command(await this.getSession(), { t: 'models', provider })
      return reply.t === 'models' ? reply.models : []
    })
  }

  async syncCatalog(): Promise<CatalogState & { ok: boolean }> {
    return this.whileBusy(async () => {
      const session = await this.getSession()
      const reply = await this.command(session, { t: 'sync' })
      if (reply.t !== 'sync') throw new ModelServiceError('service_unavailable')
      session.catalog = { catalogVersion: reply.catalogVersion, lastSyncMs: reply.lastSyncMs }
      return { ok: reply.ok, ...session.catalog }
    })
  }

  async chat(input: ChatInput): Promise<ServiceReply> {
    return this.whileBusy(async () => {
      if (input.signal?.aborted) throw new ModelServiceError('aborted')
      const session = await this.getSession()
      if (input.signal?.aborted) throw new ModelServiceError('aborted')
      const timeout = AbortSignal.timeout(input.timeoutMs ?? this.deps.requestTimeoutMs ?? AI_LIMITS.requestTimeoutMs)
      const signal = input.signal ? AbortSignal.any([timeout, input.signal]) : timeout
      const payload: Record<string, unknown> = {
        // Sempre provedor:modelo. Com barra, o serviço poderia tentar outro provedor.
        model: `${input.provider}:${input.model}`,
        messages: input.messages,
        max_tokens: input.maxTokens,
      }
      if (input.tools && input.tools.length > 0) {
        payload.tools = input.tools
        if (input.toolChoice) payload.tool_choice = input.toolChoice
      }
      if (typeof input.temperature === 'number' && Number.isFinite(input.temperature)) {
        payload.temperature = input.temperature
      }
      try {
        const response = await (this.deps.fetchImpl ?? fetch)(`http://127.0.0.1:${session.port}/v1/chat/completions`, {
          method: 'POST',
          headers: { authorization: `Bearer ${session.token}`, 'content-type': 'application/json' },
          body: JSON.stringify(payload),
          signal,
        })
        return translate(response, await response.json().catch(() => null))
      } catch {
        if (input.signal?.aborted) throw new ModelServiceError('aborted')
        throw new ModelServiceError(timeout.aborted ? 'timeout' : 'service_unavailable')
      }
    })
  }

  /** Encerra e apaga o banco do serviço, onde fica uma cópia cifrada das chaves. O próximo início o refaz. */
  async forget(): Promise<void> {
    await this.stop()
    this.deleteDatabase()
  }

  private deleteDatabase(): void {
    for (const suffix of ['', '-wal', '-shm']) fs.rmSync(this.dbPath + suffix, { force: true, recursive: true, maxRetries: 10, retryDelay: 100 })
  }

  private get dbPath(): string {
    return path.join(this.deps.dataDir, 'service.db')
  }

  async stop(): Promise<void> {
    this.clearIdle()
    const session = this.session ?? (await this.starting?.catch(() => null)) ?? null
    this.session = null
    if (session) await this.close(session)
  }

  private async close(session: Pick<Session, 'handle' | 'exited'>): Promise<void> {
    session.handle.child.stdin?.end()
    const late = setTimeout(() => session.handle.cancel('Modelos gratuitos encerrados.'), STOP_TIMEOUT_MS)
    await Promise.race([session.exited, new Promise<void>((resolve) => setTimeout(resolve, STOP_TIMEOUT_MS + 500).unref())])
    clearTimeout(late)
  }

  private async whileBusy<T>(work: () => Promise<T>): Promise<T> {
    this.busy += 1
    this.clearIdle()
    try {
      return await work()
    } finally {
      this.busy -= 1
      if (this.busy === 0 && this.session) {
        this.idleTimer = setTimeout(() => void this.stop(), this.deps.idleStopMs ?? AI_LIMITS.idleStopMs)
        this.idleTimer.unref()
      }
    }
  }

  private clearIdle(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
  }

  private async getSession(): Promise<Session> {
    if (this.session) return this.session
    this.starting ??= this.start()
      .catch(() => {
        // Um banco danificado falharia para sempre. Nada nele é único: chaves e catálogo voltam no início.
        this.deleteDatabase()
        return this.start()
      })
      .catch(() => {
        throw new ModelServiceError('service_unavailable')
      })
      .finally(() => {
        this.starting = null
      })
    return this.starting
  }

  private async start(): Promise<Session> {
    const { store, dataDir, bundlePath, spawnImpl } = this.deps
    const master = store.readOrCreateMasterKey()
    fs.mkdirSync(dataDir, { recursive: true })
    const { dbPath } = this
    // O banco do serviço só abre com a chave-mestra que o criou. Ele não guarda nada que o Atlas não refaça.
    if (master.recreated) this.deleteDatabase()

    const waiting = new Map<string, Waiter>()
    let buffered = ''
    const handle = silentProcessManager.spawnManaged({
      command: process.execPath,
      args: [bundlePath],
      env: {
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        ELECTRON_RUN_AS_NODE: '1',
        NODE_ENV: 'production',
        FREEAPI_ENV_PATH: path.join(dataDir, 'sem-configuracao.env'),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
      category: 'system',
      label: 'Modelos gratuitos',
      stageLabel: 'Serviço local pronto para testes.',
      spawnImpl,
      onStdoutChunk: (chunk) => {
        const lines = (buffered + chunk).split('\n')
        buffered = lines.pop() ?? ''
        for (const line of lines) if (line.startsWith('@@')) deliver(waiting, line.slice(2))
      },
    })
    const exited = new Promise<void>((resolve) => {
      const onExit = (): void => {
        if (this.session?.handle === handle) this.session = null
        for (const waiter of waiting.values()) waiter.reject(new ModelServiceError('service_unavailable'))
        waiting.clear()
        resolve()
      }
      handle.child.once('exit', onExit)
      handle.child.once('error', onExit)
    })

    const token = randomBytes(32).toString('hex')
    const ready = waitFor(waiting, 'ready', START_TIMEOUT_MS)
    handle.child.stdin?.write(`${JSON.stringify({ t: 'init', dbPath, masterKey: master.key, token, keys: store.readKeysForService() })}\n`)
    try {
      const message = await ready
      if (message.t !== 'ready') throw new ModelServiceError('service_unavailable')
      this.session = {
        handle, token, waiting, exited, port: message.port,
        catalog: { catalogVersion: message.catalogVersion, lastSyncMs: message.lastSyncMs },
      }
      return this.session
    } catch (error) {
      if (handle.isRunning()) await this.close({ handle, exited })
      throw error
    }
  }

  private async command(session: Session, message: { t: 'sync' } | { t: 'models'; provider: AiProviderId }): Promise<HostMessage> {
    const id = randomUUID()
    const reply = waitFor(session.waiting, id, COMMAND_TIMEOUT_MS)
    session.handle.child.stdin?.write(`${JSON.stringify({ ...message, id })}\n`)
    return reply
  }
}

function waitFor(waiting: Map<string, Waiter>, id: string, timeoutMs: number): Promise<HostMessage> {
  return new Promise<HostMessage>((resolve, reject) => {
    const timer = setTimeout(() => {
      waiting.delete(id)
      reject(new ModelServiceError('service_unavailable'))
    }, timeoutMs)
    waiting.set(id, {
      resolve: (message) => { clearTimeout(timer); resolve(message) },
      reject: (error) => { clearTimeout(timer); reject(error) },
    })
  })
}

function deliver(waiting: Map<string, Waiter>, text: string): void {
  let message: HostMessage
  try {
    message = JSON.parse(text) as HostMessage
  } catch {
    return
  }
  const id = message.t === 'ready' || message.t === 'fatal' ? 'ready' : message.id
  waiting.get(id)?.resolve(message)
  waiting.delete(id)
}

interface RawToolCall {
  id?: unknown
  type?: unknown
  function?: { name?: unknown; arguments?: unknown }
}

interface ServiceBody {
  choices?: {
    message?: { content?: unknown; tool_calls?: unknown }
    finish_reason?: unknown
  }[]
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; estimated?: unknown }
  error?: { code?: unknown }
}

function parseToolCalls(raw: unknown): FreeModelToolCall[] {
  if (!Array.isArray(raw)) return []
  const calls: FreeModelToolCall[] = []
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i] as RawToolCall | null
    if (!entry || typeof entry !== 'object') continue
    const name = typeof entry.function?.name === 'string' ? entry.function.name.trim() : ''
    if (!name) continue
    const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : `call_${i + 1}`
    const rawArgs = entry.function?.arguments
    const argsStr =
      typeof rawArgs === 'string'
        ? rawArgs
        : rawArgs !== undefined && rawArgs !== null
          ? JSON.stringify(rawArgs)
          : '{}'
    calls.push({ id, type: 'function', function: { name, arguments: argsStr } })
  }
  return calls
}

/** Só passa adiante o que o Atlas usa. O texto de erro do provedor fica para trás. */
function translate(response: Response, raw: unknown): ServiceReply {
  const body = (raw && typeof raw === 'object' ? raw : {}) as ServiceBody
  const firstChoice = body.choices?.[0]
  const content = firstChoice?.message?.content
  const toolCalls = response.ok ? parseToolCalls(firstChoice?.message?.tool_calls) : []
  const finishReason = typeof firstChoice?.finish_reason === 'string' ? firstChoice.finish_reason : null
  const retryAfter = Number(response.headers.get('retry-after'))
  const upstream = response.headers.get('x-atlas-upstream')
  // Sem número do provedor, o serviço estima. Estimativa não entra no registro.
  const tokens = (value: unknown): number | null => (!body.usage?.estimated && typeof value === 'number' ? value : null)
  return {
    status: response.status,
    servedBy: response.headers.get('x-routed-via'),
    upstreamStatus: upstream === null ? null : Number(upstream),
    retryAfterMs: retryAfter > 0 ? retryAfter * 1000 : null,
    errorCode: typeof body.error?.code === 'string' ? body.error.code : null,
    content: response.ok && typeof content === 'string' ? content : null,
    inputTokens: tokens(body.usage?.prompt_tokens),
    outputTokens: tokens(body.usage?.completion_tokens),
    ...(toolCalls.length > 0 ? { toolCalls } : {}),
    ...(finishReason ? { finishReason } : {}),
  }
}
