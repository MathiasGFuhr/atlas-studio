import type {
  BandSubtype,
  MusicSegmentSubtype,
  MusicSegmentType,
  StemSeparationMode,
  VocalSubtype,
} from './types'
import { sampleToMs, sampleToSec, secToSample } from './types'
import type { VocalAlignmentResult } from './lyricAlignmentEngine'

/**
 * Motor de Análise Acústica Real + Detecção de Atividade Vocal Musical + Estrutura Musical
 * (Seções 6, 7, 9, 10 e 11).
 *
 * Opera diretamente sobre samples PCM decodificados (mono ou estéreo) e, quando disponíveis,
 * stems separados de voz e acompanhamento. Não depende de bibliotecas Python externas para
 * funcionar, preservando velocidade, determinismo e compatibilidade nativa no Windows.
 */

export interface AcousticInputPcm {
  sampleRate: number
  channels: number
  totalSamplesPerChannel: number
  /** Sinal mono normalizado [-1, 1] na taxa de análise (`analysisSampleRate`). */
  mono: Float32Array
  /** Canais L/R opcionais na taxa de análise para extração centro/lado (voz central vs banda/coral). */
  left?: Float32Array | null
  right?: Float32Array | null
  analysisSampleRate: number
  /** Stems opcionais produzidos por separação de fontes (Demucs/ONNX) na taxa de análise. */
  vocalStem?: Float32Array | null
  accompanimentStem?: Float32Array | null
  stemSeparationMode: StemSeparationMode
}

export interface TimeSpanSample {
  startSample: number
  endSample: number
  startSec: number
  endSec: number
}

export interface BeatMarker {
  sample: number
  timeSec: number
  strength: number
  isDownbeat: boolean
}

export interface StructuralTransition {
  sample: number
  timeSec: number
  novelty: number
  energyDelta: number
  kind: 'section_change' | 'buildup' | 'drop' | 'resolution' | 'texture_change'
  reason: string
}

export interface VocalActivityRegion {
  startSample: number
  endSample: number
  startSec: number
  endSec: number
  type: MusicSegmentType
  subtype: MusicSegmentSubtype
  vocalScore: number
  bandScore: number
  choirScore: number
  vocalizationScore: number
  soloScore: number
  probableInstrument: string | null
  hasLyrics: boolean
  hasWordlessVocal: boolean
  ambiguous: boolean
  evidence: string[]
  reviewReasons: string[]
}

export interface SustainedNoteRegion {
  startSample: number
  endSample: number
  startSec: number
  endSec: number
  harmonicity: number
}

export interface BreathPauseRegion {
  startSample: number
  endSample: number
  startSec: number
  endSec: number
  durationMs: number
  insideVocalContext: boolean
}

export interface AcousticAnalysisSnapshot {
  sampleRate: number
  totalSamplesPerChannel: number
  durationSec: number
  durationMs: number
  frameDurationSec: number
  stemSeparationMode: StemSeparationMode
  estimatedBpm: number | null
  adaptiveBreathMaxMs: number
  rmsEnvelope: number[]
  peakEnvelope: number[]
  vocalProbCurve: number[]
  harmonicityCurve: number[]
  spectralFluxCurve: number[]
  noveltyCurve: number[]
  energyPerSec0to9: number[]
  silences: TimeSpanSample[]
  lowActivityRegions: TimeSpanSample[]
  onsets: Array<{ sample: number; timeSec: number; strength: number }>
  beats: BeatMarker[]
  downbeats: BeatMarker[]
  transitions: StructuralTransition[]
  repetitions: Array<{ aStartSec: number; aEndSec: number; bStartSec: number; bEndSec: number; similarity: number }>
  sustainedNotes: SustainedNoteRegion[]
  breathPauses: BreathPauseRegion[]
  regions: VocalActivityRegion[]
  vocalCoverageRatio: number
  bandCoverageRatio: number
  wordlessVocalRegionCount: number
}

// ───────────────────────────── FFT Radix-2 ─────────────────────────────

function fftRadix2(re: Float64Array, im: Float64Array): void {
  const n = re.length
  let j = 0
  for (let i = 1; i < n; i += 1) {
    let bit = n >> 1
    while (j & bit) {
      j ^= bit
      bit >>= 1
    }
    j ^= bit
    if (i < j) {
      const tr = re[i]!
      re[i] = re[j]!
      re[j] = tr
      const ti = im[i]!
      im[i] = im[j]!
      im[j] = ti
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len
    const wlenRe = Math.cos(ang)
    const wlenIm = Math.sin(ang)
    for (let i = 0; i < n; i += len) {
      let wRe = 1
      let wIm = 0
      const half = len >> 1
      for (let k = 0; k < half; k += 1) {
        const uRe = re[i + k]!
        const uIm = im[i + k]!
        const vRe = re[i + k + half]! * wRe - im[i + k + half]! * wIm
        const vIm = re[i + k + half]! * wIm + im[i + k + half]! * wRe
        re[i + k] = uRe + vRe
        im[i + k] = uIm + vIm
        re[i + k + half] = uRe - vRe
        im[i + k + half] = uIm - vIm
        const nextRe = wRe * wlenRe - wIm * wlenIm
        wIm = wRe * wlenIm + wIm * wlenRe
        wRe = nextRe
      }
    }
  }
}

function hannWindow(size: number): Float64Array {
  const win = new Float64Array(size)
  for (let i = 0; i < size; i += 1) {
    win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (size - 1)))
  }
  return win
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)))
  return sorted[idx]!
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0
  return Math.max(0, Math.min(1, v))
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000
}

function meanSlice(arr: number[], from: number, to: number): number {
  const lo = Math.max(0, from)
  const hi = Math.min(arr.length, to)
  if (hi <= lo) return 0
  let sum = 0
  for (let i = lo; i < hi; i += 1) sum += arr[i]!
  return sum / (hi - lo)
}

/** Alinha linearmente um stem separado (ex.: Demucs 44.1 kHz) ao comprimento exato do buffer de análise do master (ex.: 48 kHz). */
function resampleFloat32ToLength(src: Float32Array, targetLen: number): Float32Array {
  if (targetLen <= 0 || src.length === 0 || Math.abs(src.length - targetLen) <= 16) {
    return src
  }
  const out = new Float32Array(targetLen)
  const ratio = (src.length - 1) / Math.max(1, targetLen - 1)
  for (let i = 0; i < targetLen; i += 1) {
    const pos = i * ratio
    const lo = Math.floor(pos)
    const hi = Math.min(src.length - 1, lo + 1)
    const frac = pos - lo
    out[i] = src[lo]! * (1 - frac) + src[hi]! * frac
  }
  return out
}

function cosineSim(a: Float64Array, b: Float64Array): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i]! * b[i]!
    na += a[i]! * a[i]!
    nb += b[i]! * b[i]!
  }
  const denom = Math.sqrt(na * nb)
  return denom > 1e-12 ? dot / denom : 0
}

