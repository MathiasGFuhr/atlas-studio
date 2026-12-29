import { describe, expect, it } from 'vitest'
import { bandMovements, singerShots, type ShotBeat } from './shotGrammar'
import { SHOT_ANGLES, shotSide } from './shotAngles'

const song: ShotBeat[] = ['intro', 'verse', 'verse', 'pre_chorus', 'chorus', 'chorus', 'verse', 'verse', 'chorus', 'bridge', 'climax', 'outro']
  .map((trigger) => ({ trigger }))
const direct = (seed: string, extra: Partial<Parameters<typeof singerShots>[1]> = {}) =>
  singerShots(song, { seed, bpm: 96, withBand: true, lightFromIdea: false, ...extra })

describe('planos do cantor nascem da música', () => {
  it('toda cena tem função e vai da cintura para cima, para o LipSync ler a boca', () => {
    for (const shot of direct('projeto-a')) {
      expect(shot.purpose).toBeTruthy()
      expect(shot.framing).toMatch(/chest-up|waist-up/i)
      expect(shot.framing).not.toMatch(/wide|full[- ]body|silhouette/i)
    }
  })

  it('nunca repete o enquadramento em cenas vizinhas', () => {
    for (const seed of ['projeto-a', 'projeto-b', 'c', 'dddd']) {
      const shots = direct(seed)
      shots.slice(1).forEach((shot, i) => expect(shot.framing).not.toBe(shots[i]!.framing))
    }
  })

  it('a música inteira usa vários ângulos, e com os dois cantores nunca o perfil', () => {
    for (const seed of ['projeto-a', 'projeto-b', 'c']) expect(new Set(direct(seed).map((shot) => shot.angle)).size).toBeGreaterThanOrEqual(4)
    const together = singerShots(song.map((beat) => ({ ...beat, together: true })), { seed: 'projeto-a', bpm: 96, withBand: true, lightFromIdea: false })
    together.forEach((shot, i) => { expect(shot.angle).not.toBe('profile'); if (i) expect(shot.angle).not.toBe(together[i - 1]!.angle) })
  })

  it('refrão abre para a banda e mexe mais a câmera que o verso', () => {
    const shots = direct('projeto-a')
    const verse = shots[1]!, chorus = shots[4]!
    expect(chorus.purpose).not.toBe(verse.purpose)
    expect(chorus.framing).toMatch(/band/i)
    expect(verse.framing).not.toMatch(/band/i)
    expect(chorus.movement).not.toBe(verse.movement)
  })

  it('a câmera do cantor sempre se move com linguagem cinematográfica controlada e sem movimento orbital/arco', () => {
    for (const bpm of [64, 96, 140]) for (const seed of ['projeto-a', 'projeto-b', 'c']) {
      const shots = direct(seed, { bpm })
      shots.forEach(({ movement }, i) => {
        expect(movement).toMatch(/dolly-in|dolly-out|push-in|pull-back|lateral|slider|crane|Steadicam|handheld/i)
        expect(movement).not.toMatch(/\bhold\b|focus|crash[- ]?zoom|\barc\b|orbit|circl/i)
        if (i > 0) expect(movement).not.toBe(shots[i - 1]!.movement)
      })
    }
  })

  it('a banda recebe movimentos variados sem repetir a mesma família em cenas vizinhas', () => {
    const moves = bandMovements(song, { seed: 'projeto-a', bpm: 105 })
    expect(moves).toHaveLength(song.length)
    expect(new Set(moves).size).toBeGreaterThanOrEqual(6)
    moves.slice(1).forEach((m, i) => expect(m).not.toBe(moves[i]))
    expect(moves.some((m) => /dolly-in|push-in/i.test(m))).toBe(true)
    expect(moves.some((m) => /dolly-out|pull-back/i.test(m))).toBe(true)
    expect(moves.some((m) => /crane rise|crane lift/i.test(m))).toBe(true)
    expect(moves.some((m) => /handheld/i.test(m))).toBe(true)
  })

  it('sem banda nenhum plano cita músicos', () => {
    for (const shot of direct('projeto-a', { withBand: false })) expect(shot.framing).not.toMatch(/band|musician/i)
  })

  it('dois clipes com a mesma estrutura têm decisões diferentes, e o mesmo clipe é estável', () => {
    const a = direct('projeto-a'), b = direct('projeto-b')
    expect(direct('projeto-a')).toEqual(a)
    expect(a.filter((shot, i) => shot.framing !== b[i]!.framing || shot.movement !== b[i]!.movement).length).toBeGreaterThan(song.length / 2)
  })

  it('música rápida pede câmera mais viva no clímax que música lenta', () => {
    const fast = singerShots(song, { seed: 'x', bpm: 140, withBand: true, lightFromIdea: false })
    const slow = singerShots(song, { seed: 'x', bpm: 64, withBand: true, lightFromIdea: false })
    expect(fast[10]!.movement).not.toBe(slow[10]!.movement)
  })

  it('a luz aprovada na ideia do clipe não recebe sugestão concorrente', () => {
    for (const shot of direct('projeto-a', { lightFromIdea: true })) expect(shot.light).toBe('')
    expect(direct('projeto-a')[1]!.light).not.toBe('')
  })
})

