import fs from 'node:fs'
import path from 'node:path'
import { MUSIC_STRUCTURE_CHOICE_LABELS, type MusicAnalysis, type MusicCaption, type MusicTrack } from '../../../shared/musicAnalysis'
import { roundTime } from '../../../shared/audio/time'
import { planNaturalMusicCuts, type PlannedMusicCut } from '../../../shared/aiStudio/cutPlanner'
import type { FlowAccountCapabilitiesSnapshot } from '../../../shared/aiStudio/flowAccountCapabilities'
import {
  computeStoryboardProductionEstimates,
  detectEmptyStageOrLiveShowBrollViolation,
  detectPerformanceContentInBroll,
  engineForStoryboardCategory,
  formatAudioWindowLabel,
  isLiveShowConcertContext,
  validateStoryboardPlan,
  type StoryboardEmotionalIntensity,
  type StoryboardPlanningProgress,
  type StoryboardProductionEstimates,
  type StoryboardSceneCategory,
  type StoryboardSceneSpec,
  type StoryboardValidationReport,
} from '../../../shared/aiStudio/storyboardEngine'
import type {
  AiStudioIntervalClass,
  AiStudioRun,
  ArtistIdentityProfile,
  CreativeConceptProposal,
  VisualBibleDocument,
} from '../../../shared/aiStudio/types'
import {
  isReferenceNodeUsableInStoryboard,
  isRequiredInitialReferenceNode,
  type VisualDependencyGraphState,
  type VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { normalizeLtxVersion, withoutLtxLiteralLyric } from '../../../shared/aiStudio/ltxPerformancePromptEngine'
import { buildMandatoryUserCreativeDirectiveBlock } from '../../../shared/aiStudio/userCreativeDirectives'
import { isVocalMusicCut, ltxPromptProvenance, resolveLtxDispatchPrompt, vocalEvidenceForWindow } from '../../../shared/aiStudio/ltxDispatchPrompt'
import {
  computeSceneDistributionTargets,
  normalizeSceneDistributionPercentages,
  reconcileSceneCategoriesToDistribution,
} from '../../../shared/aiStudio/sceneDistribution'
import { applyStagePlacementPolicy, resolveStagePlacementMode, STAGE_PLACEMENT_QC_CRITERION } from '../../../shared/aiStudio/stagePlacementPolicy'
import { buildCinematographicBlueprint } from '../../../shared/aiStudio/cinematographicDirector'
import { soloBandMemberName, textMentionsBandMember } from '../../../shared/aiStudio/bandLookPlanning'
import {
  buildFallbackClosingDirection,
  fitClosingSceneWindow,
  planClosingSceneWindow,
  type ClosingSceneDirection,
} from '../../../shared/aiStudio/closingScene'
import {
  buildStageSpatialMap,
  normalizeShotCinematographyPlan,
  planMusicalEditorialDecisions,
} from '../../../shared/aiStudio/cinematographyAndSpatialContinuity'
import {
  resolveEffectiveCutPlannerBounds,
  resolveEffectiveStageDirector,
  type AiStudioBrollResolutionStrategy,
  type AiStudioLipsyncCutDurationConfig,
} from '../../../shared/aiStudio/productionDirectorConfig'
import {
  evaluatePerformanceUnitWorkflowWindow,
  type CoverageMapRecord,
} from '../../../shared/aiStudio/coverageMap'
import {
  AiStudioStructuredAiRouter,
  type AiStudioStructuredStepRunner,
} from './AiStudioStructuredAiRouter'
import {
  applyGlobalImageRealismPolicy,
  applyGlobalVeo3RealismPolicy,
  PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
} from '../../../shared/aiStudio/photographicRealismPolicy'
import { AntigravityService } from '../antigravity/AntigravityService'
import {
  PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
  PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE,
  PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
} from './AiStudioSpecialistOrchestrator'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { logger } from '../logging/logger'
import {
  ensureAiStudioProjectLayout,
  writeAtomicJsonArtifact,
  writeAtomicTextArtifact,
} from './projectWorkspaceLayout'

export interface StoryboardPlanningContext {
  ownerUserId: string
  projectId: string
  projectName: string
  projectFolderPath: string | null
  run: AiStudioRun
  track: MusicTrack
  approvedConcept: CreativeConceptProposal
  visualBible: VisualBibleDocument
  artistProfile: ArtistIdentityProfile | null
  dependencyGraph: VisualDependencyGraphState
  /** Mapa Inteligente de Cobertura Cinematográfica (P05) — quando presente em `editor_ai`, define as performances iniciais sem cotas fixas. */
  coverageMap?: CoverageMapRecord | null
  accountCapabilities?: FlowAccountCapabilitiesSnapshot | null
  trigger?: 'auto_after_references' | 'manual_ui' | 'replan_ui'
  signal?: AbortSignal
  onProgress?: (progress: StoryboardPlanningProgress) => void
}

export interface StoryboardPlanningResult {
  scenes: StoryboardSceneSpec[]
  validation: StoryboardValidationReport
  estimates: StoryboardProductionEstimates
  editingStrategySummary: string
  artifactsWritten: string[]
}

export interface StoryboardGenerator {
  generateCompleteStoryboard(ctx: StoryboardPlanningContext): Promise<StoryboardPlanningResult>
}

interface BackboneSegment {
  segmentIndex: number
  editStartSec: number
  editEndSec: number
  editDurationSec: number
  genStartSec: number
  genEndSec: number
  genDurationSec: number
  syncOffsetSec: number
  suggestedCategory: StoryboardSceneCategory
  intervalClass: AiStudioIntervalClass
  lyricExcerpt: string
  hasLyrics: boolean
  hasVocalActivity: boolean
  knownInstrumental: boolean
  coveragePerfId?: string | null
  coverageLabel?: string | null
  coverageDeliveryMode?: string | null
  coverageMusicalSections?: string[]
  coverageParticipants?: string[]
  coverageInstruments?: string[]
  coverageCameraDirection?: string | null
  coverageFramingAndPerspective?: string | null
  coverageLightingAndAtmosphere?: string | null
  coverageStagingAndAudience?: string | null
  coverageJustification?: string | null
  coverageWorkflowPreset?: string | null
  coverageInjectedDurationSec?: number | null
  coverageComputedFrames?: number | null
  coverageNeedsHumanReview?: boolean
  coverageReviewReason?: string | null
}

export interface EffectiveStoryboardDistributionResolution {
  mode: 'editor_ai_coverage_map' | 'initial_batch_or_legacy'
  brollResolutionStrategy: AiStudioBrollResolutionStrategy | null
  requestedDistribution: { comfyPercent: number; brollPercent: number } | null
  ignoredLegacyForcedComfyQuota: boolean
}

/**
 * Resolve a política efetiva de distribuição de cenas corrigindo CONF-P05-QUOTA-01:
 * - Quando `brollResolutionStrategy === 'editor_ai'`, NUNCA interpreta `100% ComfyUI / 0% B-roll`
 *   como obrigação de produzir toda a música no ComfyUI. As performances iniciais vêm do Mapa de Cobertura (P05).
 * - Quando `brollResolutionStrategy === 'initial_batch'` ou produções legadas/manuais sem estratégia explícita,
 *   preserva integralmente a distribuição percentual configurada pelo usuário.
 */
export function resolveEffectiveStoryboardDistribution(
  run: Pick<
    AiStudioRun,
    'requestedComfyScenePercent' | 'requestedBrollScenePercent' | 'productionConfig'
  >,
): EffectiveStoryboardDistributionResolution {
  const rawStrategy = run.productionConfig?.brollResolutionStrategy ?? null
  if (rawStrategy === 'editor_ai') {
    const hadLegacyForced100 =
      run.requestedComfyScenePercent === 100 && (run.requestedBrollScenePercent ?? 0) === 0
    return {
      mode: 'editor_ai_coverage_map',
      brollResolutionStrategy: 'editor_ai',
      requestedDistribution: null,
      ignoredLegacyForcedComfyQuota: hadLegacyForced100,
    }
  }
  const requestedDistribution = normalizeSceneDistributionPercentages({
    comfyPercent: run.requestedComfyScenePercent,
    brollPercent: run.requestedBrollScenePercent,
  })
  return {
    mode: 'initial_batch_or_legacy',
    brollResolutionStrategy: rawStrategy,
    requestedDistribution,
    ignoredLegacyForcedComfyQuota: false,
  }
}

/**
 * Converte as unidades de performance necessárias do Mapa de Cobertura P05 em backbone inicial do Storyboard,
 * preservando exatamente `editStartSec..editEndSec`, `genStartSec..genEndSec` e `syncOffsetSec`
 * sem transformar trechos `editorial_deferred` em jobs ComfyUI/Veo antecipados.
 */
export function buildBackboneFromCoverageMap(input: {
  coverageMap: CoverageMapRecord
  track: MusicTrack
}): BackboneSegment[] {
  const captions = [...(input.track.captions ?? [])]
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
    .sort((a, b) => a.start - b.start)

  const units = [...input.coverageMap.performanceUnits].sort(
    (a, b) => a.editStartSec - b.editStartSec || a.perfId.localeCompare(b.perfId),
  )

  return units.map((unit, idx) => {
    const cues = cuesOverlappingWindow(captions, unit.editStartSec, unit.editEndSec)
    const lyricExcerpt = cues.map((c) => c.text.trim()).join(' / ')
    const isVocal = unit.category === 'vocal_required'
    const intervalClass: AiStudioIntervalClass = isVocal
      ? unit.deliveryMode === 'spoken'
        ? 'spoken'
        : unit.deliveryMode === 'mixed_vocal_spoken'
          ? 'mixed'
          : 'lead_vocal'
      : 'instrumental'
    return {
      segmentIndex: idx + 1,
      editStartSec: unit.editStartSec,
      editEndSec: unit.editEndSec,
      editDurationSec: unit.editDurationSec,
      genStartSec: unit.genStartSec,
      genEndSec: unit.genEndSec,
      genDurationSec: unit.genDurationSec,
      syncOffsetSec: unit.syncOffsetSec,
      suggestedCategory: isVocal ? 'VOCAL_PERFORMANCE' : 'INSTRUMENTAL_PERFORMANCE',
      intervalClass,
      lyricExcerpt,
      hasLyrics: cues.length > 0,
      hasVocalActivity: isVocal,
      knownInstrumental: !isVocal,
      coveragePerfId: unit.perfId,
      coverageLabel: unit.label ?? null,
      coverageDeliveryMode: unit.deliveryMode,
      coverageMusicalSections: Array.isArray(unit.musicalSections) ? unit.musicalSections : [],
      coverageParticipants: Array.isArray(unit.participants) ? unit.participants : [],
      coverageInstruments: Array.isArray(unit.instruments) ? unit.instruments : [],
      coverageCameraDirection: unit.cameraDirection ?? null,
      coverageFramingAndPerspective: unit.framingAndPerspective ?? null,
      coverageLightingAndAtmosphere: unit.lightingAndAtmosphere ?? null,
      coverageStagingAndAudience: unit.stagingAndAudienceNote ?? null,
      coverageJustification: unit.artisticJustification ?? null,
      coverageWorkflowPreset: unit.workflowPreset ?? null,
      coverageInjectedDurationSec: unit.timingSpec?.workflowInjectedDurationSec ?? null,
      coverageComputedFrames: unit.timingSpec?.workflowComputedFrames ?? null,
      coverageNeedsHumanReview: Boolean(unit.needsHumanReview),
      coverageReviewReason: unit.reviewReason ?? null,
    }
  })
}

/**
 * Simula em base comparável o planejamento anterior (`CONF-P05-QUOTA-01`: `requestedComfyScenePercent: 100`)
 * sobre a mesma faixa e limites de workflow, para comparação honesta com o Mapa Inteligente P05.
 */
export function simulateLegacyComfy100Baseline(input: {
  track: MusicTrack
  masterDurationSec: number
  hasBandMembers: boolean
  lipsyncCutDuration?: AiStudioLipsyncCutDurationConfig | null
  lipsyncWorkflowPreset?: string | null
}): Array<{
  segmentIndex: number
  category: StoryboardSceneCategory
  editDurationSec: number
  genDurationSec: number
  workflowInjectedDurationSec: number
  workflowComputedFrames: number
}> {
  const backbone = buildMusicalTimelineBackbone({
    track: input.track,
    masterDurationSec: input.masterDurationSec,
    requestedBrollScenePercent: 0,
    hasBandMembers: input.hasBandMembers,
    lipsyncCutDuration: input.lipsyncCutDuration ?? null,
    lipsyncWorkflowPreset: input.lipsyncWorkflowPreset ?? null,
  })
  const rec = reconcileSceneCategoriesToDistribution({
    segments: backbone.map((seg, idx) => ({
      segmentIndex: seg.segmentIndex,
      hasLyrics: seg.hasVocalActivity,
      editDurationSec: seg.editDurationSec,
      currentCategory: seg.suggestedCategory,
      isIntroOrOutro: idx === 0 || idx === backbone.length - 1,
    })),
    hasBandMembers: input.hasBandMembers,
    requestedComfyPercent: 100,
  })

  return backbone
    .filter((seg) => rec.categoriesBySegmentIndex.get(seg.segmentIndex) !== 'NARRATIVE_BROLL')
    .map((seg) => {
      const cat = rec.categoriesBySegmentIndex.get(seg.segmentIndex) ?? seg.suggestedCategory
      const win = evaluatePerformanceUnitWorkflowWindow({
        editStartSec: seg.editStartSec,
        editEndSec: seg.editEndSec,
        masterDurationSec: input.masterDurationSec,
        workflowPreset: input.lipsyncWorkflowPreset,
        requestedPreHandleSec: 0.45,
        requestedPostHandleSec: 0.45,
        allowHandleExpansionToMeetMin: true,
        lipsyncCutDuration: input.lipsyncCutDuration,
      })
      return {
        segmentIndex: seg.segmentIndex,
        category: cat,
        editDurationSec: seg.editDurationSec,
        genDurationSec: win.genDurationSec,
        workflowInjectedDurationSec: win.workflowCheck.workflowInjectedDurationSec,
        workflowComputedFrames: win.workflowCheck.workflowComputedFrames,
      }
    })
}

const STORYBOARD_ARCHITECTURE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    editingStrategySummary: { type: 'string' },
    scenes: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          segmentIndex: { type: 'number' },
          category: {
            type: 'string',
            enum: ['VOCAL_PERFORMANCE', 'INSTRUMENTAL_PERFORMANCE', 'NARRATIVE_BROLL'],
          },
          musicalSection: { type: 'string' },
          emotionalIntensity: {
            type: 'string',
            enum: ['intimate', 'building', 'peak', 'reflective', 'resolution'],
          },
          participants: { type: 'array', items: { type: 'string' } },
          instruments: { type: 'array', items: { type: 'string' } },
          referenceIds: { type: 'array', items: { type: 'string' }, minItems: 1 },
          spatialPosition: { type: 'string' },
          framing: { type: 'string' },
          cameraAngle: { type: 'string' },
          focalLength: { type: 'string' },
          cameraMotion: { type: 'string' },
          bodyMotion: { type: 'string' },
          emotionalExpression: { type: 'string' },
          lighting: { type: 'string' },
          editorialJustification: { type: 'string' },
          editorialTransitionNote: { type: ['string', 'null'] },
        },
        required: [
          'segmentIndex',
          'category',
          'musicalSection',
          'emotionalIntensity',
          'participants',
          'instruments',
          'referenceIds',
          'spatialPosition',
          'framing',
          'cameraAngle',
          'focalLength',
          'cameraMotion',
          'bodyMotion',
          'emotionalExpression',
          'lighting',
          'editorialJustification',
          'editorialTransitionNote',
        ],
      },
    },
  },
  required: ['editingStrategySummary', 'scenes'],
}

const STORYBOARD_PROMPTS_BATCH_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    prompts: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          sceneId: { type: 'string' },
          flowPrompt: { type: 'string' },
          ltxPrompt: { type: 'string' },
          veoPrompt: { type: 'string' },
          qcCriteria: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 6 },
        },
        required: ['sceneId', 'flowPrompt', 'ltxPrompt', 'veoPrompt', 'qcCriteria'],
      },
    },
  },
  required: ['prompts'],
}

const STORYBOARD_CLOSING_SCENE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    flowPrompt: { type: 'string' },
    veoPrompt: { type: 'string' },
    finalMessage: { type: 'string' },
    finalSubMessage: { type: 'string' },
    qcCriteria: { type: 'array', items: { type: 'string' }, minItems: 2, maxItems: 6 },
  },
  required: ['flowPrompt', 'veoPrompt', 'finalMessage', 'finalSubMessage', 'qcCriteria'],
}

function clampStr(raw: unknown, maxLen: number): string {
  const clean = String(raw ?? '').trim()
  if (clean.length <= maxLen) return clean
  return `${clean.slice(0, Math.max(0, maxLen - 3))}...`
}

function cuesOverlappingWindow(captions: MusicCaption[], start: number, end: number): MusicCaption[] {
  return captions.filter((c) => {
    const overlap = Math.min(end, c.end) - Math.max(start, c.start)
    return overlap >= 0.18 && c.text.trim().length > 0
  })
}

/**
 * Constrói a espinha dorsal temporal musical cobrindo [0, masterDurationSec] sem lacunas,
 * respeitando a fraseologia real da letra alinhada, cortes naturais do áudio e os limites reais
 * dos motores LTX-2.5 (~5–11s) e Veo 3 (4–8s).
 */
