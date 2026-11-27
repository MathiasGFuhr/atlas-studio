import { describe, expect, it } from 'vitest'
import {
  ABSOLUTE_MAX_SEGMENT_MS,
  defaultMusicAnalysisConfig,
  maxSegmentSamples,
  msToSample,
  sampleToMs,
  secToSample,
  type IntelligentSegment,
} from './types'
import { runAcousticAnalysis, type AcousticInputPcm } from './acousticEngine'
import { buildVocalAlignment, sanitizeMusicCaptions } from './lyricAlignmentEngine'
import {
  composeMusicalStudy,
  parseAntigravityMusicalResponse,
  PERMANENT_MUSICAL_DIRECTOR_PROMPT,
} from './musicalIntelligencePrompt'
import {
  optimizeSegmentation,
  reanalyzeSingleSegmentLocal,
} from './segmentationOptimizer'
import {
  enforceAndValidateSegments,
  mergeAdjacentSegmentsValidated,
  splitSegmentValidated,
  validateSegmentsDeterministic,
} from './deterministicValidator'
import { resolveLipSyncRouting } from './lipSyncRouter'
import {
  ATLAS_GENRE_BENCHMARK_SUITE,
  evaluateBenchmarkTrack,
  synthesizeBenchmarkPcm,
  type BenchmarkTrackSpec,
} from './benchmark'

/** Helper: cria segmento sintético rápido para testes de propriedades e validador. */
function makeSegment(
  index: number,
  startSample: number,
  endSample: number,
  sampleRate: number,
  overrides?: Partial<IntelligentSegment>,
): IntelligentSegment {
  const startMs = sampleToMs(startSample, sampleRate)
  const endMs = sampleToMs(endSample, sampleRate)
  const type = overrides?.type ?? 'VOCAL'
  const subtype = overrides?.subtype ?? (type === 'VOCAL' ? 'LEAD_VOCAL' : 'INSTRUMENTAL_INTERLUDE')
  const requiresReview = overrides?.requiresReview ?? false
  return {
    id: overrides?.id ?? `seg-${index}`,
    index,
    startSample,
    endSample,
    startMs,
    endMs,
    durationMs: Math.max(0, endMs - startMs),
    type,
    subtype,
    section: overrides?.section ?? (type === 'VOCAL' ? 'Verso' : 'Instrumental'),
    label: overrides?.label ?? (type === 'VOCAL' ? `Canto ${index}` : `Banda ${index}`),
    lyrics: overrides?.lyrics ?? '',
    probableInstrument: overrides?.probableInstrument ?? null,
    cutReason: overrides?.cutReason ?? 'Limite musical natural.',
    classificationEvidence: overrides?.classificationEvidence ?? ['Evidência sintética de classificação.'],
    boundaryEvidence: overrides?.boundaryEvidence ?? ['Evidência sintética de teste.'],
    forcedBoundary: overrides?.forcedBoundary ?? false,
    forcedBoundaryReason: overrides?.forcedBoundaryReason ?? null,
    requiresReview,
    reviewReasons: overrides?.reviewReasons ?? (requiresReview ? ['Revisão manual solicitada.'] : []),
    lipSync:
      overrides?.lipSync ??
      resolveLipSyncRouting({ type, subtype, requiresReview, prepareLipSync: true }),
    confidence: overrides?.confidence ?? {
      overall: 0.85,
      vocalPresence: type === 'VOCAL' ? 0.9 : 0.1,
      vocalAbsence: type === 'BAND' ? 0.9 : 0.1,
      instrumentalClassification: type === 'BAND' ? 0.9 : 0.2,
      lyricAlignment: type === 'VOCAL' ? 0.8 : null,
      soloIdentification: null,
      boundaryPrecision: 0.85,
      performerClassification: 0.85,
      calibratedAsProbability: false,
    },
    manualOverride: overrides?.manualOverride ?? false,
    autoClassificationSnapshot: overrides?.autoClassificationSnapshot ?? null,
  }
}

