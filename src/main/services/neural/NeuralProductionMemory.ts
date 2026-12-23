/** Factual, bounded memory of past actions derived from the durable journal. It is not the curated memory library:
 * nothing here is saved as a memory, and nothing here authorizes an action. */
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import type { NeuralProductionState } from '../../../shared/neural/productionActions'
import type { ProductionRecord } from './NeuralProductionJournal'

const MAX_REASONS = 60, MAX_KINDS = 12, MAX_CHARS = 1_800
const key = (owner: string) => 'neural_production_reasons:v1:' + encodeURIComponent(owner)
type Reason = { planId: string; text: string }

/** Drops anything that could identify a file, account or record before it reaches a prompt. */
export function factualText(raw: string, max: number): string {
  return raw.normalize('NFC').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .replace(/\b(?:https?|file|wss?):\/\/\S+/gi, '[endereço]')
    .replace(/(?:[A-Za-z]:[\\/]|\\\\)[^"'<>|;,]*/g, '[arquivo]').replace(/(^|[\s("'])\/(?:[^\s"'/]+\/)+[^\s"']*/g, '$1[arquivo]')
    .replace(/\S+@\S+\.\S+/g, '[conta]')
    .replace(/\b[\w-]*[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[registro]')
    .replace(/\b(?=[\w-]*\d)(?=[\w-]*[A-Za-z])[\w-]{16,}\b/g, '[registro]').replace(/\s+/g, ' ').trim().slice(0, max)
}
function readReasons(owner: string): Reason[] {
  try {
    const value = JSON.parse(String(getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key(owner))?.value ?? '[]')) as unknown
    return Array.isArray(value) ? value.filter((r): r is Reason => !!r && typeof r.planId === 'string' && typeof r.text === 'string').slice(-MAX_REASONS) : []
  } catch { return [] }
}
/** The journal keeps the state of a refused action but not its reason; this keeps the latest reasons. Never throws. */
export function rememberRefusal(owner: string, planId: string, reason: string): void {
  try {
    const text = factualText(reason, 160)
    if (!text) return
    const db = getDb()
    db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key(owner), JSON.stringify([...readReasons(owner).filter(r => r.planId !== planId), { planId, text }].slice(-MAX_REASONS)))
    if (!requestDatabasePersistSoon()) db.persist()
  } catch { /* a missing explanation must not change the outcome of the action */ }
}
const OUTCOME: Partial<Record<NeuralProductionState, string>> = {
  observed: 'efeito comprovado', completed: 'concluída', failed: 'falhou', rejected: 'recusada antes de qualquer efeito',
  closed: 'encerrada pelo usuário sem comprovação', uncertain: 'resultado incerto', started: 'resultado incerto', submitted: 'enviada, aguardando resultado',
}
/** One line per kind of action, newest first. Contains no IDs, paths or accounts. */
export function summarizeProductionMemory(records: readonly ProductionRecord[], reasonOf: (planId: string) => string | undefined): string[] {
  const kinds = new Map<string, { title: string; counts: Map<string, number>; last: string; reason?: string }>()
  for (const r of [...records].sort((a, b) => b.plan.createdAt - a.plan.createdAt)) {
    const outcome = OUTCOME[r.state]
    if (!outcome) continue
    const entry = kinds.get(r.plan.action.kind) ?? { title: factualText(r.plan.preview.title, 90), counts: new Map<string, number>(), last: outcome }
    entry.counts.set(outcome, (entry.counts.get(outcome) ?? 0) + 1)
    if (r.state === 'rejected') entry.reason ??= reasonOf(r.plan.id)
    kinds.set(r.plan.action.kind, entry)
  }
  const lines: string[] = []
  let used = 0
  for (const [kind, e] of kinds) {
    const line = `${kind} (${e.title}): ${[...e.counts].map(([o, n]) => `${n} ${o}`).join('; ')}. Última: ${e.last}.${e.reason ? ' Motivo da recusa mais recente: ' + e.reason : ''}`
    if (lines.length >= MAX_KINDS || used + line.length > MAX_CHARS) break
    lines.push(line); used += line.length
  }
  return lines
}
export function productionMemory(owner: string, records: readonly ProductionRecord[]): string[] {
  const reasons = new Map(readReasons(owner).map(r => [r.planId, factualText(r.text, 160)]))
  return summarizeProductionMemory(records, id => reasons.get(id))
}
