import { test } from 'vitest'
import { createHash } from 'node:crypto'
import type { NeuralEditorAction } from '../../../shared/neural/editorActions'
import assert from 'node:assert/strict'
import { NeuralActionPlanService, assessNeuralLongOperation, canonicalTimelinePayloadHash } from './NeuralActionPlan'
import type {
  NeuralActionJournal, NeuralActionPlan, NeuralActionRecord, NeuralLocalActionHost, NeuralTimelineLockInput,
} from './NeuralActionPlan'
import type { CostClassification } from '../../../shared/costPolicy'
import { TimelineApplyPatchInputSchema, type ToolResultEnvelope } from '../../../shared/aiStudio/contracts'

const scope = { ownerUserId: 'owner-1', projectId: 'music-1', editorProjectId: 'editor-1' }
function environment() {
  // Unit test only. Deliberately not a production journal.
  const records = new Map<string, NeuralActionRecord>()
  let consentId = 'opt-in-1'
  let time = 1_000, allowed = true, cost: CostClassification = 'local_free', revision = 7
  let calls = 0, failTransport = false, badEvidence = false, consentHash: string | undefined
  let canonical: ToolResultEnvelope | null = null
  let failWrites = false, applicable = true
  const journal: NeuralActionJournal = {
    async create(record) {
      if (records.has(record.plan.id) || failWrites) return false
      records.set(record.plan.id, structuredClone(record)); return true
    },
    async read(id) { return structuredClone(records.get(id) ?? null) },
    async compareAndSwap(id, expectedRevision, next) {
      if (failWrites || records.get(id)?.revision !== expectedRevision) return false
      records.set(id, structuredClone(next)); return true
    },
  }
  const host: NeuralLocalActionHost = {
    async assertAllowed(s) {
      if (!allowed || s.ownerUserId !== scope.ownerUserId || s.projectId !== scope.projectId ||
        s.editorProjectId !== scope.editorProjectId) throw new Error('denied')
      return consentId
    },
    classify: () => cost,
    async inspectOperations(_s, operations) { return operations.every(o => o.clipId === 'clip-1') ? { version: revision, applicable: applicable && calls === 0 } : null },
    async assertExplicitConsent(_s, hash, confirmationId) {
      if (confirmationId !== 'UI-confirmed' || hash !== consentHash) throw new Error('untrusted_consent')
    },
    async dispatch(_s, input: NeuralTimelineLockInput, expectedConsentId) {
      if (expectedConsentId !== consentId) throw new Error('action_consent_changed')
      calls++
      // Dispatch cannot proceed unless a durable started record already exists.
      const record = [...records.values()].find(r => r.plan.input.requestId === input.requestId)
      assert.equal(record?.state, 'started')
      canonical = {
        status: 'ok', requestId: input.requestId,
        data: { editorProjectId: input.editorProjectId, previousVersion: input.expectedVersion,
          newVersion: ++revision, snapshotId: 'snapshot-1',
          payloadHash: badEvidence ? 'wrong' : canonicalTimelinePayloadHash(input) },
      }
      if (failTransport) throw new Error('timeout_after_commit')
      return canonical
    },
    async lookupCanonical(_s, _input) { return canonical },
  }
  const makeService = () => new NeuralActionPlanService(journal, host, () => time)
  const service = makeService()
  async function approved(action?: NeuralEditorAction): Promise<NeuralActionPlan> {
    const plan = action ? await service.proposeAction(scope, action, revision) : await service.proposeLock(scope, 'clip-1')
    consentHash = plan.hash
    await service.approve(scope, plan.id, plan.hash, 'UI-confirmed')
    return plan
  }
  return {
    service, approved, makeService, records, calls: () => calls, invalidateAction: () => { applicable = false },
    setTime: (v: number) => { time = v }, deny: () => { allowed = false },
    renewConsent: () => { consentId = 'opt-in-2' },
    setCost: (v: CostClassification) => { cost = v },
    changeRevision: () => { revision++ }, failTransport: () => { failTransport = true },
    badEvidence: () => { badEvidence = true }, failWrites: () => { failWrites = true },
  }
}

test('M2: unapproved or forged approval does not dispatch; once authorized exact plan executes once', async () => {
  const env = environment()
  const plan = await env.service.proposeLock(scope, 'clip-1')
  await assert.rejects(env.service.execute(scope, plan.id, plan.hash), /approval_required/)
  await assert.rejects(env.service.approve(scope, plan.id, plan.hash, 'UI-confirmed'), /untrusted_consent/)
  const authorized = await env.approved()
  assert.equal(env.calls(), 0)
  const done = await env.service.execute(scope, authorized.id, authorized.hash)
  assert.equal(done.state, 'succeeded')
  assert.equal(done.receipt?.snapshotId, 'snapshot-1')
  assert.match(done.receipt?.hash ?? '', /^[a-f0-9]{64}$/)
  assert.deepEqual(await env.service.execute(scope, authorized.id, authorized.hash), done)
  assert.equal(env.calls(), 1)
})

