import { applyStagePlacementPolicy, evaluateStagePlacement, resolveStagePlacementMode, stagePlacementQcInstructions, STAGE_PLACEMENT_SCHEMA } from '../../../shared/aiStudio/stagePlacementPolicy'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  ArtistIdentityProfile,
  VisualBibleDocument,
} from '../../../shared/aiStudio/types'
import {
  inspectReferenceCriticalDefects,
  type ReferenceVisualQcApprovalTier,
  type ReferenceVisualQcCheckCategory,
  type ReferenceVisualQcCriterionResult,
  type ReferenceVisualQcDefectClass,
  type ReferenceVisualQcFeatureObservation,
  type ReferenceVisualQcObservationStatus,
  type ReferenceVisualQcReport,
  type VisualDependencyGraphState,
  type VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'
import {
  DEFAULT_FLOW_IMAGE_MAX_INGREDIENTS,
  selectFlowIngredientsWithHierarchy,
  type SceneIngredientCategory,
  type SelectedFlowIngredient,
} from '../../../shared/aiStudio/flowIngredientHierarchy'
import {
  MUSICIAN_IDENTITY_QC_SCHEMA,
  SINGER_IDENTITY_QC_SCHEMA,
  buildMusicianIdentityQcInstructions,
  buildSingerIdentityQcInstructions,
  evaluateMusicianIdentityGate,
  evaluateSingerIdentityGate,
  referenceNodeInvolvesMusician,
  referenceNodeInvolvesSinger,
  type MusicianIdentityGateResult,
  type OfficialSingerIdentityTraits,
  type SingerIdentityGateResult,
} from '../../../shared/aiStudio/singerIdentityLock'
import { applyGlobalImageRealismPolicy } from '../../../shared/aiStudio/photographicRealismPolicy'
import { isLiveShowConcertContext } from '../../../shared/aiStudio/storyboardEngine'
import { sharedFlowStageTimings } from '../flow/flowStageTimings'
import { defaultSingerIdentityTraitsService, type SingerIdentityTraitsService } from './singerIdentityTraits'
import { AntigravityService } from '../antigravity/AntigravityService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import {
  formatAiStudioDirectorProviderLabel,
  resolveEffectiveStageDirector,
} from '../../../shared/aiStudio/productionDirectorConfig'
import {
  AiStudioStructuredAiRouter,
  type AiStudioStructuredStepRunner,
} from './AiStudioStructuredAiRouter'
import { logger } from '../logging/logger'
import { ensureAiStudioProjectLayout, resolveSafeProjectPath } from './projectWorkspaceLayout'
import { prepareVisionImageDerivative } from './visionDerivativeHelper'

const MAX_QC_COMPARISON_REFS = 5

function qcReferencePriorityRank(ingredientType: string): number {
  switch (ingredientType) {
    case 'singer_character_sheet':
      return 1
    case 'singer_production_look':
    case 'singer_production_sheet':
      return 2
    case 'band_sheet_consolidated':
    case 'band_ensemble_production':
      return 3
    case 'musician_character_sheet':
    case 'musician_production_look':
      return 4
    case 'stage_wide_master':
    case 'scenario_primary':
      return 5
    case 'scenario_perspective':
      return 6
    default:
      return 7
  }
}

async function stageLightVisionCopy(
  sourcePath: string,
  destBaseNoExt: string,
  visionCacheDir: string,
): Promise<string> {
  const prep = await prepareVisionImageDerivative(sourcePath, {
    cacheDir: visionCacheDir,
    maxLongEdgePx: 1280,
    qscale: 4,
  })
  const ext = path.extname(prep.visionPath) || path.extname(sourcePath) || '.jpg'
  const destPath = `${destBaseNoExt}${ext}`
  fs.copyFileSync(prep.visionPath, destPath)
  return destPath
}

export interface ReferenceVisualQcInput {
  projectRootDir: string
  runId: string
  node: VisualReferenceDependencyNode
  graph: VisualDependencyGraphState
  visualBible: VisualBibleDocument | null
  artistProfile: ArtistIdentityProfile | null
  generatedImagePath: string
  generatedSha256: string
  attemptNumber: number
}

export interface ReferenceVisualQcResult {
  report: ReferenceVisualQcReport
  correctedPrompt: string | null
}

export interface ReferenceVisualQcEvaluator {
  evaluateReferenceImage(input: ReferenceVisualQcInput): Promise<ReferenceVisualQcResult>
}

export type SceneFrameVisualQcCheckCategory =
  | 'facial_identity_hair_beard'
  | 'tattoos_and_anatomy'
  | 'wardrobe_continuity'
  | 'scenario_and_perspective'
  | 'microphone_and_instruments'
  | 'positioning_and_framing'
  | 'artifacts_and_unwanted_characters'

export interface SceneFrameVisualQcCriterionResult {
  category: SceneFrameVisualQcCheckCategory
  applicable: boolean
  passed: boolean
  notes: string
}

export interface StageAndConcertIntegrityGateResult {
  passed: boolean
  unmannedInstrumentsOrEmptyStageDetected: boolean
  missingBandInStageVocalBackground: boolean
  emptyStadiumOrMissingLiveAudienceDetected: boolean
  reasons: string[]
  recommendedPromptFix: string | null
}

export interface SceneFrameVisualQcReport {
  inspectedAt: string
  sceneId: string
  sceneNumber: number
  sceneCategory: SceneIngredientCategory
  inspectedVersion: number
  inspectedSha256: string
  decision: 'approved' | 'rejected'
  /** Estado canônico em 5 níveis (Seção 4): separa falha técnica do avaliador e inconclusivo de reprovação real. */
  qcState?: 'approved' | 'rejected' | 'inconclusive' | 'evaluator_technical_error' | 'not_evaluated'
  /** True quando o avaliador apresentou timeout, erro técnico, indisponibilidade ou JSON inválido (NUNCA regenerar imagem). */
  evaluatorFailure?: boolean
  inconclusiveReason?: string | null
  overallScore: number
  artistDecharacterized: boolean
  blocksLtx25: boolean
  summary: string
  rejectionReasons: string[]
  checkedCriteria: SceneFrameVisualQcCriterionResult[]
  recommendedPromptPatch?: string | null
  inspectedBy:
    | 'antigravity_multimodal_scene_qc'
    | 'codex_multimodal_scene_qc'
    | 'claude_multimodal_scene_qc'
  /** Porta de identidade do cantor; presente quando a cena contém o cantor. */
  singerIdentityGate?: SingerIdentityGateResult | null
  /** Porta dura de integridade de banda ativa, proibição de palco vazio e show gospel ao vivo em estádio. */
  stageAndConcertIntegrityGate?: StageAndConcertIntegrityGateResult | null
  /** Evidence for the physical location of visible performers, independent of camera placement. */
  stagePlacementGate?: ReturnType<typeof evaluateStagePlacement> | null
  comparedReferences: Array<{
    refId: string
    alias: string
    fileName: string
    ingredientType: string
  }>
}

export interface SceneFrameVisualQcInput {
  projectRootDir: string
  runId: string
  sceneId: string
  sceneNumber: number
  sceneCategory: SceneIngredientCategory
  version: number
  generatedImagePath: string
  generatedSha256: string
  promptUsed: string
  framing?: string
  cameraAngle?: string
  spatialPosition?: string
  participants?: string[]
  instruments?: string[]
  sceneQcCriteria?: string[]
  referenceIngredients: SelectedFlowIngredient[]
  visualBible: VisualBibleDocument | null
  artistProfile: ArtistIdentityProfile | null
}

export interface SceneFrameVisualQcResult {
  report: SceneFrameVisualQcReport
  correctedPrompt: string | null
}

export interface SceneFrameVisualQcEvaluator {
  evaluateSceneFrameImage(input: SceneFrameVisualQcInput): Promise<SceneFrameVisualQcResult>
}

export type SceneFrameRepairMode = 'surgical_edit' | 'full_regenerate'

export type SurgicalEditTargetRefKind =
  | 'singer'
  | 'band'
  | 'wardrobe'
  | 'instrument'
  | 'microphone'

export interface SceneFrameRepairDecision {
  mode: SceneFrameRepairMode
  reason: string
  failedCategories: SceneFrameVisualQcCheckCategory[]
  structuralBlockers: string[]
  surgicalInstruction: string | null
  targetRefKinds: SurgicalEditTargetRefKind[]
}

const STRUCTURAL_QC_CATEGORIES = new Set<SceneFrameVisualQcCheckCategory>([
  'scenario_and_perspective',
  'positioning_and_framing',
])

const STRUCTURAL_DEFECT_TEXT_RE =
  /\b(enquadramento|framing|plano\s+(?:aberto|fechado|m[eé]dio|americano|geral)|cintura|peito\s+para\s+cima|recorte\s+(?:mais\s+aberto|incorreto|excede)|crop\s+(?:too\s+wide|too\s+tight|wrong)|camera\s+angle|ângulo\s+de\s+c[aâ]mera|perspectiva|cen[aá]rio\s+(?:errado|diferente|divergente)|palco\s+vazio|empty\s+stage|plateia\s+ausente|sem\s+banda|missing\s+band|unmanned\s+instruments)\b/i

/**
 * Classifica deterministicamente (sem chamada extra de LLM) se uma reprovação de QC visual
 * deve ser corrigida via edição cirúrgica in-place no Google Flow (`POST /media/edit`, preservando
 * composição/enquadramento/iluminação) ou se exige regeneração completa do zero.
 */
export function decideSceneFrameRepairStrategy(
  report: SceneFrameVisualQcReport | null | undefined,
): SceneFrameRepairDecision {
  if (!report || report.decision !== 'rejected') {
    return {
      mode: 'full_regenerate',
      reason: 'not_rejected',
      failedCategories: [],
      structuralBlockers: [],
      surgicalInstruction: null,
      targetRefKinds: [],
    }
  }

  const failedCriteria = (report.checkedCriteria ?? []).filter((c) => c.applicable && !c.passed)
  const failedCategories = failedCriteria.map((c) => c.category)
  const structuralBlockers: string[] = []

  if (typeof report.overallScore === 'number' && report.overallScore < 55) {
    structuralBlockers.push(`low_score:${Math.round(report.overallScore)}`)
  }
  if (report.stageAndConcertIntegrityGate && !report.stageAndConcertIntegrityGate.passed) {
    structuralBlockers.push('stage_and_concert_integrity_gate_failed')
  }
  for (const cat of failedCategories) {
    if (STRUCTURAL_QC_CATEGORIES.has(cat)) {
      structuralBlockers.push(`structural_category:${cat}`)
    }
  }
  const combinedReasons = [
    ...(report.rejectionReasons ?? []),
    ...failedCriteria.map((c) => c.notes),
  ]
    .map((s) => String(s ?? '').trim())
    .filter(Boolean)
  if (combinedReasons.some((txt) => STRUCTURAL_DEFECT_TEXT_RE.test(txt))) {
    structuralBlockers.push('structural_framing_or_scenario_defect_in_notes')
  }

  if (structuralBlockers.length > 0 || (failedCategories.length === 0 && combinedReasons.length === 0)) {
    return {
      mode: 'full_regenerate',
      reason: structuralBlockers[0] ?? 'no_localized_defect_identified',
      failedCategories,
      structuralBlockers,
      surgicalInstruction: null,
      targetRefKinds: [],
    }
  }

  const targetRefKindsSet = new Set<SurgicalEditTargetRefKind>()
  for (const cat of failedCategories) {
    if (cat === 'facial_identity_hair_beard' || cat === 'tattoos_and_anatomy') {
      targetRefKindsSet.add('singer')
    } else if (cat === 'wardrobe_continuity') {
      targetRefKindsSet.add('wardrobe')
      targetRefKindsSet.add('singer')
    } else if (cat === 'microphone_and_instruments') {
      targetRefKindsSet.add('microphone')
      targetRefKindsSet.add('instrument')
    }
  }
  if (report.artistDecharacterized) {
    targetRefKindsSet.add('singer')
  }

  const conciseFixes = (
    report.rejectionReasons.length > 0
      ? report.rejectionReasons
      : failedCriteria.map((c) => c.notes)
  )
    .map((s) => String(s ?? '').replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 3)
    .join('; ')
    .slice(0, 420)

  const surgicalInstruction = conciseFixes
    ? `Make ONLY these targeted localized fixes while keeping the exact camera framing, perspective, lighting, stage architecture, audience, background musicians, and all already-correct areas completely unchanged: ${conciseFixes}. Preserve natural photographic realism and consistent skin/fabric textures.`
    : null

  if (!surgicalInstruction) {
    return {
      mode: 'full_regenerate',
      reason: 'empty_surgical_instruction',
      failedCategories,
      structuralBlockers: [],
      surgicalInstruction: null,
      targetRefKinds: [],
    }
  }

  return {
    mode: 'surgical_edit',
    reason: `localized_defects:${failedCategories.join(',') || 'qc_reasons'}`,
    failedCategories,
    structuralBlockers: [],
    surgicalInstruction,
    targetRefKinds: [...targetRefKindsSet],
  }
}

