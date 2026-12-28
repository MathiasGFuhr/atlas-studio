/**
 * O LTX não obedece a negativas no texto: citar o que não deve aparecer coloca o assunto na cena.
 * O que vai para o ComfyUI diz só o que a imagem mostra.
 */
const NEGATIVE = /\b(?:no|not|never|without|none|nothing|nobody|no[- ]one|neither|nor|avoid(?:s|ing)?|exclud(?:e|es|ing)|cannot|instead of|rather than)\b|n['’]t\b|\bout of (?:the )?(?:frame|shot)\b/i
/** Começo que só faz sentido com a oração que vem depois. */
const DEPENDENT = /^(?:as|while|when|until|before|after|once|on|in|at|with|from|to|toward|under|beside|behind|and|but|or|then|so)\b/i

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Tira as orações que casam com `drop` e mantém o resto da frase. A frase some se só sobrar um começo solto. */
export function dropClauses(text: string, drop: RegExp): string {
  return text.split(/(?<=[.!?])\s+|\n+/).flatMap((sentence) => {
    if (!drop.test(sentence)) return sentence.trim() ? [sentence.trim()] : []
    const clauses = sentence.replace(/[.!?]+$/, '').split(/\s*[,;]\s+|\s+—\s+/)
    const kept = clauses.filter((clause) => clause.trim() && !drop.test(clause))
    if (!kept.length || kept.every((clause) => DEPENDENT.test(clause.trim()))) return []
    return [capital(kept.join(', ').replace(/^(?:and|but|then|so)\s+/i, '').trim()) + '.']
  }).join(' ')
}

export const withoutNegatives = (text: string): string => dropClauses(text, NEGATIVE)
