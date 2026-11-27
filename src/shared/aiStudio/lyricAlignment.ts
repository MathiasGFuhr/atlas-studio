import type { MusicCaption } from '../musicAnalysis'
import { roundTime } from '../audio/time'

export interface ParsedSunoLyricLine {
  lineNumber: number
  sectionTag: string
  text: string
  isInstrumentalMarker: boolean
}

export interface AlignedLyricLine {
  lineNumber: number
  sectionTag: string
  officialText: string
  matchedRecognizedText: string
  /** null quando não houve evidência acústica confiável (nunca inventa timestamp). */
  start: number | null
  end: number | null
  confidence: number
  needsHumanReview: boolean
  reviewReason?: string
}

export interface LyricAlignmentReport {
  lines: AlignedLyricLine[]
  captions: MusicCaption[]
  averageConfidence: number
  lowConfidenceCount: number
  unmatchedLineCount: number
}

const SECTION_HEADER_REGEX = /^\s*\[([^\]]+)\]\s*$/
const INSTRUMENTAL_SECTION_REGEX = /\b(intro|instrumental|solo|interlude|outro|break|guitar|piano|violin|drums)\b/i

function foldTokens(text: string): string[] {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

function tokenOverlapScore(official: string[], recognized: string[]): number {
  if (official.length === 0 || recognized.length === 0) return 0
  const recCounts = new Map<string, number>()
  for (const tok of recognized) {
    recCounts.set(tok, (recCounts.get(tok) ?? 0) + 1)
  }
  let matched = 0
  for (const tok of official) {
    const avail = recCounts.get(tok) ?? 0
    if (avail > 0) {
      matched += 1
      recCounts.set(tok, avail - 1)
      continue
    }
    // Partial prefix/stem match for sung inflections (e.g., "caminhando" vs "caminhar")
    if (tok.length >= 5) {
      const stem = tok.slice(0, 4)
      const fuzzyKey = [...recCounts.keys()].find((k) => k.length >= 4 && k.startsWith(stem) && (recCounts.get(k) ?? 0) > 0)
      if (fuzzyKey) {
        matched += 0.75
        recCounts.set(fuzzyKey, (recCounts.get(fuzzyKey) ?? 1) - 1)
      }
    }
  }
  const precision = matched / Math.max(1, recognized.length)
  const recall = matched / Math.max(1, official.length)
  if (precision + recall === 0) return 0
  return (2 * precision * recall) / (precision + recall)
}

/**
 * Analisa a letra completa do Suno preservando marcadores estruturais ([Verse], [Chorus], [Bridge], [Solo]).
 */
export function parseSunoLyrics(rawLyrics: string): ParsedSunoLyricLine[] {
  const lines = String(rawLyrics ?? '').replace(/\r\n/g, '\n').split('\n')
  const out: ParsedSunoLyricLine[] = []
  let currentSection = 'Verse'
  let lineCounter = 0

  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed) continue
    const headerMatch = SECTION_HEADER_REGEX.exec(trimmed)
    if (headerMatch) {
      currentSection = headerMatch[1]!.trim()
      if (INSTRUMENTAL_SECTION_REGEX.test(currentSection)) {
        lineCounter += 1
        out.push({
          lineNumber: lineCounter,
          sectionTag: currentSection,
          text: `[${currentSection}]`,
          isInstrumentalMarker: true,
        })
      }
      continue
    }

    lineCounter += 1
    out.push({
      lineNumber: lineCounter,
      sectionTag: currentSection,
      text: trimmed,
      isInstrumentalMarker: false,
    })
  }
  return out
}

/**
 * Alinhamento forçado monotônico (Programação Dinâmica) entre as linhas oficiais da letra
 * e os cues acústicos reconhecidos pelo faster-whisper.
 * - Preserva a grafia oficial da letra fornecida pelo usuário nas legendas finais.
 * - Nunca inventa timestamps quando uma linha não possui correspondência acústica; marca `needsHumanReview: true`.
 */
