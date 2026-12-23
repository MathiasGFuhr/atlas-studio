/**
 * Fila global persistente multiprojeto do ComfyUI / RunPod (Seções 15 e 16).
 *
 * Permite preparar várias produções enquanto uma renderiza:
 *  - Cada item congela, no momento do enfileiramento, seu contrato de modelo LTX (`ltx-2.3` ou `ltx-2.5`),
 *    workflow, imagem Docker, GPU allowlist, Network Volume, data centers, autorização explícita de custo
 *    e snapshot de cenas prontas (frames aprovados + áudios + prompts).
 *  - Processa todas as performances vocais/instrumentais do primeiro projeto; ao concluir, avança
 *    automaticamente para o próximo projeto elegível.
 *  - Reaproveita a mesma GPU, Pod temporário, modelos e Network Volume quando o próximo projeto elegível
 *    possui a MESMA chave de compatibilidade técnica e autorização financeira válida (estendendo com
 *    segurança o prazo no `RunpodTempPodRegistry` dentro do teto absoluto).
 *  - Nunca mistura configurações de projetos diferentes e nunca faz fallback silencioso entre `ltx-2.3`
 *    e `ltx-2.5`: se o próximo projeto exige configuração incompatível, encerra o Pod atual antes.
 *  - Quando não há projetos elegíveis prontos, encerra o Pod temporário imediatamente (nunca mantém
 *    GPU paga ociosa aguardando referências, frames ou autorizações).
 *  - Preserva integralmente Pods manuais e toda a proteção contra Pods órfãos.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import {
  DEFAULT_COMFY_SCENE_CONCURRENCY,
  clampComfySceneConcurrency,
  createInitialComfySceneBatch,
  recomputeComfySceneBatchCounters,
  type ComfySceneBatchItemState,
  type ComfySceneBatchRecord,
} from '../../../shared/aiStudio/comfySceneBatch'
import { getOfficialLtxDockerImage, type LtxPresetRuntimeId } from '../../../shared/aiStudio/ltx23Provisioning'
import { isComfyBuiltInPreset } from '../../../shared/comfyWorkflows'
import { resolveLipsyncWorkflowProfile } from '../../../shared/aiStudio/lipsyncWorkflowProfiles'
import { resolveProductionLtxPreset } from '../../../shared/aiStudio/ltxVersionCatalog'
import {
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  getRuntimeMinimumVramGib,
  resolveGpuHardwareProfile,
} from '../../../shared/runpodGpuSelection'

export type LipsyncWorkflowPreset = LtxPresetRuntimeId
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { logger } from '../logging/logger'
import {
  defaultComfyLipsyncService,
  type ActiveLipsyncGpuSession,
  type ComfyLipsyncBatchResult,
  type ComfyLipsyncBatchSceneInput,
  type ExecuteLipsyncBatchInput,
} from './ComfyLipsyncExecutionService'
import type { ComfySceneBatchDispatcher } from './ComfySceneBatchDispatcher'
import {
  persistentProductionQueueStore,
  type PersistentQueueItemRecord,
} from './PersistentProductionQueueStore'
import {
  defaultRunpodTempPodRegistry,
  type RunpodTempPodRegistry,
} from './RunpodTempPodRegistry'
import {
  defaultRunpodProductionBindingStore,
  type RunpodProductionBindingRecord,
  type RunpodProductionBindingStore,
} from './RunpodProductionBindingStore'

export interface ComfyProjectLtxSpec {
  workflowPreset: LipsyncWorkflowPreset
  workflowProfileId: string
  dockerImage: string
  models?: string[]
  dependencies?: string[]
  gpuAllowlist: string[]
  useNetworkVolume: boolean
  networkVolumeId: string | null
  dataCenterIds: string[]
  storageRequirementsGb?: number
  allowTemporaryPodCreation: boolean
  terminateTemporaryPodOnFinish: boolean
  authorizedPodIds?: string[]
  preferredPodId?: string
  /** URL do ComfyUI informada pelo usuário ("usar meu ComfyUI"): nenhum Pod é criado, as cenas vão direto para ela. */
  comfyBaseUrl?: string | null
  /** Limite configurável de gerações simultâneas de cenas ComfyUI nesta produção (padrão 3). */
  maxConcurrency?: number
}

export interface ComfyCostAuthorizationRecord {
  authorizationId?: string | null
  confirmedPaidGpuCost: boolean
  confirmedAtIso: string
  estimatedGpuMinutes?: number | null
  estimatedCostUsd?: number | null
  /** Teto financeiro explícito em USD quando configurado pelo usuário (opcional). */
  maxRunpodBudgetUsd?: number | null
  gpuLabel?: string | null
}

/** Distingue a pausa do cancelamento quando a espera da GPU é interrompida. */
const PAUSE_ABORT_REASON = 'atlas:paused_by_user'

export interface ComfyQueuedProjectPayload {
  batchRequestId: string
  ownerUserId: string
  projectId: string
  runId: string
  projectName?: string
  spec: ComfyProjectLtxSpec
  authorization: ComfyCostAuthorizationRecord
  autonomousApproval: boolean
  maxQcRegenerationsPerScene: number
  scenes: ComfyLipsyncBatchSceneInput[]
}

export interface ComfyActiveWorkerSnapshot {
  itemId: string
  runId: string
  projectId: string
  projectName?: string
  batchRequestId: string
  podId: string | null
  gpuType: string | null
  dataCenterId: string | null
  storageMode: string | null
  hourlyPriceUsd: number | null
  workflowPreset: string | null
  compatibilityKey: string | null
  startedAt: string
}

export interface ComfyMultiProjectQueueSnapshot {
  running: boolean
  activeItemId: string | null
  activeRunId: string | null
  activePodId: string | null
  activeCompatibilityKey: string | null
  /** Todos os workers GPU em execução paralela (1 por produção elegível; sem limite artificial). */
  activeWorkers: ComfyActiveWorkerSnapshot[]
  activeWorkerCount: number
  idleReusablePodCount: number
  reusedPodTransitions: number
  pausedRuns: string[]
  items: Array<{
    id: string
    runId: string
    projectId: string
    projectName?: string
    batchRequestId: string
    workflowPreset: string | null
    compatibilityKey: string | null
    priority: number
    status: string
    sceneCount: number
    attempts: number
    lastError: string | null
    blockedReason?: string | null
    createdAt: string
    startedAt: string | null
    finishedAt: string | null
  }>
}

export interface ComfyBatchRunnerLike {
  executeLipsyncBatch(input: ExecuteLipsyncBatchInput): Promise<ComfyLipsyncBatchResult>
  teardownRetainedSession(
    sess: ActiveLipsyncGpuSession,
    opts: { reason: string; terminateTemporaryPod?: boolean },
  ): Promise<{
    stopReport: ComfyLipsyncBatchResult['stopReport']
    tempPodCleanup: ComfyLipsyncBatchResult['tempPodCleanup']
    runpodBillingSnapshot: ComfyLipsyncBatchResult['runpodBillingSnapshot']
  }>
}

export interface ComfyMultiProjectCoordinatorCallbacks {
  onItemStatusChanged?: (item: PersistentQueueItemRecord<ComfyQueuedProjectPayload>, result?: ComfyLipsyncBatchResult | null) => void
  onRunUpdated?: (runId: string, ownerUserId: string, nextState?: string) => void
  onPerformancesFinished?: (runId: string, ownerUserId: string, result: ComfyLipsyncBatchResult) => void
  onComfySceneBatchUpdated?: (batch: ComfySceneBatchRecord, changedItem?: ComfySceneBatchItemState) => void
  /**
   * Barreira por produção (Imagens Primeiro, Vídeos Depois): impede que um item autônomo
   * provisione GPU no RunPod enquanto a produção ainda possui imagens obrigatórias pendentes.
   */
  canProvisionForRun?: (
    runId: string,
    item: PersistentQueueItemRecord<ComfyQueuedProjectPayload>,
  ) => { allowed: boolean; reason?: string }
}

/** Constrói a chave canônica de compatibilidade técnica para decidir se uma GPU/Pod pode ser reaproveitada. */
export function buildComfyCompatibilityKey(spec: ComfyProjectLtxSpec): string {
  const dc = [...new Set(spec.dataCenterIds.map((d) => d.trim().toUpperCase()).filter(Boolean))].sort().join(',')
  const gpus = [...new Set(spec.gpuAllowlist.map((g) => g.trim()).filter(Boolean))].sort().join(',')
  const authPods = [...new Set((spec.authorizedPodIds ?? []).map((p) => p.trim()).filter(Boolean))].sort().join(',')
  return [
    `preset=${spec.workflowPreset}`,
    `profile=${spec.workflowProfileId}`,
    `img=${spec.dockerImage}`,
    `temp=${spec.allowTemporaryPodCreation ? '1' : '0'}`,
    `vol=${spec.useNetworkVolume ? (spec.networkVolumeId || 'auto') : 'none'}`,
    `dc=${dc || 'any'}`,
    `gpu=${gpus || 'default'}`,
    `pod=${spec.preferredPodId || authPods || 'isolated'}`,
    ...(spec.comfyBaseUrl ? [`url=${spec.comfyBaseUrl}`] : []),
  ].join('|')
}

