/** Tipografia e enquadramento das thumbnails: catálogo de fontes, cortes e posição do texto, calculados sem IA. */
import { thumbModel, thumbScene, type ThumbArea, type ThumbCropMode, type ThumbFinish, type ThumbModelId, type ThumbPane, type ThumbScene, type ThumbTypeStyle, type ThumbZoneId } from './thumbnailModels'

export const THUMB_WIDTH = 1280
export const THUMB_HEIGHT = 720

type ThumbFont = {
  id: string; character: string
  /** Família e reserva embutida. Archivo e Instrument Serif vão com o Atlas (OFL); as demais vêm com o Windows. */
  family: string; weight: number; stretch: number; italic: boolean
  tracking: number; upper: boolean
  /** Letra de mão: engrossa o traço (em), inclina (graus) e, em `dry`, mostra as cerdas do pincel. */
  hand?: { stroke: number; skew: number; dry?: boolean }
}
export const THUMB_FONTS = [
  { id: 'condensed-black', character: 'grotesca condensada e pesada, de cartaz de show; energia, rock, blues, palco', family: '"Thumb Archivo"', weight: 900, stretch: 62, italic: false, tracking: -0.005, upper: true },
  { id: 'wide-bold', character: 'grotesca larga e firme; contemporânea, worship moderno, pop rock', family: '"Thumb Archivo"', weight: 850, stretch: 118, italic: false, tracking: -0.01, upper: true },
  { id: 'film-caps', character: 'maiúsculas espaçadas, como título de filme; contemplativa, nórdica, atmosférica', family: '"Thumb Archivo"', weight: 720, stretch: 108, italic: false, tracking: 0.08, upper: true },
  { id: 'condensed-italic', character: 'grotesca condensada em itálico; movimento, estrada, rock de raiz', family: '"Thumb Archivo"', weight: 850, stretch: 70, italic: true, tracking: -0.01, upper: true },
  { id: 'fine-serif', character: 'serifa fina e elegante; emoção contida, balada, canção autoral', family: '"Thumb Instrument"', weight: 400, stretch: 100, italic: false, tracking: -0.015, upper: false },
  { id: 'fine-serif-italic', character: 'serifa fina em itálico, voz íntima; memória, oração, confissão', family: '"Thumb Instrument"', weight: 400, stretch: 100, italic: true, tracking: -0.01, upper: false },
  { id: 'sturdy-serif', character: 'serifa robusta e quente, de encarte de disco; country, gospel de raiz, bluegrass', family: 'Georgia, "Thumb Instrument"', weight: 700, stretch: 100, italic: false, tracking: -0.015, upper: true },
  { id: 'carved-caps', character: 'maiúsculas romanas de inscrição; folk antigo, nórdico, hino, solenidade', family: '"Palatino Linotype", "Thumb Instrument"', weight: 700, stretch: 100, italic: false, tracking: 0.07, upper: true },
  { id: 'warm-serif-italic', character: 'serifa humanista em itálico, com calor de manuscrito; folk acústico, família, saudade', family: 'Constantia, "Thumb Instrument"', weight: 700, stretch: 100, italic: true, tracking: -0.01, upper: false },
  { id: 'script', character: 'manuscrita encorpada, como assinatura de capa sertaneja; romance, saudade, voz pessoal', family: '"Segoe Script", "Thumb Instrument"', weight: 700, stretch: 100, italic: false, tracking: -0.05, upper: false, hand: { stroke: 0.025, skew: 6 } },
  { id: 'brush', character: 'pincelada solta e grossa; louvor intenso, rock, superação, festa', family: '"Ink Free", "Segoe Print", "Thumb Archivo"', weight: 400, stretch: 100, italic: false, tracking: -0.03, upper: false, hand: { stroke: 0.085, skew: 10, dry: true } },
  { id: 'calligraphy', character: 'caligráfica de pena; balada romântica, hino, casamento, delicadeza', family: 'Gabriola, "Thumb Instrument"', weight: 400, stretch: 100, italic: false, tracking: 0, upper: false, hand: { stroke: 0.024, skew: 0 } },
  { id: 'poster-black', character: 'grotesca de impacto, compacta e muito pesada; refrão, festa, desafio', family: 'Impact, "Thumb Archivo"', weight: 400, stretch: 100, italic: false, tracking: 0, upper: true },
  { id: 'typewriter', character: 'máquina de escrever encorpada; carta, relato, documento, estrada', family: '"Courier New", "Thumb Archivo"', weight: 700, stretch: 100, italic: false, tracking: -0.05, upper: false, hand: { stroke: 0.03, skew: 0 } },
  { id: 'tall-light', character: 'condensada fina e alta; pop autoral, noite, elegância moderna', family: 'Bahnschrift, "Thumb Archivo"', weight: 400, stretch: 75, italic: false, tracking: 0.01, upper: true },
  { id: 'news-serif', character: 'serifa de manchete de jornal, apertada e em caixa baixa; história contada, blues, clássico', family: '"Times New Roman", "Thumb Instrument"', weight: 700, stretch: 100, italic: false, tracking: -0.045, upper: false },
  { id: 'airy-caps', character: 'maiúsculas finas e bem espaçadas; silêncio, paisagem, oração, inverno', family: '"Thumb Archivo"', weight: 420, stretch: 105, italic: false, tracking: 0.16, upper: true },
  { id: 'lower-heavy', character: 'grotesca larga e pesada em caixa baixa; direta, contemporânea, irônica', family: '"Thumb Archivo"', weight: 900, stretch: 112, italic: false, tracking: -0.045, upper: false },
  { id: 'arabic-bold', character: 'árabe firme e encorpada, de pôster; só para manchete em escrita árabe', family: '"Segoe UI", Tahoma', weight: 700, stretch: 100, italic: false, tracking: 0, upper: false },
] as const satisfies readonly ThumbFont[]
/** Letras de mão que formam par com uma letra firme: a palavra de destaque muda de voz. */
export const THUMB_PAIRS = ['script', 'brush', 'calligraphy', 'fine-serif-italic', 'warm-serif-italic'] as const satisfies ReadonlyArray<(typeof THUMB_FONTS)[number]['id']>
export type ThumbFontId = (typeof THUMB_FONTS)[number]['id']
export const isThumbFont = (value: unknown): value is ThumbFontId => THUMB_FONTS.some(f => f.id === value)
/** Escrita da direita para a esquerda, com letras ligadas. */
export const isArabic = (value: string) => /\p{Script=Arabic}/u.test(value)
/** Nenhuma outra fonte do catálogo desenha árabe, e a árabe não serve para letra latina. */
const fontFor = (value: string, id: ThumbFontId): ThumbFontId => isArabic(value) ? 'arabic-bold' : id === 'arabic-bold' ? 'condensed-black' : id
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
  left: { box: { x: 0.04, y: 0.07, w: 0.52, h: 0.86 }, align: 'left', valign: 'middle' },
  right: { box: { x: 0.44, y: 0.07, w: 0.52, h: 0.77 }, align: 'right', valign: 'middle' },
  'top-left': { box: { x: 0.045, y: 0.07, w: 0.52, h: 0.46 }, align: 'left', valign: 'top' },
  'top-right': { box: { x: 0.435, y: 0.07, w: 0.52, h: 0.46 }, align: 'right', valign: 'top' },
  'bottom-left': { box: { x: 0.045, y: 0.46, w: 0.6, h: 0.47 }, align: 'left', valign: 'bottom' },
  bottom: { box: { x: 0.05, y: 0.47, w: 0.9, h: 0.385 }, align: 'center', valign: 'bottom' },
  top: { box: { x: 0.06, y: 0.06, w: 0.88, h: 0.34 }, align: 'center', valign: 'top' },
  'bottom-right': { box: { x: 0.35, y: 0.4, w: 0.605, h: 0.44 }, align: 'right', valign: 'bottom' },
  center: { box: { x: 0.05, y: 0.3, w: 0.9, h: 0.5 }, align: 'center', valign: 'middle' },
  strip: { box: { x: 0.03, y: 0.6, w: 0.94, h: 0.255 }, align: 'center', valign: 'bottom' },
} as const satisfies Record<ThumbZoneId, ThumbArea>
export type ThumbZone = ThumbZoneId
export const isThumbZone = (value: unknown): value is ThumbZone => typeof value === 'string' && Object.hasOwn(THUMB_ZONES, value)
/** Abaixo disto a manchete some na lista do YouTube no celular. */
export const THUMB_MIN_FONT = 84
/** Linha de apoio dentro do bloco ("BE", "OF THE"): pode ser menor que a manchete, nunca miúda. */
const MIN_LINE = 54
const MAX_FONT = 290
/** O selo de duração do YouTube cobre este canto. */
const DURATION_STAMP: Box = { x: 0.86, y: 0.86, w: 0.14, h: 0.14 }

