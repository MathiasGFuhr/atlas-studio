import { spawn, type SpawnOptions } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { isLoopbackHttpUrl } from './McpFlowProvider'
import { isLoopbackProductionFlowPilotUrl, resolveAtlasInstanceIsolation } from '../flowInstanceIsolation'
import { getDefaultFlowCompatStore } from '../../aiStudio/flowCompat/flowCompatDefaultStore'
import {
  FLOW_COMPAT_REVISION_ENV,
  LATEST_FLOW_COMPAT_REVISION,
} from '../../aiStudio/flowCompat/flowCompatRegistry'
import {
  silentProcessManager,
} from '../../process/SilentProcessManager'
import { FLOWPILOT_MAX_CONCURRENCY_ENV, readRequestedFlowPilotConcurrency } from '../../aiStudio/flowCompat/flowPilotConcurrencyPatch'

export interface FlowPilotEnsureStartResult {
  started: boolean
  alreadyRunning: boolean
  installDir: string | null
  logPath: string | null
  error?: string
}

export interface FlowPilotStopResult {
  stopped: boolean
  wasRunning: boolean
  error?: string
}

export interface FlowPilotOpenLoginResult {
  launched: boolean
  profileDir: string | null
  message: string
}

export interface NodeRuntimeSpec {
  command: string
  extraEnv?: Record<string, string>
}

export function resolveFlowPilotDataDir(): string {
  if (process.platform === 'win32') {
    return path.win32.join(
      process.env.LOCALAPPDATA || path.win32.join(os.homedir(), 'AppData', 'Local'),
      'FlowPilot',
    )
  }
  if (process.platform === 'darwin') {
    return path.posix.join(os.homedir(), 'Library', 'Application Support', 'FlowPilot')
  }
  return path.posix.join(
    process.env.XDG_DATA_HOME || path.posix.join(os.homedir(), '.local', 'share'),
    'flowpilot',
  )
}

export function resolveFlowPilotLogPath(): string {
  return path.join(resolveFlowPilotDataDir(), 'logs', 'service-stdout.log')
}

/**
 * Inicialização INDEPENDENTE do serviço FlowPilot (compartilhado entre perfis e instâncias do Atlas).
 *
 * O Atlas inicia um `cmd.exe` oculto (CREATE_NO_WINDOW) que executa `start "" /b node main.js >> log`:
 * - o `node` vira neto do Atlas e fica fora do job object do libuv (breakaway silencioso), então
 *   sobrevive ao fechamento de qualquer instância do Atlas e nunca é morto pelo `shutdownAll`;
 * - ele herda o console OCULTO do cmd, então os `powershell.exe`/`taskkill` que o FlowPilot chama
 *   também não abrem janelas (com `detached: true` puro ficariam sem console e abririam janelas);
 * - stdout/stderr vão direto para o arquivo de log, sem depender de pipe com o Atlas.
 */
export function buildFlowPilotDetachedLaunch(input: {
  nodeCommand: string
  entry: string
  logPath: string
  comSpec?: string
}): { command: string; args: string[]; options: SpawnOptions } {
  // Bloqueia metacaracteres de injeção cmd.exe antes de montar a linha de comando
  const unsafeCmdChars = /[&|<>^%!\r\n"]/
  for (const [label, val] of [
    ['nodeCommand', input.nodeCommand],
    ['entry', input.entry],
    ['logPath', input.logPath],
  ] as const) {
    if (!val || unsafeCmdChars.test(val)) {
      throw new Error(`FLOWPILOT_LAUNCH_UNSAFE_PATH: valor inválido para ${label}.`)
    }
  }
  const q = (v: string) => `"${v}"`
  const inner = `start "" /b ${q(input.nodeCommand)} ${q(input.entry)} >> ${q(input.logPath)} 2>&1`
  return {
    command: input.comSpec || process.env.ComSpec || 'cmd.exe',
    args: ['/d', '/s', '/c', `"${inner}"`],
    options: {
      windowsHide: true,
      windowsVerbatimArguments: true,
      detached: false,
      shell: false,
      stdio: 'ignore',
    },
  }
}

export function resolveFlowPilotStartLockPath(): string {
  return path.join(resolveFlowPilotDataDir(), 'atlas-service-start.lock')
}

const START_LOCK_STALE_MS = 90_000

/** Trava entre processos (perfis/instâncias do Atlas) para nunca iniciar dois FlowPilot ao mesmo tempo. */
function tryAcquireStartLock(lockPath: string, depth = 0): boolean {
  if (depth > 3) return false
  try {
    fs.mkdirSync(path.dirname(lockPath), { recursive: true })
  } catch {
    /* ignore */
  }
  try {
    const fd = fs.openSync(lockPath, 'wx')
    fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: new Date().toISOString() }))
    fs.closeSync(fd)
    return true
  } catch {
    try {
      const st = fs.statSync(lockPath)
      if (Date.now() - st.mtimeMs > START_LOCK_STALE_MS) {
        fs.rmSync(lockPath, { force: true })
        return tryAcquireStartLock(lockPath, depth + 1)
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      if (code === 'ENOENT') {
        return tryAcquireStartLock(lockPath, depth + 1)
      }
      return false
    }
    return false
  }
}

function releaseStartLock(lockPath: string): void {
  try {
    const raw = fs.readFileSync(lockPath, 'utf8')
    if ((JSON.parse(raw) as { pid?: number }).pid === process.pid) fs.rmSync(lockPath, { force: true })
  } catch {
    /* ignore */
  }
}

