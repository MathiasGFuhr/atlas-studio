/**
 * Desenho da marca d'água de cada vídeo: assinatura do artista com o nome da música.
 *
 * Puro e determinístico: a mesma semente devolve o mesmo desenho. Fundo sempre transparente e
 * sombra só nas formas, para ler bem em palco escuro e em céu claro sem placa atrás.
 */
import type { EditorWatermarkCorner } from './types'
import { pickFromPool } from './transitionVocabulary'

export const VIDEO_WATERMARK_WIDTH = 1200
export const VIDEO_WATERMARK_HEIGHT = 280

export const WATERMARK_LAYOUTS = ['editorial', 'monogram', 'frame', 'vinyl', 'underline', 'stacked', 'ticket'] as const
export type WatermarkLayout = (typeof WATERMARK_LAYOUTS)[number]

/** Famílias presentes no Windows, com alternativa de mesmo desenho. */
export const WATERMARK_TYPEFACES = {
  classic: { name: "Georgia, 'Times New Roman', serif", detail: "'Segoe UI', Arial, sans-serif", weight: 400, tracking: 0.12, upper: true },
  italic: { name: "'Palatino Linotype', 'Book Antiqua', Georgia, serif", detail: "'Palatino Linotype', Georgia, serif", weight: 400, tracking: 0.01, upper: false },
  modern: { name: "'Segoe UI Light', 'Segoe UI', Arial, sans-serif", detail: "'Segoe UI', Arial, sans-serif", weight: 300, tracking: 0.26, upper: true },
  poster: { name: "Impact, 'Arial Narrow', sans-serif", detail: "Bahnschrift, 'Segoe UI', sans-serif", weight: 400, tracking: 0.05, upper: true },
  humanist: { name: "Constantia, Cambria, Georgia, serif", detail: "Candara, 'Segoe UI', sans-serif", weight: 700, tracking: 0.02, upper: false },
  technical: { name: "Bahnschrift, 'Segoe UI Semibold', sans-serif", detail: "Consolas, 'Courier New', monospace", weight: 600, tracking: 0.1, upper: true },
} as const
export type WatermarkTypeface = keyof typeof WATERMARK_TYPEFACES
export const WATERMARK_TYPEFACE_IDS = Object.keys(WATERMARK_TYPEFACES) as WatermarkTypeface[]

const ACCENTS = ['#E8C88A', '#F2A65A', '#E7705C', '#D98CA4', '#B9A2E0', '#8FB4E8', '#7FC8C2', '#9CC58B', '#D9D2C3', '#F0D35B'] as const

export interface WatermarkDesign {
  layout: WatermarkLayout
  typeface: WatermarkTypeface
  /** Cor de detalhe em #RRGGBB. */
  accent: string
}

export const watermarkDesignKey = (d: WatermarkDesign) => `${d.layout}-${d.typeface}-${d.accent.replace('#', '').toLowerCase()}`

/** Desenho próprio do vídeo: nunca um já usado e, enquanto houver opção, nem o layout dos últimos vídeos. */
export function pickWatermarkDesign(seed: string, usedKeys: readonly string[] = [], choice: Partial<WatermarkDesign> = {}): WatermarkDesign {
  const accent = /^#[0-9a-f]{6}$/i.test(choice.accent ?? '') ? choice.accent! : null
  const all = (choice.layout ? [choice.layout] : WATERMARK_LAYOUTS).flatMap((layout) =>
    (choice.typeface ? [choice.typeface] : WATERMARK_TYPEFACE_IDS).flatMap((typeface) =>
      (accent ? [accent] : ACCENTS).map((color) => ({ layout, typeface, accent: color }))))
  const byKey = new Map(all.map((d) => [watermarkDesignKey(d), d]))
  const recentLayouts = new Set(usedKeys.slice(-4).map((key) => key.split('-')[0]))
  const unused = [...byKey.keys()].filter((key) => !usedKeys.includes(key))
  const fresh = unused.filter((key) => !recentLayouts.has(key.split('-')[0]!))
  const pool = fresh.length ? fresh : unused.length ? unused : [...byKey.keys()]
  return byKey.get(pickFromPool(pool, seed, 1)[0]!)!
}

const esc = (raw: string) => raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const tidy = (raw: string, max: number) => raw.replace(/\s+/g, ' ').trim().slice(0, max).trim()

