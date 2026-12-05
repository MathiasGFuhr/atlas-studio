import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { runFfmpegResult } from '../audio/ffmpeg'
import { resolveSafeProjectPath, toProjectRelativePath } from './projectWorkspaceLayout'

export const REFERENCE_TRANSPORT_ALGORITHM_VERSION = 'atlas-cdp-lanczos-jpeg-v1.1.0'
export const DEFAULT_CDP_TRANSPORT_THRESHOLD_BYTES = 4 * 1024 * 1024
export const DEFAULT_PROVIDER_MAX_REFERENCE_BYTES = 25 * 1024 * 1024

export type ReferenceVisualComplexityPreset =
  | 'standard'
  | 'high_detail_character_sheet'
  | 'fine_tattoo_or_architecture'
  | 'custom'

export interface ReferenceTransportDimensions {
  width: number | null
  height: number | null
  format: string
  bytes: number
}

export interface ReferenceTransportConfig {
  /** Complexidade visual da referência para ajustar resolução de transporte automaticamente. */
  visualComplexity?: ReferenceVisualComplexityPreset
  /** Borda maior máxima (px) do derivado JPEG de transporte quando `visualComplexity === 'custom'` ou override explícito. */
  maxLongEdgePx?: number
  /** Limiar (bytes) acima do qual um derivado JPEG de transporte é gerado para evitar timeout CDP. */
  optimizeThresholdBytes?: number
  /** Limite máximo aceito pelo provedor (bytes). */
  providerMaxBytes?: number
  /** Escala de qualidade MJPEG do FFmpeg (`1` = máxima, `2` ≈ JPEG Q92, `5` ≈ Q85). */
  ffmpegQscale?: number
}

export interface ReferenceTransportAuditRecord {
  sourceRefId: string
  algorithmVersion: string
  sovereignOriginalPreserved: true
  originalFilePath: string
  originalFileName: string
  originalSha256: string
  originalDimensions: ReferenceTransportDimensions
  derivativeGenerated: boolean
  derivativeFilePath: string | null
  derivativeRelativePath: string | null
  derivativeSha256: string | null
  derivativeDimensions: ReferenceTransportDimensions | null
  compressionQuality: {
    mode: 'lossless_original' | 'ffmpeg_mjpeg_lanczos'
    visualComplexity: ReferenceVisualComplexityPreset
    targetMaxLongEdgePx: number
    ffmpegQscale: number | null
    estimatedJpegQualityPercent: number | null
  }
  dispatchedToProvider: {
    filePath: string
    fileName: string
    sha256: string
    bytes: number
    mimeType: string
    usedDerivative: boolean
  }
}

export function extractBinaryImageDimensions(buf: Buffer): {
  width: number | null
  height: number | null
  format: string
} {
  // PNG: 8-byte signature + 4-byte length + 'IHDR' + 4-byte width + 4-byte height
  if (
    buf.length >= 24 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return {
      width: buf.readUInt32BE(16),
      height: buf.readUInt32BE(20),
      format: 'png',
    }
  }

  // JPEG: scan SOF0/SOF1/SOF2 markers
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) {
        offset += 1
        continue
      }
      const marker = buf[offset + 1]!
      if (marker === 0xff) {
        offset += 1
        continue
      }
      if (marker === 0xd8 || marker === 0xd9 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2
        continue
      }
      if (offset + 4 >= buf.length) break
      const segLen = buf.readUInt16BE(offset + 2)
      if (segLen < 2) break
      if (
        (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) &&
        offset + 9 <= buf.length
      ) {
        return {
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7),
          format: 'jpeg',
        }
      }
      offset += 2 + segLen
    }
    return { width: null, height: null, format: 'jpeg' }
  }

  // WebP: RIFF....WEBP
  if (
    buf.length >= 30 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    const chunkTag = buf.subarray(12, 16).toString('ascii')
    if (chunkTag === 'VP8X' && buf.length >= 30) {
      const w = 1 + buf.readUIntLE(24, 3)
      const h = 1 + buf.readUIntLE(27, 3)
      return { width: w, height: h, format: 'webp' }
    }
    if (chunkTag === 'VP8 ' && buf.length >= 30) {
      const w = buf.readUInt16LE(26) & 0x3fff
      const h = buf.readUInt16LE(28) & 0x3fff
      return { width: w, height: h, format: 'webp' }
    }
    if (chunkTag === 'VP8L' && buf.length >= 25) {
      const bits = buf.readUInt32LE(21)
      const w = (bits & 0x3fff) + 1
      const h = ((bits >> 14) & 0x3fff) + 1
      return { width: w, height: h, format: 'webp' }
    }
    return { width: null, height: null, format: 'webp' }
  }

  return { width: null, height: null, format: 'unknown' }
}

