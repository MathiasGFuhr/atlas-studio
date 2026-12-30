import { describe, expect, it } from 'vitest'
import { buildVideoWatermarkHtml, pickWatermarkDesign, WATERMARK_LAYOUTS, watermarkDesignKey } from './watermarkDesign'

describe('Marca d’água própria de cada vídeo', () => {
  it('nunca repete o desenho nem o layout dos últimos vídeos', () => {
    const used: string[] = []
    for (let i = 0; i < 120; i += 1) {
      const key = watermarkDesignKey(pickWatermarkDesign(`video-${i}`, used))
      expect(used).not.toContain(key)
      expect(used.slice(-4).map((k) => k.split('-')[0])).not.toContain(key.split('-')[0])
      used.push(key)
    }
    expect(pickWatermarkDesign('x')).toEqual(pickWatermarkDesign('x'))
  })

  it('respeita a escolha da IA e ignora cor inválida', () => {
    expect(pickWatermarkDesign('x', [], { layout: 'vinyl', typeface: 'poster', accent: '#112233' })).toEqual({ layout: 'vinyl', typeface: 'poster', accent: '#112233' })
    expect(pickWatermarkDesign('x', [], { accent: 'red;}</style>' }).accent).toMatch(/^#[0-9A-F]{6}$/i)
  })

  it('desenha artista e música em todos os layouts, sem fundo e sem aceitar HTML nos nomes', () => {
    for (const layout of WATERMARK_LAYOUTS) {
      const html = buildVideoWatermarkHtml({ artistName: '<b>Maggie</b>', initials: 'MH', songTitle: 'Paper & Moon', design: { layout, typeface: 'italic', accent: '#E8C88A' } })
      expect(html).toContain('&lt;b&gt;Maggie&lt;/b&gt;')
      expect(html).toContain('Paper &amp; Moon')
      expect(html).toContain('background:transparent')
    }
  })
})
