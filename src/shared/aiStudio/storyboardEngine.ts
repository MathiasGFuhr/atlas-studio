import {
  matchFlowModelOption,
  type FlowAccountCapabilitiesSnapshot,
} from './flowAccountCapabilities'
import {
  buildSceneDistributionReportFromCounts,
  type SceneDistributionReport,
} from './sceneDistribution'
export type { SceneDistributionReport } from './sceneDistribution'
import {
  auditCinematographyAndContinuity,
  type StageSpatialMap,
} from './cinematographyAndSpatialContinuity'
import {
  auditLtx25CinematicPrompt,
  auditLtx25InstrumentalPrompt,
  hasDistantOrBackLipSyncFraming,
  hasIdentityDriftCameraRisk,
  hasLipSyncAppropriateFraming,
  validateScenePromptsBatch,
} from './promptValidators'
import type { AiStudioIntervalClass, AiStudioProductionFormat } from './types'

export type StoryboardSceneCategory =
  | 'VOCAL_PERFORMANCE'
  | 'INSTRUMENTAL_PERFORMANCE'
  | 'NARRATIVE_BROLL'

export type StoryboardVideoEngine = 'comfy_ltx25' | 'flow_veo3'

export type StoryboardEmotionalIntensity =
  | 'intimate'
  | 'building'
  | 'peak'
  | 'reflective'
  | 'resolution'

export interface StoryboardSceneSpec {
  sceneId: string
  sceneNumber: number
  category: StoryboardSceneCategory
  videoEngine: StoryboardVideoEngine
  sceneKind: 'vocal_lipsync' | 'broll'
  intervalClass: AiStudioIntervalClass
  requiresLipSync: boolean
  editStartSec: number
  editEndSec: number
  editDurationSec: number
  genStartSec: number
  genEndSec: number
  generationDurationSec: number
  syncOffsetSec: number
  audioWindowLabel: string
  musicalSection: string
  emotionalIntensity: StoryboardEmotionalIntensity
  lyricExcerpt: string
  participants: string[]
  instruments: string[]
  referenceIds: string[]
  referenceLabels: string[]
  spatialPosition: string
  framing: string
  cameraAngle: string
  focalLength: string
  cameraMotion: string
  bodyMotion: string
  emotionalExpression: string
  lighting: string
  flowPrompt: string
  ltxPrompt: string
  veoPrompt: string
  qcCriteria: string[]
  editorialJustification: string
  editorialTransitionNote?: string
  /** Identificador canônico da unidade no Mapa de Cobertura P05 (ex.: PERF-01, PERF-04). */
  coveragePerfId?: string | null
  coverageDeliveryMode?: string | null
  workflowPreset?: string | null
  workflowInjectedDurationSec?: number | null
  workflowComputedFrames?: number | null
  needsHumanReview?: boolean
  reviewReason?: string | null
  /** Só na cena final própria do clipe: frase final escrita para esta música (créditos vão por cima). */
  closing?: { finalMessage: string; finalSubMessage: string; source: 'ai' | 'fallback' } | null
}

export interface StoryboardValidationIssue {
  sceneNumber: number | null
  sceneId?: string
  severity: 'error' | 'warning'
  code: string
  message: string
}

export interface StoryboardValidationReport {
  valid: boolean
  coverageOk: boolean
  continuityOk: boolean
  promptsOk: boolean
  masterDurationSec: number
  plannedEditorialDurationSec: number
  coverageGapSec: number
  overlapSec: number
  errorCount: number
  warningCount: number
  issues: StoryboardValidationIssue[]
}

export interface StoryboardProductionEstimates {
  totalScenes: number
  vocalPerformanceCount: number
  instrumentalPerformanceCount: number
  narrativeBrollCount: number
  totalEditorialDurationSec: number
  totalGenerationDurationSec: number
  framesToGenerateCount: number
  ltxVideosToGenerateCount: number
  veoVideosToGenerateCount: number
  estimatedGpuMinutes: number
  imageModelId: string
  imageUnitCredits: number | null
  imagePricingStatus: 'confirmed_free' | 'confirmed_paid' | 'unknown'
  estimatedFramesCredits: number | null
  videoModelId: string
  videoUnitCredits: number | null
  videoPricingStatus: 'confirmed_free' | 'confirmed_paid' | 'unknown'
  estimatedVeoCredits: number | null
  totalEstimatedFlowCredits: number | null
  allFlowConfirmedFree: boolean
  hasUnknownFlowCost: boolean
  flowCostSummaryLabel: string
  /** Relatório transparente da distribuição planejada × efetiva (ComfyUI vs B-roll por quantidade de cenas). */
  distributionReport?: SceneDistributionReport | null
}

export type StoryboardPlanningStage =
  | 'idle'
  | 'waiting_references'
  | 'organizing_references'
  | 'storyboard_musical_analysis'
  | 'dividing_scenes'
  | 'storyboard_editorial_architecture'
  | 'building_coverage'
  | 'storyboard_prompts'
  | 'storyboard_validation'
  | 'finalizing_storyboard'
  | 'completed'
  | 'failed'

export interface StoryboardPlanningProgress {
  active: boolean
  stage: StoryboardPlanningStage
  stageLabel: string
  progressPercent: number
  /** True apenas quando `realPercent` reflete um avanço numérico real e mensurável. */
  hasReliablePercent?: boolean
  /** Porcentagem real (0–100) quando há progresso mensurável; null para barra indeterminada. */
  realPercent?: number | null
  /** Contadores reais e observáveis durante o planejamento. */
  approvedReferencesCount?: number
  totalReferencesCount?: number
  plannedScenesCount?: number
  totalScenesCount?: number
  generatedPromptsCount?: number
  totalPromptsCount?: number
  activeSpecialists: string[]
  startedAt: string | null
  completedAt: string | null
  errorMessage: string | null
  trigger?: 'auto_after_references' | 'manual_ui' | 'replan_ui'
}

export const STORYBOARD_CATEGORY_META: Record<
  StoryboardSceneCategory,
  {
    label: string
    shortLabel: string
    filterLabel: string
    engineLabel: string
    videoEngine: StoryboardVideoEngine
  }
> = {
  VOCAL_PERFORMANCE: {
    label: 'Performance Vocal (Cantor)',
    shortLabel: 'VOCAL_PERFORMANCE',
    filterLabel: 'Cantor',
    engineLabel: 'ComfyUI LTX-2.3 (LipSync)',
    videoEngine: 'comfy_ltx25',
  },
  INSTRUMENTAL_PERFORMANCE: {
    label: 'Performance Instrumental (Banda)',
    shortLabel: 'INSTRUMENTAL_PERFORMANCE',
    filterLabel: 'Banda',
    engineLabel: 'ComfyUI LTX-2.3 (Instrumental)',
    videoEngine: 'comfy_ltx25',
  },
  NARRATIVE_BROLL: {
    label: 'B-roll Narrativo / Cinematográfico',
    shortLabel: 'NARRATIVE_BROLL',
    filterLabel: 'B-roll',
    engineLabel: 'Google Flow Veo 3',
    videoEngine: 'flow_veo3',
  },
}

