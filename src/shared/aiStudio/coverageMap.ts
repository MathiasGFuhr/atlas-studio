import { roundTime } from '../audio/time'
import { MUSIC_STRUCTURE_CHOICE_LABELS, type MusicSegment, type MusicSegmentTimingSpec } from '../musicAnalysis'
import {
  getLtxCutDurationBounds,
  type AiStudioBrollResolutionStrategy,
  type AiStudioDirectorProvider,
  type AiStudioLipsyncCutDurationConfig,
} from './productionDirectorConfig'
import type { LtxSupportedVersion } from './ltxPerformancePromptEngine'

export const COVERAGE_MAP_SCHEMA_VERSION = '1.0.0' as const

export type CoverageAuthoringOrigin = 'ai_original' | 'human_localized_adjustment'

export interface CoverageMapHumanInterventionRecord {
  version: number
  appliedAt: string
  actor: 'owner'
  summary: string
  note: string | null
  addedPerformanceIds: string[]
  addedReservationIds: string[]
  adjustedReservationIds: string[]
  adjustedPerformanceIds: string[]
  aiBaseProviderPreserved: AiStudioDirectorProvider
  aiBaseModelPreserved: string | null
}

export type CoverageCategory =
  | 'vocal_required'
  | 'instrumental_required'
  | 'editorial_deferred'
  | 'flexible'
  | 'optional'

export type CoveragePerformanceDeliveryMode =
  | 'singing'
  | 'spoken'
  | 'mixed_vocal_spoken'
  | 'instrumental_synced'

export type CoverageEditorialVisualSubType =
  | 'band_complementary'
  | 'musician_interaction'
  | 'stage_wide'
  | 'audience_reaction'
  | 'family_narrative'
  | 'empty_chair_symbol'
  | 'parents_prayer'
  | 'transition_editorial'
  | 'atmospheric_broll'

export type CoverageEditorialMediaResolutionMode =
  | 'generate_in_editor'
  | 'reuse_existing_media'
  | 'hybrid_or_editor_decides'

export interface CoverageReusableSubSlice {
  startSec: number
  endSec: number
  purpose: string
  canIntercutWithBroll: boolean
}

export interface CoveragePerformanceWorkflowCheck {
  workflowPreset: LtxSupportedVersion
  workflowFps: number
  workflowPaddingSec: number
  workflowCatalogMinSec: number
  workflowCatalogMaxSec: number
  realRenderValidatedMaxSec: number | null
  workflowInjectedDurationSec: number
  workflowComputedFrames: number
  workflowSatisfies8nPlus1: boolean
  workflowRawVideoDurationSec: number
  withinCatalogMin: boolean
  withinCatalogMax: boolean
  withinWorkflowBounds: boolean
  handleExpansionApplied: boolean
  p09SecondDispatchGuardRequired: true
  violationCode:
    | 'WORKFLOW_MIN_DURATION_VIOLATION'
    | 'WORKFLOW_MAX_DURATION_VIOLATION'
    | 'WORKFLOW_FRAME_CADENCE_INVALID'
    | null
  violationMessage: string | null
}

export interface CoverageMapPerformanceUnit {
  perfId: string
  label: string
  category: 'vocal_required' | 'instrumental_required'
  deliveryMode: CoveragePerformanceDeliveryMode
  engine: 'comfy_ltx23'
  workflowPreset: LtxSupportedVersion
  coversIntervalNumbers: number[]
  musicalSections: string[]
  /** Janela editorial fiel à música (NUNCA alongada artificialmente para compensar mínimo do workflow). */
  editStartSec: number
  editEndSec: number
  editDurationSec: number
  /** Janela de geração no ComfyUI (com handles reais; respeita [minSec, catalogMaxSec]). */
  genStartSec: number
  genEndSec: number
  genDurationSec: number
  preHandleSec: number
  postHandleSec: number
  syncOffsetSec: number
  timingSpec: MusicSegmentTimingSpec
  workflowCheck: CoveragePerformanceWorkflowCheck
  /** Sub-trechos internos quando uma performance longa fornece múltiplos planos na montagem (com B-roll entre eles, mantendo sync). */
  reusableSubSlices: CoverageReusableSubSlice[]
  singerVisible: boolean
  participants: string[]
  instruments: string[]
  cameraDirection: string
  framingAndPerspective: string
  lightingAndAtmosphere: string
  stagingAndAudienceNote: string
  deliveryAndActingNote: string
  artisticJustification: string
  requiresInitialFrameImage: boolean
  isAlternateTake: boolean
  alternateTakeJustification: string | null
  needsHumanReview: boolean
  reviewReason: string | null
  /** Distingue autoria original da IA (v1) de ajuste artístico localizado feito pelo proprietário. */
  authoringOrigin?: CoverageAuthoringOrigin
}

export interface CoverageMapEditorialReservation {
  resId: string
  label: string
  category: 'editorial_deferred' | 'flexible' | 'optional'
  /** Diferencia material opcional complementar de cobertura obrigatória reservada ao Editor. */
  isMandatoryForTimeline: boolean
  visualSubType: CoverageEditorialVisualSubType
  startSec: number
  endSec: number
  durationSec: number
  coversIntervalNumbers: number[]
  narrativeIntent: string
  emotionalFunction: string
  desiredVisualContent: string
  continuityBefore: string
  continuityAfter: string
  identityDependencies: string[]
  scenarioAndLightingConstraints: string
  mediaResolutionMode: CoverageEditorialMediaResolutionMode
  acceptanceCriteria: string
  fallbackOptions: string[]
  needsHumanReview: boolean
  reviewReason: string | null
  artisticJustification: string
  /** Distingue autoria original da IA (v1) de ajuste artístico localizado feito pelo proprietário. */
  authoringOrigin?: CoverageAuthoringOrigin
}

export interface CoverageMapTimelineSlot {
  slotIndex: number
  startSec: number
  endSec: number
  durationSec: number
  musicalSection: string
  p03IntervalNumbers: number[]
  primaryCategory: CoverageCategory
  primarySourceType: 'performance_unit' | 'editorial_reservation'
  primaryRefId: string
  /** Fontes alternativas ou sobreposições intencionais disponíveis para a montagem. */
  alternativeRefIds: string[]
  /** Se true, este intervalo não pode desaparecer da timeline final (mesmo quando reservado ao Editor). */
  isMandatoryCoverage: boolean
  needsHumanReview: boolean
  reviewReason: string | null
  artisticJustification: string
  /** Distingue autoria original da IA (v1) de ajuste artístico localizado feito pelo proprietário. */
  authoringOrigin?: CoverageAuthoringOrigin
}

export interface CoverageMapValidationIssue {
  severity: 'error' | 'warning'
  code: string
  targetId?: string | null
  message: string
}

export interface CoverageMapValidationReport {
  valid: boolean
  masterDurationSec: number
  coveredDurationSec: number
  coverageGapSec: number
  conflictingOverlapSec: number
  intentionalAlternativeOverlapsCount: number
  allPerformanceJobsWithinWorkflowBounds: boolean
  allMandatorySlotsCovered: boolean
  noOptionalAsSoleMandatoryCoverage: boolean
  p09SecondDispatchGuardDocumented: true
  errorCount: number
  warningCount: number
  issues: CoverageMapValidationIssue[]
}

export interface CoverageMapBaselineComparison {
  /** Base comparável derivada do comportamento anterior (`requestedComfyScenePercent: 100`, backbone real — NÃO 31 intervalos crus). */
  baselineLabel: string
  baselineMethodDescription: string
  baselineSourceIntervalsCount: number
  baselinePredictedComfyJobsCount: number
  baselinePredictedInitialImagesCount: number
  baselinePredictedGenerationSec: number
  baselinePredictedFrames: number
  /** Planejamento inteligente P05 */
  smartMusicIntervalsCount: number
  smartTimelineSlotsCount: number
  smartPerformanceJobsCount: number
  smartVocalSingingJobsCount: number
  smartSpokenJobsCount: number
  smartMixedVocalSpokenJobsCount: number
  smartInstrumentalSyncedJobsCount: number
  smartEditorialDeferredMandatoryCount: number
  smartFlexibleCount: number
  smartOptionalCount: number
  smartInitialImagesNeededCount: number
  smartTotalGenerationSec: number
  smartTotalFrames: number
  /** Economia fundamentada em trabalho de geração (NÃO inventa valores financeiros USD/créditos). */
  redundantJobsAvoidedCount: number
  savedGenerationSec: number
  savedGenerationPercent: number
  savedFrames: number
  assumptions: string[]
  honestFinancialDisclaimer: string
}