/** Autocorrelação normalizada na faixa vocal (85 Hz – 1100 Hz) para detectar voz/melisma/notas sustentadas. */
function computeVocalHarmonicity(signal: Float32Array, offset: number, size: number, sr: number): number {
  const minLag = Math.max(4, Math.floor(sr / 1100))
  const maxLag = Math.min(Math.floor(size / 2), Math.ceil(sr / 85))
  if (maxLag <= minLag) return 0

  let energy0 = 0
  const limit = Math.min(signal.length - offset, size)
  for (let i = 0; i < limit; i += 1) {
    const v = signal[offset + i]!
    energy0 += v * v
  }
  if (energy0 < 1e-7) return 0

  let best = 0
  // Passo de 2 samples reduz custo em 50% preservando precisão de periodicidade harmônica
  for (let lag = minLag; lag <= maxLag; lag += 2) {
    let corr = 0
    let eA = 0
    let eB = 0
    const len = limit - lag
    for (let i = 0; i < len; i += 2) {
      const a = signal[offset + i]!
      const b = signal[offset + i + lag]!
      corr += a * b
      eA += a * a
      eB += b * b
    }
    const denom = Math.sqrt(eA * eB)
    if (denom > 1e-9) {
      const norm = corr / denom
      if (norm > best) best = norm
    }
  }
  return clamp01(best)
}

interface FrameFeatures {
  rms: number
  peak: number
  zcr: number
  subBass: number
  bass: number
  vocalCore: number
  vocalPresence: number
  brilliance: number
  centroidHz: number
  flatness: number
  flux: number
  harmonicity: number
  centerRatio: number
  lrBalance: number
  sideEnergy: number
  stemVocalRms: number
  stemAccompRms: number
  chroma: Float64Array
}

function extractFrames(input: AcousticInputPcm): { frames: FrameFeatures[]; hopSec: number } {
  const sr = Math.max(8000, input.analysisSampleRate)
  const mono = input.mono
  const hasStereo = Boolean(
    input.left &&
      input.right &&
      input.left.length === mono.length &&
      input.right.length === mono.length,
  )
  const hasStems = Boolean(
    input.vocalStem &&
      input.accompanimentStem &&
      input.vocalStem.length > 0 &&
      input.accompanimentStem.length > 0,
  )
  const alignedVocalStem = hasStems ? resampleFloat32ToLength(input.vocalStem!, mono.length) : null
  const alignedAccompStem = hasStems ? resampleFloat32ToLength(input.accompanimentStem!, mono.length) : null

  const fftSize = sr >= 32000 ? 2048 : 1024
  const hopSize = fftSize >> 1
  const hopSec = hopSize / sr
  const win = hannWindow(fftSize)
  const halfBins = fftSize >> 1
  const binHz = sr / fftSize

  // Pré-calcula mapeamento de bin FFT -> pitch class chroma (0..11) para 65 Hz .. 2093 Hz
  const binToChroma = new Int8Array(halfBins).fill(-1)
  for (let k = 1; k < halfBins; k += 1) {
    const freq = k * binHz
    if (freq < 65 || freq > 2093) continue
    const midi = Math.round(69 + 12 * Math.log2(freq / 440))
    binToChroma[k] = ((midi % 12) + 12) % 12
  }

  const re = new Float64Array(fftSize)
  const im = new Float64Array(fftSize)
  const prevMag = new Float64Array(halfBins)
  const frames: FrameFeatures[] = []

  const frameCount = Math.max(1, Math.ceil(mono.length / hopSize))
  for (let f = 0; f < frameCount; f += 1) {
    const start = f * hopSize
    let sumSq = 0
    let peak = 0
    let crossings = 0
    let prevSample = start < mono.length ? mono[start]! : 0
    let midSq = 0
    let sideSq = 0
    let leftSq = 0
    let rightSq = 0
    let vocalStemSq = 0
    let accompStemSq = 0

    for (let i = 0; i < fftSize; i += 1) {
      const idx = start + i
      const s = idx < mono.length ? mono[idx]! : 0
      re[i] = s * win[i]!
      im[i] = 0
      if (i < hopSize && idx < mono.length) {
        sumSq += s * s
        const abs = Math.abs(s)
        if (abs > peak) peak = abs
        if ((prevSample < 0 && s >= 0) || (prevSample >= 0 && s < 0)) crossings += 1
        prevSample = s
        if (hasStereo) {
          const l = input.left![idx]!
          const r = input.right![idx]!
          const mid = (l + r) * 0.5
          const side = (l - r) * 0.5
          midSq += mid * mid
          sideSq += side * side
          leftSq += l * l
          rightSq += r * r
        }
        if (hasStems && alignedVocalStem && alignedAccompStem) {
          const vs = idx < alignedVocalStem.length ? alignedVocalStem[idx]! : 0
          const as = idx < alignedAccompStem.length ? alignedAccompStem[idx]! : 0
          vocalStemSq += vs * vs
          accompStemSq += as * as
        }
      }
    }

    fftRadix2(re, im)

    let subBass = 0
    let bass = 0
    let vocalCore = 0
    let vocalPresence = 0
    let brilliance = 0
    let totalMag = 0
    let weightedFreq = 0
    let logMagSum = 0
    let flatBins = 0
    let flux = 0
    const chroma = new Float64Array(12)

    for (let k = 1; k < halfBins; k += 1) {
      const mag = Math.hypot(re[k]!, im[k]!)
      const pow = mag * mag
      const freq = k * binHz
      totalMag += mag
      weightedFreq += freq * mag
      if (freq >= 80 && freq <= 8000) {
        logMagSum += Math.log(mag + 1e-10)
        flatBins += 1
      }
      const diff = mag - prevMag[k]!
      if (diff > 0) flux += diff
      prevMag[k] = mag

      if (freq < 120) subBass += pow
      else if (freq < 260) bass += pow
      else if (freq < 2400) vocalCore += pow
      else if (freq < 4500) vocalPresence += pow
      else if (freq < 9000) brilliance += pow

      const cIdx = binToChroma[k]!
      if (cIdx >= 0) chroma[cIdx] += mag
    }

    const totalBand = Math.max(1e-12, subBass + bass + vocalCore + vocalPresence + brilliance)
    const arithMean = totalMag / Math.max(1, halfBins - 1)
    const geoMean = flatBins > 0 ? Math.exp(logMagSum / flatBins) : 0
    const flatness = clamp01(arithMean > 1e-10 ? geoMean / arithMean : 1)
    const centroidHz = totalMag > 1e-10 ? weightedFreq / totalMag : 0
    const rms = Math.sqrt(sumSq / hopSize)
    const harmonicity =
      rms > 0.005 ? computeVocalHarmonicity(hasStems && alignedVocalStem ? alignedVocalStem : mono, start, fftSize, sr) : 0

    const midRms = hasStereo ? Math.sqrt(midSq / hopSize) : rms
    const sideRms = hasStereo ? Math.sqrt(sideSq / hopSize) : 0
    const leftRms = hasStereo ? Math.sqrt(leftSq / hopSize) : rms
    const rightRms = hasStereo ? Math.sqrt(rightSq / hopSize) : rms
    const centerRatio = hasStereo ? clamp01(midRms / Math.max(1e-8, midRms + sideRms)) : 0.55
    const lrBalance = hasStereo ? clamp01(1 - Math.abs(leftRms - rightRms) / Math.max(1e-8, leftRms + rightRms)) : 1

    frames.push({
      rms,
      peak,
      zcr: crossings / hopSize,
      subBass: subBass / totalBand,
      bass: bass / totalBand,
      vocalCore: vocalCore / totalBand,
      vocalPresence: vocalPresence / totalBand,
      brilliance: brilliance / totalBand,
      centroidHz,
      flatness,
      flux: flux / Math.max(1, halfBins),
      harmonicity,
      centerRatio,
      lrBalance,
      sideEnergy: sideRms,
      stemVocalRms: hasStems ? Math.sqrt(vocalStemSq / hopSize) : 0,
      stemAccompRms: hasStems ? Math.sqrt(accompStemSq / hopSize) : 0,
      chroma,
    })
  }

  return { frames, hopSec }
}

