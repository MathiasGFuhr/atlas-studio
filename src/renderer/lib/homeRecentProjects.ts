import type { Project } from '@shared/types'

export type HomeRecentProject = {
  id: string
  name: string
  href: string
  cover: string | null
  channel: string | null
  detail: string
  updatedAt: string
}

/** Só projetos musicais: os projetos do Atlas Flow são internos e não aparecem para o usuário. */
export function buildHomeRecentProjects(music: Project[]): HomeRecentProject[] {
  return music
    .filter((project) => project.workspace !== 'flow')
    .map((project) => {
      const tracks = project.trackCount ?? 0
      return {
        id: project.id,
        name: project.name,
        href: `/musica/projetos/${encodeURIComponent(project.id)}`,
        cover: project.scheduledVideoThumbnailDataUrl || null,
        channel: project.channelName ?? null,
        detail: `${tracks} ${tracks === 1 ? 'faixa' : 'faixas'}`,
        updatedAt: project.updatedAt,
      }
    })
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name, 'pt-BR'))
}
