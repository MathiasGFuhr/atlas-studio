import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as WebReadableStream } from 'node:stream/web'
import type { ComfyApiWorkflow, ComfyConnectionInfo, ComfyOutputFile } from '../../../shared/comfy'
import { DEFAULT_COMFY_HTTP_AUTH, normalizeComfyBaseUrl } from '../../../shared/comfy'
import { uniqueExistingVideoPath } from './outputDir'

const SHORT_TIMEOUT_MS = 30_000
const MANAGER_ENQUEUE_TIMEOUT_MS = 60_000
const MANAGER_START_TIMEOUT_MS = 60_000
const UPLOAD_TIMEOUT_MS = 180_000
const DOWNLOAD_TIMEOUT_MS = 300_000

/** Falha de rede (pod desligado, URL errada): não conta como erro da cena. */
export class ComfyUnreachableError extends Error {
  /** `status` só existe quando o endereço respondeu: há internet, mas o ComfyUI não está lá. */
  constructor(message?: string, readonly status?: number) { super(message) }
}

export type ComfyClientOptions = {
  authToken?: string | null
  fetchFn?: typeof fetch
}

type ComfyAuthCandidate = {
  id: string
  authorization?: string
  queryToken?: string
}

const resolvedAuthModeCache = new Map<string, ComfyAuthCandidate>()

export function clearComfyAuthModeCache(): void {
  resolvedAuthModeCache.clear()
}

function encodeBasic(userPass: string): string {
  return `Basic ${Buffer.from(userPass, 'utf8').toString('base64')}`
}

function buildAuthCandidates(secret: string, wwwAuthenticate?: string | null): ComfyAuthCandidate[] {
  const trimmed = secret.trim()
  if (!trimmed) return []
  if (/^(Basic|Bearer)\s+\S+/i.test(trimmed)) {
    const normalizedScheme = trimmed.replace(/^(basic|bearer)/i, (m) =>
      m.toLowerCase() === 'basic' ? 'Basic' : 'Bearer',
    )
    return [{ id: 'explicit', authorization: normalizedScheme }]
  }
  if (trimmed.includes(':')) {
    return [{ id: 'basic-explicit', authorization: encodeBasic(trimmed) }]
  }
  const prefersBasic = /basic/i.test(wwwAuthenticate ?? '')
  const bearer: ComfyAuthCandidate = { id: 'bearer', authorization: `Bearer ${trimmed}` }
  const queryToken: ComfyAuthCandidate = { id: 'query-token', queryToken: trimmed }
  const basicUser: ComfyAuthCandidate = { id: 'basic-user', authorization: encodeBasic(`user:${trimmed}`) }
  const basicAdmin: ComfyAuthCandidate = { id: 'basic-admin', authorization: encodeBasic(`admin:${trimmed}`) }
  const basicComfy: ComfyAuthCandidate = { id: 'basic-comfyui', authorization: encodeBasic(`comfyui:${trimmed}`) }

  if (prefersBasic) {
    return [basicUser, basicAdmin, basicComfy, bearer]
  }
  return [bearer, queryToken, basicUser, basicAdmin]
}

export function describeComfyAuthError(
  route: string,
  credentialSource: 'default' | 'custom',
  wwwAuthenticate?: string | null,
): string {
  const cleanRoute = route.split('?')[0] || route
  if (credentialSource === 'custom') {
    return `Senha ou token recusado pelo ComfyUI (HTTP 401 em ${cleanRoute}). Confira a senha/token nos Logs ou Environment Variables do Pod no RunPod (para Basic Auth use usuario:senha).`
  }
  if (/basic/i.test(wwwAuthenticate ?? '')) {
    return `O ComfyUI recusou a senha padrão (${DEFAULT_COMFY_HTTP_AUTH}) em ${cleanRoute} (HTTP 401). Se este Pod usa outra senha, informe usuario:senha nas Configurações do ComfyUI.`
  }
  return `O ComfyUI pediu outra senha ou token em ${cleanRoute} (HTTP 401). Informe a senha/token do Pod nas Configurações do ComfyUI.`
}

export type ComfyHistoryEntry = {
  status?: { status_str?: string; completed?: boolean; messages?: unknown[] }
  outputs?: Record<string, unknown>
}

export type ComfyQueueState = { running: string[]; pending: string[] }