export function normalizeLtxWorkflowPreset(raw: string | null | undefined): LipsyncWorkflowPreset {
  return resolveProductionLtxPreset(raw)
}

/**
 * Avalia se uma sessão GPU ativa (`ActiveLipsyncGpuSession`) pode ser reaproveitada com segurança
 * pelo próximo projeto na fila multiprojeto:
 * - Jamais reaproveita se o Pod ativo ultrapassar o teto absoluto US$ 1,11/h.
 * - Reaproveita com chave de compatibilidade idêntica (validando VRAM quando reportada).
 * - Reaproveita entre `ltx-2.3-hq-a` e `ltx-2.3` (mesma imagem Docker e mesmos 5 modelos) SOMENTE
 *   quando a VRAM real da GPU ativa satisfaz o mínimo obrigatório do próximo preset (ex.: Pod 48 GB
 *   HQ-A reaproveitado por LTX-2.3 Original; Pod 24 GB Original NUNCA reaproveitado por HQ-A).
 * - Jamais mistura `ltx-2.5` legado com `ltx-2.3`.
 */
export function canReuseActiveSessionForSpec(
  session: ActiveLipsyncGpuSession | null,
  carriedSpec: ComfyProjectLtxSpec | null,
  nextSpec: ComfyProjectLtxSpec,
): boolean {
  if (!session?.comfyUrl || !carriedSpec) return false
  const podCost = session.selectedPod?.costPerHr
  if (typeof podCost === 'number' && Number.isFinite(podCost) && podCost > RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR) {
    return false
  }
  const nextPresetNorm = resolveProductionLtxPreset(nextSpec.workflowPreset)
  const activeVram = session.selectedPod?.vramGb
  const activeHardware = resolveGpuHardwareProfile(session.selectedPod?.gpuType, null, activeVram)
  const minVramGibRequired = getRuntimeMinimumVramGib(nextPresetNorm, activeHardware)
  if (typeof activeVram === 'number' && Number.isFinite(activeVram) && activeVram > 0 && activeVram < minVramGibRequired) {
    return false
  }

  if (buildComfyCompatibilityKey(carriedSpec) === buildComfyCompatibilityKey(nextSpec)) {
    return true
  }

  const isApprovedLtx23Preset = (p: string) => isComfyBuiltInPreset(p)
  if (!isApprovedLtx23Preset(carriedSpec.workflowPreset) || !isApprovedLtx23Preset(nextSpec.workflowPreset)) {
    return false
  }
  if (carriedSpec.dockerImage !== nextSpec.dockerImage) return false
  if (carriedSpec.allowTemporaryPodCreation !== nextSpec.allowTemporaryPodCreation) return false
  if ((carriedSpec.preferredPodId ?? null) !== (nextSpec.preferredPodId ?? null)) return false
  const authA = [...new Set(carriedSpec.authorizedPodIds ?? [])].sort().join(',')
  const authB = [...new Set(nextSpec.authorizedPodIds ?? [])].sort().join(',')
  if (authA !== authB) return false
  if (nextSpec.networkVolumeId && carriedSpec.networkVolumeId && nextSpec.networkVolumeId !== carriedSpec.networkVolumeId) {
    return false
  }
  if (nextSpec.gpuAllowlist.length > 0 && session.selectedPod?.gpuType) {
    const activeGpu = session.selectedPod.gpuType.toLowerCase()
    const matches = nextSpec.gpuAllowlist.some((g) => {
      const gl = g.toLowerCase()
      return activeGpu.includes(gl) || gl.includes(activeGpu)
    })
    if (!matches) return false
  }
  // Exige VRAM conhecida e suficiente para cross-preset (nunca rebaixa qualidade nem arrisca OOM)
  if (typeof activeVram !== 'number' || !Number.isFinite(activeVram) || activeVram < minVramGibRequired) {
    return false
  }
  return true
}

type ActiveComfyRunWorker = ComfyActiveWorkerSnapshot & {
  spec: ComfyProjectLtxSpec
  fixedEndpointKey: string | null
  promise: Promise<void>
}

type IdleReusableSessionEntry = {
  session: ActiveLipsyncGpuSession
  spec: ComfyProjectLtxSpec
  compatibilityKey: string
  terminateOnFinish: boolean
  releasedAtMs: number
}

function resolveFixedManualEndpointKey(spec: ComfyProjectLtxSpec): string | null {
  if (spec.allowTemporaryPodCreation) return null
  if (spec.comfyBaseUrl?.trim()) return `url:${spec.comfyBaseUrl.trim()}`
  const authPods = [...new Set((spec.authorizedPodIds ?? []).map((p) => p.trim()).filter(Boolean))].sort().join(',')
  return spec.preferredPodId?.trim() || authPods || 'shared-manual-comfy-endpoint'
}

export class ComfyMultiProjectQueueCoordinator {
  private readonly runner: ComfyBatchRunnerLike
  private readonly tempPodRegistry: RunpodTempPodRegistry
  private readonly bindingStore: RunpodProductionBindingStore
  private readonly callbacks: ComfyMultiProjectCoordinatorCallbacks
  /**
   * Padrão `false` (multi-GPU por produção sem limite artificial): cada produção elegível
   * recebe seu próprio Pod/ComfyUI em paralelo conforme disponibilidade real do RunPod.
   * `true` é usado apenas em testes legados de handoff sequencial em 1 slot único.
   */
  private readonly singlePodHandoffMode: boolean
  /** Teto opcional de Pods/workers simultâneos entre projetos (nulo = sem limite artificial). */
  private readonly maxConcurrentPods: number | null
  private readonly getAutomaticSlotLimit?: () => number
  private readonly pausedRuns = new Set<string>()
  private readonly cancelledRuns = new Set<string>()
  private readonly blockedReasonByItemId = new Map<string, string>()
  private readonly activeDispatchersByRun = new Map<string, ComfySceneBatchDispatcher<ComfyLipsyncBatchSceneInput>>()
  private readonly activeWorkersByRun = new Map<string, ActiveComfyRunWorker>()
  private readonly activeAbortControllersByRun = new Map<string, AbortController>()
  private readonly activeFixedEndpoints = new Set<string>()
  private readonly pendingScenesWhileBootingByRun = new Map<string, ComfyLipsyncBatchSceneInput[]>()
  private readonly idleReusablePool: IdleReusableSessionEntry[] = []
  private readonly drainWaiters: Array<() => void> = []
  private tearingDownIdleCount = 0
  private reusedPodTransitions = 0

  constructor(opts: {
    runner?: ComfyBatchRunnerLike
    tempPodRegistry?: RunpodTempPodRegistry
    bindingStore?: RunpodProductionBindingStore
    callbacks?: ComfyMultiProjectCoordinatorCallbacks
    singlePodHandoffMode?: boolean
    maxConcurrentPods?: number | null
    getAutomaticSlotLimit?: () => number
  } = {}) {
    this.runner = opts.runner ?? defaultComfyLipsyncService
    this.tempPodRegistry = opts.tempPodRegistry ?? defaultRunpodTempPodRegistry
    this.bindingStore = opts.bindingStore ?? defaultRunpodProductionBindingStore
    this.callbacks = opts.callbacks ?? {}
    this.singlePodHandoffMode = Boolean(opts.singlePodHandoffMode)
    this.getAutomaticSlotLimit = opts.getAutomaticSlotLimit
    this.maxConcurrentPods =
      typeof opts.maxConcurrentPods === 'number' && Number.isFinite(opts.maxConcurrentPods) && opts.maxConcurrentPods >= 1
        ? Math.floor(opts.maxConcurrentPods)
        : null
  }

  private findAlreadyCompletedSceneAsset(
    runId: string,
    ownerUserId: string,
    sceneNumber: number,
  ): { assetId: string; localPath: string } | null {
    try {
      const assets = aiStudioRepository
        .listSceneAssetsByRun(runId, ownerUserId)
        .filter(
          (a) =>
            a.sceneNumber === sceneNumber &&
            a.assetRole === 'lipsync_video' &&
            a.approvalStatus !== 'rejected' &&
            Boolean(a.localPath) &&
            fs.existsSync(a.localPath),
        )
        .sort(
          (a, b) =>
            Number(b.approvalStatus === 'approved') - Number(a.approvalStatus === 'approved') ||
            b.version - a.version,
        )
      const hit = assets[0]
      return hit ? { assetId: hit.id, localPath: hit.localPath } : null
    } catch {
      return null
    }
  }