/** `block`: cada linha ocupa a mesma largura, como cartaz. `stack`: todas as linhas no mesmo corpo. */
export const THUMB_LOCKUPS = ['block', 'stack'] as const
export type ThumbLockup = (typeof THUMB_LOCKUPS)[number]
/** O chão da manchete: sombra, banho de cor da própria thumb ou claridade com letra escura. */
export const THUMB_GROUNDS = ['dark', 'color', 'light'] as const
export type ThumbGround = (typeof THUMB_GROUNDS)[number]
/** Assinatura: com fio, em etiqueta, acima da manchete, simples embaixo dela ou solta em um canto livre. */
export const THUMB_SIGNATURES = ['rule', 'pill', 'above', 'plain', 'corner'] as const
export type ThumbSignature = (typeof THUMB_SIGNATURES)[number]
export type ThumbLayout = {
  /** Composição escolhida na direção: manda no corte, nas zonas e na montagem. */
  model: ThumbModelId
  /** Planta da montagem, para o mesmo modelo não sair igual em duas músicas. */
  variant: number
  style: ThumbTypeStyle; finish: ThumbFinish
  text: string; font: ThumbFontId; zone: ThumbZone; lockup: ThumbLockup
  /** Palavras da manchete que recebem a cor de destaque. */
  emphasis: string
  /** Assinatura sob a manchete: o nome do artista. */
  kicker: string
  /** Rostos na fotografia inteira. O texto nunca os cobre. */
  faces: Box[]
  /** Rostos nas outras fotos da montagem, na ordem delas. */
  extraFaces: Box[][]
  /** Segunda letra, só para a palavra de destaque. */
  pair: ThumbFontId | null
  /** Cor de destaque; sem ela a manchete sai de uma cor só. */
  accent: string | null
  ground: ThumbGround
  /** Cor do banho ou da claridade; sem ela vale a do destaque. */
  tint: string | null
  signature: ThumbSignature
  /** Letra com desgaste de impressão, para rock, blues e country. */
  worn: boolean
}

/** Quanto a fotografia pode andar além da borda: o vão fica sob o sombreado do texto. */
const MAX_EXTEND = 0.2
const area = (b: Box) => b.w * b.h
/**
 * Enquadramento 16:9 em frações da fotografia. O maior rosto vai para o lado oposto ao do texto e cresce até dominar a thumb.
 * `x` pode sair da foto: o que falta é completado pelo próprio fundo, já escurecido.
 */
