import { BrowserWindow, ipcMain } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/types'
import { aiStudioRepository } from '../repositories/aiStudioRepository'
import { accountService } from '../services/account/accountService'
import { defaultAiStudioAsyncJobManager } from '../services/aiStudio/AiStudioAsyncJobManager'
import { AiStudioProductionOrchestrator } from '../services/aiStudio/AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from '../services/aiStudio/AtlasToolsExecutor'

async function resolveAuthenticatedOwnerUserId(): Promise<string> {
  const envUser = process.env.ATLAS_AUTHENTICATED_USER_ID?.trim()
  if (envUser) return envUser
  try {
    const session = await accountService.getSession()
    if (session?.user?.id?.trim()) {
      const uid = session.user.id.trim()
      aiStudioRepository.claimIsolatedPilotOwnershipIfNeeded(uid)
      return uid
    }
  } catch {
    /* fallback local controlado quando não há sessão Supabase ativa */
  }
  return 'local_default'
}

function broadcastToRenderers(channel: string, payload: unknown) {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.isDestroyed()) {
      try {
        win.webContents.send(channel, payload)
      } catch {
        /* ignore */
      }
    }
  }
}

const CreateRunSchema = z.object({
  projectId: z.string().trim().nullable().optional(),
  projectName: z.string().trim().max(180).optional(),
  channelId: z.string().trim().nullable().optional(),
  audioFilePath: z.string().trim().nullable().optional(),
  officialLyrics: z.string().optional(),
  sunoStyle: z.string().optional(),
  userCreativeNotes: z.string().optional(),
  requestedFormat: z
    .enum(['ai_decides', 'live_show', 'studio', 'acoustic', 'narrative', 'cinematic', 'hybrid', 'documentary'])
    .optional(),
  aspectRatio: z.enum(['16:9', '9:16']).optional(),
  language: z.string().trim().max(24).optional(),
  autonomyLevel: z.enum(['step_by_step', 'concept_and_refs', 'autonomous_bounded']).optional(),
  lipsyncWorkflowPreset: z.string().trim().max(120).optional(),
  imageModel: z.string().trim().max(120).optional(),
  brollModel: z.string().trim().max(120).optional(),
  projectFolderPath: z.string().trim().nullable().optional(),
})

const EnqueueGenSchema = z.object({
  runId: z.string().trim().min(1),
  authorizationId: z.string().trim().optional(),
  kind: z.enum(['reference_image', 'scene_frame', 'broll_video', 'lipsync_video']),
  referenceId: z.string().trim().optional(),
  pertinentRefIds: z.array(z.string().trim().min(1)).optional(),
  sceneNumber: z.number().int().positive().optional(),
  sceneId: z.string().trim().optional(),
  prompt: z.string().optional(),
  initialFramePath: z.string().trim().optional(),
  imagePath: z.string().trim().optional(),
  audioPath: z.string().trim().optional(),
  audioDurationSec: z.number().positive().optional(),
  mockMode: z.boolean().optional(),
  modelOverride: z.string().trim().optional(),
  durationSec: z.number().positive().optional(),
  downloadQuality: z.enum(['original', '1080p', '4k']).optional(),
  authorizePaidUpscale: z.boolean().optional(),
  allowPilotQcDelegation: z.boolean().optional(),
  allowTemporaryPodCreation: z.boolean().optional(),
  temporaryPodGpuAllowlist: z.array(z.string().trim().min(1)).optional(),
  terminateTemporaryPodOnFinish: z.boolean().optional(),
  useNetworkVolume: z.boolean().optional(),
  priority: z.enum(['manual', 'batch', 'background']).optional(),
  requestNewVersion: z.boolean().optional(),
})

let singletonOrchestrator: AiStudioProductionOrchestrator | null = null
let asyncJobBridgeRegistered = false
let aiStudioHandlersRegistered = false

