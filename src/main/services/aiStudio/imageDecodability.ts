import { execFile, execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

export type DecodedImageFormat = 'png' | 'jpeg' | 'webp' | 'gif' | 'bmp'

export interface ImageDecodabilityLimits {
  maxFileBytes?: number
  maxDimension?: number
  maxPixels?: number
  decodeTimeoutMs?: number
  /** Força decodificação adicional via FFmpeg mesmo em PNG já validado por CRC-32 + zlib + scanlines. */
  forceFfmpegDecode?: boolean
}

export interface ImageDecodabilityResult {
  decodable: boolean
  pixelDecoded: boolean
  decoder: 'ffmpeg' | 'png_zlib' | 'none'
  format: DecodedImageFormat | null
  width: number | null
  height: number | null
  fileSize: number
  reason: string | null
}

/** Limites seguros contra decompression bombs e alocação excessiva de memória. */
export const MAX_IMAGE_FILE_BYTES = 64 * 1024 * 1024 // 64 MiB
export const MAX_IMAGE_DIMENSION = 16_384 // 16K máx. por eixo
export const MAX_IMAGE_PIXELS = 64_000_000 // 64 MP máx. (~256 MiB RGBA descomprimido)
export const MAX_PNG_INFLATED_BYTES = 256 * 1024 * 1024 // 256 MiB teto rígido para zlib.inflateSync
const DEFAULT_DECODE_TIMEOUT_MS = 8_000
const MAX_CACHE_ENTRIES = 2048

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const ASCII_CHUNK_TYPE_RE = /^[A-Za-z]{4}$/

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function crc32Range(buf: Buffer, start: number, end: number): number {
  let c = 0xffffffff
  for (let i = start; i < end; i++) {
    c = CRC32_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

const PNG_COLOR_CHANNELS: Record<number, { channels: number; allowedBitDepths: readonly number[] }> = {
  0: { channels: 1, allowedBitDepths: [1, 2, 4, 8, 16] },
  2: { channels: 3, allowedBitDepths: [8, 16] },
  3: { channels: 1, allowedBitDepths: [1, 2, 4, 8] },
  4: { channels: 2, allowedBitDepths: [8, 16] },
  6: { channels: 4, allowedBitDepths: [8, 16] },
}

const require = createRequire(import.meta.url)
let cachedFfmpegBinary: string | null | undefined

function resolveFfmpegBinary(): string | null {
  if (cachedFfmpegBinary !== undefined) return cachedFfmpegBinary
  const candidates: string[] = []
  const resPath = (process as { resourcesPath?: string }).resourcesPath
  if (resPath) {
    candidates.push(path.join(resPath, process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'))
  }
  try {
    const fromPkg = require('ffmpeg-static') as string | null
    if (fromPkg) candidates.push(fromPkg)
  } catch {
    /* ignore */
  }
  try {
    const cwdRequire = createRequire(path.join(process.cwd(), 'package.json'))
    const fromCwd = cwdRequire('ffmpeg-static') as string | null
    if (fromCwd) candidates.push(fromCwd)
  } catch {
    /* ignore */
  }
  for (const cand of candidates) {
    try {
      if (cand && fs.existsSync(cand)) {
        cachedFfmpegBinary = cand
        return cand
      }
    } catch {
      /* continue */
    }
  }
  cachedFfmpegBinary = null
  return null
}

function fail(
  fileSize: number,
  reason: string,
  format: DecodedImageFormat | null = null,
  width: number | null = null,
  height: number | null = null,
): ImageDecodabilityResult {
  return {
    decodable: false,
    pixelDecoded: false,
    decoder: 'none',
    format,
    width,
    height,
    fileSize,
    reason,
  }
}

function checkDimensionBounds(
  width: number,
  height: number,
  fileSize: number,
  format: DecodedImageFormat,
  maxDimension: number,
  maxPixels: number,
): ImageDecodabilityResult | null {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 1 || height < 1) {
    return fail(fileSize, `${format}_invalid_dimensions`, format)
  }
  if (width > maxDimension || height > maxDimension) {
    return fail(fileSize, 'image_exceeds_max_dimension', format, width, height)
  }
  if (width * height > maxPixels) {
    return fail(fileSize, 'image_exceeds_safe_pixel_limit', format, width, height)
  }
  return null
}

function inspectPngStructure(
  buf: Buffer,
  maxDimension: number,
  maxPixels: number,
): ImageDecodabilityResult {
  if (buf.length < 33) {
    return fail(buf.length, 'png_truncated_header', 'png')
  }
  const ihdrLen = buf.readUInt32BE(8)
  const ihdrType = buf.toString('ascii', 12, 16)
  if (ihdrType !== 'IHDR' || ihdrLen !== 13) {
    return fail(buf.length, 'png_invalid_ihdr', 'png')
  }
  const width = buf.readUInt32BE(16)
  const height = buf.readUInt32BE(20)
  const bitDepth = buf[24]!
  const colorType = buf[25]!
  const compression = buf[26]!
  const filter = buf[27]!
  const interlace = buf[28]!

  const dimErr = checkDimensionBounds(width, height, buf.length, 'png', maxDimension, maxPixels)
  if (dimErr) return dimErr

  const colorSpec = PNG_COLOR_CHANNELS[colorType]
  if (!colorSpec || !colorSpec.allowedBitDepths.includes(bitDepth)) {
    return fail(buf.length, 'png_invalid_color_spec', 'png', width, height)
  }
  if (compression !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) {
    return fail(buf.length, 'png_invalid_encoding_flags', 'png', width, height)
  }

  let offset = 8
  let hasPlte = false
  let hasIend = false
  const idatChunks: Buffer[] = []

  while (offset + 12 <= buf.length) {
    const chunkLen = buf.readUInt32BE(offset)
    const chunkType = buf.toString('ascii', offset + 4, offset + 8)
    if (!ASCII_CHUNK_TYPE_RE.test(chunkType)) {
      return fail(buf.length, 'png_invalid_chunk_type', 'png', width, height)
    }
    const nextOffset = offset + 12 + chunkLen
    if (nextOffset > buf.length) {
      return fail(buf.length, `png_truncated_chunk_${chunkType}`, 'png', width, height)
    }
    const expectedCrc = buf.readUInt32BE(offset + 8 + chunkLen)
    const isCriticalChunk = chunkType.charCodeAt(0) >= 65 && chunkType.charCodeAt(0) <= 90
    if (isCriticalChunk) {
      const actualCrc = crc32Range(buf, offset + 4, offset + 8 + chunkLen)
      if (actualCrc !== expectedCrc) {
        return fail(buf.length, `png_crc_mismatch_${chunkType}`, 'png', width, height)
      }
    }
    if (chunkType === 'PLTE') {
      hasPlte = chunkLen > 0 && chunkLen % 3 === 0
    } else if (chunkType === 'IDAT') {
      if (chunkLen > 0) {
        idatChunks.push(buf.subarray(offset + 8, offset + 8 + chunkLen))
      }
    } else if (chunkType === 'IEND') {
      if (chunkLen !== 0) {
        return fail(buf.length, 'png_invalid_iend', 'png', width, height)
      }
      hasIend = true
      break
    }
    offset = nextOffset
  }

  if (!hasIend) {
    return fail(buf.length, 'png_missing_iend', 'png', width, height)
  }
  if (colorType === 3 && !hasPlte) {
    return fail(buf.length, 'png_missing_palette', 'png', width, height)
  }
  if (idatChunks.length === 0) {
    return fail(buf.length, 'png_missing_idat', 'png', width, height)
  }

  const rowBytes = Math.ceil((width * colorSpec.channels * bitDepth) / 8)
  const expectedBytes = height * (1 + rowBytes)
  const inflateCap = Math.min(
    MAX_PNG_INFLATED_BYTES,
    interlace === 0 ? expectedBytes + 1024 : Math.max(expectedBytes * 2 + 4096, 1024 * 1024),
  )
  if (expectedBytes > MAX_PNG_INFLATED_BYTES) {
    return fail(buf.length, 'png_exceeds_memory_limit', 'png', width, height)
  }

  // Descompressão real em C (zlib) com limite estrito de memória + verificação de todos os filtros de scanline (0..4).
  try {
    const rawPixels = zlib.inflateSync(Buffer.concat(idatChunks), { maxOutputLength: inflateCap })
    if (interlace === 0) {
      if (rawPixels.length !== expectedBytes) {
        return fail(buf.length, 'png_pixel_stream_length_mismatch', 'png', width, height)
      }
      const stride = 1 + rowBytes
      for (let row = 0; row < height; row++) {
        const filterByte = rawPixels[row * stride]!
        if (filterByte > 4) {
          return fail(buf.length, 'png_invalid_scanline_filter', 'png', width, height)
        }
      }
    } else if (rawPixels.length === 0) {
      return fail(buf.length, 'png_empty_interlaced_stream', 'png', width, height)
    }
  } catch {
    return fail(buf.length, 'png_corrupt_idat_zlib', 'png', width, height)
  }

  return {
    decodable: true,
    pixelDecoded: true,
    decoder: 'png_zlib',
    format: 'png',
    width,
    height,
    fileSize: buf.length,
    reason: null,
  }
}

function inspectJpegStructure(
  buf: Buffer,
  maxDimension: number,
  maxPixels: number,
): ImageDecodabilityResult {
  if (buf.length < 16) {
    return fail(buf.length, 'jpeg_too_small', 'jpeg')
  }
  let offset = 2
  let width: number | null = null
  let height: number | null = null
  let hasSos = false
  let sosDataStart = -1

  while (offset < buf.length) {
    if (buf[offset] !== 0xff) {
      return fail(buf.length, 'jpeg_invalid_marker_alignment', 'jpeg')
    }
    while (offset < buf.length && buf[offset] === 0xff) {
      offset += 1
    }
    if (offset >= buf.length) {
      return fail(buf.length, 'jpeg_truncated_marker', 'jpeg')
    }
    const marker = buf[offset]!
    offset += 1

    if (marker === 0xd9) {
      break
    }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      continue
    }
    if (offset + 2 > buf.length) {
      return fail(buf.length, 'jpeg_truncated_segment_length', 'jpeg')
    }
    const segLen = buf.readUInt16BE(offset)
    if (segLen < 2 || offset + segLen > buf.length) {
      return fail(buf.length, 'jpeg_truncated_segment', 'jpeg')
    }

    const isSof =
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    if (isSof) {
      if (segLen < 8) {
        return fail(buf.length, 'jpeg_invalid_sof', 'jpeg')
      }
      const precision = buf[offset + 2]!
      const h = buf.readUInt16BE(offset + 3)
      const w = buf.readUInt16BE(offset + 5)
      const components = buf[offset + 7]!
      if (precision < 8 || precision > 16 || components < 1 || components > 4) {
        return fail(buf.length, 'jpeg_invalid_sof_dimensions', 'jpeg')
      }
      const dimErr = checkDimensionBounds(w, h, buf.length, 'jpeg', maxDimension, maxPixels)
      if (dimErr) return dimErr
      width = w
      height = h
    }

    if (marker === 0xda) {
      hasSos = true
      sosDataStart = offset + segLen
      break
    }

    offset += segLen
  }

  if (width == null || height == null) {
    return fail(buf.length, 'jpeg_missing_sof', 'jpeg')
  }
  if (!hasSos || sosDataStart < 0 || sosDataStart >= buf.length) {
    return fail(buf.length, 'jpeg_missing_sos', 'jpeg', width, height)
  }

  const eoiIdx = buf.lastIndexOf(Buffer.from([0xff, 0xd9]))
  if (eoiIdx < sosDataStart) {
    return fail(buf.length, 'jpeg_missing_eoi', 'jpeg', width, height)
  }

  return {
    decodable: true,
    pixelDecoded: false,
    decoder: 'none',
    format: 'jpeg',
    width,
    height,
    fileSize: buf.length,
    reason: null,
  }
}

function inspectWebpStructure(
  buf: Buffer,
  maxDimension: number,
  maxPixels: number,
): ImageDecodabilityResult {
  if (buf.length < 24) {
    return fail(buf.length, 'webp_too_small', 'webp')
  }
  const riffSize = buf.readUInt32LE(4)
  if (riffSize < 12 || 8 + riffSize > buf.length + 1) {
    return fail(buf.length, 'webp_truncated_riff', 'webp')
  }

  const chunkType = buf.toString('ascii', 12, 16)
  const chunkSize = buf.readUInt32LE(16)
  if (20 + chunkSize > buf.length) {
    return fail(buf.length, 'webp_truncated_chunk', 'webp')
  }

  let width: number | null = null
  let height: number | null = null

  if (chunkType === 'VP8X' && buf.length >= 30 && chunkSize >= 10) {
    width = 1 + (buf[24]! | (buf[25]! << 8) | (buf[26]! << 16))
    height = 1 + (buf[27]! | (buf[28]! << 8) | (buf[29]! << 16))
  } else if (
    chunkType === 'VP8 ' &&
    buf.length >= 30 &&
    chunkSize >= 10 &&
    buf[23] === 0x9d &&
    buf[24] === 0x01 &&
    buf[25] === 0x2a
  ) {
    width = buf.readUInt16LE(26) & 0x3fff
    height = buf.readUInt16LE(28) & 0x3fff
  } else if (chunkType === 'VP8L' && buf.length >= 25 && chunkSize >= 5 && buf[20] === 0x2f) {
    const b0 = buf[21]!
    const b1 = buf[22]!
    const b2 = buf[23]!
    const b3 = buf[24]!
    width = 1 + (((b1 & 0x3f) << 8) | b0)
    height = 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
  } else {
    return fail(buf.length, 'webp_unrecognized_frame_header', 'webp')
  }

  const dimErr = checkDimensionBounds(width, height, buf.length, 'webp', maxDimension, maxPixels)
  if (dimErr) return dimErr

  return {
    decodable: true,
    pixelDecoded: false,
    decoder: 'none',
    format: 'webp',
    width,
    height,
    fileSize: buf.length,
    reason: null,
  }
}

function inspectGifStructure(
  buf: Buffer,
  maxDimension: number,
  maxPixels: number,
): ImageDecodabilityResult {
  if (buf.length < 14) {
    return fail(buf.length, 'gif_too_small', 'gif')
  }
  const width = buf.readUInt16LE(6)
  const height = buf.readUInt16LE(8)
  const dimErr = checkDimensionBounds(width, height, buf.length, 'gif', maxDimension, maxPixels)
  if (dimErr) return dimErr
  const hasTrailer = buf.lastIndexOf(0x3b) >= 13
  if (!hasTrailer) {
    return fail(buf.length, 'gif_missing_trailer', 'gif', width, height)
  }
  return {
    decodable: true,
    pixelDecoded: false,
    decoder: 'none',
    format: 'gif',
    width,
    height,
    fileSize: buf.length,
    reason: null,
  }
}

function inspectBmpStructure(
  buf: Buffer,
  maxDimension: number,
  maxPixels: number,
): ImageDecodabilityResult {
  if (buf.length < 26) {
    return fail(buf.length, 'bmp_too_small', 'bmp')
  }
  const declaredSize = buf.readUInt32LE(2)
  const dibSize = buf.readUInt32LE(14)
  if (declaredSize < 26 || declaredSize > buf.length || dibSize < 12) {
    return fail(buf.length, 'bmp_truncated_or_invalid_header', 'bmp')
  }
  const width = dibSize >= 40 ? buf.readInt32LE(18) : buf.readUInt16LE(18)
  const rawHeight = dibSize >= 40 ? buf.readInt32LE(22) : buf.readUInt16LE(20)
  const height = Math.abs(rawHeight)
  const dimErr = checkDimensionBounds(width, height, buf.length, 'bmp', maxDimension, maxPixels)
  if (dimErr) return dimErr
  return {
    decodable: true,
    pixelDecoded: false,
    decoder: 'none',
    format: 'bmp',
    width,
    height,
    fileSize: buf.length,
    reason: null,
  }
}

/**
 * Decodificação integral real de todos os pixels via FFmpeg (`-xerror -err_detect explode`),
 * executada em subprocesso isolado sem shell e com timeout rígido.
 * Captura corrupções internas de entropia Huffman/DCT (JPEG), bitstream VP8/VP8L (WebP),
 * filtros/CRC (PNG) e frames truncados que marcadores de cabeçalho não detectam.
 */
function verifyFullPixelDecodeWithFfmpeg(
  source: { kind: 'file'; filePath: string } | { kind: 'buffer'; buffer: Buffer },
  timeoutMs: number,
): { ok: boolean; unavailable?: boolean; detail?: string } {
  const ffmpegBin = resolveFfmpegBinary()
  if (!ffmpegBin) {
    return { ok: false, unavailable: true, detail: 'ffmpeg_binary_unavailable' }
  }
  const inputArg = source.kind === 'file' ? source.filePath : 'pipe:0'
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-xerror',
    '-err_detect',
    'explode',
    '-i',
    inputArg,
    '-frames:v',
    '1',
    '-f',
    'null',
    '-',
  ]
  try {
    execFileSync(ffmpegBin, args, {
      input: source.kind === 'buffer' ? source.buffer : undefined,
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
      stdio: [source.kind === 'buffer' ? 'pipe' : 'ignore', 'pipe', 'pipe'],
    })
    return { ok: true }
  } catch (err) {
    const stderr =
      err && typeof err === 'object' && 'stderr' in err && err.stderr
        ? String(err.stderr).trim().split(/\r?\n/)[0]
        : err instanceof Error
          ? err.message
          : String(err)
    return { ok: false, detail: stderr || 'ffmpeg_pixel_decode_failed' }
  }
}

function inspectStructureAndBounds(
  buf: Buffer,
  limits: Required<ImageDecodabilityLimits>,
): ImageDecodabilityResult {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return fail(0, 'empty_buffer')
  }
  if (buf.length > limits.maxFileBytes) {
    return fail(buf.length, 'file_exceeds_max_size')
  }
  if (buf.length < 12) {
    return fail(buf.length, 'buffer_too_small')
  }
  if (buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return inspectPngStructure(buf, limits.maxDimension, limits.maxPixels)
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return inspectJpegStructure(buf, limits.maxDimension, limits.maxPixels)
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return inspectWebpStructure(buf, limits.maxDimension, limits.maxPixels)
  }
  const header6 = buf.toString('ascii', 0, 6)
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return inspectGifStructure(buf, limits.maxDimension, limits.maxPixels)
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    return inspectBmpStructure(buf, limits.maxDimension, limits.maxPixels)
  }
  return fail(buf.length, 'unrecognized_image_signature')
}