export function thumbCrop(photo: { width: number; height: number }, faces: readonly Box[], zone: ThumbZone): Box {
  const ratio = THUMB_WIDTH / THUMB_HEIGHT, own = photo.width / photo.height
  const baseW = own > ratio ? ratio / own : 1, baseH = own > ratio ? 1 : own / ratio
  const main = faces[0]
  if (!main) return { x: (1 - baseW) / 2, y: (1 - baseH) / 2, w: baseW, h: baseH }
  const side = zone === 'left' || zone === 'top-left' || zone === 'bottom-left' ? 'left' : zone === 'right' || zone === 'top-right' ? 'right' : null
  const zoom = Math.min(faces.length > 1 ? 1.12 : 1.55, Math.max(1, (side ? 0.5 : 0.38) * baseH / main.h))
  const w = baseW / zoom, h = baseH / zoom, face = { cx: main.x + main.w / 2, cy: main.y + main.h / 2, w: main.w / w }
  const targetX = side === 'left' ? Math.min(0.98 - face.w / 2, Math.max(0.74, 0.52 + face.w / 2)) : side === 'right' ? Math.max(0.02 + face.w / 2, Math.min(0.26, 0.48 - face.w / 2)) : 0.5
  const targetY = zone === 'bottom' ? 0.25 : zone === 'bottom-left' ? 0.34 : zone === 'top' ? 0.64 : 0.42
  // Outro músico colado na borda não pode ser espelhado no vão.
  const crowded = (from: number, to: number) => faces.some(f => f !== main && f.x < to && f.x + f.w > from)
  const before = side === 'left' && !crowded(0, 0.16) ? MAX_EXTEND * w : 0, after = side === 'right' && !crowded(0.84, 1) ? MAX_EXTEND * w : 0
  return {
    x: Math.min(1 - w + after, Math.max(-before, face.cx - targetX * w)),
    y: Math.min(1 - h, Math.max(0, face.cy - targetY * h)), w, h,
  }
}
type PhotoSize = { width: number; height: number }
/** Quanto o rosto ocupa da altura, até onde a foto pode ampliar e onde o rosto fica em cada corte. */
const CROPS = { whole: { face: 0, zoom: 1, y: 0.4 }, center: { face: 0.36, zoom: 1.5, y: 0.36 }, close: { face: 0.95, zoom: 1.75, y: 0.46 } } as const
/** Corte em qualquer proporção, sem sair da foto. `at` é a posição horizontal do rosto; `solo` corta no artista, mesmo com músicos ao lado. */
export function coverCrop(photo: PhotoSize, faces: readonly Box[], ratio: number, mode: Exclude<ThumbCropMode, 'side'>, at = 0.5, solo = false): Box {
  const own = photo.width / photo.height, baseW = own > ratio ? ratio / own : 1, baseH = own > ratio ? 1 : own / ratio, rule = CROPS[mode]
  // O primeiro rosto é o do artista: o maior pode ser o de quem está de costas para a câmera.
  const main = faces[0]
  if (!main) return { x: (1 - baseW) / 2, y: (1 - baseH) * 0.4, w: baseW, h: baseH }
  const alone = solo || mode === 'close', zoom = faces.length > 1 && !alone ? 1 : Math.min(rule.zoom, Math.max(1, rule.face * baseH / main.h)), w = baseW / zoom, h = baseH / zoom
  // Com mais de uma pessoa, o corte guarda o grupo inteiro.
  const from = alone ? main.x : Math.min(...faces.map(f => f.x)), to = alone ? main.x + main.w : Math.max(...faces.map(f => f.x + f.w))
  const clamp = (value: number, size: number) => Math.min(1 - size, Math.max(0, value))
  return { x: clamp((from + to) / 2 - at * w, w), y: clamp(main.y + main.h / 2 - rule.y * h, h), w, h }
}
const FULL: ThumbPane = { photo: 0, x: 0, y: 0, w: THUMB_WIDTH, h: THUMB_HEIGHT, rotate: 0, border: 0 }
export type ThumbFramedPane = ThumbPane & { crop: Box }
export type ThumbFraming = { panes: ThumbFramedPane[]; faces: Box[]; scene: ThumbScene | null }
/** Fotos no lugar, já cortadas, e os rostos em frações da thumb pronta. */
export function framePhotos(layout: Pick<ThumbLayout, 'model' | 'variant' | 'faces' | 'extraFaces'>, photos: readonly PhotoSize[], zone: ThumbZone): ThumbFraming {
  const model = thumbModel(layout.model), scene = model.scene ? thumbScene(model.scene, layout.variant) : null
  const { align } = THUMB_ZONES[zone], at = model.crop === 'center' && !scene ? (align === 'left' ? 0.68 : align === 'right' ? 0.32 : 0.5) : 0.5
  const panes = (scene?.panes ?? [FULL]).flatMap(p => {
    const size = photos[p.photo], faces = p.photo ? layout.extraFaces[p.photo - 1] ?? [] : layout.faces
    if (!size) return []
    const inner = { w: p.w - p.border * 2, h: p.h - p.border * 2 }
    return [{ ...p, crop: model.crop === 'side' ? thumbCrop(size, faces, zone) : coverCrop(size, faces, inner.w / inner.h, model.crop, at, Boolean(scene) && !p.photo) }]
  })
  // O artista vem primeiro, qualquer que seja a posição da foto dele na montagem.
  const faces = [...panes].sort((a, b) => a.photo - b.photo).flatMap(p => (p.photo ? layout.extraFaces[p.photo - 1] ?? [] : layout.faces).flatMap(raw => {
    // No close o rosto passa das bordas: protege dos olhos à boca, e a letra pode pousar no queixo.
    const f = model.crop === 'close' ? { x: raw.x + raw.w * 0.1, y: raw.y + raw.h * 0.12, w: raw.w * 0.8, h: raw.h * 0.66 } : raw
    const b = boxInCrop(f, p.crop)
    return b ? [{ x: (p.x + p.border + b.x * (p.w - p.border * 2)) / THUMB_WIDTH, y: (p.y + p.border + b.y * (p.h - p.border * 2)) / THUMB_HEIGHT, w: b.w * (p.w - p.border * 2) / THUMB_WIDTH, h: b.h * (p.h - p.border * 2) / THUMB_HEIGHT }] : []
  }))
  return { panes, faces, scene }
}
/** Leva uma área da fotografia para a thumb já recortada; null quando ficou de fora. */
export function boxInCrop(box: Box, crop: Box): Box | null {
  const x1 = Math.max(0, (box.x - crop.x) / crop.w), y1 = Math.max(0, (box.y - crop.y) / crop.h)
  const x2 = Math.min(1, (box.x + box.w - crop.x) / crop.w), y2 = Math.min(1, (box.y + box.h - crop.y) / crop.h)
  return x2 > x1 && y2 > y1 ? { x: x1, y: y1, w: x2 - x1, h: y2 - y1 } : null
}
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y))

const upperOf = (value: string, font: ThumbFontId) => thumbFont(font).upper ? value.toLocaleUpperCase() : value
/** Todas as quebras em até quatro linhas. A palavra nunca é partida. */
export function lineBreaks(value: string, font: ThumbFontId): string[][] {
  const words = upperOf(value, font).split(/\s+/).filter(Boolean), result: string[][] = []
  const cut = (from: number, lines: string[]) => {
    if (from === words.length) { result.push(lines); return }
    if (lines.length === 4) return
    for (let to = from + 1; to <= words.length; to += 1) cut(to, [...lines, words.slice(from, to).join(' ')])
  }
  if (words.length) cut(0, [])
  return result
}