export interface CoverageMapDownstreamContracts {
  p06VisualBible: {
    requiredIdentitySubjects: string[]
    requiredInstruments: string[]
    requiredStageLocations: string[]
    deferredEditorialLocations: string[]
    deferredEditorialCharacters: string[]
    visualReferenceInspectionDeferredToP06: true
    note: string
  }
  p07Storyboard: {
    upfrontPerformanceUnitIds: string[]
    deferredEditorialReservationIds: string[]
    optionalReservationIds: string[]
    doNotForceFixedQuotas: true
  }
  p08InitialMedia: {
    initialFramePerformanceIds: string[]
    initialImagesRequiredCount: number
    blocksOnDeferredEditorialBrolls: false
    note: string
  }
  p11p12Editor: {
    mandatoryEditorialReservationIds: string[]
    flexibleReservationIds: string[]
    optionalReservationIds: string[]
    reusablePerformanceUnitIds: string[]
    openAuditoryReviewSlotIndices: number[]
    note: string
  }
}

export interface CoverageMapAuthorialProvenance {
  provider: AiStudioDirectorProvider
  requestedModel: string | null
  canonicalModel: string | null
  effort: string | null
  executedAt: string
  durationMs: number
  promptSha256: string
  rawResponseSha256: string
  promptChars: number
  rawResponseChars: number
  wasContextTruncated: boolean
  cacheKey: string
  cacheHit: boolean
  rawAudioSent: false
  imagesSent: false
  webResearchExecuted: false
  atlasForcedQuotaApplied: false
  revisionsRequestedCount: number
  validationNotes: string[]
  humanEditsCount: number
  lastEditedAt: string | null
  provenanceArtifactPath: string | null
  /** Histórico explícito de intervenções artísticas humanas, nunca atribuídas ao provedor IA base. */
  humanInterventions?: CoverageMapHumanInterventionRecord[]
}

export interface CoverageMapRecord {
  schemaVersion: typeof COVERAGE_MAP_SCHEMA_VERSION
  version: number
  runId: string
  projectId: string
  approvedConceptId: string
  approvedConceptTitle: string
  brollResolutionStrategy: AiStudioBrollResolutionStrategy
  lipsyncCutDurationMode: 'intelligent' | 'custom'
  workflowPreset: LtxSupportedVersion
  masterDurationSec: number
  directorOverview: {
    artisticSummary: string
    performanceCoverageStrategy: string
    editorialBrollStrategy: string
    spokenVsSingingApproach: string
    instrumentalDistinctionApproach: string
    uncertaintyHandlingNote: string
  }
  timelineSlots: CoverageMapTimelineSlot[]
  performanceUnits: CoverageMapPerformanceUnit[]
  editorialReservations: CoverageMapEditorialReservation[]
  validation: CoverageMapValidationReport
  baselineComparison: CoverageMapBaselineComparison
  downstreamContracts: CoverageMapDownstreamContracts
  provenance: CoverageMapAuthorialProvenance
  updatedAt: string
}

export interface CoverageMapEditPatch {
  directorOverview?: Partial<CoverageMapRecord['directorOverview']>
  timelineSlotUpdates?: Array<{
    slotIndex: number
    primaryCategory?: CoverageCategory
    primarySourceType?: 'performance_unit' | 'editorial_reservation'
    primaryRefId?: string
    alternativeRefIds?: string[]
    isMandatoryCoverage?: boolean
    needsHumanReview?: boolean
    reviewReason?: string | null
    artisticJustification?: string
  }>
  performanceUnitUpdates?: Array<{
    perfId: string
    label?: string
    category?: 'vocal_required' | 'instrumental_required'
    deliveryMode?: CoveragePerformanceDeliveryMode
    preHandleSec?: number
    postHandleSec?: number
    cameraDirection?: string
    framingAndPerspective?: string
    lightingAndAtmosphere?: string
    stagingAndAudienceNote?: string
    deliveryAndActingNote?: string
    artisticJustification?: string
    needsHumanReview?: boolean
    reviewReason?: string | null
  }>
  editorialReservationUpdates?: Array<{
    resId: string
    label?: string
    category?: 'editorial_deferred' | 'flexible' | 'optional'
    isMandatoryForTimeline?: boolean
    visualSubType?: CoverageEditorialVisualSubType
    startSec?: number
    endSec?: number
    coversIntervalNumbers?: number[]
    narrativeIntent?: string
    emotionalFunction?: string
    desiredVisualContent?: string
    continuityBefore?: string
    continuityAfter?: string
    identityDependencies?: string[]
    scenarioAndLightingConstraints?: string
    mediaResolutionMode?: CoverageEditorialMediaResolutionMode
    acceptanceCriteria?: string
    fallbackOptions?: string[]
    needsHumanReview?: boolean
    reviewReason?: string | null
    artisticJustification?: string
    authoringOrigin?: CoverageAuthoringOrigin
  }>
  addPerformanceUnits?: Array<{
    perfId: string
    label: string
    category: 'vocal_required' | 'instrumental_required'
    deliveryMode: CoveragePerformanceDeliveryMode
    coversIntervalNumbers: number[]
    musicalSections: string[]
    editStartSec: number
    editEndSec: number
    preHandleSec?: number
    postHandleSec?: number
    reusableSubSlices?: CoverageReusableSubSlice[]
    singerVisible: boolean
    participants: string[]
    instruments: string[]
    cameraDirection: string
    framingAndPerspective: string
    lightingAndAtmosphere: string
    stagingAndAudienceNote: string
    deliveryAndActingNote: string
    artisticJustification: string
    requiresInitialFrameImage?: boolean
    isAlternateTake?: boolean
    alternateTakeJustification?: string | null
    needsHumanReview?: boolean
    reviewReason?: string | null
    authoringOrigin?: CoverageAuthoringOrigin
  }>
  addEditorialReservations?: Array<{
    resId: string
    label: string
    category: 'editorial_deferred' | 'flexible' | 'optional'
    isMandatoryForTimeline: boolean
    visualSubType: CoverageEditorialVisualSubType
    startSec: number
    endSec: number
    coversIntervalNumbers: number[]
    narrativeIntent: string
    emotionalFunction: string
    desiredVisualContent: string
    continuityBefore: string
    continuityAfter: string
    identityDependencies: string[]
    scenarioAndLightingConstraints: string
    mediaResolutionMode: CoverageEditorialMediaResolutionMode
    acceptanceCriteria: string
    fallbackOptions: string[]
    needsHumanReview?: boolean
    reviewReason?: string | null
    artisticJustification: string
    authoringOrigin?: CoverageAuthoringOrigin
  }>
  replaceTimelineSlots?: CoverageMapTimelineSlot[]
  interventionSummary?: string | null
  humanEditNote?: string | null
}

export const COVERAGE_WORKFLOW_FPS = 24
export const COVERAGE_WORKFLOW_PADDING_SEC = 1

/**
 * Calcula a janela de geração e valida limites de catálogo do workflow LTX (BUG-P03-05)
 * preservando SEMPRE `editStartSec` e `editEndSec` intactos (nunca estica duração editorial).
 */
