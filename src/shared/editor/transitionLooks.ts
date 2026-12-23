/**
 * Fonte única do visual de cada transição: o player (CSS) e a exportação (FFmpeg) leem a mesma tabela,
 * para que o vídeo exportado mostre a transição escolhida e não um fade genérico.
 */
import { clipDuration, clipEnd, isEffectClip, isPlaceholderClip, isTextClip } from './timelineOps'
import type { EditorClip, EditorTimeline } from './types'

type Accent =
  | 'none' | 'flash' | 'gray' | 'blur' | 'bloom' | 'warm' | 'cool' | 'rgb' | 'noise' | 'scan'
  | 'green' | 'negative' | 'edge' | 'pixel' | 'poster' | 'lens' | 'dark' | 'vivid' | 'zoom'

/** `ffmpeg` roda sobre uma cópia do trecho, que surge e some no meio da transição; `css` usa k = 0..1. */
const ACCENTS: Record<Exclude<Accent, 'none'>, { ffmpeg: string; css: (k: number) => string }> = {
  flash: { ffmpeg: 'eq=brightness=0.45:contrast=1.1', css: (k) => `brightness(${n(1 + 1.3 * k)})` },
  gray: { ffmpeg: 'hue=s=0', css: (k) => `grayscale(${n(k)})` },
  blur: { ffmpeg: 'gblur=sigma=16', css: (k) => `blur(${n(8 * k)}px)` },
  bloom: { ffmpeg: 'gblur=sigma=9,eq=brightness=0.16:saturation=1.3', css: (k) => `blur(${n(4 * k)}px) brightness(${n(1 + 0.45 * k)}) saturate(${n(1 + 0.3 * k)})` },
  warm: { ffmpeg: 'colorbalance=rs=0.35:rm=0.25:bs=-0.25:bm=-0.2,eq=brightness=0.12:saturation=1.3', css: (k) => `sepia(${n(0.7 * k)}) saturate(${n(1 + 0.9 * k)}) brightness(${n(1 + 0.3 * k)})` },
  cool: { ffmpeg: 'colorbalance=rs=-0.2:rm=-0.15:bs=0.3:bm=0.25', css: (k) => `sepia(${n(0.45 * k)}) hue-rotate(${n(170 * k)}deg) saturate(${n(1 + 0.4 * k)})` },
  rgb: { ffmpeg: 'rgbashift=rh=16:bh=-16:gv=4', css: (k) => `contrast(${n(1 + 0.5 * k)}) saturate(${n(1 + 1.2 * k)})` },
  noise: { ffmpeg: 'noise=alls=70:allf=t,hue=s=0.25', css: (k) => `grayscale(${n(0.75 * k)}) contrast(${n(1 + 0.6 * k)})` },
  scan: { ffmpeg: 'drawgrid=width=iw:height=5:thickness=2:color=black@0.55,eq=contrast=1.2', css: (k) => `contrast(${n(1 + 0.4 * k)}) brightness(${n(1 - 0.22 * k)})` },
  green: { ffmpeg: 'colorchannelmixer=rr=0.12:rg=0.1:gr=0.3:gg=0.8:gb=0.2:bb=0.25', css: (k) => `sepia(${n(k)}) hue-rotate(${n(65 * k)}deg) saturate(${n(1 + 1.4 * k)})` },
  negative: { ffmpeg: 'negate', css: (k) => `invert(${n(k)})` },
  edge: { ffmpeg: 'edgedetect=mode=colormix:high=0.1:low=0.03', css: (k) => `contrast(${n(1 + 1.2 * k)}) brightness(${n(1 - 0.2 * k)})` },
  pixel: { ffmpeg: 'pixelize=w=36:h=36', css: (k) => `blur(${n(3 * k)}px) contrast(${n(1 + 0.3 * k)})` },
  poster: { ffmpeg: "lutrgb=r='floor(val/64)*80':g='floor(val/64)*80':b='floor(val/64)*80'", css: (k) => `contrast(${n(1 + 0.9 * k)}) saturate(${n(1 + 0.7 * k)})` },
  lens: { ffmpeg: 'lenscorrection=k1=-0.35:k2=-0.2:i=bilinear', css: () => '' },
  dark: { ffmpeg: 'eq=brightness=-0.4', css: (k) => `brightness(${n(1 - 0.75 * k)})` },
  vivid: { ffmpeg: 'eq=saturation=2.2:contrast=1.25', css: (k) => `saturate(${n(1 + 1.2 * k)}) contrast(${n(1 + 0.25 * k)})` },
  zoom: { ffmpeg: 'crop=iw/1.35:ih/1.35,scale=$W:$H', css: () => '' },
}

