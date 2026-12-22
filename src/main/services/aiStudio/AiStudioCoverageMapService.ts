import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  buildMandatoryUserCreativeDirectiveBlock,
  normalizeUserCreativeNotes,
} from '../../../shared/aiStudio/userCreativeDirectives'
import { MUSIC_STRUCTURE_CHOICE_LABELS, type MusicCaption, type MusicTrack } from '../../../shared/musicAnalysis'
import { roundTime } from '../../../shared/audio/time'
import type { AiStudioBpmAssessment } from '../../../shared/aiStudio/bpmAssessment'
import type { AiStudioMusicalInterpretationRecord } from '../../../shared/aiStudio/musicInterpretation'
import {
  applyCoverageMapEditPatch,
  buildCoverageBaselineComparison,
  buildCoverageDownstreamContracts,
  COVERAGE_MAP_SCHEMA_VERSION,
  evaluatePerformanceUnitWorkflowWindow,
  validateCoverageMapDocument,
  type CoverageCategory,
  type CoverageEditorialMediaResolutionMode,
  type CoverageEditorialVisualSubType,
  type CoverageMapEditPatch,
  type CoverageMapEditorialReservation,
  type CoverageMapPerformanceUnit,
  type CoverageMapRecord,
  type CoverageMapTimelineSlot,
  type CoveragePerformanceDeliveryMode,
} from '../../../shared/aiStudio/coverageMap'
import {
  getLtxCutDurationBounds,
  normalizeBrollResolutionStrategy,
  resolveEffectiveStageDirector,
} from '../../../shared/aiStudio/productionDirectorConfig'
import { getLtxVersionSpec } from '../../../shared/aiStudio/ltxVersionCatalog'
import type {
  AiStudioRun,
  ArtistIdentityProfile,
  CreativeConceptProposal,
} from '../../../shared/aiStudio/types'
import { AntigravityService } from '../antigravity/AntigravityService'
import { logger } from '../logging/logger'
import {
  AiStudioStructuredAiRouter,
  type AiStudioStructuredStepRunner,
} from './AiStudioStructuredAiRouter'
import { simulateLegacyComfy100Baseline } from './AiStudioStoryboardService'
import { writeAtomicJsonArtifact } from './projectWorkspaceLayout'

export const COVERAGE_MAP_PROMPT_VERSION = '1.1.0-p05-intelligent-coverage-concise'
const MAX_COVERAGE_PROMPT_CHARS = 72_000

export interface CoverageMapGenerationContext {
  ownerUserId: string
  projectId: string
  projectName: string
  run: AiStudioRun
  track: MusicTrack
  approvedConcept: CreativeConceptProposal
  artistProfile: ArtistIdentityProfile | null
  musicalInterpretation?: AiStudioMusicalInterpretationRecord | null
  bpmAssessment?: AiStudioBpmAssessment | null
  workspaceRootDir?: string | null
  forceRegenerate?: boolean
  signal?: AbortSignal
  onProgress?: (stage: string, label: string) => void
}

export interface PersistedCoverageMapArtifact {
  schemaVersion: typeof COVERAGE_MAP_SCHEMA_VERSION
  promptVersion: string
  cacheKey: string
  createdAt: string
  updatedAt: string
  prompt: string
  rawAiResponse: string
  revisionPromptsAndResponses: Array<{
    round: number
    diagnostics: string[]
    rawResponse: string
    durationMs: number
  }>
  /** Snapshots completos das versões anteriores (ex.: v1 original da IA) para recuperação integral. */
  versionHistory?: CoverageMapRecord[]
  coverageMap: CoverageMapRecord
}

const COVERAGE_MAP_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    directorOverview: {
      type: 'object',
      additionalProperties: false,
      properties: {
        artisticSummary: { type: 'string' },
        performanceCoverageStrategy: { type: 'string' },
        editorialBrollStrategy: { type: 'string' },
        spokenVsSingingApproach: { type: 'string' },
        instrumentalDistinctionApproach: { type: 'string' },
        uncertaintyHandlingNote: { type: 'string' },
      },
      required: [
        'artisticSummary',
        'performanceCoverageStrategy',
        'editorialBrollStrategy',
        'spokenVsSingingApproach',
        'instrumentalDistinctionApproach',
        'uncertaintyHandlingNote',
      ],
    },
    performanceUnits: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          perfId: { type: 'string' },
          label: { type: 'string' },
          category: {
            type: 'string',
            enum: ['vocal_required', 'instrumental_required'],
          },
          deliveryMode: {
            type: 'string',
            enum: ['singing', 'spoken', 'mixed_vocal_spoken', 'instrumental_synced'],
          },
          coversIntervalNumbers: {
            type: 'array',
            items: { type: 'integer' },
          },
          musicalSections: {
            type: 'array',
            items: { type: 'string' },
          },
          editStartSec: { type: 'number' },
          editEndSec: { type: 'number' },
          preHandleSec: { type: 'number' },
          postHandleSec: { type: 'number' },
          reusableSubSlices: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              properties: {
                startSec: { type: 'number' },
                endSec: { type: 'number' },
                purpose: { type: 'string' },
                canIntercutWithBroll: { type: 'boolean' },
              },
              required: ['startSec', 'endSec', 'purpose', 'canIntercutWithBroll'],
            },
          },
          singerVisible: { type: 'boolean' },
          participants: { type: 'array', items: { type: 'string' } },
          instruments: { type: 'array', items: { type: 'string' } },
          cameraDirection: { type: 'string' },
          framingAndPerspective: { type: 'string' },
          lightingAndAtmosphere: { type: 'string' },
          stagingAndAudienceNote: { type: 'string' },
          deliveryAndActingNote: { type: 'string' },
          artisticJustification: { type: 'string' },
          requiresInitialFrameImage: { type: 'boolean' },
          isAlternateTake: { type: 'boolean' },
          alternateTakeJustification: { type: ['string', 'null'] },
          needsHumanReview: { type: 'boolean' },
          reviewReason: { type: ['string', 'null'] },
        },
        required: [
          'perfId',
          'label',
          'category',
          'deliveryMode',
          'coversIntervalNumbers',
          'musicalSections',
          'editStartSec',
          'editEndSec',
          'preHandleSec',
          'postHandleSec',
          'reusableSubSlices',
          'singerVisible',
          'participants',
          'instruments',
          'cameraDirection',
          'framingAndPerspective',
          'lightingAndAtmosphere',
          'stagingAndAudienceNote',
          'deliveryAndActingNote',
          'artisticJustification',
          'requiresInitialFrameImage',
          'isAlternateTake',
          'alternateTakeJustification',
          'needsHumanReview',
          'reviewReason',
        ],
      },
    },
    editorialReservations: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          resId: { type: 'string' },
          label: { type: 'string' },
          category: {
            type: 'string',
            enum: ['editorial_deferred', 'flexible', 'optional'],
          },
          isMandatoryForTimeline: { type: 'boolean' },
          visualSubType: {
            type: 'string',
            enum: [
              'band_complementary',
              'musician_interaction',
              'stage_wide',
              'audience_reaction',
              'family_narrative',
              'empty_chair_symbol',
              'parents_prayer',
              'transition_editorial',
              'atmospheric_broll',
            ],
          },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          coversIntervalNumbers: {
            type: 'array',
            items: { type: 'integer' },
          },
          narrativeIntent: { type: 'string' },
          emotionalFunction: { type: 'string' },
          desiredVisualContent: { type: 'string' },
          continuityBefore: { type: 'string' },
          continuityAfter: { type: 'string' },
          identityDependencies: { type: 'array', items: { type: 'string' } },
          scenarioAndLightingConstraints: { type: 'string' },
          mediaResolutionMode: {
            type: 'string',
            enum: ['generate_in_editor', 'reuse_existing_media', 'hybrid_or_editor_decides'],
          },
          acceptanceCriteria: { type: 'string' },
          fallbackOptions: { type: 'array', items: { type: 'string' } },
          needsHumanReview: { type: 'boolean' },
          reviewReason: { type: ['string', 'null'] },
          artisticJustification: { type: 'string' },
        },
        required: [
          'resId',
          'label',
          'category',
          'isMandatoryForTimeline',
          'visualSubType',
          'startSec',
          'endSec',
          'coversIntervalNumbers',
          'narrativeIntent',
          'emotionalFunction',
          'desiredVisualContent',
          'continuityBefore',
          'continuityAfter',
          'identityDependencies',
          'scenarioAndLightingConstraints',
          'mediaResolutionMode',
          'acceptanceCriteria',
          'fallbackOptions',
          'needsHumanReview',
          'reviewReason',
          'artisticJustification',
        ],
      },
    },
    timelineSlots: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          slotIndex: { type: 'integer' },
          startSec: { type: 'number' },
          endSec: { type: 'number' },
          musicalSection: { type: 'string' },
          p03IntervalNumbers: { type: 'array', items: { type: 'integer' } },
          primaryCategory: {
            type: 'string',
            enum: [
              'vocal_required',
              'instrumental_required',
              'editorial_deferred',
              'flexible',
              'optional',
            ],
          },
          primarySourceType: {
            type: 'string',
            enum: ['performance_unit', 'editorial_reservation'],
          },
          primaryRefId: { type: 'string' },
          alternativeRefIds: { type: 'array', items: { type: 'string' } },
          isMandatoryCoverage: { type: 'boolean' },
          needsHumanReview: { type: 'boolean' },
          reviewReason: { type: ['string', 'null'] },
          artisticJustification: { type: 'string' },
        },
        required: [
          'slotIndex',
          'startSec',
          'endSec',
          'musicalSection',
          'p03IntervalNumbers',
          'primaryCategory',
          'primarySourceType',
          'primaryRefId',
          'alternativeRefIds',
          'isMandatoryCoverage',
          'needsHumanReview',
          'reviewReason',
          'artisticJustification',
        ],
      },
    },
  },
  required: ['directorOverview', 'performanceUnits', 'editorialReservations', 'timelineSlots'],
}

