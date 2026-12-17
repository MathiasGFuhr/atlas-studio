import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FlowVideoCardPreview } from './FlowVideoCardPreview'

describe('Prévia de vídeo no card Flow', () => {
  it('renderiza o próprio vídeo direto, sem precisar de imagem de origem ou autoplay', () => {
    const html = renderToStaticMarkup(createElement(FlowVideoCardPreview, {
      filePath: '/test-fixtures/scenes/1.mp4', isMock: false, label: 'Cena 01',
      onOpenViewer: () => undefined,
    }))
    expect(html).toContain('<video')
    expect(html).toContain('atlas-media://local/?p=%2Ftest-fixtures%2Fscenes%2F1.mp4')
    expect(html).toContain('preload="metadata"')
    expect(html).not.toContain('autoPlay')
    expect(html).toContain('Reproduzir Cena 01')
    expect(html).toContain('Abrir Cena 01 em tela ampliada')
    expect(html).not.toContain('Prévia indisponível')
  })
  it('mantém a imagem de origem como poster enquanto o vídeo carrega', () => {
    const html = renderToStaticMarkup(createElement(FlowVideoCardPreview, {
      filePath: '/test-fixtures/video.mp4', fallbackImagePath: '/test-fixtures/frame.png',
      isMock: false, label: 'Cena animada', onOpenViewer: () => undefined,
    }))
    expect(html).toContain('poster="atlas-media://local/?p=%2Ftest-fixtures%2Fframe.png&amp;w=360"')
  })
})
