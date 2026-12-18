import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findFlowPromptDocument, getFlowProjectPromptDocument } from './flowPromptDocument'
import { parseFlowPromptsForImport } from '../../../shared/scenePromptImport'

vi.mock('../../repositories/projectRepository', () => ({ projectRepository: { get: vi.fn() } }))

const direction = (prompt: string) => [
  '1- CENA 01 — Abertura',
  'FLOW — IMAGEM',
  '```',
  prompt,
  '```',
  'ComfyUI',
  '```',
  'Movimento da boca — não é prompt de imagem',
  '```',
].join('\n')

describe('Busca automática de roteiro Flow na pasta vinculada', () => {
  let root: string
  let a: string
  let b: string
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-script-'))
    a = path.join(root, 'Born Is The King')
    b = path.join(root, 'Faithful God')
    fs.mkdirSync(a)
    fs.mkdirSync(b)
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))

  it('lê só o documento do projeto solicitado, extrai o número e o prompt de imagem', async () => {
    fs.writeFileSync(path.join(a, 'Direção do clipe.md'), direction('Cantora no palco'))
    fs.writeFileSync(path.join(b, 'Direção do clipe.txt'), direction('Plateia ao ar livre'))
    const lookup = (id: string) => id === 'a' ? a : id === 'b' ? b : null
    const first = await getFlowProjectPromptDocument('a', lookup)
    const second = await getFlowProjectPromptDocument('b', lookup)
    expect(parseFlowPromptsForImport(first!.text)).toEqual([{ number: 1, text: 'Cantora no palco' }])
    expect(parseFlowPromptsForImport(second!.text)).toEqual([{ number: 1, text: 'Plateia ao ar livre' }])
    expect(await getFlowProjectPromptDocument('c', lookup)).toBeNull()
  })

  it('prefere o roteiro Flow válido mais recente, ignorando um documento só de Comfy mais novo', async () => {
    const old = path.join(a, 'Direção antiga.md')
    const latest = path.join(a, 'Direção atual.md')
    fs.writeFileSync(old, direction('Antigo'))
    fs.utimesSync(old, new Date(10000), new Date(10000))
    fs.writeFileSync(latest, direction('Atual'))
    fs.utimesSync(latest, new Date(20000), new Date(20000))
    const comfy = path.join(a, 'Só ComfyUI.md')
    fs.writeFileSync(comfy, '1- CENA 01 — Abertura\nComfyUI\n```\nMotion\n```')
    expect((await findFlowPromptDocument(a))?.fileName).toBe('Direção atual.md')
  })

  it('aceita lista com nome explícito e não importa letra, trechos ou notas numeradas', async () => {
    fs.writeFileSync(path.join(a, 'letra.txt'), '1- Verso\n2- Refrão')
    fs.writeFileSync(path.join(a, '01.txt'), direction('Não importar trecho'))
    fs.mkdirSync(path.join(a, '01'))
    fs.writeFileSync(path.join(a, '01', 'prompt.txt'), direction('Não importar subpasta'))
    expect(await findFlowPromptDocument(a)).toBeNull()
    fs.writeFileSync(path.join(a, 'Prompts Flow.txt'), '\uFEFF1- Palco\r\n3- Plateia')
    const doc = await findFlowPromptDocument(a)
    expect(doc?.fileName).toBe('Prompts Flow.txt')
    expect(parseFlowPromptsForImport(doc!.text).map(p => p.number)).toEqual([1, 3])
  })

  it('não seleciona documento inválido, vazio ou maior que 2 MB', async () => {
    fs.writeFileSync(path.join(a, 'Prompts Flow.txt'), '')
    fs.writeFileSync(path.join(a, 'Roteiro de imagens.md'), 'Sem cenas')
    fs.writeFileSync(path.join(a, 'grande.md'), direction('a'.repeat(2 * 1024 * 1024)))
    expect(await findFlowPromptDocument(a)).toBeNull()
  })

  it('encontra um roteiro que chegou depois da abertura e respeita mudança de vínculo', async () => {
    let folder = a
    const lookup = () => folder
    expect(await getFlowProjectPromptDocument('a', lookup)).toBeNull()
    fs.writeFileSync(path.join(a, 'Direção.md'), direction('Novo'))
    expect((await getFlowProjectPromptDocument('a', lookup))?.fileName).toBe('Direção.md')
    folder = b
    expect(await getFlowProjectPromptDocument('a', lookup)).toBeNull()
  })
})
