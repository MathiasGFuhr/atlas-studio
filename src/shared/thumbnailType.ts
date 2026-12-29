/** Tipografia das thumbnails: catálogo de fontes e posição do texto, calculada sem IA. */

export const THUMB_WIDTH = 1280
export const THUMB_HEIGHT = 720

type ThumbFont = {
  id: string; character: string
  /** Família e reserva embutida. Archivo e Instrument Serif vão com o Atlas (OFL); as demais vêm com o Windows. */
  family: string; weight: number; stretch: number; italic: boolean
  tracking: number; leading: number; upper: boolean
  /** Correção óptica: quanto esta fonte precisa crescer para pesar como as outras. */
  scale: number
}
export const THUMB_FONTS = [
  { id: 'condensed-black', character: 'grotesca condensada e pesada, de cartaz de show; energia, rock, blues, palco', family: '"Thumb Archivo"', weight: 850, stretch: 62, italic: false, tracking: -0.005, leading: 0.9, upper: true, scale: 1.1 },
  { id: 'wide-bold', character: 'grotesca larga e firme; contemporânea, worship moderno, pop rock', family: '"Thumb Archivo"', weight: 750, stretch: 125, italic: false, tracking: -0.01, leading: 0.98, upper: false, scale: 0.86 },
  { id: 'film-caps', character: 'maiúsculas leves e bem espaçadas, como título de filme; contemplativa, nórdica, atmosférica', family: '"Thumb Archivo"', weight: 450, stretch: 112, italic: false, tracking: 0.16, leading: 1.18, upper: true, scale: 0.72 },
  { id: 'condensed-italic', character: 'grotesca condensada em itálico; movimento, estrada, rock de raiz', family: '"Thumb Archivo"', weight: 700, stretch: 75, italic: true, tracking: -0.01, leading: 0.94, upper: false, scale: 1.02 },
  { id: 'fine-serif', character: 'serifa fina e elegante; emoção contida, balada, canção autoral', family: '"Thumb Instrument"', weight: 400, stretch: 100, italic: false, tracking: -0.015, leading: 0.94, upper: false, scale: 1.16 },
  { id: 'fine-serif-italic', character: 'serifa fina em itálico, voz íntima; memória, oração, confissão', family: '"Thumb Instrument"', weight: 400, stretch: 100, italic: true, tracking: -0.01, leading: 0.94, upper: false, scale: 1.16 },
  { id: 'sturdy-serif', character: 'serifa robusta e quente, de encarte de disco; country, gospel de raiz, bluegrass', family: 'Georgia, "Thumb Instrument"', weight: 700, stretch: 100, italic: false, tracking: -0.015, leading: 1, upper: false, scale: 0.92 },
  { id: 'carved-caps', character: 'maiúsculas romanas de inscrição; folk antigo, nórdico, hino, solenidade', family: '"Palatino Linotype", "Thumb Instrument"', weight: 700, stretch: 100, italic: false, tracking: 0.07, leading: 1.08, upper: true, scale: 0.8 },
  { id: 'warm-serif-italic', character: 'serifa humanista em itálico, com calor de manuscrito; folk acústico, família, saudade', family: 'Constantia, "Thumb Instrument"', weight: 700, stretch: 100, italic: true, tracking: -0.01, leading: 1, upper: false, scale: 0.94 },
] as const satisfies readonly ThumbFont[]
export type ThumbFontId = (typeof THUMB_FONTS)[number]['id']
export const isThumbFont = (value: unknown): value is ThumbFontId => THUMB_FONTS.some(f => f.id === value)
export const thumbFont = (id: ThumbFontId): ThumbFont => THUMB_FONTS.find(f => f.id === id)!

/** Frações da imagem: 0 a 1. */
export type Box = { x: number; y: number; w: number; h: number }
const num = (value: unknown, min: number, max: number, fallback: number) => typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
export function readBoxes(value: unknown): Box[] {
  return (Array.isArray(value) ? value : []).flatMap(raw => {
    const b = (raw ?? {}) as Record<string, unknown>, x = num(b.x, 0, 1, -1), y = num(b.y, 0, 1, -1), w = Math.min(num(b.w, 0, 1, 0), 1 - x), h = Math.min(num(b.h, 0, 1, 0), 1 - y)
    return x >= 0 && y >= 0 && w > 0.01 && h > 0.01 ? [{ x, y, w, h }] : []
  }).slice(0, 8)
}

