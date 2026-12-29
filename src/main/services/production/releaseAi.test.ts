import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_ATLAS_AI_PROVIDER,
  resolvePreferredAtlasAiProvider,
} from '../../../shared/ai/providers'
import {
  listAtlasAiProviders,
  providerSupportsNativeWebSearch,
  runReleaseAi,
} from './releaseAi'
import {
  formatYoutubeSearchCandidatesForPrompt,
  parseYoutubeSearchHtml,
  searchYoutubePublic,
} from './youtubeSignals'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'

function makeFakeDeps(opts: {
  codexReady?: boolean
  claudeReady?: boolean
  claudeModality?: 'claude_cli' | 'anthropic_api' | 'none'
  antigravityReady?: boolean
  freeAutoReady?: boolean
  freeResponse?: string
} = {}): NeuralChatRuntimeDeps {
  const codexMock = vi.fn(async () => '{"ok":true,"from":"codex"}')
  const claudeMock = vi.fn(async () => ({ text: '{"ok":true,"from":"claude"}', structuredOutput: null }))
  const agyMock = vi.fn(async () => ({ ok: true, from: 'antigravity' }))
  const freeMock = vi.fn(async () => ({
    ok: true,
    outcome: 'ok' as const,
    reasonCode: null,
    message: 'OK',
    providerUsed: 'groq' as const,
    modelUsed: 'qwen/qwen3.8-27b',
    content: opts.freeResponse ?? '{"ok":true,"from":"groq"}',
    toolCalls: [],
    finishReason: 'stop',
    inputTokens: 10,
    outputTokens: 5,
    durationMs: 120,
  }))

  return {
    codexService: { runChatPrompt: codexMock },
    runtimeManager: {
      getStatus: () => ({
        connected: Boolean(opts.codexReady),
        authenticated: Boolean(opts.codexReady),
        message: opts.codexReady ? 'Conectado' : 'Desconectado',
      }) as never,
    },
    claudeService: {
      getStatus: () => ({
        connected: Boolean(opts.claudeReady),
        authenticated: Boolean(opts.claudeReady),
        activeModality: opts.claudeReady ? (opts.claudeModality ?? 'claude_cli') : 'none',
        authState: opts.claudeReady ? 'connected' : 'not_authenticated',
        message: opts.claudeReady ? 'Conectado' : 'Desconectado',
      }) as never,
      runAuthorizedPrompt: claudeMock as never,
    },
    antigravityService: {
      getStatus: () => ({
        connected: Boolean(opts.antigravityReady),
        authenticated: Boolean(opts.antigravityReady),
        message: opts.antigravityReady ? 'Conectado' : 'Desconectado',
      }) as never,
      runAiStudioStructuredStep: agyMock as never,
    },
    aiModelsHub: {
      getSnapshot: () => ({ enabled: Boolean(opts.freeAutoReady), encryptionAvailable: true, providers: [], catalog: { version: null, syncedAt: null } }),
      getAutoPoolReadiness: () => ({
        ready: Boolean(opts.freeAutoReady),
        detail: opts.freeAutoReady ? 'Modo grátis automático pronto' : 'Modelos gratuitos desligados',
        availableProviders: opts.freeAutoReady ? ['groq', 'google'] : [],
        totalRemaining: opts.freeAutoReady ? 100 : 0,
        totalLimit: opts.freeAutoReady ? 100 : 0,
      }),
      getEditorReadiness: (id) => ({
        ready: Boolean(opts.freeAutoReady && (id === 'groq' || id === 'google' || id === 'free_auto')),
        detail: opts.freeAutoReady ? `${id} pronto` : 'Indisponível',
      }),
      completeChatWithFailover: freeMock,
    },
  }
}

