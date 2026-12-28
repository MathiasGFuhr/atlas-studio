import { describe, expect, it } from 'vitest'
import { directorRulesPrompt } from './directorRules'

const RULES = ['proibido criar cantor fora do palco', 'proibido criar o cantor fora do palco', 'nunca usar luz verde', 'cantor sempre sem óculos']

describe('regras salvas no pedido da imagem', () => {
  it('leva cada regra uma vez, com as palavras da pessoa', () => {
    const text = directorRulesPrompt(RULES, { track: 'singer' })
    expect(text.match(/fora do palco/g)).toHaveLength(1)
    expect(text).toContain('nunca usar luz verde')
  })
  it('no B-roll não cita quem não aparece nele; de longe, com o palco inteiro, cita', () => {
    const text = directorRulesPrompt(RULES, { track: 'broll' })
    expect(text).toContain('nunca usar luz verde')
    expect(text).not.toMatch(/cantor|palco/)
    expect(directorRulesPrompt(RULES, { track: 'broll', wholeStage: true })).toContain('fora do palco')
  })
  it('no clipe com história não fala de palco, mas mantém as regras do cantor', () => {
    const text = directorRulesPrompt(RULES, { track: 'singer', story: true })
    expect(text).not.toContain('palco')
    expect(text).toContain('sem óculos')
  })
  it('sem regra, o pedido não muda', () => expect(directorRulesPrompt([], { track: 'band' })).toBe(''))
})
