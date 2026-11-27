import { runAcousticAnalysis, type AcousticInputPcm } from './acousticEngine'
import { buildVocalAlignment } from './lyricAlignmentEngine'
import { optimizeSegmentation } from './segmentationOptimizer'
import { defaultMusicAnalysisConfig, type MusicSegmentType } from './types'
import type { MusicCaption } from '../musicAnalysis'

/**
 * Harness de Benchmark e Qualidade Musical (Seção 31).
 *
 * Gera referências acústicas sintéticas controladas representando os gêneros do Atlas
 * (Gospel, Worship, Country Gospel, Country, Rock, Pop, Balada, Acústico, Coral, Show ao Vivo)
 * e mede métricas objetivas contra marcações de referência:
 * - Precisão, Recall e F1 da atividade vocal
 * - Falsos instrumentais e falsos vocais
 * - Erro temporal médio de limites
 * - Frases interrompidas e cortes forçados
 * - Conformidade 100% com invariantes determinísticas (<= 30s, cobertura integral, 0 lacunas/sobreposições)
 */

export interface GroundTruthSpan {
  startSec: number
  endSec: number
  type: MusicSegmentType
  isChoir?: boolean
  isSolo?: boolean
  lyricText?: string
}

export interface BenchmarkTrackSpec {
  id: string
  genre: string
  durationSec: number
  bpm: number
  spans: GroundTruthSpan[]
}

export interface BenchmarkMetrics {
  trackId: string
  genre: string
  vocalPrecision: number
  vocalRecall: number
  vocalF1: number
  falseBandCount: number
  falseVocalCount: number
  meanBoundaryErrorMs: number
  interruptedPhraseCount: number
  forcedBoundaryCount: number
  meanDistanceToTargetMs: number
  allDeterministicInvariantsValid: boolean
  maxSegmentMs: number
  segmentCount: number
  processingMs: number
}

/** Sintetiza áudio PCM estéreo realista por camada (voz harmônica central, coral largo, guitarra/bateria). */
export function synthesizeBenchmarkPcm(spec: BenchmarkTrackSpec, sampleRate = 16_000): {
  pcm: AcousticInputPcm
  captions: MusicCaption[]
} {
  const totalSamples = Math.round(spec.durationSec * sampleRate)
  const left = new Float32Array(totalSamples)
  const right = new Float32Array(totalSamples)
  const mono = new Float32Array(totalSamples)
  const captions: MusicCaption[] = []

  const beatPeriod = 60 / spec.bpm
  let seed = 1337
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return (seed / 0xffffffff) * 2 - 1
  }

  for (const span of spec.spans) {
    const s0 = Math.max(0, Math.round(span.startSec * sampleRate))
    const s1 = Math.min(totalSamples, Math.round(span.endSec * sampleRate))
    if (span.lyricText) {
      captions.push({ start: span.startSec, end: span.endSec, text: span.lyricText })
    }
    for (let i = s0; i < s1; i += 1) {
      const t = i / sampleRate
      const beatPhase = (t % beatPeriod) / beatPeriod
      // Base rítmica (bumbo + acompanhamento baixo em estéreo)
      const kick = beatPhase < 0.08 ? Math.sin(2 * Math.PI * 65 * t) * Math.exp(-beatPhase * 35) * 0.25 : 0
      const padL = Math.sin(2 * Math.PI * 196 * t) * 0.1
      const padR = Math.sin(2 * Math.PI * 246.94 * t + 0.7) * 0.1

      let lVal = kick + padL
      let rVal = kick + padR

      if (span.type === 'VOCAL') {
        if (span.isChoir) {
          // Coral largo em estéreo (harmônicos distribuídos L/R)
          const f0 = 330 + 6 * Math.sin(2 * Math.PI * 4.5 * t)
          const choirL = (Math.sin(2 * Math.PI * f0 * t) + 0.5 * Math.sin(2 * Math.PI * f0 * 2 * t)) * 0.34
          const choirR = (Math.sin(2 * Math.PI * (f0 * 1.25) * t + 1.1) + 0.5 * Math.sin(2 * Math.PI * f0 * 2.5 * t)) * 0.34
          lVal += choirL
          rVal += choirR
        } else {
          // Voz principal centralizada com formantes harmônicos + vibrato
          const f0 = 260 + 25 * Math.sin(2 * Math.PI * 0.6 * t) + 5 * Math.sin(2 * Math.PI * 5.2 * t)
          const voice =
            (0.42 * Math.sin(2 * Math.PI * f0 * t) +
              0.24 * Math.sin(2 * Math.PI * f0 * 2 * t) +
              0.16 * Math.sin(2 * Math.PI * f0 * 3 * t) +
              0.1 * Math.sin(2 * Math.PI * f0 * 4 * t)) *
            0.55
          lVal += voice
          rVal += voice
        }
      } else if (span.isSolo) {
        // Solo de guitarra/instrumento em estéreo lateralizado com brilho
        const leadFreq = 587 + 120 * Math.sin(2 * Math.PI * 1.3 * t)
        const guitar = (0.32 * Math.sin(2 * Math.PI * leadFreq * t) + 0.22 * Math.sin(2 * Math.PI * leadFreq * 2 * t)) * 0.5
        lVal += guitar * 0.85
        rVal += guitar * 0.25 + rand() * 0.04
      } else {
        // Banda instrumental (bateria/ruído percussivo + base estéreo larga sem voz central)
        const snare = beatPhase > 0.48 && beatPhase < 0.56 ? rand() * 0.22 : 0
        lVal += snare + Math.sin(2 * Math.PI * 146.8 * t) * 0.14
        rVal += snare * 0.7 + Math.sin(2 * Math.PI * 220 * t + 1.4) * 0.14
      }

      left[i] = Math.max(-1, Math.min(1, lVal))
      right[i] = Math.max(-1, Math.min(1, rVal))
      mono[i] = (left[i]! + right[i]!) * 0.5
    }
  }

  return {
    pcm: {
      sampleRate,
      channels: 2,
      totalSamplesPerChannel: totalSamples,
      mono,
      left,
      right,
      analysisSampleRate: sampleRate,
      stemSeparationMode: 'stereo_spectral_dsp',
    },
    captions,
  }
}

