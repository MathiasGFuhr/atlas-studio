import fs from 'node:fs'
import path from 'node:path'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { shortsRepository } from '../../repositories/shortsRepository'
import { musicRepository } from '../../repositories/musicRepository'
import type { ShortRelatedVideoLink, ShortsPublicationInput } from '../../../shared/shorts'
import { buildShortPublicationDraft, resolveShortsSource } from '../../../shared/shortsPublication'
import { youtubeVideoId } from '../../../shared/releasePackage'
import { parseDateKey, todayDateKey } from '../../../shared/channelVideos'
import { resolveShortRelatedVideo, resolveShortsLanguageFields } from './editorialContext'

export function getShortsPublicationDraft(jobId: string, clipId: string) {
  const job = shortsRepository.get(jobId)
  if (!job) throw new Error('Projeto de Shorts não encontrado.')
  const clip = job.clips.find((item) => item.id === clipId)
  if (!clip?.exportedPath || !fs.existsSync(clip.exportedPath)) throw new Error('Gere o Short antes de agendar a publicação.')
  const { project, channel } = resolveShortsSource(job, projectRepository.list({ projectType: 'music', workspace: 'all' }), channelRepository.list({ channelType: 'music' }))
  const tracks = project ? musicRepository.list({ projectId: project.id }) : []
  const songTitle = clip.publicationSongTitle || (tracks.length === 1 ? tracks[0].name.trim() : project?.name.trim() || job.name.trim())
  const existing = channelRepository.getVideoByShort(jobId, clipId)
  const resolvedLanguage = resolveShortsLanguageFields(job, {
    selectedChannelId: channel?.id,
    excludeClipId: clip.id,
  })
  const relatedVideo = resolveShortRelatedVideo({
    job,
    clip,
    project,
    channel,
    songTitle: songTitle || null,
  })
  return buildShortPublicationDraft({
    job: { ...job, ...resolvedLanguage },
    clip,
    channel,
    songTitle: songTitle || null,
    existing,
    relatedVideo,
  })
}

export function scheduleShortsPublication(input: ShortsPublicationInput) {
  const draft = getShortsPublicationDraft(input.jobId, input.clipId)
  const channel = channelRepository.get(input.channelId)
  if (!channel || channel.channelType !== 'music') throw new Error('Selecione um canal musical válido.')
  if (draft.channelId && draft.channelId !== channel.id) throw new Error('Este Short pertence a outro cantor/canal.')
  const date = parseDateKey(input.scheduledDate)
  if (!date || todayDateKey(date) !== input.scheduledDate) throw new Error('Informe uma data válida.')
  const title = input.title.trim()
  const description = input.description.trim()
  if (!title || title.length > 100) throw new Error('Informe um título de até 100 caracteres.')
  if (!description) throw new Error('Informe a descrição do Short.')

  if (typeof input.relatedVideoYoutubeUrl === 'string' && input.relatedVideoYoutubeUrl.trim()) {
    const id = youtubeVideoId(input.relatedVideoYoutubeUrl)
    if (!id) throw new Error('Informe um link válido do YouTube para o videoclipe relacionado.')
    const canonicalUrl = `https://www.youtube.com/watch?v=${id}`
    const currentJob = shortsRepository.get(input.jobId)
    if (currentJob && typeof shortsRepository.update === 'function') {
      const updatedClips = currentJob.clips.map((item) => {
        if (item.id !== input.clipId) return item
        const nextRelated: ShortRelatedVideoLink = {
          projectId: draft.relatedVideo?.projectId ?? currentJob.projectId ?? null,
          channelVideoId: draft.relatedVideo?.channelVideoId ?? null,
          title: draft.relatedVideo?.title ?? draft.songTitle ?? currentJob.name,
          songTitle: draft.relatedVideo?.songTitle ?? draft.songTitle ?? currentJob.name,
          status: draft.relatedVideo?.status ?? null,
          scheduledDate: draft.relatedVideo?.scheduledDate ?? null,
          youtubeUrl: canonicalUrl,
          youtubeVideoId: id,
          youtubeRelatedReady: true,
          ...(item.visualCta ? { visualCta: item.visualCta } : {}),
          ...(item.directionIdea ? { directionIdea: item.directionIdea } : {}),
          ...(item.directionHook ? { directionHook: item.directionHook } : {}),
        }
        return {
          ...item,
          metadata: {
            titleOptions: item.metadata?.titleOptions ?? [],
            recommendedTitle: item.metadata?.recommendedTitle ?? item.title,
            recommendedStrategy: item.metadata?.recommendedStrategy ?? null,
            recommendedReason: item.metadata?.recommendedReason ?? '',
            ...(item.metadata?.excerptAnalysis ? { excerptAnalysis: item.metadata.excerptAnalysis } : {}),
            ...(item.metadata?.research ? { research: item.metadata.research } : {}),
            ...(item.metadata?.limitations ? { limitations: item.metadata.limitations } : {}),
            ...(item.metadata?.provider ? { provider: item.metadata.provider } : {}),
            relatedVideo: nextRelated,
            generatedAt: item.metadata?.generatedAt ?? new Date().toISOString(),
          },
        }
      })
      shortsRepository.update(input.jobId, { clips: updatedClips })
    }
  }

  if (draft.existing) {
    if (draft.existing.status === 'publicado') throw new Error('Este Short já foi marcado como publicado.')
    return channelRepository.updateVideo(draft.existing.id, {
      title, description, scheduledDate: input.scheduledDate,
      shortsExportPath: draft.exportedPath, projectFolderPath: path.dirname(draft.exportedPath),
    })!
  }
  return channelRepository.createVideo({
    channelId: channel.id, title, description, scheduledDate: input.scheduledDate,
    status: 'agendando', publicationKind: 'short', projectId: null,
    shortsJobId: input.jobId, shortsClipId: input.clipId, shortsExportPath: draft.exportedPath, projectFolderPath: path.dirname(draft.exportedPath),
  })
}
