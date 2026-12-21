import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { EditorProject, EditorTimeline } from '../../../shared/editor/types'
import type { ShortsClip } from '../../../shared/shorts'
import { timelineDuration } from '../../../shared/editor/timelineOps'
import { captionsFromShortTimeline } from '../../../shared/editor/shortPublication'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { shortsRepository } from '../../repositories/shortsRepository'
import { probeVideo } from '../media/ffmpegVideo'
import { getShortsPublicationDraft } from './shortPublicationService'

/** Registers the already-rendered MP4, not a second editing/rendering job. */
export async function registerEditorShortPublication(project: EditorProject, timeline: EditorTimeline, outputPath: string) {
  const assets = editorRepository.listAssets(project.id)
  let track = project.musicTrackId ? musicRepository.get(project.musicTrackId) : null
  const musicProjectId = project.musicProjectId ?? track?.projectId ?? null
  if (!track && musicProjectId && typeof musicRepository.list === 'function') {
    const projectTracks = musicRepository.list({ projectId: musicProjectId })
    const audioPaths = new Set(
      assets
        .filter((asset) => asset.kind === 'audio')
        .map((asset) => asset.sourcePath.trim().replace(/\\/g, '/').toLowerCase())
        .filter(Boolean),
    )
    track =
      projectTracks.find((item) => {
        const orig = item.originalPath?.trim().replace(/\\/g, '/').toLowerCase()
        const prev = item.previewPath?.trim().replace(/\\/g, '/').toLowerCase()
        return Boolean((orig && audioPaths.has(orig)) || (prev && audioPaths.has(prev)))
      }) ??
      (projectTracks.length === 1 ? projectTracks[0] : null)
  }
  const musicProject = musicProjectId ? projectRepository.get(musicProjectId) : null
  const songTitle = (track?.name || musicProject?.name || project.name).trim()
  const channelId = project.channelId ?? musicProject?.channelId ?? track?.channelId ?? null
  const probe = await probeVideo(outputPath).catch(() => null)
  const duration = probe?.duration ?? timelineDuration(timeline)
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Não foi possível identificar a duração do Short exportado.')
  const transcript = captionsFromShortTimeline(timeline, assets, track)
  const clip: ShortsClip = {
    id: randomUUID(), index: 1, start: 0, end: duration,
    score: 0, reason: '', hook: '', title: '', description: '', hashtags: [],
    accepted: true, exportedPath: outputPath, focusStrategy: 'center',
    ...(channelId ? { publicationChannelId: channelId } : {}),
    publicationSongTitle: songTitle,
  }
  const job = shortsRepository.create({
    name: `${songTitle} · ${path.parse(outputPath).name}`, sourcePath: outputPath, sourceName: path.basename(outputPath),
    projectId: musicProject?.id ?? null, probe, clips: [clip], transcript,
    transcriptLanguage: track?.captionsLanguage ?? null, status: 'ready',
  })
  const draft = getShortsPublicationDraft(job.id, clip.id)
  return { jobId: job.id, clipId: clip.id, channelId: draft.channelId }
}
