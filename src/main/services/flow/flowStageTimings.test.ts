import { describe, expect, it } from 'vitest'
import { FlowStageTimingsRecorder } from './flowStageTimings'

describe('FlowStageTimingsRecorder — medição granular por etapa do pipeline Google Flow', () => {
  it('mede separadamente promptPrep, ingredientsPrep, upload, providerWait, generation, download, qc e persist', () => {
    const rec = new FlowStageTimingsRecorder(50)
    rec.record({
      runId: 'run-a',
      targetKind: 'reference',
      targetId: 'ref-01-cantor',
      promptPrepMs: 12,
      ingredientsPrepMs: 45,
      providerWaitMs: 320,
      uploadMs: 180,
      generationMs: 4200,
      downloadMs: 250,
      persistMs: 35,
      totalMs: 5042,
    })
    rec.patchLatest('run-a', 'reference', 'ref-01-cantor', { qcMs: 1900 })

    rec.record({
      runId: 'run-b',
      targetKind: 'frame',
      targetId: 'V01',
      promptPrepMs: 8,
      ingredientsPrepMs: 30,
      providerWaitMs: 100,
      uploadMs: 140,
      generationMs: 3800,
      downloadMs: 210,
      qcMs: 1500,
      persistMs: 25,
      totalMs: 5813,
    })

    const snap = rec.getSnapshot()
    expect(snap.sampleCount).toBe(2)
    expect(snap.byStage.promptPrepMs).toEqual({ count: 2, avgMs: 10, p50Ms: 10, maxMs: 12 })
    expect(snap.byStage.ingredientsPrepMs).toEqual({ count: 2, avgMs: 38, p50Ms: 38, maxMs: 45 })
    expect(snap.byStage.uploadMs).toEqual({ count: 2, avgMs: 160, p50Ms: 160, maxMs: 180 })
    expect(snap.byStage.providerWaitMs).toEqual({ count: 2, avgMs: 210, p50Ms: 210, maxMs: 320 })
    expect(snap.byStage.generationMs).toEqual({ count: 2, avgMs: 4000, p50Ms: 4000, maxMs: 4200 })
    expect(snap.byStage.downloadMs).toEqual({ count: 2, avgMs: 230, p50Ms: 230, maxMs: 250 })
    expect(snap.byStage.qcMs).toEqual({ count: 2, avgMs: 1700, p50Ms: 1700, maxMs: 1900 })
    expect(snap.byStage.persistMs).toEqual({ count: 2, avgMs: 30, p50Ms: 30, maxMs: 35 })
    expect(snap.byTargetKind.reference).toEqual({ count: 1, avgTotalMs: 5042 })
    expect(snap.byTargetKind.frame).toEqual({ count: 1, avgTotalMs: 5813 })
    expect(snap.byTargetKind.broll_video).toEqual({ count: 0, avgTotalMs: null })
  })
})