/** Medidas reais da linha no corpo 100: largura, altura acima e abaixo da linha de base. */
export type LineMetrics = { w: number; asc: number; desc: number }
/** `x` e `baseline` em pixels da thumb. */
export type ThumbLine = { text: string; font: ThumbFontId; fontSize: number; x: number; baseline: number; width: number; /** Tinta acima e abaixo da linha de base. */ asc: number; desc: number; parts: ThumbLinePart[] }
export type ThumbLinePart = { text: string; accent: boolean }
export type ThumbTextPlacement = {
  zone: ThumbZone; align: 'left' | 'center' | 'right'; lines: ThumbLine[]; box: Box
  /** Assinatura, com o fio que completa a largura do bloco. `corner`: solta no canto, com o próprio fundo. */
  kicker: { corner?: Box; text: string; fontSize: number; x: number; baseline: number; width: number; rules: Array<{ x: number; w: number }>; pill: { x: number; y: number; w: number; h: number } | null } | null
}
const letters = (value: string) => value.replace(/[^\p{L}\p{N}]/gu, '').length
const LINKS = /^(pra|por|que|com|sem|dos|das|nos|nas|uma|the|and|for|del|los|las|una|con|der|die|und)$/i
/** Palavrinha de ligação ("e", "on", "pra") sozinha na linha. */
const isLoose = (line: string, lines: readonly string[]) => lines.length > 1 && (letters(line) <= 2 || LINKS.test(line))
/** Quebra feia pesa contra, sem proibir: palavrinha sozinha na linha ou pendurada no fim dela. */
const breakPenalty = (lines: readonly string[]) =>
  (lines.some(l => isLoose(l, lines)) ? 0.35 : 1)
  * (lines.slice(0, -1).some(l => l.includes(' ') && letters(l.split(' ').at(-1)!) <= 2) ? 0.85 : 1)
  // "GO DOWN THAT / HILL": uma linha comprida e uma palavra órfã embaixo.
  * (lines.length > 1 && letters(lines.at(-1)!) * 2 < Math.max(...lines.map(letters)) ? 0.6 : 1)
const plain = (value: string) => value.normalize('NFC').toLocaleLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim()
/** Divide as linhas entre a cor da manchete e a de destaque. Sem indicação válida, destaca o fim da frase. */
export function accentParts(lines: readonly string[], emphasis: string): ThumbLinePart[][] {
  const words = lines.flatMap(l => l.split(' ')), keys = words.map(plain), wanted = plain(emphasis).split(' ').filter(Boolean)
  let from = wanted.length && wanted.length < words.length ? keys.findIndex((_, i) => wanted.every((w, j) => keys[i + j] === w)) : -1, to = from + wanted.length
  if (from < 0) { to = words.length; from = words.length < 2 ? to : lines.length > 1 ? to - lines.at(-1)!.split(' ').length : to - 1 }
  let at = 0
  return lines.map(line => line.split(' ').reduce<ThumbLinePart[]>((parts, word, i, all) => {
    const accent = at >= from && at < to, last = parts.at(-1), piece = word + (i < all.length - 1 ? ' ' : '')
    at += 1
    if (last?.accent === accent) last.text += piece
    else parts.push({ text: piece, accent })
    return parts
  }, []))
}

/** Folga da etiqueta em volta da linha, em frações do corpo. */
export const LABEL_PAD = 0.15
const KICKER = { min: 24, max: 34, gap: 24, cap: 0.7 } as const
/** Em um bloco, nenhuma linha passa deste múltiplo da menor: "BE" sozinho não vira a manchete. */
const MAX_LINE_RATIO = 2.1
/**
 * Escolhe zona, quebra e corpo da manchete e devolve a posição exata de cada linha.
 * A zona pedida vale enquanto a manchete continua grande nela; senão vence a posição em que ela fica maior.
 * Devolve null quando nenhuma posição serve sem cobrir um rosto: a fotografia precisa ser trocada.
 */
