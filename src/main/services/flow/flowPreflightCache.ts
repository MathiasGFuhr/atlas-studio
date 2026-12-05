/**
 * Cache de processo (compartilhado por TODAS as filas do Atlas: referências, frames de cena e B-roll)
 * de uma verificação pré-geração BEM-SUCEDIDA do Google Flow via FlowPilot:
 *  - `/doctor` autenticado,
 *  - modelo escolhido presente no catálogo ao vivo (`/models`),
 *  - custo cotado pelo provedor identificado (numérico),
 *  - resultado da verificação de modalidade gratuita (`expectedFreeOnly`).
 *
 * Por que um cache de 10 min no Atlas NÃO reduz o frescor da verificação:
 *  1. O próprio FlowPilot já mantém `/models` em cache interno por 60 min — repetir `/doctor` +
 *     `capabilities(full)` + `/credits` a cada imagem não trazia catálogo/cotação mais novos, apenas
 *     disputava a fila única do Chrome (HTTP 409 `job_running`) e serializava produções (mediana de
 *     9–24 s de preflight por imagem, FlowPilot ocioso ~50% do lote).
 *  2. O gasto REAL continua verificado por job: o consumo reportado pelo próprio job
 *     (`finalJob.creditsUsed`) é conferido após cada geração. Se uma modalidade esperada como gratuita
 *     cobrar créditos, o cache é invalidado imediatamente e o próximo item refaz a verificação completa
 *     (onde a trava `FREE_MODALITY_BECAME_PAID` existente pausa a fila sem gastar).
 *  3. Qualquer sinal de mudança (erro de autenticação, incompatibilidade/seletor, modelo indisponível,
 *     FREE_MODALITY_*, custo não identificado, troca de conta, troca de versão ou reinício do FlowPilot)
 *     invalida o cache antes do próximo envio.
 */
import { classifyFlowError } from './flowErrorTaxonomy'
import { invalidateFlowSelftestCache } from './flowPilotIdleGate'

/** Validade de uma verificação pré-geração aprovada. */
export const FLOW_PREFLIGHT_CACHE_TTL_MS = 10 * 60_000

export interface FlowPreflightCacheKeyInput {
  /** Escopo do endpoint FlowPilot (ex.: `http:http://127.0.0.1:47820`). */
  scope: string
  /**
   * Namespace lógico do chamador (ex.: `reference_image`, `scene_image`, `scene_video`)
   * para impedir colisão de payloads com schemas distintos sob o mesmo `modelId`.
   */
  namespace?: string | null
  flowPilotVersion: string | null | undefined
  /** Revisão de compatibilidade / versão do hook ativo. */
  compatRevision: string | null | undefined
  /** Identidade da conta (e-mail/ID do doctor ou /credits); `unknown` quando não obtida. */
  accountId?: string | null
  /** `image:<modelo>` ou `video:<modelo>` (ou `image:default`). */
  modelId: string
  expectedFreeOnly: boolean
}

export interface FlowPreflightCacheEntry<TPayload = unknown> {
  key: string
  verifiedAt: number
  expiresAt: number
  accountId: string
  flowPilotVersion: string
  compatRevision: string
  modelId: string
  expectedFreeOnly: boolean
  /** Dados da verificação reaproveitáveis pelo chamador (modelo escolhido, cotação, teto de ingredientes...). */
  payload: TPayload
}

export interface FlowPreflightInvalidation {
  reason: string
  at: number
  entriesCleared: number
}

const entries = new Map<string, FlowPreflightCacheEntry>()
const inFlight = new Map<string, Promise<unknown>>()
const ingredientTransportCache = new Map<string, { cacheKey: string; record: unknown; cachedAt: number }>()
const lastInvalidations: FlowPreflightInvalidation[] = []
let hits = 0
let misses = 0

/** Última identidade observada por escopo: versão + instância (detecção de troca de versão / reinício). */
const observedInstances = new Map<string, { version: string; instanceId: string | null; accountId: string | null }>()

function norm(v: string | null | undefined, fallback: string): string {
  const s = String(v ?? '').trim()
  return s || fallback
}

