import type { MusicCaption } from '../musicAnalysis'
import { roundTime } from '../audio/time'
import { stripInlineLyricTags, type AlignedLyricLine, type LyricAlignmentReport } from './lyricAlignment'
import type { PlannedMusicCut } from './cutPlanner'

const SPOKEN_OR_EDGE_CUE_REGEX =
  /\b(spoken|falad[oa]|fala|announcer|locutor|narrator|narrador|ad[- ]?lib|whisper\w*|sussurr\w*|echo\w*|reverb|crowd|plateia|applause|aplausos|callout|shout\w*|speech|narration|monologue|intro|outro|fade\w*|offstage|distant|choir|coral|coro|chant\w*|backing|harmony|vocaliz\w*|hum\w*|roar\w*)\b/i

const RAW_MIX_PREFERRED_REGEX =
  /\b(spoken|falad[oa]|fala|announcer|locutor|narrator|narrador|whisper\w*|sussurr\w*|echo\w*|reverb|crowd|plateia|applause|aplausos|offstage|distant|choir|coral|coro|chant\w*|backing)\b/i

const STANDALONE_EDGE_PAREN_REGEX = /^\([^()]{1,80}\)$/

function lineMatchesStageMeta(line: AlignedLyricLine, re: RegExp): boolean {
  if (line.sectionTag && re.test(line.sectionTag)) return true
  if (line.deliveryTags?.some((tag) => re.test(tag))) return true
  const inlineBrackets = line.officialText.match(/\[([^\]]+)\]/g)
  if (inlineBrackets && inlineBrackets.some((b) => re.test(b))) return true
  return false
}

export interface IndependentVocalRegion {
  startSec: number
  endSec: number
  vocalScore: number
  bandScore?: number
  choirScore?: number
  subtype?: string
  hasWordlessVocal?: boolean
  ambiguous?: boolean
  stemSeparationMode?: string
  probableInstrument?: string | null
}

export type MusicQcIssueCode =
  | 'LOW_LYRICS_COVERAGE'
  | 'MISSING_OPENING_LYRICS'
  | 'MISSING_CLOSING_LYRICS'
  | 'OMITTED_CHORUS_OR_SECTION'
  | 'VOCAL_ACTIVITY_WITHOUT_CAPTIONS'
  | 'INTRO_VOCAL_MISMATCH'
  | 'ENDING_VOCAL_MISMATCH'
  | 'TIMESTAMP_OVERLAP'
  | 'TIMESTAMP_OUT_OF_BOUNDS'
  | 'NON_MONOTONIC_TIMESTAMPS'
  | 'VOCAL_CLASSIFIED_AS_INSTRUMENTAL'
  | 'CUT_TEMPORAL_DISCONTINUITY'
  | 'HIGH_LOW_CONFIDENCE_RATIO'

/**
 * Falhas de INTEGRIDADE dos dados (timestamps quebrados, cortes com buraco): impedem o avanço porque
 * corrompem cortes, LipSync e timeline. As demais falhas (versos não encontrados pela transcrição,
 * cobertura baixa, entrada vocal desalinhada) são lacunas de legenda: ficam visíveis para revisão,
 * mas não travam a produção — a música real continua medida pelas regiões vocais acústicas.
 */
export const MUSIC_QC_BLOCKING_ISSUE_CODES: ReadonlySet<MusicQcIssueCode> = new Set<MusicQcIssueCode>([
  'TIMESTAMP_OUT_OF_BOUNDS',
  'NON_MONOTONIC_TIMESTAMPS',
  'CUT_TEMPORAL_DISCONTINUITY',
])

/**
 * Abaixo deste piso a letra oficial quase não aparece no áudio: o mais provável é letra errada ou de
 * outra versão da música, e seguir produziria legendas e cenas sem relação com o canto. Continua bloqueando.
 */
export const MUSIC_QC_MIN_LYRICS_COVERAGE_TO_PROCEED = 0.3

function computeMusicQcBlocking(input: {
  issues: MusicQcIssue[]
  totalOfficialLines: number
  lyricsCoverageRatio: number
}): boolean {
  if (input.issues.some((i) => i.severity === 'error' && MUSIC_QC_BLOCKING_ISSUE_CODES.has(i.code))) return true
  return input.totalOfficialLines > 0 && input.lyricsCoverageRatio < MUSIC_QC_MIN_LYRICS_COVERAGE_TO_PROCEED
}

/** Relatórios antigos (sem `blocking`) são reavaliados pelas mesmas regras. */
export function isMusicQcBlocking(
  report:
    | (Pick<MusicQualityControlReport, 'issues' | 'totalOfficialLines' | 'lyricsCoverageRatio'> & { blocking?: boolean })
    | null
    | undefined,
): boolean {
  if (!report) return false
  if (typeof report.blocking === 'boolean') return report.blocking
  return computeMusicQcBlocking({
    issues: report.issues ?? [],
    totalOfficialLines: Number(report.totalOfficialLines) || 0,
    lyricsCoverageRatio: Number(report.lyricsCoverageRatio) || 0,
  })
}

export interface MusicQcIssue {
  code: MusicQcIssueCode
  severity: 'error' | 'warning'
  startSec?: number
  endSec?: number
  lineNumbers?: number[]
  message: string
}

