import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  findFlowPromptDocumentInFolder,
  matchReferenceTagFromFileName,
  listWatchableReferenceDirs,
  scanFolderForReferenceTags,
  scanSelectedReferenceFolder,
} from './flowFolderSync'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    try {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  }
})

describe('flowFolderSync', () => {
  it('identifica tags conhecidas, acentos, colchetes e tags customizadas; ignora cenas numeradas', () => {
    expect(matchReferenceTagFromFileName('cantor.png')).toBe('cantor')
    expect(matchReferenceTagFromFileName('Cenário 2.jpg')).toBe('cenario')
    expect(matchReferenceTagFromFileName('banda_show.webp')).toBe('banda')
    expect(matchReferenceTagFromFileName('mic.png')).toBe('microfone')
    expect(matchReferenceTagFromFileName('violão.png')).toBe('violao')
    expect(matchReferenceTagFromFileName('[piano_cauda].png')).toBe('piano_cauda')
    expect(matchReferenceTagFromFileName('luz_palco.jpg', ['luz_palco'])).toBe('luz_palco')

    // Cenas numeradas e arquivos aleatórios não viram tags
    expect(matchReferenceTagFromFileName('1.png')).toBeNull()
    expect(matchReferenceTagFromFileName('16.jpg')).toBeNull()
    expect(matchReferenceTagFromFileName('thumbnail_youtube.png')).toBeNull()
    expect(matchReferenceTagFromFileName('cantor.mp3')).toBeNull()
  })

  it('importa todas as imagens compatíveis da pasta escolhida e refs, inclusive sem nome de tag', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-selected-refs-'))
    tempDirs.push(root)
    fs.mkdirSync(path.join(root, 'refs'))
    fs.mkdirSync(path.join(root, 'other'))
    for (const name of ['cantora.PNG', 'banda.jpg', 'unknown.webp', '1.png', 'notes.txt', 'animation.gif']) {
      fs.writeFileSync(path.join(root, name), 'dummy')
    }
    fs.writeFileSync(path.join(root, 'refs', 'mic.jpeg'), 'dummy')
    fs.writeFileSync(path.join(root, 'other', 'other.png'), 'dummy')
    const found = scanSelectedReferenceFolder(root)
    expect(found.map(x => [x.name, x.tagKey])).toEqual([
      ['1', null], ['banda','banda'], ['cantora','cantor'], ['unknown',null], ['mic','microfone'],
    ])
    expect(new Set(found.map(x => x.localPath)).size).toBe(5)
  })

  it('escaneia raiz do projeto e subpasta refs agrupando imagens por tag', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-refs-'))
    tempDirs.push(dir)
    const refsDir = path.join(dir, 'refs')
    fs.mkdirSync(refsDir, { recursive: true })

    fs.writeFileSync(path.join(dir, 'cantor.png'), 'a')
    fs.writeFileSync(path.join(dir, 'cantor 2.jpg'), 'b')
    fs.writeFileSync(path.join(dir, 'cenario.webp'), 'c')
    fs.writeFileSync(path.join(dir, '1.png'), 'scene-output')
    fs.writeFileSync(path.join(refsDir, 'violao.png'), 'd')
    fs.writeFileSync(path.join(refsDir, 'microfone.png'), 'e')

    const found = scanFolderForReferenceTags(dir)
    expect(found.get('cantor')).toEqual([path.join(dir, 'cantor.png'), path.join(dir, 'cantor 2.jpg')])
    expect(found.get('cenario')).toEqual([path.join(dir, 'cenario.webp')])
    expect(found.get('violao')).toEqual([path.join(refsDir, 'violao.png')])
    expect(found.get('microfone')).toEqual([path.join(refsDir, 'microfone.png')])
    expect(found.has('1')).toBe(false)
  })

  it('busca referências em pastas com nomes usuais e não segue atalhos para fora do projeto', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ref-scope-'))
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ref-outside-'))
    tempDirs.push(root, outside)
    const references = path.join(root, '00_Referências')
    fs.mkdirSync(references)
    fs.writeFileSync(path.join(references, 'cantora.png'), 'fixture')
    fs.writeFileSync(path.join(outside, 'banda.png'), 'fixture')
    fs.symlinkSync(outside, path.join(root, 'refs'), 'junction')
    expect(listWatchableReferenceDirs(root)).toEqual([root, references])
    const result = scanFolderForReferenceTags(root)
    expect(result.get('cantor')).toEqual([path.join(references, 'cantora.png')])
    expect(result.has('banda')).toBe(false)
  })

  it('detecta automaticamente o documento de direção Flow (.txt/.md) na pasta do projeto e ignora trechos numerados', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-doc-'))
    tempDirs.push(dir)

    fs.writeFileSync(path.join(dir, '1.txt'), '1- trecho da letra do corte 1')
    fs.writeFileSync(path.join(dir, 'notas.txt'), 'anotacoes soltas sem prompts')
    fs.writeFileSync(
      path.join(dir, 'direcao-pai-nosso.md'),
      `CENA 01\nFLOW — IMAGEM\n[cenario] [cantor]. Close-up cinematografico.\n\nCENA 02\nFLOW — IMAGEM\n[cenario] [banda]. Plano aberto da banda.`,
    )

    const doc = findFlowPromptDocumentInFolder(dir)
    expect(doc).not.toBeNull()
    expect(doc?.fileName).toBe('direcao-pai-nosso.md')
    expect(doc?.entries.map((e) => e.number)).toEqual([1, 2])
  })
})
