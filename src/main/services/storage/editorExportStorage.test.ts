import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { editorExportFileName, ensureEditorExportDirectory, holdDeliveryFolder, isDeliveringInto, reserveDeliveryPath } from './editorExportStorage'

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-export-storage-')) })
afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

describe('Destino das exportações do Editor', () => {
  it('cria Exportação apenas quando necessário e preserva arquivos já existentes', () => {
    const project = path.join(root, 'Projeto')
    const directory = ensureEditorExportDirectory(project)
    expect(directory).toBe(path.join(project, 'Exportação'))
    expect(fs.statSync(directory).isDirectory()).toBe(true)
    const old = path.join(directory, 'Clipe.mp4')
    fs.writeFileSync(old, 'vídeo existente')
    expect(ensureEditorExportDirectory(project)).toBe(directory)
    expect(fs.readFileSync(old, 'utf8')).toBe('vídeo existente')
  })
  it('usa o nome solicitado sem permitir que uma rota antiga mude o diretório ou o formato', () => {
    expect(editorExportFileName('Minha música', 'mp4')).toBe('Minha música.mp4')
    expect(editorExportFileName('Minha música', 'mp4', 'D:/outra pasta/Meu clipe.mov')).toBe('Meu clipe.mp4')
    expect(editorExportFileName('Projeto - alpha', 'mov', 'C:\\Outro\\render.mp4')).toBe('render.mov')
    expect(editorExportFileName('Projeto', 'json', '../../CON.json')).toBe('_CON.json')
    const directory = ensureEditorExportDirectory(root)
    const reserved = reserveDeliveryPath(directory, editorExportFileName('Projeto', 'mp4', '../../Outro/clipe.mp4'))
    try {
      expect(reserved.filePath).toBe(path.join(directory, 'clipe.mp4'))
      expect(() => reserveDeliveryPath(directory, '../outro.mp4')).toThrow(/inválido/)
    } finally { reserved.release() }
  })
  it('sinaliza destino inválido em vez de cair na raiz ou em outro projeto', () => {
    fs.writeFileSync(path.join(root, 'Exportação'), 'não é uma pasta')
    expect(() => ensureEditorExportDirectory(root)).toThrow()
  })

  it('avisa enquanto alguma gravação usa a pasta do projeto', () => {
    const root = path.resolve('musica', 'Graça'), { release } = reserveDeliveryPath(path.join(root, 'Exportação'), 'clipe.mp4')
    expect([isDeliveringInto(root), isDeliveringInto(root + ' 2')]).toEqual([true, false])
    release()
    expect(isDeliveringInto(root)).toBe(false)
    const free = holdDeliveryFolder(path.join(root, 'Shorts'))
    expect(isDeliveringInto(root)).toBe(true)
    free()
    expect(isDeliveringInto(root)).toBe(false)
  })
})
