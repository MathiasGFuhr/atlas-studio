import { test } from 'vitest'
import assert from 'node:assert/strict'
import { actionCanApplyToTimeline, parseNeuralEditorAction, neuralEditorActionReason, type NeuralEditorAction } from './editorActions'
const id = 'clip'
const lock = { op: 'set_clip_lock', clipId: id, locked: true } as const
const fades = { op: 'set_fades', clipId: id, fadeIn: 0.75, fadeOut: 0.5 } as const
const visual = { op: 'set_clip_visual', clipId: id, scale: 1.25, opacity: 0.8, fit: 'contain' } as const
const move = { op: 'move_clip', clipId: id, start: 5 } as const
const trim = { op: 'trim_clip', clipId: id, inPoint: 1, outPoint: 2.5 } as const
const actions = [lock, fades, visual, move, trim] as const
function timeline(extra: Record<string, unknown> = {}, trackExtra: Record<string, unknown> = {}) {
  return {
    clips: [{ id, trackId: 'video', role: 'media', start: 1, inPoint: 0, outPoint: 3,
      sourceDuration: 5, fadeIn: 0, fadeOut: 0, scale: 1, opacity: 1, fit: 'cover', ...extra }],
    tracks: [{ id: 'video', kind: 'video', locked: false, ...trackExtra }],
  }
}
test('allowlist is exact, normalizes canonical order and preserves original lock reason', () => {
  for (const action of actions) {
    const reordered = Object.fromEntries(Object.entries(action).reverse())
    assert.equal(JSON.stringify(parseNeuralEditorAction(reordered)), JSON.stringify(action))
    assert.equal(parseNeuralEditorAction({ ...action, unbound: true }), null)
  }
  assert.equal(neuralEditorActionReason(lock), 'Atlas Neural: bloquear clipe')
  for (const value of [null, [], {}, { ...lock, locked: false }, { ...lock, op: 'delete_clip' },
    { ...fades, fadeIn: NaN }, { ...fades, fadeOut: 4.001 }, { ...fades, fadeOut: '1' },
    { ...fades, fadeIn: 0.0001 }, { ...fades, fadeIn: -0.1 }, { ...fades, fadeOut: undefined },
    { ...visual, scale: 0.09 }, { ...visual, opacity: 1.01 }, { ...visual, fit: 'stretch' },
    { ...move, start: -1 }, { ...move, trackId: 'other' }, { ...move, start: 86401 },
    { ...trim, outPoint: 1.05 }, { ...trim, start: 2 }, { ...trim, inPoint: 3 },
  ]) assert.equal(parseNeuralEditorAction(value), null)
})
test('only an unlocked ordinary video clip on a unique unlocked track is eligible', () => {
  for (const action of actions) {
    assert.equal(actionCanApplyToTimeline(action, timeline()), true)
    for (const malformed of [
      timeline({ locked: true }), timeline({}, { locked: true }), timeline({}, { kind: 'audio' }),
      timeline({ role: 'text' }), timeline({ trackId: 'unknown' }), { clips: [], tracks: [] },
      { ...timeline(), clips: [...timeline().clips, ...timeline().clips] },
      { ...timeline(), tracks: [...timeline().tracks, ...timeline().tracks] },
    ]) assert.equal(actionCanApplyToTimeline(action, malformed), false)
  }
})
test('rejects no-ops, invalid durations, fades and protected structural edits', () => {
  assert.equal(actionCanApplyToTimeline(fades, timeline({ fadeIn: fades.fadeIn, fadeOut: fades.fadeOut })), false)
  assert.equal(actionCanApplyToTimeline(fades, timeline({ outPoint: 1 })), false)
  assert.equal(actionCanApplyToTimeline(visual, timeline({ scale: visual.scale, opacity: visual.opacity, fit: visual.fit })), false)
  assert.equal(actionCanApplyToTimeline(move, timeline({ start: move.start })), false)
  assert.equal(actionCanApplyToTimeline(trim, timeline({ inPoint: trim.inPoint, outPoint: trim.outPoint })), false)
  assert.equal(actionCanApplyToTimeline(trim, timeline({ sourceDuration: 2 })), false)
  assert.equal(actionCanApplyToTimeline(trim, timeline({ fadeIn: 1, fadeOut: 1 })), false)
  for (const action of [move, trim]) {
    for (const extra of [{ aiSlot: { sceneKind: 'vocal' } }, { aiSlot: {} }, { transitionOut: {} }]) {
      assert.equal(actionCanApplyToTimeline(action, timeline(extra)), false)
    }
    const colliding = timeline()
    colliding.clips.push({ ...colliding.clips[0], id: 'other', start: action.op === 'move_clip' ? 6 : 2 })
    assert.equal(actionCanApplyToTimeline(action as NeuralEditorAction, colliding), false)
  }
})
