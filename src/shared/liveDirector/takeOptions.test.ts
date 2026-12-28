import { describe, expect, it } from 'vitest'
import { sanitizeLiveDirectorSingleFrameVideoPrompt } from './contracts'
import { LIVE_TAKE_OPTIONS, applyLiveTakeOption, liveTakeOptionId, offersLiveTakeOptions } from './takeOptions'

const base = 'A female singer at the center microphone sings with visible mouth movements.'
const scene = { requiresLipSync: true, durationSec: 25, videoPrompt: base }

describe('três direções de take sobre a mesma imagem', () => {
  it('oferece três funções diferentes, todas sem trocar de lugar nem cortar', () => {
    expect(LIVE_TAKE_OPTIONS).toHaveLength(3)
    expect(new Set(LIVE_TAKE_OPTIONS.map((o) => o.direction)).size).toBe(3)
    for (const option of LIVE_TAKE_OPTIONS) {
      expect(option.direction).toMatch(/same place/i)
      expect(option.direction).toMatch(/mouth (stays )?(fully )?visible/i)
      expect(option.direction).toMatch(/no cuts/i)
    }
  })

  it('só oferece em blocos longos de canto', () => {
    expect(offersLiveTakeOptions(scene)).toBe(true)
    expect(offersLiveTakeOptions({ ...scene, durationSec: 8 })).toBe(false)
    expect(offersLiveTakeOptions({ ...scene, requiresLipSync: false })).toBe(false)
  })

  it('trocar de opção substitui a direção sem acumular e preserva o que o usuário escreveu', () => {
    const sustained = applyLiveTakeOption(base, 'sustain')
    expect(sustained.startsWith(base)).toBe(true)
    expect(liveTakeOptionId(sustained)).toBe('sustain')
    const approach = applyLiveTakeOption(sustained, 'approach')
    expect(liveTakeOptionId(approach)).toBe('approach')
    expect(approach).toBe(applyLiveTakeOption(base, 'approach'))
    expect(applyLiveTakeOption(approach, null)).toBe(base)
  })

  it('mantém a direção mesmo em prompt no limite do tamanho', () => {
    const long = applyLiveTakeOption('x'.repeat(4200), 'stage')
    expect(long.length).toBeLessThanOrEqual(4200)
    expect(liveTakeOptionId(long)).toBe('stage')
  })

  it('a direção escolhida chega ao prompt enviado para gerar', () => {
    for (const option of LIVE_TAKE_OPTIONS) {
      const sent = sanitizeLiveDirectorSingleFrameVideoPrompt(applyLiveTakeOption(base, option.id), { requiresLipSync: true, vocalist: 'primary' })
      expect(sent).toContain(option.direction)
    }
  })
})
