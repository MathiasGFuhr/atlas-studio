import type {
  AiStudioApproval,
  AiStudioApprovalStatus,
  AiStudioAutonomyLevel,
  AiStudioCostLedgerEntry,
  AiStudioMemoryItem,
  AiStudioProductionFormat,
  AiStudioProductionState,
  AiStudioRun,
  AiStudioSceneAssetRecord,
  ArtistIdentityProfile,
  CreativeConceptProposal,
  ResearchReferenceRecord,
  VisualBibleDocument,
} from './types'
import type { VisualDependencyGraphState } from './visualDependencyEngine'

export interface AiStudioIpcStoryboardScene {
  id: string
  runId: string
  projectId: string
  sceneNumber: number
  sceneKind: 'vocal_lipsync' | 'broll'
  intervalClass: string
  requiresLipSync: boolean
  editStartSec: number
  editEndSec: number
  genStartSec: number
  genEndSec: number
  syncOffsetSec: number
  targetEngine?: string
  flowPrompt: string
  ltxPrompt: string
  veoPrompt: string
  attributes: Record<string, unknown>
  createdAt?: string
  updatedAt: string
}

export interface AiStudioIpcAsyncJob {
  jobId: string
  requestId: string
  ownerUserId: string
  projectId: string
  runId: string
  toolName: string
  targetRefId: string | null
  sceneNumber: number | null
  providerJobId: string | null
  status: string
  progressPercent: number
  stageLabel: string
  lastCheckpoint: string | null
  errorCode: string | null
  errorMessage: string | null
  createdAt: string
  updatedAt: string
}

export interface AiStudioIpcRunSummary {
  run: AiStudioRun
  projectName: string
  projectFolderPath: string | null
  artistName: string | null
  trackName: string | null
  trackDurationSec: number | null
  conceptsCount: number
  scenesCount: number
  assetsCount: number
  activeApproval: {
    id: string
    status: AiStudioApprovalStatus
    maxFlowCredits: number | null
    maxGeneratedImages: number | null
    maxVeoVideos: number | null
    maxComfyJobs: number | null
    maxRunpodUsd: number | null
    usedCredits: number
    usedImages: number
    usedVideos: number
    usedComfyJobs: number
    usedUsd: number
  } | null
  activeJobsCount: number
  editorProjectId: string | null
}

export interface AiStudioIpcHubData {
  runs: AiStudioIpcRunSummary[]
  musicProjects: Array<{ id: string; name: string; channelId: string | null; channelName: string | null }>
  artists: Array<{ id: string; name: string; hasPermanentIdentity: boolean }>
  activeProfile?: {
    isIsolated: boolean
    databasePath: string
    ownerUserId: string
  }
}

export interface AiStudioIpcCreateRunInput {
  projectId?: string | null
  projectName?: string
  channelId?: string | null
  audioFilePath?: string | null
  officialLyrics?: string
  sunoStyle?: string
  userCreativeNotes?: string
  requestedFormat?: AiStudioProductionFormat
  aspectRatio?: '16:9' | '9:16'
  language?: string
  autonomyLevel?: AiStudioAutonomyLevel
  lipsyncWorkflowPreset?: string
  imageModel?: string
  brollModel?: string
  projectFolderPath?: string | null
}

export interface AiStudioIpcApprovalLedger {
  committedOrReservedCredits: number
  committedOrReservedUsd: number
  totalGeneratedImagesCount: number
  totalGeneratedVideosCount: number
  totalComfyJobsCount: number
  distinctReferenceIds: string[]
  distinctReferencesCount: number
  uncertainCount: number
}