/**
 * Resolve a categoria oficial da Etapa 5 a partir de qualquer cena persistida (nova ou legada).
 */
export function resolveStoryboardSceneCategory(scene: {
  sceneKind: 'vocal_lipsync' | 'broll'
  requiresLipSync: boolean
  attributes?: Record<string, unknown>
}): StoryboardSceneCategory {
  const rawCat = String(scene.attributes?.category ?? '').trim().toUpperCase()
  if (
    rawCat === 'VOCAL_PERFORMANCE' ||
    rawCat === 'INSTRUMENTAL_PERFORMANCE' ||
    rawCat === 'NARRATIVE_BROLL'
  ) {
    return rawCat
  }
  const perfMode = String(scene.attributes?.performanceMode ?? '').trim().toLowerCase()
  if (perfMode === 'instrumental_performance') return 'INSTRUMENTAL_PERFORMANCE'
  if (scene.sceneKind === 'broll' || perfMode === 'broll') return 'NARRATIVE_BROLL'
  return scene.requiresLipSync ? 'VOCAL_PERFORMANCE' : 'INSTRUMENTAL_PERFORMANCE'
}

export function engineForStoryboardCategory(category: StoryboardSceneCategory): StoryboardVideoEngine {
  return category === 'NARRATIVE_BROLL' ? 'flow_veo3' : 'comfy_ltx25'
}

export interface BrollPerformanceDetectionInput {
  musicalSection?: string
  lyricExcerpt?: string
  participants?: string[]
  instruments?: string[]
  referenceIds?: string[]
  framing?: string
  bodyMotion?: string
  flowPrompt?: string
  veoPrompt?: string
}

export interface BrollPerformanceDetectionContext {
  singerName?: string | null
  bandMemberNames?: string[]
  referenceKindsById?: ReadonlyMap<string, string> | Record<string, string>
}

export interface BrollPerformanceDetectionResult {
  misclassifiedAs: 'none' | 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE'
  reasons: string[]
}

export interface EmptyStageOrLiveShowAuditInput {
  category: StoryboardSceneCategory
  flowPrompt?: string
  veoPrompt?: string
  ltxPrompt?: string
  framing?: string
  bodyMotion?: string
  referenceIds?: string[]
  hasBandMembers: boolean
  isLiveShow: boolean
}

export interface EmptyStageOrLiveShowAuditResult {
  violated: boolean
  code:
    | 'EMPTY_STAGE_OR_UNMANNED_INSTRUMENTS'
    | 'VOCAL_STAGE_MISSING_BAND'
    | 'LIVE_SHOW_EMPTY_STADIUM_OR_MISSING_CROWD'
    | null
  message: string
}

/**
 * Detecta se a produção é um show ao vivo / concerto / estádio gospel (`live_show` ou contexto equivalente).
 */
export function isLiveShowConcertContext(input: {
  format?: string | null
  text?: string | null
}): boolean {
  const fmt = String(input.format ?? '').trim().toLowerCase()
  if (fmt === 'live_show') return true
  const norm = normalizeForBrollAudit(String(input.text ?? ''))
  return /\b(live[_\s-]?show|show\s+ao\s+vivo|show\s+gospel|estadio|stadium|arena\s+(?:gospel|de\s+show|lotada|ao\s+vivo|de\s+adoracao)|concerto\s+ao\s+vivo|live\s+(?:worship|gospel)\s+concert|dvd\s+ao\s+vivo|arquibancadas?)\b/.test(
    norm,
  )
}

function stripNegatedStageClauses(raw: string): string {
  return raw.replace(
    /\b(?:without|no|never|avoid(?:ing)?|do\s+not\s+(?:show|frame|include|depict)|sem|proibido|nunca\s+mostrar)\s+[^.;!\n]{0,140}/gi,
    ' ',
  )
}

/**
 * Detecta violações determinísticas de:
 * 1. Palco vazio ou instrumentos musicais parados sem músicos tocando em cenas do vídeo;
 * 2. Cena vocal com instrumentos/palco no fundo sem a banda tocando (quando o artista tem banda);
 * 3. B-roll de `live_show` / show gospel em estádio mostrando estádio/arquibancadas vazias ou sem plateia/iluminação de show.
 */
