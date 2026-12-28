import { describe, expect, it } from 'vitest'
import { montageOfFlowProject, previewClipPath, projectHomePath } from './clipPaths'

describe('caminhos do clipe', () => {
  it('abre a montagem que já existe ou o criador com a música escolhida', () => {
    expect(previewClipPath({ id: 'a', channelId: 'c1' }, 'p1')).toBe('/atlas-preview?cantor=channel%3Ac1&preview=p1&producao=a')
    expect(previewClipPath({ id: 'a', channelId: 'c1' }, null)).toBe('/atlas-preview?cantor=channel%3Ac1&musica=a&producao=a')
  })

  it('usa o clipe como tela inicial do projeto, e os cortes para quem não tem acesso ao clipe', () => {
    const project = { id: 'a', channelId: 'c1' }
    expect(projectHomePath(project, true, { a: { previewId: 'p1', exported: false } })).toBe(previewClipPath(project, 'p1'))
    expect(projectHomePath(project, true, {})).toBe(previewClipPath(project, null))
    expect(projectHomePath(project, false, {})).toBe('/musica/projetos/a?aba=cuts')
  })

  it('reconhece o projeto de geração de uma montagem', () => {
    const states = { 'flow-1': { previewId: 'p1', exported: false, montageOf: 'a' } }
    expect(montageOfFlowProject(states, 'flow-1')).toEqual({ sourceProjectId: 'a', previewId: 'p1' })
    expect(montageOfFlowProject(states, 'outro')).toBeNull()
  })
})
