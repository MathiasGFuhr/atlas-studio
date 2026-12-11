/**
 * Validação completa da Concorrência Controlada de Cenas ComfyUI (máximo 3 gerações simultâneas).
 *
 * Cobre obrigatoriamente os 10 cenários exigidos + contrato visual de "Mídias da Produção":
 *  1. Despacho inicial de até 3 cenas;
 *  2. Quando 1 termina, a 4ª entra automaticamente (ordem estável);
 *  3. Quando 1 falha, a próxima entra;
 *  4. Cena concluída não pode ser gerada de novo;
 *  5. Cena em `importing` não bloqueia novas gerações se houver slot disponível;
 *  6. Sair da tela e voltar não interrompe a fila;
 *  7. Pausa e retomada preservam a fila;
 *  8. Recarregar produção restaura corretamente os estados;
 *  9. Multiprojeto não mistura cenas de projetos diferentes;
 * 10. Não gerar duplicado ao clicar novamente;
 * 11. Helpers de interface ("Mídias da Produção"): labels explícitos, progresso real e contadores.
 *
 * Usa banco SQLite em memória isolado e provedores simulados (zero GPU paga, zero rede).
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
let tempRoot = ''

vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
  getUserDataPath: () => tempRoot,
}))

import { channelRepository } from '../../repositories/channelRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { ComfySceneBatchDispatcher } from './ComfySceneBatchDispatcher'
import {
  ComfyLipsyncExecutionService,
  type ActiveLipsyncGpuSession,
  type ComfyLipsyncBatchSceneInput,
} from './ComfyLipsyncExecutionService'
import { ComfyMultiProjectQueueCoordinator } from './ComfyMultiProjectQueueCoordinator'
import { isComfyGenerationBusy } from '../../../renderer/components/aiStudio/studio/studioDomain'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'
import { RunpodTempPodRegistry } from './RunpodTempPodRegistry'
import {
  COMFY_SCENE_STATE_LABELS,
  createInitialComfySceneBatch,
  type ComfySceneBatchRecord,
} from '../../../shared/aiStudio/comfySceneBatch'
import {
  computeComfyMediaCounters,
  resolveSceneCardProgress,
  resolveSceneVideoStatusUi,
  type StudioSceneViewModel,
} from '../../../renderer/components/aiStudio/studio/studioDomain'

interface Deferred<T = void> {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function waitFor(fn: () => boolean, timeoutMs = 8_000, label = 'condição'): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (fn()) return
    await new Promise((r) => setTimeout(r, 10))
  }
  throw new Error(`Timeout aguardando ${label} após ${timeoutMs}ms`)
}

function writeDummyFile(filePath: string, content: string): string {
  fs.mkdirSync(path.dirname(filePath), { recursive: true })
  fs.writeFileSync(filePath, content)
  return filePath
}

function seedProjectRun(owner: string, name: string, sceneCount: number) {
  const folder = path.join(tempRoot, name.replace(/[^a-z0-9]/gi, '_'))
  const channel = channelRepository.create({ name: `Canal ${name}`, description: '' })
  const project = projectRepository.create({
    name,
    description: `Produção ${name}`,
    projectType: 'music',
    channelId: channel.id,
    projectFolderPath: folder,
  })
  const run = aiStudioRepository.createRun({
    ownerUserId: owner,
    projectId: project.id,
    channelId: channel.id,
    aspectRatio: '16:9',
    imageModel: 'Nano Banana 2.1',
    autonomyLevel: 'autonomous_bounded',
    lipsyncWorkflowPreset: 'ltx-2.3-hq-a',
  })

  const scenes: ComfyLipsyncBatchSceneInput[] = []
  for (let i = 1; i <= sceneCount; i += 1) {
    const sceneId = `V${String(i).padStart(2, '0')}`
    const imagePath = writeDummyFile(path.join(folder, '06_Frames', `${sceneId}.png`), `PNG-${name}-${sceneId}`)
    const audioPath = writeDummyFile(path.join(folder, '05_Audio', `${sceneId}.wav`), `WAV-${name}-${sceneId}`)
    scenes.push({
      requestId: `req-${name}-${sceneId}`,
      sceneNumber: i,
      sceneId,
      prompt: `Singer performing ${sceneId}`,
      imagePath,
      audioPath,
      audioDurationSec: 5,
      ltxInputBinding: {
        runId: run.id,
        sceneNumber: i,
        sceneId,
        frameAssetId: `frame-${name}-${i}`,
        imagePath,
        imageSha256: crypto.createHash('sha256').update(`PNG-${name}-${sceneId}`).digest('hex'),
        audioPath,
        audioSha256: crypto.createHash('sha256').update(`WAV-${name}-${sceneId}`).digest('hex'),
        audioDurationSec: 5,
        editStartSec: (i - 1) * 4,
        editEndSec: i * 4,
        genStartSec: (i - 1) * 4,
        genEndSec: i * 4 + 1,
        syncOffsetSec: 0.5,
        preparedNewAudio: false,
      } as never,
    })
  }

  return { channel, project, run, folder, scenes }
}

/**
 * Subclasse controlada do `ComfyLipsyncExecutionService` que simula as 3 fases reais de cada cena
 * (`preparing` -> `generating` -> libera slot -> `importing` -> grava MP4 real em disco e SQLite),
 * com barreiras por cena para validar concorrência exata, importação paralela sem bloqueio, falhas e pausa.
 */
