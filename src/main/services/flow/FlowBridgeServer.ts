import crypto from 'node:crypto'
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import {
  FLOW_BRIDGE_DEFAULT_PORT,
  type FlowBridgeCommand,
  type FlowBridgeStatus,
  type FlowDownloadIngestResult,
  type FlowProjectSnapshot,
  type FlowQueueRunState,
  type FlowSceneStatus,
} from '../../../shared/flowStudio'

export type FlowBridgeExtensionStatusUpdate = {
  extensionVersion?: string | null
  flowTabReady?: boolean
  flowUrl?: string | null
  queueState?: FlowQueueRunState
  inFlightCount?: number
  blockerReason?: string | null
  sceneUpdate?: {
    projectId: string
    sceneNumber: number
    status: FlowSceneStatus
    errorMessage?: string | null
  }
}

export type FlowBridgeServerDeps = {
  port?: number
  token?: string
  extensionDir?: () => string | null
  getActiveProjectId: () => string | null
  getSnapshot: () => FlowProjectSnapshot | null
  isAllowedRefFile: (projectId: string, filePath: string) => boolean
  onExtensionStatus: (update: FlowBridgeExtensionStatusUpdate) => void
  onIngest4k: (input: {
    projectId: string
    sceneNumber: number
    tempFilePath: string
    mimeType?: string | null
  }) => FlowDownloadIngestResult
  onStatusChanged?: (status: FlowBridgeStatus) => void
}

function mimeFromExt(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  if (ext === '.gif') return 'image/gif'
  return 'image/png'
}

function isAllowedOrigin(origin: string | undefined): boolean {
  if (!origin) return true
  return origin.startsWith('chrome-extension://') || origin.startsWith('moz-extension://')
}

export class FlowBridgeServer {
  private server: http.Server | null = null
  private sseClients = new Set<http.ServerResponse>()
  private port: number
  private token: string
  private running = false
  private extensionVersion: string | null = null
  private flowTabReady = false
  private flowUrl: string | null = null
  private queueState: FlowQueueRunState = 'idle'
  private inFlightCount = 0
  private blockerReason: string | null = null
  private lastHeartbeatAt: number | null = null
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null

  constructor(private readonly deps: FlowBridgeServerDeps) {
    this.port = deps.port ?? FLOW_BRIDGE_DEFAULT_PORT
    this.token = deps.token?.trim() || randomBytes(12).toString('hex')
  }

  getToken(): string {
    return this.token
  }

  setToken(token: string) {
    const clean = token.trim()
    if (clean) this.token = clean
  }

  getPort(): number {
    return this.port
  }

  getStatus(): FlowBridgeStatus {
    const now = Date.now()
    const recentHeartbeat = this.lastHeartbeatAt !== null && now - this.lastHeartbeatAt < 25_000
    const extensionConnected = this.sseClients.size > 0 || recentHeartbeat
    return {
      running: this.running,
      port: this.port,
      token: this.token,
      extensionDir: this.deps.extensionDir?.() ?? null,
      extensionConnected,
      extensionVersion: extensionConnected ? this.extensionVersion : null,
      flowTabReady: extensionConnected && this.flowTabReady,
      flowUrl: extensionConnected ? this.flowUrl : null,
      queueState: extensionConnected ? this.queueState : 'idle',
      inFlightCount: extensionConnected ? this.inFlightCount : 0,
      blockerReason: extensionConnected ? this.blockerReason : null,
      lastHeartbeatAt: this.lastHeartbeatAt ? new Date(this.lastHeartbeatAt).toISOString() : null,
      activeProjectId: this.deps.getActiveProjectId(),
    }
  }

