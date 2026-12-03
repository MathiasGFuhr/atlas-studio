import type {
  AgentModelAvailability,
  AgentModelDiscoveryStatus,
  AgentModelSnapshot,
  AgentModelsBundle,
  AgentProviderId,
} from '../../../shared/agents/types'
import { sanitizeClaudeDiagnosticText } from '../../../shared/agents/claude'
import { resolveConfiguredModelAvailability } from '../../../shared/agents/resolveRunConfig'
import { logger } from '../logging/logger'
import type { AgentModelProvider } from './AgentModelProvider'
import { AgentModelCache } from './AgentModelCache'
import { effortsForModel } from './CodexModelProvider'

function emptySnapshot(provider: AgentProviderId, error: string | null = null): AgentModelSnapshot {
  return {
    provider,
    version: null,
    models: [],
    currentModel: null,
    currentReasoningEffort: null,
    reasoningEfforts: [],
    supportsReasoningEffort: false,
    configuredModelMissing: false,
    configuredModelStatus: 'unknown',
    configuredModelCanonicalId: null,
    discoveryStatus: 'failed',
    officialFallback: null,
    officialFallbackMessage: null,
    error,
    source: 'none',
    discoveredAt: new Date().toISOString(),
    fromCache: false,
  }
}

function isExhaustiveModelSource(source: AgentModelSnapshot['source']): boolean {
  return source === 'api' || source === 'app-server' || source === 'cli'
}

export class AgentModelCatalog {
  private listeners = new Set<(bundle: AgentModelsBundle) => void>()
  private inflight = new Map<AgentProviderId, Promise<AgentModelSnapshot>>()

  constructor(
    private readonly providers: {
      codex: AgentModelProvider
      antigravity: AgentModelProvider
      claude?: AgentModelProvider
    },
    private readonly cache: AgentModelCache,
  ) {}

