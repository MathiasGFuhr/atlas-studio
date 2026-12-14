/**
 * Unificação das ferramentas do chat do editor (Consolidação Final 8A).
 *
 * Um único campo de mensagem e um único botão de envio: a INTENÇÃO do pedido é decidida
 * aqui (heurística conservadora e validável no backend) e os argumentos de cada ferramenta
 * são validados pelos respectivos geradores (ChatFlowVisualGenerator, ChatCreativeExtension-
 * Generator, ChatReviewEngine e Open Editing Engine). A seleção é contextual — nunca uma
 * receita criativa fixa — e toda decisão é registrada no histórico da conversa.
 *
 * Hierarquia de decisão (fail-safe: ambiguidade resolve para o fluxo principal de direção):
 * 1. `creative_resource` — pedido de criar recurso audiovisual ORIGINAL (abertura/título/
 *    tipografia/efeito/transição/composição/animação/encerramento/créditos) com substantivo
 *    de criação E objeto criativo no mesmo pedido.
 * 2. `flow_visual` — pedido de criar novas cenas/B-rolls/imagens no Google Flow (verbo de
 *    criação + objeto de mídia externa).
 * 3. `timeline_review` — pedido de revisar/avaliar/corrigir a edição existente.
 * 4. `direction` — qualquer outro pedido (conversa, consulta, direção criativa geral):
 *    fluxo principal do AI Director (Open Editing Engine + Conversational Engine).
 */

export type ChatToolIntent = 'direction' | 'creative_resource' | 'flow_visual' | 'timeline_review'

const CREATION_VERB = /\b(crie|criar|cria|fa[çc]a|gere|gerar|produza|produzir|construa|construir|desenvolva|desenvolver|renderize|renderizar|monte)\b/i
const CREATIVE_OBJECT = /\b(abertura|introdu[çc][aã]o|opening|encerramento|cr[ée]ditos|closing|ending|t[íi]tulo|title|lower\s*third|tipografia|fonte|font|typography|anima[çc][aã]o|animation|motion|movimento|efeito|effect|transi[çc][aã]o|transition|composi[çc][aã]o|composition|kinetic|cin[ée]tico)\b/i
const FLOW_OBJECT = /\b(b-?roll|cena|cenas|imagem|imagens|video|v[íi]deo|flow|veo|gera[çc][aã]o de (imagem|cena|v[íi]deo)|novas cenas)\b/i
const REVIEW_VERB = /\b(revis(e|ar)|analise|analisa|avali(e|ar)|verifique|chec(e|ar)|est[áa]\s+(ok|boa|ruim|errada)|est[ãa]o\s+(ok|boas|erradas)|sincron|ritmo|corte[s]?\s+(est[ãa]|errad)|problema|sobreposi[çc][aã]o|preta|tela\s+preta|congelad)\b/i
const CORRECTION_VERB = /\b(corrija|corrij|conserte|refa[çc]a|refa[cs]a|ajuste|ajustar|mude|mudar|remova|retire|aplique)\b/i

/**
 * Decide a intenção do pedido. Conservadora: ambiguidade cai em `direction` (fluxo principal).
 *
 * `historyHints` (opcional) dá precedência CONTEXTUAL: quando o pedido é ambíguo entre duas
 * ferramentas, a intenção usada mais recentemente na conversa vence. Isso cobre pedidos que
 * exigem múltiplas ferramentas sem depender exclusivamente de palavras-chave — o histórico é
 * considerado, mas a decisão final permanece determinística e auditável no backend.
 */
export function decideChatToolIntent(userText: string, historyHints?: ChatToolIntent[]): ChatToolIntent {
  const t = String(userText ?? '').trim()
  if (!t) return 'direction'

  const hasCreationVerb = CREATION_VERB.test(t)
  const hasCreativeObject = CREATIVE_OBJECT.test(t)
  const hasFlowObject = FLOW_OBJECT.test(t)
  const hasReviewVerb = REVIEW_VERB.test(t)
  const hasCorrectionVerb = CORRECTION_VERB.test(t)

  // Candidatas do pedido (em ordem de especificidade).
  const candidates: ChatToolIntent[] = []
  if (hasCreationVerb && hasCreativeObject) candidates.push('creative_resource')
  if ((hasCreationVerb || /\b(novos?|mais)\b/i.test(t)) && hasFlowObject && /\b(no flow|flow|b-?roll|cenas?|imagens?|v[íi]deos?)\b/i.test(t)) {
    candidates.push('flow_visual')
  }
  if (hasReviewVerb || (hasCorrectionVerb && /\b(corte|sincron|ritmo|preta|congelad|sobreposi[çc]|erro|ruim|problema)\b/i.test(t))) {
    candidates.push('timeline_review')
  }

  if (candidates.length === 0) return 'direction'
  if (candidates.length === 1) return candidates[0]!

  // Ambiguidade real: a intenção mais recente no histórico dá precedência (contexto contínuo).
  if (historyHints && historyHints.length > 0) {
    const lastUsed = historyHints[historyHints.length - 1]
    if (candidates.includes(lastUsed)) return lastUsed
  }
  // Sem histórico ou histórico neutro: mantém a precedência conservadora (criativo > flow > revisão).
  return candidates[0]!
}

/** Rótulo humano da intenção, exibido discretamente no indicador de atividade. */
export const CHAT_INTENT_LABELS: Record<ChatToolIntent, string> = {
  direction: 'Direção criativa',
  creative_resource: 'Recurso original',
  flow_visual: 'Cenas no Flow',
  timeline_review: 'Revisão da edição',
}