import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { PreviewLane } from '../../../shared/atlasPreview/contracts'
import type { PreviewGap } from '../../../shared/atlasPreview/timeline'
import { attachPreviewGapDrag, type GapDragPreview } from './timelineGapDrag'

export type GapLaneCommit = (gap: PreviewGap, lane: PreviewLane, changed: boolean) => void

export function usePreviewGapDragging(
  nodeRef: RefObject<HTMLDivElement | null>,
  gaps: readonly PreviewGap[],
  disabled: boolean,
  onStart: () => void,
  onCommit: GapLaneCommit,
): GapDragPreview | null {
  const [preview, setPreview] = useState<GapDragPreview | null>(null)
  const latest = useRef({ gaps, disabled, onStart, onCommit })
  latest.current = { gaps, disabled, onStart, onCommit }

  useLayoutEffect(() => {
    const node = nodeRef.current
    if (!node) return
    let alive = true
    const dispose = attachPreviewGapDrag(node, {
      getGaps: () => latest.current.gaps,
      isDisabled: () => latest.current.disabled,
      onStart: () => latest.current.onStart(),
      onPreview: (next) => {
        if (alive) setPreview(next)
      },
      onCommit: (gap, lane, changed) => latest.current.onCommit(gap, lane, changed),
    })
    return () => {
      alive = false
      dispose()
    }
  }, [nodeRef])

  return preview
}