/** id do catálogo → [movimento, acento]. Nenhum par se repete (há teste). */
const LOOKS: Record<string, readonly [string, Accent]> = {
  fade: ['fade', 'none'], 'fade-color': ['fadeblack', 'none'], 'fade-grayscale': ['fade', 'gray'],
  'slide-left': ['slideleft', 'none'], 'slide-up': ['slideup', 'none'],
  'wipe-left': ['wipeleft', 'none'], 'wipe-right': ['wiperight', 'none'], 'wipe-up': ['wipeup', 'none'], 'wipe-down': ['wipedown', 'none'],
  'clock-wipe': ['@clock', 'none'], 'circle-open': ['circleopen', 'none'], 'circle-iris': ['circleclose', 'none'],
  'cross-zoom': ['zoomin', 'blur'], 'cross-warp': ['smoothleft', 'lens'], dissolve: ['dissolve', 'none'], pixelize: ['pixelize', 'none'],
  morph: ['fade', 'lens'], ripple: ['circleopen', 'lens'], directional: ['smoothdown', 'none'], 'directional-wipe': ['diagtl', 'none'],
  'simple-zoom': ['zoomin', 'none'], dreamy: ['fade', 'bloom'], 'dreamy-zoom': ['zoomin', 'bloom'], doorway: ['vertopen', 'zoom'],
  swap: ['coverleft', 'none'], flyeye: ['@honeycomb', 'lens'], heart: ['@heart', 'none'], cube: ['slideleft', 'dark'],
  'book-flip': ['squeezev', 'none'], 'whip-pan': ['slideleft', 'blur'],
  'circle-crop': ['circlecrop', 'none'], polka: ['@polka', 'none'], wind: ['hlwind', 'none'], pinwheel: ['@pinwheel', 'none'],
  'radial-wipe': ['radial', 'none'], 'star-wipe': ['@star', 'none'], 'diamond-wipe': ['@diamond', 'none'], 'random-squares': ['@squares', 'none'],
  'band-wipe': ['@bands', 'none'], 'arrow-wipe': ['@arrow', 'none'], 'brush-wipe': ['@brush', 'none'], 'curtain-rise': ['revealup', 'none'],
  curtains: ['vertopen', 'none'], 'horizontal-open': ['horzopen', 'none'], 'vertical-open': ['vertclose', 'none'], 'luma-wipe': ['smoothright', 'none'],
  'wave-wipe': ['@wave', 'none'], 'gooey-wipe': ['@gooey', 'none'], 'flower-wipe': ['@flower', 'none'], 'keyhole-wipe': ['@keyhole', 'none'],
  'glitch-displace': ['fade', 'rgb'], 'glitch-bands': ['@bands', 'rgb'], 'glitch-flicker': ['dissolve', 'negative'], 'glitch-memories': ['hlslice', 'rgb'],
  'tv-static': ['dissolve', 'noise'], 'tv-roll': ['slideup', 'scan'], 'tv-turn-off': ['squeezeh', 'flash'], 'vhs-tracking': ['smoothup', 'noise'],
  datamosh: ['pixelize', 'rgb'], 'code-rain': ['vdslice', 'green'], hologram: ['fade', 'scan'],
  'film-burn': ['dissolve', 'warm'], 'film-dissolve': ['dissolve', 'dark'], 'film-strip': ['slideup', 'warm'], 'photo-develop': ['fade', 'negative'],
  overexposure: ['fadewhite', 'none'], 'flash-fade': ['fade', 'flash'], 'bokeh-dissolve': ['@polka', 'bloom'], 'bloom-dissolve': ['dissolve', 'bloom'], defocus: ['fade', 'blur'],
  'cube-inside': ['slideright', 'dark'], 'grid-flip': ['@chess', 'dark'], sphere: ['circlecrop', 'lens'], tunnel: ['zoomin', 'dark'],
  revolve: ['squeezev', 'dark'], tumble: ['squeezeh', 'dark'], 'simple-flip': ['squeezeh', 'none'], 'page-curl': ['revealleft', 'none'],
  'paper-fold': ['diagbr', 'dark'], 'rotate-scale': ['rectcrop', 'none'],
  'water-drop': ['@drop', 'lens'], swirl: ['@pinwheel', 'lens'], vortex: ['radial', 'lens'], 'heat-haze': ['smoothup', 'warm'],
  'ink-bleed': ['@gooey', 'dark'], smoke: ['smoothup', 'blur'], 'plasma-dissolve': ['dissolve', 'vivid'], perlin: ['distance', 'none'],
  'liquid-fill': ['@liquid', 'none'], butterfly: ['@butterfly', 'none'],
  mosaic: ['@squares', 'pixel'], kaleidoscope: ['@flower', 'vivid'], prisms: ['diagtr', 'rgb'], halftone: ['@polka', 'poster'],
  ascii: ['@squares', 'green'], 'comic-panels': ['wipetl', 'poster'], 'led-wall': ['@chess', 'vivid'], honeycomb: ['@honeycomb', 'none'],
  chessboard: ['@chess', 'none'], 'split-flap': ['@flaps', 'none'], spotlight: ['circleopen', 'dark'], 'lens-flare': ['smoothleft', 'flash'],
  'edge-glow': ['fade', 'edge'], 'zoom-circles': ['circleopen', 'zoom'],
}

