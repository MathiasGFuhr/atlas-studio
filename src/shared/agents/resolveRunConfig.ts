import type {
  AgentModelAvailability,
  AgentModelDiscoveryStatus,
  AgentModelInfo,
  AgentRunConfig,
} from './types'

function trimOrNull(value?: string | null): string | null {
  const next = value?.trim() || ''
  return next || null
}

export function resolveRunConfig(input: {
  overrideModel?: string | null
  overrideEffort?: string | null
  defaultModel?: string | null
  defaultEffort?: string | null
}): AgentRunConfig {
  const overrideModel = trimOrNull(input.overrideModel)
  const overrideEffort = trimOrNull(input.overrideEffort)
  const defaultModel = trimOrNull(input.defaultModel)
  const defaultEffort = trimOrNull(input.defaultEffort)
  return {
    model: overrideModel ?? defaultModel,
    effort: overrideEffort ?? defaultEffort,
    usedModelOverride: Boolean(overrideModel),
    usedEffortOverride: Boolean(overrideEffort),
  }
}

export function formatEffortLabel(id: string): string {
  const trimmed = id.trim()
  if (!trimmed) return trimmed
  return trimmed.slice(0, 1).toUpperCase() + trimmed.slice(1)
}

export function isConfiguredModelMissing(currentModel: string | null, models: Array<{ id: string }>): boolean {
  const id = currentModel?.trim()
  if (!id) return false
  return !models.some((model) => model.id === id)
}

/**
 * Avalia o estado de disponibilidade do modelo configurado sem confundir falha/parcialidade
 * de descoberta com indisponibilidade efetiva do modelo.
 */
export function resolveConfiguredModelAvailability(input: {
  currentModel: string | null
  models: AgentModelInfo[]
  discoveryStatus: AgentModelDiscoveryStatus
  isExhaustiveCatalog: boolean
}): {
  status: AgentModelAvailability
  missing: boolean
  canonicalId: string | null
} {
  const id = input.currentModel?.trim()
  if (!id) {
    return { status: 'confirmed', missing: false, canonicalId: null }
  }

  // Falha de descoberta ou catálogo vazio nunca prova que o modelo está indisponível.
  if (input.discoveryStatus === 'failed' || input.models.length === 0) {
    return { status: 'unknown', missing: false, canonicalId: null }
  }

  const exact = input.models.find(
    (model) =>
      model.id === id ||
      model.id.toLowerCase() === id.toLowerCase() ||
      (model.canonicalId && model.canonicalId.toLowerCase() === id.toLowerCase()),
  )
  if (exact) {
    const status = exact.availability ?? 'confirmed'
    return {
      status,
      missing: status === 'unavailable',
      canonicalId: exact.canonicalId ?? (exact.isAlias ? null : exact.id),
    }
  }

  // Somente marca indisponível quando a listagem foi completa e autoritativa.
  if (input.isExhaustiveCatalog && input.discoveryStatus === 'complete') {
    return { status: 'unavailable', missing: true, canonicalId: null }
  }

  return { status: 'unknown', missing: false, canonicalId: null }
}
