import { describe, expect, it } from 'vitest'
import { auditDirectorTemporalReview } from './directorTemporalReview'
import type { DirectorToolExecutionRecord } from './sessionContracts'

function windowReceipts(startSec: number, endSec: number, previewSha256: string): DirectorToolExecutionRecord[] {
  const duration = endSec - startSec
  const common = { editorProjectId: 'current', status: 'ok', outcome: 'ok', previewSha256,
    durationMs: 1, timestamp: '2026-12-11T22:00:00.000Z' } as const
  return [
    { ...common, toolName: 'render_timeline_proxy', timelineRevision: 4, previewRange: { startSec, endSec } },
    { ...common, toolName: 'inspect_render', requestId: 'inspect-' + previewSha256, visualEvidence: true, previewDecodeOk: true,
      previewDurationSec: duration, previewHasAudio: true, previewSampleTimesSec: [0.04, duration / 4, duration / 2, 3 * duration / 4, duration - 0.1] },
  ]
}

const audit = (receipts: DirectorToolExecutionRecord[], revision = 4) => auditDirectorTemporalReview({
  receipts, editorProjectId: 'current', revision, durationSec: 18, fps: 24, requireAudio: true,
})

describe('Revisão amostrada de todas as janelas da timeline', () => {
  it('mantém descobertos o começo, o meio ou o fim e recusa prévia de outra revisão', () => {
    const a = windowReceipts(0, 6, 'a')
    const b = windowReceipts(6, 12, 'b')
    const c = windowReceipts(12, 18, 'c')
    expect(audit(b)).toMatchObject({ complete: false, uncoveredRanges: [{ startSec: 0, endSec: 6 }, { startSec: 12, endSec: 18 }] })
    expect(audit([...a, ...c])).toMatchObject({ complete: false, uncoveredRanges: [{ startSec: 6, endSec: 12 }] })
    expect(audit([...a, ...b, ...c], 5).complete).toBe(false)
    expect(audit([...a, ...b, ...c])).toMatchObject({ complete: true, coveredRanges: [{ startSec: 0, endSec: 18 }] })
  })

  it('exige amostras distribuídas, SHA da prévia, projeto e áudio', () => {
    const [render, inspect] = windowReceipts(0, 18, 'bound')
    expect(audit([render!, { ...inspect!, previewSampleTimesSec: [0, 0.12, 0.26] }]).complete).toBe(false)
    expect(audit([render!, { ...inspect!, previewSha256: 'different' }]).complete).toBe(false)
    expect(audit([render!, { ...inspect!, editorProjectId: 'another' }]).complete).toBe(false)
    expect(audit([render!, { ...inspect!, previewHasAudio: false }]).complete).toBe(false)
    expect(audit([render!, { ...inspect!, previewDecodeOk: false }]).complete).toBe(false)
    expect(audit([render!, inspect!]).complete).toBe(true)
  })
})
