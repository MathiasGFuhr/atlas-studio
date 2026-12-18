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

function sourceIdentity(job: ShortsJob) {
  return resolveShortsSource(job, projectRepository.list({ projectType: 'music', workspace: 'all' }), channelRepository.list({ channelType: 'music' }))
}

export function collectShortsLanguageSignals(job: ShortsJob): ContentLanguageSignals {
  const { channel } = sourceIdentity(job)
  const transcriptText = job.transcript.map((cue) => cue.text.trim()).filter(Boolean).join(' ')
  const extraText = job.clips
    .map((clip) => [clip.title, clip.description, clip.hook].filter(Boolean).join(' '))
    .filter(Boolean)
    .join(' ')

  return {
    languageOverride: job.languageOverride,
    transcriptLanguage: job.transcriptLanguage,
    transcriptText,
    channelLanguage: channel?.description ?? null,
    projectLanguage: null,
    nicheLanguage: null,
    extraText,
    filename: job.sourceName,
    title: job.name,
  }
}

export function resolveShortsLanguageFields(job: ShortsJob): ShortsLanguageFields {
  const resolved = resolveContentLanguage(collectShortsLanguageSignals(job))
  return languageFieldsFromResolution(resolved, {
    languageOverride: job.languageOverride,
    transcriptLanguage: job.transcriptLanguage,
  })
}

export function shortsLanguageAnalysisNote(job: ShortsJob): string | null {
  const resolved = resolveContentLanguage(collectShortsLanguageSignals(job))
  if (!resolved.discrepancy || resolved.languageSource !== 'transcript' || !resolved.contentLanguage) {
    return null
  }
  return `Idioma da transcrição (${resolved.contentLanguage}) difere do canal. Os metadados do YouTube seguirão o idioma real do conteúdo.`
}

export function resolveShortsEditorialContext(job: ShortsJob, selectedChannelId?: string): ShortsEditorialContext {
  const { project, channel: linkedChannel } = sourceIdentity(job)
  const selected = selectedChannelId ? channelRepository.get(selectedChannelId) : null
  if (selectedChannelId && (!selected || selected.channelType !== 'music' || (linkedChannel && linkedChannel.id !== selected.id))) {
    throw new Error('Selecione o cantor correto para gerar os textos do Short.')
  }
  const channel = linkedChannel ?? selected
  const tracks = project ? musicRepository.list({ projectId: project.id }) : []
  const language = resolveContentLanguage({ ...collectShortsLanguageSignals(job), channelLanguage: channel?.description ?? null })
  const songTitle = job.clips.find((clip) => clip.publicationSongTitle)?.publicationSongTitle || (tracks.length === 1 ? tracks[0]?.name.trim() : project?.name.trim() || job.name.trim()) || undefined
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
  }
}
