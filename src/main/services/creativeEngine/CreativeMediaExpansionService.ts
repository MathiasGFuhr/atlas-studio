/**
 * Fase 4 — Orquestrador Assíncrono Não-Bloqueante de Expansão Criativa (Google Flow & ComfyUI/RunPod).
 *
 * Permite ao Diretor Criativo solicitar novas cenas, transições sob medida, upscaling,
 * máscaras/segmentação ou restauração durante a edição sem interromper a montagem principal,
 * preservando rigorosamente:
 * - Projeto remoto Flow existente (zero duplicação), modelo/modalidade e zero fallback pago silencioso;
 * - Workflows aprovados LTX-2.3 HQ-A/Original, teto US$ 1,11/h, 1 GPU por produção elegível
 *   (sem teto artificial global entre produções simultâneas) e encerramento automático de Pods.
 */

import crypto from 'node:crypto'
import {
  COMFY_CREATIVE_WORKFLOW_CATALOG,
  CREATIVE_RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  validateComfyCreativeExpansionPolicy,
  validateFlowCreativeExpansionPolicy,
  type ComfyCreativeExpansionRequest,
  type ComfyCreativeWorkflowDefinition,
  type CreativeMediaExpansionJobRecord,
  type FlowCreativeExpansionPlan,
  type FlowModality,
} from '../../../shared/creativeEngine/mediaExpansionContracts'
import {
  FlowDispatchAbortedError,
  getSharedFlowDispatchGovernor,
  type FlowDispatchGovernor,
  type FlowDispatchLease,
} from '../flow/FlowDispatchGovernor'
import { recordCanonicalFlowProjectBinding } from '../aiStudio/flowProjectBindingManager'
import {
  applyGlobalImageRealismPolicy,
  applyGlobalVeo3RealismPolicy,
} from '../../../shared/aiStudio/photographicRealismPolicy'

export interface FlowExpansionBridge {
  dispatchSceneGeneration: (plan: FlowCreativeExpansionPlan) => Promise<{
    remoteJobId: string
    outputMediaPath: string | null
  }>
}

export interface ComfyExpansionBridge {
  quoteEligibleGpuForRun: (input: {
    runId: string
    workflowId: string
    minimumVramGb: number
    preferExistingStorage: boolean
    allowTemporaryFallback: boolean
  }) => Promise<{ hourlyUsd: number | null; vramGb: number | null; storageMode: 'network_volume' | 'temporary_disk' }>
  enqueueWorkflow: (req: ComfyCreativeExpansionRequest) => Promise<{
    remoteJobId: string
    outputMediaPath: string | null
  }>
}

export interface MediaExpansionInspector {
  inspectGeneratedMedia: (mediaPath: string) => Promise<{ ok: boolean; notes: string }>
}

export class CreativeMediaExpansionService {
  private readonly jobs = new Map<string, CreativeMediaExpansionJobRecord>()
  /** Mapa de GPU ativa por produção (regra: máximo 1 GPU por produção elegível, sem limite global artificial). */
  private readonly activeGpuByRun = new Map<string, string>()
  private readonly flowBridge?: FlowExpansionBridge
  private readonly comfyBridge?: ComfyExpansionBridge
  private readonly inspector?: MediaExpansionInspector
  private readonly flowGovernor: FlowDispatchGovernor

  constructor(deps: {
    flowBridge?: FlowExpansionBridge
    comfyBridge?: ComfyExpansionBridge
    inspector?: MediaExpansionInspector
    flowGovernor?: FlowDispatchGovernor
  } = {}) {
    this.flowBridge = deps.flowBridge
    this.comfyBridge = deps.comfyBridge
    this.inspector = deps.inspector
    this.flowGovernor = deps.flowGovernor ?? getSharedFlowDispatchGovernor()
  }

  listComfyWorkflowCatalog(): ComfyCreativeWorkflowDefinition[] {
    return COMFY_CREATIVE_WORKFLOW_CATALOG.map((w) => ({ ...w }))
  }