export function buildFlowPreflightCacheKey(input: FlowPreflightCacheKeyInput): string {
  const ns = String(input.namespace ?? '').trim().toLowerCase()
  const parts = [
    norm(input.scope, 'default'),
    ...(ns ? [`ns=${ns}`] : []),
    `v=${norm(input.flowPilotVersion, 'unknown')}`,
    `compat=${norm(input.compatRevision, 'none')}`,
    `acct=${norm(input.accountId, 'unknown').toLowerCase()}`,
    `model=${norm(input.modelId, 'default').toLowerCase()}`,
    `free=${input.expectedFreeOnly ? '1' : '0'}`,
  ]
  return parts.join('|')
}

/** Conta conhecida para o escopo (a última vista em doctor/credits), ou `unknown`. */
export function getObservedFlowAccountId(scope: string): string {
  return observedInstances.get(scope)?.accountId ?? 'unknown'
}

export function getValidFlowPreflight<TPayload = unknown>(
  input: FlowPreflightCacheKeyInput,
  now = Date.now(),
): FlowPreflightCacheEntry<TPayload> | null {
  const key = buildFlowPreflightCacheKey(input)
  const entry = entries.get(key)
  if (!entry) {
    misses += 1
    return null
  }
  if (now >= entry.expiresAt) {
    entries.delete(key)
    misses += 1
    return null
  }
  hits += 1
  return entry as FlowPreflightCacheEntry<TPayload>
}

export function recordFlowPreflightSuccess<TPayload>(
  input: FlowPreflightCacheKeyInput,
  payload: TPayload,
  now = Date.now(),
): FlowPreflightCacheEntry<TPayload> {
  const key = buildFlowPreflightCacheKey(input)
  const entry: FlowPreflightCacheEntry<TPayload> = {
    key,
    verifiedAt: now,
    expiresAt: now + FLOW_PREFLIGHT_CACHE_TTL_MS,
    accountId: norm(input.accountId, 'unknown'),
    flowPilotVersion: norm(input.flowPilotVersion, 'unknown'),
    compatRevision: norm(input.compatRevision, 'none'),
    modelId: norm(input.modelId, 'default'),
    expectedFreeOnly: input.expectedFreeOnly,
    payload,
  }
  entries.set(key, entry as FlowPreflightCacheEntry)
  return entry
}

/**
 * Invalida o cache de verificação (todas as entradas). Exportado para o orquestrador chamar na troca de conta.
 * `includeSelftest` também descarta os selftests DOM aprovados (incompatibilidade/seletor).
 */
export function invalidateFlowPreflightCache(
  reason: string,
  opts: { includeSelftest?: boolean } = {},
): FlowPreflightInvalidation {
  const cleared = entries.size
  entries.clear()
  ingredientTransportCache.clear()
  if (opts.includeSelftest) invalidateFlowSelftestCache()
  const record = { reason: String(reason || 'unspecified'), at: Date.now(), entriesCleared: cleared }
  lastInvalidations.push(record)
  if (lastInvalidations.length > 20) lastInvalidations.shift()
  return record
}

const SELECTOR_OR_COMPAT_CODES = new Set([
  'FLOWPILOT_INCOMPATIBILITY_DETECTED',
  'GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE',
  'FLOW_COMPAT_BLOCKED_PERSISTENT',
  'FLOWPILOT_COMPAT_HOOK_INACTIVE',
])

const ALWAYS_INVALIDATING_CODES = new Set([
  ...SELECTOR_OR_COMPAT_CODES,
  'PROVIDER_COST_NOT_IDENTIFIED',
  'FREE_MODALITY_BECAME_PAID',
  'FREE_MODALITY_UNAVAILABLE',
  'CREDITS_OVER_JOB_LIMIT',
  'FLOW_IMAGE_MODEL_UNAVAILABLE',
  'FLOW_VIDEO_MODEL_UNAVAILABLE',
  'REQUESTED_IMAGE_MODEL_UNAVAILABLE',
  'REQUESTED_VIDEO_MODEL_UNAVAILABLE',
  'FLOW_SESSION_NOT_AUTHENTICATED',
  'FLOW_ACCOUNT_CHANGED',
  'FLOW_INSUFFICIENT_CREDITS',
  'FLOW_PLAN_BENEFIT_EXHAUSTED',
])

