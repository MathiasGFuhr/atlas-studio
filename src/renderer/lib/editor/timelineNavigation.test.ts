import { describe, it, expect } from 'vitest'
import { fitTimelineZoom, timelineDragDelta, edgeScrollSpeed, trimHandleWidth, rulerLabel, resolveTimelineWheelScroll, TIMELINE_HEADER_WIDTH, TIMELINE_TAIL } from './timelineNavigation'

describe('timeline navigation', () => {
  const viewport = { clientWidth: 1000, clientHeight: 180, scrollHeight: 650 }
  const wheel = { deltaX: 0, deltaY: 120, deltaMode: 0, shiftKey: false }

  it('scrolls vertically over the tracks using a normal mouse wheel', () => {
    expect(resolveTimelineWheelScroll(wheel, viewport)).toEqual({ left: 0, top: 120 })
    expect(resolveTimelineWheelScroll({ ...wheel, deltaY: -120 }, viewport)).toEqual({ left: 0, top: -120 })
  })
  it('scrolls horizontally with Shift or a horizontal trackpad gesture', () => {
    expect(resolveTimelineWheelScroll({ ...wheel, shiftKey: true }, viewport)).toEqual({ left: 120, top: 0 })
    expect(resolveTimelineWheelScroll({ ...wheel, deltaX: -180, deltaY: 12 }, viewport)).toEqual({ left: -180, top: 0 })
  })
  it('scrolls in time with the wheel when all tracks fit vertically', () => {
    expect(resolveTimelineWheelScroll(wheel, { ...viewport, scrollHeight: 180 })).toEqual({ left: 120, top: 0 })
  })
  it('normalizes line and page wheel events using the chosen axis', () => {
    expect(resolveTimelineWheelScroll({ ...wheel, deltaY: 3, deltaMode: 1 }, viewport)).toEqual({ left: 0, top: 54 })
    expect(resolveTimelineWheelScroll({ ...wheel, deltaY: -1, deltaMode: 2 }, viewport)).toEqual({ left: 0, top: -180 })
    expect(resolveTimelineWheelScroll({ ...wheel, deltaY: 1, deltaMode: 2, shiftKey: true }, viewport)).toEqual({ left: 1000, top: 0 })
  })
  it('fits a long song including the trailing space', () => {
    expect((284 + TIMELINE_TAIL) * fitTimelineZoom(900, 284)).toBeLessThanOrEqual(900 - TIMELINE_HEADER_WIDTH)
  })
  it('allows zoom below two for long projects', () => {
    expect(fitTimelineZoom(750, 600)).toBeLessThan(2)
  })
  it('accounts for horizontal scroll during drag', () => {
    expect(timelineDragDelta(300, 280, 150, 110, 20)).toBe(3)
  })
  it('scrolls progressively in both edge zones but not in the center', () => {
    expect(edgeScrollSpeed(100, 100, 700)).toBe(-24)
    expect(edgeScrollSpeed(700, 100, 700)).toBe(24)
    expect(edgeScrollSpeed(124, 100, 700)).toBe(-6)
    expect(edgeScrollSpeed(400, 100, 700)).toBe(0)
  })
  it('keeps middle of narrow clips available for moving', () => {
    expect(trimHandleWidth(120, true)).toBe(14)
    expect(trimHandleWidth(12, true)).toBe(4)
  })
  it('shows subdivisions accurately at high zoom', () => {
    expect(rulerLabel(62.5, 0.5)).toBe('1:02.5')
    expect(rulerLabel(62, 2)).toBe('1:02')
  })
})
