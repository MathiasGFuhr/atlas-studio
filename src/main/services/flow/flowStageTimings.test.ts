import { describe, expect, it } from 'vitest'
import { FlowStageTimingsRecorder, mapProviderTimingsToStagePatch } from './flowStageTimings'

describe('FlowStageTimingsRecorder — medição granular por etapa do pipeline Google Flow', () => {
  it('mede separadamente promptPrep, ingredientsPrep, subetapas do FlowPilot, generation, download, qc, p50/p95 e vazão', () => {
    const rec = new FlowStageTimingsRecorder(50)
    rec.record({
      runId: 'run-a',
      targetKind: 'reference',
      targetId: 'ref-01-cantor',
      promptPrepMs: 12,
      ingredientsPrepMs: 45,
      providerWaitMs: 320,
      uploadMs: 180,
      ...mapProviderTimingsToStagePatch({
        gateWaitMs: 900,
        focusAcquireMs: 140,
        clearComposerMs: 650,
        applySettingsMs: 1200,
        referencesAttachMs: 4500,
        referenceUploadMs: 0,
        referencesTotalCount: 6,
        referencesReusedCount: 6,
        referencesUploadedCount: 0,
        fillPromptMs: 320,
        gridSettleMs: 0,
        submitMs: 550,
        preSubmitTotalMs: 8260,
      }),
      generationMs: 4200,
      downloadMs: 250,
      persistMs: 35,
      totalMs: 5042,
      timestamps: {
        submittedAt: '2026-12-05T12:00:00.000Z',
      },
    })
    rec.patchLatest('run-a', 'reference', 'ref-01-cantor', {
      qcMs: 1900,
      outcome: 'approved',
      timestamps: { qcFinishedAt: '2026-12-05T12:00:30.000Z' },
    })

    rec.record({
      runId: 'run-b',
      targetKind: 'frame',
      targetId: 'V01',
      promptPrepMs: 8,
      ingredientsPrepMs: 30,
      providerWaitMs: 100,
      uploadMs: 140,
      submitGateWaitMs: 1100,
      focusAcquireMs: 180,
      clearComposerMs: 700,
      applySettingsMs: 1300,
      referencesAttachMs: 6500,
      referenceUploadMs: 1200,
      referencesTotalCount: 6,
      referencesReusedCount: 5,
      referencesUploadedCount: 1,
      fillPromptMs: 280,
      gridSettleMs: 1800,
      submitMs: 610,
      preSubmitTotalMs: 12470,
      generationMs: 3800,
      downloadMs: 210,
      qcMs: 1500,
      persistMs: 25,
      totalMs: 5813,
      outcome: 'approved',
      retryAttempt: 1,
      timestamps: {
        submittedAt: '2026-12-05T12:00:20.000Z',
        qcFinishedAt: '2026-12-05T12:01:00.000Z',
      },
    })

    const snap = rec.getSnapshot()
    expect(snap.sampleCount).toBe(2)
    expect(snap.byStage.promptPrepMs).toEqual({ count: 2, avgMs: 10, p50Ms: 10, p95Ms: 12, maxMs: 12 })
    expect(snap.byStage.ingredientsPrepMs).toEqual({ count: 2, avgMs: 38, p50Ms: 38, p95Ms: 45, maxMs: 45 })
    expect(snap.byStage.uploadMs).toEqual({ count: 2, avgMs: 160, p50Ms: 160, p95Ms: 180, maxMs: 180 })
    expect(snap.byStage.providerWaitMs).toEqual({ count: 2, avgMs: 210, p50Ms: 210, p95Ms: 320, maxMs: 320 })
    expect(snap.byStage.submitGateWaitMs).toEqual({ count: 2, avgMs: 1000, p50Ms: 1000, p95Ms: 1100, maxMs: 1100 })
    expect(snap.byStage.focusAcquireMs).toEqual({ count: 2, avgMs: 160, p50Ms: 160, p95Ms: 180, maxMs: 180 })
    expect(snap.byStage.referencesAttachMs).toEqual({ count: 2, avgMs: 5500, p50Ms: 5500, p95Ms: 6500, maxMs: 6500 })
    expect(snap.byStage.preSubmitTotalMs).toEqual({ count: 2, avgMs: 10365, p50Ms: 10365, p95Ms: 12470, maxMs: 12470 })
    expect(snap.byStage.generationMs).toEqual({ count: 2, avgMs: 4000, p50Ms: 4000, p95Ms: 4200, maxMs: 4200 })
    expect(snap.byStage.downloadMs).toEqual({ count: 2, avgMs: 230, p50Ms: 230, p95Ms: 250, maxMs: 250 })
    expect(snap.byStage.qcMs).toEqual({ count: 2, avgMs: 1700, p50Ms: 1700, p95Ms: 1900, maxMs: 1900 })
    expect(snap.byStage.persistMs).toEqual({ count: 2, avgMs: 30, p50Ms: 30, p95Ms: 35, maxMs: 35 })
    expect(snap.byTargetKind.reference).toEqual({ count: 1, avgTotalMs: 5042 })
    expect(snap.byTargetKind.frame).toEqual({ count: 1, avgTotalMs: 5813 })
    expect(snap.byTargetKind.broll_video).toEqual({ count: 0, avgTotalMs: null })
    expect(snap.summary).toEqual({
      approvedCount: 2,
      rejectedCount: 0,
      failedCount: 0,
      retryCount: 1,
      referencesTotalCount: 12,
      referencesReusedCount: 11,
      referencesUploadedCount: 1,
      approvedImagesPerMinute: 2,
      windowMinutes: 1,
    })
  })
})
