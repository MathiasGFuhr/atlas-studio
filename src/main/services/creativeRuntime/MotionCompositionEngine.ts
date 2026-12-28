/**
 * Programmable Motion & 3D WebGL Renderer Engine (Fase 3 — Seções 5, 6 e 7).
 *
 * Renderiza composições autorais HTML/CSS/SVG/GSAP/Lottie/HyperFrames e Three.js/WebGL/GLSL
 * frame-a-frame de forma 100% determinística via Chromium Headless + Chrome DevTools Protocol
 * (usando `WebSocket` e `fetch` nativos do Node.js 24 — ZERO Puppeteer, ZERO Remotion!).
 *
 * Recursos garantidos:
 * - Sincronização exata por frame via `window.__ATLAS_SEEK__(frame, timeSec, progress)`.
 * - Suporte nativo a fundo transparente (RGBA -> WebM VP9 `yuva420p` ou ProRes 4444).
 * - Injeção offline de bibliotecas locais (`gsap`, `three`, `lottie-web`) + fontes SIL OFL locais.
 * - Preservação integral de código-fonte, parâmetros, manifesto e assets para reedição.
 * - Funciona com GPU local ou fallback CPU SwiftShader sem exigir GPU dedicada potente.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { promisify } from 'node:util'
import { logger } from '../logging/logger'
import { validateContainedPath } from '../security/networkAndPathGuards'
import type {
  ProgrammableCompositionSpec,
  RenderedCompositionArtifact,
} from '../../../shared/creativeRuntime/motionAndComposition'
import { auditSandboxScriptSafety, buildSanitizedChildEnv } from '../../../shared/creativeRuntime/sandboxAndDeps'
import { CreativeRuntimeService, defaultCreativeRuntimeService, sha256FileSync } from './CreativeRuntimeService'
import { FfmpegCompositionEngine, defaultFfmpegCompositionEngine } from './FfmpegCompositionEngine'
import { resolveProductionCreativeWorkspace, sanitizeRuntimeSegment, writeAtomicJsonFile } from './runtimePaths'

export const MOTION_RENDER_LIMITS = {
  minDimension: 64,
  maxWidth: 3840,
  maxHeight: 2160,
  minFps: 1,
  maxFps: 60,
  minDurationSec: 0.05,
  maxDurationSec: 30,
  maxFrameCount: 1800,
  maxRenderTimeoutMs: 240_000, // abaixo do limite de 6 min do broker MCP
  maxFramesDiskBytes: 1024 * 1024 * 1024,
  maxV8OldSpaceMb: 512,
} as const

export function validateCompositionBounds(spec: ProgrammableCompositionSpec): {
  width: number
  height: number
  fps: number
  durationSec: number
  frameCount: number
} {
  const width = Math.round(Number(spec.width))
  const height = Math.round(Number(spec.height))
  const fps = Math.round(Number(spec.fps))
  const durationSec = Number(spec.durationSec)

  if (!Number.isFinite(width) || width < MOTION_RENDER_LIMITS.minDimension || width > MOTION_RENDER_LIMITS.maxWidth) {
    throw new Error(
      `COMPOSITION_LIMIT_EXCEEDED: width (${spec.width}) fora dos limites seguros (${MOTION_RENDER_LIMITS.minDimension}..${MOTION_RENDER_LIMITS.maxWidth}).`,
    )
  }
  if (!Number.isFinite(height) || height < MOTION_RENDER_LIMITS.minDimension || height > MOTION_RENDER_LIMITS.maxHeight) {
    throw new Error(
      `COMPOSITION_LIMIT_EXCEEDED: height (${spec.height}) fora dos limites seguros (${MOTION_RENDER_LIMITS.minDimension}..${MOTION_RENDER_LIMITS.maxHeight}).`,
    )
  }
  if (!Number.isFinite(fps) || fps < MOTION_RENDER_LIMITS.minFps || fps > MOTION_RENDER_LIMITS.maxFps) {
    throw new Error(
      `COMPOSITION_LIMIT_EXCEEDED: fps (${spec.fps}) fora dos limites seguros (${MOTION_RENDER_LIMITS.minFps}..${MOTION_RENDER_LIMITS.maxFps}).`,
    )
  }
  if (
    !Number.isFinite(durationSec) ||
    durationSec < MOTION_RENDER_LIMITS.minDurationSec ||
    durationSec > MOTION_RENDER_LIMITS.maxDurationSec
  ) {
    throw new Error(
      `COMPOSITION_LIMIT_EXCEEDED: durationSec (${spec.durationSec}) fora dos limites seguros (${MOTION_RENDER_LIMITS.minDurationSec}..${MOTION_RENDER_LIMITS.maxDurationSec}s).`,
    )
  }
  const frameCount = Math.max(1, Math.round(durationSec * fps))
  if (frameCount > MOTION_RENDER_LIMITS.maxFrameCount) {
    throw new Error(
      `COMPOSITION_LIMIT_EXCEEDED: total de frames (${frameCount}) excede o limite de segurança (${MOTION_RENDER_LIMITS.maxFrameCount}).`,
    )
  }
  return { width, height, fps, durationSec, frameCount }
}

interface EphemeralRouteEntry {
  contentType: string
  body?: Buffer | string
  filePath?: string
}

async function startEphemeralCompositionServer(routes: Map<string, EphemeralRouteEntry>): Promise<{
  baseUrl: string
  close: () => Promise<void>
}> {
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405)
      res.end()
      return
    }
    const reqPath = (req.url || '').split('?')[0] || ''
    const entry = routes.get(reqPath)
    if (!entry) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('Not found')
      return
    }
    try {
      const payload =
        entry.body !== undefined
          ? Buffer.isBuffer(entry.body)
            ? entry.body
            : Buffer.from(entry.body, 'utf8')
          : entry.filePath
            ? fs.readFileSync(entry.filePath)
            : Buffer.alloc(0)
      res.writeHead(200, {
        'Content-Type': entry.contentType,
        'Content-Length': String(payload.byteLength),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      })
      if (req.method === 'HEAD') {
        res.end()
      } else {
        res.end(payload)
      }
    } catch {
      res.writeHead(500)
      res.end()
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const addr = server.address()
  if (!addr || typeof addr === 'string') {
    await new Promise<void>((resolve) => server.close(() => resolve()))
    throw new Error('Falha ao obter porta efêmera loopback para renderização de composição.')
  }
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

interface CdpClient {
  send: (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>
  close: () => void
}

export interface DevToolsEndpoint {
  port: number
  browserWsUrl?: string
}

const execFileAsync = promisify(execFile)

export function parseDevToolsActivePortContent(content: string): { port: number; browserWsPath?: string } | null {
  if (!content) return null
  const lines = content.split(/\r?\n/).map((line) => line.trim())
  const portRaw = lines[0] || ''
  if (!/^\d+$/.test(portRaw)) return null
  const port = Number(portRaw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null
  const wsPath = lines[1] || ''
  if (wsPath.startsWith('/devtools/')) {
    return { port, browserWsPath: wsPath }
  }
  return { port }
}

export function readDevToolsActivePort(profileDir: string): DevToolsEndpoint | null {
  try {
    const raw = fs.readFileSync(path.join(profileDir, 'DevToolsActivePort'), 'utf8')
    const parsed = parseDevToolsActivePortContent(raw)
    if (!parsed) return null
    return parsed.browserWsPath
      ? { port: parsed.port, browserWsUrl: `ws://127.0.0.1:${parsed.port}${parsed.browserWsPath}` }
      : { port: parsed.port }
  } catch {
    return null
  }
}

export async function closeChromeViaDevTools(params: {
  cdp: CdpClient | null
  profileDir: string
  endpoint?: DevToolsEndpoint | null
  timeoutMs?: number
}): Promise<boolean> {
  const timeoutMs = Math.max(500, params.timeoutMs ?? 3_000)

  if (params.cdp) {
    let closedViaCdp = false
    try {
      closedViaCdp = await Promise.race([
        params.cdp.send('Browser.close').then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), Math.min(2_000, timeoutMs))),
      ])
    } catch {
      closedViaCdp = false
    } finally {
      params.cdp.close()
    }
    if (closedViaCdp) return true
  }

  let browserWsUrl =
    params.endpoint?.browserWsUrl ||
    readDevToolsActivePort(params.profileDir)?.browserWsUrl ||
    null

  if (!browserWsUrl) {
    const port = params.endpoint?.port || readDevToolsActivePort(params.profileDir)?.port || null
    if (port && port > 0) {
      try {
        const resp = await fetch(`http://127.0.0.1:${port}/json/version`, {
          signal: AbortSignal.timeout(Math.min(1_500, timeoutMs)),
        })
        if (resp.ok) {
          const info = (await resp.json()) as { webSocketDebuggerUrl?: string }
          if (typeof info.webSocketDebuggerUrl === 'string' && info.webSocketDebuggerUrl.startsWith('ws://127.0.0.1:')) {
            browserWsUrl = info.webSocketDebuggerUrl
          }
        }
      } catch {
        /* browser já pode ter encerrado */
      }
    }
  }

  if (!browserWsUrl) return false

  return new Promise<boolean>((resolve) => {
    let settled = false
    let sent = false
    let ws: WebSocket | null = null
    const finish = (ok: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (ws) {
        try {
          ws.close()
        } catch {
          /* ignore */
        }
      }
      resolve(ok)
    }
    const timer = setTimeout(() => finish(sent), timeoutMs)
    try {
      ws = new WebSocket(browserWsUrl)
    } catch {
      finish(false)
      return
    }
    ws.addEventListener('open', () => {
      try {
        ws?.send(JSON.stringify({ id: 1, method: 'Browser.close', params: {} }))
        sent = true
      } catch {
        finish(false)
      }
    })
    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as { id?: number }
        if (msg.id === 1) {
          setTimeout(() => finish(true), 80)
        }
      } catch {
        /* ignore */
      }
    })
    ws.addEventListener('close', () => finish(sent))
    ws.addEventListener('error', () => finish(sent))
  })
}

