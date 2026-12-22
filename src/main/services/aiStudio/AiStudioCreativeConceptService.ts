import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  auditCreativeOriginality,
  isGenericHomepageUrl,
  type OriginalityAuditReport,
} from '../../../shared/aiStudio/originalityComparator'
import {
  PERMANENT_IDENTITY_ELEMENTS,
  REFERENCE_WARDROBE_POLICY,
  VARIABLE_PRODUCTION_ELEMENTS,
} from '../../../shared/aiStudio/artistIdentityContinuity'
import { buildMandatoryUserCreativeDirectiveBlock } from '../../../shared/aiStudio/userCreativeDirectives'
import type {
  AiStudioProductionFormat,
  AiStudioRun,
  ArtistIdentityProfile,
  CreativeConceptAuthorialDossier,
  CreativeConceptAuthorialProvenance,
  CreativeConceptProposal,
  ResearchReferenceRecord,
} from '../../../shared/aiStudio/types'
import type { AiStudioMusicalInterpretationRecord } from '../../../shared/aiStudio/musicInterpretation'
import type { AiStudioBpmAssessment } from '../../../shared/aiStudio/bpmAssessment'
import { AntigravityService } from '../antigravity/AntigravityService'
import { resolveEffectiveStageDirector } from '../../../shared/aiStudio/productionDirectorConfig'
import { getLtxVersionSpec, resolveProductionLtxPreset } from '../../../shared/aiStudio/ltxVersionCatalog'
import {
  AiStudioStructuredAiRouter,
  type AiStudioStructuredStepRunner,
} from './AiStudioStructuredAiRouter'
import {
  AiTurnPausedError,
  type AiTurnPhase,
  type AiTurnProgressEvent,
} from '../agents/aiTurnTracker'
import {
  PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
  PERMANENT_INSTRUMENTAL_LTX23_DIRECTIVE,
  PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
  PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
} from './AiStudioSpecialistOrchestrator'
import type { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { MUSIC_STRUCTURE_CHOICE_LABELS, type MusicCaption, type MusicSegment } from '../../../shared/musicAnalysis'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { writeAtomicJsonArtifact } from './projectWorkspaceLayout'
import { logger } from '../logging/logger'

export const AI_STUDIO_CREATIVE_CONCEPTS_SCHEMA_VERSION = 2
export const AI_STUDIO_CREATIVE_CONCEPTS_PROMPT_VERSION = '3.1.0-p04-authorial-untruncated'

export interface CreativeGenerationProgressDetail {
  phase?: AiTurnPhase
  stageLabel?: string
  conversationId?: string | null
  attempt?: number
  maxAttempts?: number
  confirmedStillProcessing?: boolean
}

export interface CreativeGenerationContext {
  ownerUserId: string
  projectId: string
  projectName: string
  projectDescription?: string
  channelId: string | null
  channelName: string | null
  run: AiStudioRun
  durationSec: number
  officialLyrics: string
  alignedCaptions: MusicCaption[]
  cutsCount: number
  /** Intervalos temporais completos da P03 (canto, fala, transição, instrumental, incertezas e timingSpec). */
  temporalIntervals?: MusicSegment[]
  /** Interpretação musical autoral aprovada em P02 (23 seções, mensagem, arco emocional, incertezas). */
  musicalInterpretation?: AiStudioMusicalInterpretationRecord | null
  /** Avaliação honesta de ambiguidade de BPM produzida em P03. */
  bpmAssessment?: AiStudioBpmAssessment | null
  /** Pasta raiz do workspace da produção (usada para persistir proveniência e cache em 03_Direcao). */
  workspaceRootDir?: string | null
  /** Quando true, ignora cache local de conceitos e força nova chamada autoral à IA escolhida. */
  forceRegenerate?: boolean
  measuredAudioSummary: {
    durationSec: number
    firstVocalEntrySec: number | null
    lastVocalExitSec: number | null
    majorSilenceWindows: Array<{ start: number; end: number; duration: number }>
    energyArc15sWindows: Array<{ startSec: number; endSec: number; avgRms: number; peakRms?: number }>
    detectedOnsetsCount: number
  }
  artistProfile: ArtistIdentityProfile | null
  existingResearchSources: ResearchReferenceRecord[]
  signal?: AbortSignal
  onProgress?: (
    stage: 'generating_research' | 'generating_concepts' | 'auditing_originality',
    detail?: CreativeGenerationProgressDetail,
  ) => void
}

export interface CreativeGenerationAuthorialAudit {
  provider: string
  requestedModel: string | null
  canonicalModel: string | null
  effort: string | null
  executedAt: string
  durationMs: number
  cacheHit: boolean
  cacheKey: string
  promptSha256: string
  promptChars: number
  rawResponseSha256: string
  rawAudioSent: false
  imagesSent: false
  webResearchExecuted: boolean
  webResearchSkipReason: string | null
  presetBlueprintImposed: false
  contextDeliveredSummary: {
    officialLyricsChars: number
    alignedCaptionsCount: number
    p02SectionsCount: number
    p03IntervalsCount: number
    p03SpokenBlocksCount: number
    p03ReviewFlaggedCount: number
    registeredBandMembersCount: number
    hasBpmAssessment: boolean
    wasContextTruncated: boolean
  }
  atlasPostProcessingChanges: string[]
  provenanceArtifactPath: string | null
}

export interface CreativeGenerationResult {
  researchSources: ResearchReferenceRecord[]
  concepts: CreativeConceptProposal[]
  originalityReports: Array<{ slotIndex: number; report: OriginalityAuditReport }>
  authorialAudit?: CreativeGenerationAuthorialAudit
}

export interface CreativeConceptGenerator {
  generateResearchAndThreeConcepts(
    ctx: CreativeGenerationContext,
    executor: AtlasToolsExecutor,
  ): Promise<CreativeGenerationResult>
}

const VALID_CONCEPT_FORMATS = [
  'live_show',
  'studio',
  'acoustic',
  'narrative',
  'cinematic',
  'hybrid',
  'documentary',
] as const

type ValidConceptFormat = (typeof VALID_CONCEPT_FORMATS)[number]

const RESEARCH_SOURCES_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    sources: {
      type: 'array',
      minItems: 5,
      maxItems: 10,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          title: { type: 'string' },
          url: { type: 'string' },
          observation: { type: 'string' },
          originalAdaptation: { type: 'string' },
        },
        required: ['title', 'url', 'observation', 'originalAdaptation'],
      },
    },
  },
  required: ['sources'],
}

/**
 * JSON Schema estrito compatível com Codex `--output-schema` e Claude structured output:
 * `additionalProperties: false` e todas as propriedades em `required`.
 */
const THREE_CONCEPTS_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    concepts: {
      type: 'array',
      minItems: 3,
      maxItems: 3,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          slotIndex: { type: 'integer', minimum: 1, maximum: 3 },
          title: { type: 'string' },
          artisticConcept: { type: 'string' },
          format: { type: 'string', enum: [...VALID_CONCEPT_FORMATS] },
          musicalJustification: { type: 'string' },
          summaryScript: { type: 'string' },
          locations: { type: 'array', items: { type: 'string' }, minItems: 1 },
          wardrobeLooks: { type: 'array', items: { type: 'string' }, minItems: 1 },
          bandParticipation: { type: 'string' },
          microphoneRequirement: { type: 'string' },
          cinematographyLanguage: { type: 'string' },
          artistMovementDirection: { type: 'string' },
          lipsyncStrategy: { type: 'string' },
          brollStrategy: { type: 'string' },
          editingStrategy: { type: 'string' },
          technicalComplexity: { type: 'string' },
          estimatedVocalScenes: { type: 'integer', minimum: 0, maximum: 60 },
          estimatedBrollScenes: { type: 'integer', minimum: 0, maximum: 60 },
          creativeDossier: {
            type: 'object',
            additionalProperties: false,
            properties: {
              centralThesis: { type: 'string' },
              cinematographicIdentity: { type: 'string' },
              venueAndArchitecture: { type: 'string' },
              scenography: { type: 'string' },
              lightingDirection: { type: 'string' },
              audiencePlan: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  sizeAndProfile: { type: 'string' },
                  positioning: { type: 'string' },
                  stageAudienceRelation: { type: 'string' },
                  audienceLighting: { type: 'string' },
                  naturalReactions: { type: 'string' },
                  peakMoments: { type: 'string' },
                  cameraPerspectives: { type: 'string' },
                  spatialContinuity: { type: 'string' },
                  audioIntegrityNote: { type: 'string' },
                },
                required: [
                  'sizeAndProfile',
                  'positioning',
                  'stageAudienceRelation',
                  'audienceLighting',
                  'naturalReactions',
                  'peakMoments',
                  'cameraPerspectives',
                  'spatialContinuity',
                  'audioIntegrityNote',
                ],
              },
              singerPerformanceArc: { type: 'string' },
              bandLineupReconciliation: { type: 'string' },
              narrativePossibilities: { type: 'string' },
              actStructure: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  intro: { type: 'string' },
                  development: { type: 'string' },
                  climax: { type: 'string' },
                  outro: { type: 'string' },
                },
                required: ['intro', 'development', 'climax', 'outro'],
              },
              coverageIntentForP05: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  singerSinging: { type: 'string' },
                  singerSpeaking: { type: 'string' },
                  bandFocus: { type: 'string' },
                  audiencePresence: { type: 'string' },
                  narrativeAndBroll: { type: 'string' },
                  emotionalContinuity: { type: 'string' },
                },
                required: [
                  'singerSinging',
                  'singerSpeaking',
                  'bandFocus',
                  'audiencePresence',
                  'narrativeAndBroll',
                  'emotionalContinuity',
                ],
              },
              technicalChallenges: { type: 'string' },
              productionViability: { type: 'string' },
              cinematicEditingPotential: { type: 'string' },
              preliminaryEstimateNote: { type: 'string' },
            },
            required: [
              'centralThesis',
              'cinematographicIdentity',
              'venueAndArchitecture',
              'scenography',
              'lightingDirection',
              'audiencePlan',
              'singerPerformanceArc',
              'bandLineupReconciliation',
              'narrativePossibilities',
              'actStructure',
              'coverageIntentForP05',
              'technicalChallenges',
              'productionViability',
              'cinematicEditingPotential',
              'preliminaryEstimateNote',
            ],
          },
        },
        required: [
          'slotIndex',
          'title',
          'artisticConcept',
          'format',
          'musicalJustification',
          'summaryScript',
          'locations',
          'wardrobeLooks',
          'bandParticipation',
          'microphoneRequirement',
          'cinematographyLanguage',
          'artistMovementDirection',
          'lipsyncStrategy',
          'brollStrategy',
          'editingStrategy',
          'technicalComplexity',
          'estimatedVocalScenes',
          'estimatedBrollScenes',
          'creativeDossier',
        ],
      },
    },
  },
  required: ['concepts'],
}

