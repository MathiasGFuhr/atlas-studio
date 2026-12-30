import { analyzeFlowMusic, getFlowMusicSnapshot, exportFlowMusicCuts } from '../services/flow/FlowMusicPlanService'
import type { FlowMusicRequest } from '../../shared/flowMusic'
import type { FlowProjectDownloadRequest, FlowQueuedDownloadRequest } from '../../shared/flowAssetDownload'
import fs from 'node:fs'
import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import { IPC } from '../../shared/types'
import { normalizeFlowTagName, type FlowReferenceTag } from '../../shared/flowStudio'
import { triggerFlowAccountCapabilitiesRefresh } from './aiStudioHandlers'
import type { FlowBridgeCommand, FlowSceneStatus } from '../../shared/flowStudio'
import type {
  FlowBatchImportEntry,
  FlowSceneSurface,
  FlowImageApprovalStatus,
  FlowImageRefType,
  FlowProviderId,
  FlowRefScopeOverride,
  FlowVideoApprovalPolicy,
  FlowVideoBatchFlowProjectMode,
  FlowVideoBatchMode,
  FlowVideoBatchWaitPolicy,
  FlowVideoGenerationSettings,
  FlowVideoSceneMode,
} from '../../shared/flowVideo'
import { flowImagesRegistry } from '../repositories/flowImagesRegistry'
import { flowStudioRepository } from '../repositories/flowStudioRepository'
import { flowStudioService, resolveFlowExtensionDir } from '../services/flow'
import { flowVideoQueueService } from '../services/flow/video/FlowVideoQueueService'

let flowStudioHandlersRegistered = false

/** Explicit actions only; background folder watchers never grant upload rights. */
function registerNewTagReferences(projectId: string, before: FlowReferenceTag[], after: FlowReferenceTag[]) {
  const previous = new Set(before.flatMap(tag => tag.imagePaths.map(p => p.trim().toLowerCase())))
  const added = after.map(tag => ({ ...tag, imagePaths: tag.imagePaths.filter(p => !previous.has(p.trim().toLowerCase())) }))
  flowImagesRegistry.registerExplicitTagReferences(projectId, added)
  if (added.some(tag => tag.imagePaths.length > 0)) flowVideoQueueService.scheduleReferencePrewarm(projectId)
}

