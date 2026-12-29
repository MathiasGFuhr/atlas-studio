import type {
  ShortRelatedVideoLink,
  ShortsClip,
  ShortsEditorialContext,
  ShortsJob,
} from '../../../shared/shorts'
import type { Channel, Project } from '../../../shared/types'
import {
  languageFieldsFromResolution,
  resolveContentLanguage,
  type ContentLanguageSignals,
  type ShortsLanguageFields,
} from '../../../shared/shortsLanguage'
import { youtubeVideoId } from '../../../shared/releasePackage'
import { getDb } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { shortsRepository } from '../../repositories/shortsRepository'
import { readArtistCastForChannel } from '../liveDirector/LiveDirectorService'
import { resolveShortsSource } from '../../../shared/shortsPublication'

function readAppSettingJson<T>(key: string): T | null {
  try {
    const row = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as
      | { value: string }
      | undefined
    return row?.value ? (JSON.parse(row.value) as T) : null
  } catch {
    return null
  }
}

/** Resolve o videoclipe completo vinculado a este Short (título de lançamento, calendário, CTA visual e link YouTube quando disponível). */
export function resolveShortRelatedVideo(input: {
  job: ShortsJob
  clip?: ShortsClip | null
  project: Project | null
  channel: Channel | null
  songTitle?: string | null
}): ShortRelatedVideoLink | null {
  const { job, clip, project } = input
  const songTitle = (input.songTitle || clip?.publicationSongTitle || project?.name || job.name || '').trim()
  const projectId = project?.id ?? job.projectId ?? null
  const calendarVideo =
    projectId && typeof channelRepository.getVideoByProjectId === 'function'
      ? (() => {
          try {
            return channelRepository.getVideoByProjectId(projectId)
          } catch {
            return null
          }
        })()
      : null

  const productionCenter = projectId
    ? readAppSettingJson<{ publication?: { title?: string; youtubeUrl?: string } }>(
        'production_center:v1:' + projectId,
      )
    : null
  const releasePackage = projectId
    ? readAppSettingJson<{
        texts?: { selectedTitle?: string; recommended?: { title?: string }; titles?: Array<{ title?: string }> }
      }>('release_package:v1:' + projectId)
    : null

  const releaseTitle =
    releasePackage?.texts?.selectedTitle?.trim() ||
    releasePackage?.texts?.recommended?.title?.trim() ||
    releasePackage?.texts?.titles?.[0]?.title?.trim() ||
    ''
  const title =
    calendarVideo?.title?.trim() ||
    productionCenter?.publication?.title?.trim() ||
    releaseTitle ||
    songTitle
  const rawYoutubeUrl =
    clip?.metadata?.relatedVideo?.youtubeUrl?.trim() ||
    productionCenter?.publication?.youtubeUrl?.trim() ||
    ''
  const videoId = rawYoutubeUrl ? youtubeVideoId(rawYoutubeUrl) : null
  const youtubeUrl = videoId ? `https://www.youtube.com/watch?v=${videoId}` : null

  if (!projectId && !calendarVideo && !title) return null

  return {
    projectId,
    channelVideoId: calendarVideo?.id ?? null,
    title: title || songTitle,
    songTitle: songTitle || title,
    status: calendarVideo?.status ?? null,
    scheduledDate: calendarVideo?.scheduledDate ?? null,
    youtubeUrl,
    youtubeVideoId: videoId,
    youtubeRelatedReady: Boolean(videoId),
    ...(clip?.visualCta ? { visualCta: clip.visualCta } : {}),
    ...(clip?.directionIdea ? { directionIdea: clip.directionIdea } : {}),
    ...(clip?.directionHook ? { directionHook: clip.directionHook } : {}),
  }
}

