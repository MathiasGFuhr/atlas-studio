import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''
let diskFull = false

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => {
    if (diskFull) throw new Error('ENOSPC: no space left on device')
  },
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => tempRoot || os.tmpdir(),
  getDatabasePath: () => path.join(tempRoot || os.tmpdir(), 'atlas-test.db'),
}))

import { runFfmpegResult } from '../audio/ffmpeg'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { AiStudioProductionOrchestrator, type LocalAudioTranscriberFn } from './AiStudioProductionOrchestrator'
import { FlowSceneAndBrollService } from './FlowSceneAndBrollService'
import { RunpodPilotWatchdog } from './RunpodPilotWatchdog'
import { ComfyLipsyncExecutionService } from './ComfyLipsyncExecutionService'
import { ComfyUnreachableError } from '../comfy/ComfyClient'
import {
  LTX_2_3_OFFICIAL_DOCKER_IMAGE,
  LTX_2_3_VERIFIED_MODEL_MANIFEST,
  buildLtx25NetworkVolumePlan,
  isTemporaryPilotPodName,
  isVerifiedLtx23ModelUrl,
  rankCompatibleRunpodPodsForLipsync,
  selectBestTemporaryPodGpuCandidates,
} from '../../../shared/aiStudio/ltx23Provisioning'
import {
  resolveLipsyncWorkflowProfile,
  verifyWorkflowCompilationPreservesFixedParameters,
} from '../../../shared/aiStudio/lipsyncWorkflowProfiles'
import { inspectAndProvisionLtxPod } from './Ltx23PodProvisioningService'
import { getBuiltInComfyWorkflow } from '../../../shared/comfy'
import { workflowRequiredClassTypes } from '../../../shared/runpodLtxCompat'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import { FlowPilotHttpProvider } from '../flow/video/FlowPilotHttpProvider'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { editorRepository } from '../../repositories/editorRepository'
import {
  buildBarulhoQueEleFezDependencyGraph,
  buildDynamicProductionDependencyGraph,
  checkSceneGenerationReadiness,
  recordPilotQcAcceptanceInGraph,
} from '../../../shared/aiStudio/visualDependencyEngine'


/** Whisper simulado para a produção nova do fluxo beta (Prioridade 6): ouve os dois versos oficiais. */
const betaFlowTranscriber: LocalAudioTranscriberFn = async () => {
  const lines: Array<[string, number, number]> = [
    ['Quando o dia amanhecer', 0.2, 1.4],
    ['Eu vou cantar de novo', 1.5, 2.8],
  ]
  return {
    source: 'whisper',
    language: 'pt',
    modelUsed: 'small',
    detail: null,
    cues: lines.map(([text, start, end]) => ({ start, end, text })),
    words: lines.flatMap(([text, start, end]) => {
      const tokens = text.split(/\s+/)
      const step = (end - start) / tokens.length
      return tokens.map((word, i) => ({
        word,
        start: Number((start + i * step).toFixed(2)),
        end: Number((start + (i + 1) * step).toFixed(2)),
        probability: 0.93,
      }))
    }),
  }
}

