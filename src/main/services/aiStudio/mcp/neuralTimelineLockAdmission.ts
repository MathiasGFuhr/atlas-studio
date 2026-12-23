import { parseNeuralEditorAction, neuralEditorActionReason } from '../../../../shared/neural/editorActions'
/**
 * Main-process-only, single-use admission envelope. No generic tool or callback
 * is exposed over JSON-RPC. The broker stores a private binding per issued token.
 */
import type { JsonRpcRequest } from './atlasMcpStdioServer'

const MAX_BINDING_MS = 30_000
const TOOL = 'timeline_apply_patch'
type Rec = Record<string, unknown>
function record(value: unknown): Rec | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Rec : null
}
function exact(value: Rec, keys: string[]): boolean {
  return Object.keys(value).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(value, k))
}
export function isNeuralLockId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 160 && value === value.trim() &&
    !/[\x00-\x1f\x7f]/.test(value) && !value.includes('::')
}
function requestKey(value: unknown): { key: string; editorProjectId: string } | null {
  const req = record(value)
  if (!req || !exact(req, ['jsonrpc', 'id', 'method', 'params']) ||
      req.jsonrpc !== '2.0' || req.method !== 'tools/call') return null
  const params = record(req.params)
  if (!params || !exact(params, ['name', 'arguments']) || params.name !== TOOL) return null
  const args = record(params.arguments)
  if (!args || !exact(args, ['projectId', 'editorProjectId', 'requestId', 'expectedVersion', 'reason', 'operations']) ||
      !isNeuralLockId(args.projectId) || !isNeuralLockId(args.editorProjectId) ||
      typeof args.requestId !== 'string' ||
      !/^neural-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(args.requestId) ||
      req.id !== args.requestId || !Number.isSafeInteger(args.expectedVersion) ||
      (args.expectedVersion as number) < 1 ||
      !Array.isArray(args.operations) || args.operations.length !== 1) return null
  const op = parseNeuralEditorAction(args.operations[0])
  if (!op || !isNeuralLockId(op.clipId) || args.reason !== neuralEditorActionReason(op)) return null
  return { key: JSON.stringify([args.projectId, args.editorProjectId, args.requestId, args.expectedVersion,
    args.reason, op]), editorProjectId: args.editorProjectId }
}

export interface NeuralTimelineLockAdmission {
  request: JsonRpcRequest
  /** Deadline of the already approved action plan, not a fresh lease. */
  expiresAt: number
  /** Resolve authenticated account, station, project and action consent during the FIFO mutation. */
  revalidate: () => Promise<void>
  /** Final in-memory consent/ownership/clip validation; MUST be synchronous. */
  assertCurrent: () => void
}

export interface BoundNeuralTimelineLock {
  readonly expiresAt: number
  readonly editorProjectId: string
  matches: (request: unknown, now?: number) => boolean
  revalidate: () => Promise<void>
  assertCurrent: () => void
}

export function bindNeuralTimelineLock(admission: NeuralTimelineLockAdmission, now = Date.now()): BoundNeuralTimelineLock {
  const key = requestKey(admission.request)
  if (!key || !Number.isSafeInteger(admission.expiresAt) || admission.expiresAt <= now ||
      typeof admission.revalidate !== 'function' || typeof admission.assertCurrent !== 'function') {
    throw new Error('neural_lock_admission_denied')
  }
  const expiresAt = Math.min(now + MAX_BINDING_MS, admission.expiresAt)
  const revalidate = admission.revalidate
  const assertCurrent = admission.assertCurrent
  return Object.freeze({
    expiresAt, editorProjectId: key.editorProjectId,
    matches: (request: unknown, time = Date.now()) => time < expiresAt && requestKey(request)?.key === key.key,
    revalidate,
    assertCurrent: () => {
      const result: unknown = assertCurrent()
      if (result !== undefined) {
        // A wrongly wired asynchronous final check is never permission to dispatch.
        void Promise.resolve(result).catch(() => undefined)
        throw new Error('neural_lock_admission_denied')
      }
    },
  })
}
