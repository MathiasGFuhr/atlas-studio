import { describe, expect, it, vi } from 'vitest'
import type { EditorProject, EditorTimeline } from '../../../shared/editor/types'
import type { ShortsClip } from '../../../shared/shorts'

const mocks = vi.hoisted(() => ({
  getTrack: vi.fn(), getProject: vi.fn(), listAssets: vi.fn(),
  create: vi.fn(), probe: vi.fn(), draft: vi.fn(),
}))
vi.mock('../../repositories/musicRepository', () => ({ musicRepository: { get: mocks.getTrack } }))
vi.mock('../../repositories/projectRepository', () => ({ projectRepository: { get: mocks.getProject } }))
vi.mock('../../repositories/editorRepository', () => ({ editorRepository: { listAssets: mocks.listAssets } }))
vi.mock('../../repositories/shortsRepository', () => ({ shortsRepository: { create: mocks.create } }))
vi.mock('../media/ffmpegVideo', () => ({ probeVideo: mocks.probe }))
vi.mock('./shortPublicationService', () => ({ getShortsPublicationDraft: mocks.draft }))
vi.mock('../../../shared/editor/timelineOps', () => ({ timelineDuration: () => 20, isTextClip: () => false }))

import { registerEditorShortPublication } from './editorShortPublication'

describe('registro do MP4 exportado pelo editor', () => {
  it('mantém cantor explícito, música real e arquivo pronto mesmo sem pasta/projeto musical', async () => {
    const outputPath = '/media/Shorts/short 01.mp4'
    mocks.getTrack.mockReturnValue({ name: 'Faithful God', projectId: null, channelId: 'other', originalPath: '', previewPath: '', captions: [] })
    mocks.listAssets.mockReturnValue([])
    mocks.probe.mockResolvedValue({ duration: 19.8 })
    mocks.create.mockImplementation((args: { clips: ShortsClip[] }) => ({ ...args, id: 'job' }))
    mocks.draft.mockReturnValue({ channelId: 'maggie' })
    const project = { id: 'editor', name: 'Clipping session', channelId: 'maggie', musicProjectId: null, musicTrackId: 'song' } as EditorProject
    const timeline = { clips: [], tracks: [] } as unknown as EditorTimeline
    const result = await registerEditorShortPublication(project, timeline, outputPath, {
      idea: 'Refrão íntimo na varanda',
      hook: 'Porch light faith',
      look: 'warm',
      shots: {},
      outro: {
        layout: 'poster',
        accent: '#e8b765',
        font: 'serif',
        eyebrow: 'Faithful God',
        headline: 'You never let my hands go',
        subline: 'Watch the full music video on the channel',
        button: 'Watch full',
        clipId: null,
      },
    })
    expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      sourcePath: outputPath, projectId: null, status: 'ready',
      clips: [expect.objectContaining({
        start: 0, end: 19.8, exportedPath: outputPath, accepted: true,
        publicationChannelId: 'maggie', publicationSongTitle: 'Faithful God',
        directionIdea: 'Refrão íntimo na varanda',
        directionHook: 'Porch light faith',
        visualCta: 'You never let my hands go · Watch the full music video on the channel · Watch full',
      })],
    }))
    expect(mocks.draft).toHaveBeenCalledWith('job', result.clipId)
    expect(result.channelId).toBe('maggie')
  })
})
