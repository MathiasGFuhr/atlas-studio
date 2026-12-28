import type { AgentCapabilities } from './capabilities'
import type { AgentModelAvailability, AgentModelInfo, AgentReasoningEffort } from './types'

/**
 * Modalidades oficiais suportadas para o Claude no Atlas Studio:
 * - `claude_cli`: (A) Claude Code CLI original instalado e autenticado diretamente pelo próprio usuário na máquina.
 * - `anthropic_api`: (B) API oficial da Anthropic (e futuro Claude Agent SDK na Etapa 2+) com `ANTHROPIC_API_KEY`
 *   do usuário armazenada cifrada via Electron `safeStorage`.
 * - `auto`: prioriza o `claude_cli` autenticado pelo usuário (evita cobrança inesperada de API); NUNCA faz
 *   fallback silencioso para API paga quando o CLI está instalado mas sem login ou com falha na verificação.
 *   Nunca realiza troca silenciosa para Codex ou Antigravity.
 */
export type ClaudeIntegrationMode = 'auto' | 'claude_cli' | 'anthropic_api'

export type ClaudeActiveModality = 'claude_cli' | 'anthropic_api' | 'none'

export type ClaudeModalityCategory =
  | 'local_user_cli'
  | 'embedded_api_or_sdk'
  | 'external_cloud_provider'
  | 'none'

export type ClaudeAuthState =
  | 'initializing'
  | 'not_found'
  | 'not_authenticated'
  | 'authenticating'
  | 'connected'
  | 'error'

export type ClaudeAuthParseStatus =
  | 'json'
  | 'text_fallback'
  | 'empty'
  | 'invalid_json'
  | 'process_error'

export interface ClaudeCliAuthDetails {
  loggedIn: boolean
  authMethod: string | null
  apiProvider: string | null
  /** Campo opcional interno — nunca deve ser gravado em logs ou arquivos de cache. */
  email: string | null
  subscriptionType: string | null
  planTier: string | null
  storedClaudeAiLogin: boolean
  loginExpiresAt: string | null
  /** True quando existe `ANTHROPIC_API_KEY` no ambiente do SO que poderia sobrepor a sessão CLI se não isolada. */
  envApiKeyOverrideRisk: boolean
  parseStatus: ClaudeAuthParseStatus
}

export interface ClaudeMcpServerEntry {
  name: string
  status: string
  connectionState?: 'connected' | 'needs_auth' | 'pending_approval' | 'disconnected' | 'unknown'
}