function sha256Hex(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

function formatSec(sec: number): string {
  const safe = Math.max(0, sec)
  const mins = Math.floor(safe / 60)
  const rem = safe - mins * 60
  return `${String(mins).padStart(2, '0')}:${rem.toFixed(2).padStart(5, '0')}`
}

export function buildCoverageMapCacheKey(input: {
  runId: string
  approvedConceptId: string
  approvedConceptTitle: string
  masterDurationSec: number
  workflowPreset: string
  brollResolutionStrategy: string
  lipsyncCutDurationMode: string
  lipsyncTargetSec: number | null
  lipsyncMaxSec: number | null
  cutsSignature: string
  provider: string
  model: string | null
  effort: string | null
  userCreativeNotes?: string | null
}): string {
  const normalizedNotes = normalizeUserCreativeNotes(input.userCreativeNotes)
  const { userCreativeNotes: _ignored, ...rest } = input
  return sha256Hex(
    JSON.stringify({
      promptVersion: COVERAGE_MAP_PROMPT_VERSION,
      ...rest,
      ...(normalizedNotes ? { userCreativeNotes: normalizedNotes } : {}),
    }),
  ).slice(0, 24)
}

export function getCoverageMapArtifactPath(workspaceRootDir: string): string {
  return path.join(path.resolve(workspaceRootDir), '03_Direcao', 'coverage-map-ai.json')
}

export function readPersistedCoverageMapArtifact(
  workspaceRootDir: string | null | undefined,
): PersistedCoverageMapArtifact | null {
  if (!workspaceRootDir?.trim()) return null
  const filePath = getCoverageMapArtifactPath(workspaceRootDir)
  if (!fs.existsSync(filePath)) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as PersistedCoverageMapArtifact
    if (parsed?.coverageMap && Array.isArray(parsed.coverageMap.timelineSlots)) {
      return parsed
    }
  } catch {
    return null
  }
  return null
}

