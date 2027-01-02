import { logger } from '../logging/logger'
import { buildVideoWatermark } from '../editor/videoWatermark'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ZodError } from 'zod'
import {
  ATLAS_MCP_TOOL_DESCRIPTORS,
  AlignLyricsInputSchema,
  AnalyzeMusicTrackInputSchema,
  ApproveConceptForPlanningInputSchema,
  AuthorizePaidReferenceStageInputSchema,
  CheckCreativeOriginalityInputSchema,
  CreateAudioCutsInputSchema,
  GetArtistHistoryInputSchema,
  GetArtistReferencesInputSchema,
  GetProjectInputSchema,
  GetVisualDependencyGraphInputSchema,
  InitVisualDependencyGraphInputSchema,
  ListArtistsInputSchema,
  ListMemoryItemsInputSchema,
  LockReferenceInputSchema,
  PaidGenerationGateInputSchema,
  PrepareEditorPlaceholderTimelineInputSchema,
  PreviewCutPlanInputSchema,
  ReconcileExternalJobInputSchema,
  RecordFeedbackMemoryInputSchema,
  RecordPilotQcAcceptanceInputSchema,
  ReviewMemoryItemInputSchema,
  RevokeFinancialAuthorizationInputSchema,
  SaveControlArtifactInputSchema,
  SaveCreativeConceptInputSchema,
  SaveResearchSourcesInputSchema,
  SaveStoryboardScenesInputSchema,
  SaveTextArtifactInputSchema,
  SaveVisualBibleInputSchema,
  TimelineApplyPatchInputSchema,
  clampTimelineToolReason,
  ValidateScenePromptsInputSchema,
  type ToolResultEnvelope,
} from '../../../shared/aiStudio/contracts'
import {
  approveAndLockReferenceInGraph,
  buildArtistProjectDependencyGraph,
  buildBarulhoQueEleFezDependencyGraph,
  recordPilotQcAcceptanceInGraph,
  validateVisualDependencyGraph,
} from '../../../shared/aiStudio/visualDependencyEngine'
import {
  auditArtistIdentityReadiness,
  auditVisualContinuity,
  PERMANENT_IDENTITY_ELEMENTS,
  REFERENCE_WARDROBE_POLICY,
  resolvePrioritizedArtistReferences,
  SUGGESTED_CONSOLIDATED_SHEET_FILENAMES,
  VARIABLE_PRODUCTION_ELEMENTS,
} from '../../../shared/aiStudio/artistIdentityContinuity'
import {
  auditCreativeOriginality,
  isGenericHomepageUrl,
} from '../../../shared/aiStudio/originalityComparator'
import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import { evaluateSceneFrameLtx25Eligibility } from '../../../shared/aiStudio/sceneFrameQcGate'
import { evaluateProductionStoryboardPhaseState } from '../../../shared/aiStudio/storyboardPhaseMachine'
import { isImageFileDecodable } from './imageDecodability'
import {
  alignLyricsToAudioCues,
  type AlignedLyricLine,
  type RecognizedAudioWord,
} from '../../../shared/aiStudio/lyricAlignment'
import type { AiStudioMusicalInterpretationRecord } from '../../../shared/aiStudio/musicInterpretation'
import { buildSrt } from '../../../shared/shortsExport'
import type { AcousticVocalEvidenceRegion } from '../../../shared/audio/vocalAutoCut'
import { planNaturalMusicCuts } from '../../../shared/aiStudio/cutPlanner'
import { validateScenePromptsBatch } from '../../../shared/aiStudio/promptValidators'
import {
  applyTimelinePatchOperations,
  validateTimelineAgainstMaster,
} from '../../../shared/aiStudio/timelinePatchOps'
import { ATLAS_BRANDING_FORBIDDEN_CODE, isAtlasBrandingForbiddenError } from '../../../shared/editor/brandPolicy'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  type EditorClip,
  type EditorTimeline,
  type EditorWatermark,
} from '../../../shared/editor/types'
import { createEditorId, makeTrack } from '../../../shared/editor/timelineOps'
import { MANUAL_FLOW_MODE_ERROR_CODE, manualFlowBlockReason } from '../../../shared/aiStudio/manualFlowMode'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { probeAudioDuration } from '../audio/audioProbe'
import {
  resolveSafeProjectPath,
  toProjectRelativePath,
  writeAtomicJsonArtifact,
  writeAtomicTextArtifact,
} from './projectWorkspaceLayout'
import { executeApprovedAudioCutPlan } from './audioCutExecutionService'
import { musicIntelligenceRepository } from '../musicIntelligence/MusicIntelligenceRepository'
import { mutateIntelligentReport } from '../musicIntelligence/MusicIntelligenceOrchestrator'
import { validateSegmentsDeterministic } from '../../../shared/musicIntelligence/deterministicValidator'
import { withSerializedDbMutation } from './dbMutationSerializer'
import {
  defaultFlowReferenceGenerationService,
  type FlowReferenceGenerationService,
} from './FlowReferenceGenerationService'
import {
  defaultFlowSceneAndBrollService,
  type FlowSceneAndBrollService,
  type VideoCreditBudget,
} from './FlowSceneAndBrollService'
import {
  defaultComfyLipsyncService,
  type ComfyLipsyncExecutionService,
} from './ComfyLipsyncExecutionService'
import type { ReferenceTransportConfig } from './referenceTransportOptimizer'
import type { LipsyncWorkflowSelection } from '../../../shared/aiStudio/lipsyncWorkflowProfiles'
import { resolveProductionLtxPreset } from '../../../shared/aiStudio/ltxVersionCatalog'
import { ltxPromptProvenance, resolveLtxDispatchPrompt } from '../../../shared/aiStudio/ltxDispatchPrompt'
import { bindLtxSceneInputs, getRunMasterTrack, resolvePreviousMisclassifiedSceneId } from './ltxSceneInputBinding'
import {
  handleCreateContactSheet,
  handleExtractFrames,
  handleGetEditorialReservations,
  handleGetFullLyricsAndCaptions,
  handleGetProductionContextManifest,
  handleUpdateEditorialReservationStatus,
  handleGetStoryboardAndAssets,
  handleAuditTimelineOriginality,
  handleGetTimelineEnhanced,
  handleInspectRender,
  handleRenderTimelineProxy,
  handleTimelineListSnapshots,
  handleTimelineRollback,
} from './agentWorkspaceTools'

