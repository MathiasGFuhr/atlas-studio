import { describe, expect, it } from 'vitest'
import { splitSingerProjects } from './projectClipState'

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
})
