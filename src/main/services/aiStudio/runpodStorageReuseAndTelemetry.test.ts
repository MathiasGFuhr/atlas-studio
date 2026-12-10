import { describe, expect, it, vi } from 'vitest'
import {
  LTX_2_3_VERIFIED_MODEL_MANIFEST,
  buildLtx23ExecDownloadCommand,
} from '../../../shared/aiStudio/ltx23Provisioning'
import { LTX_2_3_HQ_A_WORKFLOW, LTX_2_3_WORKFLOW, normalizeComfyConfig } from '../../../shared/comfy'
import {
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  deriveRunpodMultiGpuPanelSummary,
  planIntelligentRunpodGpuSelection,
} from '../../../shared/runpodGpuSelection'
import { ComfyClient, ComfyUnreachableError } from '../comfy/ComfyClient'
import { RunpodClientV2 } from '../comfy/runpod/RunpodClientV2'
import { inspectAndProvisionLtxPod, type Ltx23ProvisionClient } from './Ltx23PodProvisioningService'
import { RunpodGpuTelemetryStore } from './RunpodGpuTelemetryStore'

const WORKFLOW_CLASS_TYPES = [
  ...new Set([
    ...Object.values(LTX_2_3_HQ_A_WORKFLOW).map((n) => n.class_type),
    ...Object.values(LTX_2_3_WORKFLOW).map((n) => n.class_type),
  ]),
]

function makeMockComfyClient(
  presentByFolder: Record<string, string[]>,
  gpuOpts?: { name?: string; vramGb?: number },
): Ltx23ProvisionClient {
  const gpuName = gpuOpts?.name ?? 'cuda:0 NVIDIA L40S'
  const vramGb = gpuOpts?.vramGb ?? 44.39 // VRAM GiB real reportada pela L40S (48 GB nominais com ECC)
  return {
    systemStatsRaw: vi.fn().mockResolvedValue({
      system: {
        os: 'posix',
        python_version: '3.12.11',
        comfyui_version: '0.44.0',
        pytorch_version: '2.10.0+cu128',
      },
      devices: [
        {
          name: gpuName,
          type: 'cuda',
          index: 0,
          vram_total: Math.round(vramGb * 1024 ** 3),
          vram_free: Math.round(Math.max(1, vramGb - 2) * 1024 ** 3),
        },
      ],
    }),
    listObjectInfoClassTypes: vi.fn().mockResolvedValue(WORKFLOW_CLASS_TYPES),
    listModelFolders: vi.fn().mockResolvedValue(['checkpoints', 'text_encoders', 'loras', 'latent_upscale_models']),
    listModels: vi.fn().mockImplementation(async (folder: string) => presentByFolder[folder] ?? []),
    queueManagerModelInstall: vi.fn().mockResolvedValue(undefined),
    startManagerQueue: vi.fn().mockResolvedValue(undefined),
  }
}

