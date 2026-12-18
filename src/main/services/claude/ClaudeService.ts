import { readProviderTokenUsage, type ProviderTokenUsage } from '../../../shared/agents/providerTokenUsage'
import { spawn, type ChildProcess } from 'node:child_process'
import crypto from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import {
  buildClaudeCliAliasCatalog,
  CLAUDE_AGENT_SDK_COMPLIANCE,
  CLAUDE_MODALITY_COMPLIANCE_MATRIX,
  createEmptyClaudeStatus,
  normalizeClaudeIntegrationMode,
  parseClaudeCliExecutionJson,
  sanitizeClaudeDiagnosticText,
  type ClaudeActiveModality,
  type ClaudeAuthorizationState,
  type ClaudeAuthParseStatus,
  type ClaudeCliAuthDetails,
  type ClaudeCliExecutionJsonResult,
  type ClaudeCliHelpFlags,
  type ClaudeExternalProvidersDetection,
  type ClaudeIntegrationMode,
  type ClaudeLoginStartResult,
  type ClaudeMcpServerEntry,
  type ClaudeModalityCategory,
  type ClaudeObservedModelResolution,
  type ClaudeProbeDiagnostic,
  type ClaudeProviderStatus,
  type ClaudeUsageLimits,
} from '../../../shared/agents/claude'
import {
  parseClaudeCliCapabilities,
  resolveAgentCapabilities,
} from '../../../shared/agents/capabilities'
import { formatEffortLabel } from '../../../shared/agents/resolveRunConfig'
import type { AgentModelInfo, AgentReasoningEffort } from '../../../shared/agents/types'
import { IPC } from '../../../shared/types'
import { getMainDir } from '../../paths'
import { settingsRepository } from '../../repositories/settingsRepository'
import { logger } from '../logging/logger'
import { buildSanitizedAgentCliEnv } from '../security/networkAndPathGuards'
import { normalizeSilentCommand, silentProcessManager } from '../process/SilentProcessManager'
import type { CliResult } from '../agents/AgentModelProvider'
import { ClaudeSecretStore, defaultClaudeSecretStore } from './claudeSecretStore'

const ANTHROPIC_MODELS_URL = 'https://api.anthropic.com/v1/models?limit=100'
const ANTHROPIC_MESSAGES_URL = 'https://api.anthropic.com/v1/messages'
const ANTHROPIC_API_VERSION = '2023-06-01'

const CLI_PROBE_TIMEOUT_MS = 12_000
const CLI_MCP_PROBE_TIMEOUT_MS = 15_000

export interface ClaudeCliProbeResult extends CliResult {
  timedOut?: boolean
  elapsedMs?: number
  errorMessage?: string | null
}

export interface ClaudeApiModelsResult {
  ok: boolean
  models: AgentModelInfo[]
  usageLimits: ClaudeUsageLimits
  error: string | null
  httpStatus?: number | null
}

export interface ClaudeAuthorizedPromptRequest {
  prompt: string
  /** Modelo ou alias oficial (`opus`, `sonnet`, `haiku` no CLI; ID canônico na API). */
  model?: string | null
  /** Nível de esforço de raciocínio (`low`, `medium`, `high`, `max`) quando suportado pelo CLI. */
  effort?: string | null
  /** Schema JSON opcional para resposta estruturada (`--json-schema` no CLI quando compacto). */
  jsonSchema?: object | null
  /** Diretórios adicionais somente leitura expostos à sessão CLI (`--add-dir`), jamais `os.homedir()`. */
  addDirs?: string[]
  /** Diretório de trabalho isolado opcional para a execução CLI. */
  cwd?: string | null
  timeoutMs?: number
  /** Timeout de inatividade (ms) opcional para encerrar CLI travado sem saída. */
  inactivityTimeoutMs?: number
  /** AbortSignal opcional para pausar/cancelar a sessão supervisionada (G7 / R09). */
  signal?: AbortSignal
  /** ID de sessão Claude CLI anterior para retomada via `--resume`. */
  resumeSessionId?: string | null
  /** Confirmação explícita de que o usuário acionou esta execução diretamente. */
  explicitUserAuthorization: true
  /** Caminho para arquivo JSON `--mcp-config` de ferramentas Atlas MCP para a sessão CLI. */
  mcpConfigPath?: string | null
  /** Quando true (padrão quando `mcpConfigPath` é informado), usa `--strict-mcp-config`. */
  strictMcpConfig?: boolean
  /** Lista explícita de ferramentas permitidas (ex.: `['mcp__atlas_editor__*']`). */
  allowedTools?: string[]
  /** Lista explícita de ferramentas bloqueadas por segurança (ex.: `['Bash', 'Edit', 'Write']`). */
  disallowedTools?: string[]
  /** Instrução adicional de sistema (`--append-system-prompt`) preservando o prompt do usuário como soberano. */
  appendSystemPrompt?: string | null
  /**
   * Etapa 8B: respostas progressivas. Quando informado, o CLI roda com
   * `--output-format stream-json` (+ `--include-partial-messages` se suportado) e a API
   * com `stream: true`; cada trecho de texto chega aqui assim que o provedor o emite.
   * Sem este callback o comportamento é o anterior (JSON único ao final).
   */
  onTextDelta?: (delta: string) => void
  /** Etapa 8B: o provedor respondeu o primeiro evento (processo/conexão inicializado). */
  onProviderReady?: () => void
}

/**
 * Etapa 8B: interpreta linhas `stream-json` do Claude CLI. Retorna os deltas de texto
 * de cada linha e a linha `result` final (equivalente à saída `--output-format json`).
 * Pura e tolerante: linhas parciais/ilegíveis são ignoradas.
 */
export function parseClaudeStreamJsonLine(line: string): {
  textDelta: string | null
  fullAssistantText: string | null
  isResult: boolean
  isInit: boolean
} {
  const trimmed = line.trim()
  const empty = { textDelta: null, fullAssistantText: null, isResult: false, isInit: false }
  if (!trimmed.startsWith('{')) return empty
  try {
    const ev = JSON.parse(trimmed) as {
      type?: string
      subtype?: string
      event?: { type?: string; delta?: { type?: string; text?: string } }
      message?: { content?: Array<{ type?: string; text?: string }> }
    }
    if (ev.type === 'result') return { ...empty, isResult: true }
    if (ev.type === 'system' && ev.subtype === 'init') return { ...empty, isInit: true }
    if (ev.type === 'stream_event' && ev.event?.type === 'content_block_delta' && ev.event.delta?.type === 'text_delta') {
      return { ...empty, textDelta: typeof ev.event.delta.text === 'string' ? ev.event.delta.text : null }
    }
    if (ev.type === 'assistant' && Array.isArray(ev.message?.content)) {
      const text = ev.message.content
        .filter((c) => c?.type === 'text' && typeof c.text === 'string')
        .map((c) => c.text as string)
        .join('')
      return { ...empty, fullAssistantText: text || null }
    }
    return empty
  } catch {
    return empty
  }
}

export interface ClaudeAuthorizedPromptResult {
  text: string
  structuredOutput?: Record<string, unknown> | null
  modality: 'claude_cli' | 'anthropic_api'
  requestedModel: string | null
  canonicalModel: string | null
  durationMs?: number | null
  numTurns?: number | null
  sessionId?: string | null
  costNote: string | null
  tokenUsage?: ProviderTokenUsage | null
}

export interface ClaudeServiceDeps {
  getWindow?: () => BrowserWindow | null
  secretStore?: ClaudeSecretStore
  locateBinary?: () => string | null
  runCli?: (
    binaryPath: string,
    args: string[],
    timeoutMs: number,
    opts?: {
      stripAnthropicApiKey?: boolean
      cwd?: string
      inputStdin?: string
      signal?: AbortSignal
      inactivityTimeoutMs?: number
    },
  ) => Promise<ClaudeCliProbeResult>
  spawnLogin?: (binaryPath: string) => ChildProcess
  fetchImpl?: typeof fetch
  resolveAtlasMcpBundlePath?: () => string | null
  hasEnvAnthropicApiKey?: () => boolean
  getEnv?: () => NodeJS.ProcessEnv
}

function isExistingFile(filePath: string): boolean {
  try {
    return existsSync(filePath) && statSync(filePath).isFile()
  } catch {
    return false
  }
}

function isExistingDirectory(dirPath: string): boolean {
  try {
    return existsSync(dirPath) && statSync(dirPath).isDirectory()
  } catch {
    return false
  }
}

/**
 * Normaliza entradas de caminho no Windows/Unix removendo aspas externas
 * (comuns ao copiar caminhos com espaços no Windows Explorer/PowerShell) e
 * expandindo variáveis `%USERPROFILE%`, `%LOCALAPPDATA%` e `%APPDATA%`.
 */
export function normalizeClaudePathInput(
  rawPath?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const trimmed = String(rawPath ?? '').trim()
  if (!trimmed) return ''
  let unquoted = trimmed
  if (
    (unquoted.startsWith('"') && unquoted.endsWith('"')) ||
    (unquoted.startsWith("'") && unquoted.endsWith("'"))
  ) {
    unquoted = unquoted.slice(1, -1).trim()
  }
  if (!unquoted) return ''
  return unquoted.replace(/%([^%]+)%/g, (full, varName: string) => {
    const key = varName.trim().toLowerCase()
    for (const [k, v] of Object.entries(env)) {
      if (k.toLowerCase() === key && typeof v === 'string' && v.trim()) {
        return v.trim()
      }
    }
    return full
  })
}

function readEnvCaseInsensitive(env: NodeJS.ProcessEnv, targetKey: string): string {
  const lower = targetKey.toLowerCase()
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === lower && typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return ''
}

export function hasAnthropicApiKeyInEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(readEnvCaseInsensitive(env, 'ANTHROPIC_API_KEY'))
}

export function detectExternalClaudeProviders(
  env: NodeJS.ProcessEnv = process.env,
  cliApiProvider?: string | null,
): ClaudeExternalProvidersDetection {
  const isTruthyFlag = (key: string) => {
    const val = readEnvCaseInsensitive(env, key).toLowerCase()
    return val === '1' || val === 'true' || val === 'yes'
  }
  const providerLower = String(cliApiProvider ?? '').trim().toLowerCase()
  const bedrockConfigured = isTruthyFlag('CLAUDE_CODE_USE_BEDROCK') || providerLower === 'bedrock'
  const vertexConfigured = isTruthyFlag('CLAUDE_CODE_USE_VERTEX') || providerLower === 'vertex'
  const foundryConfigured = isTruthyFlag('CLAUDE_CODE_USE_FOUNDRY') || providerLower === 'foundry'
  const detectedProvider = bedrockConfigured
    ? 'bedrock'
    : vertexConfigured
      ? 'vertex'
      : foundryConfigured
        ? 'foundry'
        : null
  return {
    bedrockConfigured,
    vertexConfigured,
    foundryConfigured,
    detectedProvider,
  }
}

export function buildClaudeBinaryCandidates(
  customPath?: string | null,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): string[] {
  const candidates: string[] = []
  const normalizedCustom = normalizeClaudePathInput(customPath, env)
  if (normalizedCustom) {
    const resolvedCustom = path.resolve(normalizedCustom)
    candidates.push(resolvedCustom)
    // Se o usuário informou a pasta onde o executável está, também checa os binários dentro dela
    if (platform === 'win32') {
      candidates.push(
        path.join(resolvedCustom, 'claude.exe'),
        path.join(resolvedCustom, 'claude.cmd'),
      )
    } else {
      candidates.push(path.join(resolvedCustom, 'claude'))
    }
  }

  const homes = [
    ...new Set(
      [
        (() => {
          try {
            return os.homedir()
          } catch {
            return ''
          }
        })(),
        readEnvCaseInsensitive(env, 'USERPROFILE'),
        readEnvCaseInsensitive(env, 'HOME'),
      ].filter(Boolean),
    ),
  ]

  const appData = readEnvCaseInsensitive(env, 'APPDATA')
  const localAppData = readEnvCaseInsensitive(env, 'LOCALAPPDATA')

  if (platform === 'win32') {
    for (const home of homes) {
      candidates.push(
        path.join(home, '.local', 'bin', 'claude.exe'),
        path.join(home, '.claude', 'local', 'claude.exe'),
      )
    }
    if (appData) {
      candidates.push(
        path.join(appData, 'npm', 'claude.exe'),
        path.join(appData, 'npm', 'claude.cmd'),
      )
    }
    if (localAppData) {
      candidates.push(
        path.join(localAppData, 'Programs', 'claude', 'claude.exe'),
        path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'claude.exe'),
      )
    }
  } else {
    for (const home of homes) {
      candidates.push(path.join(home, '.local', 'bin', 'claude'))
    }
    candidates.push('/usr/local/bin/claude', '/opt/homebrew/bin/claude')
  }

  const envPath = readEnvCaseInsensitive(env, 'PATH')
  for (const rawDir of envPath.split(path.delimiter)) {
    const dir = rawDir.trim().replace(/^"+|"+$/g, '').trim()
    if (!dir) continue
    if (platform === 'win32') {
      candidates.push(path.join(dir, 'claude.exe'), path.join(dir, 'claude.cmd'))
    } else {
      candidates.push(path.join(dir, 'claude'))
    }
  }

  return [...new Set(candidates.filter(Boolean))]
}

export function defaultLocateClaudeBinary(
  customPath?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  for (const candidate of buildClaudeBinaryCandidates(customPath, env)) {
    if (isExistingFile(candidate)) return candidate
  }
  return null
}

/**
 * Resolve o caminho do bundle `atlas-ai-studio-mcp.mjs` de forma 100% compatível com ESM
 * (sem jamais referenciar `__dirname`, que lança `ReferenceError` no bundle ESM do Electron).
 */
export function defaultResolveAtlasMcpBundlePath(): string | null {
  const candidates: string[] = []
  try {
    candidates.push(path.resolve(process.cwd(), 'dist-electron', 'atlas-ai-studio-mcp.mjs'))
  } catch {
    /* ignora cwd indisponível */
  }
  try {
    const mainDir = getMainDir()
    candidates.push(
      path.resolve(mainDir, 'atlas-ai-studio-mcp.mjs'),
      path.resolve(mainDir, '..', 'dist-electron', 'atlas-ai-studio-mcp.mjs'),
      path.resolve(mainDir, '..', '..', '..', '..', 'dist-electron', 'atlas-ai-studio-mcp.mjs'),
    )
  } catch {
    /* ignora módulo sem path físico */
  }
  for (const p of [...new Set(candidates)]) {
    if (isExistingFile(p)) return p
  }
  return null
}

export function resolveSafeProbeCwd(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const candidates = [
    (() => {
      try {
        return os.homedir()
      } catch {
        return ''
      }
    })(),
    readEnvCaseInsensitive(env, 'USERPROFILE'),
    readEnvCaseInsensitive(env, 'HOME'),
    (() => {
      try {
        return process.cwd()
      } catch {
        return ''
      }
    })(),
  ]
  for (const dir of candidates) {
    if (dir && isExistingDirectory(dir)) return dir
  }
  return undefined
}

export function buildCleanClaudeCliEnv(
  baseEnv: NodeJS.ProcessEnv,
  opts: { stripAnthropicApiKey: boolean; binaryPath?: string | null },
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = buildSanitizedAgentCliEnv(baseEnv, {
    preservePatterns: [/^CLAUDE_/i, /^ANTHROPIC_/i],
    stripExactCaseInsensitive: opts.stripAnthropicApiKey
      ? ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY']
      : ['OPENAI_API_KEY', 'GEMINI_API_KEY'],
  })
  if (opts.binaryPath) {
    const binDir = path.dirname(opts.binaryPath)
    if (binDir && binDir !== '.') {
      const pathKey =
        Object.keys(env).find((key) => key.toLowerCase() === 'path') ??
        (process.platform === 'win32' ? 'Path' : 'PATH')
      const currentPath = String(env[pathKey] ?? '')
      const segments = currentPath
        .split(path.delimiter)
        .map((s) => s.trim().replace(/^"+|"+$/g, '').toLowerCase())
      if (!segments.includes(binDir.toLowerCase())) {
        env[pathKey] = currentPath ? `${binDir}${path.delimiter}${currentPath}` : binDir
      }
    }
  }
  return env
}

export function parseClaudeVersionOutput(output: string): string | null {
  const clean = String(output || '').trim()
  if (!clean) return null
  const semver = clean.match(/\b(\d+\.\d+\.\d+(?:[-+][a-zA-Z0-9._-]+)?)\b/)
  return semver ? semver[1]! : clean.split(/\r?\n/)[0]?.trim() || null
}

export function parseClaudeAuthStatusOutput(
  stdout: string,
  stderr: string,
  envApiKeyOverrideRisk: boolean,
  exitCode?: number | null,
): ClaudeCliAuthDetails {
  const combined = `${stdout}\n${stderr}`.trim()
  const jsonStart = combined.indexOf('{')
  const jsonEnd = combined.lastIndexOf('}')
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(combined.slice(jsonStart, jsonEnd + 1)) as Record<string, unknown>
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const hasLoggedInField = 'loggedIn' in parsed || 'logged_in' in parsed
        const loggedIn = Boolean(parsed.loggedIn ?? parsed.logged_in)
        const authMethod =
          typeof parsed.authMethod === 'string' && parsed.authMethod.trim() && parsed.authMethod !== 'none'
            ? parsed.authMethod.trim()
            : null
        const apiProvider =
          typeof parsed.apiProvider === 'string' && parsed.apiProvider.trim()
            ? parsed.apiProvider.trim()
            : null
        const email =
          typeof parsed.email === 'string' && parsed.email.trim()
            ? parsed.email.trim()
            : typeof parsed.accountEmail === 'string' && parsed.accountEmail.trim()
              ? parsed.accountEmail.trim()
              : null
        const planTier =
          typeof parsed.planTier === 'string' && parsed.planTier.trim()
            ? parsed.planTier.trim()
            : null
        const subscriptionType =
          typeof parsed.subscriptionType === 'string' && parsed.subscriptionType.trim()
            ? parsed.subscriptionType.trim()
            : typeof parsed.plan === 'string' && parsed.plan.trim()
              ? parsed.plan.trim()
              : planTier
        const storedClaudeAiLogin = Boolean(parsed.storedClaudeAiLogin)
        const loginExpiresAt =
          typeof parsed.loginExpiresAt === 'string' && parsed.loginExpiresAt.trim()
            ? parsed.loginExpiresAt.trim()
            : null

        const parseStatus: ClaudeAuthParseStatus = hasLoggedInField ? 'json' : 'invalid_json'
        return {
          loggedIn,
          authMethod,
          apiProvider,
          email,
          subscriptionType,
          planTier: planTier ?? subscriptionType,
          storedClaudeAiLogin,
          loginExpiresAt,
          envApiKeyOverrideRisk,
          parseStatus,
        }
      }
    } catch {
      return {
        loggedIn: false,
        authMethod: null,
        apiProvider: null,
        email: null,
        subscriptionType: null,
        planTier: null,
        storedClaudeAiLogin: false,
        loginExpiresAt: null,
        envApiKeyOverrideRisk,
        parseStatus: 'invalid_json',
      }
    }
  }

  if (!combined) {
    return {
      loggedIn: false,
      authMethod: null,
      apiProvider: null,
      email: null,
      subscriptionType: null,
      planTier: null,
      storedClaudeAiLogin: false,
      loginExpiresAt: null,
      envApiKeyOverrideRisk,
      parseStatus: exitCode != null && exitCode !== 0 ? 'process_error' : 'empty',
    }
  }

  const loggedInText = /logged\s*in\s*:\s*true|authenticated\s+as\b/i.test(combined)
  const loggedOutText = /logged\s*in\s*:\s*false|not\s+logged\s+in|not\s+authenticated/i.test(combined)
  const emailMatch = combined.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)
  const parseStatus: ClaudeAuthParseStatus =
    loggedInText || loggedOutText
      ? 'text_fallback'
      : exitCode != null && exitCode !== 0
        ? 'process_error'
        : 'invalid_json'

  return {
    loggedIn: loggedInText,
    authMethod: loggedInText ? 'cli' : null,
    apiProvider: null,
    email: emailMatch ? emailMatch[0]! : null,
    subscriptionType: null,
    planTier: null,
    storedClaudeAiLogin: false,
    loginExpiresAt: null,
    envApiKeyOverrideRisk,
    parseStatus,
  }
}

