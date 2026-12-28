/**
 * A classificação que o usuário vê e escolhe no editor de música manda sobre a análise automática.
 * A análise continua dona dos cortes; aqui ela só é dividida e reclassificada.
 */
import type { MusicSegment, MusicStructureChoice } from '../musicAnalysis'
import type { PlannedMusicCut } from './cutPlanner'

/** Pedaço menor que isto não vira cena: vale a escolha que ocupa mais o corte. */
const MIN_PIECE_SEC = 1
const CHOIR = /^(CHOIR_ONLY|BACKING_VOCALS)$/i
const NOT_SUNG = new Set(['instrumental', 'silence_ambience', 'pause', 'breath', 'transition', 'choir'])

export function editorChoiceOf(segment: MusicSegment): MusicStructureChoice | null {
  if (segment.reviewedChoice) return segment.reviewedChoice
  if (segment.requiresReview) return null
  if (segment.kind === 'banda') return 'banda_instrumental'
  if (segment.kind === 'canto' || segment.kind === 'fala') return 'canto'
  return null
}

type Mark = { start: number; end: number; choice: MusicStructureChoice; subtype?: string }

function dominantMark(marks: Mark[], start: number, end: number): Mark | null {
  let best: Mark | null = null
  let most = (end - start) / 2
  for (const mark of marks) {
    const overlap = Math.min(end, mark.end) - Math.max(start, mark.start)
    if (overlap >= most) {
      best = mark
      most = overlap
    }
  }
  return best
}

function reclassify(cut: PlannedMusicCut, mark: Mark | null): PlannedMusicCut {
  if (!mark) return cut
  const choir = mark.choice === 'canto' && CHOIR.test(mark.subtype ?? '')
  const sung = mark.choice === 'canto' && !choir
  const intervalClass = sung
    ? (NOT_SUNG.has(cut.intervalClass) ? 'lead_vocal' : cut.intervalClass)
    : choir ? 'choir' : mark.choice === 'plateia' ? cut.intervalClass : 'instrumental'
  return {
    ...cut,
    requiresLipSync: sung,
    intervalClass,
    editorChoice: mark.choice,
    ...(mark.subtype ? { editorSubtype: mark.subtype } : {}),
    ...(sung || mark.choice === 'plateia' || choir ? {} : { editorialLyricExcerpt: '' }),
  }
}

/** Trecho novo criado pela divisão: sem margem emprestada do vizinho. */
function slice(cut: PlannedMusicCut, start: number, end: number): PlannedMusicCut {
  const length = end - start
  return {
    ...cut,
    editStart: start, editEnd: end, editDuration: length,
    editStartSec: start, editEndSec: end, editDurationSec: length,
    genStart: start, genEnd: end, genDuration: length,
    genStartSec: start, genEndSec: end, genDurationSec: length,
    appliedPreMarginSec: 0, appliedPostMarginSec: 0, syncOffsetSec: 0,
  }
}

export function applyEditorClassification(cuts: PlannedMusicCut[], segments: readonly MusicSegment[]): PlannedMusicCut[] {
  const marks: Mark[] = segments.flatMap((segment) => {
    const choice = editorChoiceOf(segment)
    return choice ? [{ start: segment.start, end: segment.end, choice, subtype: segment.subtype }] : []
  }).sort((a, b) => a.start - b.start)
  if (!marks.length) return cuts

  return cuts.flatMap((cut) => {
    const points = [cut.editStartSec]
    for (const mark of marks) {
      for (const at of [mark.start, mark.end]) {
        if (at - points[points.length - 1]! < MIN_PIECE_SEC || cut.editEndSec - at < MIN_PIECE_SEC) continue
        const before = dominantMark(marks, points[points.length - 1]!, at)?.choice
        const after = dominantMark(marks, at, cut.editEndSec)?.choice
        if (before !== after) points.push(at)
      }
    }
    if (points.length === 1) return [reclassify(cut, dominantMark(marks, cut.editStartSec, cut.editEndSec))]
    return points.map((start, i) => {
      const end = points[i + 1] ?? cut.editEndSec
      return reclassify(slice(cut, start, end), dominantMark(marks, start, end))
    })
  }).map((cut, i) => (cut.sceneNumber === i + 1 ? cut : { ...cut, sceneNumber: i + 1 }))
}
