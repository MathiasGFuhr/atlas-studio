import { describe, expect, it } from 'vitest'
import type { PreviewVoice, PreviewVoiceTurn } from '../../../shared/atlasPreview/voices'
import { flagPitchDoubts, medianPitch } from './voicePitch'

const RATE = 16_000
const tone = (hz: number, seconds = 2) => Float32Array.from({ length: RATE * seconds }, (_, i) => {
  const w = (2 * Math.PI * hz * i) / RATE
  return 0.4 * Math.sin(w) + 0.25 * Math.sin(2 * w) + 0.15 * Math.sin(3 * w)
})

describe('altura da voz', () => {
  it('mede voz grave e aguda e ignora silêncio', () => {
    expect(medianPitch(tone(110), RATE, 0, 2)).toBeCloseTo(110, -1)
    expect(medianPitch(tone(262), RATE, 0, 2)).toBeCloseTo(262, -1)
    expect(medianPitch(new Float32Array(RATE * 2), RATE, 0, 2)).toBeNull()
  })
  it('ruído e trecho fora do áudio não têm altura', () => {
    let seed = 7
    const noise = Float32Array.from({ length: RATE * 2 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5))
    expect(medianPitch(noise, RATE, 0, 2)).toBeNull()
    expect(medianPitch(tone(110), RATE, 5, 8)).toBeNull()
  })
})

describe('conferência de quem canta', () => {
  const cases: { id: string; voice: PreviewVoice; pitch: number | null; seconds: number; spoken?: boolean; doubt?: string }[] = [
    { id: 'grave-1', voice: 'primary', pitch: 111, seconds: 5 }, { id: 'grave-2', voice: 'primary', pitch: 117, seconds: 2, spoken: true }, { id: 'grave-3', voice: 'primary', pitch: 138, seconds: 6 },
    { id: 'agudo-1', voice: 'secondary', pitch: 232, seconds: 5 }, { id: 'agudo-2', voice: 'secondary', pitch: 262, seconds: 5 }, { id: 'agudo-3', voice: 'secondary', pitch: 278, seconds: 5 },
    { id: 'grave-219', voice: 'primary', pitch: 219, seconds: 3 }, { id: 'grave-444', voice: 'primary', pitch: 444, seconds: 3 }, { id: 'agudo-148', voice: 'secondary', pitch: 148, seconds: 3 },
    { id: 'juntos', voice: 'both', pitch: 500, seconds: 3 }, { id: 'curto', voice: 'primary', pitch: 444, seconds: 0.8 }, { id: 'sem-altura', voice: 'primary', pitch: null, seconds: 3 },
    { id: 'ja-em-duvida', voice: 'primary', pitch: 444, seconds: 3, doubt: 'A IA não teve certeza.' },
  ]
  const run = (list: typeof cases) => {
    const turns: PreviewVoiceTurn[] = list.map((c, i) => ({ id: c.id, start: i * 10, end: i * 10 + c.seconds, voice: c.voice, spoken: c.spoken ?? false, text: '', doubt: c.doubt ?? null }))
    return flagPitchDoubts(turns, (turn) => list.find((c) => c.id === turn.id)!.pitch)
  }
  it('aponta só os trechos em que a voz medida é da outra pessoa', () => {
    const result = run(cases)
    expect(result.checked).toBe(true)
    expect(result.turns.filter((t) => t.doubt === 'A voz medida parece de outra pessoa.').map((t) => t.id)).toEqual(['grave-444', 'agudo-148'])
    expect(result.turns.find((t) => t.id === 'ja-em-duvida')!.doubt).toBe('A IA não teve certeza.')
  })
  it('funciona também quando o primeiro cantor é o agudo', () => {
    const swapped = cases.map((c) => ({ ...c, voice: c.voice === 'primary' ? 'secondary' as const : c.voice === 'secondary' ? 'primary' as const : c.voice }))
    expect(run(swapped).turns.filter((t) => t.doubt?.startsWith('A voz')).map((t) => t.id)).toEqual(['grave-444', 'agudo-148'])
  })
  it('vozes parecidas ou poucas amostras não são conferidas', () => {
    const near = cases.map((c) => ({ ...c, pitch: c.voice === 'secondary' ? 125 : 110 }))
    for (const result of [run(near), run(cases.slice(0, 4))]) {
      expect(result.checked).toBe(false)
      expect(result.turns.every((t) => t.doubt !== 'A voz medida parece de outra pessoa.')).toBe(true)
    }
  })
})