test('M2: owner, project and editor scope are independently bound', async () => {
  const env = environment(), plan = await env.approved()
  for (const wrong of [
    { ...scope, ownerUserId: 'other-owner' }, { ...scope, projectId: 'other-project' },
    { ...scope, editorProjectId: 'other-editor' },
  ]) {
    await assert.rejects(env.service.execute(wrong, plan.id, plan.hash), /denied/)
    await assert.rejects(env.service.reconcile(wrong, plan.id), /denied/)
  }
  assert.equal(env.calls(), 0)
})

test('M2: expired authorization, revoked opt-in, unknown/paid costs, changed timeline are denied', async () => {
  for (const [mutate, reason] of [
    [(e: ReturnType<typeof environment>) => e.setTime(301_000), /expired/],
    [(e: ReturnType<typeof environment>) => e.deny(), /denied/],
    [(e: ReturnType<typeof environment>) => e.renewConsent(), /action_consent_changed/],
    [(e: ReturnType<typeof environment>) => e.setCost('unknown'), /cost_not_proven_local/],
    [(e: ReturnType<typeof environment>) => e.setCost('paid'), /cost_not_proven_local/],
    [(e: ReturnType<typeof environment>) => e.changeRevision(), /stale_plan/],
  ] as const) {
    const env = environment(), plan = await env.approved()
    mutate(env)
    await assert.rejects(env.service.execute(scope, plan.id, plan.hash), reason)
    assert.equal(env.calls(), 0)
  }
})

test('M2: altered action, stale confirmation hash or journal failure never dispatch', async () => {
  const env = environment(), plan = await env.approved()
  await assert.rejects(env.service.execute(scope, plan.id, 'tampered'), /invalid_plan_hash/)
  env.failWrites()
  await assert.rejects(env.service.execute(scope, plan.id, plan.hash), /concurrent_transition/)
  assert.equal(env.calls(), 0)
  const second = environment(), original = await second.approved()
  const record = second.records.get(original.id)!
  record.plan.input.operations[0].clipId = 'other-clip'
  await assert.rejects(second.service.execute(scope, original.id, original.hash), /invalid_plan/)
  assert.equal(second.calls(), 0)
})

test('M2: concurrent execution has one durable winner only', async () => {
  const env = environment(), plan = await env.approved()
  await Promise.allSettled([
    env.service.execute(scope, plan.id, plan.hash),
    env.service.execute(scope, plan.id, plan.hash),
    env.service.execute(scope, plan.id, plan.hash),
  ])
  assert.equal(env.calls(), 1)
  assert.equal(env.records.get(plan.id)?.state, 'succeeded')
})

test('M2: timeout after commit, restart and reconciliation observe canonical evidence; never resend', async () => {
  const env = environment(), plan = await env.approved()
  env.failTransport()
  assert.equal((await env.service.execute(scope, plan.id, plan.hash)).state, 'uncertain')
  const restarted = env.makeService()
  assert.equal((await restarted.execute(scope, plan.id, plan.hash)).state, 'uncertain')
  const observed = await restarted.reconcile(scope, plan.id)
  assert.equal(observed.state, 'succeeded')
  assert.equal(observed.receipt?.source, 'canonical_idempotency')
  assert.equal(env.calls(), 1)
})

test('M2: corrupted or mismatched canonical result remains uncertain, including after reconciliation', async () => {
  const env = environment(), plan = await env.approved()
  env.badEvidence()
  assert.equal((await env.service.execute(scope, plan.id, plan.hash)).state, 'uncertain')
  assert.equal((await env.service.reconcile(scope, plan.id)).state, 'uncertain')
  assert.equal(env.calls(), 1)
})

test('M2: started record after crash does not reissue, absent evidence stays uncertain', async () => {
  const env = environment(), plan = await env.approved()
  const record = env.records.get(plan.id)!
  record.state = 'started'
  record.revision++
  const restarted = env.makeService()
  assert.equal((await restarted.execute(scope, plan.id, plan.hash)).state, 'started')
  assert.equal((await restarted.reconcile(scope, plan.id)).state, 'uncertain')
  assert.equal(env.calls(), 0)
})

test('M3: no financial/long route is admitted by aggregate continuity evidence or model classification', () => {
  const clean = { status: 'no_records' as const, asyncCount: 0, ledgerCount: 0, pendingCount: 0, uncertainCount: 0 }
  assert.deepEqual(assessNeuralLongOperation('paid', clean),
    { decision: 'requires_canonical_financial_gate', dispatchAllowed: false })
  assert.deepEqual(assessNeuralLongOperation('unknown', clean),
    { decision: 'deny_unknown_cost', dispatchAllowed: false })
  assert.deepEqual(assessNeuralLongOperation('local_free', { ...clean, status: 'uncertain' }),
    { decision: 'deny_unresolved', dispatchAllowed: false })
  assert.deepEqual(assessNeuralLongOperation('quota_included', { ...clean, status: 'recorded_terminal' }),
    { decision: 'requires_registered_long_route', dispatchAllowed: false })
})

