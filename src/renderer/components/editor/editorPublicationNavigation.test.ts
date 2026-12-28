import { describe, expect, it, vi } from 'vitest'
import type { EditorProject } from '@shared/editor/types'
import type { Project } from '@shared/types'
import {
  resolveEditorPublicationTarget,
  type EditorPublicationNavApi,
} from './editorPublicationNavigation'

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-1',
    name: 'Minha Música',
    channelId: 'chan-1',
    channelName: 'Stonehound',
    projectType: 'music',
    workspace: 'music',
    status: 'draft',
    createdAt: '2026-12-28T10:00:00.000Z',
    updatedAt: '2026-12-28T10:00:00.000Z',
    ...overrides,
  } as Project
}

function makeEditor(overrides: Partial<EditorProject> = {}): EditorProject {
  return {
    id: 'ed-1',
    name: 'Montagem 1',
    musicProjectId: 'proj-1',
    channelId: 'chan-1',
    channelName: 'Stonehound',
    ...overrides,
  } as EditorProject
}

describe('resolveEditorPublicationTarget', () => {
  it('abre direto a aba Publicação quando o projeto musical já está vinculado', async () => {
    const api: EditorPublicationNavApi = {
      projects: { get: vi.fn(async () => makeProject({ id: 'proj-1' })) },
      editor: { ensurePublicationProject: vi.fn() },
    }

    const res = await resolveEditorPublicationTarget({
      api,
      editorProjectId: 'ed-1',
      musicProjectId: 'proj-1',
      channelId: 'chan-1',
    })

    expect(res).toEqual({
      kind: 'navigate',
      path: '/musica/projetos/proj-1?aba=publication',
      musicProjectId: 'proj-1',
    })
    expect(api.editor.ensurePublicationProject).not.toHaveBeenCalled()
  })

  it('usa o projeto da rota (?producao=) quando a montagem veio do Atlas Preview sem musicProjectId', async () => {
    const api: EditorPublicationNavApi = {
      projects: { get: vi.fn(async (id) => (id === 'proj-preview' ? makeProject({ id }) : null)) },
      editor: { ensurePublicationProject: vi.fn() },
    }

    const res = await resolveEditorPublicationTarget({
      api,
      editorProjectId: 'ed-preview',
      musicProjectId: null,
      routeProductionId: 'proj-preview',
      channelId: 'chan-1',
    })

    expect(res).toEqual({
      kind: 'navigate',
      path: '/musica/projetos/proj-preview?aba=publication',
      musicProjectId: 'proj-preview',
    })
    expect(api.editor.ensurePublicationProject).not.toHaveBeenCalled()
  })

  it('vincula automaticamente pelo cantor existente quando não há projeto musical ainda', async () => {
    const linkedProject = makeProject({ id: 'proj-linked' })
    const linkedEditor = makeEditor({ id: 'ed-2', musicProjectId: 'proj-linked' })
    const api: EditorPublicationNavApi = {
      projects: { get: vi.fn(async () => null) },
      editor: {
        ensurePublicationProject: vi.fn(async () => ({
          musicProject: linkedProject,
          editorProject: linkedEditor,
          createdMusicProject: true,
        })),
      },
    }

    const res = await resolveEditorPublicationTarget({
      api,
      editorProjectId: 'ed-2',
      musicProjectId: null,
      routeProductionId: null,
      channelId: 'chan-1',
    })

    expect(res).toEqual({
      kind: 'navigate',
      path: '/musica/projetos/proj-linked?aba=publication',
      musicProjectId: 'proj-linked',
      linked: { musicProject: linkedProject, editorProject: linkedEditor },
    })
    expect(api.editor.ensurePublicationProject).toHaveBeenCalledWith('ed-2', 'chan-1')
  })

  it('pede escolha de cantor quando a montagem é avulsa e não tem projeto nem cantor', async () => {
    const api: EditorPublicationNavApi = {
      projects: { get: vi.fn(async () => null) },
      editor: { ensurePublicationProject: vi.fn() },
    }

    const res = await resolveEditorPublicationTarget({
      api,
      editorProjectId: 'ed-3',
      musicProjectId: null,
      routeProductionId: null,
      channelId: null,
    })

    expect(res).toEqual({ kind: 'needs_singer' })
    expect(api.editor.ensurePublicationProject).not.toHaveBeenCalled()
  })

  it('ignora projetos workspace=flow e vincula ao projeto musical pelo cantor', async () => {
    const linkedProject = makeProject({ id: 'proj-music' })
    const linkedEditor = makeEditor({ id: 'ed-4', musicProjectId: 'proj-music' })
    const api: EditorPublicationNavApi = {
      projects: { get: vi.fn(async () => makeProject({ id: 'proj-flow', workspace: 'flow' })) },
      editor: {
        ensurePublicationProject: vi.fn(async () => ({
          musicProject: linkedProject,
          editorProject: linkedEditor,
          createdMusicProject: false,
        })),
      },
    }

    const res = await resolveEditorPublicationTarget({
      api,
      editorProjectId: 'ed-4',
      musicProjectId: 'proj-flow',
      channelId: 'chan-1',
    })

    expect(res.kind).toBe('navigate')
    if (res.kind === 'navigate') {
      expect(res.path).toBe('/musica/projetos/proj-music?aba=publication')
    }
  })
})
