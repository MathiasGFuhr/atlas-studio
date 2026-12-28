import type { EditorClip, EditorTimeline } from './types'
import { clipDuration, clipEnd, isEffectClip, isMotionTextClip, isPlaceholderClip, isTextClip } from './timelineOps'

export const SHORT_MOVES = ['still', 'push', 'pull', 'punch'] as const
export const SHORT_LOOKS = ['natural', 'warm', 'cool', 'rich', 'soft'] as const
export const SHORT_OUTRO_LAYOUTS = ['portrait', 'frame', 'verse', 'band', 'record', 'poster'] as const
export type ShortMove = (typeof SHORT_MOVES)[number]
export type ShortLook = (typeof SHORT_LOOKS)[number]
export type ShortOutroLayout = (typeof SHORT_OUTRO_LAYOUTS)[number]

/** Enquadramento vertical de um clipe: onde está o assunto (0 a 1 na imagem original) e o movimento de câmera. */
export type ShortReframe = {
  focusX: number
  focusY: number
  move: ShortMove
  /** Aproximação do plano: 1 mostra a altura inteira da cena. */
  zoom?: number
  /** Impacto na entrada do plano. */
  hit?: 'flash' | 'shake'
  /** Metade da tela quando o plano é dividido. */
  panel?: 'top' | 'bottom'
  /** Pedaço usado numa transição: o movimento continua de onde o plano estava, sem recomeçar. */
  phase?: { offset: number; length: number }
}
export type ShortOutroDirection = {
  layout: ShortOutroLayout
  accent: string
  font: 'serif' | 'sans'
  eyebrow: string
  headline: string
  subline: string
  button: string
  /** Cena do próprio Short usada como imagem do encerramento. */
  clipId: string | null
}
export type ShortDirection = {
  /** O que torna este Short diferente, em português, para o usuário. */
  idea: string
  /** Frase de abertura na tela; vazia quando a imagem já basta. */
  hook: string
  look: ShortLook
  shots: Record<string, ShortReframe>
  /** Nulo quando nem a letra permite um texto próprio: vale o encerramento da coleção. */
  outro: ShortOutroDirection | null
}
export type DirectedShort = { start: number; end: number; direction: ShortDirection }
export type DirectShortsResult = { shorts: DirectedShort[]; source: 'ai' | 'local'; provider: string | null; notice: string | null }

export const LOOK_GRADE: Record<ShortLook, EditorClip['colorGrade']> = {
  natural: null,
  warm: { temperature: 5700, contrast: 1.04, saturation: 1.06 },
  cool: { temperature: 7400, contrast: 1.05, saturation: 0.96 },
  rich: { contrast: 1.1, saturation: 1.14 },
  soft: { contrast: 0.95, saturation: 0.92, gamma: 1.04 },
}

const number = (value: unknown, fallback: number, min: number, max: number) =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback
const oneOf = <T extends string>(list: readonly T[], value: unknown, fallback: T): T => (list.includes(value as T) ? (value as T) : fallback)

