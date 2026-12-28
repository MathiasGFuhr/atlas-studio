import type { SceneDraft } from './contracts'

const MAX_RULES = 8
const plain = (text: string): string => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
/** "Proibido criar cantor…" e "proibido criar o cantor…" são a mesma regra. */
const sameRule = (text: string): string => plain(text).replace(/\b(o|a|os|as|um|uma)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()
const STAGE = /\b(palco|plateia|publico|multidao|arquibancada)/
const PEOPLE = /\b(cantor|vocalista|banda|musico|baterista|guitarrista|baixista|tecladista|violonista|bateria|guitarra|baixo|teclado|violao|microfone)/

/**
 * As regras que a pessoa salvou vão palavra por palavra no pedido de cada imagem. Antes só a IA que escreve as cenas
 * as lia, e o gerador nunca via a regra. Ficam de fora as que falam de quem não está na cena: citar alguém no pedido
 * faz o gerador desenhá-lo, e no clipe com história não há palco.
 */
export function directorRulesPrompt(rules: readonly string[], shot: { track: SceneDraft['track']; story?: boolean; wholeStage?: boolean }): string {
  const seen = new Set<string>()
  const used = rules.map((rule) => rule.replace(/\s+/g, ' ').trim()).filter((rule) => {
    const key = sameRule(rule), text = plain(rule)
    if (!key || seen.has(key)) return false
    if (shot.story && STAGE.test(text)) return false
    if (shot.track === 'broll' && !shot.wholeStage && !shot.story && (STAGE.test(text) || PEOPLE.test(text))) return false
    seen.add(key)
    return true
  }).slice(0, MAX_RULES)
  if (!used.length) return ''
  return `\nDIRECTOR'S FIXED RULES, written by the client in Portuguese. They override everything above. Check the finished image against each one. They only correct what this shot already shows and never add a person or object to it:\n${used.map((rule, i) => `${i + 1}. ${rule}`).join('\n')}`
}
