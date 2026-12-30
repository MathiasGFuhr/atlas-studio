/**
 * Composição das thumbnails: a fotografia pronta recebe a tipografia no Chromium do próprio Electron.
 * O mesmo pedido gera sempre a mesma imagem; nenhuma letra é desenhada por IA.
 */
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow } from 'electron'
import { extractBinaryImageDimensions } from '../aiStudio/referenceTransportOptimizer'
import {
  framePhotos, freeInk, groundInk, isArabic, LABEL_PAD, lineBreaks, luminance, onAccent, paperInk, placeThumbText, thumbFont, thumbInk, THUMB_HEIGHT, THUMB_WIDTH, THUMB_ZONES,
  type Box, type LineMetrics, type ThumbBackdrop, type ThumbFontId, type ThumbFraming, type ThumbInk, type ThumbLayout, type ThumbTextPlacement, type ThumbZone,
} from '../../../shared/thumbnailType'
import { thumbModel, type ThumbFinish } from '../../../shared/thumbnailModels'

const JPEG_QUALITY = 92
const SETTLE_TRIES = 60
const FONT_FILES = [
  { family: 'Thumb Archivo', file: 'archivo/Archivo-Variable.ttf', style: 'normal', weight: '100 900', stretch: '62% 125%' },
  { family: 'Thumb Archivo', file: 'archivo/Archivo-Italic-Variable.ttf', style: 'italic', weight: '100 900', stretch: '62% 125%' },
  { family: 'Thumb Instrument', file: 'instrument-serif/InstrumentSerif-Regular.ttf', style: 'normal', weight: '400', stretch: '100%' },
  { family: 'Thumb Instrument', file: 'instrument-serif/InstrumentSerif-Italic.ttf', style: 'italic', weight: '400', stretch: '100%' },
] as const

/** No instalador as fontes ficam em `resources/fonts`; no desenvolvimento, na pasta da interface. */
export function thumbnailFontFile(relative: string): string {
  const packaged = path.join(process.resourcesPath ?? '', 'fonts', relative)
  if (fs.existsSync(packaged)) return packaged
  const root = typeof app?.getAppPath === 'function' ? app.getAppPath() : process.cwd()
  return path.join(root, 'src', 'renderer', 'assets', 'fonts', relative)
}
const dataUrl = (file: string, mime: string) => `data:${mime};base64,${fs.readFileSync(file).toString('base64')}`
const imageMime = (file: string) => /\.png$/i.test(file) ? 'image/png' : /\.webp$/i.test(file) ? 'image/webp' : 'image/jpeg'

/** Letra clara de `thumbInk`. */
const LIGHT_INK = '#F8F2E6'
const escapeXml = (value: string) => value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const px = (value: number) => Math.round(value * 100) / 100

