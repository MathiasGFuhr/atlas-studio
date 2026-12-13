import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => activeDb?.persist(),
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-p01-test.db'),
  getMainDir: () => path.resolve(process.cwd(), 'dist-electron'),
}))

import {
  getLtxCutDurationBounds,
  resolveEffectiveStageDirector,
  validateLipsyncCutDurationConfig,
} from '../../../shared/aiStudio/productionDirectorConfig'
import { createEmptyClaudeStatus } from '../../../shared/agents/claude'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { AiStudioStructuredAiRouter } from './AiStudioStructuredAiRouter'
import { AiStudioCreativeConceptService } from './AiStudioCreativeConceptService'
import { buildMusicalTimelineBackbone } from './AiStudioStoryboardService'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { SingerIdentityTraitsService } from './singerIdentityTraits'
import { createRoutedPerformanceMultimodalReviewer } from './performanceMultimodalReview'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'
import {
  buildArtisticDirectionBrief,
  buildCreateRunPayload,
  DEFAULT_CREATION_PREFERENCES,
  isLiveShowPresentationPreset,
} from '../../../renderer/components/aiStudio/studio/studioDomain'
import type { MusicTrack } from '../../../shared/musicAnalysis'

function makeConnectedClaudeMock(onPrompt?: (req: Record<string, unknown>) => unknown) {
  const status = {
    ...createEmptyClaudeStatus('claude_cli'),
    connected: true,
    authenticated: true,
    authState: 'connected' as const,
    activeModality: 'claude_cli' as const,
    cliInstalled: true,
    cliVersion: '2.1.335',
    message: 'Claude Pro conectado',
  }
  return {
    getStatus: vi.fn(() => status),
    healthCheck: vi.fn(async () => status),
    runAuthorizedPrompt: vi.fn(async (req: Record<string, unknown>) => {
      const payload = onPrompt ? onPrompt(req) : { ok: true }
      return {
        text: JSON.stringify(payload),
        structuredOutput: payload as Record<string, unknown>,
        modality: 'claude_cli' as const,
        requestedModel: String(req.model ?? 'opus'),
        canonicalModel: 'claude-opus-4-6',
        durationMs: 420,
        costNote: 'Assinatura Claude Pro CLI',
      }
    }),
  }
}

function makeConnectedCodexMock(onPrompt?: (prompt: string, override?: Record<string, unknown>) => unknown) {
  const status = {
    connected: true,
    authenticated: true,
    authState: 'connected' as const,
    account: 'codex-user',
    model: 'gpt-5.4',
    message: 'Codex conectado',
    lastCheckedAt: new Date().toISOString(),
  }
  return {
    getStatus: vi.fn(() => status),
    healthCheck: vi.fn(async () => status),
    runChatPrompt: vi.fn(async (prompt: string, _sig?: AbortSignal, _dirs?: string[], override?: Record<string, unknown>) => {
      const payload = onPrompt ? onPrompt(prompt, override) : { ok: true }
      return JSON.stringify(payload)
    }),
  }
}

function makeDisconnectedAgyMock() {
  const status = {
    connected: false,
    authenticated: false,
    authState: 'not_authenticated' as const,
    runtimePath: null,
    version: null,
    message: 'Antigravity desconectado',
    lastCheckedAt: new Date().toISOString(),
  }
  return {
    getStatus: vi.fn(() => status),
    initialize: vi.fn(async () => status),
    runAiStudioStructuredStep: vi.fn(async () => {
      throw new Error('SHOULD_NOT_CALL_ANTIGRAVITY')
    }),
  }
}

