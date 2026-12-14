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

/** Decide a intenção do pedido. Conservadora: ambiguidade cai em `direction` (fluxo principal). */
export function decideChatToolIntent(userText: string): ChatToolIntent {
  const t = String(userText ?? '').trim()
  if (!t) return 'direction'

  const hasCreationVerb = CREATION_VERB.test(t)
  const hasCreativeObject = CREATIVE_OBJECT.test(t)
  const hasFlowObject = FLOW_OBJECT.test(t)
  const hasReviewVerb = REVIEW_VERB.test(t)
  const hasCorrectionVerb = CORRECTION_VERB.test(t)

  // 1. Recurso criativo original: verbo de criação + objeto criativo explícito.
  if (hasCreationVerb && hasCreativeObject) return 'creative_resource'

  // 2. Cenas/mídias externas no Flow: verbo de criação ou objeto de mídia com pedido de geração.
  if ((hasCreationVerb || /\b(novos?|mais)\b/i.test(t)) && hasFlowObject && /\b(no flow|flow|b-?roll|cenas?|imagens?|v[íi]deos?)\b/i.test(t)) {
    return 'flow_visual'
  }

  // 3. Revisão da edição existente: verbo de revisão/avaliação ou descrição de problema.
  if (hasReviewVerb || (hasCorrectionVerb && /\b(corte|sincron|ritmo|preta|congelad|sobreposi[çc]|erro|ruim|problema)\b/i.test(t))) {
    return 'timeline_review'
  }

  // 4. Demais pedidos: direção criativa (fluxo principal do AI Director).
  return 'direction'
}

/** Rótulo humano da intenção, exibido discretamente no indicador de atividade. */
export const CHAT_INTENT_LABELS: Record<ChatToolIntent, string> = {
  direction: 'Direção criativa',
  creative_resource: 'Recurso original',
  flow_visual: 'Cenas no Flow',
  timeline_review: 'Revisão da edição',
}