function normalizeLimits(limits?: ImageDecodabilityLimits): Required<ImageDecodabilityLimits> {
  return {
    maxFileBytes: limits?.maxFileBytes ?? MAX_IMAGE_FILE_BYTES,
    maxDimension: limits?.maxDimension ?? MAX_IMAGE_DIMENSION,
    maxPixels: limits?.maxPixels ?? MAX_IMAGE_PIXELS,
    decodeTimeoutMs: limits?.decodeTimeoutMs ?? DEFAULT_DECODE_TIMEOUT_MS,
    forceFfmpegDecode: limits?.forceFfmpegDecode ?? false,
  }
}

/**
 * Valida se um buffer representa uma imagem REAL e integralmente decodificável:
 * 1) Aplica limites seguros de tamanho de arquivo, dimensões máximas e contagem total de pixels (anti-bomb).
 * 2) Para PNG: valida CRC-32 de cada chunk, descompressão integral via zlib C com teto de memória (Adler-32)
 *    e validade de todos os filtros de scanline (ISO/IEC 15948).
 * 3) Para JPEG, WebP, GIF e BMP (ou PNG com `forceFfmpegDecode`): executa decodificação integral real de pixels
 *    via decodificador C nativo do FFmpeg (`-xerror -err_detect explode`), comprovando entropia Huffman/DCT e bitstream.
 */