/** Indica se um código de falha deve invalidar a verificação em cache (sem invalidar). */
export function shouldInvalidateFlowPreflightForError(
  code: string | null | undefined,
  providerErrorCode?: string | null,
  message?: string | null,
): boolean {
  const c = String(code ?? '').trim().toUpperCase()
  const p = String(providerErrorCode ?? '').trim().toUpperCase()
  if (ALWAYS_INVALIDATING_CODES.has(c) || ALWAYS_INVALIDATING_CODES.has(p)) return true
  if (c.startsWith('FREE_MODALITY_') || p.startsWith('FREE_MODALITY_')) return true
  if (/MODEL_UNAVAILABLE|MODEL_NOT_AVAILABLE/.test(c)) return true
  if (p === 'SIGNED_OUT' || p === 'OPTION_NOT_AVAILABLE') return true
  if (!c && !p && !message) return false
  const cls = classifyFlowError({ code, providerErrorCode, message })
  return cls.category === 'auth_error' || cls.category === 'model_unavailable'
}

/** Invalida o cache quando o código indicar mudança de sessão/conta/modelo/compatibilidade. */
export function invalidateFlowPreflightForError(
  code: string | null | undefined,
  providerErrorCode?: string | null,
  message?: string | null,
): boolean {
  if (!shouldInvalidateFlowPreflightForError(code, providerErrorCode, message)) return false
  const c = String(code ?? '').trim().toUpperCase()
  invalidateFlowPreflightCache(`error:${c || String(providerErrorCode ?? '').trim() || 'message'}`, {
    includeSelftest: SELECTOR_OR_COMPAT_CODES.has(c),
  })
  return true
}

/**
 * Registra a identidade observada do FlowPilot (via `/health`, `ensureStarted` ou doctor/credits).
 * Invalida o cache quando a versão muda, quando a instância (pid/startedAt) muda, quando o Atlas acabou de
 * (re)iniciar o serviço, ou quando a conta muda.
 */
export function observeFlowPilotInstance(
  scope: string,
  obs: {
    version?: string | null
    instanceId?: string | null
    startedNow?: boolean
    accountId?: string | null
  },
): { invalidated: boolean; reason: string | null } {
  const prev = observedInstances.get(scope)
  const version = obs.version === undefined ? (prev?.version ?? 'unknown') : norm(obs.version, 'unknown')
  const instanceId = obs.instanceId === undefined ? (prev?.instanceId ?? null) : (obs.instanceId?.trim() || null)
  const rawAccount = obs.accountId === undefined ? (prev?.accountId ?? null) : (obs.accountId?.trim() || null)
  const accountId = rawAccount ? rawAccount.toLowerCase() : null
  let reason: string | null = null
  if (obs.startedNow) {
    reason = 'flowpilot_restarted_by_atlas'
  } else if (prev) {
    if (obs.version !== undefined && prev.version !== version) {
      reason = `flowpilot_version_changed:${prev.version}->${version}`
    } else if (obs.instanceId !== undefined && prev.instanceId && instanceId && prev.instanceId !== instanceId) {
      reason = 'flowpilot_restart_detected'
    } else if (obs.accountId !== undefined && prev.accountId && accountId && prev.accountId !== accountId) {
      reason = 'flow_account_changed'
    }
  }
  observedInstances.set(scope, { version, instanceId, accountId })
  if (reason) {
    invalidateFlowPreflightCache(reason)
    return { invalidated: true, reason }
  }
  return { invalidated: false, reason: null }
}

/**
 * Deduplica verificações idênticas concorrentes: uma única promessa em voo por chave.
 * Chamadores simultâneos com a mesma chave recebem o mesmo resultado (ou o mesmo erro).
 */
