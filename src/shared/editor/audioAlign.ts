/** Alinhamento de trecho de áudio dentro da música completa (mesmo conteúdo). */

export type AudioAlignResult =
  | { ok: true; offset: number; score: number }
  | { ok: false; reason: string }

const MIN_NEEDLE_SECONDS = 0.35
const MIN_SCORE = 0.72
const MIN_MARGIN = 0.08
const MIN_PCM_SCORE = 0.72

/** Envelope de energia (RMS por janela) normalizado 0..1. */
export function buildEnergyEnvelope(
  samples: Int16Array,
  sampleRate: number,
  peaksPerSecond = 25,
): Float64Array {
  const window = Math.max(1, Math.round(sampleRate / peaksPerSecond))
  const count = Math.max(1, Math.ceil(samples.length / window))
  const envelope = new Float64Array(count)
  let max = 0
  for (let i = 0; i < count; i += 1) {
    const start = i * window
    const end = Math.min(samples.length, start + window)
    let sum = 0
    for (let index = start; index < end; index += 1) {
      const value = samples[index] / 32768
      sum += value * value
    }
    const rms = Math.sqrt(sum / Math.max(1, end - start))
    envelope[i] = rms
    if (rms > max) max = rms
  }
  if (max > 0) {
    for (let i = 0; i < count; i += 1) envelope[i] /= max
  }
  return envelope
}

/** Correlação normalizada; devolve melhor e 2º melhor para medir unicidade. */
export function bestEnvelopeMatch(
  haystack: Float64Array,
  needle: Float64Array,
): { index: number; score: number; secondScore: number } | null {
  if (needle.length < 2 || haystack.length < needle.length) return null

  let needleEnergy = 0
  let needleMean = 0
  for (let i = 0; i < needle.length; i += 1) needleMean += needle[i]
  needleMean /= needle.length
  for (let i = 0; i < needle.length; i += 1) {
    const d = needle[i] - needleMean
    needleEnergy += d * d
  }
  if (needleEnergy < 1e-10) return null

  let bestIndex = 0
  let bestScore = -1
  let secondScore = -1
  const limit = haystack.length - needle.length
  for (let start = 0; start <= limit; start += 1) {
    let mean = 0
    for (let i = 0; i < needle.length; i += 1) mean += haystack[start + i]
    mean /= needle.length
    let energy = 0
    let dot = 0
    for (let i = 0; i < needle.length; i += 1) {
      const h = haystack[start + i] - mean
      const n = needle[i] - needleMean
      energy += h * h
      dot += h * n
    }
    if (energy < 1e-10) continue
    const score = dot / Math.sqrt(energy * needleEnergy)
    if (score > bestScore) {
      secondScore = bestScore
      bestScore = score
      bestIndex = start
    } else if (score > secondScore) {
      secondScore = score
    }
  }
  if (bestScore < 0) return null
  return { index: bestIndex, score: bestScore, secondScore: Math.max(0, secondScore) }
}

/** Refina o offset em amostras PCM e devolve também o score PCM. */
export function refinePcmOffset(
  haystack: Int16Array,
  needle: Int16Array,
  sampleRate: number,
  approxSeconds: number,
  windowSeconds = 2,
): { offset: number; score: number } {
  const approx = Math.round(approxSeconds * sampleRate)
  const window = Math.round(windowSeconds * sampleRate)
  const needleLen = Math.min(needle.length, Math.round(2.5 * sampleRate))
  if (needleLen < Math.round(MIN_NEEDLE_SECONDS * sampleRate)) {
    return { offset: Math.max(0, approxSeconds), score: 0 }
  }

  const searchStart = Math.max(0, approx - window)
  const searchEnd = Math.min(haystack.length - needleLen, approx + window)
  if (searchEnd <= searchStart) return { offset: Math.max(0, approxSeconds), score: 0 }

  let bestAt = approx
  let bestScore = -Infinity
  const coarseStep = Math.max(1, Math.round(sampleRate / 100))
  for (let start = searchStart; start <= searchEnd; start += coarseStep) {
    const score = pcmDot(haystack, needle, start, needleLen)
    if (score > bestScore) {
      bestScore = score
      bestAt = start
    }
  }
  const fineStart = Math.max(searchStart, bestAt - coarseStep)
  const fineEnd = Math.min(searchEnd, bestAt + coarseStep)
  for (let start = fineStart; start <= fineEnd; start += 1) {
    const score = pcmDot(haystack, needle, start, needleLen)
    if (score > bestScore) {
      bestScore = score
      bestAt = start
    }
  }
  return {
    offset: bestAt / sampleRate,
    score: Number.isFinite(bestScore) ? bestScore : 0,
  }
}

