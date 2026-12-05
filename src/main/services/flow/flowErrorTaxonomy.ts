/**
 * Taxonomia única de falhas do Google Flow / FlowPilot para todas as filas do Atlas.
 *
 * Objetivo: decidir de forma consistente, em um só lugar, se uma falha
 *  - é de INFRAESTRUTURA (nunca consome tentativa artística; retentativa automática com backoff adaptativo),
 *  - exige RECONCILIAÇÃO antes de qualquer reenvio (o Google pode ter aceitado o pedido),
 *  - é de QUALIDADE (consome tentativa de regeneração controlada),
 *  - ou é PERMANENTE (não repetir; apresentar o bloqueador exato, sem travar outras produções).
 *
 * Os códigos já existentes no Atlas (FlowReferenceGenerationService, FlowSceneAndBrollService, FlowPilot)
 * são mapeados aqui; nenhum código antigo deixa de existir.
 */

export type FlowErrorCategory =
  | 'session_busy'
  | 'provider_transient'
  | 'connection_failure'
  | 'timeout'
  | 'rate_limit'
  | 'upload_failure'
  | 'download_failure'
  | 'temporarily_unavailable'
  | 'remote_result_uncertain'
  | 'result_missing'
  | 'qc_rejection'
  | 'qc_evaluator_failure'
  | 'auth_error'
  | 'model_unavailable'
  | 'invalid_request'
  | 'permanent_provider_restriction'
  | 'unknown'

export interface FlowErrorClassification {
  category: FlowErrorCategory
  /** Falha de infraestrutura: repetir automaticamente sem consumir tentativa artística. */
  infrastructure: boolean
  /** Antes de reenviar é obrigatório reconciliar o job remoto (pode existir mídia aceita/cobrada). */
  requiresReconciliation: boolean
  /** Consome uma tentativa de regeneração artística (somente reprovação de qualidade real). */
  consumesArtisticAttempt: boolean
  /** Falha técnica que, se persistir, conta como tentativa técnica limitada (nunca infinita). */
  consumesTechnicalAttempt: boolean
  /** Nunca repetir automaticamente: exige ação do usuário/ajuste do pedido. */
  permanent: boolean
  /**
   * Escopo do efeito: 'item' (só este alvo), 'provider' (todo o provedor deve esfriar/pausar:
   * conta, sessão, rate limit), nunca bloqueia outras produções em outros provedores.
   */
  scope: 'item' | 'provider'
  /** Mensagem curta para a interface. */
  userLabel: string
}

