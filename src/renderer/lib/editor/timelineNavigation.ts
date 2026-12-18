export const TIMELINE_MIN_ZOOM = 0.25
export const TIMELINE_MAX_ZOOM = 400
export const TIMELINE_HEADER_WIDTH = 192
export const TIMELINE_TAIL = 10

/**
 * Mouse comum percorre as faixas quando parte delas está fora da tela.
 * Shift/gesto horizontal percorre o tempo; sem overflow vertical a roda
 * comum também pode percorrer o tempo. Não altera o playhead.
 */
export function resolveTimelineWheelScroll(
  event: Pick<WheelEvent, 'deltaX' | 'deltaY' | 'deltaMode' | 'shiftKey'>,
  viewport: Pick<HTMLElement, 'clientWidth' | 'clientHeight' | 'scrollHeight'>,
) {
  const { deltaX, deltaY, deltaMode, shiftKey } = event
  const horizontal = shiftKey || Math.abs(deltaX) > Math.abs(deltaY) ||
    viewport.scrollHeight <= viewport.clientHeight + 1
  const unit = deltaMode === 1 ? 18 : deltaMode === 2
    ? Math.max(1, horizontal ? viewport.clientWidth : viewport.clientHeight) : 1
  return horizontal
    ? { left: (Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY) * unit, top: 0 }
    : { left: 0, top: deltaY * unit }
}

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