export function transitionLook(id: string): { move: string; accent: Accent } {
  const [move, accent] = LOOKS[id] ?? LOOKS.fade!
  return { move, accent }
}

function n(value: number): string {
  return Number(value.toFixed(3)).toString()
}

/** Formas abertas do centro: raio relativo por ângulo (0 = topo, sentido horário). A mesma conta vai ao FFmpeg. */
const SHAPES: Record<string, { js: (a: number, q: number) => number; ff: string }> = {
  '@diamond': { js: (a) => 1 / (Math.abs(Math.cos(a)) + Math.abs(Math.sin(a))), ff: '1/(abs(cos(ANG))+abs(sin(ANG)))' },
  '@star': { js: (a) => 0.62 + 0.38 * Math.cos(5 * a), ff: '0.62+0.38*cos(5*ANG)' },
  '@flower': { js: (a) => 0.76 + 0.24 * Math.cos(6 * a), ff: '0.76+0.24*cos(6*ANG)' },
  '@butterfly': { js: (a) => 0.3 + 0.7 * Math.abs(Math.sin(2 * a)), ff: '0.3+0.7*abs(sin(2*ANG))' },
  '@gooey': { js: (a, q) => 0.8 + 0.13 * Math.sin(3 * a + 6 * q) + 0.07 * Math.sin(7 * a - 9 * q), ff: '0.8+0.13*sin(3*ANG+6*(1-P))+0.07*sin(7*ANG-9*(1-P))' },
  '@drop': { js: (a) => 0.6 + 0.4 * Math.pow(Math.max(0, Math.cos(a)), 6), ff: '0.6+0.4*pow(max(0,cos(ANG)),6)' },
  '@keyhole': { js: (a) => 0.5 + 0.5 * Math.pow(Math.max(0, -Math.cos(a)), 10), ff: '0.5+0.5*pow(max(0,-cos(ANG)),10)' },
  '@heart': {
    js: (a) => (2 - 2 * Math.cos(a) + (Math.cos(a) * Math.sqrt(Math.abs(Math.sin(a)))) / (Math.cos(a) + 1.4)) / 4,
    ff: '(2-2*cos(ANG)+cos(ANG)*sqrt(abs(sin(ANG)))/(cos(ANG)+1.4))/4',
  },
}

