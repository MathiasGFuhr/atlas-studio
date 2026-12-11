import { describe, expect, it } from 'vitest'
import type { StoryboardSceneSpec } from './storyboardEngine'
import {
  buildFallbackClosingDirection,
  fitClosingSceneWindow,
  planClosingSceneWindow,
  readClosingSceneMessage,
} from './closingScene'

const label = (a: number, b: number, o: number) => `${a}-${b} sync ${o}`

function scene(n: number, start: number, end: number, category: StoryboardSceneSpec['category']): StoryboardSceneSpec {
  return {
    sceneId: `${category === 'NARRATIVE_BROLL' ? 'B' : 'V'}${String(n).padStart(2, '0')}`,
    sceneNumber: n,
    category,
    editStartSec: start,
    editEndSec: end,
    editDurationSec: end - start,
    genStartSec: category === 'NARRATIVE_BROLL' ? start : start - 0.5,
    genEndSec: category === 'NARRATIVE_BROLL' ? end : end + 0.5,
    generationDurationSec: category === 'NARRATIVE_BROLL' ? end - start : end - start + 1,
    syncOffsetSec: category === 'NARRATIVE_BROLL' ? 0 : 0.5,
    audioWindowLabel: '',
  } as StoryboardSceneSpec
}

describe('cena final própria do clipe', () => {
  it('começa depois da última linha cantada, com no máximo ~7 s e no mínimo 4 s', () => {
    expect(planClosingSceneWindow({ masterDurationSec: 180, lastVocalEndSec: 176 })).toEqual({ startSec: 176, endSec: 180 })
    expect(planClosingSceneWindow({ masterDurationSec: 180, lastVocalEndSec: 150 })).toEqual({ startSec: 173, endSec: 180 })
    // Voz até o fim: ainda assim reserva 4 s de cena final.
    expect(planClosingSceneWindow({ masterDurationSec: 180, lastVocalEndSec: 180 })).toEqual({ startSec: 176, endSec: 180 })
    expect(planClosingSceneWindow({ masterDurationSec: 180, lastVocalEndSec: null })).toEqual({ startSec: 173, endSec: 180 })
    // Vinhetas curtas não ganham encerramento.
    expect(planClosingSceneWindow({ masterDurationSec: 30, lastVocalEndSec: 20 })).toBeNull()
  })

  it('corta a cena que cruza o início do encerramento e remove as que caem dentro dele', () => {
    const fit = fitClosingSceneWindow(
      [scene(1, 0, 160, 'VOCAL_PERFORMANCE'), scene(2, 160, 175, 'NARRATIVE_BROLL'), scene(3, 175, 180, 'VOCAL_PERFORMANCE')],
      { startSec: 173, endSec: 180 },
      label,
    )
    expect(fit.startSec).toBe(173)
    expect(fit.droppedSceneNumbers).toEqual([3])
    expect(fit.kept.map((s) => [s.sceneNumber, s.editStartSec, s.editEndSec])).toEqual([
      [1, 0, 160],
      [2, 160, 173],
    ])
    // B-roll encolhe junto com a janela de geração.
    expect(fit.kept[1]!.genEndSec).toBe(173)
    expect(fit.kept[1]!.audioWindowLabel).toBe('160-173 sync 0')
  })

  it('absorve uma sobra menor que 1 s e preserva a janela de geração da performance cortada', () => {
    const absorbed = fitClosingSceneWindow(
      [scene(1, 0, 172.5, 'VOCAL_PERFORMANCE'), scene(2, 172.5, 180, 'VOCAL_PERFORMANCE')],
      { startSec: 173, endSec: 180 },
      label,
    )
    expect(absorbed.startSec).toBe(172.5)
    expect(absorbed.kept.map((s) => s.sceneNumber)).toEqual([1])

    const trimmed = fitClosingSceneWindow([scene(1, 150, 180, 'VOCAL_PERFORMANCE')], { startSec: 173, endSec: 180 }, label)
    expect(trimmed.kept[0]).toMatchObject({ editEndSec: 173, editDurationSec: 23, genEndSec: 180.5 })
  })

  it('a reserva sem IA ainda nasce desta música e lê a frase gravada na cena', () => {
    const d = buildFallbackClosingDirection({
      songTitle: 'Cadeira à Mesa',
      outroIntent: 'a cadeira vazia finalmente ocupada',
      environment: 'cozinha de fazenda com mesa de madeira',
      lastLyricLine: 'eu volto pra casa',
    })
    expect(d.source).toBe('fallback')
    expect(d.flowPrompt).toContain('a cadeira vazia finalmente ocupada')
    expect(d.flowPrompt).toContain('cozinha de fazenda')
    expect(d.flowPrompt).toMatch(/no people singing, no musicians playing/)
    expect(d.finalMessage).toBe('“eu volto pra casa”')

    expect(readClosingSceneMessage({ closingScene: true, closingMessage: 'Frase', closingSubMessage: 'Sub' })).toEqual({
      finalMessage: 'Frase',
      finalSubMessage: 'Sub',
    })
    expect(readClosingSceneMessage({ category: 'NARRATIVE_BROLL' })).toBeNull()
  })
})
