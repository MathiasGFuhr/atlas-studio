import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { analyzeBeatGrid, BEAT_SAMPLE_RATE, type BeatGrid } from '../../../shared/musicIntelligence/beatGrid'
import { runFfmpegResult } from './ffmpeg'

const cache = new Map<string, Promise<BeatGrid | null>>()

/** Batidas do arquivo inteiro, no relógio dele. A mesma medida serve à timeline e à IA do Editor. */
export function measureMusicBeats(sourcePath: string): Promise<BeatGrid | null> {
  const stat = fs.statSync(sourcePath)
  const key = JSON.stringify([path.resolve(sourcePath), stat.size, stat.mtimeMs])
  const known = cache.get(key)
  if (known) return known
  const promise = decodeAndAnalyze(sourcePath)
  cache.set(key, promise)
  if (cache.size > 8) cache.delete(cache.keys().next().value!)
  promise.catch(() => cache.delete(key))
  return promise
}

async function decodeAndAnalyze(sourcePath: string): Promise<BeatGrid | null> {
  const raw = path.join(os.tmpdir(), `atlas-beats-${randomUUID()}.f32`)
  try {
    await runFfmpegResult(
      ['-y', '-i', sourcePath, '-vn', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(BEAT_SAMPLE_RATE), '-f', 'f32le', '-c:a', 'pcm_f32le', raw],
      { timeoutMs: 5 * 60_000, label: 'Editor · Batidas da música' },
    )
    const buffer = await fs.promises.readFile(raw)
    const pcm = new Float32Array(buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + (buffer.length >> 2) * 4))
    return await analyzeBeatGrid(pcm, () => new Promise((resolve) => setImmediate(resolve)))
  } finally {
    fs.rmSync(raw, { force: true })
  }
}