describe('releaseAi multi-provider routing', () => {
  it('lists assistants and free models when aiModelsHub is wired', () => {
    const deps = makeFakeDeps({ codexReady: true, claudeReady: true, antigravityReady: false, freeAutoReady: true })
    const providers = listAtlasAiProviders(deps)
    expect(providers.map((p) => p.id)).toEqual([
      'codex',
      'claude',
      'antigravity',
      'free_auto',
      'groq',
      'google',
      'cloudflare',
      'mistral',
      'openrouter',
    ])
    expect(providers.find((p) => p.id === 'free_auto')?.ready).toBe(true)
    expect(providers.find((p) => p.id === 'openrouter')?.supportsVision).toBe(false)
    expect(providers.find((p) => p.id === 'groq')?.supportsVision).toBe(true)
  })

  it('allows switching to Claude, Antigravity or Free Models even when Codex is connected', async () => {
    const deps = makeFakeDeps({ codexReady: true, claudeReady: true, antigravityReady: true, freeAutoReady: true })
    const schema = { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] }

    const claudeRes = await runReleaseAi(deps, { name: 'release-texts', schema, prompt: 'test', provider: 'claude' })
    expect(claudeRes.data.from).toBe('claude')

    const agyRes = await runReleaseAi(deps, { name: 'release-texts', schema, prompt: 'test', provider: 'antigravity' })
    expect(agyRes.data.from).toBe('antigravity')

    const freeRes = await runReleaseAi(deps, { name: 'release-texts', schema, prompt: 'test', provider: 'free_auto' })
    expect(freeRes.data.from).toBe('groq')
    expect(freeRes.provider).toContain('Groq')
  })

  it('repairs malformed JSON once on free models instead of failing immediately', async () => {
    const deps = makeFakeDeps({ freeAutoReady: true })
    const completeMock = vi.mocked(deps.aiModelsHub!.completeChatWithFailover)
    completeMock
      .mockResolvedValueOnce({
        ok: true,
        outcome: 'ok',
        reasonCode: null,
        message: 'OK',
        providerUsed: 'groq',
        modelUsed: 'qwen/qwen3.8-27b',
        content: 'Aqui está sua resposta sem JSON válido',
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 10,
        outputTokens: 5,
        durationMs: 100,
      })
      .mockResolvedValueOnce({
        ok: true,
        outcome: 'ok',
        reasonCode: null,
        message: 'OK',
        providerUsed: 'groq',
        modelUsed: 'qwen/qwen3.8-27b',
        content: '```json\n{"repaired":true}\n```',
        toolCalls: [],
        finishReason: 'stop',
        inputTokens: 10,
        outputTokens: 5,
        durationMs: 100,
      })

    const res = await runReleaseAi(deps, {
      name: 'release-texts',
      schema: { type: 'object', properties: { repaired: { type: 'boolean' } } },
      prompt: 'test',
      provider: 'groq',
    })
    expect(res.data).toEqual({ repaired: true })
    expect(completeMock).toHaveBeenCalledTimes(2)
  })

  it('detects native webSearch capability accurately per provider', () => {
    const deps = makeFakeDeps({ codexReady: true, claudeReady: true, claudeModality: 'anthropic_api', antigravityReady: true, freeAutoReady: true })
    expect(providerSupportsNativeWebSearch(deps, 'codex')).toBe(true)
    expect(providerSupportsNativeWebSearch(deps, 'claude')).toBe(false)
    expect(providerSupportsNativeWebSearch(deps, 'antigravity')).toBe(false)
    expect(providerSupportsNativeWebSearch(deps, 'free_auto')).toBe(false)
  })

  it('fails closed when an explicitly chosen provider is disconnected', async () => {
    const deps = makeFakeDeps({ codexReady: true, claudeReady: false })
    await expect(
      runReleaseAi(deps, { name: 'release-texts', schema: {}, prompt: 'test', provider: 'claude' }),
    ).rejects.toThrow(/Claude/i)
  })
})

describe('youtubeSignals public search fallback', () => {
  it('parses real ytInitialData video and shorts results from HTML', () => {
    const html = `<html><script>var ytInitialData = ${JSON.stringify({
      contents: {
        twoColumnSearchResultsRenderer: {
          primaryContents: {
            sectionListRenderer: {
              contents: [
                {
                  itemSectionRenderer: {
                    contents: [
                      {
                        videoRenderer: {
                          videoId: 'dQw4w9WgXcQ',
                          title: { runs: [{ text: 'Acoustic Worship Live' }] },
                          ownerText: { runs: [{ text: 'Worship Channel' }] },
                          viewCountText: { simpleText: '120K views' },
                          publishedTimeText: { simpleText: '2 months ago' },
                          navigationEndpoint: { commandMetadata: { webCommandMetadata: { url: '/watch?v=dQw4w9WgXcQ' } } },
                        },
                      },
                      {
                        reelItemRenderer: {
                          videoId: 'abcDEF12345',
                          headline: { simpleText: 'Powerful Chorus Moment #shorts' },
                          viewCountText: { simpleText: '45K views' },
                        },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    })};</script></html>`

    const all = parseYoutubeSearchHtml(html)
    expect(all).toHaveLength(2)
    expect(all[0]).toMatchObject({ id: 'dQw4w9WgXcQ', title: 'Acoustic Worship Live', channel: 'Worship Channel', short: false })
    expect(all[1]).toMatchObject({ id: 'abcDEF12345', title: 'Powerful Chorus Moment #shorts', short: true })

    const onlyShorts = parseYoutubeSearchHtml(html, { shortsOnly: true })
    expect(onlyShorts).toHaveLength(1)
    expect(onlyShorts[0]?.id).toBe('abcDEF12345')

    const formatted = formatYoutubeSearchCandidatesForPrompt(all)
    expect(formatted).toContain('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
    expect(formatted).toContain('https://www.youtube.com/shorts/abcDEF12345')
  })

  it('merges and deduplicates candidates across queries via fetchImpl', async () => {
    const fakeHtml = `<script>var ytInitialData = {"a":{"videoRenderer":{"videoId":"xyz12345678","title":{"simpleText":"Gospel Song Official"},"ownerText":{"simpleText":"Artist A"}}}};</script>`
    const fetchImpl = vi.fn(async () => new Response(fakeHtml, { status: 200 })) as unknown as typeof fetch
    const found = await searchYoutubePublic(['query 1', 'query 2'], { fetchImpl })
    expect(found).toHaveLength(1)
    expect(found[0]?.id).toBe('xyz12345678')
  })

  it('uses Antigravity as default provider when available and respects explicit user choices', () => {
    expect(DEFAULT_ATLAS_AI_PROVIDER).toBe('antigravity')
    const deps = makeFakeDeps({ codexReady: true, claudeReady: true, antigravityReady: true, freeAutoReady: true })
    const providers = listAtlasAiProviders(deps)

    expect(resolvePreferredAtlasAiProvider({ defaultProvider: 'antigravity', providers })).toBe('antigravity')
    expect(resolvePreferredAtlasAiProvider({ defaultProvider: null, providers })).toBe('antigravity')
    expect(resolvePreferredAtlasAiProvider({ defaultProvider: 'antigravity', providers }, 'groq')).toBe('groq')

    const noAgyProviders = listAtlasAiProviders(makeFakeDeps({ codexReady: true, antigravityReady: false }))
    expect(resolvePreferredAtlasAiProvider({ defaultProvider: 'antigravity', providers: noAgyProviders })).toBe('codex')
  })
})
