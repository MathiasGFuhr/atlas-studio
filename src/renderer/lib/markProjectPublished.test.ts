import { describe, expect, it, vi } from 'vitest'
import type { ChannelVideo, Project } from '@shared/types'
import { markProjectPublished, type MarkProjectPublishedApi } from './markProjectPublished'

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    id: 'proj-1',
    name: 'Poeira e Graça',
    description: 'Descrição do projeto',
    songLyrics: '',
    projectType: 'music',
    channelId: 'chan-1',
    channelName: 'Artur Dorneles',
    projectFolderPath: 'D:\\Canais Youtube\\Artur Dorneles\\Prontos\\Poeira e Graça',
    createdAt: '2026-12-20T10:00:00Z',
    updatedAt: '2026-12-23T10:00:00Z',
    ...overrides,
  }
}

function makeVideo(overrides: Partial<ChannelVideo> = {}): ChannelVideo {
  return {
    id: 'vid-1',
    channelId: 'chan-1',
    title: 'Poeira e Graça',
    description: '',
    thumbnailPath: '',
    thumbnailDataUrl: null,
    scheduledDate: '2026-12-30',
    status: 'publicado',
    scriptId: null,
    projectId: 'proj-1',
    projectFolderPath: 'D:\\Canais Youtube\\Artur Dorneles\\Prontos\\Poeira e Graça',
    publicationKind: 'video',
    createdAt: '2026-12-30T10:00:00Z',
    updatedAt: '2026-12-30T10:00:00Z',
    ...overrides,
  }
}

function createFixture(project: Project | null, opts?: { draftTitle?: string; draftDescription?: string; productionFails?: boolean }) {
  const created = makeVideo({ title: opts?.draftTitle?.trim() || project?.name || 'Sem título' })
  const updated = makeVideo({ id: project?.scheduledVideoId || 'vid-existing', status: 'publicado' })
  const api: MarkProjectPublishedApi = {
    projects: {
      get: vi.fn(async () => project),
      productionGet: vi.fn(async () => {
        if (opts?.productionFails) throw new Error('snapshot indisponível')
        return {
          data: {
            publication: {
              title: opts?.draftTitle ?? '',
              description: opts?.draftDescription ?? '',
              tags: '',
              notes: '',
            },
          },
        }
      }),
    },
    videos: {
      create: vi.fn(async () => created),
      update: vi.fn(async () => updated),
    },
  }
  const onChanged = vi.fn()
  return { api, onChanged, created, updated }
}

describe('markProjectPublished', () => {
  it('cria publicação no calendário com status publicado hoje usando título e descrição da aba Publicação', async () => {
    const { api, onChanged } = createFixture(makeProject(), {
      draftTitle: '  Poeira e Graça (Clipe Oficial)  ',
      draftDescription: 'Descrição pronta para o YouTube',
    })
    const now = new Date(2026, 11, 30, 14, 0, 0)

    await markProjectPublished(api, 'proj-1', onChanged, now)

    expect(api.videos.create).toHaveBeenCalledWith({
      channelId: 'chan-1',
      projectId: 'proj-1',
      projectFolderPath: 'D:\\Canais Youtube\\Artur Dorneles\\Prontos\\Poeira e Graça',
      publicationKind: 'video',
      title: 'Poeira e Graça (Clipe Oficial)',
      description: 'Descrição pronta para o YouTube',
      scheduledDate: '2026-12-30',
      status: 'publicado',
    })
    expect(api.videos.update).not.toHaveBeenCalled()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('usa nome e descrição do projeto quando o rascunho está vazio ou indisponível', async () => {
    const { api, onChanged } = createFixture(makeProject({ name: 'O Velho Ficou Prá Trás', description: 'Nota local' }), {
      productionFails: true,
    })
    const now = new Date(2026, 11, 30, 9, 0, 0)

    await markProjectPublished(api, 'proj-1', onChanged, now)

    expect(api.videos.create).toHaveBeenCalledWith(expect.objectContaining({
      title: 'O Velho Ficou Prá Trás',
      description: 'Nota local',
      scheduledDate: '2026-12-30',
      status: 'publicado',
    }))
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('atualiza apenas o status para publicado quando o projeto já tem entrada no calendário', async () => {
    const project = makeProject({
      scheduledVideoId: 'vid-scheduled',
      scheduledVideoStatus: 'agendando',
      scheduledDate: '2027-01-05',
      scheduledVideoTitle: 'Título já agendado',
    })
    const { api, onChanged } = createFixture(project)

    await markProjectPublished(api, 'proj-1', onChanged)

    expect(api.videos.update).toHaveBeenCalledWith('vid-scheduled', { status: 'publicado' })
    expect(api.videos.create).not.toHaveBeenCalled()
    expect(api.projects.productionGet).not.toHaveBeenCalled()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('é idempotente quando o projeto já está publicado e não cria nem altera registro', async () => {
    const project = makeProject({
      scheduledVideoId: 'vid-pub',
      scheduledVideoStatus: 'publicado',
    })
    const { api, onChanged } = createFixture(project)

    await markProjectPublished(api, 'proj-1', onChanged)

    expect(api.videos.create).not.toHaveBeenCalled()
    expect(api.videos.update).not.toHaveBeenCalled()
    expect(onChanged).toHaveBeenCalledTimes(1)
  })

  it('falha com mensagem clara quando o projeto não existe ou não tem cantor vinculado', async () => {
    const missing = createFixture(null)
    await expect(markProjectPublished(missing.api, 'proj-404', missing.onChanged)).rejects.toThrow(/Projeto não encontrado/)

    const noChannel = createFixture(makeProject({ channelId: null, scheduledVideoId: null }))
    await expect(markProjectPublished(noChannel.api, 'proj-1', noChannel.onChanged)).rejects.toThrow(/cantor/)
    expect(noChannel.api.videos.create).not.toHaveBeenCalled()
  })
})
