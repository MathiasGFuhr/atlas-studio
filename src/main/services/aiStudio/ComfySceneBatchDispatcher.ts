/**
 * Despachante de fila com concorrência controlada para cenas de vídeo no ComfyUI.
 *
 * Garantias:
 * - Limite máximo configurável por produção (padrão = 3 gerações simultâneas).
 * - Separação explícita entre Geração (`preparing` + `generating`, ocupa slot) e Importação
 *   (`importing`, NÃO bloqueia o slot de geração — assim que 1 cena termina no ComfyUI, o slot
 *   é liberado imediatamente para a próxima cena elegível da fila).
 * - Ordem estável preservada (`orderedSceneNumbers` / `orderIndex`).
 * - Idempotência e deduplicação: cena já concluída ou já em andamento nunca é duplicada.
 * - Pausa/retomada e cancelamento: pausar bloqueia apenas novos disparos, preservando as cenas
 *   em andamento; retomar continua exatamente de onde parou sem regerar concluídas.
 * - Persistência de cada transição de estado para sobreviver a troca de tela e recarregamento.
 */

import type { ToolStatus } from '../../../shared/aiStudio/contracts'
import type { LtxPresetRuntimeId } from '../../../shared/aiStudio/ltx23Provisioning'
import {
  clampComfySceneConcurrency,
  createInitialComfySceneBatch,
  isComfySceneInFlightOrQueuedState,
  recomputeComfySceneBatchCounters,
  type ComfySceneBatchItemState,
  type ComfySceneBatchRecord,
  type ComfySceneDispatchState,
} from '../../../shared/aiStudio/comfySceneBatch'

export interface ComfyDispatchableSceneBase {
  sceneNumber: number
  sceneId: string
  requestId: string
}

export interface ComfySceneRunOutcome {
  status: ToolStatus | 'failed' | 'skipped'
  assetId?: string | null
  localPath?: string | null
  confirmedUsd?: number | null
  errorCode?: string | null
  errorMessage?: string | null
}

export interface ComfySceneExecutionControls {
  onPhaseChange: (
    phase: 'preparing' | 'generating' | 'importing',
    info: {
      stageLabel: string
      progressPercent: number | null
      providerJobId?: string | null
    },
  ) => void
  /** Libera o slot de geração imediatamente (ex.: ao entrar em `importing`), sem encerrar a cena. */
  releaseGenerationSlot: () => void
  /** Reacquire um slot de geração controlado (ex.: regeneração após reprovação de QC). */
  reacquireGenerationSlot: () => Promise<boolean>
  /** Persiste imediatamente o vínculo inicial Pod/GPU assim que o Pod é criado (antes mesmo do ComfyUI ficar pronto). */
  notifyPodBound?: (info: { podId?: string | null; gpuType?: string | null }) => void
  /** Sinaliza que a sessão GPU compartilhada do lote está pronta para liberar os demais slots (2 e 3). */
  notifySessionReady: (info?: { podId?: string | null; gpuType?: string | null }) => void
  isPaused: () => boolean
  isCancelled: () => boolean
}

export interface ComfySceneBatchDispatcherOptions<TScene extends ComfyDispatchableSceneBase> {
  batchId: string
  batchRequestId: string
  ownerUserId: string
  projectId: string
  runId: string
  workflowPreset: LtxPresetRuntimeId
  scenes: TScene[]
  maxConcurrency?: number
  /** Quando `true`, aguarda a 1ª cena sinalizar `notifySessionReady()` antes de abrir os slots 2..N. */
  waitForFirstSessionReady?: boolean
  /** Verifica se a cena já possui vídeo final salvo/importado em disco (idempotência). */
  findAlreadyCompletedAsset?: (scene: TScene) => { assetId: string; localPath: string } | null
  isExternalPaused?: () => boolean
  isExternalCancelled?: () => boolean
  persistBatch?: (batch: ComfySceneBatchRecord) => void
  onBatchUpdated?: (batch: ComfySceneBatchRecord, changedItem?: ComfySceneBatchItemState) => void
  runScene: (scene: TScene, controls: ComfySceneExecutionControls) => Promise<ComfySceneRunOutcome>
}