export const THUMB_ZONES = {
  left: { box: { x: 0.05, y: 0.12, w: 0.42, h: 0.76 }, align: 'left', valign: 'middle' },
  right: { box: { x: 0.53, y: 0.1, w: 0.42, h: 0.74 }, align: 'left', valign: 'middle' },
  'top-left': { box: { x: 0.05, y: 0.07, w: 0.52, h: 0.4 }, align: 'left', valign: 'top' },
  'top-right': { box: { x: 0.43, y: 0.07, w: 0.52, h: 0.4 }, align: 'right', valign: 'top' },
  'bottom-left': { box: { x: 0.05, y: 0.52, w: 0.58, h: 0.41 }, align: 'left', valign: 'bottom' },
  bottom: { box: { x: 0.08, y: 0.64, w: 0.84, h: 0.22 }, align: 'center', valign: 'bottom' },
  top: { box: { x: 0.06, y: 0.06, w: 0.88, h: 0.24 }, align: 'center', valign: 'top' },
} as const satisfies Record<string, { box: Box; align: 'left' | 'center' | 'right'; valign: 'top' | 'middle' | 'bottom' }>
export type ThumbZone = keyof typeof THUMB_ZONES
export const isThumbZone = (value: unknown): value is ThumbZone => typeof value === 'string' && Object.hasOwn(THUMB_ZONES, value)
export type ThumbSize = 'quiet' | 'strong' | 'dominant'
export const THUMB_SIZES: Record<ThumbSize, number> = { quiet: 84, strong: 124, dominant: 176 }
/** Abaixo disto a palavra some na lista do YouTube no celular. */
export const THUMB_MIN_FONT = 62
/** O selo de duração do YouTube cobre este canto. */
const DURATION_STAMP: Box = { x: 0.86, y: 0.86, w: 0.14, h: 0.14 }

export type ThumbLayout = {
  text: string; font: ThumbFontId; zone: ThumbZone; size: ThumbSize
  /** Aproximação da fotografia, de 1 a 1.35, em torno do ponto indicado. */
  focus: { x: number; y: number; zoom: number }
  /** Rostos na fotografia inteira. O texto nunca os cobre. */
  faces: Box[]
  /** Cor do texto quando o fundo permite; branco ou preto continuam como garantia de leitura. */
  color: string | null
  grade: 'natural' | 'bw'
}

/** Recorte 16:9 da fotografia, em frações dela. */
export function thumbCrop(photo: { width: number; height: number }, focus: ThumbLayout['focus']): Box {
  const zoom = num(focus.zoom, 1, 1.35, 1), ratio = THUMB_WIDTH / THUMB_HEIGHT, own = photo.width / photo.height
  const w = (own > ratio ? ratio / own : 1) / zoom, h = (own > ratio ? 1 : own / ratio) / zoom
  const at = (center: number, size: number) => Math.min(1 - size, Math.max(0, center - size / 2))
  return { x: at(num(focus.x, 0, 1, 0.5), w), y: at(num(focus.y, 0, 1, 0.5), h), w, h }
}
/** Leva uma área da fotografia para a thumb já recortada; null quando ficou de fora. */
export function boxInCrop(box: Box, crop: Box): Box | null {
  const x1 = Math.max(0, (box.x - crop.x) / crop.w), y1 = Math.max(0, (box.y - crop.y) / crop.h)
  const x2 = Math.min(1, (box.x + box.w - crop.x) / crop.w), y2 = Math.min(1, (box.y + box.h - crop.y) / crop.h)
  return x2 > x1 && y2 > y1 ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : null
}
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))
const pad = (b: Box, by: number): Box => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 })

const upperOf = (value: string, font: ThumbFontId) => thumbFont(font).upper ? value.toLocaleUpperCase() : value
/** Todas as quebras em até três linhas. A palavra nunca é partida. */
export function lineBreaks(value: string, font: ThumbFontId): string[][] {
  const words = upperOf(value, font).split(/\s+/).filter(Boolean), result: string[][] = []
  const cut = (from: number, lines: string[]) => {
    if (from === words.length) { result.push(lines); return }
    if (lines.length === 3) return
    for (let to = from + 1; to <= words.length; to += 1) cut(to, [...lines, words.slice(from, to).join(' ')])
  }
  if (words.length) cut(0, [])
  return result
}

export type ThumbTextPlacement = { zone: ThumbZone; lines: string[]; fontSize: number; align: 'left' | 'center' | 'right'; box: Box }
const letters = (value: string) => value.replace(/[^\p{L}\p{N}]/gu, '').length
/** Quebra feia pesa contra, sem proibir: palavrinha sozinha na linha ou pendurada no fim dela. */
const breakPenalty = (lines: readonly string[]) =>
  (lines.some(l => letters(l) <= 2) ? 0.5 : 1)
  * (lines.slice(0, -1).some(l => l.includes(' ') && letters(l.split(' ').at(-1)!) <= 2) ? 0.82 : 1)