class ControlledComfyLipsyncService extends ComfyLipsyncExecutionService {
  readonly startedGenerationOrder: Array<{ runId: string; sceneNumber: number; sceneId: string; requestId: string }> = []
  readonly generationCountByKey = new Map<string, number>()
  readonly genGates = new Map<string, Deferred<void>>()
  readonly importGates = new Map<string, Deferred<void>>()
  readonly failScenes = new Set<string>()
  readonly activeGeneratingNow = new Set<string>()
  readonly activeImportingNow = new Set<string>()
  maxConcurrentGeneratingObserved = 0
  maxConcurrentImportingObserved = 0
  teardownCalls = 0
  teardownWhileImporting = false
  autoResolveDelayMs = 15

  constructor() {
    super({
      watchdog: {
        stopPilotPod: async () => null,
        listLeases: () => [],
      } as never,
    })
  }

  private sceneKey(runId: string, sceneNumber: number): string {
    return `${runId}:${sceneNumber}`
  }

  gateGeneration(runId: string, sceneNumber: number): Deferred<void> {
    const key = this.sceneKey(runId, sceneNumber)
    const d = createDeferred<void>()
    this.genGates.set(key, d)
    return d
  }

  gateImport(runId: string, sceneNumber: number): Deferred<void> {
    const key = this.sceneKey(runId, sceneNumber)
    const d = createDeferred<void>()
    this.importGates.set(key, d)
    return d
  }

  markFail(runId: string, sceneNumber: number): void {
    this.failScenes.add(this.sceneKey(runId, sceneNumber))
  }

  override async executeLipsyncGeneration(
    input: Parameters<ComfyLipsyncExecutionService['executeLipsyncGeneration']>[0],
  ) {
    const key = this.sceneKey(input.runId, input.sceneNumber)
    this.generationCountByKey.set(key, (this.generationCountByKey.get(key) ?? 0) + 1)
    this.startedGenerationOrder.push({
      runId: input.runId,
      sceneNumber: input.sceneNumber,
      sceneId: input.sceneId,
      requestId: input.requestId,
    })

    // Estabelece sessão GPU compartilhada do lote (simulada)
    const sess: ActiveLipsyncGpuSession = {
      comfyUrl: `http://simulated-comfy-${input.runId}`,
      authToken: 'sim-token',
      selectedPod: {
        id: `pod-${input.runId}`,
        name: `atlas-sim-${input.runId}`,
        status: 'RUNNING',
        gpuType: 'RTX 6000 Ada',
        vramGb: 48,
        costPerHr: 0.77,
        comfyUrl: `http://simulated-comfy-${input.runId}`,
      },
      runpodClient: null,
      startedPodId: null,
      createdTempPodId: null,
      createdTempPodName: null,
      provisioningReport: null,
      leaseAccruedUsdAtStart: 0,
    }
    input.onSessionState?.(sess)

    input.onPhaseChange?.('preparing', {
      stageLabel: `Preparando ${input.sceneId}`,
      progressPercent: 10,
    })

    this.activeGeneratingNow.add(key)
    if (this.activeGeneratingNow.size > this.maxConcurrentGeneratingObserved) {
      this.maxConcurrentGeneratingObserved = this.activeGeneratingNow.size
    }

    input.onPhaseChange?.('generating', {
      stageLabel: `Renderizando ${input.sceneId} no ComfyUI`,
      progressPercent: 45,
      providerJobId: `prompt-${input.requestId}`,
    })

    const genGate = this.genGates.get(key)
    if (genGate) {
      await genGate.promise
    } else {
      await new Promise((r) => setTimeout(r, this.autoResolveDelayMs))
    }

    this.activeGeneratingNow.delete(key)

    if (this.failScenes.has(key)) {
      input.onGenerationSlotReleased?.()
      return {
        status: 'retryable_error',
        requestId: input.requestId,
        error: {
          code: 'SIMULATED_COMFY_FAILURE',
          message: `Falha simulada na cena ${input.sceneId}`,
        },
      } as never
    }

    // Fim da geração no ComfyUI -> entra em `importing` e LIBERA o slot de geração imediatamente!
    this.activeImportingNow.add(key)
    if (this.activeImportingNow.size > this.maxConcurrentImportingObserved) {
      this.maxConcurrentImportingObserved = this.activeImportingNow.size
    }

    input.onPhaseChange?.('importing', {
      stageLabel: `Importando ${input.sceneId} para o Atlas`,
      progressPercent: 85,
      providerJobId: `prompt-${input.requestId}`,
    })
    input.onGenerationSlotReleased?.()

    const importGate = this.importGates.get(key)
    if (importGate) {
      await importGate.promise
    } else {
      await new Promise((r) => setTimeout(r, this.autoResolveDelayMs))
    }

    this.activeImportingNow.delete(key)

    const outPath = writeDummyFile(
      path.join(tempRoot, 'outputs', input.runId, `${input.sceneId}_${input.requestId}.mp4`),
      `MP4-DATA-${input.runId}-${input.sceneId}`,
    )
    const asset = aiStudioRepository.saveSceneAsset({
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      sceneNumber: input.sceneNumber,
      sceneId: input.sceneId,
      assetRole: 'lipsync_video',
      version: this.generationCountByKey.get(key) ?? 1,
      localPath: outPath,
      relativePath: `07_Videos/${path.basename(outPath)}`,
      sha256: crypto.createHash('sha256').update(outPath).digest('hex'),
      fileSize: 64,
      mimeType: 'video/mp4',
      provider: 'comfy_runpod_simulated',
      modelUsed: 'ltx-2.3-hq-a',
      promptUsed: input.prompt,
      approvalStatus: 'approved',
    } as never)

    return {
      status: 'ok',
      requestId: input.requestId,
      cost: { confirmedUsd: 0.05 },
      data: { asset },
    } as never
  }