export function resolveTargetTransportLongEdgePx(
  config?: ReferenceTransportConfig,
  nodeKind?: string,
): { preset: ReferenceVisualComplexityPreset; maxLongEdgePx: number; qscale: number } {
  const inferredPreset: ReferenceVisualComplexityPreset =
    config?.visualComplexity ??
    (nodeKind === 'singer_character_sheet' || nodeKind === 'band_ensemble'
      ? 'high_detail_character_sheet'
      : nodeKind === 'primary_architecture' || nodeKind === 'complementary_architecture'
        ? 'fine_tattoo_or_architecture'
        : 'standard')

  const defaultEdgeByPreset: Record<ReferenceVisualComplexityPreset, number> = {
    standard: 2048,
    high_detail_character_sheet: 2560,
    fine_tattoo_or_architecture: 2560,
    custom: 2048,
  }

  const rawEdge = config?.maxLongEdgePx ?? defaultEdgeByPreset[inferredPreset]
  const clampedEdge = Math.max(768, Math.min(4096, Math.round(rawEdge)))
  const rawQscale = config?.ffmpegQscale ?? 2
  const clampedQscale = Math.max(1, Math.min(10, Math.round(rawQscale)))

  return {
    preset: inferredPreset,
    maxLongEdgePx: clampedEdge,
    qscale: clampedQscale,
  }
}

function estimateJpegQualityFromQscale(qscale: number): number {
  const table: Record<number, number> = {
    1: 96,
    2: 92,
    3: 89,
    4: 86,
    5: 83,
    6: 80,
    7: 77,
    8: 75,
    9: 72,
    10: 70,
  }
  return table[qscale] ?? 90
}

function mimeFromFormatOrExt(format: string, filePath: string): string {
  if (format === 'png') return 'image/png'
  if (format === 'jpeg') return 'image/jpeg'
  if (format === 'webp') return 'image/webp'
  const ext = path.extname(filePath).toLowerCase()
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg'
  if (ext === '.webp') return 'image/webp'
  return 'image/png'
}

/**
 * Prepara de forma ASSÍNCRONA (sem `spawnSync`, nunca bloqueando a thread principal do Electron)
 * o arquivo de transporte para o provedor externo (ex.: Google Flow via FlowPilot CDP):
 * - Preserva 100% intacto o PNG original em qualidade máxima como referência soberana.
 * - Gera derivado JPEG em `_upload_cache/` apenas quando o arquivo excede `optimizeThresholdBytes` ou `providerMaxBytes`.
 * - Registra auditoria criptográfica completa (hashes, dimensões, qualidade, versão do algoritmo e arquivo enviado).
 */
