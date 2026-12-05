import fs from 'node:fs'
import zlib from 'node:zlib'

export type DecodedImageFormat = 'png' | 'jpeg' | 'webp' | 'gif' | 'bmp'

export interface ImageDecodabilityResult {
  decodable: boolean
  format: DecodedImageFormat | null
  width: number | null
  height: number | null
  fileSize: number
  reason: string | null
}

const MAX_DIMENSION = 65_536
const MAX_CACHE_ENTRIES = 2048

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const ASCII_CHUNK_TYPE_RE = /^[A-Za-z]{4}$/

const PNG_COLOR_CHANNELS: Record<number, { channels: number; allowedBitDepths: readonly number[] }> = {
  0: { channels: 1, allowedBitDepths: [1, 2, 4, 8, 16] },
  2: { channels: 3, allowedBitDepths: [8, 16] },
  3: { channels: 1, allowedBitDepths: [1, 2, 4, 8] },
  4: { channels: 2, allowedBitDepths: [8, 16] },
  6: { channels: 4, allowedBitDepths: [8, 16] },
}

function fail(fileSize: number, reason: string, format: DecodedImageFormat | null = null): ImageDecodabilityResult {
  return {
    decodable: false,
    format,
    width: null,
    height: null,
    fileSize,
    reason,
  }
}

function inspectPng(buf: Buffer): ImageDecodabilityResult {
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

  if (width < 1 || width > MAX_DIMENSION || height < 1 || height > MAX_DIMENSION) {
    return fail(buf.length, 'png_invalid_dimensions', 'png')
  }
  const colorSpec = PNG_COLOR_CHANNELS[colorType]
  if (!colorSpec || !colorSpec.allowedBitDepths.includes(bitDepth)) {
    return fail(buf.length, 'png_invalid_color_spec', 'png')
  }
  if (compression !== 0 || filter !== 0 || (interlace !== 0 && interlace !== 1)) {
    return fail(buf.length, 'png_invalid_encoding_flags', 'png')
  }

  let offset = 8
  let hasPlte = false
  let hasIend = false
  const idatChunks: Buffer[] = []

  while (offset + 12 <= buf.length) {
    const chunkLen = buf.readUInt32BE(offset)
    const chunkType = buf.toString('ascii', offset + 4, offset + 8)
    if (!ASCII_CHUNK_TYPE_RE.test(chunkType)) {
      return fail(buf.length, 'png_invalid_chunk_type', 'png')
    }
    const nextOffset = offset + 12 + chunkLen
    if (nextOffset > buf.length) {
      return fail(buf.length, `png_truncated_chunk_${chunkType}`, 'png')
    }
    if (chunkType === 'PLTE') {
      hasPlte = chunkLen > 0 && chunkLen % 3 === 0
    } else if (chunkType === 'IDAT') {
      if (chunkLen > 0) {
        idatChunks.push(buf.subarray(offset + 8, offset + 8 + chunkLen))
      }
    } else if (chunkType === 'IEND') {
      if (chunkLen !== 0) {
        return fail(buf.length, 'png_invalid_iend', 'png')
      }
      hasIend = true
      break
    }
    offset = nextOffset
  }

  if (!hasIend) {
    return fail(buf.length, 'png_missing_iend', 'png')
  }
  if (colorType === 3 && !hasPlte) {
    return fail(buf.length, 'png_missing_palette', 'png')
  }
  if (idatChunks.length === 0) {
    return fail(buf.length, 'png_missing_idat', 'png')
  }

  // Decodificação real do fluxo zlib (valida integridade Adler-32 e tamanho esperado de scanlines).
  try {
    const rawPixels = zlib.inflateSync(Buffer.concat(idatChunks))
    if (interlace === 0) {
      const rowBytes = Math.ceil((width * colorSpec.channels * bitDepth) / 8)
      const expectedBytes = height * (1 + rowBytes)
      if (rawPixels.length !== expectedBytes) {
        return fail(buf.length, 'png_pixel_stream_length_mismatch', 'png')
      }
    } else if (rawPixels.length === 0) {
      return fail(buf.length, 'png_empty_interlaced_stream', 'png')
    }
  } catch {
    return fail(buf.length, 'png_corrupt_idat_zlib', 'png')
  }

  return {
    decodable: true,
    format: 'png',
    width,
    height,
    fileSize: buf.length,
    reason: null,
  }
}

