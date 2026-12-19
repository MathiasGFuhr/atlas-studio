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