const CODE_TO_CATEGORY: Record<string, FlowErrorCategory> = {
  // Sessão compartilhada ocupada (job de outra produção/perfil): nada foi enviado.
  FLOW_SESSION_BUSY: 'session_busy',
  FLOW_CHROME_SESSION_BUSY: 'session_busy',
  JOB_RUNNING: 'session_busy',
  // Instabilidades transitórias do provedor antes do envio.
  FLOW_SELFTEST_TRANSIENT_ERROR: 'provider_transient',
  MODELS_NOT_READY_TRANSIENT: 'provider_transient',
  FLOW_GENERATION_FAILED: 'provider_transient',
  FLOW_REMOTE_JOB_FAILED: 'provider_transient',
  FLOWPILOT_SUBMIT_FAILED: 'provider_transient',
  UPLOAD_RIGHTS_NOT_ACCEPTED: 'provider_transient',
  // Transporte.
  FLOW_TRANSPORT_ERROR: 'connection_failure',
  ECONNREFUSED: 'connection_failure',
  ECONNRESET: 'connection_failure',
  // Serviço indisponível (FlowPilot fora do ar / reiniciando).
  FLOWPILOT_SERVICE_UNAVAILABLE: 'temporarily_unavailable',
  FLOWPILOT_START_FAILED: 'temporarily_unavailable',
  // Rate limit / atividade incomum.
  FLOW_RATE_LIMITED: 'rate_limit',
  RATE_LIMITED: 'rate_limit',
  // Timeouts APÓS o envio: o Google pode ter aceitado o pedido → reconciliar antes de reenviar.
  FLOWPILOT_POLL_TIMEOUT: 'remote_result_uncertain',
  POLL_TIMEOUT: 'remote_result_uncertain',
  FLOW_POLL_TIMEOUT: 'remote_result_uncertain',
  FLOW_VIDEO_POLL_TIMEOUT: 'remote_result_uncertain',
  GENERATION_TIMEOUT: 'remote_result_uncertain',
  SUBMIT_TRANSPORT_TIMEOUT: 'remote_result_uncertain',
  SUBMIT_TRANSPORT_ERROR: 'remote_result_uncertain',
  TRANSPORT_TIMEOUT_RECONCILE_FIRST: 'remote_result_uncertain',
  FLOW_REMOTE_RESULT_UNCERTAIN: 'remote_result_uncertain',
  // Timeout ANTES do envio (preflight lento): seguro repetir.
  FLOW_PREFLIGHT_TIMEOUT: 'timeout',
  FLOW_PROVIDER_TIMEOUT: 'timeout',
  CONTROL_OP_TIMEOUT: 'timeout',
  // Upload de ingredientes.
  FLOW_INGREDIENTS_ATTACHMENT_FAILED: 'upload_failure',
  REFERENCES_NOT_ATTACHED: 'upload_failure',
  FLOW_UPLOAD_FAILED: 'upload_failure',
  // Download: a mídia existe remotamente → baixar de novo, nunca regenerar.
  DOWNLOAD_FAILED: 'download_failure',
  FLOW_DOWNLOAD_FAILED: 'download_failure',
  // Resultado comprovadamente inexistente (reconciliação provou que nada foi produzido).
  FLOW_REMOTE_JOB_CONFIRMED_NOT_FOUND: 'result_missing',
  RECONCILED_INTERRUPTED_JOB_NO_MEDIA: 'result_missing',
  GENERATED_MEDIA_MISSING: 'result_missing',
  REAL_GENERATION_NOT_EXECUTED: 'result_missing',
  // Qualidade.
  QC_REJECTED: 'qc_rejection',
  QC_EVALUATOR_FAILED: 'qc_evaluator_failure',
  QC_ERROR: 'qc_evaluator_failure',
  // Autenticação.
  FLOW_SESSION_NOT_AUTHENTICATED: 'auth_error',
  NOT_AUTHENTICATED: 'auth_error',
  AUTH_EXPIRED: 'auth_error',
  // Modelo.
  FLOW_IMAGE_MODEL_UNAVAILABLE: 'model_unavailable',
  FLOW_VIDEO_MODEL_UNAVAILABLE: 'model_unavailable',
  OPTION_NOT_AVAILABLE: 'model_unavailable',
  // Pedido inválido.
  FLOWPILOT_SUBMIT_REJECTED: 'invalid_request',
  UPSTREAM_SOURCE_HASH_MISMATCH: 'invalid_request',
  DEPENDENCY_NOT_READY: 'invalid_request',
  UPSTREAM_NOT_APPROVED: 'invalid_request',
  UPSTREAM_NOT_GENERATED: 'invalid_request',
  MANDATORY_ARTIST_REFERENCE_MISSING: 'invalid_request',
  TEXT_ONLY_PERFORMANCE_GENERATION_FORBIDDEN: 'invalid_request',
  // Restrições permanentes informadas pelo próprio provedor (nunca contornar; nunca trocar modalidade em silêncio).
  FREE_MODALITY_UNAVAILABLE: 'permanent_provider_restriction',
  FREE_MODALITY_BECAME_PAID: 'permanent_provider_restriction',
  FLOW_INSUFFICIENT_CREDITS: 'permanent_provider_restriction',
  FLOW_PLAN_BENEFIT_EXHAUSTED: 'permanent_provider_restriction',
  INSUFFICIENT_PROVIDER_BALANCE: 'permanent_provider_restriction',
  PROVIDER_FLOW_BALANCE_INSUFFICIENT: 'permanent_provider_restriction',
  CREDITS_OVER_JOB_LIMIT: 'permanent_provider_restriction',
  FLOW_QUOTA_OR_LIMIT_REACHED: 'rate_limit',
  FLOWPILOT_INCOMPATIBILITY_DETECTED: 'permanent_provider_restriction',
  FLOW_COMPAT_BLOCKED_PERSISTENT: 'permanent_provider_restriction',
  GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE: 'permanent_provider_restriction',
  FLOW_CONTENT_POLICY_BLOCKED: 'permanent_provider_restriction',
}

const CATEGORY_PROFILE: Record<
  FlowErrorCategory,
  Omit<FlowErrorClassification, 'category'>
