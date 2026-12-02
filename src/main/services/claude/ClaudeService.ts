import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { BrowserWindow } from 'electron'
import {
  buildClaudeCliAliasCatalog,
  CLAUDE_AGENT_SDK_COMPLIANCE,
  createEmptyClaudeStatus,
  normalizeClaudeIntegrationMode,
  type ClaudeActiveModality,
  type ClaudeCliAuthDetails,
  type ClaudeCliHelpFlags,
  type ClaudeIntegrationMode,
  type ClaudeLoginStartResult,
  type ClaudeMcpServerEntry,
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
import { settingsRepository } from '../../repositories/settingsRepository'
import { logger } from '../logging/logger'
import { silentProcessManager } from '../process/SilentProcessManager'
import type { CliResult } from '../agents/AgentModelProvider'
import { ClaudeSecretStore, defaultClaudeSecretStore } from './claudeSecretStore'

const ANTHROPIC_MODELS_URL = 'https://api.anthropic.com/v1/models?limit=100'
const ANTHROPIC_API_VERSION = '2023-06-01'

export interface ClaudeApiModelsResult {
  ok: boolean
  models: AgentModelInfo[]
  usageLimits: ClaudeUsageLimits
  error: string | null
  httpStatus?: number | null
}

export interface ClaudeServiceDeps {
  getWindow?: () => BrowserWindow | null
  secretStore?: ClaudeSecretStore
  locateBinary?: () => string | null
  runCli?: (
    binaryPath: string,
    args: string[],
    timeoutMs: number,
    opts?: { stripAnthropicApiKey?: boolean },
  ) => Promise<CliResult>
  spawnLogin?: (binaryPath: string) => ChildProcess
  fetchImpl?: typeof fetch
  resolveAtlasMcpBundlePath?: () => string | null
  hasEnvAnthropicApiKey?: () => boolean
}

function defaultWindowsBinaryCandidates(customPath?: string | null): string[] {
  const home = os.homedir()
  const appData = process.env.APPDATA || ''
  const localAppData = process.env.LOCALAPPDATA || ''
  const candidates: string[] = []
  if (customPath?.trim()) candidates.push(path.resolve(customPath.trim()))

  if (process.platform === 'win32') {
    candidates.push(
      path.join(home, '.local', 'bin', 'claude.exe'),
      path.join(home, '.claude', 'local', 'claude.exe'),
      path.join(appData, 'npm', 'claude.cmd'),
      path.join(appData, 'npm', 'claude.exe'),
      path.join(localAppData, 'Programs', 'claude', 'claude.exe'),
      path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'claude.exe'),
    )
  } else {
    candidates.push(
      path.join(home, '.local', 'bin', 'claude'),
      '/usr/local/bin/claude',
      '/opt/homebrew/bin/claude',
    )
  }

  const envPath = process.env.PATH || ''
  for (const dir of envPath.split(path.delimiter)) {
    if (!dir.trim()) continue
    if (process.platform === 'win32') {
      candidates.push(path.join(dir, 'claude.exe'), path.join(dir, 'claude.cmd'))
    } else {
      candidates.push(path.join(dir, 'claude'))
    }
  }

  return [...new Set(candidates.filter(Boolean))]
}

export function defaultLocateClaudeBinary(customPath?: string | null): string | null {
  for (const candidate of defaultWindowsBinaryCandidates(customPath)) {
    try {
      if (existsSync(candidate)) return candidate
    } catch {
      /* ignora caminho inacessível */
    }
  }
  return null
}

