import type { AgentCapabilities } from './capabilities'
import type { AgentModelInfo, AgentReasoningEffort } from './types'

/**
 * Modalidades oficiais suportadas para o Claude no Atlas Studio:
 * - `claude_cli`: Claude Code CLI instalado e autenticado diretamente pelo próprio usuário na máquina.
 * - `anthropic_api`: API oficial da Anthropic (e futuro Claude Agent SDK na Etapa 2+) com `ANTHROPIC_API_KEY`
 *   do usuário armazenada cifrada via Electron `safeStorage`.
 * - `auto`: prioriza o `claude_cli` autenticado pelo usuário (evita cobrança inesperada de API); usa
 *   `anthropic_api` somente se o usuário salvou explicitamente uma API Key e o CLI não estiver autenticado.
 *   Nunca realiza troca silenciosa para Codex ou Antigravity.
 */
export type ClaudeIntegrationMode = 'auto' | 'claude_cli' | 'anthropic_api'

export type ClaudeActiveModality = 'claude_cli' | 'anthropic_api' | 'none'

export type ClaudeAuthState =
  | 'initializing'
  | 'not_found'
  | 'not_authenticated'
  | 'authenticating'
  | 'connected'
  | 'error'

export interface ClaudeCliAuthDetails {
  loggedIn: boolean
  authMethod: string | null
  apiProvider: string | null
  email: string | null
  subscriptionType: string | null
  loginExpiresAt: string | null
  /** True quando existe `ANTHROPIC_API_KEY` no ambiente do SO que poderia sobrepor a sessão CLI se não isolada. */
  envApiKeyOverrideRisk: boolean
}

export interface ClaudeMcpServerEntry {
  name: string
  status: string
}

export interface ClaudeMcpCapabilities {
  supportsMcpConfig: boolean
  supportsAllowedTools: boolean
  supportsDisallowedTools: boolean
  supportsStreamJson: boolean
  supportsJsonSchema: boolean
  supportsBareMode: boolean
  supportsMaxBudgetUsd: boolean
  supportsAddDir: boolean
  atlasMcpBundleReady: boolean
  atlasMcpBundlePath: string | null
  configuredServers: ClaudeMcpServerEntry[]
}

export interface ClaudeUsageLimits {
  /** True apenas quando o CLI ou os headers oficiais da API retornaram informação real (nunca inventado). */
  reported: boolean
  subscriptionType: string | null
  rateLimitTier: string | null
  requestsRemaining: number | null
  tokensRemaining: number | null
  resetAt: string | null
  note: string | null
}

export interface ClaudeAgentSdkComplianceInfo {
  /** Prontidão arquitetural para conectar `@anthropic-ai/claude-agent-sdk` na Etapa 2+. */
  availableInStage2: boolean
  requiresApiKey: true
  /** Termos oficiais da Anthropic proíbem intermediar logins OAuth de assinatura consumer no Agent SDK. */
  consumerOAuthAllowed: false
  complianceNote: string
}

export interface ClaudeProviderStatus {
  connected: boolean
  authenticated: boolean
  authState: ClaudeAuthState
  activeModality: ClaudeActiveModality
  configuredMode: ClaudeIntegrationMode
  cliInstalled: boolean
  cliPath: string | null
  cliVersion: string | null
  cliAuth: ClaudeCliAuthDetails
  apiConfigured: boolean
  apiValidated: boolean
  apiKeyStorageMode: 'encrypted' | 'plaintext' | 'absent'
  apiKeyMaskedHint: string | null
  agentSdk: ClaudeAgentSdkComplianceInfo
  capabilities: AgentCapabilities
  mcp: ClaudeMcpCapabilities
  reasoningEfforts: AgentReasoningEffort[]
  usageLimits: ClaudeUsageLimits
  message: string
  lastCheckedAt: string
}

export interface ClaudeLoginStartResult {
  started: boolean
  alreadyAuthenticated?: boolean
  authUrl?: string | null
  message: string
}

export interface ClaudeCliHelpFlags {
  addDir: boolean
  mcpConfig: boolean
  allowedTools: boolean
  disallowedTools: boolean
  streamJson: boolean
  jsonSchema: boolean
  bareMode: boolean
  maxBudgetUsd: boolean
  effortLevels: AgentReasoningEffort[]
  modelAliases: string[]
}