/** Snapshot bruto de /system_stats (inventário Fase 4 — somente leitura). */
export type ComfySystemStatsRaw = {
  system?: {
    os?: string
    python_version?: string
    embedded_python?: boolean
    comfyui_version?: string
    pytorch_version?: string
    argv?: string[]
  }
  devices?: Array<{
    name?: string
    type?: string
    index?: number
    vram_total?: number
    vram_free?: number
    torch_vram_total?: number
    torch_vram_free?: number
  }>
}

export interface ComfyApi {
  systemStats(): Promise<ComfyConnectionInfo>
  /** GET /system_stats bruto — inventário; sem mutação. */
  systemStatsRaw(): Promise<ComfySystemStatsRaw>
  /** class_types registrados no ComfyUI (GET /object_info). */
  listObjectInfoClassTypes(): Promise<string[]>
  /** GET /models/{folder} — lista nomes; somente leitura. */
  listModels(folder: string): Promise<string[]>
  /** GET /models — tipos de pasta disponíveis. */
  listModelFolders(): Promise<string[]>
  upload(localPath: string, remoteName: string): Promise<string>
  queuePrompt(workflow: ComfyApiWorkflow, clientId: string): Promise<string>
  history(promptId: string): Promise<ComfyHistoryEntry | null>
  queue(): Promise<ComfyQueueState>
  download(file: ComfyOutputFile, destPath: string): Promise<string>
  deleteQueued(promptIds: string[]): Promise<void>
  interrupt(): Promise<void>
  queueManagerModelInstall?(model: {
    name: string
    type: string
    base: string
    save_path: string
    description?: string
    reference?: string
    filename: string
    url: string
  }): Promise<void>
  startManagerQueue?(): Promise<void>
  getManagerQueueStatus?(): Promise<{
    isProcessing: boolean
    doneCount: number
    totalCount: number
    inProgressCount: number
  } | null>
}

function describeNodeErrors(nodeErrors: unknown): string {
  if (!nodeErrors || typeof nodeErrors !== 'object') return ''
  const parts: string[] = []
  for (const [nodeId, value] of Object.entries(nodeErrors as Record<string, unknown>)) {
    const errors = (value as { errors?: Array<{ message?: string; details?: string }> })?.errors ?? []
    for (const error of errors) {
      parts.push(`nó ${nodeId}: ${[error.message, error.details].filter(Boolean).join(' — ')}`)
    }
  }
  return parts.slice(0, 3).join('; ')
}

/** Primeira mensagem de erro de execução registrada no `/history`. */
export function comfyExecutionError(entry: ComfyHistoryEntry): string {
  for (const message of entry.status?.messages ?? []) {
    if (!Array.isArray(message) || message[0] !== 'execution_error') continue
    const data = message[1] as { node_type?: string; exception_message?: string } | undefined
    const text = data?.exception_message?.trim()
    if (text) return data?.node_type ? `${data.node_type}: ${text}` : text
  }
  return 'O ComfyUI terminou a cena com erro.'
}

export class ComfyClient implements ComfyApi {
  private readonly baseUrl: string
  private readonly baseQuery: URLSearchParams
  private readonly authSecret: string
  private readonly credentialSource: 'default' | 'custom'
  private readonly authCacheKey: string
  private readonly fetchFn: typeof fetch

  constructor(baseUrl: string, authOrOptions?: string | null | ComfyClientOptions) {
    const normalized = normalizeComfyBaseUrl(baseUrl)
    if (!normalized) throw new Error('Informe a URL do ComfyUI nas Configurações.')

    const opts: ComfyClientOptions =
      typeof authOrOptions === 'string' || authOrOptions == null
        ? { authToken: authOrOptions }
        : authOrOptions

    let cleanBase = normalized
    let baseQuery = new URLSearchParams()
    let inlineSecret = ''

    try {
      const parsed = new URL(normalized)
      if (parsed.username || parsed.password) {
        const user = decodeURIComponent(parsed.username)
        const pass = decodeURIComponent(parsed.password)
        inlineSecret = `${user}:${pass}`
        parsed.username = ''
        parsed.password = ''
      }
      baseQuery = new URLSearchParams(parsed.search)
      parsed.search = ''
      parsed.hash = ''
      cleanBase = parsed.toString().replace(/\/+$/, '')
    } catch {
      cleanBase = normalized
    }

    const explicitSecret = opts.authToken?.trim() ?? ''
    const queryToken = baseQuery.get('token')?.trim() ?? ''
    const customSecret = explicitSecret || inlineSecret || queryToken
    this.baseUrl = cleanBase
    this.baseQuery = baseQuery
    this.credentialSource = customSecret ? 'custom' : 'default'
    this.authSecret = customSecret || DEFAULT_COMFY_HTTP_AUTH
    this.authCacheKey = `${this.baseUrl}#${this.credentialSource}:${createHash('sha256')
      .update(this.authSecret)
      .digest('hex')
      .slice(0, 12)}`
    this.fetchFn = opts.fetchFn ?? fetch
  }

