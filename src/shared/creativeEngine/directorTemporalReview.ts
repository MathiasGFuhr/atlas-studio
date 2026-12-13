import type { DirectorToolExecutionRecord } from './sessionContracts'

interface ReviewRange {
  startSec: number
  endSec: number
}

export interface DirectorTemporalReview {
  revision: number | null
  durationSec: number
  coveredRanges: ReviewRange[]
  uncoveredRanges: ReviewRange[]
  reviewedPreviews: Array<ReviewRange & { sha256: string; inspectedRequestId: string; samples: number }>
  complete: boolean
  method: 'sampled_frames_and_decode'
  /** Motivo pelo qual a revisão deixou de valer para a timeline entregue (timeline alterada depois da auditoria). */
  staleReason?: string
}

/**
 * Invalida uma revisão temporal quando a timeline entregue deixou de ser a revisão auditada. Preserva as janelas
 * cobertas como evidência histórica, mas nunca permite declarar a revisão completa.
 */
export function markDirectorTemporalReviewStale(review: DirectorTemporalReview, reason: string): DirectorTemporalReview {
  return { ...review, complete: false, staleReason: reason }
}

export function auditDirectorTemporalReview(input: {
  receipts: readonly DirectorToolExecutionRecord[]
  editorProjectId: string
  revision: number | null
  durationSec: number
  fps: number
  requireAudio: boolean
}): DirectorTemporalReview {
  const { receipts, editorProjectId, revision, durationSec, requireAudio } = input
  const tolerance = 1.01 / (input.fps > 0 ? input.fps : 24)
  const rendered = new Map<string, ReviewRange>()
  const validated = new Map<string, DirectorTemporalReview['reviewedPreviews'][number]>()

  for (const receipt of receipts) {
    if (receipt.status !== 'ok' || receipt.outcome !== 'ok' || !receipt.previewSha256 ||
        receipt.editorProjectId !== editorProjectId) continue
    const sha256 = receipt.previewSha256
    if (receipt.toolName === 'render_timeline_proxy' && revision !== null &&
        receipt.timelineRevision === revision && receipt.previewRange) {
      rendered.set(sha256, receipt.previewRange)
      continue
    }
    const range = rendered.get(sha256)
    if (receipt.toolName !== 'inspect_render' || !range || !receipt.visualEvidence ||
        !receipt.previewDecodeOk || !receipt.requestId || (requireAudio && !receipt.previewHasAudio)) continue
    const span = range.endSec - range.startSec
    if (span <= 0 || !Number.isFinite(span) || range.startSec < 0 ||
        range.endSec > durationSec + tolerance ||
        receipt.previewDurationSec == null || Math.abs(receipt.previewDurationSec - span) > tolerance * 2 + 0.02) continue
    const times = Array.from(new Set(receipt.previewSampleTimesSec ?? []))
      .filter((time) => Number.isFinite(time) && time >= 0 && time <= span + tolerance * 2)
      .sort((a, b) => a - b)
    const largestGap = Math.min(6.1, span / 2 + tolerance)
    if (times.length < (span < 0.4 ? 2 : 3) || times[0]! > Math.min(0.4, span / 4) + tolerance ||
        times.at(-1)! < span - Math.min(0.4, span / 4) - tolerance ||
        times.some((time, index) => index > 0 && time - times[index - 1]! > largestGap)) continue
    validated.set(sha256, { ...range, sha256, inspectedRequestId: receipt.requestId, samples: times.length })
  }

  const reviewedPreviews = [...validated.values()].sort((a, b) => a.startSec - b.startSec)
  const coveredRanges: ReviewRange[] = []
  const uncoveredRanges: ReviewRange[] = []
  let coveredUntilSec = 0
  for (const { startSec, endSec } of reviewedPreviews) {
    const last = coveredRanges.at(-1)
    if (last && startSec <= last.endSec + tolerance) {
      last.endSec = Math.max(last.endSec, endSec)
    } else {
      if (startSec > coveredUntilSec + tolerance) uncoveredRanges.push({ startSec: coveredUntilSec, endSec: startSec })
      coveredRanges.push({ startSec, endSec })
    }
    coveredUntilSec = Math.max(coveredUntilSec, endSec)
  }
  if (durationSec > coveredUntilSec + tolerance) uncoveredRanges.push({ startSec: coveredUntilSec, endSec: durationSec })
  return {
    revision, durationSec, coveredRanges, uncoveredRanges, reviewedPreviews,
    complete: reviewedPreviews.length > 0 && uncoveredRanges.length === 0,
    method: 'sampled_frames_and_decode',
  }
}
