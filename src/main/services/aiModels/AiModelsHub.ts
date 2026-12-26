/**
 * Entrada única dos modelos gratuitos. Aplica os bloqueios, chama o serviço local, confere quem respondeu
 * e registra. Nenhuma função do Atlas usa estes modelos na fase 1: só o teste de cada provedor.
 */
import {
  AI_LIMITS,
  AI_PROVIDER_IDS,
  AI_PROVIDERS,
  describeAiReason,
  type AiCatalogInfo,
  type AiFailureCode,
  type AiModelsSnapshot,
  type AiOutcome,
  type AiProviderId,
  type AiProviderState,
  type AiProviderStatus,
  type AiProviderView,
  type AiReasonCode,
  type AiTestResult,
  type AiUsageEntry,
  type SaveKeyInput,
} from '../../../shared/aiModels/contracts'
import type { aiModelUsageRepository } from '../../repositories/aiModelUsageRepository'
import { admitCatalog, admitLocal } from './admission'
import type { AiModelsSecretStore } from './AiModelsSecretStore'
import { ModelServiceError, type CatalogState, type ModelService, type ServiceReply } from './ModelServiceManager'

const TEST_PROMPT = 'Responda apenas: OK'
const TEST_MAX_TOKENS = 512
const TEST_DATA_CLASS = 'public'
const DAY_MS = 86_400_000

interface Verdict {
  outcome: AiOutcome
  reasonCode: AiReasonCode | null
  reply?: ServiceReply
  durationMs?: number
}

interface HubDeps {
  store: AiModelsSecretStore
  service: ModelService
  usage: typeof aiModelUsageRepository
  now?: () => Date
}

export class AiModelsHub {
  private queue: Promise<unknown> = Promise.resolve()
  private readonly now: () => Date

  constructor(private readonly deps: HubDeps) {
    this.now = deps.now ?? (() => new Date())
  }

  /** Lê só o que está salvo; nunca inicia o serviço. */
  getSnapshot(): AiModelsSnapshot {
    const { store } = this.deps
    return {
      enabled: store.isEnabled(),
      encryptionAvailable: store.isEncryptionAvailable(),
      providers: AI_PROVIDER_IDS.map((id) => this.view(id)),
      catalog: store.getCatalog(),
    }
  }

  listUsage(): AiUsageEntry[] {
    return this.deps.usage.listRecent()
  }

  setEnabled(value: boolean): Promise<AiModelsSnapshot> {
    return this.inOrder(async () => {
      this.deps.store.setEnabled(value)
      if (!value) await this.deps.service.stop()
      return this.getSnapshot()
    })
  }

  saveKey(input: SaveKeyInput): Promise<AiModelsSnapshot> {
    return this.inOrder(async () => {
      this.deps.store.saveKey(input)
      // O próximo início leva só as chaves atuais e apaga qualquer cópia antiga que restar.
      await this.deps.service.forget().catch(() => undefined)
      return this.getSnapshot()
    })
  }

  clearKey(provider: AiProviderId): Promise<AiModelsSnapshot> {
    return this.inOrder(async () => {
      // A cópia do serviço sai primeiro: se falhar, a chave continua na tela e dá para remover de novo.
      await this.deps.service.forget().catch(() => {
        throw new Error('Não foi possível apagar a chave agora. Tente de novo em alguns segundos.')
      })
      this.deps.store.clearKey(provider)
      return this.getSnapshot()
    })
  }

  syncCatalog(): Promise<AiModelsSnapshot> {
    return this.inOrder(async () => {
      if (!this.deps.store.isEnabled()) throw new Error('Ligue os modelos gratuitos para atualizar o catálogo.')
      const result = await this.deps.service.syncCatalog().catch(() => null)
      if (!result?.ok) throw new Error('Não foi possível atualizar o catálogo. Verifique a internet e tente de novo.')
      this.rememberCatalog(result)
      return this.getSnapshot()
    })
  }

  testProvider(provider: AiProviderId): Promise<AiTestResult> {
    return this.inOrder(async () => {
      const verdict = await this.runTest(provider)
      this.applyState(provider, verdict)
      if (verdict.outcome === 'diverted') {
        this.deps.store.setEnabled(false)
        await this.deps.service.stop()
      }
      this.deps.usage.record({
        createdAt: this.now().toISOString(),
        taskId: 'provider.test',
        provider,
        requestedModel: AI_PROVIDERS[provider].testModel,
        servedBy: verdict.reply?.servedBy ?? null,
        dataClass: TEST_DATA_CLASS,
        outcome: verdict.outcome,
        reasonCode: verdict.reasonCode,
        inputTokens: verdict.reply?.inputTokens ?? null,
        outputTokens: verdict.reply?.outputTokens ?? null,
        durationMs: verdict.durationMs ?? null,
        costClass: this.deps.store.getState(provider).noBillingConfirmed ? 'free_metered' : 'unknown',
      })
      return {
        outcome: verdict.outcome,
        reasonCode: verdict.reasonCode,
        message: message(AI_PROVIDERS[provider].name, verdict),
        snapshot: this.getSnapshot(),
      }
    })
  }

