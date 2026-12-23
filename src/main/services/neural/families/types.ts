import type { NeuralProductionAction, NeuralProductionEvidence, NeuralProductionOption, NeuralProductionPreview,
  NeuralProductionScope, NeuralProductionStatusLine } from '../../../../shared/neural/productionActions'

/** Throw ONLY when it is proven that no local or external effect started (for example,
 * a check that failed before calling the canonical service). Anything else is uncertain. */
export class NeuralNoEffectError extends Error {
  constructor(message: string) { super(message); this.name = 'NeuralNoEffectError' }
}
export type NeuralReconcileOutcome = 'completed' | 'failed' | 'pending' | 'unknown'
type AnyAction = { kind: string }
/** One main-process module per area. Families call existing canonical services; they never
 * receive raw tool names, paths, credentials or prices from the renderer or from a model. */
export interface NeuralActionFamily<A extends AnyAction = NeuralProductionAction> {
  id: string
  label: string
  kinds: readonly A['kind'][]
  /** Pure read. Fingerprint must cover every fact the person is approving. */
  preview(scope: NeuralProductionScope, action: A): Promise<NeuralProductionPreview>
  /** Must recompute the fingerprint and await assertCurrent() immediately before the effect. */
  dispatch(scope: NeuralProductionScope, action: A, fingerprint: string, requestId: string,
    assertCurrent: () => Promise<void>): Promise<NeuralProductionEvidence>
  /** Read canonical evidence only; never resubmit. */
  reconcile(scope: NeuralProductionScope, action: A, evidenceId: string): Promise<NeuralReconcileOutcome>
  /** After a lost receipt/restart: look for canonical evidence of this exact request. Never resubmit. */
  recover?(scope: NeuralProductionScope, action: A, requestId: string): Promise<NeuralProductionEvidence | null>
  options?(scope: NeuralProductionScope): Promise<NeuralProductionOption[]>
  status?(scope: NeuralProductionScope): Promise<NeuralProductionStatusLine[]>
}
