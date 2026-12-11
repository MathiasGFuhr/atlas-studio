import { describe, expect, it } from 'vitest'
import { isManualFlowSceneToGenerate, resolveManualFlowSceneStatusFromAssets } from '@shared/aiStudio/manualFlowKit'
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

  it('aba, card e kit usam a mesma regra de status a partir dos assets', () => {
    const asset = (assetRole: string, approvalStatus = 'approved') => ({ assetRole, approvalStatus })
    // B-roll com vídeo feito direto no Flow, sem imagem: já está pronto (era contado como pendente na aba).
    expect(resolveManualFlowSceneStatusFromAssets(true, [asset('broll_video')])).toBe('done')
    expect(resolveManualFlowSceneStatusFromAssets(true, [asset('frame_image')])).toBe('needs_video')
    expect(resolveManualFlowSceneStatusFromAssets(true, [])).toBe('needs_image')
    // Imagem importada ainda não aprovada já sai do Flow; reprovada não conta.
    expect(resolveManualFlowSceneStatusFromAssets(false, [asset('frame_image', 'pending')])).toBe('ready_for_comfy')
    expect(resolveManualFlowSceneStatusFromAssets(false, [asset('frame_image', 'rejected')])).toBe('needs_image')
    expect(resolveManualFlowSceneStatusFromAssets(false, [asset('lipsync_video')])).toBe('done')
  })
})
