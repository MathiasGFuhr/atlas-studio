import type { ProviderTokenUsage } from '../agents/providerTokenUsage'

/** Registro por sessão, não uma estimativa de cobrança ou saldo da conta. */
export interface EditorAiUsage {
  provider: string
  model: string | null
  promptChars: number
  toolCalls: number
  tokens: ProviderTokenUsage | null
}

export function summarizeEditorAiUsage(entries: readonly EditorAiUsage[]) {
  const byProvider = new Map<string, { sessions: number; reported: number; tokens: number; promptChars: number }>()
  for (const entry of entries) {
    const row = byProvider.get(entry.provider) ?? { sessions: 0, reported: 0, tokens: 0, promptChars: 0 }
    row.sessions += 1
    row.promptChars += entry.promptChars
    if (entry.tokens?.totalTokens != null) {
      row.reported += 1
      row.tokens += entry.tokens.totalTokens
    }
    byProvider.set(entry.provider, row)
  }
  return [...byProvider.entries()].map(([provider, row]) => ({ provider, ...row }))
}