/** Bordas que varrem a tela: posição 0..1 da borda ao longo do outro eixo. */
const EDGES: Record<string, { axis: 'x' | 'up'; js: (v: number, q: number) => number; ff: string }> = {
  '@wave': { axis: 'x', js: (v, q) => q * 1.2 - 0.1 + 0.09 * Math.sin(v * 12.566), ff: '(1-P)*1.2-0.1+0.09*sin(Y/H*12.566)' },
  '@arrow': { axis: 'x', js: (v, q) => q * 1.35 - Math.abs(v - 0.5) * 0.7, ff: '(1-P)*1.35-abs(Y/H-0.5)*0.7' },
  '@brush': { axis: 'x', js: (v, q) => q * 1.3 - 0.15 + 0.08 * Math.sin(v * 41) + 0.06 * Math.sin(v * 97), ff: '(1-P)*1.3-0.15+0.08*sin(Y/H*41)+0.06*sin(Y/H*97)' },
  '@liquid': { axis: 'up', js: (v, q) => q * 1.2 - 0.1 + 0.07 * Math.sin(v * 9.4 + 9 * q), ff: '(1-P)*1.2-0.1+0.07*sin(X/W*9.4+9*(1-P))' },
}

const ANGLE = 'atan2(X-W/2,H/2-Y)'
const CLOCKWISE = `mod(${ANGLE}+2*PI,2*PI)`

const TILES: Record<string, string> = {
  '@clock': `if(lt(${CLOCKWISE},(1-P)*2*PI),B,A)`,
  '@pinwheel': `if(lt(mod(${CLOCKWISE},PI/4),(1-P)*PI/4),B,A)`,
  '@bands': 'if(lt(mod(Y/H*8,1),1-P),B,A)',
  '@flaps': 'if(lt(mod(X/W*10,1),1-P),B,A)',
  '@polka': 'if(lt(hypot(mod(X,W/16)-W/32,mod(Y,W/16)-W/32),(1-P)*W/16*0.72),B,A)',
  '@honeycomb': 'if(lt(hypot(mod(X+W/32*mod(floor(Y/(W/16)),2),W/16)-W/32,mod(Y,W/16)-W/32),(1-P)*W/16*0.72),B,A)',
  '@chess': 'A+(B-A)*clip((1-P)*2-mod(floor(X/(W/8))+floor(Y/(W/8)),2),0,1)',
  '@squares': 'if(lt(mod(abs(sin(floor(X/(W/16))*12.9+floor(Y/(W/16))*78.2)*4375.85),1),1-P),B,A)',
}

function shapeRadius(shape: (a: number, q: number) => number, a: number, q: number): number {
  return q * 1.15 * shape(a, q) + 1.2 * Math.pow(q, 6)
}

function customExpression(move: string): string {
  const shape = SHAPES[move]
  if (shape) {
    // Sem st()/ld(): o xfade divide o quadro entre threads e as variáveis se misturam.
    const radius = shape.ff.replaceAll('ANG', ANGLE)
    return `if(lt(hypot(X-W/2,Y-H/2)/hypot(W/2,H/2),(1-P)*1.15*(${radius})+1.2*pow(1-P,6)),B,A)`
  }
  const edge = EDGES[move]
  if (edge) return `if(lt(${edge.axis === 'x' ? 'X/W' : '1-Y/H'},${edge.ff}),B,A)`
  return TILES[move]!
}

