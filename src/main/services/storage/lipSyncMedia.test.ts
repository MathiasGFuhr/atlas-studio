import { describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getAppPath: () => process.cwd(),
  },
}))

import { archiveLipSyncRefToProjectFolder, importLipSyncImage, removeLipSyncImage } from './lipSyncMedia'

describe('archiveLipSyncRefToProjectFolder', () => {
  it('grava o trecho e o prompt sem exigir imagem', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-lipsync-'))
    try {
      const saved = archiveLipSyncRefToProjectFolder({
        sourceImagePath: '',
        projectFolder: dir,
        label: 'Refrão',
        prompt: 'Cantor olha para a câmera',
        lyrics: 'vem comigo',
        refId: 'abc12345-rest',
      })
      expect(saved.imagePath).toBe('')
      expect(fs.existsSync(saved.promptPath)).toBe(true)
      expect(fs.readFileSync(saved.promptPath, 'utf8')).toContain('vem comigo')
      expect(fs.readFileSync(saved.promptPath, 'utf8')).toContain('Cantor olha para a câmera')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('grava o texto mesmo se o arquivo de imagem sumiu', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-lipsync-'))
    try {
      const saved = archiveLipSyncRefToProjectFolder({
        sourceImagePath: path.join(dir, 'nao-existe.png'),
        projectFolder: dir,
        label: 'Banda',
        prompt: 'Banda no palco',
        lyrics: 'refrão',
        refId: 'banda1234-rest',
      })
      expect(saved.imagePath).toBe('')
      expect(fs.existsSync(saved.promptPath)).toBe(true)
      expect(fs.readFileSync(saved.promptPath, 'utf8')).toContain('Banda no palco')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

describe('importLipSyncImage', () => {
  it('aceita frames 4K do Google Flow acima de 12 MB (ex.: 13 MB) e recusa acima de 50 MB', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-lipsync-img-'))
    let importedPath: string | null = null
    try {
      const flow4k = path.join(dir, '7.jpg')
      fs.writeFileSync(flow4k, Buffer.alloc(13 * 1024 * 1024, 0xff))
      importedPath = importLipSyncImage(flow4k, 'test-flow-4k-ref')
      expect(fs.existsSync(importedPath)).toBe(true)
      expect(fs.statSync(importedPath).size).toBe(13 * 1024 * 1024)

      const huge = path.join(dir, 'huge.jpg')
      const fd = fs.openSync(huge, 'w')
      try {
        fs.ftruncateSync(fd, 51 * 1024 * 1024)
      } finally {
        fs.closeSync(fd)
      }
      expect(() => importLipSyncImage(huge, 'test-huge-ref')).toThrow(/50 MB/)
    } finally {
      if (importedPath) removeLipSyncImage(importedPath)
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