/** PID registrado pelo próprio FlowPilot em service.json (usado só como último recurso no encerramento explícito). */
export function readFlowPilotServicePid(): number | null {
  try {
    const raw = fs.readFileSync(path.join(resolveFlowPilotDataDir(), 'service.json'), 'utf8')
    const pid = Number((JSON.parse(raw) as { pid?: number }).pid)
    return Number.isInteger(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

export function resolveFlowPilotConfigDir(): string {
  if (process.platform === 'win32') {
    return path.win32.join(
      process.env.APPDATA || path.win32.join(os.homedir(), 'AppData', 'Roaming'),
      'FlowPilot',
    )
  }
  if (process.platform === 'darwin') {
    return path.posix.join(os.homedir(), 'Library', 'Application Support', 'FlowPilot')
  }
  return path.posix.join(
    process.env.XDG_CONFIG_HOME || path.posix.join(os.homedir(), '.config'),
    'flowpilot',
  )
}

/**
 * Verifica se o Chrome está ativo segurando lock exclusivo no diretório `--user-data-dir`.
 * - No Windows, o Chromium abre `<profileDir>\lockfile` sem `FILE_SHARE_WRITE`; tentar abrir com `r+`
 *   retorna `EBUSY`/`EPERM` apenas enquanto o processo `chrome.exe` estiver vivo.
 * - Em Unix/macOS, `SingletonLock` aponta para `<host>-<pid>`.
 */
export function isChromeProfileLocked(
  profileDir: string,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const lockfilePath = path.join(profileDir, 'lockfile')
  if (platform === 'win32') {
    if (!fs.existsSync(lockfilePath)) return false
    let fd: number | undefined
    try {
      fd = fs.openSync(lockfilePath, 'r+')
      return false
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      return code === 'EBUSY' || code === 'EPERM' || code === 'EACCES'
    } finally {
      if (fd !== undefined) {
        try {
          fs.closeSync(fd)
        } catch {
          /* ignore */
        }
      }
    }
  }

  const singletonPath = path.join(profileDir, 'SingletonLock')
  try {
    const target = fs.readlinkSync(singletonPath)
    const match = /-(\d+)$/.exec(target)
    if (!match) return false
    const pid = Number(match[1])
    if (!Number.isFinite(pid) || pid <= 0) return false
    process.kill(pid, 0)
    return true
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code
    return code === 'EPERM'
  }
}

function writeBufferAtomicSync(targetPath: string, data: Buffer): void {
  const tmpPath = `${targetPath}.atlas-${process.pid}.tmp`
  try {
    const fd = fs.openSync(tmpPath, 'w')
    try {
      fs.writeSync(fd, data, 0, data.length)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmpPath, targetPath)
  } catch {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath)
    } catch {
      /* ignore */
    }
    const fd = fs.openSync(targetPath, 'w')
    try {
      fs.writeSync(fd, data, 0, data.length)
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
  }
}

function writeJsonFileSafe(targetPath: string, data: unknown): void {
  writeBufferAtomicSync(targetPath, Buffer.from(JSON.stringify(data), 'utf8'))
}

const FLOWPILOT_VALID_LOG_LEVELS = new Set(['debug', 'info', 'warn', 'error'])

function isValidFlowPilotConfigObject(value: unknown): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const obj = value as Record<string, unknown>
  const isOptionalString = (v: unknown) => v === undefined || typeof v === 'string'
  const isOptionalIntInRange = (v: unknown, min: number, max?: number) =>
    v === undefined ||
    (typeof v === 'number' &&
      Number.isInteger(v) &&
      v >= min &&
      (max === undefined || v <= max))
  const isOptionalBool = (v: unknown) => v === undefined || typeof v === 'boolean'

  return (
    isOptionalString(obj.outputDir) &&
    isOptionalString(obj.defaultVideoModel) &&
    isOptionalString(obj.defaultImageModel) &&
    isOptionalString(obj.locale) &&
    isOptionalIntInRange(obj.outputs, 1, 4) &&
    isOptionalIntInRange(obj.maxCreditsPerJob, 0) &&
    isOptionalIntInRange(obj.monthlyCreditLimit, 0) &&
    isOptionalIntInRange(obj.port, 1024, 65535) &&
    (obj.logLevel === undefined ||
      (typeof obj.logLevel === 'string' && FLOWPILOT_VALID_LOG_LEVELS.has(obj.logLevel))) &&
    isOptionalBool(obj.acceptUploadRights) &&
    isOptionalIntInRange(obj.idleMinutes, 0) &&
    isOptionalBool(obj.showBrowser)
  )
}

export interface FlowPilotConfigRepairResult {
  repaired: boolean
  backupPath: string | null
  reason?: string
}

/**
 * Detecta e recupera `FlowPilot/config.json` corrompido (por exemplo, preenchido com bytes NUL
 * após queda de energia ou reinício abrupto durante o `saveConfig` sem fsync do FlowPilot).
 * Preserva cópia forense `.corrupt-*.bak` e grava a configuração padrão segura (`acceptUploadRights: false`)
 * com fsync atômico. Nunca altera um `config.json` válido nem cria o arquivo se ele não existir.
 */
export function repairCorruptFlowPilotConfig(
  configDir: string = resolveFlowPilotConfigDir(),
): FlowPilotConfigRepairResult {
  const filePath = path.join(configDir, 'config.json')
  if (!fs.existsSync(filePath)) return { repaired: false, backupPath: null }

  let rawBuf: Buffer
  try {
    rawBuf = fs.readFileSync(filePath)
  } catch {
    return { repaired: false, backupPath: null }
  }

  let reason: string | null = null
  if (rawBuf.length === 0) {
    reason = 'arquivo vazio'
  } else if (rawBuf.includes(0)) {
    reason = 'arquivo corrompido com bytes nulos'
  } else {
    const rawText = rawBuf.toString('utf8')
    if (!rawText.trim()) {
      reason = 'arquivo vazio'
    } else {
      try {
        const parsed: unknown = JSON.parse(rawText)
        if (!isValidFlowPilotConfigObject(parsed)) {
          reason = 'estrutura inválida no config.json'
        }
      } catch {
        reason = 'JSON inválido no config.json'
      }
    }
  }

  if (!reason) return { repaired: false, backupPath: null }

  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  let backupPath: string | null = path.join(configDir, `config.json.corrupt-${stamp}.bak`)
  try {
    fs.copyFileSync(filePath, backupPath)
  } catch {
    backupPath = null
  }

  const safeDefaultConfig = {
    outputDir: path.join(os.homedir(), 'Documents', 'FlowPilot'),
    outputs: 1,
    maxCreditsPerJob: 20,
    monthlyCreditLimit: 1000,
    port: 47820,
    logLevel: 'info',
    acceptUploadRights: false,
    idleMinutes: 30,
    showBrowser: false,
  }
  try {
    fs.mkdirSync(configDir, { recursive: true })
    writeBufferAtomicSync(
      filePath,
      Buffer.from(`${JSON.stringify(safeDefaultConfig, null, 2)}\n`, 'utf8'),
    )
    return { repaired: true, backupPath, reason }
  } catch {
    return { repaired: false, backupPath, reason }
  }
}

export interface FlowPilotCreditsRepairResult {
  repaired: boolean
  trimmedBytes: number
  backupPath: string | null
}

/**
 * Remove bytes NUL (`0x00`) puros no fim de `credits.jsonl` deixados por queda abrupta do sistema,
 * evitando que o próximo `appendFileSync` do FlowPilot concatene o novo registro sobre bytes nulos.
 * Nunca remove linhas válidas nem modifica arquivos com bytes não-nulos após o primeiro `0x00`.
 */
export function repairCorruptFlowPilotCreditsTail(
  dataDir: string = resolveFlowPilotDataDir(),
): FlowPilotCreditsRepairResult {
  const filePath = path.join(dataDir, 'credits.jsonl')
  if (!fs.existsSync(filePath)) return { repaired: false, trimmedBytes: 0, backupPath: null }

  let rawBuf: Buffer
  try {
    rawBuf = fs.readFileSync(filePath)
  } catch {
    return { repaired: false, trimmedBytes: 0, backupPath: null }
  }

  const firstZero = rawBuf.indexOf(0)
  if (firstZero < 0) return { repaired: false, trimmedBytes: 0, backupPath: null }
  for (let i = firstZero; i < rawBuf.length; i += 1) {
    if (rawBuf[i] !== 0) {
      return { repaired: false, trimmedBytes: 0, backupPath: null }
    }
  }

  const stamp = new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)
  let backupPath: string | null = path.join(dataDir, `credits.jsonl.corrupt-tail-${stamp}.bak`)
  try {
    fs.copyFileSync(filePath, backupPath)
  } catch {
    backupPath = null
  }

  const prefix = rawBuf.subarray(0, firstZero)
  const needsNewline = prefix.length > 0 && prefix[prefix.length - 1] !== 0x0a
  const cleanBuf = needsNewline ? Buffer.concat([prefix, Buffer.from('\n')]) : prefix
  try {
    writeBufferAtomicSync(filePath, cleanBuf)
    return { repaired: true, trimmedBytes: rawBuf.length - firstZero, backupPath }
  } catch {
    return { repaired: false, trimmedBytes: 0, backupPath }
  }
}