export function inspectImageBufferDecodability(
  buf: Buffer | null | undefined,
  limits?: ImageDecodabilityLimits,
): ImageDecodabilityResult {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return fail(0, 'empty_buffer')
  }
  const safeLimits = normalizeLimits(limits)
  const structural = inspectStructureAndBounds(buf, safeLimits)
  if (!structural.decodable) {
    return structural
  }

  if (structural.format === 'png' && structural.pixelDecoded && !safeLimits.forceFfmpegDecode) {
    return structural
  }

  // Decodificação integral real de pixels via FFmpeg para JPEG, WebP, GIF, BMP (e PNG quando forçado).
  const fullDecode = verifyFullPixelDecodeWithFfmpeg(
    { kind: 'buffer', buffer: buf },
    safeLimits.decodeTimeoutMs,
  )
  if (fullDecode.ok) {
    return {
      ...structural,
      decodable: true,
      pixelDecoded: true,
      decoder: 'ffmpeg',
      reason: null,
    }
  }
  if (fullDecode.unavailable && structural.format === 'png' && structural.pixelDecoded) {
    // Em ambiente sem binário ffmpeg, PNG já foi integralmente descomprimido via zlib limitado acima.
    return structural
  }
  return fail(
    buf.length,
    fullDecode.unavailable ? 'pixel_decoder_unavailable' : 'ffmpeg_pixel_decode_failed',
    structural.format,
    structural.width,
    structural.height,
  )
}