/** Sintetiza áudio PCM puro (silêncio, percussão pura ou voz+guitarra). */
function buildCustomPcm(
  durationSec: number,
  sampleRate: number,
  generator: (t: number, i: number) => { l: number; r: number },
): AcousticInputPcm {
  const total = Math.round(durationSec * sampleRate)
  const left = new Float32Array(total)
  const right = new Float32Array(total)
  const mono = new Float32Array(total)
  for (let i = 0; i < total; i += 1) {
    const { l, r } = generator(i / sampleRate, i)
    left[i] = Math.max(-1, Math.min(1, l))
    right[i] = Math.max(-1, Math.min(1, r))
    mono[i] = (left[i]! + right[i]!) * 0.5
  }
  return {
    sampleRate,
    channels: 2,
    totalSamplesPerChannel: total,
    mono,
    left,
    right,
    analysisSampleRate: sampleRate,
    stemSeparationMode: 'stereo_spectral_dsp',
  }
}

function assertAllDeterministicInvariants(
  segments: IntelligentSegment[],
  sampleRate: number,
  totalSamples: number,
) {
  const maxSamples = maxSegmentSamples(sampleRate, ABSOLUTE_MAX_SEGMENT_MS)
  const validation = validateSegmentsDeterministic(segments, {
    sampleRate,
    totalSamplesPerChannel: totalSamples,
    prepareLipSync: true,
  })
  expect(validation.status).not.toBe('INVALID')
  expect(validation.errors).toEqual([])
  expect(validation.fullCoverage).toBe(true)
  expect(validation.hasGaps).toBe(false)
  expect(validation.hasOverlaps).toBe(false)
  expect(validation.allSegmentsWithinLimit).toBe(true)
  expect(segments.length).toBeGreaterThan(0)
  expect(segments[0]!.startSample).toBe(0)
  expect(segments[segments.length - 1]!.endSample).toBe(totalSamples)

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i]!
    expect(Number.isInteger(seg.startSample)).toBe(true)
    expect(Number.isInteger(seg.endSample)).toBe(true)
    expect(seg.endSample).toBeGreaterThan(seg.startSample)
    expect(seg.endSample - seg.startSample).toBeLessThanOrEqual(maxSamples)
    expect(seg.durationMs).toBeLessThanOrEqual(ABSOLUTE_MAX_SEGMENT_MS)
    if (i > 0) {
      expect(seg.startSample).toBe(segments[i - 1]!.endSample)
    }
    if (seg.type === 'BAND' || seg.subtype === 'CHOIR_ONLY' || seg.requiresReview) {
      expect(seg.lipSync.eligible).toBe(false)
    }
  }
}

