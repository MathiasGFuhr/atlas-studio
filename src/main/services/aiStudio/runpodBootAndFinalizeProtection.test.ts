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
import { resolveAtlasInstanceIsolation } from '../flow/flowInstanceIsolation'
import type { RunpodClientV2, RunpodV2Pod } from '../comfy/runpod/RunpodClientV2'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import {
  ComfyLipsyncExecutionService,
  type ComfyLipsyncBatchResult,
  type ExecuteLipsyncBatchInput,
} from './ComfyLipsyncExecutionService'
import {
  ComfyMultiProjectQueueCoordinator,
  type ComfyBatchRunnerLike,
} from './ComfyMultiProjectQueueCoordinator'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'
import { RunpodGpuTelemetryStore } from './RunpodGpuTelemetryStore'
import { RunpodPilotWatchdog } from './RunpodPilotWatchdog'
import { RunpodProductionBindingStore } from './RunpodProductionBindingStore'
import { RunpodTempPodRegistry } from './RunpodTempPodRegistry'

const OWNER = 'user-boot-finalize-guard'

function makeDummyScene(sceneNumber: number, sceneId: string, dir: string) {
  const img = path.join(dir, `${sceneId}.png`)
  const aud = path.join(dir, `${sceneId}.wav`)
  fs.writeFileSync(img, 'PNG-DUMMY')
  fs.writeFileSync(aud, 'WAV-DUMMY')
  return {
    requestId: `req-${sceneId}`,
    sceneNumber,
    sceneId,
    prompt: `Cinematic performance ${sceneId}`,
    imagePath: img,
    audioPath: aud,
    audioDurationSec: 5,
  }
}

function makeOkBatchResult(input: ExecuteLipsyncBatchInput): ComfyLipsyncBatchResult {
  return {
    status: 'ok',
    batchRequestId: input.batchRequestId,
    completedCount: input.scenes.length,
    failedCount: 0,
    skippedCount: 0,
    totalRequested: input.scenes.length,
    totalEstimatedUsd: 0.05,
    sceneResults: input.scenes.map((sc) => ({
      sceneNumber: sc.sceneNumber,
      sceneId: sc.sceneId,
      status: 'ok',
    })),
    podId: 'pod-mock-1',
    podName: 'atlas-pilot-temp-ltx23-mock',
    gpuType: 'NVIDIA L40S',
    tempPodTerminated: true,
    stopVerified: true,
    retainedSession: null,
  }
}

function makeV2Pod(opts: {
  id: string
  name: string
  status?: string
  gpuId?: string
  vramGb?: number
  cost?: number
  dataCenterId?: string
}): RunpodV2Pod {
  return {
    id: opts.id,
    name: opts.name,
    status: opts.status ?? 'RUNNING',
    desiredStatus: opts.status ?? 'RUNNING',
    costPerHr: opts.cost ?? 0.78,
    machine: {
      gpuDisplayName: opts.gpuId ?? 'NVIDIA L40S',
      gpuTypeId: opts.gpuId ?? 'NVIDIA L40S',
      gpuCount: 1,
      dataCenterId: opts.dataCenterId ?? 'US-TX-3',
    },
    gpu: {
      id: opts.gpuId ?? 'NVIDIA L40S',
      displayName: opts.gpuId ?? 'NVIDIA L40S',
      memoryInGb: opts.vramGb ?? 48,
      count: 1,
    },
    ports: ['8188/http'],
    runtime: {
      ports: [{ privatePort: 8188, publicPort: 8188, ip: '127.0.0.1', type: 'http' }],
    },
  } as unknown as RunpodV2Pod
}

async function waitFor(predicate: () => boolean, timeoutMs = 4_000, label = 'condition'): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (predicate()) return
    await new Promise((r) => setTimeout(r, 15))
  }
  throw new Error(`Timeout aguardando ${label}`)
}

