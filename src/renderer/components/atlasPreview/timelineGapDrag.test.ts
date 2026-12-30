import { describe, expect, it, vi } from 'vitest'
import { PREVIEW_LANES } from '../../../shared/atlasPreview/contracts'
import {
  adjacentPreviewLane,
  attachPreviewGapDrag,
  parsePreviewGapKey,
  previewGapKey,
  previewGapTargetLane,
  reconcileGapLanes,
  resolveGapLane,
  setGapLane,
  type GapLaneId,
  type PreviewLaneBand,
} from './timelineGapDrag'

const bands: PreviewLaneBand[] = PREVIEW_LANES.map((lane, i) => ({
  laneId: lane.id,
  top: 100 + i * 48,
  bottom: 100 + (i + 1) * 48,
}))

describe('Atlas Preview gap lane placement and targeting', () => {
  it('defaults unassigned or corrupted gap lanes to B-roll and toggles cleanly', () => {
    const gap = { start: 16, end: 20 }
    expect(resolveGapLane(gap, {}).id).toBe('broll')
    expect(resolveGapLane(gap, { [previewGapKey(gap)]: 'unknown' as GapLaneId }).id).toBe('broll')

    const onBand = setGapLane({}, gap, 'band')
    expect(resolveGapLane(gap, onBand).id).toBe('band')
    expect(setGapLane(onBand, gap, 'band')).toBe(onBand)

    const backToDefault = setGapLane(onBand, gap, 'broll')
    expect(backToDefault).toEqual({})
    expect(resolveGapLane(gap, backToDefault).id).toBe('broll')
  })

  it('parses valid gap keys and rejects malformed keys', () => {
    expect(parsePreviewGapKey('16.000-20.500')).toEqual({ start: 16, end: 20.5 })
    expect(parsePreviewGapKey('20.000-16.000')).toBeNull()
    expect(parsePreviewGapKey('invalid')).toBeNull()
  })

  it('reconciles gaps across partial fills, splits, widenings, and removals', () => {
    const initial = setGapLane(setGapLane({}, { start: 10, end: 24 }, 'band'), { start: 40, end: 45 }, 'singer')

    // Partial fill of [10, 24] -> remaining [15, 24] keeps 'band'; [40, 45] completely filled is pruned.
    const afterPartial = reconcileGapLanes([{ start: 15, end: 24 }], initial)
    expect(afterPartial).toEqual({ '15.000-24.000': 'band' })

    // Splitting [15, 24] in the middle preserves 'band' on both remaining sub-gaps.
    const afterSplit = reconcileGapLanes([{ start: 15, end: 18 }, { start: 21, end: 24 }], afterPartial)
    expect(afterSplit).toEqual({ '15.000-18.000': 'band', '21.000-24.000': 'band' })

    // Widening an existing gap keeps its chosen lane.
    const afterWiden = reconcileGapLanes([{ start: 14, end: 19 }], { '15.000-18.000': 'audience-flow' })
    expect(afterWiden).toEqual({ '14.000-19.000': 'audience-flow' })

    // Referential stability when nothing changes.
    expect(reconcileGapLanes([{ start: 14, end: 19 }], afterWiden)).toBe(afterWiden)
  })

  it('maps vertical pointer coordinates to lanes and clamps outside the track stack', () => {
    expect(previewGapTargetLane(10, bands, 'broll')).toBe('stage-far')
    expect(previewGapTargetLane(110, bands, 'broll')).toBe('stage-far')
    expect(previewGapTargetLane(160, bands, 'broll')).toBe('broll')
    expect(previewGapTargetLane(210, bands, 'broll')).toBe('audience-lipsync')
    expect(previewGapTargetLane(260, bands, 'broll')).toBe('audience-flow')
    expect(previewGapTargetLane(310, bands, 'broll')).toBe('band')
    expect(previewGapTargetLane(360, bands, 'broll')).toBe('singer')
    expect(previewGapTargetLane(999, bands, 'broll')).toBe('singer')

    // Picks nearest row center when falling in a gap between rows.
    const spaced: PreviewLaneBand[] = [
      { laneId: 'broll', top: 100, bottom: 140 },
      { laneId: 'band', top: 150, bottom: 190 },
    ]
    expect(previewGapTargetLane(143, spaced, 'broll')).toBe('broll')
    expect(previewGapTargetLane(147, spaced, 'broll')).toBe('band')
    expect(previewGapTargetLane(Number.NaN, bands, 'band')).toBe('band')
    expect(previewGapTargetLane(200, [], 'band')).toBe('band')
  })

  it('steps up and down through lanes cleanly for keyboard navigation', () => {
    expect(adjacentPreviewLane('stage-far', -1)).toBeNull()
    expect(adjacentPreviewLane('stage-far', 1)?.id).toBe('broll')
    expect(adjacentPreviewLane('broll', -1)?.id).toBe('stage-far')
    expect(adjacentPreviewLane('broll', 1)?.id).toBe('audience-lipsync')
    expect(adjacentPreviewLane('singer', 1)).toBeNull()
    expect(adjacentPreviewLane('singer', -1)?.id).toBe('band')
  })
})

