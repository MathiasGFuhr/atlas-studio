import type { AiStudioSceneAssetRecord } from './types'

export interface SceneFrameLtx25Eligibility {
  allowed: boolean
  code:
    | 'SCENE_FRAME_MISSING_FOR_LTX25'
    | 'SCENE_FRAME_REJECTED_FOR_LTX25'
    | 'SCENE_FRAME_QC_REJECTED_FOR_LTX25'
    | 'SCENE_FRAME_MISSING_VISUAL_REFERENCES_FOR_LTX25'
    | null
  reason: string | null
  qcDecision: 'approved' | 'rejected' | 'missing'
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
  const qcDecision: 'approved' | 'rejected' | 'missing' =
    qc?.decision === 'approved'
      ? 'approved'
      : qc?.decision === 'rejected'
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

  if (qcDecision === 'rejected' || blocksLtx25 || artistDecharacterized) {
    return {
      allowed: false,
      code: 'SCENE_FRAME_QC_REJECTED_FOR_LTX25',
      reason:
        qcSummary ||
        (artistDecharacterized
          ? 'Frame rejeitado automaticamente pelo QC visual multimodal por descaracterização do artista. Bloqueado para envio ao LTX-2.5.'
          : 'Frame reprovado no controle de qualidade visual multimodal. Bloqueado para envio ao LTX-2.5.'),
      qcDecision: 'rejected',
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
        'Frame rejeitado na revisão visual. Regenere o frame inicial antes de liberar para o LTX-2.5.',
      qcDecision,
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
        'Frame gerado sem ingredientes visuais auditados no Google Flow e sem aprovação visual/QC. Regenere o frame com referências válidas antes de enviar ao LTX-2.5.',
      qcDecision,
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
    artistDecharacterized,
    sentIngredientsCount: sentOrigins.length,
    sentAliases,
    qcSummary,
    qcReasons,
  }
}
