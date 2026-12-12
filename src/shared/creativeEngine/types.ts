import type { EditorialBoundarySignature } from './editorialOriginality'
/**
 * Atlas Studio — Open Creative Engine
 * Contratos canônicos compartilhados para direção cinematográfica autônoma,
 * auditoria de repetição, descoberta de capacidades, pesquisa, stock footage,
 * expansão Flow/ComfyUI, Creative Code Lab, HyperFrames, Media/Music Intelligence,
 * Memória Cinematográfica, Laboratório de Montagem e Controle de Qualidade.
 */

export type EditingRepetitionCauseId =
  | 'restrictive_prompts'
  | 'insufficient_tools'
  | 'fixed_templates'
  | 'deterministic_repetition'
  | 'missing_creative_memory'
  | 'missing_visual_analysis'
  | 'missing_musical_depth'
  | 'missing_experimentation'
  | 'missing_artistic_freedom'

export interface EditingRepetitionFinding {
  causeId: EditingRepetitionCauseId
  severity: 'critical' | 'high' | 'medium'
  title: string
  evidence: string
  originFiles: string[]
  remediationPhase: number
}

export interface TimelineStructuralSignature {
  projectId: string
  projectName: string
  durationSec: number
  visualClipCount: number
  vocalClipCount: number
  brollClipCount: number
  brollRatio: number
  meanShotDurationSec: number
  shotDurationStdDevSec: number
  globalEffectIds: string[]
  spanEffectIds: string[]
  clipEffectIds: string[]
  transitionIds: string[]
  animationIds: string[]
  titleTemplateIds: string[]
  editorialBoundaries?: EditorialBoundarySignature
  openingPattern: string
  endingPattern: string
  punchInSplitCount: number
  hasCustomCompositions: boolean
  hasStockMedia: boolean
  hasParametricColorGrade: boolean
}

export interface CrossProductionRepetitionMetrics {
  comparedCount: number
  meanEffectOverlap: number
  meanTransitionOverlap: number
  meanTitleTemplateOverlap: number
  identicalOpeningRate: number
  identicalEndingRate: number
  pacingSpreadSec: number
  structuralRepetitionScore: number
  diversityIndex: number
  repeatedPatterns: string[]
}

export interface PromptBiasAuditReport {
  hasMandatoryOpFloor: boolean
  hasHardcodedPillarRecipe: boolean
  hasHardcodedExampleEffectIds: boolean
  hasNarrowTemplateSlicing: boolean
  hasVisualMediaInspectionContext: boolean
  hasArtistCinematicMemoryContext: boolean
  hasToolDiscoveryContext: boolean
  detectedHardcodedEffects: string[]
  detectedHardcodedTransitions: string[]
  biasScore: number
  notes: string[]
}

export interface EditingCurrentStateAuditReport {
  auditedAt: string
  signatures: TimelineStructuralSignature[]
  crossProduction: CrossProductionRepetitionMetrics
  promptAudit: PromptBiasAuditReport
  findings: EditingRepetitionFinding[]
}
