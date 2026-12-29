import type { EditorClip, EditorTimeline } from './types'
import { EDITOR_DEFAULT_CLIP_ANIMATION } from './types'
import { clipDuration, clipEnd, insertTextClip, isEffectClip, isMotionTextClip, isPlaceholderClip, isTextClip } from './timelineOps'
import { layoutShortCaption } from '../shortCaptions'

export const SHORT_MOVES = ['still', 'push', 'pull', 'punch'] as const
export const SHORT_LOOKS = ['natural', 'warm', 'cool', 'rich', 'soft'] as const
export const SHORT_OUTRO_LAYOUTS = ['portrait', 'frame', 'verse', 'band', 'record', 'poster'] as const
export type ShortMove = (typeof SHORT_MOVES)[number]
export type ShortLook = (typeof SHORT_LOOKS)[number]
export type ShortOutroLayout = (typeof SHORT_OUTRO_LAYOUTS)[number]

/** Enquadramento vertical de um clipe: onde está o assunto (0 a 1 na imagem original) e o movimento de câmera. */
export type ShortReframe = { focusX: number; focusY: number; move: ShortMove }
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

const LOOK_GRADE: Record<ShortLook, EditorClip['colorGrade']> = {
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

/** Aplica a direção só na montagem temporária do corte. A montagem do usuário não muda. */
export function applyShortDirection(timeline: EditorTimeline, direction: ShortDirection): EditorTimeline {
  const media = new Set(shortVisualClips(timeline).map((clip) => clip.id))
  const grade = LOOK_GRADE[direction.look]
  const isWidescreen = timeline.aspect === '16:9'
  let next: EditorTimeline = {
    ...timeline,
    clips: timeline.clips.map((clip) => {
      if (!media.has(clip.id)) return clip
      const rawShot = direction.shots[clip.id]
      if (isWidescreen) {
        // No 16:9 o quadro horizontal é preservado inteiro; só entra o look de cor e eventual movimento central se cover.
        const moveOnly = clip.fit === 'cover' && rawShot && rawShot.move !== 'still'
          ? { focusX: 0.5, focusY: 0.5, move: rawShot.move }
          : undefined
        if (!moveOnly && (!grade || clip.colorGrade)) return clip
        return {
          ...clip,
          ...(moveOnly ? { reframe: moveOnly } : {}),
          ...(grade && !clip.colorGrade ? { colorGrade: { ...grade } } : {}),
        }
      }
      const shot = clip.fit === 'cover' ? rawShot : undefined
      if (!shot) return clip
      return { ...clip, reframe: shot, ...(grade && !clip.colorGrade ? { colorGrade: { ...grade } } : {}) }
    }),
  }
  const HOOK_END = 3
  // Um título que o usuário já colocou na abertura vale mais que a frase da IA.
  const occupied = timeline.clips.some((clip) => isTextClip(clip) && clip.start < HOOK_END && clipEnd(clip) > 0 && (isMotionTextClip(clip) || (clip.text?.yPercent ?? 50) < 62))
  if (!direction.hook || occupied) return next
  const fontFamily = direction.outro?.font === 'serif' ? 'Georgia, serif' : '"Segoe UI", Helvetica, sans-serif'
  const widescreenHook = isWidescreen ? layoutShortCaption(direction.hook, { width: 1920, height: 1080 }, fontFamily) : null
  const inserted = insertTextClip(next, 'classic-minimal', {
    start: 0.1,
    duration: HOOK_END - 0.1,
    exactStart: true,
    forceNewTrack: true,
    title: widescreenHook?.lines.length ? widescreenHook.lines.join('\n') : direction.hook,
    subtitle: '',
  })
  if (!inserted.clipId) return next
  next = {
    ...inserted.timeline,
    clips: inserted.timeline.clips.map((clip) =>
      clip.id === inserted.clipId && clip.text
        ? {
            ...clip,
            fadeIn: 0.2,
            fadeOut: 0.35,
            animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
            text: {
              ...clip.text,
              xPercent: 50,
              yPercent: isWidescreen ? 16 : 18,
              align: 'center' as const,
              ...(isWidescreen ? { shortCaption: true } : {}),
              titleStyle: {
                fontFamily,
                fontWeight: 700,
                color: direction.outro?.accent ?? '#ffffff',
                letterSpacing: '0em',
                textTransform: 'none' as const,
                ...(widescreenHook?.fontPx ? { fontSizePercent: (widescreenHook.fontPx / 1080) * 100 } : {}),
              },
            },
          }
        : clip,
    ),
  }
  return next
}

/** Recorte vertical seguindo o assunto, sem sair da imagem. */
export function reframeCropFilter(reframe: ShortReframe | undefined, w: number, h: number): string {
  if (!reframe) return `crop=${w}:${h}`
  return `crop=${w}:${h}:'clip(iw*${reframe.focusX.toFixed(3)}-ow/2,0,iw-ow)':'clip(ih*${reframe.focusY.toFixed(3)}-oh/2,0,ih-oh)'`
}

/** Movimento lento com precisão de subpixel. `skipped` são os segundos do clipe já exportados em outra parte. */
export function reframeMoveFilter(reframe: ShortReframe | undefined, length: number, fps: number, skipped = 0): string {
  if (!reframe || reframe.move === 'still') return ''
  const frame = `(in+${Math.round(skipped * fps)})`
  const total = Math.max(1, Math.round(length * fps))
  const p = `min(1,${frame}/${total})`
  const margin =
    reframe.move === 'push' ? `0.075*${p}` : reframe.move === 'pull' ? `0.075*(1-${p})` : `0.09*pow(1-min(1,${frame}/${Math.max(1, Math.round(fps * 0.4))}),3)`
  const near = (size: string) => `'${size}*${margin}*0.5'`
  const far = (size: string) => `'${size}-${size}*${margin}*0.5'`
  return `,format=yuva444p,perspective=eval=frame:x0=${near('W')}:y0=${near('H')}:x1=${far('W')}:y1=${near('H')}:x2=${near('W')}:y2=${far('H')}:x3=${far('W')}:y3=${far('H')},format=rgba`
}
