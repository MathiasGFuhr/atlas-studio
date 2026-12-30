import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import {
  cleanMusicalSectionLabel,
  extractDirectorBrollExpansionProposals,
  isUnsuitableI2vStartFrameReference,
  type CinematicBrollExpansionRequestRecord,
} from '../../../shared/creativeEngine/cinematicExpansion'
import {
  buildOpenCreativeDirectorPrompt,
  evaluateProfessionalQcScorecard,
} from '../../../shared/creativeEngine/montageLabAndDirector'
import { craftOriginalCinematicDirection } from '../../../shared/creativeEngine/cinematicMemory'
import { buildRichMusicalEditingMap } from '../../../shared/creativeEngine/mediaAndMusicIntelligence'
import { createEmptyTimeline, createEditorId, isPlaceholderClip, makeTrack } from '../../../shared/editor/timelineOps'
import type { EditorAsset, EditorClip, EditorTimeline } from '../../../shared/editor/types'
import { initDatabase, closeDatabase } from '../../db/database'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { AtlasToolsExecutor } from '../aiStudio/AtlasToolsExecutor'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'
import { UniversalAssetBridgeService } from '../creativeRuntime/UniversalAssetBridgeService'
import { runFfmpegResult } from '../audio/ffmpeg'
import {
  CinematicExpansionOrchestrator,
  insertApprovedBrollIntoTimeline,
} from './CinematicExpansionOrchestrator'
import { CinematicExpansionStore } from './CinematicExpansionStore'
import {
  FlowExpansionQueueBridge,
  type FlowExpansionProviderAdapter,
} from './FlowExpansionQueueBridge'
import { OpenCreativeEngineOrchestrator } from './OpenCreativeEngineOrchestrator'
import { MediaIntelligenceService } from './MediaIntelligenceService'
import { CreativeDirectorSessionStore } from './CreativeDirectorSessionStore'
import { AgenticEditorSessionSupervisor } from '../editor/AgenticEditorSessionSupervisor'
import type { CreativeDirectorSessionSnapshot } from '../../../shared/creativeEngine/sessionContracts'

let tmpRoot = ''
let sampleMp4Path = ''
let sampleWavPath = ''
let sampleImgPath = ''
let sheetImgPath = ''

async function createSampleMediaFiles(dir: string) {
  fs.mkdirSync(dir, { recursive: true })
  sampleMp4Path = path.join(dir, 'sample-broll.mp4')
  sampleWavPath = path.join(dir, 'sample-master.wav')
  sampleImgPath = path.join(dir, 'ref-p06-cais-origem_v2.jpg')
  sheetImgPath = path.join(dir, 'ref-p06-sheet-daniel-balsa_v1.jpg')

  await runFfmpegResult(
    [
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=640x360:rate=24:duration=4',
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-an',
      sampleMp4Path,
    ],
    { timeoutMs: 30_000, label: 'Test sample mp4' },
  )
  await runFfmpegResult(
    [
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=220:duration=30',
      '-ar',
      '48000',
      '-ac',
      '2',
      sampleWavPath,
    ],
    { timeoutMs: 30_000, label: 'Test sample wav' },
  )
  await runFfmpegResult(
    [
      '-y',
      '-hide_banner',
      '-f',
      'lavfi',
      '-i',
      'color=c=0x445566:s=320x180:d=0.1',
      '-frames:v',
      '1',
      sampleImgPath,
    ],
    { timeoutMs: 15_000, label: 'Test sample jpg' },
  )
  fs.copyFileSync(sampleImgPath, sheetImgPath)
}

function makeBaseTimelineWithPlaceholders(): { timeline: EditorTimeline; assets: EditorAsset[]; ed01Id: string } {
  const tl = createEmptyTimeline('16:9', 24)
  const overlayTrack = makeTrack('video', 'Overlay Gráfico · Code Lab')
  const titleTrack = makeTrack('text', 'Títulos & Créditos')
  const brollTrack = makeTrack('video', 'B-roll Veo (Mudo)')
  brollTrack.muted = true
  const mainTrack = makeTrack('video', 'Cenas Principais / LipSync (Mudo)')
  mainTrack.muted = true
  const audioTrack = makeTrack('audio', 'Master WAV Original (Travada)')
  audioTrack.locked = true
  tl.tracks = [overlayTrack, titleTrack, brollTrack, mainTrack, audioTrack]

  const audioAssetId = createEditorId()
  const v01AssetId = createEditorId()
  const v02AssetId = createEditorId()
  const ed01Id = createEditorId()

  const assets: EditorAsset[] = [
    {
      id: audioAssetId,
      projectId: 'p-reg',
      kind: 'audio',
      origin: 'file',
      name: 'Master.wav',
      sourcePath: sampleWavPath,
      duration: 30,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      createdAt: new Date().toISOString(),
    },
    {
      id: v01AssetId,
      projectId: 'p-reg',
      kind: 'video',
      origin: 'file',
      name: 'V01.mp4',
      sourcePath: sampleMp4Path,
      duration: 4,
      width: 640,
      height: 360,
      fps: 24,
      hasAudio: false,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      createdAt: new Date().toISOString(),
    },
    {
      id: v02AssetId,
      projectId: 'p-reg',
      kind: 'video',
      origin: 'file',
      name: 'V02.mp4',
      sourcePath: sampleMp4Path,
      duration: 4,
      width: 640,
      height: 360,
      fps: 24,
      hasAudio: false,
      proxyStatus: 'none',
      proxyPath: null,
      thumbsPath: null,
      thumbsCount: 0,
      thumbsTileWidth: 0,
      waveformPath: null,
      createdAt: new Date().toISOString(),
    },
  ]

  const placeholderEd01: EditorClip = {
    id: ed01Id,
    assetId: 'placeholder:ED-01',
    trackId: overlayTrack.id,
    start: 0,
    inPoint: 0,
    outPoint: 12,
    sourceDuration: 12,
    volume: 0,
    muted: true,
    fit: 'cover',
    scale: 1,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
    effects: [],
    animation: { inId: null, outId: null, comboId: null, inDuration: 0.4, outDuration: 0.4 },
    role: 'media',
    effectId: null,
    text: null,
    aiSlot: {
      runId: 'run-reg',
      sceneNumber: 1,
      sceneId: 'ED-01',
      sceneKind: 'broll',
      slotStatus: 'provisional',
      mediaOrigin: 'placeholder',
      sceneAssetId: null,
      sceneAssetVersion: null,
      syncOffsetSec: 0,
      plannedStartSec: 0,
      plannedEndSec: 12,
      musicalSection: 'Intro',
      qcNote: null,
      aiBaselineFingerprint: 'ph',
      manuallyLockedVersion: false,
    },
  }

  const v01Clip: EditorClip = {
    id: createEditorId(),
    assetId: v01AssetId,
    trackId: mainTrack.id,
    start: 12,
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
    animation: { inId: null, outId: null, comboId: null, inDuration: 0.4, outDuration: 0.4 },
    role: 'media',
    effectId: null,
    text: null,
    aiSlot: {
      runId: 'run-reg',
      sceneNumber: 2,
      sceneId: 'V01',
      sceneKind: 'vocal',
      slotStatus: 'qc_approved',
      mediaOrigin: 'lipsync_vocal',
      sceneAssetId: null,
      sceneAssetVersion: 1,
      syncOffsetSec: 0.25,
      plannedStartSec: 12,
      plannedEndSec: 16,
      musicalSection: 'Verso 1',
      qcNote: null,
      aiBaselineFingerprint: 'v01',
      manuallyLockedVersion: false,
    },
  }

  const ed02Placeholder: EditorClip = {
    ...placeholderEd01,
    id: createEditorId(),
    assetId: 'placeholder:ED-02',
    start: 16,
    outPoint: 6,
    sourceDuration: 6,
    aiSlot: {
      ...placeholderEd01.aiSlot!,
      sceneNumber: 3,
      sceneId: 'ED-02',
      plannedStartSec: 16,
      plannedEndSec: 22,
    },
  }

  const v02Clip: EditorClip = {
    ...v01Clip,
    id: createEditorId(),
    assetId: v02AssetId,
    start: 22,
    aiSlot: {
      ...v01Clip.aiSlot!,
      sceneNumber: 4,
      sceneId: 'V02',
      plannedStartSec: 22,
      plannedEndSec: 26,
    },
  }

  const audioClip: EditorClip = {
    id: createEditorId(),
    assetId: audioAssetId,
    trackId: audioTrack.id,
    start: 0,
    inPoint: 0,
    outPoint: 30,
    sourceDuration: 30,
    volume: 1,
    muted: false,
    fit: 'cover',
    scale: 1,
    opacity: 1,
    fadeIn: 0,
    fadeOut: 0,
    effects: [],
    animation: { inId: null, outId: null, comboId: null, inDuration: 0.4, outDuration: 0.4 },
    role: 'media',
    effectId: null,
    text: null,
    locked: true,
  }

  tl.clips = [audioClip, placeholderEd01, v01Clip, ed02Placeholder, v02Clip]
  return { timeline: tl, assets, ed01Id }
}