function defaultResolveAtlasMcpBundlePath(): string | null {
  const candidates = [
    path.resolve(process.cwd(), 'dist-electron', 'atlas-ai-studio-mcp.mjs'),
    path.resolve(__dirname, '..', '..', '..', '..', 'dist-electron', 'atlas-ai-studio-mcp.mjs'),
  ]
  for (const p of candidates) {
    try {
      if (existsSync(p)) return p
    } catch {
      /* ignore */
    }
  }
  return null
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
): ClaudeCliAuthDetails {
  const combined = `${stdout}\n${stderr}`.trim()
  const jsonStart = combined.indexOf('{')
  const jsonEnd = combined.lastIndexOf('}')
  if (jsonStart >= 0 && jsonEnd > jsonStart) {
    try {
      const parsed = JSON.parse(combined.slice(jsonStart, jsonEnd + 1)) as Record<string, unknown>
      const loggedIn = Boolean(parsed.loggedIn)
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
      const subscriptionType =
        typeof parsed.subscriptionType === 'string' && parsed.subscriptionType.trim()
          ? parsed.subscriptionType.trim()
          : typeof parsed.plan === 'string' && parsed.plan.trim()
            ? parsed.plan.trim()
            : null
      const loginExpiresAt =
        typeof parsed.loginExpiresAt === 'string' && parsed.loginExpiresAt.trim()
          ? parsed.loginExpiresAt.trim()
          : null
      return {
        loggedIn,
        authMethod,
        apiProvider,
        email,
        subscriptionType,
        loginExpiresAt,
        envApiKeyOverrideRisk,
      }
    } catch {
      /* tenta fallback textual abaixo */
    }
  }

  const loggedInText = /logged\s*in\s*:\s*true|authenticated\s+as\b/i.test(combined)
  const emailMatch = combined.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i)
  return {
    loggedIn: loggedInText,
    authMethod: loggedInText ? 'cli' : null,
    apiProvider: null,
    email: emailMatch ? emailMatch[0]! : null,
    subscriptionType: null,
    loginExpiresAt: null,
    envApiKeyOverrideRisk,
  }
}

