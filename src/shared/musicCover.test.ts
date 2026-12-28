import { describe, expect, it } from 'vitest'
import {
  MUSIC_COVER_SIZE,
  buildCoverOutputFilename,
  clampCoverZoom,
  computeCoverDrawLayout,
  isLowResolutionCover,
} from './musicCover'

describe('musicCover', () => {
  it('preenche o quadrado sem bordas vazias e limita o arraste ao tamanho excedente', () => {
    // Imagem 16:9 (1920x1080): em zoom 100%, a altura preenche o quadro e a largura excede para pan horizontal
    const layout = computeCoverDrawLayout({
      naturalWidth: 1920,
      naturalHeight: 1080,
      zoom: 1,
      offsetX: 9999,
      offsetY: 9999,
    })
    expect(Math.round(layout.drawHeight)).toBe(MUSIC_COVER_SIZE)
    expect(layout.drawWidth).toBeGreaterThan(MUSIC_COVER_SIZE)
    expect(layout.maxOffsetY).toBe(0)
    expect(layout.clampedOffsetY).toBe(0)
    expect(layout.clampedOffsetX).toBeCloseTo(layout.maxOffsetX, 4)
    expect(layout.drawX).toBeCloseTo(0, 4)
  })

  it('amplia proporcionalmente ao aumentar o zoom e permite pan nos dois eixos', () => {
    const layout = computeCoverDrawLayout({
      naturalWidth: 3000,
      naturalHeight: 3000,
      zoom: 2,
      offsetX: -300,
      offsetY: 250,
    })
    expect(layout.drawWidth).toBe(6000)
    expect(layout.drawHeight).toBe(6000)
    expect(layout.maxOffsetX).toBe(1500)
    expect(layout.maxOffsetY).toBe(1500)
    expect(layout.clampedOffsetX).toBe(-300)
    expect(layout.clampedOffsetY).toBe(250)
  })

  it('limita o zoom mínimo/máximo e detecta resolução baixa', () => {
    expect(clampCoverZoom(0.2)).toBe(1)
    expect(clampCoverZoom(10)).toBe(3)
    expect(isLowResolutionCover(1024, 1024)).toBe(true)
    expect(isLowResolutionCover(3000, 2999)).toBe(true)
    expect(isLowResolutionCover(3000, 3000)).toBe(false)
  })

  it('gera nome limpo de saída em JPG 3000x3000', () => {
    expect(buildCoverOutputFilename('Teu Nome é a Minha Vitória.png')).toBe(
      'Teu Nome é a Minha Vitória-3000x3000.jpg',
    )
    expect(buildCoverOutputFilename('')).toBe('capa-musica-3000x3000.jpg')
  })
})