function buildCoverageMapPrompt(ctx: CoverageMapGenerationContext): {
  prompt: string
  wasContextTruncated: boolean
} {
  const masterDurationSec = roundTime(Math.max(0, ctx.track.duration || 0), 3)
  const bounds = getLtxCutDurationBounds(ctx.run.lipsyncWorkflowPreset)
  const catalogMaxSec = bounds.catalogMaxSec ?? bounds.maxValidatedSec
  const brollStrategy = normalizeBrollResolutionStrategy(
    ctx.run.productionConfig?.brollResolutionStrategy,
    'editor_ai',
  )
  const cutConfig = ctx.run.productionConfig?.lipsyncCutDuration ?? {
    mode: 'intelligent' as const,
    targetDurationSec: null,
    maxDurationSec: null,
  }
  const concept = ctx.approvedConcept
  const dossier = concept.creativeDossier ?? null
  const artist = ctx.artistProfile
  const interp = ctx.musicalInterpretation?.interpretation ?? null

  const artistBlock = [
    `Cantor principal: ${artist?.stageName || 'Artista Principal'}`,
    artist?.immutablePhysicalTraits ? `Aparência física permanente: ${artist.immutablePhysicalTraits}` : '',
    artist?.facialIdentityNotes ? `Identidade facial: ${artist.facialIdentityNotes}` : '',
    artist?.bodyAndAgeNotes ? `Corpo e idade: ${artist.bodyAndAgeNotes}` : '',
    artist?.distinctiveMarks ? `Marcas distintivas: ${artist.distinctiveMarks}` : '',
    artist?.tattoos?.length
      ? `Tatuagens permanentes (NUNCA espelhar): ${artist.tattoos
          .map((t) => `${t.description} (${t.anatomicalLocation}, lado ${t.anatomicalSide})`)
          .join('; ')}`
      : '',
    artist?.wardrobePreferences?.avoidStyles?.length
      ? `Estilos/gestos a evitar: ${artist.wardrobePreferences.avoidStyles.join('; ')}`
      : '',
    artist?.musicalIdentity?.avoidVisualElements?.length
      ? `Elementos visuais a evitar: ${artist.musicalIdentity.avoidVisualElements.join('; ')}`
      : '',
    artist?.durablePreferences?.length
      ? `Preferências duráveis do artista:\n${artist.durablePreferences.map((p) => `- ${p}`).join('\n')}`
      : '',
    artist?.bandMembers?.length
      ? `Formação oficial cadastrada da banda (${artist.bandMembers.length} músicos — SEMPRE citar pelo nome completo quando aparecerem; PROIBIDO inventar músicos extras para piano/pedal steel/contrabaixo acústico):\n${artist.bandMembers
          .map(
            (m) =>
              `- ${m.name} | papel: ${m.musicalRole || 'Músico'} | instrumento oficial: ${m.officialInstrument || m.instrument} | características: ${m.physicalCharacteristics || 'conforme cadastro'} | notas/posição: ${m.notes || 'conforme BandSheet'}`,
          )
          .join('\n')}`
      : 'Formação solo (sem músicos cadastrados).',
    'NOTA EPISTÊMICA OBRIGATÓRIA SOBRE REFERÊNCIAS VISUAIS: Nesta etapa P05 (JSON estruturado somente texto), NÃO há imagens anexadas nem acesso à ferramenta get_artist_references. A inspeção visual real da CharacterSheet e da BandSheet oficiais ocorrerá na P06 (Bíblia Visual). Não confundir acesso textual ao perfil com verificação visual.',
  ]
    .filter(Boolean)
    .join('\n')

  const conceptBlock = [
    `Título do conceito aprovado: "${concept.title}" (formato: ${concept.format})`,
    `Conceito artístico: ${concept.artisticConcept}`,
    `Justificativa musical: ${concept.musicalJustification}`,
    `Roteiro resumido: ${concept.summaryScript}`,
    `Locais: ${(concept.locations ?? []).join(' | ')}`,
    `Figurinos inéditos: ${(concept.wardrobeLooks ?? []).join(' | ')}`,
    `Participação da banda: ${concept.bandParticipation || concept.bandAndMicSetup || ''}`,
    `Microfone: ${concept.microphoneRequirement || ''}`,
    `Linguagem cinematográfica: ${concept.cinematographyLanguage}`,
    `Movimentação do artista: ${concept.artistMovementDirection}`,
    `Estratégia LipSync: ${concept.lipsyncStrategy || ''}`,
    `Estratégia B-roll: ${concept.brollStrategy || ''}`,
    `Estratégia de edição: ${concept.editingStrategy}`,
    dossier ? `Tese central: ${dossier.centralThesis}` : '',
    dossier ? `Identidade cinematográfica: ${dossier.cinematographicIdentity}` : '',
    dossier ? `Arquitetura do local: ${dossier.venueAndArchitecture}` : '',
    dossier ? `Cenografia: ${dossier.scenography}` : '',
    dossier ? `Iluminação: ${dossier.lightingDirection}` : '',
    dossier
      ? `Plano de plateia: tamanho/perfil="${dossier.audiencePlan.sizeAndProfile}" | posicionamento="${dossier.audiencePlan.positioning}" | relação palco-plateia="${dossier.audiencePlan.stageAudienceRelation}" | picos="${dossier.audiencePlan.peakMoments}" | integridade de áudio="${dossier.audiencePlan.audioIntegrityNote}"`
      : '',
    dossier ? `Arco do cantor: ${dossier.singerPerformanceArc}` : '',
    dossier ? `Reconciliação Style × Banda: ${dossier.bandLineupReconciliation}` : '',
    dossier ? `Possibilidades narrativas: ${dossier.narrativePossibilities}` : '',
    dossier
      ? `Estrutura em 4 atos: Intro="${dossier.actStructure.intro}" | Desenvolvimento="${dossier.actStructure.development}" | Clímax="${dossier.actStructure.climax}" | Encerramento="${dossier.actStructure.outro}"`
      : '',
    dossier
      ? `Intenção de cobertura para P05: Cantor cantando="${dossier.coverageIntentForP05.singerSinging}" | Cantor falando="${dossier.coverageIntentForP05.singerSpeaking}" | Banda="${dossier.coverageIntentForP05.bandFocus}" | Plateia="${dossier.coverageIntentForP05.audiencePresence}" | Narrativa/B-roll="${dossier.coverageIntentForP05.narrativeAndBroll}" | Continuidade emocional="${dossier.coverageIntentForP05.emotionalContinuity}"`
      : '',
    'ATENÇÃO: Eventuais estimativas preliminares de quantidade do P04 NÃO são metas obrigatórias nem cotas. Decida com total liberdade artística e inteligência cinematográfica quantas performances realmente precisam ser geradas.',
  ]
    .filter(Boolean)
    .join('\n')

  const p02Block = interp
    ? [
        `Mensagem central (P02): ${interp.meaningAndCentralMessage}`,
        `Arco narrativo e emocional (P02): ${interp.narrativeAndEmotionalArc}`,
        `Relação vocal × instrumental (P02): ${interp.vocalInstrumentalRelationship}`,
        `Oportunidades iniciais de cobertura P02 → P05: Cantor essencial=[${interp.coverageOpportunitiesForP05.singerEssentialMoments.join('; ')}] | Falas=[${interp.coverageOpportunitiesForP05.spokenConnectionMoments.join('; ')}] | Banda=[${interp.coverageOpportunitiesForP05.bandAndSoloMoments.join('; ')}] | B-roll=[${interp.coverageOpportunitiesForP05.cinematicBrollOpportunities.join('; ')}]`,
        `Seções musicais interpretadas (${interp.sections.length}):`,
        ...interp.sections.map(
          (s, idx) =>
            `${idx + 1}. [${formatSec(s.startSec)}–${formatSec(s.endSec)}] ${s.name} (${s.sectionType}, voz=${s.vocalRole}, energia=${s.energyLevel}): intenção="${s.emotionalIntent}" | dicaP05="${s.p05CoverageHint}"`,
        ),
        interp.uncertainties?.length
          ? `Incertezas epistêmicas da P02 (preservar sem inventar escuta):\n${interp.uncertainties.map((u: string) => `- ${u}`).join('\n')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '(Interpretação musical P02 indisponível neste contexto.)'

  const cuts = [...(ctx.track.cuts ?? [])].sort((a, b) => a.start - b.start)
  const p03Block = [
    `Total de intervalos musicais preliminares P03: ${cuts.length} (duração master exata: 0.00s a ${masterDurationSec.toFixed(2)}s — esses ${cuts.length} intervalos são estrutura musical, NÃO obrigação de ${cuts.length} vídeos!).`,
    cuts.some((cut) => cut.reviewedChoice)
      ? 'O tipo confirmado pelo usuário tem prioridade na janela indicada. Canto exige performance vocal. Instrumental permite cobertura sem canto. Plateia exige cobertura editorial do público sobre o master, inclusive onde a música continua cantada. Banda + instrumental exige performance instrumental da banda.'
      : '',
    ctx.bpmAssessment
      ? `BPM medido vs Style: ${ctx.bpmAssessment.displayValue} (${ctx.bpmAssessment.status} — ${ctx.bpmAssessment.summaryNote})`
      : '',
    ...cuts.map((c, idx) => {
      const dur = roundTime(c.end - c.start, 2)
      const revTag = c.requiresReview ? ' [REV-P03-01: REQUER REVISÃO AUDITIVA HUMANA — NÃO INVENTAR CONFIRMAÇÃO]' : ''
      const sub = c.subtype ? `/${c.subtype}` : ''
      const ltxInfo = c.timingSpec
        ? ` | LTX_preliminar=${c.timingSpec.workflowInjectedDurationSec}s (${c.timingSpec.workflowComputedFrames}f)`
        : ''
      const shortNote = dur < bounds.minSec ? ` [CURTO < ${bounds.minSec}s — NÃO ESTICAR DURAÇÃO EDITORIAL]` : ''
      const reviewed = c.reviewedChoice ? ` | escolha confirmada: ${MUSIC_STRUCTURE_CHOICE_LABELS[c.reviewedChoice]}` : ''
      return `#${idx + 1} [${c.start.toFixed(2)}s–${c.end.toFixed(2)}s (${dur.toFixed(2)}s)] kind=${c.kind ?? 'incerto'}${sub} | sec="${c.section || c.label}"${ltxInfo}${shortNote}${revTag} | evidência="${c.classificationEvidence || c.reason || ''}"${reviewed}`
    }),
  ]
    .filter(Boolean)
    .join('\n')

  const captionsBlock = ((ctx.track.captions ?? []) as MusicCaption[])
    .map((c, idx) => `${idx + 1}. [${c.start.toFixed(2)}s–${c.end.toFixed(2)}s] ${c.text}`)
    .join('\n')

  const lyricsBlock = (ctx.run.officialLyrics || '').trim()
  const userDirectiveBlock = buildMandatoryUserCreativeDirectiveBlock(
    ctx.run.userCreativeNotes,
    'coverage',
  )

  const promptParts = [
    'Você é o Diretor Cinematográfico e Supervisor de Planejamento de Produção da ETAPA P05 do Atlas AI Studio.',
    'Sua missão é criar o MAPA INTELIGENTE DE COBERTURA CINEMATOGRÁFICA completo, autoral, profissional e economicamente eficiente para toda a música (0.00s até ' +
      `${masterDurationSec.toFixed(2)}s), decidindo com liberdade artística real quais performances realmente precisam ser geradas antecipadamente no ComfyUI e quais trechos devem ser reservados para resolução cinematográfica no Editor com IA.`,
    '',
    ...(userDirectiveBlock ? [userDirectiveBlock, ''] : []),
    '=== 1. PREFERÊNCIAS DA PRODUÇÃO E LIMITES REAIS DO WORKFLOW ===',
    `Produção: "${ctx.projectName}" | Duração exata do master: 0.00s até ${masterDurationSec.toFixed(2)}s`,
    `Formato: ${ctx.run.requestedFormat} / ${ctx.run.productionConfig?.presentationStyle ?? 'live_big_stage'} | Editorial: ${ctx.run.productionConfig?.editorialFormat ?? 'hybrid'} | Proporção: ${ctx.run.aspectRatio} | Plateia: obrigatória (zero som artificial de plateia)`,
    `Estratégia de B-roll: ${brollStrategy} (${brollStrategy === 'editor_ai' ? 'Editor com IA resolve B-rolls e narrativa na edição; NÃO gerar LipSync para toda a música' : 'Lote inicial proporcional'})`,
    `Modo de duração LipSync: ${cutConfig.mode}${cutConfig.targetDurationSec != null ? ` (alvo ${cutConfig.targetDurationSec}s)` : ''}${cutConfig.maxDurationSec != null ? ` (teto ${cutConfig.maxDurationSec}s)` : ''}`,
    `Workflow selecionado: ${bounds.preset} (${getLtxVersionSpec(bounds.preset).resolutionLabel}, 24 fps, cadência de frames 24*D+1 = 8n+1)`,
    `Limites declarados de catálogo do workflow: MÍNIMO ${bounds.minSec}s (${bounds.minSec * 24 + 1} frames -> exige genDurationSec >= ${(bounds.minSec - 1 + 0.05).toFixed(2)}s) e MÁXIMO ${catalogMaxSec}s (${catalogMaxSec * 24 + 1} frames -> exige genDurationSec <= ${(catalogMaxSec - 1 + 0.9).toFixed(2)}s). Qualidade audiovisual em cortes longos ainda pendente de validação real em GPU (P09/P10).`,
    'REGRA BUG-P03-05 (CRÍTICA): Intervalos musicais curtos (< 4s, ex.: 1.92s ou 2.32s) PODEM permanecer curtos editorialmente — NUNCA alongue artificialmente editStartSec/editEndSec! Se um trecho curto não precisa de ComfyUI, reserve-o como editorial_deferred; se realmente precisar de ComfyUI, o intervalo editorial fica intacto e apenas os handles (preHandleSec/postHandleSec) garantem genDurationSec >= 3.05s (>= 4s bruto), ou agrupe-o em uma performance contínua maior quando musicalmente coerente.',
    'ZERO áudio bruto enviado, ZERO imagens enviadas, ZERO pesquisa web externa.',
    '',
    '=== 2. IDENTIDADE ARTÍSTICA TEXTUAL E BANDA OFICIAL ===',
    artistBlock,
    '',
    '=== 3. CONCEITO CINEMATOGRÁFICO APROVADO (P04) ===',
    conceptBlock,
    '',
    '=== 4. STYLE OFICIAL E LETRA COMPLETA ===',
    `Style: ${ctx.run.sunoStyle}`,
    `Letra oficial:\n${lyricsBlock}`,
    '',
    '=== 5. ANÁLISE MUSICAL INTERPRETATIVA (P02) ===',
    p02Block,
    '',
    '=== 6. ESTRUTURA TEMPORAL E INCERTEZAS AUDITIVAS (P03 + REV-P03-01) ===',
    p03Block,
    '',
    '=== 7. VERSOS ALINHADOS COM TIMECODE (36 LINHAS) ===',
    captionsBlock,
    '',
    '=== 8. REGRAS ARTÍSTICAS E TÉCNICAS OBRIGATÓRIAS DO MAPA DE COBERTURA ===',
    '1. COBERTURA TEMPORAL INTEGRAL (0.00s até ' +
      `${masterDurationSec.toFixed(2)}s): Os itens de "timelineSlots" devem formar uma partição contínua e ordenada de 0.00 até ${masterDurationSec.toFixed(2)}, com slot[0].startSec = 0, slot[i].startSec = slot[i-1].endSec e último endSec = ${masterDurationSec.toFixed(2)} (ZERO lacunas > 0.10s, ZERO sobreposições conflitantes na cobertura primária).`,
    '2. CATEGORIAS OFICIAIS (CONTRATO):',
    '   - "vocal_required": performance vocal cantada ou falada que realmente precisa ser produzida no ComfyUI LTX-2.3.',
    '   - "instrumental_required": EXCLUSIVAMENTE performance instrumental sincronizada com o áudio (mãos/dedos/baquetas/cordas em foco) produzida no ComfyUI LTX-2.3.',
    '   - "editorial_deferred": trecho obrigatório na timeline cuja cobertura visual (ficção da mesa/cadeira vazia/pais orando, reações da plateia, plano geral do teatro, planos complementares/interações da banda, transições) será resolvida pelo Editor com IA na P11/P12 (`isMandatoryForTimeline: true`). Nenhum trecho obrigatório pode desaparecer!',
    '   - "flexible": trecho com alternativas cinematográficas (ex.: incertezas REV-P03-01 ou passagem que pode usar performance ou B-roll editorial na montagem).',
    '   - "optional": material complementar de apoio (`isMandatoryForTimeline: false`) — NUNCA usar "optional" como única cobertura primária de um slot obrigatório!',
    '3. LIBERDADE ARTÍSTICA REAL E INTELIGÊNCIA DE REAPROVEITAMENTO:',
    '   - NÃO existe cota fixa nem porcentagem mínima obrigatória de LipSync! NÃO transforme cada verso ou cada um dos 31 intervalos P03 em um vídeo!',
    '   - Uma performance contínua longa (ex.: 14s–21s, sempre <= 23.5s com handles para caber em <= 24s do HQ-A) pode cobrir múltiplos intervalos musicais consecutivos e fornecer 2 ou 3 planos separados na montagem com B-roll intercalado entre eles (detalhe isso em `reusableSubSlices`, sempre dentro do próprio `[editStartSec, editEndSec]` — NUNCA reutilizar boca cantando palavras diferentes!).',
    '   - Quando um mesmo `perfId` longo cobre múltiplos slots consecutivos ou alternados (ex.: Slot A usa `PERF-03`, Slot B intercalado usa `ED-04` da mesa/cadeira como primário com `alternativeRefIds: ["PERF-03"]`, e Slot C volta para `PERF-03`), você economiza gerações mantendo continuidade real de atuação e sincronismo!',
    '4. FALAS VS CANTO (3 BLOCOS DE FALA):',
    '   - Preserve a distinção da P03 entre fala (`deliveryMode: "spoken"`) e canto (`deliveryMode: "singing"`). Decida quais falas realmente exigem Daniel visível e sincronizado (ex.: Fala 1, Fala 2, Fala 3 "Agora fala o nome do seu filho") e NUNCA use linguagem de canto em `deliveryAndActingNote` de performances faladas! Quando coerente, uma unidade pode unir transição/fala/canto usando `deliveryMode: "mixed_vocal_spoken"`.',
    '5. DISTINÇÃO INSTRUMENTAL EM 4 TIPOS (SEÇÃO 10):',
    '   - Separe: (A) Performance instrumental sincronizada (`instrumental_required`, ComfyUI LTX-2.3) vs (B) `band_complementary`, (C) `musician_interaction` e (D) `stage_wide` (que devem ir para `editorial_deferred`/`flexible`/`optional` em vez de gerar jobs LTX instrumentais desnecessários!).',
    '   - Preserve os 5 músicos oficiais e seus instrumentos cadastrados; NUNCA invente músico de piano, pedal steel ou contrabaixo acústico.',
    '6. RESERVAS EDITORIAIS (SEÇÃO 11):',
    '   - Toda entrada em `editorialReservations` deve conter intenção narrativa, função emocional, conteúdo visual desejado, continuidade anterior/posterior, dependências de identidade, restrições de cenário/iluminação, `mediaResolutionMode` e critérios de aceitação — SEM redigir prompts finais em inglês para o Editor (deixe a decisão cinematográfica detalhada para P11/P12).',
    '7. LIMITES TÉCNICOS DE CADA `performanceUnit`:',
    `   - Garanta rigorosamente que TODA unidade em performanceUnits respeite: (editEndSec - editStartSec) + preHandleSec + postHandleSec entre ${(bounds.minSec - 1 + 0.1).toFixed(2)}s e ${(catalogMaxSec - 1 + 0.5).toFixed(2)}s (gerando vídeo bruto LTX entre ${bounds.minSec}s e ${catalogMaxSec}s).`,
    '   - Use IDs limpos e consistentes: `PERF-01`, `PERF-02`, ... em `performanceUnits`, e `ED-01`, `ED-02`, ... em `editorialReservations`. Todo `primaryRefId` e `alternativeRefIds` em `timelineSlots` DEVE existir exatamente nessas listas!',
    '   - Preserve `needsHumanReview: true` e `reviewReason` explícito em todos os trechos que cobrem as 5 janelas abertas da `REV-P03-01` (sem inventar confirmações auditivas!).',
    '8. CONCISÃO TÉCNICA E VELOCIDADE DE SAÍDA (OBRIGATÓRIA):',
    '   - Seja denso, cinematográfico e objetivo em TODOS os campos textuais: escreva 1 a 2 frases curtas (~12 a 25 palavras) por campo descritivo/justificativa, evitando parágrafos longos ou repetições entre `performanceUnits`, `editorialReservations` e `timelineSlots`. Preserve 100% da precisão técnica, timestamps, nomes dos músicos e critérios.',
    '',
    'Retorne EXCLUSIVAMENTE JSON válido conforme o schema fornecido, em português brasileiro claro e cinematográfico.',
  ]

  let prompt = promptParts.join('\n')
  let wasContextTruncated = false
  if (prompt.length > MAX_COVERAGE_PROMPT_CHARS) {
    prompt = prompt.slice(0, MAX_COVERAGE_PROMPT_CHARS)
    wasContextTruncated = true
  }
  return { prompt, wasContextTruncated }
}

