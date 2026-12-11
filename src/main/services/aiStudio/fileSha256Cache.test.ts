import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearFileSha256CacheForTest, sha256OfFileCached } from './fileSha256Cache'

const sha = (b: Buffer) => crypto.createHash('sha256').update(b).digest('hex')

describe('hash das imagens de referência com cache', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-sha-cache-'))
  afterEach(() => {
    vi.restoreAllMocks()
    clearFileSha256CacheForTest()
  })

  it('não relê a imagem enquanto ela não muda, e recalcula assim que o arquivo é trocado', () => {
    const file = path.join(dir, 'ref.png')
    fs.writeFileSync(file, Buffer.from('versao-1'))
    const read = vi.spyOn(fs, 'readFileSync')

    expect(sha256OfFileCached(file)).toEqual({ sha256: sha(Buffer.from('versao-1')), size: 8 })
    sha256OfFileCached(file)
    sha256OfFileCached(file)
    expect(read).toHaveBeenCalledTimes(1)

    fs.writeFileSync(file, Buffer.from('versao-2-maior'))
    const later = new Date(Date.now() + 5_000)
    fs.utimesSync(file, later, later)
    expect(sha256OfFileCached(file).sha256).toBe(sha(Buffer.from('versao-2-maior')))
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('arquivo apagado continua dando erro, como antes', () => {
    expect(() => sha256OfFileCached(path.join(dir, 'sumiu.png'))).toThrow()
  })
})