function estimateTempoAndBeats(
  fluxCurve: number[],
  subBassCurve: number[],
  hopSec: number,
  sampleRate: number,
  totalSamples: number,
): { bpm: number | null; beats: BeatMarker[]; downbeats: BeatMarker[] } {
  const n = fluxCurve.length
  if (n < 40) return { bpm: null, beats: [], downbeats: [] }

  const avgFlux = meanSlice(fluxCurve, 0, n)
  const onsetEnv = fluxCurve.map((v) => Math.max(0, v - avgFlux * 0.85))
  const minLag = Math.max(2, Math.round(60 / (195 * hopSec)))
  const maxLag = Math.min(Math.floor(n / 3), Math.round(60 / (55 * hopSec)))
  if (maxLag <= minLag) return { bpm: null, beats: [], downbeats: [] }

  let bestLag = -1
  let bestScore = 0
  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let sum = 0
    let count = 0
    for (let i = 0; i < n - lag; i += 2) {
      sum += onsetEnv[i]! * onsetEnv[i + lag]!
      count += 1
    }
    if (count === 0) continue
    const raw = sum / count
    // Suave prior musical centrado em 110 BPM evita erros grosseiros de oitava (ex.: 190 vs 95)
    const bpmCand = 60 / (lag * hopSec)
    const prior = Math.exp(-0.5 * ((Math.log2(bpmCand / 110)) / 0.55) ** 2)
    const score = raw * (0.65 + 0.35 * prior)
    if (score > bestScore) {
      bestScore = score
      bestLag = lag
    }
  }

  if (bestLag < 0 || bestScore <= 1e-8) return { bpm: null, beats: [], downbeats: [] }
  const bpm = Math.round((60 / (bestLag * hopSec)) * 10) / 10
  const period = bestLag

  // Escolhe a fase inicial que maximiza energia de transientes na grade de batidas
  let bestPhase = 0
  let bestPhaseScore = -1
  for (let phase = 0; phase < period; phase += 1) {
    let score = 0
    for (let idx = phase; idx < n; idx += period) score += onsetEnv[idx]!
    if (score > bestPhaseScore) {
      bestPhaseScore = score
      bestPhase = phase
    }
  }

  // Encontra qual fase mod 4 tem mais energia de sub-grave + transiente (tempo forte / downbeat)
  const beatsRaw: Array<{ idx: number; strength: number; downScore: number }> = []
  const searchRadius = Math.max(1, Math.round(period * 0.12))
  for (let center = bestPhase; center < n; center += period) {
    let peakIdx = center
    let peakVal = -1
    for (let k = Math.max(0, center - searchRadius); k <= Math.min(n - 1, center + searchRadius); k += 1) {
      if (onsetEnv[k]! > peakVal) {
        peakVal = onsetEnv[k]!
        peakIdx = k
      }
    }
    const downScore = onsetEnv[peakIdx]! * (1 + (subBassCurve[peakIdx] ?? 0) * 2.5)
    beatsRaw.push({ idx: peakIdx, strength: peakVal, downScore })
  }

  const barTotals = [0, 0, 0, 0]
  beatsRaw.forEach((b, i) => {
    barTotals[i % 4] += b.downScore
  })
  let downOffset = 0
  for (let k = 1; k < 4; k += 1) {
    if (barTotals[k]! > barTotals[downOffset]!) downOffset = k
  }

  const maxStrength = Math.max(1e-6, ...beatsRaw.map((b) => b.strength))
  const beats: BeatMarker[] = beatsRaw.map((b, i) => {
    const timeSec = round3(b.idx * hopSec)
    return {
      sample: secToSample(timeSec, sampleRate, totalSamples),
      timeSec,
      strength: round3(clamp01(b.strength / maxStrength)),
      isDownbeat: i % 4 === downOffset,
    }
  })

  return {
    bpm,
    beats,
    downbeats: beats.filter((b) => b.isDownbeat),
  }
}