function normalizeRawCoveragePayload(input: {
  raw: Record<string, unknown>
  ctx: CoverageMapGenerationContext
  masterDurationSec: number
  baselineJobs: Array<{
    editDurationSec: number
    genDurationSec: number
    workflowInjectedDurationSec: number
    workflowComputedFrames: number
  }>
}): {
  directorOverview: CoverageMapRecord['directorOverview']
  performanceUnits: CoverageMapPerformanceUnit[]
  editorialReservations: CoverageMapEditorialReservation[]
  timelineSlots: CoverageMapTimelineSlot[]
} {
  const bounds = getLtxCutDurationBounds(input.ctx.run.lipsyncWorkflowPreset)
  const rawOverview = (input.raw.directorOverview ?? {}) as Record<string, unknown>
  const directorOverview: CoverageMapRecord['directorOverview'] = {
    artisticSummary: String(rawOverview.artisticSummary ?? '').trim(),
    performanceCoverageStrategy: String(rawOverview.performanceCoverageStrategy ?? '').trim(),
    editorialBrollStrategy: String(rawOverview.editorialBrollStrategy ?? '').trim(),
    spokenVsSingingApproach: String(rawOverview.spokenVsSingingApproach ?? '').trim(),
    instrumentalDistinctionApproach: String(rawOverview.instrumentalDistinctionApproach ?? '').trim(),
    uncertaintyHandlingNote: String(rawOverview.uncertaintyHandlingNote ?? '').trim(),
  }

  const rawPerfs = Array.isArray(input.raw.performanceUnits)
    ? (input.raw.performanceUnits as Array<Record<string, unknown>>)
    : []
  const performanceUnits: CoverageMapPerformanceUnit[] = rawPerfs.map((p, idx) => {
    const perfId = String(p.perfId ?? `PERF-${String(idx + 1).padStart(2, '0')}`).trim()
    const editStartSec = roundTime(Number(p.editStartSec ?? 0), 3)
    const editEndSec = roundTime(Number(p.editEndSec ?? 0), 3)
    const reqPre = Number.isFinite(Number(p.preHandleSec)) ? Math.max(0, Number(p.preHandleSec)) : 0.45
    const reqPost = Number.isFinite(Number(p.postHandleSec)) ? Math.max(0, Number(p.postHandleSec)) : 0.45

    const evaluated = evaluatePerformanceUnitWorkflowWindow({
      editStartSec,
      editEndSec,
      masterDurationSec: input.masterDurationSec,
      workflowPreset: bounds.preset,
      requestedPreHandleSec: reqPre,
      requestedPostHandleSec: reqPost,
      allowHandleExpansionToMeetMin: false,
      lipsyncCutDuration: input.ctx.run.productionConfig?.lipsyncCutDuration ?? null,
    })

    const rawCat = String(p.category ?? 'vocal_required').trim()
    const category: 'vocal_required' | 'instrumental_required' =
      rawCat === 'instrumental_required' ? 'instrumental_required' : 'vocal_required'

    const rawMode = String(p.deliveryMode ?? 'singing').trim()
    const deliveryMode: CoveragePerformanceDeliveryMode =
      rawMode === 'spoken' ||
      rawMode === 'mixed_vocal_spoken' ||
      rawMode === 'instrumental_synced'
        ? rawMode
        : 'singing'

    const reusableSubSlices = Array.isArray(p.reusableSubSlices)
      ? (p.reusableSubSlices as Array<Record<string, unknown>>).map((s) => ({
          startSec: roundTime(Number(s.startSec ?? editStartSec), 3),
          endSec: roundTime(Number(s.endSec ?? editEndSec), 3),
          purpose: String(s.purpose ?? '').trim(),
          canIntercutWithBroll: Boolean(s.canIntercutWithBroll),
        }))
      : []

    return {
      perfId,
      label: String(p.label ?? perfId).trim(),
      category,
      deliveryMode,
      engine: 'comfy_ltx23',
      workflowPreset: bounds.preset,
      coversIntervalNumbers: Array.isArray(p.coversIntervalNumbers)
        ? p.coversIntervalNumbers.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n > 0)
        : [],
      musicalSections: Array.isArray(p.musicalSections)
        ? p.musicalSections.map((s) => String(s).trim()).filter(Boolean)
        : [],
      editStartSec: evaluated.editStartSec,
      editEndSec: evaluated.editEndSec,
      editDurationSec: evaluated.editDurationSec,
      genStartSec: evaluated.genStartSec,
      genEndSec: evaluated.genEndSec,
      genDurationSec: evaluated.genDurationSec,
      preHandleSec: evaluated.preHandleSec,
      postHandleSec: evaluated.postHandleSec,
      syncOffsetSec: evaluated.syncOffsetSec,
      timingSpec: evaluated.timingSpec,
      workflowCheck: evaluated.workflowCheck,
      reusableSubSlices,
      singerVisible: Boolean(p.singerVisible),
      participants: Array.isArray(p.participants)
        ? p.participants.map((x) => String(x).trim()).filter(Boolean)
        : [],
      instruments: Array.isArray(p.instruments)
        ? p.instruments.map((x) => String(x).trim()).filter(Boolean)
        : [],
      cameraDirection: String(p.cameraDirection ?? '').trim(),
      framingAndPerspective: String(p.framingAndPerspective ?? '').trim(),
      lightingAndAtmosphere: String(p.lightingAndAtmosphere ?? '').trim(),
      stagingAndAudienceNote: String(p.stagingAndAudienceNote ?? '').trim(),
      deliveryAndActingNote: String(p.deliveryAndActingNote ?? '').trim(),
      artisticJustification: String(p.artisticJustification ?? '').trim(),
      requiresInitialFrameImage: p.requiresInitialFrameImage !== false,
      isAlternateTake: Boolean(p.isAlternateTake),
      alternateTakeJustification:
        typeof p.alternateTakeJustification === 'string' && p.alternateTakeJustification.trim()
          ? p.alternateTakeJustification.trim()
          : null,
      needsHumanReview: Boolean(p.needsHumanReview),
      reviewReason:
        typeof p.reviewReason === 'string' && p.reviewReason.trim() ? p.reviewReason.trim() : null,
    }
  })

  const rawRes = Array.isArray(input.raw.editorialReservations)
    ? (input.raw.editorialReservations as Array<Record<string, unknown>>)
    : []
  const editorialReservations: CoverageMapEditorialReservation[] = rawRes.map((r, idx) => {
    const resId = String(r.resId ?? `ED-${String(idx + 1).padStart(2, '0')}`).trim()
    const startSec = roundTime(Number(r.startSec ?? 0), 3)
    const endSec = roundTime(Number(r.endSec ?? 0), 3)
    const rawCat = String(r.category ?? 'editorial_deferred').trim()
    const category: 'editorial_deferred' | 'flexible' | 'optional' =
      rawCat === 'flexible' || rawCat === 'optional' ? rawCat : 'editorial_deferred'
    const rawSub = String(r.visualSubType ?? 'atmospheric_broll').trim()
    const visualSubType: CoverageEditorialVisualSubType = (
      [
        'band_complementary',
        'musician_interaction',
        'stage_wide',
        'audience_reaction',
        'family_narrative',
        'empty_chair_symbol',
        'parents_prayer',
        'transition_editorial',
        'atmospheric_broll',
      ] as const
    ).includes(rawSub as CoverageEditorialVisualSubType)
      ? (rawSub as CoverageEditorialVisualSubType)
      : 'atmospheric_broll'
    const rawMediaMode = String(r.mediaResolutionMode ?? 'hybrid_or_editor_decides').trim()
    const mediaResolutionMode: CoverageEditorialMediaResolutionMode =
      rawMediaMode === 'generate_in_editor' || rawMediaMode === 'reuse_existing_media'
        ? rawMediaMode
        : 'hybrid_or_editor_decides'

    return {
      resId,
      label: String(r.label ?? resId).trim(),
      category,
      isMandatoryForTimeline: category === 'optional' ? false : r.isMandatoryForTimeline !== false,
      visualSubType,
      startSec,
      endSec,
      durationSec: roundTime(Math.max(0, endSec - startSec), 3),
      coversIntervalNumbers: Array.isArray(r.coversIntervalNumbers)
        ? r.coversIntervalNumbers.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n > 0)
        : [],
      narrativeIntent: String(r.narrativeIntent ?? '').trim(),
      emotionalFunction: String(r.emotionalFunction ?? '').trim(),
      desiredVisualContent: String(r.desiredVisualContent ?? '').trim(),
      continuityBefore: String(r.continuityBefore ?? '').trim(),
      continuityAfter: String(r.continuityAfter ?? '').trim(),
      identityDependencies: Array.isArray(r.identityDependencies)
        ? r.identityDependencies.map((x) => String(x).trim()).filter(Boolean)
        : [],
      scenarioAndLightingConstraints: String(r.scenarioAndLightingConstraints ?? '').trim(),
      mediaResolutionMode,
      acceptanceCriteria: String(r.acceptanceCriteria ?? '').trim(),
      fallbackOptions: Array.isArray(r.fallbackOptions)
        ? r.fallbackOptions.map((x) => String(x).trim()).filter(Boolean)
        : [],
      needsHumanReview: Boolean(r.needsHumanReview),
      reviewReason:
        typeof r.reviewReason === 'string' && r.reviewReason.trim() ? r.reviewReason.trim() : null,
      artisticJustification: String(r.artisticJustification ?? '').trim(),
    }
  })

  const rawSlots = Array.isArray(input.raw.timelineSlots)
    ? (input.raw.timelineSlots as Array<Record<string, unknown>>)
    : []
  const timelineSlots: CoverageMapTimelineSlot[] = rawSlots
    .map((s, idx) => {
      const startSec = roundTime(Number(s.startSec ?? 0), 3)
      const endSec = roundTime(Number(s.endSec ?? 0), 3)
      const rawCat = String(s.primaryCategory ?? 'editorial_deferred').trim()
      const primaryCategory: CoverageCategory = (
        [
          'vocal_required',
          'instrumental_required',
          'editorial_deferred',
          'flexible',
          'optional',
        ] as const
      ).includes(rawCat as CoverageCategory)
        ? (rawCat as CoverageCategory)
        : 'editorial_deferred'
      const primarySourceType: 'performance_unit' | 'editorial_reservation' =
        String(s.primarySourceType ?? '') === 'performance_unit'
          ? 'performance_unit'
          : 'editorial_reservation'
      return {
        slotIndex: Math.round(Number(s.slotIndex ?? idx + 1)) || idx + 1,
        startSec,
        endSec,
        durationSec: roundTime(Math.max(0, endSec - startSec), 3),
        musicalSection: String(s.musicalSection ?? '').trim(),
        p03IntervalNumbers: Array.isArray(s.p03IntervalNumbers)
          ? s.p03IntervalNumbers.map((n) => Math.round(Number(n))).filter((n) => Number.isFinite(n) && n > 0)
          : [],
        primaryCategory,
        primarySourceType,
        primaryRefId: String(s.primaryRefId ?? '').trim(),
        alternativeRefIds: Array.isArray(s.alternativeRefIds)
          ? s.alternativeRefIds.map((x) => String(x).trim()).filter(Boolean)
          : [],
        isMandatoryCoverage: s.isMandatoryCoverage !== false,
        needsHumanReview: Boolean(s.needsHumanReview),
        reviewReason:
          typeof s.reviewReason === 'string' && s.reviewReason.trim() ? s.reviewReason.trim() : null,
        artisticJustification: String(s.artisticJustification ?? '').trim(),
      }
    })
    .sort((a, b) => a.startSec - b.startSec || a.slotIndex - b.slotIndex)
    .map((slot, idx) => ({ ...slot, slotIndex: idx + 1 }))

  return {
    directorOverview,
    performanceUnits,
    editorialReservations,
    timelineSlots,
  }
}

