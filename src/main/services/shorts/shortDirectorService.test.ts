import { describe, expect, it } from 'vitest'
import { normalizeShortDirection, reframeMoveFilter, shortVisualClips, textOnAccent } from '../../../shared/editor/shortDirection'
import { createEmptyTimeline, insertAssetClip } from '../../../shared/editor/timelineOps'
import type { EditorAsset } from '../../../shared/editor/types'
import { fitShortRange, resolveDirectedShorts } from './shortDirectorService'

const asset = (id: string) => ({ id, projectId: 'p', kind: 'video', origin: 'file', name: id, sourcePath: id, duration: 10, width: 1920, height: 1080, fps: 24, hasAudio: false }) as unknown as EditorAsset
let timeline = createEmptyTimeline('16:9')
for (let i = 0; i < 12; i++) timeline = insertAssetClip(timeline, asset(`a${i}`), { start: i * 10 }).timeline
const scenes = shortVisualClips(timeline)
const cues = Array.from({ length: 24 }, (_, i) => ({ start: i * 5 + 0.2, end: i * 5 + 4.6, text: `Verso cantado de número ${i}` }))
const outro = (headline: string, layout = 'poster') => ({ scene: 3, layout, accent: '#101010', font: 'serif', eyebrow: 'Emmanuel', headline, subline: 'Hear it all', button: 'Listen' })
const run = (raw: unknown, usedHeadlines: string[] = []) => resolveDirectedShorts({ raw, timeline, count: 3, scenes, cues, usedHeadlines, seed: 0 })

describe('direção dos Shorts', () => {
  it('não corta verso no meio', () => {
    expect(fitShortRange({ start: 22, end: 43 }, cues, 120)).toEqual({ start: 20.05, end: 44.9 })
  })

  it('usa a direção da IA e garante encerramentos diferentes entre si e dos já usados', () => {
    const shot = { scene: 3, focusX: 0.8, focusY: 0.4, move: 'push' }
    const shorts = run([
      { start: 20, end: 44, idea: 'Um', hook: 'He came for you 🎵', look: 'warm', shots: [shot, { ...shot, scene: 99 }, { ...shot, scene: 9 }], outro: outro('Ring it louder') },
      { start: 60, end: 84, idea: 'Dois', hook: '', look: 'x', shots: [], outro: outro('Ring it louder!') },
      { start: 95, end: 118, idea: 'Três', hook: '', look: 'cool', shots: [], outro: outro('Already used') },
    ], ['already used'])
    expect(shorts).toHaveLength(3)
    expect(shorts[0].direction.hook).toBe('He came for you')
    expect(shorts[0].direction.shots[scenes[2].id]).toEqual({ focusX: 0.8, focusY: 0.4, move: 'push' })
    // Cena fora do trecho não entra; toda cena do trecho recebe um movimento.
    expect(shorts[0].direction.shots[scenes[8].id]).toBeUndefined()
    expect(shorts[1].direction.look).toBe('natural')
    expect(new Set(shorts.map((s) => s.direction.outro!.layout)).size).toBe(3)
    expect(new Set(shorts.map((s) => s.direction.outro!.headline)).size).toBe(3)
    expect(shorts.map((s) => s.direction.outro!.headline)).not.toContain('Already used')
  })

  it('resposta inútil ou sobreposta ainda gera três Shorts próprios, sem sobreposição', () => {
    for (const raw of [null, [{ start: 'x' }], [{ start: 20, end: 44, outro: outro('Um') }, { start: 25, end: 50, outro: outro('Dois') }]]) {
      const shorts = run(raw)
      expect(shorts).toHaveLength(3)
      const sorted = [...shorts].sort((a, b) => a.start - b.start)
      expect(sorted.every((s, i) => i === 0 || s.start >= sorted[i - 1].end - 0.02)).toBe(true)
      expect(new Set(shorts.map((s) => s.direction.outro?.headline)).size).toBe(3)
    }
  })

  it('limita textos, cor e movimento ao que o vídeo aceita', () => {
    const direction = normalizeShortDirection({ hook: 'a'.repeat(200), shots: { x: { focusX: 9, focusY: -1, move: 'spin' } }, outro: { headline: 'Oi <b>', accent: 'red;}' } })
    expect(direction.hook.length).toBeLessThanOrEqual(48)
    expect(direction.shots.x).toEqual({ focusX: 1, focusY: 0, move: 'still' })
    expect(direction.outro!.accent).toMatch(/^#[0-9a-f]{6}$/)
    expect(textOnAccent('#ffe08a')).toBe('#14100c')
    expect(reframeMoveFilter({ focusX: 0.5, focusY: 0.5, move: 'still' }, 4, 30)).toBe('')
  })
})
