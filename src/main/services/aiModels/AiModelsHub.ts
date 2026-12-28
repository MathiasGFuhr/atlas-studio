/**
 * Entrada única dos modelos gratuitos. Aplica os bloqueios, chama o serviço local, confere quem respondeu
 * e registra. Todo uso (teste ou Editor) passa exclusivamente por este hub.
 */
import {
  AI_AUTO_ROTATION_ORDER,
  AI_LIMITS,
  AI_PROVIDER_IDS,
  AI_PROVIDERS,
  describeAiReason,
  modelSupportsVision,
  type AiCatalogInfo,
  type AiDataClass,
  type AiFailureCode,
  type AiModelsSnapshot,
  type AiOutcome,
  type AiProviderId,
  type AiProviderState,
  type AiProviderStatus,
  type AiProviderView,
  type AiReasonCode,
  type AiTaskId,
  type AiTestResult,
  type AiUsageEntry,
  type SaveKeyInput,
} from '../../../shared/aiModels/contracts'
import type { aiModelUsageRepository } from '../../repositories/aiModelUsageRepository'
import { admitCatalog, admitLocal } from './admission'
import type { AiModelsSecretStore } from './AiModelsSecretStore'
import {
  ModelServiceError,
  type CatalogState,
  type FreeModelChatMessage,
  type FreeModelToolCall,
  type FreeModelToolSpec,
  type ModelService,
  type ServiceReply,
} from './ModelServiceManager'

const TEST_PROMPT = 'Responda apenas: OK'
const TEST_MAX_TOKENS = 512
const TEST_DATA_CLASS: AiDataClass = 'public'
const DAY_MS = 86_400_000

export interface FreeModelCompletionInput {
  provider: AiProviderId
  /** Modelo desejado (deve estar aprovado para o provedor). Omitido usa `defaultEditorModel`. */
  model?: string | null
  taskId: Exclude<AiTaskId, 'provider.test'>
  dataClass: AiDataClass
  messages: FreeModelChatMessage[]
  maxTokens: number
  tools?: FreeModelToolSpec[]
  toolChoice?: 'auto' | 'none' | 'required'
  temperature?: number
  timeoutMs?: number
  signal?: AbortSignal
}

export interface FreeModelCompletionResult {
  ok: boolean
  outcome: AiOutcome
  reasonCode: AiReasonCode | null
  message: string
  providerUsed: AiProviderId
  modelUsed: string
  content: string | null
  toolCalls: FreeModelToolCall[]
  finishReason: string | null
  inputTokens: number | null
  outputTokens: number | null
  durationMs: number | null
  aborted?: boolean
  switchedFrom?: AiProviderId | null
}

export interface FreeModelFailoverCompletionInput extends Omit<FreeModelCompletionInput, 'provider'> {
  preferredProvider: AiProviderId | 'free_auto'
  /** Quando omitido, usa true para `free_auto` ou a preferência `autoRotate` salva pelo usuário. */
  allowFailover?: boolean
  onProviderSwitched?: (info: { from: AiProviderId; to: AiProviderId; reason: string }) => void
}

const FAILOVER_ELIGIBLE_REASONS: ReadonlySet<AiReasonCode> = new Set<AiReasonCode>([
  'daily_limit',
  'paused',
  'rate_limited',
  'catalog_missing',
  'model_unavailable',
  'provider_error',
  'timeout',
  'access_denied',
  'billing_required',
  'key_refused',
  'key_rejected',
  'key_missing',
  'billing_unconfirmed',
])

function stripImagesFromMessages(messages: FreeModelChatMessage[]): FreeModelChatMessage[] {
  return messages.map((msg) => {
    if (msg.role !== 'user' || !Array.isArray(msg.content)) return msg
    if (!msg.content.some((part) => part.type === 'image_url')) return msg
    const texts = msg.content
      .filter((part): part is { type: 'text'; text: string } => part.type === 'text')
      .map((part) => part.text)
    return {
      role: 'user',
      content: `${texts.join('\n') || 'Inspeção de quadros.'} [Imagens omitidas porque este provedor de reserva opera somente com texto.]`,
    }
  })
}

function isProviderViewAvailable(view: AiProviderView | undefined): boolean {
  return Boolean(
    view &&
      (view.status === 'connected' || view.status === 'key_saved' || view.status === 'unavailable') &&
      view.keyHint !== null &&
      view.usedToday < view.dailyLimit,
  )
}

interface Verdict {
  outcome: AiOutcome
  reasonCode: AiReasonCode | null
  model: string
  reply?: ServiceReply
  durationMs?: number
  aborted?: boolean
}

