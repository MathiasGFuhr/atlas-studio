import {
  AtlasMotion,
  defaultPropertiesForModel,
  ensureMotionModelLoaded,
  motionModelMetaById,
  normalizeMotionProperties,
  releaseCanvasMemory,
  type AtlasMotionProperties,
} from '@shared/editor/atlasMotion'
import { ensureMotionFontLoaded } from './fontCache'

const THUMB_WIDTH = 320
const THUMB_HEIGHT = 180
const MAX_CACHED_THUMBS = 180
const MAX_RENDERS_PER_FRAME = 2

type QueueJob = {
  key: string
  templateId: string
  props: AtlasMotionProperties
  callbacks: Set<(url: string) => void>
}

const thumbCache = new Map<string, string>()
const pendingJobs = new Map<string, QueueJob>()
const jobQueue: string[] = []
let sharedCanvas: HTMLCanvasElement | null = null
let sharedCtx: CanvasRenderingContext2D | null = null
let rafId = 0

function getSharedContext(): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null
  if (!sharedCanvas) {
    sharedCanvas = document.createElement('canvas')
    sharedCanvas.width = THUMB_WIDTH
    sharedCanvas.height = THUMB_HEIGHT
    sharedCtx = sharedCanvas.getContext('2d', { alpha: true })
  }
  return sharedCtx
}

function touchCache(key: string, url: string) {
  if (thumbCache.has(key)) {
    thumbCache.delete(key)
  }
  thumbCache.set(key, url)
  while (thumbCache.size > MAX_CACHED_THUMBS) {
    const oldestKey = thumbCache.keys().next().value
    if (oldestKey === undefined) break
    const oldUrl = thumbCache.get(oldestKey)
    thumbCache.delete(oldestKey)
    if (oldUrl && oldUrl.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(oldUrl)
      } catch {
        /* ignore */
      }
    }
  }
}

export function buildThumbCacheKey(
  templateId: string,
  customProps?: Partial<AtlasMotionProperties> | null,
): string {
  if (!customProps) return templateId
  return `${templateId}|${customProps.title ?? ''}|${customProps.titleColor ?? ''}|${customProps.accent ?? ''}|${customProps.font ?? ''}`
}

export function getCachedMotionThumbnail(key: string): string | null {
  const hit = thumbCache.get(key)
  if (!hit) return null
  touchCache(key, hit)
  return hit
}

function scheduleDrain() {
  if (rafId || jobQueue.length === 0) return
  rafId = requestAnimationFrame(() => {
    rafId = 0
    void drainBatch()
  })
}

async function drainBatch() {
  let rendered = 0
  while (rendered < MAX_RENDERS_PER_FRAME && jobQueue.length > 0) {
    const key = jobQueue.shift()!
    const job = pendingJobs.get(key)
    if (!job) continue
    pendingJobs.delete(key)
    if (job.callbacks.size === 0) continue

    const cached = thumbCache.get(key)
    if (cached) {
      for (const cb of job.callbacks) cb(cached)
      continue
    }

    const ok = await ensureMotionModelLoaded(job.templateId)
    if (!ok) continue
    if (job.props.font) {
      await ensureMotionFontLoaded(job.props.font)
    }

    const ctx = getSharedContext()
    if (!ctx || !sharedCanvas) continue

    const sampleTime = Math.max(0.15, job.props.duration * 0.58)
    AtlasMotion.renderAt(ctx, job.templateId, job.props, sampleTime)
    const dataUrl = sharedCanvas.toDataURL('image/png')
    touchCache(key, dataUrl)
    for (const cb of job.callbacks) {
      try {
        cb(dataUrl)
      } catch {
        /* ignore */
      }
    }
    rendered += 1
  }

  if (jobQueue.length > 0) {
    scheduleDrain()
  }
}

export function requestMotionThumbnail(
  templateId: string,
  customProps: Partial<AtlasMotionProperties> | null | undefined,
  onReady: (url: string) => void,
): () => void {
  const key = buildThumbCacheKey(templateId, customProps)
  const hit = getCachedMotionThumbnail(key)
  if (hit) {
    onReady(hit)
    return () => undefined
  }

  const meta = motionModelMetaById(templateId)
  if (!meta) return () => undefined
  const base = defaultPropertiesForModel(meta.options)
  const props = customProps ? normalizeMotionProperties(customProps, base) : base

  let job = pendingJobs.get(key)
  if (!job) {
    job = {
      key,
      templateId,
      props,
      callbacks: new Set([onReady]),
    }
    pendingJobs.set(key, job)
    jobQueue.push(key)
    scheduleDrain()
  } else {
    job.callbacks.add(onReady)
  }

  return () => {
    const active = pendingJobs.get(key)
    if (!active) return
    active.callbacks.delete(onReady)
    if (active.callbacks.size === 0) {
      pendingJobs.delete(key)
    }
  }
}

export function disposeMotionThumbnailCache(): void {
  if (rafId) {
    cancelAnimationFrame(rafId)
    rafId = 0
  }
  jobQueue.length = 0
  pendingJobs.clear()
  for (const url of thumbCache.values()) {
    if (url.startsWith('blob:')) {
      try {
        URL.revokeObjectURL(url)
      } catch {
        /* ignore */
      }
    }
  }
  thumbCache.clear()
  if (sharedCanvas) {
    releaseCanvasMemory(sharedCanvas)
    sharedCanvas = null
    sharedCtx = null
  }
}
