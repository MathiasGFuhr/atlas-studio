import { describe, expect, it } from 'vitest'
import { clampTimelineToolReason } from './contracts'

describe('justificativa longa do agente não derruba a alteração da timeline', () => {
  it('encurta para 240 caracteres em vez de recusar o patch', () => {
    const raw = {
      requestId: 'req-1',
      editorProjectId: 'ed-1',
      expectedVersion: 3,
      reason: 'MANDATO DO USUÁRIO: '.repeat(40),
      operations: [{ op: 'set_clip_volume', clipId: 'c1', volume: 1 }],
    }
    const clamped = clampTimelineToolReason(raw) as { reason: string }
    expect(clamped.reason.length).toBeLessThanOrEqual(240)
    expect(clamped.reason.endsWith('…')).toBe(true)
    expect(clampTimelineToolReason({ ...raw, reason: 'curta' })).toEqual({ ...raw, reason: 'curta' })
  })
})