export interface AiStudioIpcWorkspaceSnapshot {
  run: AiStudioRun
  project: {
    id: string
    name: string
    description: string
    channelId: string | null
    channelName: string | null
    songLyrics: string
    projectFolderPath: string | null
  }
  artistProfile: ArtistIdentityProfile | null
  track: {
    id: string
    name: string
    originalPath: string
    previewPath: string
    duration: number
    captions: Array<{ start: number; end: number; text: string }>
    cuts: Array<{ id: string; start: number; end: number; label: string; kind?: string }>
    lowConfidenceCueCount: number
  } | null
  concepts: CreativeConceptProposal[]
  researchSources: ResearchReferenceRecord[]
  visualBible: VisualBibleDocument | null
  dependencyGraph: {
    graph: VisualDependencyGraphState
    flowProjectId: string | null
    flowProjectTitle: string | null
    validation: { valid: boolean; topologicalOrder: string[]; issues: Array<{ code: string; message: string }> }
  } | null
  storyboardScenes: AiStudioIpcStoryboardScene[]
  sceneAssets: AiStudioSceneAssetRecord[]
  approvals: Array<{
    approval: AiStudioApproval
    status: AiStudioApprovalStatus
    ledger: AiStudioIpcApprovalLedger
  }>
  costLedger: AiStudioCostLedgerEntry[]
  asyncJobs: AiStudioIpcAsyncJob[]
  memories: AiStudioMemoryItem[]
  editorProject: {
    id: string
    name: string
    version: number
    clipCount: number
    trackCount: number
    updatedAt: string
    validation: {
      valid: boolean
      issues: Array<{ severity: string; code: string; message: string }>
    } | null
  } | null
  watchdogLeases: Array<{
    podId: string
    podName: string
    startedByPilot: boolean
    startedAtMs: number
    costPerHr: number
    maxUsd: number
    maxMinutes: number
    estimatedUsdAccrued: number
    stoppedAtIso: string | null
    stopVerified: boolean
    stopReason: string | null
  }>
  queueStatus: {
    flow_image: { queued: number; running: boolean }
    flow_video: { queued: number; running: boolean }
    comfy_lipsync: { queued: number; running: boolean }
  }
}

export interface AiStudioIpcProvidersHealth {
  checkedAt: string
  flowPilot: {
    healthy: boolean
    httpUrl: string
    compatRevision: string | null
    flowBalanceCredits: number | null
    imageModels: Array<{ id: string; credits: number | Record<string, number> | undefined }>
    videoModels: Array<{ id: string; credits: number | Record<string, number> | undefined; durations: number[] }>
    error?: string
  }
  runpodComfy: {
    runpodApiKeyAvailable: boolean
    comfyDirectUrlAvailable: boolean
    pod: {
      id: string
      name: string
      status: string
      gpuType: string | null
      costPerHr: number | null
      comfyUrl: string | null
    } | null
    watchdogLeases: AiStudioIpcWorkspaceSnapshot['watchdogLeases']
    billingSnapshot?: {
      available: boolean
      totalsByPod: Record<string, { gpuAmount: number; cpuAmount: number; diskAmount: number; totalAmount: number }>
      grandTotalUsd: number
      aiStudioAutomatedTotalUsd?: number
      manualPodsTotalUsd?: number
      podsClassification?: Record<string, 'ai_studio_automated' | 'manual_or_other'>
      error?: string
    }
    ltx25VolumePlan?: {
      available: boolean
      volumePlan: {
        preset: 'ltx-2.5'
        volumeName: string
        dockerImage: string
        mountPath: string
        modelsCount: number
        modelsTotalGib: number
        minimumSizeGb: number
        recommendedSizeGb: number
        comfortableSizeGb: number
        estimatedMonthlyUsdMinimum: number
        estimatedMonthlyUsdRecommended: number
        estimatedMonthlyUsdComfortable: number
        requiresExplicitUserApproval: true
        neverAutoDeleteVolume: true
        neverAutoExpandVolume: true
        notes: string[]
      }
      existingAtlasVolume?: {
        id: string
        name: string | null
        sizeGb: number | null
        dataCenter: string | null
      } | null
      existingNetworkVolumes: Array<{
        id: string
        name: string | null
        sizeGb: number | null
        dataCenter: string | null
      }>
      recommendedDataCenters: Array<{
        id: string
        name: string | null
        region: string | null
        supportsNetworkVolume: boolean
        blackwellAvailability: string | null
        blackwellServerAvailability?: string | null
        ada6000Availability: string | null
        hasBothAuthorizedGpus?: boolean
      }>
      error?: string
    }
    hfLtx25Access?: {
      configured: boolean
      ok: boolean
      status: 'ready' | 'missing_token' | 'invalid_token' | 'license_or_permission_denied' | 'network_error'
      tokenLength: number
      startsWithHfPrefix: boolean
      whoamiStatus: number | null
      whoamiAccountName: string | null
      gatedRepoStatus: number | null
      hfErrorCode: string | null
      hfErrorMessage: string | null
      message: string
    }
    error?: string
  }
  antigravity: {
    available: boolean
    note: string
  }
}

export interface AiStudioIpcRunUpdatedEvent {
  runId: string
  ownerUserId: string
  productionState: AiStudioProductionState
}

export interface AiStudioIpcAsyncJobUpdatedEvent {
  runId: string
  jobId: string
  status: string
  stageLabel: string
}