describe('Motor de Inteligência Musical — Invariantes Determinísticas & Property Tests (Seção 30)', () => {
  it('garante invariantes absolutas para todas as durações críticas (1s até >10 min)', () => {
    const sampleRate = 44_100
    const criticalDurationsSec = [
      1.0,
      29.999,
      30.0,
      30.001,
      59.999,
      60.0,
      60.001,
      180.0,
      300.0,
      600.0,
      725.5, // > 10 minutos (12m05s)
    ]

    for (const durSec of criticalDurationsSec) {
      const totalSamples = Math.round(durSec * sampleRate)
      // Simula uma proposta bruta propositalmente inválida (um único bloco gigante)
      const raw = [makeSegment(1, 0, totalSamples, sampleRate, { type: 'VOCAL', subtype: 'LEAD_VOCAL' })]
      const { segments, validation } = enforceAndValidateSegments(raw, {
        sampleRate,
        totalSamplesPerChannel: totalSamples,
        prepareLipSync: true,
      })

      assertAllDeterministicInvariants(segments, sampleRate, totalSamples)
      expect(validation.maxObservedDurationMs).toBeLessThanOrEqual(30_000)
      if (durSec <= 30.0) {
        expect(segments.length).toBe(1)
      } else {
        expect(segments.length).toBeGreaterThanOrEqual(Math.ceil(durSec / 30))
      }
    }
  })

  it('property-based: 25 sequências aleatórias com lacunas, sobreposições, IDs duplicados e cortes >30s são corrigidas deterministicamente', () => {
    const sampleRates = [16_000, 22_050, 44_100, 48_000]
    let seed = 424242
    const nextRand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      return seed / 0xffffffff
    }

    for (let run = 0; run < 25; run += 1) {
      const sr = sampleRates[run % sampleRates.length]!
      const durSec = 12 + nextRand() * 260
      const totalSamples = Math.round(durSec * sr)
      const rawCount = 1 + Math.floor(nextRand() * 14)
      const raw: IntelligentSegment[] = []

      for (let i = 0; i < rawCount; i += 1) {
        const s = Math.floor(nextRand() * Math.max(1, totalSamples - sr))
        // Propositalmente permite blocos de 1s até 55s (ultrapassando 30s!) + sobreposições + IDs repetidos
        const len = Math.max(Math.round(sr * 0.5), Math.floor((1 + nextRand() * 54) * sr))
        const e = Math.min(totalSamples, s + len)
        if (e <= s) continue
        const isVocal = nextRand() > 0.4
        const isChoir = isVocal && nextRand() > 0.75
        raw.push(
          makeSegment(i + 1, s, e, sr, {
            id: i % 3 === 0 ? 'dup-id' : `r-${i}`,
            type: isVocal ? 'VOCAL' : 'BAND',
            subtype: isVocal ? (isChoir ? 'CHOIR_ONLY' : 'LEAD_VOCAL') : 'INSTRUMENTAL_INTERLUDE',
            requiresReview: nextRand() > 0.85,
          }),
        )
      }

      const { segments } = enforceAndValidateSegments(raw, {
        sampleRate: sr,
        totalSamplesPerChannel: totalSamples,
        prepareLipSync: true,
      })

      assertAllDeterministicInvariants(segments, sr, totalSamples)
    }
  })

  it('rejeita união manual quando o resultado ultrapassaria 30.000 ms e aprova quando <= 30.000 ms', () => {
    const sr = 44_100
    const total = secToSample(45, sr)
    const segs = [
      makeSegment(1, 0, secToSample(18, sr), sr),
      makeSegment(2, secToSample(18, sr), secToSample(34, sr), sr), // 18 + 16 = 34s (> 30s!)
      makeSegment(3, secToSample(34, sr), total, sr), // 16 + 11 = 27s (<= 30s!)
    ]
    const ctx = { sampleRate: sr, totalSamplesPerChannel: total, prepareLipSync: true }

    const rejected = mergeAdjacentSegmentsValidated(segs, 0, ctx)
    expect(rejected.ok).toBe(false)
    if (!rejected.ok) {
      expect(rejected.error).toMatch(/30/)
    }

    const accepted = mergeAdjacentSegmentsValidated(segs, 1, ctx)
    expect(accepted.ok).toBe(true)
    if (accepted.ok) {
      expect(accepted.segments.length).toBe(2)
      assertAllDeterministicInvariants(accepted.segments, sr, total)
    }

    const split = splitSegmentValidated(segs, segs[0]!.id, secToSample(9, sr), ctx)
    expect(split.ok).toBe(true)
    if (split.ok) {
      expect(split.segments.length).toBe(4)
      assertAllDeterministicInvariants(split.segments, sr, total)
    }
  })
})

