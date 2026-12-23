import type { AtlasMcpToolDescriptor } from '../../../shared/aiStudio/contracts'
import { classifyKnownOperation, type CostClassification } from '../../../shared/costPolicy'

/** The scope of these operations is established by the dedicated main-process service,
 * never an unrestricted tools/call grant. This is the single list used for context and inventory. */
export const NEURAL_PROJECT_READ_TOOLS = ['get_project', 'get_timeline', 'get_visual_dependency_graph'] as const
export type NeuralProjectReadTool = typeof NEURAL_PROJECT_READ_TOOLS[number]

/** Narrow candidate operations, not permission to submit arbitrary timeline_apply_patch. */
export const NEURAL_TIMELINE_REVIEW_TOOL = 'timeline_apply_patch'

/** The negative flag of a mutation is not positive financial evidence. Match the
 * existing action broker's canonical registry and include explicit paid/read evidence. */
export function neuralDescriptorCost(d: AtlasMcpToolDescriptor): CostClassification {
  return classifyKnownOperation(d.name, d.paidExternal === true || d.readOnly === true
    ? [{ kind: 'paid_external_flag', operation: d.name, paidExternal: d.paidExternal, readOnly: d.readOnly }]
    : []).classification
}

export function isSafeNeuralReadDescriptor(d: AtlasMcpToolDescriptor): boolean {
  return d.readOnly === true && d.paidExternal === false && neuralDescriptorCost(d) === 'local_free'
}
