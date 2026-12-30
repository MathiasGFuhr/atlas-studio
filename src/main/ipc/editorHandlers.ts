import { randomUUID } from 'node:crypto'
import { beginManualObservation, observeCommittedManualEdit } from '../services/neural/NeuralLearningService'
import { AUTOMATIC_WIDESCREEN_FOLDER_NAME, centerShortWatermark, SHORT_NAME_WATERMARK_SCALE, type AutomaticCutFormat } from '../../shared/editor/automaticShorts'
import { fitShortCaptions } from '../../shared/shortCaptions'
import { getUserDataPath } from '../paths'
import { ensureShortNameWatermarkAsset } from '../services/shorts/shortNameWatermark'
import { makeWatermark } from '../../shared/editor/timelineOps'
import { editorDeliveryChannel, watermarkFolderForChannel, setWatermarkFolderForChannel, randomWatermarkForChannel, ensureEditorWatermark, needsDesignedWatermark, recordEditorWatermarkChoice, resolveEditorDeliveryFolder, resolveEditorExportFolder, reserveDeliveryPath } from '../services/editor/editorDeliveryStorage'
import { keepFreshAutomaticWatermark } from '../services/editor/videoWatermark'
import { cinematicDeliveryTimeline, getCinematicAttributions, writeCinematicCompanion } from '../services/editor/cinematicDelivery'
import { editorExportFileName, holdDeliveryFolder } from '../services/storage/editorExportStorage'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { dialog, ipcMain } from 'electron'
import type { BrowserWindow } from 'electron'
import { parseMusicCaptionLanguage, resolveWhisperModelName } from '../../shared/musicAnalysis'
import { IPC } from '../../shared/types'
import { shortPreviewFolder, toAtlasMediaUrl } from '../services/media/localImageUrl'
import { contentLanguageLabel } from '../../shared/shortsLanguage'
import type { EditorDirectShortsRequest } from '../../shared/editor/types'
import type { NeuralChatRuntimeDeps } from '../services/neural/NeuralChatService'
import { applyShortDirection, normalizeShortDirection, type DirectShortsResult, type ShortDirection } from '../../shared/editor/shortDirection'
import { directAutomaticShorts, extractShortOutroImage } from '../services/shorts/shortDirectorService'
import { editorShortFileNames, registerEditorShortPublication } from '../services/shorts/editorShortPublication'
import { ensurePublicationProjectForEditor } from '../services/editor/editorPublicationLink'
import { transcribeLocalAudio } from '../services/shorts/transcribeLocal'
import {
  clipEnd,
  extractShortTimeline,
  extractShortTimelineByRange,
  extractTimelineRange,
} from '../../shared/editor/timelineOps'
import { formatExportRangeTag } from '../../shared/editor/shortSelection'
import type { EditorAiDirectorRequest } from '../../shared/editor/aiDirector'
import {
  EDITOR_ASPECTS,
  EDITOR_AUDIO_EXTENSIONS,
  EDITOR_IMAGE_EXTENSIONS,
  EDITOR_VIDEO_EXTENSIONS,
  editorOutputSize,
  formatTimecode,
  isEditorExportResolution,
  type EditorAspect,
  type EditorAssetOrigin,
  type EditorExportClipsRequest,
  type EditorExportFormat,
  type EditorExportProgress,
  type EditorExportRequest,
  type EditorMakeShortRequest,
  type EditorMakeShortResult,
  type EditorProject,
  type EditorProjectChangedEvent,
  type EditorProjectPatch,
  type EditorTimeline,
} from '../../shared/editor/types'
import {
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
} from '../../shared/agents/claude'
import { aiStudioRepository } from '../repositories/aiStudioRepository'
import { channelRepository } from '../repositories/channelRepository'
import { editorRepository } from '../repositories/editorRepository'
import { getEditorMusicGrid } from '../services/editor/editorMusicGrid'
import { musicRepository } from '../repositories/musicRepository'
import { projectRepository } from '../repositories/projectRepository'
import {
  ensureAssetCover,
  importEditorMedia,
  onEditorAssetChanged,
  presentEditorAsset,
  readEditorWaveform,
  removeEditorAssetFiles,
  removeEditorProjectFiles,
  resumePendingEditorAssets,
} from '../services/editor/editorMedia'
import { alignEditorVideosToMusic } from '../services/editor/editorAudioAlign'
import { musicAssetMatchesTrack } from '../../shared/editor/syncToMusic'
import { listDownloadedLipSyncSources } from '../services/comfy/comfyStore'
import {
  ingestComfyVideoToEditor,
  sceneNumberFromComfyPath,
} from '../services/editor/editorComfyIngest'
import { listEditorLipsyncGroups } from '../services/editor/editorLipsync'
import { exportEditorClipCuts, exportEditorProject } from '../services/editor/editorExport'
import { assertSongLanguageKnown, chooseEditorSongLanguage, editorSongLanguage, resolveEditorCutOutroContext } from '../services/editor/cutOutroGenerator'
import {
  EditorAiDirectorService,
  upgradeProjectFrameImagesToVideos,
  type EditorAiDirectorDeps,
} from '../services/editor/EditorAiDirectorService'
import { defaultCinematicExpansionOrchestrator } from '../services/creativeEngine/CinematicExpansionOrchestrator'
import type { ProductionCreativeFreedomPermissions } from '../../shared/creativeEngine/sessionContracts'
import { setComfyEditorIngestHook } from '../services/comfy'
import { logger } from '../services/logging/logger'

type PreloadedAiStudioRunsIndex = {
  byEditorProjectId: Map<string, ReturnType<typeof aiStudioRepository.listAllRuns>[number]>
  byMusicProjectId: Map<string, ReturnType<typeof aiStudioRepository.listAllRuns>[number]>
}

function buildAiStudioRunsIndex(): PreloadedAiStudioRunsIndex {
  const byEditorProjectId = new Map<string, ReturnType<typeof aiStudioRepository.listAllRuns>[number]>()
  const byMusicProjectId = new Map<string, ReturnType<typeof aiStudioRepository.listAllRuns>[number]>()
  try {
    for (const run of aiStudioRepository.listAllRuns()) {
      if (run.editorProjectId && !byEditorProjectId.has(run.editorProjectId)) {
        byEditorProjectId.set(run.editorProjectId, run)
      }
      if (run.projectId && !byMusicProjectId.has(run.projectId)) {
        byMusicProjectId.set(run.projectId, run)
      }
    }
  } catch {
    /* projeto independente ou banco sem tabelas AI Studio preenchidas */
  }
  return { byEditorProjectId, byMusicProjectId }
}

function enrichProjectMeta(
  project: EditorProject,
  preloadedRuns?: PreloadedAiStudioRunsIndex,
): Pick<
  EditorProject,
  | 'channelId'
  | 'channelName'
  | 'musicName'
  | 'aiStudioRunId'
  | 'editingDirectorProvider'
  | 'editingDirectorAutonomyMode'
