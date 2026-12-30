import type { AtlasApi } from '../../preload/index'
import type { ChannelVideo } from '@shared/types'
import { todayDateKey } from '@shared/channelVideos'

export type MarkProjectPublishedApi = {
  projects: {
    get: AtlasApi['projects']['get']
    productionGet?: (id: string) => Promise<{
      data?: {
        publication?: {
          title?: string
          description?: string
        }
      }
    } | null>
  }
  videos: Pick<AtlasApi['videos'], 'create' | 'update'>
}

/**
 * Marca um projeto musical como publicado no calendário oficial do canal.
 * Atualiza a entrada existente quando já há publicação vinculada, ou cria uma nova
 * entrada publicada hoje aproveitando título/descrição da aba Publicação e a thumb principal.
 */
export async function markProjectPublished(
  api: MarkProjectPublishedApi,
  projectId: string,
  onChanged: () => void,
  now = new Date(),
): Promise<ChannelVideo | null> {
  const project = await api.projects.get(projectId)
  if (!project) throw new Error('Projeto não encontrado.')

  if (project.scheduledVideoId && project.scheduledVideoStatus === 'publicado') {
    onChanged()
    return null
  }

  if (project.scheduledVideoId) {
    const updated = await api.videos.update(project.scheduledVideoId, { status: 'publicado' })
    if (!updated) throw new Error('Publicação não encontrada. Atualize o projeto e tente novamente.')
    onChanged()
    return updated
  }

  if (!project.channelId) {
    throw new Error('Vincule um cantor ao projeto antes de marcar como publicado.')
  }

  let draftTitle = ''
  let draftDescription = ''
  if (typeof api.projects.productionGet === 'function') {
    try {
      const snapshot = await api.projects.productionGet(projectId)
      draftTitle = snapshot?.data?.publication?.title?.trim() ?? ''
      draftDescription = snapshot?.data?.publication?.description ?? ''
    } catch {
      // A leitura do rascunho é auxiliar; nome e descrição do projeto continuam válidos.
    }
  }

  const title = draftTitle || project.name.trim() || 'Sem título'
  const description = draftDescription.trim() ? draftDescription : project.description
  const video = await api.videos.create({
    channelId: project.channelId,
    projectId: project.id,
    projectFolderPath: project.projectFolderPath,
    publicationKind: 'video',
    title,
    description,
    scheduledDate: todayDateKey(now),
    status: 'publicado',
  })
  onChanged()
  return video
}
