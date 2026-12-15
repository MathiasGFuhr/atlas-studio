import type {
  FlowPilotCreditsSummary,
  FlowPilotDoctorReport,
  FlowProviderCapabilities,
  FlowProviderModelOption,
  FlowVideoDownloadQuality,
} from '../flowVideo'

export type FlowModelPricingStatus = 'confirmed_free' | 'confirmed_paid' | 'unknown'

export type FlowAccountDiscoveryTrigger =
  | 'startup'
  | 'account_switch'
  | 'pre_batch'
  | 'pre_generation'
  | 'manual_refresh'
  | 'health_check'

export type FlowAccountCapabilitiesSourceStatus =
  | 'live'
  | 'cached_fresh'
  | 'cached_last_verified'
  | 'unverified'

export type FlowValidationStageId =
  | 'service_health'
  | 'dom_compatibility'
  | 'browser_session'
  | 'authentication'
  | 'models_discovery'
  | 'credits_balance'
  | 'pending_jobs_reconciliation'

export type FlowValidationStageStatus = 'ok' | 'warning' | 'failed' | 'skipped'

export interface FlowValidationStageDiagnostic {
  stage: FlowValidationStageId
  label: string
  status: FlowValidationStageStatus
  durationMs: number
  message: string
  errorCode?: string | null
}

export interface FlowAccountValidationDiagnostics {
  attempts: number
  maxAttempts: number
  totalDurationMs: number
  timeoutConfigMs: number
  recoveredFromTransientError: boolean
  failedStage: FlowValidationStageId | null
  stages: FlowValidationStageDiagnostic[]
}

export interface FlowAccountCapabilitiesRequestOptions {
  trigger?: FlowAccountDiscoveryTrigger
  forceRefresh?: boolean
  /**
   * Obrigatório antes de iniciar gerações ou lotes: exige validação ao vivo confirmada
   * dos modelos e custos atuais, sem aceitar fallback de cache antigo/offline.
   */
  requireFreshLiveValidation?: boolean
  /**
   * Permite retornar imediatamente o último snapshot verificado em cache (0ms)
   * e disparar atualização silenciosa em segundo plano se o TTL expirou.
   */
  allowStaleWhileRevalidate?: boolean
  /** Timeout global opcional (ms) para sobrescrever a configuração padrão nesta consulta. */
  timeoutMs?: number
  /** Quantidade opcional de retentativas transitórias com backoff progressivo nesta consulta. */
  maxTransientRetries?: number
}

export interface FlowDiscoveredModalityOption {
  /** Identificador real retornado pelo Google Flow via FlowPilot. */
  id: string
  /** Nome amigável retornado pelo FlowPilot. */
  label: string
  kind: 'image' | 'video'
  /** `true` somente quando efetivamente presente na conta conectada. */
  availableInAccount: boolean
  /** `true` quando retornado ao vivo em `GET /models` do FlowPilot. */
  discoveredLive: boolean
  isLowerPriority: boolean
  isOmni: boolean
  audio: boolean
  aspectRatios: string[]
  resolutions: string[]
  durations: number[]
  maxVariants: number
  /** Custo confirmado único por geração (ex.: `0` para imagem gratuita, ou `null` se desconhecido ou por variante). */
  confirmedCredits: number | null
  /** Matriz real de custos por variante (ex.: `{ "4s": 0, "8s": 5 }` ou `{ "720p-8s": 12 }`). */
  creditsByVariant: Record<string, number>
  /** Menor custo confirmado dentre as variantes (`0` quando gratuito, `null` se desconhecido). */
  minCredits: number | null
  /** Maior custo confirmado dentre as variantes (`0` quando gratuito, `null` se desconhecido). */
  maxCredits: number | null
  /** Diferencia explicitamente custo zero confirmado (`confirmed_free`), custo pago confirmado (`confirmed_paid`) e desconhecido (`unknown`). */
  pricingStatus: FlowModelPricingStatus
  /** Aviso opcional extraído do rótulo do Google (ex.: Legacy, Deprecated, Preview) sem quebrar o seletor. */
  notice?: string | null
  /** Chave canônica estável ignorando sufixos de aviso/descontinuação do Google. */
  canonicalKey?: string
  description?: string
}

export interface FlowAccountUpscaleOption {
  quality: FlowVideoDownloadQuality
  label: string
  shortLabel: string
  resolutionHint: string
  /** `0` confirmado para download original; `null` quando o FlowPilot não informa a tarifa de upscale da conta. */
  confirmedUpscaleCredits: number | null
  pricingStatus: FlowModelPricingStatus
  requiresExplicitAuthorization: boolean
}

