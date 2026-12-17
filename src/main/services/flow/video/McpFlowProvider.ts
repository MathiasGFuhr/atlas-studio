import fs from 'node:fs'
import path from 'node:path'
import type { FlowProviderCapabilities } from '../../../../shared/flowVideo'
import { PersistentFlowMcpSession } from './PersistentFlowMcpSession'
import type {
  FlowDownloadedAssetInfo,
  FlowImageSubmitRequest,
  FlowJobSubmission,
  FlowProvider,
  FlowProviderConnectionStatus,
  FlowProviderJobResult,
  FlowRemoteAssetRef,
  FlowVideoSubmitRequest,
} from './FlowProvider'

export type McpFlowProviderConfig = {
  /** Comando executável do servidor MCP stdio (opcional). */
  mcpCommand: string
  mcpArgs: string[]
  /** URL HTTP local do controlador Flow (apenas 127.0.0.1/localhost). */
  localHttpUrl: string
  /** Token secreto lido apenas no processo main (nunca exposto ao renderer/logs). */
  authToken?: string | null
  timeoutMs?: number
}

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

export function isLoopbackHttpUrl(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
  } catch {
    return false
  }
}

function emptyDisconnectedCapabilities(
  providerId: string,
  kind: 'mcp_stdio' | 'local_http',
  label: string,
  error: string,
): FlowProviderCapabilities {
  return {
    providerId,
    providerKind: kind,
    providerLabel: label,
    isMock: false,
    connected: false,
    authenticated: false,
    authHint: error,
    supportsCancelJob: false,
    maxConcurrency: 1,
    maxReferenceImages: 0,
    maxReferenceSizeBytes: 0,
    supportedReferenceMimeTypes: [],
    supportsPriority: false,
    priorities: [],
    directVideo: {
      supported: false,
      supportsReferenceImages: false,
      models: [],
      durations: [],
      aspectRatios: [],
      resolutions: [],
    },
    image: {
      supported: false,
      supportsReferenceImages: false,
      models: [],
      aspectRatios: [],
      maxVariants: 0,
    },
    imageToVideo: {
      supported: false,
      models: [],
      durations: [],
      aspectRatios: [],
      resolutions: [],
    },
    discoveredAt: new Date().toISOString(),
    error,
  }
}

type DiscoveredMcpTools = {
  names: string[]
  capabilitiesTool: string | null
  submitImageTool: string | null
  submitVideoTool: string | null
  getJobTool: string | null
  downloadTool: string | null
  cancelTool: string | null
}

function pickTool(names: string[], candidates: string[]): string | null {
  const lowerMap = new Map(names.map((n) => [n.toLowerCase(), n]))
  for (const c of candidates) {
    const found = lowerMap.get(c.toLowerCase())
    if (found) return found
  }
  return null
}

/**
 * Adaptador real para controlador local Google Flow via MCP stdio (JSON-RPC 2.0)
 * ou HTTP local (estritamente loopback 127.0.0.1/localhost).
 * Nunca expõe segredos em logs nem simula geração bem-sucedida quando desconectado.
 */
export class McpFlowProvider implements FlowProvider {
  readonly id = 'mcp'
  readonly isMock = false

  private discoveredTools: DiscoveredMcpTools | null = null
  private lastCapabilities: FlowProviderCapabilities | null = null
  private capabilitiesAt = 0
  private configKey = ''
  private session: PersistentFlowMcpSession | null = null
  private discoveryInFlight: Promise<DiscoveredMcpTools> | null = null
  private capabilityInFlight: Promise<FlowProviderCapabilities> | null = null

  private syncConfig(cfg: McpFlowProviderConfig): void {
    const key = JSON.stringify([cfg.mcpCommand, cfg.mcpArgs, cfg.localHttpUrl, cfg.authToken, cfg.timeoutMs])
    if (key === this.configKey) return
    this.close()
    this.configKey = key
  }

  close(): void {
    this.session?.close()
    this.session = null
    this.discoveredTools = null
    this.discoveryInFlight = null
    this.capabilityInFlight = null
    this.lastCapabilities = null
    this.capabilitiesAt = 0
  }

