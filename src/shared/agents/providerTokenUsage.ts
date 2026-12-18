/** Contagens explicitamente informadas pelo provedor. Ausência nunca significa zero. */
export interface ProviderTokenUsage {
  inputTokens: number | null
  outputTokens: number | null
  cachedInputTokens: number | null
  cacheWriteTokens: number | null
  reasoningTokens: number | null
  totalTokens: number | null
}
export type TokenUsageProvider = 'claude' | 'codex' | 'antigravity'

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

export function readProviderTokenUsage(provider: TokenUsageProvider, raw: unknown): ProviderTokenUsage | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const obj = raw as Record<string, unknown>
  const input = count(obj.input_tokens)
  const outputTokens = count(obj.output_tokens)
  const cachedInputTokens = count(provider === 'claude' ? obj.cache_read_input_tokens : obj.cached_input_tokens ?? obj.cache_read_tokens)
  const cacheWriteTokens = count(obj.cache_creation_input_tokens)
  const reasoningTokens = count(obj.reasoning_output_tokens ?? obj.thinking_tokens)
  // Anthropic reports uncached input separately; Codex includes cache hits in input.
  const inputTokens = provider === 'claude' && input != null
    ? input + (cachedInputTokens ?? 0) + (cacheWriteTokens ?? 0) : input
  // Do not infer totals for providers with ambiguous thinking-token accounting.
  const totalTokens = count(obj.total_tokens) ?? (provider !== 'antigravity' && inputTokens != null && outputTokens != null
    ? inputTokens + outputTokens : null)
  const usage = { inputTokens, outputTokens, cachedInputTokens, cacheWriteTokens, reasoningTokens, totalTokens }
  return Object.values(usage).every(v => v === null) ? null : usage
}
