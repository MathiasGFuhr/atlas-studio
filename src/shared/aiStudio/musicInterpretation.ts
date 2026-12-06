import { z } from 'zod'
import type { AiStudioDirectorProvider } from './productionDirectorConfig'

export const AI_STUDIO_MUSIC_INTERPRETATION_SCHEMA_VERSION = 1
export const AI_STUDIO_MUSIC_INTERPRETATION_PROMPT_VERSION = '2.0.0'

export const MusicalEnergyLevelSchema = z.enum(['baixa', 'media', 'alta', 'climax'])
export const MusicalVocalRoleSchema = z.enum([
  'cantor',
  'fala',
  'banda',
  'coral',
  'hibrido',
  'pausa',
])
export const MusicalSectionTypeSchema = z.enum([
  'intro',
  'spoken_word',
  'verse',
  'pre_chorus',
  'chorus',
  'instrumental_break',
  'solo',
  'bridge',
  'final_chorus',
  'outro',
  'pause',
  'transition',
])

export const MusicalInterpretationSectionSchema = z.object({
  name: z.string().min(1),
  sectionType: MusicalSectionTypeSchema,
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  energyLevel: MusicalEnergyLevelSchema,
  vocalRole: MusicalVocalRoleSchema,
  emotionalIntent: z.string().min(1),
  musicalNotes: z.string().min(1),
  p05CoverageHint: z.string().min(1),
})

export const MusicalIntensityPeakSchema = z.object({
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  label: z.string().min(1),
  intensityReason: z.string().min(1),
})

export const MusicalEnergyShiftSchema = z.object({
  timeSec: z.number().nonnegative(),
  direction: z.enum(['subida', 'queda', 'crescendo', 'explosao', 'resolucao']),
  description: z.string().min(1),
})

export const MusicalSpokenPassageSchema = z.object({
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  textSummary: z.string().min(1),
  dramaticFunction: z.string().min(1),
})

export const MusicalInstrumentalMomentSchema = z.object({
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  kind: z.string().min(1),
  description: z.string().min(1),
  instrumentCertaintyNote: z.string().min(1),
})

export const MusicalPauseMomentSchema = z.object({
  startSec: z.number().nonnegative(),
  endSec: z.number().positive(),
  dramaticRole: z.string().min(1),
})

export const MusicalAiInterpretationOutputSchema = z.object({
  measuredAudioFactsSummary: z.array(z.string().min(1)).min(1),
  styleIntentionsSummary: z.array(z.string().min(1)).min(1),
  lyricEvidenceSummary: z.array(z.string().min(1)).min(1),
  meaningAndCentralMessage: z.string().min(20),
  narrativeAndEmotionalArc: z.string().min(20),
  vocalInstrumentalRelationship: z.string().min(20),
  intensityPeaks: z.array(MusicalIntensityPeakSchema).min(1),
  energyShifts: z.array(MusicalEnergyShiftSchema).min(1),
  spokenWordPassages: z.array(MusicalSpokenPassageSchema),
  instrumentalAndSoloMoments: z.array(MusicalInstrumentalMomentSchema),
  pausesAndBreaths: z.array(MusicalPauseMomentSchema),
  sections: z.array(MusicalInterpretationSectionSchema).min(1),
  coverageOpportunitiesForP05: z.object({
    singerEssentialMoments: z.array(z.string().min(1)),
    bandAndSoloMoments: z.array(z.string().min(1)),
    spokenConnectionMoments: z.array(z.string().min(1)),
    emotionalContinuityMoments: z.array(z.string().min(1)),
    cinematicBrollOpportunities: z.array(z.string().min(1)),
    noFixedRatioNote: z.string().min(1),
  }),
  uncertainties: z.array(z.string().min(1)).min(1),
})

export type MusicalAiInterpretationOutput = z.infer<typeof MusicalAiInterpretationOutputSchema>

/**
 * JSON Schema estrito compatível com OpenAI/Codex `--output-schema`
 * (`additionalProperties: false` e todas as propriedades em `required`).
 */
