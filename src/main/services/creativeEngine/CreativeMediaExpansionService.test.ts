import { describe, expect, it, vi } from 'vitest'
import {
  CREATIVE_RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  type ComfyCreativeExpansionRequest,
  type FlowCreativeExpansionPlan,
} from '../../../shared/creativeEngine/mediaExpansionContracts'
import { CreativeMediaExpansionService } from './CreativeMediaExpansionService'

describe('Fase 4 — Expansão Criativa Aberta (Google Flow e ComfyUI / RunPod)', () => {
  it('permite geração complementar assíncrona no Google Flow preservando projeto remoto, bloqueando duplicação e fallback pago silencioso', async () => {
    let resolveDispatch!: (val: { remoteJobId: string; outputMediaPath: string | null }) => void
    const pending = new Promise<{ remoteJobId: string; outputMediaPath: string | null }>((resolve) => {
      resolveDispatch = resolve
    })

    const service = new CreativeMediaExpansionService({
      flowBridge: { dispatchSceneGeneration: vi.fn(() => pending) },
      inspector: { inspectGeneratedMedia: vi.fn(async () => ({ ok: true, notes: '1920x1080 OK' })) },
    })

    const basePlan: FlowCreativeExpansionPlan = {
      requestId: 'req-flow-1',
      runId: 'run-1',
      projectId: 'proj-1',
      editorProjectId: 'ed-1',
      boundRemoteFlowProjectId: 'flow-proj-original-123',
      opportunityKind: 'visual_metaphor',
      targetTimelineStartSec: 24.5,
      targetDurationSec: 5.0,
      prompt: 'Chuva fina batendo no vidro de uma janela antiga ao entardecer com reflexo dourado',
      authorizedReferenceIds: ['ref-loc-1'],
      selectedModel: 'veo-3.1-fast',
      selectedModality: 'text_to_video',
      allowPaidFallback: false,
      explicitAuthorizationId: 'auth-flow-ok',
      artisticRationale: 'Metáfora visual para a ponte contemplativa sem repetir o cantor.',
    }

    // 1. Bloqueia tentativa de criar projeto duplicado no Flow
    const dupCheck = service.requestFlowCreativeExpansion(
      { ...basePlan, boundRemoteFlowProjectId: 'flow-proj-OUTRO-999' },
      {
        expectedRemoteFlowProjectId: 'flow-proj-original-123',
        allowedModels: ['veo-3.1-fast'],
        allowedModalities: ['text_to_video'],
        hasActiveAuthorization: true,
      },
    )
    expect(dupCheck.job.status).toBe('blocked_policy')
    expect(dupCheck.job.policyBlockReasons[0]).toMatch(/duplica/i)

    // 2. Bloqueia fallback silencioso para modelo não autorizado
    const fallbackCheck = service.requestFlowCreativeExpansion(
      { ...basePlan, selectedModel: 'veo-3.1-ultra-expensive' },
      {
        expectedRemoteFlowProjectId: 'flow-proj-original-123',
        allowedModels: ['veo-3.1-fast'],
        allowedModalities: ['text_to_video'],
        hasActiveAuthorization: true,
      },
    )
    expect(fallbackCheck.job.status).toBe('blocked_policy')
    expect(fallbackCheck.job.policyBlockReasons[0]).toMatch(/fallback pago silencioso/i)

    // 3. Disparo autorizado retorna imediatamente (não bloqueia a edição!) e conclui com inspeção
    const { job, completionPromise } = service.requestFlowCreativeExpansion(basePlan, {
      expectedRemoteFlowProjectId: 'flow-proj-original-123',
      allowedModels: ['veo-3.1-fast'],
      allowedModalities: ['text_to_video'],
      hasActiveAuthorization: true,
    })
    expect(job.nonBlocking).toBe(true)
    expect(job.status).toBe('queued_async')

    resolveDispatch({ remoteJobId: 'job-99', outputMediaPath: '/tmp/metaphor.mp4' })
    const finished = await completionPromise
    expect(finished.status).toBe('completed_pending_inspection')
    expect(finished.inspectionPassed).toBe(true)
    expect(service.markJobImportedToTimeline(finished.jobId)?.status).toBe('imported_to_timeline')
  })

  it('impõe teto de US$ 1,11/h, preservação de LTX-2.3, validação de novos workflows, 1 GPU/produção sem teto global e teardown automático', async () => {
    const resolvers = new Map<string, () => void>()
    const service = new CreativeMediaExpansionService({
      comfyBridge: {
        quoteEligibleGpuForRun: vi.fn(async ({ workflowId }) => {
          if (workflowId === 'comfy-upscale-realesrgan-4x') {
            return { hourlyUsd: 0.79, vramGb: 48, storageMode: 'network_volume' as const }
          }
          return { hourlyUsd: 1.45, vramGb: 80, storageMode: 'temporary_disk' as const }
        }),
        enqueueWorkflow: vi.fn(
          (req) =>
            new Promise((resolve) => {
              resolvers.set(req.runId, () =>
                resolve({ remoteJobId: `comfy-${req.runId}`, outputMediaPath: `/tmp/${req.runId}.mp4` }),
              )
            }),
        ),
      },
      inspector: { inspectGeneratedMedia: vi.fn(async () => ({ ok: true, notes: 'OK' })) },
    })

    // Preserva workflows aprovados LTX-2.3 HQ-A e Original
    const catalog = service.listComfyWorkflowCatalog()
    expect(catalog.some((w) => w.id === 'ltx-2.3-hq-a' && w.isProtectedProductionDefault)).toBe(true)
    expect(catalog.some((w) => w.id === 'ltx-2.3-original' && w.isProtectedProductionDefault)).toBe(true)

    const baseReq: ComfyCreativeExpansionRequest = {
      requestId: 'comfy-req-1',
      runId: 'run-A',
      projectId: 'proj-A',
      editorProjectId: 'ed-A',
      workflowId: 'comfy-upscale-realesrgan-4x',
      sourceAssetPath: '/tmp/stock.mp4',
      targetTimelineStartSec: 10,
      targetDurationSec: 4,
      explicitAuthorizationId: 'auth-gpu-ok',
      requestedMaxUsdPerHour: CREATIVE_RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
      preferExistingStorage: true,
      allowTemporaryFallback: true,
      autoTerminatePodOnFinish: true,
      useAtlasRunpodManagerOnly: true,
      artisticRationale: 'Upscaling de filmagem documental licenciada.',
    }

    // 1. Bloqueia preço acima do teto absoluto US$ 1,11/h
    const overCap = await service.requestComfyCreativeExpansion(
      { ...baseReq, workflowId: 'comfy-rife-interpolation' },
      { hasActiveAuthorization: true },
    )
    expect(overCap.job.status).toBe('blocked_policy')
    expect(overCap.job.policyBlockReasons.some((r) => r.includes('1.11'))).toBe(true)

    // 2. Bloqueia workflow não validado (pending_validation) em produção
    const unvalidated = await service.requestComfyCreativeExpansion(
      { ...baseReq, workflowId: 'comfy-motion-control-camera' },
      { hasActiveAuthorization: true },
    )
    expect(unvalidated.job.status).toBe('blocked_policy')
    expect(unvalidated.job.policyBlockReasons.some((r) => r.includes('pending_validation'))).toBe(true)

    // 3. Executa 2 produções simultâneas (2 GPUs independentes, 1 por produção, sem limite global artificial!)
    const runA = await service.requestComfyCreativeExpansion(baseReq, { hasActiveAuthorization: true })
    const runB = await service.requestComfyCreativeExpansion(
      { ...baseReq, requestId: 'comfy-req-2', runId: 'run-B', projectId: 'proj-B', editorProjectId: 'ed-B' },
      { hasActiveAuthorization: true },
    )
    expect(runA.job.status).toBe('queued_async')
    expect(runB.job.status).toBe('queued_async')
    expect(service.getActiveRunpodGpuBindingsCount()).toBe(2)

    // 4. Segunda GPU simultânea na MESMA produção run-A é bloqueada (1 GPU por produção elegível)
    const secondGpuSameRun = await service.requestComfyCreativeExpansion(
      { ...baseReq, requestId: 'comfy-req-3' },
      { hasActiveAuthorization: true },
    )
    expect(secondGpuSameRun.job.status).toBe('blocked_policy')

    // 5. Ao concluir, ambos os vínculos de GPU encerram automaticamente (0 GPUs órfãs)
    resolvers.get('run-A')?.()
    resolvers.get('run-B')?.()
    const [doneA, doneB] = await Promise.all([runA.completionPromise, runB.completionPromise])
    expect(doneA.status).toBe('completed_pending_inspection')
    expect(doneB.status).toBe('completed_pending_inspection')
    expect(service.getActiveRunpodGpuBindingsCount()).toBe(0)
  })
})