/**
 * Lê o último erro fatal gravado pelo FlowPilot em `service-stdout.log` a partir do deslocamento
 * anterior ao lançamento atual, devolvendo um resumo curto e legível.
 */
export function readFlowPilotFatalReasonFromLog(logPath: string, startOffset = 0): string | null {
  try {
    if (!fs.existsSync(logPath)) return null
    const st = fs.statSync(logPath)
    if (st.size <= 0) return null
    const safeOffset = startOffset >= 0 && startOffset <= st.size ? startOffset : 0
    const maxBytes = 16_384
    const readStart = Math.max(safeOffset, st.size - maxBytes)
    const length = st.size - readStart
    if (length <= 0) return null
    const buf = Buffer.alloc(length)
    const fd = fs.openSync(logPath, 'r')
    try {
      fs.readSync(fd, buf, 0, length, readStart)
    } finally {
      fs.closeSync(fd)
    }
    const text = buf
      .toString('utf8')
      // eslint-disable-next-line no-control-regex
      .replace(/\x00+/g, ' ')
    const lines = text
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)

    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i]!
      const fatalMatch = /^FlowPilot service failed:\s*(.+)$/i.exec(line)
      if (fatalMatch?.[1]) {
        const detail = fatalMatch[1].trim()
        if (/Invalid configuration file/i.test(detail)) {
          return 'arquivo de configuração do FlowPilot inválido (config.json corrompido)'
        }
        if (/EADDRINUSE/i.test(detail)) {
          return 'a porta local do FlowPilot já está em uso por outro processo'
        }
        return detail.slice(0, 140)
      }
    }
    for (let i = lines.length - 1; i >= 0; i -= 1) {
      const line = lines[i]!
      if (/EADDRINUSE/i.test(line)) {
        return 'a porta local do FlowPilot já está em uso por outro processo'
      }
      if (/^SyntaxError:|^Error:|^TypeError:/i.test(line)) {
        return line.slice(0, 140)
      }
    }
    return null
  } catch {
    return null
  }
}