  getCachedCapabilities(): FlowProviderCapabilities | null {
    this.syncConfig(this.getConfig())
    return this.session && !this.session.alive ? null : this.lastCapabilities
  }

  invalidateCapabilitiesCache(): void {
    this.capabilitiesAt = 0
  }

  private getSession(cfg: McpFlowProviderConfig): PersistentFlowMcpSession {
    if (JSON.stringify([cfg.mcpCommand, cfg.mcpArgs, cfg.localHttpUrl, cfg.authToken, cfg.timeoutMs]) !==
        JSON.stringify([this.getConfig().mcpCommand, this.getConfig().mcpArgs, this.getConfig().localHttpUrl, this.getConfig().authToken, this.getConfig().timeoutMs])) {
      throw new Error('Configuração MCP mudou durante a solicitação.')
    }
    this.syncConfig(cfg)
    if (this.session && !this.session.alive) {
      this.session.close()
      this.session = null
      this.discoveredTools = null
      this.discoveryInFlight = null
    }
    this.session ??= new PersistentFlowMcpSession(cfg.mcpCommand, cfg.mcpArgs, cfg.timeoutMs ?? 15_000)
    return this.session
  }

  private readonly fetchImpl: typeof fetch

  constructor(
    private readonly getConfig: () => McpFlowProviderConfig,
    options: { fetchImpl?: typeof fetch } = {},
  ) {
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch
  }

  get kind(): 'mcp_stdio' | 'local_http' {
    return this.getConfig().mcpCommand.trim() ? 'mcp_stdio' : 'local_http'
  }

  get label(): string {
    return this.kind === 'mcp_stdio' ? 'Conector MCP Local (Flow)' : 'Controlador HTTP Local (Flow)'
  }

  get supportsCancelJob(): boolean {
    return Boolean(this.lastCapabilities?.supportsCancelJob)
  }

  async getStatus(): Promise<FlowProviderConnectionStatus> {
    const caps = await this.capabilities()
    return {
      providerId: this.id,
      kind: caps.providerKind,
      label: caps.providerLabel,
      isMock: false,
      connected: caps.connected,
      authenticated: caps.authenticated,
      message:
        caps.error ||
        (caps.connected
          ? caps.authenticated
            ? 'Conectado e autenticado na sessão local do Flow.'
            : 'Conectado ao controlador local, mas aguardando login/autenticação no Flow.'
          : 'Nenhum conector MCP ou controlador HTTP local do Google Flow configurado/ativo.'),
    }
  }

  async capabilities(options: { forceRefresh?: boolean; probeMode?: 'quick' | 'full'; skipProjects?: boolean } = {}): Promise<FlowProviderCapabilities> {
    const cfg = this.getConfig()
    this.syncConfig(cfg)
    if (!options.forceRefresh && (!this.session || this.session.alive) && this.lastCapabilities && Date.now() - this.capabilitiesAt < 20_000) return this.lastCapabilities
    if (this.capabilityInFlight) return this.capabilityInFlight
    const key = this.configKey
    const promise = this.fetchCapabilities(cfg).then((caps) => {
      if (this.configKey === key && this.capabilityInFlight === promise) {
        this.lastCapabilities = caps
        this.capabilitiesAt = Date.now()
      }
      return caps
    }).finally(() => {
      if (this.capabilityInFlight === promise) this.capabilityInFlight = null
    })
    this.capabilityInFlight = promise
    return promise
  }

