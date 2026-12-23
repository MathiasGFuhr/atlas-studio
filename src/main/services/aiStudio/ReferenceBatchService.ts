import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  FlowAccountCapabilitiesSnapshot,
  FlowMediaPipelineStage,
  ReferenceBatchApprovalMode,
  ReferenceBatchItemState,
  ReferenceBatchLivePhase,
  ReferenceBatchRecord,
} from '../../../shared/aiStudio/ipcTypes'
import {
  checkReferenceGenerationReadiness,
  flagReferenceForRevisionInGraph,
  isReferenceApprovedForProduction,
  recordVisualQcEvaluationInGraph,
  validateVisualDependencyGraph,
  type VisualDependencyGraphState,
  type VisualReferenceDependencyNode,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { referenceNodeInvolvesSinger } from '../../../shared/aiStudio/singerIdentityLock'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { DEFAULT_AI_STUDIO_IMAGE_MODEL } from '../../../shared/aiStudio/flowImageModels'
import { isLegacyArtificialFlowFinancialBlock } from '../../../shared/aiStudio/flowAccountCapabilities'
import { mapCheckpointToFlowPipelineStage } from '../../../shared/aiStudio/flowOperationalState'
import { logger } from '../logging/logger'
import { defaultAiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import type { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { withSerializedDbMutation } from './dbMutationSerializer'
import { isFlowPreDispatchTransientError } from '../flow/flowPilotIdleGate'
import { classifyFlowError, computeFlowRetryDelayMs, type FlowErrorCategory } from '../flow/flowErrorTaxonomy'
import {
  FlowDispatchAbortedError,
  getSharedFlowDispatchGovernor,
  flowTargetKey,
  type FlowDispatchGovernor,
  type FlowDispatchLease,
} from '../flow/FlowDispatchGovernor'
import {
  defaultReferenceVisualQcService,
  type ReferenceVisualQcEvaluator,
} from './ReferenceVisualQcService'
import { sharedFlowStageTimings } from '../flow/flowStageTimings'

function pushBatchActivity(
  batch: ReferenceBatchRecord,
  entry: { refId: string; label: string; phase: ReferenceBatchLivePhase; message: string },
): void {
  const list = [...(batch.recentActivity ?? [])]
  list.unshift({
    atIso: new Date().toISOString(),
    ...entry,
  })
  batch.recentActivity = list.slice(0, 12)
}

function findNextQueuedRef(
  batch: ReferenceBatchRecord,
  graph: VisualDependencyGraphState | null,
  excludeRefId?: string | null,
): { refId: string; label: string } | null {
  for (const id of batch.orderedRefIds) {
    if (excludeRefId && id === excludeRefId) continue
    const item = batch.items[id]
    const node = graph?.nodes[id]
    if (!item || !node) continue
    if (isReferenceApprovedForProduction(node)) continue
    if (
      item.status === 'approved' ||
      item.status === 'skipped_already_approved' ||
      item.status === 'cancelled' ||
      item.status === 'rejected' ||
      item.status === 'failed' ||
      (batch.approvalMode === 'guided' && item.status === 'waiting_human_approval')
    ) {
      continue
    }
    return { refId: id, label: node.label }
  }
  return null
}

function buildFallbackPromptRepair(originalPrompt: string, rejectionReasons: string[]): string {
  const cleanReasons = rejectionReasons
    .map((r) => r.trim())
    .filter(Boolean)
    .slice(0, 3)
    .join('; ')
  if (!cleanReasons) return originalPrompt
  const base = originalPrompt.replace(/\s*CRITICAL QC CORRECTION:.*$/i, '').trim()
  return `${base} CRITICAL QC CORRECTION: strictly fix all prior visual defects (${cleanReasons}); preserve exact facial identity, non-mirrored tattoos, Visual Bible wardrobe, official instruments and clean photorealistic framing.`
}

export interface ReferenceBatchCallbacks {
  onBatchUpdated?: (batch: ReferenceBatchRecord) => void
  /** Acionado automaticamente quando TODAS as referências geráveis do lote são aprovadas e travadas (Etapa 5). */
  onAllReferencesApproved?: (runId: string, ownerUserId: string) => void
  ensureProjectWorkspaceFolder: (projectId: string, runId: string) => string
  syncOfficialSingerSheet: (runId: string, projectId: string, channelId: string | null, ownerUserId: string) => void
  /** Atualiza capacidades, custos e benefícios da conta Google Flow antes de iniciar/retomar um lote (somente leitura). */
  refreshAccountCapabilitiesBeforeBatch?: () => Promise<FlowAccountCapabilitiesSnapshot | null>
  /** Indica se uma geração manual está em andamento/enfileirada para o mesmo alvo (evita duplicar). */
  isTargetClaimedExternally?: (runId: string, refId: string) => boolean
}

function isPermanentNode(node: VisualReferenceDependencyNode): boolean {
  return (
    node.nodeKind === 'permanent_singer_identity' ||
    node.nodeKind === 'permanent_band_identity' ||
    node.status === 'permanent_registered'
  )
}

function recomputeBatchCounters(batch: ReferenceBatchRecord, graph: VisualDependencyGraphState | null): void {
  let completedCount = 0
  let approvedCount = 0
  let rejectedCount = 0
  let pendingCount = 0

  for (const refId of batch.orderedRefIds) {
    const item = batch.items[refId]
    if (!item) continue
    const node = graph?.nodes[refId]

    // Sincronizar aprovações/rejeições feitas pelo usuário diretamente nos cartões
    if (node) {
      if (node.status === 'approved' && item.status !== 'skipped_already_approved') {
        item.status = 'approved'
        item.lastError = null
      } else if (
        (node.status === 'rejected' || node.status === 'revision_required') &&
        (item.status === 'waiting_human_approval' || item.status === 'approved')
      ) {
        item.status = 'rejected'
      }
    }

    if (item.status === 'approved' || item.status === 'skipped_already_approved') {
      approvedCount += 1
      completedCount += 1
    } else if (item.status === 'waiting_human_approval') {
      completedCount += 1
    } else if (item.status === 'rejected' || item.status === 'failed') {
      rejectedCount += 1
    } else if (
      item.status === 'pending' ||
      item.status === 'waiting_dependencies' ||
      item.status === 'generating' ||
      item.status === 'qc_reviewing'
    ) {
      pendingCount += 1
    }
  }

  batch.totalTargets = batch.orderedRefIds.length
  batch.completedCount = completedCount
  batch.approvedCount = approvedCount
  batch.rejectedCount = rejectedCount
  batch.pendingCount = pendingCount
}

/**
 * Motor persistente de Geração Automática de Referências em Lote (Etapa 4C):
 * - Persiste a fila completa e cada transição em `ai_studio_reference_batches` (SQLite v66).
 * - Respeita estritamente a ordem topológica do DAG e só libera dependentes após aprovação das dependências.
 * - Suporta Modo Guiado (pausa quando dependentes exigem aprovação humana) e Modo Autônomo
 *   (inspeção visual multimodal real via `ReferenceVisualQcService` + correção automática de prompt).
 * - Nunca regenera referências já aprovadas, impede duplicação, respeita o orçamento autorizado
 *   e recupera estado com segurança após reinicialização do Atlas.
 */
/** Referências cujo valor é a composição (ângulo/pose/enquadramento): retentativa gera do zero, sem editar a reprovada. */
const COMPOSITION_DEFINED_ROLES = new Set<string>(['scenario_perspective', 'singer_sheet', 'stage_wide_shot'])

/** Instrução para retentativa de perspectiva com as perspectivas irmãs aprovadas como ingredientes. */
export const SCENARIO_PERSPECTIVE_SIBLINGS_GUARD =
  'The attached reference images show this same location from OTHER approved camera positions: use them ONLY for architecture, the exact number and placement of the monoliths, materials, rock textures, lighting and color palette. Do NOT reproduce any of their framings; render the camera position described above as a new, clearly different viewpoint of the same place.'

/** Instrução anexada aos prompts de perspectiva de cenário (idempotente). */
export const SCENARIO_PERSPECTIVE_VIEWPOINT_GUARD =
  'The attached reference image shows this same location from the MAIN establishing camera position: use it ONLY for architecture, materials, rock textures, lighting and color palette. Do NOT reproduce its framing, camera height, viewing direction or composition; render the new camera position described above as a clearly different viewpoint of the same place.'

type BatchRunnerControl = {
  pauseRequested: boolean
  cancelRequested: boolean
  hardPause?: {
    pauseReason: 'needs_attention' | 'provider_unavailable'
    errorMessage: string
    stageLabel: string
  } | null
}

export class ReferenceBatchService {
  private readonly executor: AtlasToolsExecutor
  private readonly visualQc: ReferenceVisualQcEvaluator
  private readonly callbacks: ReferenceBatchCallbacks
  private readonly governor: FlowDispatchGovernor
  private readonly activeRunners = new Map<string, BatchRunnerControl>()
  /** Referências atualmente em geração/QC dentro de um lote em execução (exclusão mútua por alvo). */
  private readonly activeRefsByRun = new Map<string, Set<string>>()
  /** Início/retomada em andamento (single-flight: um segundo clique aguarda a mesma Promise em vez de duplicar ou devolver snapshot pausado). */
  private readonly runsBeingLaunched = new Map<string, Promise<ReferenceBatchRecord>>()
  private readonly infraOutageByRun = new Map<string, { startedAtMs: number; lastAtMs: number }>()
  private readonly autoResumeTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private activeQcEvaluations = 0
  private readonly qcSlotWaiters: Array<() => void> = []
  private readonly enableGuidedAdvisoryQc: boolean

  constructor(opts: {
    executor: AtlasToolsExecutor
    visualQc?: ReferenceVisualQcEvaluator
    callbacks: ReferenceBatchCallbacks
    governor?: FlowDispatchGovernor
    /** Quantas referências independentes podem avançar em pipeline (geração + QC sobrepostos). */
    maxParallelItems?: number
    /** Máximo de avaliações de QC de referência rodando em paralelo. */
    maxQcParallel?: number
    /** Espera base/máxima entre retomadas após indisponibilidade de infraestrutura (sem consumir tentativas). */
    infraRetryBaseDelayMs?: number
    infraRetryMaxDelayMs?: number
    maxInfraRetriesPerItem?: number
    /** Janela máxima de indisponibilidade contínua antes de pausar em `provider_unavailable`. */
    maxInfraOutageMs?: number
    maxTechnicalRetriesPerItem?: number
    maxQcEvaluatorRetries?: number
    /** Backoff base e limite seguro de retomadas automáticas quando o lote pausa por falha transitória. */
    autoResumeBaseDelayMs?: number
    maxAutoResumeAttempts?: number
    /** Quando true, em modo guiado executa QC consultivo assíncrono em paralelo à próxima geração independente (sem auto-aprovar nem auto-regenerar). */
    enableGuidedAdvisoryQc?: boolean
  }) {
    this.executor = opts.executor
    this.visualQc = opts.visualQc ?? defaultReferenceVisualQcService
    this.enableGuidedAdvisoryQc = opts.enableGuidedAdvisoryQc === true
    this.callbacks = opts.callbacks
    this.governor = opts.governor ?? getSharedFlowDispatchGovernor()
    this.maxParallelItems = Math.max(1, Math.min(5, Math.floor(opts.maxParallelItems ?? 4)))
    this.maxQcParallel = Math.max(1, Math.min(5, Math.floor(opts.maxQcParallel ?? 4)))
    this.infraRetryBaseDelayMs = opts.infraRetryBaseDelayMs ?? 15_000
    this.infraRetryMaxDelayMs = opts.infraRetryMaxDelayMs ?? 120_000
    this.maxInfraRetriesPerItem = opts.maxInfraRetriesPerItem ?? 6
    this.maxInfraOutageMs = opts.maxInfraOutageMs ?? 30 * 60_000
    this.maxTechnicalRetriesPerItem = Math.max(1, Math.min(5, Math.floor(opts.maxTechnicalRetriesPerItem ?? 2)))
    this.maxQcEvaluatorRetries = Math.max(1, Math.min(4, Math.floor(opts.maxQcEvaluatorRetries ?? 2)))
    this.autoResumeBaseDelayMs = opts.autoResumeBaseDelayMs ?? 30_000
    this.maxAutoResumeAttempts = Math.max(0, Math.min(10, Math.floor(opts.maxAutoResumeAttempts ?? 5)))
  }

  private readonly maxParallelItems: number
  private readonly maxQcParallel: number
  private readonly infraRetryBaseDelayMs: number
  private readonly infraRetryMaxDelayMs: number
  private readonly maxInfraRetriesPerItem: number
  private readonly maxInfraOutageMs: number
  private readonly maxTechnicalRetriesPerItem: number
  private readonly maxQcEvaluatorRetries: number
  private readonly autoResumeBaseDelayMs: number
  private readonly maxAutoResumeAttempts: number

  private cancelAutoResumeTimer(runId: string): void {
    const existing = this.autoResumeTimers.get(runId)
    if (existing) {
      clearTimeout(existing)
      this.autoResumeTimers.delete(runId)
    }
  }

  private scheduleTransientAutoResume(
    batch: ReferenceBatchRecord,
    runId: string,
    ownerUserId: string,
    reason: string,
  ): void {
    if (this.maxAutoResumeAttempts <= 0) return
    if (batch.pauseReason === 'user' || batch.pauseReason === 'needs_attention') return
    const nextAttempt = (batch.autoResumeAttempts ?? 0) + 1
    if (nextAttempt > this.maxAutoResumeAttempts) {
      batch.nextAutoResumeAt = null
      batch.lastStopReasonDetail = `Limite de ${this.maxAutoResumeAttempts} retomadas automáticas atingido (${reason}).`
      logger.warn('ai_studio.flow_pipeline.batch_auto_resume_exhausted', {
        runId,
        batchId: batch.batchId,
        kind: 'reference_batch',
        attempts: batch.autoResumeAttempts ?? 0,
        reason,
      })
      return
    }
    this.cancelAutoResumeTimer(runId)
    const delayMs = Math.min(
      5 * 60_000,
      Math.max(15, Math.round(this.autoResumeBaseDelayMs * Math.pow(2, nextAttempt - 1))),
    )
    batch.autoResumeAttempts = nextAttempt
    batch.nextAutoResumeAt = new Date(Date.now() + delayMs).toISOString()
    batch.lastStopReasonDetail = `${reason} — retomada automática #${nextAttempt}/${this.maxAutoResumeAttempts} agendada em ${Math.max(1, Math.round(delayMs / 1000))}s.`
    logger.info('ai_studio.flow_pipeline.batch_pause_or_resume', {
      runId,
      batchId: batch.batchId,
      kind: 'reference_batch',
      action: 'auto_resume_scheduled',
      pauseReason: batch.pauseReason,
      reason,
      attempt: nextAttempt,
      maxAttempts: this.maxAutoResumeAttempts,
      delayMs,
    })
    const timer = setTimeout(() => {
      this.autoResumeTimers.delete(runId)
      const latest = aiStudioRepository.getLatestReferenceBatchByRun(runId, ownerUserId)
      if (!latest || latest.status !== 'paused') return
      if (latest.pauseReason === 'user' || latest.pauseReason === 'needs_attention') return
      if (this.activeRunners.has(runId)) return
      logger.info('ai_studio.flow_pipeline.batch_pause_or_resume', {
        runId,
        batchId: latest.batchId,
        kind: 'reference_batch',
        action: 'auto_resume_executing',
        attempt: nextAttempt,
      })
      void this.resumeBatch(runId, ownerUserId).catch((err) => {
        logger.warn('ai_studio.flow_pipeline.batch_auto_resume_failed', {
          runId,
          batchId: latest.batchId,
          kind: 'reference_batch',
          attempt: nextAttempt,
          error: err instanceof Error ? err.message : String(err),
        })
      })
    }, delayMs)
    timer.unref?.()
    this.autoResumeTimers.set(runId, timer)
  }

  private isTargetClaimedExternally(runId: string, refId: string): boolean {
    try {
      return Boolean(this.callbacks.isTargetClaimedExternally?.(runId, refId))
    } catch {
      return false
    }
  }

  /** Indica se esta referência específica está em processamento ativo no lote (geração ou QC). */
  isRefInFlight(runId: string, refId: string): boolean {
    return Boolean(this.activeRefsByRun.get(runId)?.has(refId))
  }

  private markRefInFlight(runId: string, refId: string, active: boolean): void {
    let set = this.activeRefsByRun.get(runId)
    if (active) {
      if (!set) {
        set = new Set<string>()
        this.activeRefsByRun.set(runId, set)
      }
      set.add(refId)
    } else if (set) {
      set.delete(refId)
      if (set.size === 0) this.activeRefsByRun.delete(runId)
    }
  }

  /** Espera em fatias curtas, respeitando pausa/cancelamento solicitados durante a espera. */
  private async sleepRespectingControl(
    ms: number,
    control: { pauseRequested: boolean; cancelRequested: boolean },
  ): Promise<void> {
    const until = Date.now() + Math.max(0, ms)
    while (Date.now() < until) {
      if (control.pauseRequested || control.cancelRequested) return
      await new Promise((r) => setTimeout(r, Math.min(500, Math.max(1, until - Date.now()))))
    }
  }

  isBatchRunningInProcess(runId: string): boolean {
    return this.activeRunners.has(runId)
  }

  private persistAndNotify(batch: ReferenceBatchRecord, graph: VisualDependencyGraphState | null): ReferenceBatchRecord {
    batch.updatedAt = new Date().toISOString()
    recomputeBatchCounters(batch, graph)
    aiStudioRepository.saveReferenceBatch(batch)
    try {
      this.callbacks.onBatchUpdated?.(batch)
    } catch {
      /* ignore */
    }
    return batch
  }

  isBatchRunning(runId: string): boolean {
    return this.activeRunners.has(runId)
  }

  /**
   * Reconcilia o lote persistido em SQLite com o grafo atual e recupera com segurança
   * caso o Atlas tenha sido reiniciado durante uma execução em lote.
   */
  getReconciledBatch(runId: string, ownerUserId: string): ReferenceBatchRecord | null {
    const batch = aiStudioRepository.getLatestReferenceBatchByRun(runId, ownerUserId)
    if (!batch) return null

    const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    const graph = graphRec?.graph ?? null
    let mutated = false

    // Hidratar identificadores remotos persistidos do ledger para sobreviver a reinícios sem duplicar submissões
    const openLedgerEntries = aiStudioRepository
      .listCostLedgerByRun(runId)
      .filter(
        (e) =>
          (e.status === 'uncertain_needs_reconciliation' || e.status === 'reserved') &&
          e.toolName === 'flow_generate_image' &&
          Boolean(e.referenceId),
      )
    for (const entry of openLedgerEntries) {
      const item = batch.items[entry.referenceId!]
      if (!item) continue
      if (entry.providerJobId && !item.providerJobId) {
        item.providerJobId = entry.providerJobId
        mutated = true
      }
      if (entry.providerJobId && !item.pendingReconcileRequestId) {
        item.pendingReconcileRequestId = entry.requestId
        mutated = true
      }
    }

    // Se o SQLite indicava `running` mas não existe runner em memória (ex.: Atlas reiniciou), pausa com segurança
    if (batch.status === 'running' && !this.activeRunners.has(runId)) {
      const now = new Date().toISOString()
      const refTime = batch.lastResumedAt ?? batch.startedAt
      const delta = Math.max(0, Date.now() - Date.parse(refTime || now))
      if (Number.isFinite(delta) && delta < 86_400_000) {
        batch.elapsedMs += delta
      }
      batch.status = 'paused'
      batch.pauseReason = 'restart_interrupted'
      batch.currentPhase = 'paused'
      batch.pausedAt = now
      batch.currentRefId = null
      batch.inFlightRefIds = []
      batch.currentStageLabel =
        'Lote pausado após reinicialização do Atlas. Será retomado automaticamente ou clique em Retomar sem duplicar referências já aprovadas.'

      for (const refId of batch.orderedRefIds) {
        const item = batch.items[refId]
        if (!item) continue
        if (item.status === 'generating' || item.status === 'qc_reviewing') {
          const node = graph?.nodes[refId]
          const uncertain = aiStudioRepository.findBlockingUncertainJob({
            runId,
            toolName: 'flow_generate_image',
            referenceId: refId,
          })
          if (uncertain?.requestId && uncertain.providerJobId) {
            item.pendingReconcileRequestId = uncertain.requestId
            item.providerJobId = uncertain.providerJobId
          }
          if (node?.status === 'approved') {
            item.status = 'approved'
            item.pipelineStage = 'approved'
          } else if (node?.currentLocalPath && node.status === 'generated_pending_human_review') {
            item.status = batch.approvalMode === 'guided' ? 'waiting_human_approval' : 'pending'
            item.pipelineStage = 'saved_in_atlas'
          } else {
            item.status = 'pending'
            item.pipelineStage = item.pendingReconcileRequestId ? 'reconciling' : 'queued'
          }
          item.updatedAt = now
        }
      }
      mutated = true
    }

    // Reconcilia bloqueios financeiros artificiais LEGADOS do Google Flow em produções existentes,
    // preservando todas as referências já geradas/aprovadas e respeitando pausas explícitas do usuário.
    if (
      batch.status === 'paused' &&
      batch.pauseReason !== 'user' &&
      isLegacyArtificialFlowFinancialBlock(
        `${batch.errorMessage ?? ''} ${batch.lastStopReasonDetail ?? ''}`,
      )
    ) {
      const now = new Date().toISOString()
      batch.errorMessage = null
      batch.lastStopReasonDetail = null
      batch.pauseReason = 'restart_interrupted'
      batch.currentStageLabel =
        'Bloqueio financeiro legado do Google Flow removido automaticamente. Pronto para continuar exatamente de onde parou sem duplicar referências.'
      for (const refId of batch.orderedRefIds) {
        const item = batch.items[refId]
        if (!item) continue
        const node = graph?.nodes[refId]
        if (node?.status === 'approved' || item.status === 'approved') continue
        if (
          item.status === 'failed' &&
          isLegacyArtificialFlowFinancialBlock(item.lastError)
        ) {
          item.status = 'pending'
          item.pipelineStage = item.pendingReconcileRequestId ? 'reconciling' : 'queued'
          item.lastError = null
          item.updatedAt = now
        }
      }
      mutated = true
    }

    // Libera referências previamente marcadas como falhas por bloqueio contábil de reserva incerta em imagem Flow
    const staleUncertainClearNow = new Date().toISOString()
    for (const refId of batch.orderedRefIds) {
      const item = batch.items[refId]
      if (!item) continue
      const node = graph?.nodes[refId]
      if (node?.status === 'approved' || item.status === 'approved') continue
      if (
        item.status === 'failed' &&
        /Job anterior incerto.*reconcilie antes|UNCERTAIN_REMOTE_JOB_NEEDS_RECONCILIATION/i.test(
          item.lastError ?? '',
        )
      ) {
        item.status = 'pending'
        item.pipelineStage = item.pendingReconcileRequestId ? 'reconciling' : 'queued'
        item.lastError = null
        item.lastFailureCategory = null
        item.updatedAt = staleUncertainClearNow
        mutated = true
      }
    }

    // Sincronizar contadores e status de nós aprovados/rejeitados manualmente na interface
    const beforeSnapshot = JSON.stringify({
      approved: batch.approvedCount,
      completed: batch.completedCount,
      rejected: batch.rejectedCount,
      pending: batch.pendingCount,
      statuses: batch.orderedRefIds.map((id) => batch.items[id]?.status),
    })
    recomputeBatchCounters(batch, graph)

    // Se todas as referências foram aprovadas pelo usuário enquanto estava em waiting_human_approval, concluir lote
    if (
      (batch.status === 'waiting_human_approval' || batch.status === 'paused') &&
      batch.orderedRefIds.length > 0 &&
      batch.approvedCount === batch.orderedRefIds.length
    ) {
      batch.status = 'completed'
      batch.currentPhase = 'completed'
      batch.finishedAt = new Date().toISOString()
      batch.currentRefId = null
      batch.nextRefId = null
      batch.nextRefLabel = null
      batch.currentStageLabel = 'Todas as referências do lote foram concluídas e aprovadas.'
      mutated = true
    }

    const afterSnapshot = JSON.stringify({
      approved: batch.approvedCount,
      completed: batch.completedCount,
      rejected: batch.rejectedCount,
      pending: batch.pendingCount,
      statuses: batch.orderedRefIds.map((id) => batch.items[id]?.status),
    })
    if (mutated || beforeSnapshot !== afterSnapshot) {
      batch.updatedAt = new Date().toISOString()
      aiStudioRepository.saveReferenceBatch(batch)
    }

    return batch
  }

  async startBatch(input: Parameters<ReferenceBatchService['startBatchUnlocked']>[0]): Promise<ReferenceBatchRecord> {
    if (this.runsBeingLaunched.has(input.runId)) {
      throw new Error('Já existe um lote de geração de referências sendo iniciado para esta produção.')
    }
    const promise = this.startBatchUnlocked(input).finally(() => {
      if (this.runsBeingLaunched.get(input.runId) === promise) {
        this.runsBeingLaunched.delete(input.runId)
      }
    })
    this.runsBeingLaunched.set(input.runId, promise)
    return await promise
  }

  private async startBatchUnlocked(input: {
    runId: string
    ownerUserId: string
    approvalMode?: ReferenceBatchApprovalMode
    maxRetriesPerRef?: number
    authorizationId?: string
    autonomousAdvancerOwned?: boolean
    /** ID do pedido do chamador, persistido no lote para recuperação exata. */
    clientRequestId?: string
  }): Promise<ReferenceBatchRecord> {
    if (this.activeRunners.has(input.runId)) {
      throw new Error('Já existe um lote de geração de referências em execução para esta produção.')
    }

    const run = aiStudioRepository.getRun(input.runId)
    if (!run || run.ownerUserId !== input.ownerUserId) {
      throw new Error('Produção AI Studio não encontrada ou inacessível.')
    }
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto musical não encontrado.')

    this.callbacks.ensureProjectWorkspaceFolder(project.id, run.id)
    this.callbacks.syncOfficialSingerSheet(run.id, project.id, project.channelId, input.ownerUserId)

    this.cancelAutoResumeTimer(run.id)

    // Reconciliação prévia obrigatória (disco local + GET /jobs do FlowPilot) ANTES de montar o lote:
    // revincula imagens já baixadas em disco e associa jobs remotos em andamento/concluídos sem duplicar!
    const preStartRec =
      typeof this.executor.getFlowReferenceService === 'function'
        ? await this.executor
            .getFlowReferenceService()
            .reconcilePendingReferenceLedgerWithRemoteJobs(run.id, input.ownerUserId)
            .catch(() => null)
        : null
    if (
      preStartRec &&
      (preStartRec.relinkedOrphanedDiskFiles > 0 ||
        preStartRec.linkedMissingProviderJobIds > 0 ||
        preStartRec.completedRecoverableCount > 0)
    ) {
      logger.info('ai_studio.reference_batch.pre_start_reconciliation', {
        runId: run.id,
        ...preStartRec,
      })
    }

    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, input.ownerUserId)
    if (!graphRec) {
      throw new Error(
        'A árvore de dependências visuais ainda não foi inicializada. Execute a Direção de Arte primeiro.',
      )
    }
    const dag = validateVisualDependencyGraph(graphRec.graph)
    if (!dag.valid) {
      throw new Error(`Grafo de dependências inválido: ${dag.issues.map((i) => i.message).join(' | ')}`)
    }

    // Garante âncora interna de telemetria financeira (sem exigir autorização nem aplicar tetos manuais)
    const ledgerAnchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: input.ownerUserId,
      projectId: project.id,
      runId: run.id,
    })

    // Atualizar dinamicamente modelos, custos e benefícios da conta Google Flow antes de iniciar novo lote (validação ao vivo obrigatória)
    const preBatchCaps = await this.callbacks.refreshAccountCapabilitiesBeforeBatch?.().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err ?? '')
      if (msg.includes('FLOW_ACCOUNT_LIVE_VALIDATION_REQUIRED') || msg.includes('FLOW_MODEL_UNAVAILABLE_LIVE')) {
        throw err
      }
      return null
    })
    if (preBatchCaps?.connected && preBatchCaps.discoveredLive) {
      this.governor.syncProviderReportedCapacity(
        preBatchCaps.limits.maxConcurrency,
        preBatchCaps.limits.sameProjectImageConcurrency,
      )
    }
    const chosenRunModel = (run.productionConfig?.referenceImageModel?.trim() || run.imageModel?.trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL).toLowerCase()
    const matchedPreBatchModel = preBatchCaps?.discoveredLive
      ? preBatchCaps.imageModels.find((m) => m.id.toLowerCase() === chosenRunModel) ?? null
      : null
    const startedWithFreeModality = Boolean(
      matchedPreBatchModel?.pricingStatus === 'confirmed_free',
    )

    // Respeita o modo de autonomia escolhido pelo usuário (ou override explícito)
    const approvalMode: ReferenceBatchApprovalMode =
      input.approvalMode ?? (run.autonomyLevel === 'autonomous_bounded' ? 'autonomous' : 'guided')
    const defaultRetriesPerRef = input.autonomousAdvancerOwned ? 3 : 2
    const maxRetriesPerRef = Math.max(1, Math.min(8, Math.floor(input.maxRetriesPerRef ?? defaultRetriesPerRef)))

    const orderedGeneratable = dag.topologicalOrder
      .map((id) => graphRec.graph.nodes[id])
      .filter((n): n is VisualReferenceDependencyNode => Boolean(n) && !isPermanentNode(n))

    if (orderedGeneratable.length === 0) {
      throw new Error('Nenhuma referência gerável encontrada no grafo desta produção.')
    }

    const now = new Date().toISOString()
    const items: Record<string, ReferenceBatchItemState> = {}
    let hasAnyPending = false

    const openLedgerByRef = new Map<string, { requestId: string; providerJobId: string | null }>()
    for (const entry of aiStudioRepository.listCostLedgerByRun(run.id)) {
      if (
        (entry.status === 'reserved' || entry.status === 'uncertain_needs_reconciliation') &&
        entry.toolName === 'flow_generate_image' &&
        entry.referenceId
      ) {
        openLedgerByRef.set(entry.referenceId, {
          requestId: entry.requestId,
          providerJobId: entry.providerJobId ?? null,
        })
      }
    }

    orderedGeneratable.forEach((node, idx) => {
      const hasFileOnDisk = Boolean(node.currentLocalPath && fs.existsSync(node.currentLocalPath))
      const alreadyApproved = node.status === 'approved' && hasFileOnDisk
      const alreadySavedPendingQc =
        approvalMode === 'autonomous' &&
        node.status === 'generated_pending_human_review' &&
        hasFileOnDisk
      const awaitingHuman =
        approvalMode === 'guided' &&
        node.status === 'generated_pending_human_review' &&
        hasFileOnDisk
      const openLedger = openLedgerByRef.get(node.refId) ?? null
      if (!alreadyApproved && !awaitingHuman) {
        hasAnyPending = true
      }
      const initialStage: FlowMediaPipelineStage = alreadyApproved
        ? 'approved'
        : alreadySavedPendingQc || awaitingHuman
          ? 'saved_in_atlas'
          : openLedger?.providerJobId
            ? 'reconciling'
            : 'queued'
      items[node.refId] = {
        refId: node.refId,
        label: node.label,
        topoIndex: idx,
        status: alreadyApproved
          ? 'skipped_already_approved'
          : awaitingHuman
            ? 'waiting_human_approval'
            : 'pending',
        attempts: 0,
        maxAttempts: maxRetriesPerRef,
        currentJobId: null,
        providerJobId: openLedger?.providerJobId ?? null,
        pendingReconcileRequestId: openLedger?.providerJobId ? openLedger.requestId : null,
        lastError: null,
        lastQcScore: node.latestVisualQc?.overallScore ?? null,
        lastQcSummary: node.latestVisualQc?.summary ?? null,
        lastQcRejectionReasons: node.latestVisualQc?.rejectionReasons ?? [],
        promptRevisedCount: 0,
        pipelineStage: initialStage,
        lastDecisionReason: alreadyApproved
          ? 'Referência já aprovada e salva no Atlas — pulada sem regenerar.'
          : alreadySavedPendingQc
            ? 'Imagem já salva no Atlas aguardando QC — será avaliada sem regenerar.'
            : openLedger?.providerJobId
              ? `Job remoto existente (${openLedger.providerJobId}) será reconciliado sem duplicação.`
              : null,
        updatedAt: now,
      }
    })

    const batch: ReferenceBatchRecord = {
      ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
      batchId: `refbatch_${crypto.randomUUID()}`,
      ownerUserId: input.ownerUserId,
      projectId: project.id,
      runId: run.id,
      authorizationId: ledgerAnchor.id,
      approvalMode,
      status: hasAnyPending ? 'running' : 'waiting_human_approval',
      currentRefId: null,
      currentStageLabel: hasAnyPending
        ? `Iniciando geração em lote (${approvalMode === 'autonomous' ? 'Modo Autônomo · QC Visual IA' : 'Modo Guiado'})...`
        : 'Todas as referências disponíveis já foram geradas; aguardando aprovação humana.',
      maxRetriesPerRef,
      orderedRefIds: orderedGeneratable.map((n) => n.refId),
      items,
      totalTargets: orderedGeneratable.length,
      completedCount: 0,
      approvedCount: 0,
      rejectedCount: 0,
      pendingCount: 0,
      creditsUsedInBatch: 0,
      imagesGeneratedInBatch: 0,
      startedWithFreeModality,
      autonomousAdvancerOwned: input.autonomousAdvancerOwned === true ? true : undefined,
      autonomousResumeRounds: input.autonomousAdvancerOwned === true ? 0 : undefined,
      startedAt: now,
      elapsedMs: 0,
      lastResumedAt: now,
      pausedAt: null,
      finishedAt: null,
      errorMessage: null,
      updatedAt: now,
    }

    recomputeBatchCounters(batch, graphRec.graph)
    if (batch.approvedCount === batch.totalTargets) {
      batch.status = 'completed'
      batch.finishedAt = now
      batch.currentStageLabel = 'Todas as referências já estão aprovadas. Nenhuma geração necessária.'
      return this.persistAndNotify(batch, graphRec.graph)
    }

    this.persistAndNotify(batch, graphRec.graph)

    if (batch.status === 'running') {
      this.governor.resumeRun(input.runId)
      this.infraOutageByRun.delete(input.runId)
      this.launchRunnerLoop(batch)
    }

    return batch
  }

  pauseBatch(runId: string, ownerUserId: string): ReferenceBatchRecord {
    this.cancelAutoResumeTimer(runId)
    const batch = this.getReconciledBatch(runId, ownerUserId)
    if (!batch) {
      throw new Error('Nenhum lote de referências encontrado para pausar.')
    }
    batch.nextAutoResumeAt = null
    this.governor.pauseRun(runId)
    this.governor.cancelWaiting(runId)
    const runner = this.activeRunners.get(runId)
    if (runner) {
      runner.pauseRequested = true
      batch.pauseReason = 'user'
      batch.currentStageLabel =
        'Pausa solicitada — aguardando as referências em andamento concluírem com segurança antes de pausar...'
      const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
      return this.persistAndNotify(batch, graphRec?.graph ?? null)
    }
    if (batch.status === 'running' || batch.status === 'waiting_human_approval') {
      batch.status = 'paused'
      batch.pauseReason = 'user'
      batch.pausedAt = new Date().toISOString()
      batch.inFlightRefIds = []
      batch.currentStageLabel = 'Lote pausado pelo usuário.'
      const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
      return this.persistAndNotify(batch, graphRec?.graph ?? null)
    }
    return batch
  }

  async resumeBatch(runId: string, ownerUserId: string): Promise<ReferenceBatchRecord> {
    const existing = this.runsBeingLaunched.get(runId)
    if (existing) {
      return await existing
    }
    const promise = this.resumeBatchUnlocked(runId, ownerUserId).finally(() => {
      if (this.runsBeingLaunched.get(runId) === promise) {
        this.runsBeingLaunched.delete(runId)
      }
    })
    this.runsBeingLaunched.set(runId, promise)
    return await promise
  }

  private async resumeBatchUnlocked(runId: string, ownerUserId: string): Promise<ReferenceBatchRecord> {
    if (this.activeRunners.has(runId)) {
      const cur = aiStudioRepository.getLatestReferenceBatchByRun(runId, ownerUserId)
      if (cur) return cur
    }
    const batch = this.getReconciledBatch(runId, ownerUserId)
    if (!batch) {
      throw new Error('Nenhum lote de referências salvo encontrado para retomar.')
    }
    if (batch.status === 'completed') {
      return batch
    }
    if (batch.status === 'cancelled') {
      throw new Error('Este lote foi cancelado. Clique em "Gerar todas as referências" para iniciar um novo lote.')
    }

    const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    if (!graphRec) throw new Error('Grafo de dependências não encontrado.')

    this.cancelAutoResumeTimer(runId)
    const run = aiStudioRepository.getRun(runId)
    if (!run) throw new Error('Produção não encontrada para retomar lote.')
    const ledgerAnchor = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId,
      projectId: run.projectId,
      runId,
    })

    // Reconciliação prévia obrigatória (disco local + GET /jobs) antes de retomar:
    // vincula arquivos já salvos em disco e jobs remotos existentes sem duplicar submissões!
    const preResumeRec =
      typeof this.executor.getFlowReferenceService === 'function'
        ? await this.executor
            .getFlowReferenceService()
            .reconcilePendingReferenceLedgerWithRemoteJobs(runId, ownerUserId)
            .catch(() => null)
        : null
    if (
      preResumeRec &&
      (preResumeRec.relinkedOrphanedDiskFiles > 0 ||
        preResumeRec.linkedMissingProviderJobIds > 0 ||
        preResumeRec.completedRecoverableCount > 0)
    ) {
      logger.info('ai_studio.reference_batch.pre_resume_reconciliation', {
        runId,
        ...preResumeRec,
      })
    }

    const graphRecFresh = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId) ?? graphRec
    graphRec.graph = graphRecFresh.graph
    graphRec.flowProjectId = graphRecFresh.flowProjectId
    graphRec.flowProjectTitle = graphRecFresh.flowProjectTitle

    // Revalidar capacidades, custos e benefícios da conta Google Flow antes de retomar o lote (validação ao vivo obrigatória)
    const preResumeCaps = await this.callbacks.refreshAccountCapabilitiesBeforeBatch?.().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err ?? '')
      if (msg.includes('FLOW_ACCOUNT_LIVE_VALIDATION_REQUIRED') || msg.includes('FLOW_MODEL_UNAVAILABLE_LIVE')) {
        throw err
      }
      return null
    })
    if (preResumeCaps?.connected && preResumeCaps.discoveredLive) {
      this.governor.syncProviderReportedCapacity(
        preResumeCaps.limits.maxConcurrency,
        preResumeCaps.limits.sameProjectImageConcurrency,
      )
    }
    const wasPausedForPaidTransition =
      (batch.errorMessage ?? '').includes('FREE_MODALITY_BECAME_PAID') ||
      Object.values(batch.items).some((it) => (it.lastError ?? '').includes('FREE_MODALITY_BECAME_PAID'))
    const chosenRunModel = (run.productionConfig?.referenceImageModel?.trim() || run.imageModel?.trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL).toLowerCase()
    const matchedResumeModel = preResumeCaps?.discoveredLive
      ? preResumeCaps.imageModels.find((m) => m.id.toLowerCase() === chosenRunModel) ?? null
      : null
    if (wasPausedForPaidTransition) {
      // Usuário clicou explicitamente em Retomar após aviso de cobrança -> NÃO rearmar trava que causaria loop infinito!
      batch.startedWithFreeModality = false
      logger.info('ai_studio.reference_batch.resume_after_paid_notice', {
        runId,
        batchId: batch.batchId,
        chosenRunModel,
      })
    } else if (matchedResumeModel?.pricingStatus === 'confirmed_free') {
      batch.startedWithFreeModality = true
    } else if (batch.startedWithFreeModality && matchedResumeModel?.pricingStatus === 'confirmed_paid') {
      // Usuário clicou explicitamente em Retomar com a modalidade paga visível -> prossegue sem fallback silencioso
      batch.startedWithFreeModality = false
    }

    const now = new Date().toISOString()
    this.governor.resumeRun(runId)
    this.infraOutageByRun.delete(runId)
    batch.authorizationId = ledgerAnchor.id
    batch.status = 'running'
    batch.pauseReason = null
    batch.nextAutoResumeAt = null
    batch.lastStopReasonDetail = null
    batch.currentPhase = 'generating'
    batch.pausedAt = null
    batch.finishedAt = null
    batch.errorMessage = null
    batch.lastResumedAt = now
    batch.currentStageLabel =
      batch.approvalMode === 'autonomous'
        ? 'Retomando fila persistida em Modo Autônomo (QC Visual IA) sem regenerar aprovadas...'
        : 'Retomando fila persistida em Modo Guiado sem regenerar aprovadas...'

    // Reverificação de identidade do cantor: aprovações AUTÔNOMAS feitas antes da porta de identidade (CharacterSheet
    // oficial > look) são reabertas de forma não destrutiva (versões preservadas) e regeneradas a partir da prancha oficial.
    // Aprovações humanas nunca são tocadas.
    const reverifyRefIds: string[] = []
    for (const refId of batch.orderedRefIds) {
      const node = graphRec.graph.nodes[refId]
      const item = batch.items[refId]
      if (!node || !item || !referenceNodeInvolvesSinger(node.nodeKind)) continue
      if (node.status !== 'approved' || node.lockedByHuman || node.visuallyApprovedByHuman) continue
      if (node.approvalSource !== 'autonomous_ai_qc') continue
      const lastQc = (node.qcHistory ?? []).slice(-1)[0]
      if (lastQc?.singerIdentityGate?.passed === true) continue
      item.status = 'rejected'
      item.attempts = 0
      reverifyRefIds.push(refId)
    }
    if (reverifyRefIds.length > 0) {
      const updatedResumeGraph = await withSerializedDbMutation(() => {
        const freshRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId) ?? graphRec
        let next = freshRec.graph
        for (const refId of reverifyRefIds) {
          const freshNode = next.nodes[refId]
          if (!freshNode || freshNode.lockedByHuman || freshNode.visuallyApprovedByHuman) continue
          next = flagReferenceForRevisionInGraph(next, {
            refId,
            reason: 'reverificação obrigatória da identidade oficial do cantor (CharacterSheet acima do look)',
            nowIso: now,
          }).nextGraph
        }
        aiStudioRepository.saveVisualDependencyGraph({
          ownerUserId,
          projectId: batch.projectId,
          runId,
          graph: next,
          flowProjectId: freshRec.flowProjectId,
          flowProjectTitle: freshRec.flowProjectTitle,
        })
        return next
      })
      graphRec.graph = updatedResumeGraph
      logger.info('ai_studio.reference_batch.singer_identity_reverify', { runId, refIds: reverifyRefIds })
    }

    // Reabilita nós rejeitados/falhos que o usuário corrigiu/desbloqueou ou pendentes que agora podem avançar
    for (const refId of batch.orderedRefIds) {
      const item = batch.items[refId]
      const node = graphRec.graph.nodes[refId]
      if (!item || !node) continue
      item.nextAttemptAt = null
      item.infraRetries = 0
      item.technicalRetries = 0
      item.qcEvaluatorFailures = 0
      if (node.status === 'approved' && node.currentLocalPath) {
        item.status = item.status === 'skipped_already_approved' ? 'skipped_already_approved' : 'approved'
      } else if (
        item.status === 'waiting_dependencies' ||
        item.status === 'failed' ||
        (item.status === 'rejected' && (node.status === 'revision_required' || node.status === 'rejected'))
      ) {
        item.status = 'pending'
        // Falha de infraestrutura (sessão ocupada, serviço fora) nunca é tentativa de geração: devolve todas.
        const lastErrCode = /^\[([A-Z0-9_]+)\]/.exec(item.lastError ?? '')?.[1] ?? null
        item.attempts = isFlowPreDispatchTransientError(lastErrCode) || item.failureKind === 'infrastructure'
          ? 0
          : Math.min(item.attempts, Math.max(0, item.maxAttempts - 1))
        item.lastError = null
      } else if (
        batch.approvalMode === 'autonomous' &&
        item.status === 'waiting_human_approval' &&
        node.status === 'generated_pending_human_review'
      ) {
        item.status = 'pending'
      }
      item.updatedAt = now
    }

    this.persistAndNotify(batch, graphRec.graph)
    this.launchRunnerLoop(batch)
    return batch
  }

  cancelBatch(runId: string, ownerUserId: string): ReferenceBatchRecord {
    this.cancelAutoResumeTimer(runId)
    const batch = this.getReconciledBatch(runId, ownerUserId)
    if (!batch) {
      throw new Error('Nenhum lote de referências encontrado para cancelar.')
    }
    batch.nextAutoResumeAt = null
    const runner = this.activeRunners.get(runId)
    if (runner) {
      runner.cancelRequested = true
    }
    const now = new Date().toISOString()
    if (batch.lastResumedAt && batch.status === 'running') {
      const delta = Math.max(0, Date.now() - Date.parse(batch.lastResumedAt))
      if (Number.isFinite(delta)) batch.elapsedMs += delta
    }
    batch.status = 'cancelled'
    batch.currentRefId = null
    batch.finishedAt = now
    batch.currentStageLabel = 'Lote cancelado pelo usuário. Referências já aprovadas foram preservadas.'
    for (const refId of batch.orderedRefIds) {
      const item = batch.items[refId]
      if (!item) continue
      if (
        item.status === 'pending' ||
        item.status === 'waiting_dependencies' ||
        item.status === 'generating' ||
        item.status === 'qc_reviewing'
      ) {
        item.status = 'cancelled'
        item.updatedAt = now
      }
    }
    const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    return this.persistAndNotify(batch, graphRec?.graph ?? null)
  }

  private launchRunnerLoop(batch: ReferenceBatchRecord): void {
    if (this.activeRunners.has(batch.runId)) {
      logger.warn('ai_studio.reference_batch.second_runner_prevented', { batchId: batch.batchId, runId: batch.runId })
      return
    }
    const control: BatchRunnerControl = { pauseRequested: false, cancelRequested: false, hardPause: null }
    this.activeRunners.set(batch.runId, control)

    void this.runBatchLoop(batch.batchId, batch.runId, batch.ownerUserId, control)
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        logger.error('ai_studio.reference_batch.crashed', {
          batchId: batch.batchId,
          runId: batch.runId,
          error: msg,
        })
        const latest = aiStudioRepository.getReferenceBatch(batch.batchId)
        if (latest && latest.status === 'running') {
          latest.status = 'failed'
          latest.errorMessage = msg
          latest.currentRefId = null
          latest.currentStageLabel = `Erro inesperado no lote: ${msg}`
          latest.finishedAt = new Date().toISOString()
          const g = aiStudioRepository.getVisualDependencyGraph(batch.runId, batch.ownerUserId)?.graph ?? null
          this.persistAndNotify(latest, g)
        }
      })
      .finally(() => {
        this.activeRunners.delete(batch.runId)
        this.activeRefsByRun.delete(batch.runId)
      })
  }

  private addElapsedSlice(batch: ReferenceBatchRecord): void {
    if (!batch.lastResumedAt) return
    const nowMs = Date.now()
    const fromMs = Date.parse(batch.lastResumedAt)
    if (Number.isFinite(fromMs) && nowMs >= fromMs) {
      batch.elapsedMs += nowMs - fromMs
    }
    batch.lastResumedAt = new Date(nowMs).toISOString()
  }

  /**
   * Pipeline paralela do lote de referências.
   *
   * Antes: estritamente serial (gerar → baixar → QC de 38–55 s → próxima), com o FlowPilot ocioso ~50% do tempo
   * (medido em "A morte perdeu o trono", 30/11/2026). Agora:
   *  - referências INDEPENDENTES (sem dependência pendente no grafo) avançam ao mesmo tempo, até `maxParallelItems`;
   *  - o envio ao Flow passa pelo governador global (capacidade real do FlowPilot, prioridade e justiça entre
   *    produções); enquanto uma imagem está no QC, a próxima já está no provedor;
   *  - dependentes são liberados assim que a dependência é aprovada (o laço acorda a cada conclusão);
   *  - falhas transitórias ficam em espera recuperável com backoff persistido (`nextAttemptAt`), sem travar as
   *    demais referências e sem consumir tentativas artísticas.
   * A exclusão mútua por alvo é preservada: um mesmo refId nunca roda em duas pipelines, nem junto com uma
   * geração manual (`isTargetClaimedExternally`).
   */
  private async runBatchLoop(
    batchId: string,
    runId: string,
    ownerUserId: string,
    control: BatchRunnerControl,
  ): Promise<void> {
    const inFlight = new Map<string, Promise<void>>()
    const qcInFlight = new Map<string, Promise<void>>()
    const generating = new Set<string>()
    const leases = new Map<string, FlowDispatchLease>()
    let completions = 0
    let wakeResolve: (() => void) | null = null
    const wakeLoop = () => {
      if (wakeResolve) {
        const fn = wakeResolve
        wakeResolve = null
        fn()
      }
    }
    let batch = aiStudioRepository.getReferenceBatch(batchId)
    if (!batch) return
    const settleInFlight = async () => {
      await Promise.allSettled([...inFlight.values(), ...qcInFlight.values()])
    }

    const enqueueAsyncQc = (refId: string, savedAtIso: string) => {
      if (qcInFlight.has(refId)) return
      const sharedBatch = batch!
      this.markRefInFlight(runId, refId, true)
      const qPromise = this.runQcForSavedReference(sharedBatch, refId, runId, ownerUserId, control, savedAtIso)
        .catch((err) => {
          const msg = err instanceof Error ? err.message : String(err)
          logger.error('ai_studio.reference_batch.qc_worker_crashed', { batchId, runId, refId, error: msg })
          const it = sharedBatch.items[refId]
          if (it) {
            it.status = 'pending'
            it.pipelineStage = 'saved_in_atlas'
            it.lastError = `[QC_ERROR] ${msg}`
            it.updatedAt = new Date().toISOString()
          }
        })
        .finally(() => {
          qcInFlight.delete(refId)
          if (!inFlight.has(refId)) this.markRefInFlight(runId, refId, false)
          completions += 1
          wakeLoop()
        })
      qcInFlight.set(refId, qPromise)
    }

    // Propaga estados operacionais reais (`criando projeto`, `enviando`, `aceita`, `gerando no Flow`,
    // `concluída no Flow`, `baixando`, `salva no Atlas`, `recuperando conexão`) sem falsos positivos!
    const unsubscribeJobStages = defaultAiStudioAsyncJobManager.subscribe((job) => {
      if (job.runId !== runId || !job.targetRefId || !batch) return
      const item = batch.items[job.targetRefId]
      if (!item) return
      const nextStage: FlowMediaPipelineStage | null = mapCheckpointToFlowPipelineStage(
        job.lastCheckpoint,
        job.status,
      )
      // Renova o heartbeat do lease global sempre que há evidência real de progresso/atividade
      if (nextStage) {
        leases.get(job.targetRefId)?.touch(nextStage)
      }
      if (item.currentJobId === job.jobId &&
          (nextStage === 'completed_in_flow' || nextStage === 'downloading' || nextStage === 'saved_in_atlas') &&
          generating.delete(job.targetRefId)) {
        leases.get(job.targetRefId)?.release({ ok: true })
        completions += 1
        wakeLoop()
      }
      if (!nextStage || item.pipelineStage === nextStage) return
      // Nunca regredir estágio se já estiver em QC ou terminal
      if (
        item.pipelineStage === 'evaluating_quality' ||
        item.pipelineStage === 'approved' ||
        item.pipelineStage === 'rejected'
      ) {
        return
      }
      item.pipelineStage = nextStage
      if (job.providerJobId) item.providerJobId = job.providerJobId
      const nowIso = new Date().toISOString()
      item.stageTimestamps = {
        ...(item.stageTimestamps ?? {}),
        ...(nextStage === 'generating_in_flow' ? { submittedAt: item.stageTimestamps?.submittedAt ?? nowIso } : {}),
        ...(nextStage === 'completed_in_flow' ? { detectedAt: nowIso } : {}),
        ...(nextStage === 'downloading' ? { downloadStartedAt: nowIso } : {}),
        ...(nextStage === 'saved_in_atlas' ? { savedToAtlasAt: nowIso, uiNotifiedAt: nowIso } : {}),
      }
      item.updatedAt = nowIso
      if (nextStage === 'downloading') batch.currentPhase = 'downloading'
      else if (nextStage === 'saved_in_atlas') batch.currentPhase = 'saved_in_atlas'
      const g = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)?.graph ?? null
      this.persistAndNotify(batch, g)
    })

    try {
    while (true) {
      if (inFlight.size === 0 && qcInFlight.size === 0) {
        const fresh = aiStudioRepository.getReferenceBatch(batchId)
        if (!fresh) return
        batch = fresh
      }
      const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
      if (!graphRec) {
        await settleInFlight()
        batch.status = 'failed'
        batch.errorMessage = 'Grafo de dependências não encontrado durante execução do lote.'
        batch.currentRefId = null
        batch.inFlightRefIds = []
        batch.finishedAt = new Date().toISOString()
        this.persistAndNotify(batch, null)
        return
      }

      // Checar cancelamento / pausa: aguarda as pipelines em voo terminarem com segurança (nada é abandonado no meio).
      if (control.cancelRequested || batch.status === 'cancelled') {
        await settleInFlight()
        const g = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)?.graph ?? graphRec.graph
        this.addElapsedSlice(batch)
        batch.status = 'cancelled'
        batch.currentRefId = null
        batch.inFlightRefIds = []
        batch.nextAutoResumeAt = null
        batch.finishedAt = new Date().toISOString()
        batch.currentStageLabel = 'Lote cancelado pelo usuário.'
        for (const refId of batch.orderedRefIds) {
          const it = batch.items[refId]
          if (it && (it.status === 'pending' || it.status === 'waiting_dependencies' || it.status === 'generating' || it.status === 'qc_reviewing')) {
            it.status = 'cancelled'
            it.updatedAt = new Date().toISOString()
          }
        }
        this.activeRunners.delete(runId)
        this.activeRefsByRun.delete(runId)
        this.persistAndNotify(batch, g)
        return
      }
      if (control.pauseRequested || control.hardPause) {
        await settleInFlight()
        const g = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)?.graph ?? graphRec.graph
        this.addElapsedSlice(batch)
        batch.status = 'paused'
        batch.currentPhase = 'paused'
        batch.pausedAt = new Date().toISOString()
        batch.currentRefId = null
        batch.inFlightRefIds = []
        batch.nextRefId = null
        batch.nextRefLabel = null
        if (control.hardPause) {
          batch.pauseReason = control.hardPause.pauseReason
          batch.errorMessage = control.hardPause.errorMessage
          batch.currentStageLabel = control.hardPause.stageLabel
          batch.lastStopReasonDetail = control.hardPause.errorMessage
          logger.info('ai_studio.flow_pipeline.batch_pause_or_resume', {
            runId,
            batchId: batch.batchId,
            kind: 'reference_batch',
            action: 'paused',
            pauseReason: batch.pauseReason,
            detail: control.hardPause.errorMessage,
          })
          if (batch.pauseReason === 'provider_unavailable') {
            this.scheduleTransientAutoResume(batch, runId, ownerUserId, control.hardPause.errorMessage)
          }
        } else {
          batch.pauseReason = 'user'
          batch.nextAutoResumeAt = null
          batch.currentStageLabel = 'Lote pausado pelo usuário. Clique em Retomar para continuar.'
        }
        this.activeRunners.delete(runId)
        this.activeRefsByRun.delete(runId)
        this.persistAndNotify(batch, g)
        return
      }

      // Atualizar status de cada item com base no grafo atual (sincronizando aprovações humanas!)
      recomputeBatchCounters(batch, graphRec.graph)

      const nowMs = Date.now()
      // A primeira importação estabelece o vínculo com o projeto remoto. Os demais projetos
      // podem gerar enquanto esse vínculo é persistido.
      const freeSlots = graphRec.flowProjectId
        ? Math.max(0, this.maxParallelItems - generating.size)
        : Math.max(0, 1 - inFlight.size)
      const picks: string[] = []
      let anyWaitingDeps = false
      let anyWaitingHuman = false
      let earliestDeferredMs = Number.POSITIVE_INFINITY

      // Selecionar os próximos nós prontos em ORDEM TOPOLÓGICA (vários, se independentes)
      for (const refId of batch.orderedRefIds) {
        const item = batch.items[refId]
        const node = graphRec.graph.nodes[refId]
        if (!item || !node) continue
        if (inFlight.has(refId) || qcInFlight.has(refId)) continue

        if (node.status === 'approved' && node.currentLocalPath) {
          if (item.status !== 'skipped_already_approved') item.status = 'approved'
          item.pipelineStage = 'approved'
          continue
        }
        if (item.status === 'approved' || item.status === 'skipped_already_approved' || item.status === 'cancelled') {
          continue
        }
        if (item.status === 'waiting_human_approval') {
          anyWaitingHuman = true
          continue
        }
        if (item.status === 'rejected' || item.status === 'failed') {
          continue
        }

        // Geração manual em andamento para o mesmo alvo: o lote não reenvia e retoma o alvo depois.
        if (this.isTargetClaimedExternally(runId, refId)) {
          item.externallyClaimed = true
          earliestDeferredMs = Math.min(earliestDeferredMs, nowMs + 2_000)
          continue
        }
        if (item.externallyClaimed) item.externallyClaimed = false

        // Espera recuperável com backoff persistido (provedor indisponível, rate limit, reconciliação pendente).
        const nextAt = item.nextAttemptAt ? Date.parse(item.nextAttemptAt) : Number.NaN
        if (Number.isFinite(nextAt) && nextAt > nowMs) {
          earliestDeferredMs = Math.min(earliestDeferredMs, nextAt)
          continue
        }

        // Em modo autônomo, se o nó já tem imagem gerada salva em disco pendente de QC,
        // envia DIRETO para o pool de QC paralelo (sem consumir slot de geração Flow e SEM regenerar)!
        if (
          batch.approvalMode === 'autonomous' &&
          node.status === 'generated_pending_human_review' &&
          node.currentLocalPath &&
          fs.existsSync(node.currentLocalPath)
        ) {
          if (qcInFlight.size < this.maxQcParallel) {
            item.pipelineStage = 'saved_in_atlas'
            item.lastDecisionReason = 'Imagem já salva no Atlas — enviada direto para QC sem regenerar.'
            sharedFlowStageTimings.patchLatest(runId, 'reference', refId, {
              reconciliationDecision: 'reused_downloaded_awaiting_qc',
            })
            logger.info('ai_studio.flow_pipeline.reconciliation_decision', {
              runId,
              targetKind: 'reference',
              targetId: refId,
              decision: 'reused_downloaded_awaiting_qc',
              reason: item.lastDecisionReason,
              localPath: node.currentLocalPath,
            })
            enqueueAsyncQc(refId, item.stageTimestamps?.savedToAtlasAt ?? new Date().toISOString())
          }
          continue
        }

        const readiness = checkReferenceGenerationReadiness(
          graphRec.graph,
          refId,
          (p) => fs.existsSync(p),
          { requireApprovedUpstreams: true },
        )
        if (readiness.ready) {
          if (picks.length < freeSlots) picks.push(refId)
          continue
        }
        if (
          readiness.errorCode === 'UPSTREAM_NOT_GENERATED' ||
          readiness.errorCode === 'UPSTREAM_NOT_APPROVED'
        ) {
          item.status = 'waiting_dependencies'
          anyWaitingDeps = true
        }
      }

      // Nada em voo (geração ou QC), nada pronto e nada em espera recuperável: decidir estado terminal/espera honesto
      if (picks.length === 0 && inFlight.size === 0 && qcInFlight.size === 0 && !Number.isFinite(earliestDeferredMs)) {
        this.addElapsedSlice(batch)
        batch.currentRefId = null
        batch.inFlightRefIds = []
        batch.nextRefId = null
        batch.nextRefLabel = null
        recomputeBatchCounters(batch, graphRec.graph)

        const unresolvedRejected = batch.orderedRefIds
          .map((id) => batch!.items[id])
          .filter((it): it is ReferenceBatchItemState => Boolean(it) && (it.status === 'rejected' || it.status === 'failed'))

        if (batch.approvedCount === batch.totalTargets) {
          batch.status = 'completed'
          batch.currentPhase = 'completed'
          batch.pauseReason = null
          batch.autoResumeAttempts = 0
          batch.nextAutoResumeAt = null
          batch.finishedAt = new Date().toISOString()
          batch.currentStageLabel = `Lote concluído: todas as ${batch.totalTargets} referências estão aprovadas e travadas.`
          pushBatchActivity(batch, {
            refId: 'batch',
            label: 'Lote completo',
            phase: 'completed',
            message: batch.currentStageLabel,
          })
        } else if (anyWaitingHuman) {
          batch.status = 'waiting_human_approval'
          batch.currentPhase = 'waiting_human_approval'
          batch.pauseReason = 'needs_attention'
          batch.pausedAt = new Date().toISOString()
          batch.currentStageLabel = anyWaitingDeps
            ? 'Referências desbloqueadas concluídas. Aprove as imagens pendentes para liberar automaticamente as próximas dependências e clique em Retomar.'
            : 'Todas as referências geradas aguardam sua revisão e aprovação visual.'
        } else if (batch.approvalMode === 'autonomous' && unresolvedRejected.length > 0) {
          batch.status = 'waiting_human_approval'
          batch.currentPhase = 'waiting_human_approval'
          batch.pauseReason = 'needs_attention'
          batch.pausedAt = new Date().toISOString()
          // Diagnóstico honesto: só é "reprovação do QC" o que o QC efetivamente reprovou.
          const qcRejected = unresolvedRejected.filter((u) => u.status === 'rejected')
          const technicalFailed = unresolvedRejected.filter((u) => u.status !== 'rejected')
          const namesOf = (list: typeof unresolvedRejected) => list.map((u) => u.label).slice(0, 2).join(', ')
          const parts: string[] = []
          if (qcRejected.length > 0) {
            parts.push(
              `o agente de QC não aprovou ${qcRejected.length} referência(s) (${namesOf(qcRejected)}) após as tentativas configuradas`,
            )
          }
          if (technicalFailed.length > 0) {
            const lastErr = technicalFailed[0]?.lastError ? ` — último erro: ${technicalFailed[0].lastError}` : ''
            parts.push(
              `${technicalFailed.length} referência(s) (${namesOf(technicalFailed)}) falharam por erro técnico de geração, não por reprovação visual${lastErr}`,
            )
          }
          batch.currentStageLabel = `Intervenção humana solicitada: ${parts.join('; ')}. Revise e clique em Retomar.`
          pushBatchActivity(batch, {
            refId: unresolvedRejected[0]!.refId,
            label: unresolvedRejected[0]!.label,
            phase: 'waiting_human_approval',
            message: batch.currentStageLabel,
          })
        } else {
          batch.status = 'paused'
          batch.currentPhase = 'paused'
          batch.pauseReason = 'needs_attention'
          batch.pausedAt = new Date().toISOString()
          batch.currentStageLabel =
            'Lote pausado: há referências bloqueadas ou pendentes que exigem revisão antes de prosseguir.'
        }
        aiStudioRepository.updateRunStatus(runId, {
          status: 'producing',
          productionState: 'reference_review',
          lastCheckpointStep:
            batch.status === 'completed' ? 'reference_batch_completed' : `reference_batch_${batch.status}`,
          errorMessage: batch.errorMessage,
        })
        this.activeRunners.delete(runId)
        this.activeRefsByRun.delete(runId)
        this.persistAndNotify(batch, graphRec.graph)
        if (batch.status === 'completed') {
          try {
            this.callbacks.onAllReferencesApproved?.(runId, ownerUserId)
          } catch {
            /* erro assíncrono no acionamento automático de storyboard não reverte referências aprovadas */
          }
        }
        return
      }

      // Despacha as pipelines de geração das referências prontas; assim que salvas no Atlas,
      // o slot de geração libera imediatamente e o QC roda em paralelo em `qcInFlight`!
      for (const refId of picks) {
        const sharedBatch = batch
        this.markRefInFlight(runId, refId, true)
        generating.add(refId)
        const p = this.processBatchItem(sharedBatch, refId, runId, ownerUserId, control, enqueueAsyncQc, leases)
          .catch((err) => {
            const msg = err instanceof Error ? err.message : String(err)
            logger.error('ai_studio.reference_batch.item_pipeline_crashed', { batchId, runId, refId, error: msg })
            const it = sharedBatch.items[refId]
            if (it) {
              const cls = classifyFlowError({ message: msg })
              if (cls.infrastructure || cls.requiresReconciliation) {
                it.infraRetries = (it.infraRetries ?? 0) + 1
                it.status = 'pending'
                it.pipelineStage = cls.requiresReconciliation ? 'reconciling' : 'queued'
                it.failureKind = 'infrastructure'
                it.lastFailureCategory = cls.category
                it.lastError = `[${cls.category.toUpperCase()}] ${msg}`
                it.nextAttemptAt = new Date(Date.now() + this.retryDelayMs(cls.category, it.infraRetries)).toISOString()
                sharedBatch.transientFailuresRecovered = (sharedBatch.transientFailuresRecovered ?? 0) + 1
              } else {
                it.status = 'failed'
                it.pipelineStage = 'failed'
                it.failureKind = 'technical'
                it.lastError = `[REFERENCE_PIPELINE_CRASHED] ${msg}`
              }
              it.updatedAt = new Date().toISOString()
            }
          })
          .finally(() => {
            generating.delete(refId)
            leases.get(refId)?.release({ ok: false, category: 'unknown' })
            leases.delete(refId)
            inFlight.delete(refId)
            if (!qcInFlight.has(refId)) this.markRefInFlight(runId, refId, false)
            completions += 1
            wakeLoop()
          })
        inFlight.set(refId, p)
      }
      const allActiveIds = [...new Set([...inFlight.keys(), ...qcInFlight.keys()])]
      if (picks.length > 0 || batch.inFlightRefIds?.length !== allActiveIds.length) {
        batch.inFlightRefIds = allActiveIds
        if (allActiveIds.length === 0 && Number.isFinite(earliestDeferredMs)) {
          batch.currentPhase = 'generating'
          const secs = Math.max(1, Math.round((earliestDeferredMs - Date.now()) / 1000))
          batch.currentStageLabel = `Aguardando retomada automática (${secs}s) — falhas transitórias são recuperadas sem consumir tentativas.`
        }
        this.persistAndNotify(batch, graphRec.graph)
      }

      // Aguarda qualquer mudança (acorda imediatamente quando uma geração libera vaga, download/QC termina,
      // backoff vence ou o usuário pausa/cancela).
      const seenCompletions = completions
      const waitUntil = Math.min(earliestDeferredMs, Date.now() + 30_000)
      while (
        completions === seenCompletions &&
        Date.now() < waitUntil &&
        !control.pauseRequested &&
        !control.cancelRequested &&
        !control.hardPause
      ) {
        const remaining = Math.min(50, Math.max(5, waitUntil - Date.now()))
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            if (wakeResolve === done) wakeResolve = null
            resolve()
          }, remaining)
          const done = () => {
            clearTimeout(timer)
            resolve()
          }
          wakeResolve = done
        })
      }
    }
    } finally {
      unsubscribeJobStages()
    }
  }

  /** Atraso do backoff adaptativo por categoria, escalonável pelos parâmetros de infraestrutura (testes). */
  private retryDelayMs(category: FlowErrorCategory, consecutive: number): number {
    const scale = this.infraRetryBaseDelayMs / 15_000
    return Math.max(1, Math.min(this.infraRetryMaxDelayMs, Math.round(computeFlowRetryDelayMs(category, consecutive) * scale)))
  }

  private async acquireQcSlot(control: { pauseRequested: boolean; cancelRequested: boolean }): Promise<() => void> {
    while (this.activeQcEvaluations >= this.maxQcParallel && !control.cancelRequested) {
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          const idx = this.qcSlotWaiters.indexOf(wake)
          if (idx >= 0) this.qcSlotWaiters.splice(idx, 1)
          resolve()
        }, 50)
        const wake = () => {
          clearTimeout(timer)
          resolve()
        }
        this.qcSlotWaiters.push(wake)
      })
    }
    this.activeQcEvaluations += 1
    let released = false
    return () => {
      if (released) return
      released = true
      this.activeQcEvaluations = Math.max(0, this.activeQcEvaluations - 1)
      const next = this.qcSlotWaiters.shift()
      if (next) next()
    }
  }

  /** Pipeline de geração/reconciliação de UMA referência. Assim que salva no Atlas, libera o slot e entrega ao QC paralelo. */
  private async processBatchItem(
    batch: ReferenceBatchRecord,
    nextRefId: string,
    runId: string,
    ownerUserId: string,
    control: BatchRunnerControl,
    enqueueAsyncQc: (refId: string, savedAtIso: string) => void,
    leases: Map<string, FlowDispatchLease>,
  ): Promise<void> {
    const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    if (!graphRec) return
    const targetItem = batch.items[nextRefId]!
    const targetNode = graphRec.graph.nodes[nextRefId]!
    const upcomingAfterTarget = findNextQueuedRef(batch, graphRec.graph, nextRefId)
    batch.nextRefId = upcomingAfterTarget?.refId ?? null
    batch.nextRefLabel = upcomingAfterTarget?.label ?? null
    const alreadyNeedsOnlyAutonomousQc =
      batch.approvalMode === 'autonomous' &&
      targetNode.status === 'generated_pending_human_review' &&
      Boolean(targetNode.currentLocalPath && fs.existsSync(targetNode.currentLocalPath))

    if (!alreadyNeedsOnlyAutonomousQc) {
      // Reconciliação ANTES de reenviar: um envio anterior com resultado remoto incerto é verificado pelo MESMO
      // requestId (o serviço de referências acompanha o job remoto e recupera a mídia com evidência do próprio job),
      // nunca duplicado com um novo pedido.
      const uncertain = aiStudioRepository.findBlockingUncertainJob({
        runId,
        toolName: 'flow_generate_image',
        referenceId: nextRefId,
      })
      const pendingReconcileId = targetItem.pendingReconcileRequestId?.trim() || null
      const pendingLedger = pendingReconcileId ? aiStudioRepository.getCostLedgerByRequestId(pendingReconcileId) : null
      const reconcileRequestId =
        uncertain?.requestId && uncertain.providerJobId
          ? uncertain.requestId
          : pendingLedger &&
              pendingLedger.providerJobId &&
              (pendingLedger.status === 'reserved' || pendingLedger.status === 'uncertain_needs_reconciliation')
            ? pendingLedger.requestId
            : null
      if (!reconcileRequestId && pendingReconcileId) targetItem.pendingReconcileRequestId = null
      if (uncertain && !reconcileRequestId) {
        // Geração de imagens no Google Flow não bloqueia por reserva contábil órfã sem identificador remoto:
        // libera automaticamente a reserva obsoleta e prossegue normalmente com a criação da imagem.
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: uncertain.requestId,
            status: 'released',
            actualCredits: 0,
            generatedImagesCount: 0,
            errorCode: 'FLOW_IMAGE_STALE_RESERVATION_RELEASED',
            metadataPatch: {
              autoReleasedAt: new Date().toISOString(),
              autoReleasedReason: 'reference_batch_orphan_reservation_unblocked',
            },
          })
        })
      }

      const run = aiStudioRepository.getRun(runId)!
      const basePrompt = targetNode.plannedPrompt?.trim() || ''
      // Perspectiva já reprovada: em vez de reenviar só o cenário principal (que o modelo copia), usa as
      // perspectivas IRMÃS já aprovadas — vários pontos de vista do mesmo lugar, nenhum para ser copiado.
      const isPerspective = targetNode.roleCategory === 'scenario_perspective'
      const approvedSiblingPerspectives = isPerspective && targetNode.currentVersion >= 1
        ? Object.values(graphRec.graph.nodes)
            .filter((n) => n.refId !== nextRefId && n.roleCategory === 'scenario_perspective' && n.status === 'approved')
            .map((n) => n.refId)
        : []
      const useSiblingPerspectives = approvedSiblingPerspectives.length >= 2
      const viewpointGuard = useSiblingPerspectives ? SCENARIO_PERSPECTIVE_SIBLINGS_GUARD : SCENARIO_PERSPECTIVE_VIEWPOINT_GUARD
      // Perspectivas de cenário: as referências anexadas servem só para arquitetura, materiais e luz. Sem esta
      // instrução o modelo copia o enquadramento delas (reprovado 2x em "A morte perdeu o trono").
      const promptWithoutGuards = basePrompt
        .replace(SCENARIO_PERSPECTIVE_VIEWPOINT_GUARD, '')
        .replace(SCENARIO_PERSPECTIVE_SIBLINGS_GUARD, '')
        .trim()
      const promptToUse =
        isPerspective && promptWithoutGuards ? `${promptWithoutGuards} ${viewpointGuard}` : basePrompt
      if (promptToUse.length < 15) {
        targetItem.status = 'failed'
        targetItem.pipelineStage = 'failed'
        targetItem.lastError = 'Prompt preparado ausente ou muito curto para esta referência.'
        targetItem.updatedAt = new Date().toISOString()
        this.persistAndNotify(batch, graphRec.graph)
        return
      }

      const resolvedAspectRatio =
        targetNode.aspectRatio === '1:1' ||
          targetNode.aspectRatio === '9:16' ||
          targetNode.aspectRatio === '16:9'
          ? targetNode.aspectRatio
          : run.aspectRatio === '9:16' || run.aspectRatio === '1:1'
            ? run.aspectRatio
            : '16:9'

      // Slot do provedor (governador global): espera na fila justa entre produções, sem segurar nada local.
      let lease: FlowDispatchLease | null = null
      if (!reconcileRequestId) {
        targetItem.pipelineStage = 'queued'
        if (batch.currentPhase !== 'generating') {
          batch.currentStageLabel = `Na fila do Google Flow: "${targetNode.label}" (prioridade justa entre produções)...`
        }
        this.persistAndNotify(batch, graphRec.graph)
        try {
          lease = await this.governor.acquire({
            runId,
            kind: 'image',
            priority: 'batch',
            targetKey: flowTargetKey.reference(runId, nextRefId),
            projectLane: graphRec.flowProjectId || undefined,
            label: targetNode.label,
            signal: {
              get aborted() {
                return control.pauseRequested || control.cancelRequested
              },
            },
          })
          leases.set(nextRefId, lease)
        } catch (err) {
          if (err instanceof FlowDispatchAbortedError) {
            targetItem.status = 'pending'
            targetItem.pipelineStage = 'queued'
            targetItem.updatedAt = new Date().toISOString()
            return
          }
          throw err
        }
      }

      const isReconcile = Boolean(reconcileRequestId)
      const needsFlowProjectCreation = !isReconcile && !graphRec.flowProjectId?.trim()
      if (!isReconcile) targetItem.attempts += 1
      targetItem.status = 'generating'
      // Nunca exibe "Gerando no Flow" antes da confirmação efetiva de execução pelo provedor.
      targetItem.pipelineStage = isReconcile
        ? 'reconciling'
        : needsFlowProjectCreation
          ? 'creating_flow_project'
          : 'preparing_request'
      targetItem.lastDecisionReason = isReconcile
        ? `Reconciliando job remoto existente (${reconcileRequestId}) sem reenviar.`
        : targetItem.attempts > 1
          ? `Preparando nova tentativa ${targetItem.attempts}/${targetItem.maxAttempts} após reprovação anterior.`
          : needsFlowProjectCreation
            ? `Criando projeto no Google Flow e preparando envio.`
            : `Preparando solicitação para o Google Flow.`
      targetItem.lastError = null
      targetItem.nextAttemptAt = null
      const genStartedIso = new Date().toISOString()
      targetItem.stageTimestamps = { ...(targetItem.stageTimestamps ?? {}), submittedAt: genStartedIso }
      targetItem.updatedAt = genStartedIso
      batch.currentRefId = nextRefId
      batch.currentPhase = 'generating'
      batch.currentStageLabel = isReconcile
        ? `Recuperando geração interrompida de "${targetNode.label}" no Google Flow (sem reenviar)...`
        : needsFlowProjectCreation
          ? `Criando projeto no Flow: "${targetNode.label}"...`
          : `Preparando solicitação: "${targetNode.label}" (tentativa ${targetItem.attempts}/${targetItem.maxAttempts})...`
      pushBatchActivity(batch, {
        refId: nextRefId,
        label: targetNode.label,
        phase: 'generating',
        message: isReconcile
          ? 'Reconciliando resultado remoto incerto antes de qualquer reenvio...'
          : needsFlowProjectCreation
            ? 'Criando projeto remoto no Google Flow e preparando solicitação...'
            : `Preparando solicitação para o Flow (tentativa ${targetItem.attempts}/${targetItem.maxAttempts})...`,
      })
      this.addElapsedSlice(batch)
      this.persistAndNotify(batch, graphRec.graph)

      const requestId =
        reconcileRequestId ?? `batch-${batch.batchId.slice(0, 12)}-${nextRefId}-a${targetItem.attempts}-${Date.now()}`
      defaultAiStudioAsyncJobManager.clearRunCancellationFlag(runId)
      const asyncJob = await defaultAiStudioAsyncJobManager.createOrResumeJob({
        requestId,
        ownerUserId,
        projectId: batch.projectId,
        runId,
        toolName: 'flow_generate_image',
        targetRefId: nextRefId,
        initialStageLabel: isReconcile
          ? `Lote · Recuperando ${targetNode.label}`
          : needsFlowProjectCreation
            ? `Lote · Criando projeto no Flow: ${targetNode.label}`
            : `Lote · Preparando solicitação: ${targetNode.label}`,
      })
      targetItem.currentJobId = asyncJob.jobId
      this.persistAndNotify(batch, graphRec.graph)

      aiStudioRepository.updateRunStatus(runId, {
        status: 'producing',
        productionState: 'generating',
        lastCheckpointStep: `batch_generating_${nextRefId}`,
        errorMessage: null,
      })

      const lastQcFailedCategories = new Set(
        (targetNode.latestVisualQc?.checkedCriteria ?? [])
          .filter((c) => c.applicable && !c.passed)
          .map((c) => c.category),
      )
      // Evita auto-contaminação: em retentativas de cantor, músicos, banda completa, v2+ ou reprovações
      // de figurino/cenário/identidade/anatomia/instrumentos, regenera limpo a partir dos ancestrais oficiais
      // em vez de anexar a própria imagem defeituosa anterior como ingrediente.
      const avoidEditingRejectedImage =
        COMPOSITION_DEFINED_ROLES.has(targetNode.roleCategory ?? '') ||
        referenceNodeInvolvesSinger(targetNode.nodeKind) ||
        targetNode.nodeKind === 'musician_wardrobe' ||
        targetNode.nodeKind === 'band_ensemble' ||
        targetNode.currentVersion >= 2 ||
        lastQcFailedCategories.has('wardrobe_bible_fidelity') ||
        lastQcFailedCategories.has('scenario_architecture') ||
        lastQcFailedCategories.has('facial_identity') ||
        lastQcFailedCategories.has('tattoos_and_anatomy') ||
        lastQcFailedCategories.has('official_instruments')

      let execRes: Awaited<ReturnType<AtlasToolsExecutor['execute']>>
      try {
        execRes = await this.executor.execute(
          'flow_generate_image',
          {
            projectId: batch.projectId,
            runId,
            requestId,
            ownerUserId,
            referenceId: nextRefId,
            mockMode: false,
            payload: {
              prompt: promptToUse,
              aspectRatio: resolvedAspectRatio,
              imageModel:
                run.productionConfig?.referenceImageModel?.trim() ||
                run.imageModel?.trim() ||
                targetNode.plannedModel?.trim() ||
                DEFAULT_AI_STUDIO_IMAGE_MODEL,
              uploadRightsConsented: true,
              editExistingVersion:
                !avoidEditingRejectedImage &&
                targetNode.currentVersion >= 1 &&
                targetNode.status === 'revision_required',
              includeUpstreamIngredients: !useSiblingPerspectives,
              ...(useSiblingPerspectives ? { additionalApprovedIngredientRefIds: approvedSiblingPerspectives } : {}),
              includeComplementaryFaceReinforcement: Boolean(targetItem.useFaceReinforcementOnRetry),
              requireProviderQuotedCost: false,
              expectedFreeOnly: false,
            },
          },
          { authenticatedUserId: ownerUserId, authVerified: true },
        )
      } catch (err) {
        if (!isReconcile) targetItem.attempts = Math.max(0, targetItem.attempts - 1)
        lease?.release({ ok: false, category: 'unknown' })
        throw err
      }

      const freshGraphAfterGen = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)?.graph ?? graphRec.graph
      this.addElapsedSlice(batch)

      if (execRes.status !== 'ok' && execRes.status !== 'accepted') {
        const errCode = execRes.error?.code ?? 'GENERATION_FAILED'
        const errMsg = execRes.error?.message ?? 'Falha ao gerar referência no Google Flow.'
        const persistedMediaSaved = Boolean((execRes.data as { persistedMediaSaved?: boolean } | undefined)?.persistedMediaSaved)
        const cls = classifyFlowError({ code: errCode, message: errMsg })
        lease?.release({ ok: false, category: cls.category })
        const curJob = defaultAiStudioAsyncJobManager.getJob(asyncJob.jobId)
        if (curJob && curJob.status !== 'failed' && curJob.status !== 'completed') {
          await defaultAiStudioAsyncJobManager.failJob({
            jobId: asyncJob.jobId,
            errorCode: errCode,
            errorMessage: errMsg,
            providerJobId: execRes.jobId ?? curJob.providerJobId,
          })
        }
        targetItem.providerJobId = execRes.jobId ?? targetItem.providerJobId
        targetItem.lastError = `[${errCode}] ${errMsg}`
        targetItem.lastFailureCategory = cls.category
        // Tentativa artística nunca é consumida por falha de infraestrutura ou técnica (só reprovação real do QC).
        if (!isReconcile && !persistedMediaSaved) targetItem.attempts = Math.max(0, targetItem.attempts - 1)

        const isAccountOrModelPauseCode =
          errCode === 'FLOW_IMAGE_MODEL_UNAVAILABLE' ||
          errCode === 'FLOW_INSUFFICIENT_CREDITS' ||
          errCode === 'FLOW_PLAN_BENEFIT_EXHAUSTED' ||
          errCode === 'FLOW_SESSION_NOT_AUTHENTICATED' ||
          errCode === 'FLOWPILOT_INCOMPATIBILITY_DETECTED' ||
          (cls.permanent && cls.scope === 'provider')

        if (isAccountOrModelPauseCode) {
          targetItem.failureKind = 'technical'
          targetItem.status = 'pending'
          targetItem.pipelineStage = persistedMediaSaved ? 'saved_in_atlas' : 'paused'
          targetItem.updatedAt = new Date().toISOString()
          const stageLabel =
            errCode === 'FLOW_INSUFFICIENT_CREDITS'
              ? `Saldo insuficiente informado pelo Google Flow: ${errMsg}`
              : errCode === 'FLOW_PLAN_BENEFIT_EXHAUSTED'
                ? `Benefício do plano esgotado no Google Flow: ${errMsg}`
                : errCode === 'FLOW_IMAGE_MODEL_UNAVAILABLE'
                  ? `Modelo indisponível na conta Google Flow: ${errMsg}`
                  : `Lote pausado por impedimento informado pelo provedor (${cls.userLabel}): ${errMsg}`
          control.hardPause = {
            pauseReason: 'needs_attention',
            errorMessage: `[${errCode}] ${errMsg}`,
            stageLabel,
          }
          control.pauseRequested = true
          this.governor.cancelWaiting(runId)
          this.persistAndNotify(batch, freshGraphAfterGen)
          return
        }

        if (cls.requiresReconciliation) {
          // Resultado remoto incerto (timeout após envio, transporte, download):
          // - Em falha de download (mídia já confirmada) ou primeira checagem de timeout, reconcilia com o MESMO requestId.
          // - Se o provedor já confirmou ausência de mídia (`FLOW_REMOTE_RESULT_UNCERTAIN`) ou o recheck não-download
          //   se esgotou, libera automaticamente a reserva da imagem para não travar a criação aguardando confirmação manual.
          targetItem.failureKind = 'infrastructure'
          targetItem.infraRetries = (targetItem.infraRetries ?? 0) + 1
          const shouldReleaseStaleImageReservation = errCode === 'FLOW_REMOTE_RESULT_UNCERTAIN'
          if (shouldReleaseStaleImageReservation) {
            await withSerializedDbMutation(() => {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId,
                status: 'released',
                actualCredits: 0,
                generatedImagesCount: 0,
                errorCode: 'FLOW_IMAGE_STALE_RESERVATION_RELEASED',
                metadataPatch: {
                  autoReleasedAt: new Date().toISOString(),
                  autoReleasedReason: `reference_batch_${errCode.toLowerCase()}_unblocked`,
                },
              })
            })
            targetItem.pendingReconcileRequestId = null
            targetItem.providerJobId = null
            targetItem.pipelineStage = 'queued'
          } else {
            targetItem.pendingReconcileRequestId = requestId
            targetItem.pipelineStage = 'reconciling'
          }
          const waitMs = this.retryDelayMs(cls.category, targetItem.infraRetries)
          targetItem.nextAttemptAt = new Date(Date.now() + waitMs).toISOString()
          targetItem.status = 'pending'
          targetItem.updatedAt = new Date().toISOString()
          batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
          pushBatchActivity(batch, {
            refId: nextRefId,
            label: targetNode.label,
            phase: 'generating',
            message: shouldReleaseStaleImageReservation
              ? `${cls.userLabel} (${errCode}); reserva liberada automaticamente para nova geração em ${Math.round(waitMs / 1000)}s.`
              : `${cls.userLabel} (${errCode}); verificação automática em ${Math.round(waitMs / 1000)}s sem novo envio.`,
          })
          this.persistAndNotify(batch, freshGraphAfterGen)
          return
        }

        if (cls.infrastructure && !cls.consumesTechnicalAttempt) {
          // Infraestrutura indisponível (sessão ocupada, serviço fora, rate limit): nada foi gerado nem cobrado.
          targetItem.infraRetries = (targetItem.infraRetries ?? 0) + 1
          targetItem.failureKind = 'infrastructure'
          targetItem.status = 'pending'
          targetItem.pipelineStage = 'queued'
          const waitMs = this.retryDelayMs(cls.category, targetItem.infraRetries)
          const outageMs = this.noteInfraOutage(runId, waitMs)
          targetItem.nextAttemptAt = new Date(Date.now() + waitMs).toISOString()
          targetItem.updatedAt = new Date().toISOString()
          batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
          if (outageMs > this.maxInfraOutageMs || targetItem.infraRetries > this.maxInfraRetriesPerItem) {
            targetItem.nextAttemptAt = null
            control.hardPause = {
              pauseReason: 'provider_unavailable',
              errorMessage: `[${errCode}] ${errMsg}`,
              stageLabel: `Lote pausado temporariamente: Google Flow/FlowPilot indisponível (${errCode}). Retomada automática agendada sem consumir tentativas.`,
            }
            control.pauseRequested = true
            this.governor.cancelWaiting(runId)
            return
          }
          batch.currentPhase = 'generating'
          batch.currentStageLabel = `${cls.userLabel} (${errCode}) — retomada automática de "${targetNode.label}" em ${Math.round(waitMs / 1000)}s. Nenhuma tentativa consumida.`
          pushBatchActivity(batch, {
            refId: nextRefId,
            label: targetNode.label,
            phase: 'generating',
            message: `Infraestrutura indisponível (${errCode}); nova tentativa automática em ${Math.round(waitMs / 1000)}s sem consumir tentativas.`,
          })
          this.persistAndNotify(batch, freshGraphAfterGen)
          return
        }

        if (cls.consumesTechnicalAttempt && !cls.permanent) {
          targetItem.technicalRetries = (targetItem.technicalRetries ?? 0) + 1
          targetItem.pendingReconcileRequestId = null
          if (targetItem.technicalRetries <= this.maxTechnicalRetriesPerItem) {
            const waitMs = this.retryDelayMs(cls.category, targetItem.technicalRetries)
            targetItem.failureKind = 'technical'
            targetItem.status = 'pending'
            targetItem.pipelineStage = 'queued'
            targetItem.nextAttemptAt = new Date(Date.now() + waitMs).toISOString()
            targetItem.updatedAt = new Date().toISOString()
            batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
            pushBatchActivity(batch, {
              refId: nextRefId,
              label: targetNode.label,
              phase: 'generating',
              message: `${cls.userLabel} (${errCode}); retentativa técnica ${targetItem.technicalRetries}/${this.maxTechnicalRetriesPerItem} em ${Math.round(waitMs / 1000)}s.`,
            })
            this.persistAndNotify(batch, freshGraphAfterGen)
            return
          }
        }

        targetItem.failureKind = 'technical'
        targetItem.status = 'failed'
        targetItem.pipelineStage = 'failed'
        targetItem.pendingReconcileRequestId = null
        targetItem.updatedAt = new Date().toISOString()
        this.persistAndNotify(batch, freshGraphAfterGen)
        return
      }

      lease?.release({ ok: true })
      this.infraOutageByRun.delete(runId)
      batch.autoResumeAttempts = 0
      batch.nextAutoResumeAt = null
      // Sucesso na geração + download + importação
      const curJob = defaultAiStudioAsyncJobManager.getJob(asyncJob.jobId)
      if (curJob && curJob.status !== 'completed') {
        await defaultAiStudioAsyncJobManager.completeJob({
          jobId: asyncJob.jobId,
          providerJobId: execRes.jobId ?? curJob.providerJobId,
          result: (execRes.data as Record<string, unknown>) ?? { status: 'ok' },
        })
      }
      if (isReconcile) {
        targetItem.attempts = Math.max(1, targetItem.attempts)
      }
      targetItem.pendingReconcileRequestId = null
      targetItem.technicalRetries = 0
      targetItem.providerJobId = execRes.jobId ?? targetItem.providerJobId
      batch.imagesGeneratedInBatch += 1
      batch.creditsUsedInBatch = Number(
        (batch.creditsUsedInBatch + (execRes.cost?.confirmedCredits ?? 0)).toFixed(4),
      )
      targetItem.updatedAt = new Date().toISOString()
    }

    // Recarrega grafo após geração: notifica a UI IMEDIATAMENTE com a imagem salva ANTES do QC começar!
    const latestGraphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    const latestNode = latestGraphRec?.graph.nodes[nextRefId]
    if (!latestGraphRec || !latestNode?.currentLocalPath || !latestNode.currentSha256) {
      targetItem.status = 'failed'
      targetItem.pipelineStage = 'failed'
      targetItem.lastError = 'Imagem gerada não encontrada no grafo após importação.'
      this.persistAndNotify(batch, latestGraphRec?.graph ?? null)
      return
    }

    const savedNowIso = new Date().toISOString()
    targetItem.pipelineStage = 'saved_in_atlas'
    targetItem.stageTimestamps = {
      ...(targetItem.stageTimestamps ?? {}),
      savedToAtlasAt: targetItem.stageTimestamps?.savedToAtlasAt ?? savedNowIso,
      uiNotifiedAt: savedNowIso,
    }
    targetItem.updatedAt = savedNowIso

    if (batch.approvalMode === 'guided') {
      targetItem.status = 'waiting_human_approval'
      batch.currentPhase = 'saved_in_atlas'
      if (this.enableGuidedAdvisoryQc) {
        batch.currentStageLabel = `"${latestNode.label}" salva no Atlas — QC consultivo rodando em paralelo (aguardando aprovação humana)...`
        pushBatchActivity(batch, {
          refId: nextRefId,
          label: latestNode.label,
          phase: 'saved_in_atlas',
          message:
            'Salva no Atlas — iniciando QC multimodal consultivo em paralelo à próxima referência independente (portão humano preservado).',
        })
        this.persistAndNotify(batch, latestGraphRec.graph)
        enqueueAsyncQc(nextRefId, savedNowIso)
        return
      }
      batch.currentStageLabel = `"${latestNode.label}" salva no Atlas (aguardando aprovação humana).`
      pushBatchActivity(batch, {
        refId: nextRefId,
        label: latestNode.label,
        phase: 'saved_in_atlas',
        message: 'Salva no Atlas e exibida na interface (aguardando aprovação humana).',
      })
      this.persistAndNotify(batch, latestGraphRec.graph)
      return
    }

    // MODO AUTÔNOMO: imagem JÁ visível no Atlas → dispara QC assíncrono em paralelo e libera o slot de geração!
    targetItem.status = 'qc_reviewing'
    batch.currentRefId = nextRefId
    batch.currentPhase = 'saved_in_atlas'
    batch.currentStageLabel = `"${latestNode.label}" salva no Atlas — iniciando avaliação de qualidade em paralelo...`
    pushBatchActivity(batch, {
      refId: nextRefId,
      label: latestNode.label,
      phase: 'saved_in_atlas',
      message: 'Salva no Atlas e exibida imediatamente — avaliando qualidade em paralelo.',
    })
    this.persistAndNotify(batch, latestGraphRec.graph)
    enqueueAsyncQc(nextRefId, savedNowIso)
  }

  /** Avaliação de QC visual multimodal desacoplada (roda em paralelo sem bloquear geração nem visualização). */
  private async runQcForSavedReference(
    batch: ReferenceBatchRecord,
    nextRefId: string,
    runId: string,
    ownerUserId: string,
    control: BatchRunnerControl,
    savedAtIso: string,
  ): Promise<void> {
    const latestGraphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    const latestNode = latestGraphRec?.graph.nodes[nextRefId]
    const targetItem = batch.items[nextRefId]
    if (!latestGraphRec || !latestNode?.currentLocalPath || !latestNode.currentSha256 || !targetItem) {
      return
    }

    const releaseQc = await this.acquireQcSlot(control)
    const qcStartedAtMs = Date.now()
    const qcStartedAtIso = new Date(qcStartedAtMs).toISOString()
    const savedAtMs = Date.parse(savedAtIso)
    const qcQueueWaitMs = Number.isFinite(savedAtMs) ? Math.max(0, qcStartedAtMs - savedAtMs) : 0

    targetItem.status = 'qc_reviewing'
    targetItem.pipelineStage = 'evaluating_quality'
    targetItem.stageTimestamps = {
      ...(targetItem.stageTimestamps ?? {}),
      qcStartedAt: qcStartedAtIso,
    }
    targetItem.updatedAt = qcStartedAtIso
    batch.currentRefId = nextRefId
    batch.currentPhase = 'qc_reviewing'
    batch.currentStageLabel = `Avaliando qualidade: "${latestNode.label}" (imagem já visível no Atlas)...`
    pushBatchActivity(batch, {
      refId: nextRefId,
      label: latestNode.label,
      phase: 'qc_reviewing',
      message: 'Avaliando qualidade visual em paralelo (imagem já visível no Atlas)...',
    })
    aiStudioRepository.updateRunStatus(runId, {
      status: 'producing',
      productionState: 'generating',
      lastCheckpointStep: `batch_qc_reviewing_${nextRefId}`,
      errorMessage: null,
    })
    this.persistAndNotify(batch, latestGraphRec.graph)

    const project = projectRepository.get(batch.projectId)!
    const projectRootDir = this.callbacks.ensureProjectWorkspaceFolder(project.id, runId)
    const visualBible = aiStudioRepository.getLatestVisualBible(runId)
    const artistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
      : null

    let qcOutcome: Awaited<ReturnType<ReferenceVisualQcEvaluator['evaluateReferenceImage']>>
    try {
      qcOutcome = await this.visualQc.evaluateReferenceImage({
        projectRootDir,
        runId,
        node: latestNode,
        graph: latestGraphRec.graph,
        visualBible,
        artistProfile,
        generatedImagePath: latestNode.currentLocalPath,
        generatedSha256: latestNode.currentSha256,
        attemptNumber: Math.max(1, targetItem.attempts),
      })
    } finally {
      releaseQc()
    }

    const qcFinishedAtMs = Date.now()
    const qcFinishedAtIso = new Date(qcFinishedAtMs).toISOString()
    const qcMs = Math.max(0, qcFinishedAtMs - qcStartedAtMs)
    targetItem.stageTimestamps = {
      ...(targetItem.stageTimestamps ?? {}),
      qcFinishedAt: qcFinishedAtIso,
    }
    sharedFlowStageTimings.patchLatest(runId, 'reference', nextRefId, {
      qcQueueWaitMs,
      qcMs,
      timestamps: { qcStartedAt: qcStartedAtIso, qcFinishedAt: qcFinishedAtIso },
    })
    logger.info('ai_studio.flow_pipeline.qc_timings', {
      runId,
      targetKind: 'reference',
      targetId: nextRefId,
      qcQueueWaitMs,
      qcMs,
      decision: qcOutcome.report.decision,
      overallScore: qcOutcome.report.overallScore,
      evaluatorFailure: Boolean(qcOutcome.report.evaluatorFailure),
    })

    // Falha do AVALIADOR (não da imagem): nunca aprova (fail-closed) e nunca regenera nem consome tentativa.
    if (qcOutcome.report.evaluatorFailure) {
      targetItem.qcEvaluatorFailures = (targetItem.qcEvaluatorFailures ?? 0) + 1
      targetItem.lastQcSummary = qcOutcome.report.summary
      targetItem.lastFailureCategory = 'qc_evaluator_failure'
      targetItem.pipelineStage = 'saved_in_atlas'
      targetItem.updatedAt = qcFinishedAtIso
      if (targetItem.qcEvaluatorFailures <= this.maxQcEvaluatorRetries) {
        const waitMs = this.retryDelayMs('qc_evaluator_failure', targetItem.qcEvaluatorFailures)
        targetItem.status = 'pending'
        targetItem.nextAttemptAt = new Date(Date.now() + waitMs).toISOString()
        targetItem.lastError = `Avaliador de QC indisponível (${qcOutcome.report.rejectionReasons.join('; ')}). Reavaliação automática da mesma imagem em ${Math.round(waitMs / 1000)}s.`
        batch.transientFailuresRecovered = (batch.transientFailuresRecovered ?? 0) + 1
      } else {
        targetItem.status = 'waiting_human_approval'
        targetItem.lastError = `Avaliador de QC indisponível após ${targetItem.qcEvaluatorFailures} tentativas: a imagem não foi avaliada e aguarda revisão humana.`
      }
      pushBatchActivity(batch, {
        refId: nextRefId,
        label: latestNode.label,
        phase: 'qc_reviewing',
        message: targetItem.lastError,
      })
      this.persistAndNotify(batch, latestGraphRec.graph)
      return
    }
    targetItem.qcEvaluatorFailures = 0

    const isGuidedAdvisory = batch.approvalMode === 'guided'

    // Preparar reparo automático de prompt e ingredientes se reprovada (somente no modo autônomo)
    const effectiveCorrectedPrompt =
      !isGuidedAdvisory && qcOutcome.report.decision === 'rejected'
        ? qcOutcome.correctedPrompt && qcOutcome.correctedPrompt.trim().length >= 30
          ? qcOutcome.correctedPrompt.trim()
          : buildFallbackPromptRepair(
            latestNode.plannedPrompt || '',
            qcOutcome.report.rejectionReasons,
          )
        : null
    const shouldApplyPromptRepair =
      !isGuidedAdvisory &&
      qcOutcome.report.decision === 'rejected' &&
      Boolean(effectiveCorrectedPrompt && effectiveCorrectedPrompt !== (latestNode.plannedPrompt || '').trim())

    const needsFacialIngredientReinforcement =
      !isGuidedAdvisory &&
      qcOutcome.report.decision === 'rejected' &&
      (qcOutcome.report.checkedCriteria.some(
        (c) => c.category === 'facial_identity' && c.applicable && !c.passed,
      ) ||
        (qcOutcome.report.recommendedIngredientAdjustments ?? []).some((a) =>
          /rosto|face|facial|identidade/i.test(a),
        ))

    // CRÍTICO (Anti-race-condition): Recarregar o grafo MAIS RECENTE do SQLite dentro da fila serializada
    const { nextGraph, updatedNodeAfterQc, preservedHumanLock } = await withSerializedDbMutation(() => {
      const freshGraphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId) ?? latestGraphRec
      const freshTarget = freshGraphRec.graph.nodes[nextRefId]
      const wasLockedByHumanConcurrently = Boolean(
        freshTarget?.visuallyApprovedByHuman && freshTarget?.lockedByHuman && freshTarget?.status === 'approved',
      )
      const evalRes = recordVisualQcEvaluationInGraph(freshGraphRec.graph, {
        refId: nextRefId,
        report: qcOutcome.report,
        applyAutonomousApproval: !isGuidedAdvisory,
        correctedPrompt: shouldApplyPromptRepair ? effectiveCorrectedPrompt : null,
      })
      aiStudioRepository.saveVisualDependencyGraph({
        ownerUserId,
        projectId: batch.projectId,
        runId,
        graph: evalRes.nextGraph,
        flowProjectId: freshGraphRec.flowProjectId,
        flowProjectTitle: freshGraphRec.flowProjectTitle,
      })
      aiStudioRepository.recordDecisionEvent({
        ownerUserId,
        projectId: batch.projectId,
        runId,
        targetKind: 'reference',
        targetId: nextRefId,
        decision: qcOutcome.report.decision === 'approved' ? 'approved' : 'rejected',
        reason:
          qcOutcome.report.decision === 'approved'
            ? `QC Visual Multimodal (${qcOutcome.report.overallScore}/100) aprovou e travou para produção: ${qcOutcome.report.summary}`
            : `QC Visual Multimodal reprovou (${qcOutcome.report.overallScore}/100): ${qcOutcome.report.rejectionReasons.join(' | ')}`,
        diff: {
          overallScore: qcOutcome.report.overallScore,
          rejectionReasons: qcOutcome.report.rejectionReasons,
          promptRepaired: shouldApplyPromptRepair,
          facialReinforcementEnabled: needsFacialIngredientReinforcement,
          preservedHumanLock: wasLockedByHumanConcurrently,
          lockedForProduction: evalRes.updatedNode.lockedForProduction ?? false,
          approvalSource: evalRes.updatedNode.approvalSource ?? null,
        },
        actor: 'delegated_ai',
      })
      return {
        nextGraph: evalRes.nextGraph,
        updatedNodeAfterQc: evalRes.updatedNode,
        preservedHumanLock: wasLockedByHumanConcurrently,
      }
    })

    targetItem.lastQcScore = qcOutcome.report.overallScore
    targetItem.lastQcSummary = qcOutcome.report.summary
    targetItem.lastQcRejectionReasons = qcOutcome.report.rejectionReasons
    targetItem.updatedAt = new Date().toISOString()

    if (isGuidedAdvisory) {
      targetItem.status = 'waiting_human_approval'
      targetItem.pipelineStage = 'saved_in_atlas'
      batch.currentPhase = 'saved_in_atlas'
      batch.currentStageLabel = `QC consultivo concluído para "${latestNode.label}" (${qcOutcome.report.overallScore}/100) — aguardando aprovação humana.`
      pushBatchActivity(batch, {
        refId: nextRefId,
        label: latestNode.label,
        phase: 'saved_in_atlas',
        message: `QC consultivo paralelo concluído (${qcOutcome.report.overallScore}/100, ${qcOutcome.report.approvalTier ?? qcOutcome.report.decision}) — aguarda decisão humana na UI.`,
      })
      this.persistAndNotify(batch, nextGraph)
      return
    }

    const effectivelyApprovedNow =
      updatedNodeAfterQc.status === 'approved' &&
      (qcOutcome.report.decision === 'approved' || preservedHumanLock)

    if (effectivelyApprovedNow) {
      targetItem.status = 'approved'
      targetItem.pipelineStage = 'approved'
      targetItem.lastError = null
      targetItem.nextAttemptAt = null
      targetItem.useFaceReinforcementOnRetry = false
      const nextQueued = findNextQueuedRef(batch, nextGraph, nextRefId)
      batch.nextRefId = nextQueued?.refId ?? null
      batch.nextRefLabel = nextQueued?.label ?? null
      batch.currentPhase = 'auto_approved'
      batch.currentStageLabel = nextQueued
        ? `Aprovada automaticamente pela IA (${qcOutcome.report.overallScore}/100) · Travada — liberando dependentes e seguindo para "${nextQueued.label}"...`
        : `Aprovada automaticamente pela IA (${qcOutcome.report.overallScore}/100) · Travada — finalizando verificação do lote...`
      pushBatchActivity(batch, {
        refId: nextRefId,
        label: latestNode.label,
        phase: 'auto_approved',
        message: preservedHumanLock
          ? `Aprovação humana preservada (QC IA: ${qcOutcome.report.overallScore}/100) — avançando automaticamente.`
          : `Aprovada automaticamente pela IA (${qcOutcome.report.overallScore}/100) e travada para produção.`,
      })
    } else {
      if (shouldApplyPromptRepair) {
        targetItem.promptRevisedCount += 1
      }
      if (needsFacialIngredientReinforcement) {
        targetItem.useFaceReinforcementOnRetry = true
      }
      const canAutoRetry = targetItem.attempts < targetItem.maxAttempts
      if (canAutoRetry) {
        targetItem.status = 'pending'
        targetItem.pipelineStage = 'rejected'
        const repairNote = needsFacialIngredientReinforcement
          ? 'Prompt e reforço facial ajustados para nova tentativa.'
          : 'Prompt ajustado automaticamente para nova tentativa.'
        targetItem.lastError = `Reprovada na tentativa ${targetItem.attempts} (${qcOutcome.report.rejectionReasons.join('; ')}). ${repairNote}`
        batch.currentPhase = 'retrying_after_rejection'
        batch.currentStageLabel = `Reprovada (${qcOutcome.report.overallScore}/100) — corrigindo e tentando novamente "${latestNode.label}" (${targetItem.attempts + 1}/${targetItem.maxAttempts})...`
        pushBatchActivity(batch, {
          refId: nextRefId,
          label: latestNode.label,
          phase: 'retrying_after_rejection',
          message: `Reprovada (${qcOutcome.report.overallScore}/100) — corrigindo e tentando novamente (${targetItem.attempts + 1}/${targetItem.maxAttempts}).`,
        })
      } else {
        targetItem.status = 'rejected'
        targetItem.pipelineStage = 'rejected'
        targetItem.failureKind = 'qc_rejection'
        targetItem.lastFailureCategory = 'qc_rejection'
        targetItem.lastError = `Reprovada após ${targetItem.attempts} tentativa(s): ${qcOutcome.report.rejectionReasons.join(' | ')}`
        batch.currentPhase = 'retrying_after_rejection'
        batch.currentStageLabel = `QC Visual reprovou "${latestNode.label}" após ${targetItem.attempts} tentativa(s) — seguindo para próximas referências independentes.`
        pushBatchActivity(batch, {
          refId: nextRefId,
          label: latestNode.label,
          phase: 'waiting_human_approval',
          message: `Reprovada após ${targetItem.attempts} tentativa(s) — exigirá revisão humana.`,
        })
      }
    }

    this.addElapsedSlice(batch)
    this.persistAndNotify(batch, nextGraph)
  }

  /** Soma a janela de indisponibilidade contínua do provedor nesta produção (zerada a cada sucesso do lote). */
  private noteInfraOutage(runId: string, waitMs: number): number {
    const now = Date.now()
    const cur = this.infraOutageByRun.get(runId)
    if (!cur || now - cur.lastAtMs > Math.max(15 * 60_000, waitMs * 3)) {
      this.infraOutageByRun.set(runId, { startedAtMs: now, lastAtMs: now })
      return 0
    }
    cur.lastAtMs = now
    return now - cur.startedAtMs
  }
}
