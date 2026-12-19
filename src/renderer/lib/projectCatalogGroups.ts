import type { Channel, Project } from '@shared/types'

export interface ProjectCatalogGroup {
  key: string
  channelId: string | null
  name: string
  avatarDataUrl: string | null
  projects: Project[]
}

/** The project owns its affiliation. A linked publication is the fallback for older unassigned projects. */
export function projectCatalogChannelId(project: Project): string | null {
  return project.channelId?.trim() || (project.scheduledVideoId ? project.scheduledVideoChannelId?.trim() : null) || null
}

export function projectCatalogGroupKey(project: Project): string {
  const id = projectCatalogChannelId(project)
  return id ? `channel:${id}` : 'unassigned'
}

/** One URL identifies the artist, including on reload, back and forward. */
export function projectCatalogPath(groupKey?: string): string {
  return groupKey ? '/musica?' + new URLSearchParams({ cantor: groupKey }).toString() : '/musica'
}

const normalizeCatalogText = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').trim()

export function matchesCatalogSearch(query: string, ...values: Array<string | null | undefined>): boolean {
  const needle = normalizeCatalogText(query)
  return !needle || values.some(value => normalizeCatalogText(value || '').includes(needle))
}

/** Filter and grouping must use the same identity, never the display name. */
export function matchesProjectCatalogChannel(project: Project, channelFilter: string): boolean {
  const id = projectCatalogChannelId(project)
  return !channelFilter || (channelFilter === '__none' ? id === null : id === channelFilter)
}

export function groupProjectCatalog(projects: readonly Project[], channels: readonly Channel[]): ProjectCatalogGroup[] {
  const byId = new Map(channels.map(channel => [channel.id, channel]))
  // Every registered channel is selectable, even before its first project.
  const groups = new Map<string, ProjectCatalogGroup>(channels.map(channel => [
    `channel:${channel.id}`, {
      key: `channel:${channel.id}`, channelId: channel.id, name: channel.name.trim() || 'Canal sem nome',
      avatarDataUrl: channel.avatarDataUrl ?? null, projects: [],
    },
  ]))
  for (const project of projects) {
    const channelId = projectCatalogChannelId(project)
    const key = projectCatalogGroupKey(project)
    let group = groups.get(key)
    if (!group) {
      const channel = channelId ? byId.get(channelId) : undefined
      const projectChannelName = project.channelId?.trim() === channelId ? project.channelName : project.scheduledVideoChannelName
      group = {
        key,
        channelId,
        name: channel?.name?.trim() || (channelId ? projectChannelName?.trim() || 'Canal não disponível' : 'Sem cantor vinculado'),
        avatarDataUrl: channel?.avatarDataUrl ?? null,
        projects: [],
      }
      groups.set(key, group)
    }
    group.projects.push(project)
  }

  // Stable display order by channel name; keep the existing recency order inside each channel.
  const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true })
  return [...groups.values()].sort((a, b) =>
    Number(a.channelId === null) - Number(b.channelId === null) ||
    collator.compare(a.name, b.name) ||
    a.key.localeCompare(b.key),
  )
}
