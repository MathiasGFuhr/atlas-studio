/**
 * Classificação canônica em 5 estados para o Controle de Qualidade do Atlas AI Studio:
 *   A. `approved`                  — Mídia efetivamente aprovada com evidências
 *   B. `rejected`                  — Mídia efetivamente reprovada por defeito real
 *   C. `inconclusive`              — Resultado inconclusivo (evidência insuficiente / perfil não calibrado)
 *   D. `evaluator_technical_error` — Falha técnica do avaliador (timeout, JSON inválido, CLI indisponível)
 *   E. `not_evaluated`             — Mídia ainda não avaliada
 *
 * Regras invioláveis:
 * - Resultado inconclusivo NUNCA é tratado automaticamente como reprovação.
 * - Falha técnica do avaliador NUNCA significa que a imagem/vídeo esteja incorreto nem dispara regeneração paga.
 * - Aprovação complementar exige evidências quantitativas + técnicas/visuais explícitas (jamais aprova sem evidências).
 */

import type { AiStudioSceneAssetRecord } from './types'
import {
  isUserApprovedLtx23PositiveReference,
  type LipSyncQcAssetRecord,
  type LipSyncQcEvaluation,
} from './lipSyncQc'

export type CanonicalQcState =
  | 'approved'
  | 'rejected'
  | 'inconclusive'
  | 'evaluator_technical_error'
  | 'not_evaluated'

export const CANONICAL_QC_STATE_LABELS: Record<CanonicalQcState, string> = {
  approved: 'Aprovada',
  rejected: 'Reprovada',
  inconclusive: 'Inconclusiva',
  evaluator_technical_error: 'Erro técnico do avaliador',
  not_evaluated: 'Não avaliada',
}

export interface CanonicalQcClassification {
  state: CanonicalQcState
  reason: string | null
  isEvaluatorError: boolean
  shouldRetryEvaluator: boolean
  shouldRegenerateMedia: boolean
}

export type ComplementaryLipSyncVerdict =
  | 'approved_calibrated'
  | 'approved_complementary'
  | 'partial_sync_observed'
  | 'defect_observed'
  | 'inconclusive'
  | 'evaluator_technical_error'
  | 'not_evaluated'

export interface ComplementaryLipSyncAssessment {
  canonicalState: CanonicalQcState
  verdict: ComplementaryLipSyncVerdict
  badgeLabel: string
  tone: 'success' | 'warning' | 'danger' | 'neutral'
  summary: string
  evidencePoints: string[]
  requiresHumanCheck: boolean
  isResolvedFromUncalibrated: boolean
}

const EVALUATOR_ERROR_PATTERNS = [
  /n[aã]o\s+retornou\s+(?:veredito\s+)?json\s+v[aá]lido/i,
  /antigravity\s+cli\s+n[aã]o\s+autenticado/i,
  /antigravity\s+n[aã]o\s+est[aá]\s+conectado/i,
  /servi[cç]o\s+de\s+qc\s+visual\s+multimodal\s+n[aã]o\s+configurado/i,
  /avaliador\s+de\s+qc\s+visual\s+multimodal\s+indispon[ií]vel/i,
  /falha\s+t[eé]cnica\s+durante\s+a\s+inspe[cç][aã]o/i,
  /inspe[cç][aã]o\s+visual\s+do\s+frame\s+n[aã]o\s+p[oô]de\s+ser\s+conclu[ií]da/i,
  /revisor\s+multimodal\s+falhou/i,
  /timed?\s*out|etimedout|tempo\s+limite|timeout\s+after|aborted/i,
  /econnrefused|econnreset|fetch\s+failed|socket\s+hang\s+up|http\s+50[234]|enoent/i,
  /\bevaluator_failed\b|\bevaluator_technical_error\b|\bqc_error\b/i,
]

export function isEvaluatorTechnicalErrorMessage(raw: string | null | undefined): boolean {
  const txt = String(raw ?? '').trim()
  if (!txt) return false
  return EVALUATOR_ERROR_PATTERNS.some((rx) => rx.test(txt))
}

