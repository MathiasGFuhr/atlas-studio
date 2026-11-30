import path from 'node:path'
import type { CompleteVideoQualityInspectionReport } from '../../../shared/aiStudio/videoQualityInspection'
import { runAutomatedVideoInspectionOnFile } from './videoQualityInspectionEngine'

/**
 * QC audiovisual das performances LTX-2.5 (Missão 3).
 *
 * Usa o motor real de inspeção (vídeo em movimento + áudio): duração/cobertura da janela editorial com o
 * offset de sincronia, FPS, quadros congelados, cintilação e deriva entre o áudio do vídeo e o WAV de geração.
 *
 * Política honesta de aprovação no Modo Autônomo:
 * - Qualquer falha técnica medida → `rejected_technical` (a cena é regenerada com limite de tentativas).
 * - Sem falha técnica → `approved_technical`: aprovação SOMENTE técnica. Os critérios que exigem avaliação
 *   multimodal em movimento (identidade, sincronia labial fina, deformações, anatomia…) ficam listados como
 *   NÃO avaliados — nunca recebem nota inventada.
 */

export type PerformanceVideoQcResult = {
  decision: 'approved_technical' | 'rejected_technical'
  failingCodes: string[]
  limitations: string[]
  notEvaluatedCriteria: string[]
  report: CompleteVideoQualityInspectionReport
}

/** Problemas de protocolo que dependem só da avaliação multimodal ausente (não são falha do vídeo). */
const MULTIMODAL_ONLY_CODES = new Set([
  'SUBJECTIVE_ASSESSMENT_INSUFFICIENT_FRAMES',
  'IDENTITY_START_MID_END_TIMESTAMPS_REQUIRED',
])

export const PERFORMANCE_QC_NOT_EVALUATED_CRITERIA = [
  'identidade facial (início/meio/fim)',
  'deriva de identidade ao longo do tempo',
  'sincronia voz-boca e articulação labial (sem avaliador especializado)',
  'anatomia (dentes, mãos) e deformações',
  'figurino, tatuagens e instrumentos',
  'continuidade espacial e naturalidade dos movimentos',
] as const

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
}): Promise<PerformanceVideoQcResult> {
  const report = await runAutomatedVideoInspectionOnFile({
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
  const failing = report.issues.filter(
    (i) => i.layer === 'automated_metric' || (i.layer === 'protocol_violation' && !MULTIMODAL_ONLY_CODES.has(i.code)),
  )
  const limitations = [...report.qualityClaimsPolicy.limitations]
  return {
    decision: failing.length > 0 ? 'rejected_technical' : 'approved_technical',
    failingCodes: failing.map((i) => i.code),
    limitations,
    notEvaluatedCriteria: [...PERFORMANCE_QC_NOT_EVALUATED_CRITERIA],
    report,
  }
}
