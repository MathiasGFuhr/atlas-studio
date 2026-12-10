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
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test-remote-reconciliation.db'),
}))

import {
  classifyRemoteFlowJobFromProjectInspection,
  computePromptOverlapScore,
  extractFlowProjectIdFromText,
  isFlowTimeoutOrPostSubmitUncertainError,
} from './remoteFlowReconciliation'
import { transformFlowPilotModuleSource } from './flowPilotSelectorCompatHooks'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { MAX_BROLL_VIDEO_NOT_RENDERED_STRIKES, MAX_BROLL_VIDEO_TOTAL_NOT_RENDERED_STRIKES } from './SceneFrameBatchService'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import type { SceneFrameVisualQcEvaluator } from './ReferenceVisualQcService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import { buildArtistProjectDependencyGraph } from '../../../shared/aiStudio/visualDependencyEngine'
import type {
  FlowImageSubmitRequest,
  FlowProjectMediaInspection,
  FlowVideoSubmitRequest,
} from '../../../shared/flowVideo'

function makeUniquePng(tag: string): Buffer {
  const basePng = Buffer.from(
    '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
    'hex',
  )
  return Buffer.concat([basePng, Buffer.from(`atlas-rec-${tag}`, 'utf8')])
}

function makeMinimalMp4(tag: string): Buffer {
  // Assinatura válida ISO BMFF (`ftypisom`) reconhecida por `validateDownloadedMediaBuffer`
  const header = Buffer.from([
    0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70,
    0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
    0x69, 0x73, 0x6f, 0x6d, 0x69, 0x73, 0x6f, 0x32,
  ])
  return Buffer.concat([header, Buffer.from(`atlas-mp4-${tag}`, 'utf8')])
}

function writeUniquePng(filePath: string, tag: string): { filePath: string; sha256: string } {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  const buf = makeUniquePng(tag)
  fs.writeFileSync(filePath, buf)
  return { filePath, sha256: crypto.createHash('sha256').update(buf).digest('hex') }
}

async function waitForCondition(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 20))
  }
  throw new Error(`Timeout aguardando condição após ${timeoutMs}ms`)
}

function seedBrollProduction(rootDir: string, ownerUserId: string, flowProjectId: string) {
  const projDir = path.join(rootDir, `proj-${ownerUserId}`)
  const artistDir = path.join(rootDir, `artist-${ownerUserId}`)
  const refsDir = path.join(projDir, '04_Referencias', 'generated')
  fs.mkdirSync(refsDir, { recursive: true })
  fs.mkdirSync(artistDir, { recursive: true })

  const singerSheet = writeUniquePng(path.join(artistDir, 'cantor-sheet.png'), `${ownerUserId}-singer`)
  const officialMic = writeUniquePng(path.join(artistDir, 'mic-oficial.png'), `${ownerUserId}-mic-oficial`)

  const channel = channelRepository.create({
    name: `Daniel de Jesus ${ownerUserId}`,
    description: 'Teste reconciliação remota',
    channelType: 'music',
    color: '#10b981',
  })

  aiStudioRepository.upsertArtistProfile({
    ownerUserId,
    channelId: channel.id,
    stageName: 'Daniel de Jesus',
    formationType: 'solo',
    primaryOfficialImagePath: singerSheet.filePath,
    permanentCharacterSheetPath: singerSheet.filePath,
    facialIdentityNotes: 'Cantor masculino',
    bodyAndAgeNotes: 'Homem adulto',
    referenceMicrophones: [
      {
        id: 'eq-mic-1',
        kind: 'microphone',
        name: 'Condensador Níquel',
        description: 'Microfone condensador em pedestal articulado',
        referenceImagePath: officialMic.filePath,
        isPrimary: true,
      },
    ],
  })

  const project = projectRepository.create({
    name: `Abba Pai Test ${ownerUserId}`,
    description: 'Teste reconciliação remota de jobs Veo',
    projectType: 'music',
    channelId: channel.id,
    projectFolderPath: projDir,
  })

  const run = aiStudioRepository.createRun({
    ownerUserId,
    projectId: project.id,
    channelId: channel.id,
    requestedFormat: 'studio',
    aspectRatio: '16:9',
    autonomyLevel: 'autonomous_bounded',
    imageModel: 'Nano Banana 2.1',
    brollModel: 'Veo 3.1 - Lite [Lower Priority]',
    lipsyncWorkflowPreset: 'ltx-2.5',
    workspaceFolderPath: projDir,
  })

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
  for (const ext of [
    { refId: 'ref-microfone', bracketTag: '[microfone]', label: 'Microfone', nodeKind: 'vehicle_or_prop' as const },
    { refId: 'ref-cenario-persp-1', bracketTag: '[cenario_persp_1]', label: 'Cenário 1', nodeKind: 'complementary_architecture' as const },
    { refId: 'ref-broll-janela', bracketTag: '[broll_janela]', label: 'Janela Chuva', nodeKind: 'complementary_architecture' as const },
  ]) {
    graph.nodes[ext.refId] = {
      refId: ext.refId,
      bracketTag: ext.bracketTag,
      label: ext.label,
      chainKind: ext.nodeKind === 'vehicle_or_prop' ? 'props_and_vehicles' : 'main_scenario_and_architecture',
      nodeKind: ext.nodeKind,
      entityKey: `ref:${ext.refId}`,
      upstreamRefIds: ext.nodeKind === 'complementary_architecture' ? ['ref-cenario-principal'] : [],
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

  for (const node of Object.values(graph.nodes)) {
    if (!node.currentLocalPath) {
      const f = writeUniquePng(path.join(refsDir, `${node.refId}_v1.png`), `${ownerUserId}-${node.refId}`)
      node.currentVersion = 1
      node.currentLocalPath = f.filePath
      node.currentSha256 = f.sha256
      node.status = 'approved'
      node.visuallyApprovedByHuman = true
      node.lockedByHuman = true
    }
    flowImagesRegistry.registerImage({
      projectId: project.id,
      localPath: node.currentLocalPath,
      name: node.refId,
      tagKey: node.refId,
      type: 'cenario',
      origin: 'project_folder',
      approvalStatus: 'approved',
      reusable: true,
    })
  }
  const singerPermId = Object.keys(graph.nodes).find((k) => k.startsWith('perm-cantor-'))!
  aiStudioRepository.saveVisualDependencyGraph({
    ownerUserId,
    projectId: project.id,
    runId: run.id,
    graph,
    flowProjectId,
    flowProjectTitle: 'Atlas AI Studio — Abba, Pai',
  })

  return { project, run, projDir, singerPermId }
}

const approvingQc: SceneFrameVisualQcEvaluator = {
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
        overallScore: 96,
        artistDecharacterized: false,
        blocksLtx25: false,
        summary: `QC aprovou ${input.sceneId}.`,
        rejectionReasons: [],
        checkedCriteria: [],
        recommendedPromptPatch: null,
        inspectedBy: 'antigravity_multimodal_scene_qc',
        comparedReferences: [],
      },
      correctedPrompt: null,
    }
  },
}