export const AI_STUDIO_MUSICAL_INTERPRETATION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    measuredAudioFactsSummary: { type: 'array', items: { type: 'string' } },
    styleIntentionsSummary: { type: 'array', items: { type: 'string' } },
    lyricEvidenceSummary: { type: 'array', items: { type: 'string' } },
    meaningAndCentralMessage: { type: 'string' },
    narrativeAndEmotionalArc: { type: 'string' },
    vocalInstrumentalRelationship: { type: 'string' },
    intensityPeaks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          label: { type: 'string' },
          intensityReason: { type: 'string' },
        },
        required: ['startSec', 'endSec', 'label', 'intensityReason'],
      },
    },
    energyShifts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          timeSec: { type: 'number' },
          direction: {
            type: 'string',
            enum: ['subida', 'queda', 'crescendo', 'explosao', 'resolucao'],
          },
          description: { type: 'string' },
        },
        required: ['timeSec', 'direction', 'description'],
      },
    },
    spokenWordPassages: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          textSummary: { type: 'string' },
          dramaticFunction: { type: 'string' },
        },
        required: ['startSec', 'endSec', 'textSummary', 'dramaticFunction'],
      },
    },
    instrumentalAndSoloMoments: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          kind: { type: 'string' },
          description: { type: 'string' },
          instrumentCertaintyNote: { type: 'string' },
        },
        required: ['startSec', 'endSec', 'kind', 'description', 'instrumentCertaintyNote'],
      },
    },
    pausesAndBreaths: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          dramaticRole: { type: 'string' },
        },
        required: ['startSec', 'endSec', 'dramaticRole'],
      },
    },
    sections: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          name: { type: 'string' },
          sectionType: {
            type: 'string',
            enum: [
              'intro',
              'spoken_word',
              'verse',
              'pre_chorus',
              'chorus',
              'instrumental_break',
              'solo',
              'bridge',
              'final_chorus',
              'outro',
              'pause',
              'transition',
            ],
          },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          energyLevel: { type: 'string', enum: ['baixa', 'media', 'alta', 'climax'] },
          vocalRole: {
            type: 'string',
            enum: ['cantor', 'fala', 'banda', 'coral', 'hibrido', 'pausa'],
          },
          emotionalIntent: { type: 'string' },
          musicalNotes: { type: 'string' },
          p05CoverageHint: { type: 'string' },
        },
        required: [
          'name',
          'sectionType',
          'startSec',
          'endSec',
          'energyLevel',
          'vocalRole',
          'emotionalIntent',
          'musicalNotes',
          'p05CoverageHint',
        ],
      },
    },
    coverageOpportunitiesForP05: {
      type: 'object',
      additionalProperties: false,
      properties: {
        singerEssentialMoments: { type: 'array', items: { type: 'string' } },
        bandAndSoloMoments: { type: 'array', items: { type: 'string' } },
        spokenConnectionMoments: { type: 'array', items: { type: 'string' } },
        emotionalContinuityMoments: { type: 'array', items: { type: 'string' } },
        cinematicBrollOpportunities: { type: 'array', items: { type: 'string' } },
        noFixedRatioNote: { type: 'string' },
      },
      required: [
        'singerEssentialMoments',
        'bandAndSoloMoments',
        'spokenConnectionMoments',
        'emotionalContinuityMoments',
        'cinematicBrollOpportunities',
        'noFixedRatioNote',
      ],
    },
    uncertainties: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'measuredAudioFactsSummary',
    'styleIntentionsSummary',
    'lyricEvidenceSummary',
    'meaningAndCentralMessage',
    'narrativeAndEmotionalArc',
    'vocalInstrumentalRelationship',
    'intensityPeaks',
    'energyShifts',
    'spokenWordPassages',
    'instrumentalAndSoloMoments',
    'pausesAndBreaths',
    'sections',
    'coverageOpportunitiesForP05',
    'uncertainties',
  ],
} as const

export interface AiStudioMusicalInterpretationProvenance {
  provider: AiStudioDirectorProvider
  requestedModel: string | null
  canonicalModel: string | null
  effort: string | null
  modality: string
  durationMs: number | null
  executedAt: string
  audioInputMode: 'structured_evidence_only' | 'native_audio_and_evidence'
  promptVersion: string
  promptSha256: string
  cacheHit: boolean
  cacheKey: string
  sentInputsSummary: {
    officialLyricsIncluded: boolean
    officialLyricsChars: number
    styleIncluded: boolean
    styleChars: number
    artistSummaryIncluded: boolean
    formatNotesIncluded: boolean
    alignedLinesCount: number
    acousticSummaryIncluded: boolean
    rawAudioSent: false
    stemsSent: false
    characterSheetsSent: false
  }
}

export interface AiStudioMusicalInterpretationRecord {
  schemaVersion: number
  projectId: string
  runId: string
  trackId: string
  trackName: string
  audioSha256: string
  masterDurationSec: number
  provenance: AiStudioMusicalInterpretationProvenance
  interpretation: MusicalAiInterpretationOutput
}
