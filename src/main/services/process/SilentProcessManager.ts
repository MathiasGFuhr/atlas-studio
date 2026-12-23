import { StringDecoder } from 'node:string_decoder'
import {
  spawn,
  type ChildProcess,
  type SpawnOptions,
  type StdioOptions,
} from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import { IPC } from '../../../shared/types'
import {
  INTERNAL_PROCESS_CATEGORY_LABELS,
  type InternalProcessCategory,
  type InternalProcessRecord,
  type InternalProcessSnapshot,
  type InternalProcessStatus,
} from '../../../shared/processSupervisor'
import { logger } from '../logging/logger'

const MAX_HISTORY_RECORDS = 80
const MAX_UI_TAIL_CHARS = 16 * 1024
const DEFAULT_MAX_CAPTURE_CHARS = 1024 * 1024

export interface NormalizedSilentCommand {
  command: string
  args: string[]
  rewrittenFrom?: string | null
  powershellHiddenInjected?: boolean
}

export interface SilentSpawnSpec {
  command: string
  args?: readonly string[]
  cwd?: string
  env?: NodeJS.ProcessEnv
  stdio?: StdioOptions
  category: InternalProcessCategory
  label: string
  agentOrService?: string
  stageLabel?: string
  cancellable?: boolean
  /**
   * Somente definir como `true` para janelas de autenticação interativa explicitamente
   * disparadas pelo usuário (ex.: login OAuth Google no Antigravity).
   * Para TODOS os processos internos/background, permanece estritamente `false`.
   */
  allowInteractiveAuthWindow?: boolean
  /**
   * Se `false`, executa silenciosamente mas só entra na lista visível do Monitor de Processos
   * quando o Modo de Diagnóstico para Desenvolvedores estiver ativo (ideal para probes rápidos como `where.exe`).
   */
  trackInMonitor?: boolean
  /** Função de spawn customizada (para testes unitários determinísticos). */
  spawnImpl?: (
    command: string,
    args: readonly string[],
    options: SpawnOptions,
  ) => ChildProcess
  onStdoutChunk?: (chunk: string) => void
  onStderrChunk?: (chunk: string) => void
}

export interface SilentRunStillRunningInfo {
  elapsedMs: number
  lastActivityAgoMs: number
  pid: number | null
  alive: boolean
  updateProgress: (stageLabel: string, progressPercent?: number | null) => void
}

export interface SilentRunSpec extends SilentSpawnSpec {
  timeoutMs?: number
  /**
   * Quando definido (> 0), substitui o corte fixo de `timeoutMs` por supervisão de inatividade:
   * o processo só é encerrado se permanecer completamente sem atividade (stdout/stderr) por este intervalo.
   */
  inactivityTimeoutMs?: number
  /** Teto absoluto de segurança quando `inactivityTimeoutMs` está ativo (opcional). */
  maxWallClockMs?: number
  /** Janela inicial após a qual `onStillRunning` é notificado se o processo continuar ativo. */
  softStillRunningMs?: number
  /** Intervalo de repetição de `onStillRunning` enquanto o processo permanecer vivo. */
  heartbeatIntervalMs?: number
  onStillRunning?: (info: SilentRunStillRunningInfo) => void
  onHandle?: (handle: ManagedProcessHandle) => void
  signal?: AbortSignal
  inputStdin?: string
  maxCaptureChars?: number
}

export interface SilentRunResult {
  id: string
  pid: number | null
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
  timedOutReason?: 'wall_clock' | 'inactivity' | null
  cancelled: boolean
  elapsedMs: number
  error?: Error
}

export interface ManagedProcessHandle {
  id: string
  pid: number | null
  child: ChildProcess
  updateProgress: (stageLabel: string, progressPercent?: number | null) => void
  cancel: (reason?: string) => void
  isRunning: () => boolean
}

function appendCapped(current: string, chunk: string, maxChars: number): string {
  const next = current + chunk
  return next.length > maxChars ? next.slice(-maxChars) : next
}