/**
 * Classifica o estado canônico de QC de um frame inicial (`frame_image`),
 * distinguindo reprovação visual real de falha técnica do avaliador, resultado inconclusivo ou ausência de avaliação.
 */
export function classifySceneFrameQcState(
  asset: Pick<AiStudioSceneAssetRecord, 'approvalStatus' | 'qcReport' | 'lockedByHuman'> | null | undefined,
): CanonicalQcClassification {
  if (!asset) {
    return {
      state: 'not_evaluated',
      reason: 'Nenhum frame gerado ainda.',
      isEvaluatorError: false,
      shouldRetryEvaluator: false,
      shouldRegenerateMedia: false,
    }
  }

  // Decisão humana explícita com trava (`approvalStatus === 'approved' && lockedByHuman === true`)
  // prevalece sobre o veredito do QC automático, preservando o `qcReport` original para auditoria (BUG-P09-08).
  if (asset.approvalStatus === 'approved' && asset.lockedByHuman === true) {
    return {
      state: 'approved',
      reason: 'Aprovado e travado manualmente pelo proprietário.',
      isEvaluatorError: false,
      shouldRetryEvaluator: false,
      shouldRegenerateMedia: false,
    }
  }

  const qc =
    asset.qcReport && typeof asset.qcReport === 'object'
      ? (asset.qcReport as Record<string, unknown>)
      : null

  if (!qc || (qc.decision == null && qc.qcState == null && qc.evaluatorFailure == null)) {
    if (asset.approvalStatus === 'approved' && asset.lockedByHuman) {
      return {
        state: 'approved',
        reason: 'Aprovado e travado manualmente pelo usuário.',
        isEvaluatorError: false,
        shouldRetryEvaluator: false,
        shouldRegenerateMedia: false,
      }
    }
    if (asset.approvalStatus === 'rejected') {
      return {
        state: 'rejected',
        reason: 'Frame marcado como reprovado.',
        isEvaluatorError: false,
        shouldRetryEvaluator: false,
        shouldRegenerateMedia: true,
      }
    }
    return {
      state: 'not_evaluated',
      reason: 'Frame salvo em disco aguardando avaliação de QC.',
      isEvaluatorError: false,
      shouldRetryEvaluator: true,
      shouldRegenerateMedia: false,
    }
  }

  const explicitState = typeof qc.qcState === 'string' ? qc.qcState : null
  const decision = typeof qc.decision === 'string' ? qc.decision : null
  const summary = typeof qc.summary === 'string' ? qc.summary.trim() : ''
  const reasons = Array.isArray(qc.rejectionReasons)
    ? qc.rejectionReasons.map((r) => String(r ?? '').trim()).filter(Boolean)
    : []
  const combinedReason = [summary, ...reasons].filter(Boolean).join(' | ')

  // 1. Falha técnica do avaliador (explícita ou inferida de relatórios legados)
  if (
    explicitState === 'evaluator_technical_error' ||
    decision === 'evaluator_technical_error' ||
    qc.evaluatorFailure === true ||
    (decision === 'rejected' &&
      qc.artistDecharacterized !== true &&
      Number(qc.overallScore ?? 0) === 0 &&
      isEvaluatorTechnicalErrorMessage(combinedReason))
  ) {
    return {
      state: 'evaluator_technical_error',
      reason: summary || reasons[0] || 'Falha técnica do avaliador de QC visual.',
      isEvaluatorError: true,
      shouldRetryEvaluator: true,
      shouldRegenerateMedia: false,
    }
  }

  // 2. Resultado inconclusivo
  if (explicitState === 'inconclusive' || decision === 'inconclusive') {
    return {
      state: 'inconclusive',
      reason: summary || reasons[0] || 'Avaliação visual inconclusiva — requer análise complementar.',
      isEvaluatorError: false,
      shouldRetryEvaluator: true,
      shouldRegenerateMedia: false,
    }
  }

  // 3. Aprovação explícita (ou override humano explícito travado pelo usuário)
  if (
    explicitState === 'approved' ||
    (decision === 'approved' && qc.blocksLtx25 !== true && qc.artistDecharacterized !== true)
  ) {
    return {
      state: 'approved',
      reason: summary || 'Frame aprovado pelo QC visual multimodal.',
      isEvaluatorError: false,
      shouldRetryEvaluator: false,
      shouldRegenerateMedia: false,
    }
  }

  // 4. Reprovação real com evidência
  if (
    explicitState === 'rejected' ||
    decision === 'rejected' ||
    qc.blocksLtx25 === true ||
    qc.artistDecharacterized === true ||
    asset.approvalStatus === 'rejected'
  ) {
    return {
      state: 'rejected',
      reason: reasons[0] || summary || 'Frame reprovado pelo controle de qualidade visual.',
      isEvaluatorError: false,
      shouldRetryEvaluator: false,
      shouldRegenerateMedia: true,
    }
  }

  return {
    state: 'not_evaluated',
    reason: 'Frame aguardando conclusão do controle de qualidade.',
    isEvaluatorError: false,
    shouldRetryEvaluator: true,
    shouldRegenerateMedia: false,
  }
}