/**
 * Responsável pela direção de edição/pós-produção de uma produção,
 * independente do provedor usado nas etapas anteriores (planejamento/prompts).
 */
export type EditingDirectorProvider = 'claude' | 'codex' | 'antigravity' | 'manual'

export const EDITING_DIRECTOR_PROVIDER_LABELS: Record<EditingDirectorProvider, string> = {
  claude: 'Claude (Anthropic)',
  codex: 'Codex (OpenAI)',
  antigravity: 'Antigravity (Google)',
  manual: 'Edição manual (sem IA)',
}

/** Os 4 níveis de autonomia criativa do AI Film Director (Seção 15). */
export type EditingDirectorAutonomyMode =
  | 'manual'
  | 'assisted'
  | 'autonomous_direction'
  | 'full_creative_director'

export const EDITING_DIRECTOR_AUTONOMY_LABELS: Record<EditingDirectorAutonomyMode, string> = {
  manual: 'Modo 1 — Manual',
  assisted: 'Modo 2 — Assistido',
  autonomous_direction: 'Modo 3 — Direção autônoma',
  full_creative_director: 'Modo 4 — Diretor criativo completo',
}

export interface EditingDirectorReadinessMap {
  claude: { ready: boolean; detail: string }
  codex: { ready: boolean; detail: string }
  antigravity: { ready: boolean; detail: string }
}

export interface ResolvedEditingDirectorSelection {
  requestedProvider: EditingDirectorProvider
  effectiveProvider: EditingDirectorProvider | null
  ready: boolean
  /**
   * True quando o provedor explicitamente escolhido está indisponível.
   * O Atlas NUNCA faz troca silenciosa de provedor sem autorização explícita do usuário.
   */
  silentSwitchBlocked: boolean
  reason: string
}

export function normalizeEditingDirectorProvider(
  value: unknown,
  fallback: EditingDirectorProvider = 'manual',
): EditingDirectorProvider {
  if (value === 'claude' || value === 'codex' || value === 'antigravity' || value === 'manual') {
    return value
  }
  return fallback
}

export function normalizeEditingDirectorAutonomyMode(
  value: unknown,
  fallback: EditingDirectorAutonomyMode = 'assisted',
): EditingDirectorAutonomyMode {
  if (
    value === 'manual' ||
    value === 'assisted' ||
    value === 'autonomous_direction' ||
    value === 'full_creative_director'
  ) {
    return value
  }
  return fallback
}

export function normalizeClaudeIntegrationMode(value: unknown): ClaudeIntegrationMode {
  if (value === 'claude_cli' || value === 'anthropic_api' || value === 'auto') {
    return value
  }
  return 'auto'
}

/**
 * Resolve o diretor de edição selecionado respeitando a regra inegociável de
 * NÃO realizar troca silenciosa de provedor quando o provedor escolhido está indisponível.
 */
export function resolveEditingDirectorSelection(input: {
  selectedProvider: EditingDirectorProvider
  autonomyMode?: EditingDirectorAutonomyMode
  readiness: EditingDirectorReadinessMap
}): ResolvedEditingDirectorSelection {
  if (input.selectedProvider === 'manual' || input.autonomyMode === 'manual') {
    return {
      requestedProvider: input.selectedProvider,
      effectiveProvider: 'manual',
      ready: true,
      silentSwitchBlocked: false,
      reason: 'Modo manual selecionado: o Editor opera 100% localmente sem dependência de IA.',
    }
  }

  const target = input.readiness[input.selectedProvider]
  if (target?.ready) {
    return {
      requestedProvider: input.selectedProvider,
      effectiveProvider: input.selectedProvider,
      ready: true,
      silentSwitchBlocked: false,
      reason: target.detail || `${EDITING_DIRECTOR_PROVIDER_LABELS[input.selectedProvider]} pronto para direção de edição.`,
    }
  }

  return {
    requestedProvider: input.selectedProvider,
    effectiveProvider: null,
    ready: false,
    silentSwitchBlocked: true,
    reason:
      target?.detail ||
      `${EDITING_DIRECTOR_PROVIDER_LABELS[input.selectedProvider]} não está conectado ou autenticado. O Atlas não troca o provedor silenciosamente; autentique o provedor ou selecione outra opção explicitamente.`,
  }
}

