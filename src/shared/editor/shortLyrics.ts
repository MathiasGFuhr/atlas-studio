import type { TranscriptCue } from '../shorts'
import { clipEnd, isMotionTextClip, isTextClip } from './timelineOps'
import { resolveTextPresentation } from './textStyleResolve'
import type { EditorTimeline } from './types'

export const SHORT_LYRIC_STYLES = ['impact', 'elegant', 'clean'] as const
export const SHORT_LYRIC_POSITIONS = ['low', 'high'] as const
export type ShortLyricStyle = (typeof SHORT_LYRIC_STYLES)[number]
export type ShortLyricPosition = (typeof SHORT_LYRIC_POSITIONS)[number]
export type ShortLyrics = { style: ShortLyricStyle; position: ShortLyricPosition; /** Palavras fortes, na cor de destaque. */ emphasis: string[] }

const FRAME = { width: 1080, height: 1920 }
/** Acima dos botões do YouTube e abaixo da marca central; ou no alto, abaixo da barra do celular. */
const Y: Record<ShortLyricPosition, number> = { low: 1290, high: 420 }
const HOOK_Y = 400
const HOOK = { start: 0.12, end: 3.1 }
const SAFE = 900

type Look = { font: string; sizes: { lyric: number; hook: number; min: number }; upper: boolean; em: number; outline: number; shadow: number; line: number }
const LOOKS: Record<ShortLyricStyle, Look> = {
  impact: { font: 'Atlas Short Sans', sizes: { lyric: 112, hook: 130, min: 60 }, upper: true, em: 0.68, outline: 5, shadow: 3, line: 1.0 },
  clean: { font: 'Atlas Short Sans', sizes: { lyric: 92, hook: 108, min: 56 }, upper: false, em: 0.54, outline: 4, shadow: 2, line: 1.06 },
  elegant: { font: 'Instrument Serif', sizes: { lyric: 128, hook: 148, min: 68 }, upper: false, em: 0.44, outline: 2, shadow: 3, line: 0.96 },
}

