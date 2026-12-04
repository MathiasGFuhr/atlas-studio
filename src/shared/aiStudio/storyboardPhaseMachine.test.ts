import { describe, expect, it } from 'vitest'
import {
  classifySceneImageRequirements,
  evaluateProductionImageBarrier,
  evaluateProductionStoryboardPhaseState,
} from './storyboardPhaseMachine'
import type { AiStudioSceneAssetRecord, AiStudioRun } from './types'
import type { AiStudioIpcStoryboardScene, SceneFrameBatchRecord } from './ipcTypes'
import type { ComfySceneBatchRecord } from './comfySceneBatch'

function makeRun(overrides: Partial<AiStudioRun> = {}): Pick<
  AiStudioRun,
  'id' | 'status' | 'productionState' | 'lastCheckpointStep' | 'storyboardPhaseState'
> {
  return {
    id: overrides.id ?? 'run-phase-1',
    status: overrides.status ?? 'producing',
    productionState: overrides.productionState ?? 'generating',
    lastCheckpointStep: overrides.lastCheckpointStep ?? null,
    storyboardPhaseState: overrides.storyboardPhaseState ?? null,
  }
}

function makeScene(
  sceneNumber: number,
  category: 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE' | 'NARRATIVE_BROLL',
  extraAttrs: Record<string, unknown> = {},
): Pick<AiStudioIpcStoryboardScene, 'sceneNumber' | 'sceneKind' | 'requiresLipSync' | 'attributes'> {
  const prefix =
    category === 'NARRATIVE_BROLL' ? 'B' : category === 'INSTRUMENTAL_PERFORMANCE' ? 'I' : 'V'
  return {
    sceneNumber,
    sceneKind: category === 'NARRATIVE_BROLL' ? 'broll' : 'vocal_lipsync',
    requiresLipSync: category === 'VOCAL_PERFORMANCE',
    attributes: {
      sceneId: `${prefix}${String(sceneNumber).padStart(2, '0')}`,
      category,
      ...extraAttrs,
    },
  }
}

function makeAsset(
  sceneNumber: number,
  assetRole: 'frame_image' | 'broll_video' | 'lipsync_video',
  overrides: Partial<AiStudioSceneAssetRecord> = {},
): AiStudioSceneAssetRecord {
  const now = '2026-12-04T20:00:00.000Z'
  return {
    id: overrides.id ?? `asset-${assetRole}-${sceneNumber}-v${overrides.version ?? 1}`,
    ownerUserId: 'user-1',
    projectId: 'proj-1',
    runId: 'run-phase-1',
    sceneNumber,
    sceneId: overrides.sceneId ?? `S${String(sceneNumber).padStart(2, '0')}`,
    assetRole,
    version: overrides.version ?? 1,
    localPath: overrides.localPath ?? `/tmp/s${sceneNumber}_${assetRole}.png`,
    relativePath: null,
    sha256: 'abc123',
    fileSize: overrides.fileSize ?? 50_000,
    mimeType: assetRole === 'frame_image' ? 'image/png' : 'video/mp4',
    width: 1280,
    height: 720,
    durationSec: assetRole === 'frame_image' ? null : 6,
    fps: assetRole === 'frame_image' ? null : 24,
    provider: 'google_flow_flowpilot',
    modelUsed: assetRole === 'frame_image' ? 'Nano Banana 2.1' : 'Veo 3.1 - Lite [Lower Priority]',
    externalJobId: null,
    promptUsed: 'prompt',
    creditsUsed: 0,
    usdUsed: 0,
    sourceOrigins: [],
    qcReport:
      overrides.qcReport !== undefined
        ? overrides.qcReport
        : assetRole === 'frame_image'
          ? { decision: 'approved', overallScore: 95, artistDecharacterized: false, blocksLtx25: false }
          : { decision: 'approved', overallScore: 92 },
    approvalStatus: overrides.approvalStatus ?? 'approved',
    pilotQcAccepted: overrides.pilotQcAccepted ?? true,
    lockedByHuman: overrides.lockedByHuman ?? false,
    createdAt: overrides.createdAt ?? now,
    updatedAt: overrides.updatedAt ?? now,
  }
}

