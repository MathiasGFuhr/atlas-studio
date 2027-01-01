import { describe, expect, it } from 'vitest'
import { buildVideoWatermarkHtml, pickWatermarkDesign, WATERMARK_LAYOUTS, watermarkDesignKey, watermarkScaleFor, watermarkSongTitle } from './watermarkDesign'

describe('Marca d’água do vídeo', () => {
  it('mostra só o nome da música, sem origem, código ou versão do projeto', () => {
    for (const [raw, song] of [
      ["Atlas Preview · Don't Let Go First · ea46d22b R37 V1", "Don't Let Go First"],
      ['Atlas Preview · Poeira e Graça · Poeira e Graça · dabcafd5 R14 V1', 'Poeira e Graça'],
      ['Atlas Preview · Ao vivo · V2', 'Ao vivo'],
      ['A Morte Perdeu o Trono · Montagem Progressiva', 'A Morte Perdeu o Trono'],
      ['Festa no Céu · AI Studio Revisão', 'Festa no Céu'],
      ['Facade', 'Facade'], ['O Novo Começa Agora', 'O Novo Começa Agora'],
      ['Atlas Preview · 146710b7 R6 V1', null], ['', null], [null, null],
    ] as const) expect(watermarkSongTitle(raw)).toBe(song)
  })

  it('usa o logotipo do artista e alterna entre eles antes de repetir', () => {
    const logos = ['a.png', 'b.png', 'c.png'], used: string[] = []
    for (let i = 0; i < 9; i += 1) used.push(watermarkDesignKey(pickWatermarkDesign(`video-${i}`, used, logos)))
    for (let i = 0; i < 9; i += 3) expect(new Set(used.slice(i, i + 3)).size).toBe(3)
    expect(used.every((key) => key.startsWith('logo:'))).toBe(true)
  })

  it('sem logotipo compõe só com letra, e respeita a composição pedida', () => {
    expect(pickWatermarkDesign('x').layout).not.toBe('logo')
    expect(pickWatermarkDesign('x', [], [], { layout: 'logo' }).layout).not.toBe('logo')
    expect(pickWatermarkDesign('x', [], ['a.png'], { layout: 'serif' })).toEqual({ layout: 'serif' })
  })

  it('desenha artista e música sem fundo, sem iniciais e sem aceitar HTML nos nomes', () => {
    for (const layout of WATERMARK_LAYOUTS) {
      const html = buildVideoWatermarkHtml({ artistName: '<b>Maggie', songTitle: 'Paper & Moon', design: { layout } })
      expect(html).not.toMatch(/<b>maggie/i)
      expect(html).toContain('Paper &amp; Moon')
      expect(html).toContain('background:transparent')
    }
    const logo = buildVideoWatermarkHtml({ artistName: 'Maggie Holloway', songTitle: 'Rio', design: { layout: 'logo', logo: 'a.png' }, logoUrl: 'data:image/png;base64,AA' })
    expect(logo).toContain('data:image/png;base64,AA')
    expect(logo).not.toContain('Maggie Holloway')
  })

  it('dá peso parecido a marcas largas e quadradas, dentro do limite do quadro', () => {
    expect(watermarkScaleFor('16:9', 3)).toBeGreaterThan(watermarkScaleFor('16:9', 1.2))
    expect(watermarkScaleFor('16:9', 20)).toBeLessThanOrEqual(0.215)
    expect(watermarkScaleFor('9:16', 3)).toBeLessThanOrEqual(0.45)
  })
})
