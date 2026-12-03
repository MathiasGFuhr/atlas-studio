/**
 * Contratos e validadores puros para o Controle de Qualidade Audiovisual de Vídeo Real (Seção 6):
 * - Separa rigorosamente MÉTRICAS AUTOMATIZADAS DETERMINÍSTICAS de AVALIAÇÕES SUBJETIVAS/QUALITATIVAS DA IA.
 * - Proíbe avaliar qualquer vídeo exclusivamente pelo primeiro frame (`SINGLE_FRAME_EVALUATION_FORBIDDEN`),
 *   exigindo amostragem temporal distribuída (início, 25%, meio, 75%, final e picos vocais).
 * - Cobre integralmente os 15 mecanismos obrigatórios de inspeção audiovisual.
 */

import {
  auditPromptAtmosphericRealism,
  detectArtificialAtmosphericDefectInQc,
  detectJustifiedNaturalPhenomena,
  evaluateBrollAestheticRepetition,
  type JustifiedNaturalPhenomenon,
} from './photographicRealismPolicy'

export const MINIMUM_VIDEO_QC_SAMPLED_FRAMES = 5

export type QualitativeCriterionVerdict =
  | 'pass'
  | 'pass_with_observation'
  | 'fail_regenerate'
  | 'needs_human_review'
  | 'not_applicable'

export interface QualitativeFrameEvidence {
  timestampSec: number
  relativePositionLabel: 'start' | 'quarter_1' | 'middle' | 'quarter_3' | 'end' | 'vocal_peak'
  observation: string
}

export interface QualitativeCriterionAssessment {
  verdict: QualitativeCriterionVerdict
  /** Declarado explicitamente como avaliação qualitativa multimodal, separada das métricas determinísticas. */
  isSubjectiveAiAssessment: true
  inspectedTimestampsSec: number[]
  observation: string
}

export interface AutomatedVideoTechnicalMetrics {
  measurementKind: 'deterministic_automated'
  fileExists: boolean
  sha256: string
  fileSizeBytes: number
  width: number
  height: number
  aspectRatioLabel: string
  /** Item 14: Duração real e FPS */
  realDurationSec: number
  nominalFps: number
  estimatedTotalFrames: number
  fpsDriftFromTarget: number
  hasAudioStream: boolean
  audioDurationSec: number | null
  audioVideoDurationDeltaSec: number | null
  /**
   * Item 15: Deslocamento temporal em relação ao master.
   * ATENÇÃO: correlação RMS e deslocamento medem EXCLUSIVAMENTE o alinhamento do ÁUDIO do vídeo com o corte do master.
   * Isso NÃO comprova sincronismo labial (a boca pode estar fora de sincronia com um áudio perfeitamente alinhado).
   */
  masterAlignment: {
    /** Marcador explícito: esta camada é verificação de alinhamento de áudio, nunca prova de lipsync. */
    audioAlignmentOnly: true
    expectedGenStartSec: number
    expectedGenEndSec: number
    expectedGenDurationSec: number
    expectedEditStartSec: number
    expectedEditEndSec: number
    expectedEditDurationSec: number
    expectedSyncOffsetSec: number
    coversEditorialWindowWithSyncOffset: boolean
    durationShortfallSec: number
    masterEnvelopeCorrelation: number | null
    estimatedMasterTemporalDriftMs: number | null
  }
  /** Item 13 (camada determinística): Ausência de flickering e congelamento por luminância multi-frame */
  temporalSignalStability: {
    sampledFramesCount: number
    sampledTimestampsSec: number[]
    frameMeanLumaSeries: number[]
    maxFrameToFrameLumaJump: number
    alternatingFlickerIndex: number
    frozenFrameRatio: number
    automatedFlickerDetected: boolean
    automatedFreezeDetected: boolean
  }
  extractedInspectionFrames: Array<{
    role: 'gen_start' | 'edit_start' | 'edit_25pct' | 'edit_middle_50pct' | 'edit_75pct' | 'edit_end' | 'vocal_peak'
    timestampSec: number
    masterTimestampSec: number
    framePath: string
    sha256: string
  }>
  /**
   * Trechos CONTÍGUOS de vídeo em movimento (início, meio e fim da janela editorial) para o avaliador assistir
   * o vídeo rodando, e não apenas quadros estáticos isolados.
   */
  extractedMotionClips: Array<{
    role: 'motion_start' | 'motion_middle' | 'motion_end'
    startSec: number
    endSec: number
    clipPath: string
    sha256: string
  }>
}

