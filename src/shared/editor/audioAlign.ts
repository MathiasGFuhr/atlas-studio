/** Alinhamento de trecho de áudio dentro da música completa (mesmo conteúdo). */

export type AudioAlignResult =
  | { ok: true; offset: number; score: number; sourceTrimStart?: number; method?: 'pcm' | 'spectral' }
  | { ok: false; reason: string }

const MIN_NEEDLE_SECONDS = 0.35
const MIN_SCORE = 0.72
const MIN_MARGIN = 0.08
const MIN_PCM_SCORE = 0.72
const SPECTRAL_BANDS = 16
const SPECTRAL_COARSE_FPS = 25
const SPECTRAL_FINE_FPS = 100
const SPECTRAL_WINDOW_SECONDS = 12

export interface SpectralMatrix {
  bands: Float64Array[]
  frames: number
  framesPerSecond: number
  sampleRate: number
  fftSize: number
}

function nextPowerOf2(n: number): number {
  let p = 1
  while (p < n) p <<= 1
  return p
}

/** FFT radix-2 in-place (Cooley-Tukey). `re.length` precisa ser potência de 2. */
function fftInPlace(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length
  for (let i = 1, j = 0; i < n; i += 1) {
    let bit = n >> 1
    while (j & bit) {
      j ^= bit
      bit >>= 1
    }
    j ^= bit
    if (i < j) {
      const tr = re[i]
      re[i] = re[j]
      re[j] = tr
      const ti = im[i]
      im[i] = im[j]
      im[j] = ti
    }
  }
  const sign = inverse ? 1 : -1
  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1
    const angle = (sign * 2 * Math.PI) / len
    const wStepRe = Math.cos(angle)
    const wStepIm = Math.sin(angle)
    for (let i = 0; i < n; i += len) {
      let wRe = 1
      let wIm = 0
      for (let j = 0; j < half; j += 1) {
        const uRe = re[i + j]
        const uIm = im[i + j]
        const vRe = re[i + j + half] * wRe - im[i + j + half] * wIm
        const vIm = re[i + j + half] * wIm + im[i + j + half] * wRe
        re[i + j] = uRe + vRe
        im[i + j] = uIm + vIm
        re[i + j + half] = uRe - vRe
        im[i + j + half] = uIm - vIm
        const nextWRe = wRe * wStepRe - wIm * wStepIm
        wIm = wRe * wStepIm + wIm * wStepRe
        wRe = nextWRe
      }
    }
  }
  if (inverse) {
    for (let i = 0; i < n; i += 1) {
      re[i] /= n
      im[i] /= n
    }
  }
}

function buildLogBandRanges(fftSize: number, sampleRate: number, numBands: number): Array<[number, number]> {
  const half = fftSize >> 1
  const minFreq = Math.min(80, sampleRate * 0.04)
  const maxFreq = Math.min(3800, sampleRate * 0.475)
  const ranges: Array<[number, number]> = []
  for (let b = 0; b < numBands; b += 1) {
    const f0 = minFreq * Math.pow(maxFreq / minFreq, b / numBands)
    const f1 = minFreq * Math.pow(maxFreq / minFreq, (b + 1) / numBands)
    const lo = Math.max(1, Math.min(half - 1, Math.floor((f0 * fftSize) / sampleRate)))
    const hi = Math.max(lo + 1, Math.min(half, Math.ceil((f1 * fftSize) / sampleRate)))
    ranges.push([lo, hi])
  }
  return ranges
}

/**
 * Extrai matriz tempo × bandas em dB relativo ao pico de cada frame (`-40..0 dB` → `0..4.605`).
 * - Invariante a fase, AAC/MP3, inversão de polaridade e re-síntese neural (Dreamina/Seedance/LTX);
 * - Normalizar pelo pico do frame remove envelope puro de volume/AGC e sidelobes, evitando falsos
 *   positivos entre tons de frequências distintas ou ruído com batida parecida;
 * - Combinado com média zero por banda na correlação, também anula EQ estática.
 */
export function buildSpectralMatrix(
  samples: Int16Array,
  sampleRate: number,
  framesPerSecond = SPECTRAL_COARSE_FPS,
  numBands = SPECTRAL_BANDS,
  fftSizeOverride?: number,
): SpectralMatrix {
  const fftSize = fftSizeOverride ?? (sampleRate >= 7000 ? 512 : 256)
  const hop = Math.max(1, Math.round(sampleRate / framesPerSecond))
  const frames = samples.length >= fftSize ? Math.floor((samples.length - fftSize) / hop) + 1 : 0
  const bands = Array.from({ length: numBands }, () => new Float64Array(frames))
  if (frames === 0) {
    return { bands, frames: 0, framesPerSecond, sampleRate, fftSize }
  }
  const hann = new Float64Array(fftSize)
  for (let i = 0; i < fftSize; i += 1) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)))
  }
  const ranges = buildLogBandRanges(fftSize, sampleRate, numBands)
  const re = new Float64Array(fftSize)
  const im = new Float64Array(fftSize)
  const rawMag = new Float64Array(numBands)
  const FLOOR_DB_SHIFT = Math.log(100) // 4.60517 (-40 dB .. 0 dB → 0 .. 4.605)
  for (let t = 0; t < frames; t += 1) {
    const base = t * hop
    for (let i = 0; i < fftSize; i += 1) {
      re[i] = (samples[base + i] / 32768) * hann[i]
      im[i] = 0
    }
    fftInPlace(re, im, false)
    let framePeak = 0
    for (let b = 0; b < numBands; b += 1) {
      const [lo, hi] = ranges[b]!
      let sumSq = 0
      for (let k = lo; k < hi; k += 1) {
        sumSq += re[k] * re[k] + im[k] * im[k]
      }
      const mag = Math.sqrt(sumSq / Math.max(1, hi - lo))
      rawMag[b] = mag
      if (mag > framePeak) framePeak = mag
    }
    if (framePeak < 1e-4) continue
    for (let b = 0; b < numBands; b += 1) {
      const rel = rawMag[b] / framePeak
      bands[b]![t] = Math.log(Math.max(rel, 0.01)) + FLOOR_DB_SHIFT
    }
  }
  return { bands, frames, framesPerSecond, sampleRate, fftSize }
}

