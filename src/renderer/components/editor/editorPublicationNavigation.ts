import { productionPath } from '@shared/productionCenter'
import type { EditorProject } from '@shared/editor/types'
import type { Project } from '@shared/types'

export type EditorPublicationNavApi = {
  projects: {
    get: (id: string) => Promise<Project | null>
  }
  editor: {
    ensurePublicationProject: (
      projectId: string,
      channelId?: string | null,
    ) => Promise<{
      editorProject: EditorProject
      musicProject: Project
      createdMusicProject: boolean
    }>
  }
}

export type EditorPublicationTargetResult =
  | {
      kind: 'navigate'
      path: string
      musicProjectId: string
      linked?: { musicProject: Project; editorProject: EditorProject }
    }
  | { kind: 'needs_singer' }

/**
 * Resolve o destino da aba completa de Publicação (`/musica/projetos/:id?aba=publication`)
 * a partir de uma montagem aberta no Editor:
 * 1) Reaproveita o projeto musical já vinculado ou herdado da rota (`?producao=`).
 * 2) Sem projeto musical mas com cantor definido, cria/vincula automaticamente sem duplicar.
 * 3) Sem projeto musical e sem cantor, pede que o usuário escolha o cantor.
 */
export async function resolveEditorPublicationTarget(input: {
  api: EditorPublicationNavApi
  editorProjectId: string
  musicProjectId?: string | null
  routeProductionId?: string | null
  channelId?: string | null
}): Promise<EditorPublicationTargetResult> {
  const candidates = [input.musicProjectId?.trim(), input.routeProductionId?.trim()].filter(
    (id, index, list): id is string => Boolean(id) && list.indexOf(id) === index,
  )

  for (const candidateId of candidates) {
    const existing = await input.api.projects.get(candidateId)
    if (existing && existing.workspace !== 'flow') {
      return {
        kind: 'navigate',
        path: productionPath(existing.id, 'publication'),
        musicProjectId: existing.id,
      }
    }
  }

  const effectiveChannelId = input.channelId?.trim() || null
  if (!effectiveChannelId) {
    return { kind: 'needs_singer' }
  }

  const linked = await input.api.editor.ensurePublicationProject(
    input.editorProjectId,
    effectiveChannelId,
  )
  return {
    kind: 'navigate',
    path: productionPath(linked.musicProject.id, 'publication'),
    musicProjectId: linked.musicProject.id,
    linked: {
      musicProject: linked.musicProject,
      editorProject: linked.editorProject,
    },
  }
}
