/**
 * Microetapa 01.4 — Integração do CostPolicyGate às sessões MCP do AI Director do editor.
 *
 * Esta camada é um CONSUMIDOR do núcleo puro (`src/shared/costPolicy/`): não reimplementa
 * classificação nem decisão. Responsabilidades próprias:
 *
 * 1. Construir evidências financeiras no BACKEND (contratos de ferramenta do app) — nunca a
 *    partir de campos declarados pela IA. O contrato `AtlasMcpToolDescriptor` (`paidExternal`,
 *    `readOnly`) é a única fonte de verdade da origem; declarações vindas do modelo NÃO entram.
 * 2. Traduzir a decisão financeira do gate na política de sessão consumida pelo broker
 *    (`allowedTools`/`deniedTools`/`allowPaidExternal`), mantendo a denylist permanente
 *    `EDITOR_ALWAYS_DENIED_INFRA_AND_PAID_TOOLS` como piso inegociável.
 * 3. Fail-closed: operação desconhecida (`unknown`) bloqueia em qualquer modo de autonomia;
 *    autorização criativa nunca altera o eixo financeiro.
 */

import { inMemoryQuotaLedger } from '../../../shared/costPolicy'
import { CostPolicyGate } from '../../../shared/costPolicy/costPolicyGate'
import type { CostClassification, CostEvidenceInput, CostPolicyDecision } from '../../../shared/costPolicy'
import { ATLAS_MCP_TOOL_DESCRIPTORS, type AtlasMcpToolDescriptor } from '../../../shared/aiStudio/contracts'

/**
 * Fonte única de verdade dos descritores de contrato disponíveis a uma sessão do editor.
 * Evidências derivadas daqui são SEMPRE de backend: o conteúdo é o contrato compilado do app
 * (`paidExternal`/`readOnly`), nunca um campo enviado pela IA.
 */
export function editorSessionBackendDescriptors(): AtlasMcpToolDescriptor[] {
  return ATLAS_MCP_TOOL_DESCRIPTORS
}

/**
 * Evidências de backend de TODAS as ferramentas de contrato do app. `paidExternal: true` →
 * `paid` (bloqueio permanente); `readOnly: true` confirmado → `local_free`; demais → `unknown`
 * (bloqueio fail-closed). Sem descriptor (ferramenta desconhecida) nenhuma evidência favorável
 * é criada: o gate classifica `unknown` e bloqueia.
 */
export function buildBackendEvidenceFromDescriptors(descriptors: readonly AtlasMcpToolDescriptor[]): CostEvidenceInput[] {
  return descriptors.map((d) => ({
    kind: 'paid_external_flag' as const,
    operation: d.name,
    paidExternal: d.paidExternal,
    readOnly: d.readOnly,
  }))
}

export interface EditorCostPolicySessionResult {
  /** Decisão financeira do gate para a ferramenta (código de bloqueio quando negada). */
  decision: CostPolicyDecision
  /** Classificação canônica composta das evidências backend da sessão. */
  classification: CostClassification
  /** True quando a decisão foi bloqueada por custo (paid/unknown/evidência inválida). */
  blockedByCost: boolean
}

/**
 * Decide financeiramente uma ferramenta de sessão MCP do editor ANTES da execução efetiva.
 *
 * Evidências: apenas as de backend (contrato do app + registro conhecido da 01.2, que entra
 * automaticamente no `decide` do núcleo). Nenhuma declaração da IA/operador é aceita — os
 * descriptores vêm do contrato compilado do app, nunca do modelo. O gate aplica as regras 01.3:
 * `paid`/`unknown` bloqueados permanentemente, independente do modo de autonomia; favorável
 * sem prova de backend permanece bloqueado.
 *
 * `descriptors` existe para injetar contratos alternativos em testes (tentativas de contorno
 * com descritores forjados). Em produção, usar `editorSessionBackendDescriptors()`.
 */
export function decideEditorToolCost(
  toolName: string,
  descriptors: readonly AtlasMcpToolDescriptor[] = editorSessionBackendDescriptors(),
): EditorCostPolicySessionResult {
  const gate = new CostPolicyGate(inMemoryQuotaLedger())
  for (const ev of buildBackendEvidenceFromDescriptors(descriptors)) gate.recordBackendEvidence(ev)
  const decision = gate.decide(toolName)
  return {
    decision,
    classification: decision.classification,
    blockedByCost: !decision.allowed,
  }
}

/**
 * Classifica as ferramentas de uma allowlist candidata da sessão: retorna as que o CostPolicyGate
 * classifica como `paid` ou `unknown` (bloqueio financeiro permanente). Ferramentas fora dos
 * contratos de backend não são classificadas aqui — a defesa delas fica na fronteira do broker.
 */
export function filterBackendPaidOrUnknownTools(
  toolNames: readonly string[],
  descriptors: readonly AtlasMcpToolDescriptor[] = editorSessionBackendDescriptors(),
): string[] {
  const blocked: string[] = []
  for (const tool of toolNames) {
    const desc = descriptors.find((d) => d.name === tool)
    if (!desc) continue
    const result = decideEditorToolCost(tool, descriptors)
    if (result.blockedByCost && (result.classification === 'paid' || result.classification === 'unknown')) {
      blocked.push(tool)
    }
  }
  return blocked
}