  listJobsForRun(runId: string): CreativeMediaExpansionJobRecord[] {
    return Array.from(this.jobs.values()).filter((j) => j.runId === runId)
  }

  getJob(jobId: string): CreativeMediaExpansionJobRecord | null {
    return this.jobs.get(jobId) ?? null
  }

  getActiveRunpodGpuBindingsCount(): number {
    return this.activeGpuByRun.size
  }

  /**
   * Solicita uma nova cena/plano criativo complementar no Google Flow de forma assíncrona
   * (retorna imediatamente o job sem travar o restante da edição!).
   */
  requestFlowCreativeExpansion(
    plan: FlowCreativeExpansionPlan,
    productionPolicy: {
      expectedRemoteFlowProjectId: string
      allowedModels: string[]
      allowedModalities: FlowModality[]
      hasActiveAuthorization: boolean
    },
  ): { job: CreativeMediaExpansionJobRecord; completionPromise: Promise<CreativeMediaExpansionJobRecord> } {
    const check = validateFlowCreativeExpansionPolicy(plan, productionPolicy)
    const now = new Date().toISOString()
    const jobId = `flow-exp-${crypto.randomUUID().slice(0, 8)}`

    if (!check.allowed) {
      const blocked: CreativeMediaExpansionJobRecord = {
        jobId,
        provider: 'google_flow',
        runId: plan.runId,
        projectId: plan.projectId,
        editorProjectId: plan.editorProjectId,
        status: 'blocked_policy',
        nonBlocking: true,
        boundRemoteProjectId: plan.boundRemoteFlowProjectId,
        selectedModel: plan.selectedModel,
        selectedModality: plan.selectedModality,
        outputMediaPath: null,
        inspectionPassed: null,
        artisticRationale: plan.artisticRationale,
        policyBlockReasons: check.reasons,
        createdAt: now,
        updatedAt: now,
      }
      this.jobs.set(jobId, blocked)
      return { job: blocked, completionPromise: Promise.resolve(blocked) }
    }

    const queued: CreativeMediaExpansionJobRecord = {
      jobId,
      provider: 'google_flow',
      runId: plan.runId,
      projectId: plan.projectId,
      editorProjectId: plan.editorProjectId,
      status: 'queued_async',
      nonBlocking: true,
      boundRemoteProjectId: plan.boundRemoteFlowProjectId,
      selectedModel: plan.selectedModel,
      selectedModality: plan.selectedModality,
      outputMediaPath: null,
      inspectionPassed: null,
      artisticRationale: plan.artisticRationale,
      policyBlockReasons: [],
      createdAt: now,
      updatedAt: now,
    }
    this.jobs.set(jobId, queued)

    const completionPromise = (async () => {
      if (!this.flowBridge) {
        const errJob: CreativeMediaExpansionJobRecord = {
          ...queued,
          status: 'failed',
          policyBlockReasons: ['Ponte Flow não conectada nesta sessão.'],
          updatedAt: new Date().toISOString(),
        }
        this.jobs.set(jobId, errJob)
        return errJob
      }

      // Adquire vaga justa na fila global do Google Flow (sem furar capacidade nem travar lotes ativos)
      let lease: FlowDispatchLease | null = null
      let succeeded = false
      try {
        lease = await this.flowGovernor.acquire({
          runId: plan.runId,
          kind: plan.selectedModality === 'text_to_image' ? 'image' : 'video',
          priority: 'manual',
          targetKey: `${plan.runId}:creative-expansion:${jobId}`,
          projectLane: plan.boundRemoteFlowProjectId || undefined,
          label: `Expansão criativa do Editor (${jobId})`,
        })
      } catch (leaseErr) {
        const aborted = leaseErr instanceof FlowDispatchAbortedError
        const errJob: CreativeMediaExpansionJobRecord = {
          ...queued,
          status: aborted ? 'blocked_policy' : 'failed',
          policyBlockReasons: [leaseErr instanceof Error ? leaseErr.message : String(leaseErr)],
          updatedAt: new Date().toISOString(),
        }
        this.jobs.set(jobId, errJob)
        return errJob
      }

      const running: CreativeMediaExpansionJobRecord = {
        ...queued,
        status: 'running',
        updatedAt: new Date().toISOString(),
      }
      this.jobs.set(jobId, running)

      try {
        lease.touch('generating_in_flow')
        const sanitizedPrompt =
          plan.selectedModality === 'text_to_image'
            ? applyGlobalImageRealismPolicy({
                prompt: plan.prompt,
                artisticContext: plan.artisticRationale,
              }).prompt
            : applyGlobalVeo3RealismPolicy({
                prompt: plan.prompt,
                artisticContext: plan.artisticRationale,
              }).prompt
        const sanitizedPlan: FlowCreativeExpansionPlan = {
          ...plan,
          prompt: sanitizedPrompt,
        }
        const res = await this.flowBridge.dispatchSceneGeneration(sanitizedPlan)
        if (plan.boundRemoteFlowProjectId?.trim()) {
          recordCanonicalFlowProjectBinding({
            runId: plan.runId,
            projectId: plan.projectId,
            flowProjectId: plan.boundRemoteFlowProjectId,
            jobId: res.remoteJobId ?? jobId,
            reason: 'editor_creative_expansion',
          })
        }
        let inspectionPassed: boolean | null = null
        if (res.outputMediaPath && this.inspector) {
          const insp = await this.inspector.inspectGeneratedMedia(res.outputMediaPath)
          inspectionPassed = insp.ok
        }
        succeeded = inspectionPassed !== false
        const done: CreativeMediaExpansionJobRecord = {
          ...running,
          status: inspectionPassed === false ? 'failed' : 'completed_pending_inspection',
          outputMediaPath: res.outputMediaPath,
          inspectionPassed,
          updatedAt: new Date().toISOString(),
        }
        this.jobs.set(jobId, done)
        return done
      } catch (err) {
        const failed: CreativeMediaExpansionJobRecord = {
          ...running,
          status: 'failed',
          policyBlockReasons: [err instanceof Error ? err.message : String(err)],
          updatedAt: new Date().toISOString(),
        }
        this.jobs.set(jobId, failed)
        return failed
      } finally {
        lease.release({ ok: succeeded })
      }
    })()

    return { job: queued, completionPromise }
  }

