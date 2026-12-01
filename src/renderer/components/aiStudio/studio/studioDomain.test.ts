import { describe, expect, it } from 'vitest'
import type {
  AiStudioIpcRunSummary,
  AiStudioIpcWorkspaceSnapshot,
} from '@shared/aiStudio/ipcTypes'
import type { VisualReferenceDependencyNode } from '@shared/aiStudio/visualDependencyEngine'
import {
  buildArtisticDirectionBrief,
  buildCreateRunPayload,
  buildSceneViewModels,
  classifyHubRunBucket,
  classifyReferenceCategory,
  computeProductionProgress,
  extractBpmFromText,
  filterSceneViewModels,
  formatDurationHuman,
  formatTimecode,
  pickProductionThumbnailPath,
  resolveSceneFrameStatusUi,
  resolveSceneVideoStatusUi,
  translateLiveActivity,
  translateProductionState,
  translateReferenceStatus,
} from './studioDomain'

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
    expect(brief.userCreativeNotes).toContain('Sem plateia visível')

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
})