const ALLOWED_WINDOWS_CHROME_EXECUTABLES = new Set([
  'chrome.exe',
  'chromium.exe',
  'msedge.exe',
  'chrome-headless-shell.exe',
  'headless_shell.exe',
])

const CHROME_PROFILE_FLAGS = ['--user-data-dir', '--database', '--metrics-dir'] as const

function normalizeWindowsComparablePath(rawPath: string): string {
  return rawPath.trim().replace(/^['"]+|['"]+$/g, '').replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
}

function isAuthorizedEphemeralProfilePath(normalizedProfileDir: string): boolean {
  const trimmed = normalizedProfileDir.trim()
  if (trimmed.length < 16) return false
  const clean = normalizeWindowsComparablePath(trimmed)
  const lastSep = clean.lastIndexOf('\\')
  const base = lastSep >= 0 ? clean.slice(lastSep + 1) : clean
  return base === '.chrome-ephemeral'
}

/**
 * Extrai valores dos flags `--user-data-dir`, `--database` e `--metrics-dir` de uma linha de comando
 * (suportando `"--flag=valor com espaços"`, `flag="valor com espaços"`, `flag=valor`, `flag "valor"` e `flag valor`).
 */
function extractChromeFlagValues(commandLine: string): Array<{ flag: (typeof CHROME_PROFILE_FLAGS)[number]; value: string }> {
  const results: Array<{ flag: (typeof CHROME_PROFILE_FLAGS)[number]; value: string }> = []
  const lower = commandLine.toLowerCase()

  for (const flag of CHROME_PROFILE_FLAGS) {
    let searchFrom = 0
    while (searchFrom < lower.length) {
      const idx = lower.indexOf(flag, searchFrom)
      if (idx < 0) break
      const prevChar = idx > 0 ? commandLine[idx - 1]! : ' '
      const afterFlagIdx = idx + flag.length
      const nextChar = afterFlagIdx < commandLine.length ? commandLine[afterFlagIdx]! : ''
      searchFrom = afterFlagIdx

      // Exige limite de token antes do flag (início da linha, espaço ou aspa envolvendo o argumento inteiro)
      if (idx > 0 && !/[\s"']/.test(prevChar)) continue
      if (nextChar !== '=' && !/\s/.test(nextChar)) continue

      const wrappedQuote = nextChar === '=' && (prevChar === '"' || prevChar === "'") ? prevChar : null

      let valStart = afterFlagIdx
      if (nextChar === '=') {
        valStart += 1
      } else {
        while (valStart < commandLine.length && /\s/.test(commandLine[valStart]!)) valStart += 1
      }
      if (valStart >= commandLine.length) continue

      const startChar = commandLine[valStart]
      let value = ''
      if (wrappedQuote) {
        const closeIdx = commandLine.indexOf(wrappedQuote, valStart)
        if (closeIdx < 0) continue
        value = commandLine.slice(valStart, closeIdx)
        searchFrom = closeIdx + 1
      } else if (startChar === '"' || startChar === "'") {
        const closeIdx = commandLine.indexOf(startChar, valStart + 1)
        if (closeIdx < 0) continue
        value = commandLine.slice(valStart + 1, closeIdx)
        searchFrom = closeIdx + 1
      } else {
        let endIdx = valStart
        while (endIdx < commandLine.length && !/\s/.test(commandLine[endIdx]!)) endIdx += 1
        value = commandLine.slice(valStart, endIdx)
        searchFrom = endIdx
      }
      if (value) {
        results.push({ flag, value })
      }
    }
  }
  return results
}

/**
 * Verifica deterministicamente se um processo Windows pertence estritamente ao perfil
 * temporário `.chrome-ephemeral` autorizado para esta renderização.
 * Rejeita colisões de prefixo (ex.: `.chrome-ephemeral-other`), perfis de terceiros e outros binários.
 */
export function isAuthorizedChromeProcessCommandLine(
  executableName: string,
  commandLine: string,
  authorizedProfileDir: string,
): boolean {
  const exe = executableName.trim().toLowerCase()
  if (!ALLOWED_WINDOWS_CHROME_EXECUTABLES.has(exe)) return false
  if (!commandLine || !authorizedProfileDir) return false
  if (!isAuthorizedEphemeralProfilePath(authorizedProfileDir)) return false

  const target = normalizeWindowsComparablePath(authorizedProfileDir)
  const targetPrefix = `${target}\\`

  for (const { flag, value } of extractChromeFlagValues(commandLine)) {
    const candidate = normalizeWindowsComparablePath(value)
    if (!candidate) continue
    if (flag === '--user-data-dir') {
      if (candidate === target) return true
    } else {
      // --database / --metrics-dir (ex.: Crashpad filho) aceita o próprio perfil ou subdiretório estrito dele
      if (candidate === target || candidate.startsWith(targetPrefix)) return true
    }
  }
  return false
}

async function queryProfileChromePidsOnWindows(normalizedProfileDir: string): Promise<number[] | null> {
  if (!isAuthorizedEphemeralProfilePath(normalizedProfileDir)) return []

  const psScript = [
    "$allowed = @('chrome.exe','chromium.exe','msedge.exe','chrome-headless-shell.exe','headless_shell.exe')",
    "$procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {",
    "  $_.Name -and ($allowed -contains $_.Name.ToLowerInvariant()) -and $_.CommandLine -and",
    "  ($_.CommandLine.IndexOf('.chrome-ephemeral', [System.StringComparison]::OrdinalIgnoreCase) -ge 0)",
    "}",
    "$rows = @($procs | ForEach-Object { [PSCustomObject]@{ pid = [int]$_.ProcessId; name = [string]$_.Name; cmd = [string]$_.CommandLine } })",
    "if ($rows.Count -eq 0) { '[]' } else { $rows | ConvertTo-Json -Compress }",
  ].join('\n')

  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      {
        env: { ...process.env, ATLAS_CHROME_PROFILE_DIR: normalizedProfileDir },
        windowsHide: true,
        timeout: 4_000,
      },
    )
    const trimmed = stdout.trim()
    if (!trimmed) return []
    const parsed = JSON.parse(trimmed) as
      | { pid?: number; name?: string; cmd?: string }
      | Array<{ pid?: number; name?: string; cmd?: string }>
    const rows = Array.isArray(parsed) ? parsed : [parsed]
    const matchedPids: number[] = []
    for (const row of rows) {
      const pid = Number(row?.pid)
      const name = String(row?.name || '')
      const cmd = String(row?.cmd || '')
      if (
        Number.isInteger(pid) &&
        pid > 0 &&
        pid !== process.pid &&
        isAuthorizedChromeProcessCommandLine(name, cmd, normalizedProfileDir)
      ) {
        matchedPids.push(pid)
      }
    }
    return matchedPids
  } catch (err) {
    logger.warn('motion_composition.windows_pid_query_failed', {
      profileDir: normalizedProfileDir,
      error: err instanceof Error ? err.message : String(err),
    })
    return null
  }
}

export async function ensureProfileProcessesExitedOnWindows(profileDir: string, timeoutMs = 5_000): Promise<void> {
  if (process.platform !== 'win32') return
  const normalized = path.resolve(profileDir)
  // Guarda de especificidade: somente perfis efêmeros dedicados desta sessão (nunca raiz/perfil do usuário)
  if (!isAuthorizedEphemeralProfilePath(normalized)) {
    return
  }

  const deadline = Date.now() + Math.max(1_000, timeoutMs)
  const drainUntil = Date.now() + Math.min(2_000, Math.floor(timeoutMs * 0.45))

  while (Date.now() < drainUntil) {
    const pids = await queryProfileChromePidsOnWindows(normalized)
    if (pids !== null && pids.length === 0) return
    await new Promise((r) => setTimeout(r, 150))
  }

  while (Date.now() < deadline) {
    const pids = await queryProfileChromePidsOnWindows(normalized)
    if (pids !== null && pids.length === 0) return
    for (const pid of pids ?? []) {
      try {
        await execFileAsync('taskkill', ['/PID', String(pid), '/T', '/F'], {
          windowsHide: true,
          timeout: 3_000,
        })
      } catch {
        /* processo pode ter encerrado entre a consulta e o encerramento */
      }
    }
    await new Promise((r) => setTimeout(r, 150))
  }
}

function escapeJsonForInlineScript(jsonText: string): string {
  return jsonText.replace(/<\//g, '<\\/').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

async function terminateProcessTreeAndWait(proc: ChildProcess, timeoutMs = 2500): Promise<void> {
  const isExited = () => proc.exitCode !== null || proc.signalCode !== null
  if (!isExited()) {
    const waitExit = (ms: number) =>
      new Promise<void>((resolve) => {
        if (isExited()) {
          resolve()
          return
        }
        let settled = false
        const done = () => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          proc.removeListener('exit', done)
          proc.removeListener('close', done)
          resolve()
        }
        const timer = setTimeout(done, ms)
        proc.once('exit', done)
        proc.once('close', done)
      })

    // Dá um breve tempo para encerramento gracioso após Browser.close
    await waitExit(Math.min(1200, timeoutMs))

    if (!isExited()) {
      if (process.platform === 'win32' && proc.pid) {
        try {
          execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], {
            windowsHide: true,
            stdio: 'ignore',
            timeout: 4000,
          })
        } catch {
          try {
            proc.kill('SIGKILL')
          } catch {
            /* ignore */
          }
        }
      } else {
        try {
          proc.kill('SIGKILL')
        } catch {
          /* ignore */
        }
      }
      await waitExit(timeoutMs)
    }
  }
  try {
    proc.stdout?.destroy()
    proc.stderr?.destroy()
  } catch {
    /* ignore */
  }
}

async function connectCdpWebSocket(wsUrl: string): Promise<CdpClient> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    let nextId = 1
    let opened = false
    const pending = new Map<
      number,
      { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }
    >()

    const rejectAllPending = (reason: string) => {
      for (const [id, entry] of pending.entries()) {
        pending.delete(id)
        clearTimeout(entry.timer)
        entry.reject(new Error(reason))
      }
    }

    ws.addEventListener('open', () => {
      opened = true
      resolve({
        send: (method, params = {}) =>
          new Promise((res, rej) => {
            if (ws.readyState !== WebSocket.OPEN) {
              rej(new Error(`CDP WebSocket não está aberto ao chamar ${method}`))
              return
            }
            const id = nextId++
            const timer = setTimeout(() => {
              pending.delete(id)
              rej(new Error(`Timeout CDP (${method})`))
            }, 30_000)
            pending.set(id, { resolve: res, reject: rej, timer })
            try {
              ws.send(JSON.stringify({ id, method, params }))
            } catch (err) {
              clearTimeout(timer)
              pending.delete(id)
              rej(err instanceof Error ? err : new Error(String(err)))
            }
          }),
        close: () => {
          rejectAllPending('CDP WebSocket encerrado.')
          try {
            ws.close()
          } catch {
            /* ignore */
          }
        },
      })
    })

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          id?: number
          result?: Record<string, unknown>
          error?: { message?: string }
        }
        if (typeof msg.id === 'number' && pending.has(msg.id)) {
          const entry = pending.get(msg.id)!
          pending.delete(msg.id)
          clearTimeout(entry.timer)
          if (msg.error) entry.reject(new Error(msg.error.message || 'CDP error'))
          else entry.resolve(msg.result ?? {})
        }
      } catch {
        /* ignore malformed cdp event */
      }
    })

    ws.addEventListener('close', () => {
      rejectAllPending('Conexão CDP WebSocket fechada inesperadamente.')
      if (!opened) {
        reject(new Error('Conexão CDP WebSocket fechada antes de abrir.'))
      }
    })

    ws.addEventListener('error', (err) => {
      rejectAllPending(`Erro no CDP WebSocket: ${String(err)}`)
      if (!opened) {
        reject(new Error(`Falha ao conectar CDP WebSocket: ${String(err)}`))
      }
    })
  })
}