export async function prepareAuditedReferenceTransport(input: {
  sourceRefId: string
  sourceNodeKind?: string
  canonicalPath: string
  expectedCanonicalSha256?: string | null
  projectRootDir: string
  transportConfig?: ReferenceTransportConfig
}): Promise<ReferenceTransportAuditRecord> {
  const resolvedCanonical = path.resolve(input.canonicalPath)
  const originalBuf = await fs.promises.readFile(resolvedCanonical)
  const originalSha256 = crypto.createHash('sha256').update(originalBuf).digest('hex')

  if (input.expectedCanonicalSha256 && originalSha256 !== input.expectedCanonicalSha256) {
    throw new Error(
      `UPSTREAM_SOURCE_HASH_MISMATCH: O arquivo soberano "${path.basename(resolvedCanonical)}" (${input.sourceRefId}) divergiu do hash registrado (${input.expectedCanonicalSha256.slice(0, 12)} vs ${originalSha256.slice(0, 12)}).`,
    )
  }

  const origDims = extractBinaryImageDimensions(originalBuf)
  const originalDimensions: ReferenceTransportDimensions = {
    width: origDims.width,
    height: origDims.height,
    format: origDims.format,
    bytes: originalBuf.length,
  }

  const { preset, maxLongEdgePx, qscale } = resolveTargetTransportLongEdgePx(
    input.transportConfig,
    input.sourceNodeKind,
  )
  const thresholdBytes =
    input.transportConfig?.optimizeThresholdBytes ?? DEFAULT_CDP_TRANSPORT_THRESHOLD_BYTES
  const providerMaxBytes =
    input.transportConfig?.providerMaxBytes ?? DEFAULT_PROVIDER_MAX_REFERENCE_BYTES
  const effectiveThreshold = Math.min(thresholdBytes, providerMaxBytes)

  if (originalBuf.length <= effectiveThreshold) {
    // Invariante 5: arquivos já versionados (_v1, _v2) ou com sufixo de hash (-42e8a51b) mantêm o nome exato
    // (preservando 100% de reutilização remota no Google Flow). Arquivos sem versão/hash no basename recebem
    // alias lossless com hash de conteúdo em _upload_cache/ para distinguir versões distintas de mesmo nome.
    const parsedOrig = path.parse(resolvedCanonical)
    const hasVersionOrHashSuffix = /(?:_v\d+|[-_](?:h)?[0-9a-f]{8,16})$/i.test(parsedOrig.name)
    let dispatchedPath = resolvedCanonical
    let dispatchedName = path.basename(resolvedCanonical)
    if (!hasVersionOrHashSuffix) {
      const baseClean = parsedOrig.name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'ref'
      const extClean = parsedOrig.ext || (origDims.format === 'jpeg' ? '.jpg' : origDims.format === 'webp' ? '.webp' : '.png')
      const versionedFileName = `${baseClean}_h${originalSha256.slice(0, 12)}${extClean}`
      const relVersioned = path.join('04_Referencias', 'generated', '_upload_cache', versionedFileName)
      const absVersioned = resolveSafeProjectPath(input.projectRootDir, relVersioned)
      await fs.promises.mkdir(path.dirname(absVersioned), { recursive: true })
      let reuseStaged = false
      try {
        const st = await fs.promises.stat(absVersioned)
        if (st.isFile() && st.size === originalBuf.length) {
          reuseStaged = true
        }
      } catch {
        reuseStaged = false
      }
      if (!reuseStaged) {
        try {
          await fs.promises.rm(absVersioned, { force: true })
          await fs.promises.link(resolvedCanonical, absVersioned)
        } catch {
          await fs.promises.writeFile(absVersioned, originalBuf)
        }
      }
      dispatchedPath = absVersioned
      dispatchedName = versionedFileName
    }
    return {
      sourceRefId: input.sourceRefId,
      algorithmVersion: REFERENCE_TRANSPORT_ALGORITHM_VERSION,
      sovereignOriginalPreserved: true,
      originalFilePath: resolvedCanonical,
      originalFileName: path.basename(resolvedCanonical),
      originalSha256,
      originalDimensions,
      derivativeGenerated: false,
      derivativeFilePath: null,
      derivativeRelativePath: null,
      derivativeSha256: null,
      derivativeDimensions: null,
      compressionQuality: {
        mode: 'lossless_original',
        visualComplexity: preset,
        targetMaxLongEdgePx: maxLongEdgePx,
        ffmpegQscale: null,
        estimatedJpegQualityPercent: null,
      },
      dispatchedToProvider: {
        filePath: dispatchedPath,
        fileName: dispatchedName,
        sha256: originalSha256,
        bytes: originalBuf.length,
        mimeType: mimeFromFormatOrExt(origDims.format, dispatchedPath),
        usedDerivative: false,
      },
    }
  }

  const baseClean = path.parse(resolvedCanonical).name.replace(/[^a-zA-Z0-9_-]/g, '_')
  const cacheFileName = `${baseClean}_${originalSha256.slice(0, 12)}_${maxLongEdgePx}px_q${qscale}.jpg`
  const relDerivative = path.join('04_Referencias', 'generated', '_upload_cache', cacheFileName)
  const absDerivative = resolveSafeProjectPath(input.projectRootDir, relDerivative)
  await fs.promises.mkdir(path.dirname(absDerivative), { recursive: true })

  let needEncode = true
  try {
    const stat = await fs.promises.stat(absDerivative)
    if (stat.isFile() && stat.size > 0) {
      needEncode = false
    }
  } catch {
    needEncode = true
  }

  if (needEncode) {
    const scaleExpr =
      origDims.width && origDims.height && origDims.height > origDims.width
        ? `scale=-2:'min(${maxLongEdgePx},ih)':flags=lanczos`
        : `scale='min(${maxLongEdgePx},iw)':-2:flags=lanczos`

    try {
      await runFfmpegResult(
        [
          '-y',
          '-i',
          resolvedCanonical,
          '-vf',
          scaleExpr,
          '-q:v',
          String(qscale),
          '-frames:v',
          '1',
          absDerivative,
        ],
        {
          timeoutMs: 45_000,
          timeoutMessage: 'Tempo limite excedido gerando derivado JPEG de transporte.',
          failMessage: 'Falha ao gerar derivado JPEG de transporte.',
        },
      )
    } catch {
      // Fallback seguro: se FFmpeg não estiver disponível e o arquivo couber no limite absoluto do provedor, envia o original intacto
      if (originalBuf.length <= providerMaxBytes) {
        return {
          sourceRefId: input.sourceRefId,
          algorithmVersion: REFERENCE_TRANSPORT_ALGORITHM_VERSION,
          sovereignOriginalPreserved: true,
          originalFilePath: resolvedCanonical,
          originalFileName: path.basename(resolvedCanonical),
          originalSha256,
          originalDimensions,
          derivativeGenerated: false,
          derivativeFilePath: null,
          derivativeRelativePath: null,
          derivativeSha256: null,
          derivativeDimensions: null,
          compressionQuality: {
            mode: 'lossless_original',
            visualComplexity: preset,
            targetMaxLongEdgePx: maxLongEdgePx,
            ffmpegQscale: null,
            estimatedJpegQualityPercent: null,
          },
          dispatchedToProvider: {
            filePath: resolvedCanonical,
            fileName: path.basename(resolvedCanonical),
            sha256: originalSha256,
            bytes: originalBuf.length,
            mimeType: mimeFromFormatOrExt(origDims.format, resolvedCanonical),
            usedDerivative: false,
          },
        }
      }
      throw new Error(
        `A referência "${input.sourceRefId}" (${originalBuf.length} bytes) excede o limite do provedor (${providerMaxBytes} bytes) e a compressão de transporte falhou.`,
      )
    }
  }

  const derivBuf = await fs.promises.readFile(absDerivative)
  const derivSha256 = crypto.createHash('sha256').update(derivBuf).digest('hex')
  const derivDims = extractBinaryImageDimensions(derivBuf)
  const derivativeDimensions: ReferenceTransportDimensions = {
    width: derivDims.width,
    height: derivDims.height,
    format: derivDims.format,
    bytes: derivBuf.length,
  }

  if (derivBuf.length > providerMaxBytes) {
    throw new Error(
      `O derivado de transporte de "${input.sourceRefId}" (${derivBuf.length} bytes) excede o limite máximo do provedor (${providerMaxBytes} bytes). Reduza maxLongEdgePx.`,
    )
  }

  return {
    sourceRefId: input.sourceRefId,
    algorithmVersion: REFERENCE_TRANSPORT_ALGORITHM_VERSION,
    sovereignOriginalPreserved: true,
    originalFilePath: resolvedCanonical,
    originalFileName: path.basename(resolvedCanonical),
    originalSha256,
    originalDimensions,
    derivativeGenerated: true,
    derivativeFilePath: absDerivative,
    derivativeRelativePath: toProjectRelativePath(input.projectRootDir, absDerivative),
    derivativeSha256: derivSha256,
    derivativeDimensions,
    compressionQuality: {
      mode: 'ffmpeg_mjpeg_lanczos',
      visualComplexity: preset,
      targetMaxLongEdgePx: maxLongEdgePx,
      ffmpegQscale: qscale,
      estimatedJpegQualityPercent: estimateJpegQualityFromQscale(qscale),
    },
    dispatchedToProvider: {
      filePath: absDerivative,
      fileName: path.basename(absDerivative),
      sha256: derivSha256,
      bytes: derivBuf.length,
      mimeType: 'image/jpeg',
      usedDerivative: true,
    },
  }
}
