import { describe, expect, it, vi } from 'vitest'
import { bindNeuralTimelineLock } from './neuralTimelineLockAdmission'
import { neuralEditorActionReason, type NeuralEditorAction } from '../../../../shared/neural/editorActions'

function admission() {
  return {
    request: { jsonrpc: '2.0' as const, id: 'neural-5923eccd-89ee-40c6-b731-17b6906cba15', method: 'tools/call',
      params: { name: 'timeline_apply_patch', arguments: {
        projectId: 'project', editorProjectId: 'editor',
        requestId: 'neural-5923eccd-89ee-40c6-b731-17b6906cba15', expectedVersion: 1,
        reason: 'Atlas Neural: bloquear clipe',
        operations: [{ op: 'set_clip_lock', clipId: 'clip', locked: true }] as unknown[],
      } },
    },
    expiresAt: 21000,
    revalidate: vi.fn(async () => {}),
    assertCurrent: vi.fn(() => {}),
  }
}
describe('Neural timeline lock broker binding', () => {
  it('binds exact request independently of caller mutation', () => {
    const initial = admission()
    const request = structuredClone(initial.request)
    const bound = bindNeuralTimelineLock(initial, 1000)
    Object.assign(initial.request.params.arguments.operations[0] as object, { clipId: 'other' })
    expect(bound.matches(request, 1500)).toBe(true)
    expect(bound.matches(initial.request, 1500)).toBe(false)
  })
  it('rejects metadata, changed scope/version, an operation added after approval, owner field, wrong lock value', () => {
    const orig = admission()
    const bound = bindNeuralTimelineLock(orig, 1000)
    for (const mutate of [
      (r: typeof orig.request) => { r.method = 'tools/list' },
      (r: typeof orig.request) => { r.params.name = 'runpod_start' },
      (r: typeof orig.request) => { r.params.arguments.expectedVersion = 2 },
      (r: typeof orig.request) => { r.params.arguments.editorProjectId = 'other-editor' },
      (r: typeof orig.request) => { r.params.arguments.operations.push(r.params.arguments.operations[0]) },
      (r: typeof orig.request) => { Object.assign(r.params.arguments.operations[0] as object, { locked: false }) },
      (r: typeof orig.request) => { Object.assign(r.params.arguments, { ownerUserId: 'other' }) },
      (r: typeof orig.request) => { r.id = 'different' },
    ]) {
      const forged = structuredClone(orig.request)
      mutate(forged)
      expect(bound.matches(forged, 1001)).toBe(false)
    }
  })
  it('honors original deadline and caps grant at 30 seconds', () => {
    const a = admission()
    const bound = bindNeuralTimelineLock(a, 1000)
    expect(bound.matches(a.request, 20999)).toBe(true)
    expect(bound.matches(a.request, 21000)).toBe(false)
    expect(() => bindNeuralTimelineLock(a, 21000)).toThrow()
    expect(bindNeuralTimelineLock({ ...a, expiresAt: 1_000_000 }, 1000).expiresAt).toBe(31000)
  })
  it('fails closed if a callback was mistakenly async instead of a final synchronous check', () => {
    const a = admission()
    const bound = bindNeuralTimelineLock({ ...a, assertCurrent: async () => {} }, 1000)
    expect(() => bound.assertCurrent()).toThrow()
  })
  it('rejects invalid capability at issuer', () => {
    const a = admission()
    Object.assign(a.request.params.arguments.operations[0] as object, { op: 'delete_clip' })
    expect(() => bindNeuralTimelineLock(a, 1000)).toThrow()
  })
})


it('binds each generalized exact parameter and fixed reason; no partial payload or replay to a different action', () => {
  const cases: Array<[NeuralEditorAction, object]> = [
    [{ op: 'set_fades', clipId: 'clip', fadeIn: 0.5, fadeOut: 0.4 }, { fadeOut: 0.3 }],
    [{ op: 'set_clip_visual', clipId: 'clip', scale: 1.5, opacity: 0.6, fit: 'cover' }, { fit: 'contain' }],
    [{ op: 'move_clip', clipId: 'clip', start: 2 }, { start: 3 }],
    [{ op: 'trim_clip', clipId: 'clip', inPoint: 0.2, outPoint: 2.5 }, { outPoint: 2 }],
  ]
  for (const [action, changed] of cases) {
    const initial = admission()
    initial.request.params.arguments.reason = neuralEditorActionReason(action)
    initial.request.params.arguments.operations = [action]
    const bound = bindNeuralTimelineLock(initial, 1000)
    expect(bound.matches(initial.request, 1500)).toBe(true)
    const forged = structuredClone(initial.request)
    forged.params.arguments.operations[0] = { ...action, ...changed }
    expect(bound.matches(forged, 1500)).toBe(false)
    forged.params.arguments.operations[0] = { ...action, extra: true }
    expect(bound.matches(forged, 1500)).toBe(false)
    forged.params.arguments.operations[0] = action
    forged.params.arguments.reason = 'unbound reason'
    expect(bound.matches(forged, 1500)).toBe(false)
  }
})

it('binds a whole package: same operations in the same order, nothing added or removed', () => {
  const a = { op: 'set_fades', clipId: 'clip', fadeIn: 0.5, fadeOut: 0.4 }, b = { op: 'split_clip', clipId: 'clip', atTimeSec: 2 }
  const initial = admission()
  initial.request.params.arguments.reason = 'Atlas Neural: pacote de 2 ajustes'
  initial.request.params.arguments.operations = [a, b]
  const bound = bindNeuralTimelineLock(initial, 1000)
  expect(bound.matches(initial.request, 1500)).toBe(true)
  for (const operations of [[b, a], [a], [a, b, b], [a, { ...b, atTimeSec: 2.5 }], [a, { op: 'delete_clip', clipId: 'clip' }]]) {
    const forged = structuredClone(initial.request)
    forged.params.arguments.operations = operations
    expect(bound.matches(forged, 1500)).toBe(false)
  }
  initial.request.params.arguments.operations = Array(49).fill(a)
  initial.request.params.arguments.reason = 'Atlas Neural: pacote de 49 ajustes'
  expect(() => bindNeuralTimelineLock(initial, 1000)).toThrow()
})
