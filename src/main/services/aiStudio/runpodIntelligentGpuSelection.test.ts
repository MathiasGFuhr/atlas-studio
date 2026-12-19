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
  getDatabasePath: () => path.join(activeTempDir || os.tmpdir(), 'atlas-gpu-test.db'),
}))

import { projectRepository } from '../../repositories/projectRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { DEFAULT_COMFY_CONFIG, getBuiltInComfyWorkflow, normalizeComfyConfig } from '../../../shared/comfy'
import { workflowRequiredClassTypes } from '../../../shared/runpodLtxCompat'
import {
  LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY,
  LTX_2_3_OFFICIAL_DOCKER_IMAGE,
  LTX_2_3_VERIFIED_MODEL_MANIFEST,
  rankCompatibleRunpodPodsForLipsync,
} from '../../../shared/aiStudio/ltx23Provisioning'
import {
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  calculateRequiredPodDiskPlan,
  clampRunpodMaxUsdPerHour,
  evaluateStorageVolumeCompatibility,
  planIntelligentRunpodGpuSelection,
  revalidateGpuPriceBeforeProvisioning,
  type RunpodDownloadProgressSnapshot,
  type RunpodPreparationPhase,
} from '../../../shared/runpodGpuSelection'
import type { RunpodClientV2 } from '../comfy/runpod/RunpodClientV2'
import type { ComfyClient } from '../comfy/ComfyClient'
import { ComfyLipsyncExecutionService, type ActiveLipsyncGpuSession, type ComfyLipsyncBatchResult, type ExecuteLipsyncBatchInput } from './ComfyLipsyncExecutionService'
import {
  ComfyMultiProjectQueueCoordinator,
  canReuseActiveSessionForSpec,
  type ComfyBatchRunnerLike,
} from './ComfyMultiProjectQueueCoordinator'
import { inspectAndProvisionLtxPod } from './Ltx23PodProvisioningService'
import { RunpodGpuTelemetryStore } from './RunpodGpuTelemetryStore'
import { RunpodPilotWatchdog } from './RunpodPilotWatchdog'
import { RunpodTempPodRegistry } from './RunpodTempPodRegistry'
import { RunpodProductionBindingStore } from './RunpodProductionBindingStore'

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

function seedProjectAndRun(tmpDir: string, tag: string, preset: 'ltx-2.3-hq-a' | 'ltx-2.3' = 'ltx-2.3-hq-a') {
  const owner = 'user-gpu-test'
  const projDir = path.join(tmpDir, `proj-${tag}`)
  fs.mkdirSync(projDir, { recursive: true })
  const project = projectRepository.create({
    name: `Projeto ${tag}`,
    description: 'Teste de seleção inteligente de GPU RunPod',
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
  return { owner, project, run, imgPath, wavPath }
}

function makeHealthyComfyClient(opts: {
  gpuName: string
  vramGb: number
  requiredClasses: string[]
  installedModels?: Set<string>
  onQueueDownload?: (filename: string) => void
  onQueuePrompt?: () => void
}): ComfyClient {
  const installed =
    opts.installedModels ??
    new Set(LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `${m.folder}/${m.filename}`))
  const queued: Array<{ filename: string; save_path: string }> = []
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
    upload: async (_local: string, remoteName: string) => remoteName,
    queuePrompt: async () => {
      opts.onQueuePrompt?.()
      return 'prompt-ok-1'
    },
    history: async () => ({
      status: { status_str: 'success', completed: true },
      outputs: { '341': { videos: [{ filename: 'out_ok.mp4', subfolder: 'atlas', type: 'output' }] } },
    }),
    download: async (_file: unknown, dest: string) => {
      fs.writeFileSync(dest, Buffer.from('MOCK_RENDERED_MP4'))
      return dest
    },
  } as unknown as ComfyClient
}