  private buildUrl(route: string, extraToken?: string): string {
    const [pathname, rawQuery = ''] = route.split('?')
    const normalizedPath = pathname.startsWith('/') ? pathname : `/${pathname}`
    const merged = new URLSearchParams(this.baseQuery)
    if (rawQuery) {
      for (const [k, v] of new URLSearchParams(rawQuery)) {
        merged.set(k, v)
      }
    }
    if (extraToken && !merged.has('token')) {
      merged.set('token', extraToken)
    }
    const qs = merged.toString()
    return `${this.baseUrl}${normalizedPath}${qs ? `?${qs}` : ''}`
  }

  private mergeHeaders(
    initHeaders: RequestInit['headers'],
    candidate?: ComfyAuthCandidate,
  ): Headers {
    const headers = new Headers(initHeaders)
    if (candidate?.authorization && !headers.has('Authorization')) {
      headers.set('Authorization', candidate.authorization)
    }
    return headers
  }

  private async rawFetch(
    route: string,
    init: RequestInit,
    timeoutMs: number,
    candidate?: ComfyAuthCandidate,
  ): Promise<Response> {
    const url = this.buildUrl(route, candidate?.queryToken)
    const headers = this.mergeHeaders(init.headers, candidate)
    try {
      const fetchInit: RequestInit = {
        ...init,
        headers,
      }
      const timeoutSignal = timeoutMs > 0 && Number.isFinite(timeoutMs) ? AbortSignal.timeout(timeoutMs) : null
      if (init.signal && timeoutSignal) {
        fetchInit.signal = AbortSignal.any([init.signal, timeoutSignal])
      } else if (timeoutSignal) {
        fetchInit.signal = timeoutSignal
      }
      return await this.fetchFn(url, fetchInit)
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      throw new ComfyUnreachableError(`Não foi possível falar com o ComfyUI (${reason}).`)
    }
  }

  private async request(
    route: string,
    init: RequestInit = {},
    timeoutMs = SHORT_TIMEOUT_MS,
    opts: { retryTransient?: boolean } = {},
  ): Promise<Response> {
    const isRead = !init.method || init.method.toUpperCase() === 'GET'
    if (!isRead || opts.retryTransient === false) return this.requestOnce(route, init, timeoutMs)
    // Leitura: repete em 502/503/504 e também quando a conexão cai ou estoura o tempo (túnel que oscila).
    const delays = ComfyClient.transientGetRetryDelaysMs
    for (let attempt = 0; ; attempt += 1) {
      let response: Response | null = null
      let networkError: unknown = null
      try {
        response = await this.requestOnce(route, init, timeoutMs)
      } catch (error) {
        if (!(error instanceof ComfyUnreachableError)) throw error
        networkError = error
      }
      const transient =
        networkError !== null || response!.status === 502 || response!.status === 503 || response!.status === 504
      if (!transient || attempt >= delays.length || init.signal?.aborted) {
        if (networkError !== null) throw networkError
        return response!
      }
      await new Promise((r) => setTimeout(r, delays[attempt]))
    }
  }

  private async requestOnce(route: string, init: RequestInit = {}, timeoutMs = SHORT_TIMEOUT_MS): Promise<Response> {
    const cached = resolvedAuthModeCache.get(this.authCacheKey)
    const initialCandidates =
      this.credentialSource === 'default'
        ? [{ id: 'default-basic', authorization: encodeBasic(DEFAULT_COMFY_HTTP_AUTH) }, { id: 'none' }]
        : buildAuthCandidates(this.authSecret)
    const first = cached ?? initialCandidates[0]
    const firstResponse = await this.rawFetch(route, init, timeoutMs, first)

    if (firstResponse.status !== 401) {
      if (first && firstResponse.ok) {
        resolvedAuthModeCache.set(this.authCacheKey, first)
      }
      return firstResponse
    }

    resolvedAuthModeCache.delete(this.authCacheKey)

    const wwwAuth = firstResponse.headers.get('www-authenticate')
    const fallbacks = (
      this.credentialSource === 'default'
        ? initialCandidates
        : buildAuthCandidates(this.authSecret, wwwAuth)
    ).filter((item) => item.id !== first?.id)

    let lastResponse = firstResponse
    for (const candidate of fallbacks) {
      const retryResponse = await this.rawFetch(route, init, timeoutMs, candidate)
      lastResponse = retryResponse
      if (retryResponse.status !== 401) {
        if (retryResponse.ok) {
          resolvedAuthModeCache.set(this.authCacheKey, candidate)
        }
        return retryResponse
      }
    }

    return lastResponse
  }