/** Calcula matriz de novidade estrutural (kernel checkerboard de Foote sobre chroma + timbre em janelas de 1s). */
function detectStructureAndRepetitions(
  frames: FrameFeatures[],
  hopSec: number,
  sampleRate: number,
  totalSamples: number,
): {
  noveltyCurve: number[]
  transitions: StructuralTransition[]
  repetitions: AcousticAnalysisSnapshot['repetitions']
} {
  const framesPerSec = Math.max(1, Math.round(1 / hopSec))
  const secCount = Math.max(1, Math.ceil(frames.length / framesPerSec))
  const descriptors: Float64Array[] = []
  const secRms: number[] = []

  for (let s = 0; s < secCount; s += 1) {
    const lo = s * framesPerSec
    const hi = Math.min(frames.length, (s + 1) * framesPerSec)
    const vec = new Float64Array(16)
    let rmsSum = 0
    let count = 0
    for (let i = lo; i < hi; i += 1) {
      const fr = frames[i]!
      for (let c = 0; c < 12; c += 1) vec[c] += fr.chroma[c]!
      vec[12] += fr.rms * 3
      vec[13] += fr.vocalCore
      vec[14] += fr.flatness
      vec[15] += fr.subBass + fr.bass
      rmsSum += fr.rms
      count += 1
    }
    if (count > 0) {
      for (let k = 0; k < 16; k += 1) vec[k] /= count
    }
    descriptors.push(vec)
    secRms.push(count > 0 ? rmsSum / count : 0)
  }

  const L = 4 // 4 segundos antes vs 4 segundos depois
  const novelty = new Array<number>(secCount).fill(0)
  for (let t = L; t < secCount - L; t += 1) {
    let within = 0
    let cross = 0
    let wCount = 0
    let cCount = 0
    for (let i = -L; i < L; i += 1) {
      for (let j = -L; j < L; j += 1) {
        const sim = cosineSim(descriptors[t + i]!, descriptors[t + j]!)
        if ((i < 0 && j < 0) || (i >= 0 && j >= 0)) {
          within += sim
          wCount += 1
        } else {
          cross += sim
          cCount += 1
        }
      }
    }
    const diff = (within / Math.max(1, wCount)) - (cross / Math.max(1, cCount))
    novelty[t] = clamp01(diff * 2.4)
  }

  const sortedNov = [...novelty].sort((a, b) => a - b)
  const novThreshold = Math.max(0.18, percentile(sortedNov, 0.78))
  const transitions: StructuralTransition[] = []

  for (let t = 2; t < secCount - 2; t += 1) {
    const val = novelty[t]!
    if (val < novThreshold) continue
    if (val < novelty[t - 1]! || val < novelty[t + 1]!) continue
    const prev = transitions[transitions.length - 1]
    if (prev && t - prev.timeSec < 4) {
      if (val > prev.novelty) {
        transitions.pop()
      } else {
        continue
      }
    }
    const beforeE = meanSlice(secRms, t - 3, t)
    const afterE = meanSlice(secRms, t, t + 3)
    const delta = afterE - beforeE
    let kind: StructuralTransition['kind'] = 'section_change'
    let reason = 'Mudança harmônica e tímbrica de seção musical'
    if (delta > 0.035 && beforeE < afterE * 0.72) {
      kind = 'drop'
      reason = 'Entrada forte de energia / explosão instrumental ou refrão'
    } else if (delta > 0.018) {
      kind = 'buildup'
      reason = 'Crescimento gradual de dinâmica'
    } else if (delta < -0.025) {
      kind = 'resolution'
      reason = 'Queda de dinâmica / resolução musical'
    } else if (val > 0.4) {
      kind = 'texture_change'
      reason = 'Alteração acentuada de textura sonora'
    }
    transitions.push({
      sample: secToSample(t, sampleRate, totalSamples),
      timeSec: t,
      novelty: round3(val),
      energyDelta: round3(delta),
      kind,
      reason,
    })
  }

  // Detecta repetições estruturais (ex.: refrões repetidos) por diagonais de alta similaridade de chroma
  const repetitions: AcousticAnalysisSnapshot['repetitions'] = []
  const blockLen = 8
  if (secCount >= blockLen * 3) {
    for (let a = 0; a <= secCount - blockLen * 2; a += 4) {
      for (let b = a + blockLen + 4; b <= secCount - blockLen; b += 4) {
        let simSum = 0
        for (let k = 0; k < blockLen; k += 1) {
          simSum += cosineSim(descriptors[a + k]!, descriptors[b + k]!)
        }
        const avgSim = simSum / blockLen
        if (avgSim >= 0.88 && repetitions.length < 12) {
          const overlapsExisting = repetitions.some(
            (r) => Math.abs(r.aStartSec - a) < 6 && Math.abs(r.bStartSec - b) < 6,
          )
          if (!overlapsExisting) {
            repetitions.push({
              aStartSec: a,
              aEndSec: a + blockLen,
              bStartSec: b,
              bEndSec: b + blockLen,
              similarity: round3(avgSim),
            })
          }
        }
      }
    }
  }

  return { noveltyCurve: novelty, transitions, repetitions }
}

/**
 * Executa a análise acústica integral + detecção de atividade vocal musical + estrutura.
 */