describe('Reconciliação Automática de Jobs Remotos no Google Flow', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-remote-reconcil-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    try {
      if (tempRoot && fs.existsSync(tempRoot)) {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    } catch {
      /* ignore cleanup */
    }
  })

  it('classificador de 4 estados diferencia processamento, concluído, inexistente, falha definitiva e ambiguidade fail-closed', () => {
    const flowProjectId = '0e285bdc-ed3f-46b3-b57f-66a3cc08905a'
    const b01MediaId = '5d2bbafa-4e98-45f2-9acc-09a19a0f6229'
    const b02RecoveredId = '88aabbcc-1122-4433-9988-776655443322'
    const submittedOld = '2026-11-30T02:02:46.508Z'
    const nowAfter3Hours = Date.parse('2026-11-30T05:35:00.000Z')
    const nowAfter32Min = Date.parse('2026-11-30T02:35:00.000Z')

    const timeoutRemoteJob = {
      externalJobId: '20261130-020246508-9b81',
      status: 'failed' as const,
      errorCode: 'generation_timeout',
      errorMessage:
        'Flow did not finish the generation in 30 minutes. The generation was submitted and credits were spent; it exists in Flow: https://flow.google.com/project/0e285bdc-ed3f-46b3-b57f-66a3cc08905a?hl=en',
      flowProjectId,
      startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
    }

    expect(extractFlowProjectIdFromText(timeoutRemoteJob.errorMessage)).toBe(flowProjectId)
    expect(
      computePromptOverlapScore(
        'Fine raindrops trickle gently down the exterior glass window',
        'Rain falling on glass window',
      ),
    ).toBeGreaterThan(0.4)

    // 1. EM PROCESSAMENTO: tile ativo no grid do Google Flow
    const resProcessingGrid = classifyRemoteFlowJobFromProjectInspection({
      expectedKind: 'video',
      providerJobId: timeoutRemoteJob.externalJobId,
      submittedAtIso: submittedOld,
      nowMs: nowAfter3Hours,
      isLowerPriority: true,
      remoteJob: timeoutRemoteJob,
      flowProjectId,
      scenePrompt: 'Daniel de Jesus seated on freijo wood stool in atelier library',
      startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
      claimedMediaIds: new Set([b01MediaId]),
      priorMediaIds: new Set([b01MediaId]),
      inspection: {
        projectId: flowProjectId,
        media: [
          { mediaId: 'baf283ae-c570-4f7d-a1d8-f1e5c8900305', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
          { mediaId: b01MediaId, type: 'video', title: 'Rain falling on glass window' },
        ],
        reachedEnd: true,
        queued: false,
        gridState: {
          inProgressCount: 1,
          failedTileCount: 0,
          failedMessages: [],
          videoTileCount: 1,
          checkedAt: new Date(nowAfter3Hours).toISOString(),
        },
      },
    })
    expect(resProcessingGrid.state).toBe('processing')
    expect(resProcessingGrid.canSafelyResubmit).toBe(false)

    // 1b. EM PROCESSAMENTO: dentro da janela de tolerância (32 min < 45 min para Lower Priority)
    const resProcessingGrace = classifyRemoteFlowJobFromProjectInspection({
      expectedKind: 'video',
      providerJobId: timeoutRemoteJob.externalJobId,
      submittedAtIso: submittedOld,
      nowMs: nowAfter32Min,
      isLowerPriority: true,
      remoteJob: timeoutRemoteJob,
      flowProjectId,
      scenePrompt: 'Daniel de Jesus seated on freijo wood stool',
      startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
      claimedMediaIds: new Set([b01MediaId]),
      priorMediaIds: new Set([b01MediaId]),
      inspection: {
        projectId: flowProjectId,
        media: [
          { mediaId: 'baf283ae-c570-4f7d-a1d8-f1e5c8900305', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
          { mediaId: b01MediaId, type: 'video', title: 'Rain falling on glass window' },
        ],
        reachedEnd: true,
        queued: false,
        gridState: {
          inProgressCount: 0,
          failedTileCount: 0,
          failedMessages: [],
          videoTileCount: 1,
          checkedAt: new Date(nowAfter32Min).toISOString(),
        },
      },
    })
    expect(resProcessingGrace.state).toBe('processing')
    expect(resProcessingGrace.canSafelyResubmit).toBe(false)

    // 2. CONCLUÍDO: vídeo finalizado após timeout, mais recente que âncora B02_frame_v2 e distinto de B01
    const resCompleted = classifyRemoteFlowJobFromProjectInspection({
      expectedKind: 'video',
      providerJobId: timeoutRemoteJob.externalJobId,
      submittedAtIso: submittedOld,
      nowMs: nowAfter3Hours,
      isLowerPriority: true,
      remoteJob: timeoutRemoteJob,
      flowProjectId,
      scenePrompt: 'Daniel de Jesus seated on freijo wood stool before studio condenser microphone',
      startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
      claimedMediaIds: new Set([b01MediaId]),
      priorMediaIds: new Set([b01MediaId]),
      inspection: {
        projectId: flowProjectId,
        media: [
          { mediaId: 'img-later-1', type: 'image', title: 'Singer rising from stool' },
          { mediaId: b02RecoveredId, type: 'video', title: 'Singer seated on wooden stool with band' },
          { mediaId: 'baf283ae-c570-4f7d-a1d8-f1e5c8900305', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
          { mediaId: b01MediaId, type: 'video', title: 'Rain falling on glass window' },
        ],
        reachedEnd: true,
        queued: false,
        gridState: {
          inProgressCount: 0,
          failedTileCount: 0,
          failedMessages: [],
          videoTileCount: 2,
          checkedAt: new Date(nowAfter3Hours).toISOString(),
        },
      },
    })
    expect(resCompleted.state).toBe('completed')
    expect(resCompleted.matchedMediaId).toBe(b02RecoveredId)
    expect(resCompleted.canSafelyResubmit).toBe(false)

    // 3. CONFIRMADO INEXISTENTE (espelho exato de Abba, Pai): âncora B02_frame_v2 vista, 0 vídeos mais novos, 0 tiles ativos, > 45 min
    const resNotFound = classifyRemoteFlowJobFromProjectInspection({
      expectedKind: 'video',
      providerJobId: timeoutRemoteJob.externalJobId,
      submittedAtIso: submittedOld,
      nowMs: nowAfter3Hours,
      isLowerPriority: true,
      remoteJob: timeoutRemoteJob,
      flowProjectId,
      scenePrompt: 'Daniel de Jesus seated on freijo wood stool',
      startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
      claimedMediaIds: new Set([b01MediaId]),
      priorMediaIds: new Set([b01MediaId]),
      inspection: {
        projectId: flowProjectId,
        media: [
          { mediaId: 'img-later-1', type: 'image', title: 'Singer rising from stool' },
          { mediaId: 'baf283ae-c570-4f7d-a1d8-f1e5c8900305', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
          { mediaId: b01MediaId, type: 'video', title: 'Rain falling on glass window' },
        ],
        reachedEnd: true,
        queued: false,
        gridState: {
          inProgressCount: 0,
          failedTileCount: 0,
          failedMessages: [],
          videoTileCount: 1,
          checkedAt: new Date(nowAfter3Hours).toISOString(),
        },
      },
    })
    expect(resNotFound.state).toBe('not_found')
    expect(resNotFound.canSafelyResubmit).toBe(true)

    // 4. FAIL-CLOSED EM FALHA GLOBAL DE GRID: `gridState.failedTileCount > 0` é global ao projeto Flow
    // (pode pertencer a outro job concorrente) e NÃO pode sozinho liberar `canSafelyResubmit = true`.
    // Atualizado porque o comportamento antigo confiava em `failedTileCount` global como prova de falha deste job.
    const resProjectWideGridFailed = classifyRemoteFlowJobFromProjectInspection({
      expectedKind: 'video',
      providerJobId: timeoutRemoteJob.externalJobId,
      submittedAtIso: submittedOld,
      nowMs: nowAfter3Hours,
      isLowerPriority: true,
      remoteJob: timeoutRemoteJob,
      flowProjectId,
      scenePrompt: 'Daniel de Jesus seated on freijo wood stool',
      startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
      claimedMediaIds: new Set([b01MediaId]),
      priorMediaIds: new Set([b01MediaId]),
      inspection: {
        projectId: flowProjectId,
        media: [
          { mediaId: 'baf283ae-c570-4f7d-a1d8-f1e5c8900305', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
          { mediaId: b01MediaId, type: 'video', title: 'Rain falling on glass window' },
        ],
        reachedEnd: true,
        queued: false,
        gridState: {
          inProgressCount: 0,
          failedTileCount: 1,
          failedMessages: ['Generation failed. Something went wrong.'],
          videoTileCount: 1,
          checkedAt: new Date(nowAfter3Hours).toISOString(),
        },
      },
    })
    expect(resProjectWideGridFailed.state).toBe('indeterminate')
    expect(resProjectWideGridFailed.canSafelyResubmit).toBe(false)

    // 5. INDETERMINADO (FAIL-CLOSED): múltiplos vídeos não vinculados sem correspondência única -> NUNCA duplica nem associa errado!
    const resAmbiguous = classifyRemoteFlowJobFromProjectInspection({
      expectedKind: 'video',
      providerJobId: timeoutRemoteJob.externalJobId,
      submittedAtIso: submittedOld,
      nowMs: nowAfter3Hours,
      isLowerPriority: true,
      remoteJob: timeoutRemoteJob,
      flowProjectId,
      scenePrompt: 'Daniel de Jesus seated on freijo wood stool',
      startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
      claimedMediaIds: new Set([b01MediaId]),
      priorMediaIds: new Set([b01MediaId]),
      inspection: {
        projectId: flowProjectId,
        media: [
          { mediaId: 'ambig-vid-1', type: 'video', title: 'Untitled clip' },
          { mediaId: 'ambig-vid-2', type: 'video', title: 'Another clip' },
          { mediaId: 'baf283ae-c570-4f7d-a1d8-f1e5c8900305', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
        ],
        reachedEnd: true,
        queued: false,
        gridState: {
          inProgressCount: 0,
          failedTileCount: 0,
          failedMessages: [],
          videoTileCount: 3,
          checkedAt: new Date(nowAfter3Hours).toISOString(),
        },
      },
    })
    expect(resAmbiguous.state).toBe('indeterminate')
    expect(resAmbiguous.canSafelyResubmit).toBe(false)

    // 6. INDETERMINADO (FAIL-CLOSED): varredura truncada antes da âncora -> NUNCA reenvia!
    const resTruncated = classifyRemoteFlowJobFromProjectInspection({
      expectedKind: 'video',
      providerJobId: timeoutRemoteJob.externalJobId,
      submittedAtIso: submittedOld,
      nowMs: nowAfter3Hours,
      isLowerPriority: true,
      remoteJob: timeoutRemoteJob,
      flowProjectId,
      scenePrompt: 'Daniel de Jesus seated on freijo wood stool',
      startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
      claimedMediaIds: new Set([b01MediaId]),
      priorMediaIds: new Set([b01MediaId]),
      inspection: {
        projectId: flowProjectId,
        media: [{ mediaId: 'img-later-1', type: 'image', title: 'Recent image' }],
        reachedEnd: false,
        queued: false,
        gridState: {
          inProgressCount: 0,
          failedTileCount: 0,
          failedMessages: [],
          videoTileCount: 0,
          checkedAt: new Date(nowAfter3Hours).toISOString(),
        },
      },
    })
    expect(resTruncated.state).toBe('indeterminate')
    expect(resTruncated.canSafelyResubmit).toBe(false)
  })

  it('hook compat v6.3.0 injeta telemetria gridState, stopAfterTitle e reachedEnd nos módulos reais do FlowPilot', () => {
    const mediaPath = 'C:\\Projetos\\FlowPilot-v015\\dist\\flow\\media.js'
    if (fs.existsSync(mediaPath)) {
      const raw = fs.readFileSync(mediaPath, 'utf8')
      const patched = transformFlowPilotModuleSource('file:///FP/dist/flow/media.js', raw)
      expect(patched).toContain('readProjectGridState')
      expect(patched).toContain('stopAfterTitle')
      expect(patched).toContain('reachedEnd = true')
      expect(patched).toContain('return { media, reachedEnd }')
    }
    const driverPath = 'C:\\Projetos\\FlowPilot-v015\\dist\\flow\\real-driver.js'
    if (fs.existsSync(driverPath)) {
      const raw = fs.readFileSync(driverPath, 'utf8')
      const patched = transformFlowPilotModuleSource('file:///FP/dist/flow/real-driver.js', raw)
      expect(patched).toContain('listMedia(project, limit, stopAfterTitle)')
      expect(patched).toContain('gridState')
    }
    const httpPath = 'C:\\Projetos\\FlowPilot-v015\\dist\\server\\http.js'
    if (fs.existsSync(httpPath)) {
      const raw = fs.readFileSync(httpPath, 'utf8')
      const patched = transformFlowPilotModuleSource('file:///FP/dist/server/http.js', raw)
      expect(patched).toContain('stopAfterTitle')
    }
  })

  it('reconciliação periódica recupera vídeo concluído no Google Flow após timeout de 30 min sem duplicar, sem travar a fila Veo (B03 continua) e conclui o lote automaticamente', async () => {
    const owner = 'user-periodic-recover-1'
    const flowProjectId = '0e285bdc-ed3f-46b3-b57f-66a3cc08905a'
    const b01MediaId = '5d2bbafa-4e98-45f2-9acc-09a19a0f6229'
    const b02RecoveredMediaId = '99112233-4455-6677-8899-aabbccddeeff'
    const { project, run, projDir, singerPermId } = seedBrollProduction(tempRoot, owner, flowProjectId)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'B02',
          sceneNumber: 1,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'B02 wide shot.',
          ltxPrompt: '',
          veoPrompt: 'Daniel de Jesus seated on freijo wood stool in atelier library.',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
        {
          sceneId: 'B03',
          sceneNumber: 2,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'B03 glass window shot.',
          ltxPrompt: '',
          veoPrompt: 'Close-up rain on studio window.',
          attributes: { sceneId: 'B03', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
        {
          sceneId: 'V05',
          sceneNumber: 3,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 12,
          editEndSec: 18,
          genStartSec: 12,
          genEndSec: 18,
          syncOffsetSec: 0,
          flowPrompt: 'V05 singer singing in atelier.',
          ltxPrompt: 'Natural singing.',
          veoPrompt: '',
          attributes: {
            sceneId: 'V05',
            category: 'VOCAL_PERFORMANCE',
            participants: ['Daniel de Jesus'],
            instruments: [],
            referenceIds: [singerPermId, 'ref-01-cantor', 'ref-02-cantor-character-sheet', 'ref-cenario-persp-1', 'ref-microfone'],
          },
        },
      ],
    })

    for (const [sceneNum, sceneId] of [[1, 'B02'], [2, 'B03']] as const) {
      const f = writeUniquePng(path.join(projDir, '06_Imagens', `${sceneId}_frame_v1.png`), `f-${sceneId}`)
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner,
        projectId: project.id,
        runId: run.id,
        sceneNumber: sceneNum,
        sceneId,
        assetRole: 'frame_image',
        version: 1,
        localPath: f.filePath,
        relativePath: `06_Imagens/${sceneId}_frame_v1.png`,
        sha256: f.sha256,
        fileSize: fs.statSync(f.filePath).size,
        mimeType: 'image/png',
        provider: 'google_flow_flowpilot',
        modelUsed: 'Nano Banana 2.1',
        promptUsed: sceneId,
        approvalStatus: 'approved',
        pilotQcAccepted: true,
        qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
      })
    }

    // B02 sofreu timeout de 30 min no FlowPilot (ainda processando na 1ª inspeção, conclui na 2ª!)
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({ ownerUserId: owner, projectId: project.id, runId: run.id })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'req-b02-timeout-periodic',
      toolName: 'flow_generate_broll',
      sceneNumber: 1,
      referenceId: 'B02',
      generatedVideosCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: '20261130-020246508-9b81',
      errorCode: 'FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW',
      metadata: {
        sceneId: 'B02',
        model: 'Veo 3.1 - Lite [Lower Priority]',
        duration: 6,
        flowProjectId,
        startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
      },
    })

    let inspectCalls = 0
    const downloadedExistingMediaIds: string[] = []
    const capturedImages: FlowImageSubmitRequest[] = []
    const capturedVideos: FlowVideoSubmitRequest[] = []
    const observedVeoStatusesWhileRunning: string[] = []

    const mockProvider = {
      id: 'flowpilot-reconcil-mock',
      kind: 'local_http' as const,
      isMock: false,
      label: 'FlowPilot Reconcil Mock',
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { hookVersion: '6.3.0', headerValue: rev, appliedRules: ['r1'], unmatchedRules: [] } }
      },
      async runSelftest() {
        return { passed: true, checks: [{ name: 'ok', passed: true }] }
      },
      async runDoctor() {
        return { chromeRunning: true, connected: true, signedIn: true, profileDir: null, message: 'OK', acceptUploadRights: false }
      },
      async ensureSafeAcceptUploadRightsFalse() { return false },
      async getCredits() { return { flowBalance: { credits: 11801 } } },
      async capabilities() {
        const imgModels = [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, pricingStatus: 'confirmed_free' as const, aspectRatios: ['16:9'], discoveredFromProvider: true }]
        const vidModels = [{ id: 'Veo 3.1 - Lite [Lower Priority]', label: 'Veo 3.1 - Lite [Lower Priority]', supportsVideo: true, credits: 0, pricingStatus: 'confirmed_free' as const, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'], discoveredFromProvider: true }]
        return {
          providerId: 'flowpilot', providerKind: 'local_http' as const, providerLabel: 'Mock', isMock: false,
          connected: true, authenticated: true, requiresFlowProjectSelection: true, requiresUploadRightsConsent: true,
          acceptUploadRights: false, busyWithRunningJob: false, chromeRunning: true, flowPilotVersion: '0.1.5',
          flowProjects: [{ id: flowProjectId, title: 'Atlas AI Studio — Abba, Pai' }],
          credits: { flowBalance: { credits: 11801 } },
          maxConcurrency: 1, maxReferenceImages: 10, maxReferenceSizeBytes: 25 * 1024 * 1024,
          supportedReferenceMimeTypes: ['image/png', 'image/jpeg'], supportsPriority: false, priorities: [],
          directVideo: { supported: true, supportsReferenceImages: false, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          image: { supported: true, supportsReferenceImages: true, models: imgModels, discoveredModels: imgModels, aspectRatios: ['16:9'], maxVariants: 4 },
          imageToVideo: { supported: true, supportsReferenceImages: false, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          discoveredAt: new Date().toISOString(), error: null,
        }
      },
      async listJobs() {
        return [
          {
            externalJobId: '20261130-020100107-23aa',
            status: 'completed' as const,
            flowProjectId,
            createdAt: '2026-11-30T02:01:00.107Z',
            finishedAt: '2026-11-30T02:02:22.990Z',
            assets: [{ id: b01MediaId, uri: '/jobs/b01/files/0', mimeType: 'video/mp4', metadata: { mediaId: b01MediaId } }],
          },
        ]
      },
      async getJob(id: string) {
        if (id === '20261130-020246508-9b81') {
          return {
            externalJobId: id,
            status: 'failed' as const,
            errorCode: 'generation_timeout',
            errorMessage: `Flow did not finish the generation in 30 minutes. It exists in Flow: https://flow.google.com/project/${flowProjectId}?hl=en`,
            flowProjectId,
            startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
            createdAt: '2026-11-30T02:02:46.508Z',
          }
        }
        if (id.startsWith('fp-vid-')) {
          return {
            externalJobId: id,
            status: 'completed' as const,
            creditsUsed: 0,
            modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
            assets: [{ id: `media-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'video/mp4', metadata: { mediaId: `media-${id}` } }],
          }
        }
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: 0,
          modelUsed: 'Nano Banana 2.1',
          assets: [{ id: `media-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'image/png', metadata: { mediaId: `media-${id}` } }],
        }
      },
      async inspectProjectMedia(projId: string): Promise<FlowProjectMediaInspection> {
        inspectCalls += 1
        if (inspectCalls === 1) {
          // 1ª verificação: Google Flow ainda renderizando B02 (tile em progresso!)
          return {
            projectId: projId,
            media: [
              { mediaId: 'baf283ae-c570-4f7d-a1d8-f1e5c8900305', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
              { mediaId: b01MediaId, type: 'video', title: 'Rain falling on glass window' },
            ],
            reachedEnd: true,
            queued: false,
            gridState: { inProgressCount: 1, failedTileCount: 0, failedMessages: [], videoTileCount: 1, checkedAt: new Date().toISOString() },
          }
        }
        // 2ª verificação periódica: vídeo B02 concluiu no Google Flow!
        return {
          projectId: projId,
          media: [
            { mediaId: b02RecoveredMediaId, type: 'video', title: 'Daniel seated on wooden stool in atelier library' },
            { mediaId: 'baf283ae-c570-4f7d-a1d8-f1e5c8900305', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
            { mediaId: b01MediaId, type: 'video', title: 'Rain falling on glass window' },
          ],
          reachedEnd: true,
          queued: false,
          gridState: { inProgressCount: 0, failedTileCount: 0, failedMessages: [], videoTileCount: 2, checkedAt: new Date().toISOString() },
        }
      },
      async downloadExistingMedia(mediaId: string, _proj: string | undefined, destPath: string) {
        downloadedExistingMediaIds.push(mediaId)
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        const mp4 = makeMinimalMp4(`recovered-${mediaId}`)
        fs.writeFileSync(destPath, mp4)
        return { filePath: destPath, mimeType: 'video/mp4', fileSize: mp4.length }
      },
      async submitImage(req: FlowImageSubmitRequest) {
        capturedImages.push(req)
        return { externalJobId: `fp-img-${capturedImages.length}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: flowProjectId }
      },
      async submitVideo(req: FlowVideoSubmitRequest) {
        capturedVideos.push(req)
        return { externalJobId: `fp-vid-${capturedVideos.length}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: flowProjectId }
      },
      async downloadAsset(assetRef: { mimeType: string; id: string }, destPath: string) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        const buf = assetRef.mimeType.startsWith('video/') ? makeMinimalMp4(assetRef.id) : makeUniquePng(assetRef.id)
        fs.writeFileSync(destPath, buf)
        return { filePath: destPath, mimeType: assetRef.mimeType, fileSize: buf.length }
      },
    }

    const flowService = new FlowSceneAndBrollService({
      provider: mockProvider as unknown as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
        stopService: async () => undefined,
      },
      sceneFrameQc: approvingQc,
      pollIntervalMs: 15,
      verifyDomSelectorsOnStart: true,
    })
    const executor = new AtlasToolsExecutor({ flowSceneService: flowService })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      sceneFrameQcService: approvingQc,
      sceneFrameInterSceneDelayMs: 0,
      sceneFrameRateLimitBaseBackoffMs: 25,
      sceneFrameRemoteReconciliationIntervalMs: 50,
      flowModelsProbeProvider: mockProvider as unknown as never,
      flowCapabilitiesCacheFilePath: null,
      callbacks: {
        onRunUpdated: () => {
          const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
          if (snap.sceneFrameBatch?.status === 'running' && snap.sceneFrameBatch.queues?.brollVideos) {
            observedVeoStatusesWhileRunning.push(snap.sceneFrameBatch.queues.brollVideos.status)
          }
        },
      },
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, { approvalMode: 'autonomous' })

    await waitForCondition(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return snap.sceneFrameBatch?.status === 'completed'
    }, 10_000)

    const finalBatch = orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch!
    expect(finalBatch.status).toBe('completed')
    expect(finalBatch.brollVideosCompletedCount).toBe(2)
    expect(finalBatch.approvedCount).toBe(3)
    expect(finalBatch.recoveredJobsCount).toBeGreaterThanOrEqual(1)

    // B02 JAMAIS foi duplicado em submitVideo; apenas B03 foi submetido normalmente!
    expect(capturedVideos.map((v) => v.sceneId)).toEqual(['B03'])
    expect(capturedImages.map((i) => i.sceneId)).toEqual(['V05'])
    expect(downloadedExistingMediaIds).toEqual([b02RecoveredMediaId])
    expect(inspectCalls).toBeGreaterThanOrEqual(2)

    // A fila Veo JAMAIS apareceu como 'paused' enquanto o lote estava rodando!
    expect(observedVeoStatusesWhileRunning).not.toContain('paused')

    // Ledger e asset de B02 consolidados com identificadores remotos persistidos!
    const b02Ledger = aiStudioRepository.getCostLedgerByRequestId('req-b02-timeout-periodic')
    expect(b02Ledger?.status).toBe('committed')
    expect(b02Ledger?.metadata?.remoteMediaId).toBe(b02RecoveredMediaId)
    expect(b02Ledger?.metadata?.flowProjectId).toBe(flowProjectId)
    const b02Asset = aiStudioRepository
      .listSceneAssetsByRun(run.id, owner)
      .find((a) => a.sceneNumber === 1 && a.assetRole === 'broll_video')
    expect(b02Asset).toBeTruthy()
    expect(fs.existsSync(b02Asset!.localPath)).toBe(true)
    expect((b02Asset!.qcReport as Record<string, unknown>)?.remoteMediaId).toBe(b02RecoveredMediaId)
  }, 15_000)

  it('quando confirmado inexistente no Google Flow (cenário real Abba, Pai B02 após >45min), libera ledger (0 cr.), reenvia com segurança e persiste identificadores entre reinícios', async () => {
    const owner = 'user-confirmed-not-found-2'
    const flowProjectId = '0e285bdc-ed3f-46b3-b57f-66a3cc08905a'
    const b01MediaId = '5d2bbafa-4e98-45f2-9acc-09a19a0f6229'
    const { project, run, projDir } = seedBrollProduction(tempRoot, owner, flowProjectId)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'B02',
          sceneNumber: 3,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'B02 atelier wide.',
          ltxPrompt: '',
          veoPrompt: 'Daniel de Jesus seated on freijo wood stool in atelier library.',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
        {
          sceneId: 'B03',
          sceneNumber: 17,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'B03 window.',
          ltxPrompt: '',
          veoPrompt: 'Raindrops on glass window.',
          attributes: { sceneId: 'B03', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
      ],
    })

    for (const [sceneNum, sceneId] of [[3, 'B02'], [17, 'B03']] as const) {
      const f = writeUniquePng(path.join(projDir, '06_Imagens', `${sceneId}_frame_v1.png`), `nf-${sceneId}`)
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner,
        projectId: project.id,
        runId: run.id,
        sceneNumber: sceneNum,
        sceneId,
        assetRole: 'frame_image',
        version: 1,
        localPath: f.filePath,
        relativePath: `06_Imagens/${sceneId}_frame_v1.png`,
        sha256: f.sha256,
        fileSize: fs.statSync(f.filePath).size,
        mimeType: 'image/png',
        provider: 'google_flow_flowpilot',
        modelUsed: 'Nano Banana 2.1',
        promptUsed: sceneId,
        approvalStatus: 'approved',
        pilotQcAccepted: true,
        qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
      })
    }

    // Simula entrada legada exatamente como em Abba, Pai (sem flowProjectId salvo inicialmente no metadata!)
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({ ownerUserId: owner, projectId: project.id, runId: run.id })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'brollvid-abba-b02-legacy',
      toolName: 'flow_generate_broll',
      sceneNumber: 3,
      referenceId: 'B02',
      generatedVideosCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: '20261130-020246508-9b81',
      errorCode: 'FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW',
      metadata: {
        sceneId: 'B02',
        model: 'Veo 3.1 - Lite [Lower Priority]',
        duration: 6,
        submittedAt: '2026-11-30T02:02:46.508Z',
      },
    })

    const capturedVideos: FlowVideoSubmitRequest[] = []
    const mockProvider = {
      id: 'flowpilot-nf-mock',
      kind: 'local_http' as const,
      isMock: false,
      label: 'FlowPilot NF Mock',
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { hookVersion: '6.3.0', headerValue: rev, appliedRules: ['r1'], unmatchedRules: [] } }
      },
      async runSelftest() { return { passed: true, checks: [{ name: 'ok', passed: true }] } },
      async runDoctor() { return { chromeRunning: true, connected: true, signedIn: true, profileDir: null, message: 'OK', acceptUploadRights: false } },
      async ensureSafeAcceptUploadRightsFalse() { return false },
      async getCredits() { return { flowBalance: { credits: 11801 } } },
      async capabilities() {
        const imgModels = [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, pricingStatus: 'confirmed_free' as const, aspectRatios: ['16:9'], discoveredFromProvider: true }]
        const vidModels = [{ id: 'Veo 3.1 - Lite [Lower Priority]', label: 'Veo 3.1 - Lite [Lower Priority]', supportsVideo: true, credits: 0, pricingStatus: 'confirmed_free' as const, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'], discoveredFromProvider: true }]
        return {
          providerId: 'flowpilot', providerKind: 'local_http' as const, providerLabel: 'Mock', isMock: false,
          connected: true, authenticated: true, requiresFlowProjectSelection: true, requiresUploadRightsConsent: true,
          acceptUploadRights: false, busyWithRunningJob: false, chromeRunning: true, flowPilotVersion: '0.1.5',
          flowProjects: [{ id: flowProjectId, title: 'Atlas AI Studio — Abba, Pai' }],
          credits: { flowBalance: { credits: 11801 } },
          maxConcurrency: 1, maxReferenceImages: 10, maxReferenceSizeBytes: 25 * 1024 * 1024,
          supportedReferenceMimeTypes: ['image/png', 'image/jpeg'], supportsPriority: false, priorities: [],
          directVideo: { supported: true, supportsReferenceImages: false, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          image: { supported: true, supportsReferenceImages: true, models: imgModels, discoveredModels: imgModels, aspectRatios: ['16:9'], maxVariants: 4 },
          imageToVideo: { supported: true, supportsReferenceImages: false, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          discoveredAt: new Date().toISOString(), error: null,
        }
      },
      async listJobs() {
        return [
          {
            externalJobId: '20261130-020100107-23aa',
            status: 'completed' as const,
            flowProjectId,
            createdAt: '2026-11-30T02:01:00.107Z',
            finishedAt: '2026-11-30T02:02:22.990Z',
            assets: [{ id: b01MediaId, uri: '/jobs/b01/files/0', mimeType: 'video/mp4', metadata: { mediaId: b01MediaId } }],
          },
        ]
      },
      async getJob(id: string) {
        if (id === '20261130-020246508-9b81') {
          return {
            externalJobId: id,
            status: 'failed' as const,
            errorCode: 'generation_timeout',
            errorMessage: `Flow did not finish the generation in 30 minutes. It exists in Flow: https://flow.google.com/project/${flowProjectId}?hl=en`,
            flowProjectId,
            startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
            createdAt: '2026-11-30T02:02:46.508Z',
          }
        }
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: 0,
          modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
          assets: [{ id: `media-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'video/mp4', metadata: { mediaId: `media-${id}` } }],
        }
      },
      async inspectProjectMedia(projId: string): Promise<FlowProjectMediaInspection> {
        return {
          projectId: projId,
          media: [
            { mediaId: 'img-recent', type: 'image', title: 'Singer rising from wooden stool' },
            { mediaId: 'baf283ae-c570-4f7d-a1d8-f1e5c8900305', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
            { mediaId: b01MediaId, type: 'video', title: 'Rain falling on glass window' },
          ],
          reachedEnd: true,
          queued: false,
          gridState: { inProgressCount: 0, failedTileCount: 0, failedMessages: [], videoTileCount: 1, checkedAt: new Date().toISOString() },
        }
      },
      async submitImage() { throw new Error('unexpected image submit') },
      async submitVideo(req: FlowVideoSubmitRequest) {
        capturedVideos.push(req)
        return { externalJobId: `fp-vid-resubmit-${capturedVideos.length}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: flowProjectId }
      },
      async downloadAsset(assetRef: { id: string; mimeType: string }, destPath: string) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        const mp4 = makeMinimalMp4(assetRef.id)
        fs.writeFileSync(destPath, mp4)
        return { filePath: destPath, mimeType: 'video/mp4', fileSize: mp4.length }
      },
    }

    const flowService = new FlowSceneAndBrollService({
      provider: mockProvider as unknown as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
        stopService: async () => undefined,
      },
      sceneFrameQc: approvingQc,
      pollIntervalMs: 15,
      remoteReconciliationGraceOverrideMs: { lowerPriorityVideoMs: 10 },
    })
    const executor = new AtlasToolsExecutor({ flowSceneService: flowService })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      sceneFrameQcService: approvingQc,
      sceneFrameInterSceneDelayMs: 0,
      sceneFrameRemoteReconciliationIntervalMs: 40,
      flowModelsProbeProvider: mockProvider as unknown as never,
      flowCapabilitiesCacheFilePath: null,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, { approvalMode: 'autonomous', scope: 'broll_only' })

    await waitForCondition(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return snap.sceneFrameBatch?.status === 'completed'
    }, 10_000)

    // 1. Ledger legado confirmado inexistente foi liberado com 0 cr. e identificadores persistidos
    const oldLedger = aiStudioRepository.getCostLedgerByRequestId('brollvid-abba-b02-legacy')
    expect(oldLedger?.status).toBe('released')
    expect(oldLedger?.actualCredits).toBe(0)
    expect(oldLedger?.errorCode).toBe('FLOW_REMOTE_JOB_CONFIRMED_NOT_FOUND')
    expect(oldLedger?.metadata?.flowProjectId).toBe(flowProjectId)
    expect(oldLedger?.metadata?.startFrameFileName).toBe('B02_frame_v2_05984a20b384_2560px_q2.jpg')

    // 2. B02 foi reenviado com segurança após confirmação e B03 também concluiu!
    expect(capturedVideos.map((v) => v.sceneId)).toEqual(['B02', 'B03'])

    // 3. Simula reinício do Atlas (nova instância limpa lendo o mesmo SQLite) -> identificadores e vídeos preservados!
    const restartedOrchestrator = new AiStudioProductionOrchestrator({
      executor,
      sceneFrameQcService: approvingQc,
    })
    const restartedSnap = restartedOrchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(restartedSnap.sceneFrameBatch?.status).toBe('completed')
    expect(restartedSnap.sceneFrameBatch?.brollVideosCompletedCount).toBe(2)
    expect(restartedSnap.sceneFrameBatch?.items['3']?.videoFlowProjectId).toBe(flowProjectId)
    expect(restartedSnap.sceneFrameBatch?.items['3']?.videoRemoteMediaId).toBe('media-fp-vid-resubmit-1')
  }, 15_000)

  it('cena que o Flow aceita e nunca renderiza (B02 de Abba, Pai: 9 timeouts) sai da fila após o limite, sem reenviar para sempre, e B03 conclui', async () => {
    const owner = 'user-never-rendered-b02'
    const flowProjectId = '0e285bdc-ed3f-46b3-b57f-66a3cc08905a'
    const b01MediaId = '5d2bbafa-4e98-45f2-9acc-09a19a0f6229'
    const { project, run, projDir } = seedBrollProduction(tempRoot, owner, flowProjectId)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'B02',
          sceneNumber: 3,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'B02 atelier wide.',
          ltxPrompt: '',
          veoPrompt: 'Daniel de Jesus seated on freijo wood stool in atelier library.',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
        {
          sceneId: 'B03',
          sceneNumber: 17,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'B03 window.',
          ltxPrompt: '',
          veoPrompt: 'Raindrops on glass window.',
          attributes: { sceneId: 'B03', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
      ],
    })

    for (const [sceneNum, sceneId] of [[3, 'B02'], [17, 'B03']] as const) {
      const f = writeUniquePng(path.join(projDir, '06_Imagens', `${sceneId}_frame_v1.png`), `nf-${sceneId}`)
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner,
        projectId: project.id,
        runId: run.id,
        sceneNumber: sceneNum,
        sceneId,
        assetRole: 'frame_image',
        version: 1,
        localPath: f.filePath,
        relativePath: `06_Imagens/${sceneId}_frame_v1.png`,
        sha256: f.sha256,
        fileSize: fs.statSync(f.filePath).size,
        mimeType: 'image/png',
        provider: 'google_flow_flowpilot',
        modelUsed: 'Nano Banana 2.1',
        promptUsed: sceneId,
        approvalStatus: 'approved',
        pilotQcAccepted: true,
        qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
      })
    }

    // Simula entrada legada exatamente como em Abba, Pai (sem flowProjectId salvo inicialmente no metadata!)
    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({ ownerUserId: owner, projectId: project.id, runId: run.id })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'brollvid-abba-b02-legacy',
      toolName: 'flow_generate_broll',
      sceneNumber: 3,
      referenceId: 'B02',
      generatedVideosCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: '20261130-020246508-9b81',
      errorCode: 'FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW',
      metadata: {
        sceneId: 'B02',
        model: 'Veo 3.1 - Lite [Lower Priority]',
        duration: 6,
        submittedAt: '2026-11-30T02:02:46.508Z',
      },
    })

    const capturedVideos: FlowVideoSubmitRequest[] = []
    const mockProvider = {
      id: 'flowpilot-nf-mock',
      kind: 'local_http' as const,
      isMock: false,
      label: 'FlowPilot NF Mock',
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { hookVersion: '6.3.0', headerValue: rev, appliedRules: ['r1'], unmatchedRules: [] } }
      },
      async runSelftest() { return { passed: true, checks: [{ name: 'ok', passed: true }] } },
      async runDoctor() { return { chromeRunning: true, connected: true, signedIn: true, profileDir: null, message: 'OK', acceptUploadRights: false } },
      async ensureSafeAcceptUploadRightsFalse() { return false },
      async getCredits() { return { flowBalance: { credits: 11801 } } },
      async capabilities() {
        const imgModels = [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, pricingStatus: 'confirmed_free' as const, aspectRatios: ['16:9'], discoveredFromProvider: true }]
        const vidModels = [{ id: 'Veo 3.1 - Lite [Lower Priority]', label: 'Veo 3.1 - Lite [Lower Priority]', supportsVideo: true, credits: 0, pricingStatus: 'confirmed_free' as const, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'], discoveredFromProvider: true }]
        return {
          providerId: 'flowpilot', providerKind: 'local_http' as const, providerLabel: 'Mock', isMock: false,
          connected: true, authenticated: true, requiresFlowProjectSelection: true, requiresUploadRightsConsent: true,
          acceptUploadRights: false, busyWithRunningJob: false, chromeRunning: true, flowPilotVersion: '0.1.5',
          flowProjects: [{ id: flowProjectId, title: 'Atlas AI Studio — Abba, Pai' }],
          credits: { flowBalance: { credits: 11801 } },
          maxConcurrency: 1, maxReferenceImages: 10, maxReferenceSizeBytes: 25 * 1024 * 1024,
          supportedReferenceMimeTypes: ['image/png', 'image/jpeg'], supportsPriority: false, priorities: [],
          directVideo: { supported: true, supportsReferenceImages: false, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          image: { supported: true, supportsReferenceImages: true, models: imgModels, discoveredModels: imgModels, aspectRatios: ['16:9'], maxVariants: 4 },
          imageToVideo: { supported: true, supportsReferenceImages: false, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          discoveredAt: new Date().toISOString(), error: null,
        }
      },
      async listJobs() {
        return [
          {
            externalJobId: '20261130-020100107-23aa',
            status: 'completed' as const,
            flowProjectId,
            createdAt: '2026-11-30T02:01:00.107Z',
            finishedAt: '2026-11-30T02:02:22.990Z',
            assets: [{ id: b01MediaId, uri: '/jobs/b01/files/0', mimeType: 'video/mp4', metadata: { mediaId: b01MediaId } }],
          },
        ]
      },
      async getJob(id: string) {
        if (id === '20261130-020246508-9b81' || id.startsWith('fp-vid-resubmit-') && capturedVideos[Number(id.split('-').pop()) - 1]?.sceneId === 'B02') {
          return {
            externalJobId: id,
            status: 'failed' as const,
            errorCode: 'generation_timeout',
            errorMessage: `Flow did not finish the generation in 30 minutes. It exists in Flow: https://flow.google.com/project/${flowProjectId}?hl=en`,
            flowProjectId,
            startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
            createdAt: '2026-11-30T02:02:46.508Z',
          }
        }
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: 0,
          modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
          assets: [{ id: `media-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'video/mp4', metadata: { mediaId: `media-${id}` } }],
        }
      },
      async inspectProjectMedia(projId: string): Promise<FlowProjectMediaInspection> {
        return {
          projectId: projId,
          media: [
            { mediaId: 'img-recent', type: 'image', title: 'Singer rising from wooden stool' },
            { mediaId: 'baf283ae-c570-4f7d-a1d8-f1e5c8900305', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
            { mediaId: b01MediaId, type: 'video', title: 'Rain falling on glass window' },
          ],
          reachedEnd: true,
          queued: false,
          gridState: { inProgressCount: 0, failedTileCount: 0, failedMessages: [], videoTileCount: 1, checkedAt: new Date().toISOString() },
        }
      },
      async submitImage() { throw new Error('unexpected image submit') },
      async submitVideo(req: FlowVideoSubmitRequest) {
        capturedVideos.push(req)
        return { externalJobId: `fp-vid-resubmit-${capturedVideos.length}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: flowProjectId }
      },
      async downloadAsset(assetRef: { id: string; mimeType: string }, destPath: string) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        const mp4 = makeMinimalMp4(assetRef.id)
        fs.writeFileSync(destPath, mp4)
        return { filePath: destPath, mimeType: 'video/mp4', fileSize: mp4.length }
      },
    }

    const flowService = new FlowSceneAndBrollService({
      provider: mockProvider as unknown as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
        stopService: async () => undefined,
      },
      sceneFrameQc: approvingQc,
      pollIntervalMs: 15,
      remoteReconciliationGraceOverrideMs: { lowerPriorityVideoMs: 10 },
    })
    const executor = new AtlasToolsExecutor({ flowSceneService: flowService })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      sceneFrameQcService: approvingQc,
      sceneFrameInterSceneDelayMs: 0,
      sceneFrameRemoteReconciliationIntervalMs: 40,
      flowModelsProbeProvider: mockProvider as unknown as never,
      flowCapabilitiesCacheFilePath: null,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, { approvalMode: 'autonomous', scope: 'broll_only' })

    await waitForCondition(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      const b02Status = snap.sceneFrameBatch?.items['3']?.videoStatus
      const b03Status = snap.sceneFrameBatch?.items['17']?.videoStatus
      return b02Status === 'error' && b03Status === 'completed'
    }, 10_000)

    const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    const b02 = snap.sceneFrameBatch?.items['3']
    // B02 nunca renderiza: sai da fila com motivo explícito depois do limite (o job legado conta como o 1º envio).
    expect(b02?.videoStatus).toBe('error')
    expect(b02?.lastVideoErrorCode).toBe('BROLL_VIDEO_NEVER_RENDERED')
    expect(b02?.videoNotRenderedStrikes).toBe(MAX_BROLL_VIDEO_NOT_RENDERED_STRIKES)
    expect(capturedVideos.filter((v) => v.sceneId === 'B02')).toHaveLength(MAX_BROLL_VIDEO_NOT_RENDERED_STRIKES - 1)
    // B03 não fica preso atrás da B02.
    expect(capturedVideos.filter((v) => v.sceneId === 'B03')).toHaveLength(1)
    expect(snap.sceneFrameBatch?.items['17']?.videoStatus).toBe('completed')

    // Retomadas (manuais ou do Modo Autônomo) reabrem a B02 só até o teto TOTAL persistido no item.
    for (let round = 0; round < 4; round += 1) {
      await waitForCondition(() => orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch?.status !== 'running', 10_000)
      await orchestrator.resumeSceneFrameBatch(run.id, owner)
      await waitForCondition(() => {
        const s2 = orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch
        return s2?.items['3']?.videoStatus === 'error' && s2.status !== 'running'
      }, 10_000)
    }
    const b02After = orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch?.items['3']
    expect(b02After?.videoNotRenderedStrikes).toBe(MAX_BROLL_VIDEO_TOTAL_NOT_RENDERED_STRIKES)
    expect(capturedVideos.filter((v) => v.sceneId === 'B02')).toHaveLength(MAX_BROLL_VIDEO_TOTAL_NOT_RENDERED_STRIKES - 1)
    expect(capturedVideos.filter((v) => v.sceneId === 'B03')).toHaveLength(1)
  }, 60_000)

  it('quando resultado no Google Flow é ambíguo (fail-closed), mantém proteção contra duplicidade de B02 sem bloquear B03 na fila Veo', async () => {
    const owner = 'user-ambiguous-nonblocking-3'
    const flowProjectId = '0e285bdc-ed3f-46b3-b57f-66a3cc08905a'
    const { project, run, projDir } = seedBrollProduction(tempRoot, owner, flowProjectId)

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes: [
        {
          sceneId: 'B02',
          sceneNumber: 3,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 0,
          editEndSec: 6,
          genStartSec: 0,
          genEndSec: 6,
          syncOffsetSec: 0,
          flowPrompt: 'B02 wide.',
          ltxPrompt: '',
          veoPrompt: 'Daniel de Jesus seated on freijo wood stool.',
          attributes: { sceneId: 'B02', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
        {
          sceneId: 'B03',
          sceneNumber: 17,
          sceneKind: 'broll',
          intervalClass: 'instrumental_or_gap',
          requiresLipSync: false,
          editStartSec: 6,
          editEndSec: 12,
          genStartSec: 6,
          genEndSec: 12,
          syncOffsetSec: 0,
          flowPrompt: 'B03 window.',
          ltxPrompt: '',
          veoPrompt: 'Raindrops on studio window.',
          attributes: { sceneId: 'B03', category: 'NARRATIVE_BROLL', participants: [], instruments: [], referenceIds: ['ref-broll-janela'] },
        },
      ],
    })

    for (const [sceneNum, sceneId] of [[3, 'B02'], [17, 'B03']] as const) {
      const f = writeUniquePng(path.join(projDir, '06_Imagens', `${sceneId}_frame_v1.png`), `amb-${sceneId}`)
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner,
        projectId: project.id,
        runId: run.id,
        sceneNumber: sceneNum,
        sceneId,
        assetRole: 'frame_image',
        version: 1,
        localPath: f.filePath,
        relativePath: `06_Imagens/${sceneId}_frame_v1.png`,
        sha256: f.sha256,
        fileSize: fs.statSync(f.filePath).size,
        mimeType: 'image/png',
        provider: 'google_flow_flowpilot',
        modelUsed: 'Nano Banana 2.1',
        promptUsed: sceneId,
        approvalStatus: 'approved',
        pilotQcAccepted: true,
        qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
      })
    }

    const anchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({ ownerUserId: owner, projectId: project.id, runId: run.id })
    aiStudioRepository.reserveCostLedgerEntry({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      approvalId: anchor.id,
      requestId: 'brollvid-b02-ambiguous',
      toolName: 'flow_generate_broll',
      sceneNumber: 3,
      referenceId: 'B02',
      generatedVideosCount: 1,
      providerQuotedCredits: 0,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0,
      initialStatus: 'uncertain_needs_reconciliation',
      providerJobId: '20261130-020246508-9b81',
      errorCode: 'FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW',
      metadata: { sceneId: 'B02', model: 'Veo 3.1 - Lite [Lower Priority]', duration: 6, flowProjectId },
    })

    const capturedVideos: FlowVideoSubmitRequest[] = []
    const mockProvider = {
      id: 'flowpilot-amb-mock',
      kind: 'local_http' as const,
      isMock: false,
      label: 'FlowPilot Amb Mock',
      async getHealth() {
        const rev = getDefaultFlowCompatStore().getActiveRevision()
        return { ok: true, version: '0.1.5', compatHeader: rev, atlasCompat: { hookVersion: '6.3.0', headerValue: rev, appliedRules: ['r1'], unmatchedRules: [] } }
      },
      async runSelftest() { return { passed: true, checks: [{ name: 'ok', passed: true }] } },
      async runDoctor() { return { chromeRunning: true, connected: true, signedIn: true, profileDir: null, message: 'OK', acceptUploadRights: false } },
      async ensureSafeAcceptUploadRightsFalse() { return false },
      async getCredits() { return { flowBalance: { credits: 11801 } } },
      async capabilities() {
        const imgModels = [{ id: 'Nano Banana 2.1', label: 'Nano Banana 2.1', supportsImage: true, credits: 0, pricingStatus: 'confirmed_free' as const, aspectRatios: ['16:9'], discoveredFromProvider: true }]
        const vidModels = [{ id: 'Veo 3.1 - Lite [Lower Priority]', label: 'Veo 3.1 - Lite [Lower Priority]', supportsVideo: true, credits: 0, pricingStatus: 'confirmed_free' as const, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'], discoveredFromProvider: true }]
        return {
          providerId: 'flowpilot', providerKind: 'local_http' as const, providerLabel: 'Mock', isMock: false,
          connected: true, authenticated: true, requiresFlowProjectSelection: true, requiresUploadRightsConsent: true,
          acceptUploadRights: false, busyWithRunningJob: false, chromeRunning: true, flowPilotVersion: '0.1.5',
          flowProjects: [{ id: flowProjectId, title: 'Atlas AI Studio — Abba, Pai' }],
          credits: { flowBalance: { credits: 11801 } },
          maxConcurrency: 1, maxReferenceImages: 10, maxReferenceSizeBytes: 25 * 1024 * 1024,
          supportedReferenceMimeTypes: ['image/png', 'image/jpeg'], supportsPriority: false, priorities: [],
          directVideo: { supported: true, supportsReferenceImages: false, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          image: { supported: true, supportsReferenceImages: true, models: imgModels, discoveredModels: imgModels, aspectRatios: ['16:9'], maxVariants: 4 },
          imageToVideo: { supported: true, supportsReferenceImages: false, models: vidModels, discoveredModels: vidModels, durations: [6, 8], aspectRatios: ['16:9'], resolutions: ['720p'] },
          discoveredAt: new Date().toISOString(), error: null,
        }
      },
      async listJobs() { return [] },
      async getJob(id: string) {
        if (id === '20261130-020246508-9b81') {
          return {
            externalJobId: id,
            status: 'failed' as const,
            errorCode: 'generation_timeout',
            errorMessage: `Flow did not finish in 30 minutes: https://flow.google.com/project/${flowProjectId}?hl=en`,
            flowProjectId,
            startFrameFileName: 'B02_frame_v2_05984a20b384_2560px_q2.jpg',
          }
        }
        return {
          externalJobId: id,
          status: 'completed' as const,
          creditsUsed: 0,
          modelUsed: 'Veo 3.1 - Lite [Lower Priority]',
          assets: [{ id: `media-${id}`, uri: `/jobs/${id}/files/0`, mimeType: 'video/mp4', metadata: { mediaId: `media-${id}` } }],
        }
      },
      async inspectProjectMedia(projId: string): Promise<FlowProjectMediaInspection> {
        return {
          projectId: projId,
          media: [
            { mediaId: 'ambig-1', type: 'video', title: 'Untitled video' },
            { mediaId: 'ambig-2', type: 'video', title: 'Untitled clip' },
            { mediaId: 'baf283ae', type: 'image', title: 'B02_frame_v2_05984a20b384_2560px_q2.jpg' },
          ],
          reachedEnd: true,
          queued: false,
          gridState: { inProgressCount: 0, failedTileCount: 0, failedMessages: [], videoTileCount: 2, checkedAt: new Date().toISOString() },
        }
      },
      async submitImage() { throw new Error('unexpected image submit') },
      async submitVideo(req: FlowVideoSubmitRequest) {
        capturedVideos.push(req)
        return { externalJobId: `fp-vid-b03-${capturedVideos.length}`, acceptedAt: new Date().toISOString(), resolvedFlowProjectId: flowProjectId }
      },
      async downloadAsset(assetRef: { id: string; mimeType: string }, destPath: string) {
        fs.mkdirSync(path.dirname(destPath), { recursive: true })
        const mp4 = makeMinimalMp4(assetRef.id)
        fs.writeFileSync(destPath, mp4)
        return { filePath: destPath, mimeType: 'video/mp4', fileSize: mp4.length }
      },
    }

    const flowService = new FlowSceneAndBrollService({
      provider: mockProvider as unknown as never,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
        stopService: async () => undefined,
      },
      sceneFrameQc: approvingQc,
      pollIntervalMs: 15,
    })
    const executor = new AtlasToolsExecutor({ flowSceneService: flowService })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor,
      sceneFrameQcService: approvingQc,
      sceneFrameInterSceneDelayMs: 0,
      sceneFrameRemoteReconciliationIntervalMs: 30,
      flowModelsProbeProvider: mockProvider as unknown as never,
      flowCapabilitiesCacheFilePath: null,
    })

    await orchestrator.startSceneFrameBatch(run.id, owner, { approvalMode: 'autonomous', scope: 'broll_only' })

    await waitForCondition(() => {
      const snap = orchestrator.getWorkspaceSnapshot(run.id, owner)
      return Boolean(snap.sceneFrameBatch && snap.sceneFrameBatch.status !== 'running')
    }, 10_000)

    const finalBatch = orchestrator.getWorkspaceSnapshot(run.id, owner).sceneFrameBatch!
    // B03 concluiu normalmente na fila Veo MESMO com B02 ambíguo!
    expect(finalBatch.items['17']?.lastVideoError ?? null).toBeNull()
    expect(capturedVideos.map((v) => v.sceneId)).toEqual(['B03'])
    expect(finalBatch.items['17']?.videoStatus).toBe('completed')
    // B02 permaneceu protegido (fail-closed) sem duplicação!
    expect(finalBatch.items['3']?.videoStatus).toBe('paused_needs_intervention')
    expect(finalBatch.items['3']?.videoReconciliation?.state).toBe('indeterminate')
    expect(aiStudioRepository.getCostLedgerByRequestId('brollvid-b02-ambiguous')?.status).toBe('uncertain_needs_reconciliation')
  }, 15_000)

  it('NUNCA classifica rate_limited / credits_exhausted / generation_blocked com sufixo "exists in Flow" como timeout de 30 min', () => {
    const rateLimitedMsg =
      'Flow reported unusual activity or a rate limit. Wait a while and try again. The generation was submitted and credits were spent; it exists in Flow: https://flow.google.com/project/f098ab96-b555-4bcf-85c2-c853048b3863?hl=en'
    expect(isFlowTimeoutOrPostSubmitUncertainError('rate_limited', rateLimitedMsg)).toBe(false)
    expect(isFlowTimeoutOrPostSubmitUncertainError(null, rateLimitedMsg)).toBe(false)
    expect(
      isFlowTimeoutOrPostSubmitUncertainError(
        'credits_exhausted',
        'You have run out of credits. It exists in Flow: https://flow.google.com/project/f098ab96-b555-4bcf-85c2-c853048b3863?hl=en',
      ),
    ).toBe(false)
    expect(
      isFlowTimeoutOrPostSubmitUncertainError(
        'generation_blocked',
        'This violates our content policy. It exists in Flow: https://flow.google.com/project/f098ab96-b555-4bcf-85c2-c853048b3863?hl=en',
      ),
    ).toBe(false)
    // Timeout real de 30 min continua sendo reconhecido como incerto para reconciliação segura!
    expect(
      isFlowTimeoutOrPostSubmitUncertainError(
        'generation_timeout',
        'Flow did not finish the generation in 30 minutes. It exists in Flow: https://flow.google.com/project/f098ab96-b555-4bcf-85c2-c853048b3863?hl=en',
      ),
    ).toBe(true)
  })
})
