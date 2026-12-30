import { PREVIEW_LANES, type PreviewLane } from '../../../shared/atlasPreview/contracts'
import type { PreviewGap } from '../../../shared/atlasPreview/timeline'

export type GapLaneId = PreviewLane['id']
export type GapLaneMap = Record<string, GapLaneId>
export type PreviewLaneBand = { laneId: GapLaneId; top: number; bottom: number }
export type GapDragPreview = { gapKey: string; laneId: GapLaneId; originLaneId: GapLaneId }

export const GAP_DRAG_THRESHOLD = 4
export const DEFAULT_GAP_LANE_ID: GapLaneId = 'broll'
const GAP_MATCH_TOLERANCE = 0.002

export function previewGapKey(gap: PreviewGap): string {
  return `${gap.start.toFixed(3)}-${gap.end.toFixed(3)}`
}

export function parsePreviewGapKey(key: string): PreviewGap | null {
  const match = /^(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)$/.exec(key)
  if (!match) return null
  const start = Number(match[1])
  const end = Number(match[2])
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null
  return { start, end }
}

export function isPreviewLaneId(value: string | undefined): value is GapLaneId {
  return PREVIEW_LANES.some((lane) => lane.id === value)
}

export function previewLaneById(laneId: GapLaneId | string | undefined): PreviewLane {
  return PREVIEW_LANES.find((lane) => lane.id === laneId) ?? PREVIEW_LANES.find((lane) => lane.id === DEFAULT_GAP_LANE_ID)!
}

export function adjacentPreviewLane(laneId: GapLaneId, delta: -1 | 1): PreviewLane | null {
  const index = PREVIEW_LANES.findIndex((lane) => lane.id === laneId)
  if (index < 0) return null
  return PREVIEW_LANES[index + delta] ?? null
}

function parseEntries(map: GapLaneMap): Array<{ key: string; gap: PreviewGap; laneId: GapLaneId }> {
  const entries: Array<{ key: string; gap: PreviewGap; laneId: GapLaneId }> = []
  for (const [key, laneId] of Object.entries(map)) {
    if (!isPreviewLaneId(laneId)) continue
    const gap = parsePreviewGapKey(key)
    if (!gap) continue
    entries.push({ key, gap, laneId })
  }
  return entries
}

function matchPreviousLaneId(gap: PreviewGap, map: GapLaneMap, entries: readonly { key: string; gap: PreviewGap; laneId: GapLaneId }[]): GapLaneId | null {
  const exact = map[previewGapKey(gap)]
  if (isPreviewLaneId(exact)) return exact
  // When a long gap is partially filled or split, keep the chosen lane on the remaining sub-gap(s).
  const containing = entries.filter((e) => e.gap.start <= gap.start + GAP_MATCH_TOLERANCE && e.gap.end >= gap.end - GAP_MATCH_TOLERANCE)
  if (containing.length === 1) return containing[0]!.laneId
  // When a neighboring scene is trimmed slightly to widen an existing gap, keep its chosen lane.
  const contained = entries.filter((e) => gap.start <= e.gap.start + GAP_MATCH_TOLERANCE && gap.end >= e.gap.end - GAP_MATCH_TOLERANCE)
  if (contained.length === 1) return contained[0]!.laneId
  return null
}

export function resolveGapLane(gap: PreviewGap, map: GapLaneMap): PreviewLane {
  const exact = map[previewGapKey(gap)]
  if (isPreviewLaneId(exact)) return previewLaneById(exact)
  const matched = matchPreviousLaneId(gap, map, parseEntries(map))
  return previewLaneById(matched ?? DEFAULT_GAP_LANE_ID)
}

export function setGapLane(map: GapLaneMap, gap: PreviewGap, laneId: GapLaneId): GapLaneMap {
  const key = previewGapKey(gap)
  if (laneId === DEFAULT_GAP_LANE_ID) {
    if (!(key in map)) return map
    const next = { ...map }
    delete next[key]
    return next
  }
  if (map[key] === laneId) return map
  return { ...map, [key]: laneId }
}