export interface StructuredMultimodalVideoAssessment {
  assessmentKind: 'subjective_multimodal_ai_inspection'
  inspectorModelLabel: string
  inspectedAtIso: string
  inspectedFrameCount: number
  /** Trechos de vídeo EM MOVIMENTO efetivamente assistidos (obrigatório: início, meio e fim, ≥ 1,0 s cada). */
  inspectedMotionSegments: Array<{ startSec: number; endSec: number; observation: string }>
  /** 1. Identidade facial no início, meio e final */
  facialIdentityStartMidEnd: QualitativeCriterionAssessment
  /** 2. Variação da identidade ao longo do tempo */
  temporalIdentityDrift: QualitativeCriterionAssessment
  /** 3. Sincronismo entre voz e boca */
  voiceMouthSynchrony: QualitativeCriterionAssessment
  /** 4. Articulação labial */
  labialArticulation: QualitativeCriterionAssessment
  /** 5. Anatomia dos dentes */
  teethAnatomy: QualitativeCriterionAssessment
  /** 6. Movimento dos olhos */
  eyeMovement: QualitativeCriterionAssessment
  /** 7. Naturalidade da caminhada */
  walkNaturalness: QualitativeCriterionAssessment
  /** 8. Estabilidade das tatuagens */
  tattooStability: QualitativeCriterionAssessment
  /** 9. Consistência do figurino */
  wardrobeConsistency: QualitativeCriterionAssessment
  /** 10. Continuidade arquitetônica */
  architecturalContinuity: QualitativeCriterionAssessment
  /** 11. Movimento de câmera */
  cameraMotion: QualitativeCriterionAssessment
  /** 12. Ausência de deformações */
  absenceOfDeformations: QualitativeCriterionAssessment
  /** 13 (camada visual complementar). Ausência de flickering de textura/iluminação */
  absenceOfVisualFlickering: QualitativeCriterionAssessment
  /** 14 (realismo fotográfico global). Ausência de partículas artificiais, poeira decorativa, névoa/fumaça sem origem física ou raios volumétricos exagerados (respeitando fenômenos naturais previstos). */
  atmosphericRealism?: QualitativeCriterionAssessment
}

export type LipSyncEvaluatorKind =
  | 'syncnet'
  | 'latentsync_syncnet'
  | 'singing_aware_av_model'
  | 'multimodal_video_model'
  | 'human_review'

/**
 * Evidência de sincronismo labial produzida por um avaliador audiovisual ESPECIALIZADO (ex.: SyncNet) ou humano.
 * Sem esta evidência, o relatório declara `not_evaluated`: RMS de áudio nunca substitui este campo.
 */
export interface LipSyncEvaluationRecord {
  status: 'not_evaluated' | 'evaluated'
  evaluatorKind: LipSyncEvaluatorKind | null
  evaluatorVersion: string | null
  /** Aviso de domínio: avaliadores treinados em fala (ex.: SyncNet/LRS2) não são validados para canto. */
  domainCaveat: string
  metrics: {
    syncConfidence?: number
    avOffsetFrames?: number
    minDistance?: number
  } | null
  evidenceClipPaths: string[]
}

export const DEFAULT_LIPSYNC_DOMAIN_CAVEAT =
  'Avaliadores como o SyncNet foram treinados em fala (ex.: LRS2), não em canto; sustentações vocais, vibrato e vogais longas podem reduzir a confiança. Usar como indicador auxiliar, nunca como prova isolada.'

export function buildNotEvaluatedLipSyncRecord(): LipSyncEvaluationRecord {
  return {
    status: 'not_evaluated',
    evaluatorKind: null,
    evaluatorVersion: null,
    domainCaveat: DEFAULT_LIPSYNC_DOMAIN_CAVEAT,
    metrics: null,
    evidenceClipPaths: [],
  }
}

export interface InstrumentalSyncEvaluationRecord {
  status: 'not_evaluated' | 'evaluated'
  /** Invariante: aceitar áudio no workflow LTX-2.5 JAMAIS aprova automaticamente a sincronização instrumental. */
  autoApprovedByAudioAcceptance: false
  instrumentRole: string
  evaluatorKind: 'multimodal_video_model' | 'human_review' | null
  domainCaveat: string
  checkedKinematics: string[]
  evidenceClipPaths: string[]
}

