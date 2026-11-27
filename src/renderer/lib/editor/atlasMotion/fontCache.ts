import { AtlasMotion } from '@shared/editor/atlasMotion'

const loadedSpecs = new Set<string>()
const inflightSpecs = new Map<string, Promise<void>>()
const listeners = new Set<() => void>()

function notify() {
  AtlasMotion.clearMeasurementCache()
  for (const fn of listeners) {
    try {
      fn()
    } catch {
      /* ignore */
    }
  }
}

export function ensureMotionFontLoaded(fontFamily: string | null | undefined): Promise<void> {
  const family = (fontFamily ?? '').trim()
  if (!family || typeof document === 'undefined' || !document.fonts?.load) {
    return Promise.resolve()
  }
  const spec = `700 48px ${family}`
  if (loadedSpecs.has(spec)) return Promise.resolve()
  const existing = inflightSpecs.get(spec)
  if (existing) return existing

  const task = Promise.all([
    document.fonts.load(`400 48px ${family}`).catch(() => []),
    document.fonts.load(`700 48px ${family}`).catch(() => []),
    document.fonts.load(`italic 400 48px ${family}`).catch(() => []),
  ])
    .then(() => {
      loadedSpecs.add(spec)
      notify()
    })
    .finally(() => {
      inflightSpecs.delete(spec)
    })

  inflightSpecs.set(spec, task)
  return task
}

export function onMotionFontsUpdated(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function disposeMotionFontCache(): void {
  inflightSpecs.clear()
  listeners.clear()
}
