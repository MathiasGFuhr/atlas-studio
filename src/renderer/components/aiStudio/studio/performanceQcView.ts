import type { AiStudioSceneAssetRecord } from '@shared/aiStudio/types'
import {
  LIPSYNC_QC_STATUS_LABEL,
  effectiveLipSyncQcStatus,
  type LipSyncQcAssetRecord,
  type LipSyncQcEvaluation,
  type LipSyncQcStatus,
} from '@shared/aiStudio/lipSyncQc'
import {
  resolveComplementaryLipSyncAssessment,
  type ComplementaryLipSyncAssessment,
} from '@shared/aiStudio/qcClassification'
import type { StudioTone } from './studioDesign'
import type { StudioSceneViewModel } from './studioDomain'

/** Visão dos três QCs (técnico, visual, lipsync) de cada versão de performance vocal. Puro, sem I/O. */

export interface QcBadge {
  label: string
  tone: StudioTone
  pulsing?: boolean
  detail: string
}

export interface PerformanceQcVersionRow {
  assetId: string
  version: number
  localPath: string
  createdAt: string
  approvalStatus: string
  technical: QcBadge
  visual: QcBadge
  lipSync: QcBadge
  lipSyncEvaluation: LipSyncQcEvaluation | null
  lipSyncComplementary?: ComplementaryLipSyncAssessment | null
  failingCodes: string[]
}

export interface PerformanceQcSceneRow {
  sceneId: string
  sceneNumber: number
  current: PerformanceQcVersionRow
  history: PerformanceQcVersionRow[]
}

type PerformanceQcReport = {
  decision?: string
  canonicalQcState?: string
  evaluatorError?: boolean
  evaluatorErrorMessage?: string | null
  inconclusiveReason?: string | null
  failingCodes?: string[]
  multimodalReview?: { ran?: boolean; note?: string }
  automatedMetrics?: Record<string, unknown>
}

type LipSyncRecord = LipSyncQcAssetRecord

const NOT_EVALUATED: QcBadge = { label: 'Não avaliado', tone: 'neutral', detail: 'Sem avaliação registrada para esta versão.' }

export function technicalBadge(qc: PerformanceQcReport | null): QcBadge {
  switch (qc?.decision) {
    case 'approved_technical':
    case 'approved_technical_and_visual':
    case 'rejected_visual':
    case 'inconclusive':
    case 'evaluator_technical_error':
      return { label: 'Aprovado', tone: 'success', detail: 'Duração, FPS, quadros congelados, cintilação e áudio conferidos.' }
    case 'rejected_technical':
      return { label: 'Reprovado', tone: 'danger', detail: (qc.failingCodes ?? []).join(', ') || 'Falha técnica medida.' }
    default:
      return NOT_EVALUATED
  }
}

export function visualBadge(qc: PerformanceQcReport | null): QcBadge {
  if (!qc?.decision) return NOT_EVALUATED
  if (qc.decision === 'evaluator_technical_error' || qc.canonicalQcState === 'evaluator_technical_error' || qc.evaluatorError) {
    return {
      label: 'Erro no avaliador',
      tone: 'neutral',
      detail: qc.evaluatorErrorMessage ?? qc.multimodalReview?.note ?? 'Falha técnica do avaliador visual (reavaliação sem regerar).',
    }
  }
  if (qc.decision === 'approved_technical_and_visual')
    return { label: 'Aprovado', tone: 'success', detail: qc.multimodalReview?.note ?? 'Revisão visual multimodal aprovada.' }
  if (qc.decision === 'rejected_visual')
    return { label: 'Reprovado', tone: 'danger', detail: (qc.failingCodes ?? []).join(', ') || 'Falha visual observada.' }
  if (qc.decision === 'rejected_technical') return { label: 'Não avaliado', tone: 'neutral', detail: 'Não executado: a versão falhou no QC técnico.' }
  if (qc.decision === 'inconclusive' || qc.canonicalQcState === 'inconclusive' || qc.multimodalReview?.ran)
    return { label: 'Inconclusivo', tone: 'warning', detail: qc.inconclusiveReason ?? qc.multimodalReview?.note ?? 'Evidência visual insuficiente.' }
  return { label: 'Não avaliado', tone: 'neutral', detail: qc.multimodalReview?.note ?? 'Revisor multimodal indisponível.' }
}

const LIPSYNC_TONE: Record<LipSyncQcStatus, StudioTone> = {
  approved: 'success',
  partial_sync: 'warning',
  rejected: 'danger',
  inconclusive: 'warning',
  not_evaluated: 'neutral',
  regenerating: 'active',
  evaluator_failed: 'warning',
}