export class AiStudioCoverageMapService {
  private readonly aiRouter: AiStudioStructuredStepRunner

  constructor(aiRouter?: AiStudioStructuredStepRunner | null) {
    this.aiRouter =
      aiRouter ??
      new AiStudioStructuredAiRouter({
        antigravityService: new AntigravityService(),
      })
  }

  async generateCoverageMap(ctx: CoverageMapGenerationContext): Promise<{
    coverageMap: CoverageMapRecord
    artifactPath: string | null
    cacheHit: boolean
  }> {
    const masterDurationSec = roundTime(Math.max(0, ctx.track.duration || 0), 3)
    if (masterDurationSec <= 0) {
      throw new Error('Duração do áudio master inválida (> 0s exigido para gerar o Mapa de Cobertura).')
    }

    const bounds = getLtxCutDurationBounds(ctx.run.lipsyncWorkflowPreset)
    const catalogMaxSec = bounds.catalogMaxSec ?? bounds.maxValidatedSec
    const brollStrategy = normalizeBrollResolutionStrategy(
      ctx.run.productionConfig?.brollResolutionStrategy,
      'editor_ai',
    )
    const cutConfig = ctx.run.productionConfig?.lipsyncCutDuration ?? {
      mode: 'intelligent' as const,
      targetDurationSec: null,
      maxDurationSec: null,
    }
    const stageDirector = resolveEffectiveStageDirector(
      ctx.run.productionConfig,
      'creative_direction',
    )
    const effectiveEffort =
      stageDirector.effort ?? (stageDirector.provider === 'codex' ? 'low' : null)

    const cutsSignature = sha256Hex(
      JSON.stringify(
        (ctx.track.cuts ?? []).map((c) => ({
          s: roundTime(c.start, 2),
          e: roundTime(c.end, 2),
          k: c.kind ?? null,
          r: Boolean(c.requiresReview),
          ...(c.reviewedChoice ? { reviewedChoice: c.reviewedChoice } : {}),
        })),
      ),
    ).slice(0, 16)

    const cacheKey = buildCoverageMapCacheKey({
      runId: ctx.run.id,
      approvedConceptId: ctx.approvedConcept.id,
      approvedConceptTitle: ctx.approvedConcept.title,
      masterDurationSec,
      workflowPreset: bounds.preset,
      brollResolutionStrategy: brollStrategy,
      lipsyncCutDurationMode: cutConfig.mode,
      lipsyncTargetSec: cutConfig.targetDurationSec ?? null,
      lipsyncMaxSec: cutConfig.maxDurationSec ?? null,
      cutsSignature,
      provider: stageDirector.provider,
      model: stageDirector.model,
      effort: effectiveEffort,
      userCreativeNotes: ctx.run.userCreativeNotes,
    })

    // Cache versionado em disco (instantâneo sem nova chamada externa quando entradas são idênticas)
    if (!ctx.forceRegenerate && ctx.workspaceRootDir) {
      const cached = readPersistedCoverageMapArtifact(ctx.workspaceRootDir)
      if (cached && cached.cacheKey === cacheKey && cached.coverageMap.validation.valid) {
        const artifactPath = getCoverageMapArtifactPath(ctx.workspaceRootDir)
        logger.info('ai_studio.coverage_map.cache_hit', {
          runId: ctx.run.id,
          cacheKey,
          provider: cached.coverageMap.provenance.provider,
          model: cached.coverageMap.provenance.canonicalModel,
          version: cached.coverageMap.version,
        })
        return {
          coverageMap: {
            ...cached.coverageMap,
            provenance: {
              ...cached.coverageMap.provenance,
              cacheHit: true,
              provenanceArtifactPath: artifactPath,
            },
          },
          artifactPath,
          cacheHit: true,
        }
      }
    }

    ctx.onProgress?.(
      'building_coverage_context',
      'Montando contexto integral (P02 + P03 + conceito aprovado P04 + limites do workflow)...',
    )
    const { prompt, wasContextTruncated } = buildCoverageMapPrompt(ctx)
    const promptSha256 = sha256Hex(prompt)

    const hasBandMembers = (ctx.artistProfile?.bandMembers?.length ?? 0) > 0
    const baselineJobs = simulateLegacyComfy100Baseline({
      track: ctx.track,
      masterDurationSec,
      hasBandMembers,
      lipsyncCutDuration: cutConfig,
      lipsyncWorkflowPreset: bounds.preset,
    })

    ctx.onProgress?.(
      'generating_coverage_map',
      `Consultando ${stageDirector.provider.toUpperCase()} (${stageDirector.model || 'modelo padrão'}) para decidir o Mapa Inteligente de Cobertura...`,
    )

    const totalStartedAt = Date.now()
    const firstTurn = await this.aiRouter.runStructuredStep({
      provider: stageDirector.provider,
      stageId: 'creative_direction',
      model: stageDirector.model,
      effort: effectiveEffort,
      schemaFile: 'p05-coverage-map.json',
      schema: COVERAGE_MAP_JSON_SCHEMA,
      prompt,
      invalidMessage: 'A IA não retornou o JSON estruturado válido do Mapa de Cobertura Cinematográfica.',
      timeoutMs: 360_000,
      printTimeout: '6m',
      trackLiveness: true,
      requestKey: `coverage-map:${ctx.run.id}:v1`,
      signal: ctx.signal,
      inactivityTimeoutMs: 360_000,
      maxWallClockMs: 12 * 60_000,
      maxResumeAttempts: 1,
      maxFreshRetries: 0,
    })

    let activeRaw = firstTurn.data
    let rawResponseText = JSON.stringify(activeRaw)
    let normalized = normalizeRawCoveragePayload({
      raw: activeRaw,
      ctx,
      masterDurationSec,
      baselineJobs,
    })
    let validation = validateCoverageMapDocument({
      masterDurationSec,
      workflowPreset: bounds.preset,
      lipsyncCutDuration: cutConfig,
      timelineSlots: normalized.timelineSlots,
      performanceUnits: normalized.performanceUnits,
      editorialReservations: normalized.editorialReservations,
      registeredBandMemberNames: (ctx.artistProfile?.bandMembers ?? []).map((m) => m.name),
      reviewedCuts: ctx.track.cuts,
    })

    const revisionPromptsAndResponses: PersistedCoverageMapArtifact['revisionPromptsAndResponses'] = []
    const validationNotes: string[] = []

    // Se houver erros técnicos objetivos (lacuna temporal, sobreposição conflitante, limite 4..24s ou refId ausente),
    // devolve os apontamentos técnicos à própria IA para reformulação — NUNCA reescreve artisticamente em silêncio!
    if (!validation.valid) {
      const errorList = validation.issues
        .filter((i) => i.severity === 'error')
        .map((i) => `- [${i.code}]${i.targetId ? ` (${i.targetId})` : ''}: ${i.message}`)
      ctx.onProgress?.(
        'repairing_coverage_map',
        `Validação técnica detectou ${errorList.length} ajuste(s) objetivo(s); devolvendo diagnóstico à própria IA...`,
      )
      const repairPrompt = [
        'Corrija os apontamentos técnicos e as escolhas de trechos feitas pelo usuário. Preserve a direção artística das demais cenas.',
        '',
        '=== APONTAMENTOS TÉCNICOS OBRIGATÓRIOS A CORRIGIR ===',
        ...errorList,
        '',
        `Lembretes técnicos: masterDurationSec=${masterDurationSec.toFixed(2)}s (timelineSlots devem cobrir exatamente 0.00 a ${masterDurationSec.toFixed(2)} sem lacunas > 0.10s nem sobreposições conflitantes); todo job em performanceUnits deve respeitar ${bounds.preset} (${bounds.minSec}s..${catalogMaxSec}s bruto, ou seja, genDurationSec entre ${(bounds.minSec - 1 + 0.1).toFixed(2)}s e ${(catalogMaxSec - 1 + 0.5).toFixed(2)}s sem esticar editDuration de trechos curtos); todo primaryRefId deve existir exatamente em performanceUnits ou editorialReservations.`,
        '',
        '=== SEU MAPA ANTERIOR (JSON) ===',
        rawResponseText.slice(0, 48_000),
        '',
        'Retorne EXCLUSIVAMENTE o JSON completo corrigido conforme o schema.',
      ].join('\n')

      const repairStartedAt = Date.now()
      const repairTurn = await this.aiRouter.runStructuredStep({
        provider: stageDirector.provider,
        stageId: 'creative_direction',
        model: stageDirector.model,
        effort: effectiveEffort,
        schemaFile: 'p05-coverage-map-repair.json',
        schema: COVERAGE_MAP_JSON_SCHEMA,
        prompt: repairPrompt,
        invalidMessage: 'A reformulação técnica do Mapa de Cobertura não retornou JSON válido.',
        timeoutMs: 360_000,
        printTimeout: '6m',
        trackLiveness: true,
        requestKey: `coverage-map:${ctx.run.id}:repair-1`,
        signal: ctx.signal,
        inactivityTimeoutMs: 360_000,
        maxWallClockMs: 12 * 60_000,
        maxResumeAttempts: 1,
        maxFreshRetries: 0,
      })

      activeRaw = repairTurn.data
      rawResponseText = JSON.stringify(activeRaw)
      revisionPromptsAndResponses.push({
        round: 1,
        diagnostics: errorList,
        rawResponse: rawResponseText,
        durationMs: Date.now() - repairStartedAt,
      })
      validationNotes.push(
        `1 rodada de reformulação técnica devolvida à própria IA (${errorList.length} apontamento(s); 0 reescritas artísticas manuais do Atlas).`,
      )

      normalized = normalizeRawCoveragePayload({
        raw: activeRaw,
        ctx,
        masterDurationSec,
        baselineJobs,
      })
      validation = validateCoverageMapDocument({
        masterDurationSec,
        workflowPreset: bounds.preset,
        lipsyncCutDuration: cutConfig,
        timelineSlots: normalized.timelineSlots,
        performanceUnits: normalized.performanceUnits,
        editorialReservations: normalized.editorialReservations,
        registeredBandMemberNames: (ctx.artistProfile?.bandMembers ?? []).map((m) => m.name),
        reviewedCuts: ctx.track.cuts,
      })
    } else {
      validationNotes.push('Aprovado na validação técnica na 1ª rodada (0 erros, 0 reescritas manuais do Atlas).')
    }

    if (!validation.valid) {
      const remaining = validation.issues
        .filter((i) => i.severity === 'error')
        .map((i) => `[${i.code}] ${i.message}`)
        .join(' | ')
      throw new Error(
        `COVERAGE_MAP_TECHNICAL_VALIDATION_FAILED: A IA não satisfez os critérios técnicos objetivos após reformulação (${remaining}).`,
      )
    }

    const baselineComparison = buildCoverageBaselineComparison({
      musicIntervalsCount: ctx.track.cuts?.length ?? 0,
      baselineBackboneJobs: baselineJobs,
      timelineSlots: normalized.timelineSlots,
      performanceUnits: normalized.performanceUnits,
      editorialReservations: normalized.editorialReservations,
      workflowPreset: bounds.preset,
    })

    const downstreamContracts = buildCoverageDownstreamContracts({
      approvedConceptLocations: ctx.approvedConcept.locations ?? [],
      singerName: ctx.artistProfile?.stageName || 'Cantor Principal',
      performanceUnits: normalized.performanceUnits,
      editorialReservations: normalized.editorialReservations,
      timelineSlots: normalized.timelineSlots,
    })

    const nowIso = new Date().toISOString()
    const totalDurationMs = Date.now() - totalStartedAt
    const rawResponseSha256 = sha256Hex(rawResponseText)
    const artifactPath = ctx.workspaceRootDir
      ? getCoverageMapArtifactPath(ctx.workspaceRootDir)
      : null

    const coverageMap: CoverageMapRecord = {
      schemaVersion: COVERAGE_MAP_SCHEMA_VERSION,
      version: 1,
      runId: ctx.run.id,
      projectId: ctx.projectId,
      approvedConceptId: ctx.approvedConcept.id,
      approvedConceptTitle: ctx.approvedConcept.title,
      brollResolutionStrategy: brollStrategy,
      lipsyncCutDurationMode: cutConfig.mode,
      workflowPreset: bounds.preset,
      masterDurationSec,
      directorOverview: normalized.directorOverview,
      timelineSlots: normalized.timelineSlots,
      performanceUnits: normalized.performanceUnits,
      editorialReservations: normalized.editorialReservations,
      validation,
      baselineComparison,
      downstreamContracts,
      provenance: {
        provider: firstTurn.provenance.provider,
        requestedModel: stageDirector.model,
        canonicalModel: firstTurn.provenance.canonicalModel ?? stageDirector.model,
        effort: firstTurn.provenance.effort ?? effectiveEffort,
        executedAt: nowIso,
        durationMs: totalDurationMs,
        promptSha256,
        rawResponseSha256,
        promptChars: prompt.length,
        rawResponseChars: rawResponseText.length,
        wasContextTruncated,
        cacheKey,
        cacheHit: false,
        rawAudioSent: false,
        imagesSent: false,
        webResearchExecuted: false,
        atlasForcedQuotaApplied: false,
        revisionsRequestedCount: revisionPromptsAndResponses.length,
        validationNotes,
        humanEditsCount: 0,
        lastEditedAt: null,
        provenanceArtifactPath: artifactPath,
      },
      updatedAt: nowIso,
    }

    if (ctx.workspaceRootDir) {
      const persisted: PersistedCoverageMapArtifact = {
        schemaVersion: COVERAGE_MAP_SCHEMA_VERSION,
        promptVersion: COVERAGE_MAP_PROMPT_VERSION,
        cacheKey,
        createdAt: nowIso,
        updatedAt: nowIso,
        prompt,
        rawAiResponse: rawResponseText,
        revisionPromptsAndResponses,
        coverageMap,
      }
      writeAtomicJsonArtifact(
        path.resolve(ctx.workspaceRootDir),
        '03_Direcao',
        'coverage-map-ai.json',
        persisted,
      )
    }

    logger.info('ai_studio.coverage_map.generated', {
      runId: ctx.run.id,
      provider: coverageMap.provenance.provider,
      model: coverageMap.provenance.canonicalModel,
      durationMs: totalDurationMs,
      performanceJobs: coverageMap.performanceUnits.length,
      editorialReservations: coverageMap.editorialReservations.length,
      timelineSlots: coverageMap.timelineSlots.length,
      savedGenerationPercent: coverageMap.baselineComparison.savedGenerationPercent,
    })

    return {
      coverageMap,
      artifactPath,
      cacheHit: false,
    }
  }

