import type { MusicCaption } from '../musicAnalysis'
import { roundTime } from '../audio/time'

export interface RecognizedAudioWord {
  word: string
  start: number
  end: number
  probability?: number | null
}

export interface ParsedSunoLyricLine {
  lineNumber: number
  sectionTag: string
  text: string
  isInstrumentalMarker: boolean
  /** Tags de direção/execução inline removidas do texto (ex.: ["Spoken"], ["Echoing"]). */
  deliveryTags?: string[]
}

export interface AlignedLyricWord {
  word: string
  start: number
  end: number
  probability: number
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
  words?: AlignedLyricWord[]
  deliveryTags?: string[]
}

export interface LyricAlignmentReport {
  lines: AlignedLyricLine[]
  captions: MusicCaption[]
  averageConfidence: number
  lowConfidenceCount: number
  unmatchedLineCount: number
  alignmentMode?: 'word_level' | 'cue_level'
}

const INLINE_BRACKET_TAG_REGEX = /\[([^\]]+)\]/g
const STANDALONE_PAREN_REGEX = /^\(([^()]+)\)$/
const LEADING_PAREN_REGEX = /^\(([^()]+)\)\s*[:\-–—]?\s*/
const TRAILING_PAREN_REGEX = /\s*\(([^()]+)\)$/
const INSTRUMENTAL_SECTION_REGEX = /\b(intro|instrumental|solo|interlude|outro|break|guitar|piano|violin|drums)\b/i

const STAGE_DIRECTION_CORE_REGEX =
  /\b(instrumental|solo|intro|outro|interlude|interludio|breakdown|break|spoken|falad[oa]|fala|announcer|locutor|narrator|narrador|whisper\w*|sussurr\w*|echo\w*|reverb|crowd|plateia|applause|aplausos|cheering|roaring|murmuring|clapping|humming|fade\w*|guitar\w*|violao|piano|organ|orgao|hammond|drums|bateria|bass|baixo|violin\w*|strings|cordas|brass|metais|synth|orchestral|silence|silencio|pause|pausa|ad[- ]?libs?|callout|speech|narration|monologue|offstage|acappella|cappella|music|musica)\b/i

const STAGE_DIRECTION_WORDS = new Set([
  'intro', 'outro', 'instrumental', 'solo', 'interlude', 'interludio', 'break', 'breakdown',
  'bridge', 'ponte', 'verse', 'verso', 'chorus', 'refrao', 'pre', 'post', 'build', 'buildup',
  'drop', 'swell', 'swells', 'fade', 'fadeout', 'fadein', 'out', 'in', 'guitar', 'guitarra',
  'violao', 'piano', 'organ', 'orgao', 'hammond', 'drums', 'bateria', 'bass', 'baixo',
  'violin', 'violino', 'strings', 'cordas', 'brass', 'metais', 'synth', 'pad', 'kick', 'snare',
  'roll', 'beat', 'tempo', 'bpm', 'key', 'change', 'band', 'banda', 'full', 'orchestral',
  'acoustic', 'acustico', 'electric', 'eletrica', 'music', 'musica', 'silence', 'silencio',
  'pause', 'pausa', 'applause', 'aplausos', 'crowd', 'plateia', 'cheering', 'roaring',
  'murmuring', 'clapping', 'hushed', 'humming', 'choir', 'coral', 'coro', 'backing', 'vocals',
  'vocal', 'voice', 'voz', 'male', 'female', 'tenor', 'soprano', 'lead', 'offstage', 'distant',
  'stage', 'palco', 'lights', 'dark', 'walking', 'toward', 'the', 'a', 'an', 'to', 'of',
  'soft', 'softly', 'heavy', 'reverb', 'echo', 'echoing', 'delay', 'spoken', 'falado', 'falada',
  'fala', 'announcer', 'locutor', 'narrator', 'narrador', 'whisper', 'whispered', 'whispering',
  'sussurro', 'sussurrado', 'shout', 'shouted', 'shouting', 'ad', 'lib', 'adlib', 'adlibs',
  'callout', 'speech', 'narration', 'monologue', 'slowly', 'rising', 'fading', 'holding',
  'sustaining', 'entering', 'returning', 'driving', 'stripped', 'back', 'only', 'with', 'and',
  'cappella', 'acappella', 'hitting', 'getting', 'closer', 'less', 'more', 'explosion',
  'singing', 'recognizes', 'e', 'de', 'do', 'da', 'com', 'sem', 'ao', 'vivo', 'live', 'low',
  'high', 'warm', 'epic', 'up', 'down', 'repeat', 'repete', 'final', 'opening', 'closing',
  'x2', 'x3', 'x4', '1', '2', '3', '4',
])

