import { describe, expect, it } from 'vitest'
import type { PreviewProject } from '../../../shared/atlasPreview/contracts'
import type { PreviewImageReview } from '../../../shared/atlasPreview/imageReview'
import { autoReviewSummary, reviewFindings } from './imageReviewFindings'

const scene = (id: string, start: number, imageId: string) => ({ id, title: id.toUpperCase(), start, end: start + 2, inputRevision: 1, chosenImageId: null, images: [{ id: imageId, inputRevision: 1 }] })
const project = { scenes: [scene('a', 0, 'ia'), scene('b', 65, 'ib')] } as unknown as PreviewProject
const report: PreviewImageReview = {
  checked: 2, images: { a: 'ia', b: 'ib' }, unreadable: ['b'],
  pairs: [{ sceneIds: ['a', 'b'] }],
  ai: { provider: 'Codex', flags: [{ sceneId: 'a', problem: 'face', note: 'Outro rosto' }] },
}

describe('apontamentos da conferência', () => {
  it('junta repetidas, arquivos ilegíveis e a revisão visual, com a cena de cada um', () => {
    expect(reviewFindings(project, report).map((f) => [f.scene.id, f.problem ?? null, f.note])).toEqual([
      ['b', null, 'Quase igual à imagem de "A" (00:00)'],
      ['b', null, 'O arquivo da imagem não pôde ser lido'],
      ['a', 'face', 'Outro rosto'],
    ])
  })
  it('descarta o que se refere a imagem já trocada ou cena apagada', () => {
    const changed = { scenes: [scene('a', 0, 'nova')] } as unknown as PreviewProject
    expect(reviewFindings(changed, report)).toEqual([])
  })
})

describe('resumo da conferência automática', () => {
  const withReview = (imageReview: unknown, scenes = project.scenes) => ({ scenes, automation: { imageReview } }) as unknown as PreviewProject
  const mark = (imageId: string, state: string, retries = 0, notes: string[] = []) => ({ imageId, state, retries, notes })
  it('conta as refeitas e lista só o que espera decisão', () => {
    const redone = { ...project.scenes[0]!, images: [{ id: 'i0', inputRevision: 1 }, { id: 'ia', inputRevision: 1 }] }
    const p = withReview({ scenes: { a: mark('ia', 'ok', 1), b: mark('ib', 'person', 2, ['Outro rosto', 'Mão torta']) } }, [redone, project.scenes[1]!] as never)
    expect(autoReviewSummary(p)).toMatchObject({ text: 'A IA conferiu 2 cenas e refez 1. 1 cena espera a sua decisão.', findings: [{ scene: { id: 'b' }, note: 'Outro rosto · Mão torta' }] })
  })
  it('imagem já trocada ou aprovada sai da lista', () => {
    expect(autoReviewSummary(withReview({ scenes: { a: mark('antiga', 'person') } }))!.findings).toEqual([])
    const approved = [{ ...project.scenes[0]!, chosenImageId: 'ia' }]
    expect(autoReviewSummary(withReview({ scenes: { a: mark('ia', 'person') } }, approved))!.findings).toEqual([])
  })
  it('diz por que não terminou e some quando não rodou', () => {
    expect(autoReviewSummary(withReview({ scenes: {}, skipped: { scenes: 'Conecte uma IA.' } }))!.text).toBe('A conferência automática não terminou: Conecte uma IA.')
    expect(autoReviewSummary(withReview({ scenes: {} }))).toBeNull()
    expect(autoReviewSummary(project)).toBeNull()
  })
})
