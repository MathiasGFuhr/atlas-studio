import { z } from 'zod'

/**
 * Contrato versionado do Motor de Inteligência Musical do Atlas AI Studio.
 * Representação temporal canônica: índices inteiros de samples (`startSample`, `endSample`).
 * Milissegundos (`startMs`, `endMs`, `durationMs`) são derivados exclusivamente para apresentação e interoperabilidade.
 */

export const MUSIC_INTELLIGENCE_SCHEMA_VERSION = 1 as const
export const MUSIC_INTELLIGENCE_ANALYSIS_VERSION = '1.0.0' as const
export const MUSIC_INTELLIGENCE_PROMPT_VERSION = '2.0.0' as const
export const ABSOLUTE_MAX_SEGMENT_MS = 30_000 as const
export const DEFAULT_TARGET_SEGMENT_MS = 25_000 as const
export const MIN_TARGET_SEGMENT_MS = 10_000 as const
export const MAX_TARGET_SEGMENT_MS = 28_000 as const

export const SEGMENT_TYPES = ['VOCAL', 'BAND'] as const
export type MusicSegmentType = (typeof SEGMENT_TYPES)[number]

export const VOCAL_SUBTYPES = [
  'LEAD_VOCAL',
  'LEAD_WITH_BACKING_VOCALS',
  'LEAD_WITH_CHOIR',
  'BACKING_VOCALS',
  'CHOIR_ONLY',
  'VOCALIZATION',
  'SPOKEN_WORD',
  'VOCAL_ADLIB',
  'VOCAL_TRANSITION',
  'UNKNOWN_VOCAL',
] as const
export type VocalSubtype = (typeof VOCAL_SUBTYPES)[number]

export const BAND_SUBTYPES = [
  'INSTRUMENTAL_INTRO',
  'INSTRUMENTAL_INTERLUDE',
  'GUITAR_SOLO',
  'ACOUSTIC_GUITAR_SOLO',
  'PIANO_SOLO',
  'KEYBOARD_SOLO',
  'BASS_SOLO',
  'DRUM_SOLO',
  'INSTRUMENTAL_BUILDUP',
  'INSTRUMENTAL_BREAK',
  'INSTRUMENTAL_TRANSITION',
  'INSTRUMENTAL_OUTRO',
  'UNKNOWN_INSTRUMENTAL',
] as const
export type BandSubtype = (typeof BAND_SUBTYPES)[number]

export const ALL_SUBTYPES = [...VOCAL_SUBTYPES, ...BAND_SUBTYPES] as const
export type MusicSegmentSubtype = VocalSubtype | BandSubtype

export const LIPSYNC_TARGETS = [
  'LEAD_SINGER',
  'LEAD_SINGER_WITH_CHOIR',
  'CHOIR_SCENE',
  'BACKING_VOCALIST',
  'SPOKEN_PERFORMER',
  'BAND_INSTRUMENTAL',
  'REQUIRES_REVIEW',
] as const
export type LipSyncTarget = (typeof LIPSYNC_TARGETS)[number]

export const STEM_SEPARATION_MODES = [
  'demucs_stems',
  'onnx_vocal_stems',
  'stereo_spectral_dsp',
  'mono_spectral_dsp',
] as const
export type StemSeparationMode = (typeof STEM_SEPARATION_MODES)[number]

export const ANALYSIS_STAGES = [
  'preparing_audio',
  'separating_sources',
  'aligning_lyrics',
  'detecting_vocals',
  'analyzing_structure',
  'detecting_solos_transitions',
  'studying_with_antigravity',
  'optimizing_cuts',
  'validating_segments',
  'preparing_timeline_lipsync',
] as const
export type MusicAnalysisStage = (typeof ANALYSIS_STAGES)[number]

export const ANALYSIS_STAGE_LABELS: Record<MusicAnalysisStage, string> = {
  preparing_audio: 'Preparando áudio',
  separating_sources: 'Separando fontes',
  detecting_vocals: 'Identificando atividade vocal',
  aligning_lyrics: 'Alinhando letra e áudio',
  analyzing_structure: 'Analisando ritmo e estrutura',
  detecting_solos_transitions: 'Identificando solos e transições',
  studying_with_antigravity: 'Estudando a música com Antigravity',
  optimizing_cuts: 'Otimizando pontos de corte',
  validating_segments: 'Validando os segmentos',
  preparing_timeline_lipsync: 'Preparando a timeline e o LipSync',
}

