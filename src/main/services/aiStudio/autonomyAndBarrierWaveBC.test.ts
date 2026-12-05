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
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { ComfyMultiProjectQueueCoordinator } from './ComfyMultiProjectQueueCoordinator'
import { FlowGlobalQueueWatchdogService } from './FlowGlobalQueueWatchdogService'
import { defaultAiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import { resolveAtlasInstanceIsolation } from '../flow/flowInstanceIsolation'
import {
  applyGlobalImageRealismPolicy,
  detectJustifiedNaturalPhenomena,
} from '../../../shared/aiStudio/photographicRealismPolicy'
import { evaluateProductionStoryboardPhaseState } from '../../../shared/aiStudio/storyboardPhaseMachine'

const OWNER = 'user-wave-bc'

describe('Waves B & C — Autonomia, Barreira Fail-Closed, Watchdog, Reopen e Realismo PT/EN', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-wave-bc-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  })

  it('ATLAS-QA-009: reopenRun() NÃO dispara gerações autônomas ao chamar advanceAutonomousPipeline()', async () => {
    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const created = await orchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'Reopen Guard Test',
      autonomyLevel: 'autonomous_bounded',
    })

    orchestrator.finalizeRun(created.run.id, OWNER)
    orchestrator.reopenRun(created.run.id, OWNER)

    const res = await orchestrator.advanceAutonomousPipeline(created.run.id, OWNER, 'test_after_reopen')
    expect(res.action).toBe('paused')
  })

  it('ATLAS-QA-009: finalizeRun libera reservas locais sem providerJobId no cost_ledger', async () => {
    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const created = await orchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'Finalize Ledger Release',
    })

    aiStudioRepository.reserveCostLedgerEntry({
      requestId: 'req-unused-comfy-1',
      ownerUserId: OWNER,
      projectId: created.project.id,
      runId: created.run.id,
      approvalId: 'app-1',
      toolName: 'comfy_generate_lipsync',
      sceneNumber: 2,
      isMock: false,
      reservedCredits: 0,
      reservedUsd: 0.25,
    })

    orchestrator.finalizeRun(created.run.id, OWNER)
    const entry = aiStudioRepository.getCostLedgerByRequestId('req-unused-comfy-1')
    expect(entry?.status).toBe('released')
    expect(entry?.actualUsd).toBe(0)
  })

  it('ATLAS-QA-007: ComfyMultiProjectQueueCoordinator falha fechado (fail-closed) se canProvisionForRun lançar exceção', async () => {
    let executed = false
    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: {
        executeLipsyncBatch: async () => {
          executed = true
          throw new Error('não deveria executar')
        },
        teardownRetainedSession: async () => ({
          stopReport: null,
          tempPodCleanup: null,
          runpodBillingSnapshot: null,
        }),
      },
      callbacks: {
        canProvisionForRun: () => {
          throw new Error('DB read error simulado')
        },
      },
    })

    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      comfyCoordinator: coordinator,
    })
    const created = await orchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'Fail Closed Gate',
      autonomyLevel: 'autonomous_bounded',
    })

    const img = path.join(tempRoot, 'v01.png')
    const wav = path.join(tempRoot, 'v01.wav')
    fs.writeFileSync(img, 'dummy')
    fs.writeFileSync(wav, 'dummy')

    coordinator.enqueueProjectBatch({
      ownerUserId: OWNER,
      projectId: created.project.id,
      runId: created.run.id,
      projectName: 'Fail Closed Gate',
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      autonomousApproval: true,
      scenes: [
        {
          requestId: 'r-fc-1',
          sceneNumber: 1,
          sceneId: 'V01',
          prompt: 'Singer',
          imagePath: img,
          audioPath: wav,
          audioDurationSec: 5,
        },
      ],
    })

    await new Promise((r) => setTimeout(r, 80))
    expect(executed).toBe(false)
    expect(coordinator.isRunning()).toBe(false)
  })

  it('ATLAS-QA-008: Watchdog preserva fail-closed job com ledger uncertain_needs_reconciliation mesmo SEM providerJobId', async () => {
    const orchestrator = new AiStudioProductionOrchestrator({ executor: new AtlasToolsExecutor() })
    const created = await orchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'Uncertain Without ProviderJobId',
      autonomyLevel: 'autonomous_bounded',
    })
    aiStudioRepository.updateRunStatus(created.run.id, {
      status: 'producing',
      productionState: 'generating',
    })

    const reqId = 'req-uncertain-no-id'
    aiStudioRepository.reserveCostLedgerEntry({
      requestId: reqId,
      ownerUserId: OWNER,
      projectId: created.project.id,
      runId: created.run.id,
      approvalId: 'app-u1',
      toolName: 'flow_generate_broll',
      sceneNumber: 3,
      isMock: false,
      reservedCredits: 10,
      reservedUsd: 0,
    })
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: reqId,
      status: 'uncertain_needs_reconciliation',
      providerJobId: null,
      errorCode: 'HTTP_TIMEOUT_AFTER_SUBMIT',
    })

    const job = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId: reqId,
      ownerUserId: OWNER,
      projectId: created.project.id,
      runId: created.run.id,
      toolName: 'flow_generate_broll',
      sceneNumber: 3,
      initialStageLabel: 'Enviando',
    })
    await defaultAiStudioAsyncJobManager.recordCheckpoint({
      jobId: job.jobId,
      status: 'interrupted_recoverable',
      progressPercent: 10,
      stageLabel: 'Interrompido após envio',
      checkpoint: 'crash_after_submit',
    })

    const watchdog = new FlowGlobalQueueWatchdogService()
    const report = await watchdog.runSweep({ provider: null })

    expect(
      report.actions.some(
        (a) => a.kind === 'uncertain_job_preserved_fail_closed' && a.jobId === job.jobId && a.safeToResubmit === false,
      ),
    ).toBe(true)
    expect(report.actions.some((a) => a.kind === 'orphan_local_job_released' && a.jobId === job.jobId)).toBe(false)
  })

  it('ATLAS-QA-010: resolveAtlasInstanceIsolation respeita ATLAS_ALLOW_BOOT_QUEUE_RESTORE=1 em tempWorkspace', () => {
    const profile = resolveAtlasInstanceIsolation(
      {
        ATLAS_WORKSPACE_ROOT: 'C:\\Temp\\atlas-smoke-custom',
        ATLAS_ALLOW_BOOT_QUEUE_RESTORE: '1',
      },
      { userDataPath: 'C:\\Temp\\atlas-smoke-custom' },
    )
    expect(profile.mode).toBe('isolated_test')
    expect(profile.allowLiveFlowPilotAutoStart).toBe(false)
    expect(profile.allowBootQueueAutoRestore).toBe(true)

    const blocked = resolveAtlasInstanceIsolation(
      {
        ATLAS_WORKSPACE_ROOT: 'C:\\Temp\\atlas-smoke-custom',
        ATLAS_ALLOW_BOOT_QUEUE_RESTORE: '1',
        ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS: '1',
      },
      { userDataPath: 'C:\\Temp\\atlas-smoke-custom' },
    )
    expect(blocked.allowBootQueueAutoRestore).toBe(false)
  })

  it('ATLAS-QA-011: photographicRealismPolicy não confunde preposição portuguesa "no" com negação inglesa', () => {
    const snow = detectJustifiedNaturalPhenomena({
      artisticContext: 'Cena externa no inverno com neve caindo suavemente na montanha',
    })
    expect(snow).toContain('winter_snow')

    const stage = detectJustifiedNaturalPhenomena({
      artisticContext: 'Show ao vivo no palco com fumaça de palco discreta sob holofotes',
    })
    expect(stage).toContain('explicit_stage_smoke')

    const sanitizedPt = applyGlobalImageRealismPolicy({
      prompt: 'Cantor no estúdio com partículas flutuantes e poeira iluminada no ar.',
      artisticContext: 'Estúdio limpo',
    })
    expect(sanitizedPt.strippedExpressions.length).toBeGreaterThan(0)
    expect(sanitizedPt.prompt.toLowerCase()).not.toContain('partículas flutuantes')

    // Negação inglesa real continua protegida
    const negatedEn = detectJustifiedNaturalPhenomena({
      prompt: 'Clean bright room with no fog, no snow and no smoke.',
    })
    expect(negatedEn).toEqual([])
  })

  it('ATLAS-QA-007: storyboardPhaseMachine respeita isImageDecodable em videos.*.prepared e bloqueia videoDispatchAllowed em completed', () => {
    const badPath = path.join(tempRoot, 'corrupt.png')
    fs.writeFileSync(badPath, Buffer.alloc(1024, 0))
    const state = evaluateProductionStoryboardPhaseState({
      run: {
        id: 'r-phase',
        status: 'completed',
        productionState: 'exported',
        lastCheckpointStep: 'manually_finalized',
      },
      scenes: [
        {
          sceneNumber: 1,
          sceneKind: 'broll',
          requiresLipsync: false,
          attributes: { sceneId: 'B01' },
        },
      ],
      assets: [
        {
          id: 'a1',
          sceneNumber: 1,
          assetRole: 'frame_image',
          version: 1,
          localPath: badPath,
          approvalStatus: 'approved',
        },
      ],
      fileExists: (p) => Boolean(p) && fs.existsSync(p),
      getFileSize: (p) => (p && fs.existsSync(p) ? fs.statSync(p).size : 0),
      isImageDecodable: () => false,
    })
    expect(state.videos.flow.prepared).toBe(0)
    expect(state.videoDispatchAllowed).toBe(false)
    expect(state.barrier.satisfied).toBe(false)
  })
})
