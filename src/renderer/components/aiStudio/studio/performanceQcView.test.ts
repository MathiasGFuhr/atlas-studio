import { describe, expect, it } from 'vitest'
import type { StudioSceneViewModel } from './studioDomain'
import { buildPerformanceQcRows, lipSyncBadge, summarizeLipSyncRows, technicalBadge, visualBadge } from './performanceQcView'

function asset(version: number, qcReport: Record<string, unknown> | null) {
  return {
    id: `a${version}`,
    version,
    assetRole: 'lipsync_video',
    localPath: `C:/v${version}.mp4`,
    createdAt: `2026-11-30T0${version}:00:00.000Z`,
    approvalStatus: 'approved',
    qcReport,
  }
}

function vm(sceneId: string, category: string, versions: ReturnType<typeof asset>[]): StudioSceneViewModel {
  return { sceneId, sceneNumber: 4, category, videoVersions: versions } as unknown as StudioSceneViewModel
}

const evaluation = (over: Record<string, unknown>) => ({
  queueState: 'done',
  updatedAtIso: 'x',
  schemaVersion: 1,
  status: 'approved',
  mode: 'observe',
  wouldRejectInEnforce: false,
  evaluatorVersion: 'w',
  profileId: 'p',
  profileCalibrated: true,
  evaluatedAtIso: 'x',
  cacheKey: null,
  inputs: null,
  metrics: null,
  findings: [],
  reasons: [],
  limitations: [],
  timingsSec: null,
  evidence: null,
  error: null,
  ...over,
})

describe('QC das performances — visão', () => {
  it('lista só performances vocais, versão atual primeiro e histórico preservado', () => {
    const rows = buildPerformanceQcRows([
      vm('V01', 'VOCAL_PERFORMANCE', [asset(2, null), asset(1, null)]),
      vm('I01', 'INSTRUMENTAL_PERFORMANCE', [asset(1, null)]),
      vm('V02', 'VOCAL_PERFORMANCE', []),
    ])
    expect(rows.map((r) => r.sceneId)).toEqual(['V01'])
    expect(rows[0]!.current.version).toBe(2)
    expect(rows[0]!.history.map((h) => h.version)).toEqual([1])
  })

  it('sem registro de lipsync mostra "Não avaliado" (nunca aprovação implícita)', () => {
    const b = lipSyncBadge(null)
    expect(b.label).toBe('Não avaliado')
  })

  it('estados de fila e reprovação em observação ficam explícitos', () => {
    expect(lipSyncBadge({ status: 'not_evaluated', queueState: 'queued', updatedAtIso: 'x', mode: 'observe' }).label).toBe('Na fila')
    expect(lipSyncBadge({ status: 'not_evaluated', queueState: 'running', updatedAtIso: 'x', mode: 'observe' }).pulsing).toBe(true)
    const obs = lipSyncBadge(evaluation({ status: 'rejected', mode: 'observe' }) as never)
    expect(obs.label).toBe('Reprovado (observação)')
    expect(lipSyncBadge(evaluation({ status: 'rejected', mode: 'enforce' }) as never).tone).toBe('danger')
    expect(lipSyncBadge(evaluation({ status: 'evaluator_failed' }) as never).label).toBe('Falha técnica no avaliador')
  })

  it('separa QC técnico e visual da mesma decisão', () => {
    expect(technicalBadge({ decision: 'rejected_visual' }).label).toBe('Aprovado')
    expect(visualBadge({ decision: 'rejected_visual', failingCodes: ['QUALITATIVE_FAIL_X'] }).label).toBe('Reprovado')
    expect(visualBadge({ decision: 'approved_technical', multimodalReview: { ran: false } }).label).toBe('Não avaliado')
    expect(visualBadge({ decision: 'rejected_technical' }).detail).toMatch(/QC técnico/)
  })

  it('resumo separa avaliadas, reprovadas, parciais, inconclusivas, falhas do avaliador e fila', () => {
    const rows = buildPerformanceQcRows([
      vm('V01', 'VOCAL_PERFORMANCE', [asset(1, { lipSyncQc: evaluation({ status: 'inconclusive', wouldRejectInEnforce: true }) })]),
      vm('V02', 'VOCAL_PERFORMANCE', [asset(1, { lipSyncQc: { status: 'not_evaluated', queueState: 'queued', updatedAtIso: 'x', mode: 'observe' } })]),
      vm('V03', 'VOCAL_PERFORMANCE', [asset(1, { lipSyncQc: evaluation({ status: 'approved' }) })]),
      vm('V04', 'VOCAL_PERFORMANCE', [asset(1, { lipSyncQc: evaluation({ status: 'partial_sync' }) })]),
      vm('V05', 'VOCAL_PERFORMANCE', [asset(1, { lipSyncQc: evaluation({ status: 'rejected', mode: 'observe' }) })]),
      vm('V06', 'VOCAL_PERFORMANCE', [asset(1, { lipSyncQc: evaluation({ status: 'evaluator_failed', error: 'venv ausente' }) })]),
    ])
    expect(summarizeLipSyncRows(rows)).toEqual({
      evaluated: 4,
      rejected: 1,
      partial: 1,
      inconclusive: 1,
      evaluatorFailed: 1,
      pending: 1,
    })
  })
})