const plain = (word: string) => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')
const wordsOf = (text: string) => text.replace(/\[[^\]]*\]/g, ' ').replace(/[{}\\]/g, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
const width = (text: string, look: Look, size: number) => [...text].reduce((sum, char) => sum + (/[ilj.,:;'!| ]/i.test(char) ? 0.5 : /[mw]/i.test(char) ? 1.4 : 1), 0) * look.em * size

/** Legendas simples que o usuário pôs no clipe: valem mais que a transcrição, porque podem ter sido corrigidas. */
export function captionClips(timeline: EditorTimeline) {
  const hidden = new Set(timeline.tracks.filter((track) => track.hidden).map((track) => track.id))
  return timeline.clips.filter((clip) => isTextClip(clip) && clip.text && !isMotionTextClip(clip) && !hidden.has(clip.trackId) && (resolveTextPresentation(clip.text)?.yPercent ?? 0) >= 62)
}

/** Letra do Short e a montagem sem as legendas que ela substitui. */
export function takeShortLyrics(timeline: EditorTimeline, transcript: TranscriptCue[]): { timeline: EditorTimeline; cues: TranscriptCue[] } {
  const captions = captionClips(timeline)
  const typed = captions.map((clip) => ({ start: clip.start, end: clipEnd(clip), text: clip.text!.title.replace(/\n/g, ' ').trim() })).filter((cue) => cue.text)
  const cues = (typed.length ? typed : transcript).slice().sort((a, b) => a.start - b.start)
  if (!cues.length) return { timeline, cues }
  const ids = new Set(captions.map((clip) => clip.id))
  return { timeline: { ...timeline, clips: timeline.clips.filter((clip) => !ids.has(clip.id)) }, cues }
}

/** Blocos de até 5 palavras, no tempo do verso, sem deixar palavra sozinha nem bloco rápido demais para ler. */
export function lyricBlocks(cues: TranscriptCue[], until: number): TranscriptCue[] {
  const blocks: TranscriptCue[] = []
  for (const [index, cue] of cues.entries()) {
    const words = wordsOf(cue.text)
    const end = Math.min(cue.end, cues[index + 1]?.start ?? Infinity)
    const span = end - cue.start
    if (!words.length || span < 0.15 || cue.start >= until - 0.2) continue
    const count = Math.max(1, Math.min(Math.ceil(words.length / 5), Math.floor(span / 0.7) || 1))
    const groups: string[][] = []
    let at = 0
    for (let left = count; left > 0; left--) {
      const ideal = Math.ceil((words.length - at) / left)
      // Uma vírgula perto do ponto de quebra é o melhor lugar para respirar.
      const comma = left > 1 ? [ideal, ideal - 1, ideal + 1].find((size) => size > 1 && /[,;:.!?]$/.test(words[at + size - 1] ?? '') && words.length - at - size >= left - 1) : undefined
      const size = comma ?? ideal
      groups.push(words.slice(at, at + size))
      at += size
    }
    const weight = (group: string[]) => group.reduce((sum, word) => sum + word.length + 1, 0)
    const total = groups.reduce((sum, group) => sum + weight(group), 0)
    let start = cue.start
    for (const group of groups.filter((item) => item.length)) {
      const stop = start + (span * weight(group)) / total
      const shown = Math.min(stop, until)
      if (shown - start > 0.12) blocks.push({ start: Math.max(0, start), end: shown, text: group.join(' ') })
      start = stop
    }
  }
  return blocks
}

function wrap(words: string[], look: Look, target: number, maxLines: number): { lines: string[][]; size: number } {
  const text = (word: string) => (look.upper ? word.toLocaleUpperCase() : word)
  for (let size = target; ; size -= 4) {
    for (let count = 1; count <= maxLines; count++) {
      // Todas as quebras em `count` linhas, ficando com a de linha mais larga menor.
      let best: { lines: string[][]; widest: number } | null = null
      const place = (from: number, left: number, lines: string[][]) => {
        if (left === 1) {
          const all = [...lines, words.slice(from)]
          const widest = Math.max(...all.map((line) => width(line.map(text).join(' '), look, size)))
          if (!best || widest < best.widest) best = { lines: all, widest }
          return
        }
        for (let cut = from + 1; cut <= words.length - left + 1; cut++) place(cut, left - 1, [...lines, words.slice(from, cut)])
      }
      if (words.length >= count) place(0, count, [])
      const found = best as { lines: string[][]; widest: number } | null
      if (found && (found.widest <= SAFE || (size <= look.sizes.min && count === Math.min(maxLines, words.length)))) {
        return { lines: found.lines, size: found.widest <= SAFE ? size : Math.max(24, Math.floor((size * SAFE) / found.widest)) }
      }
    }
  }
}

const time = (seconds: number) => {
  const cs = Math.max(0, Math.round(seconds * 100))
  const two = (value: number) => String(value).padStart(2, '0')
  return `${Math.floor(cs / 360000)}:${two(Math.floor(cs / 6000) % 60)}:${two(Math.floor(cs / 100) % 60)}.${two(cs % 100)}`
}
/** No ASS a cor é BGR. */
const color = (hex: string) => `&H${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}&`.toUpperCase()

/** Uma palavra por bloco no máximo: destaque em tudo não destaca nada. */
function strongWord(words: string[], emphasis: Set<string>, index: number): number {
  const chosen = words.findIndex((word) => emphasis.has(plain(word)))
  if (chosen >= 0 || emphasis.size > 0 || index % 2) return chosen
  const longest = words.reduce((best, word, i) => (plain(word).length > plain(words[best]!).length ? i : best), 0)
  return plain(words[longest]!).length >= 6 ? longest : -1
}

/** Letra e frase de abertura em ASS, no quadro 1080 × 1920. Vazio quando não há o que escrever. */
export function buildShortTextAss(input: {
  cues: TranscriptCue[]
  hook: string
  lyrics: ShortLyrics
  accent: string
  /** Quando o encerramento entra: nada fica por cima dele. */
  until: number
}): string {
  const { lyrics, until } = input
  const look = LOOKS[lyrics.style]
  const accent = color(/^#[0-9a-f]{6}$/i.test(input.accent) ? input.accent : '#e8b765')
  const emphasis = new Set(lyrics.emphasis.flatMap(wordsOf).map(plain).filter(Boolean))
  const events: string[] = []
  // O espaço da fonte pesada é estreito demais para ler de relance.
  const space = lyrics.style === 'elegant' ? ' ' : '{\\fsp10} {\\fsp0}'
  const render = (words: string[], strong: number, lines: string[][], tag: (index: number) => string) => {
    let index = 0
    return lines.map((line) => line.map((word) => {
      const i = index++
      const clean = word.replace(/[,;:]+$/, '') || word
      const shown = look.upper ? clean.toLocaleUpperCase() : clean
      const on = i === strong ? `\\1c${accent}${lyrics.style === 'elegant' ? '\\i1' : ''}` : `\\1c&HFFFFFF&${lyrics.style === 'elegant' ? '\\i0' : ''}`
      return `{${on}${tag(i)}}${shown}`
    }).join(space)).join('\\N')
  }
  // `\fs` conta a altura inteira da linha; as fontes do Short têm cerca de 1,1 e 1,3 vez o corpo.
  const fs = (size: number) => Math.round(size * (lyrics.style === 'elegant' ? 1.3 : 1.09))

  const hookWords = wordsOf(input.hook)
  const hookEnd = Math.min(HOOK.end, until)
  if (hookWords.length && hookEnd > HOOK.start + 0.6) {
    const { lines, size } = wrap(hookWords, look, look.sizes.hook, 3)
    const step = Math.min(110, 900 / hookWords.length)
    // Cada palavra aparece na sua vez; o texto já ocupa o lugar final e nada pula.
    const reveal = (i: number) => `\\alpha&HFF&\\t(${Math.round(i * step)},${Math.round(i * step + (lyrics.style === 'elegant' ? 260 : 90))},\\alpha&H00&)`
    const strong = strongWord(hookWords, emphasis, 0)
    events.push(`Dialogue: 2,${time(HOOK.start)},${time(hookEnd)},Letra,,0,0,0,,{\\an5\\pos(540,${HOOK_Y})\\fs${fs(size)}\\fscx94\\fscy94\\t(0,${Math.round((hookEnd - HOOK.start) * 1000)},\\fscx102\\fscy102)\\fad(0,220)}${render(hookWords, strong, lines, reveal)}`)
  }
  lyricBlocks(input.cues, until).forEach((block, index) => {
    const words = wordsOf(block.text)
    const { lines, size } = wrap(words, look, look.sizes.lyric, 2)
    // No alto, a letra espera a frase de abertura sair.
    const start = lyrics.position === 'high' && hookWords.length ? Math.max(block.start, hookEnd) : block.start
    if (block.end - start < 0.15) return
    const y = Y[lyrics.position]
    const enter = {
      impact: `\\pos(540,${y})\\fscx78\\fscy78\\t(0,90,\\fscx105\\fscy105)\\t(90,170,\\fscx100\\fscy100)\\fad(40,50)`,
      clean: `\\move(540,${y + 34},540,${y},0,170)\\fad(110,70)`,
      elegant: `\\pos(540,${y})\\blur9\\t(0,260,\\blur0.8)\\fscx97\\fscy97\\t(0,1400,\\fscx101\\fscy101)\\fad(200,140)`,
    }[lyrics.style]
    events.push(`Dialogue: 1,${time(start)},${time(block.end)},Letra,,0,0,0,,{\\an5${enter}\\fs${fs(size)}}${render(words, strongWord(words, emphasis, index), lines, () => '')}`)
  })
  if (!events.length) return ''
  return `[Script Info]
ScriptType: v4.00+
PlayResX: ${FRAME.width}
PlayResY: ${FRAME.height}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Letra,${look.font},100,&H00FFFFFF,&H00FFFFFF,&H28000000,&H78000000,0,0,0,0,100,100,0,0,1,${look.outline},${look.shadow},5,0,0,0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${events.join('\n')}
`
}
