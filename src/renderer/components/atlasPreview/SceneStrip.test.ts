import { describe, expect, it } from 'vitest'
import type { PreviewProject, PreviewScene } from '../../../shared/atlasPreview/contracts'
import { sceneBadge, stripItems } from './SceneStrip'
import { thumbUrl } from './controls'

const image = (inputRevision = 1) => ({ id: 'img', path: 'a.png', url: 'atlas-media://local/?p=a.png', inputRevision, createdAt: '' })
const scene = (over: Partial<PreviewScene> = {}): PreviewScene =>
  ({ id: 's', start: 4, end: 8, inputRevision: 1, images: [], chosenImageId: null, ...over }) as unknown as PreviewScene

describe('faixa de cenas do Atlas Preview', () => {
  it('põe cenas e trechos vazios na ordem da música', () => {
    const p = { scenes: [scene({ id: 'b', start: 9 }), scene({ id: 'a', start: 4 })] } as unknown as PreviewProject
    const items = stripItems(p, [{ start: 0, end: 4 }] as Parameters<typeof stripItems>[1])
    expect(items.map((i) => (i.kind === 'gap' ? 'vazio' : i.scene.id))).toEqual(['vazio', 'a', 'b'])
  })

  it('avisa sem imagem só quando ninguém está criando as cenas', () => {
    expect(sceneBadge(scene(), false)?.text).toBe('Sem imagem')
    expect(sceneBadge(scene(), false, true)?.text).toBe('Na espera')
  })

  it('separa imagem nova, aprovada e antiga', () => {
    expect(sceneBadge(scene({ images: [image()] }), false)?.text).toBe('Nova')
    expect(sceneBadge(scene({ images: [image()], chosenImageId: 'img' }), false)).toBeNull()
    expect(sceneBadge(scene({ images: [image()], chosenImageId: 'img', inputRevision: 2 }), false)?.text).toBe('Refazer')
  })

  it('texto não salvo e resposta sem confirmação aparecem antes do resto', () => {
    const uncertain = scene({ generation: { status: 'uncertain' } as PreviewScene['generation'] })
    expect(sceneBadge(uncertain, true)?.text).toBe('Não salva')
    expect(sceneBadge(uncertain, false, true)?.text).toBe('Conferir')
  })

  it('pede miniatura só para arquivos do Atlas', () => {
    expect(thumbUrl('atlas-media://local/?p=a.png')).toBe('atlas-media://local/?p=a.png&w=360')
    expect(thumbUrl('data:image/png;base64,AA')).toBe('data:image/png;base64,AA')
  })
})