  private throwIfAuthFailed(response: Response, route: string): void {
    if (response.status === 401) {
      throw new Error(
        describeComfyAuthError(route, this.credentialSource, response.headers.get('www-authenticate')),
      )
    }
  }

  /**
   * Esperas antes de repetir uma LEITURA (GET) que voltou 502/503/504. Túneis como localtunnel/ngrok e o proxy da
   * RunPod devolvem esses códigos por instantes ao reconectar; repetir uma leitura é sempre seguro.
   */
  static transientGetRetryDelaysMs = [1_000, 3_000, 6_000]

  private async json<T>(route: string, init?: RequestInit, timeoutMs?: number): Promise<T> {
    const response = await this.request(route, init, timeoutMs)
    this.throwIfAuthFailed(response, route)
    if (response.status >= 500 || response.status === 404) {
      throw new ComfyUnreachableError(`O ComfyUI respondeu ${response.status} em ${route}.`, response.status)
    }
    if (!response.ok) throw new Error(`O ComfyUI respondeu ${response.status} em ${route}.`)
    return (await response.json()) as T
  }

  async getOptionalJson<T>(route: string, timeoutMs = SHORT_TIMEOUT_MS): Promise<T> {
    return this.json<T>(route, undefined, timeoutMs)
  }

  async systemStatsRaw(options?: {
    signal?: AbortSignal
    timeoutMs?: number
    treatAuthErrorAsBootUnreachable?: boolean
  }): Promise<ComfySystemStatsRaw> {
    const init: RequestInit = options?.signal ? { signal: options.signal } : {}
    const timeoutMs = options?.timeoutMs ?? SHORT_TIMEOUT_MS
    // Na espera de boot o 502 do proxy é esperado e já há laço próprio: sem repetição extra aqui.
    const response = await this.request('/system_stats', init, timeoutMs, {
      retryTransient: !options?.treatAuthErrorAsBootUnreachable,
    })
    if (options?.treatAuthErrorAsBootUnreachable && (response.status === 401 || response.status === 403)) {
      throw new ComfyUnreachableError(
        `O proxy/ComfyUI respondeu ${response.status} em /system_stats durante a inicialização.`,
      )
    }
    this.throwIfAuthFailed(response, '/system_stats')
    if (response.status >= 500 || response.status === 404) {
      throw new ComfyUnreachableError(`O ComfyUI respondeu ${response.status} em /system_stats.`)
    }
    if (!response.ok) throw new Error(`O ComfyUI respondeu ${response.status} em /system_stats.`)
    return (await response.json()) as ComfySystemStatsRaw
  }

  async systemStats(): Promise<ComfyConnectionInfo> {
    const stats = await this.systemStatsRaw()
    const device = stats.devices?.[0]
    const vram = device?.vram_total ? Math.round((device.vram_total / 1024 ** 3) * 10) / 10 : undefined
    return {
      ok: true,
      message: 'Conectado ao ComfyUI.',
      gpu: device?.name?.replace(/^cuda:\d+\s*/, '').replace(/\s*:\s*cudaMallocAsync$/, ''),
      vramTotalGb: vram,
      comfyVersion: stats.system?.comfyui_version,
    }
  }

  async listObjectInfoClassTypes(): Promise<string[]> {
    const data = await this.json<Record<string, unknown>>('/object_info')
    return Object.keys(data).filter(Boolean).sort()
  }

  async listModelFolders(): Promise<string[]> {
    const data = await this.json<unknown>('/models')
    if (!Array.isArray(data)) return []
    return data.map(String).filter(Boolean).sort()
  }

