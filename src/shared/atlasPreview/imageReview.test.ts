import { describe, expect, it } from 'vitest'
import { applyPromptFixes, extraImageLimit } from './imageReview'

describe('correção do prompt', () => {
  it('troca só o trecho apontado e mantém o resto', () => {
    expect(applyPromptFixes('Wide shot. Singer on the left. Warm light.', [{ replace: 'Singer on the left', with: 'Singer at center stage' }]))
      .toBe('Wide shot. Singer at center stage. Warm light.')
  })
  it('trecho inexistente ou repetido: a correção entra no fim', () => {
    expect(applyPromptFixes('A hand. A hand.', [{ replace: 'A hand', with: 'Natural fingers.' }])).toBe('A hand. A hand. Natural fingers.')
    expect(applyPromptFixes('Wide shot.', [{ replace: 'close-up', with: 'Exact face.' }])).toBe('Wide shot. Exact face.')
  })
  it('texto no limite não corta a correção', () => {
    const out = applyPromptFixes('x'.repeat(8000), [{ replace: '', with: 'Exact face.' }])
    expect(out).toHaveLength(8000)
    expect(out.endsWith(' Exact face.')).toBe(true)
  })
  it('caracteres especiais entram como texto comum', () => {
    expect(applyPromptFixes('Use A.', [{ replace: 'A', with: "$& $' B" }])).toBe("Use $& $' B.")
  })
})

it('o total de extras acompanha a duração, com piso e teto', () => {
  expect([extraImageLimit(10), extraImageLimit(240), extraImageLimit(3600)]).toEqual([10, 40, 60])
})
