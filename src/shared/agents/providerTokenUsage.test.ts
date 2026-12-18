import { describe, expect, it } from 'vitest'
import { readProviderTokenUsage } from './providerTokenUsage'
import { summarizeEditorAiUsage } from '../editor/editorAiUsage'

describe('contagem de tokens por provedor', () => {
  it('preserva ausência de telemetria e zero real', () => {
    expect(readProviderTokenUsage('codex', { input_tokens: '100' })).toBeNull()
    expect(readProviderTokenUsage('codex', { input_tokens: 0, output_tokens: 0 })?.totalTokens).toBe(0)
  })
  it('Claude adiciona cache separado e Codex não duplica tokens em cache', () => {
    expect(readProviderTokenUsage('claude', { input_tokens: 100, cache_read_input_tokens: 200, cache_creation_input_tokens: 30, output_tokens: 40 }))
      .toMatchObject({ inputTokens: 330, outputTokens: 40, totalTokens: 370, cachedInputTokens: 200 })
    expect(readProviderTokenUsage('codex', { input_tokens: 100, cached_input_tokens: 80, output_tokens: 40, reasoning_output_tokens: 15 }))
      .toMatchObject({ inputTokens: 100, outputTokens: 40, totalTokens: 140, cachedInputTokens: 80, reasoningTokens: 15 })
  })
  it('só agrega totais informados ou dedutíveis sem ambiguidade', () => {
    const entry = { provider: 'antigravity', model: null, promptChars: 123, toolCalls: 3 }
    const rows = summarizeEditorAiUsage([{ ...entry, tokens: readProviderTokenUsage('antigravity', { input_tokens: 4, output_tokens: 2, thinking_tokens: 1 }) }, { ...entry, tokens: readProviderTokenUsage('antigravity', { total_tokens: 12 }) }])
    expect(rows).toEqual([{ provider: 'antigravity', tokens: 12, reported: 1, sessions: 2, promptChars: 246 }])
  })
})
