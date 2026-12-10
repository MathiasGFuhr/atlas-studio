import fs from 'node:fs'
import path from 'node:path'
import { getUserDataPath } from '../../paths'
import { logger } from '../logging/logger'
import {
  DEFAULT_FLOWPILOT_HTTP_URL,
  FlowPilotHttpProvider,
  resolveFlowPilotToken,
} from '../flow/video/FlowPilotHttpProvider'
import {
  invalidateFlowPreflightCache,
  isFlowSessionBusyError,
} from '../flow/flowPreflightCache'
import {
  buildCachedLastVerifiedFallbackSnapshot,
  buildFlowAccountCapabilitiesSnapshot,
  type FlowAccountCapabilitiesRequestOptions,
  type FlowAccountCapabilitiesSnapshot,
  type FlowAccountDiscoveryTrigger,
  type FlowAccountValidationDiagnostics,
  type FlowValidationStageDiagnostic,
  type FlowValidationStageId,
} from '../../../shared/aiStudio/flowAccountCapabilities'

export type FlowAccountProbeProvider = Partial<
  Pick<FlowPilotHttpProvider, 'getHealth' | 'capabilities' | 'getCredits' | 'runDoctor'>
>

export interface FlowAccountTimeoutConfig {
  overallTimeoutMs?: number
  httpTimeoutMs?: number
  maxTransientRetries?: number
  retryDelayMs?: number
  maxRetryDelayMs?: number
}

export interface FlowAccountCapabilitiesServiceOptions {
  /** Fornecedor injetado (usado em testes ou quando há provider customizado no executor). */
  getInjectedProvider?: () => FlowAccountProbeProvider | null
  /** Callback opcional somente-partida para garantir que o FlowPilot local esteja online quando responder `fetch failed` / offline. */
  ensureServiceReady?: () => Promise<{ ready: boolean; started?: boolean; error?: string }>
  /** Provedor dinâmico opcional de configuração de timeout e retentativas (ex.: `settingsRepository`). */
  getTimeoutConfig?: () => FlowAccountTimeoutConfig | null | undefined
  /** Caminho customizado do cache persistente em disco (padrão: `<userData>/ai-studio-cache/flow-account-capabilities.json`). */
  cacheFilePath?: string | null
  /** Desabilita persistência em disco (útil para testes isolados em memória). */
  persistCache?: boolean
  /** TTL em ms durante o qual leituras normais servem o cache imediatamente sem reconsultar o FlowPilot. */
  freshTtlMs?: number
  /** TTL em ms durante o qual `pre_generation` / `pre_batch` reaproveitam verificação ao vivo recente da mesma conta após confirmar `/health` (padrão: 6 h). */
  preGenerationFreshTtlMs?: number
  /** Intervalo mínimo em ms entre duas consultas silenciosas em segundo plano (anti-spam). */
  backgroundRefreshCooldownMs?: number
  /** Prazo máximo global em ms para uma tentativa de consulta ao vivo (configurável; padrão: 110000 ms). */
  overallTimeoutMs?: number
  /** Timeout HTTP individual (ms) passado ao cliente FlowPilot para `/models` (padrão: 95000 ms). */
  httpTimeoutMs?: number
  /** Número máximo de retentativas automáticas com backoff progressivo para erros transitórios (padrão: 2). */
  maxTransientRetries?: number
  /** Delay base (ms) para o backoff exponencial progressivo (padrão: 1200 ms). */
  retryDelayMs?: number
  /** Teto (ms) do delay entre retentativas no backoff progressivo (padrão: 12000 ms). */
  maxRetryDelayMs?: number
  /** Callback opcional emitido a cada atualização relevante do snapshot (para push IPC às abas). */
  onSnapshotUpdated?: (snapshot: FlowAccountCapabilitiesSnapshot) => void
}

interface PersistedFlowCapabilitiesEnvelope {
  schemaVersion: 1
  savedAt: string
  snapshot: FlowAccountCapabilitiesSnapshot
}

const DEFAULT_FRESH_TTL_MS = 60_000
const DEFAULT_PRE_GENERATION_FRESH_TTL_MS = 6 * 60 * 60_000
const FLOW_ACCOUNT_BUSY_REUSE_MAX_AGE_MS = 6 * 60 * 60_000
const DEFAULT_BG_COOLDOWN_MS = 15_000
const DEFAULT_OVERALL_TIMEOUT_MS = 110_000
const DEFAULT_HTTP_TIMEOUT_MS = 95_000
const DEFAULT_MAX_RETRIES = 2
const DEFAULT_RETRY_DELAY_MS = 1_200
const DEFAULT_MAX_RETRY_DELAY_MS = 12_000

const STAGE_LABELS: Record<FlowValidationStageId, string> = {
  service_health: 'Serviço FlowPilot',
  dom_compatibility: 'Compatibilidade DOM / Seletores',
  browser_session: 'Sessão do navegador (Chrome)',
  authentication: 'Autenticação Google Flow',
  models_discovery: 'Descoberta de modelos e custos',
  credits_balance: 'Saldo e limites da conta',
  pending_jobs_reconciliation: 'Reconciliação de jobs pendentes',
}

function readEnvPositiveInt(name: string): number | undefined {
  const raw = process.env[name]?.trim()
  if (!raw) return undefined
  const num = Number(raw)
  return Number.isFinite(num) && num >= 0 ? Math.floor(num) : undefined
}

function clampTimeoutMs(value: number): number {
  return Math.max(4_000, Math.min(180_000, Math.round(value)))
}

function clampRetries(value: number): number {
  return Math.max(0, Math.min(5, Math.floor(value)))
}

export function computeProgressiveBackoffMs(
  attempt: number,
  baseDelayMs = DEFAULT_RETRY_DELAY_MS,
  maxDelayMs = DEFAULT_MAX_RETRY_DELAY_MS,
): number {
  const safeAttempt = Math.max(1, Math.floor(attempt))
  const safeBase = Math.max(20, Math.round(baseDelayMs))
  const safeMax = Math.max(safeBase, Math.round(maxDelayMs))
  return Math.min(safeMax, Math.round(safeBase * Math.pow(2, safeAttempt - 1)))
}

/** Perfil do Chrome do FlowPilot inalterado (o probe ocupado pode não informar o perfil; nesse caso não há troca detectável). */
function isSameFlowProfile(live: string | null | undefined, verified: string | null | undefined): boolean {
  const norm = (p: string | null | undefined) => (p ? p.trim().replace(/[\\/]+$/, '').toLowerCase() : '')
  const a = norm(live)
  const b = norm(verified)
  return !a || !b || a === b
}

function isVerifiedSnapshot(snap: FlowAccountCapabilitiesSnapshot | null | undefined): boolean {
  if (!snap) return false
  return Boolean(
    snap.discoveredLive &&
      snap.authenticated &&
      (snap.imageModels.length > 0 || snap.videoModels.length > 0),
  )
}