/**
 * Escolhe zona, quebra e corpo. `widths` é a largura real de cada linha em pixels, medida no corpo 100.
 * A zona pedida vem primeiro; as outras só entram quando ela cobre um rosto ou não comporta o texto legível.
 * Devolve null quando nenhuma posição serve: a thumb sai sem texto em vez de cobrir o artista.
 */
export function placeThumbText(input: { text: string; layout: Pick<ThumbLayout, 'font' | 'zone' | 'size'>; faces: readonly Box[]; widths: Readonly<Record<string, number>> }): ThumbTextPlacement | null {
  const font = thumbFont(input.layout.font), cap = THUMB_SIZES[input.layout.size] * font.scale, min = THUMB_MIN_FONT * font.scale
  const breaks = lineBreaks(input.text, input.layout.font), faces = input.faces.map(f => pad(f, 0.015))
  const zones = [input.layout.zone, ...(Object.keys(THUMB_ZONES) as ThumbZone[]).filter(z => z !== input.layout.zone)]
  // Palavra solta numa linha só quando nenhuma zona aceita uma quebra melhor.
  const clean = breaks.filter(lines => lines.length === 1 || lines.every(l => letters(l) > 2))
  for (const options of [clean, breaks]) for (const zone of zones) {
    const { box, align, valign } = THUMB_ZONES[zone]
    const fits = options.map(lines => {
      const widest = Math.max(...lines.map(l => input.widths[l] ?? Number.POSITIVE_INFINITY))
      const fontSize = Math.min(cap, box.w * THUMB_WIDTH / widest * 100, box.h * THUMB_HEIGHT / (lines.length * font.leading))
      return { lines, fontSize, widest, score: fontSize * breakPenalty(lines) * (1 - (lines.length - 1) * 0.02) }
    }).filter(f => f.fontSize >= min).sort((a, b) => b.score - a.score)
    for (const { lines, fontSize, widest } of fits) {
      const w = widest * fontSize / 100 / THUMB_WIDTH, h = lines.length * font.leading * fontSize / THUMB_HEIGHT
      const x = align === 'left' ? box.x : align === 'right' ? box.x + box.w - w : box.x + (box.w - w) / 2
      const y = valign === 'top' ? box.y : valign === 'bottom' ? box.y + box.h - h : box.y + (box.h - h) / 2
      const place: Box = { x, y, w, h }
      if (faces.every(f => overlap(place, f) === 0) && overlap(place, DURATION_STAMP) === 0) return { zone, lines, fontSize: Math.round(fontSize), align, box: place }
    }
  }
  return null
}

/** Brilho relativo (0 a 1) sob o texto, medido na fotografia já recortada. */
export type ThumbBackdrop = { mean: number; dark: number; bright: number }
export type ThumbInk = { color: string; scrim: number; scrimColor: string }
/** Texto grande: 3:1 é o mínimo da WCAG; a folga cobre o trecho mais difícil do fundo. */
const MIN_CONTRAST = 3.4
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
const toLinear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
const toSrgb = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055
/** Brilho do fundo depois do véu. O navegador mistura em sRGB, não em luz linear. */
export const veiled = (backdrop: number, scrim: number, target: 0 | 1): number => toLinear(toSrgb(backdrop) * (1 - scrim) + target * scrim)
export function luminance(hex: string): number {
  const channel = (at: number) => toLinear(parseInt(hex.slice(at, at + 2), 16) / 255)
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}
const LIGHT = '#F6F1E7', DARK = '#17130F', MAX_SCRIM = 0.62
/**
 * Cor e véu do texto. O véu é o menor que garante a leitura no trecho mais difícil do fundo;
 * a cor sugerida só vale quando cabe nesse limite.
 */
export function thumbInk(backdrop: ThumbBackdrop, suggested: string | null): ThumbInk {
  const wanted = suggested && /^#[0-9a-f]{6}$/i.test(suggested) ? suggested : null
  const base = backdrop.mean > 0.5 && backdrop.dark > 0.22 ? DARK : LIGHT
  for (const color of wanted ? [wanted, base] : [base]) {
    const ink = luminance(color), light = ink > 0.3, hard = light ? backdrop.bright : backdrop.dark
    for (let scrim = 0; scrim <= MAX_SCRIM + 0.001; scrim += 0.02) {
      const under = veiled(hard, scrim, light ? 0 : 1)
      if (contrast(ink, under) >= MIN_CONTRAST) return { color, scrim: Math.round(scrim * 100) / 100, scrimColor: light ? '0,0,0' : '255,252,245' }
    }
  }
  return { color: LIGHT, scrim: MAX_SCRIM, scrimColor: '0,0,0' }
}