function inspectJpeg(buf: Buffer): ImageDecodabilityResult {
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
      if (
        precision < 8 ||
        precision > 16 ||
        w < 1 ||
        w > MAX_DIMENSION ||
        h < 1 ||
        h > MAX_DIMENSION ||
        components < 1 ||
        components > 4
      ) {
        return fail(buf.length, 'jpeg_invalid_sof_dimensions', 'jpeg')
      }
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
    return fail(buf.length, 'jpeg_missing_sos', 'jpeg')
  }

  // Confirma presença do marcador de fim de imagem (EOI: FF D9) após o início do scan.
  const eoiIdx = buf.lastIndexOf(Buffer.from([0xff, 0xd9]))
  if (eoiIdx < sosDataStart) {
    return fail(buf.length, 'jpeg_missing_eoi', 'jpeg')
  }

  return {
    decodable: true,
    format: 'jpeg',
    width,
    height,
    fileSize: buf.length,
    reason: null,
  }
}

function inspectWebp(buf: Buffer): ImageDecodabilityResult {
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

  if (width < 1 || width > MAX_DIMENSION || height < 1 || height > MAX_DIMENSION) {
    return fail(buf.length, 'webp_invalid_dimensions', 'webp')
  }

  return {
    decodable: true,
    format: 'webp',
    width,
    height,
    fileSize: buf.length,
    reason: null,
  }
}

function inspectGif(buf: Buffer): ImageDecodabilityResult {
  if (buf.length < 14) {
    return fail(buf.length, 'gif_too_small', 'gif')
  }
  const width = buf.readUInt16LE(6)
  const height = buf.readUInt16LE(8)
  if (width < 1 || height < 1) {
    return fail(buf.length, 'gif_invalid_dimensions', 'gif')
  }
  const hasTrailer = buf.lastIndexOf(0x3b) >= 13
  if (!hasTrailer) {
    return fail(buf.length, 'gif_missing_trailer', 'gif')
  }
  return {
    decodable: true,
    format: 'gif',
    width,
    height,
    fileSize: buf.length,
    reason: null,
  }
}

function inspectBmp(buf: Buffer): ImageDecodabilityResult {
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
  if (width < 1 || width > MAX_DIMENSION || height < 1 || height > MAX_DIMENSION) {
    return fail(buf.length, 'bmp_invalid_dimensions', 'bmp')
  }
  return {
    decodable: true,
    format: 'bmp',
    width,
    height,
    fileSize: buf.length,
    reason: null,
  }
}

/**
 * Valida se um buffer representa uma imagem REAL e estruturalmente decodificável
 * (assinatura, cabeçalho de dimensões, chunks/segmentos íntegros, fim de arquivo e,
 * para PNG, descompressão real do fluxo IDAT via zlib).
 * Rejeita arquivos vazios, preenchidos com zeros, páginas HTML/JSON salvas com extensão de imagem,
 * arquivos truncados ou com payload corrompido.
 */
export function inspectImageBufferDecodability(buf: Buffer | null | undefined): ImageDecodabilityResult {
  if (!Buffer.isBuffer(buf) || buf.length === 0) {
    return fail(0, 'empty_buffer')
  }
  if (buf.length < 12) {
    return fail(buf.length, 'buffer_too_small')
  }
  if (buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    return inspectPng(buf)
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return inspectJpeg(buf)
  }
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    return inspectWebp(buf)
  }
  const header6 = buf.toString('ascii', 0, 6)
  if (header6 === 'GIF87a' || header6 === 'GIF89a') {
    return inspectGif(buf)
  }
  if (buf[0] === 0x42 && buf[1] === 0x4d) {
    return inspectBmp(buf)
  }
  return fail(buf.length, 'unrecognized_image_signature')
}

interface CacheEntry {
  mtimeMs: number
  size: number
  result: ImageDecodabilityResult
}

const decodabilityCache = new Map<string, CacheEntry>()

export function clearImageDecodabilityCache(): void {
  decodabilityCache.clear()
}

/**
 * Valida em disco (com cache invalidado por `mtimeMs` e `size`) se o arquivo existe,
 * não está vazio e é uma imagem efetivamente decodificável.
 */
export function isImageFileDecodable(filePath: string | null | undefined): ImageDecodabilityResult {
  const clean = filePath?.trim()
  if (!clean) {
    return fail(0, 'missing_path')
  }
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

  const cached = decodabilityCache.get(clean)
  if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
    return cached.result
  }

  let buf: Buffer
  try {
    buf = fs.readFileSync(clean)
  } catch {
    return fail(stat.size, 'file_read_error')
  }

  const result = inspectImageBufferDecodability(buf)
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
  return result
}