export function detectEmptyStageOrLiveShowBrollViolation(
  input: EmptyStageOrLiveShowAuditInput,
): EmptyStageOrLiveShowAuditResult {
  const rawCombined = `${input.framing ?? ''} ${input.bodyMotion ?? ''} ${input.flowPrompt ?? ''} ${input.veoPrompt ?? ''} ${input.ltxPrompt ?? ''}`
  const normRaw = normalizeForBrollAudit(rawCombined)
  const positiveText = normalizeForBrollAudit(stripNegatedStageClauses(rawCombined))
  const refIds = (input.referenceIds ?? []).map((r) => String(r ?? '').trim())

  // 1. Expressões explícitas de palco vazio ou instrumentos sem músicos em QUALQUER cena final do vídeo
  const explicitEmptyStageMatch = normRaw.match(
    /\b(empty\s+(?:rooftop\s+|stadium\s+|concert\s+|wooden\s+|circular\s+|courtyard\s+|stone\s+)?stage|unoccupied\s+(?:stage|microphone|drum|drums|piano|organ|instruments?)|instruments?\s+on\s+(?:an?\s+)?empty\s+(?:[a-z]+\s+)?stage|unmanned\s+(?:instruments?|drum\s*kit|drums?|piano|organ|guitars?|stage)|stage\s+without\s+(?:musicians?|band|performers?)|palco\s+vazio|instrumentos?\s+(?:vazios?|parados?\s+no\s+palco|sem\s+(?:a\s+)?banda|sem\s+musicos?)|bateria\s+vazia|piano\s+vazio|vacant\s+stage)\b/,
  )
  if (explicitEmptyStageMatch) {
    return {
      violated: true,
      code: 'EMPTY_STAGE_OR_UNMANNED_INSTRUMENTS',
      message: `Proibido palco vazio ou instrumentos sem músicos na cena ("${explicitEmptyStageMatch[0]}"). Cenas com instrumentos exigem a banda/integrante tocando.`,
    }
  }

  // 2. Em B-roll (onde cantor e banda não podem performar), é proibido enquadrar instrumentos de palco parados/sozinhos
  if (input.category === 'NARRATIVE_BROLL') {
    const brollUnmannedInstrumentMatch = positiveText.match(
      /\b(drum\s*kit|drum\s*set|snare\s+drum|cymbals?|grand\s+piano|upright\s+piano|hammond\s+organ|organ\s+console|guitar\s+amp(?:lifier)?s?|microphone\s+stand|mic\s+stand|pedestal\s+de\s+microfone|bateria\s+acustica|piano\s+de\s+cauda|orgao\s+hammond)\b/,
    )
    if (brollUnmannedInstrumentMatch && input.hasBandMembers) {
      return {
        violated: true,
        code: 'EMPTY_STAGE_OR_UNMANNED_INSTRUMENTS',
        message: `Cena B-roll não pode mostrar instrumentos do palco parados sem a banda tocando ("${brollUnmannedInstrumentMatch[0]}"). Use B-roll narrativo/ambiental externo ou plateia/iluminação real.`,
      }
    }

    if (input.isLiveShow) {
      const emptyStadiumMatch = normRaw.match(
        /\b(empty\s+(?:stadium|arena|bleachers|grandstands|seats|turf|auditorium)|unoccupied\s+(?:stadium|arena|bleachers|seats)|deserted\s+(?:stadium|arena|bleachers)|estadio\s+vazio|arquibancadas?\s+vazias?|plateia\s+vazia|assentos\s+vazios)\b/,
      )
      if (emptyStadiumMatch) {
        return {
          violated: true,
          code: 'LIVE_SHOW_EMPTY_STADIUM_OR_MISSING_CROWD',
          message: `Proibido estádio, arquibancada ou plateia vazia em show ao vivo ("${emptyStadiumMatch[0]}"). B-rolls de live_show devem retratar plateia real adorando e iluminação de show gospel.`,
        }
      }

      const hasLiveShowBrollSubject =
        /\b(audience|crowd|congregation|worshippers?|spectators?|hands\s+raised|raised\s+hands|plateia|publico|multidao|adorando|maos\s+levantadas|concert\s+spotlights?|stage\s+spotlights?|truss\s+lights?|lighting\s+rig|stadium\s+lights?|holofotes?|refletores?|luzes\s+de\s+palco)\b/.test(
          positiveText,
        )
      if ((input.flowPrompt ?? '').trim().length > 0 && !hasLiveShowBrollSubject) {
        return {
          violated: true,
          code: 'LIVE_SHOW_EMPTY_STADIUM_OR_MISSING_CROWD',
          message:
            'Em produção live_show / show gospel em estádio, todo B-roll deve retratar plateia real em adoração, luzes na arquibancada ou iluminação real de concerto ao vivo (nunca cenário vazio).',
        }
      }
    }
  }

  // 3. Em cena vocal com artista que possui banda, se houver instrumentos/palco no fundo, a banda deve estar presente tocando
  if (input.category === 'VOCAL_PERFORMANCE' && input.hasBandMembers) {
    const mentionsBackgroundInstruments =
      /\b(drum\s*kit|drum\s*set|drums|bateria|grand\s+piano|piano|hammond\s+organ|organ|orgao|amplifiers?|guitar\s+stands?|stage\s+riser)\b/.test(
        positiveText,
      )
    const explicitlyExcludesBand =
      /\b(no\s+musicians?|without\s+(?:the\s+)?band|no\s+band|sem\s+(?:a\s+)?banda|sem\s+musicos?|empty\s+stage\s+behind)\b/.test(
        normRaw,
      )
    const hasFlowPrompt = (input.flowPrompt ?? '').trim().length > 0
    const hasBandRefOrMention = hasFlowPrompt
      ? /\[(?:banda|banda_sheet_oficial|plano_geral_palco|palco_completo)\]/i.test(input.flowPrompt ?? '') ||
        /\b(band\s+members?|band\s+musicians?|band\s+playing|musicians?\s+playing|drummer|pianist|organist|guitarist|bassist|keyboardist|banda\s+tocando|musicos?\s+tocando)\b/.test(
          positiveText,
        )
      : refIds.some((id) => /banda|musico|plano-geral-palco|palco-completo/i.test(id))

    if (explicitlyExcludesBand || (mentionsBackgroundInstruments && !hasBandRefOrMention)) {
      return {
        violated: true,
        code: 'VOCAL_STAGE_MISSING_BAND',
        message:
          'Cena vocal com palco/instrumentos ao fundo exige a banda presente e tocando (com [banda] / [plano_geral_palco]), nunca instrumentos vazios atrás do cantor.',
      }
    }
  }

  return { violated: false, code: null, message: '' }
}

