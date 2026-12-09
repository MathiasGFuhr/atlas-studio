import type { AiStudioSceneAssetRecord } from './types'
import { classifySceneFrameQcState, type CanonicalQcState } from './qcClassification'

export interface SceneFrameLtx25Eligibility {
  allowed: boolean
  code:
    | 'SCENE_FRAME_MISSING_FOR_LTX25'
    | 'SCENE_FRAME_REJECTED_FOR_LTX25'
    | 'SCENE_FRAME_QC_REJECTED_FOR_LTX25'
    | 'SCENE_FRAME_QC_EVALUATOR_ERROR'
    | 'SCENE_FRAME_QC_INCONCLUSIVE'
    | 'SCENE_FRAME_MISSING_VISUAL_REFERENCES_FOR_LTX25'
    | null
  reason: string | null
  qcDecision: 'approved' | 'rejected' | 'missing'
  /** Estado canônico em 5 níveis (Seção 4): distingue reprovação real de erro do avaliador e inconclusivo. */
  qcState: CanonicalQcState
  artistDecharacterized: boolean
  sentIngredientsCount: number
  sentAliases: string[]
  qcSummary: string | null
  qcReasons: string[]
}

export function evaluateSceneFrameLtx25Eligibility(
  asset: AiStudioSceneAssetRecord | null | undefined,
): SceneFrameLtx25Eligibility {
  if (!asset) {
    return {
      allowed: false,
      code: 'SCENE_FRAME_MISSING_FOR_LTX25',
      reason: 'Nenhum frame inicial encontrado para esta cena.',
      qcDecision: 'missing',
      qcState: 'not_evaluated',
      artistDecharacterized: false,
      sentIngredientsCount: 0,
      sentAliases: [],
      qcSummary: null,
      qcReasons: [],
    }
  }

  const qc =
    asset.qcReport && typeof asset.qcReport === 'object'
      ? (asset.qcReport as Record<string, unknown>)
      : null
  const classified = classifySceneFrameQcState(asset)
  const qcDecision: 'approved' | 'rejected' | 'missing' =
    classified.state === 'approved'
      ? 'approved'
      : classified.state === 'rejected'
        ? 'rejected'
        : 'missing'
  const artistDecharacterized = qc?.artistDecharacterized === true
  const blocksLtx25 = qc?.blocksLtx25 === true
  const qcSummary = typeof qc?.summary === 'string' && qc.summary.trim() ? qc.summary.trim() : null
  const qcReasons = Array.isArray(qc?.rejectionReasons)
    ? qc.rejectionReasons.map((r) => String(r ?? '').trim()).filter(Boolean)
    : []

  const sentOrigins = Array.isArray(asset.sourceOrigins) ? asset.sourceOrigins : []
  const sentAliases = sentOrigins
    .map((o) => (o && typeof o === 'object' && typeof o.alias === 'string' ? o.alias.trim() : ''))
    .filter(Boolean)

  // Aprovação manual explícita do proprietário com trava (`approvalStatus === 'approved' && lockedByHuman === true`)
  // libera o frame para LTX-2.3 mesmo quando o QC automático anterior havia reprovado (BUG-P09-08).
  if (asset.approvalStatus === 'approved' && asset.lockedByHuman === true) {
    return {
      allowed: true,
      code: null,
      reason: null,
      qcDecision: 'approved',
      qcState: 'approved',
      artistDecharacterized: false,
      sentIngredientsCount: sentOrigins.length,
      sentAliases,
      qcSummary: qcSummary || 'Aprovado e travado manualmente pelo proprietário.',
      qcReasons: [],
    }
  }

  // Falha técnica do avaliador: bloqueia envio ao LTX até reavaliação, SEM marcar a mídia como reprovada
  if (classified.state === 'evaluator_technical_error') {
    return {
      allowed: false,
      code: 'SCENE_FRAME_QC_EVALUATOR_ERROR',
      reason:
        classified.reason ||
        'O avaliador de QC apresentou falha técnica. Reavalie o mesmo frame antes de liberar para o LTX-2.3 (sem regenerar a imagem).',
      qcDecision: 'missing',
      qcState: 'evaluator_technical_error',
      artistDecharacterized: false,
      sentIngredientsCount: sentOrigins.length,
      sentAliases,
      qcSummary,
      qcReasons,
    }
  }

  // Resultado inconclusivo: requer análise complementar (não é reprovação automática)
  if (classified.state === 'inconclusive') {
    return {
      allowed: false,
      code: 'SCENE_FRAME_QC_INCONCLUSIVE',
      reason:
        classified.reason ||
        'Resultado de QC visual inconclusivo. Execute análise complementar antes de liberar para o LTX-2.3.',
      qcDecision: 'missing',
      qcState: 'inconclusive',
      artistDecharacterized: false,
      sentIngredientsCount: sentOrigins.length,
      sentAliases,
      qcSummary,
      qcReasons,
    }
  }

  if (qcDecision === 'rejected' || blocksLtx25 || artistDecharacterized) {
    return {
      allowed: false,
      code: 'SCENE_FRAME_QC_REJECTED_FOR_LTX25',
      reason:
        qcSummary ||
        (artistDecharacterized
          ? 'Frame rejeitado automaticamente pelo QC visual multimodal por descaracterização do artista. Bloqueado para envio ao LTX-2.3.'
          : 'Frame reprovado no controle de qualidade visual multimodal. Bloqueado para envio ao LTX-2.3.'),
      qcDecision: 'rejected',
      qcState: 'rejected',
      artistDecharacterized,
      sentIngredientsCount: sentOrigins.length,
      sentAliases,
      qcSummary,
      qcReasons,
    }
  }

  if (asset.approvalStatus === 'rejected') {
    return {
      allowed: false,
      code: 'SCENE_FRAME_REJECTED_FOR_LTX25',
      reason:
        qcSummary ||
        'Frame rejeitado na revisão visual. Regenere o frame inicial antes de liberar para o LTX-2.3.',
      qcDecision,
      qcState: 'rejected',
      artistDecharacterized,
      sentIngredientsCount: sentOrigins.length,
      sentAliases,
      qcSummary,
      qcReasons,
    }
  }

  if (
    asset.provider === 'google_flow_flowpilot' &&
    sentOrigins.length === 0 &&
    asset.approvalStatus !== 'approved' &&
    qcDecision !== 'approved'
  ) {
    return {
      allowed: false,
      code: 'SCENE_FRAME_MISSING_VISUAL_REFERENCES_FOR_LTX25',
      reason:
        'Frame gerado sem ingredientes visuais auditados no Google Flow e sem aprovação visual/QC. Regenere o frame com referências válidas antes de enviar ao LTX-2.3.',
      qcDecision,
      qcState: classified.state,
      artistDecharacterized,
      sentIngredientsCount: 0,
      sentAliases,
      qcSummary,
      qcReasons,
    }
  }

  return {
    allowed: true,
    code: null,
    reason: null,
    qcDecision,
    qcState: classified.state,
    artistDecharacterized,
    sentIngredientsCount: sentOrigins.length,
    sentAliases,
    qcSummary,
    qcReasons,
  }
}
