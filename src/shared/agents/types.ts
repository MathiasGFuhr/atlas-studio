export type AgentProviderId = 'codex' | 'antigravity' | 'claude'

export type AgentModelSource = 'app-server' | 'cli' | 'api' | 'catalog' | 'config' | 'cache' | 'none'

export type AgentModelAvailability = 'confirmed' | 'unknown' | 'unavailable'

export type AgentModelDiscoveryStatus = 'complete' | 'partial' | 'failed'

export interface AgentModelInfo {
  id: string
  label: string
  description?: string
  reasoningEfforts?: AgentReasoningEffort[]
  /** Modalidades declaradas pelo catálogo do CLI, se existirem. */
  inputModalities?: Array<'text' | 'image' | 'audio' | 'video'>
  /** Estado de verificação real do modelo (confirmado, desconhecido/não verificável ou indisponível). */
  availability?: AgentModelAvailability
  /** Identificador canônico observado oficialmente para um alias (ex.: opus -> claude-opus-5-5). */
  canonicalId?: string | null
  /** True quando o item representa um alias oficial do CLI (ex.: opus, sonnet, haiku). */
  isAlias?: boolean
  /** Informados apenas quando retornados oficialmente pelo CLI/API (nunca inventados). */
  contextWindow?: number | null
  maxOutputTokens?: number | null
}

export interface AgentReasoningEffort {
  id: string
  label: string
}

export interface AgentModelSnapshot {
  provider: AgentProviderId
  version: string | null
  models: AgentModelInfo[]
  currentModel: string | null
  currentReasoningEffort: string | null
  reasoningEfforts: AgentReasoningEffort[]
  supportsReasoningEffort: boolean
  configuredModelMissing: boolean
  /** Distingue modelo confirmado, não verificável/desconhecido (ex.: falha de descoberta) e indisponível real. */
  configuredModelStatus?: AgentModelAvailability
  /** Identificador canônico resolvido para o modelo configurado, quando conhecido oficialmente. */
  configuredModelCanonicalId?: string | null
  /** Resultado global da descoberta: completa, parcial ou falha. */
  discoveryStatus?: AgentModelDiscoveryStatus
  officialFallback: string | null
  officialFallbackMessage: string | null
  error: string | null
  source: AgentModelSource
  discoveredAt: string
  fromCache: boolean
}

export interface AgentModelsBundle {
  codex: AgentModelSnapshot
  antigravity: AgentModelSnapshot
  claude?: AgentModelSnapshot
}

export interface AgentRunConfig {
  model: string | null
  effort: string | null
  usedModelOverride: boolean
  usedEffortOverride: boolean
}