/** Cadeia que mistura `[a]` e `[b]` (mesmo tamanho, fps e duração) e devolve `[out]`. */
export function transitionMixFilters(input: {
  id: string; a: string; b: string; out: string; duration: number; fps: number; width: number; height: number
}): string[] {
  const { move, accent } = transitionLook(input.id)
  const d = input.duration
  const custom = move.startsWith('@')
  const prep = (label: string) => `[${label}]fps=${input.fps},settb=AVTB,format=${custom ? 'rgba' : 'gbrap'}[${label}x]`
  const head = [prep(input.a), prep(input.b)]
  let mix = `[${input.a}x][${input.b}x]xfade=transition=${move}:duration=${d.toFixed(3)}:offset=0,format=rgba`
  if (custom) {
    // A forma é calculada pequena, em preto e branco, e ampliada: em tamanho cheio custaria ~10 s por transição.
    const mw = Math.max(2, Math.round(input.width / 3))
    const mh = Math.max(2, Math.round(input.height / 3))
    const flat = (color: string, label: string) =>
      `color=c=${color}:s=${mw}x${mh}:r=${input.fps}:d=${(d + 0.2).toFixed(3)},settb=AVTB,format=gray[${input.out}${label}]`
    head.push(
      flat('black', 'k'), flat('white', 'w'),
      `[${input.out}k][${input.out}w]xfade=transition=custom:expr='${customExpression(move)}':duration=${d.toFixed(3)}:offset=0,scale=${input.width}:${input.height}:flags=bicubic,format=gray[${input.out}m]`,
      `[${input.b}x][${input.out}m]alphamerge[${input.out}n]`,
    )
    mix = `[${input.a}x][${input.out}n]overlay=format=auto:eof_action=pass,format=rgba`
  }
  if (accent === 'none') return [...head, `${mix}[${input.out}]`]
  const chain = ACCENTS[accent].ffmpeg.replace('$W', String(input.width)).replace('$H', String(input.height))
  const half = (d / 2).toFixed(3)
  return [
    ...head,
    `${mix},split[${input.out}p][${input.out}q]`,
    // O acento cresce até o meio da troca e some antes do fim: nunca "liga" de repente sobre o clipe.
    `[${input.out}q]${chain},format=rgba,fade=t=in:st=0:d=${half}:alpha=1,fade=t=out:st=${half}:d=${half}:alpha=1[${input.out}r]`,
    `[${input.out}p][${input.out}r]overlay=format=auto:eof_action=pass[${input.out}]`,
  ]
}

export type TransitionSideStyle = { opacity: number; transform: string; filter: string; clipPath: string; mask: string; maskSize: string }
export type TransitionPreview = { out: TransitionSideStyle; in: TransitionSideStyle; front: 'out' | 'in' }

const plain = (): TransitionSideStyle => ({ opacity: 1, transform: '', filter: '', clipPath: '', mask: '', maskSize: '' })

