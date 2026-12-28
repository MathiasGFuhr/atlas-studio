import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import type { ChildProcess, SpawnOptions } from 'node:child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AiModelsSecretStore } from './AiModelsSecretStore'
import { ModelServiceError, ModelServiceManager } from './ModelServiceManager'

const SECRET = 'gsk_segredo_que_nao_pode_vazar'
const MASTER = 'ab'.repeat(32)
const HOUR = 3_600_000
type Line = { t: string; id?: string; keys?: unknown[]; token?: string }
type Script = { catalogVersion?: string | null; lastSyncMs?: number | null; syncOk?: boolean; crash?: boolean; silent?: boolean }

class FakeChild extends EventEmitter {
  pid = 999_999_999
  stdin = new PassThrough()
  stdout = new PassThrough()
  stderr = new PassThrough()
  exitCode: number | null = null
  lines: Line[] = []
  constructor(script: Script) {
    super()
    this.stdin.on('data', (chunk) => {
      for (const text of String(chunk).split('\n').filter(Boolean)) {
        const line = JSON.parse(text) as Line
        this.lines.push(line)
        if (line.t === 'init' && script.crash) this.die(1)
        else if (line.t === 'init' && !script.silent) this.say({ t: 'ready', port: 4321, catalogVersion: script.catalogVersion ?? 'v1', lastSyncMs: script.lastSyncMs ?? Date.now() })
        else if (line.t === 'sync') this.say({ t: 'sync', id: line.id, ok: script.syncOk ?? true, catalogVersion: script.syncOk === false ? script.catalogVersion ?? 'v1' : 'v2', lastSyncMs: Date.now() })
        else if (line.t === 'models') this.say({ t: 'models', id: line.id, models: ['openai/gpt-oss-20b'] })
      }
    })
    this.stdin.on('finish', () => this.die(0))
  }
  // Em dois pedaços, como a saída real pode chegar.
  say(message: object): void { const text = `@@${JSON.stringify(message)}\n`; this.stdout.write(text.slice(0, 9)); this.stdout.write(text.slice(9)) }
  die(code: number): void { if (this.exitCode !== null) return; this.exitCode = code; this.emit('exit', code, null); this.emit('close', code, null) }
  kill(): boolean { this.die(1); return true }
}

