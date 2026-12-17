/**
 * Cliente da RunPod REST API v2.
 * Base: https://api.runpod.io — paths /v2/...
 * Mutações documentadas usadas pelo Atlas: start/stop (action) e create pod.
 * Não há ação REST "migrate" — a migração automática do console é só no painel (beta).
 */

export const RUNPOD_API_V2_BASE = 'https://api.runpod.io'

export type RunpodV2Pod = {
  id: string
  name: string
  status?: string | null
  ports?: string[] | null
  gpu?: { id?: string | null; count?: number | null; memory?: number | null } | null
  dataCenterId?: string | null
  cloud?: string | null
  cost?: number | null
  actions?: string[] | null
  locked?: boolean | null
  stopAt?: string | null
  runtime?: {
    ports?: Array<{ private?: number | null; type?: string | null }> | null
  } | null
  template?: string | null
  image?: string | null
  /** Montagens de armazenamento (GET pod detalhado; lista pode omitir). */
  mounts?: {
    network?: Array<{ volumeId?: string | null; path?: string | null }> | null
    persistent?: { path?: string | null } | null
    global?: Array<{ volumeId?: string | null; path?: string | null }> | null
  } | null
}

export type RunpodV2GpuType = {
  id: string
  name?: string | null
  memory?: number | null
  price?: { secure?: number | null; community?: number | null } | null
  availability?: string | null
}

export type RunpodV2NetworkVolume = {
  id: string
  name?: string | null
  size?: number | null
  dataCenter?: string | null
}

export type RunpodV2GlobalVolume = {
  id: string
  name?: string | null
  createdAt?: string | null
  createdByUserId?: string | null
}

export type RunpodV2Template = {
  id: string
  name?: string | null
  image?: string | null
  serverless?: boolean | null
}

export type RunpodClientV2Options = {
  apiKey: string
  baseUrl?: string
  fetchFn?: typeof fetch
  timeoutMs?: number
  /** Retries só em GET com 429/5xx. */
  maxRetries?: number
  log?: (event: string, data?: Record<string, unknown>) => void
}

export class RunpodApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'RunpodApiError'
    this.status = status
  }
}

