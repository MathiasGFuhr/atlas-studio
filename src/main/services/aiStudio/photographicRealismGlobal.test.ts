import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-photorealism.db'),
}))

import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import type { SceneFrameVisualQcEvaluator } from './ReferenceVisualQcService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import { CreativeMediaExpansionService } from '../creativeEngine/CreativeMediaExpansionService'
import { FlowVideoQueueService } from '../flow/video/FlowVideoQueueService'
import { MockFlowProvider } from '../flow/video/MockFlowProvider'
import type {
  FlowImageSubmitRequest,
  FlowProviderModelOption,
  FlowVideoSubmitRequest,
} from '../../../shared/flowVideo'
import { buildArtistProjectDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import {
  GLOBAL_IMAGE_PHOTOREALISM_DIRECTIVE,
  GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE,
  applyGlobalImageRealismPolicy,
  applyGlobalVeo3RealismPolicy,
  auditPostProductionAtmosphericOveruse,
  auditPromptAtmosphericRealism,
  detectArtificialAtmosphericDefectInQc,
  detectJustifiedNaturalPhenomena,
  evaluateBrollAestheticRepetition,
} from '../../../shared/aiStudio/photographicRealismPolicy'
import { composeModelAwareCinematicPrompt } from '../../../shared/aiStudio/cinematicPromptRouter'
import { buildCinematographicBlueprint, VISUAL_STYLE_PRESETS } from '../../../shared/aiStudio/cinematographicDirector'
import { validateScenePromptsBatch } from '../../../shared/aiStudio/promptValidators'
import {
  planIntelligentImageCorrection,
  planIntelligentVideoRecovery,
} from '../../../shared/aiStudio/autonomousRecovery'
import { evaluateBrollVisualQcWithContext } from '../../../shared/aiStudio/videoQualityInspection'
import {
  buildLocalDeterministicAiPlan,
  type EditorAiPresetId,
} from '../../../shared/editor/aiDirector'
import { EDITOR_DEFAULT_CLIP_ANIMATION, type EditorAsset, type EditorTimeline } from '../../../shared/editor/types'
import type { FlowCreativeExpansionPlan } from '../../../shared/creativeEngine/mediaExpansionContracts'

function makeUniquePng(tag: string): Buffer {
  const basePng = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  )
  return Buffer.concat([basePng, Buffer.from(`atlas-realism-${tag}`, 'utf8')])
}

function writeUniquePng(filePath: string, tag: string): { filePath: string; sha256: string } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = makeUniquePng(tag)
  fs.writeFileSync(filePath, buf)
  return { filePath, sha256: crypto.createHash('sha256').update(buf).digest('hex') }
}

function createApprovingSceneQc(): SceneFrameVisualQcEvaluator {
  return {
    async evaluateSceneFrameImage(input) {
      return {
        report: {
          inspectedAt: new Date().toISOString(),
          sceneId: input.sceneId,
          sceneNumber: input.sceneNumber,
          sceneCategory: input.sceneCategory,
          inspectedVersion: input.version,
          inspectedSha256: input.generatedSha256,
          decision: 'approved',
          overallScore: 94,
          artistDecharacterized: false,
          blocksLtx25: false,
          summary: 'Atmosfera limpa e identidade preservadas.',
          rejectionReasons: [],
          checkedCriteria: [
            {
              category: 'scenario_and_perspective',
              applicable: true,
              passed: true,
              notes: 'Fotografia realista limpa sem partículas artificiais.',
            },
          ],
          recommendedPromptPatch: null,
          inspectedBy: 'antigravity_multimodal_scene_qc',
          comparedReferences: [],
        },
        correctedPrompt: null,
      }
    },
  }
}

function createCapturingFlowProvider(opts: {
  capturedImages: FlowImageSubmitRequest[]
  capturedVideos: FlowVideoSubmitRequest[]
}) {
  let seq = 0
  const imageModels: FlowProviderModelOption[] = [
    {
      id: 'Nano Banana 2.1',
      label: 'Nano Banana 2.1',
      supportsImage: true,
      credits: 0,
      aspectRatios: ['16:9'],
      discoveredFromProvider: true,
    },
  ]
  const videoModels: FlowProviderModelOption[] = [
    {
      id: 'Veo 3.1 - Fast (Lower Priority)',
      label: 'Veo 3.1 - Fast (Lower Priority)',
      supportsVideo: true,
      credits: 0,
      aspectRatios: ['16:9'],
      durations: [8],
      discoveredFromProvider: true,
    },
  ]

  return {
    id: 'flowpilot-realism-test',
    kind: 'local_http' as const,
    isMock: false,
    label: 'FlowPilot Realism Capture Mock',
    async getHealth() {
      const rev = getDefaultFlowCompatStore().getActiveRevision()
      return {
        ok: true,
        version: '0.1.5',
        compatHeader: rev,
        atlasCompat: { hookVersion: '6.1.0', headerValue: rev, activeRules: [], unmatchedRules: [] },
      }
    },
    async runSelftest() {
      return { passed: true, checks: [{ name: 'ingredients_attach', passed: true, detail: 'ok' }] }
    },
    async runDoctor() {
      return {
        chromeRunning: true,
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
        providerLabel: 'FlowPilot Realism Capture Mock',
        isMock: false,
        connected: true,
        authenticated: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights: false,
        busyWithRunningJob: false,
        chromeRunning: true,
        flowPilotVersion: '0.1.5',
        flowProjects: [{ id: 'flow-proj-realism-1', title: 'Atlas Realism Test' }],
        credits: { flowBalance: { credits: 5000 } },
        maxConcurrency: 1,
        maxReferenceImages: 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: false,
        priorities: [],
        directVideo: {
          supported: true,
          supportsReferenceImages: false,
          models: videoModels,
          discoveredModels: videoModels,
          durations: [8],
          aspectRatios: ['16:9'],
          resolutions: ['720p'],
        },
        image: {
          supported: true,
          supportsReferenceImages: true,
          models: imageModels,
          discoveredModels: imageModels,
          aspectRatios: ['16:9'],
          maxVariants: 2,
        },
        imageToVideo: {
          supported: true,
          models: videoModels,
          discoveredModels: videoModels,
          durations: [8],
          aspectRatios: ['16:9'],
          resolutions: ['720p'],
        },
        discoveredAt: new Date().toISOString(),
        error: null,
      }
    },
    async getCredits() {
      return { flowBalance: { credits: 5000 } }
    },
    async listJobs() {
      return []
    },
    async submitImage(req: FlowImageSubmitRequest) {
      opts.capturedImages.push(req)
      seq += 1
      return {
        externalJobId: `fp-img-${seq}`,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: req.flowProjectId ?? 'flow-proj-realism-1',
        resolvedFlowProjectTitle: 'Atlas Realism Test',
      }
    },
    async submitVideo(req: FlowVideoSubmitRequest) {
      opts.capturedVideos.push(req)
      seq += 1
      return {
        externalJobId: `fp-vid-${seq}`,
        status: 'queued' as const,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: req.flowProjectId ?? 'flow-proj-realism-1',
        resolvedFlowProjectTitle: 'Atlas Realism Test',
      }
    },
    async getJob(id: string) {
      return {
        externalJobId: id,
        status: 'completed' as const,
        creditsUsed: 0,
        modelUsed: id.includes('img') ? 'Nano Banana 2.1' : 'Veo 3.1 - Fast (Lower Priority)',
        assets: [
          {
            id: `media-${id}`,
            uri: `/jobs/${id}/files/0`,
            mimeType: id.includes('img') ? 'image/png' : 'video/mp4',
            fileName: `${id}.${id.includes('img') ? 'png' : 'mp4'}`,
            metadata: { mediaId: `media-${id}` },
          },
        ],
      }
    },
    async downloadAsset(_asset: unknown, targetPath: string) {
      fs.mkdirSync(path.dirname(targetPath), { recursive: true })
      fs.writeFileSync(targetPath, makeUniquePng(`generated-${seq}`))
      return { filePath: targetPath, mimeType: 'image/png' }
    },
    async ensureSafeAcceptUploadRightsFalse() {
      return undefined
    },
  }
}

