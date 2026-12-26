import { describe, expect, it } from 'vitest'
import type { PreviewProject } from '../../../shared/atlasPreview/contracts'
import type { PreviewImageReview } from '../../../shared/atlasPreview/imageReview'
import { reviewFindings } from './imageReviewFindings'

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