> {
  let channelId = project.channelId?.trim() || null
  let channelName: string | null = null
  let musicName: string | null = null
  let aiStudioRunId: string | null = null
  let editingDirectorProvider: EditorProject['editingDirectorProvider'] = null
  let editingDirectorAutonomyMode: EditorProject['editingDirectorAutonomyMode'] = null
  if (project.musicTrackId) {
    const track = musicRepository.get(project.musicTrackId)
    if (track?.name?.trim()) musicName = track.name.trim()
  }
  if (project.musicProjectId) {
    const musicProject = projectRepository.get(project.musicProjectId)
    if (musicProject) {
      if (!channelId) channelId = musicProject.channelId ?? null
      if (!channelName) channelName = musicProject.channelName?.trim() || null
      if (!musicName && musicProject.name.trim()) musicName = musicProject.name.trim()
    }
  }
  if (channelId && !channelName) {
    channelName = channelRepository.get(channelId)?.name?.trim() || null
  }
  try {
    const idx = preloadedRuns ?? buildAiStudioRunsIndex()
    const linkedRun =
      idx.byEditorProjectId.get(project.id) ??
      (project.musicProjectId ? idx.byMusicProjectId.get(project.musicProjectId) : undefined)
    if (linkedRun) {
      aiStudioRunId = linkedRun.id
      if (linkedRun.productionConfig?.editingDirectorProvider) {
        editingDirectorProvider = normalizeEditingDirectorProvider(
          linkedRun.productionConfig.editingDirectorProvider,
          'manual',
        )
      } else if (linkedRun.productionConfig?.primaryAiDirector?.provider) {
        editingDirectorProvider = normalizeEditingDirectorProvider(
          linkedRun.productionConfig.primaryAiDirector.provider,
          'manual',
        )
      }
      if (linkedRun.productionConfig?.editingDirectorAutonomyMode) {
        editingDirectorAutonomyMode = normalizeEditingDirectorAutonomyMode(
          linkedRun.productionConfig.editingDirectorAutonomyMode,
          'assisted',
        )
      }
    }
  } catch {
    /* projeto independente ou banco sem tabelas AI Studio preenchidas */
  }
  return {
    channelId,
    channelName,
    musicName,
    aiStudioRunId,
    editingDirectorProvider,
    editingDirectorAutonomyMode,
  }
}

function firstVisualAsset(project: EditorProject) {
  const visualTrackIds = new Set(
    project.timeline.tracks.filter((track) => track.kind === 'video').map((track) => track.id),
  )
  const orderedClips = [...project.timeline.clips]
    .filter((clip) => visualTrackIds.has(clip.trackId))
    .sort((a, b) => a.start - b.start)
  if (orderedClips.length === 0) return null

  const assetsById = new Map(editorRepository.listAssets(project.id).map((asset) => [asset.id, asset]))
  for (const clip of orderedClips) {
    const raw = assetsById.get(clip.assetId)
    if (raw && raw.kind !== 'audio') return presentEditorAsset(raw)
  }
  return null
}

function resolveExportFileStatus(lastExportPath: string | null): {
  lastExportExists: boolean
  lastExportAt: string | null
} {
  const filePath = lastExportPath?.trim()
  if (!filePath) return { lastExportExists: false, lastExportAt: null }
  try {
    const stat = fs.statSync(filePath)
    if (stat.isFile() && stat.size > 0) {
      return { lastExportExists: true, lastExportAt: stat.mtime.toISOString() }
    }
  } catch {
    /* arquivo exportado removido ou movido */
  }
  return { lastExportExists: false, lastExportAt: null }
}

function presentProject(
  project: EditorProject,
  coverUrl: string | null | undefined = undefined,
  preloadedRuns?: PreloadedAiStudioRunsIndex,
): EditorProject {
  const resolvedCover = coverUrl !== undefined ? coverUrl : (firstVisualAsset(project)?.coverUrl ?? null)
  const exportStatus = resolveExportFileStatus(project.lastExportPath)
  return {
    ...project,
    ...enrichProjectMeta(project, preloadedRuns),
    ...exportStatus,
    // Nunca usa thumbs (72px) — só capa HD ou nada.
    coverUrl: resolvedCover,
  }
}

async function presentProjectWithSharpCover(
  project: EditorProject,
  preloadedRuns?: PreloadedAiStudioRunsIndex,
): Promise<EditorProject> {
  const visual = firstVisualAsset(project)
  const coverUrl = visual ? await ensureAssetCover(visual) : null
  return presentProject(project, coverUrl, preloadedRuns)
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const workerCount = Math.min(limit, items.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const index = nextIndex
        nextIndex += 1
        results[index] = await fn(items[index])
      }
    }),
  )
  return results
}

function requireProject(projectId: string): EditorProject {
  const project = editorRepository.getProject(String(projectId ?? ''))
  if (!project) throw new Error('Projeto de edição não encontrado.')
  return project
}

let editorHandlersRegistered = false
const designingWatermarks = new Set<string>()
let activeAiDirectorService: EditorAiDirectorService | null = null

export function checkpointEditorDirectorSessionsOnShutdown(): number {
  try {
    return activeAiDirectorService?.checkpointSupervisedSessionsOnShutdown() ?? 0
  } catch {
    return 0
  }
}