/** Reúne títulos já criados nos outros Shorts da mesma música (mesmo job, outros jobs do projeto ou calendário). */
export function collectSiblingShortTitles(input: {
  job: ShortsJob
  excludeClipId?: string
  projectId?: string | null
  channelId?: string | null
  songTitle?: string | null
}): string[] {
  const seen = new Set<string>()
  const titles: string[] = []
  const add = (value: string | null | undefined) => {
    const clean = (value ?? '').trim()
    if (!clean || /^short\s*#?\d+$/i.test(clean)) return
    const key = clean.toLocaleLowerCase()
    if (seen.has(key)) return
    seen.add(key)
    titles.push(clean)
  }

  for (const clip of input.job.clips ?? []) {
    if (clip.id !== input.excludeClipId) add(clip.title)
  }

  const projectId = input.projectId ?? input.job.projectId
  if (projectId && typeof shortsRepository?.list === 'function') {
    try {
      for (const otherJob of shortsRepository.list({ projectId })) {
        for (const clip of otherJob.clips ?? []) {
          if (otherJob.id === input.job.id && clip.id === input.excludeClipId) continue
          add(clip.title)
        }
      }
    } catch {
      /* ambiente isolado sem banco */
    }
  }

  if (input.channelId && typeof channelRepository?.listVideos === 'function') {
    try {
      const songLower = (input.songTitle ?? '').trim().toLocaleLowerCase()
      const projectJobIds = new Set<string>([input.job.id])
      if (projectId && typeof shortsRepository?.list === 'function') {
        for (const j of shortsRepository.list({ projectId })) projectJobIds.add(j.id)
      }
      for (const video of channelRepository.listVideos({ channelId: input.channelId })) {
        if (video.publicationKind !== 'short') continue
        if (video.shortsJobId === input.job.id && video.shortsClipId === input.excludeClipId) continue
        const sameSongJob = Boolean(video.shortsJobId && projectJobIds.has(video.shortsJobId))
        const sameSongDesc = Boolean(songLower && video.description.toLocaleLowerCase().includes(songLower))
        if (sameSongJob || sameSongDesc) add(video.title)
      }
    } catch {
      /* ambiente isolado sem banco */
    }
  }

  return titles
}

export interface ShortsLanguageSignalOptions {
  selectedChannelId?: string
  /** Ignora textos do clipe sendo regerado para não retroalimentar idioma errado da geração anterior. */
  excludeClipId?: string
}

function sourceIdentity(job: ShortsJob, selectedChannelId?: string) {
  const resolved = resolveShortsSource(
    job,
    projectRepository.list({ projectType: 'music', workspace: 'all' }),
    channelRepository.list({ channelType: 'music' }),
  )
  const selected = selectedChannelId && typeof channelRepository.get === 'function'
    ? channelRepository.get(selectedChannelId)
    : null
  return {
    project: resolved.project,
    linkedChannel: resolved.channel,
    selectedChannel: selected,
    channel: resolved.channel ?? (selected?.channelType === 'music' ? selected : null),
  }
}

export function collectShortsLanguageSignals(
  job: ShortsJob,
  options?: ShortsLanguageSignalOptions,
): ContentLanguageSignals {
  const { project, channel } = sourceIdentity(job, options?.selectedChannelId)
  const tracks = project && typeof musicRepository.list === 'function'
    ? musicRepository.list({ projectId: project.id })
    : []
  const trackWithCaptions = tracks.find((item) => item.captionsLanguage || item.captions?.length) ?? tracks[0] ?? null

  const jobTranscriptText = (job.transcript ?? [])
    .map((cue) => cue.text.trim())
    .filter(Boolean)
    .join(' ')
  const trackCaptionsText = !jobTranscriptText && trackWithCaptions?.captions?.length
    ? trackWithCaptions.captions
        .map((cue) => cue.text.trim())
        .filter(Boolean)
        .join(' ')
    : ''
  const transcriptText = jobTranscriptText || trackCaptionsText
  const transcriptLanguage = job.transcriptLanguage || trackWithCaptions?.captionsLanguage || null
  const lyricsText = project?.songLyrics?.trim() || ''

  // Apenas textos editados manualmente por humanos podem servir como sinal auxiliar de idioma.
  // Textos gerados pela IA (copySource === 'ai') ou do clipe sendo regerado nunca realimentam a detecção,
  // evitando travar o Short em um idioma errado de uma geração anterior.
  const extraText = (job.clips ?? [])
    .filter((clip) => clip.id !== options?.excludeClipId && clip.copySource === 'manual')
    .map((clip) => [clip.title, clip.description, clip.hook].filter(Boolean).join(' '))
    .filter(Boolean)
    .join(' ')

  const songTitle =
    (job.clips ?? []).find((clip) => clip.publicationSongTitle)?.publicationSongTitle ||
    (tracks.length === 1 ? tracks[0]?.name?.trim() : project?.name?.trim() || '') ||
    ''

  const channelHistoryText =
    channel?.id && typeof channelRepository.listRecentTitles === 'function'
      ? channelRepository.listRecentTitles(channel.id, { limit: 15 }).join(' ')
      : ''

  return {
    languageOverride: job.languageOverride ?? null,
    transcriptLanguage,
    transcriptText,
    lyricsText,
    channelLanguage: channel?.language || (channel?.description ?? null),
    projectLanguage: project?.description ?? null,
    nicheLanguage: null,
    extraText,
    filename: job.sourceName,
    title: [songTitle, job.name].filter(Boolean).join(' '),
    channelHistoryText,
  }
}

export function resolveShortsLanguageFields(
  job: ShortsJob,
  options?: ShortsLanguageSignalOptions,
): ShortsLanguageFields {
  const signals = collectShortsLanguageSignals(job, options)
  const resolved = resolveContentLanguage(signals)
  return languageFieldsFromResolution(resolved, {
    languageOverride: job.languageOverride ?? null,
    transcriptLanguage: signals.transcriptLanguage,
  })
}

export function shortsLanguageAnalysisNote(job: ShortsJob): string | null {
  const resolved = resolveContentLanguage(collectShortsLanguageSignals(job))
  if (!resolved.discrepancy || resolved.languageSource !== 'transcript' || !resolved.contentLanguage) {
    return null
  }
  return `Idioma da transcrição (${resolved.contentLanguage}) difere do canal. Os metadados do YouTube seguirão o idioma real do conteúdo.`
}

export function resolveShortsEditorialContext(
  job: ShortsJob,
  selectedChannelId?: string,
  options?: Pick<ShortsLanguageSignalOptions, 'excludeClipId'>,
): ShortsEditorialContext {
  const { project, linkedChannel, selectedChannel } = sourceIdentity(job, selectedChannelId)
  if (
    selectedChannelId &&
    (!selectedChannel || selectedChannel.channelType !== 'music' || (linkedChannel && linkedChannel.id !== selectedChannel.id))
  ) {
    throw new Error('Selecione o cantor correto para gerar os textos do Short.')
  }
  const channel = linkedChannel ?? selectedChannel
  const tracks = project && typeof musicRepository.list === 'function'
    ? musicRepository.list({ projectId: project.id })
    : []
  const signals = collectShortsLanguageSignals(job, {
    selectedChannelId: channel?.id,
    excludeClipId: options?.excludeClipId,
  })
  const language = resolveContentLanguage({ ...signals, channelLanguage: channel?.language || (channel?.description ?? null) })
  const songTitle =
    (job.clips ?? []).find((clip) => clip.publicationSongTitle)?.publicationSongTitle ||
    (tracks.length === 1 ? tracks[0]?.name?.trim() : project?.name?.trim() || job.name?.trim()) ||
    undefined
  const songLyrics = project?.songLyrics?.trim() || undefined
  const channelName = channel?.name.trim() || undefined
  const artistName = channelName
  const cast = channel?.id
    ? (() => {
        try {
          return readArtistCastForChannel(channel.id)
        } catch {
          return null
        }
      })()
    : null
  const focusClip = options?.excludeClipId
    ? (job.clips ?? []).find((c) => c.id === options.excludeClipId) ?? null
    : (job.clips ?? [])[0] ?? null
  const relatedVideo = resolveShortRelatedVideo({
    job,
    clip: focusClip,
    project,
    channel,
    songTitle: songTitle ?? null,
  })
  const isBand = cast?.formationType === 'band'
  const bandNotes =
    isBand && cast?.bandMembers?.length
      ? 'Integrantes cadastrados: ' +
        cast.bandMembers.map((m) => `${m.name} (${m.instrument})`).join('; ')
      : undefined
  const artistNotes =
    [cast?.immutableTraits, cast?.distinctiveMarks, cast?.wardrobeNotes].filter(Boolean).join('\n') || undefined

  return {
    language: language.contentLanguage || language.languageName,
    contentLanguage: language.contentLanguage,
    languageName: language.languageName,
    languageSource: language.languageSource,
    languageConfidence: language.languageConfidence,
    sourceName: job.sourceName,
    ...(project?.id ? { projectId: project.id } : {}),
    ...(channel?.id ? { channelId: channel.id } : {}),
    ...(channelName ? { channelName } : {}),
    ...(artistName ? { artistName } : {}),
    ...(songTitle ? { songTitle } : {}),
    ...(songLyrics ? { songLyrics } : {}),
    ...(channel?.description?.trim() ? { channelDescription: channel.description.trim() } : {}),
    ...(project?.description?.trim() ? { projectDescription: project.description.trim() } : {}),
    ...(cast?.formationType ? { formationType: cast.formationType } : {}),
    ...(artistNotes ? { artistNotes } : {}),
    ...(bandNotes ? { bandNotes } : {}),
    ...(cast?.musicalStyleNotes?.trim() ? { musicalStyleNotes: cast.musicalStyleNotes.trim() } : {}),
    ...(cast?.officialEquipmentNotes?.trim() ? { equipmentNotes: cast.officialEquipmentNotes.trim() } : {}),
    ...(relatedVideo?.title ? { fullVideoTitle: relatedVideo.title } : {}),
    ...(relatedVideo ? { relatedVideo } : {}),
  }
}
