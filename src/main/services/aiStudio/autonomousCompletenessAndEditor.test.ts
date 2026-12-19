import crypto from 'node:crypto'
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
    getUserDataPath: () => tempRoot,
  }
})

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { musicStructureBasis } from './musicStructureReview'
import { runFfmpegResult } from '../audio/ffmpeg'
import {
  LIPSYNC_EVALUATOR_NON_INFALLIBLE_POLICY,
  LIPSYNC_POSITIVE_HUMAN_REFERENCES,
  isUserApprovedLtx23PositiveReference,
} from '../../../shared/aiStudio/lipSyncQc'
import type { AiStudioProductionNotificationEvent } from '../../../shared/aiStudio/ipcTypes'
import type { VisualDependencyGraphState } from '../../../shared/aiStudio/visualDependencyEngine'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'

async function ff(args: string[]) {
  const r = await runFfmpegResult(['-hide_banner', '-loglevel', 'error', ...args], { timeoutMs: 60_000 })
  if (r.code !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`)
}

async function makeWav(destPath: string, durationSec: number) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  await ff([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:sample_rate=44100:duration=${durationSec}`,
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    destPath,
  ])
}

async function makeMovingMp4(destPath: string, durationSec: number, filter = 'testsrc') {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  await ff([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `${filter}=duration=${durationSec}:size=640x360:rate=24`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-an',
    destPath,
  ])
}

const VALID_TEST_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
)

function makePng(destPath: string) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  fs.writeFileSync(destPath, VALID_TEST_PNG)
}

function seedArtistWithIdentity(owner: string, name = 'Artista Autônomo') {
  const ch = channelRepository.create({
    name,
    description: 'Teste autonomia completa',
    channelType: 'music',
    color: '#22c55e',
  })
  const sheetPath = path.join(tempRoot, `sheet-${ch.id}.png`)
  makePng(sheetPath)
  aiStudioRepository.upsertArtistProfile({
    ownerUserId: owner,
    channelId: ch.id,
    stageName: name,
    permanentCharacterSheetPath: sheetPath,
    primaryOfficialImagePath: sheetPath,
    referenceImages: [
      {
        id: `img-${ch.id}`,
        path: sheetPath,
        label: 'CharacterSheet Oficial',
        category: 'character_sheet',
        isPrimary: true,
        createdAt: new Date().toISOString(),
      },
    ],
    bandMembers: [],
    equipment: [],
    tattoos: [],
  })
  return { channel: ch, sheetPath }
}

function buildPendingGraph(projectId: string, runId: string, sheetPath: string, approved: boolean): VisualDependencyGraphState {
  const now = new Date().toISOString()
  return {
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
        dependentRefIds: ['ref-look-1'],
        dependentSceneIds: ['V01', 'B02'],
        plannedPrompt: '',
        requiredModel: null,
        status: 'permanent_registered',
        currentLocalPath: sheetPath,
        currentAssetId: null,
        currentVersion: 1,
        visuallyApprovedByHuman: true,
        lockedByHuman: true,
        lockedForProduction: true,
        qcScore: 100,
        qcIssues: [],
        updatedAt: now,
      },
      'ref-look-1': {
        refId: 'ref-look-1',
        bracketTag: '[cantor_look]',
        label: 'Figurino Principal',
        chainKind: 'singer_chain',
        nodeKind: 'singer_wardrobe',
        entityKey: 'singer',
        upstreamRefIds: ['perm-singer'],
        dependentRefIds: [],
        dependentSceneIds: ['V01', 'B02'],
        plannedPrompt: 'Cinematic 35mm portrait of [cantor] in warm timber studio stage with amber key light.',
        requiredModel: 'Nano Banana Pro',
        status: approved ? 'approved' : 'planned',
        currentLocalPath: approved ? sheetPath : null,
        currentAssetId: null,
        currentVersion: approved ? 1 : 0,
        visuallyApprovedByHuman: approved,
        lockedByHuman: approved,
        lockedForProduction: approved,
        qcScore: approved ? 95 : null,
        qcIssues: [],
        updatedAt: now,
      },
    },
  }
}

function seedTwoScenes(owner: string, projectId: string, runId: string) {
  aiStudioRepository.saveStoryboardScenes({
    ownerUserId: owner,
    projectId,
    runId,
    scenes: [
      {
        sceneId: 'V01',
        sceneNumber: 1,
        sceneKind: 'vocal_lipsync',
        intervalClass: 'lead_vocal',
        requiresLipSync: true,
        editStartSec: 0,
        editEndSec: 3,
        genStartSec: 0,
        genEndSec: 3,
        syncOffsetSec: 0,
        flowPrompt: 'Singer portrait on stage',
        ltxPrompt: 'Singer performing lead vocal naturally',
        veoPrompt: '',
        attributes: { sceneId: 'V01', category: 'VOCAL_PERFORMANCE' },
      },
      {
        sceneId: 'B02',
        sceneNumber: 2,
        sceneKind: 'broll',
        intervalClass: 'instrumental',
        requiresLipSync: false,
        editStartSec: 3,
        editEndSec: 6,
        genStartSec: 3,
        genEndSec: 6,
        syncOffsetSec: 0,
        flowPrompt: 'Atmospheric studio lights broll',
        ltxPrompt: '',
        veoPrompt: 'Slow dolly over warm studio guitars',
        attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL' },
      },
    ],
  })
}