/**
 * Correlação 2D de Pearson (média zero por banda → invariante a EQ estática e ganho)
 * entre `haystack` e `needle` via FFT em O(B · H log H).
 */
function spectralCrossCorrelate(
  haystack: SpectralMatrix,
  needle: SpectralMatrix,
): Float64Array | null {
  const H = haystack.frames
  const L = needle.frames
  const B = Math.min(haystack.bands.length, needle.bands.length)
  if (L < 4 || H < L || B === 0) return null
  const validLen = H - L + 1
  const fftLen = nextPowerOf2(H + L - 1)
  const totalNum = new Float64Array(validLen)
  const totalVarH = new Float64Array(validLen)
  let totalVarN = 0

  const hRe = new Float64Array(fftLen)
  const hIm = new Float64Array(fftLen)
  const nRe = new Float64Array(fftLen)
  const nIm = new Float64Array(fftLen)
  const prefSum = new Float64Array(H + 1)
  const prefSq = new Float64Array(H + 1)

  for (let b = 0; b < B; b += 1) {
    const hBand = haystack.bands[b]!
    const nBand = needle.bands[b]!

    let muN = 0
    for (let j = 0; j < L; j += 1) muN += nBand[j]
    muN /= L

    nRe.fill(0)
    nIm.fill(0)
    let bandVarN = 0
    for (let j = 0; j < L; j += 1) {
      const centered = nBand[j] - muN
      nRe[j] = centered
      bandVarN += centered * centered
    }
    totalVarN += bandVarN

    prefSum[0] = 0
    prefSq[0] = 0
    for (let i = 0; i < H; i += 1) {
      const v = hBand[i]
      prefSum[i + 1] = prefSum[i] + v
      prefSq[i + 1] = prefSq[i] + v * v
    }
    for (let p = 0; p < validLen; p += 1) {
      const sum = prefSum[p + L] - prefSum[p]
      const sq = prefSq[p + L] - prefSq[p]
      totalVarH[p] += Math.max(0, sq - (sum * sum) / L)
    }

    if (bandVarN <= 1e-12) continue

    hRe.fill(0)
    hIm.fill(0)
    hRe.set(hBand)

    fftInPlace(hRe, hIm, false)
    fftInPlace(nRe, nIm, false)
    for (let k = 0; k < fftLen; k += 1) {
      // H * conj(N) → IFFT[p] = sum_{j=0}^{L-1} h[p + j] * n[j]
      const r = hRe[k] * nRe[k] + hIm[k] * nIm[k]
      const imVal = hIm[k] * nRe[k] - hRe[k] * nIm[k]
      hRe[k] = r
      hIm[k] = imVal
    }
    fftInPlace(hRe, hIm, true)
    for (let p = 0; p < validLen; p += 1) {
      totalNum[p] += hRe[p]
    }
  }

  if (totalVarN <= 1e-9) return null
  const scores = new Float64Array(validLen)
  for (let p = 0; p < validLen; p += 1) {
    const denom = Math.sqrt(totalVarH[p] * totalVarN)
    scores[p] = denom > 1e-9 ? totalNum[p] / denom : 0
  }
  return scores
}

/** Correlação 2D direta de Pearson em uma janela local pequena (usada no refino fino a 10 ms). */
function spectralScoreDirect(
  haystack: SpectralMatrix,
  needle: SpectralMatrix,
  startFrame: number,
): number {
  const L = needle.frames
  const B = Math.min(haystack.bands.length, needle.bands.length)
  if (L < 4 || startFrame < 0 || startFrame + L > haystack.frames || B === 0) return -1
  let num = 0
  let varH = 0
  let varN = 0
  for (let b = 0; b < B; b += 1) {
    const hBand = haystack.bands[b]!
    const nBand = needle.bands[b]!
    let muH = 0
    let muN = 0
    for (let j = 0; j < L; j += 1) {
      muH += hBand[startFrame + j]
      muN += nBand[j]
    }
    muH /= L
    muN /= L
    for (let j = 0; j < L; j += 1) {
      const dh = hBand[startFrame + j] - muH
      const dn = nBand[j] - muN
      num += dh * dn
      varH += dh * dh
      varN += dn * dn
    }
  }
  const denom = Math.sqrt(varH * varN)
  return denom > 1e-9 ? num / denom : 0
}