/**
 * Identifica indicações cênicas/técnicas entre parênteses (ex.: `(Spoken - Announcer Voice, Echoing)`,
 * `(Guitar Solo)`, `(Crowd Cheering)`), sem descartar vocais cantados reais como `(Aleluia!)` ou `(Oh, glória!)`.
 */
export function isParentheticalStageDirection(innerText: string): boolean {
  const folded = String(innerText ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  if (!STAGE_DIRECTION_CORE_REGEX.test(folded)) return false
  const tokens = foldTokens(innerText)
  if (tokens.length === 0) return false
  let stageHits = 0
  for (const tok of tokens) {
    if (STAGE_DIRECTION_WORDS.has(tok)) stageHits += 1
  }
  return stageHits / tokens.length >= 0.8
}

/**
 * Remove tags inline do Suno/produção (ex.: `[Spoken]`, `[Echoing]`, `(Whispering)`)
 * preservando integralmente o texto falado/cantado real.
 */
export function stripInlineLyricTags(rawText: string): string {
  let text = String(rawText ?? '').replace(INLINE_BRACKET_TAG_REGEX, ' ').replace(/\s+/g, ' ').trim()
  if (/\[[^\]]+\]/.test(String(rawText ?? ''))) {
    text = text.replace(/^[:\-–—]+\s*/, '').trim()
  }
  const leadParen = LEADING_PAREN_REGEX.exec(text)
  if (leadParen && isParentheticalStageDirection(leadParen[1] ?? '')) {
    const rest = text.slice(leadParen[0].length).trim()
    if (rest) text = rest
  }
  const trailParen = TRAILING_PAREN_REGEX.exec(text)
  if (trailParen && isParentheticalStageDirection(trailParen[1] ?? '')) {
    const rest = text.slice(0, trailParen.index).trim()
    if (rest) text = rest
  }
  return text.replace(/\s+/g, ' ').trim()
}

function foldTokens(text: string): string[] {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
}

/** Chave fonética simplificada para português/multilíngue cantado (lida com elisões, s/z/ç, ch/x, h mudo, nasais). */
function phoneticKey(token: string): string {
  if (!token) return ''
  let k = token
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
  k = k
    .replace(/^h/, '')
    .replace(/ch/g, 'x')
    .replace(/lh/g, 'l')
    .replace(/nh/g, 'n')
    .replace(/qu/g, 'k')
    .replace(/c([ei])/g, 's$1')
    .replace(/c/g, 'k')
    .replace(/ss/g, 's')
    .replace(/z/g, 's')
    .replace(/g([ei])/g, 'j$1')
    .replace(/y/g, 'i')
    .replace(/w/g, 'v')
    .replace(/ph/g, 'f')
    .replace(/ou/g, 'o')
    .replace(/ei/g, 'e')
    .replace(/m$/g, 'n')
    .replace(/(.)\1+/g, '$1')
  return k
}

function normalizedLevenshtein(a: string, b: string): number {
  if (a === b) return 1
  if (!a || !b) return 0
  const la = a.length
  const lb = b.length
  const maxLen = Math.max(la, lb)
  if (Math.abs(la - lb) > Math.ceil(maxLen * 0.55)) return 0
  const prev = new Int32Array(lb + 1)
  const curr = new Int32Array(lb + 1)
  for (let j = 0; j <= lb; j += 1) prev[j] = j
  for (let i = 1; i <= la; i += 1) {
    curr[0] = i
    const ca = a.charCodeAt(i - 1)
    for (let j = 1; j <= lb; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1
      curr[j] = Math.min(prev[j]! + 1, curr[j - 1]! + 1, prev[j - 1]! + cost)
    }
    for (let j = 0; j <= lb; j += 1) prev[j] = curr[j]!
  }
  return Math.max(0, 1 - prev[lb]! / maxLen)
}