const SCENE_FRAME_QC_CATEGORIES: SceneFrameVisualQcCheckCategory[] = [
  'facial_identity_hair_beard',
  'tattoos_and_anatomy',
  'wardrobe_continuity',
  'scenario_and_perspective',
  'microphone_and_instruments',
  'positioning_and_framing',
  'artifacts_and_unwanted_characters',
]

const SCENE_FRAME_QC_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    decision: { type: 'string', enum: ['approved', 'rejected'] },
    overallScore: { type: 'number' },
    artistDecharacterized: { type: 'boolean' },
    summary: { type: 'string' },
    rejectionReasons: { type: 'array', items: { type: 'string' } },
    checkedCriteria: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          category: { type: 'string', enum: SCENE_FRAME_QC_CATEGORIES },
          applicable: { type: 'boolean' },
          passed: { type: 'boolean' },
          notes: { type: 'string' },
        },
        required: ['category', 'applicable', 'passed', 'notes'],
      },
    },
    correctedPrompt: { type: 'string' },
  },
  required: [
    'decision',
    'overallScore',
    'artistDecharacterized',
    'summary',
    'rejectionReasons',
    'checkedCriteria',
    'correctedPrompt',
  ],
}

const QC_CATEGORIES: ReferenceVisualQcCheckCategory[] = [
  'facial_identity',
  'tattoos_and_anatomy',
  'wardrobe_bible_fidelity',
  'official_instruments',
  'custom_microphone',
  'scenario_architecture',
  'four_perspectives_continuity',
  'stage_master_positioning',
  'artifacts_and_unwanted_characters',
]

const QC_OBSERVATION_STATUSES: ReferenceVisualQcObservationStatus[] = [
  'verified_match',
  'incorrect',
  'missing',
  'occluded',
  'partially_visible',
  'not_verifiable_at_angle',
  'incompatible_with_reference',
]

const QC_DEFECT_CLASSES: ReferenceVisualQcDefectClass[] = [
  'critical_identity_defect',
  'critical_continuity_defect',
  'technical_incompatibility',
  'relevant_aesthetic_divergence',
  'minor_aesthetic_divergence',
  'non_verifiable_feature',
]

const QC_APPROVAL_TIERS: ReferenceVisualQcApprovalTier[] = [
  'approved_clean',
  'approved_with_aesthetic_caveats',
  'rejected',
]

const VISUAL_QC_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    decision: { type: 'string', enum: ['approved', 'rejected'] },
    approvalTier: { type: 'string', enum: QC_APPROVAL_TIERS },
    overallScore: { type: 'number' },
    cinematicImpactAssessment: { type: 'string' },
    aestheticCaveats: { type: 'array', items: { type: 'string' } },
    summary: { type: 'string' },
    rejectionReasons: { type: 'array', items: { type: 'string' } },
    checkedCriteria: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          category: { type: 'string', enum: QC_CATEGORIES },
          applicable: { type: 'boolean' },
          passed: { type: 'boolean' },
          observationStatus: { type: 'string', enum: QC_OBSERVATION_STATUSES },
          notes: { type: 'string' },
        },
        required: ['category', 'applicable', 'passed', 'observationStatus', 'notes'],
      },
    },
    featureObservations: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          feature: { type: 'string' },
          status: { type: 'string', enum: QC_OBSERVATION_STATUSES },
          severity: { type: 'string', enum: ['info', 'warning', 'blocking'] },
          defectClass: { type: 'string', enum: QC_DEFECT_CLASSES },
          notes: { type: 'string' },
        },
        required: ['feature', 'status', 'severity', 'defectClass', 'notes'],
      },
    },
    correctedPrompt: { type: 'string' },
    recommendedIngredientAdjustments: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'decision',
    'approvalTier',
    'overallScore',
    'cinematicImpactAssessment',
    'aestheticCaveats',
    'summary',
    'rejectionReasons',
    'checkedCriteria',
    'featureObservations',
    'correctedPrompt',
    'recommendedIngredientAdjustments',
  ],
}

export function buildPurposeAdaptedReferenceQcRubric(node: VisualReferenceDependencyNode): {
  purposeProfile: string
  instructions: string
} {
  switch (node.nodeKind) {
    case 'primary_architecture':
      return {
        purposeProfile: 'primary_architecture_empty_stage',
        instructions: [
          'PERFIL DE FINALIDADE: MATRIZ ARQUITETÔNICA DO CENÁRIO (PALCO SEM MÚSICOS).',
          '- Exija rigor estrutural máximo em geometria do palco, boca de cena, materiais, balcões, distribuição real da plateia (quando show ao vivo), posicionamento dos equipamentos e iluminação cinematográfica natural.',
          '- Critérios de rosto, tatuagens, figurino e microfone do cantor NÃO se aplicam (`applicable: false, passed: true, observationStatus: "not_verifiable_at_angle"`).',
          '- Reprove IMEDIATAMENTE se inventar músicos/rostos no palco ou alterar a arquitetura aprovada.',
        ].join('\n'),
      }
    case 'complementary_architecture':
      return {
        purposeProfile: 'complementary_architecture_perspective',
        instructions: [
          'PERFIL DE FINALIDADE: PERSPECTIVA COMPLEMENTAR DO CENÁRIO.',
          '- Exija mudança real de posição da câmera preservando exatamente a arquitetura, materiais, painéis, balcões, equipamentos, plateia e iluminação da matriz aprovada.',
          '- NÃO exija legibilidade microscópica de tatuagens ou detalhes minúsculos de rosto à distância; quando não verificável pelo ângulo/distância, classifique como `not_verifiable_at_angle` ou `occluded` sem reprovar falsamente.',
          '- Reprove se recriar outro teatro/cenário, trocar posições dos músicos (quando presentes) ou alterar a geometria do palco.',
        ].join('\n'),
      }
    case 'singer_wardrobe':
    case 'musician_wardrobe':
      return {
        purposeProfile:
          node.nodeKind === 'singer_wardrobe'
            ? 'individual_singer_look_single_frame'
            : 'individual_musician_look_single_frame',
        instructions: [
          'PERFIL DE FINALIDADE: REFERÊNCIA INDIVIDUAL DE FIGURINO / IDENTIDADE (UM ÚNICO QUADRO, UMA ÚNICA PESSOA).',
          '- Exija RIGOR MÁXIMO em: exatamente UMA pessoa em UMA única fotografia (ZERO duplicação do personagem, ZERO colagem/montagem lado a lado, ZERO espelhamento), identidade facial/cabelo/barba/idade aparente, figurino da Bíblia Visual, instrumento oficial / microfone e tatuagens VISÍVEIS no ângulo.',
          '- DIFERENCIAÇÃO OBRIGATÓRIA DE VISIBILIDADE: uma tatuagem coberta pela manga/violão (`occluded`) ou virada para o lado oposto da câmera (`not_verifiable_at_angle`) NÃO deve ser classificada como `incorrect` nem reprovada falsamente! Reprove apenas se uma tatuagem VISÍVEL estiver espelhada, no braço/lado errado (`incorrect` / `incompatible_with_reference`) ou ausente numa região claramente exposta (`missing`).',
        ].join('\n'),
      }
    case 'singer_character_sheet':
      return {
        purposeProfile: 'authorized_multi_angle_character_sheet',
        instructions: [
          'PERFIL DE FINALIDADE: PRANCHA MULTIÂNGULO AUTORIZADA DO MESMO PERSONAGEM (EXCEÇÃO INTENCIONAL À REGRA DE IMAGEM INDIVIDUAL).',
          '- Múltiplas vistas/painéis (frontal, 3/4 esquerdo, 3/4 direito, perfil) do MESMO personagem SÃO ESPERADAS e NÃO configuram duplicação indevida!',
          '- Exija consistência rigorosa entre TODOS os ângulos: mesmo rosto, cabelo, barba, figurino, gola, microfone e lateralidade anatômica exata das tatuagens sem espelhamento (cruz no lado anatômico esquerdo do pescoço; "Faith" exclusivamente no antebraço direito).',
          '- Quando uma tatuagem ficar oculta em um ângulo específico (ex.: perfil oposto), classifique como `not_verifiable_at_angle` ou `occluded`, nunca como erro.',
        ].join('\n'),
      }
    case 'stage_master_composition':
      return {
        purposeProfile: 'stage_master_composition_unified_live',
        instructions: [
          'PERFIL DE FINALIDADE: STAGE MASTER COMPOSITION (PALCO COMPLETO UNIFICADO — CANTOR + BANDA + CENÁRIO + PLATEIA).',
          '- Deve ser UMA ÚNICA fotografia realista de show ao vivo (PROIBIDO colagem, montagem ou divisão em quadros).',
          '- Exija rigor contra: troca de identidade, músicos extras, ausência de qualquer integrante obrigatório, troca de instrumentos oficiais, inversão espacial/posições erradas no palco, figurinos inconsistentes, anatomia deformada ou alteração estrutural do teatro.',
          '- NÃO exija legibilidade microscópica de tatuagens pequenas em plano geral de palco; quando distantes ou cobertas por instrumento/braço, classifique como `not_verifiable_at_angle` ou `occluded` sem reprovar falsamente.',
        ].join('\n'),
      }
    default:
      return {
        purposeProfile: `reference_${node.nodeKind}`,
        instructions:
          'PERFIL DE FINALIDADE: REFERÊNCIA DE PRODUÇÃO. Adapte a cobrança de microdetalhes à distância/enquadramento e diferencie erro real (`incorrect`/`incompatible_with_reference`/`missing`) de oclusão (`occluded`) ou ângulo (`not_verifiable_at_angle`).',
      }
  }
}

function withSingerIdentitySchema<T extends { properties: Record<string, unknown>; required: string[] }>(schema: T): T {
  return {
    ...schema,
    properties: { ...schema.properties, singerIdentity: SINGER_IDENTITY_QC_SCHEMA },
    required: [...schema.required, 'singerIdentity'],
  }
}

function withMusicianIdentitySchema<T extends { properties: Record<string, unknown>; required: string[] }>(schema: T): T {
  return {
    ...schema,
    properties: { ...schema.properties, musicianIdentity: MUSICIAN_IDENTITY_QC_SCHEMA },
    required: [...schema.required, 'musicianIdentity'],
  }
}

const STAGE_AND_CONCERT_INTEGRITY_QC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    unmannedInstrumentsOrEmptyStageDetected: { type: 'boolean' },
    missingBandInStageVocalBackground: { type: 'boolean' },
    emptyStadiumOrMissingLiveAudienceDetected: { type: 'boolean' },
    evidenceNotes: { type: 'string' },
  },
  required: [
    'unmannedInstrumentsOrEmptyStageDetected',
    'missingBandInStageVocalBackground',
    'emptyStadiumOrMissingLiveAudienceDetected',
    'evidenceNotes',
  ],
}

function withStagePlacementSchema<T extends { properties: Record<string, unknown>; required: string[] }>(schema: T): T {
  return {
    ...schema,
    properties: { ...schema.properties, stagePlacement: STAGE_PLACEMENT_SCHEMA },
    required: [...schema.required, 'stagePlacement'],
  }
}

function withStageAndConcertIntegritySchema<T extends { properties: Record<string, unknown>; required: string[] }>(
  schema: T,
): T {
  return {
    ...schema,
    properties: { ...schema.properties, stageAndConcertIntegrity: STAGE_AND_CONCERT_INTEGRITY_QC_SCHEMA },
    required: [...schema.required, 'stageAndConcertIntegrity'],
  }
}