  private async fetchCapabilities(cfg: McpFlowProviderConfig): Promise<FlowProviderCapabilities> {
    if (cfg.mcpCommand.trim()) {
      try {
        const tools = await this.discoverMcpTools(cfg)

        if (tools.capabilitiesTool) {
          const raw = await this.callMcpTool(cfg, tools.capabilitiesTool, {})
          const normalized = this.normalizeCapabilities(raw, 'mcp_stdio', this.label, Boolean(tools.cancelTool))

          return normalized
        }
        const inferred = this.inferCapabilitiesFromToolNames(tools)

        return inferred
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        const disconnected = emptyDisconnectedCapabilities(this.id, 'mcp_stdio', this.label, msg)

        return disconnected
      }
    }

    const httpUrl = cfg.localHttpUrl.trim()
    if (!httpUrl) {
      const msg =
        'Nenhum servidor MCP ou endpoint HTTP local (127.0.0.1) do Flow configurado. Configure em "Conectar Flow" ou use o Modo Simulado para testes.'
      const disconnected = emptyDisconnectedCapabilities(this.id, 'local_http', this.label, msg)

      return disconnected
    }

    if (!isLoopbackHttpUrl(httpUrl)) {
      const msg = 'Por segurança, o controlador HTTP do Flow aceita apenas endereços locais (127.0.0.1 / localhost).'
      const disconnected = emptyDisconnectedCapabilities(this.id, 'local_http', this.label, msg)

      return disconnected
    }

    try {
      const res = await this.fetchLocalJson(cfg, '/capabilities', { method: 'GET' })
      const normalized = this.normalizeCapabilities(res, 'local_http', this.label)

      return normalized
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      const disconnected = emptyDisconnectedCapabilities(
        this.id,
        'local_http',
        this.label,
        `Controlador HTTP local indisponível em ${httpUrl}: ${msg}`,
      )

      return disconnected
    }
  }

  async submitImage(req: FlowImageSubmitRequest): Promise<FlowJobSubmission> {
    const cfg = this.getConfig()
    const caps = await this.capabilities()
    if (!caps.connected || !caps.authenticated) throw new Error(caps.error || caps.authHint || 'Conector Flow não autenticado.')
    if (cfg.mcpCommand.trim()) {
      const tools = await this.discoverMcpTools(cfg)
      if (!tools.submitImageTool) {
        throw new Error('O servidor MCP conectado não expõe ferramenta de geração de imagem.')
      }
      const res = (await this.callMcpTool(cfg, tools.submitImageTool, req, true)) as Record<string, unknown>
      return {
        externalJobId: this.requireJobId(res),
        acceptedAt: String(res.acceptedAt ?? new Date().toISOString()),
        resolvedFlowProjectId: typeof res.resolvedFlowProjectId === 'string' ? res.resolvedFlowProjectId : null,
        resolvedFlowProjectTitle: typeof res.resolvedFlowProjectTitle === 'string' ? res.resolvedFlowProjectTitle : null,
      }
    }

    const res = (await this.fetchLocalJson(cfg, '/jobs/image', {
      method: 'POST',
      body: JSON.stringify(req),
    })) as Record<string, unknown>
    return {
      externalJobId: this.requireJobId(res),
      acceptedAt: String(res.acceptedAt ?? new Date().toISOString()),
        resolvedFlowProjectId: typeof res.resolvedFlowProjectId === 'string' ? res.resolvedFlowProjectId : null,
        resolvedFlowProjectTitle: typeof res.resolvedFlowProjectTitle === 'string' ? res.resolvedFlowProjectTitle : null,
    }
  }

  async submitVideo(req: FlowVideoSubmitRequest): Promise<FlowJobSubmission> {
    const cfg = this.getConfig()
    const caps = await this.capabilities()
    if (!caps.connected || !caps.authenticated) throw new Error(caps.error || caps.authHint || 'Conector Flow não autenticado.')
    if (cfg.mcpCommand.trim()) {
      const tools = await this.discoverMcpTools(cfg)
      if (!tools.submitVideoTool) {
        throw new Error('O servidor MCP conectado não expõe ferramenta de geração de vídeo.')
      }
      const res = (await this.callMcpTool(cfg, tools.submitVideoTool, req, true)) as Record<string, unknown>
      return {
        externalJobId: this.requireJobId(res),
        acceptedAt: String(res.acceptedAt ?? new Date().toISOString()),
        resolvedFlowProjectId: typeof res.resolvedFlowProjectId === 'string' ? res.resolvedFlowProjectId : null,
        resolvedFlowProjectTitle: typeof res.resolvedFlowProjectTitle === 'string' ? res.resolvedFlowProjectTitle : null,
      }
    }

    const res = (await this.fetchLocalJson(cfg, '/jobs/video', {
      method: 'POST',
      body: JSON.stringify(req),
    })) as Record<string, unknown>
    return {
      externalJobId: this.requireJobId(res),
      acceptedAt: String(res.acceptedAt ?? new Date().toISOString()),
        resolvedFlowProjectId: typeof res.resolvedFlowProjectId === 'string' ? res.resolvedFlowProjectId : null,
        resolvedFlowProjectTitle: typeof res.resolvedFlowProjectTitle === 'string' ? res.resolvedFlowProjectTitle : null,
    }
  }