export const SUBTYPE_LABELS_PT: Record<MusicSegmentSubtype, string> = {
  LEAD_VOCAL: 'Voz principal',
  LEAD_WITH_BACKING_VOCALS: 'Voz principal + backing',
  LEAD_WITH_CHOIR: 'Voz principal + coral',
  BACKING_VOCALS: 'Vozes de apoio',
  CHOIR_ONLY: 'Coral isolado',
  VOCALIZATION: 'Vocalização / melisma',
  SPOKEN_WORD: 'Voz falada / declamação',
  VOCAL_ADLIB: 'Ad-lib vocal',
  VOCAL_TRANSITION: 'Transição vocal',
  UNKNOWN_VOCAL: 'Atividade vocal (revisar)',
  INSTRUMENTAL_INTRO: 'Introdução instrumental',
  INSTRUMENTAL_INTERLUDE: 'Interlúdio instrumental',
  GUITAR_SOLO: 'Solo de guitarra',
  ACOUSTIC_GUITAR_SOLO: 'Solo de violão',
  PIANO_SOLO: 'Solo de piano',
  KEYBOARD_SOLO: 'Solo de teclado',
  BASS_SOLO: 'Solo de baixo',
  DRUM_SOLO: 'Solo de bateria',
  INSTRUMENTAL_BUILDUP: 'Crescimento instrumental',
  INSTRUMENTAL_BREAK: 'Pausa / break instrumental',
  INSTRUMENTAL_TRANSITION: 'Transição instrumental',
  INSTRUMENTAL_OUTRO: 'Encerramento instrumental',
  UNKNOWN_INSTRUMENTAL: 'Instrumental',
}

export const MusicAnalysisConfigSchema = z.object({
  targetDurationMs: z.number().int().min(MIN_TARGET_SEGMENT_MS).max(MAX_TARGET_SEGMENT_MS).default(DEFAULT_TARGET_SEGMENT_MS),
  maxDurationMs: z.literal(ABSOLUTE_MAX_SEGMENT_MS).default(ABSOLUTE_MAX_SEGMENT_MS),
  fullMusicalAnalysis: z.boolean().default(true),
  separateVocalAndInstrumental: z.boolean().default(true),
  preservePhrases: z.boolean().default(true),
  detectSolos: z.boolean().default(true),
  detectChoirAndVocalizations: z.boolean().default(true),
  respectMusicalTransitions: z.boolean().default(true),
  validateSegments: z.literal(true).default(true),
  prepareLipSync: z.boolean().default(true),
  /** Se verdadeiro, gera legenda automaticamente quando não existir antes da análise. */
  autoTranscribeIfMissing: z.boolean().default(false),
  /** Preservar edições manuais de segmentos existentes ao reanalisar (padrão true). */
  preserveManualEdits: z.boolean().default(true),
})
export type MusicAnalysisConfig = z.infer<typeof MusicAnalysisConfigSchema>

export function defaultMusicAnalysisConfig(
  overrides?: Partial<MusicAnalysisConfig>,
): MusicAnalysisConfig {
  const prepareLipSync = overrides?.prepareLipSync ?? true
  return {
    targetDurationMs: Math.round(
      Math.max(
        MIN_TARGET_SEGMENT_MS,
        Math.min(MAX_TARGET_SEGMENT_MS, overrides?.targetDurationMs ?? DEFAULT_TARGET_SEGMENT_MS),
      ),
    ),
    maxDurationMs: ABSOLUTE_MAX_SEGMENT_MS,
    fullMusicalAnalysis: overrides?.fullMusicalAnalysis ?? true,
    // Atividade vocal básica não pode ser desativada enquanto preparo automático de LipSync estiver ativo.
    separateVocalAndInstrumental: prepareLipSync ? true : (overrides?.separateVocalAndInstrumental ?? true),
    preservePhrases: overrides?.preservePhrases ?? true,
    detectSolos: overrides?.detectSolos ?? true,
    detectChoirAndVocalizations: overrides?.detectChoirAndVocalizations ?? true,
    respectMusicalTransitions: overrides?.respectMusicalTransitions ?? true,
    validateSegments: true,
    prepareLipSync,
    autoTranscribeIfMissing: overrides?.autoTranscribeIfMissing ?? false,
    preserveManualEdits: overrides?.preserveManualEdits ?? true,
  }
}

