import type { AiStudioSceneAssetRecord } from '@shared/aiStudio/types'
import {
  LIPSYNC_QC_STATUS_LABEL,
  type LipSyncQcAssetRecord,
  type LipSyncQcEvaluation,
  type LipSyncQcStatus,
} from '@shared/aiStudio/lipSyncQc'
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
  failingCodes?: string[]
  multimodalReview?: { ran?: boolean; note?: string }
}

type LipSyncRecord = LipSyncQcAssetRecord

const NOT_EVALUATED: QcBadge = { label: 'Não avaliado', tone: 'neutral', detail: 'Sem avaliação registrada para esta versão.' }

export function technicalBadge(qc: PerformanceQcReport | null): QcBadge {
  switch (qc?.decision) {
    case 'approved_technical':
    case 'approved_technical_and_visual':
    case 'rejected_visual':
      return { label: 'Aprovado', tone: 'success', detail: 'Duração, FPS, quadros congelados, cintilação e áudio conferidos.' }
    case 'rejected_technical':
      return { label: 'Reprovado', tone: 'danger', detail: (qc.failingCodes ?? []).join(', ') || 'Falha técnica medida.' }
    default:
      return NOT_EVALUATED
  }
}

export function visualBadge(qc: PerformanceQcReport | null): QcBadge {
  if (!qc?.decision) return NOT_EVALUATED
  if (qc.decision === 'approved_technical_and_visual')
    return { label: 'Aprovado', tone: 'success', detail: qc.multimodalReview?.note ?? 'Revisão visual multimodal aprovada.' }
  if (qc.decision === 'rejected_visual')
    return { label: 'Reprovado', tone: 'danger', detail: (qc.failingCodes ?? []).join(', ') || 'Falha visual observada.' }
  if (qc.decision === 'rejected_technical') return { label: 'Não avaliado', tone: 'neutral', detail: 'Não executado: a versão falhou no QC técnico.' }
  if (qc.multimodalReview?.ran)
    return { label: 'Inconclusivo', tone: 'warning', detail: qc.multimodalReview.note ?? 'Evidência visual insuficiente.' }
  return { label: 'Não avaliado', tone: 'neutral', detail: qc.multimodalReview?.note ?? 'Revisor multimodal indisponível.' }
}

const LIPSYNC_TONE: Record<LipSyncQcStatus, StudioTone> = {
  approved: 'success',
  rejected: 'danger',
  inconclusive: 'warning',
  not_evaluated: 'neutral',
  regenerating: 'active',
  evaluator_failed: 'warning',
}

export function lipSyncBadge(record: LipSyncRecord | null): QcBadge {
  if (!record) return NOT_EVALUATED
  if (record.queueState !== 'done') {
    return record.queueState === 'queued'
      ? { label: 'Na fila', tone: 'info', detail: 'Aguardando a fila local do LipSync QC.' }
      : { label: 'Avaliando', tone: 'active', pulsing: true, detail: 'Medindo boca × voz na CPU local.' }
  }
  const ev = record
  const observeReject = ev.mode === 'observe' && ev.status === 'rejected'
  const label = observeReject ? 'Reprovado (observação)' : LIPSYNC_QC_STATUS_LABEL[ev.status]
  const tone = observeReject ? 'warning' : LIPSYNC_TONE[ev.status]
  const detail =
    ev.status === 'inconclusive' && ev.wouldRejectInEnforce
      ? `Sem calibração ativa; as medições indicariam reprovação. ${ev.reasons.join(' ')}`
      : ev.reasons.join(' ') || (ev.status === 'approved' ? 'Boca corresponde à voz no deslocamento calibrado.' : '')
  return { label, tone, detail }
}

function versionRow(asset: AiStudioSceneAssetRecord): PerformanceQcVersionRow {
  const qcReport = (asset.qcReport ?? {}) as { performanceQc?: PerformanceQcReport; lipSyncQc?: LipSyncRecord }
  const perf = qcReport.performanceQc ?? null
  const ls = qcReport.lipSyncQc ?? null
  return {
    assetId: asset.id,
    version: asset.version,
    localPath: asset.localPath,
    createdAt: asset.createdAt,
    approvalStatus: asset.approvalStatus,
    technical: technicalBadge(perf),
    visual: visualBadge(perf),
    lipSync: lipSyncBadge(ls),
    lipSyncEvaluation: ls && ls.queueState === 'done' ? ls : null,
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

export function summarizeLipSyncRows(rows: PerformanceQcSceneRow[]): { evaluated: number; rejected: number; pending: number } {
  let evaluated = 0
  let rejected = 0
  let pending = 0
  for (const r of rows) {
    const ev = r.current.lipSyncEvaluation
    if (ev) evaluated += 1
    else if (r.current.lipSync.label === 'Na fila' || r.current.lipSync.label === 'Avaliando') pending += 1
    if (ev && (ev.status === 'rejected' || ev.wouldRejectInEnforce)) rejected += 1
  }
  return { evaluated, rejected, pending }
}
