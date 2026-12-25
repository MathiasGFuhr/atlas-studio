/**
 * Suíte obrigatória de 40 cenários automatizados — Expansão Cinematográfica Autônoma de B-rolls (Seção 24).
 *
 * - Usa mocks determinísticos exclusivamente para chamadas externas pagas (Google Flow / RunPod) — 0 créditos reais gastos.
 * - Usa SQLite descartável real, FFmpeg empacotado real (`ffmpeg-static`), `UniversalAssetBridgeService` real,
 *   `FlowDispatchGovernor` real, `CinematicMemoryStore` real, `AtlasMcpStdioServer` real e `exportEditorProject` real!
 */

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  auditComplementaryEffectsJustification,
  buildIntelligentReplanPrompt,
  computeExpansionDedupeFingerprint,
  computeTargetBrollExpansionCount,
  extractDirectorBrollExpansionProposals,
  summarizeExpansionSessionOperationalState,
  validateAndEnrichExpansionPrompt,
  validateExpansionLipSyncSafety,
  type CinematicBrollExpansionRequestRecord,
} from '../../../shared/creativeEngine/cinematicExpansion'
import type { ArtistRepetitionDiagnosis, OriginalCinematicDirectionBrief } from '../../../shared/creativeEngine/cinematicMemory'
import type { RichMusicalEditingMap, TimelineVisualContinuityReport } from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import type { FlowProviderCapabilities } from '../../../shared/flowVideo'
import { clipEnd, createEditorId, makeTrack, textAssetId } from '../../../shared/editor/timelineOps'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorAsset,
  type EditorTimeline,
} from '../../../shared/editor/types'
import { initDatabase } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { persistentProductionQueueStore } from '../aiStudio/PersistentProductionQueueStore'
import { AtlasMcpStdioServer } from '../aiStudio/mcp/atlasMcpStdioServer'
import { runFfmpegResult } from '../audio/ffmpeg'
import { createCreativeRuntimeMcpExtension } from '../creativeRuntime/CreativeRuntimeMcpExtension'
import { exportEditorProject } from '../editor/editorExport'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'
import { probeVideo } from '../media/ffmpegVideo'
import { CinematicExpansionOrchestrator, insertApprovedBrollIntoTimeline } from './CinematicExpansionOrchestrator'
import { CinematicExpansionStore } from './CinematicExpansionStore'
import { CinematicMemoryStore } from './CinematicMemoryStore'
import { CreativeMediaExpansionService } from './CreativeMediaExpansionService'
import {
  FlowExpansionQueueBridge,
  type FlowExpansionMediaQcEvaluator,
  type FlowExpansionProviderAdapter,
} from './FlowExpansionQueueBridge'
import { OpenCreativeEngineOrchestrator } from './OpenCreativeEngineOrchestrator'

let tmpRoot = ''
let sampleVideoPath = ''
let sampleVideo2Path = ''
let sampleImagePath = ''
let sampleAudioPath = ''

function buildDefaultCapabilities(overrides?: Partial<FlowProviderCapabilities>): FlowProviderCapabilities {
  return {
    providerId: 'flowpilot',
    connected: true,
    authenticated: true,
    checkedAt: new Date().toISOString(),
    imageGeneration: {
      supported: true,
      models: [{ id: 'Nano Banana Pro', label: 'Nano Banana Pro', credits: 0 }],
    },
    imageToVideo: {
      supported: true,
      models: [
        {
          id: 'Veo 3.1 - Lite [Lower Priority]',
          label: 'Veo 3.1 - Lite [Lower Priority]',
          durations: [5, 8],
          credits: 0,
        },
        {
          id: 'Veo 3.1 - Quality',
          label: 'Veo 3.1 - Quality',
          durations: [8],
          credits: 100,
        },
      ],
    },
    directVideo: {
      supported: true,
      models: [
        {
          id: 'Veo 3.1 - Lite [Lower Priority]',
          label: 'Veo 3.1 - Lite [Lower Priority]',
          durations: [5, 8],
          credits: 0,
        },
        {
          id: 'Veo 3.1 - Quality',
          label: 'Veo 3.1 - Quality',
          durations: [8],
          credits: 100,
        },
      ],
    },
    projects: [],
    credits: { flowBalance: { credits: 500, source: 'mock' } },
    ...overrides,
  } as FlowProviderCapabilities
}

function buildMusicalMap(durationSec = 180): RichMusicalEditingMap {
  return {
    durationSec,
    estimatedBpm: 76,
    overallEnergyProfile: 'narrative_dynamic',
    beatCount: 220,
    downbeatTimesSec: [0, 3.2, 6.4, 9.6],
    breathPauseTimesSec: [12, 48, 96],
    sections: [
      { label: 'Introdução', role: 'intro', startSec: 0, endSec: durationSec * 0.14, avgEnergy: 0.25, peakEnergy: 0.35, recommendedShotSec: { min: 3.5, max: 6 }, editingRationale: 'Estabelecimento' },
      { label: 'Verso 1', role: 'verse', startSec: durationSec * 0.14, endSec: durationSec * 0.34, avgEnergy: 0.42, peakEnergy: 0.55, recommendedShotSec: { min: 3, max: 5 }, editingRationale: 'Narrativa' },
      { label: 'Refrão 1', role: 'chorus', startSec: durationSec * 0.34, endSec: durationSec * 0.56, avgEnergy: 0.72, peakEnergy: 0.85, recommendedShotSec: { min: 2.5, max: 4.5 }, editingRationale: 'Expansão emocional' },
      { label: 'Ponte', role: 'bridge', startSec: durationSec * 0.56, endSec: durationSec * 0.74, avgEnergy: 0.58, peakEnergy: 0.76, recommendedShotSec: { min: 3, max: 5 }, editingRationale: 'Virada simbólica' },
      { label: 'Clímax', role: 'climax', startSec: durationSec * 0.74, endSec: durationSec * 0.9, avgEnergy: 0.92, peakEnergy: 1.0, recommendedShotSec: { min: 2, max: 4 }, editingRationale: 'Ápice' },
      { label: 'Encerramento', role: 'outro', startSec: durationSec * 0.9, endSec: durationSec, avgEnergy: 0.28, peakEnergy: 0.4, recommendedShotSec: { min: 4, max: 6 }, editingRationale: 'Contemplação' },
    ],
    dynamicEvents: [],
    antiMechanicalBeatCutPolicy: 'A música guia a narrativa sem cortes mecânicos.',
  }
}

function buildBrief(musicName = 'O Primeiro Choro do Rei'): OriginalCinematicDirectionBrief {
  return {
    briefId: `brief-${Date.now()}`,
    musicName,
    artistName: 'Daniel de Jesus',
    visualLanguage: 'Cinema narrativo natalino intimista com luz de lamparinas e profundidade natural',
    emotionalIntent: 'Reverência noturna evoluindo para esperança luminosa',
    narrativeStrategy: 'Alternar performance vocal protegida com planos narrativos e simbólicos',
    editingRhythm: {
      cadenceDescription: 'Cadência contemplativa com expansão no refrão',
      targetShotDurationSec: { min: 2.8, max: 5.5 },
      restraintPreferred: false,
      avoidMechanicalBeatCutting: true,
    },
    photographicTreatment: {
      lookDescription: 'Lantern warm amber 3800K with deep nocturnal blue shadows',
      baseColorGrade: { exposure: 0.04, contrast: 1.05, saturation: 0.96, temperature: 5200, lookName: 'Lantern Warmth' },
      climaxColorGrade: { exposure: 0.1, contrast: 1.08, saturation: 1.02, temperature: 5000, lookName: 'Dawn Hope' },
      bridgeColorGrade: { exposure: -0.02, contrast: 1.04, saturation: 0.92, temperature: 5600, lookName: 'Night Vigil' },
    },
    cutBehavior: 'Cortes orgânicos motivados pela letra e respiração musical.',
    continuityStrategy: 'Preservar geografia de palco e identidade do artista.',
    graphicElements: {
      approach: 'Tipografia sóbria sem excessos',
      useCustomCodeLab: false,
      useHyperFramesAlpha: false,
      typographyMood: 'editorial_minimal',
      avoidTemplateIds: [],
    },
    openingStrategy: { kind: 'atmospheric_landscape_slow_burn', description: 'Estabelecimento noturno' },
    climaxConstruction: { kind: 'parallel_narrative_convergence', description: 'Convergência narrativa' },
    endingStrategy: { kind: 'lingering_visual_silence_fade', description: 'Encerramento contemplativo' },
    stockMediaNeeds: [],
    flowExpansionOpportunities: ['Pastores sob céu estrelado', 'Luz suave na manjedoura'],
    researchPrinciplesApplied: [],
    memoryDifferentiationNotes: [],
  }
}

function buildContinuity(): TimelineVisualContinuityReport {
  return {
    analyzedClipsCount: 6,
    realMediaInspectedCount: 6,
    continuityScore: 84,
    issues: [],
    visualRepetitionRate: 0.42,
  }
}

function buildMemoryDiagnosis(): ArtistRepetitionDiagnosis {
  return {
    artistId: 'artist-daniel',
    analyzedProductionsCount: 2,
    identityAnchorsToPreserve: ['Preservar tatuagem de cruz no braço esquerdo sem espelhar'],
    repetitionAlerts: [],
    avoidRepeatingEffects: ['white-flash'],
    avoidRepeatingTransitions: ['cross-zoom'],
    avoidRepeatingTitleTemplates: [],
    avoidRepeatingOpeningPatterns: [],
    avoidRepeatingEndingPatterns: [],
    simplicityPermitted: true,
    summary: 'Identidade preservada sem repetição.',
  }
}