export function buildMusicalTimelineBackbone(input: {
  track: MusicTrack
  masterDurationSec: number
  requestedBrollScenePercent?: number | null
  hasBandMembers?: boolean
  lipsyncCutDuration?: AiStudioLipsyncCutDurationConfig | null
  lipsyncWorkflowPreset?: string | null
}): BackboneSegment[] {
  const duration = roundTime(Math.max(0, input.masterDurationSec, input.track.duration || 0), 3)
  if (duration <= 0) return []

  const cutBounds = input.lipsyncCutDuration
    ? resolveEffectiveCutPlannerBounds(input.lipsyncCutDuration, input.lipsyncWorkflowPreset)
    : null

  const captions = [...(input.track.captions ?? [])]
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
    .sort((a, b) => a.start - b.start)

  // Constrói cortes naturais baseados em cortes já persistidos na faixa ou via planNaturalMusicCuts
  const existingCuts = [...(input.track.cuts ?? [])]
    .filter((c) => Number.isFinite(c.start) && Number.isFinite(c.end) && c.end > c.start)
    .sort((a, b) => a.start - b.start)

  let rawCuts: Array<{ start: number; end: number; label: string }> = []

  if (existingCuts.length >= 4) {
    rawCuts = existingCuts.map((c, idx) => ({
      start: roundTime(Math.max(0, c.start), 3),
      end: roundTime(Math.min(duration, c.end), 3),
      label: c.label || `Corte ${idx + 1}`,
    }))
    // Garante cobertura integral de 0.00 até duration sem lacunas nem sobreposições
    if (rawCuts[0]!.start > 0.4) {
      rawCuts.unshift({ start: 0, end: rawCuts[0]!.start, label: 'Introdução' })
    } else {
      rawCuts[0]!.start = 0
    }
    for (let i = 1; i < rawCuts.length; i += 1) {
      rawCuts[i]!.start = rawCuts[i - 1]!.end
    }
    const last = rawCuts[rawCuts.length - 1]!
    if (duration - last.end > 0.4) {
      rawCuts.push({ start: last.end, end: duration, label: 'Encerramento' })
    } else {
      last.end = duration
    }
  } else {
    const syntheticAnalysis: MusicAnalysis = {
      duration,
      sampleRate: 44100,
      frameDuration: 0.1,
      onsets: captions.map((c) => c.start),
      silence: [],
      energy: [],
    }
    const planned = planNaturalMusicCuts({
      analysis: syntheticAnalysis,
      masterDurationSec: duration,
      captions,
      minCutSec: cutBounds?.minCutSec ?? 5.5,
      targetCutSec: cutBounds?.targetCutSec ?? null,
      maxCutSec: cutBounds?.maxCutSec ?? 11.5,
      generationMarginSec: 0.85,
    })
    rawCuts = planned.cuts.map((c: PlannedMusicCut) => ({
      start: c.editStartSec,
      end: c.editEndSec,
      label: c.label,
    }))
  }

  // Subdivide segmentos excessivamente longos para respeitar a capacidade real dos motores (LTX <= 12s com margem, Veo <= 8s)
  // e separa caudas instrumentais/atmosféricas longas (>= 4s após a última palavra cantada)
  const refined: Array<{ start: number; end: number; label: string }> = []
  for (const seg of rawCuts) {
    const dur = roundTime(seg.end - seg.start, 3)
    if (dur < 0.3) continue
    const cues = cuesOverlappingWindow(captions, seg.start, seg.end)

    // Separa cauda instrumental/outro (>= 4.0s sem letra após o último verso do bloco)
    const workParts: Array<{ start: number; end: number; label: string }> = []
    if (cues.length > 0) {
      const lastCueEnd = cues[cues.length - 1]!.end
      const tailAfterLastCue = roundTime(seg.end - lastCueEnd, 3)
      const hasVocalTail = existingCuts.some((c) => isVocalMusicCut(c) && c.start < seg.end && c.end > lastCueEnd)
      if (!hasVocalTail && tailAfterLastCue >= 4.0 && lastCueEnd - seg.start >= 2.2) {
        const splitAt = roundTime(Math.min(seg.end - 3.5, lastCueEnd + 0.4), 3)
        workParts.push({ start: seg.start, end: splitAt, label: seg.label })
        workParts.push({ start: splitAt, end: seg.end, label: `${seg.label} · Respiro Instrumental` })
      } else {
        workParts.push(seg)
      }
    } else {
      workParts.push(seg)
    }

    for (const part of workParts) {
      const partDur = roundTime(part.end - part.start, 3)
      if (partDur < 0.3) continue
      const partCues = cuesOverlappingWindow(captions, part.start, part.end)
      const isVocal = partCues.length > 0 ||
        existingCuts.some((c) => isVocalMusicCut(c) && c.start < part.end && c.end > part.start)
      const preferVeoCeiling =
        typeof input.requestedBrollScenePercent === 'number' && input.requestedBrollScenePercent >= 80
      const vocalMaxAllowed = cutBounds ? cutBounds.maxCutSec : 10.6
      const instrumentalMaxAllowed = cutBounds ? cutBounds.maxCutSec : 8.0
      const maxAllowed = preferVeoCeiling ? 7.8 : isVocal ? vocalMaxAllowed : instrumentalMaxAllowed

      if (partDur <= maxAllowed) {
        refined.push(part)
        continue
      }

      // Divide preferencialmente em fronteiras reais de frases da letra; respeita alvo/teto do workflow sem picotar artificialmente
      const preferredChunkSec = preferVeoCeiling
        ? 6.8
        : cutBounds
          ? (cutBounds.targetCutSec ?? Math.max(cutBounds.minCutSec, Math.min(cutBounds.maxCutSec * 0.85, cutBounds.maxCutSec - 2)))
          : isVocal
            ? 8.2
            : 6.8
      const numParts = Math.ceil(partDur / Math.max(4, preferredChunkSec))
      let cursor = part.start
      for (let p = 0; p < numParts; p += 1) {
        const isLast = p === numParts - 1
        let nextEnd = isLast ? part.end : roundTime(part.start + ((p + 1) * partDur) / numParts, 3)
        if (!isLast && partCues.length > 1) {
          // Procura fim de cue próximo do ponto de divisão para não cortar palavra no meio
          const candidateEnd = partCues.find(
            (c) => c.end > cursor + 3.0 && c.end < part.end - 2.6 && Math.abs(c.end - nextEnd) <= 2.4,
          )
          if (candidateEnd) {
            nextEnd = roundTime(candidateEnd.end, 3)
          }
        }
        if (nextEnd - cursor >= 0.5) {
          refined.push({
            start: cursor,
            end: nextEnd,
            label: `${part.label}${numParts > 1 ? ` (${p + 1}/${numParts})` : ''}`,
          })
          cursor = nextEnd
        }
      }
      if (part.end - cursor >= 0.4) {
        if (refined.length > 0) refined[refined.length - 1]!.end = part.end
      }
    }
  }

  // Normalização final estrita [0, duration]
  if (refined.length === 0) {
    refined.push({ start: 0, end: duration, label: 'Trecho 1' })
  }
  refined[0]!.start = 0
  for (let i = 1; i < refined.length; i += 1) {
    refined[i]!.start = refined[i - 1]!.end
  }
  refined[refined.length - 1]!.end = duration

  // Constrói segmentos com margens acústicas reais (sem ultrapassar [0, duration] nem alterar editStart/editEnd)
  const segments: BackboneSegment[] = []
  let instrumentalCounter = 0

  for (let i = 0; i < refined.length; i += 1) {
    const seg = refined[i]!
    const editStartSec = roundTime(seg.start, 3)
    const editEndSec = roundTime(seg.end, 3)
    const editDurationSec = roundTime(editEndSec - editStartSec, 3)
    const cues = cuesOverlappingWindow(captions, editStartSec, editEndSec)
    const hasLyrics = cues.length > 0
    const lyricExcerpt = cues.map((c) => c.text.trim()).join(' / ')
    const vocalEvidence = vocalEvidenceForWindow({ startSec: editStartSec, endSec: editEndSec, captions, cuts: existingCuts })
    const hasVocalActivity = vocalEvidence.vocalActivity === 'active'
    const knownInstrumental = !hasVocalActivity && existingCuts.some((c) =>
      c.kind === 'banda' && c.requiresReview !== true && c.start <= editStartSec && c.end >= editEndSec)
    const subtype = vocalEvidence.representativeCut?.subtype?.toLowerCase() ?? ''

    let suggestedCategory: StoryboardSceneCategory
    let intervalClass: AiStudioIntervalClass
    if (hasVocalActivity) {
      suggestedCategory = 'VOCAL_PERFORMANCE'
      intervalClass = /spoken|fala/.test(subtype) ? 'spoken' : /choir|coral/.test(subtype) ? 'choir' :
        /duet|dueto/.test(subtype) ? 'mixed' : 'lead_vocal'
    } else {
      intervalClass = 'instrumental'
      // Alterna sugestão inicial entre B-roll atmosférico e Performance Instrumental (a direção cinematográfica pode refinar)
      const isIntroOrOutro = i === 0 || i === refined.length - 1
      if (isIntroOrOutro && editDurationSec <= 8.2 && !input.hasBandMembers) {
        suggestedCategory = 'NARRATIVE_BROLL'
      } else if (input.hasBandMembers) {
        // Quando o artista possui banda oficial cadastrada, prioriza mostrar a banda tocando
        // nos trechos instrumentais/viradas/solos (2 em cada 3 segmentos instrumentais).
        suggestedCategory = instrumentalCounter % 3 !== 2 ? 'INSTRUMENTAL_PERFORMANCE' : 'NARRATIVE_BROLL'
        instrumentalCounter += 1
      } else {
        suggestedCategory = instrumentalCounter % 2 === 0 ? 'INSTRUMENTAL_PERFORMANCE' : 'NARRATIVE_BROLL'
        instrumentalCounter += 1
      }
    }

    const maxGenCeilingSec = cutBounds ? cutBounds.maxCutSec + 1.3 : 11.95
    const maxTotalMargin = Math.max(0, maxGenCeilingSec - editDurationSec)
    const halfMarginCap = roundTime(Math.min(0.65, maxTotalMargin / 2), 3)
    const preMargin =
      suggestedCategory === 'NARRATIVE_BROLL'
        ? 0
        : roundTime(Math.min(halfMarginCap, editStartSec), 3)
    const postMargin =
      suggestedCategory === 'NARRATIVE_BROLL'
        ? 0
        : roundTime(Math.min(halfMarginCap, Math.max(0, duration - editEndSec)), 3)

    const genStartSec = roundTime(Math.max(0, editStartSec - preMargin), 3)
    const genEndSec = roundTime(Math.min(duration, editEndSec + postMargin), 3)
    const genDurationSec = roundTime(genEndSec - genStartSec, 3)
    const syncOffsetSec = roundTime(editStartSec - genStartSec, 3)

    segments.push({
      segmentIndex: i + 1,
      editStartSec,
      editEndSec,
      editDurationSec,
      genStartSec,
      genEndSec,
      genDurationSec,
      syncOffsetSec,
      suggestedCategory,
      intervalClass,
      lyricExcerpt,
      hasLyrics,
      hasVocalActivity,
      knownInstrumental,
    })
  }

  return segments
}

export function buildReferencesInventoryForPrompt(graph: VisualDependencyGraphState): {
  text: string
  byId: Map<string, VisualReferenceDependencyNode>
  validIds: Set<string>
  singerSheetId: string | null
  singerWardrobeId: string | null
  singerAnglesSheetId: string | null
  bandSheetId: string | null
  bandEnsembleId: string | null
  micRefId: string | null
  primaryScenarioId: string | null
  stageMasterId: string | null
  perspectiveIds: string[]
  musicianRefIds: string[]
  musicianPermRefIds: string[]
  complementaryIds: string[]
} {
  const byId = new Map<string, VisualReferenceDependencyNode>()
  const validIds = new Set<string>()
  let singerSheetId: string | null = null
  let singerWardrobeId: string | null = null
  let singerAnglesSheetId: string | null = null
  let bandSheetId: string | null = null
  let bandEnsembleId: string | null = null
  let micRefId: string | null = null
  let primaryScenarioId: string | null = null
  let stageMasterId: string | null = null
  const perspectiveIds: string[] = []
  const musicianRefIds: string[] = []
  const musicianPermRefIds: string[] = []
  const complementaryIds: string[] = []

  const allNodes = Object.values(graph.nodes)
  const usableNodes = allNodes.filter((n) => isReferenceNodeUsableInStoryboard(n))
  const effectiveNodes = usableNodes.length > 0 ? usableNodes : allNodes

  const lines: string[] = []
  for (const node of effectiveNodes) {
    byId.set(node.refId, node)
    validIds.add(node.refId)
    const tagPart = node.bracketTag ? ` | alias=${node.bracketTag}` : ''
    lines.push(
      `- refId="${node.refId}"${tagPart} | tipo=${node.nodeKind} | status=${node.status} | label="${node.label}"`,
    )
    if (node.nodeKind === 'permanent_singer_identity') singerSheetId = node.refId
    else if (node.nodeKind === 'singer_wardrobe') singerWardrobeId = node.refId
    else if (node.nodeKind === 'singer_character_sheet') singerAnglesSheetId = node.refId
    else if (node.nodeKind === 'permanent_band_identity' && (node.refId.includes('banda-sheet') || node.roleCategory === 'permanent_band_sheet')) {
      bandSheetId = node.refId
    } else if (node.nodeKind === 'permanent_band_identity') {
      musicianPermRefIds.push(node.refId)
    } else if (node.nodeKind === 'band_ensemble') bandEnsembleId = node.refId
    else if (node.refId === 'ref-microfone' || node.roleCategory === 'microphone') micRefId = node.refId
    else if (node.nodeKind === 'primary_architecture' && !node.refId.startsWith('ref-comp-')) {
      primaryScenarioId = node.refId
    } else if (node.nodeKind === 'stage_master_composition') stageMasterId = node.refId
    else if (node.nodeKind === 'complementary_architecture') perspectiveIds.push(node.refId)
    else if (node.nodeKind === 'musician_wardrobe') musicianRefIds.push(node.refId)
    else if (node.nodeKind === 'vehicle_or_prop' || node.refId.startsWith('ref-comp-')) {
      complementaryIds.push(node.refId)
    }
  }

  return {
    text: lines.join('\n'),
    byId,
    validIds,
    singerSheetId,
    singerWardrobeId,
    singerAnglesSheetId,
    bandSheetId,
    bandEnsembleId,
    micRefId,
    primaryScenarioId,
    stageMasterId,
    perspectiveIds,
    musicianRefIds,
    musicianPermRefIds,
    complementaryIds,
  }
}

function computeLtxAcousticWindow(
  editStartSec: number,
  editEndSec: number,
  masterDurationSec: number,
  workflowPreset?: string | null,
  lipsyncCutDuration?: AiStudioLipsyncCutDurationConfig | null,
): { genStartSec: number; genEndSec: number; syncOffsetSec: number } {
  const win = evaluatePerformanceUnitWorkflowWindow({
    editStartSec,
    editEndSec,
    masterDurationSec,
    workflowPreset,
    requestedPreHandleSec: 0.65,
    requestedPostHandleSec: 0.65,
    allowHandleExpansionToMeetMin: true,
    lipsyncCutDuration,
  })
  return {
    genStartSec: win.genStartSec,
    genEndSec: win.genEndSec,
    syncOffsetSec: win.syncOffsetSec,
  }
}

const BROLL_FORBIDDEN_REF_NODE_KINDS = new Set<string>([
  'permanent_singer_identity',
  'singer_wardrobe',
  'singer_character_sheet',
  'permanent_band_identity',
  'band_ensemble',
  'musician_wardrobe',
  'stage_master_composition',
])

function isPerformerOrMicReference(
  id: string,
  inv: ReturnType<typeof buildReferencesInventoryForPrompt>,
): boolean {
  if (!id) return false
  if (id === inv.micRefId) return true
  const node = inv.byId.get(id)
  if (node && BROLL_FORBIDDEN_REF_NODE_KINDS.has(node.nodeKind)) return true
  return /^(?:perm-cantor|perm-musico|perm-banda|ref-0?1-cantor|ref-0?2-cantor|ref-0?3-banda|ref-banda|ref-microfone|ref-plano-geral-palco)/i.test(
    id,
  )
}

export function normalizeSceneReferenceIds(
  requestedIds: string[],
  category: StoryboardSceneCategory,
  inv: ReturnType<typeof buildReferencesInventoryForPrompt>,
  sceneIndex: number,
  opts?: {
    hasBandMembers?: boolean
    isLiveShow?: boolean
    /** Quem aparece na cena e os nomes oficiais da banda: decidem entre o look individual e o look da banda. */
    participants?: string[]
    bandMemberNames?: string[]
  },
): { referenceIds: string[]; referenceLabels: string[] } {
  const picked: string[] = []
  // Integrante sozinho na cena: usa o look individual dele (quando planejado); senão, o look da banda.
  const bandMemberNames = opts?.bandMemberNames ?? []
  const soloMember = soloBandMemberName(opts?.participants ?? [], bandMemberNames)
  const soloMusicianRefId = soloMember
    ? (inv.musicianRefIds.find((id) => {
        const node = inv.byId.get(id)
        return textMentionsBandMember(`${node?.label ?? ''} ${id.replace(/-/g, ' ')}`, soloMember, bandMemberNames)
      }) ?? null)
    : null
  const addIfValid = (id: string | null | undefined) => {
    if (!id) return
    if (!inv.validIds.has(id)) return
    if (category === 'NARRATIVE_BROLL' && isPerformerOrMicReference(id, inv)) return
    if (!picked.includes(id)) picked.push(id)
  }

  // Garante primeiro os ingredientes obrigatórios de continuidade dentro do teto de 6 referências do Google Flow
  if (category === 'VOCAL_PERFORMANCE') {
    addIfValid(inv.singerSheetId)
    addIfValid(inv.singerWardrobeId)
    addIfValid(inv.singerAnglesSheetId)
    addIfValid(inv.micRefId)
    if (soloMusicianRefId) addIfValid(soloMusicianRefId)
    if (opts?.hasBandMembers) {
      addIfValid(inv.bandEnsembleId)
      addIfValid(inv.stageMasterId)
    }
    const persp = inv.perspectiveIds[sceneIndex % Math.max(1, inv.perspectiveIds.length)]
    addIfValid(persp ?? inv.primaryScenarioId)
    if (!opts?.hasBandMembers) {
      addIfValid(inv.stageMasterId)
    }
    for (const raw of requestedIds) {
      addIfValid(String(raw ?? '').trim())
    }
  } else if (category === 'INSTRUMENTAL_PERFORMANCE') {
    addIfValid(soloMusicianRefId)
    for (const raw of requestedIds) {
      addIfValid(String(raw ?? '').trim())
    }
    const hasMusicianRef = picked.some(
      (id) =>
        inv.musicianRefIds.includes(id) ||
        inv.musicianPermRefIds.includes(id) ||
        id === inv.bandEnsembleId,
    )
    if (!hasMusicianRef) {
      // Look individual só para o integrante que está sozinho; com mais de um, o look da banda.
      addIfValid(soloMusicianRefId)
      addIfValid(inv.bandEnsembleId)
    }
    addIfValid(inv.bandSheetId)
    addIfValid(inv.stageMasterId)
    addIfValid(inv.primaryScenarioId)
  } else {
    // NARRATIVE_BROLL: EXCLUSIVAMENTE referências de cenário, perspectivas e elementos complementares/plateia
    // (PROIBIDO anexar cantor, banda, músicos ou plano geral com performance)
    if (opts?.isLiveShow && inv.complementaryIds.length > 0) {
      addIfValid(inv.complementaryIds[sceneIndex % inv.complementaryIds.length])
    }
    for (const raw of requestedIds) {
      addIfValid(String(raw ?? '').trim())
    }
    if (picked.length === 0) {
      const pool = [...inv.complementaryIds, ...inv.perspectiveIds, inv.primaryScenarioId].filter(
        (x): x is string => Boolean(x),
      )
      addIfValid(pool[sceneIndex % Math.max(1, pool.length)] ?? inv.primaryScenarioId)
    }
    if (inv.primaryScenarioId && !picked.some((id) => inv.perspectiveIds.includes(id) || id === inv.primaryScenarioId)) {
      addIfValid(inv.primaryScenarioId)
    }
  }

  // Limita a até 6 referências mais pertinentes por cena (respeitando limite de ingredientes do Google Flow)
  const finalIds = picked.slice(0, 6)
  const finalLabels = finalIds.map((id) => inv.byId.get(id)?.label ?? id)
  return { referenceIds: finalIds, referenceLabels: finalLabels }
}

function isIndoorTheaterConcertVenue(contextText: string): boolean {
  const norm = contextText
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
  const mentionsTheater = /\b(teatro|theater|theatre|ferradura|horseshoe|balcoes|balcony|proscenio|proscenium|auditorio)\b/.test(
    norm,
  )
  const mentionsStadium = /\b(estadio|stadium|arena\s+aberta|arquibancada\s+de\s+estadio)\b/.test(norm)
  return mentionsTheater && !mentionsStadium
}

