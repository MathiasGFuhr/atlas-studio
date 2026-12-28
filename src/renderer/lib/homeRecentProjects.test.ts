import { describe, expect, it } from 'vitest'
import type { Project } from '@shared/types'
import { buildHomeRecentProjects } from './homeRecentProjects'

function music(id: string, patch: Partial<Project> = {}): Project {
  return {
    id, name: id, description: '', songLyrics: '', projectType: 'music',
    workspace: 'music', channelId: null, projectFolderPath: null,
    createdAt: '2026-12-15T12:00:00Z', updatedAt: '2026-12-15T12:00:00Z',
    ...patch,
  }
}

describe('buildHomeRecentProjects', () => {
  it('ordena pela última alteração e abre o projeto certo', () => {
    const result = buildHomeRecentProjects([
      music('music one', { trackCount: 1 }),
      music('newer', { updatedAt: '2026-12-16T12:00:00Z' }),
    ])
    expect(result.map((item) => item.id)).toEqual(['newer', 'music one'])
    expect(result[1]).toMatchObject({ href: '/musica/projetos/music%20one', detail: '1 faixa' })
    expect(buildHomeRecentProjects([])).toEqual([])
  })

  it('nunca mostra os projetos internos do Atlas Flow', () => {
    const result = buildHomeRecentProjects([music('song'), music('Lançamento · song', { workspace: 'flow' })])
    expect(result.map((item) => item.id)).toEqual(['song'])
  })
})