  override async teardownRetainedSession(
    sess: ActiveLipsyncGpuSession,
    opts: { reason: string; terminateTemporaryPod?: boolean },
  ) {
    this.teardownCalls += 1
    if (this.activeImportingNow.size > 0) {
      this.teardownWhileImporting = true
    }
    return super.teardownRetainedSession(sess, opts)
  }
}

describe('Concorrência Controlada de Cenas ComfyUI (Máximo 3)', { timeout: 25_000 }, () => {
  const owner = 'owner-concurrency-test'

  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-comfy-concurrency-'))
    activeDb = await createIsolatedTestDb()
  })

  afterEach(() => {
    activeDb = null
    fs.rmSync(tempRoot, { recursive: true, force: true })
  })

  it('Cenários 1 e 2: despacha inicialmente até 3 cenas, mantém demais em "Na fila" e libera a 4ª automaticamente em ordem estável', async () => {
    const { project, run, scenes } = seedProjectRun(owner, 'Proj_C1_C2', 6)
    const service = new ControlledComfyLipsyncService()
    const gates = scenes.map((s) => service.gateGeneration(run.id, s.sceneNumber))

    let latestBatch: ComfySceneBatchRecord | null = null
    const batchPromise = service.executeLipsyncBatch({
      batchId: 'batch-c1-c2',
      batchRequestId: 'req-c1-c2',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes,
      onBatchProgress: (b) => {
        latestBatch = b
      },
    })

    // 1. Aguarda exatamente 3 cenas em geração simultânea
    await waitFor(
      () => service.activeGeneratingNow.size === 3 && latestBatch?.activeGeneratingCount === 3,
      5_000,
      '3 cenas iniciais em geração',
    )
    expect(service.startedGenerationOrder.map((s) => s.sceneNumber)).toEqual([1, 2, 3])
    expect(latestBatch!.activeGeneratingCount).toBe(3)
    expect(latestBatch!.queuedCount).toBe(3)
    expect(latestBatch!.items['1']?.state).toBe('generating')
    expect(latestBatch!.items['2']?.state).toBe('generating')
    expect(latestBatch!.items['3']?.state).toBe('generating')
    expect(latestBatch!.items['4']?.state).toBe('queued')
    expect(latestBatch!.items['5']?.state).toBe('queued')
    expect(latestBatch!.items['6']?.state).toBe('queued')

    // 2. Quando 1 termina (cena 2), a 4ª entra automaticamente preservando ordem estável
    gates[1]!.resolve()
    await waitFor(() => service.startedGenerationOrder.some((s) => s.sceneNumber === 4), 5_000, 'cena 4 entrar')
    expect(service.startedGenerationOrder.map((s) => s.sceneNumber)).toEqual([1, 2, 3, 4])
    expect(service.maxConcurrentGeneratingObserved).toBe(3)

    // Libera as demais e valida conclusão integral
    gates[0]!.resolve()
    gates[2]!.resolve()
    await waitFor(() => service.startedGenerationOrder.length === 6, 5_000, 'cenas 5 e 6 entrarem')
    expect(service.startedGenerationOrder.map((s) => s.sceneNumber)).toEqual([1, 2, 3, 4, 5, 6])

    gates[3]!.resolve()
    gates[4]!.resolve()
    gates[5]!.resolve()

    const res = await batchPromise
    expect(res.status).toBe('ok')
    expect(res.completedCount).toBe(6)
    expect(res.failedCount).toBe(0)
    expect(res.peakConcurrentGenerations).toBe(3)
    expect(service.maxConcurrentGeneratingObserved).toBe(3)
  })

  it('Cenário 3: quando 1 cena falha, libera o slot imediatamente e a próxima entra sem travar a fila', async () => {
    const { project, run, scenes } = seedProjectRun(owner, 'Proj_C3', 5)
    const service = new ControlledComfyLipsyncService()
    service.markFail(run.id, 2)

    const g1 = service.gateGeneration(run.id, 1)
    const g2 = service.gateGeneration(run.id, 2)
    const g3 = service.gateGeneration(run.id, 3)

    const batchPromise = service.executeLipsyncBatch({
      batchId: 'batch-c3',
      batchRequestId: 'req-c3',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes,
    })

    await waitFor(() => service.activeGeneratingNow.size === 3, 5_000, '3 cenas rodando')
    // Cena 2 falha -> cena 4 entra automaticamente mesmo com cenas 1 e 3 ainda gerando
    g2.resolve()
    await waitFor(() => service.startedGenerationOrder.some((s) => s.sceneNumber === 4), 5_000, 'cena 4 após falha da 2')
    expect(service.activeGeneratingNow.has(`${run.id}:1`)).toBe(true)
    expect(service.activeGeneratingNow.has(`${run.id}:3`)).toBe(true)

    g1.resolve()
    g3.resolve()

    const res = await batchPromise
    expect(res.status).toBe('partial_error')
    expect(res.completedCount).toBe(4)
    expect(res.failedCount).toBe(1)
    expect(res.sceneBatch?.items['2']?.state).toBe('failed')
    expect(res.sceneBatch?.items['4']?.state).toBe('completed')
    expect(res.sceneBatch?.items['5']?.state).toBe('completed')
    expect(service.maxConcurrentGeneratingObserved).toBe(3)
  })

  it('Cenário 4: cena já concluída (com vídeo final salvo em disco) nunca é gerada novamente', async () => {
    const { project, run, folder, scenes } = seedProjectRun(owner, 'Proj_C4', 4)

    // Salva vídeos finais já concluídos em disco para cenas 1 e 2
    for (const num of [1, 2]) {
      const mp4 = writeDummyFile(path.join(folder, '07_Videos', `V0${num}_final.mp4`), `EXISTING-MP4-${num}`)
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner,
        projectId: project.id,
        runId: run.id,
        sceneNumber: num,
        sceneId: `V0${num}`,
        assetRole: 'lipsync_video',
        version: 1,
        localPath: mp4,
        relativePath: `07_Videos/V0${num}_final.mp4`,
        sha256: `sha-existing-${num}`,
        fileSize: 32,
        mimeType: 'video/mp4',
        provider: 'comfy_runpod_simulated',
        modelUsed: 'ltx-2.3-hq-a',
        promptUsed: 'p',
        approvalStatus: 'approved',
      } as never)
    }

    const service = new ControlledComfyLipsyncService()
    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: service,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })

    // Enfileira todas as 4 cenas: apenas 3 e 4 devem gerar
    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      projectName: project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes,
    })

    await waitFor(() => !coordinator.isRunning() && service.startedGenerationOrder.length === 2, 6_000, 'conclusão de 3 e 4')
    expect(service.startedGenerationOrder.map((s) => s.sceneNumber).sort()).toEqual([3, 4])
    expect(service.generationCountByKey.get(`${run.id}:1`) ?? 0).toBe(0)
    expect(service.generationCountByKey.get(`${run.id}:2`) ?? 0).toBe(0)

    // Solicita novamente todas as 4 cenas (agora 1..4 concluídas em disco): 0 novas gerações!
    const again = coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      projectName: project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes,
    })
    expect(again.status).toBe('completed')
    expect(service.startedGenerationOrder).toHaveLength(2)
  })

  it('Cenário 5: cena em importing NÃO bloqueia novas gerações quando há slot livre (e teardown aguarda importação)', async () => {
    const { project, run, scenes } = seedProjectRun(owner, 'Proj_C5', 5)
    const service = new ControlledComfyLipsyncService()

    const g1 = service.gateGeneration(run.id, 1)
    const g2 = service.gateGeneration(run.id, 2)
    const g3 = service.gateGeneration(run.id, 3)
    const g4 = service.gateGeneration(run.id, 4)
    const g5 = service.gateGeneration(run.id, 5)
    const imp1 = service.gateImport(run.id, 1)
    const imp2 = service.gateImport(run.id, 2)

    let snap: ComfySceneBatchRecord | null = null
    const batchPromise = service.executeLipsyncBatch({
      batchId: 'batch-c5',
      batchRequestId: 'req-c5',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      scenes,
      onBatchProgress: (b) => {
        snap = b
      },
    })

    // 1. Cenas 1, 2, 3 gerando no ComfyUI
    await waitFor(() => service.activeGeneratingNow.size === 3, 5_000, '3 gerando')

    // 2. Cena 1 conclui geração e fica travada em `importing` -> cena 4 DEVE entrar imediatamente em `generating`!
    g1.resolve()
    await waitFor(
      () =>
        service.activeImportingNow.has(`${run.id}:1`) &&
        service.activeGeneratingNow.has(`${run.id}:4`) &&
        service.activeGeneratingNow.size === 3,
      5_000,
      'cena 4 gerando enquanto cena 1 está importando',
    )
    expect(snap!.items['1']?.state).toBe('importing')
    expect(snap!.items['4']?.state).toBe('generating')
    expect(snap!.activeGeneratingCount).toBe(3)
    expect(snap!.importingCount).toBe(1)
    expect(snap!.inProgressCount).toBe(4)

    // 3. Cena 2 também entra em `importing` -> cena 5 entra imediatamente (2 importando + 3 gerando simultaneamente!)
    g2.resolve()
    await waitFor(
      () =>
        service.activeImportingNow.size === 2 &&
        service.activeGeneratingNow.has(`${run.id}:5`) &&
        service.activeGeneratingNow.size === 3,
      5_000,
      'cena 5 gerando com cenas 1 e 2 importando',
    )
    expect(snap!.activeGeneratingCount).toBe(3)
    expect(snap!.importingCount).toBe(2)
    expect(snap!.inProgressCount).toBe(5)

    // Libera gerações 3, 4, 5 enquanto 1 e 2 ainda importam -> teardown NÃO pode ocorrer antes das importações!
    g3.resolve()
    g4.resolve()
    g5.resolve()
    await waitFor(() => snap!.completedCount === 3 && snap!.importingCount === 2, 5_000, '3 concluídas e 2 importando')
    expect(service.teardownCalls).toBe(0)

    // Libera importações 1 e 2
    imp1.resolve()
    imp2.resolve()

    const res = await batchPromise
    expect(res.status).toBe('ok')
    expect(res.completedCount).toBe(5)
    expect(res.peakConcurrentGenerations).toBe(3)
    expect(res.peakConcurrentImporting).toBeGreaterThanOrEqual(2)
    expect(service.teardownWhileImporting).toBe(false)
    expect(service.maxConcurrentGeneratingObserved).toBe(3)
  })

  it('Cenário 6: sair da tela e voltar não interrompe a fila (execução 100% independente de UI aberta)', async () => {
    const { project, run, scenes } = seedProjectRun(owner, 'Proj_C6', 5)
    const service = new ControlledComfyLipsyncService()
    const g1 = service.gateGeneration(run.id, 1)
    const g2 = service.gateGeneration(run.id, 2)
    const g3 = service.gateGeneration(run.id, 3)

    let uiSubscribed = true
    const uiEventsWhileMounted: number[] = []

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: service,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })
    const orchestrator = new AiStudioProductionOrchestrator({
      comfyCoordinator: coordinator,
      callbacks: {
        onRunUpdated: () => {
          if (uiSubscribed) uiEventsWhileMounted.push(Date.now())
        },
      },
    })

    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      projectName: project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes,
    })

    await waitFor(() => service.activeGeneratingNow.size === 3, 5_000, '3 cenas iniciadas')

    // Simula o usuário saindo da tela (desmontagem de componente / sem polling da UI)
    uiSubscribed = false
    g1.resolve()
    await waitFor(() => service.startedGenerationOrder.some((s) => s.sceneNumber === 4), 5_000, 'cena 4 despachada com tela fechada')

    // Simula o usuário voltando para a tela e carregando o snapshot atual
    uiSubscribed = true
    const midSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(midSnap.comfySceneBatch).not.toBeNull()
    expect(midSnap.comfySceneBatch!.status).toBe('running')
    // Gerando de verdade: o lote está vivo → os botões de gerar ficam indisponíveis.
    expect(midSnap.comfyGenerationAlive).toBe(true)
    expect(isComfyGenerationBusy(midSnap)).toBe(true)
    // Outra instância do Atlas lendo o mesmo banco vê o lote marcado "running", mas sem nada vivo nela:
    // é o caso do lote que sobrou de antes de um reinício ou travou — os botões NÃO ficam bloqueados.
    const staleView = new AiStudioProductionOrchestrator({
      comfyCoordinator: new ComfyMultiProjectQueueCoordinator({ runner: service, tempPodRegistry: new RunpodTempPodRegistry() }),
    }).getWorkspaceSnapshot(run.id, owner)
    expect(staleView.comfySceneBatch?.status).toBe('running')
    expect(staleView.comfyGenerationAlive).toBe(false)
    expect(isComfyGenerationBusy(staleView)).toBe(false)
    expect(midSnap.comfySceneBatch!.inProgressCount).toBeGreaterThanOrEqual(2)

    g2.resolve()
    g3.resolve()
    await waitFor(() => !coordinator.isRunning(), 6_000, 'fila concluída após retorno')

    const finalSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(finalSnap.comfySceneBatch?.status).toBe('completed')
    expect(finalSnap.comfySceneBatch?.completedCount).toBe(5)
    expect(isComfyGenerationBusy(finalSnap)).toBe(false)
  })

  it('Cenário 7: pausa bloqueia novos disparos preservando cenas em andamento; retomada continua de onde parou sem regerar concluídas', async () => {
    const { project, run, scenes } = seedProjectRun(owner, 'Proj_C7', 6)
    const service = new ControlledComfyLipsyncService()
    const g1 = service.gateGeneration(run.id, 1)
    const g2 = service.gateGeneration(run.id, 2)
    const g3 = service.gateGeneration(run.id, 3)

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: service,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })
    const orchestrator = new AiStudioProductionOrchestrator({
      comfyCoordinator: coordinator,
    })

    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      projectName: project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes,
    })

    // 1..3 em geração, 4..6 na fila
    await waitFor(() => service.activeGeneratingNow.size === 3, 5_000, 'cenas 1..3 em geração')

    // Pausa a produção: 4..6 viram `paused`, 1..3 seguem até concluir!
    const pausedSnap = orchestrator.pauseRun(run.id, owner)
    expect(pausedSnap.comfySceneBatch?.status).toBe('paused')
    expect(pausedSnap.comfySceneBatch?.items['4']?.state).toBe('paused')
    expect(pausedSnap.comfySceneBatch?.items['5']?.state).toBe('paused')
    expect(pausedSnap.comfySceneBatch?.items['6']?.state).toBe('paused')

    // Libera cenas 1..3 em curso -> devem concluir, e NENHUMA cena 4..6 pode disparar enquanto pausado!
    g1.resolve()
    g2.resolve()
    g3.resolve()
    await waitFor(() => !coordinator.isRunning(), 6_000, 'lote pausar após concluir 1..3')

    expect(service.startedGenerationOrder.map((s) => s.sceneNumber).sort()).toEqual([1, 2, 3])
    const afterPauseSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(afterPauseSnap.comfySceneBatch?.status).toBe('paused')
    expect(afterPauseSnap.comfySceneBatch?.completedCount).toBe(3)
    expect(afterPauseSnap.comfySceneBatch?.pausedCount).toBe(3)

    // Retoma a produção: apenas 4..6 devem executar; 1..3 não podem ser geradas de novo!
    orchestrator.resumeRun(run.id, owner)
    await waitFor(
      () =>
        !coordinator.isRunning() &&
        (aiStudioRepository.getLatestComfySceneBatchByRun(run.id, owner)?.completedCount ?? 0) === 6,
      6_000,
      'retomada concluir cenas 4..6',
    )

    expect(service.startedGenerationOrder.map((s) => s.sceneNumber)).toEqual([1, 2, 3, 4, 5, 6])
    for (let n = 1; n <= 6; n += 1) {
      expect(service.generationCountByKey.get(`${run.id}:${n}`)).toBe(1)
    }
    const doneSnap = orchestrator.getWorkspaceSnapshot(run.id, owner)
    expect(doneSnap.comfySceneBatch?.status).toBe('completed')
    expect(doneSnap.comfySceneBatch?.completedCount).toBe(6)
  })

  it('Cenário 8: recarregar produção (nova instância/boot) restaura corretamente estados persistidos e reconcilia discos', async () => {
    const { project, run, folder, scenes } = seedProjectRun(owner, 'Proj_C8', 4)

    // Simula persistência anterior de um lote interrompido no meio (cena 1 salva em disco, 2 gerando, 3 na fila, 4 falhou)
    const mp4Scene1 = writeDummyFile(path.join(folder, '07_Videos', 'V01_saved.mp4'), 'MP4-SAVED-1')
    const savedAsset1 = aiStudioRepository.saveSceneAsset({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      sceneNumber: 1,
      sceneId: 'V01',
      assetRole: 'lipsync_video',
      version: 1,
      localPath: mp4Scene1,
      relativePath: '07_Videos/V01_saved.mp4',
      sha256: 'sha-c8-1',
      fileSize: 16,
      mimeType: 'video/mp4',
      provider: 'comfy_runpod_simulated',
      modelUsed: 'ltx-2.3-hq-a',
      promptUsed: 'p',
      approvalStatus: 'approved',
    } as never)

    const persistedBatch = createInitialComfySceneBatch({
      batchId: 'batch-reload-c8',
      batchRequestId: 'req-reload-c8',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      workflowPreset: 'ltx-2.3-hq-a',
      maxConcurrency: 3,
      status: 'running',
      scenes: scenes.map((s) => ({
        sceneNumber: s.sceneNumber,
        sceneId: s.sceneId,
        requestId: s.requestId,
      })),
    })
    // Simula estado no instante do crash: cena 1 ainda marcava `importing` (mas o arquivo já salvou!), cena 2 `generating`, cena 3 `queued`, cena 4 `failed`
    persistedBatch.items['1']!.state = 'importing'
    persistedBatch.items['2']!.state = 'generating'
    persistedBatch.items['3']!.state = 'queued'
    persistedBatch.items['4']!.state = 'failed'
    persistedBatch.items['4']!.errorMessage = 'Timeout temporário'
    aiStudioRepository.saveComfySceneBatch(persistedBatch)

    persistentProductionQueueStore.enqueueItem({
      id: 'batch-reload-c8',
      queueKind: 'comfy_lipsync',
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      status: 'running',
      workflowPreset: 'ltx-2.3-hq-a',
      payload: {
        batchRequestId: 'req-reload-c8',
        ownerUserId: owner,
        projectId: project.id,
        runId: run.id,
        spec: {
          workflowPreset: 'ltx-2.3-hq-a',
          workflowProfileId: 'ltx23-hq-a',
          dockerImage: 'img',
          gpuAllowlist: [],
          useNetworkVolume: true,
          networkVolumeId: null,
          dataCenterIds: [],
          allowTemporaryPodCreation: false,
          terminateTemporaryPodOnFinish: true,
          maxConcurrency: 3,
        },
        authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
        autonomousApproval: true,
        maxQcRegenerationsPerScene: 1,
        scenes,
      },
    })

    // Nova instância limpa do coordenador + orquestrador (simulando reinicialização / reload da produção)
    const freshCoordinator = new ComfyMultiProjectQueueCoordinator({
      runner: new ControlledComfyLipsyncService(),
      tempPodRegistry: new RunpodTempPodRegistry(),
    })
    freshCoordinator.recoverOnBoot({ autoStart: false })
    const freshOrchestrator = new AiStudioProductionOrchestrator({
      comfyCoordinator: freshCoordinator,
    })

    const restoredSnap = freshOrchestrator.getWorkspaceSnapshot(run.id, owner)
    const batch = restoredSnap.comfySceneBatch
    expect(batch).not.toBeNull()
    expect(batch!.batchId).toBe('batch-reload-c8')
    // Cena 1 foi reconciliada para `completed` pelo arquivo já salvo em disco
    expect(batch!.items['1']?.state).toBe('completed')
    expect(batch!.items['1']?.assetId).toBe(savedAsset1.id)
    // Cena 2 (interrompida em `generating`) voltou para `queued` pronta para retomar
    expect(batch!.items['2']?.state).toBe('queued')
    expect(batch!.items['3']?.state).toBe('queued')
    // Cena 4 preservou `failed` e o diagnóstico
    expect(batch!.items['4']?.state).toBe('failed')
    expect(batch!.items['4']?.errorMessage).toBe('Timeout temporário')
    expect(batch!.completedCount).toBe(1)
    expect(batch!.queuedCount).toBe(2)
    expect(batch!.failedCount).toBe(1)
  })

  it('Cenário 9: multiprojeto isola concorrência, estados e assets sem misturar cenas de projetos diferentes', async () => {
    const projA = seedProjectRun(owner, 'Projeto_Alpha', 4)
    const projB = seedProjectRun(owner, 'Projeto_Beta', 4)
    const service = new ControlledComfyLipsyncService()
    service.autoResolveDelayMs = 15

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: service,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })
    const orchestrator = new AiStudioProductionOrchestrator({ comfyCoordinator: coordinator })

    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: projA.project.id,
      runId: projA.run.id,
      projectName: projA.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: projA.scenes,
      priority: 10,
    })
    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: projB.project.id,
      runId: projB.run.id,
      projectName: projB.project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: projB.scenes,
      priority: 20,
    })

    await waitFor(
      () =>
        !coordinator.isRunning() &&
        (aiStudioRepository.getLatestComfySceneBatchByRun(projB.run.id, owner)?.status === 'completed'),
      8_000,
      'ambos projetos concluírem na fila multiprojeto',
    )

    const snapA = orchestrator.getWorkspaceSnapshot(projA.run.id, owner)
    const snapB = orchestrator.getWorkspaceSnapshot(projB.run.id, owner)

    expect(snapA.comfySceneBatch?.runId).toBe(projA.run.id)
    expect(snapA.comfySceneBatch?.projectId).toBe(projA.project.id)
    expect(snapA.comfySceneBatch?.completedCount).toBe(4)
    expect(snapB.comfySceneBatch?.runId).toBe(projB.run.id)
    expect(snapB.comfySceneBatch?.projectId).toBe(projB.project.id)
    expect(snapB.comfySceneBatch?.completedCount).toBe(4)

    // Nenhum asset do Projeto A vazou para o Projeto B e vice-versa
    const assetsA = aiStudioRepository.listSceneAssetsByRun(projA.run.id, owner)
    const assetsB = aiStudioRepository.listSceneAssetsByRun(projB.run.id, owner)
    expect(assetsA).toHaveLength(4)
    expect(assetsB).toHaveLength(4)
    expect(assetsA.every((a) => a.projectId === projA.project.id && a.localPath.includes(projA.run.id))).toBe(true)
    expect(assetsB.every((a) => a.projectId === projB.project.id && a.localPath.includes(projB.run.id))).toBe(true)
    // Concorrência nunca ultrapassou 3 em nenhum momento
    expect(service.maxConcurrentGeneratingObserved).toBeLessThanOrEqual(3)
    expect(service.maxConcurrentGeneratingObserved).toBe(3)
  })

  it('Cenário 10: clicar novamente durante execução ou fila não gera duplicado e anexa apenas cenas novas', async () => {
    const { project, run, scenes } = seedProjectRun(owner, 'Proj_C10', 6)
    const service = new ControlledComfyLipsyncService()
    const g1 = service.gateGeneration(run.id, 1)
    const g2 = service.gateGeneration(run.id, 2)
    const g3 = service.gateGeneration(run.id, 3)

    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: service,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })

    const initial5 = scenes.slice(0, 5)
    const first = coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      projectName: project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: initial5,
    })

    await waitFor(() => service.activeGeneratingNow.size === 3, 5_000, '3 cenas rodando')

    // Cliques repetidos com as mesmas 5 cenas + um clique adicionando cena 6
    const dupClick1 = coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      projectName: project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes: initial5,
    })
    const dupClick2 = coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      projectName: project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: false,
      authorization: { confirmedPaidGpuCost: true, confirmedAtIso: new Date().toISOString() },
      scenes, // inclui cena 6 nova + 1..5 já em curso/na fila
    })

    // Mesmo item de fila reutilizado (zero lote duplicado!)
    expect(dupClick1.id).toBe(first.id)
    expect(dupClick2.id).toBe(first.id)
    expect(
      persistentProductionQueueStore.listItems({ queueKind: 'comfy_lipsync', runId: run.id }),
    ).toHaveLength(1)

    g1.resolve()
    g2.resolve()
    g3.resolve()
    await waitFor(() => !coordinator.isRunning(), 6_000, 'conclusão de todas 6 sem duplicatas')

    // Cada cena 1..6 gerada EXATAMENTE 1 vez
    for (let n = 1; n <= 6; n += 1) {
      expect(service.generationCountByKey.get(`${run.id}:${n}`)).toBe(1)
    }
    expect(service.startedGenerationOrder).toHaveLength(6)
  })

  it('UI ("Mídias da Produção"): traduz todos os estados, progresso real e contadores consolidados', () => {
    const batch = createInitialComfySceneBatch({
      batchId: 'ui-batch',
      batchRequestId: 'ui-req',
      ownerUserId: owner,
      projectId: 'p-ui',
      runId: 'r-ui',
      workflowPreset: 'ltx-2.3-hq-a',
      maxConcurrency: 3,
      status: 'running',
      scenes: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => ({
        sceneNumber: n,
        sceneId: `V0${n}`,
        requestId: `req-${n}`,
      })),
    })

    batch.items['1']!.state = 'completed'
    batch.items['1']!.progressPercent = 100
    batch.items['2']!.state = 'importing'
    batch.items['2']!.progressPercent = 88
    batch.items['3']!.state = 'generating'
    batch.items['3']!.progressPercent = 54
    batch.items['4']!.state = 'generating'
    batch.items['4']!.progressPercent = 22
    batch.items['5']!.state = 'preparing'
    batch.items['5']!.progressPercent = null
    batch.items['6']!.state = 'queued'
    batch.items['7']!.state = 'queued'
    batch.items['8']!.state = 'failed'
    batch.items['8']!.errorMessage = 'Erro simulado ComfyUI'

    const mkVm = (sceneNumber: number): StudioSceneViewModel =>
      ({
        sceneNumber,
        sceneId: `V0${sceneNumber}`,
        category: 'VOCAL_PERFORMANCE',
        videoEngine: 'comfy_ltx25',
        videoStatus: 'missing',
        latestVideo: null,
        activeJob: null,
      }) as unknown as StudioSceneViewModel

    const vms = [1, 2, 3, 4, 5, 6, 7, 8].map(mkVm)

    expect(resolveSceneVideoStatusUi(vms[0]!, null, true, batch.items['1'])?.label).toBe('Concluído')
    expect(resolveSceneVideoStatusUi(vms[1]!, null, true, batch.items['2'])?.label).toBe('Importando para o Atlas')
    expect(resolveSceneVideoStatusUi(vms[2]!, null, true, batch.items['3'])?.label).toBe('Gerando no ComfyUI')
    expect(resolveSceneVideoStatusUi(vms[4]!, null, true, batch.items['5'])?.label).toBe('Preparando')
    expect(resolveSceneVideoStatusUi(vms[5]!, null, true, batch.items['6'])?.label).toBe('Na fila')
    expect(resolveSceneVideoStatusUi(vms[7]!, null, true, batch.items['8'])?.label).toBe('Falhou')

    // Progresso real só aparece quando numérico; `queued`/`preparing` sem % mantém `null`
    expect(resolveSceneCardProgress(vms[2]!, null, batch)).toMatchObject({
      label: COMFY_SCENE_STATE_LABELS.generating,
      percent: 54,
    })
    expect(resolveSceneCardProgress(vms[1]!, null, batch)).toMatchObject({
      label: COMFY_SCENE_STATE_LABELS.importing,
      percent: 88,
    })
    expect(resolveSceneCardProgress(vms[5]!, null, batch)).toMatchObject({
      label: COMFY_SCENE_STATE_LABELS.queued,
      percent: null,
    })

    // Contadores: 3 gerando (3,4,5) + 1 importando (2) = 4 em andamento; 2 na fila (6,7); 1 concluída (1); 1 falha (8)
    const counters = computeComfyMediaCounters(vms, batch)
    expect(counters.maxConcurrency).toBe(3)
    expect(counters.generatingCount).toBe(3)
    expect(counters.importingCount).toBe(1)
    expect(counters.inProgressCount).toBe(4)
    expect(counters.queuedCount).toBe(2)
    expect(counters.completedCount).toBe(1)
    expect(counters.failedCount).toBe(1)
  })

  it('ComfySceneBatchDispatcher unitário: rejeita duplicatas internas na lista de entrada e mantém invariante <= 3', async () => {
    const dispatched: number[] = []
    const dispatcher = new ComfySceneBatchDispatcher({
      batchId: 'unit-disp',
      batchRequestId: 'unit-req',
      ownerUserId: owner,
      projectId: 'p',
      runId: 'r',
      workflowPreset: 'ltx-2.3-hq-a',
      maxConcurrency: 99, // clamped para 3
      scenes: [
        { sceneNumber: 1, sceneId: 'V01', requestId: 'r1' },
        { sceneNumber: 1, sceneId: 'V01', requestId: 'r1-dup' },
        { sceneNumber: 2, sceneId: 'V02', requestId: 'r2' },
        { sceneNumber: 3, sceneId: 'V03', requestId: 'r3' },
        { sceneNumber: 4, sceneId: 'V04', requestId: 'r4' },
      ],
      runScene: async (sc, controls) => {
        dispatched.push(sc.sceneNumber)
        controls.onPhaseChange('generating', { stageLabel: 'Gerando', progressPercent: 50 })
        await new Promise((r) => setTimeout(r, 15))
        controls.onPhaseChange('importing', { stageLabel: 'Importando', progressPercent: 90 })
        controls.releaseGenerationSlot()
        await new Promise((r) => setTimeout(r, 10))
        return { status: 'ok', assetId: `a-${sc.sceneNumber}`, localPath: `/tmp/${sc.sceneNumber}.mp4` }
      },
    })
    const result = await dispatcher.run()
    expect(result.batch.maxConcurrency).toBe(3)
    expect(result.peakConcurrentGenerations).toBe(3)
    expect(dispatched).toEqual([1, 2, 3, 4])
    expect(result.batch.completedCount).toBe(4)
  })

  it('"Meu ComfyUI": o lote vai direto para o link do usuário, sem permissão para criar Pod', async () => {
    const { project, run, scenes } = seedProjectRun(owner, 'Proj_OwnUrl', 2)
    const calls: Array<Record<string, unknown>> = []
    const runner = {
      executeLipsyncBatch: async (input: Record<string, unknown>) => {
        calls.push(input)
        return { status: 'ok', completedCount: 0, failedCount: 0, results: [], batch: null } as never
      },
      teardownRetainedSession: async () => ({ stopReport: null, tempPodCleanup: null, runpodBillingSnapshot: null }) as never,
    }
    const coordinator = new ComfyMultiProjectQueueCoordinator({
      runner: runner as never,
      tempPodRegistry: new RunpodTempPodRegistry(),
    })
    coordinator.enqueueProjectBatch({
      ownerUserId: owner,
      projectId: project.id,
      runId: run.id,
      projectName: project.name,
      workflowPreset: 'ltx-2.3-hq-a',
      allowTemporaryPodCreation: false,
      comfyBaseUrl: 'https://abc123-8188.proxy.runpod.net',
      authorization: { confirmedPaidGpuCost: false, confirmedAtIso: new Date().toISOString() },
      scenes,
    })
    await waitFor(() => calls.length === 1, 5_000, 'lote despachado ao ComfyUI do usuário')
    expect(calls[0].comfyBaseUrlOverride).toBe('https://abc123-8188.proxy.runpod.net')
    expect(calls[0].allowTemporaryPodCreation).toBe(false)
  })
})
