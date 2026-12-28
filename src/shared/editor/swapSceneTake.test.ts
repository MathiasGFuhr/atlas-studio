import { describe, expect, it } from 'vitest'
import { swapSceneTake } from './swapSceneTake'
import type { EditorClip, EditorTimeline } from './types'

const clip = (id: string, assetId: string, start: number, extra: Partial<EditorClip> = {}): EditorClip =>
  ({ id, assetId, trackId: 'v', start, inPoint: 0, outPoint: 5, effects: [], ...extra }) as EditorClip
const timeline = (clips: EditorClip[], locked = false): EditorTimeline =>
  ({ aspect: '16:9', fps: 30, watermarks: [], clips, tracks: [{ id: 'v', kind: 'video', name: 'Cantor', muted: true, locked, hidden: false }] }) as unknown as EditorTimeline
const view = (result: { timeline: EditorTimeline }) => result.timeline.clips.map((c) => [c.id, c.assetId, c.start])

describe('trocar o take de uma cena na timeline', () => {
  it('troca o material mantendo posição, cortes e efeitos', () => {
    const result = swapSceneTake(timeline([clip('a', 'take1', 10, { fadeIn: 0.5 }), clip('b', 'take1', 12, { inPoint: 2 }), clip('x', 'outro', 20)]), { takeAssetIds: ['take1', 'take2'], assetId: 'take2' })
    expect(view(result)).toEqual([['a', 'take2', 10], ['b', 'take2', 12], ['x', 'outro', 20]])
    expect(result.timeline.clips[0]!.fadeIn).toBe(0.5)
    expect(result.swapped).toBe(2)
  })

  it('remove takes empilhados no mesmo instante, ficando com o escolhido', () => {
    const result = swapSceneTake(timeline([clip('a', 'take1', 10), clip('b', 'take2', 10), clip('c', 'take3', 10)]), { takeAssetIds: ['take1', 'take2', 'take3'], assetId: 'take2' })
    expect(view(result)).toEqual([['b', 'take2', 10]])
  })

  it('não mexe em faixa travada nem em clipe que a pessoa travou', () => {
    const locked = swapSceneTake(timeline([clip('a', 'take1', 10)], true), { takeAssetIds: ['take1', 'take2'], assetId: 'take2' })
    expect(view(locked)).toEqual([['a', 'take1', 10]])
    expect(locked.blocked).toBe(1)
  })
})
