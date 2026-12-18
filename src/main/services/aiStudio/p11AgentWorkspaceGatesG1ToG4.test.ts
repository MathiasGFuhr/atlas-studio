import { auditDirectorTemporalReview } from '../../../shared/creativeEngine/directorTemporalReview'
import { bookendMasterDuration } from '../../../shared/creativeEngine/cinematicBookends'
import { resolveAudiovisualFormat } from '../../../shared/creativeEngine/audiovisualFormat'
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
import { runFfmpegResult } from '../audio/ffmpeg'
import { exportEditorProject } from '../editor/editorExport'
import { buildEditorMcpSessionToolPolicy } from '../editor/editorMcpSession'
import { createCreativeRuntimeMcpExtension } from '../creativeRuntime/CreativeRuntimeMcpExtension'
import { OpenCreativeEngineOrchestrator } from '../creativeEngine/OpenCreativeEngineOrchestrator'
import { ProgressiveEditorAssemblyService } from './ProgressiveEditorAssemblyService'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import {
  forwardRpcToCentralBroker,
  startAtlasCentralBroker,
  type RunningCentralBroker,
} from './mcp/atlasCentralBroker'
import { createEmptyTimeline, makeTrack } from '../../../shared/editor/timelineOps'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorClip } from '../../../shared/editor/types'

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

async function makeVideoMp4(destPath: string, durationSec: number, color = '0x2e4a7d') {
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

async function makePngImage(destPath: string) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  await ff([
    '-y',
    '-f',
    'lavfi',
    '-i',
    'color=c=navy:s=640x360:d=0.1',
    '-frames:v',
    '1',
    destPath,
  ])
}

const FIXTURE_RUN_LYRICS = 'Verso um na luz quente\nRefrão sobe o horizonte'