export const DEFAULT_INSTRUMENTAL_SYNC_CAVEAT =
  'Aceitar uma faixa de áudio no workflow ComfyUI LTX-2.5 ou coincidir o envelope RMS com o master NÃO comprova sincronização instrumental nem realismo físico. Aprovação depende de inspeção multimodal em movimento (braços, mãos, baquetas/dedos, pratos/cordas e pedais) e revisão humana.'

export function buildNotEvaluatedInstrumentalSyncRecord(
  instrumentRole = 'bateria',
): InstrumentalSyncEvaluationRecord {
  return {
    status: 'not_evaluated',
    autoApprovedByAudioAcceptance: false,
    instrumentRole,
    evaluatorKind: null,
    domainCaveat: DEFAULT_INSTRUMENTAL_SYNC_CAVEAT,
    checkedKinematics: [],
    evidenceClipPaths: [],
  }
}

export const VIDEO_QC_LIMITATIONS: readonly string[] = [
  'Resolução, duração correta, FPS e ausência de quadros congelados comprovam apenas integridade técnica, não qualidade artística.',
  'Correlação RMS e deslocamento medem alinhamento do áudio com o master, não sincronismo labial nem sincronismo instrumental.',
  'Qualidade artística, sincronismo labial e coerência rítmica instrumental (braços, mãos, baquetas, pratos e pedais) só são estabelecidos por inspeção multimodal em movimento e revisão humana — jamais autoaprovados apenas porque o workflow aceita áudio.',
]

export interface CompleteVideoQualityInspectionReport {
  sceneId: string
  sceneNumber: number
  evaluatedAtIso: string
  singleFrameEvaluationForbiddenEnforced: true
  automatedMetrics: AutomatedVideoTechnicalMetrics
  subjectiveAiAssessment: StructuredMultimodalVideoAssessment | null
  lipSyncEvaluation: LipSyncEvaluationRecord
  instrumentalSyncEvaluation?: InstrumentalSyncEvaluationRecord | null
  qualityClaimsPolicy: {
    technicalIntegrityOnly: boolean
    artisticQualityEstablished: false
    lipSyncProvenByAudioEnvelope: false
    limitations: readonly string[]
  }
  overallGateStatus:
    | 'awaiting_multimodal_review'
    | 'ready_for_human_review'
    | 'failed_automated_metrics'
    | 'failed_qualitative_criteria'
  issues: Array<{
    layer: 'automated_metric' | 'qualitative_ai' | 'protocol_violation'
    code: string
    message: string
  }>
}

/**
 * Calcula o índice determinístico de flickering alternado (oscilação rápida claro-escuro-claro)
 * e a razão de quadros congelados a partir de buffers RGB amostrados ao longo de todo o vídeo.
 */