export interface ClaudeMcpCapabilities {
  supportsMcpConfig: boolean
  supportsStrictMcpConfig: boolean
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
  mcpProbeOk: boolean
  mcpProbeWarning: string | null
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

export interface ClaudeModalityComplianceMatrix {
  localUserCli: {
    allowedForPersonalLocalUse: true
    oauthTokenExtractionForbidden: true
    note: string
  }
  embeddedApiOrSdk: {
    requiresApiKey: true
    consumerOAuthAllowed: false
    note: string
  }
  externalCloudProviders: {
    supported: Array<'bedrock' | 'vertex' | 'foundry'>
    note: string
  }
}

export interface ClaudeExternalProvidersDetection {
  bedrockConfigured: boolean
  vertexConfigured: boolean
  foundryConfigured: boolean
  detectedProvider: 'bedrock' | 'vertex' | 'foundry' | null
}

export interface ClaudeAuthorizationState {
  /** Autenticação válida detectada na modalidade ativa (CLI local ou API Key oficial). */
  authenticationValid: boolean
  /**
   * Indica se o Atlas possui autorização explícita para iniciar inferência automaticamente.
   * Em verificações locais/rotineiras permanece sempre `false` (nenhuma inferência sem ação explícita do usuário).
   */
  atlasExecutionAuthorized: boolean
  /** Toda execução que consuma créditos ou limites de assinatura exige autorização explícita do usuário. */
  requiresExplicitUserAuthorization: boolean
  /** Modalidade canônica: (A) CLI local do usuário, (B) API/Agent SDK embarcado, (C) Cloud externo. */
  modalityCategory: ClaudeModalityCategory
  /** True quando um fallback silencioso para API paga foi bloqueado intencionalmente. */
  paidApiFallbackBlocked: boolean
  /** Resumo transparente diferenciando autenticação válida vs autorização de execução pelo Atlas. */
  summary: string
}

export interface ClaudeProbeDiagnostic {
  step: 'binary' | 'version' | 'help' | 'auth_status' | 'mcp_list' | 'api_models'
  ok: boolean
  code: number | null
  timedOut: boolean
  durationMs: number | null
  summary: string
}

export interface ClaudeObservedModelResolution {
  requestedModel: string
  canonicalModel: string
  provider: string | null
  contextWindow: number | null
  maxOutputTokens: number | null
  observedAt: string
}

export interface ClaudeCliCostReporting {
  /** Valor bruto `total_cost_usd` retornado pelo CLI (estimativa client-side equivalente de API). */
  estimatedApiEquivalentUsd: number | null
  billingKind: 'subscription_included_estimate' | 'api_direct_estimate' | 'unknown_estimate'
  /**
   * Nunca apresenta automaticamente `total_cost_usd` como cobrança financeira efetiva,
   * especialmente sob assinatura Claude Pro/Max/Team/Enterprise.
   */
  isDirectFinancialCharge: boolean
  displayNote: string
}

export interface ClaudeCliExecutionJsonResult {
  ok: boolean
  subtype: string | null
  isError: boolean
  resultText: string | null
  structuredOutput?: Record<string, unknown> | null
  requestedModel: string | null
  canonicalModel: string | null
  provider: string | null
  durationMs: number | null
  durationApiMs: number | null
  numTurns: number | null
  sessionId: string | null
  contextWindow: number | null
  maxOutputTokens: number | null
  costReporting: ClaudeCliCostReporting
  parseError: string | null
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
  complianceMatrix: ClaudeModalityComplianceMatrix
  externalProviders: ClaudeExternalProvidersDetection
  authorization: ClaudeAuthorizationState
  capabilities: AgentCapabilities
  mcp: ClaudeMcpCapabilities
  reasoningEfforts: AgentReasoningEffort[]
  usageLimits: ClaudeUsageLimits
  diagnostics: ClaudeProbeDiagnostic[]
  diagnosticError: string | null
  observedModelResolutions: Record<string, ClaudeObservedModelResolution>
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
  strictMcpConfig: boolean
  allowedTools: boolean
  disallowedTools: boolean
  streamJson: boolean
  /** `--include-partial-messages` (deltas de texto em tempo real com stream-json). */
  includePartialMessages?: boolean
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
export type EditingDirectorProvider =
  | 'claude'
  | 'codex'
  | 'antigravity'
  | 'free_auto'
  | 'groq'
  | 'cerebras'
  | 'sambanova'
  | 'cloudflare'
  | 'google'
  | 'mistral'
  | 'openrouter'
  | 'manual'

export type FreeEditingDirectorProvider =
  | 'free_auto'
  | 'groq'
  | 'cerebras'
  | 'sambanova'
  | 'cloudflare'
  | 'google'
  | 'mistral'
  | 'openrouter'

export function isFreeAutoEditingDirectorProvider(value: unknown): value is 'free_auto' {
  return value === 'free_auto'
}

export function isFreeEditingDirectorProvider(
  value: unknown,
): value is FreeEditingDirectorProvider {
  return (
    value === 'free_auto' ||
    value === 'groq' ||
    value === 'cerebras' ||
    value === 'sambanova' ||
    value === 'cloudflare' ||
    value === 'google' ||
    value === 'mistral' ||
    value === 'openrouter'
  )
}

export const EDITING_DIRECTOR_PROVIDER_LABELS: Record<EditingDirectorProvider, string> = {
  claude: 'Claude (Anthropic)',
  codex: 'Codex (OpenAI)',
  antigravity: 'Antigravity (Google)',
  free_auto: 'Grátis (Automático)',
  groq: 'Groq (Grátis)',
  cerebras: 'Cerebras (Grátis)',
  sambanova: 'SambaNova (Grátis)',
  cloudflare: 'Cloudflare (Grátis)',
  google: 'Google Gemini (Grátis)',
  mistral: 'Mistral (Grátis)',
  openrouter: 'OpenRouter (Grátis)',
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
  free_auto?: { ready: boolean; detail: string }
  groq?: { ready: boolean; detail: string }
  cerebras?: { ready: boolean; detail: string }
  sambanova?: { ready: boolean; detail: string }
  cloudflare?: { ready: boolean; detail: string }
  google?: { ready: boolean; detail: string }
  mistral?: { ready: boolean; detail: string }
  openrouter?: { ready: boolean; detail: string }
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
  if (
    value === 'claude' ||
    value === 'codex' ||
    value === 'antigravity' ||
    value === 'free_auto' ||
    value === 'groq' ||
    value === 'cerebras' ||
    value === 'sambanova' ||
    value === 'cloudflare' ||
    value === 'google' ||
    value === 'mistral' ||
    value === 'openrouter' ||
    value === 'manual'
  ) {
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
 * Sanitiza mensagens de erro, logs e diagnósticos do provedor Claude removendo
 * chaves de API (`sk-ant-...`), tokens OAuth/Bearer/JWT, senhas, e-mails pessoais
 * e identificadores organizacionais desnecessários.
 */
export function sanitizeClaudeDiagnosticText(raw: string, maxLength = 320): string {
  const text = String(raw ?? '')
    .replace(/\r\n/g, '\n')
    .replace(/sk-ant-[^\s"'`]+/gi, '[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED]')
    .replace(
      /((?:token|oauth[_-]?token|access[_-]?token|refresh[_-]?token|api[_-]?key|x-api-key|password|secret|authorization)\s*[=:]\s*)([^\s"',}]+)/gi,
      '$1[REDACTED]',
    )
    .replace(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '[email-redacted]')
    .replace(
      /("(?:orgId|orgName|storedLoginOrganizationUuid|email)"\s*:\s*")([^"]*)(")/gi,
      '$1[REDACTED]$3',
    )
    .replace(/\s+/g, ' ')
    .trim()

  if (text.length <= maxLength) return text
  return `${text.slice(0, maxLength - 1).trimEnd()}…`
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
      reason:
        target.detail ||
        `${EDITING_DIRECTOR_PROVIDER_LABELS[input.selectedProvider]} pronto para direção de edição.`,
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

export const OFFICIAL_CLAUDE_CLI_ALIASES = ['opus', 'sonnet', 'haiku', 'fable', 'best', 'default'] as const

export function isClaudeOfficialAlias(modelId: string | null | undefined): boolean {
  const clean = String(modelId ?? '').trim().toLowerCase()
  return (OFFICIAL_CLAUDE_CLI_ALIASES as readonly string[]).includes(clean)
}

export function isClaudeCanonicalModelId(modelId: string | null | undefined): boolean {
  const clean = String(modelId ?? '').trim().toLowerCase()
  return /^claude-[a-z0-9._-]+$/.test(clean)
}

/**
 * Aliases oficiais estáveis aceitos pelo Claude Code CLI (`--model`) quando a descoberta
 * ao vivo via Anthropic API (`GET /v1/models`) não está ativa.
 * Nunca inventa identificadores canônicos ou limites de contexto: só associa `canonicalId`,
 * `contextWindow` e `maxOutputTokens` quando efetivamente observados.
 */
export function buildClaudeCliAliasCatalog(
  aliasesFromHelp: string[] = [],
  observedResolutions: Record<string, ClaudeObservedModelResolution> = {},
): AgentModelInfo[] {
  const baseCatalog: Record<string, AgentModelInfo> = {
    opus: {
      id: 'opus',
      label: 'Claude Opus (Alias oficial — mais capaz)',
      description: 'Direção cinematográfica complexa, raciocínio profundo e autocrítica.',
      inputModalities: ['text', 'image'],
      availability: 'confirmed',
      isAlias: true,
    },
    sonnet: {
      id: 'sonnet',
      label: 'Claude Sonnet (Alias oficial — equilibrado)',
      description: 'Equilíbrio entre inteligência editorial, velocidade e custo.',
      inputModalities: ['text', 'image'],
      availability: 'confirmed',
      isAlias: true,
    },
    haiku: {
      id: 'haiku',
      label: 'Claude Haiku (Alias oficial — rápido)',
      description: 'Tarefas auxiliares rápidas e triagem estruturada.',
      inputModalities: ['text', 'image'],
      availability: 'confirmed',
      isAlias: true,
    },
    fable: {
      id: 'fable',
      label: 'Claude Fable (Alias oficial CLI)',
      description: 'Alias oficial reportado pelo Claude Code CLI local.',
      inputModalities: ['text', 'image'],
      availability: 'confirmed',
      isAlias: true,
    },
  }

  const orderedIds = ['opus', 'sonnet', 'haiku']
  for (const raw of aliasesFromHelp) {
    const clean = raw.trim().toLowerCase()
    if (!clean || orderedIds.includes(clean)) continue
    if (baseCatalog[clean]) {
      orderedIds.push(clean)
    } else if (/^[a-z0-9][a-z0-9._-]{1,40}$/.test(clean)) {
      baseCatalog[clean] = {
        id: clean,
        label: `Claude ${clean.charAt(0).toUpperCase()}${clean.slice(1)} (Alias CLI)`,
        inputModalities: ['text', 'image'],
        availability: 'confirmed',
        isAlias: true,
      }
      orderedIds.push(clean)
    }
  }

  return orderedIds
    .map((id) => {
      const entry = baseCatalog[id]
      if (!entry) return null
      const observed = observedResolutions[id]
      if (!observed) return { ...entry }
      return {
        ...entry,
        label: `${entry.label} → ${observed.canonicalModel}`,
        canonicalId: observed.canonicalModel,
        ...(observed.contextWindow != null ? { contextWindow: observed.contextWindow } : {}),
        ...(observed.maxOutputTokens != null ? { maxOutputTokens: observed.maxOutputTokens } : {}),
      }
    })
    .filter((item): item is AgentModelInfo => Boolean(item))
}

/**
 * Resolve uma referência de modelo Claude (alias como `opus` ou identificador canônico
 * como `claude-opus-5-5`) contra a lista obtida oficialmente, distinguindo de forma estrita:
 * - `confirmed`: confirmado na lista autoritativa ou alias oficial do CLI instalado.
 * - `unknown`: descoberta falhou/parcial ou ID explícito não verificável offline no CLI.
 * - `unavailable`: lista autoritativa completa (ex.: `GET /v1/models`) confirmou ausência.
 */
export function resolveClaudeModelReference(input: {
  requestedModel: string | null | undefined
  availableModels: AgentModelInfo[]
  source: 'api' | 'catalog' | 'cache' | 'config' | 'none'
  discoveryStatus: 'complete' | 'partial' | 'failed'
  observedResolutions?: Record<string, ClaudeObservedModelResolution>
}): {
  status: AgentModelAvailability
  matchedModelId: string | null
  canonicalId: string | null
} {
  const raw = String(input.requestedModel ?? '').trim()
  if (!raw) {
    return { status: 'confirmed', matchedModelId: null, canonicalId: null }
  }
  const lower = raw.toLowerCase()
  const observed = input.observedResolutions?.[lower] ?? null

  if (input.discoveryStatus === 'failed' || input.availableModels.length === 0) {
    return {
      status: 'unknown',
      matchedModelId: null,
      canonicalId: observed?.canonicalModel ?? (isClaudeCanonicalModelId(raw) ? raw : null),
    }
  }

  // 1. Correspondência exata por ID ou por canonicalId associado
  const exact = input.availableModels.find(
    (m) =>
      m.id.toLowerCase() === lower ||
      (m.canonicalId && m.canonicalId.toLowerCase() === lower),
  )
  if (exact) {
    return {
      status: exact.availability ?? 'confirmed',
      matchedModelId: exact.id,
      canonicalId:
        exact.canonicalId ??
        observed?.canonicalModel ??
        (isClaudeCanonicalModelId(exact.id) ? exact.id : null),
    }
  }

  // 2. Correspondência de alias (ex.: `opus` -> `claude-opus-5-5` retornado por `GET /v1/models`)
  if (isClaudeOfficialAlias(lower) && (lower === 'opus' || lower === 'sonnet' || lower === 'haiku' || lower === 'fable')) {
    const familyMatches = input.availableModels.filter((m) =>
      m.id.toLowerCase().includes(`-${lower}-`) || m.id.toLowerCase().endsWith(`-${lower}`),
    )
    if (familyMatches.length > 0) {
      const preferred =
        (observed
          ? familyMatches.find((m) => m.id.toLowerCase() === observed.canonicalModel.toLowerCase())
          : null) ?? familyMatches[0]!
      return {
        status: input.discoveryStatus === 'complete' ? 'confirmed' : 'unknown',
        matchedModelId: preferred.id,
        canonicalId: preferred.id,
      }
    }
  }

  // 3. No modo CLI (`catalog`), não existe subcomando oficial de listagem remota de modelos:
  // um identificador canônico explícito (ex.: `claude-opus-5-5`) é preservado como `unknown` (não verificável offline),
  // jamais marcado falsamente como indisponível.
  if (input.source === 'catalog' || input.source === 'cache' || input.source === 'config') {
    return {
      status: 'unknown',
      matchedModelId: null,
      canonicalId: isClaudeCanonicalModelId(raw) ? raw : observed?.canonicalModel ?? null,
    }
  }

  // 4. Somente na listagem autoritativa e completa da API (`GET /v1/models`) confirmamos indisponibilidade.
  if (input.source === 'api' && input.discoveryStatus === 'complete') {
    return {
      status: 'unavailable',
      matchedModelId: null,
      canonicalId: null,
    }
  }

  return {
    status: 'unknown',
    matchedModelId: null,
    canonicalId: observed?.canonicalModel ?? (isClaudeCanonicalModelId(raw) ? raw : null),
  }
}

/**
 * Classifica o campo `total_cost_usd` retornado por `claude -p ... --output-format json`.
 * Nunca assume automaticamente que o valor é uma cobrança financeira avulsa efetiva:
 * sob assinatura Claude Pro/Max/Team/Enterprise, trata-se de estimativa equivalente de API.
 */
export function classifyClaudeCostReporting(
  totalCostUsd: number | null,
  context: {
    activeModality?: ClaudeActiveModality
    authMethod?: string | null
    subscriptionType?: string | null
    planTier?: string | null
    apiProvider?: string | null
  } = {},
): ClaudeCliCostReporting {
  const validCost =
    typeof totalCostUsd === 'number' && Number.isFinite(totalCostUsd) && totalCostUsd >= 0
      ? totalCostUsd
      : null
  const formatted = validCost != null ? `US$ ${validCost.toFixed(4)}` : null
  const plan = (context.subscriptionType || context.planTier || '').trim().toLowerCase()
  const authMethod = (context.authMethod || '').trim().toLowerCase()

  const isSubscription =
    authMethod === 'claude.ai' ||
    Boolean(plan && /^(free|pro|max|ultra|team|enterprise)/.test(plan)) ||
    (context.activeModality === 'claude_cli' && authMethod !== 'api_key')

  if (isSubscription) {
    const planLabel = plan ? `Claude ${plan.charAt(0).toUpperCase()}${plan.slice(1)}` : 'assinatura Claude'
    return {
      estimatedApiEquivalentUsd: validCost,
      billingKind: 'subscription_included_estimate',
      isDirectFinancialCharge: false,
      displayNote: formatted
        ? `Estimativa equivalente de API informada pelo CLI (${formatted}) — incluída nos limites da ${planLabel}, não representa cobrança financeira avulsa.`
        : `Uso contabilizado nos limites da ${planLabel} (sem cobrança avulsa de API).`,
    }
  }

  if (context.activeModality === 'anthropic_api' || authMethod === 'api_key') {
    return {
      estimatedApiEquivalentUsd: validCost,
      billingKind: 'api_direct_estimate',
      isDirectFinancialCharge: false,
      displayNote: formatted
        ? `Estimativa client-side de consumo na Anthropic API (${formatted}) — o faturamento oficial é apurado na fatura da Anthropic Console.`
        : 'Consumo na Anthropic API oficial (valor efetivo apurado na fatura da Anthropic Console).',
    }
  }

  return {
    estimatedApiEquivalentUsd: validCost,
    billingKind: 'unknown_estimate',
    isDirectFinancialCharge: false,
    displayNote: formatted
      ? `Valor estimado informado pelo CLI (${formatted}) — estimativa técnica, não confirmada como cobrança financeira direta.`
      : 'Custo não informado pelo provedor.',
  }
}

/**
 * Interpreta com fidelidade o JSON oficial retornado por `claude -p ... --output-format json`
 * (incluindo versão 2.1.334+: `subtype`, `is_error`, `result`, `canonicalModel`, `provider`,
 * `duration_ms`, `total_cost_usd`, `contextWindow`, `maxOutputTokens` e `modelUsage`).
 * Nunca inventa capacidades ou limites ausentes.
 */
export function parseClaudeCliExecutionJson(
  stdout: string,
  stderr = '',
  context: {
    requestedModel?: string | null
    activeModality?: ClaudeActiveModality
    authMethod?: string | null
    subscriptionType?: string | null
    planTier?: string | null
  } = {},
): ClaudeCliExecutionJsonResult {
  const combined = `${stdout || ''}\n${stderr || ''}`.trim()
  const jsonStart = combined.indexOf('{')
  const jsonEnd = combined.lastIndexOf('}')

  if (jsonStart < 0 || jsonEnd <= jsonStart) {
    return {
      ok: false,
      subtype: null,
      isError: true,
      resultText: null,
      requestedModel: context.requestedModel?.trim() || null,
      canonicalModel: null,
      provider: null,
      durationMs: null,
      durationApiMs: null,
      numTurns: null,
      sessionId: null,
      contextWindow: null,
      maxOutputTokens: null,
      costReporting: classifyClaudeCostReporting(null, context),
      parseError: combined
        ? `Resposta do CLI não contém JSON estruturado válido: ${sanitizeClaudeDiagnosticText(combined, 180)}`
        : 'Resposta vazia do Claude Code CLI.',
    }
  }

  try {
    const parsed = JSON.parse(combined.slice(jsonStart, jsonEnd + 1)) as Record<string, unknown>
    const subtype = typeof parsed.subtype === 'string' && parsed.subtype.trim() ? parsed.subtype.trim() : null
    const isError = Boolean(parsed.is_error)
    const structuredOutput =
      parsed.structured_output &&
      typeof parsed.structured_output === 'object' &&
      !Array.isArray(parsed.structured_output)
        ? (parsed.structured_output as Record<string, unknown>)
        : null
    const rawResultText = typeof parsed.result === 'string' ? parsed.result : null
    const resultText =
      rawResultText && rawResultText.trim().length > 0
        ? rawResultText
        : structuredOutput
          ? JSON.stringify(structuredOutput)
          : rawResultText

    // Suporta tanto campos diretos (2.1.334+) quanto estrutura `modelUsage` por modelo
    let canonicalModel =
      typeof parsed.canonicalModel === 'string' && parsed.canonicalModel.trim()
        ? parsed.canonicalModel.trim()
        : typeof parsed.canonical_model === 'string' && parsed.canonical_model.trim()
          ? parsed.canonical_model.trim()
          : typeof parsed.model === 'string' && parsed.model.trim()
            ? parsed.model.trim()
            : null

    let contextWindow =
      typeof parsed.contextWindow === 'number' && Number.isFinite(parsed.contextWindow)
        ? parsed.contextWindow
        : typeof parsed.context_window === 'number' && Number.isFinite(parsed.context_window)
          ? parsed.context_window
          : null

    let maxOutputTokens =
      typeof parsed.maxOutputTokens === 'number' && Number.isFinite(parsed.maxOutputTokens)
        ? parsed.maxOutputTokens
        : typeof parsed.max_output_tokens === 'number' && Number.isFinite(parsed.max_output_tokens)
          ? parsed.max_output_tokens
          : null

    if (parsed.modelUsage && typeof parsed.modelUsage === 'object' && !Array.isArray(parsed.modelUsage)) {
      const entries = Object.entries(parsed.modelUsage as Record<string, unknown>)
      if (entries.length > 0) {
        const [firstModelKey, firstUsage] = entries[0]!
        if (!canonicalModel && firstModelKey.trim()) {
          canonicalModel = firstModelKey.trim()
        }
        if (firstUsage && typeof firstUsage === 'object') {
          const usageRec = firstUsage as Record<string, unknown>
          if (contextWindow == null && typeof usageRec.contextWindow === 'number' && Number.isFinite(usageRec.contextWindow)) {
            contextWindow = usageRec.contextWindow
          }
          if (maxOutputTokens == null && typeof usageRec.maxOutputTokens === 'number' && Number.isFinite(usageRec.maxOutputTokens)) {
            maxOutputTokens = usageRec.maxOutputTokens
          }
        }
      }
    }

    const provider =
      typeof parsed.provider === 'string' && parsed.provider.trim()
        ? parsed.provider.trim()
        : typeof parsed.apiProvider === 'string' && parsed.apiProvider.trim()
          ? parsed.apiProvider.trim()
          : null

    const durationMs =
      typeof parsed.duration_ms === 'number' && Number.isFinite(parsed.duration_ms)
        ? parsed.duration_ms
        : null
    const durationApiMs =
      typeof parsed.duration_api_ms === 'number' && Number.isFinite(parsed.duration_api_ms)
        ? parsed.duration_api_ms
        : null
    const numTurns =
      typeof parsed.num_turns === 'number' && Number.isFinite(parsed.num_turns)
        ? parsed.num_turns
        : null
    const sessionId =
      typeof parsed.session_id === 'string' && parsed.session_id.trim()
        ? parsed.session_id.trim()
        : null
    const totalCostUsd =
      typeof parsed.total_cost_usd === 'number' && Number.isFinite(parsed.total_cost_usd)
        ? parsed.total_cost_usd
        : null

    const costReporting = classifyClaudeCostReporting(totalCostUsd, {
      ...context,
      apiProvider: provider,
    })

    return {
      ok: !isError && (subtype === null || subtype === 'success'),
      subtype,
      isError,
      resultText,
      structuredOutput,
      requestedModel: context.requestedModel?.trim() || null,
      canonicalModel,
      provider,
      durationMs,
      durationApiMs,
      numTurns,
      sessionId,
      contextWindow,
      maxOutputTokens,
      costReporting,
      parseError: null,
    }
  } catch (err) {
    return {
      ok: false,
      subtype: null,
      isError: true,
      resultText: null,
      requestedModel: context.requestedModel?.trim() || null,
      canonicalModel: null,
      provider: null,
      durationMs: null,
      durationApiMs: null,
      numTurns: null,
      sessionId: null,
      contextWindow: null,
      maxOutputTokens: null,
      costReporting: classifyClaudeCostReporting(null, context),
      parseError: `Falha ao interpretar JSON de execução do Claude CLI: ${sanitizeClaudeDiagnosticText(err instanceof Error ? err.message : String(err), 160)}`,
    }
  }
}

export const CLAUDE_AGENT_SDK_COMPLIANCE: ClaudeAgentSdkComplianceInfo = {
  availableInStage2: true,
  requiresApiKey: true,
  consumerOAuthAllowed: false,
  complianceNote:
    'Conforme termos oficiais da Anthropic, integrações embarcadas via Claude Agent SDK / API utilizam exclusivamente API Key do desenvolvedor/usuário ou provedor cloud oficial; assinaturas Claude Pro/Max aplicam-se apenas ao Claude Code CLI original executado localmente pelo próprio usuário.',
}

export const CLAUDE_MODALITY_COMPLIANCE_MATRIX: ClaudeModalityComplianceMatrix = {
  localUserCli: {
    allowedForPersonalLocalUse: true,
    oauthTokenExtractionForbidden: true,
    note: 'A. Claude Code CLI original local: o usuário autentica sua própria conta diretamente no CLI oficial. O Atlas nunca extrai, armazena ou reutiliza tokens OAuth nem contorna limites de assinatura.',
  },
  embeddedApiOrSdk: {
    requiresApiKey: true,
    consumerOAuthAllowed: false,
    note: 'B. Integração embarcada via Claude Agent SDK ou Anthropic API: requer ANTHROPIC_API_KEY oficial (armazenada cifrada via DPAPI). Proibido intermediar login OAuth de assinatura consumer.',
  },
  externalCloudProviders: {
    supported: ['bedrock', 'vertex', 'foundry'],
    note: 'C. Provedores cloud externos oficialmente suportados pela Anthropic (Amazon Bedrock, Google Cloud Vertex AI e Microsoft Azure Foundry) com credenciais corporativas próprias.',
  },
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
      planTier: null,
      storedClaudeAiLogin: false,
      loginExpiresAt: null,
      envApiKeyOverrideRisk: false,
      parseStatus: 'empty',
    },
    apiConfigured: false,
    apiValidated: false,
    apiKeyStorageMode: 'absent',
    apiKeyMaskedHint: null,
    agentSdk: { ...CLAUDE_AGENT_SDK_COMPLIANCE },
    complianceMatrix: {
      localUserCli: { ...CLAUDE_MODALITY_COMPLIANCE_MATRIX.localUserCli },
      embeddedApiOrSdk: { ...CLAUDE_MODALITY_COMPLIANCE_MATRIX.embeddedApiOrSdk },
      externalCloudProviders: {
        ...CLAUDE_MODALITY_COMPLIANCE_MATRIX.externalCloudProviders,
        supported: [...CLAUDE_MODALITY_COMPLIANCE_MATRIX.externalCloudProviders.supported],
      },
    },
    externalProviders: {
      bedrockConfigured: false,
      vertexConfigured: false,
      foundryConfigured: false,
      detectedProvider: null,
    },
    authorization: {
      authenticationValid: false,
      atlasExecutionAuthorized: false,
      requiresExplicitUserAuthorization: true,
      modalityCategory: 'none',
      paidApiFallbackBlocked: false,
      summary: 'Aguardando verificação local do provedor Claude (sem chamadas pagas).',
    },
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
      supportsStrictMcpConfig: false,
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
      mcpProbeOk: false,
      mcpProbeWarning: null,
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
    diagnostics: [],
    diagnosticError: null,
    observedModelResolutions: {},
    message: 'Verificando Claude...',
    lastCheckedAt: new Date().toISOString(),
  }
}
