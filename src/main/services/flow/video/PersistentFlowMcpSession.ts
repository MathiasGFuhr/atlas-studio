import path from 'node:path'
import type { ChildProcess } from 'node:child_process'
import { silentProcessManager, killProcessTreeSilently } from '../../process/SilentProcessManager'

type Pending = {
  resolve: (result: unknown) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

/** One MCP stdio connection per configured endpoint; never replay an interrupted tool call. */
export class PersistentFlowMcpSession {
  private child: ChildProcess | null = null
  private ready: Promise<void> | null = null
  private nextId = 0
  private pending = new Map<number, Pending>()
  private buffer = ''
  private closed = false

  constructor(private readonly command: string, private readonly args: string[], private readonly timeoutMs: number) {}

  get alive(): boolean {
    return !this.closed && this.child !== null && this.child.exitCode === null
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready
    if (this.closed) return Promise.reject(new Error('Sessão MCP encerrada.'))
    this.ready = this.initialize().catch((error) => {
      this.close()
      throw error
    })
    return this.ready
  }

  private async initialize(): Promise<void> {
    const cmd = this.command.trim()
    const base = path.basename(cmd).toLowerCase().replace(/\.exe$/i, '')
    if (!cmd || /[&|<>^%!\r\n]/.test(cmd) || /\.(cmd|bat|ps1)$/i.test(cmd) ||
      ['cmd', 'powershell', 'pwsh', 'wscript', 'cscript', 'mshta', 'rundll32', 'regsvr32', 'bash', 'sh'].includes(base)) {
      throw new Error('Configure um executável MCP local direto, sem shell ou script de comandos.')
    }
    const child = silentProcessManager.spawnManaged({
      command: cmd,
      args: this.args,
      stdio: ['pipe', 'pipe', 'pipe'],
      category: 'mcp',
      label: 'Google Flow MCP',
      stageLabel: 'Sessão persistente com Google Flow',
      trackInMonitor: false,
    }).child
    this.child = child
    child.stdout?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string) => this.onData(chunk))
    child.on('error', () => this.close())
    child.on('close', () => this.disconnect())
    child.stdin?.on('error', () => this.close())
    const result = await this.send('initialize', {
      protocolVersion: '2025-03-26',
      capabilities: {},
      clientInfo: { name: 'atlas-studio-flow', version: '1.0.0' },
    }, this.timeoutMs) as { protocolVersion?: string }
    if (!['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'].includes(result?.protocolVersion ?? '')) {
      throw new Error('Versão do protocolo MCP incompatível.')
    }
    this.write({ jsonrpc: '2.0', method: 'notifications/initialized' })
  }

  private onData(chunk: string): void {
    if (this.closed) return
    this.buffer += chunk
    // Bound buffered frames (media should be transferred by local files).
    if (this.buffer.length > 64 * 1024 * 1024) {
      this.close()
      return
    }
    const lines = this.buffer.split('\n')
    this.buffer = lines.pop() ?? ''
    for (const line of lines) {
      try {
        const msg = JSON.parse(line) as { jsonrpc?: string; id?: number | string; method?: string; result?: unknown; error?: { message?: string } }
        if (msg.jsonrpc !== '2.0') continue
        if (msg.method && msg.id !== undefined) {
          // No server-initiated sampling, file access or other client operations.
          this.write(msg.method === 'ping'
            ? { jsonrpc: '2.0', id: msg.id, result: {} }
            : { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Unsupported client method' } })
          continue
        }
        if (typeof msg.id !== 'number') continue
        const pending = this.pending.get(msg.id)
        if (!pending) continue
        this.pending.delete(msg.id)
        clearTimeout(pending.timer)
        if (msg.error) pending.reject(new Error(msg.error.message || 'Erro JSON-RPC MCP.'))
        else pending.resolve(msg.result)
      } catch { /* stdout may contain non-protocol log lines */ }
    }
  }

  private write(message: unknown): void {
    if (!this.alive || !this.child?.stdin?.writable) throw new Error('Sessão MCP desconectada.')
    this.child.stdin.write(JSON.stringify(message) + '\n')
  }

  private send(method: string, params: unknown, timeoutMs: number): Promise<unknown> {
    const id = ++this.nextId
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('Timeout de resposta MCP; nenhuma chamada é repetida automaticamente.'))
      }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      try {
        this.write({ jsonrpc: '2.0', id, method, params })
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error)
      }
    })
  }

  async request(method: string, params: unknown, timeoutMs = this.timeoutMs): Promise<unknown> {
    await this.start()
    return this.send(method, params, timeoutMs)
  }

  private disconnect(): void {
    this.closed = true
    this.buffer = ''
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error('Sessão MCP interrompida; verifique o estado do job antes de reenviar.'))
    }
    this.pending.clear()
  }

  close(): void {
    if (this.closed) return
    this.disconnect()
    if (this.child && this.child.exitCode === null) killProcessTreeSilently(this.child.pid, this.child)
    this.child = null
  }
}