export interface ComfySceneBatchDispatchResult {
  batch: ComfySceneBatchRecord
  peakConcurrentGenerations: number
  peakConcurrentImporting: number
  outcomesBySceneNumber: Map<number, ComfySceneRunOutcome>
}

export class ComfySceneBatchDispatcher<TScene extends ComfyDispatchableSceneBase> {
  private readonly opts: ComfySceneBatchDispatcherOptions<TScene>
  private readonly maxConcurrency: number
  private readonly scenesByNumber = new Map<number, TScene>()
  private readonly outcomesBySceneNumber = new Map<number, ComfySceneRunOutcome>()
  private readonly inFlightScenes = new Set<number>()
  private readonly slotWaiters: Array<(granted: boolean) => void> = []

  private batch: ComfySceneBatchRecord
  private activeGenerationSlots = 0
  private activeImportingCount = 0
  private peakConcurrentGenerations = 0
  private peakConcurrentImporting = 0
  private paused = false
  private cancelled = false
  private awaitingFirstSession: boolean
  private firstSessionEstablished: boolean
  private firstSessionFailed = false
  private started = false
  private finished = false
  private resolveRun: ((res: ComfySceneBatchDispatchResult) => void) | null = null
  private runPromise: Promise<ComfySceneBatchDispatchResult> | null = null

  constructor(opts: ComfySceneBatchDispatcherOptions<TScene>) {
    this.opts = opts
    this.maxConcurrency = clampComfySceneConcurrency(opts.maxConcurrency)
    this.awaitingFirstSession = Boolean(opts.waitForFirstSessionReady)
    this.firstSessionEstablished = !this.awaitingFirstSession
    this.paused = Boolean(opts.isExternalPaused?.())
    this.cancelled = Boolean(opts.isExternalCancelled?.())

    const uniqueScenes: TScene[] = []
    for (const sc of opts.scenes) {
      if (this.scenesByNumber.has(sc.sceneNumber)) continue
      this.scenesByNumber.set(sc.sceneNumber, sc)
      uniqueScenes.push(sc)
    }

    this.batch = createInitialComfySceneBatch({
      batchId: opts.batchId,
      batchRequestId: opts.batchRequestId,
      ownerUserId: opts.ownerUserId,
      projectId: opts.projectId,
      runId: opts.runId,
      workflowPreset: opts.workflowPreset,
      maxConcurrency: this.maxConcurrency,
      status: this.cancelled ? 'cancelled' : this.paused ? 'paused' : 'running',
      scenes: uniqueScenes.map((sc) => ({
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        requestId: sc.requestId,
        alreadyCompletedAsset: opts.findAlreadyCompletedAsset?.(sc) ?? null,
      })),
    })

    // Registra resultados das cenas já concluídas previamente (nunca serão geradas novamente)
    for (const num of this.batch.orderedSceneNumbers) {
      const item = this.batch.items[String(num)]
      if (item?.state === 'completed') {
        this.outcomesBySceneNumber.set(num, {
          status: 'ok',
          assetId: item.assetId,
          localPath: item.localPath,
          confirmedUsd: 0,
        })
      }
    }
  }

  getSnapshot(): ComfySceneBatchRecord {
    return structuredClone(this.batch)
  }

  isRunning(): boolean {
    return this.started && !this.finished
  }

  hasSceneActiveOrQueued(sceneNumber: number): boolean {
    const item = this.batch.items[String(sceneNumber)]
    if (!item) return false
    return isComfySceneInFlightOrQueuedState(item.state)
  }