export const AudioMetadataSchema = z.object({
  durationMs: z.number().int().nonnegative(),
  sampleRate: z.number().int().positive(),
  channels: z.number().int().positive(),
  totalSamplesPerChannel: z.number().int().nonnegative(),
  format: z.string().default('unknown'),
  codec: z.string().default('unknown'),
  bitDepth: z.number().int().positive().nullable().default(null),
  fileSizeBytes: z.number().int().nonnegative().default(0),
})
export type AudioMetadata = z.infer<typeof AudioMetadataSchema>

export const SegmentConfidenceSchema = z.object({
  /** Pontuação fundamentada (0..1, não probabilidade estatística calibrada). */
  overall: z.number().min(0).max(1),
  vocalPresence: z.number().min(0).max(1),
  vocalAbsence: z.number().min(0).max(1),
  instrumentalClassification: z.number().min(0).max(1),
  lyricAlignment: z.number().min(0).max(1).nullable(),
  soloIdentification: z.number().min(0).max(1).nullable(),
  boundaryPrecision: z.number().min(0).max(1),
  performerClassification: z.number().min(0).max(1),
  calibratedAsProbability: z.literal(false).default(false),
})
export type SegmentConfidence = z.infer<typeof SegmentConfidenceSchema>

export const LipSyncRoutingSchema = z.object({
  eligible: z.boolean(),
  target: z.enum(LIPSYNC_TARGETS).nullable(),
  subject: z.enum(['singer', 'band']),
  requiresChoirContext: z.boolean().default(false),
  routingReason: z.string(),
})
export type LipSyncRoutingInfo = z.infer<typeof LipSyncRoutingSchema>