interface HubDeps {
  store: AiModelsSecretStore
  service: ModelService
  usage: typeof aiModelUsageRepository
  now?: () => Date
}

function messagesHaveImages(messages: readonly FreeModelChatMessage[]): boolean {
  return messages.some(
    (msg) => msg.role === 'user' && Array.isArray(msg.content) && msg.content.some((part) => part.type === 'image_url'),
  )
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
      autoRotate: store.isAutoRotateEnabled(),
      encryptionAvailable: store.isEncryptionAvailable(),
      providers: AI_PROVIDER_IDS.map((id) => this.view(id)),
      catalog: store.getCatalog(),
    }
  }

  /** Resumo agregado do rodízio automático entre todos os provedores gratuitos conectados. */
  getAutoPoolReadiness(): {
    ready: boolean
    detail: string
    availableProviders: AiProviderId[]
    totalRemaining: number
    totalLimit: number
  } {
    const snapshot = this.getSnapshot()
    if (!snapshot.enabled) {
      return {
        ready: false,
        detail: 'Modelos gratuitos desligados. Ligue em Configurações → Assistentes de IA.',
        availableProviders: [],
        totalRemaining: 0,
        totalLimit: 0,
      }
    }
    const configured = AI_AUTO_ROTATION_ORDER
      .map((id) => snapshot.providers.find((p) => p.id === id))
      .filter((view): view is AiProviderView => Boolean(view && view.keyHint !== null))
    if (configured.length === 0) {
      return {
        ready: false,
        detail: 'Nenhum provedor gratuito conectado. Adicione ao menos uma chave em Configurações → Assistentes de IA.',
        availableProviders: [],
        totalRemaining: 0,
        totalLimit: 0,
      }
    }
    const available = configured.filter((view) => isProviderViewAvailable(view))
    const totalLimit = configured.reduce((sum, view) => sum + view.dailyLimit, 0)
    const totalRemaining = available.reduce((sum, view) => sum + Math.max(0, view.dailyLimit - view.usedToday), 0)
    if (available.length === 0) {
      const reasons = configured
        .map((view) => {
          if (view.usedToday >= view.dailyLimit) return `${view.name}: ${view.usedToday}/${view.dailyLimit} hoje`
          if (view.status === 'paused') return `${view.name}: em pausa`
          if (view.status === 'key_refused') return `${view.name}: chave recusada`
          return `${view.name}: indisponível`
        })
        .join('; ')
      return {
        ready: false,
        detail: `Nenhum provedor gratuito disponível agora (${reasons}). Conecte outra IA gratuita em Configurações ou aguarde liberar.`,
        availableProviders: [],
        totalRemaining: 0,
        totalLimit,
      }
    }
    const names = available.map((view) => view.name).join(' → ')
    return {
      ready: true,
      detail: `Modo grátis automático · ${totalRemaining}/${totalLimit} pedidos hoje (${names})`,
      availableProviders: available.map((view) => view.id),
      totalRemaining,
      totalLimit,
    }
  }

  /** Disponibilidade honesta para o seletor de provedores do Editor (sem iniciar serviço). */
  getEditorReadiness(provider: AiProviderId | 'free_auto'): { ready: boolean; detail: string } {
    if (provider === 'free_auto') {
      const pool = this.getAutoPoolReadiness()
      return { ready: pool.ready, detail: pool.detail }
    }
    const snapshot = this.getSnapshot()
    const view = snapshot.providers.find((p) => p.id === provider)
    const name = AI_PROVIDERS[provider].name
    if (!snapshot.enabled) {
      return { ready: false, detail: `Modelos gratuitos desligados. Ligue em Configurações → Assistentes de IA para usar ${name}.` }
    }
    if (!view || view.status === 'no_key') {
      return { ready: false, detail: `${name} sem chave configurada. Adicione sua chave gratuita em Configurações → Assistentes de IA.` }
    }
    if (view.status === 'key_refused') {
      return { ready: false, detail: `${name}: chave recusada pelo provedor. Troque a chave em Configurações.` }
    }
    const canAutoRotate = snapshot.autoRotate !== false
    if (view.status === 'paused' || view.usedToday >= view.dailyLimit) {
      if (canAutoRotate) {
        const pool = this.getAutoPoolReadiness()
        const backupId = pool.availableProviders.find((id) => id !== provider)
        if (backupId) {
          const backup = snapshot.providers.find((p) => p.id === backupId)!
          const backupRemaining = Math.max(0, backup.dailyLimit - backup.usedToday)
          return {
            ready: true,
            detail: `${name} no limite agora · troca automática pronta (${backup.name} · ${backupRemaining}/${backup.dailyLimit} hoje).`,
          }
        }
      }
      return view.status === 'paused'
        ? { ready: false, detail: `${name} em pausa temporária por limite de uso. Tente mais tarde.` }
        : { ready: false, detail: `${name}: limite diário do Atlas atingido (${view.usedToday}/${view.dailyLimit} pedidos hoje).` }
    }
    const remaining = Math.max(0, view.dailyLimit - view.usedToday)
    return {
      ready: true,
      detail: `${name} pronto (modo grátis · ${remaining} de ${view.dailyLimit} pedidos restantes hoje).`,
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

  setAutoRotate(value: boolean): Promise<AiModelsSnapshot> {
    return this.inOrder(async () => {
      this.deps.store.setAutoRotate(value)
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
      const verdict = await this.runRequest({
        provider,
        requestedModel: AI_PROVIDERS[provider].testModel,
        allowModelFallbackOnSameProvider: false,
        dataClass: TEST_DATA_CLASS,
        messages: [{ role: 'user', content: TEST_PROMPT }],
        maxTokens: TEST_MAX_TOKENS,
        allowVision: false,
      })
      this.finalizeVerdict(provider, 'provider.test', TEST_DATA_CLASS, verdict)
      if (verdict.outcome === 'diverted') {
        await this.deps.service.stop()
      }
      return {
        outcome: verdict.outcome,
        reasonCode: verdict.reasonCode,
        message: message(AI_PROVIDERS[provider].name, verdict),
        snapshot: this.getSnapshot(),
      }
    })
  }

  /**
   * Chamada de chat/ferramentas para funções autorizadas do Atlas (ex.: Editor).
   * Passa integralmente pelos bloqueios, política de custo, cerca de rede e registro.
   */
  completeChat(input: FreeModelCompletionInput): Promise<FreeModelCompletionResult> {
    return this.inOrder(async () => {
      const requestedModel = input.model?.trim() || AI_PROVIDERS[input.provider].defaultEditorModel
      const hasImages = messagesHaveImages(input.messages)
      const verdict = await this.runRequest({
        provider: input.provider,
        requestedModel,
        allowModelFallbackOnSameProvider: !input.model?.trim(),
        dataClass: input.dataClass,
        messages: input.messages,
        maxTokens: input.maxTokens,
        tools: input.tools,
        toolChoice: input.toolChoice,
        temperature: input.temperature,
        timeoutMs: input.timeoutMs ?? AI_LIMITS.editorRequestTimeoutMs,
        signal: input.signal,
        allowVision: hasImages && modelSupportsVision(input.provider, requestedModel),
      })
      if (!verdict.aborted) {
        this.finalizeVerdict(input.provider, input.taskId, input.dataClass, verdict)
      }
      if (verdict.outcome === 'diverted') {
        await this.deps.service.stop()
      }
      return {
        ok: verdict.outcome === 'ok',
        outcome: verdict.outcome,
        reasonCode: verdict.reasonCode,
        message: message(AI_PROVIDERS[input.provider].name, verdict),
        providerUsed: input.provider,
        modelUsed: verdict.model,
        content: verdict.reply?.content ?? null,
        toolCalls: verdict.reply?.toolCalls ?? [],
        finishReason: verdict.reply?.finishReason ?? null,
        inputTokens: verdict.reply?.inputTokens ?? null,
        outputTokens: verdict.reply?.outputTokens ?? null,
        durationMs: verdict.durationMs ?? null,
        ...(verdict.aborted ? { aborted: true } : {}),
      }
    })
  }

  /**
   * Executa a chamada com rodízio automático entre os provedores gratuitos conectados
   * quando o provedor atual atinge limite diário, pausa (429) ou indisponibilidade.
   * Nunca troca para provedores pagos e interrompe imediatamente em caso de desvio (`diverted`).
   */
  async completeChatWithFailover(input: FreeModelFailoverCompletionInput): Promise<FreeModelCompletionResult> {
    const snapshot = this.getSnapshot()
    const allowFailover =
      input.preferredProvider === 'free_auto'
        ? true
        : (input.allowFailover ?? snapshot.autoRotate !== false)
    const hasImages = messagesHaveImages(input.messages)

    const configuredIds = AI_AUTO_ROTATION_ORDER.filter((id) =>
      snapshot.providers.some((p) => p.id === id && p.keyHint !== null),
    )

    let candidates: AiProviderId[]
    if (input.preferredProvider === 'free_auto') {
      const eligible = configuredIds.filter((id) =>
        isProviderViewAvailable(snapshot.providers.find((p) => p.id === id)),
      )
      const base = eligible.length > 0 ? eligible : configuredIds
      candidates = hasImages
        ? [
            ...base.filter((id) => AI_PROVIDERS[id].visionModels.length > 0),
            ...base.filter((id) => AI_PROVIDERS[id].visionModels.length === 0),
          ]
        : base
    } else {
      const others = allowFailover
        ? configuredIds.filter(
            (id) =>
              id !== input.preferredProvider &&
              isProviderViewAvailable(snapshot.providers.find((p) => p.id === id)),
          )
        : []
      const orderedOthers = hasImages
        ? [
            ...others.filter((id) => AI_PROVIDERS[id].visionModels.length > 0),
            ...others.filter((id) => AI_PROVIDERS[id].visionModels.length === 0),
          ]
        : others
      candidates = [input.preferredProvider, ...orderedOthers]
    }

    if (candidates.length === 0) {
      const pool = this.getAutoPoolReadiness()
      return {
        ok: false,
        outcome: 'blocked',
        reasonCode: snapshot.enabled ? 'key_missing' : 'disabled',
        message: pool.detail,
        providerUsed: 'groq',
        modelUsed: AI_PROVIDERS.groq.defaultEditorModel,
        content: null,
        toolCalls: [],
        finishReason: null,
        inputTokens: null,
        outputTokens: null,
        durationMs: null,
      }
    }

    const errors: string[] = []
    let firstTried: AiProviderId | null = null
    let lastResult: FreeModelCompletionResult | null = null

    for (let idx = 0; idx < candidates.length; idx += 1) {
      const provider = candidates[idx]
      if (!firstTried) firstTried = provider
      const isPrimaryExplicit = input.preferredProvider !== 'free_auto' && provider === input.preferredProvider
      const providerSupportsVision = AI_PROVIDERS[provider].visionModels.length > 0
      const messages = hasImages && !providerSupportsVision
        ? stripImagesFromMessages(input.messages)
        : input.messages

      const result = await this.completeChat({
        provider,
        model: isPrimaryExplicit ? input.model : null,
        taskId: input.taskId,
        dataClass: input.dataClass,
        messages,
        maxTokens: input.maxTokens,
        tools: input.tools,
        toolChoice: input.toolChoice,
        temperature: input.temperature,
        timeoutMs: input.timeoutMs,
        signal: input.signal,
      })
      lastResult = result

      if (result.ok) {
        return {
          ...result,
          switchedFrom: firstTried !== provider ? firstTried : null,
        }
      }
      if (result.aborted || result.outcome === 'diverted' || result.reasonCode === 'disabled') {
        return result
      }

      errors.push(result.message)
      const canTryNext =
        idx + 1 < candidates.length &&
        result.reasonCode !== null &&
        FAILOVER_ELIGIBLE_REASONS.has(result.reasonCode)
      if (!canTryNext) {
        return result
      }
      const nextProvider = candidates[idx + 1]
      input.onProviderSwitched?.({
        from: provider,
        to: nextProvider,
        reason: result.reasonCode ? describeAiReason(result.reasonCode) : 'indisponível',
      })
    }

    return {
      ...(lastResult ?? {
        ok: false,
        outcome: 'blocked' as const,
        reasonCode: 'daily_limit' as const,
        providerUsed: candidates[0],
        modelUsed: AI_PROVIDERS[candidates[0]].defaultEditorModel,
        content: null,
        toolCalls: [],
        finishReason: null,
        inputTokens: null,
        outputTokens: null,
        durationMs: null,
      }),
      message:
        errors.length > 1
          ? `Nenhum provedor gratuito conseguiu responder agora (${errors.join(' · ')}).`
          : (lastResult?.message ?? 'Nenhum provedor gratuito disponível agora.'),
    }
  }

  private finalizeVerdict(provider: AiProviderId, taskId: AiTaskId, dataClass: AiDataClass, verdict: Verdict): void {
    this.applyState(provider, verdict)
    if (verdict.outcome === 'diverted') {
      this.deps.store.setEnabled(false)
    }
    this.deps.usage.record({
      createdAt: this.now().toISOString(),
      taskId,
      provider,
      requestedModel: verdict.model,
      servedBy: verdict.reply?.servedBy ?? null,
      dataClass,
      outcome: verdict.outcome,
      reasonCode: verdict.reasonCode,
      inputTokens: verdict.reply?.inputTokens ?? null,
      outputTokens: verdict.reply?.outputTokens ?? null,
      durationMs: verdict.durationMs ?? null,
      costClass: this.deps.store.getState(provider).noBillingConfirmed ? 'free_metered' : 'unknown',
    })
  }

  private async runRequest(input: {
    provider: AiProviderId
    requestedModel: string
    allowModelFallbackOnSameProvider: boolean
    dataClass: AiDataClass
    messages: FreeModelChatMessage[]
    maxTokens: number
    tools?: FreeModelToolSpec[]
    toolChoice?: 'auto' | 'none' | 'required'
    temperature?: number
    timeoutMs?: number
    signal?: AbortSignal
    allowVision: boolean
  }): Promise<Verdict> {
    const { store, service, usage } = this.deps
    const { provider } = input
    const hasAttachments = messagesHaveImages(input.messages)
    const state = store.getState(provider)
    const local = admitLocal({
      enabled: store.isEnabled(),
      provider,
      hasKey: store.maskedHint(provider) !== null,
      keyRejected: state.keyRejected,
      noBillingConfirmed: state.noBillingConfirmed,
      dataClass: input.dataClass,
      hasAttachments,
      allowVision: input.allowVision,
    })
    if (local) return { outcome: 'blocked', reasonCode: local, model: input.requestedModel }

    if (input.signal?.aborted) {
      return { outcome: 'failed', reasonCode: 'provider_error', model: input.requestedModel, aborted: true }
    }

    let catalog: CatalogState
    let activeModels: string[]
    try {
      catalog = await service.ensureStarted()
      activeModels = await service.activeModels(provider)
    } catch {
      return { outcome: 'failed', reasonCode: 'service_unavailable', model: input.requestedModel }
    }
    this.rememberCatalog(catalog)

    let model = input.requestedModel
    if (input.allowModelFallbackOnSameProvider && !activeModels.includes(model)) {
      const candidates = hasAttachments ? AI_PROVIDERS[provider].visionModels : AI_PROVIDERS[provider].models
      const fallback = candidates.find((candidate) => activeModels.includes(candidate))
      if (fallback) model = fallback
    }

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
      hasAttachments,
    })
    if (blocked) return { outcome: 'blocked', reasonCode: blocked, model }

    const began = performance.now()
    const elapsed = (): number => Math.round(performance.now() - began)
    try {
      const reply = await service.chat({
        provider,
        model,
        messages: input.messages,
        maxTokens: input.maxTokens,
        ...(input.tools?.length ? { tools: input.tools } : {}),
        ...(input.toolChoice ? { toolChoice: input.toolChoice } : {}),
        ...(typeof input.temperature === 'number' ? { temperature: input.temperature } : {}),
        ...(typeof input.timeoutMs === 'number' ? { timeoutMs: input.timeoutMs } : {}),
        ...(input.signal ? { signal: input.signal } : {}),
      })
      return { ...judge(reply, `${provider}/${model}`), model, reply, durationMs: elapsed() }
    } catch (error) {
      if (error instanceof ModelServiceError && error.code === 'aborted') {
        return { outcome: 'failed', reasonCode: 'provider_error', model, durationMs: elapsed(), aborted: true }
      }
      // O pedido pode ter saído antes da queda: conta no limite do dia.
      const timedOut = error instanceof ModelServiceError && error.code === 'timeout'
      return { outcome: 'failed', reasonCode: timedOut ? 'timeout' : 'provider_error', model, durationMs: elapsed() }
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
      privacyNote: spec.privacyNote,
      keyHelp: spec.keyHelp,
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
    const hasContent = Boolean(reply.content?.trim())
    const hasToolCalls = Boolean(reply.toolCalls && reply.toolCalls.length > 0)
    return hasContent || hasToolCalls ? { outcome: 'ok', reasonCode: null } : failed('invalid_response')
  }
  // Decide pelo que o provedor respondeu: o serviço local também usa 429 para recusas próprias.
  if (reply.upstreamStatus === null) return failed('service_unavailable')
  if (reply.upstreamStatus === 401 || reply.errorCode === 'provider_authentication_failed') return failed('key_refused')
  if (reply.upstreamStatus === 402) return failed('billing_required')
  if (reply.upstreamStatus === 403) return failed('access_denied')
  if (reply.upstreamStatus === 429) return failed('rate_limited')
  return failed('provider_error')
}

function message(name: string, { outcome, reasonCode, reply }: Verdict): string {
  if (!reasonCode) return `${name} respondeu.`
  const httpCode =
    outcome === 'failed' &&
    (reasonCode === 'provider_error' || reasonCode === 'billing_required' || reasonCode === 'access_denied') &&
    typeof reply?.upstreamStatus === 'number' &&
    reply.upstreamStatus >= 400
      ? ` (HTTP ${reply.upstreamStatus})`
      : ''
  return `${name}: ${outcome === 'blocked' ? 'bloqueado, ' : ''}${describeAiReason(reasonCode)}${httpCode}.`
}
