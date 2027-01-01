import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../audio/ffmpeg', () => ({ runFfmpegResult: vi.fn() }))
import { findArtistLogoFolder, readLogoShape } from './artistLogoLibrary'

let root = ''
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-logos-')) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

/** Imagem transparente com um retângulo pintado. */
const image = (w: number, h: number, box: [number, number, number, number], color: (x: number) => [number, number, number]) => {
  const px = new Uint8Array(w * h * 4)
  for (let y = box[1]; y < box[1] + box[3]; y += 1) for (let x = box[0]; x < box[0] + box[2]; x += 1) {
    if ((x + y) % 3 === 0) continue
    px.set([...color(x), 255], (y * w + x) * 4)
  }
  return px
}

describe('Logotipos do artista', () => {
  it('acha a pasta de marcas dentro da pasta do artista, com as grafias que existem', () => {
    for (const [i, name] of ["marca d'agua", "marca d' agua", 'Marca d’Água', 'matthew_g_10_marcas_dagua_png', 'Logos'].entries()) {
      const artist = path.join(root, `artista-${i}`), folder = path.join(artist, name)
      fs.mkdirSync(path.join(artist, 'A fazer'), { recursive: true })
      fs.mkdirSync(folder)
      expect(findArtistLogoFolder(artist)).toBeNull()
      fs.writeFileSync(path.join(folder, 'logo.png'), 'x')
      expect(findArtistLogoFolder(artist)).toBe(folder)
    }
    expect(findArtistLogoFolder(path.join(root, 'não existe'))).toBeNull()
    expect(findArtistLogoFolder(null)).toBeNull()
  })

  it('recorta rente e separa desenho de uma cor só de brasão colorido', () => {
    const flat = readLogoShape(image(100, 50, [10, 20, 60, 20], () => [20, 20, 20]), 100, 50)!
    expect(flat.flat).toBe(true)
    expect(flat.aspect).toBeCloseTo(3, 1)
    expect(flat.box.x).toBeCloseTo(0.1, 1)
    expect(readLogoShape(image(100, 50, [10, 20, 60, 20], (x) => (x < 40 ? [250, 200, 40] : [10, 20, 90])), 100, 50)!.flat).toBe(false)
  })

  it('recusa imagem vazia ou sem transparência', () => {
    expect(readLogoShape(new Uint8Array(100 * 50 * 4), 100, 50)).toBeNull()
    expect(readLogoShape(new Uint8Array(100 * 50 * 4).fill(255), 100, 50)).toBeNull()
  })
})