export interface MusicQcRetryWindow {
  startSec: number
  endSec: number
  reason: string
  expectedLines: string[]
  useVocalIsolation: boolean
  preferHighAccuracyModel: boolean
  fullTrackEscalation?: boolean
  /** Indica trecho falado/eco/plateia em que o mix bruto tende a preservar melhor a voz que a máscara DSP central. */
  preferRawMixFirst?: boolean
}

export interface MusicQualityControlReport {
  passed: boolean
  /** Verdadeiro só quando há falha de integridade (ver `MUSIC_QC_BLOCKING_ISSUE_CODES`). */
  blocking?: boolean
  score: number
  masterDurationSec: number
  totalOfficialLines: number
  matchedLinesCount: number
  unmatchedLinesCount: number
  lowConfidenceLinesCount: number
  lyricsCoverageRatio: number
  firstCaptionStartSec: number | null
  lastCaptionEndSec: number | null
  firstAcousticVocalSec: number | null
  lastAcousticVocalSec: number | null
  uncaptionedVocalWindows: Array<{
    startSec: number
    endSec: number
    vocalScore: number
    reason: string
  }>
  issues: MusicQcIssue[]
  recommendedRetryWindows: MusicQcRetryWindow[]
  retryAttemptsExecuted?: number
  modelUsed?: string | null
  vocalSeparationMode?: string | null
  summary: string
}

function overlapSec(aStart: number, aEnd: number, bStart: number, bEnd: number): number {
  return Math.max(0, Math.min(aEnd, bEnd) - Math.max(aStart, bStart))
}

function measureVocalProbSpan(
  curve: number[] | null | undefined,
  frameDurSec: number | null | undefined,
  startSec: number,
  endSec: number,
): { avg: number; max: number; fracStrong: number } | null {
  if (!curve || curve.length === 0 || !frameDurSec || frameDurSec <= 0) return null
  const i0 = Math.max(0, Math.floor(startSec / frameDurSec))
  const i1 = Math.min(curve.length, Math.ceil(endSec / frameDurSec))
  if (i1 <= i0) return null
  let sum = 0
  let max = 0
  let strong = 0
  for (let i = i0; i < i1; i += 1) {
    const v = curve[i] ?? 0
    sum += v
    if (v > max) max = v
    if (v >= 0.55) strong += 1
  }
  const count = i1 - i0
  return { avg: sum / count, max, fracStrong: strong / count }
}

function subtractCaptionIntervals(
  startSec: number,
  endSec: number,
  captions: MusicCaption[],
  padSec = 0.25,
): Array<[number, number]> {
  let uncovered: Array<[number, number]> = [[startSec, endSec]]
  for (const c of captions) {
    const cs = c.start - padSec
    const ce = c.end + padSec
    if (ce <= startSec || cs >= endSec) continue
    const next: Array<[number, number]> = []
    for (const [s, e] of uncovered) {
      if (ce <= s || cs >= e) {
        next.push([s, e])
        continue
      }
      if (cs > s) next.push([s, cs])
      if (ce < e) next.push([ce, e])
    }
    uncovered = next
    if (uncovered.length === 0) break
  }
  return uncovered
}

function buildClampedGapRetryBounds(
  gapStart: number,
  gapEnd: number,
  captions: MusicCaption[],
  duration: number,
): { startSec: number; endSec: number } {
  const prevCapEnd = captions.reduce<number | null>(
    (best, c) => (c.end <= gapStart + 0.15 ? (best == null ? c.end : Math.max(best, c.end)) : best),
    null,
  )
  const nextCapStart = captions.reduce<number | null>(
    (best, c) => (c.start >= gapEnd - 0.15 ? (best == null ? c.start : Math.min(best, c.start)) : best),
    null,
  )
  const startSec =
    prevCapEnd != null
      ? Math.max(prevCapEnd + 0.05, gapStart - 1.5)
      : Math.max(0, gapStart - 2.0)
  const endSec =
    nextCapStart != null
      ? Math.min(nextCapStart - 0.05, gapEnd + 1.5)
      : Math.min(duration, gapEnd + 2.0)
  return {
    startSec: roundTime(Math.max(0, startSec), 2),
    endSec: roundTime(Math.min(duration, Math.max(startSec + 0.5, endSec)), 2),
  }
}

function mergeRetryWindows(windows: MusicQcRetryWindow[], durationSec: number): MusicQcRetryWindow[] {
  if (windows.length === 0) return []
  const sorted = [...windows]
    .map((w) => ({
      ...w,
      startSec: roundTime(Math.max(0, w.startSec), 2),
      endSec: roundTime(Math.min(durationSec, w.endSec), 2),
    }))
    .filter((w) => w.endSec - w.startSec >= 1.5)
    .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)

  const merged: MusicQcRetryWindow[] = []
  for (const w of sorted) {
    const prev = merged[merged.length - 1]
    if (prev && w.startSec <= prev.endSec + 2.5) {
      prev.endSec = Math.max(prev.endSec, w.endSec)
      prev.expectedLines = [...new Set([...prev.expectedLines, ...w.expectedLines])]
      prev.useVocalIsolation = prev.useVocalIsolation || w.useVocalIsolation
      prev.preferHighAccuracyModel = prev.preferHighAccuracyModel || w.preferHighAccuracyModel
      prev.fullTrackEscalation = prev.fullTrackEscalation || w.fullTrackEscalation
      prev.preferRawMixFirst = prev.preferRawMixFirst || w.preferRawMixFirst
      if (!prev.reason.includes(w.reason)) {
        prev.reason = `${prev.reason}; ${w.reason}`
      }
    } else {
      merged.push({ ...w })
    }
  }
  return merged
}

