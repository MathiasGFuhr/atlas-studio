/**
 * Modelos gratuitos: contratos compartilhados.
 * Provedores e modelos aprovados ficam neste arquivo e só mudam com revisão.
 */

export const AI_PROVIDER_IDS = ['groq', 'cerebras', 'google', 'sambanova', 'cloudflare', 'mistral', 'openrouter'] as const
export type AiProviderId = (typeof AI_PROVIDER_IDS)[number]
export type AiDataClass = 'public' | 'internal' | 'confidential'
export type AiTaskId = 'provider.test' | 'editor.chat' | 'editor.tool_step'

/** Ordem padrão de rodízio automático quando um provedor gratuito atinge limite/pausa. */
export const AI_AUTO_ROTATION_ORDER: readonly AiProviderId[] = [
  'groq',
  'cerebras',
  'google',
  'sambanova',
  'cloudflare',
  'mistral',
  'openrouter',
]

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

export interface AiEditorModelSpec {
  id: string
  label: string
  supportsTools: boolean
  supportsVision: boolean
  recommended?: boolean
}

export interface AiProviderSpec {
  id: AiProviderId
  name: string
  /** True para provedores OpenAI-compatible chamados diretamente pelo serviço local (fora do catálogo FreeLLMAPI). */
  direct?: boolean
  models: readonly string[]
  testModel: string
  defaultEditorModel: string
  visionModels: readonly string[]
  editorModels: readonly AiEditorModelSpec[]
  allowedClasses: readonly AiDataClass[]
  keyUrl: string
  privacyUrl: string
  privacyNote: string
  keyHelp: string
}