/** Visual da troca no player em `p` (0 → 1). `aspect` = largura ÷ altura. */
export function transitionPreview(id: string, p: number, aspect: number): TransitionPreview {
  const { move, accent } = transitionLook(id)
  const q = Math.max(0, Math.min(1, p))
  const out = plain()
  const inn = plain()
  let front: 'out' | 'in' = 'out'
  const pct = (value: number) => `${n(value * 100)}%`
  const corner = Math.hypot(aspect, 1)

  const shape = SHAPES[move]
  const edge = EDGES[move]
  if (shape) {
    front = 'in'
    const points: string[] = []
    for (let i = 0; i < 72; i += 1) {
      const a = (i / 72) * Math.PI * 2
      const r = (shapeRadius(shape.js, a, q) * corner) / 2
      points.push(`${pct(0.5 + (Math.sin(a) * r) / aspect)} ${pct(0.5 - Math.cos(a) * r)}`)
    }
    inn.clipPath = `polygon(${points.join(',')})`
  } else if (edge) {
    front = 'in'
    const points = Array.from({ length: 49 }, (_, i) => {
      const v = i / 48
      const at = edge.js(v, q)
      return edge.axis === 'x' ? `${pct(at)} ${pct(v)}` : `${pct(v)} ${pct(1 - at)}`
    })
    inn.clipPath = `polygon(${edge.axis === 'x' ? '-20% 0%' : '0% 120%'},${points.join(',')},${edge.axis === 'x' ? '-20% 100%' : '100% 120%'})`
  } else if (move.startsWith('@')) {
    front = 'in'
    const cell = `${n(100 / 16)}% ${n((100 / 16) * aspect)}%`
    const dot = `radial-gradient(circle at center, #000 ${n(q * 0.72 * 141.4)}%, transparent ${n(q * 0.72 * 141.4 + 0.5)}%)`
    if (move === '@clock') inn.mask = `conic-gradient(#000 ${n(q * 360)}deg, transparent 0)`
    else if (move === '@pinwheel') inn.mask = `repeating-conic-gradient(#000 0 ${n(q * 45)}deg, transparent ${n(q * 45)}deg 45deg)`
    else if (move === '@bands') inn.mask = `repeating-linear-gradient(180deg, #000 0 ${pct(q / 8)}, transparent ${pct(q / 8)} 12.5%)`
    else if (move === '@flaps') inn.mask = `repeating-linear-gradient(90deg, #000 0 ${pct(q / 10)}, transparent ${pct(q / 10)} 10%)`
    else if (move === '@polka' || move === '@honeycomb') {
      inn.mask = dot
      inn.maskSize = cell
    } else if (move === '@chess') {
      const even = `rgba(0,0,0,${n(Math.min(1, q * 2))})`
      const odd = `rgba(0,0,0,${n(Math.max(0, q * 2 - 1))})`
      inn.mask = `repeating-conic-gradient(${odd} 0 25%, ${even} 0 50%)`
      inn.maskSize = `25% ${n(25 * aspect)}%`
    } else inn.opacity = q
  } else {
    const soft = (deg: number) => {
      const at = q * 1.4 - 0.4
      out.mask = `linear-gradient(${deg}deg, transparent ${pct(at)}, #000 ${pct(at + 0.4)})`
    }
    const move1 = /^(slide|cover|reveal)(left|right|up|down)$/.exec(move)
    if (move1) {
      const [, kind, dir] = move1
      const axis = dir === 'left' || dir === 'right' ? 'X' : 'Y'
      const sign = dir === 'left' || dir === 'up' ? -1 : 1
      if (kind !== 'cover') out.transform = `translate${axis}(${pct(sign * q)})`
      if (kind !== 'reveal') inn.transform = `translate${axis}(${pct(-sign * (1 - q))})`
      if (kind === 'cover') front = 'in'
    } else if (move === 'wipeleft') out.clipPath = `inset(0 ${pct(q)} 0 0)`
    else if (move === 'wiperight') out.clipPath = `inset(0 0 0 ${pct(q)})`
    else if (move === 'wipeup') out.clipPath = `inset(0 0 ${pct(q)} 0)`
    else if (move === 'wipedown') out.clipPath = `inset(${pct(q)} 0 0 0)`
    else if (move === 'wipetl') out.clipPath = `inset(0 ${pct(q)} ${pct(q)} 0)`
    else if (move === 'smoothleft') soft(270)
    else if (move === 'smoothright') soft(90)
    else if (move === 'smoothup') soft(0)
    else if (move === 'smoothdown') soft(180)
    else if (move === 'hlwind' || move === 'hlslice') soft(270)
    else if (move === 'vdslice') soft(180)
    else if (move === 'diagtl') soft(315)
    else if (move === 'diagtr') soft(45)
    else if (move === 'diagbr') soft(135)
    else if (move === 'circleopen') out.mask = `radial-gradient(circle, transparent ${pct(q * 1.4 - 0.4)}, #000 ${pct(q * 1.4)})`
    else if (move === 'circleclose') out.mask = `radial-gradient(circle, #000 ${pct((1 - q) * 1.4 - 0.4)}, transparent ${pct((1 - q) * 1.4)})`
    else if (move === 'vertopen') out.mask = `linear-gradient(90deg, #000 ${pct(0.5 - q * 0.7)}, transparent ${pct(0.7 - q * 0.7)} ${pct(0.3 + q * 0.7)}, #000 ${pct(0.5 + q * 0.7)})`
    else if (move === 'horzopen') out.mask = `linear-gradient(180deg, #000 ${pct(0.5 - q * 0.7)}, transparent ${pct(0.7 - q * 0.7)} ${pct(0.3 + q * 0.7)}, #000 ${pct(0.5 + q * 0.7)})`
    else if (move === 'vertclose') out.clipPath = `inset(0 ${pct(q / 2)})`
    else if (move === 'circlecrop' || move === 'rectcrop') {
      // Fecha no preto e reabre no próximo clipe.
      const side = q < 0.5 ? out : inn
      const open = Math.abs(1 - 2 * q)
      side.clipPath = move === 'circlecrop' ? `circle(${pct(open * 0.72)} at 50% 50%)` : `inset(${pct((1 - open) / 2)})`
      ;(q < 0.5 ? inn : out).opacity = 0
    } else if (move === 'fadeblack' || move === 'fadewhite') {
      out.opacity = Math.max(0, 1 - 2 * q)
      inn.opacity = Math.max(0, 2 * q - 1)
      if (move === 'fadewhite') {
        out.opacity = q < 0.5 ? 1 : 0
        inn.opacity = 1
        out.filter = inn.filter = `brightness(${n(1 + 7 * Math.sin(Math.PI * q))})`
      }
    } else if (move === 'squeezeh') out.transform = `scaleY(${n(Math.max(0.001, 1 - q))})`
    else if (move === 'squeezev') out.transform = `scaleX(${n(Math.max(0.001, 1 - q))})`
    else if (move === 'zoomin') {
      out.transform = `scale(${n(1 + Math.min(1, q * 2) * 1.5)})`
      out.opacity = Math.max(0, Math.min(1, 2 - 2 * q))
    } else if (move === 'radial') out.mask = `conic-gradient(from 180deg, transparent ${n(q * 400 - 40)}deg, #000 ${n(q * 400)}deg)`
    else if (move === 'pixelize') {
      out.opacity = 1 - q
      out.filter = inn.filter = `blur(${n(5 * Math.sin(Math.PI * q))}px)`
    } else out.opacity = 1 - q
  }

  if (accent !== 'none') {
    const k = Math.sin(Math.PI * q)
    const css = ACCENTS[accent].css(k)
    for (const side of [out, inn]) {
      if (css) side.filter = [side.filter, css].filter(Boolean).join(' ')
      if (accent === 'zoom' || accent === 'lens') side.transform = [side.transform, `scale(${n(1 + (accent === 'zoom' ? 0.35 : 0.14) * k)})`].filter(Boolean).join(' ')
    }
  }
  return { out, in: inn, front }
}