/** Seleciona janelas ativas (sem silêncio inicial/final) dentro do trecho para busca robusta. */
function selectActiveNeedleWindows(
  needle: Int16Array,
  sampleRate: number,
): Array<{ startSample: number; lengthSamples: number }> {
  const env = buildEnergyEnvelope(needle, sampleRate, 20)
  // Descobre faixa realmente audível (> 8% do pico do trecho)
  let firstActive = 0
  let lastActive = env.length - 1
  while (firstActive < env.length - 1 && env[firstActive] < 0.08) firstActive += 1
  while (lastActive > firstActive && env[lastActive] < 0.08) lastActive -= 1
  const activeStart = Math.max(0, Math.floor((firstActive / 20) * sampleRate))
  const activeEnd = Math.min(needle.length, Math.ceil(((lastActive + 1) / 20) * sampleRate))
  const usableStart = activeEnd - activeStart >= Math.round(MIN_NEEDLE_SECONDS * sampleRate) ? activeStart : 0
  const usableEnd = activeEnd - activeStart >= Math.round(MIN_NEEDLE_SECONDS * sampleRate) ? activeEnd : needle.length
  const usableLen = usableEnd - usableStart
  const maxWin = Math.round(SPECTRAL_WINDOW_SECONDS * sampleRate)

  if (usableLen <= Math.round(14 * sampleRate)) {
    return [{ startSample: usableStart, lengthSamples: usableLen }]
  }

  // Para vídeos longos (ex.: 30s do Dreamina), gera até 3 janelas distribuídas para
  // evitar drift em clipes longos, pular intros com silêncio/ruído e desempatar refrões.
  const winLen = Math.min(maxWin, usableLen)
  const midStart = usableStart + Math.floor((usableLen - winLen) / 2)
  const endStart = usableEnd - winLen
  const candidates = [usableStart, midStart, endStart]
  const scored = candidates.map((startSample) => {
    const sub = needle.subarray(startSample, startSample + winLen)
    const subEnv = buildEnergyEnvelope(sub, sampleRate, 10)
    let mean = 0
    for (let i = 0; i < subEnv.length; i += 1) mean += subEnv[i]
    mean /= Math.max(1, subEnv.length)
    let variance = 0
    for (let i = 0; i < subEnv.length; i += 1) {
      const d = subEnv[i] - mean
      variance += d * d
    }
    return { startSample, lengthSamples: winLen, variance }
  })
  scored.sort((a, b) => b.variance - a.variance)
  const unique: Array<{ startSample: number; lengthSamples: number }> = []
  for (const item of scored) {
    if (unique.some((prev) => Math.abs(prev.startSample - item.startSample) < sampleRate * 2)) continue
    unique.push({ startSample: item.startSample, lengthSamples: item.lengthSamples })
  }
  return unique
}

function minSpectralThreshold(windowSeconds: number): number {
  if (windowSeconds >= 5) return 0.36
  if (windowSeconds >= 2.5) return 0.45
  return 0.58
}

/** Similaridade média frame-a-frame do perfil de frequências (garante que o timbre/notas coincidem, não só cliques de envelope). */
function spectralFrameShapeSimilarity(
  haystack: SpectralMatrix,
  needle: SpectralMatrix,
  startFrame: number,
): number {
  const L = needle.frames
  const B = Math.min(haystack.bands.length, needle.bands.length)
  if (L < 4 || startFrame < 0 || startFrame + L > haystack.frames || B < 2) return -1
  let sumCos = 0
  let count = 0
  for (let t = 0; t < L; t += 1) {
    let muH = 0
    let muN = 0
    for (let b = 0; b < B; b += 1) {
      muH += haystack.bands[b]![startFrame + t]
      muN += needle.bands[b]![t]
    }
    muH /= B
    muN /= B
    let dot = 0
    let eH = 0
    let eN = 0
    for (let b = 0; b < B; b += 1) {
      const dh = haystack.bands[b]![startFrame + t] - muH
      const dn = needle.bands[b]![t] - muN
      dot += dh * dn
      eH += dh * dh
      eN += dn * dn
    }
    if (eH > 1e-6 && eN > 1e-6) {
      sumCos += dot / Math.sqrt(eH * eN)
      count += 1
    }
  }
  return count > 0 ? sumCos / count : 0
}

/** Refino médio a 10 ms (janela curta 32 ms + interpolação parabólica) com 16 bandas espectrais em volta de `approxSeconds`. */
function refineSpectralNearApprox(input: {
  haystack: Int16Array
  needleSlice: Int16Array
  sampleRate: number
  approxSeconds: number
  windowSeconds: number
}): { offset: number; score: number; localContrast: number; frameShape: number } | null {
  const { haystack, needleSlice, sampleRate, approxSeconds, windowSeconds } = input
  const fps = SPECTRAL_FINE_FPS
  const hop = Math.max(1, Math.round(sampleRate / fps))
  // Janela curta (256 amostras = 32 ms a 8 kHz) evita borrar ataques de bateria e consoantes.
  const fftSize = sampleRate >= 7000 ? 256 : 128
  if (needleSlice.length < fftSize + hop * 4) return null

  const loSec = Math.max(0, approxSeconds - windowSeconds)
  const hiSec = Math.min(
    haystack.length / sampleRate,
    approxSeconds + windowSeconds + needleSlice.length / sampleRate + fftSize / sampleRate,
  )
  const loSample = Math.max(0, Math.floor(loSec * sampleRate))
  const hiSample = Math.min(haystack.length, Math.ceil(hiSec * sampleRate))
  if (hiSample - loSample < needleSlice.length) return null

  const hSpec = buildSpectralMatrix(haystack.subarray(loSample, hiSample), sampleRate, fps, SPECTRAL_BANDS, fftSize)
  const nSpec = buildSpectralMatrix(needleSlice, sampleRate, fps, SPECTRAL_BANDS, fftSize)
  if (nSpec.frames < 4 || hSpec.frames < nSpec.frames) return null

  const maxStart = hSpec.frames - nSpec.frames
  let bestFrame = 0
  let bestScore = -Infinity
  const scores = new Float64Array(maxStart + 1)
  for (let f = 0; f <= maxStart; f += 1) {
    const s = spectralScoreDirect(hSpec, nSpec, f)
    scores[f] = s
    if (s > bestScore) {
      bestScore = s
      bestFrame = f
    }
  }
  if (!Number.isFinite(bestScore) || bestScore <= 0) return null

  // Contraste local contra posições deslocadas (> 150 ms fora do pico)
  let offPeakMax = -Infinity
  const minSepFrames = Math.round(0.15 * fps)
  for (let f = 0; f <= maxStart; f += 1) {
    if (Math.abs(f - bestFrame) < minSepFrames) continue
    if (scores[f] > offPeakMax) offPeakMax = scores[f]
  }
  const localContrast = Number.isFinite(offPeakMax) ? bestScore - Math.max(0, offPeakMax) : bestScore
  const frameShape = spectralFrameShapeSimilarity(hSpec, nSpec, bestFrame)

  // Interpolação parabólica sub-frame (~3–5 ms de precisão)
  let frac = 0
  if (bestFrame > 0 && bestFrame < maxStart) {
    const left = scores[bestFrame - 1]
    const mid = scores[bestFrame]
    const right = scores[bestFrame + 1]
    const denom = left - 2 * mid + right
    if (Math.abs(denom) > 1e-9) {
      frac = Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / denom))
    }
  }
  const offset = (loSample + (bestFrame + frac) * hop) / sampleRate
  return { offset, score: bestScore, localContrast, frameShape }
}

