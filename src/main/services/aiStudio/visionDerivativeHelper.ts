import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { runFfmpegResult } from '../audio/ffmpeg'

export interface VisionDerivativeOptions {
  /** Diretório de cache reutilizável para derivados leves de inspeção visual da IA (nunca altera originais). */
  cacheDir: string
  /** Maior lado em pixels do derivado JPEG de visão (padrão: 1280 px para QC, 1440 px para Bíblia Visual P06). */
  maxLongEdgePx?: number
  /** Qualidade MJPEG do FFmpeg (`2` ≈ Q92, `4` ≈ Q86, `5` ≈ Q83). Padrão: `4`. */
  qscale?: number
  /** Arquivos já menores que este limiar (em bytes) e em JPEG/WebP são reutilizados diretamente sem conversão. */
  minBytesToOptimize?: number
}

export interface VisionDerivativeResult {
  originalPath: string
  visionPath: string
  usedDerivative: boolean
  originalBytes: number
  visionBytes: number
  cacheHit: boolean
}

const DEFAULT_MAX_LONG_EDGE_PX = 1280
const DEFAULT_QSCALE = 4
const DEFAULT_MIN_BYTES_TO_OPTIMIZE = 280 * 1024

function sha256ShortFile(filePath: string): { sha16: string; bytes: number } {
  const buf = fs.readFileSync(filePath)
  const sha16 = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16)
  return { sha16, bytes: buf.length }
}

/**
 * Gera (e faz cache por hash SHA-256) um derivado JPEG leve somente para envio à visão multimodal
 * dos modelos de IA (P06 Bíblia Visual e QC Visual de referências/frames), preservando 100% os
 * arquivos originais soberanos em disco e para o Google Flow.
 *
 * - Reduz payloads típicos de 15–20 MB (PNGs sem compressão) para ~0,7–1,4 MB em JPEG nítido (1280–1440 px).
 * - Faz cache por conteúdo: cada prancha oficial é convertida 1 única vez por produção (< 1 ms nos usos seguintes).
 * - Fail-safe: se o FFmpeg falhar ou não estiver disponível, devolve o arquivo original intacto.
 */
export async function prepareVisionImageDerivative(
  originalPath: string,
  opts: VisionDerivativeOptions,
): Promise<VisionDerivativeResult> {
  const resolvedOriginal = path.resolve(originalPath)
  if (!fs.existsSync(resolvedOriginal)) {
    return {
      originalPath: resolvedOriginal,
      visionPath: resolvedOriginal,
      usedDerivative: false,
      originalBytes: 0,
      visionBytes: 0,
      cacheHit: false,
    }
  }

  const stat = fs.statSync(resolvedOriginal)
  const originalBytes = stat.size
  const ext = path.extname(resolvedOriginal).toLowerCase()
  const maxLongEdgePx = Math.max(640, Math.min(2048, Math.round(opts.maxLongEdgePx ?? DEFAULT_MAX_LONG_EDGE_PX)))
  const qscale = Math.max(2, Math.min(8, Math.round(opts.qscale ?? DEFAULT_QSCALE)))
  const minBytes = Math.max(16 * 1024, Math.round(opts.minBytesToOptimize ?? DEFAULT_MIN_BYTES_TO_OPTIMIZE))

  // Em testes unitários com PNGs sintéticos minúsculos ou JPEGs/WebPs já compactos, evita spawn desnecessário
  const alreadyCompactFormat = ext === '.jpg' || ext === '.jpeg' || ext === '.webp'
  if (
    originalBytes <= minBytes &&
    (alreadyCompactFormat || (process.env.VITEST === 'true' && originalBytes < 64 * 1024))
  ) {
    return {
      originalPath: resolvedOriginal,
      visionPath: resolvedOriginal,
      usedDerivative: false,
      originalBytes,
      visionBytes: originalBytes,
      cacheHit: false,
    }
  }

  // Também pula PNG muito pequeno (< 160 KB) porque já é leve para visão
  if (originalBytes <= 160 * 1024) {
    return {
      originalPath: resolvedOriginal,
      visionPath: resolvedOriginal,
      usedDerivative: false,
      originalBytes,
      visionBytes: originalBytes,
      cacheHit: false,
    }
  }

  try {
    const { sha16 } = sha256ShortFile(resolvedOriginal)
    const cacheDir = path.resolve(opts.cacheDir)
    fs.mkdirSync(cacheDir, { recursive: true })
    const outPath = path.join(cacheDir, `${sha16}_e${maxLongEdgePx}_q${qscale}.jpg`)

    if (fs.existsSync(outPath)) {
      const cachedStat = fs.statSync(outPath)
      if (cachedStat.size > 0 && cachedStat.size < originalBytes) {
        return {
          originalPath: resolvedOriginal,
          visionPath: outPath,
          usedDerivative: true,
          originalBytes,
          visionBytes: cachedStat.size,
          cacheHit: true,
        }
      }
    }

    const tmpOut = `${outPath}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp.jpg`
    const scaleFilter = `scale='min(${maxLongEdgePx},iw)':'min(${maxLongEdgePx},ih)':force_original_aspect_ratio=decrease:flags=lanczos`
    const res = await runFfmpegResult(
      ['-y', '-i', resolvedOriginal, '-vf', scaleFilter, '-frames:v', '1', '-q:v', String(qscale), tmpOut],
      { timeoutMs: 25_000 },
    )

    if (res.code === 0 && fs.existsSync(tmpOut)) {
      const tmpStat = fs.statSync(tmpOut)
      if (tmpStat.size > 0 && tmpStat.size < originalBytes) {
        try {
          fs.renameSync(tmpOut, outPath)
        } catch {
          fs.copyFileSync(tmpOut, outPath)
          try {
            fs.unlinkSync(tmpOut)
          } catch {
            /* ignore */
          }
        }
        return {
          originalPath: resolvedOriginal,
          visionPath: outPath,
          usedDerivative: true,
          originalBytes,
          visionBytes: tmpStat.size,
          cacheHit: false,
        }
      }
    }

    if (fs.existsSync(tmpOut)) {
      try {
        fs.unlinkSync(tmpOut)
      } catch {
        /* ignore */
      }
    }
  } catch {
    /* fail-safe: devolve original intacto */
  }

  return {
    originalPath: resolvedOriginal,
    visionPath: resolvedOriginal,
    usedDerivative: false,
    originalBytes,
    visionBytes: originalBytes,
    cacheHit: false,
  }
}

/**
 * Converte em lotes paralelos controlados (até 4 por vez) um conjunto de imagens para derivados leves de visão.
 */
export async function prepareVisionImageBatch(
  originalPaths: string[],
  opts: VisionDerivativeOptions,
): Promise<VisionDerivativeResult[]> {
  const results: VisionDerivativeResult[] = new Array(originalPaths.length)
  const chunkSize = 4
  for (let i = 0; i < originalPaths.length; i += chunkSize) {
    const slice = originalPaths.slice(i, i + chunkSize)
    const batchOut = await Promise.all(slice.map((p) => prepareVisionImageDerivative(p, opts)))
    for (let j = 0; j < batchOut.length; j += 1) {
      results[i + j] = batchOut[j]!
    }
  }
  return results
}
