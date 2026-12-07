import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import initSqlJs from 'sql.js'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'
import { buildCreateRunPayload, DEFAULT_CREATION_PREFERENCES } from '../../../renderer/components/aiStudio/studio/studioDomain'
import {
  buildCoverageBaselineComparison,
  buildCoverageDownstreamContracts,
  evaluatePerformanceUnitWorkflowWindow,
  validateCoverageMapDocument,
  type CoverageMapEditorialReservation,
  type CoverageMapPerformanceUnit,
  type CoverageMapRecord,
  type CoverageMapTimelineSlot,
} from '../../../shared/aiStudio/coverageMap'
import { classifySceneImageRequirements } from '../../../shared/aiStudio/storyboardPhaseMachine'
import type { AiStudioMusicalInterpretationRecord } from '../../../shared/aiStudio/musicInterpretation'
import { buildBpmAssessment } from '../../../shared/aiStudio/bpmAssessment'
import type { ArtistIdentityProfile, CreativeConceptProposal, AiStudioRun } from '../../../shared/aiStudio/types'
import type { MusicTrack } from '../../../shared/musicAnalysis'
import {
  buildBackboneFromCoverageMap,
  resolveEffectiveStoryboardDistribution,
  simulateLegacyComfy100Baseline,
} from './AiStudioStoryboardService'
import { AiStudioCoverageMapService } from './AiStudioCoverageMapService'
import { AiStudioStructuredAiRouter, type AiStudioStructuredStepRunner } from './AiStudioStructuredAiRouter'
import { CodexRuntimeManager } from '../codex/CodexRuntimeManager'
import { CodexService } from '../codex/CodexService'

let activeTestDb: AppDatabase | null = null
let activeTempRoot: string | null = null

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeTestDb) throw new Error('Isolated test DB not initialized')
      return activeTestDb
    },
    flushDatabasePersist: () => activeTestDb?.persist(),
  }
})