  async start(): Promise<FlowBridgeStatus> {
    if (this.running && this.server) return this.getStatus()

    const preferredPorts =
      this.deps.port !== undefined
        ? [this.deps.port]
        : Array.from({ length: 10 }, (_, idx) => FLOW_BRIDGE_DEFAULT_PORT + idx)

    let lastError: unknown = null
    for (const candidatePort of preferredPorts) {
      try {
        await this.listenOnPort(candidatePort)
        this.running = true
        this.startHeartbeatSweep()
        this.emitStatusChanged()
        return this.getStatus()
      } catch (err) {
        lastError = err
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Não foi possível iniciar o FlowBridgeServer.')
  }

  stop() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
    for (const res of this.sseClients) {
      try {
        res.end()
      } catch {
        /* ignore */
      }
    }
    this.sseClients.clear()
    if (this.server) {
      try {
        this.server.close()
      } catch {
        /* ignore */
      }
      this.server = null
    }
    this.running = false
    this.emitStatusChanged()
  }

  broadcastSnapshot(snapshot: FlowProjectSnapshot | null) {
    this.sendSseEvent('snapshot', snapshot)
  }

  sendCommand(command: FlowBridgeCommand): boolean {
    if (this.sseClients.size === 0) return false
    this.sendSseEvent('command', command)
    return true
  }

  private listenOnPort(port: number): Promise<void> {
    return new Promise((resolve, reject) => {
      const server = http.createServer((req, res) => {
        void this.handleRequest(req, res)
      })
      server.once('error', (err) => {
        try {
          server.close()
        } catch {
          /* ignore */
        }
        reject(err)
      })
      server.listen(port, '127.0.0.1', () => {
        const addr = server.address()
        this.port = typeof addr === 'object' && addr ? addr.port : port
        this.server = server
        resolve()
      })
    })
  }

  private startHeartbeatSweep() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer)
    this.heartbeatTimer = setInterval(() => {
      if (this.sseClients.size > 0) {
        this.sendSseEvent('ping', { ts: Date.now() })
      }
      if (this.lastHeartbeatAt !== null && Date.now() - this.lastHeartbeatAt >= 25_000 && this.sseClients.size === 0) {
        this.lastHeartbeatAt = null
        this.flowTabReady = false
        this.queueState = 'idle'
        this.inFlightCount = 0
        this.emitStatusChanged()
      }
    }, 10_000)
    this.heartbeatTimer.unref?.()
  }

  private sendSseEvent(eventName: string, payload: unknown) {
    if (this.sseClients.size === 0) return
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`
    for (const res of [...this.sseClients]) {
      try {
        res.write(frame)
      } catch {
        this.sseClients.delete(res)
      }
    }
  }

  private emitStatusChanged() {
    this.deps.onStatusChanged?.(this.getStatus())
  }

  private isAuthorized(req: http.IncomingMessage, url: URL): boolean {
    const headerToken = String(req.headers['x-atlas-token'] ?? '').trim()
    const queryToken = String(url.searchParams.get('token') ?? '').trim()
    const provided = headerToken || queryToken
    if (!provided || !this.token) return false
    const a = Buffer.from(provided, 'utf8')
    const b = Buffer.from(this.token, 'utf8')
    if (a.length !== b.length) return false
    return crypto.timingSafeEqual(a, b)
  }

  private applyCors(req: http.IncomingMessage, res: http.ServerResponse): boolean {
    const origin = req.headers.origin
    if (!isAllowedOrigin(origin)) {
      res.writeHead(403, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: false, error: 'Origem não permitida.' }))
      return false
    }
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin)
      res.setHeader('Vary', 'Origin')
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Atlas-Token')
    res.setHeader('Access-Control-Allow-Private-Network', 'true')
    return true
  }

  private async readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = []
    let total = 0
    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      total += buf.length
      if (total > 2 * 1024 * 1024) {
        throw new Error('Payload excede 2 MB.')
      }
      chunks.push(buf)
    }
    const text = Buffer.concat(chunks).toString('utf8').trim()
    if (!text) return {}
    const parsed = JSON.parse(text)
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : {}
  }

  private json(res: http.ServerResponse, status: number, body: unknown) {
    res.writeHead(status, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    })
    res.end(JSON.stringify(body))
  }

  /** Permite testar o roteador HTTP diretamente sem abrir socket de rede. */
  async dispatchRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    await this.handleRequest(req, res)
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse) {
    try {
      if (!this.applyCors(req, res)) return
      if (req.method === 'OPTIONS') {
        res.writeHead(204)
        res.end()
        return
      }

      const url = new URL(req.url || '/', `http://127.0.0.1:${this.port}`)
      const pathname = url.pathname

      if (req.method === 'GET' && pathname === '/api/health') {
        this.json(res, 200, {
          ok: true,
          app: 'atlas-studio',
          port: this.port,
          activeProjectId: this.deps.getActiveProjectId(),
        })
        return
      }

      if (!this.isAuthorized(req, url)) {
        this.json(res, 401, { ok: false, error: 'Token de conexão do Atlas inválido.' })
        return
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        })
        res.flushHeaders?.()
        this.sseClients.add(res)
        this.lastHeartbeatAt = Date.now()
        this.emitStatusChanged()

        const initial = this.deps.getSnapshot()
        res.write(`event: snapshot\ndata: ${JSON.stringify(initial)}\n\n`)

        req.on('close', () => {
          this.sseClients.delete(res)
          this.emitStatusChanged()
        })
        return
      }

      if (req.method === 'GET' && pathname === '/api/snapshot') {
        this.lastHeartbeatAt = Date.now()
        this.json(res, 200, { ok: true, snapshot: this.deps.getSnapshot() })
        return
      }

      if (req.method === 'GET' && pathname === '/api/ref-file') {
        const projectId = String(url.searchParams.get('projectId') ?? '').trim()
        const filePath = String(url.searchParams.get('path') ?? '').trim()
        if (!projectId || !filePath || !this.deps.isAllowedRefFile(projectId, filePath)) {
          this.json(res, 403, { ok: false, error: 'Arquivo de referência não autorizado.' })
          return
        }
        const resolved = path.resolve(filePath)
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
          this.json(res, 404, { ok: false, error: 'Arquivo de referência não encontrado.' })
          return
        }
        const data = fs.readFileSync(resolved)
        res.writeHead(200, {
          'Content-Type': mimeFromExt(resolved),
          'Content-Length': String(data.length),
          'Cache-Control': 'no-store',
        })
        res.end(data)
        return
      }

      if (req.method === 'POST' && pathname === '/api/status') {
        const body = await this.readJsonBody(req)
        this.lastHeartbeatAt = Date.now()
        if (typeof body.extensionVersion === 'string') this.extensionVersion = body.extensionVersion
        if (typeof body.flowTabReady === 'boolean') this.flowTabReady = body.flowTabReady
        if (typeof body.flowUrl === 'string' || body.flowUrl === null) {
          this.flowUrl = body.flowUrl as string | null
        }
        if (typeof body.queueState === 'string') {
          this.queueState = body.queueState as FlowQueueRunState
        }
        if (typeof body.inFlightCount === 'number' && Number.isFinite(body.inFlightCount)) {
          this.inFlightCount = Math.max(0, Math.floor(body.inFlightCount))
        }
        if (typeof body.blockerReason === 'string' || body.blockerReason === null) {
          this.blockerReason = body.blockerReason as string | null
        }

        const update: FlowBridgeExtensionStatusUpdate = {
          extensionVersion: this.extensionVersion,
          flowTabReady: this.flowTabReady,
          flowUrl: this.flowUrl,
          queueState: this.queueState,
          inFlightCount: this.inFlightCount,
          blockerReason: this.blockerReason,
        }
        if (body.sceneUpdate && typeof body.sceneUpdate === 'object') {
          const su = body.sceneUpdate as Record<string, unknown>
          if (typeof su.projectId === 'string' && typeof su.sceneNumber === 'number' && typeof su.status === 'string') {
            update.sceneUpdate = {
              projectId: su.projectId,
              sceneNumber: su.sceneNumber,
              status: su.status as FlowSceneStatus,
              errorMessage: typeof su.errorMessage === 'string' ? su.errorMessage : null,
            }
          }
        }
        this.deps.onExtensionStatus(update)
        this.emitStatusChanged()
        this.json(res, 200, { ok: true })
        return
      }

      if (req.method === 'POST' && pathname === '/api/ingest-4k') {
        const body = await this.readJsonBody(req)
        const projectId = String(body.projectId ?? this.deps.getActiveProjectId() ?? '').trim()
        const sceneNumber = Number(body.sceneNumber)
        const tempFilePath = String(body.tempFilePath ?? '').trim()
        const mimeType = typeof body.mimeType === 'string' ? body.mimeType : null

        const result = this.deps.onIngest4k({
          projectId,
          sceneNumber,
          tempFilePath,
          mimeType,
        })
        this.json(res, result.ok ? 200 : 400, result)
        return
      }

      this.json(res, 404, { ok: false, error: 'Rota não encontrada.' })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.json(res, 500, { ok: false, error: message })
    }
  }
}