function repairSingleChromePreferencesFile(prefPath: string): boolean {
  if (!fs.existsSync(prefPath)) return false
  try {
    const raw = fs.readFileSync(prefPath, 'utf8')
    if (!raw.trim()) return false
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false

    let dirty = false
    const profileObj =
      parsed.profile && typeof parsed.profile === 'object' && !Array.isArray(parsed.profile)
        ? (parsed.profile as Record<string, unknown>)
        : {}

    if (profileObj.exit_type !== 'Normal') {
      profileObj.exit_type = 'Normal'
      dirty = true
    }
    if (profileObj.exited_cleanly !== true) {
      profileObj.exited_cleanly = true
      dirty = true
    }
    if (dirty && parsed.profile !== profileObj) {
      parsed.profile = profileObj
    }

    if ('exited_cleanly' in parsed && parsed.exited_cleanly !== true) {
      parsed.exited_cleanly = true
      dirty = true
    }

    if (dirty) {
      writeJsonFileSafe(prefPath, parsed)
    }
    return dirty
  } catch {
    return false
  }
}

function repairChromeLocalStateFile(localStatePath: string): boolean {
  if (!fs.existsSync(localStatePath)) return false
  try {
    const raw = fs.readFileSync(localStatePath, 'utf8')
    if (!raw.trim()) return false
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false

    const uem = parsed.user_experience_metrics
    if (!uem || typeof uem !== 'object' || Array.isArray(uem)) return false
    const stability = (uem as Record<string, unknown>).stability
    if (!stability || typeof stability !== 'object' || Array.isArray(stability)) return false

    const stabObj = stability as Record<string, unknown>
    if (stabObj.exited_cleanly === false) {
      stabObj.exited_cleanly = true
      writeJsonFileSafe(localStatePath, parsed)
      return true
    }
    return false
  } catch {
    return false
  }
}

/**
 * Limpa marcadores de encerramento abrupto (`exit_type: "Crashed"` / `exited_cleanly: false`)
 * nos perfis dedicados do Chrome usados pelo FlowPilot, evitando o balão
 * "Restaurar páginas? O Chrome não foi encerrado corretamente." ao conectar.
 * Nunca altera arquivos se o Chrome estiver em execução com o perfil aberto.
 */
export function repairChromeProfileDir(profileDir: string): boolean {
  const resolved = profileDir?.trim() ? path.resolve(profileDir.trim()) : ''
  if (!resolved || !fs.existsSync(resolved)) return false
  try {
    if (!fs.statSync(resolved).isDirectory()) return false
  } catch {
    return false
  }

  if (isChromeProfileLocked(resolved)) {
    return false
  }

  let repaired = false
  const prefCandidates = new Set<string>([
    path.join(resolved, 'Default', 'Preferences'),
    path.join(resolved, 'Preferences'),
  ])

  try {
    for (const entry of fs.readdirSync(resolved, { withFileTypes: true })) {
      if (entry.isDirectory() && /^Profile \d+$/i.test(entry.name)) {
        prefCandidates.add(path.join(resolved, entry.name, 'Preferences'))
      }
    }
  } catch {
    /* ignore */
  }

  for (const prefFile of prefCandidates) {
    if (repairSingleChromePreferencesFile(prefFile)) {
      repaired = true
    }
  }

  if (repairChromeLocalStateFile(path.join(resolved, 'Local State'))) {
    repaired = true
  }

  return repaired
}

export function discoverFlowPilotProfileDirs(extraDirs: Array<string | null | undefined> = []): string[] {
  const dirs = new Set<string>()
  const addDir = (candidate: string | null | undefined) => {
    const clean = candidate?.trim()
    if (!clean) return
    dirs.add(path.resolve(clean))
  }

  for (const extra of extraDirs) {
    addDir(extra)
  }

  const dataDir = resolveFlowPilotDataDir()
  const configDir = resolveFlowPilotConfigDir()

  for (const baseRoot of [dataDir, configDir]) {
    const profilesRoot = path.join(baseRoot, 'profiles')
    addDir(path.join(profilesRoot, 'default'))
    try {
      if (fs.existsSync(profilesRoot)) {
        for (const entry of fs.readdirSync(profilesRoot, { withFileTypes: true })) {
          if (entry.isDirectory()) {
            addDir(path.join(profilesRoot, entry.name))
          }
        }
      }
    } catch {
      /* ignore */
    }

    const cfgFile = path.join(baseRoot, 'config.json')
    try {
      if (fs.existsSync(cfgFile)) {
        const parsed = JSON.parse(fs.readFileSync(cfgFile, 'utf8')) as { profileDir?: unknown }
        if (typeof parsed?.profileDir === 'string' && parsed.profileDir.trim()) {
          addDir(parsed.profileDir)
        }
      }
    } catch {
      /* ignore */
    }
  }

  return [...dirs]
}

export function isValidFlowPilotDir(candidate: string | null | undefined): boolean {
  const clean = candidate?.trim()
  if (!clean) return false
  try {
    return fs.existsSync(path.join(clean, 'dist', 'server', 'main.js'))
  } catch {
    return false
  }
}