export interface FlowAccountCapabilitiesSnapshot {
  checkedAt: string
  /** Horário ISO da última verificação ao vivo bem-sucedida desta conta (preservado entre abas e reinicializações). */
  lastVerifiedAt?: string | null
  /** Origem/frescor dos dados exibidos (`live`, `cached_fresh`, `cached_last_verified`, `unverified`). */
  sourceStatus?: FlowAccountCapabilitiesSourceStatus
  /** `true` quando o snapshot foi servido do cache (memória ou disco) sem aguardar nova raspagem bloqueante. */
  fromCache?: boolean
  /** `true` enquanto há uma atualização silenciosa em segundo plano em andamento. */
  refreshingInBackground?: boolean
  /** Erro transitório da última tentativa ao vivo quando preservamos o último cache verificado. */
  liveVerificationError?: string | null
  /** Idade aproximada em segundos desde `lastVerifiedAt` no momento da leitura. */
  staleAgeSec?: number | null
  trigger: FlowAccountDiscoveryTrigger
  connected: boolean
  authenticated: boolean
  discoveredLive: boolean
  /** Identificação resumida da conta/perfil FlowPilot conectado. */
  accountLabel: string
  /** Plano contratado informado pelo Google Flow / FlowPilot (`null` quando não informado; nunca inventado). */
  planName?: string | null
  /** Benefícios reais informados pelo provedor (vazio quando não informados). */
  planBenefits?: string[]
  profileDir: string | null
  /** Assinatura determinística da conta/benefícios para detectar troca de conta ou mudança de benefícios. */
  accountFingerprint: string | null
  accountChangedSinceLastCheck?: boolean
  flowPilotVersion: string | null
  flowBalanceCredits: number | null
  flowBalanceReadAt: string | null
  limits: {
    maxConcurrency: number
    sameProjectImageConcurrency?: number
    maxReferenceImages: number
    maxOutputsPerJob: number
    maxCreditsPerJob: number | null
    monthlyCreditLimit: number | null
    monthTotalCredits: number | null
    remainingMonthlyCredits: number | null
  }
  /** Modelos efetivamente descobertos na conta conectada (nunca inclui modelos indisponíveis como utilizáveis). */
  imageModels: FlowDiscoveredModalityOption[]
  videoModels: FlowDiscoveredModalityOption[]
  benefits: {
    lowerPriorityAvailable: boolean
    lowerPriorityModels: string[]
    lowerPriorityFreeModels: string[]
    omniAvailable: boolean
    omniModels: string[]
    hasConfirmedFreeImageModels: boolean
    hasConfirmedFreeVideoModels: boolean
    freeModalities: Array<{ id: string; label: string; kind: 'image' | 'video'; credits: 0 }>
    paidModalities: Array<{
      id: string
      label: string
      kind: 'image' | 'video'
      minCredits: number
      maxCredits: number
    }>
    unknownCostModalities: Array<{ id: string; label: string; kind: 'image' | 'video' }>
  }
  resolutions: {
    imageAspectRatios: string[]
    videoResolutions: string[]
    upscaleOptions: FlowAccountUpscaleOption[]
  }
  /** Diagnóstico individualizado de cada etapa da última validação da conta Google Flow. */
  validationDiagnostics?: FlowAccountValidationDiagnostics | null
  warning?: string | null
}

export function normalizeFlowModelKey(raw: string | null | undefined): string {
  return String(raw ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
}

export function isLowerPriorityModelName(name: string | null | undefined): boolean {
  return /\blower\s*priority\b/i.test(String(name ?? ''))
}

export function isOmniModelName(name: string | null | undefined): boolean {
  return /\bomni\b/i.test(String(name ?? ''))
}

const MODEL_NOTICE_PAREN_RE =
  /\s*[([]\s*(?:legacy|deprecated[^)\]]*|retiring[^)\]]*|leaving[^)\]]*|discontinued[^)\]]*|descontinuad[oa][^)\]]*|legado[^)\]]*|new|novo|nova|beta|preview|experimental|recommended|recomendado|default|padr[aã]o|ends?\s+[^)\]]*|until\s+[^)\]]*|at[eé]\s+[^)\]]*|com\s+[aá]udio|with\s+audio)\s*[)\]]/gi

const MODEL_NOTICE_SEPARATOR_RE =
  /\s*(?:[·•|]|—|--|\s-\s)\s*(?:legacy|deprecated.*|retiring.*|leaving.*|discontinued.*|descontinuad[oa].*|legado.*|ends?\s+\d.*|until\s+.*|at[eé]\s+\d.*)$/i

const MODEL_NOTICE_TRAILING_RE =
  /\s+(?:leaving\s+(?:[a-z]{3,9}\.?\s+\d{1,2}(?:,?\s*\d{4})?|\d{1,2}\s+[a-z]{3,9}\.?|soon)|retiring\s+(?:[a-z]{3,9}\.?\s+\d{1,2}(?:,?\s*\d{4})?|soon)|deprecated(?:\s+[a-z]{3,9}\.?\s+\d{1,2})?|discontinued|legacy|preview|experimental)\s*$/i

const RETIRING_FLOW_MODEL_RE =
  /\b(?:leaving\s+(?:[a-z]{3,9}\.?\s+\d{1,2}(?:,?\s*\d{4})?|\d{1,2}\s+[a-z]{3,9}\.?|soon)|retiring\s+(?:[a-z]{3,9}\.?\s+\d{1,2}(?:,?\s*\d{4})?|soon))\b/i

/** Identifica modelos que o Google Flow já marcou para saída próxima (ex.: "Nano Banana Pro Leaving Dec 22"). */
export function isRetiringFlowModelName(raw: string | null | undefined): boolean {
  return RETIRING_FLOW_MODEL_RE.test(String(raw ?? ''))
}

/**
 * Remove avisos/sufixos transitórios que o Google adiciona aos nomes dos modelos no Flow
 * (ex.: "(Legacy)", "(Deprecated - Mar 2027)", "Leaving Dec 22", "· Retiring soon", "(New)", "(com áudio)"),
 * preservando integralmente o nome base, versão e modalidade (ex.: Pro, Lite, Fast, Quality, Lower Priority, Omni).
 */
export function stripFlowModelNoticeSuffixes(raw: string | null | undefined): string {
  let out = String(raw ?? '').trim()
  if (!out) return ''
  let prev = ''
  while (out !== prev) {
    prev = out
    out = out
      .replace(MODEL_NOTICE_PAREN_RE, '')
      .replace(MODEL_NOTICE_SEPARATOR_RE, '')
      .replace(MODEL_NOTICE_TRAILING_RE, '')
      .trim()
  }
  return out.replace(/\s+/g, ' ').trim()
}

