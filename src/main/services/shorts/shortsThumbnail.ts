import { centeredShortLogo } from '../../../shared/shortsLogo'
import fs from 'node:fs'
import path from 'node:path'
import type { ShortsClip, ShortsJob } from '../../../shared/shorts'
import { clipPosterSeekSeconds } from '../../../shared/shorts'
import { getUserDataPath } from '../../paths'
import { toAtlasMediaUrl } from '../media/atlasMediaProtocol'
import { extractVideoThumbnail } from '../media/ffmpegVideo'

export function shortsJobCacheDir(jobId: string): string {
  return path.join(getUserDataPath(), 'shorts', jobId)
}

export function shortsThumbnailFile(jobId: string): string {
  return path.join(shortsJobCacheDir(jobId), 'thumb.jpg')
}

export function shortsClipPosterFile(jobId: string, clipId: string, atSeconds: number): string {
  const stamp = Math.round(Math.max(0, atSeconds) * 1000)
  return path.join(shortsJobCacheDir(jobId), 'posters', `${clipId}-${stamp}.jpg`)
}

export function presentShortsJob(job: ShortsJob): ShortsJob {
  const thumb = shortsThumbnailFile(job.id)
  const logoPath = job.logoSettings?.imagePath
  return {
    ...job,
    ...(job.logoSettings?{logoSettings:centeredShortLogo(job.logoSettings)}:{}),
    sourceExists: fs.existsSync(job.sourcePath),
    thumbnailUrl: fs.existsSync(thumb) ? toAtlasMediaUrl(thumb) : null,
    logoUrl: logoPath && fs.existsSync(logoPath) ? toAtlasMediaUrl(logoPath) : null,
    clips: job.clips.map((clip) => {
      const poster = shortsClipPosterFile(job.id, clip.id, clipPosterSeekSeconds(clip))
      return {
        ...clip,
        posterUrl: fs.existsSync(poster) ? toAtlasMediaUrl(poster) : null,
      }
    }),
  }
}

export async function ensureShortsThumbnail(job: ShortsJob): Promise<string | null> {
  const thumb = shortsThumbnailFile(job.id)
  if (fs.existsSync(thumb)) return toAtlasMediaUrl(thumb)
  if (!fs.existsSync(job.sourcePath)) return null
  const at = thumbnailSeekSeconds(job)
  try {
    await extractVideoThumbnail({ sourcePath: job.sourcePath, outputPath: thumb, atSeconds: at })
  } catch {
    if (at > 0) {
      try {
        await extractVideoThumbnail({ sourcePath: job.sourcePath, outputPath: thumb, atSeconds: 0 })
      } catch {
        return null
      }
    } else {
      return null
    }
  }
  return fs.existsSync(thumb) ? toAtlasMediaUrl(thumb) : null
}

const POSTER_FAILURE_COOLDOWN_MS = 60_000
const failedPosterAttempts = new Map<string, number>()

function cleanupStaleClipPosters(jobId: string, clipId: string, keepFilePath: string): void {
  const postersDir = path.join(shortsJobCacheDir(jobId), 'posters')
  if (!fs.existsSync(postersDir)) return
  const prefix = `${clipId}-`
  const keepName = path.basename(keepFilePath).toLowerCase()
  try {
    for (const entry of fs.readdirSync(postersDir)) {
      if (!entry.startsWith(prefix) || !entry.toLowerCase().endsWith('.jpg')) continue
      if (entry.toLowerCase() === keepName) continue
      fs.rmSync(path.join(postersDir, entry), { force: true })
    }
  } catch {
    /* limpeza best-effort */
  }
}

export async function ensureShortsClipPoster(job: ShortsJob, clip: ShortsClip): Promise<string | null> {
  if (!clip.id || !fs.existsSync(job.sourcePath)) return null
  const at = clipPosterSeekSeconds(clip)
  const output = shortsClipPosterFile(job.id, clip.id, at)
  if (fs.existsSync(output)) return toAtlasMediaUrl(output)

  const attemptKey = `${job.id}:${clip.id}:${Math.round(Math.max(0, at) * 1000)}`
  const lastFailedAt = failedPosterAttempts.get(attemptKey)
  if (lastFailedAt != null && Date.now() - lastFailedAt < POSTER_FAILURE_COOLDOWN_MS) {
    return null
  }

  try {
    await extractVideoThumbnail({ sourcePath: job.sourcePath, outputPath: output, atSeconds: at })
  } catch {
    try {
      await extractVideoThumbnail({ sourcePath: job.sourcePath, outputPath: output, atSeconds: clip.start })
    } catch {
      failedPosterAttempts.set(attemptKey, Date.now())
      return null
    }
  }
  if (fs.existsSync(output)) {
    failedPosterAttempts.delete(attemptKey)
    cleanupStaleClipPosters(job.id, clip.id, output)
    return toAtlasMediaUrl(output)
  }
  failedPosterAttempts.set(attemptKey, Date.now())
  return null
}

export async function ensureShortsClipPosters(job: ShortsJob): Promise<void> {
  for (const clip of job.clips) {
    await ensureShortsClipPoster(job, clip)
  }
}

function thumbnailSeekSeconds(job: ShortsJob): number {
  const firstClip = job.clips[0]
  if (firstClip && Number.isFinite(firstClip.start) && firstClip.start > 0.2) {
    return firstClip.start
  }
  const duration = job.probe?.duration ?? 0
  if (duration > 6) return Math.min(3, duration / 4)
  if (duration > 1) return Math.min(1, duration / 3)
  return 0
}
