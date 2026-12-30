/** Tipografia das thumbnails: catálogo de fontes e posição do texto, calculada sem IA. */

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
} as const satisfies Record<string, { box: Box; align: 'left' | 'center' | 'right'; valign: 'top' | 'middle' | 'bottom' }>
export type ThumbZone = keyof typeof THUMB_ZONES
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
export const THUMB_GRADES = ['natural', 'warm', 'cool', 'bw'] as const
export type ThumbGrade = (typeof THUMB_GRADES)[number]
/** O chão da manchete: sombra, banho de cor da própria thumb ou claridade com letra escura. */
export const THUMB_GROUNDS = ['dark', 'color', 'light'] as const
export type ThumbGround = (typeof THUMB_GROUNDS)[number]
/** Assinatura: com fio, em etiqueta colorida ou acima da manchete. */
export const THUMB_SIGNATURES = ['rule', 'pill', 'above'] as const
export type ThumbSignature = (typeof THUMB_SIGNATURES)[number]
export type ThumbLayout = {
  text: string; font: ThumbFontId; zone: ThumbZone; lockup: ThumbLockup
  /** Palavras da manchete que recebem a cor de destaque. */
  emphasis: string
  /** Assinatura sob a manchete: o nome do artista. */
  kicker: string
  /** Rostos na fotografia inteira. O texto nunca os cobre. */
  faces: Box[]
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
  grade: ThumbGrade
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
  const main = [...faces].sort((a, b) => area(b) - area(a))[0]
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
export type ThumbLine = { text: string; font: ThumbFontId; fontSize: number; x: number; baseline: number; width: number; parts: ThumbLinePart[] }
export type ThumbLinePart = { text: string; accent: boolean }
export type ThumbTextPlacement = {
  zone: ThumbZone; align: 'left' | 'center' | 'right'; lines: ThumbLine[]; box: Box
  /** Assinatura, com o fio que completa a largura do bloco. */
  kicker: { text: string; fontSize: number; x: number; baseline: number; width: number; rules: Array<{ x: number; w: number }>; pill: { x: number; y: number; w: number; h: number } | null } | null
}
const letters = (value: string) => value.replace(/[^\p{L}\p{N}]/gu, '').length
const LINKS = /^(pra|por|que|com|sem|dos|das|nos|nas|uma|the|and|for|del|los|las|una|con|der|die|und)$/i
/** Palavrinha de ligação ("e", "on", "pra") sozinha na linha. */
const isLoose = (line: string, lines: readonly string[]) => lines.length > 1 && (letters(line) <= 2 || LINKS.test(line))
/** Quebra feia pesa contra, sem proibir: palavrinha sozinha na linha ou pendurada no fim dela. */
const breakPenalty = (lines: readonly string[]) =>
  (lines.some(l => isLoose(l, lines)) ? 0.35 : 1)
  * (lines.slice(0, -1).some(l => l.includes(' ') && letters(l.split(' ').at(-1)!) <= 2) ? 0.85 : 1)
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

const KICKER = { min: 24, max: 34, gap: 24, cap: 0.7 } as const
/** Em um bloco, nenhuma linha passa deste múltiplo da menor: "BE" sozinho não vira a manchete. */
const MAX_LINE_RATIO = 2.1
/**
 * Escolhe zona, quebra e corpo da manchete e devolve a posição exata de cada linha.
 * A zona pedida vale enquanto a manchete continua grande nela; senão vence a posição em que ela fica maior.
 * Devolve null quando nenhuma posição serve sem cobrir um rosto: a fotografia precisa ser trocada.
 */
export function placeThumbText(input: {
  layout: Pick<ThumbLayout, 'text' | 'font' | 'zone' | 'lockup' | 'emphasis' | 'kicker'> & Partial<Pick<ThumbLayout, 'pair' | 'signature'>>
  /** Rostos já na thumb, que mudam com o enquadramento de cada zona. */
  facesIn: (zone: ThumbZone) => readonly Box[]
  metrics: Readonly<Record<string, LineMetrics>>
  /** As mesmas linhas medidas na segunda letra. */
  pairMetrics?: Readonly<Record<string, LineMetrics>>
  /** Largura da assinatura no corpo 100. */
  kickerWidth: number
}): ThumbTextPlacement | null {
  const { layout, metrics } = input, breaks = lineBreaks(layout.text, layout.font), signature = layout.signature ?? 'rule'
  // As duas listas têm as mesmas quebras, na mesma ordem; só a caixa das letras muda.
  const pair = layout.pair && layout.pair !== layout.font ? layout.pair : null, pairBreaks = pair ? lineBreaks(layout.text, pair) : []
  const best = (zone: ThumbZone): { score: number; largest: number; placement: ThumbTextPlacement } | null => {
    const { box, align, valign } = THUMB_ZONES[zone], faces = input.facesIn(zone)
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
      let sizes = m.map(l => Math.min(MAX_FONT, layout.lockup === 'block' ? Math.min(width / l.w * 100, smallest * MAX_LINE_RATIO) : smallest))
      // Uma palavra de ligação nunca fica maior que as palavras do nome.
      const named = sizes.filter((_, i) => !isLoose(texts[i]!, texts))
      if (named.length) sizes = sizes.map((s, i) => isLoose(texts[i]!, texts) ? Math.min(s, ...named) : s)
      const gapOf = (list: number[]) => Math.max(10, 0.1 * Math.min(...list))
      const inkOf = (list: number[]) => list.reduce((sum, size, i) => sum + (m[i]!.asc + m[i]!.desc) * size / 100, 0) + gapOf(list) * (list.length - 1)
      const tag = signature === 'pill' ? KICKER.max * 1.1 : 0
      const kickerRoom = layout.kicker ? KICKER.gap + KICKER.max * KICKER.cap + tag : 0, room = box.h * THUMB_HEIGHT - kickerRoom
      if (inkOf(sizes) > room) { const by = room / inkOf(sizes); sizes = sizes.map(s => s * by) }
      if (Math.max(...sizes) < THUMB_MIN_FONT || Math.min(...sizes) < MIN_LINE) continue
      const widths = sizes.map((s, i) => m[i]!.w * s / 100), blockW = Math.max(...widths), ink = inkOf(sizes), gap = gapOf(sizes)
      const kickerSize = layout.kicker ? Math.min(KICKER.max, blockW / input.kickerWidth * 100) : 0, kicked = kickerSize >= KICKER.min
      const pad = kicked && signature === 'pill' ? kickerSize * 0.55 : 0, kickerH = kicked ? KICKER.gap + kickerSize * KICKER.cap + pad * 2 : 0, above = signature === 'above'
      const height = ink + kickerH
      const left = align === 'left' ? box.x * THUMB_WIDTH : align === 'right' ? (box.x + box.w) * THUMB_WIDTH - blockW : (box.x + box.w / 2) * THUMB_WIDTH - blockW / 2
      const top = valign === 'top' ? box.y * THUMB_HEIGHT : valign === 'bottom' ? (box.y + box.h) * THUMB_HEIGHT - height : (box.y + box.h / 2) * THUMB_HEIGHT - height / 2
      const place: Box = { x: left / THUMB_WIDTH, y: top / THUMB_HEIGHT, w: blockW / THUMB_WIDTH, h: height / THUMB_HEIGHT }
      if (faces.some(f => overlap(place, f) > 0) || overlap(place, DURATION_STAMP) > 0) continue
      const score = Math.sqrt(blockW * ink) * Math.sqrt(Math.min(...sizes)) * breakPenalty(texts) * (whole ? (pair ? 1.6 : 1.12) : 1)
      if (winner && winner.score >= score) continue
      let y = above ? top + kickerH : top
      const lines = texts.map((text, i): ThumbLine => {
        const baseline = y + m[i]!.asc * sizes[i]! / 100
        y = baseline + m[i]!.desc * sizes[i]! / 100 + gap
        // No bloco, a linha que não alcança a largura fica centrada entre as outras.
        const free = blockW - widths[i]!, start = align === 'left' && isArabic(text) ? 'right' : align
        const x = left + (layout.lockup === 'block' || align === 'center' ? free / 2 : start === 'right' ? free : 0)
        return { text, font: paired[i] ? pair! : layout.font, fontSize: Math.round(sizes[i]! * 10) / 10, x, baseline, width: widths[i]!, parts: parts[i]! }
      })
      const kickerW = input.kickerWidth * kickerSize / 100, spare = blockW - kickerW, kickerY = above ? top + kickerSize * KICKER.cap : top + height - pad
      // Respiro lateral da letra grande: sem ele a assinatura parece torta em relação à manchete.
      const bearing = Math.max(...sizes) * 0.03
      const side = align === 'left' && isArabic(layout.kicker) ? 'right' : align
      const tagX = align === 'left' ? (side === 'right' ? left + spare - pad * 1.6 : left + bearing + pad * 1.6) : align === 'right' ? left + spare - pad * 1.6 : left + spare / 2
      const pill = pad ? { x: tagX - pad * 1.6, y: kickerY - kickerSize * KICKER.cap - pad, w: kickerW + pad * 3.2, h: kickerSize * KICKER.cap + pad * 2 } : null
      const kicker = !kicked ? null : pill ? { x: tagX, rules: [] } : align === 'left' || layout.lockup === 'stack' && align !== 'center'
        ? { x: side === 'right' ? left + spare - bearing : left + bearing, rules: spare > 60 ? [side === 'right' ? { x: left + bearing, w: spare - 22 - bearing * 2 } : { x: left + bearing + kickerW + 22, w: spare - 22 - bearing * 2 }] : [] }
        : { x: left + spare / 2, rules: spare > 120 ? [{ x: left, w: spare / 2 - 22 }, { x: left + spare / 2 + kickerW + 22, w: spare / 2 - 22 }] : [] }
      winner = { score, largest: Math.max(...sizes), placement: { zone, align, lines, box: place, kicker: kicker && { ...kicker, pill, text: layout.kicker, fontSize: kickerSize, baseline: kickerY, width: kickerW } } }
    }
    return winner
  }
  const wanted = best(layout.zone)
  // Atravessando a thumb, a manchete já é grande na largura.
  if (wanted && wanted.largest >= THUMB_MIN_FONT * (THUMB_ZONES[layout.zone].align === 'center' ? 1 : 1.25)) return wanted.placement
  const all = (Object.keys(THUMB_ZONES) as ThumbZone[]).flatMap(zone => best(zone) ?? []).sort((a, b) => b.score - a.score)
  return all[0]?.placement ?? null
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
  if (ground === 'dark' || !isHex(tint)) return null
  let ink = tint
  if (ground === 'light') ink = mix(tint, 255, 0.86)
  else for (let by = 0.1; by < 0.95 && luminance(ink) > 0.075; by += 0.05) ink = mix(tint, 0, by)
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
/** Letra da etiqueta colorida: a que mais contrasta com ela. */
export const onAccent = (accent: string) => contrast(luminance(accent), luminance(DARK)) >= contrast(luminance(accent), luminance('#FFFFFF')) ? DARK : '#FFFFFF'

/** Resumo do desenho de uma thumb, para as próximas do artista não repetirem a mesma cara. */
export type ThumbLook = { font: ThumbFontId; pair: ThumbFontId | null; accent: string | null; ground: ThumbGround; zone: ThumbZone }
export const lookOf = ({ font, pair, accent, ground, zone }: ThumbLayout): ThumbLook => ({ font, pair, accent, ground, zone })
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
/**
 * Garante a variedade que o pedido à IA só recomenda. Entre as propostas, letra e cor não se repetem;
 * em relação aos últimos lançamentos do artista, a mesma dupla de letra e cor não volta.
 */
export function varyLayouts(layouts: ReadonlyArray<readonly [string, ThumbLayout]>, fonts: readonly ThumbFontId[], recent: readonly ThumbLook[], siblings: readonly ThumbLook[] = []): Record<string, ThumbLayout> {
  const done: ThumbLook[] = [...siblings], arabic = (l: ThumbLayout) => l.font === 'arabic-bold'
  return Object.fromEntries(layouts.map(([id, wanted]) => {
    const layout = { ...wanted }
    const taken = (font: ThumbFontId) => done.some(d => d.font === font) || recent.some(r => r.font === font && sameHue(r.accent, layout.accent))
    if (!arabic(layout) && taken(layout.font)) {
      const free = [...fonts, ...THUMB_FONTS.map(f => f.id)].find(f => f !== 'arabic-bold' && f !== layout.pair && !(THUMB_PAIRS as readonly string[]).includes(f) && !taken(f))
      if (free) layout.font = free
    }
    // Cor repetida na mesma leva: a manchete fica de uma cor só, que também é um modelo de capa.
    if (done.some(d => sameHue(d.accent, layout.accent))) layout.accent = null
    done.push(layout)
    return [id, layout]
  }))
}

const layoutItem = {
  type: 'object', additionalProperties: false,
  required: ['font', 'pair', 'zone', 'lockup', 'emphasis', 'accent', 'ground', 'tint', 'signature', 'worn', 'faces', 'grade'],
  properties: {
    font: { type: 'string', enum: THUMB_FONTS.map(f => f.id) },
    // Opção vazia no enum faz o Antigravity recusar o pedido inteiro.
    pair: { type: 'string', enum: ['none', ...THUMB_PAIRS], description: 'Segunda letra, só para a palavra de destaque, como "DEUS de obras COMPLETAS". none para uma letra só' },
    zone: { type: 'string', enum: Object.keys(THUMB_ZONES), description: 'Onde a manchete entra. left/right: ao lado do artista. bottom: título gigante no centro, sobre o corpo do artista e abaixo do rosto' },
    lockup: { type: 'string', enum: [...THUMB_LOCKUPS], description: 'block: linhas de tamanhos diferentes com a mesma largura, como cartaz. stack: linhas do mesmo tamanho' },
    emphasis: { type: 'string', description: 'A palavra, ou as palavras seguidas, da manchete que recebem a cor de destaque' },
    accent: { type: 'string', description: 'Cor de destaque viva em #RRGGBB, tirada da luz, da roupa ou do cenário da foto. Vazio para manchete toda de uma cor' },
    ground: { type: 'string', enum: [...THUMB_GROUNDS], description: 'Fundo sob a manchete. dark: sombra. color: banho de cor (tint) que toma a foto. light: claridade com letra escura' },
    tint: { type: 'string', description: 'Cor do banho ou da claridade em #RRGGBB. Vazio com ground dark' },
    signature: { type: 'string', enum: [...THUMB_SIGNATURES], description: 'Nome do artista. rule: embaixo, com fio. pill: em etiqueta colorida. above: acima da manchete' },
    worn: { type: 'boolean', description: 'true para letra com leve desgaste de impressão, quando o gênero pede' },
    faces: { type: 'array', description: 'Todos os rostos visíveis, com cabelo e queixo, em frações de 0 a 1 da fotografia inteira', items: { type: 'object', additionalProperties: false, required: ['x', 'y', 'w', 'h'], properties: Object.fromEntries(['x', 'y', 'w', 'h'].map(k => [k, { type: 'number' }])) } },
    grade: { type: 'string', enum: [...THUMB_GRADES], description: 'Tratamento de cor da foto. bw só quando preto e branco pertence ao artista' },
  },
}
export const thumbLayoutSchema = (ids: readonly string[]) => ({ type: 'object', additionalProperties: false, required: [...ids], properties: Object.fromEntries(ids.map(id => [id, layoutItem])) })
export function buildThumbLayoutPrompt(input: { guide: string; photos: ReadonlyArray<{ id: string; concept: string; lettering: string; problem?: string }>; hasNiche: boolean; recent?: readonly ThumbLook[] }): string {
  return [
    'Você é o designer de thumbnails de uma gravadora. Cada fotografia abaixo vira uma thumbnail de YouTube com manchete grande, cor de destaque e a assinatura do artista. Um programa desenha a partir das suas decisões. Responda somente com o JSON pedido.',
    input.guide,
    'FOTOGRAFIAS ANEXADAS, nesta ordem:\n' + input.photos.map((p, i) => `${i + 1}. ${p.id}: ${p.concept} Manchete: "${p.lettering}".${p.problem ? ` A versão anterior foi reprovada: ${p.problem}` : ''}`).join('\n'),
    input.hasNiche ? 'A última imagem é a folha de thumbnails de canais reais: primeiro as do nicho, por fim modelos de outros gêneros. Ela é a régua de acabamento: peso da letra, hierarquia, cor e relação entre texto e artista. Chegue nesse nível sem copiar nenhuma. Um modelo de outro gênero pode servir quando combina com a música. Parta de um modelo diferente para cada foto.' : '',
    `CATÁLOGO DE FONTES:\n${THUMB_FONTS.map(f => `- ${f.id}: ${f.character}`).join('\n')}`,
    [
      'REGRAS:',
      '- Toda thumbnail leva a manchete. Ela é lida primeiro, em meio segundo, no celular.',
      '- Olhe cada fotografia e marque todos os rostos com folga, incluindo o cabelo. O programa enquadra o maior rosto no lado oposto ao texto e nunca escreve sobre um rosto.',
      '- zone: left ou right com o artista grande do outro lado; bottom para título gigante atravessando a thumb, com o rosto acima. Nas três propostas, pelo menos uma usa bottom quando a foto deixa.',
      '- emphasis: a palavra que carrega a emoção da frase. Nunca um artigo, nunca a manchete inteira.',
      '- Manchete de uma palavra só: use uma fonte condensada, para ela crescer.',
      '- pair: manuscrita, pincelada ou serifa em itálico na palavra de emoção, com letra firme no resto. Use em pelo menos uma proposta.',
      '- accent: nasce da foto e da emoção da música. Dourado e amarelo são o clichê do gênero: só quando a própria foto pede. Manchete toda branca também é um modelo forte.',
      '- ground: varie entre as propostas. color funciona com luz de palco; light, com foto clara e música leve ou de esperança.',
      '- As propostas precisam parecer três capas diferentes: nenhuma repete a fonte, a cor nem o fundo da outra.',
      input.recent?.length ? `- Últimas thumbs deste artista, para não repetir a mesma combinação: ${input.recent.map(l => `${l.font}${l.pair ? ` + ${l.pair}` : ''}, ${l.accent ?? 'uma cor só'}, fundo ${l.ground}`).join('; ')}.` : '',
    ].filter(Boolean).join('\n'),
  ].filter(Boolean).join('\n\n')
}
export function readThumbLayout(raw: unknown, words: { lettering: string; kicker: string }, fallbackFont: ThumbFontId): ThumbLayout {
  const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>, hex = (value: unknown) => typeof value === 'string' && isHex(value.trim()) ? value.trim() : null
  const font = fontFor(words.lettering, isThumbFont(item.font) ? item.font : fallbackFont), accent = hex(item.accent), tint = hex(item.tint) ?? accent
  const ground = THUMB_GROUNDS.find(g => g === item.ground) ?? 'dark'
  return {
    // A grafia é sempre a da direção: a IA do layout só decide o desenho.
    text: words.lettering, kicker: words.kicker.toLocaleUpperCase(),
    font, pair: font === 'arabic-bold' ? null : THUMB_PAIRS.find(p => p === item.pair && p !== font) ?? null, zone: isThumbZone(item.zone) ? item.zone : 'left',
    lockup: item.lockup === 'stack' ? 'stack' : 'block', emphasis: typeof item.emphasis === 'string' ? item.emphasis.trim().slice(0, 80) : '',
    faces: readBoxes(item.faces), accent, ground: tint ? ground : 'dark', tint: ground === 'dark' ? null : tint,
    signature: THUMB_SIGNATURES.find(v => v === item.signature) ?? 'rule', worn: item.worn === true,
    grade: THUMB_GRADES.find(g => g === item.grade) ?? 'natural',
  }
}