/** Snap PCM amostra a amostra (±0,125 ms) — aceita também polaridade invertida (`Math.abs(pcmDot)`). */
function trySnapPcm(input: {
  haystack: Int16Array
  needleSlice: Int16Array
  sampleRate: number
  approxSeconds: number
  spanSeconds?: number
}): { offset: number; score: number } | null {
  const { haystack, needleSlice, sampleRate, approxSeconds } = input
  const minSamples = Math.round(MIN_NEEDLE_SECONDS * sampleRate)
  const len = Math.min(needleSlice.length, Math.round(2.5 * sampleRate))
  if (len < minSamples) return null
  const center = Math.round(approxSeconds * sampleRate)
  const span = Math.round((input.spanSeconds ?? 0.09) * sampleRate)
  const startMin = Math.max(0, center - span)
  const startMax = Math.min(haystack.length - len, center + span)
  if (startMax < startMin) return null

  const coarseStep = Math.max(1, Math.round(sampleRate / 2000)) // 0,5 ms
  let bestAt = center
  let best = -Infinity
  for (let start = startMin; start <= startMax; start += coarseStep) {
    const raw = pcmDot(haystack, needleSlice, start, len)
    const score = Number.isFinite(raw) ? Math.abs(raw) : -Infinity
    if (score > best) {
      best = score
      bestAt = start
    }
  }
  const fineLo = Math.max(startMin, bestAt - coarseStep)
  const fineHi = Math.min(startMax, bestAt + coarseStep)
  for (let start = fineLo; start <= fineHi; start += 1) {
    const raw = pcmDot(haystack, needleSlice, start, len)
    const score = Number.isFinite(raw) ? Math.abs(raw) : -Infinity
    if (score > best) {
      best = score
      bestAt = start
    }
  }
  if (!Number.isFinite(best) || best < REFINE_MIN_PCM_SCORE) return null
  return { offset: bestAt / sampleRate, score: best }
}

/**
 * GCC-PHAT (Generalized Cross-Correlation with Phase Transform) limitado à banda musical (100–3600 Hz).
 * Branqüea o espectro cruzado e colapsa AAC/MP3, EQ, inversão de polaridade e reverb em um único
 * pico agulha na chegada direta do som (precisão ±0,5 ms, sem viés de cauda de eco/reverb).
 */
