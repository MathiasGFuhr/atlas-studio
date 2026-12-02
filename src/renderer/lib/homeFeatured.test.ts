import { describe, expect, it } from 'vitest'
import type { AiStudioIpcRunSummary } from '@shared/aiStudio/ipcTypes'
import { pickHomeFeatured } from './homeFeatured'

function summary(id: string, productionState: string, updatedAt: string, percent?: number): AiStudioIpcRunSummary {
  return {
    run: { id, productionState, updatedAt } as unknown as AiStudioIpcRunSummary['run'],
    projectName: `Produção ${id}`,
    projectFolderPath: null,
    artistName: 'Daniel de Jesus',
    trackName: null,
    trackDurationSec: null,
    conceptsCount: 0,
    scenesCount: 0,
    assetsCount: 0,
    activeJobsCount: 0,
    editorProjectId: null,
    progress: percent === undefined ? undefined : ({ overallPercent: percent } as AiStudioIpcRunSummary['progress']),
  } as AiStudioIpcRunSummary
}

describe('pickHomeFeatured', () => {
  it('sem produções, não há destaque', () => {
    expect(pickHomeFeatured([])).toBeNull()
    expect(pickHomeFeatured(null)).toBeNull()
  })

  it('prefere o que está acontecendo agora, depois o que precisa de você, depois a pausada', () => {
    const runs = [
      summary('pausada', 'paused', '2026-12-02T10:00:00Z', 70),
      summary('revisao', 'reference_review', '2026-12-01T10:00:00Z'),
      summary('gerando', 'generating', '2026-11-30T10:00:00Z', 40),
    ]
    expect(pickHomeFeatured(runs)?.runId).toBe('gerando')
    expect(pickHomeFeatured(runs.slice(0, 2))?.runId).toBe('revisao')
    expect(pickHomeFeatured(runs.slice(0, 1))).toMatchObject({ runId: 'pausada', kind: 'paused', headline: 'Continue de onde parou', percent: 70 })
  })

  it('no empate, a mais recente; concluídas e canceladas ficam de fora', () => {
    const runs = [
      summary('antiga', 'paused', '2026-11-01T10:00:00Z'),
      summary('recente', 'paused', '2026-12-01T10:00:00Z'),
      summary('pronta', 'exported', '2026-12-02T10:00:00Z'),
      summary('cancelada', 'blocked', '2026-12-02T11:00:00Z'),
    ]
    expect(pickHomeFeatured(runs)?.runId).toBe('recente')
    expect(pickHomeFeatured(runs.slice(2))).toBeNull()
  })

  it('falha usa tom de erro; revisão usa tom de atenção (nunca ouro)', () => {
    expect(pickHomeFeatured([summary('x', 'failed', '2026-12-01T00:00:00Z')])?.tone).toBe('danger')
    expect(pickHomeFeatured([summary('y', 'concept_review', '2026-12-01T00:00:00Z')])?.tone).toBe('attention')
  })

  it('limita o percentual entre 0 e 100', () => {
    expect(pickHomeFeatured([summary('z', 'generating', '2026-12-01T00:00:00Z', 140)])?.percent).toBe(100)
  })
})
