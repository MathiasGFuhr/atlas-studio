/**
 * Microetapa 01.2 — Classificação central de custos (ponte com os vocabulários existentes).
 *
 * Regras inegociáveis (Zero-Cost Engine, ZC-01):
 * 1. Operação desconhecida → `unknown`. Nunca o inverso.
 * 2. Declaração (IA ou operador) NÃO comprova inclusão: só eleva a `quota_included`/`free_metered`
 *    com fonte `backend`. Declaração desfavorável (dice "pago") SEMPRE é respeitada (fail-safe).
 * 3. Este módulo não bloqueia nem autoriza: produz classificação auditável e decisão de política pura.
 *    Bloqueio real acontece no CostPolicyGate completo (01.3+) e nas defesas existentes preservadas.
 */

import type { CostClassification, CostEvidenceInput, CostEvidenceSource, OperationCostMetadata } from './types'
import type { CreativeToolCostKind } from '../creativeEngine/capabilityRegistry'

/** Vocabulário existente (`CreativeToolCostKind`) → classificação canônica do plano mestre. */
function fromCreativeToolCostKind(kind: CreativeToolCostKind | string): CostClassification {
  switch (kind) {
    case 'free_local':
      return 'local_free'
    case 'free_external_api':
      // API externa gratuita declarada no catálogo: mediada pelo provedor, não local.
      return 'free_metered'
    case 'metered_credits':
    case 'metered_usd':
      return 'paid'
    default:
      return 'unknown'
  }
}

/**
 * Converte uma entrada declarativa qualquer na classificação canônica.
 * Declarações não-backend com resultado favorável são mantidas mas a origem fica registrada como
 * `ai_declaration`/`operator_claim` — o consumidor (gate 01.3+) decide se aceita; a classificação
 * de custo em si não se eleva sozinha para `quota_included` sem fonte backend.
 */
export function classifyCost(evidence: CostEvidenceInput): OperationCostMetadata {
  const rawOperation = (evidence as { operation?: unknown })?.operation
  const operation = typeof rawOperation === 'string' ? rawOperation.trim() : ''
  const base = { operation, evidence: [] as CostEvidenceSource[] }

  switch (evidence.kind) {
    case 'paid_external_flag': {
      // `paidExternal: true` é metadado de contrato do próprio catálogo do app (backend): confiável.
      // Declarações ausentes/negativas NÃO são prova de gratuidade (a IA pode omitir a flag):
      // `paidExternal: false` sem confirmação de leitura permanece `unknown` (fail-closed).
      if (evidence.paidExternal === true) {
        return { ...base, classification: 'paid', requiresExplicitAuthorization: true, evidence: ['backend'], billingUnit: undefined, reason: 'Marcado paidExternal no contrato de ferramenta (metadado backend).' }
      }
      if (evidence.paidExternal === false && evidence.readOnly === true) {
        return { ...base, classification: 'local_free', requiresExplicitAuthorization: false, evidence: ['backend'], reason: 'Ferramenta read-only confirmada no contrato (paidExternal:false) sem custo externo.' }
      }
      return { ...base, classification: 'unknown', requiresExplicitAuthorization: true, evidence: ['default_fallback'], reason: 'Operação sem metadado financeiro confiável; classificada desconhecida (fail-closed).' }
    }
    case 'creative_tool_cost_model': {
      const rawKind = (evidence.model as { kind?: unknown })?.kind
      const kind = typeof rawKind === 'string' ? rawKind : ''
      const requiresAuth = Boolean((evidence.model as { requiresExplicitAuthorization?: boolean })?.requiresExplicitAuthorization)
      const classification = fromCreativeToolCostKind(kind)
      // O registro já rejeita modelo medido sem autorização (validateCreativeAdapterSafety); aqui só propagamos.
      return {
        ...base,
        classification,
        requiresExplicitAuthorization: requiresAuth || classification === 'paid',
        evidence: ['backend'],
        billingUnit: classification === 'paid' ? (kind === 'metered_usd' ? 'usd' : 'credits') : undefined,
        reason: `CreativeToolCostModel.kind="${String(kind)}" mapeado para "${classification}".`,
      }
    }
    case 'backend_evidence': {
      const classification = normalizeClassification(evidence.classification)
      // O discriminador `kind` NÃO é prova de origem: só `declaredSource: 'backend'` conta como backend.
      // Entrada forjada (IA carregando kind 'backend_evidence' sem origem) fica como declaração não-confiável.
      const isTrustedBackend = evidence.declaredSource === 'backend'
      return {
        ...base,
        classification,
        requiresExplicitAuthorization: classification === 'paid',
        evidence: isTrustedBackend ? ['backend'] : ['untrusted' as const],
        billingUnit: classification === 'paid' ? evidence.unit : undefined,
        reason: evidence.note ?? (isTrustedBackend ? `Evidência de backend classificou como "${classification}".` : `Declaração não-confiável (sem origem backend) classificou como "${classification}".`),
      }
    }
    default: {
      return { ...base, classification: 'unknown', requiresExplicitAuthorization: true, evidence: ['default_fallback'], reason: 'Entrada de evidência não reconhecida; fail-closed.' }
    }
  }
}

