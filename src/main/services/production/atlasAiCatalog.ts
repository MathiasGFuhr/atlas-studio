import { settingsRepository } from '../../repositories/settingsRepository'
import { listNeuralChatProviders, type NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import {
  AI_PROVIDERS,
  AI_PROVIDER_IDS,
  type AiProviderId,
} from '../../../shared/aiModels/contracts'
import {
  ATLAS_AI_PROVIDER_LABELS,
  isAtlasAssistantProviderId,
  normalizeAtlasAiProvider,
  type AtlasAiProviderId,
  type AtlasAiProviderOption,
  type AtlasAiProvidersSnapshot,
} from '../../../shared/ai/providers'

export function readDefaultAtlasAiProvider(): AtlasAiProviderId | null {
  try {
    return normalizeAtlasAiProvider(settingsRepository.get().defaultAtlasAiProvider)
  } catch {
    return null
  }
}

/** Lista unificada de todas as IAs do Atlas (Codex, Claude, Antigravity + Modelos gratuitos). */
export function listAtlasAiProviders(deps: NeuralChatRuntimeDeps = {}): AtlasAiProviderOption[] {
  const claudeStatus =
    typeof deps.claudeService?.getStatus === 'function' ? deps.claudeService.getStatus() : null
  const claudeModality = claudeStatus?.activeModality ?? 'none'

  const assistants: AtlasAiProviderOption[] = listNeuralChatProviders(deps)
    .filter((item) => isAtlasAssistantProviderId(item.id))
    .map((item) => ({
    id: item.id,
    label: item.label,
    group: 'assistant',
    ready: item.ready,
    supportsVision: true,
    supportsNativeWebSearch:
      item.id === 'codex' || (item.id === 'claude' && claudeModality === 'claude_cli'),
    editorProposalsReady: Boolean(item.editorProposalsReady),
    detail: item.message,
  }))

  const hub = deps.aiModelsHub
  if (!hub) return assistants

  const autoPool = hub.getAutoPoolReadiness()
  const autoHasVision = autoPool.availableProviders.some(
    (id) => AI_PROVIDERS[id].visionModels.length > 0,
  )
  const freeOptions: AtlasAiProviderOption[] = [
    {
      id: 'free_auto',
      label: ATLAS_AI_PROVIDER_LABELS.free_auto,
      group: 'free',
      ready: autoPool.ready,
      supportsVision: autoHasVision || !autoPool.ready,
      supportsNativeWebSearch: false,
      editorProposalsReady: false,
      detail: autoPool.detail,
    },
    ...AI_PROVIDER_IDS.map((id: AiProviderId): AtlasAiProviderOption => {
      const readiness = hub.getEditorReadiness(id)
      return {
        id,
        label: ATLAS_AI_PROVIDER_LABELS[id],
        group: 'free',
        ready: readiness.ready,
        supportsVision: AI_PROVIDERS[id].visionModels.length > 0,
        supportsNativeWebSearch: false,
        editorProposalsReady: false,
        detail: readiness.detail,
      }
    }),
  ]

  return [...assistants, ...freeOptions]
}

/** Snapshot pronto para o seletor unificado de IA no renderer e nas Configurações. */
export function getAtlasAiProvidersSnapshot(
  deps: NeuralChatRuntimeDeps = {},
): AtlasAiProvidersSnapshot {
  return {
    defaultProvider: readDefaultAtlasAiProvider(),
    providers: listAtlasAiProviders(deps),
  }
}

/**
 * Indica se a IA efetiva (escolhida ou padrão) possui pesquisa nativa na web.
 * Quando nenhum serviço real foi injetado (ex.: mocks unitários de `runReleaseAi` com `deps = {}`),
 * devolve `true` para preservar o comportamento determinístico sem consultas externas em testes.
 */
export function providerSupportsNativeWebSearch(
  deps: NeuralChatRuntimeDeps,
  provider?: AtlasAiProviderId | null,
): boolean {
  const all = listAtlasAiProviders(deps)
  if (!provider && !all.some((p) => p.ready)) return true

  const targetId = provider ?? readDefaultAtlasAiProvider()
  if (targetId) {
    const chosen = all.find((p) => p.id === targetId)
    if (chosen?.ready) return chosen.supportsNativeWebSearch
    if (provider) return Boolean(chosen?.supportsNativeWebSearch)
  }
  const firstReady = all.find((p) => p.ready)
  return Boolean(firstReady?.supportsNativeWebSearch)
}
