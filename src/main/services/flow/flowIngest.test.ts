import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { moveDownloadedFileToProjectRoot, scanProjectRootNumberedImages } from './flowIngest'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
})

describe('flowIngest', () => {
  it('move arquivo 4K temporário para a raiz do projeto como 1.png e apaga o temporário', () => {
    const downloadsDir = makeTempDir('atlas-dl-')
    const projectDir = makeTempDir('atlas-proj-')
    const tempFile = path.join(downloadsDir, 'flow_raw_abc123.png')
    fs.writeFileSync(tempFile, Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]))

    const res = moveDownloadedFileToProjectRoot({
      tempFilePath: tempFile,
      projectFolderPath: projectDir,
      sceneNumber: 1,
      mimeType: 'image/png',
    })

    expect(res.fileName).toBe('1.png')
    expect(res.savedPath).toBe(path.join(projectDir, '1.png'))
    expect(res.replaced).toBe(false)
    expect(fs.existsSync(res.savedPath)).toBe(true)
    expect(fs.existsSync(tempFile)).toBe(false)
  })

  it('substitui extensão antiga da mesma cena (ex.: 2.jpg -> 2.png) e escaneia a pasta corretamente', () => {
    const downloadsDir = makeTempDir('atlas-dl-')
    const projectDir = makeTempDir('atlas-proj-')
    fs.writeFileSync(path.join(projectDir, '2.jpg'), Buffer.from('old'))
    const tempFile = path.join(downloadsDir, 'flow_new.png')
    fs.writeFileSync(tempFile, Buffer.from('new-4k-png'))

    const res = moveDownloadedFileToProjectRoot({
      tempFilePath: tempFile,
      projectFolderPath: projectDir,
      sceneNumber: 2,
      mimeType: 'image/png',
    })

    expect(res.replaced).toBe(true)
    expect(fs.existsSync(path.join(projectDir, '2.jpg'))).toBe(false)
    expect(fs.readFileSync(path.join(projectDir, '2.png'), 'utf8')).toBe('new-4k-png')

    const scanned = scanProjectRootNumberedImages(projectDir)
    expect(scanned.get(2)).toBe(path.join(projectDir, '2.png'))
    expect(scanned.size).toBe(1)
  })
})