export function detectFlowPilotInstallDir(explicitDir?: string | null): string | null {
  const candidates: string[] = []
  if (explicitDir?.trim()) candidates.push(path.resolve(explicitDir.trim()))
  if (process.env.ATLAS_FLOWPILOT_DIR?.trim()) {
    candidates.push(path.resolve(process.env.ATLAS_FLOWPILOT_DIR.trim()))
  }

  const resPath = (process as { resourcesPath?: string }).resourcesPath
  if (resPath) {
    candidates.push(path.join(resPath, 'flowpilot'))
    candidates.push(path.join(resPath, '..', 'FlowPilot'))
  }

  const cwd = process.cwd()
  candidates.push(
    path.resolve(cwd, 'build-runtime', 'flowpilot'),
    path.resolve(cwd, '..', 'FlowPilot'),
    path.resolve(cwd, '..', 'FlowPilot-v015'),
    path.resolve(cwd, '..', 'flowpilot'),
    path.resolve(cwd, 'FlowPilot'),
  )

  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.win32.join(os.homedir(), 'AppData', 'Roaming')
    const localAppData = process.env.LOCALAPPDATA || path.win32.join(os.homedir(), 'AppData', 'Local')
    candidates.push(
      'D:\\Projetos\\FlowPilot-v015',
      'D:\\Projetos\\FlowPilot',
      'C:\\Projetos\\FlowPilot-v015',
      'C:\\Projetos\\FlowPilot',
      path.win32.join(appData, 'npm', 'node_modules', 'flowpilot-cli'),
      path.win32.join(localAppData, 'FlowPilot', 'app'),
    )
  } else {
    candidates.push('/usr/local/lib/node_modules/flowpilot-cli')
  }

  const seen = new Set<string>()
  for (const dir of candidates) {
    const normalized = path.resolve(dir)
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized
    if (seen.has(key)) continue
    seen.add(key)
    if (isValidFlowPilotDir(normalized)) return normalized
  }
  return null
}

export function resolveNodeRuntime(): NodeRuntimeSpec {
  // Em build empacotado do Electron, prioriza o runtime Node 24 interno do próprio app para
  // garantir compatibilidade (>=22.12) mesmo em PCs sem Node.js ou com Node antigo no PATH.
  const isPackagedElectron =
    Boolean(process.versions.electron) && !(process as { defaultApp?: boolean }).defaultApp
  if (isPackagedElectron) {
    return {
      command: process.execPath,
      extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
    }
  }

  const exeName = process.platform === 'win32' ? 'node.exe' : 'node'
  if (path.basename(process.execPath).toLowerCase() === exeName) {
    return { command: process.execPath }
  }

  const pathDirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean)
  const candidates = [
    ...pathDirs.map((dir) => path.join(dir, exeName)),
    ...(process.platform === 'win32'
      ? [
          'C:\\Program Files\\nodejs\\node.exe',
          'C:\\Program Files (x86)\\nodejs\\node.exe',
        ]
      : ['/opt/homebrew/bin/node', '/usr/local/bin/node', '/usr/bin/node']),
  ]

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return { command: candidate }
      }
    } catch {
      /* continue */
    }
  }

  // Fallback seguro em Electron empacotado: reutiliza o runtime Node interno do próprio Electron.
  return {
    command: process.execPath,
    extraEnv: { ELECTRON_RUN_AS_NODE: '1' },
  }
}

function isInsidePackedAsar(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/').toLowerCase()
  return normalized.includes('.asar/') && !normalized.includes('.asar.unpacked/')
}

export function resolveSelectorCompatRegisterPath(opts?: {
  moduleDir?: string | null
  resourcesPath?: string | null
  cwd?: string
  existsSyncImpl?: (p: string) => boolean
}): string | null {
  const candidates: string[] = []
  const resPath =
    opts?.resourcesPath !== undefined
      ? opts.resourcesPath
      : (process as { resourcesPath?: string }).resourcesPath
  // Prioriza caminhos desempacotados (app.asar.unpacked) antes de moduleDir, porque o processo
  // Node externo do FlowPilot não consegue importar módulos ESM de dentro do app.asar.
  if (resPath) {
    candidates.push(path.join(resPath, 'app.asar.unpacked', 'dist-electron', 'flowpilot-selector-compat-register.mjs'))
    candidates.push(path.join(resPath, 'flowpilot-selector-compat-register.mjs'))
  }
  try {
    const moduleDir =
      opts?.moduleDir !== undefined ? opts.moduleDir : path.dirname(fileURLToPath(import.meta.url))
    if (moduleDir) {
      candidates.push(path.join(moduleDir, 'flowpilot-selector-compat-register.mjs'))
      candidates.push(path.resolve(moduleDir, '..', '..', '..', 'flowpilot-selector-compat-register.mjs'))
    }
  } catch {
    /* ignore CJS fallback */
  }
  candidates.push(path.resolve(opts?.cwd ?? process.cwd(), 'dist-electron', 'flowpilot-selector-compat-register.mjs'))
  const exists = opts?.existsSyncImpl ?? fs.existsSync
  for (const candidate of candidates) {
    if (isInsidePackedAsar(candidate)) continue
    try {
      if (exists(candidate)) return candidate
    } catch {
      /* ignore */
    }
  }
  return null
}

/**
 * Resolve o runtime Node já configurado com o hook ESM versionado de compatibilidade do FlowPilot,
 * garantindo que tanto o modo manual/vídeo quanto o AI Studio iniciem o FlowPilot pronto na 1ª tentativa.
 */