/** Extrai o texto de aviso/descontinuação presente no nome do modelo (se houver), para exibição informativa. */
export function extractFlowModelNotice(raw: string | null | undefined): string | null {
  const original = String(raw ?? '').trim()
  if (!original) return null
  const stripped = stripFlowModelNoticeSuffixes(original)
  if (!stripped || stripped.toLowerCase() === original.toLowerCase()) return null
  const noticeMatch =
    /\(([^)]*(?:legacy|deprecated|retiring|leaving|discontinued|descontinuad|legado|beta|preview|experimental|new|novo|until|ends|at[eé])[^)]*)\)/i.exec(
      original,
    ) ||
    /\[([^\]]*(?:legacy|deprecated|retiring|leaving|discontinued|descontinuad|legado|beta|preview|experimental|new|novo)[^\]]*)\]/i.exec(
      original,
    ) ||
    /(?:[·•|]|—|--|\s-\s)\s*((?:legacy|deprecated|retiring|leaving|discontinued|descontinuad|legado|ends|until|at[eé]).*)$/i.exec(
      original,
    ) ||
    /\s+((?:leaving\s+(?:[a-z]{3,9}\.?\s+\d{1,2}(?:,?\s*\d{4})?|\d{1,2}\s+[a-z]{3,9}\.?|soon)|retiring\s+(?:[a-z]{3,9}\.?\s+\d{1,2}(?:,?\s*\d{4})?|soon)|deprecated(?:\s+[a-z]{3,9}\.?\s+\d{1,2})?|discontinued|legacy|preview|experimental))\s*$/i.exec(
      original,
    )
  return noticeMatch?.[1]?.trim() || null
}

/**
 * Chave canônica resiliente a alterações de nomenclatura do Google Flow:
 * - Normaliza pontuação (`[Lower Priority]` == `(Lower Priority)` == `- Lower Priority`)
 * - Ignora avisos de ciclo de vida (`Legacy`, `Deprecated`, `Retiring`, `New`, `Beta`, datas)
 * - Mantém estritamente distintos modelos e modalidades diferentes (`Pro` != `Lite`, `Lower Priority` != padrão).
 */