class FakeView extends EventTarget {}

class FakeLaneEl {
  dataset: Record<string, string>
  private rect: { top: number; bottom: number; height: number }
  constructor(laneId: GapLaneId, top: number, bottom: number) {
    this.dataset = { previewLaneId: laneId }
    this.rect = { top, bottom, height: bottom - top }
  }
  getBoundingClientRect() {
    return this.rect
  }
}

class FakeGapButton {
  dataset: Record<string, string>
  constructor(gapKey: string, laneId: GapLaneId) {
    this.dataset = { previewGapKey: gapKey, previewGapLane: laneId }
  }
  closest(selector: string) {
    return selector.includes('[data-preview-gap-key]') ? this : null
  }
}

class FakeContainer extends EventTarget {
  classes = new Set<string>()
  classList = {
    add: (c: string) => this.classes.add(c),
    remove: (c: string) => this.classes.delete(c),
    contains: (c: string) => this.classes.has(c),
  }
  captured: number | null = null
  ownerDocument: { defaultView: FakeView }
  lanes: FakeLaneEl[]
  constructor(view: FakeView, laneBands: PreviewLaneBand[]) {
    super()
    this.ownerDocument = { defaultView: view }
    this.lanes = laneBands.map((b) => new FakeLaneEl(b.laneId, b.top, b.bottom))
  }
  querySelectorAll(selector: string) {
    return selector === '[data-preview-lane-id]' ? this.lanes : []
  }
  setPointerCapture(id: number) {
    this.captured = id
  }
  hasPointerCapture(id: number) {
    return this.captured === id
  }
  releasePointerCapture() {
    this.captured = null
  }
}

function createDragFixture(disabled = false) {
  const view = new FakeView()
  const container = new FakeContainer(view, bands)
  let gaps = [{ start: 16, end: 20 }]
  let isDisabled = disabled
  const onStart = vi.fn()
  const onPreview = vi.fn()
  const onCommit = vi.fn()
  const dispose = attachPreviewGapDrag(container as unknown as HTMLElement, {
    getGaps: () => gaps,
    isDisabled: () => isDisabled,
    onStart,
    onPreview,
    onCommit,
  })
  const emit = (target: EventTarget, type: string, props: Record<string, unknown> = {}) => {
    const event = new Event(type, { cancelable: true })
    for (const [k, v] of Object.entries(props)) Object.defineProperty(event, k, { value: v })
    target.dispatchEvent(event)
    return event
  }
  const gapTarget = (laneId: GapLaneId = 'broll') => new FakeGapButton(previewGapKey(gaps[0]!), laneId)
  const pointer = (target: EventTarget, type: string, y: number, extra: Record<string, unknown> = {}) =>
    emit(target, type, { pointerType: 'mouse', pointerId: 1, button: 0, buttons: 1, clientX: 220, clientY: y, ...extra })

  return {
    view,
    container,
    onStart,
    onPreview,
    onCommit,
    dispose,
    emit,
    gapTarget,
    pointer,
    setDisabled: (v: boolean) => { isDisabled = v },
    setGaps: (next: Array<{ start: number; end: number }>) => { gaps = next },
  }
}

