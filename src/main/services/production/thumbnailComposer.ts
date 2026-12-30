/**
 * Composição das thumbnails: a fotografia pronta recebe a tipografia no Chromium do próprio Electron.
 * O mesmo pedido gera sempre a mesma imagem; nenhuma letra é desenhada por IA.
 */
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow } from 'electron'
import { extractBinaryImageDimensions } from '../aiStudio/referenceTransportOptimizer'
import {
  boxInCrop, groundInk, isArabic, lineBreaks, onAccent, placeThumbText, thumbCrop, thumbFont, thumbInk, THUMB_HEIGHT, THUMB_WIDTH, THUMB_ZONES,
  type Box, type LineMetrics, type ThumbBackdrop, type ThumbGrade, type ThumbFontId, type ThumbInk, type ThumbLayout, type ThumbTextPlacement, type ThumbZone,
} from '../../../shared/thumbnailType'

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

const escapeXml = (value: string) => value.replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`)
const px = (value: number) => Math.round(value * 100) / 100

function pageHtml(photo: string): string {
  const faces = FONT_FILES.map(f => `@font-face{font-family:"${f.family}";src:url(${dataUrl(thumbnailFontFile(f.file), 'font/ttf')});font-style:${f.style};font-weight:${f.weight};font-stretch:${f.stretch}}`).join('\n')
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<style>${faces}
html,body{margin:0;width:${THUMB_WIDTH}px;height:${THUMB_HEIGHT}px;overflow:hidden;background:#000}
#stage,#stage div,#art{position:absolute;inset:0}
#stage{overflow:hidden}
#stage img{position:absolute;max-width:none}
#art{width:${THUMB_WIDTH}px;height:${THUMB_HEIGHT}px;font-kerning:normal;text-rendering:geometricPrecision}
</style></head><body><div id="stage"><img id="mirror" src="${dataUrl(photo, imageMime(photo))}"><img id="photo" src="${dataUrl(photo, imageMime(photo))}"><div id="tone"></div><div id="glow"></div><div id="shade"></div><div id="veil"></div></div><svg id="art" xmlns="http://www.w3.org/2000/svg"></svg></body></html>`
}
const fontCss = (font: ThumbFontId) => {
  const f = thumbFont(font)
  return `font-family:${f.family.replace(/"/g, "'")},'Thumb Archivo',sans-serif;font-weight:${f.weight};font-stretch:${f.stretch}%;font-style:${f.italic ? 'italic' : 'normal'};letter-spacing:${f.tracking}em`
}
/** Espaço entre letras separa as ligações do árabe: a assinatura árabe sai sem ele. */
const kickerCss = (text: string) => isArabic(text) ? "font-family:'Segoe UI',Tahoma,sans-serif;font-weight:700" : "font-family:'Thumb Archivo',sans-serif;font-weight:700;font-stretch:112%;letter-spacing:.2em"
/** No árabe a linha começa na direita: o ponto de partida do texto é o fim da caixa. */
const startOf = (text: string, x: number, width: number) => isArabic(text) ? `x="${px(x + width)}" direction="rtl"` : `x="${px(x)}"`