  private async runTest(provider: AiProviderId): Promise<Verdict> {
    const { store, service, usage } = this.deps
    const state = store.getState(provider)
    const local = admitLocal({
      enabled: store.isEnabled(),
      provider,
      hasKey: store.maskedHint(provider) !== null,
      keyRejected: state.keyRejected,
      noBillingConfirmed: state.noBillingConfirmed,
      dataClass: TEST_DATA_CLASS,
      hasAttachments: false,
    })
    if (local) return { outcome: 'blocked', reasonCode: local }

    const model = AI_PROVIDERS[provider].testModel
    let catalog: CatalogState
    let activeModels: string[]
    try {
      catalog = await service.ensureStarted()
      activeModels = await service.activeModels(provider)
    } catch {
      return { outcome: 'failed', reasonCode: 'service_unavailable' }
    }
    this.rememberCatalog(catalog)
    const now = this.now()
    usage.purgeOlderThan(new Date(now.getTime() - AI_LIMITS.usageRetentionDays * DAY_MS).toISOString())
    const blocked = admitCatalog({
      provider,
      model,
      catalogVersion: catalog.catalogVersion,
      activeModels,
      noBillingConfirmed: state.noBillingConfirmed,
      usedToday: usage.countSentToday(provider, now),
      pausedUntil: state.pausedUntil,
      now: now.getTime(),
    })
    if (blocked) return { outcome: 'blocked', reasonCode: blocked }

    const began = performance.now()
    const elapsed = (): number => Math.round(performance.now() - began)
    try {
      const reply = await service.chat({ provider, model, messages: [{ role: 'user', content: TEST_PROMPT }], maxTokens: TEST_MAX_TOKENS })
      return { ...judge(reply, `${provider}/${model}`), reply, durationMs: elapsed() }
    } catch (error) {
      // O pedido pode ter saído antes da queda: conta no limite do dia.
      const timedOut = error instanceof ModelServiceError && error.code === 'timeout'
      return { outcome: 'failed', reasonCode: timedOut ? 'timeout' : 'provider_error', durationMs: elapsed() }
    }
  }

  private applyState(provider: AiProviderId, { outcome, reasonCode, reply }: Verdict): void {
    if (outcome === 'blocked' || outcome === 'diverted') return
    const patch: Partial<AiProviderState> = outcome === 'ok'
      ? { lastOkAt: this.now().toISOString(), lastFailure: null, pausedUntil: null }
      : { lastFailure: reasonCode as AiFailureCode }
    if (reasonCode === 'key_refused') patch.keyRejected = true
    if (reasonCode === 'rate_limited') patch.pausedUntil = this.now().getTime() + (reply?.retryAfterMs ?? AI_LIMITS.defaultPauseMs)
    this.deps.store.patchState(provider, patch)
  }

  private rememberCatalog({ catalogVersion, lastSyncMs }: CatalogState): void {
    const next: AiCatalogInfo = { version: catalogVersion, syncedAt: lastSyncMs === null ? null : new Date(lastSyncMs).toISOString() }
    const saved = this.deps.store.getCatalog()
    if (saved.version !== next.version || saved.syncedAt !== next.syncedAt) this.deps.store.setCatalog(next)
  }

  private view(id: AiProviderId): AiProviderView {
    const { store, usage } = this.deps
    const spec = AI_PROVIDERS[id]
    const state = store.getState(id)
    const keyHint = store.maskedHint(id)
    const paused = state.pausedUntil !== null && state.pausedUntil > this.now().getTime()
    return {
      id,
      name: spec.name,
      status: status(keyHint !== null, paused, state),
      keyHint,
      usedToday: usage.countSentToday(id, this.now()),
      dailyLimit: AI_LIMITS.dailyRequests,
      pausedUntil: paused && state.pausedUntil !== null ? new Date(state.pausedUntil).toISOString() : null,
      allowedClasses: [...spec.allowedClasses],
      keyUrl: spec.keyUrl,
      privacyUrl: spec.privacyUrl,
    }
  }

  /** Um pedido por vez: clique duplo não passa do limite e troca de chave espera o teste. */
  private inOrder<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work)
    this.queue = result.catch(() => undefined)
    return result
  }
}

function status(hasKey: boolean, paused: boolean, state: AiProviderState): AiProviderStatus {
  if (!hasKey) return 'no_key'
  if (state.keyRejected) return 'key_refused'
  if (paused) return 'paused'
  // Limite já vencido não é indisponibilidade: volta ao último estado conhecido.
  if (state.lastFailure !== null && state.lastFailure !== 'rate_limited') return 'unavailable'
  return state.lastOkAt ? 'connected' : 'key_saved'
}

function judge(reply: ServiceReply, expected: string): Pick<Verdict, 'outcome' | 'reasonCode'> {
  const failed = (reasonCode: AiFailureCode): Pick<Verdict, 'outcome' | 'reasonCode'> => ({ outcome: 'failed', reasonCode })
  if (reply.status === 200) {
    if (reply.servedBy !== expected) return { outcome: 'diverted', reasonCode: 'unexpected_provider' }
    return reply.content?.trim() ? { outcome: 'ok', reasonCode: null } : failed('invalid_response')
  }
  // Decide pelo que o provedor respondeu: o serviço local também usa 429 para recusas próprias.
  if (reply.upstreamStatus === null) return failed('service_unavailable')
  if (reply.upstreamStatus === 401 || reply.errorCode === 'provider_authentication_failed') return failed('key_refused')
  if (reply.upstreamStatus === 403) return failed('access_denied')
  if (reply.upstreamStatus === 429) return failed('rate_limited')
  return failed('provider_error')
}

function message(name: string, { outcome, reasonCode }: Verdict): string {
  if (!reasonCode) return `${name} respondeu.`
  return `${name}: ${outcome === 'blocked' ? 'bloqueado, ' : ''}${describeAiReason(reasonCode)}.`
}
