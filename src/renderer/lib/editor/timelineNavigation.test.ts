import { describe, it, expect } from 'vitest'
import { fitTimelineZoom, timelineDragDelta, edgeScrollSpeed, trimHandleWidth, rulerLabel, TIMELINE_HEADER_WIDTH, TIMELINE_TAIL, resolveTimelineWheel, isManualTimelineScroll } from './timelineNavigation'

describe('timeline navigation', () => {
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

describe('timeline scroll regressions', () => {
  const event = { deltaX: 0, deltaY: 100, deltaMode: 0, shiftKey: false, overHeader: false }
  const viewport = { scrollLeft: 100, scrollTop: 50, scrollWidth: 2000, scrollHeight: 1000, clientWidth: 800, clientHeight: 400 }

  it('moves time with the wheel and tracks with Shift or the track headers', () => {
    expect(resolveTimelineWheel(event, viewport)).toEqual({ left: 200, top: 50 })
    expect(resolveTimelineWheel({ ...event, shiftKey: true }, viewport)).toEqual({ left: 100, top: 150 })
    expect(resolveTimelineWheel({ ...event, overHeader: true }, viewport)).toEqual({ left: 100, top: 150 })
  })
  it('keeps a real horizontal touchpad gesture horizontal above track headers', () => {
    expect(resolveTimelineWheel({ ...event, deltaX: 140, deltaY: 1, overHeader: true }, viewport)).toEqual({ left: 240, top: 50 })
    expect(resolveTimelineWheel({ ...event, deltaX: 140, deltaY: 0, shiftKey: true }, viewport)).toEqual({ left: 100, top: 190 })
  })
  it('falls back to the other axis when the preferred axis is entirely fitted', () => {
    expect(resolveTimelineWheel(event, { ...viewport, scrollLeft: 0, scrollWidth: 800 })).toEqual({ left: 0, top: 150 })
    expect(resolveTimelineWheel({ ...event, overHeader: true }, { ...viewport, scrollTop: 0, scrollHeight: 400 })).toEqual({ left: 200, top: 0 })
  })
  it('clamps to the correct edge without unexpectedly switching axes', () => {
    expect(resolveTimelineWheel(event, { ...viewport, scrollLeft: 1190 })).toEqual({ left: 1200, top: 50 })
    expect(resolveTimelineWheel(event, { ...viewport, scrollLeft: 1200 })).toEqual({ left: 1200, top: 50 })
    expect(resolveTimelineWheel({ ...event, deltaY: -1000, shiftKey: true }, viewport)).toEqual({ left: 100, top: 0 })
  })
  it('normalizes fractional, line and page deltas using the destination axis', () => {
    expect(resolveTimelineWheel({ ...event, deltaY: 0.2 }, viewport)).toEqual({ left: 101, top: 50 })
    expect(resolveTimelineWheel({ ...event, deltaY: 2, deltaMode: 1 }, viewport)).toEqual({ left: 136, top: 50 })
    expect(resolveTimelineWheel({ ...event, deltaY: 1, deltaMode: 2, shiftKey: true }, viewport)).toEqual({ left: 100, top: 450 })
    expect(resolveTimelineWheel({ ...event, deltaY: 0, deltaX: 0 }, viewport)).toEqual({ left: 100, top: 50 })
  })
  it('distinguishes native user scrolling from a clamped automatic move', () => {
    expect(isManualTimelineScroll(400, 400)).toBe(false)
    expect(isManualTimelineScroll(400.2, 400)).toBe(false)
    expect(isManualTimelineScroll(520, 400)).toBe(true)
    expect(isManualTimelineScroll(40, 400)).toBe(true)
  })
})
