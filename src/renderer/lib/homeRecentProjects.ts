import type { FlowProjectCardSummary } from '@shared/flowVideo'
import type { ClipStates } from '@shared/projectClipState'
import type { Project } from '@shared/types'
import { MUSIC_FLOW_STUDIO_PATH } from '@shared/workspaceCapabilities'
import { atlasFlowMediaUrl } from '../components/flow/flowDesignHelpers'
import { montageOfFlowProject, previewClipPath } from './clipPaths'

export type HomeRecentProject = {
  id: string
  name: string
  kind: 'flow' | 'music'
  href: string
  cover: string | null
  channel: string | null
  detail: string
  updatedAt: string
  state: { label: string; tone: 'neutral' | 'success' | 'attention' | 'active' | 'danger' } | null
}

function quantity(count: number, singular: string, plural: string) {
  return `${count} ${count === 1 ? singular : plural}`
}

export function buildHomeRecentProjects(music: Project[], flow: FlowProjectCardSummary[], clips: ClipStates = {}): HomeRecentProject[] {
  const flowOnly = flow.filter((project) => project.workspace === 'flow')
  const flowIds = new Set(flowOnly.map((project) => project.projectId))
  const flowCards: HomeRecentProject[] = flowOnly.map((project) => {
    const state: HomeRecentProject['state'] =
      project.flowStatus === 'paused' || project.activeBatchStatus === 'paused'
        ? { label: 'Pausado', tone: 'attention' }
        : project.activeBatchStatus === 'running'
          ? { label: 'Em geração', tone: 'active' }
          : project.activeBatchStatus === 'waiting_approval'
            ? { label: 'Em aprovação', tone: 'attention' }
            : project.activeBatchStatus === 'failed'
              ? { label: 'Atenção', tone: 'danger' }
              : project.activeBatchStatus === 'completed'
                ? { label: 'Lote concluído', tone: 'success' }
                : null
    // Projeto que só guarda os quadros de um clipe abre a montagem, não o estúdio do Flow.
    const montage = montageOfFlowProject(clips, project.projectId)
    return {
      id: project.projectId,
      kind: 'flow',
      name: project.name,
      href: montage
        ? previewClipPath({ id: montage.sourceProjectId, channelId: music.find((item) => item.id === montage.sourceProjectId)?.channelId }, montage.previewId)
        : `${MUSIC_FLOW_STUDIO_PATH}?projeto=${encodeURIComponent(project.projectId)}`,
      cover: project.coverDataUrl || atlasFlowMediaUrl(project.coverImagePath, 360),
      channel: project.channelName,
      detail: [
        quantity(project.sceneCount, 'cena', 'cenas'),
        quantity(project.imageCount, 'imagem', 'imagens'),
        quantity(project.videoCount, 'vídeo', 'vídeos'),
      ].join(' · '),
      updatedAt: project.updatedAt,
      state,
    }
  })
  const musicCards: HomeRecentProject[] = music
    .filter((project) => project.workspace !== 'flow' && !flowIds.has(project.id))
    .map((project) => ({
      id: project.id,
      kind: 'music',
      name: project.name,
      href: `/musica/projetos/${encodeURIComponent(project.id)}`,
      cover: project.scheduledVideoThumbnailDataUrl || null,
      channel: project.channelName ?? null,
      detail: quantity(project.trackCount ?? 0, 'faixa', 'faixas'),
      updatedAt: project.updatedAt,
      state: null,
    }))
  return [...flowCards, ...musicCards].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.name.localeCompare(b.name, 'pt-BR'))
}