function formatZodError(err: ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || 'input'}: ${i.message}`).join('; ')
}

function resolveProjectWorkspaceRoot(projectId: string, existingFolder: string | null): string {
  if (existingFolder?.trim()) {
    return path.resolve(existingFolder)
  }
  return path.join(os.tmpdir(), 'atlas-ai-studio-workspaces', projectId)
}

export interface ExecutionAuthContext {
  authenticatedUserId: string
  authVerified: boolean
  editorDirectionContext?: import('./agentWorkspaceTools').EditorDirectionContext
}

export class AtlasToolsExecutor {
  private readonly flowRefService: FlowReferenceGenerationService
  private readonly flowSceneService: FlowSceneAndBrollService
  private readonly comfyLipsyncService: ComfyLipsyncExecutionService

  constructor(
    opts: {
      flowRefService?: FlowReferenceGenerationService
      flowSceneService?: FlowSceneAndBrollService
      comfyLipsyncService?: ComfyLipsyncExecutionService
    } = {},
  ) {
    this.flowRefService = opts.flowRefService ?? defaultFlowReferenceGenerationService
    this.flowSceneService = opts.flowSceneService ?? defaultFlowSceneAndBrollService
    this.comfyLipsyncService = opts.comfyLipsyncService ?? defaultComfyLipsyncService
  }

  listDescriptors() {
    return ATLAS_MCP_TOOL_DESCRIPTORS
  }

  /**
   * Retorna o provedor Flow injetado (ex.: mocks de teste ou instância compartilhada)
   * quando configurado explicitamente no `FlowReferenceGenerationService`.
   */
  getInjectedFlowProvider() {
    return this.flowRefService.usesInjectedProvider() ? this.flowRefService.getProvider() : null
  }

  getFlowReferenceService(): FlowReferenceGenerationService {
    return this.flowRefService
  }

  getFlowSceneService(): FlowSceneAndBrollService {
    return this.flowSceneService
  }

  private enforceAuthenticatedIsolation(
    requestId: string,
    rawInput: Record<string, unknown>,
    authContext?: ExecutionAuthContext,
  ): { ok: true; normalizedInput: Record<string, unknown> } | { ok: false; denied: ToolResultEnvelope } {
    const envAuthUser = process.env.ATLAS_AUTHENTICATED_USER_ID?.trim()
    const effectiveAuth: ExecutionAuthContext | undefined =
      authContext?.authVerified && authContext.authenticatedUserId.trim()
        ? authContext
        : envAuthUser
          ? { authenticatedUserId: envAuthUser, authVerified: true }
          : undefined

    if (!effectiveAuth) {
      return { ok: true, normalizedInput: rawInput }
    }

    const boundUser = effectiveAuth.authenticatedUserId.trim()
    const requestedOwner =
      typeof rawInput.ownerUserId === 'string' && rawInput.ownerUserId.trim()
        ? rawInput.ownerUserId.trim()
        : null

    if (requestedOwner && requestedOwner !== boundUser) {
      return {
        ok: false,
        denied: {
          status: 'fatal_error',
          requestId,
          error: {
            code: 'CROSS_USER_ACCESS_DENIED',
            message: `Sessão autenticada como "${boundUser}" não tem permissão para operar em nome de "${requestedOwner}".`,
          },
        },
      }
    }

    const projectId = typeof rawInput.projectId === 'string' ? rawInput.projectId.trim() : ''
    if (projectId) {
      const projectOwner = aiStudioRepository.getProjectOwnerUserId(projectId)
      if (projectOwner && projectOwner !== boundUser) {
        return {
          ok: false,
          denied: {
            status: 'fatal_error',
            requestId,
            error: {
              code: 'CROSS_USER_ACCESS_DENIED',
              message: 'Acesso cruzado negado: este projeto pertence a outro usuário autenticado.',
            },
          },
        }
      }
    }

    const channelId = typeof rawInput.channelId === 'string' ? rawInput.channelId.trim() : ''
    if (channelId) {
      const channelOwner = aiStudioRepository.getChannelOwnerUserId(channelId)
      if (channelOwner && channelOwner !== boundUser) {
        return {
          ok: false,
          denied: {
            status: 'fatal_error',
            requestId,
            error: {
              code: 'CROSS_USER_ACCESS_DENIED',
              message: 'Acesso cruzado negado: este artista/canal pertence a outro usuário autenticado.',
            },
          },
        }
      }
    }

    const runId = typeof rawInput.runId === 'string' ? rawInput.runId.trim() : ''
    if (runId) {
      const run = aiStudioRepository.getRun(runId)
      if (run && run.ownerUserId !== boundUser) {
        return {
          ok: false,
          denied: {
            status: 'fatal_error',
            requestId,
            error: {
              code: 'CROSS_USER_ACCESS_DENIED',
              message: 'Acesso cruzado negado: esta execução pertence a outro usuário autenticado.',
            },
          },
        }
      }
    }

    const memoryId = typeof rawInput.memoryId === 'string' ? rawInput.memoryId.trim() : ''
    if (memoryId) {
      const memOwner = aiStudioRepository.getMemoryOwnerUserId(memoryId)
      if (memOwner && memOwner !== boundUser) {
        return {
          ok: false,
          denied: {
            status: 'fatal_error',
            requestId,
            error: {
              code: 'CROSS_USER_ACCESS_DENIED',
              message: 'Acesso cruzado negado: este item de memória pertence a outro usuário autenticado.',
            },
          },
        }
      }
    }

    return {
      ok: true,
      normalizedInput: {
        ...rawInput,
        ownerUserId: boundUser,
      },
    }
  }

  async execute(
    toolName: string,
    rawInput: unknown,
    authContext?: ExecutionAuthContext,
  ): Promise<ToolResultEnvelope> {
    const requestObj =
      rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {}
    const requestId =
      typeof requestObj.requestId === 'string' && requestObj.requestId.trim()
        ? requestObj.requestId.trim()
        : `req-${Date.now()}`

    const authCheck = this.enforceAuthenticatedIsolation(requestId, requestObj, authContext)
    if (!authCheck.ok) {
      return authCheck.denied
    }
    const safeInput = authCheck.normalizedInput

    try {
      switch (toolName) {
        case 'get_project':
          return this.handleGetProject(requestId, safeInput)
        case 'list_artists':
          return this.handleListArtists(requestId, safeInput)
        case 'get_artist_references':
          return this.handleGetArtistReferences(requestId, safeInput)
        case 'get_artist_history':
          return this.handleGetArtistHistory(requestId, safeInput)
        case 'analyze_music_track':
          return await this.handleAnalyzeMusicTrack(requestId, safeInput)
        case 'save_research_sources':
          return this.handleSaveResearchSources(safeInput)
        case 'list_memory_items':
          return this.handleListMemoryItems(requestId, safeInput)
        case 'record_feedback_memory':
          return this.handleRecordFeedbackMemory(safeInput)
        case 'review_memory_item':
          return this.handleReviewMemoryItem(safeInput)
        case 'approve_concept_for_planning':
          return this.handleApproveConceptForPlanning(safeInput)
        case 'align_lyrics':
          return this.handleAlignLyrics(requestId, safeInput)
        case 'preview_cut_plan':
          return this.handlePreviewCutPlan(requestId, safeInput)
        case 'create_audio_cuts':
          return this.handleCreateAudioCuts(safeInput)
        case 'check_creative_originality':
          return this.handleCheckCreativeOriginality(requestId, safeInput)
        case 'save_creative_concept':
          return this.handleSaveCreativeConcept(safeInput)
        case 'save_visual_bible':
          return this.handleSaveVisualBible(safeInput)
        case 'lock_reference':
          return this.handleLockReference(safeInput)
        case 'validate_scene_prompts':
          return this.handleValidateScenePrompts(requestId, safeInput)
        case 'save_control_artifact':
          return this.handleSaveControlArtifact(safeInput)
        case 'save_text_artifact':
          return this.handleSaveTextArtifact(safeInput)
        case 'save_storyboard_scenes':
          return this.handleSaveStoryboardScenes(safeInput)
        case 'prepare_editor_placeholder_timeline':
          return this.handlePrepareEditorPlaceholderTimeline(safeInput)
        case 'audit_timeline_originality':
          return handleAuditTimelineOriginality(requestId, safeInput, String(safeInput.ownerUserId ?? 'local_default'))
        case 'get_timeline':
          return handleGetTimelineEnhanced(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
          )
        case 'get_production_context_manifest':
          return handleGetProductionContextManifest(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
            authContext?.authVerified ? authContext.editorDirectionContext : undefined,
          )
        case 'get_editorial_reservations':
          return handleGetEditorialReservations(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
          )
        case 'update_editorial_reservation_status':
          return handleUpdateEditorialReservationStatus(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
          )
        case 'get_storyboard_and_assets':
          return handleGetStoryboardAndAssets(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
          )
        case 'get_full_lyrics_and_captions':
          return handleGetFullLyricsAndCaptions(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
          )
        case 'timeline_list_snapshots':
          return handleTimelineListSnapshots(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
          )
        case 'timeline_rollback':
          return handleTimelineRollback(safeInput)
        case 'extract_frames':
          return await handleExtractFrames(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
          )
        case 'create_contact_sheet':
          return await handleCreateContactSheet(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
          )
        case 'render_timeline_proxy':
          return await handleRenderTimelineProxy(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
          )
        case 'inspect_render':
          return await handleInspectRender(
            requestId,
            safeInput,
            String(safeInput.ownerUserId ?? 'local_default'),
          )
        case 'timeline_apply_patch':
          return this.handleTimelineApplyPatch(safeInput, authContext?.authVerified ? authContext.editorDirectionContext : undefined)
        case 'timeline_validate':
          return this.handleTimelineValidate(requestId, safeInput)
        case 'init_visual_dependency_graph':
          return this.handleInitVisualDependencyGraph(safeInput)
        case 'get_visual_dependency_graph':
          return this.handleGetVisualDependencyGraph(requestId, safeInput)
        case 'authorize_paid_reference_stage':
          return this.handleAuthorizePaidReferenceStage(safeInput)
        case 'record_pilot_qc_acceptance':
          return this.handleRecordPilotQcAcceptance(safeInput)
        case 'revoke_financial_authorization':
          return this.handleRevokeFinancialAuthorization(safeInput)
        case 'flow_generate_image':
        case 'flow_generate_broll':
        case 'comfy_generate_lipsync':
        case 'runpod_start':
          return await this.handlePaidExternalGate(toolName, safeInput)
        case 'reconcile_external_job':
          return this.handleReconcileExternalJob(safeInput)
        case 'get_music_intelligence_study':
          return this.handleGetMusicIntelligenceStudy(requestId, safeInput)
        case 'validate_music_segments':
          return this.handleValidateMusicSegments(requestId, safeInput)
        case 'reanalyze_music_segment':
          return await this.handleReanalyzeMusicSegment(requestId, safeInput)
        default:
          return {
            status: 'fatal_error',
            requestId,
            error: {
              code: 'UNKNOWN_TOOL',
              message: `Ferramenta "${toolName}" não está registrada no Atlas Tools.`,
            },
          }
      }
    } catch (error) {
      if (error instanceof ZodError) {
        return {
          status: 'fatal_error',
          requestId,
          error: {
            code: 'INVALID_SCHEMA',
            message: formatZodError(error),
          },
        }
      }
      const message = error instanceof Error ? error.message : String(error)
      if (isAtlasBrandingForbiddenError(message)) {
        return {
          status: 'retryable_error',
          requestId,
          error: {
            code: ATLAS_BRANDING_FORBIDDEN_CODE,
            message,
          },
        }
      }
      return {
        status: 'fatal_error',
        requestId,
        error: {
          code: /bloqueado fora do diretório/i.test(message) ? 'PATH_FORBIDDEN' : 'EXECUTION_ERROR',
          message,
        },
      }
    }
  }

  private handleGetProject(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = GetProjectInputSchema.parse(rawInput)
    // O diretor do Editor costuma passar o ID do projeto do Editor: resolve o projeto de música por trás dele.
    const project =
      projectRepository.get(input.projectId) ??
      (() => {
        const editorProject = editorRepository.getProject(input.projectId)
        return editorProject?.musicProjectId ? projectRepository.get(editorProject.musicProjectId) : null
      })()
    if (!project) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const tracks = musicRepository.list({ projectId: project.id })
    const runs = aiStudioRepository.listRunsByProject(project.id, input.ownerUserId)
    const editorProject = editorRepository.findByMusicProjectId(project.id)
    const activeRun = runs[0] ?? null
    const existingConcepts = activeRun ? aiStudioRepository.listConcepts(activeRun.id) : []
    const existingResearch = activeRun
      ? aiStudioRepository.listResearchSources(activeRun.id, input.ownerUserId)
      : []

    return {
      status: 'ok',
      requestId,
      data: {
        project: {
          id: project.id,
          name: project.name,
          description: project.description,
          channelId: project.channelId,
          channelName: project.channelName ?? null,
          hasLyrics: Boolean(project.songLyrics.trim()),
          lyricsLength: project.songLyrics.length,
          officialLyrics: project.songLyrics,
          folderLinked: Boolean(project.projectFolderPath),
        },
        tracks: tracks.map((t) => ({
          id: t.id,
          name: t.name,
          duration: t.duration,
          cutCount: t.cuts.length,
          captionCount: t.captions.length,
        })),
        editorProjectId: editorProject?.id ?? null,
        aiStudioRuns: runs.map((r) => ({
          id: r.id,
          status: r.status,
          sunoStyle: r.sunoStyle,
          userCreativeNotes: r.userCreativeNotes,
          requestedFormat: r.requestedFormat,
          aspectRatio: r.aspectRatio,
          autonomyLevel: r.autonomyLevel,
          approvedConceptId: r.approvedConceptId,
          activeVisualBibleVersion: r.activeVisualBibleVersion,
          lastCheckpointStep: r.lastCheckpointStep,
        })),
        persistedConceptSlots: existingConcepts.map((c) => ({
          id: c.id,
          slotIndex: c.slotIndex,
          title: c.title,
          format: c.format,
          status: c.status,
        })),
        persistedResearchCount: existingResearch.length,
      },
    }
  }

  private handleListArtists(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = ListArtistsInputSchema.parse(rawInput ?? {})
    const channels = channelRepository.list({
      channelType: 'music',
      query: input.query,
    })
    return {
      status: 'ok',
      requestId,
      data: channels.map((ch) => {
        const profile = aiStudioRepository.getArtistProfileByChannel(ch.id, input.ownerUserId)
        return {
          channelId: ch.id,
          name: ch.name,
          description: ch.description,
          hasFolder: Boolean(ch.folderPath && ch.folderExists !== false),
          hasPermanentIdentityProfile: Boolean(profile),
          bandMemberCount: profile?.bandMembers.length ?? 0,
        }
      }),
    }
  }

  private handleGetArtistReferences(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = GetArtistReferencesInputSchema.parse(rawInput)
    const channel = channelRepository.get(input.channelId)
    if (!channel) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'ARTIST_NOT_FOUND', message: 'Artista/canal não encontrado.' },
      }
    }
    const profile = aiStudioRepository.getArtistProfileByChannel(channel.id, input.ownerUserId)
    const toSafeRefPath = (p: string | null | undefined): string | null => {
      if (!p?.trim()) return null
      if (channel.folderPath) {
        try {
          return toProjectRelativePath(channel.folderPath, p)
        } catch {
          return path.basename(p)
        }
      }
      return path.basename(p)
    }
    const safePhotos = profile
      ? profile.basePhotoPaths.map((p) => toSafeRefPath(p)).filter((p): p is string => Boolean(p))
      : []
    const readiness = auditArtistIdentityReadiness(profile, (p) => fs.existsSync(p))
    const prioritizedOfficialRefs = profile
      ? resolvePrioritizedArtistReferences(profile).map((r) => ({
        role: r.role,
        label: r.label,
        origin: r.origin,
        priorityRank: r.priorityRank,
        fileName: toSafeRefPath(r.localPath) ?? path.basename(r.localPath),
        existsOnDisk: fs.existsSync(r.localPath),
        memberId: r.memberId ?? null,
        equipmentId: r.equipmentId ?? null,
      }))
      : []

    return {
      status: 'ok',
      requestId,
      data: {
        channelId: channel.id,
        name: channel.name,
        description: channel.description,
        readiness,
        separationContract: {
          permanentElements: PERMANENT_IDENTITY_ELEMENTS,
          variableProductionElements: VARIABLE_PRODUCTION_ELEMENTS,
          neverAutoOverwritePermanentCharacterSheet: true,
          neverAutoOverwritePermanentBandSheet: true,
          userOfficialReferencesPriorityOverAi: true,
          consolidatedSheetsStandard: {
            suggestedFilenames: SUGGESTED_CONSOLIDATED_SHEET_FILENAMES,
            filenamesAreSuggestedNotMandatory: true,
            roleDefinedByAtlasRegistration: true,
            originalsPreservedIntact: true,
          },
          referenceWardrobePolicy: REFERENCE_WARDROBE_POLICY,
        },
        permanentCharacterSheet: profile
          ? {
            artistProfileId: profile.id,
            channelId: channel.id,
            stageName: profile.stageName,
            formationType: profile.formationType ?? 'solo',
            independentOfProjects: true,
            mandatoryForAllAgents: true,
            lockedFromAutoReplace: profile.permanentCharacterSheetLocked !== false,
            primaryOfficialImage: toSafeRefPath(profile.primaryOfficialImagePath),
            characterSheetFile: toSafeRefPath(profile.permanentCharacterSheetPath),
            bandSheetFile: toSafeRefPath(profile.permanentBandSheetPath),
            characterSheetExtractedCrops:
              profile.characterSheetAnalysis?.crops.map((c) => ({
                id: c.id,
                kind: c.kind,
                label: c.label,
                fileName: toSafeRefPath(c.cropPath) ?? path.basename(c.cropPath),
              })) ?? [],
            bandSheetAnalysisSummary: profile.bandSheetAnalysis
              ? {
                layoutKind: profile.bandSheetAnalysis.layoutKind,
                detectedSubjectsCount: profile.bandSheetAnalysis.detectedSubjectsCount,
                ocrUsed: profile.bandSheetAnalysis.ocrUsed,
                cropsCount: profile.bandSheetAnalysis.crops.length,
              }
              : null,
            facialIdentityNotes: profile.facialIdentityNotes,
            bodyAndAgeNotes: profile.bodyAndAgeNotes,
            immutablePhysicalTraits: profile.immutablePhysicalTraits ?? '',
            distinctiveMarks: profile.distinctiveMarks,
            tattoos: profile.tattoos ?? [],
            characterSheetAndBasePhotos: safePhotos,
            bandMembersCount: profile.bandMembers.length,
          }
          : null,
        permanentIdentity: profile
          ? {
            stageName: profile.stageName,
            formationType: profile.formationType ?? 'solo',
            primaryOfficialImage: toSafeRefPath(profile.primaryOfficialImagePath),
            permanentCharacterSheet: toSafeRefPath(profile.permanentCharacterSheetPath),
            permanentBandSheet: toSafeRefPath(profile.permanentBandSheetPath),
            referenceWardrobeIsPermanent: false,
            facialReferences: (profile.facialReferencePaths ?? [])
              .map((p) => toSafeRefPath(p))
              .filter((p): p is string => Boolean(p)),
            bodyReferences: (profile.bodyReferencePaths ?? [])
              .map((p) => toSafeRefPath(p))
              .filter((p): p is string => Boolean(p)),
            bandGroupReferences: (profile.bandGroupReferencePaths ?? [])
              .map((p) => toSafeRefPath(p))
              .filter((p): p is string => Boolean(p)),
            facialIdentityNotes: profile.facialIdentityNotes,
            bodyAndAgeNotes: profile.bodyAndAgeNotes,
            immutablePhysicalTraits: profile.immutablePhysicalTraits ?? '',
            distinctiveMarks: profile.distinctiveMarks,
            tattoos: profile.tattoos ?? [],
            musicalIdentity: profile.musicalIdentity ?? null,
            wardrobePreferences: profile.wardrobePreferences ?? null,
            referenceInstruments: (profile.referenceInstruments ?? []).map((eq) => ({
              id: eq.id,
              name: eq.name,
              category: eq.category,
              description: eq.description,
              isPrimary: Boolean(eq.isPrimary),
              hasReferenceImage: Boolean(eq.referenceImagePath),
              referenceImage: toSafeRefPath(eq.referenceImagePath),
            })),
            referenceMicrophones: (profile.referenceMicrophones ?? []).map((eq) => ({
              id: eq.id,
              name: eq.name,
              category: eq.category,
              description: eq.description,
              isPrimary: Boolean(eq.isPrimary),
              hasReferenceImage: Boolean(eq.referenceImagePath),
              referenceImage: toSafeRefPath(eq.referenceImagePath),
            })),
            relativeBasePhotos: safePhotos,
            officialReferencePriorityOrder: prioritizedOfficialRefs,
            bandMembers: profile.bandMembers.map((m) => ({
              id: m.id,
              name: m.name,
              musicalRole: m.musicalRole ?? m.instrument,
              instrument: m.instrument,
              officialInstrument: m.officialInstrument ?? m.instrument,
              physicalCharacteristics: m.physicalCharacteristics ?? '',
              wardrobePreferences: m.wardrobePreferences ?? '',
              hasPrimaryImage: Boolean(m.primaryImagePath),
              primaryImage: toSafeRefPath(m.primaryImagePath),
              extractedFaceCrop: toSafeRefPath(m.extractedFaceCropPath),
              extractedBodyInstrumentCrop: toSafeRefPath(m.extractedBodyInstrumentCropPath),
              hasCharacterSheet: Boolean(m.characterSheetPath),
              characterSheet: toSafeRefPath(m.characterSheetPath),
              hasBasePhoto: m.basePhotoPaths.length > 0,
              relativeBasePhotos: m.basePhotoPaths.map((bp) => path.basename(bp)),
              notes: m.notes ?? '',
            })),
            durablePreferences: profile.durablePreferences,
          }
          : null,
      },
    }
  }

  private handleGetArtistHistory(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = GetArtistHistoryInputSchema.parse(rawInput)
    const channel = channelRepository.get(input.channelId)
    if (!channel) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'ARTIST_NOT_FOUND', message: 'Artista/canal não encontrado.' },
      }
    }
    const allProjects = projectRepository
      .list({ projectType: 'music' })
      .filter((p) => p.channelId === channel.id && p.id !== input.excludeProjectId)
      .slice(0, 25)
    const pastConcepts = aiStudioRepository
      .listArtistPastConcepts(channel.id, input.ownerUserId)
      .filter((c) => c.projectId !== input.excludeProjectId)
    const confirmedMemories = aiStudioRepository.listMemoryItems({
      ownerUserId: input.ownerUserId,
      channelId: channel.id,
      includeCandidates: false,
    })
    const recentDecisions = aiStudioRepository.listDecisionEvents({
      ownerUserId: input.ownerUserId,
      channelId: channel.id,
    })

    return {
      status: 'ok',
      requestId,
      data: {
        channelId: channel.id,
        artistName: channel.name,
        previousCatalogProjects: allProjects.map((p) => ({
          id: p.id,
          name: p.name,
          description: p.description,
          createdAt: p.createdAt,
        })),
        previousAiStudioConcepts: pastConcepts,
        confirmedArtistAndUserPreferences: confirmedMemories.map((m) => ({
          scope: m.scope,
          category: m.category,
          key: m.memoryKey,
          value: m.memoryValue,
        })),
        recentApprovalAndRejectionHistory: recentDecisions.slice(0, 15).map((d) => ({
          targetKind: d.targetKind,
          decision: d.decision,
          reason: d.reason,
          createdAt: d.createdAt,
        })),
      },
    }
  }

  private async handleAnalyzeMusicTrack(
    requestId: string,
    rawInput: unknown,
  ): Promise<ToolResultEnvelope> {
    const input = AnalyzeMusicTrackInputSchema.parse(rawInput)
    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const tracks = musicRepository.list({ projectId: project.id })
    const track = input.trackId
      ? tracks.find((t) => t.id === input.trackId) ?? musicRepository.get(input.trackId)
      : tracks[0] ?? null
    if (!track) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'TRACK_NOT_FOUND', message: 'Nenhuma faixa de áudio vinculada ao projeto.' },
      }
    }

    const hasOriginalFile = Boolean(track.originalPath && fs.existsSync(track.originalPath))
    const hasPreviewFile = Boolean(track.previewPath && fs.existsSync(track.previewPath))
    if (!hasOriginalFile && !hasPreviewFile) {
      return {
        status: 'fatal_error',
        requestId,
        error: {
          code: 'AUDIO_FILE_MISSING',
          message:
            'O arquivo de áudio vinculado à produção não foi encontrado no disco. Reimporte o WAV/MP3 antes de analisar.',
        },
      }
    }

    const masterInspected = inspectTrackMasterFirst({
      originalPath: track.originalPath,
      previewPath: track.previewPath,
      dbDurationSec: track.duration,
    })
    let measuredDurationSec = masterInspected.masterDurationSec
    if (!Number.isFinite(measuredDurationSec) || measuredDurationSec <= 0) {
      if (hasOriginalFile) {
        const probedOrig = await probeAudioDuration(track.originalPath)
        if (probedOrig && probedOrig > 0) measuredDurationSec = probedOrig
      }
      if ((!Number.isFinite(measuredDurationSec) || measuredDurationSec <= 0) && hasPreviewFile) {
        const probedPreview = await probeAudioDuration(track.previewPath)
        if (probedPreview && probedPreview > 0) measuredDurationSec = probedPreview
      }
    }
    if (!Number.isFinite(measuredDurationSec) || measuredDurationSec <= 0) {
      return {
        status: 'fatal_error',
        requestId,
        error: {
          code: 'INVALID_AUDIO_DURATION',
          message:
            'Não foi possível medir a duração real do arquivo de áudio (0.00s). Verifique se o arquivo WAV/MP3 está íntegro.',
        },
      }
    }

    const roundedDuration = Number(measuredDurationSec.toFixed(3))
    if (!Number.isFinite(track.duration) || track.duration <= 0 || Math.abs(track.duration - roundedDuration) > 0.25) {
      musicRepository.update(track.id, { duration: roundedDuration })
    }

    const { analysis } = masterInspected

    // Sumariza curva de energia em janelas de 15s para leitura semântica limpa pelo diretor
    const windowSec = 15
    const framesPerWindow = Math.max(1, Math.round(windowSec / (analysis.frameDuration || 0.046)))
    const energyArc: Array<{ startSec: number; endSec: number; avgRms: number; peakRms: number }> = []
    for (let i = 0; i < analysis.energy.length; i += framesPerWindow) {
      const slice = analysis.energy.slice(i, i + framesPerWindow)
      const avg = slice.reduce((acc, v) => acc + v, 0) / slice.length
      let peak = 0
      for (const v of slice) if (v > peak) peak = v
      const startSec = Number((i * analysis.frameDuration).toFixed(2))
      const endSec = Number(
        Math.min(roundedDuration, (i + slice.length) * analysis.frameDuration).toFixed(2),
      )
      energyArc.push({
        startSec,
        endSec,
        avgRms: Number(avg.toFixed(4)),
        peakRms: Number(peak.toFixed(4)),
      })
    }

    const cleanCaptions = (track.captions ?? []).filter(
      (c) => !/amara\.org|subtitles by|transcri[çc][ãa]o e pela comunidade/i.test(c.text),
    )
    const runs = aiStudioRepository.listRunsByProject(project.id)
    const activeRun = runs[0] ?? null

    const dataPayload = {
      trackId: track.id,
      durationSec: roundedDuration,
      epistemicSeparation: {
        measuredFromRealAudio: {
          isMeasuredPcm:
            masterInspected.isMeasuredMasterPcm || Boolean(masterInspected.measuredFromPreviewFile),
          isMeasuredDirectlyFromMasterWav: masterInspected.isMeasuredMasterPcm,
          audioFileName:
            masterInspected.measuredFromMasterFile ?? masterInspected.measuredFromPreviewFile,
          masterAudioFileName: masterInspected.measuredFromMasterFile,
          previewAudioFileName: masterInspected.measuredFromPreviewFile,
          durationSec: roundedDuration,
          masterDurationSec: roundedDuration,
          previewDurationSec: masterInspected.previewDurationSec,
          truncationAvoidedSec: masterInspected.truncationAvoidedSec,
          sampleRateHz: masterInspected.masterSampleRateHz,
          masterChannels: masterInspected.masterChannels,
          masterBitsPerSample: masterInspected.masterBitsPerSample,
          silenceIntervalsCount: analysis.silence.length,
          majorSilenceWindows: analysis.silence
            .filter((s) => s.end - s.start >= 1.2)
            .slice(0, 20)
            .map((s) => ({
              start: Number(s.start.toFixed(2)),
              end: Number(s.end.toFixed(2)),
              duration: Number((s.end - s.start).toFixed(2)),
            })),
          detectedOnsetsCount: analysis.onsets.length,
          firstVocalEntrySec: cleanCaptions.length > 0 ? cleanCaptions[0].start : null,
          lastVocalExitSec:
            cleanCaptions.length > 0 ? cleanCaptions[cleanCaptions.length - 1].end : null,
          energyArc15sWindows: energyArc,
        },
        userSuppliedMetadata: {
          sunoStyle: activeRun?.sunoStyle ?? '',
          userCreativeNotes: activeRun?.userCreativeNotes ?? '',
          officialLyricsProvided: Boolean((activeRun?.officialLyrics || project.songLyrics).trim()),
          officialLyrics: activeRun?.officialLyrics || project.songLyrics,
        },
        recognizedAudioCuesSample: cleanCaptions.slice(0, 60),
      },
    }

    try {
      const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
      writeAtomicJsonArtifact(rootDir, '01_Audio', 'music-analysis.json', {
        projectId: project.id,
        analyzedAt: new Date().toISOString(),
        ...dataPayload,
      })
    } catch {
      /* artefato auxiliar não bloqueia análise em memória */
    }

    return {
      status: 'ok',
      requestId,
      data: dataPayload,
    }
  }

  private handleSaveResearchSources(rawInput: unknown): ToolResultEnvelope {
    const input = SaveResearchSourcesInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }

    const { saved, flaggedInjections } = aiStudioRepository.saveResearchSources({
      ownerUserId: input.ownerUserId,
      projectId: project.id,
      runId: input.runId,
      sources: input.sources,
    })

    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
    const artifact = writeAtomicJsonArtifact(rootDir, '03_Direcao', 'research-sources.json', {
      runId: input.runId,
      projectId: project.id,
      savedAt: new Date().toISOString(),
      sources: saved,
    })

    aiStudioRepository.updateRunStatus(input.runId, {
      lastCheckpointStep: 'research_persisted',
    })

    const genericUrls = input.sources.map((s) => s.url).filter((u) => isGenericHomepageUrl(u))
    const warningList: string[] = []
    if (flaggedInjections > 0) {
      warningList.push(
        `${flaggedInjections} fonte(s) continham padrões suspeitos de instrução externa e foram neutralizadas pelo sanitizador anti-injection.`,
      )
    }
    if (genericUrls.length > 0) {
      warningList.push(
        `${genericUrls.length} URL(s) apontam para página inicial genérica (${genericUrls.join(', ')}); substitua por URLs específicas de obras ou artigos técnicos.`,
      )
    }
    const warnings = warningList.length > 0 ? warningList : undefined

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: { count: saved.length, sources: saved },
      warnings,
      artifacts: [
        {
          id: `research-${input.runId.slice(0, 8)}`,
          role: 'research_sources',
          relativePath: artifact.relativePath,
          sha256: artifact.sha256,
        },
      ],
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      project.id,
      'save_research_sources',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleListMemoryItems(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = ListMemoryItemsInputSchema.parse(rawInput ?? {})
    const items = aiStudioRepository.listMemoryItems({...input,includeNeuralWeb:false})
    return {
      status: 'ok',
      requestId,
      data: { count: items.length, items },
    }
  }

  private handleRecordFeedbackMemory(rawInput: unknown): ToolResultEnvelope {
    const input = RecordFeedbackMemoryInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const item = aiStudioRepository.recordMemoryItem({
      ownerUserId: input.ownerUserId,
      scope: input.scope,
      channelId: input.channelId,
      projectId: input.projectId,
      category: input.category,
      memoryKey: input.memoryKey,
      memoryValue: input.memoryValue,
      sourceKind: input.sourceKind,
      sourceRefId: input.sourceRefId,
      status: input.autoConfirm ? 'confirmed' : 'candidate',
    })

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: item,
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      input.projectId,
      'record_feedback_memory',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleReviewMemoryItem(rawInput: unknown): ToolResultEnvelope {
    const input = ReviewMemoryItemInputSchema.parse(rawInput)
    const updated = aiStudioRepository.reviewMemoryItem({
      ownerUserId: input.ownerUserId,
      memoryId: input.memoryId,
      decision: input.decision,
      updatedMemoryValue: input.updatedMemoryValue,
      version: input.version,
      origin: input.origin,
      humanAuthorization: input.humanAuthorization,
      projectId: input.projectId,
      runId: input.runId,
      channelId: input.channelId,
    })
    if (!updated) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'MEMORY_NOT_FOUND', message: 'Item de memória não encontrado para este usuário.' },
      }
    }
    return {
      status: 'ok',
      requestId: input.requestId,
      data: updated,
    }
  }

  private handleApproveConceptForPlanning(rawInput: unknown): ToolResultEnvelope {
    const input = ApproveConceptForPlanningInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const approval = aiStudioRepository.createApproval({
      ownerUserId: input.ownerUserId,
      runId: input.runId,
      projectId: input.projectId,
      conceptId: input.conceptId,
      scope: 'concept_and_planning',
      allowPaidGeneration: false,
      maxFlowCredits: 0,
      maxRunpodUsd: 0,
      allowedTools: [],
      approvedBy: 'user',
    })
    aiStudioRepository.updateRunStatus(input.runId, {
      status: 'planning',
      approvedConceptId: input.conceptId,
      lastCheckpointStep: 'concept_approved_for_planning',
    })
    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: {
        approval,
        approvedConceptId: input.conceptId,
        paidGenerationAllowed: false,
        note: input.humanAuthorizationNote,
      },
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      input.projectId,
      'approve_concept_for_planning',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleAlignLyrics(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = AlignLyricsInputSchema.parse(rawInput)
    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const tracks = musicRepository.list({ projectId: project.id })
    const track = input.trackId
      ? tracks.find((t) => t.id === input.trackId) ?? musicRepository.get(input.trackId)
      : tracks[0] ?? null
    if (!track) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'TRACK_NOT_FOUND', message: 'Nenhuma faixa de áudio vinculada ao projeto.' },
      }
    }
    const lyrics = (input.officialLyrics ?? project.songLyrics ?? '').trim()
    const cleanCues = (track.captions ?? []).filter(
      (c) => !/amara\.org|subtitles by|transcri[çc][ãa]o e pela comunidade/i.test(c.text),
    )
    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
    let recognizedWords: RecognizedAudioWord[] | undefined
    try {
      const wordCandidates = [
        path.join(rootDir, '02_Legendas', 'whisper-raw.json'),
        track.originalPath ? path.join(path.dirname(track.originalPath), 'captions', 'faster-whisper.json') : '',
      ].filter(Boolean)
      for (const wp of wordCandidates) {
        if (!fs.existsSync(wp)) continue
        const parsed = JSON.parse(fs.readFileSync(wp, 'utf8')) as { words?: unknown }
        if (Array.isArray(parsed.words) && parsed.words.length > 0) {
          recognizedWords = parsed.words as RecognizedAudioWord[]
          break
        }
      }
    } catch {
      /* segue com fallback cue-level */
    }

    const report = alignLyricsToAudioCues({
      officialLyrics: lyrics,
      recognizedCues: cleanCues,
      recognizedWords,
    })

    const runs = aiStudioRepository.listRunsByProject(project.id)
    const activeRun = runs[0] ?? null
    const langCode = track.captionsLanguage || activeRun?.language || 'pt'
    if (report.captions.length > 0) {
      musicRepository.saveCaptions(track.id, report.captions, langCode)
      try {
        writeAtomicJsonArtifact(rootDir, '02_Legendas', 'subtitles-aligned.json', {
          projectId: project.id,
          trackId: track.id,
          alignedAt: new Date().toISOString(),
          alignmentMode: report.alignmentMode ?? 'cue_level',
          averageConfidence: report.averageConfidence,
          lowConfidenceCount: report.lowConfidenceCount,
          unmatchedLineCount: report.unmatchedLineCount,
          captions: report.captions,
          lines: report.lines,
        })
        const srtDir = path.join(rootDir, '02_Legendas')
        fs.mkdirSync(srtDir, { recursive: true })
        const srtContent = buildSrt(report.captions)
        if (srtContent.trim().length > 0) {
          fs.writeFileSync(path.join(srtDir, 'subtitles.srt'), srtContent, 'utf8')
        }
      } catch {
        /* artefato auxiliar */
      }
    }

    const warnings: string[] = []
    if (report.lowConfidenceCount > 0) {
      warnings.push(
        `${report.lowConfidenceCount} verso(s) marcados com baixa confiança para revisão humana.`,
      )
    }
    return {
      status: 'ok',
      requestId,
      data: report,
      warnings: warnings.length > 0 ? warnings : undefined,
    }
  }

  private handlePreviewCutPlan(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = PreviewCutPlanInputSchema.parse(rawInput)
    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const tracks = musicRepository.list({ projectId: project.id })
    const track = input.trackId
      ? tracks.find((t) => t.id === input.trackId) ?? musicRepository.get(input.trackId)
      : tracks[0] ?? null
    if (!track) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'TRACK_NOT_FOUND', message: 'Nenhuma faixa de áudio vinculada ao projeto.' },
      }
    }
    const masterInspected = inspectTrackMasterFirst({
      originalPath: track.originalPath,
      previewPath: track.previewPath,
      dbDurationSec: track.duration,
    })
    const effectiveDuration =
      Number.isFinite(masterInspected.masterDurationSec) && masterInspected.masterDurationSec > 0
        ? masterInspected.masterDurationSec
        : track.duration
    if (!Number.isFinite(effectiveDuration) || effectiveDuration <= 0) {
      return {
        status: 'fatal_error',
        requestId,
        error: {
          code: 'INVALID_AUDIO_DURATION',
          message: 'Não é possível planejar cortes com duração 0.00s. Analise o arquivo de áudio master primeiro.',
        },
      }
    }
    if (track.duration <= 0 && effectiveDuration > 0) {
      musicRepository.update(track.id, { duration: Number(effectiveDuration.toFixed(3)) })
    }
    const cleanCaptions = (track.captions ?? []).filter(
      (c) => !/amara\.org|subtitles by|transcri[çc][ãa]o e pela comunidade/i.test(c.text),
    )
    let acousticVocalRegions: AcousticVocalEvidenceRegion[] | undefined
    let alignedLines: AlignedLyricLine[] | undefined
    let interpretationSections:
      | AiStudioMusicalInterpretationRecord['interpretation']['sections']
      | undefined
    try {
      const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
      const analysisPath = path.join(rootDir, '01_Audio', 'music-analysis.json')
      if (fs.existsSync(analysisPath)) {
        const parsed = JSON.parse(fs.readFileSync(analysisPath, 'utf8')) as {
          acousticVocalRegions?: AcousticVocalEvidenceRegion[]
        }
        if (Array.isArray(parsed.acousticVocalRegions) && parsed.acousticVocalRegions.length > 0) {
          acousticVocalRegions = parsed.acousticVocalRegions
        }
      }
      const alignedPath = path.join(rootDir, '02_Legendas', 'subtitles-aligned.json')
      if (fs.existsSync(alignedPath)) {
        const parsedAligned = JSON.parse(fs.readFileSync(alignedPath, 'utf8')) as {
          lines?: AlignedLyricLine[]
        }
        if (Array.isArray(parsedAligned.lines) && parsedAligned.lines.length > 0) {
          alignedLines = parsedAligned.lines
        }
      }
      const interpPath = path.join(rootDir, '01_Audio', 'music-interpretation-ai.json')
      if (fs.existsSync(interpPath)) {
        const parsedInterp = JSON.parse(
          fs.readFileSync(interpPath, 'utf8'),
        ) as AiStudioMusicalInterpretationRecord
        if (Array.isArray(parsedInterp?.interpretation?.sections)) {
          interpretationSections = parsedInterp.interpretation.sections
        }
      }
    } catch {
      /* opcional */
    }
    const plan = planNaturalMusicCuts({
      analysis: masterInspected.analysis,
      masterDurationSec: effectiveDuration,
      captions: cleanCaptions,
      alignedLines,
      interpretationSections,
      acousticVocalRegions,
      samples: masterInspected.samples,
      minCutSec: input.minCutSec,
      targetCutSec: input.targetCutSec ?? null,
      maxCutSec: input.maxCutSec,
      generationMarginSec: input.generationMarginSec,
      cutDurationMode: input.cutDurationMode,
      workflowFps: input.workflowFps,
      workflowPaddingSec: input.workflowPaddingSec,
      workflowCatalogMaxSec: input.workflowCatalogMaxSec ?? null,
    })
    return {
      status: 'ok',
      requestId,
      data: plan,
    }
  }

  private handleGetMusicIntelligenceStudy(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = AnalyzeMusicTrackInputSchema.parse(rawInput)
    const tracks = musicRepository.list({ projectId: input.projectId })
    const track = input.trackId
      ? tracks.find((t) => t.id === input.trackId) ?? musicRepository.get(input.trackId)
      : tracks[0] ?? null
    if (!track) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'TRACK_NOT_FOUND', message: 'Nenhuma faixa de áudio encontrada para o projeto.' },
      }
    }
    const report = musicIntelligenceRepository.getReport(track.id)
    if (!report) {
      return {
        status: 'fatal_error',
        requestId,
        error: {
          code: 'STUDY_NOT_FOUND',
          message: 'Nenhum Estudo Musical salvo ainda para esta faixa. Execute a análise na aba Cortes.',
        },
      }
    }
    return {
      status: 'ok',
      requestId,
      data: {
        report,
        ambiguousSegments: report.segments.filter((s) => s.requiresReview),
        lipSyncEligibleSegments: report.segments.filter((s) => s.lipSync.eligible),
      },
    }
  }

  private handleValidateMusicSegments(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = AnalyzeMusicTrackInputSchema.parse(rawInput)
    const tracks = musicRepository.list({ projectId: input.projectId })
    const track = input.trackId
      ? tracks.find((t) => t.id === input.trackId) ?? musicRepository.get(input.trackId)
      : tracks[0] ?? null
    if (!track) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'TRACK_NOT_FOUND', message: 'Nenhuma faixa de áudio encontrada para o projeto.' },
      }
    }
    const report = musicIntelligenceRepository.getReport(track.id)
    if (!report) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'STUDY_NOT_FOUND', message: 'Nenhum Estudo Musical salvo para validar.' },
      }
    }
    const validation = validateSegmentsDeterministic(report.segments, {
      sampleRate: report.audio.sampleRate,
      totalSamplesPerChannel: report.audio.totalSamplesPerChannel,
      prepareLipSync: report.configuration.prepareLipSync,
    })
    return {
      status: validation.status === 'INVALID' ? 'conflict' : 'ok',
      requestId,
      data: { validation, segmentCount: report.segments.length },
      warnings: validation.warnings.map((w) => w.message),
    }
  }

  private async handleReanalyzeMusicSegment(
    requestId: string,
    rawInput: unknown,
  ): Promise<ToolResultEnvelope> {
    const rec = (rawInput && typeof rawInput === 'object' ? rawInput : {}) as Record<string, unknown>
    const trackId = String(rec.trackId ?? '').trim()
    const segmentId = String(rec.segmentId ?? '').trim()
    if (!trackId || !segmentId) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'INVALID_ARGS', message: 'trackId e segmentId são obrigatórios.' },
      }
    }
    const updated = await mutateIntelligentReport({
      trackId,
      action: { kind: 'reanalyze_segment', segmentId },
    })
    return {
      status: 'ok',
      requestId,
      data: {
        reportId: updated.reportId,
        segment: updated.segments.find((s) => s.id === segmentId) ?? null,
        validation: updated.validation,
      },
    }
  }

  private async handleCreateAudioCuts(rawInput: unknown): Promise<ToolResultEnvelope> {
    const input = CreateAudioCutsInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
    const executed = await executeApprovedAudioCutPlan({
      projectRootDir: rootDir,
      trackId: input.trackId,
      cuts: input.cuts.map((c) => ({
        ...c,
        editStartSec: c.editStart,
        editEndSec: c.editEnd,
        editDurationSec: c.editDuration,
        genStartSec: c.genStart,
        genEndSec: c.genEnd,
        genDurationSec: c.genDuration,
        availablePreMarginSec: c.availablePreMarginSec ?? 0,
        availablePostMarginSec: c.availablePostMarginSec ?? 0,
        appliedPreMarginSec: c.appliedPreMarginSec ?? 0,
        appliedPostMarginSec: c.appliedPostMarginSec ?? 0,
        editorialLyricExcerpt: c.editorialLyricExcerpt ?? c.lyricExcerpt,
        generationMarginLyrics: c.generationMarginLyrics ?? {
          preMarginWindowSec: [c.genStart, c.editStart] as [number, number],
          preMarginLyricBleed: '',
          postMarginWindowSec: [c.editEnd, c.genEnd] as [number, number],
          postMarginLyricBleed: '',
        },
      })),
      format: input.format,
    })
    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: executed,
      artifacts: [
        {
          id: `cuts-${input.trackId}`,
          role: 'audio_cuts_manifest',
          relativePath: executed.manifestRelativePath,
          sha256: executed.manifestSha256,
        },
      ],
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      project.id,
      'create_audio_cuts',
      response,
      input.ownerUserId,
    )
    return response
  }

  private buildOriginalityContextForProject(
    projectId: string,
    ownerUserId: string,
    includeSupersededInCurrentRun = true,
    activeRunId?: string,
  ) {
    const project = projectRepository.get(projectId)
    const channelId = project?.channelId ?? ''
    const catalogProjects = channelId
      ? projectRepository
        .list({ projectType: 'music' })
        .filter((p) => p.channelId === channelId && p.id !== projectId)
      : []

    const pastConcepts = channelId
      ? aiStudioRepository
        .listArtistPastConcepts(channelId, ownerUserId)
        .filter((c) => {
          if (c.projectId !== projectId) return true
          if (!includeSupersededInCurrentRun) return false
          return !activeRunId || c.runId === activeRunId
        })
      : []

    const rejectedEvents = channelId
      ? aiStudioRepository
        .listDecisionEvents({ ownerUserId, channelId })
        .filter((e) => e.decision === 'rejected')
      : []

    const profile = channelId
      ? aiStudioRepository.getArtistProfileByChannel(channelId, ownerUserId)
      : null
    const runs = aiStudioRepository.listRunsByProject(projectId, ownerUserId)
    const activeRun = (activeRunId ? aiStudioRepository.getRun(activeRunId) : null) ?? runs[0] ?? null

    return {
      sunoStyle: activeRun?.sunoStyle ?? '',
      registeredBandMembers: (profile?.bandMembers ?? []).map((m) => ({
        name: m.name,
        instrument: m.instrument,
      })),
      corpus: {
        previousConcepts: pastConcepts.map((c) => ({
          title: c.title,
          artisticConcept: c.artisticConcept,
          summaryScript: c.summaryScript,
        })),
        previousLocations: [
          ...catalogProjects.map((p) => `${p.name}: ${p.description}`),
          ...pastConcepts.flatMap((c) => c.locations),
        ],
        previousWardrobes: [
          ...catalogProjects.map((p) => p.description),
          ...pastConcepts.flatMap((c) => c.wardrobeLooks),
        ],
        previousScripts: [
          ...catalogProjects.map((p) => p.description),
          ...pastConcepts.map((c) => c.summaryScript).filter(Boolean),
        ],
        previousBrolls: pastConcepts.map((c) => c.brollStrategy).filter(Boolean),
        rejectedScenes: rejectedEvents.map((e) => e.reason),
        includeKnowledgeDocExemplars: true,
      },
    }
  }

  private handleCheckCreativeOriginality(
    requestId: string,
    rawInput: unknown,
  ): ToolResultEnvelope {
    const input = CheckCreativeOriginalityInputSchema.parse(rawInput)
    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }

    const ctx = this.buildOriginalityContextForProject(
      project.id,
      input.ownerUserId,
      input.includeSupersededInCurrentRun,
      input.runId,
    )

    const report = auditCreativeOriginality(
      {
        title: input.title,
        format: input.format,
        artisticConcept: input.artisticConcept,
        summaryScript: input.summaryScript,
        locations: input.locations,
        wardrobeLooks: input.wardrobeLooks,
        bandParticipation: input.bandParticipation,
        artistMovementDirection: input.artistMovementDirection,
        brollStrategy: input.brollStrategy,
        researchReferences: input.researchReferences,
        sunoStyle: ctx.sunoStyle,
        registeredBandMembers: ctx.registeredBandMembers,
      },
      ctx.corpus,
    )

    return {
      status: 'ok',
      requestId,
      data: report,
      warnings: report.approved
        ? undefined
        : [
          ...report.collisions.map((c) => c.explanation),
          ...(report.instrumentalLineupAudit.missingEligibleBandMembers.length > 0
            ? [
              `Integrantes elegíveis com instrumentos presentes na faixa ausentes sem justificativa: ${report.instrumentalLineupAudit.missingEligibleBandMembers.join(', ')}`,
            ]
            : []),
          ...(report.singerAgencyAudit.isOverlyStatic ? [report.singerAgencyAudit.notes] : []),
        ],
    }
  }

  private handleSaveCreativeConcept(rawInput: unknown): ToolResultEnvelope {
    const input = SaveCreativeConceptInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const run = aiStudioRepository.getRun(input.runId)
    if (!run || run.projectId !== project.id) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'RUN_NOT_FOUND',
          message: 'Execução AI Studio não encontrada para este projeto.',
        },
      }
    }

    const combinedBandAndMic =
      input.bandAndMicSetup?.trim() ||
      [
        input.bandParticipation ? `Banda: ${input.bandParticipation}` : '',
        input.microphoneRequirement ? `Microfone: ${input.microphoneRequirement}` : '',
      ]
        .filter(Boolean)
        .join(' | ')

    const saved = aiStudioRepository.saveConceptProposal({
      ownerUserId: input.ownerUserId,
      runId: run.id,
      projectId: project.id,
      slotIndex: input.slotIndex,
      title: input.title,
      artisticConcept: input.artisticConcept,
      format: input.format,
      musicalJustification: input.musicalJustification,
      summaryScript: input.summaryScript,
      locations: input.locations,
      wardrobeLooks: input.wardrobeLooks,
      bandParticipation: input.bandParticipation,
      microphoneRequirement: input.microphoneRequirement,
      bandAndMicSetup: combinedBandAndMic,
      cinematographyLanguage: input.cinematographyLanguage,
      artistMovementDirection: input.artistMovementDirection,
      lipsyncStrategy: input.lipsyncStrategy,
      brollStrategy: input.brollStrategy,
      editingStrategy: input.editingStrategy,
      technicalComplexity: input.technicalComplexity,
      researchReferences: input.researchReferences,
      estimatedResources: input.estimatedResources,
      ...(input.creativeDossier ? { creativeDossier: input.creativeDossier } : {}),
      ...(input.authorialProvenance ? { authorialProvenance: input.authorialProvenance } : {}),
    })

    const allActive = aiStudioRepository.listConcepts(run.id)
    const nextStatus = allActive.length >= 3 ? 'awaiting_approval' : 'proposals_ready'
    aiStudioRepository.updateRunStatus(run.id, {
      status: nextStatus,
      lastCheckpointStep: `concept_slot_${input.slotIndex}_saved`,
    })

    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
    const artifact = writeAtomicJsonArtifact(
      rootDir,
      '03_Direcao',
      `concept-slot-${input.slotIndex}-${saved.id.slice(0, 8)}.json`,
      saved,
    )

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: saved,
      artifacts: [
        {
          id: saved.id,
          role: 'creative_concept',
          relativePath: artifact.relativePath,
          sha256: artifact.sha256,
        },
      ],
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      project.id,
      'save_creative_concept',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleSaveVisualBible(rawInput: unknown): ToolResultEnvelope {
    const input = SaveVisualBibleInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const saved = aiStudioRepository.saveVisualBibleVersion({
      ownerUserId: input.ownerUserId,
      runId: input.runId,
      projectId: project.id,
      visualConceptSummary: input.visualConceptSummary,
      geographyAndFloorPlan: input.geographyAndFloorPlan,
      materialsAndPalette: input.materialsAndPalette,
      lightingDirection: input.lightingDirection,
      plausibleOpticsAndFramings: input.plausibleOpticsAndFramings,
      wardrobeByRole: input.wardrobeByRole,
      microphoneSpec: input.microphoneSpec,
      instrumentsAndLineupNote: input.instrumentsAndLineupNote,
      stagePositionsRule: input.stagePositionsRule,
      cameraRules: input.cameraRules,
      continuityRules: input.continuityRules,
      estimatedReferenceCreditsTotal: input.estimatedReferenceCreditsTotal,
      plannedReferencesCount: input.plannedReferencesCount,
      p06Dossier: (input.p06Dossier ?? null) as import('../../../shared/aiStudio/visualBible').VisualBibleP06Dossier | null,
      lockedReferenceIds: input.lockedReferenceIds,
    })

    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
    const artifact = writeAtomicJsonArtifact(
      rootDir,
      '03_Direcao',
      `visual-bible-v${saved.version}.json`,
      saved,
    )

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: saved,
      artifacts: [
        {
          id: saved.id,
          role: 'visual_bible',
          relativePath: artifact.relativePath,
          sha256: artifact.sha256,
        },
      ],
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      project.id,
      'save_visual_bible',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleLockReference(rawInput: unknown): ToolResultEnvelope {
    const input = LockReferenceInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    flowImagesRegistry.syncProjectImagesIfStale(input.projectId)

    // Aprovação visual HUMANA explícita + travamento da âncora no Motor de Dependências Visuais
    if (input.approveInDependencyGraph && input.locked) {
      if (!input.runId || !input.humanApprovalNote) {
        return {
          status: 'needs_approval',
          requestId: input.requestId,
          error: {
            code: 'HUMAN_APPROVAL_NOTE_REQUIRED',
            message:
              'A aprovação no grafo de dependências exige runId e humanApprovalNote (autorização humana explícita).',
          },
        }
      }
      const graphRecord = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
      const graphNode = graphRecord
        ? Object.values(graphRecord.graph.nodes).find(
          (n) => n.refId === input.referenceId || n.flowImageMetaId === input.referenceId,
        )
        : undefined
      if (!graphRecord || !graphNode || !graphNode.currentLocalPath) {
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'REFERENCE_NOT_FOUND_IN_GRAPH',
            message: `Referência "${input.referenceId}" não encontrada (ou sem arquivo gerado) no grafo desta run.`,
          },
        }
      }
      const diskSha256 = crypto
        .createHash('sha256')
        .update(fs.readFileSync(graphNode.currentLocalPath))
        .digest('hex')
      let approved: ReturnType<typeof approveAndLockReferenceInGraph>
      try {
        approved = approveAndLockReferenceInGraph(graphRecord.graph, {
          refId: graphNode.refId,
          humanAuthorizationNote: input.humanApprovalNote,
          diskSha256,
          approvalMode: input.approvalMode,
          aestheticCaveats: input.aestheticCaveats,
          allowRevisionOverride: input.allowRevisionOverride,
        })
      } catch (err) {
        return {
          status: 'conflict',
          requestId: input.requestId,
          error: {
            code: 'REFERENCE_APPROVAL_REJECTED',
            message: err instanceof Error ? err.message : String(err),
          },
        }
      }
      aiStudioRepository.saveVisualDependencyGraph({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        graph: approved.nextGraph,
        flowProjectId: graphRecord.flowProjectId,
        flowProjectTitle: graphRecord.flowProjectTitle,
      })
      const metaId = graphNode.flowImageMetaId
      if (metaId) {
        flowImagesRegistry.updateImageMeta(metaId, { approvalStatus: 'approved', reusable: true })
        aiStudioRepository.setReferenceLocked(input.projectId, metaId, true)
      }
      aiStudioRepository.recordDecisionEvent({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        targetKind: 'reference',
        targetId: graphNode.refId,
        decision: 'approved',
        reason: input.humanApprovalNote,
        diff: {
          version: graphNode.currentVersion,
          sha256: graphNode.currentSha256,
          locked: true,
          approvalMode: approved.updatedNode.humanApprovalMode ?? 'approved',
          allowRevisionOverride: Boolean(input.allowRevisionOverride),
          aestheticCaveats: approved.updatedNode.approvedAestheticCaveats ?? [],
          authoritativeVisualTruth: approved.updatedNode.authoritativeVisualTruth === true,
        },
        actor: 'user',
      })
      const lockedProject = projectRepository.get(input.projectId)
      if (lockedProject?.projectFolderPath?.trim()) {
        writeAtomicJsonArtifact(
          path.resolve(lockedProject.projectFolderPath),
          '04_Referencias',
          'DEPENDENCY_GRAPH_STATE.json',
          {
            projectId: input.projectId,
            runId: input.runId,
            flowProjectId: graphRecord.flowProjectId,
            flowProjectTitle: graphRecord.flowProjectTitle,
            savedAt: new Date().toISOString(),
            graph: approved.nextGraph,
          },
        )
      }
      const approvalResponse: ToolResultEnvelope = {
        status: 'ok',
        requestId: input.requestId,
        data: {
          referenceId: graphNode.refId,
          flowImageMetaId: metaId,
          locked: true,
          visuallyApprovedByHuman: true,
          approvalMode: approved.updatedNode.humanApprovalMode ?? 'approved',
          allowRevisionOverride: Boolean(input.allowRevisionOverride),
          authoritativeVisualTruth: approved.updatedNode.authoritativeVisualTruth === true,
          version: graphNode.currentVersion,
          sha256: graphNode.currentSha256,
          localPath: graphNode.currentLocalPath,
        },
      }
      aiStudioRepository.saveIdempotentResponse(
        input.requestId,
        input.projectId,
        'lock_reference',
        approvalResponse,
        input.ownerUserId,
      )
      return approvalResponse
    }
    const ok = aiStudioRepository.setReferenceLocked(
      input.projectId,
      input.referenceId,
      input.locked,
    )
    if (!ok) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'REFERENCE_NOT_FOUND',
          message: `Referência "${input.referenceId}" não encontrada neste projeto.`,
        },
      }
    }
    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: { referenceId: input.referenceId, locked: input.locked },
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      input.projectId,
      'lock_reference',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleValidateScenePrompts(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = ValidateScenePromptsInputSchema.parse(rawInput)
    const result = validateScenePromptsBatch({
      format: input.format,
      linkedTagNames: input.linkedTagNames,
      scenes: input.scenes,
    })

    const project = projectRepository.get(input.projectId)
    const ownerUserId =
      typeof (rawInput as { ownerUserId?: unknown })?.ownerUserId === 'string'
        ? String((rawInput as { ownerUserId?: string }).ownerUserId)
        : 'local_default'
    const artistProfile = project?.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
      : null
    const otherArtistProfiles = aiStudioRepository
      .listAllArtistProfiles(ownerUserId)
      .filter((p) => !project?.channelId || p.channelId !== project.channelId)
    const activeRun = aiStudioRepository.listRunsByProject(input.projectId, ownerUserId)[0] ?? null
    const visualBible = activeRun ? aiStudioRepository.getLatestVisualBible(activeRun.id) : null

    const continuity = auditVisualContinuity({
      artistProfile,
      otherArtistProfiles,
      visualBible,
      scenes: input.scenes.map((s) => ({
        sceneNumber: s.sceneNumber,
        sceneKind: s.sceneKind,
        requiresLipSync: s.requiresLipSync,
        performanceMode: s.performanceMode,
        framing: s.framing,
        flowPrompt: s.flowPrompt,
        ltxPrompt: s.ltxPrompt,
        veoPrompt: s.veoPrompt,
      })),
    })

    for (const ci of continuity.issues) {
      if (ci.rule === 'lipsync_framing') continue
      result.issues.push({
        sceneNumber: ci.sceneNumber,
        target: 'continuity',
        severity: ci.severity,
        code: ci.code,
        message: ci.message,
      })
    }
    result.passed = !result.issues.some((i) => i.severity === 'error')

    return {
      status: 'ok',
      requestId,
      data: {
        ...result,
        continuityAudit: continuity,
      },
      warnings: result.issues
        .filter((i) => i.severity === 'warning')
        .map((i) => `Cena ${i.sceneNumber}: ${i.message}`),
    }
  }

  private handleSaveControlArtifact(rawInput: unknown): ToolResultEnvelope {
    const input = SaveControlArtifactInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
    resolveSafeProjectPath(rootDir, path.join(input.subdir, input.fileName))
    const written = writeAtomicJsonArtifact(rootDir, input.subdir, input.fileName, input.payload)

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: { relativePath: written.relativePath, sha256: written.sha256 },
      artifacts: [
        {
          id: input.requestId,
          role: input.subdir,
          relativePath: written.relativePath,
          sha256: written.sha256,
        },
      ],
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      project.id,
      'save_control_artifact',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleSaveTextArtifact(rawInput: unknown): ToolResultEnvelope {
    const input = SaveTextArtifactInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
    const written = writeAtomicTextArtifact(rootDir, input.subdir, input.fileName, input.content)

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: {
        relativePath: written.relativePath,
        sha256: written.sha256,
        bytes: written.bytes,
      },
      artifacts: [
        {
          id: input.requestId,
          role: input.subdir,
          relativePath: written.relativePath,
          sha256: written.sha256,
        },
      ],
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      project.id,
      'save_text_artifact',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleSaveStoryboardScenes(rawInput: unknown): ToolResultEnvelope {
    const input = SaveStoryboardScenesInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }

    const dbSummary = aiStudioRepository.saveStoryboardScenes({
      ownerUserId: input.ownerUserId,
      runId: input.runId,
      projectId: project.id,
      scenes: input.scenes.map((sc) => ({
        sceneId: sc.sceneId,
        sceneNumber: sc.sceneNumber,
        sceneKind: sc.sceneKind,
        intervalClass: sc.intervalClass,
        requiresLipSync: sc.requiresLipSync,
        editStartSec: sc.editStartSec,
        editEndSec: sc.editEndSec,
        genStartSec: sc.genStartSec,
        genEndSec: sc.genEndSec,
        syncOffsetSec: sc.syncOffsetSec,
        flowPrompt: sc.flowPrompt,
        ltxPrompt: sc.ltxPrompt,
        veoPrompt: sc.veoPrompt,
        status: sc.promptStatus,
        attributes: sc,
      })),
    })

    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
    const artifact = writeAtomicJsonArtifact(
      rootDir,
      '03_Direcao',
      'STORYBOARD_COMPLETO.json',
      {
        projectId: project.id,
        runId: input.runId,
        savedAt: new Date().toISOString(),
        referenceVerificationStatus: 'all_planned_not_yet_rendered',
        promptVerificationStatus: 'provisional_pending_reference_render',
        summary: dbSummary,
        scenes: input.scenes,
      },
    )

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: {
        ...dbSummary,
        storyboardArtifact: artifact.relativePath,
        sha256: artifact.sha256,
      },
      artifacts: [
        {
          id: `storyboard-${input.runId.slice(0, 8)}`,
          role: 'storyboard_complete',
          relativePath: artifact.relativePath,
          sha256: artifact.sha256,
        },
      ],
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      project.id,
      'save_storyboard_scenes',
      response,
      input.ownerUserId,
    )
    return response
  }

  private async handlePrepareEditorPlaceholderTimeline(rawInput: unknown): Promise<ToolResultEnvelope> {
    const input = PrepareEditorPlaceholderTimelineInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const track = musicRepository.get(input.trackId)
    if (!track) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'TRACK_NOT_FOUND', message: 'Faixa de áudio master não encontrada.' },
      }
    }

    const masterInfo = inspectTrackMasterFirst({
      originalPath: track.originalPath,
      previewPath: track.previewPath,
      dbDurationSec: track.duration,
    })
    const masterDurationSec = masterInfo.masterDurationSec
    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)

    let editorProject = editorRepository.findByMusicProjectId(project.id)
    if (!editorProject) {
      editorProject = editorRepository.createProject({
        name: `${input.projectTitle} [AI Studio — Plano Placeholder]`,
        aspect: '16:9',
        musicProjectId: project.id,
        musicTrackId: track.id,
        channelId: project.channelId,
      })
    }

    const ensureEditorAsset = (opts: {
      kind: 'audio' | 'image' | 'video'
      origin: 'file' | 'lipsync'
      name: string
      sourcePath: string
      duration: number
      width: number
      height: number
      fps: number
      hasAudio: boolean
    }) => {
      const existing = editorRepository.findAssetBySource(editorProject!.id, opts.sourcePath)
      if (existing) return existing
      return editorRepository.createAsset({
        projectId: editorProject!.id,
        ...opts,
      })
    }

    // 1. Áudio Master Original intacto
    const masterAudioAsset = ensureEditorAsset({
      kind: 'audio',
      origin: 'file',
      name: `MASTER ORIGINAL — ${path.basename(track.originalPath)}`,
      sourcePath: track.originalPath,
      duration: masterDurationSec,
      width: 0,
      height: 0,
      fps: 0,
      hasAudio: true,
    })

    // 2. Marca d'água profissional de assinatura do artista em PNG RGBA transparente
    let watermarkAsset: typeof masterAudioAsset
    let watermarkSpec: EditorWatermark
    try {
      const wmBuilt = await buildVideoWatermark(editorProject, {
        artistName: input.watermarkLabel,
        songTitle: project.name?.trim() || null,
        outputDir: path.join(rootDir, '08_Editor', 'watermarks'),
      })
      watermarkAsset = wmBuilt.asset
      watermarkSpec = wmBuilt.watermark
    } catch {
      const wmSvg = writeAtomicTextArtifact(
        rootDir,
        '08_Editor',
        'placeholders/watermark_placeholder.svg',
        `<svg xmlns="http://www.w3.org/2000/svg" width="420" height="80" viewBox="0 0 420 80">
  <rect width="420" height="80" rx="10" fill="#141414" fill-opacity="0.65"/>
  <text x="210" y="47" font-family="sans-serif" font-size="20" fill="#f2eadf" text-anchor="middle">${input.watermarkLabel.replace(/[<>&"]/g, '')}</text>
</svg>`,
      )
      watermarkAsset = ensureEditorAsset({
        kind: 'image',
        origin: 'file',
        name: `Marca d'água · ${input.watermarkLabel}`,
        sourcePath: wmSvg.absolutePath,
        duration: 5,
        width: 420,
        height: 80,
        fps: 24,
        hasAudio: false,
      })
      watermarkSpec = {
        id: createEditorId(),
        assetId: watermarkAsset.id,
        corner: 'top-right',
        scale: 0.165,
        opacity: 0.84,
        margin: 0.03,
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      }
    }

    // 3. Trilhas estruturais na ordem exata de composição (topo -> base)
    const titlesTrack = makeTrack('text', 'Abertura e Encerramento (Títulos)')
    const captionsTrack = makeTrack('text', 'Legendas Sincronizadas (Letra Oficial PT-BR)')
    const colorEffectTrack = makeTrack('effect', 'Correção de Cor & Acabamento Cinematográfico')
    const brollTrack = makeTrack('video', 'B-Roll Complementar (Placeholders Veo3 — Não Gerados)')
    const vocalBaseTrack = makeTrack('video', 'Vídeo Principal LipSync (Placeholders LTX-2.3 — Não Gerados)')
    const masterAudioTrack = {
      ...makeTrack('audio', 'Áudio Master Original (48kHz Intacto — Protegido)'),
      locked: true,
    }

    const clips: EditorClip[] = []

    // Clipe do Áudio Master Original bloqueado contra mutação acidental
    clips.push({
      id: createEditorId(),
      assetId: masterAudioAsset.id,
      trackId: masterAudioTrack.id,
      start: 0,
      inPoint: 0,
      outPoint: masterDurationSec,
      sourceDuration: masterDurationSec,
      volume: 1,
      muted: false,
      fit: 'cover',
      scale: 1,
      opacity: 1,
      fadeIn: 0,
      fadeOut: 1.5,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      role: 'media',
      effectId: null,
      text: null,
      locked: true,
    })

    // Clipes Placeholder de Cortes Vocais/Banda respeitando start=editStartSec e inPoint=syncOffsetSec!
    let placeholderAssetCount = 1 // watermark
    for (const vc of input.vocalCuts) {
      const pad = String(vc.sceneNumber).padStart(2, '0')
      const editDur = Number((vc.editEndSec - vc.editStartSec).toFixed(3))
      const svgFile = writeAtomicTextArtifact(
        rootDir,
        '08_Editor',
        `placeholders/vocal_${pad}_${vc.sceneId}.svg`,
        `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">
  <rect width="1920" height="1080" fill="#1e1b18"/>
  <rect x="60" y="60" width="1800" height="960" fill="none" stroke="#c89d6c" stroke-width="4" stroke-dasharray="16 12"/>
  <text x="960" y="430" font-family="sans-serif" font-size="44" font-weight="bold" fill="#f5efe6" text-anchor="middle">[PLACEHOLDER — VIDEO AINDA NAO GERADO]</text>
  <text x="960" y="520" font-family="sans-serif" font-size="34" fill="#d8b994" text-anchor="middle">${vc.sceneId.replace(/[<>&"]/g, '')} · ${vc.label.replace(/[<>&"]/g, '').slice(0, 72)}</text>
  <text x="960" y="605" font-family="monospace" font-size="28" fill="#a8b5bd" text-anchor="middle">edit=[${vc.editStartSec.toFixed(2)}s..${vc.editEndSec.toFixed(2)}s] (${editDur.toFixed(2)}s) | syncOffsetSec=${vc.syncOffsetSec.toFixed(3)}s | genDur=${vc.genDurationSec.toFixed(2)}s</text>
</svg>`,
      )
      const asset = ensureEditorAsset({
        kind: 'image',
        origin: 'lipsync',
        name: `[PLACEHOLDER LIPSYNC #${pad}] ${vc.sceneId} (offset ${vc.syncOffsetSec.toFixed(2)}s)`,
        sourcePath: svgFile.absolutePath,
        duration: vc.genDurationSec,
        width: 1920,
        height: 1080,
        fps: 24,
        hasAudio: false,
      })
      placeholderAssetCount += 1

      clips.push({
        id: createEditorId(),
        assetId: asset.id,
        trackId: vocalBaseTrack.id,
        start: Number(vc.editStartSec.toFixed(3)),
        inPoint: Number(vc.syncOffsetSec.toFixed(3)),
        outPoint: Number((vc.syncOffsetSec + editDur).toFixed(3)),
        sourceDuration: null,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: vc.sceneNumber === 1 ? 1.2 : 0,
        fadeOut: vc.editEndSec >= masterDurationSec - 0.1 ? 1.8 : 0,
        effects: [{ id: 'warm-cinema-lut', intensity: 0.35 }],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        transitionOut:
          vc.transitionOutType === 'dissolve' && vc.transitionDurationSec > 0
            ? { id: 'cross-dissolve', duration: vc.transitionDurationSec }
            : null,
        role: 'media',
        effectId: null,
        text: null,
      })
    }

    // Clipes Placeholder de B-Rolls em Overlay (acima da trilha vocal base, preservando sincronismo labial embaixo!)
    for (const br of input.brollOverlays) {
      const pad = String(br.sceneNumber).padStart(2, '0')
      const svgFile = writeAtomicTextArtifact(
        rootDir,
        '08_Editor',
        `placeholders/broll_${pad}_${br.sceneId}.svg`,
        `<svg xmlns="http://www.w3.org/2000/svg" width="1920" height="1080" viewBox="0 0 1920 1080">
  <rect width="1920" height="1080" fill="#172026"/>
  <rect x="60" y="60" width="1800" height="960" fill="none" stroke="#7aa2b8" stroke-width="4" stroke-dasharray="16 12"/>
  <text x="960" y="430" font-family="sans-serif" font-size="44" font-weight="bold" fill="#eaf2f5" text-anchor="middle">[PLACEHOLDER B-ROLL VEO3 — NAO GERADO]</text>
  <text x="960" y="520" font-family="sans-serif" font-size="34" fill="#9cc3d8" text-anchor="middle">${br.sceneId.replace(/[<>&"]/g, '')} · ${br.label.replace(/[<>&"]/g, '').slice(0, 72)}</text>
  <text x="960" y="605" font-family="monospace" font-size="28" fill="#c7d5dd" text-anchor="middle">overlay=[${br.timelineStartSec.toFixed(2)}s..${(br.timelineStartSec + br.durationSec).toFixed(2)}s] | fadeIn=${br.fadeInSec}s | fadeOut=${br.fadeOutSec}s</text>
</svg>`,
      )
      const asset = ensureEditorAsset({
        kind: 'image',
        origin: 'file',
        name: `[PLACEHOLDER B-ROLL #${pad}] ${br.sceneId}`,
        sourcePath: svgFile.absolutePath,
        duration: br.durationSec,
        width: 1920,
        height: 1080,
        fps: 24,
        hasAudio: false,
      })
      placeholderAssetCount += 1

      clips.push({
        id: createEditorId(),
        assetId: asset.id,
        trackId: brollTrack.id,
        start: Number(br.timelineStartSec.toFixed(3)),
        inPoint: Number(br.inPointSec.toFixed(3)),
        outPoint: Number((br.inPointSec + br.durationSec).toFixed(3)),
        sourceDuration: null,
        volume: 0,
        muted: true,
        fit: 'cover',
        scale: 1,
        opacity: 1,
        fadeIn: br.fadeInSec,
        fadeOut: br.fadeOutSec,
        effects: [{ id: 'warm-cinema-lut', intensity: 0.35 }],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'media',
        effectId: null,
        text: null,
      })
    }

    // Camada global de Correção de Cor e Textura Orgânica
    clips.push({
      id: createEditorId(),
      assetId: '',
      trackId: colorEffectTrack.id,
      start: 0,
      inPoint: 0,
      outPoint: masterDurationSec,
      sourceDuration: null,
      volume: 0,
      muted: true,
      fit: 'cover',
      scale: 1,
      opacity: 0.4,
      fadeIn: 0,
      fadeOut: 0,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      role: 'effect',
      effectId: 'cinema-warm-ochre-dusk',
      text: null,
    })

    // Abertura e Encerramento
    clips.push({
      id: createEditorId(),
      assetId: '',
      trackId: titlesTrack.id,
      start: 1.2,
      inPoint: 0,
      outPoint: 7.2,
      sourceDuration: null,
      volume: 0,
      muted: true,
      fit: 'contain',
      scale: 1,
      opacity: 0.92,
      fadeIn: 1.0,
      fadeOut: 1.2,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      role: 'text',
      effectId: null,
      text: {
        templateId: 'cinema-minimal-title',
        title: input.openingTitleText,
        subtitle: 'Direção Cinematográfica Híbrida · Presença Sem Alarde (Plano Placeholder)',
        motionId: null,
        xPercent: 50,
        yPercent: 82,
        align: 'center',
        titleStyle: { fontSizePercent: 4.4, color: '#F5EFE6' },
        subtitleStyle: { fontSizePercent: 2.3, color: '#D4C3AE' },
        showPlate: false,
      },
    })

    const outroStart = Math.max(0, Number((masterDurationSec - 10.5).toFixed(3)))
    clips.push({
      id: createEditorId(),
      assetId: '',
      trackId: titlesTrack.id,
      start: outroStart,
      inPoint: 0,
      outPoint: Number((masterDurationSec - 1.2).toFixed(3)),
      sourceDuration: null,
      volume: 0,
      muted: true,
      fit: 'contain',
      scale: 1,
      opacity: 0.88,
      fadeIn: 1.2,
      fadeOut: 1.5,
      effects: [],
      animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
      role: 'text',
      effectId: null,
      text: {
        templateId: 'cinema-minimal-closing',
        title: input.closingCreditText,
        subtitle: 'Daniel de Jesus',
        motionId: null,
        xPercent: 50,
        yPercent: 84,
        align: 'center',
        titleStyle: { fontSizePercent: 3.4, color: '#F5EFE6' },
        subtitleStyle: { fontSizePercent: 2.2, color: '#D4C3AE' },
        showPlate: false,
      },
    })

    // Legendas sincronizadas na trilha de texto dedicada
    const effectiveCaptions =
      input.captions.length > 0
        ? input.captions
        : (track.captions ?? []).filter(
          (c) => !/amara\.org|subtitles by|transcri[çc][ãa]o/i.test(c.text),
        )
    for (const cap of effectiveCaptions) {
      if (cap.end <= cap.start) continue
      clips.push({
        id: createEditorId(),
        assetId: '',
        trackId: captionsTrack.id,
        start: Number(cap.start.toFixed(3)),
        inPoint: 0,
        outPoint: Number((cap.end - cap.start).toFixed(3)),
        sourceDuration: null,
        volume: 0,
        muted: true,
        fit: 'contain',
        scale: 1,
        opacity: 0.96,
        fadeIn: 0.12,
        fadeOut: 0.12,
        effects: [],
        animation: { ...EDITOR_DEFAULT_CLIP_ANIMATION },
        role: 'text',
        effectId: null,
        text: {
          templateId: 'subtitle-clean-cinema',
          title: cap.text,
          subtitle: '',
          motionId: null,
          xPercent: 50,
          yPercent: 90,
          align: 'center',
          titleStyle: { fontSizePercent: 3.6, color: '#FAF6F0' },
          subtitleStyle: null,
          showPlate: false,
        },
      })
    }

    const timeline: EditorTimeline = {
      aspect: '16:9',
      fps: 24,
      tracks: [
        titlesTrack,
        captionsTrack,
        colorEffectTrack,
        brollTrack,
        vocalBaseTrack,
        masterAudioTrack,
      ],
      clips,
      watermarks: [watermarkSpec],
    }

    const versionedBefore = aiStudioRepository.getEditorTimelineWithVersion(editorProject.id)!
    const committed = aiStudioRepository.commitEditorTimelineOptimistic({
      editorProjectId: editorProject.id,
      expectedVersion: versionedBefore.version,
      nextTimeline: timeline,
    })
    if (!committed.ok) {
      return {
        status: 'conflict',
        requestId: input.requestId,
        error: {
          code: 'TIMELINE_VERSION_CONFLICT',
          message: 'Conflito otimista ao preparar timeline placeholder.',
        },
      }
    }

    const allAssets = editorRepository.listAssets(editorProject.id)
    const assetsMap = new Map(
      allAssets.map((a) => [a.id, { ...a, available: fs.existsSync(a.sourcePath) }]),
    )
    const validation = validateTimelineAgainstMaster({
      timeline,
      assetsById: assetsMap,
      expectedMasterDuration: masterDurationSec,
    })

    const planArtifact = writeAtomicJsonArtifact(
      rootDir,
      '08_Editor',
      'PLANO_EDICAO_ESTRUTURAL.json',
      {
        editorProjectId: editorProject.id,
        projectId: project.id,
        runId: input.runId,
        trackId: track.id,
        timelineVersion: committed.newVersion,
        isPlaceholderPlanOnly: true,
        realAudiovisualEditCompleted: false,
        masterAudio: {
          fileName: path.basename(track.originalPath),
          durationSec: masterDurationSec,
          sampleRateHz: masterInfo.masterSampleRateHz,
          channels: masterInfo.masterChannels,
          lockedInTimeline: true,
        },
        colorGradingLook: input.colorGradingLook,
        exportPreset: {
          format: 'mp4',
          resolution: input.exportResolution,
          dimensions: '1920x1080',
          fps: 24,
          videoCodec: 'H.264 High Profile (CRF 18)',
          audioCodec: 'AAC 320 kbps / PCM Master Copy',
          maxQuality: true,
          videoOnly: false,
        },
        counts: {
          tracks: timeline.tracks.length,
          totalClips: timeline.clips.length,
          vocalPlaceholderClips: input.vocalCuts.length,
          brollPlaceholderClips: input.brollOverlays.length,
          captionClips: effectiveCaptions.length,
          placeholderAssetsOnDisk: placeholderAssetCount,
        },
        validation,
      },
    )

    aiStudioRepository.updateRunStatus(input.runId, {
      lastCheckpointStep: 'editing_placeholder_plan_ready',
    })

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: {
        editorProjectId: editorProject.id,
        timelineVersion: committed.newVersion,
        isPlaceholderPlanOnly: true,
        realAudiovisualEditCompleted: false,
        masterDurationSec,
        placeholderAssetsCreated: placeholderAssetCount,
        validation,
        planArtifact: planArtifact.relativePath,
      },
      artifacts: [
        {
          id: `editor-plan-${editorProject.id.slice(0, 8)}`,
          role: 'editor_placeholder_plan',
          relativePath: planArtifact.relativePath,
          sha256: planArtifact.sha256,
        },
      ],
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      project.id,
      'prepare_editor_placeholder_timeline',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleTimelineApplyPatch(rawInput: unknown, direction?: ExecutionAuthContext['editorDirectionContext']): ToolResultEnvelope {
    const normalizedRaw =
      rawInput && typeof rawInput === 'object' && Array.isArray((rawInput as Record<string, unknown>).operations)
        ? {
            ...(rawInput as Record<string, unknown>),
            operations: ((rawInput as Record<string, unknown>).operations as unknown[]).map((op) => {
              if (
                op &&
                typeof op === 'object' &&
                (op as Record<string, unknown>).op === 'add_text_overlay' &&
                (op as Record<string, unknown>).durationSec === undefined &&
                typeof (op as Record<string, unknown>).duration === 'number'
              ) {
                const { duration, ...rest } = op as Record<string, unknown>
                return { ...rest, durationSec: duration }
              }
              return op
            }),
          }
        : rawInput
    const input = TimelineApplyPatchInputSchema.parse(clampTimelineToolReason(normalizedRaw))
    const payloadHash = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          projectId: input.projectId,
          editorProjectId: input.editorProjectId,
          expectedVersion: input.expectedVersion,
          operations: input.operations,
          reason: input.reason,
        }),
      )
      .digest('hex')
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) {
      const cachedData =
        cached.data && typeof cached.data === 'object'
          ? (cached.data as Record<string, unknown>)
          : null
      if (typeof cachedData?.payloadHash === 'string' && cachedData.payloadHash !== payloadHash) {
        return {
          status: 'conflict',
          requestId: input.requestId,
          error: {
            code: 'IDEMPOTENCY_PAYLOAD_CONFLICT',
            message:
              'Este requestId já foi utilizado para outro patch de timeline com payload distinto. Gere um novo requestId.',
          },
        }
      }
      return cached
    }

    const editorProject = editorRepository.getProject(input.editorProjectId)
    let project = projectRepository.get(input.projectId)
    if (!project && editorProject && input.projectId === editorProject.id && editorProject.musicProjectId) {
      project = projectRepository.get(editorProject.musicProjectId)
    }
    const isValidEditorTarget =
      Boolean(editorProject) &&
      (Boolean(project) || input.projectId === editorProject!.id)
    if (!isValidEditorTarget) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }

    const versioned = aiStudioRepository.getEditorTimelineWithVersion(input.editorProjectId)
    if (!versioned) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'EDITOR_PROJECT_NOT_FOUND', message: 'Projeto do Editor não encontrado.' },
      }
    }

    if (versioned.version !== input.expectedVersion) {
      return {
        status: 'conflict',
        requestId: input.requestId,
        error: {
          code: 'TIMELINE_VERSION_CONFLICT',
          message: `A timeline foi alterada manualmente (versão atual ${versioned.version}, esperada ${input.expectedVersion}). Recarregue com get_timeline antes de aplicar novo patch.`,
        },
        data: { currentVersion: versioned.version },
      }
    }

    const assets = editorRepository.listAssets(input.editorProjectId)
    const assetsById = new Map(assets.map((a) => [a.id, a]))

    const patched = applyTimelinePatchOperations({
      timeline: versioned.timeline,
      assetsById,
      operations: input.operations,
      authority: direction?.fullEditAuthority && direction.editorProjectId === input.editorProjectId ? 'full' : 'protected',
      titleIdentity: {
        song: editorProject?.musicName,
        artist: editorProject?.channelName,
        artistMetadata: editorProject?.channelId ? aiStudioRepository.getArtistProfileByChannel(editorProject.channelId,
          input.ownerUserId)?.artisticMetadata : undefined,
      },
    })

    const targetProjectId = project?.id ?? editorProject!.id
    const rootDir = resolveProjectWorkspaceRoot(targetProjectId, project?.projectFolderPath ?? null)
    const snapshotArtifact = writeAtomicJsonArtifact(
      rootDir,
      '08_Editor',
      `snapshot-v${versioned.version}-before-${input.requestId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24)}.json`,
      {
        editorProjectId: input.editorProjectId,
        previousVersion: versioned.version,
        reason: input.reason,
        timeline: versioned.timeline,
        savedAt: new Date().toISOString(),
      },
    )
    const savedSnapshot = editorRepository.saveTimelineSnapshot({
      projectId: input.editorProjectId,
      version: versioned.version,
      label: input.reason,
      timeline: versioned.timeline,
      requestId: input.requestId,
      actor: 'agent',
    })

    const committed = aiStudioRepository.commitEditorTimelineOptimistic({
      editorProjectId: input.editorProjectId,
      expectedVersion: input.expectedVersion,
      nextTimeline: patched.timeline,
    })

    if (!committed.ok) {
      return {
        status: 'conflict',
        requestId: input.requestId,
        error: {
          code: 'TIMELINE_VERSION_CONFLICT',
          message: `Conflito concorrente ao gravar timeline (versão atual ${committed.currentVersion}).`,
        },
      }
    }

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: {
        editorProjectId: input.editorProjectId,
        previousVersion: versioned.version,
        newVersion: committed.newVersion,
        touchedClipIds: patched.touchedClipIds,
        diffSummary: patched.diffSummary,
        snapshotId: savedSnapshot.snapshotId,
        rollbackSnapshot: snapshotArtifact.relativePath,
        payloadHash,
      },
      artifacts: [
        {
          id: `snap-v${versioned.version}`,
          role: 'timeline_rollback_snapshot',
          relativePath: snapshotArtifact.relativePath,
          sha256: snapshotArtifact.sha256,
        },
      ],
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      targetProjectId,
      'timeline_apply_patch',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleTimelineValidate(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = GetProjectInputSchema.parse(rawInput)
    const editorProject =
      editorRepository.findByMusicProjectId(input.projectId) ??
      editorRepository.getProject(input.projectId)
    if (!editorProject) {
      return {
        status: 'fatal_error',
        requestId,
        error: { code: 'EDITOR_PROJECT_NOT_FOUND', message: 'Projeto do Editor não encontrado.' },
      }
    }
    const assets = editorRepository.listAssets(editorProject.id)
    const assetsById = new Map(
      assets.map((a) => [a.id, { ...a, available: fs.existsSync(a.sourcePath) }]),
    )
    const track = editorProject.musicTrackId ? musicRepository.get(editorProject.musicTrackId) : null
    const report = validateTimelineAgainstMaster({
      timeline: editorProject.timeline,
      assetsById,
      expectedMasterDuration: track?.duration ?? null,
    })
    return {
      status: 'ok',
      requestId,
      data: report,
      warnings: report.issues.filter((i) => i.severity === 'warning').map((i) => i.message),
    }
  }

  private handleInitVisualDependencyGraph(rawInput: unknown): ToolResultEnvelope {
    const input = InitVisualDependencyGraphInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }
    const profile = aiStudioRepository.getArtistProfileByChannel(input.channelId, input.ownerUserId)
    const extractedSingerFace =
      profile?.characterSheetAnalysis?.crops.find(
        (c) => c.kind === 'singer_face_closeup' && fs.existsSync(c.cropPath),
      )?.cropPath ?? ''
    const singerPrimaryCandidate =
      profile?.primaryOfficialImagePath?.trim() ||
      extractedSingerFace ||
      profile?.permanentCharacterSheetPath?.trim() ||
      profile?.basePhotoPaths[0]?.trim() ||
      ''
    if (!profile || !singerPrimaryCandidate) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'PERMANENT_ARTIST_ASSETS_MISSING',
          message: 'Perfil de identidade permanente do cantor não encontrado ou sem foto oficial principal cadastrada.',
        },
      }
    }

    const singerPhotoPath = path.resolve(singerPrimaryCandidate)
    if (!fs.existsSync(singerPhotoPath)) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'PERMANENT_ASSET_FILE_MISSING',
          message: `Arquivo físico da imagem oficial principal do artista não existe em disco (${singerPhotoPath}).`,
        },
      }
    }

    const singerBuf = fs.readFileSync(singerPhotoPath)
    const singerSha256 = crypto.createHash('sha256').update(singerBuf).digest('hex')

    const dbScenes = aiStudioRepository.listStoryboardScenes(input.runId, input.ownerUserId)
    const storyboardScenes = dbScenes.map((s) => ({
      sceneId: s.id,
      plannedReferences: Array.isArray(s.attributes?.plannedReferences)
        ? (s.attributes.plannedReferences as string[])
        : [],
    }))

    const usesPilotBarulhoTemplate =
      storyboardScenes.some((s) =>
        s.plannedReferences.some((r) => r === '[cenario_alpendre_a]' || r === '[osvaldo]'),
      ) ||
      (/barulho\s+que\s+ele\s+fez/i.test(project.name) &&
        profile.bandMembers.length > 0 &&
        /daniel\s+de\s+jesus/i.test(profile.stageName))

    let graph: ReturnType<typeof buildBarulhoQueEleFezDependencyGraph>
    let bandSha256: string | null = null

    if (usesPilotBarulhoTemplate) {
      const bandPhotoCandidate =
        profile.permanentBandSheetPath?.trim() ||
        profile.bandGroupReferencePaths?.[0]?.trim() ||
        profile.bandMembers
          .flatMap((m) => [
            m.primaryImagePath,
            m.extractedFaceCropPath,
            m.characterSheetPath,
            ...m.basePhotoPaths,
          ])
          .find((p) => Boolean(p?.trim()))
      if (!bandPhotoCandidate) {
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'PERMANENT_BAND_ASSETS_MISSING',
            message: 'Foto base permanente da banda não encontrada no perfil do artista.',
          },
        }
      }
      const bandPhotoPath = path.resolve(bandPhotoCandidate)
      if (!fs.existsSync(bandPhotoPath)) {
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'PERMANENT_ASSET_FILE_MISSING',
            message: 'Arquivos físicos de identidade permanente do cantor ou da banda não existem em disco.',
          },
        }
      }
      const bandBuf = fs.readFileSync(bandPhotoPath)
      bandSha256 = crypto.createHash('sha256').update(bandBuf).digest('hex')

      graph = buildBarulhoQueEleFezDependencyGraph({
        projectId: project.id,
        runId: input.runId,
        permanentSingerAsset: {
          localPath: singerPhotoPath,
          sha256: singerSha256,
          fileSize: singerBuf.length,
        },
        permanentBandAsset: {
          localPath: bandPhotoPath,
          sha256: bandSha256,
          fileSize: bandBuf.length,
        },
        storyboardScenes,
      })
    } else {
      const permanentBandAssets: Array<{
        memberId?: string
        name: string
        musicalRole?: string
        officialInstrument?: string
        localPath: string
        sha256: string
        fileSize: number
      }> = []
      for (const m of profile.bandMembers) {
        const candidate =
          m.primaryImagePath?.trim() ||
          m.extractedFaceCropPath?.trim() ||
          m.characterSheetPath?.trim() ||
          m.extractedBodyInstrumentCropPath?.trim() ||
          m.basePhotoPaths.find((p) => Boolean(p?.trim())) ||
          profile.permanentBandSheetPath?.trim() ||
          profile.bandGroupReferencePaths?.[0]?.trim()
        if (!candidate) continue
        const resolvedMemberPath = path.resolve(candidate)
        if (!fs.existsSync(resolvedMemberPath)) continue
        const mBuf = fs.readFileSync(resolvedMemberPath)
        const mSha = crypto.createHash('sha256').update(mBuf).digest('hex')
        if (!bandSha256) bandSha256 = mSha
        permanentBandAssets.push({
          memberId: m.id,
          name: m.name,
          musicalRole: m.musicalRole,
          officialInstrument: m.officialInstrument ?? m.instrument,
          localPath: resolvedMemberPath,
          sha256: mSha,
          fileSize: mBuf.length,
        })
      }
      if (profile.bandMembers.length > 0 && permanentBandAssets.length === 0) {
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'PERMANENT_BAND_ASSETS_MISSING',
            message:
              'Os músicos cadastrados na banda ainda não possuem imagem oficial individual ou foto da banda disponível em disco.',
          },
        }
      }

      const sheetPath = profile.permanentCharacterSheetPath?.trim()
      const resolvedSheet = sheetPath && fs.existsSync(path.resolve(sheetPath)) ? path.resolve(sheetPath) : null
      const sheetBuf = resolvedSheet ? fs.readFileSync(resolvedSheet) : null

      graph = buildArtistProjectDependencyGraph({
        projectId: project.id,
        runId: input.runId,
        channelId: input.channelId,
        stageName: profile.stageName,
        permanentSingerAsset: {
          localPath: singerPhotoPath,
          sha256: singerSha256,
          fileSize: singerBuf.length,
        },
        permanentCharacterSheetAsset:
          resolvedSheet && sheetBuf
            ? {
              localPath: resolvedSheet,
              sha256: crypto.createHash('sha256').update(sheetBuf).digest('hex'),
              fileSize: sheetBuf.length,
            }
            : null,
        permanentBandAssets,
        storyboardScenes,
      })
    }

    const validation = validateVisualDependencyGraph(graph)
    if (!validation.valid) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'DEPENDENCY_GRAPH_VALIDATION_FAILED',
          message: validation.issues.map((i) => i.message).join('; '),
        },
        data: { issues: validation.issues },
      }
    }

    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: input.ownerUserId,
      projectId: project.id,
      runId: input.runId,
      graph,
    })

    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
    const artifact = writeAtomicJsonArtifact(
      rootDir,
      '04_Referencias',
      'DEPENDENCY_GRAPH_STATE.json',
      {
        projectId: project.id,
        runId: input.runId,
        validation,
        graph,
        savedAt: new Date().toISOString(),
      },
    )

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: {
        nodeCount: Object.keys(graph.nodes).length,
        sceneCount: Object.keys(graph.scenes).length,
        topologicalOrder: validation.topologicalOrder,
        permanentHashes: {
          singerSha256,
          bandSha256,
        },
        validation,
      },
      artifacts: [
        {
          id: `dep-graph-${input.runId.slice(0, 8)}`,
          role: 'visual_dependency_graph',
          relativePath: artifact.relativePath,
          sha256: artifact.sha256,
        },
      ],
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      project.id,
      'init_visual_dependency_graph',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleGetVisualDependencyGraph(requestId: string, rawInput: unknown): ToolResultEnvelope {
    const input = GetVisualDependencyGraphInputSchema.parse(rawInput)
    const stored = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
    if (!stored) {
      return {
        status: 'fatal_error',
        requestId,
        error: {
          code: 'DEPENDENCY_GRAPH_NOT_FOUND',
          message: 'Grafo de dependências visuais não encontrado para esta run.',
        },
      }
    }
    const validation = validateVisualDependencyGraph(stored.graph)
    return {
      status: 'ok',
      requestId,
      data: {
        ...stored,
        validation,
      },
    }
  }

  /**
   * Revogação persistente, auditável, idempotente e não destrutiva de autorização financeira (vinculada ao usuário
   * autenticado, ao projeto e à execução). Executada na fila serializada de mutações do orçamento (atomicidade).
   */
  private handleRevokeFinancialAuthorization(rawInput: unknown): ToolResultEnvelope {
    const input = RevokeFinancialAuthorizationInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const result = aiStudioRepository.revokeApproval({
      approvalId: input.approvalId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      reason: input.reason,
    })
    if (!result.ok) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: result.code, message: result.message },
      }
    }
    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: {
        approvalId: result.approval.id,
        status: aiStudioRepository.getApprovalStatus(result.approval.id),
        alreadyRevoked: result.alreadyRevoked,
        revokedAt: result.approval.revokedAt,
        revokedBy: result.approval.revokedBy,
        reason: result.approval.revokeReason,
        ledgerPreserved: true,
        committedOrReservedCredits: result.ledgerSummary.committedOrReservedCredits,
        totalGeneratedImagesCount: result.ledgerSummary.totalGeneratedImagesCount,
        inFlightRequiringReconciliation: result.inFlightEntries.map((e) => ({
          requestId: e.requestId,
          status: e.status,
          providerJobId: e.providerJobId,
          referenceId: e.referenceId,
        })),
        note: 'Nenhum custo realizado foi apagado e nenhuma reserva de job em voo foi liberada; novos envios e novas reservas estão bloqueados.',
      },
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      input.projectId,
      'revoke_financial_authorization',
      response,
      input.ownerUserId,
    )
    return response
  }

  private handleAuthorizePaidReferenceStage(rawInput: unknown): ToolResultEnvelope {
    const input = AuthorizePaidReferenceStageInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    if (input.expiresAt && Number.isNaN(Date.parse(input.expiresAt))) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'INVALID_EXPIRES_AT', message: 'expiresAt deve ser uma data ISO 8601 válida.' },
      }
    }

    // Evita sobreposição de permissões e orçamentos: autorizações ativas que cobrem as mesmas ferramentas
    // e referências devem ser revogadas (ou explicitamente substituídas) pelo usuário antes de criar outra.
    const overlaps = aiStudioRepository
      .listApprovalsByRun(input.runId, input.ownerUserId)
      .filter((a) => {
        if (!a.allowPaidGeneration || a.id === input.supersedesApprovalId) return false
        if (aiStudioRepository.getApprovalStatus(a.id) !== 'active') return false
        const toolOverlap =
          a.allowedTools.length === 0 ||
          a.allowedTools.includes('*') ||
          a.allowedTools.some((t) => input.allowedTools.includes(t))
        const refs = a.allowedReferenceIds ?? []
        const refOverlap =
          refs.length === 0 || refs.some((r) => input.allowedReferenceIds.includes(r))
        return toolOverlap && refOverlap
      })
    if (overlaps.length > 0) {
      return {
        status: 'conflict',
        requestId: input.requestId,
        error: {
          code: 'OVERLAPPING_ACTIVE_AUTHORIZATION',
          message: `Já existe(m) autorização(ões) financeira(s) ativa(s) sobreposta(s) (${overlaps.map((a) => a.id).join(', ')}). Revogue-a(s) com revoke_financial_authorization ou informe supersedesApprovalId com consentimento explícito do usuário.`,
        },
        data: { overlappingApprovalIds: overlaps.map((a) => a.id) },
      }
    }

    if (input.supersedesApprovalId) {
      const revoked = aiStudioRepository.revokeApproval({
        approvalId: input.supersedesApprovalId,
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        reason: `Substituída por nova autorização do usuário: ${input.humanAuthorizationNote}`,
      })
      if (!revoked.ok) {
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: { code: revoked.code, message: revoked.message },
        }
      }
    }

    const approval = aiStudioRepository.createApproval({
      ownerUserId: input.ownerUserId,
      runId: input.runId,
      projectId: input.projectId,
      conceptId: input.conceptId ?? null,
      scope: input.scope,
      allowPaidGeneration: true,
      maxFlowCredits: input.maxFlowCredits,
      maxRunpodUsd: input.maxRunpodUsd,
      maxReferences: input.maxReferences,
      maxGeneratedImages: input.maxGeneratedImages,
      maxVeoVideos: input.maxVeoVideos ?? null,
      maxComfyJobs: input.maxComfyJobs ?? null,
      allowPilotQcDelegation: input.allowPilotQcDelegation,
      allowedReferenceIds: input.allowedReferenceIds,
      allowedTools: input.allowedTools,
      approvedBy: 'user',
      expiresAt: input.expiresAt ?? null,
      supersedesApprovalId: input.supersedesApprovalId ?? null,
    })
    aiStudioRepository.updateRunStatus(input.runId, {
      status: 'producing',
      productionState: 'generating',
      lastCheckpointStep: 'paid_generation_authorized',
    })

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: {
        approval,
        note: input.humanAuthorizationNote,
      },
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      input.projectId,
      'authorize_paid_reference_stage',
      response,
      input.ownerUserId,
    )
    return response
  }

  /**
   * Registra aceitação experimental de QC delegado (`pilot_qc_accepted`) sem jamais alterar
   * `visuallyApprovedByHuman`, `lockedByHuman` nem `status` humano no grafo de dependências.
   */
  private handleRecordPilotQcAcceptance(rawInput: unknown): ToolResultEnvelope {
    const input = RecordPilotQcAcceptanceInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }

    const graphRecord = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
    if (!graphRecord) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'DEPENDENCY_GRAPH_NOT_FOUND',
          message: 'Grafo de dependências visuais não encontrado para esta run.',
        },
      }
    }

    let result: ReturnType<typeof recordPilotQcAcceptanceInGraph>
    try {
      result = recordPilotQcAcceptanceInGraph(graphRecord.graph, {
        refId: input.referenceId,
        authorizationId: input.authorizationId ?? 'pilot_qc_delegation',
        diskSha256: input.sha256,
        criticalDefectsCount: input.criticalDefects,
        qcReportPath: input.qcReportPath,
        notes: input.notes,
      })
    } catch (err) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'PILOT_QC_ACCEPTANCE_REJECTED',
          message: err instanceof Error ? err.message : String(err),
        },
      }
    }

    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      graph: result.nextGraph,
      flowProjectId: graphRecord.flowProjectId,
      flowProjectTitle: graphRecord.flowProjectTitle,
    })

    const rootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
    writeAtomicJsonArtifact(rootDir, '04_Referencias', 'DEPENDENCY_GRAPH_STATE.json', {
      projectId: input.projectId,
      runId: input.runId,
      flowProjectId: graphRecord.flowProjectId,
      flowProjectTitle: graphRecord.flowProjectTitle,
      savedAt: new Date().toISOString(),
      graph: result.nextGraph,
    })

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: {
        referenceId: input.referenceId,
        node: result.updatedNode,
        visuallyApprovedByHuman: result.updatedNode.visuallyApprovedByHuman,
        lockedByHuman: result.updatedNode.lockedByHuman,
        pilotQcAcceptance: result.updatedNode.pilotQcAcceptance,
      },
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      input.projectId,
      'record_pilot_qc_acceptance',
      response,
      input.ownerUserId,
    )
    return response
  }

  /**
   * Barreira estrita de orçamento cumulativo, idempotência e reconciliação (Seções 04, 10 e 14):
   * 1. Bloqueia qualquer execução sem `Approval` válido, ativo e compatível com `ownerUserId` e `allowedTools`.
   * 2. Bloqueia reenvio cego quando houver job em estado `uncertain_needs_reconciliation` na mesma cena/referência/ferramenta.
   * 3. Soma reservas ativas + gastos confirmados no `ai_studio_cost_ledger` para impedir estouro concorrente ou cumulativo do teto.
   * 4. Em modo real de referências (`toolName === 'flow_generate_image'` com `referenceId` e `mockMode === false`),
   *    delega ao `FlowReferenceGenerationService` validando árvore de dependências, FlowPilot, saldo real e integridade.
   */
  private async handlePaidExternalGate(
    toolName: string,
    rawInput: unknown,
  ): Promise<ToolResultEnvelope> {
    const input = PaidGenerationGateInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    // Modo manual do Clipe com IA: o usuário gera no Flow à mão; nenhuma submissão automática ao Flow.
    if (toolName === 'flow_generate_image' || toolName === 'flow_generate_broll') {
      const manualBlock = manualFlowBlockReason(
        aiStudioRepository.getRun(input.runId),
        toolName === 'flow_generate_broll' ? 'broll_video' : input.referenceId ? 'reference_image' : 'scene_frame',
      )
      if (manualBlock) {
        return {
          status: 'needs_approval',
          requestId: input.requestId,
          error: { code: MANUAL_FLOW_MODE_ERROR_CODE, message: manualBlock },
        }
      }
    }

    // Bloqueio global explícito caso o processo esteja travado contra gastos reais (ex.: PoC-3.5 / Dev Piloto).
    // Quando `ATLAS_PILOT_ALLOW_FREE_FLOW_IMAGES=1` estiver explicitamente ativo, libera EXCLUSIVAMENTE
    // `flow_generate_image` com `expectedFreeOnly=true` e `maxCreditsPerJob=0` (RunPod, vídeos e cobranças seguem 100% bloqueados).
    const allowPilotFreeFlowImageOnly =
      toolName === 'flow_generate_image' &&
      process.env.ATLAS_PILOT_ALLOW_FREE_FLOW_IMAGES === '1' &&
      input.payload?.expectedFreeOnly === true &&
      input.payload?.maxCreditsPerJob === 0
    if (process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1' && !input.mockMode && !allowPilotFreeFlowImageOnly) {
      return {
        status: 'needs_approval',
        requestId: input.requestId,
        error: {
          code: 'STAGE_PAID_EXECUTION_FORBIDDEN',
          message: `Operação "${toolName}" bloqueada pela política da etapa atual (geração paga proibida; utilize mockMode=true apenas com autorização de teste).`,
        },
      }
    }

    // Garante âncora interna de telemetria financeira sem exigir autorização nem impor tetos manuais
    const approval = aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
    })

    const resolvedRefId =
      input.referenceId?.trim() ||
      (typeof input.payload?.referenceId === 'string' ? input.payload.referenceId.trim() : '') ||
      null

    // Impede cobrança duplicada em operações pagas de vídeo/GPU quando uma tentativa anterior ficou incerta.
    // Geração de imagem no Google Flow (`flow_generate_image`) não exige confirmação manual de cobrança nem
    // bloqueia novas imagens por reserva contábil; libera automaticamente eventuais reservas órfãs sem providerJobId.
    const uncertain = aiStudioRepository.findBlockingUncertainJob({
      runId: input.runId,
      toolName,
      sceneNumber: input.sceneNumber ?? null,
      referenceId: resolvedRefId,
    })
    if (uncertain && uncertain.requestId !== input.requestId) {
      if (toolName === 'flow_generate_image') {
        if (!uncertain.providerJobId?.trim()) {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: uncertain.requestId,
            status: 'released',
            actualCredits: 0,
            generatedImagesCount: 0,
            errorCode: 'FLOW_IMAGE_STALE_RESERVATION_RELEASED',
            metadataPatch: {
              autoReleasedAt: new Date().toISOString(),
              autoReleasedReason: 'flow_generate_image_no_manual_billing_confirmation',
            },
          })
        }
      } else {
        return {
          status: 'conflict',
          requestId: input.requestId,
          error: {
            code: 'UNCERTAIN_REMOTE_JOB_NEEDS_RECONCILIATION',
            message: `Existe envio anterior com estado incerto (${uncertain.requestId}) para "${toolName}". Execute reconcile_external_job antes de reenviar para evitar cobrança duplicada.`,
          },
          data: { blockingRequestId: uncertain.requestId },
        }
      }
    }

    const isMock = Boolean(input.mockMode || process.env.ATLAS_AI_STUDIO_MOCK_EXTERNAL === '1')
    const sceneIdFromPayload =
      typeof input.payload?.sceneId === 'string' && input.payload.sceneId.trim()
        ? input.payload.sceneId.trim()
        : null

    // Caminho REAL 1: geração efetiva de referência no Google Flow via FlowPilot
    if (
      toolName === 'flow_generate_image' &&
      !isMock &&
      !input.simulateTransportTimeoutAfterDispatch &&
      resolvedRefId
    ) {
      const promptStr =
        typeof input.payload?.prompt === 'string' ? input.payload.prompt.trim() : ''
      const variantsNum =
        typeof input.payload?.variants === 'number' ? input.payload.variants : 1
      const aspectRatioVal =
        input.payload?.aspectRatio === '9:16' || input.payload?.aspectRatio === '1:1'
          ? input.payload.aspectRatio
          : '16:9'
      const runForRef = aiStudioRepository.getRun(input.runId)
      const imageModelVal =
        typeof input.payload?.imageModel === 'string' && input.payload.imageModel.trim()
          ? input.payload.imageModel.trim()
          : runForRef?.productionConfig?.referenceImageModel?.trim() ||
            runForRef?.imageModel?.trim() ||
            undefined
      const flowProjectIdOverride =
        typeof input.payload?.flowProjectId === 'string'
          ? input.payload.flowProjectId
          : undefined
      const flowNewProjectTitle =
        typeof input.payload?.flowNewProjectTitle === 'string'
          ? input.payload.flowNewProjectTitle
          : undefined
      const uploadRightsConsented =
        input.payload?.uploadRightsConsented !== undefined
          ? Boolean(input.payload.uploadRightsConsented)
          : true
      const transportConfig =
        input.payload?.transportConfig && typeof input.payload.transportConfig === 'object'
          ? (input.payload.transportConfig as ReferenceTransportConfig)
          : undefined

      return await this.flowRefService.executeAuthorizedReferenceGeneration({
        requestId: input.requestId,
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        approval,
        referenceId: resolvedRefId,
        prompt: promptStr,
        variants: variantsNum,
        aspectRatio: aspectRatioVal,
        imageModel: imageModelVal,
        flowProjectIdOverride,
        flowNewProjectTitle,
        uploadRightsConsented,
        fallbackCreditsPerImageIfUnquoted: input.estimatedCredits ?? undefined,
        transportConfig,
        editExistingVersion: input.payload?.editExistingVersion === true,
        includeUpstreamIngredients: input.payload?.includeUpstreamIngredients !== false,
        additionalApprovedIngredientRefIds: Array.isArray(input.payload?.additionalApprovedIngredientRefIds)
          ? (input.payload.additionalApprovedIngredientRefIds as unknown[]).filter((v): v is string => typeof v === 'string')
          : undefined,
        revisionReason:
          typeof input.payload?.revisionReason === 'string'
            ? input.payload.revisionReason
            : undefined,
        requireProviderQuotedCost: input.payload?.requireProviderQuotedCost === true,
        expectedFreeOnly:
          input.payload?.expectedFreeOnly === true ||
          runForRef?.productionConfig?.flowModality === 'free_only',
        maxCreditsPerJob:
          typeof input.payload?.maxCreditsPerJob === 'number'
            ? input.payload.maxCreditsPerJob
            : undefined,
        maxIngredients:
          typeof input.payload?.maxIngredients === 'number'
            ? input.payload.maxIngredients
            : undefined,
        includeComplementaryFaceReinforcement:
          input.payload?.includeComplementaryFaceReinforcement === true,
      })
    }

    // Caminho REAL 2: geração de frame inicial de cena no Google Flow via FlowPilot
    if (
      toolName === 'flow_generate_image' &&
      !isMock &&
      !input.simulateTransportTimeoutAfterDispatch &&
      sceneIdFromPayload &&
      input.sceneNumber
    ) {
      const promptStr =
        typeof input.payload?.prompt === 'string' ? input.payload.prompt.trim() : ''
      const aspectRatioVal =
        input.payload?.aspectRatio === '9:16' || input.payload?.aspectRatio === '1:1'
          ? input.payload.aspectRatio
          : '16:9'
      const runForScene = aiStudioRepository.getRun(input.runId)
      const runImageModelRef =
        runForScene?.productionConfig?.sceneImageModel?.trim() ||
        runForScene?.imageModel?.trim() ||
        runForScene?.productionConfig?.referenceImageModel?.trim() ||
        undefined
      const imageModelVal =
        typeof input.payload?.imageModel === 'string' && input.payload.imageModel.trim()
          ? input.payload.imageModel.trim()
          : runImageModelRef
      const flowProjectId =
        typeof input.payload?.flowProjectId === 'string' ? input.payload.flowProjectId : undefined
      const storyboardScene = aiStudioRepository
        .listStoryboardScenes(input.runId, input.ownerUserId)
        .find(
          (s) =>
            s.sceneNumber === input.sceneNumber ||
            String(s.attributes?.sceneId ?? '').toLowerCase() === sceneIdFromPayload.toLowerCase(),
        )
      const sceneAttrs =
        storyboardScene?.attributes && typeof storyboardScene.attributes === 'object'
          ? (storyboardScene.attributes as Record<string, unknown>)
          : {}
      const payloadRefIds = Array.isArray(input.payload?.pertinentRefIds)
        ? (input.payload.pertinentRefIds as string[]).filter((s) => typeof s === 'string')
        : Array.isArray(input.payload?.extraReferenceIds)
          ? (input.payload.extraReferenceIds as string[]).filter((s) => typeof s === 'string')
          : []
      const dbSceneRefIds = Array.isArray(sceneAttrs.referenceIds)
        ? sceneAttrs.referenceIds.map((v) => String(v ?? '').trim()).filter(Boolean)
        : []
      const pertinentRefIds = [...new Set([...payloadRefIds, ...dbSceneRefIds])]
      const sceneCategoryVal =
        input.payload?.sceneCategory === 'VOCAL_PERFORMANCE' ||
          input.payload?.sceneCategory === 'INSTRUMENTAL_PERFORMANCE' ||
          input.payload?.sceneCategory === 'NARRATIVE_BROLL'
          ? input.payload.sceneCategory
          : sceneAttrs.category === 'VOCAL_PERFORMANCE' ||
            sceneAttrs.category === 'INSTRUMENTAL_PERFORMANCE' ||
            sceneAttrs.category === 'NARRATIVE_BROLL'
            ? sceneAttrs.category
            : undefined
      const participantsVal = Array.isArray(input.payload?.participants)
        ? (input.payload.participants as unknown[]).map((v) => String(v ?? '').trim()).filter(Boolean)
        : Array.isArray(sceneAttrs.participants)
          ? sceneAttrs.participants.map((v) => String(v ?? '').trim()).filter(Boolean)
          : undefined
      const instrumentsVal = Array.isArray(input.payload?.instruments)
        ? (input.payload.instruments as unknown[]).map((v) => String(v ?? '').trim()).filter(Boolean)
        : Array.isArray(sceneAttrs.instruments)
          ? sceneAttrs.instruments.map((v) => String(v ?? '').trim()).filter(Boolean)
          : undefined
      const transportConfig =
        input.payload?.transportConfig && typeof input.payload.transportConfig === 'object'
          ? (input.payload.transportConfig as ReferenceTransportConfig)
          : undefined

      return await this.flowSceneService.generateSceneInitialFrame({
        requestId: input.requestId,
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        approval,
        sceneNumber: input.sceneNumber,
        sceneId: sceneIdFromPayload,
        prompt: promptStr || storyboardScene?.flowPrompt?.trim() || '',
        pertinentRefIds,
        sceneCategory: sceneCategoryVal,
        participants: participantsVal,
        instruments: instrumentsVal,
        imageModel: imageModelVal,
        aspectRatio: aspectRatioVal,
        flowProjectId,
        uploadRightsConsented:
          input.payload?.uploadRightsConsented !== undefined
            ? Boolean(input.payload.uploadRightsConsented)
            : true,
        transportConfig,
        allowPilotQcDelegation: input.payload?.allowPilotQcDelegation === true,
        isolatedWorkspaceVerified: input.payload?.isolatedWorkspaceVerified === true,
        verifyDomSelectors:
          typeof input.payload?.verifyDomSelectors === 'boolean'
            ? input.payload.verifyDomSelectors
            : undefined,
        expectedFreeOnly:
          input.payload?.expectedFreeOnly === true ||
          aiStudioRepository.getRun(input.runId)?.productionConfig?.flowModality === 'free_only',
        autoApproveOnQcPass: input.payload?.autoApproveOnQcPass === true,
      })
    }

    // Caminho REAL 3: geração de B-roll Veo no Google Flow via FlowPilot
    if (
      toolName === 'flow_generate_broll' &&
      !isMock &&
      !input.simulateTransportTimeoutAfterDispatch &&
      sceneIdFromPayload &&
      input.sceneNumber
    ) {
      const promptStr =
        typeof input.payload?.prompt === 'string' ? input.payload.prompt.trim() : ''
      const aspectRatioVal = input.payload?.aspectRatio === '9:16' ? '9:16' : '16:9'
      const runForBroll = aiStudioRepository.getRun(input.runId)
      if (runForBroll?.autonomyLevel === 'autonomous_bounded') {
        const allScenes = aiStudioRepository.listStoryboardScenes(input.runId, input.ownerUserId)
        const allAssets = aiStudioRepository.listSceneAssetsByRun(input.runId, input.ownerUserId)
        const phaseState = evaluateProductionStoryboardPhaseState({
          run: runForBroll,
          scenes: allScenes,
          assets: allAssets,
          frameBatch: aiStudioRepository.getLatestSceneFrameBatchByRun(input.runId, input.ownerUserId),
          comfyBatch: aiStudioRepository.getLatestComfySceneBatchByRun(input.runId, input.ownerUserId),
          fileExists: (p) => Boolean(p) && fs.existsSync(p),
          getFileSize: (p) => (p && fs.existsSync(p) ? fs.statSync(p).size : 0),
          isImageDecodable: (p) => isImageFileDecodable(p).decodable,
        })
        if (!phaseState.barrier.satisfied) {
          return {
            status: 'conflict',
            requestId: input.requestId,
            error: {
              code: 'IMAGES_BARRIER_NOT_SATISFIED',
              message: `Barreira "Imagens Primeiro, Vídeos Depois" ativa: ${phaseState.barrier.summary}`,
            },
            data: { barrier: phaseState.barrier },
          }
        }
      }
      const rawQuality = input.payload?.downloadQuality ?? runForBroll?.productionConfig?.flowDownloadQuality
      const downloadQuality =
        rawQuality === 'original' || rawQuality === '1080p' || rawQuality === '4k'
          ? rawQuality
          : 'original'
      return await this.flowSceneService.generateBrollVideo({
        requestId: input.requestId,
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        approval,
        sceneNumber: input.sceneNumber,
        sceneId: sceneIdFromPayload,
        prompt: promptStr,
        initialFramePath:
          typeof input.payload?.initialFramePath === 'string'
            ? input.payload.initialFramePath
            : null,
        videoModel:
          typeof input.payload?.videoModel === 'string' && input.payload.videoModel.trim()
            ? input.payload.videoModel.trim()
            : runForBroll?.brollModel?.trim() || undefined,
        durationSec:
          typeof input.payload?.durationSec === 'number' ? input.payload.durationSec : undefined,
        aspectRatio: aspectRatioVal,
        downloadQuality,
        authorizePaidUpscale:
          typeof input.payload?.authorizePaidUpscale === 'boolean'
            ? input.payload.authorizePaidUpscale
            : downloadQuality !== 'original',
        flowProjectId:
          typeof input.payload?.flowProjectId === 'string' ? input.payload.flowProjectId : undefined,
        uploadRightsConsented:
          input.payload?.uploadRightsConsented !== undefined
            ? Boolean(input.payload.uploadRightsConsented)
            : true,
        verifyDomSelectors:
          typeof input.payload?.verifyDomSelectors === 'boolean'
            ? input.payload.verifyDomSelectors
            : undefined,
        expectedFreeOnly:
          input.payload?.expectedFreeOnly === true ||
          runForBroll?.productionConfig?.flowModality === 'free_only',
        ...(input.payload?.videoCreditBudget
          ? { videoCreditBudget: input.payload.videoCreditBudget as VideoCreditBudget }
          : {}),
        requireApprovedFrame:
          typeof input.payload?.requireApprovedFrame === 'boolean'
            ? input.payload.requireApprovedFrame
            : true,
        autoApproveVideoOnComplete: input.payload?.autoApproveVideoOnComplete === true,
      })
    }

    // Caminho REAL 4: geração de Lipsync LTX-2.5 (padrão) no ComfyUI/RunPod com Watchdog
    if (
      toolName === 'comfy_generate_lipsync' &&
      !isMock &&
      !input.simulateTransportTimeoutAfterDispatch &&
      sceneIdFromPayload &&
      input.sceneNumber
    ) {
      const promptStr =
        typeof input.payload?.prompt === 'string' ? input.payload.prompt.trim() : ''
      const imagePath =
        typeof input.payload?.imagePath === 'string' ? input.payload.imagePath.trim() : ''
      const audioPath =
        typeof input.payload?.audioPath === 'string' ? input.payload.audioPath.trim() : ''
      const run = aiStudioRepository.getRun(input.runId)
      const project = projectRepository.get(input.projectId)
      const scene = aiStudioRepository.listStoryboardScenes(input.runId, input.ownerUserId)
        .find((s) => s.sceneNumber === input.sceneNumber)
      const canonicalSceneId = scene
        ? String(scene.attributes?.sceneId || `S${String(scene.sceneNumber).padStart(2, '0')}`)
        : ''
      const prevSceneId = scene ? resolvePreviousMisclassifiedSceneId(scene) : null
      if (!run || run.projectId !== input.projectId || run.ownerUserId !== input.ownerUserId || !project?.projectFolderPath ||
          !scene || scene.sceneKind === 'broll' ||
          (canonicalSceneId !== sceneIdFromPayload && (!prevSceneId || prevSceneId !== sceneIdFromPayload))) {
        return { status: 'conflict', requestId: input.requestId, error: {
          code: 'LTX_SCENE_NOT_BOUND', message: 'O pedido deve apontar para uma cena de performance do run.',
        } }
      }
      const effectiveSceneId = canonicalSceneId
      if (prevSceneId && prevSceneId !== effectiveSceneId) {
        aiStudioRepository.rebindSceneAssetsSceneId({
          runId: input.runId,
          ownerUserId: input.ownerUserId,
          sceneNumber: scene.sceneNumber,
          fromSceneId: prevSceneId,
          toSceneId: effectiveSceneId,
          assetRoles: ['frame_image'],
        })
      }
      const sceneFrames = aiStudioRepository
        .listSceneAssetsByRun(input.runId, input.ownerUserId)
        .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'frame_image')
        .sort((a, b) => b.version - a.version)
      const normImg = imagePath ? path.resolve(imagePath).toLowerCase() : null
      const matchedFrame = normImg
        ? sceneFrames.find((a) => path.resolve(a.localPath).toLowerCase() === normImg)
        : sceneFrames.find((a) => a.approvalStatus === 'approved')
      if (matchedFrame) {
        if (!matchedFrame.localPath || !fs.existsSync(matchedFrame.localPath)) {
          return {
            status: 'conflict',
            requestId: input.requestId,
            error: {
              code: 'LTX_FRAME_FILE_MISSING',
              message: 'O arquivo de frame da cena não existe em disco.',
            },
          }
        }
        const frameDecodable = isImageFileDecodable(matchedFrame.localPath)
        if (!frameDecodable.decodable) {
          return {
            status: 'conflict',
            requestId: input.requestId,
            error: {
              code: 'LTX_FRAME_CORRUPTED',
              message: `O frame da cena está corrompido ou ilegível (${frameDecodable.reason || 'falha de decodificação'}).`,
            },
            data: { frameAssetId: matchedFrame.id, frameDecodable },
          }
        }
        const ltxEligibility = evaluateSceneFrameLtx25Eligibility(matchedFrame)
        if (!ltxEligibility.allowed) {
          return {
            status: 'conflict',
            requestId: input.requestId,
            error: {
              code: ltxEligibility.code ?? 'SCENE_FRAME_REJECTED_FOR_LTX25',
              message: ltxEligibility.reason || 'Frame bloqueado para envio ao LTX-2.3.',
            },
            data: { ltxEligibility, frameAssetId: matchedFrame?.id ?? null },
          }
        }
      } else {
        return { status: 'conflict', requestId: input.requestId, error: {
          code: 'LTX_FRAME_NOT_BOUND', message: 'O frame solicitado não pertence à cena.',
        } }
      }
      if (run.autonomyLevel === 'autonomous_bounded') {
        const allScenes = aiStudioRepository.listStoryboardScenes(input.runId, input.ownerUserId)
        const allAssets = aiStudioRepository.listSceneAssetsByRun(input.runId, input.ownerUserId)
        const phaseState = evaluateProductionStoryboardPhaseState({
          run,
          scenes: allScenes,
          assets: allAssets,
          frameBatch: aiStudioRepository.getLatestSceneFrameBatchByRun(input.runId, input.ownerUserId),
          comfyBatch: aiStudioRepository.getLatestComfySceneBatchByRun(input.runId, input.ownerUserId),
          fileExists: (p) => Boolean(p) && fs.existsSync(p),
          getFileSize: (p) => (p && fs.existsSync(p) ? fs.statSync(p).size : 0),
          isImageDecodable: (p) => isImageFileDecodable(p).decodable,
        })
        if (!phaseState.barrier.satisfied) {
          return {
            status: 'conflict',
            requestId: input.requestId,
            error: {
              code: 'IMAGES_BARRIER_NOT_SATISFIED',
              message: `Barreira "Imagens Primeiro, Vídeos Depois" ativa: ${phaseState.barrier.summary}`,
            },
            data: { barrier: phaseState.barrier },
          }
        }
      }
      const track = getRunMasterTrack(run)
      const preset = resolveProductionLtxPreset(run.lipsyncWorkflowPreset)
      const requestedPreset = (input.payload?.workflowSelection as LipsyncWorkflowSelection | undefined)?.preset
      if (!track || (requestedPreset && resolveProductionLtxPreset(requestedPreset) !== preset)) {
        return { status: 'conflict', requestId: input.requestId, error: {
          code: 'LTX_RUN_CONFIGURATION_MISMATCH', message: 'Faixa master ou preset incompatível com o run.',
        } }
      }
      const binding = await bindLtxSceneInputs({ run, rootDir: project.projectFolderPath, scene, sceneId: effectiveSceneId, frame: matchedFrame })
      const expectedBinding = input.payload?.ltxInputBinding as typeof binding | undefined
      if (expectedBinding && (
        expectedBinding.audioSha256 !== binding.audioSha256 || expectedBinding.frameSha256 !== binding.frameSha256 ||
        expectedBinding.masterSha256 !== binding.masterSha256 || expectedBinding.frameAssetId !== binding.frameAssetId ||
        expectedBinding.genStartSec !== binding.genStartSec || expectedBinding.genEndSec !== binding.genEndSec ||
        expectedBinding.editStartSec !== binding.editStartSec || expectedBinding.editEndSec !== binding.editEndSec ||
        expectedBinding.syncOffsetSec !== binding.syncOffsetSec || expectedBinding.trackId !== binding.trackId
      )) {
        return { status: 'conflict', requestId: input.requestId, error: {
          code: 'LTX_INPUT_CHANGED', message: 'Os insumos foram alterados após o enfileiramento.',
        } }
      }
      const legacySceneTag = String(scene.sceneNumber).padStart(2, '0')
      const legacyWavPath = path.join(project.projectFolderPath, '01_Audio', `${legacySceneTag}_scene_${legacySceneTag}_gen.wav`)
      if (audioPath && ![binding.audioPath, legacyWavPath].some((p) => path.resolve(p) === path.resolve(audioPath))) {
        return { status: 'conflict', requestId: input.requestId, error: {
          code: 'LTX_AUDIO_NOT_BOUND', message: 'O áudio solicitado não corresponde à versão da cena.',
        } }
      }
      const dispatchPrompt = resolveLtxDispatchPrompt({
        scene, workflowPreset: preset, captions: track.captions, cuts: track.cuts,
        requestedPrompt: expectedBinding && typeof input.payload?.requestedLtxPrompt === 'string'
          ? input.payload.requestedLtxPrompt : expectedBinding ? undefined : promptStr,
      })
      return await this.comfyLipsyncService.executeLipsyncGeneration({
        requestId: input.requestId,
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        approval,
        sceneNumber: input.sceneNumber,
        sceneId: effectiveSceneId,
        prompt: dispatchPrompt.prompt,
        promptProvenance: ltxPromptProvenance(dispatchPrompt),
        imagePath: matchedFrame.localPath,
        audioPath: binding.audioPath,
        audioDurationSec: binding.audioDurationSec,
        ltxInputBinding: binding,
        workflowSelection: { preset },
        preferredPodId:
          typeof input.payload?.preferredPodId === 'string'
            ? input.payload.preferredPodId
            : undefined,
        allowTemporaryPodCreation: input.payload?.allowTemporaryPodCreation === true,
        temporaryPodGpuAllowlist: Array.isArray(input.payload?.temporaryPodGpuAllowlist)
          ? input.payload.temporaryPodGpuAllowlist.map(String)
          : undefined,
        terminateTemporaryPodOnFinish: input.payload?.terminateTemporaryPodOnFinish !== false,
        useNetworkVolume:
          typeof input.payload?.useNetworkVolume === 'boolean'
            ? input.payload.useNetworkVolume
            : undefined,
        networkVolumeId:
          typeof input.payload?.networkVolumeId === 'string'
            ? input.payload.networkVolumeId
            : undefined,
        dataCenterIds: Array.isArray(input.payload?.dataCenterIds)
          ? input.payload.dataCenterIds.map(String)
          : undefined,
        comfyBaseUrlOverride:
          typeof input.payload?.comfyBaseUrlOverride === 'string'
            ? input.payload.comfyBaseUrlOverride
            : undefined,
        keepPodAliveForBatch: input.payload?.keepPodAliveForBatch === true,
        estimatedUsd: input.estimatedUsd,
      })
    }

    // Pedido REAL que não atende a nenhum caminho real (ex.: sem referência ou sem sceneId/sceneNumber):
    // antes caía no "modo seco" e devolvia `accepted`, que era registrado como geração concluída sem mídia.
    if (!isMock && !input.simulateTransportTimeoutAfterDispatch) {
      logger.error('ai_studio.paid_gate.real_request_without_target', {
        toolName,
        requestId: input.requestId,
        runId: input.runId,
        referenceId: resolvedRefId,
        sceneNumber: input.sceneNumber ?? null,
        sceneId: sceneIdFromPayload,
      })
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'REAL_REQUEST_MISSING_TARGET',
          message: `Pedido real de "${toolName}" sem alvo válido (referência, ou cena com sceneId e número). Nenhuma geração foi executada e nada foi reservado.`,
        },
      }
    }

    return await withSerializedDbMutation(() => {
      const summary = aiStudioRepository.getApprovalLedgerSummary(approval.id)
      const reqCredits = input.estimatedCredits ?? 0
      const reqUsd = input.estimatedUsd ?? 0
      const reqImages = toolName === 'flow_generate_image' ? 1 : 0
      const reqVideos = toolName === 'flow_generate_broll' ? 1 : 0
      const reqComfyJobs = toolName === 'comfy_generate_lipsync' ? 1 : 0
      const projectedCredits = Number((summary.committedOrReservedCredits + reqCredits).toFixed(4))
      const projectedUsd = Number((summary.committedOrReservedUsd + reqUsd).toFixed(4))

      if (input.simulateTransportTimeoutAfterDispatch) {
        aiStudioRepository.reserveCostLedgerEntry({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          approvalId: approval.id,
          requestId: input.requestId,
          toolName,
          sceneNumber: input.sceneNumber ?? null,
          referenceId: resolvedRefId ?? sceneIdFromPayload ?? null,
          generatedImagesCount: reqImages,
          generatedVideosCount: reqVideos,
          comfyJobsCount: reqComfyJobs,
          isMock,
          reservedCredits: reqCredits,
          reservedUsd: reqUsd,
          initialStatus: 'uncertain_needs_reconciliation',
          errorCode: 'TRANSPORT_TIMEOUT_AFTER_DISPATCH',
        })
        const timeoutEnvelope: ToolResultEnvelope = {
          status: 'retryable_error',
          requestId: input.requestId,
          error: {
            code: 'TRANSPORT_TIMEOUT_RECONCILE_FIRST',
            message:
              'Falha de transporte após envio; reserva mantida em estado incerto até reconciliação com o provedor.',
          },
          cost: {
            estimatedCredits: reqCredits,
            estimatedUsd: reqUsd,
            cumulativeReservedCredits: projectedCredits,
            cumulativeReservedUsd: projectedUsd,
            mock: isMock,
          },
        }
        aiStudioRepository.saveIdempotentResponse(
          input.requestId,
          input.projectId,
          toolName,
          timeoutEnvelope,
          input.ownerUserId,
        )
        return timeoutEnvelope
      }

      const jobId = `${isMock ? 'mock' : 'dryrun'}-${toolName}-${input.requestId}`
      aiStudioRepository.reserveCostLedgerEntry({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        approvalId: approval.id,
        requestId: input.requestId,
        toolName,
        sceneNumber: input.sceneNumber ?? null,
        referenceId: resolvedRefId ?? sceneIdFromPayload ?? null,
        generatedImagesCount: reqImages,
        generatedVideosCount: reqVideos,
        comfyJobsCount: reqComfyJobs,
        isMock,
        reservedCredits: reqCredits,
        reservedUsd: reqUsd,
        initialStatus: 'reserved',
        providerJobId: jobId,
      })

      const response: ToolResultEnvelope = {
        status: 'accepted',
        requestId: input.requestId,
        jobId,
        warnings: [
          'Modo seco/mock ativo: reserva registrada no ledger cumulativo sem disparo pago externo real.',
        ],
        cost: {
          estimatedCredits: input.estimatedCredits ?? null,
          estimatedUsd: input.estimatedUsd ?? null,
          cumulativeReservedCredits: projectedCredits,
          cumulativeReservedUsd: projectedUsd,
          mock: isMock,
        },
        data: {
          dryRunReserved: true,
          isMock,
          toolName,
          authorizationId: approval.id,
        },
      }
      aiStudioRepository.saveIdempotentResponse(
        input.requestId,
        input.projectId,
        toolName,
        response,
        input.ownerUserId,
      )
      return response
    })
  }

  private handleReconcileExternalJob(rawInput: unknown): ToolResultEnvelope {
    const input = ReconcileExternalJobInputSchema.parse(rawInput)
    const cached = aiStudioRepository.getIdempotentResponse<ToolResultEnvelope>(input.requestId, {
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
    })
    if (cached) return cached

    const updated = aiStudioRepository.reconcileCostLedgerEntry({
      targetRequestId: input.targetRequestId,
      providerOutcome: input.providerOutcome,
      actualCredits: input.actualCredits,
      actualUsd: input.actualUsd,
      providerJobId: input.providerJobId,
    })
    if (!updated) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'LEDGER_ENTRY_NOT_FOUND',
          message: `Nenhum registro encontrado no ledger para requestId "${input.targetRequestId}".`,
        },
      }
    }

    const summary = aiStudioRepository.getApprovalLedgerSummary(updated.approvalId)
    let reconciledReferenceArtifact: Record<string, unknown> | null = null

    if (
      input.providerOutcome === 'completed_and_billed' &&
      input.recoveredArtifactSourcePath &&
      input.runId &&
      updated.toolName === 'flow_generate_image' &&
      updated.referenceId
    ) {
      const srcPath = path.resolve(input.recoveredArtifactSourcePath)
      if (!fs.existsSync(srcPath)) {
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'RECOVERED_ARTIFACT_NOT_FOUND',
            message: `Arquivo soberano recuperado não encontrado em "${srcPath}".`,
          },
        }
      }
      const project = projectRepository.get(input.projectId)
      const graphRecord = aiStudioRepository.getVisualDependencyGraph(
        input.runId,
        input.ownerUserId,
      )
      const node = graphRecord?.graph.nodes[updated.referenceId]
      if (!project || !graphRecord || !node || node.currentVersion < 1) {
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'REFERENCE_NODE_NOT_READY_FOR_RECONCILIATION',
            message: `Nó "${updated.referenceId}" não possui versão gerada para reconciliar no grafo.`,
          },
        }
      }
      const buf = fs.readFileSync(srcPath)
      const isPng =
        buf.length > 24 &&
        buf[0] === 0x89 &&
        buf[1] === 0x50 &&
        buf[2] === 0x4e &&
        buf[3] === 0x47
      const mimeType = isPng ? 'image/png' : 'image/jpeg'
      const ext = isPng ? '.png' : '.jpg'
      const width = isPng ? buf.readUInt32BE(16) : null
      const height = isPng ? buf.readUInt32BE(20) : null
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
      const projectRootDir = resolveProjectWorkspaceRoot(project.id, project.projectFolderPath)
      const relTarget = path.join(
        '04_Referencias',
        'generated',
        `${updated.referenceId}_v${node.currentVersion}${ext}`,
      )
      const absTarget = resolveSafeProjectPath(projectRootDir, relTarget)
      fs.mkdirSync(path.dirname(absTarget), { recursive: true })
      const prevLocalPath = node.currentLocalPath
      if (path.resolve(srcPath).toLowerCase() !== path.resolve(absTarget).toLowerCase()) {
        fs.copyFileSync(srcPath, absTarget)
      }
      // Remove apenas o derivado equivocado da MESMA versão, nunca tocando em versões anteriores (v1 etc.)
      if (
        prevLocalPath &&
        path.resolve(prevLocalPath).toLowerCase() !== path.resolve(absTarget).toLowerCase() &&
        path.basename(prevLocalPath).startsWith(`${updated.referenceId}_v${node.currentVersion}.`) &&
        fs.existsSync(prevLocalPath)
      ) {
        fs.unlinkSync(prevLocalPath)
      }
      const relClean = toProjectRelativePath(projectRootDir, absTarget)
      const reg = flowImagesRegistry.registerImage({
        projectId: input.projectId,
        localPath: absTarget,
        name: `${node.label} · v${node.currentVersion}`,
        tagKey: node.bracketTag ? node.bracketTag.replace(/^\[|\]$/g, '') : updated.referenceId,
        type: 'personagem',
        origin: 'video_generated',
        approvalStatus: 'pending',
        reusable: false,
      })
      flowImagesRegistry.updateImageMeta(reg.id, {
        approvalStatus: 'pending',
        reusable: false,
        uploadRightsConsented: true,
      })
      aiStudioRepository.setReferenceLocked(input.projectId, reg.id, false)

      const nowIso = new Date().toISOString()
      const updatedNode = {
        ...node,
        status: 'generated_pending_human_review' as const,
        visuallyApprovedByHuman: false,
        lockedByHuman: false,
        currentLocalPath: absTarget,
        currentRelativePath: relClean,
        currentSha256: sha256,
        currentFileSize: buf.length,
        currentMimeType: mimeType,
        flowImageMetaId: reg.id,
        updatedAt: nowIso,
        versionHistory: node.versionHistory.map((vh) =>
          vh.version === node.currentVersion
            ? {
              ...vh,
              localPath: absTarget,
              relativePath: relClean,
              sha256,
              fileSize: buf.length,
              mimeType,
              flowImageMetaId: reg.id,
            }
            : vh,
        ),
      }
      const nextGraph = {
        ...graphRecord.graph,
        nodes: {
          ...graphRecord.graph.nodes,
          [updated.referenceId]: updatedNode,
        },
        updatedAt: nowIso,
      }
      aiStudioRepository.saveVisualDependencyGraph({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        graph: nextGraph,
        flowProjectId: graphRecord.flowProjectId,
        flowProjectTitle: graphRecord.flowProjectTitle,
      })
      writeAtomicJsonArtifact(projectRootDir, '04_Referencias', 'DEPENDENCY_GRAPH_STATE.json', {
        projectId: input.projectId,
        runId: input.runId,
        flowProjectId: graphRecord.flowProjectId,
        flowProjectTitle: graphRecord.flowProjectTitle,
        savedAt: nowIso,
        graph: nextGraph,
      })
      aiStudioRepository.updateCostLedgerEntryStatus({
        requestId: input.targetRequestId,
        status: 'committed',
        actualCredits: updated.actualCredits ?? 0,
        actualUsd: updated.actualUsd ?? 0,
        generatedImagesCount: updated.generatedImagesCount,
        providerJobId: updated.providerJobId,
        metadataPatch: {
          reconciledFromUploadGridRace: true,
          recoveredRemoteMediaId: input.recoveredRemoteMediaId ?? null,
          reconciliationNote: input.reconciliationNote ?? null,
          reconciledSovereignFile: {
            relativePath: relClean,
            sha256,
            fileSize: buf.length,
            mimeType,
            width,
            height,
            flowImageMetaId: reg.id,
          },
        },
      })
      reconciledReferenceArtifact = {
        referenceId: updated.referenceId,
        version: node.currentVersion,
        localPath: absTarget,
        relativePath: relClean,
        sha256,
        fileSize: buf.length,
        mimeType,
        width,
        height,
        flowImageMetaId: reg.id,
        recoveredRemoteMediaId: input.recoveredRemoteMediaId ?? null,
      }
    }

    const response: ToolResultEnvelope = {
      status: 'ok',
      requestId: input.requestId,
      data: {
        reconciledEntry: aiStudioRepository.getCostLedgerByRequestId(input.targetRequestId) ?? updated,
        approvalLedgerSummary: summary,
        reconciledReferenceArtifact,
      },
    }
    aiStudioRepository.saveIdempotentResponse(
      input.requestId,
      input.projectId,
      'reconcile_external_job',
      response,
      input.ownerUserId,
    )
    return response
  }
}
