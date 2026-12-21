import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ShortsClip, ShortsJob } from '../../../shared/shorts'

const mocks = vi.hoisted(() => ({
  listProjects: vi.fn(),
  listChannels: vi.fn(),
  getChannel: vi.fn(),
  listRecentTitles: vi.fn(),
  listTracks: vi.fn(),
}))

vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: { list: mocks.listProjects },
}))
vi.mock('../../repositories/channelRepository', () => ({
  channelRepository: {
    list: mocks.listChannels,
    get: mocks.getChannel,
    listRecentTitles: mocks.listRecentTitles,
  },
}))
vi.mock('../../repositories/musicRepository', () => ({
  musicRepository: { list: mocks.listTracks },
}))

import { resolveShortsEditorialContext, resolveShortsLanguageFields } from './editorialContext'

describe('editorialContext — resolução de idioma dos Shorts', () => {
  const channel = {
    id: 'ch-daniel',
    name: 'Daniel de Jesus',
    description: '',
    channelType: 'music',
    folderPath: 'D:\\Musicas\\Daniel de Jesus',
  }

  beforeEach(() => {
    vi.resetAllMocks()
    mocks.listChannels.mockReturnValue([channel])
    mocks.getChannel.mockImplementation((id: string) => (id === channel.id ? channel : null))
    mocks.listRecentTitles.mockReturnValue([
      'Não Me Deixes Chamar Meu Nome | Daniel de Jesus',
      'Para Quem Está Cansado da Luta, Mas Sabe Que Ele Continua Sendo Deus',
    ])
    mocks.listTracks.mockReturnValue([])
  })

  it('não fica preso em francês ao regerar um Short português cuja geração anterior da IA saiu em francês', () => {
    mocks.listProjects.mockReturnValue([
      {
        id: 'proj-cabeca',
        name: 'Cabeça Erguida',
        description: '',
        songLyrics: '',
        projectType: 'music',
        channelId: channel.id,
        projectFolderPath: 'D:\\Musicas\\Daniel de Jesus\\Cabeça Erguida',
      },
    ])

    const poisonedClip: ShortsClip = {
      id: 'clip-1',
      index: 1,
      start: 0,
      end: 25,
      score: 0,
      reason: '',
      hook: 'Le courage de garder la tête haute',
      title: 'Le courage de garder la tête haute dans Cabeça Erguida',
      description:
        '« Cabeça Erguida » de Daniel de Jesus met en lumière le courage et la force de garder la tête haute. Un extrait centré sur le message de persévérance porté par le titre.',
      hashtags: ['Shorts', 'Musique', 'Courage'],
      accepted: true,
      exportedPath: 'D:\\Musicas\\Daniel de Jesus\\Cabeça Erguida\\Shorts\\short-1.mp4',
      copySource: 'ai',
      publicationChannelId: channel.id,
      publicationSongTitle: 'Cabeça Erguida',
      focusStrategy: 'center',
    }

    const job = {
      id: 'job-1',
      projectId: 'proj-cabeca',
      name: 'Cabeça Erguida · short-1',
      sourcePath: poisonedClip.exportedPath!,
      sourceName: 'Cabeça Erguida - short-1.mp4',
      profile: 'music',
      clips: [poisonedClip],
      transcript: [],
      languageOverride: null,
      transcriptLanguage: null,
      contentLanguage: 'fr',
      detectedLanguage: 'fr',
    } as unknown as ShortsJob

    const editorial = resolveShortsEditorialContext(job, channel.id, { excludeClipId: poisonedClip.id })
    expect(editorial.contentLanguage).toBe('pt-BR')
    expect(editorial.languageName).toBe('Brazilian Portuguese')

    const fields = resolveShortsLanguageFields(job, { selectedChannelId: channel.id, excludeClipId: poisonedClip.id })
    expect(fields.contentLanguage).toBe('pt-BR')
    expect(fields.detectedLanguage).toBe('pt-BR')
  })

  it('usa project.songLyrics para detectar idioma e envia a letra no contexto editorial', () => {
    mocks.listProjects.mockReturnValue([
      {
        id: 'proj-renascer',
        name: 'Renascer',
        description: '',
        songLyrics: 'Quando a noite passa eu sigo com fé e esperança no coração.',
        projectType: 'music',
        channelId: channel.id,
        projectFolderPath: 'D:\\Musicas\\Daniel de Jesus\\Renascer',
      },
    ])

    const job = {
      id: 'job-2',
      projectId: 'proj-renascer',
      name: 'Renascer',
      sourcePath: 'D:\\Musicas\\Daniel de Jesus\\Renascer\\Shorts\\short.mp4',
      sourceName: 'short.mp4',
      profile: 'music',
      clips: [
        {
          id: 'clip-2',
          index: 1,
          start: 0,
          end: 20,
          title: '',
          description: '',
          hook: '',
          reason: '',
          hashtags: [],
          score: 0,
          accepted: true,
          exportedPath: 'D:\\Musicas\\Daniel de Jesus\\Renascer\\Shorts\\short.mp4',
          publicationChannelId: channel.id,
          publicationSongTitle: 'Renascer',
          focusStrategy: 'center',
        },
      ],
      transcript: [],
      languageOverride: null,
      transcriptLanguage: null,
    } as unknown as ShortsJob

    const editorial = resolveShortsEditorialContext(job, channel.id)
    expect(editorial.contentLanguage).toBe('pt-BR')
    expect(editorial.songLyrics).toContain('fé e esperança no coração')
  })
})