type PhotoTone = { mean: number; r: number; g: number; b: number }
/** Exposição e cor da fotografia: foto clara demais apaga a manchete e o rosto na miniatura. */
export function gradeCss(tone: PhotoTone, grade: ThumbGrade): { filter: string; tone: string } {
  const light = Math.min(1.12, Math.max(0.84, 0.5 / Math.max(tone.mean, 0.05)))
  const wash = grade === 'warm' ? 'rgba(255,130,30,.3)' : grade === 'cool' ? 'rgba(40,100,230,.3)' : 'transparent'
  return { filter: `brightness(${light.toFixed(3)}) contrast(1.18) ${grade === 'bw' ? 'grayscale(1)' : 'saturate(1.28)'}`, tone: wash }
}
/** Curva suave: sem ela o sombreado aparece como uma faixa. */
const FALL = [[0, 1], [0.3, 0.95], [0.5, 0.8], [0.66, 0.52], [0.8, 0.24], [0.92, 0.06], [1, 0]] as const
/** Sombreado do lado do texto, no tom escuro da própria foto, mais a vinheta que segura o olhar no artista. */
export function shadeCss(zone: ThumbZone, tone: PhotoTone, box: Box, gap: number, ground: string | null = null): string {
  const top = Math.max(tone.r, tone.g, tone.b, 1), ink = ground ?? [tone.r, tone.g, tone.b].map(v => Math.round(5 + 17 * (v / top) ** 4)).join(',')
  const { align } = THUMB_ZONES[zone], across = zone === 'left' || zone === 'right' || zone === 'top-left' || zone === 'top-right' || zone === 'bottom-left'
  const direction = across ? (zone === 'right' || zone === 'top-right' ? 'to left' : 'to right') : zone === 'top' ? 'to bottom' : 'to top'
  const reach = across ? Math.min(0.86, (direction === 'to right' ? box.x + box.w : 1 - box.x) + 0.12) : Math.min(0.9, (zone === 'top' ? box.y + box.h : 1 - box.y) + 0.2)
  const strength = Math.min(0.96, 0.86 + gap)
  const side = `linear-gradient(${direction},${FALL.map(([at, share]) => `rgba(${ink},${(strength * share).toFixed(3)}) ${(at * reach * 100).toFixed(1)}%`).join(',')})`
  const floor = align === 'center' ? '' : `,linear-gradient(to top,rgba(${ink},.55),rgba(${ink},0) 26%)`
  return `${side}${floor},radial-gradient(ellipse 78% 82% at 50% 46%,rgba(0,0,0,0) 62%,rgba(0,0,0,.34) 100%)`
}
/** Luz sobre o artista: separa o rosto do fundo mesmo na miniatura. */
export function glowCss(face: Box | undefined): string {
  if (!face) return 'none'
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`
  return `radial-gradient(ellipse ${percent(face.w * 1.35)} ${percent(face.h * 1.15)} at ${percent(face.x + face.w / 2)} ${percent(face.y + face.h * 0.55)},rgba(255,244,228,.46) 0%,rgba(255,244,228,.3) 45%,rgba(255,244,228,0) 100%)`
}
/** O banho de cor toma o cenário e poupa a pele: rosto roxo ou verde parece filtro barato. */
export function skinMask(face: Box | undefined): string {
  if (!face) return 'none'
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`
  return `radial-gradient(ellipse ${percent(face.w * 1.5)} ${percent(face.h * 1.7)} at ${percent(face.x + face.w / 2)} ${percent(face.y + face.h * 0.75)},rgba(0,0,0,.06) 45%,rgba(0,0,0,.45) 75%,#000 100%)`
}
/** Reforço local em elipse, só quando o trecho mais claro sob a manchete ainda atrapalha. */
export function veilCss(box: Box, scrim: number, ground = '0,0,0'): string {
  if (!scrim) return 'none'
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`
  return `radial-gradient(ellipse ${percent(box.w * 0.72 + 0.12)} ${percent(box.h * 0.72 + 0.16)} at ${percent(box.x + box.w / 2)} ${percent(box.y + box.h / 2)},${FALL.map(([at, share]) => `rgba(${ground},${(scrim * share).toFixed(3)}) ${at * 100}%`).join(',')})`
}

/** Manchete, assinatura e fios como vetor: cada linha na posição exata calculada pelo Atlas. */
export function lockupSvg(layout: ThumbLayout, placement: ThumbTextPlacement, ink: ThumbInk): string {
  const lines = placement.lines.map((l, i) => {
    // Coordenadas a partir da linha de base: a inclinação da letra de mão gira em torno dela.
    const hand = thumbFont(l.font).hand, stroke = hand ? hand.stroke * l.fontSize : 0, origin = isArabic(l.text) ? l.x + l.width : l.x + stroke / 2
    const words = l.parts.map(p => { const paint = p.accent ? `url(#accent${i})` : ink.color; return `<tspan fill="${paint}"${stroke ? ` stroke="${paint}"` : ''}>${escapeXml(p.text)}</tspan>` }).join('')
    const gradient = l.parts.some(p => p.accent) ? `<linearGradient id="accent${i}" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${px(-l.fontSize * 0.72)}" y2="0"><stop offset="0" stop-color="${ink.accentTop}"/><stop offset=".55" stop-color="${ink.accent}"/><stop offset="1" stop-color="${ink.accent}"/></linearGradient>` : ''
    return `${gradient}<text transform="translate(${px(origin)} ${px(l.baseline)})${hand?.skew ? ` skewX(${-hand.skew})` : ''}"${isArabic(l.text) ? ' direction="rtl"' : ''} xml:space="preserve"${hand?.dry ? ' filter="url(#dry)"' : ''} style="${fontCss(l.font)};font-size:${l.fontSize}px${stroke ? `;stroke-width:${px(stroke)}px;stroke-linejoin:round` : ''}">${words}</text>`
  }).join('')
  const k = placement.kicker
  const tag = k?.pill ? `<rect x="${px(k.pill.x)}" y="${px(k.pill.y)}" width="${px(k.pill.w)}" height="${px(k.pill.h)}" rx="${px(k.pill.h * 0.16)}" fill="${ink.accent}"/>` : ''
  const kicker = k ? `${tag}<text ${startOf(k.text, k.x, k.width)} y="${px(k.baseline)}" fill="${k.pill ? onAccent(ink.accent) : ink.color}" style="${kickerCss(k.text)};font-size:${px(k.fontSize)}px">${escapeXml(k.text)}</text>${k.rules.map(r => `<rect x="${px(r.x)}" y="${px(k.baseline - k.fontSize * 0.36 - 1.5)}" width="${px(r.w)}" height="3" fill="${ink.accent}"/>`).join('')}` : ''
  // O desgaste é um ruído de semente fixa: o mesmo pedido gera sempre a mesma imagem.
  const worn = '<filter id="worn" x="0" y="0" width="100%" height="100%" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".09 .16" numOctaves="5" seed="11" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -14 0 0 10.9" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in"/></filter>'
  // Cerdas do pincel: riscos longos no sentido do traço.
  const dry = '<filter id="dry" x="-5%" y="-20%" width="110%" height="140%" color-interpolation-filters="sRGB"><feTurbulence type="fractalNoise" baseFrequency=".01 .3" numOctaves="3" seed="5" result="n"/><feColorMatrix in="n" type="matrix" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -9 0 0 6.9" result="m"/><feComposite in="SourceGraphic" in2="m" operator="in" result="t"/><feTurbulence type="fractalNoise" baseFrequency=".04" numOctaves="2" seed="3" result="w"/><feDisplacementMap in="t" in2="w" scale="4"/></filter>'
  const glare = ink.color !== '#F8F2E6'
  const shadow = glare ? '<filter id="shadow" x="0" y="0" width="100%" height="100%" filterUnits="userSpaceOnUse"><feDropShadow dx="0" dy="0" stdDeviation="14" flood-color="#fff" flood-opacity=".55"/></filter>' : '<filter id="shadow" x="0" y="0" width="100%" height="100%" filterUnits="userSpaceOnUse"><feDropShadow dx="0" dy="3" stdDeviation="2.5" flood-color="#000" flood-opacity=".6"/><feDropShadow dx="0" dy="10" stdDeviation="20" flood-color="#000" flood-opacity=".5"/></filter>'
  return `<defs>${worn}${dry}${shadow}</defs><g filter="url(#shadow)"><g${layout.worn ? ' filter="url(#worn)"' : ''}>${lines}</g>${kicker}</g>`
}