  async getJob(externalJobId: string): Promise<FlowProviderJobResult> {
    const cfg = this.getConfig()
    if (cfg.mcpCommand.trim()) {
      const tools = await this.discoverMcpTools(cfg)
      if (!tools.getJobTool) {
        throw new Error('O servidor MCP conectado não expõe consulta de status do job.')
      }
      const res = (await this.callMcpTool(cfg, tools.getJobTool, { externalJobId })) as Record<string, unknown>
      return this.normalizeJobResult(externalJobId, res)
    }

    const res = (await this.fetchLocalJson(cfg, `/jobs/${encodeURIComponent(externalJobId)}`, {
      method: 'GET',
    })) as Record<string, unknown>
    return this.normalizeJobResult(externalJobId, res)
  }

  async downloadAsset(assetRef: FlowRemoteAssetRef, destPath: string): Promise<FlowDownloadedAssetInfo> {
    await fs.promises.mkdir(path.dirname(destPath), { recursive: true })
    const cfg = this.getConfig()

    if (assetRef.uri.startsWith('file://')) {
      const localSrc = decodeURIComponent(new URL(assetRef.uri).pathname.replace(/^\/([a-zA-Z]:)/, '$1'))
      await this.copyAtomically(localSrc, destPath)
      const stat = await fs.promises.stat(destPath)
      return { filePath: destPath, mimeType: assetRef.mimeType, fileSize: stat.size }
    }

    if (fs.existsSync(assetRef.uri) && fs.statSync(assetRef.uri).isFile()) {
      await this.copyAtomically(assetRef.uri, destPath)
      const stat = await fs.promises.stat(destPath)
      return { filePath: destPath, mimeType: assetRef.mimeType, fileSize: stat.size }
    }

    if (cfg.mcpCommand.trim()) {
      const tools = await this.discoverMcpTools(cfg)
      if (!tools.downloadTool) {
        throw new Error('O servidor MCP conectado não expõe download de asset.')
      }
      const res = (await this.callMcpTool(cfg, tools.downloadTool, {
        assetRef,
        destPath,
      })) as Record<string, unknown>
      const tmpPath = `${destPath}.${process.pid}.${Date.now()}.part`
      if (typeof res.base64 === 'string') {
        await fs.promises.writeFile(tmpPath, Buffer.from(res.base64, 'base64'))
        await fs.promises.rename(tmpPath, destPath)
      } else if (typeof res.filePath === 'string' && fs.existsSync(res.filePath)) {
        if (path.resolve(res.filePath) !== path.resolve(destPath)) {
          await this.copyAtomically(res.filePath, destPath)
        }
      } else {
        throw new Error('O servidor MCP não retornou o arquivo baixado.')
      }
      const stat = await fs.promises.stat(destPath)
      return {
        filePath: destPath,
        mimeType: String(res.mimeType ?? assetRef.mimeType),
        fileSize: stat.size,
      }
    }

    if (!isLoopbackHttpUrl(cfg.localHttpUrl) && !isLoopbackHttpUrl(assetRef.uri)) {
      throw new Error('Download bloqueado: URL fora do controlador local.')
    }

    const targetUrl = isLoopbackHttpUrl(assetRef.uri)
      ? assetRef.uri
      : new URL(`/assets/${encodeURIComponent(assetRef.id)}`, cfg.localHttpUrl).toString()
    const headers: Record<string, string> = {}
    if (cfg.authToken?.trim()) {
      headers.Authorization = `Bearer ${cfg.authToken.trim()}`
    }
    const resp = await this.fetchImpl(targetUrl, { headers, redirect: 'error', signal: AbortSignal.timeout(180_000) })
    if (!resp.ok) {
      throw new Error(`Falha ao baixar asset do controlador local (HTTP ${resp.status}).`)
    }
    const buf = Buffer.from(await resp.arrayBuffer())
    const tmpPath = `${destPath}.${process.pid}.${Date.now()}.part`
    await fs.promises.writeFile(tmpPath, buf)
    await fs.promises.rename(tmpPath, destPath)
    return {
      filePath: destPath,
      mimeType: resp.headers.get('content-type') || assetRef.mimeType,
      fileSize: buf.length,
    }
  }

