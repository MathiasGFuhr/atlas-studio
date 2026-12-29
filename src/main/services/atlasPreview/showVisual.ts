import type { PreviewAutomaticConfig, PreviewProject } from '../../../shared/atlasPreview/contracts'
import { SHOW_PRESENTATIONS, staleShowVisual, type PreviewShowView } from '../../../shared/atlasPreview/show'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { hasManualDirection, MANUAL_SONG, readPreviewPlan, replaceSharedReferences, startAutomaticPreview, startSharedAutomaticPreview } from './AtlasPreviewService'
import { askShowSongConcept } from './previewConceptService'
import { showView } from './PreviewShowService'
import { readShow, writeShow } from './PreviewShowStore'

/** Aprova a ideia do show: a primeira música cria o visual, e as outras entram na fila. */
export async function startShow(id: string, expected: number, config: PreviewAutomaticConfig, paid: boolean, consent: boolean): Promise<PreviewShowView> {
  const show = readShow(id)
  if (config.autoPresentation || !SHOW_PRESENTATIONS.some((p) => p === config.presentation)) throw new Error('Este tipo não funciona em show com várias músicas.')
  await startAutomaticPreview(show.leadId, expected, { ...config, secondaryChannelId: show.secondaryChannelId, formation: show.secondaryChannelId ? 'duo' : 'solo' }, paid, consent, true)
  // Relê: a ordem pode ter mudado enquanto a produção começava.
  const now = readShow(id)
  return showView(writeShow({ ...now, images: 'running', directedOrder: [...now.songs] }))
}

/** O visual está pronto depois da conferência das referências, quando as cenas da principal começam. */
export const showVisualReady = (lead: PreviewProject): boolean =>
  Boolean(lead.automation && (lead.automation.phase === 'frames' || lead.automation.status === 'review') && lead.automation.references.every((j) => j.status === 'ready' && j.referenceId))

const readyLead = (leadId: string) => {
  const lead = readPreviewPlan(leadId)
  if (!showVisualReady(lead)) throw new Error('O visual da primeira música ainda não está pronto.')
  return lead
}

export async function startShowSong(showId: string, previewId: string, deps: NeuralChatRuntimeDeps): Promise<PreviewProject | null> {
  const show = readShow(showId)
  if (!show.songs.includes(previewId) || previewId === show.leadId) throw new Error('Música não encontrada neste show.')
  if (hasManualDirection(readPreviewPlan(previewId))) throw new Error(MANUAL_SONG)
  const config = await askShowSongConcept(previewId, readyLead(show.leadId).automation!.config, deps)
  // A pessoa pausou enquanto a IA escrevia.
  if (readShow(showId).images !== 'running') return null
  // Relê a principal: o visual pode ter mudado enquanto a IA escrevia.
  return startSharedAutomaticPreview(previewId, readyLead(show.leadId), config)
}

export function applyShowVisual(showId: string, previewId: string): PreviewProject {
  const lead = readyLead(readShow(showId).leadId)
  return replaceSharedReferences(previewId, lead, staleShowVisual(lead, readPreviewPlan(previewId)))
}
