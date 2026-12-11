import { describe, expect, it } from 'vitest'
import { isManualFlowSceneToGenerate } from '@shared/aiStudio/manualFlowKit'
import { resolveManualFlowStartStep } from './manualFlowStep'

describe('aba única do Flow manual: passo inicial', () => {
  it('abre nas referências enquanto faltam aprovações e nas cenas depois do storyboard', () => {
    expect(resolveManualFlowStartStep({ approvedRefs: 1, totalRefs: 4, totalScenes: 0 })).toBe('references')
    expect(resolveManualFlowStartStep({ approvedRefs: 4, totalRefs: 4, totalScenes: 0 })).toBe('scenes')
    expect(resolveManualFlowStartStep({ approvedRefs: 0, totalRefs: 0, totalScenes: 0 })).toBe('scenes')
    expect(resolveManualFlowStartStep({ approvedRefs: 2, totalRefs: 4, totalScenes: 11 })).toBe('scenes')
  })

  it('tira do Criar no Flow a cena que já tem imagem (e vídeo, no B-roll)', () => {
    expect(isManualFlowSceneToGenerate({ status: 'needs_image' })).toBe(true)
    expect(isManualFlowSceneToGenerate({ status: 'needs_video' })).toBe(true)
    expect(isManualFlowSceneToGenerate({ status: 'ready_for_comfy' })).toBe(false)
    expect(isManualFlowSceneToGenerate({ status: 'done' })).toBe(false)
  })
})