function isPowerShellBinary(command: string): boolean {
  const base = path.basename(command.trim()).toLowerCase()
  return (
    base === 'powershell' ||
    base === 'powershell.exe' ||
    base === 'pwsh' ||
    base === 'pwsh.exe'
  )
}

/**
 * Tenta desembrulhar shims `.cmd`/`.bat` gerados por npm/Node no Windows para executar
 * diretamente `node.exe <script.js>` com `shell: false`, evitando abrir `cmd.exe`/`conhost.exe`.
 */
function tryUnwrapWindowsNodeCmdShim(
  cmdPath: string,
  args: readonly string[],
): { command: string; args: string[] } | null {
  try {
    if (!fs.existsSync(cmdPath)) return null
    const content = fs.readFileSync(cmdPath, 'utf8')
    const match = content.match(/"%dp0%\\([^"]+\.(?:c?m?js))"/i)
    if (!match?.[1]) return null
    const scriptPath = path.resolve(path.dirname(cmdPath), match[1])
    if (!fs.existsSync(scriptPath)) return null

    const localNode = path.join(path.dirname(cmdPath), 'node.exe')
    const nodeExe = fs.existsSync(localNode)
      ? localNode
      : path.basename(process.execPath).toLowerCase() === 'node.exe'
        ? process.execPath
        : fs.existsSync('C:\\Program Files\\nodejs\\node.exe')
          ? 'C:\\Program Files\\nodejs\\node.exe'
          : 'node.exe'

    return {
      command: nodeExe,
      args: [scriptPath, ...args],
    }
  } catch {
    return null
  }
}

/**
 * Normaliza o executável e os argumentos para execução 100% silenciosa no Windows:
 * - Nunca depende de `shell: true` (substitui `where` -> `where.exe`, `taskkill` -> `taskkill.exe`).
 * - Injeta automaticamente `-NoProfile -NonInteractive -WindowStyle Hidden` em scripts PowerShell.
 * - Desembrulha shims `.cmd` do Node para execução direta de `node.exe` sem passar por `cmd.exe`.
 */
export function normalizeSilentCommand(
  rawCommand: string,
  rawArgs: readonly string[] = [],
  platform: NodeJS.Platform = process.platform,
): NormalizedSilentCommand {
  const trimmed = rawCommand.trim()
  const args = [...rawArgs]

  if (platform !== 'win32') {
    return { command: trimmed, args }
  }

  const baseLower = path.basename(trimmed).toLowerCase()

  if (baseLower === 'where' && !path.isAbsolute(trimmed)) {
    return { command: 'where.exe', args, rewrittenFrom: trimmed }
  }
  if (baseLower === 'taskkill' && !path.isAbsolute(trimmed)) {
    return { command: 'taskkill.exe', args, rewrittenFrom: trimmed }
  }

  if (isPowerShellBinary(trimmed)) {
    const lowerArgs = args.map((a) => a.toLowerCase())
    const prefix: string[] = []
    if (!lowerArgs.includes('-noprofile') && !lowerArgs.includes('-nop')) {
      prefix.push('-NoProfile')
    }
    if (!lowerArgs.includes('-noninteractive') && !lowerArgs.includes('-noni')) {
      prefix.push('-NonInteractive')
    }
    const hasWindowStyle = lowerArgs.some((a) => a === '-windowstyle' || a === '-w')
    if (!hasWindowStyle) {
      prefix.push('-WindowStyle', 'Hidden')
    }
    const resolvedCmd =
      baseLower === 'powershell' && !path.isAbsolute(trimmed) ? 'powershell.exe' : trimmed
    return {
      command: resolvedCmd,
      args: [...prefix, ...args],
      rewrittenFrom: resolvedCmd !== trimmed ? trimmed : null,
      powershellHiddenInjected: !hasWindowStyle,
    }
  }

  if (/\.(cmd|bat)$/i.test(trimmed)) {
    const unwrapped = tryUnwrapWindowsNodeCmdShim(trimmed, args)
    if (unwrapped) {
      return {
        command: unwrapped.command,
        args: unwrapped.args,
        rewrittenFrom: trimmed,
      }
    }
    // Fallback controlado sem `shell: true`: invoca cmd.exe oculto diretamente com /d /c
    return {
      command: process.env.ComSpec || 'cmd.exe',
      args: ['/d', '/c', trimmed, ...args],
      rewrittenFrom: trimmed,
    }
  }

  return { command: trimmed, args }
}

