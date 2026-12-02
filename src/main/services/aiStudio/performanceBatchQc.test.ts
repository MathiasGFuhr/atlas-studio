import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppDatabase } from '../../db/database'
import { createIsolatedTestDb } from './aiStudioTestDb'

let activeDb: AppDatabase | null = null
vi.mock('../../db/database', () => ({
  getDb: () => {
    if (!activeDb) throw new Error('Test DB not initialized')
    return activeDb
  },
  flushDatabasePersist: () => undefined,
}))

import { ComfyLipsyncExecutionService } from './ComfyLipsyncExecutionService'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import type { PerformanceVideoQcResult } from './performanceVideoQc'

/**
 * Lote de performances com QC: a geração na GPU é SIMULADA (nenhum Pod, nenhum custo) para validar
 * a orquestração — QC após cada cena, regeneração só da reprovada na mesma sessão e limite de tentativas.
 */
class SimulatedGpuLipsyncService extends ComfyLipsyncExecutionService {
  generated: string[] = []
  private versionByScene = new Map<number, number>()
  override async executeLipsyncGeneration(input: Parameters<ComfyLipsyncExecutionService['executeLipsyncGeneration']>[0]) {
    this.generated.push(input.requestId)
    const nextVersion = (this.versionByScene.get(input.sceneNumber) ?? 0) + 1
    this.versionByScene.set(input.sceneNumber, nextVersion)
    input.onSessionState?.({ comfyUrl: 'http://simulated-gpu', createdTempPodId: null } as never)
    const asset = aiStudioRepository.saveSceneAsset({
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      sceneNumber: input.sceneNumber,
      sceneId: input.sceneId,
      assetRole: 'lipsync_video',
      version: nextVersion,
      localPath: `C:/simulado/${input.requestId}.mp4`,
      relativePath: `07_Videos/${input.requestId}.mp4`,
      sha256: input.requestId,
      fileSize: 1,
      mimeType: 'video/mp4',
      provider: 'simulated_gpu_test',
      modelUsed: 'ltx-2.5-simulated',
      promptUsed: 'p',
      approvalStatus: 'pending',
    } as never)
    return { status: 'ok', requestId: input.requestId, data: { asset } } as never
  }
}

function qc(decision: PerformanceVideoQcResult['decision'], codes: string[] = []): PerformanceVideoQcResult {
  return {
    decision,
    failingCodes: codes,
    limitations: ['lipsync não avaliado por especialista'],
    notEvaluatedCriteria: ['identidade facial'],
    report: { overallGateStatus: decision === 'approved_technical' ? 'awaiting_multimodal_review' : 'failed_automated_metrics', automatedMetrics: {} } as never,
  }
}

const sceneQc = { editStartSec: 0, editEndSec: 4, genStartSec: 0, genEndSec: 5, syncOffsetSec: 0.5, framesOutputDir: 'C:/simulado' }