function isIndoorTheaterVenueContext(text: string): boolean {
  const norm = String(text ?? '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
  const hasTheaterSignals =
    /\b(teatro|theater|theatre|ferradura|horseshoe|balcao|balcoes|balcony|balconies|proscenio|proscenium|carvalho\s+fumado|smoked\s+oak|poltronas?\s+vinho|burgundy\s+(?:velvet\s+)?seats?|plateia\s+baixa|concert\s+hall|auditorio|auditorium)\b/.test(
      norm,
    )
  const hasStadiumSignals = /\b(estadio|stadium|arquibancadas?|bleachers|grandstands|gramado)\b/.test(norm)
  return hasTheaterSignals && !hasStadiumSignals
}

export function evaluateBandAndLiveShowFrameGate(input: {
  rawStageIntegrity?: unknown
  rawSummary?: string
  checkedCriteria?: SceneFrameVisualQcCriterionResult[]
  promptUsed: string
  sceneCategory: SceneIngredientCategory
  artistHasBand: boolean
  isLiveShowScene: boolean
  isIndoorTheaterVenue?: boolean
  referenceIngredients?: SelectedFlowIngredient[]
}): StageAndConcertIntegrityGateResult {
  const obj =
    input.rawStageIntegrity && typeof input.rawStageIntegrity === 'object'
      ? (input.rawStageIntegrity as Record<string, unknown>)
      : null
  const evidenceNotes = obj && typeof obj.evidenceNotes === 'string' ? obj.evidenceNotes.trim() : ''
  const combinedNotes = [
    input.rawSummary ?? '',
    evidenceNotes,
    ...(input.checkedCriteria ?? []).filter((c) => c.applicable && !c.passed).map((c) => c.notes),
  ]
    .join(' ')
    .toLowerCase()
  const promptNorm = input.promptUsed.toLowerCase()
  // BUG-P08-18 & BUG-P08-19: Remover blocos de estratégia/correção autônoma (que podem citar textos de erro
  // anteriores) e cláusulas NEGATIVAS de proteção ("NEVER any unmanned instrument", "no empty stage") antes
  // de detectar se o prompt PEDIU palco/estádio vazio!
  const promptPositiveOnly = promptNorm
    .replace(/\batlas\s+autonomous\s+correction\s+strategy\s*\[[^\]]+\]:[\s\S]*$/gi, ' ')
    .replace(/\bcritical\s+frame\s+qc\s+correction:[\s\S]*$/gi, ' ')
    .replace(
      /\b(?:never|no|not|without|zero|avoid|forbid(?:den)?|prohibit(?:ed)?|nenhum(?:a)?|sem|nunca|jamais|evit(?:e|ar))\s+(?:any\s+|an?\s+)?(?:empty\s+(?:[a-z]+\s+)?(?:stage|stadium|arena|bleachers|grandstands|seats|turf)|deserted\s+(?:stadium|bleachers)|unmanned\s+(?:instruments?|drum\s*kit|drums?|piano|organ)|unoccupied\s+(?:stage|drum\s*kit|piano|organ|instruments?)|palco\s+vazio|est[aá]dio\s+vazio|arquibancadas?\s+vazias?|plateia\s+vazia|instrumentos?\s+sem\s+(?:a\s+)?banda)\b/gi,
      ' ',
    )

  const promptExplicitEmptyStage =
    /\b(empty\s+(?:rooftop\s+|stadium\s+|concert\s+|wooden\s+|circular\s+|courtyard\s+|stone\s+)?stage|instruments?\s+on\s+(?:an?\s+)?empty\s+(?:[a-z]+\s+)?stage|unmanned\s+(?:instruments?|drum\s*kit|drums?|piano|organ)|unoccupied\s+(?:stage|drum\s*kit|piano|organ|instruments?)|palco\s+vazio|instrumentos?\s+sem\s+(?:a\s+)?banda)\b/i.test(
      promptPositiveOnly,
    )
  const promptExplicitEmptyStadium =
    /\b(empty\s+(?:stadium|arena|bleachers|grandstands|seats|turf)|deserted\s+(?:stadium|bleachers)|estadio\s+vazio|arquibancadas?\s+vazias?|plateia\s+vazia)\b/i.test(
      promptPositiveOnly,
    )

  const notesMentionEmptyStage =
    /\b(palco\s+vazio|empty\s+stage|unmanned\s+instruments?|instrumentos?\s+(?:vazios?|parados?|sozinhos?\s+no\s+palco|sem\s+m[uú]sicos?|sem\s+(?:a\s+)?banda)|bateria\s+(?:vazia|sem\s+baterista)|piano\s+(?:vazio|sem\s+pianista))\b/i.test(
      combinedNotes,
    )
  const notesMentionMissingVocalBand =
    /\b(instrumentos?\s+no\s+fundo\s+sem\s+(?:a\s+)?banda|sem\s+(?:a\s+)?banda\s+no\s+fundo|missing\s+band\s+in\s+background|unmanned\s+instruments?\s+behind\s+(?:the\s+)?singer)\b/i.test(
      combinedNotes,
    )
  const notesMentionEmptyStadium =
    /\b(est[aá]dio\s+vazio|arquibancadas?\s+(?:vazias?|desertas?)|plateia\s+vazia|sem\s+plateia|empty\s+(?:stadium|bleachers|grandstands|arena))\b/i.test(
      combinedNotes,
    )

  const unmannedInstrumentsOrEmptyStageDetected =
    input.artistHasBand &&
    (Boolean(obj?.unmannedInstrumentsOrEmptyStageDetected) || promptExplicitEmptyStage || notesMentionEmptyStage)

  const isVocalScene = input.sceneCategory === 'singer_solo' || input.sceneCategory === 'singer_with_band'
  const missingBandInStageVocalBackground =
    input.artistHasBand &&
    isVocalScene &&
    (Boolean(obj?.missingBandInStageVocalBackground) || notesMentionMissingVocalBand)

  const indoorTheater =
    input.isIndoorTheaterVenue ?? isIndoorTheaterVenueContext(`${input.promptUsed} ${evidenceNotes}`)
  const emptyStadiumOrMissingLiveAudienceDetected =
    input.isLiveShowScene &&
    !indoorTheater &&
    (Boolean(obj?.emptyStadiumOrMissingLiveAudienceDetected) || promptExplicitEmptyStadium || notesMentionEmptyStadium)

  const reasons: string[] = []
  if (unmannedInstrumentsOrEmptyStageDetected) {
    reasons.push(
      `Palco vazio ou instrumentos musicais parados sem integrantes da banda tocando detectados no frame${evidenceNotes ? ` (${evidenceNotes})` : ''}. Artista com banda cadastrada jamais pode ter cena de vídeo com instrumentos sem músicos.`,
    )
  }
  if (missingBandInStageVocalBackground) {
    reasons.push(
      `Cena vocal com profundidade de palco/instrumentos ao fundo sem os músicos da banda tocando atrás do cantor${evidenceNotes ? ` (${evidenceNotes})` : ''}.`,
    )
  }
  if (emptyStadiumOrMissingLiveAudienceDetected) {
    reasons.push(
      `Cena de show ao vivo / estádio gospel exibe estádio ou arquibancadas vazias ou carece de plateia real em adoração e iluminação de concerto ao vivo${evidenceNotes ? ` (${evidenceNotes})` : ''}.`,
    )
  }

  const passed = reasons.length === 0
  let recommendedPromptFix: string | null = null
  if (!passed) {
    const aliases = (input.referenceIngredients ?? []).map((r) => r.alias).filter(Boolean)
    if (input.sceneCategory === 'broll') {
      const refAlias = aliases[0] ?? '[cenario_principal]'
      recommendedPromptFix =
        input.isLiveShowScene && !indoorTheater
          ? `Photorealistic 35mm live gospel stadium concert B-roll photograph referenced from ${refAlias}, Medium Shot across a real packed stadium congregation worshipping with raised hands and deeply moved expressions under warm overhead concert spotlights, truss reflectors, and authentic live concert crowd wash lighting in clean natural air.`
          : indoorTheater
            ? `Photorealistic 35mm indoor concert theater B-roll photograph referenced from ${refAlias}, capturing authentic seated audience presence and warm wood-paneled theater architecture in optically clear air.`
            : `Photorealistic 35mm architectural and environmental B-roll photograph referenced from ${refAlias}, Wide exterior composition capturing surrounding architecture, natural daylight, and landscape textures away from the performance area in clean natural air.`
    } else if (isVocalScene && input.artistHasBand) {
      const bandAlias = aliases.find((a) => /banda|plano_geral_palco|palco_completo/i.test(a)) ?? '[banda]'
      const baseCleaned = input.promptUsed
        .replace(/\bempty\s+(?:[a-z]+\s+)?(?:stage|stadium|bleachers|grandstands|turf)\b/gi, 'active live concert stage')
        .replace(/\b(?:unmanned|unoccupied)\s+(?:instruments?|stage|drum\s*kit|piano|organ)\b/gi, 'active band setup')
        .trim()
      recommendedPromptFix = `${baseCleaned.replace(/\.\s*$/, '')}. Behind the lead singer in natural shallow depth-of-field bokeh, the official band musicians ${bandAlias} are visibly positioned at their stage stations actively playing their instruments${
        input.isLiveShowScene && !indoorTheater
          ? ' in front of a packed worshipping gospel stadium crowd under warm concert spotlights'
          : indoorTheater
            ? ' inside the warm wood-paneled horseshoe concert theater with balanced stage lighting and optically clear air'
            : ''
      }.`
    } else if (input.isLiveShowScene && !indoorTheater) {
      recommendedPromptFix = `${input.promptUsed
        .replace(/\bempty\s+(?:[a-z]+\s+)?(?:stage|stadium|bleachers|grandstands|turf)\b/gi, 'packed live gospel concert stadium')
        .replace(/\.\s*$/, '')}, surrounded by a real worshipping stadium crowd and warm concert stage spotlights in clean natural air.`
    }
  }

  return {
    passed,
    unmannedInstrumentsOrEmptyStageDetected,
    missingBandInStageVocalBackground,
    emptyStadiumOrMissingLiveAudienceDetected,
    reasons,
    recommendedPromptFix,
  }
}