describe('Motor de Inteligência Musical — 9 Casos Comportamentais da Seção 16 (Casos A–I)', () => {
  it('Caso A: introdução instrumental de 12s + canto -> intro permanece BAND (~12s), não é forçada a 25s', () => {
    const spec: BenchmarkTrackSpec = {
      id: 'case-a',
      genre: 'Gospel',
      durationSec: 36,
      bpm: 84,
      spans: [
        { startSec: 0, endSec: 12, type: 'BAND' },
        { startSec: 12, endSec: 24, type: 'VOCAL', lyricText: 'Quando a noite cai eu olho para o céu' },
        { startSec: 24.4, endSec: 36, type: 'VOCAL', lyricText: 'E o teu amor sustenta o meu coração' },
      ],
    }
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: spec.durationSec,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })

    assertAllDeterministicInvariants(segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
    const first = segments[0]!
    expect(first.type).toBe('BAND')
    expect(first.durationMs).toBeGreaterThanOrEqual(10_000)
    expect(first.durationMs).toBeLessThanOrEqual(14_000)
    expect(segments.some((s) => s.type === 'VOCAL')).toBe(true)
  })

  it('Caso B: frase vocal terminando em 23s -> prefere fronteira natural (~23s) em vez de cortar em 25s', () => {
    const spec: BenchmarkTrackSpec = {
      id: 'case-b',
      genre: 'Pop',
      durationSec: 46,
      bpm: 96,
      spans: [
        { startSec: 0, endSec: 11, type: 'VOCAL', lyricText: 'Primeira estrofe inteira no compasso' },
        { startSec: 11.4, endSec: 23, type: 'VOCAL', lyricText: 'Segunda estrofe resolve com clareza aqui' },
        { startSec: 23.6, endSec: 35, type: 'VOCAL', lyricText: 'Refrão começa forte logo em seguida' },
        { startSec: 35.4, endSec: 46, type: 'VOCAL', lyricText: 'E fecha a música com resolução natural' },
      ],
    }
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: spec.durationSec,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })

    assertAllDeterministicInvariants(segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
    // Deve cortar próximo da pausa natural de 23.3s, NÃO no meio da frase de 23.6–35s em 25s!
    const cutsAround23 = segments.some((s) => Math.abs(s.endMs - 23_300) <= 900)
    expect(cutsAround23).toBe(true)
  })

  it('Caso C: frase vocal contínua > 30s (38s) -> divide deterministicamente <= 30s e registra forcedBoundary', () => {
    const spec: BenchmarkTrackSpec = {
      id: 'case-c',
      genre: 'Worship',
      durationSec: 38,
      bpm: 72,
      spans: [
        {
          startSec: 0,
          endSec: 38,
          type: 'VOCAL',
          lyricText: 'Uma frase cantada muito longa e contínua sem nenhuma pausa longa por trinta e oito segundos seguidos',
        },
      ],
    }
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: spec.durationSec,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })

    assertAllDeterministicInvariants(segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
    expect(segments.length).toBeGreaterThanOrEqual(2)
    expect(segments.every((s) => s.durationMs <= 30_000)).toBe(true)
    expect(segments.some((s) => s.forcedBoundary)).toBe(true)
  })

  it('Caso D: solo instrumental de 7s entre trechos cantados -> gera segmento independente BAND', () => {
    const spec: BenchmarkTrackSpec = {
      id: 'case-d',
      genre: 'Rock',
      durationSec: 44,
      bpm: 118,
      spans: [
        { startSec: 0, endSec: 18, type: 'VOCAL', lyricText: 'Verso inicial cheio de energia antes do solo' },
        { startSec: 18, endSec: 25, type: 'BAND', isSolo: true },
        { startSec: 25, endSec: 44, type: 'VOCAL', lyricText: 'Refrão volta com toda força depois do solo' },
      ],
    }
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: spec.durationSec,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })

    assertAllDeterministicInvariants(segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
    const bandMid = segments.find((s) => s.type === 'BAND' && s.startMs >= 16_000 && s.endMs <= 27_000)
    expect(bandMid).toBeDefined()
    expect(bandMid!.durationMs).toBeLessThanOrEqual(10_500)
    expect(bandMid!.lipSync.eligible).toBe(false)
  })

  it('Caso E: respiração curta (500ms) dentro do canto -> NÃO separa em Canto/Banda/Canto', () => {
    const spec: BenchmarkTrackSpec = {
      id: 'case-e',
      genre: 'Balada',
      durationSec: 20,
      bpm: 80,
      spans: [
        { startSec: 0, endSec: 9.5, type: 'VOCAL', lyricText: 'Canto a primeira metade da frase' },
        { startSec: 9.5, endSec: 10.0, type: 'BAND' }, // pausa respiratória de 500ms!
        { startSec: 10.0, endSec: 20, type: 'VOCAL', lyricText: 'E continuo imediatamente após respirar' },
      ],
    }
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: spec.durationSec,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })

    assertAllDeterministicInvariants(segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
    // Não deve criar um segmento BAND minúsculo de 500ms no meio!
    const fakeBand = segments.find((s) => s.type === 'BAND' && s.startMs > 7_000 && s.endMs < 13_000)
    expect(fakeBand).toBeUndefined()
  })

  it('Caso F: coral/vocalização de 15s sem legenda -> classificado VOCAL (não BAND) e CHOIR_ONLY bloqueado no LipSync do cantor principal', () => {
    const spec: BenchmarkTrackSpec = {
      id: 'case-f',
      genre: 'Coral / Gospel',
      durationSec: 40,
      bpm: 76,
      spans: [
        { startSec: 0, endSec: 10, type: 'BAND' },
        { startSec: 10, endSec: 25, type: 'VOCAL', isChoir: true }, // sem lyricText!
        { startSec: 25, endSec: 40, type: 'VOCAL', lyricText: 'Cantor principal retorna no refrão final' },
      ],
    }
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: spec.durationSec,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })

    assertAllDeterministicInvariants(segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
    const choirSeg = segments.find((s) => s.startMs <= 18_000 && s.endMs >= 18_000)
    expect(choirSeg).toBeDefined()
    expect(choirSeg!.type).toBe('VOCAL')
    // Teste direto do roteador LipSync para CHOIR_ONLY
    const choirRoute = resolveLipSyncRouting({
      type: 'VOCAL',
      subtype: 'CHOIR_ONLY',
      requiresReview: false,
      prepareLipSync: true,
    })
    expect(choirRoute.eligible).toBe(false)
    expect(choirRoute.target).toBe('CHOIR_SCENE')
  })

  it('Caso G: encerramento instrumental após o canto -> separado como BAND (INSTRUMENTAL_OUTRO)', () => {
    const spec: BenchmarkTrackSpec = {
      id: 'case-g',
      genre: 'Country',
      durationSec: 34,
      bpm: 94,
      spans: [
        { startSec: 0, endSec: 20, type: 'VOCAL', lyricText: 'Último refrão da canção inteira cantada' },
        { startSec: 20, endSec: 34, type: 'BAND' },
      ],
    }
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: spec.durationSec,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })

    assertAllDeterministicInvariants(segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
    const last = segments[segments.length - 1]!
    expect(last.type).toBe('BAND')
    expect(last.subtype).toBe('INSTRUMENTAL_OUTRO')
  })

  it('Caso H: música 100% instrumental -> todos os segmentos BAND e 0 elegíveis para LipSync', () => {
    const spec = ATLAS_GENRE_BENCHMARK_SUITE.find((s) => s.id === 'pure-instrumental')!
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: spec.durationSec,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })

    assertAllDeterministicInvariants(segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
    expect(segments.every((s) => s.type === 'BAND')).toBe(true)
    expect(segments.every((s) => !s.lipSync.eligible)).toBe(true)
  })

  it('Caso I: voz + guitarra/acompanhamento simultâneo -> classificado VOCAL, nunca BAND', () => {
    const sr = 16_000
    const pcm = buildCustomPcm(20, sr, (t) => {
      const voice =
        (0.45 * Math.sin(2 * Math.PI * 280 * t) +
          0.25 * Math.sin(2 * Math.PI * 560 * t) +
          0.15 * Math.sin(2 * Math.PI * 840 * t)) *
        0.5
      const guitarL = Math.sin(2 * Math.PI * 440 * t) * 0.25
      const guitarR = Math.sin(2 * Math.PI * 660 * t + 0.8) * 0.25
      return { l: voice + guitarL, r: voice + guitarR }
    })
    const alignment = buildVocalAlignment({
      durationSec: 20,
      sampleRate: sr,
      totalSamples: pcm.totalSamplesPerChannel,
      captions: [{ start: 0.2, end: 19.6, text: 'Cantando com guitarra pesada ao mesmo tempo' }],
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })

    assertAllDeterministicInvariants(segments, sr, pcm.totalSamplesPerChannel)
    expect(segments.every((s) => s.type === 'VOCAL')).toBe(true)
  })
})

