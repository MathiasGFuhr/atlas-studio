import type { NeuralProductionAction } from '../../../../shared/neural/productionActions'
import { publicationFamily, referenceFamily } from './base'
import { gpuFamily } from './gpu'
import { mediaFamily } from './media'
import { queueFamily } from './queue'
import { studioFamily } from './studio'
import type { NeuralActionFamily } from './types'

/** A family only ever receives kinds it declares; the registry test enforces a 1:1 mapping with the specs. */
export const NEURAL_ACTION_FAMILIES = [referenceFamily, mediaFamily, queueFamily, gpuFamily, publicationFamily,
  studioFamily] as unknown as readonly NeuralActionFamily[]
export function familyFor(action: Pick<NeuralProductionAction, 'kind'>): NeuralActionFamily {
  const family = NEURAL_ACTION_FAMILIES.find(f => (f.kinds as readonly string[]).includes(action.kind))
  if (!family) throw new Error('Operação de produção sem serviço responsável.')
  return family
}
