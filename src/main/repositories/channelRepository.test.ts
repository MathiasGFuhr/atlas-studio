import { beforeAll, describe, expect, it } from 'vitest'
import { initDatabase } from '../db/database'
import { channelRepository } from './channelRepository'
import { projectRepository } from './projectRepository'

beforeAll(async () => {
  await initDatabase(process.env.ATLAS_WORKSPACE_ROOT!)
})

describe('channelRepository.listRecentDescriptions', () => {
  it('retorna descrições recentes de vídeos longos em ordem decrescente, ignorando shorts, vazias e o projeto excluído', () => {
    const channel = channelRepository.create({
      name: 'Stonehound',
      description: 'Rock and roll band',
      avatarPath: '',
      nicheId: null,
      youtubeUrl: '',
      language: 'en',
      color: '#ff5a36',
      channelType: 'music',
      active: true,
      folderPath: null,
    })
    const currentProject = projectRepository.create({ name: 'Current Song', channelId: channel.id, projectType: 'music' })
    const olderProject = projectRepository.create({ name: 'Older Song', channelId: channel.id, projectType: 'music' })
    const newestProject = projectRepository.create({ name: 'Newest Song', channelId: channel.id, projectType: 'music' })

    const olderVideo = channelRepository.createVideo({
      channelId: channel.id,
      projectId: olderProject.id,
      title: 'Older Song',
      description: 'Older description body',
      thumbnailPath: '',
      scheduledDate: '2026-12-10',
      status: 'publicado',
      publicationKind: 'video',
    })
    channelRepository.createVideo({
      channelId: channel.id,
      projectId: currentProject.id,
      title: 'Current Song',
      description: 'Current song description should be excluded',
      thumbnailPath: '',
      scheduledDate: '2026-12-20',
      status: 'agendando',
      publicationKind: 'video',
    })
    channelRepository.createVideo({
      channelId: channel.id,
      projectId: newestProject.id,
      title: 'Newest Song',
      description: 'Newest description body',
      thumbnailPath: '',
      scheduledDate: '2026-12-25',
      status: 'agendando',
      publicationKind: 'video',
    })
    channelRepository.createVideo({
      channelId: channel.id,
      title: 'Short clip',
      description: 'Short description should be ignored',
      thumbnailPath: '',
      scheduledDate: '2026-12-26',
      status: 'agendando',
      publicationKind: 'short',
    })
    channelRepository.createVideo({
      channelId: channel.id,
      title: 'Empty desc video',
      description: '   ',
      thumbnailPath: '',
      scheduledDate: '2026-12-27',
      status: 'colocando',
      publicationKind: 'video',
    })

    expect(channelRepository.listRecentDescriptions(channel.id, { excludeProjectId: currentProject.id })).toEqual([
      'Newest description body',
      'Older description body',
    ])
    expect(
      channelRepository.listRecentDescriptions(channel.id, {
        excludeProjectId: currentProject.id,
        excludeVideoId: olderVideo.id,
      }),
    ).toEqual(['Newest description body'])
  })
})