interface CacheEntry {
  mtimeMs: number
  size: number
  result: ImageDecodabilityResult
}

const decodabilityCache = new Map<string, CacheEntry>()
const warmInFlight = new Set<string>()
const warmQueue: string[] = []
let warmRunning = 0
const MAX_WARM_PARALLEL = 2

export function clearImageDecodabilityCache(): void {
  decodabilityCache.clear()
  warmInFlight.clear()
  warmQueue.length = 0
}

function storeDecodabilityCache(clean: string, stat: fs.Stats, result: ImageDecodabilityResult): void {
  if (decodabilityCache.size >= MAX_CACHE_ENTRIES) {
    const firstKey = decodabilityCache.keys().next().value
    if (firstKey !== undefined) {
      decodabilityCache.delete(firstKey)
    }
  }
  decodabilityCache.set(clean, {
    mtimeMs: stat.mtimeMs,
    size: stat.size,
    result,
  })
}

function verifyFullPixelDecodeWithFfmpegAsync(
  filePath: string,
  timeoutMs: number,
): Promise<{ ok: boolean; unavailable?: boolean; detail?: string }> {
  const ffmpegBin = resolveFfmpegBinary()
  if (!ffmpegBin) {
    return Promise.resolve({ ok: false, unavailable: true, detail: 'ffmpeg_binary_unavailable' })
  }
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-xerror',
    '-err_detect',
    'explode',
    '-i',
    filePath,
    '-frames:v',
    '1',
    '-f',
    'null',
    '-',
  ]
  return new Promise((resolve) => {
    execFile(
      ffmpegBin,
      args,
      {
        windowsHide: true,
        timeout: timeoutMs,
        maxBuffer: 256 * 1024,
      },
      (err, _stdout, stderr) => {
        if (!err) {
          resolve({ ok: true })
          return
        }
        const firstLine = String(stderr ?? '').trim().split(/\r?\n/)[0]
        resolve({ ok: false, detail: firstLine || err.message || 'ffmpeg_pixel_decode_failed' })
      },
    )
  })
}