  async listModels(folder: string): Promise<string[]> {
    const safe = folder.replace(/[^\w.-]+/g, '')
    if (!safe) return []
    const response = await this.request(`/models/${encodeURIComponent(safe)}`)
    this.throwIfAuthFailed(response, `/models/${safe}`)
    if (response.status === 404) {
      // ComfyUI devolve 404 quando a pasta ainda não foi criada/registrada; só trata como
      // Pod inacessível se /system_stats também falhar.
      try {
        await this.systemStatsRaw()
        return []
      } catch {
        throw new ComfyUnreachableError(`O ComfyUI respondeu 404 em /models/${safe}.`)
      }
    }
    if (response.status >= 500) {
      throw new ComfyUnreachableError(`O ComfyUI respondeu ${response.status} em /models/${safe}.`)
    }
    if (!response.ok) return []
    const data = (await response.json().catch(() => null)) as unknown
    if (!Array.isArray(data)) return []
    return data.map(String).filter(Boolean).sort()
  }

  async upload(localPath: string, remoteName: string): Promise<string> {
    const data = await fs.promises.readFile(localPath)
    const form = new FormData()
    form.append('image', new Blob([data]), remoteName)
    form.append('type', 'input')
    form.append('overwrite', 'true')
    const result = await this.json<{ name?: string; subfolder?: string }>(
      '/upload/image',
      { method: 'POST', body: form },
      UPLOAD_TIMEOUT_MS,
    )
    if (!result.name) throw new Error(`O ComfyUI não confirmou o envio de ${path.basename(localPath)}.`)
    return result.subfolder ? `${result.subfolder}/${result.name}` : result.name
  }