/**
 * Aliases oficiais estáveis aceitos pelo Claude Code CLI (`--model`) quando a descoberta
 * ao vivo via Anthropic API (`GET /v1/models`) não está ativa.
 */
export function buildClaudeCliAliasCatalog(aliasesFromHelp: string[] = []): AgentModelInfo[] {
  const catalog: Record<string, AgentModelInfo> = {
    opus: {
      id: 'opus',
      label: 'Claude Opus (Alias oficial — mais capaz)',
      description: 'Direção cinematográfica complexa, raciocínio profundo e autocrítica.',
      inputModalities: ['text', 'image'],
    },
    sonnet: {
      id: 'sonnet',
      label: 'Claude Sonnet (Alias oficial — equilibrado)',
      description: 'Equilíbrio entre inteligência editorial, velocidade e custo.',
      inputModalities: ['text', 'image'],
    },
    haiku: {
      id: 'haiku',
      label: 'Claude Haiku (Alias oficial — rápido)',
      description: 'Tarefas auxiliares rápidas e triagem estruturada.',
      inputModalities: ['text', 'image'],
    },
    fable: {
      id: 'fable',
      label: 'Claude Fable (Alias oficial CLI)',
      description: 'Alias oficial reportado pelo Claude Code CLI local.',
      inputModalities: ['text', 'image'],
    },
  }

  const orderedIds = ['opus', 'sonnet', 'haiku']
  for (const raw of aliasesFromHelp) {
    const clean = raw.trim().toLowerCase()
    if (!clean || orderedIds.includes(clean)) continue
    if (catalog[clean]) {
      orderedIds.push(clean)
    } else if (/^[a-z0-9][a-z0-9._-]{1,40}$/.test(clean)) {
      catalog[clean] = {
        id: clean,
        label: `Claude ${clean.charAt(0).toUpperCase()}${clean.slice(1)} (Alias CLI)`,
        inputModalities: ['text', 'image'],
      }
      orderedIds.push(clean)
    }
  }

  return orderedIds.map((id) => catalog[id]!).filter(Boolean)
}

export const CLAUDE_AGENT_SDK_COMPLIANCE: ClaudeAgentSdkComplianceInfo = {
  availableInStage2: true,
  requiresApiKey: true,
  consumerOAuthAllowed: false,
  complianceNote:
    'Conforme termos oficiais da Anthropic, integrações embarcadas via Claude Agent SDK / API utilizam exclusivamente API Key do desenvolvedor/usuário; assinaturas Claude Pro/Max aplicam-se apenas ao Claude Code CLI autenticado diretamente pelo próprio usuário.',
}

export function createEmptyClaudeStatus(configuredMode: ClaudeIntegrationMode = 'auto'): ClaudeProviderStatus {
  return {
    connected: false,
    authenticated: false,
    authState: 'initializing',
    activeModality: 'none',
    configuredMode,
    cliInstalled: false,
    cliPath: null,
    cliVersion: null,
    cliAuth: {
      loggedIn: false,
      authMethod: null,
      apiProvider: null,
      email: null,
      subscriptionType: null,
      loginExpiresAt: null,
      envApiKeyOverrideRisk: false,
    },
    apiConfigured: false,
    apiValidated: false,
    apiKeyStorageMode: 'absent',
    apiKeyMaskedHint: null,
    agentSdk: { ...CLAUDE_AGENT_SDK_COMPLIANCE },
    capabilities: {
      supportsText: true,
      supportsImages: true,
      supportsAudio: false,
      supportsVideo: false,
      mediaDelivery: 'none',
      evidence: ['Aguardando verificação do provedor Claude.'],
    },
    mcp: {
      supportsMcpConfig: false,
      supportsAllowedTools: false,
      supportsDisallowedTools: false,
      supportsStreamJson: false,
      supportsJsonSchema: false,
      supportsBareMode: false,
      supportsMaxBudgetUsd: false,
      supportsAddDir: false,
      atlasMcpBundleReady: false,
      atlasMcpBundlePath: null,
      configuredServers: [],
    },
    reasoningEfforts: [],
    usageLimits: {
      reported: false,
      subscriptionType: null,
      rateLimitTier: null,
      requestsRemaining: null,
      tokensRemaining: null,
      resetAt: null,
      note: 'Limites de uso ainda não informados pelo provedor.',
    },
    message: 'Verificando Claude...',
    lastCheckedAt: new Date().toISOString(),
  }
}
