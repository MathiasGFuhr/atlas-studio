import { describe, expect, it } from 'vitest'
import {
  coverRect,
  createStallDetector,
  firstExperienceKey,
  mapMediaRect,
  markFirstExperienceSeen,
  readIntroSoundEnabled,
  shouldShowFirstExperience,
  writeIntroSoundEnabled,
} from './firstExperience'

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial }
  return {
    data,
    getItem: (k: string) => (k in data ? data[k] : null),
    setItem: (k: string, v: string) => {
      data[k] = v
    },
  }
}

describe('primeiro acesso por perfil', () => {
  it('mostra uma vez por usuário, inclusive para perfis existentes que já viram as aberturas antigas', () => {
    const store = memoryStore({ 'atlas.premiere.v2.0': '1', 'atlas.welcomeShown': '2026-11-30' })
    expect(shouldShowFirstExperience('user-a', store)).toBe(true)
    markFirstExperienceSeen('user-a', store, new Date('2026-12-01T12:00:00Z'))
    expect(shouldShowFirstExperience('user-a', store)).toBe(false)
    expect(shouldShowFirstExperience('user-b', store)).toBe(true)
    expect(store.data[firstExperienceKey('user-a')]).toBe('2026-12-01T12:00:00.000Z')
  })

  it('sem armazenamento disponível não força a abertura a cada inicialização', () => {
    expect(shouldShowFirstExperience('user-a', null)).toBe(false)
    const broken = { getItem: () => { throw new Error('bloqueado') }, setItem: () => { throw new Error('bloqueado') } }
    expect(shouldShowFirstExperience('user-a', broken)).toBe(false)
    expect(() => markFirstExperienceSeen('user-a', broken)).not.toThrow()
  })

  it('lembra a preferência de som (ligado por padrão)', () => {
    const store = memoryStore()
    expect(readIntroSoundEnabled(store)).toBe(true)
    writeIntroSoundEnabled(false, store)
    expect(readIntroSoundEnabled(store)).toBe(false)
  })
})

describe('geometria da transição', () => {
  it('cover em janela 16:9 é identidade de escala', () => {
    expect(coverRect(1920, 1080, 1920, 1080)).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
  })

  it('mapeia o lockup do vídeo para a tela em janelas de proporções diferentes', () => {
    const lockup = { x: 627.5, y: 249, width: 665, height: 432 }
    // 1366×768 (16:9): escala 0,711
    const a = mapMediaRect(lockup, 1366, 768)
    expect(a.width).toBeCloseTo(665 * (1366 / 1920), 3)
    expect(a.x + a.width / 2).toBeCloseTo(683, 0)
    // janela mais alta que 16:9 (corta as laterais): o centro continua no centro
    const b = mapMediaRect(lockup, 1200, 1000)
    expect(b.x + b.width / 2).toBeCloseTo(600, 0)
    expect(b.height).toBeCloseTo(432 * (1000 / 1080), 3)
  })
})

describe('detecção de travamento', () => {
  it('acusa travamento só depois de 1,5 s sem avanço enquanto toca', () => {
    const stalled = createStallDetector(1500)
    expect(stalled(0, 0, true)).toBe(false)
    expect(stalled(0, 1000, true)).toBe(false)
    expect(stalled(0, 1600, true)).toBe(true)
    expect(stalled(0.2, 1700, true)).toBe(false)
    expect(stalled(0.2, 5000, false)).toBe(false)
  })
})
