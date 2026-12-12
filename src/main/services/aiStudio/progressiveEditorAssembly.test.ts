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
import { runFfmpegResult } from '../audio/ffmpeg'
import {
  mergeProgressiveTimelineUpdate,
  summarizeProgressiveTimeline,
  isPlaceholderAssetId,
  resolveEffectiveClipSlotStatus,
} from '../../../shared/editor/progressiveEdit'
import {
  buildSongEditorialProfile,
  buildHyperFramesSlotContracts,
} from '../../../shared/editor/audiovisualEditingIntelligence'
import { splitClip } from '../../../shared/editor/timelineOps'
import type { EditorProjectChangedEvent } from '../../../shared/editor/types'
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

function makePng(destPath: string) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  fs.writeFileSync(destPath, Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]))
}

function seedArtist(owner: string, name = 'Artista Progressivo') {
  const ch = channelRepository.create({
    name,
    description: 'Artista de teste edição progressiva',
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

function buildApprovedGraph(projectId: string, runId: string, sheetPath: string): VisualDependencyGraphState {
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
        dependentSceneIds: ['V01', 'B02', 'I03', 'B04', 'V05'],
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
        dependentSceneIds: ['V01', 'B02', 'I03', 'B04', 'V05'],
        plannedPrompt: 'Cinematic 35mm portrait',
        requiredModel: 'Nano Banana Pro',
        status: 'approved',
        currentLocalPath: sheetPath,
        currentAssetId: null,
        currentVersion: 1,
        visuallyApprovedByHuman: true,
        lockedByHuman: true,
        lockedForProduction: true,
        qcScore: 98,
        qcIssues: [],
        updatedAt: now,
      },
    },
  }
}

function seedFiveMixedScenes(owner: string, projectId: string, runId: string) {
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
        editEndSec: 2,
        genStartSec: 0,
        genEndSec: 2.5,
        syncOffsetSec: 0,
        flowPrompt: 'Singer opening vocal verse',
        ltxPrompt: 'Singer performing lead vocal naturally',
        veoPrompt: '',
        attributes: {
          sceneId: 'V01',
          musicalSection: 'Verso 1',
          emotionalIntensity: 'moderate',
          cameraMotion: 'slow_dolly_in',
          framing: 'medium_closeup',
        },
      },
      {
        sceneId: 'B02',
        sceneNumber: 2,
        sceneKind: 'broll',
        intervalClass: 'instrumental',
        requiresLipSync: false,
        editStartSec: 2,
        editEndSec: 4,
        genStartSec: 2,
        genEndSec: 4,
        syncOffsetSec: 0,
        flowPrompt: 'Rain hitting warm window pane',
        ltxPrompt: '',
        veoPrompt: 'Slow cinematic dolly on raindrop glass reflections',
        attributes: {
          sceneId: 'B02',
          musicalSection: 'Ponte Instrumental',
          emotionalIntensity: 'intimate',
          cameraMotion: 'slow_pan',
          framing: 'detail_macro',
        },
      },
      {
        sceneId: 'I03',
        sceneNumber: 3,
        sceneKind: 'vocal_lipsync',
        intervalClass: 'instrumental',
        requiresLipSync: false,
        editStartSec: 4,
        editEndSec: 6,
        genStartSec: 3.5,
        genEndSec: 6.5,
        syncOffsetSec: 0.5,
        flowPrompt: 'Guitar solo performance on stage',
        ltxPrompt: 'Musician playing acoustic guitar solo',
        veoPrompt: '',
        attributes: {
          sceneId: 'I03',
          musicalSection: 'Solo Instrumental',
          emotionalIntensity: 'high',
          cameraMotion: 'orbit',
          framing: 'medium_shot',
        },
      },
      {
        sceneId: 'B04',
        sceneNumber: 4,
        sceneKind: 'broll',
        intervalClass: 'instrumental',
        requiresLipSync: false,
        editStartSec: 6,
        editEndSec: 8,
        genStartSec: 6,
        genEndSec: 8,
        syncOffsetSec: 0,
        flowPrompt: 'Warm stage lights silhouette',
        ltxPrompt: '',
        veoPrompt: 'Atmospheric haze through tungsten beams',
        attributes: {
          sceneId: 'B04',
          musicalSection: 'Pré-Refrão',
          emotionalIntensity: 'building',
          cameraMotion: 'tilt_up',
          framing: 'wide_shot',
        },
      },
      {
        sceneId: 'V05',
        sceneNumber: 5,
        sceneKind: 'vocal_lipsync',
        intervalClass: 'lead_vocal',
        requiresLipSync: true,
        editStartSec: 8,
        editEndSec: 10,
        genStartSec: 7.4,
        genEndSec: 10.4,
        syncOffsetSec: 0.6,
        flowPrompt: 'Chorus peak vocal performance',
        ltxPrompt: 'Passionate chorus vocal performance under warm lights',
        veoPrompt: '',
        attributes: {
          sceneId: 'V05',
          musicalSection: 'Refrão Final',
          emotionalIntensity: 'climax',
          cameraMotion: 'steady_closeup',
          framing: 'closeup',
        },
      },
    ],
  })
}

function saveVideoAsset(params: {
  owner: string
  projectId: string
  runId: string
  sceneNumber: number
  sceneId: string
  role: 'lipsync_video' | 'broll_video' | 'frame_image'
  filePath: string
  version?: number
  durationSec?: number
  approvalStatus?: 'pending' | 'approved' | 'rejected'
  lockedByHuman?: boolean
  provider?: string
  qcReport?: Record<string, unknown> | null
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
    durationSec: params.durationSec ?? (params.role === 'frame_image' ? null : 3.0),
    fps: params.role === 'frame_image' ? null : 24,
    provider:
      params.provider ??
      (params.role === 'lipsync_video' ? 'comfyui_runpod' : 'google_flow_flowpilot'),
    modelUsed: params.role === 'lipsync_video' ? 'ltx-2.3-hq-a' : 'Veo 3.1',
    promptUsed: 'progressive-edit-test',
    approvalStatus: params.approvalStatus ?? 'approved',
    pilotQcAccepted: (params.approvalStatus ?? 'approved') === 'approved',
    lockedByHuman: params.lockedByHuman ?? false,
    qcReport: params.qcReport ?? null,
  } as never)
}

function saveCompletedFrameBatch(owner: string, projectId: string, runId: string, sceneNumbers: number[]) {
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
    orderedSceneNumbers: sceneNumbers,
    items: {},
    totalTargets: sceneNumbers.length,
    completedCount: sceneNumbers.length,
    generatedCount: sceneNumbers.length,
    approvedCount: sceneNumbers.length,
    rejectedCount: 0,
    pendingCount: 0,
    creditsUsedInBatch: 0,
    imagesGeneratedInBatch: sceneNumbers.length,
    startedWithFreeModality: true,
    startedAt: now,
    elapsedMs: 50,
    lastResumedAt: null,
    pausedAt: null,
    finishedAt: now,
    errorMessage: null,
    recentActivity: [],
    updatedAt: now,
  } as never)
}