export type ThumbComposition = { file: string; placement: ThumbTextPlacement | null }
/** Compõe em 1280 × 720 e grava JPG. `placement` nulo significa que não houve lugar para a manchete sem cobrir um rosto. */
export async function composeThumbnail(input: { photo: string; layout: ThumbLayout; target: string }): Promise<ThumbComposition> {
  const { photo, layout, target } = input, size = extractBinaryImageDimensions(fs.readFileSync(photo))
  if (!size.width || !size.height) throw new Error('A fotografia da thumb não pôde ser lida.')
  const dimensions = { width: size.width, height: size.height }, cropIn = (zone: ThumbZone) => thumbCrop(dimensions, layout.faces, zone)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const page = path.join(path.dirname(target), path.basename(target, path.extname(target)) + '.html')
  fs.writeFileSync(page, pageHtml(photo), 'utf8')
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
    const measured = await run<{ metrics: Array<Record<string, LineMetrics>>; kicker: number; tone: PhotoTone }>(`(async()=>{
      const p=document.getElementById('photo');await Promise.all([p.decode(),document.getElementById('mirror').decode(),...[...document.fonts].map(f=>f.load())]);
      const art=document.getElementById('art'),t=document.createElementNS('http://www.w3.org/2000/svg','text');art.append(t);
      const width=(text,css)=>{t.style.cssText=css+';font-size:100px';t.textContent=text;const spacing=parseFloat(getComputedStyle(t).letterSpacing)||0;return t.getComputedTextLength()-spacing};
      const g=document.createElement('canvas').getContext('2d',{willReadFrequently:true}),metrics=[];
      for(const s of ${JSON.stringify(sets)}){const all={};metrics.push(all);for(const l of s.lines){const w=width(l,s.css),c=getComputedStyle(t);g.font=c.fontStyle+' '+c.fontWeight+' 100px '+c.fontFamily;const m=g.measureText(l);const h=s.hand,pen=h?h.stroke*100:0,asc=m.actualBoundingBoxAscent+pen/2;all[l]={w:w+pen+(h?Math.tan(h.skew*Math.PI/180)*asc:0),asc,desc:Math.max(0,m.actualBoundingBoxDescent)+pen/2}}}
      const kicker=width(${JSON.stringify(layout.kicker)},${JSON.stringify(kickerCss(layout.kicker))});t.remove();
      g.canvas.width=64;g.canvas.height=36;g.drawImage(p,0,0,64,36);const d=g.getImageData(0,0,64,36).data,s=[0,0,0],n=d.length/4;for(let i=0;i<d.length;i+=4)for(let c=0;c<3;c++)s[c]+=d[i+c]/n;
      return{metrics,kicker,tone:{r:s[0],g:s[1],b:s[2],mean:(.2126*s[0]+.7152*s[1]+.0722*s[2])/255}}})()`)
    const placement = placeThumbText({
      layout, metrics: measured.metrics[0]!, ...(layout.pair ? { pairMetrics: measured.metrics[1]! } : {}), kickerWidth: measured.kicker,
      facesIn: zone => { const crop = cropIn(zone); return layout.faces.flatMap(f => boxInCrop(f, crop) ?? []) },
    })
    const zone = placement?.zone ?? layout.zone, crop = cropIn(zone), scale = THUMB_WIDTH / (crop.w * dimensions.width)
    const width = dimensions.width * scale, height = dimensions.height * scale, left = -crop.x * width, top = -crop.y * height
    const grade = gradeCss(measured.tone, layout.grade), gap = Math.max(0, -crop.x, crop.x + crop.w - 1) / crop.w
    const ground = groundInk(layout.ground, layout.tint)
    const place = { width: `${px(width)}px`, height: `${px(height)}px`, top: `${px(top)}px` }
    const blank = await settle(null), seam = Math.min(110, width * 0.08), face = layout.faces.flatMap(f => boxInCrop(f, crop) ?? []).sort((a, b) => b.w * b.h - a.w * a.h)[0]
    // A foto se dissolve no próprio reflexo: sem linha de emenda no vão.
    const fade = !gap ? 'none' : `linear-gradient(${left > 0 ? 'to right' : 'to left'},transparent,#000 ${px(seam)}px)`
    await run(`(()=>{const by=id=>document.getElementById(id).style;
      Object.assign(by('photo'),${JSON.stringify({ ...place, left: `${px(left)}px`, filter: grade.filter, maskImage: fade })});
      Object.assign(by('mirror'),${JSON.stringify({ ...place, left: `${px(left > 0 ? left - width + seam : left + width - seam)}px`, transform: 'scaleX(-1)', filter: `${grade.filter} blur(5px)`, display: gap ? 'block' : 'none' })});
      Object.assign(by('tone'),${JSON.stringify(ground && layout.ground === 'color' ? { background: layout.tint, opacity: '.62', mixBlendMode: 'color', maskImage: skinMask(face) } : { background: grade.tone, mixBlendMode: 'soft-light' })});
      Object.assign(by('glow'),{background:${JSON.stringify(glowCss(face))},mixBlendMode:'soft-light'});
      by('shade').background=${JSON.stringify(placement ? shadeCss(zone, measured.tone, placement.box, gap, ground) : 'none')};return true})()`)
    let shot = await settle(blank.pixels)
    if (placement) {
      const ink = thumbInk(backdropOf(shot.image.resize({ width: THUMB_WIDTH, height: THUMB_HEIGHT }).toBitmap(), placement.box), layout.accent, layout.ground)
      await run(`(()=>{document.getElementById('veil').style.background=${JSON.stringify(veilCss(placement.box, ink.scrim, layout.ground === 'light' ? '255,255,255' : '0,0,0'))};document.getElementById('art').innerHTML=${JSON.stringify(lockupSvg(layout, placement, ink))};return true})()`)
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
