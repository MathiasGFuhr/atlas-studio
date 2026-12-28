/**
 * Catálogo offline de peças HyperFrames (heygen-com/hyperframes, Apache-2.0) para as IAs do Editor.
 *
 * Valida o que a IA pediu e monta um HTML autocontido (GSAP, fontes e peça) que o
 * `MotionCompositionEngine` renderiza sem rede. A pasta é gerada por
 * `scripts/hyperframes/build-catalog.mjs`.
 */
import fs from 'node:fs'
import path from 'node:path'
import { app } from 'electron'
import { distributeWordTimingsInCue } from '../editor/hyperframesPoc'
import type { CompositionRole } from './titleOverlayQuality'

export type HyperFramesCategory = 'lyrics' | 'lower_third' | 'title' | 'overlay' | 'transition' | 'background'
export const HYPERFRAMES_CATEGORIES: readonly HyperFramesCategory[] = ['lyrics', 'lower_third', 'title', 'overlay', 'transition', 'background']

/** Palavra cantada, com tempos em segundos a partir do início do clipe. */
export interface HyperFramesWord {
  text: string
  start: number
  end: number
  emphasis?: boolean
}
type ParamValue = string | number | boolean | HyperFramesWord[]
const MAX_WORDS = 90
/** Respiro depois da última palavra, para a saída da letra terminar. */
const WORDS_TAIL_SEC = 0.6

export interface HyperFramesParam {
  id: string
  type: 'string' | 'number' | 'boolean' | 'enum' | 'color' | 'words'
  default: ParamValue
  description: string
  options?: string[]
  min?: number
  max?: number
  maxLength?: number
  /** Onde o valor entra: marca no HTML, variável da peça, cor do tema ou fonte principal. */
  via: 'token' | 'variable' | 'theme' | 'font'
}

export interface HyperFramesPiece {
  id: string
  name: string
  category: HyperFramesCategory
  description: string
  tags: string[]
  role: CompositionRole
  transparent: boolean
  orientations: Array<'horizontal' | 'vertical'>
  /** Ocupa qualquer quadro; as demais são desenhadas em 1920×1080 e escaladas. */
  fluid: boolean
  timing: 'elastic' | 'hold'
  nativeDuration?: number
  inEnd?: number
  outLen?: number
  defaultDuration: number
  minDuration: number
  maxDuration: number
  /** Peças só de luz difusa saem em altura menor: mesmo resultado visual e render muito mais rápido. */
  renderHeight?: number
  fonts: string[]
  titleFont: string | null
  libs: string[]
  /** Segundos de esmaecimento final, nas peças sem saída própria. */
  fadeOut?: number
  fit: Array<{ selector: string; maxWidth: number }>
  params: HyperFramesParam[]
  forcedVariables: Record<string, ParamValue>
  source: string
}

interface HyperFramesCatalog {
  upstreamCommit: string
  fonts: Array<{ family: string; file: string; weights: string }>
  pieces: HyperFramesPiece[]
}

export type HyperFramesComposeResult =
  | {
      ok: true
      piece: HyperFramesPiece
      htmlSource: string
      variables: Record<string, ParamValue>
      durationSec: number
      width: number
      height: number
      compositionRole: CompositionRole
      transparentBackground: boolean
    }
  | { ok: false; code: string; message: string }

export function resolveHyperFramesCatalogDir(): string {
  const candidates = [
    ...(app?.isPackaged ? [path.join(process.resourcesPath ?? '', 'hyperframes-catalog')] : []),
    path.join(process.cwd(), 'resources', 'hyperframes-catalog'),
    ...(typeof app?.getAppPath === 'function' ? [path.join(app.getAppPath(), 'resources', 'hyperframes-catalog')] : []),
  ]
  return candidates.find((c) => fs.existsSync(path.join(c, 'catalog.json'))) ?? candidates[candidates.length - 1]!
}