describe('Proteção contra duplicação de GPUs RunPod no boot e cancelamento real em finalizeRun', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-runpod-guard-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    delete process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS
    activeDb = null
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
    } catch {
      /* ignore */
    }
  })

  it('1. finalizeRun cancela item ComfyUI em status running no SQLite, aborta provisionamento em voo e não ressuscita o run', async () => {
    let observedAbortSignal: AbortSignal | undefined
    let releaseRunner!: () => void
    let runnerEntered = false

    const runner: ComfyBatchRunnerLike = {
      executeLipsyncBatch: async (input) => {
        runnerEntered = true
        observedAbortSignal = input.abortSignal
        await new Promise<void>((resolve) => {
          releaseRunner = resolve
          if (input.abortSignal?.aborted) {
            resolve()
            return
          }
          input.abortSignal?.addEventListener('abort', () => resolve(), { once: true })
        })
        if (input.abortSignal?.aborted || input.isCancelled?.()) {
          throw new Error('RUNPOD_WAIT_ABORTED: cancelado pelo usuário.')
        }
        return makeOkBatchResult(input)
      },
      teardownRetainedSession: async () => ({
        stopReport: null,
        tempPodCleanup: null,
        runpodBillingSnapshot: null,
      }),
    }

    const bindingStore = new RunpodProductionBindingStore()
    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner,
      bindingStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      comfyCoordinator: coordinator,
    })

    const created = await orchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'O Muro Caiu — Finalize Active',
    })

    const queued = coordinator.enqueueProjectBatch({
      ownerUserId: OWNER,
      projectId: created.project.id,
      runId: created.run.id,
      projectName: 'O Muro Caiu — Finalize Active',
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [makeDummyScene(2, 'I04', tempRoot)],
    })

    await waitFor(() => runnerEntered, 4_000, 'worker entrar em provisionamento')
    expect(persistentProductionQueueStore.getItem(queued.id)?.status).toBe('running')

    // Usuário finaliza manualmente a produção ENQUANTO o item está em `running` no provisionamento
    const finalized = orchestrator.finalizeRun(created.run.id, OWNER)
    expect(finalized.run.status).toBe('completed')
    expect(finalized.run.productionState).toBe('exported')
    expect(finalized.run.lastCheckpointStep).toBe('manually_finalized')

    // AbortController deve ter disparado imediatamente e item no SQLite já deve estar `cancelled`
    expect(observedAbortSignal?.aborted).toBe(true)
    expect(persistentProductionQueueStore.getItem(queued.id)?.status).toBe('cancelled')

    releaseRunner?.()
    await waitFor(() => !coordinator.isRunning(), 4_000, 'worker encerrar após abort')

    expect(persistentProductionQueueStore.getItem(queued.id)?.status).toBe('cancelled')
    const persistedRun = aiStudioRepository.getRun(created.run.id)
    expect(persistedRun?.status).toBe('completed')
    expect(persistedRun?.productionState).toBe('exported')
    expect(persistedRun?.lastCheckpointStep).toBe('manually_finalized')
    expect(aiStudioRepository.getComfySceneBatch(queued.id)?.status).toBe('cancelled')
  })

  it('2. Boot recovery (recoverOnBoot / restorePersistedQueuesOnBoot) NUNCA ressuscita produção finalizada manualmente nem sobe GPU', async () => {
    const baseOrchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })
    const created = await baseOrchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'O Muro Caiu — Boot Stale Finalized',
    })

    // Simula banco legado onde o run já foi finalizado manualmente, mas deixou item `running` + binding ativo em SQLite
    aiStudioRepository.updateRunStatus(created.run.id, {
      status: 'completed',
      productionState: 'exported',
      lastCheckpointStep: 'manually_finalized',
      errorMessage: null,
    })

    const staleItem = persistentProductionQueueStore.enqueueItem({
      id: 'stale-comfy-item-finalized',
      queueKind: 'comfy_lipsync',
      ownerUserId: OWNER,
      projectId: created.project.id,
      runId: created.run.id,
      jobId: 'stale-comfy-item-finalized',
      requestId: 'ui-lipsync-batch-stale',
      targetKey: `${created.run.id}:comfy_batch:stale`,
      priority: 100,
      status: 'running',
      workflowPreset: 'ltx-2.3-hq-a',
      compatibilityKey: 'preset=ltx-2.3-hq-a|temp=1',
      maxAttempts: 2,
      payload: {
        batchRequestId: 'ui-lipsync-batch-stale',
        ownerUserId: OWNER,
        projectId: created.project.id,
        runId: created.run.id,
        projectName: 'O Muro Caiu — Boot Stale Finalized',
        spec: {
          workflowPreset: 'ltx-2.3-hq-a',
          workflowProfileId: 'ltx-2.3-hq-a',
          dockerImage: 'runpod/comfyui:2.5.0-comfyuiv0.44.0-cuda12.8',
          gpuAllowlist: [],
          useNetworkVolume: true,
          networkVolumeId: null,
          dataCenterIds: [],
          allowTemporaryPodCreation: true,
          terminateTemporaryPodOnFinish: true,
        },
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        autonomousApproval: true,
        maxQcRegenerationsPerScene: 1,
        scenes: [makeDummyScene(2, 'I04', tempRoot)],
      },
    })

    const bindingStore = new RunpodProductionBindingStore()
    bindingStore.upsertBinding({
      runId: created.run.id,
      ownerUserId: OWNER,
      projectId: created.project.id,
      projectName: 'O Muro Caiu — Boot Stale Finalized',
      batchId: staleItem.id,
      workflowPreset: 'ltx-2.3-hq-a',
      podId: 'pod-stale-123',
      podName: 'atlas-pilot-temp-ltx23-5cfeef-I04-stale',
      environmentState: 'provisioning',
      preparationPhase: 'provisioning_pod',
    })

    let executeCalls = 0
    const runner: ComfyBatchRunnerLike = {
      executeLipsyncBatch: async (input) => {
        executeCalls += 1
        return makeOkBatchResult(input)
      },
      teardownRetainedSession: async () => ({
        stopReport: null,
        tempPodCleanup: null,
        runpodBillingSnapshot: null,
      }),
    }

    const freshCoordinator = new ComfyMultiProjectQueueCoordinator({
      runner,
      bindingStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })
    const freshOrchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      comfyCoordinator: freshCoordinator,
    })

    const bootRes = await freshOrchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: true })
    await new Promise((r) => setTimeout(r, 80))

    expect(executeCalls).toBe(0)
    expect(bootRes.recoveredComfyItems).toBe(0)
    expect(persistentProductionQueueStore.getItem(staleItem.id)?.status).toBe('cancelled')
    expect(bindingStore.listActiveBindings()).toHaveLength(0)
    const runAfter = aiStudioRepository.getRun(created.run.id)
    expect(runAfter?.status).toBe('completed')
    expect(runAfter?.productionState).toBe('exported')
    expect(runAfter?.lastCheckpointStep).toBe('manually_finalized')
  })

  it('3. Boot recovery respeita produção pausada pelo usuário (não sobe GPU) e só retoma após resumeRun explícito', async () => {
    let executeCalls = 0
    const runner: ComfyBatchRunnerLike = {
      executeLipsyncBatch: async (input) => {
        executeCalls += 1
        return makeOkBatchResult(input)
      },
      teardownRetainedSession: async () => ({
        stopReport: null,
        tempPodCleanup: null,
        runpodBillingSnapshot: null,
      }),
    }

    const baseOrchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })
    const created = await baseOrchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'Pausada Pelo Usuário — Boot Guard',
    })

    aiStudioRepository.updateRunStatus(created.run.id, {
      status: 'producing',
      productionState: 'paused',
      lastCheckpointStep: 'paused_by_user',
    })

    const item = persistentProductionQueueStore.enqueueItem({
      id: 'paused-run-stale-running',
      queueKind: 'comfy_lipsync',
      ownerUserId: OWNER,
      projectId: created.project.id,
      runId: created.run.id,
      jobId: 'paused-run-stale-running',
      requestId: 'ui-lipsync-paused',
      targetKey: `${created.run.id}:comfy_batch:paused`,
      priority: 100,
      status: 'running',
      workflowPreset: 'ltx-2.3-hq-a',
      compatibilityKey: 'preset=ltx-2.3-hq-a|temp=1',
      maxAttempts: 2,
      payload: {
        batchRequestId: 'ui-lipsync-paused',
        ownerUserId: OWNER,
        projectId: created.project.id,
        runId: created.run.id,
        projectName: 'Pausada Pelo Usuário — Boot Guard',
        spec: {
          workflowPreset: 'ltx-2.3-hq-a',
          workflowProfileId: 'ltx-2.3-hq-a',
          dockerImage: 'runpod/comfyui:2.5.0-comfyuiv0.44.0-cuda12.8',
          gpuAllowlist: [],
          useNetworkVolume: true,
          networkVolumeId: null,
          dataCenterIds: [],
          allowTemporaryPodCreation: true,
          terminateTemporaryPodOnFinish: true,
        },
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        autonomousApproval: true,
        maxQcRegenerationsPerScene: 1,
        scenes: [makeDummyScene(1, 'V01', tempRoot)],
      },
    })

    const freshCoordinator = new ComfyMultiProjectQueueCoordinator({
      runner,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })
    const freshOrchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      comfyCoordinator: freshCoordinator,
    })

    await freshOrchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: true })
    await new Promise((r) => setTimeout(r, 80))

    expect(executeCalls).toBe(0)
    expect(persistentProductionQueueStore.getItem(item.id)?.status).toBe('paused')

    // Retomada explícita pelo usuário deve atualizar o SQLite e drenar a fila normalmente
    freshOrchestrator.resumeRun(created.run.id, OWNER)
    await waitFor(() => executeCalls === 1 && !freshCoordinator.isRunning(), 4_000, 'executar após resumeRun')
    expect(persistentProductionQueueStore.getItem(item.id)?.status).toBe('completed')
  })

  it('4. restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: false }) não inicia GPU ComfyUI automaticamente', async () => {
    let executeCalls = 0
    const runner: ComfyBatchRunnerLike = {
      executeLipsyncBatch: async (input) => {
        executeCalls += 1
        return makeOkBatchResult(input)
      },
      teardownRetainedSession: async () => ({
        stopReport: null,
        tempPodCleanup: null,
        runpodBillingSnapshot: null,
      }),
    }

    const freshCoordinator = new ComfyMultiProjectQueueCoordinator({
      runner,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })
    const freshOrchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      comfyCoordinator: freshCoordinator,
    })
    const created = await freshOrchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'Ativa Sem AutoStart',
    })

    const item = persistentProductionQueueStore.enqueueItem({
      id: 'active-no-autostart',
      queueKind: 'comfy_lipsync',
      ownerUserId: OWNER,
      projectId: created.project.id,
      runId: created.run.id,
      jobId: 'active-no-autostart',
      requestId: 'ui-lipsync-no-auto',
      targetKey: `${created.run.id}:comfy_batch:no-auto`,
      priority: 100,
      status: 'running',
      workflowPreset: 'ltx-2.3-hq-a',
      compatibilityKey: 'preset=ltx-2.3-hq-a|temp=1',
      maxAttempts: 2,
      payload: {
        batchRequestId: 'ui-lipsync-no-auto',
        ownerUserId: OWNER,
        projectId: created.project.id,
        runId: created.run.id,
        projectName: 'Ativa Sem AutoStart',
        spec: {
          workflowPreset: 'ltx-2.3-hq-a',
          workflowProfileId: 'ltx-2.3-hq-a',
          dockerImage: 'runpod/comfyui:2.5.0-comfyuiv0.44.0-cuda12.8',
          gpuAllowlist: [],
          useNetworkVolume: true,
          networkVolumeId: null,
          dataCenterIds: [],
          allowTemporaryPodCreation: true,
          terminateTemporaryPodOnFinish: true,
        },
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        autonomousApproval: true,
        maxQcRegenerationsPerScene: 1,
        scenes: [makeDummyScene(1, 'V01', tempRoot)],
      },
    })

    const boot = await freshOrchestrator.restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: false })
    await new Promise((r) => setTimeout(r, 80))

    expect(boot.recoveredComfyItems).toBe(1)
    expect(persistentProductionQueueStore.getItem(item.id)?.status).toBe('queued')
    expect(executeCalls).toBe(0)
  })

  it('5. resolveAtlasInstanceIsolation bloqueia auto-restauração de filas no boot em clones validation-runs (mesmo com ATLAS_ALLOW_LIVE_FLOWPILOT=1)', () => {
    const validationCloneIso = resolveAtlasInstanceIsolation(
      {
        ATLAS_USER_DATA_DIR:
          'D:\\AtlasStudio-CreativeRuntime\\validation-runs\\phase7-prompt-director-2026-12-04T22-09-15\\user-data',
        ATLAS_WORKSPACE_ROOT:
          'D:\\AtlasStudio-CreativeRuntime\\validation-runs\\phase7-prompt-director-2026-12-04T22-09-15\\user-data\\workspace',
        ATLAS_DEV_DISABLE_FLOW_BRIDGE: '1',
        ATLAS_DEV_DISABLE_FLOWPILOT_AUTOSTART: '1',
        ATLAS_ALLOW_LIVE_FLOWPILOT: '1',
      },
      {
        userDataPath:
          'D:\\AtlasStudio-CreativeRuntime\\validation-runs\\phase7-prompt-director-2026-12-04T22-09-15\\user-data',
        isPackaged: false,
      },
    )
    expect(validationCloneIso.allowBootQueueAutoRestore).toBe(false)

    const forbidPaidIso = resolveAtlasInstanceIsolation(
      { ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS: '1' },
      { userDataPath: 'C:\\Projetos\\AtlasStudio-Piloto\\user-data', isPackaged: false },
    )
    expect(forbidPaidIso.allowBootQueueAutoRestore).toBe(false)

    const explicitDisabledIso = resolveAtlasInstanceIsolation(
      { ATLAS_DISABLE_BOOT_QUEUE_RESTORE: '1' },
      { userDataPath: 'C:\\Projetos\\AtlasStudio-Piloto\\user-data', isPackaged: false },
    )
    expect(explicitDisabledIso.allowBootQueueAutoRestore).toBe(false)

    const realBetaIso = resolveAtlasInstanceIsolation(
      {},
      { userDataPath: 'C:\\Projetos\\AtlasStudio-Piloto\\user-data', isPackaged: false },
    )
    expect(realBetaIso.mode).toBe('production_beta')
    expect(realBetaIso.allowBootQueueAutoRestore).toBe(true)
  })

  it('6. ComfyLipsyncExecutionService bloqueia createPod sob ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1 e encerra Pod imediatamente se abortSignal disparar durante createPod', async () => {
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })
    const created = await orchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'RunPod Create Guard',
    })
    const scene = makeDummyScene(1, 'V01', tempRoot)

    let createPodCalls = 0
    const terminatedPods: string[] = []
    let releaseCreatePod!: () => void

    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [],
      listGpuTypes: async () => [
        {
          id: 'NVIDIA L40S',
          name: 'NVIDIA L40S',
          memory: 48,
          price: { secure: 0.78 },
          availability: 'HIGH',
        },
      ],
      listDataCenters: async () => [
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }],
        },
      ],
      createPod: async (req: { name: string }) => {
        createPodCalls += 1
        await new Promise<void>((resolve) => {
          releaseCreatePod = resolve
        })
        return makeV2Pod({ id: `pod-abort-${createPodCalls}`, name: req.name })
      },
      getPod: async (id: string) =>
        makeV2Pod({ id, name: `pod-${id}`, status: terminatedPods.includes(id) ? 'TERMINATED' : 'RUNNING' }),
      stopPod: async (id: string) => ({ id, status: 'EXITED' }),
      terminatePod: async (id: string) => {
        terminatedPods.push(id)
        return { id, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-test-key',
      telemetryStore: new RunpodGpuTelemetryStore(),
      bindingStore: new RunpodProductionBindingStore(),
      tempPodRegistry: new RunpodTempPodRegistry(),
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
    })

    // 6a. ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS=1 impede qualquer chamada a createPod
    process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = '1'
    const forbiddenRes = await service.executeLipsyncGeneration({
      requestId: 'req-forbid-1',
      ownerUserId: OWNER,
      projectId: created.project.id,
      runId: created.run.id,
      sceneNumber: scene.sceneNumber,
      sceneId: scene.sceneId,
      prompt: scene.prompt,
      imagePath: scene.imagePath,
      audioPath: scene.audioPath,
      audioDurationSec: scene.audioDurationSec,
      allowTemporaryPodCreation: true,
    })
    expect(forbiddenRes.status).not.toBe('ok')
    expect(createPodCalls).toBe(0)
    delete process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS

    // 6b. Se abortSignal dispara enquanto createPod está em trânsito, o Pod recém-criado é encerrado imediatamente
    const abortController = new AbortController()
    const inFlightPromise = service.executeLipsyncGeneration({
      requestId: 'req-abort-mid-create',
      ownerUserId: OWNER,
      projectId: created.project.id,
      runId: created.run.id,
      sceneNumber: scene.sceneNumber,
      sceneId: scene.sceneId,
      prompt: scene.prompt,
      imagePath: scene.imagePath,
      audioPath: scene.audioPath,
      audioDurationSec: scene.audioDurationSec,
      allowTemporaryPodCreation: true,
      abortSignal: abortController.signal,
    })

    await waitFor(() => createPodCalls === 1, 4_000, 'createPod iniciar')
    abortController.abort()
    releaseCreatePod()

    const abortedRes = await inFlightPromise
    expect(abortedRes.status).not.toBe('ok')
    expect(terminatedPods).toEqual(['pod-abort-1'])
  })
})
