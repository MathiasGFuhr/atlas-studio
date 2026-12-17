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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-scene-frames.db'),
}))

import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { ComfyLipsyncExecutionService } from './ComfyLipsyncExecutionService'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import type { SceneFrameVisualQcEvaluator } from './ReferenceVisualQcService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import { buildArtistProjectDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import { evaluateSceneFrameLtx25Eligibility } from '../../../shared/aiStudio/sceneFrameQcGate'
import { bindFlowScenePromptWithLoadedAliases } from '../../../shared/aiStudio/flowScenePromptBinder'
import type { FlowImageSubmitRequest, FlowProviderModelOption } from '../../../shared/flowVideo'

// Cria buffers PNG válidos distintos (1x1 com chunks tEXt distintos) para ter SHA-256 único por arquivo
function makeUniquePng(tag: string): Buffer {
  const basePng = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  )
  // Anexa comentário benigno após IEND apenas para diferenciar SHA-256 preservando assinatura PNG + dimensões IHDR
  return Buffer.concat([basePng, Buffer.from(`atlas-test-${tag}`, 'utf8')])
}

function writeUniquePng(filePath: string, tag: string): { filePath: string; sha256: string } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = makeUniquePng(tag)
  fs.writeFileSync(filePath, buf)
  return { filePath, sha256: crypto.createHash('sha256').update(buf).digest('hex') }
}

function makeApprovingSceneQc(): SceneFrameVisualQcEvaluator {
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
          overallScore: 95,
          artistDecharacterized: false,
          blocksLtx25: false,
          summary: 'Identidade física, figurino, cenário e microfone preservados com alta fidelidade.',
          rejectionReasons: [],
          checkedCriteria: [
            {
              category: 'facial_identity_hair_beard',
              applicable: true,
              passed: true,
              notes: 'Rosto, cabelo e barba idênticos ao CharacterSheet oficial.',
            },
            {
              category: 'wardrobe_continuity',
              applicable: true,
              passed: true,
              notes: 'Figurino aprovado da produção preservado.',
            },
          ],
          recommendedPromptPatch: null,
          inspectedBy: 'antigravity_multimodal_scene_qc',
          comparedReferences: input.referenceIngredients.map((r) => ({
            refId: r.refId,
            alias: r.alias,
            fileName: r.fileName,
            ingredientType: r.ingredientType,
          })),
        },
        correctedPrompt: null,
      }
    },
  }
}

function makeRejectingSceneQc(): SceneFrameVisualQcEvaluator {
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
          decision: 'rejected',
          overallScore: 22,
          artistDecharacterized: true,
          blocksLtx25: true,
          summary: 'Artista completamente descaracterizado: rosto, cabelo e barba não correspondem ao CharacterSheet oficial.',
          rejectionReasons: [
            'Rosto diferente do cantor oficial.',
            'Cabelo e barba divergentes do CharacterSheet.',
          ],
          checkedCriteria: [
            {
              category: 'facial_identity_hair_beard',
              applicable: true,
              passed: false,
              notes: 'Descaracterização severa do rosto, cabelo e barba.',
            },
          ],
          recommendedPromptPatch: 'Reforçar aliases oficiais e proximidade facial ao CharacterSheet.',
          inspectedBy: 'antigravity_multimodal_scene_qc',
          comparedReferences: input.referenceIngredients.map((r) => ({
            refId: r.refId,
            alias: r.alias,
            fileName: r.fileName,
            ingredientType: r.ingredientType,
          })),
        },
        correctedPrompt: null,
      }
    },
  }
}