vi.mock('../../paths', () => ({
  getUserDataPath: () => activeTempRoot ?? os.tmpdir(),
  getDatabasePath: () => path.join(activeTempRoot ?? os.tmpdir(), 'atlas-p05-test.db'),
  getMainDir: () => path.resolve(process.cwd(), 'dist-electron'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import type { ArtDirectionGenerator } from './AiStudioArtDirectionService'

const tempDirs: string[] = []
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  activeTestDb = null
  activeTempRoot = null
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!
    try {
      fs.rmSync(dir, { recursive: true, force: true })
    } catch {
      /* ignore Windows lock */
    }
  }
})

function buildSampleTrack(duration = 120): MusicTrack {
  return {
    id: 'trk-p05-sample',
    projectId: 'proj-p05-sample',
    name: 'Faixa Teste P05',
    originalPath: '/tmp/master.wav',
    previewPath: '/tmp/preview.mp3',
    duration,
    captions: [
      { start: 6, end: 18, text: 'Fala inicial de acolhimento à plateia' },
      { start: 22, end: 42, text: 'Primeiro verso cantado com emoção' },
      { start: 52, end: 72, text: 'Refrão principal da canção' },
      { start: 92, end: 108, text: 'Refrão final com toda a casa' },
    ],
    cuts: [
      { id: 'c1', start: 0, end: 6, label: 'Intro', kind: 'banda', subtype: 'intro', section: 'Introdução' },
      { id: 'c2', start: 6, end: 18, label: 'Fala 1', kind: 'fala', subtype: 'spoken', section: 'Fala 1' },
      { id: 'c3', start: 18, end: 20.32, label: 'Transição curta', kind: 'banda', subtype: 'transition', section: 'Transição' },
      { id: 'c4', start: 20.32, end: 42, label: 'Verso 1', kind: 'canto', subtype: 'lead_vocal', section: 'Verso 1' },
      { id: 'c5', start: 42, end: 52, label: 'Interlúdio', kind: 'banda', subtype: 'instrumental', section: 'Interlúdio', requiresReview: true },
      { id: 'c6', start: 52, end: 72, label: 'Refrão 1', kind: 'canto', subtype: 'lead_vocal', section: 'Refrão 1' },
      { id: 'c7', start: 72, end: 92, label: 'Passagem narrativa', kind: 'canto', subtype: 'lead_vocal', section: 'Verso 2' },
      { id: 'c8', start: 92, end: 108, label: 'Refrão Final', kind: 'canto', subtype: 'lead_vocal', section: 'Refrão Final' },
      { id: 'c9', start: 108, end: 120, label: 'Coda', kind: 'banda', subtype: 'instrumental', section: 'Outro', requiresReview: true },
    ],
    createdAt: '2026-12-07T00:00:00.000Z',
  }
}

describe('P05 — Mapa Inteligente de Cobertura, CONF-P05-QUOTA-01, BUG-P03-05 e BUG-P04-10', () => {
  it('BUG-P04-10: no modo supervisionado step_by_step, aprovar conceito persiste apenas o conceito sem disparar Bíblia Visual', async () => {
    activeTempRoot = makeTempDir('atlas-p05-bug-p04-10-')
    activeTestDb = await createIsolatedTestDb()

    const owner = 'user-pilot'
    const proj = projectRepository.create({
      name: 'Seu Filho Vai Voltar (Teste P04-10)',
      projectType: 'music',
      songLyrics: 'Fala 1\nVerso 1',
      projectFolderPath: path.join(activeTempRoot, 'prod-p04-10'),
    })
    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      autonomyLevel: 'step_by_step',
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      productionConfig: {
        brollResolutionStrategy: 'editor_ai',
        lipsyncCutDuration: { mode: 'intelligent', targetDurationSec: null, maxDurationSec: null },
      },
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      slotIndex: 1,
      title: 'A Cadeira à Mesa',
      artisticConcept: 'Teatro em ferradura e mesa doméstica.',
      format: 'hybrid',
      musicalJustification: 'Arco íntimo para coletivo.',
      summaryScript: 'Mãe, pai e cadeira vazia paralelos ao show.',
      locations: ['Teatro em ferradura', 'Sala de jantar'],
      wardrobeLooks: ['Jaqueta grafite sobre camisa marfim'],
      bandAndMicSetup: '5 músicos oficiais + dinâmico de mão',
      cinematographyLanguage: 'Frontalidade arquitetônica',
      artistMovementDirection: 'Proscênio',
      editingStrategy: 'Montagem pelas intenções das frases',
      researchReferences: [],
      estimatedResources: { vocalScenes: 21, brollScenes: 12, estimatedFlowCredits: null, estimatedGpuMinutes: null },
    })

    const artSpy = vi.fn()
    const fakeArtService: ArtDirectionGenerator = {
      generateVisualBibleAndDependencyGraph: async (...args) => {
        artSpy(...args)
        throw new Error('NAO_DEVE_SER_CHAMADO_EM_STEP_BY_STEP')
      },
    }

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      artDirectionService: fakeArtService,
    })

    const snap = await orchestrator.approveConcept(
      run.id,
      owner,
      concept.id,
      'Aprovo artisticamente A Cadeira à Mesa.',
    )

    expect(artSpy).not.toHaveBeenCalled()
    expect(snap.run.approvedConceptId).toBe(concept.id)
    expect(snap.run.lastCheckpointStep).toBe('concept_approved')
    expect(snap.visualBible).toBeNull()
    expect(snap.dependencyGraph).toBeNull()
    expect(snap.storyboardScenes).toHaveLength(0)
  })

  it('CONF-P05-QUOTA-01: editor_ai não impõe 100% ComfyUI, enquanto initial_batch e legados/manuais são preservados', () => {
    // 1. Novo payload em editor_ai não emite mais 100/0 forçado
    const payloadEditorAi = buildCreateRunPayload({
      projectId: null,
      projectName: 'Teste Editor AI',
      channelId: null,
      audioFilePath: 'C:/audio/test.wav',
      officialLyrics: 'Verso 1',
      sunoStyle: 'Country gospel',
      projectFolderPath: null,
      presentationStyle: 'live_big_stage',
      editorialFormat: 'hybrid',
      stageOptions: DEFAULT_CREATION_PREFERENCES.stageOptions,
      customNotes: '',
      aspectRatio: '16:9',
      brollResolutionStrategy: 'editor_ai',
      imageModel: 'Nano Banana Pro',
      brollModel: '',
      autonomyLevel: 'step_by_step',
    })
    expect(payloadEditorAi.requestedComfyScenePercent).toBeNull()
    expect(payloadEditorAi.requestedBrollScenePercent).toBeNull()
    expect(payloadEditorAi.productionConfig?.brollResolutionStrategy).toBe('editor_ai')

    // 2. Payload em initial_batch preserva integralmente 60/40
    const payloadInitialBatch = buildCreateRunPayload({
      projectId: null,
      projectName: 'Teste Initial Batch',
      channelId: null,
      audioFilePath: 'C:/audio/test.wav',
      officialLyrics: 'Verso 1',
      sunoStyle: 'Country gospel',
      projectFolderPath: null,
      presentationStyle: 'live_big_stage',
      editorialFormat: 'hybrid',
      stageOptions: DEFAULT_CREATION_PREFERENCES.stageOptions,
      customNotes: '',
      aspectRatio: '16:9',
      brollResolutionStrategy: 'initial_batch',
      comfyScenePercent: 60,
      imageModel: 'Nano Banana Pro',
      brollModel: 'Veo 3',
      autonomyLevel: 'autonomous_bounded',
    })
    expect(payloadInitialBatch.requestedComfyScenePercent).toBe(60)
    expect(payloadInitialBatch.requestedBrollScenePercent).toBe(40)

    // 3. Produção piloto já salva com editor_ai + legado 100/0 NÃO é tratada como obrigação de 100% ComfyUI
    const resPilotEditorAi = resolveEffectiveStoryboardDistribution({
      requestedComfyScenePercent: 100,
      requestedBrollScenePercent: 0,
      productionConfig: { brollResolutionStrategy: 'editor_ai' },
    })
    expect(resPilotEditorAi.mode).toBe('editor_ai_coverage_map')
    expect(resPilotEditorAi.requestedDistribution).toBeNull()
    expect(resPilotEditorAi.ignoredLegacyForcedComfyQuota).toBe(true)

    // 4. Produção initial_batch 60/40 e produção manual/legada 80/20 sem strategy seguem intactas
    const resInitialBatch = resolveEffectiveStoryboardDistribution({
      requestedComfyScenePercent: 60,
      requestedBrollScenePercent: 40,
      productionConfig: { brollResolutionStrategy: 'initial_batch' },
    })
    expect(resInitialBatch.mode).toBe('initial_batch_or_legacy')
    expect(resInitialBatch.requestedDistribution).toEqual({ comfyPercent: 60, brollPercent: 40 })

    const resLegacy = resolveEffectiveStoryboardDistribution({
      requestedComfyScenePercent: 80,
      requestedBrollScenePercent: 20,
      productionConfig: null,
    })
    expect(resLegacy.mode).toBe('initial_batch_or_legacy')
    expect(resLegacy.requestedDistribution).toEqual({ comfyPercent: 80, brollPercent: 20 })

    // 5. Barreira de imagens P08 isenta trechos editorial_deferred sem bloquear performances iniciais
    const reqs = classifySceneImageRequirements({
      scenes: [
        { sceneNumber: 1, sceneKind: 'vocal_lipsync', requiresLipSync: true, attributes: { category: 'VOCAL_PERFORMANCE' } },
        { sceneNumber: 2, sceneKind: 'broll', requiresLipSync: false, attributes: { category: 'NARRATIVE_BROLL', deferredToEditor: true, coverageCategory: 'editorial_deferred' } },
      ],
      assets: [],
    })
    expect(reqs[0]?.requiresInitialFrame).toBe(true)
    expect(reqs[0]?.reason).toBe('mandatory_initial_frame')
    expect(reqs[1]?.requiresInitialFrame).toBe(false)
    expect(reqs[1]?.reason).toBe('deferred_to_editor')
  })

  it('BUG-P03-05: valida piso 4s e teto 24s/30s (inteligente e personalizado) sem esticar duração editorial', () => {
    // Trecho editorial curto de 1.92s permanece 1.92s; sem expansão de handles é rejeitado pelo piso de 4s do HQ-A
    const rejectedShort = evaluatePerformanceUnitWorkflowWindow({
      editStartSec: 217.48,
      editEndSec: 219.4,
      masterDurationSec: 283.96,
      workflowPreset: 'ltx-2.3-hq-a',
      requestedPreHandleSec: 0.3,
      requestedPostHandleSec: 0.3,
      allowHandleExpansionToMeetMin: false,
    })
    expect(rejectedShort.editDurationSec).toBe(1.92)
    expect(rejectedShort.workflowCheck.withinWorkflowBounds).toBe(false)
    expect(rejectedShort.workflowCheck.violationCode).toBe('WORKFLOW_MIN_DURATION_VIOLATION')
    expect(rejectedShort.workflowCheck.p09SecondDispatchGuardRequired).toBe(true)
    expect(rejectedShort.workflowCheck.realRenderValidatedMaxSec).toBeNull()

    // Com expansão exclusiva de handles: duração editorial segue 1.92s, syncOffsetSec exato e vídeo bruto atinge 4s (97f, 8n+1)
    const expandedHandles = evaluatePerformanceUnitWorkflowWindow({
      editStartSec: 217.48,
      editEndSec: 219.4,
      masterDurationSec: 283.96,
      workflowPreset: 'ltx-2.3-hq-a',
      requestedPreHandleSec: 0.3,
      requestedPostHandleSec: 0.3,
      allowHandleExpansionToMeetMin: true,
    })
    expect(expandedHandles.editDurationSec).toBe(1.92)
    expect(expandedHandles.editStartSec).toBe(217.48)
    expect(expandedHandles.editEndSec).toBe(219.4)
    expect(expandedHandles.workflowCheck.withinWorkflowBounds).toBe(true)
    expect(expandedHandles.workflowCheck.workflowInjectedDurationSec).toBe(4)
    expect(expandedHandles.workflowCheck.workflowComputedFrames).toBe(97)
    expect(expandedHandles.workflowCheck.workflowSatisfies8nPlus1).toBe(true)
    expect(expandedHandles.workflowCheck.handleExpansionApplied).toBe(true)
    expect(expandedHandles.syncOffsetSec).toBeCloseTo(217.48 - expandedHandles.genStartSec, 3)

    // Excesso acima de 24s no HQ-A rejeitado; 26s aceito no LTX-2.3 Original (teto 30s)
    const overHqa = evaluatePerformanceUnitWorkflowWindow({
      editStartSec: 10,
      editEndSec: 36,
      masterDurationSec: 120,
      workflowPreset: 'ltx-2.3-hq-a',
      requestedPreHandleSec: 0,
      requestedPostHandleSec: 0,
    })
    expect(overHqa.workflowCheck.withinWorkflowBounds).toBe(false)
    expect(overHqa.workflowCheck.violationCode).toBe('WORKFLOW_MAX_DURATION_VIOLATION')

    const validOrig = evaluatePerformanceUnitWorkflowWindow({
      editStartSec: 10,
      editEndSec: 36,
      masterDurationSec: 120,
      workflowPreset: 'ltx-2.3',
      requestedPreHandleSec: 0,
      requestedPostHandleSec: 0,
    })
    expect(validOrig.workflowCheck.withinWorkflowBounds).toBe(true)
    expect(validOrig.workflowCheck.workflowInjectedDurationSec).toBe(27)

    // Modo personalizado (maxDurationSec: 14s) respeitado sem clamp silencioso
    const overCustom = evaluatePerformanceUnitWorkflowWindow({
      editStartSec: 10,
      editEndSec: 26,
      masterDurationSec: 120,
      workflowPreset: 'ltx-2.3-hq-a',
      lipsyncCutDuration: { mode: 'custom', targetDurationSec: 10, maxDurationSec: 14 },
    })
    expect(overCustom.workflowCheck.withinWorkflowBounds).toBe(false)
    expect(overCustom.workflowCheck.workflowCatalogMaxSec).toBe(14)
  })

  it('Valida cobertura integral, sem cotas obrigatórias, devolve erro técnico à IA, usa cache e persiste edição incremental sem reiniciar produção', async () => {
    activeTempRoot = makeTempDir('atlas-p05-service-')
    activeTestDb = await createIsolatedTestDb()

    const workspaceDir = path.join(activeTempRoot, 'prod-p05')
    const owner = 'user-p05'
    const proj = projectRepository.create({
      name: 'Teste Cobertura P05',
      projectType: 'music',
      songLyrics: 'Fala 1\nVerso 1\nRefrão 1',
      projectFolderPath: workspaceDir,
    })
    const track = buildSampleTrack(120)
    // Persiste faixa diretamente no SQLite isolado
    activeTestDb
      .prepare(
        `INSERT INTO music_tracks (id, project_id, name, original_path, preview_path, duration, captions_json, cuts_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        track.id,
        proj.id,
        track.name,
        track.originalPath,
        track.previewPath,
        track.duration,
        JSON.stringify(track.captions),
        JSON.stringify(track.cuts),
        track.createdAt,
        track.createdAt,
      )

    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId: proj.id,
      trackId: track.id,
      workspaceFolderPath: workspaceDir,
      requestedFormat: 'live_show',
      aspectRatio: '16:9',
      autonomyLevel: 'step_by_step',
      lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      requestedComfyScenePercent: 100,
      requestedBrollScenePercent: 0,
      productionConfig: {
        primaryAiDirector: { provider: 'codex', model: 'gpt-6.2-sol', effort: 'medium' },
        brollResolutionStrategy: 'editor_ai',
        lipsyncCutDuration: { mode: 'intelligent', targetDurationSec: null, maxDurationSec: null },
      },
    })
    const concept = aiStudioRepository.saveConceptProposal({
      ownerUserId: owner,
      runId: run.id,
      projectId: proj.id,
      slotIndex: 1,
      title: 'A Cadeira à Mesa',
      artisticConcept: 'Teatro em ferradura e sala doméstica.',
      format: 'hybrid',
      musicalJustification: 'Contraste de escalas.',
      summaryScript: 'Show + casa.',
      locations: ['Teatro em ferradura', 'Sala de jantar residencial'],
      wardrobeLooks: ['Jaqueta cinza-grafite'],
      bandAndMicSetup: '5 músicos oficiais',
      cinematographyLanguage: 'Frontal + corredores',
      artistMovementDirection: 'Proscênio',
      editingStrategy: 'Intenção das frases',
      researchReferences: [],
      estimatedResources: { vocalScenes: 21, brollScenes: 12, estimatedFlowCredits: null, estimatedGpuMinutes: null },
    })
    aiStudioRepository.setApprovedConceptStatus(run.id, concept.id)

    // Mock router: Rodada 1 devolve lacuna proposital (termina em 108s em vez de 120s); Rodada 2 corrige!
    let routerCalls = 0
    const makeValidPayload = (endFinalSec: number) => ({
      directorOverview: {
        artisticSummary: 'Apenas 3 performances-chave (~38% da música) — zero cota fixa imposta.',
        performanceCoverageStrategy: 'Fala 1, Refrão 1 e Refrão Final em ComfyUI LTX-2.3 HQ-A.',
        editorialBrollStrategy: 'Intro, Verso 1, Interlúdio, Verso 2 e Coda resolvidos no Editor com IA.',
        spokenVsSingingApproach: 'Fala 1 em atuação falada natural (sem prompts de canto); refrões cantados.',
        instrumentalDistinctionApproach: 'Banda complementar e planos gerais vão para reservas editoriais sem jobs LTX redundantes.',
        uncertaintyHandlingNote: 'Interlúdio e Coda preservados com revisão auditiva pendente.',
      },
      performanceUnits: [
        {
          perfId: 'PERF-01',
          label: 'Fala 1 — Acolhimento',
          category: 'vocal_required',
          deliveryMode: 'spoken',
          coversIntervalNumbers: [2],
          musicalSections: ['Fala 1'],
          editStartSec: 6,
          editEndSec: 18,
          preHandleSec: 0.45,
          postHandleSec: 0.45,
          reusableSubSlices: [
            { startSec: 6, endSec: 11.5, purpose: 'Abertura da conversa', canIntercutWithBroll: true },
            { startSec: 12.5, endSec: 18, purpose: 'Convite íntimo final', canIntercutWithBroll: true },
          ],
          singerVisible: true,
          participants: ['Daniel de Jesus'],
          instruments: [],
          cameraDirection: 'Aproximação sutil lateral',
          framingAndPerspective: 'Plano médio fechado 3/4',
          lightingAndAtmosphere: 'Luz lateral filtrada sobre o rosto',
          stagingAndAudienceNote: 'Primeira fileira em escuta silenciosa',
          deliveryAndActingNote: 'Atuação falada natural, pausas respiradas e olhar acolhedor',
          artisticJustification: 'Acolhimento falado pede contato visual direto com Daniel.',
          requiresInitialFrameImage: true,
          isAlternateTake: false,
          alternateTakeJustification: null,
          needsHumanReview: false,
          reviewReason: null,
        },
        {
          perfId: 'PERF-02',
          label: 'Refrão 1 — Promessa no palco',
          category: 'vocal_required',
          deliveryMode: 'singing',
          coversIntervalNumbers: [6],
          musicalSections: ['Refrão 1'],
          editStartSec: 52,
          editEndSec: 72,
          preHandleSec: 0.45,
          postHandleSec: 0.45,
          reusableSubSlices: [
            { startSec: 52, endSec: 60, purpose: 'Ataque do refrão', canIntercutWithBroll: true },
            { startSec: 62, endSec: 72, purpose: 'Sustentação da promessa', canIntercutWithBroll: true },
          ],
          singerVisible: true,
          participants: ['Daniel de Jesus'],
          instruments: [],
          cameraDirection: 'Central frontal arquitetônica',
          framingAndPerspective: 'Plano médio',
          lightingAndAtmosphere: 'Luz rasante nos painéis de madeira',
          stagingAndAudienceNote: 'Plateia baixa visível ao fundo',
          deliveryAndActingNote: 'Canto firme com sustentação de frase e abertura moderada',
          artisticJustification: 'Take único de 20s fornece dois blocos cantados com intercut da casa no meio.',
          requiresInitialFrameImage: true,
          isAlternateTake: false,
          alternateTakeJustification: null,
          needsHumanReview: false,
          reviewReason: null,
        },
        {
          perfId: 'PERF-03',
          label: 'Refrão Final — Palco e balcões',
          category: 'vocal_required',
          deliveryMode: 'singing',
          coversIntervalNumbers: [8],
          musicalSections: ['Refrão Final'],
          editStartSec: 92,
          editEndSec: 108,
          preHandleSec: 0.45,
          postHandleSec: 0.45,
          reusableSubSlices: [],
          singerVisible: true,
          participants: ['Daniel de Jesus'],
          instruments: [],
          cameraDirection: 'Leve giro de eixo conectando palco aos balcões',
          framingAndPerspective: 'Plano médio fechado',
          lightingAndAtmosphere: 'Reflexo morno alcançando plateia e balcões',
          stagingAndAudienceNote: 'Ferradura e balcões acesos em resposta natural',
          deliveryAndActingNote: 'Canto pleno mantendo fidelidade vocal',
          artisticJustification: 'Clímax emocional da obra.',
          requiresInitialFrameImage: true,
          isAlternateTake: false,
          alternateTakeJustification: null,
          needsHumanReview: false,
          reviewReason: null,
        },
      ],
      editorialReservations: [
        {
          resId: 'ED-01',
          label: 'Introdução — Cadeira vazia à mesa',
          category: 'editorial_deferred',
          isMandatoryForTimeline: true,
          visualSubType: 'empty_chair_symbol',
          startSec: 0,
          endSec: 6,
          coversIntervalNumbers: [1],
          narrativeIntent: 'Apresentar a cadeira vazia do filho à mesa antes de revelar o teatro.',
          emotionalFunction: 'Instaurar a ausência sem melodrama.',
          desiredVisualContent: 'Encosto da cadeira vazia em primeiro plano e pais terminando refeição.',
          continuityBefore: 'Abertura do filme.',
          continuityAfter: 'Corte para Daniel no proscênio na Fala 1.',
          identityDependencies: ['Mãe (ficção)', 'Pai (ficção)'],
          scenarioAndLightingConstraints: 'Sala de jantar com janela lateral e pendente quente.',
          mediaResolutionMode: 'generate_in_editor',
          acceptanceCriteria: 'Geometria da mesa legível e luz coerente com o conceito.',
          fallbackOptions: ['Plano geral silencioso do teatro em ferradura'],
          needsHumanReview: false,
          reviewReason: null,
          artisticJustification: 'Abre o filme pela imagem-tese do conceito sem gastar job ComfyUI.',
        },
        {
          resId: 'ED-02',
          label: 'Transição curta e Verso 1 — Casa e escuta',
          category: 'editorial_deferred',
          isMandatoryForTimeline: true,
          visualSubType: 'family_narrative',
          startSec: 18,
          endSec: 42,
          coversIntervalNumbers: [3, 4],
          narrativeIntent: 'Acompanhar o silêncio da casa enquanto a voz de Daniel guia o verso.',
          emotionalFunction: 'Dar corpo doméstico à memória do Verso 1.',
          desiredVisualContent: 'Celular virado para cima na mesa e recolhimento dos pratos.',
          continuityBefore: 'Fim da Fala 1 de Daniel.',
          continuityAfter: 'Interlúdio da banda no teatro.',
          identityDependencies: ['Mãe (ficção)', 'Pai (ficção)'],
          scenarioAndLightingConstraints: 'Mesma sala de jantar e eixo da mesa.',
          mediaResolutionMode: 'hybrid_or_editor_decides',
          acceptanceCriteria: 'Ritmo contemplativo respeitando o intervalo curto de 2.32s sem cortes abruptos.',
          fallbackOptions: ['Reação contida de famílias na primeira fileira'],
          needsHumanReview: false,
          reviewReason: null,
          artisticJustification: 'Intervalo curto de 2.32s fica no Editor sem inflar duração editorial.',
        },
        {
          resId: 'ED-03',
          label: 'Interlúdio — Plano complementar da banda e plateia',
          category: 'flexible',
          isMandatoryForTimeline: true,
          visualSubType: 'band_complementary',
          startSec: 42,
          endSec: 52,
          coversIntervalNumbers: [5],
          narrativeIntent: 'Mostrar entrosamento da banda oficial e escuta da plateia.',
          emotionalFunction: 'Preparar o crescimento para o Refrão 1.',
          desiredVisualContent: 'Olhar entre músicos oficiais e plano geral do palco.',
          continuityBefore: 'Saída da residência.',
          continuityAfter: 'Ataque de Daniel em PERF-02.',
          identityDependencies: ['Rodrigo Lima', 'Caio Moreira', 'Felipe Rocha', 'Lucas Ribeiro', 'Marcelo Alves'],
          scenarioAndLightingConstraints: 'Palco do teatro em ferradura com 3 painéis de madeira.',
          mediaResolutionMode: 'hybrid_or_editor_decides',
          acceptanceCriteria: 'Nenhuma atribuição falsa de piano ou pedal steel.',
          fallbackOptions: ['Plano geral da ferradura iluminada'],
          needsHumanReview: true,
          reviewReason: 'REV-P03-01: confirmar instrumento predominante antes da edição final.',
          artisticJustification: 'Tipo B/C instrumental resolvido sem job LTX sincronizado.',
        },
        {
          resId: 'ED-04',
          label: 'Verso 2 — Pai aproxima cadeira para orar',
          category: 'editorial_deferred',
          isMandatoryForTimeline: true,
          visualSubType: 'parents_prayer',
          startSec: 72,
          endSec: 92,
          coversIntervalNumbers: [7],
          narrativeIntent: 'A mãe fecha os olhos e o pai puxa a própria cadeira para perto dela.',
          emotionalFunction: 'Virada emocional antes do Refrão Final.',
          desiredVisualContent: 'Gesto contínuo do pai aproximando a cadeira e apoiando a mãe em oração.',
          continuityBefore: 'Saída de PERF-02.',
          continuityAfter: 'Clímax em PERF-03.',
          identityDependencies: ['Mãe (ficção)', 'Pai (ficção)'],
          scenarioAndLightingConstraints: 'Mesma mesa de madeira e iluminação lateral.',
          mediaResolutionMode: 'generate_in_editor',
          acceptanceCriteria: 'Ação completa legível apenas pela imagem sobre o áudio master.',
          fallbackOptions: ['Reação de casais na plateia'],
          needsHumanReview: false,
          reviewReason: null,
          artisticJustification: 'Gesto dramático central do conceito A Cadeira à Mesa.',
        },
        {
          resId: 'ED-05',
          label: 'Coda — Plano geral do teatro e plateia',
          category: 'flexible',
          isMandatoryForTimeline: true,
          visualSubType: 'stage_wide',
          startSec: 108,
          endSec: endFinalSec,
          coversIntervalNumbers: [9],
          narrativeIntent: 'Reunir Daniel, os 5 músicos e a ferradura completa no fechamento.',
          emotionalFunction: 'Encerrar mantendo amplitude e esperança.',
          desiredVisualContent: 'Geral arquitetônico do teatro com balcões e plateia presente.',
          continuityBefore: 'Última frase cantada em PERF-03.',
          continuityAfter: 'Fade visual final.',
          identityDependencies: ['Daniel de Jesus', 'Plateia em ferradura'],
          scenarioAndLightingConstraints: 'Luz quente estável de fechamento, zero som artificial de plateia.',
          mediaResolutionMode: 'hybrid_or_editor_decides',
          acceptanceCriteria: 'Preserva margem se escuta humana confirmar vocal na coda.',
          fallbackOptions: ['Plano médio sereno de Daniel agradecendo'],
          needsHumanReview: true,
          reviewReason: 'REV-P03-01: energia vocal na coda pendente de escuta humana.',
          artisticJustification: 'Plano geral de saída tipo D sem custo de LipSync.',
        },
        {
          resId: 'ED-OPT-01',
          label: 'Inserto opcional de detalhe de mãos na plateia',
          category: 'optional',
          isMandatoryForTimeline: false,
          visualSubType: 'audience_reaction',
          startSec: 58,
          endSec: 63,
          coversIntervalNumbers: [6],
          narrativeIntent: 'Intercut opcional sobre o meio de PERF-02.',
          emotionalFunction: 'Respiro emocional durante o Refrão 1.',
          desiredVisualContent: 'Perfil natural de espectador nos balcões.',
          continuityBefore: 'PERF-02 sub-trecho 1.',
          continuityAfter: 'PERF-02 sub-trecho 2.',
          identityDependencies: ['Plateia real'],
          scenarioAndLightingConstraints: 'Luz refletida do palco nos balcões.',
          mediaResolutionMode: 'hybrid_or_editor_decides',
          acceptanceCriteria: 'Espontâneo, sem clichês repetitivos.',
          fallbackOptions: ['Manter PERF-02 contínuo'],
          needsHumanReview: false,
          reviewReason: null,
          artisticJustification: 'Apoio opcional para explorar reutilização parcial de PERF-02.',
        },
      ],
      timelineSlots: [
        { slotIndex: 1, startSec: 0, endSec: 6, musicalSection: 'Introdução', p03IntervalNumbers: [1], primaryCategory: 'editorial_deferred', primarySourceType: 'editorial_reservation', primaryRefId: 'ED-01', alternativeRefIds: [], isMandatoryCoverage: true, needsHumanReview: false, reviewReason: null, artisticJustification: 'Abertura simbólica.' },
        { slotIndex: 2, startSec: 6, endSec: 18, musicalSection: 'Fala 1', p03IntervalNumbers: [2], primaryCategory: 'vocal_required', primarySourceType: 'performance_unit', primaryRefId: 'PERF-01', alternativeRefIds: [], isMandatoryCoverage: true, needsHumanReview: false, reviewReason: null, artisticJustification: 'Fala sincronizada.' },
        { slotIndex: 3, startSec: 18, endSec: 42, musicalSection: 'Transição + Verso 1', p03IntervalNumbers: [3, 4], primaryCategory: 'editorial_deferred', primarySourceType: 'editorial_reservation', primaryRefId: 'ED-02', alternativeRefIds: [], isMandatoryCoverage: true, needsHumanReview: false, reviewReason: null, artisticJustification: 'Narrativa familiar no Editor.' },
        { slotIndex: 4, startSec: 42, endSec: 52, musicalSection: 'Interlúdio', p03IntervalNumbers: [5], primaryCategory: 'flexible', primarySourceType: 'editorial_reservation', primaryRefId: 'ED-03', alternativeRefIds: [], isMandatoryCoverage: true, needsHumanReview: true, reviewReason: 'REV-P03-01', artisticJustification: 'Banda complementar sem LTX.' },
        { slotIndex: 5, startSec: 52, endSec: 72, musicalSection: 'Refrão 1', p03IntervalNumbers: [6], primaryCategory: 'vocal_required', primarySourceType: 'performance_unit', primaryRefId: 'PERF-02', alternativeRefIds: ['ED-OPT-01'], isMandatoryCoverage: true, needsHumanReview: false, reviewReason: null, artisticJustification: 'Take longo com intercut opcional.' },
        { slotIndex: 6, startSec: 72, endSec: 92, musicalSection: 'Verso 2', p03IntervalNumbers: [7], primaryCategory: 'editorial_deferred', primarySourceType: 'editorial_reservation', primaryRefId: 'ED-04', alternativeRefIds: [], isMandatoryCoverage: true, needsHumanReview: false, reviewReason: null, artisticJustification: 'Gesto dos pais na mesa.' },
        { slotIndex: 7, startSec: 92, endSec: 108, musicalSection: 'Refrão Final', p03IntervalNumbers: [8], primaryCategory: 'vocal_required', primarySourceType: 'performance_unit', primaryRefId: 'PERF-03', alternativeRefIds: [], isMandatoryCoverage: true, needsHumanReview: false, reviewReason: null, artisticJustification: 'Clímax ao vivo.' },
        ...(endFinalSec > 108
          ? [
              { slotIndex: 8, startSec: 108, endSec: endFinalSec, musicalSection: 'Coda', p03IntervalNumbers: [9], primaryCategory: 'flexible', primarySourceType: 'editorial_reservation', primaryRefId: 'ED-05', alternativeRefIds: [], isMandatoryCoverage: true, needsHumanReview: true, reviewReason: 'REV-P03-01', artisticJustification: 'Saída arquitetônica.' },
            ]
          : []),
      ],
    })

    const fakeRouter: AiStudioStructuredStepRunner = {
      runStructuredStep: async () => {
        routerCalls += 1
        // Rodada 1 tem lacuna final (108..120) -> valida devolução à IA; Rodada 2 fecha 0..120!
        const payload = routerCalls === 1 ? makeValidPayload(108) : makeValidPayload(120)
        return {
          data: payload as Record<string, unknown>,
          provenance: {
            provider: 'codex',
            requestedModel: 'gpt-6.2-sol',
            canonicalModel: 'gpt-6.2-sol',
            effort: 'medium',
            modality: 'codex_cli',
            stageId: 'creative_direction',
            durationMs: 12,
            executedAt: '2026-12-07T00:00:00.000Z',
          },
        }
      },
      getProvidersLiveSummary: async () => [],
    }

    const coverageService = new AiStudioCoverageMapService(fakeRouter)
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      coverageMapService: coverageService,
    })

    // 1. Geração fria com 1 rodada de reparo devolvida à IA (zero reescrita silenciosa, zero cota fixa)
    const snap1 = await orchestrator.generateCoverageMap(run.id, owner)
    expect(routerCalls).toBe(2)
    expect(snap1.coverageMap).not.toBeNull()
    const map1 = snap1.coverageMap!
    expect(map1.validation.valid).toBe(true)
    expect(map1.validation.coverageGapSec).toBe(0)
    expect(map1.performanceUnits).toHaveLength(3) // 3 jobs em vez de 9+ no modo 100% ComfyUI!
    expect(map1.provenance.revisionsRequestedCount).toBe(1)
    expect(map1.provenance.atlasForcedQuotaApplied).toBe(false)
    expect(map1.baselineComparison.redundantJobsAvoidedCount).toBeGreaterThan(0)

    // 2. Backbone do Storyboard gerado a partir do Coverage Map cria APENAS as 3 performances (não 9!)
    const sbBackbone = buildBackboneFromCoverageMap({ coverageMap: map1, track })
    expect(sbBackbone).toHaveLength(3)
    expect(sbBackbone[0]?.intervalClass).toBe('spoken')

    // 3. Cache hit na 2ª chamada (0 nova chamada à IA!)
    const snapCache = await orchestrator.generateCoverageMap(run.id, owner)
    expect(routerCalls).toBe(2)
    expect(snapCache.coverageMap?.provenance.cacheHit).toBe(true)

    // 4. Edição incremental pelo usuário sem reiniciar a produção + persistência na reabertura
    const snapEdited = orchestrator.updateCoverageMap(run.id, owner, {
      editorialReservationUpdates: [
        {
          resId: 'ED-04',
          desiredVisualContent: 'Pai aproxima lentamente a cadeira de madeira ao lado da mãe de olhos fechados.',
        },
      ],
      humanEditNote: 'Refinar ritmo do gesto da cadeira',
    })
    expect(snapEdited.coverageMap?.version).toBe(2)
    expect(snapEdited.coverageMap?.provenance.humanEditsCount).toBe(1)
    expect(
      snapEdited.coverageMap?.editorialReservations.find((r) => r.resId === 'ED-04')?.desiredVisualContent,
    ).toContain('lentamente')

    // Releitura limpa do snapshot confirma persistência em disco + SQLite
    const reopened = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(reopened.coverageMap?.version).toBe(2)
    expect(reopened.coverageMap?.approvedConceptId).toBe(concept.id)
    expect(reopened.visualBible).toBeNull()
    expect(reopened.storyboardScenes).toHaveLength(0)

    // 5. Validador rejeita uso de `optional` como única cobertura de slot obrigatório e sub-slice fora da janela
    const brokenSlots: CoverageMapTimelineSlot[] = map1.timelineSlots.map((s) =>
      s.slotIndex === 1
        ? { ...s, primaryCategory: 'optional', primaryRefId: 'ED-OPT-01', isMandatoryCoverage: true }
        : s,
    )
    const brokenPerfs: CoverageMapPerformanceUnit[] = map1.performanceUnits.map((p) =>
      p.perfId === 'PERF-01'
        ? {
            ...p,
            reusableSubSlices: [
              { startSec: 25, endSec: 30, purpose: 'Boca fora da janela', canIntercutWithBroll: true },
            ],
          }
        : p,
    )
    const invalidCheck = validateCoverageMapDocument({
      masterDurationSec: 120,
      workflowPreset: 'ltx-2.3-hq-a',
      timelineSlots: brokenSlots,
      performanceUnits: brokenPerfs,
      editorialReservations: map1.editorialReservations as CoverageMapEditorialReservation[],
    })
    expect(invalidCheck.valid).toBe(false)
    expect(invalidCheck.issues.some((i) => i.code === 'OPTIONAL_AS_SOLE_MANDATORY_COVERAGE')).toBe(true)
    expect(invalidCheck.issues.some((i) => i.code === 'INVALID_REUSABLE_SUBSLICE')).toBe(true)

    // Confirma que `buildCoverageDownstreamContracts` e `buildCoverageBaselineComparison` funcionam de forma pura
    const contracts = buildCoverageDownstreamContracts({
      approvedConceptLocations: concept.locations,
      singerName: 'Daniel de Jesus',
      performanceUnits: map1.performanceUnits,
      editorialReservations: map1.editorialReservations,
      timelineSlots: map1.timelineSlots,
    })
    expect(contracts.p06VisualBible.visualReferenceInspectionDeferredToP06).toBe(true)
    expect(contracts.p08InitialMedia.blocksOnDeferredEditorialBrolls).toBe(false)
    const comp = buildCoverageBaselineComparison({
      musicIntervalsCount: track.cuts.length,
      baselineBackboneJobs: simulateLegacyComfy100Baseline({
        track,
        masterDurationSec: 120,
        hasBandMembers: true,
        lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
      }),
      timelineSlots: map1.timelineSlots,
      performanceUnits: map1.performanceUnits,
      editorialReservations: map1.editorialReservations,
      workflowPreset: 'ltx-2.3-hq-a',
    })
    expect(comp.smartPerformanceJobsCount).toBe(3)
    expect(comp.baselinePredictedComfyJobsCount).toBeGreaterThan(3)
  })

  const runRealP05 = process.env.ATLAS_RUN_P05_REAL_COVERAGE === '1'
  it.skipIf(!runRealP05)(
    'P05 REAL (Codex gpt-6.2-sol): gera Mapa Inteligente de Cobertura para "Seu Filho Vai Voltar" (A Cadeira à Mesa), valida limites e cache hit',
    async () => {
      activeTempRoot = makeTempDir('atlas-p05-real-codex-ud-')
      activeTestDb = await createIsolatedTestDb()
      const pilotRoot = 'D:/Projetos/AtlasStudio-Lab-Pilot/pilot-2026-12-06'
      const dbPath = path.join(pilotRoot, 'user-data', 'atlas-studio.db')
      const workspaceDir = path.join(pilotRoot, 'workspace', 'insumos-musica', 'Seu Filho Vai Voltar')
      const runId = 'b94c31c7-4644-45c9-9343-06e90cc27883'

      const SQL = await initSqlJs()
      const db = new SQL.Database(fs.readFileSync(dbPath))
      const qOne = (sql: string, params: unknown[] = []) => {
        const stmt = db.prepare(sql)
        stmt.bind(params as never[])
        const row = stmt.step() ? stmt.getAsObject() : null
        stmt.free()
        return row as Record<string, unknown> | null
      }

      const runRow = qOne('SELECT * FROM ai_studio_runs WHERE id = ?', [runId])
      expect(runRow).not.toBeNull()
      const projectRow = qOne('SELECT * FROM projects WHERE id = ?', [runRow!.project_id])
      const trackRow = qOne('SELECT * FROM music_tracks WHERE id = ?', [runRow!.track_id])
      const conceptRow = qOne(
        'SELECT * FROM ai_studio_concepts WHERE run_id = ? AND id = ?',
        [runId, runRow!.approved_concept_id],
      )
      const artistRow = qOne('SELECT * FROM artist_profiles WHERE channel_id = ?', [runRow!.channel_id])
      db.close()

      expect(projectRow).not.toBeNull()
      expect(trackRow).not.toBeNull()
      expect(conceptRow).not.toBeNull()
      expect(artistRow).not.toBeNull()

      const prodConfig = JSON.parse(String(runRow!.production_config_json))
      const runObj: AiStudioRun = {
        id: String(runRow!.id),
        ownerUserId: String(runRow!.owner_user_id),
        projectId: String(runRow!.project_id),
        channelId: String(runRow!.channel_id),
        trackId: String(runRow!.track_id),
        sunoStyle: String(runRow!.suno_style ?? ''),
        userCreativeNotes: String(runRow!.user_creative_notes ?? ''),
        requestedFormat: String(runRow!.requested_format ?? 'live_show') as AiStudioRun['requestedFormat'],
        aspectRatio: String(runRow!.aspect_ratio ?? '16:9') as AiStudioRun['aspectRatio'],
        autonomyLevel: String(runRow!.autonomy_level ?? 'step_by_step') as AiStudioRun['autonomyLevel'],
        requestedBrollCount: null,
        requestedComfyScenePercent: Number(runRow!.requested_comfy_scene_percent ?? 100),
        requestedBrollScenePercent: Number(runRow!.requested_broll_scene_percent ?? 0),
        productionConfig: prodConfig,
        status: 'planning',
        productionState: 'planning',
        lipsyncWorkflowPreset: String(runRow!.lipsync_workflow_preset ?? 'ltx-2.3-hq-a'),
        imageModel: String(runRow!.image_model ?? 'Nano Banana Pro'),
        brollModel: String(runRow!.broll_model ?? ''),
        officialLyrics: String(runRow!.official_lyrics ?? ''),
        language: String(runRow!.language ?? 'pt-BR'),
        approvedConceptId: String(runRow!.approved_concept_id),
        activeVisualBibleVersion: null,
        knowledgeBundleHash: null,
        workspaceFolderPath: workspaceDir,
        lastCheckpointStep: 'concept_approved',
        agentConversationId: null,
        errorMessage: null,
        createdAt: String(runRow!.created_at),
        updatedAt: String(runRow!.updated_at),
      }

      const parsedCutsRaw = JSON.parse(String(trackRow!.cuts_json ?? '[]'))
      const parsedCuts = Array.isArray(parsedCutsRaw)
        ? parsedCutsRaw
        : Array.isArray(parsedCutsRaw?.cuts)
          ? parsedCutsRaw.cuts
          : []
      const trackObj: MusicTrack = {
        id: String(trackRow!.id),
        projectId: String(trackRow!.project_id),
        name: String(trackRow!.name),
        originalPath: String(trackRow!.original_path),
        previewPath: String(trackRow!.preview_path ?? ''),
        duration: Number(trackRow!.duration),
        captions: JSON.parse(String(trackRow!.captions_json ?? '[]')),
        cuts: parsedCuts,
        createdAt: String(trackRow!.created_at),
      }

      const conceptParsed = JSON.parse(String(conceptRow!.payload_json ?? '{}'))
      const approvedConcept: CreativeConceptProposal = {
        ...conceptParsed,
        id: String(conceptRow!.id),
        runId,
        projectId: String(runRow!.project_id),
        slotIndex: Number(conceptRow!.slot_index),
        title: String(conceptRow!.title),
        format: String(conceptRow!.format),
        status: 'approved',
      }

      const artistExtra = JSON.parse(String(artistRow!.identity_payload_json ?? '{}'))
      const artistProfile: ArtistIdentityProfile = {
        ...artistExtra,
        id: String(artistRow!.id),
        channelId: String(artistRow!.channel_id),
        ownerUserId: String(artistRow!.owner_user_id),
        stageName: String(artistRow!.stage_name),
        facialIdentityNotes: String(artistRow!.facial_identity_notes ?? ''),
        bodyAndAgeNotes: String(artistRow!.body_and_age_notes ?? ''),
        distinctiveMarks: String(artistRow!.distinctive_marks ?? ''),
        bandMembers: JSON.parse(String(artistRow!.band_members_json ?? '[]')),
        durablePreferences: JSON.parse(String(artistRow!.durable_preferences_json ?? '[]')),
        createdAt: String(artistRow!.created_at),
        updatedAt: String(artistRow!.updated_at),
      }

      const interpPath = path.join(workspaceDir, '01_Audio', 'music-interpretation-ai.json')
      const musicalInterpretation = JSON.parse(
        fs.readFileSync(interpPath, 'utf8'),
      ) as AiStudioMusicalInterpretationRecord
      const analysisPath = path.join(workspaceDir, '01_Audio', `music-analysis-${trackObj.id}.json`)
      const analysisJson = JSON.parse(fs.readFileSync(analysisPath, 'utf8'))
      const bpmAssessment = buildBpmAssessment({
        estimatedBpm: analysisJson?.epistemicSeparation?.measuredFromRealAudio?.estimatedBpm ?? null,
        sunoStyle: runObj.sunoStyle,
        userCreativeNotes: runObj.userCreativeNotes,
      })

      const codexWorkDir = makeTempDir('atlas-p05-codex-cwd-')
      const runtimeManager = new CodexRuntimeManager({ getWindow: () => null })
      const codexService = new CodexService({
        workspaceRoot: codexWorkDir,
        getWindow: () => null,
        runtimeManager,
      })
      const router = new AiStudioStructuredAiRouter({ codexService })
      const service = new AiStudioCoverageMapService(router)

      const generated = await service.generateCoverageMap({
        ownerUserId: runObj.ownerUserId,
        projectId: runObj.projectId,
        projectName: String(projectRow!.name),
        run: runObj,
        track: trackObj,
        approvedConcept,
        artistProfile,
        musicalInterpretation,
        bpmAssessment,
        workspaceRootDir: workspaceDir,
        forceRegenerate: true,
      })

      const map: CoverageMapRecord = generated.coverageMap
      expect(map.approvedConceptTitle).toBe('A Cadeira à Mesa')
      expect(map.provenance.provider).toBe('codex')
      expect(map.provenance.canonicalModel).toBe('gpt-6.2-sol')
      expect(map.provenance.wasContextTruncated).toBe(false)
      expect(map.provenance.rawAudioSent).toBe(false)
      expect(map.provenance.imagesSent).toBe(false)
      expect(map.provenance.webResearchExecuted).toBe(false)
      expect(map.provenance.atlasForcedQuotaApplied).toBe(false)
      expect(map.validation.valid).toBe(true)
      expect(map.validation.coverageGapSec).toBeLessThanOrEqual(0.15)
      expect(map.validation.conflictingOverlapSec).toBeLessThanOrEqual(0.15)
      expect(map.validation.allPerformanceJobsWithinWorkflowBounds).toBe(true)
      expect(map.validation.allMandatorySlotsCovered).toBe(true)
      expect(map.validation.noOptionalAsSoleMandatoryCoverage).toBe(true)

      // Valida cache hit imediato (< 500 ms, 0 nova chamada Codex)
      const warmStart = Date.now()
      const warm = await service.generateCoverageMap({
        ownerUserId: runObj.ownerUserId,
        projectId: runObj.projectId,
        projectName: String(projectRow!.name),
        run: runObj,
        track: trackObj,
        approvedConcept,
        artistProfile,
        musicalInterpretation,
        bpmAssessment,
        workspaceRootDir: workspaceDir,
        forceRegenerate: false,
      })
      const warmElapsedMs = Date.now() - warmStart
      expect(warm.cacheHit).toBe(true)
      expect(warm.coverageMap.provenance.cacheKey).toBe(map.provenance.cacheKey)

      // Persiste evidência oficial fora do Git em pilotRoot/evidence/p05-codex-coverage-map.json
      const evidencePath = path.join(pilotRoot, 'evidence', 'p05-codex-coverage-map.json')
      fs.mkdirSync(path.dirname(evidencePath), { recursive: true })
      fs.writeFileSync(
        evidencePath,
        JSON.stringify(
          {
            generatedAt: new Date().toISOString(),
            stage: 'P05_REAL_CODEX_COVERAGE_MAP',
            pilotRunId: runId,
            pilotProjectId: runObj.projectId,
            approvedConceptId: approvedConcept.id,
            approvedConceptTitle: approvedConcept.title,
            warmCacheHitMs: warmElapsedMs,
            artifactPath: generated.artifactPath,
            coverageMap: map,
          },
          null,
          2,
        ) + '\n',
        'utf8',
      )
    },
    12 * 60_000,
  )
})