export function placeThumbText(input: ThumbTextInput): ThumbTextPlacement | null {
  // Rosto miúdo de plateia não tira a manchete da thumb: só cede quando não há outro lugar. O primeiro, do artista, nunca cede.
  return placeAround(input) ?? placeAround({ ...input, facesIn: zone => input.facesIn(zone).filter((f, i) => i === 0 || f.h >= CROWD_FACE) })
}
/** Altura, na thumb pronta, abaixo da qual um rosto é plateia. */
const CROWD_FACE = 0.13
type ThumbTextInput = {
  layout: Pick<ThumbLayout, 'text' | 'font' | 'zone' | 'lockup' | 'emphasis' | 'kicker'> & Partial<Pick<ThumbLayout, 'pair' | 'signature' | 'style'>>
  /** Zonas que servem à composição, da preferida à aceitável. As demais só entram se nenhuma delas servir. */
  zones?: readonly ThumbZone[]
  /** Lugar fixo da manchete em uma montagem; substitui as zonas. */
  area?: ThumbArea | null
  maxFont?: number
  /** Prefere uma ou duas linhas. */
  few?: boolean
  /** Rostos já na thumb, que mudam com o enquadramento de cada zona. */
  facesIn: (zone: ThumbZone) => readonly Box[]
  metrics: Readonly<Record<string, LineMetrics>>
  /** As mesmas linhas medidas na segunda letra. */
  pairMetrics?: Readonly<Record<string, LineMetrics>>
  /** Largura da assinatura no corpo 100. */
  kickerWidth: number
}
function placeAround(input: ThumbTextInput): ThumbTextPlacement | null {
  const { layout, metrics } = input, breaks = lineBreaks(layout.text, layout.font), signature = layout.signature ?? 'rule', maxFont = input.maxFont ?? MAX_FONT
  const cornered = signature === 'corner', label = layout.style === 'label'
  // As duas listas têm as mesmas quebras, na mesma ordem; só a caixa das letras muda.
  const pair = layout.pair && layout.pair !== layout.font ? layout.pair : null, pairBreaks = pair ? lineBreaks(layout.text, pair) : []
  const best = (zone: ThumbZone): { score: number; largest: number; placement: ThumbTextPlacement } | null => {
    const { box, align, valign } = input.area ?? THUMB_ZONES[zone], faces = input.facesIn(zone)
    let winner: ReturnType<typeof best> = null
    for (const [at, plainTexts] of breaks.entries()) for (const scale of [1, 0.9, 0.8, 0.7, 0.6]) {
      const split = accentParts(plainTexts, layout.emphasis), whole = plainTexts.length > 1 && split.every(p => p.length === 1)
      // A segunda letra só entra em linha inteira: duas letras na mesma linha brigam.
      const paired = plainTexts.map((_, i) => Boolean(pair && whole && split[i]![0]!.accent && input.pairMetrics?.[pairBreaks[at]![i]!]))
      const texts = plainTexts.map((t, i) => paired[i] ? pairBreaks[at]![i]! : t), parts = split.map((p, i) => paired[i] ? [{ text: texts[i]!, accent: true }] : p)
      const measured = texts.map((t, i) => paired[i] ? input.pairMetrics![t] : metrics[t])
      if (measured.some(m => !m || m.w <= 0)) continue
      const m = measured as LineMetrics[], width = box.w * THUMB_WIDTH * scale
      const widest = Math.max(...m.map(l => l.w)), smallest = width / widest * 100
      let sizes = m.map(l => Math.min(maxFont, layout.lockup === 'block' ? Math.min(width / l.w * 100, smallest * MAX_LINE_RATIO) : smallest))
      // Uma palavra de ligação nunca fica maior que as palavras do nome.
      const named = sizes.filter((_, i) => !isLoose(texts[i]!, texts))
      if (named.length) sizes = sizes.map((s, i) => isLoose(texts[i]!, texts) ? Math.min(s, ...named) : s)
      // Entre etiquetas cabe a borda das duas, para uma nunca cobrir a letra da outra.
      const gapAfter = (list: number[], i: number) => i >= list.length - 1 ? 0 : label ? LABEL_PAD * (list[i]! + list[i + 1]!) + 6 : Math.max(10, 0.1 * Math.min(...list))
      const inkOf = (list: number[]) => list.reduce((sum, size, i) => sum + (m[i]!.asc + m[i]!.desc) * size / 100 + gapAfter(list, i), 0)
      const tag = signature === 'pill' ? KICKER.max * 1.1 : 0
      const kickerRoom = layout.kicker && !cornered ? KICKER.gap + KICKER.max * KICKER.cap + tag + (label ? 26 : 0) : 0, room = box.h * THUMB_HEIGHT - kickerRoom
      if (inkOf(sizes) > room) { const by = room / inkOf(sizes); sizes = sizes.map(s => s * by) }
      if (Math.max(...sizes) < THUMB_MIN_FONT || Math.min(...sizes) < MIN_LINE) continue
      const widths = sizes.map((s, i) => m[i]!.w * s / 100), blockW = Math.max(...widths), ink = inkOf(sizes)
      const kickerSize = layout.kicker && !cornered ? Math.min(KICKER.max, blockW / input.kickerWidth * 100) : 0, kicked = kickerSize >= KICKER.min
      const pad = kicked && signature === 'pill' ? kickerSize * 0.55 : 0, kickerH = kicked ? KICKER.gap + kickerSize * KICKER.cap + pad * 2 + (label ? LABEL_PAD * Math.max(...sizes) : 0) : 0, above = signature === 'above'
      const height = ink + kickerH
      const left = align === 'left' ? box.x * THUMB_WIDTH : align === 'right' ? (box.x + box.w) * THUMB_WIDTH - blockW : (box.x + box.w / 2) * THUMB_WIDTH - blockW / 2
      const top = valign === 'top' ? box.y * THUMB_HEIGHT : valign === 'bottom' ? (box.y + box.h) * THUMB_HEIGHT - height : (box.y + box.h / 2) * THUMB_HEIGHT - height / 2
      const edge = label ? LABEL_PAD * Math.max(...sizes) : 0
      const place: Box = { x: (left - edge) / THUMB_WIDTH, y: (top - edge) / THUMB_HEIGHT, w: (blockW + edge * 2) / THUMB_WIDTH, h: (height + edge * 2) / THUMB_HEIGHT }
      if (faces.some(f => overlap(place, f) > 0) || overlap(place, DURATION_STAMP) > 0) continue
      const score = (input.few && texts.length > 2 ? 0.55 : 1) * Math.sqrt(blockW * ink) * Math.sqrt(Math.min(...sizes)) * breakPenalty(texts) * (whole ? (pair ? 1.6 : 1.12) : 1)
      if (winner && winner.score >= score) continue
      let y = above ? top + kickerH : top
      const lines = texts.map((text, i): ThumbLine => {
        const baseline = y + m[i]!.asc * sizes[i]! / 100
        y = baseline + m[i]!.desc * sizes[i]! / 100 + gapAfter(sizes, i)
        const free = blockW - widths[i]!, start = align === 'left' && isArabic(text) ? 'right' : align
        const x = left + (align === 'center' ? free / 2 : start === 'right' ? free : 0)
        return { text, font: paired[i] ? pair! : layout.font, fontSize: Math.round(sizes[i]! * 10) / 10, x, baseline, width: widths[i]!, asc: m[i]!.asc * sizes[i]! / 100, desc: m[i]!.desc * sizes[i]! / 100, parts: parts[i]! }
      })
      const kickerW = input.kickerWidth * kickerSize / 100, spare = blockW - kickerW, kickerY = above ? top + kickerSize * KICKER.cap : top + height - pad
      // Respiro lateral da letra grande: sem ele a assinatura parece torta em relação à manchete.
      const bearing = Math.max(...sizes) * 0.03
      const side = align === 'left' && isArabic(layout.kicker) ? 'right' : align
      const tagX = align === 'left' ? (side === 'right' ? left + spare - pad * 1.6 : left + bearing + pad * 1.6) : align === 'right' ? left + spare - pad * 1.6 : left + spare / 2
      const pill = pad ? { x: tagX - pad * 1.6, y: kickerY - kickerSize * KICKER.cap - pad, w: kickerW + pad * 3.2, h: kickerSize * KICKER.cap + pad * 2 } : null
      const kicker = !kicked ? (cornered && layout.kicker ? cornerKicker(input.kickerWidth, place, faces) : null) : pill ? { x: tagX, rules: [] } : signature === 'plain' ? { x: align === 'left' ? (side === 'right' ? left + spare - bearing : left + bearing) : align === 'right' ? left + spare - bearing : left + spare / 2, rules: [] } : align === 'left' || layout.lockup === 'stack' && align !== 'center'
        ? { x: side === 'right' ? left + spare - bearing : left + bearing, rules: spare > 60 ? [side === 'right' ? { x: left + bearing, w: spare - 22 - bearing * 2 } : { x: left + bearing + kickerW + 22, w: spare - 22 - bearing * 2 }] : [] }
        : { x: left + spare / 2, rules: spare > 120 ? [{ x: left, w: spare / 2 - 22 }, { x: left + spare / 2 + kickerW + 22, w: spare / 2 - 22 }] : [] }
      winner = { score, largest: Math.max(...sizes), placement: { zone, align, lines, box: place, kicker: kicker && { pill, text: layout.kicker, fontSize: kickerSize, baseline: kickerY, width: kickerW, ...kicker } } }
    }
    return winner
  }
  if (input.area) return best(layout.zone)?.placement ?? null
  const wanted = best(layout.zone)
  // Atravessando a thumb, a manchete já é grande na largura.
  if (wanted && wanted.largest >= THUMB_MIN_FONT * (THUMB_ZONES[layout.zone].align === 'center' ? 1 : 1.25)) return wanted.placement
  const every = Object.keys(THUMB_ZONES) as ThumbZone[], first = input.zones ?? every
  const top = (zones: readonly ThumbZone[]) => zones.flatMap(zone => best(zone) ?? []).sort((a, b) => b.score - a.score)[0]?.placement
  return top(first) ?? top(every.filter(z => !first.includes(z))) ?? null
}
/** Nome do artista solto em um canto livre de rosto e de manchete. O canto inferior direito é do selo de duração. */
function cornerKicker(width: number, title: Box, faces: readonly Box[]): Pick<NonNullable<ThumbTextPlacement['kicker']>, 'x' | 'baseline' | 'fontSize' | 'width' | 'rules' | 'corner'> | null {
  const fontSize = Math.min(30, 460 / width * 100), w = width * fontSize / 100, h = fontSize * KICKER.cap, mx = 48, my = 44
  for (const [x, y] of [[mx, my], [THUMB_WIDTH - mx - w, my], [mx, THUMB_HEIGHT - my - h]] as const) {
    const corner: Box = { x: (x - 14) / THUMB_WIDTH, y: (y - 14) / THUMB_HEIGHT, w: (w + 28) / THUMB_WIDTH, h: (h + 28) / THUMB_HEIGHT }
    if (overlap(corner, title) || faces.some(f => overlap(corner, f))) continue
    return { x, baseline: y + h, fontSize, width: w, rules: [], corner }
  }
  return null
}