const layoutItem = {
  type: 'object', additionalProperties: false,
  required: ['text', 'font', 'zone', 'size', 'focus_x', 'focus_y', 'zoom', 'faces', 'color', 'grade'],
  properties: {
    text: { type: 'string', description: 'O texto proposto, sem mudar nenhuma letra, ou vazio se a fotografia ficou melhor sem ele' },
    font: { type: 'string', enum: THUMB_FONTS.map(f => f.id) },
    zone: { type: 'string', enum: Object.keys(THUMB_ZONES), description: 'Área calma da fotografia, longe dos rostos' },
    size: { type: 'string', enum: Object.keys(THUMB_SIZES) },
    focus_x: { type: 'number' }, focus_y: { type: 'number' },
    zoom: { type: 'number', description: 'De 1 a 1.35. Aproxime quando o rosto está pequeno' },
    faces: { type: 'array', description: 'Todos os rostos visíveis, com cabelo e queixo, em frações de 0 a 1 da fotografia inteira', items: { type: 'object', additionalProperties: false, required: ['x', 'y', 'w', 'h'], properties: Object.fromEntries(['x', 'y', 'w', 'h'].map(k => [k, { type: 'number' }])) } },
    color: { type: 'string', description: 'Cor do texto em #RRGGBB tirada da própria fotografia, ou vazio para branco quente' },
    grade: { type: 'string', enum: ['natural', 'bw'], description: 'bw só quando preto e branco pertence ao artista' },
  },
}
export const thumbLayoutSchema = (ids: readonly string[]) => ({ type: 'object', additionalProperties: false, required: [...ids], properties: Object.fromEntries(ids.map(id => [id, layoutItem])) })
export function buildThumbLayoutPrompt(input: { guide: string; title: string; photos: ReadonlyArray<{ id: string; concept: string; lettering: string; problem?: string }>; hasRecent: boolean }): string {
  return [
    'Você é o designer que aplica a tipografia em fotografias de lançamentos musicais. A composição é feita por um programa a partir das suas decisões. Responda somente com o JSON pedido.',
    input.guide, input.title ? `TÍTULO DO VÍDEO, que aparece ao lado: ${input.title}` : '',
    'FOTOGRAFIAS ANEXADAS, nesta ordem:\n' + input.photos.map((p, i) => `${i + 1}. ${p.id}: ${p.concept} Texto proposto: ${p.lettering ? `"${p.lettering}"` : 'nenhum'}.${p.problem ? ` A versão anterior foi reprovada: ${p.problem}` : ''}`).join('\n'),
    input.hasRecent ? 'A última imagem é a folha das thumbs recentes do canal. Não repita a mesma fonte e a mesma posição em todas.' : '',
    `CATÁLOGO DE FONTES:\n${THUMB_FONTS.map(f => `- ${f.id}: ${f.character}`).join('\n')}`,
    [
      'REGRAS:',
      '- Olhe cada fotografia e marque todos os rostos com folga. O programa nunca põe texto sobre eles.',
      '- Escolha a zona pela área mais calma da própria foto. Cada proposta pede uma solução tipográfica própria: fonte, tamanho e posição seguem a música e a fotografia.',
      '- quiet: texto discreto que acompanha a foto. strong: divide a atenção com o rosto. dominant: manda na imagem; só com espaço de verdade.',
      '- Deixe o texto vazio quando não houver área calma ou quando ele enfraquecer a fotografia.',
      '- focus_x e focus_y são o centro do recorte. Corte o que sobra, sem cortar testa, queixo, mãos em ação ou instrumento importante.',
    ].join('\n'),
  ].filter(Boolean).join('\n\n')
}
export function readThumbLayout(raw: unknown, lettering: string, fallbackFont: ThumbFontId): ThumbLayout {
  const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const faces = readBoxes(item.faces), color = typeof item.color === 'string' && /^#[0-9a-f]{6}$/i.test(item.color.trim()) ? item.color.trim() : null
  return {
    // A grafia é sempre a da direção: a IA do layout só decide se o texto entra.
    text: typeof item.text === 'string' && !item.text.trim() ? '' : lettering,
    font: isThumbFont(item.font) ? item.font : fallbackFont, zone: isThumbZone(item.zone) ? item.zone : 'bottom-left',
    size: typeof item.size === 'string' && Object.hasOwn(THUMB_SIZES, item.size) ? item.size as ThumbSize : 'strong',
    focus: { x: num(item.focus_x, 0, 1, 0.5), y: num(item.focus_y, 0, 1, 0.5), zoom: num(item.zoom, 1, 1.35, 1) },
    faces, color, grade: item.grade === 'bw' ? 'bw' : 'natural',
  }
}
