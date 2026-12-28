import type { ClipStates } from '@shared/projectClipState'
import { previewCatalogGroupKey } from './atlasPreviewCatalogGroups'

type ClipProject = { id: string; channelId?: string | null }

const query = (project: ClipProject) => 'cantor=' + encodeURIComponent(previewCatalogGroupKey(project.channelId))

/** `producao` mantém as abas do projeto enquanto o clipe está aberto. */
export function previewClipPath(project: ClipProject, previewId: string | null | undefined): string {
  const target = previewId ? 'preview=' + encodeURIComponent(previewId) : 'musica=' + encodeURIComponent(project.id)
  return `/atlas-preview?${query(project)}&${target}&producao=${encodeURIComponent(project.id)}`
}

export function liveClipPath(project: ClipProject): string {
  return `/live-director?${query(project)}&show=${encodeURIComponent(project.id)}`
}

/** Projeto Flow que só guarda os quadros de uma montagem: devolve a montagem dele. */
export function montageOfFlowProject(states: ClipStates, flowProjectId: string): { sourceProjectId: string; previewId: string } | null {
  const state = states[flowProjectId]
  return state?.montageOf && state.previewId ? { sourceProjectId: state.montageOf, previewId: state.previewId } : null
}