export function alignLyricsToAudioCues(input: {
  officialLyrics: string
  recognizedCues: MusicCaption[]
  lowConfidenceThreshold?: number
}): LyricAlignmentReport {
  const threshold = input.lowConfidenceThreshold ?? 0.52
  const parsed = parseSunoLyrics(input.officialLyrics)
  const vocalLines = parsed.filter((l) => !l.isInstrumentalMarker)
  const cues = [...input.recognizedCues]
    .filter((c) => c.text.trim() && Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
    .sort((a, b) => a.start - b.start || a.end - b.end)

  if (vocalLines.length === 0) {
    return {
      lines: [],
      captions: cues,
      averageConfidence: cues.length > 0 ? 0.7 : 0,
      lowConfidenceCount: 0,
      unmatchedLineCount: 0,
    }
  }

  if (cues.length === 0) {
    const emptyLines: AlignedLyricLine[] = vocalLines.map((line) => ({
      lineNumber: line.lineNumber,
      sectionTag: line.sectionTag,
      officialText: line.text,
      matchedRecognizedText: '',
      start: null,
      end: null,
      confidence: 0,
      needsHumanReview: true,
      reviewReason: 'Nenhuma transcrição acústica disponível para alinhar esta frase.',
    }))
    return {
      lines: emptyLines,
      captions: [],
      averageConfidence: 0,
      lowConfidenceCount: emptyLines.length,
      unmatchedLineCount: emptyLines.length,
    }
  }

  // Monotonic DP allowing 1 line -> 1 or 2 consecutive cues, or skipping unmatched line/cue
  const n = vocalLines.length
  const m = cues.length
  const lineTokens = vocalLines.map((l) => foldTokens(l.text))
  const cueTokens = cues.map((c) => foldTokens(c.text))

  type StepChoice =
    | { kind: 'skip_line' }
    | { kind: 'skip_cue' }
    | { kind: 'match_1'; score: number }
    | { kind: 'match_2'; score: number }

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(-1e9))
  const trace: StepChoice[][] = Array.from({ length: n + 1 }, () =>
    new Array<StepChoice>(m + 1).fill({ kind: 'skip_line' }),
  )

  dp[0]![0] = 0
  for (let i = 1; i <= n; i += 1) {
    dp[i]![0] = dp[i - 1]![0]! - 0.18
    trace[i]![0] = { kind: 'skip_line' }
  }
  for (let j = 1; j <= m; j += 1) {
    dp[0]![j] = dp[0]![j - 1]! - 0.08
    trace[0]![j] = { kind: 'skip_cue' }
  }

  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      let best = dp[i - 1]![j]! - 0.18
      let bestChoice: StepChoice = { kind: 'skip_line' }

      const skipCue = dp[i]![j - 1]! - 0.08
      if (skipCue > best) {
        best = skipCue
        bestChoice = { kind: 'skip_cue' }
      }

      const sim1 = tokenOverlapScore(lineTokens[i - 1]!, cueTokens[j - 1]!)
      const cand1 = dp[i - 1]![j - 1]! + sim1
      if (sim1 >= 0.2 && cand1 > best) {
        best = cand1
        bestChoice = { kind: 'match_1', score: sim1 }
      }

      if (j >= 2) {
        const mergedGap = cues[j - 1]!.start - cues[j - 2]!.end
        if (mergedGap <= 1.2) {
          const combinedTokens = [...cueTokens[j - 2]!, ...cueTokens[j - 1]!]
          const sim2 = tokenOverlapScore(lineTokens[i - 1]!, combinedTokens)
          const cand2 = dp[i - 1]![j - 2]! + sim2 * 1.05
          if (sim2 >= 0.25 && cand2 > best) {
            best = cand2
            bestChoice = { kind: 'match_2', score: sim2 }
          }
        }
      }

      dp[i]![j] = best
      trace[i]![j] = bestChoice
    }
  }

  const matchedByLine = new Map<number, { cueIndices: number[]; score: number }>()
  let ci = n
  let cj = m
  while (ci > 0 || cj > 0) {
    if (ci === 0) {
      cj -= 1
      continue
    }
    if (cj === 0) {
      ci -= 1
      continue
    }
    const step = trace[ci]![cj]!
    if (step.kind === 'match_1') {
      matchedByLine.set(ci - 1, { cueIndices: [cj - 1], score: step.score })
      ci -= 1
      cj -= 1
    } else if (step.kind === 'match_2') {
      matchedByLine.set(ci - 1, { cueIndices: [cj - 2, cj - 1], score: step.score })
      ci -= 1
      cj -= 2
    } else if (step.kind === 'skip_cue') {
      cj -= 1
    } else {
      ci -= 1
    }
  }

  const alignedLines: AlignedLyricLine[] = []
  const finalCaptions: MusicCaption[] = []
  let confSum = 0
  let lowConfidenceCount = 0
  let unmatchedLineCount = 0

  for (let idx = 0; idx < vocalLines.length; idx += 1) {
    const line = vocalLines[idx]!
    const match = matchedByLine.get(idx)
    if (!match || match.cueIndices.length === 0) {
      unmatchedLineCount += 1
      lowConfidenceCount += 1
      alignedLines.push({
        lineNumber: line.lineNumber,
        sectionTag: line.sectionTag,
        officialText: line.text,
        matchedRecognizedText: '',
        start: null,
        end: null,
        confidence: 0,
        needsHumanReview: true,
        reviewReason: 'Verso não localizado com segurança na faixa vocal (possível omissão, coro sobreposto ou melisma).',
      })
      continue
    }

    const firstCue = cues[match.cueIndices[0]!]!
    const lastCue = cues[match.cueIndices[match.cueIndices.length - 1]!]!
    const recognizedText = match.cueIndices.map((k) => cues[k]!.text.trim()).join(' ')
    const confidence = roundTime(Math.min(1, Math.max(0, match.score)), 3)
    const low = confidence < threshold
    if (low) lowConfidenceCount += 1
    confSum += confidence

    const start = roundTime(firstCue.start, 3)
    const end = roundTime(lastCue.end, 3)

    alignedLines.push({
      lineNumber: line.lineNumber,
      sectionTag: line.sectionTag,
      officialText: line.text,
      matchedRecognizedText: recognizedText,
      start,
      end,
      confidence,
      needsHumanReview: low,
      reviewReason: low
        ? `Similaridade fonética/textual baixa (${Math.round(confidence * 100)}%); confira início e fim no áudio.`
        : undefined,
    })

    finalCaptions.push({
      start,
      end,
      text: line.text,
    })
  }

  return {
    lines: alignedLines,
    captions: finalCaptions,
    averageConfidence: vocalLines.length > 0 ? roundTime(confSum / vocalLines.length, 3) : 0,
    lowConfidenceCount,
    unmatchedLineCount,
  }
}
