import { describe, expect, it } from 'vitest'
import type { AiStudioIpcWorkspaceSnapshot } from '@shared/aiStudio/ipcTypes'
import type { StudioSceneViewModel } from './studioDomain'
import {
  buildScoreTicks,
  buildStudioScore,
  formatSectionLabel,
  pickInitialSceneId,
  resolveSceneState,
  resolveSectionKind,
  sceneAtTime,
} from './studioScore'

type SceneSeed = {
  id: string
  start: number
  end: number
  category?: string
  frameStatus?: string
  videoStatus?: string
  frame?: string
}

function sceneVm(seed: SceneSeed): StudioSceneViewModel {
  return {
    scene: { id: seed.id, editStartSec: seed.start, editEndSec: seed.end },
    sceneId: seed.id.toUpperCase(),
    category: seed.category ?? 'VOCAL_PERFORMANCE',
    frameStatus: seed.frameStatus ?? 'missing',
    videoStatus: seed.videoStatus ?? 'missing',
    latestFrame: seed.frame ? { localPath: seed.frame } : null,
  } as unknown as StudioSceneViewModel
}

function snapshotWith(track: Record<string, unknown> | null): AiStudioIpcWorkspaceSnapshot {
  return { track } as unknown as AiStudioIpcWorkspaceSnapshot
}

describe('partitura da produção', () => {
  it('reconhece o tipo do trecho pelo tipo da análise ou pelo nome livre', () => {
    expect(resolveSectionKind('qualquer nome', 'final_chorus')).toBe('refrao')
    expect(resolveSectionKind('PRÉ-REFRÃO 2')).toBe('pre')
    expect(resolveSectionKind('Refrão final')).toBe('refrao')
    expect(resolveSectionKind('Verse 1')).toBe('verso')
    expect(resolveSectionKind('Interlúdio')).toBe('solo')
    expect(resolveSectionKind('nome desconhecido', 'tipo_novo')).toBe('intro')
  })

  it('normaliza nomes em caixa alta sem mexer nos já escritos em caixa mista', () => {
    expect(formatSectionLabel('REFRÃO 1')).toBe('Refrão 1')
    expect(formatSectionLabel('Refrão da Ana')).toBe('Refrão da Ana')
    expect(formatSectionLabel('   ')).toBe('Trecho')
  })

  it('junta cortes vizinhos do mesmo trecho e limita ao fim da música', () => {
    const score = buildStudioScore(
      snapshotWith({
        duration: 60,
        captions: [],
        cuts: [
          { section: 'VERSO 1', start: 10, end: 20 },
          { section: 'INTRO', start: 0, end: 10 },
          { section: 'VERSO 1', start: 20, end: 35 },
          { section: 'OUTRO', start: 35, end: 80 },
        ],
      }),
      [],
    )
    expect(score.sections.map((s) => [s.label, s.startSec, s.endSec])).toEqual([
      ['Intro', 0, 10],
      ['Verso 1', 10, 35],
      ['Outro', 35, 60],
    ])
  })

  it('geração em andamento vence a reprovação anterior; vídeo aprovado é o único estado pronto', () => {
    const state = (seed: Omit<SceneSeed, 'id' | 'start' | 'end'>) =>
      resolveSceneState(sceneVm({ id: 'v01', start: 0, end: 1, ...seed }))
    expect(state({ videoStatus: 'running', frameStatus: 'rejected' })).toBe('gerando')
    expect(state({ videoStatus: 'approved', frame: 'a.jpg' })).toBe('pronta')
    expect(state({ frameStatus: 'rejected', frame: 'a.jpg' })).toBe('atencao')
    expect(state({ frameStatus: 'approved', frame: 'a.jpg' })).toBe('frame')
    expect(state({})).toBe('planejada')
  })

  it('conta estados e segundos prontos e liga cada cena ao seu trecho', () => {
    const score = buildStudioScore(
      snapshotWith({
        duration: 30,
        captions: [{ start: 1, end: 3, text: 'verso' }, { start: 4, end: 4, text: 'vazio' }],
        cuts: [{ section: 'VERSO', start: 0, end: 15 }, { section: 'REFRÃO', start: 15, end: 30 }],
      }),
      [
        sceneVm({ id: 'b01', start: 16, end: 20, category: 'NARRATIVE_BROLL', frame: 'b.jpg' }),
        sceneVm({ id: 'v01', start: 0, end: 8, videoStatus: 'approved', frame: 'a.jpg' }),
        sceneVm({ id: 'v02', start: 5, end: 5 }),
      ],
    )
    expect(score.scenes.map((s) => [s.code, s.lane, s.section?.label])).toEqual([
      ['V01', 'voz', 'Verso'],
      ['B01', 'broll', 'Refrão'],
    ])
    expect(score.counts).toMatchObject({ pronta: 1, frame: 1, planejada: 0 })
    expect(score.readySec).toBe(8)
    expect(score.lines).toHaveLength(1)
    expect(pickInitialSceneId(score)).toBe('b01')
    expect(sceneAtTime(score, 8)).toBeNull()
    expect(sceneAtTime(score, 7.9)?.id).toBe('v01')
  })

  it('funciona sem áudio, sem trechos e sem cenas', () => {
    const score = buildStudioScore(snapshotWith(null), [])
    expect(score).toMatchObject({ durationSec: 0, sections: [], scenes: [], ticks: [], readySec: 0 })
    expect(pickInitialSceneId(score)).toBeNull()
  })

  it('mantém a régua legível em qualquer duração', () => {
    for (const duration of [8, 60, 242, 283, 3600]) {
      const ticks = buildScoreTicks(duration)
      expect(ticks.length).toBeGreaterThan(2)
      expect(ticks.length).toBeLessThanOrEqual(12)
      expect(ticks.at(-1)!).toBeLessThanOrEqual(duration * 0.92)
    }
  })
})
