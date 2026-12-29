import { ArtisticMetadataSchema } from '../../shared/creativeEngine/cinematicBookends'
import { app, BrowserWindow, Notification, ipcMain } from 'electron'
import { z } from 'zod'
import { IPC } from '../../shared/types'
import { MUSIC_STRUCTURE_CHOICES } from '../../shared/musicAnalysis'
import { getUserDataPath } from '../paths'
import { aiStudioRepository } from '../repositories/aiStudioRepository'
import { accountService } from '../services/account/accountService'
import { defaultAiStudioAsyncJobManager } from '../services/aiStudio/AiStudioAsyncJobManager'
import { AiStudioProductionOrchestrator } from '../services/aiStudio/AiStudioProductionOrchestrator'
import { AtlasToolsExecutor } from '../services/aiStudio/AtlasToolsExecutor'
import { resolveAtlasInstanceIsolation } from '../services/flow/flowInstanceIsolation'
import { logger } from '../services/logging/logger'
import { ATLAS_AI_PROVIDER_IDS } from '../../shared/ai/providers'
import type { AiModelsHub } from '../services/aiModels/AiModelsHub'
import type { AntigravityService } from '../services/antigravity/AntigravityService'
import type { ClaudeService } from '../services/claude/ClaudeService'
import type { CodexService } from '../services/codex/CodexService'

const ATLAS_AI_PROVIDER_ENUM = z.enum(ATLAS_AI_PROVIDER_IDS)
const EDITING_DIRECTOR_PROVIDER_ENUM = z.enum([...ATLAS_AI_PROVIDER_IDS, 'manual'] as const)

const StageDirectorOverrideSchema = z.object({
  provider: ATLAS_AI_PROVIDER_ENUM,
  model: z.string().trim().max(120).nullable().optional(),
  effort: z.string().trim().max(40).nullable().optional(),
})

const PrimaryAiDirectorSchema = z.object({
  provider: ATLAS_AI_PROVIDER_ENUM,
  model: z.string().trim().max(120).nullable().optional(),
  effort: z.string().trim().max(40).nullable().optional(),
  stageOverrides: z
    .object({
      music_interpretation: StageDirectorOverrideSchema.nullable().optional(),
      creative_direction: StageDirectorOverrideSchema.nullable().optional(),
      visual_bible: StageDirectorOverrideSchema.nullable().optional(),
      storyboard: StageDirectorOverrideSchema.nullable().optional(),
      visual_qc: StageDirectorOverrideSchema.nullable().optional(),
      editing: StageDirectorOverrideSchema.nullable().optional(),
    })
    .optional(),
  updatedAt: z.string().nullable().optional(),
})