  private async copyAtomically(source: string, dest: string): Promise<void> {
    if (path.resolve(source) === path.resolve(dest)) return
    const tmp = `${dest}.${process.pid}.${Date.now()}.part`
    try {
      await fs.promises.copyFile(source, tmp)
      await fs.promises.rename(tmp, dest)
    } finally {
      await fs.promises.rm(tmp, { force: true }).catch(() => undefined)
    }
  }

  async cancelJob(externalJobId: string): Promise<boolean> {
    const caps = this.getCachedCapabilities() ?? (await this.capabilities())
    if (!caps.supportsCancelJob) return false
    const cfg = this.getConfig()
    if (cfg.mcpCommand.trim()) {
      const tools = await this.discoverMcpTools(cfg)
      if (!tools.cancelTool) return false
      await this.callMcpTool(cfg, tools.cancelTool, { externalJobId })
      return true
    }
    await this.fetchLocalJson(cfg, `/jobs/${encodeURIComponent(externalJobId)}/cancel`, {
      method: 'POST',
    })
    return true
  }

  private normalizeJobResult(externalJobId: string, raw: Record<string, unknown>): FlowProviderJobResult {
    const statusRaw = String(raw?.status ?? '')
    if (!['queued', 'running', 'completed', 'failed', 'cancelled'].includes(statusRaw)) throw new Error('Status do job MCP inválido; reconciliação necessária.')
    const status =
      statusRaw === 'queued' ||
      statusRaw === 'running' ||
      statusRaw === 'completed' ||
      statusRaw === 'failed' ||
      statusRaw === 'cancelled'
        ? statusRaw
        : 'running'
    const assets = Array.isArray(raw.assets)
      ? raw.assets
          .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
          .map((a, idx) => ({
            id: String(a.id ?? `${externalJobId}-asset-${idx + 1}`),
            uri: String(a.uri ?? a.url ?? a.filePath ?? ''),
            mimeType: String(a.mimeType ?? 'application/octet-stream'),
            fileName: typeof a.fileName === 'string' ? a.fileName : undefined,
            metadata: a.metadata && typeof a.metadata === 'object' ? a.metadata as Record<string, unknown> : undefined,
          }))
          .filter((a) => Boolean(a.uri))
      : undefined
    return {
      externalJobId,
      status,
      stageLabel: typeof raw.stageLabel === 'string' ? raw.stageLabel : null,
      providerRawStatus: typeof raw.providerRawStatus === 'string' ? raw.providerRawStatus : statusRaw,
      flowProjectId: typeof raw.flowProjectId === 'string' ? raw.flowProjectId : null,
      resolvedFlowProjectId: typeof raw.resolvedFlowProjectId === 'string' ? raw.resolvedFlowProjectId : null,
      finishedAt: typeof raw.finishedAt === 'string' ? raw.finishedAt : null,
      assets,
      errorMessage: typeof raw.errorMessage === 'string' ? raw.errorMessage : null,
      creditsUsed: typeof raw.creditsUsed === 'number' ? raw.creditsUsed : null,
    }
  }

