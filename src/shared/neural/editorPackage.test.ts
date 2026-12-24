import { describe, expect, it } from 'vitest'
import type { EditorTimeline } from '../editor/types'
import type { NeuralEditorAction } from './editorActions'
import { buildNeuralEditorPackagePreview, expandBeatCuts, simulateNeuralEditorOperations } from './editorPackage'

const clip = {
  id: 'a', assetId: 'video', trackId: 'v', role: 'media', start: 10, inPoint: 2, outPoint: 6, sourceDuration: 8,
  fadeIn: 0, fadeOut: 0, scale: 1.1, opacity: 1, fit: 'cover', volume: 0, muted: true, effects: [],
  aiSlot: { sceneKind: 'vocal', mediaOrigin: 'lipsync_vocal', plannedStartSec: 10, syncOffsetSec: 2 },
}
const timeline = {
  tracks: [{ id: 'v', kind: 'video' }], watermarks: [],
  clips: [clip, { ...clip, id: 'b', start: 14 }],
} as unknown as EditorTimeline
const cuts = expandBeatCuts('a', [11, 12, 13], { scale: 1.1, opacity: 1, fit: 'cover' }, 1.2)

describe('pacote de edições do Neural', () => {
  it('corta nas batidas, alterna o zoom e mantém o LipSync e o clipe vizinho no lugar', () => {
    const before = structuredClone(timeline)
    const result = simulateNeuralEditorOperations(cuts, timeline)!
    const pieces = result.timeline.clips.filter(c => result.rootOf.get(c.id) === 'a').sort((x, y) => x.start - y.start)
    expect(pieces.map(c => [c.start, c.inPoint, c.outPoint, c.scale])).toEqual([[10, 2, 3, 1.1], [11, 3, 4, 1.32], [12, 4, 5, 1.1], [13, 5, 6, 1.32]])
    expect(new Set(pieces.map(c => c.start - c.inPoint))).toEqual(new Set([8]))
    expect(result.timeline.clips.find(c => c.id === 'b')).toEqual(timeline.clips[1])
    expect(timeline).toEqual(before)
  })
  it('também acerta com número par de trechos cortados', () => {
    const two = expandBeatCuts('a', [11, 12], { scale: 1.1, opacity: 1, fit: 'cover' }, 1.2)
    expect(simulateNeuralEditorOperations(two, timeline)!.timeline.clips.slice(0, 3).map(c => c.scale)).toEqual([1.1, 1.32, 1.1])
  })
  it('é tudo ou nada: uma operação que não cabe derruba o pacote', () => {
    const fade: NeuralEditorAction = { op: 'set_fades', clipId: 'b', fadeIn: 0.5, fadeOut: 0 }
    expect(simulateNeuralEditorOperations([fade], timeline)).not.toBeNull()
    for (const bad of [
      { op: 'split_clip', clipId: 'b', atTimeSec: 14.1 }, { op: 'move_clip', clipId: 'b', start: 30 },
      { op: 'set_fades', clipId: 'b', fadeIn: 0.5, fadeOut: 0 }, { op: 'delete_clip', clipId: 'b' },
    ]) expect(simulateNeuralEditorOperations([fade, bad as NeuralEditorAction], timeline)).toBeNull()
    expect(simulateNeuralEditorOperations([{ op: 'set_clip_lock', clipId: 'b', locked: true }, fade], timeline)).toBeNull()
  })
  it('mostra o antes e o depois a partir do resultado', () => {
    const grade: NeuralEditorAction = { op: 'set_color_grade', clipId: 'a', colorGrade: { contrast: 1.1, saturation: 1.2 } }
    const preview = buildNeuralEditorPackagePreview([grade, ...cuts], timeline, [{ start: 0, end: 13, label: 'Refrão' }])!
    expect(preview.cuts).toBe(3)
    expect(preview.clips).toHaveLength(1)
    expect(preview.clips[0]).toMatchObject({ label: 'Clipe 1', section: 'Refrão', startSec: 10, endSec: 14, before: { filter: '' }, changes: [
      { label: 'Cortes', before: 'um plano só', after: '4 trechos, cortes em 0:11,0, 0:12,0, 0:13,0' },
      { label: 'Zoom', before: '1,1×', after: '1,1× e 1,32×' },
      { label: 'Contraste', before: '100%', after: '110%' },
      { label: 'Saturação', before: '100%', after: '120%' },
    ] })
    expect(preview.clips[0]!.after).toHaveLength(4)
    expect(preview.clips[0]!.after[0]!.filter).toBe('contrast(1.100) saturate(1.200)')
  })
})