function tryGccPhatSnap(input: {
  haystack: Int16Array
  needleSlice: Int16Array
  sampleRate: number
  approxSeconds: number
  spanSeconds?: number
}): { offset: number; zScore: number } | null {
  const { haystack, needleSlice, sampleRate, approxSeconds } = input
  const minSamples = Math.round(MIN_NEEDLE_SECONDS * sampleRate)
  const nLen = Math.min(needleSlice.length, Math.round(4 * sampleRate))
  if (nLen < minSamples) return null
  const span = Math.round((input.spanSeconds ?? 0.15) * sampleRate)
  const center = Math.round(approxSeconds * sampleRate)
  const loSample = Math.max(0, center - span)
  const hiSample = Math.min(haystack.length, center + nLen + span)
  const hLen = hiSample - loSample
  const validLags = hLen - nLen + 1
  if (validLags < 16) return null

  const fftLen = nextPowerOf2(hLen + nLen - 1)
  const hRe = new Float64Array(fftLen)
  const hIm = new Float64Array(fftLen)
  const nRe = new Float64Array(fftLen)
  const nIm = new Float64Array(fftLen)
  for (let i = 0; i < hLen; i += 1) hRe[i] = haystack[loSample + i] / 32768
  for (let i = 0; i < nLen; i += 1) nRe[i] = needleSlice[i] / 32768

  fftInPlace(hRe, hIm, false)
  fftInPlace(nRe, nIm, false)

  const minBin = Math.max(1, Math.floor((100 * fftLen) / sampleRate))
  const maxBin = Math.min((fftLen >> 1) - 1, Math.ceil((Math.min(3600, sampleRate * 0.45) * fftLen) / sampleRate))

  // Estima magnitude média na banda para regularizar divisão do PHAT sem amplificar ruído silencioso
  let magSum = 0
  let magCount = 0
  for (let k = minBin; k <= maxBin; k += 1) {
    const r = hRe[k] * nRe[k] + hIm[k] * nIm[k]
    const im = hIm[k] * nRe[k] - hRe[k] * nIm[k]
    magSum += Math.hypot(r, im)
    magCount += 1
  }
  const eps = Math.max(1e-12, (magSum / Math.max(1, magCount)) * 0.02)

  const outRe = new Float64Array(fftLen)
  const outIm = new Float64Array(fftLen)
  for (let k = minBin; k <= maxBin; k += 1) {
    const r = hRe[k] * nRe[k] + hIm[k] * nIm[k]
    const im = hIm[k] * nRe[k] - hRe[k] * nIm[k]
    const denom = Math.hypot(r, im) + eps
    const wr = r / denom
    const wi = im / denom
    outRe[k] = wr
    outIm[k] = wi
    // Simetria conjugada para IFFT real
    const mirror = fftLen - k
    outRe[mirror] = wr
    outIm[mirror] = -wi
  }
  fftInPlace(outRe, outIm, true)

  let bestLag = 0
  let bestAbs = 0
  for (let lag = 0; lag < validLags; lag += 1) {
    const v = Math.abs(outRe[lag])
    if (v > bestAbs) {
      bestAbs = v
      bestLag = lag
    }
  }
  if (!(bestAbs > 0)) return null

  const guardSamples = Math.max(4, Math.round(0.004 * sampleRate)) // ±4 ms fora do pico
  let bgSum = 0
  let bgSq = 0
  let bgCount = 0
  let secondAbs = 0
  for (let lag = 0; lag < validLags; lag += 1) {
    if (Math.abs(lag - bestLag) <= guardSamples) continue
    const v = Math.abs(outRe[lag])
    bgSum += v
    bgSq += v * v
    bgCount += 1
    if (v > secondAbs) secondAbs = v
  }
  if (bgCount < 16) return null
  const bgMean = bgSum / bgCount
  const bgStd = Math.sqrt(Math.max(1e-18, bgSq / bgCount - bgMean * bgMean))
  const zScore = (bestAbs - bgMean) / Math.max(bgStd, 1e-12)
  if (zScore < 7.5 || bestAbs < secondAbs * 1.35) return null

  // Interpolação parabólica sub-amostra
  let frac = 0
  if (bestLag > 0 && bestLag < validLags - 1) {
    const left = Math.abs(outRe[bestLag - 1])
    const mid = Math.abs(outRe[bestLag])
    const right = Math.abs(outRe[bestLag + 1])
    const denom = left - 2 * mid + right
    if (Math.abs(denom) > 1e-12) {
      frac = Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / denom))
    }
  }
  return { offset: (loSample + bestLag + frac) / sampleRate, zScore }
}

/**
 * Fluxo espectral positivo de alta resolução (500 Hz = passo de 2 ms, janela curta de 16 ms).
 * Zera sustentação e caudas de reverb, travando nos ataques exatos de bateria, violão e voz
 * com precisão de ±2–4 ms mesmo em vídeos com áudio re-sintetizado por IA (Dreamina / Seedance / LTX).
 */
