/**
 * Desenho da marca d'água de cada vídeo: a marca do artista e, abaixo, o nome da música. Nada mais.
 *
 * O logotipo do próprio artista tem preferência. Sem logotipo, o nome dele é composto com as fontes
 * que acompanham o Atlas, em uma cor só: sem caixinha de iniciais, moldura ou cor de enfeite.
 */
import { pickFromPool } from './transitionVocabulary'

/** Tela de desenho; o PNG final é recortado rente à marca. */
export const VIDEO_WATERMARK_WIDTH = 1400
export const VIDEO_WATERMARK_HEIGHT = 900
/** Tom único da marca: branco levemente quente, que não estoura sobre palco nem some em céu claro. */
export const WATERMARK_INK = '#F8F5EF'

/** Composições só de letra, para artista sem logotipo. */
export const WATERMARK_LETTERINGS = ['cinema', 'serif', 'poster', 'masthead'] as const
export const WATERMARK_LAYOUTS = ['logo', ...WATERMARK_LETTERINGS] as const
export type WatermarkLayout = (typeof WATERMARK_LAYOUTS)[number]

export interface WatermarkDesign {
  layout: WatermarkLayout
  /** Nome do arquivo do logotipo na pasta do artista, só em `logo`. */
  logo?: string
}

export const watermarkDesignKey = (d: WatermarkDesign) => (d.layout === 'logo' ? `logo:${d.logo ?? ''}` : d.layout)

/**
 * Desenho deste vídeo. Com logotipos, usa um deles; senão, uma composição de letra.
 * `usedKeys` são os desenhos dos outros vídeos do mesmo artista, do mais antigo ao mais novo: os menos usados vêm antes.
 */
export function pickWatermarkDesign(
  seed: string, usedKeys: readonly string[] = [], logos: readonly string[] = [], choice: { layout?: WatermarkLayout } = {},
): WatermarkDesign {
  const wantsLogo = logos.length > 0 && (!choice.layout || choice.layout === 'logo')
  const lettering = choice.layout && choice.layout !== 'logo' ? [choice.layout] : WATERMARK_LETTERINGS
  const all: WatermarkDesign[] = wantsLogo ? logos.map((logo) => ({ layout: 'logo', logo })) : lettering.map((layout) => ({ layout }))
  const count = (d: WatermarkDesign) => usedKeys.filter((key) => key === watermarkDesignKey(d)).length
  const least = Math.min(...all.map(count))
  const pool = all.filter((d) => count(d) === least)
  const key = pickFromPool(pool.map(watermarkDesignKey), seed, 1)[0]!
  return pool.find((d) => watermarkDesignKey(d) === key)!
}

/**
 * Só o nome da música. Montagens do Atlas Preview e do AI Studio guardam no nome a origem, um código e a
 * versão ("Atlas Preview · Look Who Made It · d4cb7827 R53 V1"); nada disso pode aparecer no vídeo.
 */
export function watermarkSongTitle(raw: string | null | undefined): string | null {
  const internal = /^(atlas preview|atlas flow|atlas ia|atlas ai|atlas studio|atlas ai studio|ai studio|lançamento|montagem progressiva|ai studio revisão|(?=[a-f]*\d)[0-9a-f]{6,8}|(?:[0-9a-f]{6,8}\s+)?r\d+\s*v\d+|v\d+)$/i
  const parts = (raw ?? '').replace(/\s+/g, ' ').split('·').map((part) => part.trim()).filter((part) => part && !internal.test(part))
  const unique = parts.filter((part, i) => parts.findIndex((other) => other.toLowerCase() === part.toLowerCase()) === i)
  return unique.join(' · ').slice(0, 80).trim() || null
}

/** Mesmo peso visual para assinatura comprida e logotipo mais quadrado, em fração da largura do quadro. */
export function watermarkScaleFor(frameAspect: string, markAspect: number): number {
  const base = frameAspect === '9:16' ? 0.235 : frameAspect === '1:1' ? 0.165 : 0.112
  const limit = frameAspect === '9:16' ? 0.45 : frameAspect === '1:1' ? 0.32 : 0.215
  return Math.round(Math.min(limit, Math.max(base, base * Math.sqrt(Math.max(0.5, markAspect)))) * 1000) / 1000
}

const esc = (raw: string) => raw.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const tidy = (raw: string, max: number) => raw.replace(/\s+/g, ' ').trim().slice(0, max).trim()
const CONNECTORS = /^(de|da|do|das|dos|e|of|the|and)$/i