export function reconcileGapLanes(gaps: readonly PreviewGap[], current: GapLaneMap): GapLaneMap {
  const entries = parseEntries(current)
  const next: GapLaneMap = {}
  for (const gap of gaps) {
    const laneId = matchPreviousLaneId(gap, current, entries)
    if (laneId && laneId !== DEFAULT_GAP_LANE_ID) next[previewGapKey(gap)] = laneId
  }
  const currentKeys = Object.keys(current)
  const nextKeys = Object.keys(next)
  if (currentKeys.length === nextKeys.length && nextKeys.every((k) => current[k] === next[k])) return current
  return next
}

/** Pick the lane matching the vertical pointer coordinate, clamping at the top and bottom tracks. */
export function previewGapTargetLane(clientY: number, bands: readonly PreviewLaneBand[], fallback: GapLaneId): GapLaneId {
  if (!Number.isFinite(clientY) || bands.length === 0) return fallback
  const sorted = [...bands].sort((a, b) => a.top - b.top)
  if (clientY <= sorted[0]!.top) return sorted[0]!.laneId
  const last = sorted[sorted.length - 1]!
  if (clientY >= last.bottom) return last.laneId
  for (const band of sorted) {
    if (clientY >= band.top && clientY <= band.bottom) return band.laneId
  }
  let closest = sorted[0]!
  let minDistance = Math.abs(clientY - (closest.top + closest.bottom) / 2)
  for (let i = 1; i < sorted.length; i++) {
    const candidate = sorted[i]!
    const distance = Math.abs(clientY - (candidate.top + candidate.bottom) / 2)
    if (distance < minDistance) {
      closest = candidate
      minDistance = distance
    }
  }
  return closest.laneId
}

export interface PreviewGapDragController {
  getGaps: () => readonly PreviewGap[]
  isDisabled: () => boolean
  onStart?: () => void
  onPreview: (preview: GapDragPreview | null) => void
  onCommit: (gap: PreviewGap, lane: PreviewLane, changed: boolean) => void
}

function readLaneBands(node: HTMLElement): PreviewLaneBand[] {
  const bands: PreviewLaneBand[] = []
  const elements = node.querySelectorAll<HTMLElement>('[data-preview-lane-id]')
  for (const el of elements) {
    const laneId = el.dataset.previewLaneId
    if (!isPreviewLaneId(laneId)) continue
    const rect = el.getBoundingClientRect()
    if (rect.height <= 0) continue
    bands.push({ laneId, top: rect.top, bottom: rect.bottom })
  }
  return bands
}

/**
 * Attach vertical pointer dragging for "+ Vazio" gap slots on the scroll container.
 * Pointer capture stays on the stable scroll container so moving the gap button across
 * track rows never loses pointer capture or cancels the gesture.
 */
