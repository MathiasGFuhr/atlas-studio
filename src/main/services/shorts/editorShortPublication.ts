import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { EditorProject, EditorTimeline } from '../../../shared/editor/types'
import type { ShortDirection } from '../../../shared/editor/shortDirection'
import type { ShortsClip } from '../../../shared/shorts'
import { timelineDuration } from '../../../shared/editor/timelineOps'
import { isTextClip } from '../../../shared/editor/timelineOps'
import { shortFileNames } from '../../../shared/shortFileName'
import { sanitizeWindowsFolderName } from '../storage/projectFolders'
import { captionsFromShortTimeline } from '../../../shared/editor/shortPublication'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { shortsRepository } from '../../repositories/shortsRepository'
import { probeVideo } from '../media/ffmpegVideo'
import { resolveEditorCutOutroContext } from '../editor/cutOutroGenerator'
import { getShortsPublicationDraft } from './shortPublicationService'

/** Música, projeto e versos realmente ouvidos no trecho do Short. */
export function editorShortSong(project: EditorProject, timeline: EditorTimeline) {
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
  const transcript = captionsFromShortTimeline(timeline, assets, track)
  return { track, musicProject, songTitle, transcript }
}

/** Nomes para o arquivo: um verso do trecho; sem letra, o nome da música. */
export function editorShortFileNames(project: EditorProject, timeline: EditorTimeline, fallbackName = 'Short'): string[] {
  const { transcript, songTitle } = editorShortSong(project, timeline)
  const names = shortFileNames(transcript.map((cue) => cue.text))
  if (names.length) return names
  const onScreen = timeline.clips.filter(isTextClip).sort((a, b) => a.start - b.start).map((clip) => clip.text?.title ?? '')
  const fromText = shortFileNames(onScreen)
  return fromText.length ? fromText : [sanitizeWindowsFolderName(songTitle, fallbackName)]
}

/** Registers the already-rendered MP4, preserving creative direction and visual CTA for metadata coherence. */
export async function registerEditorShortPublication(
  project: EditorProject,
  timeline: EditorTimeline,
  outputPath: string,
  direction?: ShortDirection | null,
) {
  const { track, musicProject, songTitle, transcript } = editorShortSong(project, timeline)
  const channelId = project.channelId ?? musicProject?.channelId ?? track?.channelId ?? null
  const probe = await probeVideo(outputPath).catch(() => null)
  const duration = probe?.duration ?? timelineDuration(timeline)
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Não foi possível identificar a duração do Short exportado.')
  const visualCta = direction?.outro
    ? [direction.outro.headline, direction.outro.subline, direction.outro.button].filter(Boolean).join(' · ')
    : ''
  const clip: ShortsClip = {
    id: randomUUID(), index: 1, start: 0, end: duration,
    score: 0, reason: direction?.idea ?? '', hook: direction?.hook ?? '', title: '', description: '', hashtags: [],
    accepted: true, exportedPath: outputPath, focusStrategy: 'center',
    ...(channelId ? { publicationChannelId: channelId } : {}),
    publicationSongTitle: songTitle,
    ...(direction?.idea ? { directionIdea: direction.idea } : {}),
    ...(direction?.hook ? { directionHook: direction.hook } : {}),
    ...(visualCta ? { visualCta } : {}),
  }
  // Título e descrição no mesmo idioma dos textos do vídeo; a etiqueta da legenda pode estar errada.
  const { language, languageSource } = resolveEditorCutOutroContext(project, timeline)
  const job = shortsRepository.create({
    name: `${songTitle} · ${path.parse(outputPath).name}`, sourcePath: outputPath, sourceName: path.basename(outputPath),
    projectId: musicProject?.id ?? null, probe, clips: [clip], transcript,
    transcriptLanguage: (languageSource && language) || (track?.captionsLanguage ?? null), status: 'ready',
  })
  const draft = getShortsPublicationDraft(job.id, clip.id)
  return { jobId: job.id, clipId: clip.id, channelId: draft.channelId }
}