async function seedProductionBase(opts: {
  authorialEditing?: boolean
  owner: string
  projectName: string
  artistName?: string
  durationSec?: number
  sunoStyle?: string
  requestedFormat?: 'acoustic' | 'live_show' | 'hybrid' | 'narrative'
  finalizationMode?: 'review_before_export' | 'auto_export'
  captions?: Array<{ start: number; end: number; text: string }>
  cuts?: Array<{ start: number; end: number }>
  orchestratorOpts?: ConstructorParameters<typeof AiStudioProductionOrchestrator>[0]
}) {
  const { channel, sheetPath } = seedArtist(opts.owner, opts.artistName ?? 'Artista Progressivo')
  const prodDir = path.join(tempRoot, `prod-${crypto.randomUUID().slice(0, 8)}`)
  const wavPath = path.join(prodDir, '01_Audio', 'master.wav')
  const durationSec = opts.durationSec ?? 10.0
  await makeWav(wavPath, durationSec)

  const editorEvents: EditorProjectChangedEvent[] = []
  const orchestrator = new AiStudioProductionOrchestrator({
    executor: new AtlasToolsExecutor(),
    ...opts.orchestratorOpts,
    callbacks: {
      ...(opts.orchestratorOpts?.callbacks ?? {}),
      onEditorProjectChanged: (ev) => {
        editorEvents.push(ev)
        opts.orchestratorOpts?.callbacks?.onEditorProjectChanged?.(ev)
      },
    },
  })

  const created = await orchestrator.createProductionRun({
    ownerUserId: opts.owner,
    projectName: opts.projectName,
    channelId: channel.id,
    audioFilePath: wavPath,
    projectFolderPath: prodDir,
    sunoStyle: opts.sunoStyle ?? 'Acoustic folk ballad 80 BPM',
    requestedFormat: opts.requestedFormat ?? 'hybrid',
    autonomyLevel: 'autonomous_bounded',
    productionConfig: {
      finalizationMode: opts.finalizationMode ?? 'review_before_export',
      ...(opts.authorialEditing ? { editingDirectorProvider: 'codex', editingDirectorAutonomyMode: 'full_creative_director' } : {}),
    },
  })

  const rid = created.run.id
  const pid = created.project.id
  const track = musicRepository.list({ projectId: pid })[0]!
  musicRepository.update(track.id, { duration: durationSec })

  const captions = opts.captions ?? [
    { start: 0.2, end: 1.9, text: 'Primeira frase Whisper' },
    { start: 8.1, end: 9.8, text: 'Refrão final Whisper' },
  ]
  const cuts = opts.cuts ?? [
    { start: 0, end: 2 },
    { start: 2, end: 4 },
    { start: 4, end: 6 },
    { start: 6, end: 8 },
    { start: 8, end: durationSec },
  ]
  activeDb!
    .prepare(`UPDATE music_tracks SET captions_json = ?, cuts_json = ? WHERE id = ?`)
    .run(JSON.stringify(captions), JSON.stringify(cuts), track.id)

  const concept = aiStudioRepository.saveConceptProposal({
    ownerUserId: opts.owner,
    projectId: pid,
    runId: rid,
    slotIndex: 0,
    title: `Conceito ${opts.projectName}`,
    format: opts.requestedFormat ?? 'hybrid',
    musicalJustification: 'Ritmo orgânico e intensidade crescente',
    summaryScript: 'Narrativa intimista com clímax no refrão',
    locations: ['Estúdio de madeira'],
    wardrobeLooks: ['Jaqueta vintage'],
    bandAndMicSetup: 'Voz e violão',
    cinematographyLanguage: '35mm anamórfica com luz quente',
    artistMovementDirection: 'Natural e contido',
    editingStrategy: 'Cortes rítmicos naturais sem transições aleatórias',
    researchReferences: [],
    estimatedResources: { vocalScenes: 2, brollScenes: 2, credits: 0 },
  })
  aiStudioRepository.updateRunStatus(rid, { approvedConceptId: concept.id })
  activeDb!.prepare(`UPDATE ai_studio_concepts SET status = 'approved' WHERE id = ?`).run(concept.id)

  aiStudioRepository.saveVisualBibleVersion({
    ownerUserId: opts.owner,
    projectId: pid,
    runId: rid,
    visualConceptSummary: 'Paleta âmbar cinematográfica',
    geographyAndFloorPlan: 'Estúdio central',
    materialsAndPalette: ['âmbar', 'madeira'],
    lightingDirection: '3200K lateral',
    wardrobeByRole: { cantor: 'Jaqueta vintage' },
    stagePositionsRule: 'Centro do palco',
    cameraRules: ['Rosto visível'],
    continuityRules: ['Manter continuidade'],
    plausibleOpticsAndFramings: ['35mm', '50mm'],
    microphoneSpec: 'Condensador',
    lockedReferenceIds: ['ref-look-1'],
    approvedBy: 'user',
  })
  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: opts.owner,
    projectId: pid,
    runId: rid,
    graph: buildApprovedGraph(pid, rid, sheetPath),
  })

  return { orchestrator, rid, pid, prodDir, wavPath, track, channel, sheetPath, editorEvents }
}