describe('Lote de performances LTX-2.5 com QC audiovisual (GPU simulada)', () => {
  beforeEach(async () => {
    activeDb = await createIsolatedTestDb()
  })
  afterEach(() => {
    activeDb = null
  })

  it('aprova tecnicamente, regenera só a cena reprovada na mesma sessão e para no limite', async () => {
    const svc = new SimulatedGpuLipsyncService({ watchdog: { stopPilotPod: async () => null, listLeases: () => [] } as never })
    const verdicts: Record<string, PerformanceVideoQcResult[]> = {
      V01: [qc('approved_technical')],
      V02: [qc('rejected_technical', ['AUTOMATED_FROZEN_VIDEO_DETECTED']), qc('approved_technical')],
      V03: [qc('rejected_technical', ['FPS_MISMATCH']), qc('rejected_technical', ['FPS_MISMATCH'])],
    }
    const res = await svc.executeLipsyncBatch({
      batchRequestId: 'b1',
      ownerUserId: 'u1',
      projectId: 'p1',
      runId: 'r1',
      autonomousApproval: true,
      maxQcRegenerationsPerScene: 1,
      performanceQc: async (i) => verdicts[i.sceneId]!.shift()!,
      scenes: ['V01', 'V02', 'V03'].map((id, idx) => ({
        requestId: `req-${id}`,
        sceneNumber: idx + 1,
        sceneId: id,
        prompt: 'p',
        imagePath: 'C:/f.png',
        audioPath: 'C:/a.wav',
        audioDurationSec: 5,
        qc: sceneQc,
      })),
    })

    // V01 1 geração; V02 regenerada 1x; V03 regenerada 1x e reprovada no limite (sem loop),
    // com disparo inicial em ordem estável e concorrência controlada (até 3 simultâneas).
    expect(svc.generated.slice(0, 3)).toEqual(['req-V01', 'req-V02', 'req-V03'])
    expect([...svc.generated].sort()).toEqual(['req-V01', 'req-V02', 'req-V02-qc1', 'req-V03', 'req-V03-qc1'].sort())
    expect(res.completedCount).toBe(2)
    expect(res.failedCount).toBe(1)
    expect(res.sceneResults.find((r) => r.sceneId === 'V03')?.errorCode).toBe('PERFORMANCE_QC_REJECTED')

    const assets = aiStudioRepository.listSceneAssetsByRun('r1')
    const byReq = (sha: string) => assets.find((a) => a.sha256 === sha)!
    expect(byReq('req-V01').approvalStatus).toBe('approved')
    expect(byReq('req-V02').approvalStatus).toBe('rejected')
    expect(byReq('req-V02-qc1').approvalStatus).toBe('approved')
    expect(byReq('req-V03-qc1').approvalStatus).toBe('rejected')
    const qcRep = byReq('req-V01').qcReport as { performanceQc: { approvalSource: string; notEvaluatedCriteria: string[] } }
    expect(qcRep.performanceQc.approvalSource).toBe('autonomous_technical_qc')
    expect(qcRep.performanceQc.notEvaluatedCriteria.length).toBeGreaterThan(0)
  })

  it('fora do Modo Autônomo a aprovação técnica fica pendente de revisão (não aprova sozinho)', async () => {
    const svc = new SimulatedGpuLipsyncService({ watchdog: { stopPilotPod: async () => null, listLeases: () => [] } as never })
    await svc.executeLipsyncBatch({
      batchRequestId: 'b2',
      ownerUserId: 'u1',
      projectId: 'p1',
      runId: 'r2',
      autonomousApproval: false,
      performanceQc: async () => qc('approved_technical'),
      scenes: [{ requestId: 'req-G01', sceneNumber: 1, sceneId: 'G01', prompt: 'p', imagePath: 'x', audioPath: 'y', audioDurationSec: 4, qc: sceneQc }],
    })
    expect(aiStudioRepository.listSceneAssetsByRun('r2')[0]?.approvalStatus).toBe('pending')
  })

  it('enfileira o LipSync QC só para versões vocais íntegras, com projeto/cena/versão/áudio de geração', async () => {
    const svc = new SimulatedGpuLipsyncService({ watchdog: { stopPilotPod: async () => null, listLeases: () => [] } as never })
    const enqueued: Array<Record<string, unknown>> = []
    const verdicts: Record<string, PerformanceVideoQcResult[]> = {
      V01: [qc('rejected_technical', ['FPS_MISMATCH']), qc('approved_technical')],
      I01: [qc('approved_technical')],
    }
    await svc.executeLipsyncBatch({
      batchRequestId: 'b3',
      ownerUserId: 'u1',
      projectId: 'p-abba',
      runId: 'r3',
      autonomousApproval: true,
      maxQcRegenerationsPerScene: 1,
      performanceQc: async (i) => verdicts[i.sceneId]!.shift()!,
      lipSyncQcEnqueue: (job) => {
        enqueued.push(job as unknown as Record<string, unknown>)
        return true
      },
      scenes: [
        { requestId: 'req-V01', sceneNumber: 4, sceneId: 'V01', prompt: 'p', imagePath: 'x', audioPath: 'C:/04_gen.wav', audioDurationSec: 4, qc: { ...sceneQc, sceneKind: 'vocal' as const } },
        { requestId: 'req-I01', sceneNumber: 2, sceneId: 'I01', prompt: 'p', imagePath: 'x', audioPath: 'C:/02_gen.wav', audioDurationSec: 4, qc: { ...sceneQc, sceneKind: 'instrumental' as const } },
      ],
    })
    // Versão tecnicamente reprovada e cena instrumental não entram; a regenerada aprovada entra uma vez.
    expect(enqueued).toHaveLength(1)
    expect(enqueued[0]).toMatchObject({
      projectId: 'p-abba',
      runId: 'r3',
      sceneId: 'V01',
      sceneNumber: 4,
      assetVersion: 2,
      videoPath: 'C:/simulado/req-V01-qc1.mp4',
      referenceAudioPath: 'C:/04_gen.wav',
      referenceAudioOffsetSec: 0,
      videoModel: 'ltx-2.3-hq-a',
    })
  })
})