  /**
   * Aplica edição humana ao Mapa de Cobertura e persiste nova versão em disco preservando prompt/resposta bruta originais.
   */
  applyAndPersistEdit(input: {
    current: CoverageMapRecord
    patch: CoverageMapEditPatch
    workspaceRootDir?: string | null
    run: AiStudioRun
    approvedConceptLocations?: string[]
    singerName?: string
  }): CoverageMapRecord {
    const next = applyCoverageMapEditPatch(input.current, input.patch, {
      lipsyncCutDuration: input.run.productionConfig?.lipsyncCutDuration ?? null,
      approvedConceptLocations: input.approvedConceptLocations,
      singerName: input.singerName,
    })
    if (!next.validation.valid) {
      const errs = next.validation.issues
        .filter((i) => i.severity === 'error')
        .map((i) => `[${i.code}] ${i.message}`)
        .join(' | ')
      throw new Error(`COVERAGE_MAP_EDIT_INVALID: A edição violou regras técnicas objetivas (${errs}).`)
    }
    if (input.workspaceRootDir) {
      const resolvedRoot = path.resolve(input.workspaceRootDir)
      const existing = readPersistedCoverageMapArtifact(resolvedRoot)
      const prevHistory = Array.isArray(existing?.versionHistory) ? existing.versionHistory : []
      const hasCurrentInHistory = prevHistory.some((item) => item.version === input.current.version)
      const nextHistory = hasCurrentInHistory ? prevHistory : [...prevHistory, input.current]

      // Grava cópia imutável de recuperação da versão anterior (ex.: coverage-map-v1.json) caso ainda não exista
      const snapshotName = `coverage-map-v${input.current.version}.json`
      const snapshotPath = path.join(resolvedRoot, '03_Direcao', snapshotName)
      if (!fs.existsSync(snapshotPath)) {
        writeAtomicJsonArtifact(resolvedRoot, '03_Direcao', snapshotName, {
          schemaVersion: COVERAGE_MAP_SCHEMA_VERSION,
          promptVersion: existing?.promptVersion ?? COVERAGE_MAP_PROMPT_VERSION,
          cacheKey: existing?.cacheKey ?? input.current.provenance.cacheKey,
          preservedAt: next.updatedAt,
          supersededByVersion: next.version,
          coverageMap: input.current,
        })
      }

      const persisted: PersistedCoverageMapArtifact = {
        schemaVersion: COVERAGE_MAP_SCHEMA_VERSION,
        promptVersion: existing?.promptVersion ?? COVERAGE_MAP_PROMPT_VERSION,
        cacheKey: existing?.cacheKey ?? next.provenance.cacheKey,
        createdAt: existing?.createdAt ?? next.provenance.executedAt,
        updatedAt: next.updatedAt,
        prompt: existing?.prompt ?? '',
        rawAiResponse: existing?.rawAiResponse ?? '',
        revisionPromptsAndResponses: existing?.revisionPromptsAndResponses ?? [],
        versionHistory: nextHistory,
        coverageMap: next,
      }
      writeAtomicJsonArtifact(
        resolvedRoot,
        '03_Direcao',
        'coverage-map-ai.json',
        persisted,
      )
    }
    return next
  }
}

export const defaultAiStudioCoverageMapService = new AiStudioCoverageMapService()