function normalizeClassification(value: string): CostClassification {
  return value === 'local_free' || value === 'quota_included' || value === 'free_metered' || value === 'paid' ? value : 'unknown'
}

/**
 * Decide a política de classificação para uma operação a partir de TODAS as evidências conhecidas.
 *
 * Separação obrigatória: esta função devolve classificação e postura de política; NÃO autoriza nada.
 * - `unknown` → postura `deny_until_proven` (ZC-01: bloqueio de custo desconhecido).
 * - `paid` → postura `paid_requires_authorization`.
 * - `quota_included`/`free_metered`/`local_free` → postura `allowed_by_classification`, mas
 *   `quota_included`/`free_metered` só assumem essa postura com evidência `backend`; sem ela, a
 *   classificação declarativa é mantida na resposta e a postura permanece `deny_until_proven`
 *   (uma assinatura existente não comprova que a operação está incluída).
 */
export function resolveClassificationPolicy(evidences: CostEvidenceInput[]): {
  classification: CostClassification
  posture: 'allowed_by_classification' | 'paid_requires_authorization' | 'deny_until_proven'
  hasBackendEvidence: boolean
  metadata: OperationCostMetadata
} {
  const normalized = evidences.length > 0 ? evidences : []
  if (normalized.length === 0) {
    return {
      classification: 'unknown',
      posture: 'deny_until_proven',
      hasBackendEvidence: false,
      metadata: {
        operation: '',
        classification: 'unknown',
        requiresExplicitAuthorization: true,
        evidence: ['default_fallback'],
        reason: 'Operação desconhecida: nenhuma evidência de custo registrada (fail-closed ZC-01).',
      },
    }
  }

  const classified = normalized.map(classifyCost)
  const hasBackendEvidence = classified.some((c) => c.evidence.includes('backend'))

  // Ordem de severidade: paid > unknown > free_metered > quota_included > local_free.
  // A pior classificação registrada vence: fail-safe contra subavaliação de custo.
  const worst = classified.reduce<OperationCostMetadata>((acc, cur) => (severity(cur.classification) > severity(acc.classification) ? cur : acc), classified[0]!)

  const posture = resolvePosture(worst.classification, hasBackendEvidence)
  return {
    classification: worst.classification,
    posture,
    hasBackendEvidence,
    metadata: {
      ...worst,
      evidence: Array.from(new Set(classified.flatMap((c) => c.evidence))) as OperationCostMetadata['evidence'],
      reason: worst.reason,
    },
  }
}

const SEVERITY: Record<CostClassification, number> = {
  local_free: 0,
  quota_included: 1,
  free_metered: 2,
  paid: 4,
  unknown: 3,
}

function severity(c: CostClassification): number {
  return SEVERITY[c] ?? 3
}

function resolvePosture(classification: CostClassification, hasBackendEvidence: boolean): 'allowed_by_classification' | 'paid_requires_authorization' | 'deny_until_proven' {
  if (classification === 'unknown') return 'deny_until_proven'
  if (classification === 'paid') return 'paid_requires_authorization'
  // Favorável sem prova de backend não se converte em liberação: só `quota_included`/`free_metered`
  // declarados por backend ou `local_free`/`paid` do próprio contrato do app passam.
  if (!hasBackendEvidence && classification !== 'local_free') return 'deny_until_proven'
  return 'allowed_by_classification'
}
