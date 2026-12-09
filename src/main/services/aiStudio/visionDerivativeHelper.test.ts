import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import { prepareVisionImageBatch, prepareVisionImageDerivative } from './visionDerivativeHelper'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!
    try {
      fs.rmSync(d, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
})

function makeLargeValidPng(width: number, height: number): Buffer {
  // Gera PNG RGB válido com ruído determinístico suficiente para ultrapassar 280 KB
  const rowSize = width * 3 + 1
  const raw = Buffer.alloc(rowSize * height)
  let seed = 0x12345678
  for (let y = 0; y < height; y += 1) {
    const row = y * rowSize
    raw[row] = 0
    for (let x = 0; x < width; x += 1) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const idx = row + 1 + x * 3
      raw[idx] = (seed >>> 16) & 0xff
      raw[idx + 1] = (seed >>> 8) & 0xff
      raw[idx + 2] = seed & 0xff
    }
  }
  const crc32 = (buf: Buffer): number => {
    let c = 0xffffffff
    for (let i = 0; i < buf.length; i += 1) {
      c ^= buf[i]!
      for (let k = 0; k < 8; k += 1) c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer): Buffer => {
    const t = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0)
    return Buffer.concat([len, t, data, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const idat = zlib.deflateSync(raw, { level: 1 })
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

describe('visionDerivativeHelper — Derivados leves cacheados para visão multimodal (P06 / QC)', () => {
  it('gera derivado JPEG leve para PNG grande preservando original intacto e acerta cache em disco na 2ª chamada', async () => {
    const root = makeTempDir('atlas-vision-deriv-')
    const cacheDir = path.join(root, '_vision_cache')
    const bigPngPath = path.join(root, 'big-sheet.png')
    const pngBuf = makeLargeValidPng(640, 480)
    expect(pngBuf.length).toBeGreaterThan(280 * 1024)
    fs.writeFileSync(bigPngPath, pngBuf)

    const first = await prepareVisionImageDerivative(bigPngPath, {
      cacheDir,
      maxLongEdgePx: 512,
      qscale: 4,
    })
    expect(first.originalPath).toBe(path.resolve(bigPngPath))
    expect(first.originalBytes).toBe(pngBuf.length)
    // Original permanece 100% intacto
    expect(fs.readFileSync(bigPngPath).equals(pngBuf)).toBe(true)

    expect(first.usedDerivative).toBe(true)
    expect(first.visionBytes).toBeLessThan(first.originalBytes)
    expect(first.visionPath.endsWith('.jpg')).toBe(true)
    expect(first.cacheHit).toBe(false)

    const second = await prepareVisionImageDerivative(bigPngPath, {
      cacheDir,
      maxLongEdgePx: 512,
      qscale: 4,
    })
    expect(second.usedDerivative).toBe(true)
    expect(second.cacheHit).toBe(true)
    expect(second.visionPath).toBe(first.visionPath)

    const batch = await prepareVisionImageBatch([bigPngPath], {
      cacheDir,
      maxLongEdgePx: 512,
      qscale: 4,
    })
    expect(batch).toHaveLength(1)
    expect(batch[0]!.visionPath).toBe(first.visionPath)
  })

  it('reutiliza diretamente arquivos pequenos sem converter', async () => {
    const root = makeTempDir('atlas-vision-small-')
    const smallPath = path.join(root, 'tiny.jpg')
    fs.writeFileSync(smallPath, Buffer.alloc(1024, 0xff))
    const res = await prepareVisionImageDerivative(smallPath, {
      cacheDir: path.join(root, '_cache'),
    })
    expect(res.usedDerivative).toBe(false)
    expect(res.visionPath).toBe(path.resolve(smallPath))
  })
})