function seedProductionFixture(opts?: {
  owner?: string
  withEditorialReservations?: boolean
  masterDurationSec?: number
}) {
  const owner = opts?.owner ?? 'user_p11'
  const masterDurationSec = opts?.masterDurationSec ?? 16
  const ch = channelRepository.create({
    name: 'Artista P11',
    description: 'Canal de teste P11',
    channelType: 'music',
    color: '#d97706',
  })
  const projectDir = path.join(tempRoot, 'projects', `proj-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)
  fs.mkdirSync(projectDir, { recursive: true })
  const project = projectRepository.create({
    name: 'Clipe Piloto P11',
    description: 'Teste integrado P11 G1-G4',
    projectType: 'music',
    channelId: ch.id,
    projectFolderPath: projectDir,
  })
  const masterPath = path.join(projectDir, '01_Audio', 'master.wav')
  const trackId = `trk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  const nowIso = new Date().toISOString()
  activeDb!
    .prepare(
      `INSERT INTO music_tracks
        (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      trackId,
      project.id,
      ch.id,
      'master.wav',
      masterPath,
      masterPath,
      masterDurationSec,
      'automatico',
      '[]',
      nowIso,
      nowIso,
    )
  const track = musicRepository.saveCaptions(
    trackId,
    [
      { id: 'cap-1', start: 0.5, end: 4.5, text: 'Verso um na luz quente' },
      { id: 'cap-2', start: 9.0, end: 14.5, text: 'Refrão sobe o horizonte' },
    ],
    'pt',
  )!
  const run = aiStudioRepository.createRun({
    ownerUserId: owner,
    projectId: project.id,
    channelId: ch.id,
    trackId: track.id,
    sunoStyle: 'worship acoustic',
    officialLyrics: FIXTURE_RUN_LYRICS,
    userCreativeNotes: 'Estética orgânica com luz quente',
    workspaceFolderPath: projectDir,
    productionConfig: opts?.withEditorialReservations
      ? {
          coverageMap: {
            totalSongDurationSec: masterDurationSec,
            targetPerformanceRatio: 0.5,
            targetBrollRatio: 0.5,
            editorialReservations: [
              {
                resId: 'ED-01',
                startSec: 5.0,
                endSec: 9.0,
                durationSec: 4.0,
                section: 'Ponte instrumental',
                narrativeIntent: 'B-roll atmosférico reservado para o Editor',
                category: 'editorial_deferred',
              },
            ],
          } as never,
        }
      : undefined,
  })
  return { owner, channel: ch, project, projectDir, track, masterPath, run }
}

describe('P11 — Montagem Inicial Fiel (T40) e Agent Workspace Gates G1–G4 (T41–T44)', () => {
  let broker: RunningCentralBroker | null = null

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-p11-gates-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(async () => {
    if (broker) {
      await broker.close()
      broker = null
    }
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  })

  it('[T40/BUG-P11-01] atualiza frame estático travado por lockedByHuman para vídeo LipSync real, materializa placeholders ED-XX sem pontes fabricadas e bloqueia export final', async () => {
    const fix = seedProductionFixture({ withEditorialReservations: true, masterDurationSec: 14 })
    await makeWav(fix.masterPath, 14)
    const framePath = path.join(fix.projectDir, '06_Frames', 'V01_frame_v1.png')
    const videoPath = path.join(fix.projectDir, '07_Videos', 'V01_lipsync_v1.mp4')
    await makePngImage(framePath)
    await makeVideoMp4(videoPath, 6.5)

    aiStudioRepository.saveStoryboardScenes({
      runId: fix.run.id,
      projectId: fix.project.id,
      ownerUserId: fix.owner,
      scenes: [
        {
          sceneNumber: 1,
          sceneId: 'V01',
          sceneKind: 'vocal_lipsync',
          intervalClass: 'vocal_primary',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 5.0,
          genStartSec: 0,
          genEndSec: 6.2,
          syncOffsetSec: 0.65,
          flowPrompt: 'Singer in warm stage light',
          ltxPrompt: 'Subtle singing motion',
          attributes: { sceneId: 'V01', category: 'VOCAL_PERFORMANCE', section: 'Verso 1' },
        },
        {
          sceneNumber: 2,
          sceneId: 'V02',
          sceneKind: 'vocal_lipsync',
          intervalClass: 'vocal_primary',
          requiresLipSync: true,
          editStartSec: 9.0,
          editEndSec: 14.0,
          genStartSec: 8.4,
          genEndSec: 14.0,
          syncOffsetSec: 0.6,
          flowPrompt: 'Singer chorus',
          ltxPrompt: 'Expressive chorus singing',
          attributes: { sceneId: 'V02', category: 'VOCAL_PERFORMANCE', section: 'Refrão' },
        },
      ],
    })

    // Frame V01 com lockedByHuman=true (causa raiz do BUG-P11-01!)
    aiStudioRepository.saveSceneAsset({
      runId: fix.run.id,
      projectId: fix.project.id,
      ownerUserId: fix.owner,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 1,
      localPath: framePath,
      sha256: 'sha-frame-v01-v1',
      fileSize: fs.statSync(framePath).size,
      mimeType: 'image/png',
      provider: 'google_flow',
      width: 640,
      height: 360,
      approvalStatus: 'approved',
      lockedByHuman: true,
    })

    const progressive = new ProgressiveEditorAssemblyService()
    const firstPass = await progressive.reconcileRunTimeline(fix.run.id, fix.owner)
    expect(firstPass.editorProjectId).toBeTruthy()
    const epBefore = editorRepository.getProject(firstPass.editorProjectId!)!
    // Simula estado legado corrompido: frame estático travado manualmente antes da chegada do vídeo
    const legacyTimeline = {
      ...epBefore.timeline,
      clips: epBefore.timeline.clips.map((c) =>
        c.aiSlot?.sceneNumber === 1
          ? {
              ...c,
              locked: true,
              aiSlot: {
                ...c.aiSlot,
                mediaOrigin: 'frame_provisional' as const,
                slotStatus: 'manually_edited' as const,
                manuallyLockedVersion: true,
              },
            }
          : c,
      ),
    }
    editorRepository.updateProject(epBefore.id, { timeline: legacyTimeline })

    // Agora chega o vídeo LipSync real da cena V01
    aiStudioRepository.saveSceneAsset({
      runId: fix.run.id,
      projectId: fix.project.id,
      ownerUserId: fix.owner,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'lipsync_video',
      version: 1,
      localPath: videoPath,
      sha256: 'sha-video-v01-v1',
      fileSize: fs.statSync(videoPath).size,
      mimeType: 'video/mp4',
      provider: 'comfyui_ltx',
      durationSec: 6.5,
      width: 640,
      height: 360,
      fps: 24,
      approvalStatus: 'approved',
    })

    const secondPass = await progressive.reconcileRunTimeline(fix.run.id, fix.owner)
    expect(secondPass.editorProjectId).toBe(epBefore.id)
    const epAfter = editorRepository.getProject(epBefore.id)!
    const assetsAfter = editorRepository.listAssets(epBefore.id)
    const assetById = new Map(assetsAfter.map((a) => [a.id, a]))

    const v01Clip = epAfter.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)
    expect(v01Clip).toBeTruthy()
    expect(v01Clip!.aiSlot?.mediaOrigin).toBe('lipsync_vocal')
    expect(Boolean(v01Clip!.locked)).toBe(false)
    expect(v01Clip!.inPoint).toBeCloseTo(0.65, 2)
    expect(assetById.get(v01Clip!.assetId)?.kind).toBe('video')

    // Reserva editorial ED-01 [5.0–9.0] deve existir como placeholder explícito (sem ponte estática fabricada!)
    const ed01Placeholder = epAfter.timeline.clips.find((c) => c.assetId === 'placeholder:ED-01')
    expect(ed01Placeholder).toBeTruthy()
    expect(ed01Placeholder!.start).toBeCloseTo(5.0, 2)
    expect(ed01Placeholder!.outPoint - ed01Placeholder!.inPoint).toBeCloseTo(4.0, 2)
    const fabricatedBridge = epAfter.timeline.clips.find(
      (c) => c.aiSlot?.sceneId === 'V01' && c.start >= 4.9,
    )
    expect(fabricatedBridge).toBeUndefined()

    // Export final direto bloqueado enquanto existirem placeholders não resolvidos
    await expect(
      exportEditorProject({
        projectId: epAfter.id,
        outputPath: path.join(tempRoot, 'blocked-final.mp4'),
        resolution: '720p',
        format: 'mp4',
        onProgress: () => undefined,
      }),
    ).rejects.toThrow(/EXPORT_BLOCKED_UNRESOLVED_PLACEHOLDERS/i)
  })

  it('[G1/G2] política MCP expõe todas as ferramentas G2/G3/G4, bloqueia traversal em inspect_video e entrega get_timeline sem truncamento em >100 clipes', async () => {
    const policy = buildEditorMcpSessionToolPolicy({
      permissions: { allowFlowExpansion: false, allowStockFootageSearch: true },
      autonomyMode: 'autonomous_direction',
    })
    for (const expectedTool of [
      'get_production_context_manifest',
      'get_editorial_reservations',
      'get_storyboard_and_assets',
      'get_full_lyrics_and_captions',
      'get_timeline',
      'timeline_apply_patch',
      'timeline_list_snapshots',
      'timeline_rollback',
      'extract_frames',
      'create_contact_sheet',
      'render_timeline_proxy',
      'inspect_render',
    ]) {
      expect(policy.allowedTools).toContain(expectedTool)
    }
    expect(policy.allowedTools).not.toContain('runpod_start')
    expect(policy.allowedTools).not.toContain('comfy_generate_lipsync')
    expect(policy.allowedTools).not.toContain('flow_generate_image')

    // Modo assistido bloqueia mutações (timeline_apply_patch e timeline_rollback)
    const assistedPolicy = buildEditorMcpSessionToolPolicy({ autonomyMode: 'assisted' })
    expect(assistedPolicy.allowedTools).not.toContain('timeline_apply_patch')
    expect(assistedPolicy.allowedTools).not.toContain('timeline_rollback')
    expect(assistedPolicy.allowedTools).toContain('get_production_context_manifest')

    // G1: inspect_video bloqueia path traversal / caminho fora das raízes autorizadas
    const ext = createCreativeRuntimeMcpExtension({ runtimeHomeOverride: path.join(tempRoot, 'rt') })
    const traversal = await ext.execute('inspect_video', {
      projectId: 'default',
      videoPath: 'C:\\Windows\\System32\\cmd.exe',
    })
    expect(traversal.status).toBe('fatal_error')
    expect(traversal.error?.code).toMatch(/PATH_/i)

    // G2: timeline com 105 clipes paginada sem truncamento em 80
    const fix = seedProductionFixture({ withEditorialReservations: true, masterDurationSec: 120 })
    const ep = editorRepository.createProject({
      name: 'Timeline 105 Clipes',
      musicProjectId: fix.project.id,
      musicTrackId: fix.track.id,
    })
    const vTrack = makeTrack('video', 'V1 · Principal')
    const clips: EditorClip[] = Array.from({ length: 105 }, (_, idx) => ({
      id: `clip-${idx + 1}`,
      assetId: `placeholder:ED-${idx + 1}`,
      trackId: vTrack.id,
      role: 'media',
      start: idx,
      inPoint: 0,
      outPoint: 1,
      volume: 0,
      muted: true,
      fadeIn: 0,
      fadeOut: 0,
      opacity: 1,
      fit: 'cover',
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      speed: 1,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
    }))
    editorRepository.updateProject(ep.id, {
      timeline: { ...createEmptyTimeline('16:9', 24), tracks: [vTrack], clips },
    })

    const executor = new AtlasToolsExecutor()
    const format = resolveAudiovisualFormat({ instruction: 'Formato: Performance ao ar livre' })
    const manifest = await executor.execute(
      'get_production_context_manifest',
      { projectId: fix.project.id, editorProjectId: ep.id, ownerUserId: fix.owner },
      { authenticatedUserId: fix.owner, authVerified: true, editorDirectionContext: { editorProjectId: ep.id, getAudiovisualFormat: () => format } },
    )
    expect(manifest.status).toBe('ok')
    expect(manifest.data).toMatchObject({
      audiovisualFormat: { source: 'brief', lenses: ['outdoor'] },
      lyricsAndMusic: { lyricsChars: FIXTURE_RUN_LYRICS.length, captionsCount: 2 },
    })
    const unrelated = await executor.execute('get_production_context_manifest', { editorProjectId: ep.id, ownerUserId: fix.owner }, {
      authenticatedUserId: fix.owner, authVerified: true, editorDirectionContext: { editorProjectId: 'another-editor', getAudiovisualFormat: () => format },
    })
    expect(unrelated.data).not.toMatchObject({ audiovisualFormat: { source: 'brief', lenses: ['outdoor'] } })
    expect((manifest.data as { timeline: { clipsCount: number } }).timeline.clipsCount).toBe(105)

    const page1 = await executor.execute(
      'get_timeline',
      { projectId: fix.project.id, editorProjectId: ep.id, offset: 0, limit: 60 },
      { authenticatedUserId: fix.owner, authVerified: true },
    )
    const page2 = await executor.execute(
      'get_timeline',
      { projectId: fix.project.id, editorProjectId: ep.id, offset: 60, limit: 60 },
      { authenticatedUserId: fix.owner, authVerified: true },
    )
    expect(page1.status).toBe('ok')
    expect(page2.status).toBe('ok')
    const p1 = page1.data as { totalClips: number; hasMore: boolean; timeline: { clips: unknown[] } }
    const p2 = page2.data as { hasMore: boolean; timeline: { clips: unknown[] } }
    expect(p1.totalClips).toBe(105)
    expect(p1.timeline.clips.length).toBe(60)
    expect(p1.hasMore).toBe(true)
    expect(p2.timeline.clips.length).toBe(45)
    expect(p2.hasMore).toBe(false)

    const compact = await executor.execute(
      'get_timeline',
      { projectId: fix.project.id, editorProjectId: ep.id, offset: 60, limit: 60, detail: 'compact' },
      { authenticatedUserId: fix.owner, authVerified: true },
    )
    expect(compact.status).toBe('ok')
    expect(compact.data).toMatchObject({ detail: 'compact', totalClips: 105, hasMore: false })
    expect((compact.data as typeof p2).timeline.clips).toHaveLength(45)
    expect(JSON.stringify(compact.data).length).toBeLessThan(JSON.stringify(page2.data).length)

    projectRepository.update(fix.project.id, { songLyrics: ' \n ' })
    const lyricsRes = await executor.execute(
      'get_full_lyrics_and_captions',
      { projectId: fix.project.id, editorProjectId: ep.id, runId: fix.run.id },
      { authenticatedUserId: fix.owner, authVerified: true },
    )
    expect(lyricsRes.status).toBe('ok')
    expect(lyricsRes.data).toMatchObject({ lyrics: FIXTURE_RUN_LYRICS, truncated: false, captionsCount: 2 })

    const registeredLyrics = 'Versão cadastrada pelo artista\nLinha final'
    projectRepository.update(fix.project.id, { songLyrics: registeredLyrics })
    const context = { projectId: fix.project.id, editorProjectId: ep.id, runId: fix.run.id }
    const auth = { authenticatedUserId: fix.owner, authVerified: true }
    const registeredManifest = await executor.execute('get_production_context_manifest', context, auth)
    const registeredLyricsRes = await executor.execute('get_full_lyrics_and_captions', context, auth)
    expect(registeredManifest.status).toBe('ok')
    expect(registeredManifest.data).toMatchObject({
      lyricsAndMusic: { lyricsChars: registeredLyrics.length, captionsCount: 2 },
    })
    expect(registeredLyricsRes.status).toBe('ok')
    expect(registeredLyricsRes.data).toMatchObject({ lyrics: registeredLyrics, captionsCount: 2 })

    const reservationsRes = await executor.execute(
      'get_editorial_reservations',
      { projectId: fix.project.id, editorProjectId: ep.id },
      { authenticatedUserId: fix.owner, authVerified: true },
    )
    expect(reservationsRes.status).toBe('ok')
    expect((reservationsRes.data as { total: number }).total).toBe(1)
  })

  it('[G3/T43/T44] patch NLE transacional, guardiões (Master/Lock/LipSync), conflito otimista, rollback e não-sobrescrita pelo Montage Lab', async () => {
    const fix = seedProductionFixture({ masterDurationSec: 12 })
    await makeWav(fix.masterPath, 12)
    const vPath = path.join(fix.projectDir, '07_Videos', 'V01_lipsync_v1.mp4')
    await makeVideoMp4(vPath, 8)

    const ep = editorRepository.createProject({
      name: 'Projeto G3 T43 T44',
      musicProjectId: fix.project.id,
      musicTrackId: fix.track.id,
    })
    const audioAsset = editorRepository.createAsset({
      projectId: ep.id,
      kind: 'audio',
      origin: 'music',
      name: 'master.wav',
      sourcePath: fix.masterPath,
      duration: 12,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
    })
    const videoAsset = editorRepository.createAsset({
      projectId: ep.id,
      kind: 'video',
      origin: 'file',
      name: 'V01_lipsync_v1.mp4',
      sourcePath: vPath,
      duration: 8,
      width: 640,
      height: 360,
      fps: 24,
      hasAudio: false,
    })

    const vTrack = makeTrack('video', 'V1 · Principal')
    const aTrack = { ...makeTrack('audio', 'Master Áudio'), locked: true }
    const vocalClip: EditorClip = {
      id: 'clip-vocal-1',
      assetId: videoAsset.id,
      trackId: vTrack.id,
      role: 'media',
      start: 2.0,
      inPoint: 0.65,
      outPoint: 6.65,
      volume: 0,
      muted: true,
      fadeIn: 0,
      fadeOut: 0,
      opacity: 1,
      fit: 'cover',
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      speed: 1,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      aiSlot: {
        runId: fix.run.id,
        sceneNumber: 1,
        sceneId: 'V01',
        sceneKind: 'vocal',
        slotStatus: 'qc_approved',
        mediaOrigin: 'lipsync_vocal',
        plannedStartSec: 2.0,
        plannedEndSec: 8.0,
        syncOffsetSec: 0.65,
        sceneAssetVersion: 1,
        manuallyLockedVersion: false,
        sceneAssetId: null,
        aiBaselineFingerprint: 'test-baseline',
      },
    }
    const lockedClip: EditorClip = {
      ...vocalClip,
      id: 'clip-locked-1',
      start: 8.5,
      inPoint: 0,
      outPoint: 3.0,
      locked: true,
      aiSlot: undefined,
    }
    const masterClip: EditorClip = {
      id: 'clip-master-1',
      assetId: audioAsset.id,
      trackId: aTrack.id,
      role: 'media',
      start: 0,
      inPoint: 0,
      outPoint: 12,
      volume: 1,
      muted: false,
      fadeIn: 0,
      fadeOut: 0,
      opacity: 1,
      fit: 'cover',
      scale: 1,
      offsetX: 0,
      offsetY: 0,
      rotation: 0,
      speed: 1,
      locked: true,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
    }
    editorRepository.updateProject(ep.id, {
      timeline: {
        ...createEmptyTimeline('16:9', 24),
        tracks: [vTrack, aTrack],
        clips: [vocalClip, lockedClip, masterClip],
      },
    })

    const executor = new AtlasToolsExecutor()
    const auth = { authenticatedUserId: fix.owner, authVerified: true }
    const v0 = (aiStudioRepository.getEditorTimelineWithVersion(ep.id)!).version

    // Guardião 1: bloqueia exclusão do áudio master
    const delMaster = await executor.execute(
      'timeline_apply_patch',
      {
        requestId: 'req-del-master',
        ownerUserId: fix.owner,
        projectId: fix.project.id,
        editorProjectId: ep.id,
        expectedVersion: v0,
        reason: 'tentativa indevida de deletar master',
        operations: [{ op: 'delete_clip', clipId: 'clip-master-1' }],
      },
      auth,
    )
    expect(delMaster.status).toBe('fatal_error')
    expect(delMaster.error?.message).toMatch(/MASTER_AUDIO_PROTECTED/)

    // Guardião 2: bloqueia destravamento de clipe travado pelo usuário
    const unlockLocked = await executor.execute(
      'timeline_apply_patch',
      {
        requestId: 'req-unlock-locked',
        ownerUserId: fix.owner,
        projectId: fix.project.id,
        editorProjectId: ep.id,
        expectedVersion: v0,
        reason: 'tentativa indevida de destravar',
        operations: [{ op: 'set_clip_lock', clipId: 'clip-locked-1', locked: false }],
      },
      auth,
    )
    expect(unlockLocked.status).toBe('fatal_error')
    expect(unlockLocked.error?.message).toMatch(/LOCKED_CLIP_UNMODIFIABLE/)

    // Guardião 3: bloqueia drift de LipSync (mudar start sem compensar inPoint!)
    const driftAttempt = await executor.execute(
      'timeline_apply_patch',
      {
        requestId: 'req-lipsync-drift',
        ownerUserId: fix.owner,
        projectId: fix.project.id,
        editorProjectId: ep.id,
        expectedVersion: v0,
        reason: 'tentativa de deslocar vocal sem compensar inPoint',
        operations: [{ op: 'move_clip', clipId: 'clip-vocal-1', start: 3.5 }],
      },
      auth,
    )
    expect(driftAttempt.status).toBe('fatal_error')
    expect(driftAttempt.error?.message).toMatch(/LIPSYNC_SYNC_DRIFT_BLOCKED/)

    // Operação válida: trim sincronizado (start 2.0 -> 2.5 e inPoint 0.65 -> 1.15) + colorGrade + fade + texto
    const goodPatch = await executor.execute(
      'timeline_apply_patch',
      {
        requestId: 'req-good-patch-1',
        ownerUserId: fix.owner,
        projectId: fix.project.id,
        editorProjectId: ep.id,
        expectedVersion: v0,
        reason: 'Ajuste fino autoral com cor quente e título',
        operations: [
          { op: 'trim_clip', clipId: 'clip-vocal-1', start: 2.5, inPoint: 1.15, outPoint: 6.15 },
          {
            op: 'set_color_grade',
            clipId: 'clip-vocal-1',
            colorGrade: { exposure: 0.12, contrast: 1.08, temperature: 6200, saturation: 1.06 },
          },
          { op: 'set_fades', clipId: 'clip-vocal-1', fadeIn: 0.35, fadeOut: 0.4 },
          {
            op: 'add_text_overlay',
            title: 'Seu Filho Vai Voltar',
            subtitle: 'Ensaio Autoral',
            start: 0.5,
            durationSec: 3.0,
          },
        ],
      },
      auth,
    )
    expect(goodPatch.status).toBe('ok')
    const patchData = goodPatch.data as { newVersion: number; snapshotId: string }
    expect(patchData.newVersion).toBe(v0 + 1)
    expect(patchData.snapshotId).toBeTruthy()

    // Idempotência com payload diferente deve falhar com IDEMPOTENCY_PAYLOAD_CONFLICT
    const badIdem = await executor.execute(
      'timeline_apply_patch',
      {
        requestId: 'req-good-patch-1',
        ownerUserId: fix.owner,
        projectId: fix.project.id,
        editorProjectId: ep.id,
        expectedVersion: v0,
        reason: 'payload adulterado',
        operations: [{ op: 'set_fades', clipId: 'clip-vocal-1', fadeIn: 0.9 }],
      },
      auth,
    )
    expect(badIdem.status).toBe('conflict')
    expect(badIdem.error?.code).toBe('IDEMPOTENCY_PAYLOAD_CONFLICT')

    // Conflito otimista quando editorRepository.updateProject incrementa timeline_version
    const epNow = editorRepository.getProject(ep.id)!
    editorRepository.updateProject(ep.id, { timeline: epNow.timeline })
    const stalePatch = await executor.execute(
      'timeline_apply_patch',
      {
        requestId: 'req-stale-version',
        ownerUserId: fix.owner,
        projectId: fix.project.id,
        editorProjectId: ep.id,
        expectedVersion: patchData.newVersion,
        reason: 'versão desatualizada',
        operations: [{ op: 'set_fades', clipId: 'clip-vocal-1', fadeIn: 0.2 }],
      },
      auth,
    )
    expect(stalePatch.status).toBe('conflict')
    expect(stalePatch.error?.code).toBe('TIMELINE_VERSION_CONFLICT')

    // T43: Montage Lab NÃO sobrescreve colorGrade / fades / texto do agente quando MCP mutou a timeline
    const orchestrator = new OpenCreativeEngineOrchestrator()
    const currentTimeline = editorRepository.getProject(ep.id)!.timeline
    const currentAssets = editorRepository.listAssets(ep.id)
    const dirSnap = await orchestrator.directProduction({
      projectId: ep.id,
      musicProjectId: fix.project.id,
      runId: fix.run.id,
      ownerUserId: fix.owner,
      projectName: 'Projeto G3 T43',
      artistId: fix.channel.id,
      artistName: 'Artista P11',
      genreOrStyle: 'worship',
      timeline: currentTimeline,
      assets: currentAssets,
      provider: 'codex',
      autonomyMode: 'autonomous_direction',
      userInstruction: 'Preserve minha grade de cor quente e texto autoral.',
      skipMediaRenderInFastMode: true,
      workRootDir: path.join(tempRoot, 'ce-work'),
      memoryRootDir: path.join(tempRoot, 'ce-mem'),
      getLatestTimeline: () => editorRepository.getProject(ep.id)?.timeline ?? null,
      invokeAiProvider: async () => ({
        rawText: 'Edição aplicada diretamente via MCP timeline_apply_patch e verificada.',
        modelUsed: 'gpt-6.2-sol',
        mcpTelemetry: {
          attached: true,
          serverName: 'atlas_editor',
          exposedToolsCount: 12,
          exposedToolsSample: ['timeline_apply_patch'],
          invokedTools: [
            {
              toolName: 'timeline_apply_patch',
              status: 'ok',
              durationMs: 42,
              timestamp: new Date().toISOString(),
            },
          ],
        },
      }),
    })
    expect(dirSnap.agenticTimelineAuthored).toBe(true)
    expect(dirSnap.montageExperiment.winnerVariantId).toBe('agentic_authored')
    const vocalFinal = dirSnap.finalTimeline.clips.find((c) => c.id === 'clip-vocal-1')!
    expect(vocalFinal.colorGrade?.temperature).toBeCloseTo(6200, 1)
    expect(vocalFinal.fadeIn).toBeCloseTo(0.35, 2)
    expect(dirSnap.finalTimeline.clips.some((c) => c.role === 'text')).toBe(true)

    // T44: Rollback restaura versão exata anterior ao patch e persiste após releitura
    const snapshotsRes = await executor.execute(
      'timeline_list_snapshots',
      { projectId: fix.project.id, editorProjectId: ep.id },
      auth,
    )
    expect(snapshotsRes.status).toBe('ok')
    const snaps = (snapshotsRes.data as { snapshots: Array<{ snapshotId: string }> }).snapshots
    expect(snaps.some((s) => s.snapshotId === patchData.snapshotId)).toBe(true)

    const latestVersion = aiStudioRepository.getEditorTimelineWithVersion(ep.id)!.version
    const rbRes = await executor.execute(
      'timeline_rollback',
      {
        requestId: 'req-rollback-1',
        ownerUserId: fix.owner,
        projectId: fix.project.id,
        editorProjectId: ep.id,
        expectedVersion: latestVersion,
        targetSnapshotId: patchData.snapshotId,
        reason: 'Teste de rollback T44',
      },
      auth,
    )
    expect(rbRes.status).toBe('ok')
    const reopened = editorRepository.getProject(ep.id)!
    const vocalReopened = reopened.timeline.clips.find((c) => c.id === 'clip-vocal-1')!
    expect(vocalReopened.start).toBeCloseTo(2.0, 2)
    expect(vocalReopened.inPoint).toBeCloseTo(0.65, 2)
    expect(vocalReopened.colorGrade).toBeUndefined()
    expect(reopened.timeline.clips.some((c) => c.role === 'text')).toBe(false)

    const masterDuration = bookendMasterDuration(reopened.timeline)
    const sourceMaster = reopened.timeline.clips.find((clip) => clip.assetId === audioAsset.id)
    const end = masterDuration - 2
    const authored = await executor.execute('timeline_apply_patch', {
      requestId: 'req-bookends-1', ownerUserId: fix.owner, projectId: fix.project.id, editorProjectId: ep.id,
      expectedVersion: aiStudioRepository.getEditorTimelineWithVersion(ep.id)!.version,
      reason: 'Aplicar abertura cinematográfica em camada independente',
      operations: [{ op: 'apply_cinematic_bookends', plan: {
        identity: 'Identidade editorial da prova',
        opening: { concept: 'Silêncio antes do gesto', rationale: 'Estabelecer o espaço da produção', startSec: 0, endSec: 2 },
        ending: { concept: 'Retenção da cauda musical', rationale: 'Dar tempo à ressonância', startSec: end, endSec: masterDuration },
        layers: [{ part: 'opening', content: { kind: 'artwork', text: 'O primeiro gesto' }, startSec: 0.3, endSec: 1.9,
          x: 19, y: 74, align: 'left', size: 6, color: '#f6e9d1', font: 'georgia', travel: -8 }],
      } }],
    }, auth)
    expect(authored.status).toBe('ok')
    const withSequence = editorRepository.getProject(ep.id)!.timeline
    expect(withSequence.cinematicBookends?.plan.identity).toBe('Identidade editorial da prova')
    expect(withSequence.clips.find((clip) => clip.assetId === audioAsset.id)).toEqual(sourceMaster)
    expect(withSequence.clips.find((clip) => clip.id === withSequence.cinematicBookends?.layerIds[0])?.text?.title).toBe('O primeiro gesto')
  })

  it('[G4/T41/T42] render_timeline_proxy em intervalo arbitrário (>2.5s), inspect_render e extract_frames devolvem blocos mcpImages reais via Broker', async () => {
    const fix = seedProductionFixture({ masterDurationSec: 12 })
    await makeWav(fix.masterPath, 12)
    const vPath = path.join(fix.projectDir, '07_Videos', 'V02_lipsync_v2.mp4')
    await makeVideoMp4(vPath, 12, '0xd97706')

    const ep = editorRepository.createProject({
      name: 'Projeto G4 Visao Real',
      musicProjectId: fix.project.id,
      musicTrackId: fix.track.id,
    })
    const audioAsset = editorRepository.createAsset({
      projectId: ep.id,
      kind: 'audio',
      origin: 'music',
      name: 'master.wav',
      sourcePath: fix.masterPath,
      duration: 12,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
    })
    const videoAsset = editorRepository.createAsset({
      projectId: ep.id,
      kind: 'video',
      origin: 'file',
      name: 'V02_lipsync_v2.mp4',
      sourcePath: vPath,
      duration: 12,
      width: 640,
      height: 360,
      fps: 24,
      hasAudio: false,
    })
    const vTrack = makeTrack('video', 'V1 · Principal')
    const aTrack = { ...makeTrack('audio', 'Master Áudio'), locked: true }
    editorRepository.updateProject(ep.id, {
      timeline: {
        ...createEmptyTimeline('16:9', 24),
        tracks: [vTrack, aTrack],
        clips: [
          {
            id: 'clip-v2',
            assetId: videoAsset.id,
            trackId: vTrack.id,
            role: 'media',
            start: 0,
            inPoint: 0,
            outPoint: 12,
            volume: 0,
            muted: true,
            fadeIn: 0,
            fadeOut: 0,
            opacity: 1,
            fit: 'cover',
            scale: 1,
            offsetX: 0,
            offsetY: 0,
            rotation: 0,
            speed: 1,
            effects: [],
            animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          },
          {
            id: 'clip-a1',
            assetId: audioAsset.id,
            trackId: aTrack.id,
            role: 'media',
            start: 0,
            inPoint: 0,
            outPoint: 12,
            volume: 1,
            muted: false,
            fadeIn: 0,
            fadeOut: 0,
            opacity: 1,
            fit: 'cover',
            scale: 1,
            offsetX: 0,
            offsetY: 0,
            rotation: 0,
            speed: 1,
            locked: true,
            effects: [],
            animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
          },
        ],
      },
    })

    const executor = new AtlasToolsExecutor()
    broker = await startAtlasCentralBroker({
      executor,
      auditLogPath: path.join(tempRoot, 'g4-audit.jsonl'),
    })
    const policy = buildEditorMcpSessionToolPolicy({ autonomyMode: 'autonomous_direction' })
    const session = broker.issueSessionToken(fix.owner, 'p11-g4-test', policy)

    // Render proxy fora da janela legada [0..2.5s]: intervalo [5.0s .. 8.5s]
    const renderRpc = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: session.token,
      request: {
        jsonrpc: '2.0',
        id: 'p11-g4-render',
        method: 'tools/call',
        params: {
          name: 'render_timeline_proxy',
          arguments: {
            projectId: fix.project.id,
            editorProjectId: ep.id,
            rangeStartSec: 5.0,
            rangeEndSec: 8.5,
            width: 640,
            fps: 24,
            includeContactSheet: true,
          },
        },
      },
    })
    expect(renderRpc.error).toBeUndefined()
    const renderResult = renderRpc.result as {
      content: Array<{ type: string; text?: string; data?: string; mimeType?: string }>
      structuredContent?: { status: string; data: Record<string, unknown> }
    }
    const renderEnv = renderResult.structuredContent!
    expect(renderEnv.status).toBe('ok')
    const rData = renderEnv.data as {
      previewPath: string
      rangeStartSec: number
      rangeEndSec: number
      expectedDurationSec: number
      contactSheetPath: string | null
      technicalSignals: { meanVolumeDb: number | null }
    }
    expect(rData.rangeStartSec).toBeCloseTo(5.0, 2)
    expect(rData.rangeEndSec).toBeCloseTo(8.5, 2)
    expect(fs.existsSync(rData.previewPath)).toBe(true)
    expect(fs.statSync(rData.previewPath).size).toBeGreaterThan(2000)
    expect(rData.contactSheetPath && fs.existsSync(rData.contactSheetPath)).toBe(true)
    expect(rData.technicalSignals.meanVolumeDb).not.toBeNull()
    const renderImageBlocks = renderResult.content.filter((c) => c.type === 'image')
    expect(renderImageBlocks.length).toBeGreaterThanOrEqual(1)
    expect(renderImageBlocks[0]!.mimeType).toBe('image/jpeg')
    expect((renderImageBlocks[0]!.data ?? '').length).toBeGreaterThan(100)

    // inspect_render retorna contact sheet + frames reais + telemetria
    const inspectRpc = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: session.token,
      request: {
        jsonrpc: '2.0',
        id: 'p11-g4-inspect',
        method: 'tools/call',
        params: {
          name: 'inspect_render',
          arguments: {
            projectId: fix.project.id,
            editorProjectId: ep.id,
            previewPath: rData.previewPath,
          },
        },
      },
    })
    expect(inspectRpc.error).toBeUndefined()
    const inspectResult = inspectRpc.result as {
      content: Array<{ type: string; mimeType?: string; data?: string }>
      structuredContent?: { status: string }
    }
    expect(inspectResult.structuredContent?.status).toBe('ok')
    expect(inspectResult.content.filter((c) => c.type === 'image').length).toBeGreaterThanOrEqual(1)

    const playbackAudit = () => auditDirectorTemporalReview({
      receipts: broker!.getSessionToolEvents(session.token), editorProjectId: ep.id,
      revision: editorRepository.getProject(ep.id)!.timelineVersion!, durationSec: 12, fps: 24, requireAudio: true,
    })
    expect(playbackAudit()).toMatchObject({ complete: false, coveredRanges: [{ startSec: 5, endSec: 8.5 }] })
    const invoke = (name: string, args: Record<string, unknown>) => forwardRpcToCentralBroker({
      brokerUrl: broker!.url, brokerToken: session.token,
      request: { jsonrpc: '2.0', id: name + '-complete', method: 'tools/call', params: {
        name, arguments: { projectId: fix.project.id, editorProjectId: ep.id, ...args },
      } },
    })
    const entire = await invoke('render_timeline_proxy', { rangeStartSec: 0, rangeEndSec: 12 })
    const entireData = (entire.result as { structuredContent: { status: string; data: { previewPath: string } } }).structuredContent
    expect(entireData.status).toBe('ok')
    const verified = await invoke('inspect_render', { previewPath: entireData.data.previewPath })
    expect((verified.result as { structuredContent: { status: string } }).structuredContent.status).toBe('ok')
    expect(playbackAudit()).toMatchObject({ complete: true, uncoveredRanges: [] })

    // extract_frames em timestamps específicos retorna 2 blocos MCP image reais
    const framesRpc = await forwardRpcToCentralBroker({
      brokerUrl: broker.url,
      brokerToken: session.token,
      request: {
        jsonrpc: '2.0',
        id: 'p11-g4-frames',
        method: 'tools/call',
        params: {
          name: 'extract_frames',
          arguments: {
            projectId: fix.project.id,
            editorProjectId: ep.id,
            previewPath: vPath,
            timesSec: [1.0, 6.0],
            maxWidth: 480,
          },
        },
      },
    })
    expect(framesRpc.error).toBeUndefined()
    const framesResult = framesRpc.result as {
      content: Array<{ type: string; mimeType?: string; data?: string }>
      structuredContent?: { status: string }
    }
    expect(framesResult.structuredContent?.status).toBe('ok')
    expect(framesResult.content.filter((c) => c.type === 'image').length).toBe(2)
  }, 60_000)
})