describe('sequência profissional, no show e nos clipes', () => {
  const long: ShotBeat[] = ['intro', 'verse', 'verse', 'pre_chorus', 'chorus', 'chorus', 'chorus', 'verse', 'verse', 'pre_chorus', 'chorus', 'chorus', 'bridge', 'bridge', 'climax', 'climax', 'chorus', 'outro', 'outro'].map((trigger) => ({ trigger }))
  const seeds = Array.from({ length: 40 }, (_, i) => `musica-${i}`)
  const angles = (seed: string, crowd: boolean, beats = long) => singerShots(beats, { seed, bpm: 96, withBand: true, lightFromIdea: false, crowd }).map((s) => s.angle)
  const special = (a: string) => Boolean(SHOT_ANGLES[a as keyof typeof SHOT_ANGLES].special)
  it.each([true, false])('com plateia %s: não repete, não cruza o eixo e alterna ângulo novo com plano limpo', (crowd) => {
    for (const seed of seeds) for (const beats of [long, song, long.slice(0, 2), long.slice(0, 3)]) {
      const list = angles(seed, crowd, beats)
      list.slice(1).forEach((a, i) => {
        const before = list[i]!
        expect(a).not.toBe(before)
        expect(new Set([shotSide(before), shotSide(a)])).not.toEqual(new Set(['left', 'right']))
        expect(special(before) && special(a)).toBe(false)
      })
      list.forEach((a, i) => { if (special(a)) expect(list.slice(Math.max(0, i - 3), i)).not.toContain(a) })
      for (const a of new Set(list.filter(special))) expect(list.filter((x) => x === a).length).toBeLessThanOrEqual(a === 'edge' ? 1 : 2)
    }
  })
  it('o show abre e fecha com ângulo de show, mostra vários deles e nunca usa turned com plateia', () => {
    for (const seed of seeds) {
      const list = angles(seed, true)
      expect(['backlight', 'crowd', 'through']).toContain(list[0]); expect(list.at(-1)).toBe('crowd')
      expect(list).not.toContain('turned')
      expect(list.filter(special).length).toBeGreaterThanOrEqual(7); expect(new Set(list.filter(special)).size).toBeGreaterThanOrEqual(5)
    }
    expect(new Set(seeds.map((s) => angles(s, true)[0])).size).toBe(3)
  })
  it('o clipe ganha ângulos novos, sem plateia nem beira de palco', () => {
    for (const seed of seeds) {
      const list = angles(seed, false)
      expect(list.filter((a) => a === 'crowd' || a === 'edge')).toEqual([])
      expect(list.filter(special).length).toBeGreaterThanOrEqual(4)
    }
    expect(new Set(seeds.flatMap((s) => angles(s, false)).filter(special))).toEqual(new Set(['high', 'through', 'floor', 'backlight', 'turned']))
  })
  it('a beira do palco fica no trecho íntimo ou no fim, e a plateia no refrão, no clímax, na abertura ou no encerramento', () => {
    for (const seed of seeds) angles(seed, true).forEach((a, i) => {
      if (a === 'edge') expect(['intro', 'verse', 'outro']).toContain(long[i]!.trigger)
      if (a === 'crowd' && i && i < long.length - 1) expect(['chorus', 'climax']).toContain(long[i]!.trigger)
    })
  })
  it('com os dois juntos, nenhum ângulo esconde um deles', () => {
    for (const seed of seeds) for (const a of angles(seed, true, long.map((b) => ({ ...b, together: true })))) expect(['profile', 'through', 'turned', 'edge']).not.toContain(a)
  })
})
