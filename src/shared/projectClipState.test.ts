import { describe, expect, it } from 'vitest'
import { isProjectVideoDone, splitSingerProjects } from './projectClipState'

const project = (id: string, extra: Record<string, unknown> = {}) => ({ id, ...extra })
const song = (projectId: string, status: 'todo' | 'done' = 'todo') => ({ projectId, status })
const state = (extra = {}) => ({ previewId: null, liveShow: false, exported: false, ...extra })

describe('tela do cantor', () => {
  it('separa músicas novas, em andamento e prontas', () => {
    const projects = [project('nova'), project('comecada'), project('antiga'), project('exportada'), project('publicada', { scheduledVideoStatus: 'publicado' }), project('marcada')]
    const inbox = [song('nova'), song('comecada'), song('marcada', 'done')]
    const lists = splitSingerProjects(projects, inbox, {
      comecada: state({ previewId: 'p1' }),
      exportada: state({ exported: true }),
    })
    expect(lists.fresh.map((p) => p.id)).toEqual(['nova'])
    expect(lists.inProgress.map((p) => p.id)).toEqual(['comecada', 'antiga'])
    expect(lists.done.map((p) => p.id)).toEqual(['exportada', 'publicada', 'marcada'])
  })

  it('um show do Live Director tira a música das novas', () => {
    const lists = splitSingerProjects([project('a')], [song('a')], { a: state({ liveShow: true }) })
    expect(lists.fresh).toEqual([])
    expect(lists.inProgress).toHaveLength(1)
  })

  it('agendado sai de Em andamento, mesmo já exportado; publicado continua em Prontos', () => {
    const agenda = (id: string, status: string) => project(id, { scheduledVideoStatus: status })
    const lists = splitSingerProjects(
      [agenda('na-agenda', 'agendando'), agenda('exportado', 'agendando'), agenda('editando', 'editando'), agenda('no-ar', 'publicado'), agenda('nova', 'agendando')],
      [song('nova')],
      { exportado: state({ exported: true }) },
    )
    expect(lists.scheduled.map((p) => p.id)).toEqual(['na-agenda', 'exportado'])
    expect(lists.inProgress.map((p) => p.id)).toEqual(['editando'])
    expect(lists.done.map((p) => p.id)).toEqual(['no-ar'])
    expect(lists.fresh.map((p) => p.id)).toEqual(['nova'])
  })

  it('reconhece vídeo pronto mesmo quando o projeto ainda está em Agendados', () => {
    const agenda = (id: string) => project(id, { scheduledVideoStatus: 'agendando' })
    const inbox = [song('marcado', 'done'), song('pendente', 'todo')]
    const states = {
      exportado: state({ exported: true, step: { stage: 'videos', done: 46, total: 48, halt: 'paused' } }),
      pendente: state({ previewId: 'p1', step: { stage: 'videos', done: 10, total: 48, halt: 'paused' } }),
    }
    expect(isProjectVideoDone(agenda('exportado'), inbox, states)).toBe(true)
    expect(isProjectVideoDone(agenda('marcado'), inbox, states)).toBe(true)
    expect(isProjectVideoDone(project('publicado', { scheduledVideoStatus: 'publicado' }), inbox, states)).toBe(true)
    expect(isProjectVideoDone(agenda('pendente'), inbox, states)).toBe(false)
    expect(isProjectVideoDone(agenda('sem-clipe'), inbox, states)).toBe(false)
  })
})
