import { describe, expect, it } from 'vitest'
import {
  closeProjectTab,
  findProjectByFolder,
  isStudioProjectBarRoute,
  isPendingLipSyncProject,
  openProjectInTabs,
  reconcileActiveProjects,
  recoverLegacyLipsyncTabs,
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
    )
    expect(result.openProjectIds).toEqual(['p1', 'p3'])
    expect(result.activeProjectId).toBe('p1')
    expect(result.automaticProjectIds).toEqual(['p3'])
  })

  it('não abre automaticamente um vídeo do catálogo quando não há produção LipSync', () => {
    const empty = { openProjectIds: [], activeProjectId: '' }
    expect(reconcileActiveProjects(empty, ['editor-a', 'editor-b'])).toEqual(empty)
    expect(reconcileActiveProjects({ ...empty, activeProjectId: 'editor-a' }, ['editor-a'])).toEqual(empty)
  })

  it('fecha a última aba sem voltar a abrir o primeiro vídeo do catálogo', () => {
    const state = closeProjectTab({ openProjectIds: ['lip'], activeProjectId: 'lip' }, 'lip')
    expect(reconcileActiveProjects(state, ['editor-a', 'lip'])).toEqual({ openProjectIds: [], activeProjectId: '' })
  })

  it('mantém fila ativa visível e remove somente a aba automática ao terminar', () => {
    const manual = { openProjectIds: ['manual'], activeProjectId: 'manual' }
    const running = reconcileActiveProjects(manual, ['manual', 'batch', 'editor'], ['batch'])
    expect(running.openProjectIds).toEqual(['manual', 'batch'])
    expect(closeProjectTab(running, 'batch', new Set(['batch']))).toEqual(running)
    expect(reconcileActiveProjects(running, ['manual', 'batch', 'editor'])).toEqual(manual)
    const explicitlyOpened = openProjectInTabs(running, 'batch')
    expect(reconcileActiveProjects(explicitlyOpened, ['manual', 'batch']).openProjectIds).toEqual(['manual', 'batch'])
  })

  it('retira concluídos da barra sem descartar a seleção atual ou ocultar lotes ocupados', () => {
    const current = { openProjectIds: ['done', 'active', 'pending', 'busy'], activeProjectId: 'active' }
    const completed = new Set(['done', 'active', 'busy'])
    const busy = new Set(['busy'])
    const next = reconcileActiveProjects(current, current.openProjectIds, [...busy], 2, completed)
    expect(next.openProjectIds).toEqual(['active', 'pending', 'busy'])
    expect(next.activeProjectId).toBe('active')
    expect(next.openProjectIds.filter(id => isPendingLipSyncProject(id, completed, busy))).toEqual(['pending', 'busy'])
    expect(isPendingLipSyncProject('new', completed, busy)).toBe(true)
    // Se o usuário abrir outro projeto, a seleção concluída não consome vaga.
    const switched = reconcileActiveProjects({ ...next, activeProjectId: 'pending' }, current.openProjectIds, [...busy], 2, completed)
    expect(switched.openProjectIds).toEqual(['pending', 'busy'])
  })

  it('migra só projetos legados com cenas LipSync ativas e não concluídas', () => {
    const legacy = { openProjectIds: ['editor', 'finished', 'archive', 'work', 'mixed'], activeProjectId: 'editor' }
    const refs = [
      { id: 'complete', projectId: 'finished', status: 'active' },
      { id: 'archived', projectId: 'archive', status: 'archived' },
      { id: 'pending', projectId: 'work', status: 'active' },
      { id: 'mixed-done', projectId: 'mixed', status: 'active' },
      { id: 'mixed-pending', projectId: 'mixed', status: 'active' },
    ]
    expect(recoverLegacyLipsyncTabs(legacy, refs, new Set(['complete', 'mixed-done']))).toEqual({
      openProjectIds: ['work', 'mixed'], activeProjectId: 'work',
    })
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

  it('mostra a barra de lotes apenas no LipSync, sem duplicar os cabeçalhos dos outros módulos', () => {
    expect(isStudioProjectBarRoute('/musica/lipsync')).toBe(true)
    expect(isStudioProjectBarRoute('/musica/flow')).toBe(false)
    expect(isStudioProjectBarRoute('/musica/faixas')).toBe(false)
    expect(isStudioProjectBarRoute('/musica/faixas/track-1')).toBe(false)
    expect(isStudioProjectBarRoute('/musica/capas')).toBe(false)
    expect(isStudioProjectBarRoute('/editor')).toBe(false)
    expect(isStudioProjectBarRoute('/editor/ed-1')).toBe(false)
    expect(isStudioProjectBarRoute('/musica/projetos/p1')).toBe(false)
    expect(isStudioProjectBarRoute('/musica/flow/estudio')).toBe(false)
    expect(isStudioProjectBarRoute('/')).toBe(false)
    expect(isStudioProjectBarRoute('/canais')).toBe(false)
    expect(isStudioProjectBarRoute('/configuracoes')).toBe(false)
    expect(isStudioProjectBarRoute('/musica/clipe-ia')).toBe(false)
  })
})