export function buildVideoWatermarkHtml(input: {
  artistName: string
  initials: string
  /** Nome da música; vazio deixa só o artista. */
  songTitle?: string | null
  design: WatermarkDesign
  corner?: EditorWatermarkCorner
}): string {
  const { design } = input
  const type = WATERMARK_TYPEFACES[design.typeface]
  const artist = tidy(input.artistName, 48) || 'Atlas Studio'
  const song = tidy(input.songTitle ?? '', 40)
  const name = esc(type.upper ? artist.toUpperCase() : artist)
  const detail = song ? `<div class="song">${esc(song)}</div>` : ''
  const initials = esc(input.initials.slice(0, 2))
  const corner = input.corner ?? 'top-right'
  const side = corner.endsWith('left') ? 'flex-start' : corner === 'center' ? 'center' : 'flex-end'
  const textAlign = side === 'flex-start' ? 'left' : side === 'center' ? 'center' : 'right'
  const a = design.accent

  const words = (extra = '') => `<div class="words ${extra}"><div class="name">${name}</div>${detail}</div>`
  const mark = (inner: string) => `<svg class="mark" viewBox="0 0 120 120" aria-hidden="true">${inner}</svg>`
  const letters = (size: number, y: number) =>
    `<text x="60" y="${y}" text-anchor="middle" font-family="${esc(type.name)}" font-size="${size}" font-weight="${type.weight}" fill="#FBF7EF">${initials}</text>`

  const body: Record<WatermarkLayout, string> = {
    editorial: `<div class="words"><div class="name">${name}</div><div class="rule"></div>${detail}</div>`,
    monogram: `${mark(`<path d="M60 6 L114 60 L60 114 L6 60 Z" fill="none" stroke="${a}" stroke-width="3"/>${letters(40, 74)}`)}${words('left')}`,
    frame: `<div class="brackets"><i class="tl"></i><i class="br"></i>${words('center')}</div>`,
    vinyl: `${mark(`<g fill="none" stroke="#FBF7EF" stroke-width="2.4"><circle cx="60" cy="60" r="53"/><path d="M60 17a43 43 0 0 1 43 43M60 103a43 43 0 0 1-43-43" stroke-opacity=".75"/><path d="M60 28a32 32 0 0 1 32 32M60 92a32 32 0 0 1-32-32" stroke-opacity=".55"/></g><circle cx="60" cy="60" r="15" fill="${a}"/><circle cx="60" cy="60" r="3.5" fill="#1B1714"/>`)}${words('left')}`,
    underline: `<div class="words"><div class="name">${name}</div><svg class="stroke" viewBox="0 0 600 26" preserveAspectRatio="none" aria-hidden="true"><path d="M4 17C120 4 268 5 372 12S540 21 596 7" fill="none" stroke="${a}" stroke-width="5" stroke-linecap="round"/></svg>${detail}</div>`,
    stacked: `<div class="initials">${initials}</div><div class="bar"></div>${words('left')}`,
    ticket: `${words()}${mark(`<rect x="8" y="8" width="104" height="104" rx="4" fill="none" stroke="#FBF7EF" stroke-width="3"/><path d="M8 88H112" stroke="${a}" stroke-width="4"/>${letters(46, 70)}`)}`,
  }

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8" /><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${VIDEO_WATERMARK_WIDTH}px;height:${VIDEO_WATERMARK_HEIGHT}px;background:transparent!important;overflow:hidden}
body{display:flex;align-items:center;justify-content:${side};padding:0 20px;-webkit-font-smoothing:antialiased}
.lockup{display:inline-flex;align-items:center;gap:30px;flex:0 0 auto;transform-origin:${textAlign} center;filter:drop-shadow(0 0 1.5px rgba(0,0,0,.85)) drop-shadow(0 2px 4px rgba(0,0,0,.6)) drop-shadow(0 4px 14px rgba(0,0,0,.35))}
.words{display:flex;flex-direction:column;gap:12px;align-items:${side};text-align:${textAlign}}
.words.left{align-items:flex-start;text-align:left}
.words.center{align-items:center;text-align:center}
.name{font-family:${type.name};font-size:74px;font-weight:${type.weight};letter-spacing:${type.tracking}em;margin-right:-${type.tracking}em;line-height:1.05;color:#FBF7EF;white-space:nowrap${design.typeface === 'italic' ? ';font-style:italic' : ''}}
.song{font-family:${type.detail};font-size:34px;font-weight:600;letter-spacing:.04em;line-height:1.2;color:${a};white-space:nowrap}
.mark{width:148px;height:148px;flex:0 0 148px}
.rule{width:100%;height:3px;background:${a}}
.stroke{width:100%;height:24px;margin:-8px 0 -4px}
.initials{font-family:${type.name};font-size:150px;font-weight:${type.weight};line-height:.9;letter-spacing:-.04em;color:#FBF7EF}
.bar{width:4px;height:138px;background:${a}}
.brackets{position:relative;padding:34px 48px}
.brackets i{position:absolute;width:46px;height:46px;border:4px solid ${a}}
.brackets .tl{left:0;top:0;border-right:0;border-bottom:0}
.brackets .br{right:0;bottom:0;border-left:0;border-top:0}
</style></head>
<body><div class="lockup">${body[design.layout]}</div>
<script>
(function(){var el=document.querySelector('.lockup');var k=Math.min(1130/el.scrollWidth,250/el.scrollHeight);el.style.transform='scale('+k+')';
window.__atlasRenderReady=true;window.__atlasSeekTo=function(){};})();
</script></body></html>`
}