const normalize = (s: string): string => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const STOPWORDS = new Set(['de', 'do', 'da', 'dos', 'das', 'com', 'para', 'por', 'um', 'uma', 'no', 'na', 'em', 'e', 'o', 'a', 'que'])
const CATEGORY_WORDS: Record<HyperFramesCategory, string> = {
  lyrics: 'letra cantada karaoke legenda palavras voz sincronizada',
  lower_third: 'nome cantor artista identificacao lower third tarja credito',
  title: 'titulo texto lettering tipografia frase letra abertura',
  overlay: 'sobreposicao efeito overlay',
  transition: 'transicao passagem corte',
  background: 'fundo cartela background',
}

const escapeHtml = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const scriptJson = (v: unknown): string =>
  JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')

function describeAccepted(p: HyperFramesParam): string {
  if (p.type === 'color') return 'cor #RRGGBB'
  if (p.type === 'enum') return `um destes valores: ${(p.options ?? []).join(', ')}`
  if (p.type === 'boolean') return 'true ou false'
  if (p.type === 'number') return `número${p.min !== undefined ? ` a partir de ${p.min}` : ''}${p.max !== undefined ? ` até ${p.max}` : ''}`
  return `texto não vazio de até ${p.maxLength ?? 200} caracteres`
}

/** Item que a IA envia: uma palavra ou a frase inteira da legenda. */
interface HyperFramesLyricItem {
  text: string
  start: number
  end: number
  /** true destaca o item; um texto destaca só essa palavra dentro da frase. */
  emphasis?: boolean | string
}

const bareWord = (s: string): string => normalize(s).replace(/[^\p{L}\p{N}]/gu, '')

/** As legendas do Atlas têm tempo por frase: as palavras são distribuídas dentro dela pelo comprimento. */
function expandLyrics(items: HyperFramesLyricItem[]): HyperFramesWord[] {
  return items.flatMap((item) =>
    distributeWordTimingsInCue(item.text, item.start, item.end).map((w) => {
      const emphasis = typeof item.emphasis === 'string' ? bareWord(item.emphasis) === bareWord(w.word) : item.emphasis === true
      return { text: w.word, start: w.startSec, end: w.endSec, ...(emphasis ? { emphasis } : {}) }
    }),
  )
}

/** Primeiro problema da letra, em palavras que a IA consegue corrigir; `null` quando está certa. */
function wordsProblem(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_WORDS) {
    return `"words" precisa ser uma lista de 1 a ${MAX_WORDS} itens no formato { text, start, end, emphasis? }.`
  }
  let previousStart = 0
  for (let i = 0; i < value.length; i += 1) {
    const w = value[i] as Partial<HyperFramesLyricItem> | null
    const at = `item ${i + 1}`
    if (!w || typeof w.text !== 'string' || !w.text.trim() || w.text.length > 200) return `No ${at} de "words", text precisa ter de 1 a 200 caracteres.`
    if (typeof w.start !== 'number' || typeof w.end !== 'number' || !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start < 0 || w.end <= w.start) {
      return `No ${at} de "words", start e end precisam ser segundos, com end maior que start.`
    }
    if (w.start < previousStart) return `O ${at} de "words" começa antes do anterior. Mantenha a ordem cantada.`
    previousStart = w.start
  }
  return null
}