test('old generation may observe an uncertain action after consent re-enable, never dispatch it', async () => {
  const env = environment(), plan = await env.approved()
  env.failTransport()
  assert.equal((await env.service.execute(scope, plan.id, plan.hash)).state, 'uncertain')
  env.renewConsent()
  await assert.rejects(env.makeService().execute(scope, plan.id, plan.hash), /action_consent_changed/)
  await assert.rejects(env.makeService().readForApproval(scope, plan.id), /action_consent_changed/)
  const observed = await env.makeService().reconcile(scope, plan.id)
  assert.equal(observed.state, 'succeeded')
  assert.equal(observed.receipt?.source, 'canonical_idempotency')
  assert.equal(env.calls(), 1)
})

test('stale UI revision cannot create a proposal', async () => {
  const env = environment()
  await assert.rejects(env.service.proposeLock(scope, 'clip-1', 6), /stale_plan/)
  assert.equal(env.records.size, 0)
  const plan = await env.service.proposeLock(scope, 'clip-1', 7)
  assert.equal(plan.input.expectedVersion, 7)
  const record = await env.service.readForApproval(scope, plan.id)
  assert.equal(record.plan.hash, plan.hash)
})


test('each exact local operation keeps canonical field order, version and a single dispatch', async () => {
  const actions: NeuralEditorAction[] = [
    { op: 'set_clip_lock', clipId: 'clip-1', locked: true },
    { op: 'set_fades', clipId: 'clip-1', fadeIn: 0.2, fadeOut: 0.75 },
    { op: 'set_clip_visual', clipId: 'clip-1', scale: 1.25, opacity: 0.8, fit: 'contain' },
    { op: 'move_clip', clipId: 'clip-1', start: 4.5 },
    { op: 'trim_clip', clipId: 'clip-1', inPoint: 0.2, outPoint: 3.8 },
  ]
  for (const action of actions) {
    const env = environment()
    const plan = await env.approved(action)
    assert.deepEqual(plan.input.operations, [action])
    const input = plan.input
    const expectedHash = createHash('sha256').update(JSON.stringify({
      projectId: input.projectId, editorProjectId: input.editorProjectId, expectedVersion: input.expectedVersion,
      operations: [action], reason: input.reason,
    })).digest('hex')
    assert.equal(canonicalTimelinePayloadHash(input), expectedHash)
    assert.equal((await env.service.execute(scope, plan.id, plan.hash)).state, 'succeeded')
    assert.equal((await env.service.execute(scope, plan.id, plan.hash)).state, 'succeeded')
    assert.equal(env.calls(), 1)
  }
})
test('generalized plan denies stale revision, unsafe payload and changed timeline eligibility before dispatch', async () => {
  const env = environment()
  const action = { op: 'set_fades', clipId: 'clip-1', fadeIn: 0.1, fadeOut: 0.4 } as const
  await assert.rejects(env.service.proposeAction(scope, action, 6), /stale_plan/)
  await assert.rejects(env.service.proposeAction(scope, { ...action, extra: true } as NeuralEditorAction), /invalid_action/)
  const plan = await env.approved(action)
  env.invalidateAction()
  await assert.rejects(env.service.execute(scope, plan.id, plan.hash), /stale_plan/)
  assert.equal(env.calls(), 0)
})

test('package: several operations are one plan, one confirmation and one dispatch; hash matches the canonical schema', async () => {
  const env = environment()
  const operations: NeuralEditorAction[] = [
    { op: 'set_color_grade', clipId: 'clip-1', colorGrade: { contrast: 1.1, saturation: 1.2 } },
    { op: 'split_clip', clipId: 'clip-1', atTimeSec: 2.5 },
  ]
  const plan = await env.service.proposeOperations(scope, operations, 7)
  assert.equal(plan.input.reason, 'Atlas Neural: pacote de 2 ajustes')
  const parsed = TimelineApplyPatchInputSchema.parse(plan.input)
  assert.equal(canonicalTimelinePayloadHash(plan.input), createHash('sha256').update(JSON.stringify({
    projectId: parsed.projectId, editorProjectId: parsed.editorProjectId, expectedVersion: parsed.expectedVersion,
    operations: parsed.operations, reason: parsed.reason,
  })).digest('hex'))
  await assert.rejects(env.service.execute(scope, plan.id, plan.hash), /approval_required/)
  env.records.get(plan.id)!.plan.input.operations.pop()
  await assert.rejects(env.service.execute(scope, plan.id, plan.hash), /invalid_plan/)
  assert.equal(env.calls(), 0)
  await assert.rejects(env.service.proposeOperations(scope, []), /invalid_action/)
  await assert.rejects(env.service.proposeOperations(scope, [operations[0]!, { ...operations[1]!, clipId: 'other' } as NeuralEditorAction]), /clip_unavailable/)
})
