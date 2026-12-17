import { describe, it, expect } from 'vitest'
import { fitTimelineZoom, timelineDragDelta, edgeScrollSpeed, trimHandleWidth, rulerLabel, TIMELINE_HEADER_WIDTH, TIMELINE_TAIL } from './timelineNavigation'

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
