import type { AtlasApi } from '../../preload/index'
import type { PreviewCatalog } from '../../shared/atlasPreview/contracts'

type Source = PreviewCatalog['sources'][number]
type MusicApi = Pick<AtlasApi['music'], 'import'>

/** Importar sem projeto já cria um projeto de música com o nome do arquivo. Fechar o seletor não cria nada. */
export async function importSongAsSource(music: MusicApi, channel: { id: string; name: string } | null): Promise<{ source: Source; trackId: string } | null> {
  const track = await music.import(null, channel?.id ?? null)
  if (!track?.projectId) return null
  return {
    source: {
      id: track.projectId,
      name: track.name,
      channelId: channel?.id ?? null,
      channelName: channel?.name ?? null,
      tracks: [{ id: track.id, name: track.name, duration: track.duration }],
    },
    trackId: track.id,
  }
}

/** Uses the existing native audio importer. Canceling the picker preserves the project. */
export async function importPreviewSourceTrack(music: MusicApi, source: Source): Promise<{ source: Source; trackId: string } | null> {
  const track = await music.import(source.id)
  if (!track) return null
  if (track.projectId !== source.id) throw new Error('A faixa importada não pertence ao projeto selecionado.')
  return {
    source: {
      ...source,
      tracks: [{ id: track.id, name: track.name, duration: track.duration }, ...source.tracks.filter(t => t.id !== track.id)],
    },
    trackId: track.id,
  }
}

export function upsertPreviewSource(catalog: PreviewCatalog, source: Source): PreviewCatalog {
  const exists = catalog.sources.some(s => s.id === source.id)
  return {
    ...catalog,
    sources: exists ? catalog.sources.map(s => s.id === source.id ? source : s) : [source, ...catalog.sources],
  }
}