export type TransitionPair = { from: EditorClip; to: EditorClip; duration: number; start: number; end: number }

/** Quem entra por uma transição não entra de novo com fade ou animação própria (a imagem piscaria). */
export function withoutOwnEntrance(clip: EditorClip): EditorClip {
  if (!clip.fadeIn && !clip.animation?.inId) return clip
  return { ...clip, fadeIn: 0, animation: { ...clip.animation, inId: null } }
}

function isPictureClip(clip: EditorClip): boolean {
  return !isEffectClip(clip) && !isTextClip(clip) && !isPlaceholderClip(clip)
}

/** Trocas reais da timeline: transição de saída cujo próximo clipe da mesma faixa começa colado. */
export function transitionPairs(timeline: EditorTimeline): TransitionPair[] {
  const pairs: TransitionPair[] = []
  const tolerance = 1.5 / Math.max(1, timeline.fps)
  for (const track of timeline.tracks) {
    if (track.kind !== 'video' || track.hidden) continue
    const clips = timeline.clips.filter((clip) => clip.trackId === track.id && isPictureClip(clip)).sort((a, b) => a.start - b.start)
    clips.forEach((from, index) => {
      const to = clips[index + 1]
      const trans = from.transitionOut
      if (!to || !trans || !(trans.duration > 0) || from.animation?.outId) return
      const end = clipEnd(from)
      if (Math.abs(to.start - end) > tolerance) return
      const duration = Math.min(trans.duration, clipDuration(from) * 0.5)
      if (duration * timeline.fps < 2) return
      pairs.push({ from, to, duration, start: end - duration, end })
    })
  }
  return pairs
}
