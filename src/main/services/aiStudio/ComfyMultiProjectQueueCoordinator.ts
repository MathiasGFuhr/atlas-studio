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
import { getOfficialLtxDockerImage } from '../../../shared/aiStudio/ltx23Provisioning'
import { resolveLipsyncWorkflowProfile } from '../../../shared/aiStudio/lipsyncWorkflowProfiles'
import { resolveProductionLtxPreset } from '../../../shared/aiStudio/ltxVersionCatalog'
import {
  RUNPOD_ABSOLUTE_MAX_USD_PER_HOUR,
  getWorkflowMinimumVramGb,
} from '../../../shared/runpodGpuSelection'

export type LipsyncWorkflowPreset = 'ltx-2.3-hq-a' | 'ltx-2.3'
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
  /** Limite configurável de gerações simultâneas de cenas ComfyUI nesta produção (padrão 3). */
  maxConcurrency?: number
}

export interface ComfyCostAuthorizationRecord {
  authorizationId?: string | null
  confirmedPaidGpuCost: boolean
  confirmedAtIso: string
  estimatedGpuMinutes?: number | null
  estimatedCostUsd?: number | null
  gpuLabel?: string | null
}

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

export interface ComfyMultiProjectQueueSnapshot {
  running: boolean
  activeItemId: string | null
  activeRunId: string | null
  activePodId: string | null
  activeCompatibilityKey: string | null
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
  const nextPresetNorm = nextSpec.workflowPreset === 'ltx-2.3' ? 'ltx-2.3' : 'ltx-2.3-hq-a'
  const minVramRequired = getWorkflowMinimumVramGb(nextPresetNorm)
  const activeVram = session.selectedPod?.vramGb
  if (typeof activeVram === 'number' && Number.isFinite(activeVram) && activeVram > 0 && activeVram < minVramRequired * 0.93) {
    return false
  }

  if (buildComfyCompatibilityKey(carriedSpec) === buildComfyCompatibilityKey(nextSpec)) {
    return true
  }

  const isApprovedLtx23Preset = (p: string) => p === 'ltx-2.3-hq-a' || p === 'ltx-2.3'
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
  if (typeof activeVram !== 'number' || !Number.isFinite(activeVram) || activeVram < minVramRequired * 0.93) {
    return false
  }
  return true
}

export class ComfyMultiProjectQueueCoordinator {
  private readonly runner: ComfyBatchRunnerLike
  private readonly tempPodRegistry: RunpodTempPodRegistry
  private readonly callbacks: ComfyMultiProjectCoordinatorCallbacks
  private readonly pausedRuns = new Set<string>()
  private readonly cancelledRuns = new Set<string>()
  private readonly activeDispatchersByRun = new Map<string, ComfySceneBatchDispatcher<ComfyLipsyncBatchSceneInput>>()
  private draining = false
  private activeItemId: string | null = null
  private activeRunId: string | null = null
  private activePodId: string | null = null
  private activeCompatibilityKey: string | null = null
  private reusedPodTransitions = 0

