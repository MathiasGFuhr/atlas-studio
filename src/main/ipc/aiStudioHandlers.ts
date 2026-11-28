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

const AuthorizeSchema = z.object({
  runId: z.string().trim().min(1),
  scope: z.enum(['references_only', 'paid_generation', 'full_pipeline']).optional(),
  maxReferences: z.number().int().nonnegative().max(32),
  maxGeneratedImages: z.number().int().nonnegative().max(72),
  maxFlowCredits: z.number().nonnegative(),
  maxVeoVideos: z.number().int().nonnegative().max(24).optional(),
  maxComfyJobs: z.number().int().nonnegative().max(48).optional(),
  maxRunpodUsd: z.number().nonnegative().optional(),
  allowPilotQcDelegation: z.boolean().optional(),
  allowedReferenceIds: z.array(z.string().trim().min(1)).optional(),
  allowedTools: z.array(z.string().trim().min(1)).optional(),
  humanAuthorizationNote: z.string().trim().min(5),
  supersedesApprovalId: z.string().trim().optional(),
})

const EnqueueGenSchema = z.object({
  runId: z.string().trim().min(1),
  authorizationId: z.string().trim().min(1),
  kind: z.enum(['reference_image', 'scene_frame', 'broll_video', 'lipsync_video']),
  referenceId: z.string().trim().optional(),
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
})

let singletonOrchestrator: AiStudioProductionOrchestrator | null = null
let asyncJobBridgeRegistered = false

export function getAiStudioOrchestrator(): AiStudioProductionOrchestrator {
  if (!singletonOrchestrator) {
    singletonOrchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      callbacks: {
        onRunUpdated: (ev) => broadcastToRenderers(IPC.aiStudio.runUpdated, ev),
        onAsyncJobUpdated: (ev) => broadcastToRenderers(IPC.aiStudio.asyncJobUpdated, ev),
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

export function registerAiStudioHandlers() {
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
    return orchestrator.getWorkspaceSnapshot(z.string().trim().min(1).parse(runId), ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.runMusicAnalysis, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.runMusicAnalysis(z.string().trim().min(1).parse(runId), ownerUserId)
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

  ipcMain.handle(IPC.aiStudio.authorizePaidStage, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = AuthorizeSchema.parse(rawInput)
    return orchestrator.authorizePaidStage(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.revokeAuthorization, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        approvalId: z.string().trim().min(1),
        reason: z.string().trim().min(5),
      })
      .parse(rawInput)
    return orchestrator.revokeAuthorization(input.runId, ownerUserId, input.approvalId, input.reason)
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

  ipcMain.handle(IPC.aiStudio.enqueueLipsyncBatch, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        authorizationId: z.string().trim().min(1),
        sceneNumbers: z.array(z.number().int().positive()).min(1).max(24),
        allowTemporaryPodCreation: z.boolean().optional(),
        temporaryPodGpuAllowlist: z.array(z.string().trim().min(1)).optional(),
        terminateTemporaryPodOnFinish: z.boolean().optional(),
        useNetworkVolume: z.boolean().optional(),
        networkVolumeId: z.string().trim().optional(),
        dataCenterIds: z.array(z.string().trim().min(1)).optional(),
      })
      .parse(rawInput)
    return orchestrator.enqueueLipsyncBatch(input.runId, ownerUserId, input)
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
}
