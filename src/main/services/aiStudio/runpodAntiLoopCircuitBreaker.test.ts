import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''
let diskError: Error | null = null

vi.mock('../../db/database', async () => {
  const actual = await vi.importActual<typeof import('../../db/database')>('../../db/database')
  return {
    ...actual,
    getDb: () => {
      if (!activeDb) throw new Error('Test DB not initialized')
      return activeDb
    },
    flushDatabasePersist: () => {
      if (diskError) throw diskError
      activeDb?.persist()
    },
    getUserDataPath: () => tempRoot,
  }
})

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { ComfyUnreachableError } from '../comfy/ComfyClient'
import type { RunpodClientV2, RunpodV2Pod } from '../comfy/runpod/RunpodClientV2'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { ComfyLipsyncExecutionService } from './ComfyLipsyncExecutionService'
import { RunpodGpuTelemetryStore } from './RunpodGpuTelemetryStore'
import { RunpodPilotWatchdog } from './RunpodPilotWatchdog'
import { RunpodProductionBindingStore } from './RunpodProductionBindingStore'
import { RunpodTempPodRegistry } from './RunpodTempPodRegistry'

const OWNER = 'user-anti-loop-guard'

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

function makeV2Pod(id: string, name: string, status: string, gpuId = 'NVIDIA L40S', dc = 'EU-RO-1'): RunpodV2Pod {
  return {
    id,
    name,
    status,
    cost: 0.72,
    dataCenterId: dc,
    cloud: 'SECURE',
    gpu: { id: gpuId, count: 1, memory: 48 },
    ports: ['8188/http'],
    mounts: { network: [{ volumeId: 'c05obl06ss', path: '/workspace' }] },
  } as unknown as RunpodV2Pod
}

