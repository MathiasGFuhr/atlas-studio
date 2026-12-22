import type { Channel } from '@shared/types'
import type { PreviewCatalog, PreviewCatalogItem, PreviewCatalogSource } from '@shared/atlasPreview/contracts'

export interface PreviewCatalogArtistGroup {
  key: string
  channelId: string | null
  name: string
  avatarDataUrl: string | null
  previews: PreviewCatalogItem[]
  sources: PreviewCatalogSource[]
}

const normalizeName = (value: string | null | undefined) =>
  (value ?? '').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLocaleLowerCase('pt-BR').trim()

export function previewCatalogGroupKey(channelId: string | null | undefined): string {
  const id = channelId?.trim()
  return id ? `channel:${id}` : 'unassigned'
}

export function previewCatalogChannelId(
  preview: Pick<PreviewCatalogItem, 'sourceChannelId' | 'sourceProjectId' | 'channelName'>,
  sourceChannelById: ReadonlyMap<string, string | null>,
  uniqueChannelIdByName: ReadonlyMap<string, string>,
): string | null {
  const direct = preview.sourceChannelId?.trim()
  if (direct) return direct
  if (preview.sourceProjectId) {
    const linked = sourceChannelById.get(preview.sourceProjectId)?.trim()
    if (linked) return linked
  }
  const normalized = normalizeName(preview.channelName)
  if (normalized) {
    const uniqueMatch = uniqueChannelIdByName.get(normalized)
    if (uniqueMatch) return uniqueMatch
  }
  return null
}

/**
 * Agrupa montagens e projetos do Atlas Preview por cantor/canal (pelo ID real do canal,
 * igual à tela Projetos e ao Live Director). Todos os cantores musicais cadastrados
 * aparecem na galeria mesmo antes da primeira montagem.
 */
export function groupPreviewCatalog(
  catalog: PreviewCatalog | null,
  channels: readonly Channel[],
): PreviewCatalogArtistGroup[] {
  const byId = new Map(channels.map((channel) => [channel.id, channel]))

  // Só usa correspondência por nome como fallback legado quando o nome for único entre os canais.
  const nameCounts = new Map<string, string[]>()
  for (const channel of channels) {
    const key = normalizeName(channel.name)
    if (!key) continue
    const list = nameCounts.get(key)
    if (list) list.push(channel.id)
    else nameCounts.set(key, [channel.id])
  }
  const uniqueChannelIdByName = new Map<string, string>()
  for (const [nameKey, ids] of nameCounts) {
    if (ids.length === 1) uniqueChannelIdByName.set(nameKey, ids[0]!)
  }

  const groups = new Map<string, PreviewCatalogArtistGroup>(
    channels.map((channel) => [
      `channel:${channel.id}`,
      {
        key: `channel:${channel.id}`,
        channelId: channel.id,
        name: channel.name.trim() || 'Canal sem nome',
        avatarDataUrl: channel.avatarDataUrl ?? null,
        previews: [],
        sources: [],
      },
    ]),
  )

  const ensureGroup = (channelId: string | null, fallbackName?: string | null): PreviewCatalogArtistGroup => {
    const key = previewCatalogGroupKey(channelId)
    let group = groups.get(key)
    if (!group) {
      const channel = channelId ? byId.get(channelId) : undefined
      group = {
        key,
        channelId,
        name: channel?.name?.trim() || (channelId ? fallbackName?.trim() || 'Canal não disponível' : 'Sem cantor vinculado'),
        avatarDataUrl: channel?.avatarDataUrl ?? null,
        previews: [],
        sources: [],
      }
      groups.set(key, group)
    }
    return group
  }

  const sourceChannelById = new Map<string, string | null>()
  for (const source of catalog?.sources ?? []) {
    const resolvedChannelId =
      source.channelId?.trim() ||
      (source.channelId === undefined ? uniqueChannelIdByName.get(normalizeName(source.channelName)) ?? null : null)
    sourceChannelById.set(source.id, resolvedChannelId)
    ensureGroup(resolvedChannelId, source.channelName).sources.push(source)
  }

  for (const preview of catalog?.previews ?? []) {
    const resolvedChannelId = previewCatalogChannelId(preview, sourceChannelById, uniqueChannelIdByName)
    ensureGroup(resolvedChannelId, preview.channelName).previews.push(preview)
  }

  const collator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true })
  return [...groups.values()].sort(
    (a, b) =>
      Number(a.channelId === null) - Number(b.channelId === null) ||
      collator.compare(a.name, b.name) ||
      a.key.localeCompare(b.key),
  )
}