export function registerEditorHandlers(
  getMainWindow: () => BrowserWindow | null,
  aiDeps: EditorAiDirectorDeps = {},
  shortDirectorDeps: NeuralChatRuntimeDeps = {},
) {
  if (editorHandlersRegistered) return
  const aiDirectorService = new EditorAiDirectorService(aiDeps)
  activeAiDirectorService = aiDirectorService
  aiDirectorService.setSessionListeners({
    onDirectorSessionChanged: (state) => {
      const win = getMainWindow()
      if (win && !win.isDestroyed()) win.webContents.send(IPC.editor.directorSessionChanged, state)
    },
    onProjectChanged: (event) => {
      const win = getMainWindow()
      if (win && !win.isDestroyed()) win.webContents.send(IPC.editor.projectChanged, event)
    },
  })
  // Etapa 8B: eventos de ciclo de vida dos turnos de chat (processando/streaming/terminal).
  aiDirectorService.setChatTurnListener((event) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) win.webContents.send(IPC.editor.chatTurnEvent, event)
  })
  // Reconcilia sessões interrompidas no boot sem re-disparar gerações automaticamente (P12-R09-05)
  aiDirectorService.getSupervisor().reconcileInterruptedSessionsOnBoot()
  onEditorAssetChanged((asset) => {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) win.webContents.send(IPC.editor.assetChanged, asset)
  })

  function emitProjectChanged(event: EditorProjectChangedEvent) {
    const win = getMainWindow()
    if (win && !win.isDestroyed()) win.webContents.send(IPC.editor.projectChanged, event)
  }

  /** O vídeo chegou: a marca d'água própria dele é desenhada sem o usuário pedir e sem travar a tela. */
  function designWatermarkInBackground(project: EditorProject) {
    if (designingWatermarks.has(project.id)) return
    designingWatermarks.add(project.id)
    void ensureEditorWatermark(project)
      .then((updated) => {
        if (updated.timeline.watermarks.length) emitProjectChanged({
          projectId: project.id, reason: 'progressive-sync', sceneNumber: 0, message: 'Marca d’água profissional criada para este vídeo.',
        })
      })
      .catch((error) => logger.warn('editor.watermark.auto_failed', { projectId: project.id, error: String(error) }))
      .finally(() => designingWatermarks.delete(project.id))
  }

  defaultCinematicExpansionOrchestrator.setProjectChangedListener(emitProjectChanged)

  setComfyEditorIngestHook(async ({ batch, job, outputPath }) => {
    const sceneNumber = Number.isInteger(job.sceneNumber) && job.sceneNumber > 0 ? job.sceneNumber : sceneNumberFromComfyPath(outputPath, job.sceneNumber)
    const result = await ingestComfyVideoToEditor({
      musicProjectId: batch.projectId,
      sceneNumber,
      videoPath: outputPath,
      audioPath: job.audioPath,
    })
    if (!result) return
    emitProjectChanged({
      projectId: result.project.id,
      reason: 'comfy-ingest',
      sceneNumber: result.sceneNumber,
      message: `Trecho ${result.sceneNumber} entrou no Editor em ${formatTimecode(result.start, result.project.timeline.fps)}.`,
    })
  })

  ipcMain.handle(IPC.editor.list, async () => {
    const projects = editorRepository.listProjects()
    // ATLAS-QA-026: carrega runs do AI Studio uma única vez por chamada em vez de O(N×M)
    const preloadedRuns = buildAiStudioRunsIndex()
    return mapWithConcurrency(projects, 2, (project) =>
      presentProjectWithSharpCover(project, preloadedRuns),
    )
  })

  ipcMain.handle(IPC.editor.get, async (_e, id: string) => {
    let project = editorRepository.getProject(String(id ?? ''))
    if (!project) return null
    resumePendingEditorAssets(project.id)
    // Troca automática ao abrir o Editor: se imagens provisórias (Frame Real) já possuem
    // vídeos correspondentes na biblioteca do projeto, substitui preservando edições.
    const upgraded = upgradeProjectFrameImagesToVideos(project.id, { persist: true })
    if (upgraded && upgraded.upgradedCount > 0) {
      project = editorRepository.getProject(project.id) ?? { ...project, timeline: upgraded.timeline }
    }
    try {
      if (needsDesignedWatermark(project)) designWatermarkInBackground(project)
      else project = await ensureEditorWatermark(project)
    } catch (error) { logger.warn('editor.watermark.auto_failed', { projectId: project.id, error: String(error) }) }
    return {
      project: await presentProjectWithSharpCover(project),
      assets: editorRepository.listAssets(project.id).map(presentEditorAsset),
    }
  })

  ipcMain.handle(
    IPC.editor.create,
    (_e, input: { name: string; aspect: EditorAspect; channelId?: string | null; musicProjectId?: string | null; musicTrackId?: string | null }) => {
      const aspect = EDITOR_ASPECTS.includes(input?.aspect) ? input.aspect : '16:9'
      const channelId = String(input?.channelId ?? '').trim()
      if (!channelId) throw new Error('Escolha um cantor para o projeto.')
      const channel = channelRepository.get(channelId)
      if (!channel) throw new Error('Cantor não encontrado.')
      const music = input.musicProjectId ? projectRepository.get(input.musicProjectId) : null
      if (input.musicProjectId && (!music || music.workspace === 'flow' || music.channelId !== channel.id)) throw new Error('O projeto musical não pertence ao cantor selecionado.')
      const track = input.musicTrackId ? musicRepository.get(input.musicTrackId) : null
      if (input.musicTrackId && (!track || !music || track.projectId !== music.id)) throw new Error('A faixa não pertence ao projeto musical.')
      return presentProject(
        editorRepository.createProject({
          name: String(input?.name ?? ''),
          aspect,
          channelId: channel.id,
          musicProjectId: music?.id,
          musicTrackId: track?.id,
        }),
      )
    },
  )

  ipcMain.handle(IPC.editor.update, async (_e, id: string, patch: EditorProjectPatch) => {
    const projectId=String(id ?? '')
    const observation=patch?.timeline && patch.neuralManualBaseHash ? await beginManualObservation(projectId,patch.neuralManualBaseHash) : null
    const updated = editorRepository.updateProject(projectId, patch?.timeline ? { ...patch, timeline: keepFreshAutomaticWatermark(projectId, patch.timeline) } : patch ?? {})
    if(observation) observeCommittedManualEdit(observation,updated)
    if(updated && patch?.timeline) try { if(needsDesignedWatermark(updated)) designWatermarkInBackground(updated) } catch { /* a edição já foi salva */ }
    return updated ? presentProject(updated) : null
  })

  ipcMain.handle(
    IPC.editor.ensurePublicationProject,
    (_e, projectId: string, channelId?: string | null) => {
      const result = ensurePublicationProjectForEditor(String(projectId ?? ''), channelId)
      return {
        editorProject: presentProject(result.editorProject),
        musicProject: result.musicProject,
        createdMusicProject: result.createdMusicProject,
      }
    },
  )

  ipcMain.handle(IPC.editor.restoreAiOriginal, (_e, id: string) => {
    const restored = editorRepository.restoreAiOriginalTimeline(String(id ?? ''))
    return restored ? presentProject(restored) : null
  })

  ipcMain.handle(
    IPC.editor.upgradeFramesToVideos,
    (_e, projectId: string, timelineOverride?: EditorTimeline) =>
      upgradeProjectFrameImagesToVideos(String(projectId ?? ''), {
        persist: true,
        timelineOverride,
      }),
  )

  ipcMain.handle(IPC.editor.runAiDirector, (_e, request: EditorAiDirectorRequest) =>
    aiDirectorService.run(request),
  )

  ipcMain.handle(
    IPC.editor.runOpenCreativeDirector,
    (_e, request: Parameters<EditorAiDirectorService['runOpenCreativeDirector']>[0]) =>
      aiDirectorService.runOpenCreativeDirector(request),
  )

  ipcMain.handle(
    IPC.editor.startOpenCreativeDirectorSession,
    (_e, request: Parameters<EditorAiDirectorService['startSupervisedOpenCreativeDirector']>[0]) =>
      aiDirectorService.startSupervisedOpenCreativeDirector(request),
  )

  ipcMain.handle(IPC.editor.getSupervisedDirectorSession, (_e, projectId: string) =>
    aiDirectorService.getSupervisedDirectorSession(projectId),
  )

  ipcMain.handle(IPC.editor.listActiveDirectorSessions, () =>
    aiDirectorService.listActiveSupervisedDirectorSessions(),
  )

  ipcMain.handle(IPC.editor.pauseDirectorSession, (_e, projectId: string) =>
    aiDirectorService.pauseSupervisedDirectorSession(projectId),
  )

  ipcMain.handle(IPC.editor.resumeDirectorSession, (_e, projectId: string) =>
    aiDirectorService.resumeSupervisedDirectorSession(projectId),
  )

  ipcMain.handle(IPC.editor.cancelDirectorSession, (_e, projectId: string) =>
    aiDirectorService.cancelSupervisedDirectorSession(projectId),
  )

  ipcMain.handle(IPC.editor.getEditorConversation, (_e, projectId: string) =>
    aiDirectorService.getConversation(String(projectId ?? '').trim()),
  )

  ipcMain.handle(IPC.editor.clearEditorConversation, (_e, projectId: string) =>
    aiDirectorService.clearConversation(String(projectId ?? '').trim()),
  )

  ipcMain.handle(IPC.editor.generateVisualsFromChat, (_e, request: { projectId: string; userText: string; liveDispatch?: boolean }) =>
    aiDirectorService.generateVisualsFromChat({
      projectId: String(request?.projectId ?? '').trim(),
      userText: String(request?.userText ?? ''),
      liveDispatch: request?.liveDispatch === true,
    }),
  )

  ipcMain.handle(IPC.editor.createCreativeExtension, (_e, request: { editorProjectId: string; request: import('../services/editor/ChatCreativeExtensionGenerator').CreativeExtensionRequest }) =>
    aiDirectorService.createCreativeExtension({
      editorProjectId: String(request?.editorProjectId ?? '').trim(),
      request: request?.request ?? ({} as never),
    }),
  )

  ipcMain.handle(IPC.editor.reviewTimelineFromChat, (_e, request: { projectId: string; userText: string; applyCorrections?: boolean }) =>
    aiDirectorService.reviewTimelineFromChat({
      projectId: String(request?.projectId ?? '').trim(),
      userText: String(request?.userText ?? ''),
      applyCorrections: request?.applyCorrections === true,
    }),
  )

  ipcMain.handle(
    IPC.editor.sendChatMessage,
    (
      _e,
      request: {
        projectId: string
        userText: string
        provider?: import('../../shared/agents/claude').EditingDirectorProvider | null
        autonomyMode?: import('../../shared/agents/claude').EditingDirectorAutonomyMode | null
        modeOverride?: import('../../shared/editor/editorConversation').EditorConversationMode | null
        permissions?: Record<string, unknown> | null
        applyCorrections?: boolean
        model?: string | null
        clientMessageId?: string | null
      },
    ) =>
      aiDirectorService.sendChatMessage({
        projectId: String(request?.projectId ?? '').trim(),
        userText: String(request?.userText ?? ''),
        provider: request?.provider ?? null,
        autonomyMode: request?.autonomyMode ?? null,
        modeOverride: request?.modeOverride ?? null,
        permissions: (request?.permissions ?? null) as never,
        applyCorrections: request?.applyCorrections === true,
        model: request?.model ?? null,
        clientMessageId: request?.clientMessageId ?? null,
      }),
  )

  // Etapa 8B: ack em milissegundos; a execução segue assíncrona (eventos em chatTurnEvent).
  ipcMain.handle(IPC.editor.startChatTurn, (_e, request: import('../../shared/editor/editorChatTurn').ChatTurnStartRequest) =>
    aiDirectorService.startChatTurn(request),
  )

  ipcMain.handle(IPC.editor.cancelChatTurn, (_e, input: { projectId?: string; turnId?: string }) =>
    aiDirectorService.cancelChatTurn({
      projectId: input?.projectId ? String(input.projectId).trim() : undefined,
      turnId: input?.turnId ? String(input.turnId).trim() : undefined,
    }),
  )

  ipcMain.handle(IPC.editor.getActiveChatTurn, (_e, projectId: string) =>
    aiDirectorService.getActiveChatTurn(String(projectId ?? '').trim()),
  )

  ipcMain.handle(IPC.editor.getCreativeToolkit, () =>
    aiDirectorService.getCreativeToolkitSnapshot(),
  )

  ipcMain.handle(IPC.editor.getCreativeSession, (_e, projectId: string) =>
    aiDirectorService.getCreativeSessionSnapshot(projectId),
  )

  ipcMain.handle(IPC.editor.getAtlasFlowPlan, (_e, projectId: string) => aiDirectorService.getAtlasFlowPlan(projectId))

  ipcMain.handle(IPC.editor.getCinematicExpansionSession, (_e, projectId: string) =>
    aiDirectorService.getCinematicExpansionSession(projectId),
  )

  ipcMain.handle(
    IPC.editor.controlCinematicExpansion,
    (_e, input: { sessionId: string; action: 'pause' | 'resume' | 'cancel' | 'reconcile' }) =>
      aiDirectorService.controlCinematicExpansion(input),
  )

  ipcMain.handle(IPC.editor.getCreativeFreedom, (_e, projectId: string) =>
    aiDirectorService.getProductionCreativeFreedom(projectId),
  )

  ipcMain.handle(
    IPC.editor.updateCreativeFreedom,
    (_e, projectId: string, permissions: Partial<ProductionCreativeFreedomPermissions>) =>
      aiDirectorService.updateProductionCreativeFreedom(projectId, permissions),
  )

  ipcMain.handle(IPC.editor.remove, (_e, id: string) => {
    const project = editorRepository.getProject(String(id ?? ''))
    if (!project) return false
    editorRepository.removeProject(project.id)
    removeEditorProjectFiles(project.id)
    return true
  })

  ipcMain.handle(IPC.editor.listAssets, (_e, projectId: string) =>
    editorRepository.listAssets(requireProject(projectId).id).map(presentEditorAsset),
  )

  ipcMain.handle(IPC.editor.watermarkFolder, (_e, projectId: string) =>
    watermarkFolderForChannel(editorDeliveryChannel(requireProject(projectId))))
  ipcMain.handle(IPC.editor.chooseWatermarkFolder, async (_e, projectId: string) => {
    const project = requireProject(projectId)
    const channelId = editorDeliveryChannel(project)
    if (!channelId) throw new Error('Vincule um cantor à montagem antes de cadastrar as marcas.')
    const folder = watermarkFolderForChannel(channelId).folderPath
    const result = await dialog.showOpenDialog(getMainWindow() ?? undefined!, {
      title: 'Pasta de marcas d’água do cantor', defaultPath: folder ?? channelRepository.get(channelId)?.folderPath ?? undefined,
      properties: ['openDirectory'],
    })
    if (result.canceled || !result.filePaths[0]) return null
    const current = requireProject(projectId)
    if (editorDeliveryChannel(current) !== channelId) throw new Error('O cantor do projeto mudou. Selecione a pasta novamente.')
    const saved = setWatermarkFolderForChannel(channelId, result.filePaths[0])
    if(current.timeline.watermarks.length)recordEditorWatermarkChoice(current.id)
    return saved
  })
  ipcMain.handle(IPC.editor.randomWatermark, (_e, projectId: string, exclude?: string | null) => {
    const project = requireProject(projectId)
    const chosen = randomWatermarkForChannel(editorDeliveryChannel(project), exclude)
    if(chosen) recordEditorWatermarkChoice(project.id)
    return chosen
  })

  ipcMain.handle(IPC.editor.importFiles, async (_e, projectId: string) => {
    const project = requireProject(projectId)
    const win = getMainWindow()
    const result = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'Importar mídia para o editor',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Mídia',
          extensions: [...EDITOR_VIDEO_EXTENSIONS, ...EDITOR_AUDIO_EXTENSIONS, ...EDITOR_IMAGE_EXTENSIONS],
        },
        { name: 'Vídeo', extensions: EDITOR_VIDEO_EXTENSIONS },
        { name: 'Áudio', extensions: EDITOR_AUDIO_EXTENSIONS },
        { name: 'Imagem', extensions: EDITOR_IMAGE_EXTENSIONS },
      ],
    })
    if (result.canceled || result.filePaths.length === 0) return { assets: [], errors: [] }
    return importEditorMedia({ projectId: project.id, paths: result.filePaths, origin: 'file' })
  })

  ipcMain.handle(
    IPC.editor.addFiles,
    (_e, projectId: string, paths: string[], origin?: EditorAssetOrigin) => {
      const project = requireProject(projectId)
      const list = Array.isArray(paths) ? paths.filter((item) => typeof item === 'string' && item.trim()) : []
      return importEditorMedia({
        projectId: project.id,
        paths: list.slice(0, 200),
        origin: origin === 'lipsync' ? 'lipsync' : 'file',
      })
    },
  )

  ipcMain.handle(IPC.editor.removeAsset, (_e, assetId: string) => {
    const asset = editorRepository.getAsset(String(assetId ?? ''))
    if (!asset) return false
    editorRepository.removeAsset(asset.id)
    removeEditorAssetFiles(asset)
    return true
  })

  ipcMain.handle(IPC.editor.setAssetOrigin, (_e, assetId: string, origin: EditorAssetOrigin) => {
    const nextOrigin = origin === 'lipsync' ? 'lipsync' : 'file'
    const updated = editorRepository.updateAssetOrigin(String(assetId ?? ''), nextOrigin)
    if (!updated) return null
    const presented = presentEditorAsset(updated)
    const win = getMainWindow()
    if (win && !win.isDestroyed()) win.webContents.send(IPC.editor.assetChanged, presented)
    return presented
  })

  ipcMain.handle(IPC.editor.waveform, (_e, assetId: string) => readEditorWaveform(String(assetId ?? '')))

  ipcMain.handle(IPC.editor.musicGrid, (_e, projectId: string, timeline: Pick<EditorTimeline, 'tracks' | 'clips'>) =>
    getEditorMusicGrid(String(projectId ?? ''), timeline))

  ipcMain.handle(IPC.editor.transcribeAsset, async (_e, assetId: string, language?: string) => {
    const asset = editorRepository.getAsset(String(assetId ?? ''))
    if (!asset) throw new Error('Mídia não encontrada')
    if (asset.kind === 'image') throw new Error('Imagem não tem áudio para legendar.')
    if (!asset.sourcePath || !fs.existsSync(asset.sourcePath)) {
      throw new Error('Arquivo de áudio não encontrado')
    }
    const captionLanguage = parseMusicCaptionLanguage(language)
    const outputDir = path.join(os.tmpdir(), 'atlas-studio-captions', asset.id, captionLanguage)
    const result = await transcribeLocalAudio(asset.sourcePath, outputDir, {
      language: captionLanguage,
      model: resolveWhisperModelName('medium', captionLanguage),
    })
    if (result.cues.length === 0) {
      throw new Error(
        result.detail ||
          'Não foi possível gerar a legenda. Instale o modelo com: py -3 -m pip install faster-whisper',
      )
    }
    return result.cues.map((cue) => ({ start: cue.start, end: cue.end, text: cue.text }))
  })

  ipcMain.handle(IPC.editor.listLipsync, () => listEditorLipsyncGroups())

  ipcMain.handle(
    IPC.editor.alignToMusic,
    async (_e, projectId: string, assetIds: string[], preferredAudioAssetId?: string | null) => {
      const project = requireProject(projectId)
      const assets = editorRepository.listAssets(project.id).map(presentEditorAsset)
      const ids = Array.isArray(assetIds)
        ? assetIds.filter((id) => typeof id === 'string' && id.trim()).slice(0, 200)
        : []
      const timelineAudioAssetIds = [...new Set(
        project.timeline.clips
          .map((clip) => assets.find((asset) => asset.id === clip.assetId))
          .filter((asset): asset is NonNullable<typeof asset> => Boolean(asset && asset.kind === 'audio'))
          .map((asset) => asset.id),
      )]

      const timelineAudio = assets.filter((asset) => timelineAudioAssetIds.includes(asset.id))
      if (timelineAudio.length === 0) {
        throw new Error('Coloque a música principal na timeline para sincronizar os vídeos.')
      }
      const linked = project.musicTrackId ? musicRepository.get(project.musicTrackId) : null
      if (linked?.projectId && project.musicProjectId && linked.projectId !== project.musicProjectId) {
        throw new Error('A música vinculada pertence a outro projeto. Confira o vínculo antes de sincronizar.')
      }
      const matchingTracks = project.musicProjectId
        ? musicRepository.list({ projectId: project.musicProjectId })
            .filter((track) => timelineAudio.some((asset) => musicAssetMatchesTrack(asset, track)))
        : []
      const track = linked ?? (matchingTracks.length === 1 ? matchingTracks[0] : null)

      let master: (typeof timelineAudio)[number] | null = null
      const preferredClean = typeof preferredAudioAssetId === 'string' ? preferredAudioAssetId.trim() : ''
      if (preferredClean) {
        master = timelineAudio.find((asset) => asset.id === preferredClean) ?? null
      }
      if (!master) {
        const matchedMasters = track
          ? timelineAudio.filter((asset) => musicAssetMatchesTrack(asset, track))
          : timelineAudio
        if (matchedMasters.length === 1) {
          master = matchedMasters[0]!
        } else if (timelineAudio.length === 1) {
          // Projeto tem apenas um áudio na timeline (ex.: WAV importado avulso diferente do vínculo legado)
          master = timelineAudio[0]!
        } else if (timelineAudio.length > 1) {
          // Se houver uma música principal clara (>= 30s e >= 2x maior que os demais áudios/SFX), usa ela
          const byDuration = [...timelineAudio].sort((a, b) => b.duration - a.duration)
          if (byDuration[0]!.duration >= 30 && byDuration[0]!.duration >= byDuration[1]!.duration * 2) {
            master = byDuration[0]!
          }
        }
      }
      if (!master) {
        throw new Error('Selecione o clipe da música principal na timeline (ou deixe apenas um áudio) antes de sincronizar.')
      }
      const masterMatchesTrack = Boolean(track && musicAssetMatchesTrack(master, track))
      const history = project.musicProjectId
        ? listDownloadedLipSyncSources(project.musicProjectId)
        : new Map<string, { sceneNumber: number; audioPath: string }>()
      const jobSources = Object.fromEntries(assets.flatMap((asset) => {
        const source = history.get(path.resolve(asset.sourcePath).toLowerCase())
        return source ? [[asset.id, source] as const] : []
      }))
      return alignEditorVideosToMusic({
        assets,
        videoAssetIds: ids,
        timelineAudioAssetIds,
        preferredMusicAssetId: master.id,
        cuts: masterMatchesTrack ? (track?.cuts ?? []) : [],
        jobSources,
      })
    },
  )

  ipcMain.handle(IPC.editor.export, async (_e, request: EditorExportRequest) => {
    const project = await ensureEditorWatermark(requireProject(request?.projectId))
    const variant = request?.cinematicVariant
    if (variant && !['opening', 'ending', 'credits', 'youtube', 'composition'].includes(variant)) throw new Error('Versão cinematográfica inválida.')
    const hasRangeInput = request?.startSec !== undefined || request?.endSec !== undefined
    const hasExplicitRange =
      typeof request?.startSec === 'number' &&
      typeof request?.endSec === 'number' &&
      Number.isFinite(request.startSec) &&
      Number.isFinite(request.endSec)
    if (variant && hasRangeInput) {
      throw new Error('Não é possível combinar versão cinematográfica com intervalo manual.')
    }
    if (hasRangeInput && (!hasExplicitRange || request.startSec! < 0 || request.endSec! <= request.startSec!)) {
      throw new Error('Selecione um intervalo válido para exportar o trecho.')
    }
    if (request?.aspect !== undefined && !EDITOR_ASPECTS.includes(request.aspect)) {
      throw new Error('Proporção de exportação inválida.')
    }
    const targetAspect: EditorAspect = request?.aspect ?? project.timeline.aspect
    let timelineOverride: EditorTimeline | undefined
    if (variant) {
      timelineOverride = cinematicDeliveryTimeline(project.timeline, variant)
    } else if (hasExplicitRange) {
      const extracted = extractTimelineRange(project.timeline, request.startSec!, request.endSec!, {
        aspect: targetAspect,
        forceMediaCover: targetAspect === '9:16' && project.timeline.aspect !== '9:16',
      })
      if (!extracted) {
        throw new Error('Nenhum conteúdo ativo encontrado no intervalo selecionado para exportar.')
      }
      timelineOverride = extracted
    } else if (targetAspect !== project.timeline.aspect) {
      timelineOverride = { ...project.timeline, aspect: targetAspect }
    }
    const resolution = isEditorExportResolution(request?.resolution) ? request.resolution : 1080
    const format: EditorExportFormat = request?.format === 'mov-alpha' ? 'mov-alpha' : 'mp4'
    const videoOnly = Boolean(request?.videoOnly)
    const maxQuality = Boolean(request?.maxQuality)
    const win = getMainWindow()
    const ext = variant === 'composition' ? 'json' : format === 'mov-alpha' ? 'mov' : 'mp4'
    const rangeSuffix = hasExplicitRange
      ? ` - trecho ${formatExportRangeTag(request.startSec!, request.endSec!)}`
      : ''
    const suffix = variant
      ? ` - ${variant}`
      : `${rangeSuffix}${format === 'mov-alpha' ? ' - alpha' : videoOnly ? ' - video' : ''}`
    const fileName = editorExportFileName(project.name + suffix, ext, request?.outputPath)
    const reserved = reserveDeliveryPath(resolveEditorExportFolder(project), fileName)
    const targetFilePath = reserved.filePath
    try {
      fs.mkdirSync(path.dirname(targetFilePath), { recursive: true })

    const assets = editorRepository.listAssets(project.id)
    if (variant === 'composition') {
      fs.writeFileSync(targetFilePath, JSON.stringify({ version: 1, timeline: project.timeline,
        sources: assets.map(({ id, sourcePath, name }) => ({ id, sourcePath, name })),
        attributions: getCinematicAttributions(project.id, project.timeline, assets),
      }, null, 2), 'utf8')
      return targetFilePath
    }
    const send = (event: Omit<EditorExportProgress, 'projectId' | 'kind'>) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC.editor.exportProgress, { projectId: project.id, kind: 'video', ...event })
      }
    }
    send({
      stage: 'rendering',
      percent: 0,
      message: hasExplicitRange ? 'Preparando exportação do trecho...' : 'Preparando exportação...',
    })
    const applyRangeOutro =
      hasExplicitRange &&
      format !== 'mov-alpha' &&
      request?.includeClosingOutro !== false
    try {
      const outputPath = await exportEditorProject({
        projectId: project.id,
        outputPath: targetFilePath,
        resolution,
        format,
        videoOnly,
        maxQuality,
        timelineOverride,
        skipSetLastExport: Boolean(variant || hasExplicitRange),
        endingOutro: applyRangeOutro
          ? resolveEditorCutOutroContext(project, timelineOverride ?? project.timeline)
          : null,
        onProgress: (percent, detailMessage) =>
          send({
            stage: 'rendering',
            percent,
            message:
              detailMessage ||
              (hasExplicitRange ? `Exportando trecho... ${percent}%` : `Exportando... ${percent}%`),
          }),
      })
      const exportedTimeline = timelineOverride ?? project.timeline
      const attributions = getCinematicAttributions(project.id, exportedTimeline, assets)
      if (attributions) writeCinematicCompanion(outputPath, '.atribuicoes.txt', attributions + '\n')
      if (variant === 'youtube' && project.timeline.cinematicBookends?.plan.youtube) {
        writeCinematicCompanion(outputPath, '.youtube.json', JSON.stringify({
          guide: project.timeline.cinematicBookends.plan.youtube,
          instructions: 'Use o guia para posicionar os elementos interativos no YouTube Studio. As coordenadas são relativas ao quadro.',
        }, null, 2))
      }
      send({
        stage: 'done',
        percent: 100,
        message: hasExplicitRange ? 'Trecho exportado.' : 'Vídeo exportado.',
        outputPath,
      })
      return outputPath
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error('editor.export.failed', { projectId: project.id, error: message })
      send({ stage: 'failed', percent: null, message })
      throw error
    }
    } finally { reserved.release() }
  })

  ipcMain.handle(IPC.editor.exportClips, async (_e, request: EditorExportClipsRequest) => {
    const project = requireProject(request?.projectId)
    const clipIds = Array.isArray(request?.clipIds)
      ? request.clipIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
      : undefined
    const stripAudio = Boolean(request?.stripAudio)
    const maxQuality = Boolean(request?.maxQuality)
    const win = getMainWindow()
    const outputDir = resolveEditorExportFolder(project)

    const send = (event: Omit<EditorExportProgress, 'projectId' | 'kind'>) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC.editor.exportProgress, { projectId: project.id, kind: 'clips', ...event })
      }
    }
    const release = holdDeliveryFolder(outputDir)
    send({ stage: 'rendering', percent: 0, message: 'Preparando cenas cortadas...' })
    try {
      const exported = await exportEditorClipCuts({
        projectId: project.id,
        outputDir,
        clipIds,
        stripAudio,
        maxQuality,
        onProgress: (percent, message) => send({ stage: 'rendering', percent, message }),
      })
      send({
        stage: 'done',
        percent: 100,
        message: `${exported.files.length} ${exported.files.length === 1 ? 'cena exportada' : 'cenas exportadas'}.`,
        outputPath: exported.directory,
      })
      return exported
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error('editor.export_clips.failed', { projectId: project.id, error: message })
      send({ stage: 'failed', percent: null, message })
      throw error
    } finally {
      release()
    }
  })

  const reservedShortPaths = new Set<string>()
  /** Um verso do trecho dá nome ao arquivo; o número só entra quando todos os versos já foram usados. */
  const reserveNextShortPath = (folder: string, names: string[]): string => {
    const base = names[0] ?? 'Short'
    for (let i = 0; i < 10_000; i += 1) {
      const candidate = path.join(folder, `${names[i] ?? `${base} ${i - names.length + 2}`}.mp4`)
      const key = path.resolve(candidate).toLowerCase()
      if (!reservedShortPaths.has(key) && !fs.existsSync(candidate)) {
        reservedShortPaths.add(key)
        return candidate
      }
    }
    throw new Error('Não foi possível encontrar um nome disponível para o Short.')
  }

  const shortPreviews = new Map<string, { projectId: string; timeline: EditorTimeline; path: string; aspect: AutomaticCutFormat; direction: ShortDirection | null }>()
  // Prévias de uma sessão anterior não têm mais como ser aprovadas.
  try { fs.rmSync(shortPreviewFolder(), { recursive: true, force: true }) } catch { /* arquivo em uso: fica para a próxima abertura */ }

  ipcMain.handle(IPC.editor.directShorts, async (_e, request: EditorDirectShortsRequest): Promise<DirectShortsResult> => {
    const project = requireProject(request?.projectId)
    const timeline = Array.isArray(request.timeline?.clips) && Array.isArray(request.timeline.tracks) ? request.timeline : project.timeline
    const format: AutomaticCutFormat = request.aspect === '16:9' ? '16:9' : '9:16'
    return directAutomaticShorts({ project, timeline, count: request.count === 2 ? 2 : 3, format, provider: request.provider ?? null, deps: shortDirectorDeps })
  })

  ipcMain.handle(IPC.editor.songLanguage, async (_e, projectId: string, choice?: string) => {
    const project = requireProject(projectId)
    if (typeof choice === 'string' && choice) chooseEditorSongLanguage(project.id, choice)
    return editorSongLanguage(project)
  })

  ipcMain.handle(IPC.editor.approveShort, async (_e, previewId: string): Promise<EditorMakeShortResult> => {
    const preview = shortPreviews.get(previewId)
    if (!preview || !fs.existsSync(preview.path)) throw new Error('A prévia deste corte não está mais disponível. Gere de novo.')
    const project = requireProject(preview.projectId)
    shortPreviews.delete(previewId)
    const isWidescreen = preview.aspect === '16:9'
    const folder = path.join(resolveEditorDeliveryFolder(project), isWidescreen ? AUTOMATIC_WIDESCREEN_FOLDER_NAME : 'Shorts')
    let reservedKey: string | null = null
    let outputPath: string
    const release = holdDeliveryFolder(folder)
    try {
      fs.mkdirSync(folder, { recursive: true })
      outputPath = reserveNextShortPath(folder, editorShortFileNames(project, preview.timeline, isWidescreen ? 'Trecho' : 'Short'))
      reservedKey = path.resolve(outputPath).toLowerCase()
      try {
        await fs.promises.rename(preview.path, outputPath)
      } catch {
        // Pasta do projeto em outro disco: copia e confere antes de apagar a prévia.
        const partial = `${outputPath}.parcial`
        try {
          await fs.promises.copyFile(preview.path, partial)
          await fs.promises.rename(partial, outputPath)
        } catch (error) {
          await fs.promises.rm(partial, { force: true }).catch(() => undefined)
          throw error
        }
        await fs.promises.rm(preview.path, { force: true }).catch(() => undefined)
      }
    } catch (error) {
      release()
      shortPreviews.set(previewId, preview)
      throw error
    } finally {
      if (reservedKey) reservedShortPaths.delete(reservedKey)
    }
    if (isWidescreen) {
      release()
      return { outputPath, publication: null }
    }
    try {
      return { outputPath, publication: await registerEditorShortPublication(project, preview.timeline, outputPath, preview.direction) }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error('editor.approve_short.publication_failed', { projectId: project.id, error: message })
      return { outputPath, publication: null, publicationError: message }
    } finally {
      release()
    }
  })

  ipcMain.handle(IPC.editor.discardShort, async (_e, previewId: string): Promise<void> => {
    const preview = shortPreviews.get(previewId)
    if (!preview) return
    shortPreviews.delete(previewId)
    await fs.promises.rm(preview.path, { force: true, maxRetries: 4, retryDelay: 80 }).catch(() => undefined)
  })

  ipcMain.handle(IPC.editor.makeShort, async (_e, request: EditorMakeShortRequest): Promise<EditorMakeShortResult> => {
    const project = requireProject(request?.projectId)
    const aspect: AutomaticCutFormat = request?.aspect === '16:9' ? '16:9' : '9:16'
    const isWidescreen = aspect === '16:9'
    const sourceTimeline = Array.isArray(request?.timeline?.clips) && Array.isArray(request.timeline.tracks) ? request.timeline : project.timeline
    const hasExplicitRange =
      typeof request?.startSec === 'number' &&
      typeof request?.endSec === 'number' &&
      Number.isFinite(request.startSec) &&
      Number.isFinite(request.endSec)
    const clipIds = Array.isArray(request?.clipIds) ? request.clipIds : []
    let shortTimeline: EditorTimeline | null
    if (isWidescreen) {
      if (hasExplicitRange) {
        shortTimeline = extractTimelineRange(sourceTimeline, request.startSec!, request.endSec!, {
          aspect: '16:9',
          forceMediaCover: false,
        })
      } else {
        const idSet = new Set(clipIds)
        const selected = sourceTimeline.clips.filter((clip) => idSet.has(clip.id))
        shortTimeline = selected.length
          ? extractTimelineRange(
              sourceTimeline,
              Math.min(...selected.map((clip) => clip.start)),
              Math.max(...selected.map((clip) => clipEnd(clip))),
              { aspect: '16:9', forceMediaCover: false },
            )
          : null
      }
    } else {
      shortTimeline = hasExplicitRange
        ? extractShortTimelineByRange(sourceTimeline, request.startSec!, request.endSec!)
        : extractShortTimeline(sourceTimeline, clipIds)
    }
    if (!shortTimeline) {
      throw new Error(
        hasExplicitRange
          ? isWidescreen
            ? 'Nenhum conteúdo ativo encontrado no intervalo selecionado para gerar o trecho 16:9.'
            : 'Nenhum conteúdo ativo encontrado no intervalo selecionado para gerar o Short.'
          : isWidescreen
            ? 'Selecione um trecho válido na timeline para gerar o trecho 16:9.'
            : 'Selecione um trecho válido na timeline para fazer o Short.',
      )
    }
    if (isWidescreen) {
      // Trechos 16:9 preservam a marca d'água horizontal de canto do clipe (sem forçar marca central).
      if (!shortTimeline.watermarks.length) {
        const channelId = editorDeliveryChannel(project)
        const markPath = randomWatermarkForChannel(channelId)
        if (markPath) {
          const imported = await importEditorMedia({ projectId: project.id, paths: [markPath], origin: 'file' })
          const image = imported.assets.find((asset) => asset.kind === 'image')
          if (image) shortTimeline = { ...shortTimeline, watermarks: [makeWatermark(image.id)] }
        }
      }
    } else {
      // Shorts recebem marca central fixa. Não altere as marcas do vídeo horizontal.
      // Imagem escolhida pelo usuário vence; sem ela, entra o nome do cantor.
      const ownMark = shortTimeline.watermarks[0]
      const generated = ownMark && editorRepository.listAssets(project.id).find((a) => a.id === ownMark.assetId)?.name.startsWith("Marca d'água ·")
      if (ownMark && !generated) shortTimeline = centerShortWatermark(shortTimeline)
      else {
        const channelId = editorDeliveryChannel(project)
        const markPath = randomWatermarkForChannel(channelId)
        const artist = channelId ? channelRepository.get(channelId)?.name?.trim() : ''
        if (markPath) {
          const imported = await importEditorMedia({ projectId: project.id, paths: [markPath], origin: 'file' })
          const image = imported.assets.find(asset => asset.kind === 'image')
          if (!image) throw new Error('Não foi possível importar a marca d’água do Short.')
          shortTimeline = centerShortWatermark(shortTimeline, makeWatermark(image.id))
        } else if (artist) {
          const image = await ensureShortNameWatermarkAsset(project.id, artist, path.join(getUserDataPath(), 'shorts', 'marcas'))
          shortTimeline = centerShortWatermark(shortTimeline, makeWatermark(image.id), SHORT_NAME_WATERMARK_SCALE)
        } else {
          throw new Error('Escolha o cantor deste projeto na aba Publicação para o Short sair com a marca d’água.')
        }
      }
    }
    const direction = request?.direction ? normalizeShortDirection(request.direction) : null
    if (direction) shortTimeline = applyShortDirection(shortTimeline, direction)
    shortTimeline = fitShortCaptions(shortTimeline)
    const resolution = isEditorExportResolution(request?.resolution) ? request.resolution : 1080
    const previewId = request?.preview === true ? randomUUID() : null
    const folder = previewId ? shortPreviewFolder() : path.join(resolveEditorDeliveryFolder(project), isWidescreen ? AUTOMATIC_WIDESCREEN_FOLDER_NAME : 'Shorts')
    fs.mkdirSync(folder, { recursive: true })
    const targetPath = previewId ? path.join(folder, `${previewId}.mp4`) : reserveNextShortPath(folder, editorShortFileNames(project, shortTimeline, isWidescreen ? 'Trecho' : 'Short'))
    const reservedKey = path.resolve(targetPath).toLowerCase()
    const win = getMainWindow()
    const send = (event: Omit<EditorExportProgress, 'projectId' | 'kind'>) => {
      if (win && !win.isDestroyed()) {
        win.webContents.send(IPC.editor.exportProgress, { projectId: project.id, kind: 'short', ...event })
      }
    }
    const outro = request?.includeClosingOutro !== false ? resolveEditorCutOutroContext(project, shortTimeline) : null
    if (outro) assertSongLanguageKnown(outro)
    send({ stage: 'rendering', percent: 0, message: isWidescreen ? 'Preparando trecho 16:9...' : 'Preparando Short 9:16...' })
    const outroLanguage = outro ? { label: contentLanguageLabel(outro.language) } : undefined
    const outroImage = outro && direction?.outro ? path.join(shortPreviewFolder(), `fundo-${randomUUID()}.jpg`) : null
    const release = holdDeliveryFolder(folder)
    try {
      if (outro && outroImage && direction?.outro) {
        const clip = shortTimeline.clips.find((item) => item.id === direction.outro!.clipId)
        const asset = clip ? editorRepository.listAssets(project.id).find((item) => item.id === clip.assetId) : null
        if (clip && asset) await extractShortOutroImage(clip, asset.sourcePath, outroImage, editorOutputSize(aspect, resolution)).catch((error) => logger.warn('editor.make_short.outro_image_failed', { projectId: project.id, error: String(error) }))
        outro.directed = { outro: direction.outro, imagePath: outroImage }
      }
      const outputPath = await exportEditorProject({
        projectId: project.id,
        outputPath: targetPath,
        resolution,
        timelineOverride: shortTimeline,
        skipSetLastExport: true,
        endingOutro: outro,
        onProgress: (percent) => send({ stage: 'rendering', percent, message: isWidescreen ? `Gerando trecho 16:9... ${percent}%` : `Gerando Short... ${percent}%` }),
      })
      if (previewId) {
        shortPreviews.set(previewId, { projectId: project.id, timeline: shortTimeline, path: outputPath, aspect, direction })
        send({ stage: 'done', percent: 100, message: isWidescreen ? 'Trecho 16:9 pronto para assistir.' : 'Short pronto para assistir.' })
        return { outputPath: '', publication: null, preview: { id: previewId, url: toAtlasMediaUrl(outputPath) }, outroLanguage }
      }
      send({ stage: 'done', percent: 100, message: isWidescreen ? 'Trecho 16:9 exportado.' : 'Short exportado.', outputPath })
      if (isWidescreen) {
        return { outputPath, publication: null }
      }
      try {
        const publication = await registerEditorShortPublication(project, shortTimeline, outputPath, direction)
        return { outputPath, publication }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        logger.error('editor.make_short.publication_failed', { projectId: project.id, error: message })
        return { outputPath, publication: null, publicationError: message }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      logger.error('editor.make_short.failed', { projectId: project.id, aspect, error: message })
      send({ stage: 'failed', percent: null, message })
      throw error
    } finally {
      release()
      reservedShortPaths.delete(reservedKey)
      if (outroImage) fs.rmSync(outroImage, { force: true })
    }
  })

  editorHandlersRegistered = true
}

