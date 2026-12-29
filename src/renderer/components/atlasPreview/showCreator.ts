import type { PreviewCatalogItem, PreviewCatalogSource } from '@shared/atlasPreview/contracts'
import { SHOW_MIN_SONGS, type PreviewShowView } from '@shared/atlasPreview/show'

export { moveSong } from '@shared/atlasPreview/show'

export interface SetListSong { projectId: string; trackId: string; name: string; duration: number }

/** Motivo escrito ao lado do botão apagado; `null` quando já pode criar. */
export function showCreatorProblem({ singerId, secondId, songs }: { singerId: string; secondId: string | null; songs: readonly { trackId: string }[] }): string | null {
  if (!singerId) return 'Escolha o cantor.'
  if (secondId === '') return 'Escolha o segundo cantor.'
  return songs.length < SHOW_MIN_SONGS ? `Adicione pelo menos ${SHOW_MIN_SONGS} músicas.` : null
}

/** Músicas do cantor que ainda não estão no show. */
export function songsOfSinger(sources: readonly PreviewCatalogSource[], singerId: string, chosen: readonly string[]): SetListSong[] {
  if (!singerId) return []
  return sources.filter((s) => s.channelId === singerId).flatMap((s) => s.tracks.filter((t) => !chosen.includes(t.id)).map((t) => ({ projectId: s.id, trackId: t.id, name: t.name, duration: t.duration })))
}

export type CatalogCard =
  | { kind: 'clip'; preview: PreviewCatalogItem }
  | { kind: 'show'; view: PreviewShowView; previews: PreviewCatalogItem[]; updatedAt: string }

/** As músicas de um show viram um cartão, no lugar da primeira delas. */
export function groupShows(previews: readonly PreviewCatalogItem[], shows: readonly PreviewShowView[]): CatalogCard[] {
  const byId = new Map(shows.map((v) => [v.show.id, v])), done = new Set<string>()
  return previews.flatMap((preview): CatalogCard[] => {
    const view = preview.showId ? byId.get(preview.showId) : undefined
    if (!view) return [{ kind: 'clip', preview }]
    if (done.has(view.show.id)) return []
    done.add(view.show.id)
    const songs = previews.filter((p) => p.showId === view.show.id)
    return [{ kind: 'show', view, previews: songs, updatedAt: songs.map((p) => p.updatedAt).sort().at(-1)! }]
  })
}

export function showCardProgress(view: PreviewShowView): string {
  const ready = view.songs.filter((s) => s.state === 'ready').length
  if (view.show.editorProjectId && view.canAssemble) return 'Montado no Editor'
  return ready ? `${ready} de ${view.songs.length} músicas prontas` : 'Em criação'
}

export const showWorking = ({ show }: PreviewShowView): boolean => show.images === 'running' || show.videos.status === 'running' || show.proof?.status === 'running'