export function enforceBandAndLiveShowScenePrompts(
  scene: StoryboardSceneSpec,
  opts: {
    hasBandMembers: boolean
    isLiveShow: boolean
    inv: ReturnType<typeof buildReferencesInventoryForPrompt>
    artisticContext: string
    compileLtx?: (scene: StoryboardSceneSpec, raw: string) => void
  },
): void {
  const isTheaterVenue = isIndoorTheaterConcertVenue(opts.artisticContext)
  const stripForbiddenEmptyStagePhrases = (text: string): string =>
    text
      .replace(
        /\b(?:on\s+an?\s+)?empty\s+(?:rooftop\s+|stadium\s+|concert\s+|wooden\s+|circular\s+|courtyard\s+|stone\s+)?stage\b/gi,
        'live stage',
      )
      .replace(
        /\b(?:unoccupied|unmanned|vacant)\s+(?:stage|microphone|drum\s*kit|drums?|piano|organ|instruments?)\b/gi,
        'active stage setup',
      )
      .replace(
        /\b(?:without\s+(?:any\s+)?(?:musicians?|the\s+band)|no\s+musicians?|stage\s+without\s+(?:musicians?|band|performers?))\b/gi,
        'with the official band musicians actively playing behind the singer',
      )
      .replace(
        /\bempty\s+(?:stadium|arena|bleachers|grandstands|seats|turf|auditorium)\b/gi,
        isTheaterVenue
          ? 'occupied indoor concert theater stalls and balconies filled with seated audience'
          : 'packed live gospel concert stadium filled with worshipping audience',
      )
      .replace(/\s{2,}/g, ' ')
      .trim()

  const resolveAliasForRef = (refId: string | null | undefined, fallbackTag: string): string => {
    if (!refId) return fallbackTag
    const node = opts.inv.byId.get(refId)
    if (node?.bracketTag) {
      return node.bracketTag.startsWith('[') ? node.bracketTag : `[${node.bracketTag}]`
    }
    return fallbackTag
  }

  if (scene.category === 'VOCAL_PERFORMANCE' && opts.hasBandMembers) {
    scene.flowPrompt = stripForbiddenEmptyStagePhrases(scene.flowPrompt)
    const isExtremeTightCloseUp =
      /\b(extreme\s+close[-\s]?up|macro\s+close[-\s]?up|tight\s+face\s+close[-\s]?up|super\s+close)\b/i.test(
        scene.framing,
      )
    if (!isExtremeTightCloseUp) {
      // Garante que [banda] e/ou [plano_geral_palco] estejam nas referências quando disponíveis
      const updatedIds = [...scene.referenceIds]
      for (const candidateId of [opts.inv.bandEnsembleId, opts.inv.stageMasterId]) {
        if (candidateId && opts.inv.validIds.has(candidateId) && !updatedIds.includes(candidateId)) {
          if (updatedIds.length < 6) {
            updatedIds.push(candidateId)
          } else {
            // Substitui a última referência de perspectiva excedente para garantir a banda no fundo
            updatedIds[updatedIds.length - 1] = candidateId
          }
        }
      }
      scene.referenceIds = updatedIds
      scene.referenceLabels = updatedIds.map((id) => opts.inv.byId.get(id)?.label ?? id)

      const bandTags: string[] = []
      if (opts.inv.bandEnsembleId && updatedIds.includes(opts.inv.bandEnsembleId)) {
        bandTags.push(resolveAliasForRef(opts.inv.bandEnsembleId, '[banda]'))
      }
      if (opts.inv.stageMasterId && updatedIds.includes(opts.inv.stageMasterId)) {
        bandTags.push(resolveAliasForRef(opts.inv.stageMasterId, '[plano_geral_palco]'))
      }
      const uniqueBandTags = Array.from(new Set(bandTags))
      const hasExplicitActiveBandInFlow =
        (uniqueBandTags.length === 0 || uniqueBandTags.some((t) => scene.flowPrompt.includes(t))) &&
        /\b(band\s+musicians?|band\s+members?|band\s+playing|musicians?\s+(?:actively\s+)?playing)\b/i.test(
          scene.flowPrompt,
        )

      const audit = detectEmptyStageOrLiveShowBrollViolation({
        category: 'VOCAL_PERFORMANCE',
        flowPrompt: scene.flowPrompt,
        ltxPrompt: scene.ltxPrompt,
        framing: scene.framing,
        bodyMotion: scene.bodyMotion,
        referenceIds: scene.referenceIds,
        hasBandMembers: true,
        isLiveShow: opts.isLiveShow,
      })

      if ((!hasExplicitActiveBandInFlow || audit.violated) && scene.flowPrompt.trim().length > 0) {
        const tagsText = uniqueBandTags.length > 0 ? ` ${uniqueBandTags.join(' and ')}` : ''
        // BUG-P08-10: Em teatro fechado, quando a câmera está no corredor/plateia olhando PARA O PALCO,
        // a plateia fica ATRÁS DA CÂMERA (nunca atrás do cantor entre ele e a banda). Descrever plateia
        // atrás do cantor forçava o gerador a colar o cantor no balcão acima do público!
        const liveCrowdClause = opts.isLiveShow
          ? isTheaterVenue
            ? ', framed from the stage-front looking toward the dark wooden stage and tall warm smoked-oak stage panels in shallow depth-of-field bokeh under balanced theater stage lighting (audience behind the camera, never between the singer and the stage)'
            : ', with a real worshipping gospel stadium crowd filling the background tiers under warm stage spotlights and overhead truss reflectors'
          : ''
        const patchedFlow = `${scene.flowPrompt.replace(/\.\s*$/, '')}. Behind the lead singer in natural shallow depth-of-field bokeh, the official band musicians${tagsText} are visibly positioned at their stage stations actively playing their instruments${liveCrowdClause}.`
        scene.flowPrompt = applyGlobalImageRealismPolicy({
          prompt: patchedFlow,
          artisticContext: opts.artisticContext,
        }).prompt
      }

      if (scene.ltxPrompt.trim().length > 0) {
        let cleanedLtx = stripForbiddenEmptyStagePhrases(scene.ltxPrompt)
        if (!/\b(band\s+musicians?|background\s+musicians?|band\s+members?|official\s+(?:band|musicians?)|playing\s+in\s+place)\b/i.test(cleanedLtx)) {
          cleanedLtx = `${cleanedLtx.replace(/\.\s*$/, '')}. In soft out-of-focus depth behind the singer, the band musicians maintain natural rhythmic motion at their instruments.`
        }
        if (cleanedLtx !== scene.ltxPrompt) {
          if (opts.compileLtx) {
            opts.compileLtx(scene, cleanedLtx)
          } else {
            scene.ltxPrompt = cleanedLtx
          }
        }
      }
    }
    return
  }

  if (scene.category === 'INSTRUMENTAL_PERFORMANCE') {
    if (scene.flowPrompt.trim().length > 0) {
      const cleaned = stripForbiddenEmptyStagePhrases(scene.flowPrompt)
      const withCrowd =
        opts.isLiveShow && !/\b(audience|crowd|congregation|worshippers?|stadium\s+lights?|spotlights?|theater\s+hall|balcon(?:y|ies)|stalls)\b/i.test(cleaned)
          ? isTheaterVenue
            ? `${cleaned.replace(/\.\s*$/, '')}, on the dark wooden concert theater stage backed by warm smoked-oak panels in natural shallow depth-of-field bokeh under balanced theater stage lighting (audience behind the camera, never behind the musician).`
            : `${cleaned.replace(/\.\s*$/, '')}, with a real worshipping gospel concert audience in soft background bokeh under warm stage spotlights and truss reflectors.`
          : cleaned
      scene.flowPrompt = applyGlobalImageRealismPolicy({
        prompt: withCrowd,
        artisticContext: opts.artisticContext,
      }).prompt
    }
    if (scene.ltxPrompt.trim().length > 0) {
      const cleanedLtx = stripForbiddenEmptyStagePhrases(scene.ltxPrompt)
      if (cleanedLtx !== scene.ltxPrompt) {
        if (opts.compileLtx) {
          opts.compileLtx(scene, cleanedLtx)
        } else {
          scene.ltxPrompt = cleanedLtx
        }
      }
    }
    return
  }

  // NARRATIVE_BROLL
  const brollViolation = detectEmptyStageOrLiveShowBrollViolation({
    category: 'NARRATIVE_BROLL',
    flowPrompt: scene.flowPrompt,
    veoPrompt: scene.veoPrompt,
    framing: scene.framing,
    bodyMotion: scene.bodyMotion,
    referenceIds: scene.referenceIds,
    hasBandMembers: opts.hasBandMembers,
    isLiveShow: opts.isLiveShow,
  })

  if (!brollViolation.violated) return

  // Garante referências limpas de B-roll (priorizando plateia/complementares em live_show)
  const cleanRefs = normalizeSceneReferenceIds(
    scene.referenceIds,
    'NARRATIVE_BROLL',
    opts.inv,
    Math.max(0, scene.sceneNumber - 1),
    { hasBandMembers: opts.hasBandMembers, isLiveShow: opts.isLiveShow },
  )
  scene.referenceIds = cleanRefs.referenceIds
  scene.referenceLabels = cleanRefs.referenceLabels
  scene.participants = []
  scene.instruments = []

  const primaryBrollRefId = scene.referenceIds[0] ?? opts.inv.complementaryIds[0] ?? opts.inv.perspectiveIds[0] ?? opts.inv.primaryScenarioId
  const brollAlias = resolveAliasForRef(primaryBrollRefId, '[cenario_principal]')
  const variant = scene.sceneNumber % 3

  if (opts.isLiveShow) {
    const flowVariants = [
      `Photorealistic 35mm live gospel stadium concert B-roll photograph referenced from ${brollAlias}, Medium Shot across a real packed congregation and stadium audience worshipping with raised hands and deeply moved expressions, illuminated by warm overhead concert spotlights, stage truss reflectors, and authentic stadium crowd wash lighting in clean natural air.`,
      `Photorealistic 35mm live gospel concert B-roll photograph referenced from ${brollAlias}, Wide architectural sweep across filled stadium grandstands and arena crowd worshipping together with thousands of warm audience lights, overhead concert lighting rig reflectors, and authentic live concert atmosphere in clean crisp optics.`,
      `Photorealistic 35mm live worship concert documentary B-roll photograph referenced from ${brollAlias}, Medium Close-Up candid angle of real worshippers in the stadium audience with eyes closed and hands lifted in devotion, bathed in warm golden concert stage wash and overhead stadium spotlights in clean natural air.`,
    ]
    const veoVariants = [
      `Slow steady 35mm dolly glide across a real packed gospel stadium audience worshipping with raised hands and emotional faces under warm overhead concert spotlights and stadium crowd wash lighting, natural human movement and authentic live concert energy in clean crisp air.`,
      `Smooth cinematic 35mm pan across filled stadium grandstands and worshipping congregation illuminated by overhead truss reflectors and warm concert spotlights, real crowd movement and raised hands in clean natural night air.`,
      `Gentle handheld documentary 50mm shot of moved worshippers in the live gospel concert crowd lifting hands and swaying naturally under warm stage wash lighting and stadium reflectors, crisp photorealistic optics and clean air.`,
    ]
    scene.framing = 'Plano cinematográfico documental da plateia real em adoração e iluminação de show gospel'
    scene.bodyMotion = 'Plateia real adorando com mãos levantadas, expressão emocionante e luzes de show gospel no estádio'
    scene.flowPrompt = applyGlobalImageRealismPolicy({
      prompt: flowVariants[variant]!,
      artisticContext: opts.artisticContext,
    }).prompt
    scene.veoPrompt = applyGlobalVeo3RealismPolicy({
      prompt: veoVariants[variant]!,
      artisticContext: opts.artisticContext,
    }).prompt
  } else {
    const flowVariants = [
      `Photorealistic 35mm architectural B-roll photograph referenced from ${brollAlias}, Wide detail shot of the surrounding stone and timber architecture, sunlit exterior walkways, natural textures, and open sky horizon away from the stage area, completely free of musical instruments in clean natural air.`,
      `Photorealistic 35mm environmental B-roll photograph referenced from ${brollAlias}, Medium architectural composition capturing natural daylight across textured walls, arches, and surrounding landscape details away from the performance riser, zero musical instruments in frame, clean crisp atmosphere.`,
      `Photorealistic 35mm cinematic B-roll photograph referenced from ${brollAlias}, Contemplative exterior perspective of the surrounding courtyard architecture, natural foliage gently moved by breeze, and authentic directional sunlight in clean clear air, away from the stage area.`,
    ]
    const veoVariants = [
      `Slow steady 35mm slider movement across textured architectural surfaces, sunlit colonnade, and natural exterior surroundings away from the stage area, subtle breeze in natural foliage and clean crisp daylight air.`,
      `Calm 35mm dolly push along architectural stone details and natural daylight shadows in the surrounding environment away from the performance area, realistic optics and clean natural air.`,
      `Smooth tripod pan across exterior architectural lines, open sky light, and natural landscape textures surrounding the venue, zero stage instruments, clean photorealistic atmosphere.`,
    ]
    scene.framing = 'Plano cinematográfico arquitetônico e ambiental externo (fora da área dos instrumentos)'
    scene.bodyMotion = 'Movimento suave de luz natural e brisa sutil na arquitetura externa sem palco vazio'
    scene.flowPrompt = applyGlobalImageRealismPolicy({
      prompt: flowVariants[variant]!,
      artisticContext: opts.artisticContext,
    }).prompt
    scene.veoPrompt = applyGlobalVeo3RealismPolicy({
      prompt: veoVariants[variant]!,
      artisticContext: opts.artisticContext,
    }).prompt
  }
}

/**
 * Serviço Autônomo de Storyboard, Direção Cinematográfica e Planejamento Editorial (Etapa 5):
 * - Acionado automaticamente ao concluir todas as referências visuais (ou pelo botão na aba Cenas).
 * - Orquestra especialistas via Antigravity CLI silencioso (sem CMD/PowerShell visível).
 * - Cobre 100% da música sem lacunas, separa VOCAL_PERFORMANCE (LTX-2.5), INSTRUMENTAL_PERFORMANCE (LTX-2.5)
 *   e NARRATIVE_BROLL (Veo 3), gera prompts profissionais em inglês sem templates repetitivos,
 *   audita continuidade + cobertura temporal e persiste no SQLite + artefatos isolados (0 créditos consumidos).
 */
export class AiStudioStoryboardService implements StoryboardGenerator {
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