/** Brilho relativo (0 a 1) sob o texto, medido na imagem já sombreada. */
export type ThumbBackdrop = { mean: number; dark: number; bright: number }
export type ThumbInk = { color: string; accentTop: string; accent: string; scrim: number }
/** Texto grande: 3:1 é o mínimo da WCAG; a manchete precisa saltar na miniatura. */
const MIN_CONTRAST = 4.5, MIN_ACCENT = 3.4
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
const toLinear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
const toSrgb = (v: number) => v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055
/** Brilho do fundo depois do véu. O navegador mistura em sRGB, não em luz linear. */
export const veiled = (backdrop: number, scrim: number, target: 0 | 1): number => toLinear(toSrgb(backdrop) * (1 - scrim) + target * scrim)
export function luminance(hex: string): number {
  const channel = (at: number) => toLinear(parseInt(hex.slice(at, at + 2), 16) / 255)
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5)
}
const LIGHT = '#F8F2E6', DARK = '#17120E', MAX_SCRIM = 0.72
const mix = (hex: string, target: number, by: number) => '#' + [1, 3, 5].map(at => Math.round(parseInt(hex.slice(at, at + 2), 16) * (1 - by) + target * by).toString(16).padStart(2, '0')).join('')
const isHex = (value: unknown): value is string => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const channels = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16))
/** Distância entre o canal mais forte e o mais fraco: cor de destaque apagada não destaca. */
const vivid = (hex: string) => { const c = channels(hex); return Math.max(...c) - Math.min(...c) >= 70 }
/** Cor do chão da manchete em `r,g,b`: o tom pedido, escurecido até a letra clara ler, ou quase branco. */
export function groundInk(ground: ThumbGround, tint: string | null): string | null {
  if (ground === 'dark') return null
  if (ground === 'light') return channels(mix(isHex(tint) ? tint : '#8A7A66', 255, 0.86)).join(',')
  if (!isHex(tint)) return null
  let ink = tint
  for (let by = 0.1; by < 0.95 && luminance(ink) > 0.075; by += 0.05) ink = mix(tint, 0, by)
  return channels(ink).join(',')
}
/**
 * Cores da manchete sobre o fundo já tratado e o reforço que ainda falta para ler no trecho mais difícil.
 * A cor pedida é clareada ou escurecida até ler, sem trocar de matiz. Sem cor viva, a manchete sai de uma cor só.
 */
export function thumbInk(backdrop: ThumbBackdrop, suggested: string | null, ground: ThumbGround = 'dark'): ThumbInk {
  const light = ground === 'light', color = light ? DARK : LIGHT, toward = light ? 0 : 255
  const hardest = (scrim: number) => veiled(light ? backdrop.dark : backdrop.bright, scrim, light ? 1 : 0)
  const reads = (hex: string, scrim: number, min: number) => contrast(luminance(hex), hardest(scrim)) >= min
  let scrim = 0
  while (scrim < MAX_SCRIM && !reads(color, scrim, MIN_CONTRAST)) scrim += 0.02
  let accent = isHex(suggested) && vivid(suggested) ? suggested : color
  if (accent !== color) {
    const wanted = accent
    // Primeiro um pouco mais de fundo, que mantém a cor intacta; depois a própria cor cede.
    while (scrim < 0.5 && !reads(accent, scrim, MIN_ACCENT)) scrim += 0.02
    for (let by = 0.05; by <= 0.6 && !reads(accent, scrim, MIN_ACCENT); by += 0.05) accent = mix(wanted, toward, by)
    if (!reads(accent, scrim, MIN_ACCENT)) accent = color
  }
  return { color, accentTop: accent === color ? color : mix(accent, toward, light ? 0.18 : 0.28), accent, scrim: Math.round(Math.min(MAX_SCRIM, scrim) * 100) / 100 }
}
/** Letra clara ou escura, a que ler com menos reforço sobre a própria foto. No empate vence a clara. */
export function freeInk(backdrop: ThumbBackdrop, suggested: string | null): { ink: ThumbInk; ground: ThumbGround } {
  const light = thumbInk(backdrop, suggested, 'dark'), dark = thumbInk(backdrop, suggested, 'light')
  return dark.scrim + 0.08 < light.scrim ? { ink: dark, ground: 'light' } : { ink: light, ground: 'dark' }
}
/** Papel da montagem em `r,g,b`: claro, na cor pedida ou quase preto, sempre com um pouco da cor da foto. */
export const paperInk = (ground: ThumbGround, tint: string | null): string => {
  const base = isHex(tint) ? tint : '#8A6A48'
  // Papel escuro ainda é papel: um tom que já nasce quase preto é clareado antes.
  if (ground === 'dark') return channels(mix(luminance(base) < 0.06 ? mix(base, 255, 0.3) : base, 0, 0.72)).join(',')
  // Papel claro é envelhecido, no tom da foto: branco puro parece slide.
  if (ground === 'light') return channels(mix(base, 255, 0.72)).map((v, i) => Math.round(v * 0.6 + [240, 226, 200][i]! * 0.4)).join(',')
  return groundInk(ground, base)!
}
/** Letra da etiqueta colorida: a que mais contrasta com ela. */
export const onAccent = (accent: string) => contrast(luminance(accent), luminance(DARK)) >= contrast(luminance(accent), luminance('#FFFFFF')) ? DARK : '#FFFFFF'

