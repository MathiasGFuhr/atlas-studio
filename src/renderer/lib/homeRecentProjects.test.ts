import { describe, expect, it } from 'vitest'
import type { Project } from '@shared/types'
import type { FlowProjectCardSummary } from '@shared/flowVideo'
import { buildHomeRecentProjects } from './homeRecentProjects'

function music(id: string, patch: Partial<Project> = {}): Project {
  return {
    id, name: id, description: '', songLyrics: '', projectType: 'music',
    workspace: 'music', channelId: null, projectFolderPath: null,
    createdAt: '2026-12-15T12:00:00Z', updatedAt: '2026-12-15T12:00:00Z',
    ...patch,
  }
}

function flow(id: string, patch: Partial<FlowProjectCardSummary> = {}): FlowProjectCardSummary {
  return {
    projectId: id, name: id, workspace: 'flow', flowStatus: 'active', channelName: null,
    projectFolderPath: null, folderExists: false, coverImagePath: null, coverDataUrl: null,
    sceneCount: 1, imageCount: 2, videoCount: 3, activeBatchStatus: null,
    flowProjectMode: 'unspecified', flowProjectId: null, flowProjectTitle: null,
    createdAt: '2026-12-16T12:00:00Z', updatedAt: '2026-12-16T12:00:00Z',
    ...patch,
  }
}

describe('buildHomeRecentProjects', () => {
  it('combines independent workspaces sorted by update and opens the correct project', () => {
    const result = buildHomeRecentProjects([music('music one', { trackCount: 1 })], [flow('flow&one')])
    expect(result.map((item) => item.kind)).toEqual(['flow', 'music'])
    expect(result[0]).toMatchObject({
      href: '/musica/flow/estudio?projeto=flow%26one',
      detail: '1 cena · 2 imagens · 3 vídeos',
    })
    expect(result[1]).toMatchObject({ href: '/musica/projetos/music%20one', detail: '1 faixa' })
  })

  it('abre a montagem no Atlas Preview quando o projeto Flow é o de um clipe', () => {
    const [card] = buildHomeRecentProjects([], [flow('flow-1')], { 'flow-1': { previewId: 'p1', liveShow: false, exported: false, montageOf: 'a' } })
    expect(card.href).toBe('/atlas-preview?cantor=unassigned&preview=p1&producao=a')
  })

  it('never duplicates or mislabels a music project returned by the mock Flow summaries', () => {
    const result = buildHomeRecentProjects(
      [music('regular'), music('flow-one', { workspace: 'flow' })],
      [flow('regular', { workspace: 'music' }), flow('flow-one')],
    )
    expect(result.map(({ id, kind }) => [id, kind])).toEqual([['flow-one', 'flow'], ['regular', 'music']])
  })

  it('uses real cover paths, and reports the actual batch or project state', () => {
    const result = buildHomeRecentProjects([], [
      flow('paused', { flowStatus: 'paused', activeBatchStatus: 'running' }),
      flow('running', { activeBatchStatus: 'running', coverImagePath: 'C:\\clipes\\Faithful God\\1.png' }),
      flow('waiting', { activeBatchStatus: 'waiting_approval', coverDataUrl: 'data:image/png;base64,AAA' }),
    ])
    expect(result.find((item) => item.id === 'paused')?.state?.label).toBe('Pausado')
    expect(result.find((item) => item.id === 'running')).toMatchObject({
      state: { label: 'Em geração', tone: 'active' },
      cover: 'atlas-media://local/?p=C%3A%5Cclipes%5CFaithful%20God%5C1.png&w=360',
    })
    expect(result.find((item) => item.id === 'waiting')).toMatchObject({
      state: { label: 'Em aprovação', tone: 'attention' }, cover: 'data:image/png;base64,AAA',
    })
    expect(buildHomeRecentProjects([], [])).toEqual([])
  })
})
