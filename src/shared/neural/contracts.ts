/** N01: leitura local da memória pessoal. Não autoriza contexto, aprendizado ou continuidade. */
export interface NeuralSnapshot {
  accountId: string | null
  enabled: boolean
  personalMemoryCounts: { confirmed: number; candidate: number } | null
}

export interface NeuralSetEnabledInput {
  /** Proteção contra tela desatualizada: nunca é a fonte de identidade. */
  expectedAccountId: string
  enabled: boolean
}

export function unavailableNeuralSnapshot(): NeuralSnapshot {
  return { accountId: null, enabled: false, personalMemoryCounts: null }
}

export type NeuralMemoryScope = 'user' | 'artist' | 'project'
export type NeuralMemoryStatus = 'candidate' | 'confirmed'
export interface NeuralScopeTarget {
  scope: NeuralMemoryScope
  id: string | null
  label: string
  channelId: string | null
}
export interface NeuralLibraryQuery {
  expectedAccountId: string
  scope: NeuralMemoryScope
  targetId: string | null
  search?: string
  status?: NeuralMemoryStatus | 'all'
  offset?: number
}
export interface NeuralMemoryCard {
  id: string
  title: string
  category: string
  text: string
  scope: NeuralMemoryScope
  status: NeuralMemoryStatus
  revision: string
  sourceKind: string
  updatedAt: string
  editable: boolean
  reviewable: boolean
}
export interface NeuralLibraryPage {
  targets: NeuralScopeTarget[]
  items: NeuralMemoryCard[]
  total: number
  nextOffset: number | null
}
export interface NeuralCreateMemoryInput {
  expectedAccountId: string
  scope: NeuralMemoryScope
  targetId: string | null
  title: string
  category: string
  text: string
}
export interface NeuralReviewMemoryInput {
  expectedAccountId: string
  memoryId: string
  expectedRevision: string
  decision: 'confirmed' | 'dismissed' | 'deleted'
  text?: string
}