export function evaluatePerformanceUnitWorkflowWindow(input: {
  editStartSec: number
  editEndSec: number
  masterDurationSec: number
  workflowPreset?: string | null
  requestedPreHandleSec?: number
  requestedPostHandleSec?: number
  allowHandleExpansionToMeetMin?: boolean
  lipsyncCutDuration?: AiStudioLipsyncCutDurationConfig | null
}): {
  editStartSec: number
  editEndSec: number
  editDurationSec: number
  genStartSec: number
  genEndSec: number
  genDurationSec: number
  preHandleSec: number
  postHandleSec: number
  syncOffsetSec: number
  timingSpec: MusicSegmentTimingSpec
  workflowCheck: CoveragePerformanceWorkflowCheck
} {
  const bounds = getLtxCutDurationBounds(input.workflowPreset)
  const master = roundTime(Math.max(0.1, input.masterDurationSec), 3)
  const editStartSec = roundTime(Math.max(0, Math.min(master, input.editStartSec)), 3)
  const editEndSec = roundTime(Math.max(editStartSec, Math.min(master, input.editEndSec)), 3)
  const editDurationSec = roundTime(Math.max(0, editEndSec - editStartSec), 3)

  const fps = COVERAGE_WORKFLOW_FPS
  const paddingSec = COVERAGE_WORKFLOW_PADDING_SEC

  const catalogMaxSec = bounds.catalogMaxSec ?? bounds.maxValidatedSec
  // Teto efetivo respeita o catálogo e eventual teto máximo explícito do usuário (modo personalizado ou teto inteligente)
  const userMaxSec =
    typeof input.lipsyncCutDuration?.maxDurationSec === 'number' &&
    Number.isFinite(input.lipsyncCutDuration.maxDurationSec)
      ? Math.min(catalogMaxSec, input.lipsyncCutDuration.maxDurationSec)
      : catalogMaxSec
  const effectiveMaxSec = Math.max(bounds.minSec, Math.min(catalogMaxSec, userMaxSec))

  // Maior genDuration que mantém `Math.floor(genDuration) + paddingSec <= effectiveMaxSec`
  const maxGenAllowed = Math.max(0.1, effectiveMaxSec - paddingSec + 0.95)
  // Menor genDuration que garante `Math.floor(genDuration) + paddingSec >= bounds.minSec`
  const minGenRequired = Math.max(0.1, bounds.minSec - paddingSec + 0.05)

  let preHandle = roundTime(Math.max(0, Math.min(editStartSec, input.requestedPreHandleSec ?? 0.45)), 3)
  let postHandle = roundTime(
    Math.max(0, Math.min(Math.max(0, master - editEndSec), input.requestedPostHandleSec ?? 0.45)),
    3,
  )

  // 1. Não deixar handles estourarem o teto do catálogo
  let genDur = roundTime(editDurationSec + preHandle + postHandle, 3)
  if (genDur > maxGenAllowed) {
    const allowedHandles = Math.max(0, roundTime(maxGenAllowed - editDurationSec, 3))
    const totalReqHandles = preHandle + postHandle
    if (totalReqHandles > 0) {
      const ratio = allowedHandles / totalReqHandles
      preHandle = roundTime(preHandle * ratio, 3)
      postHandle = roundTime(Math.max(0, allowedHandles - preHandle), 3)
    } else {
      preHandle = 0
      postHandle = 0
    }
    genDur = roundTime(editDurationSec + preHandle + postHandle, 3)
  }

  // 2. Se um intervalo editorial legítimo < minSec (ex.: 1.92s ou 2.32s) for explicitamente encaminhado ao ComfyUI,
  // tenta expandir APENAS handles (preservando editStart/editEnd + syncOffsetSec) quando permitido.
  let handleExpansionApplied = false
  if (genDur < minGenRequired && input.allowHandleExpansionToMeetMin === true) {
    const deficit = roundTime(minGenRequired - genDur, 3)
    const availPreExtra = roundTime(Math.max(0, editStartSec - preHandle), 3)
    const availPostExtra = roundTime(Math.max(0, master - editEndSec - postHandle), 3)
    if (availPreExtra + availPostExtra >= deficit - 0.001) {
      const addPre = roundTime(Math.min(availPreExtra, deficit / 2), 3)
      const remAfterPre = roundTime(Math.max(0, deficit - addPre), 3)
      const addPost = roundTime(Math.min(availPostExtra, remAfterPre), 3)
      const remAfterPost = roundTime(Math.max(0, deficit - addPre - addPost), 3)
      const extraPre2 = roundTime(Math.min(Math.max(0, availPreExtra - addPre), remAfterPost), 3)
      preHandle = roundTime(preHandle + addPre + extraPre2, 3)
      postHandle = roundTime(postHandle + addPost, 3)
      genDur = roundTime(editDurationSec + preHandle + postHandle, 3)
      handleExpansionApplied = true
    }
  }

  const genStartSec = roundTime(Math.max(0, editStartSec - preHandle), 3)
  const genEndSec = roundTime(Math.min(master, editEndSec + postHandle), 3)
  const genDurationSec = roundTime(Math.max(0, genEndSec - genStartSec), 3)
  const syncOffsetSec = roundTime(editStartSec - genStartSec, 3)

  const workflowInjectedDurationSec = Math.max(1, Math.floor(genDurationSec) + paddingSec)
  const workflowComputedFrames = workflowInjectedDurationSec * fps + 1
  const workflowSatisfies8nPlus1 = (workflowComputedFrames - 1) % 8 === 0
  const workflowRawVideoDurationSec = roundTime(workflowComputedFrames / fps, 3)

  const withinCatalogMin = workflowInjectedDurationSec >= bounds.minSec
  const withinCatalogMax = workflowInjectedDurationSec <= effectiveMaxSec
  const withinWorkflowBounds = withinCatalogMin && withinCatalogMax && workflowSatisfies8nPlus1

  let violationCode: CoveragePerformanceWorkflowCheck['violationCode'] = null
  let violationMessage: string | null = null
  if (!withinCatalogMin) {
    violationCode = 'WORKFLOW_MIN_DURATION_VIOLATION'
    violationMessage =
      `Job ComfyUI planejado com ${workflowInjectedDurationSec}s (${workflowComputedFrames}f, gen=${genDurationSec.toFixed(2)}s, edit=${editDurationSec.toFixed(2)}s) ` +
      `está abaixo do mínimo declarado de ${bounds.minSec}s (${bounds.minSec * fps + 1}f) para ${bounds.preset}. ` +
      `Não esticar a duração editorial: expandir handles seguros (>= ${(bounds.minSec - paddingSec).toFixed(1)}s de áudio) ou mover o trecho curto para cobertura editorial.`
  } else if (!withinCatalogMax) {
    violationCode = 'WORKFLOW_MAX_DURATION_VIOLATION'
    violationMessage =
      `Job ComfyUI planejado com ${workflowInjectedDurationSec}s (${workflowComputedFrames}f, gen=${genDurationSec.toFixed(2)}s, edit=${editDurationSec.toFixed(2)}s) ` +
      `excede o limite máximo de ${effectiveMaxSec}s (${effectiveMaxSec * fps + 1}f) para ${bounds.preset}. ` +
      `Divida em unidades menores respeitando frases musicais.`
  } else if (!workflowSatisfies8nPlus1) {
    violationCode = 'WORKFLOW_FRAME_CADENCE_INVALID'
    violationMessage = `Contagem de frames (${workflowComputedFrames}) não satisfaz a cadência 8n+1 exigida pelo LTX-2.3.`
  }

  const timingSpec: MusicSegmentTimingSpec = {
    editStartSec,
    editEndSec,
    editDurationSec,
    genStartSec,
    genEndSec,
    genDurationSec,
    syncOffsetSec,
    workflowInjectedDurationSec,
    workflowFps: fps,
    workflowComputedFrames,
    workflowSatisfies8nPlus1,
    workflowRawVideoDurationSec,
    workflowCatalogMaxSec: effectiveMaxSec,
    withinWorkflowCatalogLimit: withinWorkflowBounds,
    timelineUsageNote: handleExpansionApplied
      ? `Intervalo editorial fiel (${editDurationSec.toFixed(2)}s) preservado; handles expandidos exclusivamente para atingir o piso técnico de ${bounds.minSec}s do ${bounds.preset} com syncOffsetSec=${syncOffsetSec.toFixed(2)}s.`
      : `Intervalo editorial (${editDurationSec.toFixed(2)}s) sincronizado via syncOffsetSec=${syncOffsetSec.toFixed(2)}s (vídeo bruto ${workflowInjectedDurationSec}s / ${workflowComputedFrames}f).`,
  }

  return {
    editStartSec,
    editEndSec,
    editDurationSec,
    genStartSec,
    genEndSec,
    genDurationSec,
    preHandleSec: roundTime(editStartSec - genStartSec, 3),
    postHandleSec: roundTime(genEndSec - editEndSec, 3),
    syncOffsetSec,
    timingSpec,
    workflowCheck: {
      workflowPreset: bounds.preset,
      workflowFps: fps,
      workflowPaddingSec: paddingSec,
      workflowCatalogMinSec: bounds.minSec,
      workflowCatalogMaxSec: effectiveMaxSec,
      realRenderValidatedMaxSec: bounds.realRenderValidatedMaxSec ?? null,
      workflowInjectedDurationSec,
      workflowComputedFrames,
      workflowSatisfies8nPlus1,
      workflowRawVideoDurationSec,
      withinCatalogMin,
      withinCatalogMax,
      withinWorkflowBounds,
      handleExpansionApplied,
      p09SecondDispatchGuardRequired: true,
      violationCode,
      violationMessage,
    },
  }
}

/**
 * Valida tecnicamente um Mapa de Cobertura Cinematográfica SEM jamais impor cotas fixas
 * ou alterar silenciosamente decisões artísticas da IA.
 */