export function runDedupedFlowPreflight<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlight.get(key)
  if (existing) return existing as Promise<T>
  const p = (async () => fn())().finally(() => {
    if (inFlight.get(key) === p) inFlight.delete(key)
  })
  inFlight.set(key, p)
  return p
}

/** Extrai uma identidade de conta de respostas do doctor/credits/capabilities, quando o FlowPilot a expõe. */
export function extractFlowAccountIdentity(...sources: unknown[]): string | null {
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue
    const o = src as Record<string, unknown>
    for (const k of ['accountEmail', 'email', 'account', 'accountId', 'userEmail', 'user']) {
      const v = o[k]
      if (typeof v === 'string' && v.trim()) return v.trim().toLowerCase()
      if (v && typeof v === 'object') {
        const nested = v as Record<string, unknown>
        for (const nk of ['email', 'id']) {
          const nv = nested[nk]
          if (typeof nv === 'string' && nv.trim()) return nv.trim().toLowerCase()
        }
      }
    }
  }
  for (const src of sources) {
    if (!src || typeof src !== 'object') continue
    const o = src as Record<string, unknown>
    const pd = o.profileDir
    if (typeof pd === 'string' && pd.trim()) {
      return `profile:${pd.trim().replace(/[\\/]+$/, '').toLowerCase()}`
    }
  }
  return null
}

export interface IngredientUploadCacheKeyInput {
  sha256: string
  refId: string
  version: number | string
  flowProjectId?: string | null
  accountId?: string | null
}

/**
 * Chave composta de cache de transporte/upload de ingrediente.
 * Inclui `sha256`, `refId`, `version`, `flowProjectId` e `accountId` para que
 * caches NUNCA cruzem projetos ou contas.
 */
export function buildIngredientUploadCacheKey(input: IngredientUploadCacheKeyInput): string {
  return [
    'ing',
    `sha=${norm(input.sha256, 'none').toLowerCase()}`,
    `ref=${norm(input.refId, 'none')}`,
    `v=${norm(String(input.version ?? 0), '0')}`,
    `proj=${norm(input.flowProjectId, 'unbound')}`,
    `acct=${norm(input.accountId, 'unknown').toLowerCase()}`,
  ].join('|')
}

export function getCachedIngredientTransport<TRecord>(
  cacheKey: string,
  configSignature = 'default',
): TRecord | null {
  const entry = ingredientTransportCache.get(`${cacheKey}|cfg=${configSignature}`)
  return entry ? (entry.record as TRecord) : null
}

export function setCachedIngredientTransport<TRecord>(
  cacheKey: string,
  record: TRecord,
  configSignature = 'default',
): void {
  const compositeKey = `${cacheKey}|cfg=${configSignature}`
  ingredientTransportCache.set(compositeKey, { cacheKey, record, cachedAt: Date.now() })
  if (ingredientTransportCache.size > 512) {
    const oldestKey = ingredientTransportCache.keys().next().value
    if (oldestKey) ingredientTransportCache.delete(oldestKey)
  }
}

/** Erros/mensagens de sessão ocupada (HTTP 409 `job_running`, "A job is using Flow"). */
export function isFlowSessionBusyError(err: unknown): boolean {
  if (!err) return false
  const e = err as { code?: unknown; status?: unknown; message?: unknown }
  if (typeof e.code === 'string' && e.code.toLowerCase() === 'job_running') return true
  if (e.status === 409) return true
  const msg = typeof e.message === 'string' ? e.message : typeof err === 'string' ? err : ''
  return /job_running|a job is using flow|executando outro job|HTTP 409/i.test(msg)
}

export function getFlowPreflightCacheStats(): {
  entries: number
  inFlight: number
  hits: number
  misses: number
  lastInvalidations: FlowPreflightInvalidation[]
} {
  return { entries: entries.size, inFlight: inFlight.size, hits, misses, lastInvalidations: [...lastInvalidations] }
}

/** Somente testes. */
export function resetFlowPreflightCacheForTests(): void {
  entries.clear()
  inFlight.clear()
  ingredientTransportCache.clear()
  observedInstances.clear()
  lastInvalidations.length = 0
  hits = 0
  misses = 0
}