/** Resumo do desenho de uma thumb, para as próximas não repetirem a mesma cara em nenhum canal. */
export type ThumbLook = Pick<ThumbLayout, 'model' | 'style' | 'finish' | 'font' | 'pair' | 'accent' | 'ground' | 'zone' | 'signature'>
export const lookOf = ({ model, style, finish, font, pair, accent, ground, zone, signature }: ThumbLayout): ThumbLook => ({ model, style, finish, font, pair, accent, ground, zone, signature })
const hue = (hex: string | null): number | null => {
  if (!isHex(hex) || !vivid(hex)) return null
  const [r, g, b] = channels(hex) as [number, number, number], max = Math.max(r, g, b), d = max - Math.min(r, g, b)
  return ((max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d) * 60 + 360) % 360
}
/** Duas cores que o público lê como a mesma. */
export const sameHue = (a: string | null, b: string | null): boolean => {
  const x = hue(a), y = hue(b)
  return x !== null && y !== null && Math.min(Math.abs(x - y), 360 - Math.abs(x - y)) < 24
}
/** Quantas thumbs anteriores, de qualquer canal, bloqueiam a mesma letra, e quantas bloqueiam a mesma cor e o mesmo acabamento. */
const FONT_REST = 6, FINISH_REST = 2
/**
 * Garante a variedade que o pedido à IA só recomenda. `recent` traz as últimas thumbs de todos os canais, da mais antiga
 * para a mais nova; `siblings`, as outras propostas da mesma música.
 */
export function varyLayouts(layouts: ReadonlyArray<readonly [string, ThumbLayout]>, fonts: readonly ThumbFontId[], recent: readonly ThumbLook[], siblings: readonly ThumbLook[] = []): Record<string, ThumbLayout> {
  const done: ThumbLook[] = [...siblings], rested = recent.slice(-FONT_REST), last = recent.slice(-FINISH_REST)
  /** Mantém a escolha da IA enquanto ela é novidade; senão pega a próxima opção que ainda não apareceu. */
  const turn = <T>(wanted: T, options: readonly T[], of: (l: ThumbLook) => T): T => {
    const used = [...done, ...last].map(of)
    return used.includes(wanted) ? options.find(o => !used.includes(o)) ?? (done.map(of).includes(wanted) ? options.find(o => !done.map(of).includes(o)) : undefined) ?? wanted : wanted
  }
  return Object.fromEntries(layouts.map(([id, wanted]) => {
    const layout = { ...wanted }, model = thumbModel(layout.model)
    if (layout.font !== 'arabic-bold') {
      const pool = [...fonts, ...THUMB_FONTS.map(f => f.id)].filter(f => f !== 'arabic-bold' && f !== layout.pair && !(THUMB_PAIRS as readonly string[]).includes(f))
      const sibling = (f: ThumbFontId) => done.some(d => d.font === f), seen = (f: ThumbFontId) => sibling(f) || rested.some(r => r.font === f)
      if (seen(layout.font)) layout.font = pool.find(f => !seen(f)) ?? (sibling(layout.font) ? pool.find(f => !sibling(f)) : undefined) ?? layout.font
    }
    layout.finish = turn(layout.finish, model.finishes, l => l.finish)
    layout.signature = turn(layout.signature, THUMB_SIGNATURES, l => l.signature)
    layout.style = turn(layout.style, model.styles, l => l.style)
    // Cor repetida: a manchete fica de uma cor só, que também é um modelo de capa. A etiqueta precisa da cor.
    if (layout.style !== 'label' && [...done, ...last].some(d => sameHue(d.accent, layout.accent))) layout.accent = null
    // Sobre papel, junto de etiquetas ou sem cor de destaque, a assinatura em etiqueta parece botão de site.
    if (layout.signature === 'pill' && (layout.style === 'label' || model.scene || !layout.accent)) layout.signature = turn('plain', THUMB_SIGNATURES.filter(v => v !== 'pill'), l => l.signature)
    layout.variant = recent.filter(r => r.model === layout.model).length
    done.push(layout)
    return [id, layout]
  }))
}