export function resolveNodeRuntimeWithCompatHook(): NodeRuntimeSpec {
  const base = resolveNodeRuntime()
  const compatRegisterPath = resolveSelectorCompatRegisterPath()
  if (!compatRegisterPath) return base
  const importFlag = `--import=${pathToFileURL(compatRegisterPath).href}`
  const existingNodeOptions = (process.env.NODE_OPTIONS || '').trim()
  const mergedNodeOptions = existingNodeOptions.includes(importFlag)
    ? existingNodeOptions
    : [existingNodeOptions, importFlag].filter(Boolean).join(' ')
  // Usa a revisão mais recente validada (`LATEST_FLOW_COMPAT_REVISION`, ex.: `selector-v7`),
  // respeitando eventual rollback explícito registrado no FlowCompatStore.
  let activeRevision: string = LATEST_FLOW_COMPAT_REVISION
  try {
    const state = getDefaultFlowCompatStore().load()
    const lastAction = state.history[state.history.length - 1]
    if (lastAction?.action === 'rolled_back' && state.activeRevision) {
      activeRevision = state.activeRevision
    }
  } catch {
    activeRevision = LATEST_FLOW_COMPAT_REVISION
  }
  return {
    command: base.command,
    extraEnv: {
      ...(base.extraEnv ?? {}),
      NODE_OPTIONS: mergedNodeOptions,
      ...(activeRevision ? { [FLOW_COMPAT_REVISION_ENV]: activeRevision } : {}),
      // Concorrência no FlowPilot (padrão 4, teto 5 — inclui pipeline 1:1 no mesmo projeto). Ver flowPilotConcurrencyPatch.ts.
      [FLOWPILOT_MAX_CONCURRENCY_ENV]: String(readRequestedFlowPilotConcurrency()),
    },
  }
}

export interface FlowPilotServiceDeps {
  fetchImpl?: typeof fetch
  spawnImpl?: (
    command: string,
    args: readonly string[],
    options: SpawnOptions,
  ) => import('node:child_process').ChildProcess
  detectDir?: (explicitDir?: string | null) => string | null
  resolveNode?: () => NodeRuntimeSpec
  openExternalUrl?: (url: string) => Promise<void>
  logPath?: string
  /** Pasta de configuração do FlowPilot (testes injetam pasta temporária). */
  configDir?: string
  /** Pasta de dados do FlowPilot (testes injetam pasta temporária). */
  dataDir?: string
  /** Trava de início entre processos (testes usam pasta temporária). */
  startLockPath?: string
  /** PID registrado em service.json pelo FlowPilot (testes injetam para não tocar no serviço real). */
  readServicePid?: () => number | null
  isPidAlive?: (pid: number) => boolean
  /** Espera máxima pelo término real do processo anterior (o FlowPilot força a saída em 10 s). */
  previousExitWaitMs?: number
}

function defaultIsPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM'
  }
}

export class FlowPilotServiceManager {
  private readonly fetchImpl: typeof fetch
  private readonly customSpawnImpl?: FlowPilotServiceDeps['spawnImpl']
  private readonly detectDir: (explicitDir?: string | null) => string | null
  private readonly resolveNode: () => NodeRuntimeSpec
  private readonly openExternalUrl?: (url: string) => Promise<void>
  private readonly customLogPath?: string
  private readonly configDir?: string
  private readonly dataDir?: string
  private readonly startLockPath?: string
  private readonly readServicePid: () => number | null
  private readonly isPidAlive: (pid: number) => boolean
  private readonly previousExitWaitMs: number
  private inFlightStart: Promise<FlowPilotEnsureStartResult> | null = null

  constructor(deps: FlowPilotServiceDeps = {}) {
    this.fetchImpl = deps.fetchImpl ?? fetch
    this.customSpawnImpl = deps.spawnImpl
    this.detectDir = deps.detectDir ?? detectFlowPilotInstallDir
    this.resolveNode = deps.resolveNode ?? resolveNodeRuntimeWithCompatHook
    this.openExternalUrl = deps.openExternalUrl
    this.customLogPath = deps.logPath
    this.configDir = deps.configDir
    this.dataDir = deps.dataDir
    this.startLockPath = deps.startLockPath
    this.readServicePid = deps.readServicePid ?? readFlowPilotServicePid
    this.isPidAlive = deps.isPidAlive ?? defaultIsPidAlive
    this.previousExitWaitMs = deps.previousExitWaitMs ?? 15_000
  }

  /**
   * O /health do FlowPilot cai assim que o servidor HTTP fecha, mas o processo ainda encerra a fila e o Chrome
   * (até 10 s). Iniciar outro nesse intervalo perde a corrida (porta/perfil ainda em uso) e o serviço some.
   * Espera o processo registrado em service.json realmente terminar.
   */
  private async waitForPreviousServiceExit(pid: number | null = this.readServicePid()): Promise<boolean> {
    if (!pid) return true
    const deadline = Date.now() + this.previousExitWaitMs
    while (Date.now() < deadline) {
      if (!this.isPidAlive(pid) || this.readServicePid() !== pid) return true
      await new Promise((r) => setTimeout(r, 200))
    }
    return !this.isPidAlive(pid)
  }

  detectInstallDir(explicitDir?: string | null): string | null {
    return this.detectDir(explicitDir)
  }

  repairChromeProfiles(extraProfileDirs: Array<string | null | undefined> = []): number {
    let count = 0
    for (const dir of discoverFlowPilotProfileDirs(extraProfileDirs)) {
      if (repairChromeProfileDir(dir)) count += 1
    }
    return count
  }

  repairLocalState(): {
    config: FlowPilotConfigRepairResult
    credits: FlowPilotCreditsRepairResult
  } {
    return {
      config: repairCorruptFlowPilotConfig(this.configDir),
      credits: repairCorruptFlowPilotCreditsTail(this.dataDir),
    }
  }