describe('RunPod LTX-2.3 Storage Reuse & Telemetry Fixes', () => {
  it('sanitizes deleted legacy volume ID fjs5vmf8c2 and preserves new volume ID c05obl06ss in ComfyConfig', () => {
    const legacy = normalizeComfyConfig({
      runpodNetworkVolumeName: 'AtlasStudio-LTX25',
      runpodNetworkVolumeId: 'fjs5vmf8c2',
    })
    expect(legacy.runpodNetworkVolumeName).toBe('AtlasStudio-LTX23')
    expect(legacy.runpodNetworkVolumeId).toBe('')

    const clean = normalizeComfyConfig({
      runpodNetworkVolumeName: 'AtlasStudio-LTX23',
      runpodNetworkVolumeId: 'c05obl06ss',
    })
    expect(clean.runpodNetworkVolumeName).toBe('AtlasStudio-LTX23')
    expect(clean.runpodNetworkVolumeId).toBe('c05obl06ss')
  })

  it('strictly selects Secure Cloud GPU <= $1.11/h on Priority 2 for volume c05obl06ss (rejecting Community-only false candidates)', () => {
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
      useNetworkVolume: true,
      preferredStorageName: 'AtlasStudio-LTX23',
      explicitNetworkVolumeId: 'c05obl06ss',
      pods: [],
      networkVolumes: [
        {
          id: 'c05obl06ss',
          name: 'AtlasStudio-LTX23',
          sizeGb: 70,
          dataCenterId: 'EU-RO-1',
        },
      ],
      gpuCatalog: [
        {
          id: 'NVIDIA RTX PRO 6000 Blackwell Server Edition MIG 2g.48gb',
          name: 'RTX PRO 6000 MIG 2g.48gb',
          memoryGb: 48,
          securePrice: 1.29, // Above $1.11 cap in Secure Cloud!
          communityPrice: 1.0, // Community cannot mount Network Volumes!
          availability: 'LOW',
        },
        {
          id: 'NVIDIA RTX 6000 Ada Generation',
          name: 'RTX 6000 Ada',
          memoryGb: 48,
          securePrice: 0.99,
          communityPrice: 0.74,
          availability: 'LOW',
        },
        {
          id: 'NVIDIA L40S',
          name: 'L40S',
          memoryGb: 48,
          securePrice: 1.09,
          communityPrice: 0.79,
          availability: 'LOW',
        },
      ],
      dataCenters: [
        {
          id: 'EU-RO-1',
          region: 'EUROPE',
          networkVolumeTypes: ['STANDARD'],
          gpuAvailability: [
            { id: 'NVIDIA RTX PRO 6000 Blackwell Server Edition MIG 2g.48gb', availability: 'LOW' },
            { id: 'NVIDIA RTX 6000 Ada Generation', availability: 'LOW' },
          ],
        },
        {
          id: 'US-TX-4',
          region: 'NORTH_AMERICA',
          networkVolumeTypes: ['STANDARD'],
          gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }],
        },
      ],
      requiredModels: LTX_2_3_VERIFIED_MODEL_MANIFEST,
    })

    expect(plan.selected).not.toBeNull()
    expect(plan.selected!.priorityTier).toBe(2)
    expect(plan.selected!.mode).toBe('provision_with_storage')
    expect(plan.selected!.cloud).toBe('SECURE')
    expect(plan.selected!.gpuId).toBe('NVIDIA RTX 6000 Ada Generation')
    expect(plan.selected!.confirmedHourlyPriceUsd).toBe(0.99)
    expect(plan.selected!.networkVolumeId).toBe('c05obl06ss')
    expect(plan.selected!.networkVolumeName).toBe('AtlasStudio-LTX23')
    expect(plan.selected!.dataCenterId).toBe('EU-RO-1')
    expect(plan.storageFallbackReason).toBeNull()
  })

  it('reports factual storageFallbackReason before falling back to ephemeral storage when no eligible Secure GPU is available in EU-RO-1', () => {
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
      useNetworkVolume: true,
      preferredStorageName: 'AtlasStudio-LTX23',
      explicitNetworkVolumeId: 'c05obl06ss',
      pods: [],
      networkVolumes: [
        {
          id: 'c05obl06ss',
          name: 'AtlasStudio-LTX23',
          sizeGb: 70,
          dataCenterId: 'EU-RO-1',
        },
      ],
      gpuCatalog: [
        {
          id: 'NVIDIA L40S',
          name: 'L40S',
          memoryGb: 48,
          securePrice: 1.09,
          communityPrice: 0.79,
          availability: 'HIGH',
        },
      ],
      dataCenters: [
        {
          id: 'EU-RO-1',
          region: 'EUROPE',
          networkVolumeTypes: ['STANDARD'],
          gpuAvailability: [],
        },
        {
          id: 'US-TX-4',
          region: 'NORTH_AMERICA',
          gpuAvailability: [{ id: 'NVIDIA L40S', availability: 'HIGH' }],
        },
      ],
      requiredModels: LTX_2_3_VERIFIED_MODEL_MANIFEST,
    })

    expect(plan.selected?.mode).toBe('provision_other_datacenter')
    expect(plan.storageFallbackReason).toBeTruthy()
    expect(plan.storageFallbackReason).toContain('AtlasStudio-LTX23')
    expect(plan.storageFallbackReason).toContain('c05obl06ss')
    expect(plan.storageFallbackReason).toContain('EU-RO-1')
  })

  it('reuses 100% of verified LTX-2.3 models (0 bytes downloaded) and computes real MooseFS volume occupancy via du + quota', async () => {
    const presentByFolder: Record<string, string[]> = {}
    const fszLines: string[] = []
    const hdrLines: string[] = []
    for (const m of LTX_2_3_VERIFIED_MODEL_MANIFEST) {
      presentByFolder[m.folder] = [...(presentByFolder[m.folder] ?? []), m.filename]
      fszLines.push(`FSZ:${m.filename}=${m.expectedSizeBytes}:0`)
      hdrLines.push(`HDR:${m.filename}=OK`)
    }
    const client = makeMockComfyClient(presentByFolder)
    const execCalls: string[][] = []
    const telemetryEvents: Array<{ storageUsage: unknown; presentModels: string[]; missingModels: string[] }> = []

    const usedBytes = Math.round(53.4 * 1024 ** 3) // ~53.4 GiB used in 70 GiB volume
    const res = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      podId: 'pod_reuse_01',
      networkVolumeId: 'c05obl06ss',
      networkVolumeSizeGb: 70,
      baseUrl: 'https://pod_reuse_01-8188.proxy.runpod.net',
      workflow: LTX_2_3_HQ_A_WORKFLOW,
      client,
      execInPod: async (command) => {
        execCalls.push(command)
        return {
          exitCode: 0,
          stdout: [
            'CUDA:NVIDIA L40S, 570.124.06, 45455 MiB, 8.9',
            'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=8.9 miss=none',
            // MooseFS cluster df reporting 2.3 PB total / 491 TB avail!
            'DF:539860000000000',
            'DF_INFO:mfs#euro.runpod.net:9421|2528876743884800|1989016743884800|539860000000000',
            `DU_WS:${usedBytes}`,
            ...fszLines,
            ...hdrLines,
            'PARTS:',
            'LOG_START',
          ].join('\n'),
        }
      },
      onStorageTelemetry: (update) => {
        telemetryEvents.push(update)
      },
    })

    expect(res.ok).toBe(true)
    expect(res.reusedModels).toHaveLength(5)
    expect(res.downloadedModels).toHaveLength(0)
    expect(res.missingModelsAfter).toHaveLength(0)
    expect(res.downloadDurationSec).toBe(0)
    // Only inspection + SHA-256 verification execs, NO download command launched!
    expect(execCalls.some((c) => c.join(' ').includes('atlas_ltx_dl.sh'))).toBe(false)
    expect(execCalls.length).toBeLessThanOrEqual(2)
    expect(client.queueManagerModelInstall).not.toHaveBeenCalled()
    // Real MooseFS occupancy from du + 70 GB quota (NOT 2.3 PB cluster size!)
    expect(res.storageUsage).not.toBeNull()
    expect(res.storageUsage!.source).toBe('volume_quota_du')
    expect(res.storageUsage!.totalBytes).toBe(70 * 1024 ** 3)
    expect(res.storageUsage!.usedBytes).toBe(usedBytes)
    expect(res.storageUsage!.freeBytes).toBe(70 * 1024 ** 3 - usedBytes)
    expect(telemetryEvents[0]?.presentModels).toHaveLength(5)
    expect(telemetryEvents[0]?.missingModels).toHaveLength(0)
  })

  it('blocks download with INSUFFICIENT_POD_DISK_SPACE when MooseFS du shows volume quota is nearly full (like legacy 61/70 GB)', async () => {
    const client = makeMockComfyClient({
      checkpoints: [],
      text_encoders: [],
      loras: [],
      latent_upscale_models: [],
    })
    const usedBytes = Math.round(61 * 1024 ** 3) // 61 GiB already occupied out of 70 GiB!

    const res = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      podId: 'pod_full_vol',
      networkVolumeId: 'c05obl06ss',
      networkVolumeSizeGb: 70,
      baseUrl: 'https://pod_full_vol-8188.proxy.runpod.net',
      workflow: LTX_2_3_HQ_A_WORKFLOW,
      client,
      execInPod: async () => ({
        exitCode: 0,
        stdout: [
          'CUDA:NVIDIA RTX PRO 4500 Blackwell, 570.124.06, 32607 MiB, 12.0',
          'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=12.0 miss=none',
          'DF:539860000000000',
          'DF_INFO:mfs#euro.runpod.net:9421|2528876743884800|1989016743884800|539860000000000',
          `DU_WS:${usedBytes}`,
          'PARTS:',
          'LOG_START',
        ].join('\n'),
      }),
    })

    expect(res.ok).toBe(false)
    expect(res.failureCode).toBe('INSUFFICIENT_POD_DISK_SPACE')
    expect(res.diskSpace.status).toBe('insufficient')
    expect(res.diskSpace.freeBytes).toBe(70 * 1024 ** 3 - usedBytes)
  })

  it('selectively re-downloads ONLY corrupted or truncated model while reusing the other 4 intact models', async () => {
    const corruptedAsset = LTX_2_3_VERIFIED_MODEL_MANIFEST[4]! // upscaler (~0.93 GiB)
    const presentByFolder: Record<string, string[]> = {}
    for (const m of LTX_2_3_VERIFIED_MODEL_MANIFEST) {
      presentByFolder[m.folder] = [...(presentByFolder[m.folder] ?? []), m.filename]
    }
    const client = makeMockComfyClient(presentByFolder)
    let callIdx = 0
    const res = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      podId: 'pod_partial_01',
      networkVolumeId: 'c05obl06ss',
      networkVolumeSizeGb: 70,
      baseUrl: 'https://pod_partial_01-8188.proxy.runpod.net',
      workflow: LTX_2_3_HQ_A_WORKFLOW,
      client,
      pollIntervalMs: 10,
      timeoutMs: 5000,
      execInPod: async (cmd) => {
        callIdx += 1
        const joined = cmd.join(' ')
        if (joined.includes('base64 -d > /tmp/atlas_ltx_dl.sh')) {
          return { exitCode: 0, stdout: 'STARTED' }
        }
        // First probe: upscaler has BAD safetensors header; after download launched (call >= 3): OK
        const fixed = callIdx >= 3
        const lines = [
          'CUDA:NVIDIA RTX PRO 4500 Blackwell, 570.124.06, 32607 MiB, 12.0',
          'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=12.0 miss=none',
          'DF_INFO:mfs#euro.runpod.net:9421|2528876743884800|1989016743884800|539860000000000',
          `DU_WS:${Math.round(52 * 1024 ** 3)}`,
          ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) =>
            m.filename === corruptedAsset.filename && !fixed
              ? `FSZ:${m.filename}=${Math.floor(m.expectedSizeBytes * 0.5)}:0`
              : `FSZ:${m.filename}=${m.expectedSizeBytes}:0`,
          ),
          ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) =>
            m.filename === corruptedAsset.filename && !fixed
              ? `HDR:${m.filename}=BAD`
              : `HDR:${m.filename}=OK`,
          ),
          'PARTS:',
          'LOG_START',
          fixed ? '[ATLAS-LTX23] ALL_MODELS_READY' : '[ATLAS-LTX23] DOWNLOADING',
        ]
        return { exitCode: 0, stdout: lines.join('\n') }
      },
    })

    expect(res.ok).toBe(true)
    expect(res.reusedModels).toHaveLength(4)
    expect(res.reusedModels).not.toContain(corruptedAsset.filename)
    expect(res.corruptedModelsReplaced).toEqual([corruptedAsset.filename])
    expect(res.downloadedModels).toEqual([corruptedAsset.filename])
    expect(res.missingModelsAfter).toEqual([])
  })

  it('ComfyClient.listModels treats 404 on empty model folder as [] when /system_stats is healthy, and throws when Pod is dead', async () => {
    const aliveFetch = vi.fn().mockImplementation(async (url: string) => {
      if (url.endsWith('/models/checkpoints')) return new Response('Not Found', { status: 404 })
      if (url.endsWith('/system_stats')) {
        return new Response(JSON.stringify({ system: { comfyui_version: '0.44.0' }, devices: [] }), { status: 200 })
      }
      return new Response('[]', { status: 200 })
    })
    const aliveClient = new ComfyClient('https://alive-8188.proxy.runpod.net', {
      authToken: 'Bearer test-token-1234',
      fetchFn: aliveFetch as unknown as typeof fetch,
    })
    expect(await aliveClient.listModels('checkpoints')).toEqual([])

    const deadFetch = vi.fn().mockImplementation(async () => new Response('Not Found', { status: 404 }))
    const deadClient = new ComfyClient('https://dead-8188.proxy.runpod.net', {
      authToken: 'Bearer test-token-1234',
      fetchFn: deadFetch as unknown as typeof fetch,
    })
    await expect(deadClient.listModels('checkpoints')).rejects.toBeInstanceOf(ComfyUnreachableError)
  })

  it('preserves persistent volume telemetry, real hourly rate ($0.72/h), occupancy and accrued cost across partial updates and Multi-GPU runs', () => {
    const store = new RunpodGpuTelemetryStore()
    store.upsertRunEnvironment('run-muro', {
      projectId: 'proj-muro',
      projectName: 'O Muro Caiu',
      podId: 'pod_euro1_01',
      podName: 'atlas-pilot-temp-ltx23-muro',
      gpuId: 'NVIDIA RTX PRO 4500 Blackwell',
      gpuDisplayName: 'RTX PRO 4500',
      vramGb: 32,
      dataCenterId: 'EU-RO-1',
      storageMode: 'network_volume',
      storageId: 'c05obl06ss',
      storageName: 'AtlasStudio-LTX23',
      storageCapacityGb: 70,
      hourlyPriceUsd: 0.72,
      accruedCostUsd: 0.048,
      priceConfirmed: true,
      preparationPhase: 'downloading_models',
      preparationMessage: 'Verificando modelos no volume persistente…',
    })

    // Simulate intermediate download/storage progress callbacks with partial payloads
    store.upsertRunEnvironment('run-muro', {
      podId: 'pod_euro1_01',
      preparationPhase: 'downloading_models',
      storageUsage: {
        mountPath: '/workspace',
        totalBytes: 70 * 1024 ** 3,
        usedBytes: 53 * 1024 ** 3,
        freeBytes: 17 * 1024 ** 3,
        percentUsed: 75.7,
        source: 'volume_quota_du',
      },
      presentModels: ['ltx-2.3-22b-dev-fp8.safetensors'],
      missingModels: ['ltx-2.3-spatial-upscaler-x2-1.1.safetensors'],
    })

    // Add a second concurrent production (Multi-GPU per production preserved!)
    store.upsertRunEnvironment('run-segundo', {
      projectId: 'proj-segundo',
      projectName: 'Segunda Produção',
      podId: 'pod_other_02',
      gpuId: 'NVIDIA L40S',
      gpuDisplayName: 'L40S',
      vramGb: 48,
      dataCenterId: 'US-TX-4',
      storageMode: 'ephemeral_other_dc',
      hourlyPriceUsd: 1.09,
      accruedCostUsd: 0.11,
      priceConfirmed: true,
      preparationPhase: 'rendering',
      preparationMessage: 'Renderizando cena V01…',
    })

    const live = store.getLiveState()
    const summary = deriveRunpodMultiGpuPanelSummary(live, 'run-muro')
    expect(summary.focusedEnv).not.toBeNull()
    expect(summary.focusedEnv!.storageMode).toBe('network_volume')
    expect(summary.focusedEnv!.storageId).toBe('c05obl06ss')
    expect(summary.focusedEnv!.storageName).toBe('AtlasStudio-LTX23')
    expect(summary.focusedEnv!.dataCenterId).toBe('EU-RO-1')
    expect(summary.focusedEnv!.hourlyPriceUsd).toBe(0.72)
    expect(summary.focusedEnv!.accruedCostUsd).toBe(0.048)
    expect(summary.focusedEnv!.storageUsage?.percentUsed).toBe(75.7)
    expect(summary.focusedEnv!.presentModels).toEqual(['ltx-2.3-22b-dev-fp8.safetensors'])
    expect(summary.focusedEnv!.missingModels).toEqual(['ltx-2.3-spatial-upscaler-x2-1.1.safetensors'])

    // Multi-GPU totals preserved without clobbering
    expect(summary.activeGpuCount).toBe(2)
    expect(summary.aggregateHourlyCostUsd).toBe(1.81)
    expect(summary.aggregateAccruedCostUsd).toBe(0.158)
  })

  it('download command validates exact byte size, safetensors data_offsets and official SHA-256 without LTX-2.5 files', () => {
    const cmd = buildLtx23ExecDownloadCommand(LTX_2_3_VERIFIED_MODEL_MANIFEST, {
      sharedVolumeLock: true,
      podId: 'pod123456',
    })
    expect(cmd).toContain('json.loads')
    expect(cmd).toContain('data_offsets')
    expect(cmd).toContain('sha256sum')
    expect(cmd).toContain('s==e')
    expect(cmd).toContain('-eq "$2"')
    expect(cmd).toContain('ltx-2.3-22b-dev-fp8.safetensors')
    expect(cmd).toContain('28606c5b5a06ce56f896d4dfcb20f212739e07a68fbe48e53638188449d26450')
    expect(cmd).toContain('29145431166')
    expect(cmd).not.toContain('ltx-2.5')
  })

  it('rejects a 99.5% truncated model file as incomplete and selectively re-downloads ONLY that file', async () => {
    const truncatedAsset = LTX_2_3_VERIFIED_MODEL_MANIFEST[0]! // 29.14 GB checkpoint
    const truncated995Bytes = Math.floor(truncatedAsset.expectedSizeBytes * 0.995)
    expect(truncated995Bytes).toBeLessThan(truncatedAsset.expectedSizeBytes)

    const presentByFolder: Record<string, string[]> = {
      checkpoints: ['ltx-2.3-22b-dev-fp8.safetensors'],
      text_encoders: ['gemma_3_12B_it_fp4_mixed.safetensors'],
      loras: [
        'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
        'gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
      ],
      latent_upscale_models: ['ltx-2.3-spatial-upscaler-x2-1.1.safetensors'],
    }
    const client = makeMockComfyClient(presentByFolder)
    let downloadLaunched = false
    const res = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      podId: 'pod_trunc995',
      networkVolumeId: 'c05obl06ss',
      networkVolumeSizeGb: 70,
      baseUrl: 'https://pod_trunc995-8188.proxy.runpod.net',
      workflow: LTX_2_3_HQ_A_WORKFLOW,
      client,
      pollIntervalMs: 10,
      timeoutMs: 5000,
      execInPod: async (cmd) => {
        const joined = cmd.join(' ')
        if (joined.includes('atlas_ltx_dl.sh')) {
          downloadLaunched = true
          return { exitCode: 0, stdout: 'STARTED' }
        }
        if (joined.includes('SHA_JOB_LAUNCHED')) {
          return {
            exitCode: 0,
            stdout: LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `SHA:${m.filename}=OK`).join('\n'),
          }
        }
        const fixed = downloadLaunched
        const lines = [
          'CUDA:NVIDIA RTX PRO 4500 Blackwell, 570.124.06, 32607 MiB, 12.0',
          'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=12.0 miss=none',
          'DF_INFO:mfs#euro.runpod.net:9421|2528876743884800|1989016743884800|539860000000000',
          `DU_WS:${Math.round(41 * 1024 ** 3)}`,
          ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) =>
            m.filename === truncatedAsset.filename && !fixed
              ? `FSZ:${m.filename}=${truncated995Bytes}:0`
              : `FSZ:${m.filename}=${m.expectedSizeBytes}:0`,
          ),
          ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) =>
            m.filename === truncatedAsset.filename && !fixed ? `HDR:${m.filename}=BAD` : `HDR:${m.filename}=OK`,
          ),
          'PARTS:',
          'LOG_START',
          fixed ? '[ATLAS-LTX23] ALL_MODELS_READY' : '[ATLAS-LTX23] DOWNLOADING',
        ]
        return { exitCode: 0, stdout: lines.join('\n') }
      },
    })

    expect(downloadLaunched).toBe(true)
    expect(res.ok).toBe(true)
    expect(res.reusedModels).toHaveLength(4)
    expect(res.reusedModels).not.toContain(truncatedAsset.filename)
    expect(res.corruptedModelsReplaced).toEqual([truncatedAsset.filename])
    expect(res.downloadedModels).toEqual([truncatedAsset.filename])
  })

  it('rejects a model with exact byte size and valid safetensors header when SHA-256 mismatches, and selectively re-downloads ONLY that file', async () => {
    const badShaAsset = LTX_2_3_VERIFIED_MODEL_MANIFEST[3]! // gemma text encoder
    const presentByFolder: Record<string, string[]> = {
      checkpoints: ['ltx-2.3-22b-dev-fp8.safetensors'],
      text_encoders: ['gemma_3_12B_it_fp4_mixed.safetensors'],
      loras: [
        'ltx_2.3_22b_distilled_1.1_lora_dynamic_fro09_avg_rank_111_bf16.safetensors',
        'gemma-3-12b-it-abliterated_lora_rank64_bf16.safetensors',
      ],
      latent_upscale_models: ['ltx-2.3-spatial-upscaler-x2-1.1.safetensors'],
    }
    const client = makeMockComfyClient(presentByFolder)
    let downloadLaunched = false
    const res = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      podId: 'pod_badsha',
      networkVolumeId: 'c05obl06ss',
      networkVolumeSizeGb: 70,
      baseUrl: 'https://pod_badsha-8188.proxy.runpod.net',
      workflow: LTX_2_3_HQ_A_WORKFLOW,
      client,
      pollIntervalMs: 10,
      timeoutMs: 5000,
      execInPod: async (cmd) => {
        const joined = cmd.join(' ')
        if (joined.includes('atlas_ltx_dl.sh')) {
          downloadLaunched = true
          return { exitCode: 0, stdout: 'STARTED' }
        }
        if (joined.includes('SHA_JOB_LAUNCHED')) {
          return {
            exitCode: 0,
            stdout: LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) =>
              m.filename === badShaAsset.filename && !downloadLaunched
                ? `SHA:${m.filename}=BAD`
                : `SHA:${m.filename}=OK`,
            ).join('\n'),
          }
        }
        const lines = [
          'CUDA:NVIDIA RTX PRO 4500 Blackwell, 570.124.06, 32607 MiB, 12.0',
          'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=12.0 miss=none',
          'DF_INFO:mfs#euro.runpod.net:9421|2528876743884800|1989016743884800|539860000000000',
          `DU_WS:${Math.round(41 * 1024 ** 3)}`,
          ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `FSZ:${m.filename}=${m.expectedSizeBytes}:0`),
          ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `HDR:${m.filename}=OK`),
          'PARTS:',
          'LOG_START',
          downloadLaunched ? '[ATLAS-LTX23] ALL_MODELS_READY' : '[ATLAS-LTX23] DOWNLOADING',
        ]
        return { exitCode: 0, stdout: lines.join('\n') }
      },
    })

    expect(downloadLaunched).toBe(true)
    expect(res.ok).toBe(true)
    expect(res.reusedModels).toHaveLength(4)
    expect(res.reusedModels).not.toContain(badShaAsset.filename)
    expect(res.corruptedModelsReplaced).toEqual([badShaAsset.filename])
    expect(res.downloadedModels).toEqual([badShaAsset.filename])
  })

  it('RunpodClientV2.execPod clamps timeoutSeconds <= 25 to satisfy RunPod API v2 validation', async () => {
    let capturedBody: Record<string, unknown> | null = null
    const mockFetch = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      capturedBody = JSON.parse(String(init?.body ?? '{}'))
      return new Response(JSON.stringify({ exitCode: 0, stdout: 'ok', stderr: '' }), { status: 200 })
    })
    const client = new RunpodClientV2({
      apiKey: 'rpa_test_key',
      fetchFn: mockFetch as unknown as typeof fetch,
    })
    await client.execPod('pod_test_1', { command: ['echo', 'hi'], timeoutSeconds: 180 })
    expect(capturedBody).not.toBeNull()
    expect(capturedBody!.timeoutSeconds).toBe(25)
  })

  it('runtime VRAM validation accepts L40S (44.39 GiB ECC) and rejects RTX PRO 4500 (31.37 GiB) for LTX-2.3 HQ-A', async () => {
    const presentByFolder: Record<string, string[]> = {}
    for (const m of LTX_2_3_VERIFIED_MODEL_MANIFEST) {
      presentByFolder[m.folder] = [...(presentByFolder[m.folder] ?? []), m.filename]
    }
    const client32 = makeMockComfyClient(presentByFolder, {
      name: 'cuda:0 NVIDIA RTX PRO 4500 Blackwell',
      vramGb: 31.37,
    })
    const res32 = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      podId: 'pod_32gb_reject',
      baseUrl: 'https://pod_32gb_reject-8188.proxy.runpod.net',
      workflow: LTX_2_3_HQ_A_WORKFLOW,
      client: client32,
      execInPod: async () => ({
        exitCode: 0,
        stdout: [
          'CUDA:NVIDIA RTX PRO 4500 Blackwell, 570.124.06, 32125 MiB, 12.0',
          'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=12.0 miss=none',
          'PARTS:',
          'LOG_START',
        ].join('\n'),
      }),
    })
    expect(res32.ok).toBe(false)
    expect(res32.failureCode).toBe('INCOMPATIBLE_GPU_ENVIRONMENT')
    expect(res32.message).toMatch(/48 GB/)

    // Exceção explícita autorizada: RTX PRO 4500 SE (Server Edition · 31.37 GiB ECC) É ACEITA para LTX-2.3 HQ-A,
    // mesmo quando nvidia-smi dentro do container omite "Server Edition" no nome PCIe da placa.
    const res4500Se = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      podId: 'pod_4500_se_ok',
      expectedGpuType: 'NVIDIA RTX PRO 4500 Blackwell Server Edition',
      baseUrl: 'https://pod_4500_se_ok-8188.proxy.runpod.net',
      workflow: LTX_2_3_HQ_A_WORKFLOW,
      client: client32,
      execInPod: async () => ({
        exitCode: 0,
        stdout: [
          'CUDA:NVIDIA RTX PRO 4500 Blackwell, 570.124.06, 32125 MiB, 12.0',
          'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=12.0 miss=none',
          ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `FSZ:${m.filename}=${m.expectedSizeBytes}:0`),
          ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `HDR:${m.filename}=OK`),
          ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `SHA:${m.filename}=OK`),
          'PARTS:',
          'LOG_START',
        ].join('\n'),
      }),
    })
    expect(res4500Se.ok).toBe(true)
    expect(res4500Se.runtimeValidation?.ok).toBe(true)
  })

  it('Global Volume: NEVER symlinks into /workspace-global FUSE; removes stale FUSE symlinks, copies sequentially to local NVMe SSD with HF fallback, and tracks progress on local .part files', async () => {
    const gvScript = buildLtx23ExecDownloadCommand(LTX_2_3_VERIFIED_MODEL_MANIFEST, {
      globalVolumeMountPath: '/workspace-global',
      podId: 'pod_gv_script',
    })
    expect(gvScript).toContain('G=/workspace-global/models')
    expect(gvScript).toContain('K=/tmp/atlas_ltx23_dl.lock')
    expect(gvScript).toContain('COPYING_FROM_GLOBAL')
    expect(gvScript).toContain('COPIED_FROM_GLOBAL')
    expect(gvScript).toContain('GLOBAL_COPY_FALLBACK_HF')
    expect(gvScript).toContain('CACHED_TO_GLOBAL')
    expect(gvScript).toContain('[ -L "$f" ]&&rm -f "$f"')
    expect(gvScript).toContain('[ ! -L "$1" ]||return 1')
    expect(gvScript).toContain('timeout "$to" cp -f "$g" "$p"')
    // Crítico: JAMAIS criar symlink apontando para FUSE /workspace-global (causa travamento 0% GPU no ComfyUI)
    expect(gvScript).not.toContain('ln -sfn')

    // Simula 2º Pod: modelos já existem no cache frio /workspace-global/models, mas NÃO estão no SSD NVMe local;
    // pré-inspeção limpa eventuais symlinks legados, dispara cópia paralela para SSD local e valida no NVMe!
    const localByFolder: Record<string, string[]> = {
      checkpoints: [],
      text_encoders: [],
      loras: [],
      latent_upscale_models: [],
    }
    const client = makeMockComfyClient(localByFolder, { name: 'cuda:0 NVIDIA L40S', vramGb: 44.39 })
    let shaJobCalled = false
    let unlinkedStaleCheckSeen = false
    let copyScriptLaunched = false
    let symlinkCreatedAnywhere = false
    const stageMessages: string[] = []

    const res = await inspectAndProvisionLtxPod({
      preset: 'ltx-2.3-hq-a',
      podId: 'pod_gv_copy_local',
      globalVolumeId: 'cmxhqqtvw000007l48ydr2ere',
      globalVolumeMountPath: '/workspace-global',
      baseUrl: 'https://pod_gv_copy_local-8188.proxy.runpod.net',
      workflow: LTX_2_3_HQ_A_WORKFLOW,
      client,
      pollIntervalMs: 10,
      timeoutMs: 5000,
      onPreparationPhase: (_phase, msg) => {
        stageMessages.push(msg)
      },
      execInPod: async (cmd) => {
        const joined = cmd.join(' ')
        if (joined.includes('ln -sfn')) {
          symlinkCreatedAnywhere = true
        }
        if (joined.includes('CACHED_GV:')) {
          unlinkedStaleCheckSeen = joined.includes('UNLINKED_GV:')
          return {
            exitCode: 0,
            stdout: LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) => `CACHED_GV:${m.filename}`).join('\n'),
          }
        }
        if (joined.includes('atlas_ltx_dl.sh')) {
          copyScriptLaunched = true
          // Após o script copiar os 5 arquivos do Global Volume para o SSD NVMe local, o ComfyUI enxerga 5/5!
          for (const m of LTX_2_3_VERIFIED_MODEL_MANIFEST) {
            localByFolder[m.folder]!.push(m.filename)
          }
          return { exitCode: 0, stdout: 'STARTED' }
        }
        if (joined.includes('SHA_JOB_LAUNCHED')) {
          shaJobCalled = true
          return { exitCode: 0, stdout: '' }
        }
        return {
          exitCode: 0,
          stdout: [
            'CUDA:NVIDIA L40S, 570.124.06, 45455 MiB, 8.9',
            'TORCH:torch=2.10.0+cu128 cuda=12.8 avail=1 cc=8.9 miss=none',
            `DF:${68 * 1024 ** 3}`,
            `DF_INFO:/dev/nvme0n1|${80 * 1024 ** 3}|${12 * 1024 ** 3}|${68 * 1024 ** 3}`,
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) =>
              copyScriptLaunched ? `FSZ:${m.filename}=${m.expectedSizeBytes}:0` : `FSZ:${m.filename}=0:0`,
            ),
            ...LTX_2_3_VERIFIED_MODEL_MANIFEST.map((m) =>
              copyScriptLaunched ? `HDR:${m.filename}=OK` : `HDR:${m.filename}=ABSENT`,
            ),
            'PARTS:',
            'LOG_START',
            copyScriptLaunched ? '[ATLAS-LTX23] ALL_MODELS_READY' : '',
          ].join('\n'),
        }
      },
    })

    expect(symlinkCreatedAnywhere).toBe(false)
    expect(unlinkedStaleCheckSeen).toBe(true)
    expect(copyScriptLaunched).toBe(true)
    expect(shaJobCalled).toBe(false) // Cópias do Global Volume já validam tamanho exato + safetensors no SSD local
    expect(stageMessages.some((m) => /Copiando 5 modelo\(s\) do Global Volume para SSD local NVMe/i.test(m))).toBe(true)
    expect(res.ok).toBe(true)
    expect(res.downloadedModels).toHaveLength(5)
    expect(res.missingModelsAfter).toHaveLength(0)
  })
})