/**
 * Classifica o estado canônico de QC de uma performance em vídeo (`lipsync_video` ou `broll_video`).
 */
export function classifyPerformanceVideoQcState(
  asset: Pick<AiStudioSceneAssetRecord, 'approvalStatus' | 'qcReport' | 'assetRole' | 'lockedByHuman'> | null | undefined,
): CanonicalQcClassification & {
  technicalState: CanonicalQcState
  visualState: CanonicalQcState
} {
  if (!asset) {
    return {
      state: 'not_evaluated',
      technicalState: 'not_evaluated',
      visualState: 'not_evaluated',
      reason: 'Vídeo ainda não gerado.',
      isEvaluatorError: false,
      shouldRetryEvaluator: false,
      shouldRegenerateMedia: false,
    }
  }

  // Decisão humana explícita com trava (`approvalStatus === 'approved' && lockedByHuman === true`)
  // prevalece sobre o veredito do QC automático, preservando o `qcReport` original para auditoria (BUG-P09-08).
  if (asset.approvalStatus === 'approved' && asset.lockedByHuman === true) {
    return {
      state: 'approved',
      technicalState: 'approved',
      visualState: 'approved',
      reason: 'Aprovado e travado manualmente pelo proprietário.',
      isEvaluatorError: false,
      shouldRetryEvaluator: false,
      shouldRegenerateMedia: false,
    }
  }

  const qc =
    asset.qcReport && typeof asset.qcReport === 'object'
      ? (asset.qcReport as Record<string, unknown>)
      : null
  const pqc =
    qc?.performanceQc && typeof qc.performanceQc === 'object'
      ? (qc.performanceQc as Record<string, unknown>)
      : null

  // B-roll Veo validado tecnicamente no download sem bloco performanceQc
  if (!pqc) {
    if (asset.approvalStatus === 'approved') {
      return {
        state: 'approved',
        technicalState: 'approved',
        visualState: asset.assetRole === 'broll_video' ? 'approved' : 'not_evaluated',
        reason: 'Vídeo aprovado.',
        isEvaluatorError: false,
        shouldRetryEvaluator: false,
        shouldRegenerateMedia: false,
      }
    }
    if (asset.approvalStatus === 'rejected') {
      return {
        state: 'rejected',
        technicalState: 'rejected',
        visualState: 'rejected',
        reason: 'Vídeo reprovado.',
        isEvaluatorError: false,
        shouldRetryEvaluator: false,
        shouldRegenerateMedia: true,
      }
    }
    return {
      state: 'not_evaluated',
      technicalState: 'not_evaluated',
      visualState: 'not_evaluated',
      reason: 'Vídeo salvo aguardando inspeção de QC.',
      isEvaluatorError: false,
      shouldRetryEvaluator: true,
      shouldRegenerateMedia: false,
    }
  }

  const decision = typeof pqc.decision === 'string' ? pqc.decision : ''
  const canonical = typeof pqc.canonicalQcState === 'string' ? pqc.canonicalQcState : ''
  const failingCodes = Array.isArray(pqc.failingCodes)
    ? pqc.failingCodes.map((c) => String(c ?? '').trim()).filter(Boolean)
    : []
  const mm =
    pqc.multimodalReview && typeof pqc.multimodalReview === 'object'
      ? (pqc.multimodalReview as Record<string, unknown>)
      : null
  const mmRan = mm?.ran === true
  const mmNote = typeof mm?.note === 'string' ? mm.note.trim() : ''

  if (
    decision === 'evaluator_technical_error' ||
    canonical === 'evaluator_technical_error' ||
    pqc.evaluatorError === true
  ) {
    return {
      state: 'evaluator_technical_error',
      technicalState: 'approved',
      visualState: 'evaluator_technical_error',
      reason:
        (typeof pqc.evaluatorErrorMessage === 'string' && pqc.evaluatorErrorMessage.trim()) ||
        mmNote ||
        'Falha técnica do avaliador de vídeo (reavaliar sem regenerar mídia).',
      isEvaluatorError: true,
      shouldRetryEvaluator: true,
      shouldRegenerateMedia: false,
    }
  }

  if (decision === 'rejected_technical') {
    return {
      state: 'rejected',
      technicalState: 'rejected',
      visualState: 'not_evaluated',
      reason: failingCodes.length > 0 ? `Falha técnica: ${failingCodes.join(', ')}` : 'Vídeo reprovado tecnicamente.',
      isEvaluatorError: false,
      shouldRetryEvaluator: false,
      shouldRegenerateMedia: true,
    }
  }

  if (decision === 'rejected_visual') {
    return {
      state: 'rejected',
      technicalState: 'approved',
      visualState: 'rejected',
      reason: failingCodes.length > 0 ? `Falha visual: ${failingCodes.join(', ')}` : 'Vídeo reprovado na inspeção visual.',
      isEvaluatorError: false,
      shouldRetryEvaluator: false,
      shouldRegenerateMedia: true,
    }
  }

  if (
    decision === 'inconclusive' ||
    canonical === 'inconclusive' ||
    (decision === 'approved_technical' && mmRan)
  ) {
    return {
      state: 'inconclusive',
      technicalState: 'approved',
      visualState: 'inconclusive',
      reason:
        (typeof pqc.inconclusiveReason === 'string' && pqc.inconclusiveReason.trim()) ||
        mmNote ||
        'Revisão visual incompleta — necessária análise complementar.',
      isEvaluatorError: false,
      shouldRetryEvaluator: true,
      shouldRegenerateMedia: false,
    }
  }

  if (decision === 'approved_technical_and_visual') {
    return {
      state: 'approved',
      technicalState: 'approved',
      visualState: 'approved',
      reason: 'Aprovado no QC técnico e visual multimodal.',
      isEvaluatorError: false,
      shouldRetryEvaluator: false,
      shouldRegenerateMedia: false,
    }
  }

  if (decision === 'approved_technical') {
    return {
      state: 'approved',
      technicalState: 'approved',
      visualState: 'not_evaluated',
      reason: 'Aprovado tecnicamente (revisão visual multimodal não executada).',
      isEvaluatorError: false,
      shouldRetryEvaluator: false,
      shouldRegenerateMedia: false,
    }
  }

  return {
    state: 'not_evaluated',
    technicalState: 'not_evaluated',
    visualState: 'not_evaluated',
    reason: 'Estado de QC de performance não avaliado.',
    isEvaluatorError: false,
    shouldRetryEvaluator: true,
    shouldRegenerateMedia: false,
  }
}

