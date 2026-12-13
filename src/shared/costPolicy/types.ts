/**
 * Microetapa 01.2 — Classificação financeira canônica do Atlas AI Studio.
 *
 * Este módulo é SOMENTE classificação e política declarativa de custo. NÃO decide autorização,
 * NÃO bloqueia despacho e NÃO substitui o denylist existente: ele separa explicitamente
 * "quanto custa" (classificação) de "pode executar" (decisão), que vive no CostPolicyGate completo
 * (Microetapas 01.3+). Puro, sem Electron, determinístico — mesmo padrão de `flowCreditLedger.ts`.
 */

import type { CreativeToolCostModel } from '../creativeEngine/capabilityRegistry'

/**
 * Classificação de custo do plano mestre (Fase 01 — Zero-Cost Engine):
 * - `local_free`: execução local sem custo monetário algum (FFmpeg, timeline, Blender headless, CPU).
 * - `quota_included`: consumido por assinatura/franquia já paga do usuário (IA de direção contratada).
 *   Uma assinatura existente NÃO comprova, por si, que qualquer operação específica está incluída:
 *   só entra aqui com fonte backend confiável (`source: 'backend'`).
 * - `free_metered`: gratuito mas limitado/mediado (franquia, tier gratuito, sonda com débito possível).
 * - `paid`: custo monetário direto (créditos Google Flow, USD RunPod, API paga).
 * - `unknown`: custo não comprovado por fonte backend. Operações desconhecidas CAEM aqui. Fail-closed.
 */
export type CostClassification = 'local_free' | 'quota_included' | 'free_metered' | 'paid' | 'unknown'

export const COST_CLASSIFICATIONS: readonly CostClassification[] = [
  'local_free',
  'quota_included',
  'free_metered',
  'paid',
  'unknown',
] as const

/**
 * Origem da evidência que sustentou a classificação. Regra de ouro do Zero-Cost:
 * classificação favorável (local_free / quota_included / free_metered) exige `source: 'backend'`;
 * declarações de IA/operador nunca bastam para rebaixar um custo real.
 */
export type CostEvidenceSource = 'backend' | 'ai_declaration' | 'operator_claim' | 'default_fallback' | 'untrusted'

/**
 * Origem EXIGIDA por um `CostEvidenceInput` de declaração (IA/operador). O discriminador `kind`
 * NÃO basta: uma entrada `backend_evidence` forjada pela IA carregaria `kind: 'backend_evidence'`
 * sem origem comprovável. O gate (01.3) só aceita como backend quando `declaredSource === 'backend'`.
 */
export type CostEvidenceDeclarationSource = 'backend' | 'untrusted'

/**
 * Metadado financeiro de uma operação, independente do vocabulário em que foi declarado.
 * É a forma canônica que o CostPolicyGate consumirá nas Microetapas 01.3+.
 */
export interface OperationCostMetadata {
  /** Nome canônico da operação (tool MCP, ferramenta de catálogo, provedor ou geração). */
  operation: string
  /** Classificação resultante (nunca inferida de declaração não-comprovada). */
  classification: CostClassification
  /** Se a operação exige autorização explícita do usuário antes de despacho pago. */
  requiresExplicitAuthorization: boolean
  /** Evidências brutas que entraram na decisão, para auditoria. */
  evidence: CostEvidenceSource[]
  /** Unidade monetária relevante, quando comprovada: 'credits' | 'usd' | undefined para gratuito. */
  billingUnit?: 'credits' | 'usd'
  /** Motivo legível da classificação (auditoria e telemetria). */
  reason: string
}

/**
 * Entrada declarativa de custo em qualquer um dos três vocabulários existentes.
 * O adaptador canônico (`adaptCostEvidence`) converte cada um sem duplicar verdade.
 */
export type CostEvidenceInput =
  /** `AtlasMcpToolDescriptor` (contracts.ts) e afins: `{ paidExternal?: boolean }`. */
  | { kind: 'paid_external_flag'; operation: string; paidExternal?: boolean; readOnly?: boolean }
  /** `CreativeToolCostModel` (capabilityRegistry.ts). */
  | { kind: 'creative_tool_cost_model'; operation: string; model: CreativeToolCostModel }
  /**
   * Evidência declarada com origem nomeada. `backend_evidence` só vale como backend quando
   * `declaredSource === 'backend'` (verificado pelo gate); caso contrário é declaração não-confiável
   * e não libera classificação favorável.
   */
  | { kind: 'backend_evidence'; operation: string; classification: CostClassification; unit?: 'credits' | 'usd'; note?: string; declaredSource?: CostEvidenceDeclarationSource }

/** Decisão de política pura (não é autorização: isso exige orçamento do usuário, ver Fase 01). */
export type ClassificationPolicyOutcome = {
  classification: CostClassification
  /** True quando a classificação foi reduzida a `unknown` por ser baseada só em declaração não-comprovada. */
  downgradedFrom: CostClassification | null
}