export function computeRgbSequenceStabilityMetrics(input: {
  timesSec: number[]
  rgbBuffer: Buffer
  frameSizeBytes: number
}): {
  sampledFramesCount: number
  frameMeanLumaSeries: number[]
  maxFrameToFrameLumaJump: number
  alternatingFlickerIndex: number
  frozenFrameRatio: number
  automatedFlickerDetected: boolean
  automatedFreezeDetected: boolean
} {
  const frameCount =
    input.frameSizeBytes > 0 ? Math.floor(input.rgbBuffer.length / input.frameSizeBytes) : 0
  if (frameCount <= 0) {
    return {
      sampledFramesCount: 0,
      frameMeanLumaSeries: [],
      maxFrameToFrameLumaJump: 0,
      alternatingFlickerIndex: 0,
      frozenFrameRatio: 0,
      automatedFlickerDetected: false,
      automatedFreezeDetected: false,
    }
  }

  const lumaSeries: number[] = []
  let identicalAdjacentPairs = 0

  for (let f = 0; f < frameCount; f += 1) {
    const start = f * input.frameSizeBytes
    const end = start + input.frameSizeBytes
    let sumLuma = 0
    let pixels = 0
    for (let i = start; i + 2 < end; i += 3) {
      const r = input.rgbBuffer[i]!
      const g = input.rgbBuffer[i + 1]!
      const b = input.rgbBuffer[i + 2]!
      sumLuma += 0.2126 * r + 0.7152 * g + 0.0722 * b
      pixels += 1
    }
    lumaSeries.push(pixels > 0 ? Number((sumLuma / pixels).toFixed(3)) : 0)

    if (f > 0) {
      const prevStart = (f - 1) * input.frameSizeBytes
      let maxDiff = 0
      for (let k = 0; k < input.frameSizeBytes; k += 24) {
        const diff = Math.abs(input.rgbBuffer[start + k]! - input.rgbBuffer[prevStart + k]!)
        if (diff > maxDiff) maxDiff = diff
        if (maxDiff > 1) break
      }
      if (maxDiff <= 1) identicalAdjacentPairs += 1
    }
  }

  let maxJump = 0
  const deltas: number[] = []
  for (let i = 1; i < lumaSeries.length; i += 1) {
    const d = lumaSeries[i]! - lumaSeries[i - 1]!
    deltas.push(d)
    const absD = Math.abs(d)
    if (absD > maxJump) maxJump = absD
  }

  // Flicker: reversões consecutivas de sinal com amplitude > 8 níveis de luminância (0..255)
  let signReversals = 0
  for (let i = 1; i < deltas.length; i += 1) {
    const prev = deltas[i - 1]!
    const curr = deltas[i]!
    if (prev * curr < 0 && Math.abs(prev) >= 8 && Math.abs(curr) >= 8) {
      signReversals += 1
    }
  }

  const alternatingFlickerIndex =
    deltas.length > 1 ? Number((signReversals / (deltas.length - 1)).toFixed(4)) : 0
  const frozenFrameRatio =
    frameCount > 1 ? Number((identicalAdjacentPairs / (frameCount - 1)).toFixed(4)) : 0

  return {
    sampledFramesCount: frameCount,
    frameMeanLumaSeries: lumaSeries,
    maxFrameToFrameLumaJump: Number(maxJump.toFixed(3)),
    alternatingFlickerIndex,
    frozenFrameRatio,
    automatedFlickerDetected: alternatingFlickerIndex >= 0.35 || maxJump >= 55,
    automatedFreezeDetected: frameCount >= 4 && frozenFrameRatio >= 0.8,
  }
}

/**
 * Planeja os instantes obrigatórios de extração de quadros cobrindo início, meio, fim
 * da janela editorial (`[syncOffsetSec, syncOffsetSec + editDurationSec]`) + picos vocais.
 */
export function buildMandatoryVideoInspectionPlanTimestamps(input: {
  videoDurationSec: number
  syncOffsetSec: number
  editDurationSec: number
  masterEditStartSec: number
  vocalPeakOffsetsInClipSec?: number[]
}): Array<{
  role: 'gen_start' | 'edit_start' | 'edit_25pct' | 'edit_middle_50pct' | 'edit_75pct' | 'edit_end' | 'vocal_peak'
  timestampSec: number
  masterTimestampSec: number
}> {
  const safeMax = Math.max(0.05, input.videoDurationSec - 0.05)
  const clamp = (t: number) => Number(Math.max(0, Math.min(safeMax, t)).toFixed(3))
  const editStartInClip = input.syncOffsetSec
  const editEndInClip = input.syncOffsetSec + input.editDurationSec
  const masterGenStart = input.masterEditStartSec - input.syncOffsetSec

  const base: Array<{
    role: 'gen_start' | 'edit_start' | 'edit_25pct' | 'edit_middle_50pct' | 'edit_75pct' | 'edit_end' | 'vocal_peak'
    timestampSec: number
    masterTimestampSec: number
  }> = [
    {
      role: 'gen_start',
      timestampSec: clamp(0.04),
      masterTimestampSec: Number((masterGenStart + clamp(0.04)).toFixed(3)),
    },
    {
      role: 'edit_start',
      timestampSec: clamp(editStartInClip),
      masterTimestampSec: Number((masterGenStart + clamp(editStartInClip)).toFixed(3)),
    },
    {
      role: 'edit_25pct',
      timestampSec: clamp(editStartInClip + input.editDurationSec * 0.25),
      masterTimestampSec: Number(
        (masterGenStart + clamp(editStartInClip + input.editDurationSec * 0.25)).toFixed(3),
      ),
    },
    {
      role: 'edit_middle_50pct',
      timestampSec: clamp(editStartInClip + input.editDurationSec * 0.5),
      masterTimestampSec: Number(
        (masterGenStart + clamp(editStartInClip + input.editDurationSec * 0.5)).toFixed(3),
      ),
    },
    {
      role: 'edit_75pct',
      timestampSec: clamp(editStartInClip + input.editDurationSec * 0.75),
      masterTimestampSec: Number(
        (masterGenStart + clamp(editStartInClip + input.editDurationSec * 0.75)).toFixed(3),
      ),
    },
    {
      role: 'edit_end',
      timestampSec: clamp(editEndInClip - 0.04),
      masterTimestampSec: Number((masterGenStart + clamp(editEndInClip - 0.04)).toFixed(3)),
    },
  ]

  for (const peak of input.vocalPeakOffsetsInClipSec ?? []) {
    const t = clamp(peak)
    if (!base.some((b) => Math.abs(b.timestampSec - t) < 0.12)) {
      base.push({
        role: 'vocal_peak',
        timestampSec: t,
        masterTimestampSec: Number((masterGenStart + t).toFixed(3)),
      })
    }
  }

  return base.sort((a, b) => a.timestampSec - b.timestampSec)
}

