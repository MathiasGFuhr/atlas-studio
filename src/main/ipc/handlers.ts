import { selectModelSyncFolder, listModelSyncVolumes, prepareModelSync, getModelSyncStatus, startModelSync, cancelModelSync } from '../services/comfy/runpod/ComfyModelSyncService'
import { movedPath } from '../services/storage/movedPaths'
import { app, ipcMain, dialog, clipboard, shell } from 'electron'
import type { BrowserWindow } from 'electron'
import { IPC } from '../../shared/types'
import type {
  AnalyzeQuickPromptRequest,
  AnalyzeTitleRequest,
  Channel,
  ChannelPrompt,
  SelectFolderOptions,
  ChannelVideo,
  ChannelVideoWriteInput,
  Project,
  ProjectPatch,
  ProjectType,
  AppSettings,
  RemoveProjectOptions,
  TaskStatus,
  TaskWriteInput,
  VideoListFilters,
} from '../../shared/types'
import { projectRepository } from '../repositories/projectRepository'
import { productionCenterRepository, assertProductionFlowCanCreate } from '../repositories/productionCenterRepository'
import { channelLinksRepository } from '../repositories/channelLinksRepository'
import { MUSIC_COVER_SIZE, buildCoverOutputFilename } from '../../shared/musicCover'
import type { ProductionCenterAction, ProductionArtworkKind } from '../../shared/productionCenter'
import { getFlowProjectPromptDocument } from '../services/storage/flowPromptDocument'
import { silentProcessManager } from '../services/process/SilentProcessManager'
import { describeBuild, getBuildInfo } from '../buildIdentity'
import { automaticBackupService } from '../db/automaticBackup'
import { flushDatabasePersist } from '../db/database'
import { resolveAtlasRuntimeEnvironment } from '../../shared/runtimeEnvironment'
import type { ComfyConfigPatch } from '../../shared/comfy'
import type { RunpodStartPodRequest, RunpodStopPodRequest } from '../../shared/runpod'
import type { ComfyConnectConfirmRequest } from '../../shared/comfyConnect'
import type { ComfyGpuRecoveryConfirmRequest } from '../../shared/comfyGpuRecovery'
import type { LtxEnvironmentPlan } from '../../shared/ltxEnvironment'
import type { LtxPresetRuntimeId } from '../../shared/aiStudio/ltx23Provisioning'
import type { RunpodSelectionStrategy } from '../../shared/runpodGpuSelection'
import { defaultRunpodGpuTelemetryStore } from '../services/aiStudio/RunpodGpuTelemetryStore'
import {
  comfyQueueService,
  confirmComfyConnect,
  confirmComfyGpuRecovery,
  discoverComfyUrl,
  getComfyConfig,
  exportLtxWorkflow,
  getLtxEnvPlan,
  getLtxEnvironmentStatus,
  getCachedRunpodInfraStatus,
  getRunpodGpuSelectionLiveState,
  getRunpodInfraStatus,
  setupGlobalModelLibrary,
  getRunpodPodLifecycle,
  previewRunpodGpuSelection,
  importComfyWorkflow,
  latestComfyView,
  listComfyViews,
  bootstrapLtxEnvironmentAuto,
  detectLtxEnvironmentAuto,
  getRunpodS3CredentialStatus,
  getSavedLtxDetection,
  prepareComfyConnect,
  prepareLipsyncControlledTest,
  prepareGpuRecoveryValidation,
  prepareLtxControlledValidationPlan,
  previewRunpodPodStart,
  stopRunpodExistingPod,
  cleanupSupersededRunpodPodsForAccount,
  refreshComfyConnectStatus,
  saveComfyConfig,
  saveLtxEnvPlan,
  saveRunpodS3CredentialBundle,
  saveRunpodS3CredentialsAndBootstrap,
  startComfyBatch,
  startRunpodExistingPod,
  testComfyConnection,
  validateComfyCredentials,
  validateLtxPhase4Environment,
} from '../services/comfy'
import {
  createProjectFolder,
  folderExists,
  resolveEnvironmentRoot,
  resolveFolderDialogStart,
} from '../services/storage/projectFolders'
import { financeRepository } from '../repositories/financeRepository'
import { settingsRepository } from '../repositories/settingsRepository'
import type { CodexService } from '../services/codex/CodexService'
import type { CodexRuntimeManager } from '../services/codex/CodexRuntimeManager'
import {
  listCodexModels,
  readConfiguredModel,
  resolveEffectiveCodexModel,
} from '../services/codex/codexModels'
import {
  clearProfilePhotoFiles,
  importProfilePhoto,
  readImageDataUrl,
} from '../services/storage/profilePhoto'
import { importChannelImage } from '../services/storage/channelMedia'
import { channelRepository } from '../repositories/channelRepository'
import { promptRepository } from '../repositories/promptRepository'
import { quickPromptRepository } from '../repositories/quickPromptRepository'
import type { CustomPrompt } from '../../shared/quickPrompts/types'
import { sharedPromptService } from '../services/quickPrompts/sharedPromptService'
import { accountService } from '../services/account/accountService'
import { aiClipAccessGate } from '../services/aiStudio/aiClipAccessGate'
import { ownerStationGate } from '../services/security/ownerStationGate'
import { teamChatService } from '../services/teamChat/teamChatService'
import type {
  AtlasAuthInput,
  TeamChatCreateGroupInput,
  TeamChatSendInput,
} from '../../shared/account'
import {
  LIPSYNC_AUDIO_EXTENSIONS,
  type LipSyncRefCreateInput,
  type LipSyncRefListFilters,
  type LipSyncRefUpdateInput,
  type LipSyncSubject,
} from '../../shared/lipSyncRefs'
import { lipSyncRefRepository } from '../repositories/lipSyncRefRepository'
import { lipSyncSceneImageWatcher } from '../services/storage/lipSyncFolderWatcher'
import { musicRepository } from '../repositories/musicRepository'
import { transcribeLocalAudio } from '../services/shorts/transcribeLocal'
import {
  parseMusicCaptionLanguage,
  parseMusicCaptionModel,
  resolveWhisperModelName,
  type MusicCaption,
  type MusicTrack,
} from '../../shared/musicAnalysis'
import type {
  MusicCaptionFinishedEvent,
  MusicCaptionJob,
  MusicCaptionStateEvent,
} from '../../shared/musicCaptionGeneration'
import { shortsRepository } from '../repositories/shortsRepository'
import { analyzeShortsJob, regenerateShortsClipCopy } from '../services/shorts/ShortsPipeline'
import { getShortsPublicationDraft, scheduleShortsPublication } from '../services/shorts/shortPublicationService'
import { resolveShortsSource } from '../../shared/shortsPublication'
import { shortFileNames } from '../../shared/shortFileName'
import { resolveShortsExportRoot, prepareShortsExport, commitShortsExport } from '../services/shorts/shortsExportStorage'
import { loadShortsAnalysisPlan } from '../services/shorts/ShortsAnalysisPlanner'
import { exportVideoClip, probeVideo } from '../services/media/ffmpegVideo'
import { toAtlasMediaUrl } from '../services/media/atlasMediaProtocol'
import { ensureShortsClipPoster, ensureShortsClipPosters, ensureShortsThumbnail, presentShortsJob } from '../services/shorts/shortsThumbnail'
import {
  clearProjectLogo,
  createFromSourceVideo,
  deleteProject as deleteShortsProject,
  markClipExported,
  removeClip as removeShortsClip,
  setProjectLogo,
  toImportResult,
  updateClip as updateShortsClip,
  updateProjectSettings,
} from '../services/shorts/ShortsProjectService'
import {
  buildSrt,
  buildVerticalCropPlan,
  buildClipFramingPlan,
  cuesForClip,
  parseSrt,
} from '../../shared/shortsExport'
import { buildFramingExportFilter } from '../../shared/shortsFraming'
import {
  SHORTS_OUTPUT_HEIGHT,
  SHORTS_OUTPUT_WIDTH,
  SHORTS_VIDEO_EXTENSIONS,
  shortsExportWindow,
  type ShortsAnalyzeInput,
  type ShortsClipPatch,
  type ShortsCopyFields,
  type ShortsJob,
  type ShortsPublicationInput,
} from '../../shared/shorts'
import { resolveShortsEditorialContext } from '../services/shorts/editorialContext'
import { generateCutOutroOverlay } from '../services/editor/cutOutroGenerator'
import { activeLogoSettings, centeredShortLogo } from '../../shared/shortsLogo'
import { SHORT_NAME_WATERMARK_SCALE } from '../../shared/editor/automaticShorts'
import { buildShortCaptionAss } from '../../shared/shortCaptions'
import { getUserDataPath } from '../paths'
import { ensureShortNameWatermark } from '../services/shorts/shortNameWatermark'
import { randomWatermarkForChannel } from '../services/editor/editorDeliveryStorage'
import type { ShortsProjectListFilters } from '../../shared/shortsProject'
import { taskRepository } from '../repositories/taskRepository'
import { logger } from '../services/logging/logger'
import type { AntigravityService } from '../services/antigravity/AntigravityService'
import { ClaudeService } from '../services/claude/ClaudeService'
import type { ClaudeIntegrationMode } from '../../shared/agents/claude'
import type { AutoCutPreset, MusicSegment, MusicCutMode } from '../../shared/musicAnalysis'
import type { MusicAdviseRequest } from '../../shared/audio/audioCutAdvisor'
import type { AudioExportFormat, Mp3Bitrate } from '../../shared/audio/audioExport'
import { adviseMusicCutsWithCodex } from '../services/audio/CodexAudioCutAdvisor'
import { planMusicCutsWithAntigravity } from '../services/audio/AntigravityMusicCutPlanner'
import type { MusicAiCutRequest } from '../../shared/audio/aiCutPlan'
import {
  cancelMusicIntelligenceAnalysis,
  mutateIntelligentReport,
  runMusicIntelligenceAnalysis,
} from '../services/musicIntelligence/MusicIntelligenceOrchestrator'
import { AiStudioStructuredAiRouter } from '../services/aiStudio/AiStudioStructuredAiRouter'
import { musicIntelligenceRepository } from '../services/musicIntelligence/MusicIntelligenceRepository'
import { diagnoseMusicEnvironment } from '../services/musicIntelligence/SourceSeparationService'
import type {
  MusicAnalysisConfig,
  MusicSegmentSubtype,
  MusicSegmentType,
} from '../../shared/musicIntelligence/types'
import { exportMusicSegment, exportMusicSegments } from '../services/audio/AudioExportService'
import {
  exportMusicCutsToLipSync,
  type MusicCutLipSyncInput,
} from '../services/audio/exportMusicCutsToLipSync'
import type { ChatAgentId, ChatSendMessageRequest } from '../../shared/chat/types'
import type { AgentProviderId } from '../../shared/agents/types'
import { ChatService } from '../services/chat/ChatService'
import type { AgentModelCatalog } from '../services/agents/AgentModelCatalog'
import { getWorkspaceCapabilities } from '../services/workspace/getWorkspaceCapabilities'
import {
  createChannelVideo,
  removeChannelVideo,
} from '../services/videos/musicVideoProjectService'
import { describeProjectRemoval, removeProjectEverywhere } from '../services/production/projectRemoval'
import {
  checkForAppUpdates,
  downloadAppUpdate,
  getAppUpdateStatus,
  installAppUpdate,
  scheduleAutoCheck,
} from '../services/updates/AppUpdateService'
import { registerEditorHandlers } from './editorHandlers'
import { resolveProjectDialogPath } from '../services/storage/projectDialogPath'
import { defaultFlowExpansionQueueBridge } from '../services/creativeEngine/FlowExpansionQueueBridge'
import { FlowBrollArtisticReview } from '../services/creativeEngine/FlowBrollArtisticReview'
import { registerFlowStudioHandlers } from './flowStudioHandlers'
import { registerAiStudioHandlers } from './aiStudioHandlers'
import { registerNeuralHandlers } from './neuralHandlers'
import { registerAtlasPreviewHandlers } from './atlasPreviewHandlers'
import { registerAtlasPreviewShowHandlers } from './atlasPreviewShowHandlers'
import { registerLiveDirectorHandlers } from './liveDirectorHandlers'
import { registerCompilationHandlers } from './compilationHandlers'
import { isLiveDirectorManagedProject } from '../services/liveDirector/LiveDirectorService'
import { registerCreativeRuntimeHandlers } from './creativeRuntimeHandlers'
import { registerLocalEnvironmentHandlers } from './localEnvironmentHandlers'
import { registerAiModelsHandlers } from './aiModelsHandlers'
import { getAtlasAiProvidersSnapshot } from '../services/production/releaseAi'
import { analyzeQuickPromptWithAi, analyzeTitleWithAi } from '../services/production/titleAndPromptAi'
import {
  deleteVoiceClip,
  getVoiceInputStatus,
  transcribeVoiceInput,
} from '../services/audio/VoiceTranscriptionService'
import { speakVoiceText, warmUpVoiceSpeech } from '../services/audio/VoiceSpeechService'
import path from 'node:path'
import fs from 'node:fs'