  async generateCompleteStoryboard(ctx: StoryboardPlanningContext): Promise<StoryboardPlanningResult> {
    const startedAt = new Date().toISOString()
    const trigger = ctx.trigger ?? 'manual_ui'

    const graphNodes = Object.values(ctx.dependencyGraph?.nodes ?? {})
    const generatableRefNodes = graphNodes.filter((n) => isRequiredInitialReferenceNode(n))
    const approvedReferencesCount = generatableRefNodes.filter((n) => n.status === 'approved').length
    const totalReferencesCount = generatableRefNodes.length

    let totalScenesCount = 0
    let plannedScenesCount = 0
    let totalPromptsCount = 0
    let generatedPromptsCount = 0

    const emitProgress = (
      stage: StoryboardPlanningProgress['stage'],
      stageLabel: string,
      progressPercent: number,
      activeSpecialists: string[],
      meta?: { hasReliablePercent?: boolean; realPercent?: number | null },
    ) => {
      const hasReliablePercent = Boolean(
        meta?.hasReliablePercent &&
          typeof meta.realPercent === 'number' &&
          Number.isFinite(meta.realPercent),
      )
      const realPercent = hasReliablePercent
        ? Math.max(0, Math.min(100, Math.round(meta!.realPercent!)))
        : null
      ctx.onProgress?.({
        active:
          stage !== 'completed' &&
          stage !== 'failed' &&
          stage !== 'idle' &&
          stage !== 'waiting_references',
        stage,
        stageLabel,
        progressPercent,
        hasReliablePercent,
        realPercent,
        approvedReferencesCount,
        totalReferencesCount,
        plannedScenesCount,
        totalScenesCount,
        generatedPromptsCount,
        totalPromptsCount,
        activeSpecialists,
        startedAt,
        completedAt: stage === 'completed' || stage === 'failed' ? new Date().toISOString() : null,
        errorMessage: null,
        trigger,
      })
    }

    // 0. Organização das referências visuais aprovadas e inventário cinematográfico
    emitProgress(
      'organizing_references',
      totalReferencesCount > 0
        ? `Organizando ${approvedReferencesCount} de ${totalReferencesCount} referências visuais aprovadas para o storyboard...`
        : 'Organizando referências visuais aprovadas para o storyboard...',
      6,
      ['Continuidade Visual', 'Direção de Arte'],
      { hasReliablePercent: false, realPercent: null },
    )

    const inv = buildReferencesInventoryForPrompt(ctx.dependencyGraph)

    // 1. Análise musical & espinha dorsal temporal
    emitProgress(
      'storyboard_musical_analysis',
      'Analisando áudio master, letra alinhada, estrutura musical e janelas de sincronização...',
      12,
      ['Inteligência Musical', 'Edição Audiovisual'],
      { hasReliablePercent: false, realPercent: null },
    )

    const masterDurationSec = roundTime(Math.max(0, ctx.track.duration || 0), 3)
    if (masterDurationSec <= 0) {
      throw new Error('Áudio master sem duração válida (> 0s). Conclua a análise musical antes de planejar o storyboard.')
    }

    const distributionResolution = resolveEffectiveStoryboardDistribution(ctx.run)
    const requestedDistribution = distributionResolution.requestedDistribution
    const activeCoverageMap =
      distributionResolution.mode === 'editor_ai_coverage_map' &&
      ctx.coverageMap &&
      ctx.coverageMap.performanceUnits.length > 0
        ? ctx.coverageMap
        : null

    const hasBandMembers =
      (ctx.artistProfile?.bandMembers?.length ?? 0) > 0 ||
      inv.musicianRefIds.length > 0 ||
      Boolean(inv.bandEnsembleId || inv.bandSheetId)
    const isLiveShow = isLiveShowConcertContext({
      format: ctx.approvedConcept.format || ctx.run.requestedFormat,
      text: [
        ctx.approvedConcept.title,
        ctx.approvedConcept.artisticConcept,
        ctx.approvedConcept.summaryScript,
        ctx.visualBible.visualConceptSummary,
        ctx.visualBible.geographyAndFloorPlan,
        ctx.run.userCreativeNotes,
      ]
        .filter(Boolean)
        .join(' '),
    })

    const backbone = activeCoverageMap
      ? buildBackboneFromCoverageMap({
          coverageMap: activeCoverageMap,
          track: ctx.track,
        })
      : buildMusicalTimelineBackbone({
          track: ctx.track,
          masterDurationSec,
          requestedBrollScenePercent: requestedDistribution?.brollPercent ?? null,
          hasBandMembers,
          lipsyncCutDuration: ctx.run.productionConfig?.lipsyncCutDuration ?? null,
          lipsyncWorkflowPreset: ctx.run.lipsyncWorkflowPreset ?? null,
        })
    if (backbone.length === 0) {
      throw new Error('Não foi possível derivar segmentos musicais válidos para o storyboard.')
    }

    totalScenesCount = backbone.length
    totalPromptsCount = backbone.length

    emitProgress(
      'dividing_scenes',
      activeCoverageMap
        ? `Storyboard alinhado ao Mapa de Cobertura P05 (${backbone.length} performances iniciais · ${activeCoverageMap.editorialReservations.length} reservas editoriais).`
        : `Música dividida em ${backbone.length} cenas sincronizadas ao áudio master (${masterDurationSec.toFixed(1)}s).`,
      15,
      ['Inteligência Musical', 'Edição Audiovisual'],
      { hasReliablePercent: false, realPercent: null },
    )

    const distributionTargets = requestedDistribution
      ? computeSceneDistributionTargets(backbone.length, requestedDistribution.comfyPercent)
      : null

    const bandMemberNames = (ctx.artistProfile?.bandMembers ?? [])
      .map((m) => m.name.trim())
      .filter(Boolean)
    const referenceKindsById = new Map<string, string>(
      Array.from(inv.byId.entries()).map(([id, node]) => [id, node.nodeKind]),
    )

    // Pré-reconcilia a distribuição personalizada apenas no modo `initial_batch` / legado com percentuais explícitos.
    // Em `editor_ai`, NUNCA impõe 100% ComfyUI nem cota fixa (CONF-P05-QUOTA-01).
    let preAssignedCategories: Map<number, StoryboardSceneCategory> | null = null
    let distributionNotes: string[] = []
    if (activeCoverageMap) {
      distributionNotes = [
        `Mapa Inteligente de Cobertura P05 v${activeCoverageMap.version} ativo (${activeCoverageMap.performanceUnits.length} performances iniciais; ${activeCoverageMap.editorialReservations.length} reservas no Editor com IA; sem cota fixa de ComfyUI).`,
      ]
    } else if (distributionResolution.ignoredLegacyForcedComfyQuota) {
      distributionNotes = [
        'Estratégia "Editor com IA" ativa: percentual legado 100/0 ignorado (sem obrigatoriedade de 100% ComfyUI).',
      ]
    } else if (requestedDistribution) {
      const preRec = reconcileSceneCategoriesToDistribution({
        segments: backbone.map((seg, idx) => ({
          segmentIndex: seg.segmentIndex,
          hasLyrics: seg.hasVocalActivity,
          editDurationSec: seg.editDurationSec,
          currentCategory: seg.suggestedCategory,
          isIntroOrOutro: idx === 0 || idx === backbone.length - 1,
        })),
        hasBandMembers,
        requestedComfyPercent: requestedDistribution.comfyPercent,
      })
      preAssignedCategories = preRec.categoriesBySegmentIndex
      distributionNotes = preRec.report.notes
    }

    const stageDirector = resolveEffectiveStageDirector(ctx.run.productionConfig, 'storyboard')

    const singerName = ctx.artistProfile?.stageName || 'Cantor Principal'
    const bandMembersSummary = (ctx.artistProfile?.bandMembers ?? [])
      .map(
        (m) =>
          `- ${m.name} (${m.musicalRole || 'Músico'} · instrumento oficial: ${m.officialInstrument || m.instrument})`,
      )
      .join('\n')
    const distinctiveMarks = [
      ...(typeof ctx.artistProfile?.distinctiveMarks === 'string' &&
      ctx.artistProfile.distinctiveMarks.trim()
        ? [ctx.artistProfile.distinctiveMarks.trim()]
        : []),
      ...(ctx.artistProfile?.tattoos ?? []).map(
        (t) => `${t.description} (${t.anatomicalLocation}, lado ${t.anatomicalSide}, nunca espelhar)`,
      ),
    ]

    const brollModelLabel = ctx.run.brollModel?.trim() || 'modelo de vídeo disponível na conta Google Flow'

    const stageSpatialMap = buildStageSpatialMap({
      format: ctx.approvedConcept.format || ctx.run.requestedFormat,
      artistProfile: ctx.artistProfile,
      visualBible: ctx.visualBible,
      graph: ctx.dependencyGraph,
    })
    const hasAuthorialConceptDossier = Boolean(ctx.approvedConcept.creativeDossier || activeCoverageMap)
    const cinematographicBlueprint = hasAuthorialConceptDossier
      ? null
      : buildCinematographicBlueprint({
          projectName: ctx.projectName,
          officialLyrics: ctx.run.officialLyrics || '',
          sunoStyle: ctx.run.sunoStyle,
          userCreativeNotes: ctx.run.userCreativeNotes,
          requestedFormat: ctx.approvedConcept.format || ctx.run.requestedFormat,
          presentationStyle: ctx.run.productionConfig?.presentationStyle ?? null,
          durationSec: masterDurationSec,
          artistProfile: ctx.artistProfile,
        })

    // 2. Direção Cinematográfica + Fotografia + Performance + Continuidade + Narrativa + Editor
    // Executa em atos sequenciais de até 8 segmentos para respostas rápidas, JSON íntegro e continuidade óptica real
    const archBatchSize = 8
    const totalArchBatches = Math.ceil(backbone.length / archBatchSize)
    const rawPlannedList: Array<Record<string, unknown>> = []
    let editingStrategySummary =
      ctx.approvedConcept.editingStrategy ||
      'Montagem musical contínua sobre o áudio master original alternando performance vocal, banda e B-roll narrativo.'

    for (let ab = 0; ab < totalArchBatches; ab += 1) {
      const slice = backbone.slice(ab * archBatchSize, (ab + 1) * archBatchSize)
      const firstSeg = slice[0]!
      const lastSeg = slice[slice.length - 1]!
      const archPct = 15 + Math.round(((ab + 0.5) / totalArchBatches) * 30)
      const hasPlannedPctBefore = plannedScenesCount > 0 && totalScenesCount > 0
      const realPlannedPctBefore = hasPlannedPctBefore
        ? Math.round((plannedScenesCount / totalScenesCount) * 100)
        : null

      emitProgress(
        'storyboard_editorial_architecture',
        `Classificando cenas vocais, instrumentais e narrativas (ato ${ab + 1}/${totalArchBatches} · segmentos #${firstSeg.segmentIndex}–#${lastSeg.segmentIndex} de ${backbone.length})...`,
        archPct,
        [
          'Direção Cinematográfica',
          'Direção de Fotografia',
          'Performance Musical',
          'Continuidade Visual',
          'Planejamento Narrativo',
          'Edição Audiovisual',
        ],
        {
          hasReliablePercent: hasPlannedPctBefore,
          realPercent: realPlannedPctBefore,
        },
      )

      const isTheaterVenue = isIndoorTheaterConcertVenue(
        [
          ctx.approvedConcept.title,
          ctx.approvedConcept.artisticConcept,
          ctx.visualBible.visualConceptSummary,
          ctx.visualBible.geographyAndFloorPlan,
          ctx.visualBible.p06Dossier?.theaterArchitecture?.venueTitle,
          ctx.visualBible.p06Dossier?.theaterArchitecture?.architecturalConcept,
        ]
          .filter(Boolean)
          .join(' '),
      )
      const p06CamerasBlock =
        ctx.visualBible.p06Dossier?.cameraMap?.perspectives?.length
          ? ctx.visualBible.p06Dossier.cameraMap.perspectives
              .map(
                (cam) =>
                  `- ${cam.cameraId} (${cam.label} · ${cam.shotScale}): pos=${cam.cameraPositionInTheater} | optica=${cam.opticalFeelAndFraming} | uso=${cam.eligibleUsage}`,
              )
              .join('\n')
          : ''
      const p06BacklineNote = ctx.visualBible.p06Dossier?.stageSpatialMap?.drumKitAndBacklinePosition?.trim() || ''

      const sliceSegmentsPayload = slice
        .map((s) => {
          const effectiveSuggestion = preAssignedCategories?.get(s.segmentIndex) ?? s.suggestedCategory
          const lockCategory = Boolean(preAssignedCategories || activeCoverageMap)
          const lockTag = lockCategory ? ` | CATEGORIA_OBRIGATORIA=${effectiveSuggestion}` : ''
          const perfTag = s.coveragePerfId
            ? ` | perfId=${s.coveragePerfId}${s.coverageLabel ? ` ("${s.coverageLabel}")` : ''} | delivery=${s.coverageDeliveryMode ?? s.intervalClass} | workflow=${s.coverageWorkflowPreset ?? normalizeLtxVersion(ctx.run.lipsyncWorkflowPreset)}`
            : ''
          const covDetails = s.coveragePerfId
            ? [
                s.coverageParticipants?.length ? `participantesMapa=[${s.coverageParticipants.join(', ')}]` : '',
                s.coverageInstruments?.length ? `instrumentosMapa=[${s.coverageInstruments.join(', ')}]` : '',
                s.coverageCameraDirection ? `cameraMapa="${clampStr(s.coverageCameraDirection, 180)}"` : '',
                s.coverageFramingAndPerspective ? `enquadramentoMapa="${clampStr(s.coverageFramingAndPerspective, 180)}"` : '',
                s.coverageStagingAndAudience ? `palcoPlateiaMapa="${clampStr(s.coverageStagingAndAudience, 180)}"` : '',
                s.coverageJustification ? `intencaoMapa="${clampStr(s.coverageJustification, 180)}"` : '',
                s.coverageNeedsHumanReview && s.coverageReviewReason
                  ? `alertaRevisao="${clampStr(s.coverageReviewReason, 160)}"`
                  : '',
              ]
                .filter(Boolean)
                .join(' | ')
            : ''
          return `[Seg #${s.segmentIndex}]${perfTag} edit=${s.editStartSec.toFixed(2)}s->${s.editEndSec.toFixed(2)}s (${s.editDurationSec.toFixed(2)}s) | gen=${s.genStartSec.toFixed(2)}s->${s.genEndSec.toFixed(2)}s (syncOffset=${s.syncOffsetSec.toFixed(2)}s) | sugestao=${effectiveSuggestion}${lockTag} | atividade vocal=${s.hasVocalActivity ? s.intervalClass : s.knownInstrumental ? 'instrumental' : 'indeterminada'} | letra=${s.lyricExcerpt ? `"${clampStr(s.lyricExcerpt, 160)}"` : '(sem letra alinhada)'}${covDetails ? `\n   Detalhes Mapa P05: ${covDetails}` : ''}`
        })
        .join('\n')

      const prevContinuityNotes =
        rawPlannedList.length > 0
          ? rawPlannedList
              .slice(-2)
              .map(
                (p) =>
                  `- Seg #${p.segmentIndex}: cat=${p.category} | framing="${p.framing}" | angulo="${p.cameraAngle}" | lente="${p.focalLength}" | intensidade=${p.emotionalIntensity}`,
              )
              .join('\n')
          : '(Primeiro ato do videoclipe)'

      const userArchDirectiveBlock = buildMandatoryUserCreativeDirectiveBlock(
        ctx.run.userCreativeNotes,
        'storyboard_arch',
      )
      const reviewedCuts = (ctx.track.cuts ?? []).flatMap((cut) =>
        cut.reviewedChoice && cut.start < lastSeg.editEndSec && cut.end > firstSeg.editStartSec
          ? [`- ${cut.start.toFixed(2)}–${cut.end.toFixed(2)} s: ${MUSIC_STRUCTURE_CHOICE_LABELS[cut.reviewedChoice]}`]
          : [],
      )

      const archPrompt = [
        'Você coordena o colegiado de especialistas da ETAPA 5 (P07) do Atlas AI Studio (Direção Cinematográfica, Direção de Fotografia, Direção de Performance Musical, Continuidade Visual, Planejamento Narrativo e Edição Audiovisual).',
        `Construa a arquitetura cinematográfica ORIGINAL do ATO ${ab + 1}/${totalArchBatches} (segmentos #${firstSeg.segmentIndex} a #${lastSeg.segmentIndex} de ${backbone.length}), sem pular nenhum segmentIndex e sem criar templates repetitivos.`,
        '',
        ...(userArchDirectiveBlock ? [userArchDirectiveBlock, ''] : []),
        ...(reviewedCuts.length ? ['=== COBERTURA CONFIRMADA PELO USUÁRIO ===', ...reviewedCuts, ''] : []),
        `=== PRODUÇÃO ===`,
        `Música: "${ctx.projectName}" | Duração Master: ${masterDurationSec.toFixed(2)}s | Idioma: ${ctx.run.language || 'pt-BR'} | Formato: ${ctx.approvedConcept.format} | Aspecto: ${ctx.run.aspectRatio} | Motor LTX: ${normalizeLtxVersion(ctx.run.lipsyncWorkflowPreset)} (${ctx.run.lipsyncWorkflowPreset || 'ltx-2.3-hq-a'})`,
        activeCoverageMap
          ? `MODO MAPA DE COBERTURA P05 v${activeCoverageMap.version} (Editor com IA): estes ${backbone.length} segmentos são EXCLUSIVAMENTE as unidades de performance obrigatórias iniciais (VOCAL_PERFORMANCE ou INSTRUMENTAL_PERFORMANCE). PROIBIDO classificar qualquer segmento deste lote como NARRATIVE_BROLL — as ${activeCoverageMap.editorialReservations.length} reservas editoriais já estão separadas para o Editor com IA na P11/P12.`
          : '',
        activeCoverageMap
          ? 'HIERARQUIA DE CONTINUIDADE P06 > P05: a Bíblia Visual v2 aprovada (figurinos finais de Daniel e banda, bateria de Felipe no piso escuro sobre tapete plano SEM praticável elevado, posicionamento aprovado V1 dos 6 artistas, guarda-corpos dourados escovados e teatro em ferradura com 3 painéis de carvalho fumado e ar limpo) PREVALECE sobre menções preliminares de cor/estrado do Mapa P05; o Mapa P05 governa as janelas temporais, perfId, deliveryMode (spoken/sung/instrumental), intenção dramática e direção de câmera.'
          : '',
        distributionTargets
          ? `Meta de distribuição personalizada POR QUANTIDADE DE CENAS (total=${distributionTargets.totalScenes} cenas): ${distributionTargets.requestedComfyPercent}% ComfyUI (${distributionTargets.plannedComfyScenes} cenas entre VOCAL_PERFORMANCE e INSTRUMENTAL_PERFORMANCE) × ${distributionTargets.requestedBrollPercent}% B-roll (${distributionTargets.plannedBrollScenes} cenas NARRATIVE_BROLL). NUNCA force canto em trechos instrumentais para atingir percentuais.`
          : '',
        `Artista principal: ${singerName}`,
        distinctiveMarks.length > 0 ? `Marcas físicas/tatuagens permanentes (NUNCA espelhar): ${distinctiveMarks.join('; ')}` : '',
        bandMembersSummary ? `Músicos oficiais cadastrados na BandSheet (proibido inventar músicos extras):\n${bandMembersSummary}` : 'Formação solo (sem banda cadastrada).',
        '',
        `=== CONCEITO APROVADO ===`,
        `Título: ${ctx.approvedConcept.title}`,
        `Roteiro: ${clampStr(ctx.approvedConcept.summaryScript, 650)}`,
        `Linguagem cinematográfica: ${clampStr(ctx.approvedConcept.cinematographyLanguage, 400)}`,
        `Movimentação do artista: ${clampStr(ctx.approvedConcept.artistMovementDirection, 350)}`,
        `Estratégia de edição: ${clampStr(ctx.approvedConcept.editingStrategy, 350)}`,
        '',
        cinematographicBlueprint ? cinematographicBlueprint.promptDirectiveBlock : '',
        '',
        stageSpatialMap.enabled ? stageSpatialMap.continuityDirective : '',
        stageSpatialMap.enabled ? '' : '',
        `=== BÍBLIA VISUAL APROVADA (v${ctx.visualBible.version}) ===`,
        `Conceito Visual: ${clampStr(ctx.visualBible.visualConceptSummary ?? '', 500)}`,
        `Planta espacial e geografia: ${clampStr(ctx.visualBible.geographyAndFloorPlan, 550)}`,
        `Paleta e materiais: ${(ctx.visualBible.materialsAndPalette ?? []).join(' | ')}`,
        `Iluminação: ${clampStr(ctx.visualBible.lightingDirection, 450)}`,
        `Ópticas e enquadramentos plausíveis: ${(ctx.visualBible.plausibleOpticsAndFramings ?? []).join(' | ')}`,
        `Figurinos aprovados por função: ${JSON.stringify(ctx.visualBible.wardrobeByRole ?? {})}`,
        `Microfone aprovado: ${clampStr(ctx.visualBible.microphoneSpec ?? '', 300)}`,
        `Posições espaciais no palco/ambiente: ${clampStr(ctx.visualBible.stagePositionsRule, 450)}`,
        p06BacklineNote ? `Backline e bateria aprovados: ${p06BacklineNote}` : '',
        p06CamerasBlock ? `Câmeras planejadas na Bíblia Visual:\n${p06CamerasBlock}` : '',
        `Regras de câmera e continuidade: ${(ctx.visualBible.cameraRules ?? []).concat(ctx.visualBible.continuityRules ?? []).join(' | ')}`,
        '',
        `=== INVENTÁRIO REAL DE REFERÊNCIAS VISUAIS APROVADAS E DISPONÍVEIS (USE SOMENTE ESTES refId) ===`,
        inv.text,
        '',
        `=== CONTINUIDADE DO ATO ANTERIOR (VARIE ÓPTICA/ENQUADRAMENTO EM RELAÇÃO A ESTES PLANOS) ===`,
        prevContinuityNotes,
        '',
        `=== SEGMENTOS DESTE ATO ${ab + 1}/${totalArchBatches} (OBRIGATÓRIO RETORNAR EXATAMENTE ESTES ${slice.length} SEGMENTOS) ===`,
        sliceSegmentsPayload,
        '',
        '=== REGRAS OBRIGATÓRIAS INEGOCIÁVEIS ===',
        `1. Retorne EXATAMENTE ${slice.length} objetos em "scenes", um para cada segmentIndex de #${firstSeg.segmentIndex} até #${lastSeg.segmentIndex} em ordem crescente.`,
        'Em qualquer performance cujo ambiente aprovado tenha palco, separe posição física do artista e posição da câmera: cantor e todos os músicos ficam SOBRE o piso real do palco, dentro das bordas e no nível aprovado; nunca na área da plateia com palco ao fundo. Respeite as posições aprovadas em solos, closes, planos laterais ou abertos; especifique a zona do palco em spatialPosition. Em estúdio ou ambiente sem palco, respeite o piso e a zona de performance reais. B-roll narrativo mantém sua própria localização.',
        '2. Separação RIGOROSA e INEGOCIÁVEL em 3 categorias:',
        '   - VOCAL_PERFORMANCE (ComfyUI LTX-2.3 LipSync): cenas de cantor cantando ou falando (spoken/sung). Mantenha rosto e boca 100% visíveis; use Medium Shot (cintura para cima), Medium Close-Up (peito para cima) ou Close-Up emocional; PROIBIDO plano distante, corpo inteiro ou costas. NUNCA classifique cena de cantor cantando/falando como NARRATIVE_BROLL.',
        '   - INSTRUMENTAL_PERFORMANCE (ComfyUI LTX-2.3 Instrumental): cenas com músicos oficiais ou a banda executando seus instrumentos (EXCLUSIVAMENTE ComfyUI LTX-2.3 — PROIBIDO ABSOLUTO classificar cena de banda/músicos como NARRATIVE_BROLL ou enviar para Veo 3!). Inclui planos de músico específico (ex.: Caio Moreira no violão sunburst), close-ups de mãos/instrumentos, viradas da banda.',
        '   - NARRATIVE_BROLL (Google Flow Veo 3 — B-ROLL PURO): EXCLUSIVAMENTE cenas cinematográficas narrativas, ambientais ou de plateia SEM cantor cantando e SEM banda tocando (duração <= 8s). Quando o Mapa de Cobertura P05 (Editor com IA) estiver ativo, NÃO gere NARRATIVE_BROLL neste lote.',
        hasBandMembers
          ? `   - REGRA INEGOCIÁVEL DE ARTISTA COM BANDA CADASTRADA: (a) inclua OBRIGATORIAMENTE cenas INSTRUMENTAL_PERFORMANCE conforme o mapa; (b) NUNCA crie cena de vídeo com palco vazio ou instrumentos musicais parados sem alguém da banda tocando; (c) nas cenas VOCAL_PERFORMANCE com profundidade de palco/instrumentos, inclua ${inv.stageMasterId ? `\`${inv.stageMasterId}\`` : '`ref-plano-geral-palco`'} em \`referenceIds\` para manter os músicos oficiais tocando atrás do cantor na ordem lateral aprovada.`
          : '',
        isLiveShow
          ? isTheaterVenue
            ? '   - REGRA INEGOCIÁVEL DE SHOW AO VIVO EM TEATRO (`live_show`): preserve rigorosamente a arquitetura aprovada do teatro em ferradura (3 painéis de carvalho fumado com ar limpo, dois níveis de balcões dourados ocupados, poltronas vinho com plateia real sentada e iluminação quente de teatro). PROIBIDO transformar o teatro em estádio gospel, arena ou adicionar treliças/arquibancadas externas.'
            : '   - REGRA INEGOCIÁVEL DE SHOW AO VIVO / ESTÁDIO GOSPEL (`live_show`): PROIBIDO ABSOLUTO estádio vazio, arquibancadas desertas ou palco vazio! Todos os B-rolls (`NARRATIVE_BROLL`) de show ao vivo DEVEM retratar plateia real em adoração (mãos levantadas, rostos emocionados, multidão cantando/adorando, luzes na arquibancada) e iluminação real de show gospel (holofotes, refletores de treliça, contra-luz quente de palco, atmosfera autêntica de concerto ao vivo).'
          : '',
        preAssignedCategories || activeCoverageMap
          ? '   - CATEGORIA_OBRIGATORIA: respeite rigorosamente a categoria obrigatória de cada segmento (nunca altere uma unidade de performance do Mapa P05 para NARRATIVE_BROLL).'
          : '',
        '3. VARIEDADE CINEMATOGRÁFICA REAL: NUNCA repita consecutivamente o mesmo enquadramento + ângulo + distância focal entre cenas vocais! Alterne Medium Shot, Medium Close-Up, Close-Up emocional, ângulos frontais e 3/4 esquerdo/direito, lentes (35mm, 50mm, 85mm, 100mm macro), movimentos suaves de câmera, deslocamentos naturais do cantor no espaço aprovado e enquadramentos fiéis à progressão emocional (intimate → building → peak → reflective → resolution).',
        '4. CONTINUIDADE ESPACIAL RIGOROSA: mantenha cantor e músicos dentro do ambiente aprovado pela Bíblia Visual, respeitando suas posições na planta espacial. Não recrie o cenário a cada cena.',
        '5. Escreva os campos editoriais (musicalSection, spatialPosition, framing, cameraAngle, focalLength, cameraMotion, bodyMotion, emotionalExpression, lighting, editorialJustification, editorialTransitionNote) em português claro, objetivo e cinematográfico.',
        PERMANENT_ARTIST_IDENTITY_CONTINUITY_DIRECTIVE,
        PERMANENT_LIPSYNC_FRAMING_DIRECTIVE,
        PERMANENT_INSTRUMENTAL_LTX25_DIRECTIVE,
        PERMANENT_PHOTOREALISTIC_CLEAN_ATMOSPHERE_DIRECTIVE,
        '',
        'IMPORTANTE: NÃO invoque ferramentas, NÃO leia arquivos do disco e NÃO execute comandos. Todos os dados necessários já estão neste prompt — seja objetivo, cinematográfico e preciso e retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ]
        .filter(Boolean)
        .join('\n')

      const archStartedAt = Date.now()
      let archRaw: Record<string, unknown>
      try {
        archRaw = (
          await this.aiRouter.runStructuredStep({
            provider: stageDirector.provider,
            stageId: 'storyboard',
            model: stageDirector.model,
            effort: stageDirector.effort ?? 'low',
            schemaFile: `etapa5-storyboard-architecture-act-${ab + 1}.json`,
            schema: STORYBOARD_ARCHITECTURE_JSON_SCHEMA,
            prompt: archPrompt,
            invalidMessage: `Os especialistas não retornaram a arquitetura estruturada do storyboard (ato ${ab + 1}/${totalArchBatches}).`,
            timeoutMs: 180_000,
            printTimeout: '3m',
            trackLiveness: true,
            requestKey: `storyboard-arch:${ctx.run.id}:act-${ab + 1}/${totalArchBatches}`,
            signal: ctx.signal,
            inactivityTimeoutMs: 180_000,
            softStillRunningMs: 45_000,
            heartbeatIntervalMs: 20_000,
            maxWallClockMs: 12 * 60_000,
            maxResumeAttempts: 1,
            maxFreshRetries: 1,
            onStatus: (ev) => {
              if (ev.phase === 'still_processing' || ev.phase === 'recovering' || ev.phase === 'retrying') {
                emitProgress(
                  'storyboard_editorial_architecture',
                  `Ato ${ab + 1}/${totalArchBatches}: ${ev.message}`,
                  archPct,
                  [
                    'Direção Cinematográfica',
                    'Direção de Fotografia',
                    'Performance Musical',
                    'Continuidade Visual',
                    'Planejamento Narrativo',
                    'Edição Audiovisual',
                  ],
                  {
                    hasReliablePercent: hasPlannedPctBefore,
                    realPercent: realPlannedPctBefore,
                  },
                )
              }
            },
            validateResult: (data) => {
              const list = Array.isArray(data.scenes) ? data.scenes : []
              const validCount = list.filter(
                (item) =>
                  item &&
                typeof item === 'object' &&
                typeof (item as Record<string, unknown>).category === 'string' &&
                typeof (item as Record<string, unknown>).framing === 'string',
            ).length
            const minRequired = slice.length <= 1 ? 1 : Math.ceil(slice.length * 0.75)
            if (validCount < minRequired) {
              return {
                valid: false,
                reason: `Arquitetura do ato ${ab + 1}/${totalArchBatches} veio incompleta (${validCount}/${slice.length} cenas válidas).`,
                recoverable: true,
              }
            }
            return { valid: true }
          },
        })
        ).data
      } catch (err) {
        logger.error('ai_studio.storyboard.arch_batch_failed', {
          runId: ctx.run.id,
          act: `${ab + 1}/${totalArchBatches}`,
          segmentsRequested: slice.length,
          durationMs: Date.now() - archStartedAt,
          error: err instanceof Error ? err.message : String(err),
        })
        throw err
      }
      logger.info('ai_studio.storyboard.arch_batch_done', {
        runId: ctx.run.id,
        act: `${ab + 1}/${totalArchBatches}`,
        segmentsRequested: slice.length,
        durationMs: Date.now() - archStartedAt,
      })

      if (ab === 0 && typeof archRaw.editingStrategySummary === 'string' && archRaw.editingStrategySummary.trim()) {
        editingStrategySummary = clampStr(archRaw.editingStrategySummary, 1200)
      }
      const batchScenes = Array.isArray(archRaw.scenes)
        ? (archRaw.scenes as Array<Record<string, unknown>>)
        : []
      rawPlannedList.push(...batchScenes)
      plannedScenesCount = Math.min(
        totalScenesCount,
        Math.max(plannedScenesCount + slice.length, rawPlannedList.length),
      )
      const realPlannedPctAfter =
        totalScenesCount > 0 ? Math.round((plannedScenesCount / totalScenesCount) * 100) : null
      emitProgress(
        'storyboard_editorial_architecture',
        `${plannedScenesCount} de ${totalScenesCount} cenas classificadas (ato ${ab + 1}/${totalArchBatches})...`,
        15 + Math.round(((ab + 1) / totalArchBatches) * 30),
        [
          'Direção Cinematográfica',
          'Direção de Fotografia',
          'Performance Musical',
          'Continuidade Visual',
          'Planejamento Narrativo',
          'Edição Audiovisual',
        ],
        {
          hasReliablePercent: realPlannedPctAfter != null,
          realPercent: realPlannedPctAfter,
        },
      )
    }

    plannedScenesCount = totalScenesCount
    emitProgress(
      'building_coverage',
      `Montando cobertura completa da música (${totalScenesCount} cenas sem lacunas temporais)...`,
      46,
      ['Edição Audiovisual', 'Continuidade Visual'],
      { hasReliablePercent: false, realPercent: null },
    )

    const bySegIdx = new Map<number, Record<string, unknown>>()
    rawPlannedList.forEach((item, idx) => {
      const segNum = Number(item.segmentIndex) || idx + 1
      if (!bySegIdx.has(segNum)) bySegIdx.set(segNum, item)
    })

    // Monta estrutura cronológica exata 1..N sobre o backbone (garantindo cobertura 100% sem lacunas)
    // Regra crítica: NUNCA sobrescreve uma cena planejada com cantor cantando ou banda tocando para NARRATIVE_BROLL.
    // Se uma cena rotulada como NARRATIVE_BROLL ainda contiver cantor cantando ou banda tocando, ela é promovida
    // automaticamente para VOCAL_PERFORMANCE ou INSTRUMENTAL_PERFORMANCE (ComfyUI LTX-2.3).
    let vSeq = 0
    let iSeq = 0
    let bSeq = 0
    const ltxPromptRecords = new Map<number, Record<string, unknown>>()
    const compileSceneLtxPrompt = (scene: StoryboardSceneSpec, raw: string) => {
      const dispatch = resolveLtxDispatchPrompt({
        scene: {
          ...scene,
          ltxPrompt: raw,
          attributes: {
            category: scene.category, musicalSection: scene.musicalSection, lyricExcerpt: scene.lyricExcerpt,
            participants: scene.participants, instruments: scene.instruments, emotionalIntensity: scene.emotionalIntensity,
            emotionalExpression: scene.emotionalExpression, cameraMotion: scene.cameraMotion, bodyMotion: scene.bodyMotion,
            framing: scene.framing, cameraAngle: scene.cameraAngle, focalLength: scene.focalLength, lighting: scene.lighting,
          },
        },
        workflowPreset: ctx.run.lipsyncWorkflowPreset,
        captions: ctx.track.captions,
        cuts: ctx.track.cuts,
      })
      scene.ltxPrompt = dispatch.prompt
      ltxPromptRecords.set(scene.sceneNumber, ltxPromptProvenance(dispatch))
    }
    const draftScenes: StoryboardSceneSpec[] = backbone.map((seg, idx) => {
      const planned = bySegIdx.get(seg.segmentIndex) ?? rawPlannedList[idx] ?? {}
      const rawCat = String(planned.category ?? preAssignedCategories?.get(seg.segmentIndex) ?? seg.suggestedCategory)
        .trim()
        .toUpperCase()
      const llmCat: StoryboardSceneCategory =
        rawCat === 'VOCAL_PERFORMANCE' ||
        rawCat === 'INSTRUMENTAL_PERFORMANCE' ||
        rawCat === 'NARRATIVE_BROLL'
          ? rawCat
          : preAssignedCategories?.get(seg.segmentIndex) ?? seg.suggestedCategory
      let category: StoryboardSceneCategory = llmCat
      // No modo Mapa Inteligente P05 (`editor_ai`), cada unidade do backbone é estritamente uma performance inicial;
      // nenhuma unidade pode ser rebaixada para NARRATIVE_BROLL (reservas editoriais pertencem ao Editor com IA na P11/P12).
      if (activeCoverageMap && seg.coveragePerfId && category === 'NARRATIVE_BROLL') {
        category = seg.suggestedCategory
      }

      const plannedParticipants = Array.isArray(planned.participants)
        ? planned.participants.map((p) => String(p).trim()).filter(Boolean)
        : []
      const plannedInstruments = Array.isArray(planned.instruments)
        ? planned.instruments.map((x) => String(x).trim()).filter(Boolean)
        : []
      const requestedRefIds = Array.isArray(planned.referenceIds)
        ? planned.referenceIds.map(String)
        : []

      // Guarda semântica inegociável: se uma cena marcada como NARRATIVE_BROLL retratar cantor cantando ou
      // músicos da banda tocando, jamais roteia para Google Flow Veo — promove imediatamente para ComfyUI LTX-2.3.
      if (category === 'NARRATIVE_BROLL') {
        const brollCheck = detectPerformanceContentInBroll(
          {
            musicalSection: String(planned.musicalSection ?? ''),
            lyricExcerpt: seg.lyricExcerpt,
            participants: plannedParticipants,
            instruments: plannedInstruments,
            referenceIds: requestedRefIds,
            framing: String(planned.framing ?? ''),
            bodyMotion: String(planned.bodyMotion ?? ''),
          },
          {
            singerName,
            bandMemberNames,
            referenceKindsById,
          },
        )
        if (brollCheck.misclassifiedAs !== 'none') {
          const promotedCategory: StoryboardSceneCategory =
            brollCheck.misclassifiedAs === 'VOCAL_PERFORMANCE'
              ? seg.knownInstrumental && hasBandMembers
                ? 'INSTRUMENTAL_PERFORMANCE'
                : 'VOCAL_PERFORMANCE'
              : hasBandMembers
                ? 'INSTRUMENTAL_PERFORMANCE'
                : seg.hasVocalActivity
                  ? 'VOCAL_PERFORMANCE'
                  : 'INSTRUMENTAL_PERFORMANCE'
          logger.warn('ai_studio.storyboard.broll_reclassified_to_comfy', {
            runId: ctx.run.id,
            segmentIndex: seg.segmentIndex,
            from: category,
            to: promotedCategory,
            reasons: brollCheck.reasons,
          })
          category = promotedCategory
        }
      }

      // Invariante: se não houver banda cadastrada nem referências de banda, não inventar INSTRUMENTAL_PERFORMANCE
      if (category === 'INSTRUMENTAL_PERFORMANCE' && !hasBandMembers) {
        category = seg.hasVocalActivity ? 'VOCAL_PERFORMANCE' : 'NARRATIVE_BROLL'
      }
      // A ausência de legendas não invalida uma cena vocal. Só um instrumental confirmado muda a classificação.
      if (category === 'VOCAL_PERFORMANCE' && seg.knownInstrumental) {
        category = hasBandMembers ? 'INSTRUMENTAL_PERFORMANCE' : 'NARRATIVE_BROLL'
      }
      // Veo 3 suporta até 8s: se um segmento > 8.2s for marcado como B-roll, roteia para ComfyUI (exceto 100% B-roll)
      if (
        category === 'NARRATIVE_BROLL' &&
        seg.editDurationSec > 8.2 &&
        (requestedDistribution?.comfyPercent ?? 80) > 0
      ) {
        category = seg.hasVocalActivity
          ? 'VOCAL_PERFORMANCE'
          : hasBandMembers
            ? 'INSTRUMENTAL_PERFORMANCE'
            : 'NARRATIVE_BROLL'
      }

      const videoEngine = engineForStoryboardCategory(category)
      const sceneKind: 'vocal_lipsync' | 'broll' = category === 'NARRATIVE_BROLL' ? 'broll' : 'vocal_lipsync'
      const requiresLipSync = category === 'VOCAL_PERFORMANCE'
      const sceneId =
        category === 'VOCAL_PERFORMANCE'
          ? `V${String((vSeq += 1)).padStart(2, '0')}`
          : category === 'INSTRUMENTAL_PERFORMANCE'
            ? `I${String((iSeq += 1)).padStart(2, '0')}`
            : `B${String((bSeq += 1)).padStart(2, '0')}`

      // Recalcula janela de geração conforme categoria efetiva (B-roll Veo respeita 4..8s; LTX respeita catálogo 4..24s/30s sem esticar edição)
      const ltxWindow =
        category === 'NARRATIVE_BROLL'
          ? null
          : activeCoverageMap && seg.coveragePerfId
            ? {
                genStartSec: seg.genStartSec,
                genEndSec: seg.genEndSec,
                syncOffsetSec: seg.syncOffsetSec,
              }
            : computeLtxAcousticWindow(
                seg.editStartSec,
                seg.editEndSec,
                masterDurationSec,
                ctx.run.lipsyncWorkflowPreset,
                ctx.run.productionConfig?.lipsyncCutDuration,
              )
      const genStartSec = ltxWindow ? ltxWindow.genStartSec : seg.editStartSec
      const genEndSec = ltxWindow ? ltxWindow.genEndSec : seg.editEndSec
      const generationDurationSec = roundTime(Math.max(0.5, genEndSec - genStartSec), 3)
      const syncOffsetSec = ltxWindow ? ltxWindow.syncOffsetSec : 0

      const { referenceIds, referenceLabels } = normalizeSceneReferenceIds(
        requestedRefIds,
        category,
        inv,
        idx,
        { hasBandMembers, isLiveShow, participants: plannedParticipants, bandMemberNames },
      )

      const rawIntensity = String(planned.emotionalIntensity ?? 'building').trim().toLowerCase()
      const emotionalIntensity: StoryboardEmotionalIntensity =
        rawIntensity === 'intimate' ||
        rawIntensity === 'building' ||
        rawIntensity === 'peak' ||
        rawIntensity === 'reflective' ||
        rawIntensity === 'resolution'
          ? rawIntensity
          : 'building'

      const fallbackFraming =
        category === 'VOCAL_PERFORMANCE'
          ? idx % 3 === 0
            ? 'Medium Close-Up (peito para cima)'
            : idx % 3 === 1
              ? 'Medium Shot (cintura para cima)'
              : 'Close-Up emocional (ombros e rosto)'
          : category === 'INSTRUMENTAL_PERFORMANCE'
            ? 'Medium Shot focado no músico e mãos no instrumento'
            : 'Plano cinematográfico realista de ambiente, arquitetura e detalhes'

      const fallbackAngle =
        idx % 3 === 0 ? 'Frontal sutil (0°)' : idx % 3 === 1 ? '3/4 esquerda (+25°)' : '3/4 direita (-25°)'
      const fallbackLens =
        category === 'VOCAL_PERFORMANCE'
          ? idx % 2 === 0
            ? '85mm prime f/1.8'
            : '50mm prime f/2.0'
          : category === 'INSTRUMENTAL_PERFORMANCE'
            ? '50mm prime f/2.0'
            : '35mm prime f/2.2'

      return {
        sceneId,
        sceneNumber: idx + 1,
        category,
        videoEngine,
        sceneKind,
        intervalClass: category === 'VOCAL_PERFORMANCE'
          ? (seg.intervalClass === 'instrumental' ? 'lead_vocal' : seg.intervalClass)
          : 'instrumental',
        requiresLipSync,
        editStartSec: seg.editStartSec,
        editEndSec: seg.editEndSec,
        editDurationSec: seg.editDurationSec,
        genStartSec,
        genEndSec,
        generationDurationSec,
        syncOffsetSec,
        audioWindowLabel: formatAudioWindowLabel(genStartSec, genEndSec, syncOffsetSec),
        musicalSection: clampStr(planned.musicalSection || `Bloco ${idx + 1}`, 80),
        emotionalIntensity,
        lyricExcerpt: seg.lyricExcerpt,
        participants:
          category === 'NARRATIVE_BROLL'
            ? []
            : plannedParticipants.length > 0
              ? plannedParticipants
              : category === 'VOCAL_PERFORMANCE'
                ? [singerName]
                : [],
        instruments:
          category === 'NARRATIVE_BROLL'
            ? []
            : plannedInstruments,
        referenceIds,
        referenceLabels,
        spatialPosition: clampStr(
          planned.spatialPosition || ctx.visualBible.stagePositionsRule,
          240,
        ),
        framing: clampStr(planned.framing || fallbackFraming, 140),
        cameraAngle: clampStr(planned.cameraAngle || fallbackAngle, 120),
        focalLength: clampStr(planned.focalLength || fallbackLens, 80),
        cameraMotion: clampStr(
          planned.cameraMotion || 'Movimento sutil e estável de câmera em tripé/dolly suave',
          220,
        ),
        bodyMotion: clampStr(
          planned.bodyMotion ||
            (category === 'VOCAL_PERFORMANCE'
              ? 'Respiração natural, leve balanço orgânico de ombros e expressão vocal sincera'
              : category === 'INSTRUMENTAL_PERFORMANCE'
                ? 'Movimentação rítmica natural de braços, punhos e dedos sobre o instrumento'
                : 'Movimento natural e fisicamente plausível coerente com o ambiente real da cena'),
          260,
        ),
        emotionalExpression: clampStr(planned.emotionalExpression || 'Entrega emotiva contida e sincera', 200),
        lighting: clampStr(planned.lighting || ctx.visualBible.lightingDirection, 260),
        flowPrompt: '',
        ltxPrompt: '',
        veoPrompt: '',
        qcCriteria: [],
        editorialJustification: clampStr(
          planned.editorialJustification ||
            `Sustenta a progressão musical em ${seg.editStartSec.toFixed(1)}s–${seg.editEndSec.toFixed(1)}s mantendo ritmo e continuidade.`,
          360,
        ),
        editorialTransitionNote: planned.editorialTransitionNote
          ? clampStr(planned.editorialTransitionNote, 220)
          : undefined,
        ...(seg.coveragePerfId ? { coveragePerfId: seg.coveragePerfId } : {}),
        ...(seg.coverageDeliveryMode ? { coverageDeliveryMode: seg.coverageDeliveryMode } : {}),
        ...(seg.coverageWorkflowPreset ? { workflowPreset: seg.coverageWorkflowPreset } : {}),
        ...(seg.coverageInjectedDurationSec != null ? { workflowInjectedDurationSec: seg.coverageInjectedDurationSec } : {}),
        ...(seg.coverageComputedFrames != null ? { workflowComputedFrames: seg.coverageComputedFrames } : {}),
        ...(seg.coverageNeedsHumanReview ? { needsHumanReview: true } : {}),
        ...(seg.coverageReviewReason ? { reviewReason: seg.coverageReviewReason } : {}),
      }
    })

    // Garantia determinística pós-arquitetura: quando o artista possui banda oficial cadastrada e o modo permite ComfyUI,
    // o clipe NUNCA pode sair com 0 cenas INSTRUMENTAL_PERFORMANCE (mesmo que o LLM tenha ignorado a sugestão).
    if (
      hasBandMembers &&
      (requestedDistribution?.comfyPercent ?? 80) > 0 &&
      draftScenes.length >= 4 &&
      !draftScenes.some((s) => s.category === 'INSTRUMENTAL_PERFORMANCE')
    ) {
      const minBandScenes = Math.max(1, Math.min(3, Math.round(draftScenes.length * 0.12)))
      const instrumentalSegIndices = backbone
        .map((seg, idx) => ({ seg, idx }))
        .filter(({ seg }) => !seg.hasVocalActivity || seg.knownInstrumental)
        .map(({ idx }) => idx)
      const candidateIndices: number[] = [...instrumentalSegIndices]
      if (candidateIndices.length < minBandScenes) {
        const comfyNonEdge = draftScenes
          .map((sc, idx) => ({ sc, idx }))
          .filter(({ sc, idx }) => idx > 0 && idx < draftScenes.length - 1 && sc.category === 'VOCAL_PERFORMANCE')
          .map(({ idx }) => idx)
        const step = Math.max(1, Math.floor(comfyNonEdge.length / (minBandScenes + 1)))
        for (let k = step; k < comfyNonEdge.length && candidateIndices.length < minBandScenes; k += step) {
          const pick = comfyNonEdge[k]!
          if (!candidateIndices.includes(pick)) candidateIndices.push(pick)
        }
      }
      const chosenIndices = candidateIndices.slice(0, minBandScenes)
      if (chosenIndices.length > 0) {
        const officialBandInstruments = (ctx.artistProfile?.bandMembers ?? [])
          .map((m) => (m.officialInstrument || m.instrument || '').trim())
          .filter(Boolean)
        for (const promoteIdx of chosenIndices) {
          const sc = draftScenes[promoteIdx]!
          sc.category = 'INSTRUMENTAL_PERFORMANCE'
          sc.videoEngine = 'comfy_ltx25'
          sc.sceneKind = 'vocal_lipsync'
          sc.requiresLipSync = false
          sc.intervalClass = 'instrumental'
          const win = computeLtxAcousticWindow(
            sc.editStartSec,
            sc.editEndSec,
            masterDurationSec,
            ctx.run.lipsyncWorkflowPreset,
            ctx.run.productionConfig?.lipsyncCutDuration,
          )
          sc.genStartSec = win.genStartSec
          sc.genEndSec = win.genEndSec
          sc.generationDurationSec = roundTime(Math.max(0.5, win.genEndSec - win.genStartSec), 3)
          sc.syncOffsetSec = win.syncOffsetSec
          sc.audioWindowLabel = formatAudioWindowLabel(win.genStartSec, win.genEndSec, win.syncOffsetSec)
          const normRefs = normalizeSceneReferenceIds([], 'INSTRUMENTAL_PERFORMANCE', inv, promoteIdx, {
            hasBandMembers,
            isLiveShow,
          })
          sc.referenceIds = normRefs.referenceIds
          sc.referenceLabels = normRefs.referenceLabels
          sc.participants = bandMemberNames.length > 0 ? bandMemberNames.slice(0, 4) : ['Banda Oficial']
          sc.instruments = officialBandInstruments.length > 0 ? officialBandInstruments.slice(0, 4) : ['Instrumentos da banda']
          sc.framing = 'Medium Shot dinâmico da banda oficial executando seus instrumentos no palco'
          sc.bodyMotion = 'Execução rítmica autêntica de mãos, braços e dedos dos músicos nos instrumentos oficiais'
          sc.veoPrompt = ''
        }
        let vR = 0
        let iR = 0
        let bR = 0
        for (const sc of draftScenes) {
          sc.sceneId =
            sc.category === 'VOCAL_PERFORMANCE'
              ? `V${String((vR += 1)).padStart(2, '0')}`
              : sc.category === 'INSTRUMENTAL_PERFORMANCE'
                ? `I${String((iR += 1)).padStart(2, '0')}`
                : `B${String((bR += 1)).padStart(2, '0')}`
        }
      }
    }

    // 3. Engenharia de Prompts em lotes controlados (Google Flow + LTX-2.5 + Veo 3) com concorrência 2 segura
    totalScenesCount = draftScenes.length
    plannedScenesCount = draftScenes.length
    totalPromptsCount = draftScenes.length
    const batchSize = 8
    const totalBatches = Math.ceil(draftScenes.length / batchSize)
    let completedPromptBatches = 0

    const runPromptBatch = async (b: number) => {
      const startIdx = b * batchSize
      const slice = draftScenes.slice(startIdx, startIdx + batchSize)
      const pct = 48 + Math.round(((completedPromptBatches + 0.5) / totalBatches) * 38)
      const hasPromptPctBefore = generatedPromptsCount > 0 && totalPromptsCount > 0
      const realPromptPctBefore = hasPromptPctBefore
        ? Math.round((generatedPromptsCount / totalPromptsCount) * 100)
        : null
      emitProgress(
        'storyboard_prompts',
        `Gerando prompts sincronizados (lote ${b + 1}/${totalBatches} · cenas ${slice[0]!.sceneId}–${slice[slice.length - 1]!.sceneId})...`,
        Math.min(86, pct),
        ['Engenharia de Prompts', 'Direção de Fotografia', 'Continuidade Visual'],
        {
          hasReliablePercent: hasPromptPctBefore,
          realPercent: realPromptPctBefore,
        },
      )

      const effectiveSceneImageModel =
        ctx.run.productionConfig?.sceneImageModel?.trim() ||
        ctx.run.imageModel?.trim() ||
        'Nano Banana Pro'
      const effectiveLtxLabel = normalizeLtxVersion(ctx.run.lipsyncWorkflowPreset)
      const isTheaterPromptVenue = isIndoorTheaterConcertVenue(
        [
          ctx.approvedConcept.title,
          ctx.approvedConcept.artisticConcept,
          ctx.visualBible.visualConceptSummary,
          ctx.visualBible.geographyAndFloorPlan,
          ctx.visualBible.p06Dossier?.theaterArchitecture?.venueTitle,
        ]
          .filter(Boolean)
          .join(' '),
      )
      const p06BacklinePromptNote =
        ctx.visualBible.p06Dossier?.stageSpatialMap?.drumKitAndBacklinePosition?.trim() || ''

      const batchBrief = slice
        .map((s) =>
          [
            `sceneId="${s.sceneId}" (#${s.sceneNumber})${s.coveragePerfId ? ` [Mapa P05: ${s.coveragePerfId} · delivery=${s.coverageDeliveryMode ?? s.intervalClass} · workflow=${s.workflowPreset ?? effectiveLtxLabel}]` : ''} | category=${s.category} | motor=${s.videoEngine} | edit=${s.editStartSec.toFixed(2)}s->${s.editEndSec.toFixed(2)}s (${s.editDurationSec.toFixed(2)}s) | gen=${s.generationDurationSec.toFixed(2)}s`,
            `  secao="${s.musicalSection}" | intensidade=${s.emotionalIntensity} | participantes=[${s.participants.join(', ')}] | instrumentos=[${s.instruments.join(', ')}]`,
            `  referencias=[${s.referenceIds.map((id, k) => {
              const node = inv.byId.get(id)
              const tag = node?.bracketTag ? ` alias=${node.bracketTag}` : ''
              return `${id}${tag} (${s.referenceLabels[k]})`
            }).join('; ')}]`,
            `  posicao="${s.spatialPosition}" | framing="${s.framing}" | angulo="${s.cameraAngle}" | lente="${s.focalLength}"`,
            `  cameraMotion="${s.cameraMotion}" | bodyMotion="${s.bodyMotion}" | expressao="${s.emotionalExpression}" | luz="${s.lighting}"`,
            `  justificativaEditorial="${s.editorialJustification}"`,
          ].join('\n'),
        )
        .join('\n\n')

      const userPromptDirectiveBlock = buildMandatoryUserCreativeDirectiveBlock(
        ctx.run.userCreativeNotes,
        'storyboard_prompts',
      )

      const promptStep = [
        'Você é o Especialista em Engenharia de Prompts Cinematográficos da ETAPA 5 (P07) do Atlas AI Studio.',
        `Redija prompts profissionais, detalhados e ÚNICOS em INGLÊS para o lote ${b + 1}/${totalBatches} de cenas abaixo, sem frases genéricas ou repetitivas.`,
        '',
        ...(userPromptDirectiveBlock ? [userPromptDirectiveBlock, ''] : []),
        `=== CONTEXTO DA BÍBLIA VISUAL APROVADA (v${ctx.visualBible.version} — MANTENHA CONTINUIDADE 100% FIEL) ===`,
        `Cenário: ${clampStr(ctx.visualBible.geographyAndFloorPlan, 550)}`,
        `Iluminação: ${clampStr(ctx.visualBible.lightingDirection, 450)}`,
        `Figurinos aprovados: ${JSON.stringify(ctx.visualBible.wardrobeByRole ?? {})}`,
        `Microfone aprovado: ${clampStr(ctx.visualBible.microphoneSpec ?? '', 300)}`,
        p06BacklinePromptNote ? `Backline e bateria aprovados: ${p06BacklinePromptNote}` : '',
        distinctiveMarks.length > 0 ? `Marcas permanentes (preservar sem espelhar): ${distinctiveMarks.join('; ')}` : '',
        `Modelo de imagem Google Flow: ${effectiveSceneImageModel}`,
        `Motor de animação performance: ComfyUI ${effectiveLtxLabel} (${ctx.run.lipsyncWorkflowPreset || 'ltx-2.3-hq-a'})`,
        `Modalidade Veo 3 selecionada na conta: ${brollModelLabel}`,
        '',
        '=== REGRAS RÍGIDAS POR MOTOR ===',
        '1. flowPrompt (OBRIGATÓRIO em TODAS as cenas — frame inicial em inglês para Google Flow):',
        '   - Descreva uma fotografia cinematográfica 35mm fotorrealista natural preservando rigorosamente a identidade física, figurino aprovado da Bíblia Visual, cenário da Bíblia Visual, microfone, posição espacial e ATMOSFERA LIMPA (sem floating particles, airborne dust, dust motes, sparkles, glowing embers, added haze, artificial fog ou exaggerated volumetric light beams — salvo fenômeno natural real previsto no conceito).',
        '   - CITE EXPLICITAMENTE os aliases reais em colchetes `[alias]` das referências vinculadas desta cena (ex.: `[DANIEL_LOOK]`, `[DANIEL_ANGULOS]`, `[TEATRO_FRONTAL]`, `[PALCO_COMPLETO]`, `[CAIO_LOOK]`), sem inventar aliases inexistentes e sem depender apenas do nome textual do artista.',
        '   - Quando houver palco aprovado, explicite que todos os artistas de performance estão sobre o piso real do palco, dentro das bordas e no nível correto em relação à plateia. A câmera pode estar na plateia; o artista não. Em close, preserve a composição sem exigir o piso visível. Não introduza palco em cenas sem palco ou artistas em B-roll puro.',
        '   - NÃO use negative prompt (proibido "negative prompt", "--no").',
        '   - Em VOCAL_PERFORMANCE: explicite Medium Close-Up (chest-up), Medium Shot (waist-up) ou Close-Up com rosto e boca claramente visíveis e microfone posicionado sem obstruir a boca.' +
          (hasBandMembers
            ? ` Como o artista possui banda oficial, quando o ângulo revelar o palco ao fundo, cite explicitamente o alias da referência de palco/banda vinculada com os músicos oficiais tocando ativamente em suas posições aprovadas (PROIBIDO instrumentos parados ou palco vazio no fundo${isTheaterPromptVenue ? '; preservar rigorosamente o teatro em ferradura com 3 painéis de carvalho fumado, ar limpo e bateria sobre tapete plano sem praticável elevado — NUNCA descrever estádio ou treliças' : ''}).`
            : ''),
        '   - Em NARRATIVE_BROLL: descreva EXCLUSIVAMENTE B-roll live-action cinematográfico puro ' +
          (isLiveShow
            ? isTheaterPromptVenue
              ? '(EM SHOW AO VIVO EM TEATRO: plateia real sentada nas poltronas vinho e balcões dourados do teatro sob luz quente naturalista — PROIBIDO estádio/arena/palco vazio!)'
              : '(EM SHOW AO VIVO / ESTÁDIO GOSPEL: plateia real adorando com mãos levantadas, rostos emocionados, luzes na arquibancada e iluminação real de show gospel com holofotes e refletores de palco — PROIBIDO ABSOLUTO estádio vazio, arquibancada vazia ou palco vazio!)'
            : '(arquitetura externa, paisagem, iluminação natural motivada, natureza, objetos simbólicos fora do palco — PROIBIDO ABSOLUTO mostrar palco vazio ou bateria/piano/órgão/instrumentos sem músicos tocando!)') +
          ` com ar limpo e fotografia realista, SEM mostrar o cantor cantando e SEM mostrar músicos da banda tocando instrumentos (esses pertencem exclusivamente ao ComfyUI ${effectiveLtxLabel}).`,
        '2. ltxPrompt (OBRIGATÓRIO em VOCAL_PERFORMANCE e INSTRUMENTAL_PERFORMANCE; OBRIGATORIAMENTE string vazia "" em NARRATIVE_BROLL):',
        '   - Parágrafo cinematográfico detalhado em INGLÊS cobrindo os 7 eixos: (1) cenário real da Bíblia Visual, (2) figurino aprovado, (3) iluminação naturalista com temperaturas de cor e atmosfera limpa, (4) expressão vocal/respiração/boca clara em VOCAL_PERFORMANCE (distinguindo fala natural em trechos spoken vs canto em trechos sung) OU biomecânica detalhada de mãos/dedos/braços/punhos/interação física com o instrumento + boca naturalmente fechada em INSTRUMENTAL_PERFORMANCE, (5) movimento corporal orgânico, (6) câmera estável e lente segura sem crash zoom/orbit/whip pan, (7) preservação fiel do rosto, barba, cabelo e tatuagens sem espelhamento.',
        '   - Em performance no palco, mantenha os artistas sobre o piso real do palco durante todo o movimento; a câmera pode mover-se, mas não transfira o artista para a plateia ou para outra plataforma.',
        '   - PROIBIDO colchetes [tag] e PROIBIDO transcrever trechos da letra da música dentro do ltxPrompt.',
        '3. veoPrompt (OBRIGATÓRIO em NARRATIVE_BROLL; OBRIGATORIAMENTE string vazia "" em VOCAL_PERFORMANCE e INSTRUMENTAL_PERFORMANCE):',
        '   - Prompt live-action cinematográfico realista em INGLÊS com ações visuais fisicamente plausíveis, atmosfera limpa e clara, iluminação consistente e continuidade com o ambiente da produção. PROIBIDO ABSOLUTO introduzir partículas flutuantes artificiais, poeira suspensa decorativa, brasas/faíscas soltas, névoa/fumaça artificial ou raios volumétricos exagerados (preservar apenas fenômenos naturais reais previstos na cena). PROIBIDO ABSOLUTO mostrar o cantor cantando, microfone vocal em uso ou músicos da banda tocando instrumentos.',
        '4. qcCriteria: 3 a 5 critérios objetivos em português específicos desta cena para aprovação visual posterior.',
        '',
        `=== CENAS DO LOTE ${b + 1}/${totalBatches} ===`,
        batchBrief,
        '',
        'IMPORTANTE: NÃO invoque ferramentas, NÃO leia arquivos do disco e NÃO execute comandos. Todos os dados necessários já estão neste prompt — seja objetivo, cinematográfico e preciso e retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ]
        .filter(Boolean)
        .join('\n')

      const promptBatchStartedAt = Date.now()
      let promptsRaw: Record<string, unknown>
      try {
        promptsRaw = (
          await this.aiRouter.runStructuredStep({
            provider: stageDirector.provider,
            stageId: 'storyboard',
            model: stageDirector.model,
            effort: stageDirector.effort ?? 'low',
            schemaFile: `etapa5-storyboard-prompts-batch-${b + 1}.json`,
            schema: STORYBOARD_PROMPTS_BATCH_JSON_SCHEMA,
            prompt: promptStep,
            invalidMessage: `Falha ao gerar prompts cinematográficos do lote ${b + 1}/${totalBatches}.`,
            timeoutMs: 180_000,
            printTimeout: '3m',
            trackLiveness: true,
            requestKey: `storyboard-prompts:${ctx.run.id}:batch-${b + 1}/${totalBatches}`,
            signal: ctx.signal,
            inactivityTimeoutMs: 180_000,
            softStillRunningMs: 45_000,
            heartbeatIntervalMs: 20_000,
            maxWallClockMs: 12 * 60_000,
            maxResumeAttempts: 1,
            maxFreshRetries: 1,
            onStatus: (ev) => {
              if (ev.phase === 'still_processing' || ev.phase === 'recovering' || ev.phase === 'retrying') {
                emitProgress(
                  'storyboard_prompts',
                  `Prompts lote ${b + 1}/${totalBatches}: ${ev.message}`,
                  Math.min(86, pct),
                  ['Engenharia de Prompts', 'Direção de Fotografia', 'Continuidade Visual'],
                  {
                    hasReliablePercent: hasPromptPctBefore,
                    realPercent: realPromptPctBefore,
                  },
                )
              }
            },
            validateResult: (data) => {
              const list = Array.isArray(data.prompts) ? data.prompts : []
              const validCount = list.filter(
                (item) =>
                  item &&
                  typeof item === 'object' &&
                  typeof (item as Record<string, unknown>).flowPrompt === 'string' &&
                  String((item as Record<string, unknown>).flowPrompt).trim().length > 0,
              ).length
              const minRequired = slice.length <= 1 ? 1 : Math.ceil(slice.length * 0.75)
              if (validCount < minRequired) {
                return {
                  valid: false,
                reason: `Lote de prompts ${b + 1}/${totalBatches} veio incompleto (${validCount}/${slice.length} prompts válidos).`,
                recoverable: true,
              }
            }
            return { valid: true }
          },
        })
        ).data
      } catch (err) {
        logger.error('ai_studio.storyboard.prompts_batch_failed', {
          runId: ctx.run.id,
          batch: `${b + 1}/${totalBatches}`,
          scenesRequested: slice.length,
          durationMs: Date.now() - promptBatchStartedAt,
          error: err instanceof Error ? err.message : String(err),
        })
        throw err
      }
      logger.info('ai_studio.storyboard.prompts_batch_done', {
        runId: ctx.run.id,
        batch: `${b + 1}/${totalBatches}`,
        scenesRequested: slice.length,
        durationMs: Date.now() - promptBatchStartedAt,
      })

      const returnedList = Array.isArray(promptsRaw.prompts)
        ? (promptsRaw.prompts as Array<Record<string, unknown>>)
        : []
      const bySceneId = new Map<string, Record<string, unknown>>()
      returnedList.forEach((p, idx) => {
        const sid = String(p.sceneId ?? slice[idx]?.sceneId ?? '').trim()
        if (sid) bySceneId.set(sid, p)
      })

      const storyboardRealismContext = [
        ctx.approvedConcept.title,
        ctx.approvedConcept.artisticConcept,
        ctx.approvedConcept.summaryScript,
        ctx.visualBible.visualConceptSummary,
        ctx.visualBible.geographyAndFloorPlan,
        ctx.visualBible.lightingDirection,
      ]
        .filter(Boolean)
        .join(' | ')

      for (const sc of slice) {
        const res = bySceneId.get(sc.sceneId)
        const rawFlow = withoutLtxLiteralLyric(String(res?.flowPrompt ?? ''), sc.lyricExcerpt).trim()
        const sceneContext = `${storyboardRealismContext} | ${sc.lighting} | ${sc.editorialJustification}`
        sc.flowPrompt = rawFlow
          ? applyGlobalImageRealismPolicy({
              prompt: rawFlow,
              artisticContext: sceneContext,
            }).prompt
          : ''
        const rawLtxPrompt =
          sc.category === 'NARRATIVE_BROLL'
            ? ''
            : String(res?.ltxPrompt ?? '').trim()
        sc.ltxPrompt = rawLtxPrompt
        const rawVeo =
          sc.category === 'NARRATIVE_BROLL'
            ? withoutLtxLiteralLyric(String(res?.veoPrompt ?? ''), sc.lyricExcerpt).trim()
            : ''
        sc.veoPrompt = rawVeo
          ? applyGlobalVeo3RealismPolicy({
              prompt: rawVeo,
              artisticContext: sceneContext,
            }).prompt
          : ''
        // Aplica guardas de banda/plateia ANTES de compilar o ltxPrompt (passagem única, sem duplicação OBS-P07-LTX-COMPACT-01)
        enforceBandAndLiveShowScenePrompts(sc, {
          hasBandMembers,
          isLiveShow,
          inv,
          artisticContext: sceneContext,
        })
        if (sc.category !== 'NARRATIVE_BROLL') {
          compileSceneLtxPrompt(sc, sc.ltxPrompt)
        } else {
          sc.ltxPrompt = ''
        }
        sc.qcCriteria = Array.isArray(res?.qcCriteria)
          ? res.qcCriteria.map((c) => String(c).trim()).filter(Boolean)
          : [
              'Preservar continuidade espacial, iluminação naturalista, atmosfera limpa (sem partículas ou raios artificiais) e paleta da Bíblia Visual aprovada',
              sc.category === 'VOCAL_PERFORMANCE'
                ? 'Rosto, boca e marcas físicas permanentes 100% visíveis e fiéis para LipSync'
                : sc.category === 'INSTRUMENTAL_PERFORMANCE'
                  ? 'Anatomia natural de mãos, dedos e interação física realista com o instrumento oficial'
                  : 'Movimento live-action fisicamente plausível, ar limpo e coerência narrativa com a mensagem da música',
            ]
      }
      completedPromptBatches += 1
      generatedPromptsCount = Math.min(totalPromptsCount, generatedPromptsCount + slice.length)
      const realPromptPctAfter =
        totalPromptsCount > 0 ? Math.round((generatedPromptsCount / totalPromptsCount) * 100) : null
      emitProgress(
        'storyboard_prompts',
        `${generatedPromptsCount} de ${totalPromptsCount} prompts gerados (${completedPromptBatches}/${totalBatches} lotes)...`,
        Math.min(88, 48 + Math.round((completedPromptBatches / totalBatches) * 40)),
        ['Engenharia de Prompts', 'Direção de Fotografia', 'Continuidade Visual'],
        {
          hasReliablePercent: realPromptPctAfter != null,
          realPercent: realPromptPctAfter,
        },
      )
    }

    for (let b = 0; b < totalBatches; b += 3) {
      const wave: number[] = []
      for (let k = 0; k < 3 && b + k < totalBatches; k += 1) {
        wave.push(b + k)
      }
      await Promise.all(wave.map((idx) => runPromptBatch(idx)))
    }

    // 4. Validação determinística + reparo direcionado se houver qualquer violação bloqueante
    emitProgress(
      'storyboard_validation',
      'Validando continuidade visual, cobertura temporal 100%, separação de motores e consistência de prompts...',
      90,
      ['Controle de Qualidade', 'Continuidade Visual', 'Edição Audiovisual'],
      { hasReliablePercent: false, realPercent: null },
    )

    const editorialReservationsForValidation = activeCoverageMap
      ? activeCoverageMap.editorialReservations.map((r) => ({
          startSec: r.startSec,
          endSec: r.endSec,
          resId: r.resId,
        }))
      : null

    let validation = validateStoryboardPlan({
      scenes: draftScenes,
      masterDurationSec,
      format: ctx.approvedConcept.format,
      validReferenceIds: inv.validIds,
      distinctiveMarks,
      spatialMap: stageSpatialMap,
      singerName,
      bandMemberNames,
      referenceKindsById,
      hasBandMembers,
      isLiveShow,
      editorialReservations: editorialReservationsForValidation,
      coverageMapMode: Boolean(activeCoverageMap),
    })

    const errorSceneNumbers = new Set(
      validation.issues
        .filter((i) => i.severity === 'error' && i.sceneNumber != null)
        .map((i) => i.sceneNumber!),
    )

    if (errorSceneNumbers.size > 0 && errorSceneNumbers.size <= 10) {
      const brokenScenes = draftScenes.filter((s) => errorSceneNumbers.has(s.sceneNumber))
      const repairPrompt = [
        'Corrija EXCLUSIVAMENTE os apontamentos bloqueantes nas cenas listadas abaixo mantendo 100% de fidelidade à Bíblia Visual:',
        brokenScenes
          .map((s) => {
            const scIssues = validation.issues
              .filter((i) => i.sceneNumber === s.sceneNumber && i.severity === 'error')
              .map((i) => `- [${i.code}] ${i.message}`)
              .join('\n')
            return `sceneId="${s.sceneId}" | category=${s.category} | framing="${s.framing}"\nErros:\n${scIssues}\nflowPrompt atual: ${s.flowPrompt}\nltxPrompt atual: ${s.ltxPrompt}\nveoPrompt atual: ${s.veoPrompt}`
          })
          .join('\n\n'),
        'Regras: VOCAL_PERFORMANCE exige Medium Close-Up/Medium Shot/Close-Up com rosto e boca visíveis, ltxPrompt completo em inglês e veoPrompt vazio "". INSTRUMENTAL_PERFORMANCE exige ltxPrompt completo com mãos/dedos/braços e veoPrompt vazio "". NARRATIVE_BROLL exige B-roll puro (SEM cantor cantando e SEM músicos da banda tocando), veoPrompt cinematográfico e ltxPrompt vazio "".',
        'IMPORTANTE: NÃO invoque ferramentas, NÃO leia arquivos do disco e NÃO execute comandos. Retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
      ].join('\n\n')

      try {
        const repairedRaw = (
          await this.aiRouter.runStructuredStep({
            provider: stageDirector.provider,
            stageId: 'storyboard',
            model: stageDirector.model,
            effort: stageDirector.effort ?? 'low',
            schemaFile: 'etapa5-storyboard-repair.json',
            schema: STORYBOARD_PROMPTS_BATCH_JSON_SCHEMA,
            prompt: repairPrompt,
            invalidMessage: 'Falha no reparo direcionado do storyboard.',
            timeoutMs: 180_000,
            printTimeout: '3m',
            trackLiveness: true,
            requestKey: `storyboard-repair:${ctx.run.id}`,
            signal: ctx.signal,
            inactivityTimeoutMs: 180_000,
            maxWallClockMs: 10 * 60_000,
            maxResumeAttempts: 1,
            maxFreshRetries: 1,
          })
        ).data
        const repairedList = Array.isArray(repairedRaw.prompts)
          ? (repairedRaw.prompts as Array<Record<string, unknown>>)
          : []
        const repairRealismContext = [
          ctx.approvedConcept.title,
          ctx.approvedConcept.artisticConcept,
          ctx.visualBible.visualConceptSummary,
          ctx.visualBible.geographyAndFloorPlan,
          ctx.visualBible.lightingDirection,
        ]
          .filter(Boolean)
          .join(' | ')
        for (const item of repairedList) {
          const target = draftScenes.find((s) => s.sceneId === String(item.sceneId ?? '').trim())
          if (!target) continue
          const targetCtx = `${repairRealismContext} | ${target.lighting} | ${target.editorialJustification}`
          if (typeof item.flowPrompt === 'string' && item.flowPrompt.trim()) {
            const rawRepairedFlow = withoutLtxLiteralLyric(item.flowPrompt, target.lyricExcerpt).trim()
            target.flowPrompt = applyGlobalImageRealismPolicy({
              prompt: rawRepairedFlow,
              artisticContext: targetCtx,
            }).prompt
          }
          if (target.category === 'NARRATIVE_BROLL') {
            target.ltxPrompt = ''
            if (typeof item.veoPrompt === 'string' && item.veoPrompt.trim()) {
              const rawRepairedVeo = withoutLtxLiteralLyric(item.veoPrompt, target.lyricExcerpt).trim()
              target.veoPrompt = applyGlobalVeo3RealismPolicy({
                prompt: rawRepairedVeo,
                artisticContext: targetCtx,
              }).prompt
            }
          } else {
            target.veoPrompt = ''
            if (typeof item.ltxPrompt === 'string' && item.ltxPrompt.trim()) {
              compileSceneLtxPrompt(target, item.ltxPrompt.trim())
            }
          }
          if (Array.isArray(item.qcCriteria) && item.qcCriteria.length > 0) {
            target.qcCriteria = item.qcCriteria.map((c) => String(c).trim()).filter(Boolean)
          }
          enforceBandAndLiveShowScenePrompts(target, {
            hasBandMembers,
            isLiveShow,
            inv,
            artisticContext: targetCtx,
            compileLtx: compileSceneLtxPrompt,
          })
        }
        validation = validateStoryboardPlan({
          scenes: draftScenes,
          masterDurationSec,
          format: ctx.approvedConcept.format,
          validReferenceIds: inv.validIds,
          distinctiveMarks,
          spatialMap: stageSpatialMap,
          singerName,
          bandMemberNames,
          referenceKindsById,
          hasBandMembers,
          isLiveShow,
          editorialReservations: editorialReservationsForValidation,
          coverageMapMode: Boolean(activeCoverageMap),
        })
      } catch (repairErr) {
        logger.warn('ai_studio.storyboard.repair_skipped', {
          runId: ctx.run.id,
          error: repairErr instanceof Error ? repairErr.message : String(repairErr),
        })
      }
    }

    // Rede de segurança determinística final pós-prompts/reparo:
    // se QUALQUER cena NARRATIVE_BROLL ainda retratar cantor cantando ou banda tocando nos prompts finais,
    // reclassifica imediatamente para ComfyUI LTX-2.3 (VOCAL_PERFORMANCE ou INSTRUMENTAL_PERFORMANCE)
    // para que NENHUMA performance vocal ou de banda jamais seja enviada ao Google Flow Veo.
    let reclassifiedAfterPrompts = false
    for (let idx = 0; idx < draftScenes.length; idx += 1) {
      const sc = draftScenes[idx]!
      if (sc.category !== 'NARRATIVE_BROLL') continue
      const finalCheck = detectPerformanceContentInBroll(sc, {
        singerName,
        bandMemberNames,
        referenceKindsById,
      })
      if (finalCheck.misclassifiedAs === 'none') continue
      const promotedCat: StoryboardSceneCategory =
        finalCheck.misclassifiedAs === 'VOCAL_PERFORMANCE'
          ? 'VOCAL_PERFORMANCE'
          : hasBandMembers
            ? 'INSTRUMENTAL_PERFORMANCE'
            : sc.lyricExcerpt.trim()
              ? 'VOCAL_PERFORMANCE'
              : 'INSTRUMENTAL_PERFORMANCE'
      sc.category = promotedCat
      sc.videoEngine = 'comfy_ltx25'
      sc.sceneKind = 'vocal_lipsync'
      sc.requiresLipSync = promotedCat === 'VOCAL_PERFORMANCE'
      sc.intervalClass = promotedCat === 'VOCAL_PERFORMANCE' ? 'lead_vocal' : 'instrumental'
      const win = computeLtxAcousticWindow(
        sc.editStartSec,
        sc.editEndSec,
        masterDurationSec,
        ctx.run.lipsyncWorkflowPreset,
        ctx.run.productionConfig?.lipsyncCutDuration,
      )
      sc.genStartSec = win.genStartSec
      sc.genEndSec = win.genEndSec
      sc.generationDurationSec = roundTime(Math.max(0.5, win.genEndSec - win.genStartSec), 3)
      sc.syncOffsetSec = win.syncOffsetSec
      sc.audioWindowLabel = formatAudioWindowLabel(win.genStartSec, win.genEndSec, win.syncOffsetSec)
      const normRefs = normalizeSceneReferenceIds(sc.referenceIds, promotedCat, inv, idx, {
        hasBandMembers,
        isLiveShow,
        participants: sc.participants,
        bandMemberNames,
      })
      sc.referenceIds = normRefs.referenceIds
      sc.referenceLabels = normRefs.referenceLabels
      sc.veoPrompt = ''
      compileSceneLtxPrompt(sc, sc.ltxPrompt || '')
      enforceBandAndLiveShowScenePrompts(sc, {
        hasBandMembers,
        isLiveShow,
        inv,
        artisticContext: `${ctx.visualBible.geographyAndFloorPlan} | ${sc.lighting}`,
        compileLtx: compileSceneLtxPrompt,
      })
      reclassifiedAfterPrompts = true
      logger.warn('ai_studio.storyboard.post_prompt_broll_reclassified_to_comfy', {
        runId: ctx.run.id,
        sceneNumber: sc.sceneNumber,
        previousSceneId: sc.sceneId,
        promotedCategory: promotedCat,
        reasons: finalCheck.reasons,
      })
    }
    if (reclassifiedAfterPrompts) {
      let vC = 0
      let iC = 0
      let bC = 0
      for (const sc of draftScenes) {
        sc.sceneId =
          sc.category === 'VOCAL_PERFORMANCE'
            ? `V${String((vC += 1)).padStart(2, '0')}`
            : sc.category === 'INSTRUMENTAL_PERFORMANCE'
              ? `I${String((iC += 1)).padStart(2, '0')}`
              : `B${String((bC += 1)).padStart(2, '0')}`
      }
      validation = validateStoryboardPlan({
        scenes: draftScenes,
        masterDurationSec,
        format: ctx.approvedConcept.format,
        validReferenceIds: inv.validIds,
        distinctiveMarks,
        spatialMap: stageSpatialMap,
        singerName,
        bandMemberNames,
        referenceKindsById,
        hasBandMembers,
        isLiveShow,
      })
    }

    // 4b. Cena final própria do clipe: um encerramento único criado pela IA para esta música
    // (nunca o mesmo modelo em todos os vídeos). Entra como B-roll do storyboard para o Flow gerar
    // (ou o usuário criar no modo manual); a frase final e os créditos vão por cima dela no editor.
    const closingWindow = planClosingSceneWindow({
      masterDurationSec,
      lastVocalEndSec: (ctx.track.captions ?? []).reduce<number | null>(
        (max, c) => (Number.isFinite(c.end) && (max == null || c.end > max) ? c.end : max),
        null,
      ),
    })
    if (closingWindow && draftScenes.length > 0) {
      emitProgress(
        'storyboard_prompts',
        'Criando a cena final única deste clipe e a frase de encerramento...',
        93,
        ['Direção Criativa', 'Engenharia de Prompts'],
        { hasReliablePercent: false, realPercent: null },
      )
      const fit = fitClosingSceneWindow(draftScenes, closingWindow, formatAudioWindowLabel)
      const closingStart = fit.startSec
      const closingCues = cuesOverlappingWindow(ctx.track.captions ?? [], closingStart, masterDurationSec)
      const allCues = ctx.track.captions ?? []
      const lastLyricLine = allCues.length > 0 ? String(allCues[allCues.length - 1]!.text ?? '').trim() : ''
      const fallbackDirection = buildFallbackClosingDirection({
        songTitle: ctx.projectName,
        conceptTitle: ctx.approvedConcept.title,
        outroIntent: ctx.approvedConcept.creativeDossier?.actStructure?.outro ?? null,
        environment: ctx.visualBible.geographyAndFloorPlan,
        lighting: ctx.visualBible.lightingDirection,
        palette: ctx.visualBible.materialsAndPalette,
        lastLyricLine,
      })
      let direction = await this.directClosingScene(ctx, {
        stageDirector,
        closingDurationSec: roundTime(masterDurationSec - closingStart, 3),
        closingLyrics: closingCues.map((c) => c.text).join(' '),
        lastLyricLine,
        otherScenesSummary: fit.kept
          .filter((s) => s.category === 'NARRATIVE_BROLL')
          .map((s) => `${s.sceneId}: ${clampStr(s.flowPrompt, 160)}`)
          .join('\n'),
        fallback: fallbackDirection,
      })
      // Herda o cenário do último B-roll (ou da última cena): mesmo mundo visual; cantor e banda são filtrados.
      const lastBroll = [...fit.kept].reverse().find((s) => s.category === 'NARRATIVE_BROLL') ?? null
      const inheritedRefIds = [
        ...(lastBroll?.referenceIds ?? []),
        ...(fit.kept[fit.kept.length - 1]?.referenceIds ?? []),
      ]
      const closingRefs = normalizeSceneReferenceIds(inheritedRefIds, 'NARRATIVE_BROLL', inv, fit.kept.length, {
        hasBandMembers,
        isLiveShow,
        participants: [],
        bandMemberNames,
      })
      const closingGenEnd = roundTime(Math.min(masterDurationSec, closingStart + 8), 3)
      const brollCount = fit.kept.filter((s) => s.category === 'NARRATIVE_BROLL').length
      const buildClosingSpec = (d: ClosingSceneDirection): StoryboardSceneSpec => ({
        sceneId: `B${String(brollCount + 1).padStart(2, '0')}`,
        sceneNumber: fit.kept.reduce((max, s) => Math.max(max, s.sceneNumber), 0) + 1,
        category: 'NARRATIVE_BROLL',
        videoEngine: engineForStoryboardCategory('NARRATIVE_BROLL'),
        sceneKind: 'broll',
        intervalClass: 'instrumental',
        requiresLipSync: false,
        editStartSec: closingStart,
        editEndSec: masterDurationSec,
        editDurationSec: roundTime(masterDurationSec - closingStart, 3),
        genStartSec: closingStart,
        genEndSec: closingGenEnd,
        generationDurationSec: roundTime(Math.max(0.5, closingGenEnd - closingStart), 3),
        syncOffsetSec: 0,
        audioWindowLabel: formatAudioWindowLabel(closingStart, closingGenEnd, 0),
        musicalSection: 'Encerramento',
        emotionalIntensity: 'resolution',
        lyricExcerpt: closingCues.map((c) => c.text).join(' '),
        participants: [],
        instruments: [],
        referenceIds: closingRefs.referenceIds,
        referenceLabels: closingRefs.referenceLabels,
        spatialPosition: clampStr(ctx.visualBible.geographyAndFloorPlan, 240) || 'Ambiente final do clipe, no mesmo mundo visual das outras cenas',
        framing: 'Plano geral contemplativo de encerramento, com espaço calmo para os créditos',
        cameraAngle: 'Frontal sutil (0°)',
        focalLength: '35mm prime f/2.2',
        cameraMotion: 'Aproximação muito lenta e estável até a imagem repousar',
        bodyMotion: 'Sem performance: só movimento natural sutil do ambiente (vento, luz mudando)',
        emotionalExpression: 'Resolução serena do clipe',
        lighting: clampStr(ctx.visualBible.lightingDirection, 240) || 'Luz natural suave de fim de tarde',
        flowPrompt: d.flowPrompt,
        ltxPrompt: '',
        veoPrompt: d.veoPrompt,
        qcCriteria: d.qcCriteria,
        editorialJustification: 'Cena final própria desta música, criada pela IA a partir do conceito, da letra e do fim planejado; recebe a frase final e os créditos.',
        closing: { finalMessage: d.finalMessage, finalSubMessage: d.finalSubMessage, source: d.source },
      })
      let closingSpec = buildClosingSpec(direction)
      const closingAudit = detectPerformanceContentInBroll(closingSpec, {
        singerName,
        bandMemberNames,
        referenceKindsById,
      })
      if (closingAudit.misclassifiedAs !== 'none') {
        // A cena final nunca vira performance: troca só o visual pela reserva e mantém a frase da IA.
        logger.warn('ai_studio.storyboard.closing_scene_performance_content_replaced', {
          runId: ctx.run.id,
          reasons: closingAudit.reasons,
        })
        direction = {
          ...fallbackDirection,
          finalMessage: direction.finalMessage,
          finalSubMessage: direction.finalSubMessage,
          source: direction.source,
        }
        closingSpec = buildClosingSpec(direction)
      }
      draftScenes.splice(0, draftScenes.length, ...fit.kept, closingSpec)
      logger.info('ai_studio.storyboard.closing_scene_planned', {
        runId: ctx.run.id,
        sceneId: closingSpec.sceneId,
        sceneNumber: closingSpec.sceneNumber,
        startSec: closingStart,
        durationSec: closingSpec.editDurationSec,
        droppedSceneNumbers: fit.droppedSceneNumbers,
        source: direction.source,
      })
      validation = validateStoryboardPlan({
        scenes: draftScenes,
        masterDurationSec,
        format: ctx.approvedConcept.format,
        validReferenceIds: inv.validIds,
        distinctiveMarks,
        spatialMap: stageSpatialMap,
        singerName,
        bandMemberNames,
        referenceKindsById,
        hasBandMembers,
        isLiveShow,
      })
    }

    // Apply after repairs/reclassification/closing so every persisted frame follows the final category.
    for (const sc of draftScenes) {
      const mode = resolveStagePlacementMode({
        visualBible: ctx.visualBible,
        format: ctx.approvedConcept.format,
        spatialPosition: sc.spatialPosition,
        prompt: sc.flowPrompt,
        narrative: sc.category === 'NARRATIVE_BROLL',
      })
      sc.flowPrompt = applyStagePlacementPolicy(sc.flowPrompt, mode)
      if (mode !== 'none' && !sc.qcCriteria.includes(STAGE_PLACEMENT_QC_CRITERION)) {
        sc.qcCriteria.push(STAGE_PLACEMENT_QC_CRITERION)
      }
    }

    const editorialDecisionsByScene = new Map(
      planMusicalEditorialDecisions(draftScenes).map((dec) => [dec.sceneNumber, dec]),
    )

    // 5. Finalização: persistência atômica no SQLite + artefatos isolados (0 créditos consumidos, 0 gerações disparadas)
    emitProgress(
      'finalizing_storyboard',
      `Finalizando storyboard (${draftScenes.length} cenas) e salvando artefatos da produção...`,
      96,
      ['Edição Audiovisual', 'Controle de Qualidade'],
      { hasReliablePercent: false, realPercent: null },
    )

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: ctx.ownerUserId,
      runId: ctx.run.id,
      projectId: ctx.projectId,
      scenes: draftScenes.map((sc) => ({
        sceneId: sc.sceneId,
        sceneNumber: sc.sceneNumber,
        sceneKind: sc.sceneKind,
        intervalClass: sc.intervalClass,
        requiresLipSync: sc.requiresLipSync,
        editStartSec: sc.editStartSec,
        editEndSec: sc.editEndSec,
        genStartSec: sc.genStartSec,
        genEndSec: sc.genEndSec,
        syncOffsetSec: sc.syncOffsetSec,
        flowPrompt: sc.flowPrompt,
        ltxPrompt: sc.ltxPrompt,
        veoPrompt: sc.veoPrompt,
        status: validation.valid ? 'validated' : 'planned_provisional',
        attributes: {
          sceneId: sc.sceneId,
          category: sc.category,
          videoEngine: sc.videoEngine,
          ltxPromptProvenance: ltxPromptRecords.get(sc.sceneNumber) ?? null,
          performanceMode:
            sc.category === 'VOCAL_PERFORMANCE'
              ? 'vocal_lipsync'
              : sc.category === 'INSTRUMENTAL_PERFORMANCE'
                ? 'instrumental_performance'
                : 'broll',
          generationDurationSec: sc.generationDurationSec,
          audioWindowLabel: sc.audioWindowLabel,
          musicalSection: sc.musicalSection,
          emotionalIntensity: sc.emotionalIntensity,
          songExcerpt: sc.lyricExcerpt,
          lyricExcerpt: sc.lyricExcerpt,
          participants: sc.participants,
          instruments: sc.instruments,
          referenceIds: sc.referenceIds,
          referenceLabels: sc.referenceLabels,
          spatialPosition: sc.spatialPosition,
          framing: sc.framing,
          cameraAngle: sc.cameraAngle,
          focalLength: sc.focalLength,
          cameraMotion: sc.cameraMotion,
          cinematographyPlan: normalizeShotCinematographyPlan(sc),
          editorialDecision: editorialDecisionsByScene.get(sc.sceneNumber) ?? null,
          bodyMotion: sc.bodyMotion,
          emotionalExpression: sc.emotionalExpression,
          lighting: sc.lighting,
          qcCriteria: sc.qcCriteria,
          editorialJustification: sc.editorialJustification,
          editorialTransitionNote: sc.editorialTransitionNote ?? null,
          ...(sc.coveragePerfId ? { coveragePerfId: sc.coveragePerfId } : {}),
          ...(sc.coverageDeliveryMode ? { coverageDeliveryMode: sc.coverageDeliveryMode } : {}),
          ...(sc.workflowPreset ? { workflowPreset: sc.workflowPreset } : {}),
          ...(sc.workflowInjectedDurationSec != null ? { workflowInjectedDurationSec: sc.workflowInjectedDurationSec } : {}),
          ...(sc.workflowComputedFrames != null ? { workflowComputedFrames: sc.workflowComputedFrames } : {}),
          ...(sc.needsHumanReview ? { needsHumanReview: true } : {}),
          ...(sc.reviewReason ? { reviewReason: sc.reviewReason } : {}),
          ...(sc.closing
            ? {
                closingScene: true,
                closingMessage: sc.closing.finalMessage,
                closingSubMessage: sc.closing.finalSubMessage,
                closingDirectionSource: sc.closing.source,
              }
            : {}),
        },
      })),
    })

