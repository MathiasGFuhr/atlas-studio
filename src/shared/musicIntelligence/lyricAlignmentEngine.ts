import type { MusicCaption } from '../musicAnalysis'
import { alignLyricsToAudioCues, parseSunoLyrics, type AlignedLyricLine } from '../aiStudio/lyricAlignment'
import { roundTime } from '../audio/time'
import { secToSample } from './types'

/**
 * Motor de alinhamento entre letra oficial, legendas sincronizadas e palavras (Seção 8).
 * - Reaproveita integralmente `alignLyricsToAudioCues` e `parseSunoLyrics` do Atlas AI Studio.
 * - Suporta timestamps por palavra (quando fornecidos pelo faster-whisper) sem nunca fabricar tempos.
 * - Detecta divergências entre letra oficial e áudio real e preserva regiões vocais sem palavras reconhecidas.
 */

export interface AlignedWord {
  word: string
  startSec: number
  endSec: number
  startSample: number
  endSample: number
  confidence: number
}

export interface AlignedPhrase {
  id: string
  text: string
  recognizedText: string
  sectionHint: string | null
  startSec: number
  endSec: number
  startSample: number
  endSample: number
  confidence: number
  words: AlignedWord[]
  isVocalizationCue: boolean
  divergentFromOfficial: boolean
  divergenceReason: string | null
}

export interface LyricDivergence {
  lineNumber: number
  sectionTag: string
  officialText: string
  recognizedText: string
  startSec: number | null
  endSec: number | null
  reason: string
}

export interface VocalAlignmentResult {
  hasOfficialLyrics: boolean
  hasRecognizedCaptions: boolean
  hasWordTimestamps: boolean
  phrases: AlignedPhrase[]
  words: AlignedWord[]
  alignedLines: AlignedLyricLine[]
  divergences: LyricDivergence[]
  structuralHintsFromLyrics: Array<{ sectionTag: string; isInstrumentalMarker: boolean; approxStartSec: number | null }>
  averageConfidence: number
  lowConfidenceCount: number
  unmatchedOfficialLineCount: number
}

const HALLUCINATION_REGEX =
  /amara\.org|legendas?\s+(pela|por)|subtitles?\s+by|thanks\s+for\s+watching|obrigad[oa]\s+por\s+assistir|inscreva-se|www\.|transcri[çc][ãa]o\s+e\s+pela/i
const NON_LYRIC_ONLY_REGEX = /^[\s♪♫♬♩\[\]()*_.,!?:;-]*(m[uú]sica|music|instrumental|aplausos|applause|sil[eê]ncio|silence)?[\s♪♫♬♩\[\]()*_.,!?:;-]*$/i
const VOCALIZATION_TEXT_REGEX = /\b(o+h+|a+h+|u+h+|e+h+|y+e+a+h+|w+o+a+h+|h+e+y+|l+a+|n+a+|aleluia|hallelujah|am[eé]m|amen|gl[oó]ria)\b/i

export function sanitizeMusicCaptions(captions: MusicCaption[], durationSec: number): MusicCaption[] {
  const cleaned = captions
    .map((cue) => ({
      start: Number(cue.start),
      end: Number(cue.end),
      text: String(cue.text ?? '').replace(/\s+/g, ' ').trim(),
    }))
    .filter(
      (cue) =>
        Number.isFinite(cue.start) &&
        Number.isFinite(cue.end) &&
        cue.end > cue.start &&
        cue.start < durationSec &&
        cue.text.length > 0 &&
        !HALLUCINATION_REGEX.test(cue.text) &&
        !NON_LYRIC_ONLY_REGEX.test(cue.text),
    )
    .sort((a, b) => a.start - b.start || a.end - b.end)

  // Descarta repetições espúrias de alucinação de Whisper em trechos longos sem voz
  const out: MusicCaption[] = []
  let repeats = 0
  for (const cue of cleaned) {
    const prev = out[out.length - 1]
    if (prev && prev.text.toLowerCase() === cue.text.toLowerCase()) {
      repeats += 1
      if (repeats >= 3 && cue.start - prev.end > 4) continue
    } else {
      repeats = 0
    }
    out.push({
      start: roundTime(Math.max(0, cue.start), 3),
      end: roundTime(Math.min(durationSec, cue.end), 3),
      text: cue.text,
    })
  }
  return out
}

