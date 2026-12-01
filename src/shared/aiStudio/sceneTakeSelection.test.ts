import { describe, expect, it } from 'vitest'
import type { AiStudioSceneAssetRecord } from './types'
import { sceneAssetLipSyncStatus, selectSceneTake } from './sceneTakeSelection'

const take = (version: number, status: AiStudioSceneAssetRecord['approvalStatus'], lockedByHuman = false) => ({
  id: 'v' + version, version, approvalStatus: status, lockedByHuman, durationSec: 5,
}) as AiStudioSceneAssetRecord

describe('seleção editorial de takes', () => {
  it('prioriza o aprovado e nunca substitui por rejeitado destravado', () => {
    const approved = take(1, 'approved')
    const rejected = take(2, 'rejected')
    const pending = take(3, 'pending')
    expect(selectSceneTake([pending, approved, rejected])).toBe(approved)
    expect(selectSceneTake([rejected])).toBeNull()
    expect(selectSceneTake([pending, rejected])).toBe(pending)
    expect(selectSceneTake([pending, rejected], { final: true })).toBeNull()
  })
  it('preserva versão escolhida explicitamente e separa status da seleção', () => {
    const approved = take(2, 'approved')
    const locked = take(1, 'rejected', true)
    expect(selectSceneTake([approved, locked])).toBe(locked)
    expect(selectSceneTake([approved, locked], { final: true })).toBeNull()
    expect(selectSceneTake([approved], { requiredEndSec: 5.06 })).toBeNull()
  })
  it('uma observação labial parcial continua parcial e não altera a aprovação técnica/artística', () => {
    const approved = { ...take(1, 'approved'), qcReport: { lipSyncQc: { status: 'approved', findings: [{ code: 'LOCAL_SYNC_LOSS' }] } } }
    expect(selectSceneTake([approved], { final: true })).toBe(approved)
    expect(sceneAssetLipSyncStatus(approved)).toBe('partial_sync')
  })
})