/**
 * Planeja trechos CONTÍGUOS de vídeo (início, meio e fim da janela editorial) a serem entregues ao avaliador
 * como vídeo em movimento, com duração mínima de 1,0 s cada.
 */
export function buildMotionInspectionSegmentsPlan(input: {
  videoDurationSec: number
  syncOffsetSec: number
  editDurationSec: number
  segmentSec?: number
}): Array<{ role: 'motion_start' | 'motion_middle' | 'motion_end'; startSec: number; endSec: number }> {
  const seg = Math.max(1, Math.min(4, input.segmentSec ?? 2))
  const winStart = Math.max(0, input.syncOffsetSec)
  const winEnd = Math.min(input.videoDurationSec, input.syncOffsetSec + input.editDurationSec)
  const span = Math.max(seg, winEnd - winStart)
  const clampStart = (t: number) =>
    Number(Math.max(0, Math.min(Math.max(0, input.videoDurationSec - seg), t)).toFixed(3))
  const startA = clampStart(winStart)
  const startB = clampStart(winStart + span / 2 - seg / 2)
  const startC = clampStart(winStart + span - seg)
  const mk = (role: 'motion_start' | 'motion_middle' | 'motion_end', s: number) => ({
    role,
    startSec: s,
    endSec: Number(Math.min(input.videoDurationSec, s + seg).toFixed(3)),
  })
  return [mk('motion_start', startA), mk('motion_middle', startB), mk('motion_end', startC)]
}

/**
 * Consolida e valida um relatório completo de QC audiovisual garantindo:
 * 1. Proibição absoluta de avaliação apenas pelo primeiro frame (`SINGLE_FRAME_EVALUATION_FORBIDDEN`).
 * 2. Separação explícita entre `automatedMetrics` e `subjectiveAiAssessment`.
 * 3. Verificação da cobertura temporal em relação ao master e estabilidade de FPS/sinal.
 * 4. Avaliação sobre o vídeo EM MOVIMENTO (trechos contíguos), não apenas quadros estáticos.
 * 5. Correlação RMS tratada exclusivamente como alinhamento de áudio; sincronismo labial só com avaliador especializado.
 */
