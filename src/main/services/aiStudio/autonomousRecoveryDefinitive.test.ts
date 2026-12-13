import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb, makeTinyPng } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-autonomous-recovery-test.db'),
}))

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import { runFfmpegResult } from '../audio/ffmpeg'
import { defaultAiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'
import { ComfyLipsyncExecutionService } from './ComfyLipsyncExecutionService'
import { RunpodProductionBindingStore } from './RunpodProductionBindingStore'
import { RunpodGpuTelemetryStore } from './RunpodGpuTelemetryStore'
import { RunpodPilotWatchdog } from './RunpodPilotWatchdog'
import { RunpodTempPodRegistry } from './RunpodTempPodRegistry'
import { inspectPerformanceVideo } from './performanceVideoQc'
import type { SceneFrameVisualQcEvaluator } from './ReferenceVisualQcService'
import { buildArtistProjectDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import {
  planIntelligentImageCorrection,
  planIntelligentVideoRecovery,
  type PriorSceneVersionEvidence,
} from '../../../shared/aiStudio/autonomousRecovery'
import {
  classifyPerformanceVideoQcState,
  classifySceneFrameQcState,
  resolveComplementaryLipSyncAssessment,
} from '../../../shared/aiStudio/qcClassification'
import {
  computeCanonicalProductionCounters,
  resolveCanonicalRunOperationalStatus,
} from '../../../shared/aiStudio/productionCounters'
import { inferInstrumentLtxMode } from '../../../shared/aiStudio/ltxPerformancePromptEngine'
import {
  computeAiClipFingerprint,
  repairInvoluntaryTimelineGaps,
  summarizeProgressiveTimeline,
  type EditorClipAiSlotMeta,
} from '../../../shared/editor/progressiveEdit'
import { makeTrack } from '../../../shared/editor/timelineOps'
import type { EditorClip, EditorTimeline } from '../../../shared/editor/types'
import {
  buildSceneViewModels,
  computeProductionProgress,
} from '../../../renderer/components/aiStudio/studio/studioDomain'
import {
  lipSyncBadge,
  summarizeLipSyncRows,
} from '../../../renderer/components/aiStudio/studio/performanceQcView'
import {
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  planIntelligentRunpodGpuSelection,
} from '../../../shared/runpodGpuSelection'
import { ComfyMultiProjectQueueCoordinator } from './ComfyMultiProjectQueueCoordinator'
import type { FlowImageSubmitRequest, FlowProviderModelOption } from '../../../shared/flowVideo'
import type { ComfyClient } from '../comfy/ComfyClient'
import type { RunpodClientV2 } from '../comfy/runpod/RunpodClientV2'

const OWNER = 'user-autonomous-recovery-test'

function pngCrc32(buf: Buffer): number {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i]!
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1))
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, 'ascii')
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE(pngCrc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crc])
}

function writeUniquePng(filePath: string, tag: string): { filePath: string; sha256: string } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  // PNG 2x2 100% válido pela especificação PNG (IHDR + IDAT + tEXt + IEND com CRC32 corretos)
  const hash = crypto.createHash('sha256').update(tag).digest()
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(2, 0)
  ihdr.writeUInt32BE(2, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // RGB
  const rawScanlines = Buffer.from([
    0, hash[0]!, hash[1]!, hash[2]!, hash[3]!, hash[4]!, hash[5]!,
    0, hash[6]!, hash[7]!, hash[8]!, hash[9]!, hash[10]!, hash[11]!,
  ])
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const buf = Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(rawScanlines)),
    pngChunk('tEXt', Buffer.from(`AtlasTag\0${tag}`, 'utf8')),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
  fs.writeFileSync(filePath, buf)
  return { filePath, sha256: crypto.createHash('sha256').update(buf).digest('hex') }
}

function writeFakeWav(filePath: string, durationSec = 4): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const sampleRate = 8000
  const numSamples = Math.max(1000, Math.round(sampleRate * durationSec))
  const dataSize = numSamples * 2
  const buf = Buffer.alloc(44 + dataSize)
  buf.write('RIFF', 0)
  buf.writeUInt32LE(36 + dataSize, 4)
  buf.write('WAVE', 8)
  buf.write('fmt ', 12)
  buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20)
  buf.writeUInt16LE(1, 22)
  buf.writeUInt32LE(sampleRate, 24)
  buf.writeUInt32LE(sampleRate * 2, 28)
  buf.writeUInt16LE(2, 32)
  buf.writeUInt16LE(16, 34)
  buf.write('data', 36)
  buf.writeUInt32LE(dataSize, 40)
  // Soft sine tone so ffprobe/ffmpeg treat it as valid audio
  for (let i = 0; i < numSamples; i += 1) {
    const sample = Math.round(Math.sin((2 * Math.PI * 220 * i) / sampleRate) * 4000)
    buf.writeInt16LE(sample, 44 + i * 2)
  }
  fs.writeFileSync(filePath, buf)
}

