/**
 * Pedido do usuário para CRIAR cenas no Google Flow pelo chat do editor.
 *
 * Quem dispara a geração é o Atlas, a partir da mensagem do próprio usuário: as ferramentas pagas
 * continuam negadas ao modelo. Na dúvida (pergunta, plano, negação) nada é gerado.
 */

const QUESTION_RE = /\?\s*$/
const PLAN_ONLY_RE =
  /\bplanej\w*|\bplanos?\s+(d[eao]s?|com|para|pra)\b|\b(um|o|meu)\s+plano\s*[.!]*$|\bs[óo]\s+(o\s+|a\s+|as\s+)?(planos?|ideias?|prompts?)\b|\b(ideias?|sugest[õo]es|propostas?|prompts?)\b/i
const NEGATION_RE =
  /\b(sem|n[ãa]o|nunca)\s+(\w+\s+){0,2}(gerar|gere|gera|criar|crie|cria|enviar|envie|envia|animar|anime|anima|gastar|gaste)\b/i
const VERB_RE =
  /(^|[^\p{L}])(crie|cria|criar|gere|gera|gerar|produza|produzir|fa[çc]a|faz|fazer|anime|anima|animar|quero|preciso)(?!\p{L})/iu
const OBJECT_RE = /(^|[^\p{L}])(b-?rolls?|cenas?|v[íi]deos?|imagem|imagens|takes?|tomadas?)(?!\p{L})/iu

/** O usuário mandou criar cenas, vídeos ou imagens agora? */
export function wantsFlowGeneration(userText: string): boolean {
  const t = String(userText ?? '').trim()
  if (!t || QUESTION_RE.test(t) || NEGATION_RE.test(t) || PLAN_ONLY_RE.test(t)) return false
  return VERB_RE.test(t) && OBJECT_RE.test(t)
}

const CONFIRM_RE =
  /^(ok|sim|isso|certo|perfeito|aprovado|aprovo|beleza|gostei|bora|ent[ãa]o|agora)?[\s,.!]*((pode|manda|vai|bora)\s+)?(gerar|gere|gera|criar|crie|cria|enviar|envie|envia|iniciar|inicie|inicia|come[çc]ar|come[çc]e|come[çc]a|animar|anime|anima)(\s+(isso|tudo|tod[ao]s|agora|el[ae]s|os|as|o|a|no|do|flow|google|cenas?|v[íi]deos?|b-?rolls?|plano|geração|j[áa]))*[\s!.]*$/i

/** Confirmação curta ("pode gerar", "gera tudo", "cria os vídeos") de um plano que já está salvo. */
export function confirmsFlowGeneration(userText: string): boolean {
  const t = String(userText ?? '').trim()
  return !NEGATION_RE.test(t) && CONFIRM_RE.test(t)
}

/** Acima disso, sem o usuário ter dito a quantidade, o Atlas pede confirmação antes de gerar. */
export const MAX_UNCONFIRMED_FLOW_SCENES = 8

export function statesSceneAmount(userText: string): boolean {
  return /\d|\b(todas?|todos|inteir[oa]|complet[oa]|dez|doze|quinze|vinte)\b/i.test(userText)
}
