import type { AtlasApi } from '../../../preload/index'
import type { ProductionPublicationDraft } from '@shared/productionCenter'
import { parseDateKey } from '@shared/channelVideos'

type PublicationApi = {
  projects: Pick<AtlasApi['projects'], 'get' | 'productionMutate'>
  videos: Pick<AtlasApi['videos'], 'create' | 'update' | 'setThumbnail'>
}

/** Save the project draft and its one main calendar entry, never a Short or a new music project. */
export async function saveProjectPublication(
  api: PublicationApi,
  projectId: string,
  draft: ProductionPublicationDraft,
  scheduledDate: string,
  onCalendarChanged: () => void,
) {
  if (!draft.title.trim()) throw new Error('Informe o título do vídeo.')
  if (!parseDateKey(scheduledDate)) throw new Error('Escolha uma data válida para a publicação.')

  // Read the persisted link, not an older renderer prop. This also makes retries safe
  // when a previous save created the entry but copying the thumbnail failed.
  const project = await api.projects.get(projectId)
  if (!project) throw new Error('Projeto não encontrado.')
  if (!project.scheduledVideoId && !project.channelId) {
    throw new Error('Vincule um cantor ao projeto antes de agendar.')
  }

  const snapshot = await api.projects.productionMutate(projectId, { kind: 'save_publication', publication: draft })
  const thumbnail = snapshot.data.artworks.find(
    a => a.kind === 'thumbnail' && a.id === snapshot.data.primaryThumbnailId,
  )
  if (thumbnail && !thumbnail.exists) throw new Error('A thumbnail principal não foi encontrada. Importe outra imagem antes de salvar no calendário.')

  const fields = { title: draft.title.trim(), description: draft.description, scheduledDate }
  const video = project.scheduledVideoId
    ? await api.videos.update(project.scheduledVideoId, fields)
    : await api.videos.create({
        ...fields,
        channelId: project.channelId!,
        projectId,
        projectFolderPath: project.projectFolderPath,
        publicationKind: 'video',
        status: 'agendando',
      })
  if (!video) throw new Error('Publicação não encontrada. Atualize o projeto e tente novamente.')

  // The calendar has been saved even if an image-copy failure follows. Refresh the
  // project link in either case, so the next attempt cannot create a second entry.
  try {
    if (thumbnail) {
      const updated = await api.videos.setThumbnail(video.id, thumbnail.filePath)
      if (!updated) throw new Error('Publicação não encontrada.')
    }
  } catch (error) {
    throw new Error('A data e os textos foram salvos no calendário, mas não foi possível aplicar a thumbnail. Tente salvar novamente.', { cause: error })
  } finally {
    onCalendarChanged()
  }
  return snapshot
}