  async queuePrompt(workflow: ComfyApiWorkflow, clientId: string): Promise<string> {
    const response = await this.request('/prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: workflow, client_id: clientId }),
    })
    const body = (await response.json().catch(() => null)) as {
      prompt_id?: string
      error?: { message?: string; details?: string }
      node_errors?: unknown
    } | null
    if (response.status === 401) {
      this.throwIfAuthFailed(response, '/prompt')
    }
    if (response.status >= 500 || response.status === 404) {
      throw new ComfyUnreachableError(`O ComfyUI respondeu ${response.status} ao receber a cena.`)
    }
    if (!response.ok || !body?.prompt_id) {
      const detail = describeNodeErrors(body?.node_errors) || body?.error?.message || `HTTP ${response.status}`
      throw new Error(`O ComfyUI recusou o workflow: ${detail}`)
    }
    return body.prompt_id
  }

  async history(promptId: string): Promise<ComfyHistoryEntry | null> {
    const data = await this.json<Record<string, ComfyHistoryEntry>>(`/history/${encodeURIComponent(promptId)}`)
    return data[promptId] ?? null
  }

  async queue(): Promise<ComfyQueueState> {
    const data = await this.json<{ queue_running?: unknown[][]; queue_pending?: unknown[][] }>('/queue')
    const ids = (items: unknown[][] | undefined) =>
      (items ?? []).map((item) => String(item?.[1] ?? '')).filter(Boolean)
    return { running: ids(data.queue_running), pending: ids(data.queue_pending) }
  }

  async download(file: ComfyOutputFile, destPath: string): Promise<string> {
    const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder, type: file.type })
    const response = await this.request(`/view?${query.toString()}`, {}, DOWNLOAD_TIMEOUT_MS)
    if (response.status === 401) {
      this.throwIfAuthFailed(response, '/view')
    }
    if (!response.ok || !response.body) {
      throw new ComfyUnreachableError(`O ComfyUI respondeu ${response.status} ao baixar ${file.filename}.`)
    }
    const dest = uniqueExistingVideoPath(destPath)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    const partial = `${dest}.part`
    try {
      await pipeline(
        Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>),
        fs.createWriteStream(partial),
      )
      const finalDest = fs.existsSync(dest) ? uniqueExistingVideoPath(dest) : dest
      let renamed = false
      let lastRenameErr: unknown = null
      for (let attempt = 0; attempt < 6; attempt += 1) {
        try {
          fs.renameSync(partial, finalDest)
          renamed = true
          break
        } catch (err) {
          lastRenameErr = err
          const code = (err as NodeJS.ErrnoException)?.code
          if (code !== 'EPERM' && code !== 'EBUSY' && code !== 'EACCES') throw err
          await new Promise((r) => setTimeout(r, 80 * (attempt + 1)))
        }
      }
      if (!renamed) throw lastRenameErr
      return finalDest
    } catch (error) {
      fs.rmSync(partial, { force: true })
      const reason = error instanceof Error ? error.message : String(error)
      throw new ComfyUnreachableError(`O download de ${file.filename} falhou (${reason}).`)
    }
  }

  async deleteQueued(promptIds: string[]): Promise<void> {
    if (promptIds.length === 0) return
    await this.request('/queue', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ delete: promptIds }),
    })
  }

  async interrupt(): Promise<void> {
    await this.request('/interrupt', { method: 'POST' })
  }

  /** Enfileira download de modelo no ComfyUI-Manager do Pod (v4.2+ `/v2/manager` ou v3 `/manager`). */
  async queueManagerModelInstall(model: {
    name: string
    type: string
    base: string
    save_path: string
    description?: string
    reference?: string
    filename: string
    url: string
  }): Promise<void> {
    const routes = [
      '/v2/manager/queue/install_model',
      '/api/v2/manager/queue/install_model',
      '/manager/queue/install_model',
    ]
    const payload = {
      ...model,
      client_id: 'atlas-ai-studio',
      ui_id: `atlas-${model.filename.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)}-${Date.now().toString(36)}`,
    }
    let lastStatus = 0
    let lastBody = ''
    for (const route of routes) {
      let response: Response
      try {
        response = await this.request(
          route,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
          MANAGER_ENQUEUE_TIMEOUT_MS,
        )
      } catch (reqErr) {
        if (reqErr instanceof ComfyUnreachableError) {
          // Na 1ª chamada o ComfyUI-Manager 4.2 executa _capture_system_state() (30–70s); faz 1 retry seguro.
          await new Promise((r) => setTimeout(r, 3_000))
          response = await this.request(
            route,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(payload),
            },
            MANAGER_ENQUEUE_TIMEOUT_MS,
          )
        } else {
          throw reqErr
        }
      }
      this.throwIfAuthFailed(response, route)
      if (response.ok) return
      lastStatus = response.status
      lastBody = (await response.text().catch(() => '')).slice(0, 200)
      if (response.status === 404 || response.status === 405) continue
      if (response.status === 403) {
        throw new Error(
          'O ComfyUI-Manager do Pod bloqueou download remoto (security_level). Use o botão "Copiar Start Command" nas Configurações do ComfyUI no seu Template do RunPod.',
        )
      }
      break
    }
    if (lastStatus === 404 || lastStatus === 405) {
      throw new Error(
        `ComfyUI-Manager não aceitou download remoto neste Pod (HTTP ${lastStatus}).`,
      )
    }
    throw new Error(
      `Falha ao enfileirar download de ${model.filename} no Pod (HTTP ${lastStatus}${lastBody ? `: ${lastBody}` : ''}).`,
    )
  }

  /** Inicia o processamento da fila de downloads do ComfyUI-Manager (v4 POST JSON e fallback v3 GET). */
  async startManagerQueue(): Promise<void> {
    const attempts: Array<{ route: string; method: 'POST' | 'GET' }> = [
      { route: '/v2/manager/queue/start', method: 'POST' },
      { route: '/api/v2/manager/queue/start', method: 'POST' },
      { route: '/manager/queue/start', method: 'POST' },
      { route: '/manager/queue/start', method: 'GET' },
    ]
    for (const attempt of attempts) {
      const response = await this.request(
        attempt.route,
        attempt.method === 'POST'
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }
          : { method: 'GET' },
        MANAGER_START_TIMEOUT_MS,
      )
      this.throwIfAuthFailed(response, attempt.route)
      if (response.ok) return
      if (response.status === 404 || response.status === 405) continue
    }
  }

  /** Consulta o status da fila de downloads do ComfyUI-Manager (evita disparar workflow com arquivo parcialmente gravado). */
  async getManagerQueueStatus(): Promise<{
    isProcessing: boolean
    doneCount: number
    totalCount: number
    inProgressCount: number
  } | null> {
    const routes = ['/v2/manager/queue/status', '/api/v2/manager/queue/status', '/manager/queue/status']
    for (const route of routes) {
      try {
        const response = await this.request(route, { method: 'GET' }, 10_000)
        if (!response.ok) continue
        const data = (await response.json().catch(() => null)) as Record<string, unknown> | null
        if (!data || typeof data !== 'object') continue
        const isProcessing = Boolean(data.is_processing)
        const doneCount = Number(data.done_count ?? 0) || 0
        const totalCount = Number(data.total_count ?? 0) || 0
        const inProgressCount = Number(data.in_progress_count ?? (isProcessing ? 1 : 0)) || 0
        return { isProcessing, doneCount, totalCount, inProgressCount }
      } catch {
        /* tenta próxima rota */
      }
    }
    return null
  }
}
