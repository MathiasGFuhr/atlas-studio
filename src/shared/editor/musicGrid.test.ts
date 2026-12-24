import { describe, expect, it } from 'vitest'
import type { EditorTimeline } from './types'
import { beatSnap, cutTimeOnBeat, projectMusicGrid, snapClipStartToMusic, snapTimeToMusic, visibleBeats, type EditorMusicGrid } from './musicGrid'

const beats = Array.from({ length: 41 }, (_, i) => i * 0.5)
const source: EditorMusicGrid = {
  assetId: 'song', bpm: 120, beats, downbeats: beats.filter((_, i) => i % 4 === 0),
  sections: [{ start: 0, end: 8, label: 'Verso' }, { start: 8, end: 20, label: 'Refrão' }],
}
const timeline = (patch: object = {}, extra: object = {}) => ({
  tracks: [{ id: 'a', kind: 'audio', name: 'Master', muted: false }],
  clips: [{ id: 'c', trackId: 'a', assetId: 'song', start: 0, inPoint: 0, outPoint: 20, volume: 1, muted: false, ...patch }],
  ...extra,
}) as unknown as EditorTimeline

describe('projectMusicGrid', () => {
  it('acompanha a música movida e aparada', () => {
    const grid = projectMusicGrid(timeline({ start: 3, inPoint: 5.25, outPoint: 10 }), source)
    expect(grid.beats[0]).toBe(3.25)
    expect(grid.beats.at(-1)).toBe(7.75)
    expect(grid.sections).toEqual([{ start: 3, end: 5.75, label: 'Verso' }, { start: 5.75, end: 7.75, label: 'Refrão' }])
  })

  it('some quando a música está sem som e prefere as seções marcadas na timeline', () => {
    expect(projectMusicGrid(timeline({ muted: true }), source).beats).toEqual([])
    const marked = timeline({}, { musicalCuts: [{ kind: 'section', timeSec: 2, label: 'Ponte' }, { kind: 'vocal_entry', timeSec: 3, label: 'x' }] })
    expect(projectMusicGrid(marked, source).sections).toEqual([{ start: 2, end: 20, label: 'Ponte' }])
  })
})

describe('encaixe na batida', () => {
  const grid = projectMusicGrid(timeline(), source)

  it('mostra e usa só o que cabe no zoom', () => {
    expect(visibleBeats(grid, 40)).toEqual(grid.beats)
    expect(visibleBeats(grid, 10)).toEqual(grid.downbeats)
    expect(visibleBeats(grid, 2)).toEqual([])
    expect(snapTimeToMusic(4.1, [], 4, beatSnap(grid, 2))).toBe(4.1)
  })

  it('puxa para a batida perto dela e deixa livre no meio', () => {
    const snap = beatSnap(grid, 40)
    expect(snapTimeToMusic(4.1, [], 0.2, snap)).toBe(4)
    expect(snapTimeToMusic(4.25, [], 0.2, snap)).toBe(4.25)
  })

  it('dá prioridade à emenda de outro clipe', () => {
    expect(snapTimeToMusic(4.05, [4.2], 0.2, beatSnap(grid, 40))).toBe(4.2)
  })

  it('ao mover, encaixa o início ou o fim do clipe', () => {
    expect(snapClipStartToMusic(4.24, 1.3, [], 0.2, beatSnap(grid, 40))).toBeCloseTo(4.2)
    expect(snapClipStartToMusic(4.06, 1.2, [], 0.2, beatSnap(grid, 40))).toBe(4)
  })

  it('corrige o corte feito tocando, sem ir longe', () => {
    expect(cutTimeOnBeat(4.12, grid)).toBe(4)
    expect(cutTimeOnBeat(4.2, grid)).toBe(4.2)
    expect(cutTimeOnBeat(4.12, null)).toBe(4.12)
  })
})