  async isHealthy(httpUrl: string, timeoutMs = 6000): Promise<boolean> {
    if (!isLoopbackHttpUrl(httpUrl)) return false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const base = httpUrl.replace(/\/+$/, '')
      const res = await this.fetchImpl(`${base}/health`, {
        method: 'GET',
        signal: controller.signal,
      })
      return res.ok
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  async ensureStarted(opts: {
    httpUrl: string
    installDir?: string | null
    timeoutMs?: number
  }): Promise<FlowPilotEnsureStartResult> {
    if (this.inFlightStart) return this.inFlightStart
    this.inFlightStart = this.doEnsureStarted(opts).finally(() => {
      this.inFlightStart = null
    })
    return this.inFlightStart
  }

  private async doEnsureStarted(opts: {
    httpUrl: string
    installDir?: string | null
    timeoutMs?: number
  }): Promise<FlowPilotEnsureStartResult> {
    if (!isLoopbackHttpUrl(opts.httpUrl)) {
      return {
        started: false,
        alreadyRunning: false,
        installDir: null,
        logPath: null,
        error: 'A URL do FlowPilot deve apontar para 127.0.0.1 ou localhost.',
      }
    }
    const isolation = resolveAtlasInstanceIsolation()
    if (
      isLoopbackProductionFlowPilotUrl(opts.httpUrl) &&
      !isolation.allowLiveFlowPilotAutoStart &&
      process.env.VITEST !== 'true'
    ) {
      return {
        started: false,
        alreadyRunning: false,
        installDir: null,
        logPath: null,
        error: `Auto-start do FlowPilot bloqueado por isolamento de instância (${isolation.reason}).`,
      }
    }

    const installDir = this.detectDir(opts.installDir)
    let logPath = this.customLogPath ?? resolveFlowPilotLogPath()

    // Recupera config.json/credits.jsonl corrompidos por queda abrupta e estado "Crashed" do Chrome
    this.repairLocalState()
    this.repairChromeProfiles()

    if (await this.isHealthy(opts.httpUrl, 3500)) {
      return { started: false, alreadyRunning: true, installDir, logPath }
    }
    // Segunda checagem breve antes de assumir serviço parado (evita falso-negativo sob carga de Playwright/FFmpeg).
    await new Promise((r) => setTimeout(r, 450))
    if (await this.isHealthy(opts.httpUrl, 3500)) {
      return { started: false, alreadyRunning: true, installDir, logPath }
    }

    if (!installDir) {
      return {
        started: false,
        alreadyRunning: false,
        installDir: null,
        logPath,
        error:
          'Pasta do FlowPilot (dist/server/main.js) não encontrada automaticamente. Selecione a pasta do FlowPilot abaixo.',
      }
    }

    const entry = path.join(installDir, 'dist', 'server', 'main.js')
    const runtime = this.resolveNode()
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true })
    } catch {
      logPath = path.join(os.tmpdir(), 'atlas-flowpilot-service.log')
    }
    let logStartOffset = 0
    try {
      if (fs.existsSync(logPath)) logStartOffset = fs.statSync(logPath).size
    } catch {
      logStartOffset = 0
    }

    // Outra instância/perfil do Atlas pode estar iniciando o mesmo serviço agora: espera por ele em vez de duplicar.
    const lockPath = this.startLockPath ?? resolveFlowPilotStartLockPath()
    const ownsStartLock = tryAcquireStartLock(lockPath)
    const launchService = async (): Promise<void> => {
      // Processo anterior ainda encerrando (health já caiu): espera ele sair para não perder a corrida.
      await this.waitForPreviousServiceExit()
      if (await this.isHealthy(opts.httpUrl)) return
      const launch =
          process.platform === 'win32'
            ? buildFlowPilotDetachedLaunch({ nodeCommand: runtime.command, entry, logPath })
            : (() => {
                const fd = fs.openSync(logPath, 'a')
                return {
                  command: runtime.command,
                  args: [entry],
                  // Fora do Windows (não suportado oficialmente) mantém o processo filho, com saída direta no log.
                  options: { stdio: ['ignore', fd, fd] } as SpawnOptions,
                }
              })()
      const spawner = this.customSpawnImpl ?? spawn
      const launcher = spawner(launch.command, launch.args, {
        ...launch.options,
        cwd: installDir,
        env: runtime.extraEnv ? { ...process.env, ...runtime.extraEnv } : process.env,
      })
      launcher.on?.('error', () => undefined)
      ;(launcher as { unref?: () => void }).unref?.()
    }
    try {
      if (ownsStartLock && !(await this.isHealthy(opts.httpUrl))) {
        await launchService()
      }
    } catch (error) {
      releaseStartLock(lockPath)
      return {
        started: false,
        alreadyRunning: false,
        installDir,
        logPath,
        error:
          error instanceof Error
            ? `Não foi possível iniciar o FlowPilot: ${error.message}`
            : 'Não foi possível iniciar o FlowPilot em segundo plano.',
      }
    }

    const waitHealthy = async (): Promise<boolean> => {
      const deadline = Date.now() + (opts.timeoutMs ?? 12_000)
      while (Date.now() < deadline) {
        if (await this.isHealthy(opts.httpUrl, 2500)) return true
        await new Promise((r) => setTimeout(r, 300))
      }
      return false
    }
    try {
      let healthyNow = await waitHealthy()
      // Primeiro lançamento não subiu e nenhum FlowPilot vivo está registrado: relança UMA vez (sem duplicar).
      if (!healthyNow && ownsStartLock) {
        const pid = this.readServicePid()
        if (!pid || !this.isPidAlive(pid)) {
          try {
            await launchService()
            healthyNow = await waitHealthy()
          } catch {
            healthyNow = false
          }
        }
      }
      if (healthyNow) {
        return ownsStartLock
          ? { started: true, alreadyRunning: false, installDir, logPath }
          : { started: false, alreadyRunning: true, installDir, logPath }
      }
    } finally {
      if (ownsStartLock) releaseStartLock(lockPath)
    }

    const waitSec = Math.max(1, Math.round((opts.timeoutMs ?? 12_000) / 1000))
    const fatalReason = readFlowPilotFatalReasonFromLog(logPath, logStartOffset)
    const error = fatalReason
      ? `O FlowPilot falhou ao iniciar: ${fatalReason}.`
      : `O FlowPilot foi iniciado, mas não respondeu em ${opts.httpUrl} após ${waitSec}s. Verifique ${logPath}.`
    return {
      started: false,
      alreadyRunning: false,
      installDir,
      logPath,
      error,
    }
  }

  async stopService(opts: {
    httpUrl: string
    token?: string | null
  }): Promise<FlowPilotStopResult> {
    if (!isLoopbackHttpUrl(opts.httpUrl)) {
      return { stopped: false, wasRunning: false, error: 'URL não é loopback local.' }
    }
    if (!(await this.isHealthy(opts.httpUrl, 700))) {
      return { stopped: false, wasRunning: false }
    }
    try {
      const servicePid = this.readServicePid()
      const base = opts.httpUrl.replace(/\/+$/, '')
      const url = new URL(base)
      const headers: Record<string, string> = { Host: url.host }
      if (opts.token) headers.Authorization = `Bearer ${opts.token}`
      await this.fetchImpl(`${base}/shutdown`, { method: 'POST', headers })
      const deadline = Date.now() + 5_000
      while (Date.now() < deadline) {
        if (!(await this.isHealthy(opts.httpUrl, 400))) {
          // O HTTP fechou, mas o processo ainda fecha fila e Chrome: só conclui quando ele terminar de fato.
          await this.waitForPreviousServiceExit(servicePid)
          this.repairChromeProfiles()
          return { stopped: true, wasRunning: true }
        }
        await new Promise((r) => setTimeout(r, 200))
      }
      // Encerramento EXPLÍCITO que não respondeu ao /shutdown: último recurso pelo PID registrado pelo FlowPilot.
      const pid = servicePid ?? this.readServicePid()
      if (pid) {
        try {
          process.kill(pid)
        } catch {
          /* já encerrado */
        }
      }
      this.repairChromeProfiles()
      return { stopped: true, wasRunning: true }
    } catch (error) {
      return {
        stopped: false,
        wasRunning: true,
        error: error instanceof Error ? error.message : 'Falha ao encerrar o FlowPilot.',
      }
    }
  }

  async openLogin(opts: { installDir?: string | null; extraProfileDirs?: Array<string | null | undefined> }): Promise<FlowPilotOpenLoginResult> {
    this.repairLocalState()
    this.repairChromeProfiles(opts.extraProfileDirs)
    const installDir = this.detectDir(opts.installDir)
    const cliEntry = installDir ? path.join(installDir, 'dist', 'cli', 'index.js') : null

    if (installDir && cliEntry && fs.existsSync(cliEntry)) {
      const runtime = this.resolveNode()
      return await new Promise<FlowPilotOpenLoginResult>((resolve) => {
        let stdout = ''
        let stderr = ''
        let settled = false
        const handle = silentProcessManager.spawnManaged({
          command: runtime.command,
          args: [cliEntry, 'login', '--json'],
          cwd: installDir,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: runtime.extraEnv ? { ...process.env, ...runtime.extraEnv } : process.env,
          category: 'flowpilot',
          label: 'FlowPilot — Abrir Login Google Flow',
          agentOrService: 'FlowPilot',
          stageLabel: 'Abrindo Chrome no perfil dedicado do FlowPilot...',
          spawnImpl: this.customSpawnImpl,
        })
        const child = handle.child
        const finish = (res: FlowPilotOpenLoginResult) => {
          if (settled) return
          settled = true
          resolve(res)
        }
        const timer = setTimeout(() => {
          finish({
            launched: true,
            profileDir: path.join(resolveFlowPilotDataDir(), 'profiles', 'default'),
            message:
              'Chrome aberto no perfil dedicado do FlowPilot. Faça login no Google Flow e depois clique em Verificar sessão.',
          })
        }, 5_000)
        child.stdout?.on('data', (chunk: Buffer) => {
          stdout += chunk.toString('utf8')
        })
        child.stderr?.on('data', (chunk: Buffer) => {
          stderr += chunk.toString('utf8')
        })
        child.on('error', (err) => {
          clearTimeout(timer)
          finish({
            launched: false,
            profileDir: null,
            message: `Não foi possível abrir o login pelo FlowPilot: ${err.message}`,
          })
        })
        child.on('close', (code) => {
          clearTimeout(timer)
          let parsedProfile: string | null = null
          try {
            const parsed = JSON.parse(stdout.trim()) as { profileDir?: string }
            if (parsed.profileDir) parsedProfile = parsed.profileDir
          } catch {
            /* ignore */
          }
          if (code === 0 || parsedProfile) {
            finish({
              launched: true,
              profileDir: parsedProfile,
              message:
                'Chrome aberto no Google Flow com o perfil dedicado do FlowPilot. Conclua o login na janela aberta e depois clique em "Conectar / Verificar sessão".',
            })
            return
          }
          finish({
            launched: false,
            profileDir: parsedProfile,
            message:
              stderr.trim() ||
              `Falha ao abrir o Chrome de login (código ${String(code ?? 'desconhecido')}).`,
          })
        })
      })
    }

    if (this.openExternalUrl) {
      await this.openExternalUrl('https://flow.google.com/?hl=en')
      return {
        launched: true,
        profileDir: null,
        message: 'Google Flow aberto no navegador padrão. Configure a pasta do FlowPilot para usar o perfil dedicado.',
      }
    }

    return {
      launched: false,
      profileDir: null,
      message: 'Instalação local do FlowPilot não encontrada para abrir o perfil dedicado.',
    }
  }
}
