import type { NeuralActionAccess, NeuralActionProject, NeuralLockActionView } from '../../../shared/neural/contracts'

export function neuralActionScopeKey(project: Pick<NeuralActionProject, 'projectId' | 'editorProjectId'>): string {
  return JSON.stringify([project.projectId, project.editorProjectId])
}

export function actionMatchesProject(
  plan: NeuralLockActionView, project: Pick<NeuralActionProject, 'projectId' | 'editorProjectId'>,
): boolean {
  return plan.projectId === project.projectId && plan.editorProjectId === project.editorProjectId
}

export function actionMatchesProposal(
  plan: NeuralLockActionView, project: NeuralActionProject, clipId: string, version: number, now: number,
): boolean {
  return actionMatchesProject(plan, project) &&
    plan.state === 'proposed' &&
    plan.clipId === clipId &&
    plan.expectedVersion === version &&
    Number.isSafeInteger(plan.expectedVersion) && plan.expectedVersion > 0 &&
    typeof plan.planId === 'string' && plan.planId.length > 0 &&
    /^[a-f0-9]{64}$/.test(plan.planHash) &&
    Number.isFinite(plan.createdAt) && Number.isFinite(plan.expiresAt) &&
    plan.expiresAt > plan.createdAt && plan.expiresAt > now &&
    plan.receipt === undefined
}

export function hasUnresolvedAction(history: NeuralLockActionView[]): boolean {
  return history.some(item => item.state === 'started' || item.state === 'uncertain' ||
    (item.state === 'succeeded' && !hasVerifiedActionReceipt(item)))
}

/** Renderer guards are UX defenses only; main owns permissions, version, plan hash and final confirmation. */
export function canProposeLockAction(
  access: NeuralActionAccess | null, history: NeuralLockActionView[] | null,
): boolean {
  return access?.available === true && access.enabled === true &&
    history !== null && !hasUnresolvedAction(history)
}

export function canConfirmLockAction(
  access: NeuralActionAccess | null, history: NeuralLockActionView[] | null,
  plan: NeuralLockActionView, project: NeuralActionProject, clipId: string, version: number, now: number,
): boolean {
  return canProposeLockAction(access, history) && actionMatchesProposal(plan, project, clipId, version, now)
}

export function hasVerifiedActionReceipt(plan: NeuralLockActionView): boolean {
  const receipt = plan.receipt
  return plan.state === 'succeeded' && !!receipt &&
    receipt.previousVersion === plan.expectedVersion &&
    receipt.newVersion === receipt.previousVersion + 1 &&
    typeof receipt.snapshotId === 'string' && receipt.snapshotId.length > 0 &&
    Number.isFinite(receipt.observedAt) &&
    (receipt.source === 'broker_response' || receipt.source === 'canonical_idempotency')
}

export function describeLockAction(plan: NeuralLockActionView): string {
  switch (plan.state) {
    case 'proposed': return 'Proposta sem efeito na timeline'
    case 'approved': return 'Aprovada — sem despacho comprovado'
    case 'started': return 'Iniciada — resultado não confirmado'
    case 'uncertain': return 'Resultado incerto — não reenviar'
    case 'succeeded': return hasVerifiedActionReceipt(plan) ? ((plan.actions?.length ?? 0) > 1 || plan.action && plan.action.op !== 'set_clip_lock' ? 'Alteração observada' : 'Bloqueio observado') : 'Resultado sem recibo válido'
  }
}
