import type { CostClassification } from '../costPolicy'

/** action=a typed Neural action (or the reviewed editor patch) delivers it; read=bounded query; blocked=precise reason */
export type NeuralCoverage = 'action' | 'read' | 'blocked'
export const NEURAL_COVERAGE_LABEL: Record<NeuralCoverage, string> = { action: 'Disponível por ação', read: 'Consulta', blocked: 'Bloqueada' }
export const NEURAL_COST_LABEL: Record<CostClassification, string> = {
  local_free: 'Sem custo externo', quota_included: 'Usa cota do plano', free_metered: 'Sem cobrança, com limite de uso',
  paid: 'Pode consumir créditos ou dinheiro', unknown: 'Custo não comprovado',
}

/** Contract inventory; none of these values authorize execution. */
export interface NeuralCapabilityEntry {
  source: 'mcp' | 'legacy_chat' | 'neural_production'
  id: string
  /** Dispatch surface of the entry itself: read=bounded project summary; review=typed draft + native
   * confirmation; blocked=this original entry is never executed, even when `servedBy` offers an equivalent. */
  mode: 'read' | 'review' | 'blocked'
  /** Original contract's declared effect; not proof of isolation. */
  effect: 'read' | 'write' | 'unknown'
  cost: CostClassification
  reason: string
  coverage: NeuralCoverage
  /** Registered typed action kinds that deliver the equivalent effect. */
  servedBy: string[]
  /** Neural reads that deliver the equivalent information. */
  readBy: string[]
  /** Cost of the Neural equivalent, never of the original entry. Empty when blocked. */
  coverageCost: CostClassification[]
  preconditions: string
  /** Test files that cover the Neural equivalent. Empty when blocked. */
  tests: string[]
}

export interface NeuralCapabilityCatalog {
  /** Consent for project context, not permission to run arbitrary tools. */
  contextEnabled: boolean
  /** Only a currently active electron-main IPC broker, not proof of specific scope eligibility. */
  brokerAvailable: boolean
  entries: NeuralCapabilityEntry[]
}