> = {
  session_busy: {
    infrastructure: true,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: false,
    scope: 'provider',
    userLabel: 'Sessão do Google Flow ocupada — aguardando provedor',
  },
  provider_transient: {
    infrastructure: true,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: true,
    permanent: false,
    scope: 'item',
    userLabel: 'Erro temporário do provedor — nova tentativa automática',
  },
  connection_failure: {
    infrastructure: true,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: false,
    scope: 'provider',
    userLabel: 'Falha de conexão com o FlowPilot — retomada automática',
  },
  timeout: {
    infrastructure: true,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: false,
    scope: 'item',
    userLabel: 'Tempo esgotado antes do envio — nova tentativa automática',
  },
  rate_limit: {
    infrastructure: true,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: false,
    scope: 'provider',
    userLabel: 'Limite de uso do Google Flow — esfriando antes de retomar',
  },
  upload_failure: {
    infrastructure: true,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: true,
    permanent: false,
    scope: 'item',
    userLabel: 'Falha no upload dos ingredientes — nova tentativa automática',
  },
  download_failure: {
    infrastructure: true,
    requiresReconciliation: true,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: false,
    scope: 'item',
    userLabel: 'Falha no download — recuperando a mídia já gerada',
  },
  temporarily_unavailable: {
    infrastructure: true,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: false,
    scope: 'provider',
    userLabel: 'FlowPilot temporariamente indisponível — aguardando retomada automática',
  },
  remote_result_uncertain: {
    infrastructure: true,
    requiresReconciliation: true,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: false,
    scope: 'item',
    userLabel: 'Resultado remoto incerto — reconciliação pendente (sem reenvio)',
  },
  result_missing: {
    infrastructure: true,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: true,
    permanent: false,
    scope: 'item',
    userLabel: 'Resultado inexistente comprovado — nova tentativa permitida',
  },
  qc_rejection: {
    infrastructure: false,
    requiresReconciliation: false,
    consumesArtisticAttempt: true,
    consumesTechnicalAttempt: false,
    permanent: false,
    scope: 'item',
    userLabel: 'Reprovada no controle de qualidade — corrigindo e regenerando',
  },
  qc_evaluator_failure: {
    infrastructure: true,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: false,
    scope: 'item',
    userLabel: 'Avaliador de qualidade indisponível — reavaliando sem regenerar',
  },
  auth_error: {
    infrastructure: false,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: true,
    scope: 'provider',
    userLabel: 'Conta do Google Flow desconectada — reconecte para continuar',
  },
  model_unavailable: {
    infrastructure: false,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: true,
    scope: 'provider',
    userLabel: 'Modelo escolhido indisponível na conta — selecione outro modelo',
  },
  invalid_request: {
    infrastructure: false,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: true,
    scope: 'item',
    userLabel: 'Pedido inválido — corrija o item para continuar',
  },
  permanent_provider_restriction: {
    infrastructure: false,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: false,
    permanent: true,
    scope: 'provider',
    userLabel: 'Restrição permanente do provedor — bloqueador exibido',
  },
  unknown: {
    infrastructure: false,
    requiresReconciliation: false,
    consumesArtisticAttempt: false,
    consumesTechnicalAttempt: true,
    permanent: false,
    scope: 'item',
    userLabel: 'Falha técnica — nova tentativa limitada',
  },
}

/** Extrai um código no formato `[CODIGO] mensagem` ou `CODIGO: mensagem`. */
export function extractFlowErrorCode(text: string | null | undefined): string | null {
  const raw = String(text ?? '')
  const bracket = /^\s*\[([A-Z][A-Z0-9_]{2,})\]/.exec(raw)
  if (bracket) return bracket[1]!
  const prefix = /^\s*([A-Z][A-Z0-9_]{2,}):/.exec(raw)
  return prefix ? prefix[1]! : null
}

function categoryFromMessage(message: string): FlowErrorCategory | null {
  const m = message.toLowerCase()
  if (!m) return null
  if (/job_running|a job is using flow|sess[aã]o (do flow )?ocupada|session busy/.test(m)) return 'session_busy'
  if (/\b429\b|rate.?limit|unusual activity|too many requests|atividade incomum|usage limit|daily limit|quota exceeded|limite de uso|limite atingido/.test(m)) return 'rate_limit'
  if (/insufficient credits|not enough credits|out of credits|saldo insuficiente|sem cr[eé]ditos|plan benefit exhausted|benef[ií]cio do plano esgotado|tier limit reached/.test(m)) return 'permanent_provider_restriction'
  if (/econnrefused|econnreset|socket hang up|fetch failed|network error|enotfound/.test(m)) return 'connection_failure'
  if (/operation was aborted|aborterror|signal is aborted|request aborted|control_op_timeout/.test(m)) return 'timeout'
  if (/not authenticated|sign.?in required|n[aã]o autenticad|login required|auth_expired/.test(m)) return 'auth_error'
  if (/policy|unsafe|safety|violat|bloqueado por pol[ií]tica/.test(m)) return 'permanent_provider_restriction'
  if (/references_not_attached|upload (failed|falhou)|falha (no|de) upload/.test(m)) return 'upload_failure'
  if (/download/.test(m) && /(fail|falh|timeout|erro)/.test(m)) return 'download_failure'
  if (/generation_timeout|poll.?timeout|timed? ?out|tempo esgotado|timeout/.test(m)) return 'remote_result_uncertain'
  if (/service unavailable|indispon[ií]vel|\b503\b|\b502\b/.test(m)) return 'temporarily_unavailable'
  return null
}

