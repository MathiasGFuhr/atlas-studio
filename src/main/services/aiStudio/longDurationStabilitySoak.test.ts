/**
 * Testes de Longa Duração e Estabilidade (Seção 15 — Missão Complementar).
 *
 * IMPORTANTE (transparência metodológica):
 * - Provedores externos (Google Flow / FlowPilot / RunPod) são SIMULADOS (custo R$ 0, 0 créditos, 0 GPU paga).
 * - SQLite descartável, filas persistentes, diagnóstico estruturado, checagem de armazenamento,
 *   substituição individual de cenas e exportações MP4 consecutivas via FFmpeg + ffprobe são executados de forma REAL.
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

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'
import { FlowDispatchGovernor } from '../flow/FlowDispatchGovernor'
import { sharedOperationalDiagnostics } from '../../../shared/aiStudio/operationalDiagnostics'
import { checkStoragePreflight } from './storageManagementService'
import { ComfyMultiProjectQueueCoordinator } from './ComfyMultiProjectQueueCoordinator'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'
import { classifyRemoteFlowJobFromProjectInspection } from './remoteFlowReconciliation'
import { AiStudioProductionOrchestrator } from './AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'

async function makeWav(destPath: string, durationSec: number) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const r = await runFfmpegResult([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=440:sample_rate=44100:duration=${durationSec}`,
    '-ac',
    '2',
    '-c:a',
    'pcm_s16le',
    destPath,
  ])
  if (r.code !== 0) throw new Error(r.stderr)
}

async function makeMovingMp4(destPath: string, durationSec: number, srcFilter: string) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true })
  const r = await runFfmpegResult([
    '-y',
    '-f',
    'lavfi',
    '-i',
    `${srcFilter}=duration=${durationSec}:size=320x180:rate=24`,
    '-c:v',
    'libx264',
    '-pix_fmt',
    'yuv420p',
    '-an',
    destPath,
  ])
  if (r.code !== 0) throw new Error(r.stderr)
}

describe('Seção 15 — Testes de Longa Duração e Estabilidade Multiprojeto (Soak)', () => {
  beforeEach(async () => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-soak-'))
    activeDb = await createIsolatedTestDb()
    sharedOperationalDiagnostics.clearForTests()
  })

  afterEach(() => {
    activeDb = null
    sharedOperationalDiagnostics.clearForTests()
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
  })

  it(
    'executa ciclo prolongado com 6 produções, 48 despachos, reinicialização simulada, falhas de rede/download/disco, reconciliação remota, pausa/prioridade, troca individual de versão e 2 exportações FFmpeg consecutivas sem vazamentos, locks órfãos ou duplicações',
    async () => {
      const owner = 'user-soak-15'
      const heapStartMb = process.memoryUsage().heapUsed / (1024 * 1024)

      const governor = new FlowDispatchGovernor({
        minCapacity: 1,
        maxCapacity: 2,
        initialCapacity: 2,
        cooldownMsByCategory: {
          rate_limit: 15,
          session_busy: 15,
          temporarily_unavailable: 15,
          transient_network: 15,
        },
      })
      const orchestrator = new AiStudioProductionOrchestrator({
        executor: new AtlasToolsExecutor(),
        flowGovernor: governor,
      })

      // 1. Criar 6 produções distintas (misturando LTX-2.5 e LTX-2.3)
      const runs: Array<{ runId: string; projectId: string; projDir: string }> = []
      for (let i = 1; i <= 6; i += 1) {
        const ch = channelRepository.create({
          name: `Artista Soak ${i}`,
          description: `Soak #${i}`,
          channelType: 'music',
          color: '#0ea5e9',
        })
        const projDir = path.join(tempRoot, `soak-prod-${i}`)
        const wavPath = i <= 2 ? path.join(projDir, '01_Audio', 'master.wav') : null
        if (wavPath) await makeWav(wavPath, 6.0)
        const snap = await orchestrator.createProductionRun({
          ownerUserId: owner,
          projectName: `Musica Soak ${i}`,
          channelId: ch.id,
          audioFilePath: wavPath,
          lipsyncWorkflowPreset: i % 2 === 0 ? 'ltx-2.3' : 'ltx-2.3-hq-a',
          requestedComfyScenePercent: 50,
          projectFolderPath: projDir,
        })
        if (wavPath) {
          const track = musicRepository.list({ projectId: snap.run.projectId })[0]!
          musicRepository.update(track.id, { duration: 6.0 })
        }
        runs.push({ runId: snap.run.id, projectId: snap.run.projectId, projDir })
      }

      // 2. Execução prolongada (48 tarefas distribuídas entre 6 produções com falhas de conexão, download, pausa e retomada)
      const executedTargetKeys: string[] = []
      const uniqueTargets = new Set<string>()
      governor.pauseRun(runs[3]!.runId) // Projeto #4 começa pausado

      const tasks: Promise<void>[] = []
      for (let round = 0; round < 8; round += 1) {
        for (let p = 0; p < 6; p += 1) {
          const run = runs[p]!
          const targetKey = `soak:${run.runId}:scene-${round + 1}`
          tasks.push(
            (async () => {
              if (p === 3 && round === 0) {
                setTimeout(() => governor.resumeRun(run.runId), 35)
              }
              const lease = await governor.acquire({
                runId: run.runId,
                kind: round % 4 === 3 ? 'video' : 'image',
                priority: p === 5 && round === 2 ? 'manual' : 'batch',
                targetKey,
                label: `Round ${round + 1} P${p + 1}`,
              })
              expect(uniqueTargets.has(targetKey)).toBe(false)
              uniqueTargets.add(targetKey)
              executedTargetKeys.push(targetKey)

              // Simula falhas transitórias de rede e download sem duplicar jobs
              if (round === 1 && p === 0) {
                sharedOperationalDiagnostics.recordFailure({
                  runId: run.runId,
                  stage: 'frames',
                  sceneId: 'V01',
                  errorMessage: 'ECONNRESET: socket hang up during FlowPilot poll',
                })
                lease.release({ ok: false, category: 'transient_network' })
                return
              }
              if (round === 2 && p === 1) {
                sharedOperationalDiagnostics.recordFailure({
                  runId: run.runId,
                  stage: 'frames',
                  sceneId: 'V02',
                  errorMessage: 'FLOW_DOWNLOAD_FAILED: temporary reset',
                })
                lease.release({ ok: true })
                return
              }
              await new Promise((r) => setTimeout(r, 4))
              lease.release({ ok: true })
            })(),
          )
        }
      }
      await Promise.all(tasks)
      expect(executedTargetKeys).toHaveLength(48)
      expect(uniqueTargets.size).toBe(48) // Zero duplicação de jobs!

      // 3. Simular falta de espaço em disco (guard preventivo + diagnóstico estruturado)
      const lowDisk = checkStoragePreflight(tempRoot, {
        overrideFreeBytes: 512 * 1024 * 1024, // 0.5 GB
        overrideTotalBytes: 256 * 1024 ** 3,
      })
      expect(lowDisk.canProceedSafely).toBe(false)
      const diskDiag = sharedOperationalDiagnostics.recordFailure({
        runId: runs[0]!.runId,
        stage: 'storage',
        errorMessage: lowDisk.warningMessage || 'ENOSPC: low disk space',
      })
      expect(diskDiag.code).toBe('STORAGE_INSUFFICIENT_SPACE')

      // 4. Job remoto incerto reconciliado ANTES de qualquer reenvio (zero duplicação!)
      const reconciled = classifyRemoteFlowJobFromProjectInspection({
        providerJobId: 'remote-job-77',
        expectedKind: 'image',
        prompt: 'Cinematic portrait under warm tungsten light',
        flowProjectId: 'flow-proj-1',
        remoteJob: {
          jobId: 'remote-job-77',
          status: 'completed',
          assets: [{ id: 'media-77', url: 'https://flow.local/assets/77.png', metadata: { mediaId: 'media-77' } }],
        } as never,
        inspection: null,
      })
      expect(reconciled.state).toBe('completed')
      expect(reconciled.canSafelyResubmit).toBe(false)
      expect(reconciled.matchedMediaId).toBe('media-77')

      // 5. Fila ComfyUI persistente: troca de prioridade + simulação de REINICIALIZAÇÃO sem perder fila nem duplicar concluídos!
      const executionOrder: string[] = []
      let activeSessionCount = 0
      const makeRunner = () =>
        ({
          executeLipsyncBatch: async (inp: { batchRequestId: string; runId: string; workflowSelection?: { preset?: string }; initialSession?: unknown; shouldKeepSessionAlive?: (s: unknown) => boolean; scenes: unknown[] }) => {
            await new Promise((r) => setTimeout(r, 12))
            executionOrder.push(inp.runId)
            const reused = Boolean(inp.initialSession)
            const podId = reused ? 'pod-soak-1' : `pod-soak-${++activeSessionCount}`
            const session = inp.initialSession ?? {
              comfyUrl: `https://${podId}.proxy.runpod.net`,
              authToken: 'tok',
              selectedPod: { id: podId, name: `atlas-pilot-temp-${podId}`, status: 'RUNNING', gpuType: 'RTX PRO 4500' },
              createdTempPodId: podId,
              createdTempPodName: `atlas-pilot-temp-${podId}`,
              isTemporaryPod: true,
              createdByAtlas: true,
              workflowPreset: inp.workflowSelection?.preset ?? 'ltx-2.3-hq-a',
            }
            const keepAlive = inp.shouldKeepSessionAlive?.(session) ?? false
            return {
              status: 'ok',
              batchRequestId: inp.batchRequestId,
              workflowProfileId: inp.workflowSelection?.preset ?? 'ltx-2.3-hq-a',
              totalRequested: inp.scenes.length,
              completedCount: inp.scenes.length,
              failedCount: 0,
              skippedCount: 0,
              reusedSingleGpuSession: reused,
              podId,
              podName: `atlas-pilot-temp-${podId}`,
              gpuType: 'RTX PRO 4500',
              stopVerified: !keepAlive,
              tempPodTerminated: !keepAlive,
              totalEstimatedUsd: 0.02,
              sceneResults: [],
              retainedSession: keepAlive ? session : null,
            }
          },
          teardownRetainedSession: async () => ({
            stopReport: { verifiedStopped: true, podId: 'pod-soak-1', detail: 'ok' },
            tempPodCleanup: { terminated: true, verified: true, podId: 'pod-soak-1', detail: 'ok' },
            runpodBillingSnapshot: null,
          }),
        }) as never

      const nowIso = new Date().toISOString()
      const mockAuth = { confirmedPaidGpuCost: true as const, authorizedAt: nowIso, authorizedBy: owner, note: 'soak' }
      const comfy1 = new ComfyMultiProjectQueueCoordinator({ runner: makeRunner() })
      // Pausa os 3 projetos para enfileirar e alterar prioridade antes de drenar
      comfy1.pauseRun(runs[0]!.runId)
      comfy1.pauseRun(runs[2]!.runId)
      comfy1.pauseRun(runs[4]!.runId)

      const itemA = comfy1.enqueueProjectBatch({
        ownerUserId: owner,
        projectId: runs[0]!.projectId,
        runId: runs[0]!.runId,
        workflowPreset: 'ltx-2.3-hq-a',
        authorization: mockAuth,
        allowTemporaryPodCreation: true,
        priority: 100,
        scenes: [{ requestId: 'sa1', sceneNumber: 1, sceneId: 'V01', prompt: 'sing', imagePath: 'a.png', audioPath: 'a.wav', audioDurationSec: 5 }],
      })
      const itemB = comfy1.enqueueProjectBatch({
        ownerUserId: owner,
        projectId: runs[2]!.projectId,
        runId: runs[2]!.runId,
        workflowPreset: 'ltx-2.3-hq-a',
        authorization: mockAuth,
        allowTemporaryPodCreation: true,
        priority: 100,
        scenes: [{ requestId: 'sb1', sceneNumber: 1, sceneId: 'V01', prompt: 'sing', imagePath: 'b.png', audioPath: 'b.wav', audioDurationSec: 5 }],
      })
      // Eleva prioridade de itemB acima de itemA!
      comfy1.setPriority(itemB.id, 10)
      // Simula interrupção abrupta no itemA (ficou 'running' antes de reiniciar)
      persistentProductionQueueStore.updateItem(itemA.id, { status: 'running' })
      persistentProductionQueueStore.updateItem(itemB.id, { status: 'queued' })

      // Simula REINICIALIZAÇÃO do Atlas criando nova instância do coordenador sobre o MESMO SQLite!
      const comfyAfterRestart = new ComfyMultiProjectQueueCoordinator({ runner: makeRunner() })
      const recovered = comfyAfterRestart.recoverOnBoot({ autoStart: true })
      expect(recovered.some((r) => r.id === itemA.id)).toBe(true)

      const deadline = Date.now() + 8_000
      while (Date.now() < deadline) {
        const snap = comfyAfterRestart.getSnapshot()
        if (!snap.running && snap.items.every((it) => it.status === 'completed')) break
        await new Promise((r) => setTimeout(r, 20))
      }
      expect(executionOrder).toHaveLength(2)
      expect(executionOrder[0]).toBe(runs[2]!.runId) // itemB (prioridade 10) executou primeiro!
      expect(comfyAfterRestart.getSnapshot().activePodId).toBeNull() // Zero Pod órfão!

      // 6. Alteração individual de cena (v1 -> v2) + 2 exportações FFmpeg consecutivas reais sem colisão
      const p1 = runs[0]!
      aiStudioRepository.saveStoryboardScenes({
        ownerUserId: owner,
        projectId: p1.projectId,
        runId: p1.runId,
        scenes: [
          {
            sceneId: 'V01',
            sceneNumber: 1,
            sceneKind: 'vocal_lipsync',
            intervalClass: 'lead_vocal',
            requiresLipSync: true,
            editStartSec: 0,
            editEndSec: 6,
            genStartSec: 0,
            genEndSec: 6,
            syncOffsetSec: 0,
            flowPrompt: 'p1',
            ltxPrompt: 'l1',
            veoPrompt: '',
            attributes: { sceneId: 'V01', category: 'VOCAL_PERFORMANCE' },
          },
        ],
      })
      const clipV1 = path.join(p1.projDir, '07_Videos', 'V01_v1.mp4')
      const clipV2 = path.join(p1.projDir, '07_Videos', 'V01_v2.mp4')
      await Promise.all([makeMovingMp4(clipV1, 6.0, 'testsrc'), makeMovingMp4(clipV2, 6.0, 'testsrc2')])
      const b1 = fs.readFileSync(clipV1)
      const b2 = fs.readFileSync(clipV2)
      aiStudioRepository.saveSceneAsset({
        ownerUserId: owner,
        projectId: p1.projectId,
        runId: p1.runId,
        sceneNumber: 1,
        sceneId: 'V01',
        assetRole: 'lipsync_video',
        version: 1,
        localPath: clipV1,
        relativePath: '07_Videos/V01_v1.mp4',
        sha256: crypto.createHash('sha256').update(b1).digest('hex'),
        fileSize: b1.length,
        mimeType: 'video/mp4',
        width: 320,
        height: 180,
        durationSec: 6,
        fps: 24,
        provider: 'comfyui_runpod',
        modelUsed: 'ltx-2.5',
        promptUsed: 'soak v1',
        approvalStatus: 'approved',
        pilotQcAccepted: true,
        lockedByHuman: true,
      })
      const assetV2 = aiStudioRepository.saveSceneAsset({
        ownerUserId: owner,
        projectId: p1.projectId,
        runId: p1.runId,
        sceneNumber: 1,
        sceneId: 'V01',
        assetRole: 'lipsync_video',
        version: 2,
        localPath: clipV2,
        relativePath: '07_Videos/V01_v2.mp4',
        sha256: crypto.createHash('sha256').update(b2).digest('hex'),
        fileSize: b2.length,
        mimeType: 'video/mp4',
        width: 320,
        height: 180,
        durationSec: 6,
        fps: 24,
        provider: 'comfyui_runpod',
        modelUsed: 'ltx-2.5',
        promptUsed: 'soak v2',
        approvalStatus: 'pending',
        pilotQcAccepted: true,
        lockedByHuman: false,
      })

      orchestrator.assembleNativeTimeline(p1.runId, owner)
      const exp1 = await orchestrator.exportLocalPreview(p1.runId, owner, {
        exportKind: 'final_approved',
        width: 320,
        height: 180,
        outputFileName: 'soak-export-v1.mp4',
      })
      // Substitui cena individualmente para v2 (trava na timeline sem promover pending para approved até aprovação explícita)
      const switched = orchestrator.selectSceneAssetVersion(p1.runId, owner, assetV2.id)
      expect(switched.timelineAutoUpdated).toBe(true)
      // Enquanto v2 estiver pending, exportação final_approved deve bloquear honestamente:
      await expect(
        orchestrator.exportLocalPreview(p1.runId, owner, {
          exportKind: 'final_approved',
          width: 320,
          height: 180,
          outputFileName: 'soak-export-v2-blocked.mp4',
        }),
      ).rejects.toThrow(/Exportação final aprovada bloqueada/i)
      // Após aprovação explícita de v2, exporta consecutivamente com SHA-256 distinto de v1:
      orchestrator.reviewSceneAsset(p1.runId, owner, assetV2.id, 'approved', true)
      const exp2 = await orchestrator.exportLocalPreview(p1.runId, owner, {
        exportKind: 'final_approved',
        width: 320,
        height: 180,
        outputFileName: 'soak-export-v2.mp4',
      })
      expect(exp1.sha256).not.toBe(exp2.sha256)
      expect((await probeVideo(exp2.outputPath)).hasAudio).toBe(true)

      // 7. Invariantes finais de estabilidade: zero locks órfãos, memória controlada, banco íntegro!
      const govSnap = governor.getSnapshot()
      expect(govSnap.inFlight).toHaveLength(0)
      expect(govSnap.waiting).toHaveLength(0)
      const integrityRow = activeDb!.prepare('PRAGMA integrity_check').get() as { integrity_check: string }
      expect(integrityRow.integrity_check).toBe('ok')
      const heapDeltaMb = process.memoryUsage().heapUsed / (1024 * 1024) - heapStartMb
      expect(heapDeltaMb).toBeLessThan(200)
    },
    60_000,
  )
})
