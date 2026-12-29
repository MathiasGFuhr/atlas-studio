import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChannelVideo, ChannelVideoWriteInput } from '../../../shared/types'
import type { ShortsClip, ShortsJob } from '../../../shared/shorts'

const mocks = vi.hoisted(() => ({
  getJob: vi.fn(), updateJob: vi.fn(), listProjects: vi.fn(), listChannels: vi.fn(), listTracks: vi.fn(),
  getChannel: vi.fn(), getVideoByShort: vi.fn(), createVideo: vi.fn(), updateVideo: vi.fn(), exists: vi.fn(),
}))
vi.mock('node:fs', () => ({ default: { existsSync: mocks.exists } }))
vi.mock('../../repositories/shortsRepository', () => ({ shortsRepository: { get: mocks.getJob, update: mocks.updateJob } }))
vi.mock('../../repositories/projectRepository', () => ({ projectRepository: { list: mocks.listProjects } }))
vi.mock('../../repositories/channelRepository', () => ({ channelRepository: { list: mocks.listChannels, get: mocks.getChannel, getVideoByShort: mocks.getVideoByShort, createVideo: mocks.createVideo, updateVideo: mocks.updateVideo } }))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { list: mocks.listTracks } }))

import { getShortsPublicationDraft, scheduleShortsPublication } from './shortPublicationService'

const artist = { id: 'a', name: 'Maggie', channelType: 'music' }
const clip = { id: 'c1', index: 1, exportedPath: '/shorts/1.mp4', title: 'You never let me go', description: 'A song of hope.', hashtags: [], hook: '', reason: '', start: 0, end: 20 } as unknown as ShortsClip
const job = { id: 'j', projectId: 'p', name: 'Faithful God', sourcePath: '/music/song/video.mp4', transcript: [], clips: [clip, { ...clip, id: 'c2', exportedPath: '/shorts/2.mp4' }] } as unknown as ShortsJob
const input = { jobId: 'j', clipId: 'c1', channelId: 'a', scheduledDate: '2026-12-21', title: clip.title, description: clip.description }
let records: ChannelVideo[]

beforeEach(() => {
  vi.resetAllMocks()
  records = []
  mocks.getJob.mockReturnValue(job)
  mocks.exists.mockReturnValue(true)
  mocks.listProjects.mockReturnValue([{ id: 'p', channelId: 'a', name: 'Projeto' }])
  mocks.listChannels.mockReturnValue([artist])
  mocks.listTracks.mockReturnValue([{ name: 'Faithful God' }])
  mocks.getChannel.mockImplementation((id) => ({ ...artist, id }))
  mocks.getVideoByShort.mockImplementation((jobId, clipId) => records.find((item) => item.shortsJobId === jobId && item.shortsClipId === clipId) ?? null)
  mocks.createVideo.mockImplementation((args: ChannelVideoWriteInput) => {
    const video = { ...args, id: String(records.length + 1), channelName: artist.name } as ChannelVideo
    records.push(video)
    return video
  })
  mocks.updateVideo.mockImplementation((id, patch) => {
    const index = records.findIndex((item) => item.id === id)
    records[index] = { ...records[index], ...patch }
    return records[index]
  })
})

describe('agendamento de Shorts exportados', () => {
  it('carrega a verdadeira música e o cantor vinculados', () => {
    expect(getShortsPublicationDraft('j', 'c1')).toMatchObject({ artistName: 'Maggie', songTitle: 'Faithful God', channelId: 'a', title: clip.title })
  })
  it('agenda dois cortes sem criar outro projeto musical e reagenda sem duplicação', () => {
    const first = scheduleShortsPublication(input)
    const second = scheduleShortsPublication({ ...input, clipId: 'c2' })
    expect(first.id).not.toBe(second.id)
    expect(first).toMatchObject({ publicationKind: 'short', projectId: null, shortsJobId: 'j', shortsClipId: 'c1', shortsExportPath: '/shorts/1.mp4', status: 'agendando' })
    const updated = scheduleShortsPublication({ ...input, scheduledDate: '2026-12-23' })
    expect(updated.id).toBe(first.id)
    expect(first.projectFolderPath).toBe(path.dirname('/shorts/1.mp4'))
    expect(updated.projectFolderPath).toBe(path.dirname('/shorts/1.mp4'))
    expect(updated.scheduledDate).toBe('2026-12-23')
    expect(records).toHaveLength(2)
  })
  it('não permite trocar o cantor identificado nem agendar arquivos ausentes, datas inválidas ou Shorts já publicados', () => {
    expect(() => scheduleShortsPublication({ ...input, channelId: 'b' })).toThrow(/outro cantor/)
    expect(() => scheduleShortsPublication({ ...input, scheduledDate: '2026-02-30' })).toThrow(/data válida/)
    mocks.exists.mockReturnValueOnce(false)
    expect(() => scheduleShortsPublication(input)).toThrow(/Gere o Short/)
    scheduleShortsPublication(input)
    records[0].status = 'publicado'
    expect(() => scheduleShortsPublication(input)).toThrow(/publicado/)
  })
  it('associa URL válida do videoclipe completo como vídeo relacionado e rejeita URL inválida', () => {
    expect(() =>
      scheduleShortsPublication({ ...input, relatedVideoYoutubeUrl: 'https://example.com/not-youtube' }),
    ).toThrow(/link válido do YouTube/)
    scheduleShortsPublication({ ...input, relatedVideoYoutubeUrl: 'https://youtu.be/abc12345678' })
    expect(mocks.updateJob).toHaveBeenCalledWith(
      'j',
      expect.objectContaining({
        clips: expect.arrayContaining([
          expect.objectContaining({
            id: 'c1',
            metadata: expect.objectContaining({
              relatedVideo: expect.objectContaining({
                youtubeVideoId: 'abc12345678',
                youtubeUrl: 'https://www.youtube.com/watch?v=abc12345678',
                youtubeRelatedReady: true,
              }),
            }),
          }),
        ]),
      }),
    )
  })
})
