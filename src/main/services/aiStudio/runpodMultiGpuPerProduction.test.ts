import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb, makeTinyPng } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let activeTempDir = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

vi.mock('../../paths', () => ({
  getUserDataPath: () => activeTempDir || os.tmpdir(),
  getDatabasePath: () => path.join(activeTempDir || os.tmpdir(), 'atlas-multigpu-test.db'),
}))

import { projectRepository } from '../../repositories/projectRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { getBuiltInComfyWorkflow } from '../../../shared/comfy'
import { workflowRequiredClassTypes } from '../../../shared/runpodLtxCompat'
import {
  LTX_2_3_OFFICIAL_DOCKER_IMAGE,
  LTX_2_3_VERIFIED_MODEL_MANIFEST,
  buildLtx23ExecDownloadCommand,
  buildLtx25TempCleanupCommand,
} from '../../../shared/aiStudio/ltx23Provisioning'
import {
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  deriveRunpodMultiGpuPanelSummary,
  planIntelligentRunpodGpuSelection,
} from '../../../shared/runpodGpuSelection'
import type { RunpodClientV2 } from '../comfy/runpod/RunpodClientV2'
import type { ComfyClient } from '../comfy/ComfyClient'
import {
  ComfyLipsyncExecutionService,
  type ActiveLipsyncGpuSession,
  type ComfyLipsyncBatchResult,
  type ExecuteLipsyncBatchInput,
} from './ComfyLipsyncExecutionService'
import {
  ComfyMultiProjectQueueCoordinator,
  type ComfyBatchRunnerLike,
} from './ComfyMultiProjectQueueCoordinator'
import { inspectAndProvisionLtxPod } from './Ltx23PodProvisioningService'
import { RunpodGpuTelemetryStore } from './RunpodGpuTelemetryStore'
import { RunpodPilotWatchdog } from './RunpodPilotWatchdog'
import { RunpodProductionBindingStore } from './RunpodProductionBindingStore'
import { RunpodTempPodRegistry } from './RunpodTempPodRegistry'

function createFakeWav(filePath: string) {
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(44100, 24)
  header.writeUInt32LE(88200, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(0, 40)
  fs.writeFileSync(filePath, header)
}

function seedProjectAndRun(
  tmpDir: string,
  tag: string,
  preset: 'ltx-2.3-hq-a' | 'ltx-2.3' = 'ltx-2.3-hq-a',
) {
  const owner = 'user-multigpu-test'
  const projDir = path.join(tmpDir, `proj-${tag}`)
  fs.mkdirSync(projDir, { recursive: true })
  const project = projectRepository.create({
    name: `Produção ${tag}`,
    description: `Teste Multi-GPU ${tag}`,
    projectType: 'music',
    projectFolderPath: projDir,
    workspace: 'music',
  })
  const run = aiStudioRepository.createRun({
    ownerUserId: owner,
    projectId: project.id,
    title: `Run ${tag}`,
    lipsyncWorkflowPreset: preset,
  })
  const imgPath = path.join(projDir, 'frame.png')
  const wavPath = path.join(projDir, 'scene.wav')
  fs.writeFileSync(imgPath, makeTinyPng(1600, 896))
  createFakeWav(wavPath)
  return { owner, project, run, imgPath, wavPath, projDir }
}

function makeV2Pod(opts: {
  id: string
  name: string
  gpuId: string
  vramGb: number
  cost: number
  dataCenterId: string
  networkVolumeId?: string | null
  status?: string
}) {
  return {
    id: opts.id,
    name: opts.name,
    status: opts.status ?? 'RUNNING',
    ports: ['8188/http'],
    gpu: { id: opts.gpuId, count: 1, memory: opts.vramGb },
    cost: opts.cost,
    dataCenterId: opts.dataCenterId,
    networkVolumeId: opts.networkVolumeId ?? undefined,
    image: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
  }
}

function makeMockComfyClient(opts: {
  gpuName: string
  vramGb: number
  requiredClasses: string[]
  installedModels?: Set<string>
  renderDelayMs?: number
  onUpload?: (remoteName: string) => void
  onQueuePrompt?: (prompt: Record<string, unknown>) => Promise<string> | string
  onHistory?: (promptId: string) => Promise<unknown> | unknown
  onQueueDownload?: (filename: string) => void
}): ComfyClient {
  const installed =
    opts.installedModels ??
    new Set(LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `${m.folder}/${m.filename}`))
  const queued: Array<{ filename: string; save_path: string }> = []
  let promptSeq = 0
  return {
    systemStatsRaw: async () => ({
      system: { comfyui_version: '0.44.0', pytorch_version: '2.7.0+cu128', python_version: '3.12' },
      devices: [
        {
          name: opts.gpuName,
          vram_total: opts.vramGb * 1024 ** 3,
          vram_free: Math.max(1, opts.vramGb - 4) * 1024 ** 3,
          torch_vram_total: opts.vramGb * 1024 ** 3,
          torch_vram_free: Math.max(1, opts.vramGb - 4) * 1024 ** 3,
        },
      ],
    }),
    listObjectInfoClassTypes: async () => opts.requiredClasses,
    listModelFolders: async () => ['checkpoints', 'loras', 'text_encoders', 'latent_upscale_models'],
    listModels: async (folder: string) =>
      [...installed]
        .filter((k) => k.startsWith(`${folder}/`))
        .map((k) => k.slice(folder.length + 1)),
    queueManagerModelInstall: async (model: { filename: string; save_path: string }) => {
      queued.push(model)
      opts.onQueueDownload?.(model.filename)
    },
    startManagerQueue: async () => {
      for (const m of queued) installed.add(`${m.save_path}/${m.filename}`)
    },
    upload: async (_local: string, remoteName: string) => {
      opts.onUpload?.(remoteName)
      return remoteName
    },
    queuePrompt: async (prompt: Record<string, unknown>) => {
      if (opts.onQueuePrompt) return await opts.onQueuePrompt(prompt)
      promptSeq += 1
      return `prompt-ok-${promptSeq}`
    },
    history: async (promptId: string) => {
      if (opts.renderDelayMs) {
        await new Promise((r) => setTimeout(r, opts.renderDelayMs))
      }
      if (opts.onHistory) return await opts.onHistory(promptId)
      return {
        status: { status_str: 'success', completed: true },
        outputs: { '341': { videos: [{ filename: `out_${promptId}.mp4`, subfolder: 'atlas', type: 'output' }] } },
      }
    },
    download: async (_file: unknown, dest: string) => {
      fs.writeFileSync(dest, Buffer.from(`MOCK_RENDERED_MP4_${path.basename(dest)}`))
      return dest
    },
  } as unknown as ComfyClient
}

async function waitFor(cond: () => boolean, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!cond() && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 15))
  }
  if (!cond()) {
    throw new Error(`waitFor expirou após ${timeoutMs}ms`)
  }
}

