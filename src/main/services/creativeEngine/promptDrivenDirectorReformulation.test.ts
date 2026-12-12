import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { craftOriginalCinematicDirection, diagnoseArtistRepetition } from '../../../shared/creativeEngine/cinematicMemory'
import { auditEditingDirectorPromptBias } from '../../../shared/creativeEngine/editingAudit'
import { buildRichMusicalEditingMap, packageMediaIntelligenceForProvider } from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import {
  buildOpenCreativeDirectorPrompt,
  evaluateProfessionalQcScorecard,
  OPEN_CREATIVE_DIRECTOR_RESPONSE_SCHEMA,
} from '../../../shared/creativeEngine/montageLabAndDirector'
import { buildBilingualStockSearchVariants } from '../../../shared/creativeEngine/stockAndResearch'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorTimeline } from '../../../shared/editor/types'
import { startAtlasCentralBroker } from '../aiStudio/mcp/atlasCentralBroker'
import { CreativeDirectorSessionStore } from './CreativeDirectorSessionStore'
import { CreativeToolkitService } from './CreativeToolkitService'
import { FlowExpansionQueueBridge, type FlowExpansionProviderAdapter } from './FlowExpansionQueueBridge'
import { MontageLabService } from './MontageLabService'
import { OpenCreativeEngineOrchestrator } from './OpenCreativeEngineOrchestrator'
import { StockFootageEngineService } from './StockFootageEngineService'

function buildBaseTimeline(): { timeline: EditorTimeline; assets: EditorAsset[] } {
  const assets: EditorAsset[] = [
    {
      id: 'a-v1',
      projectId: 'p-test',
      kind: 'video',
      origin: 'lipsync',
      name: 'V01.mp4',
      sourcePath: 'C:/fake/v01.mp4',
      duration: 6,
      width: 1600,
      height: 896,
      fps: 24,
      hasAudio: false,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      createdAt: '2026-12-04T00:00:00Z',
    },
    {
      id: 'a-b1',
      projectId: 'p-test',
      kind: 'video',
      origin: 'file',
      name: 'B01.mp4',
      sourcePath: 'C:/fake/b01.mp4',
      duration: 6,
      width: 1280,
      height: 720,
      fps: 24,
      hasAudio: false,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      createdAt: '2026-12-04T00:00:00Z',
    },
    {
      id: 'a-aud',
      projectId: 'p-test',
      kind: 'audio',
      origin: 'file',
      name: 'master.wav',
      sourcePath: 'C:/fake/master.wav',
      duration: 12,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      createdAt: '2026-12-04T00:00:00Z',
    },
  ]

  const timeline: EditorTimeline = {
    aspect: '16:9',
    fps: 24,
    tracks: [
      { id: 'tr-cap', kind: 'text', name: 'Legendas', muted: false, locked: false, hidden: false },
      { id: 'tr-txt', kind: 'text', name: 'Títulos', muted: false, locked: false, hidden: false },
      { id: 'tr-fx', kind: 'effect', name: 'Efeitos', muted: false, locked: false, hidden: false },
      { id: 'tr-broll', kind: 'video', name: 'B-roll Veo (Mudo)', muted: true, locked: false, hidden: false },
      { id: 'tr-vocal', kind: 'video', name: 'Vocal (Mudo)', muted: true, locked: false, hidden: false },
      { id: 'tr-audio', kind: 'audio', name: 'Áudio Master', muted: false, locked: true, hidden: false },
    ],
    clips: [
      {
        id: 'c-audio',
        assetId: 'a-aud',
        trackId: 'tr-audio',
        start: 0,
        inPoint: 0,
        outPoint: 12,
        sourceDuration: 12,
        volume: 1,
        muted: false,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: 0,
        fadeOut: 0,
        effects: [],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
        locked: true,
      },
      {
        id: 'c-v1',
        assetId: 'a-v1',
        trackId: 'tr-vocal',
        start: 0,
        inPoint: 0.4,
        outPoint: 4.4,
        sourceDuration: 6,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: 0,
        fadeOut: 0,
        effects: [],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
        aiSlot: {
          runId: 'run-1',
          sceneNumber: 1,
          sceneId: 'V01',
          sceneKind: 'vocal',
          slotStatus: 'qc_approved',
          mediaOrigin: 'lipsync_vocal',
          sceneAssetId: 'a-v1',
          sceneAssetVersion: 1,
          aiBaselineFingerprint: null,
          plannedStartSec: 0,
          plannedEndSec: 4,
          syncOffsetSec: 0.4,
        },
      },
      {
        id: 'c-b1',
        assetId: 'a-b1',
        trackId: 'tr-broll',
        start: 4,
        inPoint: 0,
        outPoint: 5,
        sourceDuration: 6,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: 0,
        fadeOut: 0,
        effects: [],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
      },
    ],
    watermarks: [],
  }

  return { timeline, assets }
}