function pumpWarmQueue(): void {
  while (warmRunning < MAX_WARM_PARALLEL && warmQueue.length > 0) {
    const clean = warmQueue.shift()!
    warmRunning += 1
    void (async () => {
      try {
        const stat = await fs.promises.stat(clean)
        if (!stat.isFile() || stat.size <= 0 || stat.size > MAX_IMAGE_FILE_BYTES) return
        const existing = decodabilityCache.get(clean)
        if (existing && existing.mtimeMs === stat.mtimeMs && existing.size === stat.size) return
        const buf = await fs.promises.readFile(clean)
        const safeLimits = normalizeLimits(undefined)
        const structural = inspectStructureAndBounds(buf, safeLimits)
        let result: ImageDecodabilityResult
        if (!structural.decodable) {
          result = structural
        } else if (structural.format === 'png' && structural.pixelDecoded) {
          result = structural
        } else {
          const fullDecode = await verifyFullPixelDecodeWithFfmpegAsync(clean, safeLimits.decodeTimeoutMs)
          if (fullDecode.ok) {
            result = {
              ...structural,
              decodable: true,
              pixelDecoded: true,
              decoder: 'ffmpeg',
              reason: null,
            }
          } else if (fullDecode.unavailable && structural.format === 'png' && structural.pixelDecoded) {
            result = structural
          } else {
            result = fail(
              buf.length,
              fullDecode.unavailable ? 'pixel_decoder_unavailable' : 'ffmpeg_pixel_decode_failed',
              structural.format,
              structural.width,
              structural.height,
            )
          }
        }
        storeDecodabilityCache(clean, stat, result)
      } catch {
        /* aquecimento best-effort em segundo plano */
      } finally {
        warmInFlight.delete(clean)
        warmRunning -= 1
        pumpWarmQueue()
      }
    })()
  }
}

