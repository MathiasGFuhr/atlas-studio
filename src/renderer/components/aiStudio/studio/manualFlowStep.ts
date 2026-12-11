export type ManualFlowStep = 'references' | 'scenes'

/** Passo onde o usuário tem trabalho agora: referências até todas aprovadas, depois as cenas. */
export function resolveManualFlowStartStep(input: { approvedRefs: number; totalRefs: number; totalScenes: number }): ManualFlowStep {
  if (input.totalScenes > 0) return 'scenes'
  return input.totalRefs > 0 && input.approvedRefs < input.totalRefs ? 'references' : 'scenes'
}