/**
 * Glitches transitórios de controles da interface do Google Flow (popover de modo/proporção/outputs
 * ou modal de anexar mídia não abriu) não significam que o modelo de IA deixou de existir na conta.
 */
export function isTransientFlowUiControlOptionError(message: string | null | undefined): boolean {
  const raw = String(message ?? '')
  return /flow does not offer\s+(?:mode|ratio|outputs|aspect|count)\b|settings popover did not open|add media dialog did not open|settings_not_applied/i.test(
    raw,
  )
}

/**
 * Classifica uma falha a partir do código do Atlas, do código do FlowPilot (snake_case) e/ou da mensagem.
 * O código explícito sempre vence a heurística de texto.
 */
export function classifyFlowError(input: {
  code?: string | null
  providerErrorCode?: string | null
  message?: string | null
}): FlowErrorClassification {
  const candidates = [input.code, input.providerErrorCode, extractFlowErrorCode(input.message)]
    .map((c) => String(c ?? '').trim())
    .filter(Boolean)
  let category: FlowErrorCategory | null = null
  for (const c of candidates) {
    const normalized = c.toUpperCase().replace(/[^A-Z0-9_]/g, '_')
    if (normalized === 'OPTION_NOT_AVAILABLE' && isTransientFlowUiControlOptionError(input.message)) {
      category = 'provider_transient'
      break
    }
    if (CODE_TO_CATEGORY[normalized]) {
      category = CODE_TO_CATEGORY[normalized]!
      break
    }
  }
  if (!category) category = categoryFromMessage(String(input.message ?? '')) ?? 'unknown'
  return { category, ...CATEGORY_PROFILE[category] }
}

export interface AdaptiveBackoffPolicy {
  baseMs: number
  maxMs: number
}

/** Backoff por categoria: retentativas espaçadas, nunca agressivas; o teto vira sonda periódica de retomada. */
export const FLOW_BACKOFF_BY_CATEGORY: Partial<Record<FlowErrorCategory, AdaptiveBackoffPolicy>> = {
  session_busy: { baseMs: 10_000, maxMs: 90_000 },
  provider_transient: { baseMs: 20_000, maxMs: 5 * 60_000 },
  connection_failure: { baseMs: 15_000, maxMs: 5 * 60_000 },
  timeout: { baseMs: 15_000, maxMs: 3 * 60_000 },
  rate_limit: { baseMs: 90_000, maxMs: 15 * 60_000 },
  upload_failure: { baseMs: 15_000, maxMs: 3 * 60_000 },
  download_failure: { baseMs: 5_000, maxMs: 2 * 60_000 },
  temporarily_unavailable: { baseMs: 15_000, maxMs: 5 * 60_000 },
  remote_result_uncertain: { baseMs: 60_000, maxMs: 10 * 60_000 },
  result_missing: { baseMs: 10_000, maxMs: 60_000 },
  qc_evaluator_failure: { baseMs: 30_000, maxMs: 5 * 60_000 },
  unknown: { baseMs: 20_000, maxMs: 5 * 60_000 },
}

/**
 * Atraso da próxima tentativa: exponencial por falhas consecutivas, com jitter de ±20% para que várias
 * produções não reenviem no mesmo instante. `random` injetável para testes determinísticos.
 */
export function computeFlowRetryDelayMs(
  category: FlowErrorCategory,
  consecutiveFailures: number,
  random: () => number = Math.random,
): number {
  const policy = FLOW_BACKOFF_BY_CATEGORY[category] ?? FLOW_BACKOFF_BY_CATEGORY.unknown!
  const n = Math.max(1, Math.floor(consecutiveFailures))
  const raw = Math.min(policy.maxMs, policy.baseMs * 2 ** (n - 1))
  const jitter = 1 + (Math.min(1, Math.max(0, random())) - 0.5) * 0.4
  return Math.max(1_000, Math.round(Math.min(policy.maxMs, raw * jitter)))
}