  private persistSceneBatchSafe(
    batch: ComfySceneBatchRecord,
    changedItem?: ComfySceneBatchItemState,
  ): void {
    try {
      aiStudioRepository.saveComfySceneBatch(batch)
    } catch {
      /* testes sem tabela ou DB desmontado */
    }
    try {
      this.callbacks.onComfySceneBatchUpdated?.(batch, changedItem)
    } catch {
      /* listener isolado */
    }
  }

  /** Indica se um lote ComfyUI desta produção está efetivamente ativo em memória agora. */
  isBatchActiveInMemory(runId: string, batchId?: string | null): boolean {
    if (this.activeDispatchersByRun.has(runId)) {
      if (!batchId) return true
      return this.activeDispatchersByRun.get(runId)?.getSnapshot().batchId === batchId
    }
    const worker = this.activeWorkersByRun.get(runId)
    if (worker) {
      if (!batchId) return true
      return worker.itemId === batchId
    }
    return false
  }

  /** Retorna o snapshot em memória do despachante ativo desta produção, se existir. */
  getLiveSceneBatch(runId: string): ComfySceneBatchRecord | null {
    return this.activeDispatchersByRun.get(runId)?.getSnapshot() ?? null
  }

  /**
   * Enfileira uma produção preparada na fila global persistente ComfyUI/RunPod.
   * - Garante idempotência e deduplicação por produção: cliques repetidos enquanto o lote está
   *   em execução ou na fila nunca duplicam cenas já em curso, na fila ou concluídas.
   * - Cenas que já possuem vídeo final salvo em disco são consideradas concluídas e nunca regeradas.
   * - Preserva a concorrência controlada configurável por produção (padrão = 3 cenas simultâneas).
   */
  enqueueProjectBatch(input: {
    id?: string
    batchRequestId?: string
    ownerUserId: string
    projectId: string
    runId: string
    projectName?: string
    workflowPreset: LipsyncWorkflowPreset
    gpuAllowlist?: string[]
    useNetworkVolume?: boolean
    networkVolumeId?: string | null
    dataCenterIds?: string[]
    allowTemporaryPodCreation?: boolean
    terminateTemporaryPodOnFinish?: boolean
    authorizedPodIds?: string[]
    preferredPodId?: string
    comfyBaseUrl?: string | null
    storageRequirementsGb?: number
    models?: string[]
    dependencies?: string[]
    authorization: ComfyCostAuthorizationRecord
    autonomousApproval?: boolean
    maxQcRegenerationsPerScene?: number
    maxConcurrency?: number
    priority?: number
    scenes: ComfyLipsyncBatchSceneInput[]
  }): PersistentQueueItemRecord<ComfyQueuedProjectPayload> {
    if (input.allowTemporaryPodCreation && input.authorization.confirmedPaidGpuCost !== true) {
      throw new Error(
        'PAID_GPU_AUTHORIZATION_REQUIRED: autorização explícita de custo de GPU é obrigatória antes de enfileirar criação de Pod temporário.',
      )
    }
    if (!input.scenes.length) {
      throw new Error('COMFY_QUEUE_EMPTY_SCENES: nenhuma cena preparada para enfileirar no ComfyUI.')
    }

    // Deduplica cenas na própria chamada preservando ordem estável
    const seenInRequest = new Set<number>()
    const dedupedScenes: ComfyLipsyncBatchSceneInput[] = []
    for (const sc of input.scenes) {
      if (seenInRequest.has(sc.sceneNumber)) continue
      seenInRequest.add(sc.sceneNumber)
      dedupedScenes.push(sc)
    }

    this.cancelledRuns.delete(input.runId)

    const maxConcurrency = clampComfySceneConcurrency(input.maxConcurrency)
    const normalizedBatchPreset = normalizeLtxWorkflowPreset(input.workflowPreset)
    const profile = resolveLipsyncWorkflowProfile({ preset: input.workflowPreset })
    const spec: ComfyProjectLtxSpec = {
      workflowPreset: input.workflowPreset,
      workflowProfileId: profile.profileId,
      dockerImage: getOfficialLtxDockerImage(input.workflowPreset),
      models: input.models,
      dependencies: input.dependencies,
      gpuAllowlist: [...(input.gpuAllowlist ?? [])],
      useNetworkVolume: input.useNetworkVolume === true,
      networkVolumeId: input.networkVolumeId?.trim() || null,
      dataCenterIds: [...(input.dataCenterIds ?? [])],
      storageRequirementsGb: input.storageRequirementsGb,
      allowTemporaryPodCreation: input.allowTemporaryPodCreation === true,
      terminateTemporaryPodOnFinish: input.terminateTemporaryPodOnFinish !== false,
      authorizedPodIds: input.authorizedPodIds,
      preferredPodId: input.preferredPodId,
      comfyBaseUrl: input.comfyBaseUrl?.trim() || null,
      maxConcurrency,
    }
    const compatibilityKey = buildComfyCompatibilityKey(spec)

    // 1. Idempotência sobre lote ATIVO em execução para a mesma produção:
    //    nunca cria lote nem Pod duplicado; anexa apenas cenas verdadeiramente novas no despachante ativo
    //    (ou no buffer de boot caso o Pod desta produção ainda esteja provisionando).
    const activeWorker = this.activeWorkersByRun.get(input.runId) ?? null
    const activeDispatcher = this.activeDispatchersByRun.get(input.runId)
    if (activeDispatcher && activeDispatcher.isRunning()) {
      const appended = activeDispatcher.appendScenes(dedupedScenes)
      const runningItem =
        (activeWorker
          ? persistentProductionQueueStore.getItem<ComfyQueuedProjectPayload>(activeWorker.itemId)
          : null) ??
        persistentProductionQueueStore.listItems<ComfyQueuedProjectPayload>({
          queueKind: 'comfy_lipsync',
          runId: input.runId,
          statuses: ['running'],
          limit: 1,
        })[0] ??
        null
      if (runningItem) {
        if (appended.addedSceneNumbers.length > 0) {
          const addedSet = new Set(appended.addedSceneNumbers)
          const existingNums = new Set(runningItem.payload.scenes.map((s) => s.sceneNumber))
          const newPayloadScenes = [
            ...runningItem.payload.scenes,
            ...dedupedScenes.filter((s) => addedSet.has(s.sceneNumber) && !existingNums.has(s.sceneNumber)),
          ]
          const updatedRunning = persistentProductionQueueStore.updateItem(runningItem.id, {
            payload: { ...runningItem.payload, scenes: newPayloadScenes } as unknown as Record<string, unknown>,
          }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null
          if (updatedRunning) return updatedRunning
        }
        return runningItem
      }
    } else if (activeWorker) {
      const runningItem = persistentProductionQueueStore.getItem<ComfyQueuedProjectPayload>(activeWorker.itemId)
      if (runningItem && runningItem.status === 'running') {
        const existingNums = new Set(runningItem.payload.scenes.map((s) => s.sceneNumber))
        const genuinelyNew = dedupedScenes.filter(
          (s) => !existingNums.has(s.sceneNumber) && !this.findAlreadyCompletedSceneAsset(input.runId, input.ownerUserId, s.sceneNumber),
        )
        if (genuinelyNew.length > 0) {
          const pending = this.pendingScenesWhileBootingByRun.get(input.runId) ?? []
          for (const sc of genuinelyNew) {
            if (!pending.some((p) => p.sceneNumber === sc.sceneNumber)) pending.push(sc)
          }
          this.pendingScenesWhileBootingByRun.set(input.runId, pending)
          const updatedRunning = persistentProductionQueueStore.updateItem(runningItem.id, {
            payload: {
              ...runningItem.payload,
              scenes: [...runningItem.payload.scenes, ...genuinelyNew],
            } as unknown as Record<string, unknown>,
          }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null
          if (updatedRunning) return updatedRunning
        }
        return runningItem
      }
    }

    // 2. Idempotência sobre lote já NA FILA ou PAUSADO para a mesma produção e especificação compatível:
    //    mescla apenas cenas novas (preservando ordem estável) sem criar entrada duplicada.
    const existingPending = persistentProductionQueueStore
      .listItems<ComfyQueuedProjectPayload>({
        queueKind: 'comfy_lipsync',
        runId: input.runId,
        statuses: ['queued', 'paused', 'waiting_retry'],
      })
      .find((it) => it.compatibilityKey === compatibilityKey)

    if (existingPending) {
      const existingNums = new Set(existingPending.payload.scenes.map((s) => s.sceneNumber))
      const toAppend = dedupedScenes.filter(
        (s) =>
          !existingNums.has(s.sceneNumber) &&
          !this.findAlreadyCompletedSceneAsset(input.runId, input.ownerUserId, s.sceneNumber),
      )
      let currentRec = existingPending
      if (toAppend.length > 0) {
        const mergedScenes = [...existingPending.payload.scenes, ...toAppend]
        const updated = persistentProductionQueueStore.updateItem(existingPending.id, {
          payload: { ...existingPending.payload, scenes: mergedScenes } as unknown as Record<string, unknown>,
        }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null
        if (updated) currentRec = updated

        try {
          const existingBatch = aiStudioRepository.getComfySceneBatch(existingPending.id)
          if (existingBatch) {
            const now = new Date().toISOString()
            for (const sc of toAppend) {
              const key = String(sc.sceneNumber)
              if (existingBatch.items[key]) continue
              const isPausedBatch = existingPending.status === 'paused' || this.pausedRuns.has(input.runId)
              existingBatch.orderedSceneNumbers.push(sc.sceneNumber)
              existingBatch.items[key] = {
                sceneNumber: sc.sceneNumber,
                sceneId: sc.sceneId,
                requestId: sc.requestId,
                orderIndex: existingBatch.orderedSceneNumbers.length - 1,
                state: isPausedBatch ? 'paused' : 'queued',
                progressPercent: null,
                stageLabel: isPausedBatch ? 'Pausada pelo usuário' : 'Na fila do ComfyUI',
                providerJobId: null,
                assetId: null,
                localPath: null,
                attempts: 0,
                errorCode: null,
                errorMessage: null,
                queuedAt: now,
                startedAt: null,
                generatingStartedAt: null,
                importingStartedAt: null,
                completedAt: null,
                updatedAt: now,
              }
            }
            recomputeComfySceneBatchCounters(existingBatch)
            this.persistSceneBatchSafe(existingBatch)
          }
        } catch {
          /* DB isolado */
        }
      }
      if (currentRec.status === 'queued' && !this.pausedRuns.has(input.runId)) {
        void this.drain()
      }
      return currentRec
    }

    // 3. Revalidação de cenas já concluídas em disco: se TODAS já têm vídeo final salvo,
    //    nunca reenfileira nem dispara GPU; persiste estado `completed` de forma idempotente.
    const completedOnDiskByScene = new Map<number, { assetId: string; localPath: string }>()
    for (const sc of dedupedScenes) {
      const done = this.findAlreadyCompletedSceneAsset(input.runId, input.ownerUserId, sc.sceneNumber)
      if (done) completedOnDiskByScene.set(sc.sceneNumber, done)
    }

    const id = input.id ?? crypto.randomUUID()
    const batchRequestId = input.batchRequestId ?? `comfy-mp-${Date.now()}-${id.slice(0, 6)}`
    const payload: ComfyQueuedProjectPayload = {
      batchRequestId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      projectName: input.projectName,
      spec,
      authorization: input.authorization,
      autonomousApproval: Boolean(input.autonomousApproval),
      maxQcRegenerationsPerScene: Math.max(0, Math.floor(input.maxQcRegenerationsPerScene ?? 1)),
      scenes: dedupedScenes,
    }

    if (completedOnDiskByScene.size === dedupedScenes.length) {
      const now = new Date().toISOString()
      const doneBatch = createInitialComfySceneBatch({
        batchId: id,
        batchRequestId,
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        workflowPreset: normalizedBatchPreset,
        maxConcurrency,
        status: 'completed',
        scenes: dedupedScenes.map((sc) => ({
          sceneNumber: sc.sceneNumber,
          sceneId: sc.sceneId,
          requestId: sc.requestId,
          alreadyCompletedAsset: completedOnDiskByScene.get(sc.sceneNumber) ?? null,
        })),
      })
      doneBatch.finishedAt = now
      this.persistSceneBatchSafe(doneBatch)
      return {
        id,
        queueKind: 'comfy_lipsync',
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        jobId: id,
        requestId: batchRequestId,
        targetKey: `${input.runId}:comfy_batch:${batchRequestId}`,
        priority: input.priority ?? 100,
        status: 'completed',
        workflowPreset: input.workflowPreset,
        compatibilityKey,
        attempts: 0,
        maxAttempts: 2,
        nextAttemptAt: null,
        lastError: null,
        payload,
        result: {
          status: 'ok',
          completedCount: dedupedScenes.length,
          failedCount: 0,
          totalRequested: dedupedScenes.length,
          skippedAllAlreadyCompleted: true,
        },
        createdAt: now,
        updatedAt: now,
        startedAt: now,
        finishedAt: now,
      }
    }

    const initialQueueStatus = this.pausedRuns.has(input.runId) ? 'paused' : 'queued'
    const rec = persistentProductionQueueStore.enqueueItem<ComfyQueuedProjectPayload>({
      id,
      queueKind: 'comfy_lipsync',
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      jobId: id,
      requestId: batchRequestId,
      targetKey: `${input.runId}:comfy_batch:${batchRequestId}`,
      priority: input.priority ?? 100,
      status: initialQueueStatus,
      workflowPreset: input.workflowPreset,
      compatibilityKey,
      maxAttempts: 2,
      payload,
    })

    // Persiste imediatamente os estados iniciais das cenas (`queued`/`paused`/`completed`) antes mesmo da drenagem
    const initialBatch = createInitialComfySceneBatch({
      batchId: rec.id,
      batchRequestId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      workflowPreset: normalizedBatchPreset,
      maxConcurrency,
      status: initialQueueStatus === 'paused' ? 'paused' : 'queued',
      scenes: dedupedScenes.map((sc) => ({
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        requestId: sc.requestId,
        alreadyCompletedAsset: completedOnDiskByScene.get(sc.sceneNumber) ?? null,
      })),
    })
    this.persistSceneBatchSafe(initialBatch)

    logger.info('ai_studio.comfy_multiproject.enqueued', {
      itemId: rec.id,
      runId: rec.runId,
      projectId: rec.projectId,
      workflowPreset: input.workflowPreset,
      compatibilityKey,
      scenes: dedupedScenes.length,
      maxConcurrency,
      priority: rec.priority,
    })
    this.callbacks.onItemStatusChanged?.(rec, null)
    void this.drain()
    return rec
  }

  private getPersistedRunGuardState(runId: string): 'terminal' | 'paused' | 'active' | 'unknown' {
    try {
      const run = aiStudioRepository.getRun(runId)
      if (!run) return 'unknown'
      if (
        run.status === 'completed' ||
        run.status === 'cancelled' ||
        run.productionState === 'exported' ||
        run.lastCheckpointStep === 'manually_finalized' ||
        run.lastCheckpointStep === 'cancelled_by_user'
      ) {
        return 'terminal'
      }
      if (
        run.status === 'paused' ||
        run.productionState === 'paused' ||
        run.lastCheckpointStep === 'paused_by_user'
      ) {
        return 'paused'
      }
      return 'active'
    } catch {
      return 'unknown'
    }
  }

  /** Restaura itens interrompidos e associações persistidas Produção ↔ Pod após reinicialização do Atlas. */
  recoverOnBoot(opts: { autoStart?: boolean } = {}): PersistentQueueItemRecord<ComfyQueuedProjectPayload>[] {
    // 1. Higiene obrigatória ANTES da recuperação: produções já finalizadas/canceladas nunca podem
    //    ressuscitar GPUs no boot; produções pausadas pelo usuário permanecem pausadas até retomada explícita.
    const preBootItems = persistentProductionQueueStore.listItems<ComfyQueuedProjectPayload>({
      queueKind: 'comfy_lipsync',
      statuses: ['running', 'queued', 'waiting_retry', 'paused'],
      limit: 200,
    })
    for (const item of preBootItems) {
      const guard = this.getPersistedRunGuardState(item.runId)
      if (guard === 'terminal' || this.cancelledRuns.has(item.runId)) {
        this.cancelledRuns.add(item.runId)
        this.pausedRuns.delete(item.runId)
        this.cancelItem(item.id, 'Produção já finalizada ou cancelada (higienizado no boot).')
        try {
          this.bindingStore.markTerminated(item.runId, {
            finalState: 'completed',
            detail: 'Produção já finalizada ou cancelada na recuperação de boot.',
          })
        } catch {
          /* DB isolado */
        }
        continue
      }
      if (guard === 'paused' || this.pausedRuns.has(item.runId)) {
        this.pausedRuns.add(item.runId)
        const pausedRec = persistentProductionQueueStore.updateItem(item.id, {
          status: 'paused',
          finishedAt: null,
        }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null
        if (pausedRec) this.callbacks.onItemStatusChanged?.(pausedRec, null)
        try {
          const batch = aiStudioRepository.getComfySceneBatch(item.id)
          if (batch && batch.status !== 'completed' && batch.status !== 'cancelled') {
            const now = new Date().toISOString()
            for (const num of batch.orderedSceneNumbers) {
              const sc = batch.items[String(num)]
              if (
                sc &&
                (sc.state === 'queued' || sc.state === 'preparing' || sc.state === 'generating' || sc.state === 'importing')
              ) {
                sc.state = 'paused'
                sc.progressPercent = null
                sc.stageLabel = 'Pausada pelo usuário'
                sc.updatedAt = now
              }
            }
            batch.status = 'paused'
            batch.pausedAt = batch.pausedAt ?? now
            recomputeComfySceneBatchCounters(batch)
            this.persistSceneBatchSafe(batch)
          }
        } catch {
          /* DB isolado */
        }
      }
    }

    const recovered = persistentProductionQueueStore.recoverRunningItemsOnBoot('comfy_lipsync') as unknown as Array<
      PersistentQueueItemRecord<ComfyQueuedProjectPayload>
    >
    for (const item of recovered) {
      try {
        const batch = aiStudioRepository.getComfySceneBatch(item.id)
        if (batch) {
          const now = new Date().toISOString()
          for (const num of batch.orderedSceneNumbers) {
            const sc = batch.items[String(num)]
            if (!sc) continue
            const doneOnDisk = this.findAlreadyCompletedSceneAsset(item.runId, item.ownerUserId, num)
            if (doneOnDisk) {
              sc.state = 'completed'
              sc.progressPercent = 100
              sc.assetId = doneOnDisk.assetId
              sc.localPath = doneOnDisk.localPath
              sc.stageLabel = 'Vídeo já salvo no Atlas'
              sc.completedAt = sc.completedAt ?? now
              sc.updatedAt = now
            } else if (sc.state === 'preparing' || sc.state === 'generating' || sc.state === 'importing') {
              sc.state = 'queued'
              sc.progressPercent = null
              sc.stageLabel = 'Restaurada na fila após reinicialização'
              sc.updatedAt = now
            }
          }
          batch.status = 'queued'
          recomputeComfySceneBatchCounters(batch)
          this.persistSceneBatchSafe(batch)
        }
      } catch {
        /* DB isolado */
      }
    }
    // Restaura todas as associações persistidas Produção ↔ Pod para reconciliação limpa no boot (Seção 10 / Cenário H)
    this.recoverPersistedBindingsOnBoot()
    if (opts.autoStart !== false) {
      const queued = this.listEligibleQueuedItems()
      if (queued.length > 0) void this.drain()
    }
    return recovered
  }

  /**
   * Recupera todas as associações persistidas entre produções e Pods após reinicialização do Atlas,
   * preservando o vínculo `runId ↔ podId` para reconciliação e respeitando pausas/cancelamentos explícitos.
   */
  recoverPersistedBindingsOnBoot(): RunpodProductionBindingRecord[] {
    const restored: RunpodProductionBindingRecord[] = []
    try {
      const bindings = this.bindingStore.listActiveBindings()
      for (const binding of bindings) {
        const guard = this.getPersistedRunGuardState(binding.runId)
        if (guard === 'terminal' || this.cancelledRuns.has(binding.runId)) {
          this.cancelledRuns.add(binding.runId)
          this.bindingStore.markTerminated(binding.runId, {
            finalState: 'completed',
            detail: 'Produção já finalizada ou cancelada na recuperação de boot.',
          })
          continue
        }
        if (guard === 'paused' || this.pausedRuns.has(binding.runId)) {
          this.pausedRuns.add(binding.runId)
          continue
        }
        // Libera eventual trava de provisionamento antiga de processo anterior, mantendo `podId` para reconciliação
        const updated =
          this.bindingStore.upsertBinding({
            runId: binding.runId,
            environmentState: binding.podId ? 'recovering' : 'waiting_gpu',
            preparationPhase: 'evaluating_catalog',
            preparationMessage: binding.podId
              ? `Associação com Pod ${binding.podName ?? binding.podId} recuperada após reinicialização — reconciliando.`
              : 'Produção recuperada após reinicialização — aguardando provisionamento.',
            provisioningAttemptToken: null,
          }) ?? binding
        restored.push(updated)
      }
    } catch {
      /* DB isolado */
    }
    return restored
  }

  listPersistedProductionBindings(): RunpodProductionBindingRecord[] {
    try {
      return this.bindingStore.listActiveBindings()
    } catch {
      return []
    }
  }

  isRunning(): boolean {
    return this.activeWorkersByRun.size > 0 || this.tearingDownIdleCount > 0
  }

  /** Aciona a drenagem da fila para itens que acabaram de ter sua barreira de imagens satisfeita. */
  triggerDrain(): void {
    if (this.listEligibleQueuedItems().length > 0) {
      void this.drain()
    }
  }

  hasPendingOrRunningForRun(runId: string): boolean {
    if (this.activeWorkersByRun.has(runId) || this.activeDispatchersByRun.has(runId)) return true
    return (
      persistentProductionQueueStore.listItems({
        queueKind: 'comfy_lipsync',
        runId,
        statuses: ['queued', 'running', 'waiting_retry'],
      }).length > 0
    )
  }

  setPriority(itemId: string, priority: number): PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null {
    const updated = persistentProductionQueueStore.updateItem(itemId, { priority }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null
    if (updated) this.callbacks.onItemStatusChanged?.(updated, null)
    return updated
  }

  pauseRun(runId: string): number {
    this.pausedRuns.add(runId)
    const activeDisp = this.activeDispatchersByRun.get(runId)
    if (activeDisp) {
      activeDisp.pause()
    }
    // Se a produção ainda está em boot/provisionamento de GPU (sem cena efetivamente renderizando),
    // aborta imediatamente a espera de Pod/provisioning para não manter GPU faturando em pausa.
    const activeWorker = this.activeWorkersByRun.get(runId)
    if (activeWorker) {
      const batch = (() => {
        try {
          return aiStudioRepository.getComfySceneBatch(activeWorker.itemId)
        } catch {
          return null
        }
      })()
      const hasRenderingOrImporting = batch
        ? batch.orderedSceneNumbers.some((n) => {
            const st = batch.items[String(n)]?.state
            return st === 'generating' || st === 'importing'
          })
        : false
      if (!hasRenderingOrImporting) {
        this.activeAbortControllersByRun.get(runId)?.abort(PAUSE_ABORT_REASON)
      }
    }
    const pauseStatuses: Array<'queued' | 'waiting_retry' | 'running'> = this.activeWorkersByRun.has(runId)
      ? ['queued', 'waiting_retry']
      : ['queued', 'waiting_retry', 'running']
    const queued = persistentProductionQueueStore.listItems<ComfyQueuedProjectPayload>({
      queueKind: 'comfy_lipsync',
      runId,
      statuses: pauseStatuses,
    })
    for (const item of queued) {
      const u = persistentProductionQueueStore.updateItem(item.id, { status: 'paused' }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null
      if (u) this.callbacks.onItemStatusChanged?.(u, null)
    }
    if (!activeDisp) {
      try {
        const latestBatch = aiStudioRepository.getLatestComfySceneBatchByRun(runId)
        if (latestBatch && (latestBatch.status === 'queued' || latestBatch.status === 'running')) {
          const now = new Date().toISOString()
          for (const num of latestBatch.orderedSceneNumbers) {
            const sc = latestBatch.items[String(num)]
            if (sc && sc.state === 'queued') {
              sc.state = 'paused'
              sc.stageLabel = 'Pausada pelo usuário'
              sc.updatedAt = now
            }
          }
          latestBatch.status = 'paused'
          latestBatch.pausedAt = now
          recomputeComfySceneBatchCounters(latestBatch)
          this.persistSceneBatchSafe(latestBatch)
        }
      } catch {
        /* DB isolado */
      }
    }
    return queued.length + (activeDisp ? 1 : 0)
  }

  resumeRun(runId: string): number {
    this.pausedRuns.delete(runId)
    this.cancelledRuns.delete(runId)
    const activeDisp = this.activeDispatchersByRun.get(runId)
    if (activeDisp) {
      activeDisp.resume()
    }
    const paused = persistentProductionQueueStore.listItems<ComfyQueuedProjectPayload>({
      queueKind: 'comfy_lipsync',
      runId,
      statuses: ['paused'],
    })
    for (const item of paused) {
      const u = persistentProductionQueueStore.updateItem(item.id, {
        status: 'queued',
        finishedAt: null,
      }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null
      if (u) this.callbacks.onItemStatusChanged?.(u, null)
    }
    if (!activeDisp) {
      try {
        const latestBatch = aiStudioRepository.getLatestComfySceneBatchByRun(runId)
        if (latestBatch && latestBatch.status === 'paused') {
          const now = new Date().toISOString()
          for (const num of latestBatch.orderedSceneNumbers) {
            const sc = latestBatch.items[String(num)]
            if (sc && sc.state === 'paused') {
              sc.state = 'queued'
              sc.stageLabel = 'Na fila do ComfyUI'
              sc.updatedAt = now
            }
          }
          latestBatch.status = 'queued'
          latestBatch.pausedAt = null
          recomputeComfySceneBatchCounters(latestBatch)
          this.persistSceneBatchSafe(latestBatch)
        }
      } catch {
        /* DB isolado */
      }
    }
    if (paused.length > 0 || this.listEligibleQueuedItems().length > 0) {
      void this.drain()
    }
    return paused.length + (activeDisp ? 1 : 0)
  }

  cancelItem(itemId: string, reason?: string): boolean {
    const item = persistentProductionQueueStore.getItem<ComfyQueuedProjectPayload>(itemId)
    if (!item || item.queueKind !== 'comfy_lipsync') return false
    if (item.status === 'completed' || item.status === 'cancelled') return false
    const now = new Date().toISOString()
    const u = persistentProductionQueueStore.updateItem(itemId, {
      status: 'cancelled',
      finishedAt: now,
      lastError: reason ?? 'Cancelado pelo usuário.',
    }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null
    if (u) this.callbacks.onItemStatusChanged?.(u, null)
    try {
      const batch = aiStudioRepository.getComfySceneBatch(itemId)
      if (batch && batch.status !== 'completed' && batch.status !== 'cancelled') {
        const hasLiveDispatcher = this.activeDispatchersByRun.has(item.runId)
        for (const num of batch.orderedSceneNumbers) {
          const sc = batch.items[String(num)]
          if (!sc) continue
          if (
            sc.state === 'queued' ||
            sc.state === 'paused' ||
            (!hasLiveDispatcher &&
              (sc.state === 'preparing' || sc.state === 'generating' || sc.state === 'importing'))
          ) {
            sc.state = 'cancelled'
            sc.progressPercent = null
            sc.stageLabel = reason ?? 'Cancelada pelo usuário'
            sc.updatedAt = now
          }
        }
        recomputeComfySceneBatchCounters(batch)
        if (!hasLiveDispatcher || (batch.activeGeneratingCount === 0 && batch.importingCount === 0)) {
          batch.status = 'cancelled'
          batch.finishedAt = now
        }
        this.persistSceneBatchSafe(batch)
      }
    } catch {
      /* DB isolado */
    }
    return true
  }

  cancelRun(
    runId: string,
    opts?: { reason?: string; abortInFlightProvisioning?: boolean },
  ): number {
    this.pausedRuns.delete(runId)
    this.cancelledRuns.add(runId)
    if (opts?.abortInFlightProvisioning !== false) {
      this.activeAbortControllersByRun.get(runId)?.abort()
    }
    const activeDisp = this.activeDispatchersByRun.get(runId)
    if (activeDisp) {
      activeDisp.cancelPending()
    }
    const items = persistentProductionQueueStore.listItems<ComfyQueuedProjectPayload>({
      queueKind: 'comfy_lipsync',
      runId,
      statuses: ['queued', 'paused', 'waiting_retry', 'running'],
    })
    let n = 0
    for (const it of items) {
      if (this.cancelItem(it.id, opts?.reason)) n += 1
    }
    if (!this.activeWorkersByRun.has(runId)) {
      try {
        this.bindingStore.markTerminated(runId, {
          finalState: 'terminated',
          detail: opts?.reason ?? 'Produção cancelada pelo usuário.',
        })
      } catch {
        /* DB isolado */
      }
    }
    return n + (activeDisp && n === 0 ? 1 : 0)
  }

  getSnapshot(): ComfyMultiProjectQueueSnapshot {
    const items = persistentProductionQueueStore.listItems<ComfyQueuedProjectPayload>({
      queueKind: 'comfy_lipsync',
      limit: 100,
    })
    const activeWorkers: ComfyActiveWorkerSnapshot[] = [...this.activeWorkersByRun.values()].map(
      ({ spec: _spec, fixedEndpointKey: _fk, promise: _p, ...clean }) => clean,
    )
    const primary = activeWorkers[0] ?? null
    return {
      running: this.isRunning(),
      activeItemId: primary?.itemId ?? null,
      activeRunId: primary?.runId ?? null,
      activePodId: primary?.podId ?? null,
      activeCompatibilityKey: primary?.compatibilityKey ?? null,
      activeWorkers,
      activeWorkerCount: activeWorkers.length,
      idleReusablePodCount: this.idleReusablePool.length,
      reusedPodTransitions: this.reusedPodTransitions,
      pausedRuns: [...this.pausedRuns],
      items: items.map((it) => ({
        id: it.id,
        runId: it.runId,
        projectId: it.projectId,
        projectName: it.payload.projectName,
        batchRequestId: it.payload.batchRequestId,
        workflowPreset: it.workflowPreset,
        compatibilityKey: it.compatibilityKey,
        priority: it.priority,
        status: it.status,
        sceneCount: it.payload.scenes?.length ?? 0,
        attempts: it.attempts,
        lastError: it.lastError,
        blockedReason: it.status === 'queued' ? (this.blockedReasonByItemId.get(it.id) ?? null) : null,
        createdAt: it.createdAt,
        startedAt: it.startedAt,
        finishedAt: it.finishedAt,
      })),
    }
  }

  private listEligibleQueuedItems(excludeId?: string): Array<PersistentQueueItemRecord<ComfyQueuedProjectPayload>> {
    const all = persistentProductionQueueStore.listItems<ComfyQueuedProjectPayload>({
      queueKind: 'comfy_lipsync',
      statuses: ['queued'],
      limit: 200,
    })
    return all.filter((it) => {
      if (excludeId && it.id === excludeId) return false
      if (this.pausedRuns.has(it.runId)) {
        this.blockedReasonByItemId.set(it.id, 'Produção pausada pelo usuário.')
        return false
      }
      if (this.cancelledRuns.has(it.runId)) {
        this.blockedReasonByItemId.set(it.id, 'Produção cancelada.')
        return false
      }
      const guard = this.getPersistedRunGuardState(it.runId)
      if (guard === 'terminal' || guard === 'paused') {
        this.blockedReasonByItemId.set(
          it.id,
          guard === 'paused' ? 'Produção pausada no estado persistido.' : 'Produção já finalizada ou cancelada.',
        )
        return false
      }
      if (this.activeWorkersByRun.has(it.runId)) return false
      if (it.payload.spec?.allowTemporaryPodCreation && it.payload.authorization?.confirmedPaidGpuCost !== true) {
        this.blockedReasonByItemId.set(it.id, 'Aguardando confirmação explícita de custo de GPU paga.')
        return false
      }
      if (this.callbacks.canProvisionForRun) {
        try {
          const gate = this.callbacks.canProvisionForRun(it.runId, it)
          if (!gate || !gate.allowed) {
            this.blockedReasonByItemId.set(
              it.id,
              gate?.reason || 'Bloqueado pelo gate de provisionamento/barreira de imagens.',
            )
            return false
          }
        } catch (err) {
          // Fail-closed: erro ao avaliar barreira de imagens/provisionamento bloqueia este item
          // (outras produções elegíveis seguem sendo avaliadas independentemente).
          logger.warn('ai_studio.comfy_multiproject.can_provision_gate_error_fail_closed', {
            itemId: it.id,
            runId: it.runId,
            error: err instanceof Error ? err.message : String(err),
          })
          this.blockedReasonByItemId.set(
            it.id,
            `Erro ao avaliar gate de provisionamento (fail-closed): ${err instanceof Error ? err.message : String(err)}`,
          )
          return false
        }
      }
      this.blockedReasonByItemId.delete(it.id)
      return Array.isArray(it.payload.scenes) && it.payload.scenes.length > 0
    })
  }

  /**
   * Escolhe o próximo projeto elegível: respeita prioridade primeiro; entre itens de mesma prioridade,
   * prefere um compatível com um Pod ocioso pronto para reaproveitamento imediato.
   */
  private pickNextItem(
    activeCompatKey: string | null,
    excludeId?: string,
    activeSession?: ActiveLipsyncGpuSession | null,
    activeSpec?: ComfyProjectLtxSpec | null,
    filter?: (item: PersistentQueueItemRecord<ComfyQueuedProjectPayload>) => boolean,
  ): PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null {
    const eligible = this.listEligibleQueuedItems(excludeId).filter((it) => {
      const fixedKey = resolveFixedManualEndpointKey(it.payload.spec)
      return (!filter || filter(it)) && (!fixedKey || !this.activeFixedEndpoints.has(fixedKey))
    })
    if (eligible.length === 0) return null
    if (activeCompatKey || (activeSession && activeSpec)) {
      const topPriority = eligible[0]!.priority
      const samePriorityExact = activeCompatKey
        ? eligible.find((it) => it.priority === topPriority && it.compatibilityKey === activeCompatKey)
        : null
      if (samePriorityExact) return samePriorityExact
      if (activeSession && activeSpec) {
        const samePriorityReusable = eligible.find(
          (it) =>
            it.priority === topPriority &&
            canReuseActiveSessionForSpec(activeSession, activeSpec, it.payload.spec),
        )
        if (samePriorityReusable) return samePriorityReusable
      }
    }
    return eligible[0]!
  }

  private claimCompatibleIdleSession(
    next: PersistentQueueItemRecord<ComfyQueuedProjectPayload>,
  ): IdleReusableSessionEntry | null {
    for (let i = 0; i < this.idleReusablePool.length; i += 1) {
      const entry = this.idleReusablePool[i]!
      const exactKey = entry.compatibilityKey === next.compatibilityKey
      const compatible = exactKey
        ? canReuseActiveSessionForSpec(entry.session, entry.spec ?? next.payload.spec, next.payload.spec)
        : canReuseActiveSessionForSpec(entry.session, entry.spec, next.payload.spec)
      if (compatible) {
        this.idleReusablePool.splice(i, 1)
        return entry
      }
    }
    return null
  }

  private teardownUnclaimedIdleSessions(reason: string): void {
    if (this.idleReusablePool.length === 0) return
    const toTeardown = this.idleReusablePool.splice(0, this.idleReusablePool.length)
    for (const idle of toTeardown) {
      this.tearingDownIdleCount += 1
      void this.runner
        .teardownRetainedSession(idle.session, {
          reason,
          terminateTemporaryPod: idle.terminateOnFinish,
        })
        .catch((err) => {
          logger.error('ai_studio.comfy_multiproject.teardown_failed', {
            error: err instanceof Error ? err.message : String(err),
          })
        })
        .finally(() => {
          this.tearingDownIdleCount = Math.max(0, this.tearingDownIdleCount - 1)
          this.schedule()
        })
    }
  }

  private resolveDrainWaitersIfIdle(): void {
    if (this.activeWorkersByRun.size === 0 && this.idleReusablePool.length === 0 && this.tearingDownIdleCount === 0) {
      while (this.drainWaiters.length > 0) {
        const resolve = this.drainWaiters.shift()!
        resolve()
      }
    }
  }

  /**
   * Agenda simultaneamente TODAS as produções elegíveis (1 Pod/GPU independente por produção,
   * respeitando o limite configurado). Quando há Pods ociosos compatíveis no pool de handoff, reaproveita-os
   * imediatamente; caso contrário, encerra qualquer Pod ocioso não reclamado (zero GPU ociosa).
   */
  private schedule(): void {
    for (;;) {
      if (this.singlePodHandoffMode && this.activeWorkersByRun.size >= 1) {
        break
      }
      if (this.maxConcurrentPods != null && this.activeWorkersByRun.size >= this.maxConcurrentPods) {
        for (const waiting of this.listEligibleQueuedItems()) {
          this.blockedReasonByItemId.set(
            waiting.id,
            `Aguardando slot de concorrência GPU (${this.activeWorkersByRun.size}/${this.maxConcurrentPods} Pod(s) ativos).`,
          )
        }
        break
      }
      const automaticCount = [...this.activeWorkersByRun.values()].filter(worker => worker.spec.allowTemporaryPodCreation).length + this.tearingDownIdleCount
      const automaticLimit = this.getAutomaticSlotLimit?.()
      const canSchedule = (item: PersistentQueueItemRecord<ComfyQueuedProjectPayload>) => {
        if (!item.payload.spec.allowTemporaryPodCreation || automaticLimit == null || automaticCount < automaticLimit) return true
        this.blockedReasonByItemId.set(item.id, `Aguardando limite de GPUs e orçamento (${automaticCount}/${automaticLimit}).`)
        return false
      }
      const firstIdle = this.idleReusablePool[0] ?? null
      const next = this.pickNextItem(
        firstIdle?.compatibilityKey ?? null,
        undefined,
        firstIdle?.session ?? null,
        firstIdle?.spec ?? null,
        canSchedule,
      )
      if (!next) break

      const claimedIdle = this.claimCompatibleIdleSession(next)
      // Se existem Pods ociosos incompatíveis com o próximo item (ex.: preset diferente em modo handoff),
      // encerra imediatamente ANTES de iniciar o próximo item (nunca mantém GPU ociosa nem mistura versões).
      if (!claimedIdle && this.idleReusablePool.length > 0) {
        this.teardownUnclaimedIdleSessions(`comfy_multiproject_incompatible_next_${next.workflowPreset ?? 'unknown'}`)
        if (automaticLimit != null) break
      }
      this.launchItemWorker(next, claimedIdle)
    }

    // Garantia absoluta (Seção 9): se nenhum projeto compatível reclamou os Pods ociosos agora,
    // encerra imediatamente para não manter GPUs ociosas consumindo dinheiro.
    if (this.idleReusablePool.length > 0) {
      this.teardownUnclaimedIdleSessions('comfy_multiproject_queue_drained_no_eligible_work')
    }
    this.resolveDrainWaitersIfIdle()
  }

  private launchItemWorker(
    next: PersistentQueueItemRecord<ComfyQueuedProjectPayload>,
    claimedIdle: IdleReusableSessionEntry | null,
  ): void {
    const isReusingPod = Boolean(claimedIdle)
    const carriedSession = claimedIdle?.session ?? null
    if (isReusingPod && carriedSession?.createdTempPodId) {
      this.reusedPodTransitions += 1
      const estMin = Math.max(20, (next.payload.scenes.length || 1) * 6)
      this.tempPodRegistry.extendLifetimeForReuse(carriedSession.createdTempPodId, {
        nextBatchRequestId: next.payload.batchRequestId,
        nextProjectId: next.projectId,
        nextRunId: next.runId,
        extraMinutes: estMin,
      })
      logger.info('ai_studio.comfy_multiproject.pod_reused_for_next_project', {
        podId: carriedSession.createdTempPodId,
        nextItemId: next.id,
        nextRunId: next.runId,
        workflowPreset: next.workflowPreset,
        compatibilityKey: next.compatibilityKey,
      })
    }

    const startedAt = new Date().toISOString()
    const fixedEndpointKey = resolveFixedManualEndpointKey(next.payload.spec)
    if (fixedEndpointKey) {
      this.activeFixedEndpoints.add(fixedEndpointKey)
    }

    const worker: ActiveComfyRunWorker = {
      itemId: next.id,
      runId: next.runId,
      projectId: next.projectId,
      projectName: next.payload.projectName,
      batchRequestId: next.payload.batchRequestId,
      podId: carriedSession?.selectedPod?.id ?? carriedSession?.createdTempPodId ?? null,
      gpuType: carriedSession?.selectedPod?.gpuType ?? null,
      dataCenterId: carriedSession?.selectedPod?.dataCenterId ?? null,
      storageMode: carriedSession?.storageMode ?? null,
      hourlyPriceUsd: carriedSession?.selectedPod?.costPerHr ?? null,
      workflowPreset: next.workflowPreset,
      compatibilityKey: next.compatibilityKey,
      startedAt,
      spec: next.payload.spec,
      fixedEndpointKey,
      promise: Promise.resolve(),
    }
    const runAbortController = new AbortController()
    this.activeAbortControllersByRun.set(next.runId, runAbortController)
    this.activeWorkersByRun.set(next.runId, worker)

    const runningItem = persistentProductionQueueStore.updateItem(next.id, {
      status: 'running',
      attempts: next.attempts + 1,
      startedAt,
      lastError: null,
    }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload>
    this.callbacks.onItemStatusChanged?.(runningItem, null)

    const runPromise = (async () => {
      const approval = aiStudioRepository.ensureRunExecutionLedgerAnchor({
        ownerUserId: next.ownerUserId,
        projectId: next.projectId,
        runId: next.runId,
      })

      let batchRes: ComfyLipsyncBatchResult
      try {
        batchRes = await this.runner.executeLipsyncBatch({
          requireBoundInputs: true,
          batchId: next.id,
          batchRequestId: next.payload.batchRequestId,
          ownerUserId: next.ownerUserId,
          projectId: next.projectId,
          runId: next.runId,
          approval,
          scenes: next.payload.scenes,
          maxConcurrency: clampComfySceneConcurrency(next.payload.spec.maxConcurrency ?? DEFAULT_COMFY_SCENE_CONCURRENCY),
          workflowSelection: { preset: next.payload.spec.workflowPreset },
          preferredPodId: next.payload.spec.preferredPodId,
          authorizedPodIds: next.payload.spec.authorizedPodIds,
          comfyBaseUrlOverride: next.payload.spec.comfyBaseUrl?.trim() || undefined,
          allowTemporaryPodCreation: next.payload.spec.allowTemporaryPodCreation,
          temporaryPodGpuAllowlist: next.payload.spec.gpuAllowlist,
          terminateTemporaryPodOnFinish: next.payload.spec.terminateTemporaryPodOnFinish,
          useNetworkVolume: next.payload.spec.useNetworkVolume,
          networkVolumeId: next.payload.spec.networkVolumeId ?? undefined,
          dataCenterIds: next.payload.spec.dataCenterIds,
          maxRunpodBudgetUsd: next.payload.authorization?.maxRunpodBudgetUsd ?? undefined,
          autonomousApproval: next.payload.autonomousApproval,
          maxQcRegenerationsPerScene: next.payload.maxQcRegenerationsPerScene,
          initialSession: isReusingPod ? carriedSession : null,
          abortSignal: runAbortController.signal,
          isPaused: () => this.pausedRuns.has(next.runId),
          isCancelled: () => this.cancelledRuns.has(next.runId),
          onBatchProgress: (batchSnap, changedItem) => {
            if (batchSnap.podId) worker.podId = batchSnap.podId
            if (batchSnap.gpuType) worker.gpuType = batchSnap.gpuType
            this.callbacks.onComfySceneBatchUpdated?.(batchSnap, changedItem)
          },
          onDispatcherCreated: (dispatcher) => {
            this.activeDispatchersByRun.set(next.runId, dispatcher)
            const buffered = this.pendingScenesWhileBootingByRun.get(next.runId)
            if (buffered && buffered.length > 0) {
              this.pendingScenesWhileBootingByRun.delete(next.runId)
              dispatcher.appendScenes(buffered)
            }
          },
          shouldKeepSessionAlive: (sess) => {
            if (!sess.comfyUrl) return false
            const upcoming = this.pickNextItem(next.compatibilityKey, next.id, sess, next.payload.spec)
            if (!upcoming) return false
            return canReuseActiveSessionForSpec(sess, next.payload.spec, upcoming.payload.spec)
          },
        })
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : String(err)
        const abortedByPause = (this.pausedRuns.has(next.runId) || runAbortController.signal.reason === PAUSE_ABORT_REASON) && !this.cancelledRuns.has(next.runId)
        const abortedByCancel = !abortedByPause && (this.cancelledRuns.has(next.runId) || runAbortController.signal.aborted)
        if (!abortedByCancel && !abortedByPause) {
          logger.error('ai_studio.comfy_multiproject.item_crashed', {
            itemId: next.id,
            runId: next.runId,
            error: errMsg,
          })
        }
        const failedRec = persistentProductionQueueStore.updateItem(next.id, {
          // Retomado antes de a pausa terminar: volta para a fila em vez de ficar parado.
          status: abortedByPause ? (this.pausedRuns.has(next.runId) ? 'paused' : 'queued') : abortedByCancel ? 'cancelled' : 'failed',
          lastError: abortedByPause ? 'Pausado pelo usuário.' : abortedByCancel ? 'Cancelado pelo usuário.' : errMsg,
          finishedAt: abortedByPause ? null : new Date().toISOString(),
        }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload>
        this.callbacks.onItemStatusChanged?.(failedRec, null)
        this.callbacks.onRunUpdated?.(next.runId, next.ownerUserId)
        if (!abortedByCancel && !abortedByPause) {
          // Garante que o orquestrador autônomo seja notificado após falha para recuperar sem stall silencioso
          this.callbacks.onPerformancesFinished?.(next.runId, next.ownerUserId, {
            status: 'fatal_error',
            batchRequestId: next.payload.batchRequestId,
            workflowProfileId: next.payload.spec?.workflowProfileId ?? 'ltx-2.3-hq-a',
            completedCount: 0,
            failedCount: next.payload.scenes.length,
            skippedCount: 0,
            totalRequested: next.payload.scenes.length,
            reusedSingleGpuSession: false,
            podId: null,
            podName: null,
            gpuType: null,
            stopVerified: null,
            tempPodTerminated: null,
            totalEstimatedUsd: 0,
            sceneResults: next.payload.scenes.map((sc) => ({
              sceneNumber: sc.sceneNumber,
              sceneId: sc.sceneId,
              requestId: sc.requestId,
              status: 'fatal_error' as const,
              errorCode: 'COMFY_BATCH_CRASHED',
              errorMessage: errMsg,
            })),
          })
        }
        return
      } finally {
        this.activeDispatchersByRun.delete(next.runId)
        this.pendingScenesWhileBootingByRun.delete(next.runId)
        if (this.activeAbortControllersByRun.get(next.runId) === runAbortController) {
          this.activeAbortControllersByRun.delete(next.runId)
        }
      }

      if (batchRes.retainedSession) {
        this.idleReusablePool.push({
          session: batchRes.retainedSession,
          spec: next.payload.spec,
          compatibilityKey: next.compatibilityKey ?? buildComfyCompatibilityKey(next.payload.spec),
          terminateOnFinish: next.payload.spec.terminateTemporaryPodOnFinish,
          releasedAtMs: Date.now(),
        })
      }

      const abortedByPause = !this.cancelledRuns.has(next.runId) && runAbortController.signal.reason === PAUSE_ABORT_REASON && batchRes.status !== 'ok'
      const wasCancelled = !abortedByPause && (
        this.cancelledRuns.has(next.runId) ||
        runAbortController.signal.aborted ||
        batchRes.status === 'cancelled')
      const finishedStatus = wasCancelled
        ? 'cancelled'
        : batchRes.status === 'ok'
          ? 'completed'
          : batchRes.status === 'partial_error' && !abortedByPause
            ? 'partial_error'
            : batchRes.status === 'paused' || abortedByPause
              ? this.pausedRuns.has(next.runId)
                ? 'paused'
                : 'queued'
              : 'failed'
      const doneItem = persistentProductionQueueStore.updateItem(next.id, {
        status: finishedStatus,
        finishedAt: finishedStatus === 'paused' || finishedStatus === 'queued' ? null : new Date().toISOString(),
        lastError:
          finishedStatus === 'completed' || finishedStatus === 'paused' || finishedStatus === 'queued'
            ? null
            : batchRes.sceneResults.find((s) => s.errorMessage)?.errorMessage ?? `Status ${batchRes.status}`,
        result: {
          status: batchRes.status,
          completedCount: batchRes.completedCount,
          failedCount: batchRes.failedCount,
          totalRequested: batchRes.totalRequested,
          podId: batchRes.podId,
          podName: batchRes.podName,
          gpuType: batchRes.gpuType,
          reusedPodFromPreviousProject: isReusingPod,
          totalEstimatedUsd: batchRes.totalEstimatedUsd,
          tempPodTerminated: batchRes.tempPodTerminated,
          stopVerified: batchRes.stopVerified,
          peakConcurrentGenerations: batchRes.peakConcurrentGenerations ?? null,
          peakConcurrentImporting: batchRes.peakConcurrentImporting ?? null,
        },
      }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload>

      const ownComfyUrl = next.payload.spec.comfyBaseUrl
      if (finishedStatus === 'completed' && ownComfyUrl && /\.proxy\.runpod\.net/i.test(ownComfyUrl)) {
        // "Meu ComfyUI" num Pod da RunPod: terminou o clipe, desliga e apaga (mesma regra da aba LipSync).
        void import('../comfy')
          .then((comfy) => comfy.scheduleManualPodDeletion(ownComfyUrl, null))
          .catch((error) => logger.warn('comfy.manual_pod.schedule_failed', { error: String(error) }))
      }

      this.callbacks.onItemStatusChanged?.(doneItem, batchRes)
      if (finishedStatus === 'paused') {
        this.callbacks.onRunUpdated?.(next.runId, next.ownerUserId, 'paused')
      } else if (finishedStatus === 'cancelled' || finishedStatus === 'queued') {
        this.callbacks.onRunUpdated?.(next.runId, next.ownerUserId)
      } else {
        this.callbacks.onPerformancesFinished?.(next.runId, next.ownerUserId, batchRes)
      }
    })().finally(() => {
      if (this.activeWorkersByRun.get(next.runId) === worker) {
        this.activeWorkersByRun.delete(next.runId)
      }
      if (fixedEndpointKey) {
        this.activeFixedEndpoints.delete(fixedEndpointKey)
      }
      this.schedule()
    })

    worker.promise = runPromise
  }

  /**
   * Drena a fila global com provisionamento multi-GPU independente por produção (sem limite artificial),
   * reaproveitando Pods ociosos compatíveis quando há demanda imediata e encerrando-os assim que não há
   * trabalho elegível aguardando.
   */
  async drain(): Promise<void> {
    this.schedule()
    if (!this.isRunning()) {
      return
    }
    await new Promise<void>((resolve) => {
      if (!this.isRunning()) {
        resolve()
        return
      }
      this.drainWaiters.push(resolve)
    })
  }
}