export function parseClaudeMcpListOutput(output: string): ClaudeMcpServerEntry[] {
  const lines = String(output || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
  const entries: ClaudeMcpServerEntry[] = []
  for (const line of lines) {
    if (/^checking\b|^no mcp servers\b|^use `claude mcp/i.test(line)) continue
    const match = line.match(/^([a-zA-Z0-9._-]+)\s*[:—-]\s*(.+)$/)
    if (match) {
      entries.push({ name: match[1]!.trim(), status: match[2]!.trim() })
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
  const requestsRemaining = reqRemRaw != null && reqRemRaw !== '' && Number.isFinite(Number(reqRemRaw))
    ? Number(reqRemRaw)
    : null
  const tokensRemaining = tokRemRaw != null && tokRemRaw !== '' && Number.isFinite(Number(tokRemRaw))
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

export class ClaudeService {
  private status: ClaudeProviderStatus = createEmptyClaudeStatus('auto')
  private lastHelpFlags: ClaudeCliHelpFlags | null = null
  private cachedApiModels: AgentModelInfo[] = []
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

  getAuthFingerprint(): string {
    const mode = this.readConfiguredMode()
    const secret = this.secretStore.getPublicSummary()
    return [
      mode,
      this.status.activeModality,
      this.status.cliAuth.loggedIn ? `cli:${this.status.cliAuth.authMethod ?? 'ok'}:${this.status.cliAuth.email ?? 'anon'}` : 'cli:none',
      `api:${secret.fingerprint}`,
    ].join('|')
  }

  getCachedHelpFlags(): ClaudeCliHelpFlags | null {
    return this.lastHelpFlags
  }

  getCachedApiModels(): AgentModelInfo[] {
    return this.cachedApiModels
  }

  /**
   * Somente leitura: verifica instalação do Claude Code CLI, flags MCP/esforço,
   * estado de autenticação oficial (CLI e/ou API Key salva via safeStorage) e
   * capacidades multimodais reais. Nunca gera chamadas pagas de inferência.
   */
  async healthCheck(opts: { probeApiModels?: boolean } = {}): Promise<ClaudeProviderStatus> {
    const configuredMode = this.readConfiguredMode()
    const binaryPath = this.locateBinary()
    const envApiKeyRisk = this.deps.hasEnvAnthropicApiKey
      ? this.deps.hasEnvAnthropicApiKey()
      : Boolean(process.env.ANTHROPIC_API_KEY?.trim())

    let cliVersion: string | null = null
    let helpFlags: ClaudeCliHelpFlags = {
      addDir: false,
      mcpConfig: false,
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
      loginExpiresAt: null,
      envApiKeyOverrideRisk: envApiKeyRisk,
    }
    let configuredServers: ClaudeMcpServerEntry[] = []

    if (binaryPath) {
      const [verRes, helpRes, authRes, mcpRes] = await Promise.all([
        this.execCli(binaryPath, ['--version'], 8_000, { stripAnthropicApiKey: true }),
        this.execCli(binaryPath, ['--help'], 8_000, { stripAnthropicApiKey: true }),
        this.execCli(binaryPath, ['auth', 'status'], 8_000, { stripAnthropicApiKey: true }),
        this.execCli(binaryPath, ['mcp', 'list'], 8_000, { stripAnthropicApiKey: true }),
      ])
      cliVersion = parseClaudeVersionOutput(`${verRes.stdout}\n${verRes.stderr}`)
      helpFlags = parseClaudeCliCapabilities(`${helpRes.stdout}\n${helpRes.stderr}`)
      this.lastHelpFlags = helpFlags
      cliAuth = parseClaudeAuthStatusOutput(authRes.stdout, authRes.stderr, envApiKeyRisk)
      configuredServers = mcpRes.code === 0 ? parseClaudeMcpListOutput(mcpRes.stdout) : []
    }

    const secretSummary = this.secretStore.getPublicSummary()
    let apiValidated = false
    let apiUsageLimits: ClaudeUsageLimits | null = null
    let apiError: string | null = null

    const shouldProbeApi =
      secretSummary.configured &&
      (opts.probeApiModels !== false) &&
      (configuredMode === 'anthropic_api' || (configuredMode === 'auto' && !cliAuth.loggedIn))

    if (shouldProbeApi) {
      const apiRes = await this.fetchApiModels()
      apiValidated = apiRes.ok
      apiUsageLimits = apiRes.usageLimits
      apiError = apiRes.error
      if (apiRes.ok) {
        this.cachedApiModels = apiRes.models
      }
    }

    // Resolve modalidade ativa sem jamais trocar silenciosamente para outro provedor
    let activeModality: ClaudeActiveModality = 'none'
    if (configuredMode === 'claude_cli') {
      if (binaryPath && cliAuth.loggedIn) activeModality = 'claude_cli'
    } else if (configuredMode === 'anthropic_api') {
      if (secretSummary.configured && (apiValidated || opts.probeApiModels === false)) {
        activeModality = 'anthropic_api'
      }
    } else {
      // auto: prioriza sessão CLI local do próprio usuário para evitar cobrança inesperada de API
      if (binaryPath && cliAuth.loggedIn) {
        activeModality = 'claude_cli'
      } else if (secretSummary.configured && (apiValidated || opts.probeApiModels === false)) {
        activeModality = 'anthropic_api'
      }
    }

    const connected = activeModality !== 'none'
    const authenticated = connected
    let authState: ClaudeProviderStatus['authState'] = 'not_authenticated'
    let message = ''

    if (connected) {
      authState = 'connected'
      if (activeModality === 'claude_cli') {
        message = `Claude Code CLI conectado${cliAuth.email ? ` (${cliAuth.email})` : ''}${cliAuth.subscriptionType ? ` · ${cliAuth.subscriptionType}` : ''}.`
      } else {
        message = `Anthropic API oficial conectada (${secretSummary.maskedHint ?? 'API Key salva'}).`
      }
    } else if (configuredMode === 'anthropic_api') {
      if (!secretSummary.configured) {
        authState = 'not_authenticated'
        message = 'Configure sua Anthropic API Key oficial nas Configurações do Atlas.'
      } else if (apiError) {
        authState = 'error'
        message = apiError
      } else {
        authState = 'not_authenticated'
        message = 'API Key da Anthropic não validada.'
      }
    } else if (!binaryPath && !secretSummary.configured) {
      authState = 'not_found'
      message =
        'Claude Code CLI não encontrado e nenhuma Anthropic API Key configurada. Instale o Claude Code ou informe sua API Key oficial.'
    } else if (apiError && !cliAuth.loggedIn) {
      authState = 'error'
      message = apiError
    } else {
      authState = 'not_authenticated'
      message = binaryPath
        ? 'Claude Code CLI encontrado, mas ainda sem login. Clique em "Entrar via Claude Code" ou configure uma Anthropic API Key oficial.'
        : 'Autenticação do Claude pendente.'
    }

    const bundlePath = (this.deps.resolveAtlasMcpBundlePath ?? defaultResolveAtlasMcpBundlePath)()
    const capabilities = resolveAgentCapabilities({
      provider: 'claude',
      modalities: null,
      cli: { addDir: helpFlags.addDir, imageFlag: false },
      claudeModality: activeModality === 'none' && binaryPath ? 'claude_cli' : activeModality,
    })

    const reasoningEfforts =
      activeModality === 'anthropic_api'
        ? DEFAULT_API_REASONING_EFFORTS
        : helpFlags.effortLevels.length > 0
          ? helpFlags.effortLevels
          : DEFAULT_API_REASONING_EFFORTS

    const usageLimits: ClaudeUsageLimits =
      apiUsageLimits ??
      (cliAuth.loggedIn
        ? {
            reported: Boolean(cliAuth.subscriptionType),
            subscriptionType: cliAuth.subscriptionType,
            rateLimitTier: null,
            requestsRemaining: null,
            tokensRemaining: null,
            resetAt: cliAuth.loginExpiresAt,
            note: cliAuth.subscriptionType
              ? `Assinatura informada pelo Claude Code CLI: ${cliAuth.subscriptionType}.`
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
      capabilities,
      mcp: {
        supportsMcpConfig: helpFlags.mcpConfig,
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
      },
      reasoningEfforts,
      usageLimits,
      message,
      lastCheckedAt: new Date().toISOString(),
    }

    this.emitStatus()
    return this.status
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

      const json = await response.json()
      const parsed = parseAnthropicApiModelsResponse(json, response.headers)
      return {
        ok: true,
        models: parsed.models,
        usageLimits: parsed.usageLimits,
        error: null,
        httpStatus: response.status,
      }
    } catch (err) {
      const safeMsg = err instanceof Error ? err.message.replace(/sk-ant-[^\s'"]+/gi, '[REDACTED]') : 'Erro de rede'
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
      clearTimeout(timer)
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
      message: 'Aguardando conclusão do login oficial no navegador pelo Claude Code...',
      lastCheckedAt: new Date().toISOString(),
    }
    this.emitStatus()

    let capturedUrl: string | null = null
    const child = this.deps.spawnLogin
      ? this.deps.spawnLogin(binaryPath)
      : spawn(binaryPath, ['auth', 'login'], {
          env: this.buildCleanCliEnv(true),
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        })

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
        const parsed = parseClaudeAuthStatusOutput(res.stdout, res.stderr, false)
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
    return this.healthCheck({ probeApiModels: normalized !== 'claude_cli' })
  }

  getCliAliasModels(): AgentModelInfo[] {
    return buildClaudeCliAliasCatalog(this.lastHelpFlags?.modelAliases ?? [])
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
    return defaultLocateClaudeBinary(this.readConfiguredBinaryPath())
  }

  private buildCleanCliEnv(stripAnthropicApiKey: boolean): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env }
    if (stripAnthropicApiKey) {
      delete env.ANTHROPIC_API_KEY
    }
    return env
  }

  private async execCli(
    binaryPath: string,
    args: string[],
    timeoutMs: number,
    opts?: { stripAnthropicApiKey?: boolean },
  ): Promise<CliResult> {
    if (this.deps.runCli) {
      return this.deps.runCli(binaryPath, args, timeoutMs, opts)
    }
    try {
      const res = await silentProcessManager.runManaged({
        command: binaryPath,
        args,
        env: this.buildCleanCliEnv(Boolean(opts?.stripAnthropicApiKey)),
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
      }
    } catch (err) {
      return {
        code: 1,
        stdout: '',
        stderr: err instanceof Error ? err.message : String(err),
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
