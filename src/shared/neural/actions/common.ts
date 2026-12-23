/** Building blocks shared by every typed Atlas Neural action family.
 * A spec describes data only: it never grants execution, cost or scope. */
import type { CostClassification } from '../../costPolicy'

/** Independent fences. An unresolved generation must never prevent pausing its own queue. */
export type NeuralActionLane = 'generation' | 'control' | 'gpu' | 'local' | 'external'
export const NEURAL_ACTION_LANES: readonly NeuralActionLane[] = ['generation', 'control', 'gpu', 'local', 'external']

export type NeuralActionRecord = Record<string, unknown>
export type NeuralActionField = {
  name: string
  label: string
  type: 'text' | 'multiline' | 'date' | 'datetime' | 'number' | 'tags' | 'choice'
  max?: number
  min?: number
  step?: number
  choices?: Array<{ value: string; label: string }>
  /** Financial/consent fields: only the person can change them, never the AI model. */
  ownerOnly?: boolean
}
export interface NeuralActionSpec<A extends { kind: string } = { kind: string }> {
  kind: A['kind']
  lane: NeuralActionLane
  /** Strict parser: unknown, missing or extra keys return null. */
  parse(value: NeuralActionRecord): A | null
  /** Fields the person may adjust on a selected option (or fill for a blank action). */
  fields: NeuralActionField[]
  /** Present only when the action needs no internal ID; the person/model may fill it from scratch. */
  blank?: { label: string; action: NeuralActionRecord; modelHint: string; multiple?: boolean }
  catalog: { effect: 'read' | 'write'; cost: CostClassification; reason: string }
}
export const exactKeys = (x: NeuralActionRecord, keys: readonly string[]): boolean =>
  Object.keys(x).length === keys.length && keys.every(k => Object.prototype.hasOwnProperty.call(x, k))
export function isNeuralProductionId(x: unknown): x is string {
  return typeof x === 'string' && x.length > 0 && x.length <= 160 && x === x.trim() && !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(x)
}
export function boundedText(x: unknown, max: number, nonempty = false): x is string {
  return typeof x === 'string' && x.length <= max && (!nonempty || !!x.trim()) &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(x)
}
export function isCalendarDate(x: unknown): x is string {
  if (typeof x !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(x)) return false
  const d = new Date(x + 'T00:00:00Z')
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === x && x >= '2000-01-01' && x <= '2100-12-31'
}
export function isIntegerIn(x: unknown, min: number, max: number): x is number {
  return typeof x === 'number' && Number.isSafeInteger(x) && x >= min && x <= max
}
/** US$ amount with at most two decimals; never NaN/Infinity/negative. */
export function isUsdIn(x: unknown, min: number, max: number): x is number {
  return typeof x === 'number' && Number.isFinite(x) && x >= min && x <= max && Math.abs(Math.round(x * 100) - x * 100) < 1e-6
}
export function isTagList(x: unknown): x is string[] {
  return Array.isArray(x) && x.length <= 15 && x.every(t => boundedText(t, 60, true) && !/[\r\n,]/.test(t))
}
