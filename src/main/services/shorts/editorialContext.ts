import type { ShortsEditorialContext, ShortsJob } from '../../../shared/shorts'
import {
  languageFieldsFromResolution,
  resolveContentLanguage,
  type ContentLanguageSignals,
  type ShortsLanguageFields,
} from '../../../shared/shortsLanguage'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { resolveShortsSource } from '../../../shared/shortsPublication'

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

  return {
    language: language.contentLanguage || language.languageName,
    contentLanguage: language.contentLanguage,
    languageName: language.languageName,
    languageSource: language.languageSource,
    languageConfidence: language.languageConfidence,
    sourceName: job.sourceName,
    ...(channelName ? { channelName } : {}),
    ...(artistName ? { artistName } : {}),
    ...(songTitle ? { songTitle } : {}),
    ...(songLyrics ? { songLyrics } : {}),
  }
}