/** Texto de tela: uma linha, sem emoji nem links, cortado em palavra inteira. */
export function shortScreenText(value: unknown, max: number): string {
  if (typeof value !== 'string') return ''
  const clean = value
    .replace(/https?:\/\/\S+|www\.\S+/gi, ' ')
    .replace(/[\p{Extended_Pictographic}\p{Cc}\p{Cf}\u{1F1E6}-\u{1F1FF}\uFE0F]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (clean.length <= max) return clean
  const cut = clean.slice(0, max + 1)
  return cut.slice(0, Math.max(cut.lastIndexOf(' '), Math.floor(max * 0.6))).replace(/[\s,;:–—-]+$/g, '')
}

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

/** Cor de destaque sempre legível sobre imagem escurecida. */
export function readableAccent(value: unknown): string {
  let hex = typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : '#e8b765'
  for (let i = 0; i < 20 && luminance(hex) < 0.36; i++) {
    hex = '#' + [1, 3, 5].map((p) => Math.round(parseInt(hex.slice(p, p + 2), 16) * 0.88 + 255 * 0.12).toString(16).padStart(2, '0')).join('')
  }
  return hex
}
export const textOnAccent = (accent: string) => (luminance(accent) > 0.3 ? '#14100c' : '#ffffff')

/** Vale para a resposta da IA e para o que volta da tela: nada fora destes limites chega ao vídeo. */
export function normalizeShortDirection(raw: unknown): ShortDirection {
  const value = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const shots: Record<string, ShortReframe> = {}
  for (const [id, shot] of Object.entries((value.shots && typeof value.shots === 'object' ? value.shots : {}) as Record<string, Partial<ShortReframe> | null>).slice(0, 200)) {
    shots[id] = { focusX: number(shot?.focusX, 0.5, 0, 1), focusY: number(shot?.focusY, 0.5, 0, 1), move: oneOf(SHORT_MOVES, shot?.move, 'still') }
  }
  const outro = (value.outro && typeof value.outro === 'object' ? value.outro : null) as Record<string, unknown> | null
  const headline = shortScreenText(outro?.headline, 64)
  return {
    idea: shortScreenText(value.idea, 200),
    hook: shortScreenText(value.hook, 48),
    look: oneOf(SHORT_LOOKS, value.look, 'natural'),
    shots,
    outro: outro && headline
      ? {
          layout: oneOf(SHORT_OUTRO_LAYOUTS, outro.layout, 'portrait'),
          accent: readableAccent(outro.accent),
          font: outro.font === 'sans' ? 'sans' : 'serif',
          eyebrow: shortScreenText(outro.eyebrow, 30),
          headline,
          subline: shortScreenText(outro.subline, 80),
          button: shortScreenText(outro.button, 26),
          clipId: typeof outro.clipId === 'string' ? outro.clipId : null,
        }
      : null,
  }
}

/** Cenas que aparecem de verdade na imagem, na ordem da música. */
export function shortVisualClips(timeline: EditorTimeline): EditorClip[] {
  const visible = new Set(timeline.tracks.filter((track) => track.kind === 'video' && !track.hidden).map((track) => track.id))
  return timeline.clips
    .filter((clip) => visible.has(clip.trackId) && !isEffectClip(clip) && !isTextClip(clip) && !isPlaceholderClip(clip) && clipDuration(clip) > 0)
    .sort((a, b) => a.start - b.start)
}

/** Um título que o usuário já colocou na abertura vale mais que a frase da IA. */
export const shortOpeningTaken = (timeline: EditorTimeline): boolean =>
  timeline.clips.some((clip) => isTextClip(clip) && clip.start < 3 && clipEnd(clip) > 0 && (isMotionTextClip(clip) || (clip.text?.yPercent ?? 50) < 62))

/** Escala e recorte vertical seguindo o assunto, sem sair da imagem. */
export function reframeCropFilter(reframe: ShortReframe | undefined, w: number, h: number): string {
  const zoom = Math.min(1.6, Math.max(1, reframe?.zoom ?? 1))
  const scale = `scale=${Math.round(w * zoom)}:${Math.round(h * zoom)}:force_original_aspect_ratio=increase:flags=lanczos`
  if (!reframe) return `${scale},crop=${w}:${h}`
  const sharpen = zoom > 1.05 ? ',unsharp=5:5:0.45:5:5:0' : ''
  return `${scale},crop=${w}:${h}:'clip(iw*${reframe.focusX.toFixed(3)}-ow/2,0,iw-ow)':'clip(ih*${reframe.focusY.toFixed(3)}-oh/2,0,ih-oh)'${sharpen}`
}

const SHAKE_SECONDS = 0.36
const FLASH_SECONDS = 0.24

/** Movimento e tremor com precisão de subpixel. `skipped` são os segundos do clipe já exportados em outra parte. */
export function reframeMoveFilter(reframe: ShortReframe | undefined, length: number, fps: number, skipped = 0): string {
  const shaking = reframe?.hit === 'shake'
  if (!reframe || (reframe.move === 'still' && !shaking)) return ''
  const frame = `(in+${Math.round((skipped + (reframe.phase?.offset ?? 0)) * fps)})`
  const total = Math.max(1, Math.round((reframe.phase?.length ?? length) * fps))
  const p = `clip(${frame}/${total},0,1)`
  const travel =
    reframe.move === 'push' ? `0.075*${p}` : reframe.move === 'pull' ? `0.075*(1-${p})`
      : reframe.move === 'punch' ? `0.09*pow(1-clip(${frame}/${Math.max(1, Math.round(fps * 0.4))},0,1),3)` : '0'
  const decay = `(1-clip(${frame}/${Math.max(1, Math.round(fps * SHAKE_SECONDS))},0,1))`
  // A folga da borda acompanha o tremor: a imagem nunca mostra fundo preto.
  const margin = shaking ? `(${travel}+0.05*${decay})` : travel
  const sway = (speed: number) => (shaking ? `+0.022*${decay}*sin(${frame}*${speed})` : '')
  const near = (size: string, speed: number) => `'${size}*(${margin}*0.5${sway(speed)})'`
  const far = (size: string, speed: number) => `'${size}*(1-${margin}*0.5${sway(speed)})'`
  const [x, y] = [2.3, 3.1]
  return `,format=yuva444p,perspective=eval=frame:x0=${near('W', x)}:y0=${near('H', y)}:x1=${far('W', x)}:y1=${near('H', y)}:x2=${near('W', x)}:y2=${far('H', y)}:x3=${far('W', x)}:y3=${far('H', y)},format=rgba`
}

/** Clarão curto na entrada do plano, no tempo do próprio clipe. */
function reframeFlashFilter(reframe: ShortReframe | undefined): string {
  if (reframe?.hit !== 'flash') return ''
  const k = `(1-clip(t/${FLASH_SECONDS},0,1))`
  return `,eq=eval=frame:brightness='0.42*${k}':contrast='1+0.15*${k}',format=rgba`
}

/** Imagem de um clipe que preenche a tela, do recorte ao painel. Sem `reframe`, só escala e centraliza. */
export function reframeVisualFilter(reframe: ShortReframe | undefined, w: number, h: number, length: number, fps: number, skipped = 0): string {
  const gap = reframe?.panel ? Math.max(2, Math.round((h * 0.004) / 2) * 2) : 0
  const height = reframe?.panel ? Math.floor((h - gap) / 4) * 2 : h
  const place = reframe?.panel ? `,pad=${w}:${h}:0:${reframe.panel === 'top' ? 0 : h - height}:color=black@0` : ''
  return `${reframeCropFilter(reframe, w, height)},format=rgba${reframeMoveFilter(reframe, length, fps, skipped)}${reframeFlashFilter(reframe)}${place}`
}