function sha256Text(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex')
}

function clampText(raw: string, maxChars: number): string {
  const clean = String(raw ?? '').trim()
  if (clean.length <= maxChars) return clean
  return `${clean.slice(0, Math.max(0, maxChars - 18)).trim()} [... truncado]`
}

function normalizeValidSpecificUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl ?? '').trim()
  if (!trimmed) return null
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
  try {
    const parsed = new URL(candidate)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
    if (isGenericHomepageUrl(parsed.href)) return null
    return parsed.href
  } catch {
    return null
  }
}

function normalizeFormat(raw: unknown, fallback: AiStudioProductionFormat): ValidConceptFormat {
  const val = String(raw ?? '').trim().toLowerCase()
  if ((VALID_CONCEPT_FORMATS as readonly string[]).includes(val)) {
    return val as ValidConceptFormat
  }
  if (fallback !== 'ai_decides' && (VALID_CONCEPT_FORMATS as readonly string[]).includes(fallback)) {
    return fallback as ValidConceptFormat
  }
  return 'hybrid'
}

function sanitizeStringArrayStrict(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw
    .map((item) => String(item ?? '').trim())
    .filter((item) => item.length > 0)
    .slice(0, 10)
}

function formatSec(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec)) return 'n/d'
  const m = Math.floor(sec / 60)
  const s = Math.floor(sec % 60)
  const dec = Math.round((sec - Math.floor(sec)) * 10)
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${dec} (${sec.toFixed(2)}s)`
}

function isMandatoryLiveAudienceProduction(ctx: CreativeGenerationContext): boolean {
  const pres = String(ctx.run.productionConfig?.presentationStyle ?? '').toLowerCase()
  const notes = String(ctx.run.userCreativeNotes ?? '')
  return (
    (ctx.run.requestedFormat === 'live_show' &&
      (pres === 'live_big_stage' ||
        pres === 'live_intimate' ||
        /plateia|show\s+ao\s+vivo|p[uú]blico/i.test(notes))) ||
    /plateia\s+(real|obrigat)/i.test(notes)
  )
}

function buildCompleteArtistSummary(profile: ArtistIdentityProfile | null, channelName: string | null): string {
  if (!profile) {
    return `Artista: ${channelName || 'Artista principal'}. Sem perfil de identidade permanente cadastrado ainda.`
  }
  const bandLines =
    profile.bandMembers.length > 0
      ? profile.bandMembers
          .map((m, idx) => {
            const parts = [
              `${idx + 1}. ${m.name} — ${m.musicalRole || 'Músico'}`,
              `Instrumento oficial: ${m.officialInstrument || m.instrument || 'a definir'}`,
              m.physicalCharacteristics ? `Aparência permanente: ${m.physicalCharacteristics}` : '',
              m.wardrobePreferences ? `Preferência de estilo: ${m.wardrobePreferences}` : '',
              m.notes ? `Posição/notas de palco: ${m.notes}` : '',
            ].filter(Boolean)
            return `   - ${parts.join(' | ')}`
          })
          .join('\n')
      : '   - Sem integrantes fixos cadastrados.'

  const instruments = (profile.referenceInstruments ?? []).map((i) => i.name).join(', ')
  const mics = (profile.referenceMicrophones ?? []).map((m) => m.name).join(', ')
  const avoid = (profile.musicalIdentity?.avoidVisualElements ?? []).join('; ')
  const wardrobePrefs = (profile.wardrobePreferences?.preferredStyles ?? []).join(', ')
  const wardrobeFabrics = (profile.wardrobePreferences?.preferredFabricsAndPalette ?? []).join(', ')
  const wardrobeAvoid = (profile.wardrobePreferences?.avoidStyles ?? []).join(', ')
  const durablePrefs = (profile.durablePreferences ?? []).map((p) => `   - ${p}`).join('\n')
  const tattoos =
    (profile.tattoos ?? [])
      .map(
        (t) =>
          `${t.description} [local: ${t.anatomicalLocation}, lado anatômico: ${t.anatomicalSide}, NUNCA espelhar]`,
      )
      .join('; ') ||
    profile.distinctiveMarks ||
    'Preservar integralmente marcas/tatuagens das pranchas oficiais.'

  return [
    `Artista principal: ${profile.stageName} (formação oficial cadastrada: ${profile.formationType || 'band'})`,
    `Traços físicos permanentes (imutáveis): ${profile.immutablePhysicalTraits || profile.facialIdentityNotes || 'ver prancha oficial'}`,
    profile.bodyAndAgeNotes ? `Porte e presença corporal: ${profile.bodyAndAgeNotes}` : '',
    `Tatuagens e orientação corporal: ${tattoos}`,
    profile.musicalIdentity?.genres?.length
      ? `Gêneros declarados no perfil: ${profile.musicalIdentity.genres.join(', ')}`
      : '',
    profile.musicalIdentity?.artisticPersona ? `Persona artística: ${profile.musicalIdentity.artisticPersona}` : '',
    profile.musicalIdentity?.visualSignature ? `Assinatura visual: ${profile.musicalIdentity.visualSignature}` : '',
    `REGRA DE FIGURINO (OBRIGATÓRIA): ${REFERENCE_WARDROBE_POLICY}`,
    wardrobePrefs || wardrobeFabrics || wardrobeAvoid
      ? `Preferências de figurino: estilos=[${wardrobePrefs || 'livres coerentes com o conceito'}] | tecidos/paleta=[${wardrobeFabrics || 'naturais orgânicos'}] | evitar=[${wardrobeAvoid || 'excessos artificiais'}]`
      : '',
    instruments ? `Instrumentos de referência extras: ${instruments}` : '',
    mics ? `Microfones cadastrados: ${mics}` : 'Microfone: escolher opção real de palco coerente sem obstruir leitura labial no LipSync.',
    avoid ? `Evitar visualmente: ${avoid}` : '',
    durablePrefs ? `Preferências permanentes do artista (respeitar rigorosamente):\n${durablePrefs}` : '',
    `BANDA OFICIAL CADASTRADA (${profile.bandMembers.length} integrantes — NÃO alterar formação silenciosamente nem inventar músicos fora do cadastro):\n${bandLines}`,
  ]
    .filter(Boolean)
    .join('\n')
}

function buildStyleVsBandReconciliationBlock(
  sunoStyle: string | null | undefined,
  profile: ArtistIdentityProfile | null,
): string {
  const styleText = String(sunoStyle ?? '').trim()
  const members = profile?.bandMembers ?? []
  if (!styleText || members.length === 0) return ''

  const styleNorm = styleText.toLowerCase()
  const styleMentions: string[] = []
  if (/pedal steel/.test(styleNorm)) styleMentions.push('pedal steel')
  if (/\bpiano\b/.test(styleNorm)) styleMentions.push('piano')
  if (/upright bass|contrabaixo/.test(styleNorm)) styleMentions.push('upright bass / contrabaixo acústico')
  if (/acoustic guitar|viol[aã]o/.test(styleNorm)) styleMentions.push('violão acústico')
  if (/brushed drums|brushed snare|drums|bateria/.test(styleNorm)) styleMentions.push('bateria com vassourinhas / brushed drums')
  if (/male chorus harmonies|harmony|harmonies|backing/.test(styleNorm)) styleMentions.push('harmonias vocais masculinas')

  const bandRoster = members
    .map((m) => `${m.name} (${m.officialInstrument || m.instrument || m.musicalRole})`)
    .join('; ')

  return [
    '=== ANÁLISE DE DIFERENÇA: INSTRUMENTOS DO STYLE × BANDA OFICIAL CADASTRADA ===',
    `- Instrumentos/elementos descritos no Style da gravação: ${styleMentions.join(', ') || styleText}.`,
    `- Formação visual oficial cadastrada de ${profile?.stageName || 'Daniel de Jesus'} (${members.length} músicos): ${bandRoster}.`,
    '- NOTA OBRIGATÓRIA DE VERDADE VISUAL: Não existe pianista, contrabaixista acústico nem músico extra de pedal steel cadastrados na BandSheet oficial. Você NÃO deve alterar a formação da banda silenciosamente nem inventar músicos extras não cadastrados. Em cada conceito (`bandLineupReconciliation`), proponha uma solução cinematográfica e musical coerente (ex.: Rodrigo Lima assumindo timbres melódicos/swells expressivos na Telecaster sunburst durante o interlúdio, Caio Moreira e Lucas Ribeiro nos dois violões acústicos, Felipe Rocha com vassourinhas/baquetas leves na bateria acústica e Marcelo Alves no baixo elétrico, tratando camadas de piano/pedal steel da gravação de forma honesta por meio de enquadramento, foco emocional no cantor/plateia/narrativa ou textura de arranjo ao vivo sem mostrar músicos inexistentes).',
  ].join('\n')
}

function buildCompactHistoryBlock(channelId: string | null, projectId: string, ownerUserId: string): {
  promptBlock: string
  corpus: {
    previousConcepts: Array<{ title: string; artisticConcept?: string; summaryScript?: string }>
    previousLocations: string[]
    previousWardrobes: string[]
    previousScripts: string[]
    previousBrolls: string[]
    rejectedScenes: string[]
    includeKnowledgeDocExemplars: boolean
  }
} {
  const catalogProjects = channelId
    ? projectRepository
        .list({ projectType: 'music' })
        .filter((p) => p.channelId === channelId && p.id !== projectId)
    : []
  const pastConcepts = channelId
    ? aiStudioRepository.listArtistPastConcepts(channelId, ownerUserId).filter((c) => c.projectId !== projectId)
    : []
  const rejectedEvents = channelId
    ? aiStudioRepository
        .listDecisionEvents({ ownerUserId, channelId })
        .filter((e) => e.decision === 'rejected')
    : []
  const memories = [
    ...aiStudioRepository.listMemoryItems({ ownerUserId, scope: 'user', includeCandidates: false }),
    ...(channelId
      ? aiStudioRepository.listMemoryItems({
          ownerUserId,
          scope: 'artist',
          channelId,
          includeCandidates: false,
        })
      : []),
  ]

  const pastLines: string[] = []
  for (const p of catalogProjects.slice(0, 6)) {
    pastLines.push(`- Projeto anterior "${p.name}": ${clampText(p.description, 160)}`)
  }
  for (const c of pastConcepts.slice(0, 8)) {
    pastLines.push(
      `- Conceito anterior "${c.title}" (${c.format}): locações=[${c.locations.join(', ')}]; figurinos=[${c.wardrobeLooks.join(', ')}]`,
    )
  }
  if (memories.length > 0) {
    pastLines.push(
      `- Preferências confirmadas na memória artística: ${memories
        .slice(0, 8)
        .map((m) => `${m.memoryKey}=${JSON.stringify(m.memoryValue)}`)
        .join(' | ')}`,
    )
  }

  return {
    promptBlock:
      pastLines.length > 0
        ? clampText(pastLines.join('\n'), 2400)
        : 'Nenhum clipe anterior no banco isolado deste piloto. Evite repetir figurinos das pranchas de referência e proponha 3 universos inéditos.',
    corpus: {
      previousConcepts: pastConcepts.map((c) => ({
        title: c.title,
        artisticConcept: c.artisticConcept,
        summaryScript: c.summaryScript,
      })),
      previousLocations: [
        ...catalogProjects.map((p) => `${p.name}: ${p.description}`),
        ...pastConcepts.flatMap((c) => c.locations),
      ],
      previousWardrobes: [
        ...catalogProjects.map((p) => p.description),
        ...pastConcepts.flatMap((c) => c.wardrobeLooks),
      ],
      previousScripts: [
        ...catalogProjects.map((p) => p.description),
        ...pastConcepts.map((c) => c.summaryScript).filter(Boolean),
      ],
      previousBrolls: pastConcepts.map((c) => c.brollStrategy).filter(Boolean),
      rejectedScenes: rejectedEvents.map((e) => e.reason),
      includeKnowledgeDocExemplars: true,
    },
  }
}

function buildCompleteMusicalContextBlock(ctx: CreativeGenerationContext): {
  text: string
  stats: {
    officialLyricsChars: number
    alignedCaptionsCount: number
    p02SectionsCount: number
    p03IntervalsCount: number
    p03SpokenBlocksCount: number
    p03ReviewFlaggedCount: number
    hasBpmAssessment: boolean
  }
} {
  const arcSummary = ctx.measuredAudioSummary.energyArc15sWindows
    .map((w) => `${Math.round(w.startSec)}-${Math.round(w.endSec)}s:rms=${w.avgRms.toFixed(3)}`)
    .join(' | ')
  const silenceSummary =
    ctx.measuredAudioSummary.majorSilenceWindows
      .map((s) => `${s.start.toFixed(1)}-${s.end.toFixed(1)}s (${s.duration.toFixed(1)}s)`)
      .join(', ') || 'nenhum silêncio absoluto longo (>1.2s)'

  const allCuesText = ctx.alignedCaptions
    .map((c, idx) => `${String(idx + 1).padStart(2, '0')}. [${c.start.toFixed(2)}s–${c.end.toFixed(2)}s] ${c.text}`)
    .join('\n')

  const interp = ctx.musicalInterpretation?.interpretation ?? null
  const p02Sections = interp?.sections ?? []
  const p02Block = interp
    ? [
        '=== INTERPRETAÇÃO MUSICAL APROVADA EM P02 (GERADA SOBRE EVIDÊNCIAS ESTRUTURADAS — SEM ESCUTA DIRETA DO WAV) ===',
        `Mensagem central: ${interp.meaningAndCentralMessage}`,
        `Arco narrativo e emocional: ${interp.narrativeAndEmotionalArc}`,
        `Relação vocal × instrumental: ${interp.vocalInstrumentalRelationship}`,
        interp.intensityPeaks.length > 0
          ? `Picos de intensidade:\n${interp.intensityPeaks
              .map((p) => `- ${formatSec(p.startSec)} → ${formatSec(p.endSec)} (${p.label}): ${p.intensityReason}`)
              .join('\n')}`
          : '',
        interp.spokenWordPassages.length > 0
          ? `Passagens faladas identificadas (Spoken Word):\n${interp.spokenWordPassages
              .map((s) => `- ${formatSec(s.startSec)} → ${formatSec(s.endSec)}: ${s.textSummary} — Função dramática: ${s.dramaticFunction}`)
              .join('\n')}`
          : '',
        interp.instrumentalAndSoloMoments.length > 0
          ? `Momentos instrumentais / solos:\n${interp.instrumentalAndSoloMoments
              .map((m) => `- ${formatSec(m.startSec)} → ${formatSec(m.endSec)} (${m.kind}): ${m.description} [certeza: ${m.instrumentCertaintyNote}]`)
              .join('\n')}`
          : '',
        `23 Seções interpretadas em P02 (${p02Sections.length} seções):\n${p02Sections
          .map(
            (sec, idx) =>
              `${idx + 1}. [${sec.startSec.toFixed(2)}s–${sec.endSec.toFixed(2)}s] ${sec.name} (${sec.sectionType} · energia=${sec.energyLevel} · papel=${sec.vocalRole}): ${sec.emotionalIntent} | P05 hint: ${sec.p05CoverageHint}`,
          )
          .join('\n')}`,
        `Oportunidades para o Mapa de Cobertura P05:\n- Cantor essencial: ${interp.coverageOpportunitiesForP05.singerEssentialMoments.join(' ; ')}\n- Banda/solos: ${interp.coverageOpportunitiesForP05.bandAndSoloMoments.join(' ; ')}\n- Blocos falados: ${interp.coverageOpportunitiesForP05.spokenConnectionMoments.join(' ; ')}\n- Continuidade emocional: ${interp.coverageOpportunitiesForP05.emotionalContinuityMoments.join(' ; ')}\n- B-rolls/narrativa: ${interp.coverageOpportunitiesForP05.cinematicBrollOpportunities.join(' ; ')}`,
        `Incertezas epistêmicas da P02 (preservar honestamente — NÃO afirmar como certeza absoluta):\n${interp.uncertainties
          .map((u) => `- ${u}`)
          .join('\n')}`,
      ]
        .filter(Boolean)
        .join('\n\n')
    : ''

  const intervals = ctx.temporalIntervals ?? []
  const spokenCount = intervals.filter((c) => c.subtype === 'spoken' || c.kind === 'fala').length
  const reviewFlagged = intervals.filter((c) => c.requiresReview)
  const p03Block =
    intervals.length > 0
      ? [
          `=== ESTRUTURA TEMPORAL REVISADA NA P03 (${intervals.length} INTERVALOS PRELIMINARES — P05 DECIDE COBERTURA FINAL; NÃO SÃO ${intervals.length} VÍDEOS) ===`,
          intervals.some((seg) => seg.reviewedChoice)
            ? 'Respeite as escolhas confirmadas pelo usuário em cada janela. Canto pede o cantor em cena, Instrumental pede cobertura sem canto, Plateia pede um plano do público sobre o áudio master e Banda + instrumental pede a banda tocando.'
            : '',
          intervals
            .map((seg, idx) => {
              const dur = Math.max(0, seg.end - seg.start).toFixed(2)
              const cls = seg.subtype || seg.kind || 'indefinido'
              const rev = seg.requiresReview ? ' [REVISÃO AUDITIVA PENDENTE]' : ''
              const subs =
                seg.subEvents && seg.subEvents.length > 0
                  ? ` | sub-eventos: ${seg.subEvents.map((se) => `${se.start.toFixed(2)}-${se.end.toFixed(2)}s ${se.label}`).join('; ')}`
                  : ''
              const reviewed = seg.reviewedChoice ? ` | escolha confirmada: ${MUSIC_STRUCTURE_CHOICE_LABELS[seg.reviewedChoice]}` : ''
              return `${String(idx + 1).padStart(2, '0')}. [${seg.start.toFixed(2)}s–${seg.end.toFixed(2)}s · ${dur}s] ${cls} · ${seg.section || seg.label}${rev}${subs}${reviewed}`
            })
            .join('\n'),
          reviewFlagged.length > 0
            ? `Incertezas acústicas/auditivas P03 ainda não confirmadas por escuta humana (${reviewFlagged.length} trechos — tratar com honestidade e flexibilidade visual):\n${reviewFlagged
                .map(
                  (seg) =>
                    `- ${seg.label} (${seg.start.toFixed(2)}–${seg.end.toFixed(2)}s): ${seg.classificationEvidence || seg.reason || 'ambiguidade DSP sem Demucs neural'}`,
                )
                .join('\n')}`
            : '',
        ]
          .filter(Boolean)
          .join('\n\n')
      : ''

  const bpmLine = ctx.bpmAssessment
    ? `Andamento / BPM (avaliação honesta P03): ${ctx.bpmAssessment.displayValue} (${ctx.bpmAssessment.displayHint}) — ${ctx.bpmAssessment.summaryNote}`
    : ''

  const activeLtxSpec = getLtxVersionSpec(resolveProductionLtxPreset(ctx.run.lipsyncWorkflowPreset))
  const prefConfig = ctx.run.productionConfig
  const preferencesLines = [
    `Apresentação: ${prefConfig?.presentationStyle || ctx.run.requestedFormat} (requestedFormat=${ctx.run.requestedFormat})`,
    `Formato editorial: ${prefConfig?.editorialFormat || 'hybrid'}`,
    `Proporção: ${ctx.run.aspectRatio} | Idioma: ${ctx.run.language || 'pt-BR'}`,
    `LipSync: modo=${prefConfig?.lipsyncCutDuration?.mode || 'intelligent'} | workflow=${activeLtxSpec.preset} (${activeLtxSpec.resolutionLabel}, ${activeLtxSpec.defaultFps}fps, limites catálogo ${activeLtxSpec.cutDurationBounds.minSec}–${activeLtxSpec.cutDurationBounds.catalogMaxSec}s)`,
    `Estratégia de B-roll: ${prefConfig?.brollResolutionStrategy || 'editor_ai'} (Editor com IA resolve B-rolls e montagem cinematográfica)`,
    `Modo do Editor com IA: ${prefConfig?.editingDirectorAutonomyMode || 'full_creative_director'}`,
    `Notas criativas do usuário: ${ctx.run.userCreativeNotes || ctx.projectDescription || 'sem restrições extras'}`,
  ].join('\n')

  const fullText = [
    `=== PREFERÊNCIAS E CONFIGURAÇÃO DA PRODUÇÃO ===\nMúsica: "${ctx.projectName}"\n${preferencesLines}`,
    `=== DADOS ACÚSTICOS MEDIDOS DO MASTER (EVIDÊNCIAS ESTRUTURADAS — A IA NÃO OUVIU O WAV BRUTO) ===\nDuração real medida: ${formatSec(ctx.measuredAudioSummary.durationSec)} | 1ª entrada vocal/fala: ${formatSec(ctx.measuredAudioSummary.firstVocalEntrySec)} | Última saída vocal: ${formatSec(ctx.measuredAudioSummary.lastVocalExitSec)} | Intervalos P03: ${intervals.length || ctx.cutsCount} | Onsets: ${ctx.measuredAudioSummary.detectedOnsetsCount}\n${bpmLine}\nJanelas de silêncio: ${silenceSummary}\nCurva de energia (janelas 15s): ${arcSummary}`,
    `=== STYLE DECLARADO PELO USUÁRIO (INTENÇÃO DE ARRANJO) ===\n${ctx.run.sunoStyle || 'não informado'}`,
    `=== LETRA OFICIAL COMPLETA ===\n${ctx.officialLyrics || '(instrumental / sem letra informada)'}`,
    allCuesText ? `=== TODOS OS ${ctx.alignedCaptions.length} VERSOS/FALAS ALINHADOS NO TEMPO REAL ===\n${allCuesText}` : '',
    p02Block,
    p03Block,
  ]
    .filter(Boolean)
    .join('\n\n')

  return {
    text: fullText,
    stats: {
      officialLyricsChars: (ctx.officialLyrics || '').length,
      alignedCaptionsCount: ctx.alignedCaptions.length,
      p02SectionsCount: p02Sections.length,
      p03IntervalsCount: intervals.length,
      p03SpokenBlocksCount: spokenCount,
      p03ReviewFlaggedCount: reviewFlagged.length,
      hasBpmAssessment: Boolean(ctx.bpmAssessment),
    },
  }
}

interface RawConceptItem {
  slotIndex?: number
  title?: string
  artisticConcept?: string
  format?: string
  musicalJustification?: string
  summaryScript?: string
  locations?: unknown
  wardrobeLooks?: unknown
  bandParticipation?: string
  microphoneRequirement?: string
  cinematographyLanguage?: string
  artistMovementDirection?: string
  lipsyncStrategy?: string
  brollStrategy?: string
  editingStrategy?: string
  technicalComplexity?: string
  estimatedVocalScenes?: number
  estimatedBrollScenes?: number
  creativeDossier?: CreativeConceptAuthorialDossier
}

interface CachedCreativeConceptsArtifact {
  schemaVersion: number
  promptVersion: string
  cacheKey: string
  provenance: CreativeConceptAuthorialProvenance
  webResearchSkipReason: string | null
  contextDeliveredSummary: CreativeGenerationAuthorialAudit['contextDeliveredSummary']
  promptText: string
  rawAiResponse: Record<string, unknown>
  atlasPostProcessingChanges: string[]
  concepts: RawConceptItem[]
}

function buildCreativeConceptsCacheKey(
  ctx: CreativeGenerationContext,
  stageDirector: { provider: string; model: string | null; effort: string | null },
  allowWebResearch: boolean,
): string {
  const payload = {
    schemaVersion: AI_STUDIO_CREATIVE_CONCEPTS_SCHEMA_VERSION,
    promptVersion: AI_STUDIO_CREATIVE_CONCEPTS_PROMPT_VERSION,
    provider: stageDirector.provider,
    model: stageDirector.model,
    effort: stageDirector.effort ?? 'medium',
    allowWebResearch,
    projectName: ctx.projectName,
    requestedFormat: ctx.run.requestedFormat,
    aspectRatio: ctx.run.aspectRatio,
    sunoStyle: ctx.run.sunoStyle ?? '',
    userCreativeNotes: ctx.run.userCreativeNotes ?? '',
    presentationStyle: ctx.run.productionConfig?.presentationStyle ?? null,
    editorialFormat: ctx.run.productionConfig?.editorialFormat ?? null,
    brollResolutionStrategy: ctx.run.productionConfig?.brollResolutionStrategy ?? null,
    lipsyncWorkflowPreset: ctx.run.lipsyncWorkflowPreset ?? null,
    officialLyricsSha: sha256Text(ctx.officialLyrics || ''),
    captionsCount: ctx.alignedCaptions.length,
    p02InterpSha: ctx.musicalInterpretation
      ? sha256Text(JSON.stringify(ctx.musicalInterpretation.interpretation))
      : null,
    p03IntervalsSha:
      ctx.temporalIntervals && ctx.temporalIntervals.length > 0
        ? sha256Text(
            JSON.stringify(
              ctx.temporalIntervals.map((c) => [c.start, c.end, c.kind, c.subtype, c.requiresReview, ...(c.reviewedChoice ? [c.reviewedChoice] : [])]),
            ),
          )
        : null,
    artistProfileSha: ctx.artistProfile
      ? sha256Text(
          JSON.stringify({
            stageName: ctx.artistProfile.stageName,
            immutablePhysicalTraits: ctx.artistProfile.immutablePhysicalTraits,
            tattoos: ctx.artistProfile.tattoos,
            durablePreferences: ctx.artistProfile.durablePreferences,
            bandMembers: ctx.artistProfile.bandMembers.map((m) => [m.name, m.musicalRole, m.officialInstrument]),
          }),
        )
      : null,
  }
  return sha256Text(JSON.stringify(payload)).slice(0, 24)
}

function validateThreeConceptsDistinctness(items: RawConceptItem[]): { valid: true } | { valid: false; reason: string } {
  const titles = items.map((it) => String(it.title ?? '').trim().toLowerCase())
  if (new Set(titles).size < 3) {
    return {
      valid: false,
      reason: 'Duas ou mais propostas repetiram o mesmo título. Crie 3 títulos e universos genuinamente distintos.',
    }
  }
  const locationSets = items.map((it) => {
    const locs = sanitizeStringArrayStrict(it.locations)
    const dossierVenue = it.creativeDossier?.venueAndArchitecture ?? ''
    return new Set(
      `${locs.join(' ')} ${dossierVenue}`
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((w) => w.length >= 5),
    )
  })
  for (let a = 0; a < 3; a += 1) {
    for (let b = a + 1; b < 3; b += 1) {
      const setA = locationSets[a]!
      const setB = locationSets[b]!
      if (setA.size >= 4 && setB.size >= 4) {
        let inter = 0
        for (const w of setA) if (setB.has(w)) inter += 1
        const union = setA.size + setB.size - inter
        if (union > 0 && inter / union >= 0.72) {
          return {
            valid: false,
            reason: `As Opções ${a + 1} e ${b + 1} compartilham arquitetura/locação excessivamente semelhante (${Math.round((inter / union) * 100)}% sobreposição). Diferencie radicalmente os 3 espaços e propostas.`,
          }
        }
      }
    }
  }
  return { valid: true }
}

function validateLiveShowAudienceConstraint(
  items: RawConceptItem[],
  mandatoryLiveAudience: boolean,
): { valid: true } | { valid: false; reason: string } {
  if (!mandatoryLiveAudience) return { valid: true }

  const emptyStagePatterns = [
    /\best[aá]dio\s+vazio\b/i,
    /\barena\s+(?:vazia|sem\s+p[uú]blico|deserta)\b/i,
    /\bpalco\s+(?:vazio|deserto|sem\s+plateia|sem\s+p[uú]blico)\b/i,
    /\barquibancadas?\s+(?:vazias?|desertas?)\b/i,
    /\bsem\s+(?:plateia|p[uú]blico)\s+(?:presente|vis[ií]vel|no\s+local)\b/i,
  ]
  const stripNegations = (text: string) =>
    text
      .replace(/\b(?:n[aã]o|nunca|jamais|proibid[oa]|evitar|sem\s+nunca)\s+[^.;,\n]+/gi, ' ')
      .replace(/\((?:n[aã]o|proibid[oa]|sem)[^)]*\)/gi, ' ')

  for (let idx = 0; idx < items.length; idx += 1) {
    const it = items[idx]!
    const combined = [
      it.title,
      it.artisticConcept,
      it.summaryScript,
      ...(sanitizeStringArrayStrict(it.locations)),
      it.creativeDossier?.venueAndArchitecture,
      it.creativeDossier?.scenography,
      it.creativeDossier?.audiencePlan?.sizeAndProfile,
      it.creativeDossier?.audiencePlan?.positioning,
      it.creativeDossier?.audiencePlan?.stageAudienceRelation,
      it.brollStrategy,
    ]
      .filter(Boolean)
      .join('\n')

    const positiveText = stripNegations(combined)
    for (const rx of emptyStagePatterns) {
      if (rx.test(positiveText)) {
        return {
          valid: false,
          reason: `Opção ${idx + 1} ("${it.title}") sugeriu palco/arena sem plateia, violando a obrigatoriedade de Show ao vivo com plateia.`,
        }
      }
    }
    if (!/\b(plateia|p[uú]blico|audi[eê]ncia|pessoas|fam[ií]lias|congrega[cç][aã]o|espectadores|multid[aã]o|fileiras)\b/i.test(combined)) {
      return {
        valid: false,
        reason: `Opção ${idx + 1} ("${it.title}") não especificou a presença e arquitetura da plateia, obrigatória neste Show ao vivo.`,
      }
    }
    const fmt = String(it.format ?? '').trim().toLowerCase()
    if (fmt !== 'live_show' && fmt !== 'hybrid') {
      return {
        valid: false,
        reason: `Opção ${idx + 1} ("${it.title}") usou formato "${fmt}", fugindo de Show ao vivo / Híbrido solicitado pelo usuário.`,
      }
    }
  }
  return { valid: true }
}

/**
 * Orquestra a Direção Criativa Autoral (`creative_direction`) usando a IA selecionada
 * (`claude`, `codex` ou `antigravity`), SEM impor templates visuais ou presets de câmera/luz,
 * entregando contexto integral de P02+P03+Identidade e registrando proveniência verificável.
 */
export class AiStudioCreativeConceptService implements CreativeConceptGenerator {
  private readonly agy: AntigravityService | null
  private readonly aiRouter: AiStudioStructuredStepRunner

  constructor(agy?: AntigravityService, aiRouter?: AiStudioStructuredStepRunner | null) {
    this.agy = agy ?? null
    this.aiRouter =
      aiRouter ??
      new AiStudioStructuredAiRouter({
        antigravityService: this.agy ?? new AntigravityService(),
      })
  }

  async generateResearchAndThreeConcepts(
    ctx: CreativeGenerationContext,
    executor: AtlasToolsExecutor,
  ): Promise<CreativeGenerationResult> {
    if (ctx.signal?.aborted) {
      throw new AiTurnPausedError()
    }
    const stageDirector = resolveEffectiveStageDirector(ctx.run.productionConfig, 'creative_direction')
    const effectiveEffort = stageDirector.effort ?? 'medium'
    const allowWebResearch = ctx.run.productionConfig?.creativeFreedom?.allowWebResearch !== false
    const mandatoryLiveAudience = isMandatoryLiveAudienceProduction(ctx)
    const authContext = { authenticatedUserId: ctx.ownerUserId, authVerified: true as const }

    const forwardAiStatus = (
      stage: 'generating_research' | 'generating_concepts' | 'auditing_originality',
      ev: AiTurnProgressEvent,
    ) => {
      if (ev.phase === 'completed' || ev.phase === 'failed' || ev.phase === 'paused') return
      ctx.onProgress?.(stage, {
        phase: ev.phase,
        stageLabel: ev.message,
        conversationId: ev.conversationId ?? null,
        attempt: ev.attempt,
        maxAttempts: ev.maxAttempts,
        confirmedStillProcessing: ev.confirmedStillProcessing,
      })
    }

    const extractValidResearchSources = (
      rawResearch: Record<string, unknown>,
      accessedAt: string,
    ): Array<{
      title: string
      url: string
      accessedAt: string
      visuallyInspected: boolean
      accessMode: 'metadata_or_article_verified'
      observation: string
      originalAdaptation: string
    }> => {
      const rawList = Array.isArray(rawResearch.sources) ? rawResearch.sources : []
      const validSources: Array<{
        title: string
        url: string
        accessedAt: string
        visuallyInspected: boolean
        accessMode: 'metadata_or_article_verified'
        observation: string
        originalAdaptation: string
      }> = []

      for (const item of rawList) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Record<string, unknown>
        const title = String(rec.title ?? '').trim()
        const url = normalizeValidSpecificUrl(String(rec.url ?? ''))
        const observation = String(rec.observation ?? '').trim()
        const originalAdaptation = String(rec.originalAdaptation ?? '').trim()
        if (title.length < 3 || !url || observation.length < 10 || originalAdaptation.length < 10) continue
        validSources.push({
          title,
          url,
          accessedAt,
          visuallyInspected: false,
          accessMode: 'metadata_or_article_verified',
          observation,
          originalAdaptation,
        })
      }
      return validSources
    }

    const validateRawConceptsComplete = (
      raw: Record<string, unknown>,
    ): { valid: true; items: RawConceptItem[] } | { valid: false; reason: string } => {
      const arr = Array.isArray(raw.concepts) ? (raw.concepts as RawConceptItem[]) : []
      if (arr.length < 3) {
        return {
          valid: false,
          reason: `O agente de direção criativa retornou apenas ${arr.length} conceito(s) (obrigatório gerar 3 conceitos comparáveis completos).`,
        }
      }
      const topThree = arr.slice(0, 3)
      for (let idx = 0; idx < 3; idx += 1) {
        const item = topThree[idx]
        const slotIndex = idx + 1
        const title = String(item?.title ?? '').trim()
        const musicalJustification = String(item?.musicalJustification ?? '').trim()
        const summaryScript = String(item?.summaryScript ?? '').trim()
        const locations = sanitizeStringArrayStrict(item?.locations)
        const wardrobeLooks = sanitizeStringArrayStrict(item?.wardrobeLooks)
        const cinematographyLanguage = String(item?.cinematographyLanguage ?? '').trim()
        const artistMovementDirection = String(item?.artistMovementDirection ?? '').trim()
        const editingStrategy = String(item?.editingStrategy ?? '').trim()
        if (
          title.length < 2 ||
          musicalJustification.length < 10 ||
          summaryScript.length < 10 ||
          locations.length === 0 ||
          wardrobeLooks.length === 0 ||
          cinematographyLanguage.length < 5 ||
          artistMovementDirection.length < 5 ||
          editingStrategy.length < 5
        ) {
          return {
            valid: false,
            reason: `Conceito da Opção ${slotIndex} veio incompleto do agente de direção criativa (nenhum campo autoral será preenchido com fallback genérico; reformule completamente).`,
          }
        }
      }
      const distinctCheck = validateThreeConceptsDistinctness(topThree)
      if (!distinctCheck.valid) return distinctCheck
      const audienceCheck = validateLiveShowAudienceConstraint(topThree, mandatoryLiveAudience)
      if (!audienceCheck.valid) return audienceCheck
      return { valid: true, items: topThree }
    }

    const artistSummary = buildCompleteArtistSummary(ctx.artistProfile, ctx.channelName)
    const styleVsBandBlock = buildStyleVsBandReconciliationBlock(ctx.run.sunoStyle, ctx.artistProfile)
    const history = buildCompactHistoryBlock(ctx.channelId, ctx.projectId, ctx.ownerUserId)
    const musicalContext = buildCompleteMusicalContextBlock(ctx)

    // Verificação de cache versionado de proveniência em disco (`03_Direcao/creative-concepts-ai.json`)
    const cacheKey = buildCreativeConceptsCacheKey(ctx, stageDirector, allowWebResearch)
    const workspaceRoot = ctx.workspaceRootDir || ctx.run.workspaceFolderPath || null
    const cacheFilePath = workspaceRoot
      ? path.join(workspaceRoot, '03_Direcao', 'creative-concepts-ai.json')
      : null

    if (!ctx.forceRegenerate && cacheFilePath && fs.existsSync(cacheFilePath)) {
      try {
        const cached = JSON.parse(fs.readFileSync(cacheFilePath, 'utf8')) as CachedCreativeConceptsArtifact
        if (
          cached.schemaVersion === AI_STUDIO_CREATIVE_CONCEPTS_SCHEMA_VERSION &&
          cached.promptVersion === AI_STUDIO_CREATIVE_CONCEPTS_PROMPT_VERSION &&
          cached.cacheKey === cacheKey &&
          Array.isArray(cached.concepts) &&
          cached.concepts.length === 3
        ) {
          const revalidated = validateRawConceptsComplete({ concepts: cached.concepts })
          if (revalidated.valid) {
            logger.info('ai_studio.creative_concepts.cache_hit', {
              runId: ctx.run.id,
              cacheKey,
              provider: cached.provenance.provider,
              model: cached.provenance.canonicalModel || cached.provenance.requestedModel,
              originalExecutedAt: cached.provenance.executedAt,
              originalDurationMs: cached.provenance.durationMs,
            })
            const cachedProvenance: CreativeConceptAuthorialProvenance = {
              ...cached.provenance,
              cacheHit: true,
            }
            const persisted = await this.persistConceptsAtomically(
              ctx,
              executor,
              revalidated.items,
              ctx.existingResearchSources,
              cachedProvenance,
              authContext,
            )
            const reports = this.evaluateOriginality(
              ctx,
              revalidated.items,
              ctx.existingResearchSources,
              history.corpus,
              allowWebResearch,
            )
            return {
              researchSources: aiStudioRepository.listResearchSources(ctx.run.id, ctx.ownerUserId),
              concepts: persisted,
              originalityReports: reports,
              authorialAudit: {
                provider: cachedProvenance.provider,
                requestedModel: cachedProvenance.requestedModel,
                canonicalModel: cachedProvenance.canonicalModel,
                effort: cachedProvenance.effort,
                executedAt: cachedProvenance.executedAt,
                durationMs: cachedProvenance.durationMs,
                cacheHit: true,
                cacheKey,
                promptSha256: cachedProvenance.promptSha256,
                promptChars: cached.promptText.length,
                rawResponseSha256: cachedProvenance.rawResponseSha256,
                rawAudioSent: false,
                imagesSent: false,
                webResearchExecuted: cachedProvenance.webResearchExecuted,
                webResearchSkipReason: cached.webResearchSkipReason,
                presetBlueprintImposed: false,
                contextDeliveredSummary: cached.contextDeliveredSummary,
                atlasPostProcessingChanges: cached.atlasPostProcessingChanges,
                provenanceArtifactPath: cacheFilePath,
              },
            }
          }
        }
      } catch {
        /* cache corrompido ou incompatível — gera novamente via IA */
      }
    }

    // Estágio 1: Pesquisa Audiovisual Externa — EXECUTADA SOMENTE SE AUTORIZADA (`allowWebResearch !== false`)
    let researchSources = ctx.existingResearchSources
    let webResearchExecuted = false
    let webResearchSkipReason: string | null = null

    if (!allowWebResearch) {
      webResearchSkipReason =
        'Pesquisa externa desabilitada nas preferências da produção (`creativeFreedom.allowWebResearch = false`); respeitada integralmente sem consultas ou URLs inventadas.'
      logger.info('ai_studio.creative_concepts.web_research_skipped', {
        runId: ctx.run.id,
        reason: webResearchSkipReason,
      })
    } else if (researchSources.length < 3) {
      webResearchExecuted = true
      ctx.onProgress?.('generating_research', {
        phase: 'running',
        stageLabel: 'Pesquisando referências cinematográficas e audiovisuais...',
        confirmedStillProcessing: true,
      })
      const researchPrompt = [
        'Você é o Especialista 1 — Pesquisa Cinematográfica e Audiovisual do Atlas AI Studio.',
        'Sua tarefa é produzir de 6 a 8 referências reais, específicas e verificáveis (videoclipes musicais relevantes ao gênero/atmosfera, artigos técnicos de direção de fotografia, iluminação motivada, direção de performance ou edição musical) para embasar a direção criativa desta música.',
        'REGRAS OBRIGATÓRIAS:',
        '- Responda em Português do Brasil.',
        '- Cada `url` deve ser uma URL HTTPS específica (PROIBIDO usar homepage genérica como https://youtube.com/ ou https://imdb.com/).',
        '- Em `observation`, descreva tecnicamente o que torna aquela obra/artigo relevante.',
        '- Em `originalAdaptation`, explique como adaptar o princípio cinematográfico de forma 100% original para esta música.',
        '- NÃO repetir locações ou conceitos já usados nos projetos anteriores deste artista.',
        '',
        musicalContext.text,
        '',
        '=== ARTISTA ===',
        artistSummary,
        '',
        '=== HISTÓRICO ANTI-REPETIÇÃO DO ARTISTA ===',
        history.promptBlock,
        '',
        'Retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ].join('\n')

      const rawResearchOutcome = await this.aiRouter.runStructuredStep({
        provider: stageDirector.provider,
        stageId: 'creative_direction',
        model: stageDirector.model,
        effort: effectiveEffort,
        schemaFile: 'ai-studio-research-sources-schema.json',
        schema: RESEARCH_SOURCES_JSON_SCHEMA,
        prompt: clampText(researchPrompt, 24_000),
        invalidMessage: 'O agente de pesquisa não retornou fontes válidas em JSON estruturado.',
        timeoutMs: 210_000,
        printTimeout: '3m',
        requestKey: `creative_research:${ctx.run.id}`,
        signal: ctx.signal,
        trackLiveness: true,
        onStatus: (ev) => forwardAiStatus('generating_research', ev),
        validateResult: (raw) => {
          const valid = extractValidResearchSources(raw, new Date().toISOString())
          if (valid.length < 3) {
            return {
              valid: false,
              reason: `O agente de pesquisa retornou apenas ${valid.length} fonte(s) válida(s) com URL específica (mínimo 3).`,
              recoverable: true,
            }
          }
          return { valid: true }
        },
      })
      const rawResearch = rawResearchOutcome.data

      if (ctx.signal?.aborted) {
        throw new AiTurnPausedError()
      }

      const validSources = extractValidResearchSources(rawResearch, new Date().toISOString())
      if (validSources.length < 3) {
        throw new Error(
          `O agente de pesquisa retornou apenas ${validSources.length} fonte(s) válida(s) com URL específica (mínimo 3). Tente novamente.`,
        )
      }

      const saveRes = await executor.execute(
        'save_research_sources',
        {
          projectId: ctx.projectId,
          runId: ctx.run.id,
          ownerUserId: ctx.ownerUserId,
          requestId: `auto-research-${ctx.run.id}-${Date.now()}`,
          sources: validSources,
        },
        authContext,
      )
      if (saveRes.status !== 'ok') {
        throw new Error(saveRes.error?.message || 'Falha ao persistir fontes da pesquisa audiovisual.')
      }
      researchSources = aiStudioRepository.listResearchSources(ctx.run.id, ctx.ownerUserId)
    }

    if (ctx.signal?.aborted) {
      throw new AiTurnPausedError()
    }

    // Estágio 2: Direção Criativa Autoral (SEM preset visual imposto pelo Atlas!)
    ctx.onProgress?.('generating_concepts', {
      phase: 'running',
      stageLabel: 'Diretor Criativo autoral elaborando 3 propostas cinematográficas distintas...',
      confirmedStillProcessing: true,
    })

    const researchBlock =
      researchSources.length > 0
        ? researchSources
            .slice(0, 8)
            .map(
              (s, idx) =>
                `${idx + 1}. ${s.title} (${s.url})\n   Observação: ${clampText(s.observation, 180)}\n   Adaptação: ${clampText(s.originalAdaptation, 180)}`,
            )
            .join('\n')
        : 'Nenhuma pesquisa web externa executada nesta etapa (respeitando autorização de contexto local/estruturado).'

    const formatGuardrailBlock = mandatoryLiveAudience
      ? [
          '=== MANDATO DO FORMATO ESCOLHIDO PELO PROPRIETÁRIO: SHOW AO VIVO + HÍBRIDO + PLATEIA OBRIGATÓRIA ===',
          '- TODAS AS 3 PROPOSTAS devem respeitar integralmente o formato **Show ao vivo com plateia real** (use `format: "live_show"` ou `"hybrid"` ancorado em uma apresentação real ao vivo com plateia e banda).',
          '- PROIBIDO ABSOLUTO em qualquer uma das 3 propostas: palco vazio, estádio/arena deserta, banda ausente, cantor fora do palco durante a performance ao vivo, cenários incompatíveis entre ângulos da mesma apresentação ou adição de som artificial de plateia sobre o áudio master.',
          '- Para garantir 3 propostas GENUINAMENTE DIFERENTES (não variações superficiais do mesmo palco/luz!), diferencie radicalmente entre Opção 1, Opção 2 e Opção 3: (a) tipo de arquitetura/espaço real de show e sua relação física com o público, (b) linguagem cenográfica e de iluminação autoral própria de cada conceito, (c) figurinos inéditos próprios de cada conceito, (d) gramática de câmera e movimentação do cantor, e (e) abordagem híbrida/narrativa distinta para B-rolls e montagem no Editor com IA.',
          '- Em cada proposta (`creativeDossier.audiencePlan`), planeje explicitamente: dimensão e perfil do público, posicionamento espacial, relação palco-plateia, iluminação sobre o público, reações humanas naturais (sem clichê estereotipado), momentos de maior envolvimento (ex.: Fala de convocação e Refrão final), perspectivas de câmera que integrem o público no espaço cinematográfico sem precisar exibir plateia em todo close-up, continuidade espacial e garantia de 0 som artificial de plateia no áudio master.',
        ].join('\n')
      : [
          '=== LIBERDADE ARTÍSTICA E DIVERSIDADE ===',
          '- Crie 3 conceitos verdadeiramente distintos entre si em arquitetura, cenografia, iluminação, figurino, linguagem de câmera e narrativa, respeitando o formato solicitado pelo usuário.',
        ].join('\n')

    const userCreativeDirectiveBlock = buildMandatoryUserCreativeDirectiveBlock(
      ctx.run.userCreativeNotes,
      'concepts',
    )

    const buildConceptsPrompt = (repairNotes?: string) =>
      [
        'Você é o Diretor Cinematográfico e Roteirista Autoral do Atlas Studio.',
        'Você tem LIBERDADE ARTÍSTICA REAL para criar EXATAMENTE 3 propostas cinematográficas originais, sofisticadas, viáveis e profundamente distintas entre si (`slotIndex`: 1, 2 e 3) em Português do Brasil, prontas para o proprietário comparar e escolher a direção vencedora.',
        'IMPORTANTE: O Atlas NÃO impôs nenhum preset de paleta, lente, iluminação, movimento de câmera ou ritmo de edição. Todas as escolhas estéticas e cinematográficas pertencem genuinamente à sua direção autoral.',
        '',
        ...(userCreativeDirectiveBlock ? [userCreativeDirectiveBlock, ''] : []),
        '=== HONESTIDADE EPISTÊMICA E GOVERNANÇA ===',
        '- Você recebeu APENAS dados estruturados (letra oficial, Style, evidências acústicas medidas, interpretação P02 e mapa temporal P03). Você NÃO ouviu diretamente o arquivo WAV bruto e NÃO viu imagens/CharacterSheets. Nunca afirme ter escutado o áudio bruto diretamente; respeite e preserve as incertezas listadas em P02/P03 (ex.: ambiguidade de BPM ~67/133,9 vs Style 72; subtrechos DSP pendentes de escuta humana em 03:14–03:26 e na coda final 04:30–04:44).',
        '- P04 desenvolve a INTENÇÃO ARTÍSTICA, não a conta final de vídeos/imagens: os intervalos da P03 são preliminares e NÃO representam automaticamente o número final de gerações de vídeo. A decisão temporal definitiva de cobertura (o que vai para ComfyUI LipSync × banda × plateia × B-roll no Editor com IA) pertence à P05. Preencha `creativeDossier.coverageIntentForP05` com orientação rica para a P05 sem impor cota fixa de 100% ComfyUI.',
        '- NÃO escolha um conceito vencedor automaticamente — entregue 3 propostas igualmente fortes, viáveis e autorais.',
        '',
        formatGuardrailBlock,
        '',
        '=== LIMITES TÉCNICOS REAIS DE PRODUÇÃO E IDENTIDADE (GUARDRAILS — NÃO PRESETS ESTÉTICOS) ===',
        `- ${PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE}`,
        `- ${PERMANENT_LIPSYNC_FRAMING_DIRECTIVE}`,
        `- ${PERMANENT_INSTRUMENTAL_LTX23_DIRECTIVE}`,
        `- ${PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE}`,
        `- Elementos permanentes (imutáveis): ${PERMANENT_IDENTITY_ELEMENTS.join(', ')}.`,
        `- Elementos variáveis por produção (crie universos e figurinos inéditos): ${VARIABLE_PRODUCTION_ELEMENTS.join(', ')}.`,
        '- Abandone qualquer aparência de videoclipe de fotos estáticas repetitivas: planeje movimentação orgânica do cantor no palco, atuação diferenciada entre os 3 blocos de FALA (Spoken Word) e os blocos de CANTO, interação genuína com a banda e com o público, direção multicâmera, planos gerais/médios/close-ups expressivos e variação real de intensidade visual com continuidade espacial.',
        '- Respeite limitações reais do LipSync LTX-2.3 HQ-A (1600×896, 24fps): rosto/boca visíveis nas falas e versos de LipSync; PROIBIDO órbitas 360° rápidas ou movimentos fisicamente inviáveis durante LipSync; microfone nunca obstruindo os lábios; NÃO fixar cortes mecânicos do Editor nesta etapa (deixe potencial cinematográfico aberto para o Editor com IA).',
        '- Evite repetir clichês/exemplos de manuais antigos (catedral de vitral, estação ferroviária, estufa botânica, oficina de bicicletas/marcenaria/costura, pai acamado, camarim, passagem de som, enrolar cabos, terno azul-petróleo 3 peças, camisa preta fosca lisa, camurça tabaco).',
        '- Em `estimatedVocalScenes` e `estimatedBrollScenes`, forneça apenas uma ordem de grandeza preliminar e indique explicitamente em `creativeDossier.preliminaryEstimateNote` que a decisão final de quantidade e cobertura pertence exclusivamente à P05.',
        '',
        '=== IDENTIDADE ARTÍSTICA PERMANENTE E BANDA CADASTRADA (RESPEITAR INTEGRALMENTE) ===',
        artistSummary,
        '',
        styleVsBandBlock,
        '',
        '=== MEMÓRIA E HISTÓRICO ANTI-REPETIÇÃO ===',
        history.promptBlock,
        '',
        musicalContext.text,
        '',
        '=== REFERÊNCIAS DE PESQUISA ===',
        clampText(researchBlock, 2200),
        repairNotes ? `\n=== AJUSTES OBRIGATÓRIOS SOLICITADOS PELA VALIDAÇÃO TÉCNICA ===\n${repairNotes}` : '',
        '',
        'Retorne EXCLUSIVAMENTE JSON válido seguindo rigorosamente o schema fornecido, com 3 propostas completas (`slotIndex` 1, 2 e 3), preenchendo integralmente `creativeDossier` em cada uma.',
      ]
        .filter(Boolean)
        .join('\n')

    const initialPromptFull = buildConceptsPrompt()
    const MAX_PROMPT_CHARS = 72_000
    const wasContextTruncated = initialPromptFull.length > MAX_PROMPT_CHARS
    const promptToSend = wasContextTruncated ? clampText(initialPromptFull, MAX_PROMPT_CHARS) : initialPromptFull

    const parseThreeConcepts = (raw: Record<string, unknown>): RawConceptItem[] => {
      const checked = validateRawConceptsComplete(raw)
      if (!checked.valid) {
        throw new Error(checked.reason)
      }
      return checked.items
    }

    const startedAtMs = Date.now()
    const conceptStepOutcome = await this.aiRouter.runStructuredStep({
      provider: stageDirector.provider,
      stageId: 'creative_direction',
      model: stageDirector.model,
      effort: effectiveEffort,
      schemaFile: 'ai-studio-three-concepts-schema.json',
      schema: THREE_CONCEPTS_JSON_SCHEMA,
      prompt: promptToSend,
      invalidMessage: 'O agente de direção criativa não retornou os 3 conceitos em JSON estruturado.',
      timeoutMs: 360_000,
      printTimeout: '6m',
      requestKey: `creative_concepts:${ctx.run.id}`,
      signal: ctx.signal,
      trackLiveness: true,
      onStatus: (ev) => forwardAiStatus('generating_concepts', ev),
      validateResult: (raw) => {
        const checked = validateRawConceptsComplete(raw)
        return checked.valid ? { valid: true } : { valid: false, reason: checked.reason, recoverable: true }
      },
    })
    let rawConceptsObj = conceptStepOutcome.data
    let activePromptSent = promptToSend
    let activeProvenanceMeta = conceptStepOutcome.provenance

    if (ctx.signal?.aborted) {
      throw new AiTurnPausedError()
    }
    let candidateItems = parseThreeConcepts(rawConceptsObj)

    // Estágio 3: Auditoria de Originalidade Semântica + reformulação pela própria IA em caso de colisão grave
    ctx.onProgress?.('auditing_originality', {
      phase: 'running',
      stageLabel: 'Auditando originalidade semântica, banda e coerência dos 3 conceitos...',
      confirmedStillProcessing: true,
    })

    let auditResults = this.evaluateOriginality(
      ctx,
      candidateItems,
      researchSources,
      history.corpus,
      allowWebResearch,
    )
    const hardIssues = auditResults.flatMap((r) => {
      const colls = r.report.collisions
        .filter((c) => c.severity === 'error')
        .map((c) => `Slot ${r.slotIndex}: ${c.explanation}`)
      const missingBand =
        r.report.instrumentalLineupAudit.missingEligibleBandMembers.length > 0
          ? [
              `Slot ${r.slotIndex}: mencione explicitamente na banda todos os integrantes cadastrados relevantes (${r.report.instrumentalLineupAudit.missingEligibleBandMembers.join(', ')}).`,
            ]
          : []
      return [...colls, ...missingBand]
    })

    const atlasPostProcessingChanges: string[] = []
    if (hardIssues.length > 0 && !ctx.signal?.aborted) {
      const repairNotes = hardIssues.slice(0, 10).join('\n- ')
      const repairPromptFull = buildConceptsPrompt(
        `Reformule os trechos sinalizados pela auditoria técnica mantendo 100% da sua autoria artística:\n- ${repairNotes}`,
      )
      const repairPrompt = clampText(repairPromptFull, MAX_PROMPT_CHARS)
      const repairOutcome = await this.aiRouter.runStructuredStep({
        provider: stageDirector.provider,
        stageId: 'creative_direction',
        model: stageDirector.model,
        effort: effectiveEffort,
        schemaFile: 'ai-studio-three-concepts-schema.json',
        schema: THREE_CONCEPTS_JSON_SCHEMA,
        prompt: repairPrompt,
        invalidMessage: 'Falha ao reformular conceitos após validação de originalidade/banda.',
        timeoutMs: 300_000,
        printTimeout: '5m',
        requestKey: `creative_concepts_repair:${ctx.run.id}`,
        signal: ctx.signal,
        trackLiveness: true,
        maxResumeAttempts: 1,
        maxFreshRetries: 0,
        onStatus: (ev) => forwardAiStatus('auditing_originality', ev),
        validateResult: (raw) => {
          const checked = validateRawConceptsComplete(raw)
          return checked.valid ? { valid: true } : { valid: false, reason: checked.reason, recoverable: true }
        },
      })
      rawConceptsObj = repairOutcome.data
      activePromptSent = repairPrompt
      activeProvenanceMeta = repairOutcome.provenance
      candidateItems = parseThreeConcepts(rawConceptsObj)
      auditResults = this.evaluateOriginality(
        ctx,
        candidateItems,
        researchSources,
        history.corpus,
        allowWebResearch,
      )
      atlasPostProcessingChanges.push(
        `1 rodada de reformulação devolvida à própria IA (${hardIssues.length} apontamento(s) de auditoria técnica/banda; 0 reescritas manuais do Atlas).`,
      )
    }

    if (ctx.signal?.aborted) {
      throw new AiTurnPausedError()
    }

    const totalDurationMs = Date.now() - startedAtMs
    const executedAt = new Date().toISOString()
    const rawResponseSha256 = sha256Text(JSON.stringify(rawConceptsObj))
    const finalPromptSha256 = sha256Text(activePromptSent)

    // Verifica e registra qualquer ajuste técnico mínimo (ex.: normalização de comprimento de título >195 chars)
    for (let idx = 0; idx < candidateItems.length; idx += 1) {
      const rawTitle = String(candidateItems[idx]!.title ?? '').trim()
      if (rawTitle.length > 195) {
        atlasPostProcessingChanges.push(`Slot ${idx + 1}: título aparado de ${rawTitle.length} para 195 caracteres por limite de schema.`)
      }
    }

    const provenance: CreativeConceptAuthorialProvenance = {
      provider: activeProvenanceMeta.provider,
      requestedModel: activeProvenanceMeta.requestedModel,
      canonicalModel: activeProvenanceMeta.canonicalModel,
      effort: activeProvenanceMeta.effort ?? effectiveEffort,
      executedAt,
      durationMs: totalDurationMs,
      promptSha256: finalPromptSha256,
      rawResponseSha256,
      cacheKey,
      cacheHit: false,
      rawAudioSent: false,
      imagesSent: false,
      webResearchExecuted,
      atlasPostProcessingChanges,
    }

    const contextDeliveredSummary: CreativeGenerationAuthorialAudit['contextDeliveredSummary'] = {
      ...musicalContext.stats,
      registeredBandMembersCount: ctx.artistProfile?.bandMembers?.length ?? 0,
      wasContextTruncated,
    }

    let provenanceArtifactPath: string | null = null
    if (workspaceRoot) {
      const artifactPayload: CachedCreativeConceptsArtifact = {
        schemaVersion: AI_STUDIO_CREATIVE_CONCEPTS_SCHEMA_VERSION,
        promptVersion: AI_STUDIO_CREATIVE_CONCEPTS_PROMPT_VERSION,
        cacheKey,
        provenance,
        webResearchSkipReason,
        contextDeliveredSummary,
        promptText: activePromptSent,
        rawAiResponse: rawConceptsObj,
        atlasPostProcessingChanges,
        concepts: candidateItems,
      }
      const written = writeAtomicJsonArtifact(
        workspaceRoot,
        '03_Direcao',
        'creative-concepts-ai.json',
        artifactPayload,
      )
      provenanceArtifactPath = written.absolutePath
    }

    const persistedConcepts = await this.persistConceptsAtomically(
      ctx,
      executor,
      candidateItems,
      researchSources,
      provenance,
      authContext,
    )

    return {
      researchSources: aiStudioRepository.listResearchSources(ctx.run.id, ctx.ownerUserId),
      concepts: persistedConcepts,
      originalityReports: auditResults,
      authorialAudit: {
        provider: provenance.provider,
        requestedModel: provenance.requestedModel,
        canonicalModel: provenance.canonicalModel,
        effort: provenance.effort,
        executedAt: provenance.executedAt,
        durationMs: provenance.durationMs,
        cacheHit: false,
        cacheKey,
        promptSha256: finalPromptSha256,
        promptChars: activePromptSent.length,
        rawResponseSha256,
        rawAudioSent: false,
        imagesSent: false,
        webResearchExecuted,
        webResearchSkipReason,
        presetBlueprintImposed: false,
        contextDeliveredSummary,
        atlasPostProcessingChanges,
        provenanceArtifactPath,
      },
    }
  }

  private evaluateOriginality(
    ctx: CreativeGenerationContext,
    items: RawConceptItem[],
    researchSources: ResearchReferenceRecord[],
    corpus: ReturnType<typeof buildCompactHistoryBlock>['corpus'],
    allowWebResearch: boolean,
  ) {
    const refsForAudit = researchSources.slice(0, 4).map((s) => ({
      title: s.title,
      url: s.url,
      accessMode: s.accessMode,
      visuallyInspected: s.visuallyInspected,
      observation: s.observation,
      originalAdaptation: s.originalAdaptation,
    }))
    const registeredBand = (ctx.artistProfile?.bandMembers ?? []).map((m) => ({
      name: m.name,
      instrument: m.officialInstrument || m.instrument || m.musicalRole || '',
    }))
    return items.map((item, idx) => {
      const slotIndex = idx + 1
      const format = normalizeFormat(item.format, ctx.run.requestedFormat)
      const report = auditCreativeOriginality(
        {
          title: String(item.title ?? '').trim(),
          format,
          artisticConcept: String(item.artisticConcept ?? '').trim(),
          summaryScript: String(item.summaryScript ?? '').trim(),
          locations: sanitizeStringArrayStrict(item.locations),
          wardrobeLooks: sanitizeStringArrayStrict(item.wardrobeLooks),
          bandParticipation: [
            String(item.bandParticipation ?? '').trim(),
            item.creativeDossier?.bandLineupReconciliation ?? '',
          ]
            .filter(Boolean)
            .join(' | '),
          artistMovementDirection: [
            String(item.artistMovementDirection ?? '').trim(),
            item.creativeDossier?.singerPerformanceArc ?? '',
          ]
            .filter(Boolean)
            .join(' | '),
          brollStrategy: [
            String(item.brollStrategy ?? '').trim(),
            item.creativeDossier?.narrativePossibilities ?? '',
          ]
            .filter(Boolean)
            .join(' | '),
          researchReferences: refsForAudit,
          sunoStyle: ctx.run.sunoStyle,
          registeredBandMembers: registeredBand,
          webResearchAuthorized: allowWebResearch,
        },
        corpus,
      )
      return { slotIndex, report }
    })
  }

  private async persistConceptsAtomically(
    ctx: CreativeGenerationContext,
    executor: AtlasToolsExecutor,
    candidateItems: RawConceptItem[],
    researchSources: ResearchReferenceRecord[],
    provenance: CreativeConceptAuthorialProvenance,
    authContext: { authenticatedUserId: string; authVerified: true },
  ): Promise<CreativeConceptProposal[]> {
    const refsForConcept = researchSources.slice(0, 4).map((s) => ({
      title: s.title,
      url: s.url,
      accessedAt: s.accessedAt,
      visuallyInspected: s.visuallyInspected,
      accessMode: s.accessMode,
      observation: s.observation,
      originalAdaptation: s.originalAdaptation,
    }))

    for (let idx = 0; idx < 3; idx += 1) {
      const item = candidateItems[idx]!
      const slotIndex = idx + 1
      const title = clampText(String(item.title ?? '').trim(), 195)
      const musicalJustification = String(item.musicalJustification ?? '').trim()
      const summaryScript = String(item.summaryScript ?? '').trim()
      const format = normalizeFormat(item.format, ctx.run.requestedFormat)
      const bandParticipation = String(item.bandParticipation ?? '').trim()
      const microphoneRequirement = String(item.microphoneRequirement ?? '').trim()
      const locations = sanitizeStringArrayStrict(item.locations)
      const wardrobeLooks = sanitizeStringArrayStrict(item.wardrobeLooks)
      const cinematographyLanguage = String(item.cinematographyLanguage ?? '').trim()
      const artistMovementDirection = String(item.artistMovementDirection ?? '').trim()
      const editingStrategy = String(item.editingStrategy ?? '').trim()

      const saveConceptRes = await executor.execute(
        'save_creative_concept',
        {
          projectId: ctx.projectId,
          runId: ctx.run.id,
          ownerUserId: ctx.ownerUserId,
          requestId: `auto-concept-${ctx.run.id}-slot-${slotIndex}-${Date.now()}`,
          slotIndex,
          title,
          artisticConcept: String(item.artisticConcept ?? '').trim() || summaryScript,
          format,
          musicalJustification,
          summaryScript,
          locations,
          wardrobeLooks,
          bandParticipation,
          microphoneRequirement,
          bandAndMicSetup: [
            bandParticipation ? `Banda: ${bandParticipation}` : '',
            microphoneRequirement ? `Microfone: ${microphoneRequirement}` : '',
          ]
            .filter(Boolean)
            .join(' | '),
          cinematographyLanguage,
          artistMovementDirection,
          lipsyncStrategy: String(item.lipsyncStrategy ?? '').trim() || undefined,
          brollStrategy: String(item.brollStrategy ?? '').trim() || undefined,
          editingStrategy,
          technicalComplexity: String(item.technicalComplexity ?? '').trim() || undefined,
          researchReferences: refsForConcept,
          estimatedResources: {
            vocalScenes:
              typeof item.estimatedVocalScenes === 'number' &&
              Number.isFinite(item.estimatedVocalScenes) &&
              item.estimatedVocalScenes >= 0
                ? Math.round(item.estimatedVocalScenes)
                : 0,
            brollScenes:
              typeof item.estimatedBrollScenes === 'number' &&
              Number.isFinite(item.estimatedBrollScenes) &&
              item.estimatedBrollScenes >= 0
                ? Math.round(item.estimatedBrollScenes)
                : 0,
            estimatedFlowCredits: null,
            estimatedGpuMinutes: null,
          },
          ...(item.creativeDossier ? { creativeDossier: item.creativeDossier } : {}),
          authorialProvenance: provenance,
        },
        authContext,
      )

      if (saveConceptRes.status !== 'ok') {
        throw new Error(
          saveConceptRes.error?.message || `Falha ao persistir o conceito criativo (Opção ${slotIndex}).`,
        )
      }
    }

    const persistedConcepts = aiStudioRepository.listConcepts(ctx.run.id)
    if (persistedConcepts.length < 3) {
      throw new Error(
        `Foram persistidos apenas ${persistedConcepts.length} de 3 conceitos criativos obrigatórios.`,
      )
    }
    return persistedConcepts
  }
}

export const defaultAiStudioCreativeConceptService = new AiStudioCreativeConceptService()
