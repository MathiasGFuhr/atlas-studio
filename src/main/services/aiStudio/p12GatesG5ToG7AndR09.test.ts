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

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot,
  getWorkspaceRoot: () => tempRoot,
  getDatabasePath: () => path.join(tempRoot, 'atlas-studio.db'),
  getEditorRoot: () => path.join(tempRoot, 'editor'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'
import { runFfmpegResult } from '../audio/ffmpeg'
import { safeDownloadBuffer } from '../security/networkAndPathGuards'
import { evaluateStockLicenseCompliance } from '../../../shared/creativeEngine/stockAndResearch'
import { StockFootageEngineService } from '../creativeEngine/StockFootageEngineService'
import { FlowExpansionQueueBridge } from '../creativeEngine/FlowExpansionQueueBridge'
import { CinematicExpansionStore } from '../creativeEngine/CinematicExpansionStore'
import { CinematicExpansionOrchestrator } from '../creativeEngine/CinematicExpansionOrchestrator'
import { CreativeDirectorSessionStore } from '../creativeEngine/CreativeDirectorSessionStore'
import { buildSanitizedChildEnv } from '../../../shared/creativeRuntime/sandboxAndDeps'
import { MotionCompositionEngine } from '../creativeRuntime/MotionCompositionEngine'
import { CreativeRuntimeService } from '../creativeRuntime/CreativeRuntimeService'
import { CreativeCodeLabRuntimeService } from '../creativeRuntime/CreativeCodeLabRuntimeService'
import { createCreativeRuntimeMcpExtension } from '../creativeRuntime/CreativeRuntimeMcpExtension'
import { buildEditorMcpSessionToolPolicy } from '../editor/editorMcpSession'
import { AgenticEditorSessionSupervisor } from '../editor/AgenticEditorSessionSupervisor'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { createEmptyTimeline, makeTrack, normalizeTimeline } from '../../../shared/editor/timelineOps'
import { buildEditorExportPlan } from '../../../shared/editor/exportPlan'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorClip } from '../../../shared/editor/types'
import type { CreativeDirectorSessionSnapshot } from '../../../shared/creativeEngine/sessionContracts'

async function ff(args: string[]) {
  const r = await runFfmpegResult(['-hide_banner', '-loglevel', 'error', ...args], { timeoutMs: 60_000 })
  if (r.code !== 0) throw new Error(`ffmpeg failed: ${r.stderr}`)
}

async function makeVideoMp4(destPath: string, durationSec: number, color = '0x2d5a8c') {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  await ff([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `testsrc2=duration=${durationSec}:size=640x360:rate=24`,
    '-vf',
    `drawbox=x=20:y=20:w=120:h=60:color=${color}:t=fill`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-an',
    destPath,
  ])
}