  /**
   * Adiciona cenas extras à fila ativa sem duplicar nenhuma cena já concluída ou em curso.
   * Retorna quantas cenas realmente novas entraram na fila.
   */
  appendScenes(newScenes: TScene[]): { addedSceneNumbers: number[]; skippedSceneNumbers: number[] } {
    const addedSceneNumbers: number[] = []
    const skippedSceneNumbers: number[] = []
    if (this.finished || this.cancelled) {
      return { addedSceneNumbers, skippedSceneNumbers: newScenes.map((s) => s.sceneNumber) }
    }

    const now = new Date().toISOString()
    let changed = false

    for (const sc of newScenes) {
      const key = String(sc.sceneNumber)
      const existing = this.batch.items[key]
      const alreadyOnDisk = this.opts.findAlreadyCompletedAsset?.(sc) ?? null

      if (alreadyOnDisk) {
        if (existing && existing.state !== 'completed') {
          this.updateItem(sc.sceneNumber, {
            state: 'completed',
            progressPercent: 100,
            stageLabel: 'Vídeo já salvo no Atlas',
            assetId: alreadyOnDisk.assetId,
            localPath: alreadyOnDisk.localPath,
            completedAt: now,
          })
          this.outcomesBySceneNumber.set(sc.sceneNumber, {
            status: 'ok',
            assetId: alreadyOnDisk.assetId,
            localPath: alreadyOnDisk.localPath,
            confirmedUsd: 0,
          })
        }
        skippedSceneNumbers.push(sc.sceneNumber)
        continue
      }

      if (existing) {
        // Nunca duplica cena já concluída, em geração, importando, preparando ou já na fila!
        if (
          existing.state === 'completed' ||
          isComfySceneInFlightOrQueuedState(existing.state) ||
          this.inFlightScenes.has(sc.sceneNumber)
        ) {
          skippedSceneNumbers.push(sc.sceneNumber)
          continue
        }
        // Se estava pausada/falhada/cancelada e a fila não está pausada, reativa com o mesmo orderIndex
        this.scenesByNumber.set(sc.sceneNumber, sc)
        existing.requestId = sc.requestId
        existing.state = this.isPausedNow() ? 'paused' : 'queued'
        existing.errorCode = null
        existing.errorMessage = null
        existing.progressPercent = null
        existing.stageLabel = this.isPausedNow() ? 'Pausada pelo usuário' : 'Na fila do ComfyUI'
        existing.updatedAt = now
        addedSceneNumbers.push(sc.sceneNumber)
        changed = true
        continue
      }

      const nextIndex = this.batch.orderedSceneNumbers.length
      this.scenesByNumber.set(sc.sceneNumber, sc)
      this.batch.orderedSceneNumbers.push(sc.sceneNumber)
      this.batch.items[key] = {
        sceneNumber: sc.sceneNumber,
        sceneId: sc.sceneId,
        requestId: sc.requestId,
        orderIndex: nextIndex,
        state: this.isPausedNow() ? 'paused' : 'queued',
        progressPercent: null,
        stageLabel: this.isPausedNow() ? 'Pausada pelo usuário' : 'Na fila do ComfyUI',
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
      addedSceneNumbers.push(sc.sceneNumber)
      changed = true
    }

    if (changed) {
      this.persistAndNotify()
      if (this.started && !this.finished) {
        this.pump()
      }
    }
    return { addedSceneNumbers, skippedSceneNumbers }
  }

  pause(): ComfySceneBatchRecord {
    this.paused = true
    const now = new Date().toISOString()
    let changed = false
    for (const num of this.batch.orderedSceneNumbers) {
      const item = this.batch.items[String(num)]
      if (item && item.state === 'queued') {
        item.state = 'paused'
        item.stageLabel = 'Pausada pelo usuário'
        item.updatedAt = now
        changed = true
      }
    }
    if (this.batch.status === 'running' || this.batch.status === 'queued') {
      this.batch.status = 'paused'
      this.batch.pausedAt = now
      changed = true
    }
    // Recusa novos waiters de regeneração enquanto pausado
    while (this.slotWaiters.length > 0) {
      const w = this.slotWaiters.shift()!
      w(false)
    }
    if (changed) {
      this.persistAndNotify()
    }
    if (this.started && !this.finished) {
      this.checkFinish()
    }
    return this.getSnapshot()
  }

  resume(): ComfySceneBatchRecord {
    this.paused = false
    const now = new Date().toISOString()
    let changed = false
    for (const num of this.batch.orderedSceneNumbers) {
      const item = this.batch.items[String(num)]
      if (item && item.state === 'paused') {
        item.state = 'queued'
        item.stageLabel = 'Na fila do ComfyUI'
        item.updatedAt = now
        changed = true
      }
    }
    if (this.batch.status === 'paused' && !this.finished) {
      this.batch.status = 'running'
      this.batch.pausedAt = null
      changed = true
    }
    if (changed) {
      this.persistAndNotify()
    }
    if (this.started && !this.finished) {
      this.pump()
    }
    return this.getSnapshot()
  }

  cancelPending(): ComfySceneBatchRecord {
    this.cancelled = true
    const now = new Date().toISOString()
    let changed = false
    for (const num of this.batch.orderedSceneNumbers) {
      const item = this.batch.items[String(num)]
      if (item && (item.state === 'queued' || item.state === 'paused')) {
        item.state = 'cancelled'
        item.stageLabel = 'Cancelada pelo usuário'
        item.updatedAt = now
        changed = true
      }
    }
    while (this.slotWaiters.length > 0) {
      const w = this.slotWaiters.shift()!
      w(false)
    }
    if (changed) {
      this.persistAndNotify()
    }
    if (this.started && !this.finished) {
      this.checkFinish()
    }
    return this.getSnapshot()
  }

  run(): Promise<ComfySceneBatchDispatchResult> {
    if (this.runPromise) return this.runPromise
    this.started = true
    this.runPromise = new Promise<ComfySceneBatchDispatchResult>((resolve) => {
      this.resolveRun = resolve
      this.persistAndNotify()
      this.pump()
    })
    return this.runPromise
  }

  private isPausedNow(): boolean {
    return this.paused || Boolean(this.opts.isExternalPaused?.())
  }

  private isCancelledNow(): boolean {
    return this.cancelled || Boolean(this.opts.isExternalCancelled?.())
  }

  private persistAndNotify(changedItem?: ComfySceneBatchItemState): void {
    recomputeComfySceneBatchCounters(this.batch)
    try {
      this.opts.persistBatch?.(this.getSnapshot())
    } catch {
      /* erro de persistência isolado nunca trava a fila */
    }
    try {
      this.opts.onBatchUpdated?.(this.getSnapshot(), changedItem ? structuredClone(changedItem) : undefined)
    } catch {
      /* listener isolado */
    }
  }

  private updateItem(
    sceneNumber: number,
    patch: Partial<ComfySceneBatchItemState>,
  ): ComfySceneBatchItemState | undefined {
    const item = this.batch.items[String(sceneNumber)]
    if (!item) return undefined
    const prevState = item.state
    Object.assign(item, patch, { updatedAt: new Date().toISOString() })
    if (prevState !== 'importing' && item.state === 'importing') {
      this.activeImportingCount += 1
      if (this.activeImportingCount > this.peakConcurrentImporting) {
        this.peakConcurrentImporting = this.activeImportingCount
      }
    } else if (prevState === 'importing' && item.state !== 'importing') {
      this.activeImportingCount = Math.max(0, this.activeImportingCount - 1)
    }
    this.persistAndNotify(item)
    return item
  }

  private grantNextWaiterOrPump(): void {
    while (this.activeGenerationSlots < this.maxConcurrency && this.slotWaiters.length > 0) {
      if (this.isPausedNow() || this.isCancelledNow()) {
        const denied = this.slotWaiters.shift()!
        denied(false)
        continue
      }
      const waiter = this.slotWaiters.shift()!
      this.activeGenerationSlots += 1
      if (this.activeGenerationSlots > this.peakConcurrentGenerations) {
        this.peakConcurrentGenerations = this.activeGenerationSlots
      }
      waiter(true)
    }
    this.pump()
  }

  private pump(): void {
    if (this.finished) return

    if (this.isCancelledNow()) {
      const now = new Date().toISOString()
      let changed = false
      for (const num of this.batch.orderedSceneNumbers) {
        const item = this.batch.items[String(num)]
        if (item && (item.state === 'queued' || item.state === 'paused')) {
          item.state = 'cancelled'
          item.stageLabel = 'Cancelada pelo usuário'
          item.updatedAt = now
          changed = true
        }
      }
      if (changed) this.persistAndNotify()
      this.checkFinish()
      return
    }

    if (this.isPausedNow()) {
      const now = new Date().toISOString()
      let changed = false
      for (const num of this.batch.orderedSceneNumbers) {
        const item = this.batch.items[String(num)]
        if (item && item.state === 'queued') {
          item.state = 'paused'
          item.stageLabel = 'Pausada pelo usuário'
          item.updatedAt = now
          changed = true
        }
      }
      if (this.batch.status !== 'paused') {
        this.batch.status = 'paused'
        this.batch.pausedAt = now
        changed = true
      }
      if (changed) this.persistAndNotify()
      this.checkFinish()
      return
    }

    if (this.firstSessionFailed) {
      const now = new Date().toISOString()
      let changed = false
      for (const num of this.batch.orderedSceneNumbers) {
        const item = this.batch.items[String(num)]
        if (item && item.state === 'queued') {
          item.state = 'failed'
          item.errorCode = 'BATCH_SESSION_UNAVAILABLE'
          item.errorMessage = 'Sessão GPU não pôde ser estabelecida na cena inicial do lote.'
          item.stageLabel = 'Falhou (sessão GPU indisponível)'
          item.updatedAt = now
          this.outcomesBySceneNumber.set(num, {
            status: 'skipped',
            errorCode: 'BATCH_SESSION_UNAVAILABLE',
            errorMessage: 'Sessão GPU não pôde ser estabelecida na cena inicial do lote.',
          })
          changed = true
        }
      }
      if (changed) this.persistAndNotify()
      this.checkFinish()
      return
    }

    // Se aguardando a 1ª cena estabelecer a sessão GPU compartilhada, não abre slots 2..N ainda
    if (this.awaitingFirstSession && this.inFlightScenes.size > 0) {
      return
    }

    while (this.activeGenerationSlots < this.maxConcurrency) {
      if (this.isPausedNow() || this.isCancelledNow()) break
      if (this.awaitingFirstSession && this.inFlightScenes.size > 0) break

      const nextNum = this.batch.orderedSceneNumbers.find((num) => {
        const item = this.batch.items[String(num)]
        return Boolean(item && item.state === 'queued' && !this.inFlightScenes.has(num))
      })
      if (nextNum === undefined) break

      const scene = this.scenesByNumber.get(nextNum)
      if (!scene) break

      // Revalidação idempotente antes de despachar: se o vídeo já existe salvo em disco, marca como concluída sem regerar
      const alreadyDone = this.opts.findAlreadyCompletedAsset?.(scene) ?? null
      if (alreadyDone) {
        this.updateItem(nextNum, {
          state: 'completed',
          progressPercent: 100,
          stageLabel: 'Vídeo já salvo no Atlas',
          assetId: alreadyDone.assetId,
          localPath: alreadyDone.localPath,
          completedAt: new Date().toISOString(),
        })
        this.outcomesBySceneNumber.set(nextNum, {
          status: 'ok',
          assetId: alreadyDone.assetId,
          localPath: alreadyDone.localPath,
          confirmedUsd: 0,
        })
        continue
      }

      this.dispatchScene(scene)
    }

    this.checkFinish()
  }

  private dispatchScene(scene: TScene): void {
    const isBootstrapLeader = this.awaitingFirstSession && !this.firstSessionEstablished
    this.activeGenerationSlots += 1
    if (this.activeGenerationSlots > this.peakConcurrentGenerations) {
      this.peakConcurrentGenerations = this.activeGenerationSlots
    }
    this.inFlightScenes.add(scene.sceneNumber)

    const currentItem = this.batch.items[String(scene.sceneNumber)]
    const now = new Date().toISOString()
    this.updateItem(scene.sceneNumber, {
      state: 'preparing',
      attempts: (currentItem?.attempts ?? 0) + 1,
      progressPercent: null,
      stageLabel: `Preparando cena ${scene.sceneId}`,
      errorCode: null,
      errorMessage: null,
      startedAt: currentItem?.startedAt ?? now,
    })

    let slotHeld = true
    const releaseGenerationSlot = () => {
      if (!slotHeld) return
      slotHeld = false
      this.activeGenerationSlots = Math.max(0, this.activeGenerationSlots - 1)
      this.grantNextWaiterOrPump()
    }

    const reacquireGenerationSlot = async (): Promise<boolean> => {
      if (slotHeld) return true
      if (this.isPausedNow() || this.isCancelledNow()) return false
      if (this.activeGenerationSlots < this.maxConcurrency) {
        this.activeGenerationSlots += 1
        if (this.activeGenerationSlots > this.peakConcurrentGenerations) {
          this.peakConcurrentGenerations = this.activeGenerationSlots
        }
        slotHeld = true
        return true
      }
      const granted = await new Promise<boolean>((resolve) => {
        this.slotWaiters.push(resolve)
      })
      if (granted) {
        slotHeld = true
      }
      return granted
    }

    const notifyPodBound = (info: { podId?: string | null; gpuType?: string | null }) => {
      let changed = false
      if (info.podId !== undefined && this.batch.podId !== info.podId) {
        this.batch.podId = info.podId
        changed = true
      }
      if (info.gpuType !== undefined && this.batch.gpuType !== info.gpuType) {
        this.batch.gpuType = info.gpuType
        changed = true
      }
      if (changed) {
        this.persistAndNotify()
      }
    }

    const notifySessionReady = (info?: { podId?: string | null; gpuType?: string | null }) => {
      if (info?.podId !== undefined) this.batch.podId = info.podId
      if (info?.gpuType !== undefined) this.batch.gpuType = info.gpuType
      if (!this.firstSessionEstablished) {
        this.firstSessionEstablished = true
        this.awaitingFirstSession = false
        this.persistAndNotify()
        // Abre imediatamente os demais slots (até maxConcurrency = 3) enquanto a 1ª cena ainda está gerando!
        this.pump()
      }
    }

    const controls: ComfySceneExecutionControls = {
      onPhaseChange: (phase, info) => {
        const ts = new Date().toISOString()
        const existing = this.batch.items[String(scene.sceneNumber)]
        const patch: Partial<ComfySceneBatchItemState> = {
          state: phase,
          stageLabel: info.stageLabel,
          progressPercent: info.progressPercent,
          ...(info.providerJobId !== undefined ? { providerJobId: info.providerJobId } : {}),
        }
        if (phase === 'generating' && !existing?.generatingStartedAt) {
          patch.generatingStartedAt = ts
        } else if (phase === 'importing' && !existing?.importingStartedAt) {
          patch.importingStartedAt = ts
        }
        this.updateItem(scene.sceneNumber, patch)
      },
      releaseGenerationSlot,
      reacquireGenerationSlot,
      notifyPodBound,
      notifySessionReady,
      isPaused: () => this.isPausedNow(),
      isCancelled: () => this.isCancelledNow(),
    }

    void Promise.resolve()
      .then(() => this.opts.runScene(scene, controls))
      .then((outcome) => {
        let unlockedSession = false
        if (isBootstrapLeader && !this.firstSessionEstablished) {
          if (outcome.status === 'ok') {
            this.firstSessionEstablished = true
            this.awaitingFirstSession = false
            unlockedSession = true
          } else {
            this.firstSessionFailed = true
            this.awaitingFirstSession = false
          }
        }
        const finalState: ComfySceneDispatchState = outcome.status === 'ok' ? 'completed' : 'failed'
        this.outcomesBySceneNumber.set(scene.sceneNumber, outcome)
        this.inFlightScenes.delete(scene.sceneNumber)
        this.updateItem(scene.sceneNumber, {
          state: finalState,
          progressPercent: finalState === 'completed' ? 100 : null,
          stageLabel:
            finalState === 'completed'
              ? 'Concluído'
              : outcome.errorMessage || 'Falha na geração no ComfyUI',
          assetId: outcome.assetId ?? null,
          localPath: outcome.localPath ?? null,
          errorCode: finalState === 'completed' ? null : outcome.errorCode ?? 'COMFY_SCENE_FAILED',
          errorMessage: finalState === 'completed' ? null : outcome.errorMessage ?? 'Falha na geração.',
          completedAt: finalState === 'completed' ? new Date().toISOString() : null,
        })
        releaseGenerationSlot()
        if (unlockedSession) {
          this.pump()
        }
        this.checkFinish()
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        if (isBootstrapLeader && !this.firstSessionEstablished) {
          this.firstSessionFailed = true
          this.awaitingFirstSession = false
        }
        this.outcomesBySceneNumber.set(scene.sceneNumber, {
          status: 'failed',
          errorCode: 'COMFY_SCENE_UNEXPECTED_ERROR',
          errorMessage: msg,
        })
        this.inFlightScenes.delete(scene.sceneNumber)
        this.updateItem(scene.sceneNumber, {
          state: 'failed',
          progressPercent: null,
          stageLabel: msg,
          errorCode: 'COMFY_SCENE_UNEXPECTED_ERROR',
          errorMessage: msg,
        })
        releaseGenerationSlot()
        this.checkFinish()
      })
  }

  private checkFinish(): void {
    if (this.finished) return
    if (this.inFlightScenes.size > 0) return

    const hasQueued = this.batch.orderedSceneNumbers.some(
      (num) => this.batch.items[String(num)]?.state === 'queued',
    )
    if (hasQueued && !this.isPausedNow() && !this.isCancelledNow() && !this.firstSessionFailed) {
      return
    }

    this.finished = true
    recomputeComfySceneBatchCounters(this.batch)
    const now = new Date().toISOString()

    if (this.isPausedNow() && this.batch.pausedCount > 0) {
      this.batch.status = 'paused'
      this.batch.pausedAt = this.batch.pausedAt ?? now
      this.batch.finishedAt = null
    } else if (this.isCancelledNow() && this.batch.cancelledCount > 0 && this.batch.completedCount === 0) {
      this.batch.status = 'cancelled'
      this.batch.finishedAt = now
    } else if (this.batch.failedCount === 0 && this.batch.cancelledCount === 0 && this.batch.pausedCount === 0) {
      this.batch.status = 'completed'
      this.batch.finishedAt = now
    } else if (this.batch.completedCount > 0) {
      this.batch.status = 'partial_error'
      this.batch.finishedAt = now
    } else {
      this.batch.status = 'failed'
      this.batch.finishedAt = now
    }

    this.persistAndNotify()
    this.resolveRun?.({
      batch: this.getSnapshot(),
      peakConcurrentGenerations: this.peakConcurrentGenerations,
      peakConcurrentImporting: this.peakConcurrentImporting,
      outcomesBySceneNumber: this.outcomesBySceneNumber,
    })
  }
}