export function classifyClaudeMcpServerState(
  statusText: string,
): 'connected' | 'needs_auth' | 'pending_approval' | 'disconnected' | 'unknown' {
  const lower = String(statusText || '').toLowerCase()
  if (/needs authentication|auth required|unauthenticated/.test(lower)) return 'needs_auth'
  if (/pending approval/.test(lower)) return 'pending_approval'
  if (/failed|error|disconnected|✗|×/.test(lower)) return 'disconnected'
  if (/connected|√|✓/.test(lower)) return 'connected'
  return 'unknown'
}

/**
 * Interpreta a saída real de `claude mcp list` (incluindo nomes com espaços da versão 2.1.334,
 * ex.: `claude.ai Claude Docs: https://api.anthropic.com/v1/pages/mcp - √ Connected`
 * e entradas simples `atlas-studio: connected (stdio)`).
 */
export function parseClaudeMcpListOutput(output: string): ClaudeMcpServerEntry[] {
  const lines = String(output || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const entries: ClaudeMcpServerEntry[] = []
  for (const line of lines) {
    if (/^checking\b|^no mcp servers\b|^use `claude mcp|^configured mcp\b/i.test(line)) continue
    // Formato canônico `<nome>: <detalhe/status>` (suporta espaços e pontos no nome, sem capturar URLs puras)
    const colonMatch = line.match(/^([^:\r\n]{1,120}?):\s+(.+)$/)
    if (colonMatch) {
      const name = colonMatch[1]!.trim()
      const status = colonMatch[2]!.trim()
      if (name && status && !/^https?$/i.test(name)) {
        entries.push({ name, status })
        continue
      }
    }
    // Fallback legado `<nome> — <status>` / `<nome> - <status>`
    const dashMatch = line.match(/^([a-zA-Z0-9._-]+)\s+[—-]\s+(.+)$/)
    if (dashMatch) {
      entries.push({ name: dashMatch[1]!.trim(), status: dashMatch[2]!.trim() })
    }
  }
  return entries
}

export function parseAnthropicApiModelsResponse(
  payload: unknown,
  headers?: Pick<Headers, 'get'> | null,
): { models: AgentModelInfo[]; usageLimits: ClaudeUsageLimits } {
  const rec = payload && typeof payload === 'object' ? (payload as Record<string, unknown>) : {}
  const data = Array.isArray(rec.data) ? rec.data : []
  const models: AgentModelInfo[] = []
  const seen = new Set<string>()

  for (const item of data) {
    if (!item || typeof item !== 'object') continue
    const m = item as Record<string, unknown>
    const id = typeof m.id === 'string' ? m.id.trim() : ''
    if (!id || seen.has(id)) continue
    seen.add(id)
    const displayName =
      typeof m.display_name === 'string' && m.display_name.trim() ? m.display_name.trim() : id
    const supportsEffort = /opus|sonnet|fable|mythos|3-7|4-|5-/i.test(id)
    models.push({
      id,
      label: displayName,
      inputModalities: ['text', 'image'],
      availability: 'confirmed',
      canonicalId: id,
      isAlias: false,
      ...(supportsEffort
        ? {
            reasoningEfforts: ['low', 'medium', 'high', 'max'].map((e) => ({
              id: e,
              label: formatEffortLabel(e),
            })),
          }
        : {}),
    })
  }

  const reqRemRaw = headers?.get('anthropic-ratelimit-requests-remaining')
  const tokRemRaw = headers?.get('anthropic-ratelimit-tokens-remaining')
  const resetAt =
    headers?.get('anthropic-ratelimit-requests-reset') ||
    headers?.get('anthropic-ratelimit-tokens-reset') ||
    null
  const tier = headers?.get('anthropic-organization-id') ? 'Anthropic API' : null
  const requestsRemaining =
    reqRemRaw != null && reqRemRaw !== '' && Number.isFinite(Number(reqRemRaw))
      ? Number(reqRemRaw)
      : null
  const tokensRemaining =
    tokRemRaw != null && tokRemRaw !== '' && Number.isFinite(Number(tokRemRaw))
      ? Number(tokRemRaw)
      : null
  const reported = requestsRemaining !== null || tokensRemaining !== null || Boolean(resetAt)

  return {
    models,
    usageLimits: {
      reported,
      subscriptionType: null,
      rateLimitTier: tier,
      requestsRemaining,
      tokensRemaining,
      resetAt,
      note: reported
        ? 'Limites informados pelos cabeçalhos oficiais da Anthropic API.'
        : 'Anthropic API conectada (limites detalhados são informados nos cabeçalhos durante execuções).',
    },
  }
}

const DEFAULT_API_REASONING_EFFORTS: AgentReasoningEffort[] = ['low', 'medium', 'high', 'max'].map(
  (id) => ({ id, label: formatEffortLabel(id) }),
)

function formatSubscriptionLabel(subscriptionType: string | null, planTier: string | null): string | null {
  const raw = (subscriptionType || planTier || '').trim()
  if (!raw) return null
  if (/^pro$/i.test(raw)) return 'Claude Pro'
  if (/^max$/i.test(raw)) return 'Claude Max'
  if (/^team$/i.test(raw)) return 'Claude Team'
  if (/^enterprise$/i.test(raw)) return 'Claude Enterprise'
  if (/^free$/i.test(raw)) return 'Claude Free'
  return raw
}

export class ClaudeService {
  private status: ClaudeProviderStatus = createEmptyClaudeStatus('auto')
  private lastHelpFlags: ClaudeCliHelpFlags | null = null
  private lastHelpProbeOk = false
  private cachedApiModels: AgentModelInfo[] = []
  private observedModelResolutions: Record<string, ClaudeObservedModelResolution> = {}
  private loginProcess: ChildProcess | null = null
  private loginPollTimer: ReturnType<typeof setInterval> | null = null
  private loginTimeout: ReturnType<typeof setTimeout> | null = null
  private readonly getWindow: () => BrowserWindow | null
  private readonly secretStore: ClaudeSecretStore
  private readonly deps: ClaudeServiceDeps

  constructor(deps: ClaudeServiceDeps = {}) {
    this.deps = deps
    this.getWindow = deps.getWindow ?? (() => null)
    this.secretStore = deps.secretStore ?? defaultClaudeSecretStore
    this.status = createEmptyClaudeStatus(this.readConfiguredMode())
  }

  getStatus(): ClaudeProviderStatus {
    return this.status
  }

  getVersion(): string | null {
    return this.status.cliVersion ?? (this.status.activeModality === 'anthropic_api' ? 'anthropic-api' : null)
  }

  /**
   * Fingerprint sanitizado (sem jamais gravar e-mail pessoal ou segredos em texto plano no cache).
   */
  getAuthFingerprint(): string {
    const mode = this.readConfiguredMode()
    const secret = this.secretStore.getPublicSummary()
    const accountHash = this.status.cliAuth.email
      ? crypto.createHash('sha256').update(this.status.cliAuth.email.toLowerCase()).digest('hex').slice(0, 10)
      : 'anon'
    return [
      mode,
      this.status.activeModality,
      this.status.authState,
      this.status.cliAuth.loggedIn
        ? `cli:${this.status.cliAuth.authMethod ?? 'ok'}:${this.status.cliAuth.subscriptionType ?? 'std'}:${accountHash}`
        : 'cli:none',
      `api:${secret.fingerprint}`,
    ].join('|')
  }

  getCachedHelpFlags(): ClaudeCliHelpFlags | null {
    return this.lastHelpFlags
  }

  wasLastHelpProbeOk(): boolean {
    return this.lastHelpProbeOk
  }

  getCachedApiModels(): AgentModelInfo[] {
    return this.cachedApiModels
  }

  getObservedModelResolutions(): Record<string, ClaudeObservedModelResolution> {
    return { ...this.observedModelResolutions }
  }

  /**
   * Registra uma resolução oficial alias -> modelo canônico observada durante uma execução
   * explicitamente autorizada pelo usuário (ex.: `opus` -> `claude-opus-5-5`).
   * Nunca dispara inferência por conta própria nem inventa limites ausentes.
   */
  recordObservedModelResolution(
    requestedModel: string,
    execResult: ClaudeCliExecutionJsonResult,
  ): ClaudeObservedModelResolution | null {
    const req = requestedModel.trim().toLowerCase()
    const canonical = execResult.canonicalModel?.trim() || ''
    if (!req || !canonical) return null
    const entry: ClaudeObservedModelResolution = {
      requestedModel: req,
      canonicalModel: canonical,
      provider: execResult.provider,
      contextWindow: execResult.contextWindow,
      maxOutputTokens: execResult.maxOutputTokens,
      observedAt: new Date().toISOString(),
    }
    this.observedModelResolutions[req] = entry
    this.status = {
      ...this.status,
      observedModelResolutions: { ...this.observedModelResolutions },
    }
    return entry
  }

  /**
   * Somente leitura: verifica instalação do Claude Code CLI, flags MCP/esforço,
   * estado de autenticação oficial (CLI e/ou API Key salva via safeStorage) e
   * capacidades multimodais reais.
   *
   * - Nunca dispara inferência (`claude -p` ou `/v1/messages`).
   * - Nunca extrai, armazena ou reutiliza tokens OAuth.
   * - Nunca realiza fallback silencioso para API paga quando o CLI está instalado e falha/desloga.
   * - Nunca deixa o estado preso em `initializing` mesmo diante de erro inesperado.
   */
  async healthCheck(opts: { probeApiModels?: boolean } = {}): Promise<ClaudeProviderStatus> {
    const configuredMode = this.readConfiguredMode()
    const env = this.readCurrentEnv()

    try {
      const binaryPath = this.locateBinary()
      const envApiKeyRisk = this.deps.hasEnvAnthropicApiKey
        ? this.deps.hasEnvAnthropicApiKey()
        : hasAnthropicApiKeyInEnv(env)
      const diagnostics: ClaudeProbeDiagnostic[] = []

      diagnostics.push({
        step: 'binary',
        ok: Boolean(binaryPath),
        code: binaryPath ? 0 : null,
        timedOut: false,
        durationMs: 0,
        summary: binaryPath
          ? 'Executável Claude Code CLI localizado.'
          : 'Executável Claude Code CLI não encontrado nos diretórios padrão ou PATH.',
      })

      let cliVersion: string | null = null
      let helpFlags: ClaudeCliHelpFlags = {
        addDir: false,
        mcpConfig: false,
        strictMcpConfig: false,
        allowedTools: false,
        disallowedTools: false,
        streamJson: false,
        jsonSchema: false,
        bareMode: false,
        maxBudgetUsd: false,
        effortLevels: [],
        modelAliases: [],
      }
      let cliAuth: ClaudeCliAuthDetails = {
        loggedIn: false,
        authMethod: null,
        apiProvider: null,
        email: null,
        subscriptionType: null,
        planTier: null,
        storedClaudeAiLogin: false,
        loginExpiresAt: null,
        envApiKeyOverrideRisk: envApiKeyRisk,
        parseStatus: 'empty',
      }
      let configuredServers: ClaudeMcpServerEntry[] = []
      let mcpProbeOk = false
      let mcpProbeWarning: string | null = null
      let cliProbeFatalError: string | null = null
      this.lastHelpProbeOk = false

      if (binaryPath) {
        const probeCwd = resolveSafeProbeCwd(env)
        const [verRes, helpRes, authRes, mcpRes] = await Promise.all([
          this.execCli(binaryPath, ['--version'], CLI_PROBE_TIMEOUT_MS, {
            stripAnthropicApiKey: true,
            cwd: probeCwd,
          }),
          this.execCli(binaryPath, ['--help'], CLI_PROBE_TIMEOUT_MS, {
            stripAnthropicApiKey: true,
            cwd: probeCwd,
          }),
          this.execCli(binaryPath, ['auth', 'status'], CLI_PROBE_TIMEOUT_MS, {
            stripAnthropicApiKey: true,
            cwd: probeCwd,
          }),
          this.execCli(binaryPath, ['mcp', 'list'], CLI_MCP_PROBE_TIMEOUT_MS, {
            stripAnthropicApiKey: true,
            cwd: probeCwd,
          }),
        ])

        // 1. Versão CLI
        cliVersion = parseClaudeVersionOutput(`${verRes.stdout}\n${verRes.stderr}`)
        const verOk = Boolean(cliVersion) && !verRes.timedOut && (verRes.code === 0 || verRes.code === null)
        diagnostics.push({
          step: 'version',
          ok: verOk,
          code: verRes.code,
          timedOut: Boolean(verRes.timedOut),
          durationMs: verRes.elapsedMs ?? null,
          summary: verOk
            ? `Versão detectada: ${cliVersion}.`
            : verRes.timedOut
              ? `Tempo limite excedido ao consultar versão do CLI (${Math.round(CLI_PROBE_TIMEOUT_MS / 1000)}s).`
              : sanitizeClaudeDiagnosticText(
                  verRes.errorMessage || verRes.stderr || `Falha ao obter versão (código ${String(verRes.code)}).`,
                ),
        })

        // 2. Flags e capacidades (`--help`) — falha parcial NÃO invalida provedor
        const helpText = `${helpRes.stdout}\n${helpRes.stderr}`
        const helpOk = !helpRes.timedOut && helpRes.code === 0 && helpText.trim().length > 0
        this.lastHelpProbeOk = helpOk
        helpFlags = helpOk ? parseClaudeCliCapabilities(helpText) : helpFlags
        this.lastHelpFlags = helpOk ? helpFlags : null
        diagnostics.push({
          step: 'help',
          ok: helpOk,
          code: helpRes.code,
          timedOut: Boolean(helpRes.timedOut),
          durationMs: helpRes.elapsedMs ?? null,
          summary: helpOk
            ? `Flags detectadas (${helpFlags.effortLevels.length} níveis de esforço, ${helpFlags.modelAliases.length} aliases no help).`
            : helpRes.timedOut
              ? 'Tempo limite excedido ao ler `claude --help` (verificação de autenticação preservada).'
              : 'Não foi possível ler `claude --help` (capacidades parciais).',
        })

        // 3. Autenticação (`claude auth status`)
        cliAuth = parseClaudeAuthStatusOutput(authRes.stdout, authRes.stderr, envApiKeyRisk, authRes.code)
        const authCommandFailed =
          Boolean(authRes.timedOut) ||
          (authRes.code !== 0 && cliAuth.parseStatus !== 'json' && cliAuth.parseStatus !== 'text_fallback') ||
          cliAuth.parseStatus === 'invalid_json' ||
          cliAuth.parseStatus === 'process_error' ||
          (cliAuth.parseStatus === 'empty' && authRes.code !== 0)

        if (authRes.timedOut) {
          cliProbeFatalError = `Tempo limite excedido ao executar \`claude auth status\` (${Math.round(CLI_PROBE_TIMEOUT_MS / 1000)}s). Verifique se o executável responde normalmente.`
        } else if (cliAuth.parseStatus === 'invalid_json') {
          cliProbeFatalError =
            'Resposta inválida de `claude auth status` (não foi possível interpretar o JSON retornado pelo CLI).'
        } else if (authCommandFailed) {
          const detail = sanitizeClaudeDiagnosticText(
            authRes.errorMessage || authRes.stderr || authRes.stdout || `código ${String(authRes.code)}`,
            180,
          )
          cliProbeFatalError = `Falha ao verificar autenticação no Claude Code CLI (${detail}).`
        } else if (verRes.timedOut && !cliAuth.loggedIn) {
          cliProbeFatalError = `Tempo limite excedido ao executar o Claude Code CLI (${Math.round(CLI_PROBE_TIMEOUT_MS / 1000)}s).`
        }

        diagnostics.push({
          step: 'auth_status',
          ok: !authCommandFailed,
          code: authRes.code,
          timedOut: Boolean(authRes.timedOut),
          durationMs: authRes.elapsedMs ?? null,
          summary: authCommandFailed
            ? cliProbeFatalError || 'Falha na consulta de autenticação CLI.'
            : cliAuth.loggedIn
              ? `Autenticação CLI válida (${cliAuth.authMethod ?? 'cli'}${cliAuth.subscriptionType ? ` · ${cliAuth.subscriptionType}` : ''}${cliAuth.apiProvider ? ` · ${cliAuth.apiProvider}` : ''}).`
              : 'CLI operacional, porém sem sessão autenticada.',
        })

        // 4. Servidores MCP (`claude mcp list`) — falha parcial/timeout NUNCA invalida o provedor
        if (!mcpRes.timedOut && mcpRes.code === 0) {
          configuredServers = parseClaudeMcpListOutput(mcpRes.stdout)
          mcpProbeOk = true
          mcpProbeWarning = null
        } else {
          configuredServers = []
          mcpProbeOk = false
          mcpProbeWarning = mcpRes.timedOut
            ? 'Tempo limite excedido ao consultar `claude mcp list` (provedor e autenticação preservados).'
            : `Não foi possível listar servidores MCP (código ${String(mcpRes.code)}; provedor preservado).`
        }
        diagnostics.push({
          step: 'mcp_list',
          ok: mcpProbeOk,
          code: mcpRes.code,
          timedOut: Boolean(mcpRes.timedOut),
          durationMs: mcpRes.elapsedMs ?? null,
          summary: mcpProbeOk
            ? `${configuredServers.length} servidor(es) MCP detectado(s).`
            : mcpProbeWarning || 'Falha parcial ao listar servidores MCP.',
        })
      }

      const secretSummary = this.secretStore.getPublicSummary()
      const externalProviders = detectExternalClaudeProviders(env, cliAuth.apiProvider)
      let apiValidated = false
      let apiUsageLimits: ClaudeUsageLimits | null = null
      let apiError: string | null = null

      // Política estrita contra fallback silencioso para API paga:
      // - `claude_cli`: nunca consulta nem ativa `anthropic_api`.
      // - `auto`: se o CLI está instalado e NÃO autenticado (ou falhou na sondagem), BLOQUEIA fallback
      //   silencioso para `anthropic_api` mesmo que exista API Key salva. A API só é usada em `auto`
      //   quando NÃO existe CLI instalado e o usuário salvou explicitamente sua API Key.
      // - `anthropic_api`: escolha explícita do usuário pela API oficial.
      const paidApiFallbackBlocked =
        configuredMode === 'auto' &&
        Boolean(binaryPath) &&
        !cliAuth.loggedIn &&
        (secretSummary.configured || envApiKeyRisk)

      const shouldProbeApi =
        secretSummary.configured &&
        opts.probeApiModels !== false &&
        (configuredMode === 'anthropic_api' || (configuredMode === 'auto' && !binaryPath))

      if (shouldProbeApi) {
        const apiRes = await this.fetchApiModels()
        apiValidated = apiRes.ok
        apiUsageLimits = apiRes.usageLimits
        apiError = apiRes.error
        if (apiRes.ok) {
          this.cachedApiModels = apiRes.models
        }
        diagnostics.push({
          step: 'api_models',
          ok: apiRes.ok,
          code: apiRes.httpStatus ?? null,
          timedOut: Boolean(apiRes.error && /abort|timeout|tempo limite/i.test(apiRes.error)),
          durationMs: null,
          summary: apiRes.ok
            ? `${apiRes.models.length} modelo(s) carregado(s) via GET /v1/models.`
            : sanitizeClaudeDiagnosticText(apiRes.error || 'Falha ao consultar API da Anthropic.'),
        })
      }

      // Resolve modalidade ativa sem jamais fazer fallback silencioso para API paga nem trocar de provedor
      let activeModality: ClaudeActiveModality = 'none'
      if (configuredMode === 'claude_cli') {
        if (binaryPath && cliAuth.loggedIn && !cliProbeFatalError) {
          activeModality = 'claude_cli'
        }
      } else if (configuredMode === 'anthropic_api') {
        if (secretSummary.configured && (apiValidated || opts.probeApiModels === false)) {
          activeModality = 'anthropic_api'
        }
      } else {
        // auto
        if (binaryPath && cliAuth.loggedIn && !cliProbeFatalError) {
          activeModality = 'claude_cli'
        } else if (!binaryPath && secretSummary.configured && (apiValidated || opts.probeApiModels === false)) {
          activeModality = 'anthropic_api'
        }
      }

      const connected = activeModality !== 'none'
      const authenticated = connected
      let authState: ClaudeProviderStatus['authState'] = 'not_authenticated'
      let message = ''
      let diagnosticError: string | null = null

      const planLabel = formatSubscriptionLabel(cliAuth.subscriptionType, cliAuth.planTier)

      if (connected) {
        authState = 'connected'
        if (activeModality === 'claude_cli') {
          const details = [
            planLabel,
            cliAuth.authMethod,
            cliAuth.apiProvider,
          ].filter(Boolean)
          message = `Claude Code CLI conectado${details.length > 0 ? ` · ${details.join(' · ')}` : ''}.`
        } else {
          message = `Anthropic API oficial conectada (${secretSummary.maskedHint ?? 'API Key salva'}).`
        }
      } else if (configuredMode === 'anthropic_api') {
        if (!secretSummary.configured) {
          authState = 'not_authenticated'
          message = 'Configure sua Anthropic API Key oficial nas Configurações do Atlas.'
        } else if (apiError) {
          authState = 'error'
          diagnosticError = sanitizeClaudeDiagnosticText(apiError)
          message = diagnosticError
        } else {
          authState = 'not_authenticated'
          message = 'API Key da Anthropic não validada.'
        }
      } else if (cliProbeFatalError) {
        authState = 'error'
        diagnosticError = sanitizeClaudeDiagnosticText(cliProbeFatalError)
        message = paidApiFallbackBlocked
          ? `${diagnosticError} Fallback silencioso para Anthropic API paga foi bloqueado.`
          : diagnosticError
      } else if (!binaryPath && !secretSummary.configured) {
        authState = 'not_found'
        message =
          'Claude Code CLI não encontrado e nenhuma Anthropic API Key configurada. Instale o Claude Code ou informe sua API Key oficial.'
      } else if (apiError && !binaryPath) {
        authState = 'error'
        diagnosticError = sanitizeClaudeDiagnosticText(apiError)
        message = diagnosticError
      } else {
        authState = 'not_authenticated'
        if (paidApiFallbackBlocked) {
          message =
            'Claude Code CLI encontrado, mas sem login ativo. O fallback silencioso para a Anthropic API paga foi bloqueado; faça login no CLI ou selecione explicitamente a modalidade "Anthropic API Key oficial".'
        } else if (binaryPath) {
          message =
            'Claude Code CLI encontrado, mas ainda sem login. Clique em "Entrar via Claude Code" ou selecione explicitamente "Anthropic API Key oficial".'
        } else {
          message = 'Autenticação do Claude pendente.'
        }
      }

      const bundlePath = (this.deps.resolveAtlasMcpBundlePath ?? defaultResolveAtlasMcpBundlePath)()
      const capabilities = resolveAgentCapabilities({
        provider: 'claude',
        modalities: null,
        cli: { addDir: helpFlags.addDir, imageFlag: false },
        claudeModality: activeModality === 'none' && binaryPath ? 'claude_cli' : activeModality,
      })

      // Nunca inventa níveis de esforço: usa apenas níveis efetivamente reportados pelo `--help` ou API oficial validada
      const reasoningEfforts: AgentReasoningEffort[] =
        activeModality === 'anthropic_api'
          ? DEFAULT_API_REASONING_EFFORTS
          : helpFlags.effortLevels.length > 0
            ? helpFlags.effortLevels
            : []

      const usageLimits: ClaudeUsageLimits =
        apiUsageLimits ??
        (cliAuth.loggedIn
          ? {
              reported: Boolean(cliAuth.subscriptionType || cliAuth.planTier),
              subscriptionType: cliAuth.subscriptionType ?? cliAuth.planTier,
              rateLimitTier: cliAuth.planTier,
              requestsRemaining: null,
              tokensRemaining: null,
              resetAt: cliAuth.loginExpiresAt,
              note:
                planLabel
                  ? `Assinatura informada pelo Claude Code CLI: ${planLabel}${cliAuth.apiProvider ? ` (${cliAuth.apiProvider})` : ''}. O CLI não expõe saldo numérico restante via \`auth status\`.`
                  : 'O Claude Code CLI não expõe cotas numéricas restantes via `auth status`.',
            }
          : {
              reported: false,
              subscriptionType: null,
              rateLimitTier: null,
              requestsRemaining: null,
              tokensRemaining: null,
              resetAt: null,
              note: 'Limites de uso não informados antes da autenticação.',
            })

      const modalityCategory: ClaudeModalityCategory =
        activeModality === 'anthropic_api'
          ? 'embedded_api_or_sdk'
          : activeModality === 'claude_cli'
            ? externalProviders.detectedProvider
              ? 'external_cloud_provider'
              : 'local_user_cli'
            : 'none'

      const authorization: ClaudeAuthorizationState = {
        authenticationValid: authenticated,
        // Verificação local/rotineira NUNCA autoriza nem dispara inferências automaticamente
        atlasExecutionAuthorized: false,
        requiresExplicitUserAuthorization: true,
        modalityCategory,
        paidApiFallbackBlocked,
        summary:
          activeModality === 'claude_cli'
            ? externalProviders.detectedProvider
              ? `Autenticação local válida via provedor externo (${externalProviders.detectedProvider}). Execuções de inferência pelo Atlas exigem ação e autorização explícita do usuário.`
              : `Autenticação local válida no Claude Code CLI (${planLabel ?? 'conta pessoal'} · ${cliAuth.authMethod ?? 'cli'}). Uso restrito ao CLI local do usuário; execuções pelo Atlas exigem autorização explícita (nenhum token OAuth é extraído ou reutilizado).`
            : activeModality === 'anthropic_api'
              ? 'API Key oficial da Anthropic validada (somente leitura em /v1/models). Execuções pagas de inferência exigem ação e autorização explícita de orçamento.'
              : paidApiFallbackBlocked
                ? 'Fallback silencioso para Anthropic API paga bloqueado. Autentique o Claude Code CLI ou selecione a modalidade API explicitamente.'
                : 'Sem autenticação ativa para o Claude. Nenhuma execução externa foi iniciada.',
      }

      this.status = {
        connected,
        authenticated,
        authState,
        activeModality,
        configuredMode,
        cliInstalled: Boolean(binaryPath),
        cliPath: binaryPath,
        cliVersion,
        cliAuth,
        apiConfigured: secretSummary.configured,
        apiValidated,
        apiKeyStorageMode: secretSummary.mode,
        apiKeyMaskedHint: secretSummary.maskedHint,
        agentSdk: { ...CLAUDE_AGENT_SDK_COMPLIANCE },
        complianceMatrix: {
          localUserCli: { ...CLAUDE_MODALITY_COMPLIANCE_MATRIX.localUserCli },
          embeddedApiOrSdk: { ...CLAUDE_MODALITY_COMPLIANCE_MATRIX.embeddedApiOrSdk },
          externalCloudProviders: {
            ...CLAUDE_MODALITY_COMPLIANCE_MATRIX.externalCloudProviders,
            supported: [...CLAUDE_MODALITY_COMPLIANCE_MATRIX.externalCloudProviders.supported],
          },
        },
        externalProviders,
        authorization,
        capabilities,
        mcp: {
          supportsMcpConfig: helpFlags.mcpConfig,
          supportsStrictMcpConfig: helpFlags.strictMcpConfig,
          supportsAllowedTools: helpFlags.allowedTools,
          supportsDisallowedTools: helpFlags.disallowedTools,
          supportsStreamJson: helpFlags.streamJson,
          supportsJsonSchema: helpFlags.jsonSchema,
          supportsBareMode: helpFlags.bareMode,
          supportsMaxBudgetUsd: helpFlags.maxBudgetUsd,
          supportsAddDir: helpFlags.addDir,
          atlasMcpBundleReady: Boolean(bundlePath),
          atlasMcpBundlePath: bundlePath,
          configuredServers,
          mcpProbeOk,
          mcpProbeWarning,
        },
        reasoningEfforts,
        usageLimits,
        diagnostics,
        diagnosticError,
        observedModelResolutions: { ...this.observedModelResolutions },
        message,
        lastCheckedAt: new Date().toISOString(),
      }

      logger.info('claude.health_check.done', {
        authState: this.status.authState,
        activeModality: this.status.activeModality,
        configuredMode: this.status.configuredMode,
        cliInstalled: this.status.cliInstalled,
        cliVersion: this.status.cliVersion,
        authMethod: this.status.cliAuth.authMethod,
        apiProvider: this.status.cliAuth.apiProvider,
        subscriptionType: this.status.cliAuth.subscriptionType,
        planTier: this.status.cliAuth.planTier,
        mcpServersCount: this.status.mcp.configuredServers.length,
        mcpProbeOk: this.status.mcp.mcpProbeOk,
        paidApiFallbackBlocked,
        ...(diagnosticError ? { diagnosticError } : {}),
      })

      this.emitStatus()
      return this.status
    } catch (err) {
      const safeErr = sanitizeClaudeDiagnosticText(
        err instanceof Error ? err.message : String(err),
        240,
      )
      logger.error('claude.health_check.unexpected_error', { error: safeErr })
      const base = createEmptyClaudeStatus(configuredMode)
      this.status = {
        ...base,
        authState: 'error',
        diagnosticError: safeErr || 'Erro interno inesperado ao verificar o provedor Claude.',
        message: `Erro ao verificar o provedor Claude: ${safeErr || 'falha interna inesperada.'}`,
        authorization: {
          ...base.authorization,
          summary: 'Verificação interrompida por erro interno. Nenhuma inferência foi iniciada.',
        },
        lastCheckedAt: new Date().toISOString(),
      }
      this.emitStatus()
      return this.status
    }
  }

  /**
   * Consulta gratuita e somente leitura (`GET /v1/models`) na API oficial da Anthropic.
   * Nunca realiza chamadas de inferência pagas (`/v1/messages`).
   */
  async fetchApiModels(): Promise<ClaudeApiModelsResult> {
    const { apiKey } = this.secretStore.readApiKeyForMainProcess()
    if (!apiKey) {
      return {
        ok: false,
        models: [],
        usageLimits: {
          reported: false,
          subscriptionType: null,
          rateLimitTier: null,
          requestsRemaining: null,
          tokensRemaining: null,
          resetAt: null,
          note: 'Nenhuma Anthropic API Key configurada.',
        },
        error: 'Nenhuma Anthropic API Key configurada.',
      }
    }

    // Em Vitest sem fetchImpl injetado, nunca realiza chamada externa real
    if (process.env.VITEST === 'true' && !this.deps.fetchImpl) {
      return {
        ok: false,
        models: [],
        usageLimits: {
          reported: false,
          subscriptionType: null,
          rateLimitTier: null,
          requestsRemaining: null,
          tokensRemaining: null,
          resetAt: null,
          note: 'Consulta externa desativada em ambiente de teste sem mock injetado.',
        },
        error: 'Consulta externa bloqueada no ambiente de teste isolado.',
      }
    }

    const fetchFn = this.deps.fetchImpl ?? globalThis.fetch
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12_000)
    try {
      const response = await fetchFn(ANTHROPIC_MODELS_URL, {
        method: 'GET',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_API_VERSION,
        },
        signal: controller.signal,
      })

      if (response.status === 401 || response.status === 403) {
        return {
          ok: false,
          models: [],
          usageLimits: {
            reported: false,
            subscriptionType: null,
            rateLimitTier: null,
            requestsRemaining: null,
            tokensRemaining: null,
            resetAt: null,
            note: 'Chave da API Anthropic recusada (401/403).',
          },
          error: 'Anthropic API Key inválida ou sem permissão (HTTP 401/403).',
          httpStatus: response.status,
        }
      }

      if (!response.ok) {
        return {
          ok: false,
          models: [],
          usageLimits: {
            reported: false,
            subscriptionType: null,
            rateLimitTier: null,
            requestsRemaining: null,
            tokensRemaining: null,
            resetAt: null,
            note: `Falha HTTP ${response.status} ao consultar catálogo Anthropic.`,
          },
          error: `Não foi possível consultar a API oficial da Anthropic (HTTP ${response.status}).`,
          httpStatus: response.status,
        }
      }

      let json: unknown
      try {
        json = await response.json()
      } catch {
        return {
          ok: false,
          models: [],
          usageLimits: {
            reported: false,
            subscriptionType: null,
            rateLimitTier: null,
            requestsRemaining: null,
            tokensRemaining: null,
            resetAt: null,
            note: 'Resposta JSON inválida da Anthropic API.',
          },
          error: 'A API da Anthropic retornou um corpo JSON inválido ao listar modelos.',
          httpStatus: response.status,
        }
      }

      const parsed = parseAnthropicApiModelsResponse(json, response.headers)
      return {
        ok: true,
        models: parsed.models,
        usageLimits: parsed.usageLimits,
        error: null,
        httpStatus: response.status,
      }
    } catch (err) {
      const safeMsg = sanitizeClaudeDiagnosticText(
        err instanceof Error ? err.message : 'Erro de rede',
        200,
      )
      logger.warn('claude.api.models_probe_failed', { error: safeMsg })
      return {
        ok: false,
        models: [],
        usageLimits: {
          reported: false,
          subscriptionType: null,
          rateLimitTier: null,
          requestsRemaining: null,
          tokensRemaining: null,
          resetAt: null,
          note: 'Falha de rede ao consultar modelos na Anthropic API.',
        },
        error: `Falha de comunicação com a API da Anthropic: ${safeMsg}`,
      }
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  /**
   * Inicia o fluxo OFICIAL de login do Claude Code CLI (`claude auth login`).
   * Nunca extrai cookies/tokens do navegador nem contorna limites da assinatura.
   */
  async loginStart(): Promise<ClaudeLoginStartResult> {
    const binaryPath = this.locateBinary()
    if (!binaryPath) {
      return {
        started: false,
        message: 'Claude Code CLI não encontrado. Instale o Claude Code oficialmente ou configure uma Anthropic API Key.',
      }
    }

    const current = await this.healthCheck({ probeApiModels: false })
    if (current.cliAuth.loggedIn) {
      return {
        started: false,
        alreadyAuthenticated: true,
        message: 'Claude Code CLI já está autenticado nesta máquina.',
      }
    }

    this.loginCancel()
    this.status = {
      ...this.status,
      authState: 'authenticating',
      diagnosticError: null,
      message: 'Aguardando conclusão do login oficial no navegador pelo Claude Code...',
      lastCheckedAt: new Date().toISOString(),
    }
    this.emitStatus()

    let capturedUrl: string | null = null
    let child: ChildProcess
    try {
      if (this.deps.spawnLogin) {
        child = this.deps.spawnLogin(binaryPath)
      } else {
        const normalized = normalizeSilentCommand(binaryPath, ['auth', 'login'])
        const env = this.readCurrentEnv()
        child = spawn(normalized.command, normalized.args, {
          cwd: resolveSafeProbeCwd(env),
          env: buildCleanClaudeCliEnv(env, { stripAnthropicApiKey: true, binaryPath }),
          windowsHide: true,
          shell: false,
          stdio: ['ignore', 'pipe', 'pipe'],
        })
      }
    } catch (err) {
      const safeErr = sanitizeClaudeDiagnosticText(err instanceof Error ? err.message : String(err))
      this.status = {
        ...this.status,
        authState: 'error',
        diagnosticError: safeErr,
        message: `Não foi possível iniciar \`claude auth login\`: ${safeErr}`,
        lastCheckedAt: new Date().toISOString(),
      }
      this.emitStatus()
      return {
        started: false,
        message: this.status.message,
      }
    }

    this.loginProcess = child

    const scanUrl = (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8')
      const urlMatch = text.match(/https:\/\/(?:claude\.ai|console\.anthropic\.com)[^\s"'<>]+/i)
      if (urlMatch && !capturedUrl) {
        capturedUrl = urlMatch[0]!
      }
    }
    child.stdout?.on('data', scanUrl)
    child.stderr?.on('data', scanUrl)
    child.on('error', (err) => {
      if (this.loginProcess === child) {
        this.clearLoginTimers()
        this.loginProcess = null
        const safeErr = sanitizeClaudeDiagnosticText(err.message)
        this.status = {
          ...this.status,
          authState: 'error',
          diagnosticError: safeErr,
          message: `Erro ao executar \`claude auth login\`: ${safeErr}`,
          lastCheckedAt: new Date().toISOString(),
        }
        this.emitStatus()
      }
    })
    child.once('exit', () => {
      if (this.loginProcess === child) {
        this.clearLoginTimers()
        this.loginProcess = null
        void this.healthCheck({ probeApiModels: false })
      }
    })

    // Aguarda breve instante por eventual URL oficial impressa no stdout
    await new Promise((resolve) => setTimeout(resolve, 250))

    this.loginPollTimer = setInterval(() => {
      void (async () => {
        const res = await this.execCli(binaryPath, ['auth', 'status'], 6_000, {
          stripAnthropicApiKey: true,
        })
        const parsed = parseClaudeAuthStatusOutput(res.stdout, res.stderr, false, res.code)
        if (parsed.loggedIn) {
          this.loginCancel()
          await this.healthCheck({ probeApiModels: false })
        }
      })()
    }, 2_500)
    this.loginPollTimer.unref?.()

    this.loginTimeout = setTimeout(() => {
      this.loginCancel()
      void this.healthCheck({ probeApiModels: false })
    }, 3 * 60_000)
    this.loginTimeout.unref?.()

    return {
      started: true,
      authUrl: capturedUrl,
      message: 'Fluxo oficial de autenticação do Claude Code iniciado. Conclua o login no navegador.',
    }
  }

  loginCancel(): void {
    this.clearLoginTimers()
    if (this.loginProcess) {
      try {
        this.loginProcess.kill()
      } catch {
        /* ignore */
      }
      this.loginProcess = null
    }
    if (this.status.authState === 'authenticating') {
      this.status = {
        ...this.status,
        authState: this.status.connected ? 'connected' : 'not_authenticated',
        message: this.status.connected ? this.status.message : 'Login cancelado.',
        lastCheckedAt: new Date().toISOString(),
      }
      this.emitStatus()
    }
  }

  async logout(): Promise<ClaudeProviderStatus> {
    this.loginCancel()
    const binaryPath = this.locateBinary()
    if (binaryPath) {
      await this.execCli(binaryPath, ['auth', 'logout'], 10_000, { stripAnthropicApiKey: true })
    }
    return this.healthCheck({ probeApiModels: false })
  }

  async saveApiKey(rawKey: string): Promise<ClaudeProviderStatus> {
    this.secretStore.saveApiKey(rawKey)
    this.cachedApiModels = []
    return this.healthCheck({ probeApiModels: true })
  }

  async clearApiKey(): Promise<ClaudeProviderStatus> {
    this.secretStore.clearApiKey()
    this.cachedApiModels = []
    return this.healthCheck({ probeApiModels: false })
  }

  async setIntegrationMode(mode: ClaudeIntegrationMode): Promise<ClaudeProviderStatus> {
    const normalized = normalizeClaudeIntegrationMode(mode)
    settingsRepository.update({ claudeIntegrationMode: normalized })
    return this.healthCheck({ probeApiModels: normalized === 'anthropic_api' })
  }

  getCliAliasModels(): AgentModelInfo[] {
    return buildClaudeCliAliasCatalog(
      this.lastHelpFlags?.modelAliases ?? [],
      this.observedModelResolutions,
    )
  }

  /**
   * Executa um prompt explicitamente autorizado pelo usuário (ex.: botão "Editar com IA" no Editor).
   *
   * Regras de conformidade:
   * - Exige `explicitUserAuthorization: true` — nunca usado em probes rotineiros.
   * - Respeita estritamente `configuredMode` (`claude_cli`, `anthropic_api`, `auto`).
   * - Em modo `auto` ou `claude_cli`, NUNCA realiza fallback silencioso para API paga quando o CLI
   *   está instalado mas desautenticado ou retorna erro.
   * - No CLI, remove `ANTHROPIC_API_KEY` do ambiente para não sobrescrever a assinatura Claude Pro/Max.
   * - Registra resolução oficial alias -> modelo canônico observada e classifica `total_cost_usd`
   *   sem apresentá-lo como cobrança financeira direta em assinatura.
   */
  async runAuthorizedPrompt(
    request: ClaudeAuthorizedPromptRequest,
  ): Promise<ClaudeAuthorizedPromptResult> {
    if (request.explicitUserAuthorization !== true) {
      throw new Error('Execução do Claude bloqueada sem autorização explícita do usuário.')
    }
    const promptText = String(request.prompt ?? '').trim()
    if (!promptText) {
      throw new Error('Prompt vazio para o Claude.')
    }

    const currentStatus =
      this.status.authState === 'initializing'
        ? await this.healthCheck({ probeApiModels: false })
        : this.status

    if (!currentStatus.connected || currentStatus.activeModality === 'none') {
      throw new Error(
        currentStatus.diagnosticError ||
          currentStatus.message ||
          'Claude não está conectado ou autenticado. Verifique em Configurações.',
      )
    }

    const settingsModel = (() => {
      try {
        return String(settingsRepository.get().defaultClaudeModel || '').trim() || null
      } catch {
        return null
      }
    })()
    const requestedModel = (request.model?.trim() || settingsModel || 'sonnet').trim()
    const timeoutMs =
      typeof request.timeoutMs === 'number' && Number.isFinite(request.timeoutMs) && request.timeoutMs > 0
        ? request.timeoutMs
        : 0

    if (currentStatus.activeModality === 'claude_cli') {
      const binaryPath = currentStatus.cliPath || this.locateBinary()
      if (!binaryPath) {
        throw new Error('Executável do Claude Code CLI não encontrado nesta máquina.')
      }

      // Prompt via stdin (nunca em argv) para eliminar spawn ENAMETOOLONG no Windows.
      // Etapa 8B: com `onTextDelta`, usa stream-json para respostas progressivas (quando o CLI suporta).
      const wantsStream = typeof request.onTextDelta === 'function' && this.lastHelpFlags?.streamJson === true
      const args = wantsStream
        ? ['-p', '--output-format', 'stream-json', '--verbose', ...(this.lastHelpFlags?.includePartialMessages ? ['--include-partial-messages'] : [])]
        : ['-p', '--output-format', 'json']
      if (requestedModel) {
        args.push('--model', requestedModel)
      }
      const requestedEffort = request.effort?.trim() || ''
      if (requestedEffort) {
        args.push('--effort', requestedEffort)
      }
      if (request.jsonSchema && typeof request.jsonSchema === 'object') {
        const serializedSchema = JSON.stringify(request.jsonSchema)
        // Mantém margem segura abaixo do limite de linha de comando do Windows (32 KB)
        if (serializedSchema.length <= 16_000) {
          args.push('--json-schema', serializedSchema)
        }
      }
      if (request.addDirs && request.addDirs.length > 0) {
        const homeResolved = (() => {
          try {
            return path.resolve(os.homedir()).toLowerCase()
          } catch {
            return ''
          }
        })()
        for (const rawDir of request.addDirs) {
          const cleanDir = String(rawDir ?? '').trim()
          if (!cleanDir) continue
          const resolvedDir = path.resolve(cleanDir)
          if (homeResolved && resolvedDir.toLowerCase() === homeResolved) {
            throw new Error('Diretório raiz do usuário não pode ser exposto via --add-dir ao Claude CLI.')
          }
          if (isExistingDirectory(resolvedDir)) {
            args.push('--add-dir', resolvedDir)
          }
        }
      }
      if (request.mcpConfigPath?.trim()) {
        args.push('--mcp-config', path.resolve(request.mcpConfigPath.trim()))
        if (request.strictMcpConfig !== false) {
          args.push('--strict-mcp-config')
        }
      }
      if (request.allowedTools && request.allowedTools.length > 0) {
        args.push('--allowedTools', request.allowedTools.join(','))
      }
      if (request.disallowedTools && request.disallowedTools.length > 0) {
        args.push('--disallowedTools', request.disallowedTools.join(','))
      }
      if (request.appendSystemPrompt?.trim()) {
        args.push('--append-system-prompt', request.appendSystemPrompt.trim())
      }
      if (request.resumeSessionId?.trim()) {
        args.push('--resume', request.resumeSessionId.trim())
      }

      const executionCwd =
        request.cwd?.trim() && isExistingDirectory(path.resolve(request.cwd.trim()))
          ? path.resolve(request.cwd.trim())
          : resolveSafeProbeCwd(this.readCurrentEnv())

      let streamBuffer = ''
      let streamedAnyDelta = false
      let providerReadyReported = false
      const onStdoutChunk = wantsStream
        ? (chunk: string) => {
            if (!providerReadyReported) {
              providerReadyReported = true
              try { request.onProviderReady?.() } catch { /* melhor esforço */ }
            }
            streamBuffer += chunk
            let nl = streamBuffer.indexOf('\n')
            while (nl >= 0) {
              const line = streamBuffer.slice(0, nl)
              streamBuffer = streamBuffer.slice(nl + 1)
              const parsedLine = parseClaudeStreamJsonLine(line)
              try {
                if (parsedLine.textDelta) {
                  streamedAnyDelta = true
                  request.onTextDelta?.(parsedLine.textDelta)
                } else if (parsedLine.fullAssistantText && !streamedAnyDelta) {
                  // CLI sem deltas parciais: entrega cada mensagem completa assim que chega.
                  request.onTextDelta?.(parsedLine.fullAssistantText)
                }
              } catch { /* callback do consumidor nunca derruba o CLI */ }
              nl = streamBuffer.indexOf('\n')
            }
          }
        : undefined

      const res = await this.execCli(binaryPath, args, timeoutMs, {
        stripAnthropicApiKey: true,
        cwd: executionCwd,
        inputStdin: promptText,
        signal: request.signal,
        inactivityTimeoutMs: request.inactivityTimeoutMs,
        ...(onStdoutChunk ? { onStdoutChunk } : {}),
      })

      if (request.signal?.aborted) {
        throw new Error('Execução do Claude interrompida por pausa ou cancelamento da sessão.')
      }

      if (res.timedOut) {
        throw new Error(
          `Tempo limite excedido (${Math.round(timeoutMs / 1000)}s) aguardando resposta do Claude Code CLI.`,
        )
      }

      // stream-json: a linha `result` final equivale à saída `--output-format json`.
      const resultStdout = wantsStream
        ? (res.stdout.split(/\r?\n/).filter((l) => parseClaudeStreamJsonLine(l).isResult).pop() ?? res.stdout)
        : res.stdout
      const parsed = parseClaudeCliExecutionJson(resultStdout, wantsStream ? '' : res.stderr, {
        requestedModel,
        subscriptionType: currentStatus.cliAuth.subscriptionType,
        planTier: currentStatus.cliAuth.planTier,
        authMethod: currentStatus.cliAuth.authMethod,
      })

      if (parsed.canonicalModel && requestedModel) {
        this.recordObservedModelResolution(requestedModel, parsed)
      }

      if (!parsed.ok || (!parsed.resultText && !parsed.structuredOutput)) {
        const rawErr =
          parsed.parseError ||
          parsed.resultText ||
          res.errorMessage ||
          res.stderr ||
          `Claude Code CLI retornou código ${String(res.code)}.`
        throw new Error(sanitizeClaudeDiagnosticText(rawErr, 280))
      }

      return {
        text: parsed.resultText || JSON.stringify(parsed.structuredOutput),
        structuredOutput: parsed.structuredOutput ?? null,
        modality: 'claude_cli',
        requestedModel,
        canonicalModel: parsed.canonicalModel,
        durationMs: parsed.durationMs,
        numTurns: parsed.numTurns,
        sessionId: parsed.sessionId,
        costNote: parsed.costReporting.displayNote,
        tokenUsage: (() => {
          try { return readProviderTokenUsage('claude', JSON.parse(resultStdout).usage) } catch { return null }
        })(),
      }
    }

    // Modalidade B: Anthropic API oficial (somente quando activeModality === 'anthropic_api', sem fallback silencioso!)
    const { apiKey } = this.secretStore.readApiKeyForMainProcess()
    if (!apiKey) {
      throw new Error('Anthropic API Key não encontrada no cofre local.')
    }

    const fetchImpl = this.deps.fetchImpl ?? fetch
    const controller = new AbortController()
    const onExternalAbort = () => controller.abort()
    if (request.signal) {
      if (request.signal.aborted) {
        controller.abort()
      } else {
        request.signal.addEventListener('abort', onExternalAbort, { once: true })
      }
    }
    const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null
    const apiStream = typeof request.onTextDelta === 'function'
    try {
      const apiModel =
        requestedModel.startsWith('claude-')
          ? requestedModel
          : (this.cachedApiModels.find((m) => m.id.toLowerCase().includes(requestedModel.toLowerCase()))?.id ??
            this.cachedApiModels[0]?.id ??
            'claude-sonnet-4-5')

      const response = await fetchImpl(ANTHROPIC_MESSAGES_URL, {
        method: 'POST',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_API_VERSION,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: apiModel,
          max_tokens: 8192,
          ...(request.appendSystemPrompt?.trim() ? { system: request.appendSystemPrompt.trim() } : {}),
          messages: [{ role: 'user', content: promptText }],
          ...(apiStream ? { stream: true } : {}),
        }),
        signal: controller.signal,
      })

      if (!response.ok) {
        let bodyMsg = `HTTP ${response.status}`
        try {
          const errJson = (await response.json()) as { error?: { message?: string } }
          if (errJson?.error?.message) bodyMsg = `${bodyMsg}: ${errJson.error.message}`
        } catch {
          /* ignore */
        }
        throw new Error(`Anthropic API recusou a execução (${sanitizeClaudeDiagnosticText(bodyMsg, 200)}).`)
      }

      if (apiStream && response.body) {
        try { request.onProviderReady?.() } catch { /* melhor esforço */ }
        // Etapa 8B: SSE da Messages API — entrega cada `text_delta` imediatamente.
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        let streamedText = ''
        let streamedModel: string | null = null
        let streamedUsage: Record<string, unknown> = {}
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          let sep = buffer.indexOf('\n')
          while (sep >= 0) {
            const line = buffer.slice(0, sep).trim()
            buffer = buffer.slice(sep + 1)
            if (line.startsWith('data:')) {
              try {
                const ev = JSON.parse(line.slice(5).trim()) as {
                  type?: string
                  delta?: { type?: string; text?: string }
                  message?: { model?: string; usage?: Record<string, unknown> }
                  usage?: Record<string, unknown>
                  error?: { message?: string }
                }
                if (ev.type === 'message_start' && ev.message?.model) streamedModel = ev.message.model
                if (ev.type === 'message_start' && ev.message?.usage) streamedUsage = { ...streamedUsage, ...ev.message.usage }
                if (ev.type === 'message_delta' && ev.usage) streamedUsage = { ...streamedUsage, ...ev.usage }
                if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
                  streamedText += ev.delta.text
                  try { request.onTextDelta?.(ev.delta.text) } catch { /* consumidor */ }
                }
                if (ev.type === 'error') {
                  throw new Error(`Anthropic API interrompeu o streaming (${sanitizeClaudeDiagnosticText(ev.error?.message ?? 'erro', 200)}).`)
                }
              } catch (parseErr) {
                if (parseErr instanceof Error && parseErr.message.startsWith('Anthropic API')) throw parseErr
              }
            }
            sep = buffer.indexOf('\n')
          }
        }
        const finalText = streamedText.trim()
        if (!finalText) throw new Error('Anthropic API retornou resposta sem conteúdo textual.')
        return {
          text: finalText,
          modality: 'anthropic_api',
          requestedModel: apiModel,
          canonicalModel: streamedModel?.trim() || apiModel,
          tokenUsage: readProviderTokenUsage('claude', streamedUsage),
          costNote: 'Execução via Anthropic API oficial com sua chave de API configurada.',
        }
      }

      const json = (await response.json()) as {
        model?: string
        content?: Array<{ type?: string; text?: string }>
        usage?: Record<string, unknown>
      }
      const text = (json.content ?? [])
        .filter((item) => item?.type === 'text' && typeof item.text === 'string')
        .map((item) => item.text as string)
        .join('\n')
        .trim()
      if (!text) {
        throw new Error('Anthropic API retornou resposta sem conteúdo textual.')
      }

      return {
        text,
        modality: 'anthropic_api',
        requestedModel: apiModel,
        canonicalModel: typeof json.model === 'string' && json.model.trim() ? json.model.trim() : apiModel,
        tokenUsage: readProviderTokenUsage('claude', json.usage),
        costNote: 'Execução via Anthropic API oficial com sua chave de API configurada.',
      }
    } catch (err) {
      if (request.signal?.aborted) {
        throw new Error('Execução do Claude interrompida por pausa ou cancelamento da sessão.')
      }
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`Tempo limite excedido (${Math.round(timeoutMs / 1000)}s) na Anthropic API.`)
      }
      throw new Error(
        sanitizeClaudeDiagnosticText(err instanceof Error ? err.message : String(err), 280),
      )
    } finally {
      request.signal?.removeEventListener('abort', onExternalAbort)
      if (timer) clearTimeout(timer)
    }
  }

  private clearLoginTimers(): void {
    if (this.loginPollTimer) {
      clearInterval(this.loginPollTimer)
      this.loginPollTimer = null
    }
    if (this.loginTimeout) {
      clearTimeout(this.loginTimeout)
      this.loginTimeout = null
    }
  }

  private readCurrentEnv(): NodeJS.ProcessEnv {
    return this.deps.getEnv ? this.deps.getEnv() : process.env
  }

  private readConfiguredMode(): ClaudeIntegrationMode {
    try {
      return normalizeClaudeIntegrationMode(settingsRepository.get().claudeIntegrationMode)
    } catch {
      return 'auto'
    }
  }

  private readConfiguredBinaryPath(): string {
    try {
      return String(settingsRepository.get().claudeBinaryPath || '').trim()
    } catch {
      return ''
    }
  }

  private locateBinary(): string | null {
    if (this.deps.locateBinary) return this.deps.locateBinary()
    return defaultLocateClaudeBinary(this.readConfiguredBinaryPath(), this.readCurrentEnv())
  }

  private async execCli(
    binaryPath: string,
    args: string[],
    timeoutMs: number,
    opts?: {
      stripAnthropicApiKey?: boolean
      cwd?: string
      inputStdin?: string
      signal?: AbortSignal
      inactivityTimeoutMs?: number
      onStdoutChunk?: (chunk: string) => void
    },
  ): Promise<ClaudeCliProbeResult> {
    if (this.deps.runCli) {
      return this.deps.runCli(binaryPath, args, timeoutMs, opts)
    }
    const env = this.readCurrentEnv()
    try {
      const res = await silentProcessManager.runManaged({
        command: binaryPath,
        args,
        cwd: opts?.cwd ?? resolveSafeProbeCwd(env),
        env: buildCleanClaudeCliEnv(env, {
          stripAnthropicApiKey: Boolean(opts?.stripAnthropicApiKey),
          binaryPath,
        }),
        ...(opts?.inputStdin !== undefined ? { inputStdin: opts.inputStdin } : {}),
        ...(opts?.signal ? { signal: opts.signal } : {}),
        ...(opts?.inactivityTimeoutMs ? { inactivityTimeoutMs: opts.inactivityTimeoutMs } : {}),
        ...(opts?.onStdoutChunk ? { onStdoutChunk: opts.onStdoutChunk } : {}),
        timeoutMs,
        category: 'claude',
        label: `Claude CLI (${args[0] ?? 'probe'})`,
        agentOrService: 'ClaudeService',
        trackInMonitor: false,
      })
      return {
        code: res.code,
        stdout: res.stdout,
        stderr: res.stderr,
        timedOut: res.timedOut,
        elapsedMs: res.elapsedMs,
        errorMessage: res.error?.message ?? null,
      }
    } catch (err) {
      return {
        code: 1,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
        timedOut: false,
        errorMessage: err instanceof Error ? err.message : String(err),
      }
    }
  }

  private emitStatus(): void {
    try {
      const win = this.getWindow()
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC.claude.authStateChanged, this.status)
      }
    } catch {
      /* janela não montada */
    }
  }
}