  onChange(listener: (bundle: AgentModelsBundle) => void) {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async get(provider: AgentProviderId, opts?: { forceRefresh?: boolean }): Promise<AgentModelSnapshot> {
    if (!this.providers[provider]) {
      return emptySnapshot(provider, 'Provedor não registrado neste ambiente.')
    }
    if (opts?.forceRefresh) {
      this.cache.invalidate(provider)
      return this.discover(provider)
    }
    const version = await this.safeVersion(provider)
    const auth = await this.safeAuth(provider)
    const cached = this.cache.read(provider)
    const cachedFailed =
      cached?.snapshot.discoveryStatus === 'failed' ||
      (cached?.snapshot.source === 'none' && (cached?.snapshot.models.length ?? 0) === 0)
    if (!cachedFailed && this.cache.isFresh(cached, version, auth) && cached) {
      return { ...cached.snapshot, fromCache: true }
    }
    return this.discover(provider)
  }

  async getAll(opts?: { forceRefresh?: boolean }): Promise<AgentModelsBundle> {
    const [codex, antigravity, claude] = await Promise.all([
      this.get('codex', opts),
      this.get('antigravity', opts),
      this.providers.claude ? this.get('claude', opts) : Promise.resolve(undefined),
    ])
    return claude ? { codex, antigravity, claude } : { codex, antigravity }
  }

  async refresh(provider: AgentProviderId): Promise<AgentModelSnapshot> {
    this.cache.invalidate(provider)
    const snapshot = await this.discover(provider)
    this.emit()
    return snapshot
  }

  async refreshAll(): Promise<AgentModelsBundle> {
    this.cache.invalidate()
    const bundle = await this.getAll({ forceRefresh: true })
    this.emit()
    return bundle
  }

  invalidate(provider?: AgentProviderId) {
    this.cache.invalidate(provider)
  }

  async setDefaultModel(provider: AgentProviderId, model: string): Promise<AgentModelSnapshot> {
    const impl = this.providers[provider]
    if (!impl) throw new Error(`Provedor ${provider} não está registrado.`)
    await impl.setDefaultModel(model)
    return this.withCurrent(provider)
  }

  async setReasoningEffort(provider: AgentProviderId, effort: string): Promise<AgentModelSnapshot> {
    const impl = this.providers[provider]
    if (!impl) throw new Error(`Provedor ${provider} não está registrado.`)
    await impl.setReasoningEffort(effort)
    return this.withCurrent(provider)
  }

  private async withCurrent(provider: AgentProviderId): Promise<AgentModelSnapshot> {
    const impl = this.providers[provider]
    if (!impl) return emptySnapshot(provider, 'Provedor não registrado.')
    const current = await this.get(provider)
    const next: AgentModelSnapshot = {
      ...current,
      currentModel: await impl.getCurrentModel(),
      currentReasoningEffort: await impl.getCurrentReasoningEffort(),
    }
    next.reasoningEfforts = effortsForModel(next.models, next.currentModel).length
      ? effortsForModel(next.models, next.currentModel)
      : next.reasoningEfforts
    next.supportsReasoningEffort = next.reasoningEfforts.length > 0
    const availability = resolveConfiguredModelAvailability({
      currentModel: next.currentModel,
      models: next.models,
      discoveryStatus: next.discoveryStatus ?? (next.models.length > 0 ? 'complete' : 'failed'),
      isExhaustiveCatalog: isExhaustiveModelSource(next.source),
    })
    next.configuredModelStatus = availability.status
    next.configuredModelCanonicalId = availability.canonicalId
    next.configuredModelMissing = availability.missing
    this.persist(next, await this.safeVersion(provider), await this.safeAuth(provider))
    this.emit()
    return next
  }

  private async discover(provider: AgentProviderId): Promise<AgentModelSnapshot> {
    const existing = this.inflight.get(provider)
    if (existing) return existing
    const task = this.discoverOnce(provider).finally(() => {
      this.inflight.delete(provider)
    })
    this.inflight.set(provider, task)
    return task
  }

  private async discoverOnce(provider: AgentProviderId): Promise<AgentModelSnapshot> {
    const impl = this.providers[provider]
    if (!impl) return emptySnapshot(provider, 'Provedor não registrado.')
    try {
      const listed = await impl.listModels()
      // Lê versão e fingerprint APÓS `listModels()`, pois o provedor pode ter concluído o healthCheck lá
      const version = await this.safeVersion(provider)
      const auth = await this.safeAuth(provider)
      const currentModel = await impl.getCurrentModel()
      const currentEffort = await impl.getCurrentReasoningEffort()
      const modelEfforts = effortsForModel(listed.models, currentModel)
      const providerEfforts = modelEfforts.length > 0 ? modelEfforts : await impl.listReasoningEfforts(currentModel)

      const discoveryStatus: AgentModelDiscoveryStatus =
        listed.discoveryStatus ?? (listed.models.length > 0 ? 'complete' : 'failed')
      const availability = resolveConfiguredModelAvailability({
        currentModel,
        models: listed.models,
        discoveryStatus,
        isExhaustiveCatalog: isExhaustiveModelSource(listed.source),
      })
      const configuredModelStatus: AgentModelAvailability =
        listed.configuredModelStatus ?? availability.status
      const configuredModelCanonicalId =
        listed.configuredModelCanonicalId !== undefined
          ? listed.configuredModelCanonicalId
          : availability.canonicalId
      const configuredModelMissing = configuredModelStatus === 'unavailable'

      const snapshot: AgentModelSnapshot = {
        provider,
        version,
        models: listed.models,
        currentModel,
        currentReasoningEffort: currentEffort,
        reasoningEfforts: providerEfforts,
        supportsReasoningEffort: providerEfforts.length > 0,
        configuredModelMissing,
        configuredModelStatus,
        configuredModelCanonicalId,
        discoveryStatus,
        officialFallback: listed.officialFallback ?? null,
        officialFallbackMessage: listed.officialFallbackMessage ?? null,
        error:
          listed.models.length === 0
            ? listed.error || 'Não foi possível carregar os modelos.'
            : listed.error ?? null,
        source: listed.source,
        discoveredAt: new Date().toISOString(),
        fromCache: false,
      }
      this.persist(snapshot, version, auth)
      return snapshot
    } catch (error) {
      const version = await this.safeVersion(provider)
      const rawError = error instanceof Error ? error.message : String(error)
      const safeError = sanitizeClaudeDiagnosticText(rawError, 200)
      const message = safeError
        ? `Falha ao descobrir modelos: ${safeError}`
        : 'Não foi possível carregar os modelos.'
      logger.error('agents.discovery.failed', {
        provider,
        error: safeError || 'unknown_error',
      })
      const fallback = emptySnapshot(provider, message)
      fallback.version = version
      fallback.currentModel = await impl.getCurrentModel().catch(() => null)
      fallback.currentReasoningEffort = await impl.getCurrentReasoningEffort().catch(() => null)
      // Falha na descoberta nunca marca o modelo configurado como efetivamente indisponível
      fallback.configuredModelStatus = 'unknown'
      fallback.configuredModelMissing = false
      fallback.discoveryStatus = 'failed'
      return fallback
    }
  }

  private persist(snapshot: AgentModelSnapshot, version: string | null, authFingerprint: string) {
    this.cache.write({
      provider: snapshot.provider,
      version,
      authFingerprint,
      snapshot: { ...snapshot, fromCache: true },
      timestamp: snapshot.discoveredAt,
    })
  }

  private async emit() {
    const bundle: AgentModelsBundle = {
      codex: (await this.get('codex')) ?? emptySnapshot('codex'),
      antigravity: (await this.get('antigravity')) ?? emptySnapshot('antigravity'),
      ...(this.providers.claude
        ? { claude: (await this.get('claude')) ?? emptySnapshot('claude') }
        : {}),
    }
    for (const listener of this.listeners) listener(bundle)
  }

  private async safeVersion(provider: AgentProviderId) {
    try {
      return (await this.providers[provider]?.getVersion()) ?? null
    } catch {
      return null
    }
  }

  private async safeAuth(provider: AgentProviderId) {
    try {
      return (await this.providers[provider]?.getAuthFingerprint()) || 'unknown'
    } catch {
      return 'unknown'
    }
  }
}
