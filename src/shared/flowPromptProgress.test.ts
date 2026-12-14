import { describe, expect, it } from 'vitest'
import { splitFlowPromptsByLipsyncImages } from './flowPromptProgress'
import { parseFlowPromptsForImport } from './scenePromptImport'

describe('aba Flow: prompts saem conforme as imagens chegam no Lipsync', () => {
  const prompts = parseFlowPromptsForImport('1- prompt um\n\n2- prompt dois\n\n3- prompt três')

  it('sem imagem nenhuma no Lipsync, todos os prompts continuam na lista', () => {
    const res = splitFlowPromptsByLipsyncImages(prompts, [])
    expect(res.pending.map((p) => p.number)).toEqual([1, 2, 3])
    expect(res.done).toEqual([])
  })

  it('a cena que recebeu imagem sai da lista; as outras ficam', () => {
    const res = splitFlowPromptsByLipsyncImages(prompts, [
      { imagePath: 'C:/proj/cena01.png' },
      { imagePath: '' },
      { imagePath: 'C:/proj/cena03.png' },
    ])
    expect(res.pending.map((p) => p.number)).toEqual([2])
    expect(res.done.map((p) => p.number)).toEqual([1, 3])
  })

  it('imagem numerada salva na pasta do projeto tira o prompt imediatamente mesmo antes de abrir a aba Lipsync', () => {
    const res = splitFlowPromptsByLipsyncImages(
      prompts,
      [{ imagePath: '' }, { imagePath: '' }, { imagePath: '' }],
      [1],
    )
    expect(res.pending.map((p) => p.number)).toEqual([2, 3])
    expect(res.done.map((p) => p.number)).toEqual([1])
  })

  it('combina imagens já importadas no Lipsync com imagens recém-salvas na pasta sem duplicar', () => {
    const res = splitFlowPromptsByLipsyncImages(
      prompts,
      [{ imagePath: 'C:/proj/1.png' }, { imagePath: '' }, { imagePath: '' }],
      [1, 2],
    )
    expect(res.pending.map((p) => p.number)).toEqual([3])
    expect(res.done.map((p) => p.number)).toEqual([1, 2])
  })
})
