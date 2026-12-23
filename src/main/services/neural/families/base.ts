import type { NeuralBaseAction } from '../../../../shared/neural/actions/base'
import { dispatchNeuralGeneration, listNeuralGenerationOptions, previewNeuralGeneration, readNeuralGenerationStatus, reconcileNeuralGeneration } from '../NeuralGenerationTools'
import { dispatchNeuralPublication, listNeuralPublicationOptions, previewNeuralPublication, readNeuralPublicationStatus } from '../NeuralPublicationTools'
import type { NeuralActionFamily } from './types'

type Reference = Extract<NeuralBaseAction, { kind: 'generate_flow_reference' }>
type Publication = Exclude<NeuralBaseAction, Reference>
export const referenceFamily: NeuralActionFamily<Reference> = {
  id: 'generation', label: 'Geração de mídia', kinds: ['generate_flow_reference'],
  preview: previewNeuralGeneration, dispatch: dispatchNeuralGeneration, reconcile: reconcileNeuralGeneration,
  options: listNeuralGenerationOptions, status: readNeuralGenerationStatus,
}
export const publicationFamily: NeuralActionFamily<Publication> = {
  id: 'publication', label: 'Publicação', kinds: ['save_publication_draft', 'schedule_video', 'schedule_short'],
  preview: async (s, a) => previewNeuralPublication(s, a),
  dispatch: dispatchNeuralPublication,
  reconcile: async () => 'unknown',
  options: async s => listNeuralPublicationOptions(s),
  status: async s => readNeuralPublicationStatus(s),
}
