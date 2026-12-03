import path from 'node:path'
import {
  evaluateCompleteVideoQualityReport,
  type CompleteVideoQualityInspectionReport,
  type QualitativeCriterionAssessment,
} from '../../../shared/aiStudio/videoQualityInspection'
import { runAutomatedVideoInspectionOnFile } from './videoQualityInspectionEngine'
import {
  MULTIMODAL_CRITERIA_KEYS,
  type PerformanceMultimodalReviewer,
  type PerformanceSceneKind,
} from './performanceMultimodalReview'

/**
 * QC audiovisual das performances LTX-2.5.
 *
 * Camada 1 — métricas determinísticas (motor real, vídeo em movimento + áudio): duração/cobertura da janela
 * editorial com o offset de sincronia, FPS, quadros congelados, cintilação e deriva entre o áudio do vídeo e
 * o WAV de geração.
 * Camada 2 — revisão visual multimodal em movimento (agente Antigravity, ~1 quadro/s), quando disponível:
 * identidade no início/meio/fim, deriva de identidade, figurino, tatuagens, anatomia, deformações,
 * instrumento e continuidade.
 *
 * Política honesta de aprovação no Modo Autônomo:
 * - Falha técnica medida → `rejected_technical`; falha visual comprovada → `rejected_visual`
 *   (a cena é regenerada com limite de tentativas).
 * - Sem falhas → aprovação técnica (+ visual, se a revisão rodou). Sincronia labial fina e ritmo
 *   instrumental continuam listados como NÃO avaliados — nunca recebem nota inventada.
 */

import type { CanonicalQcState } from '../../../shared/aiStudio/qcClassification'

export type PerformanceVideoQcDecision =
  | 'approved_technical'
  | 'approved_technical_and_visual'
  | 'rejected_technical'
  | 'rejected_visual'
  | 'inconclusive'
  | 'evaluator_technical_error'

export type PerformanceVideoQcResult = {
  decision: PerformanceVideoQcDecision
  /** Estado canônico em 5 níveis (Seção 4): diferencia aprovação, reprovação real, inconclusivo e falha técnica do avaliador. */
  canonicalQcState?: CanonicalQcState
  evaluatorError?: boolean
  evaluatorErrorMessage?: string | null
  inconclusiveReason?: string | null
  failingCodes: string[]
  limitations: string[]
  notEvaluatedCriteria: string[]
  /** Critérios efetivamente avaliados (técnicos sempre; visuais quando a revisão multimodal rodou). */
  evaluatedCriteria: string[]
  multimodalReview: {
    ran: boolean
    inspector: string | null
    instrumentPerformance: QualitativeCriterionAssessment | null
    note: string
  }
  report: CompleteVideoQualityInspectionReport
}

/** Versão das regras técnicas do QC de performance (2 = desvio fino de 10 ms e tolerância de 2 quadros). */
export const PERFORMANCE_QC_RULE_VERSION = 2

/** Códigos técnicos que mudaram de regra: reprovações só por eles podem ser reavaliadas sem gerar de novo. */
export const PERFORMANCE_QC_REQUALIFIABLE_CODES = new Set(['MASTER_TEMPORAL_DRIFT_EXCEEDED'])

export function isPerformanceQcApproved(decision: PerformanceVideoQcDecision): boolean {
  return decision === 'approved_technical' || decision === 'approved_technical_and_visual'
}

/** Problemas de protocolo que dependem só da avaliação multimodal ausente (não são falha do vídeo). */
const MULTIMODAL_ONLY_CODES = new Set([
  'SUBJECTIVE_ASSESSMENT_INSUFFICIENT_FRAMES',
  'IDENTITY_START_MID_END_TIMESTAMPS_REQUIRED',
  'MOTION_EVIDENCE_REQUIRED',
])

export const PERFORMANCE_QC_NOT_EVALUATED_CRITERIA = [
  'identidade facial (início/meio/fim)',
  'deriva de identidade ao longo do tempo',
  'sincronia voz-boca e articulação labial (avaliada à parte pelo Atlas LipSync QC)',
  'anatomia (dentes, mãos) e deformações',
  'figurino, tatuagens e instrumentos',
  'continuidade espacial e naturalidade dos movimentos',
] as const

const TECHNICAL_CRITERIA = [
  'duração e cobertura da janela editorial com offset',
  'FPS',
  'quadros congelados',
  'cintilação de luminância',
  'deriva do áudio em relação ao WAV de geração',
]