describe('Motor de Inteligência Musical — Ritmo Audiovisual Dinâmico, Cenários Acústicos e Falhas (Seção 30)', () => {
  it('produz ritmo audiovisual dinâmico (NÃO gera cortes uniformes artificiais de 25s)', () => {
    const spec = ATLAS_GENRE_BENCHMARK_SUITE.find((s) => s.id === 'gospel-worship')!
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: spec.durationSec,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })

    assertAllDeterministicInvariants(segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
    const durationsSec = segments.map((s) => s.durationMs / 1000)
    const minDur = Math.min(...durationsSec)
    const maxDur = Math.max(...durationsSec)
    // Verifica variedade orgânica real (cenas curtas de intro/solo + cenas médias/longas)
    expect(maxDur - minDur).toBeGreaterThanOrEqual(4)
    expect(segments.every((s) => Math.abs(s.durationMs - 25_000) < 1500)).toBe(false)
  })

  it('lida com silêncio puro e percussão intensa sem voz sem falsos vocais nem crash', () => {
    const sr = 16_000
    // 1) Silêncio puro
    const silencePcm = buildCustomPcm(22, sr, () => ({ l: 0, r: 0 }))
    const silAlign = buildVocalAlignment({ durationSec: 22, sampleRate: sr, totalSamples: silencePcm.totalSamplesPerChannel, captions: [] })
    const silAcoustic = runAcousticAnalysis({ pcm: silencePcm, alignment: silAlign })
    const silRes = optimizeSegmentation({ acoustic: silAcoustic, alignment: silAlign, config: defaultMusicAnalysisConfig() })
    assertAllDeterministicInvariants(silRes.segments, sr, silencePcm.totalSamplesPerChannel)
    expect(silRes.segments.every((s) => s.type === 'BAND')).toBe(true)

    // 2) Percussão / bateria intensa sem voz
    let seed = 999
    const drumsPcm = buildCustomPcm(35, sr, (t) => {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const noise = (seed / 0xffffffff) * 2 - 1
      const beat = t % 0.5
      const kick = beat < 0.06 ? Math.sin(2 * Math.PI * 58 * t) * 0.7 : 0
      const snare = beat > 0.25 && beat < 0.31 ? noise * 0.65 : 0
      return { l: kick + snare, r: kick + snare * 0.6 }
    })
    const drumAlign = buildVocalAlignment({ durationSec: 35, sampleRate: sr, totalSamples: drumsPcm.totalSamplesPerChannel, captions: [] })
    const drumAcoustic = runAcousticAnalysis({ pcm: drumsPcm, alignment: drumAlign })
    const drumRes = optimizeSegmentation({ acoustic: drumAcoustic, alignment: drumAlign, config: defaultMusicAnalysisConfig() })
    assertAllDeterministicInvariants(drumRes.segments, sr, drumsPcm.totalSamplesPerChannel)
    expect(drumRes.segments.every((s) => !s.lipSync.eligible)).toBe(true)
  })

  it('alinhamento de letra divergente registra divergências e NUNCA inventa timestamps', () => {
    const alignment = buildVocalAlignment({
      durationSec: 40,
      sampleRate: 44_100,
      totalSamples: 40 * 44_100,
      captions: [
        { start: 5, end: 11, text: 'Caminhando pela estrada de luz' },
        { start: 12, end: 18, text: 'O vento sopra sobre o mar azul' },
      ],
      officialLyrics: [
        '[Verse 1]',
        'Texto completamente diferente que nao bate com o audio',
        'Segunda linha divergente sem correspondencia',
        'Terceira linha ausente no audio',
      ].join('\n'),
    })

    expect(alignment.phrases.length).toBe(2)
    expect(alignment.divergences.length).toBeGreaterThan(0)
    // Nunca fabrica timestamps extras para linhas oficiais que não existem no áudio
    expect(alignment.phrases.every((p) => p.startSec >= 5 && p.endSec <= 18)).toBe(true)
    // Sanitização filtra ruído de legenda "[Música]"
    expect(sanitizeMusicCaptions([{ start: 0, end: 2, text: '[Música]' }], 40)).toEqual([])
  })

  it('rejeita respostas malformadas do Antigravity e aplica validador sobre propostas inválidas (>30s)', () => {
    expect(PERMANENT_MUSICAL_DIRECTOR_PROMPT).toContain('30 segundos')
    expect(parseAntigravityMusicalResponse({ garbage: true }, 60_000).ok).toBe(false)
    expect(parseAntigravityMusicalResponse(null, 60_000).ok).toBe(false)

    // Proposta com segmento de 45s (acima do limite!) + honestidade epistêmica no estudo local
    const validParsed = parseAntigravityMusicalResponse(
      {
        musicalStudy: {
          genre: 'Gospel',
          identifiedInstruments: ['piano'],
          emotionalProgression: ['intro suave', 'clímax'],
          structure: [{ name: 'Intro', startMs: 0, endMs: 10_000, description: 'Piano', energyLevel: 'baixa', dominantRole: 'banda' }],
          uncertainties: [],
          notes: 'Estudo de teste.',
        },
        segments: [
          {
            startMs: 0,
            endMs: 45_000,
            type: 'VOCAL',
            subtype: 'LEAD_VOCAL',
            section: 'Verso Longo',
            cutReason: 'Proposta propositalmente longa (>30s) para testar autoridade final do validador.',
          },
        ],
      },
      45_000,
    )
    expect(validParsed.ok).toBe(true)

    const spec: BenchmarkTrackSpec = {
      id: 'ai-override',
      genre: 'Gospel',
      durationSec: 45,
      bpm: 80,
      spans: [{ startSec: 0, endSec: 45, type: 'VOCAL', lyricText: 'Canto contínuo durante quarenta e cinco segundos' }],
    }
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: 45,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({
      acoustic,
      alignment,
      config: defaultMusicAnalysisConfig(),
      aiProposals: validParsed.ok ? validParsed.data.segments : null,
    })
    // Autoridade final do validador determinístico: NUNCA permite >30s mesmo quando a IA propôs 45s!
    assertAllDeterministicInvariants(segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
    expect(segments.length).toBeGreaterThanOrEqual(2)

    // Estudo local sem Antigravity declara explicitamente `source: 'local_fallback'`
    const fallbackStudy = composeMusicalStudy({ acoustic, alignment, aiResponse: null, antigravityModel: null })
    expect(fallbackStudy.source).toBe('local_fallback')
    expect(fallbackStudy.antigravityModel).toBeNull()
  })

  it('respeita flags funcionais de configuração e reanálise de segmento isolado', () => {
    const cfgDefault = defaultMusicAnalysisConfig({ prepareLipSync: true, separateVocalAndInstrumental: false })
    // Regra obrigatória: enquanto prepareLipSync=true, separateVocalAndInstrumental fica travado em true!
    expect(cfgDefault.separateVocalAndInstrumental).toBe(true)
    expect(cfgDefault.maxDurationMs).toBe(30_000)

    const cfgUnlocked = defaultMusicAnalysisConfig({ prepareLipSync: false, separateVocalAndInstrumental: false })
    expect(cfgUnlocked.separateVocalAndInstrumental).toBe(false)

    // Reanálise de 1 segmento preserva os demais
    const spec = ATLAS_GENRE_BENCHMARK_SUITE[0]!
    const { pcm, captions } = synthesizeBenchmarkPcm(spec)
    const alignment = buildVocalAlignment({
      durationSec: spec.durationSec,
      sampleRate: pcm.sampleRate,
      totalSamples: pcm.totalSamplesPerChannel,
      captions,
    })
    const acoustic = runAcousticAnalysis({ pcm, alignment })
    const { segments } = optimizeSegmentation({ acoustic, alignment, config: defaultMusicAnalysisConfig() })
    const target = segments[0]!
    const edited = segments.map((s, idx) => (idx === 0 ? { ...s, manualOverride: true } : s))
    const reanalyzed = reanalyzeSingleSegmentLocal({
      segments: edited,
      segmentId: target.id,
      acoustic,
      alignment,
      config: defaultMusicAnalysisConfig(),
    })
    expect(reanalyzed).not.toBeNull()
    const updatedTarget = reanalyzed!.segments.find((s) => s.id === target.id)!
    expect(updatedTarget.startSample).toBe(target.startSample)
    expect(updatedTarget.endSample).toBe(target.endSample)
    expect(updatedTarget.manualOverride).toBe(false)
    expect(reanalyzed!.segments.length).toBe(segments.length)
    assertAllDeterministicInvariants(reanalyzed!.segments, pcm.sampleRate, pcm.totalSamplesPerChannel)
  })
})

