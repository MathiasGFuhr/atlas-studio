import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clearImageDecodabilityCache,
  inspectImageBufferDecodability,
  isImageFileDecodable,
  isImageFileDecodableForUiStatus,
  MAX_IMAGE_DIMENSION,
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGE_PIXELS,
} from './imageDecodability'

const require = createRequire(import.meta.url)
const ffmpegBin = require('ffmpeg-static') as string

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c >>> 0
  }
  return table
})()

function makePngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, 'ascii')
  const lenBuf = Buffer.alloc(4)
  lenBuf.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([typeBuf, data])
  let c = 0xffffffff
  for (let i = 0; i < body.length; i++) c = CRC32_TABLE[(c ^ body[i]!) & 0xff]! ^ (c >>> 8)
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE((c ^ 0xffffffff) >>> 0, 0)
  return Buffer.concat([lenBuf, body, crcBuf])
}

const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function generateRealImage(ext: 'jpg' | 'webp', width = 64, height = 36): Buffer {
  const codec = ext === 'jpg' ? 'mjpeg' : 'libwebp'
  const fmt = ext === 'jpg' ? 'image2pipe' : 'webp'
  return execFileSync(
    ffmpegBin,
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      `testsrc=size=${width}x${height}:duration=0.04`,
      '-frames:v',
      '1',
      '-f',
      fmt,
      '-vcodec',
      codec,
      'pipe:1',
    ],
    { windowsHide: true, timeout: 10_000 },
  )
}

function buildHeaderOnlyFakeJpeg(width = 64, height = 36): Buffer {
  // Tem SOI + APP0 + SOF0 + SOS + EOI válidos, mas payload de scan falso (passaria em checagem só de marcadores!).
  const soi = Buffer.from([0xff, 0xd8])
  const app0 = Buffer.from([
    0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
  ])
  const sof0 = Buffer.from([
    0xff,
    0xc0,
    0x00,
    0x0b,
    0x08,
    (height >> 8) & 0xff,
    height & 0xff,
    (width >> 8) & 0xff,
    width & 0xff,
    0x01,
    0x01,
    0x11,
    0x00,
  ])
  const sos = Buffer.from([0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x7f])
  const eoi = Buffer.from([0xff, 0xd9])
  return Buffer.concat([soi, app0, sof0, sos, eoi])
}

