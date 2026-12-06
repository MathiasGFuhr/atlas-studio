import { describe, expect, it } from 'vitest'
import {
  buildSceneDistributionReportFromCounts,
  computeSceneDistributionTargets,
  normalizeSceneDistributionPercentages,
  reconcileSceneCategoriesToDistribution,
  type DistributableStoryboardSegment,
} from './sceneDistribution'

function make40Segments(): DistributableStoryboardSegment[] {
  // 40 cenas mistas: 29 com letra (cantadas) e 11 instrumentais (intro #1, múltiplos de 4 até #40), todas <= 7.5s
  const out: DistributableStoryboardSegment[] = []
  for (let i = 1; i <= 40; i += 1) {
    const isIntroOrOutro = i === 1 || i === 40
    const isInstrumental = isIntroOrOutro || i % 4 === 0
    const hasLyrics = !isInstrumental
    out.push({
      segmentIndex: i,
      hasLyrics,
      editDurationSec: 6.2,
      currentCategory: hasLyrics
        ? 'VOCAL_PERFORMANCE'
        : isIntroOrOutro
          ? 'NARRATIVE_BROLL'
          : 'INSTRUMENTAL_PERFORMANCE',
      isIntroOrOutro,
    })
  }
  return out
}

describe('sceneDistribution — distribuição personalizada de cenas por QUANTIDADE (ComfyUI % × B-roll %)', () => {
  it('sempre soma 100% e calcula meta por quantidade de cenas (ex.: 40 cenas, 60%/40% → 24/16)', () => {
    expect(normalizeSceneDistributionPercentages({ comfyPercent: 60 })).toEqual({ comfyPercent: 60, brollPercent: 40 })
    expect(normalizeSceneDistributionPercentages({ brollPercent: 35 })).toEqual({ comfyPercent: 65, brollPercent: 35 })
    expect(normalizeSceneDistributionPercentages({ comfyPercent: 120 })).toEqual({ comfyPercent: 100, brollPercent: 0 })
    expect(normalizeSceneDistributionPercentages({ comfyPercent: -5 })).toEqual({ comfyPercent: 0, brollPercent: 100 })
    expect(normalizeSceneDistributionPercentages({})).toBeNull()

    const targets = computeSceneDistributionTargets(40, 60)
    expect(targets).toEqual({
      totalScenes: 40,
      requestedComfyPercent: 60,
      requestedBrollPercent: 40,
      plannedComfyScenes: 24,
      plannedBrollScenes: 16,
    })
  })

  it('reconcilia 40 cenas para 60%/40% (24 ComfyUI / 16 B-roll), 50%/50% (20/20), 100%/0% (40/0) e 0%/100% (0/40) sem forçar canto em instrumentais', () => {
    const segs = make40Segments()

    const r60 = reconcileSceneCategoriesToDistribution({
      segments: segs,
      hasBandMembers: true,
      requestedComfyPercent: 60,
    })
    expect(r60.report.effectiveComfyScenes).toBe(24)
    expect(r60.report.effectiveBrollScenes).toBe(16)
    expect(r60.report.exactMatch).toBe(true)
    expect(r60.report.effectiveInstrumentalScenes).toBeGreaterThanOrEqual(5)
    for (const s of segs) {
      if (!s.hasLyrics) {
        expect(r60.categoriesBySegmentIndex.get(s.segmentIndex)).not.toBe('VOCAL_PERFORMANCE')
      }
    }

    const r50 = reconcileSceneCategoriesToDistribution({
      segments: segs,
      hasBandMembers: true,
      requestedComfyPercent: 50,
    })
    expect(r50.report.effectiveComfyScenes).toBe(20)
    expect(r50.report.effectiveBrollScenes).toBe(20)
    expect(r50.report.effectiveInstrumentalScenes).toBeGreaterThanOrEqual(5)

    const r100 = reconcileSceneCategoriesToDistribution({
      segments: segs,
      hasBandMembers: true,
      requestedComfyPercent: 100,
    })
    expect(r100.report.effectiveComfyScenes).toBe(40)
    expect(r100.report.effectiveBrollScenes).toBe(0)
    // Trechos instrumentais foram para INSTRUMENTAL_PERFORMANCE (banda), NUNCA para VOCAL_PERFORMANCE!
    expect(r100.report.effectiveInstrumentalScenes).toBe(11)
    expect(r100.report.effectiveVocalScenes).toBe(29)

    const r0 = reconcileSceneCategoriesToDistribution({
      segments: segs,
      hasBandMembers: true,
      requestedComfyPercent: 0,
    })
    expect(r0.report.effectiveComfyScenes).toBe(0)
    expect(r0.report.effectiveBrollScenes).toBe(40)
    expect(r0.report.exactMatch).toBe(true)
  })

  it('artista solo sem banda em 100% ComfyUI NÃO força canto em trechos instrumentais e explica a restrição musical', () => {
    const segs = make40Segments()
    const solo = reconcileSceneCategoriesToDistribution({
      segments: segs,
      hasBandMembers: false,
      requestedComfyPercent: 100,
    })
    expect(solo.report.effectiveVocalScenes).toBe(29)
    expect(solo.report.effectiveInstrumentalScenes).toBe(0)
    expect(solo.report.effectiveBrollScenes).toBe(11)
    expect(solo.report.exactMatch).toBe(false)
    expect(solo.report.notes.join(' ')).toMatch(/nunca força canto em trechos instrumentais/i)
    for (const s of segs) {
      if (!s.hasLyrics) {
        expect(solo.categoriesBySegmentIndex.get(s.segmentIndex)).toBe('NARRATIVE_BROLL')
      }
    }
  })

  it('registra diferença de arredondamento quando o percentual não resulta em número inteiro de cenas', () => {
    const rep = buildSceneDistributionReportFromCounts({
      vocalScenes: 7,
      instrumentalScenes: 2,
      brollScenes: 6,
      requestedComfyPercent: 60,
    })
    expect(rep.totalScenes).toBe(15)
    expect(rep.plannedComfyScenes).toBe(9)
    expect(rep.exactMatch).toBe(true)

    const repRound = buildSceneDistributionReportFromCounts({
      vocalScenes: 7,
      instrumentalScenes: 1,
      brollScenes: 5,
      requestedComfyPercent: 60,
    })
    expect(repRound.totalScenes).toBe(13)
    expect(repRound.plannedComfyScenes).toBe(8)
    expect(repRound.notes.join(' ')).toMatch(/Arredondamento/)
  })

  it('artista com banda cadastrada NUNCA fica com 0 cenas INSTRUMENTAL_PERFORMANCE mesmo quando 100% dos trechos têm letra contínua', () => {
    const allLyricsSegs: DistributableStoryboardSegment[] = Array.from({ length: 20 }, (_, i) => ({
      segmentIndex: i + 1,
      hasLyrics: true,
      editDurationSec: 6.0,
      currentCategory: 'VOCAL_PERFORMANCE',
      isIntroOrOutro: i === 0 || i === 19,
    }))

    const r65 = reconcileSceneCategoriesToDistribution({
      segments: allLyricsSegs,
      hasBandMembers: true,
      requestedComfyPercent: 65,
    })
    expect(r65.report.effectiveComfyScenes).toBe(13)
    expect(r65.report.effectiveBrollScenes).toBe(7)
    expect(r65.report.effectiveInstrumentalScenes).toBeGreaterThanOrEqual(2)
  })
})
