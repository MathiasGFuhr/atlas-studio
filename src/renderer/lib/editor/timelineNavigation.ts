export const TIMELINE_MIN_ZOOM = 0.25
export const TIMELINE_MAX_ZOOM = 400
export const TIMELINE_HEADER_WIDTH = 192
export const TIMELINE_TAIL = 10

export function fitTimelineZoom(width: number, duration: number) {
  return Math.max(TIMELINE_MIN_ZOOM, Math.min(TIMELINE_MAX_ZOOM,
    (Math.max(1, width - TIMELINE_HEADER_WIDTH - 16)) / Math.max(5, duration + TIMELINE_TAIL)))
}

export function timelineDragDelta(clientX: number, initialX: number, scroll: number, initialScroll: number, zoom: number) {
  return (clientX - initialX + scroll - initialScroll) / zoom
}

export function edgeScrollSpeed(x: number, left: number, right: number, zone = 48) {
  const margin = Math.min(zone, Math.max(1, (right - left) / 3))
  if (x < left + margin) return -24 * Math.min(1, (left + margin - x) / margin) ** 2
  if (x > right - margin) return 24 * Math.min(1, (x - right + margin) / margin) ** 2
  return 0
}

export function trimHandleWidth(width: number, selected: boolean) {
  return Math.max(1, Math.min(selected ? 14 : 8, Math.floor(width / 3)))
}

export function rulerLabel(seconds: number, step: number) {
  const decimals = step < 0.5 ? 2 : step < 1 ? 1 : 0
  const minutes = Math.floor(seconds / 60)
  const rest = (seconds % 60).toFixed(decimals).padStart(decimals ? decimals + 3 : 2, '0')
  return `${minutes}:${rest}`
}

export type TimelineScrollViewport = {
  scrollLeft: number
  scrollTop: number
  scrollWidth: number
  scrollHeight: number
  clientWidth: number
  clientHeight: number
}

/** Preserve the NLE wheel convention; fall back only when an axis has no range. */
export function resolveTimelineWheel(
  event: { deltaX: number; deltaY: number; deltaMode: number; shiftKey: boolean; overHeader: boolean },
  viewport: TimelineScrollViewport,
): { left: number; top: number } {
  const maxX = Math.max(0, viewport.scrollWidth - viewport.clientWidth)
  const maxY = Math.max(0, viewport.scrollHeight - viewport.clientHeight)
  const { deltaX: dx, deltaY: dy, deltaMode, shiftKey, overHeader } = event
  const horizontalGesture = Math.abs(dx) > Math.abs(dy)
  let vertical = shiftKey || (overHeader && !horizontalGesture)
  if (vertical && maxY <= 1 && maxX > 1) vertical = false
  else if (!vertical && maxX <= 1 && maxY > 1) vertical = true
  const raw = shiftKey ? (dy || dx) : horizontalGesture ? dx : (dy || dx)
  const unit = deltaMode === 1 ? 18 : deltaMode === 2
    ? Math.max(1, vertical ? viewport.clientHeight : viewport.clientWidth) : 1
  const amount = raw * unit
  const clamp = (value: number, max: number) => Math.max(0, Math.min(max, value))
  // Chromium may round fractional scroll positions to whole CSS pixels.
  const step = amount === 0 ? 0 : Math.sign(amount) * Math.max(1, Math.abs(amount))
  return vertical
    ? { left: viewport.scrollLeft, top: clamp(viewport.scrollTop + step, maxY) }
    : { left: clamp(viewport.scrollLeft + step, maxX), top: viewport.scrollTop }
}

/** Native scrollbars can move before their asynchronous scroll event is delivered. */
export function isManualTimelineScroll(observedLeft: number, expectedLeft: number): boolean {
  return Math.abs(observedLeft - expectedLeft) > 0.5
}
