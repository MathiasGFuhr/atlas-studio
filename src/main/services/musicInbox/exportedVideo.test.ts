import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { hasFinalExport } from './exportedVideo'

let root: string
let finalVideo: string

function preview(id: string, sourceProjectId: string, editorProjectId: string): void {
  const dir = path.join(root, id)
  fs.mkdirSync(path.join(dir, 'video-production'), { recursive: true })
  fs.writeFileSync(path.join(dir, 'plan.json'), JSON.stringify({ sourceProjectId }))
  fs.writeFileSync(path.join(dir, 'video-production', 'state.json'), JSON.stringify({ editorProjectId }))
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-inbox-export-'))
  finalVideo = path.join(root, 'final.mp4')
  fs.writeFileSync(finalVideo, 'video')
})

afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

const check = (editor: Array<{ id: string; musicProjectId: string | null; lastExportPath: string | null }>) =>
  hasFinalExport('p1', { previewRoot: root, listEditorProjects: () => editor })

describe('vídeo final de um projeto a fazer', () => {
  it('sem edição ou sem exportação, não está pronto', () => {
    expect(check([])).toBe(false)
    expect(check([{ id: 'e1', musicProjectId: 'p1', lastExportPath: null }])).toBe(false)
    expect(check([{ id: 'e1', musicProjectId: 'p1', lastExportPath: path.join(root, 'sumiu.mp4') }])).toBe(false)
    expect(check([{ id: 'e1', musicProjectId: 'outro', lastExportPath: finalVideo }])).toBe(false)
  })

  it('exportação da edição ligada ao projeto conta', () => {
    expect(check([{ id: 'e1', musicProjectId: 'p1', lastExportPath: finalVideo }])).toBe(true)
  })

  it('exportação da edição criada pelo Atlas Preview deste projeto conta', () => {
    preview('a', 'p1', 'e9')
    expect(check([{ id: 'e9', musicProjectId: null, lastExportPath: finalVideo }])).toBe(true)
  })

  it('edição de Preview de outro projeto não conta', () => {
    preview('a', 'outro', 'e9')
    expect(check([{ id: 'e9', musicProjectId: null, lastExportPath: finalVideo }])).toBe(false)
  })

  it('vídeo movido à mão para "Prontos" continua contando, junto com a pasta ou dentro de outra', () => {
    const singer = path.join(root, 'Cantor')
    const direct = path.join('Música', 'Exportação', 'Música.mp4')
    const nested = path.join('Atlas Preview · Outra', 'Exportação', 'Outra.mp4')
    for (const file of [path.join(singer, 'Prontos', direct), path.join(singer, 'Prontos', 'Outra', nested)]) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, 'video')
    }
    expect(check([{ id: 'e1', musicProjectId: 'p1', lastExportPath: path.join(singer, direct) }])).toBe(true)
    preview('a', 'p1', 'e9')
    expect(check([{ id: 'e9', musicProjectId: 'copia', lastExportPath: path.join(singer, nested) }])).toBe(true)
    expect(check([{ id: 'e1', musicProjectId: 'p1', lastExportPath: path.join(singer, 'Sumiu', 'Exportação', 'Sumiu.mp4') }])).toBe(false)
  })
})