function tryOnsetFluxSnap(input: {
  haystack: Int16Array
  needleSlice: Int16Array
  sampleRate: number
  approxSeconds: number
  spanSeconds?: number
}): { offset: number; score: number; contrast: number } | null {
  const { haystack, needleSlice, sampleRate, approxSeconds } = input
  const fps = 500
  const hop = Math.max(1, Math.round(sampleRate / fps)) // 16 amostras a 8 kHz (2 ms)
  const fftSize = sampleRate >= 7000 ? 128 : 64 // 16 ms
  const numBands = 12
  const nLen = Math.min(needleSlice.length, Math.round(8 * sampleRate))
  if (nLen < fftSize + hop * 20) return null

  const span = input.spanSeconds ?? 0.14
  const loSample = Math.max(0, Math.floor((approxSeconds - span) * sampleRate))
  const hiSample = Math.min(haystack.length, Math.ceil((approxSeconds + span) * sampleRate) + nLen + fftSize)
  if (hiSample - loSample < nLen + fftSize) return null

  const extractFlux = (samples: Int16Array): Float64Array[] => {
    const frames = samples.length >= fftSize ? Math.floor((samples.length - fftSize) / hop) + 1 : 0
    const fluxFrames = Math.max(0, frames - 1)
    const out = Array.from({ length: numBands }, () => new Float64Array(fluxFrames))
    if (fluxFrames < 8) return out
    const hann = new Float64Array(fftSize)
    for (let i = 0; i < fftSize; i += 1) {
      hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)))
    }
    const ranges = buildLogBandRanges(fftSize, sampleRate, numBands)
    const re = new Float64Array(fftSize)
    const im = new Float64Array(fftSize)
    const prevLog = new Float64Array(numBands)
    for (let t = 0; t < frames; t += 1) {
      const base = t * hop
      for (let i = 0; i < fftSize; i += 1) {
        re[i] = (samples[base + i] / 32768) * hann[i]
        im[i] = 0
      }
      fftInPlace(re, im, false)
      for (let b = 0; b < numBands; b += 1) {
        const [lo, hi] = ranges[b]!
        let sumSq = 0
        for (let k = lo; k < hi; k += 1) sumSq += re[k] * re[k] + im[k] * im[k]
        const cur = Math.log1p(Math.sqrt(sumSq / Math.max(1, hi - lo)) * 40)
        if (t > 0) {
          const diff = cur - prevLog[b]
          out[b]![t - 1] = diff > 0 ? diff : 0
        }
        prevLog[b] = cur
      }
    }
    return out
  }

  const hFlux = extractFlux(haystack.subarray(loSample, hiSample))
  const nFlux = extractFlux(needleSlice.subarray(0, nLen))
  const H = hFlux[0]?.length ?? 0
  const L = nFlux[0]?.length ?? 0
  const validLen = H - L + 1
  if (L < 12 || validLen < 8) return null

  const hMat: SpectralMatrix = { bands: hFlux, frames: H, framesPerSecond: fps, sampleRate, fftSize }
  const nMat: SpectralMatrix = { bands: nFlux, frames: L, framesPerSecond: fps, sampleRate, fftSize }
  const scores = spectralCrossCorrelate(hMat, nMat)
  if (!scores || scores.length === 0) return null

  let bestFrame = 0
  let bestScore = -Infinity
  for (let f = 0; f < scores.length; f += 1) {
    if (scores[f] > bestScore) {
      bestScore = scores[f]
      bestFrame = f
    }
  }
  if (!Number.isFinite(bestScore) || bestScore < 0.25) return null

  const guardFrames = Math.max(4, Math.round(0.025 * fps)) // ±25 ms fora do pico
  let offMax = -Infinity
  for (let f = 0; f < scores.length; f += 1) {
    if (Math.abs(f - bestFrame) <= guardFrames) continue
    if (scores[f] > offMax) offMax = scores[f]
  }
  const contrast = Number.isFinite(offMax) ? bestScore - Math.max(0, offMax) : bestScore
  if (contrast < 0.08) return null

  let frac = 0
  if (bestFrame > 0 && bestFrame < scores.length - 1) {
    const left = scores[bestFrame - 1]
    const mid = scores[bestFrame]
    const right = scores[bestFrame + 1]
    const denom = left - 2 * mid + right
    if (Math.abs(denom) > 1e-9) {
      frac = Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / denom))
    }
  }
  return {
    offset: (loSample + (bestFrame + frac) * hop) / sampleRate,
    score: bestScore,
    contrast,
  }
}

/**
 * Refinamento ultrafino em cascata após trava espectral:
 * 1) PCM amostra a amostra (±0,125 ms, aceita fase invertida)
 * 2) GCC-PHAT banda musical (±0,5 ms — elimina viés de AAC, EQ e cauda de reverb)
 * 3) Onset Flux positivo a 500 Hz / 2 ms (±2–4 ms — trava ataques em áudio neural de IA)
 * 4) Fallback para o offset espectral 32 ms / 10 ms.
 */
function ultraFineAlignSlice(input: {
  haystack: Int16Array
  needleSlice: Int16Array
  sampleRate: number
  approxSeconds: number
}): { offset: number; pcmScore: number | null; precision: 'pcm' | 'gcc_phat' | 'onset' | 'spectral' } {
  const pcm = trySnapPcm({ ...input, spanSeconds: 0.09 })
  if (pcm) return { offset: pcm.offset, pcmScore: pcm.score, precision: 'pcm' }

  const gcc = tryGccPhatSnap({ ...input, spanSeconds: 0.15 })
  if (gcc) return { offset: gcc.offset, pcmScore: null, precision: 'gcc_phat' }

  const onset = tryOnsetFluxSnap({ ...input, spanSeconds: 0.14 })
  if (onset) return { offset: onset.offset, pcmScore: null, precision: 'onset' }

  return { offset: input.approxSeconds, pcmScore: null, precision: 'spectral' }
}