export const ATLAS_GENRE_BENCHMARK_SUITE: BenchmarkTrackSpec[] = [
  {
    id: 'gospel-worship',
    genre: 'Gospel / Worship',
    durationSec: 78,
    bpm: 74,
    spans: [
      { startSec: 0, endSec: 12, type: 'BAND' },
      { startSec: 12, endSec: 22, type: 'VOCAL', lyricText: 'Quando a luz acende no altar' },
      { startSec: 22.5, endSec: 34, type: 'VOCAL', lyricText: 'Toda a igreja canta sem parar' },
      { startSec: 34, endSec: 46, type: 'VOCAL', isChoir: true }, // coral sem texto
      { startSec: 46, endSec: 55, type: 'BAND', isSolo: true },
      { startSec: 55, endSec: 69, type: 'VOCAL', lyricText: 'Santo é o nome que nos sustenta' },
      { startSec: 69, endSec: 78, type: 'BAND' },
    ],
  },
  {
    id: 'country-gospel',
    genre: 'Country Gospel',
    durationSec: 64,
    bpm: 98,
    spans: [
      { startSec: 0, endSec: 9, type: 'BAND' },
      { startSec: 9, endSec: 24, type: 'VOCAL', lyricText: 'Na estrada de terra eu sigo em paz' },
      { startSec: 24.5, endSec: 39, type: 'VOCAL', lyricText: 'Com o violão no peito eu volto atrás jamais' },
      { startSec: 39, endSec: 48, type: 'BAND', isSolo: true },
      { startSec: 48, endSec: 58, type: 'VOCAL', lyricText: 'A graça me encontra ao amanhecer' },
      { startSec: 58, endSec: 64, type: 'BAND' },
    ],
  },
  {
    id: 'rock-pop-live',
    genre: 'Rock / Show ao vivo',
    durationSec: 68,
    bpm: 128,
    spans: [
      { startSec: 0, endSec: 10, type: 'BAND' },
      { startSec: 10, endSec: 23, type: 'VOCAL', lyricText: 'O palco acende e o som vai explodir' },
      { startSec: 23.4, endSec: 36, type: 'VOCAL', lyricText: 'Cada batida faz a multidão subir' },
      { startSec: 36, endSec: 47, type: 'BAND', isSolo: true },
      { startSec: 47, endSec: 60, type: 'VOCAL', lyricText: 'Ninguém fica parado nessa noite inteira' },
      { startSec: 60, endSec: 68, type: 'BAND' },
    ],
  },
  {
    id: 'pure-instrumental',
    genre: 'Instrumental Acústico',
    durationSec: 52,
    bpm: 92,
    spans: [
      { startSec: 0, endSec: 20, type: 'BAND' },
      { startSec: 20, endSec: 36, type: 'BAND', isSolo: true },
      { startSec: 36, endSec: 52, type: 'BAND' },
    ],
  },
]