function channelFolderPath(channelId: string | null | undefined): string | null {
  if (!channelId) return null
  return channelRepository.get(channelId)?.folderPath ?? null
}

let ipcHandlersRegistered = false

export function registerIpcHandlers(deps: {
  codexService: CodexService
  runtimeManager: CodexRuntimeManager
  antigravityService: AntigravityService
  claudeService?: ClaudeService
  chatService: ChatService
  agentModelCatalog: AgentModelCatalog
  getMainWindow: () => BrowserWindow | null
}) {
  if (ipcHandlersRegistered) return
  const {
    codexService,
    runtimeManager,
    antigravityService,
    chatService,
    agentModelCatalog,
    getMainWindow,
  } = deps
  const claudeService = deps.claudeService ?? new ClaudeService({ getWindow: getMainWindow })

  const emitCapabilities = (bundle: Awaited<ReturnType<AgentModelCatalog['getAll']>>) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.agents.capabilitiesChanged, bundle)
    }
  }

  const emitSession = (session: Awaited<ReturnType<typeof accountService.getSession>>) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) win.webContents.send(IPC.account.changed, session)
  }

  const emitAiClipAccess = () => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.workspace.aiClipAccessChanged, aiClipAccessGate.getState())
    }
  }

  teamChatService.attachWindow(getMainWindow)
  void accountService
    .getSession()
    .then((session) => {
      if (session.user) {
        void teamChatService.start().catch((error) => {
          console.warn('[team-chat] falha ao iniciar na abertura:', error)
        })
      }
    })
    .catch(() => undefined)

  agentModelCatalog.onChange(emitCapabilities)

  const refreshModels = (provider?: AgentProviderId) => {
    void (provider ? agentModelCatalog.refresh(provider) : agentModelCatalog.refreshAll()).catch(
      () => undefined,
    )
  }

  ipcMain.handle(
    IPC.projects.list,
    (
      _e,
      filters?: { projectType?: ProjectType; query?: string; workspace?: 'music' | 'flow' | 'all' },
    ) => projectRepository.list(filters),
  )
  ipcMain.handle(IPC.projects.catalogCovers, async (_e, ids: string[]) => {
    const { getProjectCatalogCovers } = await import('../services/production/projectCatalogCovers')
    return getProjectCatalogCovers(ids)
  })
  ipcMain.handle(IPC.projects.catalogActivity, async () => {
    const { getProjectCatalogActivity } = await import('../services/production/projectCatalogActivity')
    return getProjectCatalogActivity()
  })
  ipcMain.handle(IPC.projects.clipStates, async () => {
    const [
      { projectClipStates },
      { readProjectsPublicationReadiness },
      { editorRepository },
      { getUserDataPath },
      { automaticWorking },
    ] = await Promise.all([
      import('../services/production/projectClipStates'),
      import('../services/production/projectPublicationReadiness'),
      import('../repositories/editorRepository'),
      import('../paths'),
      import('../services/atlasPreview/AtlasPreviewService'),
    ])
    return projectClipStates({
      userData: getUserDataPath(),
      listEditorProjects: () => editorRepository.listProjects(),
      isAutomaticRunning: automaticWorking,
      readPublicationReadiness: readProjectsPublicationReadiness,
    })
  })
  ipcMain.handle(IPC.projects.get, (_e, id: string) => projectRepository.get(id))
  ipcMain.handle(IPC.projects.productionGet, (_e, id: string, syncNamedArtworks?: boolean) => syncNamedArtworks === true ? productionCenterRepository.syncNamedArtworks(id) : productionCenterRepository.snapshot(id))
  ipcMain.handle(IPC.projects.productionMutate, (_e, id: string, action: ProductionCenterAction) => productionCenterRepository.mutate(id, action))
  ipcMain.handle(IPC.projects.productionImportArt, (_e, id: string, kind: ProductionArtworkKind, paths: string[]) => productionCenterRepository.importArtworks(id, kind, paths))
  const aiModelsHub = registerAiModelsHandlers()
  const release = () => import('../services/production/releasePackageService')
  const releaseDeps = { codexService, runtimeManager, claudeService, antigravityService, aiModelsHub }
  ipcMain.handle(IPC.projects.releaseGet, async (_e, id: string) => (await release()).getRelease(id, releaseDeps))
  ipcMain.handle(IPC.projects.releaseTexts, async (_e, id: string, request?: import('../../shared/releasePackage').ReleaseTextsRequest) => (await release()).generateReleaseTexts(id, releaseDeps, request))
  ipcMain.handle(IPC.projects.releaseSelectTitle, async (_e, id: string, title: string) => (await release()).selectReleaseTitle(id, title))
  ipcMain.handle(IPC.projects.releaseGenres, async (_e, id: string, genres: string[]) => (await release()).setReleaseGenres(id, genres))
  ipcMain.handle(IPC.projects.releaseReferences, async (_e, id: string, paths: string[]) => (await release()).setReleaseReferences(id, paths))
  ipcMain.handle(IPC.projects.releaseArt, async (_e, id: string, request: import('../../shared/releasePackage').ReleaseArtRequest) => (await release()).generateReleaseArt(id, request, releaseDeps))
  ipcMain.handle(IPC.projects.releaseUseArt, async (_e, id: string, artId: string) => (await release()).applyReleaseArt(id, artId))
  ipcMain.handle(IPC.projects.releaseNotifications, async () => {
    const { listReleaseNotifications } = await import('../services/production/releaseNotifications')
    return listReleaseNotifications()
  })
  void release().then((mod) => mod.startReleaseFlowNotifications()).catch(() => undefined)
  ipcMain.handle(IPC.projects.productionCreateFlow, async (_e, id: string) => {
    // Reuse the same local Flow project/batch creation as the gallery. No remote generation.
    const { flowVideoQueueService } = await import('../services/flow/video/FlowVideoQueueService')
    const snapshot = productionCenterRepository.snapshot(id)
    if (snapshot.flow) return snapshot
    assertProductionFlowCanCreate(id)
    const project = projectRepository.get(id)
    if (!project || project.workspace === 'flow') throw new Error('Projeto musical inexistente.')
    const created = flowVideoQueueService.createFlowProject({
      name: project.name, projectFolderPath: project.folderExists ? project.projectFolderPath : null,
    })
    if (project.channelId) projectRepository.update(created.id, { channelId: project.channelId })
    return productionCenterRepository.mutate(id, { kind: 'link_flow', flowProjectId: created.id })
  })
  ipcMain.handle(
    IPC.projects.create,
    async (
      _e,
      input: {
        name: string
        description?: string
        projectType: ProjectType
        channelId?: string | null
        projectFolderPath?: string | null
        workspace?: 'music' | 'flow'
      },
    ) => {
      const created = projectRepository.create(input)
      // Projeto de música/Lipsync com cantor → já nasce o projeto no Editor.
      if (created.workspace !== 'flow' && created.channelId) {
        try {
          const { seedEditorForMusicProject } = await import('../services/editor/editorComfyIngest')
          await seedEditorForMusicProject(created.id)
        } catch {
          /* Editor opcional no create */
        }
      }
      return created
    },
  )
  ipcMain.handle(IPC.projects.update, async (_e, id: string, patch: ProjectPatch) => {
    const updated = projectRepository.update(id, patch)
    if (updated && updated.workspace !== 'flow' && (patch.channelId !== undefined || updated.channelId)) {
      try {
        const { syncEditorProjectWithMusicProject } = await import(
          '../services/editor/editorComfyIngest'
        )
        await syncEditorProjectWithMusicProject(updated.id)
      } catch {
        /* Editor opcional no update */
      }
    }
    return updated
  })
  ipcMain.handle(IPC.projects.remove, (_e, id: string, options?: RemoveProjectOptions) =>
    removeProjectEverywhere(id, options),
  )
  ipcMain.handle(IPC.projects.removalItems, (_e, id: string) => describeProjectRemoval(id))

  ipcMain.handle(IPC.projects.createFolder, (_e, id: string) => {
    const project = projectRepository.get(id)
    if (!project) throw new Error('Projeto não encontrado')
    if (project.projectFolderPath && folderExists(project.projectFolderPath)) {
      return project
    }
    const folder = createProjectFolder({
      name: project.name,
      projectType: project.projectType,
      parentFolder: channelFolderPath(project.channelId),
    })
    return projectRepository.update(id, { projectFolderPath: folder })
  })

  ipcMain.handle(IPC.projects.linkFolder, async (_e, id: string) => {
    const project = projectRepository.get(id)
    if (!project) throw new Error('Projeto não encontrado')
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Selecionar pasta do projeto',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: resolveFolderDialogStart(
        [project.projectFolderPath, channelFolderPath(project.channelId)],
        resolveEnvironmentRoot(project.projectType),
      ),
    })
    if (result.canceled || !result.filePaths[0]) return null
    return projectRepository.update(id, { projectFolderPath: result.filePaths[0] })
  })

  ipcMain.handle(IPC.projects.openFolder, async (_e, id: string) => {
    const project = projectRepository.get(id)
    if (!project) throw new Error('Projeto não encontrado')
    if (!project.projectFolderPath) throw new Error('Nenhuma pasta vinculada a este projeto.')
    if (!folderExists(project.projectFolderPath)) {
      throw new Error('A pasta vinculada não existe mais. Vincule outra pasta.')
    }
    const error = await shell.openPath(path.resolve(project.projectFolderPath))
    if (error) throw new Error(error)
    return true
  })

  ipcMain.handle(
    IPC.channels.list,
    (_e, filters?: { query?: string; channelType?: ProjectType }) =>
      channelRepository.list(filters),
  )
  ipcMain.handle(IPC.channels.get, (_e, id: string) => channelRepository.get(id))
  ipcMain.handle(
    IPC.channels.create,
    (
      _e,
      input: Omit<Channel, 'id' | 'createdAt' | 'updatedAt' | 'avatarDataUrl' | 'videoCount' | 'nicheName'>,
    ) => channelRepository.create(input),
  )
  ipcMain.handle(
    IPC.channels.update,
    (
      _e,
      id: string,
      patch: Partial<Omit<Channel, 'id' | 'createdAt' | 'avatarDataUrl' | 'videoCount' | 'nicheName'>>,
    ) => channelRepository.update(id, patch),
  )
  ipcMain.handle(IPC.channels.remove, (_e, id: string) => channelRepository.remove(id))

  ipcMain.handle(IPC.tasks.list, () => taskRepository.list())
  ipcMain.handle(IPC.tasks.get, (_e, id: string) => taskRepository.get(id))
  ipcMain.handle(IPC.tasks.create, (_e, input: TaskWriteInput) => taskRepository.create(input))
  ipcMain.handle(IPC.tasks.update, (_e, id: string, patch: Partial<TaskWriteInput>) =>
    taskRepository.update(id, patch),
  )
  ipcMain.handle(IPC.tasks.setStatus, (_e, id: string, status: TaskStatus) =>
    taskRepository.setStatus(id, status),
  )
  ipcMain.handle(IPC.tasks.remove, (_e, id: string) => taskRepository.remove(id))
  ipcMain.handle(IPC.tasks.pendingCount, () => taskRepository.pendingCount())
  ipcMain.handle(IPC.channels.linksGet, (_e, channelId: string) => channelLinksRepository.get(channelId))
  ipcMain.handle(IPC.channels.linksSave, (_e, channelId: string, links: unknown) => channelLinksRepository.save(channelId, links))
  ipcMain.handle(IPC.channels.setAvatar, (_e, channelId: string, sourcePath: string) => {
    const savedPath = importChannelImage(sourcePath, channelId, 'avatar')
    return channelRepository.update(channelId, { avatarPath: savedPath })
  })

  async function syncMissingCalendarThumbnails(videos: ChannelVideo[]): Promise<boolean> {
    const pendingProjectIds = [
      ...new Set(
        videos
          .filter((video) => video.projectId && video.publicationKind !== 'short' && !video.thumbnailDataUrl)
          .map((video) => video.projectId!),
      ),
    ].slice(0, 8)
    if (pendingProjectIds.length === 0) return false
    let updatedAny = false
    for (const projectId of pendingProjectIds) {
      try {
        await productionCenterRepository.syncNamedArtworks(projectId)
        const refreshed = channelRepository.getVideoByProjectId(projectId)
        if (refreshed?.thumbnailDataUrl) updatedAny = true
      } catch {
        /* best-effort: nunca impede a leitura do calendário */
      }
    }
    return updatedAny
  }

  ipcMain.handle(
    IPC.videos.list,
    async (_e, filters?: VideoListFilters) => {
      const list = channelRepository.listVideos(filters ?? {})
      if (await syncMissingCalendarThumbnails(list)) {
        return channelRepository.listVideos(filters ?? {})
      }
      return list
    },
  )
  ipcMain.handle(
    IPC.videos.count,
    (_e, filters?: VideoListFilters) => channelRepository.countVideos(filters ?? {}),
  )
  ipcMain.handle(IPC.videos.get, async (_e, id: string) => {
    const video = channelRepository.getVideo(id)
    if (video && (await syncMissingCalendarThumbnails([video]))) {
      return channelRepository.getVideo(id)
    }
    return video
  })
  ipcMain.handle(IPC.videos.create, (_e, input: ChannelVideoWriteInput) => {
    const created = createChannelVideo(input)
    if (created.projectId && created.publicationKind !== 'short') {
      productionCenterRepository.syncPublicationTextFromCalendarVideo(created.projectId, {
        title: created.title,
        description: created.description,
        onlyIfEmpty: true,
      })
      if (!created.thumbnailPath?.trim()) {
        productionCenterRepository.syncPrimaryThumbnailToLinkedCalendarVideo(created.projectId)
        return channelRepository.getVideo(created.id) ?? created
      }
    }
    return created
  })
  ipcMain.handle(
    IPC.videos.update,
    (
      _e,
      id: string,
      patch: Partial<
        Omit<ChannelVideo, 'id' | 'channelId' | 'createdAt' | 'thumbnailDataUrl' | 'folderExists' | 'projectName'>
      >,
    ) => {
      const updated = channelRepository.updateVideo(id, patch)
      if (
        updated &&
        updated.projectId &&
        updated.publicationKind !== 'short' &&
        (patch.title !== undefined || patch.description !== undefined)
      ) {
        productionCenterRepository.syncPublicationTextFromCalendarVideo(updated.projectId, {
          title: patch.title !== undefined ? updated.title : undefined,
          description: patch.description !== undefined ? updated.description : undefined,
        })
      }
      return updated
    },
  )
  ipcMain.handle(IPC.videos.remove, (_e, id: string) => removeChannelVideo(id))
  ipcMain.handle(IPC.videos.setThumbnail, (_e, videoId: string, sourcePath: string) => {
    const video = channelRepository.getVideo(videoId)
    if (!video) throw new Error('Vídeo não encontrado')
    const savedPath = importChannelImage(sourcePath, video.channelId, `thumb-${videoId}`)
    return channelRepository.updateVideo(videoId, { thumbnailPath: savedPath })
  })
  ipcMain.handle(IPC.videos.analyzeTitle, async (_e, request: AnalyzeTitleRequest) => {
    try {
      return await analyzeTitleWithAi(request, releaseDeps)
    } catch (error) {
      throw error instanceof Error ? error : new Error('Não foi possível analisar o título.')
    }
  })

  ipcMain.handle(
    IPC.prompts.list,
    (_e, filters?: { channelId?: string; query?: string }) => promptRepository.list(filters),
  )
  ipcMain.handle(IPC.prompts.get, (_e, id: string) => promptRepository.get(id))
  ipcMain.handle(
    IPC.prompts.create,
    (_e, input: { channelId: string; title: string; content: string }) =>
      promptRepository.create(input),
  )
  ipcMain.handle(
    IPC.prompts.update,
    (_e, id: string, patch: Partial<Omit<ChannelPrompt, 'id' | 'createdAt' | 'channelName'>>) =>
      promptRepository.update(id, patch),
  )
  ipcMain.handle(IPC.prompts.remove, (_e, id: string) => promptRepository.remove(id))

  // Prompts rápidos: presets ficam no código, aqui só o que o usuário salva.
  ipcMain.handle(
    IPC.quickPrompts.list,
    (_e, filters?: { projectId?: string | null; query?: string }) =>
      quickPromptRepository.list(filters),
  )
  ipcMain.handle(
    IPC.quickPrompts.create,
    (
      _e,
      input: {
        name: string
        category?: string
        text: string
        tabId?: string | null
        projectId?: string | null
      },
    ) => quickPromptRepository.create(input),
  )
  ipcMain.handle(
    IPC.quickPrompts.update,
    async (_e, id: string, patch: Partial<Omit<CustomPrompt, 'id' | 'createdAt' | 'updatedAt'>>) => {
      const updated = quickPromptRepository.update(id, patch)
      if (updated) await sharedPromptService.syncIfPublic(updated)
      return updated
    },
  )
  ipcMain.handle(IPC.quickPrompts.remove, async (_e, id: string) => {
    await sharedPromptService.unpublishLocal(id)
    return quickPromptRepository.remove(id)
  })
  ipcMain.handle(IPC.quickPrompts.listFavorites, () => quickPromptRepository.listFavorites())
  ipcMain.handle(IPC.quickPrompts.setFavorite, (_e, itemId: string, favorite: boolean) =>
    quickPromptRepository.setFavorite(itemId, favorite),
  )
  ipcMain.handle(IPC.quickPrompts.listTabs, () => quickPromptRepository.listTabs())
  ipcMain.handle(IPC.quickPrompts.createTab, (_e, input: { name: string }) =>
    quickPromptRepository.createTab(input),
  )
  ipcMain.handle(
    IPC.quickPrompts.updateTab,
    (_e, id: string, patch: { name?: string; sortOrder?: number }) =>
      quickPromptRepository.updateTab(id, patch),
  )
  ipcMain.handle(IPC.quickPrompts.removeTab, (_e, id: string) =>
    quickPromptRepository.removeTab(id),
  )
  ipcMain.handle(IPC.quickPrompts.listShared, () => sharedPromptService.listShared())
  ipcMain.handle(IPC.quickPrompts.setPublic, (_e, id: string, isPublic: boolean) =>
    sharedPromptService.setPublic(id, isPublic),
  )
  ipcMain.handle(
    IPC.quickPrompts.copyShared,
    (_e, sharedId: string, input?: { tabId?: string | null }) =>
      sharedPromptService.copyShared(sharedId, input),
  )

  ipcMain.handle(IPC.account.getSession, () => accountService.getSession())
  ipcMain.handle(IPC.account.signIn, async (_e, input: AtlasAuthInput) => {
    const session = await accountService.signIn(input)
    aiClipAccessGate.lock()
    emitAiClipAccess()
    emitSession(session)
    void teamChatService.start().catch(() => undefined)
    return session
  })
  ipcMain.handle(IPC.account.signUp, async (_e, input: AtlasAuthInput) => {
    const session = await accountService.signUp(input)
    aiClipAccessGate.lock()
    emitAiClipAccess()
    emitSession(session)
    void teamChatService.start().catch(() => undefined)
    return session
  })
  ipcMain.handle(IPC.account.signOut, async () => {
    teamChatService.stop()
    aiClipAccessGate.lock()
    emitAiClipAccess()
    const session = await accountService.signOut()
    emitSession(session)
    return session
  })
  ipcMain.handle(IPC.account.updateProfile, async (_e, name: string) => {
    const session = await accountService.updateProfile(name)
    emitSession(session)
    void teamChatService.start().catch(() => undefined)
    return session
  })
  ipcMain.handle(IPC.teamChat.listRooms, () => teamChatService.listRooms())
  ipcMain.handle(IPC.teamChat.listDirectory, () => teamChatService.listDirectory())
  ipcMain.handle(IPC.teamChat.listMembers, (_e, roomId: string) => teamChatService.listMembers(roomId))
  ipcMain.handle(IPC.teamChat.listMessages, (_e, roomId: string) => teamChatService.listMessages(roomId))
  ipcMain.handle(IPC.teamChat.openDm, (_e, userId: string) => teamChatService.openDm(userId))
  ipcMain.handle(IPC.teamChat.createGroup, (_e, input: TeamChatCreateGroupInput) =>
    teamChatService.createGroup(input),
  )
  ipcMain.handle(
    IPC.teamChat.addGroupMembers,
    (_e, roomId: string, memberIds: string[]) => teamChatService.addGroupMembers(roomId, memberIds),
  )
  ipcMain.handle(IPC.teamChat.hideForMe, (_e, roomId: string) => teamChatService.hideForMe(roomId))
  ipcMain.handle(IPC.teamChat.sendMessage, (_e, input: TeamChatSendInput | string) =>
    teamChatService.sendMessage(input),
  )
  ipcMain.handle(IPC.teamChat.listOnline, () => teamChatService.listOnline())
  ipcMain.handle(IPC.teamChat.setActiveRoom, (_e, roomId: string | null) => {
    teamChatService.setActiveRoom(roomId)
  })
  ipcMain.handle(IPC.teamChat.setTyping, (_e, roomId: string, typing: boolean) => {
    teamChatService.setTyping(roomId, Boolean(typing))
  })

  ipcMain.handle(IPC.antigravity.status, () => antigravityService.getStatus())
  ipcMain.handle(IPC.antigravity.healthCheck, async () => {
    const status = await antigravityService.healthCheck()
    refreshModels('antigravity')
    return status
  })
  ipcMain.handle(IPC.antigravity.loginStart, () => antigravityService.loginStart())
  ipcMain.handle(IPC.antigravity.loginCancel, () => {
    antigravityService.loginCancel()
  })
  ipcMain.handle(IPC.antigravity.loginConfirm, async () => {
    const status = await antigravityService.loginConfirm()
    refreshModels('antigravity')
    return status
  })
  ipcMain.handle(IPC.antigravity.logout, async () => {
    const status = await antigravityService.logout()
    refreshModels('antigravity')
    return status
  })
  ipcMain.handle(
    IPC.antigravity.analyzeQuickPrompt,
    async (_e, request: AnalyzeQuickPromptRequest) => {
      try {
        return await analyzeQuickPromptWithAi(request, releaseDeps)
      } catch (error) {
        throw error instanceof Error
          ? error
          : new Error('Não foi possível analisar o prompt com IA.')
      }
    },
  )

  ipcMain.handle(IPC.claude.status, () => claudeService.getStatus())
  ipcMain.handle(IPC.claude.healthCheck, async () => {
    const status = await claudeService.healthCheck({ probeApiModels: true })
    refreshModels('claude')
    return status
  })
  ipcMain.handle(IPC.claude.loginStart, () => claudeService.loginStart())
  ipcMain.handle(IPC.claude.loginCancel, () => {
    claudeService.loginCancel()
  })
  ipcMain.handle(IPC.claude.logout, async () => {
    const status = await claudeService.logout()
    refreshModels('claude')
    return status
  })
  ipcMain.handle(IPC.claude.saveApiKey, async (_e, apiKey: string) => {
    const status = await claudeService.saveApiKey(String(apiKey ?? ''))
    refreshModels('claude')
    return status
  })
  ipcMain.handle(IPC.claude.clearApiKey, async () => {
    const status = await claudeService.clearApiKey()
    refreshModels('claude')
    return status
  })
  ipcMain.handle(IPC.claude.setIntegrationMode, async (_e, mode: ClaudeIntegrationMode) => {
    const status = await claudeService.setIntegrationMode(mode)
    refreshModels('claude')
    return status
  })

  function writeCutSrt(audioPath: string, captions: MusicCaption[], start: number, end: number) {
    const relative = cuesForClip(captions, start, end).filter((cue) => cue.text.trim())
    const srt = buildSrt(relative)
    if (!srt.trim()) return
    fs.writeFileSync(`${audioPath.replace(/\.[^.]+$/, '')}.srt`, `${srt}\n`, 'utf8')
  }

  ipcMain.handle(IPC.music.list, (_e, filters?: { projectId?: string; channelId?: string }) =>
    musicRepository.list(filters),
  )
  ipcMain.handle(IPC.music.get, (_e, id: string) => musicRepository.get(id))
  ipcMain.handle(IPC.music.import, async (_e, projectId?: string | null, channelId?: string | null) => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      defaultPath: resolveProjectDialogPath({ projectId, defaultPath: channelFolderPath(channelId) ?? undefined }),
      properties: ['openFile'],
      filters: [
        {
          name: 'Áudio',
          extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac', 'wma', 'aiff'],
        },
      ],
    })
    if (result.canceled || !result.filePaths[0]) return null

    // Toda faixa pertence a um projeto de Música: sem projeto informado, cria-se um.
    let targetProjectId = projectId || null
    if (targetProjectId && projectRepository.get(targetProjectId)?.projectType !== 'music') {
      targetProjectId = null
    }
    const existingProject = targetProjectId ? projectRepository.get(targetProjectId) : null
    const resolvedChannelId = channelId?.trim() || existingProject?.channelId || null
    if (!targetProjectId) {
      targetProjectId = projectRepository.create({
        name: path.basename(result.filePaths[0], path.extname(result.filePaths[0])),
        projectType: 'music',
        channelId: resolvedChannelId,
      }).id
    }

    const track = await musicRepository.importFromFile(
      result.filePaths[0],
      targetProjectId,
      resolvedChannelId,
    )
    projectRepository.touch(targetProjectId)
    void import('../services/editor/editorComfyIngest')
      .then(({ seedEditorForMusicProject }) => seedEditorForMusicProject(targetProjectId, track.id))
      .catch(() => {
        /* Editor opcional no import de faixa */
      })
    return track
  })
  ipcMain.handle(
    IPC.music.update,
    (
      _e,
      id: string,
      patch: Partial<{
        name: string
        duration: number
        cutMode: MusicCutMode
        cuts: MusicSegment[]
        selectedId: string | null
        appliedPreset: AutoCutPreset | null
        channelId: string | null
      }>,
    ) => {
      const updated = musicRepository.update(id, patch)
      if (!updated) return null
      if (patch.channelId !== undefined) {
        const nextChannelId = patch.channelId?.trim() || null
        if (updated.projectId && projectRepository.get(updated.projectId)) {
          projectRepository.update(updated.projectId, { channelId: nextChannelId })
          void import('../services/editor/editorComfyIngest')
            .then(({ ensureEditorProjectForMusicProject }) =>
              ensureEditorProjectForMusicProject(updated.projectId!, updated.id),
            )
            .catch(() => undefined)
        }
        return musicRepository.get(id)
      }
      return updated
    },
  )
  ipcMain.handle(IPC.music.remove, (_e, id: string) => musicRepository.remove(id))
  ipcMain.handle(IPC.music.preview, (_e, id: string) => {
    const track = musicRepository.get(id)
    if (!track?.previewPath || !fs.existsSync(track.previewPath)) {
      throw new Error('Prévia da música não encontrada')
    }
    return fs.readFileSync(track.previewPath)
  })
  ipcMain.handle(IPC.music.previewUrl, (_e, id: string) => {
    const track = musicRepository.get(id)
    if (!track?.previewPath || !fs.existsSync(track.previewPath)) {
      throw new Error('Prévia da música não encontrada')
    }
    return toAtlasMediaUrl(track.previewPath)
  })
  ipcMain.handle(IPC.music.chooseExportFolder, async () => {
    const win = getMainWindow()
    const current = settingsRepository.get().musicExportFolder
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Pasta de saída dos cortes',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: current || undefined,
    })
    if (result.canceled || !result.filePaths[0]) return current || null
    const folder = result.filePaths[0]
    settingsRepository.update({ musicExportFolder: folder })
    return folder
  })
  ipcMain.handle(
    IPC.music.export,
    async (
      _e,
      payload: {
        id: string
        start: number
        end: number
        filename?: string
        format?: AudioExportFormat
        bitrate?: Mp3Bitrate
        directory?: string
      },
    ) => {
      const track = musicRepository.get(payload.id)
      if (!track) throw new Error('Música não encontrada')
      const format: AudioExportFormat = payload.format === 'wav' ? 'wav' : payload.format === 'flac' ? 'flac' : 'mp3'
      const bitrate = payload.bitrate === 192 || payload.bitrate === 256 ? payload.bitrate : 320
      const ext = format
      const suggested = payload.filename?.trim()
        ? payload.filename.endsWith(`.${ext}`)
          ? payload.filename
          : `${payload.filename}.${ext}`
        : `${track.name}-corte.${ext}`
      const lastFolder = settingsRepository.get().musicExportFolder
      let targetPath: string | null = null
      if (payload.directory) {
        targetPath = path.join(payload.directory, path.basename(suggested))
      } else {
        const win = getMainWindow()
        const result = await dialog.showSaveDialog(win ?? undefined!, {
          title: 'Exportar corte',
          defaultPath: lastFolder ? path.join(lastFolder, path.basename(suggested)) : suggested,
          filters:
            format === 'wav'
              ? [{ name: 'WAV', extensions: ['wav'] }]
              : format === 'flac'
                ? [{ name: 'FLAC', extensions: ['flac'] }]
                : [{ name: 'MP3', extensions: ['mp3'] }],
        })
        if (result.canceled || !result.filePath) return null
        targetPath = result.filePath
      }
      const saved = await exportMusicSegment({
        id: payload.id,
        start: payload.start,
        end: payload.end,
        targetPath,
        format,
        bitrate,
      })
      writeCutSrt(saved, track.captions, payload.start, payload.end)
      settingsRepository.update({ musicExportFolder: path.dirname(saved) })
      return saved
    },
  )
  ipcMain.handle(
    IPC.music.exportAll,
    async (
      _e,
      payload: {
        id: string
        format?: AudioExportFormat
        bitrate?: Mp3Bitrate
        directory?: string
        cuts?: Array<{ start: number; end: number; label: string }>
      },
    ) => {
      const track = musicRepository.get(payload.id)
      if (!track) throw new Error('Música não encontrada')
      const format: AudioExportFormat =
        payload.format === 'wav' ? 'wav' : payload.format === 'flac' ? 'flac' : 'mp3'
      const bitrate = payload.bitrate === 192 || payload.bitrate === 256 ? payload.bitrate : 320
      let directory = payload.directory || settingsRepository.get().musicExportFolder
      if (!directory) {
        const win = getMainWindow()
        const result = await dialog.showOpenDialog(win ?? undefined!, {
          title: 'Exportar todos os cortes',
          properties: ['openDirectory', 'createDirectory'],
        })
        if (result.canceled || !result.filePaths[0]) return null
        directory = result.filePaths[0]
      }
      settingsRepository.update({ musicExportFolder: directory })
      const cuts = payload.cuts?.length
        ? payload.cuts
        : track.cuts.map((cut) => ({ start: cut.start, end: cut.end, label: cut.label }))
      const saved = await exportMusicSegments({
        id: payload.id,
        directory,
        format,
        bitrate,
        cuts,
      })
      saved.forEach((file, index) => {
        const cut = cuts[index]
        if (cut) writeCutSrt(file, track.captions, cut.start, cut.end)
      })
      return saved
    },
  )
  const activeMusicTranscriptions = new Map<
    string,
    { job: MusicCaptionJob; promise: Promise<MusicTrack | null> }
  >()
  const emitMusicTranscribeChanged = (finished?: MusicCaptionFinishedEvent) => {
    const win = getMainWindow()
    if (!win || win.isDestroyed()) return
    const payload: MusicCaptionStateEvent = {
      active: Array.from(activeMusicTranscriptions.values()).map((entry) => entry.job),
      ...(finished ? { finished } : {}),
    }
    win.webContents.send(IPC.music.transcribeChanged, payload)
  }

  ipcMain.handle(IPC.music.activeTranscriptions, () =>
    Array.from(activeMusicTranscriptions.values()).map((entry) => entry.job),
  )

  ipcMain.handle(IPC.music.transcribe, (_e, id: string, language?: string, model?: string) => {
    const existing = activeMusicTranscriptions.get(id)
    if (existing) return existing.promise

    const track = musicRepository.get(id)
    if (!track) throw new Error('Música não encontrada')
    const captionLanguage = parseMusicCaptionLanguage(language)
    const captionModel = parseMusicCaptionModel(model)
    const whisperModel = resolveWhisperModelName(captionModel, captionLanguage)
    const audioPath =
      track.originalPath && fs.existsSync(track.originalPath) ? track.originalPath : track.previewPath
    if (!audioPath || !fs.existsSync(audioPath)) throw new Error('Arquivo de áudio não encontrado')
    const outputDir = path.join(path.dirname(audioPath), 'captions')

    const job: MusicCaptionJob = {
      trackId: id,
      trackName: track.name,
      language: captionLanguage,
      model: captionModel,
      startedAt: new Date().toISOString(),
    }

    const promise = (async () => {
      let savedTrack: MusicTrack | null = null
      let errorMessage: string | null = null
      try {
        const result = await transcribeLocalAudio(audioPath, outputDir, {
          language: captionLanguage,
          model: whisperModel,
        })
        if (result.cues.length === 0) {
          throw new Error(
            result.detail ||
              'Não foi possível gerar a legenda. Instale o modelo com: py -3 -m pip install faster-whisper',
          )
        }
        if (!musicRepository.get(id)) return null
        savedTrack = musicRepository.saveCaptions(id, result.cues, captionLanguage)
        return savedTrack
      } catch (error) {
        errorMessage = error instanceof Error ? error.message : String(error)
        throw error
      } finally {
        activeMusicTranscriptions.delete(id)
        emitMusicTranscribeChanged({
          trackId: id,
          trackName: track.name,
          track: savedTrack,
          error: errorMessage,
          finishedAt: new Date().toISOString(),
        })
      }
    })()

    activeMusicTranscriptions.set(id, { job, promise })
    emitMusicTranscribeChanged()
    return promise
  })
  ipcMain.handle(IPC.music.exportSrt, async (_e, id: string) => {
    const track = musicRepository.get(id)
    if (!track) throw new Error('Música não encontrada')
    const srt = buildSrt(track.captions.filter((cue) => cue.text.trim()))
    if (!srt.trim()) throw new Error('Gere a legenda antes de salvar o SRT.')
    const win = getMainWindow()
    const suggested = `${track.name}.srt`
    const lastFolder = settingsRepository.get().musicExportFolder
    const result = await dialog.showSaveDialog(win ?? undefined!, {
      title: 'Salvar legenda',
      defaultPath: lastFolder ? path.join(lastFolder, suggested) : suggested,
      filters: [{ name: 'Legenda SRT', extensions: ['srt'] }],
    })
    if (result.canceled || !result.filePath) return null
    const target = result.filePath.toLowerCase().endsWith('.srt') ? result.filePath : `${result.filePath}.srt`
    fs.writeFileSync(target, `${srt}\n`, 'utf8')
    settingsRepository.update({ musicExportFolder: path.dirname(target) })
    return target
  })
  ipcMain.handle(IPC.music.importSrt, async (_e, id: string) => {
    const track = musicRepository.get(id)
    if (!track) throw new Error('Música não encontrada')
    const win = getMainWindow()
    const lastFolder = settingsRepository.get().musicExportFolder
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Importar legenda SRT',
      defaultPath: lastFolder || undefined,
      properties: ['openFile'],
      filters: [
        { name: 'Legenda SRT', extensions: ['srt'] },
        { name: 'Todos os arquivos', extensions: ['*'] },
      ],
    })
    if (result.canceled || !result.filePaths[0]) return null
    const filePath = result.filePaths[0]
    const raw = fs.readFileSync(filePath, 'utf8')
    const cues = parseSrt(raw)
    if (cues.length === 0) {
      throw new Error('Não achei nenhuma legenda válida nesse SRT. Exporte de novo no CapCut e tente outra vez.')
    }
    settingsRepository.update({ musicExportFolder: path.dirname(filePath) })
    return musicRepository.saveCaptions(id, cues, track.captionsLanguage ?? null)
  })
  ipcMain.handle(IPC.music.adviseCuts, async (_e, request: MusicAdviseRequest) => {
    return adviseMusicCutsWithCodex(request, releaseDeps)
  })
  ipcMain.handle(IPC.music.aiAutoCut, async (_e, request: MusicAiCutRequest) => {
    return planMusicCutsWithAntigravity(request, antigravityService)
  })
  ipcMain.handle(
    IPC.music.analyzeIntelligence,
    async (
      _e,
      payload: {
        trackId: string
        config?: Partial<MusicAnalysisConfig>
        optimizeOnly?: boolean
        forceRefreshInterpretation?: boolean
        applyToTimeline?: boolean
        provider?: import('../../shared/ai/providers').AtlasAiProviderId | null
      },
    ) => {
      return runMusicIntelligenceAnalysis({
        trackId: payload.trackId,
        config: payload.config,
        antigravity: antigravityService,
        structuredAiRouter: new AiStudioStructuredAiRouter({
          claudeService,
          codexService,
          antigravityService,
        }),
        provider: payload.provider ?? null,
        aiDeps: releaseDeps,
        optimizeOnly: payload.optimizeOnly,
        forceRefreshInterpretation: payload.forceRefreshInterpretation,
        applyToTimeline: payload.applyToTimeline,
        onProgress: (event) => {
          const win = getMainWindow()
          if (win && !win.isDestroyed()) {
            win.webContents.send(IPC.music.intelligenceProgress, event)
          }
        },
      })
    },
  )
  ipcMain.handle(IPC.music.cancelIntelligence, (_e, trackId: string) => {
    return cancelMusicIntelligenceAnalysis(trackId)
  })
  ipcMain.handle(IPC.music.getIntelligenceReport, (_e, trackId: string) => {
    return musicIntelligenceRepository.getReport(trackId)
  })
  ipcMain.handle(IPC.music.getIntelligenceHistory, (_e, trackId: string) => {
    return musicIntelligenceRepository.getReportHistory(trackId)
  })
  ipcMain.handle(IPC.music.restoreIntelligenceReport, async (_e, trackId: string) => {
    const restored = await musicIntelligenceRepository.restorePreviousReport(trackId)
    if (restored) {
      await mutateIntelligentReport({ trackId, action: { kind: 'apply_to_timeline' } })
    }
    return restored
  })
  ipcMain.handle(
    IPC.music.mutateIntelligenceReport,
    async (
      _e,
      payload: {
        trackId: string
        action:
          | {
              kind: 'update_classification'
              segmentId: string
              type: MusicSegmentType
              subtype: MusicSegmentSubtype
              label?: string
              markReviewed?: boolean
            }
          | { kind: 'restore_auto_classification'; segmentId: string }
          | { kind: 'merge_next'; segmentIndex: number }
          | { kind: 'split'; segmentId: string; splitSample: number }
          | { kind: 'reanalyze_segment'; segmentId: string }
          | { kind: 'apply_to_timeline' }
      },
    ) => {
      return mutateIntelligentReport(payload)
    },
  )
  ipcMain.handle(IPC.music.environmentDiagnostics, async (_e, forceRefresh?: boolean) => {
    return diagnoseMusicEnvironment(antigravityService, Boolean(forceRefresh))
  })
  ipcMain.handle(IPC.music.exportCutsToLipSync, async (_e, payload: MusicCutLipSyncInput) => {
    const track = musicRepository.get(payload.trackId)
    if (!track) throw new Error('Música não encontrada')
    if (!track.projectId) {
      throw new Error('Vincule esta faixa a um projeto de música antes de enviar ao LipSync.')
    }
    const project = projectRepository.get(track.projectId)
    const win = getMainWindow()
    const current =
      project?.projectFolderPath || settingsRepository.get().musicExportFolder || undefined
    const picked = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Escolher pasta para baixar os cortes e enviar ao LipSync',
      properties: ['openDirectory', 'createDirectory'],
      defaultPath: current,
    })
    if (picked.canceled || !picked.filePaths[0]) return null
    const directory = path.resolve(picked.filePaths[0])
    projectRepository.update(track.projectId, { projectFolderPath: directory })
    settingsRepository.update({ musicExportFolder: directory })
    return exportMusicCutsToLipSync({ ...payload, directory })
  })
  ipcMain.handle(
    IPC.music.saveCover,
    async (_e, payload: { bytes: Uint8Array; defaultName?: string; sourcePath?: string | null }) => {
      const win = getMainWindow()
      const rawSource = payload.sourcePath?.trim()
      const sourceDir =
        rawSource && fs.existsSync(path.dirname(rawSource)) ? path.dirname(rawSource) : null
      const defaultDir = sourceDir || settingsRepository.get().musicExportFolder || null
      const suggested = path.basename(payload.defaultName?.trim() || buildCoverOutputFilename(''))
      const result = await dialog.showSaveDialog(win ?? undefined!, {
        title: `Salvar capa da música (${MUSIC_COVER_SIZE}×${MUSIC_COVER_SIZE} JPG)`,
        defaultPath: defaultDir ? path.join(defaultDir, suggested) : suggested,
        filters: [{ name: 'Imagem JPG', extensions: ['jpg', 'jpeg'] }],
      })
      if (result.canceled || !result.filePath) return null
      const target = /\.(jpe?g)$/i.test(result.filePath)
        ? result.filePath
        : `${result.filePath}.jpg`
      fs.writeFileSync(target, Buffer.from(payload.bytes))
      return target
    },
  )

  ipcMain.handle(IPC.shorts.list, (_e, filters?: ShortsProjectListFilters) =>
    shortsRepository.list(filters).map(presentShortsJob),
  )
  /** Sem imagem cadastrada, o nome do cantor é a marca central. Aparece na prévia e pode ser trocado lá. */
  const applySingerNameMark = async (jobId: string, singer: string) => {
    const mark = await ensureShortNameWatermark(singer, path.join(getUserDataPath(), 'shorts', 'marcas'))
    const updated = setProjectLogo(jobId, mark.filePath)
    return updated ? updateProjectSettings(jobId, { logoSettings: { ...updated.logoSettings, scale: SHORT_NAME_WATERMARK_SCALE } }) : null
  }
  ipcMain.handle(IPC.shorts.get, async (_e, id: string) => {
    const job = shortsRepository.get(id)
    if (!job) return null
    if (!job.logoSettings?.imagePath) {
      try {
        const { channel } = resolveShortsSource(job, projectRepository.list({ projectType: 'music', workspace: 'all' }), channelRepository.list({ channelType: 'music' }))
        const logo = randomWatermarkForChannel(channel?.id ?? null)
        if (logo) setProjectLogo(job.id, logo)
        else if (channel?.name) await applySingerNameMark(job.id, channel.name)
      } catch (error) { console.warn('[shorts] Marca automática indisponível:', error) }
    }
    await ensureShortsClipPosters(job)
    return presentShortsJob(shortsRepository.get(id) ?? job)
  })
  ipcMain.handle(IPC.shorts.import, async (_e, projectId?: string | null) => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Importar vídeo para Shorts',
      defaultPath: resolveProjectDialogPath({ projectId }),
      properties: ['openFile'],
      filters: [
        { name: 'Vídeo', extensions: SHORTS_VIDEO_EXTENSIONS },
        { name: 'Todos', extensions: ['*'] },
      ],
    })
    if (result.canceled || !result.filePaths[0]) return null
    const sourcePath = path.resolve(result.filePaths[0])
    const probe = await probeVideo(sourcePath)
    const project = projectId ? projectRepository.get(projectId) : null
    const created = createFromSourceVideo({
      sourcePath,
      sourceName: probe.name,
      projectId: project?.id ?? null,
      profile: 'music',
      probe,
      forceNew: false,
    })
    if (created.kind === 'created') {
      await ensureShortsThumbnail(created.project)
    }
    const latest = shortsRepository.get(created.project.id) ?? created.project
    return toImportResult({ ...created, project: presentShortsJob(latest) }, sourcePath)
  })
  ipcMain.handle(
    IPC.shorts.createFromSourceVideo,
    async (
      _e,
      input: { sourcePath: string; projectId?: string | null; forceNew?: boolean },
    ) => {
      const sourcePath = path.resolve(String(input?.sourcePath ?? ''))
      if (!sourcePath || !fs.existsSync(sourcePath)) {
        throw new Error('Arquivo de vídeo não encontrado.')
      }
      const probe = await probeVideo(sourcePath)
      const project = input.projectId ? projectRepository.get(input.projectId) : null
      const created = createFromSourceVideo({
        sourcePath,
        sourceName: probe.name,
        projectId: project?.id ?? null,
        profile: 'music',
        probe,
        forceNew: Boolean(input.forceNew),
      })
      if (created.kind === 'created') {
        await ensureShortsThumbnail(created.project)
      }
      const latest = shortsRepository.get(created.project.id) ?? created.project
      return toImportResult({ ...created, project: presentShortsJob(latest) }, sourcePath)
    },
  )
  ipcMain.handle(IPC.shorts.getAnalysisPlan, async () => {
    return loadShortsAnalysisPlan({
      antigravity: antigravityService,
      catalog: agentModelCatalog,
    })
  })
  ipcMain.handle(IPC.shorts.analyze, async (_e, request: ShortsAnalyzeInput) => {
    const job = await analyzeShortsJob({
      request,
      antigravity: antigravityService,
      aiDeps: releaseDeps,
      catalog: agentModelCatalog,
      getWindow: getMainWindow,
    })
    await ensureShortsThumbnail(job)
    await ensureShortsClipPosters(job)
    return presentShortsJob(shortsRepository.get(job.id) ?? job)
  })
  ipcMain.handle(
    IPC.shorts.updateClip,
    async (_e, jobId: string, clipId: string, patch: ShortsClipPatch) => {
      const updated = updateShortsClip(jobId, clipId, patch)
      if (!updated) return null
      const clip = updated.clips.find((item) => item.id === clipId)
      if (clip && (patch.start != null || patch.end != null)) {
        await ensureShortsClipPoster(updated, clip)
      }
      return presentShortsJob(shortsRepository.get(jobId) ?? updated)
    },
  )
  ipcMain.handle(IPC.shorts.removeClip, (_e, jobId: string, clipId: string) => {
    const updated = removeShortsClip(jobId, clipId)
    return updated ? presentShortsJob(updated) : null
  })
  ipcMain.handle(IPC.shorts.publicationDraft, (_e, jobId: string, clipId: string) =>
    getShortsPublicationDraft(jobId, clipId),
  )
  ipcMain.handle(IPC.shorts.schedulePublication, (_e, input: ShortsPublicationInput) =>
    scheduleShortsPublication(input),
  )
  ipcMain.handle(
    IPC.shorts.regenerateCopy,
    async (_e, payload: { jobId: string; clipId: string; fields?: ShortsCopyFields; channelId?: string; provider?: import('../../shared/ai/providers').AtlasAiProviderId | null }) => {
      const job = await regenerateShortsClipCopy({
        jobId: payload.jobId,
        clipId: payload.clipId,
        fields: payload.fields === 'title' || payload.fields === 'description' ? payload.fields : 'all',
        channelId: payload.channelId,
        provider: payload.provider ?? null,
        antigravity: antigravityService,
        aiDeps: releaseDeps,
        getWindow: getMainWindow,
      })
      return presentShortsJob(job)
    },
  )
  ipcMain.handle(
    IPC.shorts.updateSettings,
    (
      _e,
      jobId: string,
      patch: Partial<
        Pick<
          ShortsJob,
          | 'name'
          | 'profile'
          | 'clipCount'
          | 'requestedDuration'
          | 'durationMode'
          | 'aspectMode'
          | 'framingSettings'
          | 'logoSettings'
          | 'captionsEnabled'
          | 'languageOverride'
        >
      >,
    ) => {
      const updated = updateProjectSettings(jobId, patch)
      return updated ? presentShortsJob(updated) : null
    },
  )
  ipcMain.handle(IPC.shorts.setLogo, (_e, jobId: string, sourcePath: string) => {
    const updated = setProjectLogo(jobId, sourcePath)
    return updated ? presentShortsJob(updated) : null
  })
  ipcMain.handle(IPC.shorts.clearLogo, (_e, jobId: string) => {
    const updated = clearProjectLogo(jobId)
    return updated ? presentShortsJob(updated) : null
  })
  ipcMain.handle(IPC.shorts.export, async (_e, payload: { jobId: string; clipId: string }) => {
    const job = shortsRepository.get(payload.jobId)
    if (!job) throw new Error('Projeto de Shorts não encontrado.')
    const clip = job.clips.find((item) => item.id === payload.clipId)
    if (!clip) throw new Error('Corte não encontrado.')
    if (!fs.existsSync(job.sourcePath)) throw new Error('O vídeo original não está mais neste caminho.')
    const { project, channel } = resolveShortsSource({...job, clips:[clip]}, projectRepository.list({ projectType: 'music', workspace: 'all' }), channelRepository.list({ channelType: 'music' }))
    let projectRoot = resolveShortsExportRoot(job, project)
    if (!projectRoot) {
      const result = await dialog.showOpenDialog(getMainWindow() ?? undefined!, {
        title: 'Selecionar pasta principal do projeto (Shorts será criada automaticamente)',
        defaultPath: path.dirname(job.sourcePath),
        properties: ['openDirectory', 'createDirectory'],
      })
      if (result.canceled || !result.filePaths[0]) return null
      projectRoot = result.filePaths[0]
      if (project) projectRepository.update(project.id, { projectFolderPath: projectRoot })
    }

    const emitExportProgress = (percent: number | null, message = 'Gerando Short...') => {
      const activeWin = getMainWindow()
      if (!activeWin || activeWin.isDestroyed()) return
      activeWin.webContents.send(IPC.shorts.progress, {
        jobId: job.id,
        clipId: clip.id,
        stage: 'exporting',
        message,
        percent,
      })
    }
    emitExportProgress(null)

    const framingPlan = buildClipFramingPlan(job, clip)
    const framingFilter = framingPlan ? buildFramingExportFilter(framingPlan, clip.start) : {}
    const crop = job.probe
      ? buildVerticalCropPlan(job.probe.width, job.probe.height, job.aspectMode)
      : null
    const { directory, workDir, renderedPath } = prepareShortsExport(projectRoot)
    try {
      let subtitlePath: string | null = null
      if (job.captionsEnabled) {
        const relative = cuesForClip(job.transcript, clip.start, clip.end).filter((cue) => cue.text.trim())
        const vertical = job.aspectMode !== 'original'
        const captions = vertical
          ? buildShortCaptionAss(relative, { width: SHORTS_OUTPUT_WIDTH, height: SHORTS_OUTPUT_HEIGHT })
          : buildSrt(relative)
        if (captions) {
          subtitlePath = path.join(workDir, vertical ? 'captions.ass' : 'captions.srt')
          fs.writeFileSync(subtitlePath, captions, 'utf8')
        }
      }

      const window = shortsExportWindow(clip)
      logger.info('shorts.export', {
        jobId: job.id,
        clipId: window.clipId,
        start: window.start,
        end: window.end,
        duration: window.duration,
      })
      let logo = activeLogoSettings(job.logoSettings)
      if (!logo && !job.logoSettings?.imagePath) {
        const registered = randomWatermarkForChannel(channel?.id ?? null)
        if (registered) {
          const updated = setProjectLogo(job.id, registered)
          logo = updated ? activeLogoSettings(updated.logoSettings) : null
        } else if (channel?.name) {
          logo = activeLogoSettings((await applySingerNameMark(job.id, channel.name))?.logoSettings)
        }
      }
      if (logo) logo = centeredShortLogo(logo)

      const outputWidth =
        job.aspectMode === 'original' ? job.probe?.width || SHORTS_OUTPUT_WIDTH : SHORTS_OUTPUT_WIDTH
      const outputHeight =
        job.aspectMode === 'original' ? job.probe?.height || SHORTS_OUTPUT_HEIGHT : SHORTS_OUTPUT_HEIGHT
      let editorialArtist: string | null = channel?.name ?? null
      let editorialSong: string | null = project?.name ?? job.name ?? null
      let editorialLanguage: string | null = job.contentLanguage ?? null
      try {
        const editorial = resolveShortsEditorialContext(job, channel?.id)
        editorialArtist = editorial.artistName ?? editorialArtist
        editorialSong = editorial.songTitle ?? editorialSong
        editorialLanguage = editorial.contentLanguage ?? editorialLanguage
      } catch {
        /* fallback seguro para vídeos sem canal musical vinculado */
      }
      const endingOutro = await generateCutOutroOverlay({
        width: outputWidth,
        height: outputHeight,
        durationSec: window.duration,
        workDir,
        channelId: channel?.id ?? null,
        projectId: project?.id ?? job.id,
        artistName: editorialArtist,
        songTitle: editorialSong,
        language: channel?.language || editorialLanguage,
      })
      await exportVideoClip({
        sourcePath: job.sourcePath,
        outputPath: renderedPath,
        start: window.start,
        end: window.end,
        videoFilter: framingFilter.videoFilter ?? crop?.filter,
        filterComplex: framingFilter.filterComplex,
        subtitlePath,
        logo,
        outputWidth,
        outputHeight,
        outputFps: job.probe?.fps,
        hasAudio: job.probe?.hasAudio,
        endingOutro,
        onProgress: (percent) => emitExportProgress(percent, `Gerando Short... ${percent}%`),
      })
      const outputPath = await commitShortsExport(renderedPath, directory, job.sourceName, clip.index,
        shortFileNames(cuesForClip(job.transcript, window.start, window.end).map((cue) => cue.text)))
      markClipExported(job.id, clip.id, outputPath)
      emitExportProgress(100, 'Short gerado.')
      return outputPath
    } finally {
      fs.rmSync(workDir, { recursive: true, force: true })
    }
  })
  ipcMain.handle(IPC.shorts.remove, (_e, id: string) => deleteShortsProject(id))
  ipcMain.handle(IPC.shorts.mediaUrl, (_e, jobId: string) => {
    const job = shortsRepository.get(jobId)
    if (!job) throw new Error('Projeto de Shorts não encontrado.')
    if (!fs.existsSync(job.sourcePath)) throw new Error('O vídeo original não está mais neste caminho.')
    return toAtlasMediaUrl(job.sourcePath)
  })
  ipcMain.handle(IPC.shorts.thumbnailUrl, async (_e, jobId: string) => {
    const job = shortsRepository.get(jobId)
    if (!job) return null
    return ensureShortsThumbnail(job)
  })
  ipcMain.handle(IPC.shorts.relink, async (_e, jobId: string) => {
    const job = shortsRepository.get(jobId)
    if (!job) throw new Error('Projeto de Shorts não encontrado.')
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Localizar arquivo original',
      defaultPath: resolveProjectDialogPath({ projectId: job.projectId, defaultPath: path.dirname(job.sourcePath) }),
      properties: ['openFile'],
      filters: [
        { name: 'Vídeo', extensions: SHORTS_VIDEO_EXTENSIONS },
        { name: 'Todos', extensions: ['*'] },
      ],
    })
    if (result.canceled || !result.filePaths[0]) return null
    const sourcePath = path.resolve(result.filePaths[0])
    const probe = await probeVideo(sourcePath)
    const updated = shortsRepository.update(jobId, {
      sourcePath,
      sourceName: probe.name,
      probe,
    })
    if (!updated) return null
    await ensureShortsThumbnail(updated)
    return presentShortsJob(shortsRepository.get(jobId) ?? updated)
  })
  ipcMain.handle(IPC.shorts.openExportsFolder, async (_e, jobId: string, clipId?: string) => {
    const job = shortsRepository.get(jobId)
    if (!job) throw new Error('Projeto de Shorts não encontrado.')
    if (clipId) {
      const clip = job.clips.find((item) => item.id === clipId)
      const exportPath = clip?.exportedPath
      if (!exportPath || !fs.existsSync(exportPath)) {
        throw new Error('Este Short ainda não foi gerado ou o arquivo foi movido.')
      }
      shell.showItemInFolder(exportPath)
      return true
    }
    const exportPaths = job.clips
      .map((item) => item.exportedPath)
      .filter((item): item is string => Boolean(item))
      .filter((item) => fs.existsSync(item))
    if (exportPaths.length === 0) {
      throw new Error('Nenhum Short exportado neste projeto.')
    }
    shell.showItemInFolder(exportPaths[exportPaths.length - 1])
    return true
  })

  ipcMain.handle(IPC.workspace.capabilities, () => getWorkspaceCapabilities())
  ipcMain.handle(IPC.workspace.getAiClipAccess, () => aiClipAccessGate.resolveState())
  ipcMain.handle(IPC.workspace.getOwnerStationAccess, () => ownerStationGate.resolveState())
  ipcMain.handle(IPC.workspace.unlockAiClip, (_e, password: unknown) => {
    const result = aiClipAccessGate.unlock(typeof password === 'string' ? password : '')
    if (result.unlocked) emitAiClipAccess()
    return result
  })
  ipcMain.handle(IPC.workspace.lockAiClip, () => {
    const state = aiClipAccessGate.lock()
    emitAiClipAccess()
    return state
  })
  ipcMain.handle(IPC.finance.get, () => financeRepository.get())
  ipcMain.handle(IPC.finance.save, (_e, ledger: unknown) => financeRepository.save(ledger))
  ipcMain.handle(IPC.settings.get, () => settingsRepository.get())
  ipcMain.handle(IPC.settings.update, (_e, patch: Partial<AppSettings>) => {
    const next = settingsRepository.update(patch)
    if (patch.autoCheckUpdates !== undefined) scheduleAutoCheck()
    if (patch.developerDiagnosticsMode !== undefined) silentProcessManager.notifySettingsChanged()
    return next
  })
  ipcMain.handle(IPC.settings.setProfilePhoto, (_e, sourcePath: string) => {
    const savedPath = importProfilePhoto(sourcePath)
    return settingsRepository.update({ accountPhotoPath: savedPath })
  })
  ipcMain.handle(IPC.settings.clearProfilePhoto, () => {
    clearProfilePhotoFiles()
    return settingsRepository.update({ accountPhotoPath: '' })
  })

  ipcMain.handle(IPC.codex.status, () => runtimeManager.getStatus())
  ipcMain.handle(IPC.codex.connect, async () => {
    const status = await codexService.connect()
    refreshModels('codex')
    return status
  })
  ipcMain.handle(IPC.codex.disconnect, () => codexService.disconnect())
  ipcMain.handle(IPC.codex.healthCheck, async () => {
    const status = await runtimeManager.healthCheck()
    refreshModels('codex')
    return status
  })
  ipcMain.handle(IPC.codex.listModels, () => {
    const settings = settingsRepository.get()
    return {
      models: listCodexModels(),
      configured: readConfiguredModel(),
      effective: resolveEffectiveCodexModel(settings.codexModel),
    }
  })

  ipcMain.handle(IPC.codex.accountRead, () => runtimeManager.accountRead())
  ipcMain.handle(IPC.codex.loginStart, (_e, type?: string) =>
    runtimeManager.loginStart(type ?? 'chatgpt'),
  )
  ipcMain.handle(IPC.codex.loginCancel, () => {
    runtimeManager.loginCancel()
  })
  ipcMain.handle(IPC.codex.logout, async () => {
    const status = await runtimeManager.logout()
    refreshModels('codex')
    return status
  })
  ipcMain.handle(IPC.codex.onboardingDismissed, () => {
    runtimeManager.dismissOnboarding()
  })
  ipcMain.handle(IPC.codex.isOnboardingDismissed, () =>
    runtimeManager.isOnboardingDismissed(),
  )

  ipcMain.handle(IPC.agents.getCapabilities, () => agentModelCatalog.getAll())
  ipcMain.handle(IPC.agents.listProviders, () => getAtlasAiProvidersSnapshot(releaseDeps))
  ipcMain.handle(IPC.agents.refreshModels, (_e, provider?: AgentProviderId) =>
    provider ? agentModelCatalog.refresh(provider) : agentModelCatalog.refreshAll(),
  )
  ipcMain.handle(IPC.agents.setDefaultModel, (_e, provider: AgentProviderId, model: string) =>
    agentModelCatalog.setDefaultModel(provider, model),
  )
  ipcMain.handle(IPC.agents.setReasoningEffort, (_e, provider: AgentProviderId, effort: string) =>
    agentModelCatalog.setReasoningEffort(provider, effort),
  )

  ipcMain.handle(IPC.chat.listConversations, () => chatService.listConversations())
  ipcMain.handle(IPC.chat.getConversation, (_e, id: string) => chatService.getConversation(id))
  ipcMain.handle(
    IPC.chat.createConversation,
    (
      _e,
      input?: {
        title?: string
        projectId?: string | null
        useProjectContext?: boolean
        lastAgent?: ChatAgentId | null
        modelOverride?: string | null
        effortOverride?: string | null
      },
    ) => chatService.createConversation(input),
  )
  ipcMain.handle(IPC.chat.renameConversation, (_e, id: string, title: string) =>
    chatService.renameConversation(id, title),
  )
  ipcMain.handle(
    IPC.chat.setContext,
    (
      _e,
      id: string,
      patch: {
        projectId?: string | null
        useProjectContext?: boolean
        lastAgent?: ChatAgentId | null
        modelOverride?: string | null
        effortOverride?: string | null
      },
    ) => chatService.setConversationContext(id, patch),
  )
  ipcMain.handle(IPC.chat.removeConversation, (_e, id: string) =>
    chatService.removeConversation(id),
  )
  ipcMain.handle(IPC.chat.sendMessage, (_e, request: ChatSendMessageRequest) =>
    chatService.sendMessage(request),
  )
  ipcMain.handle(IPC.chat.confirmActions, (_e, conversationId: string, accepted: boolean) =>
    chatService.confirmActions(conversationId, accepted),
  )
  ipcMain.handle(IPC.chat.agentStatus, () => chatService.agentStatus())
  ipcMain.handle(IPC.chat.prepareAttachments, (_e, paths: string[]) =>
    chatService.prepareAttachments(paths),
  )

  ipcMain.handle(IPC.dialog.selectFolder, async (_e, options?: SelectFolderOptions) => {
    const win = getMainWindow()
    const settings = settingsRepository.get()
    const title = typeof options?.title === 'string' ? options.title.trim() : ''
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: title || 'Selecionar pasta',
      properties: ['openDirectory'],
      defaultPath: resolveProjectDialogPath(options) || (!options?.projectId ? settings.skillLibraryRoot || undefined : undefined),
    })
    if (result.canceled || !result.filePaths[0]) return null
    return result.filePaths[0]
  })

  ipcMain.handle(IPC.dialog.selectImage, async (_e, options?: SelectFolderOptions) => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: typeof options?.title === 'string' ? options.title.trim() || undefined : undefined,
      defaultPath: resolveProjectDialogPath(options),
      properties: ['openFile'],
      filters: [
        { name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] },
      ],
    })
    if (result.canceled || !result.filePaths[0]) return null
    return result.filePaths[0]
  })
  ipcMain.handle(IPC.dialog.selectImages, async (_e, options?: SelectFolderOptions) => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: typeof options?.title === 'string' && options.title.trim() ? options.title.trim() : 'Imagens para lipsync',
      defaultPath: resolveProjectDialogPath(options),
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] },
      ],
    })
    if (result.canceled || result.filePaths.length === 0) return []
    return result.filePaths
  })
  ipcMain.handle(IPC.dialog.selectAudio, async (_e, options?: SelectFolderOptions) => {
    const win = getMainWindow()
    const title = typeof options?.title === 'string' ? options.title.trim() : ''
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: title || 'Áudio da cena',
      properties: ['openFile'],
      defaultPath: resolveProjectDialogPath(options),
      filters: [
        {
          name: 'Áudio',
          extensions: LIPSYNC_AUDIO_EXTENSIONS.map((ext) => ext.slice(1)),
        },
      ],
    })
    if (result.canceled || !result.filePaths[0]) return null
    return result.filePaths[0]
  })
  ipcMain.handle(IPC.dialog.selectTextDocument, async (_e, options?: SelectFolderOptions) => {
    const win = getMainWindow()
    const title = typeof options?.title === 'string' ? options.title.trim() : ''
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: title || 'Selecionar documento',
      properties: ['openFile'],
      defaultPath: resolveProjectDialogPath(options),
      filters: [
        { name: 'Documento de texto', extensions: ['txt', 'md'] },
        { name: 'Todos os arquivos', extensions: ['*'] },
      ],
    })
    const filePath = result.filePaths[0]
    if (result.canceled || !filePath) return null
    const stats = fs.statSync(filePath)
    if (!stats.isFile()) throw new Error('Selecione um arquivo válido.')
    if (stats.size > 2 * 1024 * 1024) {
      throw new Error('O documento passa de 2 MB.')
    }
    const text = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
    return {
      fileName: path.basename(filePath),
      path: filePath,
      text,
    }
  })
  ipcMain.handle(IPC.dialog.readImageDataUrl, (_e, filePath: string) => readImageDataUrl(filePath))

  lipSyncSceneImageWatcher.setWindowGetter(getMainWindow)

  ipcMain.handle(IPC.lipSyncRefs.completedProjectIds, () => lipSyncRefRepository.completedProjectIds())
  ipcMain.handle(IPC.lipSyncRefs.list, (_e, filters?: LipSyncRefListFilters) =>
    lipSyncRefRepository.list(filters),
  )
  ipcMain.handle(IPC.lipSyncRefs.create, (_e, input: LipSyncRefCreateInput) => {
    const created = lipSyncRefRepository.create(input)
    lipSyncSceneImageWatcher.notifyProjectChanged(created.projectId ?? input.projectId ?? null)
    return created
  })
  ipcMain.handle(
    IPC.lipSyncRefs.createMany,
    (_e, imagePaths: string[], projectId?: string | null, subject?: LipSyncSubject) => {
      const created = lipSyncRefRepository.createMany(imagePaths, projectId, subject)
      lipSyncSceneImageWatcher.notifyProjectChanged(projectId ?? null)
      return created
    },
  )
  ipcMain.handle(IPC.lipSyncRefs.update, (_e, id: string, patch: LipSyncRefUpdateInput) => {
    const updated = lipSyncRefRepository.update(id, patch)
    lipSyncSceneImageWatcher.notifyProjectChanged(updated?.projectId ?? patch.projectId ?? null)
    return updated
  })
  ipcMain.handle(IPC.lipSyncRefs.setAudio, (_e, id: string, audioPath: string) =>
    lipSyncRefRepository.setAudio(id, audioPath),
  )
  ipcMain.handle(IPC.lipSyncRefs.remove, (_e, id: string) => {
    const removed = lipSyncRefRepository.remove(id)
    if (removed) lipSyncSceneImageWatcher.notifyProjectChanged(null)
    return removed
  })
  ipcMain.handle(IPC.lipSyncRefs.removeByProject, (_e, projectId: string, subject?: LipSyncSubject) => {
    const count = lipSyncRefRepository.removeByProject(projectId, subject)
    if (count > 0) lipSyncSceneImageWatcher.notifyProjectChanged(projectId)
    return count
  })
  ipcMain.handle(IPC.lipSyncRefs.archiveByProject, (_e, projectId: string, subject?: LipSyncSubject) => {
    const archived = lipSyncRefRepository.archiveByProject(projectId, subject)
    if (archived.length > 0) lipSyncSceneImageWatcher.notifyProjectChanged(projectId)
    return archived
  })
  ipcMain.handle(
    IPC.lipSyncRefs.scanFolder,
    (_e, folder: string, options?: { projectId?: string | null; autoPull?: boolean }) => {
      if (options?.autoPull && options.projectId && isLiveDirectorManagedProject(options.projectId)) {
        return {
          folder: folder?.trim() ? path.resolve(folder.trim()) : '',
          matches: [],
          ignored: [],
          audios: [],
          ignoredAudios: [],
          excerpts: [],
          prompts: [],
          directionDoc: null,
        }
      }
      return lipSyncRefRepository.scanFolder(folder)
    },
  )
  ipcMain.handle(IPC.lipSyncRefs.getFlowProjectPromptDocument, (_e, projectId: string) =>
    getFlowProjectPromptDocument(projectId),
  )
  ipcMain.handle(IPC.lipSyncRefs.watchSceneImages, (_e, projectId?: string | null) =>
    lipSyncSceneImageWatcher.watchProject(projectId ?? null),
  )

  ipcMain.handle(IPC.comfy.selectModelSyncFolder, async () => {
    const result = await dialog.showOpenDialog(getMainWindow() ?? undefined!, { title: 'Selecionar pasta de modelos do ComfyUI', properties: ['openDirectory'] })
    return result.canceled || !result.filePaths[0] ? null : selectModelSyncFolder(result.filePaths[0])
  })
  ipcMain.handle(IPC.comfy.listModelSyncVolumes, () => listModelSyncVolumes())
  ipcMain.handle(IPC.comfy.prepareModelSync, (_e, volumeId: string) => prepareModelSync(volumeId))
  ipcMain.handle(IPC.comfy.getModelSyncStatus, () => getModelSyncStatus())
  ipcMain.handle(IPC.comfy.startModelSync, (_e, planId: string) => startModelSync(planId))
  ipcMain.handle(IPC.comfy.cancelModelSync, () => cancelModelSync())
  ipcMain.handle(IPC.comfy.getConfig, () => getComfyConfig())
  ipcMain.handle(IPC.comfy.saveConfig, (_e, patch: ComfyConfigPatch) => saveComfyConfig(patch))
  ipcMain.handle(IPC.comfy.validateCredentials, () => validateComfyCredentials())
  ipcMain.handle(IPC.comfy.importWorkflow, async () => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Workflow do ComfyUI (formato API)',
      properties: ['openFile'],
      filters: [{ name: 'Workflow JSON', extensions: ['json'] }],
    })
    if (result.canceled || result.filePaths.length === 0) return null
    return importComfyWorkflow(result.filePaths[0])
  })
  ipcMain.handle(IPC.comfy.testConnection, (_e, baseUrl?: string) => testComfyConnection(baseUrl))
  ipcMain.handle(IPC.comfy.discoverUrl, () => discoverComfyUrl())
  ipcMain.handle(IPC.comfy.getRunpodStatus, (_e, options?: { force?: boolean }) =>
    getRunpodInfraStatus(options),
  )
  ipcMain.handle(IPC.comfy.setupGlobalModelLibrary, (_e, request: { name: string; volumeId?: string; acceptStorageCost: boolean }) => setupGlobalModelLibrary(request))
  ipcMain.handle(IPC.comfy.getCachedRunpodStatus, () => getCachedRunpodInfraStatus())
  ipcMain.handle(IPC.comfy.getRunpodGpuSelectionState, () => getRunpodGpuSelectionLiveState())
  ipcMain.handle(
    IPC.comfy.previewRunpodGpuSelection,
    (
      _e,
      options?: {
        targetPreset?: LtxPresetRuntimeId
        useNetworkVolume?: boolean
        preferredStorageName?: string
        useGlobalVolume?: boolean
        preferredGlobalVolumeName?: string
        maxUsdPerHour?: number
        strategy?: RunpodSelectionStrategy
        sceneCountEstimate?: number
      },
    ) => previewRunpodGpuSelection(options),
  )
  defaultRunpodGpuTelemetryStore.subscribe((state) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(IPC.comfy.runpodGpuSelectionUpdated, state)
    }
  })
  ipcMain.handle(IPC.comfy.previewRunpodStart, (_e, podId: string) => previewRunpodPodStart(podId))
  ipcMain.handle(IPC.comfy.startRunpodPod, (_e, request: RunpodStartPodRequest) =>
    startRunpodExistingPod(request),
  )
  ipcMain.handle(IPC.comfy.stopRunpodPod, (_e, request: RunpodStopPodRequest) =>
    stopRunpodExistingPod(request),
  )
  ipcMain.handle(
    IPC.comfy.cleanupSupersededRunpodPods,
    (_e, options?: { dryRun?: boolean; keepPodId?: string | null }) =>
      cleanupSupersededRunpodPodsForAccount(options),
  )
  ipcMain.handle(IPC.comfy.getRunpodLifecycle, () => getRunpodPodLifecycle())
  ipcMain.handle(IPC.comfy.prepareComfyConnect, () => prepareComfyConnect())
  ipcMain.handle(IPC.comfy.confirmComfyConnect, (_e, request: ComfyConnectConfirmRequest) =>
    confirmComfyConnect(request),
  )
  ipcMain.handle(IPC.comfy.confirmComfyGpuRecovery, (_e, request: ComfyGpuRecoveryConfirmRequest) =>
    confirmComfyGpuRecovery(request),
  )
  ipcMain.handle(IPC.comfy.refreshComfyConnectStatus, () => refreshComfyConnectStatus())
  ipcMain.handle(
    IPC.comfy.prepareLipsyncControlledTest,
    (_e, options?: { projectId?: string | null; refId?: string | null }) =>
      prepareLipsyncControlledTest(options),
  )
  ipcMain.handle(
    IPC.comfy.prepareGpuRecoveryValidation,
    (_e, options?: { projectId?: string | null; refId?: string | null }) =>
      prepareGpuRecoveryValidation(options),
  )
  ipcMain.handle(IPC.comfy.getLtxEnvironment, () => getLtxEnvPlan())
  ipcMain.handle(IPC.comfy.saveLtxEnvironment, (_e, patch: Partial<LtxEnvironmentPlan>) =>
    saveLtxEnvPlan(patch),
  )
  ipcMain.handle(IPC.comfy.diagnoseLtxEnvironment, () => getLtxEnvironmentStatus())
  ipcMain.handle(IPC.comfy.exportLtxWorkflow, () => exportLtxWorkflow())
  ipcMain.handle(IPC.comfy.validateLtxPhase4, () => validateLtxPhase4Environment())
  ipcMain.handle(IPC.comfy.prepareLtxControlledValidation, () => prepareLtxControlledValidationPlan())
  ipcMain.handle(IPC.comfy.detectLtxEnvironment, (_e, options?: { forceFullScan?: boolean }) =>
    detectLtxEnvironmentAuto(options),
  )
  ipcMain.handle(IPC.comfy.getSavedLtxDetection, () => getSavedLtxDetection())
  ipcMain.handle(IPC.comfy.bootstrapLtxEnvironment, (_e, options?: { forceFullScan?: boolean }) =>
    bootstrapLtxEnvironmentAuto(options),
  )
  ipcMain.handle(IPC.comfy.getRunpodS3Status, () => getRunpodS3CredentialStatus())
  ipcMain.handle(
    IPC.comfy.saveRunpodS3Credentials,
    (
      _e,
      creds: { accessKeyId: string; secretAccessKey: string } | null,
    ) => saveRunpodS3CredentialBundle(creds),
  )
  ipcMain.handle(
    IPC.comfy.saveRunpodS3CredentialsAndBootstrap,
    (
      _e,
      creds: { accessKeyId: string; secretAccessKey: string } | null,
    ) => saveRunpodS3CredentialsAndBootstrap(creds),
  )
  ipcMain.handle(IPC.comfy.start, (_e, projectId: string | null, refIds?: string[] | null) =>
    startComfyBatch(projectId, refIds),
  )
  ipcMain.handle(IPC.comfy.list, () => listComfyViews())
  ipcMain.handle(IPC.comfy.latest, () => latestComfyView())
  ipcMain.handle(IPC.comfy.pause, (_e, batchId: string) => comfyQueueService.pause(batchId))
  ipcMain.handle(IPC.comfy.resume, async (_e, batchId: string) => {
    await comfyQueueService.useCurrentServer(batchId, { onlyIfGone: true })
    return comfyQueueService.resume(batchId)
  })
  ipcMain.handle(IPC.comfy.cancel, (_e, batchId: string) => comfyQueueService.cancel(batchId))
  ipcMain.handle(IPC.comfy.retryFailed, (_e, batchId: string) => comfyQueueService.retryFailed(batchId))

  ipcMain.handle(IPC.dialog.selectFiles, async (_e, options?: SelectFolderOptions) => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: typeof options?.title === 'string' && options.title.trim() ? options.title.trim() : 'Anexar ao Chat',
      defaultPath: resolveProjectDialogPath(options),
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Arquivos', extensions: ['*'] },
        { name: 'Imagens', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] },
        { name: 'Áudio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'] },
        { name: 'Texto', extensions: ['txt', 'md', 'json', 'csv', 'html'] },
      ],
    })
    if (result.canceled || result.filePaths.length === 0) return []
    return result.filePaths
  })

  ipcMain.handle(IPC.dialog.selectExecutable, async () => {
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      properties: ['openFile'],
      filters:
        process.platform === 'win32'
          ? [{ name: 'Executável', extensions: ['exe', 'cmd', 'bat'] }]
          : [{ name: 'Todos', extensions: ['*'] }],
    })
    if (result.canceled || !result.filePaths[0]) return null
    return result.filePaths[0]
  })

  ipcMain.handle(IPC.updates.status, () => getAppUpdateStatus())
  ipcMain.handle(IPC.updates.check, () => checkForAppUpdates({ silent: false }))
  ipcMain.handle(IPC.updates.download, () => downloadAppUpdate())
  ipcMain.handle(IPC.updates.install, () => installAppUpdate())

  ipcMain.handle(IPC.ideas.list, async () => {
    const { ideaStore } = await import('../services/ideas/ideaStore')
    return ideaStore.list()
  })
  ipcMain.handle(
    IPC.ideas.add,
    async (
      _e,
      input: {
        url: string
        note?: string
        kind?: 'clipe' | 'musica' | 'geral'
        channelId?: string | null
        channelName?: string | null
      },
    ) => {
      const { parseIdeaLinks } = await import('../../shared/ideas')
      const { ideaStore } = await import('../services/ideas/ideaStore')
      const [url] = parseIdeaLinks(String(input?.url || ''))
      if (!url) throw new Error('Cole um link de vídeo válido.')
      return ideaStore.add({
        url,
        note: input?.note,
        kind: input?.kind,
        channelId: input?.channelId,
        channelName: input?.channelName,
      })
    },
  )
  ipcMain.handle(
    IPC.ideas.update,
    async (
      _e,
      input: {
        id: string
        note?: string
        kind?: 'clipe' | 'musica' | 'geral'
        channelId?: string | null
        channelName?: string | null
      },
    ) => {
      const { ideaStore } = await import('../services/ideas/ideaStore')
      return ideaStore.update(String(input?.id || ''), {
        note: input?.note,
        kind: input?.kind,
        channelId: input?.channelId,
        channelName: input?.channelName,
      })
    },
  )
  ipcMain.handle(IPC.ideas.remove, async (_e, id: string) => {
    const { ideaStore } = await import('../services/ideas/ideaStore')
    return ideaStore.remove(String(id || ''))
  })

  ipcMain.handle(IPC.system.copyText, (_e, text: string) => {
    clipboard.writeText(text)
    return true
  })

  ipcMain.handle(IPC.system.readText, () => clipboard.readText())

  ipcMain.handle(IPC.system.getDatabaseBackupStatus, () => automaticBackupService.status())
  ipcMain.handle(IPC.system.createDatabaseBackup, () => {
    flushDatabasePersist()
    return automaticBackupService.run()
  })

  ipcMain.handle(IPC.system.getBuildInfo, () => {
    const info = getBuildInfo()
    const runtimeEnv = resolveAtlasRuntimeEnvironment(process.env, Boolean(app?.isPackaged))
    return {
      version: info?.version ?? null,
      commit: info?.commit ?? null,
      commitShort: info?.commitShort ?? null,
      branch: info?.branch ?? null,
      builtAt: info?.builtAt ?? null,
      dirty: Boolean(info?.dirty),
      isIsolatedBeta: runtimeEnv.isIsolatedBeta,
      environmentKind: runtimeEnv.kind,
      isDevPilot: runtimeEnv.isDevPilot,
      environmentBadgeLabel: runtimeEnv.badgeLabel,
      environmentShortBadgeLabel: runtimeEnv.shortBadgeLabel,
      label: describeBuild(info),
    }
  })

  ipcMain.handle(IPC.system.listProcesses, () => silentProcessManager.getSnapshot())

  ipcMain.handle(IPC.system.cancelProcess, (_e, processId: string) => {
    const cleanId = String(processId ?? '').trim()
    if (!cleanId) return false
    return silentProcessManager.cancelProcess(cleanId)
  })

  ipcMain.handle(IPC.system.clearProcessHistory, () => silentProcessManager.clearHistory())

  const BLOCKED_OPEN_EXTS = new Set([
    '.exe',
    '.bat',
    '.cmd',
    '.com',
    '.msi',
    '.msp',
    '.ps1',
    '.psm1',
    '.psd1',
    '.vbs',
    '.vbe',
    '.js',
    '.jse',
    '.wsf',
    '.wsh',
    '.scr',
    '.hta',
    '.pif',
    '.reg',
    '.lnk',
    '.url',
    '.jar',
    '.cpl',
    '.msc',
    '.chm',
    '.py',
    '.pyw',
    '.sh',
    '.iso',
    '.vhd',
    '.vhdx',
    '.appref-ms',
  ])

  ipcMain.handle(IPC.system.openPath, async (_e, targetPath: string) => {
    if (!targetPath || typeof targetPath !== 'string') {
      throw new Error('Caminho inválido')
    }
    const trimmed = targetPath.trim()
    if (!trimmed) throw new Error('Caminho inválido')
    if (/^https?:\/\//i.test(trimmed)) {
      let parsed: URL
      try {
        parsed = new URL(trimmed)
      } catch {
        throw new Error('URL inválida.')
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Protocolo de URL não permitido.')
      }
      await shell.openExternal(parsed.href)
      return true
    }
    if (trimmed.startsWith('\\\\') || trimmed.startsWith('//')) {
      throw new Error('Não é permitido abrir caminhos de rede UNC diretamente pelo Atlas.')
    }
    const resolved = movedPath(trimmed)
    const ext = path.extname(resolved).toLowerCase()
    if (ext && BLOCKED_OPEN_EXTS.has(ext)) {
      throw new Error('Não é permitido abrir arquivos executáveis diretamente pelo Atlas.')
    }
    const error = await shell.openPath(resolved)
    if (error) throw new Error(error)
    return true
  })

  defaultFlowExpansionQueueBridge.setVideoQcEvaluator(new FlowBrollArtisticReview(new AiStudioStructuredAiRouter({
    claudeService,
    codexService,
    antigravityService,
    aiModelsHub,
  })))
  registerEditorHandlers(getMainWindow, {
    claudeService,
    codexService,
    antigravityService,
    aiModelsHub,
  }, releaseDeps)
  registerFlowStudioHandlers()
  registerAiStudioHandlers({
    claudeService,
    codexService,
    antigravityService,
    aiModelsHub,
  })
  registerCreativeRuntimeHandlers()
  registerLocalEnvironmentHandlers(getMainWindow)

  ipcMain.handle(IPC.voice.status, async () => {
    // Só a conversa por voz consulta o status, ao abrir.
    warmUpVoiceSpeech()
    return getVoiceInputStatus()
  })
  ipcMain.handle(IPC.voice.speak, async (_e, request: unknown) => speakVoiceText(request))
  ipcMain.handle(
    IPC.voice.transcribe,
    async (_e, request: import('../../shared/voice/voiceInput').VoiceTranscribeRequest) =>
      transcribeVoiceInput(request),
  )
  ipcMain.handle(IPC.voice.deleteClip, async (_e, filePath: string) => deleteVoiceClip(filePath))

  registerNeuralHandlers({
    claudeService,
    codexService,
    runtimeManager,
    antigravityService,
    aiModelsHub,
  })
  registerAtlasPreviewHandlers({
    claudeService,
    codexService,
    runtimeManager,
    antigravityService,
    aiModelsHub,
  })
  registerAtlasPreviewShowHandlers({ claudeService, codexService, runtimeManager, antigravityService, aiModelsHub })
  registerLiveDirectorHandlers({
    claudeService,
    codexService,
    runtimeManager,
    antigravityService,
    aiModelsHub,
  })
  registerCompilationHandlers({
    claudeService,
    codexService,
    runtimeManager,
    antigravityService,
    aiModelsHub,
  })
  ipcHandlersRegistered = true
}
