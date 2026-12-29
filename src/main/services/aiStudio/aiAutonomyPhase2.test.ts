import { describe, expect, it, vi } from 'vitest'
import { AiStudioStructuredAiRouter } from './AiStudioStructuredAiRouter'
import { createRoutedPerformanceMultimodalReviewer } from './performanceMultimodalReview'
import { adviseMusicCutsWithCodex } from '../audio/CodexAudioCutAdvisor'
import { listNeuralChatProviders, type NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { ATLAS_AI_PROVIDER_IDS } from '../../../shared/ai/providers'
import type { MusicAdviseRequest } from '../../../shared/audio/audioCutAdvisor'

function makeFakeAiModelsHub(opts: {
  groqReady?: boolean
  responseText?: string
} = {}) {
  const completeChatWithFailover = vi.fn(async () => ({
    ok: true,
    outcome: 'ok' as const,
    reasonCode: null,
    message: 'OK',
    providerUsed: 'groq' as const,
    modelUsed: 'qwen/qwen3.8-27b',
    content: opts.responseText ?? '{"ok":true,"source":"groq"}',
    toolCalls: [],
    finishReason: 'stop',
    inputTokens: 12,
    outputTokens: 6,
    durationMs: 90,
  }))

  return {
    getSnapshot: () => ({
      enabled: Boolean(opts.groqReady),
      encryptionAvailable: true,
      providers: [],
      catalog: { version: null, syncedAt: null },
    }),
    getAutoPoolReadiness: () => ({
      ready: Boolean(opts.groqReady),
      detail: opts.groqReady ? 'Modo grátis automático pronto' : 'Modelos gratuitos desligados',
      availableProviders: opts.groqReady ? ['groq'] : [],
      totalRemaining: opts.groqReady ? 50 : 0,
      totalLimit: opts.groqReady ? 50 : 0,
    }),
    getEditorReadiness: (id: string) => ({
      ready: Boolean(opts.groqReady && (id === 'groq' || id === 'free_auto')),
      detail: opts.groqReady && (id === 'groq' || id === 'free_auto') ? `${id} pronto` : 'Não configurado',
    }),
    completeChatWithFailover,
  }
}

describe('Autonomia de IA — Fase 2 (AI Studio, Música, Neural e QC)', () => {
  it('AiStudioStructuredAiRouter lista todos os 9 provedores e executa Modelo gratuito sem tocar nos assistentes pagos', async () => {
    const claudeSpy = vi.fn()
    const codexSpy = vi.fn()
    const agySpy = vi.fn()
    const hub = makeFakeAiModelsHub({
      groqReady: true,
      responseText: '{"concept":"Show íntimo sob luz quente"}',
    })

    const router = new AiStudioStructuredAiRouter({
      claudeService: {
        getStatus: () => ({ connected: true, authenticated: true, activeModality: 'claude_cli', authState: 'connected', message: 'OK' }) as never,
        healthCheck: vi.fn() as never,
        runAuthorizedPrompt: claudeSpy as never,
      },
      codexService: {
        getStatus: () => ({ connected: true, authenticated: true, authState: 'connected', message: 'OK', model: 'gpt-5' }) as never,
        healthCheck: vi.fn() as never,
        runChatPrompt: codexSpy as never,
      },
      antigravityService: {
        getStatus: () => ({ connected: true, authenticated: true, authState: 'connected', message: 'OK' }) as never,
        initialize: vi.fn() as never,
        runAiStudioStructuredStep: agySpy as never,
      },
      aiModelsHub: hub as never,
    })

    const live = await router.getProvidersLiveSummary()
    expect(live.map((item) => item.provider).sort()).toEqual([...ATLAS_AI_PROVIDER_IDS].sort())
    expect(live.find((item) => item.provider === 'groq')?.connected).toBe(true)
    expect(live.find((item) => item.provider === 'free_auto')?.connected).toBe(true)
    expect(live.find((item) => item.provider === 'mistral')?.connected).toBe(false)

    const outcome = await router.runStructuredStep({
      provider: 'groq',
      stageId: 'creative_direction',
      schemaFile: 'concept.json',
      schema: { type: 'object', properties: { concept: { type: 'string' } }, required: ['concept'] },
      prompt: 'Sugira um conceito de clipe.',
      invalidMessage: 'Resposta inválida',
    })

    expect(outcome.data).toEqual({ concept: 'Show íntimo sob luz quente' })
    expect(outcome.provenance.provider).toBe('groq')
    expect(outcome.provenance.modality).toBe('free_models_api')
    expect(outcome.provenance.canonicalModel).toBe('qwen/qwen3.8-27b')
    expect(hub.completeChatWithFailover).toHaveBeenCalledTimes(1)
    expect(claudeSpy).not.toHaveBeenCalled()
    expect(codexSpy).not.toHaveBeenCalled()
    expect(agySpy).not.toHaveBeenCalled()
  })

  it('AiStudioStructuredAiRouter falha fechado quando o Modelo gratuito escolhido não está configurado', async () => {
    const codexSpy = vi.fn()
    const hub = makeFakeAiModelsHub({ groqReady: false })
    const router = new AiStudioStructuredAiRouter({
      codexService: {
        getStatus: () => ({ connected: true, authenticated: true, authState: 'connected', message: 'OK' }) as never,
        healthCheck: vi.fn() as never,
        runChatPrompt: codexSpy as never,
      },
      aiModelsHub: hub as never,
    })

    await expect(
      router.runStructuredStep({
        provider: 'groq',
        stageId: 'storyboard',
        schemaFile: 'sb.json',
        schema: { type: 'object' },
        prompt: 'Planeje cenas.',
        invalidMessage: 'Inválido',
      }),
    ).rejects.toThrow(/AI_PROVIDER_UNAVAILABLE/)
    expect(codexSpy).not.toHaveBeenCalled()
  })

  it('adviseMusicCutsWithCodex respeita provider escolhido (ex.: groq) sem acionar Codex', async () => {
    const codexSpy = vi.fn()
    const hub = makeFakeAiModelsHub({
      groqReady: true,
      responseText: JSON.stringify({
        selected: [
          { id: 'c1', time: 12, confidence: 0.92, reason: 'Virada de bateria no refrão' },
        ],
      }),
    })
    const deps: NeuralChatRuntimeDeps = {
      codexService: { runChatPrompt: codexSpy },
      runtimeManager: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'OK' }) as never,
      },
      aiModelsHub: hub as never,
    }
    const request: MusicAdviseRequest = {
      duration: 60,
      silences: [],
      energyChanges: [],
      transients: [12, 28],
      sectionCandidates: [],
      requestedMode: 'balanced',
      inputKind: 'analysis-summary',
      provider: 'groq',
      candidates: [
        { id: 'c1', time: 12, score: 0.9, reason: 'queda de energia', source: 'energy' },
        { id: 'c2', time: 28, score: 0.8, reason: 'pausa vocal', source: 'silence' },
      ],
    }

    const result = await adviseMusicCutsWithCodex(request, deps)
    expect(result.usedCodex).toBe(true)
    expect(result.selected.map((s) => s.id)).toEqual(['c1'])
    expect(result.message).toMatch(/Groq/i)
    expect(codexSpy).not.toHaveBeenCalled()
  })

  it('listNeuralChatProviders expõe Modelos gratuitos mantendo editorProposalsReady=false', () => {
    const hub = makeFakeAiModelsHub({ groqReady: true })
    const providers = listNeuralChatProviders({
      codexService: { runChatPrompt: vi.fn() },
      runtimeManager: {
        getStatus: () => ({ connected: true, authenticated: true, message: 'OK' }) as never,
      },
      aiModelsHub: hub as never,
    })

    expect(providers.map((p) => p.id)).toEqual([...ATLAS_AI_PROVIDER_IDS])
    expect(providers.find((p) => p.id === 'codex')?.editorProposalsReady).toBe(true)
    for (const id of ['antigravity', 'free_auto', 'groq', 'google', 'cloudflare', 'mistral', 'openrouter'] as const) {
      expect(providers.find((p) => p.id === id)?.editorProposalsReady).toBe(false)
    }
    expect(providers.find((p) => p.id === 'groq')?.ready).toBe(true)
  })

  it('createRoutedPerformanceMultimodalReviewer bloqueia fallback para Antigravity quando provedor sem visão ou sem router', async () => {
    const agySpy = {
      initialize: vi.fn(),
      runAiStudioStructuredStep: vi.fn(),
    }
    const openrouterReviewer = createRoutedPerformanceMultimodalReviewer({
      productionConfig: { primaryAiDirector: { provider: 'openrouter' } },
      agy: agySpy,
      aiRouter: { runStructuredStep: vi.fn() },
    })
    const res = await openrouterReviewer({
      videoPath: 'C:/nonexistent/video.mp4',
      sceneId: 'S01',
      sceneNumber: 1,
      sceneKind: 'vocal',
      referenceImagePaths: [],
      workDir: 'C:/tmp',
      durationSec: 10,
    })
    expect(res).toBeNull()
    expect(agySpy.initialize).not.toHaveBeenCalled()
    expect(agySpy.runAiStudioStructuredStep).not.toHaveBeenCalled()
  })
})