export interface RawWhisperWord {
  word: string
  start: number
  end: number
  probability?: number | null
}

export function buildVocalAlignment(input: {
  durationSec: number
  sampleRate: number
  totalSamples: number
  captions: MusicCaption[]
  officialLyrics?: string | null
  whisperWords?: RawWhisperWord[] | null
}): VocalAlignmentResult {
  const { durationSec, sampleRate, totalSamples } = input
  const cleanCaptions = sanitizeMusicCaptions(input.captions ?? [], durationSec)
  const officialLyrics = (input.officialLyrics ?? '').trim()
  const hasOfficialLyrics = officialLyrics.length > 0

  // Normaliza palavras reais do Whisper (nunca inventa timestamps por interpolação)
  const words: AlignedWord[] = (input.whisperWords ?? [])
    .map((item) => {
      const word = String(item.word ?? '').trim()
      const startSec = Number(item.start)
      const endSec = Number(item.end)
      const confidence =
        item.probability != null && Number.isFinite(Number(item.probability))
          ? Math.max(0, Math.min(1, Number(item.probability)))
          : 0.72
      if (!word || !Number.isFinite(startSec) || !Number.isFinite(endSec) || endSec <= startSec) return null
      if (startSec >= durationSec || HALLUCINATION_REGEX.test(word) || NON_LYRIC_ONLY_REGEX.test(word)) return null
      const clampedStart = roundTime(Math.max(0, startSec), 3)
      const clampedEnd = roundTime(Math.min(durationSec, endSec), 3)
      if (clampedEnd <= clampedStart) return null
      return {
        word,
        startSec: clampedStart,
        endSec: clampedEnd,
        startSample: secToSample(clampedStart, sampleRate, totalSamples),
        endSample: secToSample(clampedEnd, sampleRate, totalSamples),
        confidence: roundTime(confidence, 3),
      }
    })
    .filter((w): w is AlignedWord => Boolean(w))
    .sort((a, b) => a.startSample - b.startSample || a.endSample - b.endSample)

  const wordsInSpan = (startSec: number, endSec: number): AlignedWord[] =>
    words.filter((w) => w.endSec > startSec + 0.01 && w.startSec < endSec - 0.01)

  const divergences: LyricDivergence[] = []
  const phrases: AlignedPhrase[] = []
  let alignedLines: AlignedLyricLine[] = []
  let averageConfidence = cleanCaptions.length > 0 ? 0.78 : 0
  let lowConfidenceCount = 0
  let unmatchedOfficialLineCount = 0
  const structuralHintsFromLyrics: VocalAlignmentResult['structuralHintsFromLyrics'] = []

  if (hasOfficialLyrics && cleanCaptions.length > 0) {
    const parsedSuno = parseSunoLyrics(officialLyrics)
    const report = alignLyricsToAudioCues({
      officialLyrics,
      recognizedCues: cleanCaptions,
      lowConfidenceThreshold: 0.5,
    })
    alignedLines = report.lines
    averageConfidence = report.averageConfidence
    lowConfidenceCount = report.lowConfidenceCount
    unmatchedOfficialLineCount = report.unmatchedLineCount

    const matchedRanges: Array<{ start: number; end: number }> = []
    for (const line of report.lines) {
      if (line.start == null || line.end == null) {
        divergences.push({
          lineNumber: line.lineNumber,
          sectionTag: line.sectionTag,
          officialText: line.officialText,
          recognizedText: line.matchedRecognizedText,
          startSec: null,
          endSec: null,
          reason: line.reviewReason ?? 'Verso oficial sem correspondência temporal no áudio.',
        })
        continue
      }
      if (line.needsHumanReview) {
        divergences.push({
          lineNumber: line.lineNumber,
          sectionTag: line.sectionTag,
          officialText: line.officialText,
          recognizedText: line.matchedRecognizedText,
          startSec: line.start,
          endSec: line.end,
          reason: line.reviewReason ?? 'Divergência entre letra oficial e áudio reconhecido.',
        })
      }
      matchedRanges.push({ start: line.start, end: line.end })
      const startSample = secToSample(line.start, sampleRate, totalSamples)
      const endSample = Math.max(startSample + 1, secToSample(line.end, sampleRate, totalSamples))
      phrases.push({
        id: `phrase-${phrases.length + 1}`,
        text: line.officialText,
        recognizedText: line.matchedRecognizedText,
        sectionHint: line.sectionTag || null,
        startSec: line.start,
        endSec: line.end,
        startSample,
        endSample,
        confidence: line.confidence,
        words: wordsInSpan(line.start, line.end),
        isVocalizationCue: VOCALIZATION_TEXT_REGEX.test(line.officialText),
        divergentFromOfficial: line.needsHumanReview,
        divergenceReason: line.reviewReason ?? null,
      })
    }

    // Preserva cues acústicos reais não casados com a letra oficial (ex.: refrão repetido, ad-libs, coral cantado)
    for (const cue of cleanCaptions) {
      const covered = matchedRanges.some(
        (range) => Math.min(cue.end, range.end) - Math.max(cue.start, range.start) > 0.25,
      )
      if (covered) continue
      const startSample = secToSample(cue.start, sampleRate, totalSamples)
      const endSample = Math.max(startSample + 1, secToSample(cue.end, sampleRate, totalSamples))
      phrases.push({
        id: `phrase-audio-${phrases.length + 1}`,
        text: cue.text,
        recognizedText: cue.text,
        sectionHint: null,
        startSec: cue.start,
        endSec: cue.end,
        startSample,
        endSample: Math.min(totalSamples, endSample),
        confidence: 0.62,
        words: wordsInSpan(cue.start, cue.end),
        isVocalizationCue: VOCALIZATION_TEXT_REGEX.test(cue.text),
        divergentFromOfficial: true,
        divergenceReason: 'Trecho cantado no áudio não consta na posição correspondente da letra oficial.',
      })
    }

    // Mapeia tags estruturais da letra oficial para referência
    const alignedByLine = new Map(report.lines.map((l) => [l.lineNumber, l]))
    let lastTime: number | null = null
    for (const rawLine of parsedSuno) {
      const aligned = alignedByLine.get(rawLine.lineNumber)
      if (aligned?.start != null) lastTime = aligned.start
      if (rawLine.isInstrumentalMarker) {
        structuralHintsFromLyrics.push({
          sectionTag: rawLine.sectionTag,
          isInstrumentalMarker: true,
          approxStartSec: lastTime,
        })
      }
    }
  } else {
    // Sem letra oficial (ou sem captions ainda): usa diretamente as legendas acústicas reais
    for (const cue of cleanCaptions) {
      const startSample = secToSample(cue.start, sampleRate, totalSamples)
      const endSample = Math.min(totalSamples, Math.max(startSample + 1, secToSample(cue.end, sampleRate, totalSamples)))
      const phraseWords = wordsInSpan(cue.start, cue.end)
      const wordConf =
        phraseWords.length > 0
          ? phraseWords.reduce((sum, w) => sum + w.confidence, 0) / phraseWords.length
          : 0.78
      phrases.push({
        id: `phrase-${phrases.length + 1}`,
        text: cue.text,
        recognizedText: cue.text,
        sectionHint: null,
        startSec: cue.start,
        endSec: cue.end,
        startSample,
        endSample,
        confidence: roundTime(wordConf, 3),
        words: phraseWords,
        isVocalizationCue: VOCALIZATION_TEXT_REGEX.test(cue.text),
        divergentFromOfficial: false,
        divergenceReason: null,
      })
    }
    if (hasOfficialLyrics && cleanCaptions.length === 0) {
      const parsed = parseSunoLyrics(officialLyrics)
      unmatchedOfficialLineCount = parsed.filter((l) => !l.isInstrumentalMarker).length
      lowConfidenceCount = unmatchedOfficialLineCount
    }
  }

  phrases.sort((a, b) => a.startSample - b.startSample || a.endSample - b.endSample)

  return {
    hasOfficialLyrics,
    hasRecognizedCaptions: cleanCaptions.length > 0,
    hasWordTimestamps: words.length > 0,
    phrases,
    words,
    alignedLines,
    divergences,
    structuralHintsFromLyrics,
    averageConfidence: roundTime(averageConfidence, 3),
    lowConfidenceCount,
    unmatchedOfficialLineCount,
  }
}