describe('Atlas Studio — Edição Automática Progressiva (10 cenários obrigatórios)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-progressive-edit-'))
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

  it('prepara a direção autoral com áudio e legendas, sem reservar um modelo de abertura ou encerramento', async () => {
    const owner = 'user-prog-authorial'
    const { rid, orchestrator } = await seedProductionBase({
      owner, projectName: 'Montagem autoral', authorialEditing: true,
      orchestratorOpts: { storyboardService: {
        generateCompleteStoryboard: async (ctx) => {
          seedFiveMixedScenes(ctx.ownerUserId, ctx.projectId, ctx.run.id)
          return { scenes: aiStudioRepository.listStoryboardScenes(ctx.run.id, ctx.ownerUserId) as never,
            validation: { valid: true, issues: [], totalDurationSec: 10 } as never,
            estimates: {} as never, artifactsWritten: [] }
        },
      } },
    })
    const snapshot = await orchestrator.planStoryboardAutomatically(rid, owner, { trigger: 'manual_ui' })
    const timeline = editorRepository.getProject(snapshot.editorProject!.id)!.timeline
    expect(timeline.hyperFramesSlots?.map((slot) => slot.kind)).toEqual(['animated_captions'])
    expect(timeline.clips.some((clip) => clip.text?.templateId === 'title-cinematic')).toBe(false)
    expect(timeline.tracks.some((track) => track.kind === 'audio' && track.locked)).toBe(true)
  })

  it('1. Criação automática de UM único projeto ao concluir storyboard: áudio master travado, cortes musicais, legendas Whisper sem retranscrição, placeholders e contratos HyperFrames', async () => {
    const owner = 'user-prog-1'
    const transcribeSpy = vi.fn()
    const { orchestrator, rid, pid, prodDir, editorEvents } = await seedProductionBase({
      owner,
      projectName: 'Canção da Manhã',
      orchestratorOpts: {
        transcribeAudio: transcribeSpy as never,
        storyboardService: {
          generateCompleteStoryboard: async (ctx) => {
            seedFiveMixedScenes(ctx.ownerUserId, ctx.projectId, ctx.run.id)
            return {
              scenes: aiStudioRepository.listStoryboardScenes(ctx.run.id, ctx.ownerUserId) as never,
              validation: { valid: true, issues: [], totalDurationSec: 10 } as never,
              estimates: {} as never,
              artifactsWritten: [],
            }
          },
        },
      },
    })

    // Conclui o storyboard automaticamente -> deve criar imediatamente o projeto no Editor
    const snap = await orchestrator.planStoryboardAutomatically(rid, owner, { trigger: 'manual_ui' })
    expect(transcribeSpy).not.toHaveBeenCalled()
    expect(snap.editorProject).toBeTruthy()
    expect(snap.editorProject!.id).toBeTruthy()
    expect(snap.editorProject!.progressiveSummary?.totalPlannedScenes).toBe(5)
    expect(snap.editorProject!.progressiveSummary?.awaitingGenerationCount).toBe(5)
    expect(snap.editorProject!.progressiveSummary?.realVideoClipsCount).toBe(0)
    expect(snap.editorProject!.progressiveSummary?.readyForFinalExport).toBe(false)

    const edProj = editorRepository.getProject(snap.editorProject!.id)!
    expect(edProj.hasAiOriginalSnapshot).toBe(true)
    expect(edProj.hasManualEdits).toBe(false)

    // Áudio master intacto, travado e sem alteração de duração
    const masterAudioTrack = edProj.timeline.tracks.find((t) => t.kind === 'audio')!
    expect(masterAudioTrack.locked).toBe(true)
    const masterClip = edProj.timeline.clips.find((c) => c.trackId === masterAudioTrack.id)!
    expect(masterClip.locked).toBe(true)
    expect(masterClip.muted).toBe(false)
    expect(masterClip.start).toBe(0)
    expect(masterClip.outPoint - masterClip.inPoint).toBeCloseTo(10.0, 2)

    // Cortes musicais, legendas Whisper reutilizadas e contratos HyperFrames preparados
    expect((edProj.timeline.musicalCuts ?? []).length).toBeGreaterThanOrEqual(5)
    const captionClips = edProj.timeline.clips.filter((c) => c.role === 'text' && c.text?.title?.includes('Whisper'))
    expect(captionClips).toHaveLength(2)
    expect((edProj.timeline.hyperFramesSlots ?? []).length).toBeGreaterThanOrEqual(3)
    expect(edProj.timeline.hyperFramesSlots!.some((s) => s.kind === 'cinematic_title')).toBe(true)
    expect(edProj.timeline.hyperFramesSlots!.some((s) => s.kind === 'artist_identification')).toBe(true)
    expect(edProj.timeline.hyperFramesSlots!.some((s) => s.kind === 'animated_captions')).toBe(true)

    // Artefato de estado progressivo salvo em disco
    expect(fs.existsSync(path.join(prodDir, '08_Editor', 'PROGRESSIVE_ASSEMBLY_STATE.json'))).toBe(true)
    expect(editorEvents.some((e) => e.projectId === edProj.id && e.reason === 'storyboard-init')).toBe(true)

    // Garante UM ÚNICO projeto no Editor por produção mesmo chamando novamente
    const repeat = await orchestrator.ensureProgressiveEditorProject(rid, owner)
    expect(repeat!.editorProjectId).toBe(edProj.id)
    expect(repeat!.createdProject).toBe(false)
    expect(editorRepository.listProjects().filter((p) => p.musicProjectId === pid)).toHaveLength(1)

    orchestrator.dispose()
  })

  it('2. B-roll concluído antes do LipSync entra imediatamente na faixa B-roll mutada sem esperar LipSync', async () => {
    const owner = 'user-prog-2'
    const { orchestrator, rid, pid, prodDir } = await seedProductionBase({
      owner,
      projectName: 'Broll Primeiro',
    })
    seedFiveMixedScenes(owner, pid, rid)
    const init = await orchestrator.ensureProgressiveEditorProject(rid, owner)
    const editorId = init!.editorProjectId

    const b2Path = path.join(prodDir, '07_Videos', 'B02_v1.mp4')
    await makeMovingMp4(b2Path, 2.4, 'testsrc2')
    saveVideoAsset({
      owner,
      projectId: pid,
      runId: rid,
      sceneNumber: 2,
      sceneId: 'B02',
      role: 'broll_video',
      filePath: b2Path,
      durationSec: 2.4,
      approvalStatus: 'approved',
    })

    const synced = await orchestrator.syncSceneMediaToEditor(rid, owner, 2)
    expect(synced!.summary.realVideoClipsCount).toBe(1)
    expect(synced!.summary.placeholderClipsCount).toBe(4)

    const proj = editorRepository.getProject(editorId)!
    const brollTrack = proj.timeline.tracks.find((t) => /b-?roll/i.test(t.name))!
    const b2Clip = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 2)!
    const v1Clip = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!

    expect(isPlaceholderAssetId(b2Clip.assetId)).toBe(false)
    expect(b2Clip.trackId).toBe(brollTrack.id)
    expect(b2Clip.start).toBeCloseTo(2.0, 2)
    expect(b2Clip.outPoint - b2Clip.inPoint).toBeCloseTo(2.0, 2)
    expect(b2Clip.muted).toBe(true)
    expect(b2Clip.volume).toBe(0)
    expect(b2Clip.aiSlot?.slotStatus).toBe('qc_approved')
    expect(b2Clip.aiSlot?.mediaOrigin).toBe('broll_narrative')

    // V01 continua reservado aguardando geração sem travar B02
    expect(isPlaceholderAssetId(v1Clip.assetId)).toBe(true)
    expect(v1Clip.aiSlot?.slotStatus).toBe('awaiting_generation')

    orchestrator.dispose()
  })

  it('3. Cenas concluídas fora de ordem cronológica (V05 antes de V01) entram exatamente na posição temporal correta com syncOffsetSec', async () => {
    const owner = 'user-prog-3'
    const { orchestrator, rid, pid, prodDir } = await seedProductionBase({
      owner,
      projectName: 'Fora de Ordem',
    })
    seedFiveMixedScenes(owner, pid, rid)
    const init = await orchestrator.ensureProgressiveEditorProject(rid, owner)
    const editorId = init!.editorProjectId

    // V05 termina primeiro (editStart=8, editEnd=10, syncOffsetSec=0.6)
    const v5Path = path.join(prodDir, '07_Videos', 'V05_v1.mp4')
    await makeMovingMp4(v5Path, 3.0, 'testsrc')
    saveVideoAsset({
      owner,
      projectId: pid,
      runId: rid,
      sceneNumber: 5,
      sceneId: 'V05',
      role: 'lipsync_video',
      filePath: v5Path,
      durationSec: 3.0,
      approvalStatus: 'approved',
    })
    await orchestrator.syncSceneMediaToEditor(rid, owner, 5)

    let proj = editorRepository.getProject(editorId)!
    const v5Clip = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 5)!
    const v1Before = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!

    expect(isPlaceholderAssetId(v5Clip.assetId)).toBe(false)
    expect(v5Clip.start).toBeCloseTo(8.0, 2)
    expect(v5Clip.inPoint).toBeCloseTo(0.6, 2)
    expect(v5Clip.outPoint).toBeCloseTo(2.6, 2)
    expect(v5Clip.muted).toBe(true)
    // Corte seco garantido em LipSync (não compromete sincronia labial)
    expect(v5Clip.fadeIn).toBe(0)
    expect(v5Clip.fadeOut).toBe(0)
    expect(v5Clip.transitionIn).toBeUndefined()
    expect(v5Clip.transitionOut).toBeUndefined()
    expect(isPlaceholderAssetId(v1Before.assetId)).toBe(true)

    // Agora V01 termina depois -> entra em 0..2s sem mover V05 e sem duplicar
    const v1Path = path.join(prodDir, '07_Videos', 'V01_v1.mp4')
    await makeMovingMp4(v1Path, 2.5, 'rgbtestsrc')
    saveVideoAsset({
      owner,
      projectId: pid,
      runId: rid,
      sceneNumber: 1,
      sceneId: 'V01',
      role: 'lipsync_video',
      filePath: v1Path,
      durationSec: 2.5,
      approvalStatus: 'approved',
    })
    await orchestrator.syncSceneMediaToEditor(rid, owner, 1)

    proj = editorRepository.getProject(editorId)!
    const v1After = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!
    const v5After = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 5)!
    expect(isPlaceholderAssetId(v1After.assetId)).toBe(false)
    expect(v1After.start).toBeCloseTo(0.0, 2)
    expect(v5After.id).toBe(v5Clip.id)
    expect(v5After.start).toBeCloseTo(8.0, 2)
    expect(v5After.inPoint).toBeCloseTo(0.6, 2)
    expect(proj.timeline.clips.filter((c) => c.aiSlot?.sceneNumber === 5)).toHaveLength(1)

    orchestrator.dispose()
  })

  it('4. Importação simultânea concorrente de 5 vídeos (LipSync, instrumental, B-roll e manual) serializa sem corrida nem duplicatas', async () => {
    const owner = 'user-prog-4'
    const { orchestrator, rid, pid, prodDir } = await seedProductionBase({
      owner,
      projectName: 'Importacao Simultanea',
    })
    seedFiveMixedScenes(owner, pid, rid)
    const init = await orchestrator.ensureProgressiveEditorProject(rid, owner)
    const editorId = init!.editorProjectId

    const files = [
      { n: 1, id: 'V01', role: 'lipsync_video' as const, provider: 'comfyui_runpod', dur: 2.5 },
      { n: 2, id: 'B02', role: 'broll_video' as const, provider: 'google_flow_flowpilot', dur: 2.2 },
      { n: 3, id: 'I03', role: 'lipsync_video' as const, provider: 'comfyui_runpod', dur: 3.0 },
      { n: 4, id: 'B04', role: 'broll_video' as const, provider: 'manual_import', dur: 2.2 },
      { n: 5, id: 'V05', role: 'lipsync_video' as const, provider: 'comfyui_runpod', dur: 3.0 },
    ]
    await Promise.all(
      files.map((f, idx) =>
        makeMovingMp4(path.join(prodDir, '07_Videos', `${f.id}_v1.mp4`), f.dur, idx % 2 === 0 ? 'testsrc' : 'testsrc2'),
      ),
    )

    // Salva todas as 5 mídias e dispara sync simultâneo em paralelo
    const syncPromises = files.map((f) => {
      saveVideoAsset({
        owner,
        projectId: pid,
        runId: rid,
        sceneNumber: f.n,
        sceneId: f.id,
        role: f.role,
        provider: f.provider,
        filePath: path.join(prodDir, '07_Videos', `${f.id}_v1.mp4`),
        durationSec: f.dur,
        approvalStatus: 'approved',
      })
      return orchestrator.syncSceneMediaToEditor(rid, owner, f.n)
    })
    await Promise.all(syncPromises)

    const proj = editorRepository.getProject(editorId)!
    const summary = summarizeProgressiveTimeline(proj.timeline)
    expect(summary.totalPlannedScenes).toBe(5)
    expect(summary.realVideoClipsCount).toBe(5)
    expect(summary.placeholderClipsCount).toBe(0)
    expect(summary.qcApprovedCount).toBe(5)
    expect(summary.readyForFinalExport).toBe(true)

    // Exatamente 1 clipe por cena e zero assets duplicados
    for (let n = 1; n <= 5; n += 1) {
      expect(proj.timeline.clips.filter((c) => c.aiSlot?.sceneNumber === n)).toHaveLength(1)
    }
    const edAssets = editorRepository.listAssets(editorId)
    const videoPaths = edAssets.filter((a) => a.kind === 'video').map((a) => path.resolve(a.sourcePath).toLowerCase())
    expect(new Set(videoPaths).size).toBe(5)
    expect(videoPaths).toHaveLength(5)

    // Origens corretamente identificadas (instrumental e manual)
    const i3Clip = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 3)!
    const b4Clip = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 4)!
    expect(i3Clip.aiSlot?.mediaOrigin).toBe('instrumental_performance')
    expect(i3Clip.inPoint).toBeCloseTo(0.5, 2)
    expect(b4Clip.aiSlot?.mediaOrigin).toBe('manual_import')

    orchestrator.dispose()
  })

  it('5. Regeneração individual preserva versão anterior na biblioteca, atualiza apenas o trecho alvo e respeita versão travada pelo usuário', async () => {
    const owner = 'user-prog-5'
    const { orchestrator, rid, pid, prodDir } = await seedProductionBase({
      owner,
      projectName: 'Regeneracao Individual',
    })
    seedFiveMixedScenes(owner, pid, rid)
    const init = await orchestrator.ensureProgressiveEditorProject(rid, owner)
    const editorId = init!.editorProjectId

    const v5v1 = path.join(prodDir, '07_Videos', 'V05_v1.mp4')
    const v5v2 = path.join(prodDir, '07_Videos', 'V05_v2.mp4')
    const v5v3 = path.join(prodDir, '07_Videos', 'V05_v3.mp4')
    await Promise.all([
      makeMovingMp4(v5v1, 3.0, 'testsrc'),
      makeMovingMp4(v5v2, 3.0, 'rgbtestsrc'),
      makeMovingMp4(v5v3, 3.0, 'testsrc2'),
    ])

    const a1 = saveVideoAsset({
      owner,
      projectId: pid,
      runId: rid,
      sceneNumber: 5,
      sceneId: 'V05',
      role: 'lipsync_video',
      version: 1,
      filePath: v5v1,
      durationSec: 3.0,
      approvalStatus: 'approved',
    })
    await orchestrator.syncSceneMediaToEditor(rid, owner, 5)
    let proj = editorRepository.getProject(editorId)!
    const clipV1 = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 5)!
    expect(clipV1.aiSlot?.sceneAssetVersion).toBe(1)

    // Regeneração individual v2 aprovada -> atualiza o trecho mantendo id e syncOffsetSec, preservando v1 em editor_assets
    const a2 = saveVideoAsset({
      owner,
      projectId: pid,
      runId: rid,
      sceneNumber: 5,
      sceneId: 'V05',
      role: 'lipsync_video',
      version: 2,
      filePath: v5v2,
      durationSec: 3.0,
      approvalStatus: 'approved',
    })
    await orchestrator.syncSceneMediaToEditor(rid, owner, 5)
    proj = editorRepository.getProject(editorId)!
    const clipV2 = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 5)!
    expect(clipV2.id).toBe(clipV1.id)
    expect(clipV2.aiSlot?.sceneAssetId).toBe(a2.id)
    expect(clipV2.aiSlot?.sceneAssetVersion).toBe(2)
    expect(clipV2.aiSlot?.mediaOrigin).toBe('individual_regeneration')
    expect(clipV2.inPoint).toBeCloseTo(0.6, 2)
    // Ambas as versões v1 e v2 preservadas na biblioteca do Editor
    const edAssets = editorRepository.listAssets(editorId)
    expect(edAssets.some((a) => path.resolve(a.sourcePath) === path.resolve(v5v1))).toBe(true)
    expect(edAssets.some((a) => path.resolve(a.sourcePath) === path.resolve(v5v2))).toBe(true)

    // Usuário seleciona e trava v1 manualmente -> nova regeneração v3 NÃO sobrescreve a versão travada!
    orchestrator.selectSceneAssetVersion(rid, owner, a1.id, { syncTimeline: true })
    await orchestrator.reconcileProgressiveEditor(rid, owner)

    saveVideoAsset({
      owner,
      projectId: pid,
      runId: rid,
      sceneNumber: 5,
      sceneId: 'V05',
      role: 'lipsync_video',
      version: 3,
      filePath: v5v3,
      durationSec: 3.0,
      approvalStatus: 'approved',
    })
    await orchestrator.syncSceneMediaToEditor(rid, owner, 5)

    proj = editorRepository.getProject(editorId)!
    const clipAfterV3 = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 5)!
    expect(clipAfterV3.aiSlot?.sceneAssetId).toBe(a1.id)
    expect(clipAfterV3.aiSlot?.sceneAssetVersion).toBe(1)
    expect(clipAfterV3.locked).toBe(true)
    // v3 ainda é importada na biblioteca para escolha opcional futura
    expect(editorRepository.listAssets(editorId).some((a) => path.resolve(a.sourcePath) === path.resolve(v5v3))).toBe(true)

    orchestrator.dispose()
  })

  it('6. Preservação integral de edições manuais (cortes/split, posição, duração, efeitos, transições, legendas, buffer local) e restauração fiel da montagem da IA', async () => {
    const owner = 'user-prog-6'
    const { orchestrator, rid, pid, prodDir } = await seedProductionBase({
      owner,
      projectName: 'Edicao Manual Preservada',
    })
    seedFiveMixedScenes(owner, pid, rid)
    const init = await orchestrator.ensureProgressiveEditorProject(rid, owner)
    const editorId = init!.editorProjectId

    const v1Path = path.join(prodDir, '07_Videos', 'V01_v1.mp4')
    const b2Path = path.join(prodDir, '07_Videos', 'B02_v1.mp4')
    const i3Path = path.join(prodDir, '07_Videos', 'I03_v1.mp4')
    const v1v2Path = path.join(prodDir, '07_Videos', 'V01_v2.mp4')
    await Promise.all([
      makeMovingMp4(v1Path, 2.5, 'testsrc'),
      makeMovingMp4(b2Path, 2.5, 'testsrc2'),
      makeMovingMp4(i3Path, 3.0, 'rgbtestsrc'),
      makeMovingMp4(v1v2Path, 2.5, 'testsrc'),
    ])

    saveVideoAsset({ owner, projectId: pid, runId: rid, sceneNumber: 1, sceneId: 'V01', role: 'lipsync_video', filePath: v1Path, durationSec: 2.5 })
    saveVideoAsset({ owner, projectId: pid, runId: rid, sceneNumber: 2, sceneId: 'B02', role: 'broll_video', filePath: b2Path, durationSec: 2.5 })
    await orchestrator.reconcileProgressiveEditor(rid, owner)

    let proj = editorRepository.getProject(editorId)!
    const v1Clip = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!
    const b2Clip = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 2)!

    // Usuário edita manualmente:
    // - Divide V01 em dois clipes no segundo 1.0 (corte manual)
    // - Move/ajusta duração, efeito e transição em B02
    // - Altera texto de legenda Whisper
    let manualTimeline = splitClip(proj.timeline, v1Clip.id, 1.0).timeline
    manualTimeline = {
      ...manualTimeline,
      clips: manualTimeline.clips.map((c) => {
        if (c.id === b2Clip.id) {
          return {
            ...c,
            start: 2.15,
            outPoint: 1.75,
            transitionOut: { id: 'dissolve', duration: 0.35 },
            effects: [{ id: 'cinematic', intensity: 0.75 }],
            scale: 1.08,
          }
        }
        if (c.role === 'text' && c.text?.title === 'Primeira frase Whisper') {
          return { ...c, text: { ...c.text, title: 'Legenda personalizada pelo editor' } }
        }
        return c
      }),
    }
    const savedManual = editorRepository.updateProject(editorId, { timeline: manualTimeline })!
    expect(savedManual.hasManualEdits).toBe(true)

    // Agora chega I03 (nova cena) + V01 v2 (regeneração da cena cortada manualmente)
    saveVideoAsset({ owner, projectId: pid, runId: rid, sceneNumber: 3, sceneId: 'I03', role: 'lipsync_video', filePath: i3Path, durationSec: 3.0 })
    saveVideoAsset({ owner, projectId: pid, runId: rid, sceneNumber: 1, sceneId: 'V01', role: 'lipsync_video', version: 2, filePath: v1v2Path, durationSec: 2.5 })

    const resI3 = await orchestrator.syncSceneMediaToEditor(rid, owner, 3)
    const resV1 = await orchestrator.syncSceneMediaToEditor(rid, owner, 1)
    expect(resI3!.updatedSceneNumbers).toContain(3)
    expect(resV1!.preservedManualScenes).toContain(1)

    proj = editorRepository.getProject(editorId)!
    expect(proj.hasManualEdits).toBe(true)
    // I03 foi inserida automaticamente no seu trecho sem afetar as edições manuais
    const i3Clip = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 3)!
    expect(isPlaceholderAssetId(i3Clip.assetId)).toBe(false)
    expect(i3Clip.start).toBeCloseTo(4.0, 2)

    // Cortes manuais em V01 (2 partes) foram 100% preservados
    const v1Parts = proj.timeline.clips.filter((c) => c.aiSlot?.sceneNumber === 1)
    expect(v1Parts).toHaveLength(2)
    expect(v1Parts.every((c) => resolveEffectiveClipSlotStatus(c) === 'manually_edited')).toBe(true)

    // Posição, duração, transição, efeito e escala em B02 foram 100% preservados
    const b2After = proj.timeline.clips.find((c) => c.id === b2Clip.id)!
    expect(b2After.start).toBeCloseTo(2.15, 2)
    expect(b2After.outPoint).toBeCloseTo(1.75, 2)
    expect(b2After.transitionOut?.id).toBe('dissolve')
    expect(b2After.effects[0]?.id).toBe('cinematic')
    expect(b2After.scale).toBeCloseTo(1.08, 2)
    expect(resolveEffectiveClipSlotStatus(b2After)).toBe('manually_edited')

    // Legenda editada manualmente foi preservada
    expect(proj.timeline.clips.some((c) => c.text?.title === 'Legenda personalizada pelo editor')).toBe(true)

    // Testa também mergeProgressiveTimelineUpdate (proteção de buffer local não salvo do EditorPage)
    const unsavedLocal = {
      ...proj.timeline,
      clips: proj.timeline.clips.map((c) =>
        c.role === 'text' && c.text?.title === 'Legenda personalizada pelo editor'
          ? { ...c, text: { ...c.text, title: 'Rascunho ainda no buffer local 800ms' } }
          : c,
      ),
    }
    const b4Path = path.join(prodDir, '07_Videos', 'B04_v1.mp4')
    await makeMovingMp4(b4Path, 2.5, 'testsrc2')
    saveVideoAsset({ owner, projectId: pid, runId: rid, sceneNumber: 4, sceneId: 'B04', role: 'broll_video', filePath: b4Path, durationSec: 2.5 })
    await orchestrator.syncSceneMediaToEditor(rid, owner, 4)
    const incomingFromServer = editorRepository.getProject(editorId)!.timeline
    const mergedInUi = mergeProgressiveTimelineUpdate(unsavedLocal, incomingFromServer)
    // Recebe B04 real do servidor E mantém o rascunho não salvo da legenda local!
    expect(mergedInUi.clips.some((c) => c.text?.title === 'Rascunho ainda no buffer local 800ms')).toBe(true)
    const b4Merged = mergedInUi.clips.find((c) => c.aiSlot?.sceneNumber === 4)!
    expect(isPlaceholderAssetId(b4Merged.assetId)).toBe(false)

    // Restauração da montagem original da IA recupera o layout limpo COM todas as mídias já concluídas (incluindo V01 v2, B02, I03, B04)
    const restored = orchestrator.restoreAiOriginalTimeline(rid, owner)
    expect(restored.restored).toBe(true)
    const afterRestore = editorRepository.getProject(editorId)!
    expect(afterRestore.hasManualEdits).toBe(false)
    expect(afterRestore.timeline.clips.filter((c) => c.aiSlot?.sceneNumber === 1)).toHaveLength(1)
    expect(afterRestore.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!.aiSlot?.sceneAssetVersion).toBe(2)
    expect(afterRestore.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 3)!.aiSlot?.sceneAssetVersion).toBe(1)
    expect(afterRestore.timeline.clips.some((c) => c.text?.title === 'Primeira frase Whisper')).toBe(true)

    orchestrator.dispose()
  })

  it('7. Todos os 6 estados visuais (aguardando, processamento, provisório, QC aprovado, reprovado/correção, manual) + bloqueio de exportação final com provisório ou reprovado', async () => {
    const owner = 'user-prog-7'
    const { orchestrator, rid, pid, prodDir } = await seedProductionBase({
      owner,
      projectName: 'Estados QC e Provisorio',
      durationSec: 4.0,
      finalizationMode: 'auto_export',
    })
    // 2 cenas para testar rapidamente exportação final após aprovação
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: pid,
      runId: rid,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 2,
          genStartSec: 0,
          genEndSec: 2,
          syncOffsetSec: 0,
          flowPrompt: 'V01',
          ltxPrompt: 'V01',
          veoPrompt: '',
          attributes: { sceneId: 'V01' },
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 2,
          editEndSec: 4,
          genStartSec: 2,
          genEndSec: 4,
          syncOffsetSec: 0,
          flowPrompt: 'B02',
          ltxPrompt: '',
          veoPrompt: 'B02',
          attributes: { sceneId: 'B02' },
        },
      ],
    })
    saveCompletedFrameBatch(owner, pid, rid, [1, 2])

    const init = await orchestrator.ensureProgressiveEditorProject(rid, owner)
    const editorId = init!.editorProjectId
    expect(init!.summary.awaitingGenerationCount).toBe(2)

    // Estado 2: `processing` quando cena entra em geração
    await orchestrator.syncProcessingStateToEditor(rid, owner, [1])
    let proj = editorRepository.getProject(editorId)!
    expect(proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!.aiSlot?.slotStatus).toBe('processing')
    expect(proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 2)!.aiSlot?.slotStatus).toBe('awaiting_generation')

    const v1Path = path.join(prodDir, '07_Videos', 'V01_v1.mp4')
    const b2Path = path.join(prodDir, '07_Videos', 'B02_v1.mp4')
    await Promise.all([makeMovingMp4(v1Path, 2.2, 'testsrc'), makeMovingMp4(b2Path, 2.2, 'testsrc2')])

    // Estado 3: `provisional` — vídeo disponível imediatamente no Editor com QC pendente, MAS bloqueado para exportação final
    const v1Asset = saveVideoAsset({
      owner,
      projectId: pid,
      runId: rid,
      sceneNumber: 1,
      sceneId: 'V01',
      role: 'lipsync_video',
      filePath: v1Path,
      durationSec: 2.2,
      approvalStatus: 'pending',
    })
    const b2Asset = saveVideoAsset({
      owner,
      projectId: pid,
      runId: rid,
      sceneNumber: 2,
      sceneId: 'B02',
      role: 'broll_video',
      filePath: b2Path,
      durationSec: 2.2,
      approvalStatus: 'rejected',
      qcReport: { failingCodes: ['MOTION_BLUR_EXCESSIVE'] },
    })
    await orchestrator.reconcileProgressiveEditor(rid, owner)

    proj = editorRepository.getProject(editorId)!
    const c1 = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!
    const c2 = proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 2)!
    expect(isPlaceholderAssetId(c1.assetId)).toBe(false)
    expect(c1.aiSlot?.slotStatus).toBe('provisional')
    // Estado 5: `needs_correction` — cena reprovada sinalizada sem impedir V01 de entrar na timeline!
    expect(c2.aiSlot?.slotStatus).toBe('needs_correction')
    expect(c2.aiSlot?.qcNote).toContain('MOTION_BLUR_EXCESSIVE')

    const sumPending = summarizeProgressiveTimeline(proj.timeline)
    expect(sumPending.provisionalCount).toBe(1)
    expect(sumPending.needsCorrectionCount).toBe(1)
    expect(sumPending.readyForFinalExport).toBe(false)

    // Exportação final bloqueada enquanto existir cena provisória ou reprovada
    await expect(
      orchestrator.exportLocalPreview(rid, owner, { exportKind: 'final_approved' }),
    ).rejects.toThrow(/provisóri|correção|pendente|finalização/i)

    // Pipeline autônomo também NÃO auto-exporta com cena provisória/reprovada
    const autoCheck = await orchestrator.advanceAutonomousPipeline(rid, owner, 'performances_batch_finished')
    expect(autoCheck.action).not.toBe('exported')

    // Aprovar ambas no QC promove automaticamente para `qc_approved` e libera exportação final!
    orchestrator.reviewSceneAsset(rid, owner, v1Asset.id, 'approved')
    orchestrator.reviewSceneAsset(rid, owner, b2Asset.id, 'approved')
    const afterReview = await orchestrator.reconcileProgressiveEditor(rid, owner)
    expect(afterReview!.summary.qcApprovedCount).toBe(2)
    expect(afterReview!.summary.readyForFinalExport).toBe(true)

    orchestrator.dispose()
  })

  it('8. Pausa explícita respeitada e recuperação após reinício (boot) preserva projeto, edições e reconcilia sem duplicar', async () => {
    const owner = 'user-prog-8'
    const { orchestrator: orch1, rid, pid, prodDir } = await seedProductionBase({
      owner,
      projectName: 'Pausa e Reinicio',
    })
    seedFiveMixedScenes(owner, pid, rid)
    const init = await orch1.ensureProgressiveEditorProject(rid, owner)
    const editorId = init!.editorProjectId

    const v1Path = path.join(prodDir, '07_Videos', 'V01_v1.mp4')
    const b2Path = path.join(prodDir, '07_Videos', 'B02_v1.mp4')
    const i3Path = path.join(prodDir, '07_Videos', 'I03_v1.mp4')
    await Promise.all([
      makeMovingMp4(v1Path, 2.5, 'testsrc'),
      makeMovingMp4(b2Path, 2.5, 'testsrc2'),
      makeMovingMp4(i3Path, 3.0, 'rgbtestsrc'),
    ])

    saveVideoAsset({ owner, projectId: pid, runId: rid, sceneNumber: 1, sceneId: 'V01', role: 'lipsync_video', filePath: v1Path, durationSec: 2.5 })
    await orch1.syncSceneMediaToEditor(rid, owner, 1)

    // Usuário pausa a produção explicitamente
    orch1.pauseRun(rid, owner)

    // Mídia B02 chega enquanto pausado: com respectPause=true NÃO altera automaticamente a timeline
    saveVideoAsset({ owner, projectId: pid, runId: rid, sceneNumber: 2, sceneId: 'B02', role: 'broll_video', filePath: b2Path, durationSec: 2.5 })
    const pausedSync = await orch1.syncSceneMediaToEditor(rid, owner, 2, { respectPause: true })
    expect(pausedSync).toBeNull()
    let proj = editorRepository.getProject(editorId)!
    expect(isPlaceholderAssetId(proj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 2)!.assetId)).toBe(true)

    // Ao retomar, reconcilia e importa B02 automaticamente
    orch1.resumeRun(rid, owner)
    const resumed = await orch1.reconcileProgressiveEditor(rid, owner)
    expect(resumed!.summary.realVideoClipsCount).toBe(2)

    // Usuário faz uma edição manual em V01 antes de simular reinício total do processo
    proj = editorRepository.getProject(editorId)!
    editorRepository.updateProject(editorId, {
      timeline: {
        ...proj.timeline,
        clips: proj.timeline.clips.map((c) =>
          c.aiSlot?.sceneNumber === 1 ? { ...c, effects: [{ id: 'cinematic', intensity: 0.6 }] } : c,
        ),
      },
    })
    orch1.dispose()

    // Simula nova mídia I03 pronta no disco antes do boot de uma nova instância do orquestrador
    saveVideoAsset({ owner, projectId: pid, runId: rid, sceneNumber: 3, sceneId: 'I03', role: 'lipsync_video', filePath: i3Path, durationSec: 3.0 })

    // Reinício: nova instância do orquestrador executa restorePersistedQueuesOnBoot
    const orch2 = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    await orch2.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: false })

    // Deve manter o MESMO projeto do Editor, preservar efeito manual em V01, importar I03 e ter zero duplicatas
    expect(editorRepository.listProjects().filter((p) => p.musicProjectId === pid)).toHaveLength(1)
    const afterBoot = editorRepository.getProject(editorId)!
    expect(afterBoot.hasManualEdits).toBe(true)
    expect(afterBoot.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!.effects[0]?.id).toBe('cinematic')
    expect(isPlaceholderAssetId(afterBoot.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 3)!.assetId)).toBe(false)
    for (let n = 1; n <= 5; n += 1) {
      expect(afterBoot.timeline.clips.filter((c) => c.aiSlot?.sceneNumber === n)).toHaveLength(1)
    }

    orch2.dispose()
  })

  it('9. Produções simultâneas (multiprojeto) mantêm projetos isolados e identidade editorial própria por música', async () => {
    const owner = 'user-prog-9'
    const prodA = await seedProductionBase({
      owner,
      projectName: 'Balada Acústica',
      artistName: 'Cantora A',
      sunoStyle: 'Intimate acoustic ballad fingerpicking 72 BPM',
      requestedFormat: 'acoustic',
    })
    const prodB = await seedProductionBase({
      owner,
      projectName: 'Show Elétrico',
      artistName: 'Banda B',
      sunoStyle: 'High energy rock anthem 136 BPM live stadium',
      requestedFormat: 'live_show',
    })

    // Verifica que cada música gera sua própria linguagem editorial distinta
    const profileA = buildSongEditorialProfile({
      estimatedBpm: 72,
      productionFormat: 'acoustic',
      sunoStyle: 'Intimate acoustic ballad 72 BPM',
      conceptTitle: 'Balada Acústica',
      conceptStyleNotes: 'Plano contemplativo suave intimista',
      cuts: [
        { start: 0, end: 3.5 },
        { start: 3.5, end: 7 },
        { start: 7, end: 10 },
      ],
    })
    const profileB = buildSongEditorialProfile({
      estimatedBpm: 136,
      productionFormat: 'live_show',
      sunoStyle: 'High energy rock anthem 136 BPM',
      conceptTitle: 'Show Elétrico',
      conceptStyleNotes: 'Cortes energéticos dinâmicos ao vivo',
      cuts: [
        { start: 0, end: 1.5 },
        { start: 1.5, end: 3 },
        { start: 3, end: 4.5 },
        { start: 4.5, end: 6 },
        { start: 6, end: 7.5 },
        { start: 7.5, end: 10 },
      ],
    })
    expect(profileA.pacingProfile).not.toBe(profileB.pacingProfile)
    expect(profileA.styleProfileId).not.toBe(profileB.styleProfileId)
    expect(profileA.summary).not.toBe(profileB.summary)

    // Valida também contratos HyperFrames dedicados para faixa completa (>= 50s inclui lower_third e custom_outro)
    const hfA = buildHyperFramesSlotContracts({
      projectName: 'Balada Acústica',
      artistName: 'Cantora A',
      masterDurationSec: 60,
      profile: profileA,
      titlesTrackId: 't-titles',
      captionsTrackId: 't-cap',
      openingTitleClipId: 'c-title',
      captions: [{ start: 0.5, end: 2.0, text: 'Verso' }],
    })
    expect(hfA.some((s) => s.kind === 'cinematic_title')).toBe(true)
    expect(hfA.some((s) => s.kind === 'artist_identification')).toBe(true)
    expect(hfA.some((s) => s.kind === 'animated_captions')).toBe(true)
    expect(hfA.some((s) => s.kind === 'lower_third')).toBe(true)
    expect(hfA.some((s) => s.kind === 'custom_outro')).toBe(true)

    seedFiveMixedScenes(owner, prodA.pid, prodA.rid)
    seedFiveMixedScenes(owner, prodB.pid, prodB.rid)

    const [initA, initB] = await Promise.all([
      prodA.orchestrator.ensureProgressiveEditorProject(prodA.rid, owner),
      prodB.orchestrator.ensureProgressiveEditorProject(prodB.rid, owner),
    ])
    expect(initA!.editorProjectId).not.toBe(initB!.editorProjectId)

    const vA = path.join(prodA.prodDir, '07_Videos', 'V01_A.mp4')
    const vB = path.join(prodB.prodDir, '07_Videos', 'V05_B.mp4')
    await Promise.all([makeMovingMp4(vA, 2.5, 'testsrc'), makeMovingMp4(vB, 3.0, 'testsrc2')])

    saveVideoAsset({ owner, projectId: prodA.pid, runId: prodA.rid, sceneNumber: 1, sceneId: 'V01', role: 'lipsync_video', filePath: vA, durationSec: 2.5 })
    saveVideoAsset({ owner, projectId: prodB.pid, runId: prodB.rid, sceneNumber: 5, sceneId: 'V05', role: 'lipsync_video', filePath: vB, durationSec: 3.0 })

    await Promise.all([
      prodA.orchestrator.syncSceneMediaToEditor(prodA.rid, owner, 1),
      prodB.orchestrator.syncSceneMediaToEditor(prodB.rid, owner, 5),
    ])

    const edA = editorRepository.getProject(initA!.editorProjectId)!
    const edB = editorRepository.getProject(initB!.editorProjectId)!

    // Isolamento total: Projeto A tem V01 real e V05 placeholder; Projeto B tem V05 real e V01 placeholder
    expect(isPlaceholderAssetId(edA.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!.assetId)).toBe(false)
    expect(isPlaceholderAssetId(edA.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 5)!.assetId)).toBe(true)
    expect(isPlaceholderAssetId(edB.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 5)!.assetId)).toBe(false)
    expect(isPlaceholderAssetId(edB.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!.assetId)).toBe(true)

    const assetsA = editorRepository.listAssets(edA.id).map((a) => path.resolve(a.sourcePath))
    const assetsB = editorRepository.listAssets(edB.id).map((a) => path.resolve(a.sourcePath))
    expect(assetsA).not.toContain(path.resolve(vB))
    expect(assetsB).not.toContain(path.resolve(vA))

    prodA.orchestrator.dispose()
    prodB.orchestrator.dispose()
  })

  it.each([false, true])('10. Finalização usa a timeline editada e exige evidência na direção autoral (autoral=%s)', async (authorialEditing) => {
    const owner = 'user-prog-10'
    // 10A — review_before_export: prepara Editor, aceita edição manual, para em ready_for_review e exporta MP4 direto da timeline
    const rev = await seedProductionBase({
      owner,
      projectName: 'Clipe Revisao Direta',
      durationSec: 4.0,
      finalizationMode: 'review_before_export',
    })
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: rev.pid,
      runId: rev.rid,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 2,
          genStartSec: 0,
          genEndSec: 2,
          syncOffsetSec: 0,
          flowPrompt: 'V01',
          ltxPrompt: 'V01',
          veoPrompt: '',
          attributes: { sceneId: 'V01' },
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 2,
          editEndSec: 4,
          genStartSec: 2,
          genEndSec: 4,
          syncOffsetSec: 0,
          flowPrompt: 'B02',
          ltxPrompt: '',
          veoPrompt: 'B02',
          attributes: { sceneId: 'B02' },
        },
      ],
    })
    saveCompletedFrameBatch(owner, rev.pid, rev.rid, [1, 2])
    const initRev = await rev.orchestrator.ensureProgressiveEditorProject(rev.rid, owner)

    const rv1 = path.join(rev.prodDir, '07_Videos', 'V01_v1.mp4')
    const rb2 = path.join(rev.prodDir, '07_Videos', 'B02_v1.mp4')
    await Promise.all([makeMovingMp4(rv1, 2.2, 'testsrc'), makeMovingMp4(rb2, 2.2, 'testsrc2')])
    saveVideoAsset({ owner, projectId: rev.pid, runId: rev.rid, sceneNumber: 1, sceneId: 'V01', role: 'lipsync_video', filePath: rv1, durationSec: 2.2 })
    saveVideoAsset({ owner, projectId: rev.pid, runId: rev.rid, sceneNumber: 2, sceneId: 'B02', role: 'broll_video', filePath: rb2, durationSec: 2.2 })

    // Múltiplas chamadas idempotentes -> zero clipes duplicados
    await Promise.all([
      rev.orchestrator.reconcileProgressiveEditor(rev.rid, owner),
      rev.orchestrator.reconcileProgressiveEditor(rev.rid, owner),
      rev.orchestrator.syncSceneMediaToEditor(rev.rid, owner, 1),
      rev.orchestrator.syncSceneMediaToEditor(rev.rid, owner, 2),
    ])
    const projRev = editorRepository.getProject(initRev!.editorProjectId)!
    expect(projRev.timeline.clips.filter((c) => c.aiSlot?.sceneNumber === 1)).toHaveLength(1)
    expect(projRev.timeline.clips.filter((c) => c.aiSlot?.sceneNumber === 2)).toHaveLength(1)

    // Usuário edita uma legenda antes da finalização
    editorRepository.updateProject(projRev.id, {
      timeline: {
        ...projRev.timeline,
        clips: projRev.timeline.clips.map((c) =>
          c.role === 'text' && c.text?.title?.includes('Whisper')
            ? { ...c, text: { ...c.text, title: 'Legenda revisada antes de exportar' } }
            : c,
        ),
      },
    })

    // Pipeline para em ready_for_review e preserva edição manual
    const revStep = await rev.orchestrator.advanceAutonomousPipeline(rev.rid, owner, 'performances_batch_finished')
    expect(revStep.action).toBe('ready_for_review')
    expect(
      editorRepository.getProject(projRev.id)!.timeline.clips.some((c) => c.text?.title === 'Legenda revisada antes de exportar'),
    ).toBe(true)

    // Exportação final usa diretamente a timeline editada (sem reconstruir nem chamar assembleNativeTimeline)
    const assembleSpy = vi.spyOn(rev.orchestrator, 'assembleNativeTimeline')
    const exportedRev = await rev.orchestrator.exportLocalPreview(rev.rid, owner, {
      exportKind: 'final_approved',
      outputFileName: 'final-revisado.mp4',
      width: 640,
      height: 360,
    })
    expect(exportedRev.usedEditorTimeline).toBe(true)
    expect(fs.existsSync(exportedRev.outputPath)).toBe(true)
    expect(assembleSpy).not.toHaveBeenCalled()
    assembleSpy.mockRestore()
    rev.orchestrator.dispose()

    // 10B — auto_export: exporta automaticamente MP4 diretamente da timeline progressiva
    const auto = await seedProductionBase({
      owner,
      projectName: 'Clipe Auto Export',
      authorialEditing,
      durationSec: 4.0,
      finalizationMode: 'auto_export',
    })
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: auto.pid,
      runId: auto.rid,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 2,
          genStartSec: 0,
          genEndSec: 2,
          syncOffsetSec: 0,
          flowPrompt: 'V01',
          ltxPrompt: 'V01',
          veoPrompt: '',
          attributes: { sceneId: 'V01' },
        },
        {
          sceneId: 'B02',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental',
          requiresLipSync: false,
          editStartSec: 2,
          editEndSec: 4,
          genStartSec: 2,
          genEndSec: 4,
          syncOffsetSec: 0,
          flowPrompt: 'B02',
          ltxPrompt: '',
          veoPrompt: 'B02',
          attributes: { sceneId: 'B02' },
        },
      ],
    })
    saveCompletedFrameBatch(owner, auto.pid, auto.rid, [1, 2])
    await auto.orchestrator.ensureProgressiveEditorProject(auto.rid, owner)

    const av1 = path.join(auto.prodDir, '07_Videos', 'V01_v1.mp4')
    const ab2 = path.join(auto.prodDir, '07_Videos', 'B02_v1.mp4')
    await Promise.all([makeMovingMp4(av1, 2.2, 'testsrc'), makeMovingMp4(ab2, 2.2, 'testsrc2')])
    saveVideoAsset({ owner, projectId: auto.pid, runId: auto.rid, sceneNumber: 1, sceneId: 'V01', role: 'lipsync_video', filePath: av1, durationSec: 2.2 })
    saveVideoAsset({ owner, projectId: auto.pid, runId: auto.rid, sceneNumber: 2, sceneId: 'B02', role: 'broll_video', filePath: ab2, durationSec: 2.2 })

    const autoDone = await auto.orchestrator.advanceAutonomousPipeline(auto.rid, owner, 'performances_batch_finished')
    if (authorialEditing) {
      expect(autoDone.action).toBe('ready_for_review')
      expect(aiStudioRepository.getRun(auto.rid)?.productionState).toBe('ready_for_review')
    } else {
      expect(autoDone.action).toBe('exported')
      expect(aiStudioRepository.getRun(auto.rid)?.productionState).toBe('exported')
      expect(fs.existsSync(path.join(auto.prodDir, autoDone.detail!))).toBe(true)
    }
    auto.orchestrator.dispose()
  }, 120_000)
})