export function evaluateBenchmarkTrack(spec: BenchmarkTrackSpec): BenchmarkMetrics {
  const t0 = performance.now()
  const { pcm, captions } = synthesizeBenchmarkPcm(spec)
  const config = defaultMusicAnalysisConfig()
  const alignment = buildVocalAlignment({
    durationSec: spec.durationSec,
    sampleRate: pcm.sampleRate,
    totalSamples: pcm.totalSamplesPerChannel,
    captions,
  })
  const acoustic = runAcousticAnalysis({ pcm, alignment })
  const { segments, validation } = optimizeSegmentation({ acoustic, alignment, config })
  const processingMs = Math.round(performance.now() - t0)

  // Avalia precisão/recall/F1 em grade de 100ms
  let tp = 0
  let fp = 0
  let fn = 0
  const steps = Math.floor(spec.durationSec * 10)
  for (let s = 0; s < steps; s += 1) {
    const t = s / 10 + 0.05
    const gt = spec.spans.find((sp) => t >= sp.startSec && t < sp.endSec)?.type ?? 'BAND'
    const pred = segments.find((seg) => t * 1000 >= seg.startMs && t * 1000 < seg.endMs)?.type ?? 'BAND'
    if (gt === 'VOCAL' && pred === 'VOCAL') tp += 1
    else if (gt === 'BAND' && pred === 'VOCAL') fp += 1
    else if (gt === 'VOCAL' && pred === 'BAND') fn += 1
  }

  const precision = tp + fp > 0 ? tp / (tp + fp) : 1
  const recall = tp + fn > 0 ? tp / (tp + fn) : 1
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 1

  let falseBandCount = 0
  let falseVocalCount = 0
  for (const seg of segments) {
    const mid = (seg.startMs + seg.endMs) / 2000
    const gt = spec.spans.find((sp) => mid >= sp.startSec && mid < sp.endSec)?.type ?? 'BAND'
    if (gt === 'VOCAL' && seg.type === 'BAND') falseBandCount += 1
    if (gt === 'BAND' && seg.type === 'VOCAL') falseVocalCount += 1
  }

  // Erro de fronteira para transições verdadeiras canto <-> banda
  const gtTransitions: number[] = []
  for (let i = 1; i < spec.spans.length; i += 1) {
    if (spec.spans[i]!.type !== spec.spans[i - 1]!.type) {
      gtTransitions.push(spec.spans[i]!.startSec * 1000)
    }
  }
  const predBounds = segments.map((s) => s.startMs).concat([segments[segments.length - 1]?.endMs ?? 0])
  const errSum = gtTransitions.reduce((acc, target) => {
    const nearest = predBounds.reduce((best, b) => Math.min(best, Math.abs(b - target)), Number.POSITIVE_INFINITY)
    return acc + nearest
  }, 0)
  const meanBoundaryErrorMs = gtTransitions.length > 0 ? Math.round(errSum / gtTransitions.length) : 0

  // Conta frases interrompidas no meio
  let interruptedPhraseCount = 0
  for (let i = 1; i < segments.length; i += 1) {
    const boundaryMs = segments[i]!.startMs
    const cutsPhrase = alignment.phrases.some(
      (p) => boundaryMs > p.startSec * 1000 + 180 && boundaryMs < p.endSec * 1000 - 180,
    )
    if (cutsPhrase) interruptedPhraseCount += 1
  }

  const meanDistanceToTargetMs =
    segments.length > 0
      ? Math.round(segments.reduce((sum, s) => sum + Math.abs(s.durationMs - config.targetDurationMs), 0) / segments.length)
      : 0

  return {
    trackId: spec.id,
    genre: spec.genre,
    vocalPrecision: Math.round(precision * 1000) / 1000,
    vocalRecall: Math.round(recall * 1000) / 1000,
    vocalF1: Math.round(f1 * 1000) / 1000,
    falseBandCount,
    falseVocalCount,
    meanBoundaryErrorMs,
    interruptedPhraseCount,
    forcedBoundaryCount: validation.forcedBoundaryCount,
    meanDistanceToTargetMs,
    allDeterministicInvariantsValid:
      validation.status !== 'INVALID' &&
      validation.fullCoverage &&
      !validation.hasGaps &&
      !validation.hasOverlaps &&
      validation.allSegmentsWithinLimit,
    maxSegmentMs: validation.maxObservedDurationMs,
    segmentCount: segments.length,
    processingMs,
  }
}