/** Duas linhas que fazem sentido lidas separadas: "Daniel / de Jesus", "Maggie / Holloway". */
export function splitArtistName(name: string): [string, string | null] {
  const words = name.split(' ')
  if (words.length < 2) return [name, null]
  let cut = 1
  while (cut < words.length - 1 && words.slice(0, cut).join(' ').length * 2 < name.length && !CONNECTORS.test(words[cut]!)) cut += 1
  return [words.slice(0, cut).join(' '), words.slice(cut).join(' ')]
}

/** Usa as famílias "Mark Archivo" e "Mark Instrument", entregues pelo motor de desenho. */
export function buildVideoWatermarkHtml(input: {
  artistName: string
  /** Nome da música; vazio deixa só o artista. */
  songTitle?: string | null
  design: WatermarkDesign
  /** Logotipo já recortado, em `data:`. Sem ele, `logo` vira composição de letra. */
  logoUrl?: string | null
}): string {
  const artist = tidy(input.artistName, 48)
  const song = tidy(input.songTitle ?? '', 80)
  const layout = input.design.layout === 'logo' && !input.logoUrl ? 'serif' : input.design.layout
  const [first, rest] = splitArtistName(artist)

  // `data-fit`: a linha é ampliada ou reduzida até ocupar essa largura.
  const mark: Record<WatermarkLayout, string> = {
    logo: `<img class="logo" src="${esc(input.logoUrl ?? '')}" alt="" />`,
    cinema: `<div class="line cinema" data-fit="1000" data-max="92">${esc(artist.toUpperCase())}</div>`,
    serif: `<div class="line serif" data-fit="1000" data-max="190">${esc(artist)}</div>`,
    poster: `<div class="line poster" data-fit="1000" data-max="210">${esc(artist.toUpperCase())}</div>`,
    masthead: rest
      ? `<div class="line caps" data-fit="860" data-max="330">${esc(first.toUpperCase())}</div><div class="flank"><i></i><span>${esc(rest.toUpperCase())}</span><i></i></div>`
      : `<div class="line caps" data-fit="980" data-max="240">${esc(first.toUpperCase())}</div>`,
  }

  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8" /><style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${VIDEO_WATERMARK_WIDTH}px;height:${VIDEO_WATERMARK_HEIGHT}px;background:transparent!important;overflow:hidden}
body{display:flex;align-items:center;justify-content:center;color:${WATERMARK_INK};font-kerning:normal;text-rendering:geometricPrecision;-webkit-font-smoothing:antialiased}
.lockup{display:flex;flex-direction:column;align-items:center;flex:0 0 auto;filter:drop-shadow(0 1px 2px rgba(0,0,0,.5)) drop-shadow(0 3px 16px rgba(0,0,0,.38))}
.logo{display:block;max-width:1000px;max-height:520px}
.line{white-space:nowrap;line-height:1;width:max-content}
.cinema{font-family:'Mark Archivo',sans-serif;font-weight:600;font-variation-settings:'wdth' 125;letter-spacing:.2em;margin-right:-.2em}
.serif{font-family:'Mark Instrument',serif;letter-spacing:-.018em;line-height:.95}
.poster{font-family:'Mark Archivo',sans-serif;font-weight:800;font-variation-settings:'wdth' 72;letter-spacing:-.005em;line-height:.8}
.caps{font-family:'Mark Instrument',serif;letter-spacing:.015em;line-height:.8}
.flank{display:flex;align-items:center;gap:30px;width:100%;margin-top:30px}
.flank i{flex:1 1 0;height:3px;min-width:40px;background:currentColor;opacity:.85}
.flank span{font-family:'Mark Instrument',serif;font-size:88px;line-height:1;letter-spacing:.3em;margin-right:-.3em;white-space:nowrap}
.song{font-family:'Mark Archivo',sans-serif;font-weight:560;font-variation-settings:'wdth' 112;font-size:64px;line-height:1.24;letter-spacing:.015em;text-align:center;text-wrap:balance;margin-top:38px}
</style></head>
<body><div class="lockup"><div class="lockup-mark" style="display:flex;flex-direction:column;align-items:center">${mark[layout]}</div>${song ? `<div class="song">${esc(song)}</div>` : ''}</div>
<script>
(function(){
  function fit(){
    var lines=document.querySelectorAll('[data-fit]');
    for(var i=0;i<lines.length;i++){var l=lines[i];l.style.fontSize='100px';var w=l.getBoundingClientRect().width;
      l.style.fontSize=Math.min(Number(l.dataset.max),100*Number(l.dataset.fit)/w)+'px'}
    var song=document.querySelector('.song');if(!song)return;
    song.style.maxWidth=Math.max(860,Math.min(1000,document.querySelector('.lockup-mark').getBoundingClientRect().width))+'px';
  }
  window.__ATLAS_SEEK__=fit;fit();
  Promise.all(Array.from(document.fonts).map(function(f){return f.load()})).then(fit,fit);
})();
</script></body></html>`
}