describe('Benchmark de Gêneros Musicais do Atlas (Seção 31)', () => {
  it('executa toda a suíte de benchmark com 100% de conformidade determinística e alta precisão vocal', () => {
    const results = ATLAS_GENRE_BENCHMARK_SUITE.map((spec) => evaluateBenchmarkTrack(spec))
    for (const m of results) {
      expect(m.allDeterministicInvariantsValid).toBe(true)
      expect(m.maxSegmentMs).toBeLessThanOrEqual(30_000)
      expect(m.segmentCount).toBeGreaterThan(0)
      expect(m.interruptedPhraseCount).toBe(0)
      if (m.trackId !== 'pure-instrumental') {
        expect(m.vocalF1).toBeGreaterThanOrEqual(0.8)
      } else {
        expect(m.falseVocalCount).toBe(0)
      }
    }
    // Loga tabela resumida no stdout do Vitest para auditoria real de métricas
    console.table(
      results.map((r) => ({
        genre: r.genre,
        segs: r.segmentCount,
        maxMs: r.maxSegmentMs,
        prec: r.vocalPrecision,
        rec: r.vocalRecall,
        f1: r.vocalF1,
        errMs: r.meanBoundaryErrorMs,
        cutPhrases: r.interruptedPhraseCount,
        ms: r.processingMs,
      })),
    )
  })
})