/**
 * Redistribui starts/durações dos trechos numerados para caber exatamente na música,
 * removendo o padding acumulado (ms/s a mais em cada N.mp3).
 */
export function scaleNumberedSegmentsToMusic(input: {
  segments: Array<{ scene: number; path: string; duration: number }>
  musicDuration: number
}): Array<{ scene: number; path: string; start: number; duration: number }> {
  const segments = input.segments.filter((item) => item.duration > 0)
  if (segments.length === 0 || !(input.musicDuration > 0)) return []

  const total = segments.reduce((sum, item) => sum + item.duration, 0)
  if (!(total > 0)) return []

  // Só encolhe quando a soma dos trechos passa da música (padding).
  const scale = total > input.musicDuration + 1e-3 ? input.musicDuration / total : 1
  const result: Array<{ scene: number; path: string; start: number; duration: number }> = []
  let cursor = 0
  for (let index = 0; index < segments.length; index += 1) {
    const item = segments[index]
    const isLast = index === segments.length - 1
    const duration = isLast && total >= input.musicDuration
      ? Math.max(0.1, input.musicDuration - cursor)
      : Math.max(0.1, item.duration * scale)
    result.push({
      scene: item.scene,
      path: item.path,
      start: cursor,
      duration,
    })
    cursor += duration
  }
  return result
}

export type RefineOffsetResult =
  | { ok: true; offset: number; envelopeScore: number; pcmScore: number | null }
  | { ok: false; reason: string }

const REFINE_ENV_PER_SECOND = 100
const REFINE_NEEDLE_SECONDS = 12
const REFINE_MIN_ENVELOPE_SCORE = 0.85
const REFINE_MIN_PCM_SCORE = 0.7

/**
 * Acha o ponto REAL do áudio do trecho (`needle`) dentro da música (`haystack`), procurando só
 * perto de `approxSeconds` (corte/soma de mp3). Usa envelope de energia a 10 ms e depois
 * refina amostra a amostra — é o ponto onde o áudio do vídeo de lipsync realmente toca.
 */
export function refineOffsetNearApprox(input: {
  haystack: Int16Array
  needle: Int16Array
  sampleRate: number
  approxSeconds: number
  windowSeconds: number
}): RefineOffsetResult {
  const { haystack, needle, sampleRate } = input
  const perSecond = REFINE_ENV_PER_SECOND
  const minSamples = Math.round(MIN_NEEDLE_SECONDS * sampleRate)
  if (needle.length < minSamples) return { ok: false, reason: 'Áudio do trecho curto demais.' }
  if (haystack.length < needle.length) return { ok: false, reason: 'Música menor que o trecho.' }

  const needleEnvFull = buildEnergyEnvelope(needle, sampleRate, perSecond)
  const wantLen = Math.min(needleEnvFull.length, REFINE_NEEDLE_SECONDS * perSecond)

  // Janela do trecho com mais dinâmica (evita casar em silêncio/nota longa).
  let bestK = 0
  if (needleEnvFull.length > wantLen) {
    let bestVar = -1
    const step = 2 * perSecond
    const maxK = Math.min(needleEnvFull.length - wantLen, 30 * perSecond)
    for (let k = 0; k <= maxK; k += step) {
      let mean = 0
      for (let i = 0; i < wantLen; i += 1) mean += needleEnvFull[k + i]
      mean /= wantLen
      let variance = 0
      for (let i = 0; i < wantLen; i += 1) {
        const d = needleEnvFull[k + i] - mean
        variance += d * d
      }
      if (variance > bestVar) {
        bestVar = variance
        bestK = k
      }
    }
  }
  const needleEnv = needleEnvFull.subarray(bestK, bestK + wantLen)
  const kSeconds = bestK / perSecond

  const haystackEnv = buildEnergyEnvelope(haystack, sampleRate, perSecond)
  const centerIndex = Math.round((input.approxSeconds + kSeconds) * perSecond)
  const radius = Math.max(1, Math.round(input.windowSeconds * perSecond))
  const lo = Math.max(0, centerIndex - radius)
  const hi = Math.min(haystackEnv.length, centerIndex + radius + needleEnv.length)
  const match = bestEnvelopeMatch(haystackEnv.subarray(lo, hi), needleEnv)
  if (!match) return { ok: false, reason: 'Não achei o trecho perto do corte.' }
  if (match.score < REFINE_MIN_ENVELOPE_SCORE) {
    return {
      ok: false,
      reason: `Confiança baixa ao alinhar pelo áudio (${Math.round(match.score * 100)}%).`,
    }
  }

  const coarse = (lo + match.index) / perSecond // início da janela do needle (s)
  let offset = coarse - kSeconds

  // Refino fino em amostras: ±20 ms em volta do ponto do envelope.
  const len = Math.min(needle.length - Math.round(kSeconds * sampleRate), Math.round(2.5 * sampleRate))
  const nStart = Math.round(kSeconds * sampleRate)
  let pcmScore: number | null = null
  if (len >= minSamples) {
    const center = Math.round(coarse * sampleRate)
    const span = Math.round(0.02 * sampleRate)
    let bestAt = center
    let best = -Infinity
    for (let start = Math.max(0, center - span); start <= center + span; start += 1) {
      if (start + len > haystack.length) break
      const score = pcmDot(haystack, needle.subarray(nStart), start, len)
      if (score > best) {
        best = score
        bestAt = start
      }
    }
    if (Number.isFinite(best)) {
      pcmScore = best
      if (best >= REFINE_MIN_PCM_SCORE) offset = bestAt / sampleRate - kSeconds
    }
  }
  // Um envelope parecido (batidas/refrões repetidos) não prova que é o mesmo áudio.
  // Se o PCM não confirmar, preserve o corte cadastrado em vez de deslocá-lo.
  if (pcmScore == null || pcmScore < REFINE_MIN_PCM_SCORE) {
    return { ok: false, reason: 'O áudio não confirmou o ponto do corte com precisão.' }
  }
  return { ok: true, offset: Math.max(0, offset), envelopeScore: match.score, pcmScore }
}

