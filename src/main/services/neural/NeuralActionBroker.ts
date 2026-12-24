import { simulateNeuralEditorOperations } from '../../../shared/neural/editorPackage'
/** Main-only bridge to the existing in-process canonical broker. Never expose a grant,
 * generic tool dispatch, DB adapter, or consent generation over renderer/provider IPC. */
import { getDb } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import type { ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import { classifyKnownOperation } from '../../../shared/costPolicy'
import { ownerStationGate } from '../security/ownerStationGate'
import { countEditorExecutions } from '../editor/EditorExecutionFence'
import { forwardRpcToCentralBroker, getActiveElectronCentralBroker } from '../aiStudio/mcp/atlasCentralBroker'
import { isNeuralLockId } from '../aiStudio/mcp/neuralTimelineLockAdmission'
import { isNeuralEnabled, requireNeuralEnabled } from './NeuralAccessPolicy'
import { resolveNeuralOwner } from './NeuralIdentity'
import { listNeuralEditors } from './NeuralOwnership'
import { canonicalTimelinePayloadHash } from './NeuralActionPlan'
import type { NeuralActionScope, NeuralTimelineLockInput } from './NeuralActionPlan'
import type { NeuralActionMainPorts } from './NeuralActionPlanHost'

interface NeuralActionConsentPorts {
  /** Current authenticated generation of the separate opt-in; never caller-supplied. */
  assertActionsOptIn: NeuralActionMainPorts['assertActionsOptIn']
  /** Synchronous snapshot, invalidated on expiration, revocation, sign-out/account change. */
  currentActionConsentId: (ownerUserId: string) => string | null
  assertExplicitConsent: NeuralActionMainPorts['assertExplicitConsent']
}

const TOOL = 'timeline_apply_patch'
type Rec = Record<string, unknown>
function record(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Rec : null
}
function fail(): never { throw new Error('neural_lock_admission_denied') }
function assertScope(scope: NeuralActionScope): void {
  if (!isNeuralLockId(scope.ownerUserId) || scope.ownerUserId.toLowerCase() === 'local_default' ||
      !isNeuralLockId(scope.projectId) || !isNeuralLockId(scope.editorProjectId) ||
      !ownerStationGate.getState().allowed || !isNeuralEnabled(scope.ownerUserId) ||
      !listNeuralEditors(scope.ownerUserId).some(e => e.id === scope.editorProjectId && e.musicProjectId === scope.projectId)) fail()
}
function canonicalKey(scope: NeuralActionScope, requestId: string): string {
  if (!/^neural-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(requestId)) fail()
  return `${scope.ownerUserId}::${scope.projectId}::${requestId}`
}
/** Return only the evidence fields understood by the action journal. No path, artifact,
 * tool-provided free text, prompt, snapshot timeline, token or cost fields leave this adapter. */
function evidenceEnvelope(raw: unknown, scope: NeuralActionScope, requestId: string): ToolResultEnvelope | null {
  const envelope = record(raw)
  const data = record(envelope?.data)
  if (envelope?.status !== 'ok' || envelope.requestId !== requestId || envelope.error != null ||
      !data || data.editorProjectId !== scope.editorProjectId ||
      typeof data.payloadHash !== 'string' || !/^[a-f0-9]{64}$/.test(data.payloadHash) ||
      !Number.isSafeInteger(data.previousVersion) || (data.previousVersion as number) < 1 ||
      !Number.isSafeInteger(data.newVersion) || data.newVersion !== (data.previousVersion as number) + 1 ||
      !isNeuralLockId(data.snapshotId)) return null
  return { status: 'ok', requestId, data: {
    editorProjectId: data.editorProjectId, payloadHash: data.payloadHash,
    previousVersion: data.previousVersion, newVersion: data.newVersion, snapshotId: data.snapshotId,
  } }
}
/** Exact lookup, intentionally not getIdempotentResponse's legacy fallback or a new tool call.
 * All four canonical coordinates plus editor identity must match. */
function readEvidence(scope: NeuralActionScope, requestId: string): ToolResultEnvelope | null {
  const key = canonicalKey(scope, requestId)
  const row = getDb().prepare(
    'SELECT response_json FROM ai_studio_idempotency WHERE request_id = ? AND owner_user_id = ? AND project_id = ? AND tool_name = ?',
  ).get(key, scope.ownerUserId, scope.projectId, TOOL) as { response_json: unknown } | undefined
  if (typeof row?.response_json !== 'string' || row.response_json.length > 256_000) return null
  try { return evidenceEnvelope(JSON.parse(row.response_json), scope, requestId) } catch { return null }
}
function onTimeline(scope: NeuralActionScope, input: NeuralTimelineLockInput): boolean {
  const state = aiStudioRepository.getEditorTimelineWithVersion(scope.editorProjectId)
  if (!state || state.musicProjectId !== scope.projectId || state.version !== input.expectedVersion) return false
  return simulateNeuralEditorOperations(input.operations, state.timeline) !== null
}

/**
 * These ports bind the existing action-plan host to actual broker IPC and canonical SQLite
 * evidence. The only writable route is one atomic list of allowlisted local edits,
 * before the plan expires. No raw executor or database mutation is invoked here.
 */
export function createNeuralActionBrokerPorts(consent: NeuralActionConsentPorts): NeuralActionMainPorts {
  async function verifyIdentity(scope: NeuralActionScope): Promise<void> {
    await ownerStationGate.assertAllowed()
    requireNeuralEnabled(await resolveNeuralOwner(), scope.ownerUserId)
    assertScope(scope)
  }
  function assertCurrent(scope: NeuralActionScope, expectedConsentId: string): void {
    assertScope(scope)
    if (!isNeuralLockId(expectedConsentId) || consent.currentActionConsentId(scope.ownerUserId) !== expectedConsentId ||
        classifyKnownOperation(TOOL).classification !== 'local_free') fail()
  }
  async function verifyConsent(scope: NeuralActionScope, expectedConsentId: string): Promise<void> {
    await verifyIdentity(scope)
    if (await consent.assertActionsOptIn(scope.ownerUserId) !== expectedConsentId) fail()
    // Resolve again after the consent await. Final synchronous admission follows in the broker.
    requireNeuralEnabled(await resolveNeuralOwner(), scope.ownerUserId)
    assertCurrent(scope, expectedConsentId)
  }

  return {
    assertStationAllowed: () => ownerStationGate.assertAllowed(),
    assertActionsOptIn: owner => consent.assertActionsOptIn(owner),
    assertExplicitConsent: (scope, hash, confirmationId) => consent.assertExplicitConsent(scope, hash, confirmationId),
    async callBroker(suppliedScope, tool, suppliedInput, expectedConsentId, expiresAt) {
      const scope = structuredClone(suppliedScope)
      const input = structuredClone(suppliedInput)
      // No fresh privilege lease. Delay between plan transition and broker queue must count.
      if (tool !== TOOL || !Number.isSafeInteger(expiresAt) || Date.now() >= expiresAt ||
          input.projectId !== scope.projectId || input.editorProjectId !== scope.editorProjectId) fail()
      await verifyConsent(scope, expectedConsentId)
      if (Date.now() >= expiresAt || countEditorExecutions(scope.editorProjectId) !== 0) fail()
      const broker = getActiveElectronCentralBroker()
      if (!broker || broker.ownerKind !== 'electron_main' || !broker.url.startsWith('ipc:') ||
          !broker.issueNeuralTimelineLockToken) fail()
      const request = { jsonrpc: '2.0' as const, id: input.requestId, method: 'tools/call',
        params: { name: TOOL, arguments: input } }
      const grant = broker.issueNeuralTimelineLockToken(scope.ownerUserId, {
        request, expiresAt,
        revalidate: () => verifyConsent(scope, expectedConsentId),
        assertCurrent: () => {
          // Called *inside* the canonical serialized write immediately before executor.
          assertCurrent(scope, expectedConsentId)
          // The bound broker itself holds one EditorExecutionFence entry for this call.
          if (getActiveElectronCentralBroker() !== broker || Date.now() >= expiresAt ||
              countEditorExecutions(scope.editorProjectId) !== 1 ||
              !onTimeline(scope, input)) fail()
          // No replay, including a pre-existing conflicting idempotency row.
          if (getDb().prepare('SELECT request_id FROM ai_studio_idempotency WHERE request_id = ?')
              .get(canonicalKey(scope, input.requestId))) fail()
        },
      })
      try {
        if (!grant.token || grant.authenticatedUserId !== scope.ownerUserId) fail()
        const rpc = await forwardRpcToCentralBroker({
          brokerUrl: broker.url, brokerToken: grant.token, request,
          timeoutMs: Math.max(1, Math.min(30_000, expiresAt - Date.now())),
        })
        // Revoked token after admission cannot undo a commit. The owner may reconcile later;
        // do not reveal stale response data to a different account or consent generation.
        await verifyConsent(scope, expectedConsentId)
        const result = record(rpc.result)
        if (rpc.jsonrpc !== '2.0' || rpc.id !== input.requestId || rpc.error ||
            result?.isError !== false) fail()
        const brokerEvidence = evidenceEnvelope(result.structuredContent, scope, input.requestId)
        const storedEvidence = readEvidence(scope, input.requestId)
        // The canonical DB row is observed in the running authoritative writer. It does NOT
        // prove persistence through power loss: the shared DB retains its normal group commit.
        if (!brokerEvidence || !storedEvidence ||
            JSON.stringify(brokerEvidence) !== JSON.stringify(storedEvidence)) fail()
        const evidence = record(storedEvidence.data)!
        if (evidence.payloadHash !== canonicalTimelinePayloadHash(input) ||
            evidence.previousVersion !== input.expectedVersion) fail()
        return storedEvidence
      } finally {
        broker.revokeSessionToken(grant.token)
      }
    },
    async readCanonical(suppliedScope, tool, requestId) {
      const scope = structuredClone(suppliedScope)
      if (tool !== TOOL) fail()
      await verifyIdentity(scope)
      // Even after opt-in rotation, authorized owner may observe evidence. Never dispatch
      // or set a consent bit here. The plan service validates exact payload hash and versions.
      return readEvidence(scope, requestId)
    },
  }
}
