import { clipEnd, isMotionTextClip, isTextClip } from './editor/timelineOps'
import { resolveTextPresentation } from './editor/textStyleResolve'
import type { EditorTimeline } from './editor/types'
import type { TranscriptCue } from './shorts'

/**
 * Legenda de vídeo vertical. No celular, a base do Short fica sob o título e os botões do YouTube:
 * o bloco fica no terço inferior, acima dessa área e abaixo da marca d'água central.
 */
export const SHORT_CAPTION_CENTER_Y = 67
/** Texto que ficaria sobre a marca central enquanto há uma legenda embaixo. */
const ABOVE_MARK_Y = 32
const SAFE_WIDTH = 0.8
const TARGET_SIZE = 0.044
const MIN_SIZE = 0.03
const MAX_LINES = 3
export const SHORT_CAPTION_LINE_HEIGHT = 1.22

const WIDE_FONTS: Array<[RegExp, number]> = [
  [/arial black/i, 1.24],
  [/verdana|courier|consolas/i, 1.16],
  [/tahoma|comic/i, 1.06],
]

/** Largura estimada em "em", com folga: o texto nunca pode passar da área segura. */
export function estimateTextEm(text: string, fontFamily = ''): number {
  let total = 0
  for (const char of text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')) {
    if (/[ilj.,:;'!|]/.test(char)) total += 0.3
    else if (/[ frtI()\-"]/.test(char)) total += 0.38
    else if (/[mwMW@%]/.test(char)) total += 0.95
    else if (/[A-Z]/.test(char)) total += 0.72
    else total += 0.58
  }
  return total * (WIDE_FONTS.find(([pattern]) => pattern.test(fontFamily.split(',')[0] ?? ''))?.[1] ?? 1)
}

function wrapBalanced(words: string[], maxEm: number, family: string): string[] | null {
  const wrap = (limit: number): string[] | null => {
    const lines: string[] = []
    for (const word of words) {
      if (estimateTextEm(word, family) > limit) return null
      const next = lines.length ? `${lines[lines.length - 1]} ${word}` : word
      if (lines.length && estimateTextEm(next, family) <= limit) lines[lines.length - 1] = next
      else lines.push(word)
    }
    return lines
  }
  const base = wrap(maxEm)
  if (!base || base.length > MAX_LINES) return null
  // Mesma quantidade de linhas, com a menor largura possível: evita uma palavra sozinha no fim.
  let best = base
  for (let limit = maxEm * 0.95; limit > maxEm * 0.4; limit -= maxEm * 0.05) {
    const next = wrap(limit)
    if (!next || next.length > base.length) break
    best = next
  }
  return best
}

/** Quebra e tamanho para caber inteiro na área segura. Nenhuma palavra é cortada nem trocada por reticências. */
export function layoutShortCaption(
  text: string,
  frame: { width: number; height: number },
  fontFamily = '',
): { lines: string[]; fontPx: number } {
  const words = text.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (words.length === 0) return { lines: [], fontPx: 0 }
  const available = frame.width * SAFE_WIDTH
  for (let size = TARGET_SIZE; size >= MIN_SIZE - 1e-9; size -= 0.002) {
    const fontPx = Math.round(frame.height * size)
    const lines = wrapBalanced(words, available / fontPx, fontFamily)
    if (lines) return { lines, fontPx }
  }
  // Texto fora do comum: mantém tudo em até 3 linhas e reduz o necessário.
  const third = Math.ceil(words.length / MAX_LINES)
  const lines = [0, 1, 2].map((i) => words.slice(i * third, (i + 1) * third).join(' ')).filter(Boolean)
  const widest = Math.max(...lines.map((line) => estimateTextEm(line, fontFamily)))
  return { lines, fontPx: Math.max(8, Math.floor(Math.min(frame.height * MIN_SIZE, available / widest))) }
}

/** Adapta os textos simples do vídeo horizontal ao Short. A timeline original não é alterada. */
export function fitShortCaptions(timeline: EditorTimeline): EditorTimeline {
  if (timeline.aspect !== '9:16') return timeline
  const frame = { width: 1080, height: 1920 }
  const hidden = new Set(timeline.tracks.filter((track) => track.hidden).map((track) => track.id))
  const shownY = (clip: EditorTimeline['clips'][number]) =>
    isTextClip(clip) && clip.text && !isMotionTextClip(clip) && !hidden.has(clip.trackId) ? resolveTextPresentation(clip.text)?.yPercent ?? null : null
  const captions = timeline.clips.filter((clip) => (shownY(clip) ?? 0) >= 62)
  return {
    ...timeline,
    clips: timeline.clips.map((clip) => {
      if (!isTextClip(clip) || !clip.text || isMotionTextClip(clip) || !(clipEnd(clip) > clip.start)) return clip
      const shown = resolveTextPresentation(clip.text)
      if (!shown) return clip
      const title = layoutShortCaption(shown.title, frame, shown.titleStyle.fontFamily)
      const subtitle = layoutShortCaption(shown.subtitle, frame, shown.subtitleStyle?.fontFamily)
      // Base e centro vão para a altura da legenda, livre da marca; títulos do alto ficam onde estão.
      const meetsCaption = shown.yPercent < 62 && captions.some((other) => other.start < clipEnd(clip) && clipEnd(other) > clip.start)
      const yPercent = shown.yPercent < 38 ? shown.yPercent : meetsCaption ? ABOVE_MARK_Y : SHORT_CAPTION_CENTER_Y
      return {
        ...clip,
        text: {
          ...clip.text,
          title: title.lines.join('\n'),
          subtitle: subtitle.lines.join('\n'),
          align: 'center' as const,
          xPercent: 50,
          yPercent,
          titleStyle: { ...clip.text.titleStyle, fontSizePercent: (title.fontPx || frame.height * TARGET_SIZE) / frame.height * 100 },
          subtitleStyle: shown.subtitleStyle
            ? { ...clip.text.subtitleStyle, fontSizePercent: Math.min(shown.subtitleStyle.fontSizePercent, (subtitle.fontPx || 40) / frame.height * 100) }
            : clip.text.subtitleStyle,
          shortCaption: true,
        },
      }
    }),
  }
}

function assTime(seconds: number): string {
  const cs = Math.max(0, Math.round(seconds * 100))
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${Math.floor(cs / 360000)}:${pad(Math.floor(cs / 6000) % 60)}:${pad(Math.floor(cs / 100) % 60)}.${pad(cs % 100)}`
}

/** Legenda do Estúdio de Shorts com o mesmo tamanho, quebra e altura dos Shorts do Editor. */
export function buildShortCaptionAss(cues: TranscriptCue[], frame: { width: number; height: number }): string {
  const y = Math.round((frame.height * SHORT_CAPTION_CENTER_Y) / 100)
  const events = cues.flatMap((cue) => {
    const { lines, fontPx } = layoutShortCaption(cue.text.replace(/[{}\\]/g, ' '), frame, 'Arial')
    if (!lines.length) return []
    // No ASS, "Fontsize" é a altura da linha da Arial, cerca de 1,15 vez o corpo do texto.
    const style = `{\\an5\\pos(${Math.round(frame.width / 2)},${y})\\fs${Math.round(fontPx * 1.15)}}`
    return [`Dialogue: 0,${assTime(cue.start)},${assTime(cue.end)},Short,,0,0,0,,${style}${lines.join('\\N')}`]
  })
  if (!events.length) return ''
  const outline = Math.max(2, Math.round(frame.height * 0.0024))
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${frame.width}
PlayResY: ${frame.height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Short,Arial,80,&H00FFFFFF,&H00FFFFFF,&H30000000,&H70000000,-1,0,0,0,100,100,0,0,1,${outline},${outline},5,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`
}
