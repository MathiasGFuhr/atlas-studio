import { describe, expect, it } from 'vitest'
import { directSeedanceScenes, partitionSeedanceWindows, seedanceReferencePrompts, SEEDANCE_ROLES } from './director'

const art = { artist: 'Artista de teste', brief: 'amber theatre', identity: 'same face', band: 'four musicians', equipment: 'black microphone' }
describe('Seedance director', () => {
  it('covers the full original audio with contiguous 8–15s takes', () => {
    for (const duration of [8, 15, 15.5, 16, 22.001, 30.002, 60, 183.82, 300, 317.907]) {
      const windows = partitionSeedanceWindows(duration, [{startSec: 0, endSec: duration, vocal: true, lyric: 'test', section: 'chorus'}])
      expect(windows[0].startSec).toBe(0)
      expect(windows.at(-1)?.endSec).toBeCloseTo(duration, 3)
      const scenes = directSeedanceScenes(windows, art)
      for (const [i, scene] of scenes.entries()) {
        if (i) expect(scene.startSec).toBe(windows[i - 1].endSec)
        expect(scene.generationSec).toBeGreaterThanOrEqual(8)
        expect(scene.generationSec).toBeLessThanOrEqual(15)
        expect(scene.durationSec).toBeLessThanOrEqual(15)
        if (duration >= 16) expect(scene.durationSec).toBeGreaterThanOrEqual(8)
      }
      expect(scenes.filter(s => s.shot === 'vocal').length).toBeLessThanOrEqual(5)
    }
  })
  it('selects natural boundaries and keeps distinct reference-specific shots', () => {
    const natural = Array.from({ length: 25 }, (_, i) => ({ startSec: i * 12, endSec: (i + 1) * 12, vocal: i % 4 !== 0, lyric: 'test', section: 'verse' }))
    const windows = partitionSeedanceWindows(300, natural)
    const scenes = directSeedanceScenes(windows, art)
    expect(scenes.filter(s => s.shot === 'vocal')).toHaveLength(5)
    expect(new Set(scenes.map(s => s.shot)).size).toBeGreaterThanOrEqual(5)
    const vocal = scenes.find(s => s.shot === 'vocal')!
    expect(vocal.references).toEqual(['singer', 'stage', 'microphone'])
    expect(vocal.prompt).toContain('@Audio1')
    expect(vocal.prompt).toContain('syllables')
    expect(scenes.find(s => s.shot === 'crowd')?.prompt).toContain('stage')
    expect(Object.keys(seedanceReferencePrompts(art))).toEqual(SEEDANCE_ROLES)
  })
})