    const estimates = computeStoryboardProductionEstimates({
      scenes: draftScenes,
      imageModelId:
        ctx.run.productionConfig?.sceneImageModel?.trim() ||
        ctx.run.imageModel?.trim() ||
        'Nano Banana Pro',
      brollModelId: ctx.run.brollModel?.trim() || '',
      accountCapabilities: ctx.accountCapabilities ?? null,
      requestedComfyScenePercent: requestedDistribution?.comfyPercent ?? null,
      distributionNotes,
    })

    // Artefatos isolados em disco (03_Direcao, 05_Prompts, 08_Editor)
    const artifactsWritten: string[] = []
    if (ctx.projectFolderPath?.trim()) {
      try {
        const layout = ensureAiStudioProjectLayout(ctx.projectFolderPath)
        const storyboardArtifact = writeAtomicJsonArtifact(
          layout.rootDir,
          '03_Direcao',
          'storyboard-complete.json',
          {
            generatedAt: new Date().toISOString(),
            runId: ctx.run.id,
            projectId: ctx.projectId,
            projectName: ctx.projectName,
            masterDurationSec,
            editingStrategySummary,
            cinematographicBlueprint,
            stageSpatialMap,
            estimates,
            validation,
            scenes: draftScenes,
          },
        )
        artifactsWritten.push(storyboardArtifact.relativePath)

        const effectiveImageModelForArtifact =
          ctx.run.productionConfig?.sceneImageModel?.trim() ||
          ctx.run.imageModel?.trim() ||
          'Nano Banana Pro'
        const effectiveLtxEngineForArtifact = ctx.run.lipsyncWorkflowPreset || 'ltx-2.3-hq-a'
        const effectiveLtxTag = normalizeLtxVersion(effectiveLtxEngineForArtifact)

        const promptsJsonArtifact = writeAtomicJsonArtifact(
          layout.rootDir,
          '05_Prompts',
          'scene-prompts.json',
          {
            generatedAt: new Date().toISOString(),
            imageModel: effectiveImageModelForArtifact,
            brollModel: ctx.run.brollModel || '',
            lipsyncEngine: effectiveLtxEngineForArtifact,
            coverageMapVersion: activeCoverageMap?.version ?? null,
            visualBibleVersion: ctx.visualBible.version,
            scenes: draftScenes.map((s) => ({
              sceneId: s.sceneId,
              sceneNumber: s.sceneNumber,
              coveragePerfId: s.coveragePerfId ?? null,
              coverageDeliveryMode: s.coverageDeliveryMode ?? null,
              workflowPreset: s.workflowPreset ?? effectiveLtxEngineForArtifact,
              category: s.category,
              videoEngine: s.videoEngine,
              referenceIds: s.referenceIds,
              flowPrompt: s.flowPrompt,
              ltxPrompt: s.ltxPrompt,
              ltxPromptProvenance: ltxPromptRecords.get(s.sceneNumber) ?? null,
              veoPrompt: s.veoPrompt,
              qcCriteria: s.qcCriteria,
            })),
          },
        )
        artifactsWritten.push(promptsJsonArtifact.relativePath)

        const promptsTxt = draftScenes
          .map((s) =>
            [
              `=== ${s.sceneId}${s.coveragePerfId ? ` [${s.coveragePerfId}]` : ''} (#${s.sceneNumber}) · ${s.category} · ${s.videoEngine} · ${s.editStartSec.toFixed(2)}s→${s.editEndSec.toFixed(2)}s ===`,
              `Seção: ${s.musicalSection} | Framing: ${s.framing} | Ângulo: ${s.cameraAngle} | Lente: ${s.focalLength}`,
              `Referências: ${s.referenceIds.join(', ')}`,
              `[GOOGLE FLOW FRAME]\n${s.flowPrompt}`,
              s.ltxPrompt ? `[COMFYUI ${effectiveLtxTag}]\n${s.ltxPrompt}` : '',
              s.veoPrompt ? `[GOOGLE FLOW VEO 3]\n${s.veoPrompt}` : '',
            ]
              .filter(Boolean)
              .join('\n'),
          )
          .join('\n\n')
        const promptsTxtArtifact = writeAtomicTextArtifact(
          layout.rootDir,
          '05_Prompts',
          'scene-prompts-all.txt',
          promptsTxt,
        )
        artifactsWritten.push(promptsTxtArtifact.relativePath)

        const editPlanArtifact = writeAtomicJsonArtifact(
          layout.rootDir,
          '08_Editor',
          'editing-plan.json',
          {
            generatedAt: new Date().toISOString(),
            masterAudioPreserved: true,
            masterDurationSec,
            editingStrategySummary,
            coverageMapVersion: activeCoverageMap?.version ?? null,
            coverageMapEditorialReservations: activeCoverageMap?.editorialReservations ?? [],
            coverageMapDownstreamEditorContract: activeCoverageMap?.downstreamContracts.p11p12Editor ?? null,
            timelineCuts: draftScenes.map((s) => ({
              sceneId: s.sceneId,
              sceneNumber: s.sceneNumber,
              category: s.category,
              videoEngine: s.videoEngine,
              editStartSec: s.editStartSec,
              editEndSec: s.editEndSec,
              genStartSec: s.genStartSec,
              genEndSec: s.genEndSec,
              syncOffsetSec: s.syncOffsetSec,
              editorialJustification: s.editorialJustification,
              editorialTransitionNote: s.editorialTransitionNote ?? null,
            })),
          },
        )
        artifactsWritten.push(editPlanArtifact.relativePath)
      } catch (artifactErr) {
        logger.warn('ai_studio.storyboard.artifacts_write_failed', {
          runId: ctx.run.id,
          error: artifactErr instanceof Error ? artifactErr.message : String(artifactErr),
        })
      }
    }

