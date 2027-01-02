import { afterAll, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-userdata-'))
// O perfil isolado global da suíte (ATLAS_USER_DATA_DIR) tem precedência sobre app.getPath: alinha ao mock.
process.env.ATLAS_USER_DATA_DIR = userData

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => userData,
    getAppPath: () => process.cwd(),
  },
}))

import { isAllowedImagePath, localImageThumbUrl, localImageUrl } from './localImageUrl'
import { parseThumbWidth } from './imageThumbnails'

const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function writeImage(...segments: string[]): string {
  const file = path.join(...segments)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, TINY_PNG)
  return file
}

afterAll(() => {
  fs.rmSync(userData, { recursive: true, force: true })
})

describe('localImageUrl', () => {
  it('serve imagens de lipsync-refs e channels via atlas-media com cache-bust', () => {
    const scene = writeImage(userData, 'lipsync-refs', 'p1', 'cena 1.png')
    const avatar = writeImage(userData, 'channels', 'c1', 'avatar.jpg')
    const sceneUrl = localImageUrl(scene)
    expect(sceneUrl).toMatch(/^atlas-media:\/\/local\/\?p=/)
    expect(sceneUrl).toContain(encodeURIComponent(path.resolve(scene)))
    expect(sceneUrl).toMatch(/&v=\d+-\d+$/)
    expect(localImageUrl(avatar)).toMatch(/^atlas-media:/)
  })

  it('mantém data URL para caminhos legados fora das pastas do userData', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-legacy-'))
    try {
      const legacy = writeImage(dir, 'thumb.png')
      expect(localImageUrl(legacy)).toMatch(/^data:image\/png;base64,/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('retorna null para caminho vazio, inexistente ou arquivo vazio', () => {
    expect(localImageUrl(null)).toBeNull()
    expect(localImageUrl('   ')).toBeNull()
    expect(localImageUrl(path.join(userData, 'lipsync-refs', 'nao-existe.png'))).toBeNull()
    const empty = path.join(userData, 'channels', 'vazio.png')
    fs.mkdirSync(path.dirname(empty), { recursive: true })
    fs.writeFileSync(empty, '')
    expect(localImageUrl(empty)).toBeNull()
  })

  it('gera URL de miniatura só para imagens do userData', () => {
    const scene = writeImage(userData, 'lipsync-refs', 'thumb', 'cena.jpg')
    const thumb = localImageThumbUrl(scene, 360)
    expect(thumb).toMatch(/^atlas-media:\/\/local\/\?p=.*&v=\d+-\d+&w=360$/)
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-legacy-thumb-'))
    try {
      expect(localImageThumbUrl(writeImage(dir, 'thumb.png'), 360)).toBeNull()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
    expect(localImageThumbUrl('', 360)).toBeNull()
  })

  it('gera miniatura das artes do Flow, na prévia e na pasta do pacote de lançamento', () => {
    for (const parts of [['flow-videos', 'p', 'previews', 'lote-1', 'cena-01', 'v1.jpg'], ['release-packages', 'p', 'flow-videos', 'lote-1', 'cena-01', 'v1.jpg']]) {
      expect(localImageThumbUrl(writeImage(userData, ...parts), 640)).toMatch(/^atlas-media:.*&w=640$/)
    }
    expect(isAllowedImagePath(path.join(userData, 'flow-videos', 'p', 'cena-meta.json'))).toBe(false)
  })

  it('gera miniatura das referências visuais do Atlas Preview e rejeita arquivos não-imagem', () => {
    const look = writeImage(userData, 'atlas-preview', 'preview-1', 'references', 'look.png')
    expect(localImageThumbUrl(look, 320)).toMatch(/^atlas-media:\/\/local\/\?p=.*&v=\d+-\d+&w=320$/)
    expect(isAllowedImagePath(path.join(userData, 'atlas-preview', 'preview-1', 'plan.json'))).toBe(false)
  })

  it('aceita e enquadra larguras de UI nos buckets fechados (360 / 1080), rejeitando valores inválidos ou acima de 1920', () => {
    expect(parseThumbWidth('160')).toBe(360)
    expect(parseThumbWidth('320')).toBe(360)
    expect(parseThumbWidth('360')).toBe(360)
    expect(parseThumbWidth('480')).toBe(360)
    expect(parseThumbWidth('640')).toBe(1080)
    expect(parseThumbWidth('720')).toBe(1080)
    expect(parseThumbWidth('1080')).toBe(1080)
    expect(parseThumbWidth('1280')).toBe(1080)
    expect(parseThumbWidth('5000')).toBeNull()
    expect(parseThumbWidth('0')).toBeNull()
    expect(parseThumbWidth('-10')).toBeNull()
    expect(parseThumbWidth(null)).toBeNull()
    expect(parseThumbWidth('abc')).toBeNull()
  })

  it('permite imagens dentro de workspaces do Creative Runtime via atlas-media e rejeita não-imagens', () => {
    const prevRuntimeHome = process.env.ATLAS_CREATIVE_RUNTIME_HOME
    const runtimeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-cr-home-'))
    process.env.ATLAS_CREATIVE_RUNTIME_HOME = runtimeHome
    try {
      const preview = writeImage(runtimeHome, 'workspaces', 'proj-1', 'default', 'remotion', 'intro_v1', 'preview_frame.png')
      expect(isAllowedImagePath(preview)).toBe(true)
      expect(localImageUrl(preview)).toMatch(/^atlas-media:\/\/local\/\?p=.*&v=\d+-\d+$/)
      expect(localImageThumbUrl(preview, 360)).toMatch(/^atlas-media:\/\/local\/\?p=.*&v=\d+-\d+&w=360$/)
      expect(isAllowedImagePath(path.join(runtimeHome, 'workspaces', 'proj-1', 'default', 'remotion', 'intro_v1', 'remotion.manifest.json'))).toBe(false)
      expect(isAllowedImagePath(path.join(runtimeHome, 'cache', 'leak.png'))).toBe(false)
    } finally {
      if (prevRuntimeHome === undefined) delete process.env.ATLAS_CREATIVE_RUNTIME_HOME
      else process.env.ATLAS_CREATIVE_RUNTIME_HOME = prevRuntimeHome
      fs.rmSync(runtimeHome, { recursive: true, force: true })
    }
  })

  it('não libera arquivos fora das pastas de imagem nem extensões não-imagem', () => {
    expect(isAllowedImagePath(path.join(userData, 'atlas-studio.db'))).toBe(false)
    expect(isAllowedImagePath(path.join(userData, 'channels', 'segredo.txt'))).toBe(false)
    expect(isAllowedImagePath(path.join(userData, 'channels', '..', 'x.png'))).toBe(false)
    expect(isAllowedImagePath(path.join(userData, 'channels'))).toBe(false)
    expect(isAllowedImagePath(path.join(userData, 'channels', 'a', 'b.webp'))).toBe(true)
  })
})
