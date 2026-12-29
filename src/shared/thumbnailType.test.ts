import { describe, expect, it } from 'vitest'
import { boxInCrop, lineBreaks, luminance, placeThumbText, readThumbLayout, thumbCrop, thumbInk, veiled, THUMB_FONTS, THUMB_MIN_FONT, type Box, type ThumbFontId, type ThumbZone } from './thumbnailType'

const widthsFor = (text: string, font: ThumbFontId, perChar = 48) => Object.fromEntries(lineBreaks(text, font).flat().map(l => [l, l.length * perChar]))
const place = (text: string, zone: ThumbZone, faces: Box[] = [], font: ThumbFontId = 'condensed-black') => placeThumbText({ text, layout: { font, zone, size: 'strong' }, faces, widths: widthsFor(text, font) })
const hits = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

describe('posição do texto', () => {
  it('usa a zona pedida, sem sair da imagem nem cobrir o selo de duração', () => {
    for (const zone of ['left', 'right', 'top', 'bottom', 'top-left', 'top-right', 'bottom-left'] as const) {
      const placed = place('Keep driving', zone)!
      expect(placed.zone).toBe(zone)
      expect(placed.box.x).toBeGreaterThan(0.03); expect(placed.box.x + placed.box.w).toBeLessThan(0.97)
      expect(hits(placed.box, { x: 0.86, y: 0.86, w: 0.14, h: 0.14 })).toBe(false)
    }
  })
  it('troca de zona quando o rosto está nela e nunca cobre nenhum rosto', () => {
    const faces: Box[] = [{ x: 0.1, y: 0.2, w: 0.3, h: 0.5 }]
    const placed = place('Keep driving', 'left', faces)!
    expect(placed.zone).not.toBe('left')
    expect(hits(placed.box, faces[0]!)).toBe(false)
  })
  it('sai sem texto quando os rostos ocupam tudo ou o texto ficaria ilegível', () => {
    expect(place('Keep driving', 'left', [{ x: 0, y: 0, w: 1, h: 1 }])).toBeNull()
    expect(placeThumbText({ text: 'Incompreensibilidade', layout: { font: 'wide-bold', zone: 'left', size: 'strong' }, faces: [], widths: { Incompreensibilidade: 9000 } })).toBeNull()
  })
  it('mantém o corpo legível e não deixa palavrinha sozinha quando há opção', () => {
    const placed = place('Poeira e graça', 'left')!
    expect(placed.fontSize).toBeGreaterThanOrEqual(THUMB_MIN_FONT)
    expect(placed.lines.some(l => l.length <= 2)).toBe(false)
  })
  it('preserva a grafia: só muda a caixa nas fontes de maiúsculas', () => {
    expect(lineBreaks('Só o coração', 'fine-serif')).toContainEqual(['Só o coração'])
    expect(lineBreaks('Só o coração', 'condensed-black')).toContainEqual(['SÓ O', 'CORAÇÃO'])
  })
})
describe('recorte e leitura', () => {
  it('recorta em 16:9 dentro da foto e leva o rosto junto', () => {
    const crop = thumbCrop({ width: 1376, height: 768 }, { x: 1, y: 0, zoom: 1.3 })
    expect(crop.w * 1376 / (crop.h * 768)).toBeCloseTo(16 / 9, 3)
    expect(crop.x + crop.w).toBeLessThanOrEqual(1.0001); expect(crop.y).toBe(0)
    expect(boxInCrop({ x: 0, y: 0, w: 0.1, h: 0.1 }, crop)).toBeNull()
  })
  it('garante contraste com o menor véu possível', () => {
    expect(thumbInk({ mean: 0.02, dark: 0, bright: 0.05 }, null).scrim).toBe(0)
    const sky = thumbInk({ mean: 0.4, dark: 0.1, bright: 0.6 }, null)
    expect(sky.scrim).toBeGreaterThan(0); expect(sky.scrim).toBeLessThan(0.4)
    expect((luminance(sky.color) + 0.05) / (veiled(0.6, sky.scrim, 0) + 0.05)).toBeGreaterThanOrEqual(3.4)
    expect(thumbInk({ mean: 0.8, dark: 0.6, bright: 0.95 }, null)).toMatchObject({ color: '#17130F', scrim: 0 })
  })
  it('a IA do layout não altera a grafia e valores inválidos viram padrão', () => {
    const layout = readThumbLayout({ text: 'Kep drivng', font: 'x', zone: 'y', size: 'z', zoom: 9, faces: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, { x: 'a' }], color: 'red', grade: 'neon' }, 'Keep driving', 'fine-serif')
    expect(layout).toMatchObject({ text: 'Keep driving', font: 'fine-serif', zone: 'bottom-left', size: 'strong', focus: { zoom: 1.35 }, color: null, grade: 'natural' })
    expect(layout.faces).toHaveLength(1)
    expect(readThumbLayout({ text: ' ' }, 'Keep driving', 'fine-serif').text).toBe('')
  })
  it('o catálogo oferece famílias realmente diferentes', () => {
    expect(new Set(THUMB_FONTS.map(f => f.id)).size).toBe(THUMB_FONTS.length)
    expect(new Set(THUMB_FONTS.map(f => f.family)).size).toBeGreaterThanOrEqual(4)
  })
})