function tokenPairSimilarity(aFold: string, aPhon: string, bFold: string, bPhon: string): number {
  if (!aFold || !bFold) return 0
  if (aFold === bFold) return 1.0
  if (aPhon && bPhon && aPhon === bPhon) return 0.92
  // Lida com variações cantadas frequentes (ex.: "chama" vs "chamar", "povo" vs "pó", "clono" vs "trono", "cito" vs "ressuscitou")
  if (aFold.length >= 3 && bFold.length >= 3) {
    if (aFold.startsWith(bFold) || bFold.startsWith(aFold)) {
      const ratio = Math.min(aFold.length, bFold.length) / Math.max(aFold.length, bFold.length)
      if (ratio >= 0.5) return Math.max(0.74, ratio)
    }
    if (aFold.endsWith(bFold) || bFold.endsWith(aFold)) {
      const minLen = Math.min(aFold.length, bFold.length)
      if (minLen >= 4) return 0.72
    }
  }
  const levFold = normalizedLevenshtein(aFold, bFold)
  const levPhon = aPhon && bPhon ? normalizedLevenshtein(aPhon, bPhon) : 0
  const best = Math.max(levFold, levPhon * 0.96)
  if (best >= 0.62) return best
  // Palavras curtas de 2 letras com prefixo igual (ex.: "pó" vs "povo")
  if (Math.min(aFold.length, bFold.length) === 2 && (aFold.startsWith(bFold) || bFold.startsWith(aFold))) {
    return 0.64
  }
  return 0
}

/** Soma das similaridades dos tokens oficiais encontrados (cada token reconhecido usado no máximo uma vez). */
function matchedTokenSimilarity(official: string[], recognized: string[]): number {
  const recMeta = recognized.map((t) => ({ fold: t, phon: phoneticKey(t), used: false }))
  let matched = 0
  for (const tok of official) {
    const phon = phoneticKey(tok)
    let bestIdx = -1
    let bestSim = 0
    for (let j = 0; j < recMeta.length; j += 1) {
      if (recMeta[j]!.used) continue
      const sim = tokenPairSimilarity(tok, phon, recMeta[j]!.fold, recMeta[j]!.phon)
      if (sim > bestSim) {
        bestSim = sim
        bestIdx = j
      }
    }
    if (bestIdx >= 0 && bestSim >= 0.62) {
      matched += bestSim
      recMeta[bestIdx]!.used = true
    }
  }
  return matched
}

/** Fração dos tokens do verso oficial com evidência no texto reconhecido. */
function tokenRecallScore(official: string[], recognized: string[]): number {
  if (official.length === 0 || recognized.length === 0) return 0
  return matchedTokenSimilarity(official, recognized) / official.length
}

function tokenOverlapScore(official: string[], recognized: string[]): number {
  if (official.length === 0 || recognized.length === 0) return 0
  const matched = matchedTokenSimilarity(official, recognized)
  const precision = matched / Math.max(1, recognized.length)
  const recall = matched / Math.max(1, official.length)
  if (precision + recall === 0) return 0
  return (2 * precision * recall) / (precision + recall)
}

/**
 * Seleciona o cluster contíguo mais denso de palavras alinhadas de uma mesma frase,
 * descartando eventuais correspondências isoladas distantes (> 9s) que inflariam o span de um verso.
 */
function pruneOutlierLineWordMatches<T extends { word: AlignedLyricWord; sim: number }>(
  matches: T[],
  maxLineSpanSec = 11.5,
): T[] {
  if (matches.length <= 1) return matches
  const sorted = [...matches].sort((a, b) => a.word.start - b.word.start)
  if (sorted[sorted.length - 1]!.word.end - sorted[0]!.word.start <= maxLineSpanSec) {
    return sorted
  }
  let bestCluster: T[] = []
  let bestScore = -1
  for (let i = 0; i < sorted.length; i += 1) {
    const cluster: T[] = []
    let score = 0
    const anchorStart = sorted[i]!.word.start
    for (let j = i; j < sorted.length; j += 1) {
      if (sorted[j]!.word.end - anchorStart > maxLineSpanSec) break
      cluster.push(sorted[j]!)
      score += sorted[j]!.sim
    }
    if (score > bestScore || (score === bestScore && cluster.length > bestCluster.length)) {
      bestScore = score
      bestCluster = cluster
    }
  }
  return bestCluster
}