export function evaluateCompleteVideoQualityReport(input: {
  sceneId: string
  sceneNumber: number
  targetFps?: number
  automatedMetrics: AutomatedVideoTechnicalMetrics
  subjectiveAiAssessment?: StructuredMultimodalVideoAssessment | null
  lipSyncEvaluation?: LipSyncEvaluationRecord | null
  evaluatedAtIso?: string
}): CompleteVideoQualityInspectionReport {
  const issues: CompleteVideoQualityInspectionReport['issues'] = []
  const targetFps = input.targetFps ?? 24
  const m = input.automatedMetrics

  if (
    m.extractedInspectionFrames.length < MINIMUM_VIDEO_QC_SAMPLED_FRAMES ||
    m.temporalSignalStability.sampledFramesCount < MINIMUM_VIDEO_QC_SAMPLED_FRAMES
  ) {
    issues.push({
      layer: 'protocol_violation',
      code: 'SINGLE_FRAME_EVALUATION_FORBIDDEN',
      message: `Proibido avaliar vídeo apenas pelo primeiro frame: exigidos no mínimo ${MINIMUM_VIDEO_QC_SAMPLED_FRAMES} quadros distribuídos (início, meio e fim); recebidos ${m.extractedInspectionFrames.length} quadros extraídos e ${m.temporalSignalStability.sampledFramesCount} amostrados.`,
    })
  }

  // Verificar presença de início, meio e fim nos frames extraídos
  const roles = new Set(m.extractedInspectionFrames.map((f) => f.role))
  if (!roles.has('edit_start') || !roles.has('edit_middle_50pct') || !roles.has('edit_end')) {
    issues.push({
      layer: 'protocol_violation',
      code: 'MISSING_START_MID_END_COVERAGE',
      message:
        'A inspeção de vídeo exige obrigatoriamente quadros extraídos no início (edit_start), meio (edit_middle_50pct) e final (edit_end) da janela editorial.',
    })
  }

  if (m.extractedMotionClips.length < 3) {
    issues.push({
      layer: 'protocol_violation',
      code: 'MOTION_CLIPS_REQUIRED',
      message: `A inspeção exige trechos contíguos de vídeo em movimento (início, meio e fim da janela editorial); recebidos ${m.extractedMotionClips.length}. Quadros estáticos isolados não bastam.`,
    })
  }

  if (!m.masterAlignment.coversEditorialWindowWithSyncOffset) {
    issues.push({
      layer: 'automated_metric',
      code: 'INSUFFICIENT_DURATION_FOR_MASTER_SYNC_OFFSET',
      message: `Duração real do vídeo (${m.realDurationSec.toFixed(3)}s) insuficiente para syncOffsetSec (${m.masterAlignment.expectedSyncOffsetSec.toFixed(3)}s) + duração editorial (${m.masterAlignment.expectedEditDurationSec.toFixed(3)}s). Déficit: ${m.masterAlignment.durationShortfallSec.toFixed(3)}s.`,
    })
  }

  if (Math.abs(m.nominalFps - targetFps) > 0.5) {
    issues.push({
      layer: 'automated_metric',
      code: 'FPS_MISMATCH',
      message: `FPS medido (${m.nominalFps}) diverge do FPS esperado (${targetFps}).`,
    })
  }

  // O áudio embutido no vídeo LTX chega com um atraso determinístico de algumas dezenas de ms em relação ao WAV
  // de geração (medido igual em gerações independentes da mesma cena): regenerar não muda isso. Até 2 quadros é
  // tolerado; acima disso indica janela de áudio errada e reprova.
  const driftToleranceMs = Math.round((2 / targetFps) * 1000)
  if (
    m.masterAlignment.estimatedMasterTemporalDriftMs != null &&
    Math.abs(m.masterAlignment.estimatedMasterTemporalDriftMs) > driftToleranceMs
  ) {
    issues.push({
      layer: 'automated_metric',
      code: 'MASTER_TEMPORAL_DRIFT_EXCEEDED',
      message: `Deslocamento temporal estimado em relação ao master (${m.masterAlignment.estimatedMasterTemporalDriftMs.toFixed(1)} ms) excede a tolerância de ±${driftToleranceMs} ms (2 quadros a ${targetFps} fps).`,
    })
  }

  if (m.temporalSignalStability.automatedFlickerDetected) {
    issues.push({
      layer: 'automated_metric',
      code: 'AUTOMATED_LUMA_FLICKERING_DETECTED',
      message: `Oscilação luminosa de alta frequência detectada automaticamente (índice=${m.temporalSignalStability.alternatingFlickerIndex}, salto máx=${m.temporalSignalStability.maxFrameToFrameLumaJump}).`,
    })
  }

  if (m.temporalSignalStability.automatedFreezeDetected) {
    issues.push({
      layer: 'automated_metric',
      code: 'AUTOMATED_FROZEN_VIDEO_DETECTED',
      message: `Vídeo estático/congelado detectado (${(m.temporalSignalStability.frozenFrameRatio * 100).toFixed(1)}% de quadros consecutivos idênticos).`,
    })
  }

  const subj = input.subjectiveAiAssessment ?? null
  if (subj) {
    if (subj.inspectedFrameCount < MINIMUM_VIDEO_QC_SAMPLED_FRAMES) {
      issues.push({
        layer: 'protocol_violation',
        code: 'SUBJECTIVE_ASSESSMENT_INSUFFICIENT_FRAMES',
        message: `Avaliação qualitativa inspecionou apenas ${subj.inspectedFrameCount} frame(s); mínimo exigido: ${MINIMUM_VIDEO_QC_SAMPLED_FRAMES}.`,
      })
    }
    if (subj.facialIdentityStartMidEnd.inspectedTimestampsSec.length < 3) {
      issues.push({
        layer: 'protocol_violation',
        code: 'IDENTITY_START_MID_END_TIMESTAMPS_REQUIRED',
        message:
          'O critério de identidade facial exige evidência explícita em pelo menos 3 instantes (início, meio e final).',
      })
    }

    if (
      subj.inspectedMotionSegments.filter((s) => s.endSec - s.startSec >= 1.0).length < 3
    ) {
      issues.push({
        layer: 'protocol_violation',
        code: 'MOTION_EVIDENCE_REQUIRED',
        message:
          'A avaliação qualitativa exige evidência de pelo menos 3 trechos de vídeo em movimento (≥ 1,0 s cada: início, meio e fim); quadros estáticos isolados não bastam.',
      })
    }

    const criterionEntries: Array<[string, QualitativeCriterionAssessment]> = [
      ['facialIdentityStartMidEnd', subj.facialIdentityStartMidEnd],
      ['temporalIdentityDrift', subj.temporalIdentityDrift],
      ['voiceMouthSynchrony', subj.voiceMouthSynchrony],
      ['labialArticulation', subj.labialArticulation],
      ['teethAnatomy', subj.teethAnatomy],
      ['eyeMovement', subj.eyeMovement],
      ['walkNaturalness', subj.walkNaturalness],
      ['tattooStability', subj.tattooStability],
      ['wardrobeConsistency', subj.wardrobeConsistency],
      ['architecturalContinuity', subj.architecturalContinuity],
      ['cameraMotion', subj.cameraMotion],
      ['absenceOfDeformations', subj.absenceOfDeformations],
      ['absenceOfVisualFlickering', subj.absenceOfVisualFlickering],
      ...(subj.atmosphericRealism
        ? ([['atmosphericRealism', subj.atmosphericRealism]] as Array<[string, QualitativeCriterionAssessment]>)
        : []),
    ]

    for (const [key, val] of criterionEntries) {
      if (val.verdict === 'fail_regenerate') {
        issues.push({
          layer: 'qualitative_ai',
          code: `QUALITATIVE_FAIL_${key.toUpperCase()}`,
          message: `[${key}] Reprovado na inspeção multimodal: ${val.observation}`,
        })
      }
    }
  }

  const hasAutoOrProtocolFail = issues.some(
    (i) => i.layer === 'automated_metric' || i.layer === 'protocol_violation',
  )
  const hasQualitativeFail = issues.some((i) => i.layer === 'qualitative_ai')

  const overallGateStatus: CompleteVideoQualityInspectionReport['overallGateStatus'] =
    hasAutoOrProtocolFail
      ? 'failed_automated_metrics'
      : hasQualitativeFail
        ? 'failed_qualitative_criteria'
        : subj
          ? 'ready_for_human_review'
          : 'awaiting_multimodal_review'

  return {
    sceneId: input.sceneId,
    sceneNumber: input.sceneNumber,
    evaluatedAtIso: input.evaluatedAtIso ?? new Date().toISOString(),
    singleFrameEvaluationForbiddenEnforced: true,
    automatedMetrics: m,
    subjectiveAiAssessment: subj,
    lipSyncEvaluation: input.lipSyncEvaluation ?? buildNotEvaluatedLipSyncRecord(),
    qualityClaimsPolicy: {
      technicalIntegrityOnly: !(input.lipSyncEvaluation?.status === 'evaluated' && subj),
      artisticQualityEstablished: false,
      lipSyncProvenByAudioEnvelope: false,
      limitations: VIDEO_QC_LIMITATIONS,
    },
    overallGateStatus,
    issues,
  }
}