  private normalizeCapabilities(
    raw: unknown,
    kind: 'mcp_stdio' | 'local_http',
    label: string,
    supportsCancelFallback = false,
  ): FlowProviderCapabilities {
    const obj = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const direct = (obj.directVideo && typeof obj.directVideo === 'object' ? obj.directVideo : {}) as Record<
      string,
      unknown
    >
    const image = (obj.image && typeof obj.image === 'object' ? obj.image : {}) as Record<string, unknown>
    const i2v = (obj.imageToVideo && typeof obj.imageToVideo === 'object' ? obj.imageToVideo : {}) as Record<
      string,
      unknown
    >
    return {
      ...obj,
      providerId: this.id,
      providerKind: kind,
      providerLabel: typeof obj.providerLabel === 'string' ? obj.providerLabel : label,
      isMock: false,
      connected: obj.connected === true,
      authenticated: Boolean(obj.authenticated),
      authHint: typeof obj.authHint === 'string' ? obj.authHint : null,
      supportsCancelJob:
        typeof obj.supportsCancelJob === 'boolean' ? obj.supportsCancelJob : supportsCancelFallback,
      maxConcurrency: Math.max(1, Number(obj.maxConcurrency) || 1),
      maxReferenceImages: Math.max(0, Number(obj.maxReferenceImages) || 0),
      maxReferenceSizeBytes: Math.max(0, Number(obj.maxReferenceSizeBytes) || 10 * 1024 * 1024),
      supportedReferenceMimeTypes: Array.isArray(obj.supportedReferenceMimeTypes)
        ? obj.supportedReferenceMimeTypes.map(String)
        : ['image/png', 'image/jpeg', 'image/webp'],
      supportsPriority: Boolean(obj.supportsPriority),
      priorities: Array.isArray(obj.priorities) ? (obj.priorities as Array<'normal' | 'high'>) : ['normal'],
      directVideo: {
        supported: Boolean(direct.supported),
        supportsReferenceImages: Boolean(direct.supportsReferenceImages),
        models: Array.isArray(direct.models) ? direct.models : [],
        durations: Array.isArray(direct.durations) ? direct.durations.map(Number) : [],
        aspectRatios: Array.isArray(direct.aspectRatios) ? direct.aspectRatios.map(String) : [],
        resolutions: Array.isArray(direct.resolutions) ? direct.resolutions.map(String) : [],
      },
      image: {
        supported: Boolean(image.supported),
        supportsReferenceImages: Boolean(image.supportsReferenceImages),
        models: Array.isArray(image.models) ? image.models : [],
        aspectRatios: Array.isArray(image.aspectRatios) ? image.aspectRatios.map(String) : [],
        maxVariants: Math.max(1, Number(image.maxVariants) || 1),
      },
      imageToVideo: {
        supported: Boolean(i2v.supported),
        models: Array.isArray(i2v.models) ? i2v.models : [],
        durations: Array.isArray(i2v.durations) ? i2v.durations.map(Number) : [],
        aspectRatios: Array.isArray(i2v.aspectRatios) ? i2v.aspectRatios.map(String) : [],
        resolutions: Array.isArray(i2v.resolutions) ? i2v.resolutions.map(String) : [],
      },
      discoveredAt: new Date().toISOString(),
      error: typeof obj.error === 'string' ? obj.error : null,
    }
  }

  private inferCapabilitiesFromToolNames(tools: DiscoveredMcpTools): FlowProviderCapabilities {
    const hasImage = Boolean(tools.submitImageTool)
    const hasVideo = Boolean(tools.submitVideoTool)
    return {
      providerId: this.id,
      providerKind: 'mcp_stdio',
      providerLabel: this.label,
      isMock: false,
      connected: true,
      authenticated: false,
      authHint: 'O servidor MCP precisa expor capacidades e autenticação verificadas.',
      supportsCancelJob: Boolean(tools.cancelTool),
      maxConcurrency: 1,
      maxReferenceImages: 4,
      maxReferenceSizeBytes: 10 * 1024 * 1024,
      supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
      supportsPriority: false,
      priorities: ['normal'],
      directVideo: {
        supported: hasVideo,
        supportsReferenceImages: false,
        models: [],
        durations: [],
        aspectRatios: ['16:9', '9:16'],
        resolutions: [],
      },
      image: {
        supported: hasImage,
        supportsReferenceImages: true,
        models: [],
        aspectRatios: ['16:9', '9:16', '1:1'],
        maxVariants: 1,
      },
      imageToVideo: {
        supported: hasVideo,
        models: [],
        durations: [],
        aspectRatios: ['16:9', '9:16'],
        resolutions: [],
      },
      discoveredAt: new Date().toISOString(),
      error: null,
    }
  }

