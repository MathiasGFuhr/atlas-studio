import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { NeuralCinematographyKnowledge } from '../../../shared/neural/cinematography'
import { validateCinematographyKnowledge } from '../../../shared/neural/cinematography'
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { runFfmpegResult } from '../audio/ffmpeg'

/**
 * Impressão digital visual incremental (100% local, 0 tokens):
 * - SHA-256 exato dos bytes do arquivo para deduplicação instantânea;
 * - dHash perceptual 64-bit (grade 9x8 em escala de cinza via FFmpeg local, com fallback determinístico
 *   puro Node quando FFmpeg estiver indisponível ou em fixtures sintéticas) para detectar imagens
 *   redimensionadas, recomprimidas ou muito semelhantes e evitar reanálises externas redundantes.
 */

export interface ImageVisualFingerprint {
  filePath: string
  fileName: string
  bytes: number
  sha256: string
  perceptualHash: string
  perceptualMethod: 'ffmpeg_dhash_64' | 'byte_dhash_fallback'
}

export interface VisualAnalysisCacheEntry {
  sha256: string
  perceptualHash: string
  sourceFileName: string
  analyzedAt: string
  provider: 'codex' | 'claude' | 'antigravity'
  modelReportedTokens: number | null
  title: string
  category: string
  knowledge: NeuralCinematographyKnowledge
}

export interface VisualCacheLookupResult {
  hit: boolean
  matchKind: 'exact_sha256' | 'perceptual_similar' | 'none'
  similarityHamming: number
  entry: VisualAnalysisCacheEntry | null
}

const VISUAL_CACHE_PREFIX = 'atlas_neural:v1:cinema:visual_cache:'
const MAX_VISUAL_CACHE_ENTRIES = 400
export const EXACT_PERCEPTUAL_HAMMING_THRESHOLD = 2
export const SIMILAR_PERCEPTUAL_HAMMING_THRESHOLD = 8

function visualCacheKey(owner: string): string {
  return VISUAL_CACHE_PREFIX + encodeURIComponent(owner)
}

/** Calcula distância de Hamming entre dois hashes hexadecimais de 64 bits (16 chars hex). */
export function hammingDistanceHex64(hashA: string, hashB: string): number {
  if (!/^[a-f0-9]{16}$/i.test(hashA) || !/^[a-f0-9]{16}$/i.test(hashB)) return 64
  const a = BigInt('0x' + hashA.toLowerCase())
  const b = BigInt('0x' + hashB.toLowerCase())
  let xor = a ^ b
  let dist = 0
  while (xor > 0n) {
    dist += Number(xor & 1n)
    xor >>= 1n
  }
  return dist
}

/**
 * Calcula dHash 64-bit a partir de exatamente 72 bytes (9 colunas x 8 linhas em luminância 8-bit).
 * Cada bit i (0..63) vale 1 se pixel[row][col] < pixel[row][col + 1].
 */
export function computeDHashFromGrayscale9x8(pixels: Uint8Array): string {
  if (pixels.length < 72) {
    throw new Error('Grade grayscale 9x8 incompleta para dHash.')
  }
  let bits = 0n
  for (let row = 0; row < 8; row += 1) {
    const base = row * 9
    for (let col = 0; col < 8; col += 1) {
      bits <<= 1n
      if ((pixels[base + col] ?? 0) < (pixels[base + col + 1] ?? 0)) {
        bits |= 1n
      }
    }
  }
  return bits.toString(16).padStart(16, '0')
}

/** Fallback determinístico local para ambientes/testes sem decodificação FFmpeg válida. */
function computeFallbackPerceptualHash(buf: Buffer): string {
  if (buf.length === 0) return '0000000000000000'
  // Amostra 72 buckets uniformes ao longo dos bytes da imagem para gerar assinatura 64-bit estável.
  const grid = new Uint8Array(72)
  const stride = buf.length / 72
  for (let i = 0; i < 72; i += 1) {
    const start = Math.floor(i * stride)
    const end = Math.max(start + 1, Math.floor((i + 1) * stride))
    let sum = 0
    for (let j = start; j < end && j < buf.length; j += 1) {
      sum += buf[j]!
    }
    grid[i] = Math.round(sum / Math.max(1, end - start))
  }
  return computeDHashFromGrayscale9x8(grid)
}

async function computeFfmpegDHash64(filePath: string): Promise<string | null> {
  const tmpRaw = path.join(
    os.tmpdir(),
    `atlas-dhash-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.raw`,
  )
  try {
    const res = await runFfmpegResult(
      [
        '-y',
        '-v',
        'error',
        '-i',
        filePath,
        '-vf',
        'scale=9:8:flags=area,format=gray',
        '-frames:v',
        '1',
        '-f',
        'rawvideo',
        tmpRaw,
      ],
      { timeoutMs: 8_000 },
    )
    if (res.code !== 0 || !fs.existsSync(tmpRaw)) return null
    const raw = fs.readFileSync(tmpRaw)
    if (raw.length < 72) return null
    return computeDHashFromGrayscale9x8(new Uint8Array(raw.buffer, raw.byteOffset, 72))
  } catch {
    return null
  } finally {
    try {
      if (fs.existsSync(tmpRaw)) fs.unlinkSync(tmpRaw)
    } catch {
      /* ignore cleanup */
    }
  }
}

