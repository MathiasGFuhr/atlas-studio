import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isLipSyncProjectComplete } from './lipSyncProjectCompletion'

describe('visibilidade de projetos LipSync pelos vídeos salvos', () => {
  let root: string
  let out: string
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-lipsync-completion-'))
    out = path.join(root, 'lipsync')
    fs.mkdirSync(out)
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))
  const write = (name: string, contents = 'video') => fs.writeFileSync(path.join(out, name), contents)

  it('só conclui quando cada número esperado tem arquivo final, não pela quantidade', () => {
    write('1.mp4')
    write('1 1.mp4')
    write('3.mov')
    write('4.mp4')
    expect(isLipSyncProjectComplete(root, 3)).toBe(false)
    write('02.webm')
    expect(isLipSyncProjectComplete(root, 3)).toBe(true)
    expect(isLipSyncProjectComplete(root, 5)).toBe(false)
    fs.unlinkSync(path.join(out, '02.webm'))
    expect(isLipSyncProjectComplete(root, 3)).toBe(false)
  })

  it('não considera download parcial, vazio, diretório ou vídeo na pasta errada', () => {
    write('1.mp4.part')
    write('1.mp4', '')
    fs.mkdirSync(path.join(out, '1.mov'))
    fs.writeFileSync(path.join(root, '1.mp4'), 'outro vídeo')
    expect(isLipSyncProjectComplete(root, 1)).toBe(false)
    write('1 1.mp4')
    expect(isLipSyncProjectComplete(root, 1)).toBe(true)
  })

  it('usa cortes numerados para projetos sem referências ativas, sem supor conclusão de pasta sem cenas', () => {
    write('1.mp4')
    expect(isLipSyncProjectComplete(root, 0)).toBe(false)
    fs.writeFileSync(path.join(root, '1.mp3'), 'corte 1')
    fs.writeFileSync(path.join(root, '2.mp3'), 'corte 2')
    expect(isLipSyncProjectComplete(root, 0)).toBe(false)
    write('2.mp4')
    expect(isLipSyncProjectComplete(root, 0)).toBe(true)
  })

  it('mantém projeto sem pasta ou sem saída pendente, sem criar diretório', () => {
    expect(isLipSyncProjectComplete(null, 1)).toBe(false)
    const missing = path.join(root, 'missing')
    expect(isLipSyncProjectComplete(missing, 1)).toBe(false)
    expect(fs.existsSync(missing)).toBe(false)
  })
})
