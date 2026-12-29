/**
 * Composição das thumbnails: a fotografia pronta recebe a tipografia no Chromium do próprio Electron.
 * O mesmo pedido gera sempre a mesma imagem; nenhuma letra é desenhada por IA.
 */
import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow } from 'electron'
import { extractBinaryImageDimensions } from '../aiStudio/referenceTransportOptimizer'
import {
  boxInCrop, lineBreaks, placeThumbText, thumbCrop, thumbFont, thumbInk, THUMB_HEIGHT, THUMB_WIDTH,
  type ThumbBackdrop, type ThumbInk, type ThumbLayout, type ThumbTextPlacement,
} from '../../../shared/thumbnailType'

const JPEG_QUALITY = 92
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

function pageHtml(photo: string): string {
  const faces = FONT_FILES.map(f => `@font-face{font-family:"${f.family}";src:url(${dataUrl(thumbnailFontFile(f.file), 'font/ttf')});font-style:${f.style};font-weight:${f.weight};font-stretch:${f.stretch}}`).join('\n')
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">
<style>${faces}
html,body{margin:0;width:${THUMB_WIDTH}px;height:${THUMB_HEIGHT}px;overflow:hidden;background:#000}
#photo{position:absolute;transform-origin:0 0;max-width:none}
#scrim,#words{position:absolute}
#scrim{inset:0}
#words{white-space:pre;font-kerning:normal;font-feature-settings:"kern","liga";text-rendering:geometricPrecision}
</style></head><body><img id="photo" src="${dataUrl(photo, imageMime(photo))}"><div id="scrim"></div><div id="words"></div></body></html>`
}
const fontCss = (layout: ThumbLayout) => {
  const f = thumbFont(layout.font)
  return `font-family:${f.family},"Thumb Archivo",sans-serif;font-weight:${f.weight};font-stretch:${f.stretch}%;font-style:${f.italic ? 'italic' : 'normal'};letter-spacing:${f.tracking}em;line-height:${f.leading}`
}

/** Opacidade do centro para a borda: a curva suave evita que o véu apareça como uma faixa. */
const SCRIM_FALLOFF = [[0, 1], [35, 0.97], [50, 0.84], [62, 0.62], [74, 0.36], [86, 0.13], [100, 0]] as const
/** Véu em elipse em torno do texto, bem maior que ele e sem borda visível. */
export function scrimCss(placement: ThumbTextPlacement, ink: ThumbInk): string {
  if (!ink.scrim) return 'none'
  const { x, y, w, h } = placement.box, percent = (value: number) => `${(value * 100).toFixed(1)}%`
  const stops = SCRIM_FALLOFF.map(([at, share]) => `rgba(${ink.scrimColor},${(ink.scrim * share).toFixed(3)}) ${at}%`).join(',')
  return `radial-gradient(ellipse ${percent(w * 0.75 + 0.3)} ${percent(h * 0.75 + 0.45)} at ${percent(x + w / 2)} ${percent(y + h / 2)},${stops})`
}

export type ThumbComposition = { file: string; placement: ThumbTextPlacement | null }
/** Compõe em 1280 × 720 e grava JPG. `placement` nulo com texto pedido significa que não houve lugar seguro para ele. */
export async function composeThumbnail(input: { photo: string; layout: ThumbLayout; target: string }): Promise<ThumbComposition> {
  const { photo, layout, target } = input, size = extractBinaryImageDimensions(fs.readFileSync(photo))
  if (!size.width || !size.height) throw new Error('A fotografia da thumb não pôde ser lida.')
  const crop = thumbCrop({ width: size.width, height: size.height }, layout.focus), scale = THUMB_WIDTH / (crop.w * size.width)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const page = path.join(path.dirname(target), path.basename(target, path.extname(target)) + '.html')
  fs.writeFileSync(page, pageHtml(photo), 'utf8')
  const window = new BrowserWindow({ show: false, width: THUMB_WIDTH, height: THUMB_HEIGHT, useContentSize: true, frame: false, webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  const run = <T>(code: string): Promise<T> => window.webContents.executeJavaScript(code) as Promise<T>
  try {
    await window.loadFile(page)
    await run(`(async()=>{const p=document.getElementById('photo');await p.decode();
      Object.assign(p.style,${JSON.stringify({ width: `${size.width * scale}px`, height: `${size.height * scale}px`, left: `${-crop.x * size.width * scale}px`, top: `${-crop.y * size.height * scale}px`, filter: layout.grade === 'bw' ? 'grayscale(1) contrast(1.06)' : 'none' })});
      await Promise.all([...document.fonts].map(f=>f.load()));return true})()`)
    let placement: ThumbTextPlacement | null = null
    if (layout.text) {
      const lines = [...new Set(lineBreaks(layout.text, layout.font).flat())]
      const widths = await run<Record<string, number>>(`(()=>{const e=document.getElementById('words');e.style.cssText=${JSON.stringify(fontCss(layout) + ';font-size:100px')};const o={};for(const l of ${JSON.stringify(lines)}){e.textContent=l;o[l]=e.getBoundingClientRect().width}e.textContent='';return o})()`)
      placement = placeThumbText({ text: layout.text, layout, faces: layout.faces.flatMap(f => boxInCrop(f, crop) ?? []), widths })
      if (placement) {
        const b = placement.box
        const backdrop = await run<ThumbBackdrop>(`(()=>{const p=document.getElementById('photo'),c=document.createElement('canvas');c.width=64;c.height=36;const g=c.getContext('2d');g.filter=p.style.filter;
          g.drawImage(p,${(crop.x + b.x * crop.w) * size.width},${(crop.y + b.y * crop.h) * size.height},${b.w * crop.w * size.width},${b.h * crop.h * size.height},0,0,64,36);
          const d=g.getImageData(0,0,64,36).data,l=[],k=v=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4;for(let i=0;i<d.length;i+=4)l.push(.2126*k(d[i])+.7152*k(d[i+1])+.0722*k(d[i+2]));
          l.sort((x,y)=>x-y);return{mean:l.reduce((x,y)=>x+y,0)/l.length,dark:l[Math.floor(l.length*.08)],bright:l[Math.floor(l.length*.92)]}})()`)
        const ink = thumbInk(backdrop, layout.color)
        const words = `${fontCss(layout)};font-size:${placement.fontSize}px;left:${b.x * THUMB_WIDTH}px;top:${b.y * THUMB_HEIGHT}px;width:${Math.ceil(b.w * THUMB_WIDTH)}px;text-align:${placement.align};color:${ink.color};text-shadow:${ink.scrimColor === '0,0,0' ? '0 1px 28px rgba(0,0,0,.34)' : 'none'}`
        await run(`(()=>{document.getElementById('scrim').style.background=${JSON.stringify(scrimCss(placement, ink))};const e=document.getElementById('words');e.style.cssText=${JSON.stringify(words)};e.textContent=${JSON.stringify(placement.lines.join('\n'))};return true})()`)
      }
    }
    // Dois quadros: o primeiro aplica o estilo, o segundo garante que ele já foi pintado.
    await run('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))')
    const image = await window.webContents.capturePage()
    if (image.isEmpty()) throw new Error('O Atlas não conseguiu compor a thumb.')
    fs.writeFileSync(target, image.resize({ width: THUMB_WIDTH, height: THUMB_HEIGHT, quality: 'best' }).toJPEG(JPEG_QUALITY))
    return { file: target, placement }
  } finally {
    if (!window.isDestroyed()) window.destroy()
    fs.rmSync(page, { force: true })
  }
}
