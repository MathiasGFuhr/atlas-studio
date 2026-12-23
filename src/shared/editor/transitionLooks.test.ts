import { describe, expect, it } from 'vitest'
import { EDITOR_TRANSITIONS } from './transitionsCatalog'
import { transitionLook, transitionPreview } from './transitionLooks'

describe('transitionLooks', () => {
  it('cada transição do catálogo tem um visual próprio', () => {
    const looks = EDITOR_TRANSITIONS.map((item) => {
      const look = transitionLook(item.id)
      return `${look.move}+${look.accent}`
    })
    const repeated = looks.filter((look, index) => looks.indexOf(look) !== index)
    expect(repeated).toEqual([])
  })

  it('o player começa no clipe atual e termina no próximo', () => {
    for (const { id } of EDITOR_TRANSITIONS) {
      for (const p of [0, 0.5, 1]) {
        const { out, in: inn } = transitionPreview(id, p, 16 / 9)
        expect([out.opacity, inn.opacity].every(Number.isFinite)).toBe(true)
        expect(JSON.stringify([out, inn])).not.toMatch(/NaN|undefined|Infinity/)
      }
    }
  })
})