/**
 * Constrói `SpawnOptions` padronizadas para execução silenciosa supervisionada:
 * - `windowsHide: true` (sempre, exceto login interativo explicitamente autorizado)
 * - `shell: false` (sempre, para nunca abrir janela de `cmd.exe`)
 * - `detached: false` (nunca solta o processo sem supervisão, preservando herança de `CREATE_NO_WINDOW` nos processos filhos)
 */
export function buildSilentSpawnOptions(opts: {
  cwd?: string
  env?: NodeJS.ProcessEnv
  stdio?: StdioOptions
  allowInteractiveAuthWindow?: boolean
}): SpawnOptions {
  const interactive = opts.allowInteractiveAuthWindow === true
  return {
    cwd: opts.cwd,
    env: opts.env ?? process.env,
    stdio: opts.stdio ?? ['ignore', 'pipe', 'pipe'],
    windowsHide: !interactive,
    shell: false,
    detached: false,
  }
}

export function sanitizeSecretText(raw: string): string {
  return raw
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***')
    .replace(/\b(sk-[A-Za-z0-9_-]{12,})\b/g, '***')
    .replace(/((?:token|api[_-]?key|password|secret)\s*[=:]\s*)([^\s"']{6,})/gi, '$1***')
}

export function sanitizeCommandArgsForUi(args: readonly string[]): string {
  const parts: string[] = []
  let maskNext = false
  let truncateNext = false
  for (const arg of args) {
    if (maskNext) {
      parts.push('***')
      maskNext = false
      continue
    }
    if (truncateNext) {
      const clean = sanitizeSecretText(arg).replace(/\s+/g, ' ').trim()
      parts.push(clean.length > 90 ? `"${clean.slice(0, 87)}..."` : `"${clean}"`)
      truncateNext = false
      continue
    }
    const lower = arg.toLowerCase()
    if (
      lower === '--token' ||
      lower === '--api-key' ||
      lower === '--password' ||
      lower === '--secret'
    ) {
      parts.push(arg)
      maskNext = true
      continue
    }
    if (lower === '-p' || lower === '--prompt' || lower === '-command' || lower === '-c') {
      parts.push(arg)
      truncateNext = true
      continue
    }
    const cleaned = sanitizeSecretText(arg).replace(/\s+/g, ' ')
    parts.push(cleaned.length > 100 ? `${cleaned.slice(0, 97)}...` : cleaned)
  }
  const joined = parts.join(' ')
  return joined.length > 360 ? `${joined.slice(0, 357)}...` : joined
}

export function buildFailureDiagnosticHint(
  category: InternalProcessCategory,
  exitCode: number | null,
  stderr: string,
  errorMessage?: string | null,
): string | null {
  const combined = `${errorMessage ?? ''}\n${stderr}`.toLowerCase()
  if (/enoent|not found|não encontrado/.test(combined)) {
    return `Executável de ${INTERNAL_PROCESS_CATEGORY_LABELS[category]} não encontrado no sistema.`
  }
  if (/timeout|tempo limite/.test(combined)) {
    return 'O processo excedeu o tempo limite configurado e sua árvore de processos foi encerrada com segurança.'
  }
  if (/authentication required|not authenticated|login required|sign in/.test(combined)) {
    return 'Autenticação necessária — verifique a conexão da conta em Configurações.'
  }
  if (/no module named|modulenotfounderror/.test(combined)) {
    return 'Dependência Python ausente no ambiente local (ex.: faster-whisper).'
  }
  if (exitCode != null && exitCode !== 0) {
    return `Processo encerrou com código ${exitCode}. Expanda os logs técnicos para detalhes.`
  }
  return null
}

/**
 * Encerra com segurança um processo e TODA a sua árvore de processos filhos no Windows/Unix,
 * sem abrir nenhuma janela de terminal (`taskkill.exe` com `windowsHide: true`, `shell: false`).
 */
export function killProcessTreeSilently(
  pid: number | null | undefined,
  child?: ChildProcess | null,
): void {
  if (process.platform === 'win32' && pid && Number.isFinite(pid) && pid > 0) {
    try {
      const killer = spawn('taskkill.exe', ['/PID', String(pid), '/T', '/F'], {
        windowsHide: true,
        shell: false,
        detached: false,
        stdio: 'ignore',
      })
      killer.on('error', () => undefined)
      killer.unref()
    } catch {
      /* fallback direto abaixo */
    }
  }
  if (child && !child.killed) {
    try {
      child.kill(process.platform === 'win32' ? undefined : 'SIGTERM')
    } catch {
      try {
        child.kill('SIGKILL')
      } catch {
        /* já encerrado */
      }
    }
  }
}

export function isProcessAliveByPid(pid: number): boolean {
  if (!Number.isFinite(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException)?.code === 'EPERM'
  }
}

interface ActiveTrackedEntry {
  record: InternalProcessRecord
  child: ChildProcess
  startedAtMs: number
  cancel: (reason?: string) => void
}

/**
 * Gerenciador centralizado de processos internos silenciosos do Atlas Studio.
 *
 * Responsabilidades:
 * - Garantir execução 100% invisível (`windowsHide: true`, `shell: false`, sem `detached: true` indevido).
 * - Supervisionar PID, árvore de processos filhos, timeout, cancelamento e encerramento limpo no exit.
 * - Capturar stdout/stderr em memória sanitizada e publicar em tempo real para a interface do Atlas.
 * - Detectar locks/serviços órfãos na inicialização sem abrir terminais.
 */
export class SilentProcessManager {
  private getWindow: () => BrowserWindow | null = () => null
  private getDeveloperDiagnosticsMode: () => boolean = () => false
  private readonly activeEntries = new Map<string, ActiveTrackedEntry>()
  private readonly history: InternalProcessRecord[] = []
  private readonly orphanWarnings: string[] = []
  private emitTimer: ReturnType<typeof setTimeout> | null = null

  attachWindow(
    getWindow: () => BrowserWindow | null,
    getDeveloperDiagnosticsMode?: () => boolean,
  ): void {
    this.getWindow = getWindow
    if (getDeveloperDiagnosticsMode) {
      this.getDeveloperDiagnosticsMode = getDeveloperDiagnosticsMode
    }
  }

  setDeveloperDiagnosticsModeReader(reader: () => boolean): void {
    this.getDeveloperDiagnosticsMode = reader
  }

  notifySettingsChanged(): void {
    this.emitUpdate(true)
  }

  recordOrphanNotice(message: string): void {
    const clean = message.trim()
    if (!clean || this.orphanWarnings.includes(clean)) return
    this.orphanWarnings.unshift(clean)
    if (this.orphanWarnings.length > 10) {
      this.orphanWarnings.length = 10
    }
    this.emitUpdate(true)
  }

  /**
   * Detecta locks de banco/serviços órfãos de sessões encerradas abruptamente sem abrir janelas.
   */
  inspectStaleLocksOnStartup(lockFiles: string[]): string[] {
    const found: string[] = []
    for (const filePath of lockFiles) {
      if (!filePath || !fs.existsSync(filePath)) continue
      try {
        const raw = fs.readFileSync(filePath, 'utf8')
        const parsed = JSON.parse(raw) as { pid?: number; dbPath?: string }
        const pid = Number(parsed?.pid)
        if (pid > 0 && pid !== process.pid && !isProcessAliveByPid(pid)) {
          const msg = `Lock órfão detectado (${path.basename(filePath)}, PID ${pid} encerrado) — recuperação segura aplicada.`
          found.push(msg)
          this.recordOrphanNotice(msg)
        }
      } catch {
        /* lock ilegível ignorado */
      }
    }
    return found
  }

  getSnapshot(): InternalProcessSnapshot {
    const now = Date.now()
    const devMode = this.safeReadDevMode()
    const activeRecords = [...this.activeEntries.values()]
      .map((entry) => ({
        ...entry.record,
        elapsedMs: Math.max(0, now - entry.startedAtMs),
      }))
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))

    const finishedRecords = this.history.slice(0, MAX_HISTORY_RECORDS)
    const combined = [...activeRecords, ...finishedRecords].slice(0, MAX_HISTORY_RECORDS)

    return {
      developerDiagnosticsMode: devMode,
      activeCount: activeRecords.length,
      orphanWarnings: [...this.orphanWarnings],
      processes: combined,
      updatedAt: new Date().toISOString(),
    }
  }

  clearHistory(): InternalProcessSnapshot {
    this.history.length = 0
    this.orphanWarnings.length = 0
    this.emitUpdate(true)
    return this.getSnapshot()
  }

  cancelProcess(processId: string, reason = 'Cancelado pelo usuário na interface.'): boolean {
    const entry = this.activeEntries.get(processId)
    if (!entry) return false
    entry.cancel(reason)
    return true
  }

  getActiveCount(): number {
    return this.activeEntries.size
  }

  /**
   * Inicia um processo filho supervisionado e silencioso (adequado para serviços contínuos,
   * servidores MCP/JSON-RPC, streams FFmpeg e agentes de longa duração).
   */
  spawnManaged(spec: SilentSpawnSpec): ManagedProcessHandle {
    const normalized = normalizeSilentCommand(spec.command, spec.args ?? [])
    const spawnOpts = buildSilentSpawnOptions({
      cwd: spec.cwd,
      env: spec.env,
      stdio: spec.stdio,
      allowInteractiveAuthWindow: spec.allowInteractiveAuthWindow,
    })

    const spawner = spec.spawnImpl ?? spawn
    const child = spawner(normalized.command, normalized.args, spawnOpts)

    const id = `proc_${crypto.randomUUID().slice(0, 12)}`
    const startedAtMs = Date.now()
    const startedAt = new Date(startedAtMs).toISOString()
    const shouldTrack =
      spec.trackInMonitor !== false || this.safeReadDevMode()

    const record: InternalProcessRecord = {
      id,
      pid: typeof child.pid === 'number' ? child.pid : null,
      label: spec.label,
      agentOrService:
        spec.agentOrService || INTERNAL_PROCESS_CATEGORY_LABELS[spec.category],
      category: spec.category,
      command: path.basename(normalized.command) || normalized.command,
      argsSummary: sanitizeCommandArgsForUi(normalized.args),
      status: 'running',
      stageLabel: spec.stageLabel || 'Executando silenciosamente em segundo plano...',
      progressPercent: null,
      startedAt,
      finishedAt: null,
      elapsedMs: 0,
      exitCode: null,
      errorMessage: null,
      diagnosticHint: null,
      stdoutTail: '',
      stderrTail: '',
      supervised: true,
      detached: Boolean(spawnOpts.detached),
      windowsHidden: Boolean(spawnOpts.windowsHide),
      interactiveAuth: Boolean(spec.allowInteractiveAuthWindow),
      cancellable: spec.cancellable !== false,
    }

    let closed = false
    let finalStatusOverride: InternalProcessStatus | null = null
    let finalErrorOverride: string | null = null

    const finalize = (
      status: InternalProcessStatus,
      exitCode: number | null,
      errorMessage?: string | null,
    ) => {
      if (closed) return
      closed = true
      const endMs = Date.now()
      record.status = finalStatusOverride ?? status
      record.exitCode = exitCode
      record.finishedAt = new Date(endMs).toISOString()
      record.elapsedMs = Math.max(0, endMs - startedAtMs)
      record.errorMessage = finalErrorOverride ?? errorMessage ?? null
      if (record.status === 'completed') {
        record.stageLabel = 'Concluído'
        if (record.progressPercent != null) record.progressPercent = 100
      } else if (record.status === 'cancelled') {
        record.stageLabel = 'Cancelado com segurança'
      } else if (record.status === 'timed_out') {
        record.stageLabel = 'Tempo limite excedido'
      } else if (record.status === 'failed') {
        record.stageLabel = 'Falhou'
      }
      record.diagnosticHint =
        record.status === 'completed'
          ? null
          : buildFailureDiagnosticHint(
              record.category,
              exitCode,
              record.stderrTail,
              record.errorMessage,
            )

      this.activeEntries.delete(id)
      if (shouldTrack) {
        this.history.unshift({ ...record })
        if (this.history.length > MAX_HISTORY_RECORDS) {
          this.history.length = MAX_HISTORY_RECORDS
        }
        this.emitUpdate(true)
      }
    }

    const cancel = (reason = 'Processo cancelado.') => {
      if (closed) return
      finalStatusOverride = 'cancelled'
      finalErrorOverride = reason
      killProcessTreeSilently(child.pid ?? record.pid, child)
      finalize('cancelled', null, reason)
    }

    const entry: ActiveTrackedEntry = {
      record,
      child,
      startedAtMs,
      cancel,
    }

    if (shouldTrack) {
      this.activeEntries.set(id, entry)
      this.emitUpdate(true)
    }

    // Processo que sai antes de ler tudo: o código de saída relata a falha; o erro do pipe derrubaria o app.
    child.stdin?.on?.('error', () => undefined)
    // Acento dividido entre dois blocos não vira caractere inválido.
    const stdoutDecoder = new StringDecoder('utf8')
    const stderrDecoder = new StringDecoder('utf8')

    child.stdout?.on('data', (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : stdoutDecoder.write(chunk)
      if (shouldTrack) {
        record.stdoutTail = appendCapped(
          record.stdoutTail,
          sanitizeSecretText(text),
          MAX_UI_TAIL_CHARS,
        )
        record.elapsedMs = Math.max(0, Date.now() - startedAtMs)
        this.emitUpdate(false)
      }
      try {
        spec.onStdoutChunk?.(text)
      } catch {
        /* callback do chamador não pode interromper supervisão */
      }
    })

    child.stderr?.on('data', (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : stderrDecoder.write(chunk)
      if (shouldTrack) {
        record.stderrTail = appendCapped(
          record.stderrTail,
          sanitizeSecretText(text),
          MAX_UI_TAIL_CHARS,
        )
        record.elapsedMs = Math.max(0, Date.now() - startedAtMs)
        this.emitUpdate(false)
      }
      try {
        spec.onStderrChunk?.(text)
      } catch {
        /* ignore */
      }
    })

    child.on('error', (err) => {
      finalize('failed', 1, err.message)
    })

    child.on('close', (code) => {
      const status: InternalProcessStatus = code === 0 ? 'completed' : 'failed'
      const errMsg =
        status === 'failed'
          ? record.stderrTail.trim().split(/\r?\n/).slice(-3).join(' ').slice(0, 260) ||
            `Encerrou com código ${String(code)}`
          : null
      finalize(status, code, errMsg)
    })

    return {
      id,
      pid: record.pid,
      child,
      updateProgress: (stageLabel: string, progressPercent?: number | null) => {
        if (closed) return
        record.stageLabel = stageLabel
        if (progressPercent !== undefined) {
          record.progressPercent =
            progressPercent == null
              ? null
              : Math.max(0, Math.min(100, Math.round(progressPercent)))
        }
        record.elapsedMs = Math.max(0, Date.now() - startedAtMs)
        if (shouldTrack) this.emitUpdate(false)
      },
      cancel,
      isRunning: () => !closed,
    }
  }

  /**
   * Executa um processo único até conclusão com captura de stdout/stderr, timeout automático,
   * suporte a `AbortSignal`, encerramento silencioso da árvore de filhos e rastreamento na UI.
   */
  runManaged(spec: SilentRunSpec): Promise<SilentRunResult> {
    const startedAtMs = Date.now()
    const maxCapture = spec.maxCaptureChars ?? DEFAULT_MAX_CAPTURE_CHARS

    if (spec.signal?.aborted) {
      return Promise.resolve({
        id: `proc_aborted_${crypto.randomUUID().slice(0, 8)}`,
        pid: null,
        code: 1,
        stdout: '',
        stderr: 'aborted',
        timedOut: false,
        cancelled: true,
        elapsedMs: 0,
      })
    }

    let stdout = ''
    let stderr = ''
    let timedOut = false
    let timedOutReason: 'wall_clock' | 'inactivity' | null = null
    let cancelled = false
    let lastActivityAtMs = startedAtMs
    let resetInactivityTimer: (() => void) | null = null

    const handle = this.spawnManaged({
      ...spec,
      stdio: spec.stdio ?? [spec.inputStdin != null ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      onStdoutChunk: (chunk) => {
        lastActivityAtMs = Date.now()
        resetInactivityTimer?.()
        stdout = appendCapped(stdout, chunk, maxCapture)
        spec.onStdoutChunk?.(chunk)
      },
      onStderrChunk: (chunk) => {
        lastActivityAtMs = Date.now()
        resetInactivityTimer?.()
        stderr = appendCapped(stderr, chunk, maxCapture)
        spec.onStderrChunk?.(chunk)
      },
    })

    try {
      spec.onHandle?.(handle)
    } catch {
      /* callback opcional */
    }

    if (spec.inputStdin != null && handle.child.stdin) {
      try {
        handle.child.stdin.write(spec.inputStdin, 'utf8')
        handle.child.stdin.end()
      } catch {
        /* ignore broken pipe */
      }
    }

    return new Promise<SilentRunResult>((resolve) => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | null = null
      let inactivityTimer: ReturnType<typeof setTimeout> | null = null
      let maxWallClockTimer: ReturnType<typeof setTimeout> | null = null
      let softTimer: ReturnType<typeof setTimeout> | null = null
      let heartbeatInterval: ReturnType<typeof setInterval> | null = null

      const clearAllTimers = () => {
        if (timer) {
          clearTimeout(timer)
          timer = null
        }
        if (inactivityTimer) {
          clearTimeout(inactivityTimer)
          inactivityTimer = null
        }
        if (maxWallClockTimer) {
          clearTimeout(maxWallClockTimer)
          maxWallClockTimer = null
        }
        if (softTimer) {
          clearTimeout(softTimer)
          softTimer = null
        }
        if (heartbeatInterval) {
          clearInterval(heartbeatInterval)
          heartbeatInterval = null
        }
      }

      const finish = (code: number | null, error?: Error) => {
        if (settled) return
        settled = true
        clearAllTimers()
        spec.signal?.removeEventListener('abort', onAbort)
        resolve({
          id: handle.id,
          pid: handle.pid,
          code,
          stdout,
          stderr,
          timedOut,
          timedOutReason,
          cancelled,
          elapsedMs: Math.max(0, Date.now() - startedAtMs),
          error,
        })
      }

      const triggerTimeout = (reason: 'wall_clock' | 'inactivity', durationMs: number) => {
        if (settled) return
        timedOut = true
        timedOutReason = reason
        const active = this.activeEntries.get(handle.id)
        if (active) {
          active.record.status = 'timed_out'
          active.record.errorMessage =
            reason === 'inactivity'
              ? `Inatividade sem resposta por ${Math.round(durationMs / 1000)}s.`
              : `Timeout após ${Math.round(durationMs / 1000)}s.`
        }
        killProcessTreeSilently(handle.child.pid ?? handle.pid, handle.child)
        finish(1)
      }

      const onAbort = () => {
        cancelled = true
        handle.cancel('Operação cancelada.')
        finish(1)
      }

      spec.signal?.addEventListener('abort', onAbort, { once: true })

      if (spec.inactivityTimeoutMs && spec.inactivityTimeoutMs > 0) {
        const idleMs = spec.inactivityTimeoutMs
        const armInactivity = () => {
          if (settled) return
          if (inactivityTimer) clearTimeout(inactivityTimer)
          inactivityTimer = setTimeout(() => {
            triggerTimeout('inactivity', idleMs)
          }, idleMs)
        }
        resetInactivityTimer = armInactivity
        armInactivity()

        if (spec.maxWallClockMs && spec.maxWallClockMs > 0) {
          const capMs = spec.maxWallClockMs
          maxWallClockTimer = setTimeout(() => {
            triggerTimeout('wall_clock', capMs)
          }, capMs)
        }
      } else if (spec.timeoutMs && spec.timeoutMs > 0) {
        const limitMs = spec.timeoutMs
        timer = setTimeout(() => {
          triggerTimeout('wall_clock', limitMs)
        }, limitMs)
      }

      if (spec.onStillRunning && spec.softStillRunningMs && spec.softStillRunningMs > 0) {
        const emitStillRunning = () => {
          if (settled || !handle.isRunning()) return
          const now = Date.now()
          const alive = handle.pid != null ? isProcessAliveByPid(handle.pid) : handle.isRunning()
          if (!alive) return
          try {
            spec.onStillRunning?.({
              elapsedMs: Math.max(0, now - startedAtMs),
              lastActivityAgoMs: Math.max(0, now - lastActivityAtMs),
              pid: handle.pid,
              alive,
              updateProgress: handle.updateProgress,
            })
          } catch {
            /* callback opcional */
          }
        }
        softTimer = setTimeout(() => {
          emitStillRunning()
          if (spec.heartbeatIntervalMs && spec.heartbeatIntervalMs > 0 && !settled) {
            heartbeatInterval = setInterval(emitStillRunning, spec.heartbeatIntervalMs)
          }
        }, spec.softStillRunningMs)
      }

      handle.child.on('error', (err) => {
        stderr = appendCapped(stderr, err.message, maxCapture)
        finish(1, err)
      })

      handle.child.on('close', (code) => {
        finish(code)
      })
    })
  }

  /**
   * Localiza um executável no PATH sem jamais abrir `cmd.exe` (`where.exe` com `shell: false`, `windowsHide: true`).
   */
  async findExecutableOnPath(
    names: readonly string[],
    opts?: { timeoutMs?: number; ignoreWindowsApps?: boolean },
  ): Promise<string | null> {
    const finder = process.platform === 'win32' ? 'where.exe' : 'which'
    for (const name of names) {
      const clean = name.trim()
      if (!clean) continue
      const res = await this.runManaged({
        command: finder,
        args: [clean],
        category: 'system',
        label: `Localizar executável (${clean})`,
        timeoutMs: opts?.timeoutMs ?? 5_000,
        trackInMonitor: false,
        cancellable: false,
      })
      if (res.code !== 0) continue
      const lines = res.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
      const picked = opts?.ignoreWindowsApps
        ? lines.find((line) => !line.toLowerCase().includes('windowsapps'))
        : lines[0]
      if (picked) return picked
    }
    return null
  }

  /**
   * Encerra com segurança todos os processos supervisionados ainda ativos (chamado no `before-quit` do Atlas).
   */
  shutdownAll(): number {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer)
      this.emitTimer = null
    }
    const entries = [...this.activeEntries.values()]
    for (const entry of entries) {
      try {
        killProcessTreeSilently(entry.child.pid ?? entry.record.pid, entry.child)
      } catch {
        /* ignore */
      }
    }
    this.activeEntries.clear()
    if (entries.length > 0) {
      logger.info('process_supervisor.shutdown_all', { terminatedCount: entries.length })
    }
    return entries.length
  }

  private safeReadDevMode(): boolean {
    try {
      return Boolean(this.getDeveloperDiagnosticsMode())
    } catch {
      return false
    }
  }

  private emitUpdate(immediate: boolean): void {
    const pushNow = () => {
      this.emitTimer = null
      try {
        const win = this.getWindow()
        if (win && !win.isDestroyed()) {
          win.webContents.send(IPC.system.processesUpdated, this.getSnapshot())
        }
      } catch {
        /* ignore renderer unavailable */
      }
    }

    if (immediate) {
      if (this.emitTimer) {
        clearTimeout(this.emitTimer)
        this.emitTimer = null
      }
      pushNow()
      return
    }

    if (!this.emitTimer) {
      this.emitTimer = setTimeout(pushNow, 250)
    }
  }
}

export const silentProcessManager = new SilentProcessManager()
