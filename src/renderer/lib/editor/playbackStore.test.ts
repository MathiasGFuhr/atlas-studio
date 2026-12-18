import { describe, expect, it, vi } from 'vitest'
import { createPlaybackStore, previewDriftTolerance } from './playbackStore'

describe('preview de LipSync', () => {
  it('corrige a música e o LipSync em até dois quadros, sem aumentar buscas nos B-rolls', () => {
    expect(previewDriftTolerance(30, true)).toBeCloseTo(2 / 30)
    expect(previewDriftTolerance(24, true)).toBeLessThanOrEqual(0.08)
    expect(previewDriftTolerance(60, true)).toBeGreaterThanOrEqual(0.045)
    expect(previewDriftTolerance(30, false)).toBe(0.25)
  })
})

describe('createPlaybackStore', () => {
  it('limita seek à duração e evita notificar quando o tempo não muda', () => {
    const store = createPlaybackStore()
    store.setDuration(10)

    const listener = vi.fn()
    const unsubscribe = store.subscribe(listener)

    store.seek(4)
    expect(store.getTime()).toBe(4)
    expect(listener).toHaveBeenCalledTimes(1)

    store.seek(4)
    expect(listener).toHaveBeenCalledTimes(1)

    store.seek(25)
    expect(store.getTime()).toBe(10)
    expect(listener).toHaveBeenCalledTimes(2)

    store.seek(-5)
    expect(store.getTime()).toBe(0)
    expect(listener).toHaveBeenCalledTimes(3)

    unsubscribe()
  })

  it('pausa e zera o playhead quando setDuration(0) ocorre durante reprodução', () => {
    const raf = globalThis.requestAnimationFrame
    const caf = globalThis.cancelAnimationFrame
    globalThis.requestAnimationFrame = vi.fn(() => 1)
    globalThis.cancelAnimationFrame = vi.fn()

    try {
      const store = createPlaybackStore()
      store.setDuration(12)
      store.seek(3)
      store.play()
      expect(store.isPlaying()).toBe(true)

      store.setDuration(0)
      expect(store.isPlaying()).toBe(false)
      expect(store.getTime()).toBe(0)
    } finally {
      globalThis.requestAnimationFrame = raf
      globalThis.cancelAnimationFrame = caf
    }
  })

  it('reproduz exclusivamente o intervalo selecionado via playRange e para exatamente no limite final', () => {
    const raf = globalThis.requestAnimationFrame
    const caf = globalThis.cancelAnimationFrame
    const perfNow = performance.now
    let nowMs = 1000
    let scheduledTick: FrameRequestCallback | null = null
    const runTick = (ms: number) => {
      const cb = scheduledTick
      if (cb) cb(ms)
    }

    globalThis.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      scheduledTick = cb
      return 1
    })
    globalThis.cancelAnimationFrame = vi.fn(() => {
      scheduledTick = null
    })
    performance.now = () => nowMs

    try {
      const store = createPlaybackStore()
      store.setDuration(60)
      store.seek(5)

      // Inicia fora do intervalo [10, 25] -> salta para 10s
      store.playRange(10, 25)
      expect(store.isPlaying()).toBe(true)
      expect(store.getTime()).toBe(10)
      expect(store.getActivePlayRange()).toEqual({ start: 10, end: 25 })

      // Avança 8s -> está em 18s (ainda tocando dentro do trecho)
      nowMs += 8000
      runTick(nowMs)
      expect(store.isPlaying()).toBe(true)
      expect(store.getTime()).toBeCloseTo(18, 3)

      // Avança mais 10s (passaria para 28s) -> para exatamente em 25s e encerra o trecho
      nowMs += 10000
      runTick(nowMs)
      expect(store.isPlaying()).toBe(false)
      expect(store.getTime()).toBe(25)
      expect(store.getActivePlayRange()).toBeNull()

      // Tocar novamente reinicia a partir de 10s
      store.playRange(10, 25)
      expect(store.getTime()).toBe(10)
      expect(store.isPlaying()).toBe(true)

      // Pausar limpa o intervalo ativo
      store.pause()
      expect(store.isPlaying()).toBe(false)
      expect(store.getActivePlayRange()).toBeNull()
    } finally {
      globalThis.requestAnimationFrame = raf
      globalThis.cancelAnimationFrame = caf
      performance.now = perfNow
    }
  })
})
