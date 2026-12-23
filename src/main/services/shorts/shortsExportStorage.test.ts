import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShortsClip } from '../../../shared/shorts'
import { commitShortsExport, prepareShortsExport, resolveShortsExportRoot } from './shortsExportStorage'

let temp: string
let projectRoot: string
let otherRoot: string

beforeEach(() => {
  temp = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-shorts-export-'))
  projectRoot = fs.mkdirSync(path.join(temp, 'Faithful God'), { recursive: true })!
  otherRoot = fs.mkdirSync(path.join(temp, 'Another song'), { recursive: true })!
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(temp, { recursive: true, force: true })
})

const previous = (exportedPath: string) => ({ exportedPath } as ShortsClip)

describe('pasta de exportação de Shorts', () => {
  it('usa a pasta vinculada ao projeto em vez de uma pasta de exportação anterior', () => {
    const job = { clips: [previous(path.join(otherRoot, 'Shorts', 'old.mp4'))] }
    expect(resolveShortsExportRoot(job, { projectFolderPath: projectRoot })).toBe(projectRoot)
    expect(resolveShortsExportRoot(job, { projectFolderPath: null })).toBeNull()
    expect(resolveShortsExportRoot(job, { projectFolderPath: path.join(temp, 'missing') })).toBeNull()
  })

  it('reutiliza a raiz escolhida anteriormente no projeto avulso, mas não adivinha entre várias raízes', () => {
    expect(resolveShortsExportRoot({ clips: [] }, null)).toBeNull()
    const clip = previous(path.join(projectRoot, 'Shorts', 'song-short-1.mp4'))
    expect(resolveShortsExportRoot({ clips: [clip] }, null)).toBe(projectRoot)
    expect(resolveShortsExportRoot({ clips: [clip, previous(path.join(otherRoot, 'Shorts', 'song-short-2.mp4'))] }, null)).toBeNull()
  })

  it('cria Shorts dentro da raiz, preserva a numeração e publica apenas o MP4 final', async () => {
    const { directory, workDir, renderedPath } = prepareShortsExport(projectRoot)
    expect(directory).toBe(path.join(projectRoot, 'Shorts'))
    expect(fs.existsSync(directory)).toBe(true)
    fs.writeFileSync(renderedPath, 'mp4 de demonstração')
    const lyric = await commitShortsExport(renderedPath, directory, 'Faithful God.mp4', 3, ['Lift him high'])
    const again = await commitShortsExport(renderedPath, directory, 'Faithful God.mp4', 3, ['Lift him high'])
    expect([lyric, again].map((file) => path.basename(file))).toEqual(['Lift him high.mp4', 'Lift him high 2.mp4'])
    fs.rmSync(lyric); fs.rmSync(again)
    const output = await commitShortsExport(renderedPath, directory, 'Faithful God.mp4', 3)
    expect(output).toBe(path.join(projectRoot, 'Shorts', 'Faithful God-short-3.mp4'))
    expect(fs.readFileSync(output, 'utf8')).toBe('mp4 de demonstração')
    fs.rmSync(workDir, { recursive: true })
    expect(fs.readdirSync(directory)).toEqual(['Faithful God-short-3.mp4'])
  })

  it('mantém o arquivo antigo e escolhe nomes distintos em exportações simultâneas', async () => {
    const first = prepareShortsExport(projectRoot)
    const second = prepareShortsExport(projectRoot)
    fs.writeFileSync(path.join(first.directory, 'Faithful God-short-1.mp4'), 'original')
    fs.writeFileSync(first.renderedPath, 'nova renderização A')
    fs.writeFileSync(second.renderedPath, 'nova renderização B')
    const results = await Promise.all([
      commitShortsExport(first.renderedPath, first.directory, 'Faithful God.mp4', 1),
      commitShortsExport(second.renderedPath, second.directory, 'Faithful God.mp4', 1),
    ])
    expect(results.map((file) => path.basename(file)).sort()).toEqual(['Faithful God-short-1-v2.mp4', 'Faithful God-short-1-v3.mp4'])
    expect(fs.readFileSync(path.join(first.directory, 'Faithful God-short-1.mp4'), 'utf8')).toBe('original')
    expect(fs.readFileSync(results[0], 'utf8')).toBe('nova renderização A')
    expect(fs.readFileSync(results[1], 'utf8')).toBe('nova renderização B')
  })

  it('usa cópia exclusiva quando o volume não permite hard links', async () => {
    const storage = prepareShortsExport(projectRoot)
    fs.writeFileSync(storage.renderedPath, 'novo MP4')
    const collision = path.join(storage.directory, 'Faithful God-short-2.mp4')
    fs.writeFileSync(collision, 'antigo MP4')
    vi.spyOn(fs.promises, 'link').mockRejectedValue(Object.assign(new Error('unsupported'), { code: 'ENOTSUP' }))
    const saved = await commitShortsExport(storage.renderedPath, storage.directory, 'Faithful God.mp4', 2)
    expect(saved).toBe(path.join(storage.directory, 'Faithful God-short-2-v2.mp4'))
    expect(fs.readFileSync(collision, 'utf8')).toBe('antigo MP4')
    expect(fs.readFileSync(saved, 'utf8')).toBe('novo MP4')
  })

  it('não cria pasta solta se a raiz do projeto não existe', () => {
    expect(() => prepareShortsExport(path.join(temp, 'missing'))).toThrow('pasta do projeto')
    expect(fs.existsSync(path.join(temp, 'missing'))).toBe(false)
  })
})