export function isTransientProbeError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase()
  if (
    msg.includes('signed_out') ||
    msg.includes('não autenticada') ||
    msg.includes('nao autenticada') ||
    msg.includes('unauthorized') ||
    msg.includes('401') ||
    msg.includes('403')
  ) {
    return false
  }
  return (
    msg.includes('abort') ||
    msg.includes('timeout') ||
    msg.includes('timed out') ||
    msg.includes('excedeu o tempo limite') ||
    msg.includes('tempo limite') ||
    msg.includes('econnreset') ||
    msg.includes('econnrefused') ||
    msg.includes('etimedout') ||
    msg.includes('enotfound') ||
    msg.includes('fetch failed') ||
    msg.includes('socket') ||
    msg.includes('und_err') ||
    msg.includes('network') ||
    msg.includes('temporarily unavailable') ||
    msg.includes('job_running') ||
    msg.includes('ocupado') ||
    msg.includes('502') ||
    msg.includes('503') ||
    msg.includes('504')
  )
}

function formatTimeShortPtBr(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (!Number.isFinite(d.getTime())) return ''
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

async function withOverallTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} excedeu o tempo limite (${Math.round(timeoutMs / 1000)}s).`))
    }, timeoutMs)
  })
  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

interface ProbeExecutionTracker {
  stages: FlowValidationStageDiagnostic[]
  currentStage: FlowValidationStageId | null
  currentStageStartedAtMs: number
  healthReportsBusy: boolean
  recordStage: (
    stage: FlowValidationStageId,
    status: FlowValidationStageDiagnostic['status'],
    durationMs: number,
    message: string,
    errorCode?: string | null,
  ) => void
  beginStage: (stage: FlowValidationStageId) => number
}

function createProbeTracker(): ProbeExecutionTracker {
  const stages: FlowValidationStageDiagnostic[] = []
  const tracker: ProbeExecutionTracker = {
    stages,
    currentStage: null,
    currentStageStartedAtMs: Date.now(),
    healthReportsBusy: false,
    beginStage(stage) {
      const now = Date.now()
      tracker.currentStage = stage
      tracker.currentStageStartedAtMs = now
      return now
    },
    recordStage(stage, status, durationMs, message, errorCode = null) {
      const idx = stages.findIndex((s) => s.stage === stage)
      const entry: FlowValidationStageDiagnostic = {
        stage,
        label: STAGE_LABELS[stage],
        status,
        durationMs: Math.max(0, Math.round(durationMs)),
        message,
        ...(errorCode ? { errorCode } : {}),
      }
      if (idx >= 0) {
        stages[idx] = entry
      } else {
        stages.push(entry)
      }
      if (tracker.currentStage === stage) {
        tracker.currentStage = null
      }
    },
  }
  return tracker
}

/**
 * Serviço centralizado e persistente de descoberta de conta, saldo, modelos e benefícios Google Flow via FlowPilot.
 *
 * Garantias:
 * - Single-flight estrito (deduplicação total entre todas as abas e serviços).
 * - Consultas estritamente sequenciais no FlowPilot (sem bombardear `RealFlowDriver.onPage` nem disparar `/doctor` à toa).
 * - Timeouts configuráveis + retentativas automáticas com backoff exponencial progressivo (incluindo timeouts em PT-BR).
 * - Diagnóstico individualizado de cada etapa da validação (`validationDiagnostics`).
 * - Recuperação automática de falhas temporárias de comunicação (sem encerrar processos em andamento).
 * - Cache persistente isolado por perfil (`<userData>/ai-studio-cache/flow-account-capabilities.json`) com horário verificado.
 * - Validação ao vivo obrigatória (`requireFreshLiveValidation: true`) antes de iniciar gerações ou lotes (sem mocks, custos fixos ou bypass).
 * - Invalidação imediata do cache ao trocar de conta (`account_switch`).
 */
export class FlowAccountCapabilitiesService {
  private readonly getInjectedProvider?: () => FlowAccountProbeProvider | null
  private readonly ensureServiceReady?: () => Promise<{ ready: boolean; started?: boolean; error?: string }>
  private readonly getTimeoutConfig?: () => FlowAccountTimeoutConfig | null | undefined
  private readonly persistCache: boolean
  private readonly customCacheFilePath?: string | null
  private readonly freshTtlMs: number
  private readonly preGenerationFreshTtlMs: number
  private readonly bgCooldownMs: number
  private readonly explicitOverallTimeoutMs?: number
  private readonly explicitHttpTimeoutMs?: number
  private readonly explicitMaxTransientRetries?: number
  private readonly explicitRetryDelayMs?: number
  private readonly explicitMaxRetryDelayMs?: number
  private readonly listeners = new Set<(snapshot: FlowAccountCapabilitiesSnapshot) => void>()

  private sharedHttpProvider: FlowPilotHttpProvider | null = null
  private lastVerifiedSnapshot: FlowAccountCapabilitiesSnapshot | null = null
  private lastDeliveredSnapshot: FlowAccountCapabilitiesSnapshot | null = null
  private lastKnownProfileDir: string | null = null
  private lastLiveAttemptFinishedAtMs = 0
  private inFlightRefresh: {
    promise: Promise<FlowAccountCapabilitiesSnapshot>
    trigger: FlowAccountDiscoveryTrigger
    requireFreshLiveValidation: boolean
    startedAtMs: number
  } | null = null
  private cacheLoadedFromDisk = false

  constructor(opts: FlowAccountCapabilitiesServiceOptions = {}) {
    this.getInjectedProvider = opts.getInjectedProvider
    this.ensureServiceReady = opts.ensureServiceReady
    this.getTimeoutConfig = opts.getTimeoutConfig
    this.persistCache = opts.persistCache ?? true
    this.customCacheFilePath = opts.cacheFilePath
    this.freshTtlMs = Math.max(5_000, opts.freshTtlMs ?? DEFAULT_FRESH_TTL_MS)
    this.preGenerationFreshTtlMs = Math.max(
      0,
      opts.preGenerationFreshTtlMs ?? DEFAULT_PRE_GENERATION_FRESH_TTL_MS,
    )
    this.bgCooldownMs = Math.max(2_000, opts.backgroundRefreshCooldownMs ?? DEFAULT_BG_COOLDOWN_MS)
    this.explicitOverallTimeoutMs =
      opts.overallTimeoutMs !== undefined ? clampTimeoutMs(opts.overallTimeoutMs) : undefined
    this.explicitHttpTimeoutMs =
      opts.httpTimeoutMs !== undefined ? clampTimeoutMs(opts.httpTimeoutMs) : undefined
    this.explicitMaxTransientRetries =
      opts.maxTransientRetries !== undefined ? clampRetries(opts.maxTransientRetries) : undefined
    this.explicitRetryDelayMs =
      opts.retryDelayMs !== undefined ? Math.max(20, Math.round(opts.retryDelayMs)) : undefined
    this.explicitMaxRetryDelayMs =
      opts.maxRetryDelayMs !== undefined ? Math.max(50, Math.round(opts.maxRetryDelayMs)) : undefined
    if (opts.onSnapshotUpdated) {
      this.listeners.add(opts.onSnapshotUpdated)
    }
  }

  private resolveEffectiveTiming(reqOpts?: {
    timeoutMs?: number
    maxTransientRetries?: number
  }): {
    overallTimeoutMs: number
    httpTimeoutMs: number
    maxTransientRetries: number
    retryDelayMs: number
    maxRetryDelayMs: number
  } {
    let dynamicCfg: FlowAccountTimeoutConfig | null | undefined = null
    try {
      dynamicCfg = this.getTimeoutConfig?.()
    } catch {
      dynamicCfg = null
    }
    const envOverall = readEnvPositiveInt('ATLAS_FLOW_ACCOUNT_PROBE_TIMEOUT_MS')
    const envHttp = readEnvPositiveInt('ATLAS_FLOW_ACCOUNT_PROBE_HTTP_TIMEOUT_MS')
    const envRetries = readEnvPositiveInt('ATLAS_FLOW_ACCOUNT_PROBE_MAX_RETRIES')
    const envRetryBase = readEnvPositiveInt('ATLAS_FLOW_ACCOUNT_PROBE_RETRY_BASE_MS')

    const overallTimeoutMs = clampTimeoutMs(
      reqOpts?.timeoutMs ??
        this.explicitOverallTimeoutMs ??
        envOverall ??
        dynamicCfg?.overallTimeoutMs ??
        DEFAULT_OVERALL_TIMEOUT_MS,
    )
    const derivedHttpTimeout = Math.max(
      12_000,
      Math.min(DEFAULT_HTTP_TIMEOUT_MS, overallTimeoutMs - 10_000),
    )
    const httpTimeoutMs = clampTimeoutMs(
      this.explicitHttpTimeoutMs ??
        envHttp ??
        dynamicCfg?.httpTimeoutMs ??
        (overallTimeoutMs >= DEFAULT_OVERALL_TIMEOUT_MS ? DEFAULT_HTTP_TIMEOUT_MS : derivedHttpTimeout),
    )
    const maxTransientRetries = clampRetries(
      reqOpts?.maxTransientRetries ??
        this.explicitMaxTransientRetries ??
        envRetries ??
        dynamicCfg?.maxTransientRetries ??
        DEFAULT_MAX_RETRIES,
    )
    const retryDelayMs = Math.max(
      20,
      Math.round(
        this.explicitRetryDelayMs ??
          envRetryBase ??
          dynamicCfg?.retryDelayMs ??
          DEFAULT_RETRY_DELAY_MS,
      ),
    )
    const maxRetryDelayMs = Math.max(
      retryDelayMs,
      Math.round(
        this.explicitMaxRetryDelayMs ?? dynamicCfg?.maxRetryDelayMs ?? DEFAULT_MAX_RETRY_DELAY_MS,
      ),
    )
    return {
      overallTimeoutMs,
      httpTimeoutMs,
      maxTransientRetries,
      retryDelayMs,
      maxRetryDelayMs,
    }
  }

  subscribe(listener: (snapshot: FlowAccountCapabilitiesSnapshot) => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emit(snapshot: FlowAccountCapabilitiesSnapshot): void {
    this.lastDeliveredSnapshot = snapshot
    for (const listener of this.listeners) {
      try {
        listener(snapshot)
      } catch {
        /* ignora erro isolado de ouvinte */
      }
    }
  }

  private resolveCacheFilePath(): string | null {
    if (!this.persistCache) return null
    if (this.customCacheFilePath !== undefined) return this.customCacheFilePath
    try {
      const userData = getUserDataPath()
      if (!userData) return null
      return path.join(userData, 'ai-studio-cache', 'flow-account-capabilities.json')
    } catch {
      return null
    }
  }

  private ensureDiskCacheLoaded(): void {
    if (this.cacheLoadedFromDisk) return
    this.cacheLoadedFromDisk = true
    const filePath = this.resolveCacheFilePath()
    if (!filePath) return
    try {
      if (!fs.existsSync(filePath)) return
      const raw = fs.readFileSync(filePath, 'utf8')
      if (!raw.trim()) return
      const parsed = JSON.parse(raw) as Partial<PersistedFlowCapabilitiesEnvelope>
      if (parsed?.schemaVersion !== 1 || !parsed.snapshot) return
      if (!isVerifiedSnapshot(parsed.snapshot)) return

      const verifiedAt = parsed.snapshot.lastVerifiedAt ?? parsed.snapshot.checkedAt
      this.lastVerifiedSnapshot = {
        ...parsed.snapshot,
        lastVerifiedAt: verifiedAt,
        sourceStatus: 'cached_last_verified',
        fromCache: true,
        refreshingInBackground: false,
      }
      if (parsed.snapshot.profileDir) {
        this.lastKnownProfileDir = parsed.snapshot.profileDir
      }
      this.lastDeliveredSnapshot = this.lastVerifiedSnapshot
    } catch (err) {
      logger.warn('ai_studio.flow_account_cache.load_failed', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private persistVerifiedSnapshot(snapshot: FlowAccountCapabilitiesSnapshot): void {
    const filePath = this.resolveCacheFilePath()
    if (!filePath) return
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true })
      const payload: PersistedFlowCapabilitiesEnvelope = {
        schemaVersion: 1,
        savedAt: new Date().toISOString(),
        snapshot: {
          ...snapshot,
          lastVerifiedAt: snapshot.lastVerifiedAt ?? snapshot.checkedAt,
          sourceStatus: 'live',
          fromCache: false,
          refreshingInBackground: false,
          liveVerificationError: null,
        },
      }
      const tmpPath = `${filePath}.${process.pid}.tmp`
      fs.writeFileSync(tmpPath, JSON.stringify(payload, null, 2), 'utf8')
      fs.renameSync(tmpPath, filePath)
    } catch (err) {
      logger.warn('ai_studio.flow_account_cache.save_failed', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private removeDiskCache(): void {
    const filePath = this.resolveCacheFilePath()
    if (!filePath) return
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath)
      }
    } catch {
      /* ignora erro ao remover cache */
    }
  }

  /**
   * Invalida imediatamente o cache em memória e em disco (ex.: ao trocar de conta Google Flow).
   * Preserva `previousFingerprint` apenas no retorno para que a próxima descoberta sinalize `accountChangedSinceLastCheck`.
   */
  invalidateCache(reason = 'account_switch'): string | null {
    this.ensureDiskCacheLoaded()
    const prevFingerprint = this.lastVerifiedSnapshot?.accountFingerprint ?? null
    this.lastVerifiedSnapshot = null
    this.lastDeliveredSnapshot = null
    this.lastKnownProfileDir = null
    this.lastLiveAttemptFinishedAtMs = 0
    this.sharedHttpProvider = null
    this.removeDiskCache()
    invalidateFlowPreflightCache(`account_capabilities:${reason}`)
    logger.info('ai_studio.flow_account_cache.invalidated', { reason })
    return prevFingerprint
  }

  /** Retorna de forma síncrona (0ms) o último snapshot conhecido (memória ou cache persistente em disco). */
  getCachedSnapshot(): FlowAccountCapabilitiesSnapshot | null {
    this.ensureDiskCacheLoaded()
    const base = this.lastDeliveredSnapshot ?? this.lastVerifiedSnapshot
    if (!base) return null
    if (!isVerifiedSnapshot(base)) return base

    const verifiedAt = base.lastVerifiedAt ?? base.checkedAt
    const ageMs = Math.max(0, Date.now() - Date.parse(verifiedAt))
    const isFresh = Number.isFinite(ageMs) && ageMs < this.freshTtlMs
    return {
      ...base,
      lastVerifiedAt: verifiedAt,
      sourceStatus: isFresh ? 'cached_fresh' : 'cached_last_verified',
      fromCache: true,
      refreshingInBackground: Boolean(this.inFlightRefresh),
      staleAgeSec: Number.isFinite(ageMs) ? Math.round(ageMs / 1000) : null,
    }
  }

  private getProvider(httpTimeoutMs: number): FlowAccountProbeProvider {
    const injected = this.getInjectedProvider?.()
    if (injected) return injected
    if (!this.sharedHttpProvider) {
      this.sharedHttpProvider = new FlowPilotHttpProvider(() => ({
        httpUrl: DEFAULT_FLOWPILOT_HTTP_URL,
        authToken: resolveFlowPilotToken().token,
        timeoutMs: this.resolveEffectiveTiming().httpTimeoutMs || httpTimeoutMs,
      }))
    }
    return this.sharedHttpProvider
  }

  /**
   * Consulta centralizada, deduplicada e resiliente da conta Google Flow via FlowPilot.
   */
  async getCapabilities(
    opts: FlowAccountCapabilitiesRequestOptions = {},
  ): Promise<FlowAccountCapabilitiesSnapshot> {
    this.ensureDiskCacheLoaded()
    const trigger: FlowAccountDiscoveryTrigger = opts.trigger ?? 'manual_refresh'
    const isAccountSwitch = trigger === 'account_switch'
    const requireFreshLiveValidation = Boolean(
      opts.requireFreshLiveValidation ||
        trigger === 'pre_batch' ||
        trigger === 'pre_generation' ||
        isAccountSwitch,
    )
    const forceRefresh = Boolean(opts.forceRefresh || requireFreshLiveValidation)
    const allowStaleWhileRevalidate = Boolean(
      opts.allowStaleWhileRevalidate && !forceRefresh && !requireFreshLiveValidation,
    )
    const timing = this.resolveEffectiveTiming({
      timeoutMs: opts.timeoutMs,
      maxTransientRetries: opts.maxTransientRetries,
    })

    // 1. Troca de conta: invalida imediatamente o cache antigo (memória + disco) preservando apenas o fingerprint anterior
    let previousFingerprint = this.lastVerifiedSnapshot?.accountFingerprint ?? null
    if (isAccountSwitch) {
      const prevBeforeClear = this.invalidateCache('account_switch')
      previousFingerprint = prevBeforeClear ?? previousFingerprint
    }

    // 1B. Em pre_generation / pre_batch: se já existe validação ao vivo recente (padrão <= 6 h, mesma conta/perfil, não invalidada)
    // e o FlowPilot responde /health saudável na mesma versão (subindo-o automaticamente se estava fechado),
    // reaproveita imediatamente (< 100 ms) sem travar cliques ou disparar raspagens repetitivas em /models.
    // Cada job individual já valida ao vivo no Google Flow o modelo exato, login (`signed_out`) e `maxCredits`.
    if (
      (trigger === 'pre_generation' || trigger === 'pre_batch') &&
      !isAccountSwitch &&
      this.preGenerationFreshTtlMs > 0 &&
      this.lastVerifiedSnapshot &&
      isVerifiedSnapshot(this.lastVerifiedSnapshot) &&
      !this.lastVerifiedSnapshot.accountChangedSinceLastCheck
    ) {
      const verifiedAt = this.lastVerifiedSnapshot.lastVerifiedAt ?? this.lastVerifiedSnapshot.checkedAt
      const ageMs = Date.now() - Date.parse(verifiedAt)
      if (Number.isFinite(ageMs) && ageMs >= 0 && ageMs < this.preGenerationFreshTtlMs) {
        const provider = this.getProvider(timing.httpTimeoutMs)
        let healthOk = true
        let healthCompatOk = true
        let healthVersion: string | null = this.lastVerifiedSnapshot.flowPilotVersion ?? null
        let healthMaxConcurrency: number | null = null
        if (provider.getHealth) {
          const readHealthOnce = async () => {
            const health = await provider.getHealth!()
            healthOk = Boolean(health.ok)
            healthCompatOk = health.atlasCompat?.healthy !== false
            healthVersion = health.version ?? healthVersion
            const reportedMax = Number(health.atlasConcurrency?.maxConcurrency)
            if (Number.isFinite(reportedMax) && reportedMax >= 1) {
              healthMaxConcurrency = Math.floor(reportedMax)
            }
          }
          try {
            await readHealthOnce()
          } catch {
            healthOk = false
          }
          if (!healthOk && this.ensureServiceReady) {
            const readyRes = await this.ensureServiceReady().catch(() => ({ ready: false }))
            if (readyRes.ready) {
              try {
                await readHealthOnce()
              } catch {
                healthOk = false
              }
            }
          }
        }
        const versionMatches =
          !this.lastVerifiedSnapshot.flowPilotVersion ||
          !healthVersion ||
          healthVersion === this.lastVerifiedSnapshot.flowPilotVersion
        if (healthOk && healthCompatOk && versionMatches) {
          const reused: FlowAccountCapabilitiesSnapshot = {
            ...this.lastVerifiedSnapshot,
            ...(healthMaxConcurrency != null
              ? {
                  limits: {
                    ...this.lastVerifiedSnapshot.limits,
                    maxConcurrency: healthMaxConcurrency,
                  },
                }
              : {}),
            trigger,
            connected: true,
            authenticated: true,
            discoveredLive: true,
            fromCache: false,
            sourceStatus: 'live',
            lastVerifiedAt: verifiedAt,
            staleAgeSec: Math.round(ageMs / 1000),
            refreshingInBackground: false,
            liveVerificationError: null,
          }
          this.emit(reused)
          return reused
        }
      }
    }

    // 2. Caminho instantâneo (cache verificado dentro do TTL) quando não é refresh forçado nem validação pré-geração
    if (!forceRefresh && this.lastVerifiedSnapshot) {
      const verifiedAt = this.lastVerifiedSnapshot.lastVerifiedAt ?? this.lastVerifiedSnapshot.checkedAt
      const ageMs = Math.max(0, Date.now() - Date.parse(verifiedAt))
      if (Number.isFinite(ageMs) && ageMs < this.freshTtlMs) {
        return {
          ...this.lastVerifiedSnapshot,
          lastVerifiedAt: verifiedAt,
          sourceStatus: 'cached_fresh',
          fromCache: true,
          refreshingInBackground: Boolean(this.inFlightRefresh),
          staleAgeSec: Math.round(ageMs / 1000),
          trigger,
        }
      }

      // Cache expirou, mas o chamador aceita stale-while-revalidate (ex.: troca de aba / abertura de tela):
      // retorna imediatamente o último snapshot verificado (0ms) e dispara 1 atualização silenciosa em segundo plano!
      if (allowStaleWhileRevalidate) {
        const shouldStartBgRefresh =
          !this.inFlightRefresh &&
          Date.now() - this.lastLiveAttemptFinishedAtMs >= this.bgCooldownMs
        if (shouldStartBgRefresh) {
          void this.runDeduplicatedLiveRefresh({
            trigger,
            forceRefresh: false,
            requireFreshLiveValidation: false,
            previousFingerprint,
            timing,
          }).catch(() => undefined)
        }
        return buildCachedLastVerifiedFallbackSnapshot({
          lastVerified: this.lastVerifiedSnapshot,
          trigger,
          liveConnected: this.lastDeliveredSnapshot?.connected ?? this.lastVerifiedSnapshot.connected,
          refreshingInBackground: Boolean(this.inFlightRefresh || shouldStartBgRefresh),
          liveVerificationError: this.lastDeliveredSnapshot?.liveVerificationError ?? null,
        })
      }
    }

    // 3. Deduplicação single-flight (se já há sondagem ao vivo em andamento, reaproveita a mesma Promise!)
    if (this.inFlightRefresh && !isAccountSwitch) {
      const result = await this.inFlightRefresh.promise
      if (requireFreshLiveValidation && result.fromCache) {
        return this.runDeduplicatedLiveRefresh({
          trigger,
          forceRefresh: true,
          requireFreshLiveValidation: true,
          previousFingerprint,
          timing,
        })
      }
      return result
    }

    return this.runDeduplicatedLiveRefresh({
      trigger,
      forceRefresh,
      requireFreshLiveValidation,
      previousFingerprint,
      timing,
    })
  }

  private runDeduplicatedLiveRefresh(params: {
    trigger: FlowAccountDiscoveryTrigger
    forceRefresh: boolean
    requireFreshLiveValidation: boolean
    previousFingerprint: string | null
    timing: ReturnType<FlowAccountCapabilitiesService['resolveEffectiveTiming']>
  }): Promise<FlowAccountCapabilitiesSnapshot> {
    const startedAtMs = Date.now()
    const promise = this.executeLiveProbeWithRetry(params)
      .then((snap) => {
        this.emit(snap)
        return snap
      })
      .finally(() => {
        this.lastLiveAttemptFinishedAtMs = Date.now()
        if (this.inFlightRefresh?.promise === promise) {
          this.inFlightRefresh = null
        }
      })

    this.inFlightRefresh = {
      promise,
      trigger: params.trigger,
      requireFreshLiveValidation: params.requireFreshLiveValidation,
      startedAtMs,
    }
    return promise
  }

  private async executeLiveProbeWithRetry(params: {
    trigger: FlowAccountDiscoveryTrigger
    forceRefresh: boolean
    requireFreshLiveValidation: boolean
    previousFingerprint: string | null
    timing: ReturnType<FlowAccountCapabilitiesService['resolveEffectiveTiming']>
  }): Promise<FlowAccountCapabilitiesSnapshot> {
    const cycleStartMs = Date.now()
    let lastError: unknown = null
    let lastTracker: ProbeExecutionTracker | null = null
    let lastAttemptedEnsureService = false
    let attemptedRetries = 0
    const maxAttempts = 1 + params.timing.maxTransientRetries

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const tracker = createProbeTracker()
      lastTracker = tracker
      try {
        const result = await withOverallTimeout(
          this.executeSingleSequentialLiveProbe({
            trigger: params.trigger,
            forceRefresh: params.forceRefresh,
            previousFingerprint: params.previousFingerprint,
            httpTimeoutMs: params.timing.httpTimeoutMs,
            tracker,
            allowEnsureService: !lastAttemptedEnsureService,
            onEnsureServiceAttempted: () => {
              lastAttemptedEnsureService = true
            },
          }),
          params.timing.overallTimeoutMs,
          'Consulta da conta Google Flow via FlowPilot',
        )

        const failedStage =
          tracker.stages.find((s) => s.status === 'failed')?.stage ?? null
        const diagnostics: FlowAccountValidationDiagnostics = {
          attempts: attempt,
          maxAttempts,
          totalDurationMs: Math.max(0, Date.now() - cycleStartMs),
          timeoutConfigMs: params.timing.overallTimeoutMs,
          recoveredFromTransientError: attempt > 1 && isVerifiedSnapshot(result),
          failedStage,
          stages: [...tracker.stages],
        }
        const annotated: FlowAccountCapabilitiesSnapshot = {
          ...result,
          validationDiagnostics: diagnostics,
        }

        if (isVerifiedSnapshot(annotated)) {
          if (attempt > 1) {
            logger.info('ai_studio.flow_account_probe.recovered', {
              attempt,
              maxAttempts,
              trigger: params.trigger,
              totalDurationMs: diagnostics.totalDurationMs,
            })
          }
          this.lastVerifiedSnapshot = annotated
          if (annotated.profileDir) {
            this.lastKnownProfileDir = annotated.profileDir
          }
          this.persistVerifiedSnapshot(annotated)
          return annotated
        }

        // FlowPilot autenticado, porém ocupado com a geração de outra produção (o /models responde 409 job_running):
        // se já existe validação ao vivo recente (<= 6h, mesma conta), retorna IMEDIATAMENTE na 1ª tentativa
        // sem queimar 3 retentativas + backoff progressivo! Troca de conta continua exigindo validação ao vivo real.
        const lastVerified = this.lastVerifiedSnapshot
        const lastVerifiedAtMs = lastVerified
          ? Date.parse(lastVerified.lastVerifiedAt ?? lastVerified.checkedAt)
          : NaN
        const hasRecentVerifiedForBusy = Boolean(
          lastVerified &&
            isVerifiedSnapshot(lastVerified) &&
            !lastVerified.accountChangedSinceLastCheck &&
            Number.isFinite(lastVerifiedAtMs) &&
            Date.now() - lastVerifiedAtMs <= FLOW_ACCOUNT_BUSY_REUSE_MAX_AGE_MS &&
            isSameFlowProfile(annotated.profileDir, lastVerified.profileDir),
        )
        if (
          params.requireFreshLiveValidation &&
          (params.trigger === 'pre_batch' || params.trigger === 'pre_generation') &&
          hasRecentVerifiedForBusy &&
          lastVerified &&
          annotated.connected &&
          annotated.authenticated &&
          tracker.stages.some((s) => s.errorCode === 'FLOW_SESSION_BUSY')
        ) {
          logger.info('ai_studio.flow_account_probe.busy_reused_last_verified', {
            trigger: params.trigger,
            attempts: attempt,
            lastVerifiedAt: lastVerified.lastVerifiedAt ?? lastVerified.checkedAt,
          })
          return buildCachedLastVerifiedFallbackSnapshot({
            lastVerified,
            trigger: params.trigger,
            liveConnected: true,
            liveVerificationError:
              'FlowPilot ocupado com outra geração; usando a última validação ao vivo desta mesma conta.',
            validationDiagnostics: diagnostics,
          })
        }

        // Em validação pré-geração/lote, se o FlowPilot está temporariamente ocupado (`busyWithRunningJob`)
        // sem snapshot recente reutilizável, ou os modelos ainda não responderam apesar de autenticado,
        // tenta recuperar com backoff progressivo!
        const retryableUnverified =
          params.requireFreshLiveValidation &&
          attempt < maxAttempts &&
          annotated.connected &&
          annotated.authenticated &&
          !annotated.discoveredLive &&
          Boolean(
            tracker.stages.some(
              (s) =>
                s.errorCode === 'FLOW_SESSION_BUSY' ||
                s.errorCode === 'MODELS_NOT_READY_TRANSIENT',
            ),
          )
        if (retryableUnverified) {
          const delayMs = computeProgressiveBackoffMs(
            attempt,
            params.timing.retryDelayMs,
            params.timing.maxRetryDelayMs,
          )
          attemptedRetries += 1
          logger.warn('ai_studio.flow_account_probe.retrying', {
            attempt,
            maxAttempts,
            delayMs,
            trigger: params.trigger,
            failedStage,
            error: annotated.warning || 'FlowPilot temporariamente ocupado ou aguardando modelos.',
          })
          await new Promise((resolve) => setTimeout(resolve, delayMs))
          continue
        }

        // Probe concluiu sem erro de rede, mas FlowPilot está offline, desautenticado ou sem modelos ainda:
        // Se for validação obrigatória pré-geração OU troca de conta OU usuário explicitamente deslogado,
        // retorna o resultado real ao vivo (fail-closed — nunca mascara login expirado nem libera geração com cache velho).
        if (
          params.requireFreshLiveValidation ||
          params.trigger === 'account_switch' ||
          (annotated.connected && !annotated.authenticated)
        ) {
          if (annotated.connected && !annotated.authenticated && this.lastVerifiedSnapshot) {
            this.invalidateCache('signed_out_detected')
          }
          return annotated
        }

        // FlowPilot temporariamente offline ou ocupado (ex.: job em andamento): preserva o último cache verificado!
        if (this.lastVerifiedSnapshot) {
          const hhmm = formatTimeShortPtBr(
            this.lastVerifiedSnapshot.lastVerifiedAt ?? this.lastVerifiedSnapshot.checkedAt,
          )
          const detail = annotated.warning || 'FlowPilot indisponível ou ocupado no momento.'
          return buildCachedLastVerifiedFallbackSnapshot({
            lastVerified: this.lastVerifiedSnapshot,
            trigger: params.trigger,
            liveConnected: annotated.connected,
            refreshingInBackground: false,
            liveVerificationError: `${detail}${hhmm ? ` Exibindo última consulta verificada às ${hhmm}.` : ''}`,
            validationDiagnostics: diagnostics,
          })
        }

        return annotated
      } catch (err) {
        lastError = err
        const errMsg = err instanceof Error ? err.message : String(err ?? 'erro desconhecido')
        const activeStage = tracker.currentStage ?? 'service_health'
        const isTimeoutErr = /excedeu o tempo limite|timeout|timed?\s*out|abort/i.test(errMsg)
        const isBusyErr =
          isFlowSessionBusyError(err) ||
          (tracker.healthReportsBusy && isTimeoutErr && activeStage === 'models_discovery')
        tracker.recordStage(
          activeStage,
          isBusyErr ? 'warning' : 'failed',
          Date.now() - tracker.currentStageStartedAtMs,
          errMsg,
          isBusyErr
            ? 'FLOW_SESSION_BUSY'
            : isTimeoutErr
              ? 'PROBE_STAGE_TIMEOUT'
              : 'PROBE_STAGE_COMMUNICATION_ERROR',
        )

        const lastVerified = this.lastVerifiedSnapshot
        const lastVerifiedAtMs = lastVerified
          ? Date.parse(lastVerified.lastVerifiedAt ?? lastVerified.checkedAt)
          : NaN
        if (
          isBusyErr &&
          params.trigger !== 'account_switch' &&
          lastVerified &&
          isVerifiedSnapshot(lastVerified) &&
          !lastVerified.accountChangedSinceLastCheck &&
          Number.isFinite(lastVerifiedAtMs) &&
          Date.now() - lastVerifiedAtMs <= FLOW_ACCOUNT_BUSY_REUSE_MAX_AGE_MS
        ) {
          const busyDiagnostics: FlowAccountValidationDiagnostics = {
            attempts: attempt,
            maxAttempts,
            totalDurationMs: Math.max(0, Date.now() - cycleStartMs),
            timeoutConfigMs: params.timing.overallTimeoutMs,
            recoveredFromTransientError: false,
            failedStage: null,
            stages: [...tracker.stages],
          }
          logger.info('ai_studio.flow_account_probe.busy_error_reused_last_verified', {
            trigger: params.trigger,
            attempts: attempt,
            lastVerifiedAt: lastVerified.lastVerifiedAt ?? lastVerified.checkedAt,
          })
          return buildCachedLastVerifiedFallbackSnapshot({
            lastVerified,
            trigger: params.trigger,
            liveConnected: true,
            liveVerificationError:
              'FlowPilot ocupado com outra geração; usando a última validação ao vivo desta mesma conta.',
            validationDiagnostics: busyDiagnostics,
          })
        }

        const canRetry = attempt < maxAttempts && isTransientProbeError(err)
        if (canRetry) {
          const delayMs = computeProgressiveBackoffMs(
            attempt,
            params.timing.retryDelayMs,
            params.timing.maxRetryDelayMs,
          )
          attemptedRetries += 1
          logger.warn('ai_studio.flow_account_probe.retrying', {
            attempt,
            maxAttempts,
            delayMs,
            trigger: params.trigger,
            failedStage: activeStage,
            error: errMsg,
          })
          await new Promise((resolve) => setTimeout(resolve, delayMs))
          continue
        }
        break
      }
    }

    const msg = lastError instanceof Error ? lastError.message : String(lastError ?? 'erro desconhecido')
    const failedStages = lastTracker?.stages ?? []
    const failedStageId = failedStages.find((s) => s.status === 'failed')?.stage ?? 'service_health'
    const failedStageLabel = STAGE_LABELS[failedStageId]
    const finalDiagnostics: FlowAccountValidationDiagnostics = {
      attempts: 1 + attemptedRetries,
      maxAttempts,
      totalDurationMs: Math.max(0, Date.now() - cycleStartMs),
      timeoutConfigMs: params.timing.overallTimeoutMs,
      recoveredFromTransientError: false,
      failedStage: failedStageId,
      stages: [...failedStages],
    }

    logger.warn('ai_studio.flow_account_probe.failed', {
      trigger: params.trigger,
      requireFreshLiveValidation: params.requireFreshLiveValidation,
      attempts: finalDiagnostics.attempts,
      maxAttempts: finalDiagnostics.maxAttempts,
      totalDurationMs: finalDiagnostics.totalDurationMs,
      timeoutConfigMs: finalDiagnostics.timeoutConfigMs,
      failedStage: failedStageId,
      error: msg,
    })

    // Em falha transitória/timeout fora de validação pré-geração, PRESERVA os últimos dados verificados!
    if (!params.requireFreshLiveValidation && params.trigger !== 'account_switch' && this.lastVerifiedSnapshot) {
      const hhmm = formatTimeShortPtBr(
        this.lastVerifiedSnapshot.lastVerifiedAt ?? this.lastVerifiedSnapshot.checkedAt,
      )
      return buildCachedLastVerifiedFallbackSnapshot({
        lastVerified: this.lastVerifiedSnapshot,
        trigger: params.trigger,
        liveConnected: false,
        refreshingInBackground: false,
        liveVerificationError: `Consulta ao vivo indisponível na etapa "${failedStageLabel}" (${msg}).${hhmm ? ` Mantendo última consulta verificada às ${hhmm}.` : ''}`,
        validationDiagnostics: finalDiagnostics,
      })
    }

    return buildFlowAccountCapabilitiesSnapshot({
      trigger: params.trigger,
      connected: false,
      authenticated: false,
      previousFingerprint: params.previousFingerprint,
      checkedAt: new Date().toISOString(),
      validationDiagnostics: finalDiagnostics,
      warning: `Não foi possível validar a conta Google Flow na etapa "${failedStageLabel}" após ${finalDiagnostics.attempts} tentativa(s) (${msg}).`,
    })
  }

  /**
   * Executa a consulta ESTRITAMENTE SEQUENCIAL contra o FlowPilot registrando diagnóstico por etapa:
   * 1) `service_health`: GET /health (+ partida automática silenciosa opcional se offline)
   * 2) `dom_compatibility`: telemetria `atlasCompat` / header de compatibilidade
   * 3) `models_discovery` + `browser_session` + `authentication`: capabilities({ probeMode: 'quick', skipProjects: true })
   * 4) `credits_balance`: GET /credits apenas se capabilities() não trouxe saldo
   * 5) POST /doctor apenas em account_switch ou quando a sessão não pôde ser confirmada por /models
   */
  private async executeSingleSequentialLiveProbe(params: {
    trigger: FlowAccountDiscoveryTrigger
    forceRefresh: boolean
    previousFingerprint: string | null
    httpTimeoutMs: number
    tracker: ProbeExecutionTracker
    allowEnsureService: boolean
    onEnsureServiceAttempted: () => void
  }): Promise<FlowAccountCapabilitiesSnapshot> {
    const checkedAt = new Date().toISOString()
    const provider = this.getProvider(params.httpTimeoutMs)
    const { tracker } = params

    // Etapa 1: Serviço FlowPilot (/health) com recuperação automática silenciosa caso esteja iniciando/offline
    const healthStart = tracker.beginStage('service_health')
    let health: Awaited<ReturnType<NonNullable<FlowAccountProbeProvider['getHealth']>>> = {
      ok: true,
      version: null,
    }
    if (provider.getHealth) {
      try {
        health = await provider.getHealth()
      } catch (healthErr) {
        const errMsg = healthErr instanceof Error ? healthErr.message : String(healthErr ?? '')
        const isConnErr = /fetch failed|econnrefused|socket|network/i.test(errMsg)
        if (isConnErr && params.allowEnsureService && this.ensureServiceReady) {
          params.onEnsureServiceAttempted()
          const readyRes = await this.ensureServiceReady().catch((e) => ({
            ready: false,
            error: e instanceof Error ? e.message : String(e),
          }))
          if (readyRes.ready) {
            health = await provider.getHealth()
          } else {
            throw healthErr
          }
        } else {
          throw healthErr
        }
      }
      if (!health.ok && params.allowEnsureService && this.ensureServiceReady) {
        params.onEnsureServiceAttempted()
        const readyRes = await this.ensureServiceReady().catch(() => ({ ready: false }))
        if (readyRes.ready) {
          health = await provider.getHealth().catch(() => health)
        }
      }
    }

    if (!health.ok) {
      tracker.recordStage(
        'service_health',
        'failed',
        Date.now() - healthStart,
        'Serviço local FlowPilot não respondeu em 127.0.0.1:47820.',
        'FLOWPILOT_OFFLINE',
      )
      return buildFlowAccountCapabilitiesSnapshot({
        trigger: params.trigger,
        connected: false,
        authenticated: false,
        flowPilotVersion: health.version ?? null,
        previousFingerprint: params.previousFingerprint,
        checkedAt,
        warning:
          'FlowPilot offline no momento. Conecte o FlowPilot para validar modelos, benefícios (Lower Priority / Omni), saldo e custos reais desta conta.',
      })
    }

    tracker.healthReportsBusy = Boolean(
      health.atlasConcurrency &&
        ((health.atlasConcurrency.activeLanes ?? 0) > 0 ||
          (health.atlasConcurrency.activeImageGenerations ?? 0) > 0 ||
          (health.atlasConcurrency.activeJobs?.length ?? 0) > 0),
    )

    tracker.recordStage(
      'service_health',
      'ok',
      Date.now() - healthStart,
      `FlowPilot local ativo${health.version ? ` (v${health.version})` : ''}.`,
    )

    // Etapa 2: Compatibilidade DOM / hook versionado exposto em /health
    const domStart = tracker.beginStage('dom_compatibility')
    if (health.atlasCompat) {
      const unmatched = health.atlasCompat.unmatchedRules ?? []
      if (health.atlasCompat.healthy === false || unmatched.length > 0) {
        tracker.recordStage(
          'dom_compatibility',
          'warning',
          Date.now() - domStart,
          `Regras de compatibilidade pendentes no FlowPilot (${unmatched.join(', ') || 'telemetria incompleta'}).`,
          'FLOWPILOT_HOOK_PATCH_MISMATCH',
        )
      } else {
        tracker.recordStage(
          'dom_compatibility',
          'ok',
          Date.now() - domStart,
          `Seletores resilientes ativos (${health.compatHeader || health.atlasCompat.headerValue || 'selector-v6'}).`,
        )
      }
    } else {
      tracker.recordStage(
        'dom_compatibility',
        'ok',
        Date.now() - domStart,
        'Serviço pronto para validação de seletores DOM.',
      )
    }

    // Etapa 3: Descoberta ao vivo de modelos, modalidades e sessão via capabilities(quick)
    const modelsStart = tracker.beginStage('models_discovery')
    const hasReusableVerifiedForBusy = Boolean(
      tracker.healthReportsBusy &&
        params.trigger !== 'account_switch' &&
        this.lastVerifiedSnapshot &&
        isVerifiedSnapshot(this.lastVerifiedSnapshot) &&
        !this.lastVerifiedSnapshot.accountChangedSinceLastCheck &&
        Number.isFinite(
          Date.parse(this.lastVerifiedSnapshot.lastVerifiedAt ?? this.lastVerifiedSnapshot.checkedAt),
        ) &&
        Date.now() -
          Date.parse(this.lastVerifiedSnapshot.lastVerifiedAt ?? this.lastVerifiedSnapshot.checkedAt) <=
          FLOW_ACCOUNT_BUSY_REUSE_MAX_AGE_MS,
    )
    const capsPromise = provider.capabilities
      ? provider.capabilities({
          forceRefresh: params.forceRefresh,
          probeMode: 'quick',
          skipProjects: true,
          knownHealth: health,
        })
      : null
    const caps = capsPromise
      ? hasReusableVerifiedForBusy
        ? await withOverallTimeout(
            capsPromise,
            Math.min(params.httpTimeoutMs, 12_000),
            'Consulta de modelos do Google Flow (/models)',
          )
        : await capsPromise
      : null
    const modelsDurationMs = Date.now() - modelsStart

    // Etapa 4: Saldo e limites (reaproveita saldo já retornado por capabilities() sem chamada duplicada)
    const creditsStart = tracker.beginStage('credits_balance')
    let credits = caps?.credits ?? null
    if (credits?.flowBalance?.credits == null && provider.getCredits) {
      const fetchedCredits = await provider.getCredits(false).catch(() => null)
      if (fetchedCredits) {
        credits = fetchedCredits
      }
    }
    const creditsDurationMs = Date.now() - creditsStart

    const liveImgCount = caps?.image.discoveredModels?.length ?? 0
    const liveVidCount =
      (caps?.imageToVideo.discoveredModels?.length ?? 0) ||
      (caps?.directVideo.discoveredModels?.length ?? 0)
    const hasLiveModels = liveImgCount > 0 || liveVidCount > 0

    // Etapa 5: Sessão Chrome & Autenticação (só chama POST /doctor em account_switch ou quando /models não confirmou sessão!)
    const authStart = tracker.beginStage('authentication')
    let doctor: Awaited<ReturnType<NonNullable<FlowAccountProbeProvider['runDoctor']>>> | null = null
    const needDoctor =
      Boolean(provider.runDoctor) &&
      (params.trigger === 'account_switch' ||
        (!caps?.authenticated && !caps?.busyWithRunningJob) ||
        (!hasLiveModels && !caps?.busyWithRunningJob))

    if (needDoctor && provider.runDoctor) {
      doctor = await provider.runDoctor().catch(() => null)
    } else if (caps?.profileDir || this.lastKnownProfileDir) {
      doctor = {
        chromeRunning: Boolean(caps?.chromeRunning ?? true),
        connected: Boolean(caps?.connected ?? true),
        signedIn: Boolean(caps?.authenticated ?? hasLiveModels),
        profileDir: caps?.profileDir ?? this.lastKnownProfileDir,
        message: 'Sessão Google Flow conectada via FlowPilot.',
        acceptUploadRights: Boolean(caps?.acceptUploadRights),
        flowpilotVersion: health.version ?? caps?.flowPilotVersion ?? null,
      }
    }
    const authDurationMs = Date.now() - authStart

    const connected = Boolean(caps?.connected || health.ok)
    const chromeConnected = Boolean(doctor?.connected ?? caps?.chromeRunning ?? connected)
    const authenticated = Boolean(doctor?.signedIn ?? caps?.authenticated ?? hasLiveModels)

    tracker.recordStage(
      'browser_session',
      chromeConnected ? 'ok' : 'failed',
      0,
      chromeConnected
        ? 'Navegador Chrome dedicado conectado ao FlowPilot.'
        : 'Navegador Chrome do FlowPilot não está conectado.',
      chromeConnected ? null : 'CHROME_SESSION_DISCONNECTED',
    )

    tracker.recordStage(
      'authentication',
      authenticated ? 'ok' : 'failed',
      authDurationMs,
      authenticated
        ? 'Sessão autenticada na conta Google Flow.'
        : 'Sessão do Google Flow não está autenticada no navegador do FlowPilot.',
      authenticated ? null : 'FLOW_SESSION_NOT_AUTHENTICATED',
    )

    const sessionBusy = Boolean(caps?.busyWithRunningJob || tracker.healthReportsBusy)
    tracker.recordStage(
      'models_discovery',
      hasLiveModels ? 'ok' : sessionBusy ? 'warning' : 'failed',
      modelsDurationMs,
      hasLiveModels
        ? `${liveImgCount} modelo(s) de imagem e ${liveVidCount} modelo(s) de vídeo validados ao vivo.`
        : sessionBusy
          ? 'FlowPilot está ocupado executando uma geração no momento; aguardando liberação para consultar modelos.'
          : 'Não foi possível ler os modelos e custos reais da conta no Google Flow.',
      hasLiveModels
        ? null
        : sessionBusy
          ? 'FLOW_SESSION_BUSY'
          : 'MODELS_NOT_READY_TRANSIENT',
    )

    const balanceVal = credits?.flowBalance?.credits ?? null
    tracker.recordStage(
      'credits_balance',
      balanceVal != null ? 'ok' : authenticated ? 'warning' : 'skipped',
      creditsDurationMs,
      balanceVal != null
        ? `Saldo real confirmado: ${balanceVal.toLocaleString('pt-BR')} créditos.`
        : authenticated
          ? 'Saldo ainda não retornado pela sessão atual (será revalidado antes de operações pagas).'
          : 'Leitura de saldo ignorada sem autenticação ativa.',
    )

    return buildFlowAccountCapabilitiesSnapshot({
      trigger: params.trigger,
      connected,
      authenticated,
      flowPilotVersion: health.version ?? caps?.flowPilotVersion ?? null,
      doctor,
      capabilities: caps,
      credits,
      previousFingerprint: params.previousFingerprint,
      checkedAt,
      warning: !authenticated
        ? 'Sessão Google Flow não autenticada no FlowPilot. Faça login para detectar os modelos, benefícios e custos reais da sua conta.'
        : !hasLiveModels
          ? caps?.busyWithRunningJob
            ? 'FlowPilot está ocupado executando uma geração no momento.'
            : 'FlowPilot conectado, mas os modelos reais da conta ainda não foram retornados por /models.'
          : null,
    })
  }
}
