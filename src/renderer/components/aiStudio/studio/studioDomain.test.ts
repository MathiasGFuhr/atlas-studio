import { describe, expect, it, vi } from 'vitest'
vi.mock('../../../lib/api', () => ({
  getAtlasApi: () => ({}),
  isElectronRuntime: () => false,
}))
import type {
  AiStudioIpcHubData,
  AiStudioIpcRunSummary,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import type { VisualReferenceDependencyNode } from '@shared/aiStudio/visualDependencyEngine'
import {
  buildArtisticDirectionBrief,
  buildCreateRunPayload,
  buildSceneViewModels,
  buildStoryboardPlanningViewModel,
  classifyHubRunBucket,
  classifyReferenceCategory,
  computeProductionProgress,
  CONCEPT_LOCKED_DURING_BIBLE_MESSAGE,
  CONCEPT_SWITCH_CONFIRMATION_MESSAGE,
  DEFAULT_HUB_SORT_MODE,
  extractBpmFromText,
  filterSceneViewModels,
  findActiveOperation,
  formatDurationHuman,
  formatTimecode,
  getRecentOperationStatus,
  groupHubRunsByChannel,
  HUB_NO_CHANNEL_GROUP_ID,
  HUB_SORT_OPTIONS,
  isHubRunFinalized,
  loadHubSortMode,
  mergeHubDataPreservingUnchangedRuns,
  mergeWorkspaceSnapshotPreservingUnchanged,
  pickProductionThumbnailPath,
  requiresManualBillingConfirmation,
  resolveEffectiveConceptLock,
  resolveHubRunOccurrences,
  resolveReferenceCardProgress,
  resolveSceneCardProgress,
  resolveSceneFrameStatusUi,
  resolveSceneVideoStatusUi,
  saveHubSortMode,
  sortHubRuns,
  STORYBOARD_PLANNING_STEPS,
  translateFlowMediaPipelineStage,
  translateLiveActivity,
  translateProductionState,
  translateReferenceStatus,
} from './studioDomain'
import { formatFlowSceneStatus, resolveFlowVideoSceneCardProgress } from '../../flow/flowDesignHelpers'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { StudioCardGenerationProgressOverlay } from './studioDesign'
import { StudioHubView } from './StudioHubView'
import {
  StudioHubOccurrencePill,
  StudioHubOccurrencesContent,
} from './StudioHubOccurrencesDrawer'
import { StudioMediaProductionModule } from './StudioMediaProductionModule'
import { StudioOverviewModule } from './StudioOverviewModule'
import { StudioStoryboardPlanningProgress } from './StudioStoryboardPlanningProgress'

function makeBaseNode(
  overrides: Partial<VisualReferenceDependencyNode>,
): VisualReferenceDependencyNode {
  return {
    refId: 'ref-test',
    bracketTag: null,
    label: 'Referência teste',
    chainKind: 'singer_chain',
    nodeKind: 'singer_wardrobe',
    entityKey: 'singer',
    upstreamRefIds: [],
    dependentRefIds: [],
    dependentSceneIds: [],
    status: 'approved',
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    currentVersion: 1,
    currentLocalPath: 'C:\\tmp\\ref.png',
    currentRelativePath: '04_Referencias/ref.png',
    currentSha256: 'abc',
    currentFileSize: 1024,
    currentMimeType: 'image/png',
    flowImageMetaId: null,
    externalJobId: null,
    sourceOrigins: [],
    versionHistory: [],
    staleUpstream: false,
    staleNotices: [],
    updatedAt: '2026-11-29T12:00:00.000Z',
    ...overrides,
  }
}

function makeSnapshot(
  overrides?: Partial<AiStudioIpcWorkspaceSnapshot>,
): AiStudioIpcWorkspaceSnapshot {
  return {
    run: {
      id: 'run-1',
      ownerUserId: 'user-1',
      projectId: 'proj-1',
      channelId: 'ch-1',
      trackId: 'tr-1',
      sunoStyle: 'Worship contemporâneo, 76 BPM, piano e violão',
      userCreativeNotes: '',
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      autonomyLevel: 'concept_and_refs',
      requestedBrollCount: null,
      status: 'producing',
      productionState: 'generating',
      imageModel: 'Nano Banana 2.1',
      brollModel: 'Veo 3.1 - Fast (Lower Priority)',
      approvedConceptId: 'concept-1',
      activeVisualBibleVersion: 1,
      knowledgeBundleHash: null,
      workspaceFolderPath: 'C:\\Projetos\\AbbaPai',
      lastCheckpointStep: 'storyboard_planned',
      agentConversationId: null,
      errorMessage: null,
      createdAt: '2026-11-29T10:00:00.000Z',
      updatedAt: '2026-11-29T12:00:00.000Z',
    },
    project: {
      id: 'proj-1',
      name: 'Abba, Pai',
      description: '',
      channelId: 'ch-1',
      channelName: 'Daniel de Jesus',
      songLyrics: 'Abba, Pai...',
      projectFolderPath: 'C:\\Projetos\\AbbaPai',
    },
    artistProfile: null,
    track: {
      id: 'tr-1',
      name: 'Abba, Pai.wav',
      originalPath: 'C:\\Projetos\\AbbaPai\\01_Audio\\master.wav',
      previewPath: 'C:\\Projetos\\AbbaPai\\01_Audio\\master.wav',
      audioAvailable: true,
      duration: 218.4,
      captions: [
        { start: 0, end: 5, text: 'Abba, Pai' },
        { start: 5, end: 12, text: 'Eu pertenço a Ti' },
      ],
      cuts: [
        { id: 'c1', start: 0, end: 12, label: 'Intro', kind: 'instrumental' },
        { id: 'c2', start: 12, end: 30, label: 'Verso 1', kind: 'vocal' },
      ],
      lowConfidenceCueCount: 0,
    },
    concepts: [
      {
        id: 'concept-1',
        runId: 'run-1',
        projectId: 'proj-1',
        slotIndex: 0,
        title: 'Santuário de Luz Quente',
        format: 'live_show',
        musicalJustification: 'Intimidade crescente',
        summaryScript: 'Performance em palco circular intimista',
        locations: ['Palco central amadeirado'],
        wardrobeLooks: ['Jaqueta terrosa'],
        bandAndMicSetup: 'Banda completa + microfone condensador',
        cinematographyLanguage: 'Lentes anamórficas quentes',
        artistMovementDirection: 'Movimentação natural no centro',
        editingStrategy: 'Cortes musicais nos tempos fortes',
        researchReferences: [],
        estimatedResources: {
          vocalScenes: 26,
          brollScenes: 12,
          estimatedFlowCredits: 0,
          estimatedGpuMinutes: 40,
        },
        status: 'approved',
        createdAt: '2026-11-29T10:05:00.000Z',
        updatedAt: '2026-11-29T10:10:00.000Z',
      },
    ],
    researchSources: [],
    visualBible: {
      id: 'vb-1',
      runId: 'run-1',
      projectId: 'proj-1',
      version: 1,
      geographyAndFloorPlan: 'Palco em madeira e pedra',
      materialsAndPalette: ['Âmbar quente', 'Grafite profundo'],
      lightingDirection: 'Contraluz volumétrico quente',
      plausibleOpticsAndFramings: ['50mm close emocional'],
      wardrobeByRole: { Cantor: 'Camisa de linho escura' },
      stagePositionsRule: 'Cantor ao centro',
      cameraRules: ['Nunca obstruir lábios'],
      lockedReferenceIds: ['ref-01', 'ref-02'],
      approvedBy: 'user',
      createdAt: '2026-11-29T10:15:00.000Z',
    },
    dependencyGraph: {
      flowProjectId: 'fp-1',
      flowProjectTitle: 'Abba, Pai',
      validation: { valid: true, topologicalOrder: ['perm-1', 'ref-01', 'ref-02'], issues: [] },
      graph: {
        projectId: 'proj-1',
        runId: 'run-1',
        schemaVersion: '1.0.0',
        updatedAt: '2026-11-29T11:00:00.000Z',
        scenes: {},
        nodes: {
          'perm-1': makeBaseNode({
            refId: 'perm-1',
            label: 'CharacterSheet Oficial',
            nodeKind: 'permanent_singer_identity',
            status: 'permanent_registered',
          }),
          'ref-01': makeBaseNode({
            refId: 'ref-01',
            label: 'Cantor — Figurino principal',
            nodeKind: 'singer_wardrobe',
            status: 'approved',
            currentLocalPath: 'C:\\tmp\\singer.png',
          }),
          'ref-02': makeBaseNode({
            refId: 'ref-02',
            label: 'Plano geral mestre do palco',
            nodeKind: 'stage_master_composition',
            status: 'approved',
            currentLocalPath: 'C:\\tmp\\stage.png',
          }),
        },
      },
    },
    storyboardScenes: [
      {
        id: 'sc-1',
        runId: 'run-1',
        projectId: 'proj-1',
        sceneNumber: 1,
        sceneKind: 'vocal_lipsync',
        intervalClass: 'lead_vocal',
        requiresLipSync: true,
        editStartSec: 0,
        editEndSec: 8,
        genStartSec: 0,
        genEndSec: 8.5,
        syncOffsetSec: 0,
        flowPrompt: 'Prompt frame V01',
        ltxPrompt: 'Prompt ltx V01',
        veoPrompt: '',
        attributes: {
          sceneId: 'V01',
          category: 'VOCAL_PERFORMANCE',
          lyricExcerpt: 'Abba, Pai',
          musicalSection: 'Verso 1',
          referenceIds: ['ref-01', 'ref-02'],
        },
        updatedAt: '2026-11-29T11:30:00.000Z',
      },
      {
        id: 'sc-2',
        runId: 'run-1',
        projectId: 'proj-1',
        sceneNumber: 2,
        sceneKind: 'broll',
        intervalClass: 'instrumental',
        requiresLipSync: false,
        editStartSec: 8,
        editEndSec: 16,
        genStartSec: 8,
        genEndSec: 16,
        syncOffsetSec: 0,
        flowPrompt: 'Prompt frame B01',
        ltxPrompt: '',
        veoPrompt: 'Prompt veo B01',
        attributes: {
          sceneId: 'B01',
          category: 'NARRATIVE_BROLL',
          musicalSection: 'Ponte instrumental',
          referenceIds: ['ref-02'],
        },
        updatedAt: '2026-11-29T11:30:00.000Z',
      },
    ],
    sceneAssets: [],
    approvals: [],
    costLedger: [],
    asyncJobs: [],
    generationReferenceAudits: [],
    referenceBatch: null,
    memories: [],
    editorProject: null,
    watchdogLeases: [],
    queueStatus: {
      flow_image: { queued: 0, running: false },
      flow_video: { queued: 0, running: false },
      comfy_lipsync: { queued: 0, running: false },
    },
    ...overrides,
  }
}

describe('studioDomain — traduções, progresso e filtros do Clipe com IA', () => {
  it('traduz estados técnicos para português natural sem vazar códigos internos', () => {
    expect(translateProductionState('generating').shortLabel).toBe('Em produção')
    expect(translateProductionState('reference_review').label).toContain('referências')
    expect(translateProductionState('failed').tone).toBe('danger')
    expect(translateProductionState('exported').tone).toBe('success')
  })

  it('traduz atividade em tempo real em linguagem humana clara para jobs ativos', () => {
    const snap = makeSnapshot({
      asyncJobs: [
        {
          jobId: 'j1',
          requestId: 'r1',
          ownerUserId: 'u1',
          projectId: 'proj-1',
          runId: 'run-1',
          toolName: 'flow_generate_scene_frame',
          targetRefId: null,
          sceneNumber: 1,
          providerJobId: null,
          status: 'running',
          progressPercent: 45,
          stageLabel: 'executing_scene_frame',
          lastCheckpoint: null,
          errorCode: null,
          errorMessage: null,
          createdAt: '2026-11-29T12:00:00.000Z',
          updatedAt: '2026-11-29T12:01:00.000Z',
        },
      ],
    })
    const activity = translateLiveActivity(snap)
    expect(activity.isActive).toBe(true)
    expect(activity.headline).toContain('frame inicial da cena V01')
    expect(activity.headline).not.toContain('executing_')
  })

  it('calcula progresso real consolidado nas 11 frentes da produção', () => {
    const snap = makeSnapshot()
    const report = computeProductionProgress(snap)
    expect(report.stages).toHaveLength(11)
    expect(report.approvedRefsCount).toBe(2)
    expect(report.totalGeneratableRefsCount).toBe(2)
    expect(report.totalScenesCount).toBe(2)
    expect(report.overallPercent).toBeGreaterThanOrEqual(35)
    expect(report.overallPercent).toBeLessThan(100)
  })

  it('classifica corretamente as categorias de referências visuais', () => {
    expect(
      classifyReferenceCategory(makeBaseNode({ nodeKind: 'permanent_singer_identity' })),
    ).toBe('official_identity')
    expect(
      classifyReferenceCategory(makeBaseNode({ roleCategory: 'microphone', label: 'Microfone oficial' })),
    ).toBe('microphone')
    expect(
      classifyReferenceCategory(makeBaseNode({ nodeKind: 'stage_master_composition' })),
    ).toBe('stage_master')
    expect(
      classifyReferenceCategory(makeBaseNode({ nodeKind: 'complementary_architecture' })),
    ).toBe('perspectives')
    expect(
      classifyReferenceCategory(makeBaseNode({ nodeKind: 'band_ensemble' })),
    ).toBe('full_band')
    expect(
      classifyReferenceCategory(makeBaseNode({ nodeKind: 'musician_wardrobe' })),
    ).toBe('musicians')
    expect(translateReferenceStatus(makeBaseNode({ status: 'approved', approvalSource: 'autonomous_ai_qc' })).label).toBe(
      'Aprovada (QC IA)',
    )
  })

  it('filtra cenas do storyboard por categoria, status e busca textual', () => {
    const snap = makeSnapshot()
    const vms = buildSceneViewModels(snap)
    expect(vms).toHaveLength(2)
    expect(filterSceneViewModels(vms, 'singer', '')).toHaveLength(1)
    expect(filterSceneViewModels(vms, 'broll', '')).toHaveLength(1)
    expect(filterSceneViewModels(vms, 'all', 'abba')).toHaveLength(1)
    expect(filterSceneViewModels(vms, 'waiting', '')).toHaveLength(2)
  })

  it('prioriza thumbnail de plano geral mestre quando não há frame de cena', () => {
    const snap = makeSnapshot()
    expect(pickProductionThumbnailPath(snap)).toBe('C:\\tmp\\stage.png')
  })

  it('serializa direção artística da Etapa B no payload sem exigir tetos financeiros manuais', () => {
    const brief = buildArtisticDirectionBrief({
      presentationStyle: 'worship',
      editorialFormat: 'hybrid',
      stageOptions: {
        fullBand: true,
        singerMovement: true,
        audience: false,
        multicam: true,
        stageLighting: true,
        cinematicIntro: true,
      },
      customNotes: 'Luz quente suave.',
    })
    expect(brief.requestedFormat).toBe('live_show')
    expect(brief.userCreativeNotes).toContain('Worship')
    expect(brief.userCreativeNotes).toContain('Híbrido')
    expect(brief.userCreativeNotes).not.toContain('Sem plateia visível')

    const payload = buildCreateRunPayload({
      projectId: null,
      projectName: 'Nova Música',
      channelId: 'ch-1',
      audioFilePath: 'C:\\musica.wav',
      officialLyrics: 'Letra teste',
      sunoStyle: 'Worship 72 BPM',
      projectFolderPath: null,
      presentationStyle: 'auto',
      editorialFormat: 'performance',
      stageOptions: {
        fullBand: true,
        singerMovement: true,
        audience: false,
        multicam: true,
        stageLighting: true,
        cinematicIntro: false,
      },
      customNotes: '',
      aspectRatio: '16:9',
      imageModel: 'Nano Banana 2.1',
      brollModel: 'Veo 3.1',
      autonomyLevel: 'concept_and_refs',
    })
    expect(payload.requestedFormat).toBe('ai_decides')
    expect(payload.lipsyncWorkflowPreset).toBe('ltx-2.3-hq-a')
    expect(payload.imageModel).toBe('Nano Banana 2.1')
  })

  it('classifica buckets do Hub e formata tempos/BPM corretamente', () => {
    const baseSummary: AiStudioIpcRunSummary = {
      run: makeSnapshot().run,
      projectName: 'Abba, Pai',
      projectFolderPath: null,
      artistName: 'Daniel de Jesus',
      trackName: 'Abba, Pai.wav',
      trackDurationSec: 218.4,
      conceptsCount: 3,
      scenesCount: 45,
      assetsCount: 6,
      activeJobsCount: 0,
      editorProjectId: null,
    }
    expect(classifyHubRunBucket(baseSummary)).toBe('in_progress')
    expect(
      classifyHubRunBucket({ ...baseSummary, run: { ...baseSummary.run, productionState: 'paused' } }),
    ).toBe('paused')
    expect(
      classifyHubRunBucket({ ...baseSummary, run: { ...baseSummary.run, productionState: 'reference_review' } }),
    ).toBe('needs_review')
    expect(
      classifyHubRunBucket({ ...baseSummary, run: { ...baseSummary.run, productionState: 'exported' } }),
    ).toBe('completed')

    expect(formatTimecode(218.4)).toBe('03:38')
    expect(formatTimecode(65.3, true)).toBe('01:05.3')
    expect(formatDurationHuman(125)).toBe('2m 05s')
    expect(extractBpmFromText('Worship 76 BPM, piano')).toBe(76)
  })

  it('traduz atividade ao vivo e progresso do lote automático de frames em português simples', () => {
    const baseSnap = makeSnapshot()
    const snap = makeSnapshot({
      sceneAssets: [
        {
          id: 'asset-v01',
          ownerUserId: 'user-1',
          projectId: 'proj-1',
          runId: 'run-1',
          sceneNumber: 1,
          sceneId: 'V01',
          assetRole: 'frame_image',
          version: 1,
          localPath: 'C:\\tmp\\v01.png',
          relativePath: '06_Imagens/v01.png',
          sha256: 'sha-v01',
          fileSize: 1024,
          mimeType: 'image/png',
          width: 1920,
          height: 1080,
          durationSec: null,
          fps: null,
          provider: 'google_flow_flowpilot',
          modelUsed: 'Nano Banana 2.1',
          externalJobId: 'job-1',
          promptUsed: 'V01 prompt',
          creditsUsed: 0,
          usdUsed: 0,
          sourceOrigins: [],
          qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
          approvalStatus: 'approved',
          pilotQcAccepted: true,
          lockedByHuman: false,
          createdAt: '2026-11-29T12:00:05.000Z',
          updatedAt: '2026-11-29T12:00:05.000Z',
        },
        ...baseSnap.sceneAssets,
      ],
      sceneFrameBatch: {
        batchId: 'framebatch_live_1',
        ownerUserId: 'user-1',
        projectId: 'proj-1',
        runId: 'run-1',
        authorizationId: 'auth-1',
        approvalMode: 'autonomous',
        status: 'running',
        currentPhase: 'generating',
        currentSceneNumber: 1,
        currentSceneId: 'V01',
        nextSceneNumber: 2,
        nextSceneId: 'B02',
        currentStageLabel: 'Gerando frame da cena V01...',
        maxRetriesPerScene: 3,
        orderedSceneNumbers: [1, 2],
        items: {},
        totalTargets: 2,
        completedCount: 1,
        generatedCount: 1,
        approvedCount: 1,
        rejectedCount: 0,
        pendingCount: 1,
        creditsUsedInBatch: 2,
        imagesGeneratedInBatch: 1,
        startedWithFreeModality: false,
        startedAt: '2026-11-29T12:00:00.000Z',
        elapsedMs: 12000,
        lastResumedAt: '2026-11-29T12:00:00.000Z',
        pausedAt: null,
        finishedAt: null,
        errorMessage: null,
        recentActivity: [],
        updatedAt: '2026-11-29T12:00:12.000Z',
      },
    })

    const live = translateLiveActivity(snap)
    expect(live.isActive).toBe(true)
    expect(live.headline).toContain('V01')
    expect(live.detail).toContain('1 de 2')

    // Visual Renaissance H3: pausa do usuário vence o lote ainda marcado como "running" (sem "45 %" fantasma).
    const pausedLive = translateLiveActivity({ ...snap, run: { ...snap.run, productionState: 'paused' } })
    expect(pausedLive.isActive).toBe(false)
    expect(pausedLive.headline).toBe('Produção pausada pelo usuário.')
    expect(pausedLive.targetModule).toBe('production')

    const progress = computeProductionProgress(snap)
    const framesStep = progress.stages.find((s) => s.id === 'frames')
    expect(framesStep?.status).toBe('in_progress')
    expect(framesStep?.percent).toBe(50)
  })

  it('traduz todos os estados de frame e vídeo B-roll (Frame → QC → Vídeo) com UX explícita', () => {
    const snap = makeSnapshot({
      storyboardScenes: [
        {
          id: 'sc-b1',
          runId: 'run-1',
          projectId: 'proj-1',
          sceneNumber: 1,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 5,
          genStartSec: 0,
          genEndSec: 5,
          syncOffsetSec: 0,
          flowPrompt: 'Janela sob chuva',
          ltxPrompt: '',
          veoPrompt: 'Chuva na janela',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL' },
          updatedAt: '2026-11-29T12:00:00.000Z',
        },
      ],
      sceneAssets: [],
    })
    const vm = buildSceneViewModels(snap)[0]!

    // Estados do frame
    expect(resolveSceneFrameStatusUi(vm, null).label).toBe('Frame pendente')
    expect(
      resolveSceneFrameStatusUi(vm, {
        sceneNumber: 1,
        sceneId: 'B01',
        category: 'NARRATIVE_BROLL',
        orderIndex: 0,
        status: 'generating',
        attempts: 1,
        maxAttempts: 3,
        currentJobId: null,
        providerJobId: null,
        latestAssetId: null,
        latestVersion: 0,
        lastError: null,
        lastQcScore: null,
        lastQcSummary: null,
        lastQcRejectionReasons: [],
        promptRevisedCount: 0,
        updatedAt: '2026-11-29T12:00:00.000Z',
      }).label,
    ).toBe('Gerando frame')
    expect(
      resolveSceneFrameStatusUi(vm, {
        sceneNumber: 1,
        sceneId: 'B01',
        category: 'NARRATIVE_BROLL',
        orderIndex: 0,
        status: 'evaluating_existing',
        attempts: 0,
        maxAttempts: 3,
        currentJobId: null,
        providerJobId: null,
        latestAssetId: null,
        latestVersion: 0,
        lastError: null,
        lastQcScore: null,
        lastQcSummary: null,
        lastQcRejectionReasons: [],
        promptRevisedCount: 0,
        updatedAt: '2026-11-29T12:00:00.000Z',
      }).label,
    ).toBe('QC avaliando frame')
    expect(
      resolveSceneFrameStatusUi(vm, {
        sceneNumber: 1,
        sceneId: 'B01',
        category: 'NARRATIVE_BROLL',
        orderIndex: 0,
        status: 'generating',
        attempts: 2,
        maxAttempts: 3,
        currentJobId: null,
        providerJobId: null,
        latestAssetId: null,
        latestVersion: 0,
        lastError: null,
        lastQcScore: null,
        lastQcSummary: null,
        lastQcRejectionReasons: [],
        promptRevisedCount: 1,
        updatedAt: '2026-11-29T12:00:00.000Z',
      }).label,
    ).toBe('Regenerando frame')

    // Estados do vídeo B-roll + banners explícitos
    expect(resolveSceneVideoStatusUi(vm, null)?.label).toBe('Vídeo aguardando frame aprovado')
    const readyUi = resolveSceneVideoStatusUi(vm, {
      sceneNumber: 1,
      sceneId: 'B01',
      category: 'NARRATIVE_BROLL',
      orderIndex: 0,
      status: 'approved',
      attempts: 1,
      maxAttempts: 3,
      currentJobId: null,
      providerJobId: null,
      latestAssetId: null,
      latestVersion: 1,
      lastError: null,
      lastQcScore: 95,
      lastQcSummary: 'OK',
      lastQcRejectionReasons: [],
      promptRevisedCount: 0,
      videoStatus: 'ready_to_generate',
      updatedAt: '2026-11-29T12:00:00.000Z',
    })
    expect(readyUi?.label).toBe('Vídeo pronto para gerar')
    expect(readyUi?.bannerText).toBe('Frame aprovado · iniciando vídeo automaticamente')

    const genUi = resolveSceneVideoStatusUi(vm, {
      sceneNumber: 1,
      sceneId: 'B01',
      category: 'NARRATIVE_BROLL',
      orderIndex: 0,
      status: 'approved',
      attempts: 1,
      maxAttempts: 3,
      currentJobId: null,
      providerJobId: null,
      latestAssetId: null,
      latestVersion: 1,
      lastError: null,
      lastQcScore: 95,
      lastQcSummary: 'OK',
      lastQcRejectionReasons: [],
      promptRevisedCount: 0,
      videoStatus: 'generating',
      updatedAt: '2026-11-29T12:00:00.000Z',
    })
    expect(genUi?.label).toBe('Gerando vídeo B-roll')
    expect(genUi?.bannerText).toBe('Vídeo B-roll em geração')

    const doneUi = resolveSceneVideoStatusUi(vm, {
      sceneNumber: 1,
      sceneId: 'B01',
      category: 'NARRATIVE_BROLL',
      orderIndex: 0,
      status: 'approved',
      attempts: 1,
      maxAttempts: 3,
      currentJobId: null,
      providerJobId: null,
      latestAssetId: null,
      latestVersion: 1,
      lastError: null,
      lastQcScore: 95,
      lastQcSummary: 'OK',
      lastQcRejectionReasons: [],
      promptRevisedCount: 0,
      videoStatus: 'completed',
      updatedAt: '2026-11-29T12:00:00.000Z',
    })
    expect(doneUi?.label).toBe('Vídeo concluído')
    expect(doneUi?.bannerText).toBe('Vídeo concluído')

    const pausedUi = resolveSceneVideoStatusUi(vm, {
      sceneNumber: 1,
      sceneId: 'B01',
      category: 'NARRATIVE_BROLL',
      orderIndex: 0,
      status: 'approved',
      attempts: 1,
      maxAttempts: 3,
      currentJobId: null,
      providerJobId: null,
      latestAssetId: null,
      latestVersion: 1,
      lastError: null,
      lastQcScore: 95,
      lastQcSummary: 'OK',
      lastQcRejectionReasons: [],
      promptRevisedCount: 0,
      videoStatus: 'paused_needs_intervention',
      lastVideoError: 'Saldo insuficiente',
      updatedAt: '2026-11-29T12:00:00.000Z',
    })
    expect(pausedUi?.label).toBe('Vídeo pausado aguardando intervenção')
    expect(pausedUi?.diagnostic).toBe('Saldo insuficiente')

    // Atividade ao vivo durante geração de vídeo B-roll
    const liveVideo = translateLiveActivity(
      makeSnapshot({
        sceneFrameBatch: {
          batchId: 'fb-vid-1',
          ownerUserId: 'user-1',
          projectId: 'proj-1',
          runId: 'run-1',
          approvalMode: 'autonomous',
          autoChainBrollVideos: true,
          status: 'running',
          currentPhase: 'generating_broll_video',
          currentSceneNumber: 1,
          currentSceneId: 'B01',
          nextSceneNumber: 2,
          nextSceneId: 'B02',
          currentStageLabel: 'Gerando vídeo B-roll da cena B01...',
          maxRetriesPerScene: 3,
          orderedSceneNumbers: [1, 2],
          items: {},
          totalTargets: 2,
          completedCount: 0,
          generatedCount: 2,
          approvedCount: 2,
          rejectedCount: 0,
          pendingCount: 0,
          brollTotalScenes: 2,
          brollFramesApprovedCount: 2,
          brollFramesPendingCount: 0,
          brollVideosGeneratingCount: 1,
          brollVideosCompletedCount: 0,
          brollVideosErrorCount: 0,
          creditsUsedInBatch: 0,
          imagesGeneratedInBatch: 0,
          startedAt: '2026-11-29T12:00:00.000Z',
          elapsedMs: 5000,
          lastResumedAt: '2026-11-29T12:00:00.000Z',
          pausedAt: null,
          finishedAt: null,
          errorMessage: null,
          updatedAt: '2026-11-29T12:00:05.000Z',
        },
      }),
    )
    expect(liveVideo.isActive).toBe(true)
    expect(liveVideo.headline).toContain('vídeo B-roll')
    expect(liveVideo.detail).toContain('0/2 vídeos B-roll concluídos')
  })

  it('traduz estados intermediários reais do pipeline Flow em Referências, Frames, B-roll e Flow Studio', () => {
    // 1. Mapa completo de estágios explícitos
    expect(translateFlowMediaPipelineStage('generating_in_flow').label).toBe('Gerando no Flow')
    expect(translateFlowMediaPipelineStage('completed_in_flow').label).toBe('Concluída no Flow')
    expect(translateFlowMediaPipelineStage('downloading').label).toBe('Baixando')
    expect(translateFlowMediaPipelineStage('saved_in_atlas').label).toBe('Salva no Atlas')
    expect(translateFlowMediaPipelineStage('evaluating_quality').label).toBe('Avaliando qualidade')
    expect(translateFlowMediaPipelineStage('approved').label).toBe('Aprovada')
    expect(translateFlowMediaPipelineStage('rejected').label).toBe('Reprovada')
    expect(translateFlowMediaPipelineStage('reconciling').label).toBe('Reconciliando no Flow')

    // 2. Referência salva localmente em disco enquanto QC ainda roda em paralelo
    const savedNode = makeBaseNode({
      refId: 'ref-cenario-1',
      status: 'generated_pending_human_review',
      currentLocalPath: '/proj/05_Referencias_Visuais/ref-cenario-1_v1.png',
    })
    const makeRefBatchItem = (pipelineStage: NonNullable<import('@shared/aiStudio/ipcTypes').ReferenceBatchItemState['pipelineStage']>) => ({
      refId: 'ref-cenario-1',
      label: 'Cenário 1',
      topoIndex: 0,
      status: pipelineStage === 'evaluating_quality' ? ('qc_reviewing' as const) : ('generating' as const),
      pipelineStage,
      attempts: 1,
      maxAttempts: 3,
      currentJobId: 'j1',
      providerJobId: 'fp-1',
      latestVersion: 1,
      lastError: null,
      lastQcScore: null,
      lastQcSummary: null,
      lastQcRejectionReasons: [],
      promptRevisedCount: 0,
      updatedAt: '2026-12-01T12:00:00.000Z',
    })

    expect(translateReferenceStatus(savedNode, makeRefBatchItem('generating_in_flow')).label).toBe('Gerando no Flow')
    expect(translateReferenceStatus(savedNode, makeRefBatchItem('completed_in_flow')).label).toBe('Concluída no Flow')
    expect(translateReferenceStatus(savedNode, makeRefBatchItem('downloading')).label).toBe('Baixando')
    expect(translateReferenceStatus(savedNode, makeRefBatchItem('saved_in_atlas')).label).toBe('Salva no Atlas')
    const evalUi = translateReferenceStatus(savedNode, makeRefBatchItem('evaluating_quality'))
    expect(evalUi.label).toBe('Avaliando qualidade')
    expect(evalUi.pulsing).toBe(true)

    // 3. Storyboard frame & B-roll com framePipelineStage / videoPipelineStage explícitos
    const snap = makeSnapshot({
      storyboardScenes: [
        {
          id: 'sc-stage-1',
          runId: 'run-1',
          projectId: 'proj-1',
          sceneNumber: 1,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 5,
          genStartSec: 0,
          genEndSec: 5,
          syncOffsetSec: 0,
          flowPrompt: 'Janela chuvosa',
          ltxPrompt: '',
          veoPrompt: 'Chuva na janela',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL' },
          updatedAt: '2026-12-01T12:00:00.000Z',
        },
      ],
    })
    const vm = buildSceneViewModels(snap)[0]!
    const baseFrameItem = {
      sceneNumber: 1,
      sceneId: 'B01',
      category: 'NARRATIVE_BROLL' as const,
      orderIndex: 0,
      status: 'generating' as const,
      attempts: 1,
      maxAttempts: 3,
      currentJobId: null,
      providerJobId: null,
      latestAssetId: null,
      latestVersion: 1,
      lastError: null,
      lastQcScore: null,
      lastQcSummary: null,
      lastQcRejectionReasons: [],
      promptRevisedCount: 0,
      updatedAt: '2026-12-01T12:00:00.000Z',
    }
    expect(resolveSceneFrameStatusUi(vm, { ...baseFrameItem, framePipelineStage: 'generating_in_flow' }).label).toBe('Gerando no Flow')
    expect(resolveSceneFrameStatusUi(vm, { ...baseFrameItem, framePipelineStage: 'completed_in_flow' }).label).toBe('Concluída no Flow')
    expect(resolveSceneFrameStatusUi(vm, { ...baseFrameItem, framePipelineStage: 'downloading' }).label).toBe('Baixando')
    expect(resolveSceneFrameStatusUi(vm, { ...baseFrameItem, framePipelineStage: 'saved_in_atlas' }).label).toBe('Salva no Atlas')
    expect(resolveSceneFrameStatusUi(vm, { ...baseFrameItem, framePipelineStage: 'evaluating_quality' }).label).toBe('Avaliando qualidade')
    expect(resolveSceneVideoStatusUi(vm, { ...baseFrameItem, videoPipelineStage: 'completed_in_flow' })?.label).toBe('Concluída no Flow')
    expect(resolveSceneVideoStatusUi(vm, { ...baseFrameItem, videoPipelineStage: 'downloading' })?.label).toBe('Baixando')
    expect(resolveSceneVideoStatusUi(vm, { ...baseFrameItem, videoPipelineStage: 'saved_in_atlas' })?.label).toBe('Salva no Atlas')

    // 4. Flow Studio SceneCard status helper
    expect(formatFlowSceneStatus('generating_image', 'image_only', 'generating_in_flow').label).toBe('Gerando no Flow')
    expect(formatFlowSceneStatus('generating_image', 'image_only', 'completed_in_flow').label).toBe('Concluída no Flow')
    expect(formatFlowSceneStatus('generating_image', 'image_only', 'downloading').label).toBe('Baixando')
    expect(formatFlowSceneStatus('completed', 'image_only', 'saved_in_atlas').label).toBe('Salva no Atlas')
    expect(formatFlowSceneStatus('paused', 'image_only', 'reconciling').label).toBe('Reconciliando no Flow')
  })

  it('resolve barra de progresso central nos cards de Referências, Storyboard, Produção de Mídia e Flow Studio com estados reais e modo indeterminado sem % falsa', () => {
    const plannedNode = makeBaseNode({ refId: 'ref-cenario-1', status: 'planned', currentLocalPath: null })
    const savedBeforeQcNode = makeBaseNode({
      refId: 'ref-cenario-1',
      status: 'generated_pending_human_review',
      currentLocalPath: '/proj/04_Referencias/ref-cenario-1_v1.png',
    })
    const makeRefBatch = (
      itemOverrides: Partial<import('@shared/aiStudio/ipcTypes').ReferenceBatchItemState>,
    ): import('@shared/aiStudio/ipcTypes').ReferenceBatchRecord => ({
      batchId: 'rb-1',
      ownerUserId: 'user-1',
      projectId: 'proj-1',
      runId: 'run-1',
      approvalMode: 'autonomous',
      status: 'running',
      currentPhase: 'generating',
      currentRefId: 'ref-cenario-1',
      nextRefId: null,
      nextRefLabel: null,
      currentStageLabel: 'Gerando',
      authorizationId: 'auth-1',
      maxRetriesPerRef: 3,
      orderedRefIds: ['ref-cenario-1'],
      items: {
        'ref-cenario-1': {
          refId: 'ref-cenario-1',
          label: 'Cenário 1',
          topoIndex: 0,
          status: 'pending',
          attempts: 0,
          maxAttempts: 3,
          currentJobId: null,
          providerJobId: null,
          lastError: null,
          lastQcScore: null,
          lastQcSummary: null,
          lastQcRejectionReasons: [],
          promptRevisedCount: 0,
          updatedAt: '2026-12-01T12:00:00.000Z',
          ...itemOverrides,
        },
      },
      totalTargets: 1,
      completedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      pendingCount: 1,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 0,
      startedAt: '2026-12-01T12:00:00.000Z',
      elapsedMs: 1000,
      lastResumedAt: null,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      updatedAt: '2026-12-01T12:00:01.000Z',
    })

    // 1. Referências Visuais: todos os 5 estados reais (sempre indeterminados -> percent === null)
    const refQueued = resolveReferenceCardProgress(plannedNode, makeRefBatch({ status: 'pending', pipelineStage: 'queued' }))
    expect(refQueued?.label).toBe('Na fila')
    expect(refQueued?.percent).toBeNull()

    const refGen = resolveReferenceCardProgress(plannedNode, makeRefBatch({ status: 'generating', pipelineStage: 'generating_in_flow', attempts: 1 }))
    expect(refGen?.label).toBe('Gerando no Flow')
    expect(refGen?.percent).toBeNull()

    const refDl = resolveReferenceCardProgress(plannedNode, makeRefBatch({ status: 'generating', pipelineStage: 'downloading', attempts: 1 }))
    expect(refDl?.label).toBe('Baixando')
    expect(refDl?.percent).toBeNull()

    // Imagem já salva em disco enquanto QC roda em paralelo -> exibe "Avaliando qualidade" sem esconder imagem
    const refQc = resolveReferenceCardProgress(
      savedBeforeQcNode,
      makeRefBatch({ status: 'qc_reviewing', pipelineStage: 'evaluating_quality', attempts: 1 }),
    )
    expect(refQc?.label).toBe('Avaliando qualidade')
    expect(refQc?.percent).toBeNull()

    const refRetry = resolveReferenceCardProgress(
      plannedNode,
      makeRefBatch({ status: 'generating', pipelineStage: 'generating_in_flow', attempts: 2 }),
    )
    expect(refRetry?.label).toBe('Tentando novamente')
    expect(refRetry?.percent).toBeNull()

    // Referência salva aguardando aprovação humana (lote parado) -> sem overlay
    expect(resolveReferenceCardProgress(savedBeforeQcNode, null, null)).toBeNull()

    // 2. Storyboard & Produção de Mídia (frames + vídeos B-roll)
    const snap = makeSnapshot({
      storyboardScenes: [
        {
          id: 'sc-prog-1',
          runId: 'run-1',
          projectId: 'proj-1',
          sceneNumber: 1,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 5,
          genStartSec: 0,
          genEndSec: 5,
          syncOffsetSec: 0,
          flowPrompt: 'Janela sob chuva',
          ltxPrompt: '',
          veoPrompt: 'Chuva suave',
          attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL' },
          updatedAt: '2026-12-01T12:00:00.000Z',
        },
      ],
    })
    const vm = buildSceneViewModels(snap)[0]!
    const makeFrameBatch = (
      itemOverrides: Partial<import('@shared/aiStudio/ipcTypes').SceneFrameBatchItemState>,
    ): import('@shared/aiStudio/ipcTypes').SceneFrameBatchRecord => ({
      batchId: 'fb-prog-1',
      ownerUserId: 'user-1',
      projectId: 'proj-1',
      runId: 'run-1',
      approvalMode: 'autonomous',
      autoChainBrollVideos: true,
      status: 'running',
      currentPhase: 'generating',
      currentSceneNumber: 1,
      currentSceneId: 'B01',
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'Gerando',
      maxRetriesPerScene: 3,
      orderedSceneNumbers: [1],
      items: {
        '1': {
          sceneNumber: 1,
          sceneId: 'B01',
          category: 'NARRATIVE_BROLL',
          orderIndex: 0,
          status: 'pending',
          attempts: 0,
          maxAttempts: 3,
          currentJobId: null,
          providerJobId: null,
          latestAssetId: null,
          latestVersion: 0,
          lastError: null,
          lastQcScore: null,
          lastQcSummary: null,
          lastQcRejectionReasons: [],
          promptRevisedCount: 0,
          updatedAt: '2026-12-01T12:00:00.000Z',
          ...itemOverrides,
        },
      },
      totalTargets: 1,
      completedCount: 0,
      generatedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      pendingCount: 1,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 0,
      startedAt: '2026-12-01T12:00:00.000Z',
      elapsedMs: 1000,
      lastResumedAt: null,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      updatedAt: '2026-12-01T12:00:01.000Z',
    })

    expect(resolveSceneCardProgress(vm, makeFrameBatch({ status: 'pending' }))?.label).toBe('Na fila')
    expect(resolveSceneCardProgress(vm, makeFrameBatch({ status: 'generating', framePipelineStage: 'generating_in_flow', attempts: 1 }))?.label).toBe('Gerando no Flow')
    expect(resolveSceneCardProgress(vm, makeFrameBatch({ status: 'generating', framePipelineStage: 'downloading', attempts: 1 }))?.label).toBe('Baixando')
    expect(resolveSceneCardProgress(vm, makeFrameBatch({ status: 'qc_reviewing', framePipelineStage: 'evaluating_quality', attempts: 1 }))?.label).toBe('Avaliando qualidade')
    expect(resolveSceneCardProgress(vm, makeFrameBatch({ status: 'generating', framePipelineStage: 'generating_in_flow', attempts: 2 }))?.label).toBe('Tentando novamente')

    // Vídeo B-roll gerando e baixando
    const vidGen = resolveSceneCardProgress(
      vm,
      makeFrameBatch({ status: 'approved', videoStatus: 'generating', videoPipelineStage: 'generating_in_flow', videoAttempts: 1 }),
    )
    expect(vidGen?.label).toBe('Gerando no Flow')
    expect(vidGen?.mediaKind).toBe('video')
    expect(vidGen?.percent).toBeNull()

    const vidDl = resolveSceneCardProgress(
      vm,
      makeFrameBatch({ status: 'approved', videoStatus: 'generating', videoPipelineStage: 'downloading', videoAttempts: 1 }),
    )
    expect(vidDl?.label).toBe('Baixando')
    expect(vidDl?.mediaKind).toBe('video')

    // 3. Flow Studio SceneCard progress resolver
    expect(
      resolveFlowVideoSceneCardProgress(
        { status: 'queued', mode: 'image_only', pipelineStage: null, errorMessage: null, jobs: [] },
        'image',
      )?.label,
    ).toBe('Na fila')
    expect(
      resolveFlowVideoSceneCardProgress(
        { status: 'generating_image', mode: 'image_only', pipelineStage: 'generating_in_flow', errorMessage: null, jobs: [] },
        'image',
      )?.label,
    ).toBe('Gerando no Flow')
    expect(
      resolveFlowVideoSceneCardProgress(
        { status: 'generating_video', mode: 'direct_video', pipelineStage: 'downloading', errorMessage: null, jobs: [] },
        'video',
      )?.label,
    ).toBe('Baixando')
    expect(
      resolveFlowVideoSceneCardProgress(
        { status: 'paused', mode: 'image_only', pipelineStage: 'reconciling', errorMessage: null, jobs: [] },
        'image',
      )?.label,
    ).toBe('Tentando novamente')

    // 4. Componente visual StudioCardGenerationProgressOverlay: indeterminado vs porcentagem real
    const indeterminateHtml = renderToStaticMarkup(
      createElement(StudioCardGenerationProgressOverlay, {
        label: 'Gerando no Flow',
        percent: null,
        hasMediaBehind: false,
      }),
    )
    expect(indeterminateHtml).toContain('Gerando no Flow')
    expect(indeterminateHtml).toContain('data-indeterminate="true"')
    expect(indeterminateHtml).toContain('atlas-progress-indeterminate')
    expect(indeterminateHtml).not.toContain('aria-valuenow=')
    expect(indeterminateHtml.replace(/<[^>]+>/g, '')).not.toContain('%')

    const realPercentHtml = renderToStaticMarkup(
      createElement(StudioCardGenerationProgressOverlay, {
        label: 'Baixando',
        percent: 64,
        hasMediaBehind: true,
      }),
    )
    expect(realPercentHtml).toContain('Baixando')
    expect(realPercentHtml).toContain('data-indeterminate="false"')
    expect(realPercentHtml).toContain('aria-valuenow="64"')
    expect(realPercentHtml).toContain('64%')
  })

  it('constrói e renderiza estado de progresso do Storyboard (topo e estado vazio) com etapas, contadores reais e barra honesta', () => {
    // Verifica todas as 9 etapas oficiais configuradas
    expect(STORYBOARD_PLANNING_STEPS.map((s) => s.label)).toEqual([
      'Aguardando referências visuais mínimas',
      'Organizando referências aprovadas',
      'Analisando estrutura musical',
      'Dividindo a música em cenas',
      'Classificando cenas vocais, instrumentais e narrativas',
      'Montando cobertura completa',
      'Gerando prompts sincronizados',
      'Validando continuidade e consistência',
      'Finalizando storyboard',
    ])

    // 1. Aguardando referências visuais mínimas com lote ativo (1 de 2 referências aprovadas = 50% real)
    const waitingSnap = makeSnapshot({
      storyboardScenes: [],
      referenceBatch: {
        batchId: 'ref-batch-wait',
        ownerUserId: 'user-1',
        projectId: 'proj-1',
        runId: 'run-1',
        authorizationId: 'auth-1',
        approvalMode: 'autonomous',
        status: 'running',
        currentPhase: 'generating',
        currentRefId: 'ref-2',
        nextRefId: null,
        nextRefLabel: null,
        currentStageLabel: 'Gerando cenário...',
        maxRetriesPerRef: 3,
        orderedRefIds: ['ref-1', 'ref-2'],
        items: {},
        totalTargets: 2,
        completedCount: 1,
        approvedCount: 1,
        rejectedCount: 0,
        pendingCount: 1,
        creditsUsedInBatch: 0,
        imagesGeneratedInBatch: 1,
        startedWithFreeModality: true,
        startedAt: '2026-12-01T12:00:00.000Z',
        elapsedMs: 3000,
        lastResumedAt: null,
        pausedAt: null,
        finishedAt: null,
        errorMessage: null,
        updatedAt: '2026-12-01T12:00:03.000Z',
      },
      dependencyGraph: {
        flowProjectId: 'fp-1',
        flowProjectTitle: 'Abba, Pai',
        validation: { valid: true, topologicalOrder: ['ref-1', 'ref-2'], issues: [] },
        graph: {
          runId: 'run-1',
          projectId: 'proj-1',
          schemaVersion: '1.0.0',
          updatedAt: '2026-12-01T12:00:00.000Z',
          scenes: {},
          nodes: {
            'ref-1': makeBaseNode({ refId: 'ref-1', status: 'approved', nodeKind: 'singer_wardrobe' }),
            'ref-2': makeBaseNode({ refId: 'ref-2', status: 'planned', nodeKind: 'stage_master_composition' }),
          },
        },
      },
    })
    const waitingVm = buildStoryboardPlanningViewModel(waitingSnap, false)
    expect(waitingVm.mode).toBe('waiting_references')
    expect(waitingVm.currentStepLabel).toBe('Aguardando referências visuais mínimas')
    expect(waitingVm.percent).toBe(50)
    expect(waitingVm.indeterminate).toBe(false)
    expect(waitingVm.replaceEmptyState).toBe(true)
    expect(waitingVm.showTopBanner).toBe(true)
    expect(waitingVm.counters.map((c) => c.label)).toEqual(['1 de 2 referências aprovadas'])
    expect(waitingVm.steps[0]).toMatchObject({
      id: 'waiting_references',
      status: 'active',
    })

    // 2. Planejamento ativo em etapa sem % confiável (Analisando estrutura musical) -> barra INDETERMINADA sem %
    const analyzingSnap = makeSnapshot({
      storyboardScenes: [],
      storyboardPlanning: {
        active: true,
        stage: 'storyboard_musical_analysis',
        stageLabel: 'Analisando áudio master e estrutura musical...',
        progressPercent: 12, // legado heurístico que NÃO deve virar % falso
        hasReliablePercent: false,
        realPercent: null,
        approvedReferencesCount: 2,
        totalReferencesCount: 2,
        plannedScenesCount: 0,
        totalScenesCount: 0,
        generatedPromptsCount: 0,
        totalPromptsCount: 0,
        activeSpecialists: ['Inteligência Musical', 'Edição Audiovisual'],
        startedAt: '2026-12-01T12:00:00.000Z',
        completedAt: null,
        errorMessage: null,
      },
    })
    const analyzingVm = buildStoryboardPlanningViewModel(analyzingSnap, false)
    expect(analyzingVm.mode).toBe('planning')
    expect(analyzingVm.currentStepLabel).toBe('Analisando estrutura musical')
    expect(analyzingVm.percent).toBeNull()
    expect(analyzingVm.indeterminate).toBe(true)
    expect(analyzingVm.replaceEmptyState).toBe(true)
    expect(analyzingVm.showTopBanner).toBe(true)
    expect(analyzingVm.steps.map((s) => s.id)).not.toContain('waiting_references')
    expect(analyzingVm.steps.find((s) => s.id === 'organizing_references')?.status).toBe('done')
    expect(analyzingVm.steps.find((s) => s.id === 'storyboard_musical_analysis')?.status).toBe('active')
    expect(analyzingVm.steps.find((s) => s.id === 'dividing_scenes')?.status).toBe('pending')

    const liveAnalyzing = translateLiveActivity(analyzingSnap)
    expect(liveAnalyzing.isActive).toBe(true)
    expect(liveAnalyzing.detail).not.toContain('12%')

    const emptyIndeterminateHtml = renderToStaticMarkup(
      createElement(StudioStoryboardPlanningProgress, {
        vm: analyzingVm,
        variant: 'empty_state',
      }),
    )
    expect(emptyIndeterminateHtml).toContain('data-testid="storyboard-planning-empty-state"')
    expect(emptyIndeterminateHtml).toContain('Analisando estrutura musical')
    expect(emptyIndeterminateHtml).toContain('data-indeterminate="true"')
    expect(emptyIndeterminateHtml).toContain('atlas-progress-indeterminate')
    expect(emptyIndeterminateHtml).not.toContain('aria-valuenow=')
    expect(emptyIndeterminateHtml.replace(/<[^>]+>/g, '')).not.toContain('%')

    // 3. Planejamento ativo em etapa com progresso real contável (prompts: 16 de 24 = 67% real)
    const promptsSnap = makeSnapshot({
      storyboardPlanning: {
        active: true,
        stage: 'storyboard_prompts',
        stageLabel: '16 de 24 prompts gerados (2/3 lotes)...',
        progressPercent: 74,
        hasReliablePercent: true,
        realPercent: 67,
        approvedReferencesCount: 6,
        totalReferencesCount: 6,
        plannedScenesCount: 24,
        totalScenesCount: 24,
        generatedPromptsCount: 16,
        totalPromptsCount: 24,
        activeSpecialists: ['Engenharia de Prompts', 'Continuidade Visual'],
        startedAt: '2026-12-01T12:00:00.000Z',
        completedAt: null,
        errorMessage: null,
      },
      dependencyGraph: {
        flowProjectId: 'fp-1',
        flowProjectTitle: 'Abba, Pai',
        validation: { valid: true, topologicalOrder: ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'], issues: [] },
        graph: {
          runId: 'run-1',
          projectId: 'proj-1',
          schemaVersion: '1.0.0',
          updatedAt: '2026-12-01T12:00:00.000Z',
          scenes: {},
          nodes: {
            r1: makeBaseNode({ refId: 'r1', status: 'approved' }),
            r2: makeBaseNode({ refId: 'r2', status: 'approved' }),
            r3: makeBaseNode({ refId: 'r3', status: 'approved' }),
            r4: makeBaseNode({ refId: 'r4', status: 'approved' }),
            r5: makeBaseNode({ refId: 'r5', status: 'approved' }),
            r6: makeBaseNode({ refId: 'r6', status: 'approved' }),
          },
        },
      },
    })
    const promptsVm = buildStoryboardPlanningViewModel(promptsSnap, false)
    expect(promptsVm.mode).toBe('planning')
    expect(promptsVm.currentStepLabel).toBe('Gerando prompts sincronizados')
    expect(promptsVm.percent).toBe(67)
    expect(promptsVm.indeterminate).toBe(false)
    expect(promptsVm.showTopBanner).toBe(true)
    expect(promptsVm.counters.map((c) => c.label)).toEqual([
      '6 de 6 referências aprovadas',
      '24 de 24 cenas planejadas',
      '16 de 24 prompts gerados',
    ])

    const topBannerHtml = renderToStaticMarkup(
      createElement(StudioStoryboardPlanningProgress, {
        vm: promptsVm,
        variant: 'top_banner',
        isReplanning: true,
      }),
    )
    expect(topBannerHtml).toContain('data-testid="storyboard-planning-top-banner"')
    expect(topBannerHtml).toContain('Replanejando storyboard em andamento')
    expect(topBannerHtml).toContain('Gerando prompts sincronizados')
    expect(topBannerHtml).toContain('67%')
    expect(topBannerHtml).toContain('data-indeterminate="false"')
    expect(topBannerHtml).toContain('6 de 6 referências aprovadas')
    expect(topBannerHtml).toContain('24 de 24 cenas planejadas')
    expect(topBannerHtml).toContain('16 de 24 prompts gerados')

    const emptyDeterminateHtml = renderToStaticMarkup(
      createElement(StudioStoryboardPlanningProgress, {
        vm: promptsVm,
        variant: 'empty_state',
      }),
    )
    expect(emptyDeterminateHtml).toContain('67%')
    expect(emptyDeterminateHtml).toContain('aria-valuenow="67"')
    expect(emptyDeterminateHtml.replace(/<[^>]+>/g, '')).toContain('6 de 6 referências aprovadas')
    expect(emptyDeterminateHtml.replace(/<[^>]+>/g, '')).toContain('24 de 24 cenas planejadas')
    expect(emptyDeterminateHtml.replace(/<[^>]+>/g, '')).toContain('16 de 24 prompts gerados')

    // 4. Todas as referências aprovadas e planejamento ocioso -> estado vazio padrão pronto para ação manual
    const idleReadySnap = makeSnapshot({
      storyboardScenes: [],
      run: { ...makeSnapshot().run, productionState: 'reference_review' },
      dependencyGraph: promptsSnap.dependencyGraph,
      storyboardPlanning: {
        active: false,
        stage: 'idle',
        stageLabel: 'Aguardando planejamento do storyboard.',
        progressPercent: 0,
        activeSpecialists: [],
        startedAt: null,
        completedAt: null,
        errorMessage: null,
      },
    })
    const idleVm = buildStoryboardPlanningViewModel(idleReadySnap, false)
    expect(idleVm.mode).toBe('idle')
    expect(idleVm.replaceEmptyState).toBe(false)
    expect(idleVm.showTopBanner).toBe(false)

    // Ao clicar em Planejar Storyboard (planningBusy=true), já transiciona imediatamente para estado de progresso
    const clickedVm = buildStoryboardPlanningViewModel(idleReadySnap, true)
    expect(clickedVm.mode).toBe('planning')
    expect(clickedVm.currentStepId).toBe('organizing_references')
    expect(clickedVm.indeterminate).toBe(true)
    expect(clickedVm.percent).toBeNull()
    expect(clickedVm.replaceEmptyState).toBe(true)
    expect(clickedVm.showTopBanner).toBe(true)
  })

  it('classifica ocorrências na Central de Produções sem blocos vermelhos nos cards e preserva detalhes completos na gaveta de histórico', () => {
    const baseSummary: AiStudioIpcRunSummary = {
      run: makeSnapshot().run,
      projectName: 'Abba, Pai',
      projectFolderPath: 'C:\\Projetos\\AbbaPai',
      artistName: 'Daniel de Jesus',
      trackName: 'Abba, Pai.wav',
      trackDurationSec: 218,
      conceptsCount: 3,
      scenesCount: 24,
      assetsCount: 12,
      consumption: {
        flowCreditsConsumed: 0,
        imagesGeneratedCount: 12,
        videosGeneratedCount: 0,
        comfyJobsCount: 0,
        runpodUsdConsumed: 0,
      },
      activeApproval: null,
      activeJobsCount: 1,
      editorProjectId: null,
    }

    // 1. Produção limpa sem ocorrências -> nenhum indicador no card
    const cleanOcc = resolveHubRunOccurrences(baseSummary)
    expect(cleanOcc.totalCount).toBe(0)
    expect(cleanOcc.cardIndicator).toBeNull()
    expect(cleanOcc.hasRealBlocker).toBe(false)
    expect(classifyHubRunBucket(baseSummary)).toBe('in_progress')

    // 2. Falha transitória em recuperação automática -> indicador discreto "Recuperação automática", sem virar erro
    const recoveringSummary: AiStudioIpcRunSummary = {
      ...baseSummary,
      diagnostics: [
        {
          id: 'diag-trans-1',
          timestamp: '2026-12-01T15:00:00.000Z',
          runId: 'run-1',
          projectId: 'proj-1',
          projectName: 'Abba, Pai',
          stage: 'frames',
          service: 'flowpilot',
          sceneNumber: 3,
          sceneId: 'V03',
          jobId: 'job-t1',
          failureDomain: 'provider_transient',
          code: 'FLOW_SESSION_BUSY',
          provedOrProbableCause: 'Sessão ocupada no FlowPilot.',
          recoverable: true,
          nextRetryAt: null,
          automaticActionTaken: 'Reagendado automaticamente na fila.',
          needsHumanIntervention: false,
          recommendedHumanAction: null,
          rawErrorExcerpt: 'FLOW_SESSION_BUSY: HTTP 409 raw stack trace',
          occurrenceStatus: 'auto_recovering',
        },
      ],
    }
    const recoveringOcc = resolveHubRunOccurrences(recoveringSummary)
    expect(recoveringOcc.autoRecoveringCount).toBe(1)
    expect(recoveringOcc.hasRealBlocker).toBe(false)
    expect(recoveringOcc.cardIndicator?.kind).toBe('auto_recovering')
    expect(recoveringOcc.cardIndicator?.label).toBe('Recuperação automática')
    expect(classifyHubRunBucket(recoveringSummary)).toBe('in_progress')

    const recoveringPillHtml = renderToStaticMarkup(
      createElement(StudioHubOccurrencePill, {
        occurrences: recoveringOcc,
        onOpen: () => {},
      }),
    )
    expect(recoveringPillHtml).toContain('Recuperação automática')
    expect(recoveringPillHtml).not.toContain('bg-danger')
    expect(recoveringPillHtml).not.toContain('FLOW_SESSION_BUSY')

    // 3. Ocorrência antiga já resolvida -> indicador neutro discreto "1 ocorrência", sem "Atenção necessária"
    const resolvedSummary: AiStudioIpcRunSummary = {
      ...baseSummary,
      run: { ...baseSummary.run, productionState: 'exported' },
      activeJobsCount: 0,
      diagnostics: [
        {
          ...recoveringSummary.diagnostics![0]!,
          id: 'diag-res-1',
          occurrenceStatus: 'resolved',
          resolutionNote: 'Frame inicial da cena já gerado com sucesso.',
        },
      ],
    }
    const resolvedOcc = resolveHubRunOccurrences(resolvedSummary)
    expect(resolvedOcc.resolvedCount).toBe(1)
    expect(resolvedOcc.hasRealBlocker).toBe(false)
    expect(resolvedOcc.cardIndicator?.kind).toBe('resolved_history')
    expect(resolvedOcc.cardIndicator?.label).toBe('1 ocorrência')
    expect(classifyHubRunBucket(resolvedSummary)).toBe('completed')

    // 4. Bloqueio real ativo de proteção contra custo inesperado -> aviso discreto "Atenção necessária" no card e proteção detalhada na gaveta
    const costBlockedSummary: AiStudioIpcRunSummary = {
      ...baseSummary,
      run: { ...baseSummary.run, productionState: 'paused' },
      activeJobsCount: 0,
      diagnostics: [
        {
          id: 'diag-cost-1',
          timestamp: '2026-12-01T15:10:00.000Z',
          runId: 'run-1',
          projectId: 'proj-1',
          projectName: 'Abba, Pai',
          stage: 'performances',
          service: 'comfyui_runpod',
          sceneNumber: null,
          sceneId: 'V01',
          jobId: 'job-c1',
          failureDomain: 'provider_quota_or_auth',
          code: 'BUDGET_LIMIT_REACHED',
          provedOrProbableCause:
            'Proteção de orçamento RunPod ativada: o custo projetado ultrapassa o teto USD autorizado.',
          recoverable: true,
          nextRetryAt: null,
          automaticActionTaken: 'Execução de GPU pausada preventivamente antes de ultrapassar o orçamento autorizado.',
          needsHumanIntervention: true,
          recommendedHumanAction: 'Abra a produção para revisar ou ampliar o orçamento RunPod.',
          rawErrorExcerpt: '[BUDGET_LIMIT_REACHED] projectedUsd=12.50 approvedMaxRunpodUsd=10.00',
          occurrenceStatus: 'action_required',
          isUnexpectedCostAlert: true,
        },
        resolvedSummary.diagnostics![0]!,
      ],
    }
    const costBlockedOcc = resolveHubRunOccurrences(costBlockedSummary)
    expect(costBlockedOcc.actionRequiredCount).toBe(1)
    expect(costBlockedOcc.resolvedCount).toBe(1)
    expect(costBlockedOcc.totalCount).toBe(2)
    expect(costBlockedOcc.hasActiveCostGuard).toBe(true)
    expect(costBlockedOcc.hasRealBlocker).toBe(true)
    expect(costBlockedOcc.cardIndicator?.kind).toBe('action_required')
    expect(costBlockedOcc.cardIndicator?.label).toBe('Atenção necessária')
    expect(costBlockedOcc.cardIndicator?.secondaryLabel).toBe('Proteção de custo')
    expect(classifyHubRunBucket(costBlockedSummary)).toBe('error')

    // Card pill: discreto, sem bloco vermelho nem mensagem técnica crua
    const cardPillHtml = renderToStaticMarkup(
      createElement(StudioHubOccurrencePill, {
        occurrences: costBlockedOcc,
        onOpen: () => {},
      }),
    )
    expect(cardPillHtml).toContain('Atenção necessária')
    expect(cardPillHtml).toContain('Proteção de custo')
    expect(cardPillHtml).not.toContain('bg-danger')
    expect(cardPillHtml).not.toContain('text-danger')
    expect(cardPillHtml).not.toContain('projectedUsd=12.50')

    // Gaveta de histórico sob demanda: preserva todas as ocorrências, banner de custo e log técnico completo
    const drawerHtml = renderToStaticMarkup(
      createElement(StudioHubOccurrencesContent, {
        item: costBlockedSummary,
      }),
    )
    expect(drawerHtml).toContain('data-testid="hub-occurrences-drawer-content"')
    expect(drawerHtml).toContain('data-testid="hub-occurrences-cost-guard-banner"')
    expect(drawerHtml).toContain('Proteção contra custo inesperado ativa')
    expect(drawerHtml).toContain('BUDGET_LIMIT_REACHED')
    expect(drawerHtml).toContain('projectedUsd=12.50 approvedMaxRunpodUsd=10.00')
    expect(drawerHtml).toContain('Frame inicial da cena já gerado com sucesso.')
  })

  it('hidrata operação ativa de Bíblia Visual e outras etapas do backend ao retornar à produção e na Central de Produções', () => {
    const runningArtSnap = makeSnapshot({
      visualBible: null,
      activeOperations: [
        {
          operationId: 'op-art-1',
          runId: 'run-1',
          kind: 'art_direction',
          status: 'running',
          stage: 'art_direction_prompts',
          stageLabel: 'Redigindo prompts das referências sincronizados à identidade do artista...',
          percent: null,
          startedAt: '2026-12-01T16:00:00.000Z',
          updatedAt: '2026-12-01T16:00:10.000Z',
          completedAt: null,
          errorMessage: null,
        },
      ],
      recentOperationStatuses: {
        art_direction: {
          operationId: 'op-art-1',
          runId: 'run-1',
          kind: 'art_direction',
          status: 'running',
          stage: 'art_direction_prompts',
          stageLabel: 'Redigindo prompts das referências sincronizados à identidade do artista...',
          percent: null,
          startedAt: '2026-12-01T16:00:00.000Z',
          updatedAt: '2026-12-01T16:00:10.000Z',
          completedAt: null,
          errorMessage: null,
        },
      },
    })

    const activeArt = findActiveOperation(runningArtSnap, 'art_direction')
    expect(activeArt?.stage).toBe('art_direction_prompts')
    expect(getRecentOperationStatus(runningArtSnap, 'art_direction')?.status).toBe('running')

    const liveArt = translateLiveActivity(runningArtSnap)
    expect(liveArt.isActive).toBe(true)
    expect(liveArt.targetModule).toBe('direction')
    expect(liveArt.headline).toContain('prompts das referências')

    // Na Central de Produções, mesmo que productionState ainda esteja em concept_review, a operação ativa classifica como in_progress
    const hubSummaryWithActiveBible: AiStudioIpcRunSummary = {
      run: { ...makeSnapshot().run, productionState: 'concept_review' },
      projectName: 'Abba, Pai',
      projectFolderPath: 'C:\\Projetos\\AbbaPai',
      artistName: 'Daniel de Jesus',
      trackName: 'Abba, Pai.wav',
      trackDurationSec: 218,
      conceptsCount: 3,
      scenesCount: 0,
      assetsCount: 0,
      consumption: {
        flowCreditsConsumed: 0,
        imagesGeneratedCount: 0,
        videosGeneratedCount: 0,
        comfyJobsCount: 0,
        runpodUsdConsumed: 0,
      },
      activeApproval: null,
      activeJobsCount: 1,
      editorProjectId: null,
      activeOperations: runningArtSnap.activeOperations,
    }
    expect(classifyHubRunBucket(hubSummaryWithActiveBible)).toBe('in_progress')
  })

  it('resolve estado efetivo de trava do conceito durante geração da Bíblia Visual e após derivados criados', () => {
    // 1. Livre antes de gerar Bíblia Visual ou derivados
    const unlockedSnap = makeSnapshot({
      visualBible: null,
      dependencyGraph: null,
      storyboardScenes: [],
      sceneAssets: [],
      editorProject: null,
    })
    const unlocked = resolveEffectiveConceptLock(unlockedSnap, false)
    expect(unlocked.mode).toBe('unlocked')
    expect(unlocked.locked).toBe(false)
    expect(unlocked.canSwitchNow).toBe(true)

    // 2. Clique imediato em "Gerar Bíblia Visual" (localArtDirectionRunning=true) trava na hora
    const immediateLock = resolveEffectiveConceptLock(unlockedSnap, true)
    expect(immediateLock.mode).toBe('locked_in_progress')
    expect(immediateLock.locked).toBe(true)
    expect(immediateLock.canSwitchNow).toBe(false)
    expect(immediateLock.statusLabel).toBe('Conceito travado durante a geração da Bíblia Visual')
    expect(immediateLock.reasonMessage).toBe(CONCEPT_LOCKED_DURING_BIBLE_MESSAGE)

    // 3. Após Bíblia Visual, referências e storyboard gerados -> travado por padrão exigindo confirmação forte
    const withDependents = resolveEffectiveConceptLock(makeSnapshot(), false)
    expect(withDependents.mode).toBe('locked_with_dependents')
    expect(withDependents.locked).toBe(true)
    expect(withDependents.canSwitchNow).toBe(true)
    expect(withDependents.requiresConfirmationToSwitch).toBe(true)
    expect(withDependents.reasonMessage).toBe(CONCEPT_SWITCH_CONFIRMATION_MESSAGE)
    expect(withDependents.dependents.hasVisualBible).toBe(true)
    expect(withDependents.dependents.referencesCount).toBeGreaterThan(0)
    expect(withDependents.dependents.scenesCount).toBeGreaterThan(0)
  })

  it('mantém ordenação padrão estável por createdAt (mais antigo -> mais novo), permite outras ordenações só quando escolhidas e preserva referência dos cards inalterados', () => {
    expect(DEFAULT_HUB_SORT_MODE).toBe('created_asc')
    expect(HUB_SORT_OPTIONS[0]?.id).toBe('created_asc')
    expect(HUB_SORT_OPTIONS.some((o) => (o.id as string) === 'recent')).toBe(false)

    const makeHubRun = (
      id: string,
      projectName: string,
      createdAt: string,
      updatedAt: string,
      overallPercent: number,
      trackDurationSec: number,
      productionState: AiStudioIpcRunSummary['run']['productionState'] = 'draft',
    ): AiStudioIpcRunSummary => ({
      run: {
        ...makeSnapshot().run,
        id,
        projectId: `proj-${id}`,
        createdAt,
        updatedAt,
        productionState,
      },
      projectName,
      projectFolderPath: `C:\\Projetos\\${id}`,
      artistName: 'Artista Teste',
      trackName: `${projectName}.wav`,
      trackDurationSec,
      conceptsCount: 0,
      scenesCount: 0,
      assetsCount: 0,
      consumption: {
        flowCreditsConsumed: 0,
        imagesGeneratedCount: 0,
        videosGeneratedCount: 0,
        comfyJobsCount: 0,
        runpodUsdConsumed: 0,
      },
      activeApproval: null,
      activeJobsCount: 0,
      editorProjectId: null,
      progress: {
        overallPercent,
        stageSummary: 'Em produção',
        refsApproved: 0,
        refsTotal: 0,
        framesDone: 0,
        framesTotal: 0,
        brollDone: 0,
        brollTotal: 0,
        performancesDone: 0,
        performancesTotal: 0,
        qcApprovedCount: 0,
        qcRejectedCount: 0,
        qcPendingCount: 0,
        exportStatus: 'none',
        finalMp4Path: null,
      },
    })

    // Projeto A mais antigo, porém com updatedAt MUITO mais recente, falha/progresso alterado
    const runA = makeHubRun('run-a', 'Zebra (1º criado)', '2026-12-01T08:00:00.000Z', '2026-12-01T23:59:00.000Z', 95, 180, 'generating')
    const runB = makeHubRun('run-b', 'Alfa (2º criado)', '2026-12-01T09:00:00.000Z', '2026-12-01T22:00:00.000Z', 10, 260, 'failed')
    const runC = makeHubRun('run-c', 'Meio (3º criado)', '2026-12-01T10:00:00.000Z', '2026-12-01T10:05:00.000Z', 50, 210, 'paused')
    const runD = makeHubRun('run-d', 'Novo (4º criado)', '2026-12-01T11:00:00.000Z', '2026-12-01T11:00:00.000Z', 0, 150, 'draft')

    // Mesmo recebendo array embaralhado, padrão `created_asc` fixa A -> B -> C -> D (novos ao final, ignora updatedAt)
    expect(sortHubRuns([runC, runA, runD, runB]).map((r) => r.run.id)).toEqual([
      'run-a',
      'run-b',
      'run-c',
      'run-d',
    ])

    // Outras ordenações só atuam quando explicitamente selecionadas
    expect(sortHubRuns([runA, runB, runC], 'created_desc').map((r) => r.run.id)).toEqual([
      'run-c',
      'run-b',
      'run-a',
    ])
    expect(sortHubRuns([runA, runB, runC], 'name').map((r) => r.run.id)).toEqual([
      'run-b',
      'run-c',
      'run-a',
    ])
    expect(sortHubRuns([runA, runB, runC], 'progress').map((r) => r.run.id)).toEqual([
      'run-a',
      'run-c',
      'run-b',
    ])
    expect(sortHubRuns([runA, runB, runC], 'duration').map((r) => r.run.id)).toEqual([
      'run-b',
      'run-c',
      'run-a',
    ])

    // Persistência em localStorage com fallback seguro para created_asc (inclusive para valor legado "recent")
    const store = new Map<string, string>()
    const originalWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v)
        },
      },
    }
    try {
      expect(loadHubSortMode()).toBe('created_asc')
      store.set('atlas.aiStudio.hubSortMode.v1', 'recent')
      expect(loadHubSortMode()).toBe('created_asc')
      saveHubSortMode('name')
      expect(loadHubSortMode()).toBe('name')
      saveHubSortMode('created_asc')
      expect(loadHubSortMode()).toBe('created_asc')
    } finally {
      ;(globalThis as { window?: unknown }).window = originalWindow
    }

    // Atualização individual por card: apenas o card modificado ganha nova referência; demais mantêm === intacto e mesma posição
    const prevHub: AiStudioIpcHubData = {
      runs: [runA, runB, runC],
      musicProjects: [],
      artists: [],
    }
    const nextHubRaw: AiStudioIpcHubData = {
      runs: [
        structuredClone(runA),
        { ...structuredClone(runB), progress: { ...runB.progress!, overallPercent: 42 } },
        structuredClone(runC),
      ],
      musicProjects: [],
      artists: [],
    }
    const merged = mergeHubDataPreservingUnchangedRuns(prevHub, nextHubRaw)
    expect(merged.runs.map((r) => r.run.id)).toEqual(['run-a', 'run-b', 'run-c'])
    expect(merged.runs[0]).toBe(runA) // card 1 intocado -> mesma referência (sem re-render)
    expect(merged.runs[1]).not.toBe(runB) // card 2 atualizado individualmente
    expect(merged.runs[1]?.progress?.overallPercent).toBe(42)
    expect(merged.runs[2]).toBe(runC) // card 3 intocado -> mesma referência (sem re-render)

    // Polling sem nenhuma mudança: devolve o mesmo objeto (React não re-renderiza a Central).
    const unchanged = mergeHubDataPreservingUnchangedRuns(prevHub, structuredClone(prevHub))
    expect(unchanged).toBe(prevHub)
  })

  it('mergeWorkspaceSnapshotPreservingUnchanged: polling igual não re-renderiza e só o campo alterado ganha nova referência', () => {
    const prev = {
      run: { id: 'run-1', productionState: 'generating' },
      project: { id: 'p1', name: 'Projeto' },
      sceneAssets: [{ id: 'a1', version: 1 }],
      activeOperations: [{ kind: 'flow_image', percent: 10 }],
    } as unknown as AiStudioIpcWorkspaceSnapshot

    expect(mergeWorkspaceSnapshotPreservingUnchanged(prev, structuredClone(prev))).toBe(prev)

    const next = structuredClone(prev) as unknown as Record<string, any>
    next.activeOperations[0].percent = 55
    const merged = mergeWorkspaceSnapshotPreservingUnchanged(prev, next as unknown as AiStudioIpcWorkspaceSnapshot)
    expect(merged).not.toBe(prev)
    expect(merged.run).toBe(prev.run)
    expect(merged.project).toBe(prev.project)
    expect(merged.sceneAssets).toBe(prev.sceneAssets)
    expect(merged.activeOperations).not.toBe(prev.activeOperations)
    expect(merged.activeOperations?.[0]?.percent).toBe(55)

    // Outra produção: nunca reaproveita campos.
    const other = { ...structuredClone(prev), run: { id: 'run-2' } } as unknown as AiStudioIpcWorkspaceSnapshot
    expect(mergeWorkspaceSnapshotPreservingUnchanged(prev, other)).toBe(other)
    expect(mergeWorkspaceSnapshotPreservingUnchanged(null, prev)).toBe(prev)
  })

  it('informa atividade ativa da IA sem erro prematuro quando conceitos estão em ai_still_processing ou recovering_concepts', () => {
    const stillProcessingSnap = makeSnapshot({
      concepts: [],
      run: {
        ...makeSnapshot().run,
        productionState: 'analyzing',
        lastCheckpointStep: 'ai_still_processing',
        errorMessage: null,
      },
      activeOperations: [
        {
          operationId: 'op-concepts-slow',
          runId: 'run-1',
          kind: 'creative_concepts',
          status: 'running',
          stage: 'ai_still_processing',
          stageLabel: 'A IA continua processando os conceitos criativos — aguardando resposta completa...',
          percent: null,
          startedAt: '2026-12-02T05:00:00.000Z',
          updatedAt: '2026-12-02T05:03:10.000Z',
          completedAt: null,
          errorMessage: null,
        },
      ],
    })

    const liveStill = translateLiveActivity(stillProcessingSnap)
    expect(liveStill.isActive).toBe(true)
    expect(liveStill.tone).toBe('active')
    expect(liveStill.targetModule).toBe('direction')
    expect(liveStill.headline).toMatch(/IA continua processando/i)
    expect(liveStill.detail).toMatch(/análise musical preservada/i)

    const recoveringSnap = makeSnapshot({
      concepts: [],
      run: {
        ...makeSnapshot().run,
        productionState: 'analyzing',
        lastCheckpointStep: 'recovering_concepts',
        errorMessage: null,
      },
      activeOperations: [
        {
          operationId: 'op-concepts-rec',
          runId: 'run-1',
          kind: 'creative_concepts',
          status: 'running',
          stage: 'recovering_concepts',
          stageLabel: 'A resposta anterior veio parcial. Retomando a mesma sessão da IA...',
          percent: null,
          startedAt: '2026-12-02T05:00:00.000Z',
          updatedAt: '2026-12-02T05:03:20.000Z',
          completedAt: null,
          errorMessage: null,
        },
      ],
    })
    const liveRecovering = translateLiveActivity(recoveringSnap)
    expect(liveRecovering.isActive).toBe(true)
    expect(liveRecovering.tone).toBe('active')
    expect(liveRecovering.headline).toMatch(/Retomando a mesma sessão/i)
  })

  it('remove confirmação manual contábil para geração de imagem Google Flow na Central de Produção e na Visão Geral', () => {
    const flowImgEntry1 = {
      id: 'ledger-img-1',
      ownerUserId: 'user-1',
      projectId: 'proj-1',
      runId: 'run-1',
      approvalId: 'anchor-1',
      requestId: 'req-img-1',
      toolName: 'flow_generate_image',
      sceneNumber: null,
      referenceId: 'ref-1',
      generatedImagesCount: 1,
      generatedVideosCount: 0,
      comfyJobsCount: 0,
      providerQuotedCredits: 0,
      metadata: undefined,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      actualCredits: null,
      actualUsd: null,
      status: 'uncertain_needs_reconciliation' as const,
      providerJobId: null,
      errorCode: 'SUBMIT_TRANSPORT_TIMEOUT',
      reconciliationNote: null,
      createdAt: '2026-12-02T05:00:00.000Z',
      updatedAt: '2026-12-02T05:00:00.000Z',
    }
    const flowImgEntry2 = { ...flowImgEntry1, id: 'ledger-img-2', requestId: 'req-img-2', referenceId: 'ref-2' }
    const runpodEntry = {
      ...flowImgEntry1,
      id: 'ledger-runpod-1',
      requestId: 'req-runpod-1',
      toolName: 'comfy_generate_lipsync',
      referenceId: null,
      sceneNumber: 3,
      reservedUsd: 0.45,
    }

    expect(requiresManualBillingConfirmation(flowImgEntry1)).toBe(false)
    expect(requiresManualBillingConfirmation(runpodEntry)).toBe(true)

    const snapWithOnlyFlowImages = makeSnapshot({
      costLedger: [flowImgEntry1, flowImgEntry2],
      consumptionSummary: {
        flowBalanceCredits: 1000,
        flowCreditsConsumed: 0,
        flowCreditsConfirmedAtlas: 0,
        flowCreditsEstimatedAtlas: 0,
        flowUnattributedBalanceDelta: 0,
        flowOperationsWithUnknownCost: 0,
        flowCreditsReserved: 0,
        flowUpscaleCredits: 0,
        imagesGeneratedCount: 2,
        videosGeneratedCount: 0,
        comfyJobsCount: 0,
        regenerationsCount: 0,
        gpuSecondsTotal: 0,
        runpodUsdConsumed: 0,
        runpodUsdReserved: 0,
        uncertainJobsCount: 2,
        legacyAuditApprovalsCount: 0,
      },
    })

    const productionHtml = renderToStaticMarkup(
      createElement(StudioMediaProductionModule, {
        snapshot: snapWithOnlyFlowImages,
        providersHealth: null,
        onSnapshotChange: () => {},
        onNavigateModule: () => {},
        onNotify: () => {},
        onRefreshProviders: async () => {},
      }),
    )
    expect(productionHtml).not.toContain('Operações aguardando confirmação')
    expect(productionHtml).not.toContain('liberar a reserva contábil')
    expect(productionHtml).not.toContain('Não foi cobrada')
    expect(productionHtml).not.toContain('Confirmar cobrança')

    const overviewHtml = renderToStaticMarkup(
      createElement(StudioOverviewModule, {
        snapshot: snapWithOnlyFlowImages,
        providersHealth: null,
        onNavigateModule: () => {},
        onSnapshotChange: () => {},
        onNotify: () => {},
        onRefreshProviders: async () => {},
      }),
    )
    expect(overviewHtml).not.toContain('aguardando confirmação de status na Central de Produção')
    expect(overviewHtml).not.toContain('Orçamento e controle de custos desta produção')
    expect(overviewHtml).not.toContain('production-budget-panel')
    expect(overviewHtml).not.toContain('Limite (US$)')
    expect(overviewHtml).not.toContain('Ajustar orçamento')
    expect(overviewHtml).not.toContain('Autorizar orçamento contínuo')

    // Operações externas não-imagem (ex.: RunPod) continuam visíveis sem incluir flow_generate_image
    const snapWithMixed = makeSnapshot({
      costLedger: [flowImgEntry1, runpodEntry],
    })
    const mixedHtml = renderToStaticMarkup(
      createElement(StudioMediaProductionModule, {
        snapshot: snapWithMixed,
        providersHealth: null,
        onSnapshotChange: () => {},
        onNavigateModule: () => {},
        onNotify: () => {},
        onRefreshProviders: async () => {},
      }),
    )
    expect(mixedHtml).toContain('Operações aguardando confirmação (1)')
    expect(mixedHtml).not.toContain('Geração de imagem (Google Flow)')
  })

  it('agrupa produções do Clipe com IA por canal/cantor ordenando alfabeticamente com Sem cantor por último', () => {
    const baseRun = makeSnapshot().run
    const makeSummary = (overrides: Partial<AiStudioIpcRunSummary>): AiStudioIpcRunSummary => ({
      run: baseRun,
      projectName: 'Música Base',
      projectFolderPath: null,
      artistName: null,
      trackName: 'base.wav',
      trackDurationSec: 180,
      conceptsCount: 1,
      scenesCount: 12,
      assetsCount: 4,
      activeJobsCount: 0,
      editorProjectId: null,
      consumption: {
        flowCreditsConsumed: 0,
        imagesGeneratedCount: 0,
        videosGeneratedCount: 0,
        comfyJobsCount: 0,
        runpodUsdConsumed: 0,
      },
      ...overrides,
    })

    const runs: AiStudioIpcRunSummary[] = [
      makeSummary({
        run: {
          ...baseRun,
          id: 'run-sem-cantor',
          channelId: null,
          productionState: 'failed',
          updatedAt: '2026-12-03T07:00:00.000Z',
        },
        projectName: 'Faixa Avulsa',
        artistName: null,
      }),
      makeSummary({
        run: {
          ...baseRun,
          id: 'run-jessica-1',
          channelId: 'ch-jessica',
          productionState: 'exported',
          updatedAt: '2026-12-03T06:00:00.000Z',
        },
        projectName: 'Luz do Amanhã',
        // Sem artistName no summary: deve cair no catálogo hub.artists
        artistName: null,
        consumption: {
          flowCreditsConsumed: 15,
          imagesGeneratedCount: 20,
          videosGeneratedCount: 5,
          comfyJobsCount: 10,
          runpodUsdConsumed: 1.25,
        },
      }),
      makeSummary({
        run: {
          ...baseRun,
          id: 'run-daniel-1',
          channelId: 'ch-daniel',
          productionState: 'generating',
          updatedAt: '2026-12-03T08:00:00.000Z',
        },
        projectName: 'O Muro Caiu',
        artistName: 'Daniel de Jesus',
        activeJobsCount: 1,
        consumption: {
          flowCreditsConsumed: 10,
          imagesGeneratedCount: 88,
          videosGeneratedCount: 2,
          comfyJobsCount: 12,
          runpodUsdConsumed: 1.73,
        },
      }),
      makeSummary({
        run: {
          ...baseRun,
          id: 'run-daniel-2',
          channelId: 'ch-daniel',
          productionState: 'reference_review',
          updatedAt: '2026-12-03T05:00:00.000Z',
        },
        projectName: 'A Morte Perdeu o Trono',
        artistName: 'Daniel de Jesus',
        consumption: {
          flowCreditsConsumed: 4,
          imagesGeneratedCount: 56,
          videosGeneratedCount: 7,
          comfyJobsCount: 20,
          runpodUsdConsumed: 1.24,
        },
      }),
      makeSummary({
        run: {
          ...baseRun,
          id: 'run-daniel-3',
          channelId: 'ch-daniel',
          productionState: 'paused',
          updatedAt: '2026-12-03T04:00:00.000Z',
        },
        projectName: 'Festa no Céu',
        artistName: 'Daniel de Jesus',
        consumption: {
          flowCreditsConsumed: 0,
          imagesGeneratedCount: 52,
          videosGeneratedCount: 6,
          comfyJobsCount: 21,
          runpodUsdConsumed: 2.66,
        },
      }),
    ]

    const groups = groupHubRunsByChannel(runs, [
      { id: 'ch-jessica', name: 'Jéssica Silva' },
      { id: 'ch-daniel', name: 'Daniel de Jesus' },
    ])

    expect(groups.map((g) => g.id)).toEqual(['ch-daniel', 'ch-jessica', HUB_NO_CHANNEL_GROUP_ID])
    expect(groups.map((g) => g.name)).toEqual(['Daniel de Jesus', 'Jéssica Silva', 'Sem cantor'])

    const daniel = groups[0]!
    expect(daniel.totalCount).toBe(3)
    expect(daniel.inProgressCount).toBe(1)
    expect(daniel.needsReviewCount).toBe(1)
    expect(daniel.pausedCount).toBe(1)
    expect(daniel.completedCount).toBe(0)
    expect(daniel.errorCount).toBe(0)
    expect(daniel.hasActiveWork).toBe(true)
    expect(daniel.totalCredits).toBe(14)
    expect(daniel.totalRunpodUsd).toBeCloseTo(5.63, 2)
    expect(daniel.latestUpdatedAt).toBe('2026-12-03T08:00:00.000Z')

    const jessica = groups[1]!
    expect(jessica.totalCount).toBe(1)
    expect(jessica.completedCount).toBe(1)
    expect(jessica.hasActiveWork).toBe(false)

    const semCantor = groups[2]!
    expect(semCantor.totalCount).toBe(1)
    expect(semCantor.errorCount).toBe(1)

    // Renderização do StudioHubView:
    // - Aba Em produção (padrão) exibe apenas cantores com produções ativas (4 produções: 3 Daniel + 1 Sem cantor)
    // - Aba Projetos finalizados (?aba=finalizados) exibe apenas produções finalizadas (1 produção: Jéssica Silva em 100%)
    // - Nível 2 (?cantor=...) exibe só o cantor aberto com botão Finalizar nas ativas e 100% nas finalizadas
    const hubData: AiStudioIpcHubData = {
      runs,
      artists: [
        { id: 'ch-daniel', name: 'Daniel de Jesus', hasPermanentIdentity: true },
        { id: 'ch-jessica', name: 'Jéssica Silva', hasPermanentIdentity: false },
      ],
      musicProjects: [],
    }

    expect(isHubRunFinalized(runs[1]!)).toBe(true)
    expect(isHubRunFinalized(runs[2]!)).toBe(false)
    expect(
      computeProductionProgress(
        makeSnapshot({ run: { ...baseRun, productionState: 'exported', lastCheckpointStep: 'manually_finalized' } }),
      ).overallPercent,
    ).toBe(100)

    const level1ActiveHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ['/clipe-ia'] },
        createElement(StudioHubView, {
          hub: hubData,
          loading: false,
          onRefresh: () => {},
          onOpenRun: () => {},
          onCreateRun: async () => {},
          onNotify: () => {},
        }),
      ),
    )
    expect(level1ActiveHtml).toContain('data-testid="hub-tab-active"')
    expect(level1ActiveHtml).toContain('data-testid="hub-tab-finalized"')
    expect(level1ActiveHtml).toContain('Projetos finalizados')
    expect(level1ActiveHtml).toContain('data-testid="hub-channels-grid"')
    expect(level1ActiveHtml).toContain('2 cantores · 4 produções')
    expect(level1ActiveHtml).toContain('Daniel de Jesus')
    expect(level1ActiveHtml).toContain('Sem cantor')
    expect(level1ActiveHtml).not.toContain('Jéssica Silva')
    expect(level1ActiveHtml).not.toContain('data-testid="hub-productions-grid"')

    const level1FinalizedHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ['/clipe-ia?aba=finalizados'] },
        createElement(StudioHubView, {
          hub: hubData,
          loading: false,
          onRefresh: () => {},
          onOpenRun: () => {},
          onCreateRun: async () => {},
          onNotify: () => {},
        }),
      ),
    )
    expect(level1FinalizedHtml).toContain('data-testid="hub-channels-grid"')
    expect(level1FinalizedHtml).toContain('1 cantor · 1 produção')
    expect(level1FinalizedHtml).toContain('Jéssica Silva')
    expect(level1FinalizedHtml).toContain('1 finalizado')
    expect(level1FinalizedHtml).not.toContain('Daniel de Jesus')
    expect(level1FinalizedHtml).not.toContain('Sem cantor')

    const level2ActiveHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ['/clipe-ia?cantor=ch-daniel'] },
        createElement(StudioHubView, {
          hub: hubData,
          loading: false,
          onRefresh: () => {},
          onOpenRun: () => {},
          onCreateRun: async () => {},
          onNotify: () => {},
        }),
      ),
    )
    expect(level2ActiveHtml).toContain('data-testid="hub-productions-grid"')
    expect(level2ActiveHtml).toContain('data-testid="btn-back-to-channels"')
    expect(level2ActiveHtml).toContain('Identidade do artista')
    expect(level2ActiveHtml).toContain('data-testid="btn-finalize-run-run-daniel-1"')
    expect(level2ActiveHtml).toContain('O Muro Caiu')
    expect(level2ActiveHtml).toContain('A Morte Perdeu o Trono')
    expect(level2ActiveHtml).toContain('Festa no Céu')
    expect(level2ActiveHtml).not.toContain('Luz do Amanhã')
    expect(level2ActiveHtml).not.toContain('Faixa Avulsa')

    const level2FinalizedHtml = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        { initialEntries: ['/clipe-ia?cantor=ch-jessica&aba=finalizados'] },
        createElement(StudioHubView, {
          hub: hubData,
          loading: false,
          onRefresh: () => {},
          onOpenRun: () => {},
          onCreateRun: async () => {},
          onNotify: () => {},
        }),
      ),
    )
    expect(level2FinalizedHtml).toContain('data-testid="hub-productions-grid"')
    expect(level2FinalizedHtml).toContain('Luz do Amanhã')
    expect(level2FinalizedHtml).toContain('100%')
    expect(level2FinalizedHtml).toContain('Finalizado')
    expect(level2FinalizedHtml).not.toContain('data-testid="btn-finalize-run-run-jessica-1"')
    expect(level2FinalizedHtml).not.toContain('O Muro Caiu')
  })

  it('classifica job ComfyUI Lipsync com targetRefId de cena (ex.: V05) como performance vocal e não como referência visual', () => {
    const baseSnap = makeSnapshot({
      run: {
        ...makeSnapshot().run,
        productionState: 'generating',
      },
      storyboardScenes: [
        {
          id: 'sc-v05',
          runId: 'run-1',
          projectId: 'proj-1',
          ownerUserId: 'user-1',
          sceneNumber: 10,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 30,
          editEndSec: 38,
          genStartSec: 30,
          genEndSec: 38,
          syncOffsetSec: 0,
          flowPrompt: 'cantor cantando',
          ltxPrompt: 'performance vocal',
          veoPrompt: '',
          attributes: { sceneId: 'V05' },
          createdAt: '2026-12-03T10:00:00.000Z',
          updatedAt: '2026-12-03T10:00:00.000Z',
        },
      ] as never,
      asyncJobs: [
        {
          jobId: 'ajob-lipsync-v05',
          requestId: 'ui-lipsync-batch-v05',
          ownerUserId: 'user-1',
          projectId: 'proj-1',
          runId: 'run-1',
          toolName: 'comfy_generate_lipsync',
          targetRefId: 'V05',
          sceneNumber: 10,
          providerJobId: 'prompt-v05',
          status: 'awaiting_provider',
          progressPercent: 80,
          stageLabel: 'Renderizando Lipsync V05 no ComfyUI',
          lastCheckpoint: 'submitting',
          errorCode: null,
          errorMessage: null,
          createdAt: '2026-12-03T12:00:00.000Z',
          updatedAt: '2026-12-03T12:01:00.000Z',
        },
      ],
    })

    const live = translateLiveActivity(baseSnap)
    expect(live.headline).toContain('performance vocal da cena V05')
    expect(live.headline).not.toContain('referência visual')
    expect(live.targetModule).toBe('production')
  })

  it('mantém o card em destaque e a ordem da grade 100% imóveis quando updatedAt muda durante produções simultâneas', () => {
    const baseRun = makeSnapshot().run
    const makeRun = (id: string, name: string, createdAt: string, updatedAt: string): AiStudioIpcRunSummary => ({
      run: {
        ...baseRun,
        id,
        channelId: 'ch-daniel',
        productionState: 'generating',
        createdAt,
        updatedAt,
      },
      projectName: name,
      artistName: 'Daniel de Jesus',
      trackName: name,
      trackDurationSec: 270,
      scenesCount: 15,
      assetsCount: 4,
      activeJobsCount: 1,
      activeOperations: [],
      progress: {
        overallPercent: 50,
        stageSummary: 'Gerando no Flow',
        nextStepLabel: 'Validar frames',
        exportStatus: 'not_exported',
        finalMp4Path: null,
      },
    } as unknown as AiStudioIpcRunSummary)

    const extractCardOrder = (html: string): string[] =>
      [...html.matchAll(/data-testid="hub-card-([^"]+)"/g)].map((m) => m[1]!)

    const renderWithUpdatedAt = (u1: string, u2: string, u3: string, u4: string) =>
      renderToStaticMarkup(
        createElement(
          MemoryRouter,
          { initialEntries: ['/clipe-ia?cantor=ch-daniel'] },
          createElement(StudioHubView, {
            hub: {
              runs: [
                makeRun('run-morte', 'A Morte Vencida', '2026-12-06T10:00:00.000Z', u1),
                makeRun('run-aqui', 'Aqui Estou, Senhor', '2026-12-07T10:00:00.000Z', u2),
                makeRun('run-casa', 'Quando Eu Cavalgar Pra Casa', '2026-12-08T10:00:00.000Z', u3),
                makeRun('run-oracao', 'Oração de um Homem Duro', '2026-12-09T10:00:00.000Z', u4),
              ],
              artists: [{ id: 'ch-daniel', name: 'Daniel de Jesus', hasPermanentIdentity: true }],
              musicProjects: [],
            },
            loading: false,
            onRefresh: () => {},
            onOpenRun: () => {},
            onCreateRun: async () => {},
            onNotify: () => {},
          }),
        ),
      )

    const orderBefore = extractCardOrder(
      renderWithUpdatedAt(
        '2026-12-09T21:55:00.000Z',
        '2026-12-09T21:50:00.000Z',
        '2026-12-09T21:52:00.000Z',
        '2026-12-09T21:51:00.000Z',
      ),
    )
    // Mesmo quando "Quando Eu Cavalgar Pra Casa" e "Oração de um Homem Duro" recebem updatedAt mais recente,
    // nenhum card pula de lugar e o destaque permanece fixo em "A Morte Vencida".
    const orderAfter = extractCardOrder(
      renderWithUpdatedAt(
        '2026-12-09T21:55:00.000Z',
        '2026-12-09T21:50:00.000Z',
        '2026-12-09T22:02:00.000Z',
        '2026-12-09T22:05:00.000Z',
      ),
    )

    expect(orderBefore).toEqual(['run-morte', 'run-aqui', 'run-casa', 'run-oracao'])
    expect(orderAfter).toEqual(['run-morte', 'run-aqui', 'run-casa', 'run-oracao'])
  })
})