function setupSceneDispatchFixture(opts: {
  rootDir: string
  lightingDirection: string
  visualConceptSummary: string
  conceptSummaryScript?: string
  artistStageName?: string
}) {
  const ownerUserId = 'owner-realism-test'
  const projDir = path.join(opts.rootDir, `proj-${crypto.randomUUID().slice(0, 6)}`)
  fs.mkdirSync(projDir, { recursive: true })

  const channel = channelRepository.create({
    name: opts.artistStageName ?? 'Artista Realismo',
    description: 'Canal de teste realismo fotográfico',
  })

  const charSheet = writeUniquePng(path.join(projDir, 'official', 'CharacterSheet.png'), 'char-sheet')
  const scenarioMain = writeUniquePng(path.join(projDir, '04_Referencias', 'ref-cenario-principal.png'), 'scenario-main')
  const startFrame = writeUniquePng(path.join(projDir, '06_Imagens', 'B01_frame_v1.png'), 'b01-start-frame')

  const profile = aiStudioRepository.upsertArtistProfile({
    ownerUserId,
    channelId: channel.id,
    stageName: opts.artistStageName ?? 'Mateus Silva',
    formationType: 'solo',
    primaryOfficialImagePath: charSheet.filePath,
    permanentCharacterSheetPath: charSheet.filePath,
    permanentCharacterSheetLocked: true,
    bandMembers: [],
    tattoos: [
      {
        id: 'tat-1',
        description: 'small black minimalist compass',
        anatomicalLocation: 'left forearm',
        anatomicalSide: 'left',
        neverMirror: true,
      },
    ],
  })

  const project = projectRepository.create({
    name: 'Produção Realismo Global',
    projectType: 'music',
    projectFolderPath: projDir,
    channelId: channel.id,
  })

  const run = aiStudioRepository.createRun({
    ownerUserId,
    projectId: project.id,
    channelId: channel.id,
    autonomyLevel: 'full_delegated_budget',
  })

  const concept = aiStudioRepository.saveConceptProposal({
    ownerUserId,
    runId: run.id,
    projectId: project.id,
    slotIndex: 1,
    title: 'Realismo Cinematográfico Autêntico',
    artisticConcept: opts.visualConceptSummary,
    format: 'cinematic',
    musicalJustification: 'Fotografia natural coerente com o arranjo.',
    summaryScript: opts.conceptSummaryScript ?? opts.visualConceptSummary,
    locations: ['Locação principal realista'],
    wardrobeLooks: ['Jaqueta azul-marinho fosca e camisa branca'],
    bandAndMicSetup: 'Solo acústico',
    cinematographyLanguage: 'Lentes prime 35mm e 50mm com luz fisicamente motivada.',
    artistMovementDirection: 'Movimentação orgânica e natural.',
    editingStrategy: 'Montagem limpa e fotográfica.',
    researchReferences: [],
    estimatedResources: {
      vocalScenes: 2,
      brollScenes: 4,
      estimatedFlowCredits: 0,
      estimatedGpuMinutes: 0,
    },
  })
  aiStudioRepository.setApprovedConceptStatus(run.id, concept.id)

  aiStudioRepository.saveVisualBibleVersion({
    ownerUserId,
    runId: run.id,
    projectId: project.id,
    visualConceptSummary: opts.visualConceptSummary,
    geographyAndFloorPlan: 'Espaço arquitetônico real com materiais naturais e profundidade realista.',
    materialsAndPalette: ['concrete matte', 'natural oak', 'slate blue'],
    lightingDirection: opts.lightingDirection,
    plausibleOpticsAndFramings: ['35mm prime natural daylight', '50mm medium shot'],
    wardrobeByRole: { cantor: 'Jaqueta de algodão fosco e camiseta lisa' },
    stagePositionsRule: 'Posicionamento espacial estável.',
    cameraRules: ['Movimento de câmera suave e real em tripé ou dolly.'],
    continuityRules: ['Manter atmosfera limpa e fotografia realista natural.'],
    lockedReferenceIds: [],
    approvedBy: 'user',
  })

  const charStat = fs.statSync(charSheet.filePath)
  const graph = buildArtistProjectDependencyGraph({
    runId: run.id,
    projectId: project.id,
    channelId: channel.id,
    stageName: profile.stageName,
    permanentSingerAsset: {
      localPath: charSheet.filePath,
      sha256: charSheet.sha256,
      fileSize: charStat.size,
      mimeType: 'image/png',
    },
    permanentCharacterSheetAsset: {
      localPath: charSheet.filePath,
      sha256: charSheet.sha256,
      fileSize: charStat.size,
      mimeType: 'image/png',
    },
  })

  const registeredPaths: string[] = [charSheet.filePath, scenarioMain.filePath, startFrame.filePath]
  for (const node of Object.values(graph.nodes)) {
    if (node.nodeKind === 'permanent_singer_identity' || node.nodeKind === 'permanent_band_identity') {
      continue
    }
    const nodeFile =
      node.refId === 'ref-cenario-principal'
        ? scenarioMain
        : writeUniquePng(path.join(projDir, '04_Referencias', `${node.refId}_v1.png`), node.refId)
    node.status = 'approved'
    node.currentVersion = 1
    node.currentLocalPath = nodeFile.filePath
    node.currentSha256 = nodeFile.sha256
    node.lockedForProduction = true
    node.visuallyApprovedByHuman = true
    node.lockedByHuman = true
    registeredPaths.push(nodeFile.filePath)
  }

  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId,
    runId: run.id,
    projectId: project.id,
    graph,
    flowProjectId: 'flow-proj-realism-1',
    flowProjectTitle: 'Atlas Realism Test',
    flowProjectUrl: 'https://labs.google/fx/tools/flow/project/flow-proj-realism-1',
  })

  const approval = aiStudioRepository.createApproval({
    ownerUserId,
    runId: run.id,
    projectId: project.id,
    conceptId: concept.id,
    scope: 'full_pipeline',
    allowPaidGeneration: true,
    maxFlowCredits: 100,
    maxRunpodUsd: 0,
    maxReferences: 20,
    maxGeneratedImages: 20,
    maxVeoVideos: 20,
    maxComfyJobs: 0,
    maxRetriesPerScene: 2,
    allowedTools: ['flow_generate_image', 'flow_generate_broll', 'comfy_generate_lipsync', 'runpod_start'],
    approvedBy: 'user',
    notes: 'Autorização de teste unitário (0 créditos reais)',
  })

  // Registra ingredientes no flowImagesRegistry como exige o transporte auditado
  for (const p of [...new Set(registeredPaths)]) {
    const reg = flowImagesRegistry.registerImage({
      projectId: project.id,
      localPath: p,
      name: path.basename(p),
      tagKey: path.basename(p, path.extname(p)).toLowerCase(),
      type: 'cenario',
      origin: 'project_folder',
      approvalStatus: 'approved',
      reusable: true,
    })
    flowImagesRegistry.updateImageMeta(reg.id, { uploadRightsConsented: true })
  }

  return {
    ownerUserId,
    project,
    run,
    profile,
    approval,
    startFramePath: startFrame.filePath,
    scenarioMainPath: scenarioMain.filePath,
    projDir,
  }
}