  private async fetchLocalJson(
    cfg: McpFlowProviderConfig,
    endpointPath: string,
    init: RequestInit,
  ): Promise<unknown> {
    if (!isLoopbackHttpUrl(cfg.localHttpUrl)) {
      throw new Error('Endereço HTTP local inválido ou não-loopback.')
    }
    const url = new URL(endpointPath, cfg.localHttpUrl).toString()
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(init.headers as Record<string, string> | undefined),
    }
    if (cfg.authToken?.trim()) {
      headers.Authorization = `Bearer ${cfg.authToken.trim()}`
    }
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), cfg.timeoutMs ?? 10_000)
    try {
      const resp = await this.fetchImpl(url, { ...init, headers, signal: controller.signal, redirect: 'error' })
      if (!resp.ok) {
        const text = await resp.text().catch(() => '')
        throw new Error(text || `HTTP ${resp.status}`)
      }
      return await resp.json()
    } finally {
      clearTimeout(timeout)
    }
  }

  private requireJobId(res: Record<string, unknown>): string {
    const id = String(res?.externalJobId ?? res?.jobId ?? res?.id ?? '').trim()
    if (!id) throw new Error('[UNCERTAIN_SUBMIT] Servidor MCP não retornou ID do job; reconciliação necessária.')
    return id
  }

  private async discoverMcpTools(cfg: McpFlowProviderConfig): Promise<DiscoveredMcpTools> {
    const session = this.getSession(cfg)
    if (this.discoveredTools) return this.discoveredTools
    if (this.discoveryInFlight) return this.discoveryInFlight
    const promise = (async () => {
      const names: string[] = []
      let cursor: string | undefined
      const visited = new Set<string>()
      do {
        const result = await session.request('tools/list', cursor ? { cursor } : {}) as {
          tools?: Array<{ name?: string }>
          nextCursor?: string
        }
        names.push(...(result.tools ?? []).map((t) => String(t.name ?? '')).filter(Boolean))
        cursor = result.nextCursor
        if (cursor && (visited.has(cursor) || visited.size >= 100)) throw new Error('Paginação MCP inválida.')
        if (cursor) visited.add(cursor)
      } while (cursor)
      const tools: DiscoveredMcpTools = {
        names,
        capabilitiesTool: pickTool(names, ['flow_capabilities', 'capabilities', 'get_capabilities']),
        submitImageTool: pickTool(names, ['flow_submit_image', 'submit_image', 'generate_image']),
        submitVideoTool: pickTool(names, ['flow_submit_video', 'submit_video', 'generate_video']),
        getJobTool: pickTool(names, ['flow_get_job', 'get_job', 'job_status']),
        downloadTool: pickTool(names, ['flow_download_asset', 'download_asset']),
        cancelTool: pickTool(names, ['flow_cancel_job', 'cancel_job']),
      }
      if (this.session === session) this.discoveredTools = tools
      return tools
    })().finally(() => {
      if (this.discoveryInFlight === promise) this.discoveryInFlight = null
    })
    this.discoveryInFlight = promise
    return promise
  }

  private async callMcpTool(
    cfg: McpFlowProviderConfig,
    toolName: string,
    args: unknown,
    submission = false,
  ): Promise<unknown> {
    const session = this.getSession(cfg)
    try {
      const callRes = await session.request('tools/call', { name: toolName, arguments: args },
        cfg.timeoutMs ?? (submission ? 60_000 : 30_000)) as {
          content?: Array<{ type?: string; text?: string }>; structuredContent?: unknown; isError?: boolean
        }
      if (callRes?.isError) {
        throw new Error(callRes.content?.map((c) => c.text).filter(Boolean).join('\n') || 'Erro na ferramenta MCP.')
      }
      if (callRes?.structuredContent && typeof callRes.structuredContent === 'object') return callRes.structuredContent
      const text = callRes?.content?.find((c) => c.type === 'text')?.text
      if (text) {
        try { return JSON.parse(text) } catch { return { text } }
      }
      return callRes
    } catch (error) {
      if (submission) throw new Error('[UNCERTAIN_SUBMIT] Resposta de submissão MCP não confirmada; verifique o job no Flow.', { cause: error })
      throw error
    }
  }
}