export function validateCoverageMapDocument(input: {
  masterDurationSec: number
  workflowPreset?: string | null
  lipsyncCutDuration?: AiStudioLipsyncCutDurationConfig | null
  timelineSlots: CoverageMapTimelineSlot[]
  performanceUnits: CoverageMapPerformanceUnit[]
  editorialReservations: CoverageMapEditorialReservation[]
  registeredBandMemberNames?: string[]
  reviewedCuts?: readonly MusicSegment[]
}): CoverageMapValidationReport {
  const issues: CoverageMapValidationIssue[] = []
  const master = roundTime(Math.max(0, input.masterDurationSec), 3)

  const perfById = new Map<string, CoverageMapPerformanceUnit>()
  for (const perf of input.performanceUnits) {
    if (perfById.has(perf.perfId)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_PERFORMANCE_ID',
        targetId: perf.perfId,
        message: `Identificador de performance duplicado: ${perf.perfId}.`,
      })
    }
    perfById.set(perf.perfId, perf)
  }

  const resById = new Map<string, CoverageMapEditorialReservation>()
  for (const res of input.editorialReservations) {
    if (resById.has(res.resId)) {
      issues.push({
        severity: 'error',
        code: 'DUPLICATE_RESERVATION_ID',
        targetId: res.resId,
        message: `Identificador de reserva editorial duplicado: ${res.resId}.`,
      })
    }
    resById.set(res.resId, res)
  }

  // 1. Cobertura temporal integral [0.00, masterDurationSec] sem lacunas nem sobreposições conflitantes
  const sortedSlots = [...input.timelineSlots].sort((a, b) => a.startSec - b.startSec || a.slotIndex - b.slotIndex)
  let coverageGapSec = 0
  let conflictingOverlapSec = 0
  let coveredDurationSec = 0
  let intentionalAlternativeOverlapsCount = 0
  let allMandatorySlotsCovered = true
  let noOptionalAsSoleMandatoryCoverage = true

  if (sortedSlots.length === 0) {
    allMandatorySlotsCovered = false
    coverageGapSec = master
    issues.push({
      severity: 'error',
      code: 'EMPTY_TIMELINE_SLOTS',
      message: 'O mapa de cobertura não possui faixas temporais cobrindo a música.',
    })
  } else {
    if (sortedSlots[0]!.startSec > 0.15) {
      coverageGapSec = roundTime(coverageGapSec + sortedSlots[0]!.startSec, 3)
      allMandatorySlotsCovered = false
      issues.push({
        severity: 'error',
        code: 'TIMELINE_START_GAP',
        targetId: `slot-${sortedSlots[0]!.slotIndex}`,
        message: `Lacuna inicial não planejada entre 0.00s e ${sortedSlots[0]!.startSec.toFixed(2)}s.`,
      })
    }

    let prevEnd = 0
    for (let i = 0; i < sortedSlots.length; i += 1) {
      const slot = sortedSlots[i]!
      if (!Number.isFinite(slot.startSec) || !Number.isFinite(slot.endSec) || slot.endSec <= slot.startSec) {
        allMandatorySlotsCovered = false
        issues.push({
          severity: 'error',
          code: 'INVALID_SLOT_TIMESTAMPS',
          targetId: `slot-${slot.slotIndex}`,
          message: `Timestamps inválidos no slot #${slot.slotIndex} (${slot.startSec}s -> ${slot.endSec}s).`,
        })
        continue
      }
      if (slot.endSec > master + 0.15) {
        issues.push({
          severity: 'error',
          code: 'SLOT_EXCEEDS_MASTER_DURATION',
          targetId: `slot-${slot.slotIndex}`,
          message: `Slot #${slot.slotIndex} ultrapassa a duração do master (${slot.endSec.toFixed(2)}s > ${master.toFixed(2)}s).`,
        })
      }
      if (i > 0) {
        const delta = roundTime(slot.startSec - prevEnd, 3)
        if (delta > 0.12) {
          coverageGapSec = roundTime(coverageGapSec + delta, 3)
          allMandatorySlotsCovered = false
          issues.push({
            severity: 'error',
            code: 'UNPLANNED_TIMELINE_GAP',
            targetId: `slot-${slot.slotIndex}`,
            message: `Lacuna temporal não planejada de ${delta.toFixed(2)}s entre ${prevEnd.toFixed(2)}s e ${slot.startSec.toFixed(2)}s.`,
          })
        } else if (delta < -0.12) {
          conflictingOverlapSec = roundTime(conflictingOverlapSec + Math.abs(delta), 3)
          issues.push({
            severity: 'error',
            code: 'CONFLICTING_TIMELINE_OVERLAP',
            targetId: `slot-${slot.slotIndex}`,
            message: `Sobreposição conflitante de ${Math.abs(delta).toFixed(2)}s na cobertura primária entre slot #${sortedSlots[i - 1]!.slotIndex} e #${slot.slotIndex}. Use alternativeRefIds para sobreposições intencionais.`,
          })
        }
      }
      coveredDurationSec = roundTime(coveredDurationSec + (slot.endSec - slot.startSec), 3)
      prevEnd = slot.endSec

      // Verifica integridade da referência primária
      if (slot.primarySourceType === 'performance_unit') {
        const perf = perfById.get(slot.primaryRefId)
        if (!perf) {
          allMandatorySlotsCovered = false
          issues.push({
            severity: 'error',
            code: 'MISSING_PRIMARY_PERFORMANCE_REF',
            targetId: `slot-${slot.slotIndex}`,
            message: `Slot #${slot.slotIndex} aponta para performance inexistente "${slot.primaryRefId}".`,
          })
        } else if (perf.editStartSec > slot.startSec + 0.25 || perf.editEndSec < slot.endSec - 0.25) {
          issues.push({
            severity: 'error',
            code: 'PERFORMANCE_WINDOW_MISMATCH',
            targetId: perf.perfId,
            message: `Performance ${perf.perfId} (${perf.editStartSec.toFixed(2)}–${perf.editEndSec.toFixed(2)}s) não cobre integralmente o slot #${slot.slotIndex} (${slot.startSec.toFixed(2)}–${slot.endSec.toFixed(2)}s).`,
          })
        }
      } else {
        const res = resById.get(slot.primaryRefId)
        if (!res) {
          allMandatorySlotsCovered = false
          issues.push({
            severity: 'error',
            code: 'MISSING_PRIMARY_RESERVATION_REF',
            targetId: `slot-${slot.slotIndex}`,
            message: `Slot #${slot.slotIndex} aponta para reserva editorial inexistente "${slot.primaryRefId}".`,
          })
        } else if (res.category === 'optional' && slot.isMandatoryCoverage) {
          noOptionalAsSoleMandatoryCoverage = false
          issues.push({
            severity: 'error',
            code: 'OPTIONAL_AS_SOLE_MANDATORY_COVERAGE',
            targetId: res.resId,
            message: `Slot obrigatório #${slot.slotIndex} não pode depender exclusivamente de item "optional" (${res.resId}). Use "editorial_deferred" ou "flexible" com isMandatoryForTimeline=true.`,
          })
        }
      }

      if (slot.primaryCategory === 'optional' && slot.isMandatoryCoverage) {
        noOptionalAsSoleMandatoryCoverage = false
        issues.push({
          severity: 'error',
          code: 'OPTIONAL_CATEGORY_ON_MANDATORY_SLOT',
          targetId: `slot-${slot.slotIndex}`,
          message: `Slot #${slot.slotIndex} marcado como cobertura obrigatória não pode ter categoria primária "optional".`,
        })
      }

      for (const altId of slot.alternativeRefIds ?? []) {
        if (!perfById.has(altId) && !resById.has(altId)) {
          issues.push({
            severity: 'warning',
            code: 'UNKNOWN_ALTERNATIVE_REF',
            targetId: `slot-${slot.slotIndex}`,
            message: `Alternativa "${altId}" referenciada no slot #${slot.slotIndex} não foi encontrada.`,
          })
        } else {
          intentionalAlternativeOverlapsCount += 1
        }
      }
    }

    const tailGap = roundTime(master - prevEnd, 3)
    if (tailGap > 0.15) {
      coverageGapSec = roundTime(coverageGapSec + tailGap, 3)
      allMandatorySlotsCovered = false
      issues.push({
        severity: 'error',
        code: 'TIMELINE_END_GAP',
        message: `Lacuna final não planejada entre ${prevEnd.toFixed(2)}s e ${master.toFixed(2)}s (${tailGap.toFixed(2)}s descobertos).`,
      })
    }
  }

  // 2. Validação técnica de limites do workflow em TODAS as performances planejadas (BUG-P03-05)
  let allPerformanceJobsWithinWorkflowBounds = true
  for (const perf of input.performanceUnits) {
    if (perf.editEndSec <= perf.editStartSec || perf.editStartSec < -0.01 || perf.editEndSec > master + 0.15) {
      allPerformanceJobsWithinWorkflowBounds = false
      issues.push({
        severity: 'error',
        code: 'INVALID_PERFORMANCE_TIMESTAMPS',
        targetId: perf.perfId,
        message: `Performance ${perf.perfId} possui janela editorial inválida (${perf.editStartSec}s -> ${perf.editEndSec}s).`,
      })
      continue
    }
    const check = evaluatePerformanceUnitWorkflowWindow({
      editStartSec: perf.editStartSec,
      editEndSec: perf.editEndSec,
      masterDurationSec: master,
      workflowPreset: perf.workflowPreset ?? input.workflowPreset,
      requestedPreHandleSec: perf.preHandleSec,
      requestedPostHandleSec: perf.postHandleSec,
      allowHandleExpansionToMeetMin: false,
      lipsyncCutDuration: input.lipsyncCutDuration,
    }).workflowCheck

    if (!check.withinWorkflowBounds) {
      allPerformanceJobsWithinWorkflowBounds = false
      issues.push({
        severity: 'error',
        code: check.violationCode ?? 'WORKFLOW_BOUNDS_VIOLATION',
        targetId: perf.perfId,
        message: `${perf.perfId}: ${check.violationMessage ?? 'Fora dos limites declarados do workflow LTX.'}`,
      })
    }

    // Validação de reutilização parcial: sub-slices nunca podem sair da janela editorial da própria performance
    for (const slice of perf.reusableSubSlices ?? []) {
      if (
        slice.endSec <= slice.startSec ||
        slice.startSec < perf.editStartSec - 0.1 ||
        slice.endSec > perf.editEndSec + 0.1
      ) {
        issues.push({
          severity: 'error',
          code: 'INVALID_REUSABLE_SUBSLICE',
          targetId: perf.perfId,
          message: `Sub-trecho reutilizável (${slice.startSec}–${slice.endSec}s) da performance ${perf.perfId} sai do intervalo musical original (${perf.editStartSec}–${perf.editEndSec}s). Proibido reutilizar boca em trechos de outras palavras.`,
        })
      }
    }

    // Proteção contra prompts de canto em falas (Seção 9)
    if (
      perf.deliveryMode === 'spoken' &&
      /\b(cantando|canta\s+com\s+vibrato|solta\s+a\s+voz\s+no\s+refrão|singing\s+chorus)\b/i.test(
        perf.deliveryAndActingNote,
      )
    ) {
      issues.push({
        severity: 'warning',
        code: 'SPOKEN_DELIVERY_MENTIONS_SINGING',
        targetId: perf.perfId,
        message: `Performance falada ${perf.perfId} descreve canto em deliveryAndActingNote; preserve direção de atuação falada natural.`,
      })
    }
  }

  // 3. Integridade das reservas editoriais (Seção 11 — metadados suficientes sem prompts finais)
  for (const res of input.editorialReservations) {
    if (res.endSec <= res.startSec) {
      issues.push({
        severity: 'error',
        code: 'INVALID_RESERVATION_TIMESTAMPS',
        targetId: res.resId,
        message: `Reserva editorial ${res.resId} possui janela inválida (${res.startSec}s -> ${res.endSec}s).`,
      })
    }
    if (
      !res.narrativeIntent.trim() ||
      !res.emotionalFunction.trim() ||
      !res.desiredVisualContent.trim() ||
      !res.acceptanceCriteria.trim()
    ) {
      issues.push({
        severity: 'error',
        code: 'INCOMPLETE_EDITORIAL_RESERVATION_BRIEF',
        targetId: res.resId,
        message: `Reserva editorial ${res.resId} deve conter intenção narrativa, função emocional, conteúdo visual desejado e critério de aceitação.`,
      })
    }
  }

  for (const cut of input.reviewedCuts ?? []) {
    const choice = cut.reviewedChoice
    if (!choice) continue
    const minimumOverlapSec = Math.min(0.12, (cut.end - cut.start) / 2)
    const slots = input.timelineSlots.filter((slot) =>
      Math.min(slot.endSec, cut.end) - Math.max(slot.startSec, cut.start) > minimumOverlapSec)
    const appropriate = slots.filter((slot) => {
      const performance = perfById.get(slot.primaryRefId)
      if (choice === 'canto') return performance?.deliveryMode === 'singing' || performance?.deliveryMode === 'mixed_vocal_spoken'
      if (choice === 'banda_instrumental') return performance?.deliveryMode === 'instrumental_synced'
      if (choice === 'plateia') return resById.get(slot.primaryRefId)?.visualSubType === 'audience_reaction'
      return performance?.deliveryMode === 'instrumental_synced' || resById.has(slot.primaryRefId)
    })
    if (appropriate.length === 0 || (choice === 'instrumental' && appropriate.length !== slots.length)) {
      issues.push({
        severity: 'error',
        code: 'REVIEWED_MUSIC_COVERAGE_MISSING',
        targetId: cut.id,
        message: `Use ${MUSIC_STRUCTURE_CHOICE_LABELS[choice]} como cobertura principal na janela confirmada de ${cut.start.toFixed(2)} a ${cut.end.toFixed(2)} s.`,
      })
    }
  }

  const errorCount = issues.filter((i) => i.severity === 'error').length
  const warningCount = issues.filter((i) => i.severity === 'warning').length

  return {
    valid: errorCount === 0,
    masterDurationSec: master,
    coveredDurationSec: roundTime(coveredDurationSec, 3),
    coverageGapSec: roundTime(coverageGapSec, 3),
    conflictingOverlapSec: roundTime(conflictingOverlapSec, 3),
    intentionalAlternativeOverlapsCount,
    allPerformanceJobsWithinWorkflowBounds,
    allMandatorySlotsCovered,
    noOptionalAsSoleMandatoryCoverage,
    p09SecondDispatchGuardDocumented: true,
    errorCount,
    warningCount,
    issues,
  }
}