export interface BrollContextVisualQcInput {
  sceneId: string
  promptUsed: string
  artisticContext?: string
  qcObservations: string[]
  /** Outros prompts/descrições de B-rolls da mesma produção para detectar repetição estética. */
  siblingBrolls?: Array<{ sceneId: string; prompt: string }>
  /** True quando já existem versões alternativas salvas em disco para esta cena. */
  hasAlternativeVersionsOnDisk?: boolean
  /** True quando o frame inicial (start frame) já apresentava partículas/névoa/raios artificiais. */
  startFrameHadAtmosphericDefect?: boolean
}

export interface BrollContextVisualQcReport {
  sceneId: string
  passed: boolean
  justifiedPhenomena: JustifiedNaturalPhenomenon[]
  detectedDefectCategories: string[]
  originStage:
    | 'none'
    | 'prompt'
    | 'reference_or_start_frame'
    | 'video_generation'
    | 'cross_broll_repetition'
  aestheticRepetitionFlagged: boolean
  recommendedAction:
    | 'approve'
    | 'check_existing_alternatives_first'
    | 'clean_prompt_and_regenerate'
    | 'clean_reference_or_start_frame_first'
    | 'diversify_cinematography_prompt'
  reasons: string[]
}

/**
 * Avalia o controle de qualidade visual contextual de B-rolls (Seção 9):
 * detecta partículas artificiais, poeira decorativa, névoa artificial não prevista,
 * fumaça sem origem física, raios volumétricos exagerados, efeitos incompatíveis,
 * repetição estética entre B-rolls e aparência artificial de IA — sempre respeitando
 * o contexto e fenômenos naturais legitimamente motivados na cena.
 */