function saveCompletedFrameBatch(owner: string, projectId: string, runId: string) {
  const now = new Date().toISOString()
  aiStudioRepository.saveSceneFrameBatch({
    batchId: `fb-${runId}`,
    ownerUserId: owner,
    projectId,
    runId,
    authorizationId: 'auth',
    approvalMode: 'autonomous',
    status: 'completed',
    currentPhase: 'completed',
    currentSceneNumber: null,
    currentSceneId: null,
    nextSceneNumber: null,
    nextSceneId: null,
    currentStageLabel: 'Concluído',
    maxRetriesPerScene: 2,
    orderedSceneNumbers: [1, 2],
    items: {},
    totalTargets: 2,
    completedCount: 2,
    generatedCount: 2,
    approvedCount: 2,
    rejectedCount: 0,
    pendingCount: 0,
    creditsUsedInBatch: 0,
    imagesGeneratedInBatch: 2,
    startedWithFreeModality: true,
    startedAt: now,
    elapsedMs: 100,
    lastResumedAt: null,
    pausedAt: null,
    finishedAt: now,
    errorMessage: null,
    recentActivity: [],
    updatedAt: now,
  } as never)
}

function saveAsset(params: {
  owner: string
  projectId: string
  runId: string
  sceneNumber: number
  sceneId: string
  role: 'frame_image' | 'lipsync_video' | 'broll_video'
  version?: number
  filePath: string
  durationSec?: number
  modelUsed?: string
}) {
  const buf = fs.readFileSync(params.filePath)
  return aiStudioRepository.saveSceneAsset({
    ownerUserId: params.owner,
    projectId: params.projectId,
    runId: params.runId,
    sceneNumber: params.sceneNumber,
    sceneId: params.sceneId,
    assetRole: params.role,
    version: params.version ?? 1,
    localPath: params.filePath,
    relativePath: `${params.role === 'frame_image' ? '06_Imagens' : '07_Videos'}/${path.basename(params.filePath)}`,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    fileSize: buf.length,
    mimeType: params.role === 'frame_image' ? 'image/png' : 'video/mp4',
    width: 640,
    height: 360,
    durationSec: params.durationSec ?? (params.role === 'frame_image' ? null : 3),
    fps: params.role === 'frame_image' ? null : 24,
    provider: params.role === 'lipsync_video' ? 'comfyui_runpod' : 'google_flow_flowpilot',
    modelUsed: params.modelUsed ?? (params.role === 'lipsync_video' ? 'ltx-2.3-hq-a' : 'Veo 3.1'),
    promptUsed: 'test-fixture',
    approvalStatus: 'approved',
    pilotQcAccepted: true,
    lockedByHuman: false,
  } as never)
}