/**
 * Agente determinístico de Controle de Qualidade Musical (Seção 4).
 *
 * Audita integralmente:
 * - Cobertura da letra oficial (versos ausentes e refrões/seções omitidas)
 * - Correspondência entre atividade vocal independente e legendas
 * - Duração real da introdução vs. entrada vocal medida
 * - Presença de canto até o encerramento da música
 * - Consistência temporal, monotonicidade e ausência de sobreposições indevidas
 * - Trechos vocais classificados indevidamente como instrumentais
 * - Continuidade temporal dos cortes naturais
 *
 * Jamais inventa letras ou timestamps — quando encontra falhas recuperáveis, produz
 * `recommendedRetryWindows` exatas para retranscrição automática direcionada.
 */
export function auditMusicAnalysisQuality(input: {
  masterDurationSec: number
  officialLyrics: string
  alignment: LyricAlignmentReport
  captions: MusicCaption[]
  acousticVocalRegions?: IndependentVocalRegion[] | null
  acousticVocalProbCurve?: number[] | null
  acousticFrameDurationSec?: number | null
  plannedCuts?: PlannedMusicCut[] | null
  retryAttemptsExecuted?: number
  modelUsed?: string | null
  vocalSeparationMode?: string | null
}): MusicQualityControlReport {
  const duration = Math.max(0.1, Number(input.masterDurationSec) || 0.1)
  const lines = input.alignment.lines
  const totalOfficialLines = lines.length
  const hasOfficialLyrics = totalOfficialLines > 0
  const captions = [...input.captions].sort((a, b) => a.start - b.start || a.end - b.end)
  const acousticVocals = (input.acousticVocalRegions ?? [])
    .filter((r) => r.endSec > r.startSec && r.vocalScore >= 0.56)
    .sort((a, b) => a.startSec - b.startSec)

  const issues: MusicQcIssue[] = []
  const retryWindows: MusicQcRetryWindow[] = []
  const uncaptionedVocalWindows: MusicQualityControlReport['uncaptionedVocalWindows'] = []

  const matchedLines = lines.filter((l) => l.start != null && l.end != null)
  const unmatchedLines = lines.filter((l) => l.start == null || l.end == null)
  const lowConfMatchedLines = matchedLines.filter((l) => l.needsHumanReview)
  const lyricsCoverageRatio = hasOfficialLyrics
    ? roundTime(matchedLines.length / totalOfficialLines, 4)
    : captions.length > 0
      ? 1
      : 0

  const firstCaptionStartSec = captions.length > 0 ? roundTime(captions[0]!.start, 3) : null
  const lastCaptionEndSec = captions.length > 0 ? roundTime(captions[captions.length - 1]!.end, 3) : null
  const firstAcousticVocalSec =
    acousticVocals.length > 0 ? roundTime(acousticVocals[0]!.startSec, 3) : null
  const lastAcousticVocalSec =
    acousticVocals.length > 0
      ? roundTime(acousticVocals[acousticVocals.length - 1]!.endSec, 3)
      : null

  // 1. Auditoria de consistência temporal das legendas (limites, monotonicidade, sobreposição)
  let overlapCount = 0
  let outOfBoundsCount = 0
  let nonMonotonicCount = 0
  for (let i = 0; i < captions.length; i += 1) {
    const c = captions[i]!
    if (!Number.isFinite(c.start) || !Number.isFinite(c.end) || c.start < -0.02 || c.end > duration + 0.25 || c.end <= c.start) {
      outOfBoundsCount += 1
    }
    if (i > 0) {
      const prev = captions[i - 1]!
      if (c.start < prev.start - 0.01) nonMonotonicCount += 1
      if (c.start < prev.end - 0.08) overlapCount += 1
    }
  }
  if (outOfBoundsCount > 0) {
    issues.push({
      code: 'TIMESTAMP_OUT_OF_BOUNDS',
      severity: 'error',
      message: `${outOfBoundsCount} legenda(s) possuem timestamps inválidos ou fora da duração real (${duration.toFixed(2)}s).`,
    })
  }
  if (nonMonotonicCount > 0) {
    issues.push({
      code: 'NON_MONOTONIC_TIMESTAMPS',
      severity: 'error',
      message: `${nonMonotonicCount} legenda(s) quebram a ordem cronológica estrita.`,
    })
  }
  if (overlapCount > 0) {
    issues.push({
      code: 'TIMESTAMP_OVERLAP',
      severity: 'warning',
      message: `${overlapCount} sobreposição(ões) temporal(is) entre legendas consecutivas.`,
    })
  }

  // 2. Auditoria de cobertura da letra oficial + blocos contíguos de versos ausentes (introdução, meio, refrões, final)
  const softEdgeLineNumbers = new Set<number>()
  if (hasOfficialLyrics) {
    // Agrupa blocos contíguos de linhas ausentes para derivar janelas reais de busca entre âncoras vizinhas
    let idx = 0
    while (idx < lines.length) {
      if (lines[idx]!.start != null && lines[idx]!.end != null) {
        idx += 1
        continue
      }
      const blockStartIdx = idx
      while (idx < lines.length && (lines[idx]!.start == null || lines[idx]!.end == null)) {
        idx += 1
      }
      const blockEndIdx = idx - 1
      const missingBlock = lines.slice(blockStartIdx, blockEndIdx + 1)
      const prevAnchored: AlignedLyricLine | null =
        blockStartIdx > 0 ? lines[blockStartIdx - 1]! : null
      const nextAnchored: AlignedLyricLine | null =
        blockEndIdx + 1 < lines.length ? lines[blockEndIdx + 1]! : null

      // Mantém a janela confinada ao vão real entre versos já ancorados quando há folga suficiente,
      // evitando que o verso vizinho (mais limpo/alto) domine a decodificação do Whisper ou seja truncado na mesclagem.
      const rawStart = prevAnchored?.end != null ? prevAnchored.end : 0
      const rawEnd = nextAnchored?.start != null ? nextAnchored.start : duration
      const rawGap = Math.max(0, rawEnd - rawStart)
      const useTightGap = rawGap >= 2.2
      const winStart =
        prevAnchored?.end != null
          ? Math.max(0, rawStart - (useTightGap ? 0.2 : 0.6))
          : 0
      const winEnd =
        nextAnchored?.start != null
          ? Math.min(
              duration,
              useTightGap
                ? Math.max(winStart + 1.5, rawEnd - (rawGap >= 3.0 ? 0.15 : 0))
                : rawEnd + 0.6,
            )
          : duration
      const blockLineNums = missingBlock.map((l) => l.lineNumber)
      const expectedTexts = missingBlock
        .map((l) => stripInlineLyricTags(l.officialText))
        .filter(Boolean)
      const isOpeningBlock = blockStartIdx === 0
      const isClosingBlock = blockEndIdx === lines.length - 1
      const sectionsInBlock = [...new Set(missingBlock.map((l) => l.sectionTag).filter(Boolean))]
      const mentionsChorus = sectionsInBlock.some((s) => /chorus|refr[aã]o|repeat|final/i.test(s))
      const allSpokenOrEdgeCue = missingBlock.every(
        (l) =>
          lineMatchesStageMeta(l, SPOKEN_OR_EDGE_CUE_REGEX) ||
          STANDALONE_EDGE_PAREN_REGEX.test(l.officialText.trim()),
      )
      const preferRawMixFirst = missingBlock.every(
        (l) =>
          lineMatchesStageMeta(l, RAW_MIX_PREFERRED_REGEX) ||
          STANDALONE_EDGE_PAREN_REGEX.test(l.officialText.trim()),
      )
      const remainingAfterLastMatched =
        prevAnchored?.end != null ? Math.max(0, duration - prevAnchored.end) : duration
      // Quando o áudio físico encerra logo após o último verso cantado (< 0,85s até o fim do arquivo),
      // 1-2 versos remanescentes colados no fim da letra não têm áudio possível (ex.: fade/corte do Suno).
      const isAudioEndedClosingTail =
        isClosingBlock &&
        missingBlock.length <= 2 &&
        prevAnchored?.end != null &&
        remainingAfterLastMatched < 0.85 &&
        matchedLines.length >= 4
      const hasStrongUncaptionedVocalInWindow = acousticVocals.some((v) => {
        const ov = overlapSec(winStart, winEnd, v.startSec, v.endSec)
        if (ov < 2.5 || v.vocalScore < 0.64 || v.hasWordlessVocal) return false
        const capOv = captions.reduce((acc, c) => acc + overlapSec(v.startSec, v.endSec, c.start, c.end), 0)
        return capOv / Math.max(0.1, v.endSec - v.startSec) < 0.25
      })
      const isSoftIsolatedEdgeLine =
        missingBlock.length === 1 &&
        !mentionsChorus &&
        totalOfficialLines >= 8 &&
        matchedLines.length / Math.max(1, totalOfficialLines - 1) >= 0.85 &&
        allSpokenOrEdgeCue &&
        !hasStrongUncaptionedVocalInWindow

      if (isAudioEndedClosingTail) {
        for (const ln of blockLineNums) softEdgeLineNumbers.add(ln)
      } else if (isOpeningBlock) {
        if (isSoftIsolatedEdgeLine) {
          for (const ln of blockLineNums) softEdgeLineNumbers.add(ln)
        }
        issues.push({
          code: 'MISSING_OPENING_LYRICS',
          severity: isSoftIsolatedEdgeLine ? 'warning' : 'error',
          startSec: roundTime(winStart, 2),
          endSec: roundTime(winEnd, 2),
          lineNumbers: blockLineNums,
          message: `${missingBlock.length} verso(s) iniciais da letra oficial (${sectionsInBlock.join(', ') || 'abertura'}) não foram encontrados antes de ${nextAnchored?.start != null ? `${nextAnchored.start.toFixed(1)}s` : 'o fim da faixa'}.`,
        })
      } else if (isClosingBlock) {
        if (isSoftIsolatedEdgeLine) {
          for (const ln of blockLineNums) softEdgeLineNumbers.add(ln)
        }
        issues.push({
          code: 'MISSING_CLOSING_LYRICS',
          severity: isSoftIsolatedEdgeLine ? 'warning' : 'error',
          startSec: roundTime(winStart, 2),
          endSec: roundTime(winEnd, 2),
          lineNumbers: blockLineNums,
          message: `${missingBlock.length} verso(s) finais da letra oficial (${sectionsInBlock.join(', ') || 'encerramento'}) não foram encontrados após ${prevAnchored?.end != null ? `${prevAnchored.end.toFixed(1)}s` : '0s'}.`,
        })
      } else if (mentionsChorus || missingBlock.length >= 2) {
        issues.push({
          code: 'OMITTED_CHORUS_OR_SECTION',
          severity: 'error',
          startSec: roundTime(winStart, 2),
          endSec: roundTime(winEnd, 2),
          lineNumbers: blockLineNums,
          message: `Bloco ausente de ${missingBlock.length} verso(s) (${sectionsInBlock.join(', ') || 'seção intermediária'}) entre ${winStart.toFixed(1)}s e ${winEnd.toFixed(1)}s.`,
        })
      }

      if (!isAudioEndedClosingTail && winEnd - winStart >= 1.5) {
        retryWindows.push({
          startSec: winStart,
          endSec: winEnd,
          reason: isOpeningBlock
            ? `Recuperar ${missingBlock.length} verso(s) iniciais ausentes antes de ${winEnd.toFixed(1)}s`
            : isClosingBlock
              ? `Recuperar ${missingBlock.length} verso(s) finais ausentes após ${winStart.toFixed(1)}s`
              : `Recuperar ${missingBlock.length} verso(s) ausentes em ${winStart.toFixed(1)}s–${winEnd.toFixed(1)}s`,
          expectedLines: expectedTexts,
          useVocalIsolation: true,
          preferHighAccuracyModel: true,
          ...(preferRawMixFirst ? { preferRawMixFirst: true } : {}),
        })
      }
    }

    // Verifica linhas alinhadas porém com baixa confiança (candidatas a refinamento direcionado)
    if (lowConfMatchedLines.length > 0) {
      for (const lc of lowConfMatchedLines) {
        if (lc.start != null && lc.end != null) {
          retryWindows.push({
            startSec: Math.max(0, lc.start - 2.5),
            endSec: Math.min(duration, lc.end + 2.5),
            reason: `Refinar verso #${lc.lineNumber} com confiança baixa (${Math.round(lc.confidence * 100)}%)`,
            expectedLines: [lc.officialText],
            useVocalIsolation: true,
            preferHighAccuracyModel: true,
          })
        }
      }
    }

    const unexplainedUnmatchedCount = unmatchedLines.filter(
      (l) => !softEdgeLineNumbers.has(l.lineNumber),
    ).length
    const effectiveTotalLines = Math.max(1, totalOfficialLines - softEdgeLineNumbers.size)
    const effectiveCoverageRatio = matchedLines.length / effectiveTotalLines

    if (effectiveCoverageRatio < 0.85) {
      issues.push({
        code: 'LOW_LYRICS_COVERAGE',
        severity: 'error',
        message: `Cobertura da letra oficial insuficiente: ${matchedLines.length}/${totalOfficialLines} versos alinhados (${Math.round(lyricsCoverageRatio * 100)}%, mínimo esperado 85%).${
          lyricsCoverageRatio < MUSIC_QC_MIN_LYRICS_COVERAGE_TO_PROCEED
            ? ' Quase nada da letra foi ouvido no áudio: confira se a letra oficial é desta música e desta versão.'
            : ''
        }`,
      })
    } else if (unexplainedUnmatchedCount > 0) {
      issues.push({
        code: 'LOW_LYRICS_COVERAGE',
        severity: 'warning',
        message: `${unexplainedUnmatchedCount} de ${totalOfficialLines} verso(s) da letra oficial ficaram sem correspondência acústica direta.`,
      })
    }

    if (
      matchedLines.length > 0 &&
      lowConfMatchedLines.length / matchedLines.length > 0.35
    ) {
      issues.push({
        code: 'HIGH_LOW_CONFIDENCE_RATIO',
        severity: 'warning',
        message: `${lowConfMatchedLines.length}/${matchedLines.length} versos alinhados apresentam confiança reduzida.`,
      })
    }
  }

  // 3. Correspondência entre atividade vocal independente (acústica) e legendas
  const candidateVocalRegions = (input.acousticVocalRegions ?? [])
    .filter(
      (r) =>
        r.endSec > r.startSec &&
        (r.vocalScore >= 0.56 ||
          (r.stemSeparationMode === 'demucs_stems' && r.vocalScore >= 0.52)),
    )
    .sort((a, b) => a.startSec - b.startSec)

  const pushUncaptionedVocalGap = (
    gapStart: number,
    gapEnd: number,
    effectiveScore: number,
  ) => {
    const reason = `Atividade vocal acústica forte (${Math.round(effectiveScore * 100)}%) detectada entre ${gapStart.toFixed(1)}s e ${gapEnd.toFixed(1)}s sem legendas alinhadas.`
    uncaptionedVocalWindows.push({
      startSec: roundTime(gapStart, 2),
      endSec: roundTime(gapEnd, 2),
      vocalScore: roundTime(effectiveScore, 3),
      reason,
    })
    issues.push({
      code: 'VOCAL_ACTIVITY_WITHOUT_CAPTIONS',
      severity: hasOfficialLyrics && unmatchedLines.length > 0 ? 'error' : 'warning',
      startSec: roundTime(gapStart, 2),
      endSec: roundTime(gapEnd, 2),
      message: reason,
    })
    const bounds = buildClampedGapRetryBounds(gapStart, gapEnd, captions, duration)
    retryWindows.push({
      startSec: bounds.startSec,
      endSec: bounds.endSec,
      reason,
      expectedLines: unmatchedLines.slice(0, 8).map((l) => l.officialText),
      useVocalIsolation: true,
      preferHighAccuracyModel: true,
    })
  }

  for (const vreg of candidateVocalRegions) {
    if (vreg.hasWordlessVocal) continue
    const regDur = vreg.endSec - vreg.startSec
    if (regDur < 2.2) continue
    let coveredByCap = 0
    for (const c of captions) {
      coveredByCap += overlapSec(vreg.startSec, vreg.endSec, c.start, c.end)
    }
    const coverageRatio = coveredByCap / Math.max(0.1, regDur)
    // Região vocal acústica forte (>= 2.5s, score >= 0.64) quase totalmente sem legendas!
    if (coverageRatio < 0.25 && vreg.vocalScore >= 0.64 && regDur >= 2.5) {
      pushUncaptionedVocalGap(vreg.startSec, vreg.endSec, vreg.vocalScore)
      continue
    }

    // Também inspeciona subtrechos vocais contínuos descobertos (>= 2.5s) dentro de blocos vocais longos
    // (ex.: Whisper pulou os 10s iniciais de um verso contínuo de 25s, mantendo coverageRatio global > 25%).
    const hasCurve = Boolean(
      input.acousticVocalProbCurve &&
        input.acousticVocalProbCurve.length > 0 &&
        input.acousticFrameDurationSec &&
        input.acousticFrameDurationSec > 0,
    )
    if (!hasCurve && vreg.stemSeparationMode !== 'demucs_stems') continue

    const uncoveredSpans = subtractCaptionIntervals(vreg.startSec, vreg.endSec, captions, 0.25)
    for (const [gStart, gEnd] of uncoveredSpans) {
      if (gEnd - gStart < 2.5) continue
      const stats = measureVocalProbSpan(
        input.acousticVocalProbCurve,
        input.acousticFrameDurationSec,
        gStart,
        gEnd,
      )
      const isStrongGap = stats
        ? stats.avg >= 0.64 || (stats.avg >= 0.55 && stats.fracStrong >= 0.55)
        : vreg.vocalScore >= 0.64
      if (!isStrongGap) continue
      pushUncaptionedVocalGap(gStart, gEnd, stats ? stats.avg : vreg.vocalScore)
    }
  }

  // 4. Duração real da introdução vs. entrada vocal medida
  if (
    firstAcousticVocalSec != null &&
    firstCaptionStartSec != null &&
    firstCaptionStartSec - firstAcousticVocalSec >= 6.0 &&
    (unmatchedLines.some((l) => l.lineNumber <= 5 && !softEdgeLineNumbers.has(l.lineNumber)) ||
      uncaptionedVocalWindows.some((w) => w.startSec < firstCaptionStartSec - 2.0))
  ) {
    issues.push({
      code: 'INTRO_VOCAL_MISMATCH',
      severity: 'error',
      startSec: Math.max(0, firstAcousticVocalSec - 2.0),
      endSec: firstCaptionStartSec,
      message: `Início do canto desalinhado: atividade vocal acústica começa em ~${firstAcousticVocalSec.toFixed(1)}s, mas a primeira legenda só aparece em ${firstCaptionStartSec.toFixed(1)}s.`,
    })
  }

  // 5. Presença de canto até o encerramento da música
  if (
    lastAcousticVocalSec != null &&
    lastCaptionEndSec != null &&
    lastAcousticVocalSec - lastCaptionEndSec >= 6.0 &&
    unmatchedLines.some((l) => l.lineNumber >= Math.max(1, totalOfficialLines - 4) && !softEdgeLineNumbers.has(l.lineNumber))
  ) {
    issues.push({
      code: 'ENDING_VOCAL_MISMATCH',
      severity: 'error',
      startSec: lastCaptionEndSec,
      endSec: Math.min(duration, lastAcousticVocalSec + 2.0),
      message: `Canto próximo ao final (~${lastAcousticVocalSec.toFixed(1)}s) sem legendas alinhadas após ${lastCaptionEndSec.toFixed(1)}s.`,
    })
  }

  // 6. Auditoria de cortes naturais (trechos vocais classificados como instrumentais + continuidade temporal)
  const plannedCuts = input.plannedCuts ?? []
  if (plannedCuts.length > 0) {
    let totalCovered = 0
    for (let i = 0; i < plannedCuts.length; i += 1) {
      const cut = plannedCuts[i]!
      totalCovered += Math.max(0, cut.editEndSec - cut.editStartSec)
      if (i > 0 && Math.abs(cut.editStartSec - plannedCuts[i - 1]!.editEndSec) > 0.08) {
        issues.push({
          code: 'CUT_TEMPORAL_DISCONTINUITY',
          severity: 'error',
          startSec: plannedCuts[i - 1]!.editEndSec,
          endSec: cut.editStartSec,
          message: `Descontinuidade temporal entre corte #${i} (${plannedCuts[i - 1]!.editEndSec.toFixed(2)}s) e corte #${i + 1} (${cut.editStartSec.toFixed(2)}s).`,
        })
      }
      if (!cut.requiresLipSync) {
        // Verifica se corte classificado como instrumental na verdade contém legenda ou atividade vocal forte
        const cutDur = Math.max(0.1, cut.editEndSec - cut.editStartSec)
        const capOverlap = captions.reduce(
          (acc, c) => acc + overlapSec(cut.editStartSec, cut.editEndSec, c.start, c.end),
          0,
        )
        const vocalOverlap = acousticVocals.reduce(
          (acc, v) =>
            v.vocalScore >= 0.68 && v.ambiguous !== true
              ? acc + overlapSec(cut.editStartSec, cut.editEndSec, v.startSec, v.endSec)
              : acc,
          0,
        )
        if (capOverlap >= 1.2 || vocalOverlap / cutDur >= 0.55) {
          issues.push({
            code: 'VOCAL_CLASSIFIED_AS_INSTRUMENTAL',
            severity: capOverlap >= 1.2 ? 'error' : 'warning',
            startSec: cut.editStartSec,
            endSec: cut.editEndSec,
            message: `Corte #${cut.sceneNumber} (${cut.editStartSec.toFixed(1)}s–${cut.editEndSec.toFixed(1)}s) foi classificado como instrumental, mas apresenta atividade vocal relevante.`,
          })
        }
      }
    }
    if (Math.abs(duration - totalCovered) > 0.15) {
      issues.push({
        code: 'CUT_TEMPORAL_DISCONTINUITY',
        severity: 'error',
        message: `Cortes cobrem ${totalCovered.toFixed(2)}s de ${duration.toFixed(2)}s totais da faixa master.`,
      })
    }
  }

  // Escalonamento para faixa completa se a cobertura geral for muito baixa (< 65%)
  const mergedRetries = mergeRetryWindows(retryWindows, duration)
  if (hasOfficialLyrics && lyricsCoverageRatio < 0.65) {
    mergedRetries.unshift({
      startSec: 0,
      endSec: duration,
      reason: `Cobertura global baixa (${Math.round(lyricsCoverageRatio * 100)}%) — escalonando retranscrição completa em alta precisão com isolamento vocal.`,
      expectedLines: unmatchedLines.map((l) => l.officialText),
      useVocalIsolation: true,
      preferHighAccuracyModel: true,
      fullTrackEscalation: true,
    })
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length
  const warningCount = issues.filter((i) => i.severity === 'warning').length
  const passed = errorCount === 0
  const blocking = computeMusicQcBlocking({ issues, totalOfficialLines, lyricsCoverageRatio })

  let score = 100
  if (hasOfficialLyrics) {
    score -= Math.round((1 - lyricsCoverageRatio) * 55)
  }
  score -= errorCount * 14
  score -= warningCount * 4
  score = Math.max(0, Math.min(100, score))

  const summary = passed
    ? hasOfficialLyrics
      ? `QC musical aprovado (${score}/100): ${matchedLines.length}/${totalOfficialLines} versos alinhados (${Math.round(lyricsCoverageRatio * 100)}%), início vocal em ${firstCaptionStartSec != null ? `${firstCaptionStartSec.toFixed(2)}s` : '—'}.`
      : `QC musical aprovado (${score}/100): ${captions.length} trecho(s) transcritos com continuidade validada.`
    : !blocking
      ? `Análise musical concluída com ressalvas (${matchedLines.length}/${totalOfficialLines} versos sincronizados · ${Math.round(lyricsCoverageRatio * 100)}%). A produção segue; os trechos abaixo ficaram sem legenda sincronizada: ${issues
          .filter((i) => i.severity === 'error')
          .slice(0, 3)
          .map((i) => i.message)
          .join(' ')}`
      : `QC musical detectou ${errorCount} inconsistência(s) crítica(s) (${matchedLines.length}/${totalOfficialLines} versos alinhados · ${Math.round(lyricsCoverageRatio * 100)}%): ${issues
      .filter((i) => i.severity === 'error')
      .slice(0, 3)
      .map((i) => i.message)
      .join(' ')}`

  return {
    passed,
    blocking,
    score,
    masterDurationSec: roundTime(duration, 3),
    totalOfficialLines,
    matchedLinesCount: matchedLines.length,
    unmatchedLinesCount: unmatchedLines.length,
    lowConfidenceLinesCount: lowConfMatchedLines.length,
    lyricsCoverageRatio,
    firstCaptionStartSec,
    lastCaptionEndSec,
    firstAcousticVocalSec,
    lastAcousticVocalSec,
    uncaptionedVocalWindows,
    issues,
    recommendedRetryWindows: mergedRetries,
    retryAttemptsExecuted: input.retryAttemptsExecuted ?? 0,
    modelUsed: input.modelUsed ?? null,
    vocalSeparationMode: input.vocalSeparationMode ?? null,
    summary,
  }
}

/** Limiar mínimo de confiança acústica para considerar uma região como canto real. */
export const ACOUSTIC_VOCAL_MIN_SCORE = 0.56
/** Duração mínima (s) de uma região acústica para marcar a entrada do canto (evita respiros/estalos). */
export const ACOUSTIC_VOCAL_MIN_DURATION_SEC = 0.8
/** Divergência (s) acima da qual a legenda é considerada atrasada em relação ao canto real. */
export const VOCAL_ENTRY_CAPTION_TOLERANCE_SEC = 2.0

export interface MusicVocalEntryResolution {
  /** Entrada do canto adotada pelo Atlas (segundos), ou null se não há evidência de canto. */
  entrySec: number | null
  /** Saída do canto adotada (segundos). */
  exitSec: number | null
  source: 'acoustic' | 'caption_confirmed_by_acoustic' | 'caption_only' | 'none'
  acousticEntrySec: number | null
  captionEntrySec: number | null
  /** Quanto a primeira legenda está atrasada em relação ao canto acústico (positivo = legenda atrasada). */
  captionDelaySec: number | null
  /** Janela onde há canto sem legenda no início (precisa de reanálise dirigida), se houver. */
  uncaptionedOpeningWindow: { startSec: number; endSec: number } | null
}

/**
 * Entrada/saída vocal "acústica primeiro": a ausência de legenda NUNCA é tratada como ausência de canto.
 * - Se há canto acústico antes da primeira legenda (além da tolerância), vale o áudio.
 * - Se legenda e áudio concordam, usa a legenda (timestamp por palavra é mais preciso).
 * - Sem evidência acústica, cai para a legenda (marcado como 'caption_only').
 */
export function resolveMusicVocalEntrySec(input: {
  acousticVocalRegions: IndependentVocalRegion[]
  captions: MusicCaption[]
}): MusicVocalEntryResolution {
  const vocals = (input.acousticVocalRegions ?? [])
    .filter(
      (r) =>
        Number.isFinite(r.startSec) &&
        Number.isFinite(r.endSec) &&
        r.endSec - r.startSec >= ACOUSTIC_VOCAL_MIN_DURATION_SEC &&
        r.vocalScore >= ACOUSTIC_VOCAL_MIN_SCORE,
    )
    .sort((a, b) => a.startSec - b.startSec)
  const caps = [...(input.captions ?? [])]
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
    .sort((a, b) => a.start - b.start)

  const acousticEntrySec = vocals.length > 0 ? roundTime(vocals[0]!.startSec, 3) : null
  const acousticExitSec = vocals.length > 0 ? roundTime(Math.max(...vocals.map((v) => v.endSec)), 3) : null
  const captionEntrySec = caps.length > 0 ? roundTime(caps[0]!.start, 3) : null
  const captionExitSec = caps.length > 0 ? roundTime(Math.max(...caps.map((c) => c.end)), 3) : null
  const captionDelaySec =
    acousticEntrySec != null && captionEntrySec != null ? roundTime(captionEntrySec - acousticEntrySec, 3) : null

  const exitSec =
    acousticExitSec != null && captionExitSec != null
      ? Math.max(acousticExitSec, captionExitSec)
      : (acousticExitSec ?? captionExitSec)

  if (acousticEntrySec == null && captionEntrySec == null) {
    return { entrySec: null, exitSec: null, source: 'none', acousticEntrySec, captionEntrySec, captionDelaySec, uncaptionedOpeningWindow: null }
  }
  if (acousticEntrySec == null) {
    return { entrySec: captionEntrySec, exitSec, source: 'caption_only', acousticEntrySec, captionEntrySec, captionDelaySec, uncaptionedOpeningWindow: null }
  }
  if (captionEntrySec == null || captionDelaySec! > VOCAL_ENTRY_CAPTION_TOLERANCE_SEC) {
    return {
      entrySec: acousticEntrySec,
      exitSec,
      source: 'acoustic',
      acousticEntrySec,
      captionEntrySec,
      captionDelaySec,
      uncaptionedOpeningWindow: {
        startSec: acousticEntrySec,
        endSec: captionEntrySec ?? acousticExitSec ?? acousticEntrySec,
      },
    }
  }
  return {
    entrySec: Math.min(acousticEntrySec, captionEntrySec),
    exitSec,
    source: 'caption_confirmed_by_acoustic',
    acousticEntrySec,
    captionEntrySec,
    captionDelaySec,
    uncaptionedOpeningWindow: null,
  }
}
