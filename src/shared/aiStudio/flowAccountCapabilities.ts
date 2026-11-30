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
  profileDir: string | null
  /** Assinatura determinística da conta/benefícios para detectar troca de conta ou mudança de benefícios. */
  accountFingerprint: string | null
  accountChangedSinceLastCheck?: boolean
  flowPilotVersion: string | null
  flowBalanceCredits: number | null
  flowBalanceReadAt: string | null
  limits: {
    maxConcurrency: number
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
  const k = normalizeFlowModelKey(id)
  if (kind === 'image') {
    if (k === 'nano banana pro') {
      return 'Máxima fidelidade facial, detalhes finos, tatuagens e consistência visual.'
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
  return {
    id: raw.id.trim(),
    label: (raw.label || raw.id).trim(),
    kind,
    availableInAccount: true,
    discoveredLive,
    isLowerPriority: isLowerPriorityModelName(raw.id) || isLowerPriorityModelName(raw.label),
    isOmni: isOmniModelName(raw.id) || isOmniModelName(raw.label),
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
    description: describeKnownModel(raw.id, kind),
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

  const imageModels = rawLiveImages
    .filter((m) => m.supportsImage !== false && Boolean(m.id?.trim()))
    .map((m) => toDiscoveredModality(m, 'image', true))
    .sort((a, b) => {
      const rank = (id: string) => {
        const k = normalizeFlowModelKey(id)
        if (k === 'nano banana pro') return 1
        if (k === 'nano banana 2.1') return 2
        if (k === 'nano banana 2 lite') return 3
        return 10
      }
      const diff = rank(a.id) - rank(b.id)
      return diff !== 0 ? diff : a.label.localeCompare(b.label)
    })

  const videoModels = rawLiveVideos
    .filter((m) => m.supportsVideo !== false && Boolean(m.id?.trim()))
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
    profileDir,
    accountFingerprint,
    accountChangedSinceLastCheck,
    flowPilotVersion: input.flowPilotVersion ?? caps?.flowPilotVersion ?? null,
    flowBalanceCredits: credits?.flowBalance?.credits ?? null,
    flowBalanceReadAt: credits?.flowBalance?.readAt ?? null,
    limits: {
      maxConcurrency: caps?.maxConcurrency ?? 1,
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
      quotedCredits: number
      pricingStatus: 'confirmed_free' | 'confirmed_paid'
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
 * Resolução ESTRITA (fail-closed) para modelos de vídeo / B-roll do Google Flow:
 * - Nunca faz fallback automático de modalidade gratuita (ex.: Lower Priority) para modalidade paga.
 * - Nunca substitui silenciosamente um modelo indisponível na conta do usuário.
 * - Bloqueia com `PROVIDER_COST_NOT_IDENTIFIED` quando o custo real não pôde ser confirmado.
 */
export function resolveStrictVideoModelForAccount(
  requestedModelRaw: string | null | undefined,
  availableLiveVideoModels: readonly FlowProviderModelOption[],
  opts?: {
    durationSec?: number | null
    resolution?: string | null
    expectedFreeOnly?: boolean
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
      code: isLowerPriorityModelName(requestedModel)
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
    const reqKey = normalizeFlowModelKey(requestedModel)
    matched = validCandidates.find(
      (m) => normalizeFlowModelKey(m.id) === reqKey || normalizeFlowModelKey(m.label) === reqKey,
    )
    if (!matched) {
      const wasLowerPriority = isLowerPriorityModelName(requestedModel)
      return {
        ok: false,
        code: wasLowerPriority ? 'FREE_MODALITY_UNAVAILABLE' : 'FLOW_VIDEO_MODEL_UNAVAILABLE',
        requestedModel,
        availableModels: availableNames,
        message: wasLowerPriority
          ? `A modalidade Lower Priority "${requestedModel}" não está disponível nesta conta Google Flow no momento. Modelos disponíveis na conta: ${availableNames.join(', ')}. O Atlas nunca faz fallback automático de uma modalidade gratuita para uma modalidade paga.`
          : `O modelo de vídeo selecionado "${requestedModel}" não está disponível na sua conta Google Flow. Modelos disponíveis via FlowPilot: ${availableNames.join(', ')}. Selecione um modelo disponível — o Atlas não substitui o modelo automaticamente.`,
      }
    }
  } else {
    // Sem modelo especificado: escolhe apenas entre os modelos realmente disponíveis na conta (preferindo gratuito confirmado se existir; se esperado gratuito e não houver, bloqueia!)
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
  if (quotedCredits == null || !Number.isFinite(quotedCredits)) {
    return {
      ok: false,
      code: 'PROVIDER_COST_NOT_IDENTIFIED',
      requestedModel: matched.id,
      availableModels: availableNames,
      quotedCredits: null,
      message: `Não foi possível confirmar o custo real em créditos do modelo "${matched.id}" na conta Google Flow. Execução bloqueada até confirmação do custo.`,
    }
  }

  if (opts?.expectedFreeOnly && quotedCredits > 0) {
    return {
      ok: false,
      code: 'FREE_MODALITY_BECAME_PAID',
      requestedModel: matched.id,
      availableModels: availableNames,
      quotedCredits,
      message: `A modalidade "${matched.id}" não é gratuita nesta conta (custo atual: ${quotedCredits} créditos/geração) — o Atlas nunca troca silenciosamente uma modalidade gratuita por paga. Fila pausada sem consumir créditos.`,
    }
  }

  return {
    ok: true,
    model: matched,
    quotedCredits,
    pricingStatus: quotedCredits === 0 ? 'confirmed_free' : 'confirmed_paid',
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
