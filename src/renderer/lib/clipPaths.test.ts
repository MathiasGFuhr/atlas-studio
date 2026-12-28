import { describe, expect, it } from 'vitest'
import { liveClipPath, montageOfFlowProject, previewClipPath, projectHomePath } from './clipPaths'

describe('caminhos do clipe', () => {
  it('abre a montagem que já existe ou o criador com a música escolhida', () => {
    expect(previewClipPath({ id: 'a', channelId: 'c1' }, 'p1')).toBe('/atlas-preview?cantor=channel%3Ac1&preview=p1&producao=a')
    expect(previewClipPath({ id: 'a', channelId: 'c1' }, null)).toBe('/atlas-preview?cantor=channel%3Ac1&musica=a&producao=a')
  })
  it('abre o show do projeto no Live Director', () => {
    expect(liveClipPath({ id: 'a', channelId: 'c1' })).toBe('/live-director?cantor=channel%3Ac1&show=a')
  })

  it('usa o Atlas Preview como tela inicial do projeto para qualquer usuário', () => {
    const project = { id: 'a', channelId: 'c1' }
    expect(projectHomePath(project, true, { a: { previewId: 'p1', liveShow: true, exported: false } })).toBe(previewClipPath(project, 'p1'))
    expect(projectHomePath(project, true, {})).toBe(previewClipPath(project, null))
    expect(projectHomePath(project, false, {})).toBe(previewClipPath(project, null))
    expect(projectHomePath(project, false, { a: { previewId: null, liveShow: true, exported: false } })).toBe(previewClipPath(project, null))
  })

  it('abre no Live Director o projeto que só tem um show na estação autorizada', () => {
    const project = { id: 'a', channelId: 'c1' }
    expect(projectHomePath(project, true, { a: { previewId: null, liveShow: true, exported: false } })).toBe(liveClipPath(project))
  })

  it('reconhece o projeto de geração de uma montagem', () => {
    const states = { 'flow-1': { previewId: 'p1', liveShow: false, exported: false, montageOf: 'a' } }
    expect(montageOfFlowProject(states, 'flow-1')).toEqual({ sourceProjectId: 'a', previewId: 'p1' })
    expect(montageOfFlowProject(states, 'outro')).toBeNull()
  })
})
