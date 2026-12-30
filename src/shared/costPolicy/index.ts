/**
 * Microetapa 01.2 — Classificação central de custos (CostPolicy: dados, não decisão).
 *
 * O registro `KNOWN_OPERATION_COST` contém apenas operações cujo custo é comprovado por
 * metadado de contrato do app (backend). Qualquer outra operação é `unknown` (fail-closed).
 * NÃO alterar esta tabela a partir de declarações de IA: só por mudança versionada aqui.
 *
 * Microetapa 01.4.1 acrescenta `KNOWN_LOCAL_FREE_OPERATIONS`: registro canônico novo, NÃO um
 * segundo sistema — ele entra como EVIDÊNCIA de backend no mesmo `resolveClassificationPolicy`
 * e no mesmo `decide` do gate, sem paralelo. A pior classificação continua vencendo.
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
 * Microetapa 01.4.1 — Operações LOCAIS comprovadamente isoladas, sem egress de rede.
 *
 * Critério de entrada (inegociável, mesmo fail-closed da 01.2/01.3):
 * - Operação declarada no contrato compilado do app (`ATLAS_MCP_TOOL_DESCRIPTORS` em
 *   contracts.ts ou `CREATIVE_RUNTIME_MCP_TOOL_DESCRIPTORS` em CreativeRuntimeMcpExtension.ts),
 *   com `readOnly:false, paidExternal:false` — exatamente as que hoje classificam `unknown`.
 * - Backend verificado como local sem rede no inventário da 01.4.1 (checkpoint físico §10.1).
 *
 * Exclusões deliberadas (permanecem `unknown` até verificação/decisão registrada):
 * - `recommend_and_prepare_typography` — egress HTTPS real (download de fonte TTF).
 * - `reconcile_external_job` — papel de reconciliação de operações pagas; decisão pendente.
 * - `stock_*`, `search_cinematographic_references`, `inspect_public_vimeo_reference` e as
 *   `expansion_*` restantes (além da já paga) — backend não verificado na 01.4.1.
 * - `authorize_paid_reference_stage` / `revoke_financial_authorization` — não existem como
 *   descritores de contrato; fora do vocabulário classificável.
 */
export const KNOWN_LOCAL_FREE_OPERATIONS: Readonly<Record<string, string>> = {
  // ——— Contrato do app (contracts.ts): 17 operações locais comprovadas ———
  save_research_sources: 'SQLite + artefato JSON local; sem rede.',
  record_feedback_memory: 'SQLite local; sem rede.',
  review_memory_item: 'SQLite local; sem rede.',
  approve_concept_for_planning: 'SQLite local; grava allowPaidGeneration:false, maxFlowCredits:0.',
  create_audio_cuts: 'Recorte local de WAV via musicRepository.exportSegment; sem rede.',
  save_creative_concept: 'SQLite + artefato JSON local; sem rede.',
  save_visual_bible: 'SQLite + artefato JSON local; sem rede.',
  lock_reference: 'flowImagesRegistry.syncProjectImagesIfStale é SQLite+stat local; approveAndLockReferenceInGraph é puro.',
  save_control_artifact: 'Escrita atômica local; sem rede.',
  save_text_artifact: 'Escrita atômica local; sem rede.',
  save_storyboard_scenes: 'SQLite + artefato JSON local; sem rede.',
  prepare_editor_placeholder_timeline: 'Chromium headless local com rede bloqueada (--host-resolver-rules=MAP * ~NOTFOUND, allowNetwork:false).',
  timeline_apply_patch: 'SQLite + snapshot + commit otimista; sem rede.',
  timeline_rollback: 'SQLite local; sem rede.',
  update_editorial_reservation_status: 'SQLite local; sem rede.',
  init_visual_dependency_graph: 'SQLite + artefato JSON; hashes SHA-256 locais.',
  record_pilot_qc_acceptance: 'SQLite + artefato JSON local; sem rede.',
  // ——— Extensão Creative Runtime (CreativeRuntimeMcpExtension.ts): caminhos isolados comprovados ———
  execute_creative_code: 'Chromium headless isolado (MotionCompositionEngine.renderComposition: host-resolver bloqueado, allowNetwork:false) + FFmpeg local; sem rede.',
  render_remotion_video: 'Remotion React TSX isolado em worker Node + Chromium local (rede externa bloqueada, allowNetwork:false) + FFmpeg local; sem rede.',
  create_video_watermark: 'HTML do próprio Atlas em Chromium headless isolado (MotionCompositionEngine, allowNetwork:false) + SQLite; sem rede.',
  render_blender_scene: 'BlenderHeadlessService via CreativeSandboxService.runSandboxedWorker com allowNetwork:false (proxy 127.0.0.1:0); render local.',
}

/**
 * Classifica uma operação registrada (paga 01.2 ou local 01.4.1). Operações fora dos registros
 * e sem evidência adicional permanecem `unknown` — exatamente o comportamento exigido por ZC-01.
 */
export function classifyKnownOperation(operation: string, extraEvidences: CostEvidenceInput[] = []): {
  classification: CostClassification
  posture: 'allowed_by_classification' | 'paid_requires_authorization' | 'deny_until_proven'
  metadata: OperationCostMetadata
} {
  const key = operation.trim()
  const evidences: CostEvidenceInput[] = [...extraEvidences]
  const registeredPaid = KNOWN_OPERATION_COST[key]
  if (registeredPaid) evidences.unshift(registeredPaid)
  const registeredLocalNote = KNOWN_LOCAL_FREE_OPERATIONS[key]
  if (registeredLocalNote !== undefined) {
    evidences.push(localFreeBackendEvidence(key, registeredLocalNote))
  }
  const result = resolveClassificationPolicy(evidences)
  return { classification: result.classification, posture: result.posture, metadata: result.metadata }
}

/**
 * Constrói a evidência canônica de backend de uma operação registrada como local_free.
 * `declaredSource: 'backend'` é OBRIGATÓRIO aqui: o gate valida essa origem (01.3), então só
 * o registro versionado neste arquivo (escrito a partir de verificação do código de backend)
 * produz evidência confiável — declaração de IA/operador não passa por esta função.
 */
export function localFreeBackendEvidence(operation: string, reason: string): CostEvidenceInput {
  return {
    kind: 'backend_evidence',
    operation: operation.trim(),
    classification: 'local_free',
    declaredSource: 'backend',
    note: reason,
  }
}

/**
 * Todas as evidências de backend do registro canônico (pagas + locais) de uma operação,
 * para injeção em consumidores de produção (gate 01.3+) sem duplicar a verdade.
 */
export function knownOperationBackendEvidences(operation: string): CostEvidenceInput[] {
  const key = operation.trim()
  const out: CostEvidenceInput[] = []
  const paid = KNOWN_OPERATION_COST[key]
  if (paid) out.push(paid)
  const localNote = KNOWN_LOCAL_FREE_OPERATIONS[key]
  if (localNote !== undefined) out.push(localFreeBackendEvidence(key, localNote))
  return out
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