function clampText(text: string, maxLen: number): string {
  const clean = text.trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, Math.max(0, maxLen - 3))}...`
}

function sanitizeSlug(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48) || 'ref'
}

/**
 * Agente real de Controle de Qualidade Visual Multimodal (Etapa 4C):
 * - Inspeciona visualmente a imagem gerada em disco comparando-a lado a lado com as referências oficiais
 *   (CharacterSheet, BandSheet, ancestrais aprovados e perspectivas irmãs) e com a Bíblia Visual.
 * - Utiliza staging temporário isolado dentro do diretório do projeto (somente leitura nos arquivos oficiais),
 *   apagado automaticamente no `finally`.
 * - Fail-closed: NUNCA aprova com base apenas na existência do arquivo ou em caso de falha da inspeção visual.
 */
export class AntigravityReferenceVisualQcService
  implements ReferenceVisualQcEvaluator, SceneFrameVisualQcEvaluator
{
  private readonly agy: AntigravityService
  private readonly identityTraits: Pick<SingerIdentityTraitsService, 'getTraits'> | null
  private readonly aiRouter: AiStudioStructuredStepRunner

  constructor(
    agy?: AntigravityService,
    identityTraits?: Pick<SingerIdentityTraitsService, 'getTraits'> | null,
    aiRouter?: AiStudioStructuredStepRunner | null,
  ) {
    this.agy = agy ?? new AntigravityService()
    this.identityTraits =
      identityTraits !== undefined ? identityTraits : process.env.VITEST ? null : defaultSingerIdentityTraitsService
    this.aiRouter = aiRouter ?? new AiStudioStructuredAiRouter({ antigravityService: this.agy })
  }

  private resolveQcDirector(runId: string) {
    try {
      const run = aiStudioRepository.getRun(runId)
      return resolveEffectiveStageDirector(run?.productionConfig, 'visual_qc')
    } catch {
      return resolveEffectiveStageDirector(null, 'visual_qc')
    }
  }

  /**
   * Falha da FERRAMENTA de QC (sem JSON, tempo esgotado) não é reprovação da imagem: repete a mesma avaliação
   * uma vez, com mais tempo, antes de cair no fail-closed (que consumiria uma tentativa de geração).
   */
  private async runQcStepWithRetry(
    runId: string,
    opts: Parameters<AntigravityService['runAiStudioStructuredStep']>[0] & { imagePaths?: string[] },
  ): Promise<{ data: Record<string, unknown>; provider: string }> {
    const director = this.resolveQcDirector(runId)
    const runOnce = (timeoutMs: number, printTimeout: string) =>
      this.aiRouter.runStructuredStep({
        provider: director.provider,
        stageId: 'visual_qc',
        model: director.model,
        effort: director.effort ?? opts.effort ?? 'low',
        schemaFile: opts.schemaFile,
        schema: opts.schema,
        prompt: opts.prompt,
        invalidMessage: opts.invalidMessage,
        allowedProjectRoot: opts.allowedProjectRoot,
        inspectSubdirs: opts.inspectSubdirs,
        imagePaths: opts.imagePaths,
        timeoutMs,
        printTimeout,
      })

    try {
      const outcome = await runOnce(opts.timeoutMs ?? 120_000, opts.printTimeout ?? '2m')
      return { data: outcome.data, provider: outcome.provenance.provider }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (/login|autentica|não encontrado|AI_PROVIDER_UNAVAILABLE|AI_PROVIDER_CAPABILITY_UNSUPPORTED/i.test(msg)) {
        throw err
      }
      logger.warn('ai_studio.visual_qc.tool_retry', {
        provider: director.provider,
        schemaFile: opts.schemaFile,
        error: msg,
      })
      const retryOutcome = await runOnce(Math.max(opts.timeoutMs ?? 120_000, 240_000), '4m')
      return { data: retryOutcome.data, provider: retryOutcome.provenance.provider }
    }
  }

  private async singerTraits(
    profile: ArtistIdentityProfile | null | undefined,
    runId?: string,
  ): Promise<OfficialSingerIdentityTraits | null> {
    if (!this.identityTraits) return null
    const director = runId ? this.resolveQcDirector(runId) : null
    return this.identityTraits.getTraits(profile, director).catch(() => null)
  }

  async evaluateReferenceImage(input: ReferenceVisualQcInput): Promise<ReferenceVisualQcResult> {
    const inspectedAt = new Date().toISOString()
    const qcDirector = this.resolveQcDirector(input.runId)
    const resolveInspectedBy = (provider: string): ReferenceVisualQcReport['inspectedBy'] =>
      provider === 'codex'
        ? 'codex_multimodal_qc'
        : provider === 'claude'
          ? 'claude_multimodal_qc'
          : 'antigravity_multimodal_qc'
    const resolvedGenerated = path.resolve(input.generatedImagePath)
    if (!fs.existsSync(resolvedGenerated)) {
      return {
        report: {
          inspectedAt,
          inspectedVersion: input.node.currentVersion,
          inspectedSha256: input.generatedSha256,
          decision: 'rejected',
          overallScore: 0,
          summary: 'Arquivo da imagem gerada não encontrado em disco para inspeção visual.',
          rejectionReasons: ['Arquivo de imagem ausente em disco — impossível aprovar sem análise visual real.'],
          checkedCriteria: [],
          inspectedBy: resolveInspectedBy(qcDirector.provider),
          attemptNumber: input.attemptNumber,
        },
        correctedPrompt: null,
      }
    }

    if (qcDirector.provider === 'antigravity') {
      const status = await this.agy.initialize()
      if (!status.authenticated || !status.connected) {
        return {
          report: {
            inspectedAt,
            inspectedVersion: input.node.currentVersion,
            inspectedSha256: input.generatedSha256,
            decision: 'rejected',
            overallScore: 0,
            summary: `${formatAiStudioDirectorProviderLabel(qcDirector.provider)} não autenticado para inspeção visual multimodal.`,
            rejectionReasons: [
              `Não foi possível executar análise visual real porque ${formatAiStudioDirectorProviderLabel(qcDirector.provider)} não está conectado. Revise manualmente ou reconecte em Configurações.`,
            ],
            checkedCriteria: [],
            inspectedBy: resolveInspectedBy(qcDirector.provider),
            attemptNumber: input.attemptNumber,
            evaluatorFailure: true,
          },
          correctedPrompt: null,
        }
      }
    }

    const layout = ensureAiStudioProjectLayout(input.projectRootDir)
    const stagingDir = resolveSafeProjectPath(
      layout.rootDir,
      path.join(
        '04_Referencias',
        '_qc_staging',
        `${sanitizeSlug(input.node.refId)}_v${input.node.currentVersion}_${crypto.randomUUID().slice(0, 6)}`,
      ),
    )
    fs.mkdirSync(stagingDir, { recursive: true })

    try {
      const visionCacheDir = resolveSafeProjectPath(layout.rootDir, path.join('04_Referencias', '_vision_cache'))
      const stagedGenerated = await stageLightVisionCopy(
        resolvedGenerated,
        path.join(stagingDir, '00_IMAGEM_GERADA_AVALIAR'),
        visionCacheDir,
      )

      const stagedRefsDescription: string[] = [
        `- IMAGEM GERADA A AVALIAR: "${stagedGenerated}" (refId="${input.node.refId}", label="${input.node.label}", kind="${input.node.nodeKind}", versão v${input.node.currentVersion})`,
      ]

      // Copiar ingredientes hierárquicos oficiais (CharacterSheet cantor/músico, BandSheet e ancestrais aprovados — somente leitura nos originais!)
      const seenPaths = new Set<string>([resolvedGenerated.toLowerCase()])
      let refIdx = 1
      const rawUpstreams = input.node.upstreamRefIds
        .map((upId) => input.graph.nodes[upId])
        .filter((p): p is VisualReferenceDependencyNode => Boolean(p?.currentLocalPath && fs.existsSync(p.currentLocalPath)))
        .map((p) => ({
          sourceRefId: p.refId,
          sourceNodeKind: p.nodeKind,
          localPath: p.currentLocalPath!,
          sha256: p.currentSha256 ?? '',
          version: p.currentVersion,
          uploadRightsConsented: true,
        }))
      const prioritizedQcRefs = selectFlowIngredientsWithHierarchy({
        targetKind: 'reference_image',
        targetRefId: input.node.refId,
        targetNodeKind: input.node.nodeKind,
        graph: input.graph,
        artistProfile: input.artistProfile,
        rawUpstreamSources: rawUpstreams,
        maxIngredients: Math.min(DEFAULT_FLOW_IMAGE_MAX_INGREDIENTS, MAX_QC_COMPARISON_REFS),
        fileExistsFn: (p) => fs.existsSync(p),
      })

      const refStageTasks: Array<{ sel: SelectedFlowIngredient; resolved: string; idx: number }> = []
      for (const sel of prioritizedQcRefs.selected) {
        if (!fs.existsSync(sel.localPath)) continue
        const pResolved = path.resolve(sel.localPath)
        if (seenPaths.has(pResolved.toLowerCase())) continue
        seenPaths.add(pResolved.toLowerCase())
        refStageTasks.push({ sel, resolved: pResolved, idx: refIdx })
        refIdx += 1
      }
      const stagedRefPaths = await Promise.all(
        refStageTasks.map((t) =>
          stageLightVisionCopy(
            t.resolved,
            path.join(
              stagingDir,
              `${String(t.idx).padStart(2, '0')}_REF_${sanitizeSlug(t.sel.ingredientType)}_${sanitizeSlug(t.sel.refId)}`,
            ),
            visionCacheDir,
          ),
        ),
      )
      for (let i = 0; i < refStageTasks.length; i += 1) {
        const sel = refStageTasks[i]!.sel
        stagedRefsDescription.push(
          `- REFERÊNCIA OBRIGATÓRIA (${sel.refId} · ${sel.ingredientType} · ${sel.origin}): "${stagedRefPaths[i]}" — ${sel.label} [${sel.selectionReason}]`,
        )
      }

      // Se for perspectiva complementar, incluir também perspectivas irmãs já aprovadas para auditar continuidade 4 ângulos
      if (input.node.nodeKind === 'complementary_architecture') {
        const siblings = Object.values(input.graph.nodes).filter(
          (n) =>
            n.refId !== input.node.refId &&
            n.nodeKind === 'complementary_architecture' &&
            n.status === 'approved' &&
            n.currentLocalPath &&
            fs.existsSync(n.currentLocalPath),
        )
        for (const sib of siblings.slice(0, 2)) {
          const sResolved = path.resolve(sib.currentLocalPath!)
          if (seenPaths.has(sResolved.toLowerCase())) continue
          seenPaths.add(sResolved.toLowerCase())
          const stagedSib = await stageLightVisionCopy(
            sResolved,
            path.join(stagingDir, `${String(refIdx).padStart(2, '0')}_PERSP_IRMA_${sanitizeSlug(sib.refId)}`),
            visionCacheDir,
          )
          stagedRefsDescription.push(
            `- PERSPECTIVA IRMÃ JÁ APROVADA (${sib.refId}): "${stagedSib}" — ${sib.label}`,
          )
          refIdx += 1
        }
      }

      const p06TattoosText =
        (input.visualBible?.p06Dossier?.singerIdentity?.permanentIdentity?.visibleTattoosAndLaterality ?? [])
          .map((t) => `${t.description} (${t.anatomicalLocation}, lado anatômico=${t.anatomicalSide}, NUNCA espelhar)`)
          .join('; ')
      const tattoosDesc =
        p06TattoosText ||
        (input.artistProfile?.tattoos ?? [])
          .map((t) => `${t.description} (${t.anatomicalLocation}, lado=${t.anatomicalSide}, NUNCA espelhar)`)
          .join('; ') ||
        input.artistProfile?.distinctiveMarks ||
        'Preservar marcas anatômicas da CharacterSheet sem espelhamento'

      const bibleSummary = input.visualBible
        ? [
            `Conceito Visual: ${clampText(input.visualBible.visualConceptSummary || '', 400)}`,
            `Cenário & Planta: ${clampText(input.visualBible.geographyAndFloorPlan || '', 550)}`,
            `Iluminação: ${clampText(input.visualBible.lightingDirection || '', 320)}`,
            `Materiais & Paleta: ${(input.visualBible.materialsAndPalette || []).join(', ')}`,
            `Figurinos da Bíblia: ${clampText(
              Object.entries(input.visualBible.wardrobeByRole || {})
                .map(([r, l]) => `${r}: ${l}`)
                .join(' | '),
              750,
            )}`,
            `Microfone: ${clampText(input.visualBible.microphoneSpec || '', 260)}`,
            `Posicionamento espacial: ${clampText(input.visualBible.stagePositionsRule || '', 420)}`,
            `Instrumentos & Banda: ${clampText(input.visualBible.instrumentsAndLineupNote || '', 340)}`,
            `Regras de continuidade: ${(input.visualBible.continuityRules || []).slice(0, 6).join(' | ')}`,
          ].join('\n')
        : '(Bíblia Visual indisponível — validar contra prompt e referências ancestrais)'

      const involvesSinger = referenceNodeInvolvesSinger(input.node.nodeKind)
      const involvesMusician =
        referenceNodeInvolvesMusician(input.node.nodeKind) &&
        (input.artistProfile?.bandMembers?.length ?? 0) > 0
      const singerTraitsForQc = involvesSinger ? await this.singerTraits(input.artistProfile, input.runId) : null
      const musicianMembersForQc = involvesMusician
        ? (input.artistProfile?.bandMembers ?? []).map((m) => ({
            name: m.name,
            musicalRole: m.musicalRole,
            officialInstrument: m.officialInstrument || m.instrument,
            physicalCharacteristics: m.physicalCharacteristics,
          }))
        : []
      const purposeRubric = buildPurposeAdaptedReferenceQcRubric(input.node)
      const prompt = [
        'Você é o Agente de Controle de Qualidade Visual Multimodal do Atlas AI Studio (Etapa 4C).',
        'INSPECIONE VISUALMENTE a imagem gerada e TODAS as referências ancestrais listadas abaixo abrindo os arquivos de imagem no diretório permitido.',
        'NUNCA aprove uma imagem apenas porque o arquivo existe: avalie visualmente pixel a pixel cada critério aplicável.',
        '',
        '=== RUBRICA ADAPTADA À FINALIDADE DESTA REFERÊNCIA ===',
        purposeRubric.instructions,
        '',
        '=== TAXONOMIA OBRIGATÓRIA DE OBSERVAÇÃO (`observationStatus` / `featureObservations`) ===',
        'Classifique CADA critério e CADA característica relevante com precisão usando EXATAMENTE um destes 7 estados:',
        '- `verified_match`: característica claramente visível e fiel à referência/Bíblia.',
        '- `incorrect`: característica visível porém errada (ex.: desenho divergente, lado anatômico espelhado, detalhe trocado).',
        '- `missing`: característica obrigatória ausente apesar de a área estar claramente exposta e enquadrada.',
        '- `occluded`: característica encoberta fisicamente por roupa, manga, instrumento, mão ou postura (NÃO reprovar por oclusão natural).',
        '- `partially_visible`: característica parcialmente visível no enquadramento/ângulo, compatível com a referência no trecho visível.',
        '- `not_verifiable_at_angle`: característica fora do campo de visão ou pequena demais para verificação na distância/ângulo do plano (NÃO reprovar falsamente).',
        '- `incompatible_with_reference`: incompatibilidade grave com a referência oficial (troca de identidade, duplicação indevida, instrumento errado, músico extra/faltando, alteração estrutural do cenário ou figurino contraditório).',
        'IMPORTANTE: Uma nota numérica alta NUNCA substitui aprovação artística humana; reporte com total honestidade tanto os acertos quanto qualquer defeito real.',
        '',
        '=== ARQUIVOS PARA INSPEÇÃO VISUAL ===',
        ...stagedRefsDescription,
        '',
        '=== CONTEXTO DA REFERÊNCIA ===',
        `refId: ${input.node.refId} | tipo: ${input.node.nodeKind} | categoria: ${input.node.roleCategory ?? 'n/a'} | aspectRatio: ${input.node.aspectRatio ?? '16:9'}`,
        `Objetivo (PT): ${input.node.plannedPromptPtSummary || input.node.label}`,
        `Prompt usado na geração (EN): ${clampText(input.node.plannedPrompt || '', 1200)}`,
        `Regras específicas deste nó: ${(input.node.continuityRules || []).join(' | ') || 'Seguir Bíblia Visual'}`,
        `Tatuagens e marcas imutáveis do artista: ${clampText(tattoosDesc, 320)}`,
        '',
        '=== BÍBLIA VISUAL DA PRODUÇÃO ===',
        bibleSummary,
        '',
        '=== 9 CRITÉRIOS OBRIGATÓRIOS DE CONTROLE DE QUALIDADE ===',
        'Retorne os 9 itens em `checkedCriteria` (marque `applicable: false, passed: true, observationStatus: "not_verifiable_at_angle"` APENAS se o critério não se aplicar a este tipo de nó; para todo critério aplicável, seja rigoroso e honesto!):',
        '1. `facial_identity`: Identidade facial fiel do cantor e/ou dos músicos oficiais comparada às imagens ancestrais (CharacterSheet/BandSheet).',
        '2. `tattoos_and_anatomy`: Tatuagens corretas na posição/lado anatômico exato quando visíveis (NUNCA espelhadas!) e anatomia humana sem mãos/dedos/rosto distorcidos. Diferencie `occluded` / `not_verifiable_at_angle` de `incorrect` / `missing`!',
        '3. `wardrobe_bible_fidelity`: Figurino exato definido na Bíblia Visual desta produção (e NÃO o figurino antigo da prancha de referência).',
        '4. `official_instruments`: Instrumentos musicais oficiais corretos (modelo, cor, acabamento e anatomia sem cordas/braços tortos).',
        '5. `custom_microphone`: Microfone personalizado e pedestal exatamente conforme especificado, sem obstruir boca/rosto/tatuagem.',
        '6. `scenario_architecture`: Consistência arquitetônica do cenário (materiais, painéis, piso, balcões, plateia, equipamentos, iluminação fisicamente plausível/motivada, atmosfera natural e limpa, e ausência de músicos em cenários vazios).',
        '7. `four_perspectives_continuity`: Continuidade espacial/arquitetônica entre o cenário principal e as perspectivas (mesmo ambiente visto de ângulos diferentes).',
        '8. `stage_master_positioning`: Posicionamento espacial correto e escala realista do cantor e dos músicos oficiais no plano geral do palco.',
        '9. `artifacts_and_unwanted_characters`: Ausência de deformações, duplicação indevida de personagem em foto individual (ATENÇÃO: prancha `singer_character_sheet` multiângulo autorizada NÃO é duplicação indevida!), texto/legendas/bordas indesejadas, marcas d\'água, personagens extras/não cadastrados E ausência de efeitos atmosféricos artificiais não solicitados (partículas suspensas no ar, poeira decorativa flutuante, névoa/haze artificial, fumaça sem origem física, feixes volumétricos/god rays exagerados, brilhos mágicos, brasas decorativas, bloom excessivo ou aspecto artificial de IA). ATENÇÃO: NÃO reprove fenômenos naturais fisicamente motivados e explicitamente previstos no conceito/Bíblia Visual.',
        '',
        ...(involvesSinger ? ['', buildSingerIdentityQcInstructions({ stageName: input.artistProfile?.stageName || 'o cantor', traits: singerTraitsForQc }), ''] : []),
        ...(involvesMusician ? ['', buildMusicianIdentityQcInstructions({ members: musicianMembersForQc }), ''] : []),
        '=== CLASSIFICAÇÃO INTELIGENTE DE DEFEITOS EM 6 NÍVEIS (`defectClass`) ===',
        'Classifique CADA item em `featureObservations` com EXATAMENTE um dos 6 níveis abaixo e avalie seu impacto cinematográfico real em `cinematicImpactAssessment`:',
        '1. `critical_identity_defect` (BLOQUEANTE): troca de rosto/identidade, espelhamento de tatuagem, tatuagem errada em área claramente exposta, duplicação indevida em foto individual, idade/porte trocados.',
        '2. `critical_continuity_defect` (BLOQUEANTE): instrumento oficial errado, músico obrigatório ausente ou extra inventado, cenário transformado em outro tipo de ambiente (ex.: estádio/igreja em vez de teatro), figurino contraditório com a Bíblia.',
        '3. `technical_incompatibility` (BLOQUEANTE): anatomia deformada (mãos/dedos/rosto), colagem/split-screen em imagem única, texto/marca d\'água, névoa/partículas artificiais de IA.',
        '4. `relevant_aesthetic_divergence` (NÃO BLOQUEANTE AUTOMATICAMENTE — RESSALVA ESTÉTICA): escolha estética ou de enquadramento que difere da descrição textual (ex.: acabamento metálico de guarda-corpos, altura de câmera ligeiramente diferente) MAS mantém arquitetura/identidade consistentes e solução visual cinematograficamente válida; registrar em `aestheticCaveats` para decisão do proprietário (podendo aprovar com ressalvas e sincronizar a Bíblia Visual).',
        '5. `minor_aesthetic_divergence` (NÃO BLOQUEANTE): detalhe secundário sem impacto na continuidade (ex.: número exato de dobras na manga, tonalidade sutil do fundo neutro).',
        '6. `non_verifiable_feature` (NÃO BLOQUEANTE): característica encoberta (`occluded`), parcialmente visível (`partially_visible`) ou pequena/fora do ângulo (`not_verifiable_at_angle`).',
        '',
        'REGRAS DE DECISÃO INTELIGENTE (NÃO BASEAR APENAS EM NOTA NUMÉRICA):',
        '- JAMAIS reprove uma imagem apenas por divergência estética menor/relevante ou por característica não verificável quando identidade, anatomia, instrumentos e continuidade estrutural estiverem íntegros.',
        '- JAMAIS aprove (`approved_clean` ou `approved_with_aesthetic_caveats`) se houver QUALQUER `critical_identity_defect`, `critical_continuity_defect` ou `technical_incompatibility` — mesmo que a nota numérica seja alta.',
        '- Use `approvalTier: "approved_clean"` + `decision: "approved"` quando houver 0 defeitos críticos e apenas itens `verified_match`, `minor_aesthetic_divergence` ou `non_verifiable_feature`.',
        '- Use `approvalTier: "approved_with_aesthetic_caveats"` + `decision: "approved"` quando houver 0 defeitos críticos, identidade/continuidade sólidas e apenas `relevant_aesthetic_divergence` listadas em `aestheticCaveats` (para que o proprietário decida aprovar com atualização seletiva da Bíblia ou ajustar).',
        '- Use `approvalTier: "rejected"` + `decision: "rejected"` quando houver QUALQUER defeito crítico (`critical_identity_defect`, `critical_continuity_defect`, `technical_incompatibility`).',
        '- Se reprovar: preencha `rejectionReasons` em Português explicando a causa raiz e escreva em `correctedPrompt` um prompt revisado em INGLÊS (80-140 palavras) mantendo realismo fotográfico natural.',
        '- CONCISÃO DE SAÍDA (OBRIGATÓRIA): seja objetivo — `summary` em 1-2 frases curtas, cada `notes`/`cinematicImpactAssessment` em no máximo 1 frase (~15-22 palavras), e `correctedPrompt: null` sempre que `decision === "approved"`.',
        '- Retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ].join('\n')

      const startedMs = Date.now()
      let qcSchema = involvesSinger ? withSingerIdentitySchema(VISUAL_QC_JSON_SCHEMA) : VISUAL_QC_JSON_SCHEMA
      if (involvesMusician) qcSchema = withMusicianIdentitySchema(qcSchema)
      const stagedImages = fs
        .readdirSync(stagingDir)
        .map((name) => path.join(stagingDir, name))
      const qcRunResult = await this.runQcStepWithRetry(input.runId, {
        schemaFile: involvesSinger
          ? involvesMusician
            ? 'ai-studio-reference-visual-qc-singer-band-schema.json'
            : 'ai-studio-reference-visual-qc-singer-schema.json'
          : involvesMusician
            ? 'ai-studio-reference-visual-qc-musician-schema.json'
            : 'ai-studio-reference-visual-qc-schema.json',
        schema: qcSchema,
        prompt,
        invalidMessage: 'Agente de QC Visual não retornou veredito JSON válido.',
        allowedProjectRoot: layout.rootDir,
        inspectSubdirs: [stagingDir],
        imagePaths: stagedImages,
        timeoutMs: involvesSinger ? 200_000 : 120_000,
        printTimeout: involvesSinger ? '3m' : '2m',
        effort: 'low',
      })
      const raw = qcRunResult.data
      sharedFlowStageTimings.patchLatest(input.runId, 'reference', input.node.refId, {
        qcMs: Date.now() - startedMs,
      })

      const rawCriteria = Array.isArray(raw.checkedCriteria)
        ? (raw.checkedCriteria as Array<Record<string, unknown>>)
        : []
      const checkedCriteria: ReferenceVisualQcCriterionResult[] = rawCriteria
        .map((c) => {
          const cat = String(c.category ?? '') as ReferenceVisualQcCheckCategory
          if (!QC_CATEGORIES.includes(cat)) return null
          const rawObs = String(c.observationStatus ?? '') as ReferenceVisualQcObservationStatus
          const observationStatus: ReferenceVisualQcObservationStatus | undefined =
            QC_OBSERVATION_STATUSES.includes(rawObs) ? rawObs : undefined
          return {
            category: cat,
            applicable: Boolean(c.applicable),
            passed: Boolean(c.passed),
            ...(observationStatus ? { observationStatus } : {}),
            notes: String(c.notes ?? '').trim() || 'Verificado visualmente.',
          }
        })
        .filter((x): x is ReferenceVisualQcCriterionResult => Boolean(x))

      const rawFeatureObs = Array.isArray(raw.featureObservations)
        ? (raw.featureObservations as Array<Record<string, unknown>>)
        : []
      const featureObservations: ReferenceVisualQcFeatureObservation[] = rawFeatureObs
        .map((obs) => {
          const feature = String(obs.feature ?? '').trim()
          const st = String(obs.status ?? '') as ReferenceVisualQcObservationStatus
          const sev = String(obs.severity ?? '')
          const rawClass = String(obs.defectClass ?? '') as ReferenceVisualQcDefectClass
          if (!feature || !QC_OBSERVATION_STATUSES.includes(st)) return null
          const severity: 'info' | 'warning' | 'blocking' =
            sev === 'blocking' ? 'blocking' : sev === 'warning' ? 'warning' : 'info'
          const defectClass: ReferenceVisualQcDefectClass | undefined =
            QC_DEFECT_CLASSES.includes(rawClass) ? rawClass : undefined
          return {
            feature,
            status: st,
            severity,
            ...(defectClass ? { defectClass } : {}),
            notes: String(obs.notes ?? '').trim() || feature,
          }
        })
        .filter((x): x is ReferenceVisualQcFeatureObservation => Boolean(x))
      const rawAestheticCaveats = Array.isArray(raw.aestheticCaveats)
        ? raw.aestheticCaveats.map((s) => String(s ?? '').trim()).filter(Boolean)
        : []
      const cinematicImpactAssessment =
        typeof raw.cinematicImpactAssessment === 'string' && raw.cinematicImpactAssessment.trim()
          ? raw.cinematicImpactAssessment.trim()
          : undefined

      const failedApplicable = checkedCriteria.filter((c) => c.applicable && !c.passed)
      const scoreRaw = typeof raw.overallScore === 'number' && Number.isFinite(raw.overallScore)
        ? Math.max(0, Math.min(100, Math.round(raw.overallScore)))
        : failedApplicable.length === 0
          ? 85
          : 45

      // Identidade do cantor decidida em CÓDIGO: falhou → reprova, mesmo com composição, luz e roupa boas.
      const singerIdentityGate = involvesSinger
        ? evaluateSingerIdentityGate(raw.singerIdentity, undefined, { traits: singerTraitsForQc })
        : null
      const musicianIdentityGate: MusicianIdentityGateResult | null =
        involvesMusician && raw.musicianIdentity !== undefined
          ? evaluateMusicianIdentityGate(raw.musicianIdentity)
          : null
      if (singerIdentityGate && !singerIdentityGate.passed) {
        const facial = checkedCriteria.find((c) => c.category === 'facial_identity')
        const note = singerIdentityGate.reasons.join(' ')
        if (facial) {
          facial.applicable = true
          facial.passed = false
          facial.notes = note
        } else {
          checkedCriteria.push({ category: 'facial_identity', applicable: true, passed: false, notes: note })
        }
        if (!failedApplicable.some((c) => c.category === 'facial_identity')) {
          failedApplicable.push(checkedCriteria.find((c) => c.category === 'facial_identity')!)
        }
      }
      if (musicianIdentityGate && !musicianIdentityGate.passed) {
        const facial = checkedCriteria.find((c) => c.category === 'facial_identity')
        const note = musicianIdentityGate.reasons.join(' ')
        if (facial) {
          facial.applicable = true
          facial.passed = false
          facial.notes = facial.notes ? `${facial.notes} ${note}` : note
        } else {
          checkedCriteria.push({ category: 'facial_identity', applicable: true, passed: false, notes: note })
        }
        if (!failedApplicable.some((c) => c.category === 'facial_identity')) {
          failedApplicable.push(checkedCriteria.find((c) => c.category === 'facial_identity')!)
        }
      }

      const preliminaryReport: ReferenceVisualQcReport = {
        inspectedAt,
        inspectedVersion: input.node.currentVersion,
        inspectedSha256: input.generatedSha256,
        decision: raw.decision === 'approved' ? 'approved' : 'rejected',
        overallScore: scoreRaw,
        summary: String(raw.summary ?? '').trim(),
        rejectionReasons: [],
        checkedCriteria,
        featureObservations,
        aestheticCaveats: rawAestheticCaveats,
        purposeProfile: purposeRubric.purposeProfile,
        inspectedBy: resolveInspectedBy(qcRunResult.provider),
        attemptNumber: input.attemptNumber,
        singerIdentityGate,
      }
      const defectAudit = inspectReferenceCriticalDefects(preliminaryReport)
      const hasCriticalDefects =
        defectAudit.hasCriticalDefects ||
        (singerIdentityGate != null && !singerIdentityGate.passed) ||
        (musicianIdentityGate != null && !musicianIdentityGate.passed)

      const rawTier = String(raw.approvalTier ?? '') as ReferenceVisualQcApprovalTier
      const mergedAestheticCaveats = [...new Set([...rawAestheticCaveats, ...defectAudit.aestheticCaveats])]

      // Decisão cinematográfica inteligente (NÃO baseada apenas em nota numérica):
      // - Qualquer defeito crítico -> SEMPRE rejected.
      // - Zero defeitos críticos + apenas divergência estética relevante -> approved_with_aesthetic_caveats.
      // - Zero defeitos críticos + sem divergência estética relevante -> approved_clean.
      let approvalTier: ReferenceVisualQcApprovalTier
      if (hasCriticalDefects) {
        approvalTier = 'rejected'
      } else if (rawTier === 'approved_with_aesthetic_caveats' || mergedAestheticCaveats.length > 0) {
        approvalTier = 'approved_with_aesthetic_caveats'
      } else {
        approvalTier = 'approved_clean'
      }
      const strictDecision: 'approved' | 'rejected' =
        approvalTier === 'rejected' ? 'rejected' : 'approved'

      const rejectionReasons =
        strictDecision === 'rejected'
          ? [
              ...new Set([
                ...(singerIdentityGate && !singerIdentityGate.passed ? singerIdentityGate.reasons : []),
                ...(musicianIdentityGate && !musicianIdentityGate.passed ? musicianIdentityGate.reasons : []),
                ...defectAudit.criticalReasons,
                ...(Array.isArray(raw.rejectionReasons)
                  ? raw.rejectionReasons.map((s) => String(s ?? '').trim()).filter(Boolean)
                  : []),
              ]),
            ]
          : []
      if (strictDecision === 'rejected' && rejectionReasons.length === 0) {
        for (const f of failedApplicable) {
          rejectionReasons.push(`${f.category}: ${f.notes}`)
        }
        if (rejectionReasons.length === 0) {
          rejectionReasons.push(
            String(raw.summary ?? '').trim() || `Pontuação visual insuficiente (${scoreRaw}/100).`,
          )
        }
      }

      const correctedPromptRaw = typeof raw.correctedPrompt === 'string' ? raw.correctedPrompt.trim() : ''
      const correctedPrompt =
        strictDecision === 'rejected' && correctedPromptRaw.length >= 40
          ? applyGlobalImageRealismPolicy({
              prompt: correctedPromptRaw,
              artisticContext: bibleSummary,
            }).prompt
          : null

      sharedFlowStageTimings.patchLatest(input.runId, 'reference', input.node.refId, {
        qcMs: Date.now() - startedMs,
        outcome: strictDecision,
        timestamps: { qcFinishedAt: new Date().toISOString() },
      })

      const recommendedIngredientAdjustments = Array.isArray(raw.recommendedIngredientAdjustments)
        ? raw.recommendedIngredientAdjustments.map((s) => String(s ?? '').trim()).filter(Boolean)
        : []

      const report: ReferenceVisualQcReport = {
        inspectedAt,
        inspectedVersion: input.node.currentVersion,
        inspectedSha256: input.generatedSha256,
        decision: strictDecision,
        approvalTier,
        hasCriticalDefects,
        ...(mergedAestheticCaveats.length > 0 ? { aestheticCaveats: mergedAestheticCaveats } : {}),
        ...(cinematicImpactAssessment ? { cinematicImpactAssessment } : {}),
        overallScore: scoreRaw,
        summary:
          String(raw.summary ?? '').trim() ||
          (strictDecision === 'approved'
            ? `Referência aprovada na inspeção visual multimodal (${scoreRaw}/100).`
            : `Referência reprovada na inspeção visual multimodal (${scoreRaw}/100).`),
        rejectionReasons,
        checkedCriteria,
        ...(featureObservations.length > 0 ? { featureObservations } : {}),
        purposeProfile: purposeRubric.purposeProfile,
        recommendedPromptPatch: correctedPrompt,
        recommendedIngredientAdjustments:
          singerIdentityGate && !singerIdentityGate.passed
            ? ['Reforçar o rosto oficial: CharacterSheet do cantor como ingrediente principal', ...recommendedIngredientAdjustments]
            : recommendedIngredientAdjustments,
        inspectedBy:
          qcRunResult.provider === 'codex'
            ? 'codex_multimodal_qc'
            : qcRunResult.provider === 'claude'
              ? 'claude_multimodal_qc'
              : 'antigravity_multimodal_qc',
        attemptNumber: input.attemptNumber,
        singerIdentityGate,
      }

      logger.info('ai_studio.visual_qc.evaluated', {
        runId: input.runId,
        refId: input.node.refId,
        decision: report.decision,
        overallScore: report.overallScore,
        failedCount: failedApplicable.length,
        durationMs: Date.now() - startedMs,
      })

      return { report, correctedPrompt }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error('ai_studio.visual_qc.failed', {
        runId: input.runId,
        refId: input.node.refId,
        error: msg,
      })
      return {
        report: {
          inspectedAt,
          inspectedVersion: input.node.currentVersion,
          inspectedSha256: input.generatedSha256,
          decision: 'rejected',
          overallScore: 0,
          summary: 'Falha técnica durante a inspeção visual multimodal (aprovação automática bloqueada por segurança).',
          rejectionReasons: [`Inspeção visual não pôde ser concluída: ${msg}`],
          checkedCriteria: [],
          inspectedBy: resolveInspectedBy(qcDirector.provider),
          attemptNumber: input.attemptNumber,
          evaluatorFailure: true,
        },
        correctedPrompt: null,
      }
    } finally {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true })
      } catch {
        /* ignore cleanup error */
      }
    }
  }

  /**
   * Controle de Qualidade Visual Multimodal para Frames Iniciais das Cenas (Seção 6):
   * - Inspeciona visualmente o frame gerado lado a lado com os ingredientes reais enviados ao Google Flow
   *   (CharacterSheet oficial, look aprovado, prancha de continuidade, BandSheet, cenário/perspectiva, microfone/instrumentos).
   * - Verifica identidade facial, cabelo, barba, tatuagens (sem espelhamento), figurino, cenário,
   *   microfone, instrumentos, posicionamento espacial e enquadramento.
   * - Fail-closed: qualquer descaracterização do artista ou falha de inspeção rejeita automaticamente
   *   e marca `blocksLtx25: true` para impedir liberação ao LTX-2.5.
   */
  async evaluateSceneFrameImage(input: SceneFrameVisualQcInput): Promise<SceneFrameVisualQcResult> {
    const inspectedAt = new Date().toISOString()
    const resolvedGenerated = path.resolve(input.generatedImagePath)
    const comparedReferences = input.referenceIngredients.map((r) => ({
      refId: r.refId,
      alias: r.alias,
      fileName: r.fileName,
      ingredientType: r.ingredientType,
    }))

    const resolveSceneInspectedBy = (
      provider: string,
    ): SceneFrameVisualQcReport['inspectedBy'] =>
      provider === 'codex'
        ? 'codex_multimodal_scene_qc'
        : provider === 'claude'
          ? 'claude_multimodal_scene_qc'
          : 'antigravity_multimodal_scene_qc'
    const sceneQcDirector = this.resolveQcDirector(input.runId)
    const stagePlacementMode = resolveStagePlacementMode({
      visualBible: input.visualBible,
      spatialPosition: input.spatialPosition,
      prompt: input.promptUsed,
      narrative: input.sceneCategory === 'broll',
    })

    const makeRejected = (
      summary: string,
      reasons: string[],
      artistDecharacterized = false,
      checkedCriteria: SceneFrameVisualQcCriterionResult[] = [],
      score = 0,
      correctedPrompt: string | null = null,
      opts?: { evaluatorFailure?: boolean; qcState?: SceneFrameVisualQcReport['qcState'] },
    ): SceneFrameVisualQcResult => ({
      report: {
        inspectedAt,
        sceneId: input.sceneId,
        sceneNumber: input.sceneNumber,
        sceneCategory: input.sceneCategory,
        inspectedVersion: input.version,
        inspectedSha256: input.generatedSha256,
        decision: 'rejected',
        qcState: opts?.qcState ?? (opts?.evaluatorFailure ? 'evaluator_technical_error' : 'rejected'),
        ...(opts?.evaluatorFailure ? { evaluatorFailure: true } : {}),
        overallScore: score,
        artistDecharacterized,
        blocksLtx25: true,
        summary,
        rejectionReasons: reasons,
        checkedCriteria,
        recommendedPromptPatch: correctedPrompt,
        inspectedBy: resolveSceneInspectedBy(sceneQcDirector.provider),
        comparedReferences,
      },
      correctedPrompt,
    })

    if (!fs.existsSync(resolvedGenerated)) {
      return makeRejected(
        `Frame da cena ${input.sceneId} não encontrado em disco para inspeção visual.`,
        ['Arquivo do frame ausente em disco — impossível liberar para o LTX-2.5 sem análise visual real.'],
      )
    }

    if (sceneQcDirector.provider === 'antigravity') {
      const status = await this.agy.initialize()
      if (!status.authenticated || !status.connected) {
        return makeRejected(
          `${formatAiStudioDirectorProviderLabel(sceneQcDirector.provider)} não autenticado para inspeção visual multimodal do frame.`,
          [
            `Não foi possível executar análise visual multimodal porque ${formatAiStudioDirectorProviderLabel(sceneQcDirector.provider)} não está conectado. Frame preservado para reavaliação sem regenerar.`,
          ],
          false,
          [],
          0,
          null,
          { evaluatorFailure: true, qcState: 'evaluator_technical_error' },
        )
      }
    }

    const layout = ensureAiStudioProjectLayout(input.projectRootDir)
    const stagingDir = resolveSafeProjectPath(
      layout.rootDir,
      path.join(
        '06_Imagens',
        '_qc_staging',
        `${sanitizeSlug(input.sceneId)}_v${input.version}_${crypto.randomUUID().slice(0, 6)}`,
      ),
    )
    fs.mkdirSync(stagingDir, { recursive: true })

    try {
      const visionCacheDir = resolveSafeProjectPath(layout.rootDir, path.join('04_Referencias', '_vision_cache'))
      const stagedGenerated = await stageLightVisionCopy(
        resolvedGenerated,
        path.join(stagingDir, `00_FRAME_CENA_${sanitizeSlug(input.sceneId)}`),
        visionCacheDir,
      )

      const stagedDescriptions: string[] = [
        `- FRAME DA CENA A AVALIAR: "${stagedGenerated}" (sceneId="${input.sceneId}", cena #${input.sceneNumber}, categoria="${input.sceneCategory}", versão v${input.version})`,
      ]

      // Prioriza as 5 referências mais decisivas para inspeção visual rápida (identidade cantor, look, banda, cenário/palco)
      // usando derivados JPEG cacheados — reduzindo payload de ~15 MB PNG para ~0,8 MB JPEG sem perder rigor visual.
      const seenPaths = new Set<string>([resolvedGenerated.toLowerCase()])
      const prioritizedSceneIngredients = [...input.referenceIngredients]
        .sort((a, b) => {
          const rank = (type: string) => stagePlacementMode !== 'none' && type === 'stage_wide_master'
            ? 0 : qcReferencePriorityRank(type)
          return rank(a.ingredientType) - rank(b.ingredientType)
        })
      const sceneStageTasks: Array<{ ing: (typeof prioritizedSceneIngredients)[number]; resolved: string; idx: number }> = []
      let refIdx = 1
      for (const ing of prioritizedSceneIngredients) {
        if (sceneStageTasks.length >= MAX_QC_COMPARISON_REFS) break
        if (!ing.localPath || !fs.existsSync(ing.localPath)) continue
        const resolvedRef = path.resolve(ing.localPath)
        if (seenPaths.has(resolvedRef.toLowerCase())) continue
        seenPaths.add(resolvedRef.toLowerCase())
        sceneStageTasks.push({ ing, resolved: resolvedRef, idx: refIdx })
        refIdx += 1
      }
      const stagedSceneRefPaths = await Promise.all(
        sceneStageTasks.map((t) =>
          stageLightVisionCopy(
            t.resolved,
            path.join(
              stagingDir,
              `${String(t.idx).padStart(2, '0')}_REF_${sanitizeSlug(t.ing.alias)}_${sanitizeSlug(t.ing.refId)}`,
            ),
            visionCacheDir,
          ),
        ),
      )
      for (let i = 0; i < sceneStageTasks.length; i += 1) {
        const ing = sceneStageTasks[i]!.ing
        stagedDescriptions.push(
          `- REFERÊNCIA OFICIAL/APROVADA ${ing.alias} (${ing.refId} · ${ing.ingredientType} · ${ing.origin}): "${stagedSceneRefPaths[i]}" — ${ing.label}`,
        )
      }

      const p06TattoosText =
        (input.visualBible?.p06Dossier?.singerIdentity?.permanentIdentity?.visibleTattoosAndLaterality ?? [])
          .map((t) => `${t.description} (${t.anatomicalLocation}, lado anatômico=${t.anatomicalSide}, NUNCA espelhar)`)
          .join('; ')
      const tattoosDesc =
        p06TattoosText ||
        (input.artistProfile?.tattoos ?? [])
          .map((t) => `${t.description} (${t.anatomicalLocation}, lado=${t.anatomicalSide}, NUNCA espelhar)`)
          .join('; ') ||
        input.artistProfile?.distinctiveMarks ||
        'Preservar marcas anatômicas da CharacterSheet sem espelhamento'

      const bibleSummary = input.visualBible
        ? [
            `Conceito Visual: ${clampText(input.visualBible.visualConceptSummary || '', 360)}`,
            `Cenário & Planta: ${clampText(input.visualBible.geographyAndFloorPlan || '', 480)}`,
            `Iluminação: ${clampText(input.visualBible.lightingDirection || '', 300)}`,
            `Figurinos da Bíblia: ${clampText(
              Object.entries(input.visualBible.wardrobeByRole || {})
                .map(([r, l]) => `${r}: ${l}`)
                .join(' | '),
              650,
            )}`,
            `Microfone: ${clampText(input.visualBible.microphoneSpec || '', 240)}`,
            `Posicionamento espacial: ${clampText(input.visualBible.stagePositionsRule || '', 380)}`,
            `Instrumentos & Banda: ${clampText(input.visualBible.instrumentsAndLineupNote || '', 300)}`,
          ].join('\n')
        : '(Bíblia Visual indisponível — validar contra prompt e referências anexadas)'

      const sceneInvolvesSinger =
        input.sceneCategory === 'singer_solo' ||
        input.sceneCategory === 'singer_with_band' ||
        input.referenceIngredients.some((r) => String(r.ingredientType).startsWith('singer_'))
      const participantTokensNorm = (input.participants ?? []).map((p) => String(p ?? '').trim().toLowerCase())
      const namedBandMembersInScene = (input.artistProfile?.bandMembers ?? []).filter((m) =>
        participantTokensNorm.some(
          (tok) => tok.includes(m.name.toLowerCase()) || m.name.toLowerCase().includes(tok),
        ),
      )
      // BUG-P08-07: Em planos vocais `singer_with_band` onde apenas o cantor está em `participants`
      // (close-ups/MCUs 50–85mm com banda fora do quadro ou em bokeh suave), NÃO exigir likeness >= 85
      // facial de todos os 5 músicos de fundo. Aplicar `musicianIdentityGate` rigoroso em `musician_solo`,
      // `band_full`, quando um músico específico está em `participants`, ou quando há ingrediente `musician_*`.
      const sceneInvolvesMusician =
        (input.sceneCategory === 'band_full' ||
          input.sceneCategory === 'musician_solo' ||
          namedBandMembersInScene.length > 0 ||
          input.referenceIngredients.some((r) => String(r.ingredientType).startsWith('musician_'))) &&
        (input.artistProfile?.bandMembers?.length ?? 0) > 0
      const sceneMusicianMembers = sceneInvolvesMusician
        ? (namedBandMembersInScene.length > 0
            ? namedBandMembersInScene
            : (input.artistProfile?.bandMembers ?? [])
          ).map((m) => ({
            name: m.name,
            musicalRole: m.musicalRole,
            officialInstrument: m.officialInstrument || m.instrument,
            physicalCharacteristics: m.physicalCharacteristics,
          }))
        : []
      const artistHasBand =
        (input.artistProfile?.bandMembers?.length ?? 0) > 0 ||
        input.referenceIngredients.some(
          (r) => String(r.ingredientType).startsWith('musician_') || String(r.ingredientType).startsWith('band_'),
        )
      const venueContextBlob = [
        input.visualBible?.visualConceptSummary,
        input.visualBible?.geographyAndFloorPlan,
        input.visualBible?.lightingDirection,
        input.promptUsed,
      ]
        .filter(Boolean)
        .join(' ')
      const isIndoorTheaterVenue = isIndoorTheaterVenueContext(venueContextBlob)
      const isLiveShowScene =
        !isIndoorTheaterVenue &&
        isLiveShowConcertContext({
          text: venueContextBlob,
        })
      const sceneSingerTraits = sceneInvolvesSinger ? await this.singerTraits(input.artistProfile, input.runId) : null
      const prompt = [
        'Você é o Agente de Controle de Qualidade Visual Multimodal para Frames de Cena do Atlas AI Studio.',
        'INSPECIONE VISUALMENTE o frame gerado e TODAS as referências visuais anexadas abrindo cada arquivo de imagem no diretório permitido.',
        'NUNCA aprove uma imagem apenas porque existe em disco. Qualquer descaracterização relevante do artista (rosto, cabelo, barba, etnia, idade ou tatuagem do pescoço no lado anatômico errado) EXIGE REPROVAÇÃO AUTOMÁTICA. Entretanto, detalhes finos de tatuagens de braços/antebraços NÃO são motivo de reprovação.',
        '',
        '=== ARQUIVOS PARA INSPEÇÃO VISUAL ===',
        ...stagedDescriptions,
        '',
        '=== CONTEXTO DA CENA ===',
        `Cena: ${input.sceneId} (#${input.sceneNumber}) | Categoria: ${input.sceneCategory}`,
        `Artista principal: ${input.artistProfile?.stageName || 'n/a'}`,
        `Participantes planejados: ${(input.participants ?? []).join(', ') || 'nenhum'}`,
        `Instrumentos planejados: ${(input.instruments ?? []).join(', ') || 'nenhum'}`,
        `Posição espacial planejada: ${input.spatialPosition || 'conforme Bíblia Visual'}`,
        `Enquadramento planejado: ${input.framing || 'conforme prompt'}`,
        `Ângulo de câmera planejado: ${input.cameraAngle || 'conforme prompt'}`,
        `Tatuagens e marcas imutáveis (NUNCA espelhar): ${clampText(tattoosDesc, 320)}`,
        `Critérios específicos da cena: ${(input.sceneQcCriteria ?? []).join(' | ') || 'Seguir Bíblia Visual'}`,
        `Prompt submetido ao Google Flow: ${clampText(input.promptUsed, 1200)}`,
        '',
        '=== BÍBLIA VISUAL DA PRODUÇÃO ===',
        bibleSummary,
        '',
        '=== 7 CRITÉRIOS OBRIGATÓRIOS DE QC DO FRAME ===',
        'Retorne os 7 critérios em `checkedCriteria` (marque `applicable: false, passed: true` SOMENTE se o critério realmente não se aplicar, ex.: microfone/rosto em B-roll de cenário vazio):',
        '1. `facial_identity_hair_beard`: Identidade facial exata, formato do rosto, olhos, cabelo e barba do cantor e/ou músicos oficiais comparados à CharacterSheet/BandSheet. Se parecer outra pessoa, reprove e marque `artistDecharacterized: true`!',
        '2. `tattoos_and_anatomy`: Anatomia natural sem distorções de mãos/dedos/rosto/boca E tatuagem permanente no PESCOÇO no lado anatômico exato (NUNCA espelhada no lado oposto). ATENÇÃO OBRIGATÓRIA: tatuagens de BRAÇOS/ANTEBRAÇOS (desenhos, palavras, nuvens, rosa dos ventos, leão, traços geométricos ou cruzes nos antebraços) NÃO são motivo de bloqueio/reprovação de frame — modelos generativos nunca reproduzem micro-traços de antebraço com 100% de precisão; marque `tattoos_and_anatomy` como `passed: true` se a anatomia e o pescoço estiverem corretos, mesmo com variações nas tatuagens dos braços/antebraços!',
        '3. `wardrobe_continuity`: Figurino principal (peças de roupa, cores e paleta) fiel ao look aprovado da produção (NUNCA a roupa antiga/regata preta da prancha permanente). Micro-acessórios (formato de pingente pequeno, detalhe minúsculo de pulseira ou cadarço) NÃO justificam reprovação quando o figurino principal está correto.',
        '4. `scenario_and_perspective`: Arquitetura, materiais, iluminação fisicamente plausível, atmosfera limpa/natural e perspectiva espacial coerentes com a câmera planejada.',
        '5. `microphone_and_instruments`: Microfone aprovado posicionado de forma natural para performance vocal (tanto abaixo do queixo/peito superior quanto próximo aos lábios — proximidade natural ou leve encosto/sobreposição na comissura/canto da boca ou ausência de folga larga NÃO é motivo de reprovação! Reprove SOMENTE se o microfone/pop-filter cobrir grosseiramente o centro dos lábios/boca impedindo ver a boca) e instrumentos oficiais fiéis no modelo/acabamento geral (não reprovar por texto microscópico no headstock).',
        '6. `positioning_and_framing`: Posicionamento espacial fiel ao plano geral e enquadramento adequado (em cena vocal LipSync: Medium Close-Up, Medium Shot ou Close-Up com rosto e boca 100% visíveis e nítidos; em cenas frontais com cantor centralizado adiante do baterista, oclusão parcial da caixa/baquetas pelo tronco do cantor é fisicamente natural e NÃO é defeito).',
        '7. `artifacts_and_unwanted_characters`: Ausência de artefatos, textos/legendas, marcas d\'água, pessoas extras não cadastradas E ausência de partículas artificiais suspensas, poeira decorativa excessiva, névoa/haze artificial, fumaça sem origem física, feixes volumétricos/god rays exagerados, brilhos mágicos ou aspecto artificial de IA. NÃO reprove fenômenos naturais fisicamente justificados e previstos no conceito da cena (chuva de tempestade, neve de inverno, fumaça de fogueira real, poeira de veículo em estrada de terra, névoa natural de montanha ou fumaça de palco prevista).',
        '',
        ...(sceneInvolvesSinger ? ['', buildSingerIdentityQcInstructions({ stageName: input.artistProfile?.stageName || 'o cantor', traits: sceneSingerTraits }), ''] : []),
        ...(sceneInvolvesMusician ? ['', buildMusicianIdentityQcInstructions({ members: sceneMusicianMembers }), ''] : []),
        ...(artistHasBand || isLiveShowScene
          ? [
              '',
              '=== TRAVA DURA DE PRESENÇA DE BANDA, PALCO ATIVO E SHOW AO VIVO (`stageAndConcertIntegrity`) ===',
              'Preencha obrigatoriamente `stageAndConcertIntegrity`:',
              artistHasBand
                ? '- `unmannedInstrumentsOrEmptyStageDetected`: marque `true` SOMENTE se o frame exibir palco vazio OU algum instrumento musical principal tocável VISÍVEL no quadro (bateria, piano de cauda, órgão Hammond, teclado, guitarra, violão ou baixo no suporte) parado/desocupado SEM o integrante oficial da banda tocando. Equipamentos passivos de palco (amplificador, pedalboard, caixa de retorno/monitor de chão, cabos) e elementos/músicos fora do recorte lateral de um plano fechado NÃO são palco vazio nem instrumento parado — marque `false`.'
                : '- `unmannedInstrumentsOrEmptyStageDetected`: `false` (artista solo sem banda cadastrada).',
              artistHasBand
                ? '- `missingBandInStageVocalBackground`: em cena vocal (`singer_solo` / `singer_with_band`), marque `true` SOMENTE se aparecerem instrumentos de palco visíveis ou o palco amplo atrás do cantor SEM os músicos posicionados tocando. Em planos médio-fechados / close-ups (ex.: 50–85 mm do peito para cima) onde o fundo é apenas arquitetura/painéis desfocados sem instrumentos parados visíveis, os músicos estão naturalmente fora do campo — marque `false`.'
                : '- `missingBandInStageVocalBackground`: `false`.',
              isLiveShowScene
                ? '- `emptyStadiumOrMissingLiveAudienceDetected`: marque `true` se o frame mostrar estádio vazio, arquibancadas de concreto vazias/desertas, gramado vazio sem público OU, em B-roll (`broll`) de show gospel ao vivo, ausência de plateia real adorando (mãos levantadas, público real) e de iluminação autêntica de show (holofotes/refletores de palco)!'
                : '- `emptyStadiumOrMissingLiveAudienceDetected`: `false` (não é estádio aberto / não aplicável a teatro fechado em plano vocal/instrumental).',
              isIndoorTheaterVenue
                ? '- `evidenceNotes`: descreva objetivamente em 1 frase o que foi visto no palco/fundo do teatro (arquitetura, músicos visíveis ou bokeh limpo de plano fechado).'
                : '- `evidenceNotes`: descreva objetivamente em 1 frase o que foi visto quanto a instrumentos/banda no palco e público/iluminação no ambiente.',
              '',
            ]
          : []),
        stagePlacementQcInstructions(stagePlacementMode),
        'REGRAS ESTRITAS DE DECISÃO:',
        '- Aprove (`decision: "approved"`) SOMENTE se `artistDecharacterized === false`, TODOS os critérios aplicáveis tiverem `passed: true` e `overallScore >= 75`.',
        '- Reprove (`decision: "rejected"`) imediatamente diante de QUALQUER descaracterização facial, cabelo/barba incorretos, tatuagem do PESCOÇO espelhada/no lado errado, figurino principal incorreto (ex.: regata preta antiga da BandSheet no lugar da camisa aprovada), boca gravemente tampada/invisível pelo microfone (leve proximidade ou encosto na comissura/canto dos lábios NÃO bloqueia!), instrumento errado, enquadramento impróprio para LipSync, pessoa extra OU excesso de partículas artificiais/poeira decorativa/névoa artificial/fumaça sem origem/raios volumétricos exagerados incompatíveis com a cena. NUNCA reprove por micro-variações em tatuagens de braços/antebraços ou formato de pingente/acessório pequeno.',
        '- Se reprovar: preencha `rejectionReasons` em Português detalhando exatamente o que falhou e forneça em `correctedPrompt` um prompt corrigido em Inglês mantendo os aliases `[tag]` das referências anexadas e atmosfera limpa e natural.',
        '- CONCISÃO DE SAÍDA (OBRIGATÓRIA): seja objetivo — `summary` em 1-2 frases curtas, cada `checkedCriteria[].notes` em no máximo 1 frase (~15-20 palavras), e `correctedPrompt: null` sempre que `decision === "approved"`.',
        '- Retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ].join('\n')

      const startedMs = Date.now()
      let sceneQcSchema = sceneInvolvesSinger
        ? withSingerIdentitySchema(SCENE_FRAME_QC_JSON_SCHEMA)
        : SCENE_FRAME_QC_JSON_SCHEMA
      if (sceneInvolvesMusician) sceneQcSchema = withMusicianIdentitySchema(sceneQcSchema)
      if (artistHasBand || isLiveShowScene) sceneQcSchema = withStageAndConcertIntegritySchema(sceneQcSchema)
      if (stagePlacementMode !== 'none') {
        sceneQcSchema = withStagePlacementSchema(sceneQcSchema)
      }
      const stagedSceneImages = fs
        .readdirSync(stagingDir)
        .map((name) => path.join(stagingDir, name))
      const sceneQcRunResult = await this.runQcStepWithRetry(input.runId, {
        schemaFile:
          sceneInvolvesSinger && sceneInvolvesMusician
            ? 'ai-studio-scene-frame-visual-qc-singer-band-schema.json'
            : sceneInvolvesSinger
              ? 'ai-studio-scene-frame-visual-qc-singer-solo-schema.json'
              : sceneInvolvesMusician
                ? 'ai-studio-scene-frame-visual-qc-musician-schema.json'
                : 'ai-studio-scene-frame-visual-qc-schema.json',
        schema: sceneQcSchema,
        prompt,
        invalidMessage: 'Agente de QC Visual de Frame não retornou veredito JSON válido.',
        allowedProjectRoot: layout.rootDir,
        inspectSubdirs: [stagingDir],
        imagePaths: stagedSceneImages,
        timeoutMs: sceneInvolvesSinger ? 200_000 : 120_000,
        printTimeout: sceneInvolvesSinger ? '3m' : '2m',
        effort: 'low',
      })
      const raw = sceneQcRunResult.data
      sharedFlowStageTimings.patchLatest(input.runId, 'frame', input.sceneId, {
        qcMs: Date.now() - startedMs,
      })

      const rawCriteria = Array.isArray(raw.checkedCriteria)
        ? (raw.checkedCriteria as Array<Record<string, unknown>>)
        : []
      const checkedCriteria: SceneFrameVisualQcCriterionResult[] = rawCriteria
        .map((c) => {
          const cat = String(c.category ?? '') as SceneFrameVisualQcCheckCategory
          if (!SCENE_FRAME_QC_CATEGORIES.includes(cat)) return null
          return {
            category: cat,
            applicable: Boolean(c.applicable),
            passed: Boolean(c.passed),
            notes: String(c.notes ?? '').trim() || 'Verificado visualmente.',
          }
        })
        .filter((x): x is SceneFrameVisualQcCriterionResult => Boolean(x))

      const sceneIdentityGate = sceneInvolvesSinger
        ? evaluateSingerIdentityGate(raw.singerIdentity, undefined, { traits: sceneSingerTraits })
        : null
      const sceneMusicianGate =
        sceneInvolvesMusician && raw.musicianIdentity !== undefined
          ? evaluateMusicianIdentityGate(raw.musicianIdentity)
          : null
      if (sceneIdentityGate && !sceneIdentityGate.passed) {
        const facial = checkedCriteria.find((c) => c.category === 'facial_identity_hair_beard')
        const note = sceneIdentityGate.reasons.join(' ')
        if (facial) {
          facial.applicable = true
          facial.passed = false
          facial.notes = note
        } else {
          checkedCriteria.push({ category: 'facial_identity_hair_beard', applicable: true, passed: false, notes: note })
        }
      }
      if (sceneMusicianGate && !sceneMusicianGate.passed) {
        const facial = checkedCriteria.find((c) => c.category === 'facial_identity_hair_beard')
        const note = sceneMusicianGate.reasons.join(' ')
        if (facial) {
          facial.applicable = true
          facial.passed = false
          facial.notes = facial.notes ? `${facial.notes} ${note}` : note
        } else {
          checkedCriteria.push({ category: 'facial_identity_hair_beard', applicable: true, passed: false, notes: note })
        }
      }
      const stageIntegrityGate = evaluateBandAndLiveShowFrameGate({
        rawStageIntegrity: raw.stageAndConcertIntegrity,
        rawSummary: String(raw.summary ?? ''),
        checkedCriteria,
        promptUsed: input.promptUsed,
        sceneCategory: input.sceneCategory,
        artistHasBand,
        isLiveShowScene,
        isIndoorTheaterVenue,
        referenceIngredients: input.referenceIngredients,
      })
      if (!stageIntegrityGate.passed) {
        const note = stageIntegrityGate.reasons.join(' ')
        if (
          stageIntegrityGate.unmannedInstrumentsOrEmptyStageDetected ||
          stageIntegrityGate.missingBandInStageVocalBackground
        ) {
          const instCrit = checkedCriteria.find((c) => c.category === 'microphone_and_instruments')
          if (instCrit) {
            instCrit.applicable = true
            instCrit.passed = false
            instCrit.notes = instCrit.notes ? `${instCrit.notes} ${note}` : note
          } else {
            checkedCriteria.push({
              category: 'microphone_and_instruments',
              applicable: true,
              passed: false,
              notes: note,
            })
          }
        }
        if (stageIntegrityGate.emptyStadiumOrMissingLiveAudienceDetected) {
          const scenCrit = checkedCriteria.find((c) => c.category === 'scenario_and_perspective')
          if (scenCrit) {
            scenCrit.applicable = true
            scenCrit.passed = false
            scenCrit.notes = scenCrit.notes ? `${scenCrit.notes} ${note}` : note
          } else {
            checkedCriteria.push({
              category: 'scenario_and_perspective',
              applicable: true,
              passed: false,
              notes: note,
            })
          }
        }
      }
      const placementGate = evaluateStagePlacement(stagePlacementMode, raw.stagePlacement)
      if (placementGate.outcome === 'reject') {
        const position = checkedCriteria.find((c) => c.category === 'positioning_and_framing')
        if (position) {
          position.applicable = true
          position.passed = false
          position.notes = placementGate.note
        } else {
          checkedCriteria.push({ category: 'positioning_and_framing', applicable: true, passed: false, notes: placementGate.note })
        }
      }
      const failedApplicable = checkedCriteria.filter((c) => c.applicable && !c.passed)
      const facialFailed = failedApplicable.some((c) => c.category === 'facial_identity_hair_beard')
      const artistDecharacterized = Boolean(raw.artistDecharacterized) || facialFailed
      const scoreRaw =
        typeof raw.overallScore === 'number' && Number.isFinite(raw.overallScore)
          ? Math.max(0, Math.min(100, Math.round(raw.overallScore)))
          : failedApplicable.length === 0 && !artistDecharacterized
            ? 85
            : 35

      const placementInconclusive = placementGate.outcome === 'inconclusive' &&
        failedApplicable.every((c) => c.category === 'positioning_and_framing') && !artistDecharacterized
      const strictDecision: 'approved' | 'rejected' =
        placementGate.outcome === 'pass' &&
        raw.decision === 'approved' &&
        !artistDecharacterized &&
        failedApplicable.length === 0 &&
        scoreRaw >= 75
          ? 'approved'
          : 'rejected'

      const rejectionReasons = [
        ...(placementGate.outcome !== 'pass' ? [placementGate.note] : []),
        ...(sceneIdentityGate && !sceneIdentityGate.passed ? sceneIdentityGate.reasons : []),
        ...(sceneMusicianGate && !sceneMusicianGate.passed ? sceneMusicianGate.reasons : []),
        ...(!stageIntegrityGate.passed ? stageIntegrityGate.reasons : []),
        ...(Array.isArray(raw.rejectionReasons)
          ? raw.rejectionReasons.map((s) => String(s ?? '').trim()).filter(Boolean)
          : []),
      ]
      if (strictDecision === 'rejected' && rejectionReasons.length === 0) {
        if (artistDecharacterized) {
          rejectionReasons.push('Descaracterização do artista detectada (rosto, cabelo ou barba incompatíveis com a CharacterSheet oficial).')
        }
        for (const f of failedApplicable) {
          rejectionReasons.push(`${f.category}: ${f.notes}`)
        }
        if (rejectionReasons.length === 0) {
          rejectionReasons.push(
            String(raw.summary ?? '').trim() || `Pontuação visual insuficiente (${scoreRaw}/100).`,
          )
        }
      }

      const correctedPromptRaw = typeof raw.correctedPrompt === 'string' ? raw.correctedPrompt.trim() : ''
      const correctedPromptCandidate =
        correctedPromptRaw.length >= 40
          ? correctedPromptRaw
          : !stageIntegrityGate.passed && stageIntegrityGate.recommendedPromptFix
            ? stageIntegrityGate.recommendedPromptFix
            : ''
      const correctedPrompt =
        !placementInconclusive && strictDecision === 'rejected' &&
        (correctedPromptCandidate.length >= 40 || placementGate.outcome === 'reject')
          ? applyGlobalImageRealismPolicy({
              prompt: applyStagePlacementPolicy(correctedPromptCandidate || input.promptUsed, stagePlacementMode),
              artisticContext: bibleSummary,
            }).prompt
          : null

      const report: SceneFrameVisualQcReport = {
        inspectedAt,
        sceneId: input.sceneId,
        sceneNumber: input.sceneNumber,
        sceneCategory: input.sceneCategory,
        inspectedVersion: input.version,
        inspectedSha256: input.generatedSha256,
        decision: strictDecision,
        qcState: placementInconclusive ? 'inconclusive' : strictDecision === 'approved' ? 'approved' : 'rejected',
        evaluatorFailure: false,
        ...(placementInconclusive ? { inconclusiveReason: placementGate.note } : {}),
        overallScore: scoreRaw,
        artistDecharacterized,
        blocksLtx25: strictDecision === 'rejected',
        summary:
          placementGate.outcome !== 'pass' ? placementGate.note :
          String(raw.summary ?? '').trim() ||
          (strictDecision === 'approved'
            ? `Frame ${input.sceneId} aprovado na inspeção visual multimodal (${scoreRaw}/100).`
            : `Frame ${input.sceneId} REJEITADO na inspeção visual multimodal (${scoreRaw}/100) — bloqueado para LTX-2.5.`),
        rejectionReasons,
        checkedCriteria,
        recommendedPromptPatch: correctedPrompt,
        inspectedBy: resolveSceneInspectedBy(sceneQcRunResult.provider),
        comparedReferences,
        singerIdentityGate: sceneIdentityGate,
        stageAndConcertIntegrityGate: artistHasBand || isLiveShowScene ? stageIntegrityGate : null,
        stagePlacementGate: stagePlacementMode !== 'none' ? placementGate : null,
      }

      sharedFlowStageTimings.patchLatest(input.runId, 'frame', input.sceneId, {
        qcMs: Date.now() - startedMs,
        outcome: strictDecision,
        timestamps: { qcFinishedAt: inspectedAt },
      })

      logger.info('ai_studio.scene_frame_qc.evaluated', {
        runId: input.runId,
        sceneId: input.sceneId,
        sceneNumber: input.sceneNumber,
        decision: report.decision,
        artistDecharacterized: report.artistDecharacterized,
        overallScore: report.overallScore,
        failedCount: failedApplicable.length,
        durationMs: Date.now() - startedMs,
      })

      return { report, correctedPrompt }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error('ai_studio.scene_frame_qc.failed', {
        runId: input.runId,
        sceneId: input.sceneId,
        error: msg,
      })
      return makeRejected(
        'Falha técnica durante a inspeção visual multimodal do frame (preservado para reavaliação sem regenerar).',
        [`Inspeção visual do frame não pôde ser concluída: ${msg}`],
        false,
        [],
        0,
        null,
        { evaluatorFailure: true, qcState: 'evaluator_technical_error' },
      )
    } finally {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true })
      } catch {
        /* ignore cleanup error */
      }
    }
  }
}

export const defaultReferenceVisualQcService = new AntigravityReferenceVisualQcService()