const CRITERION_LABELS: Record<(typeof MULTIMODAL_CRITERIA_KEYS)[number], string> = {
  facialIdentityStartMidEnd: 'identidade facial (início/meio/fim)',
  temporalIdentityDrift: 'deriva de identidade ao longo do tempo',
  voiceMouthSynchrony: 'sincronia voz-boca',
  labialArticulation: 'articulação labial',
  teethAnatomy: 'anatomia dos dentes',
  eyeMovement: 'movimento dos olhos',
  walkNaturalness: 'naturalidade da caminhada',
  tattooStability: 'estabilidade das tatuagens',
  wardrobeConsistency: 'consistência do figurino',
  architecturalContinuity: 'continuidade do cenário',
  cameraMotion: 'movimento de câmera',
  absenceOfDeformations: 'ausência de deformações',
  absenceOfVisualFlickering: 'ausência de cintilação de textura',
}

export async function inspectPerformanceVideo(input: {
  videoPath: string
  sceneId: string
  sceneNumber: number
  generationWavPath: string | null
  editStartSec: number
  editEndSec: number
  genStartSec: number
  genEndSec: number
  syncOffsetSec: number
  framesOutputDir: string
  targetFps?: number
  sceneKind?: PerformanceSceneKind
  referenceImagePaths?: string[]
  multimodalReviewer?: PerformanceMultimodalReviewer | null
}): Promise<PerformanceVideoQcResult> {
  const technical = await runAutomatedVideoInspectionOnFile({
    sceneId: input.sceneId,
    sceneNumber: input.sceneNumber,
    videoPath: input.videoPath,
    framesOutputDir: path.join(input.framesOutputDir, `${input.sceneId}_qc_frames`),
    referenceGenWavPath: input.generationWavPath,
    expectedGenStartSec: input.genStartSec,
    expectedGenEndSec: input.genEndSec,
    expectedEditStartSec: input.editStartSec,
    expectedEditEndSec: input.editEndSec,
    expectedSyncOffsetSec: input.syncOffsetSec,
    targetFps: input.targetFps ?? 24,
    subjectiveAiAssessment: null,
    lipSyncEvaluation: null,
  })
  const technicalFailing = technical.issues.filter(
    (i) => i.layer === 'automated_metric' || (i.layer === 'protocol_violation' && !MULTIMODAL_ONLY_CODES.has(i.code)),
  )
  const limitations = [...technical.qualityClaimsPolicy.limitations]
  const notRan = (note: string): PerformanceVideoQcResult['multimodalReview'] => ({
    ran: false,
    inspector: null,
    instrumentPerformance: null,
    note,
  })

  // Falha técnica: não gasta a revisão visual (a cena será regenerada de qualquer forma).
  if (technicalFailing.length > 0) {
    return {
      decision: 'rejected_technical',
      canonicalQcState: 'rejected',
      failingCodes: technicalFailing.map((i) => i.code),
      limitations,
      notEvaluatedCriteria: [...PERFORMANCE_QC_NOT_EVALUATED_CRITERIA],
      evaluatedCriteria: [...TECHNICAL_CRITERIA],
      multimodalReview: notRan('Revisão visual não executada: a cena já falhou nas métricas técnicas.'),
      report: technical,
    }
  }

  let multimodalErrorMsg: string | null = null
  let review = null as Awaited<ReturnType<PerformanceMultimodalReviewer>>
  if (input.multimodalReviewer) {
    try {
      review = await input.multimodalReviewer({
        videoPath: input.videoPath,
        sceneId: input.sceneId,
        sceneNumber: input.sceneNumber,
        sceneKind: input.sceneKind ?? 'vocal',
        referenceImagePaths: input.referenceImagePaths ?? [],
        workDir: input.framesOutputDir,
        durationSec: technical.automatedMetrics.realDurationSec,
      })
    } catch (err) {
      multimodalErrorMsg = err instanceof Error ? err.message : String(err)
      review = null
    }
  }

  if (multimodalErrorMsg) {
    limitations.push(`Falha técnica do avaliador visual multimodal (${multimodalErrorMsg}): vídeo preservado para reavaliação sem regeneração.`)
    return {
      decision: 'evaluator_technical_error',
      canonicalQcState: 'evaluator_technical_error',
      evaluatorError: true,
      evaluatorErrorMessage: multimodalErrorMsg,
      failingCodes: [],
      limitations,
      notEvaluatedCriteria: [...PERFORMANCE_QC_NOT_EVALUATED_CRITERIA],
      evaluatedCriteria: [...TECHNICAL_CRITERIA],
      multimodalReview: notRan(`Falha técnica do avaliador multimodal: ${multimodalErrorMsg}`),
      report: technical,
    }
  }

  if (!review) {
    limitations.push('Revisão visual multimodal indisponível nesta inspeção: aprovação apenas técnica.')
    return {
      decision: 'approved_technical',
      canonicalQcState: 'approved',
      failingCodes: [],
      limitations,
      notEvaluatedCriteria: [...PERFORMANCE_QC_NOT_EVALUATED_CRITERIA],
      evaluatedCriteria: [...TECHNICAL_CRITERIA],
      multimodalReview: notRan(
        input.multimodalReviewer ? 'Revisor multimodal falhou ou não está conectado.' : 'Revisor multimodal não configurado.',
      ),
      report: technical,
    }
  }

  const report = evaluateCompleteVideoQualityReport({
    sceneId: input.sceneId,
    sceneNumber: input.sceneNumber,
    targetFps: input.targetFps ?? 24,
    automatedMetrics: technical.automatedMetrics,
    subjectiveAiAssessment: review.assessment,
    lipSyncEvaluation: null,
  })
  // Falha visual concreta observada pelo agente → reprova (regenera). Evidência insuficiente do próprio agente
  // (poucos quadros/trechos) NÃO é falha do vídeo: classificada explicitamente como inconclusiva na camada visual.
  const failing = report.issues.filter((i) => i.layer === 'qualitative_ai')
  if (review.instrumentPerformance?.verdict === 'fail_regenerate') {
    failing.push({
      layer: 'qualitative_ai',
      code: 'QUALITATIVE_FAIL_INSTRUMENTPERFORMANCE',
      message: `[instrumentPerformance] ${review.instrumentPerformance.observation}`,
    })
  }
  const reviewEvidenceGaps = report.issues.filter(
    (i) => i.layer === 'protocol_violation' && MULTIMODAL_ONLY_CODES.has(i.code),
  )
  if (failing.length === 0 && reviewEvidenceGaps.length > 0) {
    const gapReason = `Revisão visual incompleta (${reviewEvidenceGaps.map((i) => i.code).join(', ')}): evidência insuficiente para aprovação visual.`
    limitations.push(
      `Revisão visual incompleta (${reviewEvidenceGaps.map((i) => i.code).join(', ')}): aprovação apenas técnica.`,
    )
    return {
      decision: 'approved_technical',
      canonicalQcState: 'inconclusive',
      inconclusiveReason: gapReason,
      failingCodes: [],
      limitations,
      notEvaluatedCriteria: [...PERFORMANCE_QC_NOT_EVALUATED_CRITERIA],
      evaluatedCriteria: [...TECHNICAL_CRITERIA],
      multimodalReview: {
        ran: true,
        inspector: review.assessment.inspectorModelLabel,
        instrumentPerformance: review.instrumentPerformance,
        note: `${review.inspectorNote} Evidência insuficiente para estabelecer aprovação visual.`,
      },
      report,
    }
  }

  const evaluated: string[] = [...TECHNICAL_CRITERIA]
  const notEvaluated: string[] = []
  for (const key of MULTIMODAL_CRITERIA_KEYS) {
    const verdict = review.assessment[key].verdict
    if (verdict === 'not_applicable') continue
    if (verdict === 'needs_human_review') notEvaluated.push(CRITERION_LABELS[key])
    else evaluated.push(CRITERION_LABELS[key])
  }
  if (review.instrumentPerformance) {
    evaluated.push('instrumento, mãos e postura (visual)')
    notEvaluated.push('sincronia rítmica da execução instrumental')
  }
  limitations.push(review.inspectorNote)

  return {
    decision: failing.length > 0 ? 'rejected_visual' : 'approved_technical_and_visual',
    canonicalQcState: failing.length > 0 ? 'rejected' : 'approved',
    failingCodes: failing.map((i) => i.code),
    limitations,
    notEvaluatedCriteria: notEvaluated,
    evaluatedCriteria: evaluated,
    multimodalReview: {
      ran: true,
      inspector: review.assessment.inspectorModelLabel,
      instrumentPerformance: review.instrumentPerformance,
      note: review.inspectorNote,
    },
    report,
  }
}