/**
 * Calcula comparação comparável Antes (CONF-P05-QUOTA-01: 100% ComfyUI sobre o mesmo backbone)
 * vs Depois (Mapa Inteligente P05), documentando hipóteses e sem inventar valores financeiros.
 */
export function buildCoverageBaselineComparison(input: {
  musicIntervalsCount: number
  baselineBackboneJobs: Array<{
    editDurationSec: number
    genDurationSec: number
    workflowInjectedDurationSec: number
    workflowComputedFrames: number
  }>
  timelineSlots: CoverageMapTimelineSlot[]
  performanceUnits: CoverageMapPerformanceUnit[]
  editorialReservations: CoverageMapEditorialReservation[]
  workflowPreset?: string | null
}): CoverageMapBaselineComparison {
  const bounds = getLtxCutDurationBounds(input.workflowPreset)
  const baselinePredictedComfyJobsCount = input.baselineBackboneJobs.length
  const baselinePredictedInitialImagesCount = baselinePredictedComfyJobsCount
  const baselinePredictedGenerationSec = roundTime(
    input.baselineBackboneJobs.reduce((acc, j) => acc + j.workflowInjectedDurationSec, 0),
    2,
  )
  const baselinePredictedFrames = input.baselineBackboneJobs.reduce(
    (acc, j) => acc + j.workflowComputedFrames,
    0,
  )

  const smartPerformanceJobsCount = input.performanceUnits.length
  const smartVocalSingingJobsCount = input.performanceUnits.filter(
    (p) => p.category === 'vocal_required' && p.deliveryMode === 'singing',
  ).length
  const smartSpokenJobsCount = input.performanceUnits.filter(
    (p) => p.category === 'vocal_required' && p.deliveryMode === 'spoken',
  ).length
  const smartMixedVocalSpokenJobsCount = input.performanceUnits.filter(
    (p) => p.category === 'vocal_required' && p.deliveryMode === 'mixed_vocal_spoken',
  ).length
  const smartInstrumentalSyncedJobsCount = input.performanceUnits.filter(
    (p) => p.category === 'instrumental_required',
  ).length

  const smartEditorialDeferredMandatoryCount = input.editorialReservations.filter(
    (r) => r.category === 'editorial_deferred' && r.isMandatoryForTimeline,
  ).length
  const smartFlexibleCount = input.editorialReservations.filter((r) => r.category === 'flexible').length
  const smartOptionalCount = input.editorialReservations.filter((r) => r.category === 'optional').length

  const smartInitialImagesNeededCount = input.performanceUnits.filter(
    (p) => p.requiresInitialFrameImage,
  ).length
  const smartTotalGenerationSec = roundTime(
    input.performanceUnits.reduce((acc, p) => acc + p.workflowCheck.workflowInjectedDurationSec, 0),
    2,
  )
  const smartTotalFrames = input.performanceUnits.reduce(
    (acc, p) => acc + p.workflowCheck.workflowComputedFrames,
    0,
  )

  const redundantJobsAvoidedCount = Math.max(
    0,
    baselinePredictedComfyJobsCount - smartPerformanceJobsCount,
  )
  const savedGenerationSec = roundTime(
    Math.max(0, baselinePredictedGenerationSec - smartTotalGenerationSec),
    2,
  )
  const savedGenerationPercent =
    baselinePredictedGenerationSec > 0
      ? roundTime((savedGenerationSec / baselinePredictedGenerationSec) * 100, 1)
      : 0
  const savedFrames = Math.max(0, baselinePredictedFrames - smartTotalFrames)

  return {
    baselineLabel: `Baseline anterior (CONF-P05-QUOTA-01: 100% ComfyUI ${bounds.preset})`,
    baselineMethodDescription:
      `Simulação determinística do comportamento pré-P05 em AiStudioStoryboardService.ts (requestedComfyScenePercent=100, requestedBrollScenePercent=0) ` +
      `aplicada ao mesmo áudio e aos mesmos ${input.musicIntervalsCount} intervalos P03 com divisão de backbone e reconciliação forçada para 100% ComfyUI ` +
      `(não trata os ${input.musicIntervalsCount} intervalos musicais crus como se fossem automaticamente ${input.musicIntervalsCount} jobs).`,
    baselineSourceIntervalsCount: input.musicIntervalsCount,
    baselinePredictedComfyJobsCount,
    baselinePredictedInitialImagesCount,
    baselinePredictedGenerationSec,
    baselinePredictedFrames,
    smartMusicIntervalsCount: input.musicIntervalsCount,
    smartTimelineSlotsCount: input.timelineSlots.length,
    smartPerformanceJobsCount,
    smartVocalSingingJobsCount,
    smartSpokenJobsCount,
    smartMixedVocalSpokenJobsCount,
    smartInstrumentalSyncedJobsCount,
    smartEditorialDeferredMandatoryCount,
    smartFlexibleCount,
    smartOptionalCount,
    smartInitialImagesNeededCount,
    smartTotalGenerationSec,
    smartTotalFrames,
    redundantJobsAvoidedCount,
    savedGenerationSec,
    savedGenerationPercent,
    savedFrames,
    assumptions: [
      `Ambos os cenários usam a mesma fórmula de vídeo bruto do ${bounds.preset}: floor(genDurationSec) + 1s a 24 fps (frames = 24 × D + 1, cadência 8n+1).`,
      'O baseline anterior contabiliza 1 imagem inicial Flow + 1 vídeo ComfyUI para cada cena forçada pelo modo 100% ComfyUI.',
      'O Mapa Inteligente P05 contabiliza na fase inicial apenas as performances necessárias (vocal_required e instrumental_required); os trechos editorial_deferred ficam reservados para resolução no Editor com IA (P11/P12), podendo reutilizar mídia, gerar imagens ou B-rolls pontuais conforme necessidade real da montagem.',
      'Limites de duração de catálogo (4–24 s no HQ-A) ainda aguardam comprovação de qualidade audiovisual em GPU real nas etapas P09/P10.',
    ],
    honestFinancialDisclaimer:
      'Estimativas técnicas baseadas exclusivamente em quantidade de jobs, segundos de geração e frames previstos. Não constituem custo financeiro comprovado em USD ou créditos Flow; os custos efetivos serão medidos apenas na execução real (P08–P10).',
  }
}