function formatSecondsCompact(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const m = Math.floor(s / 60)
  const r = s % 60
  return `${m}:${String(r).padStart(2, '0')}`
}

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
  // Se o PCM não confirmar (ex.: AAC/Dreamina/IA altera fase mas mantém espectro),
  // valida por correlação espectral 16-bandas antes de desistir.
  if (pcmScore == null || pcmScore < REFINE_MIN_PCM_SCORE) {
    const windowNeedle = needle.subarray(
      nStart,
      Math.min(needle.length, nStart + Math.round(REFINE_NEEDLE_SECONDS * sampleRate)),
    )
    const spectral = refineSpectralNearApprox({
      haystack,
      needleSlice: windowNeedle,
      sampleRate,
      approxSeconds: input.approxSeconds + kSeconds,
      windowSeconds: Math.max(0.5, input.windowSeconds),
    })
    const winSec = windowNeedle.length / sampleRate
    const minSpec = Math.max(0.52, minSpectralThreshold(winSec))
    if (!spectral || spectral.score < minSpec || spectral.localContrast < 0.14 || spectral.frameShape < 0.28) {
      return { ok: false, reason: 'O áudio não confirmou o ponto do corte com precisão.' }
    }
    const ultra = ultraFineAlignSlice({
      haystack,
      needleSlice: windowNeedle,
      sampleRate,
      approxSeconds: spectral.offset,
    })
    return {
      ok: true,
      offset: Math.max(0, ultra.offset - kSeconds),
      envelopeScore: Math.max(match.score, spectral.score),
      pcmScore: ultra.pcmScore,
    }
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

/**
 * Busca global multi-bandas (espectro 16 bandas via FFT + refino 10 ms + snap PCM sub-ms).
 * Funciona tanto em cortes lossless (ComfyUI/WAV) quanto em qualquer vídeo externo
 * (Dreamina, Seedance, Kling, Veo, LTX, AAC/MP3, EQ, reverb ou drift leve).
 * Refrões realmente idênticos em posições diferentes continuam sendo rejeitados como ambíguos.
 */
export function alignAudioSegmentByVerifiedPeaks(input: {
  haystack: Int16Array
  needle: Int16Array
  sampleRate: number
  /** Matriz espectral pré-calculada da música (evita recomputar FFT ao sincronizar vários vídeos). */
  haystackSpectral?: SpectralMatrix
}): AudioAlignResult {
  const { haystack, needle, sampleRate } = input
  if (needle.length >= haystack.length) return alignAudioSegment(input)
  const minSamples = Math.round(MIN_NEEDLE_SECONDS * sampleRate)
  if (needle.length < minSamples) return { ok: false, reason: 'Áudio do trecho curto demais.' }

  const haystackSpectral =
    input.haystackSpectral &&
    input.haystackSpectral.sampleRate === sampleRate &&
    input.haystackSpectral.framesPerSecond === SPECTRAL_COARSE_FPS
      ? input.haystackSpectral
      : buildSpectralMatrix(haystack, sampleRate, SPECTRAL_COARSE_FPS)

  const windows = selectActiveNeedleWindows(needle, sampleRate)
  let ambiguousReason: string | null = null

  for (const win of windows) {
    const needleSlice = needle.subarray(win.startSample, win.startSample + win.lengthSamples)
    const kSeconds = win.startSample / sampleRate
    const winSeconds = win.lengthSamples / sampleRate
    const needleSpectral = buildSpectralMatrix(needleSlice, sampleRate, SPECTRAL_COARSE_FPS)
    const scores = spectralCrossCorrelate(haystackSpectral, needleSpectral)
    if (!scores || scores.length === 0) continue

    const hopSec = 1 / SPECTRAL_COARSE_FPS
    // Coleta os picos distintos (separados por >= 0.6s)
    const indexed: Array<{ frame: number; score: number }> = []
    for (let i = 0; i < scores.length; i += 1) {
      const s = scores[i]
      if (s < 0.22) continue
      const left = i > 0 ? scores[i - 1] : -Infinity
      const right = i + 1 < scores.length ? scores[i + 1] : -Infinity
      if (s >= left && s >= right) indexed.push({ frame: i, score: s })
    }
    indexed.sort((a, b) => b.score - a.score)
    const distinct: Array<{ frame: number; seconds: number; score: number }> = []
    for (const item of indexed) {
      const sec = item.frame * hopSec
      if (distinct.some((prev) => Math.abs(prev.seconds - sec) <= 0.6)) continue
      distinct.push({ frame: item.frame, seconds: sec, score: item.score })
      if (distinct.length === 8) break
    }
    if (distinct.length === 0) continue

    // Estatística de fundo (excluindo ±1.5s em torno dos 3 melhores picos) para Z-score robusto
    let bgSum = 0
    let bgSq = 0
    let bgCount = 0
    const excluded = distinct.slice(0, 3)
    for (let i = 0; i < scores.length; i += 1) {
      const sec = i * hopSec
      if (excluded.some((peak) => Math.abs(peak.seconds - sec) <= 1.5)) continue
      const v = scores[i]
      bgSum += v
      bgSq += v * v
      bgCount += 1
    }
    const bgMean = bgCount > 0 ? bgSum / bgCount : 0
    const bgStd = bgCount > 1 ? Math.sqrt(Math.max(0, bgSq / bgCount - bgMean * bgMean)) : 0.05

    type RefinedCandidate = {
      rawOffset: number
      coarseScore: number
      spectralScore: number
      frameShape: number
      pcmScore: number | null
      zScore: number
    }
    const refinedList: RefinedCandidate[] = []
    for (const cand of distinct.slice(0, 6)) {
      const fine = refineSpectralNearApprox({
        haystack,
        needleSlice,
        sampleRate,
        approxSeconds: cand.seconds,
        windowSeconds: 0.45,
      })
      if (!fine) continue
      const ultra = ultraFineAlignSlice({
        haystack,
        needleSlice,
        sampleRate,
        approxSeconds: fine.offset,
      })
      const rawOffset = ultra.offset - kSeconds
      if (refinedList.some((prev) => Math.abs(prev.rawOffset - rawOffset) <= 0.15)) continue
      refinedList.push({
        rawOffset,
        coarseScore: cand.score,
        spectralScore: fine.score,
        frameShape: fine.frameShape,
        pcmScore: ultra.pcmScore,
        zScore: (cand.score - bgMean) / Math.max(bgStd, 0.02),
      })
    }
    if (refinedList.length === 0) continue

    // Se houver 2+ candidatos fortes próximos (ex.: refrão repetido) e o vídeo for maior que a janela,
    // pontua uma segunda janela não-sobreposta do mesmo vídeo para desempatar com certeza.
    if (refinedList.length > 1 && windows.length > 1) {
      const helperWin = windows.find((other) => Math.abs(other.startSample - win.startSample) >= sampleRate * 2)
      if (helperWin) {
        const helperSlice = needle.subarray(helperWin.startSample, helperWin.startSample + helperWin.lengthSamples)
        const helperK = helperWin.startSample / sampleRate
        for (const cand of refinedList) {
          const expectedSec = cand.rawOffset + helperK
          if (expectedSec < 0 || expectedSec + helperWin.lengthSamples / sampleRate > haystack.length / sampleRate) {
            cand.spectralScore *= 0.6
            continue
          }
          const helperMatch = refineSpectralNearApprox({
            haystack,
            needleSlice: helperSlice,
            sampleRate,
            approxSeconds: expectedSec,
            windowSeconds: 0.25,
          })
          if (helperMatch) {
            cand.spectralScore = (cand.spectralScore + helperMatch.score) / 2
            if (cand.pcmScore != null) {
              const helperPcm = trySnapPcm({
                haystack,
                needleSlice: helperSlice,
                sampleRate,
                approxSeconds: helperMatch.offset,
                spanSeconds: 0.035,
              })
              if (helperPcm) cand.pcmScore = (cand.pcmScore + helperPcm.score) / 2
            }
          }
        }
      }
    }

    // Ancoragem no início do vídeo: se o vídeo for longo (>= 14s) e a busca usou uma janela do meio/fim,
    // refina também a primeira janela ativa perto do offset vencedor para evitar erro inicial por drift leve.
    const anchorToStartIfLong = (rawOffset: number): number => {
      if (win.startSample <= sampleRate * 2 || windows.length < 2) return rawOffset
      const earliest = windows.reduce((min, cur) => (cur.startSample < min.startSample ? cur : min), windows[0]!)
      if (earliest.startSample >= win.startSample) return rawOffset
      const eK = earliest.startSample / sampleRate
      const expectedSec = rawOffset + eK
      if (expectedSec < 0 || expectedSec + earliest.lengthSamples / sampleRate > haystack.length / sampleRate) {
        return rawOffset
      }
      const eSlice = needle.subarray(earliest.startSample, earliest.startSample + earliest.lengthSamples)
      const eRef = refineSpectralNearApprox({
        haystack,
        needleSlice: eSlice,
        sampleRate,
        approxSeconds: expectedSec,
        windowSeconds: 0.25,
      })
      if (!eRef || eRef.score < minSpectralThreshold(earliest.lengthSamples / sampleRate) || eRef.frameShape < 0.25) {
        return rawOffset
      }
      const eUltra = ultraFineAlignSlice({
        haystack,
        needleSlice: eSlice,
        sampleRate,
        approxSeconds: eRef.offset,
      })
      const anchored = eUltra.offset - eK
      return Math.abs(anchored - rawOffset) <= 0.25 ? anchored : rawOffset
    }

    // Tier 1: candidatos confirmados por PCM exato (precisão sub-milissegundo)
    const pcmVerified = refinedList
      .filter((c) => c.pcmScore != null)
      .sort((a, b) => (b.pcmScore ?? 0) - (a.pcmScore ?? 0))
    if (pcmVerified.length > 0) {
      if (
        pcmVerified.length > 1 &&
        (pcmVerified[0]!.pcmScore ?? 0) - (pcmVerified[1]!.pcmScore ?? 0) < 0.08
      ) {
        ambiguousReason = `Áudio do trecho é ambíguo na música (${formatSecondsCompact(pcmVerified[0]!.rawOffset)} e ${formatSecondsCompact(pcmVerified[1]!.rawOffset)}).`
        continue
      }
      const winner = pcmVerified[0]!
      const anchoredOffset = anchorToStartIfLong(winner.rawOffset)
      const sourceTrimStart = anchoredOffset < -0.02 ? -anchoredOffset : 0
      return {
        ok: true,
        offset: Math.max(0, anchoredOffset),
        ...(sourceTrimStart > 0 ? { sourceTrimStart } : {}),
        score: winner.pcmScore!,
        method: 'pcm',
      }
    }

    // Tier 2: verificação espectral 16-bandas + refino GCC-PHAT / Onset Flux 500 Hz
    refinedList.sort((a, b) => b.spectralScore - a.spectralScore)
    const best = refinedList[0]!
    const second = refinedList[1]
    const minSpec = minSpectralThreshold(winSeconds)
    const passesStandard =
      best.spectralScore >= minSpec &&
      best.frameShape >= 0.25 &&
      (bgCount >= 30 ? best.zScore >= 4.8 : best.spectralScore >= 0.72)
    // Vídeos longos (>= 5s) com muito ruído ambiente / vocoder neural (ex.: Dreamina / Seedance)
    // podem ter correlação absoluta 0.28..0.36 mas Z-score extremo (>= 7σ) acima do resto da música.
    const passesHighZ =
      winSeconds >= 5 &&
      bgCount >= 60 &&
      best.spectralScore >= 0.28 &&
      best.frameShape >= 0.22 &&
      best.zScore >= 7.0
    if (!passesStandard && !passesHighZ) continue

    if (second && best.spectralScore - second.spectralScore < 0.045) {
      ambiguousReason = `Áudio do trecho aparece igual em dois pontos da música (${formatSecondsCompact(best.rawOffset)} e ${formatSecondsCompact(second.rawOffset)}).`
      continue
    }

    const anchoredOffset = anchorToStartIfLong(best.rawOffset)
    const sourceTrimStart = anchoredOffset < -0.02 ? -anchoredOffset : 0
    return {
      ok: true,
      offset: Math.max(0, anchoredOffset),
      ...(sourceTrimStart > 0 ? { sourceTrimStart } : {}),
      score: Math.min(1, best.spectralScore),
      method: 'spectral',
    }
  }

  return {
    ok: false,
    reason: ambiguousReason ?? 'Não foi possível encontrar este áudio na música principal.',
  }
}