describe('RunPod Anti-Loop Circuit Breaker & Paused/Finalized Guard', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-antiloop-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    diskError = null
    activeDb = null
    if (tempRoot && fs.existsSync(tempRoot)) {
      try {
        fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 })
      } catch {
        /* ignore */
      }
    }
  })

  it('aborts immediately after 2 consecutive newly created Pods go EXITED during boot (no creation loop)', async () => {
    const projectDir = path.join(tempRoot, 'proj-loop')
    fs.mkdirSync(projectDir, { recursive: true })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })
    const created = await orchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'O Muro Caiu — Loop Guard',
    })
    const scene = makeDummyScene(2, 'I04', projectDir)

    let createPodCalls = 0
    const terminatedPods: string[] = []
    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [
        { id: 'c05obl06ss', name: 'AtlasStudio-LTX23', size: 70, dataCenter: 'EU-RO-1' },
      ],
      listGpuTypes: async () => [
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memory: 32, price: { secure: 0.72 }, availability: 'HIGH' },
        { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 1.09 }, availability: 'HIGH' },
        { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memory: 48, price: { secure: 1.09 }, availability: 'HIGH' },
        { id: 'NVIDIA A40', name: 'A40', memory: 48, price: { secure: 0.59 }, availability: 'HIGH' },
      ],
      listDataCenters: async () => [
        { id: 'EU-RO-1', region: 'EUROPE', gpuAvailability: [{ id: 'NVIDIA RTX PRO 4500 Blackwell', availability: 'HIGH' }] },
        { id: 'US-TX-4', region: 'US', gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }, { id: 'NVIDIA RTX 6000 Ada Generation', availability: 'HIGH' }] },
        { id: 'EUR-IS-1', region: 'EUROPE', gpuAvailability: [{ id: 'NVIDIA A40', availability: 'HIGH' }] },
      ],
      createPod: async (req: { name: string; gpu: { id: string } }) => {
        createPodCalls += 1
        return makeV2Pod(`pod-exited-${createPodCalls}`, req.name, 'RUNNING', req.gpu.id)
      },
      // Every created Pod immediately transitions to EXITED on status poll!
      getPod: async (id: string) =>
        makeV2Pod(id, `pod-${id}`, terminatedPods.includes(id) ? 'TERMINATED' : 'EXITED'),
      stopPod: async (id: string) => ({ id, status: 'EXITED' }),
      terminatePod: async (id: string) => {
        terminatedPods.push(id)
        return { id, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rpa_test_key',
      telemetryStore: new RunpodGpuTelemetryStore(),
      bindingStore: new RunpodProductionBindingStore(),
      tempPodRegistry: new RunpodTempPodRegistry(),
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: () =>
        ({
          systemStatsRaw: async () => {
            throw new ComfyUnreachableError('502 booting')
          },
        }) as unknown as import('../comfy/ComfyClient').ComfyClient,
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
    })

    const res = await service.executeLipsyncGeneration({
      requestId: 'req-loop-breaker-1',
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

    expect(res.status).not.toBe('ok')
    expect(createPodCalls).toBe(2) // Stopped strictly at 2 consecutive EXITED pods, NEVER created 3/4/5!
    expect(terminatedPods).toEqual(['pod-exited-1', 'pod-exited-2'])
    expect(res.error?.message).toContain('RUNPOD_REPEATED_POD_EXIT_CIRCUIT_BREAKER')
  })

  it('never creates a RunPod Pod when the production run is paused or manually_finalized in SQLite', async () => {
    const projectDir = path.join(tempRoot, 'proj-paused')
    fs.mkdirSync(projectDir, { recursive: true })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })
    const created = await orchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'O Muro Caiu — Paused Guard',
    })
    activeDb!.prepare("UPDATE ai_studio_runs SET status = 'paused' WHERE id = ?").run(created.run.id)
    const scene = makeDummyScene(2, 'I04', projectDir)

    let createPodCalls = 0
    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [
        { id: 'c05obl06ss', name: 'AtlasStudio-LTX23', size: 70, dataCenter: 'EU-RO-1' },
      ],
      listGpuTypes: async () => [
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memory: 32, price: { secure: 0.72 }, availability: 'HIGH' },
      ],
      listDataCenters: async () => [
        { id: 'EU-RO-1', region: 'EUROPE', gpuAvailability: [{ id: 'NVIDIA RTX PRO 4500 Blackwell', availability: 'HIGH' }] },
      ],
      createPod: async () => {
        createPodCalls += 1
        return makeV2Pod('pod-should-not-create', 'atlas-pilot-temp-ltx23-never', 'RUNNING')
      },
      getPod: async () => makeV2Pod('pod-should-not-create', 'never', 'TERMINATED'),
      stopPod: async () => ({ status: 'EXITED' }),
      terminatePod: async () => ({ status: 'TERMINATED' }),
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rpa_test_key',
      telemetryStore: new RunpodGpuTelemetryStore(),
      bindingStore: new RunpodProductionBindingStore(),
      tempPodRegistry: new RunpodTempPodRegistry(),
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
    })

    const res = await service.executeLipsyncGeneration({
      requestId: 'req-paused-guard-1',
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

    expect(res.status).not.toBe('ok')
    expect(createPodCalls).toBe(0)
    expect(res.error?.message).toContain('paused')
  })

  it('não contrata GPU quando o disco falha ao gravar o registro do Pod, e não tenta outra GPU', async () => {
    const projectDir = path.join(tempRoot, 'proj-disk')
    fs.mkdirSync(projectDir, { recursive: true })
    const orchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
    })
    const created = await orchestrator.createProductionRun({
      ownerUserId: OWNER,
      projectName: 'O Muro Caiu — Disk Guard',
    })
    const scene = makeDummyScene(2, 'I04', projectDir)

    let createPodCalls = 0
    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [
        { id: 'c05obl06ss', name: 'AtlasStudio-LTX23', size: 70, dataCenter: 'EU-RO-1' },
      ],
      listGpuTypes: async () => [
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memory: 32, price: { secure: 0.72 }, availability: 'HIGH' },
        { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 1.09 }, availability: 'HIGH' },
        { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memory: 48, price: { secure: 1.09 }, availability: 'HIGH' },
        { id: 'NVIDIA A40', name: 'A40', memory: 48, price: { secure: 0.59 }, availability: 'HIGH' },
      ],
      listDataCenters: async () => [
        { id: 'EU-RO-1', region: 'EUROPE', gpuAvailability: [{ id: 'NVIDIA RTX PRO 4500 Blackwell', availability: 'HIGH' }] },
        { id: 'US-TX-4', region: 'US', gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }, { id: 'NVIDIA RTX 6000 Ada Generation', availability: 'HIGH' }] },
        { id: 'EUR-IS-1', region: 'EUROPE', gpuAvailability: [{ id: 'NVIDIA A40', availability: 'HIGH' }] },
      ],
      createPod: async () => {
        createPodCalls += 1
        return makeV2Pod('pod-should-not-create', 'atlas-pilot-temp-ltx23-never', 'RUNNING')
      },
      getPod: async () => makeV2Pod('pod-should-not-create', 'never', 'TERMINATED'),
      stopPod: async () => ({ status: 'EXITED' }),
      terminatePod: async () => ({ status: 'TERMINATED' }),
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rpa_test_key',
      telemetryStore: new RunpodGpuTelemetryStore(),
      bindingStore: new RunpodProductionBindingStore(),
      tempPodRegistry: new RunpodTempPodRegistry(),
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
    })

    diskError = new Error('ENOSPC: disco cheio')
    const res = await service.executeLipsyncGeneration({
      requestId: 'req-disk-guard-1',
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

    expect(res.status).not.toBe('ok')
    expect(createPodCalls).toBe(0)
    expect(res.error?.message).toContain('LOCAL_PERSIST_FAILED')
    expect(new RunpodTempPodRegistry().listOpen()).toEqual([])
  })
})
