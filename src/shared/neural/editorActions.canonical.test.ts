import { test } from 'vitest'
import assert from 'node:assert/strict'
import { applyTimelinePatchOperations } from '../aiStudio/timelinePatchOps'
import type { EditorTimeline } from '../editor/types'
import { actionCanApplyToTimeline, type NeuralEditorAction } from './editorActions'

test('real canonical timeline patch sets exactly the reviewed fields on one existing clip', () => {
  const clip = { id: 'clip', assetId: 'video', trackId: 'track', role: 'media', start: 1,
    inPoint: 0, outPoint: 4, sourceDuration: 8, fadeIn: 0, fadeOut: 0, scale: 1, opacity: 1, fit: 'cover',
    volume: 0, muted: true, effects: [], locked: false }
  const sibling = { ...clip, id: 'sibling', start: 20 }
  const timeline = { tracks: [{ id: 'track', kind: 'video', locked: false }], clips: [clip, sibling], watermarks: [] } as unknown as EditorTimeline
  const cases: Array<[NeuralEditorAction, object]> = [
    [{ op: 'set_clip_lock', clipId: 'clip', locked: true }, { locked: true }],
    [{ op: 'set_fades', clipId: 'clip', fadeIn: 0.125, fadeOut: 0.75 }, { fadeIn: 0.125, fadeOut: 0.75 }],
    [{ op: 'set_clip_visual', clipId: 'clip', scale: 1.25, opacity: 0.83, fit: 'contain' }, { scale: 1.25, opacity: 0.83, fit: 'contain' }],
    [{ op: 'move_clip', clipId: 'clip', start: 6.125 }, { start: 6.125 }],
    [{ op: 'trim_clip', clipId: 'clip', inPoint: 0.25, outPoint: 3.875 }, { inPoint: 0.25, outPoint: 3.875 }],
  ]
  for (const [action, expected] of cases) {
    assert.equal(actionCanApplyToTimeline(action, timeline), true)
    const patched = applyTimelinePatchOperations({ timeline, assetsById: new Map(), operations: [action] })
    assert.deepEqual(patched.touchedClipIds, ['clip'])
    assert.deepEqual(patched.timeline, { ...timeline, clips: [{ ...clip, ...expected }, sibling] })
    assert.notDeepEqual(patched.timeline.clips[0], clip)
  }
  // Canonical protected/locked checks independently reject unsafe requests.
  const locked = { ...timeline, clips: [{ ...timeline.clips[0], locked: true }, timeline.clips[1]] }
  assert.equal(actionCanApplyToTimeline(cases[1][0], locked), false)
  assert.throws(() => applyTimelinePatchOperations({ timeline: locked, assetsById: new Map(), operations: [cases[1][0]] }), /LOCKED_CLIP_UNMODIFIABLE/)
  assert.throws(() => applyTimelinePatchOperations({ timeline: locked, assetsById: new Map(),
    operations: [{ op: 'set_clip_lock', clipId: 'clip', locked: false }] }), /LOCKED_CLIP_UNMODIFIABLE/)
})
