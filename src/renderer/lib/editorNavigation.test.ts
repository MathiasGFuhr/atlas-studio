import { describe, expect, it } from 'vitest'
import { canGoBack, editorBackTarget, editorGalleryPath } from './editorNavigation'

describe('navegação do Editor', () => {
  it('guarda o cantor escolhido na rota', () => {
    expect(editorGalleryPath()).toBe('/editor')
    expect(editorGalleryPath('canal 1')).toBe('/editor?cantor=canal+1')
  })

  it('leva junto o projeto de onde a galeria foi aberta', () => {
    expect(editorGalleryPath('c1', 'p1')).toBe('/editor?cantor=c1&producao=p1')
    expect(editorGalleryPath(null, 'p1')).toBe('/editor?producao=p1')
  })

  it('volta para a tela de onde a montagem foi aberta, mesmo com projeto de música', () => {
    expect(editorBackTarget({ returnState: { voltar: '/editor?cantor=c1' }, productionId: 'p1', channelId: 'c1' }))
      .toBe('/editor?cantor=c1')
  })

  it('sem origem, volta para a central do projeto ou para o cantor da montagem', () => {
    expect(editorBackTarget({ returnState: null, productionId: 'p1', channelId: 'c1' }))
      .toBe('/musica/projetos/p1?aba=editor')
    expect(editorBackTarget({ returnState: null, productionId: null, channelId: 'c1' })).toBe('/editor?cantor=c1')
    expect(editorBackTarget({ returnState: null, productionId: null, channelId: null })).toBe('/editor?cantor=__outros__')
  })

  it('só oferece voltar quando há tela anterior', () => {
    expect(canGoBack(null)).toBe(false)
    expect(canGoBack({ idx: 0 })).toBe(false)
    expect(canGoBack({ idx: 2 })).toBe(true)
  })
})
