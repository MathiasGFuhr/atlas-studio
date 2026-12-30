import { describe, expect, it } from 'vitest'
import { framePhotos, freeInk, thumbLayoutSchema, accentParts, boxInCrop, buildThumbLayoutPrompt, groundInk, lineBreaks, lookOf, luminance, onAccent, placeThumbText, readThumbLayout, sameHue, thumbCrop, thumbInk, varyLayouts, veiled, THUMB_FONTS, THUMB_MIN_FONT, THUMB_ZONES, type Box, type ThumbFontId, type ThumbLayout, type ThumbZone } from './thumbnailType'

const metricsFor = (text: string, font: ThumbFontId, perChar = 48) => Object.fromEntries(lineBreaks(text, font).flat().map(l => [l, { w: l.length * perChar, asc: 70, desc: 0 }]))
const place = (text: string, zone: ThumbZone, faces: Box[] = [], extra: Partial<ThumbLayout> = {}, perChar = 48) => {
  const layout = { text, font: 'condensed-black' as const, zone, lockup: 'block' as const, emphasis: '', kicker: 'MAGGIE HOLLOWAY', ...extra }
  return placeThumbText({ layout, facesIn: () => faces, metrics: metricsFor(text, layout.font, perChar), kickerWidth: 1300 })
}
const hits = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

