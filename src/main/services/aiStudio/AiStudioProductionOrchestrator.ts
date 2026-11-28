import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AiStudioApprovalStatus,
  AiStudioAutonomyLevel,
  AiStudioProductionFormat,
  AiStudioProductionState,
  AiStudioRun,
} from '../../../shared/aiStudio/types'
import { mapRunStatusToProductionState } from '../../../shared/aiStudio/types'
import type {
  AiStudioIpcCreateRunInput,
  AiStudioIpcHubData,
  AiStudioIpcProvidersHealth,
  AiStudioIpcRunSummary,
  AiStudioIpcWorkspaceSnapshot,
} from '../../../shared/aiStudio/ipcTypes'
import {
  validateVisualDependencyGraph,
  type VisualDependencyGraphState,
} from '../../../shared/aiStudio/visualDependencyEngine'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorClip,
  type EditorTimeline,
} from '../../../shared/editor/types'
import { createEditorId, makeTrack } from '../../../shared/editor/timelineOps'
import { validateTimelineAgainstMaster } from '../../../shared/aiStudio/timelinePatchOps'
import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import { alignLyricsToAudioCues } from '../../../shared/aiStudio/lyricAlignment'
import { auditLtx25CinematicPrompt, validateScenePromptsBatch } from '../../../shared/aiStudio/promptValidators'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { getDatabasePath } from '../../paths'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'
import { extractBinaryImageDimensions } from './referenceTransportOptimizer'
import { defaultAiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import { defaultComfyLipsyncService } from './ComfyLipsyncExecutionService'
import { defaultRunpodPilotWatchdog } from './RunpodPilotWatchdog'
import { sqliteComfyStore } from '../comfy/comfyStore'
import { diagnoseHuggingFaceLtx25Access } from '../comfy/ltx25AutoProvisioner'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import {
  DEFAULT_FLOWPILOT_HTTP_URL,
  FlowPilotHttpProvider,
  resolveFlowPilotToken,
} from '../flow/video/FlowPilotHttpProvider'
import {
  ensureAiStudioProjectLayout,
  resolveSafeProjectPath,
  toProjectRelativePath,
  writeAtomicJsonArtifact,
  writeAtomicTextArtifact,
} from './projectWorkspaceLayout'

export type ProviderQueueKind = 'flow_image' | 'flow_video' | 'comfy_lipsync'

interface QueuedTask {
  id: string
  runId: string
  ownerUserId: string
  queue: ProviderQueueKind
  cancelled: boolean
  fn: () => Promise<void>
}

export interface OrchestratorEventCallbacks {
  onRunUpdated?: (payload: { runId: string; ownerUserId: string; productionState: AiStudioProductionState }) => void
  onAsyncJobUpdated?: (payload: { runId: string; jobId: string; status: string; stageLabel: string }) => void
}

function formatSrtTime(sec: number): string {
  const safe = Math.max(0, sec)
  const hrs = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = Math.floor(safe % 60)
  const ms = Math.round((safe - Math.floor(safe)) * 1000)
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`
}

export class AiStudioProductionOrchestrator {
  private readonly executor: AtlasToolsExecutor
  private readonly callbacks: OrchestratorEventCallbacks
  private readonly queues: Record<ProviderQueueKind, QueuedTask[]> = {
    flow_image: [],
    flow_video: [],
    comfy_lipsync: [],
  }
  private readonly runningQueues: Record<ProviderQueueKind, boolean> = {
    flow_image: false,
    flow_video: false,
    comfy_lipsync: false,
  }
  private readonly pausedRuns = new Set<string>()

  constructor(opts: { executor?: AtlasToolsExecutor; callbacks?: OrchestratorEventCallbacks } = {}) {
    this.executor = opts.executor ?? new AtlasToolsExecutor()
    this.callbacks = opts.callbacks ?? {}
  }

  private emitRunUpdated(runId: string, ownerUserId: string, state?: AiStudioProductionState) {
    const run = aiStudioRepository.getRun(runId)
    const productionState =
      state ?? run?.productionState ?? mapRunStatusToProductionState(run?.status ?? 'draft')
    try {
      this.callbacks.onRunUpdated?.({ runId, ownerUserId, productionState })
    } catch {
      /* ignore */
    }
  }

  private emitJobUpdated(runId: string, jobId: string, status: string, stageLabel: string) {
    try {
      this.callbacks.onAsyncJobUpdated?.({ runId, jobId, status, stageLabel })
    } catch {
      /* ignore */
    }
  }

  private assertRunAccess(runId: string, ownerUserId: string): AiStudioRun {
    const run = aiStudioRepository.getRun(runId)
    if (!run) throw new Error(`Produção AI Studio "${runId}" não encontrada.`)
    if (run.ownerUserId !== ownerUserId) {
      throw new Error('Acesso cruzado negado: esta produção pertence a outro usuário.')
    }
    return run
  }

  listHubData(ownerUserId: string): AiStudioIpcHubData {
    const runsRaw = aiStudioRepository.listAllRuns(ownerUserId)
    const runs: AiStudioIpcRunSummary[] = runsRaw.map((run) => {
      const project = projectRepository.get(run.projectId)
      const tracks = project ? musicRepository.list({ projectId: project.id }) : []
      const track = tracks[0] ?? null
      const concepts = aiStudioRepository.listConcepts(run.id)
      const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
      const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
      const approvals = aiStudioRepository.listApprovalsByRun(run.id, ownerUserId)
      const activeApp =
        approvals.find((a) => aiStudioRepository.getApprovalStatus(a.id) === 'active') ??
        approvals[0] ??
        null
      const activeStatus: AiStudioApprovalStatus = activeApp
        ? aiStudioRepository.getApprovalStatus(activeApp.id) ?? 'revoked'
        : 'revoked'
      const ledger = activeApp ? aiStudioRepository.getApprovalLedgerSummary(activeApp.id) : null
      const jobs = defaultAiStudioAsyncJobManager.listJobsByRun(run.id, ownerUserId)
      const activeJobsCount = jobs.filter(
        (j) =>
          j.status === 'queued' ||
          j.status === 'running' ||
          j.status === 'awaiting_provider' ||
          j.status === 'downloading',
      ).length
      const editorProj = run.editorProjectId
        ? editorRepository.getProject(run.editorProjectId)
        : project
          ? editorRepository.findByMusicProjectId(project.id)
          : null

      return {
        run,
        projectName: project?.name ?? run.projectId,
        projectFolderPath: project?.projectFolderPath ?? null,
        artistName: project?.channelName ?? null,
        trackName: track?.name ?? null,
        trackDurationSec: track?.duration ?? null,
        conceptsCount: concepts.length,
        scenesCount: scenes.length,
        assetsCount: assets.length,
        activeApproval:
          activeApp && ledger
            ? {
                id: activeApp.id,
                status: activeStatus,
                maxFlowCredits: activeApp.maxFlowCredits ?? null,
                maxGeneratedImages: activeApp.maxGeneratedImages ?? null,
                maxVeoVideos: activeApp.maxVeoVideos ?? null,
                maxComfyJobs: activeApp.maxComfyJobs ?? null,
                maxRunpodUsd: activeApp.maxRunpodUsd ?? null,
                usedCredits: ledger.committedOrReservedCredits,
                usedImages: ledger.totalGeneratedImagesCount,
                usedVideos: ledger.totalGeneratedVideosCount,
                usedComfyJobs: ledger.totalComfyJobsCount,
                usedUsd: ledger.committedOrReservedUsd,
              }
            : null,
        activeJobsCount,
        editorProjectId: editorProj?.id ?? run.editorProjectId ?? null,
      }
    })

    const musicProjects = projectRepository.list({ projectType: 'music' }).map((p) => ({
      id: p.id,
      name: p.name,
      channelId: p.channelId,
      channelName: p.channelName ?? null,
    }))

    const artists = channelRepository.list({ channelType: 'music' }).map((ch) => ({
      id: ch.id,
      name: ch.name,
      hasPermanentIdentity: Boolean(aiStudioRepository.getArtistProfileByChannel(ch.id, ownerUserId)),
    }))

    return {
      runs,
      musicProjects,
      artists,
      activeProfile: {
        isIsolated: Boolean(process.env.ATLAS_USER_DATA_DIR?.trim()),
        databasePath: getDatabasePath(),
        ownerUserId,
      },
    }
  }

  async createProductionRun(
    input: AiStudioIpcCreateRunInput & { ownerUserId: string },
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    let projectId = input.projectId?.trim() || ''
    if (!projectId) {
      const name = input.projectName?.trim() || `Clipe IA ${new Date().toISOString().slice(0, 10)}`
      const created = projectRepository.create({
        name,
        description: input.userCreativeNotes?.trim() || 'Produção audiovisual iniciada no Atlas AI Studio.',
        projectType: 'music',
        channelId: input.channelId ?? null,
        projectFolderPath: input.projectFolderPath?.trim() || null,
      })
      projectId = created.id
    }

    const project = projectRepository.get(projectId)
    if (!project) throw new Error('Projeto musical não encontrado após criação.')

    if (input.officialLyrics?.trim()) {
      projectRepository.update(project.id, { songLyrics: input.officialLyrics.trim() })
    }
    if (project.projectFolderPath) {
      ensureAiStudioProjectLayout(project.projectFolderPath)
    }

    if (input.audioFilePath?.trim() && fs.existsSync(input.audioFilePath.trim())) {
      const audioSrc = path.resolve(input.audioFilePath.trim())
      const existingTracks = musicRepository.list({ projectId: project.id })
      if (!existingTracks.some((t) => path.resolve(t.originalPath).toLowerCase() === audioSrc.toLowerCase())) {
        const imported = await musicRepository.importFromFile(audioSrc, project.id, project.channelId)
        const probe = await probeVideo(audioSrc).catch(() => null)
        if (probe?.duration && probe.duration > 0) {
          musicRepository.update(imported.id, { duration: probe.duration })
        }
      }
    }

    const run = aiStudioRepository.createRun({
      ownerUserId: input.ownerUserId,
      projectId: project.id,
      sunoStyle: input.sunoStyle ?? '',
      userCreativeNotes: input.userCreativeNotes ?? '',
      requestedFormat: input.requestedFormat ?? 'hybrid',
      aspectRatio: input.aspectRatio ?? '16:9',
      autonomyLevel: input.autonomyLevel ?? 'concept_and_refs',
      productionState: 'draft',
      lipsyncWorkflowPreset: input.lipsyncWorkflowPreset ?? 'ltx-2.5',
      imageModel: input.imageModel ?? 'Nano Banana Pro',
      brollModel: input.brollModel ?? 'Veo 3.1 - Lite [Lower Priority]',
      officialLyrics: input.officialLyrics ?? project.songLyrics ?? '',
      language: input.language ?? 'pt-BR',
      pilotMode: false,
    })

    this.emitRunUpdated(run.id, input.ownerUserId, 'draft')
    return this.getWorkspaceSnapshot(run.id, input.ownerUserId)
  }

  getWorkspaceSnapshot(runId: string, ownerUserId: string): AiStudioIpcWorkspaceSnapshot {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error(`Projeto "${run.projectId}" associado à execução não existe.`)

    const tracks = musicRepository.list({ projectId: project.id })
    const trackRaw = tracks[0] ?? null
    const artistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
      : null

    let lowConfidenceCueCount = 0
    if (trackRaw && trackRaw.captions.length > 0 && (run.officialLyrics || project.songLyrics).trim()) {
      const aligned = alignLyricsToAudioCues({
        officialLyrics: run.officialLyrics || project.songLyrics,
        recognizedCues: trackRaw.captions,
      })
      lowConfidenceCueCount = aligned.lowConfidenceCount
    }

    const concepts = aiStudioRepository.listConcepts(run.id)
    const researchSources = aiStudioRepository.listResearchSources(run.id, ownerUserId)
    const visualBible = aiStudioRepository.getLatestVisualBible(run.id)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    const storyboardScenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    const sceneAssets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
    const approvalsRaw = aiStudioRepository.listApprovalsByRun(run.id, ownerUserId)
    const approvals = approvalsRaw.map((approval) => {
      const l = aiStudioRepository.getApprovalLedgerSummary(approval.id)
      const st: AiStudioApprovalStatus = aiStudioRepository.getApprovalStatus(approval.id) ?? 'revoked'
      return {
        approval,
        status: st,
        ledger: {
          committedOrReservedCredits: l.committedOrReservedCredits,
          committedOrReservedUsd: l.committedOrReservedUsd,
          totalGeneratedImagesCount: l.totalGeneratedImagesCount,
          totalGeneratedVideosCount: l.totalGeneratedVideosCount,
          totalComfyJobsCount: l.totalComfyJobsCount,
          distinctReferenceIds: l.distinctReferenceIds,
          distinctReferencesCount: l.distinctReferencesCount,
          uncertainCount: l.uncertainEntries.length,
        },
      }
    })
    const costLedger = aiStudioRepository.listCostLedgerByRun(run.id)
    const asyncJobs = defaultAiStudioAsyncJobManager.listJobsByRun(run.id, ownerUserId)
    const memories = [
      ...aiStudioRepository.listMemoryItems({ ownerUserId, scope: 'user', includeCandidates: true }),
      ...(project.channelId
        ? aiStudioRepository.listMemoryItems({
            ownerUserId,
            scope: 'artist',
            channelId: project.channelId,
            includeCandidates: true,
          })
        : []),
      ...aiStudioRepository.listMemoryItems({
        ownerUserId,
        scope: 'project',
        projectId: project.id,
        includeCandidates: true,
      }),
    ]

    const editorProj = run.editorProjectId
      ? editorRepository.getProject(run.editorProjectId)
      : editorRepository.findByMusicProjectId(project.id)

    let editorSummary: AiStudioIpcWorkspaceSnapshot['editorProject'] = null
    if (editorProj) {
      const versioned = aiStudioRepository.getEditorTimelineWithVersion(editorProj.id)
      const assets = editorRepository.listAssets(editorProj.id)
      const assetsMap = new Map(assets.map((a) => [a.id, { ...a, available: fs.existsSync(a.sourcePath) }]))
      const validation = validateTimelineAgainstMaster({
        timeline: editorProj.timeline,
        assetsById: assetsMap,
        expectedMasterDuration: trackRaw?.duration ?? null,
      })
      editorSummary = {
        id: editorProj.id,
        name: editorProj.name,
        version: versioned?.version ?? 1,
        clipCount: editorProj.timeline.clips.length,
        trackCount: editorProj.timeline.tracks.length,
        updatedAt: editorProj.updatedAt,
        validation,
      }
    }

    return {
      run,
      project: {
        id: project.id,
        name: project.name,
        description: project.description,
        channelId: project.channelId,
        channelName: project.channelName ?? null,
        songLyrics: run.officialLyrics || project.songLyrics,
        projectFolderPath: project.projectFolderPath,
      },
      artistProfile,
      track: trackRaw
        ? {
            id: trackRaw.id,
            name: trackRaw.name,
            originalPath: trackRaw.originalPath,
            previewPath: trackRaw.previewPath,
            duration: trackRaw.duration,
            captions: trackRaw.captions,
            cuts: trackRaw.cuts,
            lowConfidenceCueCount,
          }
        : null,
      concepts,
      researchSources,
      visualBible,
      dependencyGraph: graphRec
        ? {
            graph: graphRec.graph,
            flowProjectId: graphRec.flowProjectId,
            flowProjectTitle: graphRec.flowProjectTitle,
            validation: validateVisualDependencyGraph(graphRec.graph),
          }
        : null,
      storyboardScenes,
      sceneAssets,
      approvals,
      costLedger,
      asyncJobs,
      memories,
      editorProject: editorSummary,
      watchdogLeases: defaultRunpodPilotWatchdog.listLeases(),
      queueStatus: {
        flow_image: { queued: this.queues.flow_image.length, running: this.runningQueues.flow_image },
        flow_video: { queued: this.queues.flow_video.length, running: this.runningQueues.flow_video },
        comfy_lipsync: { queued: this.queues.comfy_lipsync.length, running: this.runningQueues.comfy_lipsync },
      },
    }
  }

  async runMusicAnalysis(runId: string, ownerUserId: string) {
    const run = this.assertRunAccess(runId, ownerUserId)
    aiStudioRepository.updateRunStatus(run.id, {
      status: 'analyzing',
      productionState: 'analyzing',
      lastCheckpointStep: 'music_analysis_running',
    })
    this.emitRunUpdated(run.id, ownerUserId, 'analyzing')

    const analysis = await this.executor.execute(
      'analyze_music_track',
      { projectId: run.projectId, ownerUserId, requestId: `analyze-${run.id}-${Date.now()}` },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )
    if (analysis.status !== 'ok') {
      aiStudioRepository.updateRunStatus(run.id, { productionState: 'failed' })
      this.emitRunUpdated(run.id, ownerUserId, 'failed')
      throw new Error(analysis.error?.message || 'Falha na análise musical.')
    }

    const aligned = await this.executor.execute(
      'align_lyrics',
      {
        projectId: run.projectId,
        officialLyrics: run.officialLyrics || undefined,
        ownerUserId,
        requestId: `align-${run.id}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )

    const cutPlan = await this.executor.execute(
      'preview_cut_plan',
      {
        projectId: run.projectId,
        minCutSec: 5,
        maxCutSec: 14,
        generationMarginSec: 1,
        ownerUserId,
        requestId: `cuts-${run.id}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )

    const nextState: AiStudioProductionState = run.approvedConceptId ? 'planning' : 'concept_review'
    aiStudioRepository.updateRunStatus(run.id, {
      status: run.approvedConceptId ? 'planning' : 'awaiting_approval',
      productionState: nextState,
      lastCheckpointStep: 'music_analysis_completed',
    })
    this.emitRunUpdated(run.id, ownerUserId, nextState)

    return {
      analysis: analysis.data,
      alignment: aligned.data,
      cutPlan: cutPlan.data,
      snapshot: this.getWorkspaceSnapshot(run.id, ownerUserId),
    }
  }

  updateCaptionCue(
    runId: string,
    ownerUserId: string,
    cueIndex: number,
    patch: { start?: number; end?: number; text?: string },
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const tracks = musicRepository.list({ projectId: run.projectId })
    const track = tracks[0]
    if (!track) throw new Error('Faixa musical não encontrada.')
    if (cueIndex < 0 || cueIndex >= track.captions.length) {
      throw new Error(`Índice de legenda inválido (${cueIndex}).`)
    }
    const nextCaptions = track.captions.map((c, idx) =>
      idx === cueIndex
        ? {
            start: typeof patch.start === 'number' && Number.isFinite(patch.start) ? Math.max(0, patch.start) : c.start,
            end: typeof patch.end === 'number' && Number.isFinite(patch.end) ? Math.max(0.05, patch.end) : c.end,
            text: typeof patch.text === 'string' ? patch.text : c.text,
          }
        : c,
    )
    musicRepository.saveCaptions(track.id, nextCaptions, track.captionsLanguage ?? run.language ?? 'pt')
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  exportCaptions(runId: string, ownerUserId: string, format: 'srt' | 'json') {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const track = musicRepository.list({ projectId: run.projectId })[0]
    if (!project || !track) throw new Error('Projeto ou faixa não encontrados.')
    const rootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)

    if (format === 'json') {
      const payload = {
        projectId: project.id,
        trackId: track.id,
        exportedAt: new Date().toISOString(),
        captions: track.captions,
      }
      const artifact = writeAtomicJsonArtifact(rootDir, '02_Legendas', 'legendas-revisadas.json', payload)
      return { format, ...artifact, content: JSON.stringify(payload, null, 2) }
    }

    const srt = track.captions
      .map((c, i) => `${i + 1}\n${formatSrtTime(c.start)} --> ${formatSrtTime(c.end)}\n${c.text.trim()}\n`)
      .join('\n')
    const artifact = writeAtomicTextArtifact(rootDir, '02_Legendas', 'legendas-revisadas.srt', srt)
    return { format, ...artifact, content: srt }
  }

  async approveConcept(runId: string, ownerUserId: string, conceptId: string, humanNote: string) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const res = await this.executor.execute(
      'approve_concept_for_planning',
      {
        projectId: run.projectId,
        runId: run.id,
        conceptId,
        humanAuthorizationNote: humanNote,
        ownerUserId,
        requestId: `approve-concept-${conceptId}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )
    if (res.status !== 'ok') throw new Error(res.error?.message || 'Falha ao aprovar conceito.')
    aiStudioRepository.updateRunStatus(run.id, { productionState: 'reference_review' })
    this.emitRunUpdated(run.id, ownerUserId, 'reference_review')
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  async approveAndLockReference(
    runId: string,
    ownerUserId: string,
    referenceId: string,
    humanNote: string,
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const res = await this.executor.execute(
      'lock_reference',
      {
        projectId: run.projectId,
        runId: run.id,
        referenceId,
        locked: true,
        approveInDependencyGraph: true,
        humanApprovalNote: humanNote,
        ownerUserId,
        requestId: `lock-ref-${referenceId}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )
    if (res.status !== 'ok') throw new Error(res.error?.message || 'Falha ao aprovar/travar referência.')
    this.emitRunUpdated(run.id, ownerUserId)
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  rejectReference(runId: string, ownerUserId: string, referenceId: string, reason: string) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    if (!graphRec || !graphRec.graph.nodes[referenceId]) {
      throw new Error(`Referência "${referenceId}" não encontrada no grafo.`)
    }
    const nowIso = new Date().toISOString()
    const node = graphRec.graph.nodes[referenceId]!
    const nextGraph: VisualDependencyGraphState = {
      ...graphRec.graph,
      nodes: {
        ...graphRec.graph.nodes,
        [referenceId]: {
          ...node,
          status: 'revision_required',
          visuallyApprovedByHuman: false,
          lockedByHuman: false,
          updatedAt: nowIso,
        },
      },
      updatedAt: nowIso,
    }
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId,
      projectId: run.projectId,
      runId: run.id,
      graph: nextGraph,
      flowProjectId: graphRec.flowProjectId,
      flowProjectTitle: graphRec.flowProjectTitle,
    })
    aiStudioRepository.recordDecisionEvent({
      ownerUserId,
      projectId: run.projectId,
      runId: run.id,
      targetKind: 'reference',
      targetId: referenceId,
      decision: 'rejected',
      reason,
    })
    this.emitRunUpdated(run.id, ownerUserId)
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  importManualReference(runId: string, ownerUserId: string, referenceId: string, sourceFilePath: string) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    if (!project || !graphRec || !graphRec.graph.nodes[referenceId]) {
      throw new Error(`Referência "${referenceId}" não encontrada.`)
    }
    const src = path.resolve(sourceFilePath)
    if (!fs.existsSync(src)) throw new Error('Arquivo de imagem não encontrado.')

    const buf = fs.readFileSync(src)
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
    const ext = path.extname(src).toLowerCase() || '.png'
    const node = graphRec.graph.nodes[referenceId]!
    const nextVer = node.currentVersion + 1
    const rootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)
    const dest = resolveSafeProjectPath(
      rootDir,
      path.join('04_Referencias', 'generated', `${referenceId}_manual_v${nextVer}${ext}`),
    )
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(src, dest)
    const rel = toProjectRelativePath(rootDir, dest)
    const reg = flowImagesRegistry.registerImage({
      projectId: project.id,
      localPath: dest,
      name: `${node.label} (Manual v${nextVer})`,
      tagKey: node.bracketTag ? node.bracketTag.replace(/^\[|\]$/g, '') : referenceId,
      type: 'personagem',
      origin: 'project_folder',
      approvalStatus: 'pending',
      reusable: false,
    })

    const nowIso = new Date().toISOString()
    const nextGraph: VisualDependencyGraphState = {
      ...graphRec.graph,
      nodes: {
        ...graphRec.graph.nodes,
        [referenceId]: {
          ...node,
          status: 'generated_pending_human_review',
          currentVersion: nextVer,
          currentLocalPath: dest,
          currentRelativePath: rel,
          currentSha256: sha256,
          currentFileSize: buf.length,
          currentMimeType: ext === '.png' ? 'image/png' : 'image/jpeg',
          flowImageMetaId: reg.id,
          visuallyApprovedByHuman: false,
          lockedByHuman: false,
          updatedAt: nowIso,
          versionHistory: [
            ...node.versionHistory,
            {
              version: nextVer,
              localPath: dest,
              relativePath: rel,
              sha256,
              fileSize: buf.length,
              mimeType: ext === '.png' ? 'image/png' : 'image/jpeg',
              flowImageMetaId: reg.id,
              externalJobId: null,
              flowProjectId: null,
              modelUsed: 'manual_import',
              promptUsed: 'Importação manual do usuário',
              creditsUsed: 0,
              sourceOrigins: [],
              generatedAt: nowIso,
            },
          ],
        },
      },
      updatedAt: nowIso,
    }
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      graph: nextGraph,
      flowProjectId: graphRec.flowProjectId,
      flowProjectTitle: graphRec.flowProjectTitle,
    })
    this.emitRunUpdated(run.id, ownerUserId)
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  async authorizePaidStage(
    runId: string,
    ownerUserId: string,
    input: {
      scope?: 'references_only' | 'paid_generation' | 'full_pipeline'
      maxReferences: number
      maxGeneratedImages: number
      maxFlowCredits: number
      maxVeoVideos?: number
      maxComfyJobs?: number
      maxRunpodUsd?: number
      allowPilotQcDelegation?: boolean
      allowedReferenceIds?: string[]
      allowedTools?: string[]
      humanAuthorizationNote: string
      supersedesApprovalId?: string
    },
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const res = await this.executor.execute(
      'authorize_paid_reference_stage',
      {
        projectId: run.projectId,
        runId: run.id,
        conceptId: run.approvedConceptId ?? undefined,
        scope: input.scope ?? 'paid_generation',
        maxReferences: input.maxReferences,
        maxGeneratedImages: input.maxGeneratedImages,
        maxFlowCredits: input.maxFlowCredits,
        maxVeoVideos: input.maxVeoVideos,
        maxComfyJobs: input.maxComfyJobs,
        maxRunpodUsd: input.maxRunpodUsd ?? 0,
        allowPilotQcDelegation: input.allowPilotQcDelegation ?? false,
        allowedReferenceIds: input.allowedReferenceIds ?? [],
        allowedTools: input.allowedTools ?? ['flow_generate_image', 'flow_generate_broll', 'comfy_generate_lipsync'],
        humanAuthorizationNote: input.humanAuthorizationNote,
        supersedesApprovalId: input.supersedesApprovalId,
        ownerUserId,
        requestId: `auth-${run.id}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )
    if (res.status !== 'ok') throw new Error(res.error?.message || 'Falha ao autorizar etapa paga.')
    this.emitRunUpdated(run.id, ownerUserId, 'generating')
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  async revokeAuthorization(runId: string, ownerUserId: string, approvalId: string, reason: string) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const res = await this.executor.execute(
      'revoke_financial_authorization',
      {
        projectId: run.projectId,
        runId: run.id,
        approvalId,
        reason,
        ownerUserId,
        requestId: `revoke-${approvalId}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )
    if (res.status !== 'ok') throw new Error(res.error?.message || 'Falha ao revogar autorização.')
    this.emitRunUpdated(run.id, ownerUserId)
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  updateScenePrompt(
    runId: string,
    ownerUserId: string,
    sceneNumber: number,
    patch: { flowPrompt?: string; ltxPrompt?: string; veoPrompt?: string },
  ) {
    this.assertRunAccess(runId, ownerUserId)
    const updated = aiStudioRepository.updateStoryboardScenePrompt({
      runId,
      sceneNumber,
      flowPrompt: patch.flowPrompt,
      ltxPrompt: patch.ltxPrompt,
      veoPrompt: patch.veoPrompt,
    })
    if (!updated) throw new Error(`Cena #${sceneNumber} não encontrada.`)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  validateRunPrompts(runId: string, ownerUserId: string) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    const linkedTags = graphRec
      ? Object.values(graphRec.graph.nodes)
          .map((n) => (n.bracketTag ? n.bracketTag.replace(/^\[|\]$/g, '') : null))
          .filter((x): x is string => Boolean(x))
      : []

    const format: Exclude<AiStudioProductionFormat, 'ai_decides'> =
      run.requestedFormat === 'ai_decides' ? 'hybrid' : run.requestedFormat

    const project = projectRepository.get(run.projectId)
    const artistProfile = project?.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
      : null

    const baseResult = validateScenePromptsBatch({
      format,
      linkedTagNames: linkedTags,
      scenes: scenes.map((s) => ({
        sceneNumber: s.sceneNumber,
        sceneKind: s.sceneKind,
        requiresLipSync: s.requiresLipSync,
        performanceMode:
          s.attributes?.performanceMode === 'instrumental_performance' ||
          s.attributes?.performanceMode === 'vocal_lipsync' ||
          s.attributes?.performanceMode === 'broll'
            ? s.attributes.performanceMode
            : undefined,
        observableAction: String(s.attributes?.physicalAction || s.attributes?.observableAction || 'Ação observável descrita'),
        framing: String(s.attributes?.framing || 'Plano médio'),
        cameraMotion: String(s.attributes?.cameraMotion || 'Câmera estável'),
        lyricExcerpt: String(s.attributes?.songExcerpt || s.attributes?.lyricExcerpt || ''),
        flowPrompt: s.flowPrompt,
        ltxPrompt: s.ltxPrompt,
        veoPrompt: s.veoPrompt,
      })),
    })

    // Auditoria obrigatória contra o CharacterSheet permanente do artista (independente do projeto)
    if (artistProfile?.distinctiveMarks?.trim()) {
      for (const s of scenes) {
        if (!s.requiresLipSync || !s.ltxPrompt.trim()) continue
        const audit = auditLtx25CinematicPrompt(s.ltxPrompt, {
          distinctiveMarks: [artistProfile.distinctiveMarks],
          facialIdentityNotes: artistProfile.facialIdentityNotes,
        })
        if (!audit.axes.characterSheetIdentity) {
          baseResult.issues.push({
            sceneNumber: s.sceneNumber,
            target: 'continuity',
            severity: 'warning',
            code: 'ARTIST_CHARACTER_SHEET_MARK_OMITTED',
            message: `Prompt LTX-2.5 da cena #${s.sceneNumber} não referencia explicitamente a marca permanente cadastrada no CharacterSheet de ${artistProfile.stageName}.`,
          })
        }
      }
    }

    return baseResult
  }

  async importManualSceneAsset(
    runId: string,
    ownerUserId: string,
    sceneNumber: number,
    assetRole: 'frame_image' | 'lipsync_video' | 'broll_video',
    sourceFilePath: string,
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const scene = aiStudioRepository
      .listStoryboardScenes(run.id, ownerUserId)
      .find((s) => s.sceneNumber === sceneNumber)
    if (!project || !scene) throw new Error(`Cena #${sceneNumber} não encontrada.`)

    const src = path.resolve(sourceFilePath)
    if (!fs.existsSync(src)) throw new Error('Arquivo selecionado não existe.')
    const rootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)
    const subdir = assetRole === 'frame_image' ? '06_Imagens' : '07_Videos'
    const existing = aiStudioRepository
      .listSceneAssetsByRun(run.id, ownerUserId)
      .filter((a) => a.sceneNumber === sceneNumber && a.assetRole === assetRole)
    const nextVersion = existing.reduce((m, a) => Math.max(m, a.version), 0) + 1
    const ext = path.extname(src).toLowerCase() || (assetRole === 'frame_image' ? '.png' : '.mp4')
    const sceneId = String(scene.attributes?.sceneId || `S${String(sceneNumber).padStart(2, '0')}`)
    const dest = resolveSafeProjectPath(
      rootDir,
      path.join(subdir, `${sceneId}_manual_${assetRole}_v${nextVersion}${ext}`),
    )
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(src, dest)
    const buf = fs.readFileSync(dest)
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
    let width: number | null = null
    let height: number | null = null
    let durationSec: number | null = null
    let fps: number | null = null

    if (assetRole === 'frame_image') {
      const dims = extractBinaryImageDimensions(buf)
      width = dims.width
      height = dims.height
    } else {
      const probe = await probeVideo(dest).catch(() => null)
      width = probe?.width ?? null
      height = probe?.height ?? null
      durationSec = probe?.duration ?? null
      fps = probe?.fps ?? null
    }

    aiStudioRepository.saveSceneAsset({
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      sceneNumber,
      sceneId,
      assetRole,
      version: nextVersion,
      localPath: dest,
      relativePath: toProjectRelativePath(rootDir, dest),
      sha256,
      fileSize: buf.length,
      mimeType: assetRole === 'frame_image' ? 'image/png' : 'video/mp4',
      width,
      height,
      durationSec,
      fps,
      provider: 'manual_import',
      modelUsed: 'manual_import',
      promptUsed: 'Importação manual do usuário',
      creditsUsed: 0,
      usdUsed: 0,
      sourceOrigins: [{ kind: 'manual_import', originalPath: src }],
      approvalStatus: 'pending',
      pilotQcAccepted: false,
      lockedByHuman: false,
    })

    this.emitRunUpdated(run.id, ownerUserId)
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  reviewSceneAsset(
    runId: string,
    ownerUserId: string,
    assetId: string,
    decision: 'approved' | 'rejected' | 'pending',
    lockedByHuman?: boolean,
  ) {
    this.assertRunAccess(runId, ownerUserId)
    const existing = aiStudioRepository.getSceneAsset(assetId)
    if (!existing || existing.ownerUserId !== ownerUserId || existing.runId !== runId) {
      throw new Error('Asset de cena não encontrado para este usuário/execução.')
    }
    aiStudioRepository.updateSceneAssetReview({
      assetId,
      approvalStatus: decision,
      lockedByHuman: decision === 'approved' ? Boolean(lockedByHuman) : false,
    })
    this.emitRunUpdated(runId, ownerUserId)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  enqueueGeneration(
    runId: string,
    ownerUserId: string,
    input: {
      authorizationId: string
      kind: 'reference_image' | 'scene_frame' | 'broll_video' | 'lipsync_video'
      referenceId?: string
      sceneNumber?: number
      sceneId?: string
      prompt?: string
      initialFramePath?: string
      imagePath?: string
      audioPath?: string
      audioDurationSec?: number
      mockMode?: boolean
      modelOverride?: string
      durationSec?: number
      downloadQuality?: 'original' | '1080p' | '4k'
      authorizePaidUpscale?: boolean
      allowPilotQcDelegation?: boolean
      allowTemporaryPodCreation?: boolean
      temporaryPodGpuAllowlist?: string[]
      terminateTemporaryPodOnFinish?: boolean
      useNetworkVolume?: boolean
    },
  ): { queuedTaskId: string; requestId: string; queue: ProviderQueueKind } {
    const run = this.assertRunAccess(runId, ownerUserId)
    const queue: ProviderQueueKind =
      input.kind === 'broll_video'
        ? 'flow_video'
        : input.kind === 'lipsync_video'
          ? 'comfy_lipsync'
          : 'flow_image'

    const toolName =
      input.kind === 'broll_video'
        ? 'flow_generate_broll'
        : input.kind === 'lipsync_video'
          ? 'comfy_generate_lipsync'
          : 'flow_generate_image'

    const requestId = `ui-${input.kind}-${input.referenceId || input.sceneId || input.sceneNumber || 'job'}-${Date.now()}`
    const taskId = crypto.randomUUID()

    const task: QueuedTask = {
      id: taskId,
      runId: run.id,
      ownerUserId,
      queue,
      cancelled: false,
      fn: async () => {
        if (task.cancelled || this.pausedRuns.has(run.id)) return
        aiStudioRepository.updateRunStatus(run.id, {
          status: 'producing',
          productionState: 'generating',
          lastCheckpointStep: `executing_${input.kind}`,
        })
        this.emitJobUpdated(run.id, taskId, 'running', `Executando ${input.kind}`)

        const maxAttempts = 2
        let attempt = 0
        let resolvedImagePath = input.imagePath?.trim() || undefined
        let resolvedAudioPath = input.audioPath?.trim() || undefined
        let resolvedAudioDurationSec = input.audioDurationSec
        let resolvedWorkflowSelection: { preset: 'ltx-2.3' | 'ltx-2.5' } | undefined

        if (input.kind === 'lipsync_video' && input.sceneNumber) {
          const project = projectRepository.get(run.projectId)
          const scene = aiStudioRepository
            .listStoryboardScenes(run.id, ownerUserId)
            .find((s) => s.sceneNumber === input.sceneNumber)
          if (!resolvedImagePath) {
            const latestFrame = aiStudioRepository
              .listSceneAssetsByRun(run.id, ownerUserId)
              .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'frame_image')
              .sort((a, b) => b.version - a.version)[0]
            if (latestFrame?.localPath && fs.existsSync(latestFrame.localPath)) {
              resolvedImagePath = latestFrame.localPath
            }
          }
          if (!resolvedAudioPath && project?.projectFolderPath) {
            const audioDir = path.join(path.resolve(project.projectFolderPath), '01_Audio')
            const pad2 = String(input.sceneNumber).padStart(2, '0')
            const directCand = path.join(audioDir, `${pad2}_scene_${pad2}_gen.wav`)
            if (fs.existsSync(directCand)) {
              resolvedAudioPath = directCand
            } else if (fs.existsSync(audioDir)) {
              const rx = new RegExp(`^0?${input.sceneNumber}[_-].*\\.wav$`, 'i')
              const matched = fs.readdirSync(audioDir).find((f) => rx.test(f))
              if (matched) resolvedAudioPath = path.join(audioDir, matched)
            }
          }
          if (!resolvedAudioDurationSec && scene) {
            const genDur = Number((scene.genEndSec - scene.genStartSec).toFixed(3))
            if (Number.isFinite(genDur) && genDur > 0.2) resolvedAudioDurationSec = genDur
          }
          const presetRaw = (run.lipsyncWorkflowPreset || 'ltx-2.5').toLowerCase()
          resolvedWorkflowSelection = {
            preset: presetRaw.includes('2.3') || presetRaw.includes('23') ? 'ltx-2.3' : 'ltx-2.5',
          }
        }

        while (attempt < maxAttempts) {
          attempt += 1
          const res = await this.executor.execute(
            toolName,
            {
              projectId: run.projectId,
              runId: run.id,
              authorizationId: input.authorizationId,
              requestId,
              ownerUserId,
              referenceId: input.referenceId,
              sceneNumber: input.sceneNumber,
              mockMode: input.mockMode ?? false,
              payload: {
                sceneId: input.sceneId,
                prompt: input.prompt,
                imageModel: input.modelOverride || run.imageModel || undefined,
                videoModel: input.modelOverride || run.brollModel || undefined,
                durationSec: input.durationSec,
                downloadQuality: input.downloadQuality ?? 'original',
                authorizePaidUpscale: input.authorizePaidUpscale === true,
                initialFramePath: input.initialFramePath,
                imagePath: resolvedImagePath,
                audioPath: resolvedAudioPath,
                audioDurationSec: resolvedAudioDurationSec,
                ...(resolvedWorkflowSelection ? { workflowSelection: resolvedWorkflowSelection } : {}),
                allowPilotQcDelegation: input.allowPilotQcDelegation ?? false,
                allowTemporaryPodCreation: input.allowTemporaryPodCreation === true,
                ...(input.temporaryPodGpuAllowlist
                  ? { temporaryPodGpuAllowlist: input.temporaryPodGpuAllowlist }
                  : {}),
                terminateTemporaryPodOnFinish: input.terminateTemporaryPodOnFinish !== false,
                ...(input.useNetworkVolume !== undefined ? { useNetworkVolume: input.useNetworkVolume } : {}),
              },
            },
            { authenticatedUserId: ownerUserId, authVerified: true },
          )

          if (res.status === 'ok' || res.status === 'accepted') {
            this.emitJobUpdated(run.id, res.jobId ?? taskId, 'completed', 'Concluído')
            this.emitRunUpdated(run.id, ownerUserId, 'quality_review')
            return
          }

          const errCode = res.error?.code ?? ''
          const canRetry =
            res.status === 'retryable_error' &&
            errCode === 'FLOW_SESSION_BUSY' &&
            attempt < maxAttempts
          if (!canRetry) {
            this.emitJobUpdated(
              run.id,
              res.jobId ?? taskId,
              'failed',
              res.error?.message || 'Falha na geração',
            )
            this.emitRunUpdated(run.id, ownerUserId)
            return
          }
          await new Promise((r) => setTimeout(r, 2_500))
        }
      },
    }

    this.queues[queue].push(task)
    this.emitJobUpdated(run.id, taskId, 'queued', `Na fila ${queue}`)
    void this.drainQueue(queue)
    return { queuedTaskId: taskId, requestId, queue }
  }

  /**
   * Enfileira um lote multi-cena LTX-2.5 dentro da MESMA sessão de GPU (sem reinstalar ou baixar
   * modelos entre cenas). Revalida aprovação ativa e garante desligamento confirmado ao final.
   */
  enqueueLipsyncBatch(
    runId: string,
    ownerUserId: string,
    input: {
      authorizationId: string
      sceneNumbers: number[]
      allowTemporaryPodCreation?: boolean
      temporaryPodGpuAllowlist?: string[]
      terminateTemporaryPodOnFinish?: boolean
      useNetworkVolume?: boolean
      networkVolumeId?: string
      dataCenterIds?: string[]
    },
  ): { queuedTaskId: string; batchRequestId: string; sceneCount: number; queue: ProviderQueueKind } {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto não encontrado.')
    const approval = aiStudioRepository
      .listApprovalsByRun(run.id, ownerUserId)
      .find((a) => a.id === input.authorizationId)
    if (!approval) throw new Error(`Autorização financeira "${input.authorizationId}" não encontrada.`)
    const appStatus = aiStudioRepository.getApprovalStatus(approval.id)
    if (appStatus !== 'active') {
      throw new Error(`Autorização "${approval.id}" está ${appStatus ?? 'inativa'}.`)
    }
    if (!approval.allowedTools.includes('comfy_generate_lipsync')) {
      throw new Error('Autorização ativa não inclui geração ComfyUI LipSync.')
    }

    const uniqueNums = [...new Set(input.sceneNumbers.filter((n) => Number.isInteger(n) && n > 0))]
    if (uniqueNums.length === 0) {
      throw new Error('Selecione ao menos uma cena vocal para processamento na mesma GPU.')
    }

    const allScenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    const allAssets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
    const audioDir = project.projectFolderPath
      ? path.join(path.resolve(project.projectFolderPath), '01_Audio')
      : null

    const batchRequestId = `ui-lipsync-batch-${Date.now()}`
    const batchScenes = uniqueNums.map((sceneNumber) => {
      const scene = allScenes.find((s) => s.sceneNumber === sceneNumber)
      if (!scene) throw new Error(`Cena #${sceneNumber} não encontrada no storyboard.`)
      const sceneId = String(scene.attributes?.sceneId || `S${String(sceneNumber).padStart(2, '0')}`)
      const latestFrame = allAssets
        .filter((a) => a.sceneNumber === sceneNumber && a.assetRole === 'frame_image' && fs.existsSync(a.localPath))
        .sort((a, b) => b.version - a.version)[0]
      if (!latestFrame) {
        throw new Error(`Cena ${sceneId} (#${sceneNumber}) não possui frame inicial em disco.`)
      }
      let audioPath: string | null = null
      if (audioDir && fs.existsSync(audioDir)) {
        const pad2 = String(sceneNumber).padStart(2, '0')
        const directCand = path.join(audioDir, `${pad2}_scene_${pad2}_gen.wav`)
        if (fs.existsSync(directCand)) {
          audioPath = directCand
        } else {
          const rx = new RegExp(`^0?${sceneNumber}[_-].*\\.wav$`, 'i')
          const matched = fs.readdirSync(audioDir).find((f) => rx.test(f))
          if (matched) audioPath = path.join(audioDir, matched)
        }
      }
      if (!audioPath) {
        throw new Error(`Áudio WAV de geração da cena ${sceneId} (#${sceneNumber}) não encontrado em 01_Audio.`)
      }
      const genDur = Number(Math.max(1, scene.genEndSec - scene.genStartSec).toFixed(3))
      return {
        requestId: `${batchRequestId}-${sceneId}`,
        sceneNumber,
        sceneId,
        prompt: (scene.ltxPrompt || scene.flowPrompt || '').trim(),
        imagePath: latestFrame.localPath,
        audioPath,
        audioDurationSec: genDur,
      }
    })

    const presetRaw = (run.lipsyncWorkflowPreset || 'ltx-2.5').toLowerCase()
    const workflowSelection: { preset: 'ltx-2.5' | 'ltx-2.3' } = {
      preset: presetRaw.includes('2.3') || presetRaw.includes('23') ? 'ltx-2.3' : 'ltx-2.5',
    }
    const taskId = crypto.randomUUID()
    const task: QueuedTask = {
      id: taskId,
      runId: run.id,
      ownerUserId,
      queue: 'comfy_lipsync',
      cancelled: false,
      fn: async () => {
        if (task.cancelled || this.pausedRuns.has(run.id)) return
        aiStudioRepository.updateRunStatus(run.id, {
          status: 'producing',
          productionState: 'generating',
          lastCheckpointStep: `executing_lipsync_batch_${workflowSelection.preset}`,
        })
        this.emitJobUpdated(
          run.id,
          taskId,
          'running',
          `Processando lote de ${batchScenes.length} cenas na mesma GPU (${workflowSelection.preset.toUpperCase()})`,
        )
        const res = await defaultComfyLipsyncService.executeLipsyncBatch({
          batchRequestId,
          ownerUserId,
          projectId: run.projectId,
          runId: run.id,
          approval,
          scenes: batchScenes,
          workflowSelection,
          allowTemporaryPodCreation: input.allowTemporaryPodCreation === true,
          temporaryPodGpuAllowlist: input.temporaryPodGpuAllowlist,
          terminateTemporaryPodOnFinish: input.terminateTemporaryPodOnFinish !== false,
          useNetworkVolume: input.useNetworkVolume,
          networkVolumeId: input.networkVolumeId,
          dataCenterIds: input.dataCenterIds,
        })
        if (res.status === 'ok' || res.completedCount > 0) {
          this.emitJobUpdated(
            run.id,
            taskId,
            res.status === 'ok' ? 'completed' : 'failed',
            `Lote ${workflowSelection.preset.toUpperCase()}: ${res.completedCount}/${res.totalRequested} concluída(s) na mesma sessão GPU`,
          )
          this.emitRunUpdated(run.id, ownerUserId, 'quality_review')
        } else {
          this.emitJobUpdated(
            run.id,
            taskId,
            'failed',
            res.sceneResults[0]?.errorMessage || 'Falha no lote multi-cena ComfyUI.',
          )
          this.emitRunUpdated(run.id, ownerUserId)
        }
      },
    }

    this.queues.comfy_lipsync.push(task)
    this.emitJobUpdated(
      run.id,
      taskId,
      'queued',
      `Lote de ${batchScenes.length} cenas na fila comfy_lipsync (${workflowSelection.preset.toUpperCase()})`,
    )
    void this.drainQueue('comfy_lipsync')
    return { queuedTaskId: taskId, batchRequestId, sceneCount: batchScenes.length, queue: 'comfy_lipsync' }
  }

  async ensurePersistentLtx25Volume(
    runId: string,
    ownerUserId: string,
    input: {
      name?: string
      sizeGb: number
      maxMonthlyUsd: number
      dataCenter?: string
      userAuthorizedExplicitly: true
    },
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const projectRootDir = project?.projectFolderPath ? path.resolve(project.projectFolderPath) : undefined
    return defaultComfyLipsyncService.ensurePersistentLtx25NetworkVolume({
      projectRootDir,
      name: input.name,
      sizeGb: input.sizeGb,
      maxMonthlyUsd: input.maxMonthlyUsd,
      dataCenter: input.dataCenter,
      userAuthorizedExplicitly: input.userAuthorizedExplicitly,
    })
  }

  private async drainQueue(queue: ProviderQueueKind) {
    if (this.runningQueues[queue]) return
    this.runningQueues[queue] = true
    try {
      while (this.queues[queue].length > 0) {
        const nextIdx = this.queues[queue].findIndex((t) => !t.cancelled && !this.pausedRuns.has(t.runId))
        if (nextIdx === -1) break
        const [task] = this.queues[queue].splice(nextIdx, 1)
        if (!task) break
        try {
          await task.fn()
        } catch (err) {
          this.emitJobUpdated(
            task.runId,
            task.id,
            'failed',
            err instanceof Error ? err.message : String(err),
          )
        }
      }
    } finally {
      this.runningQueues[queue] = false
    }
  }

  pauseRun(runId: string, ownerUserId: string) {
    this.assertRunAccess(runId, ownerUserId)
    this.pausedRuns.add(runId)
    aiStudioRepository.updateRunStatus(runId, { productionState: 'paused', lastCheckpointStep: 'paused_by_user' })
    this.emitRunUpdated(runId, ownerUserId, 'paused')
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  resumeRun(runId: string, ownerUserId: string) {
    this.assertRunAccess(runId, ownerUserId)
    this.pausedRuns.delete(runId)
    aiStudioRepository.updateRunStatus(runId, { productionState: 'generating', lastCheckpointStep: 'resumed_by_user' })
    this.emitRunUpdated(runId, ownerUserId, 'generating')
    for (const q of ['flow_image', 'flow_video', 'comfy_lipsync'] as ProviderQueueKind[]) {
      void this.drainQueue(q)
    }
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  cancelPendingJobs(runId: string, ownerUserId: string) {
    this.assertRunAccess(runId, ownerUserId)
    let cancelledCount = 0
    for (const q of ['flow_image', 'flow_video', 'comfy_lipsync'] as ProviderQueueKind[]) {
      for (const task of this.queues[q]) {
        if (task.runId === runId && !task.cancelled) {
          task.cancelled = true
          cancelledCount += 1
        }
      }
      this.queues[q] = this.queues[q].filter((t) => !t.cancelled)
    }
    this.emitRunUpdated(runId, ownerUserId)
    return { cancelledCount, snapshot: this.getWorkspaceSnapshot(runId, ownerUserId) }
  }

  async reconcileExternalJob(
    runId: string,
    ownerUserId: string,
    input: {
      targetRequestId: string
      providerOutcome: 'completed_and_billed' | 'never_received_by_provider'
      actualCredits?: number
      actualUsd?: number
      providerJobId?: string
      reconciliationNote?: string
    },
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const res = await this.executor.execute(
      'reconcile_external_job',
      {
        projectId: run.projectId,
        runId: run.id,
        targetRequestId: input.targetRequestId,
        providerOutcome: input.providerOutcome,
        actualCredits: input.actualCredits,
        actualUsd: input.actualUsd,
        providerJobId: input.providerJobId,
        reconciliationNote: input.reconciliationNote,
        ownerUserId,
        requestId: `reconcile-${input.targetRequestId}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )
    if (res.status !== 'ok') throw new Error(res.error?.message || 'Falha na reconciliação.')
    this.emitRunUpdated(run.id, ownerUserId)
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  updateRunSettings(
    runId: string,
    ownerUserId: string,
    patch: {
      lipsyncWorkflowPreset?: string | null
      imageModel?: string | null
      brollModel?: string | null
      autonomyLevel?: AiStudioAutonomyLevel
    },
  ) {
    this.assertRunAccess(runId, ownerUserId)
    aiStudioRepository.updateRunStatus(runId, {
      lipsyncWorkflowPreset: patch.lipsyncWorkflowPreset ?? undefined,
      imageModel: patch.imageModel ?? undefined,
      brollModel: patch.brollModel ?? undefined,
    })
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  async reviewMemory(
    runId: string,
    ownerUserId: string,
    memoryId: string,
    decision: 'confirmed' | 'dismissed' | 'deleted',
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const res = await this.executor.execute(
      'review_memory_item',
      {
        memoryId,
        decision,
        projectId: run.projectId,
        runId: run.id,
        ownerUserId,
        requestId: `mem-${memoryId}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )
    if (res.status !== 'ok') throw new Error(res.error?.message || 'Falha ao revisar memória.')
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  assembleNativeTimeline(
    runId: string,
    ownerUserId: string,
    opts: {
      isolatedRevision?: boolean
      revisionName?: string
      windowStartSec?: number
      windowEndSec?: number
    } = {},
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const track = musicRepository.list({ projectId: run.projectId })[0]
    if (!project || !track) throw new Error('Projeto ou faixa master não encontrados.')

    const masterInfo = inspectTrackMasterFirst({
      originalPath: track.originalPath,
      previewPath: track.previewPath,
      dbDurationSec: track.duration,
    })
    const masterDurationSec = masterInfo.masterDurationSec
    const winStart = Math.max(0, opts.windowStartSec ?? 0)
    const winEnd = Math.min(masterDurationSec, opts.windowEndSec ?? masterDurationSec)
    const isWindowed = winStart > 0.01 || winEnd < masterDurationSec - 0.01

    const existingEditor =
      !opts.isolatedRevision && run.editorProjectId
        ? editorRepository.getProject(run.editorProjectId)
        : !opts.isolatedRevision
          ? editorRepository.findByMusicProjectId(project.id)
          : null

    const editorProject =
      existingEditor ??
      editorRepository.createProject({
        name:
          opts.revisionName?.trim() ||
          `${project.name} · ${isWindowed ? `Miniclipe Piloto (${winStart.toFixed(1)}s–${winEnd.toFixed(1)}s)` : 'AI Studio Revisão'}`,
        aspect: run.aspectRatio === '9:16' ? '9:16' : '16:9',
        channelId: project.channelId,
        musicProjectId: opts.isolatedRevision ? null : project.id,
        musicTrackId: track.id,
      })

    const scenes = aiStudioRepository
      .listStoryboardScenes(run.id, ownerUserId)
      .filter((s) => s.editEndSec > winStart + 0.01 && s.editStartSec < winEnd - 0.01)
    const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)

    const rootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)

    const existingEdAssets = editorRepository.listAssets(editorProject.id)
    const findOrAddAsset = (a: {
      name: string
      kind: 'audio' | 'video' | 'image'
      sourcePath: string
      duration: number
      width: number
      height: number
      fps: number
      hasAudio: boolean
      origin: 'file' | 'lipsync'
    }) => {
      const match = existingEdAssets.find(
        (x) => path.resolve(x.sourcePath).toLowerCase() === path.resolve(a.sourcePath).toLowerCase(),
      )
      if (match) return match
      const created = editorRepository.createAsset({
        projectId: editorProject.id,
        ...a,
      })
      existingEdAssets.push(created)
      return created
    }

    const masterAsset = findOrAddAsset({
      name: path.basename(track.originalPath),
      kind: 'audio',
      sourcePath: track.originalPath,
      duration: masterDurationSec,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
      origin: 'file',
    })

    const titlesTrack = makeTrack('text', 'Títulos & Créditos')
    const captionsTrack = makeTrack('text', 'Legendas Sincronizadas')
    const colorTrack = makeTrack('effect', 'Color Grading Base')
    const brollTrack = makeTrack('video', 'B-roll Veo (Mudo)')
    brollTrack.muted = true
    const vocalTrack = makeTrack('video', 'Cenas Principais / LipSync (Mudo)')
    vocalTrack.muted = true
    const masterAudioTrack = makeTrack('audio', 'Master WAV Original (Travada)')
    masterAudioTrack.locked = true

    const clips: EditorClip[] = []
    const windowDuration = Number((winEnd - winStart).toFixed(3))

    const baseClipFields = {
      fit: 'cover' as const,
      scale: 1,
      opacity: 1,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      effectId: null,
      text: null,
    }

    clips.push({
      id: createEditorId(),
      trackId: masterAudioTrack.id,
      assetId: masterAsset.id,
      role: 'media',
      start: 0,
      inPoint: winStart,
      outPoint: Number((winStart + windowDuration).toFixed(3)),
      sourceDuration: masterDurationSec,
      volume: 1,
      muted: false,
      locked: true,
      fadeIn: 0,
      fadeOut: 0,
      ...baseClipFields,
    })

    const placementSummary: Array<{
      sceneId: string
      sceneNumber: number
      sceneKind: string
      placementType: 'real_lipsync_video' | 'real_broll_video' | 'real_frame_image' | 'placeholder_pending'
      localPath: string | null
      editStartSec: number
      editEndSec: number
      syncOffsetSec: number
    }> = []

    let realClipsCount = 0
    let placeholderClipsCount = 0

    for (const s of scenes) {
      const sceneId = String(s.attributes?.sceneId || `S${String(s.sceneNumber).padStart(2, '0')}`)
      const sceneAssetsForScene = assets
        .filter((a) => a.sceneNumber === s.sceneNumber && fs.existsSync(a.localPath))
        .sort((a, b) => b.version - a.version)

      const lipsyncVid = sceneAssetsForScene.find((a) => a.assetRole === 'lipsync_video')
      const brollVid = sceneAssetsForScene.find((a) => a.assetRole === 'broll_video')
      const frameImg = sceneAssetsForScene.find((a) => a.assetRole === 'frame_image')

      const clipStartAbs = Math.max(winStart, s.editStartSec)
      const clipEndAbs = Math.min(winEnd, s.editEndSec)
      const relStart = Number((clipStartAbs - winStart).toFixed(3))
      const clipDuration = Number(Math.max(0.2, clipEndAbs - clipStartAbs).toFixed(3))

      const isBrollOverlay = s.sceneKind === 'broll'
      const targetTrackId = isBrollOverlay ? brollTrack.id : vocalTrack.id

      const chosenVideo = isBrollOverlay ? brollVid : lipsyncVid ?? brollVid
      if (chosenVideo) {
        const srcDur = chosenVideo.durationSec ?? clipDuration
        const edAsset = findOrAddAsset({
          name: `${sceneId} (${chosenVideo.assetRole} v${chosenVideo.version})`,
          kind: 'video',
          sourcePath: chosenVideo.localPath,
          duration: srcDur,
          width: chosenVideo.width ?? 1280,
          height: chosenVideo.height ?? 720,
          fps: chosenVideo.fps ?? 24,
          hasAudio: false,
          origin: chosenVideo.assetRole === 'lipsync_video' ? 'lipsync' : 'file',
        })
        const inPoint = Math.max(
          0,
          chosenVideo.assetRole === 'lipsync_video'
            ? Number((s.syncOffsetSec + (clipStartAbs - s.editStartSec)).toFixed(3))
            : 0,
        )
        clips.push({
          id: createEditorId(),
          trackId: targetTrackId,
          assetId: edAsset.id,
          role: 'media',
          start: relStart,
          inPoint,
          outPoint: Number((inPoint + clipDuration).toFixed(3)),
          sourceDuration: srcDur,
          volume: 0,
          muted: true,
          locked: false,
          fadeIn: isBrollOverlay ? 0.35 : 0,
          fadeOut: isBrollOverlay ? 0.35 : 0,
          ...baseClipFields,
        })
        realClipsCount += 1
        placementSummary.push({
          sceneId,
          sceneNumber: s.sceneNumber,
          sceneKind: s.sceneKind,
          placementType:
            chosenVideo.assetRole === 'lipsync_video' ? 'real_lipsync_video' : 'real_broll_video',
          localPath: chosenVideo.localPath,
          editStartSec: s.editStartSec,
          editEndSec: s.editEndSec,
          syncOffsetSec: s.syncOffsetSec,
        })
      } else if (frameImg) {
        const edAsset = findOrAddAsset({
          name: `${sceneId} (Frame Real v${frameImg.version})`,
          kind: 'image',
          sourcePath: frameImg.localPath,
          duration: clipDuration,
          width: frameImg.width ?? 1280,
          height: frameImg.height ?? 720,
          fps: 24,
          hasAudio: false,
          origin: 'file',
        })
        clips.push({
          id: createEditorId(),
          trackId: targetTrackId,
          assetId: edAsset.id,
          role: 'media',
          start: relStart,
          inPoint: 0,
          outPoint: clipDuration,
          sourceDuration: null,
          volume: 0,
          muted: true,
          locked: false,
          fadeIn: isBrollOverlay ? 0.35 : 0,
          fadeOut: isBrollOverlay ? 0.35 : 0,
          ...baseClipFields,
        })
        realClipsCount += 1
        placementSummary.push({
          sceneId,
          sceneNumber: s.sceneNumber,
          sceneKind: s.sceneKind,
          placementType: 'real_frame_image',
          localPath: frameImg.localPath,
          editStartSec: s.editStartSec,
          editEndSec: s.editEndSec,
          syncOffsetSec: s.syncOffsetSec,
        })
      } else {
        placeholderClipsCount += 1
        placementSummary.push({
          sceneId,
          sceneNumber: s.sceneNumber,
          sceneKind: s.sceneKind,
          placementType: 'placeholder_pending',
          localPath: null,
          editStartSec: s.editStartSec,
          editEndSec: s.editEndSec,
          syncOffsetSec: s.syncOffsetSec,
        })
      }
    }

    for (const cap of track.captions) {
      if (cap.end <= winStart + 0.05 || cap.start >= winEnd - 0.05) continue
      const relStart = Number(Math.max(0, cap.start - winStart).toFixed(3))
      const relEnd = Number(Math.min(windowDuration, cap.end - winStart).toFixed(3))
      const dur = Number((relEnd - relStart).toFixed(3))
      if (dur < 0.15) continue
      clips.push({
        id: createEditorId(),
        trackId: captionsTrack.id,
        assetId: '',
        role: 'text',
        start: relStart,
        inPoint: 0,
        outPoint: dur,
        sourceDuration: null,
        volume: 0,
        muted: true,
        locked: false,
        fadeIn: 0.1,
        fadeOut: 0.1,
        ...baseClipFields,
        text: {
          templateId: 'subtitle_clean',
          title: cap.text,
          subtitle: '',
          motionId: null,
          xPercent: 50,
          yPercent: 88,
          align: 'center',
          titleStyle: { color: '#F5F2EB', fontSizePercent: 4.5 },
          subtitleStyle: null,
          showPlate: true,
        },
      })
    }

    const titleDur = Math.min(4.2, windowDuration)
    clips.push({
      id: createEditorId(),
      trackId: titlesTrack.id,
      assetId: '',
      role: 'text',
      start: 0.4,
      inPoint: 0,
      outPoint: titleDur,
      sourceDuration: null,
      volume: 0,
      muted: true,
      locked: false,
      fadeIn: 0.5,
      fadeOut: 0.6,
      ...baseClipFields,
      text: {
        templateId: 'title_editorial',
        title: project.name,
        subtitle: project.channelName || '',
        motionId: null,
        xPercent: 50,
        yPercent: 16,
        align: 'center',
        titleStyle: { color: '#F4EFE6', fontSizePercent: 5.5 },
        subtitleStyle: null,
        showPlate: false,
      },
    })

    const timeline: EditorTimeline = {
      aspect: run.aspectRatio === '9:16' ? '9:16' : '16:9',
      fps: 24,
      tracks: [titlesTrack, captionsTrack, colorTrack, brollTrack, vocalTrack, masterAudioTrack],
      clips,
      watermarks: [],
    }

    const versionedBefore = aiStudioRepository.getEditorTimelineWithVersion(editorProject.id)!
    const committed = aiStudioRepository.commitEditorTimelineOptimistic({
      editorProjectId: editorProject.id,
      expectedVersion: versionedBefore.version,
      nextTimeline: timeline,
    })
    if (!committed.ok) {
      throw new Error('Conflito de versão ao gravar timeline no editor nativo.')
    }

    aiStudioRepository.updateRunStatus(run.id, {
      editorProjectId: editorProject.id,
      productionState: 'ready_for_review',
      lastCheckpointStep: 'timeline_assembled_in_native_editor',
    })

    const allEdAssets = editorRepository.listAssets(editorProject.id)
    const assetsMap = new Map(allEdAssets.map((a) => [a.id, { ...a, available: fs.existsSync(a.sourcePath) }]))
    const validation = validateTimelineAgainstMaster({
      timeline,
      assetsById: assetsMap,
      expectedMasterDuration: windowDuration,
    })

    const manifest = writeAtomicJsonArtifact(
      rootDir,
      '08_Editor',
      isWindowed ? 'MINICLIPE_TIMELINE_REVISION.json' : 'TIMELINE_ASSEMBLY_REVISION.json',
      {
        editorProjectId: editorProject.id,
        timelineVersion: committed.newVersion,
        isIsolatedRevision: Boolean(opts.isolatedRevision),
        windowStartSec: winStart,
        windowEndSec: winEnd,
        windowDurationSec: windowDuration,
        realClipsCount,
        placeholderClipsCount,
        placements: placementSummary,
        validation,
        assembledAt: new Date().toISOString(),
      },
    )

    this.emitRunUpdated(run.id, ownerUserId, 'ready_for_review')
    return {
      editorProjectId: editorProject.id,
      timelineVersion: committed.newVersion,
      windowStartSec: winStart,
      windowEndSec: winEnd,
      realClipsCount,
      placeholderClipsCount,
      placements: placementSummary,
      validation,
      manifestRelativePath: manifest.relativePath,
      snapshot: this.getWorkspaceSnapshot(run.id, ownerUserId),
    }
  }

  async exportLocalPreview(
    runId: string,
    ownerUserId: string,
    opts: {
      exportKind: 'preview_experimental' | 'final_approved'
      windowStartSec?: number
      windowEndSec?: number
      outputFileName?: string
      width?: number
      height?: number
    },
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const track = musicRepository.list({ projectId: run.projectId })[0]
    if (!project || !track) throw new Error('Projeto ou faixa master não encontrados.')

    const masterInfo = inspectTrackMasterFirst({
      originalPath: track.originalPath,
      previewPath: track.previewPath,
      dbDurationSec: track.duration,
    })
    const winStart = Math.max(0, opts.windowStartSec ?? 0)
    const winEnd = Math.min(
      masterInfo.masterDurationSec,
      opts.windowEndSec ?? Math.min(masterInfo.masterDurationSec, winStart + 45),
    )
    const totalDuration = Number(Math.max(1, winEnd - winStart).toFixed(3))

    const scenes = aiStudioRepository
      .listStoryboardScenes(run.id, ownerUserId)
      .filter((s) => s.editEndSec > winStart + 0.01 && s.editStartSec < winEnd - 0.01)
      .sort((a, b) => a.editStartSec - b.editStartSec)

    const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)

    if (opts.exportKind === 'final_approved') {
      const unapprovedRefs = graphRec
        ? Object.values(graphRec.graph.nodes).filter(
            (n) =>
              n.status !== 'permanent_registered' &&
              (!n.visuallyApprovedByHuman || !n.lockedByHuman),
          )
        : []
      const unapprovedAssets = assets.filter((a) => a.approvalStatus !== 'approved')
      const missingVideoScenes = scenes.filter(
        (s) =>
          !assets.some(
            (a) =>
              a.sceneNumber === s.sceneNumber &&
              (a.assetRole === 'lipsync_video' || a.assetRole === 'broll_video') &&
              a.approvalStatus === 'approved' &&
              fs.existsSync(a.localPath),
          ),
      )
      if (unapprovedRefs.length > 0 || unapprovedAssets.length > 0 || missingVideoScenes.length > 0) {
        throw new Error(
          `Exportação final aprovada bloqueada: ${missingVideoScenes.length} cena(s) sem vídeo aprovado, ${unapprovedRefs.length} referência(s) sem aprovação visual humana definitiva e ${unapprovedAssets.length} ativo(s) pendentes. Use "Exportar preview local".`,
        )
      }
    }

    const rootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)
    ensureAiStudioProjectLayout(rootDir)

    const width = opts.width ?? (run.aspectRatio === '9:16' ? 720 : 1280)
    const height = opts.height ?? (run.aspectRatio === '9:16' ? 1280 : 720)
    const tmpDir = resolveSafeProjectPath(rootDir, path.join('09_Exportacao', '_render_tmp'))
    fs.mkdirSync(tmpDir, { recursive: true })

    const baseScenes = scenes.filter((s) => s.sceneKind !== 'broll')
    const brollScenes = scenes.filter((s) => s.sceneKind === 'broll')

    interface LinearSegment {
      startAbs: number
      endAbs: number
      duration: number
      sceneNumber: number | null
      sceneId: string
      kind: 'lipsync_video' | 'broll_video' | 'frame_image' | 'placeholder'
      mediaPath: string | null
      inPoint: number
    }

    const linearBase: LinearSegment[] = []
    let cursor = winStart
    for (const s of baseScenes) {
      const sStart = Math.max(winStart, s.editStartSec)
      const sEnd = Math.min(winEnd, s.editEndSec)
      if (sEnd <= cursor + 0.02) continue
      if (sStart > cursor + 0.05) {
        linearBase.push({
          startAbs: cursor,
          endAbs: sStart,
          duration: Number((sStart - cursor).toFixed(3)),
          sceneNumber: null,
          sceneId: 'GAP',
          kind: 'placeholder',
          mediaPath: null,
          inPoint: 0,
        })
      }
      const segStart = Math.max(cursor, sStart)
      const sceneAssetsForScene = assets
        .filter((a) => a.sceneNumber === s.sceneNumber && fs.existsSync(a.localPath))
        .sort((a, b) => b.version - a.version)
      const lipsyncVid = sceneAssetsForScene.find((a) => a.assetRole === 'lipsync_video')
      const brollVid = sceneAssetsForScene.find((a) => a.assetRole === 'broll_video')
      const frameImg = sceneAssetsForScene.find((a) => a.assetRole === 'frame_image')
      const sceneId = String(s.attributes?.sceneId || `S${String(s.sceneNumber).padStart(2, '0')}`)

      if (lipsyncVid) {
        linearBase.push({
          startAbs: segStart,
          endAbs: sEnd,
          duration: Number((sEnd - segStart).toFixed(3)),
          sceneNumber: s.sceneNumber,
          sceneId,
          kind: 'lipsync_video',
          mediaPath: lipsyncVid.localPath,
          inPoint: Math.max(0, s.syncOffsetSec + (segStart - s.editStartSec)),
        })
      } else if (brollVid) {
        linearBase.push({
          startAbs: segStart,
          endAbs: sEnd,
          duration: Number((sEnd - segStart).toFixed(3)),
          sceneNumber: s.sceneNumber,
          sceneId,
          kind: 'broll_video',
          mediaPath: brollVid.localPath,
          inPoint: 0,
        })
      } else if (frameImg) {
        linearBase.push({
          startAbs: segStart,
          endAbs: sEnd,
          duration: Number((sEnd - segStart).toFixed(3)),
          sceneNumber: s.sceneNumber,
          sceneId,
          kind: 'frame_image',
          mediaPath: frameImg.localPath,
          inPoint: 0,
        })
      } else {
        linearBase.push({
          startAbs: segStart,
          endAbs: sEnd,
          duration: Number((sEnd - segStart).toFixed(3)),
          sceneNumber: s.sceneNumber,
          sceneId,
          kind: 'placeholder',
          mediaPath: null,
          inPoint: 0,
        })
      }
      cursor = sEnd
    }
    if (cursor < winEnd - 0.05) {
      linearBase.push({
        startAbs: cursor,
        endAbs: winEnd,
        duration: Number((winEnd - cursor).toFixed(3)),
        sceneNumber: null,
        sceneId: 'TAIL',
        kind: 'placeholder',
        mediaPath: null,
        inPoint: 0,
      })
    }

    let segments = [...linearBase]
    for (const br of brollScenes) {
      const brAssets = assets
        .filter((a) => a.sceneNumber === br.sceneNumber && fs.existsSync(a.localPath))
        .sort((a, b) => b.version - a.version)
      const brVid = brAssets.find((a) => a.assetRole === 'broll_video')
      const brFrame = brAssets.find((a) => a.assetRole === 'frame_image')
      if (!brVid && !brFrame) continue
      const brStart = Math.max(winStart, br.editStartSec)
      const brEnd = Math.min(winEnd, br.editEndSec)
      if (brEnd - brStart < 0.5) continue
      const brSceneId = String(br.attributes?.sceneId || `B${br.sceneNumber}`)
      const nextSegs: LinearSegment[] = []
      let inserted = false
      for (const seg of segments) {
        if (seg.endAbs <= brStart || seg.startAbs >= brEnd) {
          nextSegs.push(seg)
          continue
        }
        if (seg.startAbs < brStart) {
          nextSegs.push({
            ...seg,
            endAbs: brStart,
            duration: Number((brStart - seg.startAbs).toFixed(3)),
          })
        }
        if (!inserted) {
          nextSegs.push({
            startAbs: brStart,
            endAbs: brEnd,
            duration: Number((brEnd - brStart).toFixed(3)),
            sceneNumber: br.sceneNumber,
            sceneId: brSceneId,
            kind: brVid ? 'broll_video' : 'frame_image',
            mediaPath: (brVid ?? brFrame)!.localPath,
            inPoint: 0,
          })
          inserted = true
        }
        if (seg.endAbs > brEnd) {
          const offset = brEnd - seg.startAbs
          nextSegs.push({
            ...seg,
            startAbs: brEnd,
            duration: Number((seg.endAbs - brEnd).toFixed(3)),
            inPoint: seg.kind === 'lipsync_video' ? Number((seg.inPoint + offset).toFixed(3)) : seg.inPoint,
          })
        }
      }
      segments = nextSegs
    }

    const partPaths: string[] = []
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!
      const partPath = path.join(tmpDir, `seg_${String(i).padStart(2, '0')}_${seg.sceneId}.mp4`)
      const scaleFilter = `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},fps=24,format=yuv420p`
      let args: string[]

      if ((seg.kind === 'lipsync_video' || seg.kind === 'broll_video') && seg.mediaPath) {
        args = [
          '-y',
          '-ss',
          seg.inPoint.toFixed(3),
          '-stream_loop',
          '-1',
          '-i',
          seg.mediaPath,
          '-t',
          seg.duration.toFixed(3),
          '-an',
          '-vf',
          scaleFilter,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '20',
          '-pix_fmt',
          'yuv420p',
          partPath,
        ]
      } else if (seg.kind === 'frame_image' && seg.mediaPath) {
        const totalFrames = Math.max(1, Math.round(seg.duration * 24))
        const kenBurns = `scale=${Math.round(width * 1.06)}:${Math.round(height * 1.06)}:force_original_aspect_ratio=increase,crop=${Math.round(width * 1.06)}:${Math.round(height * 1.06)},zoompan=z='min(zoom+0.0005,1.06)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${totalFrames}:s=${width}x${height}:fps=24,format=yuv420p`
        args = [
          '-y',
          '-loop',
          '1',
          '-i',
          seg.mediaPath,
          '-t',
          seg.duration.toFixed(3),
          '-an',
          '-vf',
          kenBurns,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '20',
          '-pix_fmt',
          'yuv420p',
          partPath,
        ]
      } else {
        args = [
          '-y',
          '-f',
          'lavfi',
          '-i',
          `color=c=0x101419:s=${width}x${height}:r=24:d=${seg.duration.toFixed(3)}`,
          '-an',
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '22',
          '-pix_fmt',
          'yuv420p',
          partPath,
        ]
      }

      const res = await runFfmpegResult(args, { timeoutMs: 180_000 })
      if (res.code !== 0) {
        throw new Error(`FFmpeg falhou no segmento ${seg.sceneId}: ${res.stderr.slice(-300)}`)
      }
      partPaths.push(partPath)
    }

    const concatListPath = path.join(tmpDir, 'concat.txt')
    fs.writeFileSync(
      concatListPath,
      partPaths.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n') + '\n',
      'utf8',
    )

    const outName =
      opts.outputFileName?.trim() ||
      (opts.exportKind === 'final_approved'
        ? `clipe_final_${Date.now()}.mp4`
        : `pilot_miniclip_preview_v1.mp4`)
    const finalPath = resolveSafeProjectPath(rootDir, path.join('09_Exportacao', outName))

    const muxRes = await runFfmpegResult(
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatListPath,
        '-ss',
        winStart.toFixed(3),
        '-t',
        totalDuration.toFixed(3),
        '-i',
        track.originalPath,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0',
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '256k',
        '-shortest',
        '-movflags',
        '+faststart',
        finalPath,
      ],
      { timeoutMs: 240_000 },
    )
    if (muxRes.code !== 0 || !fs.existsSync(finalPath)) {
      throw new Error(`FFmpeg falhou ao montar MP4 final: ${muxRes.stderr.slice(-400)}`)
    }

    const probe = await probeVideo(finalPath)
    const buf = fs.readFileSync(finalPath)
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')

    const report = writeAtomicJsonArtifact(rootDir, '09_Exportacao', `${path.basename(outName, '.mp4')}-meta.json`, {
      exportKind: opts.exportKind,
      outputPath: finalPath,
      relativePath: toProjectRelativePath(rootDir, finalPath),
      sha256,
      fileSize: buf.length,
      probe,
      windowStartSec: winStart,
      windowEndSec: winEnd,
      expectedDurationSec: totalDuration,
      segments,
      exportedAt: new Date().toISOString(),
    })

    aiStudioRepository.updateRunStatus(run.id, {
      productionState: opts.exportKind === 'final_approved' ? 'exported' : 'ready_for_review',
      lastCheckpointStep:
        opts.exportKind === 'final_approved' ? 'final_exported' : 'preview_exported',
    })
    this.emitRunUpdated(run.id, ownerUserId)

    return {
      exportKind: opts.exportKind,
      outputPath: finalPath,
      relativePath: toProjectRelativePath(rootDir, finalPath),
      sha256,
      fileSize: buf.length,
      probe,
      segments,
      metaRelativePath: report.relativePath,
    }
  }

  async checkProvidersHealth(): Promise<AiStudioIpcProvidersHealth> {
    const flowHealth: AiStudioIpcProvidersHealth['flowPilot'] = {
      healthy: false,
      httpUrl: DEFAULT_FLOWPILOT_HTTP_URL,
      compatRevision: null,
      flowBalanceCredits: null,
      imageModels: [],
      videoModels: [],
    }
    try {
      const store = getDefaultFlowCompatStore()
      flowHealth.compatRevision = store.getActiveRevision()
    } catch {
      /* ignore */
    }
    try {
      const provider = new FlowPilotHttpProvider(() => ({
        httpUrl: DEFAULT_FLOWPILOT_HTTP_URL,
        authToken: resolveFlowPilotToken().token,
        timeoutMs: 8_000,
      }))
      const h = await provider.getHealth()
      flowHealth.healthy = h.ok
      if (h.ok) {
        const caps = await provider.capabilities({ forceRefresh: false, probeMode: 'quick' })
        flowHealth.imageModels = caps.image.models.map((m) => ({ id: m.id, credits: m.credits }))
        flowHealth.videoModels = (
          caps.imageToVideo.models.length > 0 ? caps.imageToVideo.models : caps.directVideo.models
        ).map((m) => ({ id: m.id, credits: m.credits, durations: m.durations ?? [] }))
        const creds = await provider.getCredits(false)
        flowHealth.flowBalanceCredits = creds?.flowBalance?.credits ?? null
      }
    } catch (err) {
      flowHealth.error = err instanceof Error ? err.message : String(err)
    }

    const knownAutomatedPodIds = aiStudioRepository.listAutomatedRunpodPodIds()
    const [comfyHealth, billingSnapshot, ltx25VolumePlan, hfLtx25Access] = await Promise.all([
      defaultComfyLipsyncService.preflightRunpodAndComfy({ targetPreset: 'ltx-2.5' }).catch((err) => ({
        runpodApiKeyAvailable: false,
        comfyDirectUrlAvailable: false,
        pod: null,
        comfyReachable: false,
        error: err instanceof Error ? err.message : String(err),
      })),
      defaultComfyLipsyncService
        .getRunpodBillingSnapshot({
          lastN: 48,
          bucketSize: 'hour',
          automatedPodIds: knownAutomatedPodIds,
        })
        .then((b) => ({
          available: b.available,
          totalsByPod: b.totalsByPod,
          grandTotalUsd: b.grandTotalUsd,
          aiStudioAutomatedTotalUsd: b.aiStudioAutomatedTotalUsd,
          manualPodsTotalUsd: b.manualPodsTotalUsd,
          podsClassification: b.podsClassification,
          error: b.error,
        }))
        .catch(() => undefined),
      defaultComfyLipsyncService.getRunpodDatacenterPlanSnapshot().catch(() => undefined),
      diagnoseHuggingFaceLtx25Access(sqliteComfyStore.getHfTokenSafe()).catch(() => undefined),
    ])

    return {
      checkedAt: new Date().toISOString(),
      flowPilot: flowHealth,
      runpodComfy: {
        runpodApiKeyAvailable: comfyHealth.runpodApiKeyAvailable,
        comfyDirectUrlAvailable: comfyHealth.comfyDirectUrlAvailable,
        pod: comfyHealth.pod,
        watchdogLeases: defaultRunpodPilotWatchdog.listLeases(),
        billingSnapshot,
        ltx25VolumePlan,
        hfLtx25Access,
        error: comfyHealth.error,
      },
      antigravity: {
        available: true,
        note: 'Integração MCP local ativa (Atlas AI Studio Tools).',
      },
    }
  }
}

export const defaultAiStudioOrchestrator = new AiStudioProductionOrchestrator()
