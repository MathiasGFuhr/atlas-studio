/**
 * Microetapa 01.2 — Classificação central de custos (CostPolicy: dados, não decisão).
 *
 * O registro `KNOWN_OPERATION_COST` contém apenas operações cujo custo é comprovado por
 * metadado de contrato do app (backend). Qualquer outra operação é `unknown` (fail-closed).
 * NÃO alterar esta tabela a partir de declarações de IA: só por mudança versionada aqui.
 */

export type {
  CostClassification,
  CostEvidenceSource,
  CostEvidenceInput,
  CostEvidenceDeclarationSource,
  OperationCostMetadata,
  ClassificationPolicyOutcome,
} from './types'
export { COST_CLASSIFICATIONS } from './types'
export { classifyCost, resolveClassificationPolicy } from './classify'
export {
  CostPolicyGate,
  decide,
  inMemoryQuotaLedger,
  DEFAULT_EVIDENCE_TTL_MS,
  type FinancialAuthorization,
  type FinancialAuthorizationMap,
  type FinancialUnit,
  type QuotaEvidence,
  type QuotaLedger,
  type CostPolicyBlockCode,
  type CostPolicyDecision,
  type CostPolicyDecisionLogEntry,
  type CostPolicyGateOptions,
} from './costPolicyGate'

import { resolveClassificationPolicy } from './classify'
import type { CostClassification, CostEvidenceInput, OperationCostMetadata } from './types'
import type { AtlasMcpToolDescriptor } from '../aiStudio/contracts'

/**
 * Evidências financeiras comprovadas por backend (contratos do app).
 * Chave = nome canônico da operação MCP/geração. Valores `paidExternal: true` em
 * `ATLAS_MCP_TOOL_DESCRIPTORS` (contracts.ts) e `CREATIVE_RUNTIME_MCP_TOOL_DESCRIPTORS`
 * são a fonte; aqui só registramos o que já existe, sem nova verdade.
 */
export const KNOWN_OPERATION_COST: Readonly<Record<string, CostEvidenceInput>> = {
  // Pagas comprovadas por contrato (`paidExternal: true` no broker/executor):
  flow_generate_image: { kind: 'paid_external_flag', operation: 'flow_generate_image', paidExternal: true },
  flow_generate_broll: { kind: 'paid_external_flag', operation: 'flow_generate_broll', paidExternal: true },
  comfy_generate_lipsync: { kind: 'paid_external_flag', operation: 'comfy_generate_lipsync', paidExternal: true },
  runpod_start: { kind: 'paid_external_flag', operation: 'runpod_start', paidExternal: true },
  expansion_request_flow_broll: { kind: 'paid_external_flag', operation: 'expansion_request_flow_broll', paidExternal: true },
}

/**
 * Classifica uma operação registrada. Operações fora de `KNOWN_OPERATION_COST` e sem
 * evidência adicional são `unknown` — exatamente o comportamento exigido por ZC-01.
 */
export function classifyKnownOperation(operation: string, extraEvidences: CostEvidenceInput[] = []): {
  classification: CostClassification
  posture: 'allowed_by_classification' | 'paid_requires_authorization' | 'deny_until_proven'
  metadata: OperationCostMetadata
} {
  const registered = KNOWN_OPERATION_COST[operation.trim()]
  const result = resolveClassificationPolicy(registered ? [registered, ...extraEvidences] : extraEvidences)
  return { classification: result.classification, posture: result.posture, metadata: result.metadata }
}

/**
 * Ponte a partir dos contratos existentes do broker (`AtlasMcpToolDescriptor.paidExternal`),
 * para que consumidores futuros (01.3+) não precisem reconstruir a tabela à mão.
 */
export function classifyToolDescriptors(descriptors: readonly AtlasMcpToolDescriptor[]): Map<string, OperationCostMetadata> {
  const out = new Map<string, OperationCostMetadata>()
  for (const d of descriptors) {
    out.set(d.name, resolveClassificationPolicy([
      { kind: 'paid_external_flag', operation: d.name, paidExternal: d.paidExternal, readOnly: d.readOnly },
    ]).metadata)
  }
  return out
}