    aiStudioRepository.recordDecisionEvent({
      ownerUserId: ctx.ownerUserId,
      projectId: ctx.projectId,
      runId: ctx.run.id,
      targetKind: 'scene',
      targetId: `storyboard-${ctx.run.id}`,
      decision: 'approved',
      reason: `Storyboard completo planejado automaticamente (${draftScenes.length} cenas: ${estimates.vocalPerformanceCount} Vocal, ${estimates.instrumentalPerformanceCount} Instrumental, ${estimates.narrativeBrollCount} B-roll · cobertura ${estimates.totalEditorialDurationSec}s/${masterDurationSec}s).`,
      diff: {
        totalScenes: draftScenes.length,
        vocalPerformanceCount: estimates.vocalPerformanceCount,
        instrumentalPerformanceCount: estimates.instrumentalPerformanceCount,
        narrativeBrollCount: estimates.narrativeBrollCount,
        coverageGapSec: validation.coverageGapSec,
        valid: validation.valid,
        creditsSpent: 0,
      },
      actor: 'delegated_ai',
    })

    plannedScenesCount = draftScenes.length
    totalScenesCount = draftScenes.length
    generatedPromptsCount = draftScenes.length
    totalPromptsCount = draftScenes.length

    emitProgress(
      'completed',
      `Storyboard completo concluído: ${draftScenes.length} cenas (${estimates.vocalPerformanceCount} Cantor · ${estimates.instrumentalPerformanceCount} Banda · ${estimates.narrativeBrollCount} B-roll) cobrindo 100% da música.`,
      100,
      [],
      { hasReliablePercent: true, realPercent: 100 },
    )

