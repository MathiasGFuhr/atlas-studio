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
})