export const AI_PROVIDERS: Readonly<Record<AiProviderId, AiProviderSpec>> = {
  groq: {
    id: 'groq',
    name: 'Groq',
    models: ['qwen/qwen3.8-27b', 'openai/gpt-oss-120b', 'openai/gpt-oss-20b'],
    testModel: 'openai/gpt-oss-20b',
    defaultEditorModel: 'qwen/qwen3.8-27b',
    visionModels: ['qwen/qwen3.8-27b'],
    editorModels: [
      { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (Visão + Ferramentas · Padrão)', supportsTools: true, supportsVision: true, recommended: true },
      { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (Ferramentas)', supportsTools: true, supportsVision: false },
      { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (Rápido)', supportsTools: true, supportsVision: false },
    ],
    allowedClasses: ['public', 'internal'],
    keyUrl: 'https://console.groq.com/keys',
    privacyUrl: 'https://console.groq.com/settings/data-controls',
    privacyNote: 'Não treina com seus dados por padrão (retenção opcional até 30 dias para falha/abuso).',
    keyHelp: 'No console da Groq, abra API Keys e crie uma chave gratuita (começa com "gsk_").',
  },
  cerebras: {
    id: 'cerebras',
    name: 'Cerebras',
    direct: true,
    models: ['qwen-3.8-27b', 'gpt-oss-120b'],
    testModel: 'gpt-oss-120b',
    defaultEditorModel: 'qwen-3.8-27b',
    visionModels: ['qwen-3.8-27b'],
    editorModels: [
      { id: 'qwen-3.8-27b', label: 'Qwen 3.8 27B (Ultra-rápido · Visão + Ferramentas · Padrão)', supportsTools: true, supportsVision: true, recommended: true },
      { id: 'gpt-oss-120b', label: 'GPT-OSS 120B (Ultra-rápido · Ferramentas)', supportsTools: true, supportsVision: false },
    ],
    allowedClasses: ['public', 'internal'],
    keyUrl: 'https://cloud.cerebras.ai/',
    privacyUrl: 'https://www.cerebras.ai/privacy-policy',
    privacyNote: 'Zero Data Retention por padrão e não treina com seus prompts nem respostas.',
    keyHelp: 'No painel da Cerebras Cloud (plano gratuito, sem cartão), abra API Keys e gere uma chave (começa com "csk-").',
  },
  sambanova: {
    id: 'sambanova',
    name: 'SambaNova',
    direct: true,
    models: ['gemma-4-31B-it', 'gpt-oss-120b', 'GLM-5.3', 'MiniMax-M3.1-Flash'],
    testModel: 'gpt-oss-120b',
    defaultEditorModel: 'gemma-4-31B-it',
    visionModels: ['gemma-4-31B-it', 'GLM-5.3', 'MiniMax-M3.1-Flash'],
    editorModels: [
      { id: 'gemma-4-31B-it', label: 'Gemma 4 31B (Visão + Ferramentas · Padrão)', supportsTools: true, supportsVision: true, recommended: true },
      { id: 'GLM-5.3', label: 'GLM 5.3 (1M ctx · Visão + Ferramentas)', supportsTools: true, supportsVision: true },
      { id: 'MiniMax-M3.1-Flash', label: 'MiniMax M3.1 Flash (1M ctx · Visão + Ferramentas)', supportsTools: true, supportsVision: true },
      { id: 'gpt-oss-120b', label: 'GPT-OSS 120B (Ferramentas)', supportsTools: true, supportsVision: false },
    ],
    allowedClasses: ['public', 'internal'],
    keyUrl: 'https://cloud.sambanova.ai/apis',
    privacyUrl: 'https://sambanova.ai/privacy-policy',
    privacyNote: 'Zero Data Retention para inferência e não usa seus prompts ou respostas para treinamento.',
    keyHelp: 'No portal SambaNova Cloud (plano gratuito, sem cartão), abra APIs e crie uma API key.',
  },
  cloudflare: {
    id: 'cloudflare',
    name: 'Cloudflare',
    models: [
      '@cf/qwen/qwen3.8-27b',
      '@cf/openai/gpt-oss-120b',
      '@cf/meta/llama-4-scout-17b-16e-instruct',
      '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
      '@cf/qwen/qwen2.5-coder-32b-instruct',
      '@cf/mistralai/mistral-small-3.1-24b-instruct',
      '@cf/openai/gpt-oss-20b',
    ],
    testModel: '@cf/openai/gpt-oss-20b',
    defaultEditorModel: '@cf/qwen/qwen3.8-27b',
    visionModels: ['@cf/qwen/qwen3.8-27b', '@cf/mistralai/mistral-small-3.1-24b-instruct'],
    editorModels: [
      { id: '@cf/qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (Visão + Ferramentas · Padrão)', supportsTools: true, supportsVision: true, recommended: true },
      { id: '@cf/openai/gpt-oss-120b', label: 'GPT-OSS 120B (Ferramentas)', supportsTools: true, supportsVision: false },
      { id: '@cf/meta/llama-4-scout-17b-16e-instruct', label: 'Llama 4 Scout 17B (128K ctx · Ferramentas)', supportsTools: true, supportsVision: false },
      { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', label: 'Llama 3.3 70B Fast (Ferramentas)', supportsTools: true, supportsVision: false },
      { id: '@cf/qwen/qwen2.5-coder-32b-instruct', label: 'Qwen 2.5 Coder 32B (Código · Ferramentas)', supportsTools: true, supportsVision: false },
      { id: '@cf/mistralai/mistral-small-3.1-24b-instruct', label: 'Mistral Small 3.1 24B (Visão + Ferramentas)', supportsTools: true, supportsVision: true },
      { id: '@cf/openai/gpt-oss-20b', label: 'GPT-OSS 20B (Rápido)', supportsTools: true, supportsVision: false },
    ],
    allowedClasses: ['public', 'internal'],
    keyUrl: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai',
    privacyUrl: 'https://developers.cloudflare.com/workers-ai/platform/data-usage/',
    privacyNote: 'Declara não treinar com seu conteúdo (cota grátis de 10 mil neurons/dia).',
    keyHelp: 'No painel, abra Workers AI, Use REST API e crie o token. O ID da conta aparece no mesmo lugar.',
  },
  google: {
    id: 'google',
    name: 'Google Gemini',
    models: [
      'gemini-3.8-flash',
      'gemini-3.7-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
    ],
    testModel: 'gemini-3.5-flash-lite',
    defaultEditorModel: 'gemini-3.8-flash',
    visionModels: [
      'gemini-3.8-flash',
      'gemini-3.7-flash',
      'gemini-3.6-flash',
      'gemini-3.5-flash',
      'gemini-3.5-flash-lite',
    ],
    editorModels: [
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (1M ctx · Visão + Ferramentas · Padrão)', supportsTools: true, supportsVision: true, recommended: true },
      { id: 'gemini-3.7-flash', label: 'Gemini 3.7 Flash (Visão + Ferramentas)', supportsTools: true, supportsVision: true },
      { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash (Visão + Ferramentas)', supportsTools: true, supportsVision: true },
      { id: 'gemini-3.5-flash', label: 'Gemini 3.5 Flash (Visão + Ferramentas)', supportsTools: true, supportsVision: true },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (Rápido · Visão)', supportsTools: true, supportsVision: true },
    ],
    allowedClasses: ['public', 'internal'],
    keyUrl: 'https://aistudio.google.com/apikey',
    privacyUrl: 'https://ai.google.dev/gemini-api/terms',
    privacyNote: 'Atenção: no plano gratuito do AI Studio, o Google pode usar envios para melhorar produtos.',
    keyHelp: 'Abra o Google AI Studio sem faturamento ativo e clique em Create API key (começa com "AIza").',
  },
  mistral: {
    id: 'mistral',
    name: 'Mistral',
    models: [
      'mistral-large-4',
      'codestral-latest',
      'mistral-code-latest',
      'ministral-14b-2512',
      'ministral-8b-latest',
    ],
    testModel: 'ministral-8b-latest',
    defaultEditorModel: 'mistral-large-4',
    visionModels: ['mistral-large-4', 'ministral-14b-2512'],
    editorModels: [
      { id: 'mistral-large-4', label: 'Mistral Large 4 (1M ctx · Visão + Ferramentas · Padrão)', supportsTools: true, supportsVision: true, recommended: true },
      { id: 'codestral-latest', label: 'Codestral (256K ctx · Código + Ferramentas)', supportsTools: true, supportsVision: false },
      { id: 'mistral-code-latest', label: 'Mistral Code (Ótimo para Code Lab)', supportsTools: true, supportsVision: false },
      { id: 'ministral-14b-2512', label: 'Ministral 14B (Visão + Ferramentas)', supportsTools: true, supportsVision: true },
      { id: 'ministral-8b-latest', label: 'Ministral 8B (Rápido)', supportsTools: true, supportsVision: false },
    ],
    allowedClasses: ['public', 'internal'],
    keyUrl: 'https://console.mistral.ai/api-keys/',
    privacyUrl: 'https://legal.mistral.ai/terms',
    privacyNote: 'Atenção: no plano gratuito Experiment, a Mistral pode usar envios para treinamento.',
    keyHelp: 'No console da Mistral, ative o plano gratuito Experiment (sem cartão) e crie uma API key.',
  },
  openrouter: {
    id: 'openrouter',
    name: 'OpenRouter',
    models: [
      'nvidia/nemotron-3-ultra-550b-a55b:free',
      'nvidia/nemotron-3.5-lightning:free',
    ],
    testModel: 'nvidia/nemotron-3.5-lightning:free',
    defaultEditorModel: 'nvidia/nemotron-3-ultra-550b-a55b:free',
    visionModels: [],
    editorModels: [
      { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'Nemotron 3 Ultra 550B :free (1M ctx · Ferramentas · Padrão)', supportsTools: true, supportsVision: false, recommended: true },
      { id: 'nvidia/nemotron-3.5-lightning:free', label: 'Nemotron 3.5 Lightning :free (Rápido)', supportsTools: true, supportsVision: false },
    ],
    allowedClasses: ['public', 'internal'],
    keyUrl: 'https://openrouter.ai/settings/keys',
    privacyUrl: 'https://openrouter.ai/settings/privacy',
    privacyNote: 'Usa somente modelos :free (50 pedidos/dia); privacidade conforme o provedor do modelo.',
    keyHelp: 'No OpenRouter, crie uma chave sem adicionar créditos (começa com "sk-or-v1-").',
  },
}

export const AI_LIMITS = {
  dailyRequests: 50,
  defaultPauseMs: 15 * 60_000,
  usageRetentionDays: 90,
  idleStopMs: 10 * 60_000,
  catalogMaxAgeMs: 24 * 60 * 60_000,
  requestTimeoutMs: 60_000,
  editorRequestTimeoutMs: 90_000,
} as const

export interface AiUsageEntry {
  id: string
  createdAt: string
  taskId: AiTaskId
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
  | { provider: 'cerebras'; apiKey: string; noBillingConfirmed: boolean }
  | { provider: 'sambanova'; apiKey: string; noBillingConfirmed: boolean }
  | { provider: 'cloudflare'; accountId: string; apiKey: string; noBillingConfirmed: boolean }
  | { provider: 'google'; apiKey: string; noBillingConfirmed: boolean }
  | { provider: 'mistral'; apiKey: string; noBillingConfirmed: boolean }
  | { provider: 'openrouter'; apiKey: string; noBillingConfirmed: boolean }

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
  privacyNote?: string
  keyHelp?: string
}

export interface AiModelsSnapshot {
  enabled: boolean
  /** Quando true, ao vencer o limite diário ou pausar um provedor gratuito, o Atlas segue automaticamente no próximo conectado. */
  autoRotate?: boolean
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

export function modelSupportsVision(provider: AiProviderId, model: string): boolean {
  return AI_PROVIDERS[provider].visionModels.includes(model)
}

export function describeAiReason(code: AiReasonCode): string {
  return REASONS[code]
}