/**
 * Análise complementar fundamentada para resultados do Atlas LipSync QC (Seção 4).
 *
 * Resolve o defeito onde 100% das cenas LTX-2.3 apareciam como "Inconclusivo" apenas porque
 * `profileCalibrated === false` (perfil calibrado em LTX-2.5), distinguindo com evidências:
 * - Sincronia vocal comprovada por análise complementar (métricas fortes + QC técnico/visual aprovado + referência LTX-2.3).
 * - Sincronia parcial observada (com intervalos mapeados).
 * - Defeito vocal concreto observado (ex.: boca fechada cantando / sem correspondência).
 * - Genuinamente inconclusivo (ex.: rosto rastreado < 60% ou < 1,5 s de voz).
 * - Falha técnica do avaliador (nunca reprova o vídeo).
 */
export function resolveComplementaryLipSyncAssessment(input: {
  lipSyncQc: LipSyncQcAssetRecord | LipSyncQcEvaluation | null | undefined
  performanceQc?: Record<string, unknown> | null
  modelUsed?: string | null
}): ComplementaryLipSyncAssessment {
  const ls = input.lipSyncQc
  if (!ls || ls.status === 'not_evaluated') {
    return {
      canonicalState: 'not_evaluated',
      verdict: 'not_evaluated',
      badgeLabel: 'Não avaliado',
      tone: 'neutral',
      summary: 'Aguardando avaliação local de sincronia labial.',
      evidencePoints: [],
      requiresHumanCheck: false,
      isResolvedFromUncalibrated: false,
    }
  }

  if (ls.status === 'evaluator_failed') {
    const errTxt = 'error' in ls && ls.error ? ls.error : 'Falha técnica do worker local de LipSync QC.'
    return {
      canonicalState: 'evaluator_technical_error',
      verdict: 'evaluator_technical_error',
      badgeLabel: 'Erro no avaliador',
      tone: 'neutral',
      summary: `Avaliador de LipSync indisponível: ${errTxt}. O vídeo não foi reprovado; reavaliação será agendada.`,
      evidencePoints: [errTxt],
      requiresHumanCheck: false,
      isResolvedFromUncalibrated: false,
    }
  }

  if (ls.status === 'regenerating') {
    return {
      canonicalState: 'not_evaluated',
      verdict: 'not_evaluated',
      badgeLabel: 'Reavaliando',
      tone: 'neutral',
      summary: 'Nova versão sendo preparada para avaliação de sincronia labial.',
      evidencePoints: [],
      requiresHumanCheck: false,
      isResolvedFromUncalibrated: false,
    }
  }

  const ev = ls as LipSyncQcEvaluation
  const metrics = ev.metrics
  const findings = ev.findings ?? []
  const failFindings = findings.filter((f) => f.severity === 'fail')
  const warnFindings = findings.filter((f) => f.severity === 'warn')
  const evidencePoints: string[] = []

  if (metrics) {
    evidencePoints.push(`Rosto visível na voz: ${Math.round(metrics.faceCoverageInVocal * 100)}%`)
    if (metrics.matchedWindowFraction != null) {
      evidencePoints.push(`Janelas sincronizadas: ${Math.round(metrics.matchedWindowFraction * 100)}% (${metrics.evaluableSyncWindows} janelas)`)
    }
    if (metrics.offsetVsBaselineMs != null) {
      evidencePoints.push(`Deslocamento vs linha de base: ${metrics.offsetVsBaselineMs >= 0 ? '+' : ''}${metrics.offsetVsBaselineMs} ms`)
    }
    if (metrics.globalProminence != null) {
      evidencePoints.push(`Proeminência audiovisual: ${metrics.globalProminence.toFixed(2)}`)
    }
  }

  // Perfil calibrado já trouxe veredito definitivo
  if (ev.profileCalibrated && ev.status === 'approved') {
    return {
      canonicalState: 'approved',
      verdict: 'approved_calibrated',
      badgeLabel: 'Sincronia OK',
      tone: 'success',
      summary: 'Sincronia labial aprovada em perfil calibrado.',
      evidencePoints,
      requiresHumanCheck: false,
      isResolvedFromUncalibrated: false,
    }
  }
  if (ev.profileCalibrated && ev.status === 'partial_sync') {
    return {
      canonicalState: 'approved',
      verdict: 'partial_sync_observed',
      badgeLabel: 'Sincronia parcial',
      tone: 'warning',
      summary: warnFindings[0]?.message || 'Sincronia labial parcialmente alinhada; revisar trechos destacados.',
      evidencePoints,
      requiresHumanCheck: true,
      isResolvedFromUncalibrated: false,
    }
  }
  if (ev.profileCalibrated && ev.status === 'rejected') {
    return {
      canonicalState: 'rejected',
      verdict: 'defect_observed',
      badgeLabel: 'Dessincronizado',
      tone: 'danger',
      summary: failFindings[0]?.message || ev.reasons[0] || 'Dessincronia labial confirmada.',
      evidencePoints,
      requiresHumanCheck: true,
      isResolvedFromUncalibrated: false,
    }
  }

  // Caso principal observado em "O Muro Caiu": status === 'inconclusive'
  // 1) Verifica se faltou evidência física real (rosto ausente < 60%, pouca voz < 1.5s, < 3 janelas)
  const hasInsufficientPhysicalEvidence =
    !metrics ||
    metrics.vocalActiveSec < 1.5 ||
    metrics.faceCoverageInVocal < 0.6 ||
    metrics.evaluableSyncWindows < 3

  if (hasInsufficientPhysicalEvidence) {
    const specificCause = !metrics
      ? 'Sem medições audiovisuais disponíveis.'
      : metrics.vocalActiveSec < 1.5
        ? `Pouca atividade vocal mensurável (${metrics.vocalActiveSec.toFixed(1)} s).`
        : metrics.faceCoverageInVocal < 0.6
          ? `Rosto rastreado em ${Math.round(metrics.faceCoverageInVocal * 100)}% dos quadros com voz (mínimo 60%).`
          : `Apenas ${metrics.evaluableSyncWindows} janela(s) avaliável(is) (mínimo 3).`
    return {
      canonicalState: 'inconclusive',
      verdict: 'inconclusive',
      badgeLabel: 'Inconclusivo (evidência)',
      tone: 'warning',
      summary: `${specificCause} Requer verificação visual direcionada; não foi reprovado automaticamente.`,
      evidencePoints,
      requiresHumanCheck: true,
      isResolvedFromUncalibrated: false,
    }
  }

  // 2) Evidência física EXISTE, mas o perfil não estava calibrado para LTX-2.3 -> executar análise complementar fundamentada
  const pqc = input.performanceQc ?? null
  const pqcDecision = typeof pqc?.decision === 'string' ? pqc.decision : null
  const pqcVisualOk = pqcDecision === 'approved_technical_and_visual'
  const pqcTechnicalOk = pqcDecision === 'approved_technical_and_visual' || pqcDecision === 'approved_technical'
  const automatedMetrics =
    pqc?.automatedMetrics && typeof pqc.automatedMetrics === 'object'
      ? (pqc.automatedMetrics as Record<string, unknown>)
      : null
  const masterAlign =
    automatedMetrics?.masterAlignment && typeof automatedMetrics.masterAlignment === 'object'
      ? (automatedMetrics.masterAlignment as Record<string, unknown>)
      : null
  const masterCorr =
    typeof masterAlign?.masterEnvelopeCorrelation === 'number' ? masterAlign.masterEnvelopeCorrelation : null
  const masterDriftMs =
    typeof masterAlign?.estimatedMasterTemporalDriftMs === 'number' ? masterAlign.estimatedMasterTemporalDriftMs : null

  if (pqcVisualOk) {
    evidencePoints.push('QC técnico + visual multimodal: aprovado')
  } else if (pqcTechnicalOk) {
    evidencePoints.push('QC técnico determinístico: aprovado')
  }
  if (masterCorr != null) {
    evidencePoints.push(`Alinhamento com áudio master: ${(masterCorr * 100).toFixed(0)}% (desvio ${masterDriftMs ?? 0} ms)`)
  }
  const positiveLtx23Ref = isUserApprovedLtx23PositiveReference(input.modelUsed)
  if (positiveLtx23Ref) {
    evidencePoints.push('Preset LTX-2.3 aprovado como referência positiva do estúdio')
  }

  // 2a) Defeito objetivo real detectado pelas medições (ex.: V01 MOUTH_CLOSED_WHILE_SINGING)
  if (ev.wouldRejectInEnforce || failFindings.length > 0) {
    const primaryFail = failFindings[0]
    const detail = primaryFail
      ? `${primaryFail.message} (${primaryFail.startSec.toFixed(1)}–${primaryFail.endSec.toFixed(1)} s)`
      : ev.reasons.find((r) => !/sem calibra/i.test(r)) || 'Desvio objetivo detectado nas medições de LipSync.'
    return {
      canonicalState: 'rejected',
      verdict: 'defect_observed',
      badgeLabel: 'Atenção vocal',
      tone: 'danger',
      summary: `Análise complementar apontou defeito objetivo em observação: ${detail}`,
      evidencePoints,
      requiresHumanCheck: true,
      isResolvedFromUncalibrated: true,
    }
  }

  // 2b) Evidência forte de boa sincronia vocal (ex.: V09 94%, V05 74%, V10 69%, V06 66%, V08 61%)
  const matched = metrics.matchedWindowFraction ?? 0
  const prominence = metrics.globalProminence ?? 0
  const absOffsetMs = Math.abs(metrics.offsetVsBaselineMs ?? 0)
  const strongSyncMetrics =
    matched >= 0.6 &&
    prominence >= 0.15 &&
    absOffsetMs <= 80 &&
    (metrics.lipGapRangeInVocal == null || metrics.lipGapRangeInVocal >= 0.05) &&
    (masterCorr == null || masterCorr >= 0.65)

  if (strongSyncMetrics && (pqcVisualOk || (pqcTechnicalOk && matched >= 0.7))) {
    return {
      canonicalState: 'approved',
      verdict: 'approved_complementary',
      badgeLabel: 'Sincronia evidenciada',
      tone: 'success',
      summary: `Conclusão fundamentada por análise complementar (perfil ${ev.profileId} em observação): ${Math.round(matched * 100)}% das janelas sincronizadas, proeminência ${prominence.toFixed(2)} e QC técnico/visual aprovado.`,
      evidencePoints,
      requiresHumanCheck: false,
      isResolvedFromUncalibrated: true,
    }
  }

  // 2c) Evidência moderada / sincronia parcial (ex.: V12 48%)
  if (matched >= 0.35 && prominence >= 0.12 && absOffsetMs <= 120 && pqcTechnicalOk) {
    return {
      canonicalState: 'approved',
      verdict: 'partial_sync_observed',
      badgeLabel: 'Sincronia parcial',
      tone: 'warning',
      summary: `Análise complementar indicou sincronia parcial (${Math.round(matched * 100)}% das janelas com correspondência, sem falha crítica de articulação).`,
      evidencePoints,
      requiresHumanCheck: true,
      isResolvedFromUncalibrated: true,
    }
  }

  // 2d) Evidência realmente ambígua -> permanece honestamente inconclusivo (nunca aprova sem evidência)
  return {
    canonicalState: 'inconclusive',
    verdict: 'inconclusive',
    badgeLabel: 'Inconclusivo',
    tone: 'warning',
    summary: `Evidência complementar insuficiente para conclusão definitiva (janelas sincronizadas: ${Math.round(matched * 100)}%, proeminência: ${prominence.toFixed(2)}).`,
    evidencePoints,
    requiresHumanCheck: true,
    isResolvedFromUncalibrated: false,
  }
}

