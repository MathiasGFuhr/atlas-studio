import { describe, expect, it } from 'vitest'
import { EDITOR_EFFECTS } from './effectsCatalog'
import {
  FINISHING_DRIFT_EFFECT_ID,
  applyMusicVideoFinishingPass,
  planShotCuts,
  type FinishingMusicalMap,
} from './musicVideoFinishingPass'
import { createEmptyTimeline } from './timelineOps'
import type { EditorClip, EditorTimeline } from './types'

function lipsyncClip(id: string, trackId: string, start: number, length: number, extra: Partial<EditorClip> = {}): EditorClip {
  return {
    id,
    assetId: `asset-${id}`,
    trackId,
    start,
    inPoint: 0,
    outPoint: length,
    sourceDuration: length,
    volume: 1,
    muted: false,
    fit: 'cover',
    scale: 1,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
    effects: [],
    colorGrade: { lookName: 'Luz Dourada' },
    animation: { inId: null, outId: null, comboId: null, inDuration: 0.6, outDuration: 0.6 },
    transitionOut: null,
    role: 'media',
    effectId: null,
    text: null,
    ...extra,
  }
}

/** Música de 60 s a 120 BPM em 4/4: tempo forte a cada 2 s. Intro sem voz (0–12 s), verso cantado (12–60 s). */
const MAP: FinishingMusicalMap = {
  durationSec: 60,
  downbeatTimesSec: Array.from({ length: 30 }, (_, i) => i * 2),
  breathPauseTimesSec: [27.9],
  sections: [
    { role: 'intro', startSec: 0, endSec: 12, vocalPresenceRatio: 0.2, meanEnergy01: 0.4, recommendedShotDurationSec: { min: 4, max: 8 } },
    { role: 'verse', startSec: 12, endSec: 60, vocalPresenceRatio: 0.9, meanEnergy01: 0.6, recommendedShotDurationSec: { min: 4, max: 8 } },
  ],
}

function scenario(): EditorTimeline {
  const tl = createEmptyTimeline()
  const v = tl.tracks[0]!.id
  // Cena 1 cobre 0–30 s; buraco de 30 a 36 s; cena 2 cobre 36–60 s.
  return { ...tl, clips: [lipsyncClip('s1', v, 0, 30), lipsyncClip('s2', v, 36, 24)] }
}

const mainClips = (tl: EditorTimeline) =>
  tl.clips.filter((c) => c.trackId === tl.tracks[0]!.id).sort((a, b) => a.start - b.start)

describe('acabamento de videoclipe depois da direção da IA', () => {
  it('o efeito de câmera usado existe no catálogo e renderiza no export', () => {
    const def = EDITOR_EFFECTS.find((e) => e.id === FINISHING_DRIFT_EFFECT_ID)
    expect(def?.ffmpeg).toMatch(/crop=/)
  })

  it('não deixa tela preta: a faixa principal cobre a música do início ao fim', () => {
    const { timeline, stats } = applyMusicVideoFinishingPass({ timeline: scenario(), musicalMap: MAP })
    expect(stats.gapsFilled).toBeGreaterThan(0)
    const clips = mainClips(timeline)
    let cursor = 0
    for (const c of clips) {
      expect(c.start).toBeLessThanOrEqual(cursor + 0.13)
      cursor = Math.max(cursor, c.start + (c.outPoint - c.inPoint))
    }
    expect(cursor).toBeGreaterThanOrEqual(60 - 0.13)
  })

  it('divide os planos longos nos tempos fortes, alternando o enquadramento, sem perder a sincronia labial', () => {
    const { timeline, stats } = applyMusicVideoFinishingPass({ timeline: scenario(), musicalMap: MAP })
    const s1Pieces = mainClips(timeline).filter((c) => c.assetId === 'asset-s1' && !c.muted)
    expect(s1Pieces.length).toBeGreaterThanOrEqual(4)
    expect(stats.shotsAfter).toBeGreaterThan(stats.shotsBefore)
    for (const piece of s1Pieces) {
      // Sincronia: o ponto da fonte é sempre o tempo da timeline menos o início original da cena.
      expect(piece.inPoint).toBeCloseTo(piece.start - 0, 3)
      const length = piece.outPoint - piece.inPoint
      expect(length).toBeLessThanOrEqual(8 * 1.15 + 0.01)
      // Os cortes caem nos tempos fortes (múltiplos de 2 s).
      expect(Math.abs(piece.start / 2 - Math.round(piece.start / 2)) < 0.01 || Math.abs(piece.start - 27.9) < 0.01).toBe(true)
    }
    expect(new Set(s1Pieces.map((c) => c.scale)).size).toBeGreaterThan(1)
    expect(s1Pieces.every((c) => c.effects.some((e) => e.id === FINISHING_DRIFT_EFFECT_ID))).toBe(true)
    expect(s1Pieces.every((c) => c.colorGrade?.lookName === 'Luz Dourada')).toBe(true)
  })

  it('coloca os vídeos externos no buraco e no trecho sem voz, mudos e marcados como licenciados', () => {
    const { timeline, stats } = applyMusicVideoFinishingPass({
      timeline: scenario(),
      musicalMap: MAP,
      stockInserts: [
        { assetId: 'stock_a', durationSec: 10, sourceDurationSec: 10 },
        { assetId: 'stock_b', durationSec: 12, sourceDurationSec: 12 },
      ],
    })
    expect(stats.stockPlaced).toBe(2)
    const stock = mainClips(timeline).filter((c) => c.assetId.startsWith('stock_'))
    expect(stock.map((c) => c.assetId).sort()).toEqual(['stock_a', 'stock_b'])
    expect(stock.every((c) => c.muted && c.creativeMeta?.origin === 'stock_licensed')).toBe(true)
    // Um deles cobre o buraco 30–36 s; o outro cai na intro sem voz (antes de 12 s).
    expect(stock.some((c) => c.start >= 29.9 && c.start <= 30.1)).toBe(true)
    expect(stock.some((c) => c.start < 12)).toBe(true)
    // Nada se sobrepõe na faixa principal.
    const clips = mainClips(timeline)
    for (let i = 1; i < clips.length; i += 1) {
      const prev = clips[i - 1]!
      expect(clips[i]!.start).toBeGreaterThanOrEqual(prev.start + (prev.outPoint - prev.inPoint) - 0.01)
    }
  })

  it('respeita clipes travados e não mexe nas outras faixas', () => {
    const tl = scenario()
    tl.clips[0] = { ...tl.clips[0]!, locked: true }
    const text = { ...lipsyncClip('t1', 'track-text', 2, 4), role: 'text' as const }
    const { timeline } = applyMusicVideoFinishingPass({ timeline: { ...tl, clips: [...tl.clips, text] }, musicalMap: MAP })
    const locked = timeline.clips.filter((c) => c.id === 's1')
    expect(locked).toHaveLength(1)
    expect(locked[0]).toMatchObject({ start: 0, inPoint: 0, outPoint: 30, scale: 1, effects: [] })
    expect(timeline.clips.find((c) => c.id === 't1')).toEqual(text)
  })

  it('planShotCuts não corta plano curto e prefere a respiração', () => {
    expect(planShotCuts({ start: 0, end: 7, downbeats: [2, 4, 6], breathPauses: [], minShot: 4, maxShot: 8 })).toEqual([])
    const cuts = planShotCuts({ start: 0, end: 20, downbeats: [2, 4, 6, 8, 10, 12, 14, 16, 18], breathPauses: [5.5], minShot: 4, maxShot: 8 })
    expect(cuts[0]).toBe(5.5)
  })
})