function createEditorProjectWithTimeline(opts: {
  name: string
  withManualLockedClip?: boolean
  withCaptions?: boolean
}): { projectId: string; musicProjectId: string; runId: string; vocalClipId: string; manualClipId: string | null; captionClipId: string | null; masterAudioClipId: string } {
  const ch = channelRepository.create({
    name: `Artista ${opts.name}`,
    description: 'Teste',
    channelType: 'music',
  })
  const proj = projectRepository.create({
    name: opts.name,
    description: 'Projeto de teste',
    channelId: ch.id,
    projectType: 'music',
    projectFolderPath: path.join(tmpRoot, `proj_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
  })
  const ep = editorRepository.createProject({
    name: opts.name,
    aspect: '16:9',
    channelId: ch.id,
    musicProjectId: proj.id,
  })
  const vAsset = editorRepository.createAsset({
    projectId: ep.id,
    kind: 'video',
    origin: 'lipsync',
    name: 'V01_lipsync.mp4',
    sourcePath: sampleVideoPath,
    duration: 12,
    width: 640,
    height: 360,
    fps: 24,
    hasAudio: false,
  })
  const aAsset = editorRepository.createAsset({
    projectId: ep.id,
    kind: 'audio',
    origin: 'file',
    name: 'master.wav',
    sourcePath: sampleAudioPath,
    duration: 12,
    width: 0,
    height: 0,
    fps: 0,
    hasAudio: true,
  })

  const captionTrack = makeTrack('text', 'Legendas Sincronizadas')
  const brollTrack = makeTrack('video', 'B-roll Veo (Mudo)')
  brollTrack.muted = true
  const vocalTrack = makeTrack('video', 'Cenas Principais / LipSync (Mudo)')
  vocalTrack.muted = true
  const masterTrack = makeTrack('audio', 'Master WAV Original (Travada)')
  masterTrack.locked = true

  const vocalClipId = createEditorId()
  const masterAudioClipId = createEditorId()
  const manualClipId = opts.withManualLockedClip ? createEditorId() : null
  const captionClipId = opts.withCaptions ? createEditorId() : null

  const timeline: EditorTimeline = {
    aspect: '16:9',
    fps: 24,
    tracks: [captionTrack, brollTrack, vocalTrack, masterTrack],
    clips: [
      {
        id: vocalClipId,
        assetId: vAsset.id,
        trackId: vocalTrack.id,
        start: 0,
        inPoint: 0.65,
        outPoint: 11.65,
        sourceDuration: 12,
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
          runId: `run_${ep.id}`,
          sceneNumber: 1,
          sceneId: 'V01',
          sceneKind: 'vocal',
          slotStatus: 'qc_approved',
          mediaOrigin: 'lipsync_vocal',
          sceneAssetId: null,
          sceneAssetVersion: 1,
          syncOffsetSec: 0.65,
          plannedStartSec: 0,
          plannedEndSec: 11,
          aiBaselineFingerprint: 'fp-v01',
        },
      },
      {
        id: masterAudioClipId,
        assetId: aAsset.id,
        trackId: masterTrack.id,
        start: 0,
        inPoint: 0,
        outPoint: 11,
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
        role: 'media',
        effectId: null,
        text: null,
        locked: true,
      },
      ...(manualClipId
        ? [
            {
              id: manualClipId,
              assetId: vAsset.id,
              trackId: brollTrack.id,
              start: 1.5,
              inPoint: 0,
              outPoint: 4.5,
              sourceDuration: 12,
              volume: 0,
              muted: true,
              fit: 'cover' as const,
              scale: 1.05,
              opacity: 1,
              fadeIn: 0,
              fadeOut: 0,
              effects: [],
              animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
              role: 'media' as const,
              effectId: null,
              text: null,
              locked: true,
              aiSlot: {
                runId: `run_${ep.id}`,
                sceneNumber: 2,
                sceneId: 'B_MANUAL',
                sceneKind: 'broll' as const,
                slotStatus: 'manually_edited' as const,
                mediaOrigin: 'manual_import' as const,
                sceneAssetId: null,
                sceneAssetVersion: 1,
                syncOffsetSec: 0,
                plannedStartSec: 1.5,
                plannedEndSec: 6.0,
                aiBaselineFingerprint: 'fp-manual',
                manuallyLockedVersion: true,
              },
            },
          ]
        : []),
      ...(captionClipId
        ? [
            {
              id: captionClipId,
              assetId: textAssetId('caption'),
              trackId: captionTrack.id,
              start: 2.0,
              inPoint: 0,
              outPoint: 4.2,
              sourceDuration: null,
              volume: 0,
              muted: true,
              fit: 'contain' as const,
              scale: 1,
              opacity: 1,
              fadeIn: 0,
              fadeOut: 0,
              effects: [],
              animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
              role: 'text' as const,
              effectId: null,
              text: {
                templateId: 'lower-third',
                title: 'Na noite calma de Belém',
                subtitle: '',
                motionId: null,
                xPercent: null,
                yPercent: null,
                align: 'center' as const,
                titleStyle: null,
                subtitleStyle: null,
                showPlate: null,
              },
            },
          ]
        : []),
    ],
    watermarks: [],
  }

  editorRepository.updateProject(ep.id, { timeline })
  return {
    projectId: ep.id,
    musicProjectId: proj.id,
    runId: `run_${ep.id}`,
    vocalClipId,
    manualClipId,
    captionClipId,
    masterAudioClipId,
  }
}

function createMockFlowAdapter(opts: {
  capabilities?: FlowProviderCapabilities
  remoteProjects?: Array<{ id: string; title: string; url?: string | null }>
  submitDelayMs?: number
  failDownloadTimes?: number
  transientSubmitFailures?: number
  onImageSubmit?: (req: CinematicBrollExpansionRequestRecord) => void
  onVideoSubmit?: (req: CinematicBrollExpansionRequestRecord, initialFramePath: string | null) => void
  remoteInspectRecoveryMediaId?: string
  remoteInspectRecoveryPrompt?: () => string
  alwaysStillRunningOnPoll?: boolean
  blockUntilRelease?: { promise: Promise<void> }
} = {}): FlowExpansionProviderAdapter & {
  imageCalls: number
  videoCalls: number
  downloadCalls: number
  submittedPrompts: string[]
  submittedFlowProjectIds: Array<string | null>
} {
  let imageCalls = 0
  let videoCalls = 0
  let downloadCalls = 0
  let remainingDownloadFails = opts.failDownloadTimes ?? 0
  let remainingTransientSubmitFails = opts.transientSubmitFailures ?? 0
  const submittedPrompts: string[] = []
  const submittedFlowProjectIds: Array<string | null> = []
  const jobMap = new Map<string, { status: 'queued' | 'running' | 'completed' | 'failed'; flowProjectId: string | null }>()

  const adapter = {
    get imageCalls() {
      return imageCalls
    },
    get videoCalls() {
      return videoCalls
    },
    get downloadCalls() {
      return downloadCalls
    },
    submittedPrompts,
    submittedFlowProjectIds,

    async getCapabilities() {
      return opts.capabilities ?? buildDefaultCapabilities()
    },
    async listFlowProjects() {
      return opts.remoteProjects ?? []
    },
    async inspectRemoteFlowProject(flowProjectId: string) {
      if (opts.remoteInspectRecoveryMediaId) {
        return {
          projectId: flowProjectId,
          reachedEnd: true,
          queued: false,
          gridState: null,
          media: [
            {
              id: opts.remoteInspectRecoveryMediaId,
              mediaId: opts.remoteInspectRecoveryMediaId,
              type: 'video' as const,
              title: 'Recovered expansion broll video',
              prompt: opts.remoteInspectRecoveryPrompt?.() ?? submittedPrompts[0] ?? 'cinematic broll',
            },
          ],
        }
      }
      return { projectId: flowProjectId, reachedEnd: true, queued: false, gridState: null, media: [] }
    },
    async getRemoteJob(remoteJobId: string) {
      if (opts.blockUntilRelease) {
        await opts.blockUntilRelease.promise
      }
      if (opts.alwaysStillRunningOnPoll) {
        return { externalJobId: remoteJobId, status: 'running' as const }
      }
      const rec = jobMap.get(remoteJobId)
      if (!rec) return null
      return {
        externalJobId: remoteJobId,
        status: rec.status,
        flowProjectId: rec.flowProjectId ?? undefined,
        assets:
          rec.status === 'completed'
            ? [{ id: `media_${remoteJobId}`, mimeType: 'video/mp4', metadata: { mediaId: `media_${remoteJobId}` } }]
            : [],
      }
    },
    async submitImageFrame(input: Parameters<FlowExpansionProviderAdapter['submitImageFrame']>[0]) {
      imageCalls += 1
      opts.onImageSubmit?.(input.request)
      fs.mkdirSync(input.outputDir, { recursive: true })
      const dest = path.join(input.outputDir, `frame_${imageCalls}.png`)
      fs.copyFileSync(sampleImagePath, dest)
      return {
        ok: true,
        remoteJobId: `flow-img-${imageCalls}`,
        acceptedAt: new Date().toISOString(),
        outputImagePath: dest,
        submittedToFlow: true,
      }
    },
    async submitBrollVideo(input: Parameters<FlowExpansionProviderAdapter['submitBrollVideo']>[0]) {
      if (opts.submitDelayMs) {
        await new Promise((r) => setTimeout(r, opts.submitDelayMs))
      }
      if (remainingTransientSubmitFails > 0) {
        remainingTransientSubmitFails -= 1
        return {
          ok: false,
          errorCode: 'FLOW_RATE_LIMITED',
          errorMessage: '429 rate limit temporário no Google Flow',
          retryable: true,
          errorCategory: 'rate_limit' as const,
          submittedToFlow: false,
        }
      }
      videoCalls += 1
      submittedPrompts.push(input.videoPrompt)
      submittedFlowProjectIds.push(input.flowProjectId)
      opts.onVideoSubmit?.(input.request, input.initialFramePath)
      const jobId = `flow-vid-${videoCalls}-${Date.now().toString(36)}`
      jobMap.set(jobId, { status: 'completed', flowProjectId: input.flowProjectId })
      return {
        ok: true,
        remoteJobId: jobId,
        acceptedAt: new Date().toISOString(),
        remoteFlowProjectId: input.flowProjectId,
        submittedToFlow: true,
      }
    },
    async downloadCompletedVideo(input: Parameters<FlowExpansionProviderAdapter['downloadCompletedVideo']>[0]) {
      downloadCalls += 1
      if (remainingDownloadFails > 0) {
        remainingDownloadFails -= 1
        return {
          ok: false,
          errorCode: 'FLOW_DOWNLOAD_INTERRUPTED',
          errorMessage: 'Conexão interrompida durante o download do MP4',
          retryable: true,
        }
      }
      fs.mkdirSync(input.outputDir, { recursive: true })
      const dest = path.join(input.outputDir, `broll_${input.request.sceneId}_${downloadCalls}.mp4`)
      fs.copyFileSync(downloadCalls % 2 === 1 ? sampleVideoPath : sampleVideo2Path, dest)
      return {
        ok: true,
        localPath: dest,
        sha256: `sha_${downloadCalls}`,
        remoteMediaId: input.remoteMediaId ?? `media_${input.remoteJob.externalJobId}`,
      }
    },
  }
  return adapter
}

beforeAll(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-broll-exp-40-'))
  process.env.ATLAS_WORKSPACE_ROOT = path.join(tmpRoot, 'workspace')
  await initDatabase(process.env.ATLAS_WORKSPACE_ROOT)

  // Gerar mídia real leve via ffmpeg-static (zero créditos externos, 100% determinístico)
  const fixturesDir = path.join(tmpRoot, 'fixtures')
  fs.mkdirSync(fixturesDir, { recursive: true })
  sampleVideoPath = path.join(fixturesDir, 'sample_motion_1.mp4')
  sampleVideo2Path = path.join(fixturesDir, 'sample_motion_2.mp4')
  sampleImagePath = path.join(fixturesDir, 'sample_ref.png')
  sampleAudioPath = path.join(fixturesDir, 'sample_master.wav')

  await runFfmpegResult([
    '-y', '-hide_banner',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=12',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    sampleVideoPath,
  ], { timeoutMs: 30_000, label: 'fixture video 1' })

  await runFfmpegResult([
    '-y', '-hide_banner',
    '-f', 'lavfi', '-i', 'mandelbrot=size=640x360:rate=24',
    '-t', '5',
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
    sampleVideo2Path,
  ], { timeoutMs: 30_000, label: 'fixture video 2' })

  await runFfmpegResult([
    '-y', '-hide_banner',
    '-f', 'lavfi', '-i', 'testsrc=size=640x360:duration=1',
    '-frames:v', '1',
    sampleImagePath,
  ], { timeoutMs: 20_000, label: 'fixture image' })

  await runFfmpegResult([
    '-y', '-hide_banner',
    '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
    '-ar', '48000', '-ac', '2',
    sampleAudioPath,
  ], { timeoutMs: 20_000, label: 'fixture audio' })
}, 90_000)

afterAll(() => {
  try {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  } catch {
    /* ignore */
  }
})

describe('Atlas Studio — Autonomous Cinematic B-Roll Expansion (40 Mandatory Scenarios)', () => {
  let caseDir = ''

  beforeEach(() => {
    caseDir = fs.mkdtempSync(path.join(tmpRoot, 'case-'))
  })

  it('01. Expansão Flow desativada não dispara nenhuma geração externa', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'Teste 01 Desativado' })
    const adapter = createMockFlowAdapter()
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'Teste 01 Desativado',
      artistId: 'artist-1',
      artistName: 'Artista 1',
      genreOrStyle: 'Gospel acústico',
      providerUsed: 'claude',
      modelUsed: 'claude-sonnet',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(180),
      continuity: buildContinuity(),
      brief: buildBrief('Teste 01 Desativado'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: false,
      quantityMode: 'intelligent',
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      outputRootDir: caseDir,
    })

    expect(session.phase).toBe('completed')
    expect(session.requests).toHaveLength(0)
    expect(adapter.videoCalls).toBe(0)
    expect(adapter.imageCalls).toBe(0)
  })

  it('02. Expansão Flow autorizada executa ponta a ponta (planeja, gera, QC, importa e insere)', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'O Primeiro Choro do Rei' })
    const adapter = createMockFlowAdapter()
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'O Primeiro Choro do Rei',
      artistId: 'artist-daniel',
      artistName: 'Daniel de Jesus',
      genreOrStyle: 'Gospel cinematográfico natalino',
      lyricsSummary: 'Pastores vigiando na noite sob o céu estrelado / O primeiro choro do Rei na manjedoura',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(180),
      continuity: buildContinuity(),
      brief: buildBrief(),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: true,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 2,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: '60daf061-85c9-4ccc-b053-b14a3d4d1afb',
      outputRootDir: caseDir,
      memoryRootDir: path.join(caseDir, 'mem'),
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    expect(settled?.phase).toBe('completed')
    expect(settled?.achievedApprovedCount).toBe(2)
    expect(settled?.importedCount).toBe(2)
    expect(adapter.videoCalls).toBe(2)
    const updatedProj = editorRepository.getProject(ep.projectId)!
    const importedClips = updatedProj.timeline.clips.filter((c) => c.creativeMeta?.origin === 'flow_expansion')
    expect(importedClips).toHaveLength(2)
  })

  it('03. Quantidade inteligente de B-rolls varia conforme a música (jamais número fixo)', () => {
    const shortMinimal = computeTargetBrollExpansionCount({
      mode: 'intelligent',
      songDurationSec: 40,
      sectionsCount: 3,
      existingVocalCount: 3,
      existingInstrumentalCount: 2,
      existingBrollCount: 6,
      provisionalStaticCount: 0,
      visualRepetitionRate: 0.1,
      continuityIssuesCount: 0,
      genreOrStyle: 'Pop minimalista',
    })
    const longNarrative = computeTargetBrollExpansionCount({
      mode: 'intelligent',
      songDurationSec: 260,
      sectionsCount: 8,
      existingVocalCount: 12,
      existingInstrumentalCount: 2,
      existingBrollCount: 1,
      provisionalStaticCount: 4,
      visualRepetitionRate: 0.55,
      continuityIssuesCount: 4,
      genreOrStyle: 'Gospel cinematográfico natalino narrativo',
    })
    const broad = computeTargetBrollExpansionCount({
      mode: 'broad_creative',
      songDurationSec: 260,
      sectionsCount: 8,
      existingVocalCount: 12,
      existingInstrumentalCount: 2,
      existingBrollCount: 1,
      provisionalStaticCount: 4,
      visualRepetitionRate: 0.55,
      continuityIssuesCount: 4,
      genreOrStyle: 'Gospel cinematográfico natalino narrativo',
    })

    expect(longNarrative.targetCount).toBeGreaterThan(shortMinimal.targetCount)
    expect(broad.targetCount).toBeGreaterThan(longNarrative.targetCount)
  })

  it('04. Quantidade personalizada aceita 3..20+ sem teto máximo artificial e relata meta não alcançada honestamente', () => {
    for (const n of [3, 5, 8, 10, 15, 20, 27]) {
      const res = computeTargetBrollExpansionCount({
        mode: 'custom',
        customCount: n,
        songDurationSec: 200,
        sectionsCount: 6,
        existingVocalCount: 6,
        existingInstrumentalCount: 2,
        existingBrollCount: 2,
        provisionalStaticCount: 0,
        visualRepetitionRate: 0.2,
        continuityIssuesCount: 0,
        genreOrStyle: 'Narrativo',
      })
      expect(res.targetCount).toBe(n)
    }
  })

  it('05. Planejamento de cenas narrativas extrai propostas do Diretor IA e bloqueia violações de prompt (360°, canto, letra)', () => {
    const raw = JSON.stringify({
      summary: 'Direção narrativa',
      editorialNotes: ['Criar cenas inéditas'],
      operations: [],
      cinematicBrollExpansions: [
        {
          artisticPurpose: 'Pastores em vigília ao redor da fogueira',
          category: 'narrative',
          creativeRationale: 'Traduz a abertura noturna da letra',
          musicalSection: 'Verso 1',
          suggestedTimestampSec: 18,
          desiredTimelineDurationSec: 4,
          videoPrompt: 'Shepherds gathered quietly around a glowing campfire under the starry Bethlehem hillside, 50mm lens, warm practical firelight, slow dolly glide, photorealistic cinema.',
        },
      ],
    })
    const parsed = extractDirectorBrollExpansionProposals(raw)
    expect(parsed).toHaveLength(1)
    expect(parsed[0]!.category).toBe('narrative')

    const validCheck = validateAndEnrichExpansionPrompt({
      videoPrompt: parsed[0]!.videoPrompt,
      category: 'narrative',
      generationStrategy: 'text_to_video',
    })
    expect(validCheck.valid).toBe(true)

    const badCheck = validateAndEnrichExpansionPrompt({
      videoPrompt: 'Camera orbiting 360 degrees around singer singing lyrics "O primeiro choro" with mirrored tattoo.',
      category: 'narrative',
      generationStrategy: 'text_to_video',
    })
    expect(badCheck.valid).toBe(false)
    expect(badCheck.violations.map((v) => v.code)).toEqual(
      expect.arrayContaining(['FORBIDDEN_360_ORBIT', 'FORBIDDEN_VOCAL_SINGING_IN_BROLL', 'FORBIDDEN_MIRRORED_TATTOO']),
    )
  })

  it('06. Geração direta Text-to-Video (Estratégia A) não gera imagem prévia desnecessária', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T06 Direct T2V' })
    let receivedFrame: string | null = 'unset'
    const adapter = createMockFlowAdapter({
      onVideoSubmit: (_req, frame) => { receivedFrame = frame },
    })
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T06 Direct T2V',
      artistId: 'a6',
      artistName: 'Artista 6',
      genreOrStyle: 'Ambiental',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T06'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      directorProposals: [{
        artisticPurpose: 'Céu estrelado sobre encosta antiga',
        category: 'ambient',
        creativeRationale: 'Atmosfera noturna',
        musicalSection: 'Intro',
        suggestedTimestampSec: 1,
        desiredTimelineDurationSec: 3.5,
        videoPrompt: 'Starry night sky slowly gliding over ancient hillside terraces lit by distant warm oil lamps, 35mm anamorphic lens, subtle slow tilt, natural film grain.',
        requiresIdentityContinuity: false,
      }],
      allowFlowNewImages: true,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-06',
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    expect(settled?.requests[0]?.generationStrategy).toBe('text_to_video')
    expect(adapter.imageCalls).toBe(0)
    expect(adapter.videoCalls).toBe(1)
    expect(receivedFrame).toBeNull()
  })

  it('07. Geração Image-to-Video (Estratégia B) cria frame, inspeciona imagem e anima em vídeo', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T07 I2V New Frame' })
    let receivedFrame: string | null = null
    const remoteProjects: Array<{ id: string; title: string }> = []
    const adapter = createMockFlowAdapter({
      onVideoSubmit: (_req, frame) => { receivedFrame = frame },
      remoteProjects,
    })
    const submitImage = adapter.submitImageFrame
    adapter.submitImageFrame = async (input) => {
      expect(input.flowNewProjectTitle).toBe('Atlas AI Studio — T07 I2V New Frame')
      remoteProjects.push({ id: 'flow-proj-07', title: input.flowNewProjectTitle! })
      return submitImage(input)
    }
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T07 I2V New Frame',
      artistId: 'a7',
      artistName: 'Artista 7',
      genreOrStyle: 'Worship',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T07'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      directorProposals: [{
        artisticPurpose: 'Caminhada contemplativa do cantor sem cantar',
        category: 'non_vocal_performance',
        creativeRationale: 'Continuidade de identidade e figurino',
        musicalSection: 'Ponte',
        suggestedTimestampSec: 3,
        desiredTimelineDurationSec: 3.5,
        videoPrompt: 'Contemplative singer walking silently across stone courtyard in profile, mouth closed, warm lantern light, 50mm lens, slow tracking shot.',
        requiresIdentityContinuity: true,
      }],
      approvedReferencePaths: [],
      allowFlowNewImages: true,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    expect(settled?.requests[0]?.generationStrategy).toBe('image_to_video_new_frame')
    expect(adapter.imageCalls).toBe(1)
    expect(adapter.videoCalls).toBe(1)
    expect(adapter.submittedFlowProjectIds).toEqual(['flow-proj-07'])
    expect(receivedFrame).toBeTruthy()
    expect(fs.existsSync(receivedFrame!)).toBe(true)
  })

  it('08. Reaproveitamento de imagem existente (Estratégia C) economiza créditos de imagem', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T08 Reuse Ref' })
    let receivedFrame: string | null = null
    const adapter = createMockFlowAdapter({
      onVideoSubmit: (_req, frame) => { receivedFrame = frame },
    })
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T08 Reuse Ref',
      artistId: 'a8',
      artistName: 'Artista 8',
      genreOrStyle: 'Worship',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T08'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      directorProposals: [{
        artisticPurpose: 'Plano aberto da banda usando referência aprovada do palco',
        category: 'instrumental',
        creativeRationale: 'Reaproveitar referência já aprovada',
        musicalSection: 'Refrão',
        suggestedTimestampSec: 2,
        desiredTimelineDurationSec: 3,
        videoPrompt: 'Wide atmospheric glide across the approved stage band playing acoustic strings under warm rim lighting, 40mm cinema prime, subtle forward dolly.',
        requiresIdentityContinuity: true,
        requiredReferenceIds: ['ref-stage-01'],
      }],
      approvedReferencePaths: [{ refId: 'ref-stage-01', path: sampleImagePath }],
      allowFlowNewImages: true,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-08',
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    expect(settled?.requests[0]?.generationStrategy).toBe('image_to_video_existing_ref')
    expect(adapter.imageCalls).toBe(0)
    expect(adapter.videoCalls).toBe(1)
    expect(receivedFrame).toBe(sampleImagePath)
  })

  it.each(['vinculado', 'novo', 'confirmação atrasada', 'simultâneo'])('09. Usa um projeto do Flow em todas as cenas (%s)', async (scenario) => {
    const ep = createEditorProjectWithTimeline({ name: 'O Primeiro Choro do Rei' })
    const flowId = ep.projectId
    const title = 'Atlas AI Studio — O Primeiro Choro do Rei'
    const runId = scenario === 'vinculado' ? ep.runId : null
    const bindingKey = runId ?? ep.musicProjectId
    if (runId) {
      persistentProductionQueueStore.upsertFlowProjectBinding({
        runId,
        ownerUserId: 'local_default',
        projectId: ep.musicProjectId,
        flowProjectId: flowId,
        flowProjectTitle: title,
      })
    }
    const remoteProjects: Array<{ id: string; title: string }> = []
    const adapter = createMockFlowAdapter({ remoteProjects })
    const submitVideo = adapter.submitBrollVideo
    const newProjectTitles: string[] = []
    adapter.submitBrollVideo = async (input) => {
      if (input.flowNewProjectTitle) {
        newProjectTitles.push(input.flowNewProjectTitle)
        if (scenario !== 'confirmação atrasada') remoteProjects.push({ id: flowId, title })
      }
      return submitVideo(input)
    }
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'O Primeiro Choro do Rei',
      artistId: 'daniel',
      artistName: 'Daniel de Jesus',
      genreOrStyle: 'Gospel natalino',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(180),
      continuity: buildContinuity(),
      brief: buildBrief(),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 3,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      outputRootDir: caseDir,
      planOnly: scenario === 'simultâneo',
    })

    if (scenario === 'simultâneo') {
      const completed = await Promise.all(session.requests.map((request) => bridge.executeSingleExpansionRequest({
        request,
        ownerUserId: 'local_default',
        flowProjectTitle: session.boundRemoteFlowProjectTitle,
        flowModalityPolicy: 'auto',
        allowFlowNewImages: false,
        outputDir: caseDir,
        onUpdate: () => undefined,
      })))
      expect(completed.map((request) => request.remoteFlowProjectId)).toEqual([flowId, flowId, flowId])
      expect(newProjectTitles).toEqual([title])
      return
    }

    let settled = await orch.waitForSessionSettlement(session.sessionId)
    if (scenario === 'confirmação atrasada') {
      expect(settled?.phase).toBe('paused')
      expect(adapter.submittedFlowProjectIds).toEqual([null])
      expect(persistentProductionQueueStore.getFlowProjectBinding(bindingKey)?.modelConfig.expansionProjectCreationPending).toBe(true)
      remoteProjects.push({ id: flowId, title })
      const reopened = new CinematicExpansionOrchestrator({
        store: new CinematicExpansionStore(path.join(caseDir, 'store')),
        flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 }),
      })
      settled = await reopened.resumeSession({ sessionId: session.sessionId, ownerUserId: 'local_default' }).promise
    }
    expect(settled?.importedCount).toBe(3)
    expect(settled?.boundRemoteFlowProjectId).toBe(flowId)
    expect(adapter.submittedFlowProjectIds).toEqual([runId ? flowId : null, flowId, flowId])
    expect(newProjectTitles).toEqual(runId ? [] : [title])
    expect(persistentProductionQueueStore.getFlowProjectBinding(bindingKey)?.flowProjectId).toBe(flowId)
  })

  it('09b. Disco sem espaço ao criar o projeto do Flow: não envia o vídeo e a próxima tentativa segue normal', async () => {
    const adapter = createMockFlowAdapter({ remoteProjects: [] })
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const prepare = () => (bridge as unknown as {
      prepareExpansionProject: (input: unknown, runKey: string) => Promise<{ flowProjectId: string | null } | null>
    }).prepareExpansionProject(
      { request: { productionId: 'prod-disco-cheio' }, ownerUserId: 'local_default', flowProjectTitle: 'Clipe Disco Cheio' },
      'prod-disco-cheio',
    )
    // Falha na escrita do arquivo do banco, como num disco cheio.
    const write = vi.spyOn(fs, 'writeSync').mockImplementation(() => { throw new Error('ENOSPC: no space left on device') })
    try {
      await expect(prepare()).rejects.toThrow('ENOSPC')
    } finally {
      write.mockRestore()
    }
    expect(await prepare()).toMatchObject({ flowProjectId: null, flowNewProjectTitle: 'Clipe Disco Cheio' })
  })

  it('10. Recuperação de vínculo remoto ausente reconcilia pela lista autenticada do Flow e persiste vínculo', async () => {
    const adapter = createMockFlowAdapter({
      remoteProjects: [
        { id: 'recovered-flow-uuid-999', title: 'Atlas AI Studio — Canção da Esperança', url: 'https://flow.google.com/project/recovered-flow-uuid-999?hl=en' },
      ],
    })
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter })
    const runId = `run_missing_bind_${Date.now()}`
    const resolved = await bridge.resolveOrRecoverRemoteFlowBinding({
      runId,
      productionId: 'prod-10',
      ownerUserId: 'local_default',
      projectName: 'Canção da Esperança',
      allowSafeCreateWhenProvenAbsent: false,
    })

    expect(resolved.ok).toBe(true)
    expect(resolved.flowProjectId).toBe('recovered-flow-uuid-999')
    expect(resolved.recoveredFrom).toBe('remote_project_list')
    const persisted = persistentProductionQueueStore.getFlowProjectBinding(runId)
    expect(persisted?.flowProjectId).toBe('recovered-flow-uuid-999')
  })

  it('11. Geração persistida após reinício sobrevive em disco e recarrega em nova instância', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T11 Persist Restart' })
    const storeDir = path.join(caseDir, 'persisted-store')
    const storeA = new CinematicExpansionStore(storeDir)
    const bridgeA = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: createMockFlowAdapter(), pollIntervalMs: 5 })
    const orchA = new CinematicExpansionOrchestrator({ store: storeA, flowBridge: bridgeA })
    const proj = editorRepository.getProject(ep.projectId)!

    const planned = await orchA.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T11 Persist Restart',
      artistId: 'a11',
      artistName: 'Artista 11',
      genreOrStyle: 'Folk',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(150),
      continuity: buildContinuity(),
      brief: buildBrief('T11'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 2,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-11',
      outputRootDir: caseDir,
      planOnly: true,
    })

    // Marca sessão como já autorizada/em andamento (`awaiting_flow_jobs`) antes da queda simulada;
    // planos assistidos não aprovados (`phase_a_planning`) permanecem bloqueados contra auto-disparo no boot (P12-R09-04).
    storeA.saveSession({ ...planned, phase: 'awaiting_flow_jobs' })

    // Simula reinício do Atlas: nova instância de Store + Orchestrator
    const storeB = new CinematicExpansionStore(storeDir)
    const reloaded = storeB.getSession(planned.sessionId)
    expect(reloaded?.sessionId).toBe(planned.sessionId)
    expect(reloaded?.requests).toHaveLength(2)
    expect(storeB.listResumableSessionsOnBoot().some((s) => s.sessionId === planned.sessionId)).toBe(true)
  })

  it('12. Download interrompido recupera mídia do mesmo job remoto sem re-enfileirar geração', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T12 Download Retry' })
    const adapter = createMockFlowAdapter({ failDownloadTimes: 2 })
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T12 Download Retry',
      artistId: 'a12',
      artistName: 'Artista 12',
      genreOrStyle: 'Gospel',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T12'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-12',
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    expect(settled?.importedCount).toBe(1)
    expect(adapter.videoCalls).toBe(1) // Jamais submeteu uma 2ª geração!
    expect(adapter.downloadCalls).toBe(3) // 2 falhas + 1 sucesso no mesmo job
  })

  it('13. Recuperação sem geração duplicada quando job remoto já existe e aparece na inspeção do projeto Flow', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T13 No Duplicate' })
    const storeDir = path.join(caseDir, 'store13')
    const store = new CinematicExpansionStore(storeDir)
    let plannedPrompt = ''
    const adapter = createMockFlowAdapter({
      remoteInspectRecoveryMediaId: 'remote-media-already-done-13',
      remoteInspectRecoveryPrompt: () => plannedPrompt,
    })
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store, flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const planned = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T13 No Duplicate',
      artistId: 'a13',
      artistName: 'Artista 13',
      genreOrStyle: 'Gospel',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T13'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-13',
      outputRootDir: caseDir,
      planOnly: true,
    })
    plannedPrompt = planned.requests[0]!.videoPrompt

    // Injeta remoteVideoJobId já submetido antes do crash/restart (não está mais na memória do FlowPilot)
    store.updateRequestInSession(planned.sessionId, planned.requests[0]!.expansionId, (r) => ({
      ...r,
      status: 'generating_video',
      remoteVideoJobId: 'lost-flowpilot-job-13',
      providerAcceptedAt: new Date(Date.now() - 60_000).toISOString(),
    }))

    const resumed = orch.resumeSession({ sessionId: planned.sessionId, outputDir: path.join(caseDir, 'out13') })
    const settled = await resumed.promise
    expect(settled?.importedCount).toBe(1)
    expect(adapter.videoCalls).toBe(0) // Recuperou do projeto remoto sem submeter nenhuma geração duplicada!
  })

  it('14. Falha temporária do Flow (rate limit) recupera automaticamente sem perder a cena', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T14 Transient Rate Limit' })
    const adapter = createMockFlowAdapter({ transientSubmitFailures: 1 })
    const gov = new FlowDispatchGovernor({ cooldownMsByCategory: { rate_limit: 20 } })
    const bridge = new FlowExpansionQueueBridge({ governor: gov, providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T14 Transient Rate Limit',
      artistId: 'a14',
      artistName: 'Artista 14',
      genreOrStyle: 'Folk',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T14'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-14',
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    expect(settled?.importedCount).toBe(1)
    expect(settled?.requests[0]?.attempts.some((a) => a.errorCode === 'FLOW_RATE_LIMITED')).toBe(true)
  })

  it('15. Modalidade indisponível bloqueia honestamente sem improvisar estratégia inválida', async () => {
    const caps = buildDefaultCapabilities({
      imageToVideo: { supported: false, models: [] },
      directVideo: {
        supported: true,
        models: [{ id: 'Veo 3.1 - Lite [Lower Priority]', label: 'Veo Lite', durations: [8], credits: 0 }],
      },
    })
    const adapter = createMockFlowAdapter({ capabilities: caps })
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter })

    const check = await bridge.validateModelAndModalityAgainstAccount({
      selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
      generationStrategy: 'image_to_video_new_frame',
      requiresIdentityContinuity: true,
      hasSuitableExistingReference: false,
      allowFlowNewImages: true,
      flowModalityPolicy: 'auto',
      requestedDurationSec: 8,
    })

    expect(check.allowed).toBe(false)
    expect(check.errorCode).toBe('FLOW_MODALITY_UNAVAILABLE')
  })

  it('16. Ausência de fallback pago silencioso bloqueia modelo pago quando política é free_only', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T16 No Silent Paid Fallback' })
    const adapter = createMockFlowAdapter()
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T16 No Silent Paid Fallback',
      artistId: 'a16',
      artistName: 'Artista 16',
      genreOrStyle: 'Gospel',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T16'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Quality', // Custa 100 créditos!
      flowModalityPolicy: 'free_only',
      explicitFlowProjectId: 'flow-proj-16',
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    expect(adapter.videoCalls).toBe(0)
    expect(settled?.requests[0]?.status).toBe('blocked_policy')
    expect(settled?.requests[0]?.errorMessage).toContain('Fallback pago silencioso bloqueado')
    expect(settled?.shortfallReason).toBeTruthy()
  })

  it('17. QC técnico inconclusivo/erro reavalia a MESMA mídia sem regenerar no Flow', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T17 Tech QC Error' })
    const adapter = createMockFlowAdapter()
    let evalCalls = 0
    const qcEvaluator: FlowExpansionMediaQcEvaluator = {
      async evaluateMedia() {
        evalCalls += 1
        if (evalCalls <= 3) {
          return {
            state: 'evaluator_technical_error',
            evaluatorErrorMessage: 'Timeout transitório do avaliador multimodal',
          }
        }
        return { state: 'approved', issues: [] }
      },
    }
    const bridge = new FlowExpansionQueueBridge({
      governor: new FlowDispatchGovernor(),
      providerAdapter: adapter,
      pollIntervalMs: 5,
    })
    bridge.setVideoQcEvaluator(qcEvaluator)
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T17 Tech QC Error',
      artistId: 'a17',
      artistName: 'Artista 17',
      genreOrStyle: 'Folk',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T17'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-17',
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    expect(settled?.phase).toBe('paused')
    expect(settled?.importedCount).toBe(0)
    const preserved = settled?.requests[0]?.resultingAssets.videoPath
    expect(preserved && fs.existsSync(preserved)).toBe(true)
    expect(evalCalls).toBe(3)
    const resumed = await orch.resumeSession({ sessionId: session.sessionId }).promise
    expect(resumed?.importedCount).toBe(1)
    expect(resumed?.requests[0]?.resultingAssets.videoPath).toBe(preserved)
    expect(evalCalls).toBe(4)
    expect(adapter.videoCalls).toBe(1)
  })

  it('18. Reprovação artística aciona nova estratégia e jamais repete o mesmo prompt falho', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T18 Artistic Replan' })
    const adapter = createMockFlowAdapter()
    let evalCalls = 0
    const qcEvaluator: FlowExpansionMediaQcEvaluator = {
      async evaluateMedia() {
        evalCalls += 1
        if (evalCalls === 1) {
          return {
            state: 'rejected',
            issues: ['Anatomia de mãos instável e flicker na iluminação'],
            replanHint: 'Trocar para plano médio-aberto estável com luz prática contínua.',
          }
        }
        return { state: 'approved', issues: [] }
      },
    }
    const bridge = new FlowExpansionQueueBridge({
      governor: new FlowDispatchGovernor(),
      providerAdapter: adapter,
      qcEvaluator,
      pollIntervalMs: 5,
    })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T18 Artistic Replan',
      artistId: 'a18',
      artistName: 'Artista 18',
      genreOrStyle: 'Narrativo',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T18'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-18',
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    expect(settled?.importedCount).toBe(1)
    expect(adapter.videoCalls).toBe(2)
    expect(adapter.submittedPrompts[1]).not.toBe(adapter.submittedPrompts[0])
    expect(adapter.submittedPrompts[1]).toContain('Revision 2')

    const replanCheck = buildIntelligentReplanPrompt({
      previousVideoPrompt: adapter.submittedPrompts[0]!,
      previousImagePrompt: null,
      attemptNumber: 1,
      qcIssues: ['frozen static frame'],
      generationStrategy: 'text_to_video',
    })
    expect(replanCheck.nextVideoPrompt).not.toBe(adapter.submittedPrompts[0])
  })

  async function runExpansionOnTimelineForInvariant(label: string) {
    const ep = createEditorProjectWithTimeline({
      name: label,
      withManualLockedClip: true,
      withCaptions: true,
    })
    const beforeProj = editorRepository.getProject(ep.projectId)!
    const beforeMaster = structuredClone(beforeProj.timeline.clips.find((c) => c.id === ep.masterAudioClipId)!)
    const beforeVocal = structuredClone(beforeProj.timeline.clips.find((c) => c.id === ep.vocalClipId)!)
    const beforeManual = structuredClone(beforeProj.timeline.clips.find((c) => c.id === ep.manualClipId)!)
    const beforeCaption = structuredClone(beforeProj.timeline.clips.find((c) => c.id === ep.captionClipId)!)

    const adapter = createMockFlowAdapter()
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, `store-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`)), flowBridge: bridge })

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: label,
      artistId: 'a19',
      artistName: 'Artista 19',
      genreOrStyle: 'Gospel',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: beforeProj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(11),
      continuity: buildContinuity(),
      brief: buildBrief(label),
      memoryDiagnosis: buildMemoryDiagnosis(),
      directorProposals: [{
        artisticPurpose: 'Cutaway simbólico sobre trecho com edição manual protegida',
        category: 'symbolic',
        creativeRationale: 'Enriquecer narrativa sem sobrescrever clipe travado',
        musicalSection: 'Verso 1',
        suggestedTimestampSec: 2.0, // Sobrepõe exatamente a janela do clipe manual travado (1.5..6.0)
        desiredTimelineDurationSec: 3.0,
        videoPrompt: 'Golden candlelight flickering on weathered timber table with gentle floating dust motes, 85mm cinema lens, subtle push-in, photorealistic.',
      }],
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: `flow-proj-${label.replace(/\W+/g, '')}`,
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    const afterProj = editorRepository.getProject(ep.projectId)!
    return { ep, settled, beforeMaster, beforeVocal, beforeManual, beforeCaption, afterProj }
  }

  it('19. Importação automática na timeline via Universal Asset Bridge incorpora o B-roll aprovado', async () => {
    const res = await runExpansionOnTimelineForInvariant('T19 Auto Import')
    expect(res.settled?.importedCount).toBe(1)
    expect(res.afterProj.timeline.clips.some((c) => c.creativeMeta?.origin === 'flow_expansion')).toBe(true)
  })

  it('20. Preservação integral do áudio master WAV sem corte, deslocamento ou reencodificação', async () => {
    const res = await runExpansionOnTimelineForInvariant('T20 Master WAV')
    const afterMaster = res.afterProj.timeline.clips.find((c) => c.id === res.ep.masterAudioClipId)!
    expect(afterMaster).toEqual(res.beforeMaster)
  })

  it('21. Preservação estrita de syncOffsetSec, inPoint e outPoint em performances vocais', async () => {
    const res = await runExpansionOnTimelineForInvariant('T21 SyncOffset')
    const afterVocal = res.afterProj.timeline.clips.find((c) => c.id === res.ep.vocalClipId)!
    expect(afterVocal.aiSlot?.syncOffsetSec).toBe(res.beforeVocal.aiSlot?.syncOffsetSec)
    expect(afterVocal.inPoint).toBe(res.beforeVocal.inPoint)
    expect(afterVocal.outPoint).toBe(res.beforeVocal.outPoint)
  })

  it('22. Preservação integral de legendas sincronizadas na timeline', async () => {
    const res = await runExpansionOnTimelineForInvariant('T22 Captions')
    const afterCaption = res.afterProj.timeline.clips.find((c) => c.id === res.ep.captionClipId)!
    expect(afterCaption).toEqual(res.beforeCaption)
  })

  it('23. Preservação de edições manuais travadas (B-roll entra em faixa auxiliar não-destrutiva)', async () => {
    const res = await runExpansionOnTimelineForInvariant('T23 Manual Locked')
    const afterManual = res.afterProj.timeline.clips.find((c) => c.id === res.ep.manualClipId)!
    expect(afterManual).toEqual(res.beforeManual)
    expect(res.afterProj.timeline.tracks.some((t) => t.name.includes('Camada Adicional'))).toBe(true)
  })

  it('24. Proteção estrita de LipSync impede classificar B-roll Flow como vocal ou alterar velocidade/áudio', () => {
    const unsafeCheck = validateExpansionLipSyncSafety({
      showsSingerMouthingLyrics: true,
      claimedAsVocalLipsync: true,
      modifiesMasterAudio: true,
      modifiesVocalSyncOffset: true,
      modifiesVocalSpeed: true,
    })
    expect(unsafeCheck.safe).toBe(false)
    expect(unsafeCheck.violations.length).toBe(5)

    const safeCheck = validateExpansionLipSyncSafety({
      showsSingerMouthingLyrics: false,
      claimedAsVocalLipsync: false,
      modifiesMasterAudio: false,
      modifiesVocalSyncOffset: false,
      modifiesVocalSpeed: false,
    })
    expect(safeCheck.safe).toBe(true)
  })

  it('25. Ausência de lacunas visuais (cobertura contínua 0..11s mantida após inserção de B-roll)', async () => {
    const res = await runExpansionOnTimelineForInvariant('T25 Zero Visual Gaps')
    const visualTrackIds = new Set(res.afterProj.timeline.tracks.filter((t) => t.kind === 'video').map((t) => t.id))
    const visualClips = res.afterProj.timeline.clips
      .filter((c) => c.role === 'media' && visualTrackIds.has(c.trackId))
      .sort((a, b) => a.start - b.start)
    let covered = clipEnd(visualClips[0]!)
    for (const c of visualClips.slice(1)) {
      expect(c.start).toBeLessThanOrEqual(covered + 0.05)
      covered = Math.max(covered, clipEnd(c))
    }
    expect(covered).toBeGreaterThanOrEqual(11)
  })

  it('26. Edição continua com geração legada em andamento, sem iniciar sessão duplicada', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T26 Async Phase A' })
    let releaseFlow!: () => void
    const gate = new Promise<void>((resolve) => { releaseFlow = resolve })
    const adapter = createMockFlowAdapter({ blockUntilRelease: { promise: gate } })
    const storeDir = path.join(caseDir, 'store26')
    const store = new CinematicExpansionStore(storeDir)
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const expOrch = new CinematicExpansionOrchestrator({ store, flowBridge: bridge })
    const openEngine = new OpenCreativeEngineOrchestrator({
      cinematicExpansionOrchestrator: expOrch,
      memoryRootDir: path.join(caseDir, 'mem26'),
    })
    const proj = editorRepository.getProject(ep.projectId)!

    // Stage 8 routes new B-roll through the native gallery. Simulate a session
    // already running from the old editor so recovery remains nonblocking.
    const existing = await expOrch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T26 Async Phase A',
      artistId: 'a26',
      artistName: 'Artista 26',
      genreOrStyle: 'Gospel narrativo',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(11),
      continuity: buildContinuity(),
      brief: buildBrief('T26'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      directorProposals: [{
        artisticPurpose: 'Cutaway simbólico',
        category: 'symbolic',
        creativeRationale: 'Enriquecer narrativa preservando os clipes existentes',
        musicalSection: 'Verso 1',
        suggestedTimestampSec: 2.0,
        desiredTimelineDurationSec: 3.0,
        videoPrompt: 'Golden candlelight flickering on a weathered timber table, gentle floating dust, subtle cinema push-in, photorealistic.',
      }],
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-26',
      outputRootDir: caseDir,
    })

    try {
      const snapshot = await openEngine.directProduction({
        projectId: ep.projectId,
        runId: ep.runId,
        projectName: 'T26 Async Phase A',
        artistId: 'a26',
        artistName: 'Artista 26',
        genreOrStyle: 'Gospel narrativo',
        timeline: proj.timeline,
        assets: editorRepository.listAssets(ep.projectId),
        provider: 'manual',
        autonomyMode: 'autonomous_direction',
        workRootDir: path.join(caseDir, 'oce26'),
        boundRemoteFlowProjectId: 'flow-proj-26',
        skipMediaRenderInFastMode: true,
        permissions: {
          allowFlowExpansion: true,
          allowFlowNewImages: false,
          brollExpansionQuantityMode: 'custom',
          brollExpansionCustomCount: 1,
          allowStockFootageSearch: false,
          allowStockDownload: false,
          allowCreativeCodeLab: false,
        },
      })

      expect(snapshot.cinematicExpansionSession?.sessionId).toBe(existing.sessionId)
      expect(snapshot.finalTimeline.clips.some((c) => Boolean(c.colorGrade))).toBe(true)
    } finally {
      releaseFlow()
    }
    const settled = await expOrch.waitForSessionSettlement(existing.sessionId)
    expect(settled?.phase).toBe('completed')
    expect(settled?.importedCount).toBe(1)
    expect(adapter.videoCalls).toBe(1)
    expect(adapter.imageCalls).toBe(0)
  })

  it('27. Retomada de sessão persistida no boot sem manter Claude aberto (Fase B)', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T27 Boot Resume' })
    const proj = editorRepository.getProject(ep.projectId)!
    const store27 = new CinematicExpansionStore(path.join(caseDir, 'store27'))
    const orch27 = new CinematicExpansionOrchestrator({
      store: store27,
      flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: createMockFlowAdapter(), pollIntervalMs: 5 }),
    })
    const p27 = await orch27.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: `${ep.runId}_27`,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T27 Boot Resume',
      artistId: 'a27',
      artistName: 'Artista 27',
      genreOrStyle: 'Folk',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T27'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-27',
      outputRootDir: caseDir,
      planOnly: true,
    })
    // Simula sessão já autorizada interrompida durante espera de jobs no Flow (não um rascunho `phase_a_planning`)
    store27.saveSession({ ...p27, phase: 'awaiting_flow_jobs' })
    const recoveredList = orch27.recoverActiveSessionsOnBoot({ outputBaseDir: path.join(caseDir, 'rec27') })
    expect(recoveredList.some((s) => s.sessionId === p27.sessionId)).toBe(true)
    const settled27 = await orch27.waitForSessionSettlement(p27.sessionId)
    expect(settled27?.phase).toBe('completed')
    expect(settled27?.importedCount).toBe(1)
  })

  async function runSimultaneousExpansionBatch(count: number, prefix: string) {
    const sharedGov = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 3, initialCapacity: 3, maxVideosInFlight: 3 })
    const adapter = createMockFlowAdapter({ submitDelayMs: 5 })
    const bridge = new FlowExpansionQueueBridge({ governor: sharedGov, providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({
      store: new CinematicExpansionStore(path.join(caseDir, `store-multi-${prefix}`)),
      flowBridge: bridge,
    })
    const eps = Array.from({ length: count }, (_, idx) =>
      createEditorProjectWithTimeline({ name: `${prefix} Prod ${idx + 1}` }),
    )
    const sessions = await Promise.all(
      eps.map((ep, idx) => {
        const proj = editorRepository.getProject(ep.projectId)!
        return orch.planAndLaunchExpansion({
          productionId: ep.musicProjectId,
          runId: ep.runId,
          editorProjectId: ep.projectId,
          ownerUserId: 'local_default',
          projectName: `${prefix} Prod ${idx + 1}`,
          artistId: `artist-${prefix}-${idx}`,
          artistName: `Artista ${idx + 1}`,
          genreOrStyle: 'Narrativo',
          providerUsed: 'manual',
          modelUsed: null,
          timeline: proj.timeline,
          assets: editorRepository.listAssets(ep.projectId),
          musicalMap: buildMusicalMap(120),
          continuity: buildContinuity(),
          brief: buildBrief(`${prefix} ${idx + 1}`),
          memoryDiagnosis: buildMemoryDiagnosis(),
          allowFlowNewImages: false,
          allowFlowBrollVideos: true,
          quantityMode: 'custom',
          customCount: 1,
          selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
          explicitFlowProjectId: `flow-remote-${prefix}-${idx}`,
          outputRootDir: path.join(caseDir, `${prefix}_${idx}`),
        })
      }),
    )
    const settled = await Promise.all(sessions.map((s) => orch.waitForSessionSettlement(s.sessionId)))
    expect(settled.every((s) => s?.phase === 'completed' && s.importedCount === 1)).toBe(true)
    const uniqueRemoteProjects = new Set(settled.map((s) => s?.boundRemoteFlowProjectId))
    expect(uniqueRemoteProjects.size).toBe(count)
  }

  it('28. Cinco produções simultâneas compartilham a fila global Flow com isolamento completo', async () => {
    await runSimultaneousExpansionBatch(5, 'P5')
  }, 30_000)

  it('29. Dez produções simultâneas compartilham a fila global Flow com isolamento completo', async () => {
    await runSimultaneousExpansionBatch(10, 'P10')
  }, 45_000)

  it('30. Uma expansão pausada ou pendente não bloqueia outras produções na fila global Flow', async () => {
    const sharedGov = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 1, initialCapacity: 1, maxVideosInFlight: 1 })
    const grantOrder: string[] = []
    const initialLease = await sharedGov.acquire({ runId: 'run-holder', kind: 'video', priority: 'batch', targetKey: 'run-holder:init' })

    const pExpA = sharedGov.acquire({ runId: 'run-exp-A', kind: 'video', priority: 'batch', targetKey: 'run-exp-A:exp:vid:1' }).then((lease) => {
      grantOrder.push('exp-A')
      lease.release({ ok: true })
    })
    const pExpB = sharedGov.acquire({ runId: 'run-exp-B', kind: 'video', priority: 'batch', targetKey: 'run-exp-B:exp:vid:1' }).then((lease) => {
      grantOrder.push('exp-B')
      lease.release({ ok: true })
    })

    sharedGov.pauseRun('run-exp-A')
    initialLease.release({ ok: true })
    await pExpB
    expect(grantOrder[0]).toBe('exp-B')

    sharedGov.resumeRun('run-exp-A')
    await pExpA
    expect(grantOrder[1]).toBe('exp-A')
  })

  it('31. Geração manual tem prioridade estrita sobre expansão automática na fila global Flow', async () => {
    const sharedGov = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 1, initialCapacity: 1, maxVideosInFlight: 1 })
    const grantOrder: string[] = []
    const initialLease = await sharedGov.acquire({ runId: 'run-holder', kind: 'video', priority: 'batch', targetKey: 'run-holder:init' })

    const pExp = sharedGov.acquire({ runId: 'run-exp', kind: 'video', priority: 'batch', targetKey: 'run-exp:exp:vid:1' }).then((lease) => {
      grantOrder.push('expansion-batch')
      lease.release({ ok: true })
    })
    const pManual = sharedGov.acquire({ runId: 'run-manual', kind: 'video', priority: 'manual', targetKey: 'run-manual:user:1' }).then((lease) => {
      grantOrder.push('manual-user')
      lease.release({ ok: true })
    })

    initialLease.release({ ok: true })
    await Promise.all([pManual, pExp])
    expect(grantOrder).toEqual(['manual-user', 'expansion-batch'])
  })

  it('32. Cancelamento seguro interrompe expansão pendente e preserva projeto original sem corrupção', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T32 Safe Cancel' })
    const origClipsLen = editorRepository.getProject(ep.projectId)!.timeline.clips.length
    const store = new CinematicExpansionStore(path.join(caseDir, 'store32'))
    const orch = new CinematicExpansionOrchestrator({
      store,
      flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: createMockFlowAdapter(), pollIntervalMs: 5 }),
    })
    const proj = editorRepository.getProject(ep.projectId)!

    const s1 = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T32 Safe Cancel',
      artistId: 'a32',
      artistName: 'Artista 32',
      genreOrStyle: 'Gospel',
      providerUsed: 'manual',
      modelUsed: null,
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T32'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 2,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-32',
      outputRootDir: caseDir,
      planOnly: true,
    })

    const cancelled = orch.cancelSession(s1.sessionId)
    expect(cancelled?.phase).toBe('cancelled')
    expect(cancelled?.cancelledAt).toBeTruthy()
    expect(cancelled?.requests.every((r) => r.status === 'cancelled')).toBe(true)
    expect(editorRepository.getProject(ep.projectId)!.timeline.clips.length).toBe(origClipsLen)
  })

  it('33. Pausa explícita suspende solicitações com segurança e permite retomada posterior', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T33 Explicit Pause' })
    const store = new CinematicExpansionStore(path.join(caseDir, 'store33'))
    const orch = new CinematicExpansionOrchestrator({
      store,
      flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: createMockFlowAdapter(), pollIntervalMs: 5 }),
    })
    const proj = editorRepository.getProject(ep.projectId)!

    const s1 = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T33 Explicit Pause',
      artistId: 'a33',
      artistName: 'Artista 33',
      genreOrStyle: 'Gospel',
      providerUsed: 'manual',
      modelUsed: null,
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T33'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-33',
      outputRootDir: caseDir,
      planOnly: true,
    })

    const paused = orch.pauseSession(s1.sessionId)
    expect(paused?.phase).toBe('paused')
    expect(paused?.pausedAt).toBeTruthy()
    expect(paused?.requests.every((r) => r.status === 'paused')).toBe(true)

    const resumed = orch.resumeSession({ sessionId: s1.sessionId, outputDir: path.join(caseDir, 'out33') })
    const settled = await resumed.promise
    expect(settled?.phase).toBe('completed')
    expect(settled?.importedCount).toBe(1)
  })

  it('34. Deduplicação de B-rolls elimina propostas idênticas e garante fingerprints únicos', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T34 Dedupe' })
    const store = new CinematicExpansionStore(path.join(caseDir, 'store34'))
    const orch = new CinematicExpansionOrchestrator({
      store,
      flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: createMockFlowAdapter(), pollIntervalMs: 5 }),
    })
    const proj = editorRepository.getProject(ep.projectId)!

    const identicalProposal = {
      artisticPurpose: 'Lanterna iluminando caminho de pedra à noite',
      category: 'symbolic' as const,
      creativeRationale: 'Metáfora de direção',
      musicalSection: 'Ponte',
      suggestedTimestampSec: 4,
      desiredTimelineDurationSec: 3,
      videoPrompt: 'Warm brass oil lantern resting on ancient stone path at dusk with gentle wind stirring dry olive leaves, 50mm cinema lens, subtle forward push-in.',
    }

    const s1 = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T34 Dedupe',
      artistId: 'artist-dedupe-34',
      artistName: 'Artista Dedupe',
      genreOrStyle: 'Narrativo',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T34'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      directorProposals: [identicalProposal, { ...identicalProposal }],
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 2,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-34',
      outputRootDir: caseDir,
      planOnly: true,
    })

    const fps = new Set(s1.requests.map((r) => r.dedupeFingerprint))
    expect(fps.size).toBe(s1.requests.length)
    expect(computeExpansionDedupeFingerprint({
      productionId: ep.musicProjectId,
      category: 'symbolic',
      musicalSection: 'Ponte',
      suggestedTimestampSec: 4,
      artisticPurpose: identicalProposal.artisticPurpose,
      videoPrompt: identicalProposal.videoPrompt,
    })).toBe(s1.requests[0]!.dedupeFingerprint)
  })

  it('35. Registro na Memória Cinematográfica do artista preserva decisões da expansão para futuras obras', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T35 Cinematic Memory' })
    const memDir = path.join(caseDir, 'memory35')
    const orch = new CinematicExpansionOrchestrator({
      store: new CinematicExpansionStore(path.join(caseDir, 'store35')),
      flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: createMockFlowAdapter(), pollIntervalMs: 5 }),
    })
    const proj = editorRepository.getProject(ep.projectId)!

    const s = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T35 Cinematic Memory',
      artistId: 'artist-mem-35',
      artistName: 'Artista Memória',
      genreOrStyle: 'Narrativo',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T35'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-35',
      outputRootDir: caseDir,
      memoryRootDir: memDir,
    })

    await orch.waitForSessionSettlement(s.sessionId)
    const memStore = new CinematicMemoryStore(memDir)
    const artistMem = memStore.getArtistMemory('artist-mem-35')
    expect(artistMem.entries.length).toBeGreaterThanOrEqual(1)
    expect(artistMem.entries[0]!.narrativeStrategy).toContain('Expansões Flow')
  })

  it('36. Inspeção final comparativa via Montage Lab avalia versões com os novos B-rolls', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T36 Montage Lab Review' })
    const orch = new CinematicExpansionOrchestrator({
      store: new CinematicExpansionStore(path.join(caseDir, 'store36')),
      flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: createMockFlowAdapter(), pollIntervalMs: 5 }),
    })
    const proj = editorRepository.getProject(ep.projectId)!

    const s = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T36 Montage Lab Review',
      artistId: 'artist-ml-36',
      artistName: 'Artista Montage Lab',
      genreOrStyle: 'Narrativo',
      providerUsed: 'claude',
      modelUsed: 'claude-opus',
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(120),
      continuity: buildContinuity(),
      brief: buildBrief('T36'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-36',
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(s.sessionId)
    expect(settled?.montageReview).toBeTruthy()
    expect(settled?.montageReview?.comparedAlternatives.length).toBeGreaterThanOrEqual(2)
    expect(settled?.montageReview?.selectedAlternativeId).toBe('alt-balanced-expanded')
  })

  it('37. Exportação final real MP4 inclui os novos B-rolls Flow e preserva o áudio master', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T37 Real Export' })
    const adapter = createMockFlowAdapter()
    const bridge = new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: adapter, pollIntervalMs: 5 })
    const orch = new CinematicExpansionOrchestrator({ store: new CinematicExpansionStore(path.join(caseDir, 'store37')), flowBridge: bridge })
    const proj = editorRepository.getProject(ep.projectId)!

    const session = await orch.planAndLaunchExpansion({
      productionId: ep.musicProjectId,
      runId: ep.runId,
      editorProjectId: ep.projectId,
      ownerUserId: 'local_default',
      projectName: 'T37 Real Export',
      artistId: 'a37',
      artistName: 'Artista 37',
      genreOrStyle: 'Gospel',
      providerUsed: 'manual',
      modelUsed: null,
      timeline: proj.timeline,
      assets: editorRepository.listAssets(ep.projectId),
      musicalMap: buildMusicalMap(11),
      continuity: buildContinuity(),
      brief: buildBrief('T37 Real Export'),
      memoryDiagnosis: buildMemoryDiagnosis(),
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-37',
      outputRootDir: caseDir,
    })

    const settled = await orch.waitForSessionSettlement(session.sessionId)
    expect(settled?.importedCount).toBe(1)

    const outMp4 = path.join(caseDir, 'exported_with_expansion.mp4')
    const exportedPath = await exportEditorProject({
      projectId: ep.projectId,
      outputPath: outMp4,
      resolution: 720,
      format: 'mp4',
      skipSetLastExport: true,
      onProgress: () => {},
    })

    expect(fs.existsSync(exportedPath)).toBe(true)
    const probed = await probeVideo(exportedPath)
    expect(probed.duration).toBeGreaterThanOrEqual(10)
    expect(probed.width).toBeGreaterThan(0)
    expect(probed.hasAudio).toBe(true)
  }, 45_000)

  it('38. Regressão do Editor, ferramentas MCP de expansão e verdade operacional da UI', async () => {
    const ep = createEditorProjectWithTimeline({ name: 'T38 MCP & UI Truth' })
    const store = new CinematicExpansionStore(path.join(caseDir, 'store38'))
    const orch = new CinematicExpansionOrchestrator({
      store,
      flowBridge: new FlowExpansionQueueBridge({ governor: new FlowDispatchGovernor(), providerAdapter: createMockFlowAdapter(), pollIntervalMs: 5 }),
    })
    const mcpExt = createCreativeRuntimeMcpExtension({ expansionOrchestrator: orch })
    const mcpServer = new AtlasMcpStdioServer(undefined, { extensions: [mcpExt] })

    const listRes = await mcpServer.handleMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' })
    const toolNames = ((listRes?.result as { tools: Array<{ name: string }> }).tools ?? []).map((t) => t.name)
    expect(toolNames).toEqual(
      expect.arrayContaining([
        'expansion_plan_cinematic_brolls',
        'expansion_request_flow_broll',
        'expansion_get_session_status',
        'expansion_reconcile_and_import',
        'expansion_control_session',
      ]),
    )

    const planRes = await mcpServer.handleMessage({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'expansion_plan_cinematic_brolls',
        arguments: {
          editorProjectId: ep.projectId,
          quantityMode: 'custom',
          customCount: 2,
          planOnly: true,
        },
      },
    })
    const env = (planRes?.result as { structuredContent: { status: string; data: { session: { sessionId: string; requests: CinematicBrollExpansionRequestRecord[] } } } }).structuredContent
    expect(env.status).toBe('ok')
    expect(env.data.session.requests).toHaveLength(2)

    // Invariante Seção 20: sem providerAcceptedAt/remoteVideoJobId, NEVER contabiliza como "Gerando no Flow"!
    const spoofedSession = {
      ...env.data.session,
      requests: env.data.session.requests.map((r) => ({
        ...r,
        status: 'generating_video' as const,
        providerAcceptedAt: null,
        remoteVideoJobId: null,
        remoteImageJobId: null,
      })),
    }
    const truthSummary = summarizeExpansionSessionOperationalState(spoofedSession as never)
    expect(truthSummary.generatingInFlowCount).toBe(0)
    expect(truthSummary.awaitingGenerationCount).toBe(2)

    // Auditoria de efeitos complementares (Seção 19)
    const proj = editorRepository.getProject(ep.projectId)!
    const fxAudit = auditComplementaryEffectsJustification({
      timeline: proj.timeline,
      flowExpansionAuthorized: true,
      plannedNewBrollsCount: 6,
    })
    expect(fxAudit.excessiveEffectAccumulation).toBe(false)
  })

  it('39. Regressão da fila global Flow (capacidade adaptativa, envelhecimento anti-starvation e cooldown)', async () => {
    const clock = 1000
    const gov = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 3,
      initialCapacity: 1,
      successesToGrow: 2,
      agingStepMs: 1000,
      cooldownMsByCategory: { rate_limit: 5000 },
      now: () => clock,
      setTimer: () => 0,
    })

    const l1 = await gov.acquire({ runId: 'r1', kind: 'image', priority: 'batch', targetKey: 'r1:img:1' })
    l1.release({ ok: true })
    const l2 = await gov.acquire({ runId: 'r2', kind: 'image', priority: 'batch', targetKey: 'r2:img:1' })
    l2.release({ ok: true })
    expect(gov.getCapacity()).toBe(2) // Cresceu após 2 sucessos consecutivos!

    const l3 = await gov.acquire({ runId: 'r3', kind: 'video', priority: 'batch', targetKey: 'r3:vid:1' })
    l3.release({ ok: false, category: 'rate_limit' })
    expect(gov.getCapacity()).toBe(1) // Reduziu em rate limit!
    expect(gov.getSnapshot().providerCooldownUntilMs).toBe(6000)
  })

  it('40. Regressão Multi-GPU ComfyUI preserva LTX-2.3 HQ-A/Original, 1 GPU por produção e teto US$ 1,11/h', async () => {
    const svc = new CreativeMediaExpansionService({
      comfyBridge: {
        async quoteEligibleGpuForRun({ runId }) {
          return {
            hourlyUsd: runId === 'run-expensive' ? 1.49 : 0.79,
            vramGb: 48,
            storageMode: 'network_volume',
          }
        },
        async enqueueWorkflow() {
          return { remoteJobId: 'comfy-ok', outputMediaPath: sampleVideoPath }
        },
      },
    })

    // Verifica preservação integral de LTX-2.3 HQ-A e Original
    const catalog = svc.listComfyWorkflowCatalog()
    expect(catalog.find((w) => w.id === 'ltx-2.3-hq-a')?.isProtectedProductionDefault).toBe(true)
    expect(catalog.find((w) => w.id === 'ltx-2.3-original')?.isProtectedProductionDefault).toBe(true)

    // Teto absoluto US$ 1,11/h bloqueia GPU mais cara
    const overCap = await svc.requestComfyCreativeExpansion(
      {
        requestId: 'c-over',
        runId: 'run-expensive',
        projectId: 'p-exp',
        editorProjectId: 'ep-exp',
        workflowId: 'ltx-2.3-hq-a',
        sourceAssetPath: sampleImagePath,
        targetTimelineStartSec: 0,
        targetDurationSec: 5,
        explicitAuthorizationId: 'auth-1',
        requestedMaxUsdPerHour: 1.11,
        preferExistingStorage: true,
        allowTemporaryFallback: true,
        autoTerminatePodOnFinish: true,
        useAtlasRunpodManagerOnly: true,
        artisticRationale: 'Performance vocal sincronizada',
      },
      { hasActiveAuthorization: true },
    )
    expect(overCap.job.status).toBe('blocked_policy')

    // Duas produções elegíveis abaixo do teto funcionam sem limite artificial global
    const [p1, p2] = await Promise.all([
      svc.requestComfyCreativeExpansion(
        {
          requestId: 'c-1',
          runId: 'run-gpu-1',
          projectId: 'p1',
          editorProjectId: 'ep1',
          workflowId: 'ltx-2.3-hq-a',
          sourceAssetPath: sampleImagePath,
          targetTimelineStartSec: 0,
          targetDurationSec: 5,
          explicitAuthorizationId: 'auth-1',
          requestedMaxUsdPerHour: 1.11,
          preferExistingStorage: true,
          allowTemporaryFallback: true,
          autoTerminatePodOnFinish: true,
          useAtlasRunpodManagerOnly: true,
          artisticRationale: 'Vocal V04',
        },
        { hasActiveAuthorization: true },
      ),
      svc.requestComfyCreativeExpansion(
        {
          requestId: 'c-2',
          runId: 'run-gpu-2',
          projectId: 'p2',
          editorProjectId: 'ep2',
          workflowId: 'ltx-2.3-hq-a',
          sourceAssetPath: sampleImagePath,
          targetTimelineStartSec: 0,
          targetDurationSec: 5,
          explicitAuthorizationId: 'auth-2',
          requestedMaxUsdPerHour: 1.11,
          preferExistingStorage: true,
          allowTemporaryFallback: true,
          autoTerminatePodOnFinish: true,
          useAtlasRunpodManagerOnly: true,
          artisticRationale: 'Vocal V06',
        },
        { hasActiveAuthorization: true },
      ),
    ])
    const [d1, d2] = await Promise.all([p1.completionPromise, p2.completionPromise])
    expect(d1.status).toBe('completed_pending_inspection')
    expect(d2.status).toBe('completed_pending_inspection')
    expect(svc.getActiveRunpodGpuBindingsCount()).toBe(0) // Encerramento automático de GPUs!
  })
})