export function registerFlowStudioHandlers() {
  if (flowStudioHandlersRegistered) return
  ipcMain.handle(IPC.flowVideo.getMusicPlan, (_e, projectId: string, trackId: string) => getFlowMusicSnapshot(projectId, trackId))
  ipcMain.handle(IPC.flowVideo.analyzeMusic, (_e, input: FlowMusicRequest) => analyzeFlowMusic(input))
  ipcMain.handle(IPC.flowVideo.exportMusicCuts, (_e, projectId: string, trackId: string, planId: string) => exportFlowMusicCuts(projectId, trackId, planId))
  ipcMain.handle(IPC.flowStudio.getStatus, () => flowStudioService.getStatus())

  ipcMain.handle(IPC.flowStudio.regenerateToken, () => flowStudioService.regenerateToken())

  ipcMain.handle(IPC.flowStudio.setActiveProject, (_e, projectId: string | null) =>
    flowStudioService.setActiveProject(projectId),
  )

  ipcMain.handle(IPC.flowStudio.getSnapshot, (_e, projectId?: string | null) =>
    projectId ? flowStudioService.getProjectSnapshot(projectId) : flowStudioService.getActiveSnapshot(),
  )

  ipcMain.handle(
    IPC.flowStudio.updateQueueOptions,
    (_e, input: { concurrency?: number; dispatchDelayMs?: number }) =>
      flowStudioService.updateQueueOptions(input ?? {}),
  )

  ipcMain.handle(
    IPC.flowStudio.upsertTag,
    (
      _e,
      input: {
        projectId: string
        name: string
        alias?: string
        imagePaths?: string[]
      },
    ) => {
      const previousTags = input.imagePaths !== undefined ? flowStudioRepository.listTags(input.projectId) : []
      if (input.imagePaths !== undefined) {
        const before = previousTags.find(t => t.normalizedName === normalizeFlowTagName(input.name))
        if (before) {
          const nextLower = new Set(input.imagePaths.map((p) => p.trim().toLowerCase()))
          const removed = before.imagePaths.filter((p) => !nextLower.has(p.trim().toLowerCase()))
          if (removed.length > 0) {
            flowStudioService.recordManualRemovals(input.projectId, { removedPaths: removed })
          }
        }
      }
      const updated = flowStudioRepository.upsertTag(input)
      if (input.imagePaths !== undefined) registerNewTagReferences(input.projectId, previousTags, [updated])
      flowStudioService.syncProjectFolderReferences(input.projectId, false)
      return flowStudioService.notifySnapshotChanged(input.projectId)
    },
  )

  ipcMain.handle(IPC.flowStudio.removeTag, (_e, input: { projectId: string; tagId: string }) => {
    const existing = flowStudioRepository.listTags(input.projectId).find((t) => t.id === input.tagId)
    if (existing) {
      flowStudioService.recordManualRemovals(input.projectId, {
        removedTagNormalized: existing.normalizedName,
      })
    }
    flowStudioRepository.removeTag(input.projectId, input.tagId)
    return flowStudioService.notifySnapshotChanged(input.projectId)
  })

  ipcMain.handle(
    IPC.flowStudio.setTagOnAllScenes,
    (_e, input: { projectId: string; tagName: string; enabled: boolean }) => {
      flowStudioRepository.setTagOnAllScenes(input.projectId, input.tagName, Boolean(input.enabled))
      return flowStudioService.notifySnapshotChanged(input.projectId)
    },
  )

  ipcMain.handle(
    IPC.flowStudio.copyTagsFromProject,
    (_e, input: { sourceProjectId: string; targetProjectId: string }) => {
      const before = flowStudioRepository.listTags(input.targetProjectId)
      const after = flowStudioRepository.copyTagsFromProject(input.sourceProjectId, input.targetProjectId)
      const prohibited = new Set(flowImagesRegistry.listProjectImages(input.sourceProjectId)
        .filter(item => item.approvalStatus === 'rejected')
        .map(item => item.localPath.trim().toLowerCase()))
      registerNewTagReferences(input.targetProjectId, before, after.map(tag => ({
        ...tag, imagePaths: tag.imagePaths.filter(p => !prohibited.has(p.trim().toLowerCase())),
      })))
      return flowStudioService.notifySnapshotChanged(input.targetProjectId)
    },
  )

  ipcMain.handle(IPC.flowStudio.syncFolder, (_e, projectId: string) =>
    flowStudioService.syncFolderNow(projectId),
  )
  ipcMain.handle(IPC.flowStudio.setFolderAutoApproval, (_e, input: { projectId: string; enabled: boolean }) =>
    flowStudioService.setFolderAutoApproval(input.projectId, input.enabled === true),
  )

  ipcMain.handle(
    IPC.flowStudio.importPrompts,
    (_e, input: { projectId: string; entries: Array<{ number: number; text: string }> }) => {
      flowStudioRepository.replaceScenesFromPrompts(input.projectId, input.entries ?? [])
      flowStudioService.syncProjectFolderReferences(input.projectId, false)
      return flowStudioService.notifySnapshotChanged(input.projectId)
    },
  )

  ipcMain.handle(
    IPC.flowStudio.updateScene,
    (
      _e,
      input: {
        projectId: string
        sceneNumber: number
        patch: {
          prompt?: string
          tagNames?: string[]
          extraImagePaths?: string[]
          status?: FlowSceneStatus
          errorMessage?: string | null
          outputPath?: string | null
        }
      },
    ) => {
      flowStudioRepository.updateScene(input.projectId, input.sceneNumber, input.patch ?? {})
      return flowStudioService.notifySnapshotChanged(input.projectId)
    },
  )

  ipcMain.handle(
    IPC.flowStudio.resetStatuses,
    (_e, input: { projectId: string; onlyErrors?: boolean }) => {
      const onlyErrors = Boolean(input.onlyErrors)
      flowStudioRepository.resetSceneStatuses(input.projectId, onlyErrors)
      const next = flowStudioService.notifySnapshotChanged(input.projectId)
      flowStudioService.sendCommand({
        type: 'RESET_PROJECT',
        projectId: input.projectId,
        onlyErrors,
      })
      return next
    },
  )

  ipcMain.handle(IPC.flowStudio.clearScenes, (_e, projectId: string) => {
    flowStudioService.recordManualClearScenes(projectId)
    flowStudioRepository.clearScenes(projectId)
    const next = flowStudioService.notifySnapshotChanged(projectId)
    flowStudioService.sendCommand({ type: 'RESET_PROJECT', projectId })
    return next
  })

  ipcMain.handle(IPC.flowStudio.sendCommand, (_e, command: FlowBridgeCommand) =>
    flowStudioService.sendCommand(command),
  )

  ipcMain.handle(IPC.flowStudio.openExtensionFolder, async () => {
    const dir = resolveFlowExtensionDir()
    if (!dir || !fs.existsSync(dir)) {
      throw new Error('Pasta da extensão ainda não gerada. Rode o build da extensão primeiro.')
    }
    const err = await shell.openPath(dir)
    if (err) throw new Error(err)
    return dir
  })

  // -------------------------------------------------------------------------
  // Atlas Flow Vídeos + Registro Unificado Images
  // -------------------------------------------------------------------------

  ipcMain.handle(
    IPC.flowVideo.getWorkspace,
    (_e, input: { projectId: string; activeBatchId?: string | null }) =>
      flowVideoQueueService.getWorkspaceSnapshot(input.projectId, input.activeBatchId),
  )

  ipcMain.handle(
    IPC.flowVideo.getCapabilities,
    (_e, providerId?: string, options?: { forceRefresh?: boolean }) =>
      flowVideoQueueService.getCapabilities(
        providerId,
        options?.forceRefresh ? { forceRefresh: true } : undefined,
      ),
  )

  ipcMain.handle(IPC.flowVideo.getProviderConfig, () =>
    flowVideoQueueService.getProviderConfigSummary(),
  )

  ipcMain.handle(
    IPC.flowVideo.updateProviderConfig,
    (
      _e,
      patch: {
        activeProviderId?: FlowProviderId
        mcpCommand?: string
        mcpArgs?: string[]
        localHttpUrl?: string
        flowpilotHttpUrl?: string
        authToken?: string | null
        autoStartFlowPilot?: boolean
        flowpilotInstallDir?: string | null
      },
    ) => flowVideoQueueService.updateProviderConfig(patch),
  )

  ipcMain.handle(IPC.flowVideo.startFlowPilot, () =>
    flowVideoQueueService.startFlowPilotService(),
  )
  ipcMain.handle(IPC.flowVideo.stopFlowPilot, () =>
    flowVideoQueueService.stopFlowPilotService(),
  )
  ipcMain.handle(IPC.flowVideo.openFlowLogin, async () => {
    const res = await flowVideoQueueService.openFlowPilotLogin()
    triggerFlowAccountCapabilitiesRefresh('account_switch', true)
    return res
  })

  ipcMain.handle(IPC.flowVideo.runDoctor, async () => {
    const res = await flowVideoQueueService.runFlowPilotDoctor()
    triggerFlowAccountCapabilitiesRefresh('account_switch', true)
    return res
  })
  ipcMain.handle(IPC.flowVideo.runSelftest, () => flowVideoQueueService.runFlowPilotSelftest())
  ipcMain.handle(IPC.flowVideo.listFlowProjects, () => flowVideoQueueService.listFlowPilotProjects())
  ipcMain.handle(IPC.flowVideo.getCredits, (_e, readFlowBalance?: boolean) =>
    flowVideoQueueService.getFlowPilotCredits(Boolean(readFlowBalance)),
  )
  ipcMain.handle(
    IPC.flowVideo.listProjectMedia,
    (_e, input: { flowProjectId: string; limit?: number }) =>
      flowVideoQueueService.listFlowPilotProjectMedia(input.flowProjectId, input.limit),
  )
  ipcMain.handle(
    IPC.flowVideo.downloadExistingMedia,
    (
      _e,
      input: {
        projectId: string
        batchId: string
        sceneNumber: number
        mediaId: string
        flowProjectId?: string
        upscale?: 'original' | '1080p' | '4k'
      },
    ) => flowVideoQueueService.downloadExistingFlowPilotMedia(input),
  )

  ipcMain.handle(IPC.flowVideo.importReferenceFolder, async (event, projectId: string) => {
    const project = flowStudioService.getProjectSnapshot(projectId)
    if (!project) throw new Error('Projeto não encontrado.')
    const win = BrowserWindow.fromWebContents(event.sender)
    const options: Electron.OpenDialogOptions = {
      title: 'Selecionar pasta de referências',
      properties: ['openDirectory'],
      defaultPath: project.folderExists ? project.projectFolderPath ?? undefined : undefined,
    }
    const picked = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (picked.canceled || !picked.filePaths[0]) return null
    const result = flowImagesRegistry.importReferenceFolder(projectId, picked.filePaths[0])
    flowVideoQueueService.scheduleReferencePrewarm(projectId)
    return { ...result, snapshot: flowStudioService.notifySnapshotChanged(projectId) }
  })

  ipcMain.handle(IPC.flowVideo.registerGeneratedReference, (_e, input: { projectId: string; assetId: string }) => {
    const reference = flowImagesRegistry.registerGeneratedAssetReference(input.projectId, input.assetId)
    if (reference) flowVideoQueueService.scheduleReferencePrewarm(input.projectId)
    return reference
  })

  ipcMain.handle(IPC.flowVideo.syncImages, (_e, projectId: string) =>
    flowImagesRegistry.syncProjectImages(projectId),
  )

  ipcMain.handle(
    IPC.flowVideo.updateImageMeta,
    (
      _e,
      input: {
        imageId: string
        patch: {
          name?: string
          type?: FlowImageRefType
          approvalStatus?: FlowImageApprovalStatus
          reusable?: boolean
          tagKey?: string | null
          uploadRightsConsented?: boolean
        }
      },
    ) => flowVideoQueueService.updateImageMeta(input.imageId, input.patch),
  )

  ipcMain.handle(
    IPC.flowVideo.createBatch,
    (
      _e,
      input: {
        projectId: string
        title?: string
        mode?: FlowVideoBatchMode
        approvalPolicy?: FlowVideoApprovalPolicy
        batchWaitPolicy?: FlowVideoBatchWaitPolicy
        concurrency?: number
        flowProjectMode?: FlowVideoBatchFlowProjectMode
        flowProjectId?: string | null
        flowProjectTitle?: string | null
      },
    ) => flowVideoQueueService.createBatch(input),
  )

  ipcMain.handle(
    IPC.flowVideo.updateBatch,
    (
      _e,
      input: {
        batchId: string
        patch: Partial<{
          title: string
          mode: FlowVideoBatchMode
          approvalPolicy: FlowVideoApprovalPolicy
          batchWaitPolicy: FlowVideoBatchWaitPolicy
          concurrency: number
          flowProjectMode: FlowVideoBatchFlowProjectMode
          flowProjectId: string | null
          flowProjectTitle: string | null
          batchRefOverrides: FlowRefScopeOverride
      applyVideoRefsToAllScenes?: boolean
          defaultSettings: FlowVideoGenerationSettings
        }>
      },
    ) => flowVideoQueueService.updateBatch(input.batchId, input.patch),
  )

  ipcMain.handle(
    IPC.flowVideo.importScenes,
    (
      _e,
      input: { batchId: string; entries: FlowBatchImportEntry[]; replaceExisting?: boolean; preserveSceneNumbers?: boolean; surface?: FlowSceneSurface },
    ) => flowVideoQueueService.importScenes(input.batchId, input.entries, Boolean(input.replaceExisting), Boolean(input.preserveSceneNumbers), input.surface),
  )

  ipcMain.handle(
    IPC.flowVideo.addScene,
    (
      _e,
      input: {
        batchId: string
        mode?: FlowVideoSceneMode
        surface?: FlowSceneSurface
        imagePrompt?: string
        motionPrompt?: string
        videoPrompt?: string
        useApprovedImageId?: string | null
        refOverrides?: FlowRefScopeOverride
        settings?: Partial<FlowVideoGenerationSettings>
      },
    ) => flowVideoQueueService.addScene(input.batchId, input),
  )

  ipcMain.handle(
    IPC.flowVideo.updateScene,
    (
      _e,
      input: {
        sceneId: string
        patch: Partial<{
          mode: FlowVideoSceneMode
          imagePrompt: string
          motionPrompt: string
          videoPrompt: string
          useApprovedImageId: string | null
          selectedImageAssetId: string | null
          selectedVideoAssetId: string | null
          refOverrides: FlowRefScopeOverride
          settings: FlowVideoGenerationSettings
        }>
      },
    ) => flowVideoQueueService.updateScene(input.sceneId, input.patch),
  )

  ipcMain.handle(IPC.flowVideo.duplicateScene, (_e, sceneId: string, surface?: FlowSceneSurface) =>
    flowVideoQueueService.duplicateScene(sceneId, surface),
  )

  ipcMain.handle(
    IPC.flowVideo.reorderScenes,
    (_e, input: { batchId: string; orderedSceneIds: string[]; surface?: FlowSceneSurface }) =>
      flowVideoQueueService.reorderScenes(input.batchId, input.orderedSceneIds, input.surface),
  )

  ipcMain.handle(
    IPC.flowVideo.removeScenes,
    (_e, input: { batchId: string; sceneIds: string[] }) =>
      flowVideoQueueService.removeScenes(input.batchId, input.sceneIds),
  )

  ipcMain.handle(
    IPC.flowVideo.startBatch,
    (_e, input: { batchId: string; onlySceneIds?: string[]; confirmedPaidRun?: boolean; bulk?: boolean }) =>
      flowVideoQueueService.startBatch(input.batchId, {
        onlySceneIds: input.onlySceneIds,
        confirmedPaidRun: input.confirmedPaidRun,
        bulk: input.bulk === true,
      }),
  )

  ipcMain.handle(IPC.flowVideo.pauseBatch, (_e, batchId: string, sceneIds?: string[]) =>
    flowVideoQueueService.pauseBatch(batchId, sceneIds),
  )

  ipcMain.handle(IPC.flowVideo.resumeBatch, (_e, batchId: string, sceneIds?: string[]) =>
    flowVideoQueueService.resumeBatch(batchId, sceneIds),
  )

  ipcMain.handle(
    IPC.flowVideo.cancelPendingOrActive,
    (_e, input: { batchId: string; sceneIds?: string[] }) =>
      flowVideoQueueService.cancelPendingOrActive(input.batchId, input.sceneIds),
  )

  ipcMain.handle(
    IPC.flowVideo.retryFailed,
    (_e, input: { batchId: string; confirmedPaidRun?: boolean }) =>
      flowVideoQueueService.retryFailedScenes(input.batchId, Boolean(input.confirmedPaidRun)),
  )

  ipcMain.handle(
    IPC.flowVideo.regenerateScene,
    (
      _e,
      input: { sceneId: string; target: 'auto' | 'image' | 'video'; confirmedPaidRun?: boolean },
    ) => flowVideoQueueService.regenerateScene(input.sceneId, input.target, Boolean(input.confirmedPaidRun)),
  )

  ipcMain.handle(
    IPC.flowVideo.approveSceneImage,
    (_e, input: { sceneId: string; assetId: string }) =>
      flowVideoQueueService.approveSceneImage(input.sceneId, input.assetId),
  )

  ipcMain.handle(
    IPC.flowVideo.rejectSceneImage,
    (_e, input: { sceneId: string; assetId: string }) =>
      flowVideoQueueService.rejectSceneImage(input.sceneId, input.assetId),
  )

  ipcMain.handle(
    IPC.flowVideo.selectSceneVideoVersion,
    (_e, input: { sceneId: string; assetId: string }) =>
      flowVideoQueueService.selectSceneVideoVersion(input.sceneId, input.assetId),
  )

  ipcMain.handle(
    IPC.flowVideo.confirmReconciliation,
    (_e, input: { sceneId: string; confirmedPaidRun?: boolean }) =>
      flowVideoQueueService.confirmReconciliationAndRetry(
        input.sceneId,
        Boolean(input.confirmedPaidRun),
      ),
  )

  ipcMain.handle(IPC.flowVideo.getDownloadOptions, (_e, input: { assetIds: string[]; declaredPlan?: import('../../shared/flowAssetDownload').FlowDeclaredPlan | null }) =>
    flowVideoQueueService.getAssetDownloadOptions(input.assetIds, input.declaredPlan))
  ipcMain.handle(IPC.flowVideo.downloadProjectAssets, (_e, input: FlowProjectDownloadRequest) =>
    flowVideoQueueService.downloadProjectAssets(input))
  ipcMain.handle(IPC.flowVideo.enqueueProjectDownloads, (_e, input: FlowQueuedDownloadRequest) =>
    flowVideoQueueService.enqueueProjectDownloads(input))
  ipcMain.handle(IPC.flowVideo.listDownloadTasks, (_e, projectId: string) => flowVideoQueueService.listDownloadTasks(projectId))

  ipcMain.handle(
    IPC.flowVideo.exportAsset,
    async (_e, input: { assetId: string; targetFolder?: string }) => {
      if (input.targetFolder?.trim()) return flowVideoQueueService.exportAssetToFolder(input.assetId, input.targetFolder.trim())
      const result = await flowVideoQueueService.downloadProjectAssets({ assetIds: [input.assetId], imageQuality: 'saved', videoQuality: 'saved' })
      return result.exportedFiles[0] ?? null
    },
  )

  ipcMain.handle(
    IPC.flowVideo.exportBatch,
    async (_e, input: { batchId: string; targetFolder?: string; includeMetadata?: boolean }) => {
      let folder = input.targetFolder?.trim()
      if (!folder) {
        const win = BrowserWindow.getFocusedWindow() ?? undefined
        const picked = await dialog.showOpenDialog(win!, {
          title: 'Escolher pasta para exportar lote do Flow Vídeos',
          properties: ['openDirectory', 'createDirectory'],
        })
        if (picked.canceled || !picked.filePaths[0]) return null
        folder = picked.filePaths[0]
      }
      return flowVideoQueueService.exportBatchToFolder(
        input.batchId,
        folder,
        input.includeMetadata ?? true,
      )
    },
  )

  ipcMain.handle(IPC.flowVideo.listProjectSummaries, () => flowVideoQueueService.listProjectSummaries())
  ipcMain.handle(IPC.flowVideo.getDefaultProjectRoot, () => flowVideoQueueService.getDefaultProjectRoot())
  ipcMain.handle(
    IPC.flowVideo.createFlowProject,
    async (
      _e,
      input: {
        name: string
        autoApproveFolderReferences?: boolean
        projectFolderPath?: string | null
        useDefaultRoot?: boolean
        flowProjectMode?: FlowVideoBatchFlowProjectMode
        flowProjectId?: string | null
        flowProjectTitle?: string | null
      },
    ) => {
      const project = flowVideoQueueService.createFlowProject(input)
      await flowVideoQueueService.syncAutomaticFlowProject(project.id)
      return project
    },
  )
  ipcMain.handle(IPC.flowVideo.duplicateFlowProject, async (_e, projectId: string) => {
    const project = flowVideoQueueService.duplicateFlowProject(projectId)
    if (project) await flowVideoQueueService.syncAutomaticFlowProject(project.id)
    return project
  })
  ipcMain.handle(IPC.flowVideo.softDeleteScene, (_e, sceneId: string) =>
    flowVideoQueueService.softDeleteScene(sceneId),
  )
  ipcMain.handle(IPC.flowVideo.restoreScene, (_e, sceneId: string) =>
    flowVideoQueueService.restoreScene(sceneId),
  )
  ipcMain.handle(
    IPC.flowVideo.purgeScene,
    (_e, input: { projectId: string; sceneId: string }) =>
      flowVideoQueueService.purgeScene(input.projectId, input.sceneId),
  )
  ipcMain.handle(IPC.flowVideo.softDeleteAsset, (_e, assetId: string) =>
    flowVideoQueueService.softDeleteAsset(assetId),
  )
  ipcMain.handle(IPC.flowVideo.restoreAsset, (_e, assetId: string) =>
    flowVideoQueueService.restoreAsset(assetId),
  )
  ipcMain.handle(
    IPC.flowVideo.purgeAsset,
    (_e, input: { projectId: string; assetId: string }) =>
      flowVideoQueueService.purgeAsset(input.projectId, input.assetId),
  )

  flowStudioHandlersRegistered = true
}