describe('posição da manchete', () => {
  it('usa a zona pedida, sem sair da imagem nem cobrir o selo de duração', () => {
    for (const zone of Object.keys(THUMB_ZONES) as ThumbZone[]) {
      const placed = place('Keep driving', zone)!
      expect(placed.zone).toBe(zone)
      expect(placed.box.x).toBeGreaterThan(0.03); expect(placed.box.x + placed.box.w).toBeLessThan(0.97)
      expect(placed.box.y).toBeGreaterThan(0.03); expect(placed.box.y + placed.box.h).toBeLessThan(0.97)
      expect(hits(placed.box, { x: 0.86, y: 0.86, w: 0.14, h: 0.14 })).toBe(false)
    }
  })
  it('nunca cobre um rosto: encolhe ou troca de zona, e devolve null quando não há lugar', () => {
    const faces: Box[] = [{ x: 0.05, y: 0.1, w: 0.4, h: 0.8 }]
    const placed = place('Keep driving', 'left', faces)!
    expect(placed.zone).not.toBe('left')
    expect(hits(placed.box, faces[0]!)).toBe(false)
    expect(place('Keep driving', 'left', [{ x: 0, y: 0, w: 1, h: 1 }])).toBeNull()
    expect(place('Incompreensibilidade', 'left', [], {}, 900)).toBeNull()
  })
  it('a manchete é grande e, em bloco, as linhas têm a mesma largura', () => {
    const placed = place('I Missed My Exit', 'left')!
    expect(Math.max(...placed.lines.map(l => l.fontSize))).toBeGreaterThan(THUMB_MIN_FONT * 1.5)
    const [first, second] = placed.lines
    expect(second!.width).toBeCloseTo(first!.width, 0)
    // Bloco à esquerda: as linhas começam no mesmo ponto da assinatura.
    expect(second!.x).toBeCloseTo(first!.x, 3)
    expect(second!.baseline).toBeGreaterThan(first!.baseline)
    expect(place('I Missed My Exit', 'left', [], { lockup: 'stack' })!.lines.every((l, _, all) => l.fontSize === all[0]!.fontSize)).toBe(true)
  })
  it('traz a assinatura do artista abaixo da manchete, dentro do bloco', () => {
    const { kicker, lines, box } = place('I Missed My Exit', 'left')!
    expect(kicker!.text).toBe('MAGGIE HOLLOWAY')
    expect(kicker!.baseline).toBeGreaterThan(lines.at(-1)!.baseline)
    expect(kicker!.x + kicker!.width).toBeLessThanOrEqual((box.x + box.w) * 1280 + 10)
  })
  it('destaca as palavras pedidas e, sem indicação válida, o fim da frase', () => {
    const accents = (lines: string[], emphasis: string) => accentParts(lines, emphasis).flat().filter(p => p.accent).map(p => p.text.trim())
    expect(accents(['THAT AIN\'T', 'FOR SALE'], 'for sale')).toEqual(['FOR SALE'])
    expect(accents(['MY EXIT NOW'], 'exit')).toEqual(['EXIT'])
    expect(accents(['I MISSED', 'MY EXIT'], 'outra coisa')).toEqual(['MY EXIT'])
    expect(accents(['I MISSED', 'MY EXIT'], 'I missed my exit')).toEqual(['MY EXIT'])
    expect(accents(['FREEDOM'], '')).toEqual([])
    expect(accentParts(['MY EXIT NOW'], 'exit').flat().map(p => p.text).join('')).toBe('MY EXIT NOW')
  })
  it('a palavra de ligação não ganha linha própria nem fica maior que as palavras do nome', () => {
    for (const text of ['Poeira E Saudade', 'Whiskey On Sunday']) {
      const lines = place(text, 'left')!.lines
      expect(lines.map(l => l.text)).not.toContain(text.split(' ')[1]!.toUpperCase())
    }
    // Quando só cabe assim, ela acompanha o tamanho da menor palavra do nome.
    const long = place('Desesperadamente E Incondicionalmente', 'left', [], {}, 55)
    const loose = long?.lines.find(l => l.text === 'E')
    if (loose) expect(loose.fontSize).toBeLessThanOrEqual(Math.min(...long!.lines.filter(l => l !== loose).map(l => l.fontSize)))
  })
  it('etiquetas de alturas diferentes nunca cobrem a letra da linha vizinha', () => {
    const lines = place('Não foi por merecer', 'left', [], { style: 'label' })!.lines
    expect(lines.length).toBeGreaterThan(1)
    for (const [i, l] of lines.slice(1).entries()) {
      const above = lines[i]!
      expect(l.baseline - l.asc - l.fontSize * 0.15).toBeGreaterThanOrEqual(above.baseline + above.desc)
      expect(above.baseline + above.desc + above.fontSize * 0.15).toBeLessThanOrEqual(l.baseline - l.asc)
    }
  })
  it('nas montagens o corte é feito no artista, mesmo quando outra pessoa aparece maior', () => {
    const artist = { x: 0.3, y: 0.2, w: 0.12, h: 0.25 }, other = { x: 0.72, y: 0.05, w: 0.24, h: 0.5 }
    const { panes } = framePhotos({ model: 'photo-wall', variant: 0, faces: [artist, other], extraFaces: [] }, [{ width: 1920, height: 1080 }], 'bottom-left')
    const seen = boxInCrop(artist, panes[0]!.crop)!
    expect(seen.w * panes[0]!.crop.w).toBeCloseTo(artist.w)
    expect(seen.x + seen.w / 2).toBeCloseTo(0.5, 1)
  })
  it('a plateia miúda não deixa a thumb sem manchete, e o artista continua descoberto', () => {
    const crowd = Array.from({ length: 60 }, (_, i) => ({ x: (i % 20) * 0.05, y: 0.05 + Math.floor(i / 20) * 0.3, w: 0.03, h: 0.06 }))
    const artist = { x: 0.3, y: 0.1, w: 0.12, h: 0.1 }
    const spot = place('Who Taught You to Stand', 'bottom', [artist, ...crowd])!
    expect(spot).not.toBeNull()
    expect(hits(spot.box, artist)).toBe(false)
    expect(place('Who Taught You to Stand', 'bottom', Array.from({ length: 9 }, (_, i) => ({ x: (i % 3) / 3, y: Math.floor(i / 3) / 3, w: 0.33, h: 0.33 })))).toBeNull()
  })
  it('a assinatura em etiqueta só aparece com cor de destaque, fora de papel e longe de outras etiquetas', () => {
    const vary = (extra: object, model: 'object' | 'type-poster' | 'through') => varyLayouts([['a', { ...readThumbLayout({ font: 'wide-bold', accent: '#C8452E', finish: 'film', signature: 'pill', style: 'solid', ...extra }, { lettering: 'Good Manners', kicker: 'M', model }, 'fine-serif') }]], ['wide-bold'], []).a!.signature
    expect(vary({}, 'through')).toBe('pill')
    expect(vary({ style: 'label' }, 'object')).not.toBe('pill')
    expect(vary({}, 'type-poster')).not.toBe('pill')
    expect(vary({ accent: '' }, 'through')).not.toBe('pill')
  })
  it('não deixa uma palavra órfã na última linha', () => {
    expect(place('Go down that hill', 'bottom', [], { lockup: 'stack' })!.lines.at(-1)!.text).not.toBe('HILL')
  })
  it('preserva a grafia: só muda a caixa nas fontes de maiúsculas', () => {
    expect(lineBreaks('Só o coração', 'fine-serif')).toContainEqual(['Só o coração'])
    expect(lineBreaks('Só o coração', 'condensed-black')).toContainEqual(['SÓ O', 'CORAÇÃO'])
  })
})
describe('enquadramento e leitura', () => {
  const photo = { width: 1376, height: 768 }, face: Box = { x: 0.4, y: 0.05, w: 0.23, h: 0.48 }
  const center = (zone: ThumbZone, faces: Box[]) => { const b = boxInCrop(face, thumbCrop(photo, faces, zone))!; return b.x + b.w / 2 }
  it('leva o artista para o lado oposto ao da manchete, em 16:9', () => {
    const crop = thumbCrop(photo, [face], 'left')
    expect(crop.w * 1376 / (crop.h * 768)).toBeCloseTo(16 / 9, 3)
    expect(center('left', [face])).toBeGreaterThan(0.65)
    expect(center('right', [face])).toBeLessThan(0.35)
    expect(center('bottom', [face])).toBeCloseTo(0.5, 1)
  })
  it('só sai da borda da foto quando não há outro músico colado nela', () => {
    expect(thumbCrop(photo, [face], 'left').x).toBeLessThan(0)
    expect(thumbCrop(photo, [face, { x: 0.02, y: 0.3, w: 0.06, h: 0.12 }], 'left').x).toBeGreaterThanOrEqual(0)
    expect(thumbCrop(photo, [], 'left').x).toBeGreaterThanOrEqual(0)
  })
  it('descarta o que ficou fora do recorte', () => {
    expect(boxInCrop({ x: 0, y: 0, w: 0.1, h: 0.1 }, { x: 0.3, y: 0, w: 0.7, h: 0.7 })).toBeNull()
  })
  it('garante contraste sem impor uma cor: tom apagado deixa a manchete de uma cor só', () => {
    expect(thumbInk({ mean: 0.02, dark: 0, bright: 0.03 }, '#FF9A2E')).toMatchObject({ accent: '#FF9A2E', scrim: 0 })
    const sky = thumbInk({ mean: 0.4, dark: 0.1, bright: 0.4 }, null)
    expect(sky.scrim).toBeGreaterThan(0)
    expect((luminance(sky.color) + 0.05) / (veiled(0.4, sky.scrim, 0) + 0.05)).toBeGreaterThanOrEqual(4.5)
    for (const dull of ['#8A8580', 'red', null]) { const ink = thumbInk({ mean: 0.05, dark: 0, bright: 0.1 }, dull); expect(ink.accent).toBe(ink.color) }
  })
  it('cor escura é clareada no mesmo matiz, e no fundo claro a letra fica escura', () => {
    const deep = thumbInk({ mean: 0.05, dark: 0, bright: 0.1 }, '#7A1FA2')
    expect(sameHue(deep.accent, '#7A1FA2')).toBe(true); expect(luminance(deep.accent)).toBeGreaterThan(luminance('#7A1FA2'))
    const light = thumbInk({ mean: 0.8, dark: 0.6, bright: 0.95 }, '#C2185B', 'light')
    expect(luminance(light.color)).toBeLessThan(0.02); expect(sameHue(light.accent, '#C2185B')).toBe(true)
    expect(luminance(onAccent('#FFE08A'))).toBeLessThan(0.05); expect(onAccent('#7A1FA2')).toBe('#FFFFFF')
  })
  it('o banho de cor escurece até a letra clara ler, e a claridade fica quase branca', () => {
    const lum = (rgb: string) => luminance('#' + rgb.split(',').map(v => Number(v).toString(16).padStart(2, '0')).join(''))
    expect(lum(groundInk('color', '#FF6FB5')!)).toBeLessThanOrEqual(0.075)
    expect(lum(groundInk('light', '#C2185B')!)).toBeGreaterThan(0.65)
    expect(groundInk('dark', '#FF6FB5')).toBeNull(); expect(groundInk('color', null)).toBeNull()
  })
  it('a segunda letra entra só na palavra de destaque, em linha inteira', () => {
    const text = 'Deus De Obras Completas', layout = { text, font: 'condensed-black' as const, pair: 'script' as const, zone: 'left' as const, lockup: 'block' as const, emphasis: 'Completas', kicker: '' }
    const lines = placeThumbText({ layout, facesIn: () => [], metrics: metricsFor(text, 'condensed-black'), pairMetrics: metricsFor(text, 'script'), kickerWidth: 0 })!.lines
    expect(lines.at(-1)).toMatchObject({ text: 'Completas', font: 'script' })
    for (const line of lines.slice(0, -1)) { expect(line.font).toBe('condensed-black'); expect(line.text).toBe(line.text.toUpperCase()) }
  })
  it('a assinatura vai acima da manchete ou em etiqueta sem sair do bloco', () => {
    const above = place('Keep driving', 'left', [], { signature: 'above' })!, pill = place('Keep driving', 'left', [], { signature: 'pill' })!
    expect(above.kicker!.baseline).toBeLessThan(above.lines[0]!.baseline)
    expect(pill.kicker!.pill!.y).toBeGreaterThan(pill.lines.at(-1)!.baseline)
    expect(pill.kicker!.pill!.y + pill.kicker!.pill!.h).toBeLessThanOrEqual((pill.box.y + pill.box.h) * 720 + 1)
  })
  it('letra, cor e acabamento não se repetem entre as propostas nem voltam nas próximas músicas de qualquer canal', () => {
    const made = (font: string, accent: string) => readThumbLayout({ font, accent, finish: 'film', signature: 'plain', style: 'solid' }, { lettering: 'Keep driving', kicker: 'M' }, 'fine-serif')
    const same = varyLayouts([['a', made('wide-bold', '#F5B335')], ['b', made('wide-bold', '#F0C040')], ['c', made('wide-bold', '#35E0D0')]], ['wide-bold', 'condensed-black'], [])
    for (const key of ['font', 'finish', 'signature'] as const) expect(new Set(Object.values(same).map(l => l[key])).size).toBe(3)
    expect(Object.values(same).map(l => l.accent)).toEqual(['#F5B335', null, '#35E0D0'])
    const before = lookOf(made('wide-bold', '#F5B335')), next = varyLayouts([['a', made('wide-bold', '#F2B84A')]], ['wide-bold', 'condensed-black'], [before]).a!
    expect(next).toMatchObject({ font: 'condensed-black', accent: null })
    expect(next.finish).not.toBe('film'); expect(next.signature).not.toBe('plain'); expect(next.style).not.toBe('solid')
    // Seis thumbs depois a letra pode voltar.
    const others = Array.from({ length: 6 }, () => ({ ...before, font: 'news-serif' as const }))
    expect(varyLayouts([['a', made('wide-bold', '#2F6BFF')]], ['wide-bold'], [before, ...others]).a!.font).toBe('wide-bold')
    expect(varyLayouts([['a', made('wide-bold', '#2F6BFF')]], ['wide-bold'], [before, before]).a!.variant).toBe(2)
    expect(buildThumbLayoutPrompt({ guide: '', photos: [], hasNiche: true, recent: [before] })).toContain('Retrato de capa: wide-bold, #F5B335')
  })
  it('a manchete fica nas zonas da composição e só sai delas quando nenhuma serve', () => {
    const text = 'Keep driving', layout = { text, font: 'condensed-black' as const, zone: 'top' as const, lockup: 'block' as const, emphasis: '', kicker: '' }
    const at = (faces: Box[]) => placeThumbText({ layout, zones: ['top', 'bottom'], facesIn: () => faces, metrics: metricsFor(text, 'condensed-black'), kickerWidth: 0 })!.zone
    expect(at([{ x: 0.1, y: 0, w: 0.8, h: 0.4 }])).toBe('bottom')
    expect(['top', 'bottom']).not.toContain(at([{ x: 0.5, y: 0, w: 0.5, h: 1 }]))
  })
  it('a assinatura solta procura um canto livre de rosto, de manchete e do selo de duração', () => {
    const kicker = place('Keep driving', 'left', [{ x: 0, y: 0, w: 0.3, h: 0.12 }], { signature: 'corner' })!.kicker!
    expect(kicker.x).toBeGreaterThan(700); expect(kicker.baseline).toBeLessThan(120)
  })
  it('sobre céu claro a letra fica escura; no escuro, clara', () => {
    expect(freeInk({ mean: 0.75, dark: 0.6, bright: 0.9 }, null)).toMatchObject({ ground: 'light', ink: { scrim: 0 } })
    expect(freeInk({ mean: 0.02, dark: 0, bright: 0.04 }, null)).toMatchObject({ ground: 'dark', ink: { scrim: 0 } })
  })
  it('a IA do layout não altera a grafia e valores inválidos viram padrão', () => {
    const layout = readThumbLayout({ text: 'Kep drivng', font: 'x', zone: 'y', lockup: 'z', faces: [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, { x: 'a' }], accent: 'red', worn: 'sim', finish: 'neon' }, { lettering: 'Keep driving', kicker: 'Maggie Holloway' }, 'fine-serif')
    expect(layout).toMatchObject({ text: 'Keep driving', kicker: 'MAGGIE HOLLOWAY', font: 'fine-serif', zone: 'left', lockup: 'block', accent: null, worn: false, finish: 'natural', style: 'solid', model: 'side-portrait' })
    expect(layout.faces).toHaveLength(1)
    // Não existe resposta que tire a manchete.
    expect(readThumbLayout({ text: ' ' }, { lettering: 'Keep driving', kicker: '' }, 'fine-serif').text).toBe('Keep driving')
  })
  it('manchete em árabe usa sempre a fonte árabe, e a latina nunca a recebe', () => {
    const read = (lettering: string, font: string) => readThumbLayout({ font }, { lettering, kicker: '' }, 'arabic-bold').font
    expect(read('حبيبي يا نور العين', 'condensed-black')).toBe('arabic-bold')
    expect(read('Habibi', 'arabic-bold')).toBe('condensed-black')
    expect(read('Habibi', 'x')).toBe('condensed-black')
    // As linhas mais curtas encostam na direita, onde a leitura começa.
    const placed = place('يا نور العين', 'left', [], { font: 'arabic-bold', lockup: 'stack' })!, end = (placed.box.x + placed.box.w) * 1280
    for (const line of placed.lines) expect(line.x + line.width).toBeCloseTo(end, 3)
  })
  it('nenhuma opção do pedido à IA é vazia: o Antigravity recusa o pedido inteiro', () => {
    const options = (node: unknown): unknown[] => !node || typeof node !== 'object' ? [] : Object.entries(node).flatMap(([key, value]) => key === 'enum' && Array.isArray(value) ? value : options(value))
    const all = options(thumbLayoutSchema([{ id: 'performance' }, { id: 'editorial', model: 'framed' }]))
    expect(all).toContain('none'); expect(all).not.toContain('')
    expect(readThumbLayout({ font: 'wide-bold', pair: 'none' }, { lettering: 'Fica', kicker: '' }, 'wide-bold').pair).toBeNull()
  })
  it('o catálogo oferece famílias realmente diferentes', () => {
    expect(new Set(THUMB_FONTS.map(f => f.id)).size).toBe(THUMB_FONTS.length)
    expect(new Set(THUMB_FONTS.map(f => f.family)).size).toBeGreaterThanOrEqual(4)
  })
})