describe('Atlas AI Director — Reformulação Orientada por Prompt (Fases 1 a 6)', () => {
  let tempRoot = ''

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-prompt-director-'))
  })

  afterEach(() => {
    if (tempRoot && fs.existsSync(tempRoot)) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
      } catch {
        /* Windows file handle grace */
      }
    }
  })

  it('Fase 1: coloca o prompt do usuário como mandato soberano, envia letra integral sem truncamento, mantém biasScore=0 e schema aberto', () => {
    const { timeline } = buildBaseTimeline()
    const longLyrics = Array.from({ length: 320 }, (_, i) => `Verso ${i + 1}: Festa no céu celebrando o nascimento do Rei.`).join('\n')
    const musicalMap = buildRichMusicalEditingMap({ durationSec: 183, estimatedBpm: 112, genreHint: 'Gospel Christmas Swing with Piano' })
    const memoryDiagnosis = diagnoseArtistRepetition({ artistId: 'daniel', history: [] })
    const brief = craftOriginalCinematicDirection({
      musicName: 'Festa no Céu',
      artistName: 'Daniel De Jesus',
      genreOrStyle: 'Upbeat Gospel Christmas Swing, warm piano, brass, celebration',
      lyricsSummary: longLyrics,
      musicalMap,
      memoryDiagnosis,
    })

    // Regressão Festa no Céu: palavra "piano" NÃO pode forçar modo intimista nem injetar "estrada rural"!
    expect(brief.editingRhythm.restraintPreferred).toBe(false)
    expect(brief.stockMediaNeeds.join(' ')).not.toContain('estrada rural')
    expect(brief.stockMediaNeeds.some((q) => /starry|christmas|candle/i.test(q))).toBe(true)

    const userPrompt = 'Transforme este videoclipe em uma produção cinematográfica de altíssimo nível, criando novos vídeos no Google Flow e filmagens externas licenciadas.'
    const toolkit = new CreativeToolkitService({ skipBinaryProbes: true }).getSnapshot()
    const mediaPkg = packageMediaIntelligenceForProvider({
      provider: 'claude',
      clips: [],
    })
    const longBriefing = '  ' + userPrompt + '\n' + 'Decisão musical detalhada.\n'.repeat(1_350) + 'Preservar a última nota.  '
    const prompt = buildOpenCreativeDirectorPrompt({
      projectName: 'Festa no Céu',
      provider: 'claude',
      brief,
      musicalMap,
      mediaPackage: mediaPkg,
      continuity: {
        analyzedClipsCount: 2,
        realMediaInspectedCount: 0,
        issues: [],
        continuityScore: 92,
        visualRepetitionRate: 0,
      },
      memoryDiagnosis,
      toolkitSnapshot: toolkit,
      userInstruction: longBriefing,
      timeline,
      editorProjectId: 'ed-festa-1',
      fullLyrics: longLyrics,
      timedLyrics: [{ start: 3.1, end: 7.8, text: 'Sino tocando longe anuncia a festa' }],
      liveMcpTools: { attached: true, serverName: 'atlas_editor', exposedTools: ['stock_search_media', 'expansion_request_flow_broll'] },
    })

    expect(prompt.indexOf('MANDATO PRINCIPAL SOBERANO')).toBeGreaterThan(0)
    expect(prompt.indexOf(userPrompt)).toBeGreaterThan(0)
    expect(prompt.indexOf(userPrompt)).toBeLessThan(prompt.indexOf('CONTEXTO COMPLETO DA PRODUÇÃO'))
    expect(prompt).toContain('Verso 320:')
    expect(prompt).toContain('stock_search_media')
    expect(auditEditingDirectorPromptBias(prompt).biasScore).toBe(0)
    expect(Object.keys(OPEN_CREATIVE_DIRECTOR_RESPONSE_SCHEMA.properties)).toEqual(
      expect.arrayContaining([
        'summary',
        'authorialDirection',
        'operations',
        'stockQueries',
        'cinematicBrollExpansions',
        'customCompositions',
        'colorGradingPlan',
      ]),
    )
    expect(prompt).toContain(longBriefing)
    expect(prompt).toContain('instructionResults')
  })

  it('Fase 1: Broker Central MCP expõe ferramentas e registra telemetria real de chamadas por sessão', async () => {
    const broker = await startAtlasCentralBroker({
      enforceSingleDbOwner: false,
      ownerKind: 'standalone_broker',
    })
    try {
      const grant = broker.issueSessionToken('user-test', 'editor-director-test')
      const exposed = broker.getExposedToolNames()
      expect(exposed.length).toBeGreaterThan(20)
      expect(exposed).toContain('search_cinematographic_references')
      expect(exposed).toContain('stock_search_media')
      expect(exposed).toContain('expansion_request_flow_broll')
      expect(broker.getSessionToolEvents(grant.token)).toEqual([])
      broker.revokeSessionToken(grant.token)
    } finally {
      await broker.close()
    }
  })

  it('Fase 2: FlowExpansionQueueBridge mescla catálogo+descobertos, revalida com forceRefresh e bloqueia fallback pago silencioso', async () => {
    let probeCalls = 0
    const adapter: FlowExpansionProviderAdapter = {
      async getCapabilities(opts) {
        probeCalls += 1
        // Primeira sonda rápida veio incompleta sem Veo Lite; segunda sonda com forceRefresh devolve o catálogo completo
        if (!opts?.forceRefresh) {
          return {
            directVideo: {
              supported: true,
              models: [],
              discoveredModels: [{ id: 'Veo 3.1 - Quality', label: 'Veo 3.1 - Quality', durations: [8], credits: 100 }],
            },
            imageToVideo: { supported: true, models: [], discoveredModels: [] },
            imageGeneration: { supported: true, models: [] },
            busyWithRunningJob: false,
          } as never
        }
        return {
          directVideo: {
            supported: true,
            models: [{ id: 'Veo 3.1 - Lite [Lower Priority]', label: 'Veo 3.1 - Lite [Lower Priority]', durations: [8], credits: 0 }],
            discoveredModels: [{ id: 'Veo 3.1 - Quality', label: 'Veo 3.1 - Quality', durations: [8], credits: 100 }],
          },
          imageToVideo: {
            supported: true,
            models: [{ id: 'Veo 3.1 - Lite [Lower Priority]', label: 'Veo 3.1 - Lite [Lower Priority]', durations: [8], credits: 0 }],
            discoveredModels: [],
          },
          imageGeneration: { supported: true, models: [] },
          busyWithRunningJob: false,
        } as never
      },
      listFlowProjects: async () => [],
      inspectRemoteFlowProject: async () => null,
      getRemoteJob: async () => null,
      submitImageFrame: async () => ({ ok: false }),
      submitBrollVideo: async () => ({ ok: false }),
      downloadCompletedVideo: async () => ({ ok: false }),
    }

    const bridge = new FlowExpansionQueueBridge({ providerAdapter: adapter })
    const okRes = await bridge.validateModelAndModalityAgainstAccount({
      selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
      generationStrategy: 'text_to_video',
      requiresIdentityContinuity: false,
      hasSuitableExistingReference: false,
      allowFlowNewImages: true,
      flowModalityPolicy: 'free_only',
      requestedDurationSec: 8,
    })

    expect(probeCalls).toBe(2)
    expect(okRes.allowed).toBe(true)
    expect(okRes.resolvedModel).toBe('Veo 3.1 - Lite [Lower Priority]')
    expect(okRes.quotedCredits).toBe(0)

    // Garante que fallback pago continua ESTRITAMENTE bloqueado em free_only
    const paidBlocked = await bridge.validateModelAndModalityAgainstAccount({
      selectedModel: 'Veo 3.1 - Quality',
      generationStrategy: 'text_to_video',
      requiresIdentityContinuity: false,
      hasSuitableExistingReference: false,
      allowFlowNewImages: false,
      flowModalityPolicy: 'free_only',
      requestedDurationSec: 8,
    })
    expect(paidBlocked.allowed).toBe(false)
    expect(paidBlocked.errorCode).toBe('FLOW_PAID_FALLBACK_BLOCKED')
  })

  it('Fase 2: reformulação bilíngue gera variantes em inglês e importa múltiplos arquivos de stock', async () => {
    const variants = buildBilingualStockSearchVariants({
      query: 'céu estrelado noite de natal luzes douradas',
      alternativeQueries: ['candle flame dark room'],
    })
    expect(variants.some((v) => /starry night sky/i.test(v))).toBe(true)
    expect(variants).toContain('candle flame dark room')

    // Prepara biblioteca pessoal com 2 arquivos temáticos distintos e verifica aquisição multi-consulta
    const libDir = path.join(tempRoot, 'personal-stock')
    fs.mkdirSync(libDir, { recursive: true })
    const dummyContent = Buffer.alloc(1024, 0x42)
    fs.writeFileSync(path.join(libDir, 'starry_night_sky.mp4'), dummyContent)
    fs.writeFileSync(path.join(libDir, 'candle_flame_warm.mp4'), Buffer.alloc(1024, 0x43))

    const stockSvc = new StockFootageEngineService({ secretStore: null })
    stockSvc.registerPersonalLibrary({
      id: 'lib-xmas',
      name: 'Acervo Natal',
      rootDir: libDir,
      defaultAuthor: 'Acervo Próprio',
      defaultLicense: 'Personal Commercial Owned',
    })
    const orchestrator = new OpenCreativeEngineOrchestrator({
      stockService: stockSvc,
      stockSecretStore: null,
      sessionStore: new CreativeDirectorSessionStore(path.join(tempRoot, 'sessions')),
      memoryRootDir: path.join(tempRoot, 'memory'),
    })

    const { timeline, assets } = buildBaseTimeline()
    const sess = await orchestrator.directProduction({
      projectId: 'proj-multi-stock',
      projectName: 'Festa no Céu',
      artistId: 'daniel',
      artistName: 'Daniel De Jesus',
      genreOrStyle: 'Gospel Christmas Celebration',
      timeline,
      assets,
      provider: 'claude',
      autonomyMode: 'autonomous_direction',
      userInstruction: 'Crie uma edição natalina cinematográfica com céu estrelado e velas.',
      workRootDir: path.join(tempRoot, 'work'),
      allowedStockSources: ['personal_library'],
      skipMediaRenderInFastMode: true,
      permissions: {
        allowStockFootageSearch: true,
        allowStockDownload: true,
        allowPersonalLibrary: true,
        allowFlowExpansion: false,
      },
      invokeAiProvider: async () => ({
        modelUsed: 'claude-sonnet-4-5',
        canonicalModel: 'claude-sonnet-4-5',
        rawText: JSON.stringify({
          summary: 'Direção autoral natalina com duas filmagens externas complementares.',
          authorialDirection: {
            visualLanguage: 'Celebração natalina anamórfica com contraste quente-frio',
            emotionalIntent: 'Alegria calorosa com respiro contemplativo',
            restraintPreferred: false,
            baseColorGrade: { exposure: 0.04, contrast: 1.1, saturation: 1.05, temperature: 5600, lookName: 'Natal Ouro e Noite' },
          },
          operations: [],
          stockQueries: [
            { query: 'céu estrelado noite', englishQuery: 'starry night sky', mediaKind: 'video', narrativePurpose: 'Abertura celeste' },
            { query: 'vela chama quente', englishQuery: 'candle flame warm', mediaKind: 'video', narrativePurpose: 'Ponte íntima' },
          ],
          editorialNotes: ['Duas filmagens externas escolhidas para abertura e ponte.'],
        }),
      }),
    })

    expect(sess.stockProvenance.length).toBe(2)
    expect(sess.brief.visualLanguage).toContain('Celebração natalina anamórfica')
    expect(sess.montageExperiment.winnerVariantId).toBe('variant-bespoke')
  })

  it('Fases 4 e 5: auto-refinamento fecha lacunas visuais, reposiciona título em colisão com legenda, limpa efeitos atmosféricos e calcula QC dinâmico', () => {
    const { timeline, assets } = buildBaseTimeline()
    // Injeta defeitos reais: lacuna de 0.8s entre V01 (0..4s) e B01 (movido para 4.8s), título colidindo com legenda e efeito atmosférico artificial
    const defective: EditorTimeline = {
      ...timeline,
      clips: [
        ...timeline.clips.map((c) => (c.id === 'c-b1' ? { ...c, start: 4.8 } : c)),
        {
          id: 'c-cap-1',
          assetId: 'text:caption',
          trackId: 'tr-cap',
          start: 0.5,
          inPoint: 0,
          outPoint: 4.5,
          sourceDuration: null,
          volume: 0,
          muted: true,
          fit: 'cover',
          scale: 1,
          opacity: 1,
          fadeIn: 0,
          fadeOut: 0,
          effects: [],
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          role: 'text',
          effectId: null,
          text: { templateId: 'caption', title: 'Legenda sincronizada', subtitle: '', motionId: null, xPercent: 50, yPercent: 86, align: 'center', titleStyle: null, subtitleStyle: null, showPlate: null },
        },
        {
          id: 'c-title-collide',
          assetId: 'text:title-cinematic',
          trackId: 'tr-txt',
          start: 1.0,
          inPoint: 0,
          outPoint: 4.0,
          sourceDuration: null,
          volume: 0,
          muted: true,
          fit: 'cover',
          scale: 1,
          opacity: 1,
          fadeIn: 0,
          fadeOut: 0,
          effects: [],
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          role: 'text',
          effectId: null,
          text: { templateId: 'title-cinematic', title: 'Festa no Céu', subtitle: 'Daniel De Jesus', motionId: null, xPercent: 50, yPercent: 85, align: 'center', titleStyle: null, subtitleStyle: null, showPlate: false },
        },
        {
          id: 'c-fx-artif',
          assetId: 'effect:bits-particles',
          trackId: 'tr-fx',
          start: 0,
          inPoint: 0,
          outPoint: 6,
          sourceDuration: null,
          volume: 0,
          muted: true,
          fit: 'cover',
          scale: 1,
          opacity: 1,
          fadeIn: 0,
          fadeOut: 0,
          effects: [{ id: 'bits-particles', intensity: 0.8 }],
          animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          role: 'effect',
          effectId: 'bits-particles',
          text: null,
        },
      ],
    }

    const musicalMap = buildRichMusicalEditingMap({ durationSec: 12, estimatedBpm: 110, genreHint: 'gospel celebration' })
    const memoryDiagnosis = diagnoseArtistRepetition({ artistId: 'daniel', history: [] })
    const brief = craftOriginalCinematicDirection({
      musicName: 'Festa no Céu',
      artistName: 'Daniel De Jesus',
      genreOrStyle: 'gospel celebration',
      musicalMap,
      memoryDiagnosis,
    })

    const qcBefore = evaluateProfessionalQcScorecard({
      timeline: defective,
      assets,
      brief,
      continuity: { analyzedClipsCount: 2, realMediaInspectedCount: 2, issues: [], continuityScore: 92, visualRepetitionRate: 0 },
      memoryDiagnosis,
      realInspectionPerformed: true,
    })

    expect(qcBefore.approved).toBe(false)
    expect(qcBefore.defects.map((d) => d.code)).toEqual(
      expect.arrayContaining([
        'QC_TIMELINE_VISUAL_GAPS',
        'QC_TITLE_LEGIBILITY_ISSUE',
        'QC_UNSOLICITED_ATMOSPHERIC_POST_FX',
      ]),
    )
    // Legibilidade NÃO é constante 90 quando há colisão real!
    expect(qcBefore.criteria.legibility).toBeLessThan(90)

    const lab = new MontageLabService()
    const refined = lab.runBoundedRefinementCycle({
      timeline: defective,
      assets,
      brief,
      continuity: { analyzedClipsCount: 2, realMediaInspectedCount: 2, issues: [], continuityScore: 92, visualRepetitionRate: 0 },
      memoryDiagnosis,
      realInspectionPerformed: true,
      maxCycles: 2,
    })

    expect(refined.finalQc.overallScore).toBeGreaterThan(qcBefore.overallScore)
    expect(refined.finalQc.defects.some((d) => d.code === 'QC_TIMELINE_VISUAL_GAPS')).toBe(false)
    expect(refined.finalQc.defects.some((d) => d.code === 'QC_TITLE_LEGIBILITY_ISSUE')).toBe(false)
    expect(refined.finalQc.defects.some((d) => d.code === 'QC_UNSOLICITED_ATMOSPHERIC_POST_FX')).toBe(false)
    // Garante que syncOffsetSec do clipe vocal foi 100% preservado!
    const vocalAfter = refined.finalTimeline.clips.find((c) => c.id === 'c-v1')!
    expect(vocalAfter.inPoint - vocalAfter.start).toBeCloseTo(0.4, 2)
  })

  it('Fase 6: persiste sessão autônoma em disco e recupera após reinício respeitando pausa/cancelamento', async () => {
    const storeDir = path.join(tempRoot, 'director-sessions')
    const storeA = new CreativeDirectorSessionStore(storeDir)
    const orchA = new OpenCreativeEngineOrchestrator({
      sessionStore: storeA,
      stockSecretStore: null,
      memoryRootDir: path.join(tempRoot, 'memory'),
    })

    const { timeline, assets } = buildBaseTimeline()
    const saved = await orchA.directProduction({
      projectId: 'proj-restart-test',
      projectName: 'O Muro Caiu',
      artistId: 'daniel',
      artistName: 'Daniel De Jesus',
      genreOrStyle: 'Worship Rock Dramático',
      timeline,
      assets,
      provider: 'manual',
      autonomyMode: 'autonomous_direction',
      userInstruction: 'Clipe dramático com crescente vocal poderosa.',
      workRootDir: path.join(tempRoot, 'work-restart'),
      skipMediaRenderInFastMode: true,
    })
    expect(saved.userPrompt).toBe('Clipe dramático com crescente vocal poderosa.')

    // Simula reinício completo do processo: nova instância sem estado em RAM
    const storeB = new CreativeDirectorSessionStore(storeDir)
    const orchB = new OpenCreativeEngineOrchestrator({
      sessionStore: storeB,
      stockSecretStore: null,
      memoryRootDir: path.join(tempRoot, 'memory'),
    })
    const restored = orchB.getSessionForProject('proj-restart-test')
    expect(restored).not.toBeNull()
    expect(restored?.sessionId).toBe(saved.sessionId)
    expect(restored?.userPrompt).toBe('Clipe dramático com crescente vocal poderosa.')
    expect(restored?.providerUsed).toBe('manual')

    // Marca uma sessão ativa rodando e outra pausada pelo usuário para testar boot recovery
    storeB.saveSession({ ...saved, projectId: 'proj-active', sessionId: 'sess-active', status: 'running', pausedByUser: false, cancelledByUser: false })
    storeB.saveSession({ ...saved, projectId: 'proj-paused', sessionId: 'sess-paused', status: 'running', pausedByUser: true, cancelledByUser: false })
    const resumable = storeB.listResumableSessionsOnBoot()
    expect(resumable.map((s) => s.projectId)).toEqual(['proj-active'])
  })
})
