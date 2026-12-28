import {
  AI_LIMITS,
  AI_PROVIDERS,
  isAiProviderId,
  modelSupportsVision,
  type AiBlockCode,
  type AiDataClass,
  type AiProviderId,
} from '../../../shared/aiModels/contracts'
import { CostPolicyGate } from '../../../shared/costPolicy/costPolicyGate'

export interface LocalFacts {
  enabled: boolean
  provider: string
  hasKey: boolean
  keyRejected: boolean
  noBillingConfirmed: boolean
  dataClass?: AiDataClass
  hasAttachments: boolean
  /** Somente true para tarefas autorizadas a enviar quadros a modelos de visão aprovados. */
  allowVision?: boolean
}

export interface CatalogFacts {
  provider: AiProviderId
  model: string
  catalogVersion: string | null
  activeModels: readonly string[]
  noBillingConfirmed: boolean
  usedToday: number
  pausedUntil: number | null
  now: number
  hasAttachments?: boolean
}

/** Bloqueios decididos antes de iniciar o serviço. */
export function admitLocal(facts: LocalFacts): AiBlockCode | null {
  if (!facts.enabled) return 'disabled'
  if (!isAiProviderId(facts.provider)) return 'provider_not_approved'
  if (!facts.hasKey) return 'key_missing'
  if (facts.keyRejected) return 'key_rejected'
  if (!facts.noBillingConfirmed) return 'billing_unconfirmed'
  // Sem classe informada vale como sigiloso.
  const dataClass = facts.dataClass ?? 'confidential'
  if (!AI_PROVIDERS[facts.provider].allowedClasses.includes(dataClass)) return 'data_class_not_allowed'
  if (facts.hasAttachments && !facts.allowVision) return 'attachments_not_allowed'
  return null
}

/** Bloqueios que dependem do catálogo, do custo e da pausa. */
export function admitCatalog(facts: CatalogFacts): AiBlockCode | null {
  const spec = AI_PROVIDERS[facts.provider]
  if (!spec.models.includes(facts.model)) return 'model_not_approved'
  if (facts.hasAttachments && !modelSupportsVision(facts.provider, facts.model)) return 'attachments_not_allowed'
  if (!spec.direct && !facts.catalogVersion) return 'catalog_missing'
  if (!facts.activeModels.includes(facts.model)) return 'model_unavailable'
  const cost = checkCost(facts)
  if (cost) return cost
  if (facts.pausedUntil !== null && facts.pausedUntil > facts.now) return 'paused'
  return null
}

function checkCost(facts: CatalogFacts): AiBlockCode | null {
  const operation = `ai_models.${facts.provider}`
  // Um gate por decisão: a cota vem do registro e não se mistura com Editor ou Flow.
  const gate = new CostPolicyGate(undefined, { now: () => facts.now })
  if (facts.noBillingConfirmed) {
    gate.recordBackendEvidence({
      kind: 'backend_evidence',
      operation,
      classification: 'free_metered',
      declaredSource: 'backend',
      note: 'Provedor aprovado em plano gratuito, com conta sem cobrança confirmada pelo usuário.',
    })
  }
  gate.setQuota(operation, {
    operation,
    // A política só conhece créditos ou dólares; aqui 1 crédito vale 1 pedido.
    unit: 'credits',
    consumed: Math.min(facts.usedToday, AI_LIMITS.dailyRequests),
    limit: AI_LIMITS.dailyRequests,
    observedAtMs: facts.now,
    expiresAtMs: facts.now + 60_000,
  })
  const decision = gate.decide(operation)
  if (decision.allowed) return null
  return decision.code === 'quota_exhausted' ? 'daily_limit' : 'cost_not_free'
}