async function makeJpegThumb(destPath: string, color = '0x3a6ea5') {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  await ff([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=320x180:d=0.1`,
    '-frames:v',
    '1',
    '-q:v',
    '4',
    destPath,
  ])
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

async function seedEditorialProduction(opts: { flowModality?: 'free_only' | 'allow_paid' } = {}) {
  const projDir = path.join(tempRoot, 'prod-p12')
  fs.mkdirSync(projDir, { recursive: true })
  const masterWav = path.join(projDir, '01_Audio', 'master.wav')
  await makeWav(masterWav, 12)

  const channel = channelRepository.create({
    name: 'Daniel P12',
    description: 'Canal teste P12',
    channelType: 'music',
    color: '#d97706',
  })
  const project = projectRepository.create({
    channelId: channel.id,
    name: 'Teste P12 Editorial',
    description: 'Teste integrado P12 G5-G7/R09',
    projectType: 'music',
    projectFolderPath: projDir,
  })
  const trackId = `trk-p12-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const nowIso = new Date().toISOString()
  activeDb!
    .prepare(
      `INSERT INTO music_tracks
        (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(trackId, project.id, channel.id, 'Master P12', masterWav, masterWav, 12, 'automatico', '[]', nowIso, nowIso)
  const track = musicRepository.get(trackId)!
  const run = aiStudioRepository.createRun({
    ownerUserId: 'local_default',
    projectId: project.id,
    channelId: channel.id,
    trackId: track.id,
    requestedFormat: 'music_video',
    aspectRatio: '16:9',
    autonomyLevel: 'assisted',
    productionConfig: {
      flowModality: opts.flowModality ?? 'free_only',
      brollModel: 'Veo 3.1 - Lite [Lower Priority]',
      coverageMap: {
        editorialReservations: [
          {
            resId: 'ED-01',
            label: 'Abertura contemplativa',
            category: 'editorial_deferred',
            startSec: 0,
            endSec: 4,
            narrativeIntent: 'Estabelecer clima intimista',
            desiredVisualContent: 'Luz suave em janela de madeira',
          },
          {
            resId: 'ED-02',
            label: 'Transição simbólica',
            category: 'editorial_deferred',
            startSec: 8,
            endSec: 12,
            narrativeIntent: 'Retorno sereno',
            desiredVisualContent: 'Caminho iluminado ao entardecer',
          },
        ],
      },
    },
  })

  const tl = createEmptyTimeline('16:9')
  const vTrack = makeTrack('video', 'Vídeo Principal')
  const aTrack = makeTrack('audio', 'Áudio Master')
  aTrack.locked = true
  tl.tracks = [vTrack, aTrack]

  const edProject = editorRepository.createProject({
    name: 'Teste P12 Editorial',
    aspect: '16:9',
    channelId: channel.id,
    musicProjectId: project.id,
    musicTrackId: track.id,
    musicName: 'Teste P12 Editorial',
    timeline: tl,
  })
  const audioAsset = editorRepository.createAsset({
    projectId: edProject.id,
    kind: 'audio',
    origin: 'file',
    name: 'master.wav',
    sourcePath: masterWav,
    duration: 12,
    width: 0,
    height: 0,
    fps: 0,
    hasAudio: true,
  })
  const masterClip: EditorClip = {
    id: 'clip-master',
    assetId: audioAsset.id,
    trackId: aTrack.id,
    start: 0,
    inPoint: 0,
    outPoint: 12,
    sourceDuration: 12,
    volume: 1,
    muted: false,
    fit: 'contain',
    scale: 1,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
    effects: [],
    animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
    transitionOut: null,
    role: 'media',
    effectId: null,
    text: null,
    locked: true,
  }
  const placeholderClip: EditorClip = {
    id: 'clip-ph-ed01',
    assetId: 'placeholder:ED-01',
    trackId: vTrack.id,
    start: 0,
    inPoint: 0,
    outPoint: 4,
    sourceDuration: 4,
    volume: 0,
    muted: true,
    fit: 'cover',
    scale: 1,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
    effects: [],
    animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
    transitionOut: null,
    role: 'media',
    effectId: null,
    text: null,
    aiSlot: {
      runId: run.id,
      sceneNumber: 901,
      sceneId: 'ED-01',
      sceneKind: 'broll',
      slotStatus: 'placeholder',
      mediaOrigin: 'placeholder',
      editorialReservationId: 'ED-01',
      syncOffsetSec: 0,
      plannedStartSec: 0,
      plannedEndSec: 4,
      musicalSection: 'Abertura',
      qcNote: 'Reserva editorial pendente',
      aiBaselineFingerprint: 'ph-ed01',
      manuallyLockedVersion: false,
    },
  }
  editorRepository.updateProject(edProject.id, {
    timeline: { ...tl, clips: [placeholderClip, masterClip] },
  })
  aiStudioRepository.updateRunStatus(run.id, { editorProjectId: edProject.id })

  return { channel, project, track, run, edProject, vTrack, aTrack }
}

beforeEach(async () => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p12-gates-'))
  activeDb = await createIsolatedTestDb(path.join(tempRoot, 'atlas-studio.db'))
})

afterEach(() => {
  try {
    activeDb?.close()
  } catch {
    /* ignore */
  }
  activeDb = null
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
})

describe('P12 Gates G5–G7 e Requisito R09 (T45–T55)', () => {
  it('T45 + T47: busca paginada em bancos de mídia, folha de contato visual mcpImages, aquisição separada de inserção e ledger por editorProjectId', async () => {
    const { edProject, vTrack } = await seedEditorialProduction()
    const mediaFixtures = path.join(tempRoot, 'stock-fixtures')
    const sampleMp4 = path.join(mediaFixtures, 'window_light.mp4')
    const thumb1 = path.join(mediaFixtures, 'thumb1.jpg')
    const thumb2 = path.join(mediaFixtures, 'thumb2.jpg')
    await makeVideoMp4(sampleMp4, 4, '0xd99b52')
    await makeJpegThumb(thumb1, '0x224466')
    await makeJpegThumb(thumb2, '0xd99b52')
    const mp4Bytes = fs.readFileSync(sampleMp4)
    const thumb1Bytes = fs.readFileSync(thumb1)
    const thumb2Bytes = fs.readFileSync(thumb2)

    const mockFetch: typeof fetch = async (input) => {
      const u = String(input)
      if (u.includes('api.pexels.com/videos/search') && u.includes('page=1')) {
        return new Response(
          JSON.stringify({
            page: 1,
            per_page: 2,
            total_results: 4,
            next_page: 'https://api.pexels.com/videos/search?query=warm+light&page=2',
            videos: [
              {
                id: 101,
                url: 'https://www.pexels.com/video/101/',
                image: 'https://images.pexels.com/videos/101/thumb.jpg',
                duration: 5,
                user: { name: 'Author One' },
                video_files: [{ link: 'https://videos.pexels.com/video-files/101/hd.mp4', width: 1280, height: 720, file_type: 'video/mp4' }],
              },
              {
                id: 102,
                url: 'https://www.pexels.com/video/102/',
                image: 'https://images.pexels.com/videos/102/thumb.jpg',
                duration: 4,
                user: { name: 'Author Two' },
                video_files: [{ link: 'https://videos.pexels.com/video-files/102/hd.mp4', width: 1280, height: 720, file_type: 'video/mp4' }],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (u.includes('api.pexels.com/videos/search') && u.includes('page=2')) {
        return new Response(
          JSON.stringify({
            page: 2,
            per_page: 2,
            total_results: 4,
            videos: [
              {
                id: 201,
                url: 'https://www.pexels.com/video/201/',
                image: 'https://images.pexels.com/videos/201/thumb.jpg',
                duration: 6,
                user: { name: 'Author Three' },
                video_files: [{ link: 'https://videos.pexels.com/video-files/201/hd.mp4', width: 1280, height: 720, file_type: 'video/mp4' }],
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        )
      }
      if (u.includes('images.pexels.com/videos/101/')) {
        return new Response(thumb1Bytes, { status: 200, headers: { 'content-type': 'image/jpeg' } })
      }
      if (u.includes('images.pexels.com/videos/102/')) {
        return new Response(thumb2Bytes, { status: 200, headers: { 'content-type': 'image/jpeg' } })
      }
      if (u.includes('videos.pexels.com/video-files/102/hd.mp4')) {
        return new Response(mp4Bytes, { status: 200, headers: { 'content-type': 'video/mp4' } })
      }
      return new Response('not found', { status: 404 })
    }

    const stockEngine = new StockFootageEngineService({
      fetchImpl: mockFetch,
      env: { PEXELS_API_KEY: 'test-pexels-key' },
      sharedCacheDir: path.join(tempRoot, 'stock-cache'),
    })
    const ext = createCreativeRuntimeMcpExtension({
      stockEngine,
      runtimeHomeOverride: path.join(tempRoot, 'runtime'),
    })

    // T45: paginação real page 1 -> page 2
    const p1 = await ext.execute('stock_search_media', {
      query: 'warm light window',
      mediaKind: 'video',
      sources: ['pexels'],
      perPage: 2,
      page: 1,
    })
    expect(p1.status).toBe('ok')
    const p1Data = p1.data as { page: number; hasNextPage: boolean; candidates: Array<{ candidateId: string }> }
    expect(p1Data.page).toBe(1)
    expect(p1Data.hasNextPage).toBe(true)
    expect(p1Data.candidates.map((c) => c.candidateId)).toEqual(['pexels:101', 'pexels:102'])

    const p2 = await ext.execute('stock_search_media', {
      query: 'warm light window',
      mediaKind: 'video',
      sources: ['pexels'],
      perPage: 2,
      page: 2,
    })
    expect(p2.status).toBe('ok')
    const p2Data = p2.data as { page: number; hasNextPage: boolean; candidates: Array<{ candidateId: string }> }
    expect(p2Data.page).toBe(2)
    expect(p2Data.hasNextPage).toBe(false)
    expect(p2Data.candidates.map((c) => c.candidateId)).toEqual(['pexels:201'])

    // T45: folha de contato visual com bloco MCP { type: 'image' } real
    const sheetRes = await ext.execute('stock_contact_sheet', {
      candidateIds: ['pexels:101', 'pexels:102'],
      editorProjectId: edProject.id,
    })
    expect(sheetRes.status).toBe('ok')
    expect(sheetRes.mcpImages?.length).toBe(1)
    expect(sheetRes.mcpImages?.[0]?.mimeType).toBe('image/jpeg')
    const jpegBytes = Buffer.from(sheetRes.mcpImages![0]!.dataBase64, 'base64')
    expect(jpegBytes[0]).toBe(0xff)
    expect(jpegBytes[1]).toBe(0xd8) // JPEG SOI header real!

    // T47: escolher candidato #2 (`pexels:102`) SEM `placeOnTimeline` importa APENAS em `editor_assets`
    const clipsBefore = editorRepository.getProject(edProject.id)!.timeline.clips.length
    const acqRes = await ext.execute('stock_acquire_and_import', {
      candidateId: 'pexels:102',
      editorProjectId: edProject.id,
      narrativePurpose: 'Luz âmbar na janela para ED-01',
    })
    expect(acqRes.status).toBe('ok')
    const acqData = acqRes.data as { editorAssetId: string | null; placedOnTimeline: boolean }
    expect(acqData.editorAssetId).toBeTruthy()
    expect(acqData.placedOnTimeline).toBe(false)
    expect(editorRepository.getProject(edProject.id)!.timeline.clips.length).toBe(clipsBefore)

    // T47: consultar ledger por `editorProjectId`
    const ledgerRes = await ext.execute('stock_get_provenance_ledger', {
      editorProjectId: edProject.id,
    })
    expect(ledgerRes.status).toBe('ok')
    const ledgerData = ledgerRes.data as { count: number; entries: Array<{ sha256: string; origin: string }> }
    expect(ledgerData.count).toBe(1)
    expect(ledgerData.entries[0]?.origin).toBe('pexels')
    expect(ledgerData.entries[0]?.sha256.length).toBe(64)

    // T47: agente insere com trim explícito `inPoint: 1.2` via `timeline_apply_patch`
    const executor = new AtlasToolsExecutor()
    const current = aiStudioRepository.getEditorTimelineWithVersion(edProject.id)!
    const patchRes = await executor.execute('timeline_apply_patch', {
      projectId: edProject.musicProjectId!,
      requestId: 'req-t47-place',
      editorProjectId: edProject.id,
      expectedVersion: current.version,
      reason: 'Inserir B-roll stock pexels:102 com inPoint 1.2s em ED-01',
      operations: [
        { op: 'delete_clip', clipId: 'clip-ph-ed01' },
        {
          op: 'insert_clip',
          trackId: vTrack.id,
          assetId: acqData.editorAssetId!,
          start: 0,
          inPoint: 1.2,
          outPoint: 3.8,
          muted: true,
        },
      ],
    })
    expect(patchRes.status).toBe('ok')
    const updatedProj = editorRepository.getProject(edProject.id)!
    const addedClip = updatedProj.timeline.clips.find((c) => c.assetId === acqData.editorAssetId)
    expect(addedClip?.inPoint).toBe(1.2)
    expect(addedClip?.outPoint).toBe(3.8)
  })

  it('T46: bloqueia candidato forjado/não registrado, host de download não confiável, licença não comercial e timeout no streaming do corpo', async () => {
    const { edProject } = await seedEditorialProduction()
    const stockEngine = new StockFootageEngineService({
      env: { PEXELS_API_KEY: 'test-key' },
      sharedCacheDir: path.join(tempRoot, 'stock-cache'),
    })
    const ext = createCreativeRuntimeMcpExtension({
      stockEngine,
      runtimeHomeOverride: path.join(tempRoot, 'runtime'),
    })

    // 1. Candidato forjado sem busca prévia -> CANDIDATE_NOT_REGISTERED
    const forged = await ext.execute('stock_acquire_and_import', {
      candidate: {
        id: '999999',
        origin: 'pexels',
        mediaKind: 'video',
        title: 'Forged payload',
        author: 'Attacker',
        url: 'https://www.pexels.com/video/999999/',
        downloadUrl: 'https://evil.example.com/malicious.mp4',
        previewUrl: 'https://evil.example.com/thumb.jpg',
        license: 'Pexels License',
        commercialUseAllowed: true,
        attributionRequired: false,
        attributionText: '',
        width: 1920,
        height: 1080,
        durationSec: 5,
        tags: [],
      },
      editorProjectId: edProject.id,
      narrativePurpose: 'Attempted bypass',
    })
    expect(forged.status).toBe('fatal_error')
    expect(forged.error?.code).toBe('CANDIDATE_NOT_REGISTERED')

    // 2. Host de download não autorizado na allowlist da origem & licença CC-BY-NC
    const badHostCompliance = evaluateStockLicenseCompliance({
      id: '1',
      origin: 'pexels',
      mediaKind: 'video',
      title: 'Wrong download host',
      author: 'Someone',
      url: 'https://www.pexels.com/video/1/',
      downloadUrl: 'https://attacker.example.com/video.mp4',
      previewUrl: '',
      license: 'Pexels License',
      commercialUseAllowed: true,
      attributionRequired: false,
      attributionText: '',
      width: 1280,
      height: 720,
      durationSec: 4,
      tags: [],
    })
    expect(badHostCompliance.approved).toBe(false)

    const ncCompliance = evaluateStockLicenseCompliance({
      id: '2',
      origin: 'wikimedia_commons',
      mediaKind: 'image',
      title: 'Non-commercial',
      author: 'Wiki',
      url: 'https://commons.wikimedia.org/wiki/File:Test.jpg',
      downloadUrl: 'https://upload.wikimedia.org/wikipedia/commons/test.jpg',
      previewUrl: '',
      license: 'CC-BY-NC 4.0',
      commercialUseAllowed: true,
      attributionRequired: true,
      attributionText: 'Wiki',
      width: 1280,
      height: 720,
      durationSec: null,
      tags: [],
    })
    expect(ncCompliance.approved).toBe(false)

    // 3. Timeout ativo durante streaming do corpo após headers HTTP 200 (`P12-G5-05`)
    const hangingFetch: typeof fetch = async () =>
      new Response(
        new ReadableStream({
          start() {
            // Nunca fecha nem envia chunks após 200 OK
          },
        }),
        { status: 200, headers: { 'content-type': 'video/mp4' } },
      )
    await expect(
      safeDownloadBuffer('https://videos.pexels.com/video-files/hanging.mp4', {
        fetchImpl: hangingFetch,
        timeoutMs: 120,
        skipDnsLookup: true,
      }),
    ).rejects.toThrow(/timeout/i)
  })

  it('T48 + T49: trava planOnly em expansion_plan_cinematic_brolls, política free_only/binding do run, QC técnico honesto e bloqueio explícito de reserva', async () => {
    const { project, run, edProject } = await seedEditorialProduction({ flowModality: 'free_only' })
    persistentProductionQueueStore.upsertFlowProjectBinding({
      runId: run.id,
      ownerUserId: 'local_default',
      projectId: project.id,
      flowProjectId: 'flow-proj-bound-123',
      flowProjectTitle: 'Atlas — Teste P12 Editorial',
      flowProjectUrl: 'https://labs.google/fx/tools/flow/project/flow-proj-bound-123',
    })

    const submitSpy = vi.fn()
    const bridge = new FlowExpansionQueueBridge({
      providerAdapter: {
        listFlowProjects: async () => [],
        getCapabilities: async () => null,
        submitImageFrame: submitSpy,
        submitBrollVideo: submitSpy,
        getRemoteJob: async () => null,
        inspectRemoteFlowProject: async () => null,
        downloadCompletedVideo: async () => ({ ok: false, retryable: false }),
      },
    })

    // Capabilities null sob free_only deve falhar fechado (P12-G5-08)
    const modCheck = await bridge.validateModelAndModalityAgainstAccount({
      selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
      generationStrategy: 'text_to_video',
      requiresIdentityContinuity: false,
      hasSuitableExistingReference: false,
      allowFlowNewImages: false,
      flowModalityPolicy: 'free_only',
      requestedDurationSec: 5,
    })
    expect(modCheck.allowed).toBe(false)
    expect(modCheck.errorCode).toBe('FLOW_CAPABILITIES_UNCONFIRMED_FOR_FREE_ONLY')

    // QC técnico sem qcEvaluator deve reportar artisticChecks=null (honesto, P12-G5-09)
    const sampleVid = path.join(tempRoot, 'qc-sample.mp4')
    await makeVideoMp4(sampleVid, 3)
    const techQc = await bridge.inspectGeneratedMediaWithFiveStateQc({
      mediaPath: sampleVid,
      kind: 'video',
      request: {
        expansionId: 'exp_qc',
        productionId: project.id,
        runId: run.id,
        editorProjectId: edProject.id,
        creativeSessionId: 'sess_qc',
        sceneId: 'EXP_B01',
        sceneNumber: 901,
        artisticPurpose: 'Teste QC',
        category: 'ambient',
        creativeRationale: 'Teste',
        musicalSection: 'Intro',
        suggestedTimestampSec: 0,
        desiredTimelineDurationSec: 3,
        supportedModelDurationSec: 5,
        priority: 50,
        dependencies: [],
        generationStrategy: 'text_to_video',
        requiredReferenceIds: [],
        reusedReferencePath: null,
        imagePrompt: null,
        videoPrompt: 'Warm light',
        selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
        selectedImageModel: null,
        selectedModality: 'text_to_video',
        status: 'inspecting_qc',
        providerAcceptedAt: null,
        remoteFlowProjectId: 'flow-proj-bound-123',
        remoteFlowProjectUrl: null,
        remoteImageJobId: null,
        remoteVideoJobId: null,
        remoteMediaId: null,
        resultingAssets: {
          generatedImagePath: null,
          videoPath: sampleVid,
          editorAssetId: null,
          sha256: null,
          actualDurationSec: 3,
          width: 640,
          height: 360,
          fps: 24,
        },
        attempts: [],
        qcResult: null,
        timelineInsertion: {
          strategy: 'cutaway_overlay',
          trackName: 'B-roll',
          startSec: 0,
          durationSec: 3,
          preservesMasterAudio: true,
          preservesSyncOffset: true,
          avoidsOutOfSyncSingerMouth: true,
        },
        dedupeFingerprint: 'fp-qc',
        maxAttempts: 2,
        showsSingerMouthingLyrics: false,
        requiresIdentityContinuity: false,
        preserveStageMap: false,
        errorMessage: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    })
    expect(techQc.inspectorEngine).toBe('atlas-ffmpeg-technical-only')
    expect(techQc.artisticChecks.relevanceToSong).toBeNull()
    expect(techQc.artisticChecks.visualBibleCoherence).toBeNull()

    // expansion_plan_cinematic_brolls ignora planOnly:false e preserva free_only + flowProjectId vinculado (P12-G5-07)
    const expStore = new CinematicExpansionStore(path.join(tempRoot, 'exp-store'))
    const orch = new CinematicExpansionOrchestrator({ store: expStore, flowBridge: bridge })
    const ext = createCreativeRuntimeMcpExtension({
      expansionOrchestrator: orch,
      runtimeHomeOverride: path.join(tempRoot, 'runtime'),
    })
    const planRes = await ext.execute('expansion_plan_cinematic_brolls', {
      editorProjectId: edProject.id,
      planOnly: false, // tentativa de bypass!
      flowModalityPolicy: 'allow_paid', // tentativa de escalação!
      quantityMode: 'custom',
      customCount: 1,
    })
    expect(planRes.status).toBe('ok')
    expect(submitSpy).not.toHaveBeenCalled()
    const planData = planRes.data as {
      session: { phase: string; flowModalityPolicy: string; boundRemoteFlowProjectId: string | null }
      resolvedContext: { planOnlyEnforced: boolean; effectiveFlowModalityPolicy: string; explicitFlowProjectId: string | null }
    }
    expect(planData.session.phase).toBe('phase_a_planning')
    expect(planData.session.flowModalityPolicy).toBe('free_only')
    expect(planData.session.boundRemoteFlowProjectId).toBe('flow-proj-bound-123')
    expect(planData.resolvedContext.planOnlyEnforced).toBe(true)

    // P12-R09-04: sessão phase_a_planning NÃO é listada para auto-disparo no boot!
    expect(expStore.listResumableSessionsOnBoot()).toHaveLength(0)

    // Allowlist de sessão MCP do Editor expõe stock_contact_sheet + update_editorial_reservation_status
    const policy = buildEditorMcpSessionToolPolicy({
      permissions: { allowStockFootageSearch: true, allowStockDownload: true, allowFlowExpansion: false },
      autonomyMode: 'autonomous_direction',
    })
    expect(policy.allowedTools).toContain('stock_contact_sheet')
    expect(policy.allowedTools).toContain('update_editorial_reservation_status')
    expect(policy.deniedTools).toContain('expansion_request_flow_broll')

    // T49: update_editorial_reservation_status marca bloqueio honesto sem remover placeholder
    const executor = new AtlasToolsExecutor()
    const updRes = await executor.execute('update_editorial_reservation_status', {
      projectId: project.id,
      editorProjectId: edProject.id,
      resId: 'ED-01',
      status: 'blocked_needs_decision',
      reason: 'Nenhuma filmagem stock aprovada corresponde ao clima intimista e Flow está desativado.',
      suggestedAlternative: 'Autorizar 1 B-roll Veo Lite gratuito ou fornecer gravação pessoal.',
    })
    expect(updRes.status).toBe('ok')
    const listRes = await executor.execute('get_editorial_reservations', {
      projectId: project.id,
      editorProjectId: edProject.id,
    })
    expect(listRes.status).toBe('ok')
    const ed01 = (listRes.data as { items: Array<Record<string, unknown>> }).items.find((i) => i.resId === 'ED-01')
    expect(ed01?.coverageStatus).toBe('blocked_needs_decision')
    expect(ed01?.needsHumanReview).toBe(true)
    expect(String(ed01?.reviewReason)).toContain('Nenhuma filmagem stock aprovada')
    // Placeholder permanece visível na timeline (zero lacuna ocultada!)
    expect(editorRepository.getProject(edProject.id)!.timeline.clips.some((c) => c.id === 'clip-ph-ed01')).toBe(true)
  })

  it('T50 + T51: Creative Code Lab real (Chromium Headless -> WebM VP9 alpha, v1/v2, mcpImages, nonBlankVerified honesto) e contenção do sandbox', async () => {
    const { edProject } = await seedEditorialProduction()
    const runtimeHome = path.join(tempRoot, 'runtime-g6')
    const runtimeSvc = new CreativeRuntimeService()
    const motionEngine = new MotionCompositionEngine(runtimeSvc)
    const codeLab = new CreativeCodeLabRuntimeService(runtimeSvc, motionEngine)
    const ext = createCreativeRuntimeMcpExtension({
      runtimeService: runtimeSvc,
      codeLab,
      runtimeHomeOverride: runtimeHome,
    })

    // T51: LOCALAPPDATA e segredos removidos do ambiente sanitizado
    const cleanEnv = buildSanitizedChildEnv(
      {
        PATH: process.env.PATH,
        LOCALAPPDATA: 'C:\\Users\\Secret\\AppData\\Local',
        ATLAS_BROKER_TOKEN: 'super-secret-token',
        OPENAI_API_KEY: 'sk-secret',
        RUNPOD_API_KEY: 'rpa_secret',
      },
      { tempDir: path.join(tempRoot, 'sandbox-tmp'), allowNetwork: false },
    )
    expect(cleanEnv.LOCALAPPDATA).toBeUndefined()
    expect(cleanEnv.ATLAS_BROKER_TOKEN).toBeUndefined()
    expect(cleanEnv.OPENAI_API_KEY).toBeUndefined()
    expect(cleanEnv.RUNPOD_API_KEY).toBeUndefined()

    // T51: bloqueio de leitura cross-project de `audioFeaturesJsonPath` (P12-G6-03)
    const paths = runtimeSvc.ensureLayout(runtimeHome)
    const otherProjDir = path.join(paths.workspacesDir, 'other_secret_project', 'default')
    fs.mkdirSync(otherProjDir, { recursive: true })
    const siblingSecret = path.join(otherProjDir, 'audio-features.json')
    fs.writeFileSync(siblingSecret, JSON.stringify({ secret: true }), 'utf8')
    expect(() =>
      motionEngine.buildSelfContainedDocument(
        {
          compositionId: 'cross_test',
          engine: 'hyperframes_html',
          title: 'Cross test',
          width: 320,
          height: 180,
          fps: 12,
          durationSec: 0.5,
          transparentBackground: true,
          outputFormat: 'webm_vp9_alpha',
          htmlSource: '<div>ok</div>',
          parameters: {},
          audioFeaturesJsonPath: siblingSecret,
          version: 1,
          projectId: edProject.id,
        },
        { runtimeHomeOverride: runtimeHome },
      ),
    ).toThrow(/COMPOSITION_AUDIO_FEATURES_PATH_BLOCKED/)

    // T51: CSP inclui form-action 'none' e connect-src 'none'
    const safeDoc = motionEngine.buildSelfContainedDocument(
      {
        compositionId: 'csp_check',
        engine: 'hyperframes_html',
        title: 'CSP',
        width: 320,
        height: 180,
        fps: 12,
        durationSec: 0.5,
        transparentBackground: true,
        outputFormat: 'webm_vp9_alpha',
        htmlSource: '<div>ok</div>',
        parameters: {},
        version: 1,
        projectId: edProject.id,
      },
      { runtimeHomeOverride: runtimeHome },
    )
    expect(safeDoc).toContain("connect-src 'none'")
    expect(safeDoc).toContain("form-action 'none'")

    // T51: engine arbitrária de host (python/node) bloqueada honestamente
    const blockedEngine = await ext.execute('execute_creative_code', {
      compositionId: 'host_py',
      projectId: edProject.id,
      engine: 'python',
      title: 'Blocked host script',
      htmlSource: 'print("hi")',
    })
    expect(blockedEngine.status).toBe('fatal_error')
    expect(blockedEngine.error?.message).toContain('CREATIVE_CODE_ENGINE_UNSUPPORTED_OR_BLOCKED')

    // T50: renderização REAL Chromium Headless -> WebM VP9 alpha v1 + auto-import + mcpImages + re-render v2 preservando v1
    const chromiumPath = runtimeSvc.getSnapshot({ runtimeHomeOverride: runtimeHome, skipExternalProbes: true }).hardware.chromiumPath
    if (chromiumPath && fs.existsSync(chromiumPath)) {
      const htmlTemplate = `
        <div id="title" style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-family:sans-serif;">
          <div id="badge" style="padding:18px 34px;border-radius:14px;background:rgba(218,165,32,0.92);color:#141414;font-size:34px;font-weight:700;letter-spacing:1px;">
            ATLAS P12
          </div>
        </div>
        <script>
          window.__ATLAS_SEEK__ = function(frame, timeSec, progress) {
            const el = document.getElementById('badge');
            el.textContent = (window.__ATLAS_PARAMS__ && window.__ATLAS_PARAMS__.label) || 'ATLAS P12';
            el.style.transform = 'translateY(' + ((1 - progress) * 16).toFixed(2) + 'px)';
          };
        </script>
      `
      const v1Res = await ext.execute('execute_creative_code', {
        compositionId: 'lower_third_p12',
        projectId: edProject.id,
        editorProjectId: edProject.id,
        engine: 'hyperframes_html',
        title: 'Lower Third Autoral',
        width: 480,
        height: 270,
        fps: 8,
        durationSec: 0.5,
        transparentBackground: true,
        outputFormat: 'webm_vp9_alpha',
        htmlSource: htmlTemplate,
        parameters: { label: 'DANIEL DE JESUS · V1' },
      })
      expect(v1Res.status).toBe('ok')
      const v1Data = v1Res.data as {
        artifact: { version: number; outputPath: string; htmlPath: string; parametersPath: string; sourceProjectDir: string; hasAlpha: boolean }
        inspection: { nonBlankVerified: boolean; hasAlpha: boolean }
        editorAssetId: string | null
      }
      expect(v1Data.artifact.version).toBe(1)
      expect(v1Data.artifact.hasAlpha).toBe(true)
      expect(fs.existsSync(v1Data.artifact.outputPath)).toBe(true)
      expect(fs.existsSync(v1Data.artifact.htmlPath)).toBe(true)
      expect(fs.existsSync(v1Data.artifact.parametersPath)).toBe(true)
      expect(v1Data.inspection.nonBlankVerified).toBe(true)
      expect(v1Data.editorAssetId).toBeTruthy()
      // Intermediate PNG frames limpos após encode (P12-G6-04)
      expect(fs.existsSync(path.join(v1Data.artifact.sourceProjectDir, 'frames'))).toBe(false)
      // Bloco MCP image real retornado!
      expect(v1Res.mcpImages?.length).toBe(1)
      expect(v1Res.mcpImages?.[0]?.mimeType).toBe('image/png')

      // Re-executa mesmo compositionId -> auto-incrementa para v2 preservando v1 intacto!
      const v2Res = await ext.execute('execute_creative_code', {
        compositionId: 'lower_third_p12',
        projectId: edProject.id,
        editorProjectId: edProject.id,
        engine: 'hyperframes_html',
        title: 'Lower Third Autoral',
        width: 480,
        height: 270,
        fps: 8,
        durationSec: 0.5,
        transparentBackground: true,
        outputFormat: 'webm_vp9_alpha',
        htmlSource: htmlTemplate,
        parameters: { label: 'DANIEL DE JESUS · V2' },
      })
      expect(v2Res.status).toBe('ok')
      const v2Data = v2Res.data as { artifact: { version: number; outputPath: string } }
      expect(v2Data.artifact.version).toBe(2)
      expect(fs.existsSync(v1Data.artifact.outputPath)).toBe(true)
      expect(fs.existsSync(v2Data.artifact.outputPath)).toBe(true)

      // Peça do catálogo HyperFrames: render real, transparente e importada no Editor pelo mesmo caminho.
      const hfRes = await ext.execute('hyperframes_render', {
        projectId: edProject.id,
        editorProjectId: edProject.id,
        pieceId: 'lt-clean-bar',
        variables: { name: 'Coração "Adorador"', role: 'Canção' },
        width: 640,
        height: 360,
        fps: 8,
        durationSec: 2,
      })
      expect(hfRes.error).toBeUndefined()
      const hfData = hfRes.data as { inspection: { nonBlankVerified: boolean; hasAlpha: boolean }; editorAssetId: string | null }
      expect(hfData.inspection).toMatchObject({ nonBlankVerified: true, hasAlpha: true })
      expect(hfData.editorAssetId).toBeTruthy()

      // Canvas 100% vazio/transparente deve reportar nonBlankVerified: false!
      const blankRes = await ext.execute('execute_creative_code', {
        compositionId: 'blank_check_p12',
        projectId: edProject.id,
        engine: 'hyperframes_html',
        title: 'Blank Canvas',
        width: 320,
        height: 180,
        fps: 6,
        durationSec: 0.5,
        transparentBackground: true,
        outputFormat: 'webm_vp9_alpha',
        htmlSource: '<div></div>',
        autoImportToEditor: false,
      })
      expect(blankRes.status).toBe('ok')
      expect((blankRes.data as { inspection: { nonBlankVerified: boolean } }).inspection.nonBlankVerified).toBe(false)
    }
  }, 120_000)

  it('T52 + T53 + T54 + T55: AgenticEditorSessionSupervisor sobrevive à navegação/desmontagem, bloqueia duplicidade, isola múltiplos projetos, pausa/cancela com escopo e faz checkpoint no encerramento', async () => {
    const storeDir = path.join(tempRoot, 'director-sessions-g7')
    const store = new CreativeDirectorSessionStore(storeDir)
    const emittedEvents: Array<{ projectId: string; status: string; revision: number }> = []

    const deferredByProject = new Map<
      string,
      { resolve: (v: { ok: boolean; session: CreativeDirectorSessionSnapshot | null; appliedToProject: boolean; silentSwitchBlocked: boolean; error: string | null }) => void; aborted: boolean }
    >()

    const makeStubCompletedSnapshot = (projectId: string, sessionId: string): CreativeDirectorSessionSnapshot => ({
      sessionId,
      projectId,
      runId: null,
      projectName: `Projeto ${projectId}`,
      artistId: 'artist_1',
      artistName: 'Daniel',
      providerUsed: 'codex',
      modelUsed: 'gpt-6.2-sol',
      autonomyMode: 'autonomous_direction',
      autonomousModeCleanUi: true,
      status: 'completed',
      operationalStage: 'completed',
      startedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
      brief: {
        briefId: 'b1',
        musicName: projectId,
        artistName: 'Daniel',
        visualLanguage: 'Documental',
        emotionalIntent: 'Esperança',
        narrativeStrategy: 'Orgânica',
        editingRhythm: { cadenceDescription: 'Orgânico', targetShotDurationSec: { min: 2, max: 5 }, restraintPreferred: false, avoidMechanicalBeatCutting: true },
        photographicTreatment: {
          lookDescription: 'Quente',
          baseColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
          climaxColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
          bridgeColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
        },
        cutBehavior: '',
        continuityStrategy: '',
        graphicElements: { approach: '', useCustomCodeLab: false, useHyperFramesAlpha: false, typographyMood: 'editorial_minimal', avoidTemplateIds: [] },
        openingStrategy: { kind: 'atmospheric_landscape_slow_burn', description: '' },
        climaxConstruction: { kind: 'parallel_narrative_convergence', description: '' },
        endingStrategy: { kind: 'lingering_visual_silence_fade', description: '' },
        stockMediaNeeds: [],
        flowExpansionOpportunities: [],
        researchPrinciplesApplied: [],
        memoryDifferentiationNotes: [],
      },
      toolkitSnapshot: { discoveredAt: new Date().toISOString(), tools: [], mcps: [], hardwareSummary: '' } as unknown as CreativeDirectorSessionSnapshot['toolkitSnapshot'],
      musicalMap: { durationSec: 12, estimatedBpm: 90, overallEnergyProfile: 'narrative_dynamic', beatCount: 0, downbeatTimesSec: [], breathPauseTimesSec: [], sections: [], dynamicEvents: [], antiMechanicalBeatCutPolicy: '' },
      mediaPackage: { provider: 'codex', mode: 'hybrid_keyframe_and_metadata', clipsCount: 0, sampledKeyframesCount: 0, notes: '' } as unknown as CreativeDirectorSessionSnapshot['mediaPackage'],
      continuity: { analyzedClipsCount: 0, realMediaInspectedCount: 0, continuityScore: 100, issues: [], visualRepetitionRate: 0 },
      memoryDiagnosis: { artistId: 'artist_1', analyzedProductionsCount: 0, identityAnchorsToPreserve: [], repetitionAlerts: [], avoidRepeatingEffects: [], avoidRepeatingTransitions: [], avoidRepeatingTitleTemplates: [], avoidRepeatingOpeningPatterns: [], avoidRepeatingEndingPatterns: [], simplicityPermitted: true, summary: '' },
      researchReferences: [],
      stockProvenance: [],
      expansionJobs: [],
      customCompositions: [],
      montageExperiment: { experimentId: 'm1', executedAt: new Date().toISOString(), winnerVariantId: 'agentic', winnerLabel: 'Agentic', comparisonNotes: [], variants: [] } as unknown as CreativeDirectorSessionSnapshot['montageExperiment'],
      refinementCycles: [],
      qcScorecard: { approved: true, overallScore: 95, criteria: {}, blockers: [], notes: [] } as unknown as CreativeDirectorSessionSnapshot['qcScorecard'],
      creativeDecisions: ['Edição concluída via MCP'],
      improvementsApplied: ['B-roll inserido'],
      selfHealingEvents: [],
      openDirectorPrompt: '',
      finalTimeline: createEmptyTimeline('16:9'),
      addedEditorAssets: [],
    })

    const supervisor = new AgenticEditorSessionSupervisor(
      (req, hooks) =>
        new Promise((resolve) => {
          const entry = { resolve, aborted: false }
          deferredByProject.set(req.projectId, entry)
          hooks.reportStage('editing_timeline', `Editando ${req.projectId} via MCP`, ['timeline_apply_patch'])
          hooks.signal.addEventListener(
            'abort',
            () => {
              entry.aborted = true
              resolve({
                ok: false,
                silentSwitchBlocked: false,
                session: null,
                appliedToProject: false,
                error: 'Aborted by supervisor',
              })
            },
            { once: true },
          )
        }),
      {
        store,
        heartbeatIntervalMs: 500,
        onSessionChanged: (s) => emittedEvents.push({ projectId: s.projectId, status: s.status, revision: s.revision }),
      },
    )

    // T52 & T55: iniciar sessões simultâneas em proj-A e proj-B
    const startA = supervisor.startSession({
      projectId: 'proj-A',
      provider: 'codex',
      autonomyMode: 'autonomous_direction',
      instruction: 'Editar projeto A',
      idempotencyKey: 'idem-A-1',
    })
    const startB = supervisor.startSession({
      projectId: 'proj-B',
      provider: 'claude',
      autonomyMode: 'autonomous_direction',
      instruction: 'Editar projeto B',
      idempotencyKey: 'idem-B-1',
    })
    expect(startA.ok).toBe(true)
    expect(startB.ok).toBe(true)
    expect(startA.session?.status).toBe('running')
    expect(startB.session?.status).toBe('running')

    // T53: tentativa duplicada em proj-A SEM mesmo idempotencyKey é rejeitada com EDITOR_SESSION_ALREADY_ACTIVE
    const dupA = supervisor.startSession({
      projectId: 'proj-A',
      provider: 'codex',
      autonomyMode: 'autonomous_direction',
      instruction: 'Duplicado',
    })
    expect(dupA.ok).toBe(false)
    expect(dupA.errorCode).toBe('EDITOR_SESSION_ALREADY_ACTIVE')
    expect(dupA.session?.sessionId).toBe(startA.session?.sessionId)

    // T53: mesmo idempotencyKey reanexa idempotentemente sem duplicar
    const idemA = supervisor.startSession({
      projectId: 'proj-A',
      provider: 'codex',
      autonomyMode: 'autonomous_direction',
      idempotencyKey: 'idem-A-1',
    })
    expect(idemA.ok).toBe(true)
    expect(idemA.reattached).toBe(true)
    expect(idemA.session?.sessionId).toBe(startA.session?.sessionId)

    // T52: reanexação após "sair do Editor" retorna exatamente o mesmo sessionId + snapshot running persistido em disco
    const reattachedA = supervisor.getSession('proj-A')
    expect(reattachedA?.sessionId).toBe(startA.session?.sessionId)
    expect(reattachedA?.status).toBe('running')
    expect(reattachedA?.revision).toBeGreaterThanOrEqual(2)
    expect(reattachedA?.snapshot?.qcScorecard.defects).toEqual([])
    expect(reattachedA?.snapshot?.mediaPackage.attachedImagePaths).toEqual([])
    expect(reattachedA?.snapshot?.montageExperiment.comparedVariants).toEqual([])
    expect(reattachedA?.snapshot?.toolkitSnapshot.supportedFormats.videoIn).toEqual([])
    expect(store.getLatestSessionForProject('proj-A')?.status).toBe('running')

    // Regressão: JSON legado em disco sem defects/attachedImagePaths/comparedVariants é normalizado automaticamente ao ler
    const legacyBrokenPath = path.join(storeDir, 'proj-legacy-broken.json')
    fs.writeFileSync(
      legacyBrokenPath,
      JSON.stringify({
        sessionId: 'eddir_legacy_1',
        projectId: 'proj-legacy-broken',
        runId: null,
        projectName: 'Legado',
        artistId: 'default_artist',
        artistName: 'Atlas Studio',
        providerUsed: 'claude',
        modelUsed: null,
        autonomyMode: 'autonomous_direction',
        autonomousModeCleanUi: true,
        status: 'failed',
        startedAt: '2026-12-10T12:50:22.777Z',
        completedAt: '2026-12-10T12:51:29.130Z',
        qcScorecard: { approved: false, overallScore: 0, criteria: {}, blockers: [], notes: [] },
        mediaPackage: { provider: 'claude', mode: 'hybrid_keyframe_and_metadata' },
        montageExperiment: { experimentId: 'pending', variants: [] },
        toolkitSnapshot: { discoveredAt: '2026-12-10T12:50:22.777Z', tools: [], mcps: [] },
      }),
      'utf8',
    )
    const repairedLegacy = store.getLatestSessionForProject('proj-legacy-broken')
    expect(repairedLegacy?.qcScorecard.defects).toEqual([])
    expect(repairedLegacy?.mediaPackage.attachedImagePaths).toEqual([])
    expect(repairedLegacy?.montageExperiment.comparedVariants).toEqual([])
    expect(repairedLegacy?.toolkitSnapshot.supportedFormats.videoOut).toEqual([])

    // T55: pausar proj-A cancela/aborta APENAS proj-A; proj-B segue executando e conclui limpo!
    const pauseA = supervisor.pauseSession('proj-A')
    expect(pauseA.ok).toBe(true)
    expect(pauseA.session?.status).toBe('paused')
    expect(deferredByProject.get('proj-A')?.aborted).toBe(true)
    expect(deferredByProject.get('proj-B')?.aborted).toBe(false)
    expect(supervisor.getSession('proj-B')?.status).toBe('running')

    deferredByProject.get('proj-B')!.resolve({
      ok: true,
      silentSwitchBlocked: false,
      appliedToProject: true,
      error: null,
      session: makeStubCompletedSnapshot('proj-B', startB.session!.sessionId),
    })
    const settledB = await supervisor.waitForProjectSettlement('proj-B')
    expect(settledB?.status).toBe('completed')
    expect(settledB?.appliedToProject).toBe(true)

    // T54: retomar proj-A e simular shutdown (before-quit) -> checkpoint honesto em disco
    const resumedA = supervisor.resumeSession('proj-A')
    expect(resumedA.ok).toBe(true)
    expect(resumedA.session?.status).toBe('running')
    const checkpointedCount = supervisor.checkpointActiveSessionsOnShutdown()
    expect(checkpointedCount).toBe(1)
    const diskA = store.getLatestSessionForProject('proj-A')
    expect(diskA?.status).toBe('paused')
    expect(diskA?.interruptedReason).toBe('app_shutdown_checkpointed')

    // T54: simular queda abrupta (arquivo em disco ficou `running`) -> reconciliação de boot marca `paused` sem auto-disparar
    store.saveSession({
      ...diskA!,
      projectId: 'proj-crashed',
      sessionId: 'eddir_crashed_1',
      status: 'running',
      pausedByUser: false,
      interruptedReason: null,
    })
    const freshSupervisor = new AgenticEditorSessionSupervisor(
      async () => {
        throw new Error('Nunca deve auto-disparar no boot!')
      },
      { store },
    )
    const recovered = freshSupervisor.reconcileInterruptedSessionsOnBoot()
    expect(recovered.some((r) => r.projectId === 'proj-crashed' && r.status === 'paused' && r.interruptedReason === 'recovered_after_unexpected_exit')).toBe(true)
    expect(emittedEvents.length).toBeGreaterThan(3)
  })

  it('BUG-P12-01: normalizeTimeline preserva editorialReservationId, genStartSec e genEndSec impedindo duplicação de placeholders ED-XX', async () => {
    const { edProject } = await seedEditorialProduction()
    const proj = editorRepository.getProject(edProject.id)!
    const phBefore = proj.timeline.clips.find((c) => c.id === 'clip-ph-ed01')!
    expect(phBefore.aiSlot?.editorialReservationId).toBe('ED-01')

    const normalized = normalizeTimeline(proj.timeline)
    const phAfter = normalized.clips.find((c) => c.id === 'clip-ph-ed01')!
    expect(phAfter.aiSlot?.editorialReservationId).toBe('ED-01')

    // Re-normalizar repetidamente nunca perde o campo nem duplica clipes
    const normalizedTwice = normalizeTimeline(normalized)
    expect(normalizedTwice.clips.filter((c) => c.assetId === 'placeholder:ED-01')).toHaveLength(1)
    expect(normalizedTwice.clips.find((c) => c.id === 'clip-ph-ed01')?.aiSlot?.editorialReservationId).toBe('ED-01')
  })

  it('BUG-P12-02: buildEditorExportPlan injeta -c:v libvpx-vp9 para WebM VP9 alpha do Creative Code Lab (pasta compositions) mesmo sem creativeMeta', async () => {
    const { edProject, vTrack } = await seedEditorialProduction()
    const proj = editorRepository.getProject(edProject.id)!
    const codeLabAssetId = 'asset-codelab-title-v2'
    const codeLabPath = 'D:\\runtime\\compositions\\seu_filho_vai_voltar_title_v2\\seu_filho_vai_voltar_title_v2.webm'
    const timeline = {
      ...proj.timeline,
      clips: [
        ...proj.timeline.clips.filter((c) => !c.assetId.startsWith('placeholder:')),
        {
          id: 'clip-codelab-overlay-v2',
          trackId: vTrack.id,
          assetId: codeLabAssetId,
          role: 'media' as const,
          start: 0.4,
          inPoint: 0,
          outPoint: 3.0,
          volume: 0,
          muted: true,
          opacity: 1,
          scale: 1,
          fit: 'contain' as const,
          fadeIn: 0,
          fadeOut: 0,
          effects: [],
          transitionOut: null,
          animation: null,
          text: null,
          locked: false,
        },
      ],
    }

    const plan = buildEditorExportPlan({
      timeline,
      assets: {
        [codeLabAssetId]: { path: codeLabPath, kind: 'video', hasAudio: false },
      },
      width: 1280,
      height: 720,
      outputPath: 'D:\\tmp\\preview.mp4',
      videoOnly: true,
    })

    const idx = plan.inputArgs.indexOf(codeLabPath)
    expect(idx).toBeGreaterThan(2)
    // -c:v libvpx-vp9 DEVE preceder -ss/-t/-i para que o FFmpeg decodifique o canal alpha (yuva420p)
    const sliceBeforeInput = plan.inputArgs.slice(Math.max(0, idx - 7), idx)
    expect(sliceBeforeInput).toContain('-c:v')
    expect(sliceBeforeInput).toContain('libvpx-vp9')
  })
})