describe('storyboardPhaseMachine — Images First, Videos Second', () => {
  it('mantém Fase 1 (references_and_planning) sem storyboard planejado e bloqueia vídeos/GPU', () => {
    const state = evaluateProductionStoryboardPhaseState({
      run: makeRun({ status: 'planning', productionState: 'planning' }),
      scenes: [],
      assets: [],
    })
    expect(state.phase).toBe('references_and_planning')
    expect(state.barrier.satisfied).toBe(false)
    expect(state.videoDispatchAllowed).toBe(false)
    expect(state.runpodProvisioningAllowed).toBe(false)
  })

  it('produção de 33 cenas (20 ComfyUI + 13 Flow): bloqueia vídeos e GPU durante Fase 2 e separa contadores reais', () => {
    const scenes = [
      ...Array.from({ length: 13 }, (_, i) => makeScene(i + 1, 'NARRATIVE_BROLL')),
      ...Array.from({ length: 14 }, (_, i) => makeScene(i + 14, 'VOCAL_PERFORMANCE')),
      ...Array.from({ length: 6 }, (_, i) => makeScene(i + 28, 'INSTRUMENTAL_PERFORMANCE')),
    ]

    // 22 aprovadas, 2 em avaliação QC, 1 reprovada em correção, 8 aguardando geração
    const assets: AiStudioSceneAssetRecord[] = [
      ...Array.from({ length: 22 }, (_, i) => makeAsset(i + 1, 'frame_image')),
      makeAsset(23, 'frame_image', { approvalStatus: 'pending', qcReport: null }),
      makeAsset(24, 'frame_image', {
        approvalStatus: 'pending',
        qcReport: { decision: 'evaluator_technical_error', summary: 'timeout avaliador' },
      }),
      makeAsset(25, 'frame_image', {
        approvalStatus: 'rejected',
        qcReport: { decision: 'rejected', overallScore: 48, rejectionReasons: ['tatuagem espelhada'] },
      }),
    ]

    const state = evaluateProductionStoryboardPhaseState({
      run: makeRun(),
      scenes,
      assets,
    })

    expect(state.phase).toBe('images_generation')
    expect(state.barrier.satisfied).toBe(false)
    expect(state.videoDispatchAllowed).toBe(false)
    expect(state.runpodProvisioningAllowed).toBe(false)
    expect(state.localParallelPrepAllowed).toBe(true)

    expect(state.barrier.requiredImageScenesCount).toBe(33)
    expect(state.barrier.imagesAvailableCount).toBe(25)
    expect(state.barrier.imagesApprovedCount).toBe(22)
    expect(state.barrier.imagesEvaluatingCount).toBe(2)
    expect(state.barrier.imagesCorrectingCount).toBe(1)
    expect(state.barrier.imagesWaitingGenerationCount).toBe(8)
    expect(state.barrier.imagesBlockedUnrecoverableCount).toBe(0)

    // Soma dos buckets mutuamente exclusivos == requiredImageScenesCount
    const sum =
      state.barrier.imagesApprovedCount +
      state.barrier.imagesEvaluatingCount +
      state.barrier.imagesCorrectingCount +
      state.barrier.imagesGeneratingCount +
      state.barrier.imagesWaitingGenerationCount +
      state.barrier.imagesBlockedUnrecoverableCount
    expect(sum).toBe(33)

    // Vídeos preparados (13 B-rolls com frame aprovado + 9 performances com frame aprovado) NÃO aparecem como "gerando"
    expect(state.videos.flow.total).toBe(13)
    expect(state.videos.flow.prepared).toBe(13)
    expect(state.videos.flow.generating).toBe(0)
    expect(state.videos.comfy.total).toBe(20)
    expect(state.videos.comfy.prepared).toBe(9)
    expect(state.videos.comfy.generating).toBe(0)
    expect(state.videos.statusLabel).toBe('Aguardando conclusão das imagens.')
  })

  it('barreira verifica cobertura completa das cenas e NÃO se engana por arquivos corrompidos/reprovados em disco', () => {
    const scenes = [
      makeScene(1, 'NARRATIVE_BROLL'),
      makeScene(2, 'VOCAL_PERFORMANCE'),
      makeScene(3, 'VOCAL_PERFORMANCE'),
      makeScene(4, 'INSTRUMENTAL_PERFORMANCE'),
    ]
    const assets = [
      makeAsset(1, 'frame_image'), // OK
      makeAsset(2, 'frame_image', { fileSize: 0 }), // Arquivo vazio em disco!
      makeAsset(3, 'frame_image', {
        approvalStatus: 'approved',
        qcReport: { decision: 'approved', artistDecharacterized: true, blocksLtx25: true },
      }), // Descaracterização / bloqueado p/ LTX!
      makeAsset(4, 'frame_image', {
        approvalStatus: 'approved',
        localPath: '/tmp/missing_file.png',
      }), // Arquivo inexistente!
    ]

    const barrier = evaluateProductionImageBarrier({
      run: makeRun(),
      scenes,
      assets,
      fileExists: (p) => !p.includes('missing_file'),
      getFileSize: (_p, recorded) => recorded,
    })

    expect(barrier.satisfied).toBe(false)
    expect(barrier.imagesApprovedCount).toBe(1)
    expect(barrier.pendingSceneNumbers).toEqual([2, 3, 4])
  })

  it('libera Fase 4 automaticamente quando 100% das imagens obrigatórias são aprovadas e acompanha Flow + ComfyUI', () => {
    const scenes = [
      makeScene(1, 'NARRATIVE_BROLL'),
      makeScene(2, 'NARRATIVE_BROLL'),
      makeScene(3, 'VOCAL_PERFORMANCE'),
      makeScene(4, 'INSTRUMENTAL_PERFORMANCE'),
    ]
    const assets = [
      makeAsset(1, 'frame_image'),
      makeAsset(2, 'frame_image'),
      makeAsset(3, 'frame_image'),
      makeAsset(4, 'frame_image'),
      makeAsset(1, 'broll_video'),
      makeAsset(3, 'lipsync_video'),
    ]
    const comfyBatch = {
      status: 'running',
      items: {
        '3': { state: 'completed' },
        '4': { state: 'generating' },
      },
    } as unknown as ComfySceneBatchRecord

    const state = evaluateProductionStoryboardPhaseState({
      run: makeRun(),
      scenes,
      assets,
      comfyBatch,
    })

    expect(state.phase).toBe('videos_generation')
    expect(state.barrier.satisfied).toBe(true)
    expect(state.barrierSatisfiedAt).toBeTruthy()
    expect(state.videoDispatchAllowed).toBe(true)
    expect(state.runpodProvisioningAllowed).toBe(true)
    expect(state.videos.flow.total).toBe(2)
    expect(state.videos.flow.approved).toBe(1)
    expect(state.videos.flow.prepared).toBe(1)
    expect(state.videos.comfy.total).toBe(2)
    expect(state.videos.comfy.approved).toBe(1)
    expect(state.videos.comfy.generating).toBe(1)
    expect(state.videos.statusLabel).toBe('Em andamento.')
  })

  it('entra em Fase 5 (assembly_and_finalization) com todos os vídeos aprovados e libera Expansão Cinematográfica', () => {
    const scenes = [makeScene(1, 'NARRATIVE_BROLL'), makeScene(2, 'VOCAL_PERFORMANCE')]
    const assets = [
      makeAsset(1, 'frame_image'),
      makeAsset(2, 'frame_image'),
      makeAsset(1, 'broll_video'),
      makeAsset(2, 'lipsync_video'),
    ]

    const state = evaluateProductionStoryboardPhaseState({
      run: makeRun(),
      scenes,
      assets,
    })

    expect(state.phase).toBe('assembly_and_finalization')
    expect(state.barrier.satisfied).toBe(true)
    expect(state.cinematicExpansionAllowed).toBe(true)
    expect(state.runpodProvisioningAllowed).toBe(false)
  })

  it('Cenário L: Text-to-Video autorizado e mídia existente aprovada não exigem geração artificial de imagens', () => {
    const scenes = [
      makeScene(1, 'NARRATIVE_BROLL', { generationMode: 'text_to_video' }),
      makeScene(2, 'NARRATIVE_BROLL', { existingApprovedMediaPath: '/tmp/existing_broll.mp4' }),
      makeScene(3, 'VOCAL_PERFORMANCE'),
    ]
    const assets = [makeAsset(3, 'frame_image')]

    const reqs = classifySceneImageRequirements({
      scenes,
      assets,
      fileExists: () => true,
    })
    expect(reqs[0]?.requiresInitialFrame).toBe(false)
    expect(reqs[0]?.reason).toBe('authorized_text_to_video')
    expect(reqs[1]?.requiresInitialFrame).toBe(false)
    expect(reqs[1]?.reason).toBe('existing_approved_media')
    expect(reqs[2]?.requiresInitialFrame).toBe(true)

    const state = evaluateProductionStoryboardPhaseState({
      run: makeRun(),
      scenes,
      assets,
      fileExists: () => true,
    })
    expect(state.barrier.requiredImageScenesCount).toBe(1)
    expect(state.barrier.exemptScenesCount).toBe(2)
    expect(state.barrier.imagesApprovedCount).toBe(1)
    expect(state.barrier.satisfied).toBe(true)
    expect(state.phase).toBe('videos_generation')
    expect(state.videos.flow.approved).toBe(1) // cena 2 mídia existente aprovada
    expect(state.videos.flow.prepared).toBe(1) // cena 1 T2V pronta para gerar
  })

  it('Cenário F (produção antiga parcialmente animada): preserva vídeos existentes e segura novos vídeos até concluir frames faltantes', () => {
    const scenes = [
      makeScene(1, 'NARRATIVE_BROLL'), // já tem vídeo aprovado (sem frame) -> preservada sem exigir frame artificial
      makeScene(2, 'NARRATIVE_BROLL'), // tem frame aprovado, sem vídeo -> DEVE aguardar cena 3!
      makeScene(3, 'VOCAL_PERFORMANCE'), // ainda sem frame aprovado!
    ]
    const assets = [
      makeAsset(1, 'broll_video'),
      makeAsset(2, 'frame_image'),
    ]

    const state = evaluateProductionStoryboardPhaseState({
      run: makeRun(),
      scenes,
      assets,
    })
    expect(state.phase).toBe('images_generation')
    expect(state.barrier.satisfied).toBe(false)
    expect(state.videoDispatchAllowed).toBe(false)
    expect(state.runpodProvisioningAllowed).toBe(false)
    expect(state.barrier.requiredImageScenesCount).toBe(2) // cenas 2 e 3
    expect(state.barrier.exemptScenesCount).toBe(1) // cena 1 preservada
    expect(state.barrier.pendingSceneNumbers).toEqual([3])
    expect(state.videos.flow.approved).toBe(1)
    expect(state.videos.flow.prepared).toBe(1)
  })

  it('Cenário K (falha irrecuperável): identifica cena bloqueada com motivo claro e impede liberação de vídeos/GPU', () => {
    const scenes = [makeScene(1, 'NARRATIVE_BROLL'), makeScene(2, 'VOCAL_PERFORMANCE')]
    const assets = [makeAsset(1, 'frame_image')]
    const frameBatch = {
      status: 'waiting_human_approval',
      items: {
        '1': { sceneNumber: 1, sceneId: 'B01', category: 'NARRATIVE_BROLL', status: 'approved', attempts: 1, maxAttempts: 5 },
        '2': {
          sceneNumber: 2,
          sceneId: 'V02',
          category: 'VOCAL_PERFORMANCE',
          status: 'rejected',
          attempts: 5,
          maxAttempts: 5,
          lastDecisionReason: 'strategies_exhausted',
          lastError: 'Estratégias seguras esgotadas: tatuagem incompatível',
        },
      },
    } as unknown as SceneFrameBatchRecord

    const state = evaluateProductionStoryboardPhaseState({
      run: makeRun(),
      scenes,
      assets,
      frameBatch,
    })
    expect(state.barrier.satisfied).toBe(false)
    expect(state.barrier.hasUnrecoverableBlocker).toBe(true)
    expect(state.barrier.imagesBlockedUnrecoverableCount).toBe(1)
    expect(state.barrier.blockedSceneDetails[0]?.sceneId).toBe('V02')
    expect(state.barrier.blockedSceneDetails[0]?.recoverable).toBe(false)
    expect(state.videoDispatchAllowed).toBe(false)
    expect(state.runpodProvisioningAllowed).toBe(false)
  })

  it('Cenário I: pausa manual e cancelamento bloqueiam novos despachos mesmo com barreira satisfeita', () => {
    const scenes = [makeScene(1, 'NARRATIVE_BROLL'), makeScene(2, 'VOCAL_PERFORMANCE')]
    const assets = [makeAsset(1, 'frame_image'), makeAsset(2, 'frame_image')]

    const paused = evaluateProductionStoryboardPhaseState({
      run: makeRun({ status: 'paused', productionState: 'paused', lastCheckpointStep: 'paused_by_user' }),
      scenes,
      assets,
    })
    expect(paused.barrier.satisfied).toBe(true)
    expect(paused.pausedByUser).toBe(true)
    expect(paused.videoDispatchAllowed).toBe(false)
    expect(paused.runpodProvisioningAllowed).toBe(false)

    const cancelled = evaluateProductionStoryboardPhaseState({
      run: makeRun({ status: 'cancelled', lastCheckpointStep: 'cancelled_by_user' }),
      scenes,
      assets,
    })
    expect(cancelled.cancelledByUser).toBe(true)
    expect(cancelled.videoDispatchAllowed).toBe(false)
    expect(cancelled.runpodProvisioningAllowed).toBe(false)
  })
})