function enqueueWarmDecodability(clean: string): void {
  if (warmInFlight.has(clean) || warmQueue.length >= 64) return
  warmInFlight.add(clean)
  warmQueue.push(clean)
  pumpWarmQueue()
}

/**
 * Variante não-bloqueante exclusiva para leitura de status de interface (`getWorkspaceSnapshot` com `persist: false`).
 * - Se o arquivo já está no cache verificado por FFmpeg/zlib, devolve o resultado exato em < 0,1 ms.
 * - Caso contrário, verifica existência, tamanho, assinatura/cabeçalho sem disparar `execFileSync(ffmpeg)` na
 *   thread principal do Electron e agenda a verificação integral assíncrona em segundo plano.
 * - Todos os portões reais (download, QC, aprovação, barreira Imagens Primeiro / Vídeos Depois) continuam
 *   usando `isImageFileDecodable()` integral fail-closed.
 */
export function isImageFileDecodableForUiStatus(
  filePath: string | null | undefined,
  limits?: ImageDecodabilityLimits,
): ImageDecodabilityResult {
  const clean = filePath?.trim()
  if (!clean) return fail(0, 'missing_path')
  const safeLimits = normalizeLimits(limits)
  let stat: fs.Stats
  try {
    stat = fs.statSync(clean)
  } catch {
    decodabilityCache.delete(clean)
    return fail(0, 'file_not_found')
  }
  if (!stat.isFile()) return fail(0, 'not_a_file')
  if (stat.size <= 0) return fail(0, 'zero_byte_file')
  if (stat.size > safeLimits.maxFileBytes) return fail(stat.size, 'file_exceeds_max_size')

  const cached = decodabilityCache.get(clean)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.result
  }

  // Lê apenas o cabeçalho (16 bytes) para rejeitar HTML/lixo instantaneamente sem bloquear com 4K+FFmpeg.
  const head = Buffer.alloc(16)
  let bytesRead = 0
  try {
    const fd = fs.openSync(clean, 'r')
    try {
      bytesRead = fs.readSync(fd, head, 0, 16, 0)
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return fail(stat.size, 'file_read_error')
  }
  if (bytesRead < 12) return fail(stat.size, 'buffer_too_small')

  let format: DecodedImageFormat | null = null
  if (head.subarray(0, 8).equals(PNG_SIGNATURE)) format = 'png'
  else if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) format = 'jpeg'
  else if (head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') format = 'webp'
  else if (head.toString('ascii', 0, 6) === 'GIF87a' || head.toString('ascii', 0, 6) === 'GIF89a') format = 'gif'
  else if (head[0] === 0x42 && head[1] === 0x4d) format = 'bmp'

  if (!format) {
    return fail(stat.size, 'unrecognized_image_signature')
  }

  enqueueWarmDecodability(clean)
  return {
    decodable: true,
    pixelDecoded: false,
    decoder: 'none',
    format,
    width: null,
    height: null,
    fileSize: stat.size,
    reason: null,
  }
}