export const IntelligentSegmentSchema = z.object({
  id: z.string().min(1),
  index: z.number().int().positive(),
  startSample: z.number().int().nonnegative(),
  endSample: z.number().int().positive(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
  durationMs: z.number().int().positive(),
  type: z.enum(SEGMENT_TYPES),
  subtype: z.enum(ALL_SUBTYPES),
  section: z.string().min(1),
  label: z.string().min(1),
  lyrics: z.string().default(''),
  probableInstrument: z.string().nullable().default(null),
  confidence: SegmentConfidenceSchema,
  classificationEvidence: z.array(z.string()).default([]),
  boundaryEvidence: z.array(z.string()).default([]),
  cutReason: z.string(),
  requiresReview: z.boolean().default(false),
  reviewReasons: z.array(z.string()).default([]),
  forcedBoundary: z.boolean().default(false),
  forcedBoundaryReason: z.string().nullable().default(null),
  manualOverride: z.boolean().default(false),
  autoClassificationSnapshot: z
    .object({
      type: z.enum(SEGMENT_TYPES),
      subtype: z.enum(ALL_SUBTYPES),
      section: z.string(),
      label: z.string(),
    })
    .nullable()
    .default(null),
  lipSync: LipSyncRoutingSchema,
})
export type IntelligentSegment = z.infer<typeof IntelligentSegmentSchema>

export const MusicalSectionStudySchema = z.object({
  name: z.string(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  description: z.string(),
  energyLevel: z.enum(['baixa', 'media', 'alta', 'climax']),
  dominantRole: z.enum(['cantor', 'banda', 'coral', 'hibrido']),
  source: z.enum(['measured', 'estimated', 'interpreted']).default('interpreted'),
})
export type MusicalSectionStudy = z.infer<typeof MusicalSectionStudySchema>

export const MusicalStudySchema = z.object({
  source: z.enum(['antigravity', 'local_fallback']),
  antigravityModel: z.string().nullable().default(null),
  promptVersion: z.string().default(MUSIC_INTELLIGENCE_PROMPT_VERSION),
  /** Fatos diretamente medidos do áudio (camada 1). */
  measuredSummary: z.object({
    estimatedBpm: z.number().nullable(),
    beatCount: z.number().int().nonnegative(),
    downbeatCount: z.number().int().nonnegative(),
    silenceRegionsCount: z.number().int().nonnegative(),
    vocalCoverageRatio: z.number().min(0).max(1),
    bandCoverageRatio: z.number().min(0).max(1),
    stemSeparationMode: z.enum(STEM_SEPARATION_MODES),
    hasAlignedLyrics: z.boolean(),
    lyricDivergenceCount: z.number().int().nonnegative(),
    wordlessVocalRegionCount: z.number().int().nonnegative(),
  }),
  /** Interpretação contextual e musical (camada 2/3 — claramente separada dos fatos). */
  genre: z.string().nullable().default(null),
  subgenre: z.string().nullable().default(null),
  estimatedBpm: z.number().nullable().default(null),
  tempoDescription: z.string().nullable().default(null),
  vocalDynamics: z.string().nullable().default(null),
  instrumentalIntensity: z.string().nullable().default(null),
  structure: z.array(MusicalSectionStudySchema).default([]),
  identifiedInstruments: z.array(z.string()).default([]),
  emotionalProgression: z.array(z.string()).default([]),
  audiovisualMap: z
    .object({
      singerHighlights: z.array(z.string()).default([]),
      bandHighlights: z.array(z.string()).default([]),
      choirMoments: z.array(z.string()).default([]),
      soloMoments: z.array(z.string()).default([]),
      keyTransitions: z.array(z.string()).default([]),
      nonLeadLipSyncRegions: z.array(z.string()).default([]),
    })
    .default({
      singerHighlights: [],
      bandHighlights: [],
      choirMoments: [],
      soloMoments: [],
      keyTransitions: [],
      nonLeadLipSyncRegions: [],
    }),
  uncertainties: z.array(z.string()).default([]),
  limitations: z.array(z.string()).default([]),
  notes: z.string().default(''),
})
export type MusicalStudy = z.infer<typeof MusicalStudySchema>

export const ValidationIssueSchema = z.object({
  code: z.string(),
  severity: z.enum(['error', 'warning']),
  segmentId: z.string().nullable().default(null),
  message: z.string(),
})
export type ValidationIssue = z.infer<typeof ValidationIssueSchema>

export const ValidationResultSchema = z.object({
  status: z.enum(['VALID', 'VALID_WITH_WARNINGS', 'INVALID', 'PENDING']),
  fullCoverage: z.boolean(),
  hasGaps: z.boolean(),
  hasOverlaps: z.boolean(),
  allSegmentsWithinLimit: z.boolean(),
  maxObservedDurationMs: z.number().int().nonnegative(),
  minObservedDurationMs: z.number().int().nonnegative(),
  forcedBoundaryCount: z.number().int().nonnegative(),
  reviewRequiredCount: z.number().int().nonnegative(),
  lipSyncEligibleCount: z.number().int().nonnegative(),
  warnings: z.array(ValidationIssueSchema).default([]),
  errors: z.array(ValidationIssueSchema).default([]),
})
export type ValidationResult = z.infer<typeof ValidationResultSchema>

export const MusicIntelligenceSummarySchema = z.object({
  totalDurationMs: z.number().int().nonnegative(),
  segmentCount: z.number().int().nonnegative(),
  vocalSegmentCount: z.number().int().nonnegative(),
  bandSegmentCount: z.number().int().nonnegative(),
  totalVocalDurationMs: z.number().int().nonnegative(),
  totalBandDurationMs: z.number().int().nonnegative(),
  longestSegmentMs: z.number().int().nonnegative(),
  shortestSegmentMs: z.number().int().nonnegative(),
  reviewSegmentCount: z.number().int().nonnegative(),
  forcedBoundaryCount: z.number().int().nonnegative(),
  lipSyncEligibleCount: z.number().int().nonnegative(),
})
export type MusicIntelligenceSummary = z.infer<typeof MusicIntelligenceSummarySchema>

export const MusicIntelligenceReportSchema = z.object({
  schemaVersion: z.literal(MUSIC_INTELLIGENCE_SCHEMA_VERSION).default(MUSIC_INTELLIGENCE_SCHEMA_VERSION),
  analysisVersion: z.string().default(MUSIC_INTELLIGENCE_ANALYSIS_VERSION),
  reportId: z.string().min(1),
  trackId: z.string().min(1),
  projectId: z.string().nullable().default(null),
  audioHash: z.string().min(1),
  createdAt: z.string(),
  updatedAt: z.string(),
  usedAntigravity: z.boolean(),
  fallbackNotice: z.string().nullable().default(null),
  cacheHits: z
    .object({
      acoustic: z.boolean(),
      stems: z.boolean(),
      alignment: z.boolean(),
      interpretation: z.boolean(),
      segmentation: z.boolean(),
    })
    .default({
      acoustic: false,
      stems: false,
      alignment: false,
      interpretation: false,
      segmentation: false,
    }),
  timingsMs: z.record(z.string(), z.number()).default({}),
  audio: AudioMetadataSchema,
  configuration: MusicAnalysisConfigSchema,
  musicalStudy: MusicalStudySchema,
  segments: z.array(IntelligentSegmentSchema),
  summary: MusicIntelligenceSummarySchema,
  validation: ValidationResultSchema,
})
export type MusicIntelligenceReport = z.infer<typeof MusicIntelligenceReportSchema>

/** Conversão canônica sample -> ms (arredondamento determinístico) e ms -> sample. */
export function sampleToMs(sample: number, sampleRate: number): number {
  if (sampleRate <= 0 || !Number.isFinite(sample)) return 0
  return Math.max(0, Math.round((sample * 1000) / sampleRate))
}

export function sampleToSec(sample: number, sampleRate: number): number {
  if (sampleRate <= 0 || !Number.isFinite(sample)) return 0
  return Math.max(0, Math.round((sample / sampleRate) * 1000) / 1000)
}

export function msToSample(ms: number, sampleRate: number, totalSamples?: number): number {
  if (sampleRate <= 0 || !Number.isFinite(ms)) return 0
  const raw = Math.round((Math.max(0, ms) * sampleRate) / 1000)
  return totalSamples != null ? Math.min(totalSamples, Math.max(0, raw)) : Math.max(0, raw)
}

export function secToSample(sec: number, sampleRate: number, totalSamples?: number): number {
  if (sampleRate <= 0 || !Number.isFinite(sec)) return 0
  const raw = Math.round(Math.max(0, sec) * sampleRate)
  return totalSamples != null ? Math.min(totalSamples, Math.max(0, raw)) : Math.max(0, raw)
}

/** Número máximo exato de samples permitido para NUNCA ultrapassar 30.000 ms. */
export function maxSegmentSamples(sampleRate: number, maxDurationMs = ABSOLUTE_MAX_SEGMENT_MS): number {
  const cappedMs = Math.min(ABSOLUTE_MAX_SEGMENT_MS, Math.max(1, maxDurationMs))
  return Math.max(1, Math.floor((cappedMs * sampleRate) / 1000))
}

export interface MusicIntelligenceProgressEvent {
  jobId: string
  trackId: string
  stage: MusicAnalysisStage
  stageIndex: number
  stageCount: number
  label: string
  detail?: string
  /** Null quando a etapa é indeterminada (nunca inventa % fictício). */
  percent: number | null
  indeterminate: boolean
  startedAt: string
}

export interface MusicEnvironmentDiagnostics {
  ffmpegAvailable: boolean
  ffmpegPath: string | null
  pythonAvailable: boolean
  pythonVersion: string | null
  pythonPath: string | null
  fasterWhisperAvailable: boolean
  demucsAvailable: boolean
  onnxVocalAvailable: boolean
  gpuAvailable: boolean
  gpuDetail: string | null
  antigravityConnected: boolean
  antigravityMessage: string
  warnings: string[]
}

export function isVocalSubtype(subtype: MusicSegmentSubtype): subtype is VocalSubtype {
  return (VOCAL_SUBTYPES as readonly string[]).includes(subtype)
}

export function isBandSubtype(subtype: MusicSegmentSubtype): subtype is BandSubtype {
  return (BAND_SUBTYPES as readonly string[]).includes(subtype)
}

export function computeSummaryFromSegments(
  segments: IntelligentSegment[],
  totalDurationMs: number,
): MusicIntelligenceSummary {
  let vocalCount = 0
  let bandCount = 0
  let vocalMs = 0
  let bandMs = 0
  let longest = 0
  let shortest = segments.length > 0 ? Number.POSITIVE_INFINITY : 0
  let reviewCount = 0
  let forcedCount = 0
  let lipSyncCount = 0

  for (const seg of segments) {
    if (seg.type === 'VOCAL') {
      vocalCount += 1
      vocalMs += seg.durationMs
    } else {
      bandCount += 1
      bandMs += seg.durationMs
    }
    if (seg.durationMs > longest) longest = seg.durationMs
    if (seg.durationMs < shortest) shortest = seg.durationMs
    if (seg.requiresReview) reviewCount += 1
    if (seg.forcedBoundary) forcedCount += 1
    if (seg.lipSync.eligible) lipSyncCount += 1
  }

  return {
    totalDurationMs,
    segmentCount: segments.length,
    vocalSegmentCount: vocalCount,
    bandSegmentCount: bandCount,
    totalVocalDurationMs: vocalMs,
    totalBandDurationMs: bandMs,
    longestSegmentMs: longest,
    shortestSegmentMs: Number.isFinite(shortest) ? shortest : 0,
    reviewSegmentCount: reviewCount,
    forcedBoundaryCount: forcedCount,
    lipSyncEligibleCount: lipSyncCount,
  }
}