    return {
      scenes: draftScenes,
      validation,
      estimates,
      editingStrategySummary,
      artifactsWritten,
    }
  }
  /**
   * Pede à IA a cena final deste clipe: prompt de imagem, prompt de vídeo e a frase final, sempre
   * únicos da música. Se a IA falhar, usa a reserva montada do próprio conceito (nunca trava o storyboard).
   */
  private async directClosingScene(
    ctx: StoryboardPlanningContext,
    input: {
      stageDirector: ReturnType<typeof resolveEffectiveStageDirector>
      closingDurationSec: number
      closingLyrics: string
      lastLyricLine: string
      otherScenesSummary: string
      fallback: ClosingSceneDirection
    },
  ): Promise<ClosingSceneDirection> {
    const concept = ctx.approvedConcept
    const bible = ctx.visualBible
    const prompt = [
      'Você é o diretor criativo do clipe musical abaixo. Crie a CENA FINAL deste clipe: a última imagem que o público vê, onde entram a frase final e os créditos.',
      'Ela precisa ser ÚNICA desta música — nascida do conceito, da letra e do fim emocional planejado. PROIBIDO soluções genéricas reaproveitáveis em qualquer clipe (logo, tela preta, céu estrelado genérico, palco vazio).',
      '',
      `Música: "${ctx.projectName}"`,
      ctx.artistProfile?.stageName ? `Artista: ${ctx.artistProfile.stageName}` : '',
      `Conceito aprovado: ${concept.title}`,
      concept.artisticConcept ? `Ideia artística: ${clampStr(concept.artisticConcept, 700)}` : '',
      `Roteiro resumido: ${clampStr(concept.summaryScript, 900)}`,
      concept.creativeDossier?.actStructure?.outro
        ? `Fim planejado (ato final): ${clampStr(concept.creativeDossier.actStructure.outro, 500)}`
        : '',
      `Ambiente e geografia (Bíblia Visual): ${clampStr(bible.geographyAndFloorPlan, 600)}`,
      `Luz: ${clampStr(bible.lightingDirection, 300)}`,
      bible.materialsAndPalette?.length ? `Paleta e materiais: ${bible.materialsAndPalette.slice(0, 8).join(', ')}` : '',
      input.lastLyricLine ? `Última linha cantada: "${clampStr(input.lastLyricLine, 200)}"` : '',
      input.closingLyrics ? `Letra durante a cena final: "${clampStr(input.closingLyrics, 300)}"` : 'Durante a cena final a música já está em fim instrumental.',
      `Duração da cena final: ${input.closingDurationSec.toFixed(1)} s.`,
      input.otherScenesSummary ? `B-rolls já planejados (NÃO repita nenhum deles):\n${input.otherScenesSummary}` : '',
      '',
      'Retorne:',
      '1. flowPrompt: prompt de IMAGEM em INGLÊS, fotorrealista, no mesmo mundo visual do clipe (ambiente, paleta, luz), composição contemplativa com área calma no terço inferior para os créditos. PROIBIDO pessoas cantando, microfone em uso, músicos tocando instrumentos, textos, letras, logos ou marcas d’água na imagem.',
      '2. veoPrompt: prompt de VÍDEO em INGLÊS (até 8 s) da mesma imagem, com movimento de câmera muito lento e estável e movimento natural sutil, terminando em quietude. Mesmas proibições.',
      '3. finalMessage: frase final em português (até 90 caracteres), poética e específica desta música — não copie a letra literalmente e não use clichês genéricos.',
      '4. finalSubMessage: complemento curto em português (até 80 caracteres), caloroso, para quem assistiu.',
      '5. qcCriteria: 3 a 5 critérios objetivos em português para aprovar a imagem.',
      '',
      'IMPORTANTE: NÃO invoque ferramentas, NÃO leia arquivos e NÃO execute comandos. Retorne EXCLUSIVAMENTE JSON válido no schema solicitado.',
    ]
      .filter(Boolean)
      .join('\n')
    try {
      const data = (
        await this.aiRouter.runStructuredStep({
          provider: input.stageDirector.provider,
          stageId: 'storyboard',
          model: input.stageDirector.model,
          effort: input.stageDirector.effort ?? 'low',
          schemaFile: 'etapa5-storyboard-closing-scene.json',
          schema: STORYBOARD_CLOSING_SCENE_JSON_SCHEMA,
          prompt,
          invalidMessage: 'Falha ao criar a cena final do clipe.',
          timeoutMs: 120_000,
          printTimeout: '2m',
          requestKey: `storyboard-closing:${ctx.run.id}`,
          signal: ctx.signal,
          maxFreshRetries: 1,
          validateResult: (raw) => {
            const ok = ['flowPrompt', 'veoPrompt', 'finalMessage'].every(
              (k) => typeof raw[k] === 'string' && String(raw[k]).trim().length > 0,
            )
            return ok
              ? { valid: true }
              : { valid: false, reason: 'Cena final veio sem prompt ou sem frase.', recoverable: true }
          },
        })
      ).data
      const qc = Array.isArray(data.qcCriteria)
        ? data.qcCriteria.map((q) => clampStr(q, 200)).filter(Boolean).slice(0, 5)
        : []
      return {
        flowPrompt: clampStr(data.flowPrompt, 2000),
        veoPrompt: clampStr(data.veoPrompt, 2000),
        finalMessage: clampStr(data.finalMessage, 120),
        finalSubMessage: clampStr(data.finalSubMessage, 110) || input.fallback.finalSubMessage,
        qcCriteria: qc.length >= 2 ? qc : input.fallback.qcCriteria,
        source: 'ai',
      }
    } catch (err) {
      if (ctx.signal?.aborted) throw err
      logger.warn('ai_studio.storyboard.closing_scene_fallback', {
        runId: ctx.run.id,
        error: err instanceof Error ? err.message : String(err),
      })
      return input.fallback
    }
  }

}

export const defaultAiStudioStoryboardService = new AiStudioStoryboardService()