describe('P01 — Escolha real da IA, modelos independentes, duração de LipSync e persistência isolada', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p01-test-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    if (tempRoot) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
      tempRoot = ''
    }
  })

  it('persiste todas as escolhas por produção sem contaminação cruzada entre produções', async () => {
    const ownerUserId = 'user_p01'
    const claudeMock = makeConnectedClaudeMock()
    const codexMock = makeConnectedCodexMock()
    const agyMock = makeDisconnectedAgyMock()

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      claudeService: claudeMock,
      codexService: codexMock,
      antigravityService: agyMock as unknown as import('../antigravity/AntigravityService').AntigravityService,
    })

    const artistA = channelRepository.create({ name: 'Artista Piloto A', channelType: 'music' })
    const artistB = channelRepository.create({ name: 'Artista Secundário B', channelType: 'music' })

    const dirA = path.join(tempRoot, 'prod-a')
    const dirB = path.join(tempRoot, 'prod-b')
    fs.mkdirSync(dirA, { recursive: true })
    fs.mkdirSync(dirB, { recursive: true })

    // Produção A: Claude Opus + Show ao vivo + LTX-2.3 HQ-A + LipSync Inteligente + B-rolls no Editor
    const snapA = await orchestrator.createProductionRun({
      ownerUserId,
      projectName: 'Show Ao Vivo A',
      channelId: artistA.id,
      projectFolderPath: dirA,
      projectFolderCustomized: true,
      requestedFormat: 'live_show',
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      referenceImageModel: 'Nano Banana Pro',
      sceneImageModel: 'Imagen 4',
      brollModel: 'Veo 3.1 - Fast',
      autonomyLevel: 'step_by_step',
      productionConfig: {
        primaryAiDirector: {
          provider: 'claude',
          model: 'opus',
          effort: 'high',
        },
        lipsyncCutDuration: {
          mode: 'intelligent',
          targetDurationSec: null,
          maxDurationSec: null,
        },
        brollResolutionStrategy: 'editor_ai',
        flowModality: 'auto',
        flowDownloadQuality: '1080p',
        finalizationMode: 'review_before_export',
      },
    })

    // Produção B: Codex + Narrativo + LTX-2.3 Original + LipSync Personalizado 18s (máx 26s) + Edição manual
    const snapB = await orchestrator.createProductionRun({
      ownerUserId,
      projectName: 'Clipe Narrativo B',
      channelId: artistB.id,
      projectFolderPath: dirB,
      projectFolderCustomized: true,
      requestedFormat: 'narrative',
      lipsyncWorkflowPreset: 'ltx-2.3',
      referenceImageModel: 'Nano Banana 2',
      sceneImageModel: 'Nano Banana 2',
      brollModel: 'Veo 3.1 - Lite',
      autonomyLevel: 'concept_and_refs',
      productionConfig: {
        primaryAiDirector: {
          provider: 'codex',
          model: 'gpt-5.4',
          effort: 'medium',
        },
        editingDirectorProvider: 'manual',
        lipsyncCutDuration: {
          mode: 'custom',
          targetDurationSec: 18,
          maxDurationSec: 26,
        },
        brollResolutionStrategy: 'initial_batch',
        flowModality: 'free_only',
        flowDownloadQuality: 'original',
        finalizationMode: 'auto_export',
      },
    })

    // Recarrega diretamente do SQLite e via snapshot para provar persistência real
    const reloadedA = aiStudioRepository.getRun(snapA.run.id)!
    const reloadedB = aiStudioRepository.getRun(snapB.run.id)!

    expect(reloadedA.requestedFormat).toBe('live_show')
    expect(reloadedA.lipsyncWorkflowPreset).toBe('ltx-2.3-hq-a')
    expect(reloadedA.productionConfig?.primaryAiDirector).toMatchObject({
      provider: 'claude',
      model: 'opus',
      effort: 'high',
    })
    expect(reloadedA.productionConfig?.editingDirectorProvider).toBe('claude')
    expect(reloadedA.productionConfig?.lipsyncCutDuration).toMatchObject({
      mode: 'intelligent',
      targetDurationSec: null,
      maxDurationSec: null,
    })
    expect(reloadedA.productionConfig?.brollResolutionStrategy).toBe('editor_ai')
    expect(reloadedA.productionConfig?.referenceImageModel).toBe('Nano Banana Pro')
    expect(reloadedA.productionConfig?.sceneImageModel).toBe('Imagen 4')
    expect(reloadedA.brollModel).toBe('Veo 3.1 - Fast')

    expect(reloadedB.requestedFormat).toBe('narrative')
    expect(reloadedB.lipsyncWorkflowPreset).toBe('ltx-2.3')
    expect(reloadedB.productionConfig?.primaryAiDirector).toMatchObject({
      provider: 'codex',
      model: 'gpt-5.4',
      effort: 'medium',
    })
    expect(reloadedB.productionConfig?.editingDirectorProvider).toBe('manual')
    expect(reloadedB.productionConfig?.lipsyncCutDuration).toMatchObject({
      mode: 'custom',
      targetDurationSec: 18,
      maxDurationSec: 26,
    })
    expect(reloadedB.productionConfig?.brollResolutionStrategy).toBe('initial_batch')

    // Atualizar A não altera B
    const updatedA = orchestrator.updateRunSettings(snapA.run.id, ownerUserId, {
      lipsyncCutDuration: { mode: 'custom', targetDurationSec: 14, maxDurationSec: 20 },
      primaryAiDirector: { provider: 'claude', model: 'sonnet', effort: 'medium' },
    })
    expect(updatedA.run.productionConfig?.primaryAiDirector?.model).toBe('sonnet')
    expect(updatedA.run.productionConfig?.lipsyncCutDuration).toMatchObject({
      mode: 'custom',
      targetDurationSec: 14,
      maxDurationSec: 20,
    })

    const stillB = aiStudioRepository.getRun(snapB.run.id)!
    expect(stillB.productionConfig?.primaryAiDirector?.provider).toBe('codex')
    expect(stillB.productionConfig?.lipsyncCutDuration?.targetDurationSec).toBe(18)
    expect(stillB.productionConfig?.editingDirectorProvider).toBe('manual')
  })

  it('valida duração de cortes LipSync contra os limites reais do LTX-2.3 sem alterar silenciosamente', async () => {
    const ownerUserId = 'user_p01'
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })

    const hqaBounds = getLtxCutDurationBounds('ltx-2.3-hq-a')
    const origBounds = getLtxCutDurationBounds('ltx-2.3')
    expect(hqaBounds.maxValidatedSec).toBe(24)
    expect(origBounds.maxValidatedSec).toBe(30)

    const tooLongForHqa = validateLipsyncCutDurationConfig(
      { mode: 'custom', targetDurationSec: 28, maxDurationSec: null },
      'ltx-2.3-hq-a',
    )
    expect(tooLongForHqa.ok).toBe(false)
    if (!tooLongForHqa.ok) {
      expect(tooLongForHqa.code).toBe('LIPSYNC_CUT_DURATION_EXCEEDS_WORKFLOW_LIMIT')
    }

    const okForOrig = validateLipsyncCutDurationConfig(
      { mode: 'custom', targetDurationSec: 28, maxDurationSec: 30 },
      'ltx-2.3',
    )
    expect(okForOrig.ok).toBe(true)

    const targetAboveMax = validateLipsyncCutDurationConfig(
      { mode: 'custom', targetDurationSec: 16, maxDurationSec: 12 },
      'ltx-2.3-hq-a',
    )
    expect(targetAboveMax.ok).toBe(false)
    if (!targetAboveMax.ok) {
      expect(targetAboveMax.code).toBe('LIPSYNC_CUT_TARGET_EXCEEDS_MAX')
    }

    // Criação com duração acima do limite do LTX-2.3 HQ-A falha explicitamente (sem clamp silencioso)
    const dir = path.join(tempRoot, 'prod-invalid-cut')
    fs.mkdirSync(dir, { recursive: true })
    await expect(
      orchestrator.createProductionRun({
        ownerUserId,
        projectName: 'Corte Inválido',
        projectFolderPath: dir,
        projectFolderCustomized: true,
        lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
        productionConfig: {
          lipsyncCutDuration: { mode: 'custom', targetDurationSec: 29, maxDurationSec: null },
        },
      }),
    ).rejects.toThrow(/LIPSYNC_CUT_DURATION_EXCEEDS_WORKFLOW_LIMIT/)

    // Criar com LTX-2.3 Original em 28s funciona, mas trocar depois para HQ-A sem ajustar rejeita explicitamente
    const runOrig = await orchestrator.createProductionRun({
      ownerUserId,
      projectName: 'Corte 28s Orig',
      projectFolderPath: dir,
      projectFolderCustomized: true,
      lipsyncWorkflowPreset: 'ltx-2.3',
      productionConfig: {
        lipsyncCutDuration: { mode: 'custom', targetDurationSec: 28, maxDurationSec: 30 },
      },
    })
    expect(() =>
      orchestrator.updateRunSettings(runOrig.run.id, ownerUserId, {
        lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      }),
    ).toThrow(/LIPSYNC_CUT_DURATION_EXCEEDS_WORKFLOW_LIMIT/)
  })

  it('roteia etapas criativas para a IA escolhida (Claude/Codex) sem chamar Antigravity e falha fechado sem fallback silencioso', async () => {
    const claudeCalls: Array<Record<string, unknown>> = []
    const claudeMock = makeConnectedClaudeMock((req) => {
      claudeCalls.push(req)
      if (/pesquisador|research|sources/i.test(String(req.prompt))) {
        return {
          sources: [
            {
              title: 'Concerto Ao Vivo Cinematográfico 1',
              url: 'https://vimeo.com/showcase/concert-lighting-study-1',
              observation: 'Iluminação quente de palco com profundidade de plateia real.',
              originalAdaptation: 'Adaptar contraluces quentes e planos abertos com público real.',
            },
            {
              title: 'Direção Multicâmera DVD 2',
              url: 'https://ascmag.com/articles/multicam-live-concert-framing',
              observation: 'Alternância orgânica entre close vocal e planos da banda.',
              originalAdaptation: 'Usar transições no tempo musical sem cortes mecânicos.',
            },
            {
              title: 'Fotografia Show Ao Vivo 3',
              url: 'https://www.imdb.com/title/tt1234567/technical-lighting',
              observation: 'Lentes médias preservando expressão facial e presença de palco.',
              originalAdaptation: 'Enquadramento vocal limpo em 50mm e 85mm.',
            },
          ],
        }
      }
      return {
        concepts: [
          {
            slotIndex: 1,
            title: 'Noite de Adoração no Auditório',
            artisticConcept: 'Registro ao vivo intimista em arena lotada com luz quente de tungstênio.',
            format: 'live_show',
            musicalJustification: 'A dinâmica crescente pede presença de plateia e banda sincronizada.',
            summaryScript: 'Ato 1 abre com luz baixa sobre o cantor; Ato 2 revela banda e plateia; Ato 3 clímax coral.',
            locations: ['Arena principal lotada com plateia iluminada'],
            wardrobeLooks: ['Jaqueta azul marinho texturizada com camiseta bege'],
            bandParticipation: 'Banda completa ativa ao fundo.',
            microphoneRequirement: 'Microfone dinâmico abaixo do queixo sem obstruir lábios.',
            cinematographyLanguage: 'Câmera na mão orgânica e grua suave sobre a plateia.',
            artistMovementDirection: 'Cantor percorre o proscênio interagindo com o público.',
            lipsyncStrategy: 'Cortes inteligentes acompanhando frases completas.',
            brollStrategy: 'B-rolls de plateia e luzes de palco no Editor com IA.',
            editingStrategy: 'Cortes respirados acompanhando a dinâmica musical.',
            estimatedVocalScenes: 12,
            estimatedBrollScenes: 4,
          },
          {
            slotIndex: 2,
            title: 'Acústico ao Amanhecer',
            artisticConcept: 'Sessão orgânica em galpão de madeira com luz natural matinal.',
            format: 'acoustic',
            musicalJustification: 'Valoriza nuances vocais e proximidade emocional.',
            summaryScript: 'Performance contínua com câmera deslizante ao redor do arranjo acústico.',
            locations: ['Galpão rústico de madeira com janelas amplas'],
            wardrobeLooks: ['Camisa de linho verde-oliva com calça grafite'],
            bandParticipation: 'Formação acústica reduzida.',
            microphoneRequirement: 'Condensador lateral fora da linha da boca.',
            cinematographyLanguage: 'Lentes anamórficas suaves em 24fps.',
            artistMovementDirection: 'Movimento contido próximo ao violão.',
            lipsyncStrategy: 'Planos médios longos nas estrofes.',
            brollStrategy: 'Detalhes de luz solar e texturas naturais no Editor.',
            editingStrategy: 'Ritmo contemplativo.',
            estimatedVocalScenes: 10,
            estimatedBrollScenes: 5,
          },
          {
            slotIndex: 3,
            title: 'Travessia Urbana Noturna',
            artisticConcept: 'Narrativa contemporânea em avenida iluminada pela chuva recente.',
            format: 'hybrid',
            musicalJustification: 'Contraste entre recolhimento urbano e explosão do refrão.',
            summaryScript: 'Caminhada reflexiva intercalada com performance em terraço aberto.',
            locations: ['Terraço panorâmico urbano ao entardecer'],
            wardrobeLooks: ['Sobretudo carvão sobre malha cinza clara'],
            bandParticipation: 'Banda no terraço durante refrões.',
            microphoneRequirement: 'Microfone de mão em ângulo 3/4.',
            cinematographyLanguage: 'Travelling estável e foco seletivo.',
            artistMovementDirection: 'Deslocamento pelo terraço acompanhando o pulso.',
            lipsyncStrategy: 'Frases vocais inteiras sem fragmentação artificial.',
            brollStrategy: 'Cenas urbanas simbólicas criadas no Editor.',
            editingStrategy: 'Montagem dinâmica progressiva.',
            estimatedVocalScenes: 11,
            estimatedBrollScenes: 6,
          },
        ],
      }
    })
    const codexMock = makeConnectedCodexMock()
    const agyMock = makeDisconnectedAgyMock()

    const router = new AiStudioStructuredAiRouter({
      claudeService: claudeMock,
      codexService: codexMock,
      antigravityService: agyMock,
    })

    // 1. CreativeConceptService usando Claude Opus (Antigravity está desconectado e NÃO pode ser chamado!)
    const proj = projectRepository.create({ name: 'Música Claude Opus', projectType: 'music' })
    const run = aiStudioRepository.createRun({
      ownerUserId: 'user_p01',
      projectId: proj.id,
      requestedFormat: 'live_show',
      productionConfig: {
        primaryAiDirector: { provider: 'claude', model: 'opus', effort: 'high' },
        lipsyncCutDuration: { mode: 'intelligent', targetDurationSec: null, maxDurationSec: null },
        brollResolutionStrategy: 'editor_ai',
      },
    })

    const conceptService = new AiStudioCreativeConceptService(undefined, router)
    const conceptRes = await conceptService.generateResearchAndThreeConcepts(
      {
        ownerUserId: 'user_p01',
        projectId: proj.id,
        projectName: proj.name,
        channelId: null,
        run,
        artistProfile: null,
        durationSec: 185,
        officialLyrics: 'Verso 1 da música de teste\nRefrão forte de teste',
        alignedCaptions: [
          { start: 2, end: 10, text: 'Verso 1 da música de teste' },
          { start: 12, end: 22, text: 'Refrão forte de teste' },
        ],
        cutsCount: 13,
        existingResearchSources: [],
        measuredAudioSummary: {
          durationSec: 185,
          firstVocalEntrySec: 2,
          lastVocalExitSec: 175,
          detectedOnsetsCount: 120,
          majorSilenceWindows: [{ start: 10.2, end: 11.8, duration: 1.6 }],
          energyArc15sWindows: [
            { startSec: 0, endSec: 15, avgRms: 0.3 },
            { startSec: 15, endSec: 30, avgRms: 0.5 },
            { startSec: 30, endSec: 45, avgRms: 0.8 },
            { startSec: 45, endSec: 60, avgRms: 0.6 },
          ],
        },
      },
      new AtlasToolsExecutor(),
    )

    expect(conceptRes.concepts).toHaveLength(3)
    expect(claudeCalls.length).toBeGreaterThanOrEqual(2)
    expect(claudeCalls[0]?.model).toBe('opus')
    expect(claudeCalls[0]?.effort).toBe('high')
    expect(agyMock.initialize).not.toHaveBeenCalled()
    expect(agyMock.runAiStudioStructuredStep).not.toHaveBeenCalled()
    expect(codexMock.runChatPrompt).not.toHaveBeenCalled()

    // 2. Codex roteado diretamente quando selecionado
    const codexOutcome = await router.runStructuredStep({
      provider: 'codex',
      stageId: 'visual_bible',
      model: 'gpt-5.4',
      effort: 'medium',
      schemaFile: 'test.json',
      schema: { type: 'object', properties: { ok: { type: 'boolean' } } },
      prompt: 'Retorne {"ok": true}',
      invalidMessage: 'Inválido',
    })
    expect(codexOutcome.provenance.provider).toBe('codex')
    expect(codexMock.runChatPrompt).toHaveBeenCalledTimes(1)

    // 3. Fail-closed: Antigravity desconectado NÃO faz fallback silencioso para Claude nem Codex
    await expect(
      router.runStructuredStep({
        provider: 'antigravity',
        stageId: 'storyboard',
        schemaFile: 'test.json',
        schema: { type: 'object' },
        prompt: 'Teste fail-closed',
        invalidMessage: 'Inválido',
      }),
    ).rejects.toThrow(/AI_PROVIDER_UNAVAILABLE/)

    // 4. Antigravity suporta MCP isolado por sessão (plugin efêmero + --settings), mas offline continua fail-closed sem troca silenciosa
    await expect(
      router.runStructuredStep({
        provider: 'antigravity',
        stageId: 'editing',
        requireScopedMcp: true,
        schemaFile: 'test.json',
        schema: { type: 'object' },
        prompt: 'Teste MCP',
        invalidMessage: 'Inválido',
      }),
    ).rejects.toThrow(/AI_PROVIDER_UNAVAILABLE/)

    // 5. Diagnóstico de provedores reflete o estado real (Claude conectado, Codex conectado, Antigravity offline; todos suportam MCP isolado)
    const liveSummary = await router.getProvidersLiveSummary()
    expect(liveSummary.find((d) => d.provider === 'claude')?.connected).toBe(true)
    expect(liveSummary.find((d) => d.provider === 'codex')?.connected).toBe(true)
    expect(liveSummary.find((d) => d.provider === 'antigravity')?.connected).toBe(false)
    expect(liveSummary.find((d) => d.provider === 'claude')?.supportsScopedMcp).toBe(true)
    expect(liveSummary.find((d) => d.provider === 'codex')?.supportsScopedMcp).toBe(true)
    expect(liveSummary.find((d) => d.provider === 'antigravity')?.supportsScopedMcp).toBe(true)

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      structuredAiRouter: router,
      flowModelsProbeProvider: {
        getHealth: async () => ({ ok: false, version: '0', service: 'stub', authState: 'offline' }) as never,
        capabilities: async () => ({ ok: false, imageModels: [], videoModels: [] }) as never,
        getCredits: async () => ({ ok: false, credits: null }) as never,
      },
    })
    const health = await orchestrator.checkProvidersHealth()
    expect(health.antigravity.available).toBe(false)
    expect(health.aiDirectors?.find((d) => d.provider === 'claude')?.connected).toBe(true)
    expect(health.aiDirectors?.find((d) => d.provider === 'codex')?.connected).toBe(true)
    expect(health.aiDirectors?.find((d) => d.provider === 'antigravity')?.connected).toBe(false)
  })

  it('preserva compatibilidade de produções legadas sem primaryAiDirector nem lipsyncCutDuration', () => {
    const legacyResolved = resolveEffectiveStageDirector(null, 'creative_direction')
    expect(legacyResolved.isLegacyRun).toBe(true)
    expect(legacyResolved.provider).toBe('antigravity')

    // buildMusicalTimelineBackbone com modo inteligente respeita limite real (sem picotar artificialmente em 10.6s)
    const fakeTrack: MusicTrack = {
      id: 'trk-1',
      projectId: 'p-1',
      channelId: null,
      name: 'Faixa Teste',
      originalPath: 'C:/fake/master.wav',
      previewPath: '',
      duration: 36,
      cutMode: 'automatico',
      cuts: [
        { id: 'c1', start: 0, end: 18, label: 'Verso 1 (Canto)', source: 'auto' },
        { id: 'c2', start: 18, end: 36, label: 'Refrão 1 (Canto)', source: 'auto' },
      ],
      captions: [
        { start: 0.5, end: 17.5, text: 'Frase vocal contínua longa do primeiro verso' },
        { start: 18.5, end: 35.5, text: 'Frase vocal contínua longa do primeiro refrão' },
      ],
      captionsLanguage: 'pt',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    const intelligentBackbone = buildMusicalTimelineBackbone({
      track: fakeTrack,
      masterDurationSec: 36,
      lipsyncCutDuration: { mode: 'intelligent', targetDurationSec: null, maxDurationSec: null },
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
    })
    expect(intelligentBackbone).toHaveLength(2)
    expect(intelligentBackbone[0]!.editDurationSec).toBeGreaterThanOrEqual(17)
    expect(intelligentBackbone[0]!.editDurationSec).toBeLessThanOrEqual(18.5)

    const customBackbone = buildMusicalTimelineBackbone({
      track: fakeTrack,
      masterDurationSec: 36,
      lipsyncCutDuration: { mode: 'custom', targetDurationSec: 10, maxDurationSec: 11 },
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
    })
    expect(customBackbone.length).toBeGreaterThan(2)
    expect(customBackbone.every((seg) => seg.editDurationSec <= 11.2)).toBe(true)
  })

  it('corrige contradição de plateia em Show ao vivo/DVD e propaga IA principal + cortes + B-roll no payload do wizard', () => {
    expect(isLiveShowPresentationPreset('live_big_stage')).toBe(true)
    expect(isLiveShowPresentationPreset('cinematic_dvd')).toBe(true)
    expect(isLiveShowPresentationPreset('narrative_clip')).toBe(false)

    const liveBrief = buildArtisticDirectionBrief({
      presentationStyle: 'live_big_stage',
      editorialFormat: 'performance',
      stageOptions: { ...DEFAULT_CREATION_PREFERENCES.stageOptions, audience: true },
      customNotes: '',
    })
    expect(liveBrief.requestedFormat).toBe('live_show')
    expect(liveBrief.userCreativeNotes).toContain('plateia real presente e engajada')
    expect(liveBrief.userCreativeNotes).not.toContain('Sem plateia visível')

    const payload = buildCreateRunPayload({
      projectId: null,
      projectName: 'Piloto Show',
      channelId: 'ch-daniel',
      audioFilePath: 'D:/Musicas/piloto.wav',
      officialLyrics: 'Letra real',
      sunoStyle: 'Live acoustic gospel',
      projectFolderPath: null,
      presentationStyle: 'cinematic_dvd',
      editorialFormat: 'performance',
      stageOptions: { ...DEFAULT_CREATION_PREFERENCES.stageOptions, audience: true },
      customNotes: '',
      aspectRatio: '16:9',
      primaryAiDirector: { provider: 'claude', model: 'opus', effort: 'high' },
      lipsyncCutDuration: { mode: 'intelligent', targetDurationSec: null, maxDurationSec: null },
      brollResolutionStrategy: 'editor_ai',
      imageModel: 'Nano Banana Pro',
      brollModel: 'Veo 3.1 - Fast',
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      autonomyLevel: 'step_by_step',
      finalizationMode: 'review_before_export',
    })

    expect(payload.productionConfig?.primaryAiDirector).toMatchObject({
      provider: 'claude',
      model: 'opus',
      effort: 'high',
    })
    expect(payload.productionConfig?.lipsyncCutDuration?.mode).toBe('intelligent')
    expect(payload.productionConfig?.brollResolutionStrategy).toBe('editor_ai')
    expect(payload.productionConfig?.editingDirectorProvider).toBe('claude')
    // CONF-P05-QUOTA-01 corrigido em P05: `editor_ai` não impõe mais cota fixa de 100% ComfyUI / 0% B-roll
    expect(payload.requestedComfyScenePercent).toBeNull()
    expect(payload.requestedBrollScenePercent).toBeNull()
    // Quando omitido, buildCreateRunPayload não força false — preserva comportamento automático fora do piloto
    expect(payload.startAnalysisOnCreate).toBeUndefined()

    const draftPayload = buildCreateRunPayload({
      projectId: null,
      projectName: 'Piloto Draft',
      channelId: 'ch-daniel',
      audioFilePath: 'D:/Musicas/piloto.wav',
      officialLyrics: 'Letra real',
      sunoStyle: 'Live acoustic gospel',
      projectFolderPath: null,
      presentationStyle: 'cinematic_dvd',
      editorialFormat: 'performance',
      stageOptions: { ...DEFAULT_CREATION_PREFERENCES.stageOptions, audience: true },
      customNotes: '',
      aspectRatio: '16:9',
      primaryAiDirector: { provider: 'claude', model: 'opus', effort: 'high' },
      lipsyncCutDuration: { mode: 'intelligent', targetDurationSec: null, maxDurationSec: null },
      brollResolutionStrategy: 'editor_ai',
      imageModel: 'Nano Banana Pro',
      brollModel: 'Veo 3.1 - Fast',
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      autonomyLevel: 'autonomous_bounded',
      finalizationMode: 'review_before_export',
      startAnalysisOnCreate: false,
    })
    expect(draftPayload.startAnalysisOnCreate).toBe(false)
  })

  it('elimina fragmentação oculta em cortes longos (vocal e instrumental), preserva syncOffsetSec acima de 12s e diferencia catálogo de validação real', async () => {
    const hqaBounds = getLtxCutDurationBounds('ltx-2.3-hq-a')
    const origBounds = getLtxCutDurationBounds('ltx-2.3')
    expect(hqaBounds.catalogMaxSec).toBe(24)
    expect(hqaBounds.realRenderValidatedMaxSec).toBeNull()
    expect(hqaBounds.limitBasis).toBe('catalog_declared_pending_real_render')
    expect(origBounds.catalogMaxSec).toBe(30)
    expect(origBounds.realRenderValidatedMaxSec).toBeNull()

    // Segmento vocal de 25s sob teto 24s divide em 2 partes naturais (~12.5s), NUNCA em 4 fragmentos de 6.25s;
    // segmento instrumental de 18s permanece intacto (sem teto oculto de 12s) e preserva margem acústica (syncOffsetSec > 0)
    const longTrack: MusicTrack = {
      id: 'trk-long',
      projectId: 'proj-long',
      name: 'Faixa Longa',
      originalPath: '/tmp/long.wav',
      previewPath: '/tmp/long.wav',
      duration: 43,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      captions: [
        { start: 0.4, end: 12.2, text: 'Primeira frase vocal longa' },
        { start: 12.6, end: 24.4, text: 'Segunda frase vocal longa' },
      ],
      cuts: [
        { id: 'c1', start: 0, end: 25, label: 'Canto longo', source: 'auto', kind: 'canto' },
        { id: 'c2', start: 25, end: 43, label: 'Instrumental longo', source: 'auto', kind: 'banda' },
      ],
    }

    const backbone = buildMusicalTimelineBackbone({
      track: longTrack,
      masterDurationSec: 43,
      hasBandMembers: true,
      lipsyncCutDuration: { mode: 'intelligent', targetDurationSec: null, maxDurationSec: null },
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
    })

    // 25s vocal -> 2 partes (~12.5s), 18s+ instrumental -> 1 parte intacta (total 3, nunca 5+)
    expect(backbone).toHaveLength(3)
    expect(backbone[0]!.editDurationSec).toBeGreaterThanOrEqual(11.5)
    expect(backbone[1]!.editDurationSec).toBeGreaterThanOrEqual(11.5)
    expect(backbone[2]!.editDurationSec).toBeGreaterThanOrEqual(17.5)
    expect(backbone[2]!.editDurationSec).toBeLessThanOrEqual(19.0)
    // Cortes acima de 12s preservam margem acústica real (antes o teto 11.95 zerava syncOffsetSec)
    expect(backbone[1]!.syncOffsetSec).toBeGreaterThan(0.2)
    expect(backbone[2]!.syncOffsetSec).toBeGreaterThan(0.2)

    // Modo personalizado respeita targetCutSec no planejador natural de cortes
    const plannedCustom = planNaturalMusicCuts({
      analysis: {
        duration: 40,
        sampleRate: 44100,
        frameDuration: 0.1,
        onsets: [0, 8, 16, 24, 32, 40],
        silence: [],
        energy: [],
      },
      masterDurationSec: 40,
      captions: [
        { start: 0.2, end: 15.8, text: 'Bloco um' },
        { start: 16.0, end: 31.8, text: 'Bloco dois' },
        { start: 32.0, end: 39.6, text: 'Bloco três' },
      ],
      minCutSec: 13.5,
      targetCutSec: 16,
      maxCutSec: 18,
    })
    expect(plannedCustom.cuts.length).toBeLessThanOrEqual(3)
    expect(plannedCustom.cuts[0]!.editDurationSec).toBeGreaterThanOrEqual(14)
    expect(plannedCustom.cuts[0]!.editDurationSec).toBeLessThanOrEqual(18)
  })

  it('roteia SingerIdentityTraits via aiRouter sem Antigravity fixo e bloqueia fallback silencioso na revisão multimodal de vídeo', async () => {
    const routerCalls: Array<{ provider: string; stageId: string; imagePaths?: string[] }> = []
    const fakeRouter = {
      runStructuredStep: vi.fn(async (opts: { provider: string; stageId: string; imagePaths?: string[] }) => {
        routerCalls.push({ provider: opts.provider, stageId: opts.stageId, imagePaths: opts.imagePaths })
        return {
          data: {
            faceSummary: 'Adult male singer with warm skin tone',
            hair: 'short wavy dark brown hair',
            beard: 'trimmed full dark beard',
            eyes: 'dark brown',
            neckTattooDescription: 'none',
            neckTattooSide: 'none',
            armTattoos: [],
          },
          provenance: {
            provider: opts.provider as 'claude' | 'codex' | 'antigravity',
            requestedModel: 'opus',
            canonicalModel: 'claude-opus',
            effort: 'low',
            modality: 'claude_cli',
            stageId: opts.stageId as 'visual_bible',
            durationMs: 12,
            executedAt: new Date().toISOString(),
          },
        }
      }),
      getProvidersLiveSummary: vi.fn(async () => []),
    }

    const sheetPath = path.join(tempRoot, 'official-sheet.png')
    fs.writeFileSync(sheetPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))

    const traitsSvc = new SingerIdentityTraitsService({
      aiRouter: fakeRouter,
      cacheDir: path.join(tempRoot, 'traits-cache'),
    })
    const claudeDirector = resolveEffectiveStageDirector(
      { primaryAiDirector: { provider: 'claude', model: 'opus', effort: 'low' } },
      'visual_bible',
    )
    const traits = await traitsSvc.getTraits(
      {
        id: 'art-1',
        channelId: 'ch-1',
        stageName: 'Artista Teste',
        formationType: 'solo',
        permanentCharacterSheetPath: sheetPath,
      } as never,
      claudeDirector,
    )

    expect(routerCalls).toHaveLength(1)
    expect(routerCalls[0]!.provider).toBe('claude')
    expect(routerCalls[0]!.imagePaths?.length).toBe(1)
    expect(traits?.extractedBy).toBe('claude_vision_from_official_character_sheet')

    // Revisão multimodal de MP4 nativo: quando Claude ou Codex está selecionado, NÃO faz fallback silencioso para Antigravity
    const agySpy = {
      initialize: vi.fn(),
      runAiStudioStructuredStep: vi.fn(),
    }
    const legacyTraitsSvc = new SingerIdentityTraitsService({
      agy: agySpy,
      cacheDir: path.join(tempRoot, 'legacy-traits-cache'),
    })
    await expect(legacyTraitsSvc.getTraits({
      stageName: 'Artista Teste',
      permanentCharacterSheetPath: sheetPath,
    } as never, claudeDirector)).resolves.toBeNull()

    const claudeReviewer = createRoutedPerformanceMultimodalReviewer({
      productionConfig: { primaryAiDirector: { provider: 'claude', model: 'opus' } },
      agy: agySpy,
    })
    const res = await claudeReviewer({
      videoPath: sheetPath,
      sceneId: 'S01',
      sceneNumber: 1,
      sceneKind: 'vocal',
      referenceImagePaths: [],
      workDir: tempRoot,
      durationSec: 12,
    })
    expect(res).toBeNull()
    expect(agySpy.initialize).not.toHaveBeenCalled()
    expect(agySpy.runAiStudioStructuredStep).not.toHaveBeenCalled()
  })
})