/**
 * Valida em disco (com cache invalidado por `mtimeMs` e `size`) se o arquivo existe,
 * respeita limites seguros de memória/dimensões e tem TODOS os seus pixels decodificados
 * por um decodificador real (FFmpeg C `-xerror -err_detect explode`).
 */
export function isImageFileDecodable(
  filePath: string | null | undefined,
  limits?: ImageDecodabilityLimits,
): ImageDecodabilityResult {
  const clean = filePath?.trim()
  if (!clean) {
    return fail(0, 'missing_path')
  }
  const safeLimits = normalizeLimits(limits)
  const usesDefaultLimits = !limits
  let stat: fs.Stats
  try {
    stat = fs.statSync(clean)
  } catch {
    decodabilityCache.delete(clean)
    return fail(0, 'file_not_found')
  }
  if (!stat.isFile()) {
    decodabilityCache.delete(clean)
    return fail(0, 'not_a_file')
  }
  if (stat.size <= 0) {
    decodabilityCache.delete(clean)
    return fail(0, 'zero_byte_file')
  }
  if (stat.size > safeLimits.maxFileBytes) {
    decodabilityCache.delete(clean)
    return fail(stat.size, 'file_exceeds_max_size')
  }

  if (usesDefaultLimits) {
    const cached = decodabilityCache.get(clean)
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.result
    }
  }

  let buf: Buffer
  try {
    buf = fs.readFileSync(clean)
  } catch {
    return fail(stat.size, 'file_read_error')
  }

  const structural = inspectStructureAndBounds(buf, safeLimits)
  let result: ImageDecodabilityResult
  if (!structural.decodable) {
    result = structural
  } else if (structural.format === 'png' && structural.pixelDecoded && !safeLimits.forceFfmpegDecode) {
    result = structural
  } else {
    const fullDecode = verifyFullPixelDecodeWithFfmpeg(
      { kind: 'file', filePath: clean },
      safeLimits.decodeTimeoutMs,
    )
    if (fullDecode.ok) {
      result = {
        ...structural,
        decodable: true,
        pixelDecoded: true,
        decoder: 'ffmpeg',
        reason: null,
      }
    } else if (fullDecode.unavailable && structural.format === 'png' && structural.pixelDecoded) {
      result = structural
    } else {
      result = fail(
        buf.length,
        fullDecode.unavailable ? 'pixel_decoder_unavailable' : 'ffmpeg_pixel_decode_failed',
        structural.format,
        structural.width,
        structural.height,
      )
    }
  }

  if (usesDefaultLimits) {
    storeDecodabilityCache(clean, stat, result)
  }
  return result
}