export function runAcousticAnalysis(input: {
  pcm: AcousticInputPcm
  alignment: VocalAlignmentResult
}): AcousticAnalysisSnapshot {
  const { pcm, alignment } = input
  const sampleRate = pcm.sampleRate
  const totalSamples = pcm.totalSamplesPerChannel
  const durationSec = totalSamples > 0 ? totalSamples / sampleRate : 0
  const durationMs = sampleToMs(totalSamples, sampleRate)

  if (pcm.mono.length === 0 || totalSamples <= 0) {
    return {
      sampleRate,
      totalSamplesPerChannel: totalSamples,
      durationSec,
      durationMs,
      frameDurationSec: 0.023,
      stemSeparationMode: pcm.stemSeparationMode,
      estimatedBpm: null,
      adaptiveBreathMaxMs: 1400,
      rmsEnvelope: [],
      peakEnvelope: [],
      vocalProbCurve: [],
      harmonicityCurve: [],
      spectralFluxCurve: [],
      noveltyCurve: [],
      energyPerSec0to9: [],
      silences: [],
      lowActivityRegions: [],
      onsets: [],
      beats: [],
      downbeats: [],
      transitions: [],
      repetitions: [],
      sustainedNotes: [],
      breathPauses: [],
      regions: [],
      vocalCoverageRatio: 0,
      bandCoverageRatio: 0,
      wordlessVocalRegionCount: 0,
    }
  }

  const { frames, hopSec } = extractFrames(pcm)
  const n = frames.length
  const rmsArr = frames.map((f) => f.rms)
  const peakArr = frames.map((f) => f.peak)
  const fluxArr = frames.map((f) => f.flux)
  const subBassArr = frames.map((f) => f.subBass)
  const harmArr = frames.map((f) => f.harmonicity)

  const sortedRms = [...rmsArr].sort((a, b) => a - b)
  const sortedFlux = [...fluxArr].sort((a, b) => a - b)
  const rmsP10 = percentile(sortedRms, 0.1)
  const rmsP50 = percentile(sortedRms, 0.5)
  const rmsP85 = percentile(sortedRms, 0.85)
  const silenceFloor = Math.max(0.004, Math.min(rmsP50 * 0.28, rmsP10 * 1.9 + 0.003))
  const lowActivityFloor = Math.max(silenceFloor * 1.5, rmsP50 * 0.48)

  // 1) Silêncios e regiões de baixa atividade
  const collectSpans = (predicate: (i: number) => boolean, minSec: number): TimeSpanSample[] => {
    const out: TimeSpanSample[] = []
    let startIdx = -1
    for (let i = 0; i <= n; i += 1) {
      const ok = i < n && predicate(i)
      if (ok && startIdx < 0) startIdx = i
      else if (!ok && startIdx >= 0) {
        const sSec = round3(startIdx * hopSec)
        const eSec = round3(Math.min(durationSec, i * hopSec))
        if (eSec - sSec >= minSec) {
          out.push({
            startSample: secToSample(sSec, sampleRate, totalSamples),
            endSample: secToSample(eSec, sampleRate, totalSamples),
            startSec: sSec,
            endSec: eSec,
          })
        }
        startIdx = -1
      }
    }
    return out
  }

  const silences = collectSpans((i) => rmsArr[i]! <= silenceFloor, 0.18)
  const lowActivityRegions = collectSpans((i) => rmsArr[i]! <= lowActivityFloor, 0.35)

  // 2) Onsets e transientes (pico local acima de mediana adaptativa)
  const fluxThresh = Math.max(0.004, percentile(sortedFlux, 0.72))
  const maxFlux = Math.max(1e-6, sortedFlux[sortedFlux.length - 1] ?? 1)
  const onsets: AcousticAnalysisSnapshot['onsets'] = []
  for (let i = 2; i < n - 2; i += 1) {
    const v = fluxArr[i]!
    if (v < fluxThresh) continue
    if (v >= fluxArr[i - 1]! && v >= fluxArr[i + 1]!) {
      const localAvg = meanSlice(fluxArr, i - 6, i + 6)
      if (v > localAvg * 1.35) {
        const timeSec = round3(i * hopSec)
        const prev = onsets[onsets.length - 1]
        if (!prev || timeSec - prev.timeSec >= 0.12) {
          onsets.push({
            sample: secToSample(timeSec, sampleRate, totalSamples),
            timeSec,
            strength: round3(clamp01(v / maxFlux)),
          })
        }
      }
    }
  }

  // 3) BPM, batidas, tempos fortes e downbeats
  const { bpm: estimatedBpm, beats, downbeats } = estimateTempoAndBeats(
    fluxArr,
    subBassArr,
    hopSec,
    sampleRate,
    totalSamples,
  )

  // 4) Estrutura musical, novidade e repetições
  const { noveltyCurve, transitions, repetitions } = detectStructureAndRepetitions(
    frames,
    hopSec,
    sampleRate,
    totalSamples,
  )

  // 5) Energia relativa por segundo (0..9)
  const secs = Math.max(1, Math.ceil(durationSec))
  const secSums = new Array<number>(secs).fill(0)
  const secCounts = new Array<number>(secs).fill(0)
  for (let i = 0; i < n; i += 1) {
    const b = Math.min(secs - 1, Math.floor(i * hopSec))
    secSums[b] += rmsArr[i]!
    secCounts[b] += 1
  }
  const secMeans = secSums.map((s, idx) => (secCounts[idx]! > 0 ? s / secCounts[idx]! : 0))
  const secP95 = percentile([...secMeans].sort((a, b) => a - b), 0.95) || 1
  const energyPerSec0to9 = secMeans.map((v) => Math.max(0, Math.min(9, Math.round((v / Math.max(1e-6, secP95)) * 9))))

  // 6) Mapa de atividade vocal específico para música (Seções 9, 10 e 11)
  const phraseCovered = new Float32Array(n)
  for (const phrase of alignment.phrases) {
    const lo = Math.max(0, Math.floor(phrase.startSec / hopSec))
    const hi = Math.min(n - 1, Math.ceil(phrase.endSec / hopSec))
    const weight = Math.max(0.55, Math.min(1, phrase.confidence || 0.8))
    for (let i = lo; i <= hi; i += 1) {
      if (weight > phraseCovered[i]!) phraseCovered[i] = weight
    }
  }

  const hasStems = pcm.stemSeparationMode === 'demucs_stems' || pcm.stemSeparationMode === 'onnx_vocal_stems'
  const hasStereo = pcm.stemSeparationMode === 'stereo_spectral_dsp'
  const stemVocalP90 = hasStems ? percentile(frames.map((f) => f.stemVocalRms).sort((a, b) => a - b), 0.9) : 0

  const rawVocalProb = new Array<number>(n).fill(0)
  const rawChoirProb = new Array<number>(n).fill(0)

  for (let i = 0; i < n; i += 1) {
    const f = frames[i]!
    if (f.rms <= silenceFloor * 0.85) {
      rawVocalProb[i] = 0
      rawChoirProb[i] = 0
      continue
    }

    const vocalBand = f.vocalCore + f.vocalPresence * 0.85
    const tonality = clamp01(1 - f.flatness * 1.45)
    const pitchFactor = clamp01((f.harmonicity - 0.24) / 0.56)
    const bandFactor = clamp01((vocalBand - 0.28) / 0.45)
    // Voz cantada geralmente tem centroide entre 450 Hz e 3400 Hz
    const centroidInVocalRange =
      f.centroidHz >= 380 && f.centroidHz <= 3800
        ? 1 - Math.abs(f.centroidHz - 1450) / 2600
        : 0.15

    // Evidência acústica intrínseca (independente de legenda — pega coral, melismas, oh-oh, vocalizações)
    let acousticVocal =
      0.34 * pitchFactor +
      0.28 * bandFactor +
      0.20 * tonality +
      0.18 * clamp01(centroidInVocalRange)

    if (hasStereo) {
      // Voz principal costuma ser centralizada; sinal difuso apenas de reverberação tem centerRatio baixo e RMS caindo
      const prevRms = i >= 3 ? frames[i - 3]!.rms : f.rms
      const isReverbTail = f.rms < prevRms * 0.55 && f.centerRatio < 0.48 && f.rms < rmsP50 * 0.6
      if (isReverbTail) {
        acousticVocal *= 0.35
      } else {
        const centerBoost = clamp01((f.centerRatio - 0.5) / 0.35)
        acousticVocal = acousticVocal * 0.72 + centerBoost * 0.28
      }
      // Coral verdadeiro em estéreo: energia vocal harmônica concentrada no corpo vocal (260-2400Hz),
      // estéreo amplo (centerRatio ~0.48–0.65 vs voz solo central ~0.80–0.96) E equilíbrio L/R simétrico
      // (diferenciando coral amplo de guitarra solo lateralizada!)
      const wideStereo = clamp01((0.76 - f.centerRatio) / 0.20)
      const stereoBalanced = clamp01((f.lrBalance - 0.65) / 0.20)
      const warmVocalCore = clamp01((f.vocalCore - 0.32) / 0.32)
      const choirCentroidOk = f.centroidHz >= 300 && f.centroidHz <= 2400 ? 1 : 0.25
      rawChoirProb[i] = clamp01(
        wideStereo *
          stereoBalanced *
          warmVocalCore *
          tonality *
          choirCentroidOk *
          (f.rms >= rmsP50 * 0.65 ? 1.2 : 0.6),
      )
      // Coral legítimo sem texto reconhecido AINDA É ATIVIDADE VOCAL (nunca classificar como banda!)
      if (rawChoirProb[i]! >= 0.38 && f.flatness < 0.42) {
        acousticVocal = Math.max(acousticVocal, clamp01(0.58 + rawChoirProb[i]! * 0.32))
      }
    } else {
      // Em mono, coral é inferido por banda vocal larga + alta tonicidade sem picos solitários agudos
      rawChoirProb[i] = clamp01(bandFactor * tonality * (f.rms >= rmsP85 * 0.85 ? 0.55 : 0.25))
    }

    if (hasStems && stemVocalP90 > 0.005) {
      // Nunca trata qualquer energia no stem vocal como prova absoluta: exige tonicidade/banda contra vazamento!
      const stemRel = clamp01(f.stemVocalRms / Math.max(1e-6, f.stemVocalRms + f.stemAccompRms * 0.65))
      const stemAbs = clamp01(f.stemVocalRms / Math.max(0.01, stemVocalP90 * 0.35))
      const bleedGuard = 0.5 + 0.5 * Math.max(pitchFactor, tonality)
      const stemScore = stemRel * stemAbs * bleedGuard
      acousticVocal = stemScore * 0.68 + acousticVocal * 0.32
    }

    // Penaliza explosões puramente percussivas (bateria intensa tem flatness alta e harmonicity baixa)
    if (f.flatness > 0.58 && f.harmonicity < 0.32 && phraseCovered[i]! === 0) {
      acousticVocal *= 0.35
    }

    // Combina evidência acústica com alinhamento de letra (quando disponível)
    const lyricScore = phraseCovered[i]!
    if (lyricScore > 0) {
      rawVocalProb[i] = clamp01(Math.max(acousticVocal, 0.55 * lyricScore + 0.45 * acousticVocal))
    } else {
      rawVocalProb[i] = clamp01(acousticVocal)
    }
  }

  // Suavização temporal (~320 ms) para evitar fragmentação de atividade vocal
  const smoothRadius = Math.max(2, Math.round(0.16 / hopSec))
  const vocalProbCurve = rawVocalProb.map((_, i) => meanSlice(rawVocalProb, i - smoothRadius, i + smoothRadius + 1))
  const choirProbCurve = rawChoirProb.map((_, i) => meanSlice(rawChoirProb, i - smoothRadius, i + smoothRadius + 1))

  // Detecta notas sustentadas e melismas (harmonicity > 0.62 e vocalProb > 0.52 por >= 0.45s)
  const sustainedNotes: SustainedNoteRegion[] = []
  {
    let startIdx = -1
    for (let i = 0; i <= n; i += 1) {
      const ok = i < n && vocalProbCurve[i]! >= 0.52 && harmArr[i]! >= 0.58 && rmsArr[i]! > silenceFloor * 1.4
      if (ok && startIdx < 0) startIdx = i
      else if (!ok && startIdx >= 0) {
        const sSec = round3(startIdx * hopSec)
        const eSec = round3(Math.min(durationSec, i * hopSec))
        if (eSec - sSec >= 0.45) {
          sustainedNotes.push({
            startSample: secToSample(sSec, sampleRate, totalSamples),
            endSample: secToSample(eSec, sampleRate, totalSamples),
            startSec: sSec,
            endSec: eSec,
            harmonicity: round3(meanSlice(harmArr, startIdx, i)),
          })
        }
        startIdx = -1
      }
    }
  }

  // Histerese para evitar piscadas entre canto e banda
  const sortedVp = [...vocalProbCurve].sort((a, b) => a - b)
  const vpP75 = percentile(sortedVp, 0.75)
  // Se não há legendas nem stems e o áudio inteiro tem baixa modulação vocal, eleva o limiar de entrada
  const enterThresh = alignment.hasRecognizedCaptions || hasStems ? 0.52 : Math.max(0.58, Math.min(0.72, vpP75 * 1.05))
  const stayThresh = enterThresh - 0.13

  const vocalFlags = new Array<boolean>(n).fill(false)
  let inVocal = false
  for (let i = 0; i < n; i += 1) {
    const vp = vocalProbCurve[i]!
    const hasLyricAnchor = phraseCovered[i]! >= 0.55
    if (!inVocal) {
      if (hasLyricAnchor || vp >= enterThresh) inVocal = true
    } else {
      if (!hasLyricAnchor && vp < stayThresh) inVocal = false
    }
    vocalFlags[i] = inVocal
  }

  // Limiar adaptativo de respiração vs interlúdio (Seção 9 — baseado no andamento real, não constante universal)
  // Em baladas lentas (~70 BPM), uma respiração/pausa de frase natural dura até ~1.9s; em músicas rápidas (~145 BPM), ~1.1s.
  const beatDurMs = estimatedBpm ? (60_000 / estimatedBpm) : 600
  const adaptiveBreathMaxMs = Math.round(Math.max(1050, Math.min(2300, beatDurMs * 2.2)))
  const adaptiveBreathMaxFrames = Math.max(4, Math.round((adaptiveBreathMaxMs / 1000) / hopSec))

  // Agrupa blocos brutos e identifica respirações internas
  interface RawBlock {
    startFrame: number
    endFrame: number
    isVocal: boolean
  }
  const rawBlocks: RawBlock[] = []
  let bStart = 0
  let bVocal = vocalFlags[0] ?? false
  for (let i = 1; i <= n; i += 1) {
    const cur = i < n ? vocalFlags[i]! : !bVocal
    if (cur !== bVocal) {
      rawBlocks.push({ startFrame: bStart, endFrame: i, isVocal: bVocal })
      bStart = i
      bVocal = cur
    }
  }

  // Registra pausas respiratórias naturais e absorve pausas curtas entre blocos vocais
  const breathPauses: BreathPauseRegion[] = []
  const mergedBlocks: RawBlock[] = []
  for (let i = 0; i < rawBlocks.length; i += 1) {
    const blk = rawBlocks[i]!
    const prev = mergedBlocks[mergedBlocks.length - 1]
    const next = i + 1 < rawBlocks.length ? rawBlocks[i + 1]! : null
    const lenFrames = blk.endFrame - blk.startFrame
    const sSec = round3(blk.startFrame * hopSec)
    const eSec = round3(Math.min(durationSec, blk.endFrame * hopSec))
    const durMs = Math.round((eSec - sSec) * 1000)

    if (!blk.isVocal && prev?.isVocal && next?.isVocal && lenFrames <= adaptiveBreathMaxFrames) {
      // Respiração natural pertence ao contexto da interpretação vocal!
      breathPauses.push({
        startSample: secToSample(sSec, sampleRate, totalSamples),
        endSample: secToSample(eSec, sampleRate, totalSamples),
        startSec: sSec,
        endSec: eSec,
        durationMs: durMs,
        insideVocalContext: true,
      })
      prev.endFrame = blk.endFrame
      continue
    }

    // Absorve micro-ruídos isolados (< 0.45s) sem letra
    const hasPhraseInside = alignment.phrases.some((p) => p.endSec > sSec + 0.05 && p.startSec < eSec - 0.05)
    if (blk.isVocal && !hasPhraseInside && durMs < 450 && prev && !prev.isVocal) {
      prev.endFrame = blk.endFrame
      continue
    }

    if (prev && prev.isVocal === blk.isVocal) {
      prev.endFrame = blk.endFrame
    } else {
      mergedBlocks.push({ ...blk })
    }
  }

  // Classificação detalhada de cada região (subtipo vocal / subtipo banda / solos / coral / vocalização / incerteza)
  const regions: VocalActivityRegion[] = []
  let wordlessVocalRegionCount = 0

  for (let i = 0; i < mergedBlocks.length; i += 1) {
    const blk = mergedBlocks[i]!
    const startSec = round3(blk.startFrame * hopSec)
    const endSec = round3(i === mergedBlocks.length - 1 ? durationSec : Math.min(durationSec, blk.endFrame * hopSec))
    const startSample = i === 0 ? 0 : secToSample(startSec, sampleRate, totalSamples)
    const endSample = i === mergedBlocks.length - 1 ? totalSamples : secToSample(endSec, sampleRate, totalSamples)
    if (endSample <= startSample) continue

    const avgVocal = round3(meanSlice(vocalProbCurve, blk.startFrame, blk.endFrame))
    const avgChoir = round3(meanSlice(choirProbCurve, blk.startFrame, blk.endFrame))
    const avgHarm = round3(meanSlice(harmArr, blk.startFrame, blk.endFrame))
    const avgRms = meanSlice(rmsArr, blk.startFrame, blk.endFrame)
    const avgFlat = meanSlice(frames.map((f) => f.flatness), blk.startFrame, blk.endFrame)
    const avgCenter = meanSlice(frames.map((f) => f.centerRatio), blk.startFrame, blk.endFrame)
    const avgSubBass = meanSlice(frames.map((f) => f.subBass + f.bass), blk.startFrame, blk.endFrame)
    const avgVocalCore = meanSlice(frames.map((f) => f.vocalCore), blk.startFrame, blk.endFrame)
    const avgPresence = meanSlice(frames.map((f) => f.vocalPresence), blk.startFrame, blk.endFrame)
    const avgFlux = meanSlice(fluxArr, blk.startFrame, blk.endFrame)

    const regionPhrases = alignment.phrases.filter((p) => p.endSec > startSec + 0.12 && p.startSec < endSec - 0.12)
    const hasLyrics = regionPhrases.length > 0
    const allVocalizationCues = hasLyrics && regionPhrases.every((p) => p.isVocalizationCue)
    const evidence: string[] = []
    const reviewReasons: string[] = []
    let ambiguous = false

    if (blk.isVocal) {
      const hasWordlessVocal = !hasLyrics || allVocalizationCues
      if (hasWordlessVocal) wordlessVocalRegionCount += 1

      let subtype: VocalSubtype = 'LEAD_VOCAL'
      const vocalizationScore = hasWordlessVocal ? round3(clamp01(avgVocal * 0.8 + avgHarm * 0.2)) : 0.15

      if (hasWordlessVocal) {
        if (avgChoir >= 0.42 && (hasStereo ? avgCenter < 0.65 : avgRms >= rmsP85 * 0.85)) {
          subtype = 'CHOIR_ONLY'
          evidence.push('Energia vocal coletiva sem voz principal isolada (coral / resposta coletiva)')
          reviewReasons.push('Possível coral isolado sem confirmação de cantor principal')
          ambiguous = avgChoir < 0.65
        } else if (avgHarm >= 0.42 || allVocalizationCues) {
          subtype = 'VOCALIZATION'
          evidence.push(
            allVocalizationCues
              ? 'Vocalização / aleluia / melisma identificado na letra e no áudio'
              : 'Atividade vocal harmônica detectada sem palavras reconhecidas (vocalização / melisma)',
          )
          if (!hasLyrics && avgVocal < 0.68) {
            ambiguous = true
            reviewReasons.push('Vocalização sem legenda reconhecida — confirmar intérprete')
          }
        } else {
          subtype = 'UNKNOWN_VOCAL'
          ambiguous = true
          evidence.push('Energia na faixa vocal sem alinhamento de palavras conclusivo')
          reviewReasons.push('Atividade vocal sem palavras identificáveis e confiança moderada')
        }
      } else {
        // Há letra alinhada
        const spokenLike = avgHarm < 0.28 && avgRms < rmsP50 * 0.9 && avgFlat > 0.35
        if (spokenLike) {
          subtype = 'SPOKEN_WORD'
          evidence.push('Fala / declamação com baixa sustentação harmônica')
        } else if (avgChoir >= 0.52 && avgRms >= rmsP85 * 0.85) {
          subtype = 'LEAD_WITH_CHOIR'
          evidence.push('Voz principal alinhada acompanhada por massa vocal ampla (provável coral)')
        } else if (avgChoir >= 0.38 && avgRms >= rmsP50) {
          subtype = 'LEAD_WITH_BACKING_VOCALS'
          evidence.push('Voz principal com prováveis vozes de apoio')
        } else {
          subtype = 'LEAD_VOCAL'
          evidence.push('Voz principal confirmada por alinhamento de frases e energia vocal')
        }
        if (regionPhrases.some((p) => p.divergentFromOfficial)) {
          reviewReasons.push('Divergência parcial entre letra oficial e áudio reconhecido neste trecho')
        }
      }

      if (avgVocal < 0.56 && !hasLyrics) {
        ambiguous = true
        reviewReasons.push('Pontuação de presença vocal próxima do limiar de decisão')
      }

      regions.push({
        startSample,
        endSample,
        startSec,
        endSec,
        type: 'VOCAL',
        subtype,
        vocalScore: avgVocal,
        bandScore: round3(1 - avgVocal),
        choirScore: avgChoir,
        vocalizationScore,
        soloScore: 0,
        probableInstrument: null,
        hasLyrics,
        hasWordlessVocal,
        ambiguous,
        evidence,
        reviewReasons,
      })
    } else {
      // Região predominantemente instrumental (BANDA)
      const dur = endSec - startSec
      const isIntro = i === 0 && startSec < 1
      const isOutro = i === mergedBlocks.length - 1 && durationSec - endSec < 1
      const firstHalfRms = meanSlice(rmsArr, blk.startFrame, Math.floor((blk.startFrame + blk.endFrame) / 2))
      const secondHalfRms = meanSlice(rmsArr, Math.floor((blk.startFrame + blk.endFrame) / 2), blk.endFrame)

      let subtype: BandSubtype = 'INSTRUMENTAL_INTERLUDE'
      let probableInstrument: string | null = null
      let soloScore = 0

      // Detecção criteriosa de solo (nunca inventa instrumento sem evidência espectral clara)
      const hasNeuralStems = pcm.stemSeparationMode === 'demucs_stems'
      const strongPercussive =
        avgVocal < 0.35 &&
        avgFlat > 0.52 &&
        avgFlux > fluxThresh * 1.1 &&
        avgHarm < 0.28 &&
        avgRms > rmsP50 * 0.7
      const strongLeadMelodic =
        !isIntro &&
        !isOutro &&
        dur >= 4 &&
        avgVocal < 0.42 &&
        avgRms >= rmsP50 * 0.85 &&
        avgHarm >= 0.45 &&
        avgFlat < 0.36 &&
        avgVocalCore + avgPresence >= 0.48
      // Exige baixa atividade vocal e baixo núcleo vocal para não confundir voz barítona grave com solo de baixo
      const strongBassLead =
        !isIntro &&
        !isOutro &&
        dur >= 4 &&
        avgVocal < 0.35 &&
        avgVocalCore < 0.42 &&
        avgSubBass >= 0.58 &&
        avgHarm >= 0.4 &&
        avgRms >= rmsP50 * 0.75

      if (isIntro) {
        subtype = 'INSTRUMENTAL_INTRO'
        evidence.push('Abertura instrumental antes da primeira entrada vocal')
      } else if (isOutro) {
        subtype = 'INSTRUMENTAL_OUTRO'
        evidence.push('Encerramento instrumental após a saída do cantor')
      } else if (strongPercussive && dur >= 3.5) {
        subtype = 'DRUM_SOLO'
        probableInstrument = hasNeuralStems ? 'Bateria / percussão' : 'Bateria / percussão (hipótese espectral DSP)'
        if (!hasNeuralStems) ambiguous = true
        soloScore = round3(clamp01(avgFlat * 0.7 + (avgFlux / maxFlux) * 0.5))
        evidence.push('Predominância percussiva de alta energia sem atividade vocal')
      } else if (strongBassLead) {
        subtype = 'BASS_SOLO'
        probableInstrument = hasNeuralStems ? 'Baixo' : 'Baixo (hipótese espectral DSP)'
        if (!hasNeuralStems) ambiguous = true
        soloScore = round3(clamp01(avgSubBass * 0.8 + avgHarm * 0.3))
        evidence.push('Energia tonal concentrada em graves sem voz ativa')
      } else if (strongLeadMelodic) {
        // Distingue guitarra solo vs piano/teclado com cautela — se ambíguo, mantém instrumental genérico
        if (avgPresence >= 0.24 && avgFlux > fluxThresh * 0.75) {
          subtype = 'GUITAR_SOLO'
          probableInstrument = hasNeuralStems ? 'Guitarra (provável)' : 'Guitarra (hipótese espectral DSP)'
          if (!hasNeuralStems) ambiguous = true
          soloScore = round3(clamp01(avgHarm * 0.55 + avgPresence * 1.1))
          evidence.push('Destaque melódico agudo/médio com sustentação tonal sem voz')
        } else if (avgVocalCore >= 0.5 && avgPresence < 0.16 && avgFlat < 0.25) {
          subtype = 'PIANO_SOLO'
          probableInstrument = hasNeuralStems ? 'Piano / teclado (provável)' : 'Piano / teclado (hipótese espectral DSP)'
          if (!hasNeuralStems) ambiguous = true
          soloScore = round3(clamp01(avgHarm * 0.55 + avgVocalCore * 0.6))
          evidence.push('Destaque harmônico médio limpo sem atividade vocal')
        } else {
          subtype = 'INSTRUMENTAL_INTERLUDE'
          soloScore = round3(clamp01(avgHarm * 0.55))
          evidence.push('Interlúdio melódico instrumental (instrumento não identificado com certeza)')
        }
      } else if (secondHalfRms > firstHalfRms * 1.32 && dur >= 3) {
        subtype = 'INSTRUMENTAL_BUILDUP'
        evidence.push('Crescimento progressivo de intensidade instrumental')
      } else if (avgRms <= lowActivityFloor * 1.15) {
        subtype = 'INSTRUMENTAL_BREAK'
        evidence.push('Pausa / redução instrumental acentuada')
      } else {
        subtype = 'INSTRUMENTAL_INTERLUDE'
        evidence.push('Interlúdio instrumental sem atividade vocal relevante')
      }

      // Se a pontuação vocal ficou quase no limiar dentro de um trecho de banda, sinaliza para revisão
      if (avgVocal >= enterThresh - 0.1 && dur >= 3) {
        ambiguous = true
        reviewReasons.push('Possível atividade vocal sutil ou vocalização de fundo neste trecho instrumental')
      }

      regions.push({
        startSample,
        endSample,
        startSec,
        endSec,
        type: 'BAND',
        subtype,
        vocalScore: avgVocal,
        bandScore: round3(1 - avgVocal),
        choirScore: avgChoir,
        vocalizationScore: 0,
        soloScore,
        probableInstrument,
        hasLyrics: false,
        hasWordlessVocal: false,
        ambiguous,
        evidence,
        reviewReasons,
      })
    }
  }

  // Garante cobertura exata de [0, totalSamples] nas regiões
  if (regions.length === 0) {
    regions.push({
      startSample: 0,
      endSample: totalSamples,
      startSec: 0,
      endSec: round3(durationSec),
      type: 'BAND',
      subtype: 'UNKNOWN_INSTRUMENTAL',
      vocalScore: 0,
      bandScore: 1,
      choirScore: 0,
      vocalizationScore: 0,
      soloScore: 0,
      probableInstrument: null,
      hasLyrics: false,
      hasWordlessVocal: false,
      ambiguous: false,
      evidence: ['Áudio sem atividade vocal detectada'],
      reviewReasons: [],
    })
  } else {
    regions[0]!.startSample = 0
    regions[0]!.startSec = 0
    regions[regions.length - 1]!.endSample = totalSamples
    regions[regions.length - 1]!.endSec = round3(durationSec)
  }

  let vocalSamples = 0
  for (const r of regions) {
    if (r.type === 'VOCAL') vocalSamples += r.endSample - r.startSample
  }
  const vocalCoverageRatio = totalSamples > 0 ? round3(vocalSamples / totalSamples) : 0
  const bandCoverageRatio = round3(Math.max(0, 1 - vocalCoverageRatio))

  return {
    sampleRate,
    totalSamplesPerChannel: totalSamples,
    durationSec: round3(durationSec),
    durationMs,
    frameDurationSec: round3(hopSec),
    stemSeparationMode: pcm.stemSeparationMode,
    estimatedBpm,
    adaptiveBreathMaxMs,
    rmsEnvelope: rmsArr.map((v) => round3(v)),
    peakEnvelope: peakArr.map((v) => round3(v)),
    vocalProbCurve: vocalProbCurve.map((v) => round3(v)),
    harmonicityCurve: harmArr.map((v) => round3(v)),
    spectralFluxCurve: fluxArr.map((v) => round3(v)),
    noveltyCurve: noveltyCurve.map((v) => round3(v)),
    energyPerSec0to9,
    silences,
    lowActivityRegions,
    onsets,
    beats,
    downbeats,
    transitions,
    repetitions,
    sustainedNotes,
    breathPauses,
    regions,
    vocalCoverageRatio,
    bandCoverageRatio,
    wordlessVocalRegionCount,
  }
}

export function formatSampleTime(sample: number, sampleRate: number): string {
  const sec = sampleToSec(sample, sampleRate)
  const m = Math.floor(sec / 60)
  const s = sec - m * 60
  return `${String(m).padStart(2, '0')}:${s.toFixed(2).padStart(5, '0')}`
}
