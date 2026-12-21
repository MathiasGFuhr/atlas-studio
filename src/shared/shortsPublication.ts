import type { Channel, ChannelVideo, Project } from './types'
import type { ShortsClip, ShortsJob, ShortsPublicationDraft } from './shorts'
import { formatHashtags, normalizeHashtags } from './shorts'
import { fallbackShortsCopy, looksLikeCutAnalysisCopy } from './antigravity/shortsCopy'
import { cuesForClip } from './shortsExport'
import { channelAgendaPath, channelCalendarPath } from './channelVideos'

function foldedPath(value: string): string {
  const normalized = value.trim().replace(/\\/g, '/').replace(/\/+$/, '')
  return /^[a-z]:\//i.test(normalized) || normalized.startsWith('//') ? normalized.toLowerCase() : normalized
}

function enclosingFolder(source: string, folder?: string | null): boolean {
  const parent = foldedPath(folder ?? '')
  return parent.length > 0 && foldedPath(source).startsWith(parent + '/')
}

function deepestMatch<T>(items: T[], source: string, folder: (item: T) => string | null | undefined): T | null {
  const matches = items.filter((item) => enclosingFolder(source, folder(item)))
    .sort((a, b) => foldedPath(folder(b) ?? '').length - foldedPath(folder(a) ?? '').length)
  if (!matches.length) return null
  if (matches.length > 1 && foldedPath(folder(matches[0]) ?? '').length === foldedPath(folder(matches[1]) ?? '').length) return null
  return matches[0]
}

/** Vínculo explícito vence; pasta inequívoca é alternativa. Nunca adivinha pelo nome do arquivo. */
export function resolveShortsSource(
  job: Pick<ShortsJob, 'projectId' | 'sourcePath'> & Partial<Pick<ShortsJob, 'clips'>>,
  projects: Project[],
  channels: Channel[],
): { project: Project | null; channel: Channel | null } {
  const project = (job.projectId ? projects.find((item) => item.id === job.projectId) : null)
    ?? deepestMatch(projects, job.sourcePath, (item) => item.projectFolderPath)
  const explicitChannelId = job.clips?.find((clip) => clip.publicationChannelId)?.publicationChannelId ?? project?.channelId
  const channel = explicitChannelId
    ? channels.find((item) => item.id === explicitChannelId) ?? null
    : deepestMatch(channels, job.sourcePath, (item) => item.folderPath)
  return { project, channel }
}

export function shortPublicationPath(jobId: string, clipId: string, channelId?: string | null): string {
  const query = new URLSearchParams({ shortJob: jobId, shortClip: clipId })
  return `${channelId ? channelCalendarPath(channelId) : channelAgendaPath()}?${query.toString()}`
}

/** Mantém o título editorial gerado pelo Atlas e inclui a identificação da música na descrição. */
export function buildShortPublicationDraft(input: {
  job: ShortsJob
  clip: ShortsClip
  channel: Channel | null
  songTitle: string | null
  existing: ChannelVideo | null
}): ShortsPublicationDraft {
  const { job, clip, channel, songTitle, existing } = input
  const artistName = channel?.name ?? null
  const fallback = fallbackShortsCopy({
    index: clip.index,
    hook: clip.hook,
    reason: clip.reason,
    transcript: cuesForClip(job.transcript, clip.start, clip.end),
    songTitle: songTitle ?? undefined,
    artistName: artistName ?? undefined,
  })
  const savedTitle = clip.title.trim()
  const editorialTitle = /^short\s*#?\d+$/i.test(savedTitle) || looksLikeCutAnalysisCopy(savedTitle) ? '' : savedTitle
  const text = (editorialTitle || fallback.title.trim() || songTitle || job.name).slice(0, 100)
  const credit = [songTitle, artistName].filter(Boolean).join(' — ')
  const description = clip.description.trim() || fallback.description.trim()
  const tags = normalizeHashtags(['Shorts', ...clip.hashtags.filter((tag) => tag.toLowerCase() !== 'shorts'), ...fallback.hashtags])
  const body = [description, credit && !description.toLowerCase().includes(credit.toLowerCase()) ? credit : '', formatHashtags(tags)]
    .filter(Boolean).join('\n\n')
  return {
    jobId: job.id, clipId: clip.id, channelId: existing?.channelId ?? channel?.id ?? null,
    artistName: existing?.channelName ?? artistName, songTitle,
    title: existing?.title ?? text, description: existing?.description ?? body,
    exportedPath: clip.exportedPath ?? '', copySource: clip.copySource,
    contentLanguage: job.contentLanguage ?? '',
    detectedLanguage: job.detectedLanguage ?? null,
    languageOverride: job.languageOverride ?? null,
    existing,
  }
}