describe('AI Editor End-to-End Reliability Regression (Quando Eu Cavalgar Pra Casa forensics)', () => {
  beforeAll(async () => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ai-editor-reg-'))
    await initDatabase(path.join(tmpRoot, 'test.db'))
    await createSampleMediaFiles(path.join(tmpRoot, 'media'))
  }, 60_000)

  afterAll(() => {
    try {
      closeDatabase()
    } catch {
      /* ignore */
    }
    try {
      fs.rmSync(tmpRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it('1. extractDirectorBrollExpansionProposals aceita narrativePurpose, targetStartSec, durationSec, prompt, reservationId e placeholderClipId', () => {
    const claudeResponse = `Apliquei o título de abertura na timeline (v236). Agora estou fechando os B-rolls:

\`\`\`json
{
  "summary": "Direção 'Duas Margens, Uma Luz'",
  "cinematicBrollExpansions": [
    {
      "id": "BR-01",
      "reservationId": "ED-01",
      "placeholderClipId": "ph-ed01",
      "targetStartSec": 0.0,
      "durationSec": 6.5,
      "narrativePurpose": "Primeira imagem do filme: o rio antes de qualquer pessoa.",
      "prompt": "Cinematic 35mm film look, late afternoon under a bright diffuse overcast sky. Extremely low camera gliding slowly forward just a few centimeters above a wide grey-green river."
    },
    {
      "id": "BR-02",
      "reservationId": "ED-01",
      "placeholderClipId": "ph-ed01",
      "targetStartSec": 6.5,
      "durationSec": 6.0,
      "narrativePurpose": "Plantar o abrigo, o banco ocupado e a margem oposta distante.",
      "prompt": "Slow steady lateral dolly moving left to right behind a row of weathered concrete pillars inside a riverside ferry shelter, 35mm lens."
    }
  ]
}
\`\`\`
`
    const parsed = extractDirectorBrollExpansionProposals(claudeResponse)
    expect(parsed).toHaveLength(2)
    expect(parsed[0]!.artisticPurpose).toContain('Primeira imagem do filme')
    expect(parsed[0]!.suggestedTimestampSec).toBe(0)
    expect(parsed[0]!.desiredTimelineDurationSec).toBe(6.5)
    expect(parsed[0]!.reservationId).toBe('ED-01')
    expect(parsed[0]!.placeholderClipId).toBe('ph-ed01')
    expect(parsed[0]!.category).toBe('opening_closing')
    expect(parsed[1]!.suggestedTimestampSec).toBe(6.5)
    expect(parsed[1]!.desiredTimelineDurationSec).toBe(6)
    expect(parsed[1]!.reservationId).toBe('ED-01')
  })

  it('2. cleanMusicalSectionLabel limpa sufixos PERF-XX e isUnsuitableI2vStartFrameReference bloqueia pranchas multiângulo', () => {
    expect(
      cleanMusicalSectionLabel(
        'Primeiro verso · PERF-01 · canto · edição 24,86–28,34 s · geração 24,60–28,60...',
      ),
    ).toBe('Primeiro verso')
    expect(
      cleanMusicalSectionLabel('PERF-09 — A travessia cantada e a última certeza'),
    ).toBe('A travessia cantada e a última certeza')

    expect(
      isUnsuitableI2vStartFrameReference({
        refId: 'ref-p06-sheet-daniel-balsa',
        path: sheetImgPath,
        label: 'Daniel Balsa Multiângulo',
      }),
    ).toBe(true)
    expect(
      isUnsuitableI2vStartFrameReference({
        refId: 'perm-cantor-daniel_de_jesus',
        path: 'charactersheet-42e8a51b.jpg',
      }),
    ).toBe(true)
    expect(
      isUnsuitableI2vStartFrameReference({
        refId: 'ref-p06-cais-origem',
        path: sampleImgPath,
        label: 'Cais Origem Master',
      }),
    ).toBe(false)
  })

  it('3. buildOpenCreativeDirectorPrompt documenta explicitamente o schema de cinematicBrollExpansions e add_text_overlay', () => {
    const { timeline } = makeBaseTimelineWithPlaceholders()
    const musicalMap = buildRichMusicalEditingMap({ durationSec: 30, genreHint: 'western country waltz' })
    const brief = craftOriginalCinematicDirection({
      musicName: 'Quando Eu Cavalgar Pra Casa',
      artistName: 'Daniel de Jesus',
      genreOrStyle: 'western country waltz',
      musicalMap,
      memoryDiagnosis: {
        artistId: 'a1',
        analyzedProductionsCount: 0,
        identityAnchorsToPreserve: [],
        repetitionAlerts: [],
        avoidRepeatingEffects: [],
        avoidRepeatingTransitions: [],
        avoidRepeatingTitleTemplates: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        simplicityPermitted: true,
        summary: '',
      },
      researchPrinciples: [],
    })
    const prompt = buildOpenCreativeDirectorPrompt({
      projectName: 'Quando Eu Cavalgar Pra Casa',
      provider: 'claude',
      brief,
      musicalMap,
      mediaPackage: {
        provider: 'claude',
        supportsDirectVideoInput: false,
        supportsImageFramesInput: true,
        aiWatchedRawVideoDirectly: false,
        deliveryMode: 'metadata_only_uninspected',
        epistemicDisclosure: 'test',
        attachedImagePaths: [],
        structuredClipSummaries: [],
      },
      continuity: {
        analyzedClipsCount: 2,
        realMediaInspectedCount: 2,
        continuityScore: 90,
        issues: [],
        visualRepetitionRate: 0,
      },
      memoryDiagnosis: {
        artistId: 'a1',
        analyzedProductionsCount: 0,
        identityAnchorsToPreserve: [],
        repetitionAlerts: [],
        avoidRepeatingEffects: [],
        avoidRepeatingTransitions: [],
        avoidRepeatingTitleTemplates: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        simplicityPermitted: true,
        summary: '',
      },
      toolkitSnapshot: {
        generatedAt: new Date().toISOString(),
        tools: [],
        mcps: [],
        libraries: [],
        renderEngines: [],
        externalServices: [],
        supportedFormats: {
          videoIn: [],
          videoOut: [],
          alphaOverlay: [],
          audioIn: [],
          imageIn: [],
          timelineInterchange: [],
        },
        visualAnalysis: [],
        musicAnalysis: [],
        composition: [],
        mediaGeneration: [],
        customAdaptersCount: 0,
      },
      timeline,
      liveMcpTools: { attached: true, serverName: 'atlas_editor', exposedTools: ['timeline_apply_patch'] },
      flowExpansionContext: { authorized: true, allowNewImages: false, quantityMode: 'intelligent' },
    })

    expect(prompt).toContain('"cinematicBrollExpansions"?: [{ "artisticPurpose"')
    expect(prompt).toContain('"suggestedTimestampSec"')
    expect(prompt).toContain('"reservationId"')
    expect(prompt).toContain('durationSec')
  })

  it('4. FlowExpansionQueueBridge tolera timeouts transitórios no polling sem abandonar job em execução no FlowPilot', async () => {
    let pollCount = 0
    const adapter: FlowExpansionProviderAdapter = {
      async getCapabilities() {
        return null
      },
      async listFlowProjects() {
        return []
      },
      async inspectRemoteFlowProject() {
        return null
      },
      async getRemoteJob() {
        return null
      },
      async pollRemoteJobDetailed(remoteJobId) {
        pollCount += 1
        if (pollCount <= 3) {
          return {
            ok: false,
            notFound: false,
            transient: true,
            errorCode: 'FLOW_POLL_TRANSPORT_ERROR',
            errorMessage: 'This operation was aborted',
          }
        }
        if (pollCount === 4) {
          return { ok: true, job: { externalJobId: remoteJobId, status: 'running' } }
        }
        return {
          ok: true,
          job: {
            externalJobId: remoteJobId,
            status: 'completed',
            assets: [{ id: 'media-recovered-ok', uri: '/jobs/j1/files/0', mimeType: 'video/mp4' }],
          },
        }
      },
      async submitImageFrame() {
        return { ok: false, errorCode: 'NOT_USED' }
      },
      async submitBrollVideo() {
        return { ok: true, remoteJobId: '20261210-resilient-1', acceptedAt: new Date().toISOString(), submittedToFlow: true }
      },
      async downloadCompletedVideo({ outputDir }) {
        fs.mkdirSync(outputDir, { recursive: true })
        const dst = path.join(outputDir, 'resilient-broll.mp4')
        fs.copyFileSync(sampleMp4Path, dst)
        return { ok: true, localPath: dst, sha256: 'abc', remoteMediaId: 'media-recovered-ok' }
      },
    }

    const bridge = new FlowExpansionQueueBridge({
      governor: new FlowDispatchGovernor(),
      providerAdapter: adapter,
      pollIntervalMs: 5,
      maxPollCycles: 20,
      maxConsecutiveTransientPollErrors: 6,
    })

    const req: CinematicBrollExpansionRequestRecord = {
      expansionId: 'exp_resilient_1',
      productionId: 'prod-1',
      runId: 'run-1',
      editorProjectId: 'ed-1',
      creativeSessionId: 'sess-1',
      sceneId: 'EXP_B02',
      sceneNumber: 902,
      artisticPurpose: 'Plano narrativo de teste',
      category: 'narrative',
      creativeRationale: 'Teste de resiliência de polling',
      musicalSection: 'Verso 1',
      suggestedTimestampSec: 5,
      desiredTimelineDurationSec: 4,
      supportedModelDurationSec: 8,
      priority: 50,
      dependencies: [],
      generationStrategy: 'text_to_video',
      requiredReferenceIds: [],
      reusedReferencePath: null,
      imagePrompt: null,
      videoPrompt: 'Cinematic 50mm lens slow dolly across river dock at golden hour, natural light, no singing.',
      selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
      selectedImageModel: null,
      selectedModality: 'text_to_video',
      status: 'planned',
      providerAcceptedAt: null,
      remoteFlowProjectId: 'flow-proj-1',
      remoteFlowProjectUrl: 'https://flow.google.com/project/flow-proj-1',
      remoteImageJobId: null,
      remoteVideoJobId: null,
      remoteMediaId: null,
      resultingAssets: {
        generatedImagePath: null,
        videoPath: null,
        editorAssetId: null,
        sha256: null,
        actualDurationSec: null,
        width: null,
        height: null,
        fps: null,
      },
      attempts: [],
      qcResult: null,
      timelineInsertion: {
        strategy: 'cutaway_overlay',
        trackName: 'B-roll Veo (Mudo)',
        startSec: 5,
        durationSec: 4,
        preservesMasterAudio: true,
        preservesSyncOffset: true,
        avoidsOutOfSyncSingerMouth: true,
      },
      dedupeFingerprint: 'fp-resilient-1',
      maxAttempts: 2,
      showsSingerMouthingLyrics: false,
      requiresIdentityContinuity: false,
      preserveStageMap: false,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }

    const result = await bridge.executeSingleExpansionRequest({
      request: req,
      ownerUserId: 'local_default',
      flowModalityPolicy: 'auto',
      allowFlowNewImages: false,
      outputDir: path.join(tmpRoot, 'out-resilient'),
      onUpdate: () => {},
    })

    expect(pollCount).toBe(5)
    expect(result.status).toBe('approved')
    expect(result.resultingAssets.videoPath).toBeTruthy()
    expect(result.errorMessage).toBeNull()
  })

  it('5. reconcile recupera job marcado como failed mas já concluído no FlowPilot (caso EXP_B02) sem duplicar geração', async () => {
    const { timeline, ed01Id } = makeBaseTimelineWithPlaceholders()
    const ep = editorRepository.createProject({ name: 'Reg Recovery', aspect: '16:9' })
    editorRepository.updateProject(ep.id, { timeline })
    let submitCount = 0

    const adapter: FlowExpansionProviderAdapter = {
      async getCapabilities() {
        return null
      },
      async listFlowProjects() {
        return []
      },
      async inspectRemoteFlowProject() {
        return null
      },
      async getRemoteJob() {
        return null
      },
      async pollRemoteJobDetailed(remoteJobId) {
        return {
          ok: true,
          job: {
            externalJobId: remoteJobId,
            status: 'completed',
            assets: [{ id: 'f858d86e', uri: `/jobs/${remoteJobId}/files/0`, mimeType: 'video/mp4' }],
          },
        }
      },
      async submitImageFrame() {
        return { ok: false }
      },
      async submitBrollVideo() {
        submitCount += 1
        return { ok: true, remoteJobId: 'should-not-happen' }
      },
      async downloadCompletedVideo({ outputDir }) {
        fs.mkdirSync(outputDir, { recursive: true })
        const dst = path.join(outputDir, 'recovered-exp-b02.mp4')
        fs.copyFileSync(sampleMp4Path, dst)
        return { ok: true, localPath: dst, sha256: 'sha-ok', remoteMediaId: 'f858d86e' }
      },
    }

    const store = new CinematicExpansionStore(path.join(tmpRoot, 'store-recover'))
    const orch = new CinematicExpansionOrchestrator({
      store,
      flowBridge: new FlowExpansionQueueBridge({
        governor: new FlowDispatchGovernor(),
        providerAdapter: adapter,
        pollIntervalMs: 5,
      }),
      assetBridge: new UniversalAssetBridgeService(),
    })

    const saved = store.saveSession({
      sessionId: 'cexp_recover_b02',
      productionId: ep.id,
      runId: 'run-rec',
      editorProjectId: ep.id,
      artistId: 'artist-1',
      artistName: 'Daniel de Jesus',
      projectName: 'Quando Eu Cavalgar Pra Casa',
      providerUsed: 'claude',
      modelUsed: 'claude-opus-5-5',
      phase: 'completed',
      quantityMode: 'intelligent',
      requestedTargetCount: 1,
      achievedApprovedCount: 0,
      importedCount: 0,
      shortfallReason: 'Alcançados 0 de 1 novo(s) B-roll(s) aprovados: Não foi possível inspecionar...',
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      allowComfyPerformances: false,
      flowModalityPolicy: 'auto',
      boundRemoteFlowProjectId: 'f098ab96',
      boundRemoteFlowProjectTitle: 'Atlas AI Studio — Quando Eu Cavalgar Pra Casa',
      boundRemoteFlowProjectUrl: 'https://flow.google.com/project/f098ab96',
      autoInsertIntoTimeline: true,
      ownerUserId: 'local_default',
      outputRootDir: path.join(tmpRoot, 'recover-out-root'),
      requests: [
        {
          expansionId: 'exp_b02_rec',
          productionId: ep.id,
          runId: 'run-rec',
          editorProjectId: ep.id,
          creativeSessionId: 'cexp_recover_b02',
          sceneId: 'EXP_B02',
          sceneNumber: 902,
          artisticPurpose: 'Cena recuperada da intro',
          category: 'opening_closing',
          creativeRationale: 'Recuperação sem duplicar',
          musicalSection: 'Intro',
          suggestedTimestampSec: 0,
          desiredTimelineDurationSec: 4,
          supportedModelDurationSec: 8,
          priority: 50,
          dependencies: [],
          generationStrategy: 'text_to_video',
          requiredReferenceIds: [],
          reusedReferencePath: null,
          imagePrompt: null,
          videoPrompt: 'Cinematic 35mm river ferry mist dolly shot at golden hour, no singing.',
          selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
          selectedImageModel: null,
          selectedModality: 'text_to_video',
          status: 'failed',
          providerAcceptedAt: new Date().toISOString(),
          remoteFlowProjectId: 'f098ab96',
          remoteFlowProjectUrl: 'https://flow.google.com/project/f098ab96',
          remoteImageJobId: null,
          remoteVideoJobId: '20261210-133038900-1052',
          remoteMediaId: null,
          resultingAssets: {
            generatedImagePath: null,
            videoPath: null,
            editorAssetId: null,
            sha256: null,
            actualDurationSec: null,
            width: null,
            height: null,
            fps: null,
          },
          attempts: [],
          qcResult: null,
          timelineInsertion: {
            strategy: 'opening_hook',
            trackName: 'B-roll Veo (Mudo)',
            startSec: 0,
            durationSec: 4,
            reservationId: 'ED-01',
            placeholderClipId: ed01Id,
            preservesMasterAudio: true,
            preservesSyncOffset: true,
            avoidsOutOfSyncSingerMouth: true,
          },
          dedupeFingerprint: 'fp_rec_b02',
          maxAttempts: 3,
          showsSingerMouthingLyrics: false,
          requiresIdentityContinuity: false,
          preserveStageMap: false,
          errorMessage: 'Não foi possível inspecionar o projeto no Google Flow neste momento.',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      creativeDecisions: [],
      montageReview: null,
      resumableDirectorContext: {
        visualLanguage: 'Cinema contemplativo',
        narrativeStrategy: 'Narrativa ribeirinha',
        paletteSummary: 'Natural warm',
        genreOrStyle: 'western waltz',
        lyricsDigest: '',
        stageMapSummary: null,
        artistRules: [],
        avoidPatterns: [],
        baselineTimelineClipIds: [],
      },
      maxTotalDispatches: 6,
      totalDispatchesExecuted: 1,
      pausedAt: null,
      cancelledAt: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      completedAt: new Date().toISOString(),
    })

    const rec = await orch.reconcileApprovedExpansionsIntoEditor({ sessionId: saved.sessionId })
    expect(submitCount).toBe(0)
    expect(rec.newlyImportedCount).toBe(1)
    expect(rec.timelineUpdated).toBe(true)
    expect(rec.session?.requests[0]?.status).toBe('imported_to_timeline')
    expect(rec.session?.achievedApprovedCount).toBe(1)
    expect(rec.session?.shortfallReason).toBeNull()

    // Verifica que o B-roll foi inserido em `B-roll Veo (Mudo)` (NÃO em `Overlay Gráfico · Code Lab`)
    // e que o placeholder ED-01 [0..12s] foi reduzido para [4..12s]!
    const updatedProject = editorRepository.getProject(ep.id)!
    const brollTrack = updatedProject.timeline.tracks.find((t) => t.name === 'B-roll Veo (Mudo)')!
    const placedClip = updatedProject.timeline.clips.find((c) => c.id === rec.session?.requests[0]?.timelineInsertion.placedClipId)!
    expect(placedClip.trackId).toBe(brollTrack.id)
    const remainingEd01 = updatedProject.timeline.clips.find((c) => isPlaceholderClip(c) && c.aiSlot?.sceneId === 'ED-01')!
    expect(remainingEd01.start).toBeCloseTo(4, 2)
    expect(remainingEd01.outPoint).toBeCloseTo(8, 2)
  })

  it('6. insertApprovedBrollIntoTimeline remove totalmente placeholder ED-01 quando coberto em múltiplos planos', () => {
    const { timeline, ed01Id } = makeBaseTimelineWithPlaceholders()
    const makeReq = (sceneId: string, startSec: number, durationSec: number): CinematicBrollExpansionRequestRecord => ({
      expansionId: `exp_${sceneId}`,
      productionId: 'p1',
      runId: 'r1',
      editorProjectId: 'e1',
      creativeSessionId: 's1',
      sceneId,
      sceneNumber: 901,
      artisticPurpose: sceneId,
      category: 'opening_closing',
      creativeRationale: sceneId,
      musicalSection: 'Intro',
      suggestedTimestampSec: startSec,
      desiredTimelineDurationSec: durationSec,
      supportedModelDurationSec: 8,
      priority: 50,
      dependencies: [],
      generationStrategy: 'text_to_video',
      requiredReferenceIds: [],
      reusedReferencePath: null,
      imagePrompt: null,
      videoPrompt: 'Cinematic shot',
      selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
      selectedImageModel: null,
      selectedModality: 'text_to_video',
      status: 'approved',
      providerAcceptedAt: null,
      remoteFlowProjectId: null,
      remoteFlowProjectUrl: null,
      remoteImageJobId: null,
      remoteVideoJobId: null,
      remoteMediaId: null,
      resultingAssets: {
        generatedImagePath: null,
        videoPath: sampleMp4Path,
        editorAssetId: null,
        sha256: null,
        actualDurationSec: 8,
        width: 1280,
        height: 720,
        fps: 24,
      },
      attempts: [],
      qcResult: null,
      timelineInsertion: {
        strategy: 'opening_hook',
        trackName: 'B-roll Veo (Mudo)',
        startSec,
        durationSec,
        reservationId: 'ED-01',
        placeholderClipId: ed01Id,
        preservesMasterAudio: true,
        preservesSyncOffset: true,
        avoidsOutOfSyncSingerMouth: true,
      },
      dedupeFingerprint: `fp_${sceneId}`,
      maxAttempts: 3,
      showsSingerMouthingLyrics: false,
      requiresIdentityContinuity: false,
      preserveStageMap: false,
      errorMessage: null,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    })

    const step1 = insertApprovedBrollIntoTimeline({
      timeline,
      request: makeReq('EXP_B01', 0, 6),
      editorAssetId: 'a-b1',
      actualVideoDurationSec: 8,
    })
    const step2 = insertApprovedBrollIntoTimeline({
      timeline: step1.timeline,
      request: makeReq('EXP_B02', 6, 6),
      editorAssetId: 'a-b2',
      actualVideoDurationSec: 8,
    })

    expect(step2.timeline.clips.some((c) => isPlaceholderClip(c) && c.aiSlot?.sceneId === 'ED-01')).toBe(false)
    // ED-02 (16..22s) continua intacto
    expect(step2.timeline.clips.some((c) => isPlaceholderClip(c) && c.aiSlot?.sceneId === 'ED-02')).toBe(true)
  })

  it('7. produção pausada/finalizada não trava a expansão pedida no editor nem é despausada por ela, ignora pausados órfãos de sessão encerrada e nunca usa character sheet em I2V', async () => {
    const { timeline, assets } = makeBaseTimelineWithPlaceholders()
    const ep = editorRepository.createProject({ name: 'Reg Unpause', aspect: '16:9' })
    editorRepository.updateProject(ep.id, { timeline })
    const governor = new FlowDispatchGovernor()
    governor.pauseRun('run-finalized') // Simula `manually_finalized` prévio!
    expect(governor.isRunPaused('run-finalized')).toBe(true)

    const store = new CinematicExpansionStore(path.join(tmpRoot, 'store-unpause'))
    const adapter: FlowExpansionProviderAdapter = {
      async getCapabilities() {
        return null
      },
      async listFlowProjects() {
        return []
      },
      async inspectRemoteFlowProject() {
        return null
      },
      async getRemoteJob(id) {
        return {
          externalJobId: id,
          status: 'completed',
          assets: [{ id: 'm1', uri: `/jobs/${id}/files/0`, mimeType: 'video/mp4' }],
        }
      },
      async submitImageFrame() {
        return { ok: false }
      },
      async submitBrollVideo() {
        return { ok: true, remoteJobId: 'job-unpaused-1', acceptedAt: new Date().toISOString(), submittedToFlow: true }
      },
      async downloadCompletedVideo({ outputDir }) {
        fs.mkdirSync(outputDir, { recursive: true })
        const dst = path.join(outputDir, 'unpaused.mp4')
        fs.copyFileSync(sampleMp4Path, dst)
        return { ok: true, localPath: dst, sha256: 'sha1', remoteMediaId: 'm1' }
      },
    }
    const orch = new CinematicExpansionOrchestrator({
      store,
      flowBridge: new FlowExpansionQueueBridge({ governor, providerAdapter: adapter, pollIntervalMs: 5 }),
      assetBridge: new UniversalAssetBridgeService(),
    })

    const musicalMap = buildRichMusicalEditingMap({ durationSec: 30, genreHint: 'western' })
    const brief = craftOriginalCinematicDirection({
      musicName: 'Teste',
      artistName: 'Daniel de Jesus',
      genreOrStyle: 'western',
      musicalMap,
      memoryDiagnosis: {
        artistId: 'a1',
        analyzedProductionsCount: 0,
        identityAnchorsToPreserve: [],
        repetitionAlerts: [],
        avoidRepeatingEffects: [],
        avoidRepeatingTransitions: [],
        avoidRepeatingTitleTemplates: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        simplicityPermitted: true,
        summary: '',
      },
      researchPrinciples: [],
    })

    // Sessão antiga `completed` com request `paused` órfão
    const stale = await orch.planAndLaunchExpansion({
      productionId: ep.id,
      runId: 'run-finalized',
      editorProjectId: ep.id,
      ownerUserId: 'local_default',
      projectName: 'Teste',
      artistId: 'a1',
      artistName: 'Daniel de Jesus',
      genreOrStyle: 'western',
      providerUsed: 'claude',
      modelUsed: 'claude-opus-5-5',
      timeline,
      assets,
      musicalMap,
      continuity: { analyzedClipsCount: 2, realMediaInspectedCount: 2, continuityScore: 90, issues: [], visualRepetitionRate: 0 },
      brief,
      memoryDiagnosis: {
        artistId: 'a1',
        analyzedProductionsCount: 0,
        identityAnchorsToPreserve: [],
        repetitionAlerts: [],
        avoidRepeatingEffects: [],
        avoidRepeatingTransitions: [],
        avoidRepeatingTitleTemplates: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        simplicityPermitted: true,
        summary: '',
      },
      directorProposals: [
        {
          artisticPurpose: 'Abertura no rio',
          category: 'opening_closing',
          creativeRationale: 'Abertura',
          musicalSection: 'Intro',
          suggestedTimestampSec: 0,
          desiredTimelineDurationSec: 5,
          videoPrompt: 'Cinematic 35mm low dolly over misty river ferry at dusk, natural light, no singing.',
          requiresIdentityContinuity: true,
        },
      ],
      approvedReferencePaths: [
        { refId: 'ref-p06-sheet-daniel-balsa', path: sheetImgPath, label: 'Daniel Multiângulo' },
        { refId: 'ref-p06-cais-origem', path: sampleImgPath, label: 'Cais Origem' },
      ],
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-unpause',
      outputRootDir: path.join(tmpRoot, 'out-unpause-1'),
      planOnly: true,
    })
    // Simula sessão antiga encerrada com item pausado
    store.saveSession({
      ...stale,
      phase: 'completed',
      requests: stale.requests.map((r) => ({ ...r, status: 'paused' as const })),
    })

    // Nova sessão NÃO deve deduplicar o item pausado órfão, DEVE despausar o governador e escolher `ref-p06-cais-origem` (não a sheet)!
    const fresh = await orch.planAndLaunchExpansion({
      productionId: ep.id,
      runId: 'run-finalized',
      editorProjectId: ep.id,
      ownerUserId: 'local_default',
      projectName: 'Teste',
      artistId: 'a1',
      artistName: 'Daniel de Jesus',
      genreOrStyle: 'western',
      providerUsed: 'claude',
      modelUsed: 'claude-opus-5-5',
      timeline,
      assets,
      musicalMap,
      continuity: { analyzedClipsCount: 2, realMediaInspectedCount: 2, continuityScore: 90, issues: [], visualRepetitionRate: 0 },
      brief,
      memoryDiagnosis: {
        artistId: 'a1',
        analyzedProductionsCount: 0,
        identityAnchorsToPreserve: [],
        repetitionAlerts: [],
        avoidRepeatingEffects: [],
        avoidRepeatingTransitions: [],
        avoidRepeatingTitleTemplates: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        simplicityPermitted: true,
        summary: '',
      },
      directorProposals: [
        {
          artisticPurpose: 'Abertura no rio',
          category: 'opening_closing',
          creativeRationale: 'Abertura',
          musicalSection: 'Intro',
          suggestedTimestampSec: 0,
          desiredTimelineDurationSec: 5,
          videoPrompt: 'Cinematic 35mm low dolly over misty river ferry at dusk, natural light, no singing.',
          requiresIdentityContinuity: true,
        },
      ],
      approvedReferencePaths: [
        { refId: 'ref-p06-sheet-daniel-balsa', path: sheetImgPath, label: 'Daniel Multiângulo' },
        { refId: 'ref-p06-cais-origem', path: sampleImgPath, label: 'Cais Origem' },
      ],
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      quantityMode: 'custom',
      customCount: 1,
      selectedVideoModel: 'Veo 3.1 - Lite [Lower Priority]',
      explicitFlowProjectId: 'flow-proj-unpause',
      outputRootDir: path.join(tmpRoot, 'out-unpause-2'),
      planOnly: false,
    })

    expect(governor.isRunPaused('run-finalized')).toBe(true)
    expect(fresh.requests).toHaveLength(1)
    expect(fresh.requests[0]!.reusedReferencePath).toBe(sampleImgPath)
    const settled = await orch.waitForSessionSettlement(fresh.sessionId)
    expect(settled?.importedCount).toBe(1)
  })

  it('8. QC 17 trata placeholders cobertos por expansão Flow ativa como warning (não erro 35/100) e OpenCreativeEngine marca timelineMutatedInMemory quando aplica colorGradingPlan em modo agentic', async () => {
    const { timeline, assets } = makeBaseTimelineWithPlaceholders()
    const musicalMap = buildRichMusicalEditingMap({ durationSec: 30, genreHint: 'western' })
    const brief = craftOriginalCinematicDirection({
      musicName: 'Teste QC',
      artistName: 'Daniel de Jesus',
      genreOrStyle: 'western',
      musicalMap,
      memoryDiagnosis: {
        artistId: 'a1',
        analyzedProductionsCount: 0,
        identityAnchorsToPreserve: [],
        repetitionAlerts: [],
        avoidRepeatingEffects: [],
        avoidRepeatingTransitions: [],
        avoidRepeatingTitleTemplates: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        simplicityPermitted: true,
        summary: '',
      },
      researchPrinciples: [],
    })

    // Sem expansão pendente -> lacuna ED-02 (16..22s) continua sendo erro real
    const qcWithoutPending = evaluateProfessionalQcScorecard({
      timeline,
      assets,
      brief,
      continuity: { analyzedClipsCount: 2, realMediaInspectedCount: 2, continuityScore: 90, issues: [], visualRepetitionRate: 0 },
      memoryDiagnosis: {
        artistId: 'a1',
        analyzedProductionsCount: 0,
        identityAnchorsToPreserve: [],
        repetitionAlerts: [],
        avoidRepeatingEffects: [],
        avoidRepeatingTransitions: [],
        avoidRepeatingTitleTemplates: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        simplicityPermitted: true,
        summary: '',
      },
      realInspectionPerformed: true,
      pendingExpansionRequestsCount: 0,
    })
    expect(qcWithoutPending.defects.some((d) => d.code === 'QC_TIMELINE_VISUAL_GAPS' && d.severity === 'error')).toBe(true)

    // Com expansão Flow ativa planejada -> vira warning honesto QC_PENDING_EXPANSION_PLACEHOLDERS
    const qcWithPending = evaluateProfessionalQcScorecard({
      timeline,
      assets,
      brief,
      continuity: { analyzedClipsCount: 2, realMediaInspectedCount: 2, continuityScore: 90, issues: [], visualRepetitionRate: 0 },
      memoryDiagnosis: {
        artistId: 'a1',
        analyzedProductionsCount: 0,
        identityAnchorsToPreserve: [],
        repetitionAlerts: [],
        avoidRepeatingEffects: [],
        avoidRepeatingTransitions: [],
        avoidRepeatingTitleTemplates: [],
        avoidRepeatingOpeningPatterns: [],
        avoidRepeatingEndingPatterns: [],
        simplicityPermitted: true,
        summary: '',
      },
      realInspectionPerformed: true,
      pendingExpansionRequestsCount: 2,
    })
    expect(qcWithPending.defects.some((d) => d.code === 'QC_PENDING_EXPANSION_PLACEHOLDERS' && d.severity === 'warning')).toBe(true)
    expect(qcWithPending.defects.some((d) => d.code === 'QC_TIMELINE_VISUAL_GAPS')).toBe(false)
    expect(qcWithPending.criteria.technicalIntegrity).toBeGreaterThanOrEqual(80)

    // OpenCreativeEngineOrchestrator marca timelineMutatedInMemory quando colorGradingPlan é aplicado em modo agentic
    const v01Clip = timeline.clips.find((c) => c.aiSlot?.sceneId === 'V01')!
    const orch = new OpenCreativeEngineOrchestrator({
      memoryRoot: path.join(tmpRoot, 'mem-oce'),
      workRoot: path.join(tmpRoot, 'work-oce'),
    })
    const snap = await orch.directProduction({
      projectId: 'proj-mut-test',
      projectName: 'Teste Mutação',
      artistId: 'a1',
      artistName: 'Daniel de Jesus',
      genreOrStyle: 'western',
      timeline,
      assets,
      provider: 'claude',
      autonomyMode: 'full_creative_director',
      agenticWorkspaceMode: true,
      skipMediaRenderInFastMode: true,
      permissions: { allowFlowExpansion: false, allowStockFootageSearch: false, allowWebResearch: false },
      invokeAiProvider: async () => ({
        rawText: JSON.stringify({
          summary: 'Cor contextual aplicada em V01.',
          editorialNotes: ['Cor aplicada'],
          operations: [],
          colorGradingPlan: [{ clipId: v01Clip.id, exposure: 0.06, contrast: 1.08, temperature: 5400, lookName: 'River Gold' }],
        }),
        modelUsed: 'claude-opus-5-5',
        canonicalModel: 'claude-opus-5-5',
      }),
    })
    expect(snap.agenticTimelineAuthored).toBe(true)
    expect(snap.timelineMutatedInMemory).toBe(true)
    const gradedV01 = snap.finalTimeline.clips.find((c) => c.id === v01Clip.id)!
    expect(gradedV01.colorGrade?.lookName).toBe('River Gold')
  }, 60_000)

  it('9. AtlasToolsExecutor timeline_apply_patch aceita editorProjectId como projectId em run vinculada e normaliza duration -> durationSec em add_text_overlay', async () => {
    const channel = channelRepository.create({ name: 'Daniel de Jesus' })
    const musicProj = projectRepository.create({
      name: 'Quando Eu Cavalgar Test',
      projectType: 'music',
      channelId: channel.id,
    })
    const { timeline } = makeBaseTimelineWithPlaceholders()
    const edProj = editorRepository.createProject({
      name: 'Quando Eu Cavalgar · Montagem',
      aspect: '16:9',
      musicProjectId: musicProj.id,
    })
    editorRepository.updateProject(edProj.id, { timeline })
    const versioned = aiStudioRepository.getEditorTimelineWithVersion(edProj.id)!
    const executor = new AtlasToolsExecutor()

    const res = await executor.execute('timeline_apply_patch', {
      // Simula exatamente o que Claude enviou: editorProjectId no campo projectId + `duration` em vez de `durationSec`!
      projectId: edProj.id,
      editorProjectId: edProj.id,
      requestId: `req-mcp-ergo-${Date.now()}`,
      expectedVersion: versioned.version,
      reason: 'Adicionar título de abertura',
      operations: [
        {
          op: 'add_text_overlay',
          start: 17,
          duration: 6.4,
          title: 'Quando Eu Cavalgar Pra Casa',
          subtitle: 'Daniel de Jesus',
          templateId: 'title-chapter',
        },
      ],
    })

    expect(res.status).toBe('ok')
    const after = editorRepository.getProject(edProj.id)!
    const addedTitle = after.timeline.clips.find((c) => c.role === 'text' && c.text?.title === 'Quando Eu Cavalgar Pra Casa')
    expect(addedTitle).toBeTruthy()
    expect(addedTitle!.start).toBeCloseTo(17, 2)
    expect(addedTitle!.outPoint).toBeCloseTo(6.4, 2)
  })

  it('10. MediaIntelligenceService não acusa cartão estático de encerramento (closing-credits-outro) como frozen_clip', async () => {
    const staticOutroPath = path.join(tmpRoot, 'media', 'closing-credits-outro.mp4')
    await runFfmpegResult(
      [
        '-y',
        '-hide_banner',
        '-f',
        'lavfi',
        '-i',
        'color=c=0x111111:s=640x360:rate=24:d=3',
        '-c:v',
        'libx264',
        '-pix_fmt',
        'yuv420p',
        '-an',
        staticOutroPath,
      ],
      { timeoutMs: 25_000, label: 'Test static outro mp4' },
    )

    const { timeline, assets } = makeBaseTimelineWithPlaceholders()
    const overlayTrack = timeline.tracks.find((t) => t.name === 'Overlay Gráfico · Code Lab')!
    const outroAssetId = createEditorId()
    const nextAssets: EditorAsset[] = [
      ...assets,
      {
        id: outroAssetId,
        projectId: 'p-reg',
        kind: 'video',
        origin: 'file',
        name: 'Créditos Finais · Encerramento',
        sourcePath: staticOutroPath,
        duration: 3,
        width: 640,
        height: 360,
        fps: 24,
        hasAudio: false,
        proxyStatus: 'none',
        proxyPath: null,
        thumbsPath: null,
        thumbsCount: 0,
        thumbsTileWidth: 0,
        waveformPath: null,
        createdAt: new Date().toISOString(),
      },
    ]
    const nextTimeline: EditorTimeline = {
      ...timeline,
      clips: [
        ...timeline.clips,
        {
          id: createEditorId(),
          assetId: outroAssetId,
          trackId: overlayTrack.id,
          start: 26,
          inPoint: 0,
          outPoint: 3,
          sourceDuration: 3,
          volume: 0,
          muted: true,
          fit: 'cover',
          scale: 1,
          opacity: 1,
          fadeIn: 0,
          fadeOut: 0,
          effects: [],
          animation: { inId: null, outId: null, comboId: null, inDuration: 0.4, outDuration: 0.4 },
          role: 'media',
          effectId: null,
          text: null,
          creativeMeta: { origin: 'creative_code_lab', recipeId: 'closing-credits-outro' },
        },
      ],
    }

    const mediaIntel = new MediaIntelligenceService()
    const inspected = await mediaIntel.inspectTimelineAndPackage({
      timeline: nextTimeline,
      assets: nextAssets,
      outputDir: path.join(tmpRoot, 'media-intel-outro'),
      provider: 'claude',
    })
    expect(inspected.continuity.issues.some((i) => i.kind === 'frozen_clip')).toBe(false)
  }, 60_000)

  it('12. AgenticEditorSessionSupervisor isola nova sessão de outro provedor (não herda modelo, externalSessionId, brief ou QC da sessão anterior)', async () => {
    const store = new CreativeDirectorSessionStore(path.join(tmpRoot, 'supervisor-isolation'))
    let callIdx = 0
    const supervisor = new AgenticEditorSessionSupervisor(
      async (req) => {
        callIdx += 1
        if (callIdx === 1) {
          const completedSnap = {
            sessionId: 'sess-claude-1',
            projectId: req.projectId,
            runId: 'run-1',
            projectName: 'Quando Eu Cavalgar',
            artistId: 'artist-daniel',
            artistName: 'Daniel de Jesus',
            providerUsed: 'claude',
            modelUsed: 'claude-opus-5-5',
            canonicalModelUsed: 'claude-opus-5-5',
            costNote: 'Claude Pro',
            externalSessionId: 'claude-ext-sess-999',
            autonomyMode: 'full_creative_director',
            autonomousModeCleanUi: true,
            status: 'completed',
            operationalStage: 'completed',
            startedAt: new Date().toISOString(),
            completedAt: new Date().toISOString(),
            brief: {
              briefId: 'brief-claude',
              musicName: 'Quando Eu Cavalgar',
              artistName: 'Daniel de Jesus',
              visualLanguage: 'Direção autoral antiga do Claude',
              emotionalIntent: 'Calor',
              narrativeStrategy: 'Fio vocal',
              editingRhythm: { cadenceDescription: '', targetShotDurationSec: { min: 4, max: 8 }, restraintPreferred: true, avoidMechanicalBeatCutting: true },
              photographicTreatment: {
                lookDescription: 'Quente',
                baseColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600, lookName: 'Intimate Natural Warmth' },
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
            toolkitSnapshot: {
              generatedAt: new Date().toISOString(),
              tools: [],
              mcps: [],
              libraries: [],
              renderEngines: [],
              externalServices: [],
              supportedFormats: { videoIn: [], videoOut: [], alphaOverlay: [], audioIn: [], imageIn: [], timelineInterchange: [] },
              visualAnalysis: [],
              musicAnalysis: [],
              composition: [],
              mediaGeneration: [],
              customAdaptersCount: 0,
            },
            musicalMap: buildRichMusicalEditingMap({ durationSec: 60, estimatedBpm: 80 }),
            mediaPackage: { provider: 'claude', supportsDirectVideoInput: false, supportsImageFramesInput: true, aiWatchedRawVideoDirectly: false, deliveryMode: 'metadata_only_uninspected', epistemicDisclosure: '', attachedImagePaths: [], structuredClipSummaries: [] },
            continuity: { analyzedClipsCount: 9, realMediaInspectedCount: 9, continuityScore: 90, issues: [], visualRepetitionRate: 0 },
            memoryDiagnosis: { artistId: 'artist-daniel', analyzedProductionsCount: 1, identityAnchorsToPreserve: [], repetitionAlerts: [], avoidRepeatingEffects: [], avoidRepeatingTransitions: [], avoidRepeatingTitleTemplates: [], avoidRepeatingOpeningPatterns: [], avoidRepeatingEndingPatterns: [], simplicityPermitted: true, summary: '' },
            researchReferences: [],
            stockProvenance: [],
            expansionJobs: [],
            customCompositions: [],
            montageExperiment: { experimentSection: 'OK', comparedVariants: [], winnerVariantId: 'agentic_authored', selectionRationale: 'Claude', createdAt: new Date().toISOString() },
            refinementCycles: [],
            qcScorecard: { approved: false, realInspectionPerformed: true, overallScore: 82, criteria: {}, defects: [{ id: 'd1', severity: 'major', criterion: 'narrativeCoherence', message: 'Reserva antiga', suggestedFix: '' }], summary: 'QC antigo Claude' },
            creativeDecisions: ['Decisão antiga Claude'],
            improvementsApplied: [],
            selfHealingEvents: [],
            openDirectorPrompt: '',
            finalTimeline: createEmptyTimeline('16:9'),
            addedEditorAssets: [],
          } as unknown as CreativeDirectorSessionSnapshot
          return {
            ok: true,
            silentSwitchBlocked: false,
            session: completedSnap,
            appliedToProject: true,
            error: null,
          }
        }
        return {
          ok: false,
          silentSwitchBlocked: false,
          session: null,
          appliedToProject: false,
          error: 'Falha simulada no Antigravity.',
        }
      },
      { store },
    )

    supervisor.startSession({
      projectId: 'proj-iso-1',
      provider: 'claude',
      autonomyMode: 'full_creative_director',
      instruction: 'Primeira tentativa Claude',
    })
    const settledClaude = await supervisor.waitForProjectSettlement('proj-iso-1')
    expect(settledClaude?.status).toBe('completed')
    expect(settledClaude?.externalSessionId).toBe('claude-ext-sess-999')

    // Agora inicia nova sessão com Antigravity que falha: JAMAIS pode herdar dados da sessão Claude!
    supervisor.startSession({
      projectId: 'proj-iso-1',
      provider: 'antigravity',
      autonomyMode: 'full_creative_director',
      instruction: 'Segunda tentativa Antigravity',
    })
    const settledAgy = await supervisor.waitForProjectSettlement('proj-iso-1')
    expect(settledAgy?.status).toBe('failed')
    expect(settledAgy?.providerUsed).toBe('antigravity')
    expect(settledAgy?.modelUsed).toBeNull()
    expect(settledAgy?.externalSessionId).toBeNull()
    expect(settledAgy?.snapshot?.canonicalModelUsed).toBeNull()
    expect(settledAgy?.snapshot?.costNote).toBeNull()
    expect(settledAgy?.snapshot?.qcScorecard.overallScore).toBe(0)
    expect(settledAgy?.snapshot?.qcScorecard.realInspectionPerformed).toBe(false)
    expect(settledAgy?.snapshot?.brief.visualLanguage).not.toContain('Direção autoral antiga do Claude')
    expect(settledAgy?.snapshot?.artistName).toBe('Daniel de Jesus')
  })

  it('13. Expansão cancelada com remoteVideoJobId já concluído recupera MP4 na reconciliação e permite reativação explícita sem re-disparo no boot', async () => {
    const ch = channelRepository.create({ name: 'Canal Regressão Cancelada', slug: 'canal-reg-cancel', niche: 'Gospel' })
    const edProject = editorRepository.createProject({
      name: 'Projeto Cancelado Recuperável',
      channelId: ch.id,
      channelName: ch.name,
      timeline: makeBaseTimelineWithPlaceholders().timeline,
    })

    const expStore = new CinematicExpansionStore(path.join(tmpRoot, 'exp-cancel-recover'))
    let submitCount = 0
    const adapter: FlowExpansionProviderAdapter = {
      resolveProjectBinding: async () => ({
        flowProjectId: 'flow-proj-cancel-rec',
        projectTitle: 'Projeto Cancelado',
        projectUrl: 'https://flow.google.com/project/flow-proj-cancel-rec',
        decision: 'reused_bound',
        reason: 'ok',
      }),
      submitImageGeneration: async () => ({ ok: false, errorCode: 'UNUSED' }),
      submitVideoGeneration: async () => {
        submitCount += 1
        return {
          ok: true,
          remoteJobId: `job-new-${submitCount}`,
          status: 'completed',
          assets: [{ localPath: sampleMp4Path, kind: 'video', mediaId: `media-new-${submitCount}` }],
        }
      },
      getRemoteJob: async (jobId) => ({
        externalJobId: jobId,
        status: 'completed',
        assets: [{ localPath: sampleMp4Path, kind: 'video', mediaId: 'media-preexisting-done' }],
      }),
      inspectRemoteFlowProject: async () => null,
      downloadCompletedVideo: async ({ outputDir, request }) => {
        fs.mkdirSync(outputDir, { recursive: true })
        const dest = path.join(outputDir, `${request.sceneId}_recovered.mp4`)
        fs.copyFileSync(sampleMp4Path, dest)
        return { ok: true, localPath: dest, sha256: 'abc123', remoteMediaId: 'media-preexisting-done' }
      },
      downloadCompletedImage: async () => ({ ok: false, errorCode: 'UNUSED' }),
    }

    const orch = new CinematicExpansionOrchestrator({
      store: expStore,
      flowBridge: new FlowExpansionQueueBridge({
        governor: new FlowDispatchGovernor(),
        providerAdapter: adapter,
        pollIntervalMs: 5,
      }),
      assetBridge: new UniversalAssetBridgeService(),
    })

    const now = new Date().toISOString()
    const baseReq: CinematicBrollExpansionRequestRecord = {
      expansionId: 'exp_cancelled_done_1',
      productionId: edProject.id,
      runId: null,
      editorProjectId: edProject.id,
      creativeSessionId: 'cexp_cancelled_rec_1',
      sceneId: 'EXP_B01',
      sceneNumber: 901,
      artisticPurpose: 'Intro plano 1 — rio ao entardecer',
      category: 'opening_closing',
      creativeRationale: 'Abertura contemplativa',
      musicalSection: 'Intro',
      suggestedTimestampSec: 0,
      desiredTimelineDurationSec: 4,
      supportedModelDurationSec: 8,
      priority: 50,
      dependencies: [],
      generationStrategy: 'text_to_video',
      requiredReferenceIds: [],
      reusedReferencePath: null,
      imagePrompt: null,
      videoPrompt: 'Wide river at golden hour with slow dolly push-in, photographic realism.',
      selectedModel: 'Veo 3.1 - Lite [Lower Priority]',
      selectedImageModel: 'Nano Banana 2.1',
      selectedModality: 'text_to_video',
      status: 'cancelled',
      providerAcceptedAt: now,
      remoteFlowProjectId: 'flow-proj-cancel-rec',
      remoteFlowProjectUrl: 'https://flow.google.com/project/flow-proj-cancel-rec',
      remoteImageJobId: null,
      remoteVideoJobId: 'job-already-finished-on-flow',
      remoteMediaId: null,
      resultingAssets: { generatedImagePath: null, videoPath: null, editorAssetId: null, sha256: null, actualDurationSec: null, width: null, height: null, fps: null },
      attempts: [],
      qcResult: null,
      timelineInsertion: {
        strategy: 'opening_hook',
        trackName: 'B-roll Veo (Mudo)',
        startSec: 0,
        durationSec: 4,
        replaceClipId: null,
        reservationId: 'ED-01',
        placeholderClipId: null,
        placedClipId: null,
        placedTrackId: null,
        preservesMasterAudio: true,
        preservesSyncOffset: true,
        avoidsOutOfSyncSingerMouth: true,
      },
      dedupeFingerprint: 'fp-cancel-rec-1',
      maxAttempts: 3,
      showsSingerMouthingLyrics: false,
      requiresIdentityContinuity: false,
      preserveStageMap: false,
      errorMessage: null,
      createdAt: now,
      updatedAt: now,
    }

    expStore.saveSession({
      sessionId: 'cexp_cancelled_rec_1',
      productionId: edProject.id,
      runId: null,
      editorProjectId: edProject.id,
      artistId: 'artist-1',
      artistName: 'Daniel',
      projectName: 'Projeto Cancelado Recuperável',
      providerUsed: 'claude',
      modelUsed: 'claude-opus-5-5',
      phase: 'cancelled',
      quantityMode: 'intelligent',
      requestedTargetCount: 1,
      achievedApprovedCount: 0,
      importedCount: 0,
      shortfallReason: null,
      allowFlowNewImages: false,
      allowFlowBrollVideos: true,
      allowComfyPerformances: false,
      flowModalityPolicy: 'auto',
      boundRemoteFlowProjectId: 'flow-proj-cancel-rec',
      boundRemoteFlowProjectTitle: 'Projeto Cancelado',
      boundRemoteFlowProjectUrl: 'https://flow.google.com/project/flow-proj-cancel-rec',
      autoInsertIntoTimeline: true,
      ownerUserId: 'local_default',
      outputRootDir: path.join(tmpRoot, 'exp-cancel-out'),
      requests: [baseReq],
      creativeDecisions: [],
      montageReview: null,
      resumableDirectorContext: {
        visualLanguage: 'Natural',
        narrativeStrategy: 'Orgânica',
        paletteSummary: 'Âmbar',
        genreOrStyle: 'Folk',
        lyricsDigest: '',
        stageMapSummary: null,
        artistRules: [],
        avoidPatterns: [],
        baselineTimelineClipIds: [],
      },
      maxTotalDispatches: 6,
      totalDispatchesExecuted: 1,
      pausedAt: null,
      cancelledAt: now,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    })

    // 1. Retomada automática sem flag explícita NÃO reativa sessão cancelada
    const autoResume = orch.resumeSession({ sessionId: 'cexp_cancelled_rec_1' })
    expect(autoResume.promise).toBeNull()
    expect(autoResume.session?.phase).toBe('cancelled')

    // 2. Reconciliação sob demanda recupera MP4 já concluído no FlowPilot SEM reenviar geração!
    const rec = await orch.reconcileApprovedExpansionsIntoEditor({ sessionId: 'cexp_cancelled_rec_1' })
    expect(submitCount).toBe(0)
    expect(rec.newlyImportedCount).toBe(1)
    expect(rec.timelineUpdated).toBe(true)
    expect(rec.session?.requests[0]?.status).toBe('imported_to_timeline')
  })
})