export function evaluateBrollVisualQcWithContext(
  input: BrollContextVisualQcInput,
): BrollContextVisualQcReport {
  const justifiedPhenomena = detectJustifiedNaturalPhenomena({
    prompt: input.promptUsed,
    artisticContext: input.artisticContext,
  })
  const defectCheck = detectArtificialAtmosphericDefectInQc(input.qcObservations, {
    prompt: input.promptUsed,
    artisticContext: input.artisticContext,
  })
  const promptAudit = auditPromptAtmosphericRealism({
    prompt: input.promptUsed,
    target: 'veo3',
    artisticContext: input.artisticContext,
  })
  const repetition =
    (input.siblingBrolls?.length ?? 0) > 0
      ? evaluateBrollAestheticRepetition([
          ...(input.siblingBrolls ?? []),
          { sceneId: input.sceneId, prompt: input.promptUsed },
        ])
      : null

  const reasons: string[] = []
  const categories: string[] = [...defectCheck.detectedCategories]

  if (defectCheck.hasArtificialAtmosphericDefect) {
    reasons.push(defectCheck.summary)
  }
  if (!promptAudit.clean) {
    const unsolicitedIssues = promptAudit.issues.filter((i) => i.code === 'UNSOLICITED_ATMOSPHERIC_CLICHE')
    const conflictIssues = promptAudit.issues.filter((i) => i.code === 'CONFLICTING_ATMOSPHERIC_INSTRUCTION')
    if (unsolicitedIssues.length > 0) {
      categories.push('unjustified_atmospheric_prompt_terms')
      reasons.push(
        `Prompt contém termos atmosféricos artificiais sem motivação natural (${unsolicitedIssues.map((i) => i.matched).join(', ')}).`,
      )
    }
    if (conflictIssues.length > 0) {
      categories.push('conflicting_atmospheric_instructions')
      reasons.push(conflictIssues.map((i) => i.message).join(' '))
    }
  }
  const aestheticRepetitionFlagged = Boolean(repetition?.repetitive)
  if (aestheticRepetitionFlagged && repetition) {
    categories.push('cross_broll_aesthetic_repetition')
    reasons.push(repetition.recommendation)
  }

  if (reasons.length === 0) {
    return {
      sceneId: input.sceneId,
      passed: true,
      justifiedPhenomena,
      detectedDefectCategories: [],
      originStage: 'none',
      aestheticRepetitionFlagged: false,
      recommendedAction: 'approve',
      reasons: [],
    }
  }

  let originStage: BrollContextVisualQcReport['originStage'] = 'video_generation'
  if (input.startFrameHadAtmosphericDefect) {
    originStage = 'reference_or_start_frame'
  } else if (!promptAudit.clean) {
    originStage = 'prompt'
  } else if (aestheticRepetitionFlagged && !defectCheck.hasArtificialAtmosphericDefect) {
    originStage = 'cross_broll_repetition'
  }

  let recommendedAction: BrollContextVisualQcReport['recommendedAction'] =
    'clean_prompt_and_regenerate'
  if (input.hasAlternativeVersionsOnDisk) {
    recommendedAction = 'check_existing_alternatives_first'
  } else if (originStage === 'reference_or_start_frame') {
    recommendedAction = 'clean_reference_or_start_frame_first'
  } else if (originStage === 'cross_broll_repetition') {
    recommendedAction = 'diversify_cinematography_prompt'
  }

  return {
    sceneId: input.sceneId,
    passed: false,
    justifiedPhenomena,
    detectedDefectCategories: [...new Set(categories)],
    originStage,
    aestheticRepetitionFlagged,
    recommendedAction,
    reasons,
  }
}