type Pagination = { nextCursor?: string | null; hasNextPage?: boolean }

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function describeHttpError(status: number, body: string): string {
  if (status === 401 || status === 403) return 'Chave da API do RunPod inválida.'
  if (status === 429) return 'A API do RunPod limitou as consultas. Espere um pouco e tente de novo.'
  if (status >= 500) return `A API do RunPod está indisponível (${status}).`
  const trimmed = body.replace(/\s+/g, ' ').trim().slice(0, 180)
  // Nunca ecoar possíveis tokens ou senhas que possam vir no corpo.
  const safe = trimmed
    .replace(/(Bearer|Basic)\s+[A-Za-z0-9._+/=-]+/gi, '$1 [redacted]')
    .replace(/(COMFYUI_PASSWORD|HF_TOKEN)\s*[:=]\s*[^\s,"'}]+/gi, '$1=[redacted]')
  return safe ? `A API do RunPod respondeu ${status}: ${safe}` : `A API do RunPod respondeu ${status}.`
}

function sanitizePath(path: string): string {
  return path.split('?')[0] ?? path
}

export class RunpodClientV2 {
  private readonly apiKey: string
  private readonly baseUrl: string
  private readonly fetchFn: typeof fetch
  private readonly timeoutMs: number
  private readonly maxRetries: number
  private readonly log?: (event: string, data?: Record<string, unknown>) => void

  constructor(options: RunpodClientV2Options) {
    const key = options.apiKey.trim()
    if (!key) throw new Error('Informe a chave da API do RunPod nas Configurações.')
    this.apiKey = key
    this.baseUrl = (options.baseUrl ?? RUNPOD_API_V2_BASE).replace(/\/+$/, '')
    this.fetchFn = options.fetchFn ?? fetch
    this.timeoutMs = options.timeoutMs ?? 15_000
    this.maxRetries = Math.max(0, options.maxRetries ?? 2)
    this.log = options.log
  }

  private async requestJson<T>(
    method: 'GET' | 'POST' | 'PATCH',
    path: string,
    body?: unknown,
    options?: { allowRetry?: boolean },
  ): Promise<T> {
    const allowRetry = options?.allowRetry ?? method === 'GET'
    let attempt = 0
    for (;;) {
      const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}`
      this.log?.('runpod.v2.request', { method, path: sanitizePath(path), attempt })
      let response: Response
      try {
        response = await this.fetchFn(url, {
          method,
          headers: {
            Authorization: `Bearer ${this.apiKey}`,
            Accept: 'application/json',
            ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body !== undefined ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(this.timeoutMs),
        })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        throw new Error(`Não foi possível falar com a API do RunPod (${reason}).`)
      }

      const text = await response.text()
      if (response.ok) {
        if (!text.trim()) return {} as T
        try {
          return JSON.parse(text) as T
        } catch {
          throw new Error('A API do RunPod devolveu uma resposta inválida.')
        }
      }

      const retryable =
        allowRetry &&
        (response.status === 429 || response.status === 502 || response.status === 503 || response.status === 504)
      if (retryable && attempt < this.maxRetries) {
        attempt += 1
        const backoff = Math.min(4_000, 400 * 2 ** attempt)
        this.log?.('runpod.v2.retry', { path: sanitizePath(path), status: response.status, attempt, backoff })
        await sleep(backoff)
        continue
      }

      if (response.status === 409) {
        throw new RunpodApiError(
          'A ação não é válida para o status atual do Pod (conflito 409). Atualize o status e tente de novo.',
          409,
        )
      }
      if (response.status === 400) {
        const detail = text.toLowerCase()
        if (
          detail.includes('not enough free gpus') ||
          detail.includes('free gpus on the host') ||
          detail.includes('host machine to start this pod')
        ) {
          throw new RunpodApiError(
            'Não há GPU livre na máquina física deste Pod (host sem capacidade). O Atlas pode recuperar com outro Pod ou um novo no mesmo Network Volume.',
            400,
          )
        }
        throw new RunpodApiError(
          describeHttpError(400, text) ||
            'Não há GPU livre na máquina do Pod (host sem capacidade). Tente outro Pod ou mais tarde.',
          400,
        )
      }

      throw new RunpodApiError(describeHttpError(response.status, text), response.status)
    }
  }

  private async getJson<T>(path: string): Promise<T> {
    return this.requestJson<T>('GET', path)
  }

  private async listAllPages<TItem>(
    path: string,
    bagKey: string,
    limit = 100,
  ): Promise<TItem[]> {
    const items: TItem[] = []
    let cursor: string | null = null
    for (let page = 0; page < 20; page += 1) {
      const params = new URLSearchParams()
      params.set('limit', String(limit))
      if (cursor) params.set('cursor', cursor)
      const payload = await this.getJson<Record<string, unknown> & { pagination?: Pagination }>(
        `${path}?${params.toString()}`,
      )
      const batch = payload[bagKey]
      if (Array.isArray(batch)) items.push(...(batch as TItem[]))
      if (!payload.pagination?.hasNextPage || !payload.pagination.nextCursor) break
      cursor = payload.pagination.nextCursor
    }
    return items
  }

  /** Valida a chave listando no máximo 1 pod (somente leitura). */
  async testApiKey(): Promise<{ ok: true }> {
    await this.getJson<{ pods?: RunpodV2Pod[] }>('/v2/pods?limit=1')
    return { ok: true }
  }

  async listPods(): Promise<RunpodV2Pod[]> {
    return this.listAllPages<RunpodV2Pod>('/v2/pods', 'pods')
  }

  async getPod(id: string): Promise<RunpodV2Pod> {
    const podId = id.trim()
    if (!podId) throw new Error('Informe o ID do pod.')
    return this.getJson<RunpodV2Pod>(`/v2/pods/${encodeURIComponent(podId)}`)
  }

  /**
   * Catálogo de GPUs. Com AVAILABILITY exige product=POD (contrato v2).
   * Somente leitura — não reserva capacidade.
   */
  async listGpuTypes(options?: { includeAvailability?: boolean }): Promise<RunpodV2GpuType[]> {
    const params = new URLSearchParams()
    if (options?.includeAvailability !== false) {
      params.set('include', 'AVAILABILITY')
      params.set('product', 'POD')
    }
    const qs = params.toString()
    const payload = await this.getJson<{ gpus?: RunpodV2GpuType[] }>(`/v2/catalog/gpus${qs ? `?${qs}` : ''}`)
    return Array.isArray(payload.gpus) ? payload.gpus : []
  }

  async listNetworkVolumes(): Promise<RunpodV2NetworkVolume[]> {
    return this.listAllPages<RunpodV2NetworkVolume>('/v2/network-volumes', 'networkVolumes')
  }

  /** GET /v2/global-volumes — lista os Global Volumes (elásticos, independentes de datacenter) da conta. */
  async listGlobalVolumes(): Promise<RunpodV2GlobalVolume[]> {
    return this.listAllPages<RunpodV2GlobalVolume>('/v2/global-volumes', 'globalVolumes')
  }

  async createGlobalVolume(body: { name: string }): Promise<RunpodV2GlobalVolume> {
    if (!body.name.trim()) throw new Error('Informe o nome do Global Volume.')
    return this.requestJson<RunpodV2GlobalVolume>('POST', '/v2/global-volumes', { name: body.name.trim() }, { allowRetry: false })
  }

  /**
   * POST /v2/network-volumes — cria um Network Volume persistente SOMENTE mediante autorização
   * explícita do usuário. O Atlas JAMAIS exclui automaticamente Network Volumes permanentes.
   */
  async createNetworkVolume(body: {
    name: string
    size: number
    dataCenter: string
    type?: 'STANDARD' | 'HIGH_PERFORMANCE'
  }): Promise<RunpodV2NetworkVolume> {
    const name = body.name?.trim()
    const dataCenter = body.dataCenter?.trim()
    const size = Math.floor(Number(body.size))
    if (!name) throw new Error('Informe o nome do Network Volume.')
    if (!dataCenter) throw new Error('Informe o datacenter do Network Volume.')
    if (!Number.isFinite(size) || size < 10 || size > 4096) {
      throw new Error('O tamanho do Network Volume deve estar entre 10 GB e 4096 GB.')
    }
    return this.requestJson<RunpodV2NetworkVolume>(
      'POST',
      '/v2/network-volumes',
      {
        name,
        size,
        dataCenter,
        ...(body.type ? { type: body.type } : {}),
      },
      { allowRetry: false },
    )
  }

  /**
   * Catálogo de datacenters (GET). Use include=GPU_AVAILABILITY para cruzar com Network Volumes.
   * Somente leitura — não cria volumes.
   */
  async listDataCenters(options?: {
    includeGpuAvailability?: boolean
  }): Promise<
    Array<{
      id: string
      name?: string | null
      region?: string | null
      networkVolumeTypes?: string[] | null
      globalNetwork?: boolean | null
      gpuAvailability?: Array<{ id: string; name?: string; availability: string }> | null
    }>
  > {
    const params = new URLSearchParams()
    if (options?.includeGpuAvailability !== false) {
      params.set('include', 'GPU_AVAILABILITY')
    }
    const qs = params.toString()
    const payload = await this.getJson<{
      dataCenters?: Array<{
        id: string
        name?: string | null
        region?: string | null
        networkVolumeTypes?: string[] | null
        globalNetwork?: boolean | null
        gpuAvailability?: Array<{ id: string; name?: string; availability: string }> | null
      }>
    }>(`/v2/catalog/datacenters${qs ? `?${qs}` : ''}`)
    return Array.isArray(payload.dataCenters) ? payload.dataCenters : []
  }

  /** Templates da conta do usuário (owned). Catálogo público fica para fases posteriores. */
  async listTemplates(): Promise<RunpodV2Template[]> {
    return this.listAllPages<RunpodV2Template>('/v2/templates', 'templates')
  }

  /** POST /v2/pods/{id}/action { action: "start" } — documentado. */
  async startPod(id: string, options?: { stopAt?: string }): Promise<RunpodV2Pod> {
    const podId = id.trim()
    if (!podId) throw new Error('Informe o ID do pod.')
    return this.requestJson<RunpodV2Pod>(
      'POST',
      `/v2/pods/${encodeURIComponent(podId)}/action`,
      { action: 'start', ...(options?.stopAt ? { stopAt: options.stopAt } : {}) },
      { allowRetry: false },
    )
  }

  /** Renova o prazo de desligamento nativo de um Pod já gerenciado pelo Atlas. */
  async setPodStopAt(id: string, stopAt: string): Promise<RunpodV2Pod> {
    const podId = id.trim()
    if (!podId || !Number.isFinite(Date.parse(stopAt))) throw new Error('Informe Pod e prazo de desligamento válidos.')
    return this.requestJson<RunpodV2Pod>('PATCH', `/v2/pods/${encodeURIComponent(podId)}`, { stopAt }, { allowRetry: false })
  }

  /** POST /v2/pods/{id}/action { action: "stop" } — documentado; não exclui o Pod. */
  async stopPod(id: string): Promise<RunpodV2Pod> {
    const podId = id.trim()
    if (!podId) throw new Error('Informe o ID do pod.')
    return this.requestJson<RunpodV2Pod>(
      'POST',
      `/v2/pods/${encodeURIComponent(podId)}/action`,
      { action: 'stop' },
      { allowRetry: false },
    )
  }

  /** POST /v2/pods/{id}/action { action: "terminate" } — exclui o Pod (não o Network Volume). */
  async terminatePod(id: string): Promise<RunpodV2Pod> {
    const podId = id.trim()
    if (!podId) throw new Error('Informe o ID do pod.')
    return this.requestJson<RunpodV2Pod>(
      'POST',
      `/v2/pods/${encodeURIComponent(podId)}/action`,
      { action: 'terminate' },
      { allowRetry: false },
    )
  }

  /**
   * POST /v2/pods — criar Pod (documentado).
   * Equivalente operacional à migração com Network Volume: anexa o volume existente
   * no mesmo DC. Não há endpoint REST de "Automatically migrate your Pod data".
   */
  async createPod(body: RunpodCreatePodRequest): Promise<RunpodV2Pod> {
    if (!body.name?.trim()) throw new Error('Informe o nome do Pod.')
    if (!body.image?.trim() && !body.templateId?.trim()) {
      throw new Error('Informe a imagem Docker ou um templateId.')
    }
    if (!body.gpu?.id?.trim()) throw new Error('Informe o tipo de GPU.')
    return this.requestJson<RunpodV2Pod>('POST', '/v2/pods', body, { allowRetry: false })
  }

  /** POST /v2/pods/{id}/exec — executa um comando argv dentro do container sem SSH (OpenAPI v2: timeoutSeconds <= 25). */
  async execPod(
    id: string,
    body: {
      command: string[]
      timeoutSeconds?: number
      cwd?: string
      env?: Record<string, string>
    },
  ): Promise<RunpodPodExecResult> {
    const podId = id.trim()
    if (!podId) throw new Error('Informe o ID do pod.')
    const clampedTimeout =
      body.timeoutSeconds != null && Number.isFinite(body.timeoutSeconds)
        ? Math.max(1, Math.min(25, Math.floor(body.timeoutSeconds)))
        : undefined
    const payload = clampedTimeout != null ? { ...body, timeoutSeconds: clampedTimeout } : body
    return this.requestJson<RunpodPodExecResult>(
      'POST',
      `/v2/pods/${encodeURIComponent(podId)}/exec`,
      payload,
      { allowRetry: false },
    )
  }

  /**
   * GET /v2/pods/{id}/logs — lê snapshot recente dos logs SSE do container/sistema (somente leitura).
   * Como a API v2 responde `text/event-stream` (keep-alive), interrompe a leitura após receber o backfill
   * inicial ou atingir `maxWaitMs` para não bloquear o polling.
   */
  async getPodLogs(
    id: string,
    options?: {
      source?: 'container' | 'system'
      tail?: number
      maxWaitMs?: number
    },
  ): Promise<RunpodPodLogEntry[]> {
    const podId = id.trim()
    if (!podId) throw new Error('Informe o ID do pod.')
    const params = new URLSearchParams()
    if (options?.source) params.set('source', options.source)
    params.set('tail', String(Math.max(1, Math.min(500, Math.floor(options?.tail ?? 80)))))
    const path = `/v2/pods/${encodeURIComponent(podId)}/logs?${params.toString()}`
    const url = `${this.baseUrl}${path}`
    const maxWaitMs = Math.max(400, Math.min(8_000, options?.maxWaitMs ?? 1_800))
    const controller = new AbortController()
    const hardTimer = setTimeout(() => controller.abort(), maxWaitMs)
    let idleTimer: ReturnType<typeof setTimeout> | null = null
    const entries: RunpodPodLogEntry[] = []

    try {
      this.log?.('runpod.v2.request', { method: 'GET', path: sanitizePath(path), attempt: 0 })
      const response = await this.fetchFn(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          Accept: 'text/event-stream',
        },
        signal: controller.signal,
      })

      if (!response.ok) {
        if (response.status === 401 || response.status === 403) {
          throw new RunpodApiError('Chave da API do RunPod inválida.', response.status)
        }
        return []
      }

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase()
      if (!response.body || !contentType.includes('text/event-stream')) {
        const raw = await response.text().catch(() => '')
        return parseRunpodSseLogText(raw)
      }

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let stopped = false
      let resolveStop!: () => void
      const stopPromise = new Promise<{ done: true; value: undefined }>((resolve) => {
        resolveStop = () => resolve({ done: true, value: undefined })
      })

      const stopReading = () => {
        if (stopped) return
        stopped = true
        controller.abort()
        void reader.cancel().catch(() => undefined)
        resolveStop()
      }

      clearTimeout(hardTimer)
      const streamHardTimer = setTimeout(stopReading, maxWaitMs)

      const bumpIdle = () => {
        if (idleTimer) clearTimeout(idleTimer)
        idleTimer = setTimeout(stopReading, 350)
      }

      try {
        for (;;) {
          if (stopped) break
          const { done, value } = await Promise.race([reader.read(), stopPromise])
          if (done || stopped) break
          if (value && value.byteLength > 0) {
            buffer += decoder.decode(value, { stream: true })
            const lines = buffer.split(/\r?\n/)
            buffer = lines.pop() ?? ''
            for (const rawLine of lines) {
              const parsed = parseRunpodSseDataLine(rawLine)
              if (parsed) {
                entries.push(parsed)
                bumpIdle()
              }
            }
            if (entries.length >= 250) {
              stopReading()
              break
            }
          }
        }
      } catch (readErr) {
        if (!stopped && !controller.signal.aborted) {
          throw readErr
        }
      } finally {
        clearTimeout(streamHardTimer)
        try {
          reader.releaseLock()
        } catch {
          /* ignore */
        }
      }

      if (buffer.trim()) {
        const parsed = parseRunpodSseDataLine(buffer)
        if (parsed) entries.push(parsed)
      }
      return entries
    } catch (err) {
      if (err instanceof RunpodApiError) throw err
      if (controller.signal.aborted) return entries
      return entries
    } finally {
      clearTimeout(hardTimer)
      if (idleTimer) clearTimeout(idleTimer)
    }
  }

  /** GET /v2/billing/pods — consulta histórico real de cobrança por Pod (somente leitura). */
  async listPodBilling(options?: {
    podId?: string
    lastN?: number
    bucketSize?: 'hour' | 'day' | 'month'
  }): Promise<RunpodPodBillingResponse> {
    const params = new URLSearchParams()
    if (options?.podId?.trim()) params.set('podId', options.podId.trim())
    if (options?.lastN != null && options.lastN > 0) params.set('lastN', String(Math.floor(options.lastN)))
    if (options?.bucketSize) params.set('bucketSize', options.bucketSize)
    const qs = params.toString()
    return this.getJson<RunpodPodBillingResponse>(`/v2/billing/pods${qs ? `?${qs}` : ''}`)
  }
}

export type RunpodPodLogEntry = {
  source?: string
  line: string
  ts?: string
}

function parseRunpodSseDataLine(rawLine: string): RunpodPodLogEntry | null {
  const trimmed = rawLine.trim()
  if (!trimmed || trimmed.startsWith(':') || trimmed.startsWith('id:') || trimmed.startsWith('event:')) {
    return null
  }
  const payload = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed
  if (!payload) return null
  if (payload.startsWith('{')) {
    try {
      const obj = JSON.parse(payload) as { source?: unknown; line?: unknown; ts?: unknown }
      if (typeof obj.line === 'string') {
        return {
          source: typeof obj.source === 'string' ? obj.source : undefined,
          line: obj.line,
          ts: typeof obj.ts === 'string' ? obj.ts : undefined,
        }
      }
    } catch {
      /* fallback abaixo */
    }
  }
  return { line: payload }
}

function parseRunpodSseLogText(text: string): RunpodPodLogEntry[] {
  const out: RunpodPodLogEntry[] = []
  for (const rawLine of text.split(/\r?\n/)) {
    const parsed = parseRunpodSseDataLine(rawLine)
    if (parsed) out.push(parsed)
  }
  return out
}

export type RunpodPodExecResult = {
  stdout?: string
  stderr?: string
  exitCode?: number | null
  timedOut?: boolean
  truncated?: boolean
}

export type RunpodPodBillingRecord = {
  podId: string
  startTime?: string
  endTime?: string
  gpuAmount?: number
  cpuAmount?: number
  diskAmount?: number
  totalAmount?: number
  gpu?: number
  cpu?: number
  disk?: number
  total?: number
  [key: string]: unknown
}

export type RunpodPodBillingResponse = {
  records?: RunpodPodBillingRecord[]
  metadata?: Record<string, unknown>
}

/** Corpo alinhado a CreatePodRequest (OpenAPI v2). */
export type RunpodCreatePodRequest = {
  name: string
  image?: string
  templateId?: string
  cloud?: 'SECURE' | 'COMMUNITY'
  dataCenterIds?: string[]
  gpu: { id: string; count?: number }
  ports?: string[]
  disk?: number
  /** Prazo de segurança remoto; não depende do processo Electron. */
  stopAt?: string
  restarts?: { policy: 'ON_FAILURE' | 'NEVER'; max?: number; terminateOnExit?: boolean }
  startJupyter?: boolean
  startSsh?: boolean
  args?: string
  entrypoint?: string[]
  cmd?: string[]
  env?: Record<string, string>
  mounts?: {
    persistent?: { size: number; path: string }
    network?: Array<{ volumeId: string; path: string }>
    /** No máximo 1 Global Volume; mutuamente exclusivo com `persistent` na API v2 (HTTP 400 se combinados). */
    global?: Array<{ volumeId: string; path?: string }>
  }
}
