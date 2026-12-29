import {
  PERFORMANCE_QC_REQUALIFIABLE_CODES,
  PERFORMANCE_QC_RULE_VERSION,
  inspectPerformanceVideo,
  isPerformanceQcApproved,
} from './performanceVideoQc'
import type { PerformanceMultimodalReviewer } from './performanceMultimodalReview'
import os from 'node:os'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type {
  AiStudioApprovalStatus,
  AiStudioAutonomyLevel,
  AiStudioDestinationFolderSource,
  AiStudioFinalizationMode,
  AiStudioGenerationMode,
  AiStudioPaidBudgetAuthorization,
  AiStudioProductionFormat,
  AiStudioProductionState,
  AiStudioRun,
} from '../../../shared/aiStudio/types'
import {
  mapRunStatusToProductionState,
  normalizeAiStudioGenerationMode,
  resolveRunBrollModel,
  resolveRunReferenceImageModel,
  resolveRunSceneImageModel,
} from '../../../shared/aiStudio/types'
import { isManualFlowMode, manualFlowBlockReason, runUsesManualFlow } from '../../../shared/aiStudio/manualFlowMode'
import { normalizeUserCreativeNotes } from '../../../shared/aiStudio/userCreativeDirectives'
import { ManualFlowFolderWatcher } from './ManualFlowFolderWatcher'
import {
  MANUAL_FLOW_ROOT_FOLDER,
  type ManualFlowFolderImportResult,
  type ManualFlowFolderScan,
  type ManualFlowKit,
  type ManualFlowKitExportResult,
} from '../../../shared/aiStudio/manualFlowKit'
import {
  asKitStringList,
  buildManualFlowKit,
  buildManualFlowKitReferences,
  resolveKitSceneCode,
  scanManualFlowFolder,
  scanManualFlowReferenceFolder,
  writeManualFlowKit,
} from './ManualFlowKitService'
import type {
  AiStudioActiveOperationRecord,
  AiStudioConceptLockState,
  AiStudioDestinationFolderValidation,
  AiStudioFlowImageModelOption,
  AiStudioIpcCreateRunInput,
  AiStudioIpcFlowImageModelsResponse,
  AiStudioIpcHubData,
  AiStudioIpcProvidersHealth,
  AiStudioIpcRunSummary,
  AiStudioIpcWorkspaceSnapshot,
  AiStudioOperationKind,
  AiStudioProductionCostEstimate,
  AiStudioProductionNotificationEvent,
  ArtistIdentitySummaryCard,
  ArtistIdentityWorkspaceSnapshot,
  ArtistProductionHistoryEntry,
  FlowAccountCapabilitiesRequestOptions,
  FlowAccountCapabilitiesSnapshot,
  InterpretArtistSheetInput,
  ReferenceBatchApprovalMode,
  ReferenceBatchRecord,
  RemoveExtractedSheetCropInput,
  SaveArtistIdentityInput,
  SaveManualSheetCropInput,
  SceneFrameBatchRecord,
  UploadArtistIdentityImageInput,
  AiStudioPerformanceBatchPlan,
} from '../../../shared/aiStudio/ipcTypes'
import { getSemanticCategoryMeta } from '../../../shared/aiStudio/characterSheetSemanticAnalyzer'
import {
  auditArtistIdentityReadiness,
  auditVisualContinuity,
  normalizeArtistIdentityProfile,
} from '../../../shared/aiStudio/artistIdentityContinuity'
import { importArtistIdentityImage } from '../storage/artistIdentityMedia'
import { defaultArtistSheetInterpreterService } from './ArtistSheetInterpreterService'
import {
  checkReferenceGenerationReadiness,
  restoreReferenceVersionInGraph,
  updatePlannedImageModelInGraph,
  isRequiredInitialReferenceNode,
  validateVisualDependencyGraph,
  type VisualDependencyGraphState,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { evaluateSceneFrameLtx25Eligibility } from '../../../shared/aiStudio/sceneFrameQcGate'
import { isImageFileDecodable, isImageFileDecodableForUiStatus } from './imageDecodability'
import {
  COMFY_SCENE_STATE_LABELS,
  DEFAULT_COMFY_SCENE_CONCURRENCY,
  clampComfySceneConcurrency,
  recomputeComfySceneBatchCounters,
  type ComfySceneBatchRecord,
} from '../../../shared/aiStudio/comfySceneBatch'
import {
  buildAiStudioImageModelCatalog,
  DEFAULT_AI_STUDIO_IMAGE_MODEL,
  estimateCreditsPerImageForModel,
} from '../../../shared/aiStudio/flowImageModels'
import {
  FlowAccountCapabilitiesService,
  type FlowAccountProbeProvider,
} from './FlowAccountCapabilitiesService'
import {
  isLegacyArtificialFlowFinancialBlock,
  matchFlowModelOption,
} from '../../../shared/aiStudio/flowAccountCapabilities'
import {
  computeStoryboardProductionEstimates,
  detectPerformanceContentInBroll,
  engineForStoryboardCategory,
  formatAudioWindowLabel,
  resolveStoryboardSceneCategory,
  validateStoryboardPlan,
  type StoryboardEmotionalIntensity,
  type StoryboardPlanningProgress,
  type StoryboardSceneSpec,
} from '../../../shared/aiStudio/storyboardEngine'
import { computeRunGenerationCountersReconciliation } from '../../../shared/aiStudio/generationCountersReconciliation'
import {
  AiStudioStoryboardService,
  type StoryboardGenerator,
} from './AiStudioStoryboardService'
import {
  EDITOR_DEFAULT_CLIP_ANIMATION,
  editorOutputSize,
  type EditorClip,
  type EditorExportResolution,
  type EditorProjectChangedEvent,
  type EditorTimeline,
} from '../../../shared/editor/types'
import { createEditorId, isPlaceholderClip, makeTrack, textAssetId, timelineDuration } from '../../../shared/editor/timelineOps'
import {
  computeAiClipFingerprint,
  summarizeProgressiveTimeline,
  type EditorClipAiSlotMeta,
} from '../../../shared/editor/progressiveEdit'
import { exportEditorProject } from '../editor/editorExport'
import { editorExportFileName, ensureEditorExportDirectory, reserveDeliveryPath } from '../storage/editorExportStorage'
import { ProgressiveEditorAssemblyService } from './ProgressiveEditorAssemblyService'
import { defaultCreativeDirectorSessionStore } from '../creativeEngine/CreativeDirectorSessionStore'
import { defaultCinematicExpansionOrchestrator } from '../creativeEngine/CinematicExpansionOrchestrator'
import { summarizeExpansionSessionOperationalState } from '../../../shared/creativeEngine/cinematicExpansion'
import type { ProductionCreativeFreedomPermissions } from '../../../shared/creativeEngine/sessionContracts'
import { validateTimelineAgainstMaster } from '../../../shared/aiStudio/timelinePatchOps'
import { inspectTrackMasterFirst } from '../../../shared/aiStudio/masterAudioInspector'
import { alignLyricsToAudioCues, parseSunoLyrics, type LyricAlignmentReport } from '../../../shared/aiStudio/lyricAlignment'
import {
  auditMusicAnalysisQuality,
  isMusicQcBlocking,
  resolveMusicVocalEntrySec,
  type MusicQualityControlReport,
} from '../../../shared/aiStudio/musicQualityControl'
import type {
  AiStudioMusicAnalysisProgress,
  AiStudioMusicAnalysisStage,
} from '../../../shared/aiStudio/ipcTypes'
import type { PlannedMusicCut } from '../../../shared/aiStudio/cutPlanner'
import {
  MUSIC_ANALYSIS_STAGE_LABELS,
  runRobustMusicTranscriptionAndAlignment,
  type MusicSourceSeparatorFn,
} from './MusicAnalysisPipelineService'
import { sha256File as hashAudioFile } from '../musicIntelligence/AudioIngestionService'
import type { MusicCaptionLanguage, MusicSegment, MusicStructureEdit } from '../../../shared/musicAnalysis'
import { getMusicStructureReviewState, musicStructureBasis } from './musicStructureReview'
import { withSerializedDbMutation } from './dbMutationSerializer'
import { auditLtx25CinematicPrompt, validateScenePromptsBatch } from '../../../shared/aiStudio/promptValidators'
import { ltxPromptProvenance, resolveLtxDispatchPrompt } from '../../../shared/aiStudio/ltxDispatchPrompt'
import {
  bindLtxSceneInputs,
  frameMatchesBoundSceneId,
  getRunMasterTrack,
  resolvePreviousMisclassifiedSceneId,
  resolveRenderedLtxInputs,
  type LtxSceneInputBinding,
} from './ltxSceneInputBinding'
import { sceneAssetLipSyncStatus, selectSceneTake } from '../../../shared/aiStudio/sceneTakeSelection'
import {
  planIntelligentImageCorrection,
  type PriorSceneVersionEvidence,
} from '../../../shared/aiStudio/autonomousRecovery'
import {
  computeCanonicalProductionCounters,
  resolveCanonicalRunOperationalStatus,
  type CanonicalRunOperationalStatus,
} from '../../../shared/aiStudio/productionCounters'
import {
  evaluateProductionStoryboardPhaseState,
  type ProductionStoryboardPhaseState,
} from '../../../shared/aiStudio/storyboardPhaseMachine'
import {
  FlowGlobalQueueWatchdogService,
  type FlowWatchdogProvider,
  type FlowWatchdogSweepReport,
} from './FlowGlobalQueueWatchdogService'
import { backfillFlowProjectBindingFromLocalState } from './flowProjectBindingManager'
import { enqueueLipSyncQc, type LipSyncQcJobInput } from '../lipsyncQc'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { musicRepository } from '../../repositories/musicRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { settingsRepository } from '../../repositories/settingsRepository'
import { getDatabasePath, getUserDataPath } from '../../paths'
import {
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
  resolveEditingDirectorSelection,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
  type EditingDirectorReadinessMap,
  type ResolvedEditingDirectorSelection,
} from '../../../shared/agents/claude'
import { logger } from '../logging/logger'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeAudioDuration } from '../audio/audioProbe'
import { probeVideo } from '../media/ffmpegVideo'
import { transcribeLocalAudio } from '../shorts/transcribeLocal'
import { extractBinaryImageDimensions } from './referenceTransportOptimizer'
import { syncPermanentIdentityRootsInGraph } from './permanentIdentityGraphSync'
import { defaultAiStudioAsyncJobManager } from './AiStudioAsyncJobManager'
import { AtlasToolsExecutor } from './AtlasToolsExecutor'
import {
  AiStudioCreativeConceptService,
  type CreativeConceptGenerator,
  type CreativeGenerationProgressDetail,
} from './AiStudioCreativeConceptService'
import {
  AiTurnPausedError,
  isAiRecoveryExhaustedError,
  isAiTurnPausedError,
  isRecoverableAiErrorMessage,
} from '../agents/aiTurnTracker'
import {
  AiStudioArtDirectionService,
  type ArtDirectionGenerator,
} from './AiStudioArtDirectionService'
import {
  applyAndPersistVisualBibleP06Edit,
} from './AiStudioVisualBibleP06Engine'
import type { VisualBibleEditPatch } from '../../../shared/aiStudio/visualBible'
import {
  AiStudioStructuredAiRouter,
  type AiStudioStructuredStepRunner,
} from './AiStudioStructuredAiRouter'
import type { NeuralChatRuntimeDeps } from '../neural/NeuralChatService'
import { AntigravitySheetVisionAnalyzer } from './ArtistSheetVisionService'
import { normalizeAtlasAiProvider } from '../../../shared/ai/providers'
import { buildBpmAssessment } from '../../../shared/aiStudio/bpmAssessment'
import type { AiStudioMusicalInterpretationRecord } from '../../../shared/aiStudio/musicInterpretation'
import { runAiStudioMusicalInterpretation } from './AiStudioMusicInterpretationService'
import type { AntigravityService } from '../antigravity/AntigravityService'
import type { ClaudeService } from '../claude/ClaudeService'
import type { CodexService } from '../codex/CodexService'
import {
  formatAiStudioDirectorProviderLabel,
  normalizeBrollResolutionStrategy,
  normalizePrimaryAiDirectorConfig,
  resolveEffectiveCutPlannerBounds,
  resolveEffectiveStageDirector,
  validateLipsyncCutDurationConfig,
  usesAuthorialEditing,
  type AiStudioBrollResolutionStrategy,
  type AiStudioLipsyncCutDurationConfig,
  type AiStudioPrimaryDirectorConfig,
} from '../../../shared/aiStudio/productionDirectorConfig'
import {
  AiStudioCoverageMapService,
  readPersistedCoverageMapArtifact,
} from './AiStudioCoverageMapService'
import type {
  CoverageMapEditPatch,
  CoverageMapRecord,
} from '../../../shared/aiStudio/coverageMap'
import { ReferenceBatchService } from './ReferenceBatchService'
import { SceneFrameBatchService } from './SceneFrameBatchService'
import {
  AntigravityReferenceVisualQcService,
  type ReferenceVisualQcEvaluator,
  type SceneFrameVisualQcEvaluator,
} from './ReferenceVisualQcService'
import { SingerIdentityTraitsService } from './singerIdentityTraits'
import { defaultComfyLipsyncService } from './ComfyLipsyncExecutionService'
import { defaultRunpodPilotWatchdog } from './RunpodPilotWatchdog'
import { defaultRunpodTempPodRegistry } from './RunpodTempPodRegistry'
import { comfyDurationSeconds } from '../../../shared/lipSyncRefs'
import { sqliteComfyStore } from '../comfy/comfyStore'
import { runpodAutomaticSlotLimit } from '../../../shared/comfy'
import { resolveAiStudioOwnComfyUrl } from '../../../shared/comfy'

/** "Meu ComfyUI" (link do usuário): uma cena por vez para não sobrecarregar túneis como localtunnel/ngrok. */
export const OWN_COMFY_URL_SCENE_CONCURRENCY = 1
import { diagnoseHuggingFaceLtx25Access } from '../comfy/ltx25AutoProvisioner'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import {
  DEFAULT_FLOWPILOT_HTTP_URL,
  FlowPilotHttpProvider,
} from '../flow/video/FlowPilotHttpProvider'
import { resolveAtlasInstanceIsolation } from '../flow/flowInstanceIsolation'
import {
  FlowPilotServiceManager,
  resolveNodeRuntimeWithCompatHook,
} from '../flow/video/FlowPilotServiceManager'
import {
  buildDefaultAiStudioProjectDir,
  ensureAiStudioProjectLayout,
  resolveSafeProjectPath,
  toProjectRelativePath,
  writeAtomicJsonArtifact,
  writeAtomicTextArtifact,
} from './projectWorkspaceLayout'
import { classifyFlowError, computeFlowRetryDelayMs } from '../flow/flowErrorTaxonomy'
import {
  FlowDispatchAbortedError,
  FlowDispatchGovernor,
  getSharedFlowDispatchGovernor,
  flowTargetKey,
  type FlowDispatchLease,
  type FlowWorkPriority,
} from '../flow/FlowDispatchGovernor'
import { invalidateFlowPreflightCache } from '../flow/flowPreflightCache'
import {
  assertSupportedLtxPreset,
  getLtxVersionSpec,
  listOperationalLtxVersions,
  type LtxOperationalPresetId,
} from '../../../shared/aiStudio/ltxVersionCatalog'
import {
  computeLocalizedInvalidationPlan,
  type CutHashDescriptor,
  type LocalizedInvalidationPlan,
} from '../../../shared/aiStudio/dependencyInvalidation'
import {
  classifyOperationalFailure,
  sharedOperationalDiagnostics,
  type OperationalDiagnosticRecord,
} from '../../../shared/aiStudio/operationalDiagnostics'
import {
  checkStoragePreflight,
  inspectAllProductionsStorage,
  validateProductionDestinationFolder,
  type StorageOverviewReport,
} from './storageManagementService'
import {
  evaluateAutonomousRuntimeReadiness,
  type AutonomousRuntimeReadinessReport,
} from './autonomousRuntimeHealth'
import {
  classifyPreviewTier,
  runFinalExportQualityGate,
  type FinalExportQualityReport,
  type PreviewTierClassification,
} from './finalExportQcService'
import {
  buildAndPersistProductionFinalReport,
  type ProductionFinalReport,
} from './productionFinalReportService'
import { normalizeSceneDistributionPercentages } from '../../../shared/aiStudio/sceneDistribution'
import { sharedFlowStageTimings, type FlowStageTimingsSnapshot } from '../flow/flowStageTimings'
import {
  ComfyMultiProjectQueueCoordinator,
  normalizeLtxWorkflowPreset,
  type ComfyMultiProjectQueueSnapshot,
} from './ComfyMultiProjectQueueCoordinator'
import { persistentProductionQueueStore } from './PersistentProductionQueueStore'

export type ProviderQueueKind = 'flow_image' | 'flow_video' | 'comfy_lipsync'

interface QueuedTask {
  id: string
  jobId?: string
  requestId?: string
  runId: string
  ownerUserId: string
  queue: ProviderQueueKind
  kind?: 'reference_image' | 'scene_frame' | 'broll_video' | 'lipsync_video'
  priority?: FlowWorkPriority
  targetRefId?: string
  sceneNumber?: number
  cancelled: boolean
  fn: () => Promise<void>
}

export interface OrchestratorEventCallbacks {
  onRunUpdated?: (payload: { runId: string; ownerUserId: string; productionState: AiStudioProductionState }) => void
  onAsyncJobUpdated?: (payload: { runId: string; jobId: string; status: string; stageLabel: string }) => void
  onFlowAccountCapabilitiesUpdated?: (snapshot: FlowAccountCapabilitiesSnapshot) => void
  onProductionNotification?: (event: AiStudioProductionNotificationEvent) => void
  onEditorProjectChanged?: (event: EditorProjectChangedEvent) => void
}

function formatSrtTime(sec: number): string {
  const safe = Math.max(0, sec)
  const hrs = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = Math.floor(safe % 60)
  const ms = Math.round((safe - Math.floor(safe)) * 1000)
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(Math.min(999, ms)).padStart(3, '0')}`
}

export type LocalAudioTranscriberFn = typeof transcribeLocalAudio

export function normalizeWhisperLanguage(raw: string | null | undefined): MusicCaptionLanguage {
  const clean = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/_/g, '-')
  if (clean.startsWith('en') || clean.includes('english') || clean.includes('ingles')) return 'en'
  if (clean.startsWith('es') || clean.includes('espan') || clean.includes('spanish')) return 'es'
  if (clean.startsWith('de') || clean.includes('deutsch') || clean.includes('german') || clean.includes('alema')) {
    return 'de'
  }
  return 'pt'
}

/** Validade de uma verificação AO VIVO da conta Flow quando o FlowPilot está ocupado com job de outra produção. */
const FLOW_ACCOUNT_BUSY_REUSE_MAX_AGE_MS = 6 * 60 * 60_000

/**
 * A conta pode gerar quando a validação ao vivo acabou de passar, OU quando o FlowPilot está apenas ocupado
 * (job de outra produção/perfil) e existe validação ao vivo recente da MESMA conta com modelos descobertos.
 * Sessão ocupada não é conta inválida: o envio entra na fila serial do FlowPilot.
 */
export function isFlowAccountSnapshotUsableForGeneration(
  snap: FlowAccountCapabilitiesSnapshot,
  nowMs = Date.now(),
): boolean {
  if (snap.connected && snap.authenticated && snap.discoveredLive && !snap.fromCache) return true
  const busy = Boolean(snap.validationDiagnostics?.stages?.some((st) => st.errorCode === 'FLOW_SESSION_BUSY'))
  const verifiedAtMs = Date.parse(snap.lastVerifiedAt ?? '')
  return (
    busy &&
    snap.connected &&
    snap.authenticated &&
    !snap.accountChangedSinceLastCheck &&
    snap.imageModels.length > 0 &&
    Number.isFinite(verifiedAtMs) &&
    nowMs - verifiedAtMs <= FLOW_ACCOUNT_BUSY_REUSE_MAX_AGE_MS
  )
}

/** Rodadas máximas de retomada automática de um lote de frames/B-roll parado no Modo Autônomo. */
export const AUTONOMOUS_FRAME_RESUME_MAX_ROUNDS = 4
/** Rodadas máximas de retomada automática de referências visuais no Modo Autônomo (modalidade gratuita vs. paga). */
export const AUTONOMOUS_REFERENCE_RESUME_MAX_ROUNDS_FREE = 20
export const AUTONOMOUS_REFERENCE_RESUME_MAX_ROUNDS_PAID = 4

/** Prioriza frame travado manualmente pelo usuário (`lockedByHuman`), depois aprovado e versão mais recente (BUG-P09-LOCKED-FRAME-01). */
function compareFrameAssetsByPrecedence(
  a: { lockedByHuman?: boolean | null; approvalStatus?: string | null; version: number },
  b: { lockedByHuman?: boolean | null; approvalStatus?: string | null; version: number },
): number {
  return (
    Number(Boolean(b.lockedByHuman)) - Number(Boolean(a.lockedByHuman)) ||
    Number(b.approvalStatus === 'approved') - Number(a.approvalStatus === 'approved') ||
    b.version - a.version
  )
}

type MeasuredMusicSummary = {
  durationSec: number
  firstVocalEntrySec: number | null
  lastVocalExitSec: number | null
  majorSilenceWindows: Array<{ start: number; end: number; duration: number }>
  energyArc15sWindows: Array<{ startSec: number; endSec: number; avgRms: number; peakRms: number }>
  detectedOnsetsCount: number
}

/** Assinatura do kit sem a data de geração: muda só quando prompts, cenas ou referências mudam. */
function manualFlowKitSignature(kit: ManualFlowKit): string {
  return crypto.createHash('sha256').update(JSON.stringify({ ...kit, generatedAt: '' })).digest('hex')
}

export class AiStudioProductionOrchestrator {
  private readonly executor: AtlasToolsExecutor
  private readonly callbacks: OrchestratorEventCallbacks
  private readonly transcribeAudio: LocalAudioTranscriberFn
  private readonly separateMusicSources?: MusicSourceSeparatorFn
  private readonly musicCachedModelsOverride?: string[]
  private readonly structuredAiRouter: AiStudioStructuredStepRunner
  private readonly hasLiveAiDirectorRouter: boolean
  private readonly creativeConceptService: CreativeConceptGenerator
  private readonly coverageMapService: AiStudioCoverageMapService
  private readonly hasInjectedCoverageMapService: boolean
  private readonly artDirectionService: ArtDirectionGenerator
  private readonly storyboardService: StoryboardGenerator
  private readonly hasInjectedStoryboardService: boolean
  private readonly referenceBatchService: ReferenceBatchService
  private readonly sceneFrameBatchService: SceneFrameBatchService
  /** Vigia a pasta `00_Flow` das produções em modo manual e importa sozinho o que o usuário salvar nela. */
  private readonly manualFlowWatcher = new ManualFlowFolderWatcher(async (runId, ownerUserId) => {
    await this.autoImportManualFlowFolder(runId, ownerUserId)
  })
  private readonly manualFlowKitSignatures = new Map<string, string>()
  private readonly manualFlowSyncTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly flowGovernor: FlowDispatchGovernor
  private readonly comfyCoordinator: ComfyMultiProjectQueueCoordinator
  private readonly progressiveEditorService: ProgressiveEditorAssemblyService
  private unsubSceneAssetChanged: (() => void) | null = null
  private readonly storyboardPlanningByRun = new Map<string, StoryboardPlanningProgress>()
  /** Em testes o avanço automático só roda quando habilitado explicitamente. */
  autonomousAdvanceEnabledInTests = false
  private readonly storyboardInFlight = new Map<string, Promise<AiStudioIpcWorkspaceSnapshot>>()
  /**
   * Registro persistente no backend Electron para todas as operações de etapa por produção:
   * - Totalmente independente da tela aberta ou desmontagem de componentes React.
   * - Single-flight por `(runId, kind)` para nunca duplicar uma tarefa já em execução.
   */
  private readonly inFlightOperationPromises = new Map<string, Promise<unknown>>()
  private readonly operationStateByRun = new Map<
    string,
    Map<AiStudioOperationKind, AiStudioActiveOperationRecord>
  >()
  private readonly musicAnalysisProgressByRun = new Map<string, AiStudioMusicAnalysisProgress>()
  private readonly musicQualityReportByRun = new Map<string, MusicQualityControlReport>()
  private readonly musicInterpretationByRun = new Map<string, AiStudioMusicalInterpretationRecord>()
  private readonly estimatedBpmByRun = new Map<string, number | null>()
  private readonly musicMetaDiskProbeAtByRun = new Map<string, number>()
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
  private readonly activeTaskByQueue: Record<ProviderQueueKind, QueuedTask | null> = {
    flow_image: null,
    flow_video: null,
    comfy_lipsync: null,
  }
  private readonly pausedRuns = new Set<string>()
  private readonly initialMusicByTrack = new Map<string, Promise<void>>()
  private readonly creativeConceptsAbortByRun = new Map<string, AbortController>()
  private readonly storyboardPlanningAbortByRun = new Map<string, AbortController>()
  private readonly creativeConceptsRecoveryConfig: { maxRetries: number; retryDelayMs: number }
  private readonly flowModelsProbeProvider?: Pick<
    FlowPilotHttpProvider,
    'getHealth' | 'capabilities' | 'getCredits'
  > & { runDoctor?: FlowPilotHttpProvider['runDoctor'] }
  private readonly flowAccountCapabilitiesService: FlowAccountCapabilitiesService
  private readonly destinationFolderValidator: typeof validateProductionDestinationFolder
  private readonly antigravityService: AntigravityService | null
  private lastFlowImageModelsCatalog: AiStudioFlowImageModelOption[] = []

  constructor(
    opts: {
      executor?: AtlasToolsExecutor
      callbacks?: OrchestratorEventCallbacks
      transcribeAudio?: LocalAudioTranscriberFn
      separateMusicSources?: MusicSourceSeparatorFn
      musicCachedModelsOverride?: string[]
      claudeService?: Pick<ClaudeService, 'getStatus' | 'healthCheck' | 'runAuthorizedPrompt'> | null
      codexService?: Pick<CodexService, 'getStatus' | 'healthCheck' | 'runChatPrompt'> | null
      antigravityService?: AntigravityService | null
      aiModelsHub?: NeuralChatRuntimeDeps['aiModelsHub']
      structuredAiRouter?: AiStudioStructuredStepRunner | null
      creativeConceptService?: CreativeConceptGenerator
      coverageMapService?: AiStudioCoverageMapService
      artDirectionService?: ArtDirectionGenerator
      storyboardService?: StoryboardGenerator
      visualQcService?: ReferenceVisualQcEvaluator
      sceneFrameQcService?: SceneFrameVisualQcEvaluator | null
      sceneFrameInterSceneDelayMs?: number
      sceneFrameRateLimitBaseBackoffMs?: number
      sceneFrameRemoteReconciliationIntervalMs?: number
      sceneFrameProviderCapacityRefreshIntervalMs?: number
      flowModelsProbeProvider?: Pick<
        FlowPilotHttpProvider,
        'getHealth' | 'capabilities' | 'getCredits'
      > & { runDoctor?: FlowPilotHttpProvider['runDoctor'] }
      flowAccountCapabilitiesService?: FlowAccountCapabilitiesService
      flowCapabilitiesCacheFilePath?: string | null
      /** Esperas do lote de referências após indisponibilidade de infraestrutura (testes usam valores curtos). */
      referenceBatchInfraRetry?: { baseDelayMs?: number; maxDelayMs?: number; maxRetriesPerItem?: number }
      /** Governador global de despacho Flow (injetável em testes para isolamento determinístico). */
      flowGovernor?: FlowDispatchGovernor
      /** Coordenador global multiprojeto ComfyUI/RunPod (injetável em testes). */
      comfyCoordinator?: ComfyMultiProjectQueueCoordinator
      /** Máximo de referências independentes em pipeline simultânea no lote. */
      referenceBatchMaxParallelItems?: number
      /** Configuração opcional de retomada automática para lotes de referências (testes). */
      referenceBatchAutoResume?: { baseDelayMs?: number; maxAttempts?: number }
      /** Configuração opcional de retomada automática para lotes de storyboard/frames (testes). */
      sceneFrameAutoResume?: { baseDelayMs?: number; maxAttempts?: number }
      /** Configuração opcional de recuperação controlada para geração de conceitos criativos (testes). */
      creativeConceptsRecovery?: { maxRetries?: number; retryDelayMs?: number }
      /** Validador de pasta de destino injetável (para testes determinísticos de permissão/espaço). */
      destinationFolderValidator?: typeof validateProductionDestinationFolder
    } = {},
  ) {
    this.executor = opts.executor ?? new AtlasToolsExecutor()
    this.creativeConceptsRecoveryConfig = {
      maxRetries: Math.max(0, opts.creativeConceptsRecovery?.maxRetries ?? 1),
      retryDelayMs: Math.max(
        0,
        opts.creativeConceptsRecovery?.retryDelayMs ?? (process.env.VITEST ? 15 : 3_000),
      ),
    }
    this.destinationFolderValidator = opts.destinationFolderValidator ?? validateProductionDestinationFolder
    if (opts.flowGovernor) {
      this.flowGovernor = opts.flowGovernor
    } else if (process.env.VITEST === 'true') {
      const rlBase = opts.sceneFrameRateLimitBaseBackoffMs ?? opts.referenceBatchInfraRetry?.baseDelayMs
      this.flowGovernor = new FlowDispatchGovernor({
        minCapacity: 1,
        maxCapacity: 5,
        initialCapacity: 1,
        ...(rlBase != null
          ? {
              cooldownMsByCategory: {
                rate_limit: Math.max(10, rlBase),
                temporarily_unavailable: Math.max(10, rlBase),
                connection_failure: Math.max(10, rlBase),
              },
            }
          : {}),
      })
    } else {
      this.flowGovernor = getSharedFlowDispatchGovernor()
    }
    this.comfyCoordinator =
      opts.comfyCoordinator ??
      new ComfyMultiProjectQueueCoordinator({
        getAutomaticSlotLimit: () => runpodAutomaticSlotLimit(sqliteComfyStore.getConfig()),
        callbacks: {
          canProvisionForRun: (runId, item) => {
            if (!item.payload.autonomousApproval) return { allowed: true }
            const run = aiStudioRepository.getRun(runId)
            if (!run || run.autonomyLevel !== 'autonomous_bounded') return { allowed: true }
            const phaseState = this.evaluateAndPersistRunStoryboardPhase(runId, item.ownerUserId, {
              run,
              persist: false,
            })
            if (!phaseState) {
              return {
                allowed: false,
                reason:
                  'Não foi possível avaliar a barreira de imagens da produção (fail-closed: GPU bloqueada por segurança).',
              }
            }
            if (!phaseState.barrier.satisfied) {
              return { allowed: false, reason: phaseState.barrier.summary }
            }
            return { allowed: true }
          },
          onRunUpdated: (runId, ownerUserId, nextState) => {
            this.emitRunUpdated(runId, ownerUserId, nextState as AiStudioProductionState | undefined)
          },
          onItemStatusChanged: (item, batchRes) => {
            if (item.status === 'running') {
              const curRun = aiStudioRepository.getRun(item.runId)
              const isTerminalRun =
                curRun?.status === 'completed' ||
                curRun?.status === 'cancelled' ||
                curRun?.productionState === 'exported' ||
                curRun?.lastCheckpointStep === 'manually_finalized' ||
                curRun?.lastCheckpointStep === 'cancelled_by_user'
              if (!isTerminalRun) {
                aiStudioRepository.updateRunStatus(item.runId, {
                  status: 'producing',
                  productionState: 'generating',
                  lastCheckpointStep: `executing_lipsync_batch_${item.workflowPreset ?? 'ltx-2.3-hq-a'}`,
                  errorMessage: null,
                })
              }
              this.emitJobUpdated(
                item.runId,
                item.id,
                'running',
                `Processando lote de ${item.payload.scenes.length} cenas na GPU (${(item.workflowPreset ?? 'ltx-2.3-hq-a').toUpperCase()})`,
              )
            } else if (item.status === 'completed' || item.status === 'partial_error') {
              if (item.status === 'completed') {
                const curRun = aiStudioRepository.getRun(item.runId)
                if (curRun?.errorMessage) {
                  aiStudioRepository.updateRunStatus(item.runId, { errorMessage: null })
                }
              }
              this.emitJobUpdated(
                item.runId,
                item.id,
                item.status === 'completed' ? 'completed' : 'failed',
                `Lote ${(item.workflowPreset ?? 'ltx-2.3-hq-a').toUpperCase()}: ${batchRes?.completedCount ?? 0}/${batchRes?.totalRequested ?? item.payload.scenes.length} concluída(s) na GPU`,
              )
            } else if (item.status === 'failed') {
              this.emitJobUpdated(
                item.runId,
                item.id,
                'failed',
                item.lastError || 'Falha no lote multi-cena ComfyUI.',
              )
            }
          },
          onPerformancesFinished: (runId, ownerUserId, res) => {
            if (res.status === 'ok') {
              this.autonomousPerfRecoveryRounds.delete(runId)
              this.emitRunUpdated(runId, ownerUserId, 'quality_review')
              this.scheduleAutonomousAdvance(runId, ownerUserId, 'performances_batch_finished')
              return
            }
            const runNow = aiStudioRepository.getRun(runId)
            const isAutonomousActive =
              runNow?.autonomyLevel === 'autonomous_bounded' &&
              !this.pausedRuns.has(runId) &&
              runNow.productionState !== 'paused' &&
              runNow.lastCheckpointStep !== 'paused_by_user'
            const batchErrorText = [
              ...Object.values(res.sceneBatch?.items ?? {}).map((it) => it.errorMessage ?? ''),
              ...(res.sceneResults ?? []).map((sr) => sr.errorMessage ?? ''),
            ].join(' ')
            const isTransientFatalError =
              res.status === 'fatal_error' &&
              !/auth|login|api[\s_-]?key|saldo|balance|quota|budget|or[cç]amento/i.test(batchErrorText)
            if (isAutonomousActive && (res.status === 'partial_error' || isTransientFatalError)) {
              // Se alguma cena falhou por problema persistente no frame-origem (ex.: tatuagem/enquadramento),
              // sinaliza o lote de frames para corrigir a imagem antes de nova renderização na GPU (Seção 6).
              const sourceFrameScenes = (res.sceneResults ?? [])
                .filter((sr) => sr.errorCode === 'PERFORMANCE_QC_NEEDS_SOURCE_FRAME_CORRECTION')
                .map((sr) => sr.sceneNumber)
              if (sourceFrameScenes.length > 0) {
                this.markScenesForSourceFrameCorrection(runId, ownerUserId, sourceFrameScenes)
              }
              this.emitRunUpdated(runId, ownerUserId, 'generating')
              const delayMs = process.env.VITEST ? 25 : 15_000
              this.scheduleAutonomousAdvanceAt(runId, ownerUserId, 'performances_batch_recovery', delayMs)
              return
            }
            if (res.completedCount > 0) {
              this.emitRunUpdated(runId, ownerUserId, 'quality_review')
              this.scheduleAutonomousAdvance(runId, ownerUserId, 'performances_batch_finished')
            } else {
              this.emitRunUpdated(runId, ownerUserId)
            }
          },
          onComfySceneBatchUpdated: (batch, changedItem) => {
            this.emitRunUpdated(batch.runId, batch.ownerUserId)
            const statusForJob: 'queued' | 'running' | 'completed' | 'failed' =
              changedItem?.state === 'completed'
                ? 'completed'
                : changedItem?.state === 'failed'
                  ? 'failed'
                  : changedItem?.state === 'queued'
                    ? 'queued'
                    : batch.status === 'completed'
                      ? 'completed'
                      : batch.status === 'failed'
                        ? 'failed'
                        : batch.status === 'queued'
                          ? 'queued'
                          : 'running'
            const message = changedItem
              ? `${changedItem.sceneId}: ${COMFY_SCENE_STATE_LABELS[changedItem.state]}${changedItem.stageLabel ? ` — ${changedItem.stageLabel}` : ''}`
              : `ComfyUI: ${batch.inProgressCount} em andamento · ${batch.queuedCount} na fila · ${batch.completedCount}/${batch.totalCount} concluídas`
            this.emitJobUpdated(
              batch.runId,
              changedItem ? `${batch.batchId}:s${changedItem.sceneNumber}` : batch.batchId,
              statusForJob,
              message,
            )
            const processingComfyScenes = Object.values(batch.items)
              .filter(
                (it) =>
                  it.state === 'preparing' || it.state === 'generating' || it.state === 'importing',
              )
              .map((it) => it.sceneNumber)
            void this.progressiveEditorService
              ?.syncProcessingStateToEditor(batch.runId, batch.ownerUserId, processingComfyScenes)
              .catch(() => undefined)
          },
        },
      })
    this.flowModelsProbeProvider = opts.flowModelsProbeProvider
    this.callbacks = opts.callbacks ?? {}
    this.progressiveEditorService = new ProgressiveEditorAssemblyService({
      onEditorProjectChanged: (ev) => this.callbacks.onEditorProjectChanged?.(ev),
      onRunUpdated: (runId, ownerUserId) => this.emitRunUpdated(runId, ownerUserId),
    })
    this.transcribeAudio = opts.transcribeAudio ?? transcribeLocalAudio
    this.separateMusicSources = opts.separateMusicSources
    this.musicCachedModelsOverride = opts.musicCachedModelsOverride
    this.antigravityService = opts.antigravityService ?? null
    this.hasLiveAiDirectorRouter = Boolean(
      opts.structuredAiRouter ||
        opts.claudeService ||
        opts.codexService ||
        opts.antigravityService ||
        opts.aiModelsHub ||
        process.env.VITEST !== 'true',
    )
    this.structuredAiRouter =
      opts.structuredAiRouter ??
      new AiStudioStructuredAiRouter({
        claudeService: opts.claudeService ?? null,
        codexService: opts.codexService ?? null,
        antigravityService: opts.antigravityService ?? null,
        aiModelsHub: opts.aiModelsHub ?? null,
      })
    if (process.env.VITEST !== 'true') {
      defaultComfyLipsyncService.setStructuredAiRouter(this.structuredAiRouter)
    }
    this.creativeConceptService =
      opts.creativeConceptService ??
      new AiStudioCreativeConceptService(opts.antigravityService ?? undefined, this.structuredAiRouter)
    this.coverageMapService =
      opts.coverageMapService ??
      new AiStudioCoverageMapService(this.structuredAiRouter)
    this.hasInjectedCoverageMapService = Boolean(opts.coverageMapService)
    this.artDirectionService =
      opts.artDirectionService ??
      new AiStudioArtDirectionService(opts.antigravityService ?? undefined, this.structuredAiRouter)
    this.storyboardService =
      opts.storyboardService ??
      new AiStudioStoryboardService(opts.antigravityService ?? undefined, this.structuredAiRouter)
    this.hasInjectedStoryboardService = Boolean(opts.storyboardService)
    const flowPilotServiceManagerForProbe = new FlowPilotServiceManager({
      resolveNode: () => resolveNodeRuntimeWithCompatHook(),
    })
    this.flowAccountCapabilitiesService =
      opts.flowAccountCapabilitiesService ??
      new FlowAccountCapabilitiesService({
        getInjectedProvider: () =>
        (this.flowModelsProbeProvider ??
          (this.executor.getInjectedFlowProvider() as FlowAccountProbeProvider | null) ??
          null),
        ensureServiceReady:
          process.env.VITEST === 'true'
            ? undefined
            : async () => {
                const startRes = await flowPilotServiceManagerForProbe.ensureStarted({
                  httpUrl: DEFAULT_FLOWPILOT_HTTP_URL,
                  timeoutMs: 25_000,
                })
                return {
                  ready: Boolean(startRes.started || startRes.alreadyRunning),
                  started: startRes.started,
                  error: startRes.error,
                }
              },
        getTimeoutConfig: () => {
          try {
            const cfg = settingsRepository.get()
            return {
              overallTimeoutMs: cfg.flowAccountProbeTimeoutMs,
              maxTransientRetries: cfg.flowAccountProbeMaxRetries,
            }
          } catch {
            return null
          }
        },
        persistCache:
          opts.flowCapabilitiesCacheFilePath !== undefined
            ? Boolean(opts.flowCapabilitiesCacheFilePath)
            : process.env.VITEST !== 'true',
        cacheFilePath: opts.flowCapabilitiesCacheFilePath,
        onSnapshotUpdated: (snapshot) => {
          this.syncFlowImageModelsCatalogFromSnapshot(snapshot)
          try {
            this.callbacks.onFlowAccountCapabilitiesUpdated?.(snapshot)
          } catch {
            /* ignore */
          }
        },
      })
    const refreshAccountCapabilitiesBeforeBatch = async () => {
      if (
        process.env.VITEST === 'true' &&
        !opts.flowAccountCapabilitiesService &&
        !this.flowModelsProbeProvider &&
        !this.executor.getInjectedFlowProvider()
      ) {
        return null
      }
      const shouldEnforceLive =
        process.env.VITEST !== 'true' || Boolean(this.flowModelsProbeProvider)
      const snap = await this.getFlowAccountCapabilities({
        trigger: 'pre_batch',
        forceRefresh: true,
        requireFreshLiveValidation: true,
      })
      if (
        shouldEnforceLive &&
        !isFlowAccountSnapshotUsableForGeneration(snap)
      ) {
        const diag = snap.validationDiagnostics
        const failedStageInfo = diag?.failedStage
          ? diag.stages.find((s) => s.stage === diag.failedStage)
          : null
        const detail = failedStageInfo
          ? `Etapa "${failedStageInfo.label}": ${failedStageInfo.message}${diag && diag.attempts > 1 ? ` (após ${diag.attempts} tentativas)` : ''}`
          : snap.warning || 'FlowPilot indisponível ou sessão não autenticada'
        throw new Error(
          `FLOW_ACCOUNT_LIVE_VALIDATION_REQUIRED: Não foi possível validar ao vivo modelos, benefícios e custos da conta Google Flow antes de continuar (${detail}).`,
        )
      }
      return snap
    }

    const defaultRoutedIdentityTraits = new SingerIdentityTraitsService({
      agy: opts.antigravityService ?? undefined,
      aiRouter: this.structuredAiRouter,
    })
    const defaultRoutedVisualQc = new AntigravityReferenceVisualQcService(
      opts.antigravityService ?? undefined,
      defaultRoutedIdentityTraits,
      this.structuredAiRouter,
    )
    const flowRefSvc =
      typeof this.executor.getFlowReferenceService === 'function'
        ? this.executor.getFlowReferenceService()
        : null
    if (flowRefSvc && typeof flowRefSvc.setRuntimeSingerIdentityTraits === 'function') {
      flowRefSvc.setRuntimeSingerIdentityTraits(
        this.hasLiveAiDirectorRouter ? defaultRoutedIdentityTraits : undefined,
      )
    }
    const flowSceneSvc =
      typeof this.executor.getFlowSceneService === 'function'
        ? this.executor.getFlowSceneService()
        : null
    if (
      opts.sceneFrameQcService !== null &&
      flowSceneSvc &&
      typeof flowSceneSvc.setRuntimeSceneFrameQc === 'function'
    ) {
      flowSceneSvc.setRuntimeSceneFrameQc(opts.sceneFrameQcService ?? defaultRoutedVisualQc)
    }

    this.referenceBatchService = new ReferenceBatchService({
      executor: this.executor,
      visualQc: opts.visualQcService ?? defaultRoutedVisualQc,
      governor: this.flowGovernor,
      maxParallelItems: opts.referenceBatchMaxParallelItems,
      infraRetryBaseDelayMs: opts.referenceBatchInfraRetry?.baseDelayMs,
      infraRetryMaxDelayMs: opts.referenceBatchInfraRetry?.maxDelayMs,
      maxInfraRetriesPerItem: opts.referenceBatchInfraRetry?.maxRetriesPerItem,
      autoResumeBaseDelayMs: opts.referenceBatchAutoResume?.baseDelayMs,
      maxAutoResumeAttempts: opts.referenceBatchAutoResume?.maxAttempts,
      callbacks: {
        onBatchUpdated: (batch) => {
          this.emitRunUpdated(batch.runId, batch.ownerUserId)
          if (
            batch.status === 'waiting_human_approval' &&
            batch.autonomousAdvancerOwned === true
          ) {
            this.scheduleAutonomousAdvance(batch.runId, batch.ownerUserId, 'reference_batch_needs_attention')
          }
        },
        onAllReferencesApproved: (runId, ownerUserId) => {
          this.maybeTriggerAutoStoryboardAfterReferences(runId, ownerUserId)
          this.scheduleAutonomousAdvance(runId, ownerUserId, 'references_all_approved')
        },
        ensureProjectWorkspaceFolder: (projectId, runId) =>
          this.ensureProjectWorkspaceFolder(projectId, runId),
        syncOfficialSingerSheet: (runId, projectId, channelId, ownerUserId) =>
          this.syncPermanentSingerRootWithOfficialSheet(runId, projectId, channelId, ownerUserId),
        refreshAccountCapabilitiesBeforeBatch,
        isTargetClaimedExternally: (runId, refId) =>
          Boolean(this.findActiveOrQueuedTaskForTarget(runId, 'reference_image', refId, undefined)),
      },
    })

    this.sceneFrameBatchService = new SceneFrameBatchService({
      executor: this.executor,
      sceneFrameQc: opts.sceneFrameQcService !== undefined ? opts.sceneFrameQcService : defaultRoutedVisualQc,
      governor: this.flowGovernor,
      autoResumeBaseDelayMs: opts.sceneFrameAutoResume?.baseDelayMs,
      maxAutoResumeAttempts: opts.sceneFrameAutoResume?.maxAttempts,
      callbacks: {
        onBatchUpdated: (batch) => {
          this.emitRunUpdated(batch.runId, batch.ownerUserId)
          const processingFlowScenes = Object.values(batch.items)
            .filter((it) => it.status === 'generating' || it.videoStatus === 'generating')
            .map((it) => it.sceneNumber)
          if (processingFlowScenes.length > 0 || batch.status === 'completed') {
            void this.progressiveEditorService
              .syncProcessingStateToEditor(batch.runId, batch.ownerUserId, processingFlowScenes)
              .catch(() => undefined)
          }
          if (batch.status === 'completed') {
            this.scheduleAutonomousAdvance(batch.runId, batch.ownerUserId, 'frame_batch_completed')
          } else if (
            batch.status === 'waiting_human_approval' &&
            (batch.autonomousAdvancerOwned || batch.approvalMode === 'autonomous')
          ) {
            this.scheduleAutonomousAdvance(batch.runId, batch.ownerUserId, 'frame_batch_needs_attention')
          }
        },
        onImageBarrierSatisfied: (runId, ownerUserId, phaseState) => {
          aiStudioRepository.updateRunStoryboardPhase(runId, phaseState)
          const runAtBarrier = aiStudioRepository.getRun(runId)
          if (runAtBarrier?.autonomyLevel === 'step_by_step') {
            this.emitRunUpdated(runId, ownerUserId)
            return
          }
          this.emitRunUpdated(runId, ownerUserId, 'generating')
          this.comfyCoordinator.triggerDrain()
          this.scheduleAutonomousAdvance(runId, ownerUserId, 'image_barrier_satisfied')
        },
        preparePerformanceSceneLocally: async ({ runId, ownerUserId, sceneNumber, sceneId }) => {
          try {
            const run = aiStudioRepository.getRun(runId)
            if (!run) return
            const project = projectRepository.get(run.projectId)
            if (!project) return
            const scene = aiStudioRepository
              .listStoryboardScenes(runId, ownerUserId)
              .find((s) => s.sceneNumber === sceneNumber)
            if (!scene || scene.sceneKind === 'broll') return
            const latestFrame = aiStudioRepository
              .listSceneAssetsByRun(runId, ownerUserId)
              .filter(
                (a) =>
                  a.sceneNumber === sceneNumber &&
                  a.assetRole === 'frame_image' &&
                  a.approvalStatus === 'approved' &&
                  Boolean(a.localPath) &&
                  fs.existsSync(a.localPath),
              )
              .sort(compareFrameAssetsByPrecedence)[0]
            if (!latestFrame) return
            const resolvedSceneId =
              sceneId || String(scene.attributes?.sceneId || `S${String(sceneNumber).padStart(2, '0')}`)
            const rootDir = project.projectFolderPath
              ? path.resolve(project.projectFolderPath)
              : path.join(process.cwd(), 'workspace', 'projects', project.id)
            // Preparação 100% local (sem GPU, sem RunPod, sem despacho remoto): recorte WAV + validação de prompt LTX.
            const masterTrack = getRunMasterTrack(run)
            let preparedAudio = false
            let audioNote = ''
            if (masterTrack) {
              const binding = await bindLtxSceneInputs({
                run,
                rootDir,
                scene,
                sceneId: resolvedSceneId,
                frame: latestFrame,
              })
              preparedAudio = binding.preparedNewAudio
              audioNote = ` · WAV local ${binding.audioDurationSec.toFixed(1)}s pronto`
            }
            resolveLtxDispatchPrompt({
              scene,
              workflowPreset: run.lipsyncWorkflowPreset,
              captions: masterTrack?.captions ?? [],
              cuts: masterTrack?.cuts ?? [],
            })
            return {
              preparedAudio,
              note: `Frame aprovado${audioNote} · prompt LTX validado localmente (aguardando Fase de Vídeos)`,
            }
          } catch {
            return
          }
        },
        ensureProjectWorkspaceFolder: (projectId, runId) =>
          this.ensureProjectWorkspaceFolder(projectId, runId),
        syncOfficialSingerSheet: (runId, projectId, channelId, ownerUserId) =>
          this.syncPermanentSingerRootWithOfficialSheet(runId, projectId, channelId, ownerUserId),
        // Isolamento por produção: tarefas manuais ou lotes de OUTRAS produções jamais bloqueiam
        // o início/retomada deste lote (o FlowDispatchGovernor coordena a fila global com justiça).
        isAnotherFlowImageFlowActive: (runId) => this.referenceBatchService.isBatchRunning(runId),
        isTargetClaimedExternally: (runId, kind, sceneNumber) =>
          Boolean(
            this.findActiveOrQueuedTaskForTarget(
              runId,
              kind === 'video' ? 'broll_video' : 'scene_frame',
              undefined,
              sceneNumber,
            ),
          ),
        refreshAccountCapabilitiesBeforeBatch,
        interSceneDelayMs: opts.sceneFrameInterSceneDelayMs,
        rateLimitBaseBackoffMs: opts.sceneFrameRateLimitBaseBackoffMs,
        remoteReconciliationIntervalMs: opts.sceneFrameRemoteReconciliationIntervalMs,
        providerCapacityRefreshIntervalMs: opts.sceneFrameProviderCapacityRefreshIntervalMs,
      },
    })
    this.ensureSceneAssetAutoSyncBound()
  }

  private readonly sceneAssetAutoSyncHandler = (ev: {
    kind: 'saved' | 'reviewed'
    asset: {
      runId: string
      ownerUserId: string
      sceneNumber: number
      assetRole: string
    }
  }) => {
    const role = ev.asset.assetRole
    if (role !== 'lipsync_video' && role !== 'broll_video' && role !== 'frame_image') return
    void this.progressiveEditorService
      .syncSceneMediaToEditor(ev.asset.runId, ev.asset.ownerUserId, ev.asset.sceneNumber, {
        respectPause: true,
        reason: ev.kind === 'reviewed' ? 'qc-update' : 'progressive-sync',
      })
      .catch((err) => {
        logger.warn('ai_studio.progressive_editor.auto_sync_failed', {
          runId: ev.asset.runId,
          sceneNumber: ev.asset.sceneNumber,
          error: err instanceof Error ? err.message : String(err),
        })
      })
  }

  private ensureSceneAssetAutoSyncBound(): void {
    try {
      this.unsubSceneAssetChanged = aiStudioRepository.onSceneAssetChanged(
        this.sceneAssetAutoSyncHandler,
      )
    } catch {
      /* DB ainda não inicializado neste contexto */
    }
  }

  /** Garante o projeto único no Editor nativo assim que o storyboard existir (idempotente). */
  async ensureProgressiveEditorProject(runId: string, ownerUserId: string) {
    this.assertRunAccess(runId, ownerUserId)
    this.ensureSceneAssetAutoSyncBound()
    return this.progressiveEditorService.ensureProgressiveEditorProject(runId, ownerUserId, {
      respectPause: false,
    })
  }

  /** Sincroniza incrementalmente uma única cena com o Editor nativo preservando edições manuais. */
  async syncSceneMediaToEditor(
    runId: string,
    ownerUserId: string,
    sceneNumber: number,
    opts?: { respectPause?: boolean; explicitAssetId?: string | null },
  ) {
    this.assertRunAccess(runId, ownerUserId)
    this.ensureSceneAssetAutoSyncBound()
    return this.progressiveEditorService.syncSceneMediaToEditor(runId, ownerUserId, sceneNumber, {
      respectPause: opts?.respectPause ?? false,
      explicitAssetId: opts?.explicitAssetId,
    })
  }

  /** Reconcilia todas as cenas já concluídas no Editor nativo sem sobrescrever edições manuais. */
  async reconcileProgressiveEditor(
    runId: string,
    ownerUserId: string,
    opts?: { respectPause?: boolean },
  ) {
    this.assertRunAccess(runId, ownerUserId)
    this.ensureSceneAssetAutoSyncBound()
    return this.progressiveEditorService.reconcileRunTimeline(runId, ownerUserId, {
      respectPause: opts?.respectPause ?? false,
    })
  }

  /** Atualiza o estado visual de processamento (`processing`) para cenas atualmente em geração. */
  async syncProcessingStateToEditor(
    runId: string,
    ownerUserId: string,
    processingSceneNumbers: number[],
  ) {
    this.assertRunAccess(runId, ownerUserId)
    this.ensureSceneAssetAutoSyncBound()
    return this.progressiveEditorService.syncProcessingStateToEditor(
      runId,
      ownerUserId,
      processingSceneNumbers,
    )
  }

  dispose(): void {
    this.unsubSceneAssetChanged?.()
    this.unsubSceneAssetChanged = null
  }

  private getCachedFlowAccountCapabilities(): FlowAccountCapabilitiesSnapshot | null {
    const cached = this.flowAccountCapabilitiesService.getCachedSnapshot()
    if (cached && this.lastFlowImageModelsCatalog.length === 0) {
      this.syncFlowImageModelsCatalogFromSnapshot(cached)
    }
    return cached
  }

  private syncFlowImageModelsCatalogFromSnapshot(
    accountSnap: FlowAccountCapabilitiesSnapshot | null,
    selectedModelId?: string | null,
  ): AiStudioFlowImageModelOption[] {
    if (!accountSnap) return this.lastFlowImageModelsCatalog
    const liveAsProviderOpts = accountSnap.imageModels.map((m) => ({
      id: m.id,
      label: m.label,
      supportsImage: true,
      supportsVideo: false,
      aspectRatios: m.aspectRatios,
      credits: m.confirmedCredits ?? undefined,
      discoveredFromProvider: m.discoveredLive,
    }))
    const models = buildAiStudioImageModelCatalog(liveAsProviderOpts, {
      discoveredLive: accountSnap.discoveredLive,
      selectedModelId: selectedModelId ?? undefined,
    })
    this.lastFlowImageModelsCatalog = models
    return models
  }

  invalidateFlowAccountCapabilitiesCache(reason = 'account_switch'): void {
    this.flowAccountCapabilitiesService.invalidateCache(reason)
    invalidateFlowPreflightCache(reason, { includeSelftest: reason === 'account_switch' })
    this.lastFlowImageModelsCatalog = []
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

  /**
   * Confirma que a geração real produziu e importou a mídia esperada: arquivo existente, não vazio e registrado
   * a partir do início desta tarefa (referência no grafo visual ou asset da cena com o papel correspondente).
   */
  private verifyGeneratedMediaForTask(
    runId: string,
    ownerUserId: string,
    input: { kind: 'reference_image' | 'scene_frame' | 'broll_video' | 'lipsync_video'; referenceId?: string; sceneNumber?: number },
    taskStartedAtMs: number,
  ): { ok: true } | { ok: false; code: string; message: string } {
    const fileOk = (p: string | null | undefined) => {
      if (!p) return false
      try {
        return fs.statSync(p).size > 0
      } catch {
        return false
      }
    }
    if (input.kind === 'reference_image') {
      const node = input.referenceId
        ? aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)?.graph.nodes[input.referenceId]
        : null
      if (node?.currentLocalPath && fileOk(node.currentLocalPath)) return { ok: true }
      return {
        ok: false,
        code: 'GENERATED_MEDIA_MISSING',
        message: `A referência "${input.referenceId ?? ''}" foi reportada como gerada, mas a imagem não existe no projeto.`,
      }
    }
    const role = input.kind === 'scene_frame' ? 'frame_image' : input.kind === 'broll_video' ? 'broll_video' : 'lipsync_video'
    const toleranceMs = 5_000
    const produced = aiStudioRepository
      .listSceneAssetsByRun(runId, ownerUserId)
      .filter(
        (a) =>
          a.sceneNumber === input.sceneNumber &&
          a.assetRole === role &&
          Date.parse(a.createdAt) >= taskStartedAtMs - toleranceMs &&
          fileOk(a.localPath),
      )
    if (produced.length > 0) return { ok: true }
    return {
      ok: false,
      code: 'GENERATED_MEDIA_MISSING',
      message: `A cena ${input.sceneNumber ?? '-'} foi reportada como concluída, mas nenhum arquivo de ${role} desta execução foi encontrado.`,
    }
  }

  private operationKey(runId: string, kind: AiStudioOperationKind): string {
    return `${runId}:${kind}`
  }

  private hasInFlightOperationForRun(runId: string): boolean {
    if (this.storyboardInFlight.has(runId)) return true
    const prefix = `${runId}:`
    for (const k of this.inFlightOperationPromises.keys()) {
      if (k.startsWith(prefix)) return true
    }
    return false
  }

  private hasActiveOperationOfKind(runId: string, kind: AiStudioOperationKind): boolean {
    if (kind === 'storyboard' && this.storyboardInFlight.has(runId)) return true
    return this.inFlightOperationPromises.has(this.operationKey(runId, kind))
  }

  private setRunOperationRecord(
    runId: string,
    ownerUserId: string,
    record: AiStudioActiveOperationRecord,
    productionStateHint?: AiStudioProductionState,
  ): void {
    let map = this.operationStateByRun.get(runId)
    if (!map) {
      map = new Map()
      this.operationStateByRun.set(runId, map)
    }
    map.set(record.kind, record)
    this.emitRunUpdated(runId, ownerUserId, productionStateHint)
  }

  private runSingleFlightOperation<T>(opts: {
    runId: string
    ownerUserId: string
    kind: AiStudioOperationKind
    initialStage: string
    initialLabel: string
    initialPercent?: number | null
    productionStateHint?: AiStudioProductionState
    fn: (controls: {
      updateProgress: (
        stage: string,
        stageLabel: string,
        percent?: number | null,
        stateHint?: AiStudioProductionState,
      ) => void
    }) => Promise<T>
  }): Promise<T> {
    const key = this.operationKey(opts.runId, opts.kind)
    const existing = this.inFlightOperationPromises.get(key)
    if (existing) {
      logger.info('ai_studio.operation.deduplicated_join', {
        runId: opts.runId,
        kind: opts.kind,
      })
      return existing as Promise<T>
    }

    const nowIso = new Date().toISOString()
    const operationId = `op_${crypto.randomUUID().slice(0, 12)}`
    const baseRecord: AiStudioActiveOperationRecord = {
      operationId,
      runId: opts.runId,
      kind: opts.kind,
      status: 'running',
      stage: opts.initialStage,
      stageLabel: opts.initialLabel,
      percent:
        typeof opts.initialPercent === 'number' && Number.isFinite(opts.initialPercent)
          ? Math.max(0, Math.min(100, Math.round(opts.initialPercent)))
          : null,
      startedAt: nowIso,
      updatedAt: nowIso,
      completedAt: null,
      errorMessage: null,
    }
    this.setRunOperationRecord(opts.runId, opts.ownerUserId, baseRecord, opts.productionStateHint)

    const updateProgress = (
      stage: string,
      stageLabel: string,
      percent?: number | null,
      stateHint?: AiStudioProductionState,
    ) => {
      const prev = this.operationStateByRun.get(opts.runId)?.get(opts.kind) ?? baseRecord
      if (prev.operationId !== operationId || prev.status !== 'running') return
      this.setRunOperationRecord(
        opts.runId,
        opts.ownerUserId,
        {
          ...prev,
          stage,
          stageLabel,
          percent:
            typeof percent === 'number' && Number.isFinite(percent)
              ? Math.max(0, Math.min(100, Math.round(percent)))
              : null,
          updatedAt: new Date().toISOString(),
        },
        stateHint,
      )
    }

    let promise: Promise<T> | null = null
    promise = (async () => {
      try {
        const result = await opts.fn({ updateProgress })
        const doneAt = new Date().toISOString()
        const prev = this.operationStateByRun.get(opts.runId)?.get(opts.kind) ?? baseRecord
        this.setRunOperationRecord(opts.runId, opts.ownerUserId, {
          ...prev,
          status: 'completed',
          stage: 'completed',
          percent: 100,
          updatedAt: doneAt,
          completedAt: doneAt,
          errorMessage: null,
        })
        return result
      } catch (err) {
        if (isAiTurnPausedError(err) || this.pausedRuns.has(opts.runId)) {
          const map = this.operationStateByRun.get(opts.runId)
          if (map?.get(opts.kind)?.operationId === operationId) {
            map.delete(opts.kind)
          }
          this.emitRunUpdated(opts.runId, opts.ownerUserId, 'paused')
          throw err
        }
        const failAt = new Date().toISOString()
        const message = err instanceof Error ? err.message : String(err)
        const prev = this.operationStateByRun.get(opts.runId)?.get(opts.kind) ?? baseRecord
        this.setRunOperationRecord(opts.runId, opts.ownerUserId, {
          ...prev,
          status: 'failed',
          stage: 'failed',
          percent: null,
          updatedAt: failAt,
          completedAt: failAt,
          errorMessage: message,
        })
        throw err
      } finally {
        if (this.inFlightOperationPromises.get(key) === promise) {
          this.inFlightOperationPromises.delete(key)
        }
      }
    })()

    this.inFlightOperationPromises.set(key, promise)
    return promise
  }

  private buildActiveOperationsForRun(
    runId: string,
    ctx: {
      referenceBatch: ReferenceBatchRecord | null
      sceneFrameBatch: SceneFrameBatchRecord | null
      asyncJobs: Array<{
        jobId?: string
        status: string
        toolName: string
        stageLabel?: string | null
        progressPercent?: number | null
        createdAt: string
        updatedAt: string
      }>
      comfyActiveItem?: {
        id: string
        status: string
        label?: string
        updatedAt?: string
      } | null
    },
  ): {
    activeOperations: AiStudioActiveOperationRecord[]
    recentOperationStatuses: Partial<Record<AiStudioOperationKind, AiStudioActiveOperationRecord>>
  } {
    const activeByKind = new Map<AiStudioOperationKind, AiStudioActiveOperationRecord>()
    const recentOperationStatuses: Partial<
      Record<AiStudioOperationKind, AiStudioActiveOperationRecord>
    > = {}

    const recorded = this.operationStateByRun.get(runId)
    if (recorded) {
      for (const [kind, rec] of recorded.entries()) {
        recentOperationStatuses[kind] = rec
        if (rec.status === 'running') {
          activeByKind.set(kind, rec)
        }
      }
    }

    const sbPlan = this.storyboardPlanningByRun.get(runId)
    if (sbPlan?.active && !activeByKind.has('storyboard')) {
      const sbRec: AiStudioActiveOperationRecord = {
        operationId: `sb_${runId}`,
        runId,
        kind: 'storyboard',
        status: 'running',
        stage: sbPlan.stage,
        stageLabel: sbPlan.stageLabel || 'Planejando storyboard cinematográfico...',
        percent:
          sbPlan.hasReliablePercent && typeof sbPlan.realPercent === 'number'
            ? sbPlan.realPercent
            : null,
        startedAt: sbPlan.startedAt || new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        completedAt: null,
        errorMessage: null,
      }
      activeByKind.set('storyboard', sbRec)
      recentOperationStatuses.storyboard = sbRec
    }

    const refBatch = ctx.referenceBatch
    if (refBatch && refBatch.status === 'running' && !activeByKind.has('references')) {
      const refPct =
        refBatch.totalTargets > 0
          ? Math.round((refBatch.approvedCount / refBatch.totalTargets) * 100)
          : null
      const refRec: AiStudioActiveOperationRecord = {
        operationId: refBatch.batchId,
        runId,
        kind: 'references',
        status: 'running',
        stage: refBatch.currentPhase || 'generating',
        stageLabel:
          refBatch.currentStageLabel ||
          `Gerando referências visuais (${refBatch.approvedCount}/${refBatch.totalTargets} aprovadas)...`,
        percent: refPct,
        startedAt: refBatch.startedAt,
        updatedAt: refBatch.updatedAt,
        completedAt: null,
        errorMessage: null,
      }
      activeByKind.set('references', refRec)
      recentOperationStatuses.references = refRec
      if (refBatch.currentPhase === 'qc_reviewing' && !activeByKind.has('quality_control')) {
        activeByKind.set('quality_control', {
          operationId: `${refBatch.batchId}_qc`,
          runId,
          kind: 'quality_control',
          status: 'running',
          stage: 'qc_reviewing',
          stageLabel: 'Avaliando qualidade das referências visuais em paralelo...',
          percent: null,
          startedAt: refBatch.startedAt,
          updatedAt: refBatch.updatedAt,
          completedAt: null,
          errorMessage: null,
        })
      }
    }

    const frameBatch = ctx.sceneFrameBatch
    if (frameBatch && frameBatch.status === 'running') {
      const framesPct =
        frameBatch.totalTargets > 0
          ? Math.round((frameBatch.approvedCount / frameBatch.totalTargets) * 100)
          : null
      if (!activeByKind.has('scene_frames')) {
        const frameRec: AiStudioActiveOperationRecord = {
          operationId: frameBatch.batchId,
          runId,
          kind: 'scene_frames',
          status: 'running',
          stage: frameBatch.currentPhase || 'generating',
          stageLabel:
            frameBatch.queues?.images?.detailLabel ||
            frameBatch.currentStageLabel ||
            `Gerando frames das cenas (${frameBatch.approvedCount}/${frameBatch.totalTargets})...`,
          percent: framesPct,
          startedAt: frameBatch.startedAt,
          updatedAt: frameBatch.updatedAt,
          completedAt: null,
          errorMessage: null,
        }
        activeByKind.set('scene_frames', frameRec)
        recentOperationStatuses.scene_frames = frameRec
      }
      if (
        (frameBatch.queues?.brollVideos?.status === 'active' ||
          frameBatch.currentPhase?.includes('broll')) &&
        !activeByKind.has('broll_videos')
      ) {
        const bTotal = frameBatch.brollTotalScenes ?? 0
        const bDone = frameBatch.brollVideosCompletedCount ?? 0
        activeByKind.set('broll_videos', {
          operationId: `${frameBatch.batchId}_broll`,
          runId,
          kind: 'broll_videos',
          status: 'running',
          stage: 'generating_broll_video',
          stageLabel:
            frameBatch.queues?.brollVideos?.detailLabel ||
            (bTotal > 0 ? `Produzindo vídeos B-roll (${bDone}/${bTotal})...` : 'Produzindo vídeos B-roll...'),
          percent: bTotal > 0 ? Math.round((bDone / bTotal) * 100) : null,
          startedAt: frameBatch.startedAt,
          updatedAt: frameBatch.updatedAt,
          completedAt: null,
          errorMessage: null,
        })
      }
      if (
        (frameBatch.queues?.qc?.status === 'active' || frameBatch.currentPhase === 'qc_reviewing') &&
        !activeByKind.has('quality_control')
      ) {
        activeByKind.set('quality_control', {
          operationId: `${frameBatch.batchId}_qc`,
          runId,
          kind: 'quality_control',
          status: 'running',
          stage: 'qc_reviewing',
          stageLabel:
            frameBatch.queues?.qc?.detailLabel || 'Avaliando qualidade das cenas em paralelo...',
          percent: null,
          startedAt: frameBatch.startedAt,
          updatedAt: frameBatch.updatedAt,
          completedAt: null,
          errorMessage: null,
        })
      }
    }

    const activeJobStatuses = new Set([
      'queued',
      'running',
      'awaiting_provider',
      'downloading',
      'reconciling',
    ])
    for (const j of ctx.asyncJobs) {
      if (!activeJobStatuses.has(j.status)) continue
      const tl = j.toolName.toLowerCase()
      const kind: AiStudioOperationKind = tl.includes('reference')
        ? 'references'
        : tl.includes('lipsync') || tl.includes('comfy')
          ? 'comfy_performances'
          : tl.includes('broll') || tl.includes('video')
            ? 'broll_videos'
            : 'scene_frames'
      if (!activeByKind.has(kind)) {
        const jobRec: AiStudioActiveOperationRecord = {
          operationId: j.jobId || `job_${kind}_${runId}`,
          runId,
          kind,
          status: 'running',
          stage: j.status,
          stageLabel:
            j.stageLabel ||
            (kind === 'comfy_performances'
              ? 'Renderizando performances no ComfyUI...'
              : kind === 'broll_videos'
                ? 'Gerando vídeos B-roll...'
                : kind === 'references'
                  ? 'Gerando referências visuais...'
                  : 'Gerando imagens das cenas...'),
          percent:
            kind === 'comfy_performances' &&
            typeof j.progressPercent === 'number' &&
            j.progressPercent > 0 &&
            j.progressPercent < 100
              ? Math.round(j.progressPercent)
              : null,
          startedAt: j.createdAt,
          updatedAt: j.updatedAt,
          completedAt: null,
          errorMessage: null,
        }
        activeByKind.set(kind, jobRec)
        recentOperationStatuses[kind] = jobRec
      }
    }

    if (ctx.comfyActiveItem && !activeByKind.has('comfy_performances')) {
      const comfyRec: AiStudioActiveOperationRecord = {
        operationId: ctx.comfyActiveItem.id,
        runId,
        kind: 'comfy_performances',
        status: 'running',
        stage: ctx.comfyActiveItem.status,
        stageLabel:
          ctx.comfyActiveItem.label ||
          (ctx.comfyActiveItem.status === 'running'
            ? 'Renderizando performances no ComfyUI...'
            : 'Performances na fila do ComfyUI...'),
        percent: null,
        startedAt: ctx.comfyActiveItem.updatedAt || new Date().toISOString(),
        updatedAt: ctx.comfyActiveItem.updatedAt || new Date().toISOString(),
        completedAt: null,
        errorMessage: null,
      }
      activeByKind.set('comfy_performances', comfyRec)
      recentOperationStatuses.comfy_performances = comfyRec
    }

    const activeOperations = Array.from(activeByKind.values())
    if (activeByKind.has('creative_concepts') && activeByKind.has('music_analysis')) {
      activeOperations.sort((a, b) => {
        if (a.kind === 'creative_concepts' && b.kind === 'music_analysis') return -1
        if (a.kind === 'music_analysis' && b.kind === 'creative_concepts') return 1
        return 0
      })
    }

    return {
      activeOperations,
      recentOperationStatuses,
    }
  }

  private computeConceptLockState(
    run: AiStudioRun,
    ctx: {
      concepts: Array<{ id: string; title: string; status: string }>
      visualBible: { version: number } | null
      graphRec: ReturnType<typeof aiStudioRepository.getVisualDependencyGraph>
      scenes: Array<{ flowPrompt?: string | null; ltxPrompt?: string | null; veoPrompt?: string | null }>
      sceneAssetsCount: number
      hasEditorProject: boolean
      activeOperations: AiStudioActiveOperationRecord[]
    },
  ): AiStudioConceptLockState {
    const activeConcept =
      ctx.concepts.find((c) => c.id === run.approvedConceptId) ??
      ctx.concepts.find((c) => c.status === 'approved') ??
      null
    const graphNodes = ctx.graphRec ? Object.values(ctx.graphRec.graph.nodes) : []
    const generatableRefs = graphNodes.filter(
      (n) =>
        n.nodeKind !== 'permanent_singer_identity' &&
        n.nodeKind !== 'permanent_band_identity' &&
        n.status !== 'permanent_registered',
    )
    const generatedReferencesCount = generatableRefs.filter((n) => Boolean(n.currentLocalPath)).length
    const promptsCount = ctx.scenes.filter((s) =>
      Boolean(s.flowPrompt?.trim() || s.ltxPrompt?.trim() || s.veoPrompt?.trim()),
    ).length

    const dependents = {
      hasVisualBible: Boolean(ctx.visualBible),
      visualBibleVersion: ctx.visualBible?.version ?? null,
      referencesCount: generatableRefs.length,
      generatedReferencesCount,
      scenesCount: ctx.scenes.length,
      promptsCount,
      sceneAssetsCount: ctx.sceneAssetsCount,
      hasEditorProject: ctx.hasEditorProject,
    }

    // 1. Bloqueio rígido durante geração da Bíblia Visual ou de qualquer etapa derivada em andamento
    const derivedOpKinds = new Set<AiStudioOperationKind>([
      'art_direction',
      'references',
      'storyboard',
      'scene_frames',
      'broll_videos',
      'comfy_performances',
      'quality_control',
      'editing',
      'export',
    ])
    const activeArtOp = ctx.activeOperations.find(
      (op) => op.kind === 'art_direction' && op.status === 'running',
    )
    if (activeArtOp) {
      return {
        mode: 'locked_in_progress',
        locked: true,
        canSwitchNow: false,
        requiresConfirmationToSwitch: false,
        activeConceptId: activeConcept?.id ?? run.approvedConceptId ?? null,
        activeConceptTitle: activeConcept?.title ?? null,
        lockingStage: activeArtOp.stage || 'art_direction',
        statusLabel: 'Conceito travado durante a geração da Bíblia Visual',
        reasonMessage:
          'A Bíblia Visual está sendo gerada com base no conceito selecionado. Para trocar a proposta, primeiro cancele ou conclua esta etapa.',
        dependents,
      }
    }

    const activeDerivedOp = ctx.activeOperations.find(
      (op) => derivedOpKinds.has(op.kind) && op.status === 'running',
    )
    if (activeDerivedOp) {
      const stageNames: Record<AiStudioOperationKind, string> = {
        music_analysis: 'a análise musical',
        creative_concepts: 'a geração de conceitos',
        coverage_map: 'o planejamento do mapa de cobertura',
        art_direction: 'a geração da Bíblia Visual',
        references: 'a geração de referências visuais',
        storyboard: 'o planejamento do storyboard',
        scene_frames: 'a geração de imagens das cenas',
        broll_videos: 'a geração de vídeos B-roll',
        comfy_performances: 'a renderização de performances no ComfyUI',
        quality_control: 'o controle de qualidade',
        editing: 'a montagem da edição',
        export: 'a exportação do vídeo',
      }
      const stageName = stageNames[activeDerivedOp.kind] ?? 'o processamento atual'
      return {
        mode: 'locked_in_progress',
        locked: true,
        canSwitchNow: false,
        requiresConfirmationToSwitch: false,
        activeConceptId: activeConcept?.id ?? run.approvedConceptId ?? null,
        activeConceptTitle: activeConcept?.title ?? null,
        lockingStage: activeDerivedOp.kind,
        statusLabel: `Conceito travado durante ${stageName}`,
        reasonMessage: `Não é possível trocar o conceito enquanto ${stageName} está em andamento. Primeiro pause/cancele ou conclua esta etapa.`,
        dependents,
      }
    }

    // 2. Após conclusão da Bíblia Visual ou criação de derivados: travado por padrão até confirmação explícita
    const hasDerivedArtifacts =
      dependents.hasVisualBible ||
      dependents.referencesCount > 0 ||
      dependents.scenesCount > 0 ||
      dependents.sceneAssetsCount > 0 ||
      dependents.hasEditorProject

    if ((activeConcept || run.approvedConceptId) && hasDerivedArtifacts) {
      const parts: string[] = []
      if (dependents.hasVisualBible) {
        parts.push(`Bíblia Visual v${dependents.visualBibleVersion ?? 1}`)
      }
      if (dependents.referencesCount > 0) {
        parts.push(`${dependents.referencesCount} referência(s)`)
      }
      if (dependents.scenesCount > 0) {
        parts.push(`${dependents.scenesCount} cena(s) de storyboard`)
      }
      if (dependents.sceneAssetsCount > 0) {
        parts.push(`${dependents.sceneAssetsCount} mídia(s) de cena`)
      }
      const lockingStage = dependents.hasEditorProject
        ? 'editing'
        : dependents.sceneAssetsCount > 0
          ? 'scene_frames'
          : dependents.scenesCount > 0
            ? 'storyboard'
            : dependents.referencesCount > 0
              ? 'references'
              : 'art_direction'
      return {
        mode: 'locked_with_dependents',
        locked: true,
        canSwitchNow: true,
        requiresConfirmationToSwitch: true,
        activeConceptId: activeConcept?.id ?? run.approvedConceptId ?? null,
        activeConceptTitle: activeConcept?.title ?? null,
        lockingStage,
        statusLabel:
          dependents.scenesCount > 0 || dependents.generatedReferencesCount > 0
            ? 'Conceito travado · produção derivada ativa'
            : 'Conceito travado após geração da Bíblia Visual',
        reasonMessage: `Conceito vinculado a ${parts.join(', ')}. Trocar o conceito agora pode invalidar a Bíblia Visual, referências visuais, storyboard e prompts já gerados.`,
        dependents,
      }
    }

    return {
      mode: 'unlocked',
      locked: false,
      canSwitchNow: true,
      requiresConfirmationToSwitch: false,
      activeConceptId: activeConcept?.id ?? run.approvedConceptId ?? null,
      activeConceptTitle: activeConcept?.title ?? null,
      lockingStage: 'concept_review',
      statusLabel: activeConcept ? 'Conceito selecionado' : 'Aguardando seleção de conceito',
      reasonMessage: '',
      dependents,
    }
  }

  private hasActiveOrQueuedTaskForRun(runId: string, excludeTaskId?: string): boolean {
    for (const q of ['flow_image', 'flow_video', 'comfy_lipsync'] as ProviderQueueKind[]) {
      const active = this.activeTaskByQueue[q]
      if (active && active.runId === runId && active.id !== excludeTaskId && !active.cancelled) {
        return true
      }
      if (this.queues[q].some((t) => t.runId === runId && t.id !== excludeTaskId && !t.cancelled)) {
        return true
      }
    }
    return false
  }

  private findActiveOrQueuedTaskForTarget(
    runId: string,
    kind?: 'reference_image' | 'scene_frame' | 'broll_video' | 'lipsync_video',
    targetRefId?: string,
    sceneNumber?: number,
  ): QueuedTask | null {
    const matches = (t: QueuedTask) => {
      if (t.cancelled || t.runId !== runId) return false
      if (kind && t.kind && t.kind !== kind) return false
      if (targetRefId && t.targetRefId === targetRefId) return true
      if (sceneNumber != null && t.sceneNumber === sceneNumber) return true
      return false
    }
    for (const q of ['flow_image', 'flow_video', 'comfy_lipsync'] as ProviderQueueKind[]) {
      const active = this.activeTaskByQueue[q]
      if (active && matches(active)) return active
      const queued = this.queues[q].find(matches)
      if (queued) return queued
    }
    return null
  }

  private hasActiveOrQueuedTaskForTarget(
    runId: string,
    targetRefId?: string,
    sceneNumber?: number,
    kind?: 'reference_image' | 'scene_frame' | 'broll_video' | 'lipsync_video',
  ): boolean {
    return Boolean(this.findActiveOrQueuedTaskForTarget(runId, kind, targetRefId, sceneNumber))
  }

  private ensureProjectWorkspaceFolder(projectId: string, runId?: string): string {
    const project = projectRepository.get(projectId)
    if (!project) throw new Error(`Projeto "${projectId}" não encontrado.`)
    let folder = project.projectFolderPath?.trim() || ''
    if (!folder && runId) {
      const existingRun = aiStudioRepository.getRun(runId)
      if (existingRun?.workspaceFolderPath?.trim()) {
        folder = path.resolve(existingRun.workspaceFolderPath.trim())
        projectRepository.update(project.id, { projectFolderPath: folder })
      }
    }
    if (!folder) {
      folder = buildDefaultAiStudioProjectDir(getUserDataPath(), project.id, project.name)
      ensureAiStudioProjectLayout(folder)
      projectRepository.update(project.id, { projectFolderPath: folder })
    } else {
      folder = path.resolve(folder)
      ensureAiStudioProjectLayout(folder)
    }
    if (runId) {
      const run = aiStudioRepository.getRun(runId)
      if (run && !run.workspaceFolderPath?.trim()) {
        aiStudioRepository.updateRunStatus(runId, { workspaceFolderPath: folder })
      }
    }
    return path.resolve(folder)
  }

  private syncPermanentSingerRootWithOfficialSheet(
    runId: string,
    projectId: string,
    channelId: string | null,
    ownerUserId: string,
  ): void {
    if (!channelId) return
    const profile = aiStudioRepository.getArtistProfileByChannel(channelId, ownerUserId)
    if (!profile) return
    const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    if (!graphRec) return
    const synced = syncPermanentIdentityRootsInGraph(graphRec.graph, profile)
    if (synced.changed) {
      aiStudioRepository.saveVisualDependencyGraph({
        ownerUserId,
        projectId,
        runId,
        graph: graphRec.graph,
        flowProjectId: graphRec.flowProjectId,
        flowProjectTitle: graphRec.flowProjectTitle,
      })
    }
  }

  /**
   * Auto-cura idempotente de frames cujas cenas foram reclassificadas de B-roll para performance
   * (ex.: `B02` -> `I02`, `B03` -> `V13`), mantendo `ai_studio_scene_assets.scene_id` alinhado ao
   * `sceneId` atual da cena antes de qualquer envio ao ComfyUI (LTX).
   */
  private reconcileReclassifiedSceneFrameAssets(
    run: AiStudioRun,
    ownerUserId: string,
    scenes?: ReturnType<typeof aiStudioRepository.listStoryboardScenes>,
  ): number {
    const list = scenes ?? aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    let totalRebound = 0
    for (const sc of list) {
      const prevId = resolvePreviousMisclassifiedSceneId(sc)
      const currentSceneId = String(sc.attributes?.sceneId ?? '').trim()
      if (!prevId || !currentSceneId || prevId === currentSceneId) continue
      const updated = aiStudioRepository.rebindSceneAssetsSceneId({
        runId: run.id,
        ownerUserId,
        sceneNumber: sc.sceneNumber,
        fromSceneId: prevId,
        toSceneId: currentSceneId,
        assetRoles: ['frame_image'],
      })
      if (updated > 0) {
        totalRebound += updated
        logger.info('ai_studio.storyboard.rebound_reclassified_frame_assets', {
          runId: run.id,
          sceneNumber: sc.sceneNumber,
          previousSceneId: prevId,
          newSceneId: currentSceneId,
          updatedCount: updated,
        })
      }
    }
    return totalRebound
  }

  /**
   * Reconcilia cenas legadas que foram classificadas erroneamente como `broll` (`NARRATIVE_BROLL`)
   * mas retratam o cantor cantando (`VOCAL_PERFORMANCE`) ou músicos da banda tocando
   * (`INSTRUMENTAL_PERFORMANCE`), roteando-as automaticamente de volta ao ComfyUI (LTX-2.3)
   * sem apagar frames já aprovados e sem alterar o estado de pausa/execução da produção.
   */
  private reconcileMisclassifiedBrollScenes(run: AiStudioRun, ownerUserId: string): number {
    const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    this.reconcileReclassifiedSceneFrameAssets(run, ownerUserId, scenes)
    for (const sc of scenes) {
      const prevId = resolvePreviousMisclassifiedSceneId(sc)
      const currId = String(sc.attributes?.sceneId ?? '').trim()
      if (prevId && currId && prevId !== currId) {
        aiStudioRepository.rebindReclassifiedSceneFrameAssets({
          runId: run.id,
          ownerUserId,
          sceneNumber: sc.sceneNumber,
          previousSceneId: prevId,
          newSceneId: currId,
        })
      }
    }
    const brollScenes = scenes.filter(
      (s) => resolveStoryboardSceneCategory(s) === 'NARRATIVE_BROLL',
    )
    if (brollScenes.length === 0) return 0

    const project = projectRepository.get(run.projectId)
    const channelId = run.channelId || project?.channelId || null
    const artistProfile = channelId
      ? aiStudioRepository.getArtistProfileByChannel(channelId, ownerUserId)
      : null
    const singerName = artistProfile?.stageName?.trim() || null
    const bandMemberNames = (artistProfile?.bandMembers ?? [])
      .map((m) => m.name.trim())
      .filter(Boolean)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    const referenceKindsById = new Map<string, string>()
    if (graphRec?.graph?.nodes) {
      for (const [id, node] of Object.entries(graphRec.graph.nodes)) {
        referenceKindsById.set(id, node.nodeKind)
      }
    }

    const track = getRunMasterTrack(run)
    const maxSceneEnd = scenes.reduce((acc, s) => Math.max(acc, s.editEndSec || 0), 0)
    const masterDurationSec = Math.max(track?.duration ?? 0, maxSceneEnd)

    let maxVocalSeq = 0
    let maxInstrSeq = 0
    for (const sc of scenes) {
      const sid = String(sc.attributes?.sceneId ?? '').trim().toUpperCase()
      const mv = /^V(\d+)$/.exec(sid)
      if (mv) maxVocalSeq = Math.max(maxVocalSeq, Number(mv[1]))
      const mi = /^I(\d+)$/.exec(sid)
      if (mi) maxInstrSeq = Math.max(maxInstrSeq, Number(mi[1]))
    }

    let reclassified = 0
    for (const sc of brollScenes) {
      const attrs = (sc.attributes ?? {}) as Record<string, unknown>
      const participants = Array.isArray(attrs.participants)
        ? attrs.participants.map((p) => String(p ?? '').trim()).filter(Boolean)
        : []
      const instruments = Array.isArray(attrs.instruments)
        ? attrs.instruments.map((x) => String(x ?? '').trim()).filter(Boolean)
        : []
      const referenceIds = Array.isArray(attrs.referenceIds)
        ? attrs.referenceIds.map((r) => String(r ?? '').trim()).filter(Boolean)
        : []
      const lyricExcerpt = String(attrs.lyricExcerpt ?? attrs.songExcerpt ?? '')
      const check = detectPerformanceContentInBroll(
        {
          musicalSection: String(attrs.musicalSection ?? ''),
          lyricExcerpt,
          participants,
          instruments,
          referenceIds,
          framing: String(attrs.framing ?? ''),
          bodyMotion: String(attrs.bodyMotion ?? ''),
          flowPrompt: sc.flowPrompt,
          veoPrompt: sc.veoPrompt || String(attrs.veoPrompt ?? ''),
        },
        {
          singerName,
          bandMemberNames,
          referenceKindsById,
        },
      )
      if (check.misclassifiedAs === 'none') continue

      const targetCategory = check.misclassifiedAs
      const isVocal = targetCategory === 'VOCAL_PERFORMANCE'
      const newSceneId = isVocal
        ? `V${String((maxVocalSeq += 1)).padStart(2, '0')}`
        : `I${String((maxInstrSeq += 1)).padStart(2, '0')}`

      const editDur = Math.max(0.5, sc.editEndSec - sc.editStartSec)
      const maxTotalMargin = Math.max(0, 11.95 - editDur)
      const halfMarginCap = Number(Math.min(0.65, maxTotalMargin / 2).toFixed(3))
      const preMargin = Number(Math.min(halfMarginCap, Math.max(0, sc.editStartSec)).toFixed(3))
      const postMargin = Number(
        Math.min(halfMarginCap, Math.max(0, masterDurationSec - sc.editEndSec)).toFixed(3),
      )
      const genStartSec = Number(Math.max(0, sc.editStartSec - preMargin).toFixed(3))
      const genEndSec = Number(Math.min(masterDurationSec || sc.editEndSec, sc.editEndSec + postMargin).toFixed(3))
      const generationDurationSec = Number(Math.max(0.5, genEndSec - genStartSec).toFixed(3))
      const syncOffsetSec = Number((sc.editStartSec - genStartSec).toFixed(3))

      const previousSceneId = String(attrs.sceneId || `S${String(sc.sceneNumber).padStart(2, '0')}`).trim()
      const nextAttrs: Record<string, unknown> = {
        ...attrs,
        previousMisclassifiedSceneId: previousSceneId,
        sceneId: newSceneId,
        category: targetCategory,
        videoEngine: 'comfy_ltx25',
        performanceMode: isVocal ? 'vocal_lipsync' : 'instrumental_performance',
        generationDurationSec,
        audioWindowLabel: formatAudioWindowLabel(genStartSec, genEndSec, syncOffsetSec),
        veoPrompt: '',
      }

      const dispatch = resolveLtxDispatchPrompt({
        scene: {
          sceneKind: 'vocal_lipsync',
          intervalClass: isVocal ? 'lead_vocal' : 'instrumental',
          requiresLipSync: isVocal,
          genStartSec,
          genEndSec,
          ltxPrompt: sc.ltxPrompt || '',
          flowPrompt: sc.flowPrompt || '',
          attributes: nextAttrs,
        },
        workflowPreset: run.lipsyncWorkflowPreset,
        captions: track?.captions ?? [],
        cuts: track?.cuts ?? [],
      })
      nextAttrs.ltxPromptProvenance = ltxPromptProvenance(dispatch)

      aiStudioRepository.updateStoryboardSceneClassification({
        id: sc.id,
        sceneKind: 'vocal_lipsync',
        intervalClass: isVocal ? 'lead_vocal' : 'instrumental',
        requiresLipSync: isVocal,
        genStartSec,
        genEndSec,
        syncOffsetSec,
        ltxPrompt: dispatch.prompt,
        veoPrompt: '',
        attributes: nextAttrs,
      })

      if (previousSceneId && previousSceneId !== newSceneId) {
        aiStudioRepository.rebindSceneAssetsSceneId({
          runId: run.id,
          ownerUserId,
          sceneNumber: sc.sceneNumber,
          fromSceneId: previousSceneId,
          toSceneId: newSceneId,
          assetRoles: ['frame_image'],
        })
      }

      reclassified += 1
      logger.warn('ai_studio.storyboard.legacy_broll_reclassified_to_comfy', {
        runId: run.id,
        sceneNumber: sc.sceneNumber,
        previousSceneId: attrs.sceneId ?? null,
        newSceneId,
        targetCategory,
        reasons: check.reasons,
      })
    }

    if (reclassified > 0) {
      try {
        this.sceneFrameBatchService.getReconciledBatch(run.id, ownerUserId)
      } catch {
        /* best-effort batch sync */
      }
    }
    return reclassified
  }

  /**
   * Reconcilia automaticamente entradas `uncertain_needs_reconciliation` cujo desfecho já está comprovado
   * (mídia aprovada em disco OU job ComfyUI/RunPod interrompido por reinicialização/falha sem execução ativa).
   * Não altera jobs remotos do Google Flow ainda potencialmente ativos ou ambíguos (fail-closed contra duplicidade).
   */
  private autoReconcileResolvedUncertainEntries(runId: string, ownerUserId: string): number {
    const uncertainEntries = aiStudioRepository
      .listCostLedgerByRun(runId)
      .filter((c) => c.status === 'uncertain_needs_reconciliation')
    if (uncertainEntries.length === 0) return 0

    const assets = aiStudioRepository.listSceneAssetsByRun(runId, ownerUserId)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    const asyncJobs = defaultAiStudioAsyncJobManager.listJobsByRun(runId, ownerUserId)
    const activeJobRequestIds = new Set(
      asyncJobs
        .filter(
          (j) =>
            j.status === 'queued' ||
            j.status === 'running' ||
            j.status === 'awaiting_provider' ||
            j.status === 'downloading' ||
            j.status === 'reconciling',
        )
        .map((j) => j.requestId),
    )
    const comfyRunningForRun = this.comfyCoordinator.hasPendingOrRunningForRun(runId)
    const hasValidApprovedAsset = (sceneNumber: number | null, role: string): boolean =>
      sceneNumber != null &&
      assets.some(
        (a) =>
          a.sceneNumber === sceneNumber &&
          a.assetRole === role &&
          a.approvalStatus === 'approved' &&
          Boolean(a.localPath) &&
          fs.existsSync(a.localPath),
      )

    let reconciledCount = 0
    for (const entry of uncertainEntries) {
      if (activeJobRequestIds.has(entry.requestId)) continue

      let targetAlreadyCompletedOnDisk = false
      if (entry.toolName === 'flow_generate_image') {
        if (entry.sceneNumber != null) {
          targetAlreadyCompletedOnDisk = hasValidApprovedAsset(entry.sceneNumber, 'frame_image')
        } else if (entry.referenceId) {
          const node = graphRec?.graph.nodes[entry.referenceId]
          targetAlreadyCompletedOnDisk = Boolean(
            node?.status === 'approved' && node.currentLocalPath && fs.existsSync(node.currentLocalPath),
          )
        }
      } else if (entry.toolName === 'flow_generate_broll') {
        targetAlreadyCompletedOnDisk = hasValidApprovedAsset(entry.sceneNumber, 'broll_video')
      } else if (entry.toolName === 'comfy_generate_lipsync') {
        targetAlreadyCompletedOnDisk = hasValidApprovedAsset(entry.sceneNumber, 'lipsync_video')
      }

      if (targetAlreadyCompletedOnDisk) {
        const hasBilledCost = (entry.actualUsd ?? 0) > 0 || (entry.actualCredits ?? 0) > 0
        aiStudioRepository.reconcileCostLedgerEntry({
          targetRequestId: entry.requestId,
          providerOutcome: hasBilledCost ? 'completed_and_billed' : 'never_received_by_provider',
          actualCredits: entry.actualCredits ?? 0,
          actualUsd: entry.actualUsd ?? 0,
          providerJobId: entry.providerJobId ?? undefined,
        })
        reconciledCount += 1
        continue
      }

      if (
        entry.toolName === 'comfy_generate_lipsync' &&
        !comfyRunningForRun &&
        (entry.errorCode === 'ATLAS_RESTART_IN_FLIGHT_JOB' || entry.errorCode === 'COMFY_LIPSYNC_FAILED')
      ) {
        const accruedUsd = Math.max(0, Number(entry.actualUsd ?? 0) || 0)
        aiStudioRepository.reconcileCostLedgerEntry({
          targetRequestId: entry.requestId,
          providerOutcome: accruedUsd > 0 ? 'completed_and_billed' : 'never_received_by_provider',
          actualCredits: 0,
          actualUsd: accruedUsd,
          providerJobId: entry.providerJobId ?? undefined,
        })
        reconciledCount += 1
      }
    }

    if (reconciledCount > 0) {
      logger.info('ai_studio.cost_ledger.auto_reconciled', { runId, reconciledCount })
    }
    return reconciledCount
  }

  private reconcileStaleGeneratingRun(
    run: AiStudioRun,
    ownerUserId: string,
    opts?: { aggressive?: boolean },
  ): AiStudioRun {
    // Integridade do storyboard: corrige cenas de cantor/banda classificadas erroneamente como B-roll,
    // preservando integralmente frames aprovados e sem alterar o estado de pausa da produção.
    try {
      this.reconcileMisclassifiedBrollScenes(run, ownerUserId)
    } catch {
      /* best-effort storyboard integrity reconciliation */
    }

    // Jamais alterar produções pausadas, canceladas, finalizadas ou reabertas manualmente pelo usuário
    const isUserPaused =
      run.lastCheckpointStep === 'paused_by_user' ||
      run.lastCheckpointStep === 'cancelled_by_user' ||
      run.lastCheckpointStep === 'manually_finalized' ||
      run.lastCheckpointStep === 'reopened_by_user' ||
      run.status === 'paused' ||
      run.status === 'cancelled' ||
      run.status === 'completed' ||
      run.productionState === 'exported'
    if (!isUserPaused) {
      try {
        this.autoReconcileResolvedUncertainEntries(run.id, ownerUserId)
      } catch {
        /* best-effort ledger reconciliation */
      }
    }
    const isLegacyRunpodBudgetPaused =
      run.lastCheckpointStep === 'budget_limit_reached' ||
      run.lastCheckpointStep === 'awaiting_gpu_authorization'

    // Libera automaticamente produções pausadas por travas legadas de orçamento USD (sem tocar em pausas do usuário)
    if (!isUserPaused && isLegacyRunpodBudgetPaused) {
      aiStudioRepository.updateRunStatus(run.id, {
        status: 'producing',
        productionState: 'quality_review',
        lastCheckpointStep: 'reconciled_legacy_budget_gate',
        errorMessage: null,
      })
      this.emitRunUpdated(run.id, ownerUserId, 'quality_review')
      return aiStudioRepository.getRun(run.id) ?? run
    }

    // Reconcilia bloqueios financeiros artificiais LEGADOS exclusivos do Google Flow em lotes persistidos
    if (!isUserPaused) {
      try {
        this.referenceBatchService.getReconciledBatch(run.id, ownerUserId)
        this.sceneFrameBatchService.getReconciledBatch(run.id, ownerUserId)
      } catch {
        /* best-effort reconciliation */
      }
    }

    // Reconcilia erros legados de travas financeiras artificiais sem apagar mídias/storyboards
    // e preservando integralmente pausas explícitas do usuário.
    if (
      !isUserPaused &&
      (run.status === 'recoverable_error' ||
        run.productionState === 'failed' ||
        run.productionState === 'paused') &&
      run.errorMessage &&
      isLegacyArtificialFlowFinancialBlock(run.errorMessage)
    ) {
      const hasScenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId).length > 0
      const hasGraph = Boolean(aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId))
      const hasBible = Boolean(aiStudioRepository.getLatestVisualBible(run.id))
      const healedState: AiStudioProductionState = hasScenes
        ? 'quality_review'
        : hasGraph && hasBible
          ? 'reference_review'
          : 'draft'
      aiStudioRepository.updateRunStatus(run.id, {
        status: 'producing',
        productionState: healedState,
        lastCheckpointStep: 'reconciled_legacy_flow_financial_block',
        errorMessage: null,
      })
      this.emitRunUpdated(run.id, ownerUserId, healedState)
      return aiStudioRepository.getRun(run.id) ?? run
    }

    // Auto-cura de `run.errorMessage` obsoleto (estado incerto já resolvido/comitado, erros transitórios/UNIQUE,
    // ou produções que já concluíram todas as mídias), preservando bloqueios financeiros/autenticação reais.
    const isActivelyRunningNow =
      this.hasActiveOrQueuedTaskForRun(run.id) ||
      this.referenceBatchService.isBatchRunningInProcess(run.id) ||
      this.sceneFrameBatchService.isBatchRunning(run.id) ||
      this.comfyCoordinator.hasPendingOrRunningForRun(run.id) ||
      this.hasInFlightOperationForRun(run.id)

    if (!isUserPaused && run.errorMessage?.trim()) {
      const errText = run.errorMessage.trim()
      const isRealHardBlocker =
        /\b(FLOW_INSUFFICIENT_CREDITS|FLOW_PLAN_BENEFIT_EXHAUSTED|INSUFFICIENT_PROVIDER_BALANCE|PROVIDER_FLOW_BALANCE_INSUFFICIENT|BUDGET_LIMIT_REACHED|BUDGET_AUTHORIZATION_REQUIRED|STORAGE_INSUFFICIENT_SPACE|ENOSPC|FLOW_SESSION_NOT_AUTHENTICATED|FLOW_PROJECT_MISMATCH)\b/i.test(
          errText,
        )
      if (!isRealHardBlocker) {
        const uncertainMsgMatch = /estado incerto\s*\(([^)]+)\)/i.exec(errText)
        const isUncertainReconcileError =
          Boolean(uncertainMsgMatch) || /aguardando reconcilia[cç][aã]o/i.test(errText)
        let shouldClearStaleUncertainOrActive = false
        if (isUncertainReconcileError) {
          const ledgerEntries = aiStudioRepository.listCostLedgerByRun(run.id)
          const referencedReqId = uncertainMsgMatch?.[1]?.trim() ?? null
          const referencedStillUncertain = referencedReqId
            ? ledgerEntries.some(
                (c) => c.requestId === referencedReqId && c.status === 'uncertain_needs_reconciliation',
              )
            : false
          const anyNonImageUncertain = ledgerEntries.some(
            (c) =>
              c.status === 'uncertain_needs_reconciliation' &&
              c.toolName !== 'flow_generate_image',
          )
          if (!referencedStillUncertain || !anyNonImageUncertain) {
            shouldClearStaleUncertainOrActive = true
          }
        } else if (run.productionState === 'generating' && isActivelyRunningNow) {
          shouldClearStaleUncertainOrActive = true
        }

        if (shouldClearStaleUncertainOrActive) {
          aiStudioRepository.updateRunStatus(run.id, {
            status: run.productionState === 'failed' ? 'producing' : run.status,
            productionState:
              run.productionState === 'failed'
                ? isActivelyRunningNow
                  ? 'generating'
                  : 'quality_review'
                : run.productionState,
            errorMessage: null,
          })
          run = aiStudioRepository.getRun(run.id) ?? { ...run, errorMessage: null }
        } else {
          const isAutoHealableError =
            /unique\s+constraint\s+failed:\s*ai_studio_cost_ledger|flow_session_busy|flow_poll_timeout|flow_remote_job_confirmed_not_found|comfy_lipsync_failed|respondeu\s+404|host\s+sem\s+capacidade|n[aã]o\s+h[aá]\s+gpu\s+livre|internal\s+error|fetch\s+failed|settings\s+popover\s+did\s+not\s+open|add\s+media\s+dialog\s+did\s+not\s+open|flow\s+does\s+not\s+offer\s+(?:mode|ratio|outputs|aspect|count)\b|this\s+operation\s+was\s+aborted/i.test(
              errText,
            )
          const scenesForHeal = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
          const graphForHeal = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
          const bibleForHeal = aiStudioRepository.getLatestVisualBible(run.id)
          const assetsForHeal = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
          const genRefs = graphForHeal
            ? Object.values(graphForHeal.graph.nodes).filter(
                (n) =>
                  n.nodeKind !== 'permanent_singer_identity' &&
                  n.nodeKind !== 'permanent_band_identity',
              )
            : []
          const refsComplete =
            genRefs.length > 0 &&
            genRefs.every(
              (n) => n.status === 'approved' || n.lockedForProduction || (n.visuallyApprovedByHuman && n.lockedByHuman),
            )
          const doneFrames = new Set(
            assetsForHeal
              .filter((a) => a.assetRole === 'frame_image' && a.approvalStatus !== 'rejected')
              .map((a) => a.sceneNumber),
          )
          const doneBroll = new Set(
            assetsForHeal
              .filter((a) => a.assetRole === 'broll_video' && a.approvalStatus !== 'rejected')
              .map((a) => a.sceneNumber),
          )
          const donePerf = new Set(
            assetsForHeal
              .filter((a) => a.assetRole === 'lipsync_video' && a.approvalStatus !== 'rejected')
              .map((a) => a.sceneNumber),
          )
          const brollCount = scenesForHeal.filter((s) => s.sceneKind === 'broll').length
          const perfCount = scenesForHeal.filter((s) => s.sceneKind !== 'broll').length
          const allMediaComplete =
            refsComplete &&
            scenesForHeal.length > 0 &&
            doneFrames.size >= scenesForHeal.length &&
            doneBroll.size >= brollCount &&
            donePerf.size >= perfCount
          const projectForHeal = projectRepository.get(run.projectId)
          const hasEditorProj = Boolean(
            run.editorProjectId
              ? editorRepository.getProject(run.editorProjectId)
              : projectForHeal
                ? editorRepository.findByMusicProjectId(projectForHeal.id)
                : null,
          )

          if (isAutoHealableError || allMediaComplete) {
            const healedState: AiStudioProductionState =
              allMediaComplete && hasEditorProj
                ? 'ready_for_review'
                : run.productionState && run.productionState !== 'failed'
                  ? run.productionState
                  : scenesForHeal.length > 0
                    ? 'quality_review'
                    : graphForHeal && bibleForHeal
                      ? 'reference_review'
                      : 'draft'
            aiStudioRepository.updateRunStatus(run.id, {
              status: 'producing',
              productionState: healedState,
              lastCheckpointStep:
                healedState === 'ready_for_review'
                  ? 'ready_for_editor_review'
                  : run.lastCheckpointStep || 'reconciled_auto_healed_transient_error',
              errorMessage: null,
            })
            this.emitRunUpdated(run.id, ownerUserId, healedState)
            return aiStudioRepository.getRun(run.id) ?? run
          }
        }
      }
    }

    if (run.productionState !== 'generating') return run
    const looksLikeStaleExecution =
      opts?.aggressive === true ||
      Boolean(run.lastCheckpointStep && run.lastCheckpointStep.startsWith('executing_'))
    if (!looksLikeStaleExecution) return run
    if (isActivelyRunningNow) {
      return run
    }

    const asyncJobs = defaultAiStudioAsyncJobManager.listJobsByRun(run.id, ownerUserId)
    const hasActiveDbJob = asyncJobs.some(
      (j) =>
        j.status === 'queued' ||
        j.status === 'running' ||
        j.status === 'awaiting_provider' ||
        j.status === 'downloading' ||
        j.status === 'reconciling',
    )
    if (hasActiveDbJob) return run

    const hasGraph = Boolean(aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId))
    const hasBible = Boolean(aiStudioRepository.getLatestVisualBible(run.id))
    const hasScenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId).length > 0
    const targetState: AiStudioProductionState =
      hasScenes
        ? 'quality_review'
        : hasGraph && hasBible
          ? 'reference_review'
          : 'draft'

    aiStudioRepository.updateRunStatus(run.id, {
      status: 'producing',
      productionState: targetState,
      lastCheckpointStep: 'reconciled_idle_generating_state',
      errorMessage: null,
    })
    this.emitRunUpdated(run.id, ownerUserId, targetState)
    return aiStudioRepository.getRun(run.id) ?? run
  }

  listHubData(ownerUserId: string): AiStudioIpcHubData {
    // Produção cujo projeto foi excluído não aparece mais no painel.
    const runsRaw = aiStudioRepository.listAllRuns(ownerUserId).filter((run) => projectRepository.get(run.projectId))
    const flowSnap = this.flowGovernor.getSnapshot()
    const comfySnap = this.comfyCoordinator.getSnapshot()
    const queuedComfyItems = comfySnap.items.filter((i) => i.status === 'queued' || i.status === 'running' || i.status === 'waiting_retry')
    const nowMs = Date.now()

    const runs: AiStudioIpcRunSummary[] = runsRaw.map((rawRun) => {
      const run = this.reconcileStaleGeneratingRun(rawRun, ownerUserId, { aggressive: false })
      const project = projectRepository.get(run.projectId)
      const track = project ? getRunMasterTrack(run) : null
      const concepts = aiStudioRepository.listConcepts(run.id)
      const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
      const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
      const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
      const consumption = aiStudioRepository.getRunConsumptionSummary(run.id)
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

      // Progresso REAL calculado exclusivamente de artefatos persistidos (Seção 8)
      const generatableRefs = graphRec
        ? Object.values(graphRec.graph.nodes).filter(
            (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
          )
        : []
      const refsTotal = generatableRefs.length
      const refsApproved = generatableRefs.filter(
        (n) => n.status === 'approved' || n.lockedForProduction || (n.visuallyApprovedByHuman && n.lockedByHuman),
      ).length

      const framesTotal = scenes.length
      const brollScenes = scenes.filter((s) => s.sceneKind === 'broll')
      const perfScenes = scenes.filter((s) => s.sceneKind !== 'broll')
      const brollTotal = brollScenes.length
      const performancesTotal = perfScenes.length

      const doneFrameScenes = new Set<number>()
      const doneBrollScenes = new Set<number>()
      const donePerfScenes = new Set<number>()
      let finalMp4Path: string | null = null
      let hasAnyPreviewExport = false

      for (const a of assets) {
        if (a.assetRole === 'preview_export') {
          hasAnyPreviewExport = true
          if (
            (a.approvalStatus === 'approved' || /final/i.test(a.relativePath || a.localPath)) &&
            fs.existsSync(a.localPath)
          ) {
            if (!finalMp4Path) finalMp4Path = a.localPath
          }
          continue
        }
        if (a.assetRole === 'frame_image' && a.approvalStatus === 'approved' && fs.existsSync(a.localPath)) {
          if (evaluateSceneFrameLtx25Eligibility(a).allowed || a.lockedByHuman) {
            doneFrameScenes.add(a.sceneNumber)
          }
        } else if (a.assetRole === 'broll_video' && a.approvalStatus === 'approved' && fs.existsSync(a.localPath)) {
          doneBrollScenes.add(a.sceneNumber)
        } else if (a.assetRole === 'lipsync_video' && a.approvalStatus === 'approved' && fs.existsSync(a.localPath)) {
          donePerfScenes.add(a.sceneNumber)
        }
      }

      const editorProgressiveSummary = editorProj
        ? summarizeProgressiveTimeline(editorProj.timeline)
        : null
      const canonicalCounters = computeCanonicalProductionCounters({
        scenes,
        assets,
        hasTrack: Boolean(track && (track.duration ?? 0) > 0),
        hasApprovedConcept: Boolean(run.approvedConceptId || concepts.some((c) => c.status === 'approved')),
        refsApproved,
        refsTotal,
        hasEditorProject: Boolean(editorProj),
        progressiveSummary: editorProgressiveSummary,
        hasFinalExport: Boolean(finalMp4Path),
        fileExists: (p) => fs.existsSync(p),
      })

      const framesDone = canonicalCounters.framesApproved
      const brollDone = canonicalCounters.brollApproved
      const performancesDone = canonicalCounters.performancesApproved
      const qcApprovedCount = canonicalCounters.frameQc.approved + canonicalCounters.videoQc.approved
      const qcRejectedCount = canonicalCounters.frameQc.rejected + canonicalCounters.videoQc.rejected
      const qcPendingCount =
        canonicalCounters.frameQc.notEvaluated +
        canonicalCounters.frameQc.inconclusive +
        canonicalCounters.frameQc.evaluatorTechnicalError +
        canonicalCounters.videoQc.notEvaluated +
        canonicalCounters.videoQc.inconclusive +
        canonicalCounters.videoQc.evaluatorTechnicalError
      const exportStatus: 'none' | 'preview_only' | 'final_ready' = finalMp4Path
        ? 'final_ready'
        : hasAnyPreviewExport
          ? 'preview_only'
          : 'none'

      const overallPercent =
        run.productionState === 'exported' ? 100 : canonicalCounters.overallProgressPercent

      const stageSummary =
        framesTotal > 0
          ? `${refsApproved}/${refsTotal} refs · ${framesDone}/${framesTotal} frames · ${brollDone}/${brollTotal} B-roll · ${performancesDone}/${performancesTotal} LTX`
          : refsTotal > 0
            ? `${refsApproved}/${refsTotal} referências aprovadas`
            : concepts.length > 0
              ? `${concepts.length} conceito(s) gerados`
              : track
                ? 'Áudio importado'
                : 'Rascunho inicial'

      const createdMs = Date.parse(run.createdAt)
      const elapsedSec = Number.isFinite(createdMs) ? Math.max(0, Math.round((nowMs - createdMs) / 1000)) : 0

      // Posição real nas filas globais
      const flowWaitingImgIdx = flowSnap.waiting.findIndex((w) => w.runId === run.id && w.kind === 'image')
      const flowWaitingVidIdx = flowSnap.waiting.findIndex((w) => w.runId === run.id && w.kind === 'video')
      const flowInFlightImg = flowSnap.inFlight.some((f) => f.runId === run.id && f.kind === 'image')
      const flowInFlightVid = flowSnap.inFlight.some((f) => f.runId === run.id && f.kind === 'video')
      const comfyIdx = queuedComfyItems.findIndex((c) => c.runId === run.id)
      const comfyItem = comfyIdx >= 0 ? queuedComfyItems[comfyIdx]! : null

      // Bloqueadores e histórico classificado de ocorrências reais (Seções 8 e 9)
      const latestRefBatch = aiStudioRepository.getLatestReferenceBatchByRun(run.id, ownerUserId)
      const latestFrameBatch = aiStudioRepository.getLatestSceneFrameBatchByRun(run.id, ownerUserId)
      const refBatchRunning = latestRefBatch?.status === 'running'
      const frameBatchRunning = latestFrameBatch?.status === 'running'
      // Somente guardas reais de custo (recusa real de saldo/benefício reportada pelo provedor externo)
      const hasActiveCostGuard = Boolean(
        (run.productionState === 'paused' || run.productionState === 'failed') &&
          run.errorMessage &&
          /\b(FLOW_INSUFFICIENT_CREDITS|FLOW_PLAN_BENEFIT_EXHAUSTED|INSUFFICIENT_PROVIDER_BALANCE|PROVIDER_FLOW_BALANCE_INSUFFICIENT)\b/i.test(
            run.errorMessage,
          ),
      )
      const runCompleted = run.productionState === 'exported' || exportStatus === 'final_ready'

      const blockers: string[] = []
      const rawDiagnostics: OperationalDiagnosticRecord[] = [
        ...sharedOperationalDiagnostics.list({ runId: run.id, limit: 20 }),
      ]
      const appendDiagnosticIfUnique = (rec: OperationalDiagnosticRecord) => {
        const excerptHead = (rec.rawErrorExcerpt ?? '').slice(0, 48).toLowerCase()
        const duplicate = rawDiagnostics.some(
          (d) =>
            (rec.jobId && d.jobId === rec.jobId) ||
            (excerptHead.length >= 12 &&
              d.stage === rec.stage &&
              d.code === rec.code &&
              (d.rawErrorExcerpt ?? '').slice(0, 48).toLowerCase() === excerptHead),
        )
        if (!duplicate) rawDiagnostics.push(rec)
      }

      if (latestRefBatch && (latestRefBatch.errorMessage || latestRefBatch.lastStopReasonDetail)) {
        const batchMsg = latestRefBatch.errorMessage || latestRefBatch.lastStopReasonDetail || ''
        if (batchMsg.trim()) {
          appendDiagnosticIfUnique(
            classifyOperationalFailure({
              runId: run.id,
              projectId: run.projectId,
              projectName: project?.name ?? run.projectId,
              stage: 'references',
              sceneId: latestRefBatch.currentRefId ?? null,
              errorCode: null,
              errorMessage: batchMsg,
              timestamp: latestRefBatch.updatedAt,
            }),
          )
        }
      }

      if (latestFrameBatch && (latestFrameBatch.errorMessage || latestFrameBatch.lastStopReasonDetail)) {
        const batchMsg = latestFrameBatch.errorMessage || latestFrameBatch.lastStopReasonDetail || ''
        if (batchMsg.trim()) {
          appendDiagnosticIfUnique(
            classifyOperationalFailure({
              runId: run.id,
              projectId: run.projectId,
              projectName: project?.name ?? run.projectId,
              stage:
                latestFrameBatch.currentPhase?.includes('broll') ? 'broll' : 'frames',
              sceneNumber: latestFrameBatch.currentSceneNumber ?? null,
              sceneId: latestFrameBatch.currentSceneId ?? null,
              errorCode: null,
              errorMessage: batchMsg,
              timestamp: latestFrameBatch.updatedAt,
            }),
          )
        }
      }

      if (run.errorMessage?.trim()) {
        appendDiagnosticIfUnique(
          classifyOperationalFailure({
            runId: run.id,
            projectId: run.projectId,
            projectName: project?.name ?? run.projectId,
            stage:
              run.productionState === 'exported'
                ? 'export'
                : run.productionState === 'generating'
                  ? 'frames'
                  : 'runtime',
            errorMessage: run.errorMessage,
            timestamp: run.updatedAt,
          }),
        )
      }

      for (const j of jobs.filter((jj) => jj.status === 'failed').slice(0, 12)) {
        if (!j.errorMessage) continue
        const toolLow = j.toolName.toLowerCase()
        const isReferenceJob =
          toolLow.includes('reference') ||
          (j.sceneNumber == null && Boolean(j.targetRefId?.trim()))
        appendDiagnosticIfUnique(
          classifyOperationalFailure({
            runId: run.id,
            projectId: run.projectId,
            projectName: project?.name ?? run.projectId,
            stage: isReferenceJob
              ? 'references'
              : toolLow.includes('broll') || toolLow.includes('video')
                ? 'broll'
                : toolLow.includes('lipsync') || toolLow.includes('comfy')
                  ? 'performances'
                  : 'frames',
            sceneNumber: j.sceneNumber,
            sceneId: j.targetRefId,
            jobId: j.jobId,
            errorCode: j.errorCode ?? null,
            errorMessage: j.errorMessage,
            timestamp: j.updatedAt || j.createdAt,
          }),
        )
      }

      // Classifica cada ocorrência no ciclo de vida real sem esconder falhas nem apagar logs
      const completedJobsByTarget = new Map<string, string>()
      for (const j of jobs) {
        if (j.status !== 'completed') continue
        const ts = j.updatedAt || j.createdAt
        const keys: string[] = []
        if (j.targetRefId) keys.push(`ref:${j.targetRefId}`)
        if (j.sceneNumber != null) {
          const tl = j.toolName.toLowerCase()
          const sk = tl.includes('broll') || tl.includes('video')
            ? 'broll'
            : tl.includes('lipsync') || tl.includes('comfy')
              ? 'performances'
              : 'frames'
          keys.push(`scene:${sk}:${j.sceneNumber}`)
        }
        for (const k of keys) {
          const prev = completedJobsByTarget.get(k)
          if (!prev || ts > prev) completedJobsByTarget.set(k, ts)
        }
      }

      const diagnostics: OperationalDiagnosticRecord[] = rawDiagnostics
        .map((d): OperationalDiagnosticRecord => {
          const isLegacyFlowCostBlock = isLegacyArtificialFlowFinancialBlock(
            `${d.code} ${d.rawErrorExcerpt ?? ''}`,
          )
          if (isLegacyFlowCostBlock) {
            return {
              ...d,
              isUnexpectedCostAlert: false,
              needsHumanIntervention: false,
              occurrenceStatus: 'resolved',
              resolvedAt: run.updatedAt,
              resolutionNote:
                'Política simplificada do Google Flow ativa — bloqueio financeiro legado preservado apenas no histórico.',
            }
          }

          const isRealCostAlert = Boolean(
            d.isUnexpectedCostAlert ||
              /\b(BUDGET_LIMIT_REACHED|BUDGET_AUTHORIZATION_REQUIRED|FLOW_INSUFFICIENT_CREDITS|FLOW_PLAN_BENEFIT_EXHAUSTED|INSUFFICIENT_PROVIDER_BALANCE|PROVIDER_FLOW_BALANCE_INSUFFICIENT)\b/i.test(
                `${d.code} ${d.rawErrorExcerpt ?? ''}`,
              ),
          )
          if (isRealCostAlert) {
            if (runCompleted || !hasActiveCostGuard) {
              return {
                ...d,
                occurrenceStatus: 'resolved',
                resolvedAt: run.updatedAt,
                resolutionNote: 'Restrição de saldo/orçamento superada ou produção concluída.',
              }
            }
            return {
              ...d,
              needsHumanIntervention: true,
              occurrenceStatus: 'action_required',
              resolvedAt: null,
              resolutionNote: null,
            }
          }

          if (runCompleted) {
            return {
              ...d,
              occurrenceStatus: 'resolved',
              resolvedAt: run.updatedAt,
              resolutionNote: 'Produção concluída com sucesso.',
            }
          }

          // Verifica se toda a etapa ou o alvo específico (referência ou cena) já foi concluído com sucesso posteriormente
          const allMediaDone =
            refsTotal > 0 &&
            refsApproved >= refsTotal &&
            framesTotal > 0 &&
            framesDone >= framesTotal &&
            brollDone >= brollTotal &&
            performancesDone >= performancesTotal

          if (d.stage === 'references') {
            if (refsTotal > 0 && refsApproved >= refsTotal) {
              return {
                ...d,
                occurrenceStatus: 'resolved',
                resolvedAt: run.updatedAt,
                resolutionNote: 'Todas as referências visuais da produção já foram concluídas e aprovadas.',
              }
            }
            if (d.sceneId && graphRec?.graph.nodes[d.sceneId]) {
              const node = graphRec.graph.nodes[d.sceneId]!
              if (node.status === 'approved' || node.lockedForProduction) {
                return {
                  ...d,
                  occurrenceStatus: 'resolved',
                  resolvedAt: node.updatedAt || run.updatedAt,
                  resolutionNote: 'Referência visual já concluída e aprovada.',
                }
              }
            }
          }
          if (
            d.stage === 'frames' &&
            ((d.sceneNumber != null && doneFrameScenes.has(d.sceneNumber)) ||
              (framesTotal > 0 && framesDone >= framesTotal))
          ) {
            return {
              ...d,
              occurrenceStatus: 'resolved',
              resolvedAt: run.updatedAt,
              resolutionNote: 'Frame inicial da cena já gerado com sucesso.',
            }
          }
          if (
            d.stage === 'broll' &&
            ((d.sceneNumber != null && doneBrollScenes.has(d.sceneNumber)) ||
              (brollTotal > 0 && brollDone >= brollTotal))
          ) {
            return {
              ...d,
              occurrenceStatus: 'resolved',
              resolvedAt: run.updatedAt,
              resolutionNote: 'Vídeo B-roll da cena já concluído.',
            }
          }
          if (
            d.stage === 'performances' &&
            ((d.sceneNumber != null && donePerfScenes.has(d.sceneNumber)) ||
              (performancesTotal > 0 && performancesDone >= performancesTotal))
          ) {
            return {
              ...d,
              occurrenceStatus: 'resolved',
              resolvedAt: run.updatedAt,
              resolutionNote: 'Performance musical da cena já renderizada.',
            }
          }
          if (allMediaDone && d.failureDomain !== 'storage' && d.stage !== 'export') {
            return {
              ...d,
              occurrenceStatus: 'resolved',
              resolvedAt: run.updatedAt,
              resolutionNote: 'Todas as mídias desta produção já foram concluídas com sucesso.',
            }
          }

          const completedRefTs = d.sceneId ? completedJobsByTarget.get(`ref:${d.sceneId}`) : undefined
          const completedSceneTs =
            d.sceneNumber != null
              ? completedJobsByTarget.get(`scene:${d.stage}:${d.sceneNumber}`)
              : undefined
          const newerSuccessTs = completedRefTs || completedSceneTs
          if (newerSuccessTs && newerSuccessTs >= d.timestamp) {
            return {
              ...d,
              occurrenceStatus: 'resolved',
              resolvedAt: newerSuccessTs,
              resolutionNote: 'Tentativa posterior para o mesmo item concluída com sucesso.',
            }
          }

          // Falha transitória recuperável sem intervenção humana necessária
          if (d.recoverable && !d.needsHumanIntervention) {
            const isActivelyRetrying =
              activeJobsCount > 0 ||
              refBatchRunning ||
              frameBatchRunning ||
              Boolean(latestRefBatch?.nextAutoResumeAt) ||
              Boolean(latestFrameBatch?.nextAutoResumeAt) ||
              latestRefBatch?.pauseReason === 'provider_unavailable' ||
              latestFrameBatch?.pauseReason === 'provider_unavailable' ||
              run.productionState === 'generating' ||
              run.productionState === 'planning' ||
              run.productionState === 'analyzing' ||
              run.productionState === 'draft'
            if (isActivelyRetrying) {
              return {
                ...d,
                occurrenceStatus: 'auto_recovering',
                resolvedAt: null,
                resolutionNote: 'Falha transitória em recuperação automática pelo pipeline.',
              }
            }
            return {
              ...d,
              occurrenceStatus: 'resolved',
              resolvedAt: run.updatedAt,
              resolutionNote: 'Falha transitória superada em execução anterior.',
            }
          }

          // Se o lote/produção já voltou a rodar normalmente sem estar falho/pausado, erros genéricos antigos não são mais bloqueio ativo
          if (
            run.productionState !== 'failed' &&
            run.productionState !== 'paused' &&
            (refBatchRunning || frameBatchRunning || activeJobsCount > 0) &&
            !hasActiveCostGuard &&
            d.failureDomain !== 'storage'
          ) {
            return {
              ...d,
              occurrenceStatus: 'resolved',
              resolvedAt: run.updatedAt,
              resolutionNote: 'Produção retomada e em execução normal após ocorrência anterior.',
            }
          }

          return {
            ...d,
            occurrenceStatus: 'action_required',
            resolvedAt: null,
            resolutionNote: null,
          }
        })
        .sort((a, b) => {
          const prio = (s?: string) =>
            s === 'action_required' ? 0 : s === 'auto_recovering' ? 1 : 2
          const diff = prio(a.occurrenceStatus) - prio(b.occurrenceStatus)
          if (diff !== 0) return diff
          return b.timestamp.localeCompare(a.timestamp)
        })
        .slice(0, 25)

      const actionRequiredDiagnostics = diagnostics.filter(
        (d) => d.occurrenceStatus === 'action_required',
      )
      const autoRecoveringDiagnostics = diagnostics.filter(
        (d) => d.occurrenceStatus === 'auto_recovering',
      )
      const resolvedDiagnostics = diagnostics.filter((d) => d.occurrenceStatus === 'resolved')

      // Eliminação de alertas contraditórios (Seção 11): se existe recuperação autônoma ativa/agendada,
      // suprime simultaneamente "Aguardando intervenção" (detalhes permanecem no histórico de ocorrências).
      const hasActiveAutonomousRecovery =
        run.autonomyLevel === 'autonomous_bounded' &&
        !hasActiveCostGuard &&
        run.productionState !== 'paused' &&
        run.lastCheckpointStep !== 'paused_by_user' &&
        (autoRecoveringDiagnostics.length > 0 ||
          activeJobsCount > 0 ||
          refBatchRunning ||
          frameBatchRunning ||
          Boolean(latestRefBatch?.nextAutoResumeAt) ||
          Boolean(latestFrameBatch?.nextAutoResumeAt) ||
          Boolean(comfyItem) ||
          this.autonomousAdvanceTimers.has(run.id))

      const effectiveActionRequired = hasActiveAutonomousRecovery
        ? actionRequiredDiagnostics.filter(
            (d) =>
              d.isUnexpectedCostAlert ||
              d.failureDomain === 'provider_quota_or_auth' ||
              d.failureDomain === 'storage',
          )
        : actionRequiredDiagnostics

      if (effectiveActionRequired.length > 0) {
        blockers.push(effectiveActionRequired[0]!.provedOrProbableCause)
      }
      if (run.productionState === 'paused') blockers.push('Produção pausada')
      if (run.lastCheckpointStep === 'budget_limit_reached') {
        blockers.push('Limite de orçamento autorizado atingido')
      }
      if (run.lastCheckpointStep?.includes('awaiting_gpu_authorization')) {
        blockers.push('Aguardando autorização explícita de GPU paga')
      }
      if (
        !hasActiveAutonomousRecovery &&
        (run.productionState === 'concept_review' ||
          run.productionState === 'reference_review' ||
          (run.autonomyLevel !== 'autonomous_bounded' && run.productionState === 'quality_review') ||
          (run.autonomyLevel !== 'autonomous_bounded' && run.lastCheckpointStep?.includes('waiting_human_approval')))
      ) {
        blockers.push('Aguardando aprovação humana')
      }

      const occurrences = {
        totalCount: diagnostics.length,
        actionRequiredCount: effectiveActionRequired.length,
        autoRecoveringCount: autoRecoveringDiagnostics.length,
        resolvedCount: resolvedDiagnostics.length,
        hasActiveCostGuard,
        primaryBlockerSummary: effectiveActionRequired[0]?.provedOrProbableCause ?? null,
      }

      const { activeOperations } = this.buildActiveOperationsForRun(run.id, {
        referenceBatch: latestRefBatch,
        sceneFrameBatch: latestFrameBatch,
        asyncJobs: jobs,
        comfyActiveItem: comfyItem
          ? {
              id: comfyItem.id,
              status: comfyItem.status,
              label: comfyItem.projectName
                ? `Renderizando performances no ComfyUI (${comfyItem.projectName})...`
                : undefined,
              updatedAt: comfyItem.startedAt ?? comfyItem.createdAt,
            }
          : null,
      })
      const effectiveActiveCount = Math.max(activeJobsCount, activeOperations.length)
      const effectiveStageSummary =
        activeOperations.length > 0 ? activeOperations[0]!.stageLabel : stageSummary
      const latestVisualBibleForHub = aiStudioRepository.getLatestVisualBible(run.id)
      const conceptLock = this.computeConceptLockState(run, {
        concepts,
        visualBible: latestVisualBibleForHub,
        graphRec,
        scenes,
        sceneAssetsCount: assets.length,
        hasEditorProject: Boolean(editorProj),
        activeOperations,
      })
      const realTaskStats = this.computeRealNextStepAndTasks({
        run,
        hasTrack: Boolean(track),
        conceptsCount: concepts.length,
        hasVisualBible: Boolean(latestVisualBibleForHub),
        refsApproved,
        refsTotal,
        scenesCount: scenes.length,
        framesDone,
        framesTotal,
        brollDone,
        brollTotal,
        performancesDone,
        performancesTotal,
        hasEditorProject: Boolean(editorProj),
        exportStatus,
        activeCount: effectiveActiveCount,
      })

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
        consumption: {
          flowCreditsConsumed: consumption.flowCreditsConsumed,
          imagesGeneratedCount: consumption.imagesGeneratedCount,
          videosGeneratedCount: consumption.videosGeneratedCount,
          comfyJobsCount: consumption.comfyJobsCount,
          runpodUsdConsumed: consumption.runpodUsdConsumed,
        },
        activeApproval: null,
        activeJobsCount: effectiveActiveCount,
        editorProjectId: editorProj?.id ?? run.editorProjectId ?? null,
        progress: {
          overallPercent,
          stageSummary: effectiveStageSummary,
          refsApproved,
          refsTotal,
          framesDone,
          framesTotal,
          brollDone,
          brollTotal,
          performancesDone,
          performancesTotal,
          qcApprovedCount,
          qcRejectedCount,
          qcPendingCount,
          exportStatus,
          finalMp4Path,
          tasksCompletedCount: realTaskStats.tasksCompletedCount,
          tasksPendingCount: realTaskStats.tasksPendingCount,
          tasksInProgressCount: realTaskStats.tasksInProgressCount,
          nextStepLabel: realTaskStats.nextStepLabel,
        },
        finalizationMode: this.resolveFinalizationMode(run),
        paidBudgetAuthorization: run.productionConfig?.paidBudgetAuthorization ?? null,
        elapsedSec,
        queuePosition: {
          flowImageRank: flowInFlightImg ? 0 : flowWaitingImgIdx >= 0 ? flowWaitingImgIdx + 1 : null,
          flowVideoRank: flowInFlightVid ? 0 : flowWaitingVidIdx >= 0 ? flowWaitingVidIdx + 1 : null,
          comfyRank: comfyIdx >= 0 ? comfyIdx + 1 : null,
          comfyItemId: comfyItem?.id ?? null,
          comfyPriority: comfyItem?.priority ?? null,
        },
        blockers,
        diagnostics,
        occurrences,
        activeOperations,
        conceptLock,
      }
    })

    const musicProjects = projectRepository.list({ projectType: 'music' }).map((p) => ({
      id: p.id,
      name: p.name,
      channelId: p.channelId,
      channelName: p.channelName ?? null,
      projectFolderPath: p.projectFolderPath ?? null,
    }))

    const artists = channelRepository.list({ channelType: 'music' }).map((ch) => ({
      id: ch.id,
      name: ch.name,
      hasPermanentIdentity: Boolean(aiStudioRepository.getArtistProfileByChannel(ch.id, ownerUserId)),
    }))

    const defaultImageModel =
      settingsRepository.get().defaultAiStudioImageModel?.trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL

    const storageDir = path.dirname(getDatabasePath())
    const storageCheck = checkStoragePreflight(storageDir)

    return {
      runs,
      musicProjects,
      artists,
      defaultImageModel,
      ltxVersions: listOperationalLtxVersions(),
      storagePreflight: {
        targetDir: storageCheck.targetDir,
        driveLetter: storageCheck.driveLetter,
        freeGb: storageCheck.freeGb,
        totalGb: storageCheck.totalGb,
        status: storageCheck.status,
        warningMessage: storageCheck.warningMessage,
      },
      activeProfile: {
        isIsolated: Boolean(process.env.ATLAS_USER_DATA_DIR?.trim()),
        databasePath: getDatabasePath(),
        ownerUserId,
      },
    }
  }

  validateDestinationFolder(input: {
    folderPath: string
    audioFilePath?: string | null
  }): AiStudioDestinationFolderValidation {
    return this.destinationFolderValidator(input.folderPath, {
      audioFilePath: input.audioFilePath ?? null,
    })
  }

  async createProductionRun(
    input: AiStudioIpcCreateRunInput & { ownerUserId: string },
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    let projectId = input.projectId?.trim() || ''
    const rawAudioPath = input.audioFilePath?.trim() || ''
    const audioSrc = rawAudioPath ? path.resolve(rawAudioPath) : null
    if (audioSrc) {
      if (!fs.existsSync(audioSrc) || !fs.statSync(audioSrc).isFile()) {
        throw new Error(`Arquivo de áudio não encontrado no caminho informado: ${audioSrc}`)
      }
    }
    const audioDir = audioSrc ? path.dirname(audioSrc) : null
    const rawCustomFolder = input.projectFolderPath?.trim() || ''
    const isCustomized = input.projectFolderCustomized === true

    let resolvedDestinationFolder: string | null = null
    let destinationFolderSource: AiStudioDestinationFolderSource = 'atlas_default'
    let shouldUpdateExistingProjectFolder = false

    if (projectId) {
      const existingProject = projectRepository.get(projectId)
      if (!existingProject) {
        throw new Error('Projeto musical selecionado não foi encontrado.')
      }
      const existingFolder = existingProject.projectFolderPath?.trim()
        ? path.resolve(existingProject.projectFolderPath.trim())
        : null

      if (existingFolder) {
        // Preserva o caminho da produção existente salvo alteração explícita pelo usuário
        if (isCustomized && rawCustomFolder) {
          resolvedDestinationFolder = path.resolve(rawCustomFolder)
          destinationFolderSource = 'custom'
          shouldUpdateExistingProjectFolder =
            resolvedDestinationFolder.toLowerCase() !== existingFolder.toLowerCase()
        } else {
          resolvedDestinationFolder = existingFolder
          destinationFolderSource = 'existing_project'
        }
      } else if (rawCustomFolder) {
        resolvedDestinationFolder = path.resolve(rawCustomFolder)
        destinationFolderSource =
          !isCustomized &&
          audioDir &&
          resolvedDestinationFolder.toLowerCase() === path.resolve(audioDir).toLowerCase()
            ? 'audio_folder'
            : 'custom'
        shouldUpdateExistingProjectFolder = true
      } else if (audioDir) {
        resolvedDestinationFolder = path.resolve(audioDir)
        destinationFolderSource = 'audio_folder'
        shouldUpdateExistingProjectFolder = true
      }
    } else {
      // Nova produção: padrão é a pasta onde o WAV/MP3 está localizado, sem criar outra pasta raiz.
      if (rawCustomFolder) {
        resolvedDestinationFolder = path.resolve(rawCustomFolder)
        destinationFolderSource =
          isCustomized
            ? 'custom'
            : audioDir &&
                resolvedDestinationFolder.toLowerCase() === path.resolve(audioDir).toLowerCase()
              ? 'audio_folder'
              : 'custom'
      } else if (audioDir) {
        resolvedDestinationFolder = path.resolve(audioDir)
        destinationFolderSource = 'audio_folder'
      }
    }

    // Valida permissões de escrita e espaço disponível ANTES de criar projeto/execução no banco
    const folderToValidate =
      resolvedDestinationFolder || path.join(path.resolve(getUserDataPath()), 'ai-studio-projects')
    const folderValidation = this.validateDestinationFolder({
      folderPath: folderToValidate,
      audioFilePath: audioSrc,
    })
    if (!folderValidation.canProceed) {
      const code =
        folderValidation.status === 'insufficient_space'
          ? 'DESTINATION_FOLDER_INSUFFICIENT_SPACE'
          : folderValidation.status === 'not_writable'
            ? 'DESTINATION_FOLDER_NOT_WRITABLE'
            : 'DESTINATION_FOLDER_INVALID'
      throw new Error(
        `${code}: ${folderValidation.errorMessage || 'Pasta de destino inválida ou indisponível.'}`,
      )
    }

    if (!projectId) {
      const name = input.projectName?.trim() || `Clipe IA ${new Date().toISOString().slice(0, 10)}`
      const created = projectRepository.create({
        name,
        description: input.userCreativeNotes?.trim() || 'Produção audiovisual iniciada no Atlas AI Studio.',
        projectType: 'music',
        channelId: input.channelId ?? null,
        projectFolderPath: resolvedDestinationFolder,
      })
      projectId = created.id
    } else if (shouldUpdateExistingProjectFolder && resolvedDestinationFolder) {
      projectRepository.update(projectId, { projectFolderPath: resolvedDestinationFolder })
    }

    const project = projectRepository.get(projectId)
    if (!project) throw new Error('Projeto musical não encontrado após criação.')

    if (input.officialLyrics?.trim()) {
      projectRepository.update(project.id, { songLyrics: input.officialLyrics.trim() })
    }
    const workspaceRoot = this.ensureProjectWorkspaceFolder(project.id)

    let linkedTrackId: string | null = null
    if (audioSrc) {
      const existingTracks = musicRepository.list({ projectId: project.id })
      let alreadyImported = existingTracks.find(
        (t) => path.resolve(t.originalPath).toLowerCase() === audioSrc.toLowerCase(),
      )
      if (!alreadyImported && existingTracks.length) {
        // A importação copia o master. O usuário pode voltar a selecionar o arquivo de origem.
        const sourceSize = (await fs.promises.stat(audioSrc)).size
        let sourceHash: string | undefined
        for (const candidate of existingTracks) {
          const stored = await fs.promises.stat(candidate.originalPath).catch(() => null)
          if (!stored?.isFile() || stored.size !== sourceSize) continue
          sourceHash ??= await hashAudioFile(audioSrc)
          if (await hashAudioFile(candidate.originalPath) === sourceHash) {
            alreadyImported = candidate
            break
          }
        }
      }
      if (alreadyImported) {
        linkedTrackId = alreadyImported.id
        if (!Number.isFinite(alreadyImported.duration) || alreadyImported.duration <= 0) {
          await this.repairTrackDurationIfNeeded(alreadyImported.id)
        }
      } else {
        // Importação não-destrutiva: lê o áudio master original sem jamais sobrescrevê-lo
        const imported = await musicRepository.importFromFile(audioSrc, project.id, project.channelId)
        linkedTrackId = imported.id
        if (!Number.isFinite(imported.duration) || imported.duration <= 0) {
          await this.repairTrackDurationIfNeeded(imported.id)
        }
      }
    } else {
      const existingTracks = musicRepository.list({ projectId: project.id })
      if (existingTracks[0]) {
        linkedTrackId = existingTracks[0].id
        if (!Number.isFinite(existingTracks[0].duration) || existingTracks[0].duration <= 0) {
          await this.repairTrackDurationIfNeeded(existingTracks[0].id)
        }
      }
    }

    // Selecionar os 3 modelos do Google Flow de forma independente (Referências, Imagens das Cenas e Vídeos B-roll)
    const cachedAccountCaps = this.getCachedFlowAccountCapabilities()
    const discoveredVideos = cachedAccountCaps?.discoveredLive ? cachedAccountCaps.videoModels : []
    const fallbackDefaultImageModel =
      settingsRepository.get().defaultAiStudioImageModel?.trim() ||
      cachedAccountCaps?.imageModels[0]?.id ||
      DEFAULT_AI_STUDIO_IMAGE_MODEL
    const resolvedReferenceImageModel =
      input.referenceImageModel?.trim() ||
      input.productionConfig?.referenceImageModel?.trim() ||
      input.imageModel?.trim() ||
      fallbackDefaultImageModel
    const resolvedSceneImageModel =
      input.sceneImageModel?.trim() ||
      input.productionConfig?.sceneImageModel?.trim() ||
      input.imageModel?.trim() ||
      resolvedReferenceImageModel
    const dynamicDefaultBrollModel =
      input.brollModel?.trim() ||
      cachedAccountCaps?.benefits.lowerPriorityFreeModels[0] ||
      discoveredVideos.find((m) => m.pricingStatus === 'confirmed_free')?.id ||
      discoveredVideos[0]?.id ||
      ''

    const normalizedDistribution = normalizeSceneDistributionPercentages({
      comfyPercent: input.requestedComfyScenePercent,
      brollPercent: input.requestedBrollScenePercent,
    })

    const validatedLipsyncPreset = assertSupportedLtxPreset(input.lipsyncWorkflowPreset)
    const cutDurationCheck = validateLipsyncCutDurationConfig(
      input.productionConfig?.lipsyncCutDuration,
      validatedLipsyncPreset,
    )
    if (!cutDurationCheck.ok) {
      throw new Error(`${cutDurationCheck.code}: ${cutDurationCheck.message}`)
    }

    const normalizedPrimaryAi = normalizePrimaryAiDirectorConfig(
      input.productionConfig?.primaryAiDirector,
    )
    const normalizedBrollStrategy = normalizeBrollResolutionStrategy(
      input.productionConfig?.brollResolutionStrategy,
      'editor_ai',
    )
    const resolvedEditingDirectorProvider =
      input.productionConfig?.editingDirectorProvider ??
      normalizedPrimaryAi?.stageOverrides?.editing?.provider ??
      normalizedPrimaryAi?.provider

    const mergedProductionConfig = {
      ...(input.productionConfig ?? {}),
      musicStructureReview: null,
      ...(normalizedPrimaryAi
        ? {
            primaryAiDirector: {
              ...normalizedPrimaryAi,
              updatedAt: normalizedPrimaryAi.updatedAt ?? new Date().toISOString(),
            },
          }
        : {}),
      lipsyncCutDuration: cutDurationCheck.normalized,
      brollResolutionStrategy: normalizedBrollStrategy,
      ...(resolvedEditingDirectorProvider
        ? {
            editingDirectorProvider: normalizeEditingDirectorProvider(
              resolvedEditingDirectorProvider,
              'manual',
            ),
          }
        : {}),
      referenceImageModel: resolvedReferenceImageModel,
      sceneImageModel: resolvedSceneImageModel,
      destinationFolderSource,
    }

    const run = aiStudioRepository.createRun({
      ownerUserId: input.ownerUserId,
      projectId: project.id,
      channelId: project.channelId ?? input.channelId ?? null,
      trackId: linkedTrackId,
      workspaceFolderPath: workspaceRoot,
      sunoStyle: input.sunoStyle ?? '',
      userCreativeNotes: input.userCreativeNotes ?? '',
      requestedFormat: input.requestedFormat ?? 'hybrid',
      aspectRatio: input.aspectRatio ?? '16:9',
      autonomyLevel: input.autonomyLevel ?? 'concept_and_refs',
      requestedComfyScenePercent: normalizedDistribution?.comfyPercent ?? null,
      requestedBrollScenePercent: normalizedDistribution?.brollPercent ?? null,
      productionConfig: mergedProductionConfig,
      productionState: 'draft',
      lipsyncWorkflowPreset: validatedLipsyncPreset,
      imageModel: resolvedReferenceImageModel,
      brollModel: dynamicDefaultBrollModel,
      officialLyrics: input.officialLyrics ?? project.songLyrics ?? '',
      language: input.language ?? 'pt-BR',
      pilotMode: false,
      sceneGenerationMode: normalizeAiStudioGenerationMode(input.sceneGenerationMode),
      referenceGenerationMode: normalizeAiStudioGenerationMode(input.referenceGenerationMode),
    })

    this.emitRunUpdated(run.id, input.ownerUserId, 'draft')

    // Modo piloto supervisionado / criação explícita em draft não inicia P02 automaticamente.
    // Fora do modo piloto isolado, preserva integralmente o início automático conforme o nível de autonomia escolhido.
    const isSupervisedIsolatedProfile =
      process.env.ATLAS_ISOLATED_TEST_INSTANCE === '1' ||
      process.env.ATLAS_ISOLATED_TEST_INSTANCE === 'true' ||
      process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === '1' ||
      process.env.ATLAS_AI_STUDIO_FORBID_ALL_PAID_TOOLS === 'true'

    const shouldAutoStartInitialStage =
      input.startAnalysisOnCreate === true
        ? true
        : input.startAnalysisOnCreate === false
          ? false
          : this.autonomousAdvanceEnabledInTests
            ? true
            : process.env.VITEST === 'true'
              ? false
              : isSupervisedIsolatedProfile
                ? false
                : run.autonomyLevel !== 'step_by_step'

    if (linkedTrackId && shouldAutoStartInitialStage) {
      if (run.autonomyLevel === 'autonomous_bounded') {
        this.scheduleAutonomousAdvance(run.id, input.ownerUserId, 'auto_after_creation')
      } else {
        void this.startInitialMusicStage(run).catch((error) => {
          if (isAiTurnPausedError(error) || this.isRunPausedByUser(run.id)) return
          logger.warn('ai_studio.initial_music_stage.failed', { runId: run.id, error: String(error) })
        })
      }
    }

    return this.getWorkspaceSnapshot(run.id, input.ownerUserId)
  }

  private async repairTrackDurationIfNeeded(trackId: string): Promise<number> {
    const track = musicRepository.get(trackId)
    if (!track) return 0
    if (Number.isFinite(track.duration) && track.duration > 0) return track.duration
    const hasOrig = Boolean(track.originalPath && fs.existsSync(track.originalPath))
    const hasPrev = Boolean(track.previewPath && fs.existsSync(track.previewPath))
    if (!hasOrig && !hasPrev) return 0

    const inspected = inspectTrackMasterFirst({
      originalPath: track.originalPath,
      previewPath: track.previewPath,
      dbDurationSec: track.duration,
    })
    let measured =
      Number.isFinite(inspected.masterDurationSec) && inspected.masterDurationSec > 0
        ? inspected.masterDurationSec
        : 0
    if (measured <= 0 && hasOrig) {
      const probed = await probeAudioDuration(track.originalPath)
      if (probed && probed > 0) measured = probed
    }
    if (measured <= 0 && hasPrev) {
      const probed = await probeAudioDuration(track.previewPath)
      if (probed && probed > 0) measured = probed
    }
    if (measured > 0) {
      const rounded = Number(measured.toFixed(3))
      musicRepository.update(track.id, { duration: rounded })
      return rounded
    }
    return 0
  }

  /**
   * Avalia (e opcionalmente persiste no SQLite) a máquina de fases e a Barreira de Conclusão das Imagens
   * para UMA produção específica, a partir dos assets e arquivos reais em disco.
   */
  evaluateAndPersistRunStoryboardPhase(
    runId: string,
    ownerUserId: string,
    opts: {
      run?: AiStudioRun | null
      scenes?: ReturnType<typeof aiStudioRepository.listStoryboardScenes>
      assets?: ReturnType<typeof aiStudioRepository.listSceneAssetsByRun>
      frameBatch?: SceneFrameBatchRecord | null
      comfyBatch?: ComfySceneBatchRecord | null
      persist?: boolean
    } = {},
  ): ProductionStoryboardPhaseState | null {
    try {
      const run = opts.run !== undefined ? opts.run : aiStudioRepository.getRun(runId)
      if (!run) return null
      const scenes = opts.scenes ?? aiStudioRepository.listStoryboardScenes(runId, ownerUserId)
      const assets = opts.assets ?? aiStudioRepository.listSceneAssetsByRun(runId, ownerUserId)
      const frameBatch =
        opts.frameBatch !== undefined
          ? opts.frameBatch
          : aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
      const comfyBatch =
        opts.comfyBatch !== undefined
          ? opts.comfyBatch
          : this.resolveReconciledComfySceneBatch(runId, ownerUserId, assets)
      const state = evaluateProductionStoryboardPhaseState({
        run,
        scenes,
        assets,
        frameBatch,
        comfyBatch,
        fileExists: (p) => {
          try {
            return Boolean(p) && fs.existsSync(p)
          } catch {
            return false
          }
        },
        getFileSize: (p) => {
          try {
            return p && fs.existsSync(p) ? fs.statSync(p).size : 0
          } catch {
            return 0
          }
        },
        isImageDecodable: (p) =>
          opts.persist === false
            ? isImageFileDecodableForUiStatus(p).decodable
            : isImageFileDecodable(p).decodable,
      })
      if (opts.persist !== false) {
        aiStudioRepository.updateRunStoryboardPhase(runId, state)
      }
      return state
    } catch {
      return null
    }
  }

  getWorkspaceSnapshot(runId: string, ownerUserId: string): AiStudioIpcWorkspaceSnapshot {
    let run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error(`Projeto "${run.projectId}" associado à execução não existe.`)

    // Reconcilia automaticamente estado `generating` órfão (ex.: falha antes de criar job) e sincroniza CharacterSheet oficial
    run = this.reconcileStaleGeneratingRun(run, ownerUserId, { aggressive: false })
    this.syncPermanentSingerRootWithOfficialSheet(run.id, project.id, project.channelId, ownerUserId)

    const tracks = musicRepository.list({ projectId: project.id })
    const trackRaw = run.trackId ? tracks.find((t) => t.id === run.trackId) ?? null : tracks[0] ?? null
    const musicStructureReview = getMusicStructureReviewState(trackRaw, run.productionConfig?.musicStructureReview)
    const artistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
      : null

    const existsCache = new Map<string, boolean>()
    const pathExists = (p: string | null | undefined): boolean => {
      if (!p) return false
      const hit = existsCache.get(p)
      if (hit !== undefined) return hit
      let ok = false
      try {
        ok = fs.existsSync(p)
      } catch {
        ok = false
      }
      existsCache.set(p, ok)
      return ok
    }

    let lowConfidenceCueCount = 0
    let persistedMusicQualityReport: MusicQualityControlReport | null =
      this.musicQualityReportByRun.get(run.id) ?? null
    let persistedEstimatedBpm: number | null = this.estimatedBpmByRun.get(run.id) ?? null
    let persistedMusicalInterpretation: AiStudioMusicalInterpretationRecord | null =
      this.musicInterpretationByRun.get(run.id) ?? null
    const rootDirForMeta = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)
    const nowForMetaProbe = Date.now()
    const lastMetaProbeAt = this.musicMetaDiskProbeAtByRun.get(run.id) ?? 0
    const shouldProbeMissingMetaFromDisk =
      nowForMetaProbe - lastMetaProbeAt >= 10_000 ||
      process.env.VITEST === 'true'
    if (
      shouldProbeMissingMetaFromDisk &&
      (!persistedMusicalInterpretation || !persistedMusicQualityReport || persistedEstimatedBpm == null)
    ) {
      this.musicMetaDiskProbeAtByRun.set(run.id, nowForMetaProbe)
      if (trackRaw && !persistedMusicalInterpretation) {
        try {
          const interpPath = path.join(rootDirForMeta, '01_Audio', 'music-interpretation-ai.json')
          if (pathExists(interpPath)) {
            const parsed = JSON.parse(fs.readFileSync(interpPath, 'utf8')) as AiStudioMusicalInterpretationRecord
            if (parsed?.interpretation && parsed?.provenance) {
              persistedMusicalInterpretation = parsed
              this.musicInterpretationByRun.set(run.id, parsed)
            }
          }
        } catch {
          /* opcional */
        }
      }
      if (trackRaw && (!persistedMusicQualityReport || persistedEstimatedBpm == null)) {
        try {
          const perTrackPath = path.join(rootDirForMeta, '01_Audio', `music-analysis-${trackRaw.id}.json`)
          if (pathExists(perTrackPath)) {
            const parsed = JSON.parse(fs.readFileSync(perTrackPath, 'utf8')) as {
              qualityControl?: MusicQualityControlReport | null
              epistemicSeparation?: { measuredFromRealAudio?: { estimatedBpm?: number | null } }
            }
            if (!persistedMusicQualityReport && parsed.qualityControl && typeof parsed.qualityControl === 'object') {
              persistedMusicQualityReport = parsed.qualityControl
              this.musicQualityReportByRun.set(run.id, parsed.qualityControl)
            }
            const trackBpm = parsed.epistemicSeparation?.measuredFromRealAudio?.estimatedBpm
            if (persistedEstimatedBpm == null && typeof trackBpm === 'number' && Number.isFinite(trackBpm)) {
              persistedEstimatedBpm = trackBpm
              this.estimatedBpmByRun.set(run.id, trackBpm)
            }
          }
        } catch {
          /* opcional */
        }
      }
      if (!persistedMusicQualityReport) {
        try {
          const alignedPath = path.join(rootDirForMeta, '02_Legendas', 'subtitles-aligned.json')
          if (pathExists(alignedPath)) {
            const parsed = JSON.parse(fs.readFileSync(alignedPath, 'utf8')) as {
              qualityControl?: MusicQualityControlReport | null
            }
            if (parsed.qualityControl && typeof parsed.qualityControl === 'object') {
              persistedMusicQualityReport = parsed.qualityControl
              this.musicQualityReportByRun.set(run.id, parsed.qualityControl)
            }
          }
        } catch {
          /* opcional */
        }
      }
      if (persistedEstimatedBpm == null) {
        try {
          const analysisPath = path.join(rootDirForMeta, '01_Audio', 'music-analysis.json')
          if (pathExists(analysisPath)) {
            const parsed = JSON.parse(fs.readFileSync(analysisPath, 'utf8')) as {
              estimatedBpm?: number | null
            }
            if (typeof parsed.estimatedBpm === 'number' && Number.isFinite(parsed.estimatedBpm)) {
              persistedEstimatedBpm = parsed.estimatedBpm
              this.estimatedBpmByRun.set(run.id, parsed.estimatedBpm)
            }
          }
        } catch {
          /* opcional */
        }
      }
    }

    if (persistedMusicQualityReport) {
      lowConfidenceCueCount =
        persistedMusicQualityReport.unmatchedLinesCount +
        persistedMusicQualityReport.lowConfidenceLinesCount
    } else if (trackRaw && trackRaw.captions.length > 0 && (run.officialLyrics || project.songLyrics).trim()) {
      const aligned = alignLyricsToAudioCues({
        officialLyrics: run.officialLyrics || project.songLyrics,
        recognizedCues: trackRaw.captions,
      })
      lowConfidenceCueCount = aligned.lowConfidenceCount
    }

    const concepts = aiStudioRepository.listConcepts(run.id)
    const persistedCoverageMap = this.resolvePersistedCoverageMap(run, rootDirForMeta)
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
    const generationReferenceAudits = aiStudioRepository.listGenerationReferenceAudits({
      ownerUserId,
      runId: run.id,
      limit: 200,
    })
    const referenceBatch = this.referenceBatchService.getReconciledBatch(run.id, ownerUserId)
    const sceneFrameBatch = this.sceneFrameBatchService.getReconciledBatch(run.id, ownerUserId)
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

    this.ensureSceneAssetAutoSyncBound()
    const editorProj = run.editorProjectId
      ? editorRepository.getProject(run.editorProjectId)
      : editorRepository.findByMusicProjectId(project.id)

    let editorSummary: AiStudioIpcWorkspaceSnapshot['editorProject'] = null
    if (editorProj) {
      const versioned = aiStudioRepository.getEditorTimelineWithVersion(editorProj.id)
      const assets = editorRepository.listAssets(editorProj.id)
      const assetsMap = new Map(assets.map((a) => [a.id, { ...a, available: pathExists(a.sourcePath) }]))
      const validation = validateTimelineAgainstMaster({
        timeline: editorProj.timeline,
        assetsById: assetsMap,
        expectedMasterDuration: trackRaw?.duration ?? null,
      })
      const editorAiMeta = editorRepository.getAiTimelineMeta(editorProj.id)
      const progressiveSummary = summarizeProgressiveTimeline(editorProj.timeline)
      editorSummary = {
        id: editorProj.id,
        name: editorProj.name,
        version: versioned?.version ?? 1,
        clipCount: editorProj.timeline.clips.length,
        trackCount: editorProj.timeline.tracks.length,
        updatedAt: editorProj.updatedAt,
        hasManualEdits: editorAiMeta.hasManualEdits,
        hasAiOriginalSnapshot: editorAiMeta.hasAiOriginalSnapshot,
        aiOriginalAssembledAt: editorAiMeta.aiOriginalAssembledAt,
        progressiveSummary,
        validation,
      }
    }

    const generationCounters = computeRunGenerationCountersReconciliation({
      graph: graphRec?.graph ?? null,
      costLedger,
      asyncJobs,
      approvals,
    })

    const graphNodesList = Object.values(graphRec?.graph.nodes ?? {})
    const generatableRefNodes = graphNodesList.filter(
      (n) =>
        n.nodeKind !== 'permanent_singer_identity' &&
        n.nodeKind !== 'permanent_band_identity' &&
        n.status !== 'permanent_registered',
    )
    const approvedRefsCount = generatableRefNodes.filter((n) => n.status === 'approved').length
    const totalRefsCount = generatableRefNodes.length
    const waitingForMinRefs =
      storyboardScenes.length === 0 &&
      totalRefsCount > 0 &&
      approvedRefsCount < totalRefsCount
    const refsRealPercent =
      totalRefsCount > 0 ? Math.round((approvedRefsCount / totalRefsCount) * 100) : null
    const promptsReadyCount = storyboardScenes.filter((sc) => Boolean(sc.flowPrompt?.trim())).length

    const storyboardPlanning: StoryboardPlanningProgress =
      this.storyboardPlanningByRun.get(run.id) ?? {
        active: false,
        stage:
          storyboardScenes.length > 0
            ? 'completed'
            : waitingForMinRefs
              ? 'waiting_references'
              : 'idle',
        stageLabel:
          storyboardScenes.length > 0
            ? `Storyboard pronto com ${storyboardScenes.length} cenas planejadas.`
            : waitingForMinRefs
              ? `Aguardando referências visuais mínimas (${approvedRefsCount} de ${totalRefsCount} referências aprovadas).`
              : 'Aguardando planejamento do storyboard.',
        progressPercent:
          storyboardScenes.length > 0
            ? 100
            : waitingForMinRefs && refsRealPercent != null
              ? refsRealPercent
              : 0,
        hasReliablePercent: storyboardScenes.length > 0 || (waitingForMinRefs && refsRealPercent != null),
        realPercent: storyboardScenes.length > 0 ? 100 : waitingForMinRefs ? refsRealPercent : null,
        approvedReferencesCount: approvedRefsCount,
        totalReferencesCount: totalRefsCount,
        plannedScenesCount: storyboardScenes.length,
        totalScenesCount: storyboardScenes.length,
        generatedPromptsCount: promptsReadyCount,
        totalPromptsCount: storyboardScenes.length,
        activeSpecialists: [],
        startedAt: null,
        completedAt: null,
        errorMessage: null,
      }

    const mappedStoryboardSpecs: StoryboardSceneSpec[] = storyboardScenes.map((sc) => {
      const cat = resolveStoryboardSceneCategory(sc)
      const attrs = sc.attributes ?? {}
      const editDur = Number(Math.max(0, sc.editEndSec - sc.editStartSec).toFixed(3))
      const genDur = Number(Math.max(0, sc.genEndSec - sc.genStartSec).toFixed(3))
      return {
        sceneId: String(attrs.sceneId || `S${String(sc.sceneNumber).padStart(2, '0')}`),
        sceneNumber: sc.sceneNumber,
        category: cat,
        videoEngine: engineForStoryboardCategory(cat),
        sceneKind: sc.sceneKind,
        intervalClass: (sc.intervalClass || 'lead_vocal') as StoryboardSceneSpec['intervalClass'],
        requiresLipSync: sc.requiresLipSync,
        editStartSec: sc.editStartSec,
        editEndSec: sc.editEndSec,
        editDurationSec: editDur,
        genStartSec: sc.genStartSec,
        genEndSec: sc.genEndSec,
        generationDurationSec: genDur,
        syncOffsetSec: sc.syncOffsetSec,
        audioWindowLabel:
          typeof attrs.audioWindowLabel === 'string' && attrs.audioWindowLabel
            ? attrs.audioWindowLabel
            : formatAudioWindowLabel(sc.genStartSec, sc.genEndSec, sc.syncOffsetSec),
        musicalSection: String(attrs.musicalSection || ''),
        emotionalIntensity: (String(attrs.emotionalIntensity || 'building') as StoryboardEmotionalIntensity),
        lyricExcerpt: String(attrs.lyricExcerpt ?? attrs.songExcerpt ?? ''),
        participants: Array.isArray(attrs.participants) ? attrs.participants.map(String) : [],
        instruments: Array.isArray(attrs.instruments) ? attrs.instruments.map(String) : [],
        referenceIds: Array.isArray(attrs.referenceIds) ? attrs.referenceIds.map(String) : [],
        referenceLabels: Array.isArray(attrs.referenceLabels) ? attrs.referenceLabels.map(String) : [],
        spatialPosition: String(attrs.spatialPosition || ''),
        framing: String(attrs.framing || ''),
        cameraAngle: String(attrs.cameraAngle || ''),
        focalLength: String(attrs.focalLength || ''),
        cameraMotion: String(attrs.cameraMotion || ''),
        bodyMotion: String(attrs.bodyMotion || ''),
        emotionalExpression: String(attrs.emotionalExpression || ''),
        lighting: String(attrs.lighting || ''),
        flowPrompt: sc.flowPrompt,
        ltxPrompt: sc.ltxPrompt,
        veoPrompt: sc.veoPrompt,
        qcCriteria: Array.isArray(attrs.qcCriteria) ? attrs.qcCriteria.map(String) : [],
        editorialJustification: String(attrs.editorialJustification || ''),
        editorialTransitionNote:
          typeof attrs.editorialTransitionNote === 'string' ? attrs.editorialTransitionNote : undefined,
      }
    })

    const approvedConceptForSnap =
      concepts.find((c) => c.id === run.approvedConceptId || c.status === 'approved') ?? null
    const storyboardValidation =
      mappedStoryboardSpecs.length > 0
        ? validateStoryboardPlan({
          scenes: mappedStoryboardSpecs,
          masterDurationSec: trackRaw?.duration ?? 0,
          format: approvedConceptForSnap?.format ?? 'hybrid',
          validReferenceIds: graphRec ? new Set(Object.keys(graphRec.graph.nodes)) : undefined,
          distinctiveMarks: artistProfile?.distinctiveMarks
            ? [artistProfile.distinctiveMarks]
            : undefined,
        })
        : null
    const cachedFlowCaps = this.getCachedFlowAccountCapabilities()
    const storyboardEstimates =
      mappedStoryboardSpecs.length > 0
        ? computeStoryboardProductionEstimates({
          scenes: mappedStoryboardSpecs,
          imageModelId: resolveRunSceneImageModel(run, DEFAULT_AI_STUDIO_IMAGE_MODEL),
          brollModelId: resolveRunBrollModel(run),
          accountCapabilities: cachedFlowCaps,
          requestedComfyScenePercent: run.requestedComfyScenePercent ?? null,
        })
        : null
    const consumptionSummary = aiStudioRepository.getRunConsumptionSummary(run.id, {
      flowBalanceCredits: cachedFlowCaps?.flowBalanceCredits ?? null,
      regenerationsCount: generationCounters.totalRegenerationsCount,
    })

    const comfySceneBatch = this.resolveReconciledComfySceneBatch(run.id, ownerUserId, sceneAssets)
    const comfySnapForRun = this.comfyCoordinator.getSnapshot()
    const activeComfyItemForRun =
      comfySnapForRun.items.find(
        (i) =>
          i.runId === run.id &&
          (i.status === 'queued' || i.status === 'running' || i.status === 'waiting_retry'),
      ) ?? null
    // "Gerando de verdade": há um lote vivo neste processo agora (despachante/worker em memória), ou o item desta
    // produção está na fila de um coordenador que está rodando. Um lote só marcado "running" no banco (ex.: sobrou
    // de antes de um reinício ou travou) NÃO conta — aí os botões de gerar voltam a ficar disponíveis.
    const comfyGenerationAlive =
      this.comfyCoordinator.isBatchActiveInMemory(run.id) ||
      (activeComfyItemForRun !== null && this.comfyCoordinator.isRunning())
    const comfyActiveLabel =
      comfySceneBatch && (comfySceneBatch.status === 'running' || comfySceneBatch.status === 'queued')
        ? `ComfyUI (máx. ${comfySceneBatch.maxConcurrency}): ${comfySceneBatch.inProgressCount} em andamento · ${comfySceneBatch.queuedCount} na fila · ${comfySceneBatch.completedCount}/${comfySceneBatch.totalCount} concluídas`
        : activeComfyItemForRun?.status === 'running'
          ? 'Renderizando performances no ComfyUI...'
          : 'Performances aguardando na fila ComfyUI...'
    const { activeOperations, recentOperationStatuses } = this.buildActiveOperationsForRun(
      run.id,
      {
        referenceBatch,
        sceneFrameBatch,
        asyncJobs,
        comfyActiveItem:
          activeComfyItemForRun ||
          (comfySceneBatch && (comfySceneBatch.status === 'running' || comfySceneBatch.status === 'queued'))
            ? {
                id: activeComfyItemForRun?.id ?? comfySceneBatch!.batchId,
                status: activeComfyItemForRun?.status ?? comfySceneBatch!.status,
                label: comfyActiveLabel,
                updatedAt:
                  activeComfyItemForRun?.startedAt ??
                  activeComfyItemForRun?.createdAt ??
                  comfySceneBatch?.updatedAt,
              }
            : null,
      },
    )

    const conceptLock = this.computeConceptLockState(run, {
      concepts,
      visualBible,
      graphRec,
      scenes: storyboardScenes,
      sceneAssetsCount: sceneAssets.length,
      hasEditorProject: Boolean(editorSummary),
      activeOperations,
    })

    const framesDoneSnap = storyboardScenes.filter((sc) =>
      sceneAssets.some(
        (a) =>
          a.sceneNumber === sc.sceneNumber &&
          a.assetRole === 'frame_image' &&
          a.approvalStatus === 'approved' &&
          pathExists(a.localPath),
      ),
    ).length
    const brollScenesSnap = storyboardScenes.filter((sc) => sc.sceneKind === 'broll')
    const brollDoneSnap = brollScenesSnap.filter((sc) =>
      sceneAssets.some(
        (a) =>
          a.sceneNumber === sc.sceneNumber &&
          a.assetRole === 'broll_video' &&
          a.approvalStatus === 'approved' &&
          pathExists(a.localPath),
      ),
    ).length
    const perfScenesSnap = storyboardScenes.filter((sc) => sc.sceneKind !== 'broll')
    const perfDoneSnap = perfScenesSnap.filter((sc) =>
      sceneAssets.some(
        (a) =>
          a.sceneNumber === sc.sceneNumber &&
          a.assetRole === 'lipsync_video' &&
          a.approvalStatus === 'approved' &&
          pathExists(a.localPath),
      ),
    ).length
    const snapTaskStats = this.computeRealNextStepAndTasks({
      run,
      hasTrack: Boolean(trackRaw),
      conceptsCount: concepts.length,
      hasVisualBible: Boolean(visualBible),
      refsApproved: approvedRefsCount,
      refsTotal: totalRefsCount,
      scenesCount: storyboardScenes.length,
      framesDone: framesDoneSnap,
      framesTotal: storyboardScenes.length,
      brollDone: brollDoneSnap,
      brollTotal: brollScenesSnap.length,
      performancesDone: perfDoneSnap,
      performancesTotal: perfScenesSnap.length,
      hasEditorProject: Boolean(editorSummary),
      exportStatus: run.productionState === 'exported' ? 'final_ready' : 'none',
      activeCount: activeOperations.length,
    })

    const storyboardPhaseState = this.evaluateAndPersistRunStoryboardPhase(run.id, ownerUserId, {
      run,
      scenes: storyboardScenes,
      assets: sceneAssets,
      frameBatch: sceneFrameBatch,
      comfyBatch: comfySceneBatch,
      persist: false,
    })
    if (storyboardPhaseState) {
      run = {
        ...run,
        storyboardPhase: storyboardPhaseState.phase,
        storyboardPhaseState,
      }
    }

    return {
      run,
      finalizationMode: this.resolveFinalizationMode(run),
      editingDirectorProvider: this.resolveEditingDirectorProvider(run),
      editingDirectorAutonomyMode: this.resolveEditingDirectorAutonomyMode(run),
      nextStepLabel: musicStructureReview.needsConfirmation && trackRaw?.cuts.length
        ? 'Revisar e confirmar a estrutura da música'
        : snapTaskStats.nextStepLabel,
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
          audioAvailable: Boolean(
            (trackRaw.originalPath && pathExists(trackRaw.originalPath)) ||
            (trackRaw.previewPath && pathExists(trackRaw.previewPath)),
          ),
          duration: trackRaw.duration,
          captions: trackRaw.captions,
          cuts: trackRaw.cuts,
          lowConfidenceCueCount,
          musicQualityReport: persistedMusicQualityReport,
          estimatedBpm: persistedEstimatedBpm,
          bpmAssessment: buildBpmAssessment({
            estimatedBpm: persistedEstimatedBpm,
            sunoStyle: run.sunoStyle,
            userCreativeNotes: run.userCreativeNotes,
          }),
          musicalInterpretation: persistedMusicalInterpretation,
        }
        : null,
      musicAnalysisProgress: this.musicAnalysisProgressByRun.get(run.id) ?? null,
      musicStructureReview,
      concepts,
      coverageMap: persistedCoverageMap,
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
      storyboardPlanning,
      activeOperations,
      recentOperationStatuses,
      conceptLock,
      storyboardValidation,
      storyboardEstimates,
      generationCounters,
      consumptionSummary,
      sceneAssets,
      approvals,
      costLedger,
      asyncJobs,
      generationReferenceAudits,
      referenceBatch,
      sceneFrameBatch,
      comfySceneBatch,
      comfyGenerationAlive,
      storyboardPhaseState,
      memories,
      editorProject: editorSummary,
      watchdogLeases: defaultRunpodPilotWatchdog.listLeases(),
      queueStatus: {
        flow_image: { queued: this.queues.flow_image.length, running: this.runningQueues.flow_image },
        flow_video: { queued: this.queues.flow_video.length, running: this.runningQueues.flow_video },
        comfy_lipsync: {
          queued:
            this.queues.comfy_lipsync.length +
            this.comfyCoordinator.getSnapshot().items.filter((i) => i.status === 'queued').length,
          running: this.runningQueues.comfy_lipsync || this.comfyCoordinator.isRunning(),
        },
      },
      factoryTelemetry: this.buildFactoryTelemetryForRun(run.id, referenceBatch, sceneFrameBatch, graphRec),
    }
  }

  private resolveReconciledComfySceneBatch(
    runId: string,
    ownerUserId: string,
    sceneAssets: ReturnType<typeof aiStudioRepository.listSceneAssetsByRun>,
  ): ComfySceneBatchRecord | null {
    const live = this.comfyCoordinator.getLiveSceneBatch(runId)
    const raw = live ?? aiStudioRepository.getLatestComfySceneBatchByRun(runId, ownerUserId)
    if (!raw) return null
    const batch = structuredClone(raw)
    const now = new Date().toISOString()

    // Reconcilia qualquer cena que já possua vídeo final salvo/importado em disco (não rejeitado)
    for (const num of batch.orderedSceneNumbers) {
      const item = batch.items[String(num)]
      if (!item) continue
      if (item.state === 'completed') continue
      const saved = sceneAssets
        .filter(
          (a) =>
            a.sceneNumber === num &&
            a.assetRole === 'lipsync_video' &&
            a.approvalStatus !== 'rejected' &&
            Boolean(a.localPath) &&
            fs.existsSync(a.localPath),
        )
        .sort(
          (a, b) =>
            Number(b.approvalStatus === 'approved') - Number(a.approvalStatus === 'approved') ||
            b.version - a.version,
        )[0]
      if (saved) {
        item.state = 'completed'
        item.progressPercent = 100
        item.assetId = saved.id
        item.localPath = saved.localPath
        item.stageLabel = 'Concluído'
        item.errorCode = null
        item.errorMessage = null
        item.completedAt = item.completedAt ?? now
        item.updatedAt = now
      }
    }

    // Se o lote não está ativo em memória (ex.: após recarregar/reiniciar), reconcilia com a fila persistida
    if (!this.comfyCoordinator.isBatchActiveInMemory(runId, batch.batchId)) {
      const queueItem = persistentProductionQueueStore.getItem(batch.batchId)
      if (queueItem?.status === 'paused') {
        for (const num of batch.orderedSceneNumbers) {
          const item = batch.items[String(num)]
          if (
            item &&
            (item.state === 'queued' ||
              item.state === 'preparing' ||
              item.state === 'generating' ||
              item.state === 'importing')
          ) {
            item.state = 'paused'
            item.progressPercent = null
            item.stageLabel = 'Pausada pelo usuário'
            item.updatedAt = now
          }
        }
        batch.status = 'paused'
      } else if (queueItem?.status === 'queued' || queueItem?.status === 'waiting_retry') {
        for (const num of batch.orderedSceneNumbers) {
          const item = batch.items[String(num)]
          if (item && (item.state === 'preparing' || item.state === 'generating' || item.state === 'importing')) {
            item.state = 'queued'
            item.progressPercent = null
            item.stageLabel = 'Na fila do ComfyUI'
            item.updatedAt = now
          }
        }
        batch.status = 'queued'
      } else if (queueItem?.status === 'cancelled') {
        for (const num of batch.orderedSceneNumbers) {
          const item = batch.items[String(num)]
          if (item && (item.state === 'queued' || item.state === 'paused')) {
            item.state = 'cancelled'
            item.progressPercent = null
            item.stageLabel = 'Cancelada pelo usuário'
            item.updatedAt = now
          }
        }
        batch.status = 'cancelled'
      }
    }

    recomputeComfySceneBatchCounters(batch)
    if (
      !this.comfyCoordinator.isBatchActiveInMemory(runId, batch.batchId) &&
      batch.status === 'running' &&
      batch.totalCount > 0 &&
      batch.completedCount === batch.totalCount
    ) {
      batch.status = 'completed'
      batch.finishedAt = batch.finishedAt ?? now
    }
    return batch
  }

  private buildFactoryTelemetryForRun(
    runId: string,
    referenceBatch: ReferenceBatchRecord | null,
    sceneFrameBatch: SceneFrameBatchRecord | null,
    graphRec: ReturnType<typeof aiStudioRepository.getVisualDependencyGraph>,
  ): NonNullable<AiStudioIpcWorkspaceSnapshot['factoryTelemetry']> {
    const gov = this.flowGovernor.getSnapshot()
    const comfy = this.comfyCoordinator.getSnapshot()
    const binding = persistentProductionQueueStore.getFlowProjectBinding(runId)

    const refItems = referenceBatch ? Object.values(referenceBatch.items) : []
    const frameItems = sceneFrameBatch ? Object.values(sceneFrameBatch.items) : []

    const pendingImages =
      refItems.filter((i) => i.status === 'pending' || i.status === 'waiting_dependencies').length +
      frameItems.filter((i) => i.status === 'pending').length
    const generatingImages =
      refItems.filter((i) => i.status === 'generating').length +
      frameItems.filter((i) => i.status === 'generating').length
    const qcEvaluatingImages =
      refItems.filter((i) => i.status === 'qc_reviewing').length +
      frameItems.filter((i) => i.status === 'qc_reviewing' || i.status === 'evaluating_existing').length
    const approvedImages =
      refItems.filter((i) => i.status === 'approved' || i.status === 'skipped_already_approved').length +
      frameItems.filter((i) => i.status === 'approved' || i.status === 'skipped_already_approved').length
    const regeneratingImages =
      refItems.filter((i) => i.status === 'pending' && i.attempts > 0).length +
      frameItems.filter((i) => i.status === 'pending' && i.attempts > 0).length

    const totalElapsedMs = (referenceBatch?.elapsedMs ?? 0) + (sceneFrameBatch?.elapsedMs ?? 0)
    const totalGen = (referenceBatch?.imagesGeneratedInBatch ?? 0) + (sceneFrameBatch?.imagesGeneratedInBatch ?? 0)
    const avgImageSeconds =
      gov.metrics.avgHoldMsImage != null
        ? Number((gov.metrics.avgHoldMsImage / 1000).toFixed(1))
        : totalGen > 0 && totalElapsedMs > 0
          ? Number((totalElapsedMs / totalGen / 1000).toFixed(1))
          : null
    const approvedImagesPerHour =
      approvedImages > 0 && totalElapsedMs >= 10_000
        ? Number(((approvedImages * 3_600_000) / totalElapsedMs).toFixed(1))
        : null
    const transientFailuresRecovered =
      (referenceBatch?.transientFailuresRecovered ?? 0) +
      (sceneFrameBatch?.transientFailuresRecovered ?? 0) +
      gov.metrics.transientFailures

    return {
      flowGovernor: {
        capacity: gov.capacity,
        minCapacity: gov.minCapacity,
        maxCapacity: gov.maxCapacity,
        inFlightCount: gov.inFlight.length,
        waitingCount: gov.waiting.length,
        providerCooldownUntilMs: gov.providerCooldownUntilMs,
        providerCooldownReason: gov.providerCooldownReason,
        avgWaitMs: gov.metrics.avgWaitMs,
        avgHoldMsImage: gov.metrics.avgHoldMsImage,
        avgHoldMsVideo: gov.metrics.avgHoldMsVideo,
        transientFailures: gov.metrics.transientFailures,
      },
      productionPipeline: {
        pendingImages,
        generatingImages,
        qcEvaluatingImages,
        approvedImages,
        regeneratingImages,
        avgImageSeconds,
        approvedImagesPerHour,
        transientFailuresRecovered,
      },
      comfyQueue: {
        running: comfy.running,
        activeRunId: comfy.activeRunId,
        activePodId: comfy.activePodId,
        reusedPodTransitions: comfy.reusedPodTransitions,
        queuedCount: comfy.items.filter((i) => i.status === 'queued').length,
        items: comfy.items.slice(0, 25).map((i) => ({
          id: i.id,
          runId: i.runId,
          projectId: i.projectId,
          projectName: i.projectName,
          workflowPreset: i.workflowPreset,
          priority: i.priority,
          status: i.status,
          sceneCount: i.sceneCount,
        })),
      },
      flowBinding:
        binding || graphRec?.flowProjectId
          ? {
              flowProjectId: binding?.flowProjectId ?? graphRec?.flowProjectId ?? null,
              flowProjectUrl: binding?.flowProjectUrl ?? null,
              flowProjectTitle: binding?.flowProjectTitle ?? graphRec?.flowProjectTitle ?? null,
              accountId: binding?.accountId ?? null,
            }
          : null,
    }
  }

  async syncWorkspace(runId: string, ownerUserId: string): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error(`Projeto "${run.projectId}" associado à execução não existe.`)

    this.ensureProjectWorkspaceFolder(project.id, run.id)
    this.syncPermanentSingerRootWithOfficialSheet(run.id, project.id, project.channelId, ownerUserId)

    const tracks = musicRepository.list({ projectId: project.id })
    const primaryTrack = run.trackId ? tracks.find((t) => t.id === run.trackId) ?? null : tracks[0] ?? null

    const runLinkPatch: { channelId?: string | null; trackId?: string | null } = {}
    if (!run.channelId && project.channelId) runLinkPatch.channelId = project.channelId
    if (!run.trackId && primaryTrack) runLinkPatch.trackId = primaryTrack.id
    if (runLinkPatch.channelId !== undefined || runLinkPatch.trackId !== undefined) {
      aiStudioRepository.updateRunStatus(run.id, runLinkPatch)
    }

    if (primaryTrack && (!Number.isFinite(primaryTrack.duration) || primaryTrack.duration <= 0)) {
      await this.repairTrackDurationIfNeeded(primaryTrack.id)
    }

    // Integridade de etapa: nunca manter `concept_review` se faltam outputs obrigatórios (sem conceito aprovado).
    const freshRun = aiStudioRepository.getRun(run.id) ?? run
    const freshTrack = primaryTrack ? musicRepository.get(primaryTrack.id) : null
    const concepts = aiStudioRepository.listConcepts(run.id)
    const officialLyrics = (freshRun.officialLyrics || project.songLyrics || '').trim()
    const hasVocalLyrics = parseSunoLyrics(officialLyrics).some((l) => !l.isInstrumentalMarker)

    if (freshRun.productionState === 'concept_review' && !freshRun.approvedConceptId) {
      const missingReasons: string[] = []
      if (!freshTrack || !Number.isFinite(freshTrack.duration) || freshTrack.duration <= 0) {
        missingReasons.push('duração real do áudio (0.00s)')
      }
      if (hasVocalLyrics && (!freshTrack || freshTrack.captions.length === 0)) {
        missingReasons.push('letra alinhada (0 cues)')
      }
      if (concepts.length < 3) {
        missingReasons.push(`3 conceitos criativos (atual: ${concepts.length})`)
      }
      if (missingReasons.length > 0) {
        aiStudioRepository.updateRunStatus(run.id, {
          status: 'draft',
          productionState: 'draft',
          lastCheckpointStep: 'pending_music_analysis_and_concepts',
          errorMessage: `Etapa inconsistente corrigida na sincronização: faltam ${missingReasons.join(', ')}. Execute "Analisar música e alinhar letra" para processar o áudio e gerar os 3 conceitos.`,
        })
        this.emitRunUpdated(run.id, ownerUserId, 'draft')
      }
    }

    if (freshRun.productionState === 'reference_review' && freshRun.approvedConceptId) {
      const vb = aiStudioRepository.getLatestVisualBible(run.id)
      const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
      const nodeCount = graphRec ? Object.keys(graphRec.graph.nodes).length : 0
      if (!vb || !graphRec || nodeCount === 0) {
        const missingArt: string[] = []
        if (!vb) missingArt.push('Bíblia Visual')
        if (!graphRec || nodeCount === 0) missingArt.push('árvore de dependências visuais (0 nós)')
        aiStudioRepository.updateRunStatus(run.id, {
          status: 'planning',
          productionState: 'planning',
          lastCheckpointStep: 'art_direction_pending',
          errorMessage: `Conceito aprovado preservado, porém a Direção de Arte automática ainda precisa ser executada: faltam ${missingArt.join(' e ')}. Clique em "Executar Direção de Arte Automática".`,
        })
        this.emitRunUpdated(run.id, ownerUserId, 'planning')
      }
    }

    await this.executor
      .getFlowSceneService()
      .reconcilePendingLedgerEntriesWithRemoteJobs(run.id)
      .catch(() => undefined)
    this.autoReconcileResolvedUncertainEntries(run.id, ownerUserId)

    const latestRunForReconcile = aiStudioRepository.getRun(run.id) ?? freshRun
    this.reconcileStaleGeneratingRun(latestRunForReconcile, ownerUserId, { aggressive: true })

    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  private failRunStep(
    runId: string,
    ownerUserId: string,
    checkpointStep: string,
    message: string,
  ): never {
    aiStudioRepository.updateRunStatus(runId, {
      status: 'recoverable_error',
      productionState: 'failed',
      lastCheckpointStep: checkpointStep,
      errorMessage: message,
    })
    this.emitRunUpdated(runId, ownerUserId, 'failed')
    throw new Error(message)
  }

  private mapPlannedCutsToMusicSegments(plannedCuts: PlannedMusicCut[]): MusicSegment[] {
    return plannedCuts.map((cut) => {
      const kind: MusicSegment['kind'] =
        cut.intervalClass === 'spoken'
          ? 'fala'
          : cut.intervalClass === 'uncertain'
            ? 'incerto'
            : cut.requiresLipSync
              ? 'canto'
              : 'banda'
      return {
        id: `cut-${cut.sceneNumber}-${Math.round(cut.editStartSec * 100)}`,
        start: cut.editStartSec,
        end: cut.editEndSec,
        label: cut.label,
        source: 'auto',
        reason: cut.reason,
        confidence: cut.confidence,
        kind,
        subtype: cut.intervalClass,
        ...(cut.section ? { section: cut.section } : {}),
        requiresReview: cut.needsHumanReview,
        lipSyncEligible: cut.requiresLipSync,
        ...(cut.classificationEvidence ? { classificationEvidence: cut.classificationEvidence } : {}),
        preliminaryPendingP05: cut.preliminaryPendingP05 ?? true,
        ...(cut.subEvents && cut.subEvents.length > 0 ? { subEvents: cut.subEvents } : {}),
        ...(cut.timingSpec ? { timingSpec: cut.timingSpec } : {}),
      }
    })
  }

  private isRunPausedByUser(runId: string): boolean {
    return (
      this.pausedRuns.has(runId) ||
      aiStudioRepository.getRun(runId)?.lastCheckpointStep === 'paused_by_user'
    )
  }

  private checkMusicStagePause(runId: string): void {
    if (this.isRunPausedByUser(runId)) {
      throw new AiTurnPausedError('Produção pausada pelo usuário.')
    }
  }

  private readCompletedMusicAnalysis(run: AiStudioRun): MeasuredMusicSummary | null {
    const track = getRunMasterTrack(run)
    if (!track || track.duration <= 0 || !track.cuts.length || !run.workspaceFolderPath) return null
    try {
      const folder = path.join(run.workspaceFolderPath, '01_Audio')
      const trackReport = path.join(folder, `music-analysis-${track.id}.json`)
      const reportPath = fs.existsSync(trackReport) ? trackReport : path.join(folder, 'music-analysis.json')
      const saved = JSON.parse(fs.readFileSync(reportPath, 'utf8'))
      const lyrics = (run.officialLyrics || projectRepository.get(run.projectId)?.songLyrics || '').trim()
      if (saved.trackId !== track.id || !saved.qualityControl ||
          (saved.alignedLyrics ?? saved.epistemicSeparation?.userSuppliedMetadata?.officialLyrics ?? '').trim() !== lyrics ||
          (saved.analysisLanguage && saved.analysisLanguage !== normalizeWhisperLanguage(run.language))) return null
      if (parseSunoLyrics(lyrics).some((l) => !l.isInstrumentalMarker) &&
          (!track.captions.length || isMusicQcBlocking(saved.qualityControl))) return null
      if (saved.analysisCompleted === false) return null
      if (saved.analysisCompleted !== true) {
        // Evidência de conclusão das produções anteriores ao marcador explícito.
        const cuts = JSON.parse(fs.readFileSync(path.join(folder, 'cuts-plan-preview.json'), 'utf8'))
        if (cuts.trackId !== track.id || !cuts.cuts?.length || cuts.generatedAt > saved.analyzedAt) return null
      }
      return saved.epistemicSeparation.measuredFromRealAudio ?? null
    } catch {
      return null
    }
  }

  private async startInitialMusicStage(run: AiStudioRun) {
    if (!run.trackId) return
    const previous = this.initialMusicByTrack.get(run.trackId)
    const start = () => this.continueInitialMusicStage(run)
    const task = previous ? previous.then(start, start) : start()
    this.initialMusicByTrack.set(run.trackId, task)
    try {
      await task
    } finally {
      if (this.initialMusicByTrack.get(run.trackId) === task) this.initialMusicByTrack.delete(run.trackId)
    }
  }

  private async continueInitialMusicStage(run: AiStudioRun) {
    const current = this.assertRunAccess(run.id, run.ownerUserId)
    this.checkMusicStagePause(current.id)
    if (!this.readCompletedMusicAnalysis(current)) {
      await this.runMusicAnalysis(current.id, current.ownerUserId)
      return
    }

    const track = getRunMasterTrack(current, { raw: true })
    const review = getMusicStructureReviewState(track, current.productionConfig?.musicStructureReview)
    if (review.confirmed && current.autonomyLevel !== 'step_by_step') {
      await this.generateCreativeConcepts(current.id, current.ownerUserId)
      return
    }

    aiStudioRepository.updateRunStatus(current.id, {
      status: 'planning',
      productionState: 'planning',
      lastCheckpointStep: 'music_analysis_completed',
      ...(!current.approvedConceptId && current.productionConfig?.musicStructureReview === undefined
        ? { productionConfig: { ...current.productionConfig, musicStructureReview: null } }
        : {}),
    })
    this.emitRunUpdated(current.id, current.ownerUserId, 'planning')
  }

  private assertMusicStructureConfirmed(run: AiStudioRun): void {
    const review = run.productionConfig?.musicStructureReview
    if (review === undefined) return
    const track = getRunMasterTrack(run, { raw: true })
    if (getMusicStructureReviewState(track, review).needsConfirmation) {
      throw new Error('Confirme a estrutura da música na aba Música antes de iniciar a direção criativa.')
    }
  }

  async confirmMusicStructure(
    input: { runId: string; expectedRevision: string; edits: MusicStructureEdit[] },
    ownerUserId: string,
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    const { run, startConcepts, forceRegenerate } = await withSerializedDbMutation(() => {
      const run = this.assertRunAccess(input.runId, ownerUserId)
      this.checkMusicStagePause(run.id)
      if (this.hasActiveOperationOfKind(run.id, 'music_analysis') ||
          this.hasActiveOperationOfKind(run.id, 'creative_concepts')) {
        throw new Error('Aguarde a etapa em andamento para salvar a estrutura da música.')
      }

      const track = getRunMasterTrack(run, { raw: true })
      if (!track?.cuts.length || track.duration <= 0) throw new Error('Analise a música antes de confirmar os trechos.')
      if (run.lastCheckpointStep === 'music_qc_failed') {
        throw new Error('Resolva o erro indicado na análise musical antes de confirmar os trechos.')
      }
      const review = getMusicStructureReviewState(track, run.productionConfig?.musicStructureReview)
      if (review.revision !== input.expectedRevision) {
        throw new Error('Os trechos da música foram atualizados. Abra a revisão novamente para confirmar o mapa atual.')
      }

      const choices = new Map(input.edits.map(({ cutId, choice }) => [cutId, choice]))
      const edits = track.cuts.flatMap(({ id }) => {
        const choice = choices.get(id)
        return choice ? [{ cutId: id, choice }] : []
      })
      if (edits.length !== input.edits.length) throw new Error('A seleção contém trechos inválidos ou repetidos.')
      const changed = !review.confirmed || JSON.stringify(review.edits) !== JSON.stringify(edits)
      if (changed) {
        aiStudioRepository.updateRunStatus(run.id, {
          productionConfig: {
            ...run.productionConfig,
            musicStructureReview: { basis: musicStructureBasis(track), confirmedAt: new Date().toISOString(), edits },
          },
        })
      }

      const startConcepts = !run.approvedConceptId
      const forceRegenerate = changed && aiStudioRepository.listConcepts(run.id).length > 0
      return { run, startConcepts, forceRegenerate }
    }, { flush: 'immediate' })

    this.emitRunUpdated(run.id, ownerUserId, run.productionState)
    if (startConcepts) {
      void this.generateCreativeConcepts(run.id, ownerUserId, { forceRegenerate }).catch((error) => {
        logger.warn('ai_studio.music_structure.confirmed_concepts_failed', { runId: run.id, error: String(error) })
      })
    }
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  private async runCreativeAgentsAndPersist(
    runId: string,
    ownerUserId: string,
    controls?: {
      signal?: AbortSignal
      forceRegenerate?: boolean
      updateProgress?: (
        stage: string,
        stageLabel: string,
        percent?: number | null,
        stateHint?: AiStudioProductionState,
      ) => void
    },
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto musical não encontrado.')
    const track = getRunMasterTrack(run)
    if (!track || !Number.isFinite(track.duration) || track.duration <= 0) {
      throw new Error(
        'Não é possível gerar os 3 conceitos criativos sem duração válida da música. Execute a análise musical primeiro.',
      )
    }

    let summary = this.readCompletedMusicAnalysis(run)
    if (!summary) {
      const analysisRes = await this.executor.execute(
        'analyze_music_track',
        {
          projectId: project.id,
          trackId: track.id,
          ownerUserId,
          requestId: `analyze-for-concepts-${run.id}-${Date.now()}`,
        },
        { authenticatedUserId: ownerUserId, authVerified: true },
      )
      if (analysisRes.status !== 'ok') {
        throw new Error(analysisRes.error?.message || 'Falha ao ler análise musical para os agentes criativos.')
      }
      const sep = (analysisRes.data as {
        epistemicSeparation?: {
          measuredFromRealAudio?: {
            durationSec?: number
            firstVocalEntrySec?: number | null
            lastVocalExitSec?: number | null
            majorSilenceWindows?: Array<{ start: number; end: number; duration: number }>
            energyArc15sWindows?: Array<{ startSec: number; endSec: number; avgRms: number; peakRms: number }>
            detectedOnsetsCount?: number
          }
        }
      })?.epistemicSeparation?.measuredFromRealAudio
      summary = {
        durationSec: sep?.durationSec ?? track.duration,
        firstVocalEntrySec: sep?.firstVocalEntrySec ?? (track.captions[0]?.start ?? null),
        lastVocalExitSec:
          sep?.lastVocalExitSec ??
          (track.captions.length > 0 ? track.captions[track.captions.length - 1]!.end : null),
        majorSilenceWindows: sep?.majorSilenceWindows ?? [],
        energyArc15sWindows: sep?.energyArc15sWindows ?? [],
        detectedOnsetsCount: sep?.detectedOnsetsCount ?? 0,
      }
    }

    const artistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
      : null
    const existingResearch = aiStudioRepository.listResearchSources(run.id, ownerUserId)

    const workspaceRootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : run.workspaceFolderPath
        ? path.resolve(run.workspaceFolderPath)
        : null

    let musicalInterpretation: AiStudioMusicalInterpretationRecord | null =
      this.musicInterpretationByRun.get(run.id) ?? null
    if (!musicalInterpretation && workspaceRootDir) {
      try {
        const interpPath = path.join(workspaceRootDir, '01_Audio', 'music-interpretation-ai.json')
        if (fs.existsSync(interpPath)) {
          const parsed = JSON.parse(fs.readFileSync(interpPath, 'utf8')) as AiStudioMusicalInterpretationRecord
          if (parsed?.interpretation && parsed?.provenance) {
            musicalInterpretation = parsed
          }
        }
      } catch {
        /* opcional */
      }
    }

    let bpmAssessment = null
    if (workspaceRootDir) {
      try {
        const perTrackPath = path.join(workspaceRootDir, '01_Audio', `music-analysis-${track.id}.json`)
        if (fs.existsSync(perTrackPath)) {
          const parsed = JSON.parse(fs.readFileSync(perTrackPath, 'utf8')) as {
            bpmAssessment?: ReturnType<typeof buildBpmAssessment> | null
            epistemicSeparation?: { measuredFromRealAudio?: { estimatedBpm?: number | null } }
          }
          bpmAssessment =
            parsed.bpmAssessment ??
            buildBpmAssessment({
              estimatedBpm: parsed.epistemicSeparation?.measuredFromRealAudio?.estimatedBpm ?? this.estimatedBpmByRun.get(run.id) ?? null,
              sunoStyle: run.sunoStyle ?? '',
            })
        }
      } catch {
        /* opcional */
      }
    }
    if (!bpmAssessment) {
      bpmAssessment = buildBpmAssessment({
        estimatedBpm: this.estimatedBpmByRun.get(run.id) ?? null,
        sunoStyle: run.sunoStyle ?? '',
      })
    }

    const defaultStageLabels: Record<'generating_research' | 'generating_concepts' | 'auditing_originality', string> = {
      generating_research: 'Pesquisando referências cinematográficas e audiovisuais...',
      generating_concepts: 'Diretor Criativo elaborando os 3 conceitos originais...',
      auditing_originality: 'Auditando originalidade semântica dos 3 conceitos...',
    }

    return this.creativeConceptService.generateResearchAndThreeConcepts(
      {
        ownerUserId,
        projectId: project.id,
        projectName: project.name,
        projectDescription: project.description,
        channelId: project.channelId,
        channelName: project.channelName ?? artistProfile?.stageName ?? null,
        run,
        durationSec: summary.durationSec,
        officialLyrics: (run.officialLyrics || project.songLyrics || '').trim(),
        alignedCaptions: track.captions,
        cutsCount: track.cuts.length,
        temporalIntervals: track.cuts,
        musicalInterpretation,
        bpmAssessment,
        workspaceRootDir,
        forceRegenerate: controls?.forceRegenerate,
        measuredAudioSummary: summary,
        artistProfile,
        existingResearchSources: existingResearch,
        signal: controls?.signal,
        onProgress: (stage, detail?: CreativeGenerationProgressDetail) => {
          this.checkMusicStagePause(run.id)
          const opStage =
            detail?.phase === 'still_processing'
              ? 'ai_still_processing'
              : detail?.phase === 'recovering'
                ? 'recovering_concepts'
                : detail?.phase === 'retrying'
                  ? 'retrying_concepts'
                  : stage
          const opLabel =
            detail?.stageLabel ||
            (opStage === 'ai_still_processing'
              ? 'A IA continua processando os conceitos criativos — aguardando resposta completa...'
              : opStage === 'recovering_concepts'
                ? 'A resposta anterior veio parcial. Recuperando a resposta completa na mesma sessão da IA...'
                : opStage === 'retrying_concepts'
                  ? 'Execução anterior encerrada sem conclusão. Retentando geração dos conceitos...'
                  : defaultStageLabels[stage])
          aiStudioRepository.updateRunStatus(run.id, {
            status: 'analyzing',
            productionState: 'analyzing',
            lastCheckpointStep: opStage,
            ...(detail?.conversationId ? { agentConversationId: detail.conversationId } : {}),
            errorMessage: null,
          })
          if (controls?.updateProgress) {
            controls.updateProgress(opStage, opLabel, null, 'analyzing')
          } else {
            this.emitRunUpdated(run.id, ownerUserId, 'analyzing')
          }
        },
      },
      this.executor,
    )
  }

  async generateCreativeConcepts(
    runId: string,
    ownerUserId: string,
    options?: { forceRegenerate?: boolean; userCreativeNotes?: string },
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    this.checkMusicStagePause(runId)
    this.assertMusicStructureConfirmed(run)
    const hasNotesPatch = options?.userCreativeNotes !== undefined
    const normalizedNotes = hasNotesPatch
      ? normalizeUserCreativeNotes(options?.userCreativeNotes)
      : undefined
    const notesChanged =
      hasNotesPatch && normalizedNotes !== normalizeUserCreativeNotes(run.userCreativeNotes)
    const effectiveForceRegenerate = Boolean(options?.forceRegenerate) || notesChanged
    if (effectiveForceRegenerate || notesChanged) {
      const snap = this.getWorkspaceSnapshot(run.id, ownerUserId)
      if (snap.conceptLock?.mode === 'locked_in_progress') {
        throw new Error(`CONCEPT_LOCKED_DURING_GENERATION: ${snap.conceptLock.reasonMessage}`)
      }
    }
    if (notesChanged && normalizedNotes !== undefined) {
      aiStudioRepository.updateRunStatus(run.id, { userCreativeNotes: normalizedNotes })
      this.emitRunUpdated(run.id, ownerUserId, run.productionState)
    }
    await this.runSingleFlightOperation({
      runId,
      ownerUserId,
      kind: 'creative_concepts',
      initialStage: 'generating_research',
      initialLabel: 'Pesquisando referências e criando 3 conceitos criativos originais...',
      initialPercent: null,
      productionStateHint: 'analyzing',
      fn: ({ updateProgress }) =>
        this.executeGenerateCreativeConcepts(
          runId,
          ownerUserId,
          { forceRegenerate: effectiveForceRegenerate },
          updateProgress,
        ),
    })
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  private async executeGenerateCreativeConcepts(
    runId: string,
    ownerUserId: string,
    options?: { forceRegenerate?: boolean },
    updateProgress?: (
      stage: string,
      stageLabel: string,
      percent?: number | null,
      stateHint?: AiStudioProductionState,
    ) => void,
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto musical não encontrado.')

    const track = getRunMasterTrack(run)
    if (!track) {
      this.failRunStep(
        run.id,
        ownerUserId,
        'concepts_blocked_missing_track',
        'Nenhuma faixa de áudio vinculada ao projeto. Importe o áudio antes de gerar conceitos criativos.',
      )
    }

    if (!Number.isFinite(track.duration) || track.duration <= 0) {
      await this.repairTrackDurationIfNeeded(track.id)
    }
    const refreshedTrack = musicRepository.get(track.id)
    if (!refreshedTrack || !Number.isFinite(refreshedTrack.duration) || refreshedTrack.duration <= 0) {
      this.failRunStep(
        run.id,
        ownerUserId,
        'concepts_blocked_zero_duration',
        'A duração real da música ainda é 0.00s. Execute "Analisar música e alinhar letra" primeiro.',
      )
    }

    const officialLyrics = (run.officialLyrics || project.songLyrics || '').trim()
    const hasVocalLyrics = parseSunoLyrics(officialLyrics).some((l) => !l.isInstrumentalMarker)
    if (hasVocalLyrics && refreshedTrack.captions.length === 0) {
      this.failRunStep(
        run.id,
        ownerUserId,
        'concepts_blocked_unaligned_lyrics',
        'A letra ainda não foi alinhada ao áudio (0 cues). Execute "Analisar música e alinhar letra" antes de gerar os conceitos.',
      )
    }

    const existingConcepts = aiStudioRepository.listConcepts(run.id)
    if (!options?.forceRegenerate && existingConcepts.length >= 3) {
      const nextState: AiStudioProductionState = run.approvedConceptId ? 'planning' : 'concept_review'
      aiStudioRepository.updateRunStatus(run.id, {
        status: run.approvedConceptId ? 'planning' : 'awaiting_approval',
        productionState: nextState,
        lastCheckpointStep: 'concepts_ready_for_review',
        errorMessage: null,
      })
      this.emitRunUpdated(run.id, ownerUserId, nextState)
      return this.getWorkspaceSnapshot(run.id, ownerUserId)
    }

    aiStudioRepository.updateRunStatus(run.id, {
      status: 'analyzing',
      productionState: 'analyzing',
      lastCheckpointStep: 'generating_research',
      errorMessage: null,
    })
    this.emitRunUpdated(run.id, ownerUserId, 'analyzing')

    const abortController = new AbortController()
    this.creativeConceptsAbortByRun.set(run.id, abortController)
    const { maxRetries, retryDelayMs } = this.creativeConceptsRecoveryConfig

    const waitRetryDelay = (ms: number): Promise<void> => {
      if (ms <= 0) {
        if (abortController.signal.aborted || this.isRunPausedByUser(run.id)) {
          return Promise.reject(new AiTurnPausedError())
        }
        return Promise.resolve()
      }
      return new Promise<void>((resolve, reject) => {
        if (abortController.signal.aborted || this.isRunPausedByUser(run.id)) {
          reject(new AiTurnPausedError())
          return
        }
        const timer = setTimeout(() => {
          abortController.signal.removeEventListener('abort', onAbort)
          resolve()
        }, ms)
        const onAbort = () => {
          clearTimeout(timer)
          reject(new AiTurnPausedError())
        }
        abortController.signal.addEventListener('abort', onAbort, { once: true })
      })
    }

    try {
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        this.checkMusicStagePause(run.id)
        try {
          if (attempt === 0) {
            updateProgress?.(
              'generating_concepts',
              'Gerando propostas autorais de conceito criativo sincronizadas à música...',
              null,
              'analyzing',
            )
          }
          await this.runCreativeAgentsAndPersist(run.id, ownerUserId, {
            signal: abortController.signal,
            forceRegenerate: options?.forceRegenerate,
            updateProgress,
          })
          this.checkMusicStagePause(run.id)
          const savedAfterAttempt = aiStudioRepository.listConcepts(run.id)
          if (savedAfterAttempt.length >= 3) {
            break
          }
          // Nunca aceitar planejamento criativo parcial (< 3 conceitos) como concluído
          const partialMsg = `Apenas ${savedAfterAttempt.length} de 3 conceitos criativos foram persistidos. A produção não avançou para revisão.`
          if (attempt < maxRetries && !abortController.signal.aborted && !this.isRunPausedByUser(run.id)) {
            logger.warn('ai_studio.creative_concepts.partial_persisted_retry', {
              runId: run.id,
              persisted: savedAfterAttempt.length,
              nextAttempt: attempt + 2,
              maxAttempts: maxRetries + 1,
            })
            aiStudioRepository.updateRunStatus(run.id, {
              status: 'analyzing',
              productionState: 'analyzing',
              lastCheckpointStep: 'recovering_concepts',
              errorMessage: null,
            })
            updateProgress?.(
              'recovering_concepts',
              `Resposta anterior incompleta (${savedAfterAttempt.length}/3 conceitos). Retomando geração dos conceitos (${attempt + 2}/${maxRetries + 1})...`,
              null,
              'analyzing',
            )
            await waitRetryDelay(retryDelayMs)
            continue
          }
          this.failRunStep(run.id, ownerUserId, 'concepts_incomplete', partialMsg)
        } catch (err) {
          if (isAiTurnPausedError(err) || this.isRunPausedByUser(run.id)) {
            throw new AiTurnPausedError('Produção pausada pelo usuário.')
          }
          const msg = err instanceof Error ? err.message : String(err)
          // Se o provedor externo (ou mock) falhou de forma transitória/parcial sem ter esgotado a recuperação interna,
          // realiza retentativa controlada somente após o encerramento confirmado da execução anterior.
          const canRetryHere =
            attempt < maxRetries &&
            !isAiRecoveryExhaustedError(err) &&
            isRecoverableAiErrorMessage(msg) &&
            !abortController.signal.aborted &&
            !this.isRunPausedByUser(run.id)

          if (canRetryHere) {
            logger.warn('ai_studio.creative_concepts.controlled_retry', {
              runId: run.id,
              attempt: attempt + 1,
              maxAttempts: maxRetries + 1,
              reason: msg.slice(0, 200),
            })
            aiStudioRepository.updateRunStatus(run.id, {
              status: 'analyzing',
              productionState: 'analyzing',
              lastCheckpointStep: 'retrying_concepts',
              errorMessage: null,
            })
            updateProgress?.(
              'retrying_concepts',
              `Execução anterior encerrada sem conclusão completa. Retomando exclusivamente a geração dos conceitos (${attempt + 2}/${maxRetries + 1})...`,
              null,
              'analyzing',
            )
            await waitRetryDelay(retryDelayMs * (attempt + 1))
            continue
          }

          if (/Apenas \d+ de 3 conceitos criativos foram persistidos/i.test(msg)) {
            throw err
          }

          const preservedPrefix = `A análise musical (${refreshedTrack.duration.toFixed(2)}s, ${refreshedTrack.captions.length} cues) foi preservada, mas a geração dos 3 conceitos criativos falhou: `
          const finalMsg = msg.startsWith('A análise musical (') ? msg : `${preservedPrefix}${msg}`
          this.failRunStep(run.id, ownerUserId, 'music_analysis_ok_concepts_failed', finalMsg)
        }
      }
    } finally {
      if (this.creativeConceptsAbortByRun.get(run.id) === abortController) {
        this.creativeConceptsAbortByRun.delete(run.id)
      }
    }

    this.checkMusicStagePause(run.id)
    const finalConcepts = aiStudioRepository.listConcepts(run.id)
    if (finalConcepts.length < 3) {
      this.failRunStep(
        run.id,
        ownerUserId,
        'concepts_incomplete',
        `Apenas ${finalConcepts.length} de 3 conceitos criativos foram persistidos. A produção não avançou para revisão.`,
      )
    }

    const nextState: AiStudioProductionState = run.approvedConceptId ? 'planning' : 'concept_review'
    aiStudioRepository.updateRunStatus(run.id, {
      status: run.approvedConceptId ? 'planning' : 'awaiting_approval',
      productionState: nextState,
      lastCheckpointStep: 'concepts_ready_for_review',
      errorMessage: null,
    })
    this.emitRunUpdated(run.id, ownerUserId, nextState)
    if (nextState === 'concept_review') {
      this.emitProductionNotification({
        runId: run.id,
        projectName: project.name,
        kind: 'concept_ready',
        title: 'Propostas criativas prontas',
        body: `"${project.name}" concluiu a análise musical e gerou ${finalConcepts.length} propostas de conceito criativo para sua escolha.`,
      })
    } else if (run.autonomyLevel === 'autonomous_bounded') {
      this.scheduleAutonomousAdvance(run.id, ownerUserId, 'concepts_recovered')
    }

    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  async runMusicAnalysis(runId: string, ownerUserId: string) {
    this.assertRunAccess(runId, ownerUserId)
    this.checkMusicStagePause(runId)
    if (this.hasActiveOperationOfKind(runId, 'creative_concepts')) {
      throw new Error('Aguarde a direção criativa em andamento antes de reanalisar a música.')
    }
    const res = await this.runSingleFlightOperation({
      runId,
      ownerUserId,
      kind: 'music_analysis',
      initialStage: 'analyzing_audio',
      initialLabel: 'Analisando áudio master, transcrição e alinhamento da letra...',
      initialPercent: 6,
      productionStateHint: 'analyzing',
      fn: async ({ updateProgress }) => {
        try {
          return await this.executeRunMusicAnalysis(runId, ownerUserId, updateProgress)
        } catch (error) {
          const run = this.assertRunAccess(runId, ownerUserId)
          if (run.productionState === 'paused' || run.productionState === 'failed') throw error
          this.failRunStep(runId, ownerUserId, 'music_analysis_failed', error instanceof Error ? error.message : String(error))
        }
      },
    })
    return {
      ...res,
      snapshot: this.getWorkspaceSnapshot(runId, ownerUserId),
    }
  }

  private async executeRunMusicAnalysis(
    runId: string,
    ownerUserId: string,
    updateOperationProgress?: (
      stage: string,
      stageLabel: string,
      percent?: number | null,
      stateHint?: AiStudioProductionState,
    ) => void,
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) {
      throw new Error(`Projeto "${run.projectId}" não encontrado.`)
    }

    const track = getRunMasterTrack(run)
    if (!track) {
      this.failRunStep(
        run.id,
        ownerUserId,
        'music_analysis_missing_track',
        'Nenhuma faixa de áudio vinculada a esta produção. Importe o arquivo WAV/MP3 antes de analisar.',
      )
    }

    const hasOriginal = Boolean(track.originalPath && fs.existsSync(track.originalPath))
    const hasPreview = Boolean(track.previewPath && fs.existsSync(track.previewPath))
    if (!hasOriginal && !hasPreview) {
      this.failRunStep(
        run.id,
        ownerUserId,
        'music_analysis_missing_audio_file',
        `Arquivo de áudio ausente no disco (${track.originalPath || track.previewPath || 'sem caminho'}). Reimporte o áudio antes de analisar.`,
      )
    }

    const analysisStartedAt = new Date().toISOString()
    const progressCompletedStages: AiStudioMusicAnalysisStage[] = []
    const setMusicProgress = (
      stage: AiStudioMusicAnalysisStage,
      detail: string,
      percent: number | null,
      extra?: Partial<AiStudioMusicAnalysisProgress>,
    ) => {
      const stageOrder: AiStudioMusicAnalysisStage[] = [
        'analyzing_audio',
        'detecting_vocal_activity',
        'separating_vocals',
        'transcribing_music',
        'aligning_lyrics',
        'verifying_sync',
        'repairing_inconsistent_segments',
        'interpreting_with_ai',
        'planning_cuts',
        'persisting_results',
        'completed',
      ]
      const idx = Math.max(0, stageOrder.indexOf(stage))
      const normalizedPercent = percent == null ? null : Math.max(0, Math.min(100, Math.round(percent)))
      const progress: AiStudioMusicAnalysisProgress = {
        stage,
        label: MUSIC_ANALYSIS_STAGE_LABELS[stage],
        detail,
        stepIndex: idx + 1,
        stepCount: stageOrder.length,
        percent: normalizedPercent,
        indeterminate: normalizedPercent == null || Boolean(extra?.indeterminate),
        startedAt: analysisStartedAt,
        updatedAt: new Date().toISOString(),
        completedStages: extra?.completedStages ?? [...progressCompletedStages],
        usedVocalSeparation: extra?.usedVocalSeparation,
        usedRetryRepair: extra?.usedRetryRepair,
      }
      this.musicAnalysisProgressByRun.set(run.id, progress)
      if (stage !== 'completed' && stage !== 'failed') {
        updateOperationProgress?.(
          stage,
          `${MUSIC_ANALYSIS_STAGE_LABELS[stage]} — ${detail}`,
          normalizedPercent,
          'analyzing',
        )
      }
      this.emitRunUpdated(run.id, ownerUserId, stage === 'failed' ? 'failed' : 'analyzing')
    }

    aiStudioRepository.updateRunStatus(run.id, {
      channelId: run.channelId || project.channelId || null,
      trackId: track.id,
      status: 'analyzing',
      productionState: 'analyzing',
      lastCheckpointStep: 'music_analysis_running',
      errorMessage: null,
    })
    setMusicProgress('analyzing_audio', 'Inspecionando áudio master original sem perdas...', 6)

    // 1. Análise real do áudio master + persistência de duração no SQLite (preserva master 100% intacto)
    const analysis = await this.executor.execute(
      'analyze_music_track',
      {
        projectId: run.projectId,
        trackId: track.id,
        ownerUserId,
        requestId: `analyze-${run.id}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )
    this.checkMusicStagePause(run.id)
    if (analysis.status !== 'ok') {
      setMusicProgress('failed', analysis.error?.message || 'Falha na análise do áudio master.', 100)
      this.failRunStep(
        run.id,
        ownerUserId,
        'music_analysis_failed',
        analysis.error?.message || 'Falha na análise do arquivo de áudio master.',
      )
    }

    const trackAfterProbe = musicRepository.get(track.id)
    if (!trackAfterProbe || !Number.isFinite(trackAfterProbe.duration) || trackAfterProbe.duration <= 0) {
      setMusicProgress('failed', 'Duração válida (0.00s) não encontrada no arquivo de áudio.', 100)
      this.failRunStep(
        run.id,
        ownerUserId,
        'music_analysis_zero_duration',
        'A análise terminou sem duração válida (0.00s) persistida no banco. Verifique o arquivo de áudio.',
      )
    }
    progressCompletedStages.push('analyzing_audio')

    // 2. Pipeline robusto de análise musical:
    //    VAD independente + separação vocal temporária (Demucs/DSP) + Faster Whisper especializado em música
    //    + timestamps por palavra + alinhamento monotônico + QC musical automático com retentativa direcionada + SRT/JSON.
    const officialLyrics = (run.officialLyrics || project.songLyrics || '').trim()
    const hasVocalLyrics = parseSunoLyrics(officialLyrics).some((l) => !l.isInstrumentalMarker)
    const whisperLang = normalizeWhisperLanguage(run.language)
    const audioPath = hasOriginal ? trackAfterProbe.originalPath : trackAfterProbe.previewPath
    const captionsDir = path.join(path.dirname(audioPath), 'captions')
    const rootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)

    aiStudioRepository.updateRunStatus(run.id, {
      status: 'analyzing',
      productionState: 'analyzing',
      lastCheckpointStep: 'transcribing_audio',
      errorMessage: null,
    })

    const pipelineResult = await runRobustMusicTranscriptionAndAlignment({
      projectId: project.id,
      trackId: track.id,
      audioPath,
      masterDurationSec: trackAfterProbe.duration,
      officialLyrics,
      language: whisperLang,
      captionsDir,
      workspaceRootDir: rootDir,
      transcribeAudio: this.transcribeAudio,
      separateSources: this.separateMusicSources,
      cachedModelsOverride: this.musicCachedModelsOverride,
      onProgress: (prog) => {
        this.checkMusicStagePause(run.id)
        updateOperationProgress?.(prog.stage, prog.detail, prog.percent, 'analyzing')
        this.musicAnalysisProgressByRun.set(run.id, prog)
        aiStudioRepository.updateRunStatus(run.id, {
          status: 'analyzing',
          productionState: 'analyzing',
          lastCheckpointStep: prog.stage,
          errorMessage: null,
        })
        this.emitRunUpdated(run.id, ownerUserId, 'analyzing')
      },
    })

    this.checkMusicStagePause(run.id)
    if (pipelineResult.cues.length === 0 && pipelineResult.words.length === 0) {
      if (hasVocalLyrics) {
        const failDetail =
          pipelineResult.detail ||
          'A transcrição local do áudio (faster-whisper) retornou 0 trechos vocais. Não é possível alinhar a letra nem avançar sem cues válidos.'
        setMusicProgress('failed', failDetail, 100)
        this.failRunStep(run.id, ownerUserId, 'transcription_failed', failDetail)
      }
    }

    // Persiste as legendas finais alinhadas no SQLite (e mantém o relatório de alinhamento completo)
    const finalCaptionsForDb =
      pipelineResult.alignment.captions.length > 0
        ? pipelineResult.alignment.captions
        : pipelineResult.cues
    if (finalCaptionsForDb.length > 0) {
      musicRepository.saveCaptions(track.id, finalCaptionsForDb, pipelineResult.language || whisperLang)
    }

    const alignedReport: LyricAlignmentReport = pipelineResult.alignment
    const trackAfterAlign = musicRepository.get(track.id)
    if (hasVocalLyrics && (!trackAfterAlign || trackAfterAlign.captions.length === 0)) {
      const msg = `O alinhamento da letra não produziu nenhum cue válido (${alignedReport?.unmatchedLineCount ?? 0} linhas sem correspondência acústica). A etapa não foi concluída.`
      setMusicProgress('failed', msg, 100)
      this.failRunStep(run.id, ownerUserId, 'lyric_alignment_empty', msg)
    }

    // Atualiza music-analysis.json com entrada/saída vocal REAL, BPM acústico, regiões vocais independentes e QC
    const baseAnalysisData = (analysis.data ?? {}) as Record<string, unknown>
    const epistemicRaw = (baseAnalysisData.epistemicSeparation ?? {}) as Record<string, unknown>
    const measuredRaw = (epistemicRaw.measuredFromRealAudio ?? {}) as Record<string, unknown>
    // Entrada/saída vocal "acústica primeiro": legenda ausente nunca significa ausência de canto.
    const vocalEntry = resolveMusicVocalEntrySec({
      acousticVocalRegions: pipelineResult.acousticVocalRegions,
      captions: finalCaptionsForDb,
    })
    const realFirstVocalSec = vocalEntry.entrySec
    const realLastVocalSec = vocalEntry.exitSec
    const updatedAnalysisPayload = {
      ...baseAnalysisData,
      estimatedBpm: pipelineResult.estimatedBpm,
      vocalSeparationMode: pipelineResult.vocalSeparationMode,
      transcriptionModelUsed: pipelineResult.modelUsed,
      acousticVocalRegions: pipelineResult.acousticVocalRegions,
      qualityControl: pipelineResult.qualityReport,
      epistemicSeparation: {
        ...epistemicRaw,
        measuredFromRealAudio: {
          ...measuredRaw,
          estimatedBpm: pipelineResult.estimatedBpm,
          firstVocalEntrySec: realFirstVocalSec,
          lastVocalExitSec: realLastVocalSec,
          vocalEntrySource: vocalEntry.source,
          acousticVocalEntrySec: vocalEntry.acousticEntrySec,
          firstCaptionSec: vocalEntry.captionEntrySec,
          captionDelaySec: vocalEntry.captionDelaySec,
          acousticVocalRegionsCount: pipelineResult.acousticVocalRegions.length,
        },
        recognizedAudioCuesSample: finalCaptionsForDb.slice(0, 60),
      },
    }
    try {
      writeAtomicJsonArtifact(rootDir, '01_Audio', 'music-analysis.json', {
        projectId: project.id,
        analyzedAt: new Date().toISOString(),
        ...updatedAnalysisPayload,
        analysisCompleted: false,
      })
    } catch {
      /* artefato auxiliar */
    }
    this.estimatedBpmByRun.set(run.id, pipelineResult.estimatedBpm)

    // 3. Interpretação musical autoral pela IA selecionada na produção (sem fallback silencioso)
    let musicalInterpretation: AiStudioMusicalInterpretationRecord | null = null
    if (this.hasLiveAiDirectorRouter) {
      const stageDirector = resolveEffectiveStageDirector(
        run.productionConfig ?? null,
        'music_interpretation',
      )
      const directorLabel = formatAiStudioDirectorProviderLabel(stageDirector.provider)
      aiStudioRepository.updateRunStatus(run.id, {
        status: 'analyzing',
        productionState: 'analyzing',
        lastCheckpointStep: 'interpreting_with_ai',
        errorMessage: null,
      })
      setMusicProgress(
        'interpreting_with_ai',
        `Aguardando IA (${directorLabel}${stageDirector.model ? ` · ${stageDirector.model}` : ''}) interpretar letra, estrutura, dinâmica e evidências acústicas...`,
        null,
        {
          indeterminate: true,
          completedStages: [
            'analyzing_audio',
            'detecting_vocal_activity',
            'separating_vocals',
            'transcribing_music',
            'aligning_lyrics',
            'verifying_sync',
            ...(pipelineResult.retryAttemptsExecuted > 0
              ? (['repairing_inconsistent_segments'] as AiStudioMusicAnalysisStage[])
              : []),
          ],
          usedVocalSeparation: pipelineResult.vocalSeparationMode !== 'none',
          usedRetryRepair: pipelineResult.retryAttemptsExecuted > 0,
        },
      )
      const artistProfileForInterp = project.channelId
        ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
        : null
      musicalInterpretation = await runAiStudioMusicalInterpretation({
        run,
        projectId: project.id,
        trackId: track.id,
        trackName: trackAfterProbe.name || project.name,
        audioSha256: pipelineResult.audioSha256,
        masterDurationSec: trackAfterProbe.duration,
        sampleRate: pipelineResult.sampleRate,
        channels: pipelineResult.channels,
        bitsPerSample: pipelineResult.bitsPerSample,
        officialLyrics,
        sunoStyle: run.sunoStyle || '',
        userCreativeNotes: run.userCreativeNotes || '',
        artistProfile: artistProfileForInterp,
        alignment: alignedReport,
        qualityReport: pipelineResult.qualityReport,
        acousticSnapshot: pipelineResult.acousticSnapshot,
        vocalSeparationMode: pipelineResult.vocalSeparationMode,
        whisperModelUsed: pipelineResult.modelUsed,
        workspaceRootDir: rootDir,
        aiRouter: this.structuredAiRouter,
      })
      this.musicInterpretationByRun.set(run.id, musicalInterpretation)
      this.checkMusicStagePause(run.id)
    }

    // 4. Plano natural de cortes musicais (prévia temporal — validação definitiva em P03) + persistência no SQLite
    aiStudioRepository.updateRunStatus(run.id, {
      status: 'analyzing',
      productionState: 'analyzing',
      lastCheckpointStep: 'planning_cuts',
      errorMessage: null,
    })
    setMusicProgress(
      'planning_cuts',
      'Preparando prévia temporal (cortes definitivos permanecem para validação em P03)...',
      88,
      {
        completedStages: [
          'analyzing_audio',
          'detecting_vocal_activity',
          'separating_vocals',
          'transcribing_music',
          'aligning_lyrics',
          'verifying_sync',
          ...(pipelineResult.retryAttemptsExecuted > 0
            ? (['repairing_inconsistent_segments'] as AiStudioMusicAnalysisStage[])
            : []),
          ...(musicalInterpretation ? (['interpreting_with_ai'] as AiStudioMusicAnalysisStage[]) : []),
        ],
        usedVocalSeparation: pipelineResult.vocalSeparationMode !== 'none',
        usedRetryRepair: pipelineResult.retryAttemptsExecuted > 0,
      },
    )

    // Persiste alinhamento antes do preview_cut_plan para que a classificação temporal utilize
    // os marcadores estruturais reais (fala vs canto) e a interpretação da IA já gravada em disco.
    try {
      writeAtomicJsonArtifact(rootDir, '02_Legendas', 'subtitles-aligned.json', {
        projectId: project.id,
        trackId: track.id,
        alignedAt: new Date().toISOString(),
        alignmentMode: alignedReport.alignmentMode ?? 'word_level',
        averageConfidence: alignedReport.averageConfidence,
        lowConfidenceCount: alignedReport.lowConfidenceCount,
        unmatchedLineCount: alignedReport.unmatchedLineCount,
        qualityControl: pipelineResult.qualityReport,
        captions: finalCaptionsForDb,
        lines: alignedReport.lines,
      })
    } catch {
      /* artefato auxiliar */
    }

    const effectiveCutBounds = resolveEffectiveCutPlannerBounds(
      run.productionConfig?.lipsyncCutDuration,
      run.lipsyncWorkflowPreset,
    )
    const cutPlan = await this.executor.execute(
      'preview_cut_plan',
      {
        projectId: run.projectId,
        trackId: track.id,
        minCutSec: effectiveCutBounds.minCutSec,
        targetCutSec: effectiveCutBounds.targetCutSec,
        maxCutSec: effectiveCutBounds.maxCutSec,
        generationMarginSec: 1,
        cutDurationMode: effectiveCutBounds.mode,
        workflowFps: 24,
        workflowPaddingSec: 1,
        workflowCatalogMaxSec: effectiveCutBounds.workflowLimitSec,
        ownerUserId,
        requestId: `cuts-${run.id}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )
    this.checkMusicStagePause(run.id)
    if (cutPlan.status !== 'ok') {
      setMusicProgress('failed', cutPlan.error?.message || 'Falha ao planejar cortes naturais.', 100)
      this.failRunStep(
        run.id,
        ownerUserId,
        'cut_plan_failed',
        cutPlan.error?.message || 'Falha ao calcular o plano natural de cortes musicais.',
      )
    }

    const plannedCuts = ((cutPlan.data as { cuts?: PlannedMusicCut[] })?.cuts ?? [])
    if (plannedCuts.length === 0) {
      setMusicProgress('failed', 'Plano natural retornou 0 cortes válidos.', 100)
      this.failRunStep(
        run.id,
        ownerUserId,
        'cut_plan_empty',
        'O plano natural de cortes retornou 0 segmentos válidos para a faixa.',
      )
    }

    // Auditoria final do Agente de Controle de Qualidade Musical incluindo os cortes planejados!
    const finalQualityReport = auditMusicAnalysisQuality({
      masterDurationSec: trackAfterProbe.duration,
      officialLyrics,
      alignment: alignedReport,
      captions: finalCaptionsForDb,
      acousticVocalRegions: pipelineResult.acousticVocalRegions,
      plannedCuts,
      retryAttemptsExecuted: pipelineResult.retryAttemptsExecuted,
      modelUsed: pipelineResult.modelUsed,
      vocalSeparationMode: pipelineResult.vocalSeparationMode,
    })
    this.musicQualityReportByRun.set(run.id, finalQualityReport)

    const hasManualCuts = (trackAfterAlign?.cuts ?? []).some((c) => c.source === 'manual')
    if (!hasManualCuts) {
      musicRepository.update(track.id, {
        cuts: this.mapPlannedCutsToMusicSegments(plannedCuts),
      })
    }
    try {
      writeAtomicJsonArtifact(rootDir, '01_Audio', 'cuts-plan-preview.json', {
        projectId: project.id,
        trackId: track.id,
        generatedAt: new Date().toISOString(),
        ...(cutPlan.data as Record<string, unknown>),
      })
      writeAtomicJsonArtifact(rootDir, '02_Legendas', 'subtitles-aligned.json', {
        projectId: project.id,
        trackId: track.id,
        alignedAt: new Date().toISOString(),
        alignmentMode: alignedReport.alignmentMode ?? 'word_level',
        averageConfidence: alignedReport.averageConfidence,
        lowConfidenceCount: alignedReport.lowConfidenceCount,
        unmatchedLineCount: alignedReport.unmatchedLineCount,
        qualityControl: finalQualityReport,
        captions: finalCaptionsForDb,
        lines: alignedReport.lines,
      })
      writeAtomicJsonArtifact(rootDir, '01_Audio', 'music-analysis.json', {
        projectId: project.id,
        analyzedAt: new Date().toISOString(),
        ...updatedAnalysisPayload,
        trackId: track.id,
        analysisCompleted: !hasVocalLyrics || !isMusicQcBlocking(finalQualityReport),
        qualityControl: finalQualityReport,
      })
    } catch {
      /* artefato auxiliar */
    }

    // Gate do Agente de Controle de Qualidade Musical: impede avanço só com dados QUEBRADOS (timestamps/cortes
    // inválidos) ou letra que praticamente não aparece no áudio. Versos que a transcrição não encontrou ficam
    // como ressalva visível na análise e a produção segue.
    if (hasVocalLyrics && !finalQualityReport.passed && !isMusicQcBlocking(finalQualityReport)) {
      logger.warn('ai_studio.music_qc.proceeding_with_gaps', {
        runId: run.id,
        lyricsCoverageRatio: finalQualityReport.lyricsCoverageRatio,
        matchedLines: finalQualityReport.matchedLinesCount,
        totalOfficialLines: finalQualityReport.totalOfficialLines,
        issueCodes: finalQualityReport.issues.filter((i) => i.severity === 'error').map((i) => i.code),
      })
    }
    if (hasVocalLyrics && isMusicQcBlocking(finalQualityReport)) {
      setMusicProgress('failed', finalQualityReport.summary, 100, {
        completedStages: [
          'analyzing_audio',
          'detecting_vocal_activity',
          'separating_vocals',
          'transcribing_music',
          'aligning_lyrics',
          ...(pipelineResult.retryAttemptsExecuted > 0
            ? (['repairing_inconsistent_segments'] as AiStudioMusicAnalysisStage[])
            : []),
        ],
        usedVocalSeparation: pipelineResult.vocalSeparationMode !== 'none',
        usedRetryRepair: pipelineResult.retryAttemptsExecuted > 0,
      })
      this.failRunStep(
        run.id,
        ownerUserId,
        'music_qc_failed',
        `Controle de qualidade musical bloqueou o avanço após ${pipelineResult.retryAttemptsExecuted} tentativa(s) automática(s) de correção. ${finalQualityReport.summary}`,
      )
    }

    const finalTrack = musicRepository.get(track.id)
    const validationFailures: string[] = []
    if (!finalTrack || !Number.isFinite(finalTrack.duration) || finalTrack.duration <= 0) {
      validationFailures.push('duração real do áudio não persistida (0.00s)')
    }
    if (hasVocalLyrics && (!finalTrack || finalTrack.captions.length === 0)) {
      validationFailures.push('letra não alinhada (0 cues persistidos)')
    }
    if (!finalTrack || finalTrack.cuts.length === 0) {
      validationFailures.push('nenhum corte musical persistido')
    }
    if (validationFailures.length > 0) {
      setMusicProgress('failed', validationFailures.join('; '), 100)
      this.failRunStep(
        run.id,
        ownerUserId,
        'music_analysis_validation_failed',
        `A produção não pode avançar para revisão porque faltam resultados válidos: ${validationFailures.join('; ')}.`,
      )
    }

    setMusicProgress('persisting_results', 'Persistindo resultados estruturados e checkpoint de análise...', 95, {
      completedStages: [
        'analyzing_audio',
        'detecting_vocal_activity',
        'separating_vocals',
        'transcribing_music',
        'aligning_lyrics',
        'verifying_sync',
        ...(pipelineResult.retryAttemptsExecuted > 0
          ? (['repairing_inconsistent_segments'] as AiStudioMusicAnalysisStage[])
          : []),
        ...(musicalInterpretation ? (['interpreting_with_ai'] as AiStudioMusicAnalysisStage[]) : []),
        'planning_cuts',
      ],
      usedVocalSeparation: pipelineResult.vocalSeparationMode !== 'none',
      usedRetryRepair: pipelineResult.retryAttemptsExecuted > 0,
    })

    setMusicProgress('completed', finalQualityReport.summary, 100, {
      completedStages: [
        'analyzing_audio',
        'detecting_vocal_activity',
        'separating_vocals',
        'transcribing_music',
        'aligning_lyrics',
        'verifying_sync',
        ...(pipelineResult.retryAttemptsExecuted > 0
          ? (['repairing_inconsistent_segments'] as AiStudioMusicAnalysisStage[])
          : []),
        ...(musicalInterpretation ? (['interpreting_with_ai'] as AiStudioMusicAnalysisStage[]) : []),
        'planning_cuts',
        'persisting_results',
        'completed',
      ],
      usedVocalSeparation: pipelineResult.vocalSeparationMode !== 'none',
      usedRetryRepair: pipelineResult.retryAttemptsExecuted > 0,
    })

    const bpmAssessment = buildBpmAssessment({
      estimatedBpm: pipelineResult.estimatedBpm,
      sunoStyle: run.sunoStyle,
      userCreativeNotes: run.userCreativeNotes,
    })
    writeAtomicJsonArtifact(rootDir, '01_Audio', `music-analysis-${track.id}.json`, {
      trackId: track.id,
      audioSha256: pipelineResult.audioSha256,
      analysisCompleted: true,
      alignedLyrics: officialLyrics,
      analysisLanguage: whisperLang,
      pipelineTimingsMs: pipelineResult.timingsMs,
      pipelineCacheHit: pipelineResult.cacheHit,
      pipelineCacheKey: pipelineResult.cacheKey,
      bpmAssessment,
      qualityControl: finalQualityReport,
      musicalInterpretation,
      epistemicSeparation: updatedAnalysisPayload.epistemicSeparation,
    })
    aiStudioRepository.updateRunStatus(run.id, {
      status: 'planning',
      productionState: 'planning',
      lastCheckpointStep: 'music_analysis_completed',
      errorMessage: null,
      ...(!run.approvedConceptId
        ? { productionConfig: { ...this.assertRunAccess(run.id, ownerUserId).productionConfig, musicStructureReview: null } }
        : {}),
    })
    logger.info('ai_studio.music_analysis.completed', {
      runId: run.id,
      projectId: project.id,
      trackId: track.id,
      pipelineCacheHit: pipelineResult.cacheHit,
      pipelineCacheKey: pipelineResult.cacheKey,
      transcriptionMs: pipelineResult.timingsMs.transcriptionMs,
      totalPipelineMs: pipelineResult.timingsMs.totalPipelineMs,
      interpretationCacheHit: musicalInterpretation?.provenance.cacheHit ?? null,
      interpretationProvider: musicalInterpretation?.provenance.provider ?? null,
      interpretationModel: musicalInterpretation?.provenance.requestedModel ?? null,
      captionsCount: finalCaptionsForDb.length,
      cutsCount: plannedCuts.length,
      lastCheckpointStep: 'music_analysis_completed',
      autonomyLevel: run.autonomyLevel,
    })
    this.emitRunUpdated(run.id, ownerUserId, 'planning')
    const finalConcepts = aiStudioRepository.listConcepts(run.id)
    const finalResearch = aiStudioRepository.listResearchSources(run.id, ownerUserId)

    return {
      analysis: updatedAnalysisPayload,
      alignment: alignedReport,
      cutPlan: cutPlan.data,
      qualityReport: finalQualityReport,
      musicalInterpretation,
      pipelineTimingsMs: pipelineResult.timingsMs,
      pipelineCacheHit: pipelineResult.cacheHit,
      researchCount: finalResearch.length,
      conceptsCount: finalConcepts.length,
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
    const track = getRunMasterTrack(run)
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
    const track = getRunMasterTrack(run)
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

  private resolvePersistedCoverageMap(
    run: AiStudioRun,
    workspaceRootDir: string | null,
  ): CoverageMapRecord | null {
    const approvedId = run.approvedConceptId ?? null
    const fromRun = run.productionConfig?.coverageMap ?? null
    const validFromRun =
      fromRun && (!approvedId || fromRun.approvedConceptId === approvedId) ? fromRun : null
    let validFromDisk: CoverageMapRecord | null = null
    if (workspaceRootDir) {
      const fromDisk = readPersistedCoverageMapArtifact(workspaceRootDir)
      if (
        fromDisk?.coverageMap &&
        (!approvedId || fromDisk.coverageMap.approvedConceptId === approvedId)
      ) {
        validFromDisk = fromDisk.coverageMap
      }
    }
    if (validFromRun && validFromDisk) {
      return validFromDisk.version > validFromRun.version ? validFromDisk : validFromRun
    }
    return validFromRun ?? validFromDisk
  }

  async approveConcept(
    runId: string,
    ownerUserId: string,
    conceptId: string,
    humanNote: string,
    options?: { confirmCascadeInvalidation?: boolean; autoStartArtDirection?: boolean },
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    this.assertMusicStructureConfirmed(run)
    const concepts = aiStudioRepository.listConcepts(run.id)
    const targetConcept = concepts.find((c) => c.id === conceptId)
    if (!targetConcept) {
      throw new Error('Proposta de conceito não encontrada para esta produção.')
    }

    const snapBefore = this.getWorkspaceSnapshot(run.id, ownerUserId)
    const lockState = snapBefore.conceptLock

    const isSameConcept = Boolean(run.approvedConceptId && run.approvedConceptId === conceptId)
    const inFlightArt = this.inFlightOperationPromises.get(this.operationKey(run.id, 'art_direction'))
    if (isSameConcept) {
      if (inFlightArt) {
        return inFlightArt as Promise<AiStudioIpcWorkspaceSnapshot>
      }
      if (lockState?.mode === 'locked_in_progress') {
        return snapBefore
      }
    } else {
      // Bloqueio rígido no backend durante geração da Bíblia Visual ou qualquer etapa derivada ativa
      if (lockState?.mode === 'locked_in_progress') {
        throw new Error(`CONCEPT_LOCKED_DURING_GENERATION: ${lockState.reasonMessage}`)
      }

      // Após Bíblia Visual ou artefatos derivados gerados: exige confirmação explícita e invalida derivados em cascata
      if (lockState?.mode === 'locked_with_dependents') {
        if (options?.confirmCascadeInvalidation !== true) {
          throw new Error(
            'CONCEPT_SWITCH_REQUIRES_CONFIRMATION: Trocar o conceito agora pode invalidar a Bíblia Visual, referências visuais, storyboard e prompts já gerados. Confirme explicitamente para continuar.',
          )
        }

        const prevConceptId = run.approvedConceptId ?? null
        const invalidation = aiStudioRepository.invalidateConceptDerivedArtifacts({
          runId: run.id,
          ownerUserId,
          previousConceptId: prevConceptId,
          nextConceptId: conceptId,
          reason: humanNote,
        })

        // Limpa caches em memória do orquestrador ligados ao conceito anterior (sem tocar em outras produções)
        this.storyboardPlanningByRun.delete(run.id)
        const opMap = this.operationStateByRun.get(run.id)
        if (opMap) {
          for (const kind of [
            'coverage_map',
            'art_direction',
            'references',
            'storyboard',
            'scene_frames',
            'broll_videos',
            'comfy_performances',
            'quality_control',
            'editing',
            'export',
          ] as AiStudioOperationKind[]) {
            opMap.delete(kind)
          }
        }
        if (run.productionConfig?.coverageMap) {
          aiStudioRepository.updateRunStatus(run.id, {
            productionConfig: {
              ...run.productionConfig,
              coverageMap: null,
            },
          })
        }
        for (const q of ['flow_image', 'flow_video', 'comfy_lipsync'] as ProviderQueueKind[]) {
          this.queues[q] = this.queues[q].filter((t) => t.runId !== run.id)
        }

        // Remove artefatos derivados obsoletos em disco (preservando 01_Audio, 02_Legendas e identidade permanente)
        const project = projectRepository.get(run.projectId)
        if (project?.projectFolderPath?.trim()) {
          const rootDir = path.resolve(project.projectFolderPath)
          const staleDerivedRelPaths = [
            path.join('03_Direcao', 'coverage-map-ai.json'),
            path.join('03_Direcao', 'visual-bible.json'),
            path.join('03_Direcao', 'storyboard-complete.json'),
            path.join('04_Referencias', 'dependency-graph.json'),
            path.join('05_Prompts', 'scene-prompts.json'),
            path.join('05_Prompts', 'scene-prompts-all.txt'),
            path.join('08_Editor', 'editing-plan.json'),
          ]
          for (const rel of staleDerivedRelPaths) {
            try {
              const full = resolveSafeProjectPath(rootDir, rel)
              if (fs.existsSync(full)) fs.unlinkSync(full)
            } catch {
              /* ignora remoção auxiliar se arquivo não existir */
            }
          }
        }

        aiStudioRepository.recordDecisionEvent({
          ownerUserId,
          projectId: run.projectId,
          runId: run.id,
          targetKind: 'concept',
          targetId: conceptId,
          decision: 'approved',
          reason: `Troca explícita de conceito confirmada pelo usuário (${prevConceptId ?? 'nenhum'} → ${conceptId} "${targetConcept.title}"). Artefatos derivados do conceito anterior invalidados atomicamente.`,
          diff: {
            previousConceptId: prevConceptId,
            nextConceptId: conceptId,
            ...invalidation,
          },
          actor: 'user',
        })
        this.emitRunUpdated(run.id, ownerUserId, 'planning')
      }
    }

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
    aiStudioRepository.setApprovedConceptStatus(run.id, conceptId)

    // BUG-P04-10: no modo supervisionado (`step_by_step`), selecionar o conceito persiste APENAS a aprovação,
    // sem iniciar prematuramente a Bíblia Visual, referências, storyboard ou gerações (aguarda P05 / ação explícita).
    const shouldPauseBeforeArtDirection =
      run.autonomyLevel === 'step_by_step' && options?.autoStartArtDirection !== true

    if (shouldPauseBeforeArtDirection) {
      aiStudioRepository.updateRunStatus(run.id, {
        status: 'awaiting_approval',
        productionState: 'planning',
        lastCheckpointStep: 'concept_approved',
        errorMessage: null,
      })
      this.emitRunUpdated(run.id, ownerUserId, 'planning')
      return this.getWorkspaceSnapshot(run.id, ownerUserId)
    }

    aiStudioRepository.updateRunStatus(run.id, {
      status: 'planning',
      productionState: 'planning',
      lastCheckpointStep: 'concept_approved_starting_art_direction',
      errorMessage: null,
    })
    this.emitRunUpdated(run.id, ownerUserId, 'planning')

    return this.runArtDirection(run.id, ownerUserId, { forceRegenerate: true })
  }

  async generateCoverageMap(
    runId: string,
    ownerUserId: string,
    options?: { forceRegenerate?: boolean },
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const hasVisualBibleAlready = Boolean(aiStudioRepository.getLatestVisualBible(run.id))
    const currentRunState: AiStudioProductionState = run.productionState ?? 'planning'
    const stateHint: AiStudioProductionState =
      hasVisualBibleAlready && currentRunState !== 'draft' ? currentRunState : 'planning'
    await this.runSingleFlightOperation({
      runId,
      ownerUserId,
      kind: 'coverage_map',
      initialStage: 'building_coverage_context',
      initialLabel: 'Construindo Mapa Inteligente de Cobertura Cinematográfica (P05)...',
      initialPercent: null,
      productionStateHint: stateHint,
      fn: ({ updateProgress }) =>
        this.executeGenerateCoverageMap(runId, ownerUserId, options, updateProgress),
    })
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  /**
   * Dispara automaticamente a geração do Mapa de Cobertura logo após a conclusão da Bíblia Visual,
   * sem regredir o estado da produção e sem duplicar execuções (single-flight por run).
   */
  private scheduleAutoCoverageMapAfterBible(runId: string, ownerUserId: string): void {
    if (
      process.env.VITEST === 'true' &&
      !this.hasInjectedCoverageMapService &&
      !this.autonomousAdvanceEnabledInTests
    ) {
      return
    }
    try {
      const run = aiStudioRepository.getRun(runId)
      if (!run || run.ownerUserId !== ownerUserId) return
      if (
        this.pausedRuns.has(run.id) ||
        run.status === 'paused' ||
        run.status === 'cancelled' ||
        run.productionState === 'paused'
      ) {
        return
      }
      if (!run.approvedConceptId) return
      const track = getRunMasterTrack(run)
      if (!track || !Number.isFinite(track.duration) || track.duration <= 0) return
      const project = projectRepository.get(run.projectId)
      const workspaceRootDir = project?.projectFolderPath
        ? path.resolve(project.projectFolderPath)
        : null
      if (this.resolvePersistedCoverageMap(run, workspaceRootDir)) return
      if (this.hasActiveOperationOfKind(run.id, 'coverage_map')) return

      void this.generateCoverageMap(run.id, ownerUserId, { forceRegenerate: false }).catch(
        (err) => {
          logger.warn('ai_studio.coverage_map.auto_after_bible_failed', {
            runId: run.id,
            error: err instanceof Error ? err.message : String(err),
          })
        },
      )
    } catch (err) {
      logger.warn('ai_studio.coverage_map.auto_after_bible_schedule_error', {
        runId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private async executeGenerateCoverageMap(
    runId: string,
    ownerUserId: string,
    options?: { forceRegenerate?: boolean },
    updateProgress?: (
      stage: string,
      stageLabel: string,
      percent?: number | null,
      stateHint?: AiStudioProductionState,
    ) => void,
  ): Promise<CoverageMapRecord> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto musical não encontrado.')
    const concepts = aiStudioRepository.listConcepts(run.id)
    const approvedConcept =
      concepts.find((c) => c.id === run.approvedConceptId || c.status === 'approved') ?? null
    if (!approvedConcept) {
      throw new Error('Selecione e aprove um conceito criativo antes de gerar o Mapa de Cobertura.')
    }
    const track = getRunMasterTrack(run)
    if (!track || !Number.isFinite(track.duration) || track.duration <= 0) {
      throw new Error('Conclua a análise musical com duração válida antes de gerar o Mapa de Cobertura.')
    }

    const artistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
      : null
    const workspaceRootDir = project.projectFolderPath ? path.resolve(project.projectFolderPath) : null

    let musicalInterpretation: AiStudioMusicalInterpretationRecord | null =
      this.musicInterpretationByRun.get(run.id) ?? null
    if (!musicalInterpretation && workspaceRootDir) {
      try {
        const interpPath = path.join(workspaceRootDir, '01_Audio', 'music-interpretation-ai.json')
        if (fs.existsSync(interpPath)) {
          const parsed = JSON.parse(fs.readFileSync(interpPath, 'utf8')) as AiStudioMusicalInterpretationRecord
          if (parsed?.interpretation && parsed?.provenance) musicalInterpretation = parsed
        }
      } catch {
        /* opcional */
      }
    }

    let estimatedBpm: number | null = this.estimatedBpmByRun.get(run.id) ?? null
    if (estimatedBpm == null && workspaceRootDir) {
      try {
        const perTrackPath = path.join(workspaceRootDir, '01_Audio', `music-analysis-${track.id}.json`)
        if (fs.existsSync(perTrackPath)) {
          const parsed = JSON.parse(fs.readFileSync(perTrackPath, 'utf8')) as {
            epistemicSeparation?: { measuredFromRealAudio?: { estimatedBpm?: number | null } }
          }
          const trackBpm = parsed.epistemicSeparation?.measuredFromRealAudio?.estimatedBpm
          if (typeof trackBpm === 'number' && Number.isFinite(trackBpm)) estimatedBpm = trackBpm
        }
      } catch {
        /* opcional */
      }
    }
    const bpmAssessment = buildBpmAssessment({
      estimatedBpm,
      sunoStyle: run.sunoStyle,
      userCreativeNotes: run.userCreativeNotes,
    })

    const activeArtPromise = this.inFlightOperationPromises.get(this.operationKey(runId, 'art_direction'))
    if (activeArtPromise) {
      updateProgress?.(
        'waiting_art_direction',
        'Aguardando conclusão da Bíblia Visual (P06) em andamento antes de gerar o Mapa de Cobertura...',
        null,
        'planning',
      )
      await activeArtPromise.catch(() => undefined)
    }

    const res = await this.coverageMapService.generateCoverageMap({
      ownerUserId,
      projectId: project.id,
      projectName: project.name,
      run,
      track,
      approvedConcept,
      artistProfile,
      musicalInterpretation,
      bpmAssessment,
      workspaceRootDir,
      forceRegenerate: options?.forceRegenerate,
      onProgress: (stage, label) => {
        updateProgress?.(stage, label, null, 'planning')
      },
    })

    const freshRun = aiStudioRepository.getRun(run.id) ?? run
    const hasVisualBibleAlready = Boolean(aiStudioRepository.getLatestVisualBible(run.id))
    const freshState: AiStudioProductionState = freshRun.productionState ?? 'planning'
    const preserveAdvancedStage =
      hasVisualBibleAlready ||
      (freshState !== 'draft' && freshState !== 'planning')
    const nextProductionState: AiStudioProductionState = preserveAdvancedStage
      ? freshState
      : 'planning'
    aiStudioRepository.updateRunStatus(run.id, {
      ...(preserveAdvancedStage
        ? {}
        : {
            status: 'awaiting_approval',
            productionState: 'planning',
            lastCheckpointStep: 'coverage_map_ready',
          }),
      errorMessage: null,
      productionConfig: {
        ...(freshRun.productionConfig ?? {}),
        coverageMap: res.coverageMap,
      },
    })

    aiStudioRepository.recordDecisionEvent({
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      targetKind: 'concept',
      targetId: `coverage-map-v${res.coverageMap.version}`,
      decision: 'approved',
      reason: `Mapa Inteligente de Cobertura P05 v${res.coverageMap.version} gerado (${res.coverageMap.performanceUnits.length} performances iniciais, ${res.coverageMap.editorialReservations.length} reservas editoriais, cacheHit=${res.cacheHit}).`,
      diff: {
        version: res.coverageMap.version,
        cacheHit: res.cacheHit,
        performanceJobs: res.coverageMap.performanceUnits.length,
        editorialReservations: res.coverageMap.editorialReservations.length,
        timelineSlots: res.coverageMap.timelineSlots.length,
        savedGenerationPercent: res.coverageMap.baselineComparison.savedGenerationPercent,
      },
      actor: 'delegated_ai',
    })

    this.emitRunUpdated(run.id, ownerUserId, nextProductionState)
    return res.coverageMap
  }

  updateCoverageMap(
    runId: string,
    ownerUserId: string,
    patch: CoverageMapEditPatch,
  ): AiStudioIpcWorkspaceSnapshot {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto musical não encontrado.')
    const workspaceRootDir = project.projectFolderPath ? path.resolve(project.projectFolderPath) : null
    const current = this.resolvePersistedCoverageMap(run, workspaceRootDir)
    if (!current) {
      throw new Error('Nenhum Mapa de Cobertura gerado ainda para esta produção.')
    }
    const concepts = aiStudioRepository.listConcepts(run.id)
    const approvedConcept =
      concepts.find((c) => c.id === run.approvedConceptId || c.status === 'approved') ?? null
    const artistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
      : null

    const nextMap = this.coverageMapService.applyAndPersistEdit({
      current,
      patch,
      workspaceRootDir,
      run,
      approvedConceptLocations: approvedConcept?.locations ?? [],
      singerName: artistProfile?.stageName || 'Cantor Principal',
    })

    aiStudioRepository.updateRunStatus(run.id, {
      productionConfig: {
        ...(run.productionConfig ?? {}),
        coverageMap: nextMap,
      },
    })

    aiStudioRepository.recordDecisionEvent({
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      targetKind: 'concept',
      targetId: `coverage-map-v${nextMap.version}`,
      decision: 'manual_edit',
      reason:
        patch.humanEditNote?.trim() ||
        `Mapa Inteligente de Cobertura ajustado manualmente para v${nextMap.version} sem reiniciar a produção.`,
      diff: {
        version: nextMap.version,
        humanEditsCount: nextMap.provenance.humanEditsCount,
        performanceJobs: nextMap.performanceUnits.length,
        editorialReservations: nextMap.editorialReservations.length,
      },
      actor: 'user',
    })

    this.emitRunUpdated(run.id, ownerUserId, 'planning')
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  async runArtDirection(
    runId: string,
    ownerUserId: string,
    options?: { forceRegenerate?: boolean; userCreativeNotes?: string },
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const hasNotesPatch = options?.userCreativeNotes !== undefined
    const normalizedNotes = hasNotesPatch
      ? normalizeUserCreativeNotes(options?.userCreativeNotes)
      : undefined
    const notesChanged =
      hasNotesPatch && normalizedNotes !== normalizeUserCreativeNotes(run.userCreativeNotes)
    if (notesChanged && normalizedNotes !== undefined) {
      const snap = this.getWorkspaceSnapshot(runId, ownerUserId)
      if (snap.conceptLock?.mode === 'locked_in_progress') {
        throw new Error(`CONCEPT_LOCKED_DURING_GENERATION: ${snap.conceptLock.reasonMessage}`)
      }
      aiStudioRepository.updateRunStatus(runId, { userCreativeNotes: normalizedNotes })
      this.emitRunUpdated(runId, ownerUserId, run.productionState)
    }
    const effectiveOptions = {
      forceRegenerate: Boolean(options?.forceRegenerate) || notesChanged,
    }
    await this.runSingleFlightOperation({
      runId,
      ownerUserId,
      kind: 'art_direction',
      initialStage: 'art_direction_bible',
      initialLabel: 'Gerando Bíblia Visual (cenografia, figurinos, iluminação e continuidade)...',
      initialPercent: null,
      productionStateHint: 'planning',
      fn: ({ updateProgress }) =>
        this.executeRunArtDirection(runId, ownerUserId, effectiveOptions, updateProgress),
    })
    this.scheduleAutoCoverageMapAfterBible(runId, ownerUserId)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  private async executeRunArtDirection(
    runId: string,
    ownerUserId: string,
    options?: { forceRegenerate?: boolean },
    updateProgress?: (
      stage: string,
      stageLabel: string,
      percent?: number | null,
      stateHint?: AiStudioProductionState,
    ) => void,
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto musical não encontrado.')

    if (!run.approvedConceptId) {
      throw new Error('Aprove um conceito criativo antes de executar a Direção de Arte.')
    }
    const concepts = aiStudioRepository.listConcepts(run.id)
    const approvedConcept =
      concepts.find((c) => c.id === run.approvedConceptId) ??
      concepts.find((c) => c.status === 'approved') ??
      null
    if (!approvedConcept) {
      throw new Error('Conceito criativo aprovado não encontrado no banco de dados.')
    }

    const existingBible = aiStudioRepository.getLatestVisualBible(run.id)
    const existingGraph = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    const existingNodes = existingGraph ? Object.values(existingGraph.graph.nodes) : []
    const existingGeneratable = existingNodes.filter(
      (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
    )
    if (
      !options?.forceRegenerate &&
      existingBible &&
      existingGraph &&
      existingGeneratable.length > 0 &&
      existingGeneratable.every((n) => Boolean(n.plannedPrompt && n.plannedPrompt.trim().length >= 40))
    ) {
      aiStudioRepository.updateRunStatus(run.id, {
        status: 'planning',
        productionState: 'reference_review',
        lastCheckpointStep: 'art_direction_ready',
        errorMessage: null,
      })
      this.emitRunUpdated(run.id, ownerUserId, 'reference_review')
      if (run.autonomyLevel === 'autonomous_bounded') {
        this.scheduleAutonomousAdvance(run.id, ownerUserId, 'art_direction_ready')
      }
      return this.getWorkspaceSnapshot(run.id, ownerUserId)
    }

    if (
      existingGraph &&
      Object.values(existingGraph.graph.nodes).some(
        (n) =>
          n.nodeKind !== 'permanent_singer_identity' &&
          n.nodeKind !== 'permanent_band_identity' &&
          Boolean(n.currentLocalPath),
      )
    ) {
      throw new Error(
        'Já existem referências visuais geradas/importadas neste projeto. Revise-as na aba Referências para evitar sobrescrever imagens já produzidas.',
      )
    }

    const channelId = run.channelId || project.channelId
    if (!channelId) {
      this.failRunStep(
        run.id,
        ownerUserId,
        'art_direction_missing_artist',
        'Vincule um artista com CharacterSheet oficial cadastrada antes de executar a Direção de Arte automática.',
      )
    }

    const artistProfile = aiStudioRepository.getArtistProfileByChannel(channelId, ownerUserId)
    if (!artistProfile) {
      this.failRunStep(
        run.id,
        ownerUserId,
        'art_direction_missing_artist_profile',
        'Perfil de Identidade Visual Permanente do artista não encontrado. Cadastre a CharacterSheet oficial antes da Direção de Arte.',
      )
    }

    const track = getRunMasterTrack(run)
    const durationSec = track?.duration ?? 0

    aiStudioRepository.updateRunStatus(run.id, {
      channelId,
      trackId: run.trackId ?? track?.id ?? null,
      status: 'planning',
      productionState: 'planning',
      lastCheckpointStep: 'art_direction_bible',
      errorMessage: null,
    })
    this.emitRunUpdated(run.id, ownerUserId, 'planning')

    try {
      const activeCoveragePromise = this.inFlightOperationPromises.get(
        this.operationKey(runId, 'coverage_map'),
      )
      if (activeCoveragePromise) {
        updateProgress?.(
          'art_direction_waiting_coverage',
          'Aguardando conclusão do Mapa de Cobertura (P05) para montar a Bíblia Visual sincronizada...',
          null,
          'planning',
        )
        await activeCoveragePromise.catch(() => undefined)
      }
      const latestRunForArt = aiStudioRepository.getRun(run.id) ?? run
      const workspaceRootForArt = project.projectFolderPath ? path.resolve(project.projectFolderPath) : null
      const persistedCoverageForArt = this.resolvePersistedCoverageMap(latestRunForArt, workspaceRootForArt)
      let persistedMusicInterpForArt: AiStudioMusicalInterpretationRecord | null = null
      if (workspaceRootForArt) {
        try {
          const interpPath = path.join(workspaceRootForArt, '01_Audio', 'music-interpretation-ai.json')
          if (fs.existsSync(interpPath)) {
            const parsed = JSON.parse(
              fs.readFileSync(interpPath, 'utf8'),
            ) as AiStudioMusicalInterpretationRecord
            if (parsed?.interpretation && parsed?.provenance) {
              persistedMusicInterpForArt = parsed
            }
          }
        } catch {
          /* segue sem interpretação em cache */
        }
      }
      await this.artDirectionService.generateVisualBibleAndDependencyGraph(
        {
          ownerUserId,
          projectId: project.id,
          projectName: project.name,
          projectFolderPath: project.projectFolderPath,
          channelId,
          channelName: project.channelName ?? artistProfile.stageName,
          run,
          approvedConcept,
          artistProfile,
          durationSec,
          officialLyrics: (run.officialLyrics || project.songLyrics || '').trim(),
          coverageMap: persistedCoverageForArt,
          musicalInterpretation: persistedMusicInterpForArt,
          forceRegenerate: options?.forceRegenerate,
          knownUnitImageCredits: estimateCreditsPerImageForModel(
            run.imageModel,
            this.lastFlowImageModelsCatalog,
          ).creditsPerImage,
          onProgress: (stage) => {
            const stageLabelMap: Record<string, string> = {
              art_direction_bible:
                'Gerando Bíblia Visual (cenografia, figurinos, iluminação e continuidade)...',
              art_direction_graph:
                'Estruturando árvore de dependências das referências visuais...',
              art_direction_prompts:
                'Redigindo prompts das referências sincronizados à identidade do artista...',
              art_direction_saving:
                'Salvando Bíblia Visual e artefatos no projeto...',
            }
            aiStudioRepository.updateRunStatus(run.id, {
              status: 'planning',
              productionState: 'planning',
              lastCheckpointStep: stage,
              errorMessage: null,
            })
            updateProgress?.(
              stage,
              stageLabelMap[stage] ?? 'Processando Bíblia Visual e referências...',
              null,
              'planning',
            )
          },
        },
        this.executor,
      )
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.failRunStep(
        run.id,
        ownerUserId,
        'art_direction_failed',
        `Conceito aprovado preservado, mas a Direção de Arte automática falhou: ${reason}`,
      )
    }

    const savedBible = aiStudioRepository.getLatestVisualBible(run.id)
    const savedGraphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    const graphValidation = savedGraphRec ? validateVisualDependencyGraph(savedGraphRec.graph) : null
    const generatableAfter = savedGraphRec
      ? Object.values(savedGraphRec.graph.nodes).filter(
        (n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity',
      )
      : []
    const missingPrompts = generatableAfter.filter((n) => !n.plannedPrompt || n.plannedPrompt.trim().length < 20)

    const failures: string[] = []
    if (!savedBible) failures.push('Bíblia Visual não persistida')
    if (!savedGraphRec || generatableAfter.length === 0) failures.push('árvore de dependências visuais vazia')
    if (graphValidation && !graphValidation.valid) {
      failures.push(`grafo inválido (${graphValidation.issues.map((i) => i.message).join('; ')})`)
    }
    if (missingPrompts.length > 0) {
      failures.push(`${missingPrompts.length} referência(s) sem prompt preparado`)
    }
    if (failures.length > 0) {
      this.failRunStep(
        run.id,
        ownerUserId,
        'art_direction_validation_failed',
        `A Direção de Arte não pôde avançar para Revisão de Referências: ${failures.join('; ')}.`,
      )
    }

    aiStudioRepository.updateRunStatus(run.id, {
      status: 'planning',
      productionState: 'reference_review',
      lastCheckpointStep: 'art_direction_ready',
      errorMessage: null,
    })
    this.emitRunUpdated(run.id, ownerUserId, 'reference_review')
    if (run.autonomyLevel === 'autonomous_bounded') {
      this.scheduleAutonomousAdvance(run.id, ownerUserId, 'art_direction_ready')
    }
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  /**
   * Permite revisões e ajustes localizados na Bíblia Visual (v+1) sem reiniciar a produção,
   * preservando integralmente a versão anterior (v1) recuperável e a autoria base da IA.
   */
  updateVisualBible(
    runId: string,
    ownerUserId: string,
    patch: VisualBibleEditPatch,
  ): AiStudioIpcWorkspaceSnapshot {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto musical não encontrado.')
    const latest = aiStudioRepository.getLatestVisualBible(run.id)
    if (!latest?.p06Dossier) {
      throw new Error('Nenhuma Bíblia Visual P06 gerada ainda para esta produção.')
    }
    const workspaceRootDir = project.projectFolderPath ? path.resolve(project.projectFolderPath) : null
    const artistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
      : null
    const concepts = aiStudioRepository.listConcepts(run.id)
    const approvedConcept =
      concepts.find((c) => c.id === run.approvedConceptId || c.status === 'approved') ?? null

    const nextDossier = applyAndPersistVisualBibleP06Edit({
      current: latest.p06Dossier,
      patch,
      workspaceRootDir,
      registeredBandMemberNames: (artistProfile?.bandMembers ?? []).map((m) => m.name),
      conceptText: approvedConcept
        ? `${approvedConcept.title} ${approvedConcept.artisticConcept ?? ''} ${(approvedConcept.locations ?? []).join(' ')}`
        : '',
    })

    const wardrobeByRole: Record<string, string> = {}
    for (const w of nextDossier.wardrobeSpecs) {
      wardrobeByRole[`${w.subjectRole} — ${w.subjectName}`] =
        `${w.pieces.join(', ')} (${w.colors.join(', ')}; ${w.materials.join(', ')}). ${w.collarAndTattooVisibility}`
    }

    const saved = aiStudioRepository.saveVisualBibleVersion({
      ownerUserId,
      runId: run.id,
      projectId: project.id,
      visualConceptSummary: nextDossier.visualConceptSummary,
      geographyAndFloorPlan: `${nextDossier.theaterArchitecture.venueTitle}: ${nextDossier.theaterArchitecture.architecturalConcept}`,
      materialsAndPalette: nextDossier.materialsAndPalette,
      lightingDirection: nextDossier.lightingDirection,
      plausibleOpticsAndFramings: latest.plausibleOpticsAndFramings,
      wardrobeByRole,
      microphoneSpec: `${nextDossier.microphoneAndInstruments.singerMicrophone.modelAndFinish}. ${nextDossier.microphoneAndInstruments.singerMicrophone.lipSyncClearanceRule}`,
      instrumentsAndLineupNote: nextDossier.microphoneAndInstruments.unattributedStyleTimbresRule,
      stagePositionsRule: `${nextDossier.stageSpatialMap.coordinateSystemDefinition} | Zona cantor: ${nextDossier.stageSpatialMap.singerAllowedMovementZone}`,
      cameraRules: [
        ...nextDossier.cameraMap.spatialAxisAndEyelineRules,
        ...nextDossier.cameraMap.anatomicalLateralityRules,
        nextDossier.cameraMap.lipSyncFramingAndMicClearanceRule,
      ].filter(Boolean),
      continuityRules: nextDossier.continuityRules,
      estimatedReferenceCreditsTotal: latest.estimatedReferenceCreditsTotal,
      plannedReferencesCount: latest.plannedReferencesCount,
      p06Dossier: nextDossier,
      lockedReferenceIds: latest.lockedReferenceIds,
      approvedBy: 'user',
    })

    aiStudioRepository.recordDecisionEvent({
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      targetKind: 'visual_bible',
      targetId: `visual-bible-v${saved.version}`,
      decision: 'manual_edit',
      reason:
        patch.humanEditNote?.trim() ||
        `Bíblia Visual P06 ajustada manualmente para v${saved.version} sem reiniciar a produção.`,
      diff: {
        version: saved.version,
        humanEditsCount: nextDossier.provenance.humanEditsCount,
      },
      actor: 'user',
    })

    this.emitRunUpdated(run.id, ownerUserId, 'reference_review')
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  updateReferencePrompt(
    runId: string,
    ownerUserId: string,
    referenceId: string,
    plannedPrompt: string,
  ): AiStudioIpcWorkspaceSnapshot {
    const run = this.assertRunAccess(runId, ownerUserId)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    if (!graphRec || !graphRec.graph.nodes[referenceId]) {
      throw new Error(`Referência "${referenceId}" não encontrada no grafo desta produção.`)
    }
    const node = graphRec.graph.nodes[referenceId]!
    if (
      node.nodeKind === 'permanent_singer_identity' ||
      node.nodeKind === 'permanent_band_identity'
    ) {
      throw new Error('Referências oficiais permanentes não possuem prompt editável.')
    }
    const cleanPrompt = plannedPrompt.trim()
    if (cleanPrompt.length < 10) {
      throw new Error('Informe um prompt com pelo menos 10 caracteres.')
    }
    const nowIso = new Date().toISOString()
    const nextGraph: VisualDependencyGraphState = {
      ...graphRec.graph,
      nodes: {
        ...graphRec.graph.nodes,
        [referenceId]: {
          ...node,
          plannedPrompt: cleanPrompt,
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
    this.emitRunUpdated(run.id, ownerUserId)
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  async approveAndLockReference(
    runId: string,
    ownerUserId: string,
    referenceId: string,
    humanNote: string,
    options?: {
      approvalMode?: 'approved' | 'approved_with_aesthetic_caveats'
      aestheticCaveats?: string[]
      allowRevisionOverride?: boolean
      selectiveVisualBiblePatch?: import('../../../shared/aiStudio/visualBible').VisualBibleEditPatch
    },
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
        approvalMode: options?.approvalMode,
        aestheticCaveats: options?.aestheticCaveats,
        allowRevisionOverride: options?.allowRevisionOverride,
        ownerUserId,
        requestId: `lock-ref-${referenceId}-${Date.now()}`,
      },
      { authenticatedUserId: ownerUserId, authVerified: true },
    )
    if (res.status !== 'ok') throw new Error(res.error?.message || 'Falha ao aprovar/travar referência.')

    // Adaptação seletiva da Bíblia Visual (Seção 2): somente APÓS aprovação humana explícita,
    // preservando versões anteriores e proveniência (jamais silenciosamente!).
    if (options?.selectiveVisualBiblePatch) {
      const updatedSnap = this.updateVisualBible(run.id, ownerUserId, {
        ...options.selectiveVisualBiblePatch,
        humanEditNote:
          options.selectiveVisualBiblePatch.humanEditNote?.trim() ||
          `Adaptação seletiva da Bíblia Visual após aprovação explícita da referência "${referenceId}": ${humanNote}`,
      })
      const syncedVersion = updatedSnap.visualBible?.version ?? null
      if (syncedVersion != null) {
        const freshGraphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
        const targetNode = freshGraphRec?.graph.nodes[referenceId]
        if (freshGraphRec && targetNode) {
          freshGraphRec.graph.nodes[referenceId] = {
            ...targetNode,
            visualBibleSyncedVersion: syncedVersion,
            authoritativeVisualTruth: true,
            updatedAt: new Date().toISOString(),
          }
          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId,
            projectId: run.projectId,
            runId: run.id,
            graph: freshGraphRec.graph,
            flowProjectId: freshGraphRec.flowProjectId,
            flowProjectTitle: freshGraphRec.flowProjectTitle,
          })
          const syncedProject = projectRepository.get(run.projectId)
          if (syncedProject?.projectFolderPath?.trim()) {
            writeAtomicJsonArtifact(
              path.resolve(syncedProject.projectFolderPath),
              '04_Referencias',
              'DEPENDENCY_GRAPH_STATE.json',
              {
                projectId: run.projectId,
                runId: run.id,
                flowProjectId: freshGraphRec.flowProjectId,
                flowProjectTitle: freshGraphRec.flowProjectTitle,
                savedAt: new Date().toISOString(),
                graph: freshGraphRec.graph,
              },
            )
          }
        }
      }
    }

    this.emitRunUpdated(run.id, ownerUserId)
    this.maybeTriggerAutoStoryboardAfterReferences(run.id, ownerUserId)
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  /**
   * Recuperação não destrutiva de uma versão anterior de referência (Seção 7):
   * preserva todas as versões em `versionHistory`, remove travas anteriores e exige nova aprovação humana.
   */
  restoreReferenceVersion(
    runId: string,
    ownerUserId: string,
    referenceId: string,
    targetVersion: number,
    reason?: string,
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    const node = graphRec?.graph.nodes[referenceId]
    if (!graphRec || !node) {
      throw new Error(`Referência "${referenceId}" não encontrada no grafo desta produção.`)
    }
    const targetEntry = node.versionHistory.find((v) => v.version === targetVersion)
    if (!targetEntry || !targetEntry.localPath || !fs.existsSync(targetEntry.localPath)) {
      throw new Error(`Arquivo da versão v${targetVersion} de "${referenceId}" não encontrado em disco.`)
    }
    const diskSha256 = crypto
      .createHash('sha256')
      .update(fs.readFileSync(targetEntry.localPath))
      .digest('hex')
    const restored = restoreReferenceVersionInGraph(graphRec.graph, {
      refId: referenceId,
      targetVersion,
      diskSha256,
      reason,
    })
    aiStudioRepository.saveVisualDependencyGraph({
      ownerUserId,
      projectId: run.projectId,
      runId: run.id,
      graph: restored.nextGraph,
      flowProjectId: graphRec.flowProjectId,
      flowProjectTitle: graphRec.flowProjectTitle,
    })
    aiStudioRepository.recordDecisionEvent({
      ownerUserId,
      projectId: run.projectId,
      runId: run.id,
      targetKind: 'reference',
      targetId: referenceId,
      decision: 'revision_requested',
      reason:
        reason?.trim() ||
        `Versão anterior v${targetVersion} (${targetEntry.modelUsed || 'Google Flow'}) restaurada pelo proprietário.`,
      diff: {
        fromVersion: node.currentVersion,
        restoredVersion: targetVersion,
        restoredModelUsed: targetEntry.modelUsed,
        flaggedDownstreamRefIds: restored.flaggedDownstreamRefIds,
      },
      actor: 'user',
    })
    this.emitRunUpdated(run.id, ownerUserId)
    return this.getWorkspaceSnapshot(run.id, ownerUserId)
  }

  /**
   * Acionamento automático da Etapa 5 ao concluir e travar TODAS as referências visuais da produção.
   * Executa em background de forma idempotente (single-flight), sem jamais consumir créditos ou alterar referências.
   * BUG-P06-AUTO-P07-01: NUNCA dispara P07 automaticamente no modo supervisionado (`step_by_step`).
   */
  maybeTriggerAutoStoryboardAfterReferences(runId: string, ownerUserId: string): void {
    if (process.env.VITEST && !this.hasInjectedStoryboardService) {
      return
    }
    const run = aiStudioRepository.getRun(runId)
    if (!run || run.autonomyLevel === 'step_by_step') {
      return
    }
    if (this.storyboardInFlight.has(runId)) return
    const existingScenes = aiStudioRepository.listStoryboardScenes(runId, ownerUserId)
    if (existingScenes.length > 0) return

    const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    if (!graphRec) return
    const generatable = Object.values(graphRec.graph.nodes).filter((n) =>
      isRequiredInitialReferenceNode(n),
    )
    if (generatable.length === 0 || !generatable.every((n) => n.status === 'approved')) {
      return
    }

    void this.planStoryboardAutomatically(runId, ownerUserId, {
      forceRegenerate: false,
      trigger: 'auto_after_references',
    }).catch((err) => {
      logger.warn('ai_studio.storyboard.auto_trigger_failed', {
        runId,
        error: err instanceof Error ? err.message : String(err),
      })
    })
  }

  /**
   * Etapa 5 — Storyboard, Direção Cinematográfica e Planejamento Automático das Cenas:
   * Aciona os especialistas via Antigravity CLI (sem comandos manuais no IDE),
   * cria storyboard completo cobrindo 100% da música sem lacunas, sem gerar mídia paga nem alterar referências.
   */
  async planStoryboardAutomatically(
    runId: string,
    ownerUserId: string,
    options?: {
      forceRegenerate?: boolean
      trigger?: 'auto_after_references' | 'manual_ui' | 'replan_ui'
    },
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    const existingFlight = this.storyboardInFlight.get(runId)
    if (existingFlight) return existingFlight

    const promise = this.executeStoryboardPlanning(runId, ownerUserId, options).finally(() => {
      this.storyboardInFlight.delete(runId)
    })
    this.storyboardInFlight.set(runId, promise)
    return promise
  }

  private async executeStoryboardPlanning(
    runId: string,
    ownerUserId: string,
    options?: {
      forceRegenerate?: boolean
      trigger?: 'auto_after_references' | 'manual_ui' | 'replan_ui'
    },
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto musical não encontrado.')

    const existingScenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    if (existingScenes.length > 0 && !options?.forceRegenerate) {
      this.ensureSceneAssetAutoSyncBound()
      if (!run.editorProjectId) {
        await this.progressiveEditorService
          .ensureProgressiveEditorProject(run.id, ownerUserId, { respectPause: false })
          .catch((err) => {
            logger.warn('ai_studio.progressive_editor.init_existing_storyboard_failed', {
              runId: run.id,
              error: err instanceof Error ? err.message : String(err),
            })
          })
      }
      return this.getWorkspaceSnapshot(run.id, ownerUserId)
    }

    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    if (!graphRec) {
      throw new Error(
        'O grafo de referências visuais ainda não foi inicializado. Conclua a Direção de Arte e as referências primeiro.',
      )
    }
    const generatable = Object.values(graphRec.graph.nodes).filter((n) =>
      isRequiredInitialReferenceNode(n),
    )
    const unapproved = generatable.filter((n) => n.status !== 'approved')
    if (generatable.length === 0 || unapproved.length > 0) {
      throw new Error(
        `Todas as referências visuais indispensáveis precisam estar aprovadas e travadas antes de planejar o storyboard (${generatable.length - unapproved.length}/${generatable.length} aprovadas).`,
      )
    }

    const visualBible = aiStudioRepository.getLatestVisualBible(run.id)
    if (!visualBible) {
      throw new Error('Bíblia Visual aprovada não encontrada. Execute a Direção de Arte primeiro.')
    }

    const concepts = aiStudioRepository.listConcepts(run.id)
    const approvedConcept =
      concepts.find((c) => c.id === run.approvedConceptId || c.status === 'approved') ?? null
    if (!approvedConcept) {
      throw new Error('Nenhum conceito criativo aprovado encontrado para esta produção.')
    }

    const track = getRunMasterTrack(run)
    if (!track || !Number.isFinite(track.duration) || track.duration <= 0) {
      throw new Error('Faixa de áudio master com duração válida (> 0s) não encontrada.')
    }

    const workspaceRoot = this.ensureProjectWorkspaceFolder(project.id, run.id)
    const artistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, ownerUserId)
      : null

    const startedAt = new Date().toISOString()
    const trigger = options?.trigger ?? 'manual_ui'
    const approvedReferencesCount = generatable.length - unapproved.length
    const totalReferencesCount = generatable.length

    this.storyboardPlanningByRun.set(run.id, {
      active: true,
      stage: 'organizing_references',
      stageLabel:
        totalReferencesCount > 0
          ? `Organizando ${approvedReferencesCount} de ${totalReferencesCount} referências aprovadas e iniciando especialistas de direção...`
          : 'Organizando referências aprovadas e iniciando especialistas de direção...',
      progressPercent: 5,
      hasReliablePercent: false,
      realPercent: null,
      approvedReferencesCount,
      totalReferencesCount,
      plannedScenesCount: 0,
      totalScenesCount: 0,
      generatedPromptsCount: 0,
      totalPromptsCount: 0,
      activeSpecialists: ['Continuidade Visual', 'Inteligência Musical', 'Direção Cinematográfica'],
      startedAt,
      completedAt: null,
      errorMessage: null,
      trigger,
    })
    this.emitRunUpdated(run.id, ownerUserId)

    // Sonda silenciosamente (somente leitura, deduplicada e com cache persistente) capacidades da conta Google Flow para estimativas dinâmicas reais
    const cachedCapsBeforeStoryboard = this.getCachedFlowAccountCapabilities()
    const shouldProbeFlowCaps =
      !cachedCapsBeforeStoryboard?.discoveredLive &&
      (!process.env.VITEST || Boolean(this.flowModelsProbeProvider))
    if (shouldProbeFlowCaps) {
      await Promise.race([
        this.getFlowAccountCapabilities({
          trigger: 'health_check',
          forceRefresh: false,
          allowStaleWhileRevalidate: true,
        }).catch(() => null),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 4000)),
      ])
    }

    const storyboardAbort = new AbortController()
    this.storyboardPlanningAbortByRun.set(run.id, storyboardAbort)
    try {
      const result = await this.storyboardService.generateCompleteStoryboard({
        ownerUserId,
        projectId: project.id,
        projectName: project.name,
        projectFolderPath: workspaceRoot,
        run,
        track,
        approvedConcept,
        visualBible,
        artistProfile,
        dependencyGraph: graphRec.graph,
        coverageMap: this.resolvePersistedCoverageMap(run, workspaceRoot),
        accountCapabilities: this.getCachedFlowAccountCapabilities(),
        trigger,
        signal: storyboardAbort.signal,
        onProgress: (progress) => {
          this.storyboardPlanningByRun.set(run.id, progress)
          this.emitRunUpdated(run.id, ownerUserId)
        },
      })

      aiStudioRepository.updateRunStatus(run.id, {
        status: 'producing',
        productionState: 'planning',
        lastCheckpointStep: 'storyboard_planned_awaiting_frame_authorization',
        errorMessage: null,
      })

      // Edição Automática Progressiva: assim que o storyboard é concluído, cria automaticamente o projeto único
      // no Editor com áudio master, cortes musicais, legendas sincronizadas e espaços reservados das cenas.
      this.ensureSceneAssetAutoSyncBound()
      await this.progressiveEditorService
        .ensureProgressiveEditorProject(run.id, ownerUserId, { respectPause: false })
        .catch((err) => {
          logger.warn('ai_studio.progressive_editor.init_after_storyboard_failed', {
            runId: run.id,
            error: err instanceof Error ? err.message : String(err),
          })
        })

      this.storyboardPlanningByRun.set(run.id, {
        active: false,
        stage: 'completed',
        stageLabel: `Storyboard completo (${result.scenes.length} cenas: ${result.estimates.vocalPerformanceCount} Cantor · ${result.estimates.instrumentalPerformanceCount} Banda · ${result.estimates.narrativeBrollCount} B-roll) — aguardando autorização para frames iniciais.`,
        progressPercent: 100,
        hasReliablePercent: true,
        realPercent: 100,
        approvedReferencesCount,
        totalReferencesCount,
        plannedScenesCount: result.scenes.length,
        totalScenesCount: result.scenes.length,
        generatedPromptsCount: result.scenes.length,
        totalPromptsCount: result.scenes.length,
        activeSpecialists: [],
        startedAt,
        completedAt: new Date().toISOString(),
        errorMessage: null,
        trigger,
      })
      this.emitRunUpdated(run.id, ownerUserId, 'planning')
      this.scheduleAutonomousAdvance(run.id, ownerUserId, 'storyboard_planned')
      return this.getWorkspaceSnapshot(run.id, ownerUserId)
    } catch (error) {
      if (isAiTurnPausedError(error) || storyboardAbort.signal.aborted || this.pausedRuns.has(run.id)) {
        logger.info('ai_studio.storyboard.plan_paused', { runId: run.id, trigger })
        this.storyboardPlanningByRun.delete(run.id)
        this.emitRunUpdated(run.id, ownerUserId, 'paused')
        return this.getWorkspaceSnapshot(run.id, ownerUserId)
      }
      const message = error instanceof Error ? error.message : String(error)
      logger.error('ai_studio.storyboard.plan_failed', {
        runId: run.id,
        trigger,
        approvedReferencesCount,
        totalReferencesCount,
        error: message,
      })
      const prevProgress = this.storyboardPlanningByRun.get(run.id)
      this.storyboardPlanningByRun.set(run.id, {
        active: false,
        stage: 'failed',
        stageLabel: 'Falha ao planejar storyboard automaticamente.',
        progressPercent: 0,
        hasReliablePercent: false,
        realPercent: null,
        approvedReferencesCount: prevProgress?.approvedReferencesCount ?? approvedReferencesCount,
        totalReferencesCount: prevProgress?.totalReferencesCount ?? totalReferencesCount,
        plannedScenesCount: prevProgress?.plannedScenesCount ?? 0,
        totalScenesCount: prevProgress?.totalScenesCount ?? 0,
        generatedPromptsCount: prevProgress?.generatedPromptsCount ?? 0,
        totalPromptsCount: prevProgress?.totalPromptsCount ?? 0,
        activeSpecialists: [],
        startedAt,
        completedAt: new Date().toISOString(),
        errorMessage: message,
        trigger,
      })
      this.emitRunUpdated(run.id, ownerUserId)
      throw error
    } finally {
      if (this.storyboardPlanningAbortByRun.get(run.id) === storyboardAbort) {
        this.storyboardPlanningAbortByRun.delete(run.id)
      }
    }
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
          autoApprovedByVisualQc: false,
          lockedForProduction: false,
          approvalSource: null,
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
          autoApprovedByVisualQc: false,
          lockedForProduction: false,
          approvalSource: null,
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

  async startReferenceBatch(
    runId: string,
    ownerUserId: string,
    input: {
      approvalMode?: ReferenceBatchApprovalMode
      maxRetriesPerRef?: number
      authorizationId?: string
      autonomousAdvancerOwned?: boolean
      clientRequestId?: string
    } = {},
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const manualBlock = manualFlowBlockReason(run, 'reference_image')
    if (manualBlock) throw new Error(manualBlock)
    if (this.sceneFrameBatchService.isBatchRunning(runId)) {
      throw new Error(
        'Há um lote automático de frames do storyboard em execução. Pause ou aguarde a conclusão antes de iniciar um lote de referências.',
      )
    }
    const effectiveApprovalMode: ReferenceBatchApprovalMode =
      input.approvalMode ?? (run.autonomyLevel === 'autonomous_bounded' ? 'autonomous' : 'guided')
    const owned =
      input.autonomousAdvancerOwned ??
      (run.autonomyLevel === 'autonomous_bounded' &&
        effectiveApprovalMode === 'autonomous' &&
        input.maxRetriesPerRef === undefined)
    await this.referenceBatchService.startBatch({
      runId,
      ownerUserId,
      approvalMode: input.approvalMode,
      maxRetriesPerRef: input.maxRetriesPerRef,
      authorizationId: input.authorizationId,
      autonomousAdvancerOwned: owned,
      ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
    })
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  pauseReferenceBatch(runId: string, ownerUserId: string): AiStudioIpcWorkspaceSnapshot {
    this.assertRunAccess(runId, ownerUserId)
    this.referenceBatchService.pauseBatch(runId, ownerUserId)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  async resumeReferenceBatch(runId: string, ownerUserId: string): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const manualBlock = manualFlowBlockReason(run, 'reference_image')
    if (manualBlock) throw new Error(manualBlock)
    if (this.sceneFrameBatchService.isBatchRunning(runId)) {
      throw new Error(
        'Há um lote automático de frames do storyboard em execução. Pause-o antes de retomar o lote de referências.',
      )
    }
    await this.referenceBatchService.resumeBatch(runId, ownerUserId)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  cancelReferenceBatch(runId: string, ownerUserId: string): AiStudioIpcWorkspaceSnapshot {
    this.assertRunAccess(runId, ownerUserId)
    this.referenceBatchService.cancelBatch(runId, ownerUserId)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  async startSceneFrameBatch(
    runId: string,
    ownerUserId: string,
    input: {
      approvalMode?: ReferenceBatchApprovalMode
      maxRetriesPerScene?: number
      scope?: 'all_scenes' | 'broll_only'
      autoChainBrollVideos?: boolean
      brollDownloadQuality?: 'original' | '1080p' | '4k'
      autonomousAdvancerOwned?: boolean
      /** Teto pago aprovado para os vídeos do lote. */
      videoCreditBudget?: { maxCreditsPerJob: number; maxCreditsTotal: number }
      clientRequestId?: string
    } = {},
  ): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const manualBlock = manualFlowBlockReason(run, input.scope === 'broll_only' ? 'broll_video' : 'scene_frame')
    if (manualBlock) throw new Error(manualBlock)
    // Início explícito de um lote autônomo numa produção do Modo Autônomo: o orquestrador passa a conduzi-lo.
    const owned =
      input.autonomousAdvancerOwned ??
      (run.autonomyLevel === 'autonomous_bounded' && (input.approvalMode ?? 'autonomous') === 'autonomous')
    await this.sceneFrameBatchService.startBatch({
      autonomousAdvancerOwned: owned,
      runId,
      ownerUserId,
      approvalMode: input.approvalMode,
      maxRetriesPerScene: input.maxRetriesPerScene,
      scope: input.scope,
      autoChainBrollVideos: input.autoChainBrollVideos,
      brollDownloadQuality: input.brollDownloadQuality,
      ...(input.videoCreditBudget ? { videoCreditBudget: input.videoCreditBudget } : {}),
      ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
    })
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  pauseSceneFrameBatch(runId: string, ownerUserId: string): AiStudioIpcWorkspaceSnapshot {
    this.assertRunAccess(runId, ownerUserId)
    this.sceneFrameBatchService.pauseBatch(runId, ownerUserId)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  async resumeSceneFrameBatch(runId: string, ownerUserId: string): Promise<AiStudioIpcWorkspaceSnapshot> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const manualBlock = manualFlowBlockReason(run, 'scene_frame')
    if (manualBlock) throw new Error(manualBlock)
    // Retomada manual NÃO transfere o lote ao orquestrador: só lotes iniciados por ele são retomados sozinhos
    // (evita reativar automaticamente produções que o usuário conduz à mão, como "Abba, Pai").
    await this.sceneFrameBatchService.resumeBatch(runId, ownerUserId)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  cancelSceneFrameBatch(runId: string, ownerUserId: string): AiStudioIpcWorkspaceSnapshot {
    this.assertRunAccess(runId, ownerUserId)
    this.sceneFrameBatchService.cancelBatch(runId, ownerUserId)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  updateScenePrompt(
    runId: string,
    ownerUserId: string,
    sceneNumber: number,
    patch: { flowPrompt?: string; ltxPrompt?: string; veoPrompt?: string },
  ) {
    this.assertRunAccess(runId, ownerUserId)
    const beforeScene = aiStudioRepository
      .listStoryboardScenes(runId, ownerUserId)
      .find((s) => s.sceneNumber === sceneNumber)
    const updated = aiStudioRepository.updateStoryboardScenePrompt({
      runId,
      sceneNumber,
      flowPrompt: patch.flowPrompt,
      ltxPrompt: patch.ltxPrompt,
      veoPrompt: patch.veoPrompt,
    })
    if (!updated) throw new Error(`Cena #${sceneNumber} não encontrada.`)
    if (beforeScene) {
      const flowChanged =
        patch.flowPrompt !== undefined && patch.flowPrompt.trim() !== beforeScene.flowPrompt.trim()
      const videoChanged =
        (patch.ltxPrompt !== undefined && patch.ltxPrompt.trim() !== beforeScene.ltxPrompt.trim()) ||
        (patch.veoPrompt !== undefined && patch.veoPrompt.trim() !== beforeScene.veoPrompt.trim())
      if (videoChanged && !flowChanged) {
        const plan = computeLocalizedInvalidationPlan({
          kind: 'video_prompt_only',
          sceneNumber,
          sceneId: String(beforeScene.attributes?.sceneId ?? ''),
          prevPrompt: `${beforeScene.ltxPrompt}\n${beforeScene.veoPrompt}`,
          nextPrompt: `${patch.ltxPrompt ?? beforeScene.ltxPrompt}\n${patch.veoPrompt ?? beforeScene.veoPrompt}`,
        })
        logger.info('ai_studio.invalidation.localized', {
          runId,
          sceneNumber,
          changeKind: plan.changeKind,
          invalidatedFrames: plan.invalidatedFrameSceneNumbers,
          invalidatedVideos: plan.invalidatedVideoSceneNumbers,
        })
      } else if (flowChanged) {
        const plan = computeLocalizedInvalidationPlan({
          kind: 'frame_prompt_changed',
          sceneNumber,
          sceneId: String(beforeScene.attributes?.sceneId ?? ''),
          prevPrompt: beforeScene.flowPrompt,
          nextPrompt: patch.flowPrompt ?? beforeScene.flowPrompt,
        })
        logger.info('ai_studio.invalidation.localized', {
          runId,
          sceneNumber,
          changeKind: plan.changeKind,
          invalidatedFrames: plan.invalidatedFrameSceneNumbers,
          invalidatedVideos: plan.invalidatedVideoSceneNumbers,
        })
      }
    }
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

    // Auditoria completa de continuidade visual nos 7 eixos obrigatórios (Seção 6)
    const otherArtists = aiStudioRepository
      .listAllArtistProfiles(ownerUserId)
      .filter((p) => !project?.channelId || p.channelId !== project.channelId)
    const visualBible = aiStudioRepository.getLatestVisualBible(run.id)
    const continuityAudit = auditVisualContinuity({
      artistProfile,
      otherArtistProfiles: otherArtists,
      visualBible,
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
        framing: String(s.attributes?.framing || 'Plano médio'),
        location: typeof s.attributes?.location === 'string' ? s.attributes.location : undefined,
        wardrobe: typeof s.attributes?.wardrobe === 'string' ? s.attributes.wardrobe : undefined,
        singerPosition:
          typeof s.attributes?.singerPosition === 'string' ? s.attributes.singerPosition : undefined,
        charactersPosition:
          typeof s.attributes?.charactersPosition === 'string'
            ? s.attributes.charactersPosition
            : undefined,
        presentCharacters: Array.isArray(s.attributes?.charactersPresent)
          ? (s.attributes.charactersPresent as string[])
          : undefined,
        initialState:
          typeof s.attributes?.initialState === 'string' ? s.attributes.initialState : undefined,
        finalState:
          typeof s.attributes?.finalState === 'string' ? s.attributes.finalState : undefined,
        flowPrompt: s.flowPrompt,
        ltxPrompt: s.ltxPrompt,
        veoPrompt: s.veoPrompt,
      })),
    })

    for (const issue of continuityAudit.issues) {
      if (issue.rule === 'lipsync_framing') continue
      baseResult.issues.push({
        sceneNumber: issue.sceneNumber,
        target: 'continuity',
        severity: issue.severity,
        code: issue.code,
        message: issue.message,
      })
    }
    baseResult.passed = !baseResult.issues.some((i) => i.severity === 'error')

    return baseResult
  }

  /**
   * Kit de prompts do modo manual: prompts de cada cena já vinculados aos ingredientes (mesmo planejamento do lote
   * automático, sem submeter nada ao Flow), prompts de performance para o ComfyUI e, com referências manuais,
   * os prompts das referências em ordem de dependência.
   */
  getManualFlowKit(runId: string, ownerUserId: string): ManualFlowKit {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto não encontrado.')
    const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    const flowSceneService = this.executor.getFlowSceneService()
    return buildManualFlowKit({
      run,
      projectName: project.name,
      projectFolderPath: project.projectFolderPath ?? null,
      scenes,
      assets: aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId),
      graph: aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)?.graph ?? null,
      planScene: (scene, sceneCode, category) => {
        try {
          const plan = flowSceneService.prepareSceneFrameDispatchPlan({
            ownerUserId,
            projectId: run.projectId,
            runId: run.id,
            sceneNumber: scene.sceneNumber,
            sceneId: sceneCode,
            prompt: scene.flowPrompt || '',
            pertinentRefIds: asKitStringList(scene.attributes?.referenceIds),
            sceneCategory: category,
            participants: asKitStringList(scene.attributes?.participants),
            instruments: asKitStringList(scene.attributes?.instruments),
          })
          if (!plan.allowed) return { allowed: false, message: plan.message }
          return {
            allowed: true,
            boundPrompt: plan.promptBinding.boundPrompt,
            ingredients: plan.selectedIngredients.map((ing) => ({
              refId: ing.refId,
              alias: ing.alias,
              label: ing.label,
              fileName: ing.fileName,
              localPath: ing.localPath,
              mandatory: ing.mandatoryOfficialIdentity,
            })),
            warnings: plan.deferredByLimit.length
              ? [
                  `${plan.deferredByLimit.length} referência(s) ficaram fora pelo limite de ingredientes do Flow.`,
                ]
              : [],
          }
        } catch (err) {
          return { allowed: false, message: err instanceof Error ? err.message : String(err) }
        }
      },
    })
  }

  /** Grava o kit em `00_Flow` do projeto (ou na pasta escolhida), sem tocar nos arquivos do usuário. */
  exportManualFlowKit(runId: string, ownerUserId: string, folderPath?: string | null): ManualFlowKitExportResult {
    const kit = this.getManualFlowKit(runId, ownerUserId)
    const target = folderPath?.trim() || kit.defaultExportFolder
    if (!target) {
      throw new Error('Defina a pasta do projeto ou escolha onde salvar o kit de prompts.')
    }
    const result = writeManualFlowKit(kit, target)
    if (kit.defaultExportFolder && path.resolve(target) === path.resolve(kit.defaultExportFolder)) {
      this.manualFlowKitSignatures.set(runId, manualFlowKitSignature(kit))
      this.manualFlowWatcher.ensure(runId, ownerUserId, target)
      // "Atualizar pasta" também importa na hora o que já estiver salvo lá.
      void this.autoImportManualFlowFolder(runId, ownerUserId).catch(() => undefined)
    }
    logger.info('ai_studio.manual_flow_kit.exported', {
      runId,
      scenes: result.sceneFolders,
      references: result.referenceFolders,
      referenceImages: result.copiedReferenceImages,
      audioCuts: result.copiedAudioCuts,
    })
    return result
  }

  /**
   * Chamado quando o usuário abre a produção na tela: só então a pasta `00_Flow` é atualizada e vigiada.
   * Leituras internas do estado (avanço automático, filas, QC) não disparam isso: antes cada uma delas
   * regravava o kit de todas as produções, copiando centenas de MB e travando o Atlas.
   */
  noteManualFlowWorkspaceViewed(runId: string, ownerUserId: string): void {
    try {
      const run = this.assertRunAccess(runId, ownerUserId)
      if (!runUsesManualFlow(run)) return
      if (!projectRepository.get(run.projectId)?.projectFolderPath) return
      this.scheduleManualFlowWorkspaceSync(run.id, ownerUserId)
    } catch {
      /* produção removida ou sem acesso: nada a sincronizar */
    }
  }

  /** Agenda (agrupando chamadas seguidas) a atualização da pasta `00_Flow` e o início da vigia. */
  private scheduleManualFlowWorkspaceSync(runId: string, ownerUserId: string): void {
    const pending = this.manualFlowSyncTimers.get(runId)
    if (pending) clearTimeout(pending)
    const timer = setTimeout(() => {
      this.manualFlowSyncTimers.delete(runId)
      try {
        this.syncManualFlowWorkspace(runId, ownerUserId)
      } catch (err) {
        logger.warn('ai_studio.manual_flow_folder.sync_failed', {
          runId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }, 1200)
    timer.unref?.()
    this.manualFlowSyncTimers.set(runId, timer)
  }

  /**
   * Mantém `00_Flow` em dia com a produção: regrava os prompts quando o kit muda (nunca apaga o que o usuário
   * salvou) e garante a vigia que importa sozinha as imagens e vídeos novos.
   */
  syncManualFlowWorkspace(runId: string, ownerUserId: string): string | null {
    const run = this.assertRunAccess(runId, ownerUserId)
    if (!runUsesManualFlow(run)) {
      this.manualFlowWatcher.stop(runId)
      return null
    }
    const kit = this.getManualFlowKit(runId, ownerUserId)
    const root = kit.defaultExportFolder
    if (!root) return null
    const signature = manualFlowKitSignature(kit)
    if (this.manualFlowKitSignatures.get(runId) !== signature || !fs.existsSync(root)) {
      writeManualFlowKit(kit, root)
      this.manualFlowKitSignatures.set(runId, signature)
    }
    this.manualFlowWatcher.ensure(runId, ownerUserId, root)
    return root
  }

  /** Importa as imagens salvas nas pastas das referências (`00_Flow/Referencias`); ficam aguardando sua aprovação. */
  importManualFlowReferences(
    runId: string,
    ownerUserId: string,
    folderPath: string,
  ): { imported: number; skippedAlreadyImported: number; errors: Array<{ refId: string; message: string }> } {
    const run = this.assertRunAccess(runId, ownerUserId)
    const graph = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)?.graph ?? null
    const matches = scanManualFlowReferenceFolder({
      folderPath,
      references: buildManualFlowKitReferences(graph),
      graph,
    })
    let imported = 0
    let skippedAlreadyImported = 0
    const errors: Array<{ refId: string; message: string }> = []
    for (const match of matches) {
      if (match.alreadyImported) {
        skippedAlreadyImported++
        continue
      }
      try {
        this.importManualReference(run.id, ownerUserId, match.refId, match.imagePath)
        imported++
      } catch (err) {
        errors.push({ refId: match.refId, message: err instanceof Error ? err.message : String(err) })
      }
    }
    return { imported, skippedAlreadyImported, errors }
  }

  /** Chamado pela vigia de `00_Flow`: importa referências e cenas novas conforme o que é manual nesta produção. */
  async autoImportManualFlowFolder(
    runId: string,
    ownerUserId: string,
  ): Promise<{ references: number; frames: number; videos: number }> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project?.projectFolderPath || !runUsesManualFlow(run)) return { references: 0, frames: 0, videos: 0 }
    const root = path.join(path.resolve(project.projectFolderPath), MANUAL_FLOW_ROOT_FOLDER)
    const out = { references: 0, frames: 0, videos: 0 }
    if (isManualFlowMode(run.referenceGenerationMode)) {
      out.references = this.importManualFlowReferences(run.id, ownerUserId, root).imported
    }
    if (isManualFlowMode(run.sceneGenerationMode) && aiStudioRepository.listStoryboardScenes(run.id, ownerUserId).length > 0) {
      const res = await this.importManualFlowFolder(run.id, ownerUserId, root)
      out.frames = res.importedFrames
      out.videos = res.importedVideos
    }
    if (out.references + out.frames + out.videos > 0) {
      logger.info('ai_studio.manual_flow_folder.auto_imported', { runId, ...out })
    }
    return out
  }

  /** Lê a pasta devolvida do Flow e casa os arquivos com as cenas do storyboard (nada é importado aqui). */
  scanManualFlowFolder(runId: string, ownerUserId: string, folderPath: string): ManualFlowFolderScan {
    const run = this.assertRunAccess(runId, ownerUserId)
    const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId).map((scene) => {
      const category = resolveStoryboardSceneCategory(scene)
      return {
        sceneNumber: scene.sceneNumber,
        sceneCode: resolveKitSceneCode(scene, category),
        isBroll: category === 'NARRATIVE_BROLL',
      }
    })
    if (scenes.length === 0) throw new Error('O storyboard ainda não tem cenas para casar com a pasta.')
    return scanManualFlowFolder({
      folderPath,
      scenes,
      assets: aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId),
    })
  }

  /**
   * Importa o que o usuário gerou no Flow: imagem de cada cena como frame inicial e vídeo dos B-rolls.
   * O usuário escolheu esses arquivos, então entram aprovados e travados (aprovação humana) e ficam prontos para o
   * ComfyUI e para a timeline. Arquivos idênticos aos já importados (mesmo SHA-256) são ignorados.
   */
  async importManualFlowFolder(
    runId: string,
    ownerUserId: string,
    folderPath: string,
    sceneNumbers?: number[] | null,
  ): Promise<ManualFlowFolderImportResult> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const scan = this.scanManualFlowFolder(run.id, ownerUserId, folderPath)
    const wanted = sceneNumbers?.length ? new Set(sceneNumbers) : null
    let importedFrames = 0
    let importedVideos = 0
    let skippedAlreadyImported = 0
    const errors: ManualFlowFolderImportResult['errors'] = []

    const importAndApprove = async (
      sceneNumber: number,
      role: 'frame_image' | 'broll_video',
      file: string,
    ) => {
      await this.importManualSceneAsset(run.id, ownerUserId, sceneNumber, role, file)
      const latest = aiStudioRepository
        .listSceneAssetsByRun(run.id, ownerUserId)
        .filter((a) => a.sceneNumber === sceneNumber && a.assetRole === role)
        .sort((a, b) => b.version - a.version)[0]
      if (latest) {
        aiStudioRepository.updateSceneAssetReview({ assetId: latest.id, approvalStatus: 'approved', lockedByHuman: true })
      }
    }

    for (const match of scan.matches) {
      if (wanted && !wanted.has(match.sceneNumber)) continue
      try {
        if (match.imagePath) {
          if (match.imageAlreadyImported) skippedAlreadyImported++
          else {
            await importAndApprove(match.sceneNumber, 'frame_image', match.imagePath)
            importedFrames++
          }
        }
        if (match.videoPath) {
          if (match.videoAlreadyImported) skippedAlreadyImported++
          else {
            await importAndApprove(match.sceneNumber, 'broll_video', match.videoPath)
            importedVideos++
          }
        }
      } catch (err) {
        errors.push({ sceneNumber: match.sceneNumber, message: err instanceof Error ? err.message : String(err) })
      }
    }

    logger.info('ai_studio.manual_flow_import.done', {
      runId: run.id,
      importedFrames,
      importedVideos,
      skippedAlreadyImported,
      errors: errors.length,
    })
    this.emitRunUpdated(run.id, ownerUserId)
    if (run.autonomyLevel === 'autonomous_bounded' && importedFrames + importedVideos > 0) {
      this.scheduleAutonomousAdvance(run.id, ownerUserId, 'manual_flow_import')
    }
    return {
      scan: this.scanManualFlowFolder(run.id, ownerUserId, folderPath),
      importedFrames,
      importedVideos,
      skippedAlreadyImported,
      errors,
    }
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

  async surgicalEditSceneFrame(
    runId: string,
    ownerUserId: string,
    input: {
      sceneNumber: number
      instruction: string
      referenceIds?: string[]
      sourceAssetId?: string
    },
  ): Promise<{
    snapshot: AiStudioIpcWorkspaceSnapshot
    message: string
    assetVersion: number | null
    qcDecision: string | null
  }> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const scene = aiStudioRepository
      .listStoryboardScenes(run.id, ownerUserId)
      .find((s) => s.sceneNumber === input.sceneNumber)
    if (!project || !scene) {
      throw new Error(`Cena #${input.sceneNumber} não encontrada.`)
    }
    const instruction = input.instruction.trim()
    if (instruction.length < 4) {
      throw new Error('Descreva o ajuste desejado na imagem antes de enviar ao Google Flow.')
    }
    const sceneId = String(scene.attributes?.sceneId || `S${String(input.sceneNumber).padStart(2, '0')}`)
    const attrs = (scene.attributes ?? {}) as Record<string, unknown>
    const rawCat = String(attrs.category ?? '').trim().toUpperCase()
    const sceneCategory =
      rawCat === 'VOCAL_PERFORMANCE' || rawCat === 'INSTRUMENTAL_PERFORMANCE' || rawCat === 'NARRATIVE_BROLL'
        ? rawCat
        : scene.sceneKind === 'broll'
          ? 'NARRATIVE_BROLL'
          : scene.requiresLipSync
            ? 'VOCAL_PERFORMANCE'
            : 'INSTRUMENTAL_PERFORMANCE'
    const aspectRatio = run.aspectRatio === '9:16' || run.aspectRatio === '1:1' ? run.aspectRatio : '16:9'
    const flowSceneService = this.executor.getFlowSceneService()
    const requestId = `manual-surg-${run.id.slice(0, 8)}-s${input.sceneNumber}-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`
    const result = await flowSceneService.surgicalEditSceneFrame({
      requestId,
      ownerUserId,
      projectId: project.id,
      runId: run.id,
      sceneNumber: input.sceneNumber,
      sceneId,
      instruction,
      sourceAssetId: input.sourceAssetId ?? null,
      explicitRefIds: Array.isArray(input.referenceIds) ? input.referenceIds.slice(0, 2) : undefined,
      sceneCategory,
      aspectRatio,
      maxCreditsPerJob: 0,
      expectedFreeOnly: true,
      autoApproveOnQcPass: true,
      allowBusyRemoteJob: true,
      runQc: true,
      upgradeTo4kOnComplete: true,
      sourceTrigger: 'manual_storyboard',
    })
    if (result.status !== 'ok') {
      throw new Error(
        result.error?.message ||
          `Não foi possível aplicar o ajuste cirúrgico na cena ${sceneId}.`,
      )
    }
    const data = (result.data ?? {}) as {
      asset?: { version?: number }
      qcReport?: { decision?: string } | null
    }
    const assetVersion = typeof data.asset?.version === 'number' ? data.asset.version : null
    const qcDecision = typeof data.qcReport?.decision === 'string' ? data.qcReport.decision : null
    this.emitRunUpdated(run.id, ownerUserId)
    const snapshot = this.getWorkspaceSnapshot(run.id, ownerUserId)
    const versionSuffix = assetVersion != null ? ` (nova versão v${assetVersion})` : ''
    const qcSuffix =
      qcDecision === 'approved'
        ? ' · QC aprovado (4K em segundo plano).'
        : qcDecision === 'rejected'
          ? ' · salvo para revisão (QC sinalizou ressalva).'
          : ' · salvo no Storyboard.'
    return {
      snapshot,
      message: `Ajuste cirúrgico concluído em ${sceneId}${versionSuffix}${qcSuffix}`,
      assetVersion,
      qcDecision,
    }
  }

  reviewSceneAsset(
    runId: string,
    ownerUserId: string,
    assetId: string,
    decision: 'approved' | 'rejected' | 'pending',
    lockedByHuman?: boolean,
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const existing = aiStudioRepository.getSceneAsset(assetId)
    if (!existing || existing.ownerUserId !== ownerUserId || existing.runId !== runId) {
      throw new Error('Asset de cena não encontrado para este usuário/execução.')
    }
    aiStudioRepository.updateSceneAssetReview({
      assetId,
      approvalStatus: decision,
      lockedByHuman: decision === 'approved' ? Boolean(lockedByHuman) : false,
    })
    // Atualiza incrementalmente apenas a cena revisada na timeline progressiva (preservando edições manuais)
    if (
      (existing.assetRole === 'lipsync_video' ||
        existing.assetRole === 'broll_video' ||
        existing.assetRole === 'frame_image') &&
      run.editorProjectId
    ) {
      void this.progressiveEditorService
        .syncSceneMediaToEditor(runId, ownerUserId, existing.sceneNumber, {
          respectPause: false,
          reason: 'qc-update',
        })
        .catch((err) => {
          logger.warn('ai_studio.review_asset.timeline_autosync_skipped', {
            runId,
            assetId,
            error: err instanceof Error ? err.message : String(err),
          })
        })
    }
    this.emitRunUpdated(runId, ownerUserId)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  /**
   * Lista todas as versões preservadas de um alvo individual (frame, B-roll ou performance)
   * permitindo comparação lado a lado com histórico de QC, hashes e versão ativa (Seção 6).
   */
  listSceneAssetVersions(
    runId: string,
    ownerUserId: string,
    sceneNumber: number,
    assetRole: 'frame_image' | 'lipsync_video' | 'broll_video',
  ) {
    this.assertRunAccess(runId, ownerUserId)
    const versions = aiStudioRepository
      .listSceneAssetsByRun(runId, ownerUserId)
      .filter((a) => a.sceneNumber === sceneNumber && a.assetRole === assetRole)
      .sort((a, b) => b.version - a.version)
    const activeVersion = selectSceneTake(versions)
    return {
      runId,
      sceneNumber,
      assetRole,
      activeAssetId: activeVersion?.id ?? null,
      versions,
    }
  }

  /**
   * Seleciona/promove qualquer versão existente (inclusive versão anterior) como versão ativa de uma cena,
   * preservando integralmente versões anteriores, áudio, timestamps, offsets, histórico de QC e configuração
   * do artista. Atualiza automaticamente a timeline nativa quando o editor já existir e calcula invalidação
   * localizada por hash quando um frame inicial é substituído (Seções 6 e 7).
   */
  selectSceneAssetVersion(
    runId: string,
    ownerUserId: string,
    assetId: string,
    opts: { syncTimeline?: boolean } = {},
  ): {
    selectedAssetId: string
    sceneNumber: number
    assetRole: string
    selectedVersion: number
    preservedSiblingVersionsCount: number
    timelineAutoUpdated: boolean
    invalidationPlan: LocalizedInvalidationPlan | null
    snapshot: AiStudioIpcWorkspaceSnapshot
  } {
    const run = this.assertRunAccess(runId, ownerUserId)
    const target = aiStudioRepository.getSceneAsset(assetId)
    if (!target || target.ownerUserId !== ownerUserId || target.runId !== runId) {
      throw new Error('Versão de cena não encontrada para esta produção.')
    }
    if (!fs.existsSync(target.localPath)) {
      throw new Error(`Arquivo da versão v${target.version} não existe mais em disco: ${target.localPath}`)
    }

    const siblings = aiStudioRepository
      .listSceneAssetsByRun(runId, ownerUserId)
      .filter((a) => a.sceneNumber === target.sceneNumber && a.assetRole === target.assetRole)
    const previousActive =
      siblings.find((s) => s.id !== target.id && s.approvalStatus === 'approved' && s.lockedByHuman) ??
      siblings.find((s) => s.id !== target.id && s.approvalStatus === 'approved') ??
      null

    // A seleção troca a trava, sem revogar aprovações nem promover um take reprovado.
    for (const sib of siblings) {
      if (sib.id === target.id) continue
      if (sib.lockedByHuman) {
        aiStudioRepository.updateSceneAssetReview({
          assetId: sib.id,
          lockedByHuman: false,
        })
      }
    }

    aiStudioRepository.updateSceneAssetReview({
      assetId: target.id,
      lockedByHuman: true,
    })

    let invalidationPlan: LocalizedInvalidationPlan | null = null
    if (target.assetRole === 'frame_image') {
      invalidationPlan = computeLocalizedInvalidationPlan({
        kind: 'frame_changed',
        sceneNumber: target.sceneNumber,
        sceneId: target.sceneId ?? undefined,
        prevFrameSha256: previousActive?.sha256 ?? null,
        nextFrameSha256: target.sha256,
      })
    }

    let timelineAutoUpdated = false
    const shouldSyncTimeline =
      opts.syncTimeline !== false &&
      Boolean(run.editorProjectId) &&
      (target.assetRole === 'lipsync_video' || target.assetRole === 'broll_video' || target.assetRole === 'frame_image')
    if (shouldSyncTimeline && run.editorProjectId) {
      try {
        const editorMeta = editorRepository.getAiTimelineMeta(run.editorProjectId)
        if (editorMeta.hasManualEdits) {
          // Substituição cirúrgica na timeline já editada manualmente pelo usuário (preserva cortes, ordem, legendas, cores e transições).
          const editorProj = editorRepository.getProject(run.editorProjectId)
          if (editorProj) {
            const existingAssets = editorRepository.listAssets(editorProj.id)
            const siblingPaths = new Set(
              siblings.map((s) => path.resolve(s.localPath).toLowerCase()),
            )
            const matchedEdAssetIds = new Set(
              existingAssets
                .filter((ea) => siblingPaths.has(path.resolve(ea.sourcePath).toLowerCase()))
                .map((ea) => ea.id),
            )
            let nextEdAsset = existingAssets.find(
              (ea) => path.resolve(ea.sourcePath).toLowerCase() === path.resolve(target.localPath).toLowerCase(),
            )
            if (!nextEdAsset) {
              nextEdAsset = editorRepository.createAsset({
                projectId: editorProj.id,
                name: `${target.sceneId || `S${String(target.sceneNumber).padStart(2, '0')}`} (${target.assetRole} v${target.version})`,
                kind: target.assetRole === 'frame_image' ? 'image' : 'video',
                sourcePath: target.localPath,
                duration: target.durationSec ?? 5,
                width: target.width ?? 1280,
                height: target.height ?? 720,
                fps: target.fps ?? 24,
                hasAudio: false,
                origin: target.assetRole === 'lipsync_video' ? 'lipsync' : 'file',
              })
            }
            let replacedAny = false
            const updatedClips = editorProj.timeline.clips.map((clip) => {
              const matchesAsset = matchedEdAssetIds.has(clip.assetId)
              const matchesSlot = clip.aiSlot?.sceneNumber === target.sceneNumber
              if (!matchesAsset && !matchesSlot) return clip
              replacedAny = true
              return {
                ...clip,
                assetId: nextEdAsset!.id,
                sourceDuration: target.assetRole === 'frame_image' ? null : (target.durationSec ?? clip.sourceDuration),
                ...(clip.aiSlot
                  ? {
                      aiSlot: {
                        ...clip.aiSlot,
                        sceneAssetId: target.id,
                        sceneAssetVersion: target.version,
                        slotStatus: 'manually_edited' as const,
                        manuallyLockedVersion: true,
                      },
                    }
                  : {}),
              }
            })
            if (replacedAny) {
              editorRepository.updateProject(editorProj.id, {
                timeline: { ...editorProj.timeline, clips: updatedClips },
              })
              timelineAutoUpdated = true
            }
          }
        } else {
          this.assembleNativeTimeline(runId, ownerUserId)
          timelineAutoUpdated = true
        }
      } catch (err) {
        logger.warn('ai_studio.select_version.timeline_autosync_skipped', {
          runId,
          assetId,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }

    this.emitRunUpdated(runId, ownerUserId)
    return {
      selectedAssetId: target.id,
      sceneNumber: target.sceneNumber,
      assetRole: target.assetRole,
      selectedVersion: target.version,
      preservedSiblingVersionsCount: Math.max(0, siblings.length - 1),
      timelineAutoUpdated,
      invalidationPlan,
      snapshot: this.getWorkspaceSnapshot(runId, ownerUserId),
    }
  }

  /**
   * Simula/calcula o impacto cirúrgico de uma alteração localizada (prompt de vídeo, frame, figurino ou
   * análise musical) sem excluir arquivos nem invalidar o resto da produção (Seção 7).
   */
  previewLocalizedInvalidation(
    runId: string,
    ownerUserId: string,
    input:
      | { kind: 'video_prompt_only'; sceneNumber: number; nextPrompt: string }
      | { kind: 'frame_prompt_changed'; sceneNumber: number; nextPrompt: string }
      | { kind: 'wardrobe_changed'; targetRoleKey: string; nextWardrobeValue: string }
      | { kind: 'music_analysis_changed'; nextCuts: CutHashDescriptor[] },
  ): LocalizedInvalidationPlan {
    this.assertRunAccess(runId, ownerUserId)
    const scenes = aiStudioRepository.listStoryboardScenes(runId, ownerUserId)
    if (input.kind === 'video_prompt_only') {
      const sc = scenes.find((s) => s.sceneNumber === input.sceneNumber)
      return computeLocalizedInvalidationPlan({
        kind: 'video_prompt_only',
        sceneNumber: input.sceneNumber,
        sceneId: String(sc?.attributes?.sceneId ?? ''),
        prevPrompt: sc ? `${sc.ltxPrompt}\n${sc.veoPrompt}` : '',
        nextPrompt: input.nextPrompt,
      })
    }
    if (input.kind === 'frame_prompt_changed') {
      const sc = scenes.find((s) => s.sceneNumber === input.sceneNumber)
      return computeLocalizedInvalidationPlan({
        kind: 'frame_prompt_changed',
        sceneNumber: input.sceneNumber,
        sceneId: String(sc?.attributes?.sceneId ?? ''),
        prevPrompt: sc?.flowPrompt ?? '',
        nextPrompt: input.nextPrompt,
      })
    }
    if (input.kind === 'wardrobe_changed') {
      const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
      const bible = aiStudioRepository.getLatestVisualBible(runId)
      return computeLocalizedInvalidationPlan({
        kind: 'wardrobe_changed',
        targetRoleKey: input.targetRoleKey,
        prevWardrobeValue: bible?.wardrobeByRole?.[input.targetRoleKey] ?? null,
        nextWardrobeValue: input.nextWardrobeValue,
        graph: graphRec?.graph ?? null,
        scenes,
      })
    }
    return computeLocalizedInvalidationPlan({
      kind: 'music_analysis_changed',
      previousCuts: scenes.map((s) => ({
        sceneNumber: s.sceneNumber,
        sceneId: String(s.attributes?.sceneId ?? ''),
        editStartSec: s.editStartSec,
        editEndSec: s.editEndSec,
        genStartSec: s.genStartSec,
        genEndSec: s.genEndSec,
        syncOffsetSec: s.syncOffsetSec,
        lyricExcerpt: String(s.attributes?.lyricExcerpt ?? s.attributes?.songExcerpt ?? ''),
      })),
      nextCuts: input.nextCuts,
    })
  }

  async enqueueGeneration(
    runId: string,
    ownerUserId: string,
    input: {
      authorizationId?: string
      kind: 'reference_image' | 'scene_frame' | 'broll_video' | 'lipsync_video'
      referenceId?: string
      pertinentRefIds?: string[]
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
      /** Prioridade explícita na fila global do provedor (padrão `manual` para solicitações individuais). */
      priority?: FlowWorkPriority
      /** Quando true, agenda uma nova versão distinta mesmo se já houver geração ativa para o mesmo alvo. */
      requestNewVersion?: boolean
      /** Correção localizada: usa a versão atual da referência como base + fichas oficiais, preservando o restante. */
      editExistingVersion?: boolean
      /** Motivo / instrução de revisão localizada registrada no histórico de decisões. */
      revisionReason?: string
      /** Teto pago aprovado para este vídeo B-roll. */
      videoCreditBudget?: { maxCreditsPerJob: number; maxCreditsTotal: number }
      /** ID do pedido do chamador, para recuperação exata; nunca reutilizado. */
      requestId?: string
    },
  ): Promise<{
    queuedTaskId: string
    requestId: string
    queue: ProviderQueueKind
    attachedToExisting?: boolean
    status?: 'queued' | 'already_in_progress' | 'scheduled_new_version'
    priority?: FlowWorkPriority
    coexistingWithBatch?: boolean
    message?: string
  }> {
    const run = this.assertRunAccess(runId, ownerUserId)
    if (input.kind !== 'lipsync_video') {
      const manualBlock = manualFlowBlockReason(run, input.kind)
      if (manualBlock) throw new Error(manualBlock)
    }
    const project = projectRepository.get(run.projectId)
    if (!project) {
      throw new Error(`Projeto "${run.projectId}" não encontrado para enfileirar geração.`)
    }

    if (
      !input.mockMode &&
      run.autonomyLevel === 'autonomous_bounded' &&
      (input.kind === 'broll_video' || input.kind === 'lipsync_video')
    ) {
      const phaseState = this.evaluateAndPersistRunStoryboardPhase(run.id, ownerUserId, {
        run,
        persist: true,
      })
      if (!phaseState || !phaseState.barrier.satisfied) {
        const summary =
          phaseState?.barrier.summary ??
          'Não foi possível verificar a barreira de imagens da produção (fail-closed).'
        throw new Error(
          `IMAGES_BARRIER_NOT_SATISFIED: ${summary} Aprove todas as imagens obrigatórias antes de despachar vídeos do storyboard.`,
        )
      }
    }

    if (
      !input.mockMode &&
      (input.kind === 'reference_image' || input.kind === 'scene_frame')
    ) {
      if (project.channelId) {
        const artistProfile = aiStudioRepository.getArtistProfileByChannel(
          project.channelId,
          ownerUserId,
        )
        const readiness = auditArtistIdentityReadiness(artistProfile, (p) => fs.existsSync(p))
        const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
        const refNode = input.referenceId ? graphRec?.graph.nodes[input.referenceId] : null
        const involvesSingerOrBand =
          input.kind === 'scene_frame' ||
          !refNode ||
          refNode.nodeKind === 'singer_wardrobe' ||
          refNode.nodeKind === 'singer_character_sheet' ||
          refNode.nodeKind === 'musician_wardrobe' ||
          refNode.nodeKind === 'band_ensemble' ||
          refNode.nodeKind === 'stage_master_composition'
        if (involvesSingerOrBand && !readiness.readyForPaidGeneration) {
          const blockingReasons = readiness.items
            .filter((i) => i.severity === 'error')
            .map((i) => i.message)
          throw new Error(
            `MANDATORY_ARTIST_REFERENCE_MISSING: Não é possível iniciar geração paga antes de completar a identidade visual do artista: ${blockingReasons.join(' | ')}`,
          )
        }
      }
    }

    // Garante pasta isolada do projeto em disco + sincroniza CharacterSheet oficial antes de aceitar o job
    this.ensureProjectWorkspaceFolder(run.projectId, run.id)
    this.syncPermanentSingerRootWithOfficialSheet(run.id, run.projectId, project.channelId, ownerUserId)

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

    const graphRecNow =
      input.kind === 'reference_image'
        ? aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
        : null
    const targetRefNode =
      input.kind === 'reference_image' && input.referenceId
        ? graphRecNow?.graph.nodes[input.referenceId] ?? null
        : null

    const storyboardSceneForEnqueue =
      (input.kind === 'scene_frame' || input.kind === 'lipsync_video' || input.kind === 'broll_video') &&
        (input.sceneNumber != null || input.sceneId)
        ? aiStudioRepository
          .listStoryboardScenes(run.id, ownerUserId)
          .find(
            (s) =>
              (input.sceneNumber != null && s.sceneNumber === input.sceneNumber) ||
              (input.sceneId &&
                String(s.attributes?.sceneId ?? '').toLowerCase() === input.sceneId.toLowerCase()),
          ) ?? null
        : null

    const storyboardSceneAttrs =
      storyboardSceneForEnqueue?.attributes && typeof storyboardSceneForEnqueue.attributes === 'object'
        ? (storyboardSceneForEnqueue.attributes as Record<string, unknown>)
        : {}
    const storyboardSceneRefIds = Array.isArray(storyboardSceneAttrs.referenceIds)
      ? storyboardSceneAttrs.referenceIds.map((v) => String(v ?? '').trim()).filter(Boolean)
      : []
    const resolvedPertinentRefIds = [
      ...new Set([
        ...(input.pertinentRefIds ?? []).map((v) => v.trim()).filter(Boolean),
        ...storyboardSceneRefIds,
      ]),
    ]
    const resolvedSceneCategoryAttr =
      storyboardSceneAttrs.category === 'VOCAL_PERFORMANCE' ||
        storyboardSceneAttrs.category === 'INSTRUMENTAL_PERFORMANCE' ||
        storyboardSceneAttrs.category === 'NARRATIVE_BROLL'
        ? storyboardSceneAttrs.category
        : undefined
    const resolvedSceneParticipants = Array.isArray(storyboardSceneAttrs.participants)
      ? storyboardSceneAttrs.participants.map((v) => String(v ?? '').trim()).filter(Boolean)
      : undefined
    const resolvedSceneInstruments = Array.isArray(storyboardSceneAttrs.instruments)
      ? storyboardSceneAttrs.instruments.map((v) => String(v ?? '').trim()).filter(Boolean)
      : undefined

    // Performance LTX: o motor especializado é aplicado no despacho sobre o prompt armazenado (produções antigas
    // incluídas); prompt editado pelo usuário segue como está. Storyboard, frame e áudio não são alterados.
    const dispatchTrack = input.kind === 'lipsync_video' ? getRunMasterTrack(run) : null
    const lipsyncDispatchPrompt =
      input.kind === 'lipsync_video' && storyboardSceneForEnqueue
        ? resolveLtxDispatchPrompt({
          scene: storyboardSceneForEnqueue,
          workflowPreset: run.lipsyncWorkflowPreset,
          captions: dispatchTrack?.captions ?? [],
          cuts: dispatchTrack?.cuts ?? [],
          requestedPrompt: input.prompt,
        })
        : null
    const resolvedRefPrompt =
      lipsyncDispatchPrompt?.prompt ||
      input.prompt?.trim() ||
      targetRefNode?.plannedPrompt?.trim() ||
      (input.kind === 'scene_frame' ? storyboardSceneForEnqueue?.flowPrompt?.trim() : '') ||
      (input.kind === 'lipsync_video' ? storyboardSceneForEnqueue?.ltxPrompt?.trim() : '') ||
      (input.kind === 'broll_video' ? storyboardSceneForEnqueue?.veoPrompt?.trim() : '') ||
      ''

    // Bloqueio preventivo LTX-2.5 e Veo B-roll: jamais liberar vídeo sem frame aprovado ou com frame rejeitado
    if ((input.kind === 'lipsync_video' || input.kind === 'broll_video') && !input.mockMode && input.sceneNumber) {
      const sceneFrames = aiStudioRepository
        .listSceneAssetsByRun(run.id, ownerUserId)
        .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'frame_image')
        .sort((a, b) => b.version - a.version)
      const normImg = (input.imagePath?.trim() || input.initialFramePath?.trim())
        ? path.resolve((input.imagePath?.trim() || input.initialFramePath?.trim())!).toLowerCase()
        : null
      const matchedFrame =
        (normImg
          ? sceneFrames.find((a) => path.resolve(a.localPath).toLowerCase() === normImg)
          : null) ?? sceneFrames[0] ?? null
      const frameElig = evaluateSceneFrameLtx25Eligibility(matchedFrame)
      if (!frameElig.allowed) {
        throw new Error(
          `${frameElig.code ?? 'SCENE_FRAME_REJECTED_FOR_VIDEO'}: ${frameElig.reason}`,
        )
      }
      if (input.kind === 'broll_video' && (!matchedFrame || matchedFrame.approvalStatus !== 'approved')) {
        throw new Error(
          'BROLL_APPROVED_FRAME_REQUIRED: Aprove o frame inicial da cena B-roll antes de gerar o vídeo no Veo.',
        )
      }
      if (input.kind === 'broll_video' && storyboardSceneForEnqueue) {
        const brollCategory = resolveStoryboardSceneCategory(storyboardSceneForEnqueue)
        const brollContentAudit = detectPerformanceContentInBroll({
          musicalSection: String(storyboardSceneAttrs.musicalSection ?? ''),
          lyricExcerpt: String(storyboardSceneAttrs.lyricExcerpt ?? storyboardSceneAttrs.songExcerpt ?? ''),
          participants: resolvedSceneParticipants ?? [],
          instruments: resolvedSceneInstruments ?? [],
          referenceIds: storyboardSceneRefIds,
          framing: String(storyboardSceneAttrs.framing ?? ''),
          bodyMotion: String(storyboardSceneAttrs.bodyMotion ?? ''),
          flowPrompt: storyboardSceneForEnqueue.flowPrompt,
          veoPrompt: storyboardSceneForEnqueue.veoPrompt,
        })
        if (brollCategory !== 'NARRATIVE_BROLL' || brollContentAudit.misclassifiedAs !== 'none') {
          throw new Error(
            'BROLL_PERFORMANCE_SCENE_FORBIDDEN_ON_VEO: Cenas com cantor cantando ou banda tocando pertencem exclusivamente ao ComfyUI (LTX-2.3), nunca ao Google Flow Veo.',
          )
        }
      }
    }

    const resolvedAspectRatio =
      targetRefNode?.aspectRatio === '1:1' ||
        targetRefNode?.aspectRatio === '9:16' ||
        targetRefNode?.aspectRatio === '16:9'
        ? targetRefNode.aspectRatio
        : run.aspectRatio === '9:16' || run.aspectRatio === '1:1'
          ? run.aspectRatio
          : '16:9'

    if (input.kind === 'reference_image' && !input.mockMode) {
      if (!input.referenceId || !graphRecNow || !targetRefNode) {
        throw new Error(
          `Referência "${input.referenceId ?? ''}" não encontrada no grafo de dependências desta produção.`,
        )
      }
      if (resolvedRefPrompt.length < 15) {
        throw new Error(
          `Prompt preparado ausente ou muito curto para "${targetRefNode.label}". Edite o prompt ou reexecute a Direção de Arte.`,
        )
      }
      const refReadiness = checkReferenceGenerationReadiness(
        graphRecNow.graph,
        input.referenceId,
        (p) => fs.existsSync(p),
      )
      if (!refReadiness.ready) {
        throw new Error(
          `${refReadiness.errorCode ?? 'DEPENDENCY_NOT_READY'}: ${refReadiness.message}`,
        )
      }
    }

    // Agendamento seguro sem bloqueio global de lote (Seção 3):
    // 1-2. Projeto, alvo e coexistência com lotes automáticos identificados.
    const refBatchActive = this.referenceBatchService.isBatchRunningInProcess(run.id)
    const frameBatchActive = this.sceneFrameBatchService.isBatchRunning(run.id)
    const coexistingWithBatch = refBatchActive || frameBatchActive
    const effectivePriority: FlowWorkPriority = input.priority ?? 'manual'
    const targetLabel = targetRefNode?.label || input.referenceId || input.sceneId || `Cena #${input.sceneNumber ?? '-'}`
    const targetKey =
      input.kind === 'reference_image' && input.referenceId
        ? flowTargetKey.reference(run.id, input.referenceId)
        : input.kind === 'broll_video' && input.sceneNumber != null
          ? flowTargetKey.broll(run.id, input.sceneNumber)
          : input.kind === 'scene_frame' && input.sceneNumber != null
            ? flowTargetKey.frame(run.id, input.sceneNumber)
            : `${run.id}:${input.kind}:${input.referenceId ?? input.sceneNumber ?? 'item'}`

    // 3-4. Exclusão mútua POR ALVO (nunca por produção inteira):
    // verifica fila manual, lote de referências em voo, lote de frames/B-roll em voo e jobs ativos no SQLite.
    const existingManualTask = this.findActiveOrQueuedTaskForTarget(
      run.id,
      input.kind,
      input.referenceId,
      input.sceneNumber,
    )
    const existingInRefBatch =
      input.kind === 'reference_image' &&
      Boolean(input.referenceId && this.referenceBatchService.isRefInFlight(run.id, input.referenceId))
    const existingInFrameBatch =
      (input.kind === 'scene_frame' &&
        input.sceneNumber != null &&
        this.sceneFrameBatchService.isSceneImageInFlightForRun(run.id, input.sceneNumber)) ||
      (input.kind === 'broll_video' &&
        input.sceneNumber != null &&
        this.sceneFrameBatchService.isSceneVideoInFlightForRun(run.id, input.sceneNumber))
    const existingActiveDbJob = defaultAiStudioAsyncJobManager
      .listJobsByRun(run.id, ownerUserId)
      .find(
        (j) =>
          (j.status === 'queued' ||
            j.status === 'running' ||
            j.status === 'awaiting_provider' ||
            j.status === 'downloading' ||
            j.status === 'reconciling') &&
          ((input.referenceId && j.targetRefId === input.referenceId) ||
            (input.sceneNumber != null && j.sceneNumber === input.sceneNumber && j.toolName === toolName)),
      )

    const sameTargetAlreadyInProgress = Boolean(
      existingManualTask || existingInRefBatch || existingInFrameBatch || existingActiveDbJob,
    )
    if (sameTargetAlreadyInProgress && input.requestNewVersion !== true) {
      // Associa a solicitação ao job existente sem duplicar geração e sem bloquear o fluxo.
      const attachJobId = existingActiveDbJob?.jobId ?? existingManualTask?.jobId ?? existingManualTask?.id ?? `active-${targetKey}`
      const attachReqId = existingActiveDbJob?.requestId ?? existingManualTask?.requestId ?? attachJobId
      return {
        queuedTaskId: attachJobId,
        requestId: attachReqId,
        queue,
        attachedToExisting: true,
        status: 'already_in_progress',
        priority: effectivePriority,
        coexistingWithBatch,
        message: `Já existe uma geração em andamento para "${targetLabel}"${coexistingWithBatch ? ' (lote automático ativo)' : ''}; solicitação associada ao job existente sem duplicar.`,
      }
    }

    const blockingUncertain = aiStudioRepository.findBlockingUncertainJob({
      runId: run.id,
      toolName,
      sceneNumber: input.sceneNumber ?? null,
      referenceId: input.referenceId ?? null,
    })
    let reconcileRequestId: string | null = null
    if (blockingUncertain) {
      if (toolName === 'flow_generate_image') {
        if (
          blockingUncertain.providerJobId?.trim() &&
          blockingUncertain.errorCode !== 'FLOW_REMOTE_RESULT_UNCERTAIN'
        ) {
          // Reconciliar com o MESMO requestId para baixar mídia já concluída sem duplicar pedido.
          reconcileRequestId = blockingUncertain.requestId
        } else {
          // Imagens no Google Flow não exigem confirmação manual de cobrança: libera reserva órfã e segue gerando.
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: blockingUncertain.requestId,
            status: 'released',
            actualCredits: 0,
            generatedImagesCount: 0,
            errorCode: 'FLOW_IMAGE_STALE_RESERVATION_RELEASED',
            metadataPatch: {
              autoReleasedAt: new Date().toISOString(),
              autoReleasedReason: 'manual_flow_image_generation_unblocked',
            },
          })
        }
      } else if (blockingUncertain.providerJobId?.trim()) {
        // Reconciliar com o MESMO requestId em vez de bloquear cegamente ou duplicar pedido.
        reconcileRequestId = blockingUncertain.requestId
      } else {
        throw new Error(
          `Existe uma tentativa anterior em estado incerto (${blockingUncertain.requestId}) sem identificador remoto para este item. Reconcilie o job antes de gerar novamente para evitar cobrança duplicada.`,
        )
      }
    }

    // Resolução independente do modelo alvo para cada categoria (Referências / Cenas / B-roll),
    // respeitando `modelOverride` em regeneração individual sem jamais trocar silenciosamente de modelo.
    const requestedTargetModelId =
      input.kind === 'broll_video'
        ? input.modelOverride?.trim() || resolveRunBrollModel(run)
        : input.kind === 'scene_frame'
          ? input.modelOverride?.trim() || resolveRunSceneImageModel(run, DEFAULT_AI_STUDIO_IMAGE_MODEL)
          : input.modelOverride?.trim() || resolveRunReferenceImageModel(run, DEFAULT_AI_STUDIO_IMAGE_MODEL)
    let resolvedFlowModelId = requestedTargetModelId

    // Validação de modelos da conta Google Flow (reutiliza verificação ao vivo recente sem tempestade de probes)
    const isFlowGenerationKind =
      input.kind === 'reference_image' || input.kind === 'scene_frame' || input.kind === 'broll_video'
    const shouldValidateLiveBeforeEnqueue =
      !input.mockMode &&
      isFlowGenerationKind &&
      (process.env.VITEST !== 'true' || Boolean(this.flowModelsProbeProvider))
    if (shouldValidateLiveBeforeEnqueue) {
      const liveCaps = await this.getFlowAccountCapabilities({
        trigger: 'pre_generation',
        forceRefresh: false,
        requireFreshLiveValidation: true,
      })
      if (!isFlowAccountSnapshotUsableForGeneration(liveCaps)) {
        const diag = liveCaps.validationDiagnostics
        const failedStageInfo = diag?.failedStage
          ? diag.stages.find((s) => s.stage === diag.failedStage)
          : null
        const detail = failedStageInfo
          ? `Etapa "${failedStageInfo.label}": ${failedStageInfo.message}${diag && diag.attempts > 1 ? ` (após ${diag.attempts} tentativas)` : ''}`
          : liveCaps.warning || 'FlowPilot indisponível ou sessão não autenticada'
        throw new Error(
          `FLOW_ACCOUNT_LIVE_VALIDATION_REQUIRED: Não foi possível validar ao vivo os modelos da conta Google Flow via FlowPilot antes de iniciar a geração (${detail}).`,
        )
      }
      if (requestedTargetModelId) {
        const targetCatalog = input.kind === 'broll_video' ? liveCaps.videoModels : liveCaps.imageModels
        const matchedLiveModel = matchFlowModelOption(requestedTargetModelId, targetCatalog)
        if (!matchedLiveModel || !matchedLiveModel.availableInAccount) {
          const availableList = targetCatalog
            .filter((m) => m.availableInAccount)
            .map((m) => m.id)
            .join(', ')
          const errCode =
            input.kind === 'broll_video' ? 'FLOW_VIDEO_MODEL_UNAVAILABLE' : 'FLOW_IMAGE_MODEL_UNAVAILABLE'
          throw new Error(
            `${errCode}: O modelo selecionado "${requestedTargetModelId}" não está disponível na validação ao vivo desta conta Google Flow (disponíveis: ${availableList || 'nenhum'}). Selecione um modelo disponível antes de gerar.`,
          )
        }
        // Usa o rótulo atual retornado pelo provedor (ex.: com sufixo de aviso/descontinuação) mantendo o MESMO modelo escolhido
        resolvedFlowModelId = matchedLiveModel.id
      }
    }

    if (input.requestId && defaultAiStudioAsyncJobManager.getJobByRequestId(input.requestId)) {
      throw new Error('REQUEST_ALREADY_REGISTERED: este pedido já foi registrado e não será enviado de novo.')
    }
    const requestId =
      reconcileRequestId ??
      input.requestId ??
      `ui-${input.kind}-${input.referenceId || input.sceneId || input.sceneNumber || 'job'}${input.requestNewVersion ? '-vnew' : ''}-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`

    let boundLtxInput: LtxSceneInputBinding | undefined
    let boundLtxImagePath: string | undefined
    if (input.kind === 'lipsync_video' && !input.mockMode && !reconcileRequestId) {
      try {
        this.reconcileMisclassifiedBrollScenes(run, ownerUserId)
      } catch {
        /* best-effort storyboard integrity reconciliation */
      }
      const freshScenesForEnqueue = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
      const scene =
        freshScenesForEnqueue.find(
          (s) =>
            (storyboardSceneForEnqueue != null && s.sceneNumber === storyboardSceneForEnqueue.sceneNumber) ||
            (input.sceneNumber != null && s.sceneNumber === input.sceneNumber),
        ) ?? storyboardSceneForEnqueue
      const currentProject = projectRepository.get(run.projectId)
      if (!scene || scene.sceneKind === 'broll' || !currentProject?.projectFolderPath) {
        throw new Error('LTX_SCENE_NOT_BOUND: informe uma cena de performance do storyboard e sua pasta de produção.')
      }
      const sceneId = String(scene.attributes?.sceneId || `S${String(scene.sceneNumber).padStart(2, '0')}`)
      const prevSceneId = resolvePreviousMisclassifiedSceneId(scene)
      if (input.sceneId && input.sceneId !== sceneId && input.sceneId !== prevSceneId) {
        throw new Error('LTX_SCENE_NOT_BOUND: ID de cena divergente.')
      }
      const requestedFrame = input.imagePath?.trim() || input.initialFramePath?.trim()
      const frame = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
        .filter((a) => a.sceneNumber === scene.sceneNumber && a.assetRole === 'frame_image' &&
          (!requestedFrame || path.resolve(requestedFrame).toLowerCase() === path.resolve(a.localPath).toLowerCase()))
        .sort(compareFrameAssetsByPrecedence)[0]
      if (!frame || !evaluateSceneFrameLtx25Eligibility(frame).allowed) {
        throw new Error('LTX_FRAME_NOT_BOUND: selecione um frame elegível desta cena.')
      }
      boundLtxInput = await bindLtxSceneInputs({ run, rootDir: currentProject.projectFolderPath, scene, sceneId, frame })
      boundLtxImagePath = frame.localPath
    }

    // Persiste o job no SQLite + fila global ANTES de confirmar enfileiramento à interface.
    defaultAiStudioAsyncJobManager.clearRunCancellationFlag(run.id)
    const persistedJob = await defaultAiStudioAsyncJobManager.createOrResumeJob({
      requestId,
      ownerUserId,
      projectId: run.projectId,
      runId: run.id,
      toolName,
      targetRefId: input.referenceId ?? null,
      sceneNumber: input.sceneNumber ?? null,
      initialStageLabel: coexistingWithBatch
        ? `Na fila (${effectivePriority}, lote ativo) — ${targetLabel}`
        : `Na fila (${queue}) — ${targetLabel}`,
    })
    const taskId = persistedJob.jobId
    const queuePriorityNum = effectivePriority === 'manual' ? 10 : effectivePriority === 'batch' ? 100 : 200
    persistentProductionQueueStore.enqueueItem({
      id: taskId,
      queueKind: queue,
      ownerUserId,
      projectId: run.projectId,
      runId: run.id,
      jobId: taskId,
      requestId,
      targetKey,
      priority: queuePriorityNum,
      status: 'queued',
      workflowPreset: input.kind === 'lipsync_video' ? normalizeLtxWorkflowPreset(run.lipsyncWorkflowPreset) : null,
      payload: {
        kind: input.kind,
        referenceId: input.referenceId ?? null,
        sceneNumber: input.sceneNumber ?? null,
        sceneId: input.sceneId ?? null,
        requestNewVersion: Boolean(input.requestNewVersion),
        priority: effectivePriority,
        ...(boundLtxInput ? { ltxInputBinding: boundLtxInput } : {}),
      },
    })

    const settleRunAfterTask = (outcome: 'ok' | 'failed', errCode?: string, errMsg?: string) => {
      // Se um lote automático ainda está em andamento para esta produção, NÃO altera o estado geral
      // nem derruba o lote: ele continua avançando normalmente.
      const batchStillRunning =
        this.referenceBatchService.isBatchRunningInProcess(run.id) ||
        this.sceneFrameBatchService.isBatchRunning(run.id)
      const hasOtherTasks = this.hasActiveOrQueuedTaskForRun(run.id, taskId)
      if (hasOtherTasks || batchStillRunning) {
        this.emitRunUpdated(run.id, ownerUserId, 'generating')
        return
      }
      if (outcome === 'ok') {
        const nextState: AiStudioProductionState =
          input.kind === 'reference_image' ? 'reference_review' : 'quality_review'
        aiStudioRepository.updateRunStatus(run.id, {
          status: 'producing',
          productionState: nextState,
          lastCheckpointStep: `completed_${input.kind}`,
          errorMessage: null,
        })
        this.emitRunUpdated(run.id, ownerUserId, nextState)
      } else {
        const nextState: AiStudioProductionState =
          input.kind === 'reference_image' ? 'reference_review' : 'failed'
        const formattedErr = errCode ? `[${errCode}] ${errMsg || 'Falha na geração'}` : errMsg || 'Falha na geração'
        aiStudioRepository.updateRunStatus(run.id, {
          status: 'recoverable_error',
          productionState: nextState,
          lastCheckpointStep: `failed_${input.kind}`,
          errorMessage: formattedErr,
        })
        this.emitRunUpdated(run.id, ownerUserId, nextState)
      }
    }

    const task: QueuedTask = {
      id: taskId,
      jobId: taskId,
      requestId,
      runId: run.id,
      ownerUserId,
      queue,
      kind: input.kind,
      priority: effectivePriority,
      targetRefId: input.referenceId,
      sceneNumber: input.sceneNumber,
      cancelled: false,
      fn: async () => {
        if (task.cancelled || this.pausedRuns.has(run.id)) {
          persistentProductionQueueStore.updateItem(taskId, {
            status: 'cancelled',
            finishedAt: new Date().toISOString(),
            lastError: 'JOB_CANCELLED_OR_PAUSED',
          })
          await defaultAiStudioAsyncJobManager.failJob({
            jobId: taskId,
            errorCode: 'JOB_CANCELLED_OR_PAUSED',
            errorMessage: 'Execução cancelada ou pausada antes do envio ao provedor.',
          })
          settleRunAfterTask('failed', 'JOB_CANCELLED_OR_PAUSED', 'Execução cancelada ou pausada.')
          return
        }

        persistentProductionQueueStore.updateItem(taskId, {
          status: 'running',
          startedAt: new Date().toISOString(),
        })
        aiStudioRepository.updateRunStatus(run.id, {
          status: 'producing',
          productionState: 'generating',
          lastCheckpointStep: `executing_${input.kind}`,
          errorMessage: null,
        })
        await defaultAiStudioAsyncJobManager.recordCheckpoint({
          jobId: taskId,
          status: 'running',
          checkpoint: `executing_${input.kind}`,
          progressPercent: 5,
          stageLabel: `Aguardando provedor (${effectivePriority}) — ${targetLabel}`,
        })
        this.emitRunUpdated(run.id, ownerUserId, 'generating')

        const maxAttempts = isFlowGenerationKind ? 4 : 2
        let attempt = 0
        const taskStartedAtMs = Date.now()
        let resolvedImagePath = boundLtxImagePath || input.imagePath?.trim() || undefined
        let resolvedAudioPath = boundLtxInput?.audioPath || input.audioPath?.trim() || undefined
        let resolvedAudioDurationSec = boundLtxInput?.audioDurationSec ?? input.audioDurationSec
        let resolvedWorkflowSelection: { preset: LtxOperationalPresetId } | undefined

        if (input.kind === 'lipsync_video' && input.sceneNumber && !boundLtxInput) {
          const freshProj = projectRepository.get(run.projectId)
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
          if (!resolvedAudioPath && freshProj?.projectFolderPath) {
            const audioDir = path.join(path.resolve(freshProj.projectFolderPath), '01_Audio')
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
          resolvedWorkflowSelection = {
            preset: normalizeLtxWorkflowPreset(run.lipsyncWorkflowPreset),
          }
        }
        if (boundLtxInput) resolvedWorkflowSelection = { preset: normalizeLtxWorkflowPreset(run.lipsyncWorkflowPreset) }

        while (attempt < maxAttempts) {
          attempt += 1
          persistentProductionQueueStore.updateItem(taskId, { attempts: attempt })

          // Adquire slot no governador global Flow com prioridade (ex.: `manual` > `batch`, com exclusão mútua por alvo).
          let governorLease: FlowDispatchLease | null = null
          if (isFlowGenerationKind && !input.mockMode) {
            try {
              governorLease = await this.flowGovernor.acquire({
                runId: run.id,
                kind: input.kind === 'broll_video' ? 'video' : 'image',
                priority: effectivePriority,
                targetKey,
                label: targetLabel,
                signal: {
                  get aborted() {
                    return task.cancelled
                  },
                },
              })
            } catch (abortErr) {
              if (abortErr instanceof FlowDispatchAbortedError) {
                persistentProductionQueueStore.updateItem(taskId, {
                  status: 'cancelled',
                  finishedAt: new Date().toISOString(),
                })
                return
              }
              throw abortErr
            }
          }

          let res: Awaited<ReturnType<AtlasToolsExecutor['execute']>>
          try {
            res = await this.executor.execute(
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
                   sceneId: boundLtxInput?.sceneId ?? input.sceneId,
                  prompt: resolvedRefPrompt,
                  ...(lipsyncDispatchPrompt ? { promptProvenance: ltxPromptProvenance(lipsyncDispatchPrompt) } : {}),
                  ...(resolvedPertinentRefIds.length > 0
                    ? { pertinentRefIds: resolvedPertinentRefIds }
                    : {}),
                  ...(resolvedSceneCategoryAttr ? { sceneCategory: resolvedSceneCategoryAttr } : {}),
                  ...(resolvedSceneParticipants?.length
                    ? { participants: resolvedSceneParticipants }
                    : {}),
                  ...(resolvedSceneInstruments?.length
                    ? { instruments: resolvedSceneInstruments }
                    : {}),
                  aspectRatio: resolvedAspectRatio,
                  imageModel:
                    input.kind === 'broll_video'
                      ? undefined
                      : resolvedFlowModelId || undefined,
                  videoModel:
                    input.kind === 'broll_video'
                      ? resolvedFlowModelId || undefined
                      : undefined,
                  requireProviderQuotedCost: false,
                  expectedFreeOnly: run.productionConfig?.flowModality === 'free_only',
                  ...(input.videoCreditBudget ? { videoCreditBudget: { ...input.videoCreditBudget, id: requestId } } : {}),
                  durationSec: input.durationSec,
                  downloadQuality:
                    input.downloadQuality ?? run.productionConfig?.flowDownloadQuality ?? 'original',
                  authorizePaidUpscale:
                    input.authorizePaidUpscale !== undefined
                      ? input.authorizePaidUpscale
                      : (input.downloadQuality ?? run.productionConfig?.flowDownloadQuality ?? 'original') !== 'original',
                  initialFramePath: input.initialFramePath,
                  imagePath: resolvedImagePath,
                  audioPath: resolvedAudioPath,
                  audioDurationSec: resolvedAudioDurationSec,
                   ...(boundLtxInput ? { ltxInputBinding: boundLtxInput, requestedLtxPrompt: input.prompt } : {}),
                  ...(resolvedWorkflowSelection ? { workflowSelection: resolvedWorkflowSelection } : {}),
                  allowPilotQcDelegation: input.allowPilotQcDelegation ?? false,
                  ...(input.editExistingVersion === true ? { editExistingVersion: true } : {}),
                  ...(input.revisionReason?.trim() ? { revisionReason: input.revisionReason.trim() } : {}),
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
          } catch (execErr) {
            const errMsg = execErr instanceof Error ? execErr.message : String(execErr)
            governorLease?.release({ ok: false, category: classifyFlowError({ message: errMsg }).category })
            logger.error('ai_studio.generation.unhandled_exception', {
              runId: run.id,
              taskId,
              requestId,
              toolName,
              referenceId: input.referenceId ?? null,
              error: errMsg,
            })
            persistentProductionQueueStore.updateItem(taskId, {
              status: 'failed',
              lastError: errMsg,
              finishedAt: new Date().toISOString(),
            })
            const curJob = defaultAiStudioAsyncJobManager.getJob(taskId)
            if (curJob && curJob.status !== 'failed' && curJob.status !== 'completed') {
              await defaultAiStudioAsyncJobManager.failJob({
                jobId: taskId,
                errorCode: 'GENERATION_EXECUTION_EXCEPTION',
                errorMessage: errMsg,
              })
            }
            settleRunAfterTask('failed', 'GENERATION_EXECUTION_EXCEPTION', errMsg)
            this.emitJobUpdated(run.id, taskId, 'failed', errMsg)
            return
          }

          if (res.status === 'ok' || res.status === 'accepted') {
            governorLease?.release({ ok: true })
            const mediaCheck = input.mockMode
              ? { ok: true as const }
              : res.status === 'accepted'
                ? {
                  ok: false as const,
                  code: 'REAL_GENERATION_NOT_EXECUTED',
                  message: 'O provedor apenas aceitou/reservou o pedido; nenhuma mídia real foi gerada e importada.',
                }
                : this.verifyGeneratedMediaForTask(run.id, ownerUserId, input, taskStartedAtMs)
            if (!mediaCheck.ok) {
              logger.error('ai_studio.generation.media_missing', {
                runId: run.id,
                taskId,
                requestId,
                toolName,
                status: res.status,
                errorCode: mediaCheck.code,
              })
              persistentProductionQueueStore.updateItem(taskId, {
                status: 'failed',
                lastError: `[${mediaCheck.code}] ${mediaCheck.message}`,
                finishedAt: new Date().toISOString(),
              })
              const curJobMissing = defaultAiStudioAsyncJobManager.getJob(taskId)
              if (curJobMissing && curJobMissing.status !== 'failed' && curJobMissing.status !== 'completed') {
                await defaultAiStudioAsyncJobManager.failJob({
                  jobId: taskId,
                  errorCode: mediaCheck.code,
                  errorMessage: mediaCheck.message,
                  providerJobId: res.jobId ?? curJobMissing.providerJobId,
                })
              }
              settleRunAfterTask('failed', mediaCheck.code, mediaCheck.message)
              this.emitJobUpdated(run.id, taskId, 'failed', `[${mediaCheck.code}] ${mediaCheck.message}`)
              return
            }
            const curJob = defaultAiStudioAsyncJobManager.getJob(taskId)
            if (curJob && curJob.status !== 'completed') {
              await defaultAiStudioAsyncJobManager.completeJob({
                jobId: taskId,
                providerJobId: res.jobId ?? curJob.providerJobId,
                result: (res.data as Record<string, unknown>) ?? { status: res.status },
              })
            }
            persistentProductionQueueStore.updateItem(taskId, {
              status: 'completed',
              lastError: null,
              finishedAt: new Date().toISOString(),
              result: { providerJobId: res.jobId ?? null, confirmedCredits: res.cost?.confirmedCredits ?? null },
            })
            logger.info('ai_studio.generation.completed', {
              runId: run.id,
              taskId,
              requestId,
              providerJobId: res.jobId ?? null,
              referenceId: input.referenceId ?? null,
              confirmedCredits: res.cost?.confirmedCredits ?? null,
            })
            settleRunAfterTask('ok')
            this.emitJobUpdated(run.id, taskId, 'completed', `Concluído: ${targetLabel}`)
            return
          }

          const errCode = res.error?.code ?? 'GENERATION_FAILED'
          const errMsg = res.error?.message || 'Falha na geração'
          const errCls = classifyFlowError({ code: errCode, message: errMsg })
          governorLease?.release({ ok: false, category: errCls.category })
          const canRetry =
            !errCls.permanent &&
            (res.status === 'retryable_error' || errCls.infrastructure) &&
            attempt < maxAttempts
          if (!canRetry) {
            logger.error('ai_studio.generation.failed', {
              runId: run.id,
              taskId,
              requestId,
              toolName,
              referenceId: input.referenceId ?? null,
              status: res.status,
              errorCode: errCode,
              errorMessage: errMsg,
              category: errCls.category,
            })
            persistentProductionQueueStore.updateItem(taskId, {
              status: 'failed',
              lastError: `[${errCode}] ${errMsg}`,
              finishedAt: new Date().toISOString(),
            })
            const curJob = defaultAiStudioAsyncJobManager.getJob(taskId)
            if (curJob && curJob.status !== 'failed' && curJob.status !== 'completed') {
              await defaultAiStudioAsyncJobManager.failJob({
                jobId: taskId,
                errorCode: errCode,
                errorMessage: errMsg,
                providerJobId: res.jobId ?? curJob.providerJobId,
              })
            }
            settleRunAfterTask('failed', errCode, errMsg)
            this.emitJobUpdated(run.id, taskId, 'failed', `[${errCode}] ${errMsg}`)
            return
          }
          const retryWaitMs = process.env.VITEST === 'true'
            ? Math.min(80, computeFlowRetryDelayMs(errCls.category, attempt) / 200)
            : computeFlowRetryDelayMs(errCls.category, attempt)
          persistentProductionQueueStore.updateItem(taskId, {
            status: 'waiting_retry',
            nextAttemptAt: new Date(Date.now() + retryWaitMs).toISOString(),
            lastError: `[${errCode}] ${errMsg}`,
          })
          await defaultAiStudioAsyncJobManager.recordCheckpoint({
            jobId: taskId,
            status: 'running',
            checkpoint: `retry_${errCls.category}`,
            progressPercent: 10,
            stageLabel: `${errCls.userLabel} — nova tentativa (${attempt + 1}/${maxAttempts})`,
          })
          await new Promise((r) => setTimeout(r, Math.max(5, Math.round(retryWaitMs))))
        }
      },
    }

    // Prioridade na fila: pedidos manuais entram à frente de tarefas batch/background.
    if (effectivePriority === 'manual') {
      const insertAt = this.queues[queue].findIndex((t) => t.priority !== 'manual')
      if (insertAt === -1) this.queues[queue].push(task)
      else this.queues[queue].splice(insertAt, 0, task)
    } else {
      this.queues[queue].push(task)
    }
    this.emitRunUpdated(run.id, ownerUserId, 'generating')
    void this.drainQueue(queue)
    return {
      queuedTaskId: taskId,
      requestId,
      queue,
      attachedToExisting: false,
      status: input.requestNewVersion ? 'scheduled_new_version' : 'queued',
      priority: effectivePriority,
      coexistingWithBatch,
      message: input.requestNewVersion
        ? `Nova versão agendada para "${targetLabel}" sem sobrescrever a versão ativa.`
        : coexistingWithBatch
          ? `"${targetLabel}" enfileirado com prioridade ${effectivePriority} — o lote automático continua em execução.`
          : `"${targetLabel}" enfileirado para geração.`,
    }
  }

  /**
   * Enfileira um lote multi-cena LTX-2.5 dentro da MESMA sessão de GPU (sem reinstalar ou baixar
   * modelos entre cenas). Garante desligamento e exclusão do Pod temporário ao concluir.
   */
  private resolveFinalizationMode(run: AiStudioRun): AiStudioFinalizationMode {
    const explicit = run.productionConfig?.finalizationMode
    if (explicit === 'auto_export' || explicit === 'review_before_export') {
      return explicit
    }
    return run.autonomyLevel === 'autonomous_bounded' ? 'auto_export' : 'review_before_export'
  }

  private emitProductionNotification(event: Omit<AiStudioProductionNotificationEvent, 'createdAtIso'>): void {
    const payload: AiStudioProductionNotificationEvent = {
      ...event,
      createdAtIso: new Date().toISOString(),
    }
    try {
      this.callbacks.onProductionNotification?.(payload)
    } catch {
      /* ignore */
    }
  }

  private computeRealNextStepAndTasks(params: {
    run: AiStudioRun
    hasTrack: boolean
    conceptsCount: number
    hasVisualBible: boolean
    refsApproved: number
    refsTotal: number
    scenesCount: number
    framesDone: number
    framesTotal: number
    brollDone: number
    brollTotal: number
    performancesDone: number
    performancesTotal: number
    hasEditorProject: boolean
    exportStatus: 'none' | 'preview_only' | 'final_ready'
    activeCount: number
  }): {
    tasksCompletedCount: number
    tasksPendingCount: number
    tasksInProgressCount: number
    nextStepLabel: string
  } {
    const {
      run,
      hasTrack,
      conceptsCount,
      hasVisualBible,
      refsApproved,
      refsTotal,
      scenesCount,
      framesDone,
      framesTotal,
      brollDone,
      brollTotal,
      performancesDone,
      performancesTotal,
      hasEditorProject,
      exportStatus,
      activeCount,
    } = params
    const finalizationMode = this.resolveFinalizationMode(run)
    const hasApprovedConcept = Boolean(run.approvedConceptId)
    const hasMusicAnalysis =
      hasTrack &&
      (run.lastCheckpointStep === 'music_analysis_completed' ||
        run.lastCheckpointStep === 'music_analysis_ok_concepts_failed' ||
        run.lastCheckpointStep === 'concepts_incomplete' ||
        run.lastCheckpointStep === 'generating_research' ||
        run.lastCheckpointStep === 'generating_concepts' ||
        run.lastCheckpointStep === 'ai_still_processing' ||
        run.lastCheckpointStep === 'recovering_concepts' ||
        run.lastCheckpointStep === 'retrying_concepts' ||
        run.lastCheckpointStep === 'auditing_originality' ||
        conceptsCount > 0 ||
        hasApprovedConcept ||
        scenesCount > 0)
    const refsDone = refsTotal > 0 ? refsApproved : 0
    const isFinalized = run.productionState === 'exported' || exportStatus === 'final_ready'
    const milestonesDone =
      (hasMusicAnalysis ? 1 : 0) +
      (conceptsCount > 0 ? 1 : 0) +
      (hasApprovedConcept ? 1 : 0) +
      (hasVisualBible ? 1 : 0) +
      (scenesCount > 0 ? 1 : 0) +
      (hasEditorProject ? 1 : 0) +
      (isFinalized ? 1 : 0)
    const milestonesTotal = 7

    const tasksCompletedCount = milestonesDone + refsDone + framesDone + brollDone + performancesDone
    const tasksTotalCount = milestonesTotal + refsTotal + framesTotal + brollTotal + performancesTotal
    const tasksPendingCount = isFinalized ? 0 : Math.max(0, tasksTotalCount - tasksCompletedCount)
    const tasksInProgressCount = isFinalized ? 0 : Math.max(0, activeCount)

    let nextStepLabel = 'Importar áudio e iniciar análise musical'
    if (
      run.productionState === 'exported' &&
      run.lastCheckpointStep === 'manually_finalized' &&
      exportStatus !== 'final_ready'
    ) {
      nextStepLabel = 'Projeto finalizado (100%)'
    } else if (exportStatus === 'final_ready' || run.productionState === 'exported') {
      nextStepLabel = 'Videoclipe exportado e disponível para revisão ou nova exportação'
    } else if (run.lastCheckpointStep === 'budget_limit_reached') {
      nextStepLabel = 'Orçamento autorizado atingido — revise o limite para continuar'
    } else if (run.productionState === 'paused') {
      nextStepLabel = 'Produção pausada — retome quando desejar'
    } else if (!hasTrack) {
      nextStepLabel = 'Vincular faixa de áudio master'
    } else if (conceptsCount === 0 && !hasApprovedConcept) {
      nextStepLabel = hasMusicAnalysis ? 'Gerar propostas criativas' : 'Analisar música, letra e gerar propostas criativas'
    } else if (!hasApprovedConcept) {
      nextStepLabel = 'Escolher proposta de conceito criativo'
    } else if (!hasVisualBible || refsTotal === 0) {
      nextStepLabel = 'Gerar Bíblia Visual e planejar referências'
    } else if (refsApproved < refsTotal) {
      nextStepLabel = `Gerar e aprovar referências visuais (${refsApproved}/${refsTotal})`
    } else if (scenesCount === 0) {
      nextStepLabel = 'Planejar storyboard completo e prompts de cena'
    } else if (framesDone < framesTotal) {
      nextStepLabel = `Gerar e validar frames das cenas (${framesDone}/${framesTotal})`
    } else if (performancesDone < performancesTotal) {
      nextStepLabel = `Renderizar performances no ComfyUI (${performancesDone}/${performancesTotal})`
    } else if (brollDone < brollTotal) {
      nextStepLabel = `Finalizar vídeos B-roll no Flow (${brollDone}/${brollTotal})`
    } else if (!hasEditorProject) {
      nextStepLabel = 'Montar timeline completa no Editor'
    } else if (finalizationMode === 'review_before_export') {
      nextStepLabel = 'Revisar montagem no Editor e exportar quando desejar'
    } else {
      nextStepLabel = 'Exportar e verificar videoclipe final (MP4)'
    }

    return {
      tasksCompletedCount,
      tasksPendingCount,
      tasksInProgressCount,
      nextStepLabel,
    }
  }

  /**
   * Calcula a estimativa real de custos pagos (RunPod GPU + créditos Flow quando aplicável)
   * e o saldo restante dentro do orçamento aprovado para esta produção. Sem iniciar gastos.
   */
  async getProductionCostEstimate(
    runId: string,
    ownerUserId: string,
  ): Promise<AiStudioProductionCostEstimate> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const workflowPreset = normalizeLtxWorkflowPreset(run.lipsyncWorkflowPreset)
    const versionSpec = getLtxVersionSpec(workflowPreset)
    const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
    const hasApprovedAsset = (sceneNumber: number, role: string) =>
      assets.some(
        (a) =>
          a.sceneNumber === sceneNumber &&
          a.assetRole === role &&
          a.approvalStatus === 'approved' &&
          fs.existsSync(a.localPath),
      )

    const perfScenes = scenes.filter((s) => s.sceneKind !== 'broll')
    const brollScenes = scenes.filter((s) => s.sceneKind === 'broll')
    const performanceScenesDone = perfScenes.filter((s) => hasApprovedAsset(s.sceneNumber, 'lipsync_video')).length
    const performanceScenesPending = Math.max(0, perfScenes.length - performanceScenesDone)
    const brollScenesPending = brollScenes.filter((s) => !hasApprovedAsset(s.sceneNumber, 'broll_video')).length
    const framesPending = scenes.filter((s) => !hasApprovedAsset(s.sceneNumber, 'frame_image')).length

    let estimatedGpuMinutes =
      performanceScenesPending > 0
        ? versionSpec.estimatedProvisioningMinutes +
          performanceScenesPending * versionSpec.estimatedRenderMinutesPerScene
        : 0
    let estimatedRunpodUsd: number | null = null
    let gpuLabel: string | null = run.productionConfig?.preferredGpuId ?? null
    let gpuCostPerHr: number | null = null
    let assumptions = `${versionSpec.shortLabel}: estimativa baseada em ${performanceScenesPending} cena(s) de performance pendente(s).`

    if (performanceScenesPending > 0) {
      try {
        const plan = await this.preparePerformanceBatchPlan(run.id, ownerUserId)
        estimatedGpuMinutes = plan.estimate.estimatedGpuMinutes
        assumptions = plan.estimate.assumptions
        if (plan.estimate.gpu?.selected) {
          gpuLabel = plan.estimate.gpu.selected.gpuId
          gpuCostPerHr = plan.estimate.gpu.selected.costPerHr
          estimatedRunpodUsd = plan.estimate.gpu.estimatedCostUsd
        }
      } catch {
        /* fallback de estimativa sem bloquear quando frames ou pasta ainda estão em preparo */
      }
      if (estimatedRunpodUsd === null && estimatedGpuMinutes > 0) {
        // Referência conservadora apenas para exibição transparente quando cotação ao vivo não está acessível (ex.: ambiente de teste)
        const fallbackRate = 0.79
        gpuCostPerHr = gpuCostPerHr ?? fallbackRate
        estimatedRunpodUsd = Number(((estimatedGpuMinutes / 60) * fallbackRate).toFixed(2))
      }
    } else {
      estimatedRunpodUsd = 0
    }

    const cachedCaps = this.getCachedFlowAccountCapabilities()
    const sceneImgModelId = resolveRunSceneImageModel(run, DEFAULT_AI_STUDIO_IMAGE_MODEL)
    const brollVidModelId = resolveRunBrollModel(run)
    const imgModelOpt = cachedCaps ? matchFlowModelOption(sceneImgModelId, cachedCaps.imageModels) : null
    const vidModelOpt = cachedCaps ? matchFlowModelOption(brollVidModelId, cachedCaps.videoModels) : null
    const imgUnitCredits =
      imgModelOpt?.pricingStatus === 'confirmed_paid'
        ? Math.max(0, Number(imgModelOpt.confirmedCredits ?? 0))
        : 0
    const vidUnitCredits =
      vidModelOpt?.pricingStatus === 'confirmed_paid'
        ? Math.max(0, Number(vidModelOpt.confirmedCredits ?? 0))
        : 0
    const estimatedFlowCredits = framesPending * imgUnitCredits + brollScenesPending * vidUnitCredits

    const consumption = aiStudioRepository.getRunConsumptionSummary(run.id)
    const authorization = run.productionConfig?.paidBudgetAuthorization ?? null

    const consumedRunpodUsd = Number(consumption.runpodUsdConsumed.toFixed(4))
    const reservedRunpodUsd = Number(consumption.runpodUsdReserved.toFixed(4))
    const consumedFlowCredits = consumption.flowCreditsConsumed
    const reservedFlowCredits = consumption.flowCreditsReserved

    const remainingRunpodUsd =
      authorization?.authorized && authorization.approvedMaxRunpodUsd != null
        ? Number(Math.max(0, authorization.approvedMaxRunpodUsd - consumedRunpodUsd - reservedRunpodUsd).toFixed(4))
        : null
    const remainingFlowCredits =
      authorization?.authorized && authorization.approvedMaxFlowCredits != null
        ? Math.max(0, authorization.approvedMaxFlowCredits - consumedFlowCredits - reservedFlowCredits)
        : null

    // Telemetria de custos é informativa por padrão (sem plano obrigatório), mas quando o usuário
    // autoriza explicitamente um teto em USD (`approvedMaxRunpodUsd`), o limite é respeitado de verdade (INC-GPU-01 L8-B).
    const explicitRunpodCapUsd =
      authorization?.authorized === true &&
      typeof authorization.approvedMaxRunpodUsd === 'number' &&
      Number.isFinite(authorization.approvedMaxRunpodUsd) &&
      authorization.approvedMaxRunpodUsd > 0
        ? authorization.approvedMaxRunpodUsd
        : null
    const tempPodCost = defaultRunpodTempPodRegistry.sumEstimatedUsdByRunId(run.id)
    const effectiveRunpodSpentUsd = Math.max(consumedRunpodUsd + reservedRunpodUsd, tempPodCost.totalEstimatedUsd)
    const budgetLimitReached =
      explicitRunpodCapUsd != null ? effectiveRunpodSpentUsd >= explicitRunpodCapUsd - 0.0001 : false
    const requiresBudgetAuthorization = false

    return {
      runId: run.id,
      workflowPreset,
      performanceScenesPending,
      performanceScenesDone,
      brollScenesPending,
      framesPending,
      estimatedRunpodUsd,
      estimatedGpuMinutes,
      gpuLabel,
      gpuCostPerHr,
      estimatedFlowCredits,
      flowImagePricingStatus: imgModelOpt?.pricingStatus ?? 'unverified',
      flowVideoPricingStatus: vidModelOpt?.pricingStatus ?? 'unverified',
      consumedRunpodUsd,
      reservedRunpodUsd,
      consumedFlowCredits,
      reservedFlowCredits,
      authorization,
      remainingRunpodUsd,
      remainingFlowCredits,
      requiresBudgetAuthorization,
      budgetLimitReached,
      assumptions,
    }
  }

  /**
   * Autoriza um orçamento contínuo único para a produção (sem exigir confirmação cena a cena).
   * A execução autônoma respeita estritamente o limite aprovado e para caso ele seja atingido.
   */
  async authorizeProductionBudget(
    runId: string,
    ownerUserId: string,
    input: {
      approvedMaxRunpodUsd?: number | null
      approvedMaxFlowCredits?: number | null
      note?: string
    },
  ): Promise<{ authorization: AiStudioPaidBudgetAuthorization; snapshot: AiStudioIpcWorkspaceSnapshot }> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const estimate = await this.getProductionCostEstimate(run.id, ownerUserId)
    const approvedMaxRunpodUsd =
      input.approvedMaxRunpodUsd !== undefined
        ? input.approvedMaxRunpodUsd
        : estimate.estimatedRunpodUsd != null
          ? Number((estimate.consumedRunpodUsd + estimate.estimatedRunpodUsd * 1.25).toFixed(2))
          : null
    const approvedMaxFlowCredits =
      input.approvedMaxFlowCredits !== undefined
        ? input.approvedMaxFlowCredits
        : estimate.estimatedFlowCredits > 0
          ? estimate.consumedFlowCredits + estimate.estimatedFlowCredits
          : 0

    const authorization: AiStudioPaidBudgetAuthorization = {
      authorized: true,
      authorizedAtIso: new Date().toISOString(),
      approvedMaxRunpodUsd,
      approvedMaxFlowCredits,
      estimatedRunpodUsd: estimate.estimatedRunpodUsd,
      estimatedFlowCredits: estimate.estimatedFlowCredits,
      gpuLabel: estimate.gpuLabel,
      allowContinuousExecution: true,
      note: input.note?.trim() || 'Orçamento autorizado para execução contínua desta produção.',
    }

    const nextConfig = {
      ...(run.productionConfig ?? {}),
      paidBudgetAuthorization: authorization,
    }
    const wasPausedForBudget =
      run.lastCheckpointStep === 'budget_limit_reached' ||
      run.lastCheckpointStep === 'awaiting_gpu_authorization'
    if (wasPausedForBudget) {
      this.pausedRuns.delete(run.id)
    }
    aiStudioRepository.updateRunStatus(run.id, {
      productionConfig: nextConfig,
      ...(wasPausedForBudget
        ? {
            productionState: 'generating',
            lastCheckpointStep: 'budget_authorized',
            errorMessage: null,
          }
        : {}),
    })
    aiStudioRepository.recordDecisionEvent({
      ownerUserId,
      projectId: run.projectId,
      runId: run.id,
      targetKind: 'approval',
      targetId: run.id,
      decision: 'approved',
      reason: authorization.note || 'Orçamento contínuo autorizado pelo usuário.',
      diff: {
        approvedMaxRunpodUsd,
        approvedMaxFlowCredits,
        estimatedRunpodUsd: estimate.estimatedRunpodUsd,
        estimatedFlowCredits: estimate.estimatedFlowCredits,
      },
      actor: 'user',
    })
    this.emitRunUpdated(run.id, ownerUserId)
    if (run.autonomyLevel === 'autonomous_bounded' && !this.pausedRuns.has(run.id)) {
      this.scheduleAutonomousAdvance(run.id, ownerUserId, 'budget_authorized')
    }
    return {
      authorization,
      snapshot: this.getWorkspaceSnapshot(run.id, ownerUserId),
    }
  }

  /**
   * Sem trava obrigatória quando `approvedMaxRunpodUsd` não foi definido (simplificação), mas
   * aplica estritamente o teto financeiro quando o usuário configurou um limite explícito em USD (T35 / INC-GPU-01 L8-B).
   */
  private assertWithinAuthorizedRunpodBudget(
    run: AiStudioRun,
    ownerUserId: string,
    estimatedAdditionalUsd: number | null | undefined,
  ): void {
    const auth = run.productionConfig?.paidBudgetAuthorization
    if (
      !auth?.authorized ||
      typeof auth.approvedMaxRunpodUsd !== 'number' ||
      !Number.isFinite(auth.approvedMaxRunpodUsd) ||
      auth.approvedMaxRunpodUsd <= 0
    ) {
      return
    }
    const consumption = aiStudioRepository.getRunConsumptionSummary(run.id)
    const tempPodCost = defaultRunpodTempPodRegistry.sumEstimatedUsdByRunId(run.id)
    const alreadyCommittedUsd = Math.max(
      consumption.runpodUsdConsumed + consumption.runpodUsdReserved,
      tempPodCost.totalEstimatedUsd,
    )
    const additionalUsd =
      typeof estimatedAdditionalUsd === 'number' && Number.isFinite(estimatedAdditionalUsd) && estimatedAdditionalUsd > 0
        ? estimatedAdditionalUsd
        : 0
    if (alreadyCommittedUsd + additionalUsd > auth.approvedMaxRunpodUsd + 0.0001) {
      throw new Error(
        `BUDGET_LIMIT_REACHED: custo RunPod estimado/acumulado (US$ ${(alreadyCommittedUsd + additionalUsd).toFixed(2)}) excede o teto explicitamente autorizado para esta produção (US$ ${auth.approvedMaxRunpodUsd.toFixed(2)}).`,
      )
    }
  }

  async enqueueLipsyncBatch(
    runId: string,
    ownerUserId: string,
    input: {
      authorizationId?: string
      sceneNumbers: number[]
      allowTemporaryPodCreation?: boolean
      /** Link do ComfyUI do usuário; omitido usa a escolha salva (Automático na RunPod ou "Meu ComfyUI"). */
      comfyBaseUrl?: string
      temporaryPodGpuAllowlist?: string[]
      terminateTemporaryPodOnFinish?: boolean
      useNetworkVolume?: boolean
      networkVolumeId?: string
      dataCenterIds?: string[]
      /** Versão LTX explícita; quando omitida usa `run.lipsyncWorkflowPreset` (padrão `ltx-2.3-hq-a`, sem fallback silencioso). */
      workflowPreset?: LtxOperationalPresetId
      /** Limite configurável de gerações simultâneas no ComfyUI nesta produção (padrão 3). */
      maxConcurrency?: number
      /** Prioridade na fila global multiprojeto ComfyUI (menor número = maior prioridade; padrão 100). */
      priority?: number
      /** Registro explícito da confirmação de custo de GPU paga. */
      confirmPaidGpuCost?: boolean
      estimatedGpuMinutes?: number | null
      estimatedCostUsd?: number | null
      gpuLabel?: string | null
    },
  ): Promise<{
    queuedTaskId: string
    batchRequestId: string
    sceneCount: number
    queue: ProviderQueueKind
    workflowPreset: LtxOperationalPresetId
    /** Cenas geradas ao mesmo tempo neste lote (1 com o link do usuário, padrão 3 na RunPod). */
    maxConcurrency: number
  }> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project) throw new Error('Projeto não encontrado.')
    aiStudioRepository.ensureRunExecutionLedgerAnchor({
      ownerUserId,
      projectId: run.projectId,
      runId: run.id,
    })

    const uniqueNums = [...new Set(input.sceneNumbers.filter((n) => Number.isInteger(n) && n > 0))]
    if (uniqueNums.length === 0) {
      throw new Error('Selecione ao menos uma cena vocal para processamento na mesma GPU.')
    }

    try {
      this.reconcileMisclassifiedBrollScenes(run, ownerUserId)
    } catch {
      /* best-effort storyboard integrity reconciliation */
    }
    const allScenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    const allAssets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
    const rootDir = project.projectFolderPath
    const track = getRunMasterTrack(run)
    const batchRequestId = `ui-lipsync-batch-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`
    const workflowPreset = normalizeLtxWorkflowPreset(run.lipsyncWorkflowPreset)
    if (input.workflowPreset && normalizeLtxWorkflowPreset(input.workflowPreset) !== workflowPreset) {
      throw new Error('LTX_PRESET_MISMATCH: o preset do lote difere do preset vinculado à produção.')
    }
    const batchScenes = []
    for (const sceneNumber of uniqueNums) {
      const scene = allScenes.find((s) => s.sceneNumber === sceneNumber)
      if (!scene || scene.sceneKind === 'broll') throw new Error(`Cena de performance #${sceneNumber} não encontrada no storyboard.`)
      const sceneId = String(scene.attributes?.sceneId || `S${String(sceneNumber).padStart(2, '0')}`)
      const latestFrame = allAssets
        .filter((a) => a.sceneNumber === sceneNumber && a.assetRole === 'frame_image' && fs.existsSync(a.localPath))
        .sort(compareFrameAssetsByPrecedence)[0]
      if (!latestFrame) {
        throw new Error(`Cena ${sceneId} (#${sceneNumber}) não possui frame inicial em disco.`)
      }
      const ltxEligibility = evaluateSceneFrameLtx25Eligibility(latestFrame)
      if (!ltxEligibility.allowed) {
        throw new Error(
          `${ltxEligibility.code ?? 'SCENE_FRAME_REJECTED_FOR_LTX25'}: Cena ${sceneId} (#${sceneNumber}) bloqueada para LTX-2.3 — ${ltxEligibility.reason}`,
        )
      }
      if (!rootDir || !track) throw new Error('LTX_MASTER_NOT_BOUND: produção ou faixa master sem vínculo válido.')
      const binding = await bindLtxSceneInputs({ run, rootDir, scene, sceneId, frame: latestFrame })
      const dispatchPrompt = resolveLtxDispatchPrompt({
        scene,
        workflowPreset,
        captions: track.captions,
        cuts: track.cuts,
      })
      batchScenes.push({
        requestId: `${batchRequestId}-${sceneId}`,
        sceneNumber,
        sceneId,
        prompt: dispatchPrompt.prompt,
        promptProvenance: ltxPromptProvenance(dispatchPrompt),
        imagePath: latestFrame.localPath,
        audioPath: binding.audioPath,
        audioDurationSec: binding.audioDurationSec,
        ltxInputBinding: binding,
        qc: {
          editStartSec: scene.editStartSec,
          editEndSec: scene.editEndSec,
          genStartSec: scene.genStartSec,
          genEndSec: scene.genEndSec,
          syncOffsetSec: scene.syncOffsetSec,
          framesOutputDir: path.join(
            project.projectFolderPath ? path.resolve(project.projectFolderPath) : os.tmpdir(),
            '10_Controle',
            'performance_qc',
          ),
          sceneKind: scene.requiresLipSync === false ? ('instrumental' as const) : ('vocal' as const),
          referenceImagePaths: [latestFrame.localPath],
        },
      })
    }

    // "Meu ComfyUI": com um link escolhido pelo usuário as cenas vão direto para ele — nenhum Pod é contratado.
    const comfyTargetConfig = sqliteComfyStore.getConfig()
    const ownComfyUrl = input.comfyBaseUrl?.trim() || resolveAiStudioOwnComfyUrl(comfyTargetConfig)
    if (!ownComfyUrl && comfyTargetConfig.aiStudioComfyMode === 'own_url') {
      // Nunca cai em silêncio para uma GPU paga quando o usuário escolheu o próprio ComfyUI.
      throw new Error(
        'COMFY_URL_MISSING: "Meu ComfyUI" está escolhido, mas nenhum link foi salvo. Cole o link do ComfyUI ou volte para Automático (RunPod).',
      )
    }
    const allowTemporaryPodCreation = !ownComfyUrl && input.allowTemporaryPodCreation === true
    // Com o link do usuário (túnel localtunnel/ngrok, ComfyUI próprio), 1 cena por vez: 3 cenas enviando imagem,
    // áudio e consultas ao mesmo tempo sobrecarregam o túnel e geram 502 em série. A RunPod segue com o padrão (3).
    const maxConcurrency = ownComfyUrl
      ? OWN_COMFY_URL_SCENE_CONCURRENCY
      : clampComfySceneConcurrency(input.maxConcurrency ?? DEFAULT_COMFY_SCENE_CONCURRENCY)
    if (allowTemporaryPodCreation) {
      this.assertWithinAuthorizedRunpodBudget(run, ownerUserId, input.estimatedCostUsd)
    }

    // Preserva o preset LTX da produção (congelado no item da fila; sem fallback silencioso entre versões).
    const queuedItem = this.comfyCoordinator.enqueueProjectBatch({
      batchRequestId,
      ownerUserId,
      projectId: run.projectId,
      runId: run.id,
      projectName: project.name,
      workflowPreset,
      gpuAllowlist: input.temporaryPodGpuAllowlist,
      useNetworkVolume:
        input.useNetworkVolume !== undefined
          ? Boolean(input.useNetworkVolume)
          : run.productionConfig?.useNetworkVolume !== undefined
            ? Boolean(run.productionConfig.useNetworkVolume)
            : sqliteComfyStore.getConfig().runpodUseNetworkVolume === true,
      networkVolumeId: input.networkVolumeId,
      dataCenterIds: input.dataCenterIds,
      allowTemporaryPodCreation,
      comfyBaseUrl: ownComfyUrl,
      terminateTemporaryPodOnFinish: input.terminateTemporaryPodOnFinish !== false,
      authorization: {
        authorizationId: input.authorizationId ?? null,
        confirmedPaidGpuCost: allowTemporaryPodCreation ? true : Boolean(input.confirmPaidGpuCost),
        confirmedAtIso: new Date().toISOString(),
        estimatedGpuMinutes: input.estimatedGpuMinutes ?? null,
        estimatedCostUsd: input.estimatedCostUsd ?? null,
        maxRunpodBudgetUsd:
          run.productionConfig?.paidBudgetAuthorization?.authorized === true &&
          typeof run.productionConfig.paidBudgetAuthorization.approvedMaxRunpodUsd === 'number' &&
          Number.isFinite(run.productionConfig.paidBudgetAuthorization.approvedMaxRunpodUsd) &&
          run.productionConfig.paidBudgetAuthorization.approvedMaxRunpodUsd > 0
            ? run.productionConfig.paidBudgetAuthorization.approvedMaxRunpodUsd
            : null,
        gpuLabel: input.gpuLabel ?? null,
      },
      autonomousApproval: run.autonomyLevel === 'autonomous_bounded',
      maxQcRegenerationsPerScene: 1,
      maxConcurrency,
      priority: input.priority,
      scenes: batchScenes,
    })
    this.emitJobUpdated(
      run.id,
      queuedItem.id,
      queuedItem.status === 'completed' ? 'completed' : 'queued',
      queuedItem.status === 'completed'
        ? `Todas as ${batchScenes.length} cenas selecionadas já possuem vídeo final salvo no Atlas.`
        : `Lote de ${queuedItem.payload.scenes.length} cenas na fila global ComfyUI (${workflowPreset.toUpperCase()} · máx. ${maxConcurrency} simultânea${maxConcurrency === 1 ? '' : 's'})`,
    )
    return {
      queuedTaskId: queuedItem.id,
      batchRequestId: queuedItem.payload.batchRequestId || batchRequestId,
      sceneCount: queuedItem.status === 'completed' ? 0 : queuedItem.payload.scenes.length,
      queue: 'comfy_lipsync',
      workflowPreset,
      maxConcurrency,
    }
  }

  /**
   * Prepara "Gerar todas as performances" SEM custo: identifica as cenas vocais e instrumentais pendentes
   * (sem vídeo aprovado), valida o frame aprovado para LTX-2.5, gera os WAVs de geração que faltam a partir do
   * master e devolve cenas prontas, bloqueadas (com motivo) e a estimativa de tempo de GPU.
   */
  async preparePerformanceBatchPlan(runId: string, ownerUserId: string) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const track = getRunMasterTrack(run)
    if (!project || !track) throw new Error('Projeto ou faixa master não encontrados.')
    if (!project.projectFolderPath) throw new Error('Produção sem pasta de trabalho definida.')
    const rootDir = path.resolve(project.projectFolderPath)

    try {
      this.reconcileMisclassifiedBrollScenes(run, ownerUserId)
    } catch {
      /* best-effort storyboard integrity reconciliation */
    }
    const scenes = aiStudioRepository
      .listStoryboardScenes(run.id, ownerUserId)
      .filter((s) => s.sceneKind !== 'broll')
      .sort((a, b) => a.sceneNumber - b.sceneNumber)
    const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
    const workflow = normalizeLtxWorkflowPreset(run.lipsyncWorkflowPreset)
    const versionSpec = getLtxVersionSpec(workflow)
    const durationBounds = versionSpec.cutDurationBounds
    const catalogMaxSec = durationBounds.catalogMaxSec ?? durationBounds.maxValidatedSec
    const customMaxSec =
      typeof run.productionConfig?.lipsyncCutDuration?.maxDurationSec === 'number' &&
      Number.isFinite(run.productionConfig.lipsyncCutDuration.maxDurationSec) &&
      run.productionConfig.lipsyncCutDuration.maxDurationSec > 0
        ? run.productionConfig.lipsyncCutDuration.maxDurationSec
        : null
    const effectiveMaxSec = customMaxSec != null ? Math.min(catalogMaxSec, customMaxSec) : catalogMaxSec
    const ready: Array<{ sceneNumber: number; sceneId: string; kind: 'vocal' | 'instrumental'; genDurationSec: number }> = []
    const blocked: Array<{ sceneNumber: number; sceneId: string; reason: string }> = []
    const warnings: Array<{ sceneNumber: number; sceneId: string; code: string; message: string }> = []
    const alreadyDone: string[] = []
    let preparedAudioCount = 0

    for (const s of scenes) {
      const sceneId = String(s.attributes?.sceneId || `S${String(s.sceneNumber).padStart(2, '0')}`)
      const sceneAssets = assets.filter((a) => a.sceneNumber === s.sceneNumber && fs.existsSync(a.localPath))
      if (sceneAssets.some((a) => a.assetRole === 'lipsync_video' && a.approvalStatus === 'approved')) {
        alreadyDone.push(sceneId)
        continue
      }
      const frame = sceneAssets
        .filter((a) => a.assetRole === 'frame_image' && a.approvalStatus === 'approved')
        .sort(compareFrameAssetsByPrecedence)[0]
      if (!frame) {
        blocked.push({ sceneNumber: s.sceneNumber, sceneId, reason: 'Sem frame inicial aprovado.' })
        continue
      }
      const eligibility = evaluateSceneFrameLtx25Eligibility(frame)
      if (!eligibility.allowed) {
        blocked.push({ sceneNumber: s.sceneNumber, sceneId, reason: eligibility.reason ?? 'Frame bloqueado para LTX-2.3.' })
        continue
      }
      try {
        const binding = await bindLtxSceneInputs({ run, rootDir, scene: s, sceneId, frame })
        if (binding.preparedNewAudio) preparedAudioCount += 1
        const workflowDurationSec =
          comfyDurationSeconds(binding.audioDurationSec, 1) ?? Math.max(2, Math.ceil(binding.audioDurationSec))
        if (workflowDurationSec > effectiveMaxSec) {
          blocked.push({
            sceneNumber: s.sceneNumber,
            sceneId,
            reason: `LTX_DURATION_EXCEEDS_WORKFLOW_LIMIT: duração planejada ${workflowDurationSec}s (áudio ${binding.audioDurationSec.toFixed(2)}s) excede o limite de ${effectiveMaxSec}s do workflow ${versionSpec.shortLabel}.`,
          })
          continue
        }
        if (workflowDurationSec < durationBounds.minSec) {
          blocked.push({
            sceneNumber: s.sceneNumber,
            sceneId,
            reason: `LTX_DURATION_BELOW_WORKFLOW_MIN: duração planejada ${workflowDurationSec}s (áudio ${binding.audioDurationSec.toFixed(2)}s) está abaixo do mínimo de ${durationBounds.minSec}s.`,
          })
          continue
        }
        if (workflowDurationSec > durationBounds.recommendedMaxSec) {
          warnings.push({
            sceneNumber: s.sceneNumber,
            sceneId,
            code: 'LTX_DURATION_ABOVE_RECOMMENDED_VRAM_RISK',
            message: `Cena ${sceneId} (${workflowDurationSec}s; áudio ${binding.audioDurationSec.toFixed(2)}s) ultrapassa a faixa recomendada (${durationBounds.recommendedMaxSec}s) em ${versionSpec.shortLabel}: recomenda-se GPU ≥ 48 GB VRAM ou divisão do corte.`,
          })
        }
        if (s.requiresLipSync === false && Array.isArray(track.captions) && track.captions.length > 0) {
          const overlappingCaptions = track.captions.filter(
            (c) => c.text.trim() && c.start < s.genEndSec && c.end > s.genStartSec,
          )
          if (overlappingCaptions.length > 0) {
            const intervals = overlappingCaptions
              .map((c) => ({ start: Math.max(s.genStartSec, c.start), end: Math.min(s.genEndSec, c.end) }))
              .filter((i) => i.end > i.start)
            const overlapSec = intervals.reduce((sum, i) => sum + (i.end - i.start), 0)
            if (overlapSec >= 0.15) {
              const spanLabel = intervals.map((i) => `${i.start.toFixed(2)}–${i.end.toFixed(2)}s`).join(', ')
              warnings.push({
                sceneNumber: s.sceneNumber,
                sceneId,
                code: 'INSTRUMENTAL_HANDLE_VOCAL_BLEED',
                message: `Cena instrumental ${sceneId} (${s.genStartSec.toFixed(2)}–${s.genEndSec.toFixed(2)}s) possui sobreposição de ${overlapSec.toFixed(2)}s de voz alinhada nos handles (${spanLabel}).`,
              })
            }
          }
        }
        ready.push({
          sceneNumber: s.sceneNumber,
          sceneId,
          kind: s.requiresLipSync ? 'vocal' : 'instrumental',
          genDurationSec: binding.audioDurationSec,
        })
      } catch (err) {
        blocked.push({ sceneNumber: s.sceneNumber, sceneId, reason: err instanceof Error ? err.message : String(err) })
      }
    }
    // Estimativa operacional (não é teto financeiro): provisionamento único + render sequencial por cena.
    const provisioningMinutes = ready.length > 0 ? versionSpec.estimatedProvisioningMinutes : 0
    const renderMinutesPerScene = versionSpec.estimatedRenderMinutesPerScene
    const renderMinutes = ready.length * renderMinutesPerScene
    const estimatedGpuMinutes = provisioningMinutes + renderMinutes
    const vocalScenes = ready.filter((r) => r.kind === 'vocal').length

    // Cotação real e somente leitura da RunPod (nenhum Pod é criado aqui).
    let gpu: AiStudioPerformanceBatchPlan['estimate']['gpu'] = null
    if (ready.length > 0 && !process.env.VITEST) {
      const quote = await defaultComfyLipsyncService
        .quoteLtx25TemporaryGpuSession({ targetPreset: workflow })
        .catch((err) => ({
          runpodApiKeyAvailable: false,
          gpuOptions: [],
          networkVolume: null,
          useNetworkVolume: false,
          error: err instanceof Error ? err.message : String(err),
        }))
      const selected = quote.gpuOptions[0] ?? null
      gpu = {
        selected,
        alternatives: quote.gpuOptions.slice(1),
        estimatedCostUsd: selected ? Number(((estimatedGpuMinutes / 60) * selected.costPerHr).toFixed(2)) : null,
        networkVolume: quote.networkVolume,
        useNetworkVolume: quote.useNetworkVolume,
        error: quote.error ?? null,
      }
    }
    return {
      runId: run.id,
      workflow,
      versionSpec,
      ready,
      blocked,
      warnings,
      alreadyDone,
      preparedAudioCount,
      estimate: {
        scenes: ready.length,
        vocalScenes,
        instrumentalScenes: ready.length - vocalScenes,
        provisioningMinutes,
        renderMinutes,
        estimatedGpuMinutes,
        assumptions: `${versionSpec.shortLabel} (${versionSpec.workflowFile}): ${provisioningMinutes} min de provisionamento único + ~${renderMinutesPerScene} min por cena (inclui QC e até 1 regeneração ocasional); seleção inteligente de GPU (≤ US$ 1,11/h, mínimo ${workflow === 'ltx-2.3' ? '24 GB' : '48 GB + FP8 nativo'} VRAM, sem lista fixa).`,
        gpu,
      },
    }
  }

  /**
   * "Gerar todas as performances": usa um único Pod temporário para todas as cenas prontas,
   * LTX-2.3 exclusivo, QC audiovisual com regeneração limitada e encerramento seguro, sem exigir trava de orçamento.
   */
  async enqueueAllPerformances(
    runId: string,
    ownerUserId: string,
    input: {
      confirmPaidGpuCost?: boolean
      useNetworkVolume?: boolean
      networkVolumeId?: string
      dataCenterIds?: string[]
      /** Permite disparo manual explícito antes da barreira global de imagens (modo manual/assistido). */
      allowBeforeImageBarrier?: boolean
      /** Restringe às cenas escolhidas pelo usuário (ex.: as importadas do Flow manual); vazio = todas as prontas. */
      sceneNumbers?: number[]
    } = {},
  ) {
    // A barreira existe para o lote automático de frames do Flow. No modo manual os frames chegam por importação
    // e não há lote para fechá-la: o envio é sempre um clique do usuário com custo confirmado, e quem vai à GPU
    // continua decidido por `preparePerformanceBatchPlan` (frame aprovado e elegível por cena).
    const barrierApplies = (run: AiStudioRun) =>
      run.autonomyLevel === 'autonomous_bounded' &&
      !input.allowBeforeImageBarrier &&
      !isManualFlowMode(run.sceneGenerationMode)
    const runForGate = this.assertRunAccess(runId, ownerUserId)
    if (barrierApplies(runForGate)) {
      const phaseState = this.evaluateAndPersistRunStoryboardPhase(runId, ownerUserId, { run: runForGate })
      if (phaseState && !phaseState.barrier.satisfied) {
        throw new Error(
          `IMAGES_BARRIER_NOT_SATISFIED: Aguardando conclusão integral das imagens antes de provisionar GPU RunPod (${phaseState.barrier.summary}).`,
        )
      }
    }
    return this.runSingleFlightOperation({
      runId,
      ownerUserId,
      kind: 'comfy_performances',
      initialStage: 'enqueueing_performances',
      initialLabel: 'Preparando e enfileirando performances no ComfyUI LTX-2.3...',
      initialPercent: null,
      productionStateHint: 'generating',
      fn: async () => {
        // Reavalia a barreira dentro da região single-flight (evita condição de corrida TOCTOU / revogação simultânea).
        const latestRun = this.assertRunAccess(runId, ownerUserId)
        if (barrierApplies(latestRun)) {
          const freshPhase = this.evaluateAndPersistRunStoryboardPhase(runId, ownerUserId, { run: latestRun })
          if (freshPhase && !freshPhase.barrier.satisfied) {
            throw new Error(
              `IMAGES_BARRIER_NOT_SATISFIED: Aguardando conclusão integral das imagens antes de provisionar GPU RunPod (${freshPhase.barrier.summary}).`,
            )
          }
        }
        const fullPlan = await this.preparePerformanceBatchPlan(runId, ownerUserId)
        const only = input.sceneNumbers?.length ? new Set(input.sceneNumbers) : null
        const plan = only
          ? {
              ...fullPlan,
              ready: fullPlan.ready.filter((r) => only.has(r.sceneNumber)),
              blocked: fullPlan.blocked.filter((b) => only.has(b.sceneNumber)),
            }
          : fullPlan
        if (plan.ready.length === 0) {
          throw new Error(
            plan.blocked.length > 0
              ? `Nenhuma performance pronta: ${plan.blocked.map((b) => `${b.sceneId} (${b.reason})`).join('; ')}`
              : 'Todas as performances já têm vídeo aprovado.',
          )
        }
        const queued = await this.enqueueLipsyncBatch(runId, ownerUserId, {
          sceneNumbers: plan.ready.map((r) => r.sceneNumber),
          allowTemporaryPodCreation: true,
          terminateTemporaryPodOnFinish: true,
          useNetworkVolume: input.useNetworkVolume,
          networkVolumeId: input.networkVolumeId,
          dataCenterIds: input.dataCenterIds,
          confirmPaidGpuCost: true,
          estimatedGpuMinutes: plan.estimate.estimatedGpuMinutes,
          estimatedCostUsd: plan.estimate.gpu?.estimatedCostUsd ?? null,
          gpuLabel: plan.estimate.gpu?.selected?.gpuId ?? null,
        })
        return { plan, queued }
      },
    })
  }

  private readonly autonomousAdvanceInFlight = new Set<string>()
  private readonly autonomousAdvancePendingTrigger = new Map<string, { ownerUserId: string; trigger: string }>()
  private readonly autonomousAdvanceRetries = new Map<string, number>()
  private readonly autonomousAdvanceTimers = new Map<string, ReturnType<typeof setTimeout>>()
  private readonly autonomousAdvanceDueAtMs = new Map<string, number>()
  private periodicWatchdogTimer: ReturnType<typeof setInterval> | null = null
  private periodicWatchdogInFlight = false
  private readonly autonomousPerfRecoveryRounds = new Map<string, number>()
  private readonly lastProgressAdvanceAt = new Map<string, number>()
  /** Intervalo antes de retomar sozinho um lote parado (filas gratuitas do Flow costumam destravar depois). */
  autonomousFrameResumeCooldownMs = 40 * 60_000
  /** Intervalo curto antes de abrir nova rodada autônoma de referências visuais (padrão 10 s; sobrescrevível em testes). */
  autonomousReferenceResumeCooldownMs = 10_000
  /** Limite máximo de rodadas de recuperação autônoma de performances por produção (evita loop infinito). */
  autonomousPerfRecoveryMaxRounds = 3

  /**
   * Marca cenas cujo vídeo falhou repetidamente no QC visual por problema no frame de origem (Seção 6)
   * para receberem correção inteligente de imagem antes da próxima renderização LTX-2.3 HQ-A.
   */
  private markScenesForSourceFrameCorrection(
    runId: string,
    ownerUserId: string,
    sceneNumbers: number[],
  ): void {
    const batch = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
    if (!batch) return
    const scenesByNum = new Map(
      aiStudioRepository.listStoryboardScenes(runId, ownerUserId).map((s) => [s.sceneNumber, s]),
    )
    const assets = aiStudioRepository.listSceneAssetsByRun(runId, ownerUserId)
    let changed = false
    const now = new Date().toISOString()

    for (const sceneNum of sceneNumbers) {
      const item = batch.items[String(sceneNum)]
      const sceneRow = scenesByNum.get(sceneNum)
      if (!item || !sceneRow) continue

      // Desaprova o frame problemático atual (se não estiver travado manualmente pelo usuário)
      const approvedFrame = assets
        .filter((a) => a.sceneNumber === sceneNum && a.assetRole === 'frame_image' && a.approvalStatus === 'approved')
        .sort((a, b) => b.version - a.version)[0]
      if (approvedFrame && !approvedFrame.lockedByHuman) {
        aiStudioRepository.updateSceneAssetReview({
          assetId: approvedFrame.id,
          approvalStatus: 'rejected',
          pilotQcAccepted: false,
          qcReport: {
            ...((approvedFrame.qcReport as Record<string, unknown> | null) ?? {}),
            decision: 'rejected',
            qcState: 'rejected',
            blocksLtx25: true,
            summary: `Frame marcado para re-enquadramento inteligente: vídeos gerados a partir dele falharam repetidamente no QC visual (estabilidade de tatuagem/identidade).`,
            rejectionReasons: [
              'Vídeos gerados a partir deste frame apresentaram falha recorrente de estabilidade de tatuagem/identidade no LTX — necessário pivô de ângulo/enquadramento na imagem de origem.',
            ],
          },
        })
      }

      const attrs = sceneRow.attributes ?? {}
      const strategyPlan = planIntelligentImageCorrection({
        sceneId: item.sceneId,
        sceneNumber: sceneNum,
        sceneCategory: item.category,
        currentPrompt: sceneRow.flowPrompt || '',
        pertinentRefIds: item.adjustedPertinentRefIds ?? (Array.isArray(attrs.referenceIds) ? attrs.referenceIds.map(String) : []),
        framing: typeof attrs.framing === 'string' ? attrs.framing : null,
        cameraAngle: typeof attrs.cameraAngle === 'string' ? attrs.cameraAngle : null,
        participants: Array.isArray(attrs.participants) ? attrs.participants.map(String) : [],
        instruments: Array.isArray(attrs.instruments) ? attrs.instruments.map(String) : [],
        latestRejectionReasons: [
          'Tatuagem/identidade instável durante a geração de vídeo LTX — girar ângulo para 3/4 esquerdo ou frontal estável.',
        ],
        latestQcSummary: 'Correção de frame-origem disparada pela recuperação inteligente de vídeo.',
        priorVersions: [],
        triedStrategyIds: item.triedCorrectionStrategyIds ?? [],
      })
      if (!strategyPlan.exhausted) {
        aiStudioRepository.updateStoryboardScenePrompt({
          runId,
          sceneNumber: sceneNum,
          flowPrompt: strategyPlan.adjustedPrompt,
        })
        item.lastCorrectionStrategyId = strategyPlan.strategyId
        item.lastCorrectionStrategyLabel = strategyPlan.strategyLabel
        item.triedCorrectionStrategyIds = [
          ...new Set([...(item.triedCorrectionStrategyIds ?? []), strategyPlan.strategyId]),
        ]
        if (strategyPlan.adjustedRefIds.length > 0) {
          item.adjustedPertinentRefIds = strategyPlan.adjustedRefIds
        }
        item.status = 'pending'
        item.attempts = Math.min(item.attempts, Math.max(0, item.maxAttempts - 1))
        item.lastDecisionReason = `source_frame_correction:${strategyPlan.strategyId}`
        item.lastError = null
        item.updatedAt = now
        changed = true
      }
    }

    if (changed) {
      batch.status = 'waiting_human_approval'
      batch.autonomousAdvancerOwned = true
      batch.updatedAt = now
      aiStudioRepository.saveSceneFrameBatch(batch)
    }
  }

  /** Um único temporizador por produção; permite antecipar se chegar um agendamento mais próximo. */
  private scheduleAutonomousAdvanceAt(runId: string, ownerUserId: string, trigger: string, delayMs: number): void {
    if (process.env.VITEST && !this.autonomousAdvanceEnabledInTests) return
    const clampedDelay = Math.max(1_000, delayMs)
    const desiredDueAt = Date.now() + clampedDelay
    const existingTimer = this.autonomousAdvanceTimers.get(runId)
    const existingDueAt = this.autonomousAdvanceDueAtMs.get(runId) ?? Number.POSITIVE_INFINITY
    if (existingTimer) {
      // Se já existe timer mais próximo ou igual, preserva; se o novo for significativamente mais cedo, antecipa.
      if (existingDueAt <= desiredDueAt + 500) return
      clearTimeout(existingTimer)
      this.autonomousAdvanceTimers.delete(runId)
      this.autonomousAdvanceDueAtMs.delete(runId)
    }
    const timer = setTimeout(() => {
      this.autonomousAdvanceTimers.delete(runId)
      this.autonomousAdvanceDueAtMs.delete(runId)
      this.scheduleAutonomousAdvance(runId, ownerUserId, trigger)
    }, clampedDelay)
    timer.unref?.()
    this.autonomousAdvanceTimers.set(runId, timer)
    this.autonomousAdvanceDueAtMs.set(runId, desiredDueAt)
  }

  private clearAutonomousAdvanceTimer(runId: string): void {
    const existing = this.autonomousAdvanceTimers.get(runId)
    if (existing) {
      clearTimeout(existing)
      this.autonomousAdvanceTimers.delete(runId)
    }
    this.autonomousAdvanceDueAtMs.delete(runId)
    this.autonomousAdvancePendingTrigger.delete(runId)
  }

  /** Agenda (sem bloquear quem chamou) o avanço autônomo; falhas transitórias são retentadas com limite. */
  scheduleAutonomousAdvance(runId: string, ownerUserId: string, trigger: string): void {
    if (process.env.VITEST && !this.autonomousAdvanceEnabledInTests) return
    void this.advanceAutonomousPipeline(runId, ownerUserId, trigger)
      .then((res) => {
        if (
          res &&
          res.action !== 'already_advancing' &&
          res.action !== 'paused' &&
          res.action !== 'not_autonomous' &&
          res.action !== 'needs_attention'
        ) {
          this.autonomousAdvanceRetries.delete(runId)
        }
      })
      .catch((err) => {
        if (isAiTurnPausedError(err) || this.isRunPausedByUser(runId)) return
        const attempts = (this.autonomousAdvanceRetries.get(runId) ?? 0) + 1
        this.autonomousAdvanceRetries.set(runId, attempts)
        const errMsg = err instanceof Error ? err.message : String(err)
        logger.warn('ai_studio.autonomous_advance.failed', {
          runId,
          trigger,
          attempts,
          error: errMsg,
        })
        if (attempts <= 24) {
          const isTransientFlowProbe =
            /FLOW_ACCOUNT_LIVE_VALIDATION_REQUIRED|control_op_timeout|ECONNREFUSED|models_discovery/i.test(
              errMsg,
            )
          const baseDelayMs = isTransientFlowProbe ? 12_000 : 30_000
          const retryDelayMs = Math.min(5 * 60_000, baseDelayMs * Math.pow(2, Math.min(attempts - 1, 4)))
          this.scheduleAutonomousAdvanceAt(runId, ownerUserId, `${trigger}_retry_${attempts}`, retryDelayMs)
        }
      })
  }

  /**
   * Orquestrador central do Modo Autônomo (`autonomous_bounded`): decide a próxima etapa a partir do estado
   * PERSISTIDO (idempotente, seguro após reinício) e a inicia continuamente sem bloqueio de orçamento USD.
   *
   * Storyboard pronto sem lote de frames → lote autônomo de frames + B-roll (Flow gratuito).
   * Frames de performance aprovados → enfileira performances automaticamente na GPU (ComfyUI/RunPod).
   * Todas as cenas com vídeo aprovado → monta a timeline nativa e exporta o MP4 final verificado.
   */
  /**
   * Modo manual do Flow: o que ainda falta antes da montagem. Devolve `null` quando B-rolls, frames e
   * performances estão todos aprovados (aí o avanço autônomo segue para a timeline).
   */
  private manualFlowAutonomousWait(
    runId: string,
    ownerUserId: string,
    scenes: ReturnType<typeof aiStudioRepository.listStoryboardScenes>,
  ): { action: string; detail?: string } | null {
    const assets = aiStudioRepository.listSceneAssetsByRun(runId, ownerUserId)
    const approved = (sceneNumber: number, role: string) =>
      assets.some(
        (a) =>
          a.sceneNumber === sceneNumber &&
          a.assetRole === role &&
          a.approvalStatus === 'approved' &&
          Boolean(a.localPath) &&
          fs.existsSync(a.localPath as string),
      )
    const sceneLabel = (s: (typeof scenes)[number]) => String(s.attributes?.sceneId || s.sceneNumber)
    const missingBroll = scenes.filter((s) => s.sceneKind === 'broll' && !approved(s.sceneNumber, 'broll_video'))
    if (missingBroll.length > 0) {
      return { action: 'waiting_manual_broll', detail: missingBroll.map(sceneLabel).join(', ') }
    }
    const performances = scenes.filter((s) => s.sceneKind !== 'broll')
    const missingFrames = performances.filter(
      (s) => !approved(s.sceneNumber, 'frame_image') && !approved(s.sceneNumber, 'lipsync_video'),
    )
    if (missingFrames.length > 0) {
      return {
        action: 'waiting_manual_frames',
        detail: `importe as imagens geradas no Flow: ${missingFrames.map(sceneLabel).join(', ')}`,
      }
    }
    const missingVideos = performances.filter((s) => !approved(s.sceneNumber, 'lipsync_video'))
    if (missingVideos.length === 0) return null
    const busy =
      this.queues.comfy_lipsync.some((t) => t.runId === runId && !t.cancelled) ||
      this.comfyCoordinator.hasPendingOrRunningForRun(runId)
    return busy
      ? { action: 'waiting_performances', detail: 'performances em renderização no ComfyUI' }
      : {
          action: 'waiting_manual_comfy',
          detail: `envie ao ComfyUI pela aba Kit de Prompts: ${missingVideos.map(sceneLabel).join(', ')}`,
        }
  }

  async advanceAutonomousPipeline(
    runId: string,
    ownerUserId: string,
    trigger: string,
  ): Promise<{ action: string; detail?: string }> {
    if (this.autonomousAdvanceInFlight.has(runId)) {
      const existing = this.autonomousAdvancePendingTrigger.get(runId)
      const isHighSignal =
        trigger === 'image_barrier_satisfied' ||
        trigger === 'frame_batch_completed' ||
        trigger === 'boot_recovery'
      if (!existing || isHighSignal) {
        this.autonomousAdvancePendingTrigger.set(runId, { ownerUserId, trigger })
      }
      return { action: 'already_advancing' }
    }
    this.autonomousAdvanceInFlight.add(runId)
    try {
      const run = this.assertRunAccess(runId, ownerUserId)
      if (run.autonomyLevel !== 'autonomous_bounded') return { action: 'not_autonomous' }
      if (
        this.pausedRuns.has(run.id) ||
        run.status === 'paused' ||
        run.status === 'cancelled' ||
        run.productionState === 'paused' ||
        run.lastCheckpointStep === 'paused_by_user' ||
        run.lastCheckpointStep === 'cancelled_by_user' ||
        run.lastCheckpointStep === 'reopened_by_user'
      ) {
        return { action: 'paused' }
      }
      if (
        run.productionState === 'exported' ||
        run.status === 'completed' ||
        run.lastCheckpointStep === 'manually_finalized'
      ) {
        return { action: 'already_exported' }
      }
      const project = projectRepository.get(run.projectId)
      // Projeto excluído: continuar geraria (e gastaria) para um clipe que não existe mais.
      if (!project) return { action: 'project_missing', detail: 'O projeto desta produção foi excluído.' }
      try {
        this.autoReconcileResolvedUncertainEntries(run.id, ownerUserId)
      } catch {
        /* best-effort ledger auto-reconciliation */
      }

      const projectName = project.name
      const finalizationMode = this.resolveFinalizationMode(run)
      const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)

      // ETAPAS 1–4: Análise musical, letra/estrutura e geração dos conceitos criativos (aguardando escolha do usuário)
      if (scenes.length === 0 && !run.approvedConceptId) {
        const concepts = aiStudioRepository.listConcepts(run.id)
        const track = getRunMasterTrack(run, { raw: true })
        const review = getMusicStructureReviewState(track, run.productionConfig?.musicStructureReview)
        if (concepts.length >= 3 && !review.needsConfirmation) {
          return {
            action: 'awaiting_concept_selection',
            detail: `${concepts.length} proposta(s) de conceito criativo prontas para escolha do usuário.`,
          }
        }
        // Compatibilidade com testes legados que validam o retorno imediato sem storyboard quando trigger === 'test'
        if (trigger === 'test') {
          return { action: 'waiting_storyboard' }
        }
        if (!track) {
          return { action: 'waiting_music_track', detail: 'Aguardando faixa de áudio master vinculada.' }
        }
        if (
          this.hasActiveOperationOfKind(run.id, 'music_analysis') ||
          this.hasActiveOperationOfKind(run.id, 'creative_concepts')
        ) {
          return { action: 'waiting_music_analysis' }
        }
        await this.startInitialMusicStage(run)
        const updated = this.assertRunAccess(run.id, ownerUserId)
        if (getMusicStructureReviewState(getRunMasterTrack(updated, { raw: true }), updated.productionConfig?.musicStructureReview).needsConfirmation) {
          return { action: 'awaiting_music_structure_review', detail: 'Confirme a estrutura da música para iniciar a direção criativa.' }
        }
        logger.info('ai_studio.autonomous_advance.concepts_generated', { runId, trigger })
        return {
          action: 'concepts_generated',
          detail: 'Análise musical concluída e propostas criativas aguardando escolha do usuário.',
        }
      }

      // ETAPAS 5–10: Conceito travado -> Bíblia Visual -> Referências no Flow (autônomo) -> Storyboard completo
      if (scenes.length === 0 && run.approvedConceptId) {
        let visualBible = aiStudioRepository.getLatestVisualBible(run.id)
        let graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
        let generatableRefs = graphRec
          ? Object.values(graphRec.graph.nodes).filter((n) => isRequiredInitialReferenceNode(n))
          : []

        if (!visualBible || !graphRec || generatableRefs.length === 0) {
          if (this.hasActiveOperationOfKind(run.id, 'art_direction')) {
            return { action: 'waiting_art_direction' }
          }
          await this.runArtDirection(run.id, ownerUserId, { forceRegenerate: false })
          visualBible = aiStudioRepository.getLatestVisualBible(run.id)
          graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
          generatableRefs = graphRec
            ? Object.values(graphRec.graph.nodes).filter((n) => isRequiredInitialReferenceNode(n))
            : []
          if (!visualBible || !graphRec || generatableRefs.length === 0) {
            return { action: 'waiting_art_direction' }
          }
        }
        this.scheduleAutoCoverageMapAfterBible(run.id, ownerUserId)

        const pendingRefs = generatableRefs.filter((n) => n.status !== 'approved')
        if (pendingRefs.length > 0) {
          if (this.referenceBatchService.isBatchRunning(run.id)) {
            return { action: 'waiting_references' }
          }
          const refBatch = aiStudioRepository.getLatestReferenceBatchByRun(run.id, ownerUserId)
          if (!refBatch) {
            await this.startReferenceBatch(run.id, ownerUserId, {
              approvalMode: 'autonomous',
              autonomousAdvancerOwned: true,
            })
            logger.info('ai_studio.autonomous_advance.references_started', { runId, trigger })
            return { action: 'references_started' }
          }
          if (refBatch.status === 'paused' && refBatch.pauseReason === 'user') {
            return { action: 'paused', detail: 'Lote de referências pausado pelo usuário.' }
          }
          if (refBatch.status === 'cancelled') {
            return { action: 'paused', detail: 'Lote de referências cancelado pelo usuário.' }
          }
          if (
            refBatch.status === 'paused' &&
            (refBatch.pauseReason === 'restart_interrupted' ||
              refBatch.pauseReason === 'provider_unavailable' ||
              (refBatch.pauseReason === 'needs_attention' &&
                /FLOW_IMAGE_MODEL_UNAVAILABLE/i.test(refBatch.errorMessage ?? '') &&
                (trigger === 'settings_updated' || trigger === 'boot_recovery' || trigger === 'resumed_by_user')))
          ) {
            await this.referenceBatchService.resumeBatch(run.id, ownerUserId)
            logger.info('ai_studio.autonomous_advance.references_resumed', { runId, trigger })
            return { action: 'references_resumed' }
          }
          const refItemsList = Object.values(refBatch.items ?? {})
          const hasRecoverableAutonomousRefItems =
            refBatch.approvalMode === 'autonomous' &&
            refItemsList.some(
              (it) =>
                it.status === 'rejected' ||
                it.status === 'failed' ||
                it.status === 'pending' ||
                it.status === 'waiting_dependencies' ||
                it.status === 'waiting_human_approval',
            )
          const canAutoResumeRefBatch =
            (refBatch.status === 'waiting_human_approval' || refBatch.status === 'failed') &&
            refBatch.pauseReason !== 'user' &&
            (refBatch.autonomousAdvancerOwned === true ||
              (hasRecoverableAutonomousRefItems &&
                (trigger === 'boot_recovery' ||
                  trigger === 'stagnation_recovery' ||
                  trigger === 'resumed_by_user' ||
                  trigger === 'reference_batch_needs_attention' ||
                  trigger === 'reference_batch_resume_cooldown')))
          if (canAutoResumeRefBatch) {
            const isFreeRefBatch =
              refBatch.startedWithFreeModality === true || (refBatch.creditsUsedInBatch ?? 0) === 0
            const maxRefRounds = isFreeRefBatch
              ? AUTONOMOUS_REFERENCE_RESUME_MAX_ROUNDS_FREE
              : AUTONOMOUS_REFERENCE_RESUME_MAX_ROUNDS_PAID
            const rounds = refBatch.autonomousResumeRounds ?? 0
            if (rounds < maxRefRounds) {
              const immediateRecoveryTrigger =
                trigger === 'boot_recovery' ||
                trigger === 'stagnation_recovery' ||
                trigger === 'resumed_by_user'
              const stoppedAtMs = Date.parse(refBatch.pausedAt ?? refBatch.updatedAt) || Date.now()
              const effectiveCooldownMs = Math.min(this.autonomousReferenceResumeCooldownMs, 10_000)
              const waitMs = immediateRecoveryTrigger
                ? 0
                : effectiveCooldownMs - (Date.now() - stoppedAtMs)
              if (waitMs > 0) {
                if (refBatch.autonomousAdvancerOwned !== true) {
                  aiStudioRepository.saveReferenceBatch({ ...refBatch, autonomousAdvancerOwned: true })
                }
                this.scheduleAutonomousAdvanceAt(run.id, ownerUserId, 'reference_batch_resume_cooldown', waitMs)
                return {
                  action: 'resume_scheduled',
                  detail: `Nova rodada automática de referências em ~${Math.max(1, Math.ceil(waitMs / 1000))}s.`,
                }
              }
              aiStudioRepository.saveReferenceBatch({
                ...refBatch,
                autonomousAdvancerOwned: true,
                autonomousResumeRounds: rounds + 1,
              })
              await this.referenceBatchService.resumeBatch(run.id, ownerUserId)
              logger.info('ai_studio.autonomous_advance.references_resumed', {
                runId,
                trigger,
                round: rounds + 1,
                maxRefRounds,
              })
              return { action: 'references_resumed', detail: `Rodada ${rounds + 1}/${maxRefRounds}` }
            }
          }
          return {
            action: 'waiting_references',
            detail: `${pendingRefs.length} referência(s) visual(is) aguardando conclusão.`,
          }
        }

        // Todas as referências visuais aprovadas: dispara automaticamente o planejamento completo do Storyboard
        if (this.storyboardInFlight.has(run.id)) {
          return { action: 'waiting_storyboard' }
        }
        await this.planStoryboardAutomatically(run.id, ownerUserId, {
          forceRegenerate: false,
          trigger: 'auto_after_references',
        })
        logger.info('ai_studio.autonomous_advance.storyboard_started', { runId, trigger })
        return { action: 'storyboard_started' }
      }

      if (scenes.length === 0) return { action: 'waiting_storyboard' }

      // Modo manual do Flow: frames e B-rolls chegam por importação e o próprio usuário envia as performances ao
      // ComfyUI pelo Kit de Prompts. Aqui nenhum lote do Flow é aberto e nenhuma GPU é contratada sozinha.
      const manualScenes = run.sceneGenerationMode === 'manual_flow'
      if (manualScenes) {
        const manualWait = this.manualFlowAutonomousWait(run.id, ownerUserId, scenes)
        if (manualWait) return manualWait
      }

      if (!manualScenes) {
        const frameBatch = this.sceneFrameBatchService.getReconciledBatch(run.id, ownerUserId)
        if (!frameBatch) {
          await this.startSceneFrameBatch(run.id, ownerUserId, {
            approvalMode: 'autonomous',
            scope: 'all_scenes',
            autoChainBrollVideos: true,
            autonomousAdvancerOwned: true,
          })
          logger.info('ai_studio.autonomous_advance.frames_started', { runId, trigger })
          return { action: 'frames_started' }
        }
        if (frameBatch.status === 'paused' && frameBatch.pauseReason === 'user') {
          return { action: 'paused', detail: 'Lote de frames e B-rolls pausado pelo usuário.' }
        }
        if (frameBatch.status === 'cancelled') {
          return { action: 'paused', detail: 'Lote de frames e B-rolls cancelado pelo usuário.' }
        }

        // Performances reprovadas só por uma regra técnica já corrigida são reavaliadas no arquivo existente
        // (sem GPU) antes de decidir o próximo passo — regenerar não mudaria um desvio determinístico do áudio.
        await this.requalifyPerformancesRejectedByOutdatedRules(run.id, ownerUserId).catch((err) => {
          logger.warn('ai_studio.performance_requalify.failed', {
            runId,
            error: err instanceof Error ? err.message : String(err),
          })
        })
        const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
        const phaseState = this.evaluateAndPersistRunStoryboardPhase(run.id, ownerUserId, {
          run,
          scenes,
          assets,
          frameBatch,
        })
        const barrierSatisfied = phaseState ? phaseState.barrier.satisfied : false

        const hasApproved = (sceneNumber: number, role: string) =>
          assets.some((a) => {
            if (a.sceneNumber !== sceneNumber || a.assetRole !== role || a.approvalStatus !== 'approved') return false
            if (!a.localPath || !fs.existsSync(a.localPath)) return false
            if (role === 'frame_image') {
              if (!isImageFileDecodable(a.localPath).decodable) return false
              return evaluateSceneFrameLtx25Eligibility(a).allowed || Boolean(a.lockedByHuman)
            }
            return true
          })
        const missingBroll = scenes.filter((s) => s.sceneKind === 'broll' && !hasApproved(s.sceneNumber, 'broll_video'))
        const missingPerformances = scenes.filter((s) => s.sceneKind !== 'broll' && !hasApproved(s.sceneNumber, 'lipsync_video'))
        const readyPerformances = missingPerformances.filter((s) => hasApproved(s.sceneNumber, 'frame_image'))

        const frameItemsList = Object.values(frameBatch.items ?? {})
        const hasLegacyAutonomousRecoverableItems =
          frameBatch.approvalMode === 'autonomous' &&
          frameItemsList.some(
            (it) =>
              (it.status === 'rejected' || it.status === 'failed' || it.status === 'pending' || it.status === 'waiting_human_approval') &&
              it.lastDecisionReason !== 'strategies_exhausted',
          )
        const canAutoResumeFrameBatch =
          (frameBatch.status === 'waiting_human_approval' || frameBatch.status === 'failed') &&
          (frameBatch.autonomousAdvancerOwned === true ||
            (hasLegacyAutonomousRecoverableItems &&
              (trigger === 'boot_recovery' ||
                trigger === 'stagnation_recovery' ||
                trigger === 'resumed_by_user' ||
                trigger === 'performances_batch_recovery' ||
                trigger === 'frame_batch_needs_attention')))

        // =========================================================================
        // FASE 2 / FASE 3 — BARREIRA DE CONCLUSÃO DAS IMAGENS (POR PRODUÇÃO)
        // Regra obrigatória: PRIMEIRO TODAS AS IMAGENS, DEPOIS TODOS OS VÍDEOS.
        // Enquanto a barreira de imagens desta produção NÃO estiver satisfeita,
        // NUNCA contrata GPU no RunPod nem envia novos trabalhos de vídeo.
        // =========================================================================
        if (!barrierSatisfied) {
          if (
            frameBatch.status === 'paused' &&
            (frameBatch.pauseReason === 'restart_interrupted' ||
              frameBatch.pauseReason === 'provider_unavailable' ||
              (frameBatch.pauseReason === 'needs_attention' &&
                /FLOW_(IMAGE|VIDEO)_MODEL_UNAVAILABLE/i.test(frameBatch.errorMessage ?? '') &&
                (trigger === 'settings_updated' || trigger === 'boot_recovery' || trigger === 'resumed_by_user')))
          ) {
            await this.sceneFrameBatchService.resumeBatch(run.id, ownerUserId)
            logger.info('ai_studio.autonomous_advance.frames_resumed_transient', { runId, trigger })
            return { action: 'frames_resumed', detail: 'Recuperação automática da Fase de Imagens após atualização de modelo.' }
          }

          if (frameBatch.status === 'running' || this.sceneFrameBatchService.isBatchRunning(run.id)) {
            return {
              action: 'waiting_frames',
              detail: phaseState?.barrier.summary || 'Fase 1 — Imagens em andamento antes da liberação dos vídeos.',
            }
          }

          if (canAutoResumeFrameBatch && !phaseState?.barrier.hasUnrecoverableBlocker) {
            const rounds = frameBatch.autonomousResumeRounds ?? 0
            if (rounds >= AUTONOMOUS_FRAME_RESUME_MAX_ROUNDS) {
              return {
                action: 'needs_attention',
                detail: `Limite de ${AUTONOMOUS_FRAME_RESUME_MAX_ROUNDS} retomadas automáticas de imagens atingido. ${phaseState?.barrier.summary ?? ''}`.trim(),
              }
            }
            const immediateRecoveryTrigger =
              trigger === 'boot_recovery' ||
              trigger === 'stagnation_recovery' ||
              trigger === 'resumed_by_user' ||
              trigger === 'performances_batch_recovery'
            const stoppedAtMs = Date.parse(frameBatch.pausedAt ?? frameBatch.updatedAt) || Date.now()
            const effectiveCooldownMs = Math.min(this.autonomousFrameResumeCooldownMs, 30_000)
            const waitMs = immediateRecoveryTrigger
              ? 0
              : effectiveCooldownMs - (Date.now() - stoppedAtMs)
            if (waitMs > 0) {
              this.scheduleAutonomousAdvanceAt(run.id, ownerUserId, 'frame_batch_resume_cooldown', waitMs)
              return { action: 'resume_scheduled', detail: `Nova rodada de imagens em ~${Math.ceil(waitMs / 60_000)} min.` }
            }
            aiStudioRepository.saveSceneFrameBatch({
              ...frameBatch,
              autonomousAdvancerOwned: true,
              autonomousResumeRounds: rounds + 1,
            })
            await this.sceneFrameBatchService.resumeBatch(run.id, ownerUserId)
            logger.info('ai_studio.autonomous_advance.frames_resumed', { runId, trigger, round: rounds + 1 })
            return { action: 'frames_resumed', detail: `Rodada ${rounds + 1}/${AUTONOMOUS_FRAME_RESUME_MAX_ROUNDS}` }
          }

          if (phaseState?.barrier.hasUnrecoverableBlocker) {
            const blockedText = phaseState.barrier.blockedSceneDetails
              .slice(0, 4)
              .map((b) => `${b.sceneId} (${b.reason})`)
              .join('; ')
            return {
              action: 'needs_attention',
              detail: `Barreira de imagens retida por cena(s) bloqueada(s) (nenhuma GPU contratada): ${blockedText || phaseState.barrier.summary}`,
            }
          }

          return {
            action: 'waiting_frames',
            detail: phaseState?.barrier.summary || 'Aguardando aprovação de todas as imagens obrigatórias.',
          }
        }

        // =========================================================================
        // FASE 4 — GERAÇÃO INTEGRAL DOS VÍDEOS (BARREIRA SATISFEITA)
        // Libera simultaneamente Google Flow (B-rolls) e ComfyUI / RunPod (Performances).
        // =========================================================================
        // Se ainda houver B-rolls pendentes e o lote Flow estiver parado por falha transitória ou retomável, retoma em paralelo.
        if (missingBroll.length > 0 && !this.sceneFrameBatchService.isBatchRunning(run.id)) {
          if (
            frameBatch.status === 'paused' &&
            (frameBatch.pauseReason === 'restart_interrupted' ||
              frameBatch.pauseReason === 'provider_unavailable')
          ) {
            await this.sceneFrameBatchService.resumeBatch(run.id, ownerUserId).catch((err) => {
              logger.warn('ai_studio.autonomous_advance.broll_parallel_resume_failed', {
                runId,
                error: err instanceof Error ? err.message : String(err),
              })
            })
          } else if (canAutoResumeFrameBatch) {
            const rounds = frameBatch.autonomousResumeRounds ?? 0
            if (rounds < AUTONOMOUS_FRAME_RESUME_MAX_ROUNDS) {
              const immediateRecoveryTrigger =
                trigger === 'boot_recovery' ||
                trigger === 'stagnation_recovery' ||
                trigger === 'resumed_by_user' ||
                trigger === 'image_barrier_satisfied' ||
                trigger === 'performances_batch_recovery'
              const stoppedAtMs = Date.parse(frameBatch.pausedAt ?? frameBatch.updatedAt) || Date.now()
              const waitMs = immediateRecoveryTrigger
                ? 0
                : this.autonomousFrameResumeCooldownMs - (Date.now() - stoppedAtMs)
              if (waitMs <= 0) {
                aiStudioRepository.saveSceneFrameBatch({
                  ...frameBatch,
                  autonomousAdvancerOwned: true,
                  autonomousResumeRounds: rounds + 1,
                })
                await this.sceneFrameBatchService.resumeBatch(run.id, ownerUserId).catch(() => undefined)
              } else {
                this.scheduleAutonomousAdvanceAt(run.id, ownerUserId, 'frame_batch_resume_cooldown', waitMs)
              }
            }
          }
        }

        // Com 100% das imagens obrigatórias aprovadas, dispara ComfyUI/RunPod em paralelo aos B-rolls do Flow!
        if (missingPerformances.length > 0 && readyPerformances.length > 0) {
          if (
            this.queues.comfy_lipsync.some((t) => t.runId === run.id && !t.cancelled) ||
            this.comfyCoordinator.hasPendingOrRunningForRun(run.id)
          ) {
            this.comfyCoordinator.triggerDrain()
            return { action: 'waiting_performances' }
          }
          const perfRounds = this.autonomousPerfRecoveryRounds.get(run.id) ?? 0
          if (perfRounds >= this.autonomousPerfRecoveryMaxRounds) {
            return {
              action: 'needs_attention',
              detail: `Limite de ${this.autonomousPerfRecoveryMaxRounds} rodadas automáticas de recuperação de performances atingido.`,
            }
          }
          await this.enqueueAllPerformances(run.id, ownerUserId, {
            confirmPaidGpuCost: true,
            useNetworkVolume: run.productionConfig?.useNetworkVolume,
            networkVolumeId: run.productionConfig?.networkVolumeId ?? undefined,
          })
          this.autonomousPerfRecoveryRounds.set(run.id, perfRounds + 1)
          logger.info('ai_studio.autonomous_advance.performances_started', {
            runId,
            trigger,
            performances: readyPerformances.length,
            totalMissingPerformances: missingPerformances.length,
            brollStillPending: missingBroll.length,
            round: perfRounds + 1,
          })
          return {
            action: 'performances_started',
            detail: `${readyPerformances.length} performance(s) enfileirada(s) automaticamente no ComfyUI LTX-2.3${missingBroll.length > 0 ? ` (B-roll segue no Flow: ${missingBroll.length} pendente(s))` : ''}.`,
          }
        }

        if (missingBroll.length > 0) {
          if (
            (frameBatch.status === 'waiting_human_approval' || frameBatch.status === 'failed') &&
            (frameBatch.autonomousResumeRounds ?? 0) >= AUTONOMOUS_FRAME_RESUME_MAX_ROUNDS
          ) {
            return {
              action: 'needs_attention',
              detail: `Limite de ${AUTONOMOUS_FRAME_RESUME_MAX_ROUNDS} retomadas automáticas de B-rolls atingido.`,
            }
          }
          return { action: 'waiting_broll', detail: missingBroll.map((s) => String(s.attributes?.sceneId || s.sceneNumber)).join(', ') }
        }
        if (missingPerformances.length > 0) {
          return { action: 'waiting_performances', detail: 'performances ainda pendentes de renderização' }
        }
        if (frameBatch.status !== 'completed' && this.sceneFrameBatchService.isBatchRunning(run.id)) {
          return { action: 'waiting_broll', detail: frameBatch.status }
        }
      }

      // ETAPAS 20–25: Montagem editável no Editor nativo + Finalização conforme configuração escolhida
      if (
        finalizationMode === 'review_before_export' &&
        run.lastCheckpointStep === 'ready_for_editor_review' &&
        run.editorProjectId
      ) {
        return { action: 'ready_for_review', detail: run.editorProjectId }
      }

      const reconciled = await this.progressiveEditorService.reconcileRunTimeline(
        run.id,
        ownerUserId,
        { respectPause: false },
      )
      const assembled = reconciled
        ? { editorProjectId: reconciled.editorProjectId }
        : this.assembleNativeTimeline(run.id, ownerUserId)

      // MODO 100% IA (Seção 22): Expansão Cinematográfica Autônoma no Google Flow quando autorizada na criação da produção
      const creativeFreedom = run.productionConfig?.creativeFreedom ?? null
      if (
        run.autonomyLevel === 'autonomous_bounded' &&
        creativeFreedom?.allowFlowComplementaryScenes &&
        assembled.editorProjectId
      ) {
        const existingExp =
          defaultCinematicExpansionOrchestrator.getLatestSessionForRun(run.id) ??
          defaultCinematicExpansionOrchestrator.getLatestSessionForEditorProject(assembled.editorProjectId)

        if (!existingExp) {
          const ep = editorRepository.getProject(assembled.editorProjectId)
          if (ep) {
            const epAssets = editorRepository.listAssets(ep.id)
            const visualBible = aiStudioRepository.getLatestVisualBible(run.id)
            const graph = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
            const outDir = path.join(
              run.workspaceFolderPath?.trim() || path.join(process.cwd(), 'workspace', 'projects', run.projectId),
              '10_Controle',
              'creative-expansion',
            )
            const launched = await defaultCinematicExpansionOrchestrator.planAndLaunchExpansion({
              productionId: run.projectId,
              runId: run.id,
              editorProjectId: ep.id,
              ownerUserId,
              projectName,
              artistId: ep.channelId || ep.channelName || 'default_artist',
              artistName: ep.channelName || 'Atlas Studio',
              genreOrStyle: run.sunoStyle || run.requestedFormat || projectName,
              lyricsSummary: run.officialLyrics?.slice(0, 800),
              conceptSummary: visualBible?.visualConceptSummary ?? undefined,
              visualPalette: visualBible?.lightingDirection ?? undefined,
              providerUsed: run.productionConfig?.editingDirectorProvider ?? 'manual',
              modelUsed: null,
              timeline: ep.timeline,
              assets: epAssets,
              musicalMap: {
                durationSec: Math.max(30, timelineDuration(ep.timeline)),
                estimatedBpm: null,
                overallEnergyProfile: 'narrative_dynamic',
                beatCount: 0,
                downbeatTimesSec: [],
                breathPauseTimesSec: [],
                sections: [],
                dynamicEvents: [],
                antiMechanicalBeatCutPolicy: 'A música guia os cortes cinematográficos.',
              },
              continuity: {
                analyzedClipsCount: ep.timeline.clips.length,
                realMediaInspectedCount: 0,
                continuityScore: 85,
                issues: [],
                visualRepetitionRate: 0.3,
              },
              brief: {
                briefId: `auto-exp-${run.id.slice(0, 8)}`,
                musicName: projectName,
                artistName: ep.channelName || 'Atlas Studio',
                visualLanguage: visualBible?.visualConceptSummary || `Direção cinematográfica autônoma para ${projectName}`,
                emotionalIntent: run.sunoStyle || 'Arco emocional cinematográfico',
                narrativeStrategy: 'Expandir visualmente a narrativa respeitando integralmente performances e master.',
                editingRhythm: {
                  cadenceDescription: 'Ritmo orgânico',
                  targetShotDurationSec: { min: 2.5, max: 5.5 },
                  restraintPreferred: false,
                  avoidMechanicalBeatCutting: true,
                },
                photographicTreatment: {
                  lookDescription: visualBible?.lightingDirection || 'Natural cinematográfico',
                  baseColorGrade: { exposure: 0, contrast: 1.04, saturation: 0.98, temperature: 5600 },
                  climaxColorGrade: { exposure: 0.06, contrast: 1.08, saturation: 1.04, temperature: 5400 },
                  bridgeColorGrade: { exposure: -0.04, contrast: 1.02, saturation: 0.92, temperature: 5800 },
                },
                cutBehavior: 'Cortes naturais motivados pela emoção.',
                continuityStrategy: 'Preservar cenário e identidade.',
                graphicElements: {
                  approach: 'Tipografia minimalista',
                  useCustomCodeLab: false,
                  useHyperFramesAlpha: false,
                  typographyMood: 'editorial_minimal',
                  avoidTemplateIds: [],
                },
                openingStrategy: { kind: 'atmospheric_landscape_slow_burn', description: 'Estabelecimento atmosférico' },
                climaxConstruction: { kind: 'parallel_narrative_convergence', description: 'Convergência narrativa' },
                endingStrategy: { kind: 'lingering_visual_silence_fade', description: 'Encerramento contemplativo' },
                stockMediaNeeds: [],
                flowExpansionOpportunities: [],
                researchPrinciplesApplied: [],
                memoryDifferentiationNotes: [],
              },
              memoryDiagnosis: {
                artistId: ep.channelId || 'default_artist',
                analyzedProductionsCount: 0,
                identityAnchorsToPreserve: [],
                repetitionAlerts: [],
                avoidRepeatingEffects: [],
                avoidRepeatingTransitions: [],
                avoidRepeatingTitleTemplates: [],
                avoidRepeatingOpeningPatterns: [],
                avoidRepeatingEndingPatterns: [],
                simplicityPermitted: true,
                summary: 'Expansão autônoma 100% IA.',
              },
              allowFlowNewImages: Boolean(creativeFreedom.allowFlowNewImages ?? creativeFreedom.allowFlowComplementaryScenes),
              allowFlowBrollVideos: true,
              allowComfyPerformances: Boolean(creativeFreedom.allowComfyAdditionalTakes),
              quantityMode: creativeFreedom.brollExpansionQuantityMode ?? 'intelligent',
              customCount: creativeFreedom.brollExpansionCustomCount ?? null,
              selectedVideoModel: resolveRunBrollModel(run) || 'Veo 3.1 - Lite [Lower Priority]',
              selectedImageModel: resolveRunSceneImageModel(run),
              flowModalityPolicy: run.productionConfig?.flowModality ?? 'auto',
              explicitFlowProjectId: graph?.flowProjectId ?? null,
              allowSafeCreateFlowProjectWhenAbsent: true,
              outputRootDir: outDir,
              planOnly: false,
            })
            const expSummary = summarizeExpansionSessionOperationalState(launched)
            if (expSummary.hasPendingMandatoryExpansions) {
              this.scheduleAutonomousAdvanceAt(run.id, ownerUserId, 'cinematic_expansion_progress', 15_000)
              return {
                action: 'waiting_broll',
                detail: `Expansão cinematográfica 100% IA em andamento (${expSummary.plannedCount} cena(s) no Google Flow).`,
              }
            }
          }
        } else {
          const expSummary = summarizeExpansionSessionOperationalState(existingExp)
          if (expSummary.hasPendingMandatoryExpansions) {
            this.scheduleAutonomousAdvanceAt(run.id, ownerUserId, 'cinematic_expansion_progress', 15_000)
            return {
              action: 'waiting_broll',
              detail: `Aguardando conclusão da expansão cinematográfica (${expSummary.approvedCount}/${expSummary.plannedCount} aprovadas).`,
            }
          }
        }
      }

      let requiresAuthorialReview = false
      if (usesAuthorialEditing(run.productionConfig) && finalizationMode === 'auto_export') {
        const review = defaultCreativeDirectorSessionStore.getLatestSessionForProject(assembled.editorProjectId)
        const currentRevision = editorRepository.getProject(assembled.editorProjectId)?.timelineVersion
        requiresAuthorialReview = !(review?.runId === run.id && review.operationalStage === 'completed' &&
          review.finalPreviewReviewed === true && !review.timelineMutatedInMemory &&
          review.temporalReview?.complete && review.temporalReview.revision === currentRevision)
      }
      if (finalizationMode === 'review_before_export' || requiresAuthorialReview) {
        if (run.lastCheckpointStep === 'ready_for_editor_review' && run.editorProjectId === assembled.editorProjectId) {
          return { action: 'ready_for_review', detail: assembled.editorProjectId }
        }
        aiStudioRepository.updateRunStatus(run.id, {
          editorProjectId: assembled.editorProjectId,
          productionState: 'ready_for_review',
          lastCheckpointStep: 'ready_for_editor_review',
          errorMessage: null,
        })
        this.autonomousAdvanceRetries.delete(run.id)
        this.emitRunUpdated(run.id, ownerUserId, 'ready_for_review')
        this.emitProductionNotification({
          runId: run.id,
          projectName,
          kind: 'ready_for_review',
          title: 'Videoclipe pronto para revisão no Editor',
          body: `"${projectName}" foi montado pela IA e está pronto no Editor para revisão e ajustes antes da exportação.`,
          editorProjectId: assembled.editorProjectId,
        })
        logger.info('ai_studio.autonomous_advance.ready_for_review', {
          runId,
          trigger,
          editorProjectId: assembled.editorProjectId,
        })
        return { action: 'ready_for_review', detail: assembled.editorProjectId }
      }

      if (reconciled && !reconciled.summary.readyForFinalExport) {
        return {
          action: 'waiting_qc',
          detail: reconciled.summary.exportBlockReasons.join('; '),
        }
      }

      const exported = await this.exportLocalPreview(run.id, ownerUserId, {
        exportKind: 'final_approved',
        useEditorTimeline: true,
      })
      this.autonomousAdvanceRetries.delete(run.id)
      this.emitProductionNotification({
        runId: run.id,
        projectName,
        kind: 'exported',
        title: 'Videoclipe concluído e exportado',
        body: `"${projectName}" foi finalizado e exportado automaticamente em ${exported.relativePath}.`,
        outputPath: exported.outputPath,
        editorProjectId: assembled.editorProjectId,
      })
      logger.info('ai_studio.autonomous_advance.exported', { runId, trigger, output: exported.relativePath, mediaOrigin: exported.mediaOrigin })
      return { action: 'exported', detail: exported.relativePath }
    } finally {
      this.autonomousAdvanceInFlight.delete(runId)
      const pending = this.autonomousAdvancePendingTrigger.get(runId)
      if (pending) {
        this.autonomousAdvancePendingTrigger.delete(runId)
        this.scheduleAutonomousAdvance(runId, pending.ownerUserId, pending.trigger)
      }
    }
  }

  private lipSyncQcBackfillAtMs = new Map<string, number>()

  /**
   * Atlas LipSync QC para performances vocais já existentes que ainda não têm avaliação (geradas antes do QC, pela
   * regeneração individual ou reavaliadas sem GPU). Fila local em CPU, baixa prioridade, cache por hash e sem
   * duplicatas; em modo observação só grava `qcReport.lipSyncQc`. Vídeo reprovado no QC técnico não é avaliado.
   * Limitado a uma varredura a cada 10 min por produção.
   */
  enqueuePendingLipSyncQc(
    runId: string,
    ownerUserId: string,
    opts: { force?: boolean; enqueue?: (job: LipSyncQcJobInput) => boolean } = {},
  ): number {
    const now = Date.now()
    if (!opts.force && now - (this.lipSyncQcBackfillAtMs.get(runId) ?? 0) < 10 * 60_000) return 0
    this.lipSyncQcBackfillAtMs.set(runId, now)
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project?.projectFolderPath) return 0
    const masterPath = getRunMasterTrack(run)?.originalPath ?? null
    const vocalScenes = new Map(
      aiStudioRepository
        .listStoryboardScenes(run.id, ownerUserId)
        .filter((sc) => sc.sceneKind !== 'broll' && sc.requiresLipSync !== false)
        .map((sc) => [sc.sceneNumber, sc] as const),
    )
    const enqueue = opts.enqueue ?? enqueueLipSyncQc
    let queued = 0
    for (const a of aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)) {
      const scene = vocalScenes.get(a.sceneNumber)
      if (a.assetRole !== 'lipsync_video' || !scene || !fs.existsSync(a.localPath)) continue
      if (String(scene.attributes?.sceneId || `S${String(scene.sceneNumber).padStart(2, '0')}`) !== a.sceneId) continue
      const qc = (a.qcReport as Record<string, unknown> | null) ?? {}
      const prior = qc.lipSyncQc as { status?: string } | undefined
      if (prior && prior.status !== 'evaluator_failed' && prior.status !== 'not_evaluated') continue
      const pq = qc.performanceQc as { decision?: string } | undefined
      if (pq?.decision === 'rejected_technical') continue
      const source = resolveRenderedLtxInputs(a, scene, masterPath)
      if (!source) {
        logger.warn('ai_studio.lipsync_qc.reference_unverified', { runId, sceneId: a.sceneId, version: a.version })
        continue
      }
      const ok = enqueue({
        projectId: run.projectId,
        runId: run.id,
        sceneId: a.sceneId,
        sceneNumber: a.sceneNumber,
        assetId: a.id,
        assetVersion: a.version,
        videoPath: a.localPath,
        videoSha256: a.sha256,
        referenceAudioPath: source.audioPath,
        referenceAudioSha256: source.audioSha256,
        // O vídeo LTX começa no mesmo instante do WAV de geração (recorte do master).
        referenceAudioOffsetSec: 0,
        analysisStartSec: source.window.syncOffsetSec,
        analysisEndSec: Math.min(source.audioDurationSec, source.window.editEndSec - source.window.genStartSec),
        videoModel: typeof qc.workflowPreset === 'string' ? qc.workflowPreset : a.modelUsed,
      })
      if (ok) queued += 1
    }
    if (queued > 0) logger.info('ai_studio.lipsync_qc.backfill_enqueued', { runId, queued })
    return queued
  }

  /**
   * Reavalia (sem GPU, no vídeo já gerado) performances cuja ÚNICA reprovação veio de uma regra técnica que mudou
   * de versão (ex.: desvio de áudio medido em degraus de 40 ms com tolerância de 45 ms). Aprovação continua exigindo
   * o QC completo atual; nada é aprovado sem nova avaliação.
   */
  requalifyPerformancesRejectedByOutdatedRules(runId: string, ownerUserId: string): Promise<string[]> {
    this.assertRunAccess(runId, ownerUserId)
    const running = this.performanceRequalifications.get(runId)
    if (running) return running
    const operation = this.requalifyOutdatedTakes(runId, ownerUserId).finally(() => this.performanceRequalifications.delete(runId))
    this.performanceRequalifications.set(runId, operation)
    return operation
  }

  private readonly performanceRequalifications = new Map<string, Promise<string[]>>()

  /** Abertura do workspace: inspeção local, seguida de backfill da fila CPU. */
  async recoverExistingPerformanceQc(runId: string, ownerUserId: string): Promise<void> {
    if (Date.now() - (this.lipSyncQcBackfillAtMs.get(runId) ?? 0) < 10 * 60_000) return
    await this.requalifyPerformancesRejectedByOutdatedRules(runId, ownerUserId)
    this.enqueuePendingLipSyncQc(runId, ownerUserId)
  }

  private async requalifyOutdatedTakes(runId: string, ownerUserId: string): Promise<string[]> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    if (!project?.projectFolderPath) return []
    const rootDir = path.resolve(project.projectFolderPath)
    const masterPath = getRunMasterTrack(run)?.originalPath ?? null
    const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId).filter((sc) => sc.sceneKind !== 'broll')
    const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
    const requalified: string[] = []
    for (const take of assets) {
      if (take.assetRole !== 'lipsync_video' || take.approvalStatus !== 'rejected' || take.lockedByHuman ||
          !fs.existsSync(take.localPath)) continue
      const sc = scenes.find((s) => s.sceneNumber === take.sceneNumber &&
        String(s.attributes?.sceneId || `S${String(s.sceneNumber).padStart(2, '0')}`) === take.sceneId)
      if (!sc) continue
      const pq = ((take.qcReport as Record<string, unknown> | null)?.performanceQc ?? null) as
        | { failingCodes?: string[]; qcRuleVersion?: number }
        | null
      const codes = pq?.failingCodes ?? []
      if (!pq || (pq.qcRuleVersion ?? 1) >= PERFORMANCE_QC_RULE_VERSION) continue
      if (codes.length === 0 || !codes.every((c) => PERFORMANCE_QC_REQUALIFIABLE_CODES.has(c))) continue
      const source = resolveRenderedLtxInputs(take, sc, masterPath)
      if (!source) continue
      const qc = await inspectPerformanceVideo({
        videoPath: take.localPath,
        sceneId: take.sceneId,
        sceneNumber: sc.sceneNumber,
        generationWavPath: source.audioPath,
        ...source.window,
        framesOutputDir: path.join(rootDir, '10_Controle', 'performance_qc', 'requalification', take.id),
        sceneKind: sc.requiresLipSync === false ? 'instrumental' : 'vocal',
        referenceImagePaths: source.framePath ? [source.framePath] : [],
        multimodalReviewer: this.requalifyReviewerForTests,
      })
      const approved = isPerformanceQcApproved(qc.decision)
      // A inspeção CPU resolve a rejeição técnica. O novo take pendente ainda exige aprovação visual/humana.
      const current = aiStudioRepository.getSceneAsset(take.id)
      if (!current || current.approvalStatus !== 'rejected' || current.lockedByHuman ||
          current.sha256 !== take.sha256 || current.updatedAt !== take.updatedAt) continue
      aiStudioRepository.updateSceneAssetReview({
        assetId: take.id,
        approvalStatus: approved ? 'pending' : 'rejected',
        qcReport: {
          ...(current.qcReport ?? {}),
          previousPerformanceQc: pq,
          performanceQc: {
            decision: qc.decision,
            approvalSource: null,
            failingCodes: qc.failingCodes,
            notEvaluatedCriteria: qc.notEvaluatedCriteria,
            evaluatedCriteria: qc.evaluatedCriteria,
            multimodalReview: qc.multimodalReview,
            subjectiveAiAssessment: qc.report.subjectiveAiAssessment,
            limitations: qc.limitations,
            overallGateStatus: qc.report.overallGateStatus,
            automatedMetrics: qc.report.automatedMetrics,
            qcRuleVersion: PERFORMANCE_QC_RULE_VERSION,
            requalifiedAt: new Date().toISOString(),
            requalifiedFromCodes: codes,
          },
        },
      })
      logger.info('ai_studio.performance_requalify.done', {
        runId,
        sceneId: take.sceneId,
        version: take.version,
        previousCodes: codes,
        decision: qc.decision,
        failingCodes: qc.failingCodes,
      })
      requalified.push(take.sceneId)
    }
    if (requalified.length > 0) this.emitRunUpdated(run.id, ownerUserId)
    return requalified
  }

  /** Testes injetam um revisor (padrão em testes: nenhum). */
  requalifyReviewerForTests: PerformanceMultimodalReviewer | null = null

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
        this.activeTaskByQueue[queue] = task
        try {
          await task.fn()
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err)
          logger.error('ai_studio.queue.task_crashed', {
            queue,
            runId: task.runId,
            taskId: task.id,
            error: errMsg,
          })
          if (task.jobId) {
            const cur = defaultAiStudioAsyncJobManager.getJob(task.jobId)
            if (cur && cur.status !== 'failed' && cur.status !== 'completed') {
              await defaultAiStudioAsyncJobManager
                .failJob({
                  jobId: task.jobId,
                  errorCode: 'QUEUE_TASK_CRASHED',
                  errorMessage: errMsg,
                })
                .catch(() => undefined)
            }
          }
          aiStudioRepository.updateRunStatus(task.runId, {
            status: 'recoverable_error',
            productionState: task.targetRefId ? 'reference_review' : 'failed',
            lastCheckpointStep: 'queue_task_crashed',
            errorMessage: errMsg,
          })
          this.emitJobUpdated(task.runId, task.id, 'failed', errMsg)
          this.emitRunUpdated(task.runId, task.ownerUserId)
        } finally {
          this.activeTaskByQueue[queue] = null
        }
      }
    } finally {
      this.activeTaskByQueue[queue] = null
      this.runningQueues[queue] = false
    }
  }

  pauseRun(runId: string, ownerUserId: string) {
    this.assertRunAccess(runId, ownerUserId)
    this.pausedRuns.add(runId)
    this.clearAutonomousAdvanceTimer(runId)
    const activeConceptAbort = this.creativeConceptsAbortByRun.get(runId)
    if (activeConceptAbort) {
      activeConceptAbort.abort()
    }
    const activeStoryboardAbort = this.storyboardPlanningAbortByRun.get(runId)
    if (activeStoryboardAbort) {
      activeStoryboardAbort.abort()
    }
    this.flowGovernor.pauseRun(runId)
    this.comfyCoordinator.pauseRun(runId)
    if (this.referenceBatchService.isBatchRunning(runId)) {
      this.referenceBatchService.pauseBatch(runId, ownerUserId)
    }
    if (this.sceneFrameBatchService.isBatchRunning(runId)) {
      this.sceneFrameBatchService.pauseBatch(runId, ownerUserId)
    }
    aiStudioRepository.updateRunStatus(runId, { productionState: 'paused', lastCheckpointStep: 'paused_by_user' })
    this.emitRunUpdated(runId, ownerUserId, 'paused')
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  resumeRun(runId: string, ownerUserId: string) {
    const run = this.assertRunAccess(runId, ownerUserId)
    this.ensureSceneAssetAutoSyncBound()
    this.pausedRuns.delete(runId)
    this.autoReconcileResolvedUncertainEntries(runId, ownerUserId)
    aiStudioRepository.updateRunStatus(runId, {
      status: 'producing',
      productionState: 'generating',
      lastCheckpointStep: 'resumed_by_user',
      errorMessage: null,
    })
    this.flowGovernor.resumeRun(runId)
    this.comfyCoordinator.resumeRun(runId)
    this.emitRunUpdated(runId, ownerUserId, 'generating')
    void this.progressiveEditorService
      .reconcileRunTimeline(runId, ownerUserId, { respectPause: false })
      .catch(() => undefined)
    for (const q of ['flow_image', 'flow_video', 'comfy_lipsync'] as ProviderQueueKind[]) {
      void this.drainQueue(q)
    }
    const refBatch = aiStudioRepository.getLatestReferenceBatchByRun(runId, ownerUserId)
    if (
      refBatch &&
      (refBatch.status === 'paused' ||
        (run.autonomyLevel === 'autonomous_bounded' && refBatch.status === 'waiting_human_approval')) &&
      !this.referenceBatchService.isBatchRunning(runId)
    ) {
      void this.referenceBatchService.resumeBatch(runId, ownerUserId).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        logger.warn('ai_studio.resume_run.reference_batch_failed', { runId, error: msg })
        this.emitProductionNotification({
          runId,
          projectName: projectRepository.get(run.projectId)?.name ?? 'Produção',
          kind: 'needs_attention',
          title: 'Não foi possível retomar o lote de referências',
          body: msg,
        })
        this.emitRunUpdated(runId, ownerUserId)
      })
    }
    const frameBatch = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
    if (
      frameBatch &&
      (frameBatch.status === 'paused' ||
        (run.autonomyLevel === 'autonomous_bounded' && frameBatch.status === 'waiting_human_approval')) &&
      !this.sceneFrameBatchService.isBatchRunning(runId)
    ) {
      void this.sceneFrameBatchService.resumeBatch(runId, ownerUserId).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        logger.warn('ai_studio.resume_run.scene_frame_batch_failed', { runId, error: msg })
        this.emitProductionNotification({
          runId,
          projectName: projectRepository.get(run.projectId)?.name ?? 'Produção',
          kind: 'needs_attention',
          title: 'Não foi possível retomar o lote de imagens',
          body: msg,
        })
        this.emitRunUpdated(runId, ownerUserId)
      })
    }
    this.autonomousPerfRecoveryRounds.delete(runId)
    if (run.autonomyLevel === 'autonomous_bounded') {
      this.scheduleAutonomousAdvance(runId, ownerUserId, 'resumed_by_user')
    } else if (
      run.trackId &&
      !run.approvedConceptId &&
      aiStudioRepository.listConcepts(runId).length < 3 &&
      run.lastCheckpointStep === 'paused_by_user' &&
      (run.status === 'analyzing' || run.status === 'planning' || run.status === 'recoverable_error')
    ) {
      void this.startInitialMusicStage(run).catch((error) => {
        logger.warn('ai_studio.initial_music_stage.failed', { runId, error: String(error) })
      })
    }
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  cancelPendingJobs(runId: string, ownerUserId: string) {
    this.assertRunAccess(runId, ownerUserId)
    this.clearAutonomousAdvanceTimer(runId)
    let cancelledCount = 0
    if (this.referenceBatchService.isBatchRunning(runId)) {
      this.referenceBatchService.pauseBatch(runId, ownerUserId)
      cancelledCount += 1
    }
    if (this.sceneFrameBatchService.isBatchRunning(runId)) {
      this.sceneFrameBatchService.cancelBatch(runId, ownerUserId)
      cancelledCount += 1
    }
    cancelledCount += this.flowGovernor.cancelWaiting(runId)
    cancelledCount += this.comfyCoordinator.cancelRun(runId)
    const cancelNowIso = new Date().toISOString()
    for (const q of ['flow_image', 'flow_video', 'comfy_lipsync'] as ProviderQueueKind[]) {
      for (const task of this.queues[q]) {
        if (task.runId === runId && !task.cancelled) {
          task.cancelled = true
          persistentProductionQueueStore.updateItem(task.id, {
            status: 'cancelled',
            finishedAt: cancelNowIso,
            lastError: 'Cancelado pelo usuário.',
          })
          cancelledCount += 1
        }
      }
      this.queues[q] = this.queues[q].filter((t) => !t.cancelled)
      const persistedRemaining = persistentProductionQueueStore.listItems({
        queueKind: q,
        runId,
        statuses: ['queued', 'waiting_retry', 'paused'],
        limit: 200,
      })
      for (const pItem of persistedRemaining) {
        persistentProductionQueueStore.updateItem(pItem.id, {
          status: 'cancelled',
          finishedAt: cancelNowIso,
          lastError: 'Cancelado pelo usuário.',
        })
        cancelledCount += 1
      }
    }
    this.emitRunUpdated(runId, ownerUserId)
    return { cancelledCount, snapshot: this.getWorkspaceSnapshot(runId, ownerUserId) }
  }

  /**
   * Marca manualmente uma produção como finalizada (100%), encerrando com segurança
   * filas/lotes pendentes sem remover nenhuma mídia ou arquivo local e movendo-a
   * para a aba "Projetos finalizados" do Clipe com IA.
   */
  finalizeRun(runId: string, ownerUserId: string) {
    this.assertRunAccess(runId, ownerUserId)
    this.pausedRuns.add(runId)
    this.clearAutonomousAdvanceTimer(runId)
    const activeConceptAbort = this.creativeConceptsAbortByRun.get(runId)
    if (activeConceptAbort) {
      activeConceptAbort.abort()
    }
    const activeStoryboardAbort = this.storyboardPlanningAbortByRun.get(runId)
    if (activeStoryboardAbort) {
      activeStoryboardAbort.abort()
    }
    this.flowGovernor.pauseRun(runId)
    this.flowGovernor.cancelWaiting(runId)
    this.comfyCoordinator.cancelRun(runId, {
      reason: 'Produção finalizada pelo usuário.',
      abortInFlightProvisioning: true,
    })
    if (this.referenceBatchService.isBatchRunning(runId)) {
      this.referenceBatchService.pauseBatch(runId, ownerUserId)
    }
    if (this.sceneFrameBatchService.isBatchRunning(runId)) {
      this.sceneFrameBatchService.cancelBatch(runId, ownerUserId)
    }
    const finalizeNowIso = new Date().toISOString()
    for (const q of ['flow_image', 'flow_video', 'comfy_lipsync'] as ProviderQueueKind[]) {
      for (const task of this.queues[q]) {
        if (task.runId === runId && !task.cancelled) {
          task.cancelled = true
          persistentProductionQueueStore.updateItem(task.id, {
            status: 'cancelled',
            finishedAt: finalizeNowIso,
            lastError: 'Produção finalizada pelo usuário.',
          })
        }
      }
      this.queues[q] = this.queues[q].filter((t) => !t.cancelled)
      const persistedRemaining = persistentProductionQueueStore.listItems({
        queueKind: q,
        runId,
        statuses: ['queued', 'paused', 'waiting_retry', 'running'],
        limit: 200,
      })
      for (const pItem of persistedRemaining) {
        persistentProductionQueueStore.updateItem(pItem.id, {
          status: 'cancelled',
          finishedAt: finalizeNowIso,
          lastError: 'Produção finalizada pelo usuário.',
        })
      }
    }
    // Libera reservas locais sem providerJobId (nunca despachadas), mas preserva o custo de uptime
    // caso `ai_studio_runpod_temp_pods` já tenha registrado tempo real faturável para esta produção (INC-GPU-01 L8-C).
    try {
      const ledgerEntries = aiStudioRepository.listCostLedgerByRun(runId)
      const tempPodCost = defaultRunpodTempPodRegistry.sumEstimatedUsdByRunId(runId)
      let podUptimeAttributed = false
      for (const entry of ledgerEntries) {
        if (entry.status === 'reserved' && !entry.providerJobId) {
          const isRunpodEntry =
            entry.toolName.toLowerCase().includes('lipsync') ||
            entry.toolName.toLowerCase().includes('comfy') ||
            entry.toolName.toLowerCase().includes('runpod')
          if (isRunpodEntry && !podUptimeAttributed && tempPodCost.totalEstimatedUsd > 0) {
            podUptimeAttributed = true
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: entry.requestId,
              status: 'committed',
              actualCredits: 0,
              actualUsd: tempPodCost.totalEstimatedUsd,
              errorCode: 'RUN_MANUALLY_FINALIZED_WITH_POD_UPTIME_COST',
            })
          } else {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: entry.requestId,
              status: 'released',
              actualCredits: 0,
              actualUsd: 0,
              errorCode: 'RUN_MANUALLY_FINALIZED_UNUSED_RESERVATION',
            })
          }
        }
      }
    } catch {
      /* best-effort ledger hygiene */
    }
    aiStudioRepository.updateRunStatus(runId, {
      status: 'completed',
      productionState: 'exported',
      lastCheckpointStep: 'manually_finalized',
      errorMessage: null,
    })
    logger.info('ai_studio.run.manually_finalized', { runId, ownerUserId })
    this.emitRunUpdated(runId, ownerUserId, 'exported')
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  /**
   * Reabre uma produção marcada como finalizada, retornando-a para a aba ativa
   * do Clipe com IA sem disparar novas gerações pagas automaticamente.
   */
  reopenRun(runId: string, ownerUserId: string) {
    const run = this.assertRunAccess(runId, ownerUserId)
    this.pausedRuns.delete(runId)
    const hasEditor = Boolean(run.editorProjectId)
    const nextState: AiStudioProductionState = hasEditor ? 'ready_for_review' : 'paused'
    const nextStatus = hasEditor ? 'review' : 'paused'
    aiStudioRepository.updateRunStatus(runId, {
      status: nextStatus,
      productionState: nextState,
      lastCheckpointStep: 'reopened_by_user',
    })
    logger.info('ai_studio.run.reopened', { runId, ownerUserId, nextState })
    this.emitRunUpdated(runId, ownerUserId, nextState)
    return this.getWorkspaceSnapshot(runId, ownerUserId)
  }

  /**
   * Exclui com segurança uma produção (`runId`) do banco local, cancelando filas pendentes e preservando
   * integralmente identidades permanentes do artista (`CharacterSheet`/`BandSheet`).
   * - Bloqueia exclusão caso haja um lote ComfyUI/GPU ativo em execução para esta produção (proteção contra Pod órfão).
   * - Por padrão mantém os arquivos locais em disco intactos (`deleteDiskFolder = false`).
   * - Quando o usuário solicita explicitamente `deleteDiskFolder: true`, valida guardas rígidos de caminho e envia
   *   a pasta para a Lixeira do sistema (`shell.trashItem`), jamais usando exclusão irreversível.
   */
  async deleteProductionRun(
    runId: string,
    ownerUserId: string,
    opts: {
      deleteDiskFolder?: boolean
      deleteLinkedProject?: boolean
      trashFolder?: (targetPath: string) => Promise<void>
    } = {},
  ): Promise<{
    deleted: boolean
    runId: string
    projectId: string
    projectName: string
    deletedLinkedProject: boolean
    trashedDiskFolder: boolean
    preservedArtistIdentity: true
  }> {
    const run = this.assertRunAccess(runId, ownerUserId)
    const comfySnap = this.comfyCoordinator.getSnapshot()
    if (
      comfySnap.running &&
      (comfySnap.activeRunId === runId || comfySnap.activeWorkers.some((w) => w.runId === runId))
    ) {
      throw new Error(
        'Não é possível excluir enquanto esta produção está renderizando ativamente em uma GPU ComfyUI/RunPod. Aguarde o término do lote ou cancele a GPU antes de excluir.',
      )
    }

    const project = projectRepository.get(run.projectId)
    const projectName = project?.name ?? run.projectId
    const folderPath = project?.projectFolderPath?.trim() ? path.resolve(project.projectFolderPath) : null

    // Cancela lotes locais e tarefas enfileiradas desta produção antes da remoção
    try {
      this.referenceBatchService.cancelBatch(runId, ownerUserId)
    } catch {
      /* sem lote de referências ativo */
    }
    try {
      this.sceneFrameBatchService.cancelBatch(runId, ownerUserId)
    } catch {
      /* sem lote de frames ativo */
    }
    this.flowGovernor.pauseRun(runId)
    this.comfyCoordinator.cancelRun(runId, {
      reason: 'Produção excluída pelo usuário.',
      abortInFlightProvisioning: true,
    })
    for (const q of Object.keys(this.queues) as ProviderQueueKind[]) {
      for (const task of this.queues[q]) {
        if (task.runId === runId) task.cancelled = true
      }
      this.queues[q] = this.queues[q].filter((t) => t.runId !== runId)
    }
    const timer = this.autonomousAdvanceTimers.get(runId)
    if (timer) {
      clearTimeout(timer)
      this.autonomousAdvanceTimers.delete(runId)
    }

    const cascade = aiStudioRepository.deleteRunCascade(runId, ownerUserId)
    if (!cascade.deleted) {
      throw new Error('Produção não encontrada ou sem permissão para exclusão.')
    }

    let deletedLinkedProject = false
    if (cascade.remainingProjectRuns === 0 && opts.deleteLinkedProject !== false) {
      if (cascade.editorProjectId) {
        try {
          editorRepository.removeProject(cascade.editorProjectId)
        } catch {
          /* editor já removido */
        }
      }
      try {
        const { removeProjectEverywhere } = await import('../production/projectRemoval')
        deletedLinkedProject = await removeProjectEverywhere(run.projectId)
      } catch {
        deletedLinkedProject = false
      }
    }

    let trashedDiskFolder = false
    if (opts.deleteDiskFolder && folderPath && fs.existsSync(folderPath)) {
      const normalized = path.resolve(folderPath).toLowerCase()
      const segments = normalized.split(path.sep).filter(Boolean)
      const protectedDirs = [
        path.resolve(process.cwd()).toLowerCase(),
        path.resolve(path.dirname(getDatabasePath())).toLowerCase(),
        'c:\\projetos',
        'c:\\projetos\\atlasstudio',
        'c:\\projetos\\atlasstudio-dev',
        'c:\\projetos\\atlasstudio-wt-unified',
        'c:\\projetos\\atlasstudio-piloto',
        'c:\\projetos\\flowpilot-v015',
        'd:\\projetos',
        'd:\\projetos\\atlasstudio',
        'd:\\projetos\\atlasstudio-dev',
        'd:\\projetos\\atlasstudio-wt-unified',
        'd:\\projetos\\atlasstudio-piloto',
        'd:\\projetos\\flowpilot-v015',
        'd:\\atlasstudio-creativeruntime',
        'd:\\canais youtube',
        'd:\\atlasbackups',
      ]
      const artistProfiles = aiStudioRepository.listAllArtistProfiles(ownerUserId)
      const containsPermanentIdentity = artistProfiles.some((p) => {
        const paths = [p.primaryOfficialImagePath, p.permanentCharacterSheetPath, p.permanentBandSheetPath].filter(Boolean) as string[]
        return paths.some((img) => path.resolve(img).toLowerCase().startsWith(`${normalized}${path.sep}`))
      })

      const isSafe =
        fs.statSync(folderPath).isDirectory() &&
        segments.length >= 3 &&
        !protectedDirs.some((pd) => normalized === pd || pd.startsWith(`${normalized}${path.sep}`)) &&
        !containsPermanentIdentity

      if (isSafe) {
        try {
          if (opts.trashFolder) {
            await opts.trashFolder(folderPath)
            trashedDiskFolder = true
          } else {
            const electronMod = await import('electron').catch(() => null)
            if (electronMod?.shell?.trashItem) {
              await electronMod.shell.trashItem(folderPath)
              trashedDiskFolder = true
            }
          }
        } catch (err) {
          logger.warn('ai_studio.delete_run.trash_folder_failed', {
            runId,
            folderPath,
            error: err instanceof Error ? err.message : String(err),
          })
        }
      } else {
        logger.warn('ai_studio.delete_run.trash_folder_blocked_safety', {
          runId,
          folderPath,
          containsPermanentIdentity,
        })
      }
    }

    this.flowGovernor.resumeRun(runId)
    this.comfyCoordinator.resumeRun(runId)
    logger.info('ai_studio.run.deleted', {
      runId,
      projectId: run.projectId,
      projectName,
      deletedLinkedProject,
      trashedDiskFolder,
    })
    this.emitRunUpdated(runId, ownerUserId)

    return {
      deleted: true,
      runId,
      projectId: run.projectId,
      projectName,
      deletedLinkedProject,
      trashedDiskFolder,
      preservedArtistIdentity: true,
    }
  }

  /** Estado global da fábrica multiprojeto (governador Flow + fila persistente ComfyUI/RunPod + tempos por etapa + autonomia do runtime). */
  getFactoryStatus(): {
    flowGovernor: ReturnType<FlowDispatchGovernor['getSnapshot']>
    comfyQueue: ComfyMultiProjectQueueSnapshot
    flowStageTimings: FlowStageTimingsSnapshot
    runtimeAutonomy: AutonomousRuntimeReadinessReport
    recentDiagnostics: OperationalDiagnosticRecord[]
  } {
    return {
      flowGovernor: this.flowGovernor.getSnapshot(),
      comfyQueue: this.comfyCoordinator.getSnapshot(),
      flowStageTimings: sharedFlowStageTimings.getSnapshot(),
      runtimeAutonomy: evaluateAutonomousRuntimeReadiness({
        hasOrchestrator: true,
        hasFlowGovernor: Boolean(this.flowGovernor),
        hasComfyCoordinator: Boolean(this.comfyCoordinator),
        hasPersistentQueueStore: Boolean(persistentProductionQueueStore),
        hasReferenceBatchService: Boolean(this.referenceBatchService),
        hasSceneFrameBatchService: Boolean(this.sceneFrameBatchService),
        hasNativeTimelineAndExport: true,
        hasDiagnosticsRegistry: Boolean(sharedOperationalDiagnostics),
      }),
      recentDiagnostics: sharedOperationalDiagnostics.list({ limit: 25 }),
    }
  }

  /** Monitoramento real de armazenamento por produção + sugestões de limpeza não-destrutivas (Seção 10). */
  getStorageOverview(
    ownerUserId: string,
    opts: { overrideFreeBytes?: number; overrideTotalBytes?: number } = {},
  ): StorageOverviewReport {
    const runs = aiStudioRepository.listAllRuns(ownerUserId)
    const primaryStorageDir = path.dirname(getDatabasePath())
    return inspectAllProductionsStorage({
      primaryStorageDir,
      runs: runs.map((r) => {
        const proj = projectRepository.get(r.projectId)
        return {
          runId: r.id,
          projectId: r.projectId,
          projectName: proj?.name ?? r.projectId,
          projectFolderPath: proj?.projectFolderPath ?? null,
        }
      }),
      overrideFreeBytes: opts.overrideFreeBytes,
      overrideTotalBytes: opts.overrideTotalBytes,
    })
  }

  /** Diagnósticos estruturados correlacionados por produção, cena e job (Seção 9). */
  getOperationalDiagnostics(
    ownerUserId: string,
    filter: { runId?: string; sceneId?: string; jobId?: string; limit?: number } = {},
  ): OperationalDiagnosticRecord[] {
    if (filter.runId) {
      this.assertRunAccess(filter.runId, ownerUserId)
    }
    return sharedOperationalDiagnostics.list(filter)
  }

  setComfyQueuePriority(itemId: string, priority: number) {
    return this.comfyCoordinator.setPriority(itemId, priority)
  }

  cancelComfyQueueItem(itemId: string): boolean {
    return this.comfyCoordinator.cancelItem(itemId)
  }

  /**
   * Diagnóstico e recuperação segura de produção estagnada (Seções 8 e 12):
   * - Reconcilia produções antigas ou presas em estados contraditórios (ex.: "O Muro Caiu": `waiting_human_approval`,
   *   `partial_error`, itens `failed` em fila com `attempts < maxAttempts`, jobs `interrupted_recoverable` órfãos,
   *   cenas prontas fora da fila do ComfyUI e mídias provisórias na timeline).
   * - Respeita estritamente produções pausadas ou canceladas pelo usuário.
   * - Nunca executa regeneração indiscriminada nem entra em loop infinito.
   */
  async diagnoseAndRecoverStagnantRun(
    runId: string,
    ownerUserId: string,
    opts: { executeRecovery?: boolean; trigger?: string } = {},
  ): Promise<{
    runId: string
    stagnant: boolean
    skippedReason: string | null
    reconciledOrphanJobsCount: number
    reconciledQueueItemsCount: number
    recoveredActions: string[]
    advanceOutcome: { action: string; detail?: string } | null
    operationalStatus: CanonicalRunOperationalStatus
  }> {
    const rawRun = this.assertRunAccess(runId, ownerUserId)
    const isUserPaused =
      this.pausedRuns.has(rawRun.id) ||
      rawRun.productionState === 'paused' ||
      rawRun.lastCheckpointStep === 'paused_by_user'
    const isCancelled = rawRun.status === 'cancelled' || rawRun.lastCheckpointStep === 'cancelled_by_user'

    if (isCancelled) {
      return {
        runId,
        stagnant: false,
        skippedReason: 'cancelled_by_user',
        reconciledOrphanJobsCount: 0,
        reconciledQueueItemsCount: 0,
        recoveredActions: [],
        advanceOutcome: null,
        operationalStatus: resolveCanonicalRunOperationalStatus({
          autonomyLevel: rawRun.autonomyLevel,
          productionState: rawRun.productionState ?? 'cancelled',
          isCancelled: true,
        }),
      }
    }
    if (isUserPaused) {
      return {
        runId,
        stagnant: false,
        skippedReason: 'paused_by_user',
        reconciledOrphanJobsCount: 0,
        reconciledQueueItemsCount: 0,
        recoveredActions: [],
        advanceOutcome: null,
        operationalStatus: resolveCanonicalRunOperationalStatus({
          autonomyLevel: rawRun.autonomyLevel,
          productionState: rawRun.productionState ?? 'paused',
          lastCheckpointStep: rawRun.lastCheckpointStep,
          isUserPaused: true,
        }),
      }
    }
    if (rawRun.productionState === 'exported') {
      return {
        runId,
        stagnant: false,
        skippedReason: 'already_exported',
        reconciledOrphanJobsCount: 0,
        reconciledQueueItemsCount: 0,
        recoveredActions: [],
        advanceOutcome: null,
        operationalStatus: resolveCanonicalRunOperationalStatus({
          autonomyLevel: rawRun.autonomyLevel,
          productionState: rawRun.productionState,
          hasFinalExport: true,
        }),
      }
    }

    const run = this.reconcileStaleGeneratingRun(rawRun, ownerUserId, { aggressive: false })
    const recoveredActions: string[] = []
    let reconciledOrphanJobsCount = 0
    let reconciledQueueItemsCount = 0

    const hasInMemoryWork =
      this.hasActiveOrQueuedTaskForRun(run.id) ||
      this.referenceBatchService.isBatchRunningInProcess(run.id) ||
      this.sceneFrameBatchService.isBatchRunning(run.id) ||
      this.comfyCoordinator.hasPendingOrRunningForRun(run.id) ||
      this.hasInFlightOperationForRun(run.id)

    // 1. Limpa jobs `interrupted_recoverable` órfãos quando não há executor ativo em memória
    if (!hasInMemoryWork) {
      const dbJobs = defaultAiStudioAsyncJobManager.listJobsByRun(run.id, ownerUserId)
      for (const job of dbJobs) {
        if (job.status === 'interrupted_recoverable') {
          await defaultAiStudioAsyncJobManager
            .failJob({
              jobId: job.jobId,
              errorCode: 'RECONCILED_INTERRUPTED_JOB_NO_MEDIA',
              errorMessage:
                'Job interrompido em execução anterior reconciliado automaticamente sem duplicação.',
            })
            .catch(() => undefined)
          reconciledOrphanJobsCount += 1
        }
      }
      if (reconciledOrphanJobsCount > 0) {
        recoveredActions.push(`Reconciliados ${reconciledOrphanJobsCount} job(s) interrompido(s) órfão(s).`)
      }

      // 2. Reconcilia itens órfãos na fila persistente (`failed` com erro transitório de GPU ou `waiting_retry` vencido)
      const queueItems = persistentProductionQueueStore.listItems({ runId: run.id, limit: 100 })
      const nowMs = Date.now()
      for (const qi of queueItems) {
        const isExpiredWaitingRetry =
          qi.status === 'waiting_retry' &&
          (!qi.nextAttemptAt || Date.parse(qi.nextAttemptAt) <= nowMs)
        const isStaleTransientComfyFail =
          qi.queueKind === 'comfy_lipsync' &&
          qi.status === 'failed' &&
          qi.attempts < qi.maxAttempts &&
          /host\s+sem\s+capacidade|n[aã]o\s+h[aá]\s+gpu\s+livre|respondeu\s+404|nenhum\s+pod\s+runpod|does\s+not\s+have\s+the\s+resources|insufficient\s+capacity|no\s+instances\s+available/i.test(
            qi.lastError ?? '',
          )
        if (isExpiredWaitingRetry || isStaleTransientComfyFail) {
          persistentProductionQueueStore.updateItem(qi.id, {
            status: 'cancelled',
            finishedAt: new Date().toISOString(),
            lastError: `Reconciliado automaticamente para novo despacho limpo: ${qi.lastError ?? qi.status}`,
          })
          reconciledQueueItemsCount += 1
        }
      }
      if (reconciledQueueItemsCount > 0) {
        recoveredActions.push(`Limpos ${reconciledQueueItemsCount} item(ns) estagnado(s) na fila persistente.`)
      }
    }

    // 3. Reconcilia lote de frames (reaproveita versões válidas já aprovadas em disco, ex.: I04 v1)
    const frameBatch = this.sceneFrameBatchService.getReconciledBatch(run.id, ownerUserId)
    const scenes = aiStudioRepository.listStoryboardScenes(run.id, ownerUserId)
    const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
    const counters = computeCanonicalProductionCounters({
      scenes,
      assets,
      hasEditorProject: Boolean(run.editorProjectId),
      fileExists: (p) => fs.existsSync(p),
    })

    // 4. Reconcilia timeline progressiva incrementalmente (sem reconstruir edições manuais)
    if (scenes.length > 0) {
      await this.progressiveEditorService
        .reconcileRunTimeline(run.id, ownerUserId, { respectPause: true })
        .catch(() => undefined)
      recoveredActions.push('Timeline progressiva reconciliada incrementalmente.')
    }

    const refGraphForStagnation = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    const hasPendingReferenceWork =
      scenes.length === 0 &&
      Boolean(refGraphForStagnation) &&
      Object.values(refGraphForStagnation!.graph.nodes).some(
        (n) => isRequiredInitialReferenceNode(n) && n.status !== 'approved',
      )
    const hasPendingMediaWork =
      hasPendingReferenceWork ||
      (scenes.length > 0 &&
        (counters.framesApproved < counters.totalScenes ||
          counters.videosApproved < counters.totalScenes ||
          !counters.editingReadyForFinalExport))
    const stagnant = !hasInMemoryWork && hasPendingMediaWork

    let advanceOutcome: { action: string; detail?: string } | null = null
    if (
      stagnant &&
      opts.executeRecovery !== false &&
      run.autonomyLevel === 'autonomous_bounded'
    ) {
      try {
        advanceOutcome = await this.advanceAutonomousPipeline(
          run.id,
          ownerUserId,
          opts.trigger ?? 'stagnation_recovery',
        )
        recoveredActions.push(`Recuperação autônoma executada: ${advanceOutcome.action}${advanceOutcome.detail ? ` (${advanceOutcome.detail})` : ''}`)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        recoveredActions.push(`Recuperação adiada: ${msg}`)
      }
    }

    const isRecoveryActiveNow =
      hasInMemoryWork ||
      advanceOutcome?.action === 'references_started' ||
      advanceOutcome?.action === 'references_resumed' ||
      advanceOutcome?.action === 'frames_started' ||
      advanceOutcome?.action === 'frames_resumed' ||
      advanceOutcome?.action === 'performances_started' ||
      advanceOutcome?.action === 'resume_scheduled' ||
      advanceOutcome?.action === 'waiting_performances'
    const recoveryExhausted = advanceOutcome?.action === 'needs_attention'
    const operationalStatus = resolveCanonicalRunOperationalStatus({
      autonomyLevel: run.autonomyLevel,
      productionState: run.productionState ?? 'generating',
      lastCheckpointStep: run.lastCheckpointStep,
      hasActiveFrameRecovery:
        this.referenceBatchService.isBatchRunning(run.id) ||
        this.sceneFrameBatchService.isBatchRunning(run.id) ||
        advanceOutcome?.action === 'references_started' ||
        advanceOutcome?.action === 'references_resumed' ||
        advanceOutcome?.action === 'frames_started' ||
        advanceOutcome?.action === 'frames_resumed',
      hasActiveVideoRecovery:
        this.comfyCoordinator.hasPendingOrRunningForRun(run.id) ||
        advanceOutcome?.action === 'performances_started' ||
        advanceOutcome?.action === 'waiting_performances',
      hasScheduledAutoRetry:
        isRecoveryActiveNow || Boolean(frameBatch?.nextAutoResumeAt) || this.autonomousAdvanceTimers.has(run.id),
      recoveryExhausted,
      recoveryExhaustedMessage: recoveryExhausted ? (advanceOutcome?.detail ?? null) : null,
      editingReadyForFinalExport: counters.editingReadyForFinalExport,
    })

    return {
      runId: run.id,
      stagnant,
      skippedReason: null,
      reconciledOrphanJobsCount,
      reconciledQueueItemsCount,
      recoveredActions,
      advanceOutcome,
      operationalStatus,
    }
  }

  /**
   * Executa varredura do watchdog global da fila do Google Flow:
   * - colhe leases expirados / slots órfãos;
   * - reconcilia vínculos de projeto remoto (`ai_studio_flow_project_bindings`);
   * - higieniza lotes/filas residuais em produções já concluídas;
   * - detecta jobs locais/remotos estagnados sem reenvio pago cego (fail-closed).
   */
  async runFlowQueueWatchdogSweep(opts: {
    provider?: FlowWatchdogProvider | null
    currentAccountId?: string | null
    cancelStagnantUnstartedQueuedJobs?: boolean
    verifyRemoteProjectAccessibility?: boolean
  } = {}): Promise<FlowWatchdogSweepReport> {
    const watchdog = new FlowGlobalQueueWatchdogService()
    return watchdog.runSweep({
      provider: opts.provider ?? null,
      currentAccountId: opts.currentAccountId ?? null,
      cancelStagnantUnstartedQueuedJobs: Boolean(opts.cancelStagnantUnstartedQueuedJobs),
      verifyRemoteProjectAccessibility: Boolean(opts.verifyRemoteProjectAccessibility),
    })
  }

  /**
   * Recuperação automática no boot (Seção 18):
   * 1. Restaura itens `running` das filas persistentes sem duplicar gerações já concluídas;
   * 2. Higieniza produções já concluídas/finalizadas (`completed`/`exported`/`manually_finalized`)
   *    para que lotes antigos nunca continuem fazendo polling no FlowPilot;
   * 3. Reconcilia vínculos canônicos `ai_studio_flow_project_bindings`, lotes interrompidos por reinicialização
   *    (`pauseReason === 'restart_interrupted'` ou `'provider_unavailable'`) e produções autônomas estagnadas;
   * 4. IGNORA estritamente produções pausadas ou canceladas pelo usuário (`pauseReason === 'user'` ou `paused_by_user`).
   */
  private bootRestoreInFlight: Promise<{
    recoveredComfyItems: number
    resumedReferenceBatches: string[]
    resumedSceneFrameBatches: string[]
    skippedUserPausedRuns: string[]
    skippedCompletedRuns: string[]
    watchdogReport: FlowWatchdogSweepReport
  }> | null = null

  async restorePersistedQueuesOnBoot(opts: {
    autoResumeInterruptedBatches?: boolean
    watchdogProvider?: FlowWatchdogProvider | null
    currentAccountId?: string | null
    cancelStagnantUnstartedQueuedJobs?: boolean
  } = {}): Promise<{
    recoveredComfyItems: number
    resumedReferenceBatches: string[]
    resumedSceneFrameBatches: string[]
    skippedUserPausedRuns: string[]
    skippedCompletedRuns: string[]
    watchdogReport: FlowWatchdogSweepReport
  }> {
    if (this.bootRestoreInFlight) {
      return this.bootRestoreInFlight
    }
    const execPromise = this.restorePersistedQueuesOnBootInternal(opts).finally(() => {
      if (this.bootRestoreInFlight === execPromise) {
        this.bootRestoreInFlight = null
      }
    })
    this.bootRestoreInFlight = execPromise
    return execPromise
  }

  private createDefaultReadOnlyFlowWatchdogProvider(): FlowWatchdogProvider | null {
    const injected = this.executor.getInjectedFlowProvider() as FlowWatchdogProvider | null
    if (injected) return injected
    const isolation = resolveAtlasInstanceIsolation()
    if (isolation.mode === 'isolated_test' || !isolation.allowLiveFlowPilotMutation) {
      return null
    }
    try {
      return new FlowPilotHttpProvider(() => ({
        httpUrl: DEFAULT_FLOWPILOT_HTTP_URL,
      })) as unknown as FlowWatchdogProvider
    } catch {
      return null
    }
  }

  private ensurePeriodicFlowWatchdogRunning(): void {
    if (this.periodicWatchdogTimer || process.env.VITEST === 'true') return
    const isolation = resolveAtlasInstanceIsolation()
    if (isolation.mode === 'isolated_test' || !isolation.allowBootQueueAutoRestore) return
    this.periodicWatchdogTimer = setInterval(() => {
      if (this.periodicWatchdogInFlight) return
      const activeRuns = persistentProductionQueueStore
        .listRecentRunsForBootRecovery(40)
        .filter(
          (r) =>
            r.productionState !== 'exported' &&
            r.productionState !== 'paused' &&
            r.lastCheckpointStep !== 'paused_by_user' &&
            r.lastCheckpointStep !== 'manually_finalized' &&
            r.lastCheckpointStep !== 'cancelled_by_user' &&
            r.lastCheckpointStep !== 'reopened_by_user',
        )
      if (activeRuns.length === 0) return
      this.periodicWatchdogInFlight = true
      void this.runFlowQueueWatchdogSweep({
        provider: this.createDefaultReadOnlyFlowWatchdogProvider(),
        cancelStagnantUnstartedQueuedJobs: false,
      })
        .catch(() => undefined)
        .finally(() => {
          this.periodicWatchdogInFlight = false
        })
    }, 120_000)
    this.periodicWatchdogTimer.unref?.()
  }

  stopPeriodicFlowWatchdog(): void {
    if (this.periodicWatchdogTimer) {
      clearInterval(this.periodicWatchdogTimer)
      this.periodicWatchdogTimer = null
    }
  }

  private async restorePersistedQueuesOnBootInternal(opts: {
    autoResumeInterruptedBatches?: boolean
    watchdogProvider?: FlowWatchdogProvider | null
    currentAccountId?: string | null
    cancelStagnantUnstartedQueuedJobs?: boolean
  } = {}): Promise<{
    recoveredComfyItems: number
    resumedReferenceBatches: string[]
    resumedSceneFrameBatches: string[]
    skippedUserPausedRuns: string[]
    skippedCompletedRuns: string[]
    watchdogReport: FlowWatchdogSweepReport
  }> {
    this.ensureSceneAssetAutoSyncBound()
    // Serializa após a reconciliação de Pods órfãos no boot para evitar corrida com bindings antigos (INC-GPU-01 L9-A)
    await defaultComfyLipsyncService.waitForBootOrphanRecovery()
    const recoveredComfy = this.comfyCoordinator.recoverOnBoot({
      autoStart: opts.autoResumeInterruptedBatches !== false,
    })
    persistentProductionQueueStore.recoverRunningItemsOnBoot('flow_image')
    persistentProductionQueueStore.recoverRunningItemsOnBoot('flow_video')

    const effectiveWatchdogProvider =
      opts.watchdogProvider !== undefined
        ? opts.watchdogProvider
        : process.env.VITEST === 'true'
          ? null
          : this.createDefaultReadOnlyFlowWatchdogProvider()

    const watchdogReport = await this.runFlowQueueWatchdogSweep({
      provider: effectiveWatchdogProvider,
      currentAccountId: opts.currentAccountId ?? null,
      cancelStagnantUnstartedQueuedJobs: Boolean(opts.cancelStagnantUnstartedQueuedJobs),
    })

    if (opts.autoResumeInterruptedBatches !== false && process.env.VITEST !== 'true') {
      this.ensurePeriodicFlowWatchdogRunning()
    }

    const resumedReferenceBatches: string[] = []
    const resumedSceneFrameBatches: string[] = []
    const skippedUserPausedRuns: string[] = []
    const skippedCompletedRuns: string[] = []

    const recentRuns = persistentProductionQueueStore.listRecentRunsForBootRecovery(80)
    for (const run of recentRuns) {
      const fullRunRow = aiStudioRepository.getRun(run.id)
      // Classifica e persiste a fase real (v75) de TODAS as produções existentes no boot
      // (inclusive concluídas e pausadas manualmente), sem remover pausas nem disparar gerações.
      if (fullRunRow) {
        try {
          this.evaluateAndPersistRunStoryboardPhase(run.id, run.ownerUserId, {
            run: fullRunRow,
            persist: true,
          })
        } catch {
          /* best-effort phase classification */
        }
      }
      if (
        fullRunRow?.status === 'completed' ||
        run.productionState === 'exported' ||
        run.lastCheckpointStep === 'manually_finalized'
      ) {
        skippedCompletedRuns.push(run.id)
        continue
      }
      if (
        run.productionState === 'paused' ||
        run.lastCheckpointStep === 'paused_by_user' ||
        fullRunRow?.status === 'cancelled' ||
        run.lastCheckpointStep === 'cancelled_by_user'
      ) {
        skippedUserPausedRuns.push(run.id)
        continue
      }
      if (fullRunRow?.projectId) {
        backfillFlowProjectBindingFromLocalState({
          runId: run.id,
          projectId: fullRunRow.projectId,
          ownerUserId: run.ownerUserId,
          accountId: opts.currentAccountId ?? null,
        })
      }
      // Reconcilia sempre a montagem progressiva local no Editor após reinicialização (sem custo e preservando edições manuais)
      try {
        await this.progressiveEditorService.reconcileRunTimeline(run.id, run.ownerUserId, {
          respectPause: true,
        })
      } catch (err) {
        logger.warn('ai_studio.boot_recovery.progressive_editor_reconcile_failed', {
          runId: run.id,
          error: err instanceof Error ? err.message : String(err),
        })
      }
      if (opts.autoResumeInterruptedBatches === false) {
        continue
      }
      try {
        this.autoReconcileResolvedUncertainEntries(run.id, run.ownerUserId)
        await this.executor
          .getFlowSceneService()
          .reconcilePendingLedgerEntriesWithRemoteJobs(run.id)
          .catch(() => undefined)
        const refreshedBootRun = aiStudioRepository.getRun(run.id)
        if (refreshedBootRun) {
          this.reconcileStaleGeneratingRun(refreshedBootRun, run.ownerUserId, { aggressive: false })
        }
      } catch {
        /* best-effort boot reconciliation */
      }
      const refBatch = this.referenceBatchService.getReconciledBatch(run.id, run.ownerUserId)
      if (
        refBatch &&
        refBatch.status === 'paused' &&
        (refBatch.pauseReason === 'restart_interrupted' || refBatch.pauseReason === 'provider_unavailable')
      ) {
        try {
          await this.referenceBatchService.resumeBatch(run.id, run.ownerUserId)
          resumedReferenceBatches.push(run.id)
        } catch (err) {
          logger.warn('ai_studio.boot_recovery.ref_batch_resume_deferred', {
            runId: run.id,
            error: err instanceof Error ? err.message : String(err),
          })
          if (process.env.VITEST !== 'true') {
            const retryTimer = setTimeout(() => {
              if (!this.pausedRuns.has(run.id) && !this.referenceBatchService.isBatchRunning(run.id)) {
                void this.referenceBatchService.resumeBatch(run.id, run.ownerUserId).catch(() => undefined)
              }
            }, 30_000)
            retryTimer.unref?.()
          }
        }
      }
      const frameBatch = this.sceneFrameBatchService.getReconciledBatch(run.id, run.ownerUserId)
      // Reavalia e persiste a fase real do Storyboard e a Barreira de Conclusão das Imagens após reinício.
      this.evaluateAndPersistRunStoryboardPhase(run.id, run.ownerUserId, {
        frameBatch,
        persist: true,
      })
      if (
        frameBatch &&
        frameBatch.status === 'paused' &&
        (frameBatch.pauseReason === 'restart_interrupted' || frameBatch.pauseReason === 'provider_unavailable')
      ) {
        try {
          await this.sceneFrameBatchService.resumeBatch(run.id, run.ownerUserId)
          resumedSceneFrameBatches.push(run.id)
        } catch (err) {
          logger.warn('ai_studio.boot_recovery.frame_batch_resume_deferred', {
            runId: run.id,
            error: err instanceof Error ? err.message : String(err),
          })
          if (process.env.VITEST !== 'true') {
            const retryTimer = setTimeout(() => {
              if (!this.pausedRuns.has(run.id) && !this.sceneFrameBatchService.isBatchRunning(run.id)) {
                void this.sceneFrameBatchService.resumeBatch(run.id, run.ownerUserId).catch(() => undefined)
              }
            }, 30_000)
            retryTimer.unref?.()
          }
        }
      }
      // Modo Autônomo: reconcilia estados estagnados/legados e retoma condução contínua sem duplicar etapas já concluídas
      if (
        run.autonomyLevel === 'autonomous_bounded' &&
        run.productionState !== 'exported' &&
        run.lastCheckpointStep !== 'ready_for_editor_review' &&
        !this.pausedRuns.has(run.id)
      ) {
        await this.diagnoseAndRecoverStagnantRun(run.id, run.ownerUserId, {
          executeRecovery: false,
          trigger: 'boot_recovery',
        }).catch(() => undefined)
        this.scheduleAutonomousAdvance(run.id, run.ownerUserId, 'boot_recovery')
      }
    }

    return {
      recoveredComfyItems: recoveredComfy.length,
      resumedReferenceBatches,
      resumedSceneFrameBatches,
      skippedUserPausedRuns,
      skippedCompletedRuns,
      watchdogReport,
    }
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

  resolveEditingDirectorProvider(run: Pick<AiStudioRun, 'productionConfig'>): EditingDirectorProvider {
    if (run.productionConfig?.editingDirectorProvider) {
      return normalizeEditingDirectorProvider(run.productionConfig.editingDirectorProvider, 'manual')
    }
    const primary = normalizePrimaryAiDirectorConfig(run.productionConfig?.primaryAiDirector)
    if (primary?.stageOverrides?.editing?.provider) {
      return primary.stageOverrides.editing.provider
    }
    if (primary?.provider) {
      return primary.provider
    }
    try {
      return normalizeEditingDirectorProvider(
        settingsRepository.get().defaultEditingDirectorProvider,
        'claude',
      )
    } catch {
      return 'claude'
    }
  }

  resolveEditingDirectorAutonomyMode(
    run: Pick<AiStudioRun, 'productionConfig'>,
  ): EditingDirectorAutonomyMode {
    if (run.productionConfig?.editingDirectorAutonomyMode) {
      return normalizeEditingDirectorAutonomyMode(
        run.productionConfig.editingDirectorAutonomyMode,
        'assisted',
      )
    }
    try {
      return normalizeEditingDirectorAutonomyMode(
        settingsRepository.get().defaultEditingDirectorAutonomyMode,
        'assisted',
      )
    } catch {
      return 'assisted'
    }
  }

  /**
   * Resolve o diretor de edição selecionado para uma produção, garantindo que
   * NÃO ocorra troca silenciosa de provedor quando o provedor escolhido estiver indisponível.
   */
  resolveProductionEditingDirector(
    runId: string,
    ownerUserId: string,
    readiness: EditingDirectorReadinessMap,
  ): ResolvedEditingDirectorSelection {
    const run = this.assertRunAccess(runId, ownerUserId)
    return resolveEditingDirectorSelection({
      selectedProvider: this.resolveEditingDirectorProvider(run),
      autonomyMode: this.resolveEditingDirectorAutonomyMode(run),
      readiness,
    })
  }

  updateRunSettings(
    runId: string,
    ownerUserId: string,
    patch: {
      requestedFormat?: AiStudioProductionFormat
      lipsyncWorkflowPreset?: string | null
      lipsyncCutDuration?: AiStudioLipsyncCutDurationConfig | null
      brollResolutionStrategy?: AiStudioBrollResolutionStrategy
      primaryAiDirector?: AiStudioPrimaryDirectorConfig | null
      imageModel?: string | null
      referenceImageModel?: string | null
      sceneImageModel?: string | null
      brollModel?: string | null
      flowModality?: 'auto' | 'free_only' | 'allow_paid'
      flowDownloadQuality?: 'original' | '1080p' | '4k'
      flowImageResolution?: string | null
      flowVideoResolution?: string | null
      autonomyLevel?: AiStudioAutonomyLevel
      finalizationMode?: AiStudioFinalizationMode
      editingDirectorProvider?: EditingDirectorProvider
      editingDirectorAutonomyMode?: EditingDirectorAutonomyMode
      creativeFreedom?: ProductionCreativeFreedomPermissions | null
      sceneGenerationMode?: AiStudioGenerationMode
      referenceGenerationMode?: AiStudioGenerationMode
      userCreativeNotes?: string
    },
  ) {
    const currentRun = this.assertRunAccess(runId, ownerUserId)
    const nextUserCreativeNotes =
      patch.userCreativeNotes !== undefined
        ? normalizeUserCreativeNotes(patch.userCreativeNotes)
        : undefined
    if (
      nextUserCreativeNotes !== undefined &&
      nextUserCreativeNotes !== normalizeUserCreativeNotes(currentRun.userCreativeNotes)
    ) {
      const snap = this.getWorkspaceSnapshot(runId, ownerUserId)
      if (snap.conceptLock?.mode === 'locked_in_progress') {
        throw new Error(`CONCEPT_LOCKED_DURING_GENERATION: ${snap.conceptLock.reasonMessage}`)
      }
    }
    const switchingToManual =
      (patch.sceneGenerationMode === 'manual_flow' && currentRun.sceneGenerationMode !== 'manual_flow') ||
      (patch.referenceGenerationMode === 'manual_flow' && currentRun.referenceGenerationMode !== 'manual_flow')
    if (
      switchingToManual &&
      (this.referenceBatchService.isBatchRunning(runId) || this.sceneFrameBatchService.isBatchRunning(runId))
    ) {
      throw new Error(
        'Há um lote automático do Flow em execução nesta produção. Pause-o antes de mudar para o modo manual.',
      )
    }
    const currentRefModel = resolveRunReferenceImageModel(currentRun)
    const currentSceneModel = resolveRunSceneImageModel(currentRun)
    const legacyImagePatch = patch.imageModel?.trim() || undefined
    const explicitRefPatch = patch.referenceImageModel?.trim() || undefined
    const explicitScenePatch = patch.sceneImageModel?.trim() || undefined

    const nextRefImageModel = explicitRefPatch ?? legacyImagePatch
    const nextSceneImageModel =
      explicitScenePatch ??
      (legacyImagePatch && !currentRun.productionConfig?.sceneImageModel?.trim()
        ? legacyImagePatch
        : undefined)
    const nextImageModelColumn = nextRefImageModel

    const activeJobs = defaultAiStudioAsyncJobManager
      .listJobsByRun(runId, ownerUserId)
      .filter(
        (j) =>
          j.status === 'queued' ||
          j.status === 'running' ||
          j.status === 'awaiting_provider' ||
          j.status === 'downloading' ||
          j.status === 'reconciling',
      )

    // Proteção por faixa: jamais alterar o modelo de um lote/job atualmente em execução naquela faixa
    // (alterações valem apenas para futuras gerações, sem apagar nem substituir mídias já existentes).
    if (legacyImagePatch && legacyImagePatch !== currentRefModel) {
      const latestBatch = aiStudioRepository.getLatestReferenceBatchByRun(runId, ownerUserId)
      const latestFrameBatch = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
      const batchActive =
        this.referenceBatchService.isBatchRunning(runId) ||
        latestBatch?.status === 'running' ||
        this.sceneFrameBatchService.isBatchRunning(runId) ||
        latestFrameBatch?.status === 'running'
      const activeImageJobs = activeJobs.filter((j) => j.toolName === 'flow_generate_image')
      if (batchActive || activeImageJobs.length > 0 || this.runningQueues.flow_image) {
        throw new Error(
          'Não é possível alterar o modelo de geração de imagens enquanto há um lote ou geração em andamento. Pause ou aguarde a conclusão antes de trocar o modelo.',
        )
      }
    } else {
      if (explicitRefPatch && explicitRefPatch !== currentRefModel) {
        const latestBatch = aiStudioRepository.getLatestReferenceBatchByRun(runId, ownerUserId)
        const refBatchActive =
          this.referenceBatchService.isBatchRunning(runId) || latestBatch?.status === 'running'
        const activeRefJobs = activeJobs.filter(
          (j) => j.toolName === 'flow_generate_image' && Boolean(j.targetRefId),
        )
        if (refBatchActive || activeRefJobs.length > 0) {
          throw new Error(
            'Não é possível alterar o modelo de referências enquanto há um lote ou geração de referências em andamento. Pause ou aguarde a conclusão antes de trocar o modelo.',
          )
        }
      }
      if (explicitScenePatch && explicitScenePatch !== currentSceneModel) {
        const latestFrameBatch = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
        const frameBatchActive =
          this.sceneFrameBatchService.isBatchRunning(runId) || latestFrameBatch?.status === 'running'
        const activeFrameJobs = activeJobs.filter(
          (j) => j.toolName === 'flow_generate_image' && j.sceneNumber != null,
        )
        if (frameBatchActive || activeFrameJobs.length > 0) {
          throw new Error(
            'Não é possível alterar o modelo de imagens das cenas enquanto há um lote ou geração de frames em andamento. Pause ou aguarde a conclusão antes de trocar o modelo.',
          )
        }
      }
    }

    // Validação explícita do preset LTX-2.3 ao alterar configurações para futuras gerações (sem apagar mídias anteriores)
    const nextLipsyncPreset =
      patch.lipsyncWorkflowPreset !== undefined && patch.lipsyncWorkflowPreset !== null && String(patch.lipsyncWorkflowPreset).trim() !== ''
        ? assertSupportedLtxPreset(patch.lipsyncWorkflowPreset)
        : undefined

    const effectivePresetForCutCheck = nextLipsyncPreset ?? currentRun.lipsyncWorkflowPreset
    let normalizedLipsyncCutDuration: AiStudioLipsyncCutDurationConfig | undefined
    if (patch.lipsyncCutDuration !== undefined || nextLipsyncPreset !== undefined) {
      const candidateCutCfg =
        patch.lipsyncCutDuration !== undefined
          ? patch.lipsyncCutDuration
          : currentRun.productionConfig?.lipsyncCutDuration
      const cutValidation = validateLipsyncCutDurationConfig(
        candidateCutCfg,
        effectivePresetForCutCheck,
      )
      if (!cutValidation.ok) {
        throw new Error(`${cutValidation.code}: ${cutValidation.message}`)
      }
      if (patch.lipsyncCutDuration !== undefined) {
        normalizedLipsyncCutDuration = cutValidation.normalized
      }
    }

    const normalizedPrimaryAiPatch =
      patch.primaryAiDirector !== undefined
        ? normalizePrimaryAiDirectorConfig(patch.primaryAiDirector)
        : undefined
    const previousPrimaryProvider = currentRun.productionConfig?.primaryAiDirector?.provider ?? null
    const shouldSyncEditingProviderToPrimary =
      patch.editingDirectorProvider === undefined &&
      Boolean(normalizedPrimaryAiPatch) &&
      currentRun.productionConfig?.editingDirectorProvider !== 'manual' &&
      (!currentRun.productionConfig?.editingDirectorProvider ||
        currentRun.productionConfig.editingDirectorProvider === previousPrimaryProvider)

    const configHasChanges =
      patch.finalizationMode !== undefined ||
      patch.editingDirectorProvider !== undefined ||
      patch.editingDirectorAutonomyMode !== undefined ||
      patch.primaryAiDirector !== undefined ||
      normalizedLipsyncCutDuration !== undefined ||
      patch.brollResolutionStrategy !== undefined ||
      nextRefImageModel !== undefined ||
      nextSceneImageModel !== undefined ||
      patch.flowModality !== undefined ||
      patch.flowDownloadQuality !== undefined ||
      patch.flowImageResolution !== undefined ||
      patch.flowVideoResolution !== undefined ||
      patch.creativeFreedom !== undefined

    const nextProductionConfig = configHasChanges
      ? {
          ...(currentRun.productionConfig ?? {}),
          ...(patch.creativeFreedom !== undefined ? { creativeFreedom: patch.creativeFreedom } : {}),
          ...(patch.finalizationMode !== undefined ? { finalizationMode: patch.finalizationMode } : {}),
          ...(patch.primaryAiDirector !== undefined
            ? {
                primaryAiDirector: normalizedPrimaryAiPatch
                  ? {
                      ...normalizedPrimaryAiPatch,
                      updatedAt: new Date().toISOString(),
                    }
                  : null,
              }
            : {}),
          ...(normalizedLipsyncCutDuration !== undefined
            ? { lipsyncCutDuration: normalizedLipsyncCutDuration }
            : {}),
          ...(patch.brollResolutionStrategy !== undefined
            ? {
                brollResolutionStrategy: normalizeBrollResolutionStrategy(
                  patch.brollResolutionStrategy,
                  'editor_ai',
                ),
              }
            : {}),
          ...(patch.editingDirectorProvider !== undefined
            ? {
                editingDirectorProvider: normalizeEditingDirectorProvider(
                  patch.editingDirectorProvider,
                  'manual',
                ),
              }
            : shouldSyncEditingProviderToPrimary && normalizedPrimaryAiPatch
              ? {
                  editingDirectorProvider:
                    normalizedPrimaryAiPatch.stageOverrides?.editing?.provider ??
                    normalizedPrimaryAiPatch.provider,
                }
              : {}),
          ...(patch.editingDirectorAutonomyMode !== undefined
            ? {
                editingDirectorAutonomyMode: normalizeEditingDirectorAutonomyMode(
                  patch.editingDirectorAutonomyMode,
                  'assisted',
                ),
              }
            : {}),
          ...(nextRefImageModel !== undefined ? { referenceImageModel: nextRefImageModel } : {}),
          ...(nextSceneImageModel !== undefined ? { sceneImageModel: nextSceneImageModel } : {}),
          ...(patch.flowModality !== undefined ? { flowModality: patch.flowModality } : {}),
          ...(patch.flowDownloadQuality !== undefined
            ? { flowDownloadQuality: patch.flowDownloadQuality }
            : {}),
          ...(patch.flowImageResolution !== undefined
            ? { flowImageResolution: patch.flowImageResolution }
            : {}),
          ...(patch.flowVideoResolution !== undefined
            ? { flowVideoResolution: patch.flowVideoResolution }
            : {}),
        }
      : undefined

    aiStudioRepository.updateRunStatus(runId, {
      requestedFormat: patch.requestedFormat ?? undefined,
      lipsyncWorkflowPreset: nextLipsyncPreset,
      imageModel: nextImageModelColumn,
      brollModel: patch.brollModel !== undefined ? (patch.brollModel?.trim() ?? '') : undefined,
      autonomyLevel: patch.autonomyLevel ?? undefined,
      productionConfig: nextProductionConfig,
      sceneGenerationMode: patch.sceneGenerationMode,
      referenceGenerationMode: patch.referenceGenerationMode,
      userCreativeNotes: nextUserCreativeNotes,
    })

    // B-roll feito pelo usuário: uma divisão antiga de 100% ComfyUI deixaria o storyboard sem nenhum B-roll.
    // Sem cota, o storyboard lê a música inteira e põe B-roll onde ela pede (trechos sem voz, respiros).
    if (
      patch.brollResolutionStrategy === 'initial_batch' &&
      currentRun.requestedComfyScenePercent === 100 &&
      (currentRun.requestedBrollScenePercent ?? 0) === 0
    ) {
      aiStudioRepository.updateRunSceneDistribution(runId, null, null)
    }

    // Atualizar modelo planejado e estimativa de créditos apenas nas referências pendentes (jamais regenerar ou alterar imagens existentes)
    if (nextRefImageModel) {
      const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
      if (graphRec) {
        const unitEstimate = estimateCreditsPerImageForModel(
          nextRefImageModel,
          this.lastFlowImageModelsCatalog,
        ).creditsPerImage
        const { nextGraph, updatedRefIds } = updatePlannedImageModelInGraph(graphRec.graph, {
          imageModel: nextRefImageModel,
          estimatedCreditsPerImage: unitEstimate,
        })
        if (updatedRefIds.length > 0) {
          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId,
            projectId: currentRun.projectId,
            runId,
            graph: nextGraph,
            flowProjectId: graphRec.flowProjectId,
            flowProjectTitle: graphRec.flowProjectTitle,
          })
        }
      }
    }

    // Se o usuário trocou o modelo de imagem/vídeo enquanto um lote estava pausado por modelo indisponível,
    // limpa o bloqueio antigo e retoma automaticamente para não exigir clique manual em "Retomar lote".
    let modelUnblockedPausedBatch = false
    if (nextRefImageModel) {
      const pausedRef = aiStudioRepository.getLatestReferenceBatchByRun(runId, ownerUserId)
      if (
        pausedRef &&
        pausedRef.status === 'paused' &&
        pausedRef.pauseReason === 'needs_attention' &&
        /FLOW_IMAGE_MODEL_UNAVAILABLE/i.test(pausedRef.errorMessage ?? '')
      ) {
        aiStudioRepository.saveReferenceBatch({
          ...pausedRef,
          pauseReason: 'provider_unavailable',
          errorMessage: null,
          updatedAt: new Date().toISOString(),
        })
        modelUnblockedPausedBatch = true
      }
    }
    if (nextSceneImageModel || patch.brollModel !== undefined) {
      const pausedFrame = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
      if (
        pausedFrame &&
        pausedFrame.status === 'paused' &&
        pausedFrame.pauseReason === 'needs_attention' &&
        /FLOW_(IMAGE|VIDEO)_MODEL_UNAVAILABLE/i.test(pausedFrame.errorMessage ?? '')
      ) {
        aiStudioRepository.saveSceneFrameBatch({
          ...pausedFrame,
          pauseReason: 'provider_unavailable',
          errorMessage: null,
          updatedAt: new Date().toISOString(),
        })
        modelUnblockedPausedBatch = true
      }
    }

    this.emitRunUpdated(runId, ownerUserId)
    const updatedRun = aiStudioRepository.getRun(runId)
    if (
      updatedRun &&
      updatedRun.autonomyLevel === 'autonomous_bounded' &&
      !this.pausedRuns.has(runId) &&
      (patch.autonomyLevel === 'autonomous_bounded' ||
        modelUnblockedPausedBatch ||
        (patch.finalizationMode === 'auto_export' &&
          updatedRun.lastCheckpointStep === 'ready_for_editor_review'))
    ) {
      this.scheduleAutonomousAdvance(runId, ownerUserId, 'settings_updated')
    }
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
      allowOverwriteManualEdits?: boolean
    } = {},
  ) {
    const startedAt = new Date().toISOString()
    const opId = `op_edit_${crypto.randomUUID().slice(0, 8)}`
    this.setRunOperationRecord(
      runId,
      ownerUserId,
      {
        operationId: opId,
        runId,
        kind: 'editing',
        status: 'running',
        stage: 'assembling_timeline',
        stageLabel: 'Montando timeline sincronizada no editor nativo...',
        percent: null,
        startedAt,
        updatedAt: startedAt,
        completedAt: null,
        errorMessage: null,
      },
      'editing',
    )
    try {
      const res = this.executeAssembleNativeTimeline(runId, ownerUserId, opts)
      const doneAt = new Date().toISOString()
      this.setRunOperationRecord(runId, ownerUserId, {
        operationId: opId,
        runId,
        kind: 'editing',
        status: 'completed',
        stage: 'completed',
        stageLabel: `Timeline v${res.timelineVersion} montada com sucesso.`,
        percent: 100,
        startedAt,
        updatedAt: doneAt,
        completedAt: doneAt,
        errorMessage: null,
      })
      return res
    } catch (err) {
      const failAt = new Date().toISOString()
      this.setRunOperationRecord(runId, ownerUserId, {
        operationId: opId,
        runId,
        kind: 'editing',
        status: 'failed',
        stage: 'failed',
        stageLabel: 'Falha ao montar timeline.',
        percent: null,
        startedAt,
        updatedAt: failAt,
        completedAt: failAt,
        errorMessage: err instanceof Error ? err.message : String(err),
      })
      throw err
    }
  }

  private executeAssembleNativeTimeline(
    runId: string,
    ownerUserId: string,
    opts: {
      isolatedRevision?: boolean
      revisionName?: string
      windowStartSec?: number
      windowEndSec?: number
      allowOverwriteManualEdits?: boolean
    } = {},
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const track = getRunMasterTrack(run)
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

    // Proteção obrigatória: alterações manuais do usuário no Editor nunca são sobrescritas automaticamente pela IA.
    // Porém, cenas ainda não editadas, provisórias (frames estáticos), placeholders e lacunas involuntárias
    // são reconciliados incrementalmente preservando 100% das edições manuais do usuário.
    if (existingEditor && !opts.isolatedRevision && !opts.allowOverwriteManualEdits) {
      const aiMeta = editorRepository.getAiTimelineMeta(existingEditor.id)
      if (aiMeta.hasManualEdits) {
        const reconciled = this.progressiveEditorService.reconcileRunTimelineSync(
          run.id,
          ownerUserId,
          { respectPause: false },
        )
        const latestEditor = editorRepository.getProject(existingEditor.id) ?? existingEditor
        const versionedExisting = aiStudioRepository.getEditorTimelineWithVersion(latestEditor.id)
        const existingAssets = editorRepository.listAssets(latestEditor.id)
        const assetsMap = new Map(
          existingAssets.map((a) => [a.id, { ...a, available: fs.existsSync(a.sourcePath) }]),
        )
        const validation =
          reconciled?.validation ??
          validateTimelineAgainstMaster({
            timeline: latestEditor.timeline,
            assetsById: assetsMap,
            expectedMasterDuration: Number((winEnd - winStart).toFixed(3)),
          })
        const summary = reconciled?.summary ?? summarizeProgressiveTimeline(latestEditor.timeline)
        if (run.editorProjectId !== latestEditor.id) {
          aiStudioRepository.updateRunStatus(run.id, { editorProjectId: latestEditor.id })
        }
        return {
          editorProjectId: latestEditor.id,
          timelineVersion: reconciled?.timelineVersion ?? versionedExisting?.version ?? 1,
          windowStartSec: winStart,
          windowEndSec: winEnd,
          realClipsCount: summary.realVideoClipsCount,
          placeholderClipsCount: summary.placeholderClipsCount,
          provisionalFrameCount: summary.provisionalFrameClipsCount,
          placements: [],
          validation,
          manifestRelativePath: '',
          preservedManualEdits: true,
          snapshot: this.getWorkspaceSnapshot(run.id, ownerUserId),
        }
      }
    }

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
    const versionedBefore = aiStudioRepository.getEditorTimelineWithVersion(editorProject.id)!
    if (existingEditor && versionedBefore.musicTrackId && versionedBefore.musicTrackId !== track.id) {
      throw new Error('TIMELINE_MASTER_MISMATCH: abra uma revisão isolada para preservar a timeline ligada a outra faixa.')
    }
    const previousTracks = new Map(versionedBefore.timeline.tracks.map((t) => [t.id, t]))
    const lockedClips = versionedBefore.timeline.clips.filter((clip) => (clip.locked || previousTracks.get(clip.trackId)?.locked) &&
      previousTracks.get(clip.trackId)?.name !== 'Master WAV Original (Travada)')
    const preservedClips = new Set<string>()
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
      takeApproval: 'approved' | 'pending' | 'rejected' | null
      lipSyncStatus: ReturnType<typeof sceneAssetLipSyncStatus>
      lockedByHuman: boolean
    }> = []

    let realClipsCount = 0
    let placeholderClipsCount = 0
    let provisionalFrameCount = 0

    for (const s of scenes) {
      const sceneId = String(s.attributes?.sceneId || `S${String(s.sceneNumber).padStart(2, '0')}`)
      const sceneAssetsForScene = assets
        .filter(
          (a) =>
            a.sceneNumber === s.sceneNumber &&
            (a.sceneId === sceneId ||
              (a.assetRole === 'frame_image' && frameMatchesBoundSceneId(a, sceneId, s.attributes))) &&
            fs.existsSync(a.localPath),
        )

      const clipStartAbs = Math.max(winStart, s.editStartSec)
      const clipEndAbs = Math.min(winEnd, s.editEndSec)
      const relStart = Number((clipStartAbs - winStart).toFixed(3))
      const clipDuration = Number((clipEndAbs - clipStartAbs).toFixed(3))

      const isBrollOverlay = s.sceneKind === 'broll'
      const targetTrackId = isBrollOverlay ? brollTrack.id : vocalTrack.id

      const role = isBrollOverlay ? 'broll_video' : 'lipsync_video'
      const requiredEndSec = (isBrollOverlay ? 0 : s.syncOffsetSec) + clipEndAbs - s.editStartSec
      const lock = lockedClips.find((clip) => !preservedClips.has(clip.id) && Math.abs(clip.start - relStart) <= 0.001 &&
        sceneAssetsForScene.some((a) => a.assetRole === role &&
          existingEdAssets.find((ed) => ed.id === clip.assetId)?.sourcePath === a.localPath))
      const lockedPath = lock ? existingEdAssets.find((ed) => ed.id === lock.assetId)?.sourcePath : null
      const explicitlyLockedVideo = lockedPath ? sceneAssetsForScene.find((a) => a.assetRole === role && a.localPath === lockedPath) : null
      const chosenVideo = explicitlyLockedVideo ??
        selectSceneTake(sceneAssetsForScene.filter((a) => a.assetRole === role), { requiredEndSec })
      const frameImg = selectSceneTake(sceneAssetsForScene.filter((a) => a.assetRole === 'frame_image'))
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
        if (lock) {
          preservedClips.add(lock.id)
          clips.push({ ...lock, trackId: targetTrackId, muted: true, volume: 0, locked: true })
        } else {
          const videoSceneKind: EditorClipAiSlotMeta['sceneKind'] =
            isBrollOverlay ? 'broll' : s.requiresLipSync ? 'vocal' : 'instrumental'
          const videoClip: EditorClip = {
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
            aiSlot: {
              runId: run.id,
              sceneNumber: s.sceneNumber,
              sceneId,
              sceneKind: videoSceneKind,
              slotStatus: chosenVideo.approvalStatus === 'approved' ? 'qc_approved' : 'provisional',
              mediaOrigin:
                videoSceneKind === 'broll'
                  ? 'broll_narrative'
                  : videoSceneKind === 'instrumental'
                    ? 'instrumental_performance'
                    : 'lipsync_vocal',
              sceneAssetId: chosenVideo.id,
              sceneAssetVersion: chosenVideo.version,
              aiBaselineFingerprint: null,
              plannedStartSec: relStart,
              plannedEndSec: Number((relStart + clipDuration).toFixed(3)),
              syncOffsetSec: inPoint,
            },
          }
          if (videoClip.aiSlot) {
            videoClip.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(videoClip)
          }
          clips.push(videoClip)
        }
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
          takeApproval: chosenVideo.approvalStatus,
          lipSyncStatus: sceneAssetLipSyncStatus(chosenVideo),
          lockedByHuman: chosenVideo.lockedByHuman || Boolean(lock),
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
        const frameSceneKind: EditorClipAiSlotMeta['sceneKind'] =
          isBrollOverlay ? 'broll' : s.requiresLipSync ? 'vocal' : 'instrumental'
        const frameClip: EditorClip = {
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
          aiSlot: {
            runId: run.id,
            sceneNumber: s.sceneNumber,
            sceneId,
            sceneKind: frameSceneKind,
            slotStatus: 'provisional',
            mediaOrigin: 'frame_provisional',
            sceneAssetId: frameImg.id,
            sceneAssetVersion: frameImg.version,
            aiBaselineFingerprint: null,
            plannedStartSec: relStart,
            plannedEndSec: Number((relStart + clipDuration).toFixed(3)),
            syncOffsetSec: 0,
          },
        }
        if (frameClip.aiSlot) {
          frameClip.aiSlot.aiBaselineFingerprint = computeAiClipFingerprint(frameClip)
        }
        clips.push(frameClip)
        provisionalFrameCount += 1
        placementSummary.push({
          sceneId,
          sceneNumber: s.sceneNumber,
          sceneKind: s.sceneKind,
          placementType: 'real_frame_image',
          localPath: frameImg.localPath,
          editStartSec: s.editStartSec,
          editEndSec: s.editEndSec,
          syncOffsetSec: s.syncOffsetSec,
          takeApproval: null,
          lipSyncStatus: 'not_evaluated',
          lockedByHuman: frameImg.lockedByHuman,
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
          takeApproval: null,
          lipSyncStatus: 'not_evaluated',
          lockedByHuman: false,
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
        assetId: textAssetId('classic-minimal'),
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
          templateId: 'classic-minimal',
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
      assetId: textAssetId('title-cinematic'),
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
        templateId: 'title-cinematic',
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

    if (lockedClips.some((clip) => !preservedClips.has(clip.id))) {
      throw new Error('TIMELINE_LOCKED_CLIPS_CONFLICT: uma revisão isolada preserva os clipes travados no editor atual.')
    }
    const committed = aiStudioRepository.commitEditorTimelineOptimistic({
      editorProjectId: editorProject.id,
      expectedVersion: versionedBefore.version,
      nextTimeline: timeline,
    })
    if (!committed.ok) {
      throw new Error('Conflito de versão ao gravar timeline no editor nativo.')
    }

    // Preserva a montagem original realizada pela IA como versão recuperável (sem sobrescrever o snapshot original).
    const aiMetaBeforeSave = editorRepository.getAiTimelineMeta(editorProject.id)
    editorRepository.recordAiAssembledTimeline(editorProject.id, timeline, {
      preserveExistingOriginal: true,
      resetManualEdits: true,
    })
    if (!aiMetaBeforeSave.hasAiOriginalSnapshot && !opts.isolatedRevision) {
      try {
        writeAtomicJsonArtifact(rootDir, '08_Editor', 'AI_ORIGINAL_TIMELINE.json', {
          editorProjectId: editorProject.id,
          timelineVersion: committed.newVersion,
          assembledAt: new Date().toISOString(),
          timeline,
        })
      } catch {
        /* snapshot principal já salvo no SQLite */
      }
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
        provisionalFrameCount,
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
      provisionalFrameCount,
      placements: placementSummary,
      validation,
      manifestRelativePath: manifest.relativePath,
      preservedManualEdits: false,
      snapshot: this.getWorkspaceSnapshot(run.id, ownerUserId),
    }
  }

  /**
   * Restaura exatamente a montagem original realizada pela IA no Editor nativo,
   * preservando todas as mídias geradas sem regenerar nada.
   */
  restoreAiOriginalTimeline(
    runId: string,
    ownerUserId: string,
  ): { restored: boolean; editorProjectId: string; snapshot: AiStudioIpcWorkspaceSnapshot } {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const editorProjectId =
      run.editorProjectId ?? (project ? editorRepository.findByMusicProjectId(project.id)?.id : null) ?? null
    if (!editorProjectId) {
      throw new Error('Nenhum projeto de edição vinculado a esta produção.')
    }
    const restored = editorRepository.restoreAiOriginalTimeline(editorProjectId)
    if (!restored) {
      throw new Error('Ainda não existe montagem original da IA preservada para restauração.')
    }
    aiStudioRepository.updateRunStatus(run.id, {
      editorProjectId,
      lastCheckpointStep: 'ai_original_timeline_restored',
    })
    aiStudioRepository.recordDecisionEvent({
      ownerUserId,
      projectId: run.projectId,
      runId: run.id,
      targetKind: 'timeline',
      targetId: editorProjectId,
      decision: 'manual_edit',
      reason: 'Montagem original realizada pela IA restaurada pelo usuário no Editor.',
      diff: { editorProjectId },
      actor: 'user',
    })
    this.emitRunUpdated(run.id, ownerUserId)
    return {
      restored: true,
      editorProjectId,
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
      useEditorTimeline?: boolean
    },
  ) {
    this.assertRunAccess(runId, ownerUserId)
    const isFinal = opts.exportKind === 'final_approved'
    return this.runSingleFlightOperation({
      runId,
      ownerUserId,
      kind: 'export',
      initialStage: 'exporting_video',
      initialLabel: isFinal
        ? 'Renderizando e verificando vídeo final (MP4) via FFmpeg...'
        : 'Renderizando prévia local em vídeo (MP4) via FFmpeg...',
      initialPercent: null,
      productionStateHint: 'editing',
      fn: () => this.executeExportLocalPreview(runId, ownerUserId, opts),
    })
  }

  private async executeExportLocalPreview(
    runId: string,
    ownerUserId: string,
    opts: {
      exportKind: 'preview_experimental' | 'final_approved'
      windowStartSec?: number
      windowEndSec?: number
      outputFileName?: string
      width?: number
      height?: number
      useEditorTimeline?: boolean
    },
  ) {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const track = getRunMasterTrack(run)
    if (!project || !track) throw new Error('Projeto ou faixa master não encontrados.')

    const masterInfo = inspectTrackMasterFirst({
      originalPath: track.originalPath,
      previewPath: track.previewPath,
      dbDurationSec: track.duration,
    })
    const winStart = Math.max(0, opts.windowStartSec ?? 0)
    const winEnd = Math.min(
      masterInfo.masterDurationSec,
      opts.windowEndSec ??
        (opts.exportKind === 'final_approved'
          ? masterInfo.masterDurationSec
          : Math.min(masterInfo.masterDurationSec, winStart + 45)),
    )
    const totalDuration = Number(Math.max(1, winEnd - winStart).toFixed(3))
    const isWindowedRequest = opts.windowStartSec !== undefined || opts.windowEndSec !== undefined

    const scenes = aiStudioRepository
      .listStoryboardScenes(run.id, ownerUserId)
      .filter((s) => s.editEndSec > winStart + 0.01 && s.editStartSec < winEnd - 0.01)
      .sort((a, b) => a.editStartSec - b.editStartSec)

    const assets = aiStudioRepository.listSceneAssetsByRun(run.id, ownerUserId)
    const graphRec = aiStudioRepository.getVisualDependencyGraph(run.id, ownerUserId)
    const isFinalExport = opts.exportKind === 'final_approved'

    const rootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)
    ensureAiStudioProjectLayout(rootDir)

    // A entrega final usa a mesma pasta do Editor. Previews, render e relatórios continuam no layout interno.
    const reserveFinalOutput = (outName: string) => isFinalExport
      ? reserveDeliveryPath(ensureEditorExportDirectory(rootDir), editorExportFileName('clipe_final', 'mp4', outName))
      : null

    const getSceneMedia = (s: (typeof scenes)[number]) => {
      const sceneId = String(s.attributes?.sceneId || `S${String(s.sceneNumber).padStart(2, '0')}`)
      const available = assets.filter(
        (a) =>
          a.sceneNumber === s.sceneNumber &&
          (a.sceneId === sceneId ||
            (a.assetRole === 'frame_image' && frameMatchesBoundSceneId(a, sceneId, s.attributes))) &&
          fs.existsSync(a.localPath),
      )
      const isBroll = s.sceneKind === 'broll'
      const role = isBroll ? 'broll_video' : 'lipsync_video'
      const requiredEndSec = (isBroll ? 0 : s.syncOffsetSec) + Math.min(winEnd, s.editEndSec) - s.editStartSec
      return {
        video: selectSceneTake(available.filter((a) => a.assetRole === role), { final: isFinalExport, requiredEndSec }),
        frame: isFinalExport ? null : selectSceneTake(available.filter((a) => a.assetRole === 'frame_image')),
      }
    }

    const linkedEditor = run.editorProjectId ? editorRepository.getProject(run.editorProjectId) : null
    const linkedEditorAiMeta = linkedEditor ? editorRepository.getAiTimelineMeta(linkedEditor.id) : null
    const linkedProgSummary =
      linkedEditor && !isWindowedRequest ? summarizeProgressiveTimeline(linkedEditor.timeline) : null
    const linkedEditorGapFreeReady = Boolean(
      linkedEditor &&
        linkedEditor.timeline.clips.length > 0 &&
        !isWindowedRequest &&
        opts.useEditorTimeline !== false &&
        linkedProgSummary &&
        linkedProgSummary.totalPlannedScenes > 0 &&
        linkedProgSummary.readyForFinalExport &&
        (linkedProgSummary.uncoveredGapCount ?? 0) === 0 &&
        !linkedEditor.timeline.clips.some(isPlaceholderClip),
    )
    if (isFinalExport) {
      if (linkedEditor && !isWindowedRequest && linkedProgSummary) {
        const hasPlaceholders = linkedEditor.timeline.clips.some(isPlaceholderClip)
        if (hasPlaceholders || (linkedProgSummary.totalPlannedScenes > 0 && !linkedProgSummary.readyForFinalExport)) {
          const reasons =
            linkedProgSummary.exportBlockReasons.length > 0
              ? linkedProgSummary.exportBlockReasons.join('; ')
              : 'há espaços reservados sem mídia na timeline'
          throw new Error(
            `INCOMPLETE_TIMELINE_FOR_FINAL_EXPORT: Exportação final aprovada bloqueada — não é possível exportar a versão final com mídias pendentes ou provisórias (${reasons}).`,
          )
        }
      }
      const unapprovedRefs = graphRec
        ? Object.values(graphRec.graph.nodes).filter(
            (n) =>
              n.status !== 'permanent_registered' &&
              Array.isArray(n.dependentSceneIds) &&
              n.dependentSceneIds.length > 0 &&
              !(n.lockedForProduction || (n.visuallyApprovedByHuman && n.lockedByHuman)),
          )
        : []
      const missingVideoScenes = scenes.filter((s) => {
        if (getSceneMedia(s).video) return false
        // Se a timeline do Editor que será exportada já reparou a lacuna de um B-roll curto
        // (ex.: B04 Veo 3,92 s em janela de 4,46 s) sem lacunas remanescentes e o B-roll está aprovado, libera exportação!
        if (linkedEditorGapFreeReady && s.sceneKind === 'broll') {
          const sceneId = String(s.attributes?.sceneId || `S${String(s.sceneNumber).padStart(2, '0')}`)
          const available = assets.filter(
            (a) =>
              a.sceneNumber === s.sceneNumber &&
              a.sceneId === sceneId &&
              a.assetRole === 'broll_video' &&
              fs.existsSync(a.localPath),
          )
          return !selectSceneTake(available, { final: true })
        }
        return true
      })
      if (unapprovedRefs.length > 0 || missingVideoScenes.length > 0) {
        throw new Error(
          `Exportação final aprovada bloqueada: ${missingVideoScenes.length} cena(s) sem take ativo aprovado e com duração suficiente (${missingVideoScenes.slice(0, 8).map((s) => String(s.attributes?.sceneId || s.sceneNumber)).join(', ')}), ${unapprovedRefs.length} referência(s) sem aprovação para produção. Use "Exportar preview local".`,
        )
      }
    }
    const shouldRenderFromEditorTimeline = Boolean(
      linkedEditor &&
        linkedEditor.timeline.clips.length > 0 &&
        !isWindowedRequest &&
        opts.useEditorTimeline !== false,
    )

    if (shouldRenderFromEditorTimeline && linkedEditor) {
      const outName =
        opts.outputFileName?.trim() ||
        (isFinalExport ? `clipe_final_${Date.now()}.mp4` : `pilot_miniclip_preview_v1.mp4`)
      // Entrega final em 1080p por padrão; a prévia continua leve.
      const requestedHeight = opts.height ?? (isFinalExport ? 1080 : run.aspectRatio === '9:16' ? 1280 : 720)
      const resolution: EditorExportResolution =
        requestedHeight >= 2160 ? 2160 : requestedHeight >= 1080 ? 1080 : 720
      const renderedSize = editorOutputSize(linkedEditor.timeline.aspect, resolution)
      const expectedDuration = Number(Math.max(1, timelineDuration(linkedEditor.timeline)).toFixed(3))

      const reserved = reserveFinalOutput(outName)
      const finalPath = reserved?.filePath ?? resolveSafeProjectPath(rootDir, path.join('09_Exportacao', outName))
      try {
        await exportEditorProject({
          projectId: linkedEditor.id,
          outputPath: finalPath,
          resolution,
          ...(isFinalExport ? { maxQuality: true } : {}),
          onProgress: () => undefined,
          allowPlaceholdersForPreview: !isFinalExport,
        })
      } finally {
        reserved?.release()
      }

      const probe = await probeVideo(finalPath)
      const buf = fs.readFileSync(finalPath)
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
      const durationDeltaSec = Number(Math.abs(probe.duration - expectedDuration).toFixed(3))

      const editorAssetsById = new Map(editorRepository.listAssets(linkedEditor.id).map((a) => [a.id, a]))
      const assetsByResolvedPath = new Map<string, (typeof assets)[number]>()
      for (const a of assets) {
        if (!a.localPath) continue
        const key = path.resolve(a.localPath).toLowerCase()
        const prev = assetsByResolvedPath.get(key)
        if (!prev || a.version > prev.version) assetsByResolvedPath.set(key, a)
      }
      const videoTrackIds = new Set(
        linkedEditor.timeline.tracks.filter((t) => t.kind === 'video' && !t.hidden).map((t) => t.id),
      )
      const editorSegments = linkedEditor.timeline.clips
        .filter((c) => c.role === 'media' && videoTrackIds.has(c.trackId))
        .sort((a, b) => a.start - b.start)
        .map((c, idx) => {
          const edAsset = editorAssetsById.get(c.assetId)
          const matchedSceneAsset = edAsset?.sourcePath
            ? assetsByResolvedPath.get(path.resolve(edAsset.sourcePath).toLowerCase()) ?? null
            : null
          const dur = Number(Math.max(0.05, c.outPoint - c.inPoint).toFixed(3))
          return {
            startAbs: Number(c.start.toFixed(3)),
            endAbs: Number((c.start + dur).toFixed(3)),
            duration: dur,
            sceneNumber: c.aiSlot?.sceneNumber ?? matchedSceneAsset?.sceneNumber ?? idx + 1,
            sceneId: c.aiSlot?.sceneId || matchedSceneAsset?.sceneId || edAsset?.name || `CLIP_${idx + 1}`,
            kind:
              edAsset?.kind === 'image'
                ? ('frame_image' as const)
                : edAsset?.origin === 'lipsync'
                  ? ('lipsync_video' as const)
                  : ('broll_video' as const),
            mediaPath: edAsset?.sourcePath ?? null,
            inPoint: c.inPoint,
          }
        })

      const usedPaths = new Set(editorSegments.map((seg) => seg.mediaPath).filter(Boolean) as string[])
      const usedAssets = assets.filter((a) => usedPaths.has(a.localPath))
      const simulatedAssets = usedAssets.filter((a) =>
        /mock|fixture|simulat|dry[-_]?run/i.test(`${a.provider} ${a.modelUsed ?? ''}`),
      )
      const verification = {
        durationDeltaSec,
        durationOk: durationDeltaSec <= 0.5,
        hasAudio: probe.hasAudio,
        resolutionOk: probe.width === renderedSize.width && probe.height === renderedSize.height,
        placeholderSegmentsCount: 0,
        fileSizeOk: buf.length > 1024,
      }
      const verificationPassed =
        verification.durationOk &&
        verification.hasAudio &&
        verification.resolutionOk &&
        verification.fileSizeOk
      const mediaOrigin =
        simulatedAssets.length > 0 ? 'contains_simulated_or_fixture_media' : 'real_provider_media'

      const finalQcReport: FinalExportQualityReport = await runFinalExportQualityGate({
        outputPath: finalPath,
        expectedWidth: renderedSize.width,
        expectedHeight: renderedSize.height,
        expectedDurationSec: expectedDuration,
        masterAudioPath: track.originalPath,
        scenes,
        usedAssets,
        segments: editorSegments,
        isFinalExport,
        hasCharacterContinuityApproved: true,
        treatSolidColorFixtureFreezeAsWarning: true,
      })

      const previewClassification: PreviewTierClassification = classifyPreviewTier({
        exportKind: opts.exportKind,
        isWindowed: false,
        segments: editorSegments,
        technicalQcPassed: verificationPassed && finalQcReport.technicalApproval.passed,
        artisticAndLipSyncVerified:
          finalQcReport.artisticApproval.status === 'approved' &&
          ['evaluated_approved', 'not_applicable'].includes(finalQcReport.lipSyncEvaluation.status),
      })

      const concepts = aiStudioRepository.listConcepts(run.id)
      const approvedConcept =
        concepts.find((c) => c.id === run.approvedConceptId) ??
        concepts.find((c) => c.status === 'approved') ??
        null
      const consumption = aiStudioRepository.getRunConsumptionSummary(run.id)
      const { report: productionFinalReport, reportRelativePath: productionFinalReportRelativePath } =
        buildAndPersistProductionFinalReport({
          rootDir,
          run,
          artistName: project.channelName || 'Artista',
          songTitle: project.name,
          masterDurationSec: masterInfo.masterDurationSec,
          approvedConcept,
          scenes,
          allRunAssets: assets,
          consumption,
          previewClassification,
          finalQc: finalQcReport,
          outputPath: finalPath,
          relativePath: toProjectRelativePath(rootDir, finalPath),
          sha256,
          fileSizeBytes: buf.length,
        })

      const report = writeAtomicJsonArtifact(rootDir, '09_Exportacao', `${path.basename(finalPath, '.mp4')}-meta.json`, {
        exportKind: opts.exportKind,
        usedEditorTimeline: true,
        editorProjectId: linkedEditor.id,
        hasManualEdits: Boolean(linkedEditorAiMeta?.hasManualEdits),
        outputPath: finalPath,
        relativePath: toProjectRelativePath(rootDir, finalPath),
        sha256,
        fileSize: buf.length,
        probe,
        expectedDurationSec: expectedDuration,
        verification,
        verificationPassed,
        mediaOrigin,
        previewClassification,
        finalQcReport,
        productionFinalReportRelativePath,
        segments: editorSegments,
        exportedAt: new Date().toISOString(),
      })

      if (!verificationPassed) {
        throw new Error(
          `Exportação da timeline editada reprovada na verificação de integridade: ${JSON.stringify(verification)}.`,
        )
      }

      aiStudioRepository.updateRunStatus(run.id, {
        productionState: isFinalExport ? 'exported' : 'ready_for_review',
        lastCheckpointStep: isFinalExport ? 'final_exported' : 'preview_exported',
      })
      this.emitRunUpdated(run.id, ownerUserId)

      return {
        exportKind: opts.exportKind,
        outputPath: finalPath,
        relativePath: toProjectRelativePath(rootDir, finalPath),
        sha256,
        fileSize: buf.length,
        probe,
        verification,
        mediaOrigin,
        previewClassification,
        finalQcReport,
        productionFinalReport,
        productionFinalReportRelativePath,
        segments: editorSegments,
        metaRelativePath: report.relativePath,
        usedEditorTimeline: true,
      }
    }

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
      const { video: lipsyncVid, frame: frameImg } = getSceneMedia(s)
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
      const { video: brVid, frame: brFrame } = getSceneMedia(br)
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
    const reserved = reserveFinalOutput(outName)
    const finalPath = reserved?.filePath ?? resolveSafeProjectPath(rootDir, path.join('09_Exportacao', outName))

    try {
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
    } finally {
      reserved?.release()
    }

    const probe = await probeVideo(finalPath)
    const buf = fs.readFileSync(finalPath)
    const sha256 = crypto.createHash('sha256').update(buf).digest('hex')

    // Integridade do MP4: duração = trecho da música, áudio presente, resolução escolhida, sem segmento faltando.
    const durationDeltaSec = Number(Math.abs(probe.duration - totalDuration).toFixed(3))
    const placeholderSegments = segments.filter((seg) => seg.kind === 'placeholder')
    const usedAssetPaths = new Set(segments.map((seg) => seg.mediaPath).filter(Boolean) as string[])
    const usedAssets = assets.filter((a) => usedAssetPaths.has(a.localPath))
    const simulatedAssets = usedAssets.filter((a) => /mock|fixture|simulat|dry[-_]?run/i.test(`${a.provider} ${a.modelUsed ?? ''}`))
    const verification = {
      durationDeltaSec,
      durationOk: durationDeltaSec <= 0.35,
      hasAudio: probe.hasAudio,
      resolutionOk: probe.width === width && probe.height === height,
      placeholderSegmentsCount: placeholderSegments.length,
      fileSizeOk: buf.length > 1024,
    }
    const verificationPassed =
      verification.durationOk &&
      verification.hasAudio &&
      verification.resolutionOk &&
      verification.fileSizeOk &&
      (!isFinalExport || verification.placeholderSegmentsCount === 0)
    const mediaOrigin =
      simulatedAssets.length > 0 ? 'contains_simulated_or_fixture_media' : 'real_provider_media'
    const isWindowedExport = winStart > 0.01 || winEnd < masterInfo.masterDurationSec - 0.05

    const hasCharacterContinuityApproved = graphRec
      ? Object.values(graphRec.graph.nodes)
          .filter((n) => n.nodeKind !== 'permanent_singer_identity' && n.nodeKind !== 'permanent_band_identity' && n.dependentSceneIds.length > 0)
          .every((n) => n.status === 'approved' || n.lockedForProduction || (n.visuallyApprovedByHuman && n.lockedByHuman))
      : true

    const finalQcReport: FinalExportQualityReport = await runFinalExportQualityGate({
      outputPath: finalPath,
      expectedWidth: width,
      expectedHeight: height,
      expectedDurationSec: totalDuration,
      masterAudioPath: track.originalPath,
      scenes,
      usedAssets,
      segments,
      isFinalExport,
      hasCharacterContinuityApproved,
      treatSolidColorFixtureFreezeAsWarning: true,
    })

    const previewClassification: PreviewTierClassification = classifyPreviewTier({
      exportKind: opts.exportKind,
      isWindowed: isWindowedExport,
      segments,
      technicalQcPassed: verificationPassed && finalQcReport.technicalApproval.passed,
      artisticAndLipSyncVerified: finalQcReport.artisticApproval.status === 'approved' &&
        ['evaluated_approved', 'not_applicable'].includes(finalQcReport.lipSyncEvaluation.status),
    })

    const concepts = aiStudioRepository.listConcepts(run.id)
    const approvedConcept =
      concepts.find((c) => c.id === run.approvedConceptId) ??
      concepts.find((c) => c.status === 'approved') ??
      null
    const consumption = aiStudioRepository.getRunConsumptionSummary(run.id)
    const { report: productionFinalReport, reportRelativePath: productionFinalReportRelativePath } =
      buildAndPersistProductionFinalReport({
        rootDir,
        run,
        artistName: project.channelName || 'Artista',
        songTitle: project.name,
        masterDurationSec: masterInfo.masterDurationSec,
        approvedConcept,
        scenes,
        allRunAssets: assets,
        consumption,
        previewClassification,
        finalQc: finalQcReport,
        outputPath: finalPath,
        relativePath: toProjectRelativePath(rootDir, finalPath),
        sha256,
        fileSizeBytes: buf.length,
      })

    const report = writeAtomicJsonArtifact(rootDir, '09_Exportacao', `${path.basename(finalPath, '.mp4')}-meta.json`, {
      exportKind: opts.exportKind,
      outputPath: finalPath,
      relativePath: toProjectRelativePath(rootDir, finalPath),
      sha256,
      fileSize: buf.length,
      probe,
      windowStartSec: winStart,
      windowEndSec: winEnd,
      expectedDurationSec: totalDuration,
      verification,
      verificationPassed,
      mediaOrigin,
      simulatedAssetIds: simulatedAssets.map((a) => a.id),
      previewClassification,
      finalQcReport,
      productionFinalReportRelativePath,
      segments,
      exportedAt: new Date().toISOString(),
    })
    if (!verificationPassed) {
      throw new Error(
        `Exportação ${isFinalExport ? 'final' : 'de prévia'} reprovada na verificação de integridade: ${JSON.stringify(verification)}. Arquivo preservado em ${toProjectRelativePath(rootDir, finalPath)} para diagnóstico.`,
      )
    }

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
      verification,
      mediaOrigin,
      previewClassification,
      finalQcReport,
      productionFinalReport,
      productionFinalReportRelativePath,
      segments,
      metaRelativePath: report.relativePath,
    }
  }

  /** Lê o Relatório Final de Produção persistido em disco (`09_Exportacao/PRODUCTION_FINAL_REPORT.json`), quando disponível (Seção 11). */
  getProductionFinalReport(runId: string, ownerUserId: string): ProductionFinalReport | null {
    const run = this.assertRunAccess(runId, ownerUserId)
    const project = projectRepository.get(run.projectId)
    const rootDir = project?.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', run.projectId)
    const reportPath = resolveSafeProjectPath(rootDir, path.join('09_Exportacao', 'PRODUCTION_FINAL_REPORT.json'))
    if (!fs.existsSync(reportPath)) return null
    try {
      return JSON.parse(fs.readFileSync(reportPath, 'utf8')) as ProductionFinalReport
    } catch {
      return null
    }
  }

  async getFlowAccountCapabilities(
    opts?: FlowAccountCapabilitiesRequestOptions,
  ): Promise<FlowAccountCapabilitiesSnapshot> {
    const snap = await this.flowAccountCapabilitiesService.getCapabilities(opts ?? {})
    this.syncFlowImageModelsCatalogFromSnapshot(snap)
    return snap
  }

  async listAvailableFlowImageModels(
    opts?: { forceRefresh?: boolean; selectedModelId?: string | null },
  ): Promise<AiStudioIpcFlowImageModelsResponse> {
    const defaultModel =
      settingsRepository.get().defaultAiStudioImageModel?.trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL
    const accountSnap = await this.getFlowAccountCapabilities({
      trigger: opts?.forceRefresh ? 'manual_refresh' : 'health_check',
      forceRefresh: Boolean(opts?.forceRefresh),
      allowStaleWhileRevalidate: !opts?.forceRefresh,
    })

    const models = this.syncFlowImageModelsCatalogFromSnapshot(
      accountSnap,
      opts?.selectedModelId ?? defaultModel,
    )

    return {
      connected: accountSnap.connected,
      authenticated: accountSnap.authenticated,
      discoveredLive: accountSnap.discoveredLive,
      defaultModel,
      flowBalanceCredits: accountSnap.flowBalanceCredits,
      models,
      checkedAt: accountSnap.checkedAt,
      warning: accountSnap.warning ?? accountSnap.liveVerificationError ?? null,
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
      // Reaproveita estritamente o serviço centralizado e deduplicado (nunca abre 2ª corrida paralela no FlowPilot)
      const accountSnap = await this.getFlowAccountCapabilities({
        trigger: 'health_check',
        forceRefresh: false,
        allowStaleWhileRevalidate: true,
      })
      flowHealth.healthy = accountSnap.connected
      flowHealth.imageModels = accountSnap.imageModels.map((m) => ({
        id: m.id,
        credits: m.confirmedCredits ?? undefined,
      }))
      flowHealth.videoModels = accountSnap.videoModels.map((m) => ({
        id: m.id,
        credits: m.confirmedCredits ?? undefined,
        durations: m.durations ?? [],
      }))
      flowHealth.flowBalanceCredits = accountSnap.flowBalanceCredits
      if (!accountSnap.connected && (accountSnap.warning || accountSnap.liveVerificationError)) {
        flowHealth.error = accountSnap.liveVerificationError || accountSnap.warning || undefined
      }
    } catch (err) {
      flowHealth.error = err instanceof Error ? err.message : String(err)
    }

    const knownAutomatedPodIds = aiStudioRepository.listAutomatedRunpodPodIds()
    const [comfyHealth, billingSnapshot, ltx25VolumePlan, hfLtx25Access] = await Promise.all([
      defaultComfyLipsyncService.preflightRunpodAndComfy({ targetPreset: 'ltx-2.3-hq-a' }).catch((err) => ({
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

    const aiDirectors = await this.structuredAiRouter.getProvidersLiveSummary().catch(() => [])
    const agySummary = aiDirectors.find((entry) => entry.provider === 'antigravity')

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
        available: Boolean(agySummary?.connected && agySummary?.authenticated),
        note: agySummary
          ? `${agySummary.statusMessage}${agySummary.limitationNote ? ` — ${agySummary.limitationNote}` : ''}`
          : 'Diagnóstico do Antigravity indisponível neste processo.',
      },
      aiDirectors,
    }
  }

  // ---------------------------------------------------------------------------
  // Etapa 4A — Identidade Visual Permanente do Artista e da Banda (UI + Governança)
  // ---------------------------------------------------------------------------

  listArtistIdentitySummaries(ownerUserId: string): ArtistIdentitySummaryCard[] {
    const channels = channelRepository.list({ channelType: 'music' })
    return channels.map((ch) => {
      const profile = aiStudioRepository.getArtistProfileByChannel(ch.id, ownerUserId)
      const readiness = auditArtistIdentityReadiness(profile, (p) => fs.existsSync(p))
      const missingMandatoryCount = readiness.items.filter((i) => i.severity === 'error').length
      return {
        channelId: ch.id,
        stageName: profile?.stageName || ch.name,
        formationType: profile?.formationType ?? 'solo',
        hasPermanentProfile: Boolean(profile),
        hasPrimaryOfficialImage: readiness.hasPrimaryOfficialImage,
        hasPermanentCharacterSheet: readiness.hasPermanentCharacterSheet,
        hasPermanentBandSheet: readiness.hasPermanentBandSheet,
        primaryOfficialImagePath: profile?.primaryOfficialImagePath ?? null,
        permanentCharacterSheetPath: profile?.permanentCharacterSheetPath ?? null,
        permanentBandSheetPath: profile?.permanentBandSheetPath ?? null,
        characterSheetExtractedCount: profile?.characterSheetAnalysis?.crops.length ?? 0,
        bandSheetExtractedCount: profile?.bandSheetAnalysis?.detectedSubjectsCount ?? 0,
        bandMembersCount: profile?.bandMembers.length ?? 0,
        instrumentsCount: profile?.referenceInstruments?.length ?? 0,
        microphonesCount: profile?.referenceMicrophones?.length ?? 0,
        readyForPaidGeneration: readiness.readyForPaidGeneration,
        missingMandatoryCount,
      }
    })
  }

  getArtistIdentityWorkspace(
    channelId: string,
    ownerUserId: string,
  ): ArtistIdentityWorkspaceSnapshot {
    const channel = channelRepository.get(channelId.trim())
    if (!channel) {
      throw new Error('Artista/canal não encontrado.')
    }
    let profile = aiStudioRepository.getArtistProfileByChannel(channel.id, ownerUserId)
    if (!profile) {
      const now = new Date().toISOString()
      profile = normalizeArtistIdentityProfile({
        id: '',
        ownerUserId,
        channelId: channel.id,
        stageName: channel.name,
        formationType: 'solo',
        primaryOfficialImagePath: channel.avatarPath?.trim() || null,
        permanentCharacterSheetPath: null,
        permanentCharacterSheetLocked: false,
        permanentCharacterSheetHistory: [],
        permanentBandSheetPath: null,
        permanentBandSheetLocked: false,
        permanentBandSheetHistory: [],
        characterSheetAnalysis: null,
        bandSheetAnalysis: null,
        referenceWardrobeIsPermanent: false,
        facialReferencePaths: [],
        bodyReferencePaths: [],
        bandGroupReferencePaths: [],
        facialIdentityNotes: '',
        bodyAndAgeNotes: '',
        immutablePhysicalTraits: '',
        distinctiveMarks: '',
        tattoos: [],
        musicalIdentity: {
          genres: [],
          vocalProfile: '',
          artisticPersona: channel.description || '',
          visualSignature: '',
          avoidVisualElements: [],
        },
        wardrobePreferences: {
          preferredStyles: [],
          preferredFabricsAndPalette: [],
          avoidStyles: [],
          notes: '',
        },
        referenceInstruments: [],
        referenceMicrophones: [],
        officialReferenceAssets: [],
        productionEvaluations: [],
        basePhotoPaths: channel.avatarPath?.trim() ? [channel.avatarPath.trim()] : [],
        bandMembers: [],
        durablePreferences: [],
        createdAt: now,
        updatedAt: now,
      })
    }

    const readiness = auditArtistIdentityReadiness(
      profile.id ? profile : null,
      (p) => fs.existsSync(p),
    )

    const artistMemories = aiStudioRepository.listMemoryItems({
      ownerUserId,
      scope: 'artist',
      channelId: channel.id,
      includeCandidates: true,
    })

    const recentGenerationAudits = aiStudioRepository.listGenerationReferenceAudits({
      ownerUserId,
      channelId: channel.id,
      limit: 40,
    })

    const artistProjects = projectRepository
      .list({ projectType: 'music' })
      .filter((p) => p.channelId === channel.id)
    const pastConcepts = aiStudioRepository.listArtistPastConcepts(channel.id, ownerUserId)
    const visualBibles = aiStudioRepository.listArtistVisualBibles(channel.id, ownerUserId)
    const decisions = aiStudioRepository.listDecisionEvents({ ownerUserId, channelId: channel.id })
    const allRuns = aiStudioRepository.listAllRuns(ownerUserId)

    const productionHistory: ArtistProductionHistoryEntry[] = artistProjects.map((proj) => {
      const projRuns = allRuns.filter((r) => r.projectId === proj.id)
      const latestRun = projRuns[projRuns.length - 1] ?? null
      const projConcepts = pastConcepts.filter((c) => c.projectId === proj.id)
      const latestBible =
        visualBibles.find((b) => latestRun && b.runId === latestRun.id) ??
        visualBibles.find((b) => b.projectId === proj.id) ??
        null
      const projDecisions = decisions.filter((d) => d.projectId === proj.id)
      const projAudits = recentGenerationAudits.filter((a) => a.projectId === proj.id)

      const wardrobeLooks = [...new Set(projConcepts.flatMap((c) => c.wardrobeLooks))]
      const locations = [...new Set(projConcepts.flatMap((c) => c.locations))]
      return {
        projectId: proj.id,
        projectName: proj.name,
        runId: latestRun?.id ?? null,
        productionState: latestRun?.productionState ?? latestRun?.status ?? null,
        createdAt: proj.createdAt,
        wardrobeByRole: latestBible?.wardrobeByRole ?? {},
        wardrobeLooks,
        locations,
        decisionsCount: projDecisions.length,
        referencesSentCount: projAudits.reduce((sum, a) => sum + a.referencesSent.length, 0),
      }
    })

    return {
      channel: {
        id: channel.id,
        name: channel.name,
        description: channel.description,
        avatarPath: channel.avatarPath,
        avatarDataUrl: channel.avatarDataUrl ?? null,
        folderPath: channel.folderPath ?? null,
        color: channel.color,
        active: channel.active,
      },
      profile,
      readiness,
      artistMemories,
      productionHistory,
      recentGenerationAudits,
    }
  }

  saveArtistIdentityProfile(
    ownerUserId: string,
    input: SaveArtistIdentityInput,
  ): ArtistIdentityWorkspaceSnapshot {
    const channel = channelRepository.get(input.channelId.trim())
    if (!channel) {
      throw new Error('Artista/canal não encontrado.')
    }
    aiStudioRepository.upsertArtistProfile({
      ownerUserId,
      channelId: channel.id,
      stageName: input.stageName.trim() || channel.name,
      formationType: input.formationType,
      primaryOfficialImagePath: input.primaryOfficialImagePath,
      permanentCharacterSheetPath: input.permanentCharacterSheetPath,
      permanentBandSheetPath: input.permanentBandSheetPath,
      explicitUserCharacterSheetReplace: input.explicitUserCharacterSheetReplace,
      explicitUserBandSheetReplace: input.explicitUserBandSheetReplace,
      actor: 'user',
      facialReferencePaths: input.facialReferencePaths,
      bodyReferencePaths: input.bodyReferencePaths,
      bandGroupReferencePaths: input.bandGroupReferencePaths,
      facialIdentityNotes: input.facialIdentityNotes,
      bodyAndAgeNotes: input.bodyAndAgeNotes,
      immutablePhysicalTraits: input.immutablePhysicalTraits,
      distinctiveMarks: input.distinctiveMarks,
      tattoos: input.tattoos,
      musicalIdentity: input.musicalIdentity,
      artisticMetadata: input.artisticMetadata,
      wardrobePreferences: input.wardrobePreferences,
      referenceInstruments: input.referenceInstruments,
      referenceMicrophones: input.referenceMicrophones,
      bandMembers: input.bandMembers,
      durablePreferences: input.durablePreferences,
      productionEvaluations: input.productionEvaluations,
    })
    return this.getArtistIdentityWorkspace(channel.id, ownerUserId)
  }

  async uploadArtistIdentityImage(
    ownerUserId: string,
    input: UploadArtistIdentityImageInput,
  ): Promise<ArtistIdentityWorkspaceSnapshot> {
    const channel = channelRepository.get(input.channelId.trim())
    if (!channel) {
      throw new Error('Artista/canal não encontrado.')
    }
    const workspaceBefore = this.getArtistIdentityWorkspace(channel.id, ownerUserId)
    const current = workspaceBefore.profile

    if (
      input.role === 'character_sheet' &&
      current.permanentCharacterSheetPath &&
      !input.explicitUserCharacterSheetReplace
    ) {
      throw new Error(
        'CHARACTER_SHEET_REPLACE_CONFIRMATION_REQUIRED: O CharacterSheet permanente já existe e nunca é substituído automaticamente. Confirme explicitamente a substituição na interface.',
      )
    }

    if (
      input.role === 'band_sheet' &&
      current.permanentBandSheetPath &&
      !input.explicitUserBandSheetReplace &&
      !input.explicitUserCharacterSheetReplace
    ) {
      throw new Error(
        'BAND_SHEET_REPLACE_CONFIRMATION_REQUIRED: A BandSheet permanente já existe e nunca é substituída automaticamente. Confirme explicitamente a substituição na interface.',
      )
    }

    if (input.role === 'musician_character_sheet' && input.memberId) {
      const existingMember = current.bandMembers.find((m) => m.id === input.memberId)
      if (existingMember?.characterSheetPath && !input.explicitUserCharacterSheetReplace) {
        throw new Error(
          `MUSICIAN_CHARACTER_SHEET_REPLACE_CONFIRMATION_REQUIRED: O CharacterSheet permanente de "${existingMember.name}" já existe. Confirme explicitamente a substituição.`,
        )
      }
    }

    const imported = importArtistIdentityImage({
      sourceFilePath: input.sourceFilePath,
      channelId: channel.id,
      role: input.role,
      memberId: input.memberId,
      equipmentId: input.equipmentId,
    })

    const next: SaveArtistIdentityInput & {
      officialReferenceAssets?: ArtistIdentityWorkspaceSnapshot['profile']['officialReferenceAssets']
    } = {
      channelId: channel.id,
      stageName: current.stageName || channel.name,
      formationType: current.formationType,
      primaryOfficialImagePath: current.primaryOfficialImagePath,
      permanentCharacterSheetPath: current.permanentCharacterSheetPath,
      permanentBandSheetPath: current.permanentBandSheetPath,
      explicitUserCharacterSheetReplace: input.explicitUserCharacterSheetReplace,
      explicitUserBandSheetReplace:
        input.explicitUserBandSheetReplace ?? input.explicitUserCharacterSheetReplace,
      facialReferencePaths: [...(current.facialReferencePaths ?? [])],
      bodyReferencePaths: [...(current.bodyReferencePaths ?? [])],
      bandGroupReferencePaths: [...(current.bandGroupReferencePaths ?? [])],
      facialIdentityNotes: current.facialIdentityNotes,
      bodyAndAgeNotes: current.bodyAndAgeNotes,
      immutablePhysicalTraits: current.immutablePhysicalTraits,
      distinctiveMarks: current.distinctiveMarks,
      tattoos: [...(current.tattoos ?? [])],
      musicalIdentity: current.musicalIdentity,
      wardrobePreferences: current.wardrobePreferences,
      referenceInstruments: [...(current.referenceInstruments ?? [])],
      referenceMicrophones: [...(current.referenceMicrophones ?? [])],
      bandMembers: current.bandMembers.map((m) => ({
        ...m,
        basePhotoPaths: [...m.basePhotoPaths],
        additionalReferencePaths: [...(m.additionalReferencePaths ?? [])],
      })),
      durablePreferences: [...current.durablePreferences],
      productionEvaluations: [...(current.productionEvaluations ?? [])],
    }

    switch (input.role) {
      case 'primary_official':
        next.primaryOfficialImagePath = imported.localPath
        break
      case 'character_sheet':
        next.permanentCharacterSheetPath = imported.localPath
        break
      case 'band_sheet':
        next.permanentBandSheetPath = imported.localPath
        next.bandGroupReferencePaths = [
          imported.localPath,
          ...(next.bandGroupReferencePaths ?? []).filter(
            (p) => path.resolve(p).toLowerCase() !== path.resolve(imported.localPath).toLowerCase(),
          ),
        ]
        break
      case 'facial':
        next.facialReferencePaths = [...(next.facialReferencePaths ?? []), imported.localPath]
        break
      case 'body':
        next.bodyReferencePaths = [...(next.bodyReferencePaths ?? []), imported.localPath]
        break
      case 'band_group':
        next.bandGroupReferencePaths = [...(next.bandGroupReferencePaths ?? []), imported.localPath]
        break
      case 'tattoo': {
        const idx = next.tattoos?.findIndex((t) => t.id === input.equipmentId) ?? -1
        if (idx >= 0 && next.tattoos) {
          next.tattoos[idx] = { ...next.tattoos[idx]!, referenceImagePath: imported.localPath }
        }
        break
      }
      case 'musician_primary':
      case 'musician_character_sheet':
      case 'musician_additional': {
        const member = next.bandMembers?.find((m) => m.id === input.memberId)
        if (!member) throw new Error('Integrante da banda não encontrado para vincular imagem.')
        if (input.role === 'musician_primary') {
          member.primaryImagePath = imported.localPath
        } else if (input.role === 'musician_character_sheet') {
          member.characterSheetPath = imported.localPath
          member.characterSheetLocked = true
        } else {
          member.additionalReferencePaths = [...(member.additionalReferencePaths ?? []), imported.localPath]
        }
        break
      }
      case 'instrument': {
        if (input.memberId) {
          const member = next.bandMembers?.find((m) => m.id === input.memberId)
          if (member) member.instrumentReferenceImagePath = imported.localPath
        } else if (input.equipmentId && next.referenceInstruments) {
          const eq = next.referenceInstruments.find((i) => i.id === input.equipmentId)
          if (eq) eq.referenceImagePath = imported.localPath
        }
        break
      }
      case 'microphone': {
        if (input.equipmentId && next.referenceMicrophones) {
          const eq = next.referenceMicrophones.find((i) => i.id === input.equipmentId)
          if (eq) eq.referenceImagePath = imported.localPath
        }
        break
      }
    }

    const updatedAssets = [
      ...(current.officialReferenceAssets ?? []),
      {
        id: `asset-${crypto.randomUUID().slice(0, 8)}`,
        role: input.role,
        label: input.label?.trim() || path.basename(imported.localPath),
        localPath: imported.localPath,
        sha256: imported.sha256,
        width: imported.width,
        height: imported.height,
        fileSize: imported.fileSize,
        origin: 'user_official' as const,
        priorityRank:
          input.role === 'primary_official'
            ? 1
            : input.role === 'character_sheet'
              ? 2
              : input.role === 'band_sheet'
                ? 3
                : 10,
        lockedFromAutoReplace: true,
        memberId: input.memberId ?? null,
        equipmentId: input.equipmentId ?? null,
        addedAt: new Date().toISOString(),
      },
    ]

    aiStudioRepository.upsertArtistProfile({
      ownerUserId,
      ...next,
      officialReferenceAssets: updatedAssets,
      actor: 'user',
    })

    // Padrão definitivo de duas pranchas: interpreta automaticamente CharacterSheet e BandSheet após o upload
    // sem jamais alterar ou substituir o arquivo original fornecido pelo usuário.
    if (
      (input.role === 'character_sheet' || input.role === 'band_sheet') &&
      input.autoInterpretSheet !== false
    ) {
      try {
        return await this.interpretArtistSheet(ownerUserId, {
          channelId: channel.id,
          sheetRole: input.role,
        })
      } catch {
        // Caso o arquivo seja sintético/ilegível para recorte automático, preserva a prancha importada normalmente
      }
    }

    return this.getArtistIdentityWorkspace(channel.id, ownerUserId)
  }

  async interpretArtistSheet(
    ownerUserId: string,
    input: InterpretArtistSheetInput,
  ): Promise<ArtistIdentityWorkspaceSnapshot> {
    const channel = channelRepository.get(input.channelId.trim())
    if (!channel) {
      throw new Error('Artista/canal não encontrado.')
    }
    const workspace = this.getArtistIdentityWorkspace(channel.id, ownerUserId)
    const current = workspace.profile

    if (input.sheetRole === 'character_sheet') {
      const sheetPath = current.permanentCharacterSheetPath?.trim()
      if (!sheetPath || !fs.existsSync(sheetPath)) {
        throw new Error(
          'Nenhuma prancha CharacterSheet encontrada no cadastro deste artista para interpretação.',
        )
      }
      let sheetVisionAnalyzer: AntigravitySheetVisionAnalyzer | undefined
      if (input.useSemanticVision) {
        let resolvedProvider =
          input.provider ?? normalizeAtlasAiProvider(settingsRepository.get().defaultAtlasAiProvider) ?? null
        if (!resolvedProvider) {
          const live = await this.structuredAiRouter.getProvidersLiveSummary().catch(() => [])
          const firstVision = live.find((p) => p.connected && p.supportsMultimodalVision)
          resolvedProvider = firstVision?.provider ?? 'antigravity'
        }
        sheetVisionAnalyzer = new AntigravitySheetVisionAnalyzer(
          this.antigravityService ?? undefined,
          this.structuredAiRouter,
          {
            provider: resolvedProvider,
            model: null,
            effort: 'low',
            source: 'production_primary',
            isLegacyRun: false,
          },
        )
      }
      const res = await defaultArtistSheetInterpreterService.interpretCharacterSheet({
        channelId: channel.id,
        sourcePath: sheetPath,
        expectedPoses: input.expectedCount ?? null,
        useSemanticVision: input.useSemanticVision,
        preserveManualCrops: current.characterSheetAnalysis?.crops ?? [],
        ...(sheetVisionAnalyzer ? { visionAnalyzer: sheetVisionAnalyzer } : {}),
      })

      const isOldCharCrop = (p: string) =>
        p.toLowerCase().includes(`${path.sep}extracted-crops${path.sep}character-sheet-`) ||
        p.toLowerCase().includes(`${path.sep}extracted-crops${path.sep}manual-character_sheet-`)
      const manualFacial = (current.facialReferencePaths ?? []).filter((p) => !isOldCharCrop(p))
      const manualBody = (current.bodyReferencePaths ?? []).filter((p) => !isOldCharCrop(p))

      // Preserva foto principal manual caso o usuário já tenha enviado uma imagem própria separada;
      // caso contrário, promove o melhor recorte facial limpo extraído da CharacterSheet!
      const prevPrimary = current.primaryOfficialImagePath?.trim() || null
      const prevPrimaryIsSheetOrExtracted =
        !prevPrimary ||
        path.resolve(prevPrimary).toLowerCase() === path.resolve(sheetPath).toLowerCase() ||
        isOldCharCrop(prevPrimary)
      const nextPrimary =
        prevPrimaryIsSheetOrExtracted && res.primaryFaceCropPath
          ? res.primaryFaceCropPath
          : prevPrimary

      // Vincula automaticamente recortes de tatuagem detectados (pescoço, braço direito, braço esquerdo)
      // sem jamais sobrescrever fotos de tatuagem enviadas manualmente pelo usuário.
      const nextTattoos = [...(current.tattoos ?? [])]
      for (const tc of res.tattooCropPaths) {
        const expectedSide =
          tc.category === 'tattoo_right_arm'
            ? 'right'
            : tc.category === 'tattoo_left_arm' || tc.category === 'tattoo_neck'
              ? 'left'
              : 'center'
        const locationKeyword =
          tc.category === 'tattoo_neck'
            ? /pesco[çc]o|neck/i
            : tc.category === 'tattoo_right_arm'
              ? /bra[çc]o.*direit|antebra[çc]o.*direit|right.*arm/i
              : tc.category === 'tattoo_left_arm'
                ? /bra[çc]o.*esquerd|antebra[çc]o.*esquerd|left.*arm/i
                : null
        const existingIdx = locationKeyword
          ? nextTattoos.findIndex((t) => locationKeyword.test(t.anatomicalLocation) || locationKeyword.test(t.description))
          : -1
        if (existingIdx >= 0) {
          const prevRef = nextTattoos[existingIdx]!.referenceImagePath
          if (!prevRef || isOldCharCrop(prevRef)) {
            nextTattoos[existingIdx] = {
              ...nextTattoos[existingIdx]!,
              referenceImagePath: tc.cropPath,
            }
          }
        } else if (
          tc.category === 'tattoo_neck' ||
          tc.category === 'tattoo_right_arm' ||
          tc.category === 'tattoo_left_arm'
        ) {
          const anatomicalLocation =
            tc.category === 'tattoo_neck'
              ? 'Pescoço (lado esquerdo)'
              : tc.category === 'tattoo_right_arm'
                ? 'Braço / antebraço direito'
                : 'Braço / antebraço esquerdo'
          nextTattoos.push({
            id: `tattoo-auto-${tc.category}`,
            description: tc.label,
            anatomicalLocation,
            anatomicalSide: expectedSide,
            visibilityNotes: 'Recorte extraído automaticamente da CharacterSheet oficial (nunca espelhar).',
            neverMirror: true,
            referenceImagePath: tc.cropPath,
          })
        }
      }

      aiStudioRepository.upsertArtistProfile({
        ownerUserId,
        channelId: channel.id,
        stageName: current.stageName || channel.name,
        primaryOfficialImagePath: nextPrimary,
        facialReferencePaths: [...manualFacial, ...res.facialCropPaths],
        bodyReferencePaths: [...manualBody, ...res.bodyCropPaths],
        tattoos: nextTattoos,
        characterSheetAnalysis: res.report,
        actor: 'user',
      })
      return this.getArtistIdentityWorkspace(channel.id, ownerUserId)
    }

    const bandSheetPath = current.permanentBandSheetPath?.trim()
    if (!bandSheetPath || !fs.existsSync(bandSheetPath)) {
      throw new Error(
        'Nenhuma prancha BandSheet encontrada no cadastro deste artista para interpretação.',
      )
    }
    const res = await defaultArtistSheetInterpreterService.interpretBandSheet({
      channelId: channel.id,
      sourcePath: bandSheetPath,
      existingMembers: current.bandMembers,
      expectedCount: input.expectedCount ?? null,
    })

    const isOldBandCrop = (p: string) =>
      p.toLowerCase().includes(`${path.sep}extracted-crops${path.sep}band-sheet-`)
    const manualBandGroup = (current.bandGroupReferencePaths ?? []).filter((p) => !isOldBandCrop(p))
    const nextBandGroup = [
      ...(res.ensembleCleanPath ? [res.ensembleCleanPath] : []),
      bandSheetPath,
      ...manualBandGroup,
    ]
    const nextFormation =
      current.formationType === 'solo' && res.mergedMembers.length > 0
        ? res.inferredFormationType
        : current.formationType

    aiStudioRepository.upsertArtistProfile({
      ownerUserId,
      channelId: channel.id,
      stageName: current.stageName || channel.name,
      formationType: nextFormation,
      bandGroupReferencePaths: nextBandGroup,
      bandMembers: res.mergedMembers,
      bandSheetAnalysis: res.report,
      actor: 'user',
    })
    return this.getArtistIdentityWorkspace(channel.id, ownerUserId)
  }

  async saveManualSheetCrop(
    ownerUserId: string,
    input: SaveManualSheetCropInput,
  ): Promise<ArtistIdentityWorkspaceSnapshot> {
    const channel = channelRepository.get(input.channelId.trim())
    if (!channel) {
      throw new Error('Artista/canal não encontrado.')
    }
    const workspace = this.getArtistIdentityWorkspace(channel.id, ownerUserId)
    const current = workspace.profile
    const sourcePath =
      input.sheetRole === 'character_sheet'
        ? current.permanentCharacterSheetPath?.trim()
        : current.permanentBandSheetPath?.trim()
    if (!sourcePath || !fs.existsSync(sourcePath)) {
      throw new Error(
        `Nenhuma prancha ${input.sheetRole === 'character_sheet' ? 'CharacterSheet' : 'BandSheet'} encontrada para recorte manual.`,
      )
    }

    const crop = await defaultArtistSheetInterpreterService.extractManualSheetCrop({
      channelId: channel.id,
      sheetRole: input.sheetRole,
      sourcePath,
      cropBox: input.cropBox,
      semanticCategory: input.semanticCategory,
      label: input.label,
      memberId: input.memberId ?? null,
    })

    const now = new Date().toISOString()
    if (input.sheetRole === 'character_sheet') {
      const prevReport = current.characterSheetAnalysis
      const prevCrops = prevReport?.crops ?? []
      const nextCrops = input.replaceCropId
        ? prevCrops.map((c) => (c.id === input.replaceCropId ? crop : c))
        : [crop, ...prevCrops]
      if (input.replaceCropId && !prevCrops.some((c) => c.id === input.replaceCropId)) {
        nextCrops.unshift(crop)
      }

      const nextReport = prevReport
        ? {
          ...prevReport,
          crops: nextCrops,
          detectedSubjectsCount: nextCrops.length,
          analyzedAt: now,
        }
        : {
          sheetRole: 'character_sheet' as const,
          sourcePath,
          sourceSha256: crop.sourceSheetSha256,
          sourceWidth: Math.round(crop.pixelBox.width / Math.max(0.01, crop.cropBox.width)),
          sourceHeight: Math.round(crop.pixelBox.height / Math.max(0.01, crop.cropBox.height)),
          layoutKind: 'editorial_grid' as const,
          analysisMethod: 'manual_only' as const,
          detectedSubjectsCount: nextCrops.length,
          ocrUsed: false,
          visionAiUsed: false,
          crops: nextCrops,
          rejectedCropsCount: 0,
          warnings: [],
          analyzedAt: now,
        }

      const meta = getSemanticCategoryMeta(crop.semanticCategory)
      const nextFacial = [...(current.facialReferencePaths ?? [])]
      const nextBody = [...(current.bodyReferencePaths ?? [])]
      if (meta.referenceBucket === 'facial' || crop.semanticCategory === 'tattoo_neck') {
        if (!nextFacial.includes(crop.cropPath)) nextFacial.unshift(crop.cropPath)
      } else {
        if (!nextBody.includes(crop.cropPath)) nextBody.unshift(crop.cropPath)
      }

      const nextPrimary =
        !current.primaryOfficialImagePath &&
          (crop.semanticCategory === 'face_front' || crop.semanticCategory === 'face_closeup')
          ? crop.cropPath
          : current.primaryOfficialImagePath

      aiStudioRepository.upsertArtistProfile({
        ownerUserId,
        channelId: channel.id,
        stageName: current.stageName || channel.name,
        primaryOfficialImagePath: nextPrimary,
        facialReferencePaths: nextFacial,
        bodyReferencePaths: nextBody,
        characterSheetAnalysis: nextReport,
        actor: 'user',
      })
      return this.getArtistIdentityWorkspace(channel.id, ownerUserId)
    }

    // BandSheet recorte manual
    const prevReport = current.bandSheetAnalysis
    const prevCrops = prevReport?.crops ?? []
    const nextCrops = input.replaceCropId
      ? prevCrops.map((c) => (c.id === input.replaceCropId ? crop : c))
      : [crop, ...prevCrops]
    const nextReport = prevReport
      ? {
        ...prevReport,
        crops: nextCrops,
        analyzedAt: now,
      }
      : {
        sheetRole: 'band_sheet' as const,
        sourcePath,
        sourceSha256: crop.sourceSheetSha256,
        sourceWidth: Math.round(crop.pixelBox.width / Math.max(0.01, crop.cropBox.width)),
        sourceHeight: Math.round(crop.pixelBox.height / Math.max(0.01, crop.cropBox.height)),
        layoutKind: 'grid_cards' as const,
        analysisMethod: 'manual_only' as const,
        detectedSubjectsCount: nextCrops.length,
        ocrUsed: false,
        visionAiUsed: false,
        crops: nextCrops,
        rejectedCropsCount: 0,
        warnings: [],
        analyzedAt: now,
      }

    const nextBandMembers = current.bandMembers.map((m) => {
      if (!input.memberId || m.id !== input.memberId) return m
      if (crop.semanticCategory === 'musician_face') {
        return { ...m, primaryImagePath: crop.cropPath, extractedFaceCropPath: crop.cropPath }
      }
      if (crop.semanticCategory === 'musician_body_instrument') {
        return {
          ...m,
          extractedBodyInstrumentCropPath: crop.cropPath,
          additionalReferencePaths: [...new Set([crop.cropPath, ...(m.additionalReferencePaths ?? [])])],
        }
      }
      return m
    })

    const nextBandGroup =
      crop.semanticCategory === 'band_ensemble'
        ? [crop.cropPath, ...(current.bandGroupReferencePaths ?? [])]
        : current.bandGroupReferencePaths

    aiStudioRepository.upsertArtistProfile({
      ownerUserId,
      channelId: channel.id,
      stageName: current.stageName || channel.name,
      bandGroupReferencePaths: nextBandGroup,
      bandMembers: nextBandMembers,
      bandSheetAnalysis: nextReport,
      actor: 'user',
    })
    return this.getArtistIdentityWorkspace(channel.id, ownerUserId)
  }

  removeExtractedSheetCrop(
    ownerUserId: string,
    input: RemoveExtractedSheetCropInput,
  ): ArtistIdentityWorkspaceSnapshot {
    const workspace = this.getArtistIdentityWorkspace(input.channelId, ownerUserId)
    const current = workspace.profile

    if (input.sheetRole === 'character_sheet' && current.characterSheetAnalysis) {
      const target = current.characterSheetAnalysis.crops.find((c) => c.id === input.cropId)
      const nextCrops = current.characterSheetAnalysis.crops.filter((c) => c.id !== input.cropId)
      const targetNorm = target ? path.resolve(target.cropPath).toLowerCase() : null
      const keepPath = (p: string) => !targetNorm || path.resolve(p).toLowerCase() !== targetNorm
      aiStudioRepository.upsertArtistProfile({
        ownerUserId,
        channelId: current.channelId,
        stageName: current.stageName,
        primaryOfficialImagePath:
          current.primaryOfficialImagePath && !keepPath(current.primaryOfficialImagePath)
            ? nextCrops[0]?.cropPath ?? null
            : current.primaryOfficialImagePath,
        facialReferencePaths: (current.facialReferencePaths ?? []).filter(keepPath),
        bodyReferencePaths: (current.bodyReferencePaths ?? []).filter(keepPath),
        characterSheetAnalysis: {
          ...current.characterSheetAnalysis,
          crops: nextCrops,
          detectedSubjectsCount: nextCrops.length,
        },
        actor: 'user',
      })
    } else if (input.sheetRole === 'band_sheet' && current.bandSheetAnalysis) {
      const target = current.bandSheetAnalysis.crops.find((c) => c.id === input.cropId)
      const nextCrops = current.bandSheetAnalysis.crops.filter((c) => c.id !== input.cropId)
      const targetNorm = target ? path.resolve(target.cropPath).toLowerCase() : null
      const keepPath = (p: string) => !targetNorm || path.resolve(p).toLowerCase() !== targetNorm
      aiStudioRepository.upsertArtistProfile({
        ownerUserId,
        channelId: current.channelId,
        stageName: current.stageName,
        bandGroupReferencePaths: (current.bandGroupReferencePaths ?? []).filter(keepPath),
        bandSheetAnalysis: {
          ...current.bandSheetAnalysis,
          crops: nextCrops,
        },
        actor: 'user',
      })
    }

    return this.getArtistIdentityWorkspace(current.channelId, ownerUserId)
  }

  removeArtistReferenceImage(
    ownerUserId: string,
    input: {
      channelId: string
      role: UploadArtistIdentityImageInput['role']
      localPath: string
      memberId?: string | null
      equipmentId?: string | null
      explicitUserCharacterSheetReplace?: boolean
      explicitUserBandSheetReplace?: boolean
    },
  ): ArtistIdentityWorkspaceSnapshot {
    const workspace = this.getArtistIdentityWorkspace(input.channelId, ownerUserId)
    const current = workspace.profile
    const targetNorm = path.resolve(input.localPath).toLowerCase()
    const keep = (p: string) => path.resolve(p).toLowerCase() !== targetNorm

    if (
      (input.role === 'character_sheet' || input.role === 'musician_character_sheet') &&
      !input.explicitUserCharacterSheetReplace
    ) {
      throw new Error(
        'CHARACTER_SHEET_REMOVE_CONFIRMATION_REQUIRED: Remover o CharacterSheet permanente exige confirmação explícita do usuário.',
      )
    }
    if (
      input.role === 'band_sheet' &&
      !input.explicitUserBandSheetReplace &&
      !input.explicitUserCharacterSheetReplace
    ) {
      throw new Error(
        'BAND_SHEET_REMOVE_CONFIRMATION_REQUIRED: Remover a BandSheet permanente exige confirmação explícita do usuário.',
      )
    }

    const patch: SaveArtistIdentityInput = {
      channelId: current.channelId,
      stageName: current.stageName,
      formationType: current.formationType,
      primaryOfficialImagePath:
        input.role === 'primary_official' ? null : current.primaryOfficialImagePath,
      permanentCharacterSheetPath:
        input.role === 'character_sheet' ? null : current.permanentCharacterSheetPath,
      permanentBandSheetPath:
        input.role === 'band_sheet' ? null : current.permanentBandSheetPath,
      explicitUserCharacterSheetReplace: input.explicitUserCharacterSheetReplace,
      explicitUserBandSheetReplace:
        input.explicitUserBandSheetReplace ?? input.explicitUserCharacterSheetReplace,
      facialReferencePaths:
        input.role === 'facial'
          ? (current.facialReferencePaths ?? []).filter(keep)
          : current.facialReferencePaths,
      bodyReferencePaths:
        input.role === 'body'
          ? (current.bodyReferencePaths ?? []).filter(keep)
          : current.bodyReferencePaths,
      bandGroupReferencePaths:
        input.role === 'band_group' || input.role === 'band_sheet'
          ? (current.bandGroupReferencePaths ?? []).filter(keep)
          : current.bandGroupReferencePaths,
      facialIdentityNotes: current.facialIdentityNotes,
      bodyAndAgeNotes: current.bodyAndAgeNotes,
      immutablePhysicalTraits: current.immutablePhysicalTraits,
      distinctiveMarks: current.distinctiveMarks,
      tattoos: (current.tattoos ?? []).map((t) =>
        input.role === 'tattoo' && t.id === input.equipmentId ? { ...t, referenceImagePath: null } : t,
      ),
      musicalIdentity: current.musicalIdentity,
      wardrobePreferences: current.wardrobePreferences,
      referenceInstruments: (current.referenceInstruments ?? []).map((eq) =>
        input.role === 'instrument' && eq.id === input.equipmentId
          ? { ...eq, referenceImagePath: null }
          : eq,
      ),
      referenceMicrophones: (current.referenceMicrophones ?? []).map((eq) =>
        input.role === 'microphone' && eq.id === input.equipmentId
          ? { ...eq, referenceImagePath: null }
          : eq,
      ),
      bandMembers: current.bandMembers.map((m) => {
        if (!input.memberId || m.id !== input.memberId) return m
        return {
          ...m,
          primaryImagePath: input.role === 'musician_primary' ? null : m.primaryImagePath,
          characterSheetPath: input.role === 'musician_character_sheet' ? null : m.characterSheetPath,
          instrumentReferenceImagePath:
            input.role === 'instrument' ? null : m.instrumentReferenceImagePath,
          additionalReferencePaths:
            input.role === 'musician_additional'
              ? (m.additionalReferencePaths ?? []).filter(keep)
              : m.additionalReferencePaths,
          basePhotoPaths: m.basePhotoPaths.filter(keep),
        }
      }),
      durablePreferences: current.durablePreferences,
      productionEvaluations: current.productionEvaluations,
    }

    aiStudioRepository.upsertArtistProfile({
      ownerUserId,
      ...patch,
      characterSheetAnalysis:
        input.role === 'character_sheet' ? null : current.characterSheetAnalysis,
      bandSheetAnalysis: input.role === 'band_sheet' ? null : current.bandSheetAnalysis,
      basePhotoPaths: current.basePhotoPaths.filter(keep),
      actor: 'user',
    })
    return this.getArtistIdentityWorkspace(current.channelId, ownerUserId)
  }

  reviewArtistMemory(
    ownerUserId: string,
    channelId: string,
    memoryId: string,
    decision: 'confirmed' | 'dismissed' | 'deleted',
  ): ArtistIdentityWorkspaceSnapshot {
    const owner = aiStudioRepository.getMemoryOwnerUserId(memoryId)
    if (!owner || owner !== ownerUserId) {
      throw new Error('Memória artística não encontrada para este usuário.')
    }
    aiStudioRepository.reviewMemoryItem({ memoryId, ownerUserId, decision })
    return this.getArtistIdentityWorkspace(channelId, ownerUserId)
  }
}

export const defaultAiStudioOrchestrator = new AiStudioProductionOrchestrator()
