import { describe, expect, it } from 'vitest'
import type { Channel, ChannelVideo, Project } from './types'
import { normalizeShortsClip, type ShortsClip, type ShortsJob } from './shorts'
import {
  buildShortPublicationDraft,
  buildYoutubeShortRelatedVideoPayload,
  resolveShortsSource,
  shortPublicationPath,
} from './shortsPublication'

const channel = { id: 'singer', name: 'Maggie', folderPath: 'D:\\Music\\Maggie' } as Channel
const other = { id: 'other', name: 'Outro', folderPath: 'D:\\Music\\Other' } as Channel
const project = { id: 'song', name: 'Faithful God', channelId: channel.id, projectFolderPath: 'D:\\Music\\Maggie\\Faithful God' } as Project
const clip: ShortsClip = { id: 'clip', index: 1, title: 'You never let me go', description: 'A promise of hope in the darkest moment.', hashtags: ['Gospel', '#Shorts'], start: 10, end: 35, score: 92, reason: '', hook: '', accepted: true, focusStrategy: 'center', exportedPath: 'short.mp4' } as ShortsClip
const job = { id: 'job', projectId: 'song', sourcePath: 'D:\\Music\\Maggie\\Faithful God\\video.mp4', name: 'Faithful God', transcript: [{ start: 11, end: 20, text: 'You never let me go' }] } as ShortsJob

describe('publicações de Shorts', () => {
  it('preserva a identidade explícita do editor e a origem editorial na leitura JSON', () => {
    const editorClip = normalizeShortsClip({ ...clip, publicationChannelId: other.id, publicationSongTitle: 'Another song', copySource: 'ai' })!
    expect(editorClip).toMatchObject({ publicationChannelId: other.id, publicationSongTitle: 'Another song', copySource: 'ai' })
    expect(resolveShortsSource({ ...job, clips: [editorClip] }, [project], [channel, other]).channel).toEqual(other)
    expect(buildShortPublicationDraft({ job, clip: editorClip, channel: other, songTitle: 'Another song', existing: null }).copySource).toBe('ai')
  })

  it('prioriza projeto vinculado e encontra o cantor pela pasta no Windows sem confundir prefixos', () => {
    expect(resolveShortsSource({ ...job, sourcePath: 'unrelated.mp4' }, [project], [channel, other])).toEqual({ project, channel })
    expect(resolveShortsSource({ projectId: null, sourcePath: 'd:/music/maggie/faithful god/export.mp4' }, [project], [channel, other])).toEqual({ project, channel })
    expect(resolveShortsSource({ projectId: null, sourcePath: 'D:/Music/Maggie2/export.mp4' }, [project], [channel, other])).toEqual({ project: null, channel: null })
    expect(resolveShortsSource({ projectId: null, sourcePath: 'D:/Music/Maggie/corte.mp4' }, [], [channel, other])).toEqual({ project: null, channel })
  })
  it('não adivinha o cantor se duas pastas têm a mesma prioridade', () => {
    expect(resolveShortsSource({ projectId: null, sourcePath: 'D:/Music/Maggie/corte.mp4' }, [], [channel, { ...other, folderPath: channel.folderPath }]).channel).toBeNull()
  })
  it('preserva título já gerado, inclui música, cantor e hashtag Shorts uma única vez', () => {
    const draft = buildShortPublicationDraft({ job, clip, channel, songTitle: project.name, existing: null })
    expect(draft.title).toBe(clip.title)
    expect(draft.description).toContain(clip.description)
    expect(draft.description).toContain('Faithful God — Maggie')
    expect(draft.description.match(/#Shorts/gi)).toHaveLength(1)
    expect(draft.channelId).toBe(channel.id)
  })
  it('mantém textos e canal de um agendamento anterior', () => {
    const existing = { id: 'v1', channelId: 'other', channelName: 'Outro', title: 'Título editado', description: 'Descrição editada', scheduledDate: '2026-12-20' } as ChannelVideo
    const draft = buildShortPublicationDraft({ job, clip, channel, songTitle: project.name, existing })
    expect(draft).toMatchObject({ title: 'Título editado', description: 'Descrição editada', channelId: 'other', artistName: 'Outro', existing })
  })
  it('abre o calendário correto e codifica IDs', () => {
    expect(shortPublicationPath('j#1', 'c 2', 'cantor')).toBe('/canais/cantor?shortJob=j%231&shortClip=c+2')
    expect(shortPublicationPath('j', 'c')).toBe('/canais/agenda?shortJob=j&shortClip=c')
  })
  it('descarta título genérico não manual (“Artist shares a piece of Song”) e monta payload de vídeo relacionado', () => {
    const poisoned = {
      ...clip,
      title: 'Maggie shares a piece of Faithful God',
      copySource: 'ai' as const,
      metadata: {
        titleOptions: [
          { strategy: 'emotional_hook' as const, title: 'You Never Let My Hands Go', angle: 'emoção', reason: 'verso', recommended: true },
        ],
        recommendedTitle: 'You Never Let My Hands Go',
        recommendedStrategy: 'emotional_hook' as const,
        recommendedReason: 'Fiel ao verso.',
        relatedVideo: {
          projectId: project.id,
          channelVideoId: 'vid-1',
          title: 'Faithful God — Full Official Video',
          songTitle: 'Faithful God',
          status: 'publicado' as const,
          scheduledDate: '2026-12-20',
          youtubeUrl: 'https://www.youtube.com/watch?v=abc12345678',
          youtubeVideoId: 'abc12345678',
          youtubeRelatedReady: true,
        },
        generatedAt: '2026-12-29T00:00:00.000Z',
      },
    }
    const draft = buildShortPublicationDraft({ job, clip: poisoned, channel, songTitle: project.name, existing: null })
    expect(draft.title).toBe('You Never Let My Hands Go')
    expect(buildYoutubeShortRelatedVideoPayload(draft)).toEqual({
      shortTitle: 'You Never Let My Hands Go',
      shortDescription: draft.description,
      relatedVideoId: 'abc12345678',
      relatedVideoUrl: 'https://www.youtube.com/watch?v=abc12345678',
      relatedVideoTitle: 'Faithful God — Full Official Video',
      ready: true,
    })
  })
})