describe('Atlas Studio — Correção Global de Realismo Visual dos B-Rolls (12 Cenários Obrigatórios)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-realism-global-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    if (tempRoot) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      } catch {
        /* ignore */
      }
      tempRoot = ''
    }
  })

  it('Cenário 1 — B-roll de ambiente interno: remove poeira suspensa, haze e raios volumétricos no prompt final enviado ao Flow Veo 3', async () => {
    const capturedImages: FlowImageSubmitRequest[] = []
    const capturedVideos: FlowVideoSubmitRequest[] = []
    const provider = createCapturingFlowProvider({ capturedImages, capturedVideos })
    const fixture = setupSceneDispatchFixture({
      rootDir: tempRoot,
      lightingDirection: 'Natural window daylight entering a restored brick studio cleanly.',
      visualConceptSummary: 'Ensaio íntimo de estúdio com fotografia documental limpa.',
    })
    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: { ensureStarted: async () => ({ ok: true }) as never, isHealthy: async () => true, stopService: async () => undefined },
      sceneFrameQc: createApprovingSceneQc(),
      verifyDomSelectorsOnStart: false,
      pollIntervalMs: 5,
    })

    const contaminatedPrompt =
      'Pure atmospheric architectural B-roll inside a quiet timber studio. Volumetric shafts of warm 3000K amber light slice diagonally through suspended mineral dust motes and light organic atmospheric haze. Golden dust motes drift lazily across the wooden floor with dreamlike glow. Slow tripod dolly right on 35mm prime lens. Negative prompt: blurry, low quality --no particles'

    const res = await service.submitBrollVideoAsync({
      ownerUserId: fixture.ownerUserId,
      projectId: fixture.project.id,
      runId: fixture.run.id,
      sceneId: 'B01',
      sceneNumber: 1,
      prompt: contaminatedPrompt,
      initialFramePath: fixture.startFramePath,
      requireApprovedFrame: false,
      authorizationId: fixture.approval.id,
      requestId: 'req-indoor-b01',
      videoModel: 'Veo 3.1 - Fast (Lower Priority)',
      durationSec: 8,
      flowProjectId: 'flow-proj-realism-1',
    })

    expect(res.ok).toBe(true)
    expect(capturedVideos.length).toBe(1)
    const sentPrompt = capturedVideos[0]!.prompt

    // Inspeciona o PROMPT FINAL efetivamente enviado ao provedor Flow
    expect(sentPrompt).toContain(GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE)
    expect(sentPrompt).not.toMatch(/suspended mineral dust motes/i)
    expect(sentPrompt).not.toMatch(/light organic atmospheric haze/i)
    expect(sentPrompt).not.toMatch(/dreamlike glow/i)
    expect(sentPrompt).not.toMatch(/Negative prompt:/i)
    expect(sentPrompt).not.toMatch(/--no\s+/i)

    const audit = auditPromptAtmosphericRealism({ prompt: sentPrompt, target: 'veo3' })
    expect(audit.clean).toBe(true)
    expect(audit.issues).toHaveLength(0)
    expect(audit.directiveOccurrences).toBe(1)
  })

  it('Cenário 2 — B-roll de ambiente externo: envia prompt limpo e natural ao Veo 3 sem partículas decorativas ou flares artificiais', async () => {
    const capturedImages: FlowImageSubmitRequest[] = []
    const capturedVideos: FlowVideoSubmitRequest[] = []
    const provider = createCapturingFlowProvider({ capturedImages, capturedVideos })
    const fixture = setupSceneDispatchFixture({
      rootDir: tempRoot,
      lightingDirection: 'Clean late-afternoon coastal daylight with natural shadows.',
      visualConceptSummary: 'Caminhada por estrada litorânea sob luz natural limpa.',
    })
    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: { ensureStarted: async () => ({ ok: true }) as never, isHealthy: async () => true, stopService: async () => undefined },
      sceneFrameQc: createApprovingSceneQc(),
      verifyDomSelectorsOnStart: false,
      pollIntervalMs: 5,
    })

    const res = await service.submitBrollVideoAsync({
      ownerUserId: fixture.ownerUserId,
      projectId: fixture.project.id,
      runId: fixture.run.id,
      sceneId: 'B02',
      sceneNumber: 2,
      prompt:
        'Wide exterior 35mm tracking shot along a sunlit coastal pier with wind moving tall grass and calm ocean ripples, illuminated with floating particles, artificial lens flares and excessive bloom.',
      initialFramePath: fixture.startFramePath,
      requireApprovedFrame: false,
      authorizationId: fixture.approval.id,
      requestId: 'req-outdoor-b02',
      videoModel: 'Veo 3.1 - Fast (Lower Priority)',
      durationSec: 8,
      flowProjectId: 'flow-proj-realism-1',
    })

    expect(res.ok).toBe(true)
    const sentPrompt = capturedVideos[0]!.prompt
    expect(sentPrompt).toContain('wind moving tall grass and calm ocean ripples')
    expect(sentPrompt).toContain(GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE)
    expect(auditPromptAtmosphericRealism({ prompt: sentPrompt, target: 'veo3' }).clean).toBe(true)
  })

  it('Cenário 3 — B-roll instrumental: limpa frame inicial e animação preservando detalhes ópticos reais do instrumento', async () => {
    const capturedImages: FlowImageSubmitRequest[] = []
    const capturedVideos: FlowVideoSubmitRequest[] = []
    const provider = createCapturingFlowProvider({ capturedImages, capturedVideos })
    const fixture = setupSceneDispatchFixture({
      rootDir: tempRoot,
      lightingDirection: 'Soft directional north window light across spruce acoustic guitar body.',
      visualConceptSummary: 'Sessão acústica documental sem adornos artificiais.',
    })
    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: { ensureStarted: async () => ({ ok: true }) as never, isHealthy: async () => true, stopService: async () => undefined },
      sceneFrameQc: createApprovingSceneQc(),
      verifyDomSelectorsOnStart: false,
      pollIntervalMs: 5,
    })

    const frameRes = await service.generateSceneInitialFrame({
      ownerUserId: fixture.ownerUserId,
      projectId: fixture.project.id,
      runId: fixture.run.id,
      sceneId: 'B03',
      sceneNumber: 3,
      sceneCategory: 'broll_scenic',
      prompt:
        'Close-up 85mm macro of acoustic guitar spruce soundboard and bronze strings in [cenario_principal], subtle floating dust particles and decorative sparkles catching light.',
      linkedRefIds: ['ref-cenario-principal'],
      authorizationId: fixture.approval.id,
      requestId: 'req-instr-frame-b03',
      imageModel: 'Nano Banana 2.1',
      flowProjectId: 'flow-proj-realism-1',
    })

    expect(frameRes.status).toBe('ok')
    expect(capturedImages.length).toBe(1)
    const sentImagePrompt = capturedImages[0]!.prompt
    expect(sentImagePrompt).toContain(GLOBAL_IMAGE_PHOTOREALISM_DIRECTIVE)
    expect(auditPromptAtmosphericRealism({ prompt: sentImagePrompt, target: 'image' }).clean).toBe(true)

    const vidRes = await service.submitBrollVideoAsync({
      ownerUserId: fixture.ownerUserId,
      projectId: fixture.project.id,
      runId: fixture.run.id,
      sceneId: 'B03',
      sceneNumber: 3,
      prompt:
        'Gentle macro push-in across gleaming bronze guitar strings vibrating subtly, with glowing particles and cinematic haze.',
      initialFramePath: fixture.startFramePath,
      requireApprovedFrame: false,
      authorizationId: fixture.approval.id,
      requestId: 'req-instr-vid-b03',
      videoModel: 'Veo 3.1 - Fast (Lower Priority)',
      durationSec: 8,
      flowProjectId: 'flow-proj-realism-1',
    })

    expect(vidRes.ok).toBe(true)
    const sentVideoPrompt = capturedVideos[0]!.prompt
    expect(sentVideoPrompt).toContain('bronze guitar strings vibrating subtly')
    expect(sentVideoPrompt).toContain(GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE)
    expect(auditPromptAtmosphericRealism({ prompt: sentVideoPrompt, target: 'veo3' }).clean).toBe(true)
  })

  it('Cenário 4 — B-roll de show ao vivo: limpa névoa/partículas não previstas por padrão, e preserva fumaça de palco quando explicitamente planejada', async () => {
    // 4A: Show ao vivo SEM fumaça de palco prevista na direção artística -> ar limpo obrigatório
    const capturedImagesA: FlowImageSubmitRequest[] = []
    const capturedVideosA: FlowVideoSubmitRequest[] = []
    const providerA = createCapturingFlowProvider({ capturedImages: capturedImagesA, capturedVideos: capturedVideosA })
    const fixtureA = setupSceneDispatchFixture({
      rootDir: tempRoot,
      lightingDirection: 'Crisp overhead LED concert trusses with clean stage air.',
      visualConceptSummary: 'Show ao vivo em teatro iluminado com ar limpo e nítido.',
    })
    const serviceA = new FlowSceneAndBrollService({
      provider: providerA as never,
      serviceManager: { ensureStarted: async () => ({ ok: true }) as never, isHealthy: async () => true, stopService: async () => undefined },
      sceneFrameQc: createApprovingSceneQc(),
      verifyDomSelectorsOnStart: false,
      pollIntervalMs: 5,
    })

    const resA = await serviceA.submitBrollVideoAsync({
      ownerUserId: fixtureA.ownerUserId,
      projectId: fixtureA.project.id,
      runId: fixtureA.run.id,
      sceneId: 'B04A',
      sceneNumber: 4,
      prompt:
        'Wide live concert stage shot showing audience silhouettes raising hands under bright overhead rigs, thick god rays, artificial fog and floating particles everywhere.',
      initialFramePath: fixtureA.startFramePath,
      requireApprovedFrame: false,
      authorizationId: fixtureA.approval.id,
      requestId: 'req-live-clean',
      videoModel: 'Veo 3.1 - Fast (Lower Priority)',
      durationSec: 8,
      flowProjectId: 'flow-proj-realism-1',
    })

    expect(resA.ok).toBe(true)
    const sentPromptA = capturedVideosA[0]!.prompt
    expect(sentPromptA).toContain(GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE)
    expect(auditPromptAtmosphericRealism({ prompt: sentPromptA, target: 'veo3' }).clean).toBe(true)

    // 4B: Show ao vivo COM fumaça de palco explicitamente prevista na direção artística
    const capturedImagesB: FlowImageSubmitRequest[] = []
    const capturedVideosB: FlowVideoSubmitRequest[] = []
    const providerB = createCapturingFlowProvider({ capturedImages: capturedImagesB, capturedVideos: capturedVideosB })
    const fixtureB = setupSceneDispatchFixture({
      rootDir: tempRoot,
      lightingDirection: 'Concert trusses with explicitly planned stage smoke drifting gently near the backline.',
      visualConceptSummary: 'Show em arena com fumaça de palco prevista na direção artística.',
    })
    const serviceB = new FlowSceneAndBrollService({
      provider: providerB as never,
      serviceManager: { ensureStarted: async () => ({ ok: true }) as never, isHealthy: async () => true, stopService: async () => undefined },
      sceneFrameQc: createApprovingSceneQc(),
      verifyDomSelectorsOnStart: false,
      pollIntervalMs: 5,
    })

    const resB = await serviceB.submitBrollVideoAsync({
      ownerUserId: fixtureB.ownerUserId,
      projectId: fixtureB.project.id,
      runId: fixtureB.run.id,
      sceneId: 'B04B',
      sceneNumber: 5,
      prompt:
        'Live concert arena wide angle with subtle stage smoke drifting behind the drum riser while lights pulse naturally, plus glowing particles.',
      initialFramePath: fixtureB.startFramePath,
      requireApprovedFrame: false,
      authorizationId: fixtureB.approval.id,
      requestId: 'req-live-stage-smoke',
      videoModel: 'Veo 3.1 - Fast (Lower Priority)',
      durationSec: 8,
      flowProjectId: 'flow-proj-realism-1',
    })

    expect(resB.ok).toBe(true)
    const sentPromptB = capturedVideosB[0]!.prompt
    expect(sentPromptB).toMatch(/stage smoke/i)
    expect(sentPromptB).toMatch(/explicitly directed subtle stage haze/i)
    // Não contradiz pedindo "do not introduce added fog / artificial smoke", mas ainda bloqueia partículas artificiais!
    expect(sentPromptB).toMatch(/Do not introduce artificial airborne particles/i)
    expect(sentPromptB).not.toMatch(/Do not introduce[^.]*artificial smoke/i)
    const auditB = auditPromptAtmosphericRealism({
      prompt: sentPromptB,
      target: 'veo3',
      artisticContext: 'fumaça de palco prevista na direção artística',
    })
    expect(auditB.clean).toBe(true)
    expect(auditB.justifiedPhenomena).toContain('explicit_stage_smoke')
  })

  it('Cenário 5 — B-roll narrativo: substitui clichês oníricos/atmosféricos por cinematografia live-action autêntica', () => {
    const routedImage = composeModelAwareCinematicPrompt({
      purpose: 'scene_frame_generation',
      targetModel: 'google_flow_image',
      scenario: 'Quiet oak desk beside a window in natural daylight',
      visualSubjectAction:
        'An elderly craftsman unfolding a handwritten letter on an oak desk beside a window, illuminated by sunbeams cutting through dust, floating dust particles, dreamlike glow and atmospheric overlays.',
      cinematography: {
        framing: 'medium_shot',
        lensMm: 50,
        lightingSetup: 'Soft natural window daylight',
      },
    })

    const routedVeo = composeModelAwareCinematicPrompt({
      purpose: 'broll_animation',
      targetModel: 'google_flow_veo3',
      scenario: 'Quiet oak desk beside a window in natural daylight',
      visualSubjectAction:
        'Pure atmospheric cinematic B-roll of an elderly craftsman folding a handwritten letter on an oak desk while golden dust motes drift lazily through warm amber haze.',
      motionSummary: 'Slow lateral dolly on 50mm lens',
      cinematography: {
        framing: 'medium_shot',
        lensMm: 50,
        lightingSetup: 'Natural window daylight',
      },
    })

    expect(routedImage.prompt).toContain(GLOBAL_IMAGE_PHOTOREALISM_DIRECTIVE)
    expect(auditPromptAtmosphericRealism({ prompt: routedImage.prompt, target: 'image' }).clean).toBe(true)

    expect(routedVeo.prompt).toContain(GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE)
    expect(routedVeo.prompt).not.toMatch(/Pure atmospheric cinematic B-roll/i)
    expect(auditPromptAtmosphericRealism({ prompt: routedVeo.prompt, target: 'veo3' }).clean).toBe(true)
  })

  it('Cenário 6 — B-roll noturno: preserva iluminação prática noturna realista sem névoa artificial, partículas ou flares exagerados', async () => {
    const capturedImages: FlowImageSubmitRequest[] = []
    const capturedVideos: FlowVideoSubmitRequest[] = []
    const provider = createCapturingFlowProvider({ capturedImages, capturedVideos })
    const fixture = setupSceneDispatchFixture({
      rootDir: tempRoot,
      lightingDirection: 'Clean night street sodium practicals and storefront window reflections, crisp clear night sky.',
      visualConceptSummary: 'Travessia noturna urbana com fotografia realista limpa.',
    })
    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: { ensureStarted: async () => ({ ok: true }) as never, isHealthy: async () => true, stopService: async () => undefined },
      sceneFrameQc: createApprovingSceneQc(),
      verifyDomSelectorsOnStart: false,
      pollIntervalMs: 5,
    })

    const res = await service.submitBrollVideoAsync({
      ownerUserId: fixture.ownerUserId,
      projectId: fixture.project.id,
      runId: fixture.run.id,
      sceneId: 'B06',
      sceneNumber: 6,
      prompt:
        'Night exterior medium tracking shot of a quiet avenue lit by real streetlamps and distant passing car headlights, with added fog, artificial lens flares, floating embers and magical particles.',
      initialFramePath: fixture.startFramePath,
      requireApprovedFrame: false,
      authorizationId: fixture.approval.id,
      requestId: 'req-night-b06',
      videoModel: 'Veo 3.1 - Fast (Lower Priority)',
      durationSec: 8,
      flowProjectId: 'flow-proj-realism-1',
    })

    expect(res.ok).toBe(true)
    const sentPrompt = capturedVideos[0]!.prompt
    expect(sentPrompt).toContain('real streetlamps and distant passing car headlights')
    expect(sentPrompt).toContain(GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE)
    expect(auditPromptAtmosphericRealism({ prompt: sentPrompt, target: 'veo3' }).clean).toBe(true)
  })

  it('Cenário 7 — Expansão cinematográfica do Editor: sanitiza prompts antes da ponte Flow (vídeo e imagem) sem gastar créditos reais', async () => {
    const dispatchedPlans: FlowCreativeExpansionPlan[] = []
    const service = new CreativeMediaExpansionService({
      flowBridge: {
        async dispatchSceneGeneration(plan) {
          dispatchedPlans.push(plan)
          return { remoteJobId: `exp-${dispatchedPlans.length}`, outputMediaPath: null }
        },
      },
    })

    const policy = {
      expectedRemoteFlowProjectId: 'flow-proj-exp-1',
      allowedModels: ['Veo 3.1 - Fast (Lower Priority)', 'Nano Banana 2.1'],
      allowedModalities: ['image_to_video', 'text_to_image'] as const,
      hasActiveAuthorization: true,
    }

    const vidReq = service.requestFlowCreativeExpansion(
      {
        requestId: 'exp-vid-1',
        runId: 'run-exp-1',
        projectId: 'proj-exp-1',
        editorProjectId: 'ed-exp-1',
        boundRemoteFlowProjectId: 'flow-proj-exp-1',
        opportunityKind: 'complementary_narrative',
        targetTimelineStartSec: 18,
        targetDurationSec: 4,
        prompt:
          'Cinematic cutaway of an open notebook on a wooden desk, drifting embers, floating dust motes, and subtle atmospheric haze in warm backlight.',
        authorizedReferenceIds: [],
        selectedModel: 'Veo 3.1 - Fast (Lower Priority)',
        selectedModality: 'image_to_video',
        allowPaidFallback: false,
        explicitAuthorizationId: 'auth-1',
        artisticRationale: 'Respiro narrativo realista em estúdio limpo.',
      },
      {
        ...policy,
        allowedModalities: ['image_to_video', 'text_to_image'],
      },
    )
    await vidReq.completionPromise

    const imgReq = service.requestFlowCreativeExpansion(
      {
        requestId: 'exp-img-1',
        runId: 'run-exp-1',
        projectId: 'proj-exp-1',
        editorProjectId: 'ed-exp-1',
        boundRemoteFlowProjectId: 'flow-proj-exp-1',
        opportunityKind: 'establishing_shot',
        targetTimelineStartSec: 0,
        targetDurationSec: 4,
        prompt:
          'Wide establishing interior of a quiet library with exaggerated god rays, airborne dust and cinematic haze.',
        authorizedReferenceIds: [],
        selectedModel: 'Nano Banana 2.1',
        selectedModality: 'text_to_image',
        allowPaidFallback: false,
        explicitAuthorizationId: 'auth-1',
        artisticRationale: 'Plano de estabelecimento limpo.',
      },
      {
        ...policy,
        allowedModalities: ['image_to_video', 'text_to_image'],
      },
    )
    await imgReq.completionPromise

    expect(dispatchedPlans.length).toBe(2)
    const sentVideoExpPrompt = dispatchedPlans[0]!.prompt
    const sentImageExpPrompt = dispatchedPlans[1]!.prompt

    expect(sentVideoExpPrompt).toContain(GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE)
    expect(auditPromptAtmosphericRealism({ prompt: sentVideoExpPrompt, target: 'veo3' }).clean).toBe(true)

    expect(sentImageExpPrompt).toContain(GLOBAL_IMAGE_PHOTOREALISM_DIRECTIVE)
    expect(auditPromptAtmosphericRealism({ prompt: sentImageExpPrompt, target: 'image' }).clean).toBe(true)
  })

  it('Cenário 8 — Regeneração inteligente e QC visual contextual: detecta partículas artificiais, muda estratégia, escalona frame inicial e respeita limite finito', () => {
    // 8A: QC contextual detecta partículas artificiais + repetição estética entre B-rolls
    const qcWithAlternatives = evaluateBrollVisualQcWithContext({
      sceneId: 'B08',
      promptUsed:
        'Indoor studio B-roll with floating dust particles and volumetric shafts of warm 3000K amber light.',
      qcObservations: [
        'Partículas flutuantes artificiais e raios volumétricos exagerados deixaram o vídeo com aparência artificial de IA.',
      ],
      siblingBrolls: [
        { sceneId: 'B01', prompt: 'Warm 3000K amber light with dust motes and volumetric shafts in organic haze.' },
        { sceneId: 'B02', prompt: '3000K amber glow with floating particles and volumetric rays through atmospheric haze.' },
        { sceneId: 'B03', prompt: 'Amber 3000K beam with dust motes and volumetric light shafts in haze.' },
      ],
      hasAlternativeVersionsOnDisk: true,
    })
    expect(qcWithAlternatives.passed).toBe(false)
    expect(qcWithAlternatives.aestheticRepetitionFlagged).toBe(true)
    expect(qcWithAlternatives.recommendedAction).toBe('check_existing_alternatives_first')

    const qcFromStartFrame = evaluateBrollVisualQcWithContext({
      sceneId: 'B08',
      promptUsed: applyGlobalVeo3RealismPolicy({
        prompt: 'Clean live-action tracking shot of an empty rehearsal studio.',
      }).prompt,
      qcObservations: ['Poeira decorativa excessiva e névoa artificial não prevista visíveis no quadro inteiro.'],
      startFrameHadAtmosphericDefect: true,
    })
    expect(qcFromStartFrame.passed).toBe(false)
    expect(qcFromStartFrame.originStage).toBe('reference_or_start_frame')
    expect(qcFromStartFrame.recommendedAction).toBe('clean_reference_or_start_frame_first')

    // 8B: Regeneração inteligente de imagem (limpeza atmosférica -> rebalanceamento -> alternativa -> exaustão finita)
    const imgAttempt1 = planIntelligentImageCorrection({
      sceneId: 'B08',
      sceneNumber: 8,
      sceneCategory: 'NARRATIVE_BROLL',
      currentPrompt:
        'Brick warehouse interior with floating dust particles, volumetric shafts of amber light and artificial haze.',
      pertinentRefIds: ['ref-cenario-principal', 'ref-cenario-persp-2'],
      latestRejectionReasons: [
        'Partículas flutuantes artificiais e feixes volumétricos exagerados contaminando o cenário.',
      ],
      priorVersions: [],
    })
    expect(imgAttempt1.exhausted).toBe(false)
    expect(imgAttempt1.detectedDefects).toContain('artificial_atmospheric_effects')
    expect(imgAttempt1.strategyId).toBe('clean_atmosphere_remove_particles')
    expect(auditPromptAtmosphericRealism({ prompt: imgAttempt1.adjustedPrompt, target: 'image' }).clean).toBe(true)

    const imgAttempt2 = planIntelligentImageCorrection({
      sceneId: 'B08',
      sceneNumber: 8,
      sceneCategory: 'NARRATIVE_BROLL',
      currentPrompt: imgAttempt1.adjustedPrompt,
      pertinentRefIds: ['ref-cenario-principal', 'ref-cenario-persp-2'],
      latestRejectionReasons: ['Poeira decorativa excessiva herdada da perspectiva secundária.'],
      priorVersions: [{ version: 1, approvalStatus: 'rejected', strategyIdUsed: imgAttempt1.strategyId }],
    })
    expect(imgAttempt2.strategyId).toBe('reference_rebalance_clean_scenario')
    expect(imgAttempt2.droppedRefIds).toContain('ref-cenario-persp-2')
    expect(imgAttempt2.adjustedRefIds).toContain('ref-cenario-principal')

    // 8C: Regeneração inteligente de vídeo (limpa prompt -> optica natural -> escalona frame inicial -> exaustão finita)
    const vidAttempt1 = planIntelligentVideoRecovery({
      sceneId: 'B08',
      sceneNumber: 8,
      currentPrompt: 'Slow dolly inside studio with floating dust motes and god rays.',
      failingCodes: ['QUALITATIVE_FAIL_ATMOSPHERICREALISM'],
      multimodalObservations: ['Partículas flutuantes artificiais e fumaça sem origem física.'],
      triedVideoStrategyIds: [],
      priorRejectedVideoCount: 1,
    })
    expect(vidAttempt1.action).toBe('regenerate_with_adjusted_prompt')
    expect(vidAttempt1.strategyId).toBe('clean_veo_atmosphere_and_natural_motion')
    expect(vidAttempt1.adjustedPrompt).toBeTruthy()
    expect(auditPromptAtmosphericRealism({ prompt: vidAttempt1.adjustedPrompt!, target: 'veo3' }).clean).toBe(true)

    const vidAttempt2 = planIntelligentVideoRecovery({
      sceneId: 'B08',
      sceneNumber: 8,
      currentPrompt: vidAttempt1.adjustedPrompt!,
      failingCodes: ['QUALITATIVE_FAIL_ATMOSPHERICREALISM'],
      multimodalObservations: ['Raios volumétricos exagerados persistentes.'],
      triedVideoStrategyIds: [vidAttempt1.strategyId],
      priorRejectedVideoCount: 1,
    })
    expect(vidAttempt2.strategyId).toBe('natural_practical_optics_reset')

    const vidAttempt3 = planIntelligentVideoRecovery({
      sceneId: 'B08',
      sceneNumber: 8,
      currentPrompt: vidAttempt2.adjustedPrompt!,
      failingCodes: ['QUALITATIVE_FAIL_ATMOSPHERICREALISM'],
      multimodalObservations: ['Poeira suspensa artificial ainda presente a partir do frame inicial.'],
      triedVideoStrategyIds: [vidAttempt1.strategyId, vidAttempt2.strategyId],
      priorRejectedVideoCount: 2,
    })
    expect(vidAttempt3.action).toBe('correct_source_frame_first')
    expect(vidAttempt3.requiresSourceFrameCorrection).toBe(true)

    const vidAttempt4 = planIntelligentVideoRecovery({
      sceneId: 'B08',
      sceneNumber: 8,
      currentPrompt: vidAttempt2.adjustedPrompt!,
      failingCodes: ['QUALITATIVE_FAIL_ATMOSPHERICREALISM'],
      multimodalObservations: ['Defeito persistente após correção de frame.'],
      triedVideoStrategyIds: [vidAttempt1.strategyId, vidAttempt2.strategyId, 'correct_source_frame_first'],
      priorRejectedVideoCount: 3,
    })
    expect(vidAttempt4.action).toBe('exhausted_needs_intervention')
    expect(vidAttempt4.exhausted).toBe(true)
  })

  it('Cenário 9 — Preservação de fenômenos naturais intencionais (chuva, neve, fogueira, poeira de estrada de terra, névoa de montanha e fumaça de palco)', () => {
    const cases: Array<{
      label: string
      prompt: string
      context: string
      expectedPhenomenon: ReturnType<typeof detectJustifiedNaturalPhenomena>[number]
      mustPreserveRegex: RegExp
      qcObservation: string
    }> = [
      {
        label: 'Chuva em tempestade',
        prompt: 'Wide exterior shot of heavy rainstorm pouring over dark asphalt and wet windshields.',
        context: 'Cena de tempestade sob chuva real.',
        expectedPhenomenon: 'rain_storm',
        mustPreserveRegex: /rainstorm/i,
        qcObservation: 'Chuva intensa visível caindo sobre o asfalto.',
      },
      {
        label: 'Neve no inverno',
        prompt: 'Quiet pine forest in winter snowfall as snowflakes land gently on wooden fence posts.',
        context: 'Paisagem de inverno com neve real.',
        expectedPhenomenon: 'winter_snow',
        mustPreserveRegex: /snowfall|snowflakes/i,
        qcObservation: 'Flocos de neve reais caindo na floresta.',
      },
      {
        label: 'Fumaça e brasas de fogueira real',
        prompt: 'Night campsite around a crackling wood campfire with real wood smoke and natural embers rising from burning logs.',
        context: 'Cena em volta de fogueira real no acampamento.',
        expectedPhenomenon: 'real_fire_smoke_embers',
        mustPreserveRegex: /campfire|burning logs/i,
        qcObservation: 'Fumaça real subindo da fogueira e pequenas brasas da lenha.',
      },
      {
        label: 'Poeira levantada por veículo em estrada de terra',
        prompt: 'Pickup truck driving fast along an unpaved dirt road kicking up natural dust behind the rear tires.',
        context: 'Estrada de terra com poeira levantada por veículo em movimento.',
        expectedPhenomenon: 'vehicle_dirt_road_dust',
        mustPreserveRegex: /dirt road kicking up natural dust/i,
        qcObservation: 'Poeira levantada pelos pneus traseiros da caminhonete.',
      },
      {
        label: 'Névoa natural em montanha',
        prompt: 'Dawn aerial view of a cold mountain ridge with natural morning mist resting in the pine valley.',
        context: 'Amanhecer na serra com névoa natural de montanha.',
        expectedPhenomenon: 'natural_mountain_or_coastal_fog',
        mustPreserveRegex: /morning mist/i,
        qcObservation: 'Névoa natural no vale da montanha ao amanhecer.',
      },
      {
        label: 'Fumaça de palco explicitamente prevista',
        prompt: 'Live concert stage wide shot with subtle stage smoke catching backlights during the guitar solo.',
        context: 'Fumaça de palco explicitamente prevista na direção artística.',
        expectedPhenomenon: 'explicit_stage_smoke',
        mustPreserveRegex: /stage smoke/i,
        qcObservation: 'Fumaça de palco discreta sob a contraluz.',
      },
    ]

    for (const c of cases) {
      const img = applyGlobalImageRealismPolicy({ prompt: c.prompt, artisticContext: c.context })
      const veo = applyGlobalVeo3RealismPolicy({ prompt: c.prompt, artisticContext: c.context })

      expect(img.justifiedPhenomena, c.label).toContain(c.expectedPhenomenon)
      expect(veo.justifiedPhenomena, c.label).toContain(c.expectedPhenomenon)
      expect(img.prompt, c.label).toMatch(c.mustPreserveRegex)
      expect(veo.prompt, c.label).toMatch(c.mustPreserveRegex)

      const imgAudit = auditPromptAtmosphericRealism({ prompt: img.prompt, target: 'image', artisticContext: c.context })
      const veoAudit = auditPromptAtmosphericRealism({ prompt: veo.prompt, target: 'veo3', artisticContext: c.context })
      expect(imgAudit.clean, `${c.label} image audit`).toBe(true)
      expect(veoAudit.clean, `${c.label} veo audit`).toBe(true)

      // QC visual NÃO reprova fenômenos naturais motivados!
      const qcCheck = detectArtificialAtmosphericDefectInQc([c.qcObservation], {
        prompt: c.prompt,
        artisticContext: c.context,
      })
      expect(qcCheck.hasArtificialAtmosphericDefect, `${c.label} QC false positive`).toBe(false)
    }
  })

  it('Cenário 10 — Ausência de instruções atmosféricas automáticas conflitantes (presets, validadores, fluxo manual/assistido e pós-produção)', async () => {
    // 10A: Todos os presets do CinematographicDirector devem ser livres de partículas/poeira/haze hardcoded
    for (const preset of VISUAL_STYLE_PRESETS) {
      const combined = `${preset.lighting.keyStyle} ${preset.lighting.colorTemperature} ${preset.atmosphere.spatialMood} ${preset.atmosphere.atmosphericMotif}`
      expect(combined).not.toMatch(/part[ií]culas\s+leves|poeira\s+iluminada|haze\s+discreto|raios\s+volum[eé]tricos/i)
    }
    const blueprint = buildCinematographicBlueprint({
      projectName: 'Caminho Aberto',
      officialLyrics: 'Caminho na manhã clara sob o céu limpo.',
      sunoStyle: 'Acoustic Folk 84 BPM',
      requestedFormat: 'cinematic',
      durationSec: 185,
    })
    expect(blueprint.promptDirectiveBlock).toContain('REALISMO FOTOGRÁFICO NATURAL')
    expect(blueprint.promptDirectiveBlock).not.toMatch(/partículas leves no ar|poeira iluminada na janela/i)

    // 10B: Validador determinístico de lote detecta clichês atmosféricos e aprova prompts limpos
    const cleanPrompt = applyGlobalImageRealismPolicy({
      prompt: 'Photorealistic 16:9 shot of [cenario_principal] with natural daylight.',
    }).prompt
    const cleanVeo = applyGlobalVeo3RealismPolicy({
      prompt: 'Slow natural dolly across empty wooden desk in morning light.',
    }).prompt
    const batchValidation = validateScenePromptsBatch({
      format: 'cinematic',
      linkedTagNames: ['cenario_principal'],
      scenes: [
        {
          sceneNumber: 1,
          requiresLipSync: false,
          flowPrompt: cleanPrompt,
          ltxPrompt: '',
          veoPrompt: cleanVeo,
          framing: 'medium shot',
          cameraPosition: 'C1',
          cameraMotion: 'slow dolly',
          observableAction: 'sunlight across empty desk',
          location: 'wood studio',
        },
      ],
    })
    expect(batchValidation.passed).toBe(true)
    expect(batchValidation.issues.filter((i) => i.code.includes('ATMOSPHERIC'))).toHaveLength(0)

    // 10C: FlowVideoQueueService (produções manuais e assistidas) envia prompts finais limpos ao provedor
    const queueOutDir = path.join(tempRoot, 'queue-out')
    const queueProjDir = path.join(tempRoot, 'queue-proj')
    fs.mkdirSync(queueOutDir, { recursive: true })
    fs.mkdirSync(queueProjDir, { recursive: true })
    const capturedManualVideos: FlowVideoSubmitRequest[] = []
    const baseMock = new MockFlowProvider({ delayMs: 10, skipFfmpeg: true })
    const spyMockProvider = Object.assign(Object.create(Object.getPrototypeOf(baseMock)), baseMock, {
      async submitVideo(req: FlowVideoSubmitRequest) {
        capturedManualVideos.push(req)
        return baseMock.submitVideo(req)
      },
    })
    const queueProject = projectRepository.create({
      name: 'Produção Manual Limpa',
      projectType: 'music',
      projectFolderPath: queueProjDir,
    })
    const queueService = new FlowVideoQueueService({
      mockDelayMs: 10,
      baseOutputRoot: queueOutDir,
      mockProvider: spyMockProvider,
    })
    await queueService.updateProviderConfig({ activeProviderId: 'mock' })
    const batch = queueService.createBatch({
      projectId: queueProject.id,
      title: 'B-rolls Manuais',
      mode: 'direct_video',
      approvalPolicy: 'auto_first_valid',
      concurrency: 1,
    })
    queueService.importScenes(batch.id, [
      {
        sceneNumber: 1,
        mode: 'direct_video',
        videoPrompt:
          'Handheld 35mm walk through sunlit hallway with floating particles, airborne dust and exaggerated god rays.',
      },
    ])
    await queueService.startBatch(batch.id, { confirmedPaidRun: true })
    const deadline = Date.now() + 3000
    while (Date.now() < deadline && capturedManualVideos.length === 0) {
      await new Promise((r) => setTimeout(r, 25))
    }
    queueService.stop()
    expect(capturedManualVideos.length).toBeGreaterThanOrEqual(1)
    expect(capturedManualVideos[0]!.prompt).toContain(GLOBAL_VEO3_ANIMATION_REALISM_DIRECTIVE)
    expect(auditPromptAtmosphericRealism({ prompt: capturedManualVideos[0]!.prompt, target: 'veo3' }).clean).toBe(true)

    // 10D: Pós-produção (Seção 11) — buildLocalDeterministicAiPlan não reintroduz partículas/godray/bloom/glow/dream
    const timeline: EditorTimeline = {
      version: 1,
      fps: 30,
      aspect: '16:9',
      tracks: [
        { id: 'tr-v', name: 'B-roll', kind: 'video', muted: false, hidden: false, locked: false, height: 64 },
        { id: 'tr-a', name: 'Master', kind: 'audio', muted: false, hidden: false, locked: true, height: 56 },
      ],
      clips: [
        {
          id: 'c-1',
          assetId: 'a-1',
          trackId: 'tr-v',
          start: 0,
          inPoint: 0,
          outPoint: 10,
          sourceDuration: 10,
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
        },
        {
          id: 'c-2',
          assetId: 'a-2',
          trackId: 'tr-v',
          start: 10,
          inPoint: 0,
          outPoint: 14,
          sourceDuration: 14,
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
        },
      ],
    }
    const assets: EditorAsset[] = [
      {
        id: 'a-1',
        projectId: 'p-1',
        kind: 'video',
        origin: 'file',
        name: 'B01.mp4',
        sourcePath: '/tmp/B01.mp4',
        duration: 10,
        width: 1920,
        height: 1080,
        fps: 30,
        hasAudio: false,
        proxyStatus: 'none',
        proxyPath: null,
        thumbsPath: null,
        thumbsCount: 0,
        thumbsTileWidth: 0,
        waveformPath: null,
        createdAt: '2026-12-03T00:00:00Z',
      },
      {
        id: 'a-2',
        projectId: 'p-1',
        kind: 'video',
        origin: 'file',
        name: 'B02.mp4',
        sourcePath: '/tmp/B02.mp4',
        duration: 14,
        width: 1920,
        height: 1080,
        fps: 30,
        hasAudio: false,
        proxyStatus: 'none',
        proxyPath: null,
        thumbsPath: null,
        thumbsCount: 0,
        thumbsTileWidth: 0,
        waveformPath: null,
        createdAt: '2026-12-03T00:00:00Z',
      },
    ]
    const presets: EditorAiPresetId[] = ['auto_polish', 'cinematic_rhythm', 'dynamic_music_video', 'high_impact_show', 'clean_minimal']
    for (const preset of presets) {
      const plan = buildLocalDeterministicAiPlan({
        projectName: 'Clipe Teste',
        timeline,
        assets,
        preset,
      })
      const usedFx = plan.operations
        .filter((o): o is Extract<typeof o, { effectId: string }> => 'effectId' in o && typeof o.effectId === 'string')
        .map((o) => o.effectId)
      const usedTrans = plan.operations
        .filter((o): o is Extract<typeof o, { transitionId: string | null }> => 'transitionId' in o && typeof o.transitionId === 'string')
        .map((o) => o.transitionId!)
      const usedAnims = plan.operations
        .filter((o): o is Extract<typeof o, { animationId: string | null }> => 'animationId' in o && typeof o.animationId === 'string')
        .map((o) => o.animationId!)
      const postAudit = auditPostProductionAtmosphericOveruse({
        effectIds: usedFx,
        transitionIds: usedTrans,
        animationIds: usedAnims,
      })
      expect(postAudit.hasUnsolicitedAtmosphericPostFx, `preset ${preset}`).toBe(false)
    }

    // Efeitos continuam disponíveis quando há justificativa artística explícita
    const explicitParticlesAudit = auditPostProductionAtmosphericOveruse({
      effectIds: ['bits-particles', 'godray'],
      artisticContext: 'Pedido explícito de partículas visuais e raios de luz de palco no clímax.',
    })
    expect(explicitParticlesAudit.hasUnsolicitedAtmosphericPostFx).toBe(false)
  })

  it('Cenário 11 — Preservação da identidade visual: mantém OFFICIAL SINGER IDENTITY LOCK, VISUAL REFERENCE BINDING, aliases [tag] e paletas distintas', async () => {
    const capturedImages: FlowImageSubmitRequest[] = []
    const capturedVideos: FlowVideoSubmitRequest[] = []
    const provider = createCapturingFlowProvider({ capturedImages, capturedVideos })
    const fixture = setupSceneDispatchFixture({
      rootDir: tempRoot,
      lightingDirection: 'Cool overcast maritime daylight through tall steel-framed glass windows.',
      visualConceptSummary: 'Documentário litorâneo em luz nublada fria sem névoa artificial.',
      artistStageName: 'Daniel Horizonte',
    })
    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: { ensureStarted: async () => ({ ok: true }) as never, isHealthy: async () => true, stopService: async () => undefined },
      sceneFrameQc: createApprovingSceneQc(),
      verifyDomSelectorsOnStart: false,
      pollIntervalMs: 5,
    })

    const frameRes = await service.generateSceneInitialFrame({
      ownerUserId: fixture.ownerUserId,
      projectId: fixture.project.id,
      runId: fixture.run.id,
      sceneId: 'V01',
      sceneNumber: 1,
      sceneCategory: 'singer_solo',
      prompt:
        'Medium Close-Up 50mm of [cantor_character_sheet_oficial] standing in [cenario] wearing navy cotton jacket, cool overcast daylight, floating dust motes.',
      linkedRefIds: ['perm-cantor-daniel_horizonte', 'ref-cenario-principal'],
      authorizationId: fixture.approval.id,
      requestId: 'req-identity-v01',
      imageModel: 'Nano Banana 2.1',
      flowProjectId: 'flow-proj-realism-1',
    })

    expect(frameRes.status).toBe('ok')
    expect(capturedImages.length).toBe(1)
    const sentPrompt = capturedImages[0]!.prompt

    // Preserva cabeçalhos críticos e todos os aliases 1-para-1 intactos
    expect(sentPrompt).toMatch(/^VISUAL REFERENCE BINDING/i)
    expect(sentPrompt).toContain('OFFICIAL SINGER IDENTITY LOCK')
    expect(sentPrompt).toContain('[cantor_character_sheet_oficial]')
    expect(sentPrompt).toContain('[cenario]')
    expect(sentPrompt).not.toMatch(/,\s*floating\./i)
    // Preserva paleta fria/marítima própria da produção (não substitui por âmbar)
    expect(sentPrompt).toContain('cool overcast daylight')
    expect(sentPrompt).not.toMatch(/3000K|amber/i)
    expect(sentPrompt).toContain(GLOBAL_IMAGE_PHOTOREALISM_DIRECTIVE)
    expect(auditPromptAtmosphericRealism({ prompt: sentPrompt, target: 'image' }).clean).toBe(true)

    // Verifica que duas produções com estéticas distintas não disparam repetição estética
    const diverseReport = evaluateBrollAestheticRepetition([
      { sceneId: 'B01', prompt: 'Cool overcast maritime daylight on concrete pier, 35mm wide shot.' },
      { sceneId: 'B02', prompt: 'Crisp midday mountain trail under clear blue sky, 50mm tracking shot.' },
      { sceneId: 'B03', prompt: 'Soft neutral tungsten interior in quiet wooden study, 85mm close-up.' },
    ])
    expect(diverseReport.repetitive).toBe(false)
  })

  it('Cenário 12 — Ausência de duplicação de diretrizes nos prompts ao atravessar múltiplas etapas do pipeline', async () => {
    // Passa o mesmo prompt por 3 camadas consecutivas (ArtDirection -> Storyboard -> Router -> FlowSceneAndBrollService)
    const step1 = applyGlobalImageRealismPolicy({
      prompt: 'Clean architectural living room in soft daylight with floating dust particles.',
    })
    const step2 = applyGlobalImageRealismPolicy({ prompt: step1.prompt })
    const step3 = composeModelAwareCinematicPrompt({
      purpose: 'scene_frame_generation',
      targetModel: 'google_flow_image',
      visualSubjectAction: step2.prompt,
      cinematography: {
        lensMm: 35,
        lightingSetup: 'Soft daylight',
      },
    })

    expect(step1.directiveApplied).toBe(true)
    expect(step2.alreadyHadEquivalentDirective).toBe(true)
    expect(step2.directiveApplied).toBe(false)
    expect(step2.prompt).toBe(step1.prompt)

    const imgAudit = auditPromptAtmosphericRealism({ prompt: step3.prompt, target: 'image' })
    expect(imgAudit.clean).toBe(true)
    expect(imgAudit.directiveOccurrences).toBe(1)

    // Mesmo teste para Veo 3 atravessando Storyboard -> Router -> FlowSceneAndBrollService (submitBrollVideoAsync)
    const veoStep1 = applyGlobalVeo3RealismPolicy({
      prompt: 'Slow lateral dolly past rain-free sunlit bookshelves, floating particles and artificial haze.',
    })
    const veoStep2 = applyGlobalVeo3RealismPolicy({ prompt: veoStep1.prompt })
    expect(veoStep1.directiveApplied).toBe(true)
    expect(veoStep2.alreadyHadEquivalentDirective).toBe(true)
    expect(veoStep2.directiveApplied).toBe(false)

    const capturedImages: FlowImageSubmitRequest[] = []
    const capturedVideos: FlowVideoSubmitRequest[] = []
    const provider = createCapturingFlowProvider({ capturedImages, capturedVideos })
    const fixture = setupSceneDispatchFixture({
      rootDir: tempRoot,
      lightingDirection: 'Natural window daylight.',
      visualConceptSummary: 'Biblioteca limpa em luz natural.',
    })
    const service = new FlowSceneAndBrollService({
      provider: provider as never,
      serviceManager: { ensureStarted: async () => ({ ok: true }) as never, isHealthy: async () => true, stopService: async () => undefined },
      sceneFrameQc: createApprovingSceneQc(),
      verifyDomSelectorsOnStart: false,
      pollIntervalMs: 5,
    })

    const res = await service.submitBrollVideoAsync({
      ownerUserId: fixture.ownerUserId,
      projectId: fixture.project.id,
      runId: fixture.run.id,
      sceneId: 'B12',
      sceneNumber: 12,
      prompt: veoStep2.prompt,
      initialFramePath: fixture.startFramePath,
      requireApprovedFrame: false,
      authorizationId: fixture.approval.id,
      requestId: 'req-dedup-b12',
      videoModel: 'Veo 3.1 - Fast (Lower Priority)',
      durationSec: 8,
      flowProjectId: 'flow-proj-realism-1',
    })

    expect(res.ok).toBe(true)
    const finalSubmittedVeoPrompt = capturedVideos[0]!.prompt
    const veoAudit = auditPromptAtmosphericRealism({ prompt: finalSubmittedVeoPrompt, target: 'veo3' })
    expect(veoAudit.clean).toBe(true)
    expect(veoAudit.directiveOccurrences).toBe(1)
  })
})
