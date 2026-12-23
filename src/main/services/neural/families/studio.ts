import { NEURAL_STUDIO_SPECS, type NeuralStudioAction } from '../../../../shared/neural/actions/studio'
import { parseNeuralProductionAction, type NeuralProductionPreview, type NeuralProductionScope } from '../../../../shared/neural/productionActions'
import { hasCanonicalResponse, hasReceipt, liveOrchestrator, REQUEST, refuse, studioContextNow, studioHash, verifyStudio,
  type StudioContext, type StudioHandler, type StudioPlan } from './studioContext'
import { EDITOR_HANDLERS, isExport, reconcileExport, recoverExport } from './studioEditor'
import { LIBRARY_HANDLERS } from './studioLibrary'
import { studioOptions, studioStatus } from './studioReads'
import { NeuralNoEffectError, type NeuralActionFamily } from './types'

const HANDLERS = { ...LIBRARY_HANDLERS, ...EDITOR_HANDLERS } as unknown as Record<NeuralStudioAction['kind'], StudioHandler<NeuralStudioAction['kind']>>
function checked(raw: unknown): NeuralStudioAction {
  const action = parseNeuralProductionAction(raw)
  return action && Object.prototype.hasOwnProperty.call(HANDLERS, action.kind) ? action as NeuralStudioAction : refuse('Ferramenta do Atlas não reconhecida.')
}
function prepare(ctx: StudioContext, action: NeuralStudioAction): { plan: StudioPlan; preview: NeuralProductionPreview } {
  const plan = HANDLERS[action.kind].prepare(ctx, action as never)
  if (plan.detail.length > 16 || plan.detail.join('\n').length > 8500) refuse('Texto longo demais para a revisão. Reduza o conteúdo.')
  return { plan, preview: { title: plan.title, detail: plan.detail,
    fingerprint: studioHash({ owner: ctx.scope.ownerUserId, project: ctx.project.id, channel: ctx.project.channelId, action, title: plan.title, detail: plan.detail, facts: plan.facts }) } }
}

export const studioFamily: NeuralActionFamily<NeuralStudioAction> = {
  id: 'studio', label: 'Ferramentas do Atlas', kinds: NEURAL_STUDIO_SPECS.map(s => s.kind),
  preview: async (scope, raw) => prepare(await verifyStudio(scope), checked(raw)).preview,
  async dispatch(rawScope: NeuralProductionScope, raw, fingerprint, requestId, assertCurrent) {
    const scope = { ownerUserId: rawScope.ownerUserId, projectId: rawScope.projectId }, action = checked(raw)
    // A receipt means this exact request already took effect: never "no effect", never a second run.
    if (hasReceipt(scope, action, requestId) || hasCanonicalResponse(scope, requestId)) refuse('Solicitação já executada. Consulte o histórico.')
    let plan: StudioPlan, orchestrator: Awaited<ReturnType<typeof liveOrchestrator>> | null = null
    try {
      if (!REQUEST.test(requestId)) refuse('Solicitação inválida.')
      await verifyStudio(scope)
      if (HANDLERS[action.kind].orchestrator) orchestrator = await liveOrchestrator()
      await assertCurrent()
      // From here to the first write there is no await: scope, state and fingerprint cannot change in between.
      const now = prepare(studioContextNow(scope), action)
      if (now.preview.fingerprint !== fingerprint) refuse('Os dados mudaram. Crie uma nova proposta.')
      plan = now.plan
    } catch (error) { throw new NeuralNoEffectError(error instanceof Error ? error.message : 'Ação recusada antes de começar.') }
    return plan.apply(requestId, orchestrator)
  },
  async reconcile(scope, raw, evidenceId) {
    const ctx = await verifyStudio(scope), action = checked(raw)
    if (isExport(action)) return reconcileExport(ctx, action, evidenceId)
    return hasReceipt(scope, action, evidenceId) ? 'completed' : 'unknown'
  },
  async recover(scope, raw, requestId) {
    const ctx = await verifyStudio(scope), action = checked(raw)
    if (isExport(action)) return recoverExport(ctx, action, requestId)
    // Local writes and their receipt are saved together; without the receipt the effect stays unproven.
    return hasReceipt(scope, action, requestId) || (action.kind === 'rollback_editor_timeline' && hasCanonicalResponse(scope, requestId))
      ? { kind: 'observed', evidenceId: requestId } : null
  },
  options: async scope => studioOptions(await verifyStudio(scope)),
  status: async scope => studioStatus(await verifyStudio(scope)),
}
