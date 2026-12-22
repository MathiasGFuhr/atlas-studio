import type { AtlasApi } from '../../preload/index'
import type { PreviewCatalog } from '../../shared/atlasPreview/contracts'

type Source = PreviewCatalog['sources'][number]
type ProjectApi = Pick<AtlasApi['projects'], 'create'>
type MusicApi = Pick<AtlasApi['music'], 'import'>

/** Creates a regular Atlas music project, not a Flow project or a Live Director plan. */
export async function createPreviewSource(projects: ProjectApi, name: string, channelId: string): Promise<Source> {
  if (!name.trim()) throw new Error('Informe o nome do projeto.')
  const project = await projects.create({ name: name.trim(), projectType: 'music', workspace: 'music', channelId: channelId || null })
  return {
    id: project.id,
    name: project.name,
    ...(project.channelId !== undefined ? { channelId: project.channelId } : {}),
    channelName: project.channelName ?? null,
    tracks: [],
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
