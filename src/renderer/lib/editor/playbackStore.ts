/**
 * Relógio mestre do editor. Fica fora do estado React: o playhead e o preview
 * assinam direto e só eles re-renderizam a cada quadro.
 */
export type PlaybackRange = {
  start: number
  end: number
}

/** Limite de correção de drift no preview: voz/música não podem ficar 250 ms atrás do relógio. */
export function previewDriftTolerance(fps: number, syncCritical: boolean): number {
  if (!syncCritical) return 0.25
  return Math.max(0.045, Math.min(0.08, 2 / Math.max(1, fps || 30)))
}

export type PlaybackStore = {
  getTime: () => number
  isPlaying: () => boolean
  subscribe: (listener: () => void) => () => void
  seek: (time: number) => void
  play: () => void
  playRange: (start: number, end: number) => void
  getActivePlayRange: () => PlaybackRange | null
  clearPlayRange: () => void
  pause: () => void
  toggle: () => void
  setDuration: (duration: number) => void
  getDuration: () => number
}

export function createPlaybackStore(): PlaybackStore {
  let time = 0
  let playing = false
  let duration = 0
  let activeRange: PlaybackRange | null = null
  let frame = 0
  let anchorPerf = 0
  let anchorTime = 0
  const listeners = new Set<() => void>()

  const notify = () => {
    for (const listener of listeners) listener()
  }

  const tick = () => {
    if (!playing) return
    const next = anchorTime + (performance.now() - anchorPerf) / 1000
    const limit = activeRange ? Math.min(duration, activeRange.end) : duration
    if (next >= limit) {
      time = limit
      playing = false
      activeRange = null
      notify()
      return
    }
    time = next
    notify()
    frame = requestAnimationFrame(tick)
  }

  const store: PlaybackStore = {
    getTime: () => time,
    isPlaying: () => playing,
    getDuration: () => duration,
    getActivePlayRange: () => (activeRange ? { ...activeRange } : null),
    clearPlayRange() {
      if (!activeRange) return
      activeRange = null
      notify()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    seek(next) {
      const clamped = Math.max(0, Math.min(duration, Number.isFinite(next) ? next : 0))
      const changed = Math.abs(clamped - time) > 1e-6
      time = clamped
      anchorTime = time
      anchorPerf = performance.now()
      if (activeRange && (time < activeRange.start - 1e-4 || time > activeRange.end + 1e-4)) {
        activeRange = null
      }
      if (changed) notify()
    },
    play() {
      if (playing || duration <= 0) return
      activeRange = null
      if (time >= duration - 0.01) time = 0
      playing = true
      anchorTime = time
      anchorPerf = performance.now()
      notify()
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(tick)
    },
    playRange(rawStart, rawEnd) {
      if (duration <= 0) return
      const start = Math.max(0, Math.min(duration, Number.isFinite(rawStart) ? rawStart : 0))
      const end = Math.max(start, Math.min(duration, Number.isFinite(rawEnd) ? rawEnd : duration))
      if (end - start < 1e-3) return
      activeRange = { start, end }
      if (time < start - 1e-4 || time >= end - 0.01) {
        time = start
      }
      playing = true
      anchorTime = time
      anchorPerf = performance.now()
      notify()
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(tick)
    },
    pause() {
      const hadRange = activeRange !== null
      if (!playing && !hadRange) return
      playing = false
      activeRange = null
      cancelAnimationFrame(frame)
      notify()
    },
    toggle() {
      if (playing) store.pause()
      else store.play()
    },
    setDuration(next) {
      duration = Math.max(0, next)
      if (duration <= 0 && (playing || activeRange !== null)) {
        playing = false
        activeRange = null
        cancelAnimationFrame(frame)
        time = 0
        anchorTime = 0
        notify()
        return
      }
      if (activeRange) {
        const clampedStart = Math.min(activeRange.start, duration)
        const clampedEnd = Math.min(activeRange.end, duration)
        if (clampedEnd - clampedStart < 1e-3) {
          activeRange = null
        } else {
          activeRange = { start: clampedStart, end: clampedEnd }
        }
      }
      if (time > duration) {
        if (playing) {
          playing = false
          activeRange = null
          cancelAnimationFrame(frame)
        }
        time = duration
        anchorTime = time
        anchorPerf = performance.now()
        notify()
      }
    },
  }
  return store
}