export function getAiStudioOrchestrator(): AiStudioProductionOrchestrator {
  if (!singletonOrchestrator) {
    singletonOrchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      callbacks: {
        onRunUpdated: (ev) => broadcastToRenderers(IPC.aiStudio.runUpdated, ev),
        onAsyncJobUpdated: (ev) => broadcastToRenderers(IPC.aiStudio.asyncJobUpdated, ev),
        onFlowAccountCapabilitiesUpdated: (snapshot) =>
          broadcastToRenderers(IPC.aiStudio.flowAccountCapabilitiesUpdated, snapshot),
      },
    })
  }
  if (!asyncJobBridgeRegistered) {
    asyncJobBridgeRegistered = true
    defaultAiStudioAsyncJobManager.subscribe((job) => {
      broadcastToRenderers(IPC.aiStudio.asyncJobUpdated, {
        runId: job.runId,
        jobId: job.jobId,
        status: job.status,
        stageLabel: job.stageLabel,
      })
    })
  }
  return singletonOrchestrator
}

export function triggerFlowAccountCapabilitiesRefresh(
  trigger: 'startup' | 'account_switch' | 'pre_batch' | 'pre_generation' | 'manual_refresh' | 'health_check',
  forceRefresh = true,
) {
  if (process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') return
  const orch = getAiStudioOrchestrator()
  void orch
    .getFlowAccountCapabilities({
      trigger,
      forceRefresh,
      requireFreshLiveValidation: trigger === 'account_switch' || trigger === 'pre_batch' || trigger === 'pre_generation',
    })
    .catch(() => undefined)
}

export function registerAiStudioHandlers() {
  if (aiStudioHandlersRegistered) return
  const orchestrator = getAiStudioOrchestrator()

  ipcMain.handle(IPC.aiStudio.listHub, async () => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.listHubData(ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.createRun, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = CreateRunSchema.parse(rawInput ?? {})
    return orchestrator.createProductionRun({ ...input, ownerUserId })
  })

  ipcMain.handle(IPC.aiStudio.getWorkspace, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const id = z.string().trim().min(1).parse(runId)
    const snapshot = orchestrator.getWorkspaceSnapshot(id, ownerUserId)
    // Atlas LipSync QC (CPU local, observação) para performances vocais existentes ainda sem avaliação.
    try {
      orchestrator.enqueuePendingLipSyncQc(id, ownerUserId)
    } catch {
      /* nunca bloqueia a abertura do workspace */
    }
    return snapshot
  })

  ipcMain.handle(IPC.aiStudio.syncWorkspace, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.syncWorkspace(z.string().trim().min(1).parse(runId), ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.runMusicAnalysis, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.runMusicAnalysis(z.string().trim().min(1).parse(runId), ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.generateCreativeConcepts, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        forceRegenerate: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.generateCreativeConcepts(input.runId, ownerUserId, {
      forceRegenerate: input.forceRegenerate,
    })
  })

  ipcMain.handle(IPC.aiStudio.updateCaptionCue, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        cueIndex: z.number().int().nonnegative(),
        start: z.number().nonnegative().optional(),
        end: z.number().positive().optional(),
        text: z.string().optional(),
      })
      .parse(rawInput)
    return orchestrator.updateCaptionCue(input.runId, ownerUserId, input.cueIndex, {
      start: input.start,
      end: input.end,
      text: input.text,
    })
  })

  ipcMain.handle(IPC.aiStudio.exportCaptions, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        format: z.enum(['srt', 'json']),
      })
      .parse(rawInput)
    return orchestrator.exportCaptions(input.runId, ownerUserId, input.format)
  })

  ipcMain.handle(IPC.aiStudio.approveConcept, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        conceptId: z.string().trim().min(1),
        humanNote: z.string().trim().min(5),
      })
      .parse(rawInput)
    return orchestrator.approveConcept(input.runId, ownerUserId, input.conceptId, input.humanNote)
  })

  ipcMain.handle(IPC.aiStudio.runArtDirection, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        forceRegenerate: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.runArtDirection(input.runId, ownerUserId, {
      forceRegenerate: input.forceRegenerate,
    })
  })

  ipcMain.handle(IPC.aiStudio.planStoryboard, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        forceRegenerate: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.planStoryboardAutomatically(input.runId, ownerUserId, {
      forceRegenerate: input.forceRegenerate,
      trigger: input.forceRegenerate ? 'replan_ui' : 'manual_ui',
    })
  })

  ipcMain.handle(IPC.aiStudio.updateReferencePrompt, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        referenceId: z.string().trim().min(1),
        plannedPrompt: z.string().trim().min(10),
      })
      .parse(rawInput)
    return orchestrator.updateReferencePrompt(
      input.runId,
      ownerUserId,
      input.referenceId,
      input.plannedPrompt,
    )
  })

  ipcMain.handle(IPC.aiStudio.startReferenceBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        approvalMode: z.enum(['guided', 'autonomous']).optional(),
        maxRetriesPerRef: z.number().int().min(1).max(3).optional(),
        authorizationId: z.string().trim().min(1).optional(),
      })
      .parse(rawInput)
    return orchestrator.startReferenceBatch(input.runId, ownerUserId, {
      approvalMode: input.approvalMode,
      maxRetriesPerRef: input.maxRetriesPerRef,
      authorizationId: input.authorizationId,
    })
  })

  ipcMain.handle(IPC.aiStudio.pauseReferenceBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const { runId } = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.pauseReferenceBatch(runId, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.resumeReferenceBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const { runId } = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.resumeReferenceBatch(runId, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.cancelReferenceBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const { runId } = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.cancelReferenceBatch(runId, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.startSceneFrameBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        approvalMode: z.enum(['guided', 'autonomous']).optional(),
        maxRetriesPerScene: z.number().int().min(1).max(4).optional(),
        scope: z.enum(['all_scenes', 'broll_only']).optional(),
        autoChainBrollVideos: z.boolean().optional(),
        brollDownloadQuality: z.enum(['original', '1080p', '4k']).optional(),
      })
      .parse(rawInput)
    return orchestrator.startSceneFrameBatch(input.runId, ownerUserId, {
      approvalMode: input.approvalMode,
      maxRetriesPerScene: input.maxRetriesPerScene,
      scope: input.scope,
      autoChainBrollVideos: input.autoChainBrollVideos,
      brollDownloadQuality: input.brollDownloadQuality,
    })
  })

  ipcMain.handle(IPC.aiStudio.pauseSceneFrameBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const { runId } = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.pauseSceneFrameBatch(runId, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.resumeSceneFrameBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const { runId } = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.resumeSceneFrameBatch(runId, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.cancelSceneFrameBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const { runId } = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.cancelSceneFrameBatch(runId, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.approveAndLockReference, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        referenceId: z.string().trim().min(1),
        humanNote: z.string().trim().min(5),
      })
      .parse(rawInput)
    return orchestrator.approveAndLockReference(
      input.runId,
      ownerUserId,
      input.referenceId,
      input.humanNote,
    )
  })

  ipcMain.handle(IPC.aiStudio.rejectReference, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        referenceId: z.string().trim().min(1),
        reason: z.string().trim().min(3),
      })
      .parse(rawInput)
    return orchestrator.rejectReference(input.runId, ownerUserId, input.referenceId, input.reason)
  })

  ipcMain.handle(IPC.aiStudio.importManualReference, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        referenceId: z.string().trim().min(1),
        sourceFilePath: z.string().trim().min(3),
      })
      .parse(rawInput)
    return orchestrator.importManualReference(
      input.runId,
      ownerUserId,
      input.referenceId,
      input.sourceFilePath,
    )
  })

  ipcMain.handle(IPC.aiStudio.updateScenePrompt, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        sceneNumber: z.number().int().positive(),
        flowPrompt: z.string().optional(),
        ltxPrompt: z.string().optional(),
        veoPrompt: z.string().optional(),
      })
      .parse(rawInput)
    return orchestrator.updateScenePrompt(input.runId, ownerUserId, input.sceneNumber, {
      flowPrompt: input.flowPrompt,
      ltxPrompt: input.ltxPrompt,
      veoPrompt: input.veoPrompt,
    })
  })

  ipcMain.handle(IPC.aiStudio.validateRunPrompts, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.validateRunPrompts(z.string().trim().min(1).parse(runId), ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.importManualSceneAsset, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        sceneNumber: z.number().int().positive(),
        assetRole: z.enum(['frame_image', 'lipsync_video', 'broll_video']),
        sourceFilePath: z.string().trim().min(3),
      })
      .parse(rawInput)
    return orchestrator.importManualSceneAsset(
      input.runId,
      ownerUserId,
      input.sceneNumber,
      input.assetRole,
      input.sourceFilePath,
    )
  })

  ipcMain.handle(IPC.aiStudio.reviewSceneAsset, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        assetId: z.string().trim().min(1),
        decision: z.enum(['approved', 'rejected', 'pending']),
        lockedByHuman: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.reviewSceneAsset(
      input.runId,
      ownerUserId,
      input.assetId,
      input.decision,
      input.lockedByHuman,
    )
  })

  ipcMain.handle(IPC.aiStudio.enqueueGeneration, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = EnqueueGenSchema.parse(rawInput)
    return orchestrator.enqueueGeneration(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.preparePerformanceBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.preparePerformanceBatchPlan(input.runId, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.enqueueAllPerformances, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        confirmPaidGpuCost: z.boolean(),
        useNetworkVolume: z.boolean().optional(),
        networkVolumeId: z.string().trim().optional(),
        dataCenterIds: z.array(z.string().trim().min(1)).optional(),
      })
      .parse(rawInput)
    return orchestrator.enqueueAllPerformances(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.enqueueLipsyncBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        authorizationId: z.string().trim().optional(),
        sceneNumbers: z.array(z.number().int().positive()).min(1).max(24),
        allowTemporaryPodCreation: z.boolean().optional(),
        temporaryPodGpuAllowlist: z.array(z.string().trim().min(1)).optional(),
        terminateTemporaryPodOnFinish: z.boolean().optional(),
        useNetworkVolume: z.boolean().optional(),
        networkVolumeId: z.string().trim().optional(),
        dataCenterIds: z.array(z.string().trim().min(1)).optional(),
        workflowPreset: z.enum(['ltx-2.3', 'ltx-2.5']).optional(),
        priority: z.number().int().min(1).max(1000).optional(),
        confirmPaidGpuCost: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.enqueueLipsyncBatch(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.getFactoryStatus, async () => {
    await resolveAuthenticatedOwnerUserId()
    return orchestrator.getFactoryStatus()
  })

  ipcMain.handle(IPC.aiStudio.getStorageOverview, async () => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.getStorageOverview(ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.getOperationalDiagnostics, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().optional(),
        sceneId: z.string().trim().optional(),
        jobId: z.string().trim().optional(),
        limit: z.number().int().min(1).max(200).optional(),
      })
      .optional()
      .parse(rawInput ?? {})
    return orchestrator.getOperationalDiagnostics(ownerUserId, input ?? {})
  })

  ipcMain.handle(IPC.aiStudio.getProductionFinalReport, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.getProductionFinalReport(input.runId, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.listSceneAssetVersions, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        sceneNumber: z.number().int().positive(),
        assetRole: z.enum(['frame_image', 'lipsync_video', 'broll_video']),
      })
      .parse(rawInput)
    return orchestrator.listSceneAssetVersions(input.runId, ownerUserId, input.sceneNumber, input.assetRole)
  })

  ipcMain.handle(IPC.aiStudio.selectSceneAssetVersion, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        assetId: z.string().trim().min(1),
        syncTimeline: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.selectSceneAssetVersion(input.runId, ownerUserId, input.assetId, {
      syncTimeline: input.syncTimeline,
    })
  })

  ipcMain.handle(IPC.aiStudio.previewLocalizedInvalidation, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const parsed = z
      .object({
        runId: z.string().trim().min(1),
        kind: z.enum(['video_prompt_only', 'frame_prompt_changed', 'wardrobe_changed', 'music_analysis_changed']),
        sceneNumber: z.number().int().positive().optional(),
        nextPrompt: z.string().optional(),
        targetRoleKey: z.string().optional(),
        nextWardrobeValue: z.string().optional(),
        nextCuts: z
          .array(
            z.object({
              sceneNumber: z.number().int().positive(),
              sceneId: z.string().optional(),
              editStartSec: z.number(),
              editEndSec: z.number(),
              genStartSec: z.number(),
              genEndSec: z.number(),
              syncOffsetSec: z.number(),
              lyricExcerpt: z.string().optional(),
            }),
          )
          .optional(),
      })
      .parse(rawInput)
    if (parsed.kind === 'video_prompt_only' || parsed.kind === 'frame_prompt_changed') {
      return orchestrator.previewLocalizedInvalidation(parsed.runId, ownerUserId, {
        kind: parsed.kind,
        sceneNumber: parsed.sceneNumber ?? 1,
        nextPrompt: parsed.nextPrompt ?? '',
      })
    }
    if (parsed.kind === 'wardrobe_changed') {
      return orchestrator.previewLocalizedInvalidation(parsed.runId, ownerUserId, {
        kind: 'wardrobe_changed',
        targetRoleKey: parsed.targetRoleKey ?? '',
        nextWardrobeValue: parsed.nextWardrobeValue ?? '',
      })
    }
    return orchestrator.previewLocalizedInvalidation(parsed.runId, ownerUserId, {
      kind: 'music_analysis_changed',
      nextCuts: parsed.nextCuts ?? [],
    })
  })

  ipcMain.handle(IPC.aiStudio.setComfyQueuePriority, async (_e, rawInput: unknown) => {
    await resolveAuthenticatedOwnerUserId()
    const input = z.object({ itemId: z.string().trim().min(1), priority: z.number().int().min(1).max(1000) }).parse(rawInput)
    return orchestrator.setComfyQueuePriority(input.itemId, input.priority)
  })

  ipcMain.handle(IPC.aiStudio.cancelComfyQueueItem, async (_e, rawInput: unknown) => {
    await resolveAuthenticatedOwnerUserId()
    const input = z.object({ itemId: z.string().trim().min(1) }).parse(rawInput)
    return { cancelled: orchestrator.cancelComfyQueueItem(input.itemId) }
  })

  ipcMain.handle(IPC.aiStudio.ensurePersistentLtx25Volume, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        name: z.string().trim().min(3).max(80).default('AtlasStudio-LTX25'),
        sizeGb: z.number().int().min(70).max(100).default(70),
        maxMonthlyUsd: z.number().positive().max(7).default(4.9),
        dataCenter: z.string().trim().optional(),
        userAuthorizedExplicitly: z.literal(true),
      })
      .parse(rawInput)
    return orchestrator.ensurePersistentLtx25Volume(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.pauseRun, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.pauseRun(z.string().trim().min(1).parse(runId), ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.resumeRun, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.resumeRun(z.string().trim().min(1).parse(runId), ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.cancelPendingJobs, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.cancelPendingJobs(z.string().trim().min(1).parse(runId), ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.deleteRun, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        deleteDiskFolder: z.boolean().optional(),
        deleteLinkedProject: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.deleteProductionRun(input.runId, ownerUserId, {
      deleteDiskFolder: Boolean(input.deleteDiskFolder),
      deleteLinkedProject: input.deleteLinkedProject,
    })
  })

  ipcMain.handle(IPC.aiStudio.reconcileExternalJob, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        targetRequestId: z.string().trim().min(4),
        providerOutcome: z.enum(['completed_and_billed', 'never_received_by_provider']),
        actualCredits: z.number().nonnegative().optional(),
        actualUsd: z.number().nonnegative().optional(),
        providerJobId: z.string().trim().optional(),
        reconciliationNote: z.string().trim().optional(),
      })
      .parse(rawInput)
    return orchestrator.reconcileExternalJob(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.assembleNativeTimeline, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        isolatedRevision: z.boolean().optional(),
        revisionName: z.string().trim().optional(),
        windowStartSec: z.number().nonnegative().optional(),
        windowEndSec: z.number().positive().optional(),
      })
      .parse(rawInput)
    return orchestrator.assembleNativeTimeline(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.exportLocalPreview, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        exportKind: z.enum(['preview_experimental', 'final_approved']),
        windowStartSec: z.number().nonnegative().optional(),
        windowEndSec: z.number().positive().optional(),
        outputFileName: z.string().trim().optional(),
        width: z.number().int().positive().optional(),
        height: z.number().int().positive().optional(),
      })
      .parse(rawInput)
    return orchestrator.exportLocalPreview(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.checkProvidersHealth, async () => {
    return orchestrator.checkProvidersHealth()
  })

  ipcMain.handle(IPC.aiStudio.listFlowImageModels, async (_e, rawInput?: unknown) => {
    const parsed = z
      .object({
        forceRefresh: z.boolean().optional(),
        selectedModelId: z.string().trim().nullable().optional(),
      })
      .optional()
      .parse(rawInput)
    return orchestrator.listAvailableFlowImageModels(parsed)
  })

  ipcMain.handle(IPC.aiStudio.getFlowAccountCapabilities, async (_e, rawInput?: unknown) => {
    const parsed = z
      .object({
        trigger: z
          .enum([
            'startup',
            'account_switch',
            'pre_batch',
            'pre_generation',
            'manual_refresh',
            'health_check',
          ])
          .optional(),
        forceRefresh: z.boolean().optional(),
        requireFreshLiveValidation: z.boolean().optional(),
        allowStaleWhileRevalidate: z.boolean().optional(),
      })
      .optional()
      .parse(rawInput)
    return orchestrator.getFlowAccountCapabilities(parsed)
  })

  ipcMain.handle(IPC.aiStudio.updateRunSettings, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        lipsyncWorkflowPreset: z.string().trim().nullable().optional(),
        imageModel: z.string().trim().nullable().optional(),
        brollModel: z.string().trim().nullable().optional(),
        autonomyLevel: z.enum(['step_by_step', 'concept_and_refs', 'autonomous_bounded']).optional(),
      })
      .parse(rawInput)
    return orchestrator.updateRunSettings(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.reviewMemory, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        memoryId: z.string().trim().min(1),
        decision: z.enum(['confirmed', 'dismissed', 'deleted']),
      })
      .parse(rawInput)
    return orchestrator.reviewMemory(input.runId, ownerUserId, input.memoryId, input.decision)
  })

  // --- Etapa 4A: Identidade Visual Permanente do Artista e da Banda ---
  const TattooSchema = z.object({
    id: z.string().trim().min(1),
    description: z.string().trim().min(1),
    anatomicalLocation: z.string().trim().min(1),
    anatomicalSide: z.enum(['left', 'right', 'center', 'bilateral']),
    visibilityNotes: z.string().optional(),
    neverMirror: z.boolean().default(true),
    referenceImagePath: z.string().trim().nullable().optional(),
  })

  const EquipmentSchema = z.object({
    id: z.string().trim().min(1),
    kind: z.enum(['instrument', 'microphone']),
    name: z.string().trim().min(1),
    category: z.string().trim().default(''),
    description: z.string().default(''),
    ownerRole: z.string().optional(),
    referenceImagePath: z.string().trim().nullable().optional(),
    isPrimary: z.boolean().optional(),
    notes: z.string().optional(),
  })

  const BandMemberSchema = z.object({
    id: z.string().trim().min(1),
    name: z.string().trim().min(1),
    musicalRole: z.string().optional(),
    instrument: z.string().default(''),
    officialInstrument: z.string().optional(),
    instrumentReferenceImagePath: z.string().trim().nullable().optional(),
    primaryImagePath: z.string().trim().nullable().optional(),
    characterSheetPath: z.string().trim().nullable().optional(),
    characterSheetLocked: z.boolean().optional(),
    extractedFaceCropPath: z.string().trim().nullable().optional(),
    extractedBodyInstrumentCropPath: z.string().trim().nullable().optional(),
    sheetSlotIndex: z.number().int().nonnegative().nullable().optional(),
    physicalCharacteristics: z.string().optional(),
    tattoos: z.array(TattooSchema).optional(),
    wardrobePreferences: z.string().optional(),
    basePhotoPaths: z.array(z.string()).default([]),
    additionalReferencePaths: z.array(z.string()).optional(),
    activeInDefaultLineup: z.boolean().optional(),
    notes: z.string().optional(),
  })

  const RefRoleEnum = z.enum([
    'primary_official',
    'character_sheet',
    'band_sheet',
    'facial',
    'body',
    'tattoo',
    'band_group',
    'musician_primary',
    'musician_character_sheet',
    'musician_additional',
    'instrument',
    'microphone',
  ])

  ipcMain.handle(IPC.aiStudio.listArtistIdentities, async () => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.listArtistIdentitySummaries(ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.getArtistIdentity, async (_e, channelId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.getArtistIdentityWorkspace(z.string().trim().min(1).parse(channelId), ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.saveArtistIdentity, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        channelId: z.string().trim().min(1),
        stageName: z.string().trim().min(1).max(160),
        formationType: z.enum(['solo', 'duo', 'band', 'ensemble', 'variable']).optional(),
        primaryOfficialImagePath: z.string().trim().nullable().optional(),
        permanentCharacterSheetPath: z.string().trim().nullable().optional(),
        permanentBandSheetPath: z.string().trim().nullable().optional(),
        explicitUserCharacterSheetReplace: z.boolean().optional(),
        explicitUserBandSheetReplace: z.boolean().optional(),
        facialReferencePaths: z.array(z.string()).optional(),
        bodyReferencePaths: z.array(z.string()).optional(),
        bandGroupReferencePaths: z.array(z.string()).optional(),
        facialIdentityNotes: z.string().optional(),
        bodyAndAgeNotes: z.string().optional(),
        immutablePhysicalTraits: z.string().optional(),
        distinctiveMarks: z.string().optional(),
        tattoos: z.array(TattooSchema).optional(),
        musicalIdentity: z
          .object({
            genres: z.array(z.string()),
            vocalProfile: z.string(),
            artisticPersona: z.string(),
            visualSignature: z.string(),
            avoidVisualElements: z.array(z.string()),
          })
          .optional(),
        wardrobePreferences: z
          .object({
            preferredStyles: z.array(z.string()),
            preferredFabricsAndPalette: z.array(z.string()),
            avoidStyles: z.array(z.string()),
            notes: z.string(),
          })
          .optional(),
        referenceInstruments: z.array(EquipmentSchema).optional(),
        referenceMicrophones: z.array(EquipmentSchema).optional(),
        bandMembers: z.array(BandMemberSchema).optional(),
        durablePreferences: z.array(z.string()).optional(),
        productionEvaluations: z
          .array(
            z.object({
              id: z.string().trim().min(1),
              projectId: z.string().nullable().optional(),
              runId: z.string().nullable().optional(),
              productionTitle: z.string().trim().min(1),
              wardrobeSummary: z.string().default(''),
              scenarioSummary: z.string().optional(),
              rating: z.number().int().min(1).max(5).nullable().optional(),
              notes: z.string().default(''),
              createdAt: z.string().trim().min(4),
            }),
          )
          .optional(),
      })
      .parse(rawInput)
    return orchestrator.saveArtistIdentityProfile(ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.uploadArtistIdentityImage, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        channelId: z.string().trim().min(1),
        sourceFilePath: z.string().trim().min(3),
        role: RefRoleEnum,
        memberId: z.string().trim().nullable().optional(),
        equipmentId: z.string().trim().nullable().optional(),
        label: z.string().trim().max(180).optional(),
        explicitUserCharacterSheetReplace: z.boolean().optional(),
        explicitUserBandSheetReplace: z.boolean().optional(),
        autoInterpretSheet: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.uploadArtistIdentityImage(ownerUserId, input)
  })

  const SemanticCategoryEnum = z.enum([
    'face_front',
    'face_three_quarter_left',
    'face_three_quarter_right',
    'face_profile_left',
    'face_profile_right',
    'face_closeup',
    'face_expression',
    'detail_eyes',
    'detail_beard',
    'detail_skin',
    'detail_hair',
    'tattoo_neck',
    'tattoo_right_arm',
    'tattoo_left_arm',
    'tattoo_other',
    'body_front',
    'body_side',
    'body_back',
    'body_full',
    'band_ensemble',
    'musician_face',
    'musician_body_instrument',
    'unclassified',
  ])

  ipcMain.handle(IPC.aiStudio.interpretArtistSheet, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        channelId: z.string().trim().min(1),
        sheetRole: z.enum(['character_sheet', 'band_sheet']),
        expectedCount: z.number().int().min(1).max(12).nullable().optional(),
        useSemanticVision: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.interpretArtistSheet(ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.saveManualSheetCrop, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        channelId: z.string().trim().min(1),
        sheetRole: z.enum(['character_sheet', 'band_sheet']),
        cropBox: z.object({
          x: z.number().min(0).max(1),
          y: z.number().min(0).max(1),
          width: z.number().gt(0).max(1),
          height: z.number().gt(0).max(1),
        }),
        semanticCategory: SemanticCategoryEnum,
        label: z.string().trim().min(1).max(160),
        replaceCropId: z.string().trim().nullable().optional(),
        memberId: z.string().trim().nullable().optional(),
      })
      .parse(rawInput)
    return orchestrator.saveManualSheetCrop(ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.removeExtractedSheetCrop, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        channelId: z.string().trim().min(1),
        sheetRole: z.enum(['character_sheet', 'band_sheet']),
        cropId: z.string().trim().min(1),
      })
      .parse(rawInput)
    return orchestrator.removeExtractedSheetCrop(ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.removeArtistReferenceImage, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        channelId: z.string().trim().min(1),
        role: RefRoleEnum,
        localPath: z.string().trim().min(3),
        memberId: z.string().trim().nullable().optional(),
        equipmentId: z.string().trim().nullable().optional(),
        explicitUserCharacterSheetReplace: z.boolean().optional(),
        explicitUserBandSheetReplace: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.removeArtistReferenceImage(ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.reviewArtistMemory, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        channelId: z.string().trim().min(1),
        memoryId: z.string().trim().min(1),
        decision: z.enum(['confirmed', 'dismissed', 'deleted']),
      })
      .parse(rawInput)
    return orchestrator.reviewArtistMemory(ownerUserId, input.channelId, input.memoryId, input.decision)
  })

  aiStudioHandlersRegistered = true

  // Descoberta automática inicial da conta Google Flow e restauração de filas persistentes (nunca retoma produções pausadas pelo usuário)
  if (process.env.VITEST !== 'true' && process.env.NODE_ENV !== 'test') {
    setTimeout(() => {
      void orchestrator
        .getFlowAccountCapabilities({
          trigger: 'startup',
          forceRefresh: false,
          allowStaleWhileRevalidate: true,
        })
        .catch(() => undefined)
    }, 5_000)
    setTimeout(() => {
      void orchestrator.restorePersistedQueuesOnBoot().catch(() => undefined)
    }, 8_000)
  }
}