describe('vida do serviço dos modelos gratuitos', () => {
  let dir = ''
  let children: FakeChild[] = []
  let options: SpawnOptions[] = []
  let recreated = false
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ms-')); children = []; options = []; recreated = false })
  afterEach(() => { vi.useRealTimers(); fs.rmSync(dir, { recursive: true, force: true }) })

  const manager = (scripts: Script[] = [{}], fetchImpl?: typeof fetch, extra: { idleStopMs?: number; requestTimeoutMs?: number } = {}) => new ModelServiceManager({
    store: { readKeysForService: () => [{ provider: 'groq', key: SECRET }], readOrCreateMasterKey: () => ({ key: MASTER, recreated }) } as unknown as AiModelsSecretStore,
    dataDir: dir, bundlePath: path.join(dir, 'service.mjs'), fetchImpl, ...extra,
    spawnImpl: (_command, _args, spawnOptions) => {
      options.push(spawnOptions)
      const child = new FakeChild(scripts[Math.min(children.length, scripts.length - 1)])
      children.push(child)
      return child as unknown as ChildProcess
    },
  })
  const chat = (service: ModelServiceManager) => service.chat({ provider: 'groq', model: 'openai/gpt-oss-20b', messages: [{ role: 'user', content: 'oi' }], maxTokens: 10 })
  const answer = (body: object, status = 200, headers: Record<string, string> = {}): typeof fetch => vi.fn(async () => new Response(JSON.stringify(body), { status, headers })) as unknown as typeof fetch
  const synced = (index = 0): boolean => children[index].lines.some((line) => line.t === 'sync')

  it('inicia uma vez só e entrega as chaves apenas pela entrada padrão', async () => {
    const service = manager()
    const [state] = await Promise.all([service.ensureStarted(), service.ensureStarted()])
    expect(state.catalogVersion).toBe('v1')
    expect(children).toHaveLength(1)
    expect(Object.keys(options[0].env ?? {}).sort()).toEqual(['ELECTRON_RUN_AS_NODE', 'FREEAPI_ENV_PATH', 'NODE_ENV', 'SystemRoot', 'TEMP'])
    expect(JSON.stringify(options[0])).not.toContain(SECRET)
    expect(children[0].lines[0]).toMatchObject({ t: 'init', masterKey: MASTER, keys: [{ provider: 'groq', key: SECRET }] })
    expect(await service.activeModels('groq')).toEqual(['openai/gpt-oss-20b'])
  })

  it('tenta iniciar de novo uma vez e depois desiste', async () => {
    await expect(manager([{ crash: true }]).ensureStarted()).rejects.toMatchObject({ code: 'service_unavailable' })
    expect(children).toHaveLength(2)
    children = []
    await expect(manager([{ crash: true }, {}]).ensureStarted()).resolves.toMatchObject({ catalogVersion: 'v1' })
    expect(children).toHaveLength(2)
  })

  it('não reenvia o pedido quando o serviço cai no meio e volta a funcionar depois', async () => {
    const failing = vi.fn(async () => { children[0].die(1); throw new TypeError('fetch failed') }) as unknown as typeof fetch
    const service = manager([{}], failing)
    await service.ensureStarted()
    await expect(chat(service)).rejects.toBeInstanceOf(ModelServiceError)
    expect(failing).toHaveBeenCalledTimes(1)
    await service.ensureStarted()
    expect(children).toHaveLength(2)
  })

  it('desiste quando o provedor passa do tempo', async () => {
    const hanging = ((_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason)))) as unknown as typeof fetch
    const service = manager([{}], hanging, { requestTimeoutMs: 30 })
    await service.ensureStarted()
    await expect(chat(service)).rejects.toMatchObject({ code: 'timeout' })
  })

  it('traduz a resposta e descarta tokens estimados', async () => {
    const choices = [{ message: { content: 'OK' } }]
    const service = manager([{}], answer({ choices, usage: { prompt_tokens: 11, completion_tokens: 7 } }, 200, { 'x-routed-via': 'groq/openai/gpt-oss-20b', 'x-atlas-upstream': '200' }))
    await service.ensureStarted()
    expect(await chat(service)).toEqual({ status: 200, servedBy: 'groq/openai/gpt-oss-20b', upstreamStatus: 200, retryAfterMs: null, errorCode: null, content: 'OK', inputTokens: 11, outputTokens: 7 })
    const estimated = manager([{}], answer({ choices, usage: { prompt_tokens: 5, completion_tokens: 1, estimated: true } }))
    await estimated.ensureStarted()
    expect(await chat(estimated)).toMatchObject({ inputTokens: null, outputTokens: null, servedBy: null, upstreamStatus: null })
    const limited = manager([{}], answer({ error: { code: 'rate_limit_exceeded', message: 'texto do provedor' } }, 429, { 'retry-after': '120', 'x-atlas-upstream': '429' }))
    await limited.ensureStarted()
    const reply = await chat(limited)
    expect(reply).toMatchObject({ status: 429, upstreamStatus: 429, retryAfterMs: 120_000, errorCode: 'rate_limit_exceeded', content: null })
    expect(JSON.stringify(reply)).not.toContain('texto do provedor')
  })

  it('atualiza o catálogo só quando vence e segue com o antigo se falhar', async () => {
    await manager([{ lastSyncMs: Date.now() - 23 * HOUR }]).ensureStarted()
    expect(synced()).toBe(false)
    children = []
    expect(await manager([{ lastSyncMs: Date.now() - 25 * HOUR }]).ensureStarted()).toMatchObject({ catalogVersion: 'v2' })
    children = []
    expect(await manager([{ lastSyncMs: Date.now() - 25 * HOUR, syncOk: false }]).ensureStarted()).toMatchObject({ catalogVersion: 'v1' })
    expect(synced()).toBe(true)
  })

  it('encerra parado, mas não durante um pedido', async () => {
    let finish: (value: Response) => void = () => undefined
    const service = manager([{}], (() => new Promise<Response>((resolve) => { finish = resolve })) as unknown as typeof fetch, { idleStopMs: 40 })
    await service.ensureStarted()
    const pending = chat(service)
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(children[0].exitCode).toBeNull()
    finish(new Response('{}'))
    await pending
    await vi.waitFor(() => expect(children[0].exitCode).toBe(0))
  })

  it('refaz o banco quando a chave-mestra foi recriada', async () => {
    for (const name of ['service.db', 'service.db-wal']) fs.writeFileSync(path.join(dir, name), 'antigo')
    await manager().ensureStarted()
    expect(fs.existsSync(path.join(dir, 'service.db'))).toBe(true)
    recreated = true
    await manager().ensureStarted()
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('refaz o banco danificado na segunda tentativa', async () => {
    fs.writeFileSync(path.join(dir, 'service.db'), 'lixo')
    await manager([{ crash: true }, {}]).ensureStarted()
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('forget encerra e apaga a cópia das chaves, mesmo com o serviço parado', async () => {
    const files = ['service.db', 'service.db-wal', 'service.db-shm']
    const service = manager()
    await service.ensureStarted()
    for (const name of files) fs.writeFileSync(path.join(dir, name), 'x')
    await service.forget()
    expect(children[0].exitCode).toBe(0)
    expect(fs.readdirSync(dir)).toEqual([])
    fs.writeFileSync(path.join(dir, 'service.db'), 'x')
    await service.forget()
    expect(fs.readdirSync(dir)).toEqual([])
  })

  it('stop fecha a entrada e o próximo uso inicia outro', async () => {
    const service = manager()
    await service.ensureStarted()
    await service.stop()
    expect(children[0].exitCode).toBe(0)
    await service.ensureStarted()
    expect(children).toHaveLength(2)
  })

  it('repassa tools e interpreta tool_calls e cancelamento por signal', async () => {
    const seen: Record<string, unknown>[] = []
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      seen.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
      return new Response(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'tool_calls',
              message: {
                content: null,
                tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'get_timeline', arguments: '{"detail":"compact"}' } }],
              },
            },
          ],
          usage: { prompt_tokens: 40, completion_tokens: 12 },
        }),
        { status: 200, headers: { 'x-routed-via': 'groq/qwen/qwen3.8-27b', 'x-atlas-upstream': '200' } },
      )
    }) as unknown as typeof fetch

    const service = manager([{}], fetchMock)
    const reply = await service.chat({
      provider: 'groq',
      model: 'qwen/qwen3.8-27b',
      messages: [{ role: 'user', content: 'faz a intro' }],
      maxTokens: 1024,
      tools: [{ type: 'function', function: { name: 'get_timeline', parameters: { type: 'object', properties: {} } } }],
      toolChoice: 'auto',
      temperature: 0.2,
    })
    expect(seen[0]).toMatchObject({
      model: 'groq:qwen/qwen3.8-27b',
      tool_choice: 'auto',
      temperature: 0.2,
    })
    expect(reply.toolCalls).toEqual([
      { id: 'call_1', type: 'function', function: { name: 'get_timeline', arguments: '{"detail":"compact"}' } },
    ])
    expect(reply.finishReason).toBe('tool_calls')

    const controller = new AbortController()
    controller.abort()
    await expect(
      service.chat({
        provider: 'groq',
        model: 'qwen/qwen3.8-27b',
        messages: [{ role: 'user', content: 'oi' }],
        maxTokens: 64,
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ code: 'aborted' })
  })
})