function isAccepted(p: HyperFramesParam, value: unknown): value is ParamValue {
  switch (p.type) {
    case 'color':
      return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
    case 'enum':
      return typeof value === 'string' && (p.options ?? []).includes(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && (p.min === undefined || value >= p.min) && (p.max === undefined || value <= p.max)
    default:
      // Textos opcionais (como `cues`) têm padrão vazio e aceitam vazio.
      return typeof value === 'string' && value.length <= (p.maxLength ?? 200) && (value.trim() !== '' || p.default === '')
  }
}

export class HyperFramesCatalogService {
  private catalog: HyperFramesCatalog | null = null
  private readonly files = new Map<string, Buffer>()

  constructor(private readonly dirOverride?: string) {}

  private get dir(): string {
    return this.dirOverride ?? resolveHyperFramesCatalogDir()
  }

  private load(): HyperFramesCatalog {
    if (!this.catalog) {
      const file = path.join(this.dir, 'catalog.json')
      if (!fs.existsSync(file)) throw new Error(`HYPERFRAMES_CATALOG_MISSING: catálogo não encontrado em ${file}.`)
      this.catalog = JSON.parse(fs.readFileSync(file, 'utf8')) as HyperFramesCatalog
    }
    return this.catalog
  }

  private read(...segments: string[]): Buffer {
    const file = path.join(this.dir, ...segments)
    let buf = this.files.get(file)
    if (!buf) {
      buf = fs.readFileSync(file)
      this.files.set(file, buf)
    }
    return buf
  }

  getPiece(id: string): HyperFramesPiece | null {
    return this.load().pieces.find((p) => p.id === id) ?? null
  }

  search(input: { query?: string; category?: string; orientation?: string }): HyperFramesPiece[] {
    const words = normalize(input.query ?? '').split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOPWORDS.has(w))
    return this.load()
      .pieces.filter((p) => !input.category || p.category === input.category)
      .filter((p) => !input.orientation || p.orientations.includes(input.orientation as 'horizontal' | 'vertical'))
      .map((piece, index) => {
        const strong = normalize(`${piece.id} ${piece.name} ${piece.tags.join(' ')}`)
        const weak = normalize(`${piece.description} ${CATEGORY_WORDS[piece.category]}`)
        const score = words.reduce((sum, w) => sum + (strong.includes(w) ? 3 : 0) + (weak.includes(w) ? 1 : 0), 0)
        return { piece, index, score }
      })
      .filter((r) => words.length === 0 || r.score > 0)
      .sort((a, b) => b.score - a.score || a.index - b.index)
      .map((r) => r.piece)
  }

  compose(input: {
    pieceId: string
    variables?: Record<string, unknown>
    durationSec?: number
    width?: number
    height?: number
  }): HyperFramesComposeResult {
    const piece = this.getPiece(input.pieceId)
    if (!piece) {
      return { ok: false, code: 'HYPERFRAMES_PIECE_NOT_FOUND', message: `Peça "${input.pieceId}" não existe. Consulte os ids em hyperframes_catalog.` }
    }

    const width = input.width ?? 1920
    const height = input.height ?? 1080
    const vertical = height > width
    if (vertical && !piece.orientations.includes('vertical')) {
      const alternatives = this.search({ category: piece.category, orientation: 'vertical' }).map((p) => p.id)
      return {
        ok: false,
        code: 'HYPERFRAMES_ORIENTATION_UNSUPPORTED',
        message: `"${piece.id}" só funciona na horizontal. ${alternatives.length ? `Para vertical, use: ${alternatives.join(', ')}.` : 'Não há peça desta categoria para vertical.'}`,
      }
    }

    const wordsParam = piece.params.find((p) => p.type === 'words')
    let sung: HyperFramesWord[] | null = null
    if (wordsParam) {
      const given = input.variables?.[wordsParam.id]
      if (given === undefined) {
        return { ok: false, code: 'HYPERFRAMES_WORDS_REQUIRED', message: `"${piece.id}" precisa da letra em "words". Leia as frases e os tempos em get_full_lyrics_and_captions e converta para segundos a partir do início do clipe.` }
      }
      const problem = wordsProblem(given)
      if (problem) return { ok: false, code: 'HYPERFRAMES_INVALID_VARIABLE', message: problem }
      sung = expandLyrics(given as HyperFramesLyricItem[])
      if (sung.length > MAX_WORDS) {
        return { ok: false, code: 'HYPERFRAMES_INVALID_VARIABLE', message: `A letra tem ${sung.length} palavras; o máximo por clipe é ${MAX_WORDS}. Divida em mais clipes.` }
      }
    }
    const sungEnd = sung ? Math.max(...sung.map((w) => w.end)) : 0
    const durationSec = input.durationSec ?? (sung ? Number((sungEnd + WORDS_TAIL_SEC).toFixed(3)) : piece.defaultDuration)
    if (!Number.isFinite(durationSec) || durationSec < piece.minDuration || durationSec > piece.maxDuration) {
      return { ok: false, code: 'HYPERFRAMES_DURATION_OUT_OF_RANGE', message: `"${piece.id}" aceita de ${piece.minDuration} a ${piece.maxDuration} segundos.` }
    }

    if (sungEnd > durationSec) {
      return { ok: false, code: 'HYPERFRAMES_INVALID_VARIABLE', message: `A letra em "words" vai até ${sungEnd} s, mas o clipe tem ${durationSec} s. Aumente durationSec ou divida a letra.` }
    }

    const byId = new Map(piece.params.map((p) => [p.id, p]))
    const values: Record<string, ParamValue> = Object.fromEntries(piece.params.map((p) => [p.id, p.default]))
    for (const [id, value] of Object.entries(input.variables ?? {})) {
      const param = byId.get(id)
      if (!param) {
        return { ok: false, code: 'HYPERFRAMES_INVALID_VARIABLE', message: `"${piece.id}" não tem a variável "${id}". Aceitas: ${[...byId.keys()].join(', ') || 'nenhuma'}.` }
      }
      if (param.type === 'words') {
        values[id] = sung!
        continue
      }
      if (!isAccepted(param, value)) {
        return { ok: false, code: 'HYPERFRAMES_INVALID_VARIABLE', message: `Valor inválido em "${id}". Use ${describeAccepted(param)}.` }
      }
      values[id] = value
    }

    const shrink = piece.renderHeight ? Math.min(1, piece.renderHeight / Math.min(width, height)) : 1
    return {
      ok: true,
      piece,
      htmlSource: this.buildHtml(piece, values, durationSec),
      variables: values,
      durationSec,
      width: Math.round((width * shrink) / 2) * 2,
      height: Math.round((height * shrink) / 2) * 2,
      compositionRole: piece.role,
      transparentBackground: piece.transparent,
    }
  }

  private buildHtml(piece: HyperFramesPiece, values: Record<string, ParamValue>, durationSec: number): string {
    // Uma só passada: o texto do usuário nunca é reinterpretado como marca.
    const markup = this.read('pieces', `${piece.id}.html`)
      .toString('utf8')
      .replace(/\{\{(?:(html|js|css):)?(\w+)\}\}/g, (_m, kind: string | undefined, id: string) => {
        if (!kind) return String(durationSec)
        if (kind === 'js') return scriptJson(values[id])
        return kind === 'html' ? escapeHtml(String(values[id])) : String(values[id])
      })

    // A fonte escolhida responde pelo nome da fonte principal da peça.
    const chosenFont = typeof values.fontFamily === 'string' ? values.fontFamily : piece.titleFont
    const fontFaces = piece.fonts.map((family) => {
      const actual = family === piece.titleFont ? chosenFont : family
      const font = this.load().fonts.find((f) => f.family === actual)!
      const data = this.read('fonts', font.file).toString('base64')
      return `@font-face{font-family:"${family}";src:url("data:font/woff2;base64,${data}") format("woff2");font-weight:${font.weights};font-display:block;}`
    })

    const theme: string[] = [`--bg:transparent`]
    if (values.accentColor) theme.push(...['--brand', '--accent', '--accent-2'].map((v) => `${v}:${values.accentColor}`))
    if (values.textColor) theme.push(`--fg:${values.textColor}`)
    if (values.mutedColor) theme.push(`--muted:${values.mutedColor}`)
    if (piece.titleFont) theme.push(`--font-display:"${piece.titleFont}"`, `--font-body:"${piece.titleFont}"`)
    const mono = piece.fonts.find((f) => / Mono$/.test(f))
    if (mono) theme.push(`--font-mono:"${mono}"`)

    const variables = {
      ...piece.forcedVariables,
      ...Object.fromEntries(piece.params.filter((p) => p.via === 'variable').map((p) => [p.id, values[p.id]])),
    }
    const timing = piece.timing === 'hold' ? { native: piece.nativeDuration, inEnd: piece.inEnd, outLen: piece.outLen } : null
    const stage = piece.fluid
      ? 'position:absolute;inset:0;overflow:hidden'
      : 'position:absolute;left:0;top:0;width:1920px;height:1080px;transform-origin:0 0;overflow:hidden'

    return `<!doctype html>
<html lang="pt-BR">
<head>
<style>
${fontFaces.join('\n')}
:root{${theme.join(';')}}
</style>
${piece.libs.map((lib) => `<script>${this.read('lib', `${lib}.min.js`).toString('utf8')}</script>`).join('\n')}
<script>
window.__ATLAS_READY__ = false;
window.__timelines = {};
(function () {
  var variables = ${scriptJson(variables)};
  window.__hyperframes = { getVariables: function () { return Object.assign({}, variables); } };
  var fluid = ${piece.fluid}, fit = ${scriptJson(piece.fit)}, families = ${scriptJson(piece.fonts)};
  var duration = ${durationSec}, fadeOut = ${piece.fadeOut ?? 0}, hold = ${scriptJson(timing)};
  window.addEventListener('error', function (e) { window.__ATLAS_PIECE_ERROR__ = String(e.message || e.error); });

  // Entrada e saída na velocidade original; o tempo extra fica parado no meio.
  function pieceTime(t) {
    if (!hold) return t;
    if (t >= duration - hold.outLen) return hold.native - (duration - t);
    return Math.min(t, hold.native - hold.outLen);
  }
  window.__ATLAS_SEEK__ = function (_frame, timeSec) {
    var t = Math.max(0, pieceTime(timeSec));
    Object.keys(window.__timelines).forEach(function (id) {
      window.__timelines[id].pause().totalTime(t, false);
    });
    if (fadeOut) document.getElementById('atlas-hf-stage').style.opacity = String(Math.max(0, Math.min(1, (duration - timeSec) / fadeOut)));
  };
  // Algumas peças só registram a animação depois de conferir a fonte.
  function waitTimeline(deadline) {
    var registered = Object.keys(window.__timelines).length > 0;
    if (!registered && !window.__ATLAS_PIECE_ERROR__ && Date.now() < deadline) return void setTimeout(function () { waitTimeline(deadline); }, 40);
    if (!registered) window.__ATLAS_PIECE_ERROR__ = window.__ATLAS_PIECE_ERROR__ || 'A peça não registrou animação.';
    // A escala entra só agora: as peças medem o próprio texto ao montar.
    if (!fluid) document.getElementById('atlas-hf-stage').style.transform = 'scale(' + window.innerWidth / 1920 + ')';
    window.__ATLAS_SEEK__(0, 0, 0);
    window.__ATLAS_READY__ = true;
  }
  function boot() {
    // Mesma ligação do runtime HyperFrames: texto por atributo e variável CSS com o nome do parâmetro.
    Object.keys(variables).forEach(function (id) {
      if (typeof variables[id] !== 'object') document.documentElement.style.setProperty('--' + id, String(variables[id]));
    });
    document.querySelectorAll('[data-var-text]').forEach(function (el) {
      var value = variables[el.getAttribute('data-var-text')];
      if (value !== undefined) el.textContent = String(value);
    });
    fit.forEach(function (rule) {
      document.querySelectorAll(rule.selector).forEach(function (el) {
        var width = el.scrollWidth;
        if (width > rule.maxWidth) el.style.fontSize = (parseFloat(getComputedStyle(el).fontSize) * rule.maxWidth) / width + 'px';
      });
    });
    document.querySelectorAll('script[type="text/atlas-piece"]').forEach(function (old) {
      var script = document.createElement('script');
      script.textContent = old.textContent;
      old.replaceWith(script);
    });
    waitTimeline(Date.now() + 5000);
  }
  window.addEventListener('DOMContentLoaded', function () {
    Promise.all(families.map(function (f) { return document.fonts.load('700 40px "' + f + '"', 'Aãç'); })).then(boot, boot);
  });
})();
</script>
</head>
<body>
<div id="atlas-hf-stage" style="${stage}">
${markup}</div>
</body>
</html>`
  }
}

export const defaultHyperFramesCatalogService = new HyperFramesCatalogService()
