import { describe, expect, it } from 'vitest'
import { LAYOUT_ZOOM_STEPS, layoutZoomFactor } from './layoutScale'

describe('layoutZoomFactor', () => {
  it('não amplia telas comuns nem 4K com escala alta do Windows', () => {
    expect(layoutZoomFactor(1366)).toBe(1)
    expect(layoutZoomFactor(1920)).toBe(1)
    expect(layoutZoomFactor(2304)).toBe(1) // 3840 a 166 %
  })

  it('amplia 2560 e 3840 com 100 % de escala', () => {
    expect(layoutZoomFactor(2560)).toBe(1.25)
    expect(layoutZoomFactor(3072)).toBe(1.5) // 3840 a 125 %
    expect(layoutZoomFactor(3840)).toBe(1.75)
  })

  it('a largura efetiva nunca fica abaixo de 1920 px CSS', () => {
    for (const step of LAYOUT_ZOOM_STEPS) {
      expect(step.minWidth / step.factor).toBeGreaterThanOrEqual(1920)
    }
  })

  it('valores inválidos voltam para 1×', () => {
    expect(layoutZoomFactor(0)).toBe(1)
    expect(layoutZoomFactor(Number.NaN)).toBe(1)
  })
})