export function attachPreviewGapDrag(node: HTMLElement, controller: PreviewGapDragController): () => void {
  const view = node.ownerDocument.defaultView
  if (!view) return () => {}

  type Gesture = {
    pointerId: number
    gapKey: string
    gap: PreviewGap
    originLaneId: GapLaneId
    targetLaneId: GapLaneId
    startX: number
    startY: number
    moved: boolean
  }

  let gesture: Gesture | null = null
  let suppressClick = false
  let suppressTimer: ReturnType<typeof setTimeout> | null = null

  function clearSuppressTimer() {
    if (suppressTimer !== null) {
      clearTimeout(suppressTimer)
      suppressTimer = null
    }
  }

  function clearGesture() {
    if (!gesture) return
    const current = gesture
    gesture = null
    node.classList.remove('ap-timeline-gap-dragging')
    try {
      if (node.hasPointerCapture?.(current.pointerId)) node.releasePointerCapture(current.pointerId)
    } catch {
      /* pointer already released */
    }
  }

  function cancel() {
    if (!gesture) return
    const wasMoved = gesture.moved
    clearGesture()
    if (wasMoved) controller.onPreview(null)
  }

  function updateTarget(clientY: number) {
    if (!gesture) return
    const nextLaneId = previewGapTargetLane(clientY, readLaneBands(node), gesture.targetLaneId)
    gesture.targetLaneId = nextLaneId
    controller.onPreview({ gapKey: gesture.gapKey, laneId: nextLaneId, originLaneId: gesture.originLaneId })
  }

  const onDown = (e: PointerEvent) => {
    clearSuppressTimer()
    suppressClick = false
    if (gesture || controller.isDisabled()) return
    if (e.button !== 0 || e.altKey || (e.pointerType !== 'mouse' && e.pointerType !== 'pen')) return
    const target = e.target as Element | null
    const button = target?.closest<HTMLElement>('[data-preview-gap-key]')
    if (!button) return
    const gapKey = button.dataset.previewGapKey
    const originLaneId = button.dataset.previewGapLane
    if (!gapKey || !isPreviewLaneId(originLaneId)) return
    const gap = controller.getGaps().find((g) => previewGapKey(g) === gapKey)
    if (!gap) return
    gesture = {
      pointerId: e.pointerId,
      gapKey,
      gap,
      originLaneId,
      targetLaneId: originLaneId,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    }
  }

  const onMove = (e: PointerEvent) => {
    if (!gesture || e.pointerId !== gesture.pointerId) return
    if (e.buttons === 0 || controller.isDisabled()) {
      cancel()
      return
    }
    if (!controller.getGaps().some((g) => previewGapKey(g) === gesture!.gapKey)) {
      cancel()
      return
    }
    if (!gesture.moved) {
      if (Math.hypot(e.clientX - gesture.startX, e.clientY - gesture.startY) < GAP_DRAG_THRESHOLD) return
      gesture.moved = true
      suppressClick = true
      node.classList.add('ap-timeline-gap-dragging')
      controller.onStart?.()
      try {
        node.setPointerCapture?.(e.pointerId)
      } catch {
        /* window listeners retain gesture */
      }
    }
    e.preventDefault()
    updateTarget(e.clientY)
  }

  const onUp = (e: PointerEvent) => {
    if (!gesture || e.pointerId !== gesture.pointerId) return
    if (gesture.moved) updateTarget(e.clientY)
    const current = gesture
    clearGesture()
    if (!current.moved) return
    controller.onPreview(null)
    clearSuppressTimer()
    suppressTimer = setTimeout(() => {
      suppressClick = false
      suppressTimer = null
    }, 0)
    if (controller.isDisabled()) return
    const targetLane = previewLaneById(current.targetLaneId)
    controller.onCommit(current.gap, targetLane, current.targetLaneId !== current.originLaneId)
  }

  const onPointerCancel = (e: PointerEvent) => {
    if (gesture?.pointerId === e.pointerId) cancel()
  }

  const onLostPointerCapture = (e: PointerEvent) => {
    if (gesture?.pointerId === e.pointerId) cancel()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && gesture) {
      e.preventDefault()
      cancel()
    }
  }

  const onClick = (e: MouseEvent) => {
    if (!suppressClick || e.detail === 0) return
    clearSuppressTimer()
    suppressClick = false
    e.preventDefault()
    e.stopPropagation()
    e.stopImmediatePropagation()
  }

  node.addEventListener('pointerdown', onDown)
  node.addEventListener('click', onClick, true)
  node.addEventListener('lostpointercapture', onLostPointerCapture)
  view.addEventListener('pointermove', onMove, { passive: false })
  view.addEventListener('pointerup', onUp)
  view.addEventListener('pointercancel', onPointerCancel)
  view.addEventListener('keydown', onKeyDown)
  view.addEventListener('blur', cancel)

  return () => {
    clearSuppressTimer()
    cancel()
    node.removeEventListener('pointerdown', onDown)
    node.removeEventListener('click', onClick, true)
    node.removeEventListener('lostpointercapture', onLostPointerCapture)
    view.removeEventListener('pointermove', onMove)
    view.removeEventListener('pointerup', onUp)
    view.removeEventListener('pointercancel', onPointerCancel)
    view.removeEventListener('keydown', onKeyDown)
    view.removeEventListener('blur', cancel)
  }
}
