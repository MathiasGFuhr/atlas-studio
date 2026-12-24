import { describe, expect, it } from 'vitest'
import { analyzeBeatGrid, BEAT_SAMPLE_RATE, strongBeatsOnTimeline } from './beatGrid'

const SR = BEAT_SAMPLE_RATE

/** Bumbo no primeiro tempo, caixa aguda nos demais, sobre um acorde contínuo. */
function song(bpmAt: (sec: number) => number, bar: number, durationSec = 180, startSec = 0.3) {
  const pcm = new Float32Array(SR * durationSec)
  for (let i = 0; i < pcm.length; i += 1) pcm[i] = 0.04 * Math.sin((2 * Math.PI * 330 * i) / SR)
  const beats: number[] = []
  for (let t = startSec, n = 0; t < durationSec - 1; t += 60 / bpmAt(t), n += 1) {
    beats.push(t)
    const at = Math.round(t * SR)
    const freq = n % bar === 0 ? 70 : 1800
    for (let i = 0; i < SR * 0.12; i += 1) pcm[at + i]! += 0.6 * Math.exp(-i / (SR * 0.03)) * Math.sin((2 * Math.PI * freq * i) / SR)
  }
  return { pcm, beats }
}

const errors = (found: number[], truth: number[]) =>
  found.map((t) => Math.min(...truth.map((b) => Math.abs(b - t)))).sort((a, b) => a - b)

describe('analyzeBeatGrid', () => {
  it.each([[92, 4], [118, 4], [127.3, 4], [96, 3]])('acompanha %s BPM em compasso de %s sem deslizar até o fim', async (bpm, bar) => {
    const { pcm, beats } = song(() => bpm, bar)
    const grid = (await analyzeBeatGrid(pcm))!
    const e = errors(grid.beats, beats)
    expect(grid.bpm).toBeCloseTo(bpm, 0)
    expect(e[Math.floor(e.length * 0.95)]).toBeLessThan(0.02)
    expect(Math.abs(grid.beats.length - beats.length)).toBeLessThanOrEqual(2)
    const downErrors = errors(grid.downbeats, beats.filter((_, i) => i % bar === 0))
    expect(downErrors.length).toBeGreaterThan(20)
    expect(downErrors[Math.floor(downErrors.length * 0.95)]).toBeLessThan(0.02)
  })

  it('segue uma banda que acelera aos poucos', async () => {
    const { pcm, beats } = song((t) => 100 + t * 0.03, 4)
    const e = errors((await analyzeBeatGrid(pcm))!.beats, beats)
    expect(e[Math.floor(e.length * 0.95)]).toBeLessThan(0.02)
  })

  it('não marca batidas no silêncio antes da música', async () => {
    const { pcm } = song(() => 110, 4, 60, 8)
    expect((await analyzeBeatGrid(pcm))!.beats[0]).toBeGreaterThan(7.9)
  })

  it('não inventa batida em silêncio, som contínuo ou ruído', async () => {
    const tone = Float32Array.from({ length: SR * 40 }, (_, i) => 0.3 * Math.sin((2 * Math.PI * 220 * i) / SR))
    let seed = 7
    const noise = Float32Array.from({ length: SR * 40 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.4)
    expect(await analyzeBeatGrid(new Float32Array(SR * 40))).toBeNull()
    expect(await analyzeBeatGrid(tone)).toBeNull()
    expect(await analyzeBeatGrid(noise)).toBeNull()
    expect(await analyzeBeatGrid(new Float32Array(100))).toBeNull()
  })
})

describe('strongBeatsOnTimeline', () => {
  const beats = Array.from({ length: 12 }, (_, i) => i)
  it('usa o primeiro tempo e, sem compasso claro, uma a cada quatro batidas', () => {
    const all = [{ inPointSec: 0, durationSec: Infinity, timelineStartSec: 0 }]
    expect(strongBeatsOnTimeline({ bpm: 60, beats, downbeats: [1, 5, 9] }, all)).toEqual([1, 5, 9])
    expect(strongBeatsOnTimeline({ bpm: 60, beats, downbeats: [] }, all)).toEqual([0, 4, 8])
  })
  it('acompanha a música dividida em dois clipes', () => {
    const windows = [{ inPointSec: 0, durationSec: 5.5, timelineStartSec: 0 }, { inPointSec: 5.5, durationSec: 6, timelineStartSec: 10 }]
    expect(strongBeatsOnTimeline({ bpm: 60, beats, downbeats: [1, 5, 9] }, windows)).toEqual([1, 5, 13.5])
  })
})