const boxProperties = Object.fromEntries(['x', 'y', 'w', 'h'].map(k => [k, { type: 'number' }]))
const layoutItem = (model: ThumbModelId | undefined) => ({
  type: 'object', additionalProperties: false,
  required: ['font', 'pair', 'zone', 'lockup', 'style', 'emphasis', 'accent', 'ground', 'tint', 'signature', 'worn', 'faces', 'extra_faces', 'finish'],
  properties: {
    font: { type: 'string', enum: THUMB_FONTS.map(f => f.id) },
    // Opção vazia no enum faz o Antigravity recusar o pedido inteiro.
    pair: { type: 'string', enum: ['none', ...THUMB_PAIRS], description: 'Segunda letra, só para a palavra de destaque, como "DEUS de obras COMPLETAS". none para uma letra só' },
    zone: { type: 'string', enum: [...thumbModel(model).zones], description: 'Onde a manchete entra: a área mais calma desta foto entre as que servem à composição' },
    style: { type: 'string', enum: [...thumbModel(model).styles], description: 'solid: letra cheia. outline: linhas vazadas em contorno, com a de destaque cheia. label: cada linha em uma etiqueta colada. echo: letra com uma segunda impressão deslocada, como cartaz antigo' },
    lockup: { type: 'string', enum: [...THUMB_LOCKUPS], description: 'block: linhas de tamanhos diferentes com a mesma largura, como cartaz. stack: linhas do mesmo tamanho' },
    emphasis: { type: 'string', description: 'A palavra, ou as palavras seguidas, da manchete que recebem a cor de destaque' },
    accent: { type: 'string', description: 'Cor de destaque viva em #RRGGBB, tirada da luz, da roupa ou do cenário da foto. Vazio para manchete toda de uma cor' },
    ground: { type: 'string', enum: [...THUMB_GROUNDS], description: 'Fundo da manchete ou papel da montagem. dark: escuro. color: cor viva (tint). light: claro com letra escura' },
    tint: { type: 'string', description: 'Cor do papel, da moldura ou da foto em uma cor só, em #RRGGBB, tirada da foto. Sempre preenchida' },
    signature: { type: 'string', enum: [...THUMB_SIGNATURES], description: 'Nome do artista. rule: embaixo, com fio. pill: em etiqueta colorida. above: acima da manchete. plain: embaixo, sem enfeite. corner: solto em um canto da imagem' },
    worn: { type: 'boolean', description: 'true para letra com leve desgaste de impressão, quando o gênero pede' },
    faces: { type: 'array', description: 'Todos os rostos visíveis, o do artista sempre primeiro, com cabelo e queixo, em frações de 0 a 1 da fotografia inteira', items: { type: 'object', additionalProperties: false, required: ['x', 'y', 'w', 'h'], properties: boxProperties } },
    extra_faces: { type: 'array', description: 'Rostos nas outras fotos da mesma montagem; photo é 1 para a primeira foto extra. Vazio sem foto extra', items: { type: 'object', additionalProperties: false, required: ['photo', 'x', 'y', 'w', 'h'], properties: { photo: { type: 'integer' }, ...boxProperties } } },
    finish: { type: 'string', enum: [...thumbModel(model).finishes], description: 'natural: a luz da foto, quase sem tratamento. film: película, cor contida e grão. punch: contraste e cor de show. mono: a foto inteira em uma cor só (tint). bw: preto e branco' },
  },
})
export type ThumbLayoutTarget = { id: string; model?: ThumbModelId }
export const thumbLayoutSchema = (targets: readonly ThumbLayoutTarget[]) => ({ type: 'object', additionalProperties: false, required: targets.map(t => t.id), properties: Object.fromEntries(targets.map(t => [t.id, layoutItem(t.model)])) })
const describeLook = (l: ThumbLook) => `${thumbModel(l.model).label}: ${l.font}${l.pair ? ` + ${l.pair}` : ''}, ${l.accent ?? 'uma cor só'}, ${l.style}, ${l.finish}, assinatura ${l.signature}`
export function buildThumbLayoutPrompt(input: { guide: string; photos: ReadonlyArray<ThumbLayoutTarget & { concept: string; lettering: string; extras?: number; problem?: string }>; hasNiche: boolean; recent?: readonly ThumbLook[] }): string {
  let at = 0
  const listed = input.photos.map(p => {
    const model = thumbModel(p.model), number = at + 1, extras = p.extras ?? 0
    at += 1 + extras
    return `${number}. ${p.id}, composição "${model.label}" (${model.idea}) ${p.concept} Manchete: "${p.lettering}".${extras ? ` As ${extras === 1 ? 'imagem seguinte é a outra foto' : `${extras} imagens seguintes são as outras fotos`} da mesma montagem.` : ''}${p.problem ? ` A versão anterior foi reprovada: ${p.problem}` : ''}`
  })
  return [
    'Você é o designer de thumbnails de uma gravadora. Cada fotografia abaixo tem a sua própria composição e vira uma thumbnail de YouTube com manchete e a assinatura do artista. Um programa desenha a partir das suas decisões. Responda somente com o JSON pedido.',
    input.guide,
    'FOTOGRAFIAS ANEXADAS, nesta ordem:\n' + listed.join('\n'),
    input.hasNiche ? 'A última imagem é a folha de thumbnails de canais reais: primeiro as do nicho, por fim modelos de outros gêneros. Repare como cada uma resolve letra, cor e espaço de um jeito próprio. Chegue nesse acabamento sem copiar nenhuma.' : '',
    `CATÁLOGO DE FONTES:\n${THUMB_FONTS.map(f => `- ${f.id}: ${f.character}`).join('\n')}`,
    [
      'REGRAS:',
      '- Desenhe cada thumb como se fosse a única: a letra, a cor e o acabamento nascem desta foto, desta letra de música e desta composição.',
      '- A manchete é lida em meio segundo no celular. Ela serve à foto: em plano aberto pode ser menor e deixar o lugar respirar; em cartaz, toma tudo.',
      '- Marque todos os rostos com folga, incluindo o cabelo, começando pelo do artista da música, mesmo que outro apareça maior: o corte é feito nele. O programa nunca escreve sobre um rosto. Pessoa de costas ou silhueta pequena também entra em faces, para não ficar coberta. Em plano aberto, marque o corpo inteiro do artista, da cabeça aos pés. Na composição sem ninguém, o primeiro item de faces é o objeto que conta a história, inteiro: a letra nunca passa por cima dele.',
      '- zone: a área mais calma da foto, longe daquilo que ela mostra.',
      '- emphasis: a palavra que carrega a emoção da frase. Nunca um artigo, nunca a manchete inteira.',
      '- pair: manuscrita, pincelada ou serifa em itálico na palavra de emoção, só quando isso acrescenta. Na dúvida, none.',
      '- accent: nasce da foto e da emoção. Dourado e amarelo são o clichê do gênero: só quando a própria foto pede. Vazio também é um modelo forte.',
      '- finish: respeite a luz que a foto já tem. Foto documental, antiga ou de natureza pede natural ou film.',
      '- As propostas parecem trabalhos de três designers diferentes: não repita fonte, cor, estilo, acabamento nem assinatura.',
      input.recent?.length ? `- Últimas thumbs de todos os canais. Fuja destas combinações:\n${input.recent.map(l => `  - ${describeLook(l)}`).join('\n')}` : '',
    ].filter(Boolean).join('\n'),
  ].filter(Boolean).join('\n\n')
}
export function readThumbLayout(raw: unknown, words: { lettering: string; kicker: string; model?: ThumbModelId; extras?: number }, fallbackFont: ThumbFontId): ThumbLayout {
  const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, hex = (value: unknown) => typeof value === 'string' && isHex(value.trim()) ? value.trim() : null
  const model = thumbModel(words.model), font = fontFor(words.lettering, isThumbFont(item.font) ? item.font : fallbackFont), accent = hex(item.accent), tint = hex(item.tint) ?? accent
  const ground = THUMB_GROUNDS.find(g => g === item.ground) ?? 'dark'
  const others = (Array.isArray(item.extra_faces) ? item.extra_faces : []) as Array<Record<string, unknown> | null>
  return {
    model: model.id as ThumbModelId, variant: 0,
    style: model.styles.find(v => v === item.style) ?? model.styles[0]!, finish: model.finishes.find(v => v === item.finish) ?? model.finishes[0]!,
    // A grafia é sempre a da direção: a IA do layout só decide o desenho.
    text: words.lettering, kicker: words.kicker.toLocaleUpperCase(),
    font, pair: font === 'arabic-bold' ? null : THUMB_PAIRS.find(p => p === item.pair && p !== font) ?? null, zone: model.zones.find(z => z === item.zone) ?? model.zones[0]!,
    lockup: item.lockup === 'stack' ? 'stack' : 'block', emphasis: typeof item.emphasis === 'string' ? item.emphasis.trim().slice(0, 80) : '',
    faces: readBoxes(item.faces), extraFaces: Array.from({ length: words.extras ?? 0 }, (_, i) => readBoxes(others.filter(f => f?.photo === i + 1))),
    accent, ground: tint || ground === 'light' ? ground : 'dark', tint,
    signature: THUMB_SIGNATURES.find(v => v === item.signature) ?? 'plain', worn: item.worn === true,
  }
}