  /**
   * Solicita um workflow complementar no ComfyUI via gerenciador RunPod autorizado do Atlas,
   * respeitando LTX-2.3 preservado, 1 GPU por produção (sem limite global artificial entre produções),
   * teto absoluto de US$ 1,11/h e teardown automático ao concluir.
   */
  async requestComfyCreativeExpansion(
    req: ComfyCreativeExpansionRequest,
    opts: { hasActiveAuthorization: boolean; allowExperimentalWorkflows?: boolean },
  ): Promise<{ job: CreativeMediaExpansionJobRecord; completionPromise: Promise<CreativeMediaExpansionJobRecord> }> {
    const now = new Date().toISOString()
    const jobId = `comfy-exp-${crypto.randomUUID().slice(0, 8)}`
    const wfDef = COMFY_CREATIVE_WORKFLOW_CATALOG.find((w) => w.id === req.workflowId)

    // Verifica regra: no máximo 1 GPU ativa simultânea por produção elegível (sem limite entre produções diferentes!)
    if (this.activeGpuByRun.has(req.runId)) {
      const blocked: CreativeMediaExpansionJobRecord = {
        jobId,
        provider: 'comfyui_runpod',
        runId: req.runId,
        projectId: req.projectId,
        editorProjectId: req.editorProjectId,
        status: 'blocked_policy',
        nonBlocking: true,
        workflowId: req.workflowId,
        outputMediaPath: null,
        inspectionPassed: null,
        artisticRationale: req.artisticRationale,
        policyBlockReasons: [
          `A produção ${req.runId} já possui 1 GPU ativa (${this.activeGpuByRun.get(req.runId)}). Enfileirar na mesma GPU preservando a regra de 1 GPU por produção.`,
        ],
        createdAt: now,
        updatedAt: now,
      }
      this.jobs.set(jobId, blocked)
      return { job: blocked, completionPromise: Promise.resolve(blocked) }
    }

    const quote = this.comfyBridge && wfDef
      ? await this.comfyBridge.quoteEligibleGpuForRun({
          runId: req.runId,
          workflowId: req.workflowId,
          minimumVramGb: wfDef.minimumVramGb,
          preferExistingStorage: req.preferExistingStorage,
          allowTemporaryFallback: req.allowTemporaryFallback,
        })
      : { hourlyUsd: null, vramGb: null, storageMode: 'temporary_disk' as const }

    const check = validateComfyCreativeExpansionPolicy(req, {
      hasActiveAuthorization: opts.hasActiveAuthorization,
      quotedHourlyUsd: quote.hourlyUsd,
      availableVramGb: quote.vramGb,
      allowExperimentalWorkflows: opts.allowExperimentalWorkflows,
    })

    if (!check.allowed) {
      const blocked: CreativeMediaExpansionJobRecord = {
        jobId,
        provider: 'comfyui_runpod',
        runId: req.runId,
        projectId: req.projectId,
        editorProjectId: req.editorProjectId,
        status: 'blocked_policy',
        nonBlocking: true,
        workflowId: req.workflowId,
        estimatedHourlyUsd: quote.hourlyUsd,
        outputMediaPath: null,
        inspectionPassed: null,
        artisticRationale: req.artisticRationale,
        policyBlockReasons: check.reasons,
        createdAt: now,
        updatedAt: now,
      }
      this.jobs.set(jobId, blocked)
      return { job: blocked, completionPromise: Promise.resolve(blocked) }
    }

    const queued: CreativeMediaExpansionJobRecord = {
      jobId,
      provider: 'comfyui_runpod',
      runId: req.runId,
      projectId: req.projectId,
      editorProjectId: req.editorProjectId,
      status: 'queued_async',
      nonBlocking: true,
      workflowId: req.workflowId,
      estimatedHourlyUsd: Math.min(CREATIVE_RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR, quote.hourlyUsd!),
      outputMediaPath: null,
      inspectionPassed: null,
      artisticRationale: req.artisticRationale,
      policyBlockReasons: [],
      createdAt: now,
      updatedAt: now,
    }
    this.jobs.set(jobId, queued)
    this.activeGpuByRun.set(req.runId, jobId)

    const completionPromise = (async () => {
      try {
        const res = await this.comfyBridge!.enqueueWorkflow(req)
        let inspectionPassed: boolean | null = null
        if (res.outputMediaPath && this.inspector) {
          const insp = await this.inspector.inspectGeneratedMedia(res.outputMediaPath)
          inspectionPassed = insp.ok
        }
        const done: CreativeMediaExpansionJobRecord = {
          ...queued,
          status: inspectionPassed === false ? 'failed' : 'completed_pending_inspection',
          outputMediaPath: res.outputMediaPath,
          inspectionPassed,
          updatedAt: new Date().toISOString(),
        }
        this.jobs.set(jobId, done)
        return done
      } catch (err) {
        const failed: CreativeMediaExpansionJobRecord = {
          ...queued,
          status: 'failed',
          policyBlockReasons: [err instanceof Error ? err.message : String(err)],
          updatedAt: new Date().toISOString(),
        }
        this.jobs.set(jobId, failed)
        return failed
      } finally {
        // Encerramento automático do vínculo de GPU ao finalizar
        if (this.activeGpuByRun.get(req.runId) === jobId) {
          this.activeGpuByRun.delete(req.runId)
        }
      }
    })()

    return { job: queued, completionPromise }
  }

  markJobImportedToTimeline(jobId: string): CreativeMediaExpansionJobRecord | null {
    const current = this.jobs.get(jobId)
    if (!current) return null
    const updated: CreativeMediaExpansionJobRecord = {
      ...current,
      status: 'imported_to_timeline',
      updatedAt: new Date().toISOString(),
    }
    this.jobs.set(jobId, updated)
    return updated
  }
}