export async function computeImageVisualFingerprint(
  rawFilePath: string,
  opts?: { skipFfmpeg?: boolean },
): Promise<ImageVisualFingerprint> {
  const filePath = path.resolve(rawFilePath)
  const buf = fs.readFileSync(filePath)
  const sha256 = createHash('sha256').update(buf).digest('hex')
  let perceptualHash: string | null = null
  if (!opts?.skipFfmpeg && buf.length >= 64) {
    perceptualHash = await computeFfmpegDHash64(filePath)
  }
  if (perceptualHash) {
    return {
      filePath,
      fileName: path.basename(filePath),
      bytes: buf.length,
      sha256,
      perceptualHash,
      perceptualMethod: 'ffmpeg_dhash_64',
    }
  }
  return {
    filePath,
    fileName: path.basename(filePath),
    bytes: buf.length,
    sha256,
    perceptualHash: computeFallbackPerceptualHash(buf),
    perceptualMethod: 'byte_dhash_fallback',
  }
}

export function readVisualAnalysisCache(owner: string): VisualAnalysisCacheEntry[] {
  try {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(visualCacheKey(owner))
    if (typeof row?.value !== 'string') return []
    const parsed = JSON.parse(row.value) as unknown
    if (!Array.isArray(parsed)) return []
    const out: VisualAnalysisCacheEntry[] = []
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Partial<VisualAnalysisCacheEntry>
      const knowledge = validateCinematographyKnowledge(rec.knowledge)
      if (
        !knowledge ||
        typeof rec.sha256 !== 'string' ||
        !/^[a-f0-9]{64}$/.test(rec.sha256) ||
        typeof rec.perceptualHash !== 'string' ||
        !/^[a-f0-9]{16}$/.test(rec.perceptualHash) ||
        typeof rec.title !== 'string' ||
        typeof rec.category !== 'string'
      ) {
        continue
      }
      out.push({
        sha256: rec.sha256,
        perceptualHash: rec.perceptualHash,
        sourceFileName: typeof rec.sourceFileName === 'string' ? rec.sourceFileName : 'imagem',
        analyzedAt: typeof rec.analyzedAt === 'string' ? rec.analyzedAt : new Date().toISOString(),
        provider:
          rec.provider === 'codex' || rec.provider === 'claude' || rec.provider === 'antigravity'
            ? rec.provider
            : 'codex',
        modelReportedTokens:
          typeof rec.modelReportedTokens === 'number' && Number.isSafeInteger(rec.modelReportedTokens)
            ? rec.modelReportedTokens
            : null,
        title: rec.title,
        category: rec.category,
        knowledge,
      })
    }
    return out
  } catch {
    return []
  }
}

export function writeVisualAnalysisCache(owner: string, entries: VisualAnalysisCacheEntry[]): void {
  const deduped: VisualAnalysisCacheEntry[] = []
  const seen = new Set<string>()
  for (const entry of entries) {
    if (seen.has(entry.sha256)) continue
    seen.add(entry.sha256)
    deduped.push(entry)
    if (deduped.length >= MAX_VISUAL_CACHE_ENTRIES) break
  }
  const db = getDb()
  db.prepare(
    'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(visualCacheKey(owner), JSON.stringify(deduped))
  if (!requestDatabasePersistSoon()) db.persist()
}

export function upsertVisualAnalysisCacheEntry(owner: string, entry: VisualAnalysisCacheEntry): void {
  const current = readVisualAnalysisCache(owner).filter((item) => item.sha256 !== entry.sha256)
  writeVisualAnalysisCache(owner, [entry, ...current])
}

export function lookupVisualAnalysisCache(
  owner: string,
  fp: Pick<ImageVisualFingerprint, 'sha256' | 'perceptualHash'>,
  opts?: { allowPerceptualMatch?: boolean; perceptualThreshold?: number },
): VisualCacheLookupResult {
  const entries = readVisualAnalysisCache(owner)
  const exact = entries.find((item) => item.sha256 === fp.sha256)
  if (exact) {
    return { hit: true, matchKind: 'exact_sha256', similarityHamming: 0, entry: exact }
  }
  if (opts?.allowPerceptualMatch === false) {
    return { hit: false, matchKind: 'none', similarityHamming: 64, entry: null }
  }
  const threshold = opts?.perceptualThreshold ?? SIMILAR_PERCEPTUAL_HAMMING_THRESHOLD
  let bestEntry: VisualAnalysisCacheEntry | null = null
  let bestDist = 65
  for (const item of entries) {
    const dist = hammingDistanceHex64(fp.perceptualHash, item.perceptualHash)
    if (dist <= threshold && dist < bestDist) {
      bestDist = dist
      bestEntry = item
    }
  }
  if (bestEntry) {
    return {
      hit: true,
      matchKind: bestDist <= EXACT_PERCEPTUAL_HAMMING_THRESHOLD ? 'exact_sha256' : 'perceptual_similar',
      similarityHamming: bestDist,
      entry: bestEntry,
    }
  }
  return { hit: false, matchKind: 'none', similarityHamming: 64, entry: null }
}
