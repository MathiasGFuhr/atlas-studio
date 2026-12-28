export interface PreviewCaption {
  start: number
  end: number
  text: string
}

const PHANTOM_SINGLE_OR_SHORT_PHRASES = new Set([
  'amem',
  'amen',
  'obrigado',
  'obrigada',
  'obrigado gente',
  'musica',
  'music',
  'aplausos',
  'applause',
  'legenda',
  'legendas',
  'subtitles',
  'thanks',
  'thank you',
  'you',
  'yeah',
  'ok',
  'sim',
  'hum',
  'hmm',
  'ah',
  'oh',
  'uh',
  'eh',
  'e',
  'oi',
  'tchau',
  'bye',
  'fim',
  'the end',
  'inscreva-se',
  'subscribe',
])

function foldCaptionText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function wordCount(folded: string): number {
  return folded ? folded.split(' ').filter(Boolean).length : 0
}

export function normalizePreviewCaptions(
  raw: ReadonlyArray<Partial<PreviewCaption>> | null | undefined,
  durationSec: number,
): PreviewCaption[] {
  if (!Array.isArray(raw) || raw.length === 0 || !(durationSec > 0)) return []
  const out: PreviewCaption[] = []
  for (const item of raw) {
    if (!item || typeof item.text !== 'string') continue
    const text = item.text.replace(/\s+/g, ' ').trim()
    if (!text) continue
    const start = Number(item.start)
    const end = Number(item.end)
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue
    const clampedStart = Math.max(0, Math.min(durationSec, start))
    const clampedEnd = Math.max(clampedStart, Math.min(durationSec, end))
    if (clampedEnd - clampedStart < 0.04) continue
    out.push({
      start: Math.round(clampedStart * 1000) / 1000,
      end: Math.round(clampedEnd * 1000) / 1000,
      text,
    })
  }
  out.sort((a, b) => a.start - b.start || a.end - b.end)
  return out
}

function looksLikePhantomWhisperWord(text: string): boolean {
  const folded = foldCaptionText(text)
  if (!folded) return true
  if (PHANTOM_SINGLE_OR_SHORT_PHRASES.has(folded)) return true
  const words = wordCount(folded)
  return words <= 1 && folded.length <= 8
}

/**
 * Remove alucinações clássicas do Whisper em aberturas/interlúdios puramente instrumentais
 * (ex.: um "Amém." isolado em 9.04–10.44s seguido de 21s de instrumental antes da voz real em 31.46s),
 * preservando refrões curtos e falas reais encadeadas com o canto.
 */
export function filterHallucinatedPreviewCaptions(
  raw: ReadonlyArray<Partial<PreviewCaption>> | null | undefined,
  durationSec: number,
): PreviewCaption[] {
  const list = normalizePreviewCaptions(raw, durationSec)
  if (list.length <= 1) {
    if (list.length === 1) {
      const only = list[0]
      const dur = only.end - only.start
      if (dur <= 2.6 && durationSec >= 20 && PHANTOM_SINGLE_OR_SHORT_PHRASES.has(foldCaptionText(only.text))) {
        return []
      }
    }
    return list
  }

  const keep = list.map(() => true)

  // 1. Filtra falsos positivos isolados na abertura instrumental (antes do bloco real de canto).
  for (let i = 0; i < list.length - 1; i += 1) {
    const cue = list[i]
    const next = list[i + 1]
    const cueDur = cue.end - cue.start
    const gapToNext = next.start - cue.end
    if (cueDur <= 2.6 && gapToNext >= 8 && looksLikePhantomWhisperWord(cue.text)) {
      keep[i] = false
      continue
    }
    break
  }

  // 2. Filtra palavra fantasma isolada no meio de um grande intervalo instrumental (>= 8s antes e depois).
  for (let i = 1; i < list.length - 1; i += 1) {
    if (!keep[i]) continue
    const cue = list[i]
    const cueDur = cue.end - cue.start
    if (cueDur > 2.6 || !looksLikePhantomWhisperWord(cue.text)) continue
    let prevEnd = 0
    for (let p = i - 1; p >= 0; p -= 1) {
      if (keep[p]) {
        prevEnd = list[p].end
        break
      }
    }
    let nextStart = durationSec
    for (let n = i + 1; n < list.length; n += 1) {
      if (keep[n]) {
        nextStart = list[n].start
        break
      }
    }
    if (cue.start - prevEnd >= 8 && nextStart - cue.end >= 8) {
      keep[i] = false
    }
  }

  return list.filter((_, idx) => keep[idx])
}

export function captionsInRange(
  captions: ReadonlyArray<PreviewCaption> | null | undefined,
  start: number,
  end: number,
  minOverlapSec = 0.2,
): PreviewCaption[] {
  if (!captions?.length || !(end > start)) return []
  return captions.filter((cue) => {
    const overlap = Math.min(end, cue.end) - Math.max(start, cue.start)
    if (overlap <= 0) return false
    const cueDur = Math.max(0.05, cue.end - cue.start)
    return overlap >= Math.min(minOverlapSec, cueDur * 0.5)
  })
}

export function captionAtTime(
  captions: ReadonlyArray<PreviewCaption> | null | undefined,
  time: number,
): PreviewCaption | null {
  if (!captions?.length || !Number.isFinite(time)) return null
  for (const cue of captions) {
    if (cue.start <= time && time <= cue.end) return cue
  }
  return null
}

const NON_SINGING_INTERVAL_CLASSES = new Set([
  'instrumental',
  'silence_ambience',
  'pause',
  'breath',
  'transition',
])

export type CutVocalCandidate = {
  editStartSec: number
  editEndSec: number
  requiresLipSync: boolean
  intervalClass: string
  editorialLyricExcerpt?: string | null
  /** Escolhido no editor de música: dispensa a confirmação por legenda. */
  editorChoice?: string
}

/**
 * Decide com rigor se um corte realmente tem canto/fala para ir na faixa LipSync (Cantor cantando).
 * Nunca coloca cantor cantando em trechos instrumentais ou alucinações isoladas do Whisper na abertura.
 */
export function isCutActivelySung(
  cut: CutVocalCandidate,
  allCuts: ReadonlyArray<CutVocalCandidate>,
  cutIndex: number,
  cleanCaptions: ReadonlyArray<PreviewCaption>,
): boolean {
  if (!cut.requiresLipSync) return false
  if (cut.editorChoice === 'canto') return true
  if (NON_SINGING_INTERVAL_CLASSES.has(cut.intervalClass)) return false

  if (cleanCaptions.length > 0) {
    const overlapping = captionsInRange(cleanCaptions, cut.editStartSec, cut.editEndSec, 0.35)
    return overlapping.length > 0
  }

  // Fallback quando o plano legado não tem array de legendas: bloqueia palavra fantasma isolada na abertura.
  const excerpt = (cut.editorialLyricExcerpt ?? '').trim()
  if (excerpt && looksLikePhantomWhisperWord(excerpt)) {
    const priorVocal = allCuts
      .slice(0, cutIndex)
      .some((c) => c.requiresLipSync && !NON_SINGING_INTERVAL_CLASSES.has(c.intervalClass))
    let instrumentalAfterSec = 0
    for (let j = cutIndex + 1; j < allCuts.length; j += 1) {
      const next = allCuts[j]
      if (next.requiresLipSync && !NON_SINGING_INTERVAL_CLASSES.has(next.intervalClass)) break
      instrumentalAfterSec += Math.max(0, next.editEndSec - next.editStartSec)
    }
    if (!priorVocal && instrumentalAfterSec >= 8) return false
  }
  return true
}