function createMockFlowProvider(opts: {
  maxReferenceImages?: number
  failJobMessage?: string | null
  capturedSubmits: FlowImageSubmitRequest[]
  discoveredModels?: FlowProviderModelOption[]
}) {
  let seq = 0
  const models: FlowProviderModelOption[] = opts.discoveredModels ?? [
    {
      id: 'Nano Banana 2.1',
      label: 'Nano Banana 2.1',
      supportsImage: true,
      credits: 2,
      aspectRatios: ['16:9', '1:1', '9:16'],
      discoveredFromProvider: true,
    },
  ]

  return {
    id: 'flowpilot-test',
    kind: 'local_http' as const,
    isMock: false,
    label: 'FlowPilot Mock',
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
        providerLabel: 'FlowPilot Mock',
        isMock: false,
        connected: true,
        authenticated: true,
        requiresFlowProjectSelection: true,
        requiresUploadRightsConsent: true,
        acceptUploadRights: false,
        busyWithRunningJob: false,
        chromeRunning: true,
        flowPilotVersion: '0.1.5',
        flowProjects: [{ id: 'flow-proj-universal-1', title: 'Atlas Universal Test' }],
        credits: { flowBalance: { credits: 8000 } },
        maxConcurrency: 1,
        maxReferenceImages: opts.maxReferenceImages ?? 10,
        maxReferenceSizeBytes: 25 * 1024 * 1024,
        supportedReferenceMimeTypes: ['image/png', 'image/jpeg', 'image/webp'],
        supportsPriority: false,
        priorities: [],
        directVideo: { supported: false, supportsReferenceImages: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: ['720p'] },
        image: {
          supported: true,
          supportsReferenceImages: true,
          models,
          discoveredModels: models,
          aspectRatios: ['16:9', '1:1', '9:16'],
          maxVariants: 4,
        },
        imageToVideo: { supported: false, models: [], durations: [], aspectRatios: ['16:9'], resolutions: ['720p'] },
        discoveredAt: new Date().toISOString(),
        error: null,
      }
    },
    async getCredits() {
      return { flowBalance: { credits: 8000 } }
    },
    async submitImage(req: FlowImageSubmitRequest) {
      // Simula exatamente a validação local do FlowPilotHttpProvider (todos os arquivos no flowImagesRegistry + em disco)
      for (const r of req.references) {
        if (!r.uploadRightsConsented) {
          throw new Error(`Upload rights missing for ${r.name}`)
        }
        if (!flowImagesRegistry.isKnownImagePath(r.localPath)) {
          throw new Error(`Acesso negado fora do flowImagesRegistry: ${r.localPath}`)
        }
        if (!fs.existsSync(r.localPath)) {
          throw new Error(`Arquivo inexistente em disco: ${r.localPath}`)
        }
      }
      opts.capturedSubmits.push(req)
      seq += 1
      return {
        externalJobId: `fp-job-${seq}`,
        acceptedAt: new Date().toISOString(),
        resolvedFlowProjectId: req.flowProjectId ?? 'flow-proj-universal-1',
        resolvedFlowProjectTitle: req.flowNewProjectTitle ?? 'Atlas Universal Test',
      }
    },
    async getJob(id: string) {
      if (opts.failJobMessage) {
        return {
          externalJobId: id,
          status: 'failed' as const,
          errorMessage: opts.failJobMessage,
        }
      }
      return {
        externalJobId: id,
        status: 'completed' as const,
        creditsUsed: 2,
        modelUsed: 'Nano Banana 2.1',
        assets: [
          {
            id: `media-${id}`,
            uri: `/jobs/${id}/files/0`,
            mimeType: 'image/png',
            fileName: `${id}.png`,
            metadata: { mediaId: `media-${id}`, modelUsed: 'Nano Banana 2.1' },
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

function setupUniversalArtistAndProduction(tmpDir: string, owner: string) {
  const artistDir = path.join(tmpDir, 'artist-lucas-monteiro')
  const projDir = path.join(tmpDir, 'proj-nova-aurora')
  fs.mkdirSync(path.join(projDir, '04_Referencias', 'generated'), { recursive: true })
  fs.mkdirSync(path.join(projDir, '06_Imagens'), { recursive: true })
  fs.mkdirSync(path.join(projDir, '01_Audio'), { recursive: true })
  fs.mkdirSync(path.join(projDir, '10_Controle'), { recursive: true })

  // Identidade permanente universal (ZERO hardcode de Daniel de Jesus!)
  const singerSheet = writeUniquePng(path.join(artistDir, 'lucas-character-sheet.jpg'), 'singer-sheet')
  const bandSheet = writeUniquePng(path.join(artistDir, 'banda-sheet-oficial.jpg'), 'band-sheet')
  const drummerSheet = writeUniquePng(path.join(artistDir, 'marina-drummer-sheet.jpg'), 'drummer-sheet')
  const guitaristSheet = writeUniquePng(path.join(artistDir, 'rafael-guitar-sheet.jpg'), 'guitarist-sheet')
  const officialMic = writeUniquePng(path.join(artistDir, 'mic-oficial.jpg'), 'mic-oficial')
  const officialDrums = writeUniquePng(path.join(artistDir, 'drums-oficial.jpg'), 'drums-oficial')

  const channel = channelRepository.create({
    name: 'Lucas Monteiro',
    description: 'Canal de teste universal com banda completa',
    channelType: 'music',
    color: '#10b981',
  })

  const artistProfile = aiStudioRepository.upsertArtistProfile({
    ownerUserId: owner,
    channelId: channel.id,
    stageName: 'Lucas Monteiro',
    formationType: 'solo_with_band',
    primaryOfficialImagePath: singerSheet.filePath,
    permanentCharacterSheetPath: singerSheet.filePath,
    permanentBandSheetPath: bandSheet.filePath,
    facialIdentityNotes: 'Cabelo castanho ondulado, barba aparada curta, olhos castanhos.',
    bodyAndAgeNotes: 'Homem de 32 anos, porte atlético.',
    distinctiveMarks: 'Tatuagem geométrica discreta no antebraço direito (nunca espelhar).',
    tattoos: [
      {
        id: 'tat-1',
        description: 'Tatuagem geométrica discreta',
        anatomicalLocation: 'antebraço',
        anatomicalSide: 'right',
        visibilityPolicy: 'preserve_exact',
        neverMirror: true,
      },
    ],
    referenceMicrophones: [
      {
        id: 'eq-mic-1',
        kind: 'microphone',
        name: 'Shure SM7B Vintage',
        model: 'SM7B',
        description: 'Microfone dinâmico preto em pedestal articulado',
        referenceImagePath: officialMic.filePath,
        isPrimary: true,
      },
    ],
    referenceInstruments: [
      {
        id: 'eq-drums-1',
        kind: 'instrument',
        name: 'Bateria Acústica Maple',
        model: 'DW Collectors Maple',
        description: 'Bateria acústica cor âmbar com pratos dourados',
        referenceImagePath: officialDrums.filePath,
        isPrimary: true,
      },
    ],
    bandMembers: [
      {
        id: 'mem-marina',
        name: 'Marina Costa',
        role: 'Bateria',
        musicalRole: 'Baterista',
        instrument: 'Bateria Acústica Maple',
        officialInstrument: 'Bateria Acústica Maple',
        appearanceNotes: 'Cabelo cacheado preso em coque alto.',
        characterSheetPath: drummerSheet.filePath,
        primaryImagePath: drummerSheet.filePath,
        instrumentReferenceImagePath: officialDrums.filePath,
      },
      {
        id: 'mem-rafael',
        name: 'Rafael Prado',
        role: 'Guitarra',
        musicalRole: 'Guitarrista',
        instrument: 'Telecaster Sunburst',
        officialInstrument: 'Telecaster Sunburst',
        appearanceNotes: 'Cabelo curto escuro, óculos leves.',
        characterSheetPath: guitaristSheet.filePath,
        primaryImagePath: guitaristSheet.filePath,
      },
    ],
  })

  const project = projectRepository.create({
    name: 'Nova Aurora',
    description: 'Produção musical universal de validação',
    projectType: 'music',
    channelId: channel.id,
    projectFolderPath: projDir,
  })

  const run = aiStudioRepository.createRun({
    ownerUserId: owner,
    projectId: project.id,
    channelId: channel.id,
    imageModel: 'Nano Banana 2.1',
    lipsyncWorkflowPreset: 'ltx-2.5',
    workspaceFolderPath: projDir,
  })

  const graph = buildArtistProjectDependencyGraph({
    projectId: project.id,
    runId: run.id,
    channelId: channel.id,
    stageName: 'Lucas Monteiro',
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
    permanentBandAssets: [
      {
        memberId: 'mem-marina',
        name: 'Marina Costa',
        musicalRole: 'Baterista',
        officialInstrument: 'Bateria Acústica Maple',
        localPath: drummerSheet.filePath,
        sha256: drummerSheet.sha256,
        fileSize: fs.statSync(drummerSheet.filePath).size,
        mimeType: 'image/png',
      },
      {
        memberId: 'mem-rafael',
        name: 'Rafael Prado',
        musicalRole: 'Guitarrista',
        officialInstrument: 'Telecaster Sunburst',
        localPath: guitaristSheet.filePath,
        sha256: guitaristSheet.sha256,
        fileSize: fs.statSync(guitaristSheet.filePath).size,
        mimeType: 'image/png',
      },
    ],
  })

  // Adiciona BandSheet consolidada, microfone, perspectivas de cenário e ref narrativa B-roll (idêntico à Etapa 4)
  const nowIso = new Date().toISOString()
  graph.nodes['perm-banda-sheet'] = {
    refId: 'perm-banda-sheet',
    bracketTag: '[banda_sheet]',
    label: 'BandSheet Oficial Consolidada — Lucas Monteiro',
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
  const extraNodes: Array<{
    refId: string
    bracketTag: string
    label: string
    nodeKind: 'vehicle_or_prop' | 'complementary_architecture' | 'stage_master_composition'
  }> = [
    {
      refId: 'ref-microfone',
      bracketTag: '[microfone]',
      label: 'Microfone Shure SM7B Aprovado',
      nodeKind: 'vehicle_or_prop',
    },
    {
      refId: 'ref-plano-geral-palco',
      bracketTag: '[plano_geral_palco]',
      label: 'Plano Geral do Palco — Cantor e Banda Posicionados',
      nodeKind: 'stage_master_composition',
    },
    {
      refId: 'ref-cenario-persp-1',
      bracketTag: '[cenario_persp_1]',
      label: 'Perspectiva 1 — Frontal Cantor',
      nodeKind: 'complementary_architecture',
    },
    {
      refId: 'ref-cenario-persp-2',
      bracketTag: '[cenario_persp_2]',
      label: 'Perspectiva 2 — Bateria',
      nodeKind: 'complementary_architecture',
    },
    {
      refId: 'ref-cenario-persp-4',
      bracketTag: '[cenario_persp_4]',
      label: 'Perspectiva 4 — Contraplano Amplo',
      nodeKind: 'complementary_architecture',
    },
    {
      refId: 'ref-broll-janela',
      bracketTag: '[broll_janela]',
      label: 'Detalhe Luz na Janela (B-roll)',
      nodeKind: 'complementary_architecture',
    },
  ]
  for (const ext of extraNodes) {
    graph.nodes[ext.refId] = {
      refId: ext.refId,
      bracketTag: ext.bracketTag,
      label: ext.label,
      chainKind:
        ext.nodeKind === 'vehicle_or_prop'
          ? 'props_and_vehicles'
          : ext.nodeKind === 'stage_master_composition'
            ? 'band_identity_and_ensemble'
            : 'main_scenario_and_architecture',
      nodeKind: ext.nodeKind,
      entityKey: `ref:${ext.refId}`,
      upstreamRefIds:
        ext.nodeKind === 'complementary_architecture' || ext.nodeKind === 'stage_master_composition'
          ? ['ref-cenario-principal']
          : [],
      dependentRefIds: [],
      status: 'planned',
      aspectRatio: '16:9',
      plannedModel: 'Nano Banana 2.1',
      currentVersion: 0,
      currentLocalPath: null,
      currentSha256: null,
      visuallyApprovedByHuman: false,
      lockedByHuman: false,
      versionHistory: [],
      updatedAt: nowIso,
    }
  }

  // Aprova todas as referências geradas da produção em disco (com hashes distintos)
  for (const node of Object.values(graph.nodes)) {
    if (node.nodeKind === 'permanent_singer_identity' || node.nodeKind === 'permanent_band_identity') {
      continue
    }
    const genFile = writeUniquePng(
      path.join(projDir, '04_Referencias', 'generated', `${node.refId}_v1.png`),
      node.refId,
    )
    node.status = 'approved'
    node.visuallyApprovedByHuman = true
    node.lockedByHuman = true
    node.currentVersion = 1
    node.currentLocalPath = genFile.filePath
    node.currentSha256 = genFile.sha256
    node.lastModelUsed = 'Nano Banana 2.1'
  }

  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId: owner,
    projectId: project.id,
    runId: run.id,
    graph,
    flowProjectId: 'flow-proj-universal-1',
    flowProjectTitle: 'Atlas AI Studio — Nova Aurora',
  })

  const approval = aiStudioRepository.createApproval({
    ownerUserId: owner,
    projectId: project.id,
    runId: run.id,
    scope: 'full_pipeline',
    maxReferences: 20,
    maxGeneratedImages: 20,
    maxFlowCredits: 100,
    maxVeoVideos: 5,
    maxComfyJobs: 10,
    maxRunpodUsd: 10,
    allowedTools: ['flow_generate_image', 'flow_generate_broll', 'comfy_generate_lipsync', 'runpod_start'],
    allowPaidGeneration: true,
    humanAuthorizationNote: 'Autorização de teste universal.',
  })

  // Grava um áudio WAV dummy para cena 1 (para testar gate LTX-2.5)
  const wavPath = path.join(projDir, '01_Audio', '01_scene_01_gen.wav')
  fs.writeFileSync(wavPath, Buffer.from('RIFF....WAVEfmt ', 'ascii'))

  return {
    channel,
    artistProfile,
    project,
    run,
    graph,
    approval,
    projDir,
    wavPath,
    paths: {
      singerSheet: singerSheet.filePath,
      bandSheet: bandSheet.filePath,
      drummerSheet: drummerSheet.filePath,
      guitaristSheet: guitaristSheet.filePath,
      officialMic: officialMic.filePath,
      officialDrums: officialDrums.filePath,
    },
  }
}

describe('FlowSceneAndBrollService — Referências Visuais Obrigatórias, Aliases 1-para-1, Bloqueio Preventivo e QC Multimodal', () => {
  const owner = 'user-universal-qa'

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-scene-frame-qc-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  it('1. Regressão exata da V01: auto-resolve referências vinculadas no SQLite mesmo com pertinentRefIds=[], anexa todos os ingredientes no FlowPilot, vincula aliases 1-para-1 e preserva Nano Banana 2.1', async () => {
    const fx = setupUniversalArtistAndProduction(tempRoot, owner)
    const singerPermId = Object.keys(fx.graph.nodes).find(
      (k) => fx.graph.nodes[k]?.nodeKind === 'permanent_singer_identity',
    )!

    // Salva a cena V01 no SQLite (ai_studio_scenes) com 6 referências vinculadas e SEM tags [alias] no flowPrompt bruto
    // e com graph.scenes === {} (exatamente como ocorre após a Etapa 5!)
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 10,
          editEndSec: 16,
          genStartSec: 9.5,
          genEndSec: 16.5,
          syncOffsetSec: 0.5,
          flowPrompt:
            'Photorealistic 35mm cinema still of Lucas Monteiro singing intensely behind the studio microphone inside the sunlit industrial loft, warm backlight, natural lens flare.',
          ltxPrompt: 'Lucas Monteiro sings naturally into the studio microphone with subtle breathing.',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            instruments: [],
            framing: 'Medium Close-Up (chest-up)',
            cameraAngle: 'Eye-level frontal',
            spatialPosition: 'Center of the raised wooden stage in front of microphone',
            referenceIds: [
              singerPermId,
              'ref-01-cantor',
              'ref-02-cantor-character-sheet',
              'ref-microfone',
              'ref-cenario-persp-1',
              'ref-cenario-persp-4',
            ],
          },
        },
      ],
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const mockProvider = createMockFlowProvider({ capturedSubmits })
    const service = new FlowSceneAndBrollService({
      provider: mockProvider as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      sceneFrameQc: makeApprovingSceneQc(),
      pollIntervalMs: 5,
      maxPollTimeoutMs: 5_000,
    })

    // Chama propositalmente com pertinentRefIds: [] para reproduzir o bug da V01!
    const res = await service.generateSceneInitialFrame({
      requestId: 'req-v01-regression',
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      approval: fx.approval,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt:
        'Photorealistic 35mm cinema still of Lucas Monteiro singing intensely behind the studio microphone inside the sunlit industrial loft, warm backlight, natural lens flare.',
      pertinentRefIds: [],
      verifyDomSelectors: false,
    })

    expect(res.status).toBe('ok')
    expect(capturedSubmits).toHaveLength(1)
    const sent = capturedSubmits[0]!
    expect(sent.prompt).toContain('ON the actual approved performance stage')
    expect(sent.prompt).toContain('A close-up may crop out the deck')
    expect(sent.settings.imageModel).toBe('Nano Banana 2.1')
    expect(sent.uploadRightsConsented).toBe(true)
    expect(sent.references.length).toBeGreaterThanOrEqual(5)

    // Todos os 5 ingredientes obrigatórios de CANTOR INDIVIDUAL foram realmente enviados ao FlowPilot
    const sentNames = sent.references.map((r) => `[${r.name}]`)
    expect(sentNames).toContain('[cantor_character_sheet_oficial]')
    expect(sentNames).toContain('[cantor]')
    expect(sentNames).toContain('[cantor_character_sheet]')
    expect(sentNames).toContain('[microfone]')
    expect(sentNames).toContain('[cenario_persp_1]')

    // Cada ingrediente enviado está explicitamente referenciado no prompt por seu alias 1-para-1
    for (const alias of sentNames) {
      expect(sent.prompt).toContain(alias)
    }

    // Auditoria no SQLite registra nomes, aliases, hashes e quantidade real enviada
    const audits = aiStudioRepository.listGenerationReferenceAudits(fx.run.id, owner)
    expect(audits).toHaveLength(1)
    expect(audits[0]!.targetKind).toBe('scene_frame')
    expect(audits[0]!.targetRefOrSceneId).toBe('V01')
    expect(audits[0]!.referencesSent.length).toBe(sent.references.length)
    for (const entry of audits[0]!.referencesSent) {
      expect(entry.alias).toMatch(/^\[.+\]$/)
      expect(entry.originalSha256).toMatch(/^[a-f0-9]{64}$/)
      expect(entry.dispatchedSha256).toMatch(/^[a-f0-9]{64}$/)
    }

    // Asset salvo com QC aprovado e elegível para LTX-2.5
    const savedAssets = aiStudioRepository.listSceneAssetsByRun(fx.run.id, owner)
    expect(savedAssets).toHaveLength(1)
    expect(savedAssets[0]!.sourceOrigins.length).toBe(sent.references.length)
    expect(savedAssets[0]!.pilotQcAccepted).toBe(true)
    expect(evaluateSceneFrameLtx25Eligibility(savedAssets[0]!).allowed).toBe(true)

    // Metadado de controle gravado em 10_Controle/frame-V01-v1-meta.json
    const metaPath = path.join(fx.projDir, '10_Controle', 'frame-V01-v1-meta.json')
    expect(fs.existsSync(metaPath)).toBe(true)
    const metaJson = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
    expect(metaJson.ingredientCount).toBe(sent.references.length)
    expect(metaJson.blocksLtx25).toBe(false)
    expect(metaJson.qcReport.decision).toBe('approved')
  })

  it('2. Categorias universais: MÚSICO INDIVIDUAL preserva CharacterSheet individual (nunca trocado pelo BandSheet), BANDA COMPLETA, CANTOR COM BANDA e B-ROLL recebem os ingredientes corretos', () => {
    const fx = setupUniversalArtistAndProduction(tempRoot, owner)
    const service = new FlowSceneAndBrollService({ sceneFrameQc: makeApprovingSceneQc() })
    const bandSheetId = Object.keys(fx.graph.nodes).find((k) => k.includes('banda-sheet'))!
    const bandEnsembleId = Object.keys(fx.graph.nodes).find(
      (k) => fx.graph.nodes[k]?.nodeKind === 'band_ensemble',
    )!
    const musicianLookId = Object.keys(fx.graph.nodes).find(
      (k) => fx.graph.nodes[k]?.nodeKind === 'musician_wardrobe' && /marina/i.test(fx.graph.nodes[k]?.label || ''),
    )!

    // 2A. MÚSICO INDIVIDUAL (Marina Costa na bateria — mesmo com BandSheet + plano geral vinculados, mantém o CharacterSheet individual da baterista!)
    const planMusician = service.prepareSceneFrameDispatchPlan({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 2,
      sceneId: 'I01',
      sceneCategory: 'INSTRUMENTAL_PERFORMANCE',
      participants: ['Marina Costa'],
      instruments: ['Bateria Acústica Maple'],
      prompt: 'Dynamic medium shot of Marina Costa on the stage playing her maple acoustic drums with intense focus, camera below the deck.',
      pertinentRefIds: [musicianLookId, bandSheetId, 'ref-cenario-persp-2'],
    })
    if (!planMusician.allowed) {
      throw new Error(`planMusician blocked: ${planMusician.errorCode} — ${planMusician.message}`)
    }
    expect(planMusician.allowed).toBe(true)
    if (planMusician.allowed) {
      expect(planMusician.resolvedSceneCategory).toBe('musician_solo')
      expect(planMusician.mandatoryAudit.passed).toBe(true)
      const types = planMusician.selectedIngredients.map((i) => i.ingredientType)
      expect(types).toContain('musician_character_sheet')
      expect(types).toContain('musician_production_look')
      expect(types).toContain('stage_wide_master')
      expect(planMusician.promptBinding.boundPrompt).toContain('ON the actual approved performance stage')
      expect(types).toContain('official_instrument')
      expect(types).toContain('scenario_perspective')
      // Verifica que o arquivo do CharacterSheet individual da Marina foi efetivamente incluído!
      expect(
        planMusician.selectedIngredients.some(
          (i) => path.resolve(i.localPath) === path.resolve(fx.paths.drummerSheet),
        ),
      ).toBe(true)
    }

    // 2B. BANDA COMPLETA
    const planBandFull = service.prepareSceneFrameDispatchPlan({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 3,
      sceneId: 'I02',
      sceneCategory: 'INSTRUMENTAL_PERFORMANCE',
      participants: ['Marina Costa', 'Rafael Prado'],
      instruments: ['Bateria', 'Guitarra'],
      prompt: 'Wide energetic performance shot of the full band playing together on stage in the sunlit loft.',
      pertinentRefIds: [bandSheetId, bandEnsembleId, 'ref-plano-geral-palco', 'ref-cenario-principal'],
    })
    if (!planBandFull.allowed) {
      throw new Error(`planBandFull blocked: ${planBandFull.errorCode} — ${planBandFull.message}`)
    }
    expect(planBandFull.allowed).toBe(true)
    if (planBandFull.allowed) {
      expect(planBandFull.resolvedSceneCategory).toBe('band_full')
      expect(planBandFull.mandatoryAudit.passed).toBe(true)
      const types = planBandFull.selectedIngredients.map((i) => i.ingredientType)
      expect(types).toContain('band_sheet_consolidated')
      expect(types).toContain('band_ensemble_production')
      expect(types).toContain('stage_wide_master')
      expect(types.some((t) => t === 'scenario_primary' || t === 'scenario_perspective')).toBe(true)
    }

    // 2C. CANTOR COM BANDA
    const planSingerBand = service.prepareSceneFrameDispatchPlan({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 4,
      sceneId: 'V02',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: ['Lucas Monteiro', 'Marina Costa', 'Rafael Prado'],
      instruments: ['Bateria', 'Guitarra'],
      prompt: 'Wide chorus shot of Lucas Monteiro singing into the microphone with the full band playing behind him on stage.',
      pertinentRefIds: ['ref-01-cantor', bandEnsembleId, 'ref-plano-geral-palco', 'ref-microfone', 'ref-cenario-principal'],
    })
    if (!planSingerBand.allowed) {
      throw new Error(`planSingerBand blocked: ${planSingerBand.errorCode} — ${planSingerBand.message}`)
    }
    expect(planSingerBand.allowed).toBe(true)
    if (planSingerBand.allowed) {
      expect(planSingerBand.resolvedSceneCategory).toBe('singer_with_band')
      expect(planSingerBand.mandatoryAudit.passed).toBe(true)
      const types = planSingerBand.selectedIngredients.map((i) => i.ingredientType)
      expect(types).toContain('singer_character_sheet')
      expect(types).toContain('singer_production_look')
      expect(types).toContain('band_sheet_consolidated')
      expect(types).toContain('band_ensemble_production')
      expect(types).toContain('stage_wide_master')
      expect(
        types.some((t) => t === 'production_microphone_or_prop' || t === 'official_microphone'),
      ).toBe(true)
      expect(planSingerBand.selectedIngredients.some((i) => i.alias === '[microfone]')).toBe(true)
    }

    // 2D. B-ROLL (apenas referências narrativas pertinentes, sem poluir com sheets de cantor/banda)
    const planBroll = service.prepareSceneFrameDispatchPlan({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 5,
      sceneId: 'B01',
      sceneCategory: 'NARRATIVE_BROLL',
      participants: [],
      instruments: [],
      prompt: 'Poetic atmospheric sunlight streaming through dusty tall industrial windows onto wooden floorboards, peaceful empty room.',
      pertinentRefIds: ['ref-broll-janela'],
    })
    expect(planBroll.allowed).toBe(true)
    if (planBroll.allowed) {
      expect(planBroll.resolvedSceneCategory).toBe('broll')
      expect(planBroll.mandatoryAudit.requiresVisualIdentity).toBe(false)
      expect(planBroll.selectedIngredients.map((i) => i.refId)).toEqual(['ref-broll-janela'])
      expect(planBroll.promptBinding.boundPrompt).toContain('[broll_janela]')
    }
  })

  it('3. Bloqueio preventivo antes da submissão: bloqueia falta de referência obrigatória, teto de provedor que descartaria obrigatório, falha de anexo no Flow e ausência de consentimento (0 créditos)', async () => {
    const fx = setupUniversalArtistAndProduction(tempRoot, owner)
    const capturedSubmits: FlowImageSubmitRequest[] = []

    // 3A. Teto do provedor (maxReferenceImages = 2) descartaria ingredientes obrigatórios -> BLOQUEIO antes de reservar créditos!
    const lowCapProvider = createMockFlowProvider({ maxReferenceImages: 2, capturedSubmits })
    const lowCapService = new FlowSceneAndBrollService({
      provider: lowCapProvider as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      sceneFrameQc: makeApprovingSceneQc(),
    })

    const capRes = await lowCapService.generateSceneInitialFrame({
      requestId: 'req-low-cap',
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      approval: fx.approval,
      sceneNumber: 1,
      sceneId: 'V01',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: ['Lucas Monteiro'],
      prompt: 'Medium close-up of Lucas Monteiro singing into microphone inside loft.',
      pertinentRefIds: ['ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-microfone', 'ref-cenario-persp-1'],
      verifyDomSelectors: false,
    })
    expect(capRes.status).toBe('conflict')
    expect(capRes.error?.code).toBe('MANDATORY_INGREDIENT_DROPPED_BY_PROVIDER_CAP')
    expect(capturedSubmits).toHaveLength(0)
    expect(aiStudioRepository.getApprovalLedgerSummary(fx.approval.id).committedOrReservedCredits).toBe(0)

    // 3B. Consentimento de direitos de upload ausente -> BLOQUEIO imediato
    const noConsentRes = await lowCapService.generateSceneInitialFrame({
      requestId: 'req-no-consent',
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      approval: fx.approval,
      sceneNumber: 1,
      sceneId: 'V01',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: ['Lucas Monteiro'],
      prompt: 'Medium close-up of Lucas Monteiro singing into microphone.',
      pertinentRefIds: ['ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-microfone', 'ref-cenario-persp-1'],
      uploadRightsConsented: false,
      verifyDomSelectors: false,
    })
    expect(noConsentRes.status).toBe('needs_approval')
    expect(noConsentRes.error?.code).toBe('UPLOAD_RIGHTS_CONSENT_REQUIRED')
    expect(capturedSubmits).toHaveLength(0)

    // 3C. Falha ao anexar/selecionar ingredientes no Google Flow (FlowPilot retorna references_not_attached) -> créditos liberados (0)
    const attachFailProvider = createMockFlowProvider({
      capturedSubmits,
      failJobMessage: 'references_not_attached: expected 5 ingredients attached, observed 2',
    })
    const attachFailService = new FlowSceneAndBrollService({
      provider: attachFailProvider as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      sceneFrameQc: makeApprovingSceneQc(),
      pollIntervalMs: 5,
    })
    const attachRes = await attachFailService.generateSceneInitialFrame({
      requestId: 'req-attach-fail',
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      approval: fx.approval,
      sceneNumber: 1,
      sceneId: 'V01',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: ['Lucas Monteiro'],
      prompt: 'Medium close-up of Lucas Monteiro singing into microphone.',
      pertinentRefIds: ['ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-microfone', 'ref-cenario-persp-1'],
      verifyDomSelectors: false,
    })
    // flowErrorTaxonomy classifica references_not_attached (FLOW_INGREDIENTS_ATTACHMENT_FAILED) como
    // falha de infraestrutura/upload retentável (upload_failure, permanent=false), liberando 0 créditos.
    expect(attachRes.status).toBe('retryable_error')
    expect(attachRes.error?.code).toBe('FLOW_INGREDIENTS_ATTACHMENT_FAILED')
    expect(aiStudioRepository.getApprovalLedgerSummary(fx.approval.id).committedOrReservedCredits).toBe(0)

    // 3D. Referência obrigatória ausente/não aprovada (prancha de continuidade do cantor ainda 'planned') -> BLOQUEIO antes do envio!
    const gRec = aiStudioRepository.getVisualDependencyGraph(fx.run.id, owner)!
    gRec.graph.nodes['ref-02-cantor-character-sheet']!.status = 'planned'
    gRec.graph.nodes['ref-02-cantor-character-sheet']!.visuallyApprovedByHuman = false
    gRec.graph.nodes['ref-02-cantor-character-sheet']!.currentLocalPath = null
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      graph: gRec.graph,
    })
    const missingTurnaroundPlan = lowCapService.prepareSceneFrameDispatchPlan({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      sceneCategory: 'VOCAL_PERFORMANCE',
      participants: ['Lucas Monteiro'],
      prompt: 'Medium close-up of Lucas Monteiro singing into microphone.',
      pertinentRefIds: ['ref-01-cantor', 'ref-microfone', 'ref-cenario-persp-1'],
    })
    expect(missingTurnaroundPlan.allowed).toBe(false)
    if (!missingTurnaroundPlan.allowed) {
      expect(missingTurnaroundPlan.errorCode).toBe('MANDATORY_SCENE_REFERENCE_MISSING')
    }
  })

  it('4. Engenharia de prompt com aliases reais: remove aliases órfãos e mantém correspondência estrita 1-para-1 para qualquer artista', () => {
    const res = bindFlowScenePromptWithLoadedAliases({
      rawPrompt:
        'Medium close-up of Lucas Monteiro singing beside [fantasma_inexistente] on stage with a warm microphone.',
      sceneCategory: 'singer_solo',
      artistProfile: { stageName: 'Lucas Monteiro' } as never,
      loadedIngredients: [
        {
          refId: 'perm-cantor-lucas',
          alias: '[cantor_character_sheet_oficial]',
          label: 'CharacterSheet Oficial — Lucas Monteiro',
          fileName: 'lucas-sheet.jpg',
          ingredientType: 'singer_character_sheet',
          mandatoryOfficialIdentity: true,
        },
        {
          refId: 'ref-01-cantor',
          alias: '[cantor]',
          label: 'Look Aprovado — Lucas Monteiro',
          fileName: 'ref-01-cantor_v1.png',
          ingredientType: 'singer_production_look',
          mandatoryOfficialIdentity: false,
        },
        {
          refId: 'ref-microfone',
          alias: '[microfone]',
          label: 'Microfone Oficial',
          fileName: 'ref-microfone_v1.png',
          ingredientType: 'official_microphone',
          mandatoryOfficialIdentity: false,
        },
      ],
    })

    expect(res.allLoadedAliasesReferenced).toBe(true)
    expect(res.everyPromptAliasBackedByLoadedIngredient).toBe(true)
    expect(res.orphanAliasesRemoved).toEqual(['[fantasma_inexistente]'])
    expect(res.boundPrompt).not.toContain('[fantasma_inexistente]')
    expect(res.boundPrompt).toContain('[cantor_character_sheet_oficial]')
    expect(res.boundPrompt).toContain('[cantor]')
    expect(res.boundPrompt).toContain('[microfone]')
  })

  it('5. QC Visual Multimodal rejeita automaticamente frame com artista descaracterizado e BLOQUEIA liberação ao LTX-2.5 em TODAS as camadas (Orchestrator, Batch, Executor e ComfyUI)', async () => {
    const fx = setupUniversalArtistAndProduction(tempRoot, owner)
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      scenes: [
        {
          sceneId: 'V01',
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 10,
          editEndSec: 16,
          genStartSec: 9.5,
          genEndSec: 16.5,
          syncOffsetSec: 0.5,
          flowPrompt: 'Medium close-up of Lucas Monteiro singing into microphone.',
          ltxPrompt: 'Lucas Monteiro sings warmly into the studio microphone.',
          attributes: {
            sceneId: 'V01',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Lucas Monteiro'],
            referenceIds: ['ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-microfone', 'ref-cenario-persp-1'],
          },
        },
      ],
    })

    const capturedSubmits: FlowImageSubmitRequest[] = []
    const mockProvider = createMockFlowProvider({ capturedSubmits })
    const flowSceneService = new FlowSceneAndBrollService({
      provider: mockProvider as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
      },
      sceneFrameQc: makeRejectingSceneQc(),
      pollIntervalMs: 5,
    })

    const genRes = await flowSceneService.generateSceneInitialFrame({
      requestId: 'req-v01-decharacterized',
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      approval: fx.approval,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Medium close-up of Lucas Monteiro singing into microphone.',
      pertinentRefIds: [],
      verifyDomSelectors: false,
    })

    // 1) Geração é marcada como rejeitada automaticamente pelo QC multimodal
    expect(genRes.status).toBe('conflict')
    expect(genRes.error?.code).toBe('SCENE_FRAME_VISUAL_QC_REJECTED')
    const savedFrame = aiStudioRepository
      .listSceneAssetsByRun(fx.run.id, owner)
      .find((a) => a.sceneNumber === 1 && a.assetRole === 'frame_image')!
    expect(savedFrame).toBeTruthy()
    expect(savedFrame.approvalStatus).toBe('rejected')
    expect((savedFrame.qcReport as { artistDecharacterized?: boolean })?.artistDecharacterized).toBe(true)
    expect((savedFrame.qcReport as { blocksLtx25?: boolean })?.blocksLtx25).toBe(true)

    // 2) Gate compartilhado bloqueia explicitamente para LTX-2.5
    const elig = evaluateSceneFrameLtx25Eligibility(savedFrame)
    expect(elig.allowed).toBe(false)
    expect(elig.code).toBe('SCENE_FRAME_QC_REJECTED_FOR_LTX25')

    // 3) ComfyLipsyncExecutionService bloqueia ANTES de tocar em RunPod ou reservar USD
    const comfyService = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => {
        throw new Error('NUNCA deveria consultar RunPod para frame rejeitado!')
      },
    })
    const comfyRes = await comfyService.executeLipsyncGeneration({
      requestId: 'req-ltx-blocked-direct',
      ownerUserId: owner,
      projectId: fx.project.id,
      runId: fx.run.id,
      approval: fx.approval,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Lucas Monteiro sings warmly.',
      imagePath: savedFrame.localPath,
      audioPath: fx.wavPath,
      audioDurationSec: 6,
    })
    expect(comfyRes.status).toBe('conflict')
    expect(comfyRes.error?.code).toBe('SCENE_FRAME_QC_REJECTED_FOR_LTX25')

    // 4) AtlasToolsExecutor bloqueia antes de acionar ComfyUI
    const executor = new AtlasToolsExecutor({ flowSceneService, comfyLipsyncService: comfyService })
    const execRes = await executor.execute(
      'comfy_generate_lipsync',
      {
        projectId: fx.project.id,
        runId: fx.run.id,
        authorizationId: fx.approval.id,
        requestId: 'req-ltx-blocked-exec',
        ownerUserId: owner,
        sceneNumber: 1,
        mockMode: false,
        payload: {
          sceneId: 'V01',
          prompt: 'Lucas Monteiro sings warmly.',
          imagePath: savedFrame.localPath,
          audioPath: fx.wavPath,
          audioDurationSec: 6,
        },
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(execRes.status).toBe('conflict')
    expect(execRes.error?.code).toBe('SCENE_FRAME_QC_REJECTED_FOR_LTX25')

    // 5) Orchestrator (single + batch) bloqueia antes de enfileirar
    const orchestrator = new AiStudioProductionOrchestrator({ executor })
    await expect(
      orchestrator.enqueueGeneration(fx.run.id, owner, {
        authorizationId: fx.approval.id,
        kind: 'lipsync_video',
        sceneNumber: 1,
        sceneId: 'V01',
        imagePath: savedFrame.localPath,
        audioPath: fx.wavPath,
      }),
    ).rejects.toThrow(/SCENE_FRAME_QC_REJECTED_FOR_LTX25/)

    await expect(
      orchestrator.enqueueLipsyncBatch(fx.run.id, owner, {
        authorizationId: fx.approval.id,
        sceneNumbers: [1],
      }),
    ).rejects.toThrow(/SCENE_FRAME_QC_REJECTED_FOR_LTX25/)
  })
})
