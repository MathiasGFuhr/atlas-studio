/** Typed production surface. No raw handler names, paths, credentials, provider
 * selection or generic external execution. Each family declares its own strict specs. */
import { NEURAL_BASE_SPECS, type NeuralBaseAction } from './actions/base'
import type { NeuralActionLane, NeuralActionRecord, NeuralActionSpec } from './actions/common'
import { NEURAL_GPU_SPECS, type NeuralGpuAction } from './actions/gpu'
import { NEURAL_MEDIA_SPECS, type NeuralMediaAction } from './actions/media'
import { NEURAL_QUEUE_SPECS, type NeuralQueueAction } from './actions/queue'
import { NEURAL_STUDIO_SPECS, type NeuralStudioAction } from './actions/studio'
export { isNeuralProductionId } from './actions/common'

export type NeuralProductionScope = { ownerUserId: string; projectId: string }
export type NeuralProductionAction = NeuralBaseAction | NeuralMediaAction | NeuralQueueAction | NeuralGpuAction |
  NeuralStudioAction
export type NeuralProductionStatusLine = { label: string; value: string }
export type NeuralProductionOption = { action: NeuralProductionAction; label: string; detail: string }
export type NeuralProductionPreview = { title: string; detail: string[]; fingerprint: string }
export type NeuralProductionEvidence = { kind: 'submitted' | 'observed'; evidenceId: string }
/** rejected: proven no effect. closed: the owner closed an unproven result; never means success. */
export type NeuralProductionState = 'proposed' | 'started' | 'uncertain' | 'submitted' | 'observed' | 'completed' | 'failed' | 'rejected' | 'closed'
export type NeuralProductionPlanView = {
  id: string; hash: string; projectId: string; actionKind: NeuralProductionAction['kind']; lane: NeuralActionLane;
  title: string; detail: string[]; createdAt: number; expiresAt: number; state: NeuralProductionState;
  evidence?: NeuralProductionEvidence
}
export type NeuralProductionProject = { projectId: string; label: string }
export type NeuralProductionProjectQuery = { expectedAccountId: string; projectId: string }
export type NeuralProductionSection = { name: string; label: string; lines: NeuralProductionStatusLine[]; available: boolean }
export type NeuralProductionWorkspace = {
  projectId: string
  sections: NeuralProductionSection[]
  options: NeuralProductionOption[]
  history: NeuralProductionPlanView[]
  historyAvailable: boolean
}
export type NeuralProductionProposeInput = NeuralProductionProjectQuery & { action: NeuralProductionAction }
export type NeuralProductionConfirmInput = NeuralProductionProjectQuery & { planId: string; planHash: string }
export type NeuralProductionReconcileInput = NeuralProductionProjectQuery & { planId: string }

export const NEURAL_ACTION_SPECS = [...NEURAL_BASE_SPECS, ...NEURAL_MEDIA_SPECS, ...NEURAL_QUEUE_SPECS,
  ...NEURAL_GPU_SPECS, ...NEURAL_STUDIO_SPECS] as unknown as readonly NeuralActionSpec<NeuralProductionAction>[]
const byKind = new Map<string, NeuralActionSpec<NeuralProductionAction>>(NEURAL_ACTION_SPECS.map(s => [s.kind, s]))
export function neuralActionSpec(kind: unknown): NeuralActionSpec<NeuralProductionAction> | null {
  return typeof kind === 'string' ? byKind.get(kind) ?? null : null
}
export function neuralActionLane(action: Pick<NeuralProductionAction, 'kind'>): NeuralActionLane {
  const spec = neuralActionSpec(action.kind)
  if (!spec) throw new Error('Operação de produção não reconhecida.')
  return spec.lane
}
export function parseNeuralProductionAction(value: unknown): NeuralProductionAction | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const x = value as NeuralActionRecord
  return neuralActionSpec(x.kind)?.parse(x) ?? null
}
/** States which still hold the lane: their real outcome is not proven. */
export const NEURAL_FENCED_STATES: readonly NeuralProductionState[] = ['started', 'uncertain', 'submitted']