describe('ATLAS STUDIO — Provisionamento Multi-GPU por Produção (Cenários obrigatórios A–M)', () => {
  let tmpDir: string
  let telemetryStore: RunpodGpuTelemetryStore
  let bindingStore: RunpodProductionBindingStore
  let registry: RunpodTempPodRegistry
  const requiredClasses = workflowRequiredClassTypes(getBuiltInComfyWorkflow('ltx-2.3-hq-a').workflow)

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-multigpu-'))
    activeTempDir = tmpDir
    activeDb = await createIsolatedTestDb()
    telemetryStore = new RunpodGpuTelemetryStore()
    bindingStore = new RunpodProductionBindingStore()
    registry = new RunpodTempPodRegistry()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    activeDb = null
    activeTempDir = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  // =========================================================================
  // CENÁRIO A — Uma produção e uma GPU (regressão do comportamento existente)
  // =========================================================================
  it('Cenário A: 1 produção e 1 GPU mantém fluxo completo (fila individual de até 3 cenas, storage prioritário e encerramento limpo)', async () => {
    const pA = seedProjectAndRun(tmpDir, 'A', 'ltx-2.3-hq-a')
    const createdPods: Array<{ id: string; gpuId: string; volumeId: string | null }> = []
    const terminatedPods: string[] = []
    let activePrompts = 0
    let peakPrompts = 0

    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [
        { id: 'vol-ltx23-a', name: 'AtlasStudio-LTX23', size: 120, dataCenter: 'US-TX-3' },
      ],
      listGpuTypes: async () => [
        {
          id: 'NVIDIA L40S',
          name: 'L40S',
          memory: 48,
          price: { secure: 0.86, community: 0.79 },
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
      createPod: async (req: {
        name: string
        gpu: { id: string }
        dataCenterIds?: string[]
        mounts?: { network?: Array<{ volumeId: string }> }
      }) => {
        const id = `pod-a-${createdPods.length + 1}`
        const volId = req.mounts?.network?.[0]?.volumeId ?? null
        createdPods.push({ id, gpuId: req.gpu.id, volumeId: volId })
        return makeV2Pod({
          id,
          name: req.name,
          gpuId: req.gpu.id,
          vramGb: 48,
          cost: 0.86,
          dataCenterId: req.dataCenterIds?.[0] ?? 'US-TX-3',
          networkVolumeId: volId,
        })
      },
      getPod: async (podId: string) =>
        makeV2Pod({
          id: podId,
          name: `pod-${podId}`,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.86,
          dataCenterId: 'US-TX-3',
          status: terminatedPods.includes(podId) ? 'TERMINATED' : 'RUNNING',
        }),
      stopPod: async (podId: string) => ({ id: podId, status: 'EXITED' }),
      terminatePod: async (podId: string) => {
        terminatedPods.push(podId)
        return { id: podId, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-test-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: () =>
        makeMockComfyClient({
          gpuName: 'NVIDIA L40S',
          vramGb: 48,
          requiredClasses,
          onQueuePrompt: async () => {
            activePrompts += 1
            peakPrompts = Math.max(peakPrompts, activePrompts)
            return `p-a-${Math.random().toString(36).slice(2, 8)}`
          },
          onHistory: async (pid) => {
            await new Promise((r) => setTimeout(r, 30))
            activePrompts -= 1
            return {
              status: { status_str: 'success', completed: true },
              outputs: { '341': { videos: [{ filename: `out_${pid}.mp4`, subfolder: 'atlas', type: 'output' }] } },
            }
          },
        }),
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      probeVideo: async () => ({ durationSec: 5, hasVideo: true, hasAudio: true, width: 1280, height: 720, codec: 'h264' }),
    })

    const res = await service.executeLipsyncBatch({
      ownerUserId: pA.owner,
      projectId: pA.project.id,
      runId: pA.run.id,
      batchRequestId: 'batch-a',
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      useNetworkVolume: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [1, 2, 3, 4].map((n) => ({
        requestId: `req-a-${n}`,
        sceneNumber: n,
        sceneId: `V0${n}`,
        prompt: `Singer scene ${n}`,
        imagePath: pA.imgPath,
        audioPath: pA.wavPath,
        audioDurationSec: 5,
      })),
    })

    expect(res.status).toBe('ok')
    expect(res.completedCount).toBe(4)
    expect(createdPods).toHaveLength(1)
    expect(createdPods[0]?.volumeId).toBe('vol-ltx23-a')
    expect(peakPrompts).toBeLessThanOrEqual(3)
    expect(terminatedPods).toEqual(['pod-a-1'])
    expect(registry.listOpen()).toHaveLength(0)

    const binding = bindingStore.getByRunId(pA.run.id)
    expect(binding?.podId).toBe('pod-a-1')
    expect(binding?.storageVolumeId).toBe('vol-ltx23-a')
    expect(binding?.environmentState).toBe('completed')
    expect(binding?.generatedFiles.length).toBeGreaterThanOrEqual(4)
  })

  // =========================================================================
  // CENÁRIO B — Três produções e três GPUs disponíveis no storage existente
  // =========================================================================
  it('Cenário B: 3 produções e 3 GPUs disponíveis no storage existente iniciam simultaneamente com isolamento total', async () => {
    const prods = ['B1', 'B2', 'B3'].map((t) => seedProjectAndRun(tmpDir, t, 'ltx-2.3-hq-a'))
    const createdPods: Array<{ id: string; name: string; volumeId: string | null; dc: string }> = []
    const activePodIds = new Set<string>()
    let peakConcurrentPods = 0
    const terminatedPods: string[] = []
    const uploadedFilesByPod = new Map<string, string[]>()

    const fakeRp = {
      listPods: async () =>
        createdPods
          .filter((p) => !terminatedPods.includes(p.id))
          .map((p) =>
            makeV2Pod({
              id: p.id,
              name: p.name,
              gpuId: 'NVIDIA L40S',
              vramGb: 48,
              cost: 0.78,
              dataCenterId: p.dc,
              networkVolumeId: p.volumeId,
            }),
          ),
      listNetworkVolumes: async () => [
        { id: 'vol-shared-tx3', name: 'AtlasStudio-LTX23', size: 150, dataCenter: 'US-TX-3' },
      ],
      listGpuTypes: async () => [
        {
          id: 'NVIDIA L40S',
          name: 'NVIDIA L40S',
          memory: 48,
          price: { secure: 0.78, community: 0.74 },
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
      createPod: async (req: {
        name: string
        dataCenterIds?: string[]
        mounts?: { network?: Array<{ volumeId: string }> }
      }) => {
        const id = `pod-b-${createdPods.length + 1}`
        const volId = req.mounts?.network?.[0]?.volumeId ?? null
        const dc = req.dataCenterIds?.[0] ?? 'US-TX-3'
        createdPods.push({ id, name: req.name, volumeId: volId, dc })
        activePodIds.add(id)
        peakConcurrentPods = Math.max(peakConcurrentPods, activePodIds.size)
        return makeV2Pod({
          id,
          name: req.name,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.78,
          dataCenterId: dc,
          networkVolumeId: volId,
        })
      },
      getPod: async (podId: string) =>
        makeV2Pod({
          id: podId,
          name: `pod-${podId}`,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.78,
          dataCenterId: 'US-TX-3',
          status: terminatedPods.includes(podId) ? 'TERMINATED' : 'RUNNING',
        }),
      stopPod: async (podId: string) => ({ id: podId, status: 'EXITED' }),
      terminatePod: async (podId: string) => {
        activePodIds.delete(podId)
        terminatedPods.push(podId)
        return { id: podId, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-test-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: (baseUrl) =>
        makeMockComfyClient({
          gpuName: 'NVIDIA L40S',
          vramGb: 48,
          requiredClasses,
          renderDelayMs: 90,
          onUpload: (remoteName) => {
            const list = uploadedFilesByPod.get(baseUrl) ?? []
            list.push(remoteName)
            uploadedFilesByPod.set(baseUrl, list)
          },
        }),
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      probeVideo: async () => ({ durationSec: 5, hasVideo: true, hasAudio: true, width: 1280, height: 720, codec: 'h264' }),
    })

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: {
        executeLipsyncBatch: (inp) => service.executeLipsyncBatch({ ...inp, requireBoundInputs: false }),
        teardownRetainedSession: (sess, opts) => service.teardownRetainedSession(sess, opts),
      },
      tempPodRegistry: registry,
      bindingStore,
    })

    for (const p of prods) {
      coordinator.enqueueProjectBatch({
        ownerUserId: p.owner,
        projectId: p.project.id,
        runId: p.run.id,
        projectName: p.project.name,
        workflowPreset: 'ltx-2.3-hq-a',
        allowTemporaryPodCreation: true,
        useNetworkVolume: true,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        scenes: [
          {
            requestId: `req-${p.run.id}-1`,
            sceneNumber: 1,
            sceneId: 'V01',
            prompt: `Performance ${p.project.name}`,
            imagePath: p.imgPath,
            audioPath: p.wavPath,
            audioDurationSec: 5,
          },
        ],
      })
    }

    await waitFor(() => !coordinator.isRunning() && coordinator.getSnapshot().items.every((i) => i.status === 'completed'))

    expect(createdPods).toHaveLength(3)
    expect(peakConcurrentPods).toBe(3)
    expect(createdPods.every((p) => p.volumeId === 'vol-shared-tx3' && p.dc === 'US-TX-3')).toBe(true)
    expect(uploadedFilesByPod.size).toBe(3)
    expect(terminatedPods).toHaveLength(3)

    // Cada produção tem associação persistente com um Pod distinto
    const podIdsByRun = prods.map((p) => bindingStore.getByRunId(p.run.id)?.podId)
    expect(new Set(podIdsByRun).size).toBe(3)
  })

  // =========================================================================
  // CENÁRIO C — Cinco produções: 3 GPUs no storage + 2 em outros datacenters
  // =========================================================================
  it('Cenário C: 5 produções com 3 GPUs no storage e 2 em outros datacenters → 3 usam storage e 2 fazem fallback automático para ambiente temporário', async () => {
    const prods = ['C1', 'C2', 'C3', 'C4', 'C5'].map((t) => seedProjectAndRun(tmpDir, t, 'ltx-2.3-hq-a'))
    let storageDcRemaining = 3
    let otherDc1Remaining = 1
    let otherDc2Remaining = 1
    const createdPods: Array<{ id: string; dc: string; volumeId: string | null; persistentDiskGb: number | null }> = []
    const activePods = new Set<string>()
    let peakConcurrentPods = 0
    const stoppedPods = new Set<string>()
    const terminatedPods: string[] = []
    const ephemeralDownloads: string[] = []

    const fakeRp = {
      listPods: async () =>
        createdPods
          .filter((p) => !terminatedPods.includes(p.id))
          .map((p) =>
            makeV2Pod({
              id: p.id,
              name: `atlas-pilot-temp-${p.id}`,
              gpuId: p.volumeId ? 'NVIDIA RTX PRO 5000 Blackwell' : 'NVIDIA L40S',
              vramGb: 48,
              cost: p.volumeId ? 0.96 : 0.89,
              dataCenterId: p.dc,
              networkVolumeId: p.volumeId,
            }),
          ),
      listNetworkVolumes: async () => [
        { id: 'vol-main-tx3', name: 'AtlasStudio-LTX23', size: 140, dataCenter: 'US-TX-3' },
      ],
      listGpuTypes: async () => [
        {
          id: 'NVIDIA RTX PRO 5000 Blackwell',
          name: 'RTX PRO 5000 Blackwell',
          memory: 48,
          price: { secure: 0.96, community: 0.82 },
          availability: storageDcRemaining > 0 ? 'HIGH' : 'LOW',
        },
        {
          id: 'NVIDIA L40S',
          name: 'NVIDIA L40S',
          memory: 48,
          price: { secure: 0.89, community: 0.85 },
          availability: 'HIGH',
        },
      ],
      listDataCenters: async () => [
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability:
            storageDcRemaining > 0
              ? [{ id: 'NVIDIA RTX PRO 5000 Blackwell', availability: 'HIGH' }]
              : [],
        },
        {
          id: 'EU-RO-1',
          region: 'EU',
          gpuAvailability:
            otherDc1Remaining > 0
              ? [{ id: 'NVIDIA L40S', availability: 'HIGH' }]
              : [],
        },
        {
          id: 'US-GA-2',
          region: 'US',
          gpuAvailability:
            otherDc2Remaining > 0
              ? [{ id: 'NVIDIA L40S', availability: 'HIGH' }]
              : [],
        },
      ],
      createPod: async (req: {
        name: string
        gpu: { id: string }
        dataCenterIds?: string[]
        mounts?: { network?: Array<{ volumeId: string }>; persistent?: { size: number } }
      }) => {
        const dc = req.dataCenterIds?.[0] ?? 'US-TX-3'
        const volId = req.mounts?.network?.[0]?.volumeId ?? null
        if (dc === 'US-TX-3') {
          if (storageDcRemaining <= 0) {
            throw new Error('400: No instances available in datacenter US-TX-3 (sem capacidade)')
          }
          storageDcRemaining -= 1
        } else if (dc === 'EU-RO-1') {
          if (otherDc1Remaining <= 0) {
            throw new Error('400: No instances available in datacenter EU-RO-1 (sem capacidade)')
          }
          otherDc1Remaining -= 1
        } else if (dc === 'US-GA-2') {
          if (otherDc2Remaining <= 0) {
            throw new Error('400: No instances available in datacenter US-GA-2 (sem capacidade)')
          }
          otherDc2Remaining -= 1
        }
        const id = `pod-c-${createdPods.length + 1}`
        const persistentDiskGb = req.mounts?.persistent?.size ?? null
        createdPods.push({ id, dc, volumeId: volId, persistentDiskGb })
        activePods.add(id)
        peakConcurrentPods = Math.max(peakConcurrentPods, activePods.size)
        return makeV2Pod({
          id,
          name: req.name,
          gpuId: req.gpu.id,
          vramGb: 48,
          cost: volId ? 0.96 : 0.89,
          dataCenterId: dc,
          networkVolumeId: volId,
        })
      },
      getPod: async (podId: string) =>
        makeV2Pod({
          id: podId,
          name: `pod-${podId}`,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.72,
          dataCenterId: 'US-TX-3',
          status: terminatedPods.includes(podId) ? 'TERMINATED' : stoppedPods.has(podId) ? 'EXITED' : 'RUNNING',
        }),
      stopPod: async (podId: string) => {
        stoppedPods.add(podId)
        return { id: podId, status: 'EXITED' }
      },
      terminatePod: async (podId: string) => {
        activePods.delete(podId)
        terminatedPods.push(podId)
        return { id: podId, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-test-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: (baseUrl) => {
        const podRecord = createdPods.find((p) => baseUrl.includes(p.id))
        const isEphemeral = Boolean(podRecord && !podRecord.volumeId)
        return makeMockComfyClient({
          gpuName: isEphemeral ? 'NVIDIA L40S' : 'NVIDIA RTX PRO 5000 Blackwell',
          vramGb: 48,
          requiredClasses,
          installedModels: isEphemeral ? new Set<string>() : undefined,
          renderDelayMs: 90,
          onQueueDownload: (filename) => {
            if (isEphemeral) ephemeralDownloads.push(`${podRecord?.id}:${filename}`)
          },
        })
      },
      bootPollIntervalMs: 5,
      provisionPollIntervalMs: 5,
      provisionTimeoutMs: 5_000,
      pollIntervalMs: 5,
      availabilityRetryIntervalMs: 15,
      maxAvailabilityRetries: 3,
      probeVideo: async () => ({ durationSec: 5, hasVideo: true, hasAudio: true, width: 1280, height: 720, codec: 'h264' }),
    })

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: {
        executeLipsyncBatch: (inp) => service.executeLipsyncBatch({ ...inp, requireBoundInputs: false }),
        teardownRetainedSession: (sess, opts) => service.teardownRetainedSession(sess, opts),
      },
      tempPodRegistry: registry,
      bindingStore,
    })

    for (const p of prods) {
      coordinator.enqueueProjectBatch({
        ownerUserId: p.owner,
        projectId: p.project.id,
        runId: p.run.id,
        projectName: p.project.name,
        workflowPreset: 'ltx-2.3-hq-a',
        allowTemporaryPodCreation: true,
        useNetworkVolume: true,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        scenes: [
          {
            requestId: `req-${p.run.id}-1`,
            sceneNumber: 1,
            sceneId: 'V01',
            prompt: `Scene ${p.project.name}`,
            imagePath: p.imgPath,
            audioPath: p.wavPath,
            audioDurationSec: 5,
          },
        ],
      })
    }

    await waitFor(
      () => !coordinator.isRunning() && coordinator.getSnapshot().items.every((i) => i.status === 'completed'),
      20_000,
    )

    const withStorage = createdPods.filter((p) => p.volumeId === 'vol-main-tx3')
    const withTempDisk = createdPods.filter((p) => p.volumeId === null && (p.persistentDiskGb ?? 0) >= 60)

    expect(createdPods).toHaveLength(5)
    expect(withStorage).toHaveLength(3)
    expect(withTempDisk).toHaveLength(2)
    expect(withTempDisk.map((p) => p.dc).sort()).toEqual(['EU-RO-1', 'US-GA-2'])
    expect(ephemeralDownloads.length).toBeGreaterThan(0) // fallback reaproveitou mecanismo de download existente
    expect(peakConcurrentPods).toBeGreaterThanOrEqual(4)
    expect(stoppedPods.size).toBe(5)
    expect(terminatedPods).toHaveLength(5)
  })

  // =========================================================================
  // CENÁRIO D — GPU disponível por US$ 1,12/h (ou preço não confirmado) descartada
  // =========================================================================
  it('Cenário D: descarta automaticamente GPU por US$ 1,12/h e GPU sem preço confirmado — jamais contrata acima de US$ 1,11/h', async () => {
    const pD = seedProjectAndRun(tmpDir, 'D', 'ltx-2.3-hq-a')
    let createPodCalled = 0

    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.5, // Mesmo se tentarem passar 1.50, clamp impõe 1.11 absoluto!
      useNetworkVolume: false,
      pods: [],
      networkVolumes: [],
      gpuCatalog: [
        {
          id: 'NVIDIA RTX 6000 Ada Generation',
          name: 'RTX 6000 Ada',
          memoryGb: 48,
          securePrice: 1.12,
          communityPrice: 1.12,
          availability: 'HIGH',
        },
        {
          id: 'NVIDIA L40S',
          name: 'NVIDIA L40S',
          memoryGb: 48,
          securePrice: null,
          communityPrice: null,
          availability: 'HIGH',
        },
      ],
      dataCenters: [
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability: [
            { id: 'NVIDIA RTX 6000 Ada Generation', availability: 'HIGH' },
            { id: 'NVIDIA L40S', availability: 'HIGH' },
          ],
        },
      ],
    })

    expect(plan.effectiveMaxUsdPerHour).toBe(RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR)
    expect(plan.selected).toBeNull()
    expect(plan.candidates).toHaveLength(0)
    expect(plan.discarded.some((d) => d.reasonCode === 'OVER_MAX_PRICE' && d.priceUsd === 1.12)).toBe(true)
    expect(plan.discarded.some((d) => d.reasonCode === 'UNCONFIRMED_PRICE')).toBe(true)

    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [],
      listGpuTypes: async () => [
        {
          id: 'NVIDIA RTX 6000 Ada Generation',
          name: 'RTX 6000 Ada',
          memory: 48,
          price: { secure: 1.12, community: 1.12 },
          availability: 'HIGH',
        },
      ],
      listDataCenters: async () => [
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability: [{ id: 'NVIDIA RTX 6000 Ada Generation', availability: 'HIGH' }],
        },
      ],
      createPod: async () => {
        createPodCalled += 1
        throw new Error('Jamais deve contratar GPU de US$ 1,12/h')
      },
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-test-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      maxAvailabilityRetries: 0,
      skipProvisioning: true,
    })

    const res = await service.executeLipsyncGeneration({
      ownerUserId: pD.owner,
      projectId: pD.project.id,
      runId: pD.run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      requestId: 'req-d-1',
      prompt: 'test overprice',
      imagePath: pD.imgPath,
      audioPath: pD.wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      maxUsdPerHour: 1.11,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
    })

    expect(res.status).not.toBe('ok')
    expect(createPodCalled).toBe(0)
  })

  // =========================================================================
  // CENÁRIO E — GPU a exatamente US$ 1,11/h aceita + limite individual por Pod
  // =========================================================================
  it('Cenário E: GPU compatível a exatamente US$ 1,11/h é aceita, e 3 Pods (0,72 + 0,82 + 1,11 = 2,65/h agregado) rodam simultaneamente', async () => {
    const prods = ['E1', 'E2', 'E3'].map((t) => seedProjectAndRun(tmpDir, t, 'ltx-2.3-hq-a'))
    const pricesByGpu: Record<string, number> = {
      'NVIDIA L40': 0.72,
      'NVIDIA L40S': 0.82,
      'NVIDIA RTX 6000 Ada Generation': 1.11,
    }
    const gpuStock = new Map<string, number>([
      ['NVIDIA L40', 1],
      ['NVIDIA L40S', 1],
      ['NVIDIA RTX 6000 Ada Generation', 1],
    ])
    const hiredPrices: number[] = []
    let activeNow = 0
    let peakActive = 0
    let peakAggregateUsd = 0

    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [],
      listGpuTypes: async () =>
        Object.entries(pricesByGpu).map(([id, price]) => ({
          id,
          name: id,
          memory: id.includes('4500') ? 32 : 48,
          price: { secure: price },
          availability: (gpuStock.get(id) ?? 0) > 0 ? 'HIGH' : 'NONE',
        })),
      listDataCenters: async () => [
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability: Object.keys(pricesByGpu)
            .filter((id) => (gpuStock.get(id) ?? 0) > 0)
            .map((id) => ({ id, availability: 'HIGH' })),
        },
      ],
      createPod: async (req: { name: string; gpu: { id: string } }) => {
        const left = gpuStock.get(req.gpu.id) ?? 0
        if (left <= 0) throw new Error(`400: No instances available for ${req.gpu.id} (sem capacidade)`)
        gpuStock.set(req.gpu.id, left - 1)
        const price = pricesByGpu[req.gpu.id]!
        hiredPrices.push(price)
        activeNow += 1
        peakActive = Math.max(peakActive, activeNow)
        const id = `pod-e-${hiredPrices.length}`
        return makeV2Pod({
          id,
          name: req.name,
          gpuId: req.gpu.id,
          vramGb: req.gpu.id.includes('4500') ? 32 : 48,
          cost: price,
          dataCenterId: 'US-TX-3',
        })
      },
      getPod: async (podId: string) =>
        makeV2Pod({
          id: podId,
          name: `pod-${podId}`,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.82,
          dataCenterId: 'US-TX-3',
          status: 'TERMINATED',
        }),
      stopPod: async (podId: string) => ({ id: podId, status: 'EXITED' }),
      terminatePod: async (podId: string) => {
        activeNow = Math.max(0, activeNow - 1)
        return { id: podId, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    telemetryStore.subscribe((st) => {
      peakAggregateUsd = Math.max(peakAggregateUsd, st.aggregateHourlyCostUsd)
    })

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-test-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: () =>
        makeMockComfyClient({
          gpuName: 'NVIDIA RTX 6000 Ada Generation',
          vramGb: 48,
          requiredClasses,
          renderDelayMs: 110,
        }),
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      availabilityRetryIntervalMs: 10,
      maxAvailabilityRetries: 3,
      probeVideo: async () => ({ durationSec: 5, hasVideo: true, hasAudio: true, width: 1280, height: 720, codec: 'h264' }),
    })

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: {
        executeLipsyncBatch: (inp) => service.executeLipsyncBatch({ ...inp, requireBoundInputs: false }),
        teardownRetainedSession: (sess, opts) => service.teardownRetainedSession(sess, opts),
      },
      tempPodRegistry: registry,
      bindingStore,
    })

    for (const p of prods) {
      coordinator.enqueueProjectBatch({
        ownerUserId: p.owner,
        projectId: p.project.id,
        runId: p.run.id,
        projectName: p.project.name,
        workflowPreset: 'ltx-2.3-hq-a',
        allowTemporaryPodCreation: true,
        useNetworkVolume: false,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        scenes: [
          {
            requestId: `req-${p.run.id}-1`,
            sceneNumber: 1,
            sceneId: 'V01',
            prompt: 'Exact 1.11 cap test',
            imagePath: p.imgPath,
            audioPath: p.wavPath,
            audioDurationSec: 5,
          },
        ],
      })
    }

    await waitFor(() => !coordinator.isRunning() && coordinator.getSnapshot().items.every((i) => i.status === 'completed'))

    expect(hiredPrices.sort((a, b) => a - b)).toEqual([0.72, 0.82, 1.11])
    expect(peakActive).toBe(3)
    expect(peakAggregateUsd).toBeGreaterThan(RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR) // 2.65/h agregado permitido pois cada Pod <= 1.11/h
  })

  // =========================================================================
  // CENÁRIO F — GPU barata porém incompatível com workflow (sem downgrade de qualidade)
  // =========================================================================
  it('Cenário F: descarta GPU abaixo do teto incompatível com LTX-2.3 HQ-A (24 GB / Turing / AMD) sem rebaixar qualidade; aceita 24 GB em LTX-2.3 Original', () => {
    const cheapIncompatibleCatalog = [
      {
        id: 'NVIDIA GeForce RTX 4090',
        name: 'RTX 4090',
        memoryGb: 24,
        securePrice: 0.44,
        communityPrice: 0.39,
        availability: 'HIGH',
      },
      {
        id: 'Quadro RTX 6000',
        name: 'Quadro RTX 6000 (Turing)',
        memoryGb: 24,
        securePrice: 0.35,
        communityPrice: 0.35,
        availability: 'HIGH',
      },
      {
        id: 'AMD Instinct MI300X',
        name: 'AMD MI300X',
        memoryGb: 192,
        securePrice: 0.85,
        communityPrice: null,
        availability: 'HIGH',
      },
    ]

    const dataCenters = [
      {
        id: 'US-TX-3',
        region: 'US',
        gpuAvailability: cheapIncompatibleCatalog.map((g) => ({
          id: g.id,
          availability: 'HIGH',
        })),
      },
    ]

    // HQ-A exige >= 48 GB + FP8 nativo e CUDA compatível → todas descartadas, ZERO downgrade automático!
    const hqPlan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      useNetworkVolume: false,
      pods: [],
      networkVolumes: [],
      gpuCatalog: cheapIncompatibleCatalog,
      dataCenters,
    })

    expect(hqPlan.workflowPreset).toBe('ltx-2.3-hq-a')
    expect(hqPlan.minVramGb).toBe(48)
    expect(hqPlan.selected).toBeNull()
    expect(hqPlan.discarded.some((d) => d.gpuId === 'NVIDIA GeForce RTX 4090' && d.reasonCode === 'INSUFFICIENT_VRAM')).toBe(true)
    expect(hqPlan.discarded.some((d) => d.gpuId === 'AMD Instinct MI300X' && d.reasonCode === 'INCOMPATIBLE_ARCHITECTURE')).toBe(true)

    // Já no LTX-2.3 Original (validado para >= 24 GB), RTX 4090 é elegível (e AMD/Turing seguem rejeitadas)
    const origPlan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3',
      maxUsdPerHour: 1.11,
      useNetworkVolume: false,
      pods: [],
      networkVolumes: [],
      gpuCatalog: cheapIncompatibleCatalog,
      dataCenters,
    })

    expect(origPlan.minVramGb).toBe(24)
    expect(origPlan.selected?.gpuId).toBe('NVIDIA GeForce RTX 4090')
  })

  // =========================================================================
  // CENÁRIO G — Falha de Pod na Produção A isolada; B e C continuam normalmente
  // =========================================================================
  it('Cenário G: falha de Pod na Produção A isola o impacto, recupera sem duplicar cena concluída e não afeta Produções B e C', async () => {
    const pA = seedProjectAndRun(tmpDir, 'G-A', 'ltx-2.3-hq-a')
    const pB = seedProjectAndRun(tmpDir, 'G-B', 'ltx-2.3-hq-a')
    const pC = seedProjectAndRun(tmpDir, 'G-C', 'ltx-2.3-hq-a')

    let podSeq = 0
    let firstPodOfAId: string | null = null
    let failedOnceOnFirstPodOfA = false
    const podCreatedForRun = new Map<string, string[]>()
    const terminatedPods: string[] = []
    let sawRecoveringWithoutAlert = false

    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [],
      listGpuTypes: async () => [
        {
          id: 'NVIDIA L40S',
          name: 'NVIDIA L40S',
          memory: 48,
          price: { secure: 0.79 },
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
        podSeq += 1
        const id = `pod-g-${podSeq}`
        const matchedRun = [pA, pB, pC].find((p) =>
          req.name.includes(p.run.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 6)),
        )
        if (matchedRun) {
          const list = podCreatedForRun.get(matchedRun.run.id) ?? []
          list.push(id)
          podCreatedForRun.set(matchedRun.run.id, list)
          if (matchedRun.run.id === pA.run.id && !firstPodOfAId) {
            firstPodOfAId = id
          }
        }
        return makeV2Pod({
          id,
          name: req.name,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.79,
          dataCenterId: 'US-TX-3',
        })
      },
      getPod: async (podId: string) =>
        makeV2Pod({
          id: podId,
          name: `pod-${podId}`,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.79,
          dataCenterId: 'US-TX-3',
          status: terminatedPods.includes(podId) ? 'TERMINATED' : 'RUNNING',
        }),
      stopPod: async (podId: string) => ({ id: podId, status: 'EXITED' }),
      terminatePod: async (podId: string) => {
        terminatedPods.push(podId)
        return { id: podId, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    telemetryStore.subscribe((state) => {
      const uiSummary = deriveRunpodMultiGpuPanelSummary(state, pA.run.id)
      if (uiSummary.focusedEnv?.recovering && !uiSummary.shouldShowErrorAlert) {
        sawRecoveringWithoutAlert = true
      }
    })

    const callsByPodUrl = new Map<string, number>()
    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-test-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: (baseUrl) =>
        makeMockComfyClient({
          gpuName: 'NVIDIA L40S',
          vramGb: 48,
          requiredClasses,
          renderDelayMs: 40,
          onQueuePrompt: async () => {
            const callIdx = (callsByPodUrl.get(baseUrl) ?? 0) + 1
            callsByPodUrl.set(baseUrl, callIdx)
            if (firstPodOfAId && baseUrl.includes(firstPodOfAId) && callIdx >= 2) {
              failedOnceOnFirstPodOfA = true
              throw new Error('502 Bad Gateway: Pod morreu durante envio')
            }
            return `pid-${callIdx}-${Math.random().toString(36).slice(2, 6)}`
          },
        }),
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      probeVideo: async () => ({ durationSec: 5, hasVideo: true, hasAudio: true, width: 1280, height: 720, codec: 'h264' }),
    })

    const [resA, resB, resC] = await Promise.all([
      service.executeLipsyncBatch({
        ownerUserId: pA.owner,
        projectId: pA.project.id,
        runId: pA.run.id,
        batchRequestId: 'batch-g-a',
        maxConcurrency: 1,
        workflowSelection: { preset: 'ltx-2.3-hq-a' },
        allowTemporaryPodCreation: true,
        useNetworkVolume: false,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        scenes: [
          { requestId: 'g-a-1', sceneNumber: 1, sceneId: 'V01', prompt: 'A1', imagePath: pA.imgPath, audioPath: pA.wavPath, audioDurationSec: 5 },
          { requestId: 'g-a-2', sceneNumber: 2, sceneId: 'V02', prompt: 'A2', imagePath: pA.imgPath, audioPath: pA.wavPath, audioDurationSec: 5 },
        ],
      }),
      service.executeLipsyncBatch({
        ownerUserId: pB.owner,
        projectId: pB.project.id,
        runId: pB.run.id,
        batchRequestId: 'batch-g-b',
        workflowSelection: { preset: 'ltx-2.3-hq-a' },
        allowTemporaryPodCreation: true,
        useNetworkVolume: false,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        scenes: [
          { requestId: 'g-b-1', sceneNumber: 1, sceneId: 'V01', prompt: 'B1', imagePath: pB.imgPath, audioPath: pB.wavPath, audioDurationSec: 5 },
          { requestId: 'g-b-2', sceneNumber: 2, sceneId: 'V02', prompt: 'B2', imagePath: pB.imgPath, audioPath: pB.wavPath, audioDurationSec: 5 },
        ],
      }),
      service.executeLipsyncBatch({
        ownerUserId: pC.owner,
        projectId: pC.project.id,
        runId: pC.run.id,
        batchRequestId: 'batch-g-c',
        workflowSelection: { preset: 'ltx-2.3-hq-a' },
        allowTemporaryPodCreation: true,
        useNetworkVolume: false,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        scenes: [
          { requestId: 'g-c-1', sceneNumber: 1, sceneId: 'V01', prompt: 'C1', imagePath: pC.imgPath, audioPath: pC.wavPath, audioDurationSec: 5 },
        ],
      }),
    ])

    expect(failedOnceOnFirstPodOfA).toBe(true)
    expect(resA.status).toBe('ok')
    expect(resA.completedCount).toBe(2)
    expect(resB.status).toBe('ok')
    expect(resB.completedCount).toBe(2)
    expect(resC.status).toBe('ok')
    expect(resC.completedCount).toBe(1)

    // Produção A trocou de Pod (2 Pods criados apenas para A); B e C usaram 1 Pod cada sem interrupção
    expect(podCreatedForRun.get(pA.run.id)).toHaveLength(2)
    expect(podCreatedForRun.get(pB.run.id)).toHaveLength(1)
    expect(podCreatedForRun.get(pC.run.id)).toHaveLength(1)
    expect(sawRecoveringWithoutAlert).toBe(true)

    // Cena V01 da Produção A nunca foi regerada (apenas 1 prompt no Pod 1 + 1 prompt no Pod 2 para V02)
    const assetsA = aiStudioRepository.listSceneAssetsByRun(pA.run.id, pA.owner)
    expect(assetsA.filter((a) => a.sceneNumber === 1)).toHaveLength(1)
    expect(assetsA.filter((a) => a.sceneNumber === 2)).toHaveLength(1)
  })

  // =========================================================================
  // CENÁRIO H — Reinicialização do Atlas com múltiplos Pods ativos
  // =========================================================================
  it('Cenário H: ao reiniciar o Atlas, recupera todas as associações persistentes produção ↔ Pod respeitando pausas explícitas', () => {
    const p1 = seedProjectAndRun(tmpDir, 'H1', 'ltx-2.3-hq-a')
    const p2 = seedProjectAndRun(tmpDir, 'H2', 'ltx-2.3-hq-a')
    const pPaused = seedProjectAndRun(tmpDir, 'H3-Paused', 'ltx-2.3')

    bindingStore.upsertBinding({
      runId: p1.run.id,
      ownerUserId: p1.owner,
      projectId: p1.project.id,
      projectName: p1.project.name,
      batchRequestId: 'b-h1',
      workflowPreset: 'ltx-2.3-hq-a',
      podId: 'pod-boot-1',
      podName: 'atlas-pilot-temp-h1',
      gpuType: 'NVIDIA L40S',
      vramGb: 48,
      dataCenterId: 'US-TX-3',
      storageMode: 'network_volume',
      storageVolumeId: 'vol-ltx23',
      storageVolumeName: 'AtlasStudio-LTX23',
      costPerHr: 0.78,
      comfyEndpoint: 'https://pod-boot-1-8188.proxy.runpod.net?token=secret123',
      environmentState: 'rendering',
      preparationPhase: 'rendering',
      preparationMessage: 'Renderizando V02',
    })
    bindingStore.recordSubmittedJob(p1.run.id, {
      requestId: 'h1-v02',
      sceneNumber: 2,
      sceneId: 'V02',
      promptId: 'prompt-h1-v02',
      submittedAt: new Date().toISOString(),
    })
    bindingStore.setPendingJobs(p1.run.id, [
      { requestId: 'h1-v03', sceneNumber: 3, sceneId: 'V03', state: 'queued' },
    ])
    bindingStore.recordGeneratedFile(p1.run.id, {
      requestId: 'h1-v01',
      sceneId: 'V01',
      localPath: path.join(p1.projDir, 'v01.mp4'),
      assetId: 'asset-h1-v01',
      recordedAt: new Date().toISOString(),
    })

    bindingStore.upsertBinding({
      runId: p2.run.id,
      ownerUserId: p2.owner,
      projectId: p2.project.id,
      projectName: p2.project.name,
      batchRequestId: 'b-h2',
      workflowPreset: 'ltx-2.3-hq-a',
      podId: 'pod-boot-2',
      podName: 'atlas-pilot-temp-h2',
      gpuType: 'RTX PRO 4500 Blackwell',
      vramGb: 32,
      dataCenterId: 'EU-RO-1',
      storageMode: 'ephemeral_other_dc',
      costPerHr: 0.72,
      comfyEndpoint: 'https://pod-boot-2-8188.proxy.runpod.net',
      environmentState: 'ready',
      preparationPhase: 'ready',
      preparationMessage: 'Ambiente pronto',
    })

    bindingStore.upsertBinding({
      runId: pPaused.run.id,
      ownerUserId: pPaused.owner,
      projectId: pPaused.project.id,
      projectName: pPaused.project.name,
      batchRequestId: 'b-h3',
      workflowPreset: 'ltx-2.3',
      podId: 'pod-boot-3',
      podName: 'atlas-pilot-temp-h3',
      gpuType: 'RTX 4090',
      vramGb: 24,
      dataCenterId: 'US-GA-2',
      storageMode: 'ephemeral_other_dc',
      costPerHr: 0.55,
      comfyEndpoint: 'https://pod-boot-3-8188.proxy.runpod.net',
      environmentState: 'paused',
      preparationPhase: 'idle',
      preparationMessage: 'Pausada pelo usuário',
    })

    // Simula reinicialização completa criando novas instâncias sobre o mesmo SQLite
    const freshBindingStore = new RunpodProductionBindingStore()
    const freshCoordinator = new ComfyMultiProjectQueueCoordinator({
      bindingStore: freshBindingStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })
    freshCoordinator.pauseRun(pPaused.run.id)

    freshCoordinator.recoverOnBoot({ autoStart: false })
    const recoveredBindings = freshCoordinator.listPersistedProductionBindings()

    expect(recoveredBindings).toHaveLength(2) // apenas p1 e p2 ativos; pPaused preservado como pausado!
    expect(recoveredBindings.map((b) => b.podId).sort()).toEqual(['pod-boot-1', 'pod-boot-2'])
    expect(recoveredBindings.every((b) => b.environmentState === 'recovering')).toBe(true)

    const restoredP1 = freshBindingStore.getByRunId(p1.run.id)!
    expect(restoredP1.podId).toBe('pod-boot-1')
    expect(restoredP1.comfyEndpoint).toBe('https://pod-boot-1-8188.proxy.runpod.net') // segredo sanitizado!
    expect(restoredP1.submittedJobs).toHaveLength(1)
    expect(restoredP1.pendingJobs).toHaveLength(1)
    expect(restoredP1.generatedFiles).toHaveLength(1)
    expect(freshBindingStore.listBusyPodIds().sort()).toEqual(['pod-boot-1', 'pod-boot-2'])
    expect(freshBindingStore.getByRunId(pPaused.run.id)?.environmentState).toBe('paused')
  })

  // =========================================================================
  // CENÁRIO I — Duas solicitações simultâneas para a MESMA produção
  // =========================================================================
  it('Cenário I: duas solicitações simultâneas de provisionamento para a mesma produção criam APENAS 1 Pod (idempotência + bloqueio transacional)', async () => {
    const pI = seedProjectAndRun(tmpDir, 'I', 'ltx-2.3-hq-a')
    let createPodCalls = 0
    const terminatedPods: string[] = []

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
        await new Promise((r) => setTimeout(r, 40))
        createPodCalls += 1
        return makeV2Pod({
          id: `pod-idem-${createPodCalls}`,
          name: req.name,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.78,
          dataCenterId: 'US-TX-3',
        })
      },
      getPod: async (podId: string) =>
        makeV2Pod({
          id: podId,
          name: `pod-${podId}`,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.78,
          dataCenterId: 'US-TX-3',
          status: terminatedPods.includes(podId) ? 'TERMINATED' : 'RUNNING',
        }),
      stopPod: async (podId: string) => ({ id: podId, status: 'EXITED' }),
      terminatePod: async (podId: string) => {
        terminatedPods.push(podId)
        return { id: podId, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-test-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: () =>
        makeMockComfyClient({
          gpuName: 'NVIDIA L40S',
          vramGb: 48,
          requiredClasses,
          renderDelayMs: 50,
        }),
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      probeVideo: async () => ({ durationSec: 5, hasVideo: true, hasAudio: true, width: 1280, height: 720, codec: 'h264' }),
    })

    // I1: Duas chamadas concorrentes diretas para a MESMA produção
    const [r1, r2] = await Promise.all([
      service.executeLipsyncGeneration({
        ownerUserId: pI.owner,
        projectId: pI.project.id,
        runId: pI.run.id,
        sceneNumber: 1,
        sceneId: 'V01',
        requestId: 'idem-direct-1',
        prompt: 'Scene 1',
        imagePath: pI.imgPath,
        audioPath: pI.wavPath,
        audioDurationSec: 5,
        workflowSelection: { preset: 'ltx-2.3-hq-a' },
        allowTemporaryPodCreation: true,
        useNetworkVolume: false,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      }),
      service.executeLipsyncGeneration({
        ownerUserId: pI.owner,
        projectId: pI.project.id,
        runId: pI.run.id,
        sceneNumber: 2,
        sceneId: 'V02',
        requestId: 'idem-direct-2',
        prompt: 'Scene 2',
        imagePath: pI.imgPath,
        audioPath: pI.wavPath,
        audioDurationSec: 5,
        workflowSelection: { preset: 'ltx-2.3-hq-a' },
        allowTemporaryPodCreation: true,
        useNetworkVolume: false,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      }),
    ])

    expect(r1.status).toBe('ok')
    expect(r2.status).toBe('ok')
    expect(createPodCalls).toBe(1) // apenas 1 Pod criado!
    expect(terminatedPods).toEqual(['pod-idem-1']) // encerrado uma única vez ao concluir ambas!

    // I2: Duas chamadas simultâneas de enqueueProjectBatch no coordenador para a MESMA produção
    const pI2 = seedProjectAndRun(tmpDir, 'I2', 'ltx-2.3-hq-a')
    let workerExecutionsForI2 = 0
    const coordinator = new ComfyMultiProjectQueueCoordinator({
      tempPodRegistry: registry,
      bindingStore,
      runner: {
        executeLipsyncBatch: async (inp: ExecuteLipsyncBatchInput): Promise<ComfyLipsyncBatchResult> => {
          workerExecutionsForI2 += 1
          await new Promise((r) => setTimeout(r, 40))
          return {
            status: 'ok',
            batchRequestId: inp.batchRequestId,
            workflowProfileId: 'ltx-2.3-hq-a',
            totalRequested: inp.scenes.length,
            completedCount: inp.scenes.length,
            failedCount: 0,
            skippedCount: 0,
            reusedSingleGpuSession: false,
            podId: 'pod-coord-i2',
            podName: 'atlas-pilot-temp-i2',
            gpuType: 'NVIDIA L40S',
            stopVerified: true,
            tempPodTerminated: true,
            totalEstimatedUsd: 0.05,
            sceneResults: inp.scenes.map((s) => ({
              sceneNumber: s.sceneNumber,
              sceneId: s.sceneId,
              requestId: s.requestId,
              status: 'ok',
            })),
            retainedSession: null,
          }
        },
        teardownRetainedSession: async () => ({
          stopReport: null,
          tempPodCleanup: null,
          runpodBillingSnapshot: null,
        }),
      } as ComfyBatchRunnerLike,
    })

    const e1 = coordinator.enqueueProjectBatch({
      ownerUserId: pI2.owner,
      projectId: pI2.project.id,
      runId: pI2.run.id,
      projectName: pI2.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 'i2-s1', sceneNumber: 1, sceneId: 'V01', prompt: 'S1', imagePath: pI2.imgPath, audioPath: pI2.wavPath, audioDurationSec: 5 }],
    })
    const e2 = coordinator.enqueueProjectBatch({
      ownerUserId: pI2.owner,
      projectId: pI2.project.id,
      runId: pI2.run.id,
      projectName: pI2.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 'i2-s2', sceneNumber: 2, sceneId: 'V02', prompt: 'S2', imagePath: pI2.imgPath, audioPath: pI2.wavPath, audioDurationSec: 5 }],
    })

    expect(e1.id).toBe(e2.id)
    expect(e2.payload.scenes.map((s) => s.sceneNumber).sort((a, b) => a - b)).toEqual([1, 2])
    await waitFor(() => !coordinator.isRunning())
    expect(workerExecutionsForI2).toBe(1)
  })

  // =========================================================================
  // CENÁRIO J — Conclusão: reaproveitamento imediato OU encerramento imediato (nunca toca Pod manual)
  // =========================================================================
  it('Cenário J: ao concluir produção, reaproveita Pod imediatamente para produção em espera compatível e encerra ao não haver mais demanda (preservando Pod manual)', async () => {
    const pJ1 = seedProjectAndRun(tmpDir, 'J1', 'ltx-2.3-hq-a')
    const pJ2 = seedProjectAndRun(tmpDir, 'J2', 'ltx-2.3-hq-a')
    let gpuCapacity = 1 // Somente 1 GPU física disponível → J2 entra em espera e recebe handoff imediato de J1!
    const createdPods: string[] = []
    const stoppedPods = new Set<string>()
    const terminatedPods: string[] = []
    let releaseFirstPrompt!: () => void
    const firstRunCanFinish = new Promise<void>((resolve) => {
      releaseFirstPrompt = resolve
    })
    let promptSequence = 0

    const fakeRp = {
      listPods: async () => [
        // Pod manual do usuário que JAMAIS deve ser encerrado ou usado
        makeV2Pod({
          id: 'pod-manual-user-99',
          name: 'meu-pod-manual-pessoal',
          gpuId: 'NVIDIA RTX 6000 Ada Generation',
          vramGb: 48,
          cost: 0.75,
          dataCenterId: 'US-TX-3',
        }),
      ],
      listNetworkVolumes: async () => [],
      listGpuTypes: async () => [
        {
          id: 'NVIDIA L40S',
          name: 'NVIDIA L40S',
          memory: 48,
          price: { secure: 0.78 },
          availability: gpuCapacity > 0 ? 'HIGH' : 'NONE',
        },
      ],
      listDataCenters: async () => [
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability: gpuCapacity > 0 ? [{ id: 'NVIDIA L40S', availability: 'HIGH' }] : [],
        },
      ],
      createPod: async (req: { name: string }) => {
        if (gpuCapacity <= 0) {
          throw new Error('400: No instances available (sem capacidade)')
        }
        gpuCapacity -= 1
        const id = `pod-j-${createdPods.length + 1}`
        createdPods.push(id)
        return makeV2Pod({
          id,
          name: req.name,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.78,
          dataCenterId: 'US-TX-3',
        })
      },
      getPod: async (podId: string) =>
        makeV2Pod({
          id: podId,
          name: `pod-${podId}`,
          gpuId: 'NVIDIA L40S',
          vramGb: 48,
          cost: 0.78,
          dataCenterId: 'US-TX-3',
          status: terminatedPods.includes(podId) ? 'TERMINATED' : stoppedPods.has(podId) ? 'EXITED' : 'RUNNING',
        }),
      stopPod: async (podId: string) => {
        stoppedPods.add(podId)
        return { id: podId, status: 'EXITED' }
      },
      terminatePod: async (podId: string) => {
        terminatedPods.push(podId)
        return { id: podId, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-test-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: () =>
        makeMockComfyClient({
          gpuName: 'NVIDIA L40S',
          vramGb: 48,
          requiredClasses,
          onQueuePrompt: async () => {
            const promptNumber = ++promptSequence
            if (promptNumber === 1) await firstRunCanFinish
            return `prompt-j-${promptNumber}`
          },
        }),
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      availabilityRetryIntervalMs: 3_000,
      maxAvailabilityRetries: 4,
      probeVideo: async () => ({ durationSec: 5, hasVideo: true, hasAudio: true, width: 1280, height: 720, codec: 'h264' }),
    })

    const j1Promise = service.executeLipsyncBatch({
      ownerUserId: pJ1.owner,
      projectId: pJ1.project.id,
      runId: pJ1.run.id,
      batchRequestId: 'batch-j1',
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 'j1-1', sceneNumber: 1, sceneId: 'V01', prompt: 'J1', imagePath: pJ1.imgPath, audioPath: pJ1.wavPath, audioDurationSec: 5 }],
    })
    let j2Promise: Promise<ComfyLipsyncBatchResult>
    try {
      await waitFor(() => promptSequence === 1)
      j2Promise = service.executeLipsyncBatch({
        ownerUserId: pJ2.owner,
        projectId: pJ2.project.id,
        runId: pJ2.run.id,
        batchRequestId: 'batch-j2',
        workflowSelection: { preset: 'ltx-2.3-hq-a' },
        allowTemporaryPodCreation: true,
        useNetworkVolume: false,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        scenes: [{ requestId: 'j2-1', sceneNumber: 1, sceneId: 'V01', prompt: 'J2', imagePath: pJ2.imgPath, audioPath: pJ2.wavPath, audioDurationSec: 5 }],
      })
      await waitFor(() => bindingStore.getByRunId(pJ2.run.id)?.environmentState === 'waiting_gpu')
    } finally {
      releaseFirstPrompt()
    }

    const [resJ1, resJ2] = await Promise.all([j1Promise, j2Promise])

    expect(resJ1.status).toBe('ok')
    expect(resJ2.status).toBe('ok')
    expect(createdPods).toEqual(['pod-j-1']) // Pod único reaproveitado por J2!
    expect(resJ2.podId).toBe('pod-j-1')
    expect([...stoppedPods]).toEqual(['pod-j-1'])
    expect(terminatedPods).toEqual(['pod-j-1']) // Encerrado imediatamente após J2 (sem mais demanda)!
    expect(terminatedPods).not.toContain('pod-manual-user-99') // Pod manual intocado!
  })

  // =========================================================================
  // CENÁRIO K — 10 produções simultâneas sem limite artificial interno
  // =========================================================================
  it('Cenário K: 10 produções simultâneas provisionam 10 Pods independentes em paralelo (nenhum limite artificial interno)', async () => {
    const prods = Array.from({ length: 10 }, (_, idx) =>
      seedProjectAndRun(tmpDir, `K${idx + 1}`, 'ltx-2.3-hq-a'),
    )
    let activeWorkers = 0
    let peakConcurrentWorkers = 0
    const createdPods: string[] = []
    const terminatedPods: string[] = []
    const peakQueuedPerPod = new Map<string, number>()

    const fakeRunner: ComfyBatchRunnerLike = {
      executeLipsyncBatch: async (inp: ExecuteLipsyncBatchInput): Promise<ComfyLipsyncBatchResult> => {
        activeWorkers += 1
        peakConcurrentWorkers = Math.max(peakConcurrentWorkers, activeWorkers)
        const podId = `pod-k-${createdPods.length + 1}`
        createdPods.push(podId)
        const maxPerEnv = Math.min(3, inp.scenes.length)
        peakQueuedPerPod.set(podId, maxPerEnv)
        await new Promise((r) => setTimeout(r, 90))
        activeWorkers -= 1
        const sess: ActiveLipsyncGpuSession = {
          comfyUrl: `https://${podId}-8188.proxy.runpod.net`,
          authToken: 'tok',
          selectedPod: { id: podId, name: `atlas-pilot-temp-${podId}`, status: 'RUNNING', gpuType: 'NVIDIA L40S', vramGb: 48, costPerHr: 0.78, dataCenterId: 'US-TX-3' },
          runpodClient: null,
          startedPodId: null,
          createdTempPodId: podId,
          createdTempPodName: `atlas-pilot-temp-${podId}`,
          provisioningReport: null,
          leaseAccruedUsdAtStart: 0,
          workflowPreset: 'ltx-2.3-hq-a',
          storageMode: 'network_volume',
          networkVolumeId: 'vol-k',
        }
        const keep = inp.shouldKeepSessionAlive?.(sess) ?? false
        if (!keep) terminatedPods.push(podId)
        return {
          status: 'ok',
          batchRequestId: inp.batchRequestId,
          workflowProfileId: 'ltx-2.3-hq-a',
          totalRequested: inp.scenes.length,
          completedCount: inp.scenes.length,
          failedCount: 0,
          skippedCount: 0,
          reusedSingleGpuSession: false,
          podId,
          podName: sess.createdTempPodName,
          gpuType: 'NVIDIA L40S',
          stopVerified: !keep,
          tempPodTerminated: !keep,
          totalEstimatedUsd: 0.05,
          sceneResults: inp.scenes.map((s) => ({
            sceneNumber: s.sceneNumber,
            sceneId: s.sceneId,
            requestId: s.requestId,
            status: 'ok',
          })),
          retainedSession: keep ? sess : null,
        }
      },
      teardownRetainedSession: async (sess) => {
        if (sess.createdTempPodId) terminatedPods.push(sess.createdTempPodId)
        return { stopReport: null, tempPodCleanup: null, runpodBillingSnapshot: null }
      },
    }

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: fakeRunner,
      tempPodRegistry: registry,
      bindingStore,
    })

    for (const p of prods) {
      coordinator.enqueueProjectBatch({
        ownerUserId: p.owner,
        projectId: p.project.id,
        runId: p.run.id,
        projectName: p.project.name,
        workflowPreset: 'ltx-2.3-hq-a',
        allowTemporaryPodCreation: true,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        scenes: [1, 2, 3, 4].map((n) => ({
          requestId: `k-${p.run.id}-${n}`,
          sceneNumber: n,
          sceneId: `V0${n}`,
          prompt: `Scene ${n}`,
          imagePath: p.imgPath,
          audioPath: p.wavPath,
          audioDurationSec: 5,
        })),
      })
    }

    await waitFor(() => !coordinator.isRunning() && coordinator.getSnapshot().items.every((i) => i.status === 'completed'))

    expect(createdPods).toHaveLength(10)
    expect(peakConcurrentWorkers).toBe(10) // TODAS as 10 rodaram simultaneamente sem limite artificial!
    expect([...peakQueuedPerPod.values()].every((q) => q === 3)).toBe(true) // 3 cenas por ambiente ComfyUI (não global)
    expect(terminatedPods).toHaveLength(10)
  })

  // =========================================================================
  // CENÁRIO L — Múltiplos Pods montando o mesmo storage compartilhado
  // =========================================================================
  it('Cenário L: storage compartilhado entre múltiplos Pods isola inputs/outputs/limpeza e serializa instalações concorrentes', async () => {
    // L1: Comando de limpeza isolado JAMAIS executa wipe global em storage compartilhado
    const sharedCleanupCmd = buildLtx25TempCleanupCommand('abc123def456', {
      sharedStorage: true,
      uploadPrefix: 'atlas_abc123def456',
      outputSubpath: 'atlas/runA_abc123def456',
    })
    expect(sharedCleanupCmd).toContain('atlas_abc123def456*')
    expect(sharedCleanupCmd).toContain('atlas/runA_abc123def456')
    expect(sharedCleanupCmd).not.toContain('output/atlas/*')
    expect(sharedCleanupCmd).not.toContain('"$base"/temp/*')
    expect(sharedCleanupCmd).not.toContain('models/*/*.part')

    // L2: Script de download em storage compartilhado usa trava atômica no próprio volume ($M/.atlas_ltx23_dl.lock) + .part por Pod
    const sharedDlCmd = buildLtx23ExecDownloadCommand([LTX_2_3_VERIFIED_MODEL_MANIFEST[0]!], {
      sharedVolumeLock: true,
      podId: 'pod-vol-1',
    })
    expect(sharedDlCmd).toContain('K="$M/.atlas_ltx23_dl.lock"')
    expect(sharedDlCmd).toContain('WAITING_SHARED_VOLUME_LOCK')
    expect(sharedDlCmd).toContain('.pod-vol-1.part')
    expect(sharedDlCmd).toContain('atlas-ltx23-bootstrap-pod-vol-1.log')

    // L3: Dois Pods montando o MESMO Network Volume serializam escrita de modelos (maxConcurrent=1),
    // enquanto dois Pods efêmeros (networkVolumeId=null) baixam em paralelo (maxConcurrent=2)!
    const workflow = getBuiltInComfyWorkflow('ltx-2.3-hq-a').workflow
    let activeSharedDownloads = 0
    let maxSharedDownloads = 0
    const makeSlowInstallClient = (onStartDownload: () => Promise<void>) => {
      const installed = new Set<string>()
      return {
        systemStatsRaw: async () => ({
          system: { comfyui_version: '0.44.0', pytorch_version: '2.7.0+cu128', python_version: '3.12' },
          devices: [{ name: 'NVIDIA L40S', vram_total: 48 * 1024 ** 3, vram_free: 44 * 1024 ** 3 }],
        }),
        listObjectInfoClassTypes: async () => requiredClasses,
        listModelFolders: async () => ['checkpoints', 'loras', 'text_encoders', 'latent_upscale_models'],
        listModels: async (folder: string) =>
          [...installed].filter((k) => k.startsWith(`${folder}/`)).map((k) => k.slice(folder.length + 1)),
        queueManagerModelInstall: async (m: { filename: string; save_path: string }) => {
          installed.add(`${m.save_path}/${m.filename}`)
        },
        startManagerQueue: async () => {
          await onStartDownload()
        },
      } as unknown as ComfyClient
    }

    const [sv1, sv2] = await Promise.all([
      inspectAndProvisionLtxPod({
        preset: 'ltx-2.3-hq-a',
        podId: 'pod-shared-1',
        networkVolumeId: 'vol-shared-lock-test',
        baseUrl: 'https://pod-shared-1-8188.proxy.runpod.net',
        workflow,
        client: makeSlowInstallClient(async () => {
          activeSharedDownloads += 1
          maxSharedDownloads = Math.max(maxSharedDownloads, activeSharedDownloads)
          await new Promise((r) => setTimeout(r, 60))
          activeSharedDownloads -= 1
        }),
        pollIntervalMs: 5,
        timeoutMs: 5_000,
      }),
      inspectAndProvisionLtxPod({
        preset: 'ltx-2.3-hq-a',
        podId: 'pod-shared-2',
        networkVolumeId: 'vol-shared-lock-test',
        baseUrl: 'https://pod-shared-2-8188.proxy.runpod.net',
        workflow,
        client: makeSlowInstallClient(async () => {
          activeSharedDownloads += 1
          maxSharedDownloads = Math.max(maxSharedDownloads, activeSharedDownloads)
          await new Promise((r) => setTimeout(r, 60))
          activeSharedDownloads -= 1
        }),
        pollIntervalMs: 5,
        timeoutMs: 5_000,
      }),
    ])

    expect(sv1.ok).toBe(true)
    expect(sv2.ok).toBe(true)
    expect(maxSharedDownloads).toBe(1) // Escrita concorrente no mesmo volume bloqueada!

    // Agora 2 Pods efêmeros (sem volume compartilhado) baixam em paralelo sem se bloquearem!
    let activeEphemeralDownloads = 0
    let maxEphemeralDownloads = 0
    const [ep1, ep2] = await Promise.all([
      inspectAndProvisionLtxPod({
        preset: 'ltx-2.3-hq-a',
        podId: 'pod-eph-1',
        networkVolumeId: null,
        baseUrl: 'https://pod-eph-1-8188.proxy.runpod.net',
        workflow,
        client: makeSlowInstallClient(async () => {
          activeEphemeralDownloads += 1
          maxEphemeralDownloads = Math.max(maxEphemeralDownloads, activeEphemeralDownloads)
          await new Promise((r) => setTimeout(r, 60))
          activeEphemeralDownloads -= 1
        }),
        pollIntervalMs: 5,
        timeoutMs: 5_000,
      }),
      inspectAndProvisionLtxPod({
        preset: 'ltx-2.3-hq-a',
        podId: 'pod-eph-2',
        networkVolumeId: null,
        baseUrl: 'https://pod-eph-2-8188.proxy.runpod.net',
        workflow,
        client: makeSlowInstallClient(async () => {
          activeEphemeralDownloads += 1
          maxEphemeralDownloads = Math.max(maxEphemeralDownloads, activeEphemeralDownloads)
          await new Promise((r) => setTimeout(r, 60))
          activeEphemeralDownloads -= 1
        }),
        pollIntervalMs: 5,
        timeoutMs: 5_000,
      }),
    ])

    expect(ep1.ok).toBe(true)
    expect(ep2.ok).toBe(true)
    expect(maxEphemeralDownloads).toBe(2) // Pods temporários paralelos sem gargalo!
  })

  // =========================================================================
  // CENÁRIO M — 0 GPUs elegíveis para Produção A não bloqueia Produção B
  // =========================================================================
  it('Cenário M: quando 0 GPUs elegíveis existem para Produção A (HQ-A), ela aguarda e reconsulta automaticamente sem bloquear Produção B (Original 24 GB)', async () => {
    const pA = seedProjectAndRun(tmpDir, 'M-A-HQ', 'ltx-2.3-hq-a') // exige >= 32 GB
    const pB = seedProjectAndRun(tmpDir, 'M-B-Orig', 'ltx-2.3') // aceita 24 GB
    let hqGpuAvailableNow = false
    let pBFinishedAt = 0
    let pAStartedPodAt = 0
    let pASawWaiting = false
    const terminatedPods: string[] = []
    const stoppedPods = new Set<string>()

    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [],
      listGpuTypes: async () => [
        {
          id: 'NVIDIA GeForce RTX 4090',
          name: 'RTX 4090',
          memory: 24,
          price: { secure: 0.55, community: 0.49 },
          availability: 'HIGH',
        },
        ...(hqGpuAvailableNow
          ? [
              {
                id: 'NVIDIA L40S',
                name: 'NVIDIA L40S',
                memory: 48,
                price: { secure: 0.99 },
                availability: 'HIGH',
              },
            ]
          : []),
      ],
      listDataCenters: async () => [
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability: [
            { id: 'NVIDIA GeForce RTX 4090', availability: 'HIGH' },
            ...(hqGpuAvailableNow ? [{ id: 'NVIDIA L40S', availability: 'HIGH' }] : []),
          ],
        },
      ],
      createPod: async (req: { name: string; gpu: { id: string } }) => {
        const is4090 = req.gpu.id.includes('4090')
        if (!is4090) {
          pAStartedPodAt = Date.now()
        }
        return makeV2Pod({
          id: `pod-m-${is4090 ? 'b' : 'a'}`,
          name: req.name,
          gpuId: req.gpu.id,
          vramGb: is4090 ? 24 : 48,
          cost: is4090 ? 0.55 : 0.99,
          dataCenterId: 'US-TX-3',
        })
      },
      getPod: async (podId: string) =>
        makeV2Pod({
          id: podId,
          name: `pod-${podId}`,
          gpuId: podId.endsWith('-b') ? 'NVIDIA GeForce RTX 4090' : 'NVIDIA L40S',
          vramGb: podId.endsWith('-b') ? 24 : 48,
          cost: podId.endsWith('-b') ? 0.55 : 0.99,
          dataCenterId: 'US-TX-3',
          status: terminatedPods.includes(podId)
            ? 'TERMINATED'
            : stoppedPods.has(podId)
              ? 'EXITED'
              : 'RUNNING',
        }),
      stopPod: async (podId: string) => {
        stoppedPods.add(podId)
        return { id: podId, status: 'EXITED' }
      },
      terminatePod: async (podId: string) => {
        terminatedPods.push(podId)
        return { id: podId, status: 'TERMINATED' }
      },
      listPodBilling: async () => ({ items: [] }),
    } as unknown as RunpodClientV2

    telemetryStore.subscribe((st) => {
      const envA = st.activeEnvironments.find((e) => e.runId === pA.run.id)
      if (envA?.preparationPhase === 'waiting_gpu_availability') {
        pASawWaiting = true
      }
    })

    const service = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp-test-key',
      telemetryStore,
      bindingStore,
      tempPodRegistry: registry,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      createRunpodClient: () => fakeRp,
      createComfyClient: () =>
        makeMockComfyClient({
          gpuName: 'NVIDIA L40S',
          vramGb: 48,
          requiredClasses,
          renderDelayMs: 30,
        }),
      skipProvisioning: true,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      availabilityRetryIntervalMs: 30,
      maxAvailabilityRetries: 40,
      probeVideo: async () => ({ durationSec: 5, hasVideo: true, hasAudio: true, width: 1280, height: 720, codec: 'h264' }),
    })

    const pAPromise = service.executeLipsyncBatch({
      ownerUserId: pA.owner,
      projectId: pA.project.id,
      runId: pA.run.id,
      batchRequestId: 'batch-m-a',
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      useNetworkVolume: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 'm-a-1', sceneNumber: 1, sceneId: 'V01', prompt: 'HQ', imagePath: pA.imgPath, audioPath: pA.wavPath, audioDurationSec: 5 }],
    })

    const pBPromise = service
      .executeLipsyncBatch({
        ownerUserId: pB.owner,
        projectId: pB.project.id,
        runId: pB.run.id,
        batchRequestId: 'batch-m-b',
        workflowSelection: { preset: 'ltx-2.3' },
        allowTemporaryPodCreation: true,
        useNetworkVolume: false,
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        scenes: [{ requestId: 'm-b-1', sceneNumber: 1, sceneId: 'V01', prompt: 'Orig', imagePath: pB.imgPath, audioPath: pB.wavPath, audioDurationSec: 5 }],
      })
      .then((res) => {
        pBFinishedAt = Date.now()
        // Assim que Produção B conclui (sem jamais ser bloqueada por A), disponibiliza L40S para A retomar!
        hqGpuAvailableNow = true
        return res
      })

    const [resA, resB] = await Promise.all([pAPromise, pBPromise])

    expect(resB.status).toBe('ok')
    expect(resB.gpuType).toBe('NVIDIA GeForce RTX 4090')
    expect(pASawWaiting).toBe(true)
    expect(resA.status).toBe('ok')
    expect(resA.gpuType).toBe('NVIDIA L40S')
    expect(pBFinishedAt).toBeGreaterThan(0)
    expect(pAStartedPodAt).toBeGreaterThanOrEqual(pBFinishedAt - 5)
  })

  // =========================================================================
  // SEÇÃO 11 — Interface Multi-GPU: agregação, isolamento e supressão de alerta recuperável
  // =========================================================================
  it('Seção 11 (UI): agrega múltiplos ambientes ativos, calcula custo horário agregado exato e suprime alerta humano durante recuperação', () => {
    telemetryStore.upsertRunEnvironment('run-ui-1', {
      projectId: 'p1',
      projectName: 'Clipe Aurora',
      podId: 'pod-ui-1',
      gpuId: 'NVIDIA RTX PRO 4500 Blackwell',
      gpuDisplayName: 'RTX PRO 4500 Blackwell',
      vramGb: 32,
      dataCenterId: 'US-TX-3',
      storageMode: 'network_volume',
      storageName: 'AtlasStudio-LTX23',
      hourlyPriceUsd: 0.72,
      priceConfirmed: true,
      preparationPhase: 'rendering',
      preparationMessage: 'Renderizando cenas no ComfyUI',
      renderingScenesCount: 3,
      queuedScenesCount: 5,
      completedScenesCount: 2,
      totalScenesCount: 10,
      recovering: false,
      error: null,
    })
    telemetryStore.upsertRunEnvironment('run-ui-2', {
      projectId: 'p2',
      projectName: 'Clipe Horizonte',
      podId: 'pod-ui-2',
      gpuId: 'NVIDIA L40S',
      gpuDisplayName: 'NVIDIA L40S',
      vramGb: 48,
      dataCenterId: 'EU-RO-1',
      storageMode: 'ephemeral_other_dc',
      hourlyPriceUsd: 0.82,
      priceConfirmed: true,
      preparationPhase: 'downloading_models',
      preparationMessage: 'Baixando modelos verificados',
      renderingScenesCount: 0,
      queuedScenesCount: 6,
      totalScenesCount: 6,
      downloadProgress: {
        active: true,
        totalFiles: 5,
        completedFiles: 2,
        totalBytes: 40 * 1024 ** 3,
        downloadedBytes: 20 * 1024 ** 3,
        percent: 50,
        speedBytesPerSec: 120 * 1024 ** 2,
        etaSeconds: 170,
        files: [],
        updatedAt: new Date().toISOString(),
      },
      recovering: false,
      error: null,
    })
    telemetryStore.upsertRunEnvironment('run-ui-3', {
      projectId: 'p3',
      projectName: 'Clipe Véspera',
      podId: 'pod-ui-3',
      gpuId: 'NVIDIA RTX 6000 Ada Generation',
      gpuDisplayName: 'RTX 6000 Ada',
      vramGb: 48,
      dataCenterId: 'US-GA-2',
      storageMode: 'ephemeral_other_dc',
      hourlyPriceUsd: 1.09,
      priceConfirmed: true,
      preparationPhase: 'evaluating_catalog',
      preparationMessage: 'Pod falhou — selecionando ambiente substituto automaticamente…',
      renderingScenesCount: 0,
      queuedScenesCount: 4,
      recovering: true,
      error: '502 Bad Gateway', // erro recuperável NÃO deve virar alerta humano!
    })

    const live = telemetryStore.getLiveState()
    expect(live.activeGpuCount).toBe(3)
    expect(live.aggregateHourlyCostUsd).toBeCloseTo(2.63, 2)

    const globalSummary = deriveRunpodMultiGpuPanelSummary(live, null)
    expect(globalSummary.activeGpuCount).toBe(3)
    expect(globalSummary.aggregateHourlyCostUsd).toBeCloseTo(2.63, 2)
    expect(globalSummary.totalRenderingScenes).toBe(3)
    expect(globalSummary.totalQueuedScenes).toBe(15)
    expect(globalSummary.anyRecovering).toBe(true)
    expect(globalSummary.shouldShowErrorAlert).toBe(false)

    // Foco na produção 3 em recuperação: sem alerta humano vermelho
    const focus3 = deriveRunpodMultiGpuPanelSummary(live, 'run-ui-3')
    expect(focus3.focusedEnv?.projectName).toBe('Clipe Véspera')
    expect(focus3.shouldShowErrorAlert).toBe(false)
    expect(focus3.effectiveError).toBeNull()

    // Foco na produção 1: preserva seu próprio ambiente sem ser sobrescrito pelas outras
    const focus1 = deriveRunpodMultiGpuPanelSummary(live, 'run-ui-1')
    expect(focus1.focusedEnv?.gpuDisplayName).toBe('RTX PRO 4500 Blackwell')
    expect(focus1.focusedEnv?.renderingScenesCount).toBe(3)

    // Remoção de run-ui-1 preserva run-ui-2 e run-ui-3 intactos!
    telemetryStore.removeRunEnvironment('run-ui-1')
    const afterRemove = telemetryStore.getLiveState()
    expect(afterRemove.source).toBe('active_execution')
    expect(afterRemove.activeGpuCount).toBe(2)
    expect(afterRemove.aggregateHourlyCostUsd).toBeCloseTo(1.91, 2)
  })
})
