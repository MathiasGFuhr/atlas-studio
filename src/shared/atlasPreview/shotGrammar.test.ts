import { describe, expect, it } from 'vitest'
import { singerShots, type ShotBeat } from './shotGrammar'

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

  it('a câmera do cantor sempre se move, sem aproximar do rosto', () => {
    for (const bpm of [64, 96, 140]) for (const seed of ['projeto-a', 'projeto-b', 'c']) for (const { movement } of direct(seed, { bpm })) {
      expect(movement).toMatch(/lateral|slide|arc|crane|Steadicam|handheld/)
      expect(movement).not.toMatch(/hold|focus|push|dolly|zoom/i)
    }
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
