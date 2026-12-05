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

import {
  deriveRunpodMultiGpuPanelSummary,
  planIntelligentRunpodGpuSelection,
} from '../../../shared/runpodGpuSelection'
import { ComfyLipsyncExecutionService } from './ComfyLipsyncExecutionService'
import { RunpodProductionBindingStore } from './RunpodProductionBindingStore'
import { RunpodTempPodRegistry } from './RunpodTempPodRegistry'
import { FlowPilotHttpProvider } from '../flow/video/FlowPilotHttpProvider'
import type { RunpodClientV2 } from '../comfy/runpod/RunpodClientV2'

describe('Waves D & E — RunPod Teto US$ 1,11/h, Órfãos de Boot, Telemetria e FlowPilot', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-wave-de-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    delete process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS
    delete process.env.ATLAS_ISOLATED_TEST_INSTANCE
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 })
  })

  it('ATLAS-QA-013: Prioridade 2 com Network Volume JAMAIS promove candidato COMMUNITY se SECURE ultrapassar US$ 1,11/h', () => {
    const plan = planIntelligentRunpodGpuSelection({
      workflowPreset: 'ltx-2.3-hq-a',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      pods: [],
      networkVolumes: [
        { id: 'c05obl06ss', name: 'AtlasStudio-LTX23', sizeGb: 70, dataCenterId: 'EU-RO-1' },
      ],
      dataCenters: [
        {
          id: 'EU-RO-1',
          region: 'EU',
          gpuAvailability: [{ gpuId: 'NVIDIA RTX 6000 Ada Generation', status: 'HIGH' }],
        },
      ],
      gpuCatalog: [
        {
          id: 'NVIDIA RTX 6000 Ada Generation',
          name: 'RTX 6000 Ada',
          memoryGb: 48,
          securePrice: 1.49,
          communityPrice: 0.99,
          availability: 'HIGH',
        },
      ],
    })

    // Não deve selecionar Prioridade 2 com Network Volume usando COMMUNITY ($0.99) que depois viraria SECURE ($1.49)
    const anyTier2WithVol = plan.candidates.some(
      (c) => c.networkVolumeId === 'c05obl06ss' && c.cloud === 'COMMUNITY',
    )
    expect(anyTier2WithVol).toBe(false)
    if (plan.selected?.networkVolumeId) {
      expect(plan.selected.cloud).toBe('SECURE')
      expect(plan.selected.confirmedHourlyPriceUsd).toBeLessThanOrEqual(1.11)
    }
  })

  it('ATLAS-QA-014: recoverOrphanTemporaryPods(boot) encerra órfão mesmo com bindingStore busy residual e respeita FORBID_ALL_PAID_TOOLS', async () => {
    const tempPodRegistry = new RunpodTempPodRegistry()
    const bindingStore = new RunpodProductionBindingStore()

    tempPodRegistry.recordCreating({
      podName: 'atlas-pilot-temp-ltx23-orphan-boot',
      ownerUserId: 'u1',
      projectId: 'p1',
      runId: 'run-crashed-1',
      batchRequestId: 'b1',
      gpuType: 'NVIDIA L40S',
      costPerHr: 0.78,
      maxLifetimeMinutes: 180,
    })
    tempPodRegistry.markRunning('atlas-pilot-temp-ltx23-orphan-boot', {
      podId: 'pod-orphan-crash-1',
      gpuType: 'NVIDIA L40S',
      costPerHr: 0.78,
    })

    // Simula estado residual deixado no SQLite antes do crash
    bindingStore.upsertBinding({
      runId: 'run-crashed-1',
      ownerUserId: 'u1',
      projectId: 'p1',
      projectName: 'Run Crashed',
      batchId: 'b1',
      workflowPreset: 'ltx-2.3-hq-a',
      podId: 'pod-orphan-crash-1',
      podName: 'atlas-pilot-temp-ltx23-orphan-boot',
      environmentState: 'rendering',
      preparationPhase: 'rendering',
    })

    const terminatedIds: string[] = []
    const fakeRp = {
      getPod: vi.fn(async (id: string) => ({
        id,
        name: 'atlas-pilot-temp-ltx23-orphan-boot',
        status: terminatedIds.includes(id) ? 'TERMINATED' : 'RUNNING',
        desiredStatus: terminatedIds.includes(id) ? 'TERMINATED' : 'RUNNING',
      })),
      listPods: vi.fn(async () => []),
      terminatePod: vi.fn(async (id: string) => {
        terminatedIds.push(id)
      }),
    } as unknown as RunpodClientV2

    const svc = new ComfyLipsyncExecutionService({
      tempPodRegistry,
      bindingStore,
      getRunpodApiKey: () => 'rpa_test_key',
      createRunpodClient: () => fakeRp,
    })

    // 1. Com FORBID_ALL_PAID_TOOLS=1 não deve tocar na API RunPod
    process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS = '1'
    const blockedRes = await svc.recoverOrphanTemporaryPods('boot')
    expect(blockedRes).toEqual([])
    expect(terminatedIds).toEqual([])

    // 2. Sem bloqueio: no boot, bindingStore residual NÃO deve impedir encerramento do Pod órfão!
    delete process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS
    const bootRes = await svc.recoverOrphanTemporaryPods('boot')
    expect(bootRes.length).toBe(1)
    expect(terminatedIds).toContain('pod-orphan-crash-1')
  })

  it('ATLAS-QA-017: deriveRunpodMultiGpuPanelSummary marca hasUnknownHourlyPrice quando GPU ativa tem tarifa pendente', () => {
    const summary = deriveRunpodMultiGpuPanelSummary({
      updatedAt: new Date().toISOString(),
      source: 'active_execution',
      maxUsdPerHour: 1.11,
      strategy: 'balanced_performance',
      useNetworkVolume: true,
      preferredStorageName: 'AtlasStudio-LTX23',
      preparationPhase: 'provisioning_pod',
      preparationMessage: 'Preparando GPU',
      selectedGpu: null,
      dataCenterId: 'EU-RO-1',
      realHourlyPriceUsd: null,
      storageMode: 'network_volume',
      storageVolumeName: 'AtlasStudio-LTX23',
      storageVolumeId: 'c05obl06ss',
      storageFallbackReason: null,
      storageUsage: null,
      presentModels: [],
      missingModels: [],
      installedDependencies: [],
      downloadProgress: null,
      estimatedSessionCost: null,
      activeRunId: 'run-1',
      activeProjectName: 'Proj 1',
      eligibleCandidatesCount: 1,
      discardedCandidatesCount: 0,
      discardedHighlights: [],
      error: null,
      activeGpuCount: 1,
      aggregateHourlyCostUsd: 0,
      aggregateAccruedCostUsd: 0,
      activeEnvironments: [
        {
          runId: 'run-1',
          projectId: 'p1',
          projectName: 'Proj 1',
          batchId: 'b1',
          podId: 'pod-pending-price',
          podName: 'atlas-temp',
          gpuId: 'NVIDIA A40',
          gpuDisplayName: 'A40',
          vramGb: 48,
          dataCenterId: 'EU-RO-1',
          storageMode: 'network_volume',
          storageVolumeId: 'c05obl06ss',
          storageVolumeName: 'AtlasStudio-LTX23',
          hourlyPriceUsd: null,
          accruedCostUsd: null,
          preparationPhase: 'provisioning_pod',
          preparationMessage: 'Subindo',
          renderingScenesCount: 0,
          queuedScenesCount: 3,
          completedScenesCount: 0,
          totalScenesCount: 3,
          recovering: false,
          error: null,
          updatedAt: new Date().toISOString(),
        },
      ],
    })
    expect(summary.activeGpuCount).toBe(1)
    expect(summary.hasUnknownHourlyPrice).toBe(true)
  })

  it('ATLAS-QA-016: FlowPilotHttpProvider.downloadExistingMedia falha explicitamente se job concluir sem assets (sem loop infinito)', async () => {
    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = String(input)
      if (url.endsWith('/media/download')) {
        return new Response(JSON.stringify({ id: 'dl-empty-1', status: 'queued' }), {
          status: 201,
          headers: { 'content-type': 'application/json' },
        })
      }
      if (url.includes('/jobs/dl-empty-1')) {
        return new Response(JSON.stringify({ id: 'dl-empty-1', status: 'done', results: [] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        })
      }
      return new Response('{}', { status: 200 })
    })

    const provider = new FlowPilotHttpProvider(
      () => ({
        httpUrl: 'http://127.0.0.1:49999',
        authToken: 'test-token',
      }),
      { fetchImpl: fetchMock as unknown as typeof fetch },
    )

    await expect(
      provider.downloadExistingMedia('media-123', undefined, path.join(tempRoot, 'out.mp4')),
    ).rejects.toThrow(/sem arquivos anexados/)
  })
})
