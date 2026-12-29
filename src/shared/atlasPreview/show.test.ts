import { describe, expect, it } from 'vitest'
import { moveSong, nextImageSong, showGains, showRole, songOffsets, type ShowSong, type ShowSongState } from './show'

const song = (previewId: string, state: ShowSongState): ShowSong => ({ previewId, name: previewId, duration: 10, state, staleVisual: false, scenes: 0, pending: 0, started: true, readyVideos: 0, flags: [], unchecked: 0, canGenerate: false })

describe('regras do show', () => {
  it('cada música começa onde a anterior termina', () => {
    expect(songOffsets([10, 20, 30])).toEqual([0, 10, 30])
  })
  it('muda a ordem sem perder música', () => {
    expect(moveSong(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
    expect(moveSong(['a', 'b', 'c'], 0, 5)).toEqual(['a', 'b', 'c'])
  })
  it('as outras músicas esperam o visual e saem uma por vez', () => {
    expect(nextImageSong(false, [song('a', 'creating'), song('b', 'waiting')], 'a')).toBeNull()
    expect(nextImageSong(true, [song('a', 'creating'), song('b', 'waiting')], 'a')).toBeNull()
    expect(nextImageSong(true, [song('a', 'review'), song('b', 'waiting')], 'a')).toBe('b')
  })
  it('música com problema ou esperando as vozes não segura as outras', () => {
    expect(nextImageSong(true, [song('a', 'review'), song('b', 'problem'), song('c', 'waiting')], 'a')).toBe('c')
    expect(nextImageSong(true, [song('a', 'review'), song('b', 'needs-voices'), song('c', 'waiting')], 'a')).toBe('c')
  })
  it('a música principal nunca é iniciada por aqui', () => {
    expect(nextImageSong(true, [song('a', 'waiting')], 'a')).toBeNull()
  })
  it('dá um papel a cada música', () => {
    const roles = (n: number) => Array.from({ length: n }, (_, i) => showRole(i, n))
    expect(roles(2)).toEqual(['opening', 'finale'])
    expect(roles(3)).toEqual(['opening', 'intimate', 'finale'])
    expect(roles(4)).toEqual(['opening', 'intimate', 'lift', 'finale'])
  })
  it('iguala o volume sem estourar nenhuma música', () => {
    expect(showGains([{ lufs: -14, truePeak: -1 }, { lufs: -20, truePeak: -8 }])).toEqual([0, 6])
    // A segunda só sobe 2 dB sem estourar: o alvo de todas desce para -18.
    expect(showGains([{ lufs: -14, truePeak: -1 }, { lufs: -20, truePeak: -3 }])).toEqual([-4, 2])
    // O volume do Editor não passa do dobro: música baixa demais também puxa o alvo.
    expect(showGains([{ lufs: -14, truePeak: -1 }, { lufs: -30, truePeak: -20 }])).toEqual([-10, 6])
  })
})