/**
 * Deriva os contratos estruturados de consumo para P06, P07, P08 e P11/P12 (sem executá-los).
 */
export function buildCoverageDownstreamContracts(input: {
  approvedConceptLocations: string[]
  singerName: string
  performanceUnits: CoverageMapPerformanceUnit[]
  editorialReservations: CoverageMapEditorialReservation[]
  timelineSlots: CoverageMapTimelineSlot[]
}): CoverageMapDownstreamContracts {
  const perfSubjects = new Set<string>()
  const perfInstruments = new Set<string>()
  for (const p of input.performanceUnits) {
    if (p.singerVisible && input.singerName.trim()) perfSubjects.add(input.singerName.trim())
    for (const part of p.participants) {
      if (part.trim()) perfSubjects.add(part.trim())
    }
    for (const inst of p.instruments) {
      if (inst.trim()) perfInstruments.add(inst.trim())
    }
  }

  const deferredChars = new Set<string>()
  const deferredLocs = new Set<string>()
  for (const r of input.editorialReservations) {
    for (const dep of r.identityDependencies) {
      if (dep.trim() && !perfSubjects.has(dep.trim())) deferredChars.add(dep.trim())
    }
    if (
      r.visualSubType === 'family_narrative' ||
      r.visualSubType === 'empty_chair_symbol' ||
      r.visualSubType === 'parents_prayer'
    ) {
      deferredLocs.add('Sala de jantar residencial (narrativa doméstica reservada ao Editor)')
    }
  }

  const stageLocations = input.approvedConceptLocations.filter(
    (loc) => !/resid[êe]ncia|sala\s+de\s+jantar|casa|cozinha/i.test(loc),
  )

  return {
    p06VisualBible: {
      requiredIdentitySubjects: Array.from(perfSubjects),
      requiredInstruments: Array.from(perfInstruments),
      requiredStageLocations: stageLocations.length > 0 ? stageLocations : input.approvedConceptLocations.slice(0, 1),
      deferredEditorialLocations: Array.from(deferredLocs),
      deferredEditorialCharacters: Array.from(deferredChars),
      visualReferenceInspectionDeferredToP06: true,
      note:
        'P06 deve gerar primeiro as referências realmente exigidas pelas performances planejadas e inspecionar visualmente CharacterSheet/BandSheet oficiais (get_artist_references / visão). Referências exclusivas de B-rolls editoriais podem permanecer catalogadas sem bloquear a produção inicial.',
    },
    p07Storyboard: {
      upfrontPerformanceUnitIds: input.performanceUnits.map((p) => p.perfId),
      deferredEditorialReservationIds: input.editorialReservations
        .filter((r) => r.category === 'editorial_deferred' || r.category === 'flexible')
        .map((r) => r.resId),
      optionalReservationIds: input.editorialReservations
        .filter((r) => r.category === 'optional')
        .map((r) => r.resId),
      doNotForceFixedQuotas: true,
    },
    p08InitialMedia: {
      initialFramePerformanceIds: input.performanceUnits
        .filter((p) => p.requiresInitialFrameImage)
        .map((p) => p.perfId),
      initialImagesRequiredCount: input.performanceUnits.filter((p) => p.requiresInitialFrameImage).length,
      blocksOnDeferredEditorialBrolls: false,
      note:
        'Na P08 (Images First, Videos Second), a barreira exige 100% das imagens das performances planejadas; trechos editorial_deferred são isentos (deferred_to_editor) e não bloqueiam o avanço para os vídeos de performance.',
    },
    p11p12Editor: {
      mandatoryEditorialReservationIds: input.editorialReservations
        .filter((r) => r.isMandatoryForTimeline)
        .map((r) => r.resId),
      flexibleReservationIds: input.editorialReservations
        .filter((r) => r.category === 'flexible')
        .map((r) => r.resId),
      optionalReservationIds: input.editorialReservations
        .filter((r) => r.category === 'optional')
        .map((r) => r.resId),
      reusablePerformanceUnitIds: input.performanceUnits
        .filter((p) => p.reusableSubSlices.length > 1 || p.editDurationSec >= 12)
        .map((p) => p.perfId),
      openAuditoryReviewSlotIndices: input.timelineSlots
        .filter((s) => s.needsHumanReview)
        .map((s) => s.slotIndex),
      note:
        'Na montagem (P11/P12), o Editor recebe todas as reservas obrigatórias, intenções narrativas, dependências de continuidade/identidade e sub-trechos reutilizáveis das performances longas (com syncOffsetSec preservado) para resolver os B-rolls com liberdade cinematográfica.',
    },
  }
}

/**
 * Aplica edição humana incremental ao Mapa de Cobertura sem reiniciar a produção,
 * revalidando automaticamente limites de workflow, cobertura integral e comparativo.
 */