  constructor(opts: {
    runner?: ComfyBatchRunnerLike
    tempPodRegistry?: RunpodTempPodRegistry
    callbacks?: ComfyMultiProjectCoordinatorCallbacks
  } = {}) {
    this.runner = opts.runner ?? defaultComfyLipsyncService
    this.tempPodRegistry = opts.tempPodRegistry ?? defaultRunpodTempPodRegistry
    this.callbacks = opts.callbacks ?? {}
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
    if (this.activeRunId === runId) {
      if (!batchId) return true
      return this.activeItemId === batchId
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
      useNetworkVolume: input.useNetworkVolume !== false,
      networkVolumeId: input.networkVolumeId?.trim() || null,
      dataCenterIds: [...(input.dataCenterIds ?? [])],
      storageRequirementsGb: input.storageRequirementsGb,
      allowTemporaryPodCreation: input.allowTemporaryPodCreation === true,
      terminateTemporaryPodOnFinish: input.terminateTemporaryPodOnFinish !== false,
      authorizedPodIds: input.authorizedPodIds,
      preferredPodId: input.preferredPodId,
      maxConcurrency,
    }
    const compatibilityKey = buildComfyCompatibilityKey(spec)

    // 1. Idempotência sobre lote ATIVO em execução para a mesma produção:
    //    nunca cria lote duplicado; anexa apenas cenas verdadeiramente novas no despachante ativo.
    const activeDispatcher = this.activeDispatchersByRun.get(input.runId)
    if (activeDispatcher && activeDispatcher.isRunning()) {
      const appended = activeDispatcher.appendScenes(dedupedScenes)
      const runningItem =
        (this.activeItemId
          ? persistentProductionQueueStore.getItem<ComfyQueuedProjectPayload>(this.activeItemId)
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
    } else if (this.activeRunId === input.runId && this.activeItemId) {
      const runningItem = persistentProductionQueueStore.getItem<ComfyQueuedProjectPayload>(this.activeItemId)
      if (runningItem && runningItem.status === 'running') {
        const existingNums = new Set(runningItem.payload.scenes.map((s) => s.sceneNumber))
        const genuinelyNew = dedupedScenes.filter(
          (s) => !existingNums.has(s.sceneNumber) && !this.findAlreadyCompletedSceneAsset(input.runId, input.ownerUserId, s.sceneNumber),
        )
        if (genuinelyNew.length === 0) {
          return runningItem
        }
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

  /** Restaura itens interrompidos após reinicialização do Atlas (sem perder a fila nem duplicar cenas já aprovadas). */
  recoverOnBoot(opts: { autoStart?: boolean } = {}): PersistentQueueItemRecord<ComfyQueuedProjectPayload>[] {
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
    if (opts.autoStart !== false) {
      const queued = this.listEligibleQueuedItems()
      if (queued.length > 0) void this.drain()
    }
    return recovered
  }

  isRunning(): boolean {
    return this.draining
  }

  hasPendingOrRunningForRun(runId: string): boolean {
    if (this.activeRunId === runId || this.activeDispatchersByRun.has(runId)) return true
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
    const queued = persistentProductionQueueStore.listItems<ComfyQueuedProjectPayload>({
      queueKind: 'comfy_lipsync',
      runId,
      statuses: ['queued', 'waiting_retry'],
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

  cancelItem(itemId: string): boolean {
    const item = persistentProductionQueueStore.getItem<ComfyQueuedProjectPayload>(itemId)
    if (!item || item.queueKind !== 'comfy_lipsync') return false
    if (item.status === 'completed' || item.status === 'cancelled') return false
    const u = persistentProductionQueueStore.updateItem(itemId, {
      status: 'cancelled',
      finishedAt: new Date().toISOString(),
      lastError: 'Cancelado pelo usuário.',
    }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null
    if (u) this.callbacks.onItemStatusChanged?.(u, null)
    try {
      const batch = aiStudioRepository.getComfySceneBatch(itemId)
      if (batch && batch.status !== 'completed' && batch.status !== 'cancelled') {
        const now = new Date().toISOString()
        for (const num of batch.orderedSceneNumbers) {
          const sc = batch.items[String(num)]
          if (sc && (sc.state === 'queued' || sc.state === 'paused')) {
            sc.state = 'cancelled'
            sc.stageLabel = 'Cancelada pelo usuário'
            sc.updatedAt = now
          }
        }
        if (batch.activeGeneratingCount === 0 && batch.importingCount === 0) {
          batch.status = 'cancelled'
          batch.finishedAt = now
        }
        recomputeComfySceneBatchCounters(batch)
        this.persistSceneBatchSafe(batch)
      }
    } catch {
      /* DB isolado */
    }
    return true
  }

  cancelRun(runId: string): number {
    this.cancelledRuns.add(runId)
    const activeDisp = this.activeDispatchersByRun.get(runId)
    if (activeDisp) {
      activeDisp.cancelPending()
    }
    const items = persistentProductionQueueStore.listItems<ComfyQueuedProjectPayload>({
      queueKind: 'comfy_lipsync',
      runId,
      statuses: ['queued', 'paused', 'waiting_retry'],
    })
    let n = 0
    for (const it of items) {
      if (this.cancelItem(it.id)) n += 1
    }
    return n + (activeDisp ? 1 : 0)
  }

  getSnapshot(): ComfyMultiProjectQueueSnapshot {
    const items = persistentProductionQueueStore.listItems<ComfyQueuedProjectPayload>({
      queueKind: 'comfy_lipsync',
      limit: 100,
    })
    return {
      running: this.draining,
      activeItemId: this.activeItemId,
      activeRunId: this.activeRunId,
      activePodId: this.activePodId,
      activeCompatibilityKey: this.activeCompatibilityKey,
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
      limit: 100,
    })
    return all.filter((it) => {
      if (excludeId && it.id === excludeId) return false
      if (this.pausedRuns.has(it.runId)) return false
      if (it.payload.spec?.allowTemporaryPodCreation && it.payload.authorization?.confirmedPaidGpuCost !== true) {
        return false
      }
      return Array.isArray(it.payload.scenes) && it.payload.scenes.length > 0
    })
  }

  /**
   * Escolhe o próximo projeto elegível: respeita prioridade primeiro; entre itens de mesma prioridade,
   * prefere um com a MESMA `compatibilityKey` da sessão GPU ativa para reaproveitar o Pod sem desperdício.
   */
  private pickNextItem(
    activeCompatKey: string | null,
    excludeId?: string,
    activeSession?: ActiveLipsyncGpuSession | null,
    activeSpec?: ComfyProjectLtxSpec | null,
  ): PersistentQueueItemRecord<ComfyQueuedProjectPayload> | null {
    const eligible = this.listEligibleQueuedItems(excludeId)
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

  /**
   * Drena a fila global sequencialmente (1 GPU ativa por vez), reaproveitando o Pod temporário entre
   * projetos compatíveis e encerrando-o imediatamente no `finally` assim que não há mais trabalho elegível.
   */
  async drain(): Promise<void> {
    if (this.draining) return
    this.draining = true
    let carriedSession: ActiveLipsyncGpuSession | null = null
    let carriedCompatibilityKey: string | null = null
    let carriedSpec: ComfyProjectLtxSpec | null = null
    let carriedTerminateOnFinish = true

    try {
      for (;;) {
        const next = this.pickNextItem(carriedCompatibilityKey, undefined, carriedSession, carriedSpec)
        if (!next) break

        const canReuseCarried =
          Boolean(carriedSession) &&
          (carriedCompatibilityKey === next.compatibilityKey
            ? canReuseActiveSessionForSpec(carriedSession, carriedSpec ?? next.payload.spec, next.payload.spec)
            : canReuseActiveSessionForSpec(carriedSession, carriedSpec, next.payload.spec))

        // Se a sessão retida NÃO é compatível com o próximo projeto (ex.: ltx-2.5 vs ltx-2.3, VRAM insuficiente
        // para HQ-A ou preço acima do teto), encerra imediatamente o Pod atual ANTES de iniciar o próximo projeto.
        if (carriedSession && !canReuseCarried) {
          await this.runner
            .teardownRetainedSession(carriedSession, {
              reason: `comfy_multiproject_incompatible_next_${next.workflowPreset ?? 'unknown'}`,
              terminateTemporaryPod: carriedTerminateOnFinish,
            })
            .catch((err) => {
              logger.error('ai_studio.comfy_multiproject.teardown_failed', {
                error: err instanceof Error ? err.message : String(err),
              })
            })
          carriedSession = null
          carriedCompatibilityKey = null
          carriedSpec = null
        }

        const isReusingPod = Boolean(carriedSession && canReuseCarried)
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
        this.activeItemId = next.id
        this.activeRunId = next.runId
        this.activeCompatibilityKey = next.compatibilityKey
        const runningItem = persistentProductionQueueStore.updateItem(next.id, {
          status: 'running',
          attempts: next.attempts + 1,
          startedAt,
          lastError: null,
        }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload>
        this.callbacks.onItemStatusChanged?.(runningItem, null)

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
            allowTemporaryPodCreation: next.payload.spec.allowTemporaryPodCreation,
            temporaryPodGpuAllowlist: next.payload.spec.gpuAllowlist,
            terminateTemporaryPodOnFinish: next.payload.spec.terminateTemporaryPodOnFinish,
            useNetworkVolume: next.payload.spec.useNetworkVolume,
            networkVolumeId: next.payload.spec.networkVolumeId ?? undefined,
            dataCenterIds: next.payload.spec.dataCenterIds,
            autonomousApproval: next.payload.autonomousApproval,
            maxQcRegenerationsPerScene: next.payload.maxQcRegenerationsPerScene,
            initialSession: isReusingPod ? carriedSession : null,
            isPaused: () => this.pausedRuns.has(next.runId),
            isCancelled: () => this.cancelledRuns.has(next.runId),
            onBatchProgress: (batchSnap, changedItem) => {
              this.callbacks.onComfySceneBatchUpdated?.(batchSnap, changedItem)
            },
            onDispatcherCreated: (dispatcher) => {
              this.activeDispatchersByRun.set(next.runId, dispatcher)
            },
            shouldKeepSessionAlive: (sess) => {
              if (!sess.comfyUrl) return false
              const upcoming = this.pickNextItem(next.compatibilityKey, next.id, sess, next.payload.spec)
              if (!upcoming) return false
              return canReuseActiveSessionForSpec(sess, next.payload.spec, upcoming.payload.spec)
            },
          })
        } catch (err) {
          this.activeDispatchersByRun.delete(next.runId)
          const errMsg = err instanceof Error ? err.message : String(err)
          logger.error('ai_studio.comfy_multiproject.item_crashed', {
            itemId: next.id,
            runId: next.runId,
            error: errMsg,
          })
          // Em exceção inesperada, descarta qualquer sessão carregada (o finally interno já limpou ou vamos limpar no outer finally).
          carriedSession = null
          carriedCompatibilityKey = null
          carriedSpec = null
          const failedRec = persistentProductionQueueStore.updateItem(next.id, {
            status: 'failed',
            lastError: errMsg,
            finishedAt: new Date().toISOString(),
          }) as unknown as PersistentQueueItemRecord<ComfyQueuedProjectPayload>
          this.callbacks.onItemStatusChanged?.(failedRec, null)
          this.callbacks.onRunUpdated?.(next.runId, next.ownerUserId)
          continue
        } finally {
          this.activeDispatchersByRun.delete(next.runId)
        }

        if (batchRes.retainedSession) {
          carriedSession = batchRes.retainedSession
          carriedCompatibilityKey = next.compatibilityKey
          carriedSpec = next.payload.spec
          carriedTerminateOnFinish = next.payload.spec.terminateTemporaryPodOnFinish
          this.activePodId = batchRes.retainedSession.createdTempPodId ?? batchRes.podId
        } else {
          carriedSession = null
          carriedCompatibilityKey = null
          carriedSpec = null
          this.activePodId = null
        }

        const finishedStatus =
          batchRes.status === 'ok'
            ? 'completed'
            : batchRes.status === 'partial_error'
              ? 'partial_error'
              : batchRes.status === 'paused'
                ? this.pausedRuns.has(next.runId)
                  ? 'paused'
                  : 'queued'
                : batchRes.status === 'cancelled'
                  ? 'cancelled'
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

        this.callbacks.onItemStatusChanged?.(doneItem, batchRes)
        if (finishedStatus === 'paused') {
          this.callbacks.onRunUpdated?.(next.runId, next.ownerUserId, 'paused')
        } else if (finishedStatus === 'cancelled' || finishedStatus === 'queued') {
          this.callbacks.onRunUpdated?.(next.runId, next.ownerUserId)
        } else {
          this.callbacks.onPerformancesFinished?.(next.runId, next.ownerUserId, batchRes)
        }
      }
    } finally {
      // Garantia absoluta: NUNCA encerrar o dreno deixando GPU/Pod temporário ligado sem trabalho elegível!
      if (carriedSession) {
        await this.runner
          .teardownRetainedSession(carriedSession, {
            reason: 'comfy_multiproject_queue_drained_no_eligible_work',
            terminateTemporaryPod: carriedTerminateOnFinish,
          })
          .catch((err) => {
            logger.error('ai_studio.comfy_multiproject.final_teardown_failed', {
              error: err instanceof Error ? err.message : String(err),
            })
          })
      }
      this.activeItemId = null
      this.activeRunId = null
      this.activePodId = null
      this.activeCompatibilityKey = null
      this.draining = false
    }
  }
}