/** Diferença máxima (s) entre a duração do corte e a do N.mp3 para considerar que são o mesmo trecho. */
export const CUT_VS_AUDIO_TOLERANCE_SECONDS = 1

/**
 * O corte da faixa (start/end exatos na música) é a fonte da verdade do ponto do lipsync:
 * foi dele que o N.mp3 saiu. Já somar as durações dos N.mp3 acumula erro (padding do
 * encoder, silêncios/trechos fora dos cortes, só parte dos trechos exportada).
 * Só confiamos no corte se a duração bater com a do áudio do trecho (evita faixa errada).
 */
export function cutMatchesSegmentAudio(input: {
  cutStart: number
  cutEnd: number
  audioDuration: number | null | undefined
  tolerance?: number
}): boolean {
  if (!Number.isFinite(input.cutStart) || !Number.isFinite(input.cutEnd)) return false
  const cutDuration = input.cutEnd - input.cutStart
  if (!(cutDuration > 0)) return false
  // Sem áudio do trecho para comparar, o corte é a única referência exata.
  if (input.audioDuration == null || !(input.audioDuration > 0)) return true
  return Math.abs(cutDuration - input.audioDuration) <= (input.tolerance ?? CUT_VS_AUDIO_TOLERANCE_SECONDS)
}

function pcmDot(haystack: Int16Array, needle: Int16Array, start: number, length: number): number {
  let dot = 0
  let hEnergy = 0
  let nEnergy = 0
  for (let i = 0; i < length; i += 1) {
    const h = haystack[start + i]
    const n = needle[i]
    dot += h * n
    hEnergy += h * h
    nEnergy += n * n
  }
  if (hEnergy < 1 || nEnergy < 1) return -Infinity
  return dot / Math.sqrt(hEnergy * nEnergy)
}