export function lipSyncBadge(
  record: LipSyncRecord | null,
  complementaryOpts?: { performanceQc?: Record<string, unknown> | null; modelUsed?: string | null },
): QcBadge {
  if (!record) return NOT_EVALUATED
  if (record.queueState !== 'done') {
    return record.queueState === 'queued'
      ? { label: 'Na fila', tone: 'info', detail: 'Aguardando a fila local do LipSync QC.' }
      : { label: 'Avaliando', tone: 'active', pulsing: true, detail: 'Medindo boca × voz na CPU local.' }
  }
  const ev = record
  const status = effectiveLipSyncQcStatus(ev)

  // Análise complementar fundamentada para resultados inconclusivos por perfil não calibrado (Seção 4)
  if (status === 'inconclusive' && !ev.profileCalibrated && ev.metrics && complementaryOpts) {
    const comp = resolveComplementaryLipSyncAssessment({
      lipSyncQc: ev,
      performanceQc: complementaryOpts.performanceQc ?? null,
      modelUsed: complementaryOpts.modelUsed ?? null,
    })
    if (comp.isResolvedFromUncalibrated) {
      return {
        label: comp.badgeLabel,
        tone: comp.tone,
        detail: `${comp.summary}${comp.evidencePoints.length > 0 ? ` (${comp.evidencePoints.join(' · ')})` : ''}`,
      }
    }
  }

  const observeReject = ev.mode === 'observe' && status === 'rejected'
  const visualLimitation = status === 'inconclusive' ? ev.findings.find((finding) =>
    finding.code === 'MOUTH_OCCLUDED' || finding.code === 'FACE_LOST' ||
    finding.code === 'MULTIPLE_FACES' || finding.code === 'MOUTH_VISIBILITY_UNVERIFIED',
  ) : undefined
  const limitationLabels = {
    MOUTH_OCCLUDED: 'Boca ocluída',
    FACE_LOST: 'Rosto não identificado',
    MULTIPLE_FACES: 'Identidade do rosto incerta',
    MOUTH_VISIBILITY_UNVERIFIED: 'Visibilidade da boca incerta',
  } as const
  const label = observeReject ? 'Reprovado (observação)' :
    (visualLimitation && visualLimitation.code in limitationLabels ? limitationLabels[visualLimitation.code as keyof typeof limitationLabels] : LIPSYNC_QC_STATUS_LABEL[status])
  const tone = observeReject ? 'warning' : LIPSYNC_TONE[status]
  const detail =
    status === 'evaluator_failed' ? ev.error ?? 'Falha ao executar o avaliador local.' :
      visualLimitation ? visualLimitation.message :
      status === 'inconclusive' && ev.wouldRejectInEnforce
      ? `Sem calibração ativa; as medições indicariam reprovação. ${ev.reasons.join(' ')}`
      : ev.reasons.join(' ') || (status === 'approved'
        ? 'Boca corresponde à voz no deslocamento calibrado.'
        : status === 'partial_sync' ? 'Há trechos com perda de correspondência ou cobertura insuficiente. Verifique os intervalos do relatório.' : '')
  return { label, tone, detail }
}

function versionRow(asset: AiStudioSceneAssetRecord): PerformanceQcVersionRow {
  const qcReport = (asset.qcReport ?? {}) as {
    performanceQc?: PerformanceQcReport
    lipSyncQc?: LipSyncRecord
    workflowPreset?: string
  }
  const perf = qcReport.performanceQc ?? null
  const ls = qcReport.lipSyncQc ?? null
  const modelUsed = typeof qcReport.workflowPreset === 'string' ? qcReport.workflowPreset : asset.modelUsed
  const complementary =
    ls && ls.queueState === 'done' && !ls.profileCalibrated && ls.metrics
      ? resolveComplementaryLipSyncAssessment({
          lipSyncQc: ls,
          performanceQc: (perf as Record<string, unknown> | null) ?? null,
          modelUsed,
        })
      : null
  return {
    assetId: asset.id,
    version: asset.version,
    localPath: asset.localPath,
    createdAt: asset.createdAt,
    approvalStatus: asset.approvalStatus,
    technical: technicalBadge(perf),
    visual: visualBadge(perf),
    lipSync: lipSyncBadge(ls, {
      performanceQc: (perf as Record<string, unknown> | null) ?? null,
      modelUsed,
    }),
    lipSyncEvaluation: ls && ls.queueState === 'done' ? ls : null,
    lipSyncComplementary: complementary,
    failingCodes: perf?.failingCodes ?? [],
  }
}

export function buildPerformanceQcRows(sceneVms: StudioSceneViewModel[]): PerformanceQcSceneRow[] {
  return sceneVms
    .filter((s) => s.category === 'VOCAL_PERFORMANCE')
    .map((s) => {
      const versions = s.videoVersions.filter((a) => a.assetRole === 'lipsync_video')
      if (versions.length === 0) return null
      const rows = versions.map(versionRow)
      return { sceneId: s.sceneId, sceneNumber: s.sceneNumber, current: rows[0]!, history: rows.slice(1) }
    })
    .filter((r): r is PerformanceQcSceneRow => r != null)
}

export function summarizeLipSyncRows(rows: PerformanceQcSceneRow[]) {
  const summary = { evaluated: 0, rejected: 0, pending: 0, partial: 0, inconclusive: 0, evaluatorFailed: 0 }
  for (const r of rows) {
    const ev = r.current.lipSyncEvaluation
    if (!ev) {
      if (r.current.lipSync.label === 'Na fila' || r.current.lipSync.label === 'Avaliando') summary.pending += 1
      continue
    }
    const status = effectiveLipSyncQcStatus(ev)
    if (status === 'evaluator_failed') {
      summary.evaluatorFailed += 1
      continue
    }
    summary.evaluated += 1
    const comp = r.current.lipSyncComplementary
    if (status === 'inconclusive' && comp?.isResolvedFromUncalibrated) {
      if (comp.verdict === 'defect_observed') summary.rejected += 1
      else if (comp.verdict === 'partial_sync_observed') summary.partial += 1
      else if (comp.verdict === 'inconclusive') summary.inconclusive += 1
      // `approved_complementary`: concluído com evidências (não soma em inconclusivo!)
      continue
    }
    if (status === 'rejected') summary.rejected += 1
    if (status === 'partial_sync') summary.partial += 1
    if (status === 'inconclusive') summary.inconclusive += 1
  }
  return summary
}
