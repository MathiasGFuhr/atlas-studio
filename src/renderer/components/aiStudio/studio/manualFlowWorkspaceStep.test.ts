import { describe, expect, it } from 'vitest'
import { resolveManualFlowStartStep } from './manualFlowStep'

describe('aba única do Flow manual: passo inicial', () => {
  it('abre nas referências enquanto faltam aprovações e nas cenas depois do storyboard', () => {
    expect(resolveManualFlowStartStep({ approvedRefs: 1, totalRefs: 4, totalScenes: 0 })).toBe('references')
    expect(resolveManualFlowStartStep({ approvedRefs: 4, totalRefs: 4, totalScenes: 0 })).toBe('scenes')
    expect(resolveManualFlowStartStep({ approvedRefs: 0, totalRefs: 0, totalScenes: 0 })).toBe('scenes')
    expect(resolveManualFlowStartStep({ approvedRefs: 2, totalRefs: 4, totalScenes: 11 })).toBe('scenes')
  })
})