/** Localiza o trecho `needle` dentro da música `haystack` (PCM mono s16le). */
export function alignAudioSegment(input: {
  haystack: Int16Array
  needle: Int16Array
  sampleRate: number
  peaksPerSecond?: number
  minScore?: number
  minMargin?: number
  minPcmScore?: number
}): AudioAlignResult {
  const sampleRate = input.sampleRate
  const minScore = input.minScore ?? MIN_SCORE
  const minMargin = input.minMargin ?? MIN_MARGIN
  const minPcmScore = input.minPcmScore ?? MIN_PCM_SCORE
  const peaksPerSecond = input.peaksPerSecond ?? 25
  const minSamples = Math.round(MIN_NEEDLE_SECONDS * sampleRate)

  if (input.haystack.length < minSamples) {
    return { ok: false, reason: 'A música na timeline é curta demais para alinhar.' }
  }
  if (input.needle.length < minSamples) {
    return { ok: false, reason: 'O trecho de áudio é curto demais para alinhar.' }
  }
  if (input.needle.length >= input.haystack.length) {
    // Uma mídia mais longa não é necessariamente a música inteira.
    const score = pcmDot(input.haystack, input.needle, 0, input.haystack.length)
    return score >= minPcmScore
      ? { ok: true, offset: 0, score }
      : { ok: false, reason: 'O áudio não corresponde à música inteira.' }
  }

  const haystackEnv = buildEnergyEnvelope(input.haystack, sampleRate, peaksPerSecond)
  const needleCap = Math.min(input.needle.length, Math.round(12 * sampleRate))
  const needleEnv = buildEnergyEnvelope(input.needle.subarray(0, needleCap), sampleRate, peaksPerSecond)
  const match = bestEnvelopeMatch(haystackEnv, needleEnv)
  if (!match) {
    return { ok: false, reason: 'Não encontrei este trecho de áudio dentro da música.' }
  }

  const margin = match.score - match.secondScore
  if (match.score < minScore || margin < minMargin) {
    return {
      ok: false,
      reason: `Áudio do trecho é ambíguo na música (confiança ${Math.round(match.score * 100)}%).`,
    }
  }

  const approxSeconds = match.index / peaksPerSecond
  const refined = refinePcmOffset(input.haystack, input.needle, sampleRate, approxSeconds)
  if (refined.score < minPcmScore) {
    return {
      ok: false,
      reason: `Áudio do trecho não confirma o ponto na música (${Math.round(refined.score * 100)}%).`,
    }
  }
  return {
    ok: true,
    offset: Math.max(0, refined.offset),
    score: Math.min(1, (match.score + refined.score) / 2),
  }
}

/** Busca global com candidatos temporalmente distintos. Picos de envelope vizinhos
 * não são ambiguidade por si só: cada candidato precisa confirmar o PCM do trecho.
 * Refrões realmente idênticos em posições diferentes continuam sendo ambíguos. */
export function alignAudioSegmentByVerifiedPeaks(input: {
  haystack: Int16Array; needle: Int16Array; sampleRate: number
}): AudioAlignResult {
  const { haystack, needle, sampleRate } = input
  if (needle.length >= haystack.length) return alignAudioSegment(input)
  if (needle.length < Math.round(MIN_NEEDLE_SECONDS * sampleRate)) return { ok: false, reason: 'Áudio do trecho curto demais.' }
  const perSecond = 25
  const h = buildEnergyEnvelope(haystack, sampleRate, perSecond)
  const n = buildEnergyEnvelope(needle.subarray(0, Math.min(needle.length, 12 * sampleRate)), sampleRate, perSecond)
  const nEnergy = n.reduce((sum, v) => sum + v * v, 0)
  if (!(nEnergy > 0)) return { ok: false, reason: 'Trecho sem energia para comparar.' }
  const energy = new Float64Array(h.length + 1)
  for (let i = 0; i < h.length; i++) energy[i + 1] = energy[i] + h[i] * h[i]
  const candidates: Array<{ seconds: number; score: number }> = []
  const maxStart = Math.min(h.length - n.length, Math.ceil((haystack.length - needle.length) / sampleRate * perSecond))
  for (let i = 0; i <= maxStart; i++) {
    const he = energy[i + n.length] - energy[i]
    if (!(he > 0)) continue
    let dot = 0
    for (let j = 0; j < n.length; j++) dot += h[i + j] * n[j]
    const score = dot / Math.sqrt(he * nEnergy)
    if (score >= MIN_SCORE) candidates.push({ seconds: i / perSecond, score })
  }
  candidates.sort((x,y) => y.score - x.score)
  const distinct: typeof candidates = []
  for (const candidate of candidates) {
    if (distinct.some(item => Math.abs(item.seconds - candidate.seconds) <= 0.5)) continue
    distinct.push(candidate)
    if (distinct.length === 12) break
  }
  const verified: Array<{ offset: number; score: number }> = []
  for (const candidate of distinct) {
    const match = refineOffsetNearApprox({ ...input, approxSeconds: candidate.seconds, windowSeconds: 0.35 })
    if (!match.ok || match.pcmScore == null) continue
    if (!verified.some(item => Math.abs(item.offset - match.offset) <= 0.05)) {
      verified.push({ offset: match.offset, score: match.pcmScore })
    }
  }
  verified.sort((x,y) => y.score - x.score)
  if (!verified.length) return { ok: false, reason: 'O áudio não confirmou um ponto na música.' }
  if (verified.length > 1 && verified[0].score - verified[1].score < 0.08) return { ok: false, reason: 'Áudio do trecho é ambíguo na música.' }
  return { ok: true, ...verified[0] }
}