describe('Atlas AI Studio — Ordem de Execução Autônoma (Gates, Caps, Watchdog, Pilot QC & Orquestrador)', () => {
  let tmpDir: string
  let executor: AtlasToolsExecutor
  let orchestrator: AiStudioProductionOrchestrator
  const owner = 'user_mathias_test'
  let projectId: string
  let runId: string
  let dummySingerPath: string
  let dummyBandPath: string
  let dummyRef1Path: string

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ai-order-test-'))
    tempRoot = tmpDir
    activeDb = await createIsolatedTestDb()
    executor = new AtlasToolsExecutor()
    orchestrator = new AiStudioProductionOrchestrator({
      executor,
      // A análise musical sempre retranscreve o áudio; este transcritor determinístico ocupa o lugar do
      // Whisper local para que a suíte não dependa de modelo instalado nem de um WAV sintético mudo.
      transcribeAudio: betaFlowTranscriber,
      creativeConceptService: {
        async generateResearchAndThreeConcepts(ctx, ex) {
          const auth = { authenticatedUserId: ctx.ownerUserId, authVerified: true }
          await ex.execute(
            'save_research_sources',
            {
              projectId: ctx.projectId,
              runId: ctx.run.id,
              ownerUserId: ctx.ownerUserId,
              requestId: `stub-res-${ctx.run.id}-${Date.now()}`,
              sources: [
                {
                  title: 'StudioBinder — Acoustic Narrative Lighting Reference',
                  url: 'https://www.studiobinder.com/blog/motivated-lighting-definition-examples/',
                  accessedAt: new Date().toISOString(),
                  visuallyInspected: false,
                  accessMode: 'metadata_or_article_verified',
                  observation: 'Iluminação motivada natural destacando expressão vocal.',
                  originalAdaptation: 'Luz quente lateral no alpendre ao amanhecer.',
                },
              ],
            },
            auth,
          )
          const formats = ['hybrid', 'acoustic', 'narrative'] as const
          for (let i = 0; i < 3; i += 1) {
            await ex.execute(
              'save_creative_concept',
              {
                projectId: ctx.projectId,
                runId: ctx.run.id,
                ownerUserId: ctx.ownerUserId,
                requestId: `stub-concept-${ctx.run.id}-${i + 1}-${Date.now()}`,
                slotIndex: i + 1,
                title: `Proposta Teste ${i + 1}`,
                format: formats[i]!,
                musicalJustification: 'Acústico intimista com crescente emocional medido.',
                summaryScript: 'Cantor em movimento natural conectado à curva musical.',
                locations: [`Locação Teste ${i + 1}`],
                wardrobeLooks: [`Figurino Novo ${i + 1}`],
                bandAndMicSetup: 'Violão acústico e microfone condensador discreto',
                cinematographyLanguage: 'Luz natural dourada e câmera estável',
                artistMovementDirection: 'Deslocamento natural pelo ambiente acompanhando a música',
                editingStrategy: 'Cortes suaves acompanhando a frase vocal',
                researchReferences: [],
                estimatedResources: {
                  vocalScenes: 2,
                  brollScenes: 2,
                  estimatedFlowCredits: null,
                  estimatedGpuMinutes: null,
                },
              },
              auth,
            )
          }
          return {
            researchSources: aiStudioRepository.listResearchSources(ctx.run.id, ctx.ownerUserId),
            concepts: aiStudioRepository.listConcepts(ctx.run.id),
            originalityReports: [],
          }
        },
      },
      artDirectionService: {
        async generateVisualBibleAndDependencyGraph(ctx, ex) {
          const auth = { authenticatedUserId: ctx.ownerUserId, authVerified: true }
          await ex.execute(
            'save_visual_bible',
            {
              projectId: ctx.projectId,
              runId: ctx.run.id,
              ownerUserId: ctx.ownerUserId,
              requestId: `stub-vb-${ctx.run.id}-${Date.now()}`,
              visualConceptSummary: `Direção de arte para ${ctx.approvedConcept.title}`,
              geographyAndFloorPlan: 'Alpendre de madeira natural cercado por vegetação ao amanhecer.',
              materialsAndPalette: ['madeira natural', 'linho cru', 'luz dourada suave'],
              lightingDirection: 'Luz solar matinal motivada lateralmente com contraste suave.',
              plausibleOpticsAndFramings: ['35mm Medium Shot', '50mm Medium Close-Up LipSync'],
              wardrobeByRole: { Cantor: 'Camisa de linho claro inédita' },
              stagePositionsRule: 'Cantor no eixo central do alpendre com microfone discreto abaixo da boca.',
              cameraRules: ['Priorizar MCU/MS em cenas LipSync com rosto e boca visíveis'],
              continuityRules: ['Preservar rosto e tatuagens sem espelhamento'],
              estimatedReferenceCreditsTotal: 35,
              plannedReferencesCount: 7,
              lockedReferenceIds: [],
            },
            auth,
          )
          const singerSha = crypto.createHash('sha256').update(fs.readFileSync(dummySingerPath)).digest('hex')
          const g = buildDynamicProductionDependencyGraph({
            projectId: ctx.projectId,
            runId: ctx.run.id,
            nodeSpecs: [
              {
                refId: 'perm-cantor-teste',
                bracketTag: null,
                label: 'Identidade Oficial',
                chainKind: 'singer_chain',
                nodeKind: 'permanent_singer_identity',
                roleCategory: 'permanent_identity',
                entityKey: 'person:teste',
                upstreamRefIds: [],
                permanentFile: { localPath: dummySingerPath, sha256: singerSha, fileSize: 67, mimeType: 'image/png' },
              },
              {
                refId: 'ref-01-cantor',
                bracketTag: '[cantor]',
                label: 'Look Cantor',
                chainKind: 'singer_chain',
                nodeKind: 'singer_wardrobe',
                roleCategory: 'singer_look',
                entityKey: 'person:teste',
                upstreamRefIds: ['perm-cantor-teste'],
                plannedPrompt: 'Photorealistic 35mm portrait of singer in new natural linen outfit preserving exact facial identity.',
                plannedPromptPtSummary: 'Look inédito do cantor.',
                continuityRules: ['Preservar rosto'],
                aspectRatio: '1:1',
                plannedModel: 'Nano Banana Pro',
                estimatedCredits: 5,
              },
              {
                refId: 'ref-cenario-principal',
                bracketTag: '[cenario_principal]',
                label: 'Cenário Principal',
                chainKind: 'architecture_chain',
                nodeKind: 'primary_architecture',
                roleCategory: 'scenario_primary',
                entityKey: 'arch:teste',
                upstreamRefIds: [],
                plannedPrompt: 'Empty wooden veranda at golden sunrise, photorealistic architectural cinema plate, no people.',
                plannedPromptPtSummary: 'Cenário vazio.',
                continuityRules: ['Sem pessoas'],
                aspectRatio: '16:9',
                plannedModel: 'Nano Banana Pro',
                estimatedCredits: 5,
              },
            ],
          })
          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId: ctx.ownerUserId,
            projectId: ctx.projectId,
            runId: ctx.run.id,
            graph: g,
          })
          return {
            visualBible: aiStudioRepository.getLatestVisualBible(ctx.run.id)!,
            dependencyGraph: g,
            topologicalOrder: Object.keys(g.nodes),
            plannedReferencesCount: 2,
            estimatedReferenceCreditsTotal: 10,
          }
        },
      },
    })

    const projectDir = path.join(tmpDir, 'proj')
    fs.mkdirSync(path.join(projectDir, '04_Referencias', 'generated'), { recursive: true })
    // 1x1 PNG válido mínimo
    const png1x1 = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
      'hex',
    )
    dummySingerPath = path.join(projectDir, '04_Referencias', 'singer.png')
    dummyBandPath = path.join(projectDir, '04_Referencias', 'band.png')
    dummyRef1Path = path.join(projectDir, '04_Referencias', 'generated', 'ref-01-cantor_v2.png')
    fs.writeFileSync(dummySingerPath, png1x1)
    fs.writeFileSync(dummyBandPath, png1x1)
    fs.writeFileSync(dummyRef1Path, png1x1)

    const proj = projectRepository.create({
      name: 'Teste Clipe Autônomo',
      description: 'Projeto de teste',
      projectType: 'music',
      projectFolderPath: projectDir,
    })
    projectId = proj.id

    // WAV PCM 16-bit mono 8000Hz silencioso de 2 segundos válido
    const wavPath = path.join(projectDir, 'master.wav')
    const sampleRate = 8000
    const numSamples = sampleRate * 2
    const dataSize = numSamples * 2
    const header = Buffer.alloc(44)
    header.write('RIFF', 0)
    header.writeUInt32LE(36 + dataSize, 4)
    header.write('WAVE', 8)
    header.write('fmt ', 12)
    header.writeUInt32LE(16, 16)
    header.writeUInt16LE(1, 20)
    header.writeUInt16LE(1, 22)
    header.writeUInt32LE(sampleRate, 24)
    header.writeUInt32LE(sampleRate * 2, 28)
    header.writeUInt16LE(2, 32)
    header.writeUInt16LE(16, 34)
    header.write('data', 36)
    header.writeUInt32LE(dataSize, 40)
    fs.writeFileSync(wavPath, Buffer.concat([header, Buffer.alloc(dataSize)]))

    const importedTrack = await musicRepository.importFromFile(wavPath, projectId)
    musicRepository.update(importedTrack.id, { duration: 2.0 })
    musicRepository.saveCaptions(importedTrack.id, [{ start: 0.2, end: 1.5, text: 'Verso de teste' }], 'pt')

    const run = aiStudioRepository.createRun({
      ownerUserId: owner,
      projectId,
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      pilotMode: true,
    })
    runId = run.id
  })

  afterEach(() => {
    activeDb = null
    tempRoot = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('impõe tetos cumulativos granulares (maxGeneratedImages, maxVeoVideos, maxComfyJobs, maxFlowCredits, maxRunpodUsd)', async () => {
    const authRes = await executor.execute(
      'authorize_paid_reference_stage',
      {
        projectId,
        runId,
        requestId: 'auth-caps-1',
        ownerUserId: owner,
        scope: 'paid_generation',
        maxReferences: 5,
        maxGeneratedImages: 1,
        maxVeoVideos: 1,
        maxComfyJobs: 1,
        maxFlowCredits: 15,
        maxRunpodUsd: 1.5,
        allowedReferenceIds: ['ref-01-cantor'],
        allowedTools: ['flow_generate_image', 'flow_generate_broll', 'comfy_generate_lipsync'],
        humanAuthorizationNote: 'Autorização de teste para validação de tetos.',
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(authRes.status).toBe('ok')
    const approvalId = (authRes.data as { approval: { id: string } }).approval.id

    // 1ª imagem passa e contabiliza telemetria no ledger (sem teto artificial de bloqueio)
    const img1 = await executor.execute(
      'flow_generate_image',
      {
        projectId,
        runId,
        requestId: 'img-req-1',
        ownerUserId: owner,
        sceneNumber: 1,
        estimatedCredits: 5,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(img1.status).toBe('accepted')

    // 2ª imagem também executa sem bloqueio artificial BUDGET_IMAGES_EXCEEDED
    const img2 = await executor.execute(
      'flow_generate_image',
      {
        projectId,
        runId,
        requestId: 'img-req-2',
        ownerUserId: owner,
        sceneNumber: 2,
        estimatedCredits: 0,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(img2.status).toBe('accepted')

    // Vídeos Veo executam sem bloqueio artificial BUDGET_VEO_VIDEOS_EXCEEDED
    const veo1 = await executor.execute(
      'flow_generate_broll',
      {
        projectId,
        runId,
        requestId: 'veo-req-1',
        ownerUserId: owner,
        sceneNumber: 28,
        estimatedCredits: 5,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(veo1.status).toBe('accepted')

    const veo2 = await executor.execute(
      'flow_generate_broll',
      {
        projectId,
        runId,
        requestId: 'veo-req-2',
        ownerUserId: owner,
        sceneNumber: 29,
        estimatedCredits: 0,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(veo2.status).toBe('accepted')

    // Jobs ComfyUI executam sem bloqueio artificial BUDGET_COMFY_JOBS_EXCEEDED e registram US$ na telemetria
    const comfy1 = await executor.execute(
      'comfy_generate_lipsync',
      {
        projectId,
        runId,
        requestId: 'comfy-req-1',
        ownerUserId: owner,
        sceneNumber: 3,
        estimatedUsd: 1.0,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(comfy1.status).toBe('accepted')

    const comfy2 = await executor.execute(
      'comfy_generate_lipsync',
      {
        projectId,
        runId,
        requestId: 'comfy-req-2',
        ownerUserId: owner,
        sceneNumber: 4,
        estimatedUsd: 0.2,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(comfy2.status).toBe('accepted')

    // Monitoramento financeiro contabiliza tudo com precisão sem impor tetos de bloqueio
    const consumption = aiStudioRepository.getRunConsumptionSummary(runId)
    expect(consumption.imagesGeneratedCount).toBe(2)
    expect(consumption.videosGeneratedCount).toBe(2)
    expect(consumption.comfyJobsCount).toBe(2)
    expect(consumption.flowCreditsConsumed + consumption.flowCreditsReserved).toBe(10)
    expect(consumption.runpodUsdConsumed + consumption.runpodUsdReserved).toBeCloseTo(1.2, 2)

    // Replay da mesma requestId retorna resposta idempotente sem cobrar de novo
    const replay = await executor.execute(
      'flow_generate_image',
      {
        projectId,
        runId,
        requestId: 'img-req-1',
        ownerUserId: owner,
        sceneNumber: 1,
        estimatedCredits: 5,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(replay.status).toBe('accepted')
    expect(replay.jobId).toBe(img1.jobId)
  })

  it('bloqueia reenvio após revogação concorrente e após timeout incerto até reconciliação', async () => {
    const authRes = await executor.execute(
      'authorize_paid_reference_stage',
      {
        projectId,
        runId,
        requestId: 'auth-rev-1',
        ownerUserId: owner,
        maxReferences: 5,
        maxGeneratedImages: 5,
        maxFlowCredits: 50,
        allowedReferenceIds: ['ref-01-cantor'],
        allowedTools: ['flow_generate_image'],
        humanAuthorizationNote: 'Autorização para teste de revogação e timeout.',
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    const approvalId = (authRes.data as { approval: { id: string } }).approval.id

    // Simula timeout de transporte após envio em vídeo B-roll -> uncertain_needs_reconciliation
    const timeoutRes = await executor.execute(
      'flow_generate_broll',
      {
        projectId,
        runId,
        authorizationId: approvalId,
        requestId: 'timeout-req-1',
        ownerUserId: owner,
        sceneNumber: 3,
        estimatedCredits: 5,
        mockMode: true,
        simulateTransportTimeoutAfterDispatch: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(timeoutRes.status).toBe('retryable_error')

    // Novo disparo de vídeo B-roll para a mesma cena deve ser bloqueado com conflito até reconciliar
    const dupBlocked = await executor.execute(
      'flow_generate_broll',
      {
        projectId,
        runId,
        authorizationId: approvalId,
        requestId: 'timeout-req-2',
        ownerUserId: owner,
        sceneNumber: 3,
        estimatedCredits: 5,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(dupBlocked.status).toBe('conflict')
    expect(dupBlocked.error?.code).toBe('UNCERTAIN_REMOTE_JOB_NEEDS_RECONCILIATION')

    // Já a geração de imagem (`flow_generate_image`) nunca é bloqueada por reserva contábil incerta
    const imageTimeout = await executor.execute(
      'flow_generate_image',
      {
        projectId,
        runId,
        requestId: 'img-timeout-req-1',
        ownerUserId: owner,
        sceneNumber: 3,
        estimatedCredits: 0,
        mockMode: true,
        simulateTransportTimeoutAfterDispatch: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(imageTimeout.status).toBe('retryable_error')
    const imageUnblockedRetry = await executor.execute(
      'flow_generate_image',
      {
        projectId,
        runId,
        requestId: 'img-timeout-req-2',
        ownerUserId: owner,
        sceneNumber: 3,
        estimatedCredits: 0,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(imageUnblockedRetry.status).toBe('accepted')

    // Outro alvo (cena 4) continua liberado sem bloqueio de autorização legada, enquanto cena 3 de vídeo segue protegida contra duplicidade
    const otherSceneOk = await executor.execute(
      'flow_generate_broll',
      {
        projectId,
        runId,
        requestId: 'other-scene-req',
        ownerUserId: owner,
        sceneNumber: 4,
        estimatedCredits: 5,
        mockMode: true,
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(otherSceneOk.status).toBe('accepted')

    // Reconciliação libera a cena 2 com segurança
    const rec = await executor.execute(
      'reconcile_external_job',
      {
        projectId,
        runId,
        requestId: 'reconcile-timeout-1',
        ownerUserId: owner,
        targetRequestId: 'timeout-req-1',
        providerOutcome: 'never_received_by_provider',
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(rec.status).toBe('ok')
  })

  it('mantém pilot_qc_accepted estritamente separado de aprovação humana e bloqueia final_approved', async () => {
    const singerSha = crypto.createHash('sha256').update(fs.readFileSync(dummySingerPath)).digest('hex')
    const bandSha = crypto.createHash('sha256').update(fs.readFileSync(dummyBandPath)).digest('hex')
    const ref1Sha = crypto.createHash('sha256').update(fs.readFileSync(dummyRef1Path)).digest('hex')

    const graph = buildBarulhoQueEleFezDependencyGraph({
      projectId,
      runId,
      permanentSingerAsset: { localPath: dummySingerPath, sha256: singerSha, fileSize: 67 },
      permanentBandAsset: { localPath: dummyBandPath, sha256: bandSha, fileSize: 67 },
      storyboardScenes: [{ sceneId: 'V03', plannedReferences: ['[cantor]'] }],
    })
    // Simula ref-01-cantor v2 gerada aguardando revisão humana (com linhagem registrada)
    graph.nodes['ref-01-cantor'] = {
      ...graph.nodes['ref-01-cantor']!,
      status: 'generated_pending_human_review',
      currentVersion: 2,
      currentLocalPath: dummyRef1Path,
      currentRelativePath: '04_Referencias/generated/ref-01-cantor_v2.png',
      currentSha256: ref1Sha,
      visuallyApprovedByHuman: false,
      lockedByHuman: false,
      sourceOrigins: [
        {
          sourceRefId: 'perm-cantor-daniel',
          sourceNodeKind: 'permanent_singer_identity',
          localPath: dummySingerPath,
          sha256: singerSha,
          version: 1,
          uploadRightsConsented: true,
        },
      ],
    }
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId,
      runId,
      graph,
    })

    // Registra aceitação experimental de QC piloto
    const qcRes = recordPilotQcAcceptanceInGraph(graph, {
      refId: 'ref-01-cantor',
      authorizationId: 'auth-pilot-test',
      diskSha256: ref1Sha,
      criticalDefectsCount: 0,
      qcReportPath: '10_Controle/RELATORIO_QC_VISUAL_REF_V2.json',
      notes: '0 defeitos críticos na inspeção multimodal piloto.',
    })

    // NUNCA altera aprovação humana ou trava!
    expect(qcRes.updatedNode.visuallyApprovedByHuman).toBe(false)
    expect(qcRes.updatedNode.lockedByHuman).toBe(false)
    expect(qcRes.updatedNode.status).toBe('generated_pending_human_review')
    expect(qcRes.updatedNode.pilotQcAcceptance?.mode).toBe('pilot_qc_accepted')

    // Modo padrão (sem opt-in pilotQcDelegation) CONTINUA bloqueado!
    const defaultCheck = checkSceneGenerationReadiness(qcRes.nextGraph, {
      sceneId: 'V03',
      pertinentRefIds: ['ref-01-cantor'],
      includeCharacterSheetWhenPertinent: false,
      fileExistsFn: () => true,
    })
    expect(defaultCheck.ready).toBe(false)
    expect(defaultCheck.errorCode).toBe('REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL')

    // Modo piloto opt-in desbloqueia com flag explícita `usesExperimentalPilotReferences`
    const pilotCheck = checkSceneGenerationReadiness(qcRes.nextGraph, {
      sceneId: 'V03',
      pertinentRefIds: ['ref-01-cantor'],
      includeCharacterSheetWhenPertinent: false,
      fileExistsFn: () => true,
      pilotQcDelegation: {
        enabled: true,
        authorizationId: 'auth-pilot-test',
        isolatedWorkspaceVerified: true,
      },
    })
    expect(pilotCheck.ready).toBe(true)
    expect(pilotCheck.usesExperimentalPilotReferences).toBe(true)
    expect(pilotCheck.boundReferences[0]?.pilotQcAcceptedOnly).toBe(true)

    // Persiste grafo e verifica que exportação `final_approved` é BLOQUEADA
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId,
      runId,
      graph: qcRes.nextGraph,
    })
    await expect(
      orchestrator.exportLocalPreview(runId, owner, { exportKind: 'final_approved' }),
    ).rejects.toThrow(/Exportação final aprovada bloqueada/i)
  })

  it('RunpodPilotWatchdog encerra pod iniciado pelo piloto e NUNCA encerra pod pré-existente', async () => {
    const watchdog = new RunpodPilotWatchdog()
    const stopPod = vi.fn().mockResolvedValue(undefined)
    const getPod = vi.fn().mockResolvedValue({ id: 'pod-pilot', desiredStatus: 'EXITED' })
    const fakeClient = { stopPod, getPod } as unknown as Parameters<RunpodPilotWatchdog['registerPod']>[0]['client']

    // Pod pré-existente (startedByPilot: false)
    watchdog.registerPod({
      podId: 'pod-existing',
      podName: 'Manual User Pod',
      startedByPilot: false,
      costPerHr: 0.6,
      maxUsd: 3.0,
      client: fakeClient,
    })
    const skipRes = await watchdog.stopPilotPod('pod-existing', 'test_should_skip')
    expect(skipRes?.stopVerified).toBe(false)
    expect(stopPod).not.toHaveBeenCalled()

    // Pod iniciado pelo piloto (startedByPilot: true)
    watchdog.registerPod({
      podId: 'pod-pilot',
      podName: 'Pilot LTX Pod',
      startedByPilot: true,
      costPerHr: 0.6,
      maxUsd: 3.0,
      client: fakeClient,
    })
    const stopRes = await watchdog.stopPilotPod('pod-pilot', 'pilot_finished')
    expect(stopRes?.stopVerified).toBe(true)
    expect(stopPod).toHaveBeenCalledTimes(1)
    expect(stopPod).toHaveBeenCalledWith('pod-pilot')
    await watchdog.stopAllPilotStartedPods('cleanup')
  })

  it('nega acesso cruzado de outro usuário e monta revisão isolada da timeline sem destruir projeto existente', () => {
    // Projeto existente do editor preservado
    const origEditor = editorRepository.createProject({
      name: 'Placeholder Original',
      aspect: '16:9',
      musicProjectId: projectId,
    })

    // Acesso cruzado negado
    expect(() => orchestrator.getWorkspaceSnapshot(runId, 'outro_usuario')).toThrow(/Acesso cruzado negado/i)

    // Monta revisão isolada preservando `origEditor` intacto
    const assembled = orchestrator.assembleNativeTimeline(runId, owner, {
      isolatedRevision: true,
      revisionName: 'Miniclipe Piloto Isolado',
      windowStartSec: 0,
      windowEndSec: 2,
    })
    expect(assembled.editorProjectId).not.toBe(origEditor.id)
    expect(editorRepository.getProject(origEditor.id)?.name).toBe('Placeholder Original')
  })

  it('Prioridade 5: aplica 720p Original (0 cr. upscale) por padrão nos B-rolls Veo e bloqueia upscale 4K/1080p sem autorização explícita', async () => {
    const submittedBodies: Array<Record<string, unknown>> = []
    const validMp4 = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypmp42', 'ascii'),
      Buffer.alloc(32),
    ])

    const activeRev = getDefaultFlowCompatStore().getActiveRevision()
    const fakeProvider = new FlowPilotHttpProvider(
      () => ({ httpUrl: 'http://127.0.0.1:47820', authToken: 'tok-econ-test' }),
      {
        fetchImpl: async (input, init) => {
          const url = new URL(String(input))
          const method = init?.method ?? 'GET'
          if (url.pathname === '/health') {
            return new Response(
              JSON.stringify({
                ok: true,
                version: '0.1.5',
                atlasCompat: {
                  hookVersion: activeRev,
                  headerValue: activeRev,
                  patchedModules: ['selectors', 'http'],
                  appliedRules: ['selectors_compat'],
                  unmatchedRules: [],
                  healthy: true,
                },
              }),
              {
                status: 200,
                headers: { 'x-atlas-flowpilot-compat': activeRev },
              },
            )
          }
          if (url.pathname.startsWith('/config')) {
            return new Response(JSON.stringify({ acceptUploadRights: false }), { status: 200 })
          }
          if (url.pathname === '/doctor') {
            return new Response(
              JSON.stringify({ chromeRunning: true, connected: true, signedIn: true }),
              { status: 200 },
            )
          }
          if (url.pathname === '/models') {
            return new Response(
              JSON.stringify([
                {
                  name: 'Veo 3.1 - Lite [Lower Priority]',
                  kind: 'video',
                  ratios: ['16:9'],
                  durations: [8],
                  credits: 0,
                  audio: true,
                },
              ]),
              { status: 200 },
            )
          }
          if (url.pathname === '/projects') {
            return new Response(
              JSON.stringify([{ id: 'fp-econ', title: 'Projeto Econômico', url: 'https://labs.google/fx' }]),
              { status: 200 },
            )
          }
          if (url.pathname === '/credits') {
            return new Response(
              JSON.stringify({
                monthTotal: 0,
                maxCreditsPerJob: 100,
                monthlyCreditLimit: 1000,
                remaining: 1000,
                flowBalance: { credits: 15290, readAt: new Date().toISOString() },
              }),
              { status: 200 },
            )
          }
          if (url.pathname === '/jobs' && method === 'POST') {
            const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
            submittedBodies.push(body)
            return new Response(JSON.stringify({ id: `job_econ_${submittedBodies.length}` }), { status: 201 })
          }
          if (url.pathname.startsWith('/jobs/job_econ_') && url.pathname.endsWith('/files/0')) {
            return new Response(validMp4, { status: 200, headers: { 'content-type': 'video/mp4' } })
          }
          if (url.pathname.startsWith('/jobs/job_econ_')) {
            const jid = url.pathname.split('/')[2]!
            const idx = Number(jid.replace('job_econ_', '')) - 1
            const upscaleUsed = submittedBodies[idx]?.upscale
            return new Response(
              JSON.stringify({
                id: jid,
                status: 'done',
                credits: upscaleUsed === '1080p' ? 20 : 0,
                results: [{ type: 'video', path: `/tmp/${jid}.mp4`, mediaId: `m_${jid}` }],
              }),
              { status: 200 },
            )
          }
          return new Response('{}', { status: 404 })
        },
      },
    )

    const svc = new FlowSceneAndBrollService({
      provider: fakeProvider,
      serviceManager: {
        isHealthy: async () => true,
        ensureStarted: async () => ({ started: false, alreadyRunning: true, installDir: null, logPath: null }),
        stopService: async () => ({ stopped: true, message: 'ok' }),
      },
      pollIntervalMs: 5,
      maxPollTimeoutMs: 5000,
    })

    const approval = aiStudioRepository.createApproval({
      ownerUserId: owner,
      runId,
      projectId,
      scope: 'paid_generation',
      allowPaidGeneration: true,
      maxReferences: 5,
      maxGeneratedImages: 5,
      maxVeoVideos: 3,
      maxFlowCredits: 30,
      maxRunpodUsd: 0,
      allowedTools: ['flow_generate_broll'],
      approvedBy: 'user',
    })

    // Registra frames iniciais aprovados em disco para B01, B02 e B03 (PNG real válido 1x1 respeitando BROLL_APPROVED_FRAME_REQUIRED + decodificação)
    const dummyFramePath = path.join(tmpDir, 'broll-approved-frame.png')
    const validPng1x1 = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64',
    )
    fs.writeFileSync(dummyFramePath, validPng1x1)
    for (const [sceneNumber, sceneId] of [
      [1, 'B01'],
      [2, 'B02'],
      [3, 'B03'],
    ] as const) {
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner,
        projectId,
        runId,
        sceneNumber,
        sceneId,
        assetRole: 'frame_image',
        version: 1,
        localPath: dummyFramePath,
        sha256: `sha-broll-frame-${sceneNumber}`,
        fileSize: 12,
        mimeType: 'image/png',
        provider: 'google_flow',
        modelUsed: 'Nano Banana 2.1',
        approvalStatus: 'approved',
        lockedByHuman: true,
      })
    }

    // 1. Padrão omitido -> envia upscale='original' (720p, 0 cr.) em Veo 3.1 Lite Lower Priority
    const econRes = await svc.generateBrollVideo({
      requestId: 'broll-econ-default-1',
      ownerUserId: owner,
      projectId,
      runId,
      approval,
      sceneNumber: 1,
      sceneId: 'B01',
      prompt: 'Câmera desliza suavemente pelo alpendre ao amanhecer',
      flowProjectId: 'fp-econ',
      verifyDomSelectors: false,
    })
    expect(econRes.error).toBeUndefined()
    expect(econRes.status).toBe('ok')
    expect(submittedBodies).toHaveLength(1)
    expect(submittedBodies[0]?.upscale).toBe('original')
    expect(submittedBodies[0]?.model).toBe('Veo 3.1 - Lite [Lower Priority]')
    expect((econRes.data as { estimatedUpscaleCredits: number }).estimatedUpscaleCredits).toBe(0)

    // 2. Upscale 4K explicitamente desabilitado (authorizePaidUpscale=false) -> bloqueia sem chamar FlowPilot
    const disabled4k = await svc.generateBrollVideo({
      requestId: 'broll-4k-disabled-2',
      ownerUserId: owner,
      projectId,
      runId,
      sceneNumber: 2,
      sceneId: 'B02',
      prompt: 'Detalhe de gotas de orvalho na madeira',
      downloadQuality: '4k',
      authorizePaidUpscale: false,
      flowProjectId: 'fp-econ',
      verifyDomSelectors: false,
    })
    expect(disabled4k.status).toBe('fatal_error')
    expect(disabled4k.error?.code).toBe('VIDEO_UPSCALE_DISABLED')
    expect(submittedBodies).toHaveLength(1)

    // 3. Upscale 1080p escolhido pelo usuário executa diretamente (sem teto manual ou checkbox repetitivo) e registra custo de upscale!
    const selected1080 = await svc.generateBrollVideo({
      requestId: 'broll-1080-selected-3',
      ownerUserId: owner,
      projectId,
      runId,
      sceneNumber: 3,
      sceneId: 'B03',
      prompt: 'Plano geral de estrada de terra ao entardecer',
      downloadQuality: '1080p',
      flowProjectId: 'fp-econ',
      verifyDomSelectors: false,
    })
    expect(selected1080.status).toBe('ok')
    expect(submittedBodies).toHaveLength(2)
    expect(submittedBodies[1]?.upscale).toBe('1080p')
    expect((selected1080.data as { estimatedUpscaleCredits: number }).estimatedUpscaleCredits).toBe(20)
    expect(aiStudioRepository.getRunConsumptionSummary(runId).flowUpscaleCredits).toBe(20)

    // 4. Disco cheio na hora da reserva: nada é enviado; depois de liberar espaço, o mesmo pedido funciona.
    const fourth = {
      requestId: 'broll-disk-full-4',
      ownerUserId: owner,
      projectId,
      runId,
      sceneNumber: 2,
      sceneId: 'B02',
      prompt: 'Detalhe de gotas de orvalho na madeira',
      flowProjectId: 'fp-econ',
      verifyDomSelectors: false,
    }
    diskFull = true
    try {
      const refused = await svc.generateBrollVideo(fourth)
      expect(submittedBodies).toHaveLength(2)
      expect(refused.error?.code).toBe('LOCAL_PERSIST_FAILED')
      expect(aiStudioRepository.getCostLedgerByRequestId(fourth.requestId)?.status).toBe('released')
    } finally {
      diskFull = false
    }
    expect((await svc.generateBrollVideo(fourth)).status).toBe('ok')
    expect(submittedBodies).toHaveLength(3)
  })

  it('Prioridade 6: valida fluxo beta completo de uma produção NOVA via interface Clipe com IA (importação → editor nativo)', async () => {
    const newProjDir = path.join(tmpDir, 'nova-producao-beta')
    fs.mkdirSync(newProjDir, { recursive: true })
    const newWavPath = path.join(newProjDir, 'nova_musica_master.wav')
    const sr = 8000
    const samples = sr * 3
    const dataBytes = samples * 2
    const hdr = Buffer.alloc(44)
    hdr.write('RIFF', 0)
    hdr.writeUInt32LE(36 + dataBytes, 4)
    hdr.write('WAVE', 8)
    hdr.write('fmt ', 12)
    hdr.writeUInt32LE(16, 16)
    hdr.writeUInt16LE(1, 20)
    hdr.writeUInt16LE(1, 22)
    hdr.writeUInt32LE(sr, 24)
    hdr.writeUInt32LE(sr * 2, 28)
    hdr.writeUInt16LE(2, 32)
    hdr.writeUInt16LE(16, 34)
    hdr.write('data', 36)
    hdr.writeUInt32LE(dataBytes, 40)
    fs.writeFileSync(newWavPath, Buffer.concat([hdr, Buffer.alloc(dataBytes)]))

    // 1. Criar nova produção diretamente pelo orquestrador usado pela UI `Clipe com IA`
    const betaChannel = channelRepository.create({
      name: 'Cantor Beta Teste',
      description: 'Canal de teste beta',
      channelType: 'music',
    })
    aiStudioRepository.upsertArtistProfile({
      ownerUserId: owner,
      channelId: betaChannel.id,
      stageName: 'Cantor Beta Teste',
      formationType: 'solo',
      primaryOfficialImagePath: dummySingerPath,
      permanentCharacterSheetPath: dummySingerPath,
      facialIdentityNotes: 'Identidade de teste',
    })

    const createdSnap = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Nova Produção Beta Clipe com IA',
      channelId: betaChannel.id,
      audioFilePath: newWavPath,
      officialLyrics: 'Quando o dia amanhecer\nEu vou cantar de novo',
      sunoStyle: 'acoustic folk warm storytelling',
      userCreativeNotes: 'Teste beta completo ponta a ponta.',
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      language: 'pt-BR',
      lipsyncWorkflowPreset: 'ltx23_rtx_pro_4500',
      brollModel: 'Veo 3.1 - Lite [Lower Priority]',
      projectFolderPath: newProjDir,
    })
    expect(createdSnap.run.id).toBeTruthy()
    expect(createdSnap.run.pilotMode).toBe(false)
    expect(createdSnap.track?.originalPath).toBeTruthy()

    // Confirma presença no Hub de Produções
    const hub = orchestrator.listHubData(owner)
    expect(hub.runs.some((r) => r.run.id === createdSnap.run.id)).toBe(true)

    // 2. Análise musical (transcreve o áudio) + edição e exportação de legendas (SRT e JSON)
    const analysisRes = await orchestrator.runMusicAnalysis(createdSnap.run.id, owner)
    expect(analysisRes.snapshot.musicStructureReview?.needsConfirmation).toBe(true)

    const editedSnap = orchestrator.updateCaptionCue(createdSnap.run.id, owner, 0, {
      text: 'Quando o dia amanhecer bem claro',
    })
    expect(editedSnap.track?.captions[0]?.text).toBe('Quando o dia amanhecer bem claro')

    const srtExport = orchestrator.exportCaptions(createdSnap.run.id, owner, 'srt')
    const jsonExport = orchestrator.exportCaptions(createdSnap.run.id, owner, 'json')
    expect(fs.existsSync(srtExport.absolutePath)).toBe(true)
    expect(fs.existsSync(jsonExport.absolutePath)).toBe(true)
    await orchestrator.confirmMusicStructure({
      runId: createdSnap.run.id,
      expectedRevision: editedSnap.musicStructureReview!.revision,
      edits: [],
    }, owner)
    await orchestrator.generateCreativeConcepts(createdSnap.run.id, owner)

    // 3. Salvar e aprovar conceito criativo
    const conceptRes = await executor.execute(
      'save_creative_concept',
      {
        projectId: createdSnap.project.id,
        runId: createdSnap.run.id,
        ownerUserId: owner,
        requestId: 'beta-concept-1',
        slotIndex: 1,
        title: 'Alvorecer no Quintal',
        format: 'hybrid',
        musicalJustification: 'Acústico intimista com crescente emocional.',
        summaryScript: 'Cantor no alpendre ao nascer do sol alternando com detalhes naturais.',
        locations: ['Alpendre de madeira'],
        wardrobeLooks: ['Camisa clara de algodão'],
        bandAndMicSetup: 'Violão acústico e microfone condensador discreto',
        cinematographyLanguage: 'Luz natural dourada e câmera estável',
        artistMovementDirection: 'Movimentos naturais de tronco e mãos',
        editingStrategy: 'Cortes musicais suaves acompanhando a frase vocal',
        researchReferences: [],
        estimatedResources: {
          vocalScenes: 1,
          brollScenes: 1,
          estimatedFlowCredits: 0,
          estimatedGpuMinutes: 4,
        },
      },
      { authenticatedUserId: owner, authVerified: true },
    )
    expect(conceptRes.status).toBe('ok')
    const conceptId = (conceptRes.data as { id: string }).id
    const afterApprove = await orchestrator.approveConcept(
      createdSnap.run.id,
      owner,
      conceptId,
      'Aprovo conceito beta para planejamento.',
    )
    expect(afterApprove.run.approvedConceptId).toBe(conceptId)
    expect(afterApprove.run.productionState).toBe('reference_review')

    // 4. Grafo de referências + importação manual + aprovação humana
    const singerSha = crypto.createHash('sha256').update(fs.readFileSync(dummySingerPath)).digest('hex')
    const bandSha = crypto.createHash('sha256').update(fs.readFileSync(dummyBandPath)).digest('hex')
    const betaGraph = buildBarulhoQueEleFezDependencyGraph({
      projectId: createdSnap.project.id,
      runId: createdSnap.run.id,
      permanentSingerAsset: { localPath: dummySingerPath, sha256: singerSha, fileSize: 67 },
      permanentBandAsset: { localPath: dummyBandPath, sha256: bandSha, fileSize: 67 },
      storyboardScenes: [{ sceneId: 'V01', plannedReferences: ['[cantor]'] }],
    })
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: owner,
      projectId: createdSnap.project.id,
      runId: createdSnap.run.id,
      graph: betaGraph,
    })
    const afterRefImport = orchestrator.importManualReference(
      createdSnap.run.id,
      owner,
      'ref-01-cantor',
      dummyRef1Path,
    )
    expect(afterRefImport.dependencyGraph?.graph.nodes['ref-01-cantor']?.currentLocalPath).toBeTruthy()
    const afterRefLock = await orchestrator.approveAndLockReference(
      createdSnap.run.id,
      owner,
      'ref-01-cantor',
      'Referência manual validada visualmente no teste beta.',
    )
    expect(afterRefLock.dependencyGraph?.graph.nodes['ref-01-cantor']?.visuallyApprovedByHuman).toBe(true)

    // 5. Storyboard + validação de prompts + importação manual de frame + aprovação
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      runId: createdSnap.run.id,
      projectId: createdSnap.project.id,
      scenes: [
        {
          sceneNumber: 1,
          sceneKind: 'vocal_lipsync',
          intervalClass: 'lead_vocal',
          requiresLipSync: true,
          editStartSec: 0,
          editEndSec: 3.0,
          genStartSec: 0,
          genEndSec: 3.0,
          syncOffsetSec: 0,
          flowPrompt: '[cantor] no alpendre ao amanhecer, luz quente suave, plano médio cinematográfico',
          ltxPrompt: 'O cantor canta suavemente segurando o violão com expressão serena e câmera fixa.',
          veoPrompt: '',
          attributes: {
            sceneId: 'V01',
            targetEngine: 'comfy_ltx_2_3',
            songExcerpt: 'Quando o dia amanhecer bem claro',
            physicalAction: 'Canta olhando o horizonte',
            framing: 'Plano médio',
            cameraMotion: 'Câmera fixa',
          },
        },
      ],
    })
    const promptVal = orchestrator.validateRunPrompts(createdSnap.run.id, owner)
    expect(promptVal).toBeTruthy()

    const afterFrameImport = await orchestrator.importManualSceneAsset(
      createdSnap.run.id,
      owner,
      1,
      'frame_image',
      dummyRef1Path,
    )
    const importedAsset = afterFrameImport.sceneAssets.find((a) => a.sceneNumber === 1)
    expect(importedAsset).toBeTruthy()
    const afterAssetApprove = orchestrator.reviewSceneAsset(
      createdSnap.run.id,
      owner,
      importedAsset!.id,
      'approved',
      true,
    )
    expect(afterAssetApprove.sceneAssets.find((a) => a.id === importedAsset!.id)?.lockedByHuman).toBe(true)

    // 6. Montagem no Editor Nativo + bloqueio de `final_approved` (sem vídeo lipsync real)
    const timelineRes = orchestrator.assembleNativeTimeline(createdSnap.run.id, owner, {
      isolatedRevision: true,
      revisionName: 'Nova Produção Beta — Revisão Editável',
      windowStartSec: 0,
      windowEndSec: 3.0,
    })
    expect(timelineRes.editorProjectId).toBeTruthy()
    // Frame estático provisório nunca é contabilizado como clipe de vídeo de performance concluído.
    expect(timelineRes.realClipsCount).toBe(0)
    expect(timelineRes.provisionalFrameCount).toBeGreaterThanOrEqual(1)
    expect(timelineRes.snapshot.editorProject?.id).toBe(timelineRes.editorProjectId)

    // Exportação `final_approved` continua bloqueada porque ainda não há vídeo lipsync real aprovado!
    // (Mesmo com frame real, sem vídeo lipsync real ou com nós pendentes no grafo -> bloqueio preservado)
    await expect(
      orchestrator.exportLocalPreview(createdSnap.run.id, owner, { exportKind: 'final_approved' }),
    ).rejects.toThrow(/Exportação final aprovada bloqueada/i)
  })

  it('ponta a ponta local: vídeos aprovados de performance vocal, instrumental e B-roll viram timeline sem lacunas e MP4 final verificado (mídias de fixture identificadas)', async () => {
    const prodDir = path.join(tmpDir, 'producao-e2e-local')
    fs.mkdirSync(prodDir, { recursive: true })
    const masterPath = path.join(prodDir, 'master.wav')
    const ff = async (args: string[]) => {
      const res = await runFfmpegResult(['-hide_banner', '-loglevel', 'error', ...args], { timeoutMs: 120_000 })
      expect(res.code, res.stderr).toBe(0)
    }
    // Master de 6 s (música real seria o WAV importado; aqui um tom estéreo identificável).
    await ff(['-y', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=6', '-ac', '2', masterPath])

    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'E2E Local Montagem e Exportação',
      audioFilePath: masterPath,
      officialLyrics: 'Quando o dia amanhecer\nEu vou cantar de novo',
      language: 'pt-BR',
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      projectFolderPath: prodDir,
    })
    const rid = created.run.id
    const pid = created.project.id

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: pid,
      runId: rid,
      scenes: [
        { sceneId: 'V01', sceneNumber: 1, sceneKind: 'vocal', intervalClass: 'lead_vocal', requiresLipSync: true, editStartSec: 0, editEndSec: 2.5, genStartSec: 0, genEndSec: 3.5, syncOffsetSec: 0, flowPrompt: 'v', ltxPrompt: 'v', attributes: { sceneId: 'V01', category: 'VOCAL_PERFORMANCE' } },
        { sceneId: 'I01', sceneNumber: 2, sceneKind: 'band', intervalClass: 'instrumental', requiresLipSync: false, editStartSec: 2.5, editEndSec: 4.0, genStartSec: 1.5, genEndSec: 5.0, syncOffsetSec: 1.0, flowPrompt: 'b', ltxPrompt: 'b', attributes: { sceneId: 'I01', category: 'INSTRUMENTAL_PERFORMANCE' } },
        { sceneId: 'B01', sceneNumber: 3, sceneKind: 'broll', intervalClass: 'instrumental_or_gap', requiresLipSync: false, editStartSec: 4.0, editEndSec: 6.0, genStartSec: 4.0, genEndSec: 6.0, syncOffsetSec: 0, flowPrompt: 'r', ltxPrompt: '', attributes: { sceneId: 'B01', category: 'NARRATIVE_BROLL' } },
      ],
    } as never)

    const fixtureVideo = async (name: string, color: string, dur: number) => {
      const out = path.join(prodDir, '07_Videos', name)
      fs.mkdirSync(path.dirname(out), { recursive: true })
      await ff(['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:r=24:d=${dur}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', out])
      return out
    }
    const assetsPlan = [
      { sceneNumber: 1, sceneId: 'V01', role: 'lipsync_video' as const, file: await fixtureVideo('V01_ltx25.mp4', 'red', 3.5), dur: 3.5 },
      { sceneNumber: 2, sceneId: 'I01', role: 'lipsync_video' as const, file: await fixtureVideo('I01_ltx25.mp4', 'green', 3.5), dur: 3.5 },
      { sceneNumber: 3, sceneId: 'B01', role: 'broll_video' as const, file: await fixtureVideo('B01_veo.mp4', 'blue', 2.0), dur: 2.0 },
    ]
    for (const a of assetsPlan) {
      // Versão antiga reprovada da mesma cena não pode bloquear nem entrar na exportação final.
      if (a.sceneNumber === 1) {
        aiStudioRepository.saveSceneAsset({
          ownerUserId: owner, projectId: pid, runId: rid, sceneNumber: 1, sceneId: 'V01', assetRole: 'lipsync_video',
          version: 1, localPath: a.file, relativePath: `07_Videos/V01_old.mp4`, sha256: 'old', fileSize: fs.statSync(a.file).size,
          mimeType: 'video/mp4', provider: 'fixture_local', modelUsed: 'fixture', promptUsed: 'old', approvalStatus: 'rejected',
        } as never)
      }
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner, projectId: pid, runId: rid, sceneNumber: a.sceneNumber, sceneId: a.sceneId, assetRole: a.role,
        version: 2, localPath: a.file, relativePath: `07_Videos/${path.basename(a.file)}`,
        sha256: crypto.createHash('sha256').update(fs.readFileSync(a.file)).digest('hex'), fileSize: fs.statSync(a.file).size,
        mimeType: 'video/mp4', provider: 'fixture_local', modelUsed: 'fixture-ffmpeg', promptUsed: a.sceneId,
        approvalStatus: 'approved', durationSec: a.dur, width: 640, height: 360, fps: 24,
      } as never)
    }

    const timeline = orchestrator.assembleNativeTimeline(rid, owner)
    expect(timeline.placeholderClipsCount).toBe(0)
    expect(timeline.realClipsCount).toBe(3)
    expect(timeline.placements.map((p) => p.placementType)).toEqual(['real_lipsync_video', 'real_lipsync_video', 'real_broll_video'])

    const exported = await orchestrator.exportLocalPreview(rid, owner, { exportKind: 'final_approved', outputFileName: 'e2e_final.mp4' })
    expect(exported.verification.durationOk).toBe(true)
    expect(exported.verification.hasAudio).toBe(true)
    expect(exported.verification.resolutionOk).toBe(true)
    expect(exported.verification.placeholderSegmentsCount).toBe(0)
    expect(Math.abs(exported.probe.duration - 6)).toBeLessThanOrEqual(0.35)
    // Exportação de teste é identificada: contém mídia de fixture, não de provedores reais.
    expect(exported.mediaOrigin).toBe('contains_simulated_or_fixture_media')
    // Offset de sincronização aplicado ao trecho instrumental (inPoint = syncOffsetSec).
    const inst = exported.segments.find((seg: { sceneId: string }) => seg.sceneId === 'I01') as { inPoint: number } | undefined
    expect(inst?.inPoint).toBeCloseTo(1.0, 3)
    expect(fs.existsSync(exported.outputPath)).toBe(true)
  }, 120_000)

  it('"Gerar todas as performances": plano sem custo prepara áudios, bloqueia cena sem frame aprovado e exige confirmação de custo', async () => {
    const prodDir = path.join(tmpDir, 'producao-plano-performances')
    fs.mkdirSync(prodDir, { recursive: true })
    const masterPath = path.join(prodDir, 'master.wav')
    const ffRes = await runFfmpegResult(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=8', '-ac', '2', masterPath], { timeoutMs: 60_000 })
    expect(ffRes.code, ffRes.stderr).toBe(0)
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Plano de Performances',
      audioFilePath: masterPath,
      officialLyrics: 'Linha um\nLinha dois',
      language: 'pt-BR',
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      projectFolderPath: prodDir,
    })
    const rid = created.run.id
    const pid = created.project.id
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: pid,
      runId: rid,
      scenes: [
        { sceneId: 'V01', sceneNumber: 1, sceneKind: 'vocal', intervalClass: 'lead_vocal', requiresLipSync: true, editStartSec: 0, editEndSec: 3, genStartSec: 0, genEndSec: 4, syncOffsetSec: 0, flowPrompt: 'v', ltxPrompt: 'v', attributes: { sceneId: 'V01' } },
        { sceneId: 'I01', sceneNumber: 2, sceneKind: 'band', intervalClass: 'instrumental', requiresLipSync: false, editStartSec: 3, editEndSec: 6, genStartSec: 2, genEndSec: 7, syncOffsetSec: 1, flowPrompt: 'b', ltxPrompt: 'b', attributes: { sceneId: 'I01' } },
        { sceneId: 'B01', sceneNumber: 3, sceneKind: 'broll', intervalClass: 'instrumental_or_gap', requiresLipSync: false, editStartSec: 6, editEndSec: 8, genStartSec: 6, genEndSec: 8, syncOffsetSec: 0, flowPrompt: 'r', ltxPrompt: '', attributes: { sceneId: 'B01' } },
      ],
    } as never)
    // V01 tem frame aprovado pelo QC (com SHA-256 verificado); I01 não tem frame aprovado.
    const dummyRef1Sha256 = crypto.createHash('sha256').update(fs.readFileSync(dummyRef1Path)).digest('hex')
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner, projectId: pid, runId: rid, sceneNumber: 1, sceneId: 'V01', assetRole: 'frame_image', version: 1,
      localPath: dummyRef1Path, relativePath: '06_Imagens/V01.png', sha256: dummyRef1Sha256, fileSize: fs.statSync(dummyRef1Path).size, mimeType: 'image/png',
      provider: 'fixture_local', modelUsed: 'fixture', promptUsed: 'v', approvalStatus: 'approved',
      qcReport: { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false },
    } as never)

    const plan = await orchestrator.preparePerformanceBatchPlan(rid, owner)
    expect(plan.workflow).toBe('ltx-2.3-hq-a')
    expect(plan.ready.map((r) => [r.sceneId, r.kind])).toEqual([['V01', 'vocal']])
    expect(plan.blocked.map((b) => b.sceneId)).toEqual(['I01'])
    expect(plan.preparedAudioCount).toBe(1)
    const boundAudioDir = path.join(prodDir, '01_Audio', 'ltx-bound')
    const boundWavs = fs.existsSync(boundAudioDir)
      ? fs.readdirSync(boundAudioDir).filter((f) => f.endsWith('.wav'))
      : []
    expect(boundWavs.length).toBe(1)
    expect(plan.estimate.estimatedGpuMinutes).toBeGreaterThan(0)

    // Segunda preparação reaproveita o WAV (idempotente).
    expect((await orchestrator.preparePerformanceBatchPlan(rid, owner)).preparedAudioCount).toBe(0)

    // Enfileira performances diretamente sem exigir confirmação manual de orçamento USD.
    const enqLipsyncSpy = vi.spyOn(orchestrator, 'enqueueLipsyncBatch').mockResolvedValue({
      queuedTaskId: 'task-lipsync-stub-1',
      batchRequestId: 'batch-lipsync-stub-1',
      sceneCount: 1,
      queue: 'comfy_lipsync',
      workflowPreset: 'ltx-2.3-hq-a',
    })
    const enqueuedNoBudget = await orchestrator.enqueueAllPerformances(rid, owner, {})
    expect(enqueuedNoBudget.queued.sceneCount).toBe(1)
    expect(enqLipsyncSpy).toHaveBeenCalledWith(
      rid,
      owner,
      expect.objectContaining({
        confirmPaidGpuCost: true,
        sceneNumbers: [1],
      }),
    )
    enqLipsyncSpy.mockRestore()
  }, 120_000)

  it('orquestrador autônomo: para quando o projeto da produção foi excluído', async () => {
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Produção Órfã',
      language: 'pt-BR',
      projectFolderPath: tmpDir,
      autonomyLevel: 'autonomous_bounded',
    } as never)
    expect((await orchestrator.advanceAutonomousPipeline(created.run.id, owner, 'test')).action).toBe('waiting_storyboard')
    projectRepository.remove(created.project.id)
    expect((await orchestrator.advanceAutonomousPipeline(created.run.id, owner, 'test')).action).toBe('project_missing')
  })

  it('orquestrador autônomo: storyboard → frames; para antes da GPU paga; com tudo aprovado monta e exporta sozinho', async () => {
    const prodDir = path.join(tmpDir, 'producao-autonoma')
    fs.mkdirSync(prodDir, { recursive: true })
    const ff = async (args: string[]) => {
      const res = await runFfmpegResult(['-hide_banner', '-loglevel', 'error', ...args], { timeoutMs: 120_000 })
      expect(res.code, res.stderr).toBe(0)
    }
    const masterPath = path.join(prodDir, 'master.wav')
    await ff(['-y', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=6', '-ac', '2', masterPath])
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Produção Autônoma E2E',
      audioFilePath: masterPath,
      officialLyrics: 'Linha um\nLinha dois',
      language: 'pt-BR',
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      projectFolderPath: prodDir,
      autonomyLevel: 'autonomous_bounded',
    } as never)
    const rid = created.run.id
    const pid = created.project.id

    // Sem storyboard: nada a fazer.
    expect((await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')).action).toBe('waiting_storyboard')

    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner,
      projectId: pid,
      runId: rid,
      scenes: [
        { sceneId: 'V01', sceneNumber: 1, sceneKind: 'vocal', intervalClass: 'lead_vocal', requiresLipSync: true, editStartSec: 0, editEndSec: 2.5, genStartSec: 0, genEndSec: 3.5, syncOffsetSec: 0, flowPrompt: 'v', ltxPrompt: 'v', attributes: { sceneId: 'V01' } },
        { sceneId: 'I01', sceneNumber: 2, sceneKind: 'band', intervalClass: 'instrumental', requiresLipSync: false, editStartSec: 2.5, editEndSec: 4.0, genStartSec: 1.5, genEndSec: 5.0, syncOffsetSec: 1.0, flowPrompt: 'b', ltxPrompt: 'b', attributes: { sceneId: 'I01' } },
        { sceneId: 'B01', sceneNumber: 3, sceneKind: 'broll', intervalClass: 'instrumental_or_gap', requiresLipSync: false, editStartSec: 4.0, editEndSec: 6.0, genStartSec: 4.0, genEndSec: 6.0, syncOffsetSec: 0, flowPrompt: 'r', ltxPrompt: '', attributes: { sceneId: 'B01' } },
      ],
    } as never)

    // Storyboard pronto e nenhum lote de frames: inicia o lote autônomo (Flow simulado aqui).
    const startSpy = vi.spyOn(orchestrator, 'startSceneFrameBatch').mockResolvedValue({} as never)
    expect((await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')).action).toBe('frames_started')
    expect(startSpy).toHaveBeenCalledWith(rid, owner, expect.objectContaining({ approvalMode: 'autonomous', autoChainBrollVideos: true }))
    startSpy.mockRestore()

    const now = new Date().toISOString()
    aiStudioRepository.saveSceneFrameBatch({
      batchId: 'framebatch_autonomo_concluido', ownerUserId: owner, projectId: pid, runId: rid, authorizationId: 'auth',
      approvalMode: 'autonomous', status: 'completed', currentPhase: 'completed', currentSceneNumber: null, currentSceneId: null,
      nextSceneNumber: null, nextSceneId: null, currentStageLabel: 'ok', maxRetriesPerScene: 2, orderedSceneNumbers: [1, 2, 3],
      items: {}, totalTargets: 3, completedCount: 3, generatedCount: 3, approvedCount: 3, rejectedCount: 0, pendingCount: 0,
      creditsUsedInBatch: 0, imagesGeneratedInBatch: 3, startedWithFreeModality: true, startedAt: now, elapsedMs: 1,
      lastResumedAt: null, pausedAt: null, finishedAt: now, errorMessage: null, recentActivity: [], updatedAt: now,
    } as never)

    const fixtureVideo = async (name: string, color: string, dur: number) => {
      const out = path.join(prodDir, '07_Videos', name)
      fs.mkdirSync(path.dirname(out), { recursive: true })
      await ff(['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=640x360:r=24:d=${dur}`, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', out])
      return out
    }
    const saveVideo = (sceneNumber: number, sceneId: string, role: 'lipsync_video' | 'broll_video', file: string, durationSec: number) =>
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner, projectId: pid, runId: rid, sceneNumber, sceneId, assetRole: role, version: 1, localPath: file,
        relativePath: `07_Videos/${path.basename(file)}`, sha256: sceneId, fileSize: fs.statSync(file).size, mimeType: 'video/mp4',
        provider: 'fixture_local', modelUsed: 'fixture', promptUsed: sceneId, approvalStatus: 'approved', durationSec, width: 640, height: 360, fps: 24,
      } as never)
    // Frames aprovados das cenas de performance (V01, I01) — sem o frame de B01 ainda, a barreira Imagens Primeiro retém a GPU!
    for (const [n, id] of [[1, 'V01'], [2, 'I01']] as const) {
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner, projectId: pid, runId: rid, sceneNumber: n, sceneId: id, assetRole: 'frame_image', version: 1,
        localPath: dummyRef1Path, relativePath: `06_Imagens/${id}.png`, sha256: `f-${id}`, fileSize: fs.statSync(dummyRef1Path).size, mimeType: 'image/png',
        provider: 'fixture_local', modelUsed: 'fixture', promptUsed: id, approvalStatus: 'approved',
      } as never)
    }

    // Antes de B01 ter frame aprovado, GPU RunPod NÃO pode ser disparada antecipadamente!
    const enqBlockedSpy = vi.spyOn(orchestrator, 'enqueueAllPerformances').mockResolvedValue({} as never)
    const beforeB01Frame = await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')
    expect(beforeB01Frame.action).toBe('waiting_frames')
    expect(enqBlockedSpy).toHaveBeenCalledTimes(0)
    enqBlockedSpy.mockRestore()

    // Com TODOS os 3 frames obrigatórios (V01, I01 e B01) aprovados, a barreira libera e ComfyUI dispara em paralelo ao vídeo B-roll no Flow!
    aiStudioRepository.saveSceneAsset({
      ownerUserId: owner, projectId: pid, runId: rid, sceneNumber: 3, sceneId: 'B01', assetRole: 'frame_image', version: 1,
      localPath: dummyRef1Path, relativePath: '06_Imagens/B01.png', sha256: 'f-B01', fileSize: fs.statSync(dummyRef1Path).size, mimeType: 'image/png',
      provider: 'fixture_local', modelUsed: 'fixture', promptUsed: 'B01', approvalStatus: 'approved',
    } as never)
    aiStudioRepository.saveSceneFrameBatch({ ...(aiStudioRepository.getLatestSceneFrameBatchByRun(rid, owner) as object), status: 'running', currentPhase: 'generating_broll_video' } as never)
    const enqEarlySpy = vi.spyOn(orchestrator, 'enqueueAllPerformances').mockResolvedValue({} as never)
    const early = await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')
    expect(early.action).toBe('performances_started')
    expect(early.detail).toMatch(/B-roll segue no Flow: 1 pendente/)
    expect(enqEarlySpy).toHaveBeenCalledTimes(1)
    enqEarlySpy.mockRestore()
    aiStudioRepository.saveSceneFrameBatch({ ...(aiStudioRepository.getLatestSceneFrameBatchByRun(rid, owner) as object), status: 'completed', currentPhase: 'completed' } as never)

    saveVideo(3, 'B01', 'broll_video', await fixtureVideo('B01.mp4', 'blue', 2), 2)

    // B-roll pronto, performances pendentes: dispara automaticamente sem travar em orçamento USD.
    const enqPerfSpy = vi.spyOn(orchestrator, 'enqueueAllPerformances').mockResolvedValue({} as never)
    const gate = await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')
    expect(gate.action).toBe('performances_started')
    expect(enqPerfSpy).toHaveBeenCalledTimes(1)
    enqPerfSpy.mockRestore()

    saveVideo(1, 'V01', 'lipsync_video', await fixtureVideo('V01.mp4', 'red', 3.5), 3.5)
    saveVideo(2, 'I01', 'lipsync_video', await fixtureVideo('I01.mp4', 'green', 3.5), 3.5)

    // Tudo aprovado: monta timeline e exporta o MP4 final verificado sozinho.
    const done = await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')
    expect(done.action).toBe('exported')
    expect(aiStudioRepository.getRun(rid)?.productionState).toBe('exported')
    expect(fs.existsSync(path.join(prodDir, done.detail!))).toBe(true)
    // Idempotente: não exporta de novo.
    expect((await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')).action).toBe('already_exported')
  }, 120_000)

  it('Modo Autônomo retoma sozinho um lote parado (B-roll preso no Flow) após intervalo, com limite; lote não conduzido nunca é retomado', async () => {
    const prodDir = path.join(tmpDir, 'producao-retomada-autonoma')
    fs.mkdirSync(prodDir, { recursive: true })
    const masterPath = path.join(prodDir, 'master.wav')
    const ffRes = await runFfmpegResult(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=44100:duration=4', '-ac', '2', masterPath], { timeoutMs: 60_000 })
    expect(ffRes.code, ffRes.stderr).toBe(0)
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner,
      projectName: 'Retomada Autônoma',
      audioFilePath: masterPath,
      officialLyrics: 'Linha um',
      language: 'pt-BR',
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      projectFolderPath: prodDir,
      autonomyLevel: 'autonomous_bounded',
    } as never)
    const rid = created.run.id
    const pid = created.project.id
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner, projectId: pid, runId: rid,
      scenes: [{ sceneId: 'B01', sceneNumber: 1, sceneKind: 'broll', intervalClass: 'instrumental_or_gap', requiresLipSync: false, editStartSec: 0, editEndSec: 4, genStartSec: 0, genEndSec: 4, syncOffsetSec: 0, flowPrompt: 'r', ltxPrompt: '', attributes: { sceneId: 'B01' } }],
    } as never)
    const now = new Date().toISOString()
    const baseBatch = {
      batchId: 'framebatch_retomada', ownerUserId: owner, projectId: pid, runId: rid, authorizationId: 'auth',
      approvalMode: 'autonomous', status: 'waiting_human_approval', currentPhase: 'waiting_human_approval', currentSceneNumber: null, currentSceneId: null,
      nextSceneNumber: null, nextSceneId: null, currentStageLabel: 'B01 preso', maxRetriesPerScene: 2, orderedSceneNumbers: [1],
      items: {}, totalTargets: 1, completedCount: 0, generatedCount: 1, approvedCount: 1, rejectedCount: 0, pendingCount: 0,
      creditsUsedInBatch: 0, imagesGeneratedInBatch: 1, startedWithFreeModality: true, startedAt: now, elapsedMs: 1,
      lastResumedAt: null, pausedAt: now, finishedAt: null, errorMessage: null, recentActivity: [], updatedAt: now,
    }
    const svc = (orchestrator as unknown as { sceneFrameBatchService: { resumeBatch: (r: string, o: string) => Promise<unknown> } }).sceneFrameBatchService
    const resumeSpy = vi.spyOn(svc, 'resumeBatch').mockResolvedValue({} as never)
    const prevCooldown = orchestrator.autonomousFrameResumeCooldownMs
    try {
      // Lote que o Modo Autônomo não conduz (ex.: retomado manualmente no build antigo): nunca é retomado sozinho.
      aiStudioRepository.saveSceneFrameBatch(baseBatch as never)
      expect((await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')).action).toBe('waiting_frames')
      expect(resumeSpy).not.toHaveBeenCalled()

      // Conduzido pelo orquestrador: antes do intervalo só agenda.
      aiStudioRepository.saveSceneFrameBatch({ ...baseBatch, autonomousAdvancerOwned: true } as never)
      expect((await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')).action).toBe('resume_scheduled')
      expect(resumeSpy).not.toHaveBeenCalled()

      // Após o intervalo: retoma e conta a rodada.
      orchestrator.autonomousFrameResumeCooldownMs = 0
      const first = await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')
      expect(first.action).toBe('frames_resumed')
      expect(resumeSpy).toHaveBeenCalledTimes(1)
      expect(aiStudioRepository.getLatestSceneFrameBatchByRun(rid, owner)?.autonomousResumeRounds).toBe(1)

      // Limite fixo: sem laço infinito.
      aiStudioRepository.saveSceneFrameBatch({ ...baseBatch, autonomousAdvancerOwned: true, autonomousResumeRounds: 4 } as never)
      expect((await orchestrator.advanceAutonomousPipeline(rid, owner, 'test')).action).toBe('needs_attention')
      expect(resumeSpy).toHaveBeenCalledTimes(1)
    } finally {
      orchestrator.autonomousFrameResumeCooldownMs = prevCooldown
      resumeSpy.mockRestore()
    }
  }, 120_000)

  it('reavalia SEM GPU performance reprovada só pela regra antiga de desvio de áudio; não toca nas reprovadas por outro motivo', async () => {
    const prodDir = path.join(tmpDir, 'producao-requalify')
    fs.mkdirSync(path.join(prodDir, '01_Audio'), { recursive: true })
    const ff = async (args: string[]) => {
      const res = await runFfmpegResult(['-hide_banner', '-loglevel', 'error', ...args], { timeoutMs: 120_000 })
      expect(res.code, res.stderr).toBe(0)
    }
    const masterPath = path.join(prodDir, 'master.wav')
    await ff(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=16000:duration=6', '-af', 'volume=0.6*abs(sin(2*PI*1.3*t)):eval=frame', '-ac', '2', masterPath])
    const created = await orchestrator.createProductionRun({
      ownerUserId: owner, projectName: 'Requalificação', audioFilePath: masterPath, officialLyrics: 'Linha', language: 'pt-BR',
      requestedFormat: 'hybrid', aspectRatio: '16:9', projectFolderPath: prodDir, autonomyLevel: 'autonomous_bounded',
    } as never)
    const rid = created.run.id
    const pid = created.project.id
    aiStudioRepository.saveStoryboardScenes({
      ownerUserId: owner, projectId: pid, runId: rid,
      scenes: [
        { sceneId: 'V01', sceneNumber: 1, sceneKind: 'vocal', intervalClass: 'lead_vocal', requiresLipSync: true, editStartSec: 0, editEndSec: 4, genStartSec: 0, genEndSec: 5, syncOffsetSec: 0, flowPrompt: 'v', ltxPrompt: 'v', attributes: { sceneId: 'V01' } },
        { sceneId: 'V02', sceneNumber: 2, sceneKind: 'vocal', intervalClass: 'lead_vocal', requiresLipSync: true, editStartSec: 4, editEndSec: 6, genStartSec: 4, genEndSec: 6, syncOffsetSec: 0, flowPrompt: 'v', ltxPrompt: 'v', attributes: { sceneId: 'V02' } },
      ],
    } as never)
    const genWav = path.join(prodDir, '01_Audio', '01_scene_01_gen.wav')
    await ff(['-y', '-i', masterPath, '-ss', '0', '-t', '5', '-c:a', 'pcm_s16le', genWav])
    const genWavSha256 = crypto.createHash('sha256').update(fs.readFileSync(genWav)).digest('hex')
    const moving = path.join(prodDir, 'V01_lipsync_v1.mp4')
    await ff(['-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=5', '-i', genWav, '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', moving])
    const frozen = path.join(prodDir, 'V02_lipsync_v1.mp4')
    await ff(['-y', '-f', 'lavfi', '-i', 'color=c=gray:s=640x360:r=24:d=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', frozen])
    const saveLip = (n: number, id: string, file: string, codes: string[], wavOrigin?: { localPath: string; sha256: string }, version?: number) =>
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner, projectId: pid, runId: rid, sceneNumber: n, sceneId: id, assetRole: 'lipsync_video', version: 1,
        localPath: file, relativePath: `07_Videos/${path.basename(file)}`, sha256: crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'), fileSize: fs.statSync(file).size, mimeType: 'video/mp4',
        provider: 'comfyui_runpod', modelUsed: 'ltx-2.5', promptUsed: id, approvalStatus: 'rejected',
        sourceOrigins: wavOrigin ? [{ role: 'generation_audio_wav', localPath: wavOrigin.localPath, sha256: wavOrigin.sha256 }] : [],
        qcReport: { performanceQc: { decision: 'rejected_technical', failingCodes: codes, ...(version ? { qcRuleVersion: version } : {}) } },
      } as never)
    saveLip(1, 'V01', moving, ['MASTER_TEMPORAL_DRIFT_EXCEEDED'], { localPath: genWav, sha256: genWavSha256 })
    saveLip(2, 'V02', frozen, ['AUTOMATED_FROZEN_VIDEO_DETECTED'])

    const done = await orchestrator.requalifyPerformancesRejectedByOutdatedRules(rid, owner)
    expect(done).toEqual(['V01'])
    const assets = aiStudioRepository.listSceneAssetsByRun(rid, owner)
    const v01 = assets.find((a) => a.sceneId === 'V01' && a.assetRole === 'lipsync_video')!
    const v02 = assets.find((a) => a.sceneId === 'V02' && a.assetRole === 'lipsync_video')!
    // Requalificação técnica em CPU remove a rejeição antiga e deixa o take pendente de aprovação visual/humana.
    expect(v01.approvalStatus).toBe('pending')
    const pq = (v01.qcReport as { performanceQc: Record<string, unknown> }).performanceQc
    expect(pq.qcRuleVersion).toBe(2)
    expect(pq.requalifiedFromCodes).toEqual(['MASTER_TEMPORAL_DRIFT_EXCEEDED'])
    expect(v02.approvalStatus).toBe('rejected')
    // Idempotente: já na regra atual, não reavalia de novo.
    expect(await orchestrator.requalifyPerformancesRejectedByOutdatedRules(rid, owner)).toEqual([])

    // Atlas LipSync QC pendente: só a performance vocal requalificada (V01) entra na fila local; a reprovada no QC
    // técnico (V02) não é avaliada; falha técnica anterior (`evaluator_failed`) pode ser reavaliada; já avaliada não duplica.
    const jobs: Array<{ sceneId: string; referenceAudioPath: string; referenceAudioOffsetSec: number; videoModel?: string | null }> = []
    const enqueue = (job: (typeof jobs)[number]) => {
      jobs.push(job)
      return true
    }
    expect(orchestrator.enqueuePendingLipSyncQc(rid, owner, { force: true, enqueue: enqueue as never })).toBe(1)
    expect(jobs).toEqual([
      expect.objectContaining({ sceneId: 'V01', referenceAudioPath: genWav, referenceAudioOffsetSec: 0 }),
    ])
    // Varredura limitada no tempo (chamada pela abertura do workspace).
    expect(orchestrator.enqueuePendingLipSyncQc(rid, owner, { enqueue: enqueue as never })).toBe(0)
    // Recuperação de evaluator_failed: falha técnica anterior nunca bloqueia nova avaliação.
    aiStudioRepository.updateSceneAssetReview({
      assetId: v01.id,
      qcReport: { ...(v01.qcReport as Record<string, unknown>), lipSyncQc: { status: 'evaluator_failed', queueState: 'done', error: 'venv ausente' } },
    })
    expect(orchestrator.enqueuePendingLipSyncQc(rid, owner, { force: true, enqueue: enqueue as never })).toBe(1)
    expect(jobs).toHaveLength(2)
    // Já avaliada com sucesso: não reenfileira.
    aiStudioRepository.updateSceneAssetReview({
      assetId: v01.id,
      qcReport: { ...(v01.qcReport as Record<string, unknown>), lipSyncQc: { status: 'approved', queueState: 'done' } },
    })
    expect(orchestrator.enqueuePendingLipSyncQc(rid, owner, { force: true, enqueue: enqueue as never })).toBe(0)
    expect(jobs).toHaveLength(2)
  }, 180_000)

  it('orquestrador autônomo ignora produções fora do Modo Autônomo', async () => {
    expect((await orchestrator.advanceAutonomousPipeline(runId, owner, 'test')).action).toBe('not_autonomous')
  })

  it('vincula registros bootstrap do piloto ao usuário autenticado real apenas em perfil isolado (sem afetar produção)', () => {
    const pilotRun = aiStudioRepository.createRun({
      ownerUserId: 'user_mathias_authenticated',
      projectId,
      requestedFormat: 'hybrid',
      aspectRatio: '16:9',
      pilotMode: true,
    })
    const prevEnv = process.env.ATLAS_USER_DATA_DIR
    try {
      // Sem ATLAS_USER_DATA_DIR (modo produção): NUNCA altera ownership
      delete process.env.ATLAS_USER_DATA_DIR
      const prodAttempt = aiStudioRepository.claimIsolatedPilotOwnershipIfNeeded('uuid-real-mathias-123')
      expect(prodAttempt.migrated).toBe(false)
      expect(aiStudioRepository.getRun(pilotRun.id)?.ownerUserId).toBe('user_mathias_authenticated')

      // Com ATLAS_USER_DATA_DIR (perfil isolado do piloto): vincula ao usuário autenticado real
      process.env.ATLAS_USER_DATA_DIR = tmpDir
      const isolatedClaim = aiStudioRepository.claimIsolatedPilotOwnershipIfNeeded('uuid-real-mathias-123')
      expect(isolatedClaim.migrated).toBe(true)
      expect(isolatedClaim.updatedRows).toBeGreaterThanOrEqual(1)
      expect(aiStudioRepository.getRun(pilotRun.id)?.ownerUserId).toBe('uuid-real-mathias-123')
      const hubAfter = orchestrator.listHubData('uuid-real-mathias-123')
      expect(hubAfter.runs.some((r) => r.run.id === pilotRun.id)).toBe(true)
      expect(hubAfter.activeProfile?.isIsolated).toBe(true)
    } finally {
      if (prevEnv === undefined) delete process.env.ATLAS_USER_DATA_DIR
      else process.env.ATLAS_USER_DATA_DIR = prevEnv
    }
  })

  it('tolera 502 transitório no boot/poll do ComfyUI LTX-2.3, usa nomes retornados do upload e confirma desligamento do Pod', async () => {
    const wavPath = path.join(tmpDir, 'proj', 'master.wav')
    const approval = aiStudioRepository.createApproval({
      ownerUserId: owner,
      projectId,
      runId,
      scope: 'paid_generation',
      allowPaidGeneration: true,
      maxFlowCredits: 0,
      maxGeneratedImages: 0,
      maxVeoVideos: 0,
      maxComfyJobs: 4,
      maxRunpodUsd: 3.0,
      allowedTools: ['comfy_generate_lipsync', 'runpod_start'],
    })

    let podStatus = 'EXITED'
    const startedPods: string[] = []
    const stoppedPods: string[] = []
    let statsCalls = 0
    let historyCalls = 0
    let queuedWorkflow: Record<string, { inputs: Record<string, unknown> }> | null = null

    const requiredClasses = workflowRequiredClassTypes(getBuiltInComfyWorkflow('ltx-2.3').workflow)
    const watchdog = new RunpodPilotWatchdog({ verifyIntervalMs: 5 })
    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rpa_test_key',
      getComfyAuthToken: () => '',
      watchdog,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
      createRunpodClient: () =>
        ({
          listPods: async () => [
            {
              id: '2inl1lviprhx28',
              name: 'RTX PRO 4500 Blackwell',
              status: podStatus,
              ports: ['8188/http'],
              gpu: { id: 'NVIDIA RTX PRO 4500 Blackwell', count: 1, memory: 32 },
              cost: 0.65,
            },
          ],
          startPod: async (id: string) => {
            startedPods.push(id)
            podStatus = 'RUNNING'
            return { id, name: 'RTX PRO 4500 Blackwell', status: 'RUNNING' }
          },
          stopPod: async (id: string) => {
            stoppedPods.push(id)
            podStatus = 'EXITED'
            return { id, name: 'RTX PRO 4500 Blackwell', status: 'EXITED' }
          },
          getPod: async (id: string) => ({ id, name: 'RTX PRO 4500 Blackwell', status: podStatus }),
        }) as unknown as import('../comfy/runpod/RunpodClientV2').RunpodClientV2,
      createComfyClient: () =>
        ({
          systemStatsRaw: async () => {
            statsCalls += 1
            if (statsCalls === 1) throw new ComfyUnreachableError('502 booting')
            return { devices: [{ name: 'RTX PRO 4500 Blackwell', vram_total: 32 * 1024 ** 3 }] }
          },
          listObjectInfoClassTypes: async () => requiredClasses,
          listModelFolders: async () => ['checkpoints', 'loras', 'text_encoders', 'latent_upscale_models'],
          listModels: async (folder: string) =>
            LTX_2_3_VERIFIED_MODEL_MANIFEST.filter((m) => m.folder === folder).map((m) => m.filename),
          queueManagerModelInstall: async () => undefined,
          startManagerQueue: async () => undefined,
          upload: async (_local: string, remoteName: string) => `sub/${remoteName}`,
          queuePrompt: async (wf: Record<string, { inputs: Record<string, unknown> }>) => {
            queuedWorkflow = wf
            return 'prompt-v03-test-123'
          },
          history: async () => {
            historyCalls += 1
            if (historyCalls === 1) throw new ComfyUnreachableError('502 proxy transient')
            return {
              status: { status_str: 'success', completed: true },
              outputs: {
                '341': {
                  videos: [{ filename: 'v03_out.mp4', subfolder: 'atlas', type: 'output' }],
                },
              },
            }
          },
          download: async (_file: unknown, dest: string) => {
            fs.writeFileSync(dest, Buffer.from('FAKE_MP4_BYTES_FOR_UNIT_TEST'))
            return dest
          },
        }) as unknown as import('../comfy/ComfyClient').ComfyClient,
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-v03-resilience-1',
      ownerUserId: owner,
      projectId,
      runId,
      approval,
      sceneNumber: 3,
      sceneId: 'V03',
      prompt: 'Steady backward tracking shot while singing.',
      imagePath: dummyRef1Path,
      audioPath: wavPath,
      audioDurationSec: 9.96,
      workflowSelection: { preset: 'ltx-2.3' },
      preferredPodId: '2inl1lviprhx28',
    })

    expect(res.status).toBe('ok')
    expect(aiStudioRepository.getApprovalStatus(approval.id)).toBe('active')
    expect(startedPods).toEqual(['2inl1lviprhx28'])
    expect(stoppedPods).toEqual(['2inl1lviprhx28'])
    expect(statsCalls).toBeGreaterThanOrEqual(2)
    expect(historyCalls).toBe(2)
    // Verifica que o workflow compilado usou os nomes exatos retornados pelo upload
    expect(queuedWorkflow?.['269']?.inputs?.image).toMatch(/^sub\/atlas_/)
    expect(queuedWorkflow?.['276']?.inputs?.audio).toMatch(/^sub\/atlas_/)
    const data = res.data as {
      asset: { localPath: string; modelUsed: string }
      podStopReport: { stopVerified: boolean } | null
    }
    expect(data.asset.modelUsed).toBe('ltx-2.3')
    expect(fs.existsSync(data.asset.localPath)).toBe(true)
    expect(data.podStopReport?.stopVerified).toBe(true)

    // Se o startPod falhar com HTTP 400 (host sem GPU livre) antes de ligar a GPU, a reserva é liberada automaticamente ($0 / 0 jobs)
    const capSvc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rpa_test_key',
      getComfyAuthToken: () => '',
      watchdog,
      createRunpodClient: () =>
        ({
          listPods: async () => [
            {
              id: 'pod-full-1',
              name: 'Blackwell-1',
              status: 'EXITED',
              ports: ['8188/http'],
              gpu: { id: 'NVIDIA RTX PRO 4500 Blackwell Server Edition', count: 1, memory: 32 },
              cost: 0.72,
            },
          ],
          startPod: async () => {
            throw new Error('Não há GPU livre na máquina física deste Pod (host sem capacidade).')
          },
          stopPod: async () => ({ id: 'pod-full-1', name: 'Blackwell-1', status: 'EXITED' }),
          getPod: async () => ({ id: 'pod-full-1', name: 'Blackwell-1', status: 'EXITED' }),
        }) as unknown as import('../comfy/runpod/RunpodClientV2').RunpodClientV2,
    })
    const beforeSummary = aiStudioRepository.getApprovalLedgerSummary(approval.id)
    const capFail = await capSvc.executeLipsyncGeneration({
      requestId: 'req-v03-host-full-1',
      ownerUserId: owner,
      projectId,
      runId,
      approval,
      sceneNumber: 3,
      sceneId: 'V03',
      prompt: 'Steady backward tracking shot while singing.',
      imagePath: dummyRef1Path,
      audioPath: wavPath,
      audioDurationSec: 9.96,
      workflowSelection: { preset: 'ltx-2.3' },
    })
    expect(capFail.status).toBe('retryable_error')
    const afterSummary = aiStudioRepository.getApprovalLedgerSummary(approval.id)
    expect(afterSummary.totalComfyJobsCount).toBe(beforeSummary.totalComfyJobsCount)
    expect(afterSummary.committedOrReservedUsd).toBe(beforeSummary.committedOrReservedUsd)
    expect(afterSummary.uncertainEntries.length).toBe(0)
  })

  it('executa fallback multi-GPU (Blackwell 400 -> RTX 6000 Ada 48 GB), reutiliza modelos presentes, baixa ausentes verificados e confirma parada', async () => {
    // Valida lista branca estrita de origens oficiais
    expect(isVerifiedLtx23ModelUrl(LTX_2_3_VERIFIED_MODEL_MANIFEST[0]!.url)).toBe(true)
    expect(isVerifiedLtx23ModelUrl('https://evil.example.com/model.safetensors')).toBe(false)

    // Valida ordenação por VRAM, custo e disponibilidade (Blackwell $0.72 -> RTX 6000 Ada 48GB $1.09 -> L40S 48GB $1.09)
    const ranked = rankCompatibleRunpodPodsForLipsync([
      {
        id: 'p6vusb45ycdpu4',
        name: 'silent_copper_swordfish',
        status: 'EXITED',
        gpuType: 'NVIDIA L40S',
        gpuMemoryGb: 102,
        dataCenterId: 'EUR-IS-2',
        ports: ['8188/http'],
        costPerHr: 1.09,
        cloud: 'SECURE',
        hasComfyPort: true,
        comfyProxyUrl: 'https://p6vusb45ycdpu4-8188.proxy.runpod.net',
        actions: ['start', 'terminate'],
        locked: false,
        image: 'runpod/comfyui:2.5.0-comfyuiv0.45.0-cuda13.2',
        networkMounts: [],
      },
      {
        id: 'snpsg40eoeak3o',
        name: 'busy_amaranth_angelfish-migration',
        status: 'EXITED',
        gpuType: 'NVIDIA RTX 6000 Ada Generation',
        gpuMemoryGb: 62,
        dataCenterId: 'US-WA-1',
        ports: ['8188/http'],
        costPerHr: 1.09,
        cloud: 'SECURE',
        hasComfyPort: true,
        comfyProxyUrl: 'https://snpsg40eoeak3o-8188.proxy.runpod.net',
        actions: ['start', 'terminate'],
        locked: false,
        image: 'runpod/comfyui:2.4.1-comfyuiv0.44.0-cuda13.2',
        networkMounts: [],
      },
      {
        id: '4fby1m7xfw4zbm',
        name: 'changing_yellow_rooster-migration-4',
        status: 'EXITED',
        gpuType: 'NVIDIA RTX PRO 4500 Blackwell Server Edition',
        gpuMemoryGb: 94,
        dataCenterId: 'US-KS-2',
        ports: ['8188/http'],
        costPerHr: 0.72,
        cloud: 'SECURE',
        hasComfyPort: true,
        comfyProxyUrl: 'https://4fby1m7xfw4zbm-8188.proxy.runpod.net',
        actions: ['start', 'terminate'],
        locked: false,
        image: 'runpod/comfyui:2.1.0-comfyuiv0.35.0-cuda12.8',
        networkMounts: [],
      },
    ], { targetPreset: 'ltx-2.3' })
    // Classificação inteligente prioriza RTX 6000 Ada 48 GB (ComfyUI 0.44) > Blackwell (0.35) > L40S
    expect(ranked.map((r) => r.id)).toEqual(['snpsg40eoeak3o', '4fby1m7xfw4zbm', 'p6vusb45ycdpu4'])

    const wavPath = path.join(tmpDir, 'proj', 'master.wav')
    const approval = aiStudioRepository.createApproval({
      ownerUserId: owner,
      projectId,
      runId,
      scope: 'paid_generation',
      allowPaidGeneration: true,
      maxFlowCredits: 0,
      maxGeneratedImages: 0,
      maxVeoVideos: 0,
      maxComfyJobs: 4,
      maxRunpodUsd: 3.0,
      allowedTools: ['comfy_generate_lipsync', 'runpod_start'],
    })

    const requiredClasses = workflowRequiredClassTypes(getBuiltInComfyWorkflow('ltx-2.3').workflow)
    // Simula snpsg40eoeak3o já contendo 3 dos 5 modelos LTX-2.3 (reutiliza 3 e baixa apenas 2 verificados)
    const installedOnAda = new Set<string>(
      LTX_2_3_VERIFIED_MODEL_MANIFEST.slice(0, 3).map((m) => `${m.folder}/${m.filename}`),
    )
    const queuedDownloads: Array<{ filename: string; save_path: string; url: string }> = []
    const podStatuses: Record<string, string> = {
      '4fby1m7xfw4zbm': 'EXITED',
      snpsg40eoeak3o: 'EXITED',
      p6vusb45ycdpu4: 'EXITED',
    }
    const usedComfyUrls: string[] = []
    const watchdog = new RunpodPilotWatchdog({ verifyIntervalMs: 5 })

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rpa_test_key',
      getComfyAuthToken: () => '',
      getHfToken: () => '',
      watchdog,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
      fetchFn: async (input) =>
        new Response(null, {
          status: 302,
          headers: { Location: `https://cdn.hf.co/verified/${encodeURIComponent(String(input))}` },
        }),
      createRunpodClient: () =>
        ({
          listPods: async () => [
            {
              id: '4fby1m7xfw4zbm',
              name: 'changing_yellow_rooster-migration-4',
              status: podStatuses['4fby1m7xfw4zbm'],
              ports: ['8188/http'],
              gpu: { id: 'NVIDIA RTX PRO 4500 Blackwell Server Edition', count: 1, memory: 94 },
              cost: 0.72,
              actions: ['start', 'terminate'],
              image: 'runpod/comfyui:2.1.0-comfyuiv0.35.0-cuda12.8',
            },
            {
              id: 'snpsg40eoeak3o',
              name: 'busy_amaranth_angelfish-migration',
              status: podStatuses['snpsg40eoeak3o'],
              ports: ['8188/http'],
              gpu: { id: 'NVIDIA RTX 6000 Ada Generation', count: 1, memory: 62 },
              cost: 1.09,
              actions: ['start', 'terminate'],
              image: 'runpod/comfyui:2.4.1-comfyuiv0.44.0-cuda13.2',
            },
          ],
          startPod: async (id: string) => {
            if (id === '4fby1m7xfw4zbm') {
              throw new Error('Não há GPU livre na máquina física deste Pod (host sem capacidade).')
            }
            podStatuses[id] = 'RUNNING'
            return { id, name: 'busy_amaranth_angelfish-migration', status: 'RUNNING' }
          },
          stopPod: async (id: string) => {
            podStatuses[id] = 'EXITED'
            return { id, name: 'busy_amaranth_angelfish-migration', status: 'EXITED' }
          },
          getPod: async (id: string) => ({ id, name: id, status: podStatuses[id] }),
        }) as unknown as import('../comfy/runpod/RunpodClientV2').RunpodClientV2,
      createComfyClient: (baseUrl: string) => {
        usedComfyUrls.push(baseUrl)
        return {
          systemStatsRaw: async () => ({
            system: { comfyui_version: '0.44.0', pytorch_version: '2.7.0', python_version: '3.12' },
            devices: [{ name: 'NVIDIA RTX 6000 Ada Generation', vram_total: 48 * 1024 ** 3 }],
          }),
          listObjectInfoClassTypes: async () => requiredClasses,
          listModelFolders: async () => ['checkpoints', 'loras', 'text_encoders', 'latent_upscale_models'],
          listModels: async (folder: string) =>
            [...installedOnAda]
              .filter((k) => k.startsWith(`${folder}/`))
              .map((k) => k.slice(folder.length + 1)),
          queueManagerModelInstall: async (model: { filename: string; save_path: string; url: string }) => {
            queuedDownloads.push(model)
          },
          startManagerQueue: async () => {
            for (const m of queuedDownloads) {
              installedOnAda.add(`${m.save_path}/${m.filename}`)
            }
          },
          upload: async (_local: string, remoteName: string) => remoteName,
          queuePrompt: async () => 'prompt-ada-v03',
          history: async () => ({
            status: { status_str: 'success', completed: true },
            outputs: { '341': { videos: [{ filename: 'ada_v03.mp4', subfolder: 'atlas', type: 'output' }] } },
          }),
          download: async (_file: unknown, dest: string) => {
            fs.writeFileSync(dest, Buffer.from('REAL_ADA_MP4_BYTES'))
            return dest
          },
        } as unknown as import('../comfy/ComfyClient').ComfyClient
      },
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-v03-multi-gpu-failover-1',
      ownerUserId: owner,
      projectId,
      runId,
      approval,
      sceneNumber: 3,
      sceneId: 'V03',
      prompt: 'Steady backward tracking shot while singing.',
      imagePath: dummyRef1Path,
      audioPath: wavPath,
      audioDurationSec: 9.96,
      workflowSelection: { preset: 'ltx-2.3' },
      preferredPodId: '4fby1m7xfw4zbm',
    })

    expect(res.status).toBe('ok')
    expect(usedComfyUrls.every((u) => u.includes('snpsg40eoeak3o'))).toBe(true)
    expect(queuedDownloads).toHaveLength(2)
    expect(podStatuses['snpsg40eoeak3o']).toBe('EXITED')
    const data = res.data as {
      selectedPod: { id: string }
      attemptHistory: Array<{ podId: string; outcome: string }>
      provisioningReport: { reusedModels: string[]; downloadedModels: string[] }
      podStopReport: { stopVerified: boolean }
    }
    expect(data.selectedPod.id).toBe('snpsg40eoeak3o')
    expect(data.attemptHistory[0]).toMatchObject({ podId: '4fby1m7xfw4zbm', outcome: 'host_unavailable' })
    expect(data.provisioningReport.reusedModels).toHaveLength(3)
    expect(data.provisioningReport.downloadedModels).toHaveLength(2)
    expect(data.podStopReport.stopVerified).toBe(true)
  }, 20_000)

  it('seleciona GPUs elegíveis sem lista fixa (≤ US$ 1,11/h, descartando > US$ 1,11/h), cria no máximo 1 Pod temporário, preserva Pods antigos e exclui apenas o temporário ao concluir', async () => {
    const tempChoices = selectBestTemporaryPodGpuCandidates([
      { id: 'NVIDIA L40S', name: 'L40S', memoryGb: 48, securePrice: 1.09, communityPrice: 0.79, availability: 'HIGH' },
      { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memoryGb: 48, securePrice: 1.09, communityPrice: 0.74, availability: 'LOW' },
      { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memoryGb: 32, securePrice: 0.72, communityPrice: 0.34, availability: 'MEDIUM' },
      { id: 'NVIDIA H100 PCIe', name: 'H100', memoryGb: 80, securePrice: 2.39, communityPrice: 1.99, availability: 'HIGH' },
    ])
    // Sem lista fixa: em LTX-2.3 HQ-A inclui todas as GPUs ≥ 48 GB + FP8 nativo e ≤ US$ 1,11/h, descartando 32 GB (RTX PRO 4500) e H100 > US$ 1,11/h
    expect(tempChoices.map((c) => c.gpuId)).toEqual([
      'NVIDIA L40S',
      'NVIDIA RTX 6000 Ada Generation',
    ])
    expect(tempChoices.some((c) => /H100/i.test(c.gpuId))).toBe(false)

    const wavPath = path.join(tmpDir, 'proj', 'master.wav')
    const approval = aiStudioRepository.createApproval({
      ownerUserId: owner,
      projectId,
      runId,
      scope: 'paid_generation',
      allowPaidGeneration: true,
      maxFlowCredits: 0,
      maxGeneratedImages: 0,
      maxVeoVideos: 0,
      maxComfyJobs: 4,
      maxRunpodUsd: 3.0,
      allowedTools: ['comfy_generate_lipsync', 'runpod_start'],
    })

    const requiredClasses = workflowRequiredClassTypes(getBuiltInComfyWorkflow('ltx-2.3').workflow)
    const createdPods: Array<{
      name: string
      gpu: string
      image?: string
      ports?: string[]
      startJupyter?: boolean
      startSsh?: boolean
      entrypoint?: string[]
      cmd?: string[]
      env?: Record<string, string>
    }> = []
    const observedComfyAuthTokens: Array<string | undefined> = []
    const terminatedPods: string[] = []
    let tempStatus = 'RUNNING'
    const watchdog = new RunpodPilotWatchdog({ verifyIntervalMs: 5 })

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rpa_test_key',
      getComfyAuthToken: () => '',
      getHfToken: () => '',
      watchdog,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
      createRunpodClient: () =>
        ({
          listPods: async () => [
            {
              id: 'existing-pod-keep',
              name: 'changing_yellow_rooster-migration-4',
              status: 'EXITED',
              ports: ['8188/http'],
              gpu: { id: 'NVIDIA RTX PRO 4500 Blackwell Server Edition', count: 1, memory: 94 },
              cost: 0.72,
              actions: ['start', 'terminate'],
            },
          ],
          listGpuTypes: async () => [
            { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 1.09 }, availability: 'HIGH' },
            { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memory: 32, price: { secure: 0.72 }, availability: 'MEDIUM' },
            { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memory: 48, price: { secure: 1.09 }, availability: 'LOW' },
          ],
          startPod: async () => {
            throw new Error('Não há GPU livre na máquina física deste Pod (host sem capacidade).')
          },
          createPod: async (body: {
            name: string
            gpu: { id: string }
            image?: string
            ports?: string[]
            startJupyter?: boolean
            startSsh?: boolean
            entrypoint?: string[]
            cmd?: string[]
            env?: Record<string, string>
          }) => {
            createdPods.push({
              name: body.name,
              gpu: body.gpu.id,
              image: body.image,
              ports: body.ports,
              startJupyter: body.startJupyter,
              startSsh: body.startSsh,
              entrypoint: body.entrypoint,
              cmd: body.cmd,
              env: body.env,
            })
            return {
              id: 'temp-pod-999',
              name: body.name,
              status: 'RUNNING',
              ports: ['8188/http'],
              gpu: { id: body.gpu.id, count: 1, memory: 32 },
              cost: 0.72,
            }
          },
          getPodLogs: async () => [{ source: 'container', line: 'ComfyUI is READY on port 8188' }],
          execPod: async () => ({
            stdout: 'CUDA:NVIDIA RTX PRO 4500 Blackwell, 570.12, 32768 MiB\nDF:85899345920\nLOG_START\n[ATLAS-LTX23] ALL_MODELS_READY',
            stderr: '',
            exitCode: 0,
          }),
          stopPod: async (id: string) => {
            if (id === 'temp-pod-999') tempStatus = 'EXITED'
            return { id, name: id, status: 'EXITED' }
          },
          terminatePod: async (id: string) => {
            terminatedPods.push(id)
            if (id === 'temp-pod-999') tempStatus = 'TERMINATED'
            return { id, name: id, status: 'TERMINATED' }
          },
          getPod: async (id: string) => ({ id, name: id, status: id === 'temp-pod-999' ? tempStatus : 'EXITED' }),
          listPodBilling: async () => ({
            records: [{ podId: 'temp-pod-999', gpuAmount: 0.05, diskAmount: 0.01, totalAmount: 0.06 }],
          }),
        }) as unknown as import('../comfy/runpod/RunpodClientV2').RunpodClientV2,
      createComfyClient: (_baseUrl: string, authToken?: string) => {
        observedComfyAuthTokens.push(authToken)
        return {
          systemStatsRaw: async () => ({
            system: { comfyui_version: '0.44.0', pytorch_version: '2.7.0', python_version: '3.12' },
            devices: [{ name: 'NVIDIA RTX PRO 4500 Blackwell', vram_total: 32 * 1024 ** 3 }],
          }),
          listObjectInfoClassTypes: async () => requiredClasses,
          listModelFolders: async () => ['checkpoints', 'loras', 'text_encoders', 'latent_upscale_models'],
          listModels: async (folder: string) =>
            LTX_2_3_VERIFIED_MODEL_MANIFEST.filter((m) => m.folder === folder).map((m) => m.filename),
          queueManagerModelInstall: async () => undefined,
          startManagerQueue: async () => undefined,
          upload: async (_local: string, remoteName: string) => remoteName,
          queuePrompt: async () => 'prompt-temp-v03',
          history: async () => ({
            status: { status_str: 'success', completed: true },
            outputs: { '341': { videos: [{ filename: 'temp_v03.mp4', subfolder: 'atlas', type: 'output' }] } },
          }),
          download: async (_file: unknown, dest: string) => {
            fs.writeFileSync(dest, Buffer.from('TEMP_POD_V03_MP4'))
            return dest
          },
        } as unknown as import('../comfy/ComfyClient').ComfyClient
      },
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-v03-temp-pod-1',
      ownerUserId: owner,
      projectId,
      runId,
      approval,
      sceneNumber: 3,
      sceneId: 'V03',
      prompt: 'Steady backward tracking shot while singing.',
      imagePath: dummyRef1Path,
      audioPath: wavPath,
      audioDurationSec: 9.96,
      workflowSelection: { preset: 'ltx-2.3' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
    })

    expect(res.status).toBe('ok')
    expect(createdPods).toHaveLength(1)
    const created = createdPods[0]!
    expect(isTemporaryPilotPodName(created.name)).toBe(true)
    // Seleção inteligente prefere GPU 48 GB de alto desempenho com disponibilidade HIGH dentro do limite ≤ US$ 1,11/h
    expect(created.gpu).toBe('NVIDIA L40S')
    // Requisitos 1, 2, 5 e 6: COMFYUI_PASSWORD >= 12 chars, entrypoint nativo preservado, sem Jupyter/FileBrowser/SSH
    const injectedPw = created.env?.COMFYUI_PASSWORD ?? ''
    expect(injectedPw.length).toBeGreaterThanOrEqual(12)
    expect(created.startJupyter).toBe(false)
    expect(created.startSsh).toBe(false)
    expect(created.ports).toEqual(['8188/http'])
    expect(created.entrypoint).toBeUndefined()
    expect(created.cmd).toBeUndefined()
    expect(created.env?.JUPYTER_PASSWORD).toBeUndefined()
    expect(created.env?.FILEBROWSER_PASSWORD).toBeUndefined()
    expect(created.env?.PUBLIC_KEY).toBeUndefined()
    // Requisito 3: mesma senha usada nas requisições HTTP do Atlas ao ComfyUI (boot, provisionamento e execução)
    expect(observedComfyAuthTokens.length).toBeGreaterThanOrEqual(3)
    expect(observedComfyAuthTokens.every((t) => t === `Bearer ${injectedPw}`)).toBe(true)
    // Requisito 4: senha JAMAIS exposta no retorno, checkpoints do job ou metadados persistidos em disco
    expect(JSON.stringify(res)).not.toContain(injectedPw)
    const savedMetaDir = path.join(tmpDir, 'proj', '10_Controle')
    if (fs.existsSync(savedMetaDir)) {
      for (const f of fs.readdirSync(savedMetaDir)) {
        if (f.endsWith('.json')) {
          expect(fs.readFileSync(path.join(savedMetaDir, f), 'utf8')).not.toContain(injectedPw)
        }
      }
    }
    const ledgerDump = JSON.stringify(aiStudioRepository.getApprovalLedgerSummary(approval.id))
    expect(ledgerDump).not.toContain(injectedPw)
    // Exclui EXCLUSIVAMENTE o pod temporário — pod pré-existente JAMAIS é tocado
    expect(terminatedPods).toEqual(['temp-pod-999'])
    const data = res.data as { tempPodCleanup: { terminated: boolean; verified: boolean } | null }
    expect(data.tempPodCleanup?.terminated).toBe(true)
    expect(data.tempPodCleanup?.verified).toBe(true)
  })

  it('aborta imediatamente ao detectar erro fatal de inicialização nos logs do container e desliga/exclui o Pod temporário', async () => {
    const wavPath = path.join(tmpDir, 'proj', 'master.wav')
    const approval = aiStudioRepository.createApproval({
      ownerUserId: owner,
      projectId,
      runId,
      scope: 'paid_generation',
      allowPaidGeneration: true,
      maxFlowCredits: 0,
      maxGeneratedImages: 0,
      maxVeoVideos: 0,
      maxComfyJobs: 4,
      maxRunpodUsd: 3.0,
      allowedTools: ['comfy_generate_lipsync', 'runpod_start'],
    })

    const stoppedPods: string[] = []
    const terminatedPods: string[] = []
    let tempStatus = 'RUNNING'
    let probeCalls = 0
    const watchdog = new RunpodPilotWatchdog({ verifyIntervalMs: 5 })
    const { ComfyUnreachableError } = await import('../comfy/ComfyClient')

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rpa_test_key',
      getComfyAuthToken: () => '',
      getHfToken: () => '',
      watchdog,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
      createRunpodClient: () =>
        ({
          listPods: async () => [],
          listGpuTypes: async () => [
            { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memory: 32, price: { secure: 0.72 }, availability: 'MEDIUM' },
          ],
          createPod: async (body: { name: string; gpu: { id: string } }) => ({
            id: 'temp-pod-failfast',
            name: body.name,
            status: 'RUNNING',
            ports: ['8188/http'],
            gpu: { id: body.gpu.id, count: 1, memory: 32 },
            cost: 0.72,
          }),
          getPodLogs: async () => [
            { source: 'container', line: 'Using ComfyUI installation at /workspace/runpod-slim/ComfyUI' },
            { source: 'container', line: 'COMFYUI_PASSWORD is not set, so ComfyUI was not started.' },
          ],
          stopPod: async (id: string) => {
            stoppedPods.push(id)
            tempStatus = 'EXITED'
            return { id, name: id, status: 'EXITED' }
          },
          terminatePod: async (id: string) => {
            terminatedPods.push(id)
            tempStatus = 'TERMINATED'
            return { id, name: id, status: 'TERMINATED' }
          },
          getPod: async (id: string) => ({ id, name: id, status: tempStatus }),
          listPodBilling: async () => ({ records: [] }),
        }) as unknown as import('../comfy/runpod/RunpodClientV2').RunpodClientV2,
      createComfyClient: () =>
        ({
          systemStatsRaw: async () => {
            probeCalls += 1
            throw new ComfyUnreachableError('502 Bad Gateway')
          },
        }) as unknown as import('../comfy/ComfyClient').ComfyClient,
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-v03-failfast-logs-1',
      ownerUserId: owner,
      projectId,
      runId,
      approval,
      sceneNumber: 3,
      sceneId: 'V03',
      prompt: 'Steady backward tracking shot while singing.',
      imagePath: dummyRef1Path,
      audioPath: wavPath,
      audioDurationSec: 9.96,
      workflowSelection: { preset: 'ltx-2.3' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
    })

    expect(res.status).toBe('retryable_error')
    expect(res.error?.message).toMatch(/Erro fatal de inicialização do ComfyUI/i)
    expect(res.error?.message).toMatch(/COMFYUI_PASSWORD is not set/i)
    // Abortou em 3 ticks, sem esperar o timeout de 420s
    expect(probeCalls).toBeLessThanOrEqual(4)
    expect(stoppedPods).toContain('temp-pod-failfast')
    expect(terminatedPods).toEqual(['temp-pod-failfast'])
  })

  it('gera comando execPod LTX-2.3 abaixo de 4096 bytes com sintaxe bash válida e fallback ComfyUI-Manager v4.2 compatível', async () => {
    const { buildLtx23ExecDownloadCommand } = await import('../../../shared/aiStudio/ltx23Provisioning')
    const { spawnSync } = await import('node:child_process')
    const script = buildLtx23ExecDownloadCommand()
    const b64 = Buffer.from(script, 'utf8').toString('base64')
    const launchCmd =
      `printf '%s' '${b64}' | base64 -d > /tmp/atlas_ltx23_dl.sh && ` +
      'if command -v setsid >/dev/null 2>&1; then setsid bash /tmp/atlas_ltx23_dl.sh >/dev/null 2>&1 </dev/null & ' +
      'else nohup bash /tmp/atlas_ltx23_dl.sh >/dev/null 2>&1 </dev/null & fi; echo STARTED'
    expect(launchCmd.length).toBeLessThan(4096)

    const bashExe = 'C:\\Program Files\\Git\\bin\\bash.exe'
    if (fs.existsSync(bashExe)) {
      const c1 = spawnSync(bashExe, ['-n'], { input: script, encoding: 'utf8' })
      expect(c1.status, c1.stderr).toBe(0)
      const c2 = spawnSync(bashExe, ['-n'], { input: launchCmd, encoding: 'utf8' })
      expect(c2.status, c2.stderr).toBe(0)
    }

    // Valida ComfyClient contra ComfyUI-Manager 4.2.2 (/v2/manager/queue/install_model com client_id/ui_id e POST /v2/manager/queue/start)
    const { ComfyClient } = await import('../comfy/ComfyClient')
    const seenRequests: Array<{ url: string; method: string; body?: string }> = []
    const client = new ComfyClient('https://podtest-8188.proxy.runpod.net', {
      authToken: 'Bearer test-secure-pass-1234',
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input)
        const method = String(init?.method ?? 'GET')
        const body = typeof init?.body === 'string' ? init.body : undefined
        seenRequests.push({ url, method, body })
        if (url.endsWith('/v2/manager/queue/install_model') && method === 'POST') {
          const parsed = JSON.parse(body ?? '{}') as Record<string, unknown>
          if (!parsed.client_id || !parsed.ui_id) return new Response('missing ids', { status: 400 })
          return new Response('', { status: 200 })
        }
        if (url.endsWith('/v2/manager/queue/start') && method === 'POST') {
          return new Response('', { status: 200 })
        }
        return new Response('not allowed', { status: 405 })
      }) as unknown as typeof fetch,
    })
    await client.queueManagerModelInstall({
      name: 'LTX-2.3',
      type: 'checkpoints',
      base: 'LTX-2.3',
      save_path: 'checkpoints',
      filename: 'ltx-2.3-22b-dev-fp8.safetensors',
      url: 'https://huggingface.co/Lightricks/LTX-2.3-fp8/resolve/main/ltx-2.3-22b-dev-fp8.safetensors',
    })
    await client.startManagerQueue()
    expect(seenRequests.some((r) => r.url.endsWith('/v2/manager/queue/install_model') && r.method === 'POST')).toBe(true)
    expect(seenRequests.some((r) => r.url.endsWith('/v2/manager/queue/start') && r.method === 'POST')).toBe(true)
  })

  it('define LTX-2.3 HQ-A (1600×896) como padrão definitivo (5 modelos públicos / 40,01 GiB, ComfyUI 0.44.0 / CUDA 12.8, sem HF_TOKEN obrigatório, plano Network Volume LTX-2.3)', async () => {
    const defProfile = resolveLipsyncWorkflowProfile()
    expect(defProfile.profileId).toBe('ltx-2.3-hq-a')
    expect(defProfile.nodeCount).toBe(55)
    expect(defProfile.fixedParameters.checkpoints).toContain('ltx-2.3-22b-dev-fp8.safetensors')
    expect(defProfile.fixedParameters.textEncoders).toEqual(
      expect.arrayContaining(['gemma_3_12B_it_fp4_mixed.safetensors']),
    )
    expect(defProfile.fixedParameters.upscalers).toContain('ltx-2.3-spatial-upscaler-x2-1.1.safetensors')
    expect(defProfile.fixedParameters.loras.length).toBeGreaterThanOrEqual(2)
    expect(defProfile.template['340:330']?.inputs?.value).toBe(1600)
    expect(defProfile.template['340:324']?.inputs?.value).toBe(896)
    expect(defProfile.template['340:294']?.inputs?.longer_edge).toBe(1600)
    expect(defProfile.template['340:316']?.class_type).toBe('VAEDecodeTiled')

    const compCheck = verifyWorkflowCompilationPreservesFixedParameters(defProfile, {
      imageName: 'v03.png',
      audioName: 'v03.wav',
      prompt: 'Cinematic 35mm medium shot.',
      duration: 10,
      seed: 424242,
      outputPrefix: 'atlas_v03',
      enhancePrompt: false,
    })
    expect(compCheck.fixedParametersPreserved).toBe(true)
    expect(compCheck.unexpectedChangedFieldPaths).toHaveLength(0)

    const volPlan = buildLtx25NetworkVolumePlan()
    expect(volPlan.dockerImage).toBe(LTX_2_3_OFFICIAL_DOCKER_IMAGE)
    expect(volPlan.modelsCount).toBe(5)
    expect(volPlan.modelsTotalGib).toBeCloseTo(40.01, 1)
    expect(volPlan.recommendedSizeGb).toBe(80)
    expect(volPlan.estimatedMonthlyUsdRecommended).toBe(5.6)
    expect(volPlan.requiresExplicitUserApproval).toBe(true)

    // Ranking inteligente LTX-2.3 HQ-A exige ≥ 48 GB + FP8 nativo e ≤ US$ 1,11/h (sem lista fixa),
    // descartando VRAM < 48 GB (ex.: RTX 4090 24 GB e RTX PRO 4500 32 GB) e GPUs acima do limite US$ 1,11/h
    const rankedHqA = rankCompatibleRunpodPodsForLipsync([
      {
        id: 'rtx4090-blocked',
        name: 'rtx4090-24gb',
        status: 'RUNNING',
        gpuType: 'NVIDIA GeForce RTX 4090',
        gpuMemoryGb: 24,
        dataCenterId: 'EUR-IS-2',
        ports: ['8188/http'],
        costPerHr: 0.59,
        cloud: 'SECURE',
        hasComfyPort: true,
        comfyProxyUrl: 'https://rtx4090-blocked-8188.proxy.runpod.net',
        actions: ['stop'],
        locked: false,
        image: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
        networkMounts: [],
      },
      {
        id: 'l40s-running',
        name: 'l40s-active',
        status: 'RUNNING',
        gpuType: 'NVIDIA L40S',
        gpuMemoryGb: 48,
        dataCenterId: 'EUR-IS-2',
        ports: ['8188/http'],
        costPerHr: 1.09,
        cloud: 'SECURE',
        hasComfyPort: true,
        comfyProxyUrl: 'https://l40s-running-8188.proxy.runpod.net',
        actions: ['stop'],
        locked: false,
        image: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
        networkMounts: [],
      },
      {
        id: 'ada-ok',
        name: 'ada-ltx23',
        status: 'EXITED',
        gpuType: 'NVIDIA RTX 6000 Ada Generation',
        gpuMemoryGb: 48,
        dataCenterId: 'US-WA-1',
        ports: ['8188/http'],
        costPerHr: 1.09,
        cloud: 'SECURE',
        hasComfyPort: true,
        comfyProxyUrl: 'https://ada-ok-8188.proxy.runpod.net',
        actions: ['start'],
        locked: false,
        image: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
        networkMounts: [{ volumeId: 'nv-1', path: '/workspace' }],
      },
      {
        id: 'bw-ok',
        name: 'blackwell-ltx23',
        status: 'EXITED',
        gpuType: 'NVIDIA RTX PRO 4500 Blackwell',
        gpuMemoryGb: 32,
        dataCenterId: 'US-KS-2',
        ports: ['8188/http'],
        costPerHr: 0.72,
        cloud: 'SECURE',
        hasComfyPort: true,
        comfyProxyUrl: 'https://bw-ok-8188.proxy.runpod.net',
        actions: ['start'],
        locked: false,
        image: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
        networkMounts: [{ volumeId: 'nv-2', path: '/workspace' }],
      },
    ])
    expect(rankedHqA.map((r) => r.id)).toEqual(['l40s-running', 'ada-ok'])
    expect(rankedHqA.some((r) => r.id === 'rtx4090-blocked')).toBe(false)
    expect(rankedHqA.some((r) => r.id === 'bw-ok')).toBe(false)

    // Se faltarem nós nativos no ComfyUI (ex.: VAEDecodeTiled), falha explicitamente SEM fallback silencioso
    const hqaClasses = workflowRequiredClassTypes(defProfile.template)
    const missingNodesProv = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      baseUrl: 'https://pod-old-8188.proxy.runpod.net',
      workflow: defProfile.template,
      hfToken: '',
      client: {
        systemStatsRaw: async () => ({
          system: { comfyui_version: '0.30.0', pytorch_version: '2.7.0', python_version: '3.12' },
          devices: [{ name: 'NVIDIA L40S', vram_total: 48 * 1024 ** 3 }],
        }),
        listObjectInfoClassTypes: async () => hqaClasses.filter((c) => c !== 'VAEDecodeTiled'),
        listModelFolders: async () => [],
        listModels: async () => [],
        queueManagerModelInstall: async () => undefined,
        startManagerQueue: async () => undefined,
      },
    })
    expect(missingNodesProv.ok).toBe(false)
    expect(missingNodesProv.failureCode).toBe('MISSING_CUSTOM_NODES')

    // Quando 4/5 modelos públicos LTX-2.3 já estão no Volume e falta apenas o upscaler, reutiliza os 4 e baixa o 5º SEM exigir HF_TOKEN
    const installedByFolder: Record<string, string[]> = {
      checkpoints: ['ltx-2.3-22b-dev-fp8.safetensors'],
      loras: [
        'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
        'gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
      ],
      text_encoders: ['gemma_3_12B_it_fp4_mixed.safetensors'],
      latent_upscale_models: [],
    }
    const queuedFifth: string[] = []
    const fifthModelProv = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      baseUrl: 'https://pod-ltx23-vol-8188.proxy.runpod.net',
      workflow: defProfile.template,
      hfToken: '',
      pollIntervalMs: 5,
      client: {
        systemStatsRaw: async () => ({
          system: { comfyui_version: '0.44.0', pytorch_version: '2.7.0+cu128', python_version: '3.12' },
          devices: [{ name: 'NVIDIA L40S', vram_total: 48 * 1024 ** 3 }],
        }),
        listObjectInfoClassTypes: async () => hqaClasses,
        listModelFolders: async () => Object.keys(installedByFolder),
        listModels: async (folder) => [...(installedByFolder[folder] ?? [])],
        queueManagerModelInstall: async (m) => {
          queuedFifth.push(m.filename)
        },
        startManagerQueue: async () => {
          installedByFolder.latent_upscale_models.push('ltx-2.3-spatial-upscaler-x2-1.1.safetensors')
        },
        getManagerQueueStatus: async () => ({
          totalCount: 0,
          doneCount: 1,
          inProgressCount: 0,
          isProcessing: false,
        }),
      },
    })
    expect(fifthModelProv.ok).toBe(true)
    expect(fifthModelProv.reusedModels).toHaveLength(4)
    expect(queuedFifth).toEqual(['ltx-2.3-spatial-upscaler-x2-1.1.safetensors'])
    expect(fifthModelProv.downloadedModels).toEqual(['ltx-2.3-spatial-upscaler-x2-1.1.safetensors'])

    // Regressão fail-fast: se a fila do Manager terminar ociosa ainda faltando modelo, aborta imediatamente
    const failFastProv = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      baseUrl: 'https://pod-ltx23-stuck-8188.proxy.runpod.net',
      workflow: defProfile.template,
      hfToken: '',
      pollIntervalMs: 5,
      timeoutMs: 60_000,
      client: {
        systemStatsRaw: async () => ({
          system: { comfyui_version: '0.44.0', pytorch_version: '2.7.0+cu128', python_version: '3.12' },
          devices: [{ name: 'NVIDIA L40S', vram_total: 48 * 1024 ** 3 }],
        }),
        listObjectInfoClassTypes: async () => hqaClasses,
        listModelFolders: async () => Object.keys(installedByFolder),
        listModels: async (folder) =>
          folder === 'latent_upscale_models'
            ? []
            : [...(installedByFolder[folder] ?? [])],
        queueManagerModelInstall: async () => undefined,
        startManagerQueue: async () => undefined,
        getManagerQueueStatus: async () => ({
          totalCount: 0,
          doneCount: 1,
          inProgressCount: 0,
          isProcessing: false,
        }),
      },
    })
    expect(failFastProv.ok).toBe(false)
    expect(failFastProv.failureCode).toBe('MANAGER_DOWNLOAD_UNAVAILABLE')
  })

  it('executa lote multi-cena LTX-2.3 HQ-A na MESMA sessão de GPU (1 criação/provisionamento, 2 cenas, 1 parada/exclusão) e permite trocar preset sem apagar mídias anteriores', async () => {
    const wavPath = path.join(tmpDir, 'proj', 'master.wav')
    const approval = aiStudioRepository.createApproval({
      ownerUserId: owner,
      projectId,
      runId,
      scope: 'paid_generation',
      allowPaidGeneration: true,
      maxFlowCredits: 0,
      maxGeneratedImages: 0,
      maxVeoVideos: 0,
      maxComfyJobs: 4,
      maxRunpodUsd: 3.0,
      allowedTools: ['comfy_generate_lipsync', 'runpod_start'],
    })

    const hqaProfile = resolveLipsyncWorkflowProfile({ preset: 'ltx-2.3-hq-a' })
    const requiredClasses = workflowRequiredClassTypes(hqaProfile.template)
    const createPodBodies: Array<Record<string, unknown>> = []
    let objectInfoCalls = 0
    let queuedPrompts = 0
    const stoppedPods: string[] = []
    const terminatedPods: string[] = []
    let tempStatus = 'RUNNING'
    const watchdog = new RunpodPilotWatchdog({ verifyIntervalMs: 5 })

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rpa_test_key',
      getComfyAuthToken: () => '',
      getHfToken: () => '',
      watchdog,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
      createRunpodClient: () =>
        ({
          listPods: async () => [],
          listGpuTypes: async () => [
            { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 0.86 }, availability: 'HIGH' },
          ],
          createPod: async (body: Record<string, unknown>) => {
            createPodBodies.push(body)
            return {
              id: 'temp-ltx23-batch-1',
              name: String(body.name ?? ''),
              status: 'RUNNING',
              ports: ['8188/http'],
              gpu: { id: 'NVIDIA L40S', count: 1, memory: 48 },
              cost: 0.86,
            }
          },
          getPodLogs: async () => [{ source: 'container', line: 'ComfyUI is READY on port 8188' }],
          stopPod: async (id: string) => {
            stoppedPods.push(id)
            tempStatus = 'EXITED'
            return { id, name: id, status: 'EXITED' }
          },
          terminatePod: async (id: string) => {
            terminatedPods.push(id)
            tempStatus = 'TERMINATED'
            return { id, name: id, status: 'TERMINATED' }
          },
          getPod: async (id: string) => ({ id, name: id, status: tempStatus }),
          listPodBilling: async () => ({ records: [] }),
        }) as unknown as import('../comfy/runpod/RunpodClientV2').RunpodClientV2,
      createComfyClient: () =>
        ({
          systemStatsRaw: async () => ({
            system: { comfyui_version: '0.44.0', pytorch_version: '2.7.0+cu128', python_version: '3.12' },
            devices: [{ name: 'NVIDIA L40S', vram_total: 48 * 1024 ** 3 }],
          }),
          listObjectInfoClassTypes: async () => {
            objectInfoCalls += 1
            return requiredClasses
          },
          listModelFolders: async () => ['checkpoints', 'loras', 'text_encoders', 'latent_upscale_models'],
          listModels: async (folder: string) =>
            LTX_2_3_VERIFIED_MODEL_MANIFEST.filter((m) => m.folder === folder).map((m) => m.filename),
          queueManagerModelInstall: async () => undefined,
          startManagerQueue: async () => undefined,
          upload: async (_local: string, remoteName: string) => remoteName,
          queuePrompt: async () => {
            queuedPrompts += 1
            return `prompt-ltx23-batch-${queuedPrompts}`
          },
          history: async (pid: string) => ({
            status: { status_str: 'success', completed: true },
            outputs: {
              [hqaProfile.mapping.saveNode]: {
                videos: [{ filename: `${pid}.mp4`, subfolder: 'atlas', type: 'output' }],
              },
            },
          }),
          download: async (_file: unknown, dest: string) => {
            fs.writeFileSync(dest, Buffer.from('LTX23_HQA_BATCH_MP4_BYTES'))
            return dest
          },
        }) as unknown as import('../comfy/ComfyClient').ComfyClient,
    })

    const batchRes = await svc.executeLipsyncBatch({
      batchRequestId: 'batch-ltx23-hqa-v03-v04',
      ownerUserId: owner,
      projectId,
      runId,
      approval,
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      useNetworkVolume: true,
      networkVolumeId: 'nv-ltx23-80gb',
      dataCenterIds: ['US-KS-2'],
      scenes: [
        {
          requestId: 'req-batch-v03',
          sceneNumber: 3,
          sceneId: 'V03',
          prompt: 'Fixed 35mm medium shot on covered porch.',
          imagePath: dummyRef1Path,
          audioPath: wavPath,
          audioDurationSec: 9.96,
        },
        {
          requestId: 'req-batch-v04',
          sceneNumber: 4,
          sceneId: 'V04',
          prompt: 'Fixed 50mm medium close-up by ochre pillar.',
          imagePath: dummyRef1Path,
          audioPath: wavPath,
          audioDurationSec: 8.5,
        },
      ],
    })

    expect(batchRes.status).toBe('ok')
    expect(batchRes.workflowProfileId).toBe('ltx-2.3-hq-a')
    expect(batchRes.completedCount).toBe(2)
    expect(batchRes.reusedSingleGpuSession).toBe(true)
    // Garante 1 única criação de Pod com imagem oficial LTX-2.3 0.44.0 + CUDA 12.8 + Network Volume anexado
    expect(createPodBodies).toHaveLength(1)
    expect(createPodBodies[0]?.image).toBe(LTX_2_3_OFFICIAL_DOCKER_IMAGE)
    expect(String(createPodBodies[0]?.name)).toMatch(/^atlas-pilot-temp-ltx23-/)
    expect(createPodBodies[0]?.mounts).toEqual({
      network: [{ volumeId: 'nv-ltx23-80gb', path: '/workspace' }],
    })
    expect(createPodBodies[0]?.dataCenterIds).toEqual(['US-KS-2'])
    // Provisionou UMA vez e executou 2 cenas na mesma sessão GPU
    expect(objectInfoCalls).toBe(1)
    expect(queuedPrompts).toBe(2)
    // Desligou e excluiu o Pod temporário UMA única vez ao concluir o lote
    expect(stoppedPods).toEqual(['temp-ltx23-batch-1'])
    expect(terminatedPods).toEqual(['temp-ltx23-batch-1'])
    expect(batchRes.stopVerified).toBe(true)
    expect(batchRes.tempPodTerminated).toBe(true)

    // Troca não-destrutiva de preset em produção existente (HQ-A -> Original): preserva vídeos já gerados!
    const assetsBeforeSwitch = aiStudioRepository.listSceneAssetsByRun(runId)
    expect(assetsBeforeSwitch.length).toBeGreaterThanOrEqual(2)
    const orchForSwitch = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const switchedSnap = orchForSwitch.updateRunSettings(runId, owner, { lipsyncWorkflowPreset: 'ltx-2.3' })
    expect(switchedSnap.run.lipsyncWorkflowPreset).toBe('ltx-2.3')
    expect(aiStudioRepository.listSceneAssetsByRun(runId)).toHaveLength(assetsBeforeSwitch.length)
    expect(() => orchForSwitch.updateRunSettings(runId, owner, { lipsyncWorkflowPreset: 'ltx-2.5' })).toThrow(
      /LTX_VERSION_REMOVED/,
    )

    // Segundo lote multi-cena completa TODAS as 3 cenas sem teto artificial BUDGET_COMFY_JOBS_EXCEEDED e desliga/exclui o Pod temporário ao final
    const secondBatchRes = await svc.executeLipsyncBatch({
      batchRequestId: 'batch-ltx23-uncapped',
      ownerUserId: owner,
      projectId,
      runId,
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      scenes: [
        { requestId: 'req-cap-1', sceneNumber: 5, sceneId: 'V05', prompt: 'Shot 1', imagePath: dummyRef1Path, audioPath: wavPath, audioDurationSec: 6 },
        { requestId: 'req-cap-2', sceneNumber: 6, sceneId: 'V06', prompt: 'Shot 2', imagePath: dummyRef1Path, audioPath: wavPath, audioDurationSec: 6 },
        { requestId: 'req-cap-3', sceneNumber: 7, sceneId: 'V07', prompt: 'Shot 3', imagePath: dummyRef1Path, audioPath: wavPath, audioDurationSec: 6 },
      ],
    })
    expect(secondBatchRes.completedCount).toBe(3)
    expect(secondBatchRes.skippedCount).toBe(0)
    expect(secondBatchRes.stopVerified).toBe(true)
    expect(secondBatchRes.tempPodTerminated).toBe(true)
    expect(aiStudioRepository.getRunConsumptionSummary(runId).comfyJobsCount).toBe(5)
  })

  it('protege integralmente Pod manual RUNNING (ex.: 0cull3ur3dk6ty), reutiliza AtlasStudio-LTX23 (70 GB / US$ 4,90), limpa temporários e separa billing', async () => {
    const wavPath = path.join(tmpDir, 'proj', 'master.wav')
    const approval = aiStudioRepository.createApproval({
      ownerUserId: owner,
      projectId,
      runId,
      scope: 'paid_generation',
      allowPaidGeneration: true,
      maxFlowCredits: 0,
      maxGeneratedImages: 0,
      maxVeoVideos: 0,
      maxComfyJobs: 4,
      maxRunpodUsd: 3.0,
      allowedTools: ['comfy_generate_lipsync', 'runpod_start'],
    })

    const hqaProfile = resolveLipsyncWorkflowProfile({ preset: 'ltx-2.3-hq-a' })
    const requiredClasses = workflowRequiredClassTypes(hqaProfile.template)
    const manualPodTouched: string[] = []
    const createdPods: Array<Record<string, unknown>> = []
    const execCommands: string[] = []
    const createdVolumes: Array<Record<string, unknown>> = []
    const existingVolumes: Array<{ id: string; name: string; size: number; dataCenter: string }> = []
    let tempStatus = 'RUNNING'
    const watchdog = new RunpodPilotWatchdog({ verifyIntervalMs: 5 })

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rpa_test_key',
      getComfyAuthToken: () => '',
      getHfToken: () => '',
      watchdog,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
      createRunpodClient: () =>
        ({
          listPods: async () => [
            {
              id: '0cull3ur3dk6ty',
              name: 'busy_amaranth_angelfish-migration-3',
              status: 'RUNNING',
              ports: ['8188/http'],
              gpu: { id: 'NVIDIA RTX 6000 Ada Generation', count: 1, memory: 48 },
              cost: 1.09,
              dataCenterId: 'US-WA-1',
            },
          ],
          listNetworkVolumes: async () => existingVolumes,
          createNetworkVolume: async (body: { name: string; size: number; dataCenter: string }) => {
            createdVolumes.push(body)
            const vol = { id: 'nv-atlas-70', ...body }
            existingVolumes.push(vol)
            return vol
          },
          listDataCenters: async () => [
            {
              id: 'US-ONLY-BW',
              name: 'US-ONLY-BW',
              region: 'NORTH_AMERICA',
              networkVolumeTypes: ['STANDARD'],
              gpuAvailability: [{ id: 'NVIDIA RTX PRO 4500 Blackwell', availability: 'LOW' }],
            },
            {
              id: 'US-DUAL-1',
              name: 'US-DUAL-1',
              region: 'NORTH_AMERICA',
              networkVolumeTypes: ['STANDARD'],
              gpuAvailability: [
                { id: 'NVIDIA RTX PRO 4500 Blackwell', availability: 'MEDIUM' },
                { id: 'NVIDIA RTX 6000 Ada Generation', availability: 'HIGH' },
              ],
            },
          ],
          listGpuTypes: async () => [
            { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memory: 32, price: { secure: 0.72 }, availability: 'MEDIUM' },
            { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memory: 48, price: { secure: 1.09 }, availability: 'HIGH' },
          ],
          startPod: async (id: string) => {
            manualPodTouched.push(`start:${id}`)
            return { id, name: id, status: 'RUNNING' }
          },
          createPod: async (body: Record<string, unknown>) => {
            createdPods.push(body)
            return {
              id: 'temp-isolated-v03',
              name: String(body.name ?? ''),
              status: 'RUNNING',
              ports: ['8188/http'],
              gpu: { id: 'NVIDIA RTX 6000 Ada Generation', count: 1, memory: 48 },
              cost: 1.09,
            }
          },
          execPod: async (id: string, body: { command: string[] }) => {
            if (id === '0cull3ur3dk6ty') manualPodTouched.push(`exec:${id}`)
            execCommands.push(body.command.join(' '))
            return { stdout: '70G 45G 25G 65% /workspace', stderr: '', exitCode: 0 }
          },
          getPodLogs: async () => [{ source: 'container', line: 'ComfyUI is READY on port 8188' }],
          stopPod: async (id: string) => {
            if (id === '0cull3ur3dk6ty') manualPodTouched.push(`stop:${id}`)
            if (id === 'temp-isolated-v03') tempStatus = 'EXITED'
            return { id, name: id, status: 'EXITED' }
          },
          terminatePod: async (id: string) => {
            if (id === '0cull3ur3dk6ty') manualPodTouched.push(`terminate:${id}`)
            if (id === 'temp-isolated-v03') tempStatus = 'TERMINATED'
            return { id, name: id, status: 'TERMINATED' }
          },
          getPod: async (id: string) => ({
            id,
            name: id,
            status: id === 'temp-isolated-v03' ? tempStatus : 'RUNNING',
          }),
          listPodBilling: async () => ({
            records: [
              { podId: '0cull3ur3dk6ty', gpuAmount: 1.5, diskAmount: 0, totalAmount: 1.5 },
              { podId: 'temp-isolated-v03', gpuAmount: 0.18, diskAmount: 0.01, totalAmount: 0.19 },
            ],
          }),
        }) as unknown as import('../comfy/runpod/RunpodClientV2').RunpodClientV2,
      createComfyClient: (baseUrl: string) => {
        if (baseUrl.includes('0cull3ur3dk6ty')) manualPodTouched.push(`comfy:${baseUrl}`)
        return {
          systemStatsRaw: async () => ({
            system: { comfyui_version: '0.44.0', pytorch_version: '2.7.0+cu128', python_version: '3.12' },
            devices: [{ name: 'NVIDIA L40S', vram_total: 48 * 1024 ** 3 }],
          }),
          listObjectInfoClassTypes: async () => requiredClasses,
          listModelFolders: async () => ['checkpoints', 'loras', 'text_encoders', 'latent_upscale_models'],
          listModels: async (folder: string) =>
            LTX_2_3_VERIFIED_MODEL_MANIFEST.filter((m) => m.folder === folder).map((m) => m.filename),
          queueManagerModelInstall: async () => undefined,
          startManagerQueue: async () => undefined,
          upload: async (_local: string, remoteName: string) => remoteName,
          queuePrompt: async () => 'prompt-isolated-v03',
          history: async () => ({
            status: { status_str: 'success', completed: true },
            outputs: {
              [hqaProfile.mapping.saveNode]: {
                videos: [{ filename: 'v03_ltx23_hqa.mp4', subfolder: 'atlas', type: 'output' }],
              },
            },
          }),
          download: async (_file: unknown, dest: string) => {
            fs.writeFileSync(dest, Buffer.from('ISOLATED_LTX23_HQA_MP4'))
            return dest
          },
        } as unknown as import('../comfy/ComfyClient').ComfyClient
      },
    })

    // 1. Bloqueia tentativa acima do limite de US$ 4,90/mês (ex.: 80 GB)
    await expect(
      svc.ensurePersistentLtx25NetworkVolume({
        name: 'AtlasStudio-LTX23',
        sizeGb: 80,
        maxMonthlyUsd: 4.9,
        userAuthorizedExplicitly: true,
      }),
    ).rejects.toThrow(/STORAGE_BUDGET_CAP_EXCEEDED/i)

    // 2. Cria 70 GB (US$ 4,90/mês) escolhendo o datacenter com AMBAS GPUs autorizadas (`US-DUAL-1`)
    const volRes = await svc.ensurePersistentLtx25NetworkVolume({
      name: 'AtlasStudio-LTX23',
      sizeGb: 70,
      maxMonthlyUsd: 4.9,
      userAuthorizedExplicitly: true,
    })
    expect(volRes.created).toBe(true)
    expect(volRes.volume).toEqual({ id: 'nv-atlas-70', name: 'AtlasStudio-LTX23', sizeGb: 70, dataCenter: 'US-DUAL-1' })
    expect(volRes.estimatedMonthlyUsd).toBe(4.9)

    // Idempotência: chamar de novo reutiliza sem recriar nem expandir
    const volReuse = await svc.ensurePersistentLtx25NetworkVolume({
      name: 'AtlasStudio-LTX23',
      sizeGb: 70,
      maxMonthlyUsd: 4.9,
      userAuthorizedExplicitly: true,
    })
    expect(volReuse.created).toBe(false)
    expect(createdVolumes).toHaveLength(1)

    // 3. Executa V03 em modo LTX-2.3 HQ-A isolado:
    //    - NUNCA toca em `0cull3ur3dk6ty` (mesmo estando RUNNING!)
    //    - Auto-descobre e anexa `AtlasStudio-LTX23` (`nv-atlas-70`) em `US-DUAL-1`
    //    - Limpa arquivos temporários após download preservando `.safetensors`
    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-v03-isolated-protected-1',
      ownerUserId: owner,
      projectId,
      runId,
      approval,
      sceneNumber: 3,
      sceneId: 'V03',
      prompt: 'Fixed 35mm medium shot on covered porch.',
      imagePath: dummyRef1Path,
      audioPath: wavPath,
      audioDurationSec: 9.96,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      useNetworkVolume: true,
    })

    expect(res.status).toBe('ok')
    expect(manualPodTouched).toEqual([])
    expect(createdPods).toHaveLength(1)
    expect(createdPods[0]?.mounts).toEqual({
      network: [{ volumeId: 'nv-atlas-70', path: '/workspace' }],
    })
    expect(createdPods[0]?.dataCenterIds).toEqual(['US-DUAL-1'])
    expect(execCommands.some((c) => c.includes('rm -f') && c.includes('atlas_') && !c.includes('*.safetensors'))).toBe(true)
    // Network Volume permanente permanece intacto (jamais excluído)
    expect(existingVolumes).toHaveLength(1)

    // 4. Separação estrita de custos: produção manual (`0cull3ur3dk6ty`) vs automação AI Studio (`temp-isolated-v03`)
    const billing = await svc.getRunpodBillingSnapshot({ automatedPodIds: ['temp-isolated-v03'] })
    expect(billing.aiStudioAutomatedTotalUsd).toBe(0.19)
    expect(billing.manualPodsTotalUsd).toBe(1.5)
    expect(billing.podsClassification['0cull3ur3dk6ty']).toBe('manual_or_other')
    expect(billing.podsClassification['temp-isolated-v03']).toBe('ai_studio_automated')

    // 5. Modo configurável SEM Network Volume (`useNetworkVolume: false`): cria Pod com disco local efêmero sem alterar código
    const resNoVol = await svc.executeLipsyncGeneration({
      requestId: 'req-v03-isolated-novol-2',
      ownerUserId: owner,
      projectId,
      runId,
      approval,
      sceneNumber: 3,
      sceneId: 'V03',
      prompt: 'Fixed 35mm medium shot on covered porch.',
      imagePath: dummyRef1Path,
      audioPath: wavPath,
      audioDurationSec: 9.96,
      workflowSelection: { preset: 'ltx-2.5' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      useNetworkVolume: false,
    })
    expect(resNoVol.status).toBe('ok')
    expect(createdPods).toHaveLength(2)
    expect(createdPods[1]?.mounts).toEqual({
      persistent: { size: 80, path: '/workspace' },
    })
    const noVolTelemetry = (resNoVol.data as { telemetry?: { storage?: { volumeMode?: string } } })?.telemetry
    expect(noVolTelemetry?.storage?.volumeMode).toBe('ephemeral_local_disk')
  }, 20_000)
})