describe('Atlas Preview gap drag pointer lifecycle', () => {
  it('drags a gap vertically across lanes, commits the target lane, and suppresses only the post-drag click', () => {
    const f = createDragFixture()
    const clickSpy = vi.fn()
    f.container.addEventListener('click', clickSpy)

    f.pointer(f.container, 'pointerdown', 165, { target: f.gapTarget('broll') })
    f.pointer(f.view, 'pointermove', 315)
    expect(f.onStart).toHaveBeenCalledTimes(1)
    expect(f.container.classes.has('ap-timeline-gap-dragging')).toBe(true)
    expect(f.container.captured).toBe(1)
    expect(f.onPreview).toHaveBeenLastCalledWith({ gapKey: '16.000-20.000', laneId: 'band', originLaneId: 'broll' })

    // Continue dragging down to LipSync (singer) before dropping.
    f.pointer(f.view, 'pointerup', 365)
    expect(f.container.classes.has('ap-timeline-gap-dragging')).toBe(false)
    expect(f.container.captured).toBeNull()
    expect(f.onPreview).toHaveBeenLastCalledWith(null)
    expect(f.onCommit).toHaveBeenCalledWith({ start: 16, end: 20 }, expect.objectContaining({ id: 'singer' }), true)

    // The synthetic click right after drag is swallowed; a normal click afterwards passes through.
    expect(f.emit(f.container, 'click', { detail: 1 }).defaultPrevented).toBe(true)
    expect(clickSpy).not.toHaveBeenCalled()
    f.pointer(f.container, 'pointerdown', 365, { target: f.gapTarget('singer') })
    f.pointer(f.view, 'pointerup', 366)
    expect(f.emit(f.container, 'click', { detail: 1 }).defaultPrevented).toBe(false)
    expect(clickSpy).toHaveBeenCalledTimes(1)
    expect(f.onCommit).toHaveBeenCalledTimes(1)
    f.dispose()
  })

  it('reports changed=false when dropped back on its original lane', () => {
    const f = createDragFixture()
    f.pointer(f.container, 'pointerdown', 165, { target: f.gapTarget('broll') })
    f.pointer(f.view, 'pointermove', 315)
    f.pointer(f.view, 'pointerup', 170)
    expect(f.onCommit).toHaveBeenCalledWith({ start: 16, end: 20 }, expect.objectContaining({ id: 'broll' }), false)
    f.dispose()
  })

  it('cancels cleanly on Escape, Alt+drag, disabled state, or disappearing gap', () => {
    const f = createDragFixture()
    f.pointer(f.container, 'pointerdown', 165, { target: f.gapTarget('broll') })
    f.pointer(f.view, 'pointermove', 315)
    const esc = f.emit(f.view, 'keydown', { key: 'Escape' })
    expect(esc.defaultPrevented).toBe(true)
    expect(f.onPreview).toHaveBeenLastCalledWith(null)
    expect(f.container.classes.has('ap-timeline-gap-dragging')).toBe(false)
    f.pointer(f.view, 'pointerup', 315)
    expect(f.onCommit).not.toHaveBeenCalled()

    // Alt+drag is reserved for timeline navigation.
    f.pointer(f.container, 'pointerdown', 165, { altKey: true, target: f.gapTarget('broll') })
    f.pointer(f.view, 'pointermove', 315)
    expect(f.onStart).toHaveBeenCalledTimes(1)

    // Disabled blocks starting drag.
    f.setDisabled(true)
    f.pointer(f.container, 'pointerdown', 165, { target: f.gapTarget('broll') })
    f.pointer(f.view, 'pointermove', 315)
    expect(f.onStart).toHaveBeenCalledTimes(1)

    // Gap disappearing mid-drag cancels gracefully.
    f.setDisabled(false)
    f.pointer(f.container, 'pointerdown', 165, { target: f.gapTarget('broll') })
    f.pointer(f.view, 'pointermove', 315)
    f.setGaps([])
    f.pointer(f.view, 'pointermove', 360)
    expect(f.container.classes.has('ap-timeline-gap-dragging')).toBe(false)
    f.pointer(f.view, 'pointerup', 360)
    expect(f.onCommit).not.toHaveBeenCalled()
    f.dispose()
  })
})