export function applyCoverageMapEditPatch(
  current: CoverageMapRecord,
  patch: CoverageMapEditPatch,
  options?: {
    lipsyncCutDuration?: AiStudioLipsyncCutDurationConfig | null
    approvedConceptLocations?: string[]
    singerName?: string
  },
): CoverageMapRecord {
  const nextDirectorOverview = patch.directorOverview
    ? { ...current.directorOverview, ...patch.directorOverview }
    : current.directorOverview

  const perfPatchById = new Map((patch.performanceUnitUpdates ?? []).map((u) => [u.perfId, u]))
  const updatedPerformanceUnits: CoverageMapPerformanceUnit[] = current.performanceUnits.map((perf) => {
    const upd = perfPatchById.get(perf.perfId)
    if (!upd) return perf
    const preHandle = upd.preHandleSec !== undefined ? upd.preHandleSec : perf.preHandleSec
    const postHandle = upd.postHandleSec !== undefined ? upd.postHandleSec : perf.postHandleSec
    const rechecked = evaluatePerformanceUnitWorkflowWindow({
      editStartSec: perf.editStartSec,
      editEndSec: perf.editEndSec,
      masterDurationSec: current.masterDurationSec,
      workflowPreset: perf.workflowPreset,
      requestedPreHandleSec: preHandle,
      requestedPostHandleSec: postHandle,
      allowHandleExpansionToMeetMin: false,
      lipsyncCutDuration: options?.lipsyncCutDuration,
    })
    return {
      ...perf,
      ...(upd.label !== undefined ? { label: upd.label } : {}),
      ...(upd.category !== undefined ? { category: upd.category } : {}),
      ...(upd.deliveryMode !== undefined ? { deliveryMode: upd.deliveryMode } : {}),
      ...(upd.cameraDirection !== undefined ? { cameraDirection: upd.cameraDirection } : {}),
      ...(upd.framingAndPerspective !== undefined
        ? { framingAndPerspective: upd.framingAndPerspective }
        : {}),
      ...(upd.lightingAndAtmosphere !== undefined
        ? { lightingAndAtmosphere: upd.lightingAndAtmosphere }
        : {}),
      ...(upd.stagingAndAudienceNote !== undefined
        ? { stagingAndAudienceNote: upd.stagingAndAudienceNote }
        : {}),
      ...(upd.deliveryAndActingNote !== undefined
        ? { deliveryAndActingNote: upd.deliveryAndActingNote }
        : {}),
      ...(upd.artisticJustification !== undefined
        ? { artisticJustification: upd.artisticJustification }
        : {}),
      ...(upd.needsHumanReview !== undefined ? { needsHumanReview: upd.needsHumanReview } : {}),
      ...(upd.reviewReason !== undefined ? { reviewReason: upd.reviewReason } : {}),
      genStartSec: rechecked.genStartSec,
      genEndSec: rechecked.genEndSec,
      genDurationSec: rechecked.genDurationSec,
      preHandleSec: rechecked.preHandleSec,
      postHandleSec: rechecked.postHandleSec,
      syncOffsetSec: rechecked.syncOffsetSec,
      timingSpec: rechecked.timingSpec,
      workflowCheck: rechecked.workflowCheck,
    }
  })

  const existingPerfIds = new Set(updatedPerformanceUnits.map((p) => p.perfId))
  const addedPerformanceUnits: CoverageMapPerformanceUnit[] = (patch.addPerformanceUnits ?? []).map(
    (add) => {
      if (existingPerfIds.has(add.perfId)) {
        throw new Error(`COVERAGE_MAP_DUPLICATE_PERF_ID: Performance "${add.perfId}" já existe no mapa.`)
      }
      existingPerfIds.add(add.perfId)
      const evaluated = evaluatePerformanceUnitWorkflowWindow({
        editStartSec: add.editStartSec,
        editEndSec: add.editEndSec,
        masterDurationSec: current.masterDurationSec,
        workflowPreset: current.workflowPreset,
        requestedPreHandleSec: add.preHandleSec ?? 0.55,
        requestedPostHandleSec: add.postHandleSec ?? 0.55,
        allowHandleExpansionToMeetMin: false,
        lipsyncCutDuration: options?.lipsyncCutDuration,
      })
      return {
        perfId: add.perfId,
        label: add.label,
        category: add.category,
        deliveryMode: add.deliveryMode,
        engine: 'comfy_ltx23',
        workflowPreset: current.workflowPreset,
        coversIntervalNumbers: [...add.coversIntervalNumbers],
        musicalSections: [...add.musicalSections],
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
        reusableSubSlices:
          add.reusableSubSlices && add.reusableSubSlices.length > 0
            ? add.reusableSubSlices
            : [
                {
                  startSec: evaluated.editStartSec,
                  endSec: evaluated.editEndSec,
                  purpose: add.label,
                  canIntercutWithBroll: false,
                },
              ],
        singerVisible: add.singerVisible,
        participants: [...add.participants],
        instruments: [...add.instruments],
        cameraDirection: add.cameraDirection,
        framingAndPerspective: add.framingAndPerspective,
        lightingAndAtmosphere: add.lightingAndAtmosphere,
        stagingAndAudienceNote: add.stagingAndAudienceNote,
        deliveryAndActingNote: add.deliveryAndActingNote,
        artisticJustification: add.artisticJustification,
        requiresInitialFrameImage: add.requiresInitialFrameImage ?? true,
        isAlternateTake: add.isAlternateTake ?? false,
        alternateTakeJustification: add.alternateTakeJustification ?? null,
        needsHumanReview: add.needsHumanReview ?? false,
        reviewReason: add.reviewReason ?? null,
        authoringOrigin: add.authoringOrigin ?? 'human_localized_adjustment',
      }
    },
  )

  const nextPerformanceUnits = [...updatedPerformanceUnits, ...addedPerformanceUnits].sort(
    (a, b) => a.editStartSec - b.editStartSec || a.editEndSec - b.editEndSec,
  )

  const resPatchById = new Map((patch.editorialReservationUpdates ?? []).map((u) => [u.resId, u]))
  const updatedEditorialReservations: CoverageMapEditorialReservation[] =
    current.editorialReservations.map((res) => {
      const upd = resPatchById.get(res.resId)
      if (!upd) return res
      const startSec = upd.startSec !== undefined ? roundTime(upd.startSec, 3) : res.startSec
      const endSec = upd.endSec !== undefined ? roundTime(upd.endSec, 3) : res.endSec
      const durationSec = roundTime(Math.max(0, endSec - startSec), 3)
      return {
        ...res,
        ...(upd.label !== undefined ? { label: upd.label } : {}),
        ...(upd.category !== undefined ? { category: upd.category } : {}),
        ...(upd.isMandatoryForTimeline !== undefined
          ? { isMandatoryForTimeline: upd.isMandatoryForTimeline }
          : {}),
        ...(upd.visualSubType !== undefined ? { visualSubType: upd.visualSubType } : {}),
        startSec,
        endSec,
        durationSec,
        ...(upd.coversIntervalNumbers !== undefined
          ? { coversIntervalNumbers: [...upd.coversIntervalNumbers] }
          : {}),
        ...(upd.narrativeIntent !== undefined ? { narrativeIntent: upd.narrativeIntent } : {}),
        ...(upd.emotionalFunction !== undefined ? { emotionalFunction: upd.emotionalFunction } : {}),
        ...(upd.desiredVisualContent !== undefined
          ? { desiredVisualContent: upd.desiredVisualContent }
          : {}),
        ...(upd.continuityBefore !== undefined ? { continuityBefore: upd.continuityBefore } : {}),
        ...(upd.continuityAfter !== undefined ? { continuityAfter: upd.continuityAfter } : {}),
        ...(upd.identityDependencies !== undefined
          ? { identityDependencies: upd.identityDependencies }
          : {}),
        ...(upd.scenarioAndLightingConstraints !== undefined
          ? { scenarioAndLightingConstraints: upd.scenarioAndLightingConstraints }
          : {}),
        ...(upd.mediaResolutionMode !== undefined
          ? { mediaResolutionMode: upd.mediaResolutionMode }
          : {}),
        ...(upd.acceptanceCriteria !== undefined ? { acceptanceCriteria: upd.acceptanceCriteria } : {}),
        ...(upd.fallbackOptions !== undefined ? { fallbackOptions: upd.fallbackOptions } : {}),
        ...(upd.needsHumanReview !== undefined ? { needsHumanReview: upd.needsHumanReview } : {}),
        ...(upd.reviewReason !== undefined ? { reviewReason: upd.reviewReason } : {}),
        ...(upd.artisticJustification !== undefined
          ? { artisticJustification: upd.artisticJustification }
          : {}),
        ...(upd.authoringOrigin !== undefined ? { authoringOrigin: upd.authoringOrigin } : {}),
      }
    })

  const existingResIds = new Set(updatedEditorialReservations.map((r) => r.resId))
  const addedEditorialReservations: CoverageMapEditorialReservation[] = (
    patch.addEditorialReservations ?? []
  ).map((add) => {
    if (existingResIds.has(add.resId)) {
      throw new Error(`COVERAGE_MAP_DUPLICATE_RES_ID: Reserva "${add.resId}" já existe no mapa.`)
    }
    existingResIds.add(add.resId)
    const startSec = roundTime(add.startSec, 3)
    const endSec = roundTime(add.endSec, 3)
    return {
      resId: add.resId,
      label: add.label,
      category: add.category,
      isMandatoryForTimeline: add.isMandatoryForTimeline,
      visualSubType: add.visualSubType,
      startSec,
      endSec,
      durationSec: roundTime(Math.max(0, endSec - startSec), 3),
      coversIntervalNumbers: [...add.coversIntervalNumbers],
      narrativeIntent: add.narrativeIntent,
      emotionalFunction: add.emotionalFunction,
      desiredVisualContent: add.desiredVisualContent,
      continuityBefore: add.continuityBefore,
      continuityAfter: add.continuityAfter,
      identityDependencies: [...add.identityDependencies],
      scenarioAndLightingConstraints: add.scenarioAndLightingConstraints,
      mediaResolutionMode: add.mediaResolutionMode,
      acceptanceCriteria: add.acceptanceCriteria,
      fallbackOptions: [...add.fallbackOptions],
      needsHumanReview: add.needsHumanReview ?? false,
      reviewReason: add.reviewReason ?? null,
      artisticJustification: add.artisticJustification,
      authoringOrigin: add.authoringOrigin ?? 'human_localized_adjustment',
    }
  })

  const nextEditorialReservations = [
    ...updatedEditorialReservations,
    ...addedEditorialReservations,
  ].sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)

  const slotPatchByIndex = new Map((patch.timelineSlotUpdates ?? []).map((u) => [u.slotIndex, u]))
  const nextTimelineSlots = patch.replaceTimelineSlots
    ? [...patch.replaceTimelineSlots]
        .sort((a, b) => a.startSec - b.startSec || a.endSec - b.endSec)
        .map((slot, idx) => ({
          ...slot,
          slotIndex: idx + 1,
          startSec: roundTime(slot.startSec, 3),
          endSec: roundTime(slot.endSec, 3),
          durationSec: roundTime(Math.max(0, slot.endSec - slot.startSec), 3),
        }))
    : current.timelineSlots.map((slot) => {
        const upd = slotPatchByIndex.get(slot.slotIndex)
        if (!upd) return slot
        return {
          ...slot,
          ...(upd.primaryCategory !== undefined ? { primaryCategory: upd.primaryCategory } : {}),
          ...(upd.primarySourceType !== undefined ? { primarySourceType: upd.primarySourceType } : {}),
          ...(upd.primaryRefId !== undefined ? { primaryRefId: upd.primaryRefId } : {}),
          ...(upd.alternativeRefIds !== undefined ? { alternativeRefIds: upd.alternativeRefIds } : {}),
          ...(upd.isMandatoryCoverage !== undefined
            ? { isMandatoryCoverage: upd.isMandatoryCoverage }
            : {}),
          ...(upd.needsHumanReview !== undefined ? { needsHumanReview: upd.needsHumanReview } : {}),
          ...(upd.reviewReason !== undefined ? { reviewReason: upd.reviewReason } : {}),
          ...(upd.artisticJustification !== undefined
            ? { artisticJustification: upd.artisticJustification }
            : {}),
        }
      })

  const validation = validateCoverageMapDocument({
    masterDurationSec: current.masterDurationSec,
    workflowPreset: current.workflowPreset,
    lipsyncCutDuration: options?.lipsyncCutDuration,
    timelineSlots: nextTimelineSlots,
    performanceUnits: nextPerformanceUnits,
    editorialReservations: nextEditorialReservations,
  })

  const nowIso = new Date().toISOString()
  const baselineBackbonePlaceholderCount = current.baselineComparison.baselinePredictedComfyJobsCount
  const smartPerformanceJobsCount = nextPerformanceUnits.length
  const smartTotalGenerationSec = roundTime(
    nextPerformanceUnits.reduce((acc, p) => acc + p.workflowCheck.workflowInjectedDurationSec, 0),
    2,
  )
  const smartTotalFrames = nextPerformanceUnits.reduce(
    (acc, p) => acc + p.workflowCheck.workflowComputedFrames,
    0,
  )
  const savedGenerationSec = roundTime(
    Math.max(0, current.baselineComparison.baselinePredictedGenerationSec - smartTotalGenerationSec),
    2,
  )

  const nextBaselineComparison: CoverageMapBaselineComparison = {
    ...current.baselineComparison,
    smartTimelineSlotsCount: nextTimelineSlots.length,
    smartPerformanceJobsCount,
    smartVocalSingingJobsCount: nextPerformanceUnits.filter(
      (p) => p.category === 'vocal_required' && p.deliveryMode === 'singing',
    ).length,
    smartSpokenJobsCount: nextPerformanceUnits.filter(
      (p) => p.category === 'vocal_required' && p.deliveryMode === 'spoken',
    ).length,
    smartMixedVocalSpokenJobsCount: nextPerformanceUnits.filter(
      (p) => p.category === 'vocal_required' && p.deliveryMode === 'mixed_vocal_spoken',
    ).length,
    smartInstrumentalSyncedJobsCount: nextPerformanceUnits.filter(
      (p) => p.category === 'instrumental_required',
    ).length,
    smartEditorialDeferredMandatoryCount: nextEditorialReservations.filter(
      (r) => r.category === 'editorial_deferred' && r.isMandatoryForTimeline,
    ).length,
    smartFlexibleCount: nextEditorialReservations.filter((r) => r.category === 'flexible').length,
    smartOptionalCount: nextEditorialReservations.filter((r) => r.category === 'optional').length,
    smartInitialImagesNeededCount: nextPerformanceUnits.filter((p) => p.requiresInitialFrameImage)
      .length,
    smartTotalGenerationSec,
    smartTotalFrames,
    redundantJobsAvoidedCount: Math.max(0, baselineBackbonePlaceholderCount - smartPerformanceJobsCount),
    savedGenerationSec,
    savedGenerationPercent:
      current.baselineComparison.baselinePredictedGenerationSec > 0
        ? roundTime(
            (savedGenerationSec / current.baselineComparison.baselinePredictedGenerationSec) * 100,
            1,
          )
        : 0,
    savedFrames: Math.max(0, current.baselineComparison.baselinePredictedFrames - smartTotalFrames),
  }

  const nextDownstreamContracts = buildCoverageDownstreamContracts({
    approvedConceptLocations:
      options?.approvedConceptLocations ?? current.downstreamContracts.p06VisualBible.requiredStageLocations,
    singerName:
      options?.singerName ?? current.downstreamContracts.p06VisualBible.requiredIdentitySubjects[0] ?? 'Cantor',
    performanceUnits: nextPerformanceUnits,
    editorialReservations: nextEditorialReservations,
    timelineSlots: nextTimelineSlots,
  })

  const nextVersion = current.version + 1
  const interventionEntry: CoverageMapHumanInterventionRecord = {
    version: nextVersion,
    appliedAt: nowIso,
    actor: 'owner',
    summary:
      patch.interventionSummary?.trim() ||
      patch.humanEditNote?.trim() ||
      `Intervenção artística localizada do proprietário aplicada para v${nextVersion}.`,
    note: patch.humanEditNote?.trim() || null,
    addedPerformanceIds: addedPerformanceUnits.map((p) => p.perfId),
    addedReservationIds: addedEditorialReservations.map((r) => r.resId),
    adjustedReservationIds: (patch.editorialReservationUpdates ?? []).map((r) => r.resId),
    adjustedPerformanceIds: (patch.performanceUnitUpdates ?? []).map((p) => p.perfId),
    aiBaseProviderPreserved: current.provenance.provider,
    aiBaseModelPreserved: current.provenance.canonicalModel,
  }

  return {
    ...current,
    version: nextVersion,
    directorOverview: nextDirectorOverview,
    timelineSlots: nextTimelineSlots,
    performanceUnits: nextPerformanceUnits,
    editorialReservations: nextEditorialReservations,
    validation,
    baselineComparison: nextBaselineComparison,
    downstreamContracts: nextDownstreamContracts,
    provenance: {
      ...current.provenance,
      humanEditsCount: current.provenance.humanEditsCount + 1,
      lastEditedAt: nowIso,
      humanInterventions: [...(current.provenance.humanInterventions ?? []), interventionEntry],
      validationNotes: [
        ...current.provenance.validationNotes,
        ...(patch.humanEditNote?.trim()
          ? [`Intervenção artística do proprietário (v${nextVersion}): ${patch.humanEditNote.trim()}`]
          : []),
      ],
    },
    updatedAt: nowIso,
  }
}