export function canonicalizeFlowModelName(raw: string | null | undefined): string {
  const stripped = stripFlowModelNoticeSuffixes(raw)
  if (!stripped) return ''
  return stripped
    .toLowerCase()
    .replace(/[[\]()]/g, ' ')
    .replace(/[·•|_—–-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Resolve o modelo escolhido pelo usuário contra os modelos reais retornados pelo provedor,
 * reconhecendo avisos/sufixos/datas adicionados pelo Google SEM nunca fazer fallback para outro modelo
 * ou trocar modalidade Lower Priority ↔ padrão.
 */
export function matchFlowModelOption<T extends { id: string; label?: string }>(
  requestedRaw: string | null | undefined,
  candidates: readonly T[],
): T | null {
  const requested = String(requestedRaw ?? '').trim()
  if (!requested || candidates.length === 0) return null

  const reqExact = normalizeFlowModelKey(requested)
  const exact = candidates.find(
    (m) =>
      normalizeFlowModelKey(m.id) === reqExact ||
      (m.label ? normalizeFlowModelKey(m.label) === reqExact : false),
  )
  if (exact) return exact

  const reqCanonical = canonicalizeFlowModelName(requested)
  if (!reqCanonical) return null
  const reqLower = isLowerPriorityModelName(requested)
  const reqOmni = isOmniModelName(requested)

  return (
    candidates.find((m) => {
      const candId = m.id
      const candLabel = m.label ?? m.id
      const candLower = isLowerPriorityModelName(candId) || isLowerPriorityModelName(candLabel)
      const candOmni = isOmniModelName(candId) || isOmniModelName(candLabel)
      if (candLower !== reqLower || candOmni !== reqOmni) return false
      return (
        canonicalizeFlowModelName(candId) === reqCanonical ||
        canonicalizeFlowModelName(candLabel) === reqCanonical
      )
    }) ?? null
  )
}

export function parseModelCreditsInfo(credits?: number | Record<string, number> | null): {
  confirmedCredits: number | null
  creditsByVariant: Record<string, number>
  minCredits: number | null
  maxCredits: number | null
  pricingStatus: FlowModelPricingStatus
} {
  if (typeof credits === 'number' && Number.isFinite(credits) && credits >= 0) {
    return {
      confirmedCredits: credits,
      creditsByVariant: {},
      minCredits: credits,
      maxCredits: credits,
      pricingStatus: credits === 0 ? 'confirmed_free' : 'confirmed_paid',
    }
  }
  if (credits && typeof credits === 'object') {
    const cleanMap: Record<string, number> = {}
    const vals: number[] = []
    for (const [k, v] of Object.entries(credits)) {
      if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        cleanMap[k] = v
        vals.push(v)
      }
    }
    if (vals.length > 0) {
      const min = Math.min(...vals)
      const max = Math.max(...vals)
      return {
        confirmedCredits: min === max ? min : null,
        creditsByVariant: cleanMap,
        minCredits: min,
        maxCredits: max,
        pricingStatus: max === 0 ? 'confirmed_free' : 'confirmed_paid',
      }
    }
  }
  return {
    confirmedCredits: null,
    creditsByVariant: {},
    minCredits: null,
    maxCredits: null,
    pricingStatus: 'unknown',
  }
}

/**
 * Resolve o custo real confirmado (em créditos) para uma geração específica (modelo + duração/resolução).
 * Retorna `0` apenas quando confirmado como gratuito, `> 0` quando pago confirmado, e `null` quando desconhecido.
 */
export function resolveVariantCreditQuote(
  credits?: number | Record<string, number> | null,
  opts?: { durationSec?: number | null; resolution?: string | null },
): number | null {
  if (typeof credits === 'number' && Number.isFinite(credits) && credits >= 0) {
    return credits
  }
  if (credits && typeof credits === 'object') {
    const entries = Object.entries(credits).filter(
      ([, v]) => typeof v === 'number' && Number.isFinite(v) && v >= 0,
    )
    if (entries.length === 0) return null

    const dur = opts?.durationSec != null ? `${opts.durationSec}s` : null
    const res = opts?.resolution?.trim().toLowerCase() || null

    if (res && dur) {
      const exactCombo = `${res}-${dur}`
      const hit = entries.find(([k]) => k.toLowerCase() === exactCombo)
      if (hit) return hit[1]
    }
    if (dur) {
      const hitDur = entries.find(
        ([k]) => k.toLowerCase() === dur.toLowerCase() || k.toLowerCase().endsWith(`-${dur.toLowerCase()}`),
      )
      if (hitDur) return hitDur[1]
    }
    if (res) {
      const hitRes = entries.find(([k]) => k.toLowerCase() === res)
      if (hitRes) return hitRes[1]
    }
    const vals = entries.map(([, v]) => v)
    return Math.max(...vals)
  }
  return null
}

function describeKnownModel(id: string, kind: 'image' | 'video'): string | undefined {
  const k = canonicalizeFlowModelName(id)
  if (kind === 'image') {
    if (k === 'nano banana 3') {
      return 'Geração mais recente do Google Flow com máxima fidelidade facial, detalhes finos e consistência visual.'
    }
    if (k === 'nano banana pro') {
      return 'Fidelidade facial e consistência visual (modelo em encerramento no Flow).'
    }
    if (k === 'nano banana 2.1') {
      return 'Nova geração ágil do Google Flow com equilíbrio entre fidelidade e velocidade.'
    }
    if (k === 'nano banana 2 lite') {
      return 'Variante leve e rápida disponível na sua conta Google Flow.'
    }
  } else {
    if (isLowerPriorityModelName(id)) {
      return 'Fila Lower Priority disponível na sua conta Google Flow.'
    }
    if (isOmniModelName(id)) {
      return 'Modelo Omni disponível na sua conta Google Flow.'
    }
  }
  return undefined
}

function toDiscoveredModality(
  raw: FlowProviderModelOption,
  kind: 'image' | 'video',
  discoveredLive: boolean,
): FlowDiscoveredModalityOption {
  const parsed = parseModelCreditsInfo(raw.credits)
  const cleanId = raw.id.trim()
  const cleanLabel = (raw.label || raw.id).trim()
  return {
    id: cleanId,
    label: cleanLabel,
    kind,
    availableInAccount: true,
    discoveredLive,
    isLowerPriority: isLowerPriorityModelName(cleanId) || isLowerPriorityModelName(cleanLabel),
    isOmni: isOmniModelName(cleanId) || isOmniModelName(cleanLabel),
    audio: Boolean(raw.audio),
    aspectRatios: [...(raw.aspectRatios ?? [])],
    resolutions: [...(raw.resolutions ?? [])],
    durations: [...(raw.durations ?? [])],
    maxVariants: typeof raw.maxImageVariants === 'number' && raw.maxImageVariants > 0 ? raw.maxImageVariants : kind === 'image' ? 4 : 1,
    confirmedCredits: parsed.confirmedCredits,
    creditsByVariant: parsed.creditsByVariant,
    minCredits: parsed.minCredits,
    maxCredits: parsed.maxCredits,
    pricingStatus: parsed.pricingStatus,
    notice: extractFlowModelNotice(cleanLabel) ?? extractFlowModelNotice(cleanId),
    canonicalKey: canonicalizeFlowModelName(cleanId),
    description: describeKnownModel(cleanId, kind),
  }
}

export function buildFlowAccountUpscaleOptions(videoResolutions: readonly string[]): FlowAccountUpscaleOption[] {
  const nativeResHint = videoResolutions.length > 0 ? videoResolutions.join(' / ') : '720p nativo'
  return [
    {
      quality: 'original',
      label: `Original (${nativeResHint} · 0 cr. de upscale confirmado)`,
      shortLabel: `Original (${nativeResHint})`,
      resolutionHint: nativeResHint,
      confirmedUpscaleCredits: 0,
      pricingStatus: 'confirmed_free',
      requiresExplicitAuthorization: false,
    },
    {
      quality: '1080p',
      label: '1080p Upscale (custo dinâmico conforme conta)',
      shortLabel: '1080p Upscale',
      resolutionHint: '1080p',
      confirmedUpscaleCredits: null,
      pricingStatus: 'unknown',
      requiresExplicitAuthorization: false,
    },
    {
      quality: '4k',
      label: '4K Upscale (custo dinâmico conforme conta)',
      shortLabel: '4K Upscale',
      resolutionHint: '4K',
      confirmedUpscaleCredits: null,
      pricingStatus: 'unknown',
      requiresExplicitAuthorization: false,
    },
  ]
}

export function formatFlowModalityCostLabel(mod: {
  pricingStatus: FlowModelPricingStatus
  confirmedCredits: number | null
  minCredits?: number | null
  maxCredits?: number | null
}): string {
  if (mod.pricingStatus === 'confirmed_free' || mod.confirmedCredits === 0) {
    return '0 créd. (gratuito confirmado)'
  }
  if (mod.pricingStatus === 'confirmed_paid') {
    if (mod.confirmedCredits != null) {
      return `${mod.confirmedCredits} créd./geração`
    }
    if (mod.minCredits != null && mod.maxCredits != null) {
      return mod.minCredits === mod.maxCredits
        ? `${mod.minCredits} créd./geração`
        : `${mod.minCredits}–${mod.maxCredits} créd./geração`
    }
  }
  return 'Custo desconhecido (verificar FlowPilot)'
}

/**
 * Constrói o perfil dinâmico universal da conta Google Flow conectada ao FlowPilot.
 * - ZERO tabelas fixas de preço e ZERO suposições de benefícios (Lower Priority / Omni / gratuidade).
 * - Todo benefício, modelo e custo vem exclusivamente da sondagem real do FlowPilot.
 */
export function buildFlowAccountCapabilitiesSnapshot(input: {
  trigger: FlowAccountDiscoveryTrigger
  connected: boolean
  authenticated: boolean
  flowPilotVersion?: string | null
  doctor?: Partial<FlowPilotDoctorReport> | null
  capabilities?: FlowProviderCapabilities | null
  credits?: FlowPilotCreditsSummary | null
  previousFingerprint?: string | null
  validationDiagnostics?: FlowAccountValidationDiagnostics | null
  warning?: string | null
  checkedAt?: string
}): FlowAccountCapabilitiesSnapshot {
  const checkedAt = input.checkedAt ?? new Date().toISOString()
  const caps = input.capabilities ?? null
  const credits = input.credits ?? caps?.credits ?? null
  const profileDir = input.doctor?.profileDir ?? caps?.profileDir ?? null

  const rawLiveImages: FlowProviderModelOption[] =
    caps?.image.discoveredModels && caps.image.discoveredModels.length > 0
      ? caps.image.discoveredModels
      : (caps?.image.models ?? []).filter((m) => m.discoveredFromProvider === true)

  const rawLiveVideos: FlowProviderModelOption[] =
    caps?.imageToVideo.discoveredModels && caps.imageToVideo.discoveredModels.length > 0
      ? caps.imageToVideo.discoveredModels
      : caps?.directVideo.discoveredModels && caps.directVideo.discoveredModels.length > 0
        ? caps.directVideo.discoveredModels
        : (caps?.imageToVideo.models?.length ? caps.imageToVideo.models : (caps?.directVideo.models ?? [])).filter(
            (m) => m.discoveredFromProvider === true,
          )

  const discoveredLive = rawLiveImages.length > 0 || rawLiveVideos.length > 0

  const candidateLiveImages = rawLiveImages.filter(
    (m) => m.supportsImage !== false && Boolean(m.id?.trim()),
  )
  const activeLiveImages = candidateLiveImages.filter(
    (m) => !isRetiringFlowModelName(m.id) && !isRetiringFlowModelName(m.label),
  )
  const effectiveLiveImages = activeLiveImages.length > 0 ? activeLiveImages : candidateLiveImages

  const imageModels = effectiveLiveImages
    .map((m) => toDiscoveredModality(m, 'image', true))
    .sort((a, b) => {
      const rank = (id: string) => {
        const k = canonicalizeFlowModelName(id)
        if (k === 'nano banana 3') return 1
        if (k === 'nano banana pro') return 2
        if (k === 'nano banana 2.1') return 3
        if (k === 'nano banana 2 lite') return 4
        return 10
      }
      const diff = rank(a.id) - rank(b.id)
      return diff !== 0 ? diff : a.label.localeCompare(b.label)
    })

  const candidateLiveVideos = rawLiveVideos.filter(
    (m) => m.supportsVideo !== false && Boolean(m.id?.trim()),
  )
  const activeLiveVideos = candidateLiveVideos.filter(
    (m) => !isRetiringFlowModelName(m.id) && !isRetiringFlowModelName(m.label),
  )
  const effectiveLiveVideos = activeLiveVideos.length > 0 ? activeLiveVideos : candidateLiveVideos

  const videoModels = effectiveLiveVideos
    .map((m) => toDiscoveredModality(m, 'video', true))
    .sort((a, b) => {
      // Gratuitos confirmados primeiro, depois menor custo confirmado, depois nome
      if (a.pricingStatus === 'confirmed_free' && b.pricingStatus !== 'confirmed_free') return -1
      if (b.pricingStatus === 'confirmed_free' && a.pricingStatus !== 'confirmed_free') return 1
      const minA = a.minCredits ?? Number.MAX_SAFE_INTEGER
      const minB = b.minCredits ?? Number.MAX_SAFE_INTEGER
      if (minA !== minB) return minA - minB
      return a.label.localeCompare(b.label)
    })

  const allModels = [...imageModels, ...videoModels]
  const lowerPriorityModels = allModels.filter((m) => m.isLowerPriority).map((m) => m.id)
  const lowerPriorityFreeModels = allModels
    .filter((m) => m.isLowerPriority && m.pricingStatus === 'confirmed_free')
    .map((m) => m.id)
  const omniModels = allModels.filter((m) => m.isOmni).map((m) => m.id)

  const freeModalities = allModels
    .filter((m) => m.pricingStatus === 'confirmed_free')
    .map((m) => ({ id: m.id, label: m.label, kind: m.kind, credits: 0 as const }))

  const paidModalities = allModels
    .filter((m) => m.pricingStatus === 'confirmed_paid' && m.minCredits != null && m.maxCredits != null)
    .map((m) => ({
      id: m.id,
      label: m.label,
      kind: m.kind,
      minCredits: m.minCredits!,
      maxCredits: m.maxCredits!,
    }))

  const unknownCostModalities = allModels
    .filter((m) => m.pricingStatus === 'unknown')
    .map((m) => ({ id: m.id, label: m.label, kind: m.kind }))

  const imageAspectRatios = [...new Set(imageModels.flatMap((m) => m.aspectRatios))]
  const videoResolutions = [...new Set(videoModels.flatMap((m) => m.resolutions))]
  const upscaleOptions = buildFlowAccountUpscaleOptions(videoResolutions)

  const profileLeaf = profileDir
    ? profileDir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || profileDir
    : null
  const accountLabel = !input.connected
    ? 'Desconectada (FlowPilot offline)'
    : !input.authenticated
      ? 'Google Flow sem login ativo'
      : profileLeaf
        ? `Conectada (perfil ${profileLeaf})`
        : 'Conectada via FlowPilot'

  const accountFingerprint =
    input.connected && input.authenticated
      ? [
          profileDir ?? 'default_profile',
          imageModels.map((m) => `${m.id}:${m.confirmedCredits ?? 'u'}`).join(','),
          videoModels.map((m) => `${m.id}:${m.minCredits ?? 'u'}-${m.maxCredits ?? 'u'}`).join(','),
        ].join('|')
      : null

  const accountChangedSinceLastCheck = Boolean(
    input.previousFingerprint &&
      accountFingerprint &&
      input.previousFingerprint !== accountFingerprint,
  )

  const detectedPlanName =
    [
      input.doctor?.planName,
      input.doctor?.plan,
      input.doctor?.tier,
      credits?.planName,
      credits?.plan,
      credits?.tier,
    ]
      .map((v) => (typeof v === 'string' ? v.trim() : ''))
      .find(Boolean) || null

  const detectedPlanBenefits = [
    ...new Set(
      [
        ...(Array.isArray(input.doctor?.benefits) ? input.doctor.benefits : []),
        ...(Array.isArray(credits?.benefits) ? credits.benefits : []),
      ]
        .map((v) => String(v ?? '').trim())
        .filter(Boolean),
    ),
  ]

  return {
    checkedAt,
    lastVerifiedAt: discoveredLive && input.connected && input.authenticated ? checkedAt : null,
    sourceStatus: discoveredLive && input.connected && input.authenticated ? 'live' : 'unverified',
    fromCache: false,
    refreshingInBackground: false,
    liveVerificationError: null,
    staleAgeSec: discoveredLive && input.connected && input.authenticated ? 0 : null,
    trigger: input.trigger,
    connected: input.connected,
    authenticated: input.authenticated,
    discoveredLive,
    accountLabel,
    planName: detectedPlanName,
    planBenefits: detectedPlanBenefits,
    profileDir,
    accountFingerprint,
    accountChangedSinceLastCheck,
    flowPilotVersion: input.flowPilotVersion ?? caps?.flowPilotVersion ?? null,
    flowBalanceCredits: credits?.flowBalance?.credits ?? null,
    flowBalanceReadAt: credits?.flowBalance?.readAt ?? null,
    limits: {
      maxConcurrency: caps?.maxConcurrency ?? 1,
      ...(typeof caps?.sameProjectImageConcurrency === 'number'
        ? { sameProjectImageConcurrency: caps.sameProjectImageConcurrency }
        : {}),
      maxReferenceImages: caps?.maxReferenceImages ?? 10,
      maxOutputsPerJob: caps?.image.maxVariants ?? 4,
      maxCreditsPerJob: typeof credits?.maxCreditsPerJob === 'number' ? credits.maxCreditsPerJob : null,
      monthlyCreditLimit: typeof credits?.monthlyCreditLimit === 'number' ? credits.monthlyCreditLimit : null,
      monthTotalCredits: typeof credits?.monthTotal === 'number' ? credits.monthTotal : null,
      remainingMonthlyCredits: typeof credits?.remaining === 'number' ? credits.remaining : null,
    },
    imageModels,
    videoModels,
    benefits: {
      lowerPriorityAvailable: lowerPriorityModels.length > 0,
      lowerPriorityModels,
      lowerPriorityFreeModels,
      omniAvailable: omniModels.length > 0,
      omniModels,
      hasConfirmedFreeImageModels: imageModels.some((m) => m.pricingStatus === 'confirmed_free'),
      hasConfirmedFreeVideoModels: videoModels.some((m) => m.pricingStatus === 'confirmed_free'),
      freeModalities,
      paidModalities,
      unknownCostModalities,
    },
    resolutions: {
      imageAspectRatios,
      videoResolutions,
      upscaleOptions,
    },
    validationDiagnostics: input.validationDiagnostics ?? null,
    warning: input.warning ?? null,
  }
}

/**
 * Preserva os últimos dados verificados da conta (saldo, modelos gratuitos, Lower Priority, Omni)
 * durante falhas transitórias, timeouts ou FlowPilot ocupado, identificando-os claramente como
 * `cached_last_verified` com o horário da última verificação bem-sucedida.
 */
export function buildCachedLastVerifiedFallbackSnapshot(input: {
  lastVerified: FlowAccountCapabilitiesSnapshot
  trigger: FlowAccountDiscoveryTrigger
  liveConnected: boolean
  refreshingInBackground?: boolean
  liveVerificationError?: string | null
  validationDiagnostics?: FlowAccountValidationDiagnostics | null
  nowIso?: string
}): FlowAccountCapabilitiesSnapshot {
  const nowIso = input.nowIso ?? new Date().toISOString()
  const verifiedAt = input.lastVerified.lastVerifiedAt ?? input.lastVerified.checkedAt
  const verifiedMs = Date.parse(verifiedAt)
  const nowMs = Date.parse(nowIso)
  const staleAgeSec =
    Number.isFinite(verifiedMs) && Number.isFinite(nowMs)
      ? Math.max(0, Math.round((nowMs - verifiedMs) / 1000))
      : null

  return {
    ...input.lastVerified,
    checkedAt: nowIso,
    lastVerifiedAt: verifiedAt,
    sourceStatus: 'cached_last_verified',
    fromCache: true,
    refreshingInBackground: Boolean(input.refreshingInBackground),
    liveVerificationError: input.liveVerificationError ?? null,
    validationDiagnostics: input.validationDiagnostics ?? input.lastVerified.validationDiagnostics ?? null,
    staleAgeSec,
    trigger: input.trigger,
    connected: input.liveConnected,
    accountChangedSinceLastCheck: false,
  }
}

export type StrictVideoModelResolutionResult =
  | {
      ok: true
      model: FlowProviderModelOption
      quotedCredits: number | null
      pricingStatus: FlowModelPricingStatus
    }
  | {
      ok: false
      code:
        | 'FLOW_VIDEO_MODEL_UNAVAILABLE'
        | 'FREE_MODALITY_UNAVAILABLE'
        | 'FREE_MODALITY_BECAME_PAID'
        | 'PROVIDER_COST_NOT_IDENTIFIED'
      message: string
      requestedModel: string
      availableModels: string[]
      quotedCredits?: number | null
    }

/**
 * Resolução fiel do modelo de vídeo / B-roll escolhido pelo usuário contra os modelos reais da conta Google Flow:
 * - Reconhece alterações de nomenclatura do Google (sufixos Legacy, Deprecated, Preview, datas) sem quebrar o seletor.
 * - NUNCA faz fallback automático para outro modelo nem troca modalidade Lower Priority por paga silenciosamente.
 * - Custo desconhecido no catálogo não bloqueia execução (é reportado como `pricingStatus: 'unknown'`);
 *   o próprio Google Flow controla os limites reais da conta.
 */
export function resolveStrictVideoModelForAccount(
  requestedModelRaw: string | null | undefined,
  availableLiveVideoModels: readonly FlowProviderModelOption[],
  opts?: {
    durationSec?: number | null
    resolution?: string | null
    expectedFreeOnly?: boolean
    requireConfirmedCost?: boolean
  },
): StrictVideoModelResolutionResult {
  const requestedModel = String(requestedModelRaw ?? '').trim()
  const validCandidates = availableLiveVideoModels.filter(
    (m) => m.supportsVideo !== false && Boolean(m.id?.trim()),
  )
  const availableNames = validCandidates.map((m) => m.id.trim())

  if (validCandidates.length === 0) {
    return {
      ok: false,
      code:
        opts?.expectedFreeOnly === true && isLowerPriorityModelName(requestedModel)
          ? 'FREE_MODALITY_UNAVAILABLE'
          : 'FLOW_VIDEO_MODEL_UNAVAILABLE',
      requestedModel: requestedModel || '(não selecionado)',
      availableModels: [],
      message:
        'Nenhum modelo de vídeo disponível foi confirmado na conta Google Flow conectada. Execução bloqueada sem fallback automático.',
    }
  }

  let matched: FlowProviderModelOption | undefined
  if (requestedModel) {
    matched = matchFlowModelOption(requestedModel, validCandidates) ?? undefined
    if (!matched) {
      const wasLowerPriority = isLowerPriorityModelName(requestedModel)
      return {
        ok: false,
        code:
          opts?.expectedFreeOnly === true && wasLowerPriority
            ? 'FREE_MODALITY_UNAVAILABLE'
            : 'FLOW_VIDEO_MODEL_UNAVAILABLE',
        requestedModel,
        availableModels: availableNames,
        message: wasLowerPriority
          ? `A modalidade Lower Priority "${requestedModel}" não está disponível nesta conta Google Flow no momento. Modelos disponíveis na conta: ${availableNames.join(', ')}. O Atlas nunca faz fallback automático para outra modalidade.`
          : `O modelo de vídeo selecionado "${requestedModel}" não está disponível na sua conta Google Flow. Modelos disponíveis via FlowPilot: ${availableNames.join(', ')}. Selecione um modelo disponível — o Atlas não substitui o modelo automaticamente.`,
      }
    }
  } else {
    const confirmedFree = validCandidates.find(
      (m) => resolveVariantCreditQuote(m.credits, opts) === 0,
    )
    if (opts?.expectedFreeOnly && !confirmedFree) {
      return {
        ok: false,
        code: 'FREE_MODALITY_UNAVAILABLE',
        requestedModel: '(modalidade gratuita)',
        availableModels: availableNames,
        message: `Nenhuma modalidade de vídeo gratuita (0 créditos) está disponível na conta Google Flow atual. Modelos disponíveis: ${availableNames.join(', ')}. O Atlas não substitui por modalidade paga automaticamente.`,
      }
    }
    matched = confirmedFree ?? validCandidates[0]
  }

  if (!matched) {
    return {
      ok: false,
      code: 'FLOW_VIDEO_MODEL_UNAVAILABLE',
      requestedModel: requestedModel || '(nenhum)',
      availableModels: availableNames,
      message: 'Nenhum modelo de vídeo compatível encontrado na conta Google Flow.',
    }
  }

  const quotedCredits = resolveVariantCreditQuote(matched.credits, opts)
  if (opts?.requireConfirmedCost === true && (quotedCredits == null || !Number.isFinite(quotedCredits))) {
    return {
      ok: false,
      code: 'PROVIDER_COST_NOT_IDENTIFIED',
      requestedModel: matched.id,
      availableModels: availableNames,
      quotedCredits: null,
      message: `Não foi possível confirmar o custo real em créditos do modelo "${matched.id}" na conta Google Flow.`,
    }
  }

  if (opts?.expectedFreeOnly === true && quotedCredits != null && quotedCredits > 0) {
    return {
      ok: false,
      code: 'FREE_MODALITY_BECAME_PAID',
      requestedModel: matched.id,
      availableModels: availableNames,
      quotedCredits,
      message: `A modalidade "${matched.id}" está cobrando ${quotedCredits} créditos/geração nesta conta.`,
    }
  }

  const pricingStatus: FlowModelPricingStatus =
    quotedCredits === 0
      ? 'confirmed_free'
      : quotedCredits != null && quotedCredits > 0
        ? 'confirmed_paid'
        : 'unknown'

  return {
    ok: true,
    model: matched,
    quotedCredits,
    pricingStatus,
  }
}

export interface ProductionCostForecast {
  pendingImagesCount: number
  pendingVideosCount: number
  imageUnitCredits: number | null
  imagePricingStatus: FlowModelPricingStatus
  videoUnitCredits: number | null
  videoPricingStatus: FlowModelPricingStatus
  /** Soma confirmada dos créditos previstos (apenas quando nenhum item pendente tem custo desconhecido). */
  knownPendingCredits: number | null
  /** `true` quando todos os itens pendentes possuem custo `0` confirmado. */
  allConfirmedFree: boolean
  /** `true` quando ao menos um item pendente tem custo desconhecido (bloqueia execução até verificação). */
  hasUnknownCost: boolean
  summaryLabel: string
}

export function computeProductionCostForecast(input: {
  pendingImagesCount: number
  imageModelCredits: number | null
  imagePricingStatus: FlowModelPricingStatus
  pendingVideosCount?: number
  videoModelCredits?: number | null
  videoPricingStatus?: FlowModelPricingStatus
}): ProductionCostForecast {
  const pendingImgs = Math.max(0, Math.floor(input.pendingImagesCount))
  const pendingVids = Math.max(0, Math.floor(input.pendingVideosCount ?? 0))

  const imgUnknown = pendingImgs > 0 && (input.imagePricingStatus === 'unknown' || input.imageModelCredits == null)
  const vidUnknown =
    pendingVids > 0 &&
    ((input.videoPricingStatus ?? 'unknown') === 'unknown' || input.videoModelCredits == null)

  const hasUnknownCost = imgUnknown || vidUnknown
  const knownPendingCredits = hasUnknownCost
    ? null
    : Number(
        (
          pendingImgs * (input.imageModelCredits ?? 0) +
          pendingVids * (input.videoModelCredits ?? 0)
        ).toFixed(4),
      )

  const allConfirmedFree = !hasUnknownCost && knownPendingCredits === 0
  let summaryLabel: string
  if (hasUnknownCost) {
    summaryLabel = 'Custo desconhecido (verificar FlowPilot)'
  } else if (knownPendingCredits === 0) {
    summaryLabel = '0 créd. (gratuito confirmado)'
  } else {
    summaryLabel = `${knownPendingCredits} créd. (confirmado)`
  }

  return {
    pendingImagesCount: pendingImgs,
    pendingVideosCount: pendingVids,
    imageUnitCredits: input.imageModelCredits,
    imagePricingStatus: input.imagePricingStatus,
    videoUnitCredits: input.videoModelCredits ?? null,
    videoPricingStatus: input.videoPricingStatus ?? 'unknown',
    knownPendingCredits,
    allConfirmedFree,
    hasUnknownCost,
    summaryLabel,
  }
}

/**
 * Identifica bloqueios financeiros artificiais LEGADOS exclusivos do Google Flow que foram removidos
 * pela política simplificada ("O Google controla os limites da conta. O usuário escolhe os modelos.").
 *
 * IMPORTANTE: JAMAIS corresponde a travas de orçamento USD do RunPod (`BUDGET_LIMIT_REACHED`,
 * `BUDGET_AUTHORIZATION_REQUIRED`, `BUDGET_USD_EXCEEDED`, `PAID_GPU_AUTHORIZATION_REQUIRED`) nem a
 * erros reais reportados diretamente pelo Google Flow (`FLOW_INSUFFICIENT_CREDITS`,
 * `FLOW_PLAN_BENEFIT_EXHAUSTED`, `FLOW_*_MODEL_UNAVAILABLE`, `FLOW_SESSION_NOT_AUTHENTICATED`).
 */
export function isLegacyArtificialFlowFinancialBlock(text: string | null | undefined): boolean {
  const s = (text ?? '').trim()
  if (!s) return false
  // Nunca classificar travas de orçamento RunPod/GPU nem erros reais de saldo/benefício do Google Flow
  if (
    /\b(BUDGET_LIMIT_REACHED|BUDGET_AUTHORIZATION_REQUIRED|BUDGET_USD_EXCEEDED|BUDGET_COMFY_JOBS_EXCEEDED|PAID_GPU_AUTHORIZATION_REQUIRED|FLOW_INSUFFICIENT_CREDITS|FLOW_PLAN_BENEFIT_EXHAUSTED|FLOW_IMAGE_MODEL_UNAVAILABLE|FLOW_VIDEO_MODEL_UNAVAILABLE|FLOW_SESSION_NOT_AUTHENTICATED)\b/i.test(
      s,
    )
  ) {
    return false
  }
  return /\b(FREE_MODALITY_BECAME_PAID|FREE_MODALITY_UNAVAILABLE|PROVIDER_COST_NOT_IDENTIFIED|PROVIDER_FLOW_BALANCE_INSUFFICIENT|INSUFFICIENT_PROVIDER_BALANCE|VIDEO_UPSCALE_DISABLED|cost_guard_free_became_paid|BUDGET_CREDITS_EXCEEDED|BUDGET_IMAGES_EXCEEDED|BUDGET_VIDEOS_EXCEEDED)\b|passou\s+a\s+cobrar|custo\s+inesperado|Teto\s+de\s+cr[eé]ditos\s+excedido|modalidade\s+gratuita.*cobran/i.test(
    s,
  )
}
