import { parseNeuralEditorAction, parseNeuralEditorOperations, neuralEditorOperationsReason, type NeuralEditorAction } from '../../../shared/neural/editorActions'
import { createHash, randomUUID } from 'node:crypto'
import type { ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import type { CostClassification } from '../../../shared/costPolicy'
import type { NeuralExternalEvidence } from './NeuralContinuityExternalEvidence'

// Internal main-process boundary. Never expose these host dependencies to the renderer or LLM.
// One atomic list of exact allowlisted local operations from the real MCP contract.
export interface NeuralActionScope {
  ownerUserId: string
  projectId: string
  editorProjectId: string
}

export interface NeuralTimelineLockInput {
  projectId: string
  editorProjectId: string
  requestId: string
  expectedVersion: number
  reason: string
  operations: [NeuralEditorAction, ...NeuralEditorAction[]]
}

export interface NeuralActionPlan {
  id: string
  scope: NeuralActionScope
  operation: 'timeline_apply_patch'
  actionConsentId: string
  input: NeuralTimelineLockInput
  createdAt: number
  expiresAt: number
  hash: string
}

type State = 'proposed' | 'approved' | 'started' | 'uncertain' | 'succeeded'
export interface NeuralActionReceipt {
  planId: string
  planHash: string
  requestId: string
  observedAt: number
  source: 'broker_response' | 'canonical_idempotency'
  previousVersion: number
  newVersion: number
  snapshotId: string
  hash: string
}

export interface NeuralActionRecord {
  revision: number
  state: State
  plan: NeuralActionPlan
  receipt?: NeuralActionReceipt
}

/** No new task queue: the host must supply an atomic, crash-durable compare-and-swap
 * journal for plan admission metadata. Do not implement this with renderer state or
 * asynchronous-only flush. A true return means the new record is already durable. */
export interface NeuralActionJournal {
  create(record: NeuralActionRecord): Promise<boolean>
  read(id: string): Promise<NeuralActionRecord | null>
  compareAndSwap(id: string, expectedRevision: number, next: NeuralActionRecord): Promise<boolean>
}

/** These methods must be constructed in Electron main from existing policy/ownership,
 * broker and repositories. The authorization is explicit UI consent, NOT model output. */
export interface NeuralLocalActionHost {
  /** Returns generation of the separate explicit actions opt-in; rotated on each re-enable. */
  assertAllowed(scope: NeuralActionScope): Promise<string>
  classify(operation: string): CostClassification
  /** Reads the authoritative timeline and tests the operations in order, each one over the result of the previous. */
  inspectOperations(scope: NeuralActionScope, operations: readonly NeuralEditorAction[]): Promise<{ version: number; applicable: boolean } | null>
  assertExplicitConsent(scope: NeuralActionScope, planHash: string, confirmationId: string): Promise<void>
  dispatch(scope: NeuralActionScope, input: NeuralTimelineLockInput, expectedConsentId: string, expiresAt: number): Promise<ToolResultEnvelope>
  /** Read-only, owner/project-scoped, exact requestId AND operation lookup.
   * Missing/mismatched/incomplete response is not evidence that no action occurred. */
  lookupCanonical(scope: NeuralActionScope, input: NeuralTimelineLockInput, expectedConsentId: string): Promise<ToolResultEnvelope | null>
}

const TTL_MS = 5 * 60_000
const hash = (value: object) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validId = (id: unknown): id is string =>
  typeof id === 'string' && id.length >= 1 && id.length <= 160 && id === id.trim() && !/[\x00-\x1f\x7f]/.test(id)
function fail(message: string): never { throw new Error(message) }
function validScope(scope: NeuralActionScope) {
  return validId(scope.ownerUserId) && validId(scope.projectId) && validId(scope.editorProjectId)
}
function sameScope(a: NeuralActionScope, b: NeuralActionScope) {
  return a.ownerUserId === b.ownerUserId && a.projectId === b.projectId && a.editorProjectId === b.editorProjectId
}
function canonicalScope(scope: NeuralActionScope): NeuralActionScope {
  if (!validScope(scope)) fail('invalid_scope')
  return { ownerUserId: scope.ownerUserId, projectId: scope.projectId, editorProjectId: scope.editorProjectId }
}
function normalizedPayload(input: NeuralTimelineLockInput) {
  const { projectId, editorProjectId, expectedVersion, reason } = input
  const operations = parseNeuralEditorOperations(input.operations) ?? fail('invalid_action')
  return { projectId, editorProjectId, expectedVersion, operations, reason }
}
// Mirrors AtlasToolsExecutor.handleTimelineApplyPatch payloadHash (v2.0.117).
// A future schema change must result in uncertain, never a false success receipt.
export function canonicalTimelinePayloadHash(input: NeuralTimelineLockInput): string {
  return hash(normalizedPayload(input))
}
function planHash(plan: Omit<NeuralActionPlan, 'hash'>): string {
  return hash({ schemaVersion: 1, id: plan.id, scope: canonicalScope(plan.scope), operation: plan.operation,
    actionConsentId: plan.actionConsentId, requestId: plan.input.requestId, payload: normalizedPayload(plan.input),
    createdAt: plan.createdAt, expiresAt: plan.expiresAt })
}
function receiptHash(r: Omit<NeuralActionReceipt, 'hash'>): string {
  return hash({ schemaVersion: 1, planId: r.planId, planHash: r.planHash, requestId: r.requestId,
    observedAt: r.observedAt, source: r.source, previousVersion: r.previousVersion, newVersion: r.newVersion,
    snapshotId: r.snapshotId })
}
function exactKeys(value: object, keys: string[]): boolean {
  const actual = Object.keys(value).sort()
  return actual.length === keys.length && actual.every((v, i) => v === [...keys].sort()[i])
}
function assertPlan(plan: NeuralActionPlan): void {
  const input = plan.input
  const operations = parseNeuralEditorOperations(input.operations)
  if (!validScope(plan.scope) || plan.operation !== 'timeline_apply_patch' ||
    !exactKeys(plan, ['id', 'scope', 'operation', 'actionConsentId', 'input', 'createdAt', 'expiresAt', 'hash']) ||
    !exactKeys(plan.scope, ['ownerUserId', 'projectId', 'editorProjectId']) ||
    !validId(plan.id) || !validId(plan.actionConsentId) || input.projectId !== plan.scope.projectId || input.editorProjectId !== plan.scope.editorProjectId ||
    input.requestId !== `neural-${plan.id}` || !operations || input.reason !== neuralEditorOperationsReason(operations) ||
    !Number.isSafeInteger(input.expectedVersion) || input.expectedVersion <= 0 ||
    !exactKeys(input, ['projectId', 'editorProjectId', 'requestId', 'expectedVersion', 'reason', 'operations']) ||
    !Number.isSafeInteger(plan.createdAt) || plan.expiresAt !== plan.createdAt + TTL_MS ||
    plan.hash !== planHash(plan)) fail('invalid_plan')
}
function assertRecord(record: NeuralActionRecord): void {
  assertPlan(record.plan)
  if (!Number.isSafeInteger(record.revision) || record.revision < 0 ||
    !['proposed', 'approved', 'started', 'uncertain', 'succeeded'].includes(record.state)) fail('invalid_record')
  const r = record.receipt
  if (record.state === 'succeeded') {
    if (!r || r.planId !== record.plan.id || r.planHash !== record.plan.hash ||
      r.requestId !== record.plan.input.requestId || r.hash !== receiptHash(r) ||
      r.previousVersion !== record.plan.input.expectedVersion || r.newVersion !== r.previousVersion + 1 ||
      !validId(r.snapshotId)) fail('invalid_receipt')
  } else if (r) fail('invalid_receipt_state')
}

function toReceipt(plan: NeuralActionPlan, result: ToolResultEnvelope | null, source: NeuralActionReceipt['source'], now: number): NeuralActionReceipt | null {
  const raw = result?.data
  if (result?.status !== 'ok' || result.requestId !== plan.input.requestId || !raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  if (data.editorProjectId !== plan.scope.editorProjectId || data.payloadHash !== canonicalTimelinePayloadHash(plan.input) ||
      data.previousVersion !== plan.input.expectedVersion || data.newVersion !== plan.input.expectedVersion + 1 ||
      !validId(data.snapshotId)) return null
  const body: Omit<NeuralActionReceipt, 'hash'> = {
    planId: plan.id, planHash: plan.hash, requestId: result.requestId,
    observedAt: now, source, previousVersion: plan.input.expectedVersion,
    newVersion: plan.input.expectedVersion + 1, snapshotId: data.snapshotId,
  }
  return { ...body, hash: receiptHash(body) }
}

export class NeuralActionPlanService {
  private readonly journal: NeuralActionJournal
  private readonly host: NeuralLocalActionHost
  private readonly now: () => number
  constructor(journal: NeuralActionJournal, host: NeuralLocalActionHost, now: () => number = Date.now) {
    this.journal = journal
    this.host = host
    this.now = now
  }

  private async assertLocal(scope: NeuralActionScope, expectedConsentId?: string): Promise<string> {
    const consentId = await this.host.assertAllowed(scope)
    if (!validId(consentId) || (expectedConsentId !== undefined && consentId !== expectedConsentId)) fail('action_consent_changed')
    if (this.host.classify('timeline_apply_patch') !== 'local_free') fail('cost_not_proven_local')
    return consentId
  }

  private async load(scope: NeuralActionScope, id: string, currentGenerationRequired = true): Promise<NeuralActionRecord> {
    const bound = canonicalScope(scope)
    const consentId = await this.host.assertAllowed(bound)
    if (!validId(id)) fail('plan_unavailable')
    const record = await this.journal.read(id)
    if (!record || !sameScope(record.plan.scope, bound)) fail('plan_unavailable')
    assertRecord(record)
    if (currentGenerationRequired && record.plan.actionConsentId !== consentId) fail('action_consent_changed')
    return structuredClone(record)
  }

  private async transition(record: NeuralActionRecord, state: State, receipt?: NeuralActionReceipt): Promise<NeuralActionRecord> {
    const next: NeuralActionRecord = { revision: record.revision + 1, state, plan: record.plan, ...(receipt ? { receipt } : {}) }
    if (!await this.journal.compareAndSwap(record.plan.id, record.revision, structuredClone(next))) fail('concurrent_transition')
    return structuredClone(next)
  }

  async proposeLock(scope: NeuralActionScope, clipId: string, expectedVersion?: number): Promise<NeuralActionPlan> {
    if (!validId(clipId)) fail('invalid_clip')
    return this.proposeAction(scope, { op: 'set_clip_lock', clipId, locked: true }, expectedVersion)
  }

  async proposeAction(scope: NeuralActionScope, requestedAction: NeuralEditorAction, expectedVersion?: number): Promise<NeuralActionPlan> {
    return this.proposeOperations(scope, [parseNeuralEditorAction(requestedAction) ?? fail('invalid_action')], expectedVersion)
  }

  /** Several operations are still one plan: one hash, one confirmation, one dispatch and one snapshot to undo. */
  async proposeOperations(scope: NeuralActionScope, requested: readonly NeuralEditorAction[], expectedVersion?: number): Promise<NeuralActionPlan> {
    const bound = canonicalScope(scope)
    const operations = parseNeuralEditorOperations(requested) ?? fail('invalid_action')
    const actionConsentId = await this.assertLocal(bound)
    const current = await this.host.inspectOperations(bound, operations)
    if (!current || current.applicable !== true ||
      !Number.isSafeInteger(current.version) || current.version <= 0) fail('clip_unavailable_or_already_locked')
    if (expectedVersion !== undefined && current.version !== expectedVersion) fail('stale_plan')
    const id = randomUUID()
    const createdAt = this.now()
    const input: NeuralTimelineLockInput = {
      projectId: bound.projectId, editorProjectId: bound.editorProjectId, requestId: `neural-${id}`,
      expectedVersion: current.version, reason: neuralEditorOperationsReason(operations), operations,
    }
    await this.assertLocal(bound, actionConsentId)
    const body: Omit<NeuralActionPlan, 'hash'> = { id, scope: bound, operation: 'timeline_apply_patch', actionConsentId, input, createdAt, expiresAt: createdAt + TTL_MS }
    const plan = { ...body, hash: planHash(body) }
    assertPlan(plan)
    if (!await this.journal.create({ revision: 0, state: 'proposed', plan: structuredClone(plan) })) fail('plan_not_persisted')
    return structuredClone(plan)
  }

  // Native main dialog needs to project an exact journal-backed plan; never
  // accept renderer-provided operation, clip, expected revision or payload.
  async readForApproval(scope: NeuralActionScope, id: string): Promise<NeuralActionRecord> {
    return this.load(scope, id)
  }

  async approve(scope: NeuralActionScope, id: string, viewedHash: string, confirmationId: string): Promise<NeuralActionRecord> {
    const record = await this.load(scope, id)
    if (record.state !== 'proposed' || viewedHash !== record.plan.hash || !validId(confirmationId)) fail('invalid_approval')
    await this.assertLocal(record.plan.scope, record.plan.actionConsentId)
    if (this.now() >= record.plan.expiresAt) fail('expired')
    await this.host.assertExplicitConsent(record.plan.scope, record.plan.hash, confirmationId)
    await this.assertLocal(record.plan.scope, record.plan.actionConsentId)
    if (this.now() >= record.plan.expiresAt) fail('expired')
    return this.transition(record, 'approved')
  }

  async execute(scope: NeuralActionScope, id: string, approvedHash: string): Promise<NeuralActionRecord> {
    const record = await this.load(scope, id)
    if (approvedHash !== record.plan.hash) fail('invalid_plan_hash')
    if (record.state === 'succeeded' || record.state === 'uncertain' || record.state === 'started') return record
    if (record.state !== 'approved') fail('approval_required')
    const { plan } = record
    await this.assertLocal(plan.scope, plan.actionConsentId)
    if (this.now() >= plan.expiresAt) fail('expired')
    const current = await this.host.inspectOperations(plan.scope, plan.input.operations)
    if (!current || current.version !== plan.input.expectedVersion || current.applicable !== true) fail('stale_plan')
    if (this.now() >= plan.expiresAt) fail('expired')
    const started = await this.transition(record, 'started') // durable BEFORE dispatch
    let receipt: NeuralActionReceipt | null = null
    try {
      await this.assertLocal(plan.scope, plan.actionConsentId)
      if (this.now() >= plan.expiresAt) fail('expired')
      const result = await this.host.dispatch(plan.scope, structuredClone(plan.input), plan.actionConsentId, plan.expiresAt)
      receipt = toReceipt(plan, result, 'broker_response', this.now())
    } catch {
      // May have mutated already. No retry or fallback, even after restart.
    }
    return this.transition(started, receipt ? 'succeeded' : 'uncertain', receipt ?? undefined)
  }

  /** Observe canonical evidence only; never call timeline_apply_patch again.
   * Crash after commit but before receipt is handled by the same request ID lookup.
   * No cache entry is indistinguishable from an incomplete write and stays uncertain. */
  async reconcile(scope: NeuralActionScope, id: string): Promise<NeuralActionRecord> {
    // A new session may observe evidence of a previous action, never approve
    // or dispatch it: those paths still require the original consent generation.
    const generation = await this.assertLocal(scope)
    const record = await this.load(scope, id, false)
    await this.assertLocal(scope, generation)
    if (record.state === 'succeeded') return record
    if (record.state !== 'started' && record.state !== 'uncertain') fail('not_started')
    let receipt: NeuralActionReceipt | null = null
    try {
      const canonical = await this.host.lookupCanonical(record.plan.scope, structuredClone(record.plan.input), generation)
      receipt = toReceipt(record.plan, canonical, 'canonical_idempotency', this.now())
    } catch { /* absence is not negative evidence */ }
    await this.assertLocal(scope, generation)
    if (!receipt && record.state === 'uncertain') return record
    return this.transition(record, receipt ? 'succeeded' : 'uncertain', receipt ?? undefined)
  }
}

/** M3 guard: observe existing continuity projection/cost classification without dispatch.
 * A terminal aggregate is not a per-request provider receipt or permission to submit again. */
export function assessNeuralLongOperation(classification: CostClassification, evidence: NeuralExternalEvidence): {
  decision: 'deny_unknown_cost' | 'deny_unresolved' | 'requires_canonical_financial_gate' | 'requires_registered_long_route'
  dispatchAllowed: false
} {
  if (classification === 'unknown') return { decision: 'deny_unknown_cost', dispatchAllowed: false }
  if (evidence.status !== 'no_records' && evidence.status !== 'recorded_terminal') {
    return { decision: 'deny_unresolved', dispatchAllowed: false }
  }
  // Even 'quota_included' or local_free does not establish that a long-running route
  // supports idempotency/ownership/cancellation. Never infer a grant from projection.
  return { decision: classification === 'paid' ? 'requires_canonical_financial_gate' : 'requires_registered_long_route', dispatchAllowed: false }
}