describe('Atlas Studio — Autonomia Completa, Finalização, Editor Preservado, Multiprojeto e Orçamento', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-autonomy-full-'))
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

  it('Fluxo autônomo completo (Opção A — Exportação automática): da criação à exportação final, exigindo apenas escolha do conceito e autorização única de orçamento', async () => {
    const owner = 'user-auto-a'
    const { channel, sheetPath } = seedArtistWithIdentity(owner)
    const prodDir = path.join(tempRoot, 'prod-auto-a')
    const wavPath = path.join(prodDir, '01_Audio', 'master.wav')
    await makeWav(wavPath, 6.0)

    const notifications: AiStudioProductionNotificationEvent[] = []
    let conceptsCreated = 0
    const reviewedChoices: string[] = []
    let artDirectionRuns = 0
    let storyboardRuns = 0

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      callbacks: {
        onProductionNotification: (ev) => notifications.push(ev),
      },
      transcribeAudio: async () => ({
        cues: [
          { start: 0.2, end: 2.8, text: 'Primeira frase cantada' },
          { start: 3.1, end: 5.7, text: 'Segunda frase cantada' },
        ],
        words: [
          { start: 0.2, end: 1.0, word: 'Primeira' },
          { start: 1.0, end: 1.9, word: 'frase' },
          { start: 1.9, end: 2.8, word: 'cantada' },
          { start: 3.1, end: 4.0, word: 'Segunda' },
          { start: 4.0, end: 4.8, word: 'frase' },
          { start: 4.8, end: 5.7, word: 'cantada' },
        ],
        language: 'pt',
        model: 'fixture-local',
      } as never),
      creativeConceptService: {
        generateResearchAndThreeConcepts: async (ctx) => {
          conceptsCreated += 1
          reviewedChoices.push(...(ctx.temporalIntervals ?? []).flatMap((cut) => cut.reviewedChoice ? [cut.reviewedChoice] : []))
          const concepts = [0, 1, 2].map((slotIndex) =>
            aiStudioRepository.saveConceptProposal({
              ownerUserId: ctx.ownerUserId,
              projectId: ctx.projectId,
              runId: ctx.run.id,
              slotIndex,
              title: `Proposta Autônoma ${slotIndex + 1}`,
              format: slotIndex === 0 ? 'live_show' : slotIndex === 1 ? 'hybrid' : 'narrative',
              musicalJustification: 'Alinhada à dinâmica musical',
              summaryScript: 'Roteiro completo em atos',
              locations: ['Palco central'],
              wardrobeLooks: ['Jaqueta quente'],
              bandAndMicSetup: 'Banda completa',
              cinematographyLanguage: 'Anamórfica 35mm',
              artistMovementDirection: 'Natural ao centro',
              editingStrategy: 'Cortes rítmicos',
              researchReferences: [],
              estimatedResources: { vocalScenes: 1, brollScenes: 1, credits: 0 },
            }),
          )
          return { researchSources: [], concepts, artifactsWritten: [], originalityRetries: 0 }
        },
      },
      artDirectionService: {
        generateVisualBibleAndDependencyGraph: async (ctx) => {
          artDirectionRuns += 1
          const graph = buildPendingGraph(ctx.projectId, ctx.run.id, sheetPath, false)
          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId: ctx.ownerUserId,
            projectId: ctx.projectId,
            runId: ctx.run.id,
            graph,
            flowProjectId: `fp-${ctx.run.id}`,
            flowProjectTitle: ctx.projectName,
          })
          const bible = aiStudioRepository.saveVisualBibleVersion({
            ownerUserId: ctx.ownerUserId,
            projectId: ctx.projectId,
            runId: ctx.run.id,
            visualConceptSummary: 'Estúdio quente',
            geographyAndFloorPlan: 'Palco central de madeira',
            materialsAndPalette: ['madeira', 'âmbar'],
            lightingDirection: 'Luz lateral 3200K',
            wardrobeByRole: { cantor: 'Jaqueta quente' },
            stagePositionsRule: 'Cantor no centro',
            cameraRules: ['Manter rosto visível'],
            continuityRules: ['Preservar paleta'],
            plausibleOpticsAndFramings: ['50mm'],
            microphoneSpec: 'Condensador vintage',
            lockedReferenceIds: [],
            approvedBy: 'user',
          })
          return {
            bibleVersion: bible.version,
            visualBible: bible,
            graph,
            artifactsWritten: [],
            totalGeneratableRefs: 1,
            estimatedTotalImageCredits: 0,
          }
        },
      },
      storyboardService: {
        generateCompleteStoryboard: async (ctx) => {
          storyboardRuns += 1
          seedTwoScenes(ctx.ownerUserId, ctx.projectId, ctx.run.id)
          const saved = aiStudioRepository.listStoryboardScenes(ctx.run.id, ctx.ownerUserId)
          return {
            scenes: saved as never,
            validation: { valid: true, issues: [], totalDurationSec: 6 } as never,
            estimates: {} as never,
            artifactsWritten: [],
          }
        },
      },
    })

    // 1. Criação da produção em Modo Autônomo + Exportação automática
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Autônomo Exportação Automática',
      channelId: channel.id,
      audioFilePath: wavPath,
      officialLyrics: 'Primeira frase cantada\nSegunda frase cantada',
      projectFolderPath: prodDir,
      autonomyLevel: 'autonomous_bounded',
      productionConfig: { finalizationMode: 'auto_export' },
    })
    const rid = created.run.id
    const pid = created.project.id
    expect(created.finalizationMode).toBe('auto_export')

    // 2. A análise termina antes das propostas e aguarda revisão, inclusive no modo autônomo.
    const step1 = await orchestrator.advanceAutonomousPipeline(rid, owner, 'auto_after_creation')
    expect(step1.action).toBe('awaiting_music_structure_review')
    expect(conceptsCreated).toBe(0)
    await expect(orchestrator.generateCreativeConcepts(rid, owner)).rejects.toThrow(/Confirme a estrutura da música/)
    const analyzed = orchestrator.getWorkspaceSnapshot(rid, owner)
    const firstCut = analyzed.track!.cuts[0]!
    const confirmed = await orchestrator.confirmMusicStructure({
      runId: rid,
      expectedRevision: analyzed.musicStructureReview!.revision,
      edits: [{ cutId: firstCut.id, choice: 'plateia' }],
    }, owner)
    expect(confirmed.musicStructureReview?.confirmed).toBe(true)
    expect(confirmed.track!.cuts[0]).toEqual(firstCut)
    await orchestrator.generateCreativeConcepts(rid, owner)
    expect(conceptsCreated).toBe(1)
    expect(reviewedChoices).toEqual(['plateia'])
    expect(notifications.some((n) => n.kind === 'concept_ready')).toBe(true)

    // Sem escolha do conceito, o pipeline autônomo permanece aguardando a decisão artística obrigatória
    const waitingConcept = await orchestrator.advanceAutonomousPipeline(rid, owner, 'autonomous_full')
    expect(waitingConcept.action).toBe('awaiting_concept_selection')

    // 3. O usuário escolhe o conceito criativo após a confirmação da estrutura.
    const concepts = aiStudioRepository.listConcepts(rid)
    expect(concepts).toHaveLength(3)
    await orchestrator.approveConcept(rid, owner, concepts[0]!.id, 'Conceito aprovado pelo diretor')
    expect(artDirectionRuns).toBe(1)

    // 4. Após Bíblia Visual, pipeline autônomo inicia automaticamente o lote de referências em modo autônomo
    const startRefSpy = vi.spyOn(orchestrator, 'startReferenceBatch').mockResolvedValue({} as never)
    const stepRefs = await orchestrator.advanceAutonomousPipeline(rid, owner, 'art_direction_ready')
    expect(stepRefs.action).toBe('references_started')
    expect(startRefSpy).toHaveBeenCalledWith(rid, owner, expect.objectContaining({ approvalMode: 'autonomous' }))
    startRefSpy.mockRestore()

    // Simula conclusão e aprovação das referências -> pipeline autônomo dispara automaticamente o Storyboard
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: pid,
      runId: rid,
      graph: buildPendingGraph(pid, rid, sheetPath, true),
      flowProjectId: `fp-${rid}`,
      flowProjectTitle: 'Clipe Autônomo Exportação Automática',
    })
    const stepSb = await orchestrator.advanceAutonomousPipeline(rid, owner, 'references_all_approved')
    expect(stepSb.action).toBe('storyboard_started')
    expect(storyboardRuns).toBe(1)
    expect(aiStudioRepository.listStoryboardScenes(rid, owner)).toHaveLength(2)

    // 5. Storyboard pronto -> pipeline autônomo dispara lote de frames + B-roll no Flow
    const startFramesSpy = vi.spyOn(orchestrator, 'startSceneFrameBatch').mockResolvedValue({} as never)
    const stepFrames = await orchestrator.advanceAutonomousPipeline(rid, owner, 'storyboard_planned')
    expect(stepFrames.action).toBe('frames_started')
    expect(startFramesSpy).toHaveBeenCalledWith(
      rid,
      owner,
      expect.objectContaining({ approvalMode: 'autonomous', autoChainBrollVideos: true }),
    )
    startFramesSpy.mockRestore()

    // Frames aprovados -> dispara performances automaticamente no RunPod/ComfyUI sem exigir autorização nem limite de orçamento USD
    saveCompletedFrameBatch(owner, pid, rid)
    const f1 = path.join(prodDir, '06_Imagens', 'V01.png')
    const f2 = path.join(prodDir, '06_Imagens', 'B02.png')
    makePng(f1)
    makePng(f2)
    saveAsset({ owner, projectId: pid, runId: rid, sceneNumber: 1, sceneId: 'V01', role: 'frame_image', filePath: f1 })
    saveAsset({ owner, projectId: pid, runId: rid, sceneNumber: 2, sceneId: 'B02', role: 'frame_image', filePath: f2 })

    const enqPerfSpy = vi.spyOn(orchestrator, 'enqueueAllPerformances').mockResolvedValue({} as never)
    const stepPerf = await orchestrator.advanceAutonomousPipeline(rid, owner, 'frame_batch_completed')
    expect(stepPerf.action).toBe('performances_started')
    expect(enqPerfSpy).toHaveBeenCalledWith(rid, owner, expect.objectContaining({ confirmPaidGpuCost: true }))
    enqPerfSpy.mockRestore()

    // 7. Todas as mídias prontas -> monta Editor editável + exporta MP4 final automaticamente + notifica usuário
    const v1 = path.join(prodDir, '07_Videos', 'V01_v1.mp4')
    const b2 = path.join(prodDir, '07_Videos', 'B02_v1.mp4')
    await Promise.all([makeMovingMp4(v1, 3.0, 'testsrc'), makeMovingMp4(b2, 3.0, 'testsrc2')])
    saveAsset({ owner, projectId: pid, runId: rid, sceneNumber: 1, sceneId: 'V01', role: 'lipsync_video', filePath: v1, durationSec: 3 })
    saveAsset({ owner, projectId: pid, runId: rid, sceneNumber: 2, sceneId: 'B02', role: 'broll_video', filePath: b2, durationSec: 3 })

    const done = await orchestrator.advanceAutonomousPipeline(rid, owner, 'performances_batch_finished')
    expect(done.action).toBe('exported')
    expect(aiStudioRepository.getRun(rid)?.productionState).toBe('exported')
    expect(fs.existsSync(path.join(prodDir, done.detail!))).toBe(true)
    expect(path.dirname(path.join(prodDir, done.detail!))).toBe(path.join(prodDir, 'Exportação'))
    expect(notifications.some((n) => n.kind === 'exported' && n.runId === rid)).toBe(true)

    // Projeto de edição completo + montagem original da IA preservados mesmo em auto_export
    const ws = orchestrator.getWorkspaceSnapshot(rid, owner)
    expect(ws.editorProject?.hasAiOriginalSnapshot).toBe(true)
    expect(ws.editorProject?.hasManualEdits).toBe(false)

    // Idempotente: nunca exporta nem gera de novo
    const repeat = await orchestrator.advanceAutonomousPipeline(rid, owner, 'boot_recovery')
    expect(repeat.action).toBe('already_exported')
  }, 120_000)

  it('Opção B (Revisar antes de exportar), edição manual protegida, troca cirúrgica de versão, restauração da montagem original da IA e nova exportação sem regenerar mídias', async () => {
    const owner = 'user-review-editor'
    const { channel } = seedArtistWithIdentity(owner, 'Artista Editor')
    const prodDir = path.join(tempRoot, 'prod-review-b')
    const wavPath = path.join(prodDir, '01_Audio', 'master.wav')
    await makeWav(wavPath, 6.0)

    const notifications: AiStudioProductionNotificationEvent[] = []
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      callbacks: {
        onProductionNotification: (ev) => notifications.push(ev),
      },
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Clipe Revisão Editor',
      channelId: channel.id,
      audioFilePath: wavPath,
      projectFolderPath: prodDir,
      autonomyLevel: 'autonomous_bounded',
      productionConfig: { finalizationMode: 'review_before_export' },
    })
    const rid = created.run.id
    const pid = created.project.id
    const track = musicRepository.list({ projectId: pid })[0]!
    musicRepository.update(track.id, { duration: 6.0 })
    activeDb!
      .prepare(`UPDATE music_tracks SET captions_json = ? WHERE id = ?`)
      .run(
        JSON.stringify([
          { start: 0.2, end: 2.8, text: 'Legenda original 1' },
          { start: 3.1, end: 5.6, text: 'Legenda original 2' },
        ]),
        track.id,
      )

    seedTwoScenes(owner, pid, rid)
    saveCompletedFrameBatch(owner, pid, rid)
    const v1 = path.join(prodDir, '07_Videos', 'V01_v1.mp4')
    const v1Alt = path.join(prodDir, '07_Videos', 'V01_v2.mp4')
    const b2 = path.join(prodDir, '07_Videos', 'B02_v1.mp4')
    await Promise.all([
      makeMovingMp4(v1, 3.0, 'testsrc'),
      makeMovingMp4(v1Alt, 3.0, 'rgbtestsrc'),
      makeMovingMp4(b2, 3.0, 'testsrc2'),
    ])
    saveAsset({ owner, projectId: pid, runId: rid, sceneNumber: 1, sceneId: 'V01', role: 'lipsync_video', version: 1, filePath: v1, durationSec: 3 })
    const altAsset = saveAsset({ owner, projectId: pid, runId: rid, sceneNumber: 1, sceneId: 'V01', role: 'lipsync_video', version: 2, filePath: v1Alt, durationSec: 3 })
    saveAsset({ owner, projectId: pid, runId: rid, sceneNumber: 2, sceneId: 'B02', role: 'broll_video', version: 1, filePath: b2, durationSec: 3 })

    // 1. Opção B: monta timeline editável, notifica revisão e NÃO exporta automaticamente
    const reviewStep = await orchestrator.advanceAutonomousPipeline(rid, owner, 'performances_batch_finished')
    expect(reviewStep.action).toBe('ready_for_review')
    expect(aiStudioRepository.getRun(rid)?.productionState).toBe('ready_for_review')
    expect(notifications.some((n) => n.kind === 'ready_for_review' && n.runId === rid)).toBe(true)

    // Chamada repetida continua idempotente em ready_for_review (não exporta sozinho)
    expect((await orchestrator.advanceAutonomousPipeline(rid, owner, 'boot_recovery')).action).toBe('ready_for_review')

    const editorId = aiStudioRepository.getRun(rid)!.editorProjectId!
    const aiOriginalProj = editorRepository.getProject(editorId)!
    expect(aiOriginalProj.hasAiOriginalSnapshot).toBe(true)
    expect(aiOriginalProj.hasManualEdits).toBe(false)
    const originalClipCount = aiOriginalProj.timeline.clips.length

    // 2. Usuário realiza alterações manuais reais no Editor (transição, efeito de cor, ajuste de legenda e duração)
    const editedTimeline = {
      ...aiOriginalProj.timeline,
      clips: aiOriginalProj.timeline.clips.map((clip) => {
        if (clip.role === 'text' && clip.text?.title === 'Legenda original 1') {
          return { ...clip, text: { ...clip.text, title: 'Legenda editada pelo diretor' } }
        }
        if (clip.role === 'media' && clip.start === 0 && !clip.locked) {
          return {
            ...clip,
            transitionOut: { id: 'dissolve', duration: 0.4 },
            effects: [{ id: 'warm_cinema', intensity: 0.8 }],
            scale: 1.05,
          }
        }
        return clip
      }),
    }
    const updatedProj = editorRepository.updateProject(editorId, { timeline: editedTimeline })!
    expect(updatedProj.hasManualEdits).toBe(true)
    expect(updatedProj.hasAiOriginalSnapshot).toBe(true)

    // 3. IA NUNCA sobrescreve automaticamente as edições manuais do usuário
    const autoReassemble = orchestrator.assembleNativeTimeline(rid, owner)
    expect(autoReassemble.preservedManualEdits).toBe(true)
    const stillEdited = editorRepository.getProject(editorId)!
    expect(stillEdited.timeline.clips.some((c) => c.text?.title === 'Legenda editada pelo diretor')).toBe(true)

    // 4. Trocar para outra versão da cena V01 aplica troca cirúrgica SEM apagar as demais edições manuais
    const swapped = orchestrator.selectSceneAssetVersion(rid, owner, altAsset.id, { syncTimeline: true })
    expect(swapped.timelineAutoUpdated).toBe(true)
    const afterSwap = editorRepository.getProject(editorId)!
    expect(afterSwap.hasManualEdits).toBe(true)
    expect(afterSwap.timeline.clips.some((c) => c.text?.title === 'Legenda editada pelo diretor')).toBe(true)

    // 5. Exportar após edições manuais usa a timeline do Editor SEM regenerar nenhuma mídia
    const enqueueGenSpy = vi.spyOn(orchestrator, 'enqueueGeneration')
    const exported = await orchestrator.exportLocalPreview(rid, owner, {
      exportKind: 'final_approved',
      outputFileName: 'clipe-editado-manual.mp4',
      width: 1280,
      height: 720,
    })
    expect(exported.usedEditorTimeline).toBe(true)
    expect(path.dirname(exported.outputPath)).toBe(path.join(prodDir, 'Exportação'))
    expect(fs.existsSync(exported.outputPath)).toBe(true)
    expect(editorRepository.getProject(editorId)?.lastExportPath).toBe(exported.outputPath)
    expect(enqueueGenSpy).not.toHaveBeenCalled()
    enqueueGenSpy.mockRestore()

    // 6. Restaurar montagem original realizada pela IA recupera exatamente a versão original preservada
    const restored = orchestrator.restoreAiOriginalTimeline(rid, owner)
    expect(restored.restored).toBe(true)
    const afterRestore = editorRepository.getProject(editorId)!
    expect(afterRestore.hasManualEdits).toBe(false)
    expect(afterRestore.hasAiOriginalSnapshot).toBe(true)
    expect(afterRestore.timeline.clips.length).toBe(originalClipCount)
    expect(afterRestore.timeline.clips.some((c) => c.text?.title === 'Legenda original 1')).toBe(true)
    expect(afterRestore.timeline.clips.some((c) => c.text?.title === 'Legenda editada pelo diretor')).toBe(false)

    // 7. Alterar preferência de finalização posteriormente persiste sem invalidar mídias existentes
    const assetsBeforeSettings = aiStudioRepository.listSceneAssetsByRun(rid, owner).length
    const updatedSnap = orchestrator.updateRunSettings(rid, owner, { finalizationMode: 'auto_export' })
    expect(updatedSnap.finalizationMode).toBe('auto_export')
    expect(aiStudioRepository.listSceneAssetsByRun(rid, owner).length).toBe(assetsBeforeSettings)
  }, 120_000)

  it('Execução multiprojeto simultânea (5 produções ativas), respeito ao orçamento autorizado, pausa/retomada, recuperação no boot e preservação dos modos Manual/Guiado', async () => {
    const owner = 'user-multi-5'
    const { channel, sheetPath } = seedArtistWithIdentity(owner, 'Artista 5 Clipes')
    const notifications: AiStudioProductionNotificationEvent[] = []

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      callbacks: { onProductionNotification: (ev) => notifications.push(ev) },
      artDirectionService: {
        generateVisualBibleAndDependencyGraph: async (ctx) => {
          const graph = buildPendingGraph(ctx.projectId, ctx.run.id, sheetPath, true)
          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId: ctx.ownerUserId,
            projectId: ctx.projectId,
            runId: ctx.run.id,
            graph,
          })
          const bible = aiStudioRepository.saveVisualBibleVersion({
            ownerUserId: ctx.ownerUserId,
            projectId: ctx.projectId,
            runId: ctx.run.id,
            visualConceptSummary: `Bíblia ${ctx.projectName}`,
            geographyAndFloorPlan: 'Palco isolado',
            materialsAndPalette: ['âmbar'],
            lightingDirection: '3200K',
            wardrobeByRole: { cantor: 'Jaqueta' },
            stagePositionsRule: 'Centro',
            cameraRules: ['Rosto visível'],
            continuityRules: ['Consistência'],
            plausibleOpticsAndFramings: ['50mm'],
            microphoneSpec: 'Vintage',
            lockedReferenceIds: ['ref-look-1'],
            approvedBy: 'user',
          })
          return {
            bibleVersion: bible.version,
            visualBible: bible,
            graph,
            artifactsWritten: [],
            totalGeneratableRefs: 1,
            estimatedTotalImageCredits: 0,
          }
        },
      },
      storyboardService: {
        generateCompleteStoryboard: async (ctx) => {
          seedTwoScenes(ctx.ownerUserId, ctx.projectId, ctx.run.id)
          return {
            scenes: aiStudioRepository.listStoryboardScenes(ctx.run.id, ctx.ownerUserId) as never,
            validation: { valid: true, issues: [], totalDurationSec: 6 } as never,
            estimates: {} as never,
            artifactsWritten: [],
          }
        },
      },
    })

    // 1. Cria 5 produções autônomas simultâneas, aprova os 5 conceitos e avança todas em paralelo sem tela aberta
    const runIds: string[] = []
    for (let i = 1; i <= 5; i += 1) {
      const dir = path.join(tempRoot, `multi-prod-${i}`)
      const wav = path.join(dir, '01_Audio', 'master.wav')
      await makeWav(wav, 6.0)
      const created = await orchestrator.createProductionRun({
        ownerUserId: owner,
        projectName: `Produção Simultânea ${i}`,
        channelId: channel.id,
        audioFilePath: wav,
        projectFolderPath: dir,
        autonomyLevel: 'autonomous_bounded',
        productionConfig: { finalizationMode: i % 2 === 0 ? 'auto_export' : 'review_before_export' },
      })
      const track = musicRepository.update(created.track!.id, {
        cuts: [{ id: 'trecho-1', start: 0, end: 6, label: 'Instrumental', source: 'auto', kind: 'banda' }],
      })!
      aiStudioRepository.updateRunStatus(created.run.id, {
        productionConfig: {
          ...created.run.productionConfig,
          musicStructureReview: { basis: musicStructureBasis(track), confirmedAt: new Date().toISOString(), edits: [] },
        },
      })
      const concept = aiStudioRepository.saveConceptProposal({
        ownerUserId: owner,
        projectId: created.project.id,
        runId: created.run.id,
        slotIndex: 0,
        title: `Conceito ${i}`,
        format: 'hybrid',
        musicalJustification: 'J',
        summaryScript: 'S',
        locations: ['Palco'],
        wardrobeLooks: ['Look'],
        bandAndMicSetup: 'Banda',
        cinematographyLanguage: '35mm',
        artistMovementDirection: 'Centro',
        editingStrategy: 'Rítmico',
        researchReferences: [],
        estimatedResources: { vocalScenes: 1, brollScenes: 1, credits: 0 },
      })
      await orchestrator.approveConcept(created.run.id, owner, concept.id, `Aprovação conceito ${i}`)
      runIds.push(created.run.id)
    }

    const sbResults = await Promise.all(
      runIds.map((id) => orchestrator.advanceAutonomousPipeline(id, owner, 'art_direction_ready')),
    )
    expect(sbResults.every((r) => r.action === 'storyboard_started')).toBe(true)

    // Central lista todas as 5 produções em ordem cronológica estável com progresso real, próxima etapa e finalização
    const hub = orchestrator.listHubData(owner)
    expect(hub.runs).toHaveLength(5)
    expect(hub.runs.map((r) => r.projectName)).toEqual([
      'Produção Simultânea 1',
      'Produção Simultânea 2',
      'Produção Simultânea 3',
      'Produção Simultânea 4',
      'Produção Simultânea 5',
    ])
    for (const card of hub.runs) {
      expect(card.progress?.nextStepLabel).toBeTruthy()
      expect(card.progress?.tasksCompletedCount).toBeGreaterThan(0)
      expect(card.finalizationMode).toBeTruthy()
    }

    // 2. Sem trava nem teto artificial de orçamento USD: mesmo com valor legado baixo, performances disparam sem pausar por orçamento
    const budgetRunId = runIds[0]!
    const budgetRun = aiStudioRepository.getRun(budgetRunId)!
    saveCompletedFrameBatch(owner, budgetRun.projectId, budgetRunId)
    const f1 = path.join(tempRoot, 'multi-prod-1', '06_Imagens', 'V01.png')
    const f2 = path.join(tempRoot, 'multi-prod-1', '06_Imagens', 'B02.png')
    makePng(f1)
    makePng(f2)
    saveAsset({
      owner,
      projectId: budgetRun.projectId,
      runId: budgetRunId,
      sceneNumber: 1,
      sceneId: 'V01',
      role: 'frame_image',
      filePath: f1,
    })
    saveAsset({
      owner,
      projectId: budgetRun.projectId,
      runId: budgetRunId,
      sceneNumber: 2,
      sceneId: 'B02',
      role: 'frame_image',
      filePath: f2,
    })

    await orchestrator.authorizeProductionBudget(budgetRunId, owner, { approvedMaxRunpodUsd: 0.01 })
    const costEst = await orchestrator.getProductionCostEstimate(budgetRunId, owner)
    expect(costEst.requiresBudgetAuthorization).toBe(false)
    expect(costEst.budgetLimitReached).toBe(false)
    const perfSpy = vi.spyOn(orchestrator, 'enqueueAllPerformances').mockResolvedValue({} as never)
    const perfStarted = await orchestrator.advanceAutonomousPipeline(budgetRunId, owner, 'frame_batch_completed')
    expect(perfStarted.action).toBe('performances_started')
    perfSpy.mockRestore()

    // Enfileirar via enqueueLipsyncBatch respeita o teto explícito RunPod autorizado (US$ 0.01 bloqueia custo US$ 0.50; após autorizar US$ 1.00 libera normalmente)
    await expect(
      orchestrator.enqueueLipsyncBatch(budgetRunId, owner, {
        sceneNumbers: [1],
        allowTemporaryPodCreation: true,
        estimatedCostUsd: 0.5,
      }),
    ).rejects.toThrow(/BUDGET_LIMIT_REACHED/)

    await orchestrator.authorizeProductionBudget(budgetRunId, owner, { approvedMaxRunpodUsd: 1.0 })
    const directBatch = await orchestrator.enqueueLipsyncBatch(budgetRunId, owner, {
      sceneNumbers: [1],
      allowTemporaryPodCreation: true,
      estimatedCostUsd: 0.5,
    })
    expect(directBatch.sceneCount).toBe(1)

    // 3. Pausa explícita pelo usuário é respeitada no pipeline e na recuperação após reinício (boot)
    const pausedRunId = runIds[1]!
    orchestrator.pauseRun(pausedRunId, owner)
    expect((await orchestrator.advanceAutonomousPipeline(pausedRunId, owner, 'boot_recovery')).action).toBe('paused')
    const bootRes = await orchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: true })
    expect(bootRes.skippedUserPausedRuns).toContain(pausedRunId)

    // Retomar remove pausa e libera continuidade
    orchestrator.resumeRun(pausedRunId, owner)
    const startFramesSpy = vi.spyOn(orchestrator, 'startSceneFrameBatch').mockResolvedValue({} as never)
    expect((await orchestrator.advanceAutonomousPipeline(pausedRunId, owner, 'resumed_by_user')).action).toBe('frames_started')
    startFramesSpy.mockRestore()

    // 4. Modos Manual (`step_by_step`) e Guiado (`concept_and_refs`) são preservados e independentes da finalização
    for (const mode of ['step_by_step', 'concept_and_refs'] as const) {
      const mDir = path.join(tempRoot, `mode-${mode}`)
      const mWav = path.join(mDir, '01_Audio', 'master.wav')
      await makeWav(mWav, 4.0)
      const createdMode = await orchestrator.createProductionRun({
        ownerUserId: owner,
        projectName: `Clipe ${mode}`,
        channelId: channel.id,
        audioFilePath: mWav,
        projectFolderPath: mDir,
        autonomyLevel: mode,
        productionConfig: { finalizationMode: 'auto_export' },
      })
      expect(createdMode.finalizationMode).toBe('auto_export')
      expect((await orchestrator.advanceAutonomousPipeline(createdMode.run.id, owner, 'auto_after_creation')).action).toBe(
        'not_autonomous',
      )
    }

    // 5. Referências positivas LTX-2.3 aprovadas pelo usuário e avaliador explicitamente não infalível
    expect(LIPSYNC_POSITIVE_HUMAN_REFERENCES.approvedPresets).toContain('ltx-2.3')
    expect(LIPSYNC_POSITIVE_HUMAN_REFERENCES.approvedPresets).toContain('ltx-2.3-hq-a')
    expect(isUserApprovedLtx23PositiveReference('ltx-2.3-hq-a')).toBe(true)
    expect(isUserApprovedLtx23PositiveReference('ltx-2.3')).toBe(true)
    expect(LIPSYNC_EVALUATOR_NON_INFALLIBLE_POLICY.advisoryOnly).toBe(true)
    expect(LIPSYNC_EVALUATOR_NON_INFALLIBLE_POLICY.neverTriggerPaidRegenerationFromEvaluatorAlone).toBe(true)
  }, 120_000)
})