function pageHtml(photos: readonly string[]): string {
  const urls = photos.map(p => dataUrl(p, imageMime(p)))
  const faces = FONT_FILES.map(f => `@font-face{font-family:"${f.family}";src:url(${dataUrl(thumbnailFontFile(f.file), 'font/ttf')});font-style:${f.style};font-weight:${f.weight};font-stretch:${f.stretch}}`).join('\n')
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<style>${faces}
html,body{margin:0;width:${THUMB_WIDTH}px;height:${THUMB_HEIGHT}px;overflow:hidden;background:#000}
#stage,#stage>div,#art{position:absolute;inset:0}
#stage{overflow:hidden;isolation:isolate}
#stage .pane{position:absolute;overflow:hidden;isolation:isolate}
.pane i{position:absolute;inset:0}
#stage img{position:absolute;max-width:none}
#store{display:none}
#art{width:${THUMB_WIDTH}px;height:${THUMB_HEIGHT}px;font-kerning:normal;text-rendering:geometricPrecision}
</style></head><body><div id="store">${urls.map((u, i) => `<img id="photo${i}" src="${u}">`).join('')}</div><div id="stage"><div id="panes"></div><div id="glow"></div><div id="shade"></div><div id="veil"></div><div id="grain"></div></div><svg id="art" xmlns="http://www.w3.org/2000/svg"></svg></body></html>`
}
const fontCss = (font: ThumbFontId) => {
  const f = thumbFont(font)
  return `font-family:${f.family.replace(/"/g, "'")},'Thumb Archivo',sans-serif;font-weight:${f.weight};font-stretch:${f.stretch}%;font-style:${f.italic ? 'italic' : 'normal'};letter-spacing:${f.tracking}em`
}
/** A assinatura acompanha a voz da manchete: serifa com serifa, máquina com máquina. Espaço entre letras separa as ligações do árabe: ela sai sem ele. */
function kickerCss(text: string, font: ThumbFontId): string {
  if (isArabic(text)) return "font-family:'Segoe UI',Tahoma,sans-serif;font-weight:700"
  if (font === 'typewriter') return "font-family:'Courier New','Thumb Archivo',monospace;font-weight:700;letter-spacing:.06em"
  if (font === 'tall-light' || font === 'condensed-black' || font === 'poster-black') return "font-family:'Thumb Archivo',sans-serif;font-weight:750;font-stretch:75%;letter-spacing:.14em"
  if (/serif|carved|calligraphy/.test(font)) return `font-family:${thumbFont(font === 'fine-serif-italic' ? 'news-serif' : font === 'warm-serif-italic' || font === 'calligraphy' ? 'sturdy-serif' : font === 'fine-serif' ? 'news-serif' : font).family.replace(/"/g, "'")},serif;font-weight:700;letter-spacing:.16em`
  return "font-family:'Thumb Archivo',sans-serif;font-weight:700;font-stretch:112%;letter-spacing:.2em"
}
/** No árabe a linha começa na direita: o ponto de partida do texto é o fim da caixa. */
const startOf = (text: string, x: number, width: number) => isArabic(text) ? `x="${px(x + width)}" direction="rtl"` : `x="${px(x)}"`

type PhotoTone = { mean: number; r: number; g: number; b: number }
/**
 * Tratamento da fotografia. `natural` quase não mexe: foto documental com contraste e cor forçados fica com cara de IA.
 * `wash` é a camada de cor sobre a foto.
 */
export function finishCss(tone: PhotoTone, finish: ThumbFinish, tint: string | null): { filter: string; wash: string; blend: string; grain: number } {
  const target = finish === 'punch' ? 0.5 : 0.42, range = finish === 'punch' ? [0.84, 1.12] : [0.94, 1.14]
  const light = Math.min(range[1]!, Math.max(range[0]!, target / Math.max(tone.mean, 0.05))).toFixed(3)
  if (finish === 'punch') return { filter: `brightness(${light}) contrast(1.16) saturate(1.22)`, wash: 'transparent', blend: 'normal', grain: 0 }
  if (finish === 'film') return { filter: `brightness(${light}) contrast(1.04) saturate(.78) sepia(.14)`, wash: 'rgba(255,196,140,.12)', blend: 'soft-light', grain: 0.34 }
  if (finish === 'bw') return { filter: `grayscale(1) brightness(${light}) contrast(1.16)`, wash: 'transparent', blend: 'normal', grain: 0.3 }
  // Uma cor só: preto da foto no preto, luz da foto na cor pedida.
  if (finish === 'mono') return { filter: `grayscale(1) brightness(${(Number(light) * 1.3).toFixed(3)}) contrast(1.22)`, wash: brightTint(tint), blend: 'multiply', grain: 0.26 }
  return { filter: `brightness(${light}) contrast(1.05) saturate(1.02)`, wash: 'transparent', blend: 'normal', grain: 0 }
}
/** A cor da foto em uma cor só precisa ter luz: tom escuro apagaria o rosto. */
export function brightTint(tint: string | null): string {
  let rgb = [1, 3, 5].map(at => parseInt((tint ?? '#C96F3B').slice(at, at + 2), 16))
  const hex = () => '#' + rgb.map(v => Math.round(v).toString(16).padStart(2, '0')).join('')
  for (let i = 0; i < 24 && luminance(hex()) < 0.3; i += 1) rgb = rgb.map(v => v + (255 - v) * 0.06 + v * 0.05).map(v => Math.min(255, v))
  return hex()
}
/** Curva suave: sem ela o sombreado aparece como uma faixa. */
const FALL = [[0, 1], [0.3, 0.95], [0.5, 0.8], [0.66, 0.52], [0.8, 0.24], [0.92, 0.06], [1, 0]] as const
/** Sombreado do lado do texto, no tom escuro da própria foto, mais a vinheta que segura o olhar no artista. */
export function shadeCss(zone: ThumbZone, tone: PhotoTone, box: Box, gap: number, ground: string | null = null): string {
  const top = Math.max(tone.r, tone.g, tone.b, 1), ink = ground ?? [tone.r, tone.g, tone.b].map(v => Math.round(5 + 17 * (v / top) ** 4)).join(',')
  const { align } = THUMB_ZONES[zone], across = align !== 'center'
  const direction = across ? (align === 'right' ? 'to left' : 'to right') : zone === 'top' ? 'to bottom' : 'to top'
  const reach = across ? Math.min(0.86, (direction === 'to right' ? box.x + box.w : 1 - box.x) + 0.12) : Math.min(0.9, (zone === 'top' ? box.y + box.h : 1 - box.y) + 0.2)
  const strength = Math.min(0.96, 0.86 + gap)
  const side = `linear-gradient(${direction},${FALL.map(([at, share]) => `rgba(${ink},${(strength * share).toFixed(3)}) ${(at * reach * 100).toFixed(1)}%`).join(',')})`
  const floor = align === 'center' ? '' : `,linear-gradient(to top,rgba(${ink},.55),rgba(${ink},0) 26%)`
  return `${side}${floor},radial-gradient(ellipse 78% 82% at 50% 46%,rgba(0,0,0,0) 62%,rgba(0,0,0,.34) 100%)`
}
/** Sombra leve só na borda onde a letra pousa: o plano aberto continua aberto. */
export function softShadeCss(zone: ThumbZone, box: Box): string {
  const { valign, align } = THUMB_ZONES[zone]
  if (valign === 'middle') return align === 'center' ? 'none' : shadowTo(align === 'left' ? 'to right' : 'to left', (align === 'left' ? box.x + box.w : 1 - box.x) + 0.14)
  return shadowTo(valign === 'top' ? 'to bottom' : 'to top', (valign === 'top' ? box.y + box.h : 1 - box.y) + 0.16)
}
const shadowTo = (direction: string, reach: number) => `linear-gradient(${direction},${FALL.map(([at, share]) => `rgba(8,7,6,${(0.62 * share).toFixed(3)}) ${(at * Math.min(1, reach) * 100).toFixed(1)}%`).join(',')})`
/** Luz sobre o artista: separa o rosto do fundo mesmo na miniatura. */
export function glowCss(face: Box | undefined): string {
  if (!face) return 'none'
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`
  return `radial-gradient(ellipse ${percent(face.w * 1.35)} ${percent(face.h * 1.15)} at ${percent(face.x + face.w / 2)} ${percent(face.y + face.h * 0.55)},rgba(255,244,228,.46) 0%,rgba(255,244,228,.3) 45%,rgba(255,244,228,0) 100%)`
}
/** Reforço local em elipse, só quando o trecho mais claro sob a manchete ainda atrapalha. */
export function veilCss(box: Box, scrim: number, ground = '0,0,0'): string {
  if (!scrim) return 'none'
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`
  return `radial-gradient(ellipse ${percent(box.w * 0.72 + 0.12)} ${percent(box.h * 0.72 + 0.16)} at ${percent(box.x + box.w / 2)} ${percent(box.y + box.h / 2)},${FALL.map(([at, share]) => `rgba(${ground},${(scrim * share).toFixed(3)}) ${at * 100}%`).join(',')})`
}

/** Manchete, assinatura e fios como vetor: cada linha na posição exata calculada pelo Atlas. `cornerInk`: letra da assinatura solta, lida no próprio canto. */
export function lockupSvg(layout: ThumbLayout, placement: ThumbTextPlacement, ink: ThumbInk, cornerInk = ink.color): string {
  const { style } = layout, many = placement.lines.length > 1, dark = ink.color !== LIGHT_INK, offset = ink.accent === ink.color ? (dark ? 'rgba(255,255,255,.75)' : 'rgba(10,8,6,.8)') : ink.accent
  const plate = ink.accent === ink.color ? (dark ? '#17120E' : LIGHT_INK) : ink.accent
  const lines = placement.lines.map((l, i) => {
    // Coordenadas a partir da linha de base: a inclinação da letra de mão gira em torno dela.
    const hand = thumbFont(l.font).hand, stroke = hand ? hand.stroke * l.fontSize : 0, origin = isArabic(l.text) ? l.x + l.width : l.x + stroke / 2
    const accented = l.parts.some(p => p.accent), hollow = style === 'outline' && many && !accented && !hand, wire = hollow ? l.fontSize * 0.034 : stroke
    // Etiquetas alternam a cor cheia e o papel, para as linhas não virarem um bloco só.
    const tag = style === 'label' ? (accented || !many ? plate : plate === LIGHT_INK ? '#17120E' : LIGHT_INK) : null
    const text = (paint: (accent: boolean) => string, extra = '') => `<text${extra}${isArabic(l.text) ? ' direction="rtl"' : ''} xml:space="preserve" style="${fontCss(l.font)};font-size:${l.fontSize}px${wire ? `;stroke-width:${px(wire)}px;stroke-linejoin:round` : ''}">${l.parts.map(p => { const c = paint(p.accent); return `<tspan fill="${hollow ? 'none' : c}"${wire ? ` stroke="${c}"` : ''}>${escapeXml(p.text)}</tspan>` }).join('')}</text>`
    const gradient = !tag && accented ? `<linearGradient id="accent${i}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${px(-l.fontSize * 0.72)}" y2="0"><stop offset="0" stop-color="${ink.accentTop}"/><stop offset=".55" stop-color="${ink.accent}"/><stop offset="1" stop-color="${ink.accent}"/></linearGradient>` : ''
    const back = style === 'echo' ? text(() => offset, ` transform="translate(${px(l.fontSize * 0.045)} ${px(l.fontSize * 0.05)})"`) : ''
    const pad = l.fontSize * LABEL_PAD
    const board = tag ? `<rect x="${px(l.x - pad - origin)}" y="${px(-l.asc - pad)}" width="${px(l.width + pad * 2)}" height="${px(l.asc + l.desc + pad * 2)}" fill="${tag}"/>` : ''
    const tilt = tag ? ` rotate(${i % 2 ? 0.6 : -0.9})` : ''
    return `${gradient}<g transform="translate(${px(origin)} ${px(l.baseline)})${hand?.skew ? ` skewX(${-hand.skew})` : ''}${tilt}"${hand?.dry ? ' filter="url(#dry)"' : ''}>${board}${back}${text(accent => tag ? onAccent(tag) : accent ? `url(#accent${i})` : ink.color)}</g>`
  }).join('')
  const k = placement.kicker, paint = k?.corner ? cornerInk : ink.color
  const tag = k?.pill ? `<rect x="${px(k.pill.x)}" y="${px(k.pill.y)}" width="${px(k.pill.w)}" height="${px(k.pill.h)}" rx="${px(k.pill.h * 0.16)}" fill="${ink.accent}"/>` : ''
  const kicker = k ? `${tag}<text ${startOf(k.text, k.x, k.width)} y="${px(k.baseline)}" fill="${k.pill ? onAccent(ink.accent) : paint}" style="${kickerCss(k.text, layout.font)};font-size:${px(k.fontSize)}px">${escapeXml(k.text)}</text>${k.rules.map(r => `<rect x="${px(r.x)}" y="${px(k.baseline - k.fontSize * 0.36 - 1.5)}" width="${px(r.w)}" height="3" fill="${ink.accent}"/>`).join('')}` : ''
  // O desgaste é um ruído de semente fixa: o mesmo pedido gera sempre a mesma imagem.
  const worn = '<filter id="worn" x="0" y="0" width="100%" height="100%" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".09 .16" numOctaves="5" seed="11" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -14 0 0 10.9" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter>'
  // Cerdas do pincel: riscos longos no sentido do traço.
  const dry = '<filter id="dry" x="-5%" y="-20%" width="110%" height="140%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".01 .3" numOctaves="3" seed="5" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -9 0 0 6.9" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in" result="t"/><feTurbulence type="fractalNoise" baseFrequency=".04" numOctaves="2" seed="3" result="w"/><feDisplacementMap in="t" in2="w" scale="4"/></filter>'
  // Sobre papel e em etiqueta a letra é impressa: sem sombra.
  const flat = style === 'label' || Boolean(thumbModel(layout.model).scene && !['split', 'frame'].includes(thumbModel(layout.model).scene!))
  const area = 'x="0" y="0" width="100%" height="100%" filterUnits="userSpaceOnUse"'
  const shadow = flat ? '' : dark ? `<filter id="shadow" ${area}><feDropShadow dx="0" dy="0" stdDeviation="14" flood-color="#fff" flood-opacity=".4"/></filter>` : `<filter id="shadow" ${area}><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#000" flood-opacity=".45"/><feDropShadow dx="0" dy="6" stdDeviation="16" flood-color="#000" flood-opacity=".4"/></filter>`
  return `<defs>${worn}${dry}${shadow}</defs><g${flat ? '' : ' filter="url(#shadow)"'}><g${layout.worn ? ' filter="url(#worn)"' : ''}>${lines}</g>${kicker}</g>`
}

/** Fotos, papel, disco e moldura da montagem, já com o tratamento de cor. */
export function stageHtml(layout: ThumbLayout, framing: ThumbFraming, photos: ReadonlyArray<{ width: number; height: number }>, tones: readonly PhotoTone[], sources: readonly string[]): string {
  const model = thumbModel(layout.model), { scene, panes } = framing, paper = scene ? paperInk(layout.ground, layout.tint) : null
  // Rótulo na cor do papel pareceria um furo no disco.
  const seal = layout.accent && layout.accent !== layout.tint ? layout.accent : layout.ground === 'light' ? layout.tint ?? '#B5482E' : LIGHT_INK
  const disc = scene?.disc ? `<div style="position:absolute;left:${scene.disc.cx - scene.disc.r}px;top:${scene.disc.cy - scene.disc.r}px;width:${scene.disc.r * 2}px;height:${scene.disc.r * 2}px;border-radius:50%;background:radial-gradient(circle,#0c0b0a 0 2%,${seal} 2.4% 32%,#0c0b0a 33%,transparent 33.2%),conic-gradient(from 40deg,rgba(255,255,255,.2),transparent 12% 38%,rgba(255,255,255,.16) 50%,transparent 62% 88%,rgba(255,255,255,.2)),repeating-radial-gradient(circle,#131211 0 2px,#1f1d1b 2.6px 4px);box-shadow:0 14px 34px rgba(0,0,0,.45)"></div>` : ''
  const cards = panes.map(p => {
    const size = photos[p.photo]!, inner = { w: p.w - p.border * 2, h: p.h - p.border * 2 }, look = finishCss(tones[p.photo]!, layout.finish, layout.tint), { crop } = p
    const width = inner.w / crop.w, height = inner.h / crop.h, left = -crop.x * width, top = -crop.y * height, gap = Math.max(0, -crop.x, crop.x + crop.w - 1) / crop.w, seam = Math.min(110, width * 0.08)
    // A foto se dissolve no próprio reflexo: sem linha de emenda no vão.
    const place = `width:${px(width)}px;height:${px(height)}px;top:${px(top)}px`, fade = gap ? `;mask-image:linear-gradient(${left > 0 ? 'to right' : 'to left'},transparent,#000 ${px(seam)}px)` : ''
    const mirror = gap ? `<img src="${sources[p.photo]}" style="${place};left:${px(left > 0 ? left - width + seam : left + width - seam)}px;transform:scaleX(-1);filter:${look.filter} blur(5px)">` : ''
    const lifted = p.border || scene?.disc ? ';box-shadow:0 10px 30px rgba(0,0,0,.42)' : ''
    return `<div class="pane" data-size="${size.width}" style="left:${p.x}px;top:${p.y}px;width:${p.w}px;height:${p.h}px;background:${p.border ? '#F4EFE4' : '#000'};transform:rotate(${p.rotate}deg)${lifted}"><div class="pane" style="left:${p.border}px;top:${p.border}px;width:${inner.w}px;height:${inner.h}px">${mirror}<img src="${sources[p.photo]}" style="${place};left:${px(left)}px;filter:${look.filter}${fade}"><i style="background:${look.wash};mix-blend-mode:${look.blend}"></i></div></div>`
  }).join('')
  const back = model.scene === 'frame' ? layout.accent ?? layout.tint ?? '#C4452D' : paper ? `rgb(${paper})` : '#000'
  return `<div style="position:absolute;inset:0;background:${paper ? 'radial-gradient(ellipse at 30% 18%,rgba(255,255,255,.1),transparent 62%),' : ''}${back}"></div>${disc}${cards}`
}
/** Grão fixo de película ou de papel: a mesma semente dá sempre a mesma imagem. */
const grainUrl = `url("data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360"><filter id="g" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".82" numOctaves="2" seed="7"/><feColorMatrix type="saturate" values="0"/><feComponentTransfer><feFuncA type="linear" slope="0" intercept="1"/></feComponentTransfer></filter><rect width="640" height="360" filter="url(#g)"/></svg>')}")`

export type ThumbComposition = { file: string; placement: ThumbTextPlacement | null }
/** Compõe em 1280 × 720 e grava JPG. `placement` nulo significa que não houve lugar para a manchete sem cobrir um rosto. */
export async function composeThumbnail(input: { photo: string; extras?: readonly string[]; layout: ThumbLayout; target: string }): Promise<ThumbComposition> {
  const { layout, target } = input, photos = [input.photo, ...(input.extras ?? [])], model = thumbModel(layout.model)
  const sizes = photos.map(file => {
    const { width, height } = extractBinaryImageDimensions(fs.readFileSync(file))
    if (!width || !height) throw new Error('A fotografia da thumb não pôde ser lida.')
    return { width, height }
  })
  const frameIn = (zone: ThumbZone) => framePhotos(layout, sizes, zone)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const page = path.join(path.dirname(target), path.basename(target, path.extname(target)) + '.html')
  fs.writeFileSync(page, pageHtml(photos), 'utf8')
  const window = new BrowserWindow({ show: false, width: THUMB_WIDTH, height: THUMB_HEIGHT, useContentSize: true, frame: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  const run = <T>(code: string): Promise<T> => window.webContents.executeJavaScript(code) as Promise<T>
  /** Espera a pintura chegar à captura: a imagem precisa mudar em relação à anterior e depois ficar parada. */
  const settle = async (before: Buffer | null): Promise<{ image: Electron.NativeImage; pixels: Buffer }> => {
    let last: Buffer | null = null
    for (let i = 0; i < SETTLE_TRIES; i += 1) {
      await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
      const image = await window.webContents.capturePage(), pixels = image.isEmpty() ? null : image.toBitmap()
      if (pixels && last && pixels.equals(last) && !before?.equals(pixels)) return { image, pixels }
      last = pixels
      await new Promise(resolve => setTimeout(resolve, 40))
    }
    throw new Error('O Atlas não conseguiu compor a thumb.')
  }
  try {
    await window.loadFile(page)
    const sets = [layout.font, ...(layout.pair ? [layout.pair] : [])].map(id => ({ css: fontCss(id), hand: thumbFont(id).hand ?? null, lines: [...new Set(lineBreaks(layout.text, id).flat())] }))
    const measured = await run<{ metrics: Array<Record<string, LineMetrics>>; kicker: number; tones: PhotoTone[] }>(`(async()=>{
      const all=[...document.querySelectorAll('#store img')];await Promise.all([...all.map(p=>p.decode()),...[...document.fonts].map(f=>f.load())]);
      const art=document.getElementById('art'),t=document.createElementNS('http://www.w3.org/2000/svg','text');art.append(t);
      const width=(text,css)=>{t.style.cssText=css+';font-size:100px';t.textContent=text;const spacing=parseFloat(getComputedStyle(t).letterSpacing)||0;return t.getComputedTextLength()-spacing};
      const g=document.createElement('canvas').getContext('2d',{willReadFrequently:true}),metrics=[];
      for(const s of ${JSON.stringify(sets)}){const all={};metrics.push(all);for(const l of s.lines){const w=width(l,s.css),c=getComputedStyle(t);g.font=c.fontStyle+' '+c.fontWeight+' 100px '+c.fontFamily;const m=g.measureText(l);const h=s.hand,pen=h?h.stroke*100:0,asc=m.actualBoundingBoxAscent+pen/2;all[l]={w:w+pen+(h?Math.tan(h.skew*Math.PI/180)*asc:0),asc,desc:Math.max(0,m.actualBoundingBoxDescent)+pen/2}}}
      const kicker=width(${JSON.stringify(layout.kicker)},${JSON.stringify(kickerCss(layout.kicker, layout.font))});t.remove();
      g.canvas.width=64;g.canvas.height=36;const tones=all.map(p=>{g.drawImage(p,0,0,64,36);const d=g.getImageData(0,0,64,36).data,s=[0,0,0],n=d.length/4;for(let i=0;i<d.length;i+=4)for(let c=0;c<3;c++)s[c]+=d[i+c]/n;return{r:s[0],g:s[1],b:s[2],mean:(.2126*s[0]+.7152*s[1]+.0722*s[2])/255}});
      return{metrics,kicker,tones}})()`)
    const placement = placeThumbText({
      layout, metrics: measured.metrics[0]!, ...(layout.pair ? { pairMetrics: measured.metrics[1]! } : {}), kickerWidth: measured.kicker,
      facesIn: zone => frameIn(zone).faces, zones: model.zones, area: frameIn(layout.zone).scene?.area, maxFont: model.maxFont, few: model.few,
    })
    const zone = placement?.zone ?? layout.zone, framing = frameIn(zone), { scene } = framing, tone = measured.tones[0]!
    const lead = framing.panes.find(p => p.photo === 0)!.crop, gap = Math.max(0, -lead.x, lead.x + lead.w - 1) / lead.w
    // Papel e moldura não levam sombra: a letra é impressa neles.
    const shade = scene && scene.area && model.scene !== 'split' ? 'none' : model.shade, grain = finishCss(tone, layout.finish, layout.tint).grain
    const blank = await settle(null), face = layout.finish === 'punch' && !scene ? framing.faces[0] : undefined
    const sideShade = placement && shade === 'side' ? shadeCss(zone, tone, placement.box, gap, groundInk(layout.ground, layout.tint)) : 'none'
    await run(`(async()=>{const by=id=>document.getElementById(id).style,store=[...document.querySelectorAll('#store img')].map(i=>i.src),panes=document.getElementById('panes');
      panes.innerHTML=${JSON.stringify(stageHtml(layout, framing, sizes, measured.tones, photos.map((_, i) => `photo:${i}`)))}.replace(/src="photo:(\\d+)"/g,(_,i)=>'src="'+store[i]+'"');
      await Promise.all([...panes.querySelectorAll('img')].map(i=>i.decode()));
      Object.assign(by('glow'),{background:${JSON.stringify(glowCss(face))},mixBlendMode:'soft-light'});
      Object.assign(by('grain'),${JSON.stringify({ backgroundImage: grainUrl, backgroundSize: '640px 360px', mixBlendMode: 'overlay', opacity: String(scene && scene.area ? Math.max(0.22, grain) : grain) })});
      by('shade').background=${JSON.stringify(sideShade)};return true})()`)
    let shot = await settle(blank.pixels)
    if (placement) {
      const under = () => shot.image.resize({ width: THUMB_WIDTH, height: THUMB_HEIGHT }).toBitmap()
      let bitmap = under(), chosen = shade === 'side' ? { ink: thumbInk(backdropOf(bitmap, placement.box), layout.accent, layout.ground), ground: layout.ground } : freeInk(backdropOf(bitmap, placement.box), layout.accent)
      const soft = shade === 'soft' && chosen.ground === 'dark' && chosen.ink.scrim > 0 ? softShadeCss(zone, placement.box) : 'none'
      if (soft !== 'none') {
        await run(`(()=>{document.getElementById('shade').style.background=${JSON.stringify(soft)};return true})()`)
        shot = await settle(shot.pixels); bitmap = under()
        chosen = { ink: thumbInk(backdropOf(bitmap, placement.box), layout.accent), ground: 'dark' }
      }
      const { ink, ground } = chosen, corner = placement.kicker?.corner
      // A etiqueta traz o próprio fundo.
      // A assinatura solta tem o próprio reforço: o canto pode pegar uma janela clara.
      const loose = corner ? freeInk(backdropOf(bitmap, corner), null) : null
      const veil = [
        layout.style === 'label' ? 'none' : veilCss(placement.box, ink.scrim, ground === 'light' ? '255,255,255' : '0,0,0'),
        loose && corner ? veilCss(corner, loose.ink.scrim, loose.ground === 'light' ? '255,255,255' : '0,0,0') : 'none',
      ].filter(v => v !== 'none').join(',') || 'none'
      await run(`(()=>{document.getElementById('veil').style.background=${JSON.stringify(veil)};document.getElementById('art').innerHTML=${JSON.stringify(lockupSvg(layout, placement, ink, loose?.ink.color))};return true})()`)
      shot = await settle(shot.pixels)
    }
    fs.writeFileSync(target, shot.image.resize({ width: THUMB_WIDTH, height: THUMB_HEIGHT, quality: 'best' }).toJPEG(JPEG_QUALITY))
    return { file: target, placement }
  } finally {
    if (!window.isDestroyed()) window.destroy()
    fs.rmSync(page, { force: true })
  }
}

/** Brilho real sob a manchete, lido da imagem já tratada (BGRA). */
export function backdropOf(bitmap: Buffer, box: Box): ThumbBackdrop {
  const linear = (v: number) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4, values: number[] = []
  const x1 = Math.max(0, Math.floor(box.x * THUMB_WIDTH)), x2 = Math.min(THUMB_WIDTH, Math.ceil((box.x + box.w) * THUMB_WIDTH)), y1 = Math.max(0, Math.floor(box.y * THUMB_HEIGHT)), y2 = Math.min(THUMB_HEIGHT, Math.ceil((box.y + box.h) * THUMB_HEIGHT))
  for (let y = y1; y < y2; y += 5) for (let x = x1; x < x2; x += 5) {
    const at = (y * THUMB_WIDTH + x) * 4
    values.push(0.2126 * linear(bitmap[at + 2]!) + 0.7152 * linear(bitmap[at + 1]!) + 0.0722 * linear(bitmap[at]!))
  }
  values.sort((a, b) => a - b)
  return { mean: values.reduce((a, b) => a + b, 0) / values.length, dark: values[Math.floor(values.length * 0.08)]!, bright: values[Math.floor(values.length * 0.92)]! }
}