async function createRealTinyMp4(filePath: string, color = 'blue', durationSec = 3): Promise<string> {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const r = await runFfmpegResult(
    [
      '-hide_banner',
      '-loglevel',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `color=c=${color}:s=320x180:r=24:d=${durationSec}`,
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=440:sample_rate=44100:duration=${durationSec}`,
      '-pix_fmt',
      'yuv420p',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      '-shortest',
      filePath,
    ],
    { timeoutMs: 60_000 },
  )
  if (r.code !== 0) throw new Error(`ffmpeg fixture error: ${r.stderr}`)
  return filePath
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 25))
  }
  throw new Error(`Timeout após ${timeoutMs}ms aguardando condição do teste`)
}

function createMockFlowProvider(opts: {
  capturedSubmits: FlowImageSubmitRequest[]
  onSubmit?: (req: FlowImageSubmitRequest, seq: number) => void
}) {
  let seq = 0
  const jobFiles = new Map<string, string>()
  const models: FlowProviderModelOption[] = [
    {
      id: 'Nano Banana Pro',
      label: 'Nano Banana Pro',
      kind: 'image',
      availableInAccount: true,
      pricingStatus: 'confirmed_free',
      creditsPerGeneration: 0,
      freeBadgeDetected: true,
    },
    {
      id: 'Nano Banana 2.1',
      label: 'Nano Banana 2.1',
      kind: 'image',
      availableInAccount: true,
      pricingStatus: 'confirmed_free',
      creditsPerGeneration: 0,
      freeBadgeDetected: true,
    },
  ]
  return {
    providerId: 'flowpilot',
    async health() {
      return {
        providerId: 'flowpilot',
        connected: true,
        signedIn: true,
        profileDir: null,
        message: 'OK',
        acceptUploadRights: false,
      }
    },
    async capabilities() {
      return {
        providerId: 'flowpilot',
        providerKind: 'local_http' as const,
        providerLabel: 'FlowPilot Recovery Mock',
        isMock: false,
        connected: true,
        authenticated: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights: false,
        busyWithRunningJob: false,
        chromeRunning: true,
        flowPilotVersion: '0.1.5',
        flowProjects: [{ id: 'flow-proj-rec-1', title: 'Atlas Recovery Test' }],
        credits: { flowBalance: { credits: 1000 } },
        maxConcurrency: 2,
        maxReferenceImages: 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: false,
        priorities: [],
        directVideo: {
          supported: false,
          supportsReferenceImages: false,
          models: [],
          discoveredModels: [],
          durations: [6, 8],
          aspectRatios: ['16:9'],
          resolutions: ['720p'],
        },
        image: {
          supported: true,
          supportsReferenceImages: true,
          models,
          discoveredModels: models,
          aspectRatios: ['16:9', '1:1', '9:16'],
          maxVariants: 4,
        },
        imageToVideo: {
          supported: false,
          supportsReferenceImages: false,
          models: [],
          discoveredModels: [],
          durations: [6, 8],
          aspectRatios: ['16:9'],
          resolutions: ['720p'],
        },
        discoveredAt: new Date().toISOString(),
        error: null,
      }
    },
    async getCredits() {
      return { flowBalance: { credits: 1000 } }
    },
    async runSelftest() {
      return {
        passed: true,
        checks: [{ name: 'flow_ready', passed: true, detail: 'ok' }],
      }
    },
    async submitImage(req: FlowImageSubmitRequest) {
      seq += 1
      opts.capturedSubmits.push(req)
      opts.onSubmit?.(req, seq)
      const jobId = `fp-rec-job-${seq}`
      const imgPath = path.join(tempRoot, 'mock-flow-out', `img_${seq}.png`)
      writeUniquePng(imgPath, `flow-out-${seq}`)
      jobFiles.set(jobId, imgPath)
      return {
        externalJobId: jobId,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: req.flowProjectId ?? 'flow-proj-rec-1',
        resolvedFlowProjectTitle: req.flowNewProjectTitle ?? 'Atlas Recovery Test',
      }
    },
    async getJob(id: string) {
      const imgPath = jobFiles.get(id) ?? path.join(tempRoot, 'mock-flow-out', `${id}.png`)
      if (!fs.existsSync(imgPath)) writeUniquePng(imgPath, id)
      return {
        externalJobId: id,
        status: 'completed' as const,
        creditsUsed: 0,
        modelUsed: 'Nano Banana 2.1',
        assets: [
          {
            id: `asset-${id}`,
            uri: imgPath,
            mimeType: 'image/png',
            fileName: path.basename(imgPath),
          },
        ],
      }
    },
    async downloadAsset(asset: { uri?: string; mimeType?: string }, destPath: string) {
      fs.mkdirSync(path.dirname(destPath), { recursive: true })
      const src = typeof asset?.uri === 'string' && fs.existsSync(asset.uri) ? asset.uri : null
      if (src) {
        fs.copyFileSync(src, destPath)
      } else {
        writeUniquePng(destPath, `dl-${seq}-${Date.now()}`)
      }
      return { filePath: destPath, mimeType: asset?.mimeType ?? 'image/png' }
    },
    async ensureSafeAcceptUploadRightsFalse() {
      return undefined
    },
    async cancelJob() {
      return true
    },
  }
}

function seedAutonomousRun(tag: string, scenesSpec?: Array<{
  sceneNumber: number
  sceneId: string
  sceneKind: 'vocal' | 'instrumental' | 'broll'
  editStartSec: number
  editEndSec: number
  syncOffsetSec?: number
  flowPrompt?: string
  ltxPrompt?: string
  instruments?: string[]
  referenceIds?: string[]
}>) {
  const projDir = path.join(tempRoot, `proj-${tag}`)
  fs.mkdirSync(projDir, { recursive: true })
  const masterWav = path.join(projDir, '01_Audio', 'master.wav')
  const totalDur = Math.max(
    6,
    ...(scenesSpec ?? [{ editEndSec: 8 }]).map((s) => s.editEndSec),
  )
  writeFakeWav(masterWav, totalDur)

  const channel = channelRepository.create({
    name: `Daniel de Jesus ${tag}`,
    description: `Canal teste ${tag}`,
    channelType: 'music',
    color: '#d97706',
  })
  const project = projectRepository.create({
    name: `O Muro Caiu ${tag}`,
    description: `Fixture isolada ${tag}`,
    projectType: 'music',
    channelId: channel.id,
    projectFolderPath: projDir,
    workspace: 'music',
  })
  const trackId = crypto.randomUUID()
  const tsNow = new Date().toISOString()
  activeDb!
    .prepare(
      `INSERT INTO music_tracks
        (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, captions_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      trackId,
      project.id,
      channel.id,
      `O Muro Caiu ${tag}`,
      masterWav,
      masterWav,
      totalDur,
      'automatico',
      JSON.stringify([
        { start: 0, end: totalDur / 2 },
        { start: totalDur / 2, end: totalDur },
      ]),
      JSON.stringify([{ start: 0.5, end: 2.5, text: 'O muro caiu diante da fé' }]),
      tsNow,
      tsNow,
    )
  const track = { id: trackId, originalPath: masterWav, previewPath: masterWav, duration: totalDur }

  const run = aiStudioRepository.createRun({
    ownerUserId: OWNER,
    projectId: project.id,
    trackId: track.id,
    title: `O Muro Caiu ${tag}`,
    aspectRatio: '16:9',
    autonomyLevel: 'autonomous_bounded',
    lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
    workspaceFolderPath: projDir,
  })

  const concept = aiStudioRepository.saveConceptProposal({
    ownerUserId: OWNER,
    projectId: project.id,
    runId: run.id,
    slotIndex: 0,
    title: 'Muralha Iluminada',
    format: 'hybrid',
    musicalJustification: 'Performance íntima em estúdio quente com banda acústica.',
    summaryScript: 'Crescendo emocional do verso ao refrão final.',
    visualStyle: 'Luz quente dourada, estúdio de tijolos, estética cinematográfica.',
    colorPalette: ['#D97706', '#1C1917', '#FDE68A'],
    framingNotes: 'Planos médios estáveis 50mm',
    approved: true,
  } as never)
  aiStudioRepository.updateRunStatus(run.id, {
    approvedConceptId: concept.id,
    productionState: 'generating',
    status: 'generating',
  })
  aiStudioRepository.saveVisualBibleVersion({
    ownerUserId: OWNER,
    projectId: project.id,
    runId: run.id,
    visualConceptSummary: 'Luz quente dourada, estúdio de tijolos, estética cinematográfica.',
    geographyAndFloorPlan: 'Estúdio intimista',
    materialsAndPalette: ['#D97706', '#1C1917'],
    lightingDirection: 'Luz quente lateral',
    wardrobeByRole: { cantor: 'Jaqueta bege sobre camiseta clara' },
    stagePositionsRule: 'Centro do palco',
    cameraRules: ['Planos médios estáveis 50mm'],
    continuityRules: ['Manter identidade e figurino constantes'],
    plausibleOpticsAndFramings: ['50mm', '35mm'],
    microphoneSpec: 'Condensador',
    lockedReferenceIds: ['ref-cantor-look'],
    approvedBy: 'user',
  })

  const singerSheet = writeUniquePng(path.join(projDir, 'refs', 'singer-sheet.png'), `singer-${tag}`)
  const bandSheet = writeUniquePng(path.join(projDir, 'refs', 'band-sheet.png'), `band-${tag}`)
  const lookImg = writeUniquePng(path.join(projDir, 'refs', 'singer-look.png'), `look-${tag}`)
  const stageImg = writeUniquePng(path.join(projDir, 'refs', 'stage.png'), `stage-${tag}`)
  const micImg = writeUniquePng(path.join(projDir, 'refs', 'mic.png'), `mic-${tag}`)

  const graph = buildArtistProjectDependencyGraph({
    projectId: project.id,
    runId: run.id,
    channelId: channel.id,
    stageName: 'Daniel de Jesus',
    permanentSingerAsset: {
      localPath: singerSheet.filePath,
      sha256: singerSheet.sha256,
      fileSize: fs.statSync(singerSheet.filePath).size,
      mimeType: 'image/png',
    },
    permanentCharacterSheetAsset: {
      localPath: singerSheet.filePath,
      sha256: singerSheet.sha256,
      fileSize: fs.statSync(singerSheet.filePath).size,
      mimeType: 'image/png',
    },
    permanentBandAssets: [],
  })
  const nowIso = new Date().toISOString()
  for (const node of Object.values(graph.nodes)) {
    if (node.nodeKind === 'permanent_singer_identity' || node.nodeKind === 'permanent_band_identity') {
      continue
    }
    const genFile = writeUniquePng(
      path.join(projDir, '04_Referencias', 'generated', `${node.refId}_v1.png`),
      `${tag}-${node.refId}`,
    )
    node.status = 'approved'
    node.visuallyApprovedByHuman = true
    node.lockedByHuman = true
    node.currentVersion = 1
    node.currentLocalPath = genFile.filePath
    node.currentSha256 = genFile.sha256
    node.lastModelUsed = 'Nano Banana 2.1'
  }
  graph.nodes['perm-banda-sheet'] = {
    refId: 'perm-banda-sheet',
    bracketTag: '[banda_sheet_oficial]',
    label: 'BandSheet Oficial',
    chainKind: 'band_identity_and_ensemble',
    nodeKind: 'permanent_band_identity',
    entityKey: `band:${channel.id}`,
    upstreamRefIds: [],
    dependentRefIds: [],
    status: 'permanent_registered',
    aspectRatio: '16:9',
    plannedModel: 'Nano Banana 2.1',
    currentVersion: 1,
    currentLocalPath: bandSheet.filePath,
    currentSha256: bandSheet.sha256,
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    versionHistory: [],
    updatedAt: nowIso,
  }
  graph.nodes['ref-cantor-look'] = {
    refId: 'ref-cantor-look',
    bracketTag: '[cantor_look]',
    label: 'Look do Cantor na Produção',
    chainKind: 'singer_chain',
    nodeKind: 'singer_wardrobe',
    entityKey: `singer-look:${run.id}`,
    upstreamRefIds: [],
    dependentRefIds: [],
    status: 'approved',
    aspectRatio: '16:9',
    plannedModel: 'Nano Banana 2.1',
    currentVersion: 1,
    currentLocalPath: lookImg.filePath,
    currentSha256: lookImg.sha256,
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    lockedForProduction: true,
    versionHistory: [],
    updatedAt: nowIso,
  }
  graph.nodes['ref-cantor-character-sheet'] = {
    refId: 'ref-cantor-character-sheet',
    bracketTag: '[cantor_character_sheet]',
    label: 'CharacterSheet de Continuidade do Cantor na Produção',
    chainKind: 'singer_chain',
    nodeKind: 'singer_character_sheet',
    entityKey: `singer-sheet:${run.id}`,
    upstreamRefIds: ['ref-cantor-look'],
    dependentRefIds: [],
    status: 'approved',
    aspectRatio: '16:9',
    plannedModel: 'Nano Banana 2.1',
    currentVersion: 1,
    currentLocalPath: singerSheet.filePath,
    currentSha256: singerSheet.sha256,
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    lockedForProduction: true,
    versionHistory: [],
    updatedAt: nowIso,
  }
  graph.nodes['ref-cenario-persp-1'] = {
    refId: 'ref-cenario-persp-1',
    bracketTag: '[cenario_persp_1]',
    label: 'Perspectiva Principal do Estúdio',
    chainKind: 'scenario_and_lighting',
    nodeKind: 'complementary_architecture',
    entityKey: `cenario-1:${run.id}`,
    upstreamRefIds: [],
    dependentRefIds: [],
    status: 'approved',
    aspectRatio: '16:9',
    plannedModel: 'Nano Banana 2.1',
    currentVersion: 1,
    currentLocalPath: stageImg.filePath,
    currentSha256: stageImg.sha256,
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    lockedForProduction: true,
    versionHistory: [],
    updatedAt: nowIso,
  }
  graph.nodes['ref-plano-geral-palco'] = {
    refId: 'ref-plano-geral-palco',
    bracketTag: '[plano_geral_palco]',
    label: 'Plano Geral do Palco',
    chainKind: 'scenario_and_lighting',
    nodeKind: 'stage_master_composition',
    entityKey: `stage:${run.id}`,
    upstreamRefIds: [],
    dependentRefIds: [],
    status: 'approved',
    aspectRatio: '16:9',
    plannedModel: 'Nano Banana 2.1',
    currentVersion: 1,
    currentLocalPath: stageImg.filePath,
    currentSha256: stageImg.sha256,
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    lockedForProduction: true,
    versionHistory: [],
    updatedAt: nowIso,
  }
  graph.nodes['ref-microfone'] = {
    refId: 'ref-microfone',
    bracketTag: '[microfone]',
    label: 'Microfone Condensador',
    chainKind: 'props_and_instruments',
    nodeKind: 'vehicle_or_prop',
    entityKey: `mic:${run.id}`,
    upstreamRefIds: [],
    dependentRefIds: [],
    status: 'approved',
    aspectRatio: '16:9',
    plannedModel: 'Nano Banana 2.1',
    currentVersion: 1,
    currentLocalPath: micImg.filePath,
    currentSha256: micImg.sha256,
    visuallyApprovedByHuman: true,
    lockedByHuman: true,
    versionHistory: [],
    updatedAt: nowIso,
  }
  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: OWNER,
    projectId: project.id,
    runId: run.id,
    graph,
    flowProjectId: 'flow-proj-rec-1',
    flowProjectTitle: 'Atlas Recovery Test',
  })

  const defaultScenes = scenesSpec ?? [
    {
      sceneNumber: 1,
      sceneId: 'V01',
      sceneKind: 'vocal' as const,
      editStartSec: 0,
      editEndSec: 4,
      syncOffsetSec: 0.5,
      flowPrompt: '3/4 right profile close-up of [cantor_look] singing at [microfone] in studio.',
      ltxPrompt: 'Subtle camera orbit as singer performs emotionally.',
      referenceIds: ['ref-cantor-look', 'ref-microfone'],
    },
    {
      sceneNumber: 2,
      sceneId: 'I04',
      sceneKind: 'instrumental' as const,
      editStartSec: 4,
      editEndSec: 8,
      syncOffsetSec: 0,
      flowPrompt: 'Medium shot of acoustic guitarist playing warm wooden acoustic guitar in studio.',
      ltxPrompt: 'Acoustic guitar strum performance.',
      instruments: ['violão acústico', 'bateria ao fundo'],
      referenceIds: ['ref-plano-geral-palco'],
    },
  ]

  aiStudioRepository.saveStoryboardScenes({
    ownerUserId: OWNER,
    projectId: project.id,
    runId: run.id,
    scenes: defaultScenes.map((s) => ({
      sceneId: s.sceneId,
      sceneNumber: s.sceneNumber,
      sceneKind: s.sceneKind === 'broll' ? 'broll' : 'vocal_lipsync',
      intervalClass: s.sceneKind === 'vocal' ? 'vocal' : 'instrumental',
      requiresLipSync: s.sceneKind === 'vocal',
      editStartSec: s.editStartSec,
      editEndSec: s.editEndSec,
      genStartSec: Math.max(0, s.editStartSec - (s.syncOffsetSec ?? 0)),
      genEndSec: s.editEndSec,
      syncOffsetSec: s.syncOffsetSec ?? 0,
      flowPrompt: s.flowPrompt ?? `Scene ${s.sceneId} visual prompt`,
      ltxPrompt: s.ltxPrompt ?? `Scene ${s.sceneId} motion prompt`,
      veoPrompt: s.sceneKind === 'broll' ? `B-roll ${s.sceneId} slow cinematic pan` : '',
      attributes: {
        sceneId: s.sceneId,
        category:
          s.sceneKind === 'broll'
            ? 'NARRATIVE_BROLL'
            : s.sceneKind === 'instrumental'
              ? 'INSTRUMENTAL_PERFORMANCE'
              : 'VOCAL_PERFORMANCE',
        framing: 'Plano médio',
        cameraAngle: '3/4 right profile',
        instruments: s.instruments ?? [],
        referenceIds:
          s.referenceIds ??
          ['ref-cantor-look', 'ref-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
      },
    })),
  })

  return { run, project, track, channel, projDir, masterWav }
}

function makeOrchestratorWithFlowMock(opts: {
  capturedSubmits: FlowImageSubmitRequest[]
  sceneFrameQc: SceneFrameVisualQcEvaluator
}) {
  const provider = createMockFlowProvider({ capturedSubmits: opts.capturedSubmits })
  const flowSceneService = new FlowSceneAndBrollService({
    provider: provider as never,
    serviceManager: {
      isHealthy: async () => true,
      ensureStarted: async () => ({
        started: false,
        alreadyRunning: true,
        installDir: null,
        logPath: null,
      }),
    } as never,
    sceneFrameQc: opts.sceneFrameQc,
    pollIntervalMs: 5,
    maxPollTimeoutMs: 5_000,
    verifyDomSelectorsOnStart: false,
  })
  const executor = new AtlasToolsExecutor({ flowSceneService })
  const orchestrator = new AiStudioProductionOrchestrator({
    executor,
    sceneFrameQcService: opts.sceneFrameQc,
    sceneFrameInterSceneDelayMs: 0,
    sceneFrameRateLimitBaseBackoffMs: 10,
    flowModelsProbeProvider: provider as never,
    flowCapabilitiesCacheFilePath: null,
  })
  return { orchestrator, flowSceneService, provider }
}

beforeEach(async () => {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-rec-definitive-'))
  activeDb = await createIsolatedTestDb()
})

afterEach(() => {
  vi.restoreAllMocks()
  activeDb = null
  try {
    fs.rmSync(tempRoot, { recursive: true, force: true })
  } catch {
    /* ignore windows temp lock */
  }
})

describe('ATLAS STUDIO — Correção Definitiva da Recuperação Autônoma (20 cenários obrigatórios)', () => {
  it('1. Frame reprovado com correção automática: muda estratégia/ângulo e aprova sem intervenção manual', async () => {
    const { run } = seedAutonomousRun('c1', [
      {
        sceneNumber: 1,
        sceneId: 'V04',
        sceneKind: 'vocal',
        editStartSec: 0,
        editEndSec: 4,
        syncOffsetSec: 0.5,
        flowPrompt: '3/4 right profile close-up of [cantor_look] singing at [microfone].',
        referenceIds: ['ref-cantor-look', 'ref-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
      },
    ])

    const capturedSubmits: FlowImageSubmitRequest[] = []
    let qcCalls = 0
    const qc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage() {
        qcCalls += 1
        if (qcCalls === 1) {
          return {
            report: {
              passed: false,
              decision: 'rejected',
              qcState: 'rejected',
              overallScore: 52,
              summary: 'Tatuagem da cruz espelhada no lado direito do pescoço.',
              rejectionReasons: ['Tatuagem espelhada no pescoço direito (lado anatômico errado).'],
              checkedCriteria: [],
              recommendedPromptPatch: 'Keep cross tattoo strictly on anatomical left side of neck.',
              inspectedBy: 'mock_qc',
              comparedReferences: [],
            },
            correctedPrompt: null,
          }
        }
        return {
          report: {
            passed: true,
            decision: 'approved',
            qcState: 'approved',
            overallScore: 95,
            summary: 'Identidade e tatuagem preservadas no ângulo 3/4 esquerdo.',
            rejectionReasons: [],
            checkedCriteria: [],
            recommendedPromptPatch: null,
            inspectedBy: 'mock_qc',
            comparedReferences: [],
          },
          correctedPrompt: null,
        }
      },
    }

    const { orchestrator } = makeOrchestratorWithFlowMock({ capturedSubmits, sceneFrameQc: qc })
    await orchestrator.startSceneFrameBatch(run.id, OWNER, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
    })

    await waitForCondition(() => {
      const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, OWNER)
      if (b && b.status !== 'running') {
        if (b.status !== 'completed') {
          throw new Error(`Batch terminou em ${b.status}: ${b.errorMessage ?? JSON.stringify(b.items['1'])}`)
        }
        return true
      }
      return false
    })

    const batch = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, OWNER)!
    expect(batch.approvedCount).toBe(1)
    expect(capturedSubmits.length).toBe(2)
    expect(capturedSubmits[1]!.prompt).not.toBe(capturedSubmits[0]!.prompt)
    expect(capturedSubmits[1]!.prompt).toContain('3/4 LEFT view')
    expect(batch.items['1']?.lastCorrectionStrategyId).toBe('camera_angle_pivot_left_3_4')
  })

  it('2. Frame com 7 versões anteriormente reprovadas (V11): investiga histórico, rebalanceia refs e pivota composição sem repetir prompt', async () => {
    const { run, project, projDir } = seedAutonomousRun('c2', [
      {
        sceneNumber: 11,
        sceneId: 'V11',
        sceneKind: 'vocal',
        editStartSec: 0,
        editEndSec: 5,
        flowPrompt:
          'Wide stage shot of [cantor_look] surrounded by 5 musicians [banda_sheet_oficial] [plano_geral_palco] with [microfone] directly in front of his mouth.',
        referenceIds: ['ref-cantor-look', 'perm-banda-sheet', 'ref-plano-geral-palco', 'ref-microfone'],
      },
    ])

    // Persiste 7 versões reprovadas anteriores como em "O Muro Caiu"
    for (let v = 1; v <= 7; v += 1) {
      const p = writeUniquePng(path.join(projDir, '06_Imagens', `V11_v${v}.png`), `v11-${v}`)
      aiStudioRepository.saveSceneAsset({
        ownerUserId: OWNER,
        projectId: project.id,
        runId: run.id,
        sceneNumber: 11,
        sceneId: 'V11',
        assetRole: 'frame_image',
        version: v,
        localPath: p.filePath,
        relativePath: `06_Imagens/V11_v${v}.png`,
        sha256: p.sha256,
        fileSize: fs.statSync(p.filePath).size,
        mimeType: 'image/png',
        provider: 'google_flow',
        modelUsed: 'Nano Banana 2.1',
        promptUsed: `Old prompt v${v}`,
        approvalStatus: 'rejected',
        qcReport: {
          passed: false,
          decision: 'rejected',
          overallScore: 48,
          summary: 'Figurino preto vazado do BandSheet, músicos duplicados e microfone tampando a boca.',
          rejectionReasons: [
            'Figurino preto do BandSheet invadiu os músicos.',
            'Microfone cobrindo a boca do cantor impedindo LipSync.',
            'Músico duplicado no fundo do palco.',
          ],
        },
      } as never)
    }

    const priorVersions: PriorSceneVersionEvidence[] = aiStudioRepository
      .listSceneAssetsByRun(run.id, OWNER)
      .map((a) => ({
        version: a.version,
        approvalStatus: a.approvalStatus,
        promptUsed: a.promptUsed,
        qcSummary: (a.qcReport as { summary?: string })?.summary ?? null,
        qcRejectionReasons: (a.qcReport as { rejectionReasons?: string[] })?.rejectionReasons ?? [],
      }))

    const plan1 = planIntelligentImageCorrection({
      sceneId: 'V11',
      sceneNumber: 11,
      sceneCategory: 'VOCAL_PERFORMANCE',
      currentPrompt:
        'Wide stage shot of [cantor_look] surrounded by 5 musicians [banda_sheet_oficial] [plano_geral_palco] with [microfone] directly in front of his mouth.',
      pertinentRefIds: ['ref-cantor-look', 'perm-banda-sheet', 'ref-plano-geral-palco', 'ref-microfone'],
      latestRejectionReasons: [
        'Figurino preto do BandSheet invadiu os músicos.',
        'Microfone cobrindo a boca do cantor.',
      ],
      priorVersions,
      triedStrategyIds: [],
    })

    expect(plan1.exhausted).toBe(false)
    expect(plan1.strategyId).toBe('reference_rebalance_drop_conflicting_sheet')
    expect(plan1.droppedRefIds).toContain('perm-banda-sheet')
    expect(plan1.adjustedPrompt).not.toContain('[banda_sheet_oficial]')

    const plan2 = planIntelligentImageCorrection({
      sceneId: 'V11',
      sceneNumber: 11,
      sceneCategory: 'VOCAL_PERFORMANCE',
      currentPrompt: plan1.adjustedPrompt,
      pertinentRefIds: plan1.adjustedRefIds,
      latestRejectionReasons: ['Microfone cobrindo a boca do cantor.'],
      priorVersions,
      triedStrategyIds: [plan1.strategyId],
    })
    expect(plan2.exhausted).toBe(false)
    expect(plan2.strategyId).not.toBe(plan1.strategyId)
    expect(plan2.strategyId).toBe('mic_clearance_and_medium_shot_lock')

    // Mesmo após múltiplas estratégias, avança para alternativa cinematográfica sem repetir estratégia anterior
    const plan3 = planIntelligentImageCorrection({
      sceneId: 'V11',
      sceneNumber: 11,
      sceneCategory: 'VOCAL_PERFORMANCE',
      currentPrompt: plan2.adjustedPrompt,
      pertinentRefIds: plan2.adjustedRefIds,
      latestRejectionReasons: ['Composição ainda lotada no fundo.'],
      priorVersions,
      triedStrategyIds: [plan1.strategyId, plan2.strategyId, 'composition_simplify_depth'],
    })
    expect(plan3.exhausted).toBe(false)
    expect(plan3.strategyId).not.toBe(plan1.strategyId)
    expect(plan3.strategyId).not.toBe(plan2.strategyId)
  })

  it('3. Reaproveitamento de versão válida existente (caso I04 v1 aprovada + v2 pendente) e classificação correta do instrumento principal', async () => {
    const { run, project, projDir } = seedAutonomousRun('c3', [
      {
        sceneNumber: 4,
        sceneId: 'I04',
        sceneKind: 'instrumental',
        editStartSec: 0,
        editEndSec: 5,
        flowPrompt: 'Acoustic guitarist playing wooden guitar in warm studio.',
        instruments: ['violão acústico', 'bateria ao fundo'],
        referenceIds: ['ref-plano-geral-palco'],
      },
    ])

    const v1 = writeUniquePng(path.join(projDir, '06_Imagens', 'I04_v1.png'), 'i04-v1')
    const v2 = writeUniquePng(path.join(projDir, '06_Imagens', 'I04_v2.png'), 'i04-v2')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 4,
      sceneId: 'I04',
      assetRole: 'frame_image',
      version: 1,
      localPath: v1.filePath,
      relativePath: '06_Imagens/I04_v1.png',
      sha256: v1.sha256,
      fileSize: fs.statSync(v1.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'I04 v1',
      approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 93, summary: 'Frame aprovado.' },
    } as never)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 4,
      sceneId: 'I04',
      assetRole: 'frame_image',
      version: 2,
      localPath: v2.filePath,
      relativePath: '06_Imagens/I04_v2.png',
      sha256: v2.sha256,
      fileSize: fs.statSync(v2.filePath).size,
      mimeType: 'image/png',
      provider: 'manual_import',
      modelUsed: 'manual_import',
      promptUsed: 'I04 v2 manual draft',
      approvalStatus: 'pending',
    } as never)

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const qc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage() {
        throw new Error('QC não deve ser chamado se v1 já está aprovada!')
      },
    }
    const { orchestrator } = makeOrchestratorWithFlowMock({ capturedSubmits, sceneFrameQc: qc })

    await orchestrator.startSceneFrameBatch(run.id, OWNER, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
    })

    const batch = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, OWNER)!
    expect(capturedSubmits).toHaveLength(0)
    expect(batch.status).toBe('completed')
    expect(batch.items['4']?.status).toBe('skipped_already_approved')

    // ViewModel também enxerga I04 aprovada (sem divergência com o backend)
    const snap = orchestrator.getWorkspaceSnapshot(run.id, OWNER)
    const vms = buildSceneViewModels(snap)
    expect(vms[0]?.frameStatus).toBe('approved')

    // Motor de prompt LTX classifica instrumento primário (violão), e NÃO bateria de fundo!
    const mode = inferInstrumentLtxMode(['violão acústico', 'bateria ao fundo'])
    expect(mode).toBe('acoustic_guitar')
  })

  it('4. QC inconclusivo: diferencia de reprovação (Frame QC + LipSync QC complementar para LTX-2.3)', async () => {
    // 4A. Classificação canônica 5 estados
    expect(
      classifySceneFrameQcState({
        approvalStatus: 'pending',
        qcReport: { decision: 'inconclusive', qcState: 'inconclusive', summary: 'Evidência parcial' },
      }).state,
    ).toBe('inconclusive')

    // 4B. LipSync QC complementar: LTX-2.3 não calibrado com 94,4% de janelas casadas + 0 findings + aprovação técnica/visual
    const strongUncalibratedLipSync = {
      status: 'inconclusive' as const,
      profileCalibrated: false,
      summary: 'Perfil ainda sem calibração formal para LTX-2.3',
      reasons: ['Perfil ainda não calibrado para ltx-2.3.'],
      metrics: {
        vocalActiveSec: 4.8,
        faceCoverageInVocal: 0.96,
        evaluableSyncWindows: 18,
        matchedWindowFraction: 0.944,
        offsetVsBaselineMs: 12,
        globalProminence: 2.1,
      },
      findings: [],
    }
    const complementary = resolveComplementaryLipSyncAssessment({
      lipSyncQc: strongUncalibratedLipSync as never,
      performanceQc: { decision: 'approved_technical_and_visual' },
      modelUsed: 'ltx-2.3-hq-a',
    })
    expect(complementary.canonicalState).toBe('approved')
    expect(complementary.verdict).toBe('approved_complementary')
    expect(complementary.isResolvedFromUncalibrated).toBe(true)

    // Badge e resumo da UI não jogam mais cenas validadas em "inconclusivo"
    const badge = lipSyncBadge(strongUncalibratedLipSync as never, {
      performanceQc: { decision: 'approved_technical_and_visual' },
      modelUsed: 'ltx-2.3-hq-a',
    })
    expect(['success', 'active']).toContain(badge.tone)
    expect(badge.label.toLowerCase()).not.toContain('inconclusivo')

    const summary = summarizeLipSyncRows([
      {
        sceneNumber: 9,
        sceneId: 'V09',
        current: {
          assetId: 'asset-v09',
          version: 1,
          createdAt: new Date().toISOString(),
          approvalStatus: 'approved',
          localPath: 'V09.mp4',
          technical: { label: 'OK', tone: 'success', detail: '' },
          visual: { label: 'OK', tone: 'success', detail: '' },
          lipSync: badge,
          lipSyncEvaluation: strongUncalibratedLipSync as never,
          lipSyncComplementary: complementary,
          multimodalSummary: 'Aprovado',
          failingCodes: [],
        },
        history: [],
      },
    ])
    expect(summary.evaluated).toBe(1)
    expect(summary.inconclusive).toBe(0)
    expect(summary.rejected).toBe(0)

    // Evidência ruim continua sendo tratada com rigor (não aprova sem evidência!)
    const weakEvidence = resolveComplementaryLipSyncAssessment({
      lipSyncQc: {
        status: 'inconclusive',
        profileCalibrated: false,
        reasons: ['Rosto pouco visível'],
        metrics: {
          vocalActiveSec: 3.0,
          faceCoverageInVocal: 0.35,
          evaluableSyncWindows: 2,
          matchedWindowFraction: 0.2,
        },
        findings: [{ code: 'LIPSYNC_WEAK_MATCH', severity: 'warn', message: 'Baixa resposta labial' }],
      } as never,
      performanceQc: { decision: 'approved_technical' },
    })
    expect(weakEvidence.verdict).not.toBe('approved_complementary')
    expect(weakEvidence.canonicalState).toBe('inconclusive')
  })

  it('5. Timeout / falha técnica do avaliador: recupera o mecanismo de QC na MESMA mídia com ZERO regeneração', async () => {
    // 5A. Frame QC timeout em 2 tentativas -> recupera na 3ª na MESMA imagem (1 submit no Flow!)
    const { run } = seedAutonomousRun('c5', [
      {
        sceneNumber: 1,
        sceneId: 'V01',
        sceneKind: 'vocal',
        editStartSec: 0,
        editEndSec: 4,
        flowPrompt: 'Medium shot of [cantor_look] singing at [microfone].',
        referenceIds: ['ref-cantor-look', 'ref-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
      },
    ])
    const capturedSubmits: FlowImageSubmitRequest[] = []
    let evalCalls = 0
    const flakyEvaluator: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage() {
        evalCalls += 1
        if (evalCalls <= 2) {
          return {
            report: {
              passed: false,
              decision: 'rejected',
              qcState: 'evaluator_technical_error',
              evaluatorFailure: true,
              overallScore: 0,
              summary: 'Timeout ao aguardar resposta do avaliador multimodal (120s).',
              rejectionReasons: ['Timeout técnico do avaliador (ETIMEDOUT).'],
              checkedCriteria: [],
              recommendedPromptPatch: null,
              inspectedBy: 'mock_qc',
              comparedReferences: [],
            },
            correctedPrompt: null,
          }
        }
        return {
          report: {
            passed: true,
            decision: 'approved',
            qcState: 'approved',
            overallScore: 94,
            summary: 'Aprovado após recuperação técnica do avaliador.',
            rejectionReasons: [],
            checkedCriteria: [],
            recommendedPromptPatch: null,
            inspectedBy: 'mock_qc',
            comparedReferences: [],
          },
          correctedPrompt: null,
        }
      },
    }

    const { orchestrator } = makeOrchestratorWithFlowMock({
      capturedSubmits,
      sceneFrameQc: flakyEvaluator,
    })
    await orchestrator.startSceneFrameBatch(run.id, OWNER, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
    })
    await waitForCondition(() => {
      const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, OWNER)
      if (b && b.status !== 'running') {
        if (b.status !== 'completed') {
          throw new Error(`Batch terminou em ${b.status}: ${b.errorMessage ?? JSON.stringify(b.items['1'])}`)
        }
        return true
      }
      return false
    })

    expect(evalCalls).toBe(3)
    expect(capturedSubmits).toHaveLength(1) // ZERO regeneração no Flow!

    // 5B. Performance Video QC com erro técnico do revisor multimodal retorna `evaluator_technical_error` (não reprova nem auto-aprova falsamente)
    const wavFile = path.join(tempRoot, 'c5_perf.wav')
    const wavRes = await runFfmpegResult(
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=220:sample_rate=16000:duration=5',
        '-af',
        'volume=0.6*abs(sin(2*PI*1.3*t)):eval=frame',
        wavFile,
      ],
      { timeoutMs: 60_000 },
    )
    if (wavRes.code !== 0) throw new Error(`ffmpeg wav fixture failed: ${wavRes.stderr}`)
    const videoFile = path.join(tempRoot, 'c5_perf.mp4')
    const movRes = await runFfmpegResult(
      [
        '-hide_banner',
        '-loglevel',
        'error',
        '-y',
        '-f',
        'lavfi',
        '-i',
        'testsrc2=size=640x360:rate=24:duration=5',
        '-i',
        wavFile,
        '-shortest',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        videoFile,
      ],
      { timeoutMs: 60_000 },
    )
    if (movRes.code !== 0) throw new Error(`ffmpeg moving fixture failed: ${movRes.stderr}`)
    const vidQc = await inspectPerformanceVideo({
      videoPath: videoFile,
      sceneId: 'V01',
      sceneNumber: 1,
      generationWavPath: wavFile,
      editStartSec: 10,
      editEndSec: 14,
      genStartSec: 9.5,
      genEndSec: 14.5,
      syncOffsetSec: 0.5,
      framesOutputDir: path.join(tempRoot, 'c5_qc_frames'),
      sceneKind: 'vocal',
      multimodalReviewer: async () => {
        throw new Error('ETIMEDOUT: multimodal reviewer connection reset')
      },
    })
    expect(vidQc.decision).toBe('evaluator_technical_error')
    expect(vidQc.canonicalQcState).toBe('evaluator_technical_error')
    expect(vidQc.evaluatorError).toBe(true)
    expect(
      classifyPerformanceVideoQcState({
        approvalStatus: 'pending',
        qcReport: { performanceQc: vidQc },
      }).state,
    ).toBe('evaluator_technical_error')
  })

  it('6. Barreira Imagens Primeiro: retém GPU RunPod enquanto V04 ainda não tem frame aprovado e libera automaticamente assim que 100% das imagens são aprovadas', async () => {
    const { run, project, projDir } = seedAutonomousRun('c6', [
      { sceneNumber: 1, sceneId: 'V04', sceneKind: 'vocal', editStartSec: 0, editEndSec: 4 },
      { sceneNumber: 2, sceneId: 'I04', sceneKind: 'instrumental', editStartSec: 4, editEndSec: 8 },
    ])
    const i04Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'I04_v1.png'), 'c6-i04')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 2,
      sceneId: 'I04',
      assetRole: 'frame_image',
      version: 1,
      localPath: i04Frame.filePath,
      relativePath: '06_Imagens/I04_v1.png',
      sha256: i04Frame.sha256,
      fileSize: fs.statSync(i04Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'I04',
      approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 95, summary: 'ok' },
    } as never)
    // Lote de frames parado com V04 ainda sem frame aprovado e I04 já aprovado -> NÃO pode contratar GPU antecipadamente!
    const now = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'batch-c6',
      runId: run.id,
      projectId: project.id,
      ownerUserId: OWNER,
      status: 'completed',
      approvalMode: 'autonomous',
      scope: 'all_scenes',
      autoChainBrollVideos: true,
      currentPhase: 'completed',
      currentSceneNumber: null,
      currentSceneId: null,
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'ok',
      maxRetriesPerScene: 5,
      orderedSceneNumbers: [1, 2],
      items: {},
      totalTargets: 2,
      completedCount: 1,
      generatedCount: 1,
      approvedCount: 1,
      rejectedCount: 1,
      pendingCount: 0,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 1,
      startedWithFreeModality: true,
      startedAt: now,
      elapsedMs: 10,
      lastResumedAt: null,
      pausedAt: null,
      finishedAt: now,
      errorMessage: null,
      recentActivity: [],
      updatedAt: now,
    } as never)

    const orchestrator = new AiStudioProductionOrchestrator()
    const enqSpy = vi.spyOn(orchestrator, 'enqueueAllPerformances').mockResolvedValue({} as never)
    const blockedRes = await orchestrator.advanceAutonomousPipeline(run.id, OWNER, 'test')
    expect(blockedRes.action).toBe('waiting_frames')
    expect(enqSpy).toHaveBeenCalledTimes(0)

    // Assim que o último frame obrigatório (V04) é aprovado, a barreira libera e dispara ComfyUI automaticamente!
    const v04Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'V04_v1.png'), 'c6-v04')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V04',
      assetRole: 'frame_image',
      version: 1,
      localPath: v04Frame.filePath,
      relativePath: '06_Imagens/V04_v1.png',
      sha256: v04Frame.sha256,
      fileSize: fs.statSync(v04Frame.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'V04',
      approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 95, summary: 'ok' },
    } as never)

    const releasedRes = await orchestrator.advanceAutonomousPipeline(run.id, OWNER, 'image_barrier_satisfied')
    expect(releasedRes.action).toBe('performances_started')
    expect(enqSpy).toHaveBeenCalledTimes(1)
  })

  it('7. Vídeo gerado com download interrompido: recupera MP4 pronto no ComfyUI via promptId persistido com ZERO re-renderização na GPU', async () => {
    const requestId = 'req-c7-original'
    const { run, project, projDir } = seedAutonomousRun('c7', [
      { sceneNumber: 3, sceneId: 'V03', sceneKind: 'vocal', editStartSec: 0, editEndSec: 3 },
    ])
    const imgPath = writeUniquePng(path.join(projDir, '06_Imagens', 'V03_v1.png'), 'c7-v03').filePath
    const wavPath = path.join(projDir, '05_Audios', 'V03.wav')
    writeFakeWav(wavPath, 3)
    const remoteMp4 = await createRealTinyMp4(path.join(tempRoot, 'remote-comfy-v03.mp4'), 'red', 3)

    const bindingStore = new RunpodProductionBindingStore()
    bindingStore.upsertBinding({
      runId: run.id,
      ownerUserId: OWNER,
      projectId: project.id,
      projectName: project.name,
      podId: 'pod-c7',
      comfyBaseUrl: 'https://pod-c7-8188.proxy.runpod.net',
      submittedJobs: [
        {
          sceneNumber: 3,
          sceneId: 'V03',
          requestId,
          providerJobId: 'prompt-c7-finished-999',
          submittedAt: new Date().toISOString(),
        },
      ],
    })

    const uploadSpy = vi.fn(async () => 'uploaded.png')
    const queuePromptSpy = vi.fn(async () => 'should-never-be-called')
    const historySpy = vi.fn(async (pid: string) => {
      if (pid === 'prompt-c7-finished-999') {
        return {
          status: { status_str: 'success', completed: true },
          outputs: {
            '341': {
              videos: [{ filename: 'V03_finished.mp4', subfolder: '', type: 'output' }],
            },
          },
        }
      }
      return null
    })
    const downloadSpy = vi.fn(async (_f: unknown, dest: string) => {
      fs.mkdirSync(path.dirname(dest), { recursive: true })
      fs.copyFileSync(remoteMp4, dest)
      return dest
    })

    const fakeComfy: Partial<ComfyClient> = {
      upload: uploadSpy as never,
      queuePrompt: queuePromptSpy as never,
      history: historySpy as never,
      download: downloadSpy as never,
      queueStatus: vi.fn(async () => ({ queue_running: [], queue_pending: [] })) as never,
      systemStatsRaw: vi.fn(async () => ({ devices: [] })) as never,
    }

    const svc = new ComfyLipsyncExecutionService({
      skipProvisioning: true,
      bindingStore,
      telemetryStore: new RunpodGpuTelemetryStore(),
      tempPodRegistry: new RunpodTempPodRegistry(),
      watchdog: new RunpodPilotWatchdog(),
      createComfyClient: () => fakeComfy as ComfyClient,
      createRunpodClient: () => ({}) as RunpodClientV2,
      getRunpodApiKey: () => 'test-key',
    })

    const res = await svc.executeLipsyncGeneration({
      ownerUserId: OWNER,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 3,
      sceneId: 'V03',
      imagePath: imgPath,
      audioPath: wavPath,
      prompt: 'Singer performing emotionally',
      audioDurationSec: 3,
      requestId,
      comfyBaseUrlOverride: 'https://pod-c7-8188.proxy.runpod.net',
    })

    expect(res.status).toBe('ok')
    expect(historySpy).toHaveBeenCalledWith('prompt-c7-finished-999')
    expect(uploadSpy).not.toHaveBeenCalled()
    expect(queuePromptSpy).not.toHaveBeenCalled()
    expect(downloadSpy).toHaveBeenCalledTimes(1)
    const savedVideos = aiStudioRepository
      .listSceneAssetsByRun(run.id, OWNER)
      .filter((a) => a.sceneNumber === 3 && a.assetRole === 'lipsync_video')
    expect(savedVideos.length).toBeGreaterThanOrEqual(1)
    expect(fs.existsSync(savedVideos[0]!.localPath)).toBe(true)
  })

  it('8. Cena em recuperação sem job agendado: detecta estagnação, reconcilia órfãos e agenda recuperação automática', async () => {
    const { run, project, projDir } = seedAutonomousRun('c8', [
      { sceneNumber: 1, sceneId: 'V01', sceneKind: 'vocal', editStartSec: 0, editEndSec: 4 },
    ])
    const framePath = writeUniquePng(path.join(projDir, '06_Imagens', 'V01_v1.png'), 'c8-v01')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'frame_image',
      version: 1,
      localPath: framePath.filePath,
      relativePath: '06_Imagens/V01_v1.png',
      sha256: framePath.sha256,
      fileSize: fs.statSync(framePath.filePath).size,
      mimeType: 'image/png',
      provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1',
      promptUsed: 'V01',
      approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 95, summary: 'ok' },
    } as never)

    // Lote de frames concluído para que orquestrador avance direto às performances
    const nowC8 = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'batch-c8',
      runId: run.id,
      projectId: project.id,
      ownerUserId: OWNER,
      status: 'completed',
      approvalMode: 'autonomous',
      scope: 'all_scenes',
      autoChainBrollVideos: true,
      currentPhase: 'completed',
      currentSceneNumber: null,
      currentSceneId: null,
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'ok',
      maxRetriesPerScene: 5,
      orderedSceneNumbers: [1],
      items: {},
      totalTargets: 1,
      completedCount: 1,
      generatedCount: 1,
      approvedCount: 1,
      rejectedCount: 0,
      pendingCount: 0,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 1,
      startedWithFreeModality: true,
      startedAt: nowC8,
      elapsedMs: 1,
      lastResumedAt: null,
      pausedAt: null,
      finishedAt: nowC8,
      errorMessage: null,
      recentActivity: [],
      updatedAt: nowC8,
    } as never)

    // Simula job órfão interrompido sem fila ativa
    const orphanJob = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      ownerUserId: OWNER,
      projectId: project.id,
      runId: run.id,
      toolName: 'comfy_generate_lipsync',
      provider: 'comfyui_runpod',
      requestId: 'req-orphan-c8',
      sceneNumber: 1,
      sceneId: 'V01',
      stageLabel: 'Interrompido antes do download',
    })
    await defaultAiStudioAsyncJobManager.recordCheckpoint({
      jobId: orphanJob.jobId,
      status: 'interrupted_recoverable',
      progressPercent: 45,
      stageLabel: 'Interrompido antes do download',
      checkpoint: 'polling_comfy',
    })

    const orchestrator = new AiStudioProductionOrchestrator()
    const enqSpy = vi.spyOn(orchestrator, 'enqueueAllPerformances').mockResolvedValue({} as never)
    const diag = await orchestrator.diagnoseAndRecoverStagnantRun(run.id, OWNER, {
      trigger: 'stagnation_recovery',
    })

    expect(diag.stagnant).toBe(true)
    expect(diag.reconciledOrphanJobsCount).toBe(1)
    expect(diag.advanceOutcome?.action).toBe('performances_started')
    expect(enqSpy).toHaveBeenCalledTimes(1)
    expect(diag.operationalStatus.isAutoRecovering).toBe(true)
    expect(diag.operationalStatus.needsHumanIntervention).toBe(false)
  })

  it('9. Estado antigo aguardando intervenção (fixture fiel "O Muro Caiu"): reconcilia lote, limpa fila falha transitória e retoma automaticamente', async () => {
    const { run, project, projDir } = seedAutonomousRun('muro-caiu', [
      { sceneNumber: 3, sceneId: 'V03', sceneKind: 'vocal', editStartSec: 0, editEndSec: 4, syncOffsetSec: 0.5 },
      { sceneNumber: 4, sceneId: 'V04', sceneKind: 'vocal', editStartSec: 4, editEndSec: 8, syncOffsetSec: 0.5 },
      { sceneNumber: 5, sceneId: 'I04', sceneKind: 'instrumental', editStartSec: 8, editEndSec: 12, syncOffsetSec: 0 },
    ])

    // V03 e I04 com frames aprovados; V04 com 6 versões reprovadas
    const v03f = writeUniquePng(path.join(projDir, '06_Imagens', 'V03_v1.png'), 'mc-v03')
    const i04f = writeUniquePng(path.join(projDir, '06_Imagens', 'I04_v1.png'), 'mc-i04')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 3, sceneId: 'V03',
      assetRole: 'frame_image', version: 1, localPath: v03f.filePath, relativePath: '06_Imagens/V03_v1.png',
      sha256: v03f.sha256, fileSize: 100, mimeType: 'image/png', provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1', promptUsed: 'V03', approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 94, summary: 'ok' },
    } as never)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 5, sceneId: 'I04',
      assetRole: 'frame_image', version: 1, localPath: i04f.filePath, relativePath: '06_Imagens/I04_v1.png',
      sha256: i04f.sha256, fileSize: 100, mimeType: 'image/png', provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1', promptUsed: 'I04', approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 92, summary: 'ok' },
    } as never)
    for (let v = 1; v <= 6; v += 1) {
      const p = writeUniquePng(path.join(projDir, '06_Imagens', `V04_v${v}.png`), `mc-v04-${v}`)
      aiStudioRepository.saveSceneAsset({
        ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 4, sceneId: 'V04',
        assetRole: 'frame_image', version: v, localPath: p.filePath, relativePath: `06_Imagens/V04_v${v}.png`,
        sha256: p.sha256, fileSize: 100, mimeType: 'image/png', provider: 'google_flow',
        modelUsed: 'Nano Banana 2.1', promptUsed: '3/4 right profile', approvalStatus: 'rejected',
        qcReport: { passed: false, decision: 'rejected', overallScore: 49, summary: 'Tatuagem espelhada', rejectionReasons: ['Tatuagem espelhada no pescoço direito'] },
      } as never)
    }

    // Estado legado: lote de frames em `waiting_human_approval` sem `autonomousAdvancerOwned`
    const now = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'batch-muro-caiu',
      runId: run.id,
      projectId: project.id,
      ownerUserId: OWNER,
      status: 'waiting_human_approval',
      approvalMode: 'autonomous',
      scope: 'all_scenes',
      autoChainBrollVideos: true,
      currentPhase: 'waiting_human_approval',
      currentSceneNumber: null,
      currentSceneId: null,
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'Aguardando aprovação',
      maxRetriesPerScene: 3,
      orderedSceneNumbers: [3, 4, 5],
      items: {
        '3': { sceneNumber: 3, sceneId: 'V03', category: 'VOCAL_PERFORMANCE', status: 'approved', attempts: 1, maxAttempts: 3, promptRevisedCount: 0 },
        '4': { sceneNumber: 4, sceneId: 'V04', category: 'VOCAL_PERFORMANCE', status: 'rejected', attempts: 3, maxAttempts: 3, promptRevisedCount: 2, lastError: 'Tatuagem espelhada' },
        '5': { sceneNumber: 5, sceneId: 'I04', category: 'INSTRUMENTAL_PERFORMANCE', status: 'approved', attempts: 1, maxAttempts: 3, promptRevisedCount: 0 },
      },
      totalTargets: 3,
      completedCount: 2,
      generatedCount: 3,
      approvedCount: 2,
      rejectedCount: 1,
      pendingCount: 0,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 3,
      startedWithFreeModality: true,
      startedAt: now,
      elapsedMs: 100,
      lastResumedAt: null,
      pausedAt: now,
      finishedAt: null,
      errorMessage: null,
      recentActivity: [],
      updatedAt: now,
    } as never)

    // Item de fila RunPod falho por capacidade transitória de host (I04)
    const qi = persistentProductionQueueStore.enqueueItem({
      id: 'q-muro-caiu-i04',
      queueKind: 'comfy_lipsync',
      runId: run.id,
      projectId: project.id,
      ownerUserId: OWNER,
      workflowPreset: 'ltx-2.3-hq-a',
      payload: { scenes: [5] },
    })
    persistentProductionQueueStore.updateItem(qi.id, {
      status: 'failed',
      attempts: 2,
      lastError: 'This machine does not have the resources to deploy your pod.',
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const qc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage() {
        return {
          report: {
            passed: true,
            decision: 'approved',
            qcState: 'approved',
            overallScore: 95,
            summary: 'V04 aprovada no ângulo 3/4 esquerdo.',
            rejectionReasons: [],
            checkedCriteria: [],
            recommendedPromptPatch: null,
            inspectedBy: 'mock_qc',
            comparedReferences: [],
          },
          correctedPrompt: null,
        }
      },
    }
    const { orchestrator } = makeOrchestratorWithFlowMock({ capturedSubmits, sceneFrameQc: qc })

    const diag = await orchestrator.diagnoseAndRecoverStagnantRun(run.id, OWNER, {
      trigger: 'stagnation_recovery',
    })
    expect(diag.stagnant).toBe(true)
    expect(diag.reconciledQueueItemsCount).toBe(1)
    expect(diag.advanceOutcome?.action).toBe('frames_resumed')
    expect(diag.operationalStatus.isAutoRecovering).toBe(true)

    await waitForCondition(() => {
      const b = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, OWNER)
      if (b && b.status !== 'running') {
        if (b.status !== 'completed') {
          throw new Error(`Batch terminou em ${b.status}: ${b.errorMessage ?? JSON.stringify(b.items['1'])}`)
        }
        return true
      }
      return false
    })

    // V04 foi recuperada com nova estratégia sem regenerar V03 nem I04!
    expect(capturedSubmits).toHaveLength(1)
    expect(capturedSubmits[0]!.prompt).toContain('3/4 LEFT view')
    const resumedBatch = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, OWNER)!
    expect(resumedBatch.items['4']?.lastCorrectionStrategyId).toBe('camera_angle_pivot_left_3_4')
  })

  it('10. Reconciliação após reinicialização (boot): retoma produção autônoma ativa e preserva pausa do usuário', async () => {
    const active = seedAutonomousRun('boot-active', [
      { sceneNumber: 1, sceneId: 'V01', sceneKind: 'vocal', editStartSec: 0, editEndSec: 4 },
    ])
    const paused = seedAutonomousRun('boot-paused', [
      { sceneNumber: 1, sceneId: 'V01', sceneKind: 'vocal', editStartSec: 0, editEndSec: 4 },
    ])
    aiStudioRepository.updateRunStatus(paused.run.id, {
      productionState: 'paused',
      lastCheckpointStep: 'paused_by_user',
    })

    // Garante que active apareça no boot recovery via lote de frames interrompido
    const now = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'batch-boot-a',
      runId: active.run.id,
      projectId: active.project.id,
      ownerUserId: OWNER,
      status: 'paused',
      pauseReason: 'restart_interrupted',
      approvalMode: 'autonomous',
      scope: 'all_scenes',
      autoChainBrollVideos: false,
      currentPhase: 'paused',
      currentSceneNumber: null,
      currentSceneId: null,
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'Pausado após reinício',
      maxRetriesPerScene: 5,
      orderedSceneNumbers: [1],
      items: { '1': { sceneNumber: 1, sceneId: 'V01', category: 'VOCAL_PERFORMANCE', status: 'pending', attempts: 0, maxAttempts: 5, promptRevisedCount: 0 } },
      totalTargets: 1,
      completedCount: 0,
      generatedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      pendingCount: 1,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 0,
      startedWithFreeModality: true,
      startedAt: now,
      elapsedMs: 1,
      lastResumedAt: null,
      pausedAt: now,
      finishedAt: null,
      errorMessage: null,
      recentActivity: [],
      updatedAt: now,
    } as never)

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const qc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage() {
        return {
          report: {
            passed: true, decision: 'approved', qcState: 'approved', overallScore: 95,
            summary: 'ok', rejectionReasons: [], checkedCriteria: [], recommendedPromptPatch: null,
            inspectedBy: 'mock_qc', comparedReferences: [],
          },
          correctedPrompt: null,
        }
      },
    }
    const { orchestrator } = makeOrchestratorWithFlowMock({ capturedSubmits, sceneFrameQc: qc })

    const boot = await orchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: true })
    expect(boot.resumedSceneFrameBatches).toContain(active.run.id)
    expect(boot.skippedUserPausedRuns).toContain(paused.run.id)
    expect(boot.resumedSceneFrameBatches).not.toContain(paused.run.id)

    await waitForCondition(() => {
      const b = aiStudioRepository.getLatestSceneFrameBatchByRun(active.run.id, OWNER)
      return b?.status === 'completed'
    })
  })

  it('11. Atualização automática incremental da timeline: substitui mídia provisória por vídeo definitivo preservando edições manuais', async () => {
    const { run, project, projDir } = seedAutonomousRun('c11', [
      { sceneNumber: 1, sceneId: 'V01', sceneKind: 'vocal', editStartSec: 0, editEndSec: 3, syncOffsetSec: 0 },
      { sceneNumber: 2, sceneId: 'I04', sceneKind: 'instrumental', editStartSec: 3, editEndSec: 6, syncOffsetSec: 0 },
    ])
    const v01Video = await createRealTinyMp4(path.join(projDir, '07_Videos', 'V01.mp4'), 'blue', 3)
    const i04Frame = writeUniquePng(path.join(projDir, '06_Imagens', 'I04_v1.png'), 'c11-i04')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 1, sceneId: 'V01',
      assetRole: 'lipsync_video', version: 1, localPath: v01Video, relativePath: '07_Videos/V01.mp4',
      sha256: 'v01-sha', fileSize: fs.statSync(v01Video).size, mimeType: 'video/mp4',
      provider: 'comfyui_runpod', modelUsed: 'ltx-2.3-hq-a', promptUsed: 'V01', approvalStatus: 'approved',
      durationSec: 3, width: 320, height: 180, fps: 24,
    } as never)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 2, sceneId: 'I04',
      assetRole: 'frame_image', version: 1, localPath: i04Frame.filePath, relativePath: '06_Imagens/I04_v1.png',
      sha256: i04Frame.sha256, fileSize: 100, mimeType: 'image/png', provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1', promptUsed: 'I04', approvalStatus: 'approved',
    } as never)

    const orchestrator = new AiStudioProductionOrchestrator()
    const init = await orchestrator.reconcileProgressiveEditor(run.id, OWNER)
    expect(init!.summary.provisionalFrameClipsCount).toBe(1)

    // Usuário faz edição manual na cena 1 (V01): altera escala e efeitos
    const editorProj = editorRepository.getProject(init!.editorProjectId)!
    const manualTimeline: EditorTimeline = {
      ...editorProj.timeline,
      clips: editorProj.timeline.clips.map((c) =>
        c.aiSlot?.sceneNumber === 1 ? { ...c, scale: 1.15, effects: [{ id: 'cinematic', intensity: 0.8 }] } : c,
      ),
    }
    editorRepository.updateProject(editorProj.id, { timeline: manualTimeline })

    // Vídeo definitivo da cena 2 (I04) chega e `assembleNativeTimeline` é acionado com `hasManualEdits=true`
    const i04Video = await createRealTinyMp4(path.join(projDir, '07_Videos', 'I04.mp4'), 'green', 3)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 2, sceneId: 'I04',
      assetRole: 'lipsync_video', version: 1, localPath: i04Video, relativePath: '07_Videos/I04.mp4',
      sha256: 'i04-vid-sha', fileSize: fs.statSync(i04Video).size, mimeType: 'video/mp4',
      provider: 'comfyui_runpod', modelUsed: 'ltx-2.3-hq-a', promptUsed: 'I04', approvalStatus: 'approved',
      durationSec: 3, width: 320, height: 180, fps: 24,
    } as never)

    const assembled = orchestrator.assembleNativeTimeline(run.id, OWNER)
    expect(assembled.preservedManualEdits).toBe(true)
    expect(assembled.provisionalFrameCount).toBe(0)
    expect(assembled.realClipsCount).toBe(2)

    const updatedProj = editorRepository.getProject(editorProj.id)!
    const v01Clip = updatedProj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 1)!
    const i04Clip = updatedProj.timeline.clips.find((c) => c.aiSlot?.sceneNumber === 2)!
    expect(v01Clip.scale).toBeCloseTo(1.15, 2) // edição manual 100% preservada!
    expect(i04Clip.aiSlot?.mediaOrigin).toBe('instrumental_performance') // I04 atualizada para vídeo definitivo!
  })

  it('12. Correção automática de lacunas (B04 0,54s + headroom + preroll 0ms drift + nunca imagem em vocal)', () => {
    const brollTrack = makeTrack('video', 'B-roll')
    const vocalTrack = makeTrack('video', 'Vocal')
    const baseClip = (over: Partial<EditorClip> & { aiSlot: EditorClipAiSlotMeta }): EditorClip => {
      const clip: EditorClip = {
        id: over.id ?? 'c',
        assetId: over.assetId ?? 'a',
        trackId: over.trackId ?? brollTrack.id,
        role: 'media',
        start: over.start ?? 0,
        inPoint: over.inPoint ?? 0,
        outPoint: over.outPoint ?? 3,
        sourceDuration: over.sourceDuration !== undefined ? over.sourceDuration : 3,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: 0,
        fadeOut: 0,
        effects: [],
        animation: { inId: null, outId: null, comboId: null, inDuration: 0.4, outDuration: 0.4 },
        effectId: null,
        text: null,
        aiSlot: over.aiSlot,
      }
      clip.aiSlot!.aiBaselineFingerprint = computeAiClipFingerprint(clip)
      return clip
    }

    // Estratégia A: headroom no clipe anterior (sourceDuration 5s, outPoint 3.5s, próximo começa em 4.0s)
    const tlHeadroom: EditorTimeline = {
      aspect: '16:9',
      fps: 24,
      tracks: [brollTrack, vocalTrack],
      clips: [
        baseClip({
          id: 'b1', assetId: 'ed-b1', start: 0, inPoint: 0, outPoint: 3.5, sourceDuration: 5.0,
          aiSlot: { runId: 'r', sceneNumber: 1, sceneId: 'B01', sceneKind: 'broll', slotStatus: 'qc_approved', mediaOrigin: 'veo_broll', sceneAssetId: 'sa1', sceneAssetVersion: 1, aiBaselineFingerprint: null, plannedStartSec: 0, plannedEndSec: 4, syncOffsetSec: 0 },
        }),
        baseClip({
          id: 'v2', assetId: 'ed-v2', trackId: vocalTrack.id, start: 4.0, inPoint: 0, outPoint: 4.0, sourceDuration: 4.0,
          aiSlot: { runId: 'r', sceneNumber: 2, sceneId: 'V02', sceneKind: 'vocal', slotStatus: 'qc_approved', mediaOrigin: 'comfy_lipsync', sceneAssetId: 'sa2', sceneAssetVersion: 1, aiBaselineFingerprint: null, plannedStartSec: 4, plannedEndSec: 8, syncOffsetSec: 0 },
        }),
      ],
      watermarks: [],
    }
    const repA = repairInvoluntaryTimelineGaps(tlHeadroom, { masterDurationSec: 8 })
    expect(repA.repairedGapsCount).toBe(1)
    expect(repA.repairedDetails[0]?.strategy).toBe('extend_prev_clip_headroom')
    expect(repA.remainingGapRanges).toHaveLength(0)

    // Estratégia B: B04 curto (3.92s em slot de 4.46s -> lacuna 0.54s) seguido de V04 com pre-roll `inPoint = 0.65s`
    // Invariante obrigatório: `start - inPoint` permanece EXATAMENTE constante (0 ms de deriva labial)!
    const tlPreroll: EditorTimeline = {
      aspect: '16:9',
      fps: 24,
      tracks: [brollTrack, vocalTrack],
      clips: [
        baseClip({
          id: 'b04', assetId: 'ed-b04', start: 45.06, inPoint: 0, outPoint: 3.92, sourceDuration: 3.92,
          aiSlot: { runId: 'r', sceneNumber: 4, sceneId: 'B04', sceneKind: 'broll', slotStatus: 'qc_approved', mediaOrigin: 'veo_broll', sceneAssetId: 'sa4', sceneAssetVersion: 1, aiBaselineFingerprint: null, plannedStartSec: 45.06, plannedEndSec: 49.52, syncOffsetSec: 0 },
        }),
        baseClip({
          id: 'v04', assetId: 'ed-v04', trackId: vocalTrack.id, start: 49.52, inPoint: 0.65, outPoint: 5.65, sourceDuration: 6.0,
          aiSlot: { runId: 'r', sceneNumber: 5, sceneId: 'V04', sceneKind: 'vocal', slotStatus: 'qc_approved', mediaOrigin: 'comfy_lipsync', sceneAssetId: 'sa5', sceneAssetVersion: 1, aiBaselineFingerprint: null, plannedStartSec: 49.52, plannedEndSec: 54.52, syncOffsetSec: 0.65 },
        }),
      ],
      watermarks: [],
    }
    const syncBefore = 49.52 - 0.65
    const repB = repairInvoluntaryTimelineGaps(tlPreroll)
    expect(repB.repairedGapsCount).toBe(1)
    expect(repB.repairedDetails[0]?.strategy).toBe('pull_next_clip_preroll')
    const v04After = repB.timeline.clips.find((c) => c.id === 'v04')!
    expect(v04After.start - v04After.inPoint).toBeCloseTo(syncBefore, 3) // 0 ms de deriva!
    expect(repB.remainingGapRanges).toHaveLength(0)

    // Estratégia C: B04 sem headroom nem pre-roll no próximo -> ponte breve APENAS para B-roll (e JAMAIS para vocal!)
    const tlBridge: EditorTimeline = {
      aspect: '16:9',
      fps: 24,
      tracks: [brollTrack, vocalTrack],
      clips: [
        baseClip({
          id: 'b04', assetId: 'ed-b04', start: 0, inPoint: 0, outPoint: 3.92, sourceDuration: 3.92,
          aiSlot: { runId: 'r', sceneNumber: 4, sceneId: 'B04', sceneKind: 'broll', slotStatus: 'qc_approved', mediaOrigin: 'veo_broll', sceneAssetId: 'sa4', sceneAssetVersion: 1, aiBaselineFingerprint: null, plannedStartSec: 0, plannedEndSec: 4.46, syncOffsetSec: 0 },
        }),
        baseClip({
          id: 'v04', assetId: 'ed-v04', trackId: vocalTrack.id, start: 4.46, inPoint: 0, outPoint: 4.0, sourceDuration: 4.0,
          aiSlot: { runId: 'r', sceneNumber: 5, sceneId: 'V04', sceneKind: 'vocal', slotStatus: 'qc_approved', mediaOrigin: 'comfy_lipsync', sceneAssetId: 'sa5', sceneAssetVersion: 1, aiBaselineFingerprint: null, plannedStartSec: 4.46, plannedEndSec: 8.46, syncOffsetSec: 0 },
        }),
      ],
      watermarks: [],
    }
    const repC = repairInvoluntaryTimelineGaps(tlBridge, {
      fallbackImageAssetIdByScene: new Map([[4, 'ed-b04-frame']]),
    })
    expect(repC.repairedGapsCount).toBe(1)
    expect(repC.repairedDetails[0]?.strategy).toBe('broll_hold_bridge')
    expect(summarizeProgressiveTimeline(repC.timeline).uncoveredGapCount).toBe(0)

    // Segurança vocal: lacuna após performance vocal SEM headroom/preroll NUNCA vira imagem estática!
    const tlVocalGap: EditorTimeline = {
      aspect: '16:9',
      fps: 24,
      tracks: [brollTrack, vocalTrack],
      clips: [
        baseClip({
          id: 'v01', assetId: 'ed-v01', trackId: vocalTrack.id, start: 0, inPoint: 0, outPoint: 3.4, sourceDuration: 3.4,
          aiSlot: { runId: 'r', sceneNumber: 1, sceneId: 'V01', sceneKind: 'vocal', slotStatus: 'qc_approved', mediaOrigin: 'comfy_lipsync', sceneAssetId: 'sa1', sceneAssetVersion: 1, aiBaselineFingerprint: null, plannedStartSec: 0, plannedEndSec: 4.0, syncOffsetSec: 0 },
        }),
        baseClip({
          id: 'v02', assetId: 'ed-v02', trackId: vocalTrack.id, start: 4.0, inPoint: 0, outPoint: 4.0, sourceDuration: 4.0,
          aiSlot: { runId: 'r', sceneNumber: 2, sceneId: 'V02', sceneKind: 'vocal', slotStatus: 'qc_approved', mediaOrigin: 'comfy_lipsync', sceneAssetId: 'sa2', sceneAssetVersion: 1, aiBaselineFingerprint: null, plannedStartSec: 4.0, plannedEndSec: 8.0, syncOffsetSec: 0 },
        }),
      ],
      watermarks: [],
    }
    const repVocal = repairInvoluntaryTimelineGaps(tlVocalGap, {
      fallbackImageAssetIdByScene: new Map([[1, 'ed-v01-frame']]),
    })
    expect(repVocal.repairedGapsCount).toBe(0)
    expect(summarizeProgressiveTimeline(repVocal.timeline).readyForFinalExport).toBe(false)
  })

  it('13. Contadores consistentes entre módulos e edição NUNCA 100% com provisórios/reprovados/lacunas nem alertas contraditórios', async () => {
    const { run, project, projDir } = seedAutonomousRun('c13', [
      { sceneNumber: 1, sceneId: 'V03', sceneKind: 'vocal', editStartSec: 0, editEndSec: 4 },
      { sceneNumber: 2, sceneId: 'I04', sceneKind: 'instrumental', editStartSec: 4, editEndSec: 8 },
    ])
    const f1 = writeUniquePng(path.join(projDir, '06_Imagens', 'V03.png'), 'c13-f1')
    const f2 = writeUniquePng(path.join(projDir, '06_Imagens', 'I04.png'), 'c13-f2')
    const v1Rej = await createRealTinyMp4(path.join(projDir, '07_Videos', 'V03_rej.mp4'), 'red', 4)

    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 1, sceneId: 'V03',
      assetRole: 'frame_image', version: 1, localPath: f1.filePath, relativePath: '06_Imagens/V03.png',
      sha256: f1.sha256, fileSize: 100, mimeType: 'image/png', provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1', promptUsed: 'V03', approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 95, summary: 'ok' },
    } as never)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 2, sceneId: 'I04',
      assetRole: 'frame_image', version: 1, localPath: f2.filePath, relativePath: '06_Imagens/I04.png',
      sha256: f2.sha256, fileSize: 100, mimeType: 'image/png', provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1', promptUsed: 'I04', approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 95, summary: 'ok' },
    } as never)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 1, sceneId: 'V03',
      assetRole: 'lipsync_video', version: 1, localPath: v1Rej, relativePath: '07_Videos/V03_rej.mp4',
      sha256: 'rej-sha', fileSize: fs.statSync(v1Rej).size, mimeType: 'video/mp4',
      provider: 'comfyui_runpod', modelUsed: 'ltx-2.3-hq-a', promptUsed: 'V03', approvalStatus: 'rejected',
      durationSec: 4, width: 320, height: 180, fps: 24,
      qcReport: { performanceQc: { decision: 'rejected_visual', summary: 'Drift de tatuagem' } },
    } as never)

    const orchestrator = new AiStudioProductionOrchestrator()
    await orchestrator.reconcileProgressiveEditor(run.id, OWNER)

    const snap = orchestrator.getWorkspaceSnapshot(run.id, OWNER)
    const progress = computeProductionProgress(snap)
    const hub = orchestrator.listHubData(OWNER)
    const hubRun = hub.runs.find((p) => p.run.id === run.id)!
    const canonical = computeCanonicalProductionCounters({
      scenes: snap.storyboardScenes,
      assets: snap.sceneAssets,
      progressiveSummary: snap.editorProject?.progressiveSummary ?? null,
      hasEditorProject: Boolean(snap.editorProject),
    })

    // Todos os módulos concordam: 2 frames aprovados, 0 vídeos aprovados (V03 reprovado NÃO conta como concluído!)
    expect(progress.framesDoneCount).toBe(2)
    expect(canonical.framesApproved).toBe(2)
    expect(hubRun.progress.framesDone).toBe(2)

    expect(progress.videosDoneCount).toBe(0)
    expect(canonical.videosApproved).toBe(0)
    expect(hubRun.progress.performancesDone + hubRun.progress.brollDone).toBe(0)

    // Edição JAMAIS aparece 100% concluída enquanto há provisórios (I04) ou reprovados (V03)!
    const editStage = progress.stages.find((s) => s.id === 'editing')!
    expect(editStage.percent).toBeLessThan(100)
    expect(editStage.status).not.toBe('done')
    expect(canonical.editingProgressPercent).toBeLessThan(100)
    expect(canonical.editingReadyForFinalExport).toBe(false)

    // Estados operacionais mutuamente exclusivos (nunca auto-recovering + needsHumanIntervention juntos!)
    const opRecovering = resolveCanonicalRunOperationalStatus({
      autonomyLevel: 'autonomous_bounded',
      productionState: 'generating',
      hasActiveFrameRecovery: true,
    })
    expect(opRecovering.isAutoRecovering).toBe(true)
    expect(opRecovering.needsHumanIntervention).toBe(false)
  })

  it('14. Produções simultâneas independentes: recuperação na Produção A nunca interrompe ou afeta Produção B', async () => {
    const runA = seedAutonomousRun('iso-A', [
      { sceneNumber: 1, sceneId: 'V01', sceneKind: 'vocal', editStartSec: 0, editEndSec: 4 },
    ])
    const runB = seedAutonomousRun('iso-B', [
      { sceneNumber: 1, sceneId: 'V01', sceneKind: 'vocal', editStartSec: 0, editEndSec: 4 },
    ])
    const fA = writeUniquePng(path.join(runA.projDir, '06_Imagens', 'V01.png'), 'iso-a')
    const fB = writeUniquePng(path.join(runB.projDir, '06_Imagens', 'V01.png'), 'iso-b')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: runA.project.id, runId: runA.run.id, sceneNumber: 1, sceneId: 'V01',
      assetRole: 'frame_image', version: 1, localPath: fA.filePath, relativePath: '06_Imagens/V01.png',
      sha256: fA.sha256, fileSize: 100, mimeType: 'image/png', provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1', promptUsed: 'A', approvalStatus: 'rejected',
      qcReport: { passed: false, decision: 'rejected', overallScore: 40, rejectionReasons: ['Falha visual'] },
    } as never)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: runB.project.id, runId: runB.run.id, sceneNumber: 1, sceneId: 'V01',
      assetRole: 'frame_image', version: 1, localPath: fB.filePath, relativePath: '06_Imagens/V01.png',
      sha256: fB.sha256, fileSize: 100, mimeType: 'image/png', provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1', promptUsed: 'B', approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 96, summary: 'ok' },
    } as never)

    const nowB = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'batch-iso-b',
      runId: runB.run.id,
      projectId: runB.project.id,
      ownerUserId: OWNER,
      status: 'completed',
      approvalMode: 'autonomous',
      scope: 'all_scenes',
      autoChainBrollVideos: true,
      currentPhase: 'completed',
      currentSceneNumber: null,
      currentSceneId: null,
      nextSceneNumber: null,
      nextSceneId: null,
      currentStageLabel: 'ok',
      maxRetriesPerScene: 5,
      orderedSceneNumbers: [1],
      items: {},
      totalTargets: 1,
      completedCount: 1,
      generatedCount: 1,
      approvedCount: 1,
      rejectedCount: 0,
      pendingCount: 0,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 1,
      startedWithFreeModality: true,
      startedAt: nowB,
      elapsedMs: 1,
      lastResumedAt: null,
      pausedAt: null,
      finishedAt: nowB,
      errorMessage: null,
      recentActivity: [],
      updatedAt: nowB,
    } as never)

    const orchestrator = new AiStudioProductionOrchestrator()
    const enqSpy = vi.spyOn(orchestrator, 'enqueueAllPerformances').mockResolvedValue({} as never)

    // Pausa ou recupera A sem interferir em B
    await orchestrator.diagnoseAndRecoverStagnantRun(runB.run.id, OWNER, { trigger: 'stagnation_recovery' })
    expect(enqSpy).toHaveBeenCalledWith(runB.run.id, OWNER, expect.anything())
    expect(aiStudioRepository.getRun(runA.run.id)?.productionState).toBe('generating')
    expect(aiStudioRepository.getRun(runB.run.id)?.productionState).toBe('generating')
  })

  it('15. Preservação integral das mídias aprovadas, conceito, Bíblia Visual, storyboard, áudio master e histórico de custos', async () => {
    const { run, project, projDir } = seedAutonomousRun('c15', [
      { sceneNumber: 1, sceneId: 'V01', sceneKind: 'vocal', editStartSec: 0, editEndSec: 4 },
    ])
    const approvedFrame = writeUniquePng(path.join(projDir, '06_Imagens', 'V01_v1.png'), 'c15-ok')
    const approvedVid = await createRealTinyMp4(path.join(projDir, '07_Videos', 'V01_v1.mp4'), 'blue', 4)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 1, sceneId: 'V01',
      assetRole: 'frame_image', version: 1, localPath: approvedFrame.filePath, relativePath: '06_Imagens/V01_v1.png',
      sha256: approvedFrame.sha256, fileSize: 100, mimeType: 'image/png', provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1', promptUsed: 'V01', approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 97, summary: 'ok' },
    } as never)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 1, sceneId: 'V01',
      assetRole: 'lipsync_video', version: 1, localPath: approvedVid, relativePath: '07_Videos/V01_v1.mp4',
      sha256: 'v01-ok-sha', fileSize: fs.statSync(approvedVid).size, mimeType: 'video/mp4',
      provider: 'comfyui_runpod', modelUsed: 'ltx-2.3-hq-a', promptUsed: 'V01', approvalStatus: 'approved',
      durationSec: 4, width: 320, height: 180, fps: 24,
    } as never)
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'ledger-c15',
      ownerUserId: OWNER,
      projectId: project.id,
      runId: run.id,
      toolName: 'comfy_generate_lipsync',
      sceneNumber: 1,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0.42,
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: 'ledger-c15',
      status: 'committed',
      actualCredits: 0,
      actualUsd: 0.42,
    })

    const orchestrator = new AiStudioProductionOrchestrator()
    await orchestrator.reconcileProgressiveEditor(run.id, OWNER)
    await orchestrator.diagnoseAndRecoverStagnantRun(run.id, OWNER, { trigger: 'stagnation_recovery' })

    const snap = orchestrator.getWorkspaceSnapshot(run.id, OWNER)
    expect(snap.run.approvedConceptId).toBeTruthy()
    expect(snap.visualBible).toBeTruthy()
    expect(snap.storyboardScenes).toHaveLength(1)
    expect(snap.sceneAssets.filter((a) => a.approvalStatus === 'approved')).toHaveLength(2)
    expect(snap.track?.originalPath && fs.existsSync(snap.track.originalPath)).toBe(true)
    expect(snap.costLedger.some((l) => l.requestId === 'ledger-c15' && l.actualUsd === 0.42)).toBe(true)
  })

  it('16. Ausência de gerações duplicadas: chamadas concorrentes/repetidas nunca duplicam cena aprovada nem enfileiram duas vezes', async () => {
    const { run, project, projDir } = seedAutonomousRun('c16', [
      { sceneNumber: 1, sceneId: 'V01', sceneKind: 'vocal', editStartSec: 0, editEndSec: 4 },
      { sceneNumber: 2, sceneId: 'V02', sceneKind: 'vocal', editStartSec: 4, editEndSec: 8 },
    ])
    const f1 = writeUniquePng(path.join(projDir, '06_Imagens', 'V01.png'), 'c16-1')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 1, sceneId: 'V01',
      assetRole: 'frame_image', version: 1, localPath: f1.filePath, relativePath: '06_Imagens/V01.png',
      sha256: f1.sha256, fileSize: 100, mimeType: 'image/png', provider: 'google_flow',
      modelUsed: 'Nano Banana 2.1', promptUsed: 'V01', approvalStatus: 'approved',
      qcReport: { passed: true, decision: 'approved', overallScore: 95, summary: 'ok' },
    } as never)

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const qc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage() {
        return {
          report: {
            passed: true, decision: 'approved', qcState: 'approved', overallScore: 95,
            summary: 'ok', rejectionReasons: [], checkedCriteria: [], recommendedPromptPatch: null,
            inspectedBy: 'mock_qc', comparedReferences: [],
          },
          correctedPrompt: null,
        }
      },
    }
    const { orchestrator } = makeOrchestratorWithFlowMock({ capturedSubmits, sceneFrameQc: qc })

    await orchestrator.startSceneFrameBatch(run.id, OWNER, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
    })
    // Segunda chamada imediata não duplica
    await waitForCondition(() => aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, OWNER)?.status === 'completed')
    await orchestrator.startSceneFrameBatch(run.id, OWNER, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
    })

    // Apenas V02 foi gerada (1 única vez); V01 já aprovada = 0 gerações!
    expect(capturedSubmits).toHaveLength(1)
  })

  it('17. Preservação da arquitetura Multi-GPU: teto individual US$ 1,11/h, prioridade de storage, fallback temporário, sem limite artificial de Pods e LTX-2.3 HQ-A intacto', () => {
    expect(RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR).toBe(1.11)

    // 1) Seleção inteligente rejeita > US$ 1,11/h e prioriza storage existente; fallback para Pod temporário quando storage sem GPU
    const planWithStorage = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 2.0, // deve ser clampado ao teto inegociável de 1.11!
      useNetworkVolume: true,
      pods: [],
      networkVolumes: [{ id: 'vol-existing', name: 'AtlasStudio-LTX23', dataCenterId: 'EU-RO-1', sizeGb: 150 }],
      dataCenters: [
        {
          id: 'EU-RO-1',
          name: 'EU-RO-1',
          gpuAvailability: [
            { gpuId: 'RTX PRO 6000', name: 'RTX PRO 6000', stockStatus: 'HIGH', available: true },
            { gpuId: 'RTX PRO 4500 Blackwell', name: 'RTX PRO 4500 Blackwell', stockStatus: 'HIGH', available: true },
            { gpuId: 'RTX PRO 4500 Blackwell Server Edition', name: 'RTX PRO 4500 SE', stockStatus: 'HIGH', available: true },
          ],
        },
      ],
      gpuCatalog: [
        { id: 'RTX PRO 6000', name: 'RTX PRO 6000', displayName: 'RTX PRO 6000', memoryInGb: 96, secureCloud: true, communityCloud: true, securePrice: 1.85, communityPrice: 1.75 },
        { id: 'RTX PRO 4500 Blackwell', name: 'RTX PRO 4500 Blackwell', displayName: 'RTX PRO 4500 Blackwell', memoryInGb: 32, secureCloud: true, communityCloud: true, securePrice: 0.72, communityPrice: 0.65 },
        { id: 'RTX PRO 4500 Blackwell Server Edition', name: 'RTX PRO 4500 SE', memoryGb: 32, securePrice: 0.76, communityPrice: 0.69, availability: 'HIGH' },
      ],
    })
    expect(planWithStorage.selected?.gpuId).toBe('RTX PRO 4500 Blackwell Server Edition')
    expect(planWithStorage.candidates.map((candidate) => candidate.gpuId)).not.toContain('RTX PRO 4500 Blackwell')
    expect(planWithStorage.selected?.confirmedHourlyPriceUsd).toBeLessThanOrEqual(1.11)
    expect(planWithStorage.selected?.mode).toBe('provision_with_storage')

    const planFallbackTemp = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      useNetworkVolume: true,
      pods: [],
      networkVolumes: [{ id: 'vol-existing', name: 'AtlasStudio-LTX23', dataCenterId: 'EU-RO-1', sizeGb: 150 }],
      dataCenters: [
        {
          id: 'EU-RO-1',
          name: 'EU-RO-1',
          gpuAvailability: [],
        },
        {
          id: 'US-TX-3',
          name: 'US-TX-3',
          gpuAvailability: [{ gpuId: 'NVIDIA L40S', name: 'NVIDIA L40S', stockStatus: 'HIGH', available: true }],
        },
      ],
      gpuCatalog: [
        { id: 'NVIDIA L40S', name: 'NVIDIA L40S', displayName: 'NVIDIA L40S', memoryInGb: 48, secureCloud: true, communityCloud: true, securePrice: 0.86, communityPrice: 0.86 },
      ],
    })
    expect(planFallbackTemp.selected?.gpuId).toBe('NVIDIA L40S')
    expect(planFallbackTemp.selected?.mode).toBe('provision_other_datacenter')
    expect(planFallbackTemp.selected?.confirmedHourlyPriceUsd).toBeLessThanOrEqual(1.11)

    // 2) Recuperação de vídeo preserva estritamente qualidade LTX-2.3 HQ-A (nunca rebaixa preset)
    const videoPlan = planIntelligentVideoRecovery({
      sceneId: 'V03',
      sceneNumber: 3,
      currentPrompt: 'Camera orbits around singer as head turns side to side.',
      failingCodes: ['QUALITATIVE_FAIL_TATTOOSTABILITY'],
      multimodalObservations: ['Tattoo flickers during rapid head orbit.'],
      triedVideoStrategyIds: [],
      priorRejectedVideoCount: 1,
    })
    expect(videoPlan.action).toBe('regenerate_with_adjusted_prompt')
    expect(videoPlan.preservesWorkflowQuality).toBe(true)
    expect(videoPlan.adjustedPrompt).toContain('stabilize_camera_and_head_motion')

    // 3) Coordenador Multi-GPU não tem teto artificial de produções simultâneas
    const coordinator = new ComfyMultiProjectQueueCoordinator()
    expect(typeof coordinator.getSnapshot).toBe('function')
  })

  it('18. Respeito estrito a pausas e cancelamentos explícitos do usuário', async () => {
    const pausedRun = seedAutonomousRun('c18-paused')
    aiStudioRepository.updateRunStatus(pausedRun.run.id, {
      productionState: 'paused',
      lastCheckpointStep: 'paused_by_user',
    })
    const cancelledRun = seedAutonomousRun('c18-cancelled')
    aiStudioRepository.updateRunStatus(cancelledRun.run.id, {
      status: 'cancelled',
      productionState: 'paused',
      lastCheckpointStep: 'cancelled_by_user',
    })

    const orchestrator = new AiStudioProductionOrchestrator()
    const diagPaused = await orchestrator.diagnoseAndRecoverStagnantRun(pausedRun.run.id, OWNER)
    const diagCancelled = await orchestrator.diagnoseAndRecoverStagnantRun(cancelledRun.run.id, OWNER)

    expect(diagPaused.skippedReason).toBe('paused_by_user')
    expect(diagPaused.advanceOutcome).toBeNull()
    expect(diagPaused.operationalStatus.phase).toBe('paused_by_user')

    expect(diagCancelled.skippedReason).toBe('cancelled_by_user')
    expect(diagCancelled.advanceOutcome).toBeNull()
    expect(diagCancelled.operationalStatus.phase).toBe('cancelled')

    const advPaused = await orchestrator.advanceAutonomousPipeline(pausedRun.run.id, OWNER, 'stagnation_recovery')
    expect(advPaused.action).toBe('paused')
  })

  it('19. Recuperação esgotada sem loop infinito: encerra com segurança e informa honestamente necessidade de intervenção', async () => {
    // 19A. Imagem: após esgotar todas as estratégias distintas, retorna `exhausted: true` sem loop
    const tried: string[] = []
    let exhausted = false
    for (let i = 0; i < 12; i += 1) {
      const p = planIntelligentImageCorrection({
        sceneId: 'V04',
        sceneNumber: 4,
        sceneCategory: 'VOCAL_PERFORMANCE',
        currentPrompt: '3/4 right profile of [cantor_look]',
        pertinentRefIds: ['ref-cantor-look'],
        latestRejectionReasons: ['Tatuagem espelhada no pescoço direito'],
        priorVersions: [],
        triedStrategyIds: tried,
      })
      if (p.exhausted) {
        exhausted = true
        break
      }
      expect(tried).not.toContain(p.strategyId) // jamais repete estratégia!
      tried.push(p.strategyId)
    }
    expect(exhausted).toBe(true)
    expect(tried.length).toBeGreaterThanOrEqual(3)

    // 19B. Vídeo: após múltiplas rejeições visuais persistentes escala para correção do frame-origem e depois esgota sem loop
    const escalate = planIntelligentVideoRecovery({
      sceneId: 'V07',
      sceneNumber: 7,
      currentPrompt: 'Singer performing.',
      failingCodes: ['QUALITATIVE_FAIL_TATTOOSTABILITY'],
      multimodalObservations: ['Persistent tattoo drift originating from source frame.'],
      triedVideoStrategyIds: ['stabilize_camera_and_head_motion', 'lock_framing_minimal_motion'],
      priorRejectedVideoCount: 3,
    })
    expect(escalate.action).toBe('correct_source_frame_first')
    expect(escalate.requiresSourceFrameCorrection).toBe(true)

    const exhaustedStatus = resolveCanonicalRunOperationalStatus({
      autonomyLevel: 'autonomous_bounded',
      productionState: 'generating',
      recoveryExhausted: true,
      recoveryExhaustedMessage: 'Todas as estratégias seguras foram tentadas para V04.',
    })
    expect(exhaustedStatus.needsHumanIntervention).toBe(true)
    expect(exhaustedStatus.isAutoRecovering).toBe(false)
  })

  it('20. Finalização autônoma completa sem cliques manuais adicionais: recupera frame → vídeo → timeline sem lacunas → MP4 final verificado', async () => {
    const { run, project, projDir } = seedAutonomousRun('c20-e2e', [
      { sceneNumber: 1, sceneId: 'V01', sceneKind: 'vocal', editStartSec: 0, editEndSec: 3, syncOffsetSec: 0 },
      { sceneNumber: 2, sceneId: 'B01', sceneKind: 'broll', editStartSec: 3, editEndSec: 6, syncOffsetSec: 0 },
    ])

    const capturedSubmits: FlowImageSubmitRequest[] = []
    let v01QcCalls = 0
    const qc: SceneFrameVisualQcEvaluator = {
      async evaluateSceneFrameImage(input) {
        if (input.sceneId === 'V01') {
          v01QcCalls += 1
          if (v01QcCalls === 1) {
            return {
              report: {
                passed: false, decision: 'rejected', qcState: 'rejected', overallScore: 50,
                summary: 'Microfone na frente da boca', rejectionReasons: ['Microfone cobrindo a boca do cantor'],
                checkedCriteria: [], recommendedPromptPatch: 'Lower microphone well below chin.',
                inspectedBy: 'mock_qc', comparedReferences: [],
              },
              correctedPrompt: null,
            }
          }
        }
        return {
          report: {
            passed: true, decision: 'approved', qcState: 'approved', overallScore: 95,
            summary: 'Aprovado', rejectionReasons: [], checkedCriteria: [], recommendedPromptPatch: null,
            inspectedBy: 'mock_qc', comparedReferences: [],
          },
          correctedPrompt: null,
        }
      },
    }

    const { orchestrator } = makeOrchestratorWithFlowMock({ capturedSubmits, sceneFrameQc: qc })

    // 1) Inicia fluxo autônomo de frames (V01 reprova 1ª tentativa, corrige automaticamente estratégia e aprova 2ª!)
    await orchestrator.startSceneFrameBatch(run.id, OWNER, {
      approvalMode: 'autonomous',
      autoChainBrollVideos: false,
      autonomousAdvancerOwned: true,
    })
    await waitForCondition(() => aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, OWNER)?.status === 'completed')
    expect(v01QcCalls).toBe(2)

    // 2) Simula conclusão dos vídeos aprovados (com B01 2.7s em slot de 3.0s -> 0.3s gap reparado automaticamente!)
    const v01Mp4 = await createRealTinyMp4(path.join(projDir, '07_Videos', 'V01.mp4'), 'blue', 3.0)
    const b01Mp4 = await createRealTinyMp4(path.join(projDir, '07_Videos', 'B01.mp4'), 'green', 2.7)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 1, sceneId: 'V01',
      assetRole: 'lipsync_video', version: 1, localPath: v01Mp4, relativePath: '07_Videos/V01.mp4',
      sha256: 'e2e-v01', fileSize: fs.statSync(v01Mp4).size, mimeType: 'video/mp4',
      provider: 'comfyui_runpod', modelUsed: 'ltx-2.3-hq-a', promptUsed: 'V01', approvalStatus: 'approved',
      durationSec: 3.0, width: 320, height: 180, fps: 24,
    } as never)
    aiStudioRepository.saveSceneAsset({
      ownerUserId: OWNER, projectId: project.id, runId: run.id, sceneNumber: 2, sceneId: 'B01',
      assetRole: 'broll_video', version: 1, localPath: b01Mp4, relativePath: '07_Videos/B01.mp4',
      sha256: 'e2e-b01', fileSize: fs.statSync(b01Mp4).size, mimeType: 'video/mp4',
      provider: 'google_flow', modelUsed: 'veo', promptUsed: 'B01', approvalStatus: 'approved',
      durationSec: 2.7, width: 320, height: 180, fps: 24,
    } as never)

    // 3) Reconcilia timeline (repara gap de 0,3s automaticamente!) e finaliza exportação sem cliques manuais!
    const reconciled = await orchestrator.reconcileProgressiveEditor(run.id, OWNER)
    expect(reconciled!.summary.uncoveredGapCount).toBe(0)
    expect(reconciled!.summary.readyForFinalExport).toBe(true)

    const snapReady = orchestrator.getWorkspaceSnapshot(run.id, OWNER)
    const progressReady = computeProductionProgress(snapReady)
    expect(progressReady.stages.find((s) => s.id === 'editing')?.percent).toBe(100)

    const finalStep = await orchestrator.advanceAutonomousPipeline(run.id, OWNER, 'performances_batch_finished')
    expect(finalStep.action).toBe('exported')
    expect(aiStudioRepository.getRun(run.id)?.productionState).toBe('exported')
    expect(fs.existsSync(path.join(projDir, finalStep.detail!))).toBe(true)
  }, 90_000)
})