function normalizeForBrollAudit(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function lookupReferenceKind(
  id: string,
  map?: ReadonlyMap<string, string> | Record<string, string>,
): string {
  if (!map) return ''
  if (map instanceof Map) return String(map.get(id) ?? '')
  return String((map as Record<string, string>)[id] ?? '')
}

/**
 * Detecta se uma cena classificada como `NARRATIVE_BROLL` na verdade retrata o cantor cantando
 * (`VOCAL_PERFORMANCE`) ou músicos da banda tocando instrumentos (`INSTRUMENTAL_PERFORMANCE`).
 *
 * Regra inegociável do Atlas Studio:
 * - Cena de cantor cantando → SEMPRE ComfyUI LTX-2.3 (`VOCAL_PERFORMANCE`), nunca B-roll / Veo.
 * - Cena de banda/músicos tocando → SEMPRE ComfyUI LTX-2.3 (`INSTRUMENTAL_PERFORMANCE`), nunca B-roll / Veo.
 * - Cena B-roll (`NARRATIVE_BROLL`) → EXCLUSIVAMENTE visual narrativo/ambiental/arquitetônico/simbólico realista
 *   para vídeo Veo no Google Flow (sem cantor cantando e sem banda tocando).
 */
export function detectPerformanceContentInBroll(
  input: BrollPerformanceDetectionInput,
  ctx?: BrollPerformanceDetectionContext,
): BrollPerformanceDetectionResult {
  const reasons: string[] = []
  const participants = (input.participants ?? []).map((p) => String(p ?? '').trim()).filter(Boolean)
  const instruments = (input.instruments ?? []).map((i) => String(i ?? '').trim()).filter(Boolean)
  const referenceIds = (input.referenceIds ?? []).map((r) => String(r ?? '').trim()).filter(Boolean)

  const framingNorm = normalizeForBrollAudit(input.framing ?? '')
  const sectionNorm = normalizeForBrollAudit(input.musicalSection ?? '')
  const bodyNorm = normalizeForBrollAudit(input.bodyMotion ?? '')
  const flowNorm = normalizeForBrollAudit(input.flowPrompt ?? '')
  const veoNorm = normalizeForBrollAudit(input.veoPrompt ?? '')
  const combinedVisualText = `${framingNorm} ${sectionNorm} ${bodyNorm} ${flowNorm}`
  const combinedFullText = `${combinedVisualText} ${veoNorm}`

  const singerNorm = normalizeForBrollAudit(ctx?.singerName ?? '')
  const bandNamesNorm = (ctx?.bandMemberNames ?? [])
    .map((n) => normalizeForBrollAudit(n))
    .filter((n) => n.length >= 3)

  const hasSingerRef = referenceIds.some((id) => {
    const kind = lookupReferenceKind(id, ctx?.referenceKindsById)
    if (
      kind === 'permanent_singer_identity' ||
      kind === 'singer_wardrobe' ||
      kind === 'singer_character_sheet'
    ) {
      return true
    }
    return /^(?:perm-cantor|ref-0?1-cantor|ref-0?2-cantor)|cantor[-_]?character[-_]?sheet|singer[-_]?(?:look|sheet|wardrobe)/i.test(
      id,
    )
  })
  const hasBandRef = referenceIds.some((id) => {
    const kind = lookupReferenceKind(id, ctx?.referenceKindsById)
    if (
      kind === 'permanent_band_identity' ||
      kind === 'band_ensemble' ||
      kind === 'musician_wardrobe'
    ) {
      return true
    }
    return /^(?:perm-(?:musico|banda)|ref-banda|ref-0?3-banda)|band[-_]?(?:ensemble|sheet)|musician[-_]?/i.test(
      id,
    )
  })

  const singerInParticipants = participants.some((p) => {
    const pn = normalizeForBrollAudit(p)
    if (singerNorm.length >= 3 && (pn.includes(singerNorm) || singerNorm.includes(pn))) return true
    return /\b(cantor|vocalista|singer|frontman|lead\s+vocal)\b/.test(pn)
  })

  const bandMembersInParticipants = participants.filter((p) => {
    const pn = normalizeForBrollAudit(p)
    if (bandNamesNorm.some((bn) => pn.includes(bn) || bn.includes(pn))) return true
    return /\b(banda|baterista|guitarrista|baixista|violonista|tecladista|pianista|musico|drummer|guitarist|bassist|keyboardist|band\s+member)\b/.test(
      pn,
    )
  }).length

  const explicitlyNoPerformers =
    /\b(no\s+singing\s+and\s+no\s+active\s+band\s+performance|no\s+performers\s+in\s+frame|no\s+people\s+in\s+frame|no\s+people\s+in\s+prominence|completely\s+unoccupied|unoccupied\b.{0,24}\bmicrophone|sem\s+movimentacao\s+humana|sem\s+musicos|sem\s+cantor)\b/.test(
      combinedFullText,
    )

  // Strip negated lipsync/singing phrases before checking positive vocal performance cues
  const stripNegations = (text: string) =>
    text
      .replace(
        /\b(sem|no|without)\s+(?:presenca\s+de\s+|foco\s+de\s+|qualquer\s+|active\s+)?(lipsync|lip[\s-]?sync|foco\s+labial|singing|canto|cantor|performers?)\b/g,
        ' ',
      )
      .replace(/\bnot\s+singing\b/g, ' ')

  const editorialText = stripNegations(`${framingNorm} ${sectionNorm} ${bodyNorm}`)
  const strippedFlowText = stripNegations(flowNorm)

  const hasVocalFramingCue =
    /\b(rosto\s*,?\s*boca|boca\b.{0,30}\bvisive|microfone\s+abaixo\s+do\s+queixo|medium\s+shot\s+vocal|vocal\s+performance|lipsync|lip[\s-]?sync|cantando|singing\s+into|singing\s+warmly|outro\s+vocal)\b/.test(
      editorialText,
    ) ||
    /\b(singing\s+(?:into|warmly|passionately|emotionally|expressively|at\s+(?:the\s+)?mic)|cantando\s+no\s+microfone)\b/.test(
      strippedFlowText,
    )
  const hasCantorTagInFlow = /\[cantor(?:_character_sheet(?:_oficial)?)?\]/i.test(input.flowPrompt ?? '')
  const hasBandTagInFlow = /\[(?:banda|banda_sheet_oficial)\]/i.test(input.flowPrompt ?? '')
  const hasLyrics = Boolean((input.lyricExcerpt ?? '').trim())

  const strippedNegations = `${editorialText} ${strippedFlowText}`
  const hasInstrumentalCue =
    /\b(plano\s+fechado\s+instrumental|medium\s+close-?up\s+instrumental|conjunto\s+instrumental|instrument\s*&\s*hands|virada\s+instrumental\s+da\s+banda|ataques\s+finais\s+da\s+banda|baquetas\s+nos\s+pratos|maos,\s*cordas,\s*bracos\s+dos\s+instrumentos|(?:drummer|guitarist|bassist|pianist|musician|baterista|guitarrista|baixista|violonista)\b.{0,45}\b(?:playing|strumming|fingerpicking|drumming|on\s+drums|on\s+guitar|tocando|junto\s+a\s+bateria|junto\s+ao\s+corpo\s+e\s+braco))\b/.test(
      strippedNegations,
    )

  const hasNonMicPlayedInstruments = instruments.some(
    (inst) =>
      !/\b(microfone|microphone|condensador|condenser|pedestal|shockmount|shure|sm7b|mic)\b/i.test(
        normalizeForBrollAudit(inst),
      ),
  )
  const hasActiveInstrumentParticipants =
    participants.length > 0 && hasNonMicPlayedInstruments && !explicitlyNoPerformers

  const hasSingerPresence =
    singerInParticipants ||
    hasCantorTagInFlow ||
    (hasSingerRef && (hasVocalFramingCue || hasLyrics || participants.length > 0))
  const hasBandPresence =
    hasBandTagInFlow ||
    (hasBandRef && (bandMembersInParticipants > 0 || hasInstrumentalCue || participants.length > 0 || hasNonMicPlayedInstruments)) ||
    (!explicitlyNoPerformers &&
      (bandMembersInParticipants > 0 || hasInstrumentalCue || hasActiveInstrumentParticipants))

  if (hasSingerPresence || hasVocalFramingCue) {
    if (hasSingerRef) reasons.push('Contém referência visual de identidade/look do cantor.')
    if (singerInParticipants) reasons.push('Inclui o cantor na lista de participantes.')
    if (hasCantorTagInFlow) reasons.push('Prompt visual referencia o alias do cantor ([cantor]).')
    if (hasVocalFramingCue) reasons.push('Enquadramento/descrição indica performance vocal ou foco labial.')

    if (!hasBandPresence) {
      return { misclassifiedAs: 'VOCAL_PERFORMANCE', reasons }
    }
    if (hasVocalFramingCue && hasLyrics) {
      return { misclassifiedAs: 'VOCAL_PERFORMANCE', reasons }
    }
    // Cantor + banda completa em cena instrumental/palco geral sem canto labial -> performance da banda no ComfyUI
    reasons.push('Inclui banda completa em palco/instrumentos.')
    return { misclassifiedAs: 'INSTRUMENTAL_PERFORMANCE', reasons }
  }

  if (hasBandPresence) {
    if (hasBandRef) reasons.push('Contém referências visuais de músicos ou da banda.')
    if (hasBandTagInFlow) reasons.push('Prompt visual referencia o alias da banda ([banda]).')
    if (bandMembersInParticipants > 0) reasons.push('Inclui músicos da banda na lista de participantes.')
    if (hasInstrumentalCue) reasons.push('Enquadramento/descrição indica performance instrumental de músicos tocando.')
    if (hasActiveInstrumentParticipants && reasons.length === 0) {
      reasons.push('Inclui participantes com instrumentos musicais ativos.')
    }
    return { misclassifiedAs: 'INSTRUMENTAL_PERFORMANCE', reasons }
  }

  return { misclassifiedAs: 'none', reasons: [] }
}

export function formatAudioWindowLabel(
  genStartSec: number,
  genEndSec: number,
  syncOffsetSec: number,
): string {
  const dur = Math.max(0, genEndSec - genStartSec)
  const sign = syncOffsetSec >= 0 ? '+' : ''
  return `${genStartSec.toFixed(2)}s → ${genEndSec.toFixed(2)}s (${dur.toFixed(2)}s · sync ${sign}${syncOffsetSec.toFixed(2)}s)`
}

/**
 * Valida determinística e integralmente o storyboard planejado (Etapa 5):
 * - Cobertura temporal integral [0, masterDurationSec] sem lacunas nem sobreposições.
 * - Separação estrita das 3 categorias (`VOCAL_PERFORMANCE` -> LTX-2.5 LipSync,
 *   `INSTRUMENTAL_PERFORMANCE` -> LTX-2.5 Instrumental, `NARRATIVE_BROLL` -> Veo 3).
 * - Proibição absoluta de Veo 3 em performances da banda e de planos distantes/costas em LipSync.
 * - Variedade cinematográfica entre cenas vocais consecutivas e existência real das referências vinculadas.
 */
export function validateStoryboardPlan(input: {
  scenes: StoryboardSceneSpec[]
  masterDurationSec: number
  format?: Exclude<AiStudioProductionFormat, 'ai_decides'>
  validReferenceIds?: Set<string>
  distinctiveMarks?: string[]
  spatialMap?: StageSpatialMap | null
  singerName?: string | null
  bandMemberNames?: string[]
  hasBandMembers?: boolean
  isLiveShow?: boolean
  liveShowContextText?: string | null
  referenceKindsById?: ReadonlyMap<string, string> | Record<string, string>
  /** Reservas editoriais do Mapa Inteligente de Cobertura P05 (modo `editor_ai`): validadas na união com as performances. */
  editorialReservations?: Array<{ startSec: number; endSec: number; resId?: string }> | null
  /** Quando true (modo Mapa P05 `editor_ai`), o lote inicial deve conter exclusivamente performances (zero NARRATIVE_BROLL). */
  coverageMapMode?: boolean
}): StoryboardValidationReport {
  const issues: StoryboardValidationIssue[] = []
  const sorted = [...input.scenes].sort((a, b) => a.sceneNumber - b.sceneNumber || a.editStartSec - b.editStartSec)
  const masterDur = Math.max(0, Number(input.masterDurationSec) || 0)
  const effectiveHasBand =
    input.hasBandMembers ?? ((input.bandMemberNames?.length ?? 0) > 0)
  const effectiveIsLiveShow =
    input.isLiveShow ??
    isLiveShowConcertContext({
      format: input.format ?? null,
      text: input.liveShowContextText ?? null,
    })

  // Se o artista possui banda cadastrada e há cenas de performance (ComfyUI), é obrigatório ter cenas da banda tocando
  if (
    effectiveHasBand &&
    sorted.length >= 4 &&
    sorted.some((s) => s.category !== 'NARRATIVE_BROLL') &&
    !sorted.some((s) => s.category === 'INSTRUMENTAL_PERFORMANCE')
  ) {
    issues.push({
      sceneNumber: null,
      severity: 'error',
      code: 'BAND_MISSING_INSTRUMENTAL_SCENES',
      message:
        'O artista possui banda cadastrada, mas o storyboard não contém nenhuma cena INSTRUMENTAL_PERFORMANCE mostrando a banda/integrantes tocando.',
    })
  }

  if (sorted.length === 0) {
    issues.push({
      sceneNumber: null,
      severity: 'error',
      code: 'STORYBOARD_EMPTY',
      message: 'Nenhuma cena planejada no storyboard.',
    })
  }

  let plannedEditorialDurationSec = 0
  let coverageGapSec = 0
  let overlapSec = 0
  const seenIds = new Set<string>()
  const validRefs = input.validReferenceIds
  const reservations = (input.editorialReservations ?? []).filter(
    (r) => Number.isFinite(r.startSec) && Number.isFinite(r.endSec) && r.endSec > r.startSec,
  )
  const usesCoverageReservations = reservations.length > 0

  if (sorted.length > 0 && masterDur > 0) {
    if (usesCoverageReservations) {
      // No modo Mapa Inteligente P05 (`editor_ai`), a cobertura 100% da música é a UNIÃO
      // das performances planejadas com as reservas editoriais do Editor com IA (que podem
      // intercalar/intercutar trechos das performances, como ED-02 dentro de PERF-01).
      const allIntervals = [
        ...sorted.map((s) => ({ start: Math.max(0, s.editStartSec), end: Math.min(masterDur, s.editEndSec) })),
        ...reservations.map((r) => ({ start: Math.max(0, r.startSec), end: Math.min(masterDur, r.endSec) })),
      ]
        .filter((iv) => iv.end > iv.start)
        .sort((a, b) => a.start - b.start || a.end - b.end)

      const merged: Array<{ start: number; end: number }> = []
      for (const iv of allIntervals) {
        const lastMerged = merged[merged.length - 1]
        if (!lastMerged || iv.start > lastMerged.end + 0.06) {
          merged.push({ start: iv.start, end: iv.end })
        } else if (iv.end > lastMerged.end) {
          lastMerged.end = iv.end
        }
      }

      if (merged.length === 0) {
        coverageGapSec += masterDur
      } else {
        if (merged[0]!.start > 0.08) {
          coverageGapSec += merged[0]!.start
          issues.push({
            sceneNumber: null,
            severity: 'error',
            code: 'TIMELINE_START_GAP',
            message: `A cobertura combinada (performances + reservas editoriais) começa em ${merged[0]!.start.toFixed(2)}s em vez de 0.00s.`,
          })
        }
        for (let m = 1; m < merged.length; m += 1) {
          const gap = merged[m]!.start - merged[m - 1]!.end
          if (gap > 0.08) {
            coverageGapSec += gap
            issues.push({
              sceneNumber: null,
              severity: 'error',
              code: 'TIMELINE_COVERAGE_GAP',
              message: `Lacuna real de ${gap.toFixed(2)}s sem performance nem reserva editorial entre ${merged[m - 1]!.end.toFixed(2)}s e ${merged[m]!.start.toFixed(2)}s.`,
            })
          }
        }
        const lastMerged = merged[merged.length - 1]!
        if (masterDur - lastMerged.end > 0.12) {
          coverageGapSec += masterDur - lastMerged.end
          issues.push({
            sceneNumber: null,
            severity: 'error',
            code: 'TIMELINE_END_GAP',
            message: `A cobertura combinada termina em ${lastMerged.end.toFixed(2)}s, deixando ${(masterDur - lastMerged.end).toFixed(2)}s descobertos até ${masterDur.toFixed(2)}s.`,
          })
        }
      }
    } else {
      if (sorted[0]!.editStartSec > 0.08) {
        coverageGapSec += sorted[0]!.editStartSec
        issues.push({
          sceneNumber: sorted[0]!.sceneNumber,
          sceneId: sorted[0]!.sceneId,
          severity: 'error',
          code: 'TIMELINE_START_GAP',
          message: `A primeira cena começa em ${sorted[0]!.editStartSec.toFixed(2)}s em vez de 0.00s.`,
        })
      }
      const last = sorted[sorted.length - 1]!
      if (masterDur - last.editEndSec > 0.12) {
        coverageGapSec += masterDur - last.editEndSec
        issues.push({
          sceneNumber: last.sceneNumber,
          sceneId: last.sceneId,
          severity: 'error',
          code: 'TIMELINE_END_GAP',
          message: `A última cena termina em ${last.editEndSec.toFixed(2)}s, deixando ${(masterDur - last.editEndSec).toFixed(2)}s sem cobertura até ${masterDur.toFixed(2)}s.`,
        })
      }
    }
  }

  let prevVocal: StoryboardSceneSpec | null = null

  for (let i = 0; i < sorted.length; i += 1) {
    const sc = sorted[i]!
    const editDur = sc.editEndSec - sc.editStartSec
    if (editDur > 0) plannedEditorialDurationSec += editDur

    if (!sc.sceneId.trim() || seenIds.has(sc.sceneId)) {
      issues.push({
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        severity: 'error',
        code: 'DUPLICATE_OR_EMPTY_SCENE_ID',
        message: `Identificador de cena ausente ou duplicado: "${sc.sceneId}".`,
      })
    }
    seenIds.add(sc.sceneId)

    if (editDur <= 0.25) {
      issues.push({
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        severity: 'error',
        code: 'INVALID_SCENE_DURATION',
        message: `Duração editorial inválida (${editDur.toFixed(2)}s).`,
      })
    }

    if (i > 0) {
      const prev = sorted[i - 1]!
      const delta = sc.editStartSec - prev.editEndSec
      if (!usesCoverageReservations && delta > 0.06) {
        coverageGapSec += delta
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'TIMELINE_COVERAGE_GAP',
          message: `Lacuna editorial de ${delta.toFixed(2)}s entre ${prev.sceneId} (${prev.editEndSec.toFixed(2)}s) e ${sc.sceneId} (${sc.editStartSec.toFixed(2)}s).`,
        })
      } else if (delta < -0.06) {
        overlapSec += Math.abs(delta)
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'TIMELINE_OVERLAP',
          message: `Sobreposição editorial de ${Math.abs(delta).toFixed(2)}s entre ${prev.sceneId} e ${sc.sceneId}.`,
        })
      }
    }

    if (input.coverageMapMode && sc.category === 'NARRATIVE_BROLL') {
      issues.push({
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        severity: 'error',
        code: 'EDITORIAL_BROLL_LEAKED_INTO_INITIAL_PERFORMANCE_BATCH',
        message: `No modo Mapa de Cobertura P05 (Editor com IA), B-rolls editoriais não devem entrar no lote inicial obrigatório de performance (${sc.sceneId}).`,
      })
    }

    // Integridade da janela de geração e syncOffsetSec
    if (sc.genStartSec > sc.editStartSec + 0.02 || sc.genEndSec < sc.editEndSec - 0.02) {
      issues.push({
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        severity: 'error',
        code: 'GEN_WINDOW_SHORTER_THAN_EDIT',
        message: `Janela de geração [${sc.genStartSec.toFixed(2)}s, ${sc.genEndSec.toFixed(2)}s] não contém integralmente a janela editorial [${sc.editStartSec.toFixed(2)}s, ${sc.editEndSec.toFixed(2)}s].`,
      })
    }
    const expectedOffset = Number((sc.editStartSec - sc.genStartSec).toFixed(3))
    if (Math.abs(expectedOffset - sc.syncOffsetSec) > 0.03) {
      issues.push({
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        severity: 'warning',
        code: 'SYNC_OFFSET_MISMATCH',
        message: `syncOffsetSec (${sc.syncOffsetSec.toFixed(3)}s) difere de editStart - genStart (${expectedOffset.toFixed(3)}s).`,
      })
    }

    // Separação obrigatória dos 3 tipos de cena e motores
    if (sc.category === 'VOCAL_PERFORMANCE') {
      if (sc.videoEngine !== 'comfy_ltx25' || !sc.requiresLipSync) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'VOCAL_MUST_USE_LTX25',
          message: 'Cena VOCAL_PERFORMANCE deve usar ComfyUI LTX-2.5 com requiresLipSync=true.',
        })
      }
      if (sc.veoPrompt.trim()) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'VOCAL_FORBIDS_VEO3',
          message: 'Cena VOCAL_PERFORMANCE não deve conter prompt Veo 3.',
        })
      }
      if (hasDistantOrBackLipSyncFraming(sc.framing) || hasDistantOrBackLipSyncFraming(sc.flowPrompt)) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'LIPSYNC_DISTANT_OR_BACK_FRAMING',
          message: `Enquadramento "${sc.framing}" compromete o lipsync (proibido plano distante/corpo inteiro/costas).`,
        })
      }
      if (!hasLipSyncAppropriateFraming(`${sc.framing} ${sc.flowPrompt}`)) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'warning',
          code: 'LIPSYNC_FRAMING_UNSPECIFIED',
          message: `Explicite Medium Shot, Medium Close-Up ou Close-Up em "${sc.framing}".`,
        })
      }
      if (sc.ltxPrompt.trim()) {
        const audit = auditLtx25CinematicPrompt(sc.ltxPrompt, {
          distinctiveMarks: input.distinctiveMarks,
        })
        if (audit.hasIdentityDriftCameraRisk) {
          issues.push({
            sceneNumber: sc.sceneNumber,
            sceneId: sc.sceneId,
            severity: 'error',
            code: 'LTX_CAMERA_DRIFT_RISK',
            message: 'Movimento de câmera agressivo detectado no prompt LTX-2.5 de performance vocal.',
          })
        }
        if (audit.missingAxes.length > 1) {
          issues.push({
            sceneNumber: sc.sceneNumber,
            sceneId: sc.sceneId,
            severity: 'warning',
            code: 'LTX_VOCAL_AXES_INCOMPLETE',
            message: `Prompt LTX-2.5 vocal com eixos pendentes: ${audit.missingAxes.join(', ')}.`,
          })
        }
      } else {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'MISSING_LTX_PROMPT',
          message: 'Prompt LTX-2.5 obrigatório ausente em cena VOCAL_PERFORMANCE.',
        })
      }

      // Variedade cinematográfica entre cenas vocais consecutivas
      if (
        prevVocal &&
        prevVocal.framing.trim().toLowerCase() === sc.framing.trim().toLowerCase() &&
        prevVocal.cameraAngle.trim().toLowerCase() === sc.cameraAngle.trim().toLowerCase() &&
        prevVocal.focalLength.trim().toLowerCase() === sc.focalLength.trim().toLowerCase()
      ) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'warning',
          code: 'REPETITIVE_VOCAL_FRAMING',
          message: `Cena vocal ${sc.sceneId} repete o mesmo enquadramento, ângulo e lente da cena vocal anterior (${prevVocal.sceneId}).`,
        })
      }
      prevVocal = sc
    } else if (sc.category === 'INSTRUMENTAL_PERFORMANCE') {
      if (sc.videoEngine !== 'comfy_ltx25' || sc.requiresLipSync) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'INSTRUMENTAL_MUST_USE_LTX25',
          message: 'Cena INSTRUMENTAL_PERFORMANCE deve usar exclusivamente ComfyUI LTX-2.5 (proibido Veo 3) e requiresLipSync=false.',
        })
      }
      if (sc.veoPrompt.trim()) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'VEO3_FORBIDDEN_FOR_BAND_PERFORMANCE',
          message: 'Proibido utilizar Veo 3 em performance instrumental da banda.',
        })
      }
      if (!sc.ltxPrompt.trim()) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'MISSING_INSTRUMENTAL_LTX_PROMPT',
          message: 'Prompt LTX-2.5 obrigatório ausente em cena INSTRUMENTAL_PERFORMANCE.',
        })
      } else {
        const instAudit = auditLtx25InstrumentalPrompt(sc.ltxPrompt)
        if (instAudit.hasUnwantedSingingCue) {
          issues.push({
            sceneNumber: sc.sceneNumber,
            sceneId: sc.sceneId,
            severity: 'error',
            code: 'INSTRUMENTAL_SINGING_CUE',
            message: 'Cena instrumental não deve conter instruções de canto/lipsync.',
          })
        }
        if (instAudit.missingAxes.length > 1) {
          issues.push({
            sceneNumber: sc.sceneNumber,
            sceneId: sc.sceneId,
            severity: 'warning',
            code: 'LTX_INSTRUMENTAL_AXES_INCOMPLETE',
            message: `Prompt LTX-2.5 instrumental com eixos pendentes: ${instAudit.missingAxes.join(', ')}.`,
          })
        }
      }
    } else {
      // NARRATIVE_BROLL
      if (sc.videoEngine !== 'flow_veo3' || sc.requiresLipSync) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'BROLL_MUST_USE_VEO3',
          message: 'Cena NARRATIVE_BROLL deve usar Google Flow Veo 3 com requiresLipSync=false.',
        })
      }
      const brollAudit = detectPerformanceContentInBroll(sc, {
        singerName: input.singerName,
        bandMemberNames: input.bandMemberNames,
        referenceKindsById: input.referenceKindsById,
      })
      if (brollAudit.misclassifiedAs === 'VOCAL_PERFORMANCE') {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'BROLL_FORBIDS_SINGER_OR_VOCAL',
          message: `Cena NARRATIVE_BROLL não pode retratar o cantor cantando (${brollAudit.reasons.join(' ')}). Deve ser VOCAL_PERFORMANCE no ComfyUI LTX-2.3.`,
        })
      } else if (brollAudit.misclassifiedAs === 'INSTRUMENTAL_PERFORMANCE') {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'BROLL_FORBIDS_BAND_PERFORMANCE',
          message: `Cena NARRATIVE_BROLL não pode retratar músicos ou banda tocando (${brollAudit.reasons.join(' ')}). Deve ser INSTRUMENTAL_PERFORMANCE no ComfyUI LTX-2.3.`,
        })
      }
      if (!sc.veoPrompt.trim()) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: 'MISSING_VEO_PROMPT',
          message: 'Prompt cinematográfico Veo 3 obrigatório ausente em cena NARRATIVE_BROLL.',
        })
      }
      if (hasIdentityDriftCameraRisk(sc.veoPrompt)) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'warning',
          code: 'VEO_IMPOSSIBLE_CAMERA',
          message: 'Movimento de câmera extremo ou fisicamente implausível no prompt Veo 3.',
        })
      }
    }

    if (!sc.flowPrompt.trim()) {
      issues.push({
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        severity: 'error',
        code: 'MISSING_FLOW_PROMPT',
        message: 'Prompt de imagem inicial (Google Flow) obrigatório ausente.',
      })
    } else {
      const stageAndLiveCheck = detectEmptyStageOrLiveShowBrollViolation({
        category: sc.category,
        flowPrompt: sc.flowPrompt,
        veoPrompt: sc.veoPrompt,
        ltxPrompt: sc.ltxPrompt,
        framing: sc.framing,
        bodyMotion: sc.bodyMotion,
        referenceIds: sc.referenceIds,
        hasBandMembers: effectiveHasBand,
        isLiveShow: effectiveIsLiveShow,
      })
      if (stageAndLiveCheck.violated && stageAndLiveCheck.code) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'error',
          code: stageAndLiveCheck.code,
          message: stageAndLiveCheck.message,
        })
      }
    }

    if (!sc.editorialJustification.trim()) {
      issues.push({
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        severity: 'warning',
        code: 'MISSING_EDITORIAL_JUSTIFICATION',
        message: 'Justificativa editorial ausente na cena.',
      })
    }

    if (sc.qcCriteria.length === 0) {
      issues.push({
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        severity: 'warning',
        code: 'MISSING_QC_CRITERIA',
        message: 'Critérios individuais de controle de qualidade ausentes na cena.',
      })
    }

    if (validRefs && sc.referenceIds.length > 0) {
      const unknownRefs = sc.referenceIds.filter((id) => !validRefs.has(id))
      if (unknownRefs.length > 0) {
        issues.push({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          severity: 'warning',
          code: 'UNKNOWN_SCENE_REFERENCE_ID',
          message: `Referência(s) não localizada(s) no grafo aprovado: ${unknownRefs.join(', ')}.`,
        })
      }
    }
  }

  // Reaproveita validador determinístico existente de prompts (PROMPT_ENGINE)
  const batchCheck = validateScenePromptsBatch({
    format: input.format ?? 'hybrid',
    linkedTagNames: [],
    scenes: sorted.map((sc) => ({
      sceneNumber: sc.sceneNumber,
      sceneKind: sc.sceneKind,
      requiresLipSync: sc.requiresLipSync,
      performanceMode:
        sc.category === 'VOCAL_PERFORMANCE'
          ? 'vocal_lipsync'
          : sc.category === 'INSTRUMENTAL_PERFORMANCE'
            ? 'instrumental_performance'
            : 'broll',
      observableAction: sc.bodyMotion,
      framing: sc.framing,
      cameraMotion: sc.cameraMotion,
      lyricExcerpt: sc.lyricExcerpt,
      flowPrompt: sc.flowPrompt,
      ltxPrompt: sc.ltxPrompt,
      veoPrompt: sc.veoPrompt,
    })),
  })
  for (const issue of batchCheck.issues) {
    // Evita duplicar erros de tag [ref] quando a cena usa ingredientes reais via referenceIds em vez de [tags] textuais
    if (issue.code === 'FLOW_UNLINKED_REFERENCE_TAG') continue
    const duplicate = issues.some(
      (existing) => existing.sceneNumber === issue.sceneNumber && existing.code === issue.code,
    )
    if (!duplicate) {
      issues.push({
        sceneNumber: issue.sceneNumber,
        severity: issue.severity,
        code: issue.code,
        message: issue.message,
      })
    }
  }

  // Diretor de Fotografia + Continuidade Espacial + Ritmo Editorial Musical (Seções 2, 3 e 4)
  const cinemaAudit = auditCinematographyAndContinuity({
    scenes: sorted,
    spatialMap: input.spatialMap ?? null,
  })
  for (const ci of cinemaAudit.issues) {
    const duplicate = issues.some(
      (existing) => existing.sceneNumber === ci.sceneNumber && existing.code === ci.code,
    )
    if (!duplicate) {
      issues.push(ci)
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length
  const warningCount = issues.filter((i) => i.severity === 'warning').length
  const coverageOk = coverageGapSec <= 0.15 && overlapSec <= 0.1 && sorted.length > 0
  const continuityOk = !issues.some(
    (i) =>
      i.severity === 'error' &&
      (i.code.includes('FRAMING') || i.code.includes('FORBIDDEN') || i.code.includes('VEO3')),
  )
  const promptsOk = !issues.some(
    (i) => i.severity === 'error' && (i.code.includes('PROMPT') || i.code.includes('LTX') || i.code.includes('VEO')),
  )

  return {
    valid: errorCount === 0,
    coverageOk,
    continuityOk,
    promptsOk,
    masterDurationSec: Number(masterDur.toFixed(3)),
    plannedEditorialDurationSec: Number(plannedEditorialDurationSec.toFixed(3)),
    coverageGapSec: Number(coverageGapSec.toFixed(3)),
    overlapSec: Number(overlapSec.toFixed(3)),
    errorCount,
    warningCount,
    issues,
  }
}

/**
 * Calcula estimativas dinâmicas de produção do storyboard SEM tabelas fixas de preço:
 * - Imagens e vídeos Veo consultam exclusivamente os custos reais descobertos na conta Google Flow.
 * - Tempo de GPU (LTX-2.5) calculado proporcionalmente à duração real das janelas de geração LTX.
 */
export function computeStoryboardProductionEstimates(input: {
  scenes: StoryboardSceneSpec[]
  imageModelId: string
  brollModelId: string
  accountCapabilities?: FlowAccountCapabilitiesSnapshot | null
  requestedComfyScenePercent?: number | null
  distributionNotes?: string[]
}): StoryboardProductionEstimates {
  const vocal = input.scenes.filter((s) => s.category === 'VOCAL_PERFORMANCE')
  const instrumental = input.scenes.filter((s) => s.category === 'INSTRUMENTAL_PERFORMANCE')
  const broll = input.scenes.filter((s) => s.category === 'NARRATIVE_BROLL')

  const totalEditorialDurationSec = Number(
    input.scenes.reduce((acc, s) => acc + Math.max(0, s.editEndSec - s.editStartSec), 0).toFixed(2),
  )
  const totalGenerationDurationSec = Number(
    input.scenes.reduce((acc, s) => acc + Math.max(0, s.genEndSec - s.genStartSec), 0).toFixed(2),
  )

  const framesToGenerateCount = input.scenes.length
  const ltxVideosToGenerateCount = vocal.length + instrumental.length
  const veoVideosToGenerateCount = broll.length

  // Estimativa realista de GPU ComfyUI LTX-2.5 (Blackwell 32GB / RTX 6000 Ada 48GB): ~1.35 min por 8s gerados + warm-up
  const totalLtxGenSec = [...vocal, ...instrumental].reduce(
    (acc, s) => acc + Math.max(2, s.genEndSec - s.genStartSec),
    0,
  )
  const estimatedGpuMinutes =
    ltxVideosToGenerateCount > 0
      ? Number(((totalLtxGenSec / 8) * 1.35 + 2.5).toFixed(1))
      : 0

  const caps = input.accountCapabilities ?? null
  const imgModelMatch = caps?.discoveredLive
    ? matchFlowModelOption(input.imageModelId, caps.imageModels)
    : null
  const vidModelMatch = caps?.discoveredLive
    ? matchFlowModelOption(input.brollModelId, caps.videoModels)
    : null

  const imageUnitCredits = imgModelMatch?.confirmedCredits ?? null
  const imagePricingStatus = imgModelMatch?.pricingStatus ?? 'unknown'
  const videoUnitCredits =
    vidModelMatch?.confirmedCredits ??
    (vidModelMatch?.minCredits != null && vidModelMatch.minCredits === vidModelMatch.maxCredits
      ? vidModelMatch.minCredits
      : vidModelMatch?.maxCredits ?? null)
  const videoPricingStatus = vidModelMatch?.pricingStatus ?? 'unknown'

  const estimatedFramesCredits =
    framesToGenerateCount === 0
      ? 0
      : imagePricingStatus !== 'unknown' && imageUnitCredits != null
        ? Number((framesToGenerateCount * imageUnitCredits).toFixed(2))
        : null

  const estimatedVeoCredits =
    veoVideosToGenerateCount === 0
      ? 0
      : videoPricingStatus !== 'unknown' && videoUnitCredits != null
        ? Number((veoVideosToGenerateCount * videoUnitCredits).toFixed(2))
        : null

  const hasUnknownFlowCost =
    (framesToGenerateCount > 0 && estimatedFramesCredits == null) ||
    (veoVideosToGenerateCount > 0 && estimatedVeoCredits == null)

  const totalEstimatedFlowCredits = hasUnknownFlowCost
    ? null
    : Number(((estimatedFramesCredits ?? 0) + (estimatedVeoCredits ?? 0)).toFixed(2))

  const allFlowConfirmedFree = !hasUnknownFlowCost && totalEstimatedFlowCredits === 0

  let flowCostSummaryLabel: string
  if (hasUnknownFlowCost) {
    flowCostSummaryLabel = 'Custo Google Flow desconhecido (conectar FlowPilot para confirmar)'
  } else if (allFlowConfirmedFree) {
    flowCostSummaryLabel = '0 créd. Google Flow (gratuito confirmado na conta)'
  } else {
    flowCostSummaryLabel = `${totalEstimatedFlowCredits} créd. Google Flow (confirmado na conta)`
  }

  const distributionReport = buildSceneDistributionReportFromCounts({
    vocalScenes: vocal.length,
    instrumentalScenes: instrumental.length,
    brollScenes: broll.length,
    requestedComfyPercent: input.requestedComfyScenePercent ?? null,
    extraNotes: input.distributionNotes,
  })

  return {
    totalScenes: input.scenes.length,
    vocalPerformanceCount: vocal.length,
    instrumentalPerformanceCount: instrumental.length,
    narrativeBrollCount: broll.length,
    totalEditorialDurationSec,
    totalGenerationDurationSec,
    framesToGenerateCount,
    ltxVideosToGenerateCount,
    veoVideosToGenerateCount,
    estimatedGpuMinutes,
    imageModelId: input.imageModelId,
    imageUnitCredits,
    imagePricingStatus,
    estimatedFramesCredits,
    videoModelId: input.brollModelId,
    videoUnitCredits,
    videoPricingStatus,
    estimatedVeoCredits,
    totalEstimatedFlowCredits,
    allFlowConfirmedFree,
    hasUnknownFlowCost,
    flowCostSummaryLabel,
    distributionReport,
  }
}