export async function waitForDevToolsWsUrl(
  resolveEndpoint: () => DevToolsEndpoint | null,
  options: {
    timeoutMs?: number
    pollIntervalMs?: number
    onEndpointDiscovered?: (endpoint: DevToolsEndpoint) => void
    shouldAbort?: () => Error | null
  } = {},
): Promise<{ pageWsUrl: string; port: number; browserWsUrl?: string }> {
  const timeoutMs = options.timeoutMs ?? 15_000
  const pollIntervalMs = Math.max(25, options.pollIntervalMs ?? 100)
  const deadline = Date.now() + timeoutMs
  let firstHealthyListAt: number | null = null
  let triedCreatePage = false

  while (Date.now() < deadline) {
    const abortErr = options.shouldAbort?.()
    if (abortErr) throw abortErr

    const endpoint = resolveEndpoint()
    if (endpoint && endpoint.port > 0) {
      options.onEndpointDiscovered?.(endpoint)
      try {
        const resp = await fetch(`http://127.0.0.1:${endpoint.port}/json/list`, {
          signal: AbortSignal.timeout(1_500),
        })
        if (resp.ok) {
          if (firstHealthyListAt === null) firstHealthyListAt = Date.now()
          const targets = (await resp.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>
          const page = targets.find((t) => t.type === 'page' && typeof t.webSocketDebuggerUrl === 'string' && t.webSocketDebuggerUrl)
          if (page?.webSocketDebuggerUrl) {
            return {
              pageWsUrl: page.webSocketDebuggerUrl,
              port: endpoint.port,
              ...(endpoint.browserWsUrl ? { browserWsUrl: endpoint.browserWsUrl } : {}),
            }
          }
          if (!triedCreatePage && Date.now() - firstHealthyListAt >= 1_000) {
            triedCreatePage = true
            try {
              const created = await fetch(`http://127.0.0.1:${endpoint.port}/json/new?about:blank`, {
                method: 'PUT',
                signal: AbortSignal.timeout(1_500),
              })
              if (created.ok) {
                const target = (await created.json()) as { webSocketDebuggerUrl?: string }
                if (typeof target.webSocketDebuggerUrl === 'string' && target.webSocketDebuggerUrl) {
                  return {
                    pageWsUrl: target.webSocketDebuggerUrl,
                    port: endpoint.port,
                    ...(endpoint.browserWsUrl ? { browserWsUrl: endpoint.browserWsUrl } : {}),
                  }
                }
              }
            } catch {
              /* continua polling em /json/list */
            }
          }
        }
      } catch {
        /* aguarda subida */
      }
    }
    await new Promise((r) => setTimeout(r, pollIntervalMs))
  }
  throw new Error('Chromium headless não expôs endpoint DevTools CDP dentro do tempo limite.')
}

function buildFontFaceCss(
  spec: ProgrammableCompositionSpec,
  fontUrlByPath?: Map<string, string>,
): string {
  if (!spec.fonts || spec.fonts.length === 0 || !fontUrlByPath) return ''
  return spec.fonts
    .filter((f) => f.filePath && fontUrlByPath.has(path.resolve(f.filePath)))
    .map((f) => {
      const url = fontUrlByPath.get(path.resolve(f.filePath))!
      const ext = path.extname(f.filePath).toLowerCase()
      const fmt = ext === '.woff2' ? 'woff2' : ext === '.otf' ? 'opentype' : 'truetype'
      return `@font-face { font-family: ${JSON.stringify(f.family)}; src: url(${JSON.stringify(url)}) format('${fmt}'); font-weight: ${f.weight || '100 900'}; font-style: ${f.style || 'normal'}; font-display: block; }`
    })
    .join('\n')
}

export class MotionCompositionEngine {
  constructor(
    private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService,
    private readonly ffmpegEngine: FfmpegCompositionEngine = defaultFfmpegCompositionEngine,
  ) {}

  private resolveLocalLibraryScript(lib: 'gsap' | 'three' | 'lottie', runtimeHomeOverride?: string | null): string | null {
    const paths = this.runtimeService.getPaths(runtimeHomeOverride)
    const repoRoot = process.cwd()

    const candidates: Record<'gsap' | 'three' | 'lottie', string[]> = {
      gsap: [
        path.join(paths.nodeMotionEnvDir, 'node_modules', 'gsap', 'dist', 'gsap.min.js'),
        path.join(repoRoot, 'node_modules', 'gsap', 'dist', 'gsap.min.js'),
      ],
      three: [
        path.join(paths.nodeMotionEnvDir, 'node_modules', 'three', 'build', 'three.cjs'),
        path.join(paths.nodeMotionEnvDir, 'node_modules', 'three', 'build', 'three.module.min.js'),
        path.join(repoRoot, 'node_modules', 'three', 'build', 'three.module.min.js'),
      ],
      lottie: [
        path.join(repoRoot, 'node_modules', 'lottie-web', 'build', 'player', 'lottie.min.js'),
        path.join(paths.nodeMotionEnvDir, 'node_modules', 'lottie-web', 'build', 'player', 'lottie.min.js'),
      ],
    }

    for (const c of candidates[lib]) {
      if (fs.existsSync(c)) return path.resolve(c)
    }
    return null
  }

  /**
   * Monta o documento HTML autocontido offline com CSP rígida (zero `file:`, zero rede externa),
   * fontes locais allowlisted via loopback efêmero, bibliotecas locais (GSAP, Three.js, Lottie),
   * parâmetros e features musicais validadas no workspace da produção.
   */
  buildSelfContainedDocument(
    spec: ProgrammableCompositionSpec,
    opts: {
      runtimeHomeOverride?: string | null
      allowedAssetRoots?: string[]
      libraryUrlByPath?: Map<string, string>
      fontUrlByPath?: Map<string, string>
    } = {},
  ): string {
    const bounds = validateCompositionBounds(spec)
    const paths = this.runtimeService.getPaths(opts.runtimeHomeOverride)
    const prodWs = resolveProductionCreativeWorkspace(paths, spec.projectId, spec.runId || 'default')
    const authorizedAudioRoots = opts.allowedAssetRoots?.length
      ? opts.allowedAssetRoots
      : [prodWs]

    const fontCss = buildFontFaceCss(spec, opts.fontUrlByPath)
    const paramsJson = escapeJsonForInlineScript(JSON.stringify(spec.parameters ?? {}))
    let audioFeaturesJson = 'null'
    if (spec.audioFeaturesJsonPath) {
      const check = validateContainedPath(spec.audioFeaturesJsonPath, authorizedAudioRoots)
      if (!check.allowed) {
        throw new Error(
          `COMPOSITION_AUDIO_FEATURES_PATH_BLOCKED: ${check.reason || 'audioFeaturesJsonPath fora do workspace autorizado.'}`,
        )
      }
      if (fs.existsSync(check.resolvedPath)) {
        audioFeaturesJson = escapeJsonForInlineScript(fs.readFileSync(check.resolvedPath, 'utf8'))
      }
    }

    const libScripts: string[] = []
    if (opts.libraryUrlByPath) {
      for (const lib of spec.injectLibraries ?? []) {
        const scriptPath = this.resolveLocalLibraryScript(lib, opts.runtimeHomeOverride)
        if (!scriptPath) continue
        if (lib === 'three' && scriptPath.endsWith('.module.min.js')) {
          const modUrl = opts.libraryUrlByPath.get(path.resolve(scriptPath))
          if (modUrl) {
            libScripts.push(`<script type="module">import * as THREE from ${JSON.stringify(modUrl)}; window.THREE = THREE; window.__ATLAS_THREE_READY__ = true;</script>`)
          }
        } else if (lib === 'three' && scriptPath.endsWith('.cjs')) {
          const modSibling = path.join(path.dirname(scriptPath), 'three.module.min.js')
          const modUrl = opts.libraryUrlByPath.get(path.resolve(modSibling))
          if (modUrl) {
            libScripts.push(`<script type="module">import * as THREE from ${JSON.stringify(modUrl)}; window.THREE = THREE; window.__ATLAS_THREE_READY__ = true;</script>`)
          }
        } else {
          const srcUrl = opts.libraryUrlByPath.get(path.resolve(scriptPath))
          if (srcUrl) {
            libScripts.push(`<script src=${JSON.stringify(srcUrl)}></script>`)
          }
        }
      }
    }

    // CSP rígida sem `file:` e sem rede externa (`connect-src 'none'`, `form-action 'none'`); assets vêm apenas da origem loopback efêmera (`'self'`).
    const csp =
      "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; frame-src 'none';"

    const injectedHead = `
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style>
${fontCss}
html, body {
  margin: 0; padding: 0; overflow: hidden;
  width: ${bounds.width}px; height: ${bounds.height}px;
  background: ${spec.transparentBackground ? 'transparent' : '#000000'};
}
</style>
<script>
window.__ATLAS_PARAMS__ = ${paramsJson};
window.__ATLAS_AUDIO__ = ${audioFeaturesJson};
window.__ATLAS_META__ = ${escapeJsonForInlineScript(
      JSON.stringify({
        compositionId: spec.compositionId,
        width: bounds.width,
        height: bounds.height,
        fps: bounds.fps,
        durationSec: bounds.durationSec,
        frameCount: bounds.frameCount,
        version: spec.version,
      }),
    )};
</script>
${libScripts.join('\n')}
`

    if (/<html[\s>]/i.test(spec.htmlSource)) {
      if (/<head[\s>]/i.test(spec.htmlSource)) {
        return spec.htmlSource.replace(/<head[^>]*>/i, (m) => `${m}\n${injectedHead}`)
      }
      return spec.htmlSource.replace(/<html[^>]*>/i, (m) => `${m}\n<head>${injectedHead}</head>`)
    }

    return `<!doctype html>
<html>
<head>
${injectedHead}
</head>
<body>
${spec.htmlSource}
</body>
</html>`
  }

  /**
   * Renderiza uma composição programável (HyperFrames / GSAP / SVG / Lottie / Three.js / GLSL)
   * em vídeo determinístico preservando 100% do código-fonte e parâmetros editáveis.
   */
  async renderComposition(
    spec: ProgrammableCompositionSpec,
    opts: {
      runtimeHomeOverride?: string | null
      outputDirOverride?: string | null
      maxRenderTimeoutMs?: number
      maxFramesDiskBytes?: number
      keepIntermediateFrames?: boolean
      onProgress?: (percent: number, stage: string) => void
    } = {},
  ): Promise<RenderedCompositionArtifact> {
    const bounds = validateCompositionBounds(spec)
    const audit = auditSandboxScriptSafety('html_css_svg', spec.htmlSource)
    if (!audit.safe) {
      throw new Error(`COMPOSITION_SANDBOX_REJECTED: ${audit.violations.join(' ')}`)
    }

    const startedAt = Date.now()
    const snap = this.runtimeService.getSnapshot({
      runtimeHomeOverride: opts.runtimeHomeOverride,
      skipExternalProbes: true,
    })
    const chromiumBin = snap.hardware.chromiumPath
    if (!chromiumBin || !fs.existsSync(chromiumBin)) {
      throw new Error('CHROMIUM_RENDERER_UNAVAILABLE: Chrome/Edge headless não encontrado no sistema.')
    }

    const paths = this.runtimeService.ensureLayout(opts.runtimeHomeOverride)
    const prodWs = resolveProductionCreativeWorkspace(paths, spec.projectId, spec.runId || 'default')
    const compSeg = sanitizeRuntimeSegment(spec.compositionId, 'comp')
    const sourceProjectDir = opts.outputDirOverride
      ? path.resolve(opts.outputDirOverride, `${compSeg}_v${spec.version}`)
      : path.join(prodWs, 'compositions', `${compSeg}_v${spec.version}`)
    const framesDir = path.join(sourceProjectDir, 'frames')
    const chromeProfileDir = path.join(sourceProjectDir, '.chrome-ephemeral')
    fs.mkdirSync(framesDir, { recursive: true })
    fs.mkdirSync(chromeProfileDir, { recursive: true })
    // Remove eventual DevToolsActivePort obsoleto antes de subir novo processo Chromium
    fs.rmSync(path.join(chromeProfileDir, 'DevToolsActivePort'), { force: true })

    const htmlPath = path.join(sourceProjectDir, 'index.html')
    const parametersPath = path.join(sourceProjectDir, 'parameters.json')
    const manifestPath = path.join(sourceProjectDir, 'composition.manifest.json')

    // Prepara servidor HTTP loopback efêmero restrito exclusivamente ao HTML e assets allowlisted desta renderização
    const renderToken = crypto.randomBytes(12).toString('hex')
    const routes = new Map<string, EphemeralRouteEntry>()
    const libraryUrlByPath = new Map<string, string>()
    const fontUrlByPath = new Map<string, string>()

    for (const lib of spec.injectLibraries ?? []) {
      const scriptPath = this.resolveLocalLibraryScript(lib, opts.runtimeHomeOverride)
      if (!scriptPath) continue
      const effectivePath =
        lib === 'three' && scriptPath.endsWith('.cjs') && fs.existsSync(path.join(path.dirname(scriptPath), 'three.module.min.js'))
          ? path.resolve(path.dirname(scriptPath), 'three.module.min.js')
          : path.resolve(scriptPath)
      const routePath = `/${renderToken}/lib/${lib}.js`
      routes.set(routePath, {
        contentType: 'application/javascript; charset=utf-8',
        filePath: effectivePath,
      })
      libraryUrlByPath.set(effectivePath, routePath)
    }

    // G6 / P12-G6-03: isola estritamente a leitura de fontes e audioFeatures ao workspace DESTE projeto + pasta compartilhada de fontes (nunca paths.rootDir!)
    const authorizedFontRoots = [paths.fontsDir, prodWs]
    for (let i = 0; i < (spec.fonts?.length ?? 0); i += 1) {
      const font = spec.fonts![i]!
      if (!font.filePath) continue
      const fontCheck = validateContainedPath(font.filePath, authorizedFontRoots)
      if (!fontCheck.allowed || !fs.existsSync(fontCheck.resolvedPath)) continue
      const ext = path.extname(fontCheck.resolvedPath).toLowerCase()
      const ct =
        ext === '.woff2'
          ? 'font/woff2'
          : ext === '.otf'
            ? 'font/otf'
            : ext === '.ttf'
              ? 'font/ttf'
              : 'application/octet-stream'
      const routePath = `/${renderToken}/font/f_${i}${ext || '.ttf'}`
      routes.set(routePath, { contentType: ct, filePath: fontCheck.resolvedPath })
      fontUrlByPath.set(path.resolve(font.filePath), routePath)
    }

    const fullHtml = this.buildSelfContainedDocument(spec, {
      runtimeHomeOverride: opts.runtimeHomeOverride,
      allowedAssetRoots: [prodWs],
      libraryUrlByPath,
      fontUrlByPath,
    })
    fs.writeFileSync(htmlPath, fullHtml, 'utf8')
    writeAtomicJsonFile(parametersPath, spec.parameters ?? {})

    const indexRoute = `/${renderToken}/index.html`
    routes.set(indexRoute, { contentType: 'text/html; charset=utf-8', body: fullHtml })
    const ephemeralServer = await startEphemeralCompositionServer(routes)

    const { fps, frameCount } = bounds
    const maxRenderTimeoutMs = Math.max(
      1_500,
      Math.min(MOTION_RENDER_LIMITS.maxRenderTimeoutMs * 2, opts.maxRenderTimeoutMs ?? MOTION_RENDER_LIMITS.maxRenderTimeoutMs),
    )
    const maxFramesDiskBytes = Math.max(
      64 * 1024,
      opts.maxFramesDiskBytes ?? MOTION_RENDER_LIMITS.maxFramesDiskBytes,
    )
    const renderDeadline = startedAt + maxRenderTimeoutMs
    const assertWithinTimeout = (stage: string) => {
      if (Date.now() > renderDeadline) {
        throw new Error(
          `COMPOSITION_RENDER_TIMEOUT: renderização excedeu o limite de ${maxRenderTimeoutMs}ms na etapa "${stage}".`,
        )
      }
    }

    let detectedPort: number | null = null
    const chromeArgs = [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${chromeProfileDir}`,
      `--window-size=${bounds.width},${bounds.height}`,
      '--force-device-scale-factor=1',
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-sync',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-crash-reporter',
      '--no-crash-upload',
      '--disable-breakpad',
      // G6 / P12-G6-04: bloqueio real de rede externa em nível de processo Chromium + teto V8
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      '--proxy-server=http://127.0.0.1:0',
      '--proxy-bypass-list=127.0.0.1',
      `--js-flags=--max-old-space-size=${MOTION_RENDER_LIMITS.maxV8OldSpaceMb}`,
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      'about:blank',
    ]

    const childEnv = buildSanitizedChildEnv(process.env, {
      tempDir: chromeProfileDir,
      allowNetwork: false,
      extraSafeEnv: { NO_PROXY: '127.0.0.1' },
    })

    const chromeProc = spawn(chromiumBin, chromeArgs, {
      env: childEnv,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    let stderrBuf = ''
    chromeProc.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString('utf8')
      stderrBuf = (stderrBuf + text).slice(-8192)
      const match = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//i.exec(stderrBuf)
      if (match) {
        detectedPort = Number(match[1])
      }
    })

    let cdp: CdpClient | null = null
    let discoveredEndpoint: DevToolsEndpoint | null = null
    try {
      const devTools = await waitForDevToolsWsUrl(
        () => {
          const fromFile = readDevToolsActivePort(chromeProfileDir)
          if (fromFile) return fromFile
          if (detectedPort && detectedPort > 0) return { port: detectedPort }
          return null
        },
        {
          timeoutMs: Math.min(18_000, maxRenderTimeoutMs),
          onEndpointDiscovered: (ep) => {
            discoveredEndpoint = ep
          },
          shouldAbort: () => {
            if (
              (chromeProc.signalCode !== null || (chromeProc.exitCode !== null && chromeProc.exitCode !== 0)) &&
              !readDevToolsActivePort(chromeProfileDir)
            ) {
              return new Error(
                `Chromium headless encerrou prematuramente (${chromeProc.signalCode ? `signal ${chromeProc.signalCode}` : `código ${chromeProc.exitCode}`}).`,
              )
            }
            return null
          },
        },
      )
      discoveredEndpoint = {
        port: devTools.port,
        ...(devTools.browserWsUrl ? { browserWsUrl: devTools.browserWsUrl } : {}),
      }
      assertWithinTimeout('cdp_connect')
      cdp = await connectCdpWebSocket(devTools.pageWsUrl)

      await cdp.send('Page.enable')
      await cdp.send('Runtime.enable')
      await cdp.send('Network.enable')
      await cdp.send('Network.setBlockedURLs', {
        urls: ['https://*', 'wss://*', 'ftp://*', 'file://*'],
      })
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width: bounds.width,
        height: bounds.height,
        deviceScaleFactor: 1,
        mobile: false,
      })

      if (spec.transparentBackground) {
        await cdp.send('Emulation.setDefaultBackgroundColorOverride', {
          color: { r: 0, g: 0, b: 0, a: 0 },
        })
      }

      const pageUrl = `${ephemeralServer.baseUrl}${indexRoute}`
      await cdp.send('Page.navigate', { url: pageUrl })

      // Aguarda carregamento completo (fontes + módulos ES como Three.js quando solicitados)
      const needsThree = Boolean(spec.injectLibraries?.includes('three'))
      const loadDeadline = Date.now() + 15_000
      while (Date.now() < loadDeadline) {
        const evalRes = await cdp.send('Runtime.evaluate', {
          expression: `JSON.stringify({ ready: document.readyState, hasSeek: typeof window.__ATLAS_SEEK__ === 'function', threeOk: ${needsThree ? 'Boolean(window.THREE)' : 'true'}, pieceReady: window.__ATLAS_READY__ !== false })`,
          returnByValue: true,
        })
        const rawVal = (evalRes.result as { value?: string } | undefined)?.value
        if (rawVal) {
          const st = JSON.parse(rawVal) as { ready: string; hasSeek: boolean; threeOk: boolean; pieceReady: boolean }
          if (st.ready === 'complete' && st.threeOk && st.pieceReady) {
            break
          }
        }
        await new Promise((r) => setTimeout(r, 80))
      }

      await cdp.send('Runtime.evaluate', {
        expression: 'document.fonts ? document.fonts.ready : Promise.resolve()',
        awaitPromise: true,
      })

      // Peças do catálogo HyperFrames avisam quando montaram e quando falharam: sem isso, um erro viraria vídeo vazio.
      const pieceState = await cdp.send('Runtime.evaluate', {
        expression: `window.__ATLAS_READY__ === false ? 'A peça não terminou de carregar.' : String(window.__ATLAS_PIECE_ERROR__ || '')`,
        returnByValue: true,
      })
      const pieceError = (pieceState.result as { value?: string } | undefined)?.value
      if (pieceError) throw new Error(`COMPOSITION_PIECE_FAILED: ${pieceError}`)

      // Loop determinístico de captura frame-a-frame com teto global de tempo e disco
      let cumulativeFramesBytes = 0
      for (let f = 0; f < frameCount; f += 1) {
        assertWithinTimeout(`capture_frame_${f}`)
        const timeSec = f / fps
        const progress = frameCount > 1 ? f / (frameCount - 1) : 0
        await cdp.send('Runtime.evaluate', {
          expression: `(() => {
            if (typeof window.__ATLAS_SEEK__ === 'function') {
              window.__ATLAS_SEEK__(${f}, ${timeSec.toFixed(6)}, ${progress.toFixed(6)});
              return;
            }
            if (window.gsap && window.gsap.globalTimeline) {
              window.gsap.globalTimeline.pause().time(${timeSec.toFixed(6)}, false);
            }
            if (typeof document.getAnimations === 'function') {
              for (const anim of document.getAnimations()) {
                try { anim.pause(); anim.currentTime = ${(timeSec * 1000).toFixed(3)}; } catch {}
              }
            }
          })()`,
          awaitPromise: true,
        })
        const shot = await cdp.send('Page.captureScreenshot', {
          format: 'png',
          omitBackground: spec.transparentBackground,
        })
        const b64 = String(shot.data ?? '')
        if (!b64) {
          throw new Error(`Frame ${f} retornou imagem vazia do Chromium CDP.`)
        }
        const pngBuf = Buffer.from(b64, 'base64')
        cumulativeFramesBytes += pngBuf.byteLength
        if (cumulativeFramesBytes > maxFramesDiskBytes) {
          throw new Error(
            `COMPOSITION_FRAMES_DISK_LIMIT_EXCEEDED: frames intermediários (${cumulativeFramesBytes} bytes) excederam o teto de ${maxFramesDiskBytes} bytes.`,
          )
        }
        const frameFile = path.join(framesDir, `frame_${String(f).padStart(5, '0')}.png`)
        fs.writeFileSync(frameFile, pngBuf)

        if (opts.onProgress && (f % Math.max(1, Math.floor(frameCount / 10)) === 0 || f === frameCount - 1)) {
          opts.onProgress(Math.round(((f + 1) / frameCount) * 80), `Capturando frame ${f + 1}/${frameCount}`)
        }
      }
    } finally {
      try {
        await closeChromeViaDevTools({
          cdp,
          profileDir: chromeProfileDir,
          endpoint: discoveredEndpoint,
          timeoutMs: 3_000,
        })
      } catch {
        /* nunca mascarar erro original */
      }
      await terminateProcessTreeAndWait(chromeProc, 3_000)
      await ensureProfileProcessesExitedOnWindows(chromeProfileDir, 5_000)
      await ephemeralServer.close().catch(() => undefined)
      // Limpa perfil efêmero do Chrome somente após a árvore de processos encerrar
      try {
        await fs.promises.rm(chromeProfileDir, {
          recursive: true,
          force: true,
          maxRetries: 12,
          retryDelay: 250,
        })
      } catch (rmErr) {
        logger.warn('motion_composition.chrome_profile_cleanup_deferred', {
          chromeProfileDir,
          error: rmErr instanceof Error ? rmErr.message : String(rmErr),
        })
        const deferred = setTimeout(() => {
          fs.promises.rm(chromeProfileDir, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 }).catch(() => undefined)
        }, 1500)
        deferred.unref()
      }
    }

    const previewFrameIdx = Math.min(frameCount - 1, Math.floor(frameCount * 0.5))
    const previewFramePath = path.join(sourceProjectDir, 'preview_frame.png')
    const midFrameSrc = path.join(framesDir, `frame_${String(previewFrameIdx).padStart(5, '0')}.png`)
    if (fs.existsSync(midFrameSrc)) {
      fs.copyFileSync(midFrameSrc, previewFramePath)
    }

    let outputPath: string
    if (spec.outputFormat === 'png_sequence') {
      outputPath = framesDir
    } else {
      opts.onProgress?.(85, `Codificando ${spec.outputFormat} via FFmpeg`)
      const ext =
        spec.outputFormat === 'webm_vp9_alpha'
          ? '.webm'
          : spec.outputFormat === 'mov_prores4444'
            ? '.mov'
            : '.mp4'
      outputPath = path.join(sourceProjectDir, `${compSeg}_v${spec.version}${ext}`)
      await this.ffmpegEngine.execute({
        kind: 'encode_png_sequence',
        framePatternPath: path.join(framesDir, 'frame_%05d.png'),
        outputPath,
        fps,
        outputFormat: spec.outputFormat,
      })
      if (!opts.keepIntermediateFrames) {
        try {
          await fs.promises.rm(framesDir, { recursive: true, force: true })
        } catch {
          /* mantém artefato principal se limpeza atrasar */
        }
      }
    }

    const fileSizeBytes =
      spec.outputFormat === 'png_sequence'
        ? fs.readdirSync(framesDir).reduce((acc, f) => acc + fs.statSync(path.join(framesDir, f)).size, 0)
        : fs.statSync(outputPath).size
    const sha256 =
      spec.outputFormat === 'png_sequence'
        ? crypto.createHash('sha256').update(`${spec.compositionId}:${frameCount}:${fileSizeBytes}`).digest('hex')
        : sha256FileSync(outputPath) || ''

    const artifact: RenderedCompositionArtifact = {
      compositionId: spec.compositionId,
      engine: spec.engine,
      version: spec.version,
      outputPath,
      sourceProjectDir,
      manifestPath,
      htmlPath,
      parametersPath,
      previewFramePath: fs.existsSync(previewFramePath) ? previewFramePath : null,
      width: spec.width,
      height: spec.height,
      fps,
      frameCount,
      durationSec: Math.round((frameCount / fps) * 1000) / 1000,
      hasAlpha: spec.transparentBackground && spec.outputFormat !== 'mp4_h264',
      outputFormat: spec.outputFormat,
      fileSizeBytes,
      sha256,
      renderElapsedMs: Date.now() - startedAt,
      editable: true,
    }

    writeAtomicJsonFile(manifestPath, {
      ...artifact,
      spec: {
        title: spec.title,
        parameters: spec.parameters,
        fonts: spec.fonts ?? [],
        injectLibraries: spec.injectLibraries ?? [],
        artisticRationale: spec.artisticRationale ?? null,
      },
      renderedAt: new Date().toISOString(),
    })

    opts.onProgress?.(100, 'Composição renderizada e preservada')
    return artifact
  }
}

export const defaultMotionCompositionEngine = new MotionCompositionEngine()