const LipsyncCutDurationSchema = z.object({
  mode: z.enum(['intelligent', 'custom']),
  targetDurationSec: z.number().positive().nullable().optional(),
  maxDurationSec: z.number().positive().nullable().optional(),
  note: z.string().max(240).nullable().optional(),
})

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
  referenceImageModel: z.string().trim().max(120).optional(),
  sceneImageModel: z.string().trim().max(120).optional(),
  brollModel: z.string().trim().max(120).optional(),
  projectFolderPath: z.string().trim().nullable().optional(),
  projectFolderCustomized: z.boolean().optional(),
  requestedComfyScenePercent: z.number().min(0).max(100).nullable().optional(),
  requestedBrollScenePercent: z.number().min(0).max(100).nullable().optional(),
  startAnalysisOnCreate: z.boolean().optional(),
  productionConfig: z
    .object({
      presentationStyle: z.string().optional(),
      editorialFormat: z.string().optional(),
      referenceImageModel: z.string().trim().max(120).nullable().optional(),
      sceneImageModel: z.string().trim().max(120).nullable().optional(),
      flowImageResolution: z.string().trim().max(40).nullable().optional(),
      flowVideoResolution: z.string().trim().max(40).nullable().optional(),
      flowModality: z.enum(['auto', 'free_only', 'allow_paid']).optional(),
      flowDownloadQuality: z.enum(['original', '1080p', '4k']).optional(),
      useNetworkVolume: z.boolean().optional(),
      autoTemporaryPod: z.boolean().optional(),
      preferredGpuId: z.string().nullable().optional(),
      networkVolumeId: z.string().nullable().optional(),
      experimentalIncludeLyricsInLtxVocal: z.boolean().optional(),
      destinationFolderSource: z
        .enum(['audio_folder', 'custom', 'existing_project', 'atlas_default'])
        .optional(),
      finalizationMode: z.enum(['auto_export', 'review_before_export']).optional(),
      primaryAiDirector: PrimaryAiDirectorSchema.nullable().optional(),
      lipsyncCutDuration: LipsyncCutDurationSchema.nullable().optional(),
      brollResolutionStrategy: z.enum(['editor_ai', 'initial_batch']).optional(),
      editingDirectorProvider: EDITING_DIRECTOR_PROVIDER_ENUM.optional(),
      editingDirectorAutonomyMode: z
        .enum(['manual', 'assisted', 'autonomous_direction', 'full_creative_director'])
        .optional(),
      paidBudgetAuthorization: z
        .object({
          authorized: z.boolean(),
          authorizedAtIso: z.string(),
          approvedMaxRunpodUsd: z.number().nonnegative().nullable(),
          approvedMaxFlowCredits: z.number().nonnegative().nullable(),
          estimatedRunpodUsd: z.number().nonnegative().nullable(),
          estimatedFlowCredits: z.number().nonnegative().nullable(),
          gpuLabel: z.string().nullable().optional(),
          allowContinuousExecution: z.literal(true),
          note: z.string().nullable().optional(),
        })
        .nullable()
        .optional(),
      creativeFreedom: z
        .object({
          allowWebResearch: z.boolean(),
          allowExternalStockMedia: z.boolean(),
          allowPersonalLibrary: z.boolean(),
          allowFlowNewImages: z.boolean().optional(),
          allowFlowComplementaryScenes: z.boolean(),
          allowComfyAdditionalTakes: z.boolean(),
          allowLocalCustomCompositions: z.boolean(),
          brollExpansionQuantityMode: z.enum(['intelligent', 'custom', 'broad_creative']).optional(),
          brollExpansionCustomCount: z.number().int().positive().nullable().optional(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  sceneGenerationMode: z.enum(['automatic', 'manual_flow']).optional(),
  referenceGenerationMode: z.enum(['automatic', 'manual_flow']).optional(),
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
  editExistingVersion: z.boolean().optional(),
  revisionReason: z.string().trim().max(500).optional(),
})

export interface AiStudioHandlerDeps {
  claudeService?: ClaudeService
  codexService?: CodexService
  antigravityService?: AntigravityService
  aiModelsHub?: AiModelsHub
}

let singletonOrchestrator: AiStudioProductionOrchestrator | null = null
let configuredOrchestratorDeps: AiStudioHandlerDeps = {}
let asyncJobBridgeRegistered = false
let aiStudioHandlersRegistered = false

export function getAiStudioOrchestrator(deps?: AiStudioHandlerDeps): AiStudioProductionOrchestrator {
  if (deps && (deps.claudeService || deps.codexService || deps.antigravityService || deps.aiModelsHub)) {
    configuredOrchestratorDeps = { ...configuredOrchestratorDeps, ...deps }
  }
  if (!singletonOrchestrator) {
    singletonOrchestrator = new AiStudioProductionOrchestrator({
      executor: new AtlasToolsExecutor(),
      claudeService: configuredOrchestratorDeps.claudeService,
      codexService: configuredOrchestratorDeps.codexService,
      antigravityService: configuredOrchestratorDeps.antigravityService,
      aiModelsHub: configuredOrchestratorDeps.aiModelsHub,
      callbacks: {
        onRunUpdated: (ev) => broadcastToRenderers(IPC.aiStudio.runUpdated, ev),
        onAsyncJobUpdated: (ev) => broadcastToRenderers(IPC.aiStudio.asyncJobUpdated, ev),
        onFlowAccountCapabilitiesUpdated: (snapshot) =>
          broadcastToRenderers(IPC.aiStudio.flowAccountCapabilitiesUpdated, snapshot),
        onEditorProjectChanged: (event) =>
          broadcastToRenderers(IPC.editor.projectChanged, event),
        onProductionNotification: (event) => {
          broadcastToRenderers(IPC.aiStudio.productionNotification, event)
          try {
            if (Notification.isSupported()) {
              new Notification({ title: event.title, body: event.body }).show()
            }
          } catch {
            /* notificação nativa opcional */
          }
        },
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

export function registerAiStudioHandlers(deps?: AiStudioHandlerDeps) {
  if (aiStudioHandlersRegistered) return
  const orchestrator = getAiStudioOrchestrator(deps)

  ipcMain.handle(IPC.aiStudio.listHub, async () => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.listHubData(ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.createRun, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = CreateRunSchema.parse(rawInput ?? {})
    return orchestrator.createProductionRun({ ...input, ownerUserId })
  })

  ipcMain.handle(IPC.aiStudio.validateDestinationFolder, async (_e, rawInput: unknown) => {
    const input = z
      .object({
        folderPath: z.string().trim(),
        audioFilePath: z.string().trim().nullable().optional(),
      })
      .parse(rawInput ?? {})
    return orchestrator.validateDestinationFolder(input)
  })

  ipcMain.handle(IPC.aiStudio.getWorkspace, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const id = z.string().trim().min(1).parse(runId)
    const snapshot = orchestrator.getWorkspaceSnapshot(id, ownerUserId)
    // Só a produção aberta na tela mantém a pasta 00_Flow atualizada e vigiada.
    orchestrator.noteManualFlowWorkspaceViewed(id, ownerUserId)
    // A requalificação de transporte e o LipSync QC usam as mídias existentes, em CPU e fora da abertura da tela.
    void orchestrator.recoverExistingPerformanceQc(id, ownerUserId).catch(() => undefined)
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

  ipcMain.handle(IPC.aiStudio.confirmMusicStructure, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z.object({
      runId: z.string().trim().min(1),
      expectedRevision: z.string().min(1),
      edits: z.array(z.object({ cutId: z.string().min(1), choice: z.enum(MUSIC_STRUCTURE_CHOICES) })),
    }).parse(rawInput)
    return orchestrator.confirmMusicStructure(input, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.generateCreativeConcepts, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        forceRegenerate: z.boolean().optional(),
        userCreativeNotes: z.string().max(4000).optional(),
      })
      .parse(rawInput)
    return orchestrator.generateCreativeConcepts(input.runId, ownerUserId, {
      forceRegenerate: input.forceRegenerate,
      userCreativeNotes: input.userCreativeNotes,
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
        confirmCascadeInvalidation: z.boolean().optional(),
        autoStartArtDirection: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.approveConcept(input.runId, ownerUserId, input.conceptId, input.humanNote, {
      confirmCascadeInvalidation: input.confirmCascadeInvalidation,
      autoStartArtDirection: input.autoStartArtDirection,
    })
  })

  ipcMain.handle(IPC.aiStudio.generateCoverageMap, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        forceRegenerate: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.generateCoverageMap(input.runId, ownerUserId, {
      forceRegenerate: input.forceRegenerate,
    })
  })

  ipcMain.handle(IPC.aiStudio.updateCoverageMap, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        patch: z.record(z.string(), z.unknown()),
      })
      .parse(rawInput)
    return orchestrator.updateCoverageMap(
      input.runId,
      ownerUserId,
      input.patch as import('../../shared/aiStudio/coverageMap').CoverageMapEditPatch,
    )
  })

  ipcMain.handle(IPC.aiStudio.runArtDirection, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        forceRegenerate: z.boolean().optional(),
        userCreativeNotes: z.string().max(4000).optional(),
      })
      .parse(rawInput)
    return orchestrator.runArtDirection(input.runId, ownerUserId, {
      forceRegenerate: input.forceRegenerate,
      userCreativeNotes: input.userCreativeNotes,
    })
  })

  ipcMain.handle(IPC.aiStudio.updateVisualBible, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        patch: z.record(z.string(), z.unknown()),
      })
      .parse(rawInput)
    return orchestrator.updateVisualBible(
      input.runId,
      ownerUserId,
      input.patch as import('../../shared/aiStudio/visualBible').VisualBibleEditPatch,
    )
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
        maxRetriesPerRef: z.number().int().min(1).max(8).optional(),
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
        approvalMode: z.enum(['approved', 'approved_with_aesthetic_caveats']).optional(),
        aestheticCaveats: z.array(z.string().trim().min(1)).optional(),
        allowRevisionOverride: z.boolean().optional(),
        selectiveVisualBiblePatch: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(rawInput)
    return orchestrator.approveAndLockReference(
      input.runId,
      ownerUserId,
      input.referenceId,
      input.humanNote,
      {
        approvalMode: input.approvalMode,
        aestheticCaveats: input.aestheticCaveats,
        allowRevisionOverride: input.allowRevisionOverride,
        selectiveVisualBiblePatch:
          input.selectiveVisualBiblePatch as import('../../shared/aiStudio/visualBible').VisualBibleEditPatch | undefined,
      },
    )
  })

  ipcMain.handle(IPC.aiStudio.restoreReferenceVersion, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        referenceId: z.string().trim().min(1),
        targetVersion: z.number().int().positive(),
        reason: z.string().trim().optional(),
      })
      .parse(rawInput)
    return orchestrator.restoreReferenceVersion(
      input.runId,
      ownerUserId,
      input.referenceId,
      input.targetVersion,
      input.reason,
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

  ipcMain.handle(IPC.aiStudio.getManualFlowKit, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.getManualFlowKit(input.runId, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.exportManualFlowKit, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        folderPath: z.string().trim().min(3).nullable().optional(),
      })
      .parse(rawInput)
    return orchestrator.exportManualFlowKit(input.runId, ownerUserId, input.folderPath ?? null)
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

  ipcMain.handle(IPC.aiStudio.surgicalEditSceneFrame, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        sceneNumber: z.number().int().positive(),
        instruction: z.string().trim().min(4).max(1200),
        referenceIds: z.array(z.string().trim().min(1)).max(2).optional(),
        sourceAssetId: z.string().trim().min(1).optional(),
      })
      .parse(rawInput)
    return orchestrator.surgicalEditSceneFrame(input.runId, ownerUserId, {
      sceneNumber: input.sceneNumber,
      instruction: input.instruction,
      referenceIds: input.referenceIds,
      sourceAssetId: input.sourceAssetId,
    })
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
        confirmPaidGpuCost: z.boolean().optional(),
        useNetworkVolume: z.boolean().optional(),
        networkVolumeId: z.string().trim().optional(),
        dataCenterIds: z.array(z.string().trim().min(1)).optional(),
        sceneNumbers: z.array(z.number().int().positive()).optional(),
        allowBeforeImageBarrier: z.boolean().optional(),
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
        workflowPreset: z.enum(['ltx-2.3-hq-a', 'ltx-2.3-hq-b', 'ltx-2.3-hq-c', 'ltx-2.3']).optional(),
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
        name: z.string().trim().min(3).max(80).default('AtlasStudio-LTX23'),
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

  ipcMain.handle(IPC.aiStudio.finalizeRun, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.finalizeRun(z.string().trim().min(1).parse(runId), ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.reopenRun, async (_e, runId: string) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    return orchestrator.reopenRun(z.string().trim().min(1).parse(runId), ownerUserId)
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
        allowOverwriteManualEdits: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.assembleNativeTimeline(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.restoreAiOriginalTimeline, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.restoreAiOriginalTimeline(input.runId, ownerUserId)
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
        useEditorTimeline: z.boolean().optional(),
      })
      .parse(rawInput)
    return orchestrator.exportLocalPreview(input.runId, ownerUserId, input)
  })

  ipcMain.handle(IPC.aiStudio.getProductionCostEstimate, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z.object({ runId: z.string().trim().min(1) }).parse(rawInput)
    return orchestrator.getProductionCostEstimate(input.runId, ownerUserId)
  })

  ipcMain.handle(IPC.aiStudio.authorizeProductionBudget, async (_e, rawInput: unknown) => {
    const ownerUserId = await resolveAuthenticatedOwnerUserId()
    const input = z
      .object({
        runId: z.string().trim().min(1),
        approvedMaxRunpodUsd: z.number().nonnegative().nullable().optional(),
        approvedMaxFlowCredits: z.number().nonnegative().nullable().optional(),
        note: z.string().trim().max(400).optional(),
      })
      .parse(rawInput)
    return orchestrator.authorizeProductionBudget(input.runId, ownerUserId, {
      approvedMaxRunpodUsd: input.approvedMaxRunpodUsd,
      approvedMaxFlowCredits: input.approvedMaxFlowCredits,
      note: input.note,
    })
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
        requestedFormat: z
          .enum(['ai_decides', 'live_show', 'studio', 'acoustic', 'narrative', 'cinematic', 'hybrid', 'documentary'])
          .optional(),
        lipsyncWorkflowPreset: z.string().trim().nullable().optional(),
        lipsyncCutDuration: LipsyncCutDurationSchema.nullable().optional(),
        brollResolutionStrategy: z.enum(['editor_ai', 'initial_batch']).optional(),
        primaryAiDirector: PrimaryAiDirectorSchema.nullable().optional(),
        imageModel: z.string().trim().nullable().optional(),
        referenceImageModel: z.string().trim().nullable().optional(),
        sceneImageModel: z.string().trim().nullable().optional(),
        brollModel: z.string().trim().nullable().optional(),
        flowModality: z.enum(['auto', 'free_only', 'allow_paid']).optional(),
        flowDownloadQuality: z.enum(['original', '1080p', '4k']).optional(),
        flowImageResolution: z.string().trim().max(40).nullable().optional(),
        flowVideoResolution: z.string().trim().max(40).nullable().optional(),
        autonomyLevel: z.enum(['step_by_step', 'concept_and_refs', 'autonomous_bounded']).optional(),
        finalizationMode: z.enum(['auto_export', 'review_before_export']).optional(),
        editingDirectorProvider: EDITING_DIRECTOR_PROVIDER_ENUM.optional(),
        editingDirectorAutonomyMode: z
          .enum(['manual', 'assisted', 'autonomous_direction', 'full_creative_director'])
          .optional(),
        creativeFreedom: z
          .object({
            allowWebResearch: z.boolean(),
            allowExternalStockMedia: z.boolean(),
            allowPersonalLibrary: z.boolean(),
            allowFlowNewImages: z.boolean().optional(),
            allowFlowComplementaryScenes: z.boolean(),
            allowComfyAdditionalTakes: z.boolean(),
            allowLocalCustomCompositions: z.boolean(),
            brollExpansionQuantityMode: z.enum(['intelligent', 'custom', 'broad_creative']).optional(),
            brollExpansionCustomCount: z.number().int().positive().nullable().optional(),
          })
          .nullable()
          .optional(),
        sceneGenerationMode: z.enum(['automatic', 'manual_flow']).optional(),
        referenceGenerationMode: z.enum(['automatic', 'manual_flow']).optional(),
        userCreativeNotes: z.string().max(4000).optional(),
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
        artisticMetadata: ArtisticMetadataSchema.optional(),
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
        provider: ATLAS_AI_PROVIDER_ENUM.nullable().optional(),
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

  // Descoberta automática inicial da conta Google Flow e restauração de filas persistentes
  // (nunca retoma produções pausadas/finalizadas nem executa auto-retomada em clones de validação/teste)
  if (process.env.VITEST !== 'true' && process.env.NODE_ENV !== 'test') {
    const bootIsolation = resolveAtlasInstanceIsolation(process.env, {
      userDataPath: getUserDataPath(),
      isPackaged: app.isPackaged,
    })
    if (bootIsolation.allowLiveFlowPilotAutoStart) {
      setTimeout(() => {
        void orchestrator
          .getFlowAccountCapabilities({
            trigger: 'startup',
            forceRefresh: false,
            allowStaleWhileRevalidate: true,
          })
          .catch(() => undefined)
      }, 5_000).unref?.()
    }
    if (bootIsolation.allowBootQueueAutoRestore) {
      setTimeout(() => {
        void orchestrator.restorePersistedQueuesOnBoot().catch(() => undefined)
      }, 8_000).unref?.()
    } else if (bootIsolation.mode !== 'isolated_test') {
      // Quando apenas ferramentas pagas foram inibidas (ex.: FORBID_ALL_PAID_TOOLS=1), executa higiene
      // 100% local e gratuita (classificação v75 + fechamento de lotes órfãos) sem retomar filas/GPUs.
      setTimeout(() => {
        void orchestrator
          .restorePersistedQueuesOnBoot({ autoResumeInterruptedBatches: false, watchdogProvider: null })
          .catch(() => undefined)
      }, 8_000).unref?.()
      logger.info('ai_studio.boot_recovery.hygiene_only_by_isolation', {
        mode: bootIsolation.mode,
        instanceId: bootIsolation.instanceId,
        reason: bootIsolation.reason,
      })
    } else {
      logger.info('ai_studio.boot_recovery.skipped_by_isolation', {
        mode: bootIsolation.mode,
        instanceId: bootIsolation.instanceId,
        reason: bootIsolation.reason,
      })
    }
  }
}
