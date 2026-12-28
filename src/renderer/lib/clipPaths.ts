import type { ClipStates } from '@shared/projectClipState'
import { productionPath } from '@shared/productionCenter'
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

/** Tela inicial do projeto. Sem acesso ao clipe (restrito ao dono da estação), começa pelos cortes. */
export function projectHomePath(project: ClipProject, canMakeClip: boolean, states: ClipStates): string {
  if (!canMakeClip) return productionPath(project.id, 'cuts')
  const state = states[project.id]
  // Quem só tem um show no Live Director continua chegando nele.
  return state?.liveShow && !state.previewId ? liveClipPath(project) : previewClipPath(project, state?.previewId)
}

/** Projeto Flow que só guarda os quadros de uma montagem: devolve a montagem dele. */
export function montageOfFlowProject(states: ClipStates, flowProjectId: string): { sourceProjectId: string; previewId: string } | null {
  const state = states[flowProjectId]
  return state?.montageOf && state.previewId ? { sourceProjectId: state.montageOf, previewId: state.previewId } : null
}