function alignVocalLinesToWords(input: {
  vocalLines: ParsedSunoLyricLine[]
  words: RecognizedAudioWord[]
  threshold: number
}): LyricAlignmentReport {
  const { vocalLines, threshold } = input
  const cleanWords: Array<AlignedLyricWord & { fold: string; phon: string }> = []
  for (const w of input.words) {
    const start = Number(w.start)
    const end = Number(w.end)
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) continue
    const tokens = foldTokens(w.word)
    if (tokens.length === 0) continue
    const rawProb = Number(w.probability)
    const probability = Number.isFinite(rawProb) ? Math.max(0, Math.min(1, rawProb)) : 0.78
    if (tokens.length === 1) {
      const fold = tokens[0]!
      cleanWords.push({
        word: w.word.trim(),
        start: roundTime(start, 3),
        end: roundTime(end, 3),
        probability: roundTime(probability, 3),
        fold,
        phon: phoneticKey(fold),
      })
    } else {
      // Se o Whisper agrupou duas palavras num token (ex.: "pra-enterrar"), divide proporcionalmente pelo tempo real desse token
      const dur = end - start
      const totalChars = Math.max(1, tokens.reduce((acc, t) => acc + t.length, 0))
      let cur = start
      for (const tok of tokens) {
        const slice = (dur * tok.length) / totalChars
        const nextEnd = Math.min(end, cur + Math.max(0.02, slice))
        cleanWords.push({
          word: tok,
          start: roundTime(cur, 3),
          end: roundTime(Math.max(cur + 0.01, nextEnd), 3),
          probability: roundTime(probability, 3),
          fold: tok,
          phon: phoneticKey(tok),
        })
        cur = nextEnd
      }
    }
  }
  cleanWords.sort((a, b) => a.start - b.start || a.end - b.end)

  if (cleanWords.length === 0) {
    const emptyLines: AlignedLyricLine[] = vocalLines.map((line) => ({
      lineNumber: line.lineNumber,
      sectionTag: line.sectionTag,
      officialText: line.text,
      matchedRecognizedText: '',
      start: null,
      end: null,
      confidence: 0,
      needsHumanReview: true,
      reviewReason: 'Nenhuma palavra acústica reconhecida para alinhar esta frase.',
      ...(line.deliveryTags?.length ? { deliveryTags: line.deliveryTags } : {}),
    }))
    return {
      lines: emptyLines,
      captions: [],
      averageConfidence: 0,
      lowConfidenceCount: emptyLines.length,
      unmatchedLineCount: emptyLines.length,
      alignmentMode: 'word_level',
    }
  }

  interface OfficialTokenNode {
    lineIdx: number
    fold: string
    phon: string
  }
  const officialTokens: OfficialTokenNode[] = []
  const lineTokenCounts: number[] = []
  for (let lineIdx = 0; lineIdx < vocalLines.length; lineIdx += 1) {
    const toks = foldTokens(vocalLines[lineIdx]!.text)
    lineTokenCounts.push(toks.length)
    for (const tok of toks) {
      officialTokens.push({ lineIdx, fold: tok, phon: phoneticKey(tok) })
    }
  }

  const N = officialTokens.length
  const M = cleanWords.length
  const stride = M + 1
  const dp = new Float32Array((N + 1) * stride)
  // 0 = skip_official, 1 = skip_word, 2 = match
  const trace = new Uint8Array((N + 1) * stride)

  const SKIP_OFFICIAL_PENALTY = 0.65
  const SKIP_WORD_PENALTY = 0.28

  for (let i = 1; i <= N; i += 1) {
    dp[i * stride] = -i * SKIP_OFFICIAL_PENALTY
    trace[i * stride] = 0
  }
  for (let j = 1; j <= M; j += 1) {
    dp[j] = -j * SKIP_WORD_PENALTY
    trace[j] = 1
  }

  for (let i = 1; i <= N; i += 1) {
    const ot = officialTokens[i - 1]!
    const rowOff = i * stride
    const prevOff = (i - 1) * stride
    for (let j = 1; j <= M; j += 1) {
      const cw = cleanWords[j - 1]!
      let best = dp[prevOff + j]! - SKIP_OFFICIAL_PENALTY
      let choice = 0

      const skipWordScore = dp[rowOff + j - 1]! - SKIP_WORD_PENALTY
      if (skipWordScore > best) {
        best = skipWordScore
        choice = 1
      }

      const sim = tokenPairSimilarity(ot.fold, ot.phon, cw.fold, cw.phon)
      if (sim >= 0.62) {
        const matchScore = dp[prevOff + j - 1]! + sim * 2.35
        if (matchScore > best) {
          best = matchScore
          choice = 2
        }
      }

      dp[rowOff + j] = best
      trace[rowOff + j] = choice
    }
  }

  // Backtrack monotonic word alignments
  const matchesByLine = new Map<number, Array<{ word: AlignedLyricWord; sim: number; wordIdx: number }>>()
  let ci = N
  let cj = M
  while (ci > 0 && cj > 0) {
    const choice = trace[ci * stride + cj]!
    if (choice === 2) {
      const ot = officialTokens[ci - 1]!
      const cw = cleanWords[cj - 1]!
      const sim = tokenPairSimilarity(ot.fold, ot.phon, cw.fold, cw.phon)
      const list = matchesByLine.get(ot.lineIdx) ?? []
      list.push({
        word: { word: cw.word, start: cw.start, end: cw.end, probability: cw.probability },
        sim,
        wordIdx: cj - 1,
      })
      matchesByLine.set(ot.lineIdx, list)
      ci -= 1
      cj -= 1
    } else if (choice === 1) {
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
  let prevEndSec = 0

  for (let lineIdx = 0; lineIdx < vocalLines.length; lineIdx += 1) {
    const line = vocalLines[lineIdx]!
    const totalTokens = Math.max(1, lineTokenCounts[lineIdx] ?? 1)
    const rawMatches = matchesByLine.get(lineIdx) ?? []
    const clustered = pruneOutlierLineWordMatches(rawMatches, 11.5)
    const matchedSimSum = clustered.reduce((acc, m) => acc + m.sim, 0)
    const recall = matchedSimSum / totalTokens
    const minMatchedWords = totalTokens <= 2 ? 1 : Math.max(2, Math.ceil(totalTokens * 0.35))

    if (clustered.length < minMatchedWords || recall < 0.34) {
      unmatchedLineCount += 1
      lowConfidenceCount += 1
      alignedLines.push({
        lineNumber: line.lineNumber,
        sectionTag: line.sectionTag,
        officialText: line.text,
        matchedRecognizedText: clustered.map((m) => m.word.word).join(' '),
        start: null,
        end: null,
        confidence: roundTime(Math.min(0.35, recall), 3),
        needsHumanReview: true,
        reviewReason:
          'Verso não localizado com evidência acústica suficiente na faixa vocal (elegível para retranscrição direcionada).',
        ...(line.deliveryTags?.length ? { deliveryTags: line.deliveryTags } : {}),
      })
      continue
    }

    let firstWordIdx = clustered[0]!.wordIdx
    const lastWordIdx = clustered[clustered.length - 1]!.wordIdx

    // Recuperação generalizável de palavra inicial dividida em 2 tokens pelo Whisper
    // (ex.: "Nenhum" reconhecido como "Nem" + "um", sem descartar ~0.8s do início do verso).
    const firstOfficialTok = foldTokens(line.text)[0] ?? ''
    const firstMatchedWord = cleanWords[firstWordIdx]!
    const firstMatchedFold = foldTokens(firstMatchedWord.word)[0] ?? ''
    const alreadyMatchedFirst =
      firstOfficialTok.length > 0 &&
      tokenPairSimilarity(
        firstOfficialTok,
        phoneticKey(firstOfficialTok),
        firstMatchedFold,
        phoneticKey(firstMatchedFold),
      ) >= 0.65
    if (firstOfficialTok.length >= 4 && !alreadyMatchedFirst && firstWordIdx >= 2) {
      const prev2 = cleanWords[firstWordIdx - 2]!
      const prev1 = cleanWords[firstWordIdx - 1]!
      const combinedFold = (foldTokens(prev2.word)[0] ?? '') + (foldTokens(prev1.word)[0] ?? '')
      if (
        combinedFold.length >= 3 &&
        prev2.start >= prevEndSec - 0.12 &&
        firstMatchedWord.start - prev2.start <= 3.2
      ) {
        const simSplit = tokenPairSimilarity(
          firstOfficialTok,
          phoneticKey(firstOfficialTok),
          combinedFold,
          phoneticKey(combinedFold),
        )
        if (simSplit >= 0.72) {
          firstWordIdx = firstWordIdx - 2
        }
      }
    }

    const spanWords = cleanWords
      .slice(firstWordIdx, lastWordIdx + 1)
      .map((w) => ({ word: w.word, start: w.start, end: w.end, probability: w.probability }))

    let start = spanWords[0]!.start
    let end = spanWords[spanWords.length - 1]!.end

    // Proteção universal contra estiramento DTW de artigo/partícula curta inicial após pausa instrumental
    // ou quando uma palavra curta (<=3 letras, ex.: "E", "Mas", "Nem") é esticada >1.35s pelo DTW sobre silêncio/respiração.
    const firstTokFold = foldTokens(spanWords[0]!.word)[0] ?? ''
    const firstWordDur = spanWords[0]!.end - spanWords[0]!.start
    if (
      firstTokFold.length <= 3 &&
      ((firstWordDur > 0.65 && start - prevEndSec >= 0.75) || firstWordDur > 1.35)
    ) {
      start = roundTime(Math.max(start, spanWords[0]!.end - 0.42), 3)
    }

    // Garante monotonicidade estrita sem sobreposição indevida de legendas
    if (finalCaptions.length > 0 && start < prevEndSec) {
      const prevCap = finalCaptions[finalCaptions.length - 1]!
      const prevAligned = [...alignedLines].reverse().find((l) => l.end != null)
      if (prevEndSec - start <= 0.35) {
        const mid = roundTime((prevEndSec + start) / 2, 3)
        if (mid > prevCap.start + 0.1 && end > mid + 0.1) {
          prevCap.end = mid
          if (prevAligned) prevAligned.end = mid
          start = mid
        } else {
          start = roundTime(prevEndSec, 3)
        }
      } else {
        start = roundTime(prevEndSec, 3)
      }
    }
    if (end <= start + 0.08) {
      end = roundTime(start + Math.max(0.25, spanWords[spanWords.length - 1]!.end - spanWords[0]!.start), 3)
    }

    start = roundTime(start, 3)
    end = roundTime(end, 3)
    prevEndSec = end

    const recognizedText = spanWords.map((w) => w.word).join(' ').trim()
    const spanPrecision = Math.min(1, matchedSimSum / Math.max(1, spanWords.length))
    const avgWordProb =
      clustered.reduce((acc, m) => acc + m.word.probability, 0) / Math.max(1, clustered.length)
    const f1 =
      recall + spanPrecision > 0 ? (2 * recall * spanPrecision) / (recall + spanPrecision) : recall
    const confidence = roundTime(Math.min(1, Math.max(0, f1 * 0.82 + avgWordProb * 0.18)), 3)
    const low = confidence < threshold
    if (low) lowConfidenceCount += 1
    confSum += confidence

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
        ? `Confiança acústica baixa (${Math.round(confidence * 100)}%); elegível para revisão/retranscrição direcionada.`
        : undefined,
      words: spanWords,
      ...(line.deliveryTags?.length ? { deliveryTags: line.deliveryTags } : {}),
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
    alignmentMode: 'word_level',
  }
}

/**
 * Analisa a letra completa do Suno preservando marcadores estruturais ([Verse], [Chorus], [Bridge], [Solo]),
 * removendo tags de direção inline (ex.: `[Spoken] Família, levanta!`) e ignorando linhas exclusivamente
 * cênicas entre parênteses (ex.: `(Spoken - Announcer Voice, Echoing)`, `(Guitar Solo)`).
 */
export function parseSunoLyrics(rawLyrics: string): ParsedSunoLyricLine[] {
  const lines = String(rawLyrics ?? '').replace(/\r\n/g, '\n').split('\n')
  const out: ParsedSunoLyricLine[] = []
  let currentSection = 'Verse'
  let lineCounter = 0

  for (const raw of lines) {
    const trimmed = raw.trim()
    if (!trimmed) continue

    const bracketTags: string[] = []
    INLINE_BRACKET_TAG_REGEX.lastIndex = 0
    let m: RegExpExecArray | null
    while ((m = INLINE_BRACKET_TAG_REGEX.exec(trimmed)) !== null) {
      const tag = (m[1] ?? '').trim()
      if (tag) bracketTags.push(tag)
    }

    let cleaned = trimmed.replace(INLINE_BRACKET_TAG_REGEX, ' ').replace(/\s+/g, ' ').trim()
    if (bracketTags.length > 0) {
      cleaned = cleaned.replace(/^[:\-–—]+\s*/, '').trim()
    }

    // Linha composta apenas por marcadores `[...]` (um ou vários na mesma linha)
    if (bracketTags.length > 0 && !/[\p{L}\p{N}]/u.test(cleaned)) {
      currentSection = bracketTags.join(' · ')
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

    // Linha exclusivamente entre parênteses com indicação cênica/instrumental (não vocal cantado)
    const standaloneParen = STANDALONE_PAREN_REGEX.exec(cleaned)
    if (standaloneParen && isParentheticalStageDirection(standaloneParen[1] ?? '')) {
      const parenTag = (standaloneParen[1] ?? '').trim()
      currentSection = bracketTags.length > 0 ? `${bracketTags.join(' · ')} · ${parenTag}` : parenTag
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

    const deliveryTags = [...bracketTags]
    const leadParen = LEADING_PAREN_REGEX.exec(cleaned)
    if (leadParen && isParentheticalStageDirection(leadParen[1] ?? '')) {
      const rest = cleaned.slice(leadParen[0].length).trim()
      if (rest) {
        deliveryTags.push((leadParen[1] ?? '').trim())
        cleaned = rest
      }
    }
    const trailParen = TRAILING_PAREN_REGEX.exec(cleaned)
    if (trailParen && isParentheticalStageDirection(trailParen[1] ?? '')) {
      const rest = cleaned.slice(0, trailParen.index).trim()
      if (rest) {
        deliveryTags.push((trailParen[1] ?? '').trim())
        cleaned = rest
      }
    }

    cleaned = cleaned.replace(/\s+/g, ' ').trim()
    if (!cleaned || !/[\p{L}\p{N}]/u.test(cleaned)) continue

    lineCounter += 1
    out.push({
      lineNumber: lineCounter,
      sectionTag: currentSection,
      text: cleaned,
      isInstrumentalMarker: false,
      ...(deliveryTags.length > 0 ? { deliveryTags } : {}),
    })
  }
  return out
}

/**
 * Alinhamento forçado monotônico (Programação Dinâmica) entre as linhas oficiais da letra
 * e os timestamps por palavra (ou cues acústicos) reconhecidos pelo faster-whisper.
 * - Quando `recognizedWords` está presente, alinha palavra-a-palavra permitindo dividir cues multi-verso
 *   com precisão exata e preservando repetições de refrão.
 * - Preserva 100% da grafia oficial da letra fornecida pelo usuário nas legendas finais.
 * - Nunca inventa timestamps quando uma linha não possui correspondência acústica; marca `needsHumanReview: true`.
 */
export function alignLyricsToAudioCues(input: {
  officialLyrics: string
  recognizedCues: MusicCaption[]
  recognizedWords?: RecognizedAudioWord[] | null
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
      alignmentMode: 'cue_level',
    }
  }

  // Modo preferencial: alinhamento palavra-a-palavra usando timestamps reais medidos pelo faster-whisper!
  if (input.recognizedWords && input.recognizedWords.length > 0) {
    return alignVocalLinesToWords({
      vocalLines,
      words: input.recognizedWords,
      threshold,
    })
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
      ...(line.deliveryTags?.length ? { deliveryTags: line.deliveryTags } : {}),
    }))
    return {
      lines: emptyLines,
      captions: [],
      averageConfidence: 0,
      lowConfidenceCount: emptyLines.length,
      unmatchedLineCount: emptyLines.length,
      alignmentMode: 'cue_level',
    }
  }

  // Fallback cue-level: também suporta dividir um único cue multi-verso (ex.: 2 versos juntos no mesmo cue)
  // quando não há timestamps individuais por palavra.
  const n = vocalLines.length
  const m = cues.length
  const lineTokens = vocalLines.map((l) => foldTokens(l.text))
  const cueTokens = cues.map((c) => foldTokens(c.text))

  type StepChoice =
    | { kind: 'skip_line' }
    | { kind: 'skip_cue' }
    | { kind: 'match_1'; score: number }
    | { kind: 'match_2_cues'; score: number }
    | { kind: 'match_2_lines_1_cue'; score: number }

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
      if (sim1 >= 0.22 && cand1 > best) {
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
            bestChoice = { kind: 'match_2_cues', score: sim2 }
          }
        }
      }

      // 2 versos oficiais consecutivos dentro de 1 único cue longo (ex.: "Mostraste as mãos aos teus e as marcas ainda estavam lá")
      if (i >= 2 && cueTokens[j - 1]!.length >= 5) {
        const twoLinesTokens = [...lineTokens[i - 2]!, ...lineTokens[i - 1]!]
        const simSplit = tokenOverlapScore(twoLinesTokens, cueTokens[j - 1]!)
        const candSplit = dp[i - 2]![j - 1]! + simSplit * 1.95
        // Cada verso precisa ter evidência própria no cue: um verso omitido no áudio nunca "pega carona"
        // no verso vizinho só porque o texto combinado ainda se parece com o cue.
        const eachLineHeard =
          tokenRecallScore(lineTokens[i - 2]!, cueTokens[j - 1]!) >= 0.5 &&
          tokenRecallScore(lineTokens[i - 1]!, cueTokens[j - 1]!) >= 0.5
        if (simSplit >= 0.52 && eachLineHeard && candSplit > best) {
          best = candSplit
          bestChoice = { kind: 'match_2_lines_1_cue', score: simSplit }
        }
      }

      dp[i]![j] = best
      trace[i]![j] = bestChoice
    }
  }

  const matchedByLine = new Map<
    number,
    { start: number; end: number; recognizedText: string; score: number }
  >()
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
      const c = cues[cj - 1]!
      matchedByLine.set(ci - 1, {
        start: c.start,
        end: c.end,
        recognizedText: c.text.trim(),
        score: step.score,
      })
      ci -= 1
      cj -= 1
    } else if (step.kind === 'match_2_cues') {
      const c1 = cues[cj - 2]!
      const c2 = cues[cj - 1]!
      matchedByLine.set(ci - 1, {
        start: c1.start,
        end: c2.end,
        recognizedText: `${c1.text.trim()} ${c2.text.trim()}`,
        score: step.score,
      })
      ci -= 1
      cj -= 2
    } else if (step.kind === 'match_2_lines_1_cue') {
      const c = cues[cj - 1]!
      const lenA = Math.max(1, lineTokens[ci - 2]!.join('').length)
      const lenB = Math.max(1, lineTokens[ci - 1]!.join('').length)
      const ratioA = lenA / (lenA + lenB)
      const mid = roundTime(c.start + (c.end - c.start) * ratioA, 3)
      matchedByLine.set(ci - 2, {
        start: c.start,
        end: Math.max(c.start + 0.1, mid),
        recognizedText: c.text.trim(),
        score: step.score,
      })
      matchedByLine.set(ci - 1, {
        start: Math.max(c.start + 0.1, mid),
        end: c.end,
        recognizedText: c.text.trim(),
        score: step.score,
      })
      ci -= 2
      cj -= 1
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
    if (!match) {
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
        ...(line.deliveryTags?.length ? { deliveryTags: line.deliveryTags } : {}),
      })
      continue
    }

    const confidence = roundTime(Math.min(1, Math.max(0, match.score)), 3)
    const low = confidence < threshold
    if (low) lowConfidenceCount += 1
    confSum += confidence

    const start = roundTime(match.start, 3)
    const end = roundTime(match.end, 3)

    alignedLines.push({
      lineNumber: line.lineNumber,
      sectionTag: line.sectionTag,
      officialText: line.text,
      matchedRecognizedText: match.recognizedText,
      start,
      end,
      confidence,
      needsHumanReview: low,
      reviewReason: low
        ? `Similaridade fonética/textual baixa (${Math.round(confidence * 100)}%); confira início e fim no áudio.`
        : undefined,
      ...(line.deliveryTags?.length ? { deliveryTags: line.deliveryTags } : {}),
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
    alignmentMode: 'cue_level',
  }
}
