/**
 * Modelos gratuitos: contratos da fase 1.
 * Provedores e modelos aprovados ficam neste arquivo e só mudam com revisão.
 */

export const AI_PROVIDER_IDS = ['groq', 'cloudflare'] as const
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number]
export type AiDataClass = 'public' | 'internal' | 'confidential'

export type AiBlockCode =
  | 'disabled'
  | 'provider_not_approved'
  | 'key_missing'
  | 'key_rejected'
  | 'billing_unconfirmed'
  | 'data_class_not_allowed'
  | 'attachments_not_allowed'
  | 'model_not_approved'
  | 'catalog_missing'
  | 'model_unavailable'
  | 'cost_not_free'
  | 'daily_limit'
  | 'paused'
export type AiFailureCode =
  | 'key_refused'
  | 'access_denied'
  | 'rate_limited'
  | 'provider_error'
  | 'service_unavailable'
  | 'timeout'
  | 'invalid_response'
export type AiReasonCode = AiBlockCode | AiFailureCode | 'unexpected_provider'
export type AiOutcome = 'ok' | 'failed' | 'blocked' | 'diverted'

export interface AiProviderSpec {
  id: AiProviderId
  name: string
  models: readonly string[]
  testModel: string
  allowedClasses: readonly AiDataClass[]
  keyUrl: string
  privacyUrl: string
}

export const AI_PROVIDERS: Readonly<Record<AiProviderId, AiProviderSpec>> = {
  groq: {
    id: 'groq',
    name: 'Groq',
    models: ['openai/gpt-oss-20b'],
    testModel: 'openai/gpt-oss-20b',
    allowedClasses: ['public', 'internal'],
    keyUrl: 'https://console.groq.com/keys',
    privacyUrl: 'https://console.groq.com/settings/data-controls',
  },
  cloudflare: {
    id: 'cloudflare',
    name: 'Cloudflare',
    models: ['@cf/openai/gpt-oss-20b'],
    testModel: '@cf/openai/gpt-oss-20b',
    allowedClasses: ['public', 'internal'],
    keyUrl: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai',
    privacyUrl: 'https://developers.cloudflare.com/workers-ai/platform/data-usage/',
  },
}

export const AI_LIMITS = {
  dailyRequests: 50,
  defaultPauseMs: 15 * 60_000,
  usageRetentionDays: 90,
  idleStopMs: 10 * 60_000,
  catalogMaxAgeMs: 24 * 60 * 60_000,
  requestTimeoutMs: 60_000,
} as const

export interface AiUsageEntry {
  id: string
  createdAt: string
  taskId: 'provider.test'
  provider: string
  requestedModel: string
  servedBy: string | null
  dataClass: AiDataClass
  outcome: AiOutcome
  reasonCode: AiReasonCode | null
  inputTokens: number | null
  outputTokens: number | null
  durationMs: number | null
  costClass: 'free_metered' | 'unknown'
}

export type SaveKeyInput =
  | { provider: 'groq'; apiKey: string; noBillingConfirmed: boolean }
  | { provider: 'cloudflare'; accountId: string; apiKey: string; noBillingConfirmed: boolean }

export interface AiProviderState {
  noBillingConfirmed: boolean
  keyRejected: boolean
  pausedUntil: number | null
  lastOkAt: string | null
  lastFailure: AiFailureCode | null
}

export interface AiCatalogInfo {
  version: string | null
  syncedAt: string | null
}

export type AiProviderStatus = 'no_key' | 'key_saved' | 'connected' | 'key_refused' | 'paused' | 'unavailable'

export interface AiProviderView {
  id: AiProviderId
  name: string
  status: AiProviderStatus
  keyHint: string | null
  usedToday: number
  dailyLimit: number
  pausedUntil: string | null
  allowedClasses: AiDataClass[]
  keyUrl: string
  privacyUrl: string
}

export interface AiModelsSnapshot {
  enabled: boolean
  encryptionAvailable: boolean
  providers: AiProviderView[]
  catalog: AiCatalogInfo
}

export interface AiTestResult {
  outcome: AiOutcome
  reasonCode: AiReasonCode | null
  message: string
  snapshot: AiModelsSnapshot
}

const REASONS: Readonly<Record<AiReasonCode, string>> = {
  disabled: 'desligado',
  provider_not_approved: 'provedor não aprovado',
  key_missing: 'sem chave',
  key_rejected: 'chave recusada antes; troque a chave',
  billing_unconfirmed: 'falta confirmar que a conta não tem cobrança',
  data_class_not_allowed: 'conteúdo não permitido neste provedor',
  attachments_not_allowed: 'imagem e áudio não são permitidos',
  model_not_approved: 'modelo não aprovado',
  catalog_missing: 'catálogo de modelos não foi obtido; verifique a internet',
  model_unavailable: 'modelo fora do catálogo do provedor',
  cost_not_free: 'uso gratuito não comprovado',
  daily_limit: 'limite diário do Atlas atingido',
  paused: 'provedor em pausa por limite',
  key_refused: 'o provedor recusou a chave',
  access_denied: 'a chave não tem permissão para este modelo',
  rate_limited: 'limite do provedor atingido',
  provider_error: 'o provedor não conseguiu responder',
  service_unavailable: 'serviço local indisponível',
  timeout: 'o provedor demorou demais',
  invalid_response: 'resposta vazia ou inválida',
  unexpected_provider: 'outro provedor respondeu; modelos gratuitos desligados',
}

export function isAiProviderId(value: unknown): value is AiProviderId {
  return (AI_PROVIDER_IDS as readonly unknown[]).includes(value)
}

export function describeAiReason(code: AiReasonCode): string {
  return REASONS[code]
}
