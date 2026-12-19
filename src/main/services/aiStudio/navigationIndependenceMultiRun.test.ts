import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'
import { musicStructureBasis } from './musicStructureReview'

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
    getUserDataPath: () => tempRoot,
  }
})

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import type { VisualDependencyGraphState } from '../../../shared/aiStudio/visualDependencyEngine'

function makeDeferred<T = void>() {
  let resolve!: (val: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function seedArtistAndTrack(owner: string, projectId: string, runId: string, channelId: string, label: string) {
  const audioFile = path.join(tempRoot, `${label}.wav`)
  fs.writeFileSync(audioFile, Buffer.alloc(1024))
  const now = new Date().toISOString()
  const trackId = `tr-${label}-${runId.slice(0, 6)}`
  activeDb!
    .prepare(
      `INSERT INTO music_tracks
        (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, captions_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      trackId,
      projectId,
      channelId,
      `${label}.wav`,
      audioFile,
      audioFile,
      120,
      'automatico',
      JSON.stringify({
        version: 2,
        cuts: [
          { id: `${label}-c1`, start: 0, end: 8, label: 'Verso 1', kind: 'vocal' },
          { id: `${label}-c2`, start: 8, end: 16, label: 'Verso 2', kind: 'vocal' },
        ],
        selectedId: null,
        appliedPreset: null,
      }),
      JSON.stringify([
        { start: 0, end: 8, text: 'Primeiro verso da música' },
        { start: 8, end: 16, text: 'Segundo verso da música' },
      ]),
      now,
      now,
    )
  const track = musicRepository.get(trackId)!
  aiStudioRepository.updateRunStatus(runId, {
    channelId,
    trackId: track.id,
    productionConfig: {
      ...aiStudioRepository.getRun(runId)!.productionConfig,
      musicStructureReview: { basis: musicStructureBasis(track), confirmedAt: now, edits: [] },
    },
  })
  return track
}

function seedApprovedConcept(owner: string, projectId: string, runId: string, title: string) {
  const c1 = aiStudioRepository.saveConceptProposal({
    ownerUserId: owner,
    projectId,
    runId,
    slotIndex: 0,
    title,
    format: 'live_show',
    musicalJustification: 'Justificativa musical real',
    summaryScript: 'Roteiro resumido em atos',
    locations: ['Palco central'],
    wardrobeLooks: ['Jaqueta terrosa'],
    bandAndMicSetup: 'Banda completa',
    cinematographyLanguage: 'Anamórfica 35mm',
    artistMovementDirection: 'Natural ao centro',
    editingStrategy: 'Cortes nos tempos fortes',
    researchReferences: [],
    estimatedResources: { vocalScenes: 12, brollScenes: 4, credits: 0 },
  })
  aiStudioRepository.saveConceptProposal({
    ownerUserId: owner,
    projectId,
    runId,
    slotIndex: 1,
    title: `${title} B`,
    format: 'hybrid',
    musicalJustification: 'Justificativa B',
    summaryScript: 'Roteiro B',
    locations: ['Estúdio'],
    wardrobeLooks: ['Look B'],
    bandAndMicSetup: 'Solo',
    cinematographyLanguage: 'Prime 50mm',
    artistMovementDirection: 'Contido',
    editingStrategy: 'Contínuo',
    researchReferences: [],
    estimatedResources: { vocalScenes: 10, brollScenes: 6, credits: 0 },
  })
  aiStudioRepository.saveConceptProposal({
    ownerUserId: owner,
    projectId,
    runId,
    slotIndex: 2,
    title: `${title} C`,
    format: 'narrative',
    musicalJustification: 'Justificativa C',
    summaryScript: 'Roteiro C',
    locations: ['Externa'],
    wardrobeLooks: ['Look C'],
    bandAndMicSetup: 'Acústico',
    cinematographyLanguage: 'Natural',
    artistMovementDirection: 'Fluido',
    editingStrategy: 'Poético',
    researchReferences: [],
    estimatedResources: { vocalScenes: 8, brollScenes: 8, credits: 0 },
  })
  activeDb!.prepare(`UPDATE ai_studio_concepts SET status = 'approved' WHERE id = ?`).run(c1.id)
  aiStudioRepository.updateRunStatus(runId, { approvedConceptId: c1.id })
  return c1
}

function seedApprovedReferencesGraph(owner: string, projectId: string, runId: string) {
  const now = new Date().toISOString()
  const refPath = path.join(tempRoot, `ref-${runId}.png`)
  fs.writeFileSync(refPath, Buffer.from([137, 80, 78, 71]))
  const graph: VisualDependencyGraphState = {
    projectId,
    runId,
    schemaVersion: '1.0.0',
    updatedAt: now,
    scenes: {},
    nodes: {
      'perm-singer': {
        refId: 'perm-singer',
        bracketTag: '[cantor]',
        label: 'CharacterSheet Oficial',
        chainKind: 'singer_chain',
        nodeKind: 'permanent_singer_identity',
        entityKey: 'singer',
        upstreamRefIds: [],
        dependentRefIds: ['ref-singer-look'],
        dependentSceneIds: ['V01'],
        plannedPrompt: '',
        requiredModel: null,
        status: 'permanent_registered',
        currentLocalPath: refPath,
        currentAssetId: null,
        currentVersion: 1,
        visuallyApprovedByHuman: true,
        lockedByHuman: true,
        lockedForProduction: true,
        qcScore: 100,
        qcIssues: [],
        updatedAt: now,
      },
      'ref-singer-look': {
        refId: 'ref-singer-look',
        bracketTag: '[cantor_look]',
        label: 'Figurino do Cantor',
        chainKind: 'singer_chain',
        nodeKind: 'singer_wardrobe',
        entityKey: 'singer',
        upstreamRefIds: ['perm-singer'],
        dependentRefIds: [],
        dependentSceneIds: ['V01'],
        plannedPrompt: 'Cinematic 35mm photograph of [cantor] wearing warm jacket in timber studio stage.',
        requiredModel: 'Nano Banana Pro',
        status: 'approved',
        currentLocalPath: refPath,
        currentAssetId: null,
        currentVersion: 1,
        visuallyApprovedByHuman: true,
        lockedByHuman: true,
        lockedForProduction: true,
        qcScore: 95,
        qcIssues: [],
        updatedAt: now,
      },
    },
  }
  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: owner,
    projectId,
    runId,
    graph,
    flowProjectId: `fp-${runId}`,
    flowProjectTitle: `Proj ${runId}`,
  })
  aiStudioRepository.saveVisualBibleVersion({
    ownerUserId: owner,
    projectId,
    runId,
    visualConceptSummary: 'Estúdio intimista quente',
    geographyAndFloorPlan: 'Palco de madeira circular com janelas laterais',
    materialsAndPalette: ['madeira', 'âmbar'],
    lightingDirection: 'Luz quente lateral 3200K',
    wardrobeByRole: { cantor: 'Jaqueta terrosa' },
    stagePositionsRule: 'Cantor no centro',
    cameraRules: ['Manter rosto e boca visíveis'],
    continuityRules: ['Preservar iluminação'],
    plausibleOpticsAndFramings: ['50mm', '85mm'],
    microphoneSpec: 'Condensador vintage em pedestal',
    lockedReferenceIds: ['ref-singer-look'],
    approvedBy: 'user',
  })
}

describe('Independência de Navegação — 3 Produções Simultâneas sem Interrupção, Duplicação ou Perda', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-nav-indep-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('mantém Bíblia Visual (A), Conceitos (B) e Storyboard (C) rodando simultaneamente ao voltar à Central, criar 4ª produção e alternar telas sem duplicar nem perder estado', async () => {
    const owner = 'user-multi-nav'
    const ch = channelRepository.create({
      name: 'Artista Multi-Telas',
      description: 'Teste 3 produções simultâneas',
      channelType: 'music',
      color: '#35bf9b',
    })
    const officialImg = path.join(tempRoot, 'sheet.png')
    fs.writeFileSync(officialImg, Buffer.from([137, 80, 78, 71]))
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: ch.id,
      stageName: 'Artista Multi-Telas',
      permanentCharacterSheetPath: officialImg,
      primaryOfficialImagePath: officialImg,
      referenceImages: [{ id: 'img-1', path: officialImg, label: 'Oficial', category: 'character_sheet', isPrimary: true, createdAt: new Date().toISOString() }],
      bandMembers: [],
      equipment: [],
      tattoos: [],
    })

    // Gates assíncronos para controlar o avanço real das 3 operações simultâneas
    const artGateA = makeDeferred<void>()
    const conceptsGateB = makeDeferred<void>()
    const storyboardGateC = makeDeferred<void>()

    let artCallsA = 0
    let conceptsCallsB = 0
    let storyboardCallsC = 0

    const listJobs = vi.fn(async () => [])
    const flowSceneService = new FlowSceneAndBrollService({ provider: { listJobs } as never })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor({ flowSceneService }),
      artDirectionService: {
        generateVisualBibleAndDependencyGraph: async (ctx) => {
          artCallsA += 1
          ctx.onProgress?.('art_direction_bible')
          await Promise.resolve()
          ctx.onProgress?.('art_direction_prompts')
          await artGateA.promise
          ctx.onProgress?.('art_direction_saving')
          seedApprovedReferencesGraph(ctx.ownerUserId, ctx.projectId, ctx.run.id)
          return {
            bibleVersion: 1,
            visualBible: aiStudioRepository.getLatestVisualBible(ctx.run.id)!,
            graph: aiStudioRepository.getVisualDependencyGraph(ctx.run.id, ctx.ownerUserId)!.graph,
            artifactsWritten: [],
            totalGeneratableRefs: 1,
            estimatedTotalImageCredits: 0,
          }
        },
      },
      creativeConceptService: {
        generateResearchAndThreeConcepts: async (ctx) => {
          conceptsCallsB += 1
          ctx.onProgress?.('generating_concepts')
          await conceptsGateB.promise
          const saved = [0, 1, 2].map((slotIndex) =>
            aiStudioRepository.saveConceptProposal({
              ownerUserId: ctx.ownerUserId,
              projectId: ctx.projectId,
              runId: ctx.run.id,
              slotIndex,
              title: `Conceito ${slotIndex + 1} ${ctx.projectName}`,
              format: slotIndex === 0 ? 'live_show' : slotIndex === 1 ? 'hybrid' : 'narrative',
              musicalJustification: `Justificativa ${slotIndex + 1}`,
              summaryScript: `Roteiro ${slotIndex + 1}`,
              locations: [`Palco ${slotIndex + 1}`],
              wardrobeLooks: [`Look ${slotIndex + 1}`],
              bandAndMicSetup: 'Banda completa',
              cinematographyLanguage: '35mm',
              artistMovementDirection: 'Orgânico',
              editingStrategy: 'Musical',
              researchReferences: [],
              estimatedResources: { vocalScenes: 10, brollScenes: 4, credits: 0 },
            }),
          )
          return {
            researchSources: [],
            concepts: saved,
            artifactsWritten: [],
            originalityRetries: 0,
          }
        },
      },
      storyboardService: {
        generateCompleteStoryboard: async (ctx) => {
          storyboardCallsC += 1
          ctx.onProgress?.({
            active: true,
            stage: 'storyboard_prompts',
            stageLabel: 'Gerando prompts sincronizados...',
            progressPercent: 60,
            hasReliablePercent: true,
            realPercent: 50,
            approvedReferencesCount: 1,
            totalReferencesCount: 1,
            plannedScenesCount: 2,
            totalScenesCount: 2,
            generatedPromptsCount: 1,
            totalPromptsCount: 2,
            activeSpecialists: ['Engenharia de Prompts'],
            startedAt: new Date().toISOString(),
            completedAt: null,
            errorMessage: null,
            trigger: 'manual_ui',
          })
          await storyboardGateC.promise
          aiStudioRepository.saveStoryboardScenes({
            ownerUserId: ctx.ownerUserId,
            runId: ctx.run.id,
            projectId: ctx.projectId,
            scenes: [
              {
                sceneId: 'V01',
                sceneNumber: 1,
                sceneKind: 'vocal_lipsync',
                intervalClass: 'lead_vocal',
                requiresLipSync: true,
                editStartSec: 0,
                editEndSec: 8,
                genStartSec: 0,
                genEndSec: 8,
                syncOffsetSec: 0,
                flowPrompt: 'Prompt V01',
                ltxPrompt: 'LTX V01',
                veoPrompt: '',
              },
            ],
          })
          return {
            scenes: [
              {
                sceneId: 'V01',
                sceneNumber: 1,
                category: 'VOCAL_PERFORMANCE',
                videoEngine: 'comfy_ltx25',
                sceneKind: 'vocal_lipsync',
                intervalClass: 'lead_vocal',
                requiresLipSync: true,
                editStartSec: 0,
                editEndSec: 8,
                editDurationSec: 8,
                genStartSec: 0,
                genEndSec: 8,
                generationDurationSec: 8,
                syncOffsetSec: 0,
                audioWindowLabel: '0.0s–8.0s (sync +0.0s)',
                musicalSection: 'Verso 1',
                emotionalIntensity: 'intimate',
                lyricExcerpt: 'Primeiro verso',
                participants: ['Cantor'],
                instruments: [],
                referenceIds: ['ref-singer-look'],
                referenceLabels: ['Figurino'],
                spatialPosition: 'Centro',
                framing: 'Medium Close-Up',
                cameraAngle: 'Frontal',
                focalLength: '50mm',
                cameraMotion: 'Estável',
                bodyMotion: 'Natural',
                emotionalExpression: 'Sincera',
                lighting: 'Quente',
                flowPrompt: 'Prompt V01',
                ltxPrompt: 'LTX V01',
                veoPrompt: '',
                qcCriteria: ['Fidelidade facial'],
                editorialJustification: 'Abertura vocal',
              },
            ],
            validation: {
              valid: true,
              coverageOk: true,
              coverageGapSec: 0,
              overlapSec: 0,
              totalEditorialDurationSec: 8,
              masterDurationSec: 120,
              issues: [],
            },
            estimates: {
              totalScenes: 1,
              vocalPerformanceCount: 1,
              instrumentalPerformanceCount: 0,
              narrativeBrollCount: 0,
              totalEditorialDurationSec: 8,
              estimatedFlowImageGenerations: 1,
              estimatedFlowBrollVideos: 0,
              estimatedComfyLtxVideos: 1,
              estimatedGpuMinutes: 4,
              totalEstimatedFlowCredits: 0,
              allFlowConfirmedFree: true,
              hasUnknownFlowCost: false,
              flowCostSummaryLabel: '0 créditos',
            },
            editingStrategySummary: 'Montagem contínua',
            artifactsWritten: [],
          }
        },
      },
    })

    // Cria 3 produções independentes (A, B, C)
    const runA = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Produção A — Bíblia',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'prod-A'),
    })
    seedArtistAndTrack(owner, runA.run.projectId, runA.run.id, ch.id, 'track-A')
    seedApprovedConcept(owner, runA.run.projectId, runA.run.id, 'Conceito A')

    const runB = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Produção B — Conceitos',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'prod-B'),
    })
    seedArtistAndTrack(owner, runB.run.projectId, runB.run.id, ch.id, 'track-B')

    const runC = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Produção C — Storyboard',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'prod-C'),
    })
    seedArtistAndTrack(owner, runC.run.projectId, runC.run.id, ch.id, 'track-C')
    seedApprovedConcept(owner, runC.run.projectId, runC.run.id, 'Conceito C')
    seedApprovedReferencesGraph(owner, runC.run.projectId, runC.run.id)
    // O editor autoral deixa os créditos a cargo do diretor; a navegação exercita a criação da timeline.
    aiStudioRepository.updateRunStatus(runC.run.id, {
      productionConfig: {
        ...aiStudioRepository.getRun(runC.run.id)!.productionConfig,
        editingDirectorProvider: 'codex',
        editingDirectorAutonomyMode: 'autonomous_direction',
      },
    })

    // 1. Usuário inicia Gerar Bíblia Visual em A e sai da produção
    const pArtA = orchestrator.runArtDirection(runA.run.id, owner)
    await Promise.resolve()

    // 2. Volta para Central de Produções: A está viva e visível como operação ativa
    const hubAfterA = orchestrator.listHubData(owner)
    const summaryA1 = hubAfterA.runs.find((r) => r.run.id === runA.run.id)!
    expect(summaryA1.activeOperations?.some((op) => op.kind === 'art_direction')).toBe(true)
    expect(summaryA1.activeJobsCount).toBeGreaterThanOrEqual(1)
    expect(summaryA1.progress?.stageSummary).toMatch(/Bíblia Visual|prompts das referências/i)

    // 3. Abre Produção B e inicia Geração de Conceitos
    const pConceptsB = orchestrator.generateCreativeConcepts(runB.run.id, owner)
    await Promise.resolve()

    // 4. Abre Produção C e inicia Planejamento de Storyboard
    const pStoryboardC = orchestrator.planStoryboardAutomatically(runC.run.id, owner, {
      trigger: 'manual_ui',
    })
    await Promise.resolve()

    // 5. Cria uma 4ª produção (D) enquanto A, B e C rodam em paralelo
    const runD = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Produção D — Nova durante execução',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'prod-D'),
    })
    expect(runD.run.id).toBeTruthy()

    // 6. Central de Produções reflete TODAS as 3 operações simultâneas em andamento
    const hubAllRunning = orchestrator.listHubData(owner)
    expect(hubAllRunning.runs).toHaveLength(4)
    expect(
      hubAllRunning.runs
        .find((r) => r.run.id === runA.run.id)
        ?.activeOperations?.some((op) => op.kind === 'art_direction'),
    ).toBe(true)
    expect(
      hubAllRunning.runs
        .find((r) => r.run.id === runB.run.id)
        ?.activeOperations?.some((op) => op.kind === 'creative_concepts'),
    ).toBe(true)
    expect(
      hubAllRunning.runs
        .find((r) => r.run.id === runC.run.id)
        ?.activeOperations?.some((op) => op.kind === 'storyboard'),
    ).toBe(true)

    // 7. Retorna à Produção A e executa syncWorkspace: recupera imediatamente operação ativa sem interromper nem reconciliar como falha
    const snapAWhileRunning = await orchestrator.syncWorkspace(runA.run.id, owner)
    expect(listJobs).not.toHaveBeenCalled()
    expect(snapAWhileRunning.activeOperations?.some((op) => op.kind === 'art_direction')).toBe(true)
    expect(snapAWhileRunning.run.productionState).toBe('planning')

    // 8. Disparo duplicado em A, B e C (como se o usuário clicasse de novo ao retornar): single-flight impede duplicação!
    const pArtADup = orchestrator.runArtDirection(runA.run.id, owner)
    const pConceptsBDup = orchestrator.generateCreativeConcepts(runB.run.id, owner)
    const pStoryboardCDup = orchestrator.planStoryboardAutomatically(runC.run.id, owner, {
      trigger: 'manual_ui',
    })
    expect(artCallsA).toBe(1)
    expect(conceptsCallsB).toBe(1)
    expect(storyboardCallsC).toBe(1)

    // 9. Conclui fora de ordem (C -> A -> B) e valida persistência e estado final íntegro
    storyboardGateC.resolve()
    const [resC, resCDup] = await Promise.all([pStoryboardC, pStoryboardCDup])
    expect(resC.storyboardScenes).toHaveLength(1)
    expect(resCDup.storyboardScenes).toHaveLength(1)

    artGateA.resolve()
    const [resA, resADup] = await Promise.all([pArtA, pArtADup])
    expect(resA.visualBible).toBeTruthy()
    expect(resADup.visualBible).toBeTruthy()
    expect(resA.run.productionState).toBe('reference_review')

    conceptsGateB.resolve()
    const [resB, resBDup] = await Promise.all([pConceptsB, pConceptsBDup])
    expect(resB.concepts).toHaveLength(3)
    expect(resBDup.concepts).toHaveLength(3)
    expect(resB.run.productionState).toBe('concept_review')

    // Garante exatamente 1 execução real de cada operação (zero duplicações)
    expect(artCallsA).toBe(1)
    expect(conceptsCallsB).toBe(1)
    expect(storyboardCallsC).toBe(1)

    // Ao reabrir cada produção, resultados e status concluídos estão 100% persistidos e sem operações presas
    const finalSnapA = orchestrator.getWorkspaceSnapshot(runA.run.id, owner)
    const finalSnapB = orchestrator.getWorkspaceSnapshot(runB.run.id, owner)
    const finalSnapC = orchestrator.getWorkspaceSnapshot(runC.run.id, owner)
    expect(finalSnapA.activeOperations).toEqual([])
    expect(finalSnapA.recentOperationStatuses?.art_direction?.status).toBe('completed')
    expect(finalSnapA.visualBible).toBeTruthy()
    expect(finalSnapB.activeOperations).toEqual([])
    expect(finalSnapB.recentOperationStatuses?.creative_concepts?.status).toBe('completed')
    expect(finalSnapB.concepts).toHaveLength(3)
    expect(finalSnapC.activeOperations).toEqual([])
    expect(finalSnapC.storyboardScenes).toHaveLength(1)

    const finalHub = orchestrator.listHubData(owner)
    for (const r of finalHub.runs) {
      expect(r.activeOperations ?? []).toEqual([])
    }
  })

  it('isola erro permanente em uma produção sem interromper outras 2 produções em andamento e recupera o erro ao retornar', async () => {
    const owner = 'user-multi-error'
    const ch = channelRepository.create({
      name: 'Artista Isolamento',
      description: 'Teste erro isolado',
      channelType: 'music',
      color: '#6366f1',
    })
    const officialImg = path.join(tempRoot, 'sheet-iso.png')
    fs.writeFileSync(officialImg, Buffer.from([137, 80, 78, 71]))
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: ch.id,
      stageName: 'Artista Isolamento',
      permanentCharacterSheetPath: officialImg,
      primaryOfficialImagePath: officialImg,
      referenceImages: [{ id: 'img-1', path: officialImg, label: 'Oficial', category: 'character_sheet', isPrimary: true, createdAt: new Date().toISOString() }],
      bandMembers: [],
      equipment: [],
      tattoos: [],
    })

    const okGate1 = makeDeferred<void>()
    const okGate2 = makeDeferred<void>()
    const failGate = makeDeferred<void>()

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      artDirectionService: {
        generateVisualBibleAndDependencyGraph: async (ctx) => {
          if (ctx.projectName.includes('Falha')) {
            await failGate.promise
            throw new Error('Falha permanente simulada na Bíblia Visual')
          }
          if (ctx.projectName.includes('OK-1')) {
            await okGate1.promise
          } else {
            await okGate2.promise
          }
          seedApprovedReferencesGraph(ctx.ownerUserId, ctx.projectId, ctx.run.id)
          return {
            bibleVersion: 1,
            visualBible: aiStudioRepository.getLatestVisualBible(ctx.run.id)!,
            graph: aiStudioRepository.getVisualDependencyGraph(ctx.run.id, ctx.ownerUserId)!.graph,
            artifactsWritten: [],
            totalGeneratableRefs: 1,
            estimatedTotalImageCredits: 0,
          }
        },
      },
    })

    const rOk1 = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Prod OK-1',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'iso-ok1'),
    })
    seedArtistAndTrack(owner, rOk1.run.projectId, rOk1.run.id, ch.id, 'iso-t1')
    seedApprovedConcept(owner, rOk1.run.projectId, rOk1.run.id, 'C1')

    const rFail = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Prod Falha',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'iso-fail'),
    })
    seedArtistAndTrack(owner, rFail.run.projectId, rFail.run.id, ch.id, 'iso-tf')
    seedApprovedConcept(owner, rFail.run.projectId, rFail.run.id, 'CF')

    const rOk2 = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Prod OK-2',
      channelId: ch.id,
      projectFolderPath: path.join(tempRoot, 'iso-ok2'),
    })
    seedArtistAndTrack(owner, rOk2.run.projectId, rOk2.run.id, ch.id, 'iso-t2')
    seedApprovedConcept(owner, rOk2.run.projectId, rOk2.run.id, 'C2')

    const p1 = orchestrator.runArtDirection(rOk1.run.id, owner)
    const pFail = orchestrator.runArtDirection(rFail.run.id, owner)
    const p2 = orchestrator.runArtDirection(rOk2.run.id, owner)

    // Dispara erro permanente apenas em rFail
    failGate.resolve()
    await expect(pFail).rejects.toThrow(/Falha permanente simulada/)

    // As outras 2 produções continuam ativas normalmente!
    const snap1Mid = orchestrator.getWorkspaceSnapshot(rOk1.run.id, owner)
    const snap2Mid = orchestrator.getWorkspaceSnapshot(rOk2.run.id, owner)
    const snapFailAfter = orchestrator.getWorkspaceSnapshot(rFail.run.id, owner)
    expect(snap1Mid.activeOperations?.some((op) => op.kind === 'art_direction')).toBe(true)
    expect(snap2Mid.activeOperations?.some((op) => op.kind === 'art_direction')).toBe(true)
    expect(snapFailAfter.activeOperations).toEqual([])
    expect(snapFailAfter.recentOperationStatuses?.art_direction?.status).toBe('failed')
    expect(snapFailAfter.recentOperationStatuses?.art_direction?.errorMessage).toContain(
      'Falha permanente simulada',
    )

    // Conclui OK-1 e OK-2 com sucesso total
    okGate1.resolve()
    okGate2.resolve()
    const [done1, done2] = await Promise.all([p1, p2])
    expect(done1.visualBible).toBeTruthy()
    expect(done2.visualBible).toBeTruthy()
  })

  it('trava a proposta de conceito durante a geração da Bíblia Visual, persiste a trava ao sair/voltar e invalida derivados em cascata ao confirmar troca (sem mistura entre conceito antigo e novo)', async () => {
    const owner = 'user-concept-lock'
    const ch = channelRepository.create({
      name: 'Artista Trava Conceito',
      description: 'Teste trava persistente de conceito',
      channelType: 'music',
      color: '#35bf9b',
    })
    const officialImg = path.join(tempRoot, 'sheet-lock.png')
    fs.writeFileSync(officialImg, Buffer.from([137, 80, 78, 71]))
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: ch.id,
      stageName: 'Artista Trava Conceito',
      permanentCharacterSheetPath: officialImg,
      primaryOfficialImagePath: officialImg,
      referenceImages: [
        {
          id: 'img-lock',
          path: officialImg,
          label: 'Oficial',
          category: 'character_sheet',
          isPrimary: true,
          createdAt: new Date().toISOString(),
        },
      ],
      bandMembers: [],
      equipment: [],
      tattoos: [],
    })

    let bibleGate = makeDeferred<void>()
    let bibleGenCount = 0

    const makeOrchestrator = () =>
      new AiStudioProductionOrchestrator({
        executor: new AtlasToolsExecutor(),
        artDirectionService: {
          generateVisualBibleAndDependencyGraph: async (ctx) => {
            bibleGenCount += 1
            ctx.onProgress?.('art_direction_bible')
            await bibleGate.promise
            ctx.onProgress?.('art_direction_saving')
            const now = new Date().toISOString()
            const refPath = path.join(tempRoot, `ref-${ctx.approvedConcept.id}.png`)
            fs.writeFileSync(refPath, Buffer.from([137, 80, 78, 71]))
            aiStudioRepository.saveVisualBibleVersion({
              ownerUserId: ctx.ownerUserId,
              projectId: ctx.projectId,
              runId: ctx.run.id,
              visualConceptSummary: `Bíblia exclusiva do conceito "${ctx.approvedConcept.title}"`,
              geographyAndFloorPlan: `Cenário exclusivo de ${ctx.approvedConcept.title}`,
              materialsAndPalette: ['paleta'],
              lightingDirection: 'Iluminação coerente',
              wardrobeByRole: { cantor: `Figurino de ${ctx.approvedConcept.title}` },
              stagePositionsRule: 'Centro',
              cameraRules: ['Regra 1'],
              continuityRules: ['Continuidade 1'],
              plausibleOpticsAndFramings: ['50mm'],
              microphoneSpec: 'Condensador',
              lockedReferenceIds: [],
              approvedBy: 'user',
            })
            aiStudioRepository.saveVisualDependencyGraph({
              ownerUserId: ctx.ownerUserId,
              projectId: ctx.projectId,
              runId: ctx.run.id,
              graph: {
                projectId: ctx.projectId,
                runId: ctx.run.id,
                schemaVersion: '1.0.0',
                updatedAt: now,
                scenes: {},
                nodes: {
                  'perm-singer': {
                    refId: 'perm-singer',
                    bracketTag: '[cantor]',
                    label: 'CharacterSheet Oficial',
                    chainKind: 'singer_chain',
                    nodeKind: 'permanent_singer_identity',
                    entityKey: 'singer',
                    upstreamRefIds: [],
                    dependentRefIds: [`ref-${ctx.approvedConcept.slotIndex}`],
                    dependentSceneIds: [],
                    plannedPrompt: '',
                    requiredModel: null,
                    status: 'permanent_registered',
                    currentLocalPath: officialImg,
                    currentAssetId: null,
                    currentVersion: 1,
                    visuallyApprovedByHuman: true,
                    lockedByHuman: true,
                    lockedForProduction: true,
                    qcScore: 100,
                    qcIssues: [],
                    updatedAt: now,
                  },
                  [`ref-${ctx.approvedConcept.slotIndex}`]: {
                    refId: `ref-${ctx.approvedConcept.slotIndex}`,
                    bracketTag: '[cantor_look]',
                    label: `Ref de ${ctx.approvedConcept.title}`,
                    chainKind: 'singer_chain',
                    nodeKind: 'singer_wardrobe',
                    entityKey: 'singer',
                    upstreamRefIds: ['perm-singer'],
                    dependentRefIds: [],
                    dependentSceneIds: [],
                    plannedPrompt: `Cinematic 35mm portrait matching ${ctx.approvedConcept.title} with full lighting and wardrobe continuity.`,
                    requiredModel: 'Nano Banana Pro',
                    status: 'planned',
                    currentLocalPath: null,
                    currentAssetId: null,
                    currentVersion: 0,
                    visuallyApprovedByHuman: false,
                    lockedByHuman: false,
                    lockedForProduction: false,
                    qcScore: null,
                    qcIssues: [],
                    updatedAt: now,
                  },
                },
              },
              flowProjectId: `fp-${ctx.run.id}`,
              flowProjectTitle: ctx.projectName,
            })
            return {
              bibleVersion: 1,
              visualBible: aiStudioRepository.getLatestVisualBible(ctx.run.id)!,
              graph: aiStudioRepository.getVisualDependencyGraph(ctx.run.id, ctx.ownerUserId)!.graph,
              artifactsWritten: [],
              totalGeneratableRefs: 1,
              estimatedTotalImageCredits: 0,
            }
          },
        },
      })

    const orchestrator = makeOrchestrator()
    const projDir = path.join(tempRoot, 'prod-concept-lock')
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Trava Conceito',
      channelId: ch.id,
      projectFolderPath: projDir,
    })
    const track = seedArtistAndTrack(owner, created.run.projectId, created.run.id, ch.id, 'lock-track')
    seedApprovedConcept(owner, created.run.projectId, created.run.id, 'Conceito Alpha')
    const concepts = aiStudioRepository.listConcepts(created.run.id)
    const concept1 = concepts[0]!
    const concept2 = concepts[1]!

    // 1. Inicia "Gerar Bíblia Visual" para Conceito Alpha -> trava imediatamente (locked_in_progress)
    const pBible1 = orchestrator.runArtDirection(created.run.id, owner)
    await Promise.resolve()

    // 2. Sai da produção (consulta Central) e volta à produção -> bloqueio reflete em ambas as telas
    const hubDuring = orchestrator.listHubData(owner).runs.find((r) => r.run.id === created.run.id)!
    expect(hubDuring.conceptLock?.mode).toBe('locked_in_progress')
    expect(hubDuring.conceptLock?.locked).toBe(true)
    expect(hubDuring.conceptLock?.canSwitchNow).toBe(false)
    expect(hubDuring.conceptLock?.activeConceptTitle).toBe('Conceito Alpha')
    expect(hubDuring.conceptLock?.statusLabel).toBe(
      'Conceito travado durante a geração da Bíblia Visual',
    )

    const snapDuring = orchestrator.getWorkspaceSnapshot(created.run.id, owner)
    expect(snapDuring.conceptLock?.mode).toBe('locked_in_progress')

    // 3. Tentar trocar para Conceito 2 durante a geração (mesmo passando confirmação!) -> BLOQUEADO no backend!
    await expect(
      orchestrator.approveConcept(created.run.id, owner, concept2.id, 'Tentativa indevida durante geração', {
        confirmCascadeInvalidation: true,
      }),
    ).rejects.toThrow(/CONCEPT_LOCKED_DURING_GENERATION.*A Bíblia Visual está sendo gerada/)

    // Conceito ativo permanece inalterado (Conceito Alpha)
    expect(aiStudioRepository.getRun(created.run.id)?.approvedConceptId).toBe(concept1.id)

    // 4. Conclui geração da Bíblia Visual do Conceito Alpha
    bibleGate.resolve()
    const afterBible1 = await pBible1
    expect(afterBible1.visualBible?.visualConceptSummary).toContain('Conceito Alpha')
    expect(afterBible1.conceptLock?.mode).toBe('locked_with_dependents')
    expect(afterBible1.conceptLock?.locked).toBe(true)
    expect(afterBible1.conceptLock?.requiresConfirmationToSwitch).toBe(true)

    // 5. Popula referências geradas, storyboard, prompts, mídias de cena e artefatos em disco derivados do Conceito Alpha
    const oldStoryboardFile = path.join(projDir, '03_Direcao', 'storyboard-complete.json')
    const oldPromptsFile = path.join(projDir, '05_Prompts', 'scene-prompts.json')
    fs.mkdirSync(path.dirname(oldStoryboardFile), { recursive: true })
    fs.mkdirSync(path.dirname(oldPromptsFile), { recursive: true })
    fs.writeFileSync(oldStoryboardFile, JSON.stringify({ concept: 'Alpha' }))
    fs.writeFileSync(oldPromptsFile, JSON.stringify({ concept: 'Alpha' }))

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      runId: created.run.id,
      projectId: created.run.projectId,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 8,
          genStartSec: 0,
          genEndSec: 8,
          syncOffsetSec: 0,
          flowPrompt: 'Prompt antigo do Conceito Alpha',
          ltxPrompt: 'LTX antigo do Conceito Alpha',
          veoPrompt: '',
        },
      ],
    })
    const oldAssetPath = path.join(projDir, '06_Imagens', 'old-v01.png')
    fs.mkdirSync(path.dirname(oldAssetPath), { recursive: true })
    fs.writeFileSync(oldAssetPath, Buffer.from([137, 80, 78, 71]))
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: created.run.projectId,
      runId: created.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 1,
      localPath: oldAssetPath,
      relativePath: '06_Imagens/old-v01.png',
      sha256: 'sha-old-alpha',
      fileSize: 4,
      mimeType: 'image/png',
      provider: 'google_flow_flowpilot',
      approvalStatus: 'approved',
    })

    // Simula reinicialização / nova instância do orquestrador (persistência real no banco!)
    const freshOrchestrator = makeOrchestrator()
    const persistedSnap = freshOrchestrator.getWorkspaceSnapshot(created.run.id, owner)
    expect(persistedSnap.conceptLock?.mode).toBe('locked_with_dependents')
    expect(persistedSnap.conceptLock?.dependents.hasVisualBible).toBe(true)
    expect(persistedSnap.conceptLock?.dependents.referencesCount).toBe(1)
    expect(persistedSnap.conceptLock?.dependents.scenesCount).toBe(1)
    expect(persistedSnap.conceptLock?.dependents.sceneAssetsCount).toBe(1)

    // 6. Tentar trocar de conceito SEM confirmação forte -> BLOQUEADO no backend!
    await expect(
      freshOrchestrator.approveConcept(created.run.id, owner, concept2.id, 'Troca sem confirmação'),
    ).rejects.toThrow(/CONCEPT_SWITCH_REQUIRES_CONFIRMATION/)
    // Nada foi apagado nem trocado
    expect(aiStudioRepository.getRun(created.run.id)?.approvedConceptId).toBe(concept1.id)
    expect(aiStudioRepository.listStoryboardScenes(created.run.id, owner)).toHaveLength(1)

    // 7. Confirmação forte de troca -> invalida TODOS os derivados do Conceito Alpha e gera nova Bíblia limpa do Conceito 2!
    bibleGate = makeDeferred<void>()
    bibleGate.resolve()
    const switchedSnap = await freshOrchestrator.approveConcept(
      created.run.id,
      owner,
      concept2.id,
      'Troca explicitamente confirmada pelo diretor',
      { confirmCascadeInvalidation: true },
    )

    expect(bibleGenCount).toBe(2)
    expect(switchedSnap.run.approvedConceptId).toBe(concept2.id)
    // Nova Bíblia Visual pertence exclusivamente ao Conceito 2 (zero mistura com Conceito Alpha!)
    expect(switchedSnap.visualBible?.visualConceptSummary).toBe(
      `Bíblia exclusiva do conceito "${concept2.title}"`,
    )
    expect(switchedSnap.visualBible?.visualConceptSummary).not.toBe(
      `Bíblia exclusiva do conceito "${concept1.title}"`,
    )
    // Referências antigas, storyboard, prompts e mídias derivadas do Conceito Alpha foram totalmente invalidados!
    const newNodeIds = Object.keys(switchedSnap.dependencyGraph?.graph.nodes ?? {})
    expect(newNodeIds).toContain(`ref-${concept2.slotIndex}`)
    expect(newNodeIds).not.toContain(`ref-${concept1.slotIndex}`)
    expect(switchedSnap.storyboardScenes).toEqual([])
    expect(switchedSnap.sceneAssets).toEqual([])
    expect(fs.existsSync(oldStoryboardFile)).toBe(false)
    expect(fs.existsSync(oldPromptsFile)).toBe(false)

    // Áudio master, letra alinhada, cortes e identidade permanente foram preservados intactos!
    const preservedTrack = musicRepository.get(track.id)
    expect(preservedTrack?.duration).toBe(120)
    expect(preservedTrack?.captions.length).toBeGreaterThanOrEqual(2)
    expect(preservedTrack?.cuts.length).toBeGreaterThanOrEqual(2)
    expect(aiStudioRepository.getArtistProfileByChannel(ch.id, owner)?.stageName).toBe(
      'Artista Trava Conceito',
    )
    // E após a nova Bíblia Visual concluir, o Conceito 2 permanece travado por padrão!
    expect(switchedSnap.conceptLock?.mode).toBe('locked_with_dependents')
    expect(switchedSnap.conceptLock?.activeConceptId).toBe(concept2.id)
  })
})