describe('imageDecodability — decodificação integral real de pixels com limites seguros de memória e dimensões', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    clearImageDecodabilityCache()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('aprova PNG, JPEG e WebP reais com decodificação integral comprovada via decodificador real (PNG zlib+CRC e FFmpeg)', () => {
    const pngRes = inspectImageBufferDecodability(VALID_1X1_PNG)
    expect(pngRes.decodable).toBe(true)
    expect(pngRes.pixelDecoded).toBe(true)
    expect(pngRes.decoder).toBe('png_zlib')
    expect(pngRes.format).toBe('png')
    expect(pngRes.width).toBe(1)
    expect(pngRes.height).toBe(1)

    const pngFfmpegRes = inspectImageBufferDecodability(VALID_1X1_PNG, { forceFfmpegDecode: true })
    expect(pngFfmpegRes.decodable).toBe(true)
    expect(pngFfmpegRes.pixelDecoded).toBe(true)
    expect(pngFfmpegRes.decoder).toBe('ffmpeg')

    const realJpg = generateRealImage('jpg', 128, 72)
    const jpgRes = inspectImageBufferDecodability(realJpg)
    expect(jpgRes.decodable).toBe(true)
    expect(jpgRes.pixelDecoded).toBe(true)
    expect(jpgRes.decoder).toBe('ffmpeg')
    expect(jpgRes.format).toBe('jpeg')
    expect(jpgRes.width).toBe(128)
    expect(jpgRes.height).toBe(72)

    const realWebp = generateRealImage('webp', 128, 72)
    const webpRes = inspectImageBufferDecodability(realWebp)
    expect(webpRes.decodable).toBe(true)
    expect(webpRes.pixelDecoded).toBe(true)
    expect(webpRes.decoder).toBe('ffmpeg')
    expect(webpRes.format).toBe('webp')
    expect(webpRes.width).toBe(128)
    expect(webpRes.height).toBe(72)
  })

  it('rejeita JPEG com marcadores SOI/SOF/SOS/EOI íntegros mas fluxo Huffman/DCT corrompido (prova decodificação real de pixels)', () => {
    // 1) JPEG sintético só de marcadores sem tabelas DHT/DQT válidas
    const fakeHeaderOnly = buildHeaderOnlyFakeJpeg(64, 36)
    const fakeRes = inspectImageBufferDecodability(fakeHeaderOnly)
    expect(fakeRes.decodable).toBe(false)
    expect(fakeRes.pixelDecoded).toBe(false)
    expect(fakeRes.reason).toBe('ffmpeg_pixel_decode_failed')

    // 2) JPEG real válido cujos bytes de entropia entre SOS e EOI foram corrompidos
    const realJpg = generateRealImage('jpg', 128, 72)
    const corruptScan = Buffer.from(realJpg)
    const sosIdx = corruptScan.indexOf(Buffer.from([0xff, 0xda]))
    const eoiIdx = corruptScan.lastIndexOf(Buffer.from([0xff, 0xd9]))
    expect(sosIdx).toBeGreaterThan(0)
    expect(eoiIdx).toBeGreaterThan(sosIdx + 24)
    for (let i = sosIdx + 16; i < Math.min(eoiIdx - 4, sosIdx + 120); i++) {
      corruptScan[i] = 0xff
    }
    const corruptRes = inspectImageBufferDecodability(corruptScan)
    expect(corruptRes.decodable).toBe(false)
    expect(corruptRes.pixelDecoded).toBe(false)
    expect(corruptRes.reason).toBe('ffmpeg_pixel_decode_failed')
  })

  it('rejeita decompression bombs, dimensões acima do limite seguro e arquivos acima do teto de bytes antes de decodificar', () => {
    expect(MAX_IMAGE_FILE_BYTES).toBe(64 * 1024 * 1024)
    expect(MAX_IMAGE_DIMENSION).toBe(16_384)
    expect(MAX_IMAGE_PIXELS).toBe(64_000_000)

    // Cabeçalho PNG declarando 20000x20000 (> MAX_IMAGE_DIMENSION e > MAX_IMAGE_PIXELS)
    const bombPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from([0x00, 0x00, 0x00, 0x0d]),
      Buffer.from('IHDR', 'ascii'),
      Buffer.from([0x00, 0x00, 0x4e, 0x20, 0x00, 0x00, 0x4e, 0x20, 0x08, 0x06, 0x00, 0x00, 0x00]),
      Buffer.alloc(4),
      Buffer.from([0x00, 0x00, 0x00, 0x00]),
      Buffer.from('IEND', 'ascii'),
      Buffer.alloc(4),
    ])
    expect(inspectImageBufferDecodability(bombPng).reason).toBe('image_exceeds_max_dimension')

    // Cabeçalho PNG declarando 10000x10000 = 100 MP (> 64 MP safe pixel limit, embora < 16384 por eixo)
    const megaBombPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from([0x00, 0x00, 0x00, 0x0d]),
      Buffer.from('IHDR', 'ascii'),
      Buffer.from([0x00, 0x00, 0x27, 0x10, 0x00, 0x00, 0x27, 0x10, 0x08, 0x06, 0x00, 0x00, 0x00]),
      Buffer.alloc(4),
      Buffer.from([0x00, 0x00, 0x00, 0x00]),
      Buffer.from('IEND', 'ascii'),
      Buffer.alloc(4),
    ])
    expect(inspectImageBufferDecodability(megaBombPng).reason).toBe('image_exceeds_safe_pixel_limit')

    // Limite de tamanho de arquivo em bytes respeitado antes de decodificar
    const overSizeRes = inspectImageBufferDecodability(VALID_1X1_PNG, { maxFileBytes: 16 })
    expect(overSizeRes.decodable).toBe(false)
    expect(overSizeRes.reason).toBe('file_exceeds_max_size')
  })

  it('rejeita buffers vazios, zeros (> 0 bytes), HTML disfarçado de PNG, truncamentos e IDAT corrompido', () => {
    expect(inspectImageBufferDecodability(Buffer.alloc(0)).decodable).toBe(false)
    expect(inspectImageBufferDecodability(Buffer.alloc(4096)).decodable).toBe(false)
    expect(
      inspectImageBufferDecodability(Buffer.from('<html><body>502 Bad Gateway</body></html>', 'utf8')).decodable,
    ).toBe(false)

    const truncatedPng = VALID_1X1_PNG.subarray(0, VALID_1X1_PNG.length - 10)
    expect(inspectImageBufferDecodability(truncatedPng).reason).toMatch(/png_truncated|png_missing_iend/)

    const corruptedPng = Buffer.from(VALID_1X1_PNG)
    const idatIdx = corruptedPng.indexOf(Buffer.from('IDAT', 'ascii'))
    corruptedPng[idatIdx + 6] ^= 0xff
    corruptedPng[idatIdx + 7] ^= 0xff
    expect(inspectImageBufferDecodability(corruptedPng).reason).toBe('png_crc_mismatch_IDAT')

    // PNG com CRC válido mas payload IDAT zlib corrompido
    const validSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const ihdr1x1Rgb = makePngChunk('IHDR', Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]))
    const iendChunk = makePngChunk('IEND', Buffer.alloc(0))
    const badZlibPng = Buffer.concat([validSig, ihdr1x1Rgb, makePngChunk('IDAT', Buffer.from([0x78, 0x9c, 0xde, 0xad, 0xbe, 0xef])), iendChunk])
    expect(inspectImageBufferDecodability(badZlibPng).reason).toBe('png_corrupt_idat_zlib')

    // PNG com CRC e zlib válidos mas byte de filtro de scanline inválido (9 > 4)
    const badFilterPng = Buffer.concat([
      validSig,
      ihdr1x1Rgb,
      makePngChunk('IDAT', zlib.deflateSync(Buffer.from([0x09, 0xff, 0x00, 0x00]))),
      iendChunk,
    ])
    expect(inspectImageBufferDecodability(badFilterPng).reason).toBe('png_invalid_scanline_filter')

    // PNG com dimensões 16x16 mas fluxo descompactado de apenas 1x1
    const ihdr16x16Rgb = makePngChunk('IHDR', Buffer.from([0, 0, 0, 16, 0, 0, 0, 16, 8, 2, 0, 0, 0]))
    const wrongDimsPng = Buffer.concat([
      validSig,
      ihdr16x16Rgb,
      makePngChunk('IDAT', zlib.deflateSync(Buffer.from([0x00, 0xff, 0x00, 0x00]))),
      iendChunk,
    ])
    expect(inspectImageBufferDecodability(wrongDimsPng).reason).toBe('png_pixel_stream_length_mismatch')

    const realJpg = generateRealImage('jpg', 64, 36)
    expect(inspectImageBufferDecodability(realJpg.subarray(0, realJpg.length - 2)).reason).toBe('jpeg_missing_eoi')
  })

  it('revalida automaticamente em disco quando um arquivo válido é corrompido ou excede o limite de tamanho', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-img-decode-'))
    tempDirs.push(dir)
    const filePath = path.join(dir, 'frame.jpg')

    fs.writeFileSync(filePath, generateRealImage('jpg', 64, 36))
    const okRes = isImageFileDecodable(filePath)
    expect(okRes.decodable).toBe(true)
    expect(okRes.pixelDecoded).toBe(true)
    expect(okRes.decoder).toBe('ffmpeg')

    // Sobrescreve com bytes de lixo (> 0 bytes) — cache deve invalidar e rejeitar!
    fs.writeFileSync(filePath, Buffer.alloc(1024, 0x41))
    const corrupted = isImageFileDecodable(filePath)
    expect(corrupted.decodable).toBe(false)
    expect(corrupted.reason).toBe('unrecognized_image_signature')
    expect(isImageFileDecodableForUiStatus(filePath).decodable).toBe(false)

    // Variante não-bloqueante para leitura de UI rejeita HTML/ausente imediatamente e reaproveita cache FFmpeg
    const htmlPath = path.join(dir, 'bad.jpg')
    fs.writeFileSync(htmlPath, '<html>502 Bad Gateway</html>', 'utf8')
    expect(isImageFileDecodableForUiStatus(htmlPath).decodable).toBe(false)

    const validPath = path.join(dir, 'ok-ui.jpg')
    fs.writeFileSync(validPath, generateRealImage('jpg', 64, 36))
    const fastRes = isImageFileDecodableForUiStatus(validPath)
    expect(fastRes.decodable).toBe(true)
    expect(fastRes.format).toBe('jpeg')

    const verified = isImageFileDecodable(validPath)
    expect(verified.pixelDecoded).toBe(true)
    const cachedUiRes = isImageFileDecodableForUiStatus(validPath)
    expect(cachedUiRes.pixelDecoded).toBe(true)
    expect(cachedUiRes.decoder).toBe('ffmpeg')
  })
})