describe('Seleção Inteligente e Provisionamento Automático de GPUs RunPod (10 cenários obrigatórios)', () => {
  let tmpDir: string
  let telemetryStore: RunpodGpuTelemetryStore
  const requiredClasses = workflowRequiredClassTypes(getBuiltInComfyWorkflow('ltx-2.3-hq-a').workflow)

  beforeEach(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-gpu-sel-'))
    activeTempDir = tmpDir
    activeDb = await createIsolatedTestDb()
    telemetryStore = new RunpodGpuTelemetryStore()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    activeDb = null
    activeTempDir = ''
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  // =========================================================================
  // CENÁRIO 1 — REUTILIZAÇÃO DE POD COMPATÍVEL (PRIORIDADE 1)
  // =========================================================================
  it('1. Prioridade 1 — Reutiliza Pod gerenciado pelo Atlas ativo, compatível e ≤ US$ 1,11/h, preservando Pods manuais e rejeitando Pods > US$ 1,11/h', async () => {
    const { owner, project, run, imgPath, wavPath } = seedProjectAndRun(tmpDir, 'reuse')
    const createdPods: unknown[] = []
    const terminatedPods: string[] = []
    const touchedComfyUrls: string[] = []

    const fakeRp = {
      listPods: async () => [
        // Pod manual do usuário (NUNCA tocar!)
        {
          id: 'manual-pod-1',
          name: 'meu-pod-pessoal-ada',
          status: 'RUNNING',
          ports: ['8188/http'],
          gpu: { id: 'NVIDIA RTX 6000 Ada Generation', count: 1, memory: 48 },
          cost: 0.77,
          dataCenterId: 'US-TX-3',
          image: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
        },
        // Pod Atlas acima do teto absoluto (rejeitado!)
        {
          id: 'atlas-expensive',
          name: 'atlas-pilot-temp-ltx23-exp',
          status: 'RUNNING',
          ports: ['8188/http'],
          gpu: { id: 'NVIDIA H100 PCIe', count: 1, memory: 80 },
          cost: 2.39,
          dataCenterId: 'US-TX-3',
          image: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
        },
        // Pod Atlas ativo, compatível e dentro do limite
        {
          id: 'atlas-active-ok',
          name: 'atlas-pilot-temp-ltx23-active1',
          status: 'RUNNING',
          ports: ['8188/http'],
          gpu: { id: 'NVIDIA L40S', count: 1, memory: 48 },
          cost: 0.86,
          dataCenterId: 'US-CA-2',
          image: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
        },
      ],
      getPod: async (id: string) => ({
        id,
        name: 'atlas-pilot-temp-ltx23-active1',
        status: 'RUNNING',
        ports: ['8188/http'],
        gpu: { id: 'NVIDIA L40S', count: 1, memory: 48 },
        cost: 0.86,
      }),
      listGpuTypes: async () => [
        { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 0.86 }, availability: 'HIGH' },
      ],
      listNetworkVolumes: async () => [],
      listDataCenters: async () => [],
      createPod: async (body: unknown) => {
        createdPods.push(body)
        throw new Error('Não deve criar novo Pod quando existe Pod Atlas ativo compatível')
      },
      terminatePod: async (id: string) => {
        terminatedPods.push(id)
        return { id, status: 'TERMINATED' }
      },
    } as unknown as RunpodClientV2

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_test',
      getComfyAuthToken: () => 'Bearer shared-token',
      createRunpodClient: () => fakeRp,
      createComfyClient: (url) => {
        touchedComfyUrls.push(url)
        return makeHealthyComfyClient({
          gpuName: 'NVIDIA L40S',
          vramGb: 48,
          requiredClasses,
        })
      },
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      telemetryStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-p1-reuse',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Singer under studio light',
      imagePath: imgPath,
      audioPath: wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
    })

    expect(res.status).toBe('ok')
    expect(createdPods).toHaveLength(0)
    // Jamais tocou no Pod manual nem no caro
    expect(touchedComfyUrls.every((u) => u.includes('atlas-active-ok'))).toBe(true)
    // Pod reaproveitado de outro fluxo ativo não foi encerrado por esta execução
    expect(terminatedPods).toEqual([])
    const data = res.data as { selectedPod: { id: string; gpuType: string }; selectionPlan: { discarded: Array<{ podId: string | null; reasonCode: string }> } }
    expect(data.selectedPod.id).toBe('atlas-active-ok')
    expect(data.selectionPlan.discarded).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ podId: 'manual-pod-1', reasonCode: 'NOT_ATLAS_MANAGED' }),
        expect.objectContaining({ podId: 'atlas-expensive', reasonCode: 'OVER_MAX_PRICE' }),
      ]),
    )
  })

  // =========================================================================
  // CENÁRIO 2 — GPU DISPONÍVEL NO STORAGE (PRIORIDADE 2)
  // =========================================================================
  it('2. Prioridade 2 — Seleciona melhor GPU elegível no datacenter do storage compatível LTX-2.3, ignora AtlasStudio-LTX25 e prefere ≥ 48 GB de alto desempenho', () => {
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      useNetworkVolume: true,
      preferredStorageName: 'AtlasStudio-LTX23',
      pods: [],
      networkVolumes: [
        // Legado proibido sem autorização!
        { id: 'vol-ltx25', name: 'AtlasStudio-LTX25', sizeGb: 100, dataCenterId: 'US-TX-3' },
        // Volume genérico não presumido compatível!
        { id: 'vol-generic', name: 'meus-backups', sizeGb: 200, dataCenterId: 'US-IL-1' },
        // Volume compatível LTX-2.3
        { id: 'vol-ltx23', name: 'AtlasStudio-LTX23', sizeGb: 120, dataCenterId: 'US-CA-2' },
      ],
      gpuCatalog: [
        // Mais barata, mas Ampere sem FP8 (mais lenta)
        { id: 'NVIDIA A40', name: 'A40', memoryGb: 48, securePrice: 0.4, communityPrice: 0.35, availability: 'HIGH' },
        // Ada 48 GB alto desempenho + FP8 nativo + excelente custo-benefício (≤ $1.11/h)
        { id: 'NVIDIA L40S', name: 'L40S', memoryGb: 48, securePrice: 0.86, communityPrice: 0.79, availability: 'HIGH' },
        // Blackwell 32 GB (menor VRAM que 48 GB)
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500 Blackwell', memoryGb: 32, securePrice: 0.64, communityPrice: 0.45, availability: 'HIGH' },
      ],
      dataCenters: [
        {
          id: 'US-CA-2',
          region: 'US',
          gpuAvailability: [
            { id: 'NVIDIA A40', availability: 'HIGH' },
            { id: 'NVIDIA L40S', availability: 'HIGH' },
            { id: 'NVIDIA RTX PRO 4500 Blackwell', availability: 'HIGH' },
          ],
        },
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }],
        },
      ],
      requiredModels: LTX_2_3_VERIFIED_MODEL_MANIFEST,
    })

    // Volume compatível escolhido é exclusivamente AtlasStudio-LTX23
    expect(plan.compatibleStorage?.volumeId).toBe('vol-ltx23')
    expect(plan.allVolumes.find((v) => v.volumeId === 'vol-ltx25')?.compatible).toBe(false)
    expect(plan.allVolumes.find((v) => v.volumeId === 'vol-generic')?.compatible).toBe(false)
    // Prioridade 2 no DC do storage, preferindo L40S 48 GB (não apenas a mais barata A40!)
    expect(plan.selected?.priorityTier).toBe(2)
    expect(plan.selected?.mode).toBe('provision_with_storage')
    expect(plan.selected?.networkVolumeId).toBe('vol-ltx23')
    expect(plan.selected?.dataCenterId).toBe('US-CA-2')
    expect(plan.selected?.gpuId).toBe('NVIDIA L40S')
    expect(plan.selected?.vramGb).toBe(48)
    expect(plan.selected?.needsModelDownload).toBe(false)
  })

  // =========================================================================
  // CENÁRIOS 3 & 4 — STORAGE SEM GPU DISPONÍVEL → SELEÇÃO IMEDIATA EM OUTRO DATACENTER
  // =========================================================================
  it('3 e 4. Storage sem GPU disponível → busca imediata em outro datacenter com disco temporário calculado e sem modificar volumes existentes', async () => {
    const { owner, project, run, imgPath, wavPath } = seedProjectAndRun(tmpDir, 'other-dc')
    const createdPods: Array<Record<string, unknown>> = []
    let volumeMutated = false

    const fakeRp = {
      listPods: async () => [],
      listGpuTypes: async () => [
        { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memory: 48, price: { secure: 0.99 }, availability: 'HIGH' },
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memory: 32, price: { secure: 0.64 }, availability: 'HIGH' },
      ],
      listNetworkVolumes: async () => [
        { id: 'vol-eu-ltx23', name: 'AtlasStudio-LTX23', size: 100, dataCenter: 'EU-RO-1' },
      ],
      listDataCenters: async () => [
        // Datacenter do storage SEM GPU elegível disponível!
        {
          id: 'EU-RO-1',
          region: 'EU',
          gpuAvailability: [
            { id: 'NVIDIA RTX 6000 Ada Generation', availability: 'NONE' },
            { id: 'NVIDIA RTX PRO 4500 Blackwell', availability: 'NONE' },
          ],
        },
        // Outro datacenter COM disponibilidade imediata!
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability: [
            { id: 'NVIDIA RTX 6000 Ada Generation', availability: 'HIGH' },
            { id: 'NVIDIA RTX PRO 4500 Blackwell', availability: 'MEDIUM' },
          ],
        },
      ],
      createPod: async (body: Record<string, unknown>) => {
        createdPods.push(body)
        return {
          id: 'pod-other-dc-1',
          name: body.name,
          status: 'RUNNING',
          ports: ['8188/http'],
          gpu: { id: (body.gpu as { id: string }).id, count: 1, memory: 48 },
          dataCenterId: 'US-TX-3',
          cost: 0.99,
        }
      },
      stopPod: async (id: string) => ({ id, status: 'EXITED' }),
      terminatePod: async (id: string) => ({ id, status: 'TERMINATED' }),
      getPod: async (id: string) => ({ id, status: 'TERMINATED' }),
      deleteNetworkVolume: async () => {
        volumeMutated = true
      },
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_test',
      createRunpodClient: () => fakeRp,
      createComfyClient: () =>
        makeHealthyComfyClient({
          gpuName: 'NVIDIA RTX 6000 Ada Generation',
          vramGb: 48,
          requiredClasses,
        }),
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      telemetryStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-other-dc',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Wide cinematic concert shot',
      imagePath: imgPath,
      audioPath: wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      useNetworkVolume: true,
    })

    expect(res.status).toBe('ok')
    expect(volumeMutated).toBe(false)
    expect(createdPods).toHaveLength(1)
    // Mudou imediatamente para US-TX-3 sem ficar aguardando EU-RO-1
    expect(createdPods[0]?.dataCenterIds).toEqual(['US-TX-3'])
    // Disco temporário calculado suficiente para todos os 5 modelos + margem
    const expectedDisk = calculateRequiredPodDiskPlan(LTX_2_3_VERIFIED_MODEL_MANIFEST)
    expect(createdPods[0]?.mounts).toEqual({
      persistent: { size: expectedDisk.workspaceVolumeGb, path: '/workspace' },
    })
    const data = res.data as { selectionPlan: { priorityNotes: string[]; selected: { priorityTier: number; dataCenterId: string } } }
    expect(data.selectionPlan.selected.priorityTier).toBe(3)
    expect(data.selectionPlan.selected.dataCenterId).toBe('US-TX-3')
    expect(data.selectionPlan.priorityNotes.some((n) => n.includes('EU-RO-1'))).toBe(true)
  })

  // =========================================================================
  // CENÁRIO 5 — DOWNLOAD AUTOMÁTICO, PROGRESSO REAL, DEDUPLICAÇÃO E DEPS
  // =========================================================================
  it('5. Download automático baixa só modelos ausentes/corrompidos, instala deps ausentes, exibe progresso real em bytes e evita downloads duplicados na mesma sessão', async () => {
    // 2 modelos já válidos no disco; 1 corrompido (cabeçalho inválido); 2 ausentes
    const manifest = LTX_2_3_VERIFIED_MODEL_MANIFEST
    const valid1 = manifest[0]!
    const valid2 = manifest[1]!
    const corrupt = manifest[2]!
    const missing1 = manifest[3]!
    const missing2 = manifest[4]!

    const installed = new Set<string>([
      `${valid1.folder}/${valid1.filename}`,
      `${valid2.folder}/${valid2.filename}`,
      `${corrupt.folder}/${corrupt.filename}`,
    ])
    const downloadedTargets: string[] = []
    let pipInstallCalled = false
    let execLaunchCount = 0
    let probeTick = 0
    const phases: RunpodPreparationPhase[] = []
    const progressSnapshots: RunpodDownloadProgressSnapshot[] = []

    const fakeClient = makeHealthyComfyClient({
      gpuName: 'NVIDIA RTX 6000 Ada Generation',
      vramGb: 48,
      requiredClasses,
      installedModels: installed,
    })

    const fakeExecInPod = async (command: string[]) => {
      const cmdStr = command.join(' ')
      if (cmdStr.includes('pip install')) {
        pipInstallCalled = true
        return { exitCode: 0, stdout: 'Successfully installed av soundfile', stderr: '' }
      }
      if (cmdStr.includes('atlas_ltx_dl.sh')) {
        execLaunchCount += 1
        // Decodifica script base64 para validar que SOMENTE os 3 modelos ausentes/corrompidos foram incluídos
        const b64Match = cmdStr.match(/printf '%s' '([^']+)'/)
        if (b64Match) {
          const decoded = Buffer.from(b64Match[1]!, 'base64').toString('utf8')
          for (const asset of manifest) {
            if (decoded.includes(asset.filename)) downloadedTargets.push(asset.filename)
          }
        }
        return { exitCode: 0, stdout: 'STARTED', stderr: '' }
      }
      if (cmdStr.includes('nvidia-smi')) {
        probeTick += 1
        if (probeTick === 1) {
          return {
            exitCode: 0,
            stdout: [
              'CUDA:NVIDIA RTX 6000 Ada Generation, 570.124, 49152 MiB, 8.9',
              'TORCH:torch=2.7.0 cuda=12.8 avail=1 cc=8.9 miss=av,soundfile',
              `DF:${110 * 1024 ** 3}`,
              `HDR:${valid1.filename}=OK`,
              `HDR:${valid2.filename}=OK`,
              `HDR:${corrupt.filename}=BAD`,
              `FSZ:${valid1.filename}=${valid1.expectedSizeBytes}:0`,
              `FSZ:${valid2.filename}=${valid2.expectedSizeBytes}:0`,
              `FSZ:${corrupt.filename}=${corrupt.expectedSizeBytes}:0`,
            ].join('\n'),
            stderr: '',
          }
        }
        if (probeTick === 2) {
          // Progresso parcial real em bytes durante download (.part)
          return {
            exitCode: 0,
            stdout: [
              'CUDA:NVIDIA RTX 6000 Ada Generation, 570.124, 49152 MiB, 8.9',
              'TORCH:torch=2.7.0 cuda=12.8 avail=1 cc=8.9 miss=none',
              `DF:${95 * 1024 ** 3}`,
              `FSZ:${missing1.filename}=0:${Math.round(missing1.expectedSizeBytes * 0.5)}`,
              `FSZ:${missing2.filename}=0:${Math.round(missing2.expectedSizeBytes * 0.4)}`,
            ].join('\n'),
            stderr: '',
          }
        }
        // Conclui downloads com integridade validada (incluindo substituição do arquivo corrompido)
        installed.add(`${corrupt.folder}/${corrupt.filename}`)
        installed.add(`${missing1.folder}/${missing1.filename}`)
        installed.add(`${missing2.folder}/${missing2.filename}`)
        return {
          exitCode: 0,
          stdout: [
            'CUDA:NVIDIA RTX 6000 Ada Generation, 570.124, 49152 MiB, 8.9',
            'TORCH:torch=2.7.0 cuda=12.8 avail=1 cc=8.9 miss=none',
            `DF:${70 * 1024 ** 3}`,
            `HDR:${corrupt.filename}=OK`,
            `FSZ:${corrupt.filename}=${corrupt.expectedSizeBytes}:0`,
            `HDR:${missing1.filename}=OK`,
            `FSZ:${missing1.filename}=${missing1.expectedSizeBytes}:0`,
            `HDR:${missing2.filename}=OK`,
            `FSZ:${missing2.filename}=${missing2.expectedSizeBytes}:0`,
          ].join('\n'),
          stderr: '',
        }
      }
      return { exitCode: 0, stdout: '', stderr: '' }
    }

    // Dispara DUAS chamadas simultâneas no mesmo Pod+preset: deduplicação single-flight impede download duplicado!
    const workflow = getBuiltInComfyWorkflow('ltx-2.3-hq-a').workflow
    const [r1, r2] = await Promise.all([
      inspectAndProvisionLtxPod({
        preset: 'ltx-2.3-hq-a',
        podId: 'pod-dl-dedupe',
        baseUrl: 'https://pod-dl-dedupe-8188.proxy.runpod.net',
        workflow,
        client: fakeClient,
        allowAutoDependencyInstall: true,
        execInPod: fakeExecInPod,
        pollIntervalMs: 5,
        timeoutMs: 10_000,
        onPreparationPhase: (p) => {
          phases.push(p)
        },
        onDownloadProgress: (snap) => {
          progressSnapshots.push(snap)
        },
      }),
      inspectAndProvisionLtxPod({
        preset: 'ltx-2.3-hq-a',
        podId: 'pod-dl-dedupe',
        baseUrl: 'https://pod-dl-dedupe-8188.proxy.runpod.net',
        workflow,
        client: fakeClient,
        allowAutoDependencyInstall: true,
        execInPod: fakeExecInPod,
        pollIntervalMs: 5,
        timeoutMs: 10_000,
      }),
    ])

    expect(r1.ok).toBe(true)
    expect(r2).toBe(r1)
    expect(execLaunchCount).toBe(1) // zero downloads duplicados!
    expect(pipInstallCalled).toBe(true)
    expect(r1.installedDependencies).toEqual(['av', 'soundfile'])
    expect(r1.reusedModels).toEqual([valid1.filename, valid2.filename])
    expect(r1.corruptedModelsReplaced).toEqual([corrupt.filename])
    // Baixou apenas o corrompido + os 2 ausentes (jamais rebaixou os 2 válidos)
    expect(downloadedTargets).toContain(corrupt.filename)
    expect(downloadedTargets).toContain(missing1.filename)
    expect(downloadedTargets).toContain(missing2.filename)
    expect(downloadedTargets).not.toContain(valid1.filename)
    expect(downloadedTargets).not.toContain(valid2.filename)
    expect(phases).toContain('validating_environment')
    expect(phases).toContain('installing_dependencies')
    expect(phases).toContain('downloading_models')
    expect(phases).toContain('ready')
    expect(progressSnapshots.length).toBeGreaterThanOrEqual(2)
    expect(progressSnapshots[progressSnapshots.length - 1]?.percent).toBe(100)
  })

  // =========================================================================
  // CENÁRIO 6 — GPU ACIMA DO LIMITE SENDO DESCARTADA (E REVALIDAÇÃO PRÉ/PÓS-HIRE)
  // =========================================================================
  it('6. Descarta GPUs acima de US$ 1,11/h, respeita limite configurado menor, bloqueia preço não confirmado e aborta se preço subir na revalidação pré-contratação ou pós-criação', async () => {
    // 6a. Teto absoluto nunca passa de US$ 1,11/h mesmo se tentarem configurar 2.50
    expect(clampRunpodMaxUsdPerHour(2.5)).toBe(RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR)
    expect(clampRunpodMaxUsdPerHour(0.85)).toBe(0.85)

    // 6b. Plano descarta > 1.11 e preço null/não confirmado
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      pods: [],
      networkVolumes: [],
      dataCenters: [],
      gpuCatalog: [
        { id: 'NVIDIA H100 PCIe', name: 'H100', memoryGb: 80, securePrice: 2.39, communityPrice: 1.99, availability: 'HIGH' },
        { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memoryGb: 48, securePrice: 1.12, communityPrice: 1.15, availability: 'HIGH' },
        { id: 'NVIDIA RTX PRO 6000 Blackwell', name: 'RTX PRO 6000', memoryGb: 96, securePrice: null, communityPrice: null, availability: 'HIGH' },
        { id: 'NVIDIA L40S', name: 'L40S', memoryGb: 48, securePrice: 0.86, communityPrice: null, availability: 'HIGH' },
      ],
    })
    expect(plan.selected?.gpuId).toBe('NVIDIA L40S')
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA H100 PCIe')?.reasonCode).toBe('OVER_MAX_PRICE')
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA RTX 6000 Ada Generation')?.reasonCode).toBe('OVER_MAX_PRICE')
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA RTX PRO 6000 Blackwell')?.reasonCode).toBe('UNCONFIRMED_PRICE')

    // 6c. Revalidação imediata pré-contratação detecta aumento de preço acima de $1.11/h
    const revalSurge = revalidateGpuPriceBeforeProvisioning({
      gpuId: 'NVIDIA L40S',
      cloud: 'SECURE',
      liveCatalog: [{ id: 'NVIDIA L40S', name: 'L40S', memoryGb: 48, securePrice: 1.19, communityPrice: null, availability: 'HIGH' }],
      maxUsdPerHour: 1.11,
    })
    expect(revalSurge.ok).toBe(false)
    expect(revalSurge.reasonCode).toBe('OVER_MAX_PRICE')

    // 6d. End-to-end: preço sobe entre seleção e contratação -> createPod NÃO é chamado para a GPU cara!
    const { owner, project, run, imgPath, wavPath } = seedProjectAndRun(tmpDir, 'price-surge')
    let catalogCall = 0
    const createdGpuIds: string[] = []
    const terminatedIds: string[] = []
    const fakeRp = {
      listPods: async () => [],
      listGpuTypes: async () => {
        catalogCall += 1
        // 1ª chamada (seleção): L40S a $0.86 e RTX 6000 Ada 48 GB a $0.96
        // 2ª chamada (revalidação antes de contratar L40S): L40S subiu para $1.25 (bloqueada!)
        return [
          {
            id: 'NVIDIA L40S',
            name: 'L40S',
            memory: 48,
            price: { secure: catalogCall >= 2 ? 1.25 : 0.86 },
            availability: 'HIGH',
          },
          {
            id: 'NVIDIA RTX 6000 Ada Generation',
            name: 'RTX 6000 Ada',
            memory: 48,
            price: { secure: 0.96 },
            availability: 'HIGH',
          },
        ]
      },
      listNetworkVolumes: async () => [],
      listDataCenters: async () => [],
      createPod: async (body: { name: string; gpu: { id: string } }) => {
        createdGpuIds.push(body.gpu.id)
        return {
          id: 'pod-ada-safe',
          name: body.name,
          status: 'RUNNING',
          ports: ['8188/http'],
          gpu: { id: body.gpu.id, count: 1, memory: 48 },
          cost: 0.96,
        }
      },
      stopPod: async (id: string) => ({ id, status: 'EXITED' }),
      terminatePod: async (id: string) => {
        terminatedIds.push(id)
        return { id, status: 'TERMINATED' }
      },
      getPod: async (id: string) => ({ id, status: 'TERMINATED' }),
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_test',
      createRunpodClient: () => fakeRp,
      createComfyClient: () =>
        makeHealthyComfyClient({
          gpuName: 'NVIDIA RTX 6000 Ada Generation',
          vramGb: 48,
          requiredClasses,
        }),
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      telemetryStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-price-reval',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Studio portrait',
      imagePath: imgPath,
      audioPath: wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
    })

    expect(res.status).toBe('ok')
    expect(createdGpuIds).toEqual(['NVIDIA RTX 6000 Ada Generation'])
    expect(createdGpuIds).not.toContain('NVIDIA L40S')
    expect(terminatedIds).toContain('pod-ada-safe')
  })

  // =========================================================================
  // CENÁRIO 7 — GPU TECNICAMENTE INCOMPATÍVEL DESCARTADA + MODELOS NOVOS ACEITOS PARA VALIDAÇÃO
  // =========================================================================
  it('7. Descarta GPUs tecnicamente incompatíveis (VRAM < 48 GB ou sem FP8 nativo em HQ-A sem rebaixar qualidade, AMD, Turing/Volta, L4) e aceita modelo NVIDIA novo ≥ 48 GB com validação técnica obrigatória', () => {
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      pods: [],
      networkVolumes: [],
      dataCenters: [],
      gpuCatalog: [
        { id: 'NVIDIA GeForce RTX 4090', name: 'RTX 4090', memoryGb: 24, securePrice: 0.59, communityPrice: 0.34, availability: 'HIGH' },
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500', memoryGb: 32, securePrice: 0.72, communityPrice: 0.34, availability: 'HIGH' },
        { id: 'NVIDIA GeForce RTX 5090', name: 'RTX 5090', memoryGb: 32, securePrice: 1.09, communityPrice: 0.69, availability: 'HIGH' },
        { id: 'NVIDIA A40', name: 'A40', memoryGb: 48, securePrice: 0.59, communityPrice: 0.35, availability: 'HIGH' },
        { id: 'NVIDIA RTX A6000', name: 'RTX A6000', memoryGb: 48, securePrice: 0.79, communityPrice: 0.49, availability: 'HIGH' },
        { id: 'AMD Instinct MI300X', name: 'AMD MI300X', memoryGb: 192, securePrice: 0.95, communityPrice: null, availability: 'HIGH' },
        { id: 'NVIDIA Tesla T4', name: 'T4', memoryGb: 16, securePrice: 0.2, communityPrice: 0.15, availability: 'HIGH' },
        { id: 'NVIDIA L4', name: 'L4', memoryGb: 24, securePrice: 0.39, communityPrice: 0.3, availability: 'HIGH' },
        { id: 'NVIDIA V100 SXM2', name: 'V100', memoryGb: 32, securePrice: 0.45, communityPrice: 0.3, availability: 'HIGH' },
        // Modelo NVIDIA totalmente novo, fora de qualquer tabela fixa, com 48 GB e <= $1.11/h
        { id: 'NVIDIA RTX PRO 5500 Nova', name: 'RTX PRO 5500 Nova', memoryGb: 48, securePrice: 0.92, communityPrice: null, availability: 'HIGH' },
      ],
    })

    expect(plan.minVramGb).toBe(48)
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA GeForce RTX 4090')?.reasonCode).toBe('INSUFFICIENT_VRAM')
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA RTX PRO 4500 Blackwell')?.reasonCode).toBe('INSUFFICIENT_VRAM')
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA GeForce RTX 5090')?.reasonCode).toBe('INSUFFICIENT_VRAM')
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA A40')?.reasonCode).toBe('INADEQUATE_PERFORMANCE')
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA RTX A6000')?.reasonCode).toBe('INADEQUATE_PERFORMANCE')
    expect(plan.discarded.find((d) => d.gpuId === 'AMD Instinct MI300X')?.reasonCode).toBe('INCOMPATIBLE_ARCHITECTURE')
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA Tesla T4')?.reasonCode).toBe('INCOMPATIBLE_ARCHITECTURE')
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA L4')?.reasonCode).toBe('INADEQUATE_PERFORMANCE')
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA V100 SXM2')?.reasonCode).toBe('INCOMPATIBLE_ARCHITECTURE')

    // Novo modelo NVIDIA é aceito com validação técnica obrigatória antes de aprovação plena!
    expect(plan.selected?.gpuId).toBe('NVIDIA RTX PRO 5500 Nova')
    expect(plan.selected?.hardware.isNewOrUnknownModel).toBe(true)
    expect(plan.selected?.validationStatus).toBe('unvalidated')
    expect(plan.selected?.requiresTechnicalValidation).toBe(true)

    // Preset LTX-2.3 Original preserva seu requisito próprio (24 GB) — nunca alterado automaticamente
    const planOriginal = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3',
      maxUsdPerHour: 1.11,
      pods: [],
      networkVolumes: [],
      dataCenters: [],
      gpuCatalog: [
        { id: 'NVIDIA GeForce RTX 4090', name: 'RTX 4090', memoryGb: 24, securePrice: 0.59, communityPrice: null, availability: 'HIGH' },
      ],
    })
    expect(planOriginal.minVramGb).toBe(24)
    expect(planOriginal.selected?.gpuId).toBe('NVIDIA GeForce RTX 4090')
  })

  // =========================================================================
  // CENÁRIO 8 — AUSÊNCIA TEMPORÁRIA DE GPUs ELEGÍVEIS (ESPERA E RECONSULTA AUTOMÁTICA)
  // =========================================================================
  it('8. Aguarda e consulta novamente automaticamente quando nenhuma GPU elegível está disponível temporariamente', async () => {
    const { owner, project, run, imgPath, wavPath } = seedProjectAndRun(tmpDir, 'wait-retry')
    let queryRound = 0
    const observedPhases: RunpodPreparationPhase[] = []
    const unsubscribe = telemetryStore.subscribe((st) => observedPhases.push(st.preparationPhase))

    const fakeRp = {
      listPods: async () => [],
      listGpuTypes: async () => {
        queryRound += 1
        // Rodadas 1 e 2: apenas GPU acima do limite ou indisponível
        if (queryRound <= 2) {
          return [
            { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 0.86 }, availability: 'NONE' },
            { id: 'NVIDIA H100 PCIe', name: 'H100', memory: 80, price: { secure: 2.49 }, availability: 'HIGH' },
          ]
        }
        // Rodada 3+: L40S voltou a ficar disponível!
        return [
          { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 0.86 }, availability: 'MEDIUM' },
        ]
      },
      listNetworkVolumes: async () => [],
      listDataCenters: async () => [],
      createPod: async (body: { name: string; gpu: { id: string } }) => ({
        id: 'pod-recovered-wait',
        name: body.name,
        status: 'RUNNING',
        ports: ['8188/http'],
        gpu: { id: body.gpu.id, count: 1, memory: 48 },
        cost: 0.86,
      }),
      stopPod: async (id: string) => ({ id, status: 'EXITED' }),
      terminatePod: async (id: string) => ({ id, status: 'TERMINATED' }),
      getPod: async (id: string) => ({ id, status: 'TERMINATED' }),
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_test',
      createRunpodClient: () => fakeRp,
      createComfyClient: () =>
        makeHealthyComfyClient({
          gpuName: 'NVIDIA L40S',
          vramGb: 48,
          requiredClasses,
        }),
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      telemetryStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
      availabilityRetryIntervalMs: 10,
      maxAvailabilityRetries: 5,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-wait-retry',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Dramatic studio close-up',
      imagePath: imgPath,
      audioPath: wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
    })
    unsubscribe()

    expect(res.status).toBe('ok')
    expect(queryRound).toBeGreaterThanOrEqual(3)
    expect(observedPhases).toContain('waiting_gpu_availability')
    expect(observedPhases).toContain('provisioning_pod')
    expect(observedPhases).toContain('rendering')
  })

  // =========================================================================
  // CENÁRIO 9 — RECUPERAÇÃO DE FALHA NO PROVISIONAMENTO (ZERO ÓRFÃOS + FAILOVER)
  // =========================================================================
  it.each(['CUDA incompatível', 'sonda de prontidão travada'])('9. Encerra o primeiro Pod e renderiza no próximo após %s', async (failure) => {
    const bootStalls = failure === 'sonda de prontidão travada'
    const { owner, project, run, imgPath, wavPath } = seedProjectAndRun(tmpDir, 'failover')
    const createdPods: Array<{ id: string; gpuId: string; dc?: string }> = []
    const terminatedIds: string[] = []
    const registry = new RunpodTempPodRegistry()

    const fakeRp = {
      listPods: async () => [],
      listGpuTypes: async () => [
        { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 0.86 }, availability: 'HIGH' },
        { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memory: 48, price: { secure: 0.99 }, availability: 'HIGH' },
      ],
      listNetworkVolumes: async () => [],
      listDataCenters: async () => [
        {
          id: 'DC-BROKEN',
          region: 'US',
          gpuAvailability: [{ id: 'NVIDIA RTX 6000 Ada Generation', availability: 'HIGH' }],
        },
        {
          id: 'DC-HEALTHY',
          region: 'US',
          gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }],
        },
      ],
      createPod: async (body: { name: string; gpu: { id: string }; dataCenterIds?: string[] }) => {
        const isFirstBroken = body.gpu.id.includes('RTX 6000 Ada')
        const id = isFirstBroken ? 'pod-broken-cuda' : 'pod-healthy-l40s'
        createdPods.push({ id, gpuId: body.gpu.id, dc: body.dataCenterIds?.[0] })
        return {
          id,
          name: body.name,
          status: 'RUNNING',
          ports: ['8188/http'],
          gpu: { id: body.gpu.id, count: 1, memory: 48 },
          dataCenterId: body.dataCenterIds?.[0] ?? null,
          cost: isFirstBroken ? 0.99 : 0.86,
        }
      },
      execPod: async (podId: string, req: { command: string[] }) => {
        const cmd = req.command.join(' ')
        if (podId === 'pod-broken-cuda' && cmd.includes('nvidia-smi')) {
          // Simula driver/CUDA quebrado no 1º candidato!
          return {
            exitCode: 0,
            stdout: 'CUDA:NVIDIA RTX 6000 Ada Generation, 510.00, 49152 MiB, 8.9\nTORCH:torch=2.7.0 cuda=none avail=0 cc=none miss=none',
            stderr: '',
          }
        }
        return {
          exitCode: 0,
          stdout: `CUDA:NVIDIA L40S, 570.124, 49152 MiB, 8.9\nTORCH:torch=2.7.0 cuda=12.8 avail=1 cc=8.9 miss=none\nDF:${100 * 1024 ** 3}`,
          stderr: '',
        }
      },
      stopPod: async (id: string) => ({ id, status: 'EXITED' }),
      terminatePod: async (id: string) => {
        terminatedIds.push(id)
        return { id, status: 'TERMINATED' }
      },
      getPod: async (id: string) => ({ id, status: 'TERMINATED' }),
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_test',
      createRunpodClient: () => fakeRp,
      createComfyClient: (url) => {
        const isBrokenPod = url.includes('pod-broken-cuda')
        const client = makeHealthyComfyClient({
          gpuName: isBrokenPod ? 'NVIDIA RTX 6000 Ada Generation' : 'NVIDIA L40S',
          vramGb: 48,
          requiredClasses,
        })
        if (isBrokenPod && bootStalls) {
          client.systemStatsRaw = () => new Promise(() => {})
        }
        return client
      },
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      telemetryStore,
      tempPodRegistry: registry,
      bootPollIntervalMs: 5,
      bootTimeoutMs: bootStalls ? 50 : undefined,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-failover',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Acoustic guitar performance',
      imagePath: imgPath,
      audioPath: wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
    })

    expect(res.status).toBe('ok')
    expect(createdPods.map((c) => c.id)).toEqual(['pod-broken-cuda', 'pod-healthy-l40s'])
    // O Pod falho foi encerrado imediatamente antes do failover e o 2º ao final — zero órfãos!
    expect(terminatedIds).toEqual(['pod-broken-cuda', 'pod-healthy-l40s'])
    expect(registry.listOpen()).toHaveLength(0)
    const metrics = telemetryStore.getAggregatedMetrics('ltx-2.3-hq-a')
    if (!bootStalls) {
      expect(metrics['nvidia rtx 6000 ada generation']?.validationStatus).toBe('rejected_incompatible')
    }
    expect(metrics['nvidia l40s']?.validationStatus).toBe('validated')
  })

  // =========================================================================
  // CENÁRIO 10 — REAPROVEITAMENTO MULTIPROJETO
  // =========================================================================
  it('10. Reaproveita o mesmo Pod entre produções compatíveis (HQ-A → HQ-A e 48 GB HQ-A → Original), mas bloqueia reuso de 24 GB para HQ-A e encerra ao drenar', async () => {
    // 10a. Regras unitárias de reaproveitamento cross-preset e proteção contra downgrade
    const baseSpecHqA = {
      workflowPreset: 'ltx-2.3-hq-a' as const,
      workflowProfileId: 'ltx-2.3-hq-a',
      dockerImage: LTX_2_3_OFFICIAL_DOCKER_IMAGE,
      gpuAllowlist: [],
      useNetworkVolume: true,
      networkVolumeId: 'vol-ltx23',
      dataCenterIds: [],
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
    }
    const baseSpecOrig = {
      ...baseSpecHqA,
      workflowPreset: 'ltx-2.3' as const,
      workflowProfileId: 'ltx-2.3',
    }

    const session48Gb: ActiveLipsyncGpuSession = {
      comfyUrl: 'https://pod-48-8188.proxy.runpod.net',
      authToken: 'Bearer secret',
      selectedPod: { id: 'pod-48', name: 'atlas-pilot-temp-1', status: 'RUNNING', gpuType: 'NVIDIA L40S', vramGb: 48, costPerHr: 0.86, comfyUrl: 'https://pod-48-8188.proxy.runpod.net' },
      runpodClient: null,
      startedPodId: 'pod-48',
      createdTempPodId: 'pod-48',
      createdTempPodName: 'atlas-pilot-temp-1',
      provisioningReport: null,
      leaseAccruedUsdAtStart: 0,
    }
    const session24Gb: ActiveLipsyncGpuSession = {
      ...session48Gb,
      selectedPod: { ...session48Gb.selectedPod!, id: 'pod-24', gpuType: 'NVIDIA GeForce RTX 4090', vramGb: 24, costPerHr: 0.59 },
    }
    const sessionOverCap: ActiveLipsyncGpuSession = {
      ...session48Gb,
      selectedPod: { ...session48Gb.selectedPod!, costPerHr: 1.49 },
    }
    const sessionServerEdition: ActiveLipsyncGpuSession = {
      ...session48Gb,
      selectedPod: {
        ...session48Gb.selectedPod!,
        gpuType: 'NVIDIA RTX PRO 4500 Blackwell Server Edition',
        vramGb: 32,
      },
    }
    const sessionWorkstation: ActiveLipsyncGpuSession = {
      ...sessionServerEdition,
      selectedPod: { ...sessionServerEdition.selectedPod!, gpuType: 'NVIDIA RTX PRO 4500 Blackwell' },
    }

    expect(canReuseActiveSessionForSpec(session48Gb, baseSpecHqA, baseSpecOrig)).toBe(true)
    expect(canReuseActiveSessionForSpec(session24Gb, baseSpecOrig, baseSpecHqA)).toBe(false)
    expect(canReuseActiveSessionForSpec(sessionOverCap, baseSpecHqA, baseSpecHqA)).toBe(false)
    expect(canReuseActiveSessionForSpec(sessionServerEdition, baseSpecHqA, baseSpecHqA)).toBe(true)
    expect(canReuseActiveSessionForSpec(sessionWorkstation, baseSpecHqA, baseSpecHqA)).toBe(false)

    // 10b. Fila multiprojeto completa: Projeto A (HQ-A) → Projeto B (Original) reaproveitam o mesmo Pod 48 GB!
    const pA = seedProjectAndRun(tmpDir, 'mp-a', 'ltx-2.3-hq-a')
    const pB = seedProjectAndRun(tmpDir, 'mp-b', 'ltx-2.3')
    const registry = new RunpodTempPodRegistry()
    const createdPods: string[] = []
    const reusedTransitions: string[] = []
    const tornDown: string[] = []

    const fakeRunner: ComfyBatchRunnerLike = {
      async executeLipsyncBatch(input: ExecuteLipsyncBatchInput): Promise<ComfyLipsyncBatchResult> {
        let sess = input.initialSession ?? null
        if (!sess) {
          const podId = `pod-mp-${createdPods.length + 1}`
          const podName = `atlas-pilot-temp-ltx23-${createdPods.length + 1}`
          createdPods.push(podId)
          registry.recordCreating({
            podName,
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            batchRequestId: input.batchRequestId,
            gpuType: 'NVIDIA L40S',
            costPerHr: 0.86,
            maxLifetimeMinutes: 180,
          })
          registry.markRunning(podName, { podId, gpuType: 'NVIDIA L40S', costPerHr: 0.86 })
          sess = {
            ...session48Gb,
            selectedPod: { ...session48Gb.selectedPod!, id: podId, name: podName },
            startedPodId: podId,
            createdTempPodId: podId,
            createdTempPodName: podName,
          }
        } else {
          reusedTransitions.push(`${input.runId}:${sess.createdTempPodId}`)
        }
        await new Promise((r) => setTimeout(r, 25))
        const keep = Boolean(input.shouldKeepSessionAlive?.(sess))
        if (!keep) {
          tornDown.push(sess.createdTempPodId!)
          registry.markFinished(sess.createdTempPodId!, { verified: true, detail: 'finished' })
        }
        return {
          status: 'ok',
          batchRequestId: input.batchRequestId,
          workflowProfileId: input.workflowSelection?.preset ?? 'ltx-2.3-hq-a',
          totalRequested: input.scenes.length,
          completedCount: input.scenes.length,
          failedCount: 0,
          skippedCount: 0,
          reusedSingleGpuSession: Boolean(input.initialSession),
          podId: sess.createdTempPodId,
          podName: sess.createdTempPodName,
          gpuType: 'NVIDIA L40S',
          stopVerified: !keep,
          tempPodTerminated: !keep,
          totalEstimatedUsd: 0.2,
          sceneResults: input.scenes.map((s) => ({
            sceneNumber: s.sceneNumber,
            sceneId: s.sceneId,
            requestId: s.requestId,
            status: 'ok',
          })),
          retainedSession: keep ? sess : null,
        }
      },
      async teardownRetainedSession(sess) {
        tornDown.push(sess.createdTempPodId!)
        registry.markFinished(sess.createdTempPodId!, { verified: true, detail: 'teardown' })
        return { stopReport: null, tempPodCleanup: null, runpodBillingSnapshot: null }
      },
    }

    // Validação de regressão do modo handoff sequencial em 1 GPU (multi-GPU paralelo é validado em runpodMultiGpuPerProduction.test.ts)
    const coordinator = new ComfyMultiProjectQueueCoordinator({ runner: fakeRunner, tempPodRegistry: registry, singlePodHandoffMode: true })
    coordinator.enqueueProjectBatch({
      ownerUserId: pA.owner,
      projectId: pA.project.id,
      runId: pA.run.id,
      projectName: pA.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 'req-a1', sceneNumber: 1, sceneId: 'V01', prompt: 'pA', imagePath: pA.imgPath, audioPath: pA.wavPath, audioDurationSec: 5 }],
    })
    coordinator.enqueueProjectBatch({
      ownerUserId: pB.owner,
      projectId: pB.project.id,
      runId: pB.run.id,
      projectName: pB.project.name,
      workflowPreset: 'ltx-2.3',
      allowTemporaryPodCreation: true,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: [{ requestId: 'req-b1', sceneNumber: 1, sceneId: 'V01', prompt: 'pB', imagePath: pB.imgPath, audioPath: pB.wavPath, audioDurationSec: 5 }],
    })

    const deadline = Date.now() + 5_000
    while (coordinator.isRunning() && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 15))
    }

    expect(createdPods).toEqual(['pod-mp-1'])
    expect(reusedTransitions).toEqual([`${pB.run.id}:pod-mp-1`])
    expect(tornDown).toEqual(['pod-mp-1'])
    expect(registry.listOpen()).toHaveLength(0)
  })

  // =========================================================================
  // BÔNUS — APRENDIZADO REAL POR TELEMETRIA (SEM BENCHMARKS INVENTADOS)
  // =========================================================================
  it('Aprimora classificação progressivamente com métricas reais gravadas no Atlas (custo real por cena e taxa de sucesso)', () => {
    // Sem histórico real, L40S e RTX 6000 Ada empatam/competem por hardware factual e preço
    // Agora gravamos execuções REAIS no SQLite mostrando que RTX 6000 Ada rendeu 2x mais rápido e mais barato por cena!
    for (let i = 0; i < 3; i += 1) {
      telemetryStore.recordObservation({
        gpuId: 'NVIDIA RTX 6000 Ada Generation',
        workflowPreset: 'ltx-2.3-hq-a',
        storageMode: 'network_volume',
        vramTotalGb: 48,
        costPerHr: 0.99,
        provisioningSec: 55,
        renderSec: 95,
        realSceneCostUsd: 0.026,
        outcome: 'succeeded',
      })
      telemetryStore.recordObservation({
        gpuId: 'NVIDIA L40S',
        workflowPreset: 'ltx-2.3-hq-a',
        storageMode: 'network_volume',
        vramTotalGb: 48,
        costPerHr: 0.96,
        provisioningSec: 90,
        renderSec: 260,
        realSceneCostUsd: 0.069,
        outcome: 'succeeded',
      })
    }

    const telemetry = telemetryStore.getAggregatedMetrics('ltx-2.3-hq-a')
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      pods: [],
      networkVolumes: [],
      dataCenters: [],
      gpuCatalog: [
        { id: 'NVIDIA L40S', name: 'L40S', memoryGb: 48, securePrice: 0.96, communityPrice: null, availability: 'HIGH' },
        { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memoryGb: 48, securePrice: 0.99, communityPrice: null, availability: 'HIGH' },
      ],
      telemetryByGpu: telemetry,
    })

    // Mesmo custando $0.03/h a mais por hora, RTX 6000 Ada vence pelo histórico real superior e menor custo real por cena!
    expect(plan.selected?.gpuId).toBe('NVIDIA RTX 6000 Ada Generation')
    expect(plan.selected?.measuredCostPerSceneUsd).toBeCloseTo(0.026, 3)
    expect(plan.selected?.estimatedSessionCost.basis).toBe('atlas_real_history')
  })

  it('Protege rigorosamente o volume legado AtlasStudio-LTX25 contra uso automático em LTX-2.3', () => {
    const legacy = evaluateStorageVolumeCompatibility(
      { id: 'v-leg', name: 'AtlasStudio-LTX25', sizeGb: 80, dataCenterId: 'US-TX-3' },
      { preferredStorageName: 'AtlasStudio-LTX23' },
    )
    expect(legacy.compatible).toBe(false)
    expect(legacy.isLegacyLtx25).toBe(true)
    expect(legacy.compatibilityReason).toMatch(/AtlasStudio-LTX25/i)
  })

  it('reserveCostLedgerEntry é idempotente com o mesmo requestId (em reconciliação e após release) sem lançar UNIQUE constraint failed', () => {
    const { owner, project, run } = seedProjectAndRun(tmpDir, 'ledger-idempotent')
    const reqId = `reconcile-req-${Date.now()}`

    const first = aiStudioRepository.reserveCostLedgerEntry({
      requestId: reqId,
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      toolName: 'flow_video_broll',
      sceneNumber: 1,
      reservedCredits: 20,
      reservedUsd: 0,
      providerJobId: 'fp-job-101',
      metadata: { attempt: 1 },
    })
    expect(first.status).toBe('reserved')

    // Marca como uncertain_needs_reconciliation e re-reserva com o MESMO requestId (fluxo real de reconciliação)
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: reqId,
      status: 'uncertain_needs_reconciliation',
      providerJobId: 'fp-job-101',
    })
    const second = aiStudioRepository.reserveCostLedgerEntry({
      requestId: reqId,
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      toolName: 'flow_video_broll',
      sceneNumber: 1,
      reservedCredits: 20,
      reservedUsd: 0,
      metadata: { attempt: 2 },
    })
    expect(second.requestId).toBe(reqId)
    expect(second.providerJobId).toBe('fp-job-101')

    // Libera e recicla o mesmo requestId — também jamais lança UNIQUE constraint failed
    aiStudioRepository.updateCostLedgerEntryStatus({
      requestId: reqId,
      status: 'released',
      errorCode: 'retry_after_release',
    })
    const third = aiStudioRepository.reserveCostLedgerEntry({
      requestId: reqId,
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      toolName: 'flow_video_broll',
      sceneNumber: 1,
      reservedCredits: 20,
      reservedUsd: 0,
      metadata: { attempt: 3 },
    })
    expect(third.requestId).toBe(reqId)
    expect(third.status).toBe('reserved')
  })

  it('Aceita GPUs COMMUNITY ≤ US$ 1,11/h em Prioridade 3 (sem Network Volume), não apropria volume genérico nem Pod manual RUNNING do usuário', () => {
    // 1) COMMUNITY ≤ $1.11/h NÃO é promovido com Network Volume (que exige SECURE > $1.11/h) nem apropria volume genérico da conta;
    //    seleciona COMMUNITY em Prioridade 3 (storage temporário) respeitando rigorosamente o teto US$ 1,11/h.
    const communityPlan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      pods: [],
      networkVolumes: [
        { id: 'vol-user-comfy', name: 'comfy-storage-main', sizeGb: 100, dataCenterId: 'EU-RO-1' },
      ],
      dataCenters: [
        { id: 'EU-RO-1', region: 'EU', gpuAvailability: [] },
      ],
      gpuCatalog: [
        {
          id: 'NVIDIA RTX 6000 Ada Generation',
          name: 'RTX 6000 Ada',
          memoryGb: 48,
          securePrice: 1.49,
          communityPrice: 1.11,
          availability: 'MEDIUM',
        },
      ],
    })
    expect(communityPlan.selected).not.toBeNull()
    expect(communityPlan.selected?.cloud).toBe('COMMUNITY')
    expect(communityPlan.selected?.confirmedHourlyPriceUsd).toBe(1.11)
    expect(communityPlan.selected?.networkVolumeId).toBeNull()
    expect(communityPlan.selected?.mode).toBe('provision_other_datacenter')

    // 2) Pod manual RUNNING não gerenciado pelo Atlas NUNCA é apropriado mesmo com catálogo vazio
    const runningFallbackPlan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      pods: [
        {
          id: '0cu113ur3dk6ty',
          name: 'busy_amaranth_angelfish-migration-3',
          status: 'RUNNING',
          gpuType: 'NVIDIA RTX 6000 Ada Generation',
          gpuCount: 1,
          costPerHr: 1.11,
          hasComfyPort: true,
          comfyProxyUrl: 'https://0cu113ur3dk6ty-8188.proxy.runpod.net',
          dataCenterId: 'EU-RO-1',
          cloud: 'SECURE',
          image: 'runpod/comfyui:2.5.0',
          networkMounts: [],
          volumeGb: 100,
          containerDiskGb: 40,
        },
      ],
      networkVolumes: [],
      dataCenters: [],
      gpuCatalog: [],
    })
    expect(runningFallbackPlan.selected).toBeNull()
    expect(
      runningFallbackPlan.discarded.some(
        (d) => d.podId === '0cu113ur3dk6ty' && d.reasonCode === 'NOT_ATLAS_MANAGED',
      ),
    ).toBe(true)
  })

  it('Desativa Network Volume por padrão e prioriza GPUs ≥ 48 GB (L40S, RTX PRO 5000 Blackwell, RTX 6000 Ada) sobre 32 GB mesmo com histórico validado da RTX PRO 4500', () => {
    expect(DEFAULT_COMFY_CONFIG.runpodUseNetworkVolume).toBe(false)
    expect(normalizeComfyConfig({}).runpodUseNetworkVolume).toBe(false)
    expect(normalizeComfyConfig({ runpodUseNetworkVolume: true }).runpodUseNetworkVolume).toBe(true)
    expect(DEFAULT_COMFY_CONFIG.runpodUseGlobalVolume).toBe(false)
    const migrated = normalizeComfyConfig({ runpodUseGlobalVolume: true, runpodGlobalVolumeId: 'legacy', runpodRequirePersistentModels: true })
    expect(migrated.runpodUseGlobalVolume).toBe(false)
    expect(migrated.runpodGlobalVolumeId).toBe('legacy')
    expect(migrated.runpodRequirePersistentModels).toBe(false)
    expect(normalizeComfyConfig({ runpodUseNetworkVolume: true, runpodRequirePersistentModels: true }).runpodRequirePersistentModels).toBe(true)
    expect(LTX_2_3_DEFAULT_TEMP_GPU_PRIORITY.slice(0, 3)).toEqual([
      'NVIDIA L40S',
      'NVIDIA RTX PRO 5000 Blackwell',
      'NVIDIA RTX 6000 Ada Generation',
    ])

    // Simula banco real onde RTX PRO 4500 Blackwell já possui amplo histórico validado, enquanto ≥ 48 GB ainda estão sem amostra
    for (let i = 0; i < 6; i += 1) {
      telemetryStore.recordObservation({
        gpuId: 'NVIDIA RTX PRO 4500 Blackwell',
        workflowPreset: 'ltx-2.3-hq-a',
        dataCenterId: 'EU-RO-1',
        storageMode: 'network_volume',
        vramTotalGb: 31.4,
        peakVramUsedGb: 31.1,
        costPerHr: 0.72,
        provisioningSec: 120,
        downloadSec: 0,
        renderSec: 150,
        realSceneCostUsd: 0.03,
        outcome: 'succeeded',
      })
    }
    const telemetry = telemetryStore.getAggregatedMetrics('ltx-2.3-hq-a')

    // Sem informar useNetworkVolume -> padrão false: ignora volume preso em EU-RO-1 e escolhe GPU ≥ 48 GB de alto desempenho
    const planDefault = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      pods: [],
      networkVolumes: [
        { id: 'c05obl06ss', name: 'AtlasStudio-LTX23', sizeGb: 70, dataCenterId: 'EU-RO-1' },
      ],
      gpuCatalog: [
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500 Blackwell', memoryGb: 32, securePrice: 0.72, communityPrice: 0.34, availability: 'HIGH' },
        { id: 'NVIDIA GeForce RTX 5090', name: 'RTX 5090', memoryGb: 32, securePrice: 1.19, communityPrice: 0.69, availability: 'HIGH' },
        { id: 'NVIDIA L40', name: 'L40', memoryGb: 48, securePrice: 0.82, communityPrice: 0.69, availability: 'HIGH' },
        { id: 'NVIDIA RTX PRO 6000 Blackwell Server Edition MIG 2g.48gb', name: 'RTX PRO 6000 MIG 2g.48gb', memoryGb: 48, securePrice: 1.29, communityPrice: 1.0, availability: 'HIGH' },
        { id: 'NVIDIA A40', name: 'A40', memoryGb: 48, securePrice: 0.59, communityPrice: 0.35, availability: 'HIGH' },
        { id: 'NVIDIA L40S', name: 'L40S', memoryGb: 48, securePrice: 1.09, communityPrice: 0.79, availability: 'HIGH' },
        { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memoryGb: 48, securePrice: 1.09, communityPrice: 0.74, availability: 'HIGH' },
        { id: 'NVIDIA RTX PRO 5000 Blackwell', name: 'RTX PRO 5000 Blackwell', memoryGb: 48, securePrice: 0.96, communityPrice: 0.82, availability: 'HIGH' },
      ],
      dataCenters: [
        { id: 'EU-RO-1', region: 'EU', gpuAvailability: [{ id: 'NVIDIA RTX PRO 4500 Blackwell', availability: 'HIGH' }] },
        {
          id: 'US-TX-3',
          region: 'US',
          gpuAvailability: [
            { id: 'NVIDIA RTX PRO 5000 Blackwell', availability: 'HIGH' },
            { id: 'NVIDIA RTX 6000 Ada Generation', availability: 'HIGH' },
            { id: 'NVIDIA L40S', availability: 'HIGH' },
            { id: 'NVIDIA L40', availability: 'HIGH' },
            { id: 'NVIDIA RTX PRO 6000 Blackwell Server Edition MIG 2g.48gb', availability: 'HIGH' },
            { id: 'NVIDIA GeForce RTX 5090', availability: 'HIGH' },
            { id: 'NVIDIA A40', availability: 'HIGH' },
          ],
        },
      ],
      telemetryByGpu: telemetry,
      requiredModels: LTX_2_3_VERIFIED_MODEL_MANIFEST,
    })

    expect(planDefault.useNetworkVolume).toBe(false)
    expect(planDefault.storageFallbackReason).toBeNull()
    expect(planDefault.selected?.networkVolumeId).toBeNull()
    expect(planDefault.selected?.mode).toBe('provision_other_datacenter')
    // As 3 primeiras posições devem ser exclusivamente as GPUs ≥ 48 GB prioritárias (PRO 5000, 6000 Ada, L40S)
    const top3Ids = planDefault.candidates.slice(0, 3).map((c) => c.gpuId)
    expect(top3Ids).toEqual([
      'NVIDIA RTX PRO 5000 Blackwell',
      'NVIDIA RTX 6000 Ada Generation',
      'NVIDIA L40S',
    ])
    // Mesmo quando só L40S (US$ 1,09/h) compete contra RTX PRO 4500 validada e RTX 5090 (US$ 0,69/h), L40S vence!
    const planL40sVs32Gb = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      pods: [],
      networkVolumes: [],
      dataCenters: [],
      gpuCatalog: [
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500 Blackwell', memoryGb: 32, securePrice: 0.72, communityPrice: 0.34, availability: 'HIGH' },
        { id: 'NVIDIA GeForce RTX 5090', name: 'RTX 5090', memoryGb: 32, securePrice: 1.19, communityPrice: 0.69, availability: 'HIGH' },
        { id: 'NVIDIA L40S', name: 'L40S', memoryGb: 48, securePrice: 1.09, communityPrice: 0.79, availability: 'HIGH' },
      ],
      telemetryByGpu: telemetry,
    })
    expect(planL40sVs32Gb.selected?.gpuId).toBe('NVIDIA L40S')
    expect(planL40sVs32Gb.selected?.vramGb).toBe(48)

    // Política estrita HQ-A: quando nenhuma >= 48 GB FP8 está disponível no teto, JAMAIS faz fallback para 32 GB (aguarda vaga)
    const planNo48GbWait = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      pods: [],
      networkVolumes: [],
      dataCenters: [],
      gpuCatalog: [
        { id: 'NVIDIA L40S', name: 'L40S', memoryGb: 48, securePrice: 1.09, communityPrice: 0.79, availability: 'NONE' },
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500 Blackwell', memoryGb: 32, securePrice: 0.72, communityPrice: 0.34, availability: 'HIGH' },
        { id: 'NVIDIA A40', name: 'A40', memoryGb: 48, securePrice: 0.59, communityPrice: 0.35, availability: 'HIGH' },
      ],
      telemetryByGpu: telemetry,
    })
    expect(planNo48GbWait.selected).toBeNull()
    expect(planNo48GbWait.candidates).toHaveLength(0)
    expect(planNo48GbWait.discarded.find((d) => d.gpuId === 'NVIDIA RTX PRO 4500 Blackwell')?.reasonCode).toBe('INSUFFICIENT_VRAM')
    expect(planNo48GbWait.discarded.find((d) => d.gpuId === 'NVIDIA A40')?.reasonCode).toBe('INADEQUATE_PERFORMANCE')

    // No preset LTX-2.3 Original (1280x704), 32 GB e Ampere seguem elegíveis normalmente
    const planOriginalStillAccepts32Gb = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      pods: [],
      networkVolumes: [],
      dataCenters: [],
      gpuCatalog: [
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500 Blackwell', memoryGb: 32, securePrice: 0.72, communityPrice: 0.34, availability: 'HIGH' },
      ],
    })
    expect(planOriginalStillAccepts32Gb.selected?.gpuId).toBe('NVIDIA RTX PRO 4500 Blackwell')
  })

  it('Emite fallback global/Community POR GPU quando /v2/catalog/datacenters reporta NONE em Secure DCs mas /v2/catalog/gpus tem disponibilidade global ≤ US$ 1,11/h', () => {
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      pods: [],
      networkVolumes: [],
      gpuCatalog: [
        // L40 está LOW em US-CA-2 (Secure), mas L40S está NONE em todos os DCs Secure e MEDIUM global/Community ($0.79/h)
        { id: 'NVIDIA L40', name: 'L40', memoryGb: 48, securePrice: 0.82, communityPrice: 0.69, availability: 'LOW' },
        { id: 'NVIDIA L40S', name: 'L40S', memoryGb: 48, securePrice: 1.09, communityPrice: 0.79, availability: 'MEDIUM' },
        { id: 'NVIDIA RTX 6000 Ada Generation', name: 'RTX 6000 Ada', memoryGb: 48, securePrice: 1.09, communityPrice: 0.74, availability: 'NONE' },
      ],
      dataCenters: [
        {
          id: 'US-CA-2',
          region: 'US',
          gpuAvailability: [
            { id: 'NVIDIA L40', availability: 'LOW' },
            { id: 'NVIDIA L40S', availability: 'NONE' },
            { id: 'NVIDIA RTX 6000 Ada Generation', availability: 'NONE' },
          ],
        },
        {
          id: 'EU-RO-1',
          region: 'EU',
          gpuAvailability: [
            { id: 'NVIDIA L40S', availability: 'NONE' },
          ],
        },
      ],
    })

    // Mesmo com L40 presente em US-CA-2, o fallback global por GPU DEVE emitir L40S (Community auto-DC $0.79/h)
    const l40sCand = plan.candidates.find((c) => c.gpuId === 'NVIDIA L40S')
    expect(l40sCand).toBeTruthy()
    expect(l40sCand?.dataCenterId).toBeNull()
    expect(l40sCand?.cloud).toBe('COMMUNITY')
    expect(l40sCand?.confirmedHourlyPriceUsd).toBe(0.79)
    // E L40S vence L40 por ser Banda 2 (high computeTier vs L40 mid)
    expect(plan.selected?.gpuId).toBe('NVIDIA L40S')
    // Enquanto RTX 6000 Ada com globalAvailability NONE permanece descartada
    expect(plan.candidates.some((c) => c.gpuId === 'NVIDIA RTX 6000 Ada Generation')).toBe(false)
    expect(plan.discarded.some((d) => d.gpuId === 'NVIDIA RTX 6000 Ada Generation' && d.reasonCode === 'UNAVAILABLE')).toBe(true)
  })

  it('mantém leitura legada do planejador mas contratação automática usa disco local mesmo com Global Volume disponível', async () => {
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      useNetworkVolume: false,
      useGlobalVolume: true,
      preferredGlobalVolumeName: 'AtlasStudio-LTX23-Global',
      pods: [],
      networkVolumes: [],
      globalVolumes: [
        { id: 'gv-old-25', name: 'AtlasStudio-LTX25-Global', createdAt: '2026-01-01T00:00:00Z' },
        { id: 'gv-personal', name: 'meus-datasets-pessoais', createdAt: '2026-01-01T00:00:00Z' },
        { id: 'cmxhqqtvw000007l48ydr2ere', name: 'AtlasStudio-LTX23-Global', createdAt: '2026-12-10T00:00:00Z' },
      ],
      gpuCatalog: [
        { id: 'NVIDIA L40S', name: 'L40S', memoryGb: 48, securePrice: 0.86, communityPrice: 0.79, availability: 'HIGH' },
      ],
      dataCenters: [
        { id: 'US-CA-2', region: 'US', gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }] },
      ],
    })

    expect(plan.compatibleGlobalVolume?.volumeId).toBe('cmxhqqtvw000007l48ydr2ere')
    expect(plan.allGlobalVolumes?.find((v) => v.volumeId === 'gv-old-25')?.compatible).toBe(false)
    expect(plan.allGlobalVolumes?.find((v) => v.volumeId === 'gv-personal')?.compatible).toBe(false)
    expect(plan.selected?.globalVolumeId).toBe('cmxhqqtvw000007l48ydr2ere')
    expect(plan.selected?.globalVolumeMountPath).toBe('/workspace-global')
    expect(plan.selected?.requiredDiskGb).toBe(80)
    expect(plan.selected?.needsModelDownload).toBe(false)

    // End-to-end: mesmo com biblioteca legada, nova contratação envia apenas o disco local do Pod.
    const { owner, project, run, imgPath, wavPath } = seedProjectAndRun(tmpDir, 'global-vol-e2e')
    const createdBodies: Array<Record<string, unknown>> = []
    let termCalled = false
    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [],
      listGlobalVolumes: vi.fn(async () => { throw new Error('API Global Volume indisponível') }),
      listGpuTypes: async () => [
        { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 0.86 }, availability: 'HIGH' },
      ],
      listDataCenters: async () => [
        { id: 'US-CA-2', region: 'US', gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }] },
      ],
      createPod: async (body: Record<string, unknown>) => {
        createdBodies.push(body)
        return {
          id: 'pod-gv-1',
          name: String(body.name ?? ''),
          status: 'RUNNING',
          ports: ['8188/http'],
          gpu: { id: 'NVIDIA L40S', count: 1, memory: 48 },
          cost: 0.86,
          dataCenterId: 'US-CA-2',
          mounts: body.mounts,
        }
      },
      stopPod: async (id: string) => ({ id, status: 'EXITED' }),
      terminatePod: async (id: string) => {
        termCalled = true
        return { id, status: 'TERMINATED' }
      },
      getPod: async (id: string) => ({ id, status: termCalled ? 'TERMINATED' : 'RUNNING' }),
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_test',
      createRunpodClient: () => fakeRp,
      createComfyClient: () =>
        makeHealthyComfyClient({
          gpuName: 'NVIDIA L40S',
          vramGb: 44.39, // VRAM GiB real reportada pela L40S (ECC)
          requiredClasses,
        }),
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      telemetryStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-gv-1',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      prompt: 'Studio lighting performance',
      imagePath: imgPath,
      audioPath: wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      useNetworkVolume: false,
      useGlobalVolume: true, // Cliente legado não pode reativar a integração.
    })

    expect(res.status).toBe('ok')
    expect(createdBodies).toHaveLength(1)
    expect(createdBodies[0]?.disk).toBe(40)
    expect(createdBodies[0]?.mounts).toEqual({
      persistent: { size: expect.any(Number), path: '/workspace' },
    })
    expect(fakeRp.listGlobalVolumes).not.toHaveBeenCalled()
    expect(termCalled).toBe(true)
  })

  it('detects 0% GPU stall during active ComfyUI execution, interrupts prompt, throws COMFY_RENDER_GPU_STALLED and terminates Pod without waiting 90 min', async () => {
    const { owner, project, run, imgPath, wavPath } = seedProjectAndRun(tmpDir, 'gpu-stall-guard')
    let interruptCalled = false
    let termCalled = false
    let nvidiaSmiProbes = 0

    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [],
      listGlobalVolumes: async () => [],
      listGpuTypes: async () => [
        { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 1.09 }, availability: 'HIGH' },
      ],
      listDataCenters: async () => [
        { id: 'EU-NL-1', region: 'EU', gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }] },
      ],
      createPod: async (body: Record<string, unknown>) => ({
        id: 'pod-stalled-1',
        name: String(body.name ?? ''),
        status: 'RUNNING',
        ports: ['8188/http'],
        gpu: { id: 'NVIDIA L40S', count: 1, memory: 48 },
        cost: 1.09,
        dataCenterId: 'EU-NL-1',
      }),
      execPod: async (_id: string, payload: { command: string[] }) => {
        const joined = payload.command.join(' ')
        if (joined.includes('utilization.gpu')) {
          nvidiaSmiProbes += 1
          return { exitCode: 0, stdout: '0, 28000\n', stderr: '' }
        }
        return {
          exitCode: 0,
          stdout: [
            'CUDA:NVIDIA L40S, 570.124.06, 45455 MiB, 8.9',
            'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=8.9 miss=none',
            `DF:${68 * 1024 ** 3}`,
            `DF_INFO:/dev/nvme0n1|${80 * 1024 ** 3}|${12 * 1024 ** 3}|${68 * 1024 ** 3}`,
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `FSZ:${m.filename}=${m.expectedSizeBytes}:0`),
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `HDR:${m.filename}=OK`),
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `SHA:${m.filename}=OK`),
            'PARTS:',
            'LOG_START',
          ].join('\n'),
          stderr: '',
        }
      },
      stopPod: async (id: string) => ({ id, status: 'EXITED' }),
      terminatePod: async (id: string) => {
        termCalled = true
        return { id, status: 'TERMINATED' }
      },
      getPod: async (id: string) => ({ id, status: termCalled ? 'TERMINATED' : 'RUNNING' }),
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const stalledComfyClient = {
      ...makeHealthyComfyClient({
        gpuName: 'NVIDIA L40S',
        vramGb: 44.39,
        requiredClasses,
      }),
      queuePrompt: async () => 'prompt-stalled-1',
      history: async () => null,
      queue: async () => ({ running: ['prompt-stalled-1'], pending: [] }),
      interrupt: async () => {
        interruptCalled = true
      },
    } as unknown as ComfyClient

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_test',
      createRunpodClient: () => fakeRp,
      createComfyClient: () => stalledComfyClient,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      telemetryStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
      bootPollIntervalMs: 5,
      pollIntervalMs: 15,
      provisionPollIntervalMs: 5,
      renderGpuIdleProbeDelayMs: 20,
      renderGpuIdleProbeIntervalMs: 25,
      renderGpuIdleStallTimeoutMs: 120,
      renderActiveTimeoutMs: 10_000,
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-stall-1',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V16',
      prompt: 'Studio lighting performance',
      imagePath: imgPath,
      audioPath: wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      useNetworkVolume: false,
    })

    expect(res.status).not.toBe('ok')
    expect(res.error?.message).toMatch(/COMFY_RENDER_GPU_STALLED/)
    expect(nvidiaSmiProbes).toBeGreaterThanOrEqual(2)
    expect(interruptCalled).toBe(true)
    expect(termCalled).toBe(true)
  })

  it('does NOT trigger COMFY_RENDER_GPU_STALLED while prompt is still waiting in ComfyUI pending queue', async () => {
    const { owner, project, run, imgPath, wavPath } = seedProjectAndRun(tmpDir, 'pending-not-stalled')
    let pollCount = 0
    let interruptCalled = false
    let termCalled = false

    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [],
      listGlobalVolumes: async () => [],
      listGpuTypes: async () => [
        { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 1.09 }, availability: 'HIGH' },
      ],
      listDataCenters: async () => [
        { id: 'EU-NL-1', region: 'EU', gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }] },
      ],
      createPod: async (body: Record<string, unknown>) => ({
        id: 'pod-pending-1',
        name: String(body.name ?? ''),
        status: 'RUNNING',
        ports: ['8188/http'],
        gpu: { id: 'NVIDIA L40S', count: 1, memory: 48 },
        cost: 1.09,
        dataCenterId: 'EU-NL-1',
      }),
      execPod: async (_id: string, payload: { command: string[] }) => {
        const joined = payload.command.join(' ')
        if (joined.includes('utilization.gpu')) {
          return { exitCode: 0, stdout: '0, 28000\n', stderr: '' }
        }
        return {
          exitCode: 0,
          stdout: [
            'CUDA:NVIDIA L40S, 570.124.06, 45455 MiB, 8.9',
            'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=8.9 miss=none',
            `DF:${68 * 1024 ** 3}`,
            `DF_INFO:/dev/nvme0n1|${80 * 1024 ** 3}|${12 * 1024 ** 3}|${68 * 1024 ** 3}`,
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `FSZ:${m.filename}=${m.expectedSizeBytes}:0`),
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `HDR:${m.filename}=OK`),
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `SHA:${m.filename}=OK`),
            'PARTS:',
            'LOG_START',
          ].join('\n'),
          stderr: '',
        }
      },
      stopPod: async (id: string) => ({ id, status: 'EXITED' }),
      terminatePod: async (id: string) => {
        termCalled = true
        return { id, status: 'TERMINATED' }
      },
      getPod: async (id: string) => ({ id, status: termCalled ? 'TERMINATED' : 'RUNNING' }),
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2

    const queuedComfyClient = {
      ...makeHealthyComfyClient({
        gpuName: 'NVIDIA L40S',
        vramGb: 44.39,
        requiredClasses,
      }),
      queuePrompt: async () => 'prompt-queued-2',
      history: async () => {
        pollCount += 1
        if (pollCount < 14) return null
        return {
          status: { status_str: 'success', completed: true },
          outputs: { '341': { videos: [{ filename: 'out_ok.mp4', subfolder: 'atlas', type: 'output' }] } },
        }
      },
      queue: async () => ({ running: ['other-scene-1'], pending: ['prompt-queued-2'] }),
      interrupt: async () => {
        interruptCalled = true
      },
    } as unknown as ComfyClient

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_test',
      createRunpodClient: () => fakeRp,
      createComfyClient: () => queuedComfyClient,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      telemetryStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
      bootPollIntervalMs: 5,
      pollIntervalMs: 15,
      provisionPollIntervalMs: 5,
      renderActiveTimeoutMs: 120,
      renderGpuIdleProbeDelayMs: 20,
      renderGpuIdleProbeIntervalMs: 20,
      renderGpuIdleStallTimeoutMs: 100,
    })

    const res = await svc.executeLipsyncGeneration({
      requestId: 'req-pending-2',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 2,
      sceneId: 'V17',
      prompt: 'Studio lighting performance',
      imagePath: imgPath,
      audioPath: wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      useNetworkVolume: false,
    })

    expect(res.status).toBe('ok')
    expect(interruptCalled).toBe(false)
    expect(termCalled).toBe(true)
  })

  it('authorizes RTX PRO 4500 SE (Blackwell Server Edition) for LTX-2.3 HQ-A while strictly rejecting non-SE RTX PRO 4500 Blackwell', () => {
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      useNetworkVolume: false,
      pods: [],
      networkVolumes: [],
      dataCenters: [],
      gpuCatalog: [
        { id: 'NVIDIA RTX PRO 4500 Blackwell', name: 'RTX PRO 4500 Blackwell', memoryGb: 32, securePrice: 0.72, communityPrice: 0.34, availability: 'HIGH' },
        { id: 'NVIDIA RTX PRO 4500 Blackwell Server Edition', name: 'RTX PRO 4500 SE', memoryGb: 32, securePrice: 0.72, communityPrice: 0.59, availability: 'HIGH' },
      ],
    })

    expect(plan.selected?.gpuId).toBe('NVIDIA RTX PRO 4500 Blackwell Server Edition')
    expect(plan.candidates.map((c) => c.gpuId)).toEqual(['NVIDIA RTX PRO 4500 Blackwell Server Edition'])
    expect(plan.discarded.find((d) => d.gpuId === 'NVIDIA RTX PRO 4500 Blackwell')?.reasonCode).toBe('INSUFFICIENT_VRAM')

    // Pods existentes com RTX PRO 4500 SE são aceitos no ranking, enquanto pods não-SE são ignorados
    const rankedPods = rankCompatibleRunpodPodsForLipsync(
      [
        {
          id: 'pod-se-1',
          name: 'changing_yellow_rooster-migration-5',
          status: 'EXITED',
          gpuType: 'RTX PRO 4500 SE',
          gpuMemoryGb: 32,
          costPerHr: 0.72,
          dataCenterId: 'EU-RO-1',
          image: 'runpod/comfyui:2.5.0-comfyuiv0.44.0-cuda12.8',
          hasComfyPort: true,
          comfyProxyUrl: 'https://pod-se-1-8188.proxy.runpod.net',
          actions: ['start'],
        },
        {
          id: 'pod-nonse-1',
          name: 'pod-workstation-nonse',
          status: 'EXITED',
          gpuType: 'NVIDIA RTX PRO 4500 Blackwell',
          gpuMemoryGb: 32,
          costPerHr: 0.72,
          dataCenterId: 'EU-RO-1',
          image: 'runpod/comfyui:2.5.0-comfyuiv0.44.0-cuda12.8',
          hasComfyPort: true,
          comfyProxyUrl: 'https://pod-nonse-1-8188.proxy.runpod.net',
          actions: ['start'],
        },
      ],
      { targetPreset: 'ltx-2.3-hq-a', maxCostPerHr: 1.11 },
    )
    expect(rankedPods.map((p) => p.id)).toEqual(['pod-se-1'])
  })

  it('regeneração pedida pelo QC renderiza de novo em vez de reaproveitar o vídeo reprovado da tentativa anterior (que já foi apagado do Pod → 404)', async () => {
    const { owner, project, run, imgPath, wavPath } = seedProjectAndRun(tmpDir, 'qc-regen-no-stale-recovery')
    const bindingStore = new RunpodProductionBindingStore()
    bindingStore.upsertBinding({
      runId: run.id,
      ownerUserId: owner,
      projectId: project.id,
      submittedJobs: [
        { sceneNumber: 1, sceneId: 'V03', requestId: 'req-v03', providerJobId: 'prompt-rejected', submittedAt: new Date().toISOString() },
      ],
    })
    const historyAsked: string[] = []
    let queued = 0
    const fakeRp = {
      listPods: async () => [],
      listNetworkVolumes: async () => [],
      listGlobalVolumes: async () => [],
      listGpuTypes: async () => [
        { id: 'NVIDIA L40S', name: 'L40S', memory: 48, price: { secure: 0.86 }, availability: 'HIGH' },
      ],
      listDataCenters: async () => [
        { id: 'EU-NL-1', region: 'EU', gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }] },
      ],
      createPod: async (body: Record<string, unknown>) => ({
        id: 'pod-qc-regen-1',
        name: String(body.name ?? ''),
        status: 'RUNNING',
        ports: ['8188/http'],
        gpu: { id: 'NVIDIA L40S', count: 1, memory: 48 },
        cost: 0.86,
        dataCenterId: 'EU-NL-1',
      }),
      execPod: async (_id: string, payload: { command: string[] }) => {
        const joined = payload.command.join(' ')
        if (joined.includes('utilization.gpu')) return { exitCode: 0, stdout: '97, 38000\n', stderr: '' }
        return {
          exitCode: 0,
          stdout: [
            'CUDA:NVIDIA L40S, 570.124.06, 45455 MiB, 8.9',
            'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=8.9 miss=none',
            `DF:${68 * 1024 ** 3}`,
            `DF_INFO:/dev/nvme0n1|${80 * 1024 ** 3}|${12 * 1024 ** 3}|${68 * 1024 ** 3}`,
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `FSZ:${m.filename}=${m.expectedSizeBytes}:0`),
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `HDR:${m.filename}=OK`),
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `SHA:${m.filename}=OK`),
            'PARTS:',
            'LOG_START',
          ].join('\n'),
          stderr: '',
        }
      },
      stopPod: async (id: string) => ({ id, status: 'EXITED' }),
      terminatePod: async (id: string) => ({ id, status: 'TERMINATED' }),
      getPod: async (id: string) => ({ id, status: 'RUNNING' }),
      listPodBilling: async () => ({ records: [] }),
    } as unknown as RunpodClientV2
    const comfy = {
      ...makeHealthyComfyClient({ gpuName: 'NVIDIA L40S', vramGb: 44.39, requiredClasses }),
      queuePrompt: async () => {
        queued += 1
        return 'prompt-regen'
      },
      history: async (promptId: string) => {
        historyAsked.push(promptId)
        return {
          status: { status_str: 'success', completed: true },
          outputs: { '341': { videos: [{ filename: `${promptId}.mp4`, subfolder: 'atlas', type: 'output' }] } },
        }
      },
      queue: async () => ({ running: [], pending: [] }),
    } as unknown as ComfyClient

    const svc = new ComfyLipsyncExecutionService({
      getRunpodApiKey: () => 'rp_test',
      createRunpodClient: () => fakeRp,
      createComfyClient: () => comfy,
      watchdog: new RunpodPilotWatchdog({ verifyIntervalMs: 5 }),
      telemetryStore,
      tempPodRegistry: new RunpodTempPodRegistry(),
      bindingStore,
      bootPollIntervalMs: 5,
      pollIntervalMs: 5,
      provisionPollIntervalMs: 5,
    })

    await svc.executeLipsyncGeneration({
      requestId: 'req-v03-qc1',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V03',
      prompt: 'Studio lighting performance',
      imagePath: imgPath,
      audioPath: wavPath,
      audioDurationSec: 5,
      workflowSelection: { preset: 'ltx-2.3-hq-a' },
      allowTemporaryPodCreation: true,
      terminateTemporaryPodOnFinish: true,
      useNetworkVolume: false,
    })

    expect(historyAsked).not.toContain('prompt-rejected')
    expect(queued).toBe(1)
  })
})
