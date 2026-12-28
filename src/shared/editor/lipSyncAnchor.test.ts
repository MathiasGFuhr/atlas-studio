import { describe, expect, it } from 'vitest'
import { lipSyncDriftSec } from './lipSyncAnchor'
import { normalizeTimeline, splitClip } from './timelineOps'
import { applyMusicSyncPlacement } from './syncToMusic'
import { applyTimelinePatchOperations } from '../aiStudio/timelinePatchOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorClip, type EditorTimeline } from './types'

const take = (patch: Partial<EditorClip> = {}): EditorClip => ({
  id: 'take', assetId: 'v', trackId: 'singer', start: 20, inPoint: 0, outPoint: 6, sourceDuration: 6, volume: 0, muted: true,
  fit: 'cover', scale: 1, opacity: 1, fadeIn: 0, fadeOut: 0, effects: [], animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
  role: 'media', effectId: null, text: null, syncAnchorSec: 20, ...patch,
})
const timelineWith = (clip: EditorClip): EditorTimeline => ({
  aspect: '16:9', fps: 30, watermarks: [], clips: [clip],
  tracks: [{ id: 'singer', kind: 'video', name: 'Cantor', muted: true, locked: false, hidden: false }],
})

describe('âncora do canto na música', () => {
  it('mede quanto o take saiu do lugar em que a boca bate com o áudio', () => {
    expect(lipSyncDriftSec(take())).toBe(0)
    expect(lipSyncDriftSec(take({ start: 22 }))).toBeCloseTo(2, 3)
    expect(lipSyncDriftSec(take({ start: 22, inPoint: 2 }))).toBe(0)
    expect(lipSyncDriftSec(take({ start: 22, syncAnchorSec: undefined }))).toBe(0)
  })

  it('sobrevive a salvar e abrir o projeto e a dividir o clipe', () => {
    const saved = normalizeTimeline(JSON.parse(JSON.stringify(timelineWith(take()))))
    expect(saved.clips[0]!.syncAnchorSec).toBe(20)
    const split = splitClip(saved, 'take', 23)
    expect(split.timeline.clips.map(lipSyncDriftSec)).toEqual([0, 0])
  })

  it('o chat de IA não desloca um take ancorado', () => {
    expect(() => applyTimelinePatchOperations({ timeline: timelineWith(take()), assetsById: new Map(), operations: [{ op: 'move_clip', clipId: 'take', start: 25 }] }))
      .toThrow(/LIPSYNC_SYNC_DRIFT_BLOCKED/)
  })

  it('sincronizar de novo com a música passa a valer como âncora', () => {
    const moved = applyMusicSyncPlacement(timelineWith(take()), 'take', { start: 40, inPoint: 1, outPoint: 6 })
    expect(moved.clips[0]!.syncAnchorSec).toBe(39)
    expect(lipSyncDriftSec(moved.clips[0]!)).toBe(0)
  })
})
