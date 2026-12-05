import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import {
  clearImageDecodabilityCache,
  inspectImageBufferDecodability,
  isImageFileDecodable,
} from './imageDecodability'

const VALID_1X1_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function buildMinimalValidJpeg(width = 16, height = 9): Buffer {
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

function buildMinimalValidWebpVp8x(width = 640, height = 360): Buffer {
  const buf = Buffer.alloc(30)
  buf.write('RIFF', 0, 'ascii')
  buf.writeUInt32LE(22, 4)
  buf.write('WEBP', 8, 'ascii')
  buf.write('VP8X', 12, 'ascii')
  buf.writeUInt32LE(10, 16)
  const wMinus1 = width - 1
  const hMinus1 = height - 1
  buf[24] = wMinus1 & 0xff
  buf[25] = (wMinus1 >> 8) & 0xff
  buf[26] = (wMinus1 >> 16) & 0xff
  buf[27] = hMinus1 & 0xff
  buf[28] = (hMinus1 >> 8) & 0xff
  buf[29] = (hMinus1 >> 16) & 0xff
  return buf
}

describe('imageDecodability — validação real de decodificação de imagens para a Barreira', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    clearImageDecodabilityCache()
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('aprova PNG, JPEG e WebP estruturalmente válidos e decodificáveis', () => {
    const pngRes = inspectImageBufferDecodability(VALID_1X1_PNG)
    expect(pngRes.decodable).toBe(true)
    expect(pngRes.format).toBe('png')
    expect(pngRes.width).toBe(1)
    expect(pngRes.height).toBe(1)

    const jpgRes = inspectImageBufferDecodability(buildMinimalValidJpeg(1600, 896))
    expect(jpgRes.decodable).toBe(true)
    expect(jpgRes.format).toBe('jpeg')
    expect(jpgRes.width).toBe(1600)
    expect(jpgRes.height).toBe(896)

    const webpRes = inspectImageBufferDecodability(buildMinimalValidWebpVp8x(1280, 720))
    expect(webpRes.decodable).toBe(true)
    expect(webpRes.format).toBe('webp')
    expect(webpRes.width).toBe(1280)
    expect(webpRes.height).toBe(720)
  })

  it('rejeita buffers vazios, zeros (> 0 bytes), HTML disfarçado de PNG e arquivos truncados/corrompidos', () => {
    expect(inspectImageBufferDecodability(Buffer.alloc(0)).decodable).toBe(false)
    expect(inspectImageBufferDecodability(Buffer.alloc(4096)).decodable).toBe(false)
    expect(
      inspectImageBufferDecodability(Buffer.from('<html><body>502 Bad Gateway</body></html>', 'utf8')).decodable,
    ).toBe(false)

    // PNG truncado antes do IEND
    const truncatedPng = VALID_1X1_PNG.subarray(0, VALID_1X1_PNG.length - 10)
    const truncRes = inspectImageBufferDecodability(truncatedPng)
    expect(truncRes.decodable).toBe(false)
    expect(truncRes.reason).toMatch(/png_truncated|png_missing_iend/)

    // PNG com payload IDAT corrompido (zlib inválido)
    const corruptedPng = Buffer.from(VALID_1X1_PNG)
    const idatIdx = corruptedPng.indexOf(Buffer.from('IDAT', 'ascii'))
    expect(idatIdx).toBeGreaterThan(0)
    corruptedPng[idatIdx + 6] ^= 0xff
    corruptedPng[idatIdx + 7] ^= 0xff
    const corruptRes = inspectImageBufferDecodability(corruptedPng)
    expect(corruptRes.decodable).toBe(false)
    expect(corruptRes.reason).toBe('png_corrupt_idat_zlib')

    // PNG com dimensões que não batem com o fluxo descompactado
    const wrongDimsPng = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      Buffer.from([0x00, 0x00, 0x00, 0x0d]),
      Buffer.from('IHDR', 'ascii'),
      Buffer.from([0x00, 0x00, 0x00, 0x10, 0x00, 0x00, 0x00, 0x10, 0x08, 0x02, 0x00, 0x00, 0x00]),
      Buffer.alloc(4),
      (() => {
        const tinyZlib = zlib.deflateSync(Buffer.from([0x00, 0xff, 0x00, 0x00]))
        const lenBuf = Buffer.alloc(4)
        lenBuf.writeUInt32BE(tinyZlib.length, 0)
        return Buffer.concat([lenBuf, Buffer.from('IDAT', 'ascii'), tinyZlib, Buffer.alloc(4)])
      })(),
      Buffer.from([0x00, 0x00, 0x00, 0x00]),
      Buffer.from('IEND', 'ascii'),
      Buffer.alloc(4),
    ])
    expect(inspectImageBufferDecodability(wrongDimsPng).reason).toBe('png_pixel_stream_length_mismatch')

    // JPEG truncado sem EOI
    const validJpg = buildMinimalValidJpeg(640, 360)
    const truncatedJpg = validJpg.subarray(0, validJpg.length - 2)
    expect(inspectImageBufferDecodability(truncatedJpg).decodable).toBe(false)
    expect(inspectImageBufferDecodability(truncatedJpg).reason).toBe('jpeg_missing_eoi')

    // WebP com RIFF truncado
    const validWebp = buildMinimalValidWebpVp8x(640, 360)
    const truncatedWebp = validWebp.subarray(0, validWebp.length - 4)
    expect(inspectImageBufferDecodability(truncatedWebp).decodable).toBe(false)
    expect(inspectImageBufferDecodability(truncatedWebp).reason).toBe('webp_truncated_riff')
  })

  it('revalida automaticamente em disco quando um arquivo válido é corrompido ou sobrescrito', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-img-decode-'))
    tempDirs.push(dir)
    const filePath = path.join(dir, 'frame.png')

    fs.writeFileSync(filePath, VALID_1X1_PNG)
    expect(isImageFileDecodable(filePath).decodable).toBe(true)

    // Sobrescreve com bytes de lixo (> 0 bytes, tamanho diferente) — cache deve invalidar e rejeitar!
    fs.writeFileSync(filePath, Buffer.alloc(1024, 0x41))
    const corrupted = isImageFileDecodable(filePath)
    expect(corrupted.decodable).toBe(false)
    expect(corrupted.reason).toBe('unrecognized_image_signature')
  })
})
