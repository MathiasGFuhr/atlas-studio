import { describe, expect, it } from 'vitest'
import {
  closeProjectTab,
  findProjectByFolder,
  isStudioProjectBarRoute,
  openProjectInTabs,
  reconcileActiveProjects,
} from './activeProjects'

describe('activeProjects — barra de projetos em andamento', () => {
  it('abre projetos em abas únicas, alterna o ativo e respeita o limite preservando projetos ocupados', () => {
    let state = { openProjectIds: ['p1', 'p2'], activeProjectId: 'p1' }
    state = openProjectInTabs(state, 'p2')
    expect(state).toEqual({ openProjectIds: ['p1', 'p2'], activeProjectId: 'p2' })

    // Limite de 3 abas, com p1 ocupado (ex.: gerando no Comfy): ao abrir p4, fecha p2 (inativo livre).
    state = openProjectInTabs(state, 'p3', new Set(['p1']), 3)
    state = openProjectInTabs(state, 'p4', new Set(['p1']), 3)
    expect(state).toEqual({ openProjectIds: ['p1', 'p3', 'p4'], activeProjectId: 'p4' })
  })

  it('fecha aba sem perder foco válido e bloqueia fechamento de projeto protegido', () => {
    const base = { openProjectIds: ['p1', 'p2', 'p3'], activeProjectId: 'p2' }
    expect(closeProjectTab(base, 'p2', new Set(['p2']))).toEqual(base)
    expect(closeProjectTab(base, 'p2')).toEqual({
      openProjectIds: ['p1', 'p3'],
      activeProjectId: 'p3',
    })
    expect(closeProjectTab({ openProjectIds: ['p1', 'p2'], activeProjectId: 'p2' }, 'p2')).toEqual({
      openProjectIds: ['p1'],
      activeProjectId: 'p1',
    })
  })

  it('reconcilia projetos removidos e inclui automaticamente projetos em geração no ComfyUI', () => {
    const result = reconcileActiveProjects(
      { openProjectIds: ['p-deleted', 'p1'], activeProjectId: 'p-deleted' },
      ['p1', 'p2', 'p3'],
      ['p3'],
      'p2',
    )
    expect(result.openProjectIds).toEqual(['p2', 'p1', 'p3'])
    expect(result.activeProjectId).toBe('p2')
  })

  it('identifica pasta já pertencente a outro projeto ignorando caixa e barras', () => {
    const projects = [
      { id: 'p1', name: 'Emmanuel', projectFolderPath: 'D:\\Canais\\Emmanuel\\' },
      { id: 'p2', name: 'Born Is The King', projectFolderPath: 'D:\\Canais\\Born Is The King' },
    ]
    expect(findProjectByFolder(projects, 'd:/canais/emmanuel')?.id).toBe('p1')
    expect(findProjectByFolder(projects, 'd:/canais/emmanuel', 'p1')).toBeNull()
    expect(findProjectByFolder(projects, 'D:\\Canais\\Outro')).toBeNull()
  })

  it('mostra a barra de projetos apenas nas telas do Estúdio (Editor, Cortes, LipSync, Flow, Prompts, Capas)', () => {
    expect(isStudioProjectBarRoute('/musica/lipsync')).toBe(true)
    expect(isStudioProjectBarRoute('/musica/flow')).toBe(true)
    expect(isStudioProjectBarRoute('/musica/faixas')).toBe(true)
    expect(isStudioProjectBarRoute('/musica/faixas/track-1')).toBe(true)
    expect(isStudioProjectBarRoute('/musica/capas')).toBe(true)
    expect(isStudioProjectBarRoute('/editor')).toBe(true)
    expect(isStudioProjectBarRoute('/editor/ed-1')).toBe(true)
    expect(isStudioProjectBarRoute('/')).toBe(false)
    expect(isStudioProjectBarRoute('/canais')).toBe(false)
    expect(isStudioProjectBarRoute('/configuracoes')).toBe(false)
    expect(isStudioProjectBarRoute('/musica/clipe-ia')).toBe(false)
  })
})